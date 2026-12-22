'use strict';
// The checks between what the model writes and the page: a true answer passes them, an untrue one is said to be doubted.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { load, flat } = require('./helpers');

const JTF = load();
for (const f of ['ai', 'letter', 'answers']) require(path.join(__dirname, '..', '..', 'extension', 'lib', f + '.js'));
const A = JTF.answers;
const L = JTF.letter;
const TODAY = new Date('2026-10-02').getTime();

function profile() {
  const p = JTF.fields.createProfile('Test');
  Object.assign(p.personal, { firstName: 'Alex', lastName: 'Morgan' });
  Object.assign(p.address, { city: 'London', country: 'United Kingdom' });
  Object.assign(p.job, { startDate: '2026-09-01' });
  p.experience = [
    {
      company: 'Finch & Partners',
      title: 'Summer Analyst Intern',
      startDate: '2025-07',
      endDate: '2025-08',
      description: 'Built an Excel model of 40 listed retailers’ margins; cleaned three years of sales data in Python.',
    },
  ];
  return p;
}

/**
 * A run of answers against scripted replies: `answer(question, round)` gives each question's reply (round 1 is the one
 * after the checks sent it back), `audit()` the fact check's. Returns the outcome and every message sent.
 */
async function run(items, answer, { audit = () => ({ unsupported: [] }), ...input } = {}) {
  const sent = [];
  const asked = {};
  const rounds = {};
  const chat = async (messages) => {
    const m = flat(messages);
    const last = m[m.length - 1].content;
    sent.push(m);
    if (/strict fact-checker/.test(m[0].content)) return { json: audit(last) };
    const questions = last.includes('QUESTIONS:')
      ? JSON.parse(last.slice(last.indexOf('QUESTIONS:') + 10)).map((q) => (asked[q.id] = q))
      : [...last.matchAll(/^- (q\d+): /gm)].map((x) => asked[x[1]]);
    return {
      json: {
        answers: questions.map((q) => {
          rounds[q.id] = q.id in rounds ? rounds[q.id] + 1 : 0;
          return { id: q.id, skip: null, ...answer(q, rounds[q.id]) };
        }),
      },
    };
  };
  const job = { company: 'Acme Capital', title: 'Analyst', description: 'Our desk trades bonds.' };
  const out = await A.answer(chat, { profile: profile(), kit: {}, cvText: '', job, today: TODAY, ...input }, items);
  return { out, sent, answers: sent.filter((m) => !/strict fact-checker/.test(m[0].content)).length };
}

/* ------------------------------------------------ dates and limits */

test('a date the profile keeps as 2026-09-01 backs “1 September 2026”, “01/09/2026” and “9/1/2026”', async () => {
  const item = { id: 'a', question: 'When can you start, and why then?', kind: 'textarea' };
  for (const said of ['1 September 2026', '01/09/2026', '9/1/2026', '2026-09-01']) {
    const { out, answers } = await run([item], () => ({ answer: `I can start on ${said}.` }));
    assert.deepEqual(out.answers[0].warnings, [], said);
    assert.equal(answers, 1, `${said} isn’t sent back`);
  }
  // A short answer's number is the answer: the same date there was skipped as a guess.
  const box = { id: 'b', question: 'When could you start?', kind: 'text' };
  const { out } = await run([box], () => ({ answer: '1 September 2026' }));
  assert.deepEqual(
    out.answers.map((a) => a.value),
    ['1 September 2026'],
    JSON.stringify(out.skipped),
  );
  // Another day is still a doubt.
  const other = await run([item], () => ({ answer: 'I can start on 3 September 2026.' }));
  assert.match(other.out.answers[0].warnings.join(), /check this is true: 3 isn’t in your material/);
});

test('numbers: leading zeros aren’t part of a number, a decimal’s are, and a whole-number box takes “07”', () => {
  assert.deepEqual(L.numbers('2026-09-01'), ['2026', '9', '1']);
  assert.deepEqual(L.numbers('09:30, 0.5%, 5,000, 100, 0'), ['9:30', '0.5', '5000', '100', '0']);
  const ctx = { facts: 'Team number 07.', mine: 'Team number 07.' };
  assert.equal(A.validate({ answer: '07' }, { id: 'n', question: 'Team number', kind: 'number' }, ctx).value, '07');
});

test('a letter that gives the profile’s date in words passes; another day doesn’t', () => {
  const letter = (day) => ({
    salutation: 'Dear Hiring Manager,',
    paragraphs: [`I could join the desk from ${day} September 2026.`],
    closing: 'Yours sincerely,',
  });
  const ctx = { sources: 'Available from 2026-09-01.', posting: '', company: '', role: '', today: TODAY };
  const numbers = (day) => L.checkLetter(letter(day), ctx).faults.filter((f) => /^gives/.test(f));
  assert.deepEqual(numbers(1), []);
  assert.deepEqual(numbers(3), ['gives 3, which isn’t in your material']);
});

test('a limit in characters is checked in characters: words worked out from it only guide the prompt', async () => {
  // 1,000 characters is about 161 words of 6.2 characters: 175 short ones fit in 960.
  const item = { id: 'a', question: 'Tell us about yourself (max 1000 characters)', kind: 'textarea', maxLength: 1000 };
  const text = 'I like to work on hard and odd jobs that do some good. '.repeat(14).trim();
  assert.ok(text.length < 1000 && L.words(text) > 165, `${text.length} characters, ${L.words(text)} words`);
  const { out, answers } = await run([item], () => ({ answer: text }));
  assert.equal(out.answers[0].value, text, 'not cut');
  assert.deepEqual(out.answers[0].warnings, []);
  assert.equal(answers, 1, 'nor sent back');
  // What the prompt says of the limit is as before.
  assert.equal(A.limitText(item, 'essay'), 'at most 161 words, at most 1000 characters including spaces');
  assert.equal(A.aim(item, 'essay'), 'about 135 words');
  // Over the characters, or over words the form does state, is still too long.
  assert.match(A.checkText('x'.repeat(1001), item, { facts: '', mine: '' }).errors.join(), /limit is 1000/);
  const both = { ...item, question: 'Tell us about yourself (150 words, max 1000 characters)' };
  assert.match(A.checkText(text, both, { facts: '', mine: '' }).errors.join(), /the limit is 150/);
  assert.ok(L.words(A.cut(text, A.limits(both))) <= 150);
});

/* --------------------------------------------- the fact check's quotes */

const ESSAY =
  'At Finch & Partners I built an Excel model of 40 retailers’ margins in Python, then led the firm’s London analytics team. I also won the “Analyst of the Year” award for it, and I want to do the same careful work at Acme Capital.';
const PROJECT = { id: 'a', question: 'Tell us about a project (120 words max)', kind: 'textarea' };
const doubts = (...list) => ({ unsupported: list.map((x) => ({ id: 'q1', problem: 'not in the CV', ...x })) });

test('answers: a doubt copied with other quote marks, dashes, spaces or an “…” still finds its words', async () => {
  for (const [quote, shown] of [
    ["led the firm's London analytics team", 'led the firm’s London analytics team'],
    ['won the "Analyst of the Year" award', 'won the “Analyst of the Year” award'],
    ['in Python - then  led the firm’s London', 'in Python, then led the firm’s London'],
    ['Led the firm’s … analytics team.', 'led the firm’s London analytics team'],
    ['I also won the "Analyst of the Year" award for this', null],
  ]) {
    const { out } = await run([PROJECT], () => ({ answer: ESSAY }), { audit: () => doubts({ quote }) });
    const sentence =
      'I also won the “Analyst of the Year” award for it, and I want to do the same careful work at Acme Capital.';
    assert.deepEqual(out.answers[0].warnings, [`check this is true: “${shown || sentence}”`], quote);
    assert.ok(ESSAY.includes(shown || sentence), 'in the draft’s own words, so the page can point at them');
  }
});

test('answers: one doubt that can’t be placed leaves the others standing, and is said itself', async () => {
  const { out } = await run([PROJECT], () => ({ answer: ESSAY }), {
    audit: () =>
      doubts(
        { quote: "led the firm's London analytics team" },
        { quote: 'supervised eleven graduates abroad', problem: 'no management experience' },
      ),
  });
  assert.deepEqual(out.answers[0].warnings, [
    'check this is true: “led the firm’s London analytics team”',
    'check this is true: the fact check doubts another part of it (no management experience)',
  ]);
  // One about an answer it names wrongly belongs to the answer that says it.
  const named = await run([PROJECT], () => ({ answer: ESSAY }), {
    audit: () => doubts({ id: 'Q1.', quote: 'led the firm’s London analytics team' }),
  });
  assert.deepEqual(named.out.answers[0].warnings, ['check this is true: “led the firm’s London analytics team”']);
});

test('a letter keeps the doubts that match when one of them doesn’t', async () => {
  const letter = {
    salutation: 'Dear Hiring Manager,',
    closing: 'Yours sincerely,',
    paragraphs: ['I built a model of 40 retailers’ margins – and led the firm’s London team.', 'I want to join Acme.'],
  };
  const chat = (unsupported) => async () => ({ json: { unsupported } });
  const ctx = { material: 'Built a model of 40 retailers’ margins.', said: '', samples: [] };
  const one = { quote: "margins - and led the firm's London team", problem: 'no team' };
  const lost = { quote: 'supervised eleven graduates abroad', problem: 'no management experience' };
  assert.deepEqual(await L.audit(chat([one]), letter, ctx), [
    { quote: 'margins – and led the firm’s London team', problem: 'no team' },
  ]);
  assert.deepEqual(await L.audit(chat([lost, one]), letter, ctx), [
    { quote: '', problem: 'no management experience' },
    { quote: 'margins – and led the firm’s London team', problem: 'no team' },
  ]);
  await assert.rejects(L.audit(chat([lost]), letter, ctx), /did not match/);
  await assert.rejects(L.audit(chat([null]), letter, ctx), /did not match/);
});

/* --------------------------------- a choice that rests on nothing real */

const SQL = {
  id: 'a',
  question: 'Do you have at least two years of SQL experience?',
  kind: 'select',
  options: ['Yes', 'No'],
};
const INVENTED = 'Three years writing SQL reports at Barclays';

test('a choice, box or tick resting only on a quote nobody wrote goes back once, then in with the doubt said', async () => {
  const doubt = `check this is true: it rests on “${INVENTED}”, which isn’t in your material`;
  for (const [item, answer, value] of [
    [SQL, 'Yes', 'Yes'],
    [
      { ...SQL, question: 'Which of these have you used?', kind: 'checkboxes', options: ['SQL', 'VBA'] },
      ['SQL'],
      ['SQL'],
    ],
    [{ ...SQL, question: 'How many retailers did your model cover?', kind: 'number', options: undefined }, 40, '40'],
    [{ ...SQL, question: 'Experience with SQL', kind: 'checkbox', options: undefined }, true, 'Yes'],
  ]) {
    const still = await run([item], () => ({ answer, basis: 'material', evidence: [INVENTED] }));
    assert.equal(still.answers, 2, `${item.kind}: sent back once`);
    assert.match(still.sent[1].at(-1).content, /q1: It rests on “Three years writing SQL reports at Barclays”/);
    assert.deepEqual([still.out.answers[0].value, still.out.answers[0].warnings], [value, [doubt]], item.kind);
  }
  // The second reply drops it: the question is left for the person.
  const dropped = await run([SQL], (q, round) =>
    round ? { answer: null, skip: 'not in the material' } : { answer: 'Yes', basis: 'material', evidence: [INVENTED] },
  );
  assert.deepEqual(dropped.out.answers, []);
  assert.equal(dropped.out.skipped[0].reason, 'not in the material');
  // …or quotes what is really there: in, nothing to doubt.
  const real = await run([SQL], (q, round) => ({
    answer: round ? 'No' : 'Yes',
    basis: 'material',
    evidence: [round ? 'cleaned three years of sales data in Python' : INVENTED],
  }));
  assert.deepEqual([real.out.answers[0].value, real.out.answers[0].warnings], ['No', []]);
});

test('a date asked on its own that rests on nothing real is left, never guessed', async () => {
  const item = { id: 'a', question: 'When do you graduate?', kind: 'date' };
  const reply = () => ({
    answer: '2027-06-30',
    basis: 'material',
    evidence: ['Graduating on 30 June 2027 from Leeds'],
  });
  const { out, answers } = await run([item], reply);
  assert.equal(answers, 2);
  assert.deepEqual(out.answers, []);
  assert.equal(out.skipped[0].reason, 'couldn’t answer it from your material without inventing facts');
});

test('a choice with one real quote, one worked out, and a standing answer stay as they are', async () => {
  for (const reply of [
    { basis: 'material', evidence: [INVENTED, 'cleaned three years of sales data in Python'] },
    { basis: 'inferred', evidence: [INVENTED] },
    { basis: 'material', evidence: [] },
    { basis: 'material' },
  ]) {
    const { out, answers } = await run([SQL], () => ({ answer: 'No', ...reply }));
    assert.equal(answers, 1, JSON.stringify(reply));
    assert.deepEqual(out.answers[0].warnings, []);
  }
  const convicted = { ...SQL, question: 'Have you ever been convicted of a criminal offence?' };
  const { out, answers } = await run(
    [convicted],
    () => ({ answer: 'No', basis: 'material', evidence: ['There are no convictions of any kind'] }),
    { allow: { legal: true } },
  );
  assert.equal(answers, 1);
  assert.deepEqual([out.answers[0].value, out.answers[0].warnings], ['No', []]);
});
