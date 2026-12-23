'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { load, flat } = require('./helpers');

const JTF = load();
for (const f of ['ai', 'letter', 'answers']) require(path.join(__dirname, '..', '..', 'extension', 'lib', f + '.js'));
const A = JTF.answers;

test('exam choices require the applicant’s own testing history, even if the model infers a confident answer', () => {
  const item = { id: 'sat', question: 'SAT Score', kind: 'select', options: ['Did not take', '1500 or above'] };
  const reply = { answer: 'Did not take', basis: 'inferred' };
  for (const own of [
    'UK undergraduate.',
    'I did not take the ACT.',
    'I did not take the SAT in May.',
    'My SAT score was 1500.',
  ]) {
    assert.ok(A.validate(reply, item, { own, mine: 'I did not take the SAT.' }).skip);
  }
  const own = 'I did not take the SAT.';
  assert.equal(A.validate(reply, item, { own }).value, 'Did not take');
  assert.ok(A.validate({ answer: '1500 or above' }, item, { own }).skip);
  assert.ok(A.validate(reply, { ...item, question: 'ACT composite score' }, { own }).skip);
});

function profile() {
  const p = JTF.fields.createProfile('Test');
  Object.assign(p.personal, { firstName: 'Alex', lastName: 'Morgan', nationality: 'British' });
  Object.assign(p.address, { city: 'London', country: 'United Kingdom' });
  Object.assign(p.job, { authorized: 'Yes', sponsorship: 'No', referralSource: 'Trackr', relocate: 'Yes' });
  p.education = [
    {
      school: 'University College London',
      degree: 'BSc',
      field: 'Economics',
      gpa: '2:1',
      location: 'London',
      startDate: '2024-09',
      endDate: '2027-06',
    },
  ];
  p.experience = [
    {
      company: 'Finch & Partners',
      title: 'Summer Analyst Intern',
      location: 'London',
      startDate: '2025-07',
      endDate: '2025-08',
      current: false,
      description: 'Built an Excel model of 40 listed retailers’ margins; cleaned three years of sales data in Python.',
    },
  ];
  p.skills = 'Python, Excel, SQL';
  return p;
}

const CTX = {
  facts: 'Built an Excel model of 40 listed retailers’ margins in Python. Acme Capital Rates desk.',
  mine: 'Built an Excel model of 40 listed retailers’ margins in Python.',
  company: 'Acme Capital',
  role: 'Rates Summer Analyst',
  others: ['Goldman Sachs'],
  today: new Date('2026-10-02').getTime(),
};

test('withheld: diversity, declarations and ID numbers never go; legal and health only with guidance', () => {
  const w = (question, extra) => A.withheld({ question, kind: 'select', ...extra }, '');
  assert.equal(w('What is your gender?'), 'eeo');
  assert.equal(w('Do you consider yourself to be from a lower socio-economic background?'), 'eeo');
  assert.equal(w('Which best describes you?', { options: ['Male', 'Female', 'Non-binary'] }), 'eeo');
  assert.equal(w('Ethnicity', { section: 'UK Diversity Question Set' }), 'eeo');
  assert.equal(w('Geschlecht'), 'eeo');
  assert.equal(w('Origine ethnique'), 'eeo');
  assert.equal(w('¿Tiene alguna discapacidad?'), 'eeo');
  assert.equal(w('Warum möchten Sie bei uns arbeiten?'), null);
  assert.equal(w('I agree to the privacy notice', { kind: 'checkbox' }), 'consent');
  assert.equal(w('By ticking this box I confirm the information is true and accurate'), 'consent');
  assert.equal(w('Please provide your National Insurance number'), 'identity');
  assert.equal(w('Have you ever been convicted of a criminal offence?'), 'guidance');
  assert.equal(w('Are you currently registered with FINRA?'), 'guidance');
  assert.equal(w('Do you require any reasonable adjustments during the recruitment process?'), 'guidance');
  assert.equal(
    A.withheld(
      { question: 'Have you ever been convicted of a criminal offence?', kind: 'select' },
      'I have no convictions.',
    ),
    null,
  );
  // Parents' education is social-mobility monitoring however it's put (Talos).
  assert.equal(w('What is the highest level of education completed by either of your parents or guardians?'), 'eeo');
  // A question the rules took for a monitoring one is withheld whatever its words, and its answer never goes.
  const guessed = { question: 'Background', kind: 'select', guess: { type: 'eeo.parentsDegree', value: 'Yes' } };
  assert.equal(A.withheld(guessed, ''), 'eeo');
  assert.equal(A.questionJson(guessed).profileValue, undefined);
  assert.equal(
    A.questionJson({
      question: 'How did you hear about us?',
      kind: 'select',
      guess: { type: 'job.referralSource', value: 'Trackr' },
    }).profileValue,
    'Trackr',
  );
  // Disciplinary action is a legal matter; a degree's discipline isn't (Appian, Freeform).
  assert.equal(w('Have you ever been subject to disciplinary action by a regulator?'), 'guidance');
  assert.equal(w('Have you ever been disciplined by a professional body?'), 'guidance');
  assert.equal(
    w(
      'Are you currently pursuing a Major in one of the following disciplines: Computer Science or Computer Engineering',
    ),
    null,
  );
  assert.equal(w('Why did you want to become an engineer in your respective discipline?'), null);
  // Health by what is asked, not by the accommodation boilerplate in front of another question (Notion).
  assert.equal(
    w(
      'We work from our offices on Mondays, Tuesdays, and Thursdays (Anchor Days). If you need an accommodation, we’ll partner with you and explore reasonable options consistent with applicable law. Are you able to commit to working from one of our offices on Anchor Days each week?',
    ),
    null,
  );
  assert.equal(
    w('Are you able to perform the essential functions of the job, with or without a reasonable accommodation?'),
    'guidance',
  );
  assert.equal(w('Do you need an accommodation during the interview process?'), 'guidance');
  for (const q of [
    'Why do you want to join Figma?',
    'Do you have practical Python experience?',
    'Which desk interests you most?',
    'How did you hear about DV Trading?',
    'Please confirm your availability for June 2027',
    'Are you willing to work in the office 5 days a week?',
  ])
    assert.equal(w(q), null, q);
});

test('limits: words, characters and sentences as questions write them', () => {
  const l = (question, extra) => A.limits({ question, ...extra });
  assert.equal(l('Let us know why you’re excited to work for Monzo? (250 word limit)').maxWords, 250);
  assert.equal(l('In 150 words, describe why you are interested in Real Estate.').maxWords, 150);
  assert.deepEqual(
    [l('Describe a project (300-500 words)').minWords, l('Describe a project (300-500 words)').maxWords],
    [300, 500],
  );
  const chars = l('Tell us something about yourself that we can’t find on your resume. (255 char limit)');
  assert.equal(chars.maxChars, 255);
  // The words that fit are for the prompt to aim at: the form sets no limit in words.
  assert.ok(chars.aimWords > 30 && chars.aimWords < 45);
  assert.equal(chars.maxWords, 0);
  assert.equal(l('In 1,000 characters or fewer, describe a project').maxChars, 1000);
  assert.equal(l('Briefly (2-4 sentences) describe why').sentences, 4);
  assert.equal(l('Why us?', { maxLength: 500 }).maxChars, 500);
  assert.deepEqual(l('Why do you want to join Figma?'), {
    minWords: 0,
    maxWords: 0,
    minChars: 0,
    maxChars: 0,
    sentences: 0,
  });
  // A floor is never the ceiling: Workday's "(at least 150 characters)" once cut every answer to 150.
  const floor = l('Why do you want to join Ada & Co? (at least 150 characters)');
  assert.deepEqual([floor.minChars, floor.maxChars], [150, 0]);
  assert.match(
    A.limitText({ question: 'Why do you want to join Ada & Co? (at least 150 characters)' }, 'essay'),
    /at least 150 characters, 80–160 words/,
  );
  assert.deepEqual(
    [
      l('Describe a challenge (minimum 100 words, at most 300 words)').minWords,
      l('Describe a challenge (minimum 100 words, at most 300 words)').maxWords,
    ],
    [100, 300],
  );
});

test('answerKind: essays, short text, choices and ticks', () => {
  const k = (question, extra) => A.answerKind({ question, kind: 'text', ...extra });
  assert.equal(k('Why do you want to join Figma?', { kind: 'textarea' }), 'essay');
  assert.equal(k('What excites you about the opportunity to join Talos?'), 'essay');
  assert.equal(k('What is the name of your university society?'), 'text');
  assert.equal(k('Where is your hometown?'), 'text');
  assert.equal(k('Do you have Python experience?', { kind: 'select', options: ['Yes', 'No'] }), 'choice');
  assert.equal(k('Which offices?', { kind: 'checkboxes', options: ['London', 'NYC'] }), 'multi');
  assert.equal(k('I am available for summer 2027', { kind: 'checkbox' }), 'tick');
});

test('validate: a choice is one of the options or nothing', () => {
  const item = {
    id: 'q1',
    question: 'How did you hear about us?',
    kind: 'select',
    options: ['LinkedIn', 'Online job board', 'Other'],
  };
  assert.equal(A.validate({ answer: 'Online job board' }, item, CTX).value, 'Online job board');
  assert.equal(A.validate({ answer: 'online job board.' }, item, CTX).value, 'Online job board');
  assert.equal(A.validate({ answer: 'A podcast' }, item, CTX).skip, true);
  assert.equal(A.validate({ skip: true, reason: 'unknown' }, item, CTX).skip, true);
  const multi = {
    id: 'q2',
    question: 'Which offices?',
    kind: 'checkboxes',
    options: ['London', 'New York', 'Hong Kong'],
  };
  assert.deepEqual(A.validate({ answer: ['London', 'Paris', 'New York'] }, multi, CTX).value, ['London', 'New York']);
  const tick = { id: 'q3', question: 'I can start in June 2027', kind: 'checkbox' };
  assert.equal(A.validate({ answer: 'Yes' }, tick, CTX).value, 'Yes');
  assert.equal(A.validate({ answer: 'No' }, tick, CTX).skip, true);
});

test('validate: written answers use only the material’s numbers, tools and employers', () => {
  const item = { id: 'q1', question: 'Why do you want to join Acme Capital? (100 words)', kind: 'textarea' };
  const ok = A.validate(
    {
      answer:
        'At Finch I built an Excel model of 40 retailers’ margins in Python, and Acme Capital’s Rates desk works the same way.',
    },
    item,
    CTX,
  );
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.severe, 0);
  const number = A.validate({ answer: 'I built a model of 400 retailers in Python for Acme Capital.' }, item, CTX);
  assert.ok(number.severe >= 1);
  assert.match(number.errors.join(' '), /400/);
  const tool = A.validate({ answer: 'I used Bloomberg and Python to model 40 retailers for Acme Capital.' }, item, CTX);
  assert.match(tool.errors.join(' '), /bloomberg/i);
  const leak = A.validate(
    { answer: 'I want to join Goldman Sachs because I built a model of 40 retailers.' },
    item,
    CTX,
  );
  assert.match(leak.errors.join(' '), /Goldman Sachs/);
  const placeholder = A.validate({ answer: 'I want to join [Company] because of its culture.' }, item, CTX);
  assert.match(placeholder.errors.join(' '), /placeholder/);
  const long = A.validate({ answer: Array(30).fill('I built a model of 40 retailers.').join(' ') }, item, CTX);
  assert.match(long.errors.join(' '), /Too long/);
  const cliche = A.validate({ answer: 'I am passionate about markets and built a model of 40 retailers.' }, item, CTX);
  assert.match(cliche.errors.join(' '), /passionate/);
});

test('validate: a grade is the candidate’s own, never a GPA made from the question’s scale', () => {
  const ctx = {
    ...CTX,
    facts: `${CTX.facts} Minimum GPA 3.5/4.0 or a 2:1.`,
    mine: 'University College London, BSc Economics (2024 – 2027), degree classification 2:1\nYear 4 of 4. Built 4 apps.',
  };
  const help =
    "If your school/university uses a GPA system, enter your GPA on a 0- 4.0 scale. Otherwise, provide your overall result in your school/university's grading system.";
  const item = { id: 'q1', question: 'Overall Result (GPA)', help, kind: 'text' };
  for (const invented of ['4', '4.0', '3.7', '3.5'])
    assert.ok(A.validate({ answer: invented }, item, ctx).severe >= 1, `${invented} is not the candidate’s`);
  assert.equal(A.validate({ answer: '2:1' }, item, ctx).severe, 0);
  assert.equal(A.validate({ answer: 'Upper Second Class Honours (2:1), predicted' }, item, ctx).severe, 0);
  const number = { id: 'q2', question: 'Cumulative GPA', kind: 'number' };
  assert.equal(A.validate({ answer: '3.5' }, number, ctx).skip, true, 'the posting’s minimum is not a GPA you have');
  assert.equal(A.validate({ answer: '4' }, number, ctx).skip, true, '"Year 4 of 4" is not a grade');
  const us = { ...ctx, mine: 'Columbia University, BA Economics, GPA: 3.8/4.0' };
  assert.equal(A.validate({ answer: '3.8' }, number, us).value, '3.8', 'a GPA the material gives');
  // Other questions may still use the question's and the posting's numbers, and an essay about results the material's.
  const essay = { id: 'q3', question: 'Why Acme Capital? (100 words)', kind: 'textarea' };
  assert.equal(
    A.validate({ answer: 'Its Rates desk models 40 retailers, in 100 words or less.' }, essay, ctx).severe,
    0,
  );
  const results = { id: 'q4', question: 'Tell us about your academic results (100 words)', kind: 'textarea' };
  const modules = { ...ctx, facts: `${ctx.facts}\nModules: Algorithms 92%` };
  assert.equal(A.validate({ answer: 'I scored 92% in Algorithms and expect a 2:1.' }, results, modules).severe, 0);
  assert.match(A.systemPrompt({}), /Never convert one into a GPA/);
});

test('polish and cut: dashes, bullets and quotes go; answers end on a sentence within the limit', () => {
  const item = { question: 'Why us?', kind: 'textarea' };
  assert.equal(A.polish('"I like it — a lot!"', item), 'I like it, a lot.');
  assert.equal(A.polish('- one\n- two', { question: 'Name two things', kind: 'text' }), 'one two');
  assert.equal(A.polish('- one\n- two', { question: 'Use three bullets', kind: 'textarea' }), '- one\n- two');
  assert.equal(
    A.cut('One two three. Four five six. Seven eight nine.', { maxWords: 7 }),
    'One two three. Four five six.',
  );
  assert.equal(A.cut('One two three four five six', { maxWords: 3 }), 'One two three');
});

test('candidate text carries the application facts the letters don’t need', () => {
  const p = profile();
  const text = A.candidateText({ profile: p, kit: {}, cvText: '' });
  assert.match(text, /Where they found this job: Trackr/);
  assert.match(text, /Available for interviews: Weekdays, 8am–8pm/);
  assert.match(text, /Needs visa sponsorship: No/);
  assert.match(text, /Summer Analyst Intern at Finch & Partners/);
});

/** A fake model: answers by question, records what it was sent. */
function fakeChat(script) {
  const calls = [];
  const chat = async (messages, options) => {
    messages = flat(messages);
    const system = messages[0].content;
    const last = messages[messages.length - 1].content;
    calls.push({ system, last, options });
    let json;
    if (/strict fact-checker/.test(system)) json = script.audit ? script.audit(last) : { unsupported: [] };
    else if (/^Some answers need fixing/.test(last)) json = script.fix(last);
    else {
      const questions = JSON.parse(last.slice(last.indexOf('QUESTIONS:') + 10));
      json = { answers: questions.map((q) => script.answer(q)) };
    }
    return { json, text: JSON.stringify(json) };
  };
  return { chat, calls };
}

test('answer: plain ids for the model, checks, one round of fixes, the page’s ids back', async () => {
  const items = [
    { id: '0:3', question: 'Why do you want to join Acme Capital? (120 words max)', kind: 'textarea' },
    { id: '0:4', question: 'Do you have practical Python experience?', kind: 'select', options: ['Yes', 'No'] },
    {
      id: '0:5',
      question: 'How did you hear about Acme Capital?',
      kind: 'select',
      options: ['LinkedIn', 'Online job board', 'Other'],
      guess: { type: 'job.referralSource', value: 'Trackr' },
    },
    { id: '0:6', question: 'What is your gender?', kind: 'select', options: ['Male', 'Female'] },
    { id: '2:1', question: 'What is your SAT score?', kind: 'text' },
  ];
  const { chat, calls } = fakeChat({
    answer: (q) => {
      if (/why/i.test(q.question))
        return {
          id: q.id,
          answer: 'At Finch & Partners I built an Excel model of 400 retailers’ margins for Acme Capital.',
        };
      if (/python/i.test(q.question)) return { id: q.id, answer: 'Yes', basis: 'material' };
      if (/hear/i.test(q.question)) return { id: q.id, answer: 'Online job board' };
      return { id: q.id, skip: true, reason: 'not in the material' };
    },
    fix: (last) => ({
      answers: [
        {
          id: last.match(/^- (q\d+):/m)[1],
          answer:
            'At Finch & Partners I built an Excel model of 40 retailers’ margins, the kind of careful modelling Acme Capital’s desk does.',
        },
      ],
    }),
  });
  const out = await A.answer(
    chat,
    {
      profile: profile(),
      kit: {},
      cvText: '',
      job: { company: 'Acme Capital', title: 'Rates Summer Analyst', description: 'Rates desk.' },
      today: CTX.today,
    },
    items,
  );
  const sent = calls[0].last;
  assert.match(sent, /"id": "q1"/);
  assert.doesNotMatch(sent, /0:3|gender/i, 'the page’s ids and the diversity question stay here');
  assert.match(sent, /"profileValue": "Trackr"/);
  assert.match(sent, /"limit": "at most 120 words"/);
  const byId = Object.fromEntries(out.answers.map((a) => [a.id, a.value]));
  assert.match(byId['0:3'], /40 retailers/, 'the invented 400 was fixed');
  assert.equal(byId['0:4'], 'Yes');
  assert.equal(byId['0:5'], 'Online job board');
  assert.deepEqual(out.skipped.map((s) => s.id).sort(), ['0:6', '2:1']);
  assert.equal(out.skipped.find((s) => s.id === '0:6').withheld, 'eeo');
  assert.equal(calls.filter((c) => /^Some answers need fixing/.test(c.last)).length, 1);
});

test('answer: a number no check could find in the material goes in, said so; doubted claims become warnings', async () => {
  const items = [
    { id: 'a', question: 'Tell us about a project (80 words max)', kind: 'textarea' },
    { id: 'b', question: 'Why do you want to join Acme Capital? (80 words max)', kind: 'textarea' },
  ];
  const { chat } = fakeChat({
    answer: (q) =>
      /project/i.test(q.question)
        ? { id: q.id, answer: 'I led a team of 12 analysts on a model of 40 retailers.' }
        : {
            id: q.id,
            answer:
              'At Finch & Partners I built an Excel model of 40 retailers’ margins and cleaned three years of sales data in Python, and I want to do similar work at Acme Capital.',
          },
    fix: (last) => ({
      answers: [...last.matchAll(/^- (q\d+):/gm)].map((m) => ({
        id: m[1],
        answer: /q1/.test(m[1])
          ? 'I led a team of 12 analysts on a model of 40 retailers.'
          : 'At Finch & Partners I built an Excel model of 40 retailers’ margins and cleaned three years of sales data in Python, and I want to do similar work at Acme Capital.',
      })),
    }),
    audit: () => ({ unsupported: [{ id: 'q2', quote: 'want to do similar work', problem: 'not stated' }] }),
  });
  const out = await A.answer(
    chat,
    { profile: profile(), kit: {}, cvText: '', job: { company: 'Acme Capital' }, today: CTX.today },
    items,
  );
  assert.deepEqual(out.skipped, []);
  // The 12 analysts no check could find: in, for the person to check, never a question left empty for it.
  const a = out.answers.find((x) => x.id === 'a');
  assert.equal(a.value, 'I led a team of 12 analysts on a model of 40 retailers.');
  assert.match(a.warnings.join(' '), /check this is true: 12 isn’t in your material/);
  const b = out.answers.find((x) => x.id === 'b');
  assert.ok(b);
  assert.match(b.warnings.join(' '), /check this is true/);
});

test('answer: a number asked on its own, or a grade, that the material doesn’t give is skipped, never guessed', async () => {
  const items = [
    { id: 'g', question: 'Overall Result (GPA)', help: 'Enter your GPA on a 0-4.0 scale.', kind: 'text' },
    { id: 'y', question: 'How many years of experience do you have with Python?', kind: 'text' },
    { id: 'i', question: 'IELTS overall score', kind: 'text' },
    { id: 'e', question: 'Tell us about a project (80 words max)', kind: 'textarea' },
  ];
  const replies = {
    'Overall Result (GPA)': '3.7',
    'How many years of experience do you have with Python?': '4 years',
    'IELTS overall score': '7.5',
    'Tell us about a project (80 words max)': 'I led a team of 12 analysts on a model of 40 retailers.',
  };
  // The model gives the same answers when told what's wrong with them.
  const sent = {};
  const { chat } = fakeChat({
    answer: (q) => ({ id: q.id, answer: (sent[q.id] = replies[q.question]) }),
    fix: (last) => ({ answers: [...last.matchAll(/^- (q\d+):/gm)].map((m) => ({ id: m[1], answer: sent[m[1]] })) }),
  });
  const out = await A.answer(
    chat,
    { profile: profile(), kit: {}, cvText: '', job: { company: 'Acme Capital' }, today: CTX.today },
    items,
  );
  // A GPA made from a 2:1, years and a test score no material gives: the answer itself would be the guess.
  assert.deepEqual(
    out.skipped.map((s) => [s.id, s.reason]).sort(),
    ['g', 'i', 'y'].map((id) => [id, 'couldn’t answer it from your material without inventing facts']),
  );
  // A figure inside an essay is a detail of it: in, said beside it.
  assert.deepEqual(
    out.answers.map((a) => [a.id, a.warnings]),
    [['e', ['check this is true: 12 isn’t in your material']]],
  );
});

test('answer: an essay whose only local doubt is a number is still fact-checked, and so is its rewrite', async () => {
  const items = [{ id: 'a', question: 'Tell us about a project (120 words max)', kind: 'textarea' }];
  const input = { profile: profile(), kit: {}, cvText: '', job: { company: 'Acme Capital' }, today: CTX.today };
  const essay =
    'At Finch & Partners I built an Excel model of 40 retailers’ margins in Python and presented it to 12 managing directors, who made me lead of the London analytics team and gave me the firm’s annual award.';
  const doubted = (...quotes) => ({
    unsupported: quotes.map((quote) => ({ id: 'q1', quote, problem: 'not in the CV' })),
  });
  const audits = (calls) => calls.filter((c) => /strict fact-checker/.test(c.system)).length;
  const failing = () => {
    throw new Error('Rate limited.');
  };

  // The fix round fails: the draft goes in as it was, with what the fact check doubted in it, not just the 12.
  let { chat, calls } = fakeChat({
    answer: (q) => ({ id: q.id, answer: essay }),
    fix: failing,
    audit: () => doubted('made me lead of the London analytics team', 'gave me the firm’s annual award'),
  });
  let out = await A.answer(chat, input, items);
  assert.equal(audits(calls), 1);
  assert.deepEqual(out.answers[0].warnings, [
    'check this is true: “made me lead of the London analytics team”',
    'check this is true: “gave me the firm’s annual award”',
    'check this is true: 12 isn’t in your material',
  ]);

  // A rewrite that keeps the 12 and adds a claim of its own is read again before it takes the draft's place.
  const rewrite =
    'At Finch & Partners I built an Excel model of 40 retailers’ margins in Python, presented it to 12 managing directors, and now mentor the new analysts on the desk.';
  ({ chat, calls } = fakeChat({
    answer: (q) => ({ id: q.id, answer: essay }),
    fix: () => ({ answers: [{ id: 'q1', answer: rewrite }] }),
    audit: (last) =>
      last.includes('mentor')
        ? doubted('now mentor the new analysts on the desk')
        : doubted('made me lead of the London analytics team', 'gave me the firm’s annual award'),
  }));
  out = await A.answer(chat, input, items);
  assert.equal(audits(calls), 2);
  assert.equal(out.answers[0].value, rewrite);
  assert.deepEqual(out.answers[0].warnings, [
    'check this is true: “now mentor the new analysts on the desk”',
    'check this is true: 12 isn’t in your material',
  ]);

  // A doubted claim the rewrite keeps is said once, however often the fact check finds it.
  const kept =
    'At Finch & Partners I built an Excel model of 40 retailers’ margins in Python for 12 managing directors, who made me lead of the London analytics team.';
  ({ chat, calls } = fakeChat({
    answer: (q) => ({ id: q.id, answer: essay }),
    fix: () => ({ answers: [{ id: 'q1', answer: kept }] }),
    audit: () => doubted('made me lead of the London analytics team'),
  }));
  out = await A.answer(chat, input, items);
  assert.equal(audits(calls), 2);
  assert.equal(out.answers[0].value, kept);
  assert.deepEqual(out.answers[0].warnings, [
    'check this is true: “made me lead of the London analytics team”',
    'check this is true: 12 isn’t in your material',
  ]);

  // A fact check that couldn't run says so beside the 12: never taken for one that found nothing.
  ({ chat, calls } = fakeChat({ answer: (q) => ({ id: q.id, answer: essay }), fix: failing, audit: failing }));
  out = await A.answer(chat, input, items);
  assert.equal(audits(calls), 1);
  assert.deepEqual(out.answers[0].warnings, [
    'check this is true: 12 isn’t in your material',
    'check this is true (the fact check couldn’t run)',
  ]);
});

test('answer: a draft that still has a placeholder after its fix is left for the person', async () => {
  // Another employer's name is left the same way (“prompt: with example letters…” below).
  const items = [{ id: 'a', question: 'Why do you want to join Acme Capital? (80 words max)', kind: 'textarea' }];
  const text = 'I want to join [Company] because I built an Excel model of 40 retailers’ margins in Python.';
  const { chat } = fakeChat({
    answer: (q) => ({ id: q.id, answer: text }),
    fix: (last) => ({ answers: [...last.matchAll(/^- (q\d+):/gm)].map((m) => ({ id: m[1], answer: text })) }),
  });
  const out = await A.answer(
    chat,
    { profile: profile(), kit: {}, cvText: '', job: { company: 'Acme Capital' }, today: CTX.today },
    items,
  );
  assert.deepEqual(out.answers, []);
  assert.deepEqual(out.skipped, [{ id: 'a', reason: 'couldn’t answer it from your material without inventing facts' }]);
});

test('answer: a fact check that couldn’t run leaves its drafts in, each said to be unchecked', async () => {
  const items = [{ id: 'a', question: 'Tell us about a project (80 words max)', kind: 'textarea' }];
  const essay =
    'At Finch & Partners I built an Excel model of 40 retailers’ margins in Python and cleaned three years of sales data for the desk, so I know how much careful work goes into a model people rely on.';
  for (const audit of [
    () => {
      throw new Error('The provider is overloaded.');
    },
    () => ({}),
    () => ({ unsupported: [{ id: 'q1', quote: 'words that are not in the draft', problem: 'unverified' }] }),
  ]) {
    const { chat } = fakeChat({ answer: (q) => ({ id: q.id, answer: essay }), audit });
    const out = await A.answer(
      chat,
      { profile: profile(), kit: {}, cvText: '', job: { company: 'Acme Capital' }, today: CTX.today },
      items,
    );
    assert.deepEqual(out.skipped, []);
    assert.equal(out.answers[0].value, essay);
    assert.deepEqual(out.answers[0].warnings, ['check this is true (the fact check couldn’t run)']);
  }
});

test('reuse and the answer bank: same question and options come back; similar essays are offered', () => {
  const item = { id: '1', question: 'How did you hear about us?', kind: 'select', options: ['LinkedIn', 'Other'] };
  const saved = [{ key: A.questionKey(item), value: 'Other', kind: 'choice' }];
  const { reused, rest } = A.reuse([item, { ...item, id: '2', options: ['LinkedIn', 'Job board'] }], saved);
  assert.deepEqual(
    reused.map((r) => [r.id, r.value]),
    [['1', 'Other']],
  );
  assert.deepEqual(
    rest.map((r) => r.id),
    ['2'],
  );
  const bank = [
    {
      question: 'Why do you want to work at Goldman Sachs?',
      answer: 'Because the work in markets suits what I have done so far in modelling.',
      company: 'Goldman Sachs',
      at: 1,
    },
    {
      question: 'What is your favourite colour?',
      answer: 'Blue, mostly, and sometimes green when it is sunny outside.',
      company: 'X',
      at: 2,
    },
  ];
  const prev = A.relevantPrevious([{ question: 'Why do you want to work at Acme?', kind: 'textarea' }], bank, 'Acme');
  assert.deepEqual(
    prev.map((p) => p.company),
    ['Goldman Sachs'],
  );
});

test('answers: a draft the AI wrote before is no proof of what it says; one the person changed is', async () => {
  // The last letter's answer said a prize the profile doesn't have; the person deleted it, or never saw it.
  const claim = 'I won the 2024 Harlow Prize and led 14 analysts.';
  const p = profile();
  p.story.moments = 'I like the detail of credit work, and I check a model until it ties.';
  const bankItem = {
    question: 'Why do you want to work at Goldman Sachs?',
    answer: `I like the detail of credit work, and I check a model until it ties. ${claim}`,
    company: 'Goldman Sachs',
    at: 1,
  };
  const ask = async (own) => {
    const prompts = [];
    const chat = async (messages) => {
      const system = messages[0].content;
      const text = Array.isArray(system) ? system.map((p) => p.text).join('\n') : system;
      prompts.push(text);
      if (/strict fact-checker/.test(text)) return { json: { unsupported: [] } };
      const answer = `I like the detail of credit work, which is what Acme’s desk does all day. ${claim} I would bring that care here.`;
      const json = { answers: [{ id: 'q1', evidence: [claim], posting: [], answer, basis: 'material', skip: null }] };
      return { json, text: JSON.stringify(json) };
    };
    const items = [{ id: 'a', question: 'Why do you want to work at Acme?', kind: 'textarea' }];
    const bank = [{ ...bankItem, ...(own ? { own } : {}) }];
    const input = { profile: p, kit: {}, cvText: '', job: { company: 'Acme', title: 'Analyst' }, bank };
    const out = await A.answer(chat, { ...input, today: Date.UTC(2026, 9, 2) }, items);
    const is = (text) => /strict fact-checker/.test(text);
    return {
      warnings: out.answers[0].warnings.join(' '),
      writer: prompts.find((text) => !is(text)),
      check: prompts.find(is),
    };
  };
  const draft = await ask(false);
  const theirs = await ask(true);
  // What the writer is told is the same either way: a draft still shows how a question like this was put.
  assert.equal(draft.writer, theirs.writer);
  assert.match(draft.writer, /<previous_answers>[^]*Harlow Prize/);
  // What the claim is checked against is not.
  assert.doesNotMatch(draft.check, /<previous_answers>\n|Harlow/);
  assert.match(theirs.check, /<previous_answers>[^]*Harlow Prize/);
  assert.match(draft.warnings, /check this is true: [^]*Harlow Prize/i);
  assert.doesNotMatch(theirs.warnings, /Harlow|2024|\b14\b/);
});

test('answers: a claim the person deleted from a draft is doubted for the next employer; what they wrote instead isn’t', async () => {
  // The whole way: the draft as it was saved, the box as they left it (lib/record.js), the saved answers, the next form.
  const { store } = JTF;
  const claim = 'I won the 2024 Harlow Prize.';
  const theirs = 'I play chess at county level, and I check a model until it ties.';
  const item = { key: 'k', question: 'Why do you want to work at Goldman Sachs?', kind: 'essay', basis: 'material' };
  const where = { url: 'https://jobs.gs.example.com/apply/1', company: 'Goldman Sachs', role: 'Analyst' };
  const { profile: active } = await store.getActive();
  const bankAfter = async (edit) => {
    await globalThis.chrome.storage.local.set({ answers: [] });
    const draft = `I check a model until it ties. ${claim}`;
    const entry = { ...where, profileId: active.id, items: [{ ...item, value: draft, warnings: [] }] };
    const { id } = await store.saveAnswers(entry);
    if (edit) await store.reviseAnswer({ id }, { ...item, value: theirs, draft });
    return store.answerBank(active.id);
  };
  const ask = async (bank) => {
    const chat = async (messages) => {
      const system = flat(messages)[0].content;
      if (/strict fact-checker/.test(system)) return { json: { unsupported: [] } };
      const answer = `${claim} I play chess at county level. That is the care I would bring to what Acme’s desk does all day.`;
      const json = { answers: [{ id: 'q1', evidence: [claim], posting: [], answer, basis: 'material', skip: null }] };
      return { json, text: JSON.stringify(json) };
    };
    const input = { profile: profile(), kit: {}, cvText: '', job: { company: 'Acme', title: 'Analyst' }, bank };
    const asked = [{ id: 'a', question: 'Why do you want to work at Acme?', kind: 'textarea' }];
    return (await A.answer(chat, { ...input, today: Date.UTC(2026, 9, 2) }, asked)).answers[0].warnings.join(' ');
  };
  const edited = await bankAfter(true);
  assert.deepEqual([edited.length, edited[0].answer, edited[0].own], [1, theirs, true]);
  assert.match(await ask(edited), /check this is true: [^]*Harlow Prize/i);
  assert.match(
    await ask(await bankAfter(false)),
    /check this is true: [^]*Harlow Prize/i,
    'nor does the draft back it',
  );
});

test('answers: of two answers to one question, the person’s own comes before a newer draft', () => {
  const question = 'Why do you want to work here?';
  const words = 'I like the detail of credit work, and I check a model until it ties, every time.';
  const bank = [
    { question, answer: `Draft. ${words}`, company: 'A', at: 9 },
    { question, answer: `Mine. ${words}`, company: 'B', at: 1, own: true },
  ];
  const [first] = A.relevantPrevious([{ question, kind: 'textarea' }], bank, 'Acme');
  assert.equal(first.company, 'B');
});

test('withheld: security-vetting history needs answer guidance', () => {
  const w = (question) => A.withheld({ question, kind: 'select' }, '');
  assert.equal(w('Have you been continually resident in the UK for the last 5 years?'), 'guidance');
  assert.equal(w('Do you hold or have previously held citizenship for any other countries?'), 'guidance');
  assert.equal(
    w('If you have spent more than 30 consecutive days outside of the UK in the past 5 years please provide details'),
    'guidance',
  );
  assert.equal(
    A.withheld(
      { question: 'Have you been continually resident in the UK for the last 5 years?', kind: 'select' },
      'I have lived in the UK all my life.',
    ),
    null,
  );
});

/* ------------------------------------------- the kinds the AI may also answer */

const NONE = { eeo: false, consent: false, legal: false, health: false, identity: false };
const ALL = { eeo: true, consent: true, legal: true, health: true, identity: true };
const only = (kind) => ({ ...NONE, [kind]: true });

test('withheld: each sensitive kind stays back by default and goes once allowed, on its own', () => {
  const w = (question, allow, extra) => A.withheld({ question, kind: 'select', ...extra }, '', allow);
  const cases = [
    ['eeo', 'What is your gender?', 'eeo'],
    ['consent', 'I agree to the privacy notice', 'consent', { kind: 'checkbox' }],
    ['consent', 'Signature', 'consent', { kind: 'text' }],
    ['identity', 'Please provide your National Insurance number', 'identity', { kind: 'text' }],
    ['identity', 'Date of birth', 'identity', { kind: 'date' }],
    ['legal', 'Have you ever been convicted of a criminal offence?', 'guidance'],
    ['legal', 'Have you been continually resident in the UK for the last 5 years?', 'guidance'],
    ['health', 'Do you require any reasonable adjustments during the recruitment process?', 'guidance'],
  ];
  for (const [kind, question, byDefault, extra] of cases) {
    assert.equal(w(question, undefined, extra), byDefault, `${question}: by default`);
    assert.equal(w(question, NONE, extra), byDefault, `${question}: nothing allowed`);
    assert.equal(w(question, only(kind), extra), null, `${question}: ${kind} allowed`);
    for (const other of A.SENSITIVE.filter((k) => k !== kind))
      assert.equal(w(question, only(other), extra), byDefault, `${question}: only ${other} allowed`);
  }
  // Menzies' "Did your household receive income support…?" is the rules' monitoring question.
  const support = {
    question: 'Did your household receive income support during your school years?',
    kind: 'radio',
    guess: { type: 'eeo.incomeSupport', value: '' },
  };
  assert.equal(A.withheld(support, '', NONE), 'eeo');
  assert.equal(A.withheld(support, '', only('eeo')), null);
  // A question that is legal and health at once goes only when both are allowed (or with guidance).
  const both = 'Do you have any medical condition or criminal conviction we should know about?';
  assert.equal(w(both, only('legal')), 'guidance');
  assert.equal(w(both, only('health')), 'guidance');
  assert.equal(w(both, { ...NONE, legal: true, health: true }), null);
  assert.equal(A.withheld({ question: both, kind: 'select' }, 'I have no convictions.', only('legal')), null);
  // A setting that isn't a plain true is no yes.
  assert.equal(w('What is your gender?', { eeo: 'true' }), 'eeo');
  assert.equal(w('What is your gender?', { eeo: 1 }), 'eeo');
});

test('withheld: passwords, cards and bank details, and marketing opt-ins, never go, whatever is allowed', () => {
  for (const question of [
    'Password',
    'Confirm password',
    'Card number',
    'CVV',
    'IBAN',
    'Sort code',
    'Account number',
  ]) {
    assert.equal(A.withheld({ question, kind: 'text' }, 'My IBAN is GB00 0000 0000.', ALL), 'secret', question);
    assert.equal(A.withheld({ question, kind: 'text' }, ''), 'secret', `${question}, by default`);
  }
  for (const [question, extra] of [
    ['I agree to receive marketing emails from Acme Capital', { kind: 'checkbox' }],
    ['I consent to Acme keeping my details in its talent pool for future opportunities', { kind: 'checkbox' }],
    ['By ticking this box you agree to be contacted by SMS or WhatsApp', { kind: 'checkbox' }],
    ['Updates', { kind: 'checkbox', options: ['I would like to receive the Acme newsletter'] }],
    // A box to tick that the rules don't take for an opt-in (no "agree" or "receive" in it) is still one.
    ['Keep me updated about future opportunities', { kind: 'checkbox', options: ['Yes'] }],
  ]) {
    assert.equal(A.withheld({ question, ...extra }, '', ALL), 'optin', question);
    assert.equal(A.withheld({ question, ...extra }, ''), 'optin', `${question}, by default`);
  }
  assert.equal(A.withheld({ question: 'I confirm the information I have provided is accurate' }, '', ALL), null);
  // Words an opt-in uses, in a question that is none: a written answer about other roles or keeping up to date.
  for (const question of ['What other roles at Acme interest you?', 'How do you keep up with market updates?'])
    assert.equal(A.withheld({ question, kind: 'textarea' }, ''), null, question);
});

/** A whole run with every message it sends (the answers, then the fact-check), as recorded before the change. */
async function defaultRun(allow, story) {
  const p = profile();
  if (story) Object.assign(p.story, story);
  p.personal.dob = '2004-03-09';
  Object.assign(p.eeo, { gender: 'Male', schoolType: 'State school (non-selective)' });
  Object.assign(p.compliance, { criminal: 'No', relatives: 'No' });
  const items = [
    { id: '0:1', question: 'Why do you want to join Acme Capital? (120 words max)', kind: 'textarea', required: true },
    {
      id: '0:2',
      question: 'How did you hear about us?',
      kind: 'select',
      options: ['LinkedIn', 'Online job board', 'Other'],
      guess: { type: 'job.referralSource', value: 'Trackr' },
    },
    {
      id: '0:3',
      question: 'Background',
      kind: 'select',
      options: ['Yes', 'No'],
      guess: { type: 'eeo.parentsDegree', value: 'Yes' },
    },
    { id: '0:4', question: 'Do you have any relatives working at Acme?', kind: 'select', options: ['Yes', 'No'] },
    {
      id: '0:5',
      question: 'If yes, please give details',
      kind: 'text',
      follows: { question: 'Do you have any relatives working at Acme?', answer: '' },
    },
    { id: '0:6', question: 'Are you a government official?', kind: 'radio', options: ['Yes', 'No'] },
    {
      id: '0:7',
      question: 'Have you ever been convicted of a criminal offence?',
      kind: 'select',
      options: ['Yes', 'No'],
    },
    { id: '0:8', question: 'What is your gender?', kind: 'select', options: ['Male', 'Female'] },
  ];
  const seen = [];
  const chat = async (messages) => {
    messages = flat(messages);
    seen.push(messages.map((m) => m.role + '\n' + m.content).join('\n\n'));
    const last = messages[messages.length - 1].content;
    if (/strict fact-checker/.test(messages[0].content)) return { json: { unsupported: [] } };
    const qs = JSON.parse(last.slice(last.indexOf('QUESTIONS:') + 10));
    const json = {
      answers: qs.map((q) =>
        /why/i.test(q.question)
          ? {
              id: q.id,
              answer:
                'At Finch & Partners I built an Excel model of 40 retailers’ margins in Python, and I want to bring that care to the models Acme Capital’s desk builds for its clients every day.',
            }
          : { id: q.id, skip: true, reason: 'x' },
      ),
    };
    return { json, text: JSON.stringify(json) };
  };
  const input = {
    profile: p,
    kit: { notes: 'Ran the investment society.' },
    cvText: '',
    guidance: 'I have never applied to Acme before.',
    job: { company: 'Acme Capital', title: 'Rates Summer Analyst', description: 'Rates desk.' },
    bank: [
      {
        question: 'Why do you want to work at Goldman Sachs?',
        answer: 'Because the work in markets suits what I have done so far in modelling and data.',
        company: 'Goldman Sachs',
        at: 1,
        own: true,
      },
    ],
    today: new Date('2026-10-02').getTime(),
    ...(allow !== undefined ? { allow } : {}),
  };
  const out = await A.answer(chat, input, items);
  return { seen, out };
}

const sha = (s) => require('node:crypto').createHash('sha256').update(s).digest('hex');

test('prompt: with nothing allowed, every message is byte for byte the one the eval measured', async () => {
  // The eval's numbers and the provider's prompt cache hold for these prompts: a change to them is a change to measure
  // (tests/eval) before these hashes are updated. These are the prompts tests/eval/CHANGES.md describes, to be measured
  // with the runs it names.
  const GB = '409fa535dc2647e4e1c6c18f0672a958ccce7e907715ccffc4f725af7d65b654';
  const US = '5ed6286c4d3c5e90d25a168fa9390a39703587c5f96dd687eb92d5e58efea8e3';
  const RUN = '0cc0079d1fdf7173471d016a37faf6bb10138bf93311cb78894ac343a9d8ac4c';
  for (const allow of [undefined, null, {}, NONE]) {
    assert.equal(sha(A.systemPrompt({ name: 'Alex Morgan', lang: 'en-GB', allow })), GB);
    assert.equal(sha(A.systemPrompt({ name: 'Alex Morgan', lang: 'en-US', allow })), US);
    const run = await defaultRun(allow);
    assert.equal(run.seen.length, 2, 'the answers and the fact-check');
    assert.equal(sha(run.seen.join('\n=====\n')), RUN);
    assert.deepEqual(
      run.out.skipped.filter((s) => s.withheld).map((s) => [s.id, s.withheld]),
      [
        ['0:3', 'eeo'],
        ['0:8', 'eeo'],
      ],
    );
  }
  assert.notEqual(sha(A.systemPrompt({ name: 'Alex Morgan', lang: 'en-GB', allow: only('health') })), GB);
});

test('prompt: with Your story, motivation and experience questions are told to draw on it first', async () => {
  const line =
    /^- For why they want this and for a time when they did something, look first in the part of the material headed “About the candidate, in their own words”[^\n]*$/m;
  assert.doesNotMatch(A.systemPrompt({ name: 'Alex Morgan', lang: 'en-GB' }), line);
  assert.match(A.systemPrompt({ name: 'Alex Morgan', lang: 'en-GB', story: true }), line);
  const run = await defaultRun(undefined, {
    moments: 'Found the bug in our group project’s import a week before the deadline.',
  });
  assert.match(run.seen[0], line);
  assert.match(
    run.seen[0],
    /About the candidate, in their own words:\nMoments that show how they work:\nFound the bug/,
  );
});

test('prompt: with example letters, written answers take the candidate’s voice from them, and nothing else', async () => {
  const letter = (firm) =>
    `Dear ${firm} Recruitment Team,\n\nI build things that other people rely on. Last summer I wrote the scripts that checked a charity’s donor records every night, and I learnt more from the three nights they failed than from the weeks they worked. ${'I like plain tools and plain words, and I check my own numbers twice before anyone else sees them. '.repeat(3)}\n\nYours sincerely,\nAlex Morgan`;
  const samples = [
    { id: 's1', name: 'goldman.pdf', text: letter('Goldman Sachs') },
    { id: 's2', name: 'citadel.pdf', text: letter('Citadel') },
    { id: 's3', name: 'short.pdf', text: 'Dear team, thanks.' },
  ];
  const line = /^- <writing_samples> are the candidate’s own cover letters\.[^\n]*sign-off\.$/m;
  assert.doesNotMatch(A.systemPrompt({ name: 'Alex Morgan', lang: 'en-GB' }), line);
  assert.match(A.systemPrompt({ name: 'Alex Morgan', lang: 'en-GB', voice: true }), line);

  const essay = { id: '0:1', question: 'Why do you want to join Acme Capital? (120 words max)', kind: 'textarea' };
  const choice = { id: '0:2', question: 'Do you have Python experience?', kind: 'select', options: ['Yes', 'No'] };
  const seen = [];
  const answerOf = {
    '0:1': 'At Goldman Sachs I checked donor records every night, and I want to bring that care to Acme Capital.',
    '0:2': 'Yes',
  };
  const chat = async (messages) => {
    messages = flat(messages);
    seen.push(messages);
    const last = messages[messages.length - 1].content;
    if (/strict fact-checker/.test(messages[0].content)) return { json: { unsupported: [] } };
    const qs = JSON.parse(last.slice(last.indexOf('QUESTIONS:') + 10));
    const real = {
      'Why do you want to join Acme Capital? (120 words max)': '0:1',
      'Do you have Python experience?': '0:2',
    };
    return { json: { answers: qs.map((q) => ({ id: q.id, answer: answerOf[real[q.question]] })) } };
  };
  const input = (kit) => ({
    profile: profile(),
    kit,
    cvText: 'Python, SQL. Wrote nightly checks of donor records.',
    job: { company: 'Acme Capital', title: 'Rates Summer Analyst', description: 'Rates desk.' },
    today: new Date('2026-10-02').getTime(),
  });
  const out = await A.answer(chat, input({ notes: '', samples }), [essay, choice]);
  const [system, user] = seen[0];
  assert.match(system.content, line);
  // Two letters long enough to show a voice, each from its start, with the rest of what the candidate wrote.
  assert.match(system.content, /<writing_samples>\n--- Sample 1 ---\nDear Goldman Sachs Recruitment Team/);
  assert.match(system.content, /--- Sample 2 ---\nDear Citadel/);
  assert.doesNotMatch(system.content, /Sample 3|thanks\./);
  assert.doesNotMatch(user.content, /Goldman/);
  // An answer that takes a letter's employer is sent back, as one naming another employer's earlier answer is.
  assert.ok(!out.answers.some((a) => a.id === '0:1' && /Goldman/.test(a.value)), JSON.stringify(out));

  // Without a written answer on the form, or without letters, the prompts are as before.
  seen.length = 0;
  await A.answer(chat, input({ notes: '', samples }), [choice]);
  assert.doesNotMatch(seen[0][0].content, line);
  assert.doesNotMatch(seen[0][0].content, /writing_samples/);
  seen.length = 0;
  await A.answer(chat, input({ notes: '', samples: [] }), [essay]);
  assert.doesNotMatch(seen[0][0].content, line);
  assert.doesNotMatch(seen[0][0].content, /writing_samples/);
});

test('prompt: each kind’s rules only when it is allowed, and the default rules drop what it answers', () => {
  const sys = (allow) => A.systemPrompt({ name: 'Alex Morgan', lang: 'en-GB', allow });
  const RULES = {
    eeo: /answer only from <equal_opportunity_answers>/,
    consent: /A typed signature box gets their full legal name/,
    legal: /answer as someone with nothing to declare/,
    health: /no adjustments or accommodations needed/,
    identity: /only a number or date that appears in their material/,
  };
  const none = sys(NONE);
  assert.doesNotMatch(none, /Questions the candidate has asked you to answer too/);
  for (const re of Object.values(RULES)) assert.doesNotMatch(none, re);
  for (const kind of A.SENSITIVE) {
    const one = sys(only(kind));
    assert.match(one, /^Questions the candidate has asked you to answer too$/m, kind);
    for (const [k, re] of Object.entries(RULES)) (k === kind ? assert.match : assert.doesNotMatch)(one, re, kind);
  }
  assert.match(
    none,
    /^- Never answer diversity or equal-opportunity monitoring \([^)]*\), declarations, consents or signatures: skip them\.$/m,
  );
  assert.match(sys(only('eeo')), /^- Never answer declarations, consents or signatures: skip them\.$/m);
  assert.doesNotMatch(sys(only('eeo')), /Never answer diversity/);
  assert.match(
    sys(only('consent')),
    /^- Never answer diversity or equal-opportunity monitoring \([^)]*\): skip them\.$/m,
  );
  assert.doesNotMatch(sys({ ...NONE, eeo: true, consent: true }), /^- Never answer/m);
  assert.match(
    none,
    /a relative, an offer, a visa detail, a grade not stated, a criminal, regulatory or health matter\)/,
  );
  assert.match(
    sys(only('legal')),
    /a past application, an offer, a visa detail, a grade not stated, a health matter\)/,
  );
  assert.match(
    sys(only('health')),
    /a relative, an offer, a visa detail, a grade not stated, a criminal or regulatory matter\)/,
  );
  assert.match(
    sys({ ...NONE, legal: true, health: true }),
    /\(a score, an ID, a referee or referrer, a past application, an offer, a visa detail, a grade not stated\)\. Never guess/,
  );
  // Never inferred, never opted in, never made up.
  assert.match(sys(ALL), /Never infer race, ethnicity, gender, religion, sexuality, disability or background/);
  assert.match(sys(ALL), /Never opt in to marketing/);
  assert.match(sys(ALL), /Never make one up/);
});

test('questionJson: the answer before a question only when the model may see that question itself', () => {
  const after = (question, answer, allow, guidance) =>
    A.questionJson(
      {
        id: 'q1',
        question: 'Anything else you would like us to know?',
        kind: 'textarea',
        follows: { question, answer },
      },
      [],
      allow,
      guidance,
    ).follows.answer;
  // Typed into boxes the rules didn't recognise: never repeated to the model, whatever is allowed for secrets.
  assert.equal(after('Date of birth', '1990-12-10'), '(withheld)');
  assert.equal(after('National Insurance number', 'QQ123456C'), '(withheld)');
  assert.equal(after('Password', 'hunter2'), '(withheld)');
  assert.equal(after('Password', 'hunter2', ALL), '(withheld)');
  assert.equal(after('Card number', '4242 4242 4242 4242', ALL), '(withheld)');
  assert.equal(after('What is your ethnicity?', 'Asian – Chinese'), '(withheld)');
  assert.equal(after('Have you ever been convicted of a criminal offence?', 'No'), '(withheld)');
  // A kind the candidate lets the model answer (or guidance it may follow) lets its answer through too.
  assert.equal(after('National Insurance number', 'QQ123456C', only('identity')), 'QQ123456C');
  assert.equal(after('What is your ethnicity?', 'Asian – Chinese', only('eeo')), 'Asian – Chinese');
  assert.equal(after('Have you ever been convicted of a criminal offence?', 'No', only('legal')), 'No');
  assert.equal(after('Have you ever been convicted of a criminal offence?', 'No', NONE, 'No convictions.'), 'No');
  // Anything else as before.
  assert.equal(after('Do you have any other offers?', 'Yes'), 'Yes');
  assert.equal(after('Date of birth', ''), '(not answered)');
});

test('questionJson: a monitoring answer and relatives at the employer, only as the candidate allows', () => {
  const eeo = {
    question: 'Gender',
    kind: 'select',
    options: ['Woman', 'Man'],
    guess: { type: 'eeo.gender', value: 'Female' },
  };
  assert.equal(A.questionJson(eeo).profileValue, undefined);
  assert.equal(A.questionJson(eeo, [], only('legal')).profileValue, undefined);
  assert.equal(A.questionJson(eeo, [], only('eeo')).profileValue, 'Female');
  const relatives = { question: 'Do you have any relatives working at Acme?', kind: 'select', options: ['Yes', 'No'] };
  assert.equal(A.questionJson(relatives).answerOnlyFrom, 'material or guidance');
  assert.equal(A.questionJson(relatives, [], only('eeo')).answerOnlyFrom, 'material or guidance');
  assert.equal(A.questionJson(relatives, [], only('legal')).answerOnlyFrom, undefined);
  // A referral or an earlier application is still the candidate's alone to tell.
  for (const question of ['Who referred you? (a friend, a family member…)', 'Have you applied to Acme before?'])
    assert.equal(A.questionJson({ question, kind: 'text' }, [], ALL).answerOnlyFrom, 'material or guidance', question);
});

test('answer: diversity questions once allowed, from the candidate’s own answers in a block of their own', async () => {
  const p = profile();
  Object.assign(p.eeo, { gender: 'Female', schoolType: 'State school (non-selective)' });
  const items = [
    {
      id: '0:1',
      question: 'What is your gender?',
      kind: 'select',
      options: ['Woman', 'Man', 'Prefer not to say'],
      guess: { type: 'eeo.gender', value: 'Female' },
    },
    {
      id: '0:2',
      question: 'What is your religion?',
      kind: 'select',
      options: ['Christian', 'None', 'Prefer not to say'],
    },
  ];
  const script = { answer: (q) => ({ id: q.id, answer: /gender/i.test(q.question) ? 'Woman' : 'Prefer not to say' }) };
  const input = { profile: p, kit: {}, cvText: '', job: { company: 'Acme Capital' }, today: CTX.today };

  const off = fakeChat(script);
  const before = await A.answer(off.chat, input, items);
  assert.equal(off.calls.length, 0, 'nothing is sent');
  const reason = 'diversity question: yours, or let the AI answer these in Settings › Cover letters & AI';
  assert.deepEqual(
    before.skipped.map((s) => [s.withheld, s.reason]),
    [
      ['eeo', reason],
      ['eeo', reason],
    ],
  );

  const on = fakeChat(script);
  const after = await A.answer(on.chat, { ...input, allow: only('eeo') }, items);
  const { system, last: sent } = on.calls[0];
  assert.match(
    system,
    /<equal_opportunity_answers>\nThe candidate’s own[^\n]*\nGender: Female\nType of school \(age 11–16\): State school \(non-selective\)\n/,
  );
  assert.doesNotMatch(system + sent, /Religion or belief:/, 'an answer left on “— don’t fill —” isn’t listed');
  assert.match(sent, /"profileValue": "Female"/);
  assert.match(system, /answer only from <equal_opportunity_answers>/);
  assert.deepEqual(
    after.answers.map((a) => [a.id, a.value]),
    [
      ['0:1', 'Woman'],
      ['0:2', 'Prefer not to say'],
    ],
  );
  // Nothing in Voluntary disclosures: the block says so, and every monitoring question gets its declining option.
  const empty = fakeChat(script);
  await A.answer(empty.chat, { ...input, profile: profile(), allow: only('eeo') }, items);
  assert.match(empty.calls[0].system, /<equal_opportunity_answers>\n[^\n]*\n\(none\)\n/);
  // The other kinds never send it.
  const rest = fakeChat(script);
  await A.answer(rest.chat, { ...input, allow: { ...ALL, eeo: false } }, [
    ...items,
    { id: '0:3', question: 'Why Acme?', kind: 'textarea' },
  ]);
  assert.doesNotMatch(rest.calls[0].system + rest.calls[0].last, /<equal_opportunity_answers>\n|Gender: Female/);
});

test('answer: with legal allowed, “nothing to declare” survives the checks and the fact-check; nothing else does', async () => {
  const p = profile();
  p.compliance.criminal = 'No';
  const DECLARE =
    'I have no criminal convictions, cautions or pending charges, and I have never been the subject of regulatory or disciplinary action by a regulator, an employer or a university at any point.';
  const WHY =
    'At Finch & Partners I built an Excel model of 40 retailers’ margins in Python, and I am not afraid of the long hours that Acme Capital’s Rates desk asks of its analysts every single week.';
  const items = [
    {
      id: '0:1',
      question: 'Are you, or is any member of your family, a government official?',
      kind: 'radio',
      options: ['Yes', 'No'],
    },
    {
      id: '0:2',
      question: 'Please give details of any criminal convictions or regulatory history (100 words)',
      kind: 'textarea',
    },
    { id: '0:3', question: 'Why do you want to join Acme Capital? (100 words)', kind: 'textarea' },
  ];
  const script = {
    answer: (q) => ({
      id: q.id,
      answer: /government/.test(q.question) ? 'No' : /details/.test(q.question) ? DECLARE : WHY,
    }),
    audit: () => ({
      unsupported: [
        { id: 'q2', quote: 'I have no criminal convictions, cautions or pending charges', problem: 'not stated' },
        { id: 'q3', quote: 'I am not afraid of the long hours', problem: 'not stated' },
      ],
    }),
    fix: (last) => ({
      answers: [...last.matchAll(/^- (q\d+):/gm)].map((m) => ({ id: m[1], skip: true, reason: 'unsure' })),
    }),
  };
  const input = { profile: p, kit: {}, cvText: '', job: { company: 'Acme Capital' }, today: CTX.today };

  const on = fakeChat(script);
  const out = await A.answer(on.chat, { ...input, allow: only('legal') }, items);
  const byId = Object.fromEntries(out.answers.map((a) => [a.id, a]));
  assert.equal(byId['0:1'].value, 'No', 'the government-official question the profile left empty');
  assert.equal(byId['0:2'].value, DECLARE);
  assert.deepEqual(byId['0:2'].warnings, []);
  assert.equal(byId['0:3'], undefined, 'a doubt about anything else still sends it back, and the skip stands');
  const fixes = on.calls.filter((c) => /^Some answers need fixing/.test(c.last));
  assert.equal(fixes.length, 1);
  assert.match(fixes[0].last, /^- q3:/m);
  assert.doesNotMatch(fixes[0].last, /^- q2:/m);
  // What the model and the fact-check see: the profile's declarations, and the standing answers.
  assert.match(on.calls[0].system, /Has criminal convictions: No/);
  assert.match(on.calls[0].system, /answer as someone with nothing to declare/);
  const audit = on.calls.find((c) => /strict fact-checker/.test(c.system));
  assert.match(audit.system, /<standing_answers>\nNo criminal convictions/);

  // Without it (but with guidance, so it is asked), the same doubt sends the answer back.
  const off = fakeChat(script);
  const before = await A.answer(off.chat, { ...input, guidance: 'Answer legal questions honestly.' }, items);
  assert.ok(!before.answers.some((a) => a.id === '0:2'));
  assert.match(off.calls.find((c) => /^Some answers need fixing/.test(c.last)).last, /^- q2:/m);
  assert.doesNotMatch(off.calls[0].system + off.calls[0].last, /Has criminal convictions/);
  assert.doesNotMatch(off.calls.find((c) => /strict fact-checker/.test(c.system)).system, /<standing_answers>/);
});

test('answer: health questions once allowed; every reason left says why, and where to switch it on', async () => {
  const items = [
    {
      id: 'a',
      question: 'Do you require any reasonable adjustments during the recruitment process?',
      kind: 'select',
      options: ['Yes', 'No'],
    },
    {
      id: 'b',
      question: 'Have you ever been convicted of a criminal offence?',
      kind: 'select',
      options: ['Yes', 'No'],
    },
    { id: 'c', question: 'Password', kind: 'text' },
    { id: 'd', question: 'I agree to receive marketing emails', kind: 'checkbox' },
    { id: 'e', question: 'Signature', kind: 'text' },
    { id: 'f', question: 'Student ID number', kind: 'text' },
  ];
  const { chat, calls } = fakeChat({ answer: (q) => ({ id: q.id, answer: 'No' }) });
  const out = await A.answer(chat, { profile: profile(), kit: {}, cvText: '', job: {}, allow: only('health') }, items);
  assert.deepEqual(
    out.answers.map((a) => [a.id, a.value]),
    [['a', 'No']],
  );
  assert.match(calls[0].system, /no adjustments or accommodations needed/);
  const settings = 'Settings › Cover letters & AI';
  assert.deepEqual(Object.fromEntries(out.skipped.map((s) => [s.id, [s.withheld, s.reason]])), {
    b: ['guidance', `add how to answer this to your answer guidance, or let the AI answer these in ${settings}`],
    c: ['secret', 'a password or bank details: never sent to the AI'],
    d: ['optin', 'a marketing or talent-pool opt-in: always yours'],
    e: ['consent', `a declaration for you to confirm, or let the AI confirm these in ${settings}`],
    f: ['identity', `an ID number or date of birth: yours, or let the AI answer these in ${settings}`],
  });
});

test('answer: declarations once allowed: a typed signature is the full legal name; marketing is never picked', async () => {
  const p = profile();
  Object.assign(p.personal, { middleName: 'James', preferredName: 'Al' });
  const items = [
    { id: 's', question: 'Signature', kind: 'text' },
    { id: 't', question: 'I confirm the information I have provided is accurate and complete', kind: 'checkbox' },
    {
      id: 'u',
      question: 'Please confirm that you agree to the following',
      kind: 'checkboxes',
      options: ['I agree to the candidate privacy notice', 'Keep me updated about future opportunities'],
      multiple: true,
    },
    { id: 'v', question: 'I agree to receive marketing emails from Acme', kind: 'checkbox' },
    {
      id: 'w',
      question: 'Please disclose whether AI tools were used to help with this application.',
      kind: 'textarea',
    },
  ];
  const REPLIES = {
    Signature: 'Alex James Morgan',
    'Please confirm that you agree to the following': [
      'I agree to the candidate privacy notice',
      'Keep me updated about future opportunities',
    ],
    'Please disclose whether AI tools were used to help with this application.':
      'Yes: AI tools helped me draft the written answers in this application.',
  };
  const { chat, calls } = fakeChat({ answer: (q) => ({ id: q.id, answer: REPLIES[q.question] || 'Yes' }) });
  const out = await A.answer(chat, { profile: p, kit: {}, cvText: '', job: {}, allow: only('consent') }, items);
  const byId = Object.fromEntries(out.answers.map((a) => [a.id, a.value]));
  assert.equal(byId.s, 'Alex James Morgan');
  assert.equal(byId.t, 'Yes');
  assert.deepEqual(byId.u, ['I agree to the candidate privacy notice'], 'the opt-in among them is left');
  assert.match(byId.w, /AI tools helped me draft/);
  assert.equal(out.skipped.find((s) => s.id === 'v').withheld, 'optin');
  assert.doesNotMatch(calls[0].last, /marketing emails/, 'an opt-in is never even asked');
  assert.match(calls[0].system, /Full legal name \(for a typed signature\): Alex James Morgan/);
  assert.match(calls[0].system, /Never opt in to marketing/);
});

test('answer: an ID number or date of birth only as the candidate’s own material gives it', async () => {
  const p = profile();
  p.personal.dob = '2004-03-09';
  const items = [
    { id: 'ni', question: 'National Insurance number', kind: 'text' },
    { id: 'dob', question: 'Date of birth', kind: 'date' },
    { id: 'dob2', question: 'Date of birth (DD/MM/YYYY)', kind: 'text' },
    { id: 'sid', question: 'Student ID number', kind: 'text' },
    { id: 'pp', question: 'Passport number', kind: 'number' },
    { id: 'ucas', question: 'UCAS ID', kind: 'text' },
  ];
  const REPLIES = {
    'National Insurance number': 'QQ 12 34 56 C',
    'Date of birth': '2004-03-09',
    'Date of birth (DD/MM/YYYY)': '09/03/2004',
    'Student ID number': '20240931',
    'Passport number': '40',
    'UCAS ID': '123-456-7890',
  };
  const script = { answer: (q) => ({ id: q.id, answer: REPLIES[q.question] }) };
  const input = {
    profile: p,
    kit: {},
    cvText: '',
    guidance: 'My National Insurance number is QQ123456C. My UCAS ID is 123-456-7890.',
    job: { company: 'Acme Capital', description: 'Job reference 20240931.' },
    today: CTX.today,
  };
  const off = fakeChat(script);
  const before = await A.answer(off.chat, input, items);
  assert.equal(off.calls.length, 0);
  assert.ok(before.skipped.every((s) => s.withheld === 'identity'));

  const on = fakeChat(script);
  const out = await A.answer(on.chat, { ...input, allow: only('identity') }, items);
  assert.deepEqual(Object.fromEntries(out.answers.map((a) => [a.id, a.value])), {
    ni: 'QQ 12 34 56 C',
    dob: '2004-03-09',
    dob2: '09/03/2004',
    ucas: '123-456-7890',
  });
  const left = Object.fromEntries(out.skipped.map((s) => [s.id, s.reason]));
  assert.match(left.sid, /isn’t in your material/, 'the posting’s reference is not the candidate’s student number');
  assert.match(left.pp, /isn’t in your material/, '“40 retailers” is not a passport number');
  assert.match(on.calls[0].system, /Date of birth: 2004-03-09/);
  // The date of birth goes only with ID questions.
  const legal = fakeChat(script);
  await A.answer(legal.chat, { ...input, allow: only('legal') }, [
    { id: 'x', question: 'Why Acme?', kind: 'textarea' },
  ]);
  assert.doesNotMatch(legal.calls[0].system + legal.calls[0].last, /Date of birth: /);
});

test('inMaterial: a number as the material writes it, spacing aside; a date however it is written', () => {
  const own = 'Name: Alex Morgan\nDate of birth: 2004-03-09\nNI: QQ123456C\nBuilt a model of 40 retailers in 2025.';
  assert.equal(A.inMaterial('QQ 12 34 56 C', own), true);
  assert.equal(A.inMaterial('qq123456c', own), true);
  assert.equal(A.inMaterial('QQ123456D', own), false);
  assert.equal(A.inMaterial('09/03/2004', own), true);
  assert.equal(A.inMaterial('9 March 2004', own), true);
  assert.equal(A.inMaterial('March 9, 2004', own), true);
  assert.equal(A.inMaterial('10/03/2004', own), false);
  assert.equal(A.inMaterial('2004', own), false, 'a year alone is no date of birth, and too short for an ID');
  assert.equal(A.inMaterial('2004-03', own), true, 'the month and year of the date of birth');
  assert.equal(A.inMaterial('2005-03', own), false);
  // Never pieced together from neighbouring words, nor anything without a number.
  assert.equal(A.inMaterial('402025', own), false);
  assert.equal(A.inMaterial('N/A', own), false);
  assert.equal(A.inMaterial('My NI number is QQ123456C', own), false);
});

test('application facts: adjustments only go when health questions can; clearance always', async () => {
  const p = profile();
  Object.assign(p.job, { adjustments: 'Yes', clearance: 'SC', clearanceEligible: 'Yes' });
  const ADJUST = /Needs adjustments in the recruitment process: Yes/;
  const CLEARANCE = /Security clearance held: SC\nCould obtain security clearance: Yes/;
  const facts = (allow, guidance) => A.applicationFacts(p, allow, guidance);
  assert.doesNotMatch(facts(), ADJUST);
  // "Do you hold an active security clearance?" goes to the AI by default, so the answer to it does too.
  assert.match(facts(), CLEARANCE);
  assert.doesNotMatch(facts(only('legal')), ADJUST);
  assert.match(facts(only('health')), ADJUST);
  assert.match(facts(only('legal')), CLEARANCE);
  // With answer guidance, legal and health questions go (withheld()), and so do these.
  assert.match(facts(NONE, 'I need extra time in written tests.'), ADJUST);
  assert.match(facts(NONE, 'I need extra time in written tests.'), CLEARANCE);
  assert.match(A.candidateText({ profile: p, kit: { answerNotes: 'No convictions.' }, cvText: '' }), ADJUST);

  // The adjustments question is withheld, and its answer doesn't ride along with an unrelated one.
  const sent = [];
  const chat = async (messages) => {
    messages = flat(messages);
    sent.push(messages.map((m) => m.content).join('\n'));
    const last = messages.at(-1).content;
    if (!last.includes('QUESTIONS:')) return { json: { unsupported: [] } };
    const qs = JSON.parse(last.slice(last.indexOf('QUESTIONS:') + 10));
    return { json: { answers: qs.map((q) => ({ id: q.id, skip: true })) } };
  };
  const items = [
    {
      id: '0:1',
      question: 'Do you require any reasonable adjustments during the interview process?',
      kind: 'select',
      options: ['Yes', 'No'],
    },
    { id: '0:2', question: 'Which office would you prefer?', kind: 'select', options: ['London', 'Paris'] },
  ];
  const out = await A.answer(chat, { profile: p, kit: {}, cvText: '', job: { company: 'Acme' }, bank: [] }, items);
  assert.equal(out.skipped.find((s) => s.id === '0:1').withheld, 'guidance');
  assert.doesNotMatch(sent.join('\n'), /adjustments in the recruitment process/);
});

test('application facts: applied here before says Yes where the log does, never which or when; nothing else changes', async () => {
  const p = profile();
  p.compliance.previouslyApplied = 'No';
  const line = (text) => text.match(/Has applied to this employer before: .*/)?.[0];
  assert.equal(line(A.applicationFacts(p)), 'Has applied to this employer before: No');
  // With nothing in the log the facts are the ones they were, to the byte.
  for (const here of [undefined, {}, { appliedBefore: false }])
    assert.equal(A.applicationFacts(p, undefined, '', here), A.applicationFacts(p));
  const told = A.applicationFacts(p, undefined, '', { appliedBefore: true });
  assert.equal(told, A.applicationFacts(p).replace('employer before: No', 'employer before: Yes'));
  assert.equal(line(A.applicationFacts(p, undefined, '', { appliedBefore: null })), undefined);
  // Somebody with a job there in their CV isn't said never to have had one.
  p.compliance.previouslyEmployed = 'No';
  assert.match(A.applicationFacts(p), /Has worked for this employer before: No/);
  assert.doesNotMatch(A.applicationFacts(p, undefined, '', { workedBefore: null }), /Has worked for this employer/);
  p.compliance.previouslyEmployed = '';
  p.compliance.previouslyApplied = '';
  assert.equal(line(A.applicationFacts(p)), undefined);
  assert.equal(
    line(A.applicationFacts(p, undefined, '', { appliedBefore: true })),
    'Has applied to this employer before: Yes',
  );
  // It goes in every prompt of a run, whatever else is in `here`: nothing of the application itself.
  const sent = [];
  const chat = async (messages) => {
    sent.push(
      flat(messages)
        .map((m) => m.content)
        .join('\n'),
    );
    return { json: { answers: [{ id: '0:1', skip: true }], unsupported: [] } };
  };
  const items = [
    { id: '0:1', question: 'Which office would you prefer?', kind: 'select', options: ['London', 'Paris'] },
  ];
  const input = { profile: p, kit: {}, cvText: '', job: { company: 'Acme' }, bank: [] };
  await A.answer(chat, { ...input, here: { appliedBefore: true } }, items);
  assert.match(sent.join('\n'), /Has applied to this employer before: Yes/);
});

test('answer: a batch whose call fails leaves only its own questions; stopped or all failed, the run fails', async () => {
  const p = profile();
  const items = Array.from({ length: 12 }, (_, i) => ({
    id: `0:${i}`,
    question: `Which office would you prefer, option set ${i}?`,
    kind: 'select',
    options: ['London', 'Paris'],
  }));
  const run = (fail) => {
    let n = 0;
    const chat = async (messages, { signal } = {}) => {
      messages = flat(messages);
      const last = messages.at(-1).content;
      if (!last.includes('QUESTIONS:')) return { json: { unsupported: [] } };
      const qs = JSON.parse(last.slice(last.indexOf('QUESTIONS:') + 10));
      if (fail(n++, signal)) throw new JTF.ai.AIError('The model’s reply was not valid JSON.', { code: 'json' });
      return { json: { answers: qs.map((q) => ({ id: q.id, answer: 'London', basis: 'material' })) } };
    };
    return chat;
  };
  const input = { profile: p, kit: {}, cvText: '', job: { company: 'Acme' }, bank: [] };
  // The second batch (questions 11 and 12) fails: the first batch's ten answers still go in.
  const out = await A.answer(
    run((n) => n === 1),
    input,
    items,
  );
  assert.equal(out.answers.length, 10);
  assert.deepEqual(
    out.skipped.map((s) => [s.id, s.reason]),
    [
      ['0:10', 'the AI’s reply failed: The model’s reply was not valid JSON.'],
      ['0:11', 'the AI’s reply failed: The model’s reply was not valid JSON.'],
    ],
  );
  await assert.rejects(
    A.answer(
      run(() => true),
      input,
      items,
    ),
    /not valid JSON/,
  );
  // Stopped: nothing goes in, whatever the other batch managed.
  const controller = new AbortController();
  const stop = run((n) => {
    if (n !== 1) return false;
    controller.abort();
    return true;
  });
  await assert.rejects(A.answer(stop, input, items, { signal: controller.signal }), /not valid JSON/);
});

test('a follow-up is another question under another question (Norwest’s “If yes, please explain”, three times)', () => {
  const under = (id, question) => ({
    id,
    question: 'If yes, please explain',
    kind: 'textarea',
    follows: { question, answer: 'Yes' },
  });
  const business = under('1', 'Do you own your own business?');
  const boards = under('2', 'Do you have any fiduciary appointments or board of directors positions?');
  assert.equal(A.questionKey(business), A.questionKey(boards), 'the same words…');
  assert.notEqual(A.askedKey(business), A.askedKey(boards), '…asked twice over');
  assert.equal(A.askedKey(business), A.askedKey({ ...business, id: '9' }));
  // A question that says what it asks is the same one whatever has been drawn above it since.
  const why = { id: '3', question: 'Why do you want to work at Norwest?', kind: 'textarea' };
  assert.equal(
    A.askedKey({ ...why, follows: { question: 'If yes, please explain' } }),
    A.askedKey({ ...why, follows: { question: 'Do you own your own business?' } }),
  );
  // Nor is one that begins like a follow-up: the box above it was filled or drawn meanwhile, and the model has declined it.
  for (const question of [
    'Describe your trading experience',
    'If you could work on any desk, which would it be?',
    'Please provide your GitHub URL',
    'Reason for applying to Norwest',
    'State your expected salary',
  ])
    assert.equal(
      A.askedKey({ question, follows: { question: 'Notice period' } }),
      A.askedKey({ question, follows: null }),
      question,
    );
  // A form in German asks it so too, and "When was this?" under "Please explain" goes with the question above them both.
  const german = (question) => ({ question: 'Falls ja, bitte erläutern', follows: { question } });
  assert.notEqual(A.askedKey(german('Haben Sie Nebentätigkeiten?')), A.askedKey(german('Sind Sie vorbestraft?')));
  const when = (on) => ({ question: 'Please give details', follows: on });
  assert.notEqual(A.askedKey(when(business)), A.askedKey(when(boards)));
  // What was written for one is never put under the other, nor what was kept without saying which it was for.
  const saved = [{ key: A.askedKey(business), value: 'I tutor maths.', kind: 'essay' }];
  assert.deepEqual(A.reuse([boards], saved).reused, []);
  assert.equal(A.reuse([business], saved).reused[0].value, 'I tutor maths.');
  assert.deepEqual(A.reuse([boards], [{ ...saved[0], key: A.questionKey(business) }]).reused, []);
  // Each has its own back when all of them are empty again.
  const both = [...saved, { key: A.askedKey(boards), value: 'A school’s governor.', kind: 'essay' }];
  assert.deepEqual(
    A.reuse([business, boards], both).reused.map((r) => [r.id, r.value]),
    [
      ['1', 'I tutor maths.'],
      ['2', 'A school’s governor.'],
    ],
  );
});

// Lloyds' Workday questionnaire: twenty dropdowns that once all read "Select One Required", their steps at one address.
test('questions that can’t be told apart never share an answer, a follow-up link or a key', () => {
  const understood = (id, section, context) => ({
    id,
    question: 'I have read and understood',
    kind: 'combo',
    options: ['Yes', 'No'],
    section,
    context,
  });
  const a = understood('1', 'Application Questions 2 of 3', 'Reasonable adjustments during recruitment process…');
  const b = understood('2', 'Application Questions 2 of 3', 'Please, have a look at the Preparation Hub…');
  const c = understood('3', 'Application Questions 3 of 3', '');
  // The heading a question stands under is part of what it is: the next step's is another question.
  assert.equal(A.questionKey(a), A.questionKey(b));
  assert.notEqual(A.questionKey(a), A.questionKey(c));
  const saved = [
    { key: A.questionKey(a), value: 'No', kind: 'choice' },
    { key: A.questionKey(c), value: 'Yes', kind: 'choice' },
  ];
  // Two that read the same on one page are each asked anew: one saved answer never goes into both.
  const twice = A.reuse([a, b, c], saved);
  assert.deepEqual(
    twice.reused.map((r) => [r.id, r.value]),
    [['3', 'Yes']],
  );
  assert.deepEqual(
    twice.rest.map((r) => r.id),
    ['1', '2'],
  );
  assert.deepEqual(
    A.reuse([a], saved).reused.map((r) => r.value),
    ['No'],
  );

  // "The question before" is linked by id only when one question in the list reads so.
  const next = {
    id: '9',
    question: 'If no, why not?',
    kind: 'text',
    follows: { question: 'I have read and understood', answer: '' },
  };
  assert.equal(A.questionJson(next, [a, next]).follows.id, '1');
  const unsure = A.questionJson(next, [a, b, next]).follows;
  assert.equal(unsure.id, undefined);
  assert.equal(unsure.answer, '(not answered)');
});

test('the rest of a long question goes with it as help, and still says what kind of question it is', () => {
  const employed = {
    id: '1',
    question: 'Are you currently employed by Lloyds Banking Group?',
    kind: 'combo',
    options: ['Yes', 'No'],
    context:
      'Important: Information for Contingent Workers and Lloyds Banking Group employees: • If you are a contingent worker (employed by a third party to work at Lloyds Banking Group), you must apply via the Contingent Worker careers site and answer ‘No’ to this question.',
  };
  const q = A.questionJson(employed);
  assert.equal(q.question, 'Are you currently employed by Lloyds Banking Group?');
  assert.match(q.help, /contingent worker.*answer ‘No’ to this question/);
  // With none, a question is sent as before.
  assert.equal(A.questionJson({ ...employed, context: '' }).help, undefined);

  const w = (item, allow) => A.withheld({ kind: 'combo', options: ['Yes', 'No'], ...item }, '', allow);
  // A legal question by the paragraphs over it, though its asked line says little.
  assert.equal(
    w({
      question: 'Do you have any to declare?',
      context: 'Criminal convictions. We ask every applicant about unspent convictions.',
    }),
    'guidance',
  );
  // Credit history is a legal matter, kept back without guidance or the setting.
  for (const question of [
    'Do you have four or more County Court Judgements or judgment debts?',
    'We need to know a little bit about your credit history. Do you have a non-discharged bankruptcy or an individual voluntary arrangement (in Scotland a trust deed)',
    'Have you ever been dismissed from a previous employer?',
  ]) {
    assert.equal(w({ question }), 'guidance', question);
    assert.equal(w({ question }, { legal: true }), null, question);
  }
  // Extra time in an assessment is a health question, though it never says "reasonable adjustments".
  for (const question of [
    'Do you require an industry standard adjustment of 25%?',
    'For the Job Insight Assessment do you require an industry standard adjustment of 25%?',
    'Will you need extra time in our online tests?',
  ]) {
    assert.equal(w({ question }), 'guidance', question);
    assert.equal(w({ question }, { health: true }), null, question);
  }
  // The statement to agree to is a declaration, whatever stands over it; the paragraphs on adjustments around
  // another question don't make that one a health question.
  assert.equal(
    w({ question: 'I have read and understood', context: 'Reasonable adjustments during recruitment process…' }),
    'consent',
  );
  assert.equal(
    w({
      question: 'Are you able to commit to three days a week in the office?',
      context: 'If you need an accommodation, we’ll partner with you.',
    }),
    null,
  );
});

test('withheld: bare retail, SMS, WhatsApp and checkout-wallet opt-ins and card secrets never go under any setting', () => {
  for (const [question, extra] of [
    ['Email me with news and offers', { kind: 'checkbox' }],
    ['Email me with news and offers', {}],
    ['Text me with news and offers', { kind: 'checkbox' }],
    ['Text me with news and offers', {}],
    ['WhatsApp', { kind: 'radio', options: ['Yes', 'No'] }],
    ['WhatsApp', {}],
    ['SMS', { kind: 'radio', options: ['Yes', 'No'] }],
    ['Save my info for faster checkout', { kind: 'checkbox' }],
    ['Save my information for a faster checkout', {}],
    ['Save this card for future purchases', { kind: 'checkbox' }],
    ['I don’t want to receive emails about Mailchimp, related products, and feature updates', { kind: 'checkbox' }],
    ['Can we stay in touch?', { kind: 'radio', options: ['Yes', 'No'] }],
    ['Newsletter', { kind: 'checkbox' }],
    ['Newsletter', { kind: 'radio', options: ['Yes', 'No'] }],
    ['Communication preference', { kind: 'radio', options: ['Yes - I consent to receiving SMS text messages', 'No'] }],
    ['Mobile phone', { kind: 'tel', section: 'Text offers', help: 'Stay up to date on exclusive discounts' }],
  ]) {
    assert.equal(A.withheld({ question, ...extra }, '', ALL), 'optin', `${question} (ALL)`);
    assert.equal(A.withheld({ question, ...extra }, ''), 'optin', `${question} (default)`);
    assert.equal(A.withheld({ question, ...extra }, ALL), 'optin', `${question} (2-arg allow)`);
  }
  for (const question of [
    'CVC',
    'Security code',
    'Card security code',
    'Credit card number',
    'Bank routing number',
    'Name on card',
    'Passcode',
  ]) {
    assert.equal(A.withheld({ question, kind: 'text' }, 'CVC is 123', ALL), 'secret', question);
    assert.equal(A.withheld({ question, kind: 'text' }, ALL), 'secret', `${question} (2-arg allow)`);
  }
  // 2-arg call withheld(item, aiSensitive) never mistakes the allow object for answer guidance.
  assert.equal(
    A.withheld({ question: 'Have you ever been convicted of a criminal offence?', kind: 'select' }, NONE),
    'guidance',
  );
  assert.equal(
    A.withheld({ question: 'Have you ever been convicted of a criminal offence?', kind: 'select' }, only('legal')),
    null,
  );
  // Legitimate questions that merely mention words like "Newsletter" in referral options or "other roles" stay allowed.
  assert.equal(
    A.withheld(
      { question: 'How did you hear about us?', kind: 'select', options: ['LinkedIn', 'Newsletter', 'Other'] },
      '',
    ),
    null,
  );
  assert.equal(
    A.withheld(
      { question: 'Which other roles at Acme interest you?', kind: 'checkboxes', options: ['Trading', 'Quant'] },
      '',
    ),
    null,
  );
  assert.equal(A.withheld({ question: 'What is your dietary requirement?', kind: 'text' }, ''), null);
});

test('general forms: checkout and account are hard-blocked; questionnaires require aiQuestionnaires opt-in', async () => {
  const p = profile();
  p.personal.organization = 'Northwind Labs';
  p.customAnswers = [
    { id: 'ca1', question: 'T-shirt size', answer: 'M', scope: 'any', host: '' },
    { id: 'ca2', question: 'Dietary requirements', answer: 'Vegetarian', scope: 'any', host: '' },
    { id: 'ca3', question: 'Internal team code', answer: 'ALPHA', scope: 'host', host: 'forms.northwind.example' },
    { id: 'ca4', question: 'Other site secret code', answer: 'BETA', scope: 'host', host: 'other.example' },
  ];
  const items = [
    { id: 'q1', question: 'What is your T-shirt size?', kind: 'select', options: ['S', 'M', 'L'] },
    { id: 'q2', question: 'What is your favourite movie?', kind: 'text' },
    { id: 'q3', question: 'Email me with news and offers', kind: 'checkbox' },
    { id: 'q4', question: 'WhatsApp', kind: 'radio', options: ['Yes', 'No'] },
    { id: 'q5', question: 'Save my info for faster checkout', kind: 'checkbox' },
    { id: 'q6', question: 'Card number', kind: 'text' },
    { id: 'q7', question: 'What is your gender?', kind: 'select', options: ['Male', 'Female'] },
    { id: 'q8', question: 'Which team are you with?', kind: 'text' },
  ];

  // 1. Checkout and account forms are hard-blocked even with aiQuestionnaires: true and ALL aiSensitive.
  for (const formKind of ['checkout', 'account']) {
    const mock = fakeChat({ answer: (q) => ({ id: q.id, answer: 'M' }) });
    const out = await A.answer(
      mock.chat,
      { profile: p, formKind, settings: { aiAnswers: true, aiQuestionnaires: true, aiSensitive: ALL } },
      items,
    );
    assert.equal(mock.calls.length, 0, `${formKind}: zero network calls`);
    assert.deepEqual(out.answers, []);
    assert.equal(out.calls, 0);
    assert.equal(out.blocked, 'blocked-form-kind');
    assert.equal(out.skipped.length, items.length);
    assert.ok(out.skipped.every((s) => s.withheld === 'blocked-form-kind'));

    // Also via answerBatch(questions, ctx).
    const batchOut = await A.answerBatch(items, {
      chat: mock.chat,
      profile: p,
      formKind,
      settings: { aiQuestionnaires: true, aiSensitive: ALL },
    });
    assert.equal(mock.calls.length, 0, `${formKind} via answerBatch: zero calls`);
    assert.deepEqual(batchOut.answers, []);
    assert.equal(batchOut.blocked, 'blocked-form-kind');
  }

  // 2. Questionnaire and general forms require settings.aiQuestionnaires === true.
  for (const formKind of ['questionnaire', 'general']) {
    for (const settings of [undefined, {}, { aiQuestionnaires: false }, { aiQuestionnaires: 'true' }]) {
      const mock = fakeChat({ answer: (q) => ({ id: q.id, answer: 'M' }) });
      const out = await A.answerBatch(items, { chat: mock.chat, profile: p, formKind, settings });
      assert.equal(mock.calls.length, 0, `${formKind} with ${JSON.stringify(settings)}: zero calls`);
      assert.deepEqual(out.answers, []);
      assert.equal(out.blocked, 'opt-in-required');
      assert.ok(out.skipped.every((s) => s.withheld === 'opt-in-required'));
    }
  }

  // 3. With aiQuestionnaires: true, uses generalSystemPrompt, includes matching saved answers only, and withholds sensitive/marketing/secret items.
  const mock = fakeChat({
    answer: (q) =>
      /t-shirt/i.test(q.question) ? { id: q.id, answer: 'M', basis: 'material' } : { id: q.id, answer: '' },
  });
  const out = await A.answerBatch(items, {
    chat: mock.chat,
    profile: p,
    formKind: 'questionnaire',
    host: 'forms.northwind.example',
    page: { title: 'Summit RSVP' },
    settings: { aiQuestionnaires: true, aiSensitive: NONE },
    today: CTX.today,
  });
  assert.equal(mock.calls.length, 1, 'one chat call, no essay audit needed');
  const [{ system, last }] = mock.calls;
  assert.ok(system.startsWith(A.generalSystemPrompt({ name: 'Alex Morgan', lang: 'en-GB', allow: NONE })));
  assert.match(system, /<person_profile>, <saved_answers> and <answer_guidance> are all that is known about them/);
  assert.match(system, /It is never cover-letter prose/);
  assert.match(system, /Skip a question those don’t settle/);
  assert.doesNotMatch(system + last, /<job>|<candidate_material>|recruiter/, 'no job framing on general forms');
  assert.match(system, /<saved_answers>\n- Q: T-shirt size/);
  assert.match(system, /ALPHA/, 'matching host-scoped saved answer included');
  assert.doesNotMatch(system + last, /BETA/, 'other host-scoped saved answer excluded');
  assert.doesNotMatch(
    last,
    /news and offers|WhatsApp|faster checkout|Card number|gender/i,
    'withheld items never sent',
  );

  assert.deepEqual(
    out.answers.map((a) => [a.id, a.value]),
    [['q1', 'M']],
  );
  const bySkip = Object.fromEntries(out.skipped.map((s) => [s.id, s]));
  assert.equal(bySkip.q2.withheld, undefined, 'empty "" returned by model becomes skipped');
  assert.equal(bySkip.q3.withheld, 'optin');
  assert.equal(bySkip.q4.withheld, 'optin');
  assert.equal(bySkip.q5.withheld, 'optin');
  assert.equal(bySkip.q6.withheld, 'secret');
  assert.equal(bySkip.q7.withheld, 'eeo');

  // 4. Even with aiSensitive: ALL on general forms, secrets and marketing opt-ins stay strictly withheld.
  const allMock = fakeChat({ answer: (q) => ({ id: q.id, answer: '' }) });
  const allOut = await A.answer(
    allMock.chat,
    { profile: p, formKind: 'general', settings: { aiQuestionnaires: true, aiSensitive: ALL }, today: CTX.today },
    items,
  );
  assert.equal(allMock.calls.length, 1);
  assert.doesNotMatch(allMock.calls[0].last, /news and offers|WhatsApp|faster checkout|Card number/i);
  assert.equal(allOut.skipped.find((s) => s.id === 'q3').withheld, 'optin');
  assert.equal(allOut.skipped.find((s) => s.id === 'q6').withheld, 'secret');

  // 5. Explicit formKind: 'job' via answerBatch runs the job-application path, its prompt untouched by the general one.
  const jobMock = fakeChat({ answer: (q) => ({ id: q.id, answer: 'Yes' }) });
  await A.answerBatch(
    [{ id: 'j1', question: 'Do you have practical Python experience?', kind: 'select', options: ['Yes', 'No'] }],
    { chat: jobMock.chat, input: { profile: p, kit: {}, cvText: '', job: { company: 'Acme' } }, formKind: 'job' },
  );
  assert.equal(jobMock.calls.length, 1);
  assert.ok(jobMock.calls[0].system.includes(A.systemPrompt({ name: 'Alex Morgan', lang: 'en-GB' })));
});

test('AI answers: willingness to relocate is not a promise to pay or move by a deadline', async () => {
  const move = {
    id: 'm',
    kind: 'radio',
    question: 'Are you local or ready to relocate?',
    options: ['Yes, I already live here', 'Yes, I can relocate within 30 days', 'No'],
  };
  const cost = {
    id: 'p',
    kind: 'checkboxes',
    question: 'Can you work in our office?',
    options: ['Yes, I already live here', 'Yes, I will arrange my own relocation', 'No'],
  };
  const { chat, calls } = fakeChat({ answer: (q) => ({ id: q.id, answer: move.options[1] }) });
  const blocked = await A.answer(
    chat,
    { profile: profile(), guidance: 'I am open to relocation. I can interview immediately.' },
    [move, cost],
  );
  assert.equal(calls.length, 0);
  assert.deepEqual(
    blocked.skipped.map((s) => s.withheld),
    ['relocation', 'relocation'],
  );
  const guided = await A.answer(chat, { profile: profile(), guidance: 'I can relocate within 30 days.' }, [move]);
  assert.equal(guided.answers[0].value, move.options[1]);
  assert.match(calls[0].system, /who pays and the timing/);
  assert.equal(A.withheld({ question: 'Can you start within 30 days?' }), null);
  assert.equal(A.withheld({ question: 'Are you willing to relocate?', options: ['Yes', 'No'] }), null);
});

test('a request for a human answer survives long labels, settings, earlier AI answers and follow-ups', async () => {
  const long =
    'Explain your approach. ' + 'Describe your reasoning. '.repeat(20) + 'Please don’t use AI for your explanation.';
  const item = JTF.decide.aiItem({ kind: 'textarea', signals: { label: JTF.util.cleanLabel(long) } });
  item.id = 'one';
  assert.match(item.question, /don’t use AI/);
  assert.equal(A.withheld(item, 'Always answer.', { consent: true }), 'human');
  const hit = { key: A.questionKey(item), value: 'A cached answer' };
  assert.deepEqual(A.reuse([item], [hit]).reused, []);
  assert.deepEqual(
    A.questionJson({ question: 'Why?', follows: { question: long, answer: 'Private.' } }).follows,
    undefined,
  );
  const blocked = await A.answer(async () => assert.fail('no AI call'), { profile: profile() }, [item]);
  assert.equal(blocked.calls, 0);
  assert.equal(blocked.skipped[0].withheld, 'human');
  for (const instruction of [
    'Please do not use ChatGPT',
    'No AI-generated responses',
    'Use of generative AI is not permitted.',
    'Answer without the use of AI.',
    'Applicants are not permitted to use AI for this answer.',
  ]) {
    assert.equal(A.withheld({ question: 'Tell us why?', help: instruction }), 'human', instruction);
  }
  for (const allowed of [
    'Which AI tools do you use?',
    'We do not use AI in our application process.',
    'No AI experience required.',
    'Describe a time you worked without AI.',
  ]) {
    assert.equal(A.withheld({ question: allowed }), null, allowed);
  }
  assert.ok(
    JTF.util.applicationDisallowsAi('We ask that you refrain from using AI assistants during the application process.'),
  );
  assert.ok(JTF.util.applicationDisallowsAi('We ask candidates not to use AI in their applications.'));
  assert.ok(!JTF.util.applicationDisallowsAi('Please do not use AI for this question on your application.'));
  assert.ok(!JTF.util.applicationDisallowsAi('Application process. Why this company? Please don’t use AI.'));
});

test('a school, employer, subject or degree the profile names is that one in a list, “Other”, or left for you', () => {
  const choice = (question, type, value, options) => ({
    id: 'q',
    question,
    kind: 'combo',
    options,
    guess: { type, value },
  });
  const said = (item, answer, ctx = CTX) => A.validate({ answer }, item, ctx);
  // Agentis Capital's list, which has no university outside North America: it went in as Concordia.
  const agentis = choice(
    'Which university are you currently enrolled in, or from which institution did you receive your most recent degree?',
    'edu.school',
    'University College London',
    ['Concordia University / John Molson', 'McGill University / Desautels', 'University of Toronto / Rotman', 'Other'],
  );
  const wrong = said(agentis, 'Concordia University / John Molson');
  assert.equal(wrong.skip, true);
  assert.match(wrong.reason, /University College London/);
  assert.equal(said(agentis, 'Other').value, 'Other');
  // Greenhouse's list, in its own spelling.
  const uk = choice('School', 'edu.school', 'University College London', [
    'University of Cambridge',
    'UCL (University College London)',
  ]);
  assert.equal(said(uk, 'UCL (University College London)').value, 'UCL (University College London)');
  assert.equal(said(uk, 'University of Cambridge').value, 'UCL (University College London)', 'the list has yours');
  const tudor = choice('School', 'edu.school', 'Highbury Grove School', [
    'Aalborg University',
    'Abilene Christian University',
    'School Not Listed',
  ]);
  assert.equal(said(tudor, 'Aalborg University').skip, true);
  assert.equal(said(tudor, 'School Not Listed').value, 'School Not Listed');

  const subject = choice('Discipline', 'edu.field', 'Economics', [
    'Applied Mathematics and Economics',
    'Economics',
    'Finance',
    'Other',
  ]);
  assert.equal(said(subject, 'Finance').value, 'Economics', 'never a neighbour of yours');
  assert.equal(said(subject, 'Applied Mathematics and Economics').value, 'Economics', 'the list has yours by name');
  assert.equal(said(subject, 'Other').value, 'Economics', 'nor “Other”');
  const none = choice('Discipline', 'edu.field', 'Economics', ['Engineering', 'Law', 'Other']);
  assert.equal(said(none, 'Law').skip, true);
  assert.equal(said(none, 'Other').value, 'Other');
  const several = choice('Subjects', 'edu.field', 'Mathematics, Economics', ['Mathematics', 'Economics', 'Physics']);
  assert.deepEqual(
    A.validate({ answer: ['Mathematics', 'Economics', 'Physics'] }, { ...several, multiple: true }, CTX).value,
    ['Mathematics', 'Economics'],
  );
  const degree = choice('Degree', 'edu.degree', 'BSc', ['Associate’s Degree', 'Bachelor’s Degree', 'Master’s Degree']);
  assert.equal(said(degree, 'Master’s Degree').value, 'Bachelor’s Degree');
  const employer = choice('Company', 'exp.company', 'Finch & Partners', ['Barclays', 'Goldman Sachs', 'Not listed']);
  assert.equal(said(employer, 'Goldman Sachs').skip, true);
  assert.equal(said(employer, 'Not listed').value, 'Not listed');
});

test('a list of schools, employers or awarding bodies takes only a name your own material gives', () => {
  const own =
    'Education: University of Leeds, BSc Economics. A-levels (AQA, Edexcel) at Highbury Grove School. Work: Finch & Partners.';
  const said = (question, answer, options, extra) =>
    A.validate({ answer }, { id: 'q', question, kind: 'select', options, guess: null, ...extra }, { ...CTX, own });
  const boards = ['AQA', 'OCR', 'Pearson Edexcel', 'WJEC', 'Other'];
  assert.equal(said('Awarding body', 'AQA', boards).value, 'AQA');
  assert.equal(said('Awarding body', 'Pearson Edexcel', boards).value, 'Pearson Edexcel');
  assert.equal(said('A-level exam board', 'OCR', boards).skip, true);
  assert.equal(said('Awarding body', 'Other', boards).value, 'Other');
  // A third education entry: nothing in the profile for it, so nothing but what the CV says of it.
  const schools = ['Aalborg University', 'University of Leeds', 'Other'];
  assert.equal(said('School', 'Aalborg University', schools, { type: 'edu.school' }).skip, true);
  assert.equal(said('School', 'University of Leeds', schools, { type: 'edu.school' }).value, 'University of Leeds');
  assert.equal(said('Which university do you attend?', 'Aalborg University', schools).skip, true);
  // Not a list of names: the AI's to answer as before.
  const level = ['High School', 'University undergraduate', 'University postgraduate'];
  assert.equal(said('What level of school or university are you at?', level[1], level).value, level[1]);
  assert.equal(said('Did you attend university?', 'Yes', ['Yes', 'No']).value, 'Yes');
});
