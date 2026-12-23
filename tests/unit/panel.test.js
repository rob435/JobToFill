// The panel beside the page: which group each question is in, whose words say why, and what the head and the live line
// say (panel/groups.js, a module without a page).
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

load();
const parts = import('../../extension/panel/groups.js');

let made = 0;
/** A row as lib/sheets.js clean() leaves it. */
const row = (question, more = {}) => ({
  frameId: 0,
  id: `r${++made}`,
  question,
  help: '',
  placeholder: '',
  section: '',
  label: question,
  kind: 'text',
  type: '',
  required: false,
  maxLength: 0,
  state: 'empty',
  value: '',
  hidden: '',
  about: '',
  by: '',
  files: [],
  said: '',
  why: '',
  whyWords: '',
  outcome: '',
  agrees: null,
  expected: '',
  could: '',
  fills: false,
  ...more,
});
const full = (question, value, by = 'rules', more = {}) =>
  row(question, { state: 'filled', value, by, outcome: 'filled', ...more });
const view = (rows, more = {}) => ({ rows, unread: 0, more: false, busy: false, ...more });
const names = (g) =>
  Object.fromEntries(Object.entries(g).map(([name, list]) => [name, list.map((e) => e.row.question)]));

test('what needs you: required and empty, turned down by the page, or an answer that couldn’t go in', async () => {
  const { groups } = await parts;
  const g = groups(
    view([
      row('Why do you want to work here?', {
        required: true,
        why: 'unknown',
        whyWords: 'nothing in your profile or CV answers it',
        outcome: 'unknown',
      }),
      full('Postcode', '1', 'you', { said: 'Enter a UK postcode.' }),
      row('Which office?', { why: 'nomatch', whyWords: 'your answer isn’t on its list', outcome: 'nomatch' }),
      row('GPA', { why: 'grade', whyWords: 'grades are never converted', outcome: 'left' }),
      row('Transcript', { kind: 'file', why: 'upload', whyWords: 'an upload the page turned down', outcome: 'failed' }),
      row('City', { why: 'emptied', whyWords: 'the page keeps emptying it', outcome: 'filled' }),
      row('Zip Code', { kind: 'number', why: 'digits', whyWords: 'the box takes only a number', outcome: 'blank' }),
      row('I confirm this is true', { required: true, why: 'consent', about: 'consent', outcome: 'left' }),
      row('Middle name', { why: 'missing', whyWords: 'your profile has no answer', outcome: 'missing' }),
      row('Keep my details for other roles', { why: 'optin', about: 'optin', outcome: 'left' }),
      row('Anything else?'),
      full('Email', 'ada@example.com'),
    ]),
    null,
  );
  assert.deepEqual(names(g), {
    needs: [
      'Why do you want to work here?',
      'Postcode',
      'Which office?',
      'GPA',
      'Transcript',
      'City',
      'Zip Code',
      'I confirm this is true',
    ],
    optional: ['Middle name', 'Keep my details for other roles', 'Anything else?'],
    waiting: [],
    read: [],
    filled: ['Email'],
  });
  assert.equal(g.needs[0].why, 'Nothing in your profile or CV answers it.');
  assert.equal(g.needs[1].why, 'The page says: “Enter a UK postcode.”');
  assert.equal(g.needs[7].why, 'Still empty.');
});

test('a CV still going in, or left because nobody can tell whose page it is, needs you though the page has no star', async () => {
  const { groups } = await parts;
  const file = (why, whyWords) => row('Resume/CV', { kind: 'file', type: 'file.resume', why, whyWords });
  for (const [why, words] of [
    ['sending', 'still being uploaded: wait until the page has it before you send'],
    ['choice', 'left for you, as the one for this job couldn’t be written: try again, or attach your own'],
    ['whose', 'this page doesn’t say whether it is the application JobToFill wrote it for: choose which goes in'],
  ])
    assert.deepEqual(
      groups(view([file(why, words)]), null).needs.map((e) => e.why),
      [`${words[0].toUpperCase()}${words.slice(1)}.`],
      why,
    );
});

test('a letter that couldn’t be written needs you only where the page asks for one', async () => {
  const { groups } = await parts;
  const letter = (more) => row('Cover letter', { kind: 'file', type: 'file.coverLetter', why: 'choice', ...more });
  assert.equal(groups(view([letter()]), null).optional.length, 1);
  assert.equal(groups(view([letter({ required: true })]), null).needs.length, 1);
});

test('a “This field is required” left on a box you have filled in is old news; any other complaint isn’t', async () => {
  const { groups } = await parts;
  const g = groups(
    view([
      full('First name', 'Ada', 'you', { said: 'This field is required' }),
      full('Phone', '020', 'you', { said: 'marked invalid' }),
      row('Surname', { required: true, said: 'Required' }),
    ]),
    null,
  );
  assert.deepEqual(names(g).filled, ['First name']);
  assert.deepEqual(names(g).needs, ['Phone', 'Surname']);
  assert.deepEqual(
    g.needs.map((e) => e.why),
    ['The page marks this as wrong.', 'Still empty.'],
  );
});

test('before a fill: what it will put in waits, and isn’t yours to settle yet', async () => {
  const { groups, coming, verdict } = await parts;
  const v = view([
    row('Email', { required: true, fills: true, expected: 'ada@example.com' }),
    row('Gender', { required: true, fills: true, hidden: 'private', about: 'eeo' }),
    row('CV', { required: true, fills: true, kind: 'file' }),
    row('Why us?', { required: true, why: 'unknown', kind: 'textarea' }),
    row('National Insurance number', { required: true, why: 'unknown', hidden: 'private', about: 'identity' }),
  ]);
  const without = groups(v, null);
  assert.deepEqual(names(without).waiting, ['Email', 'Gender', 'CV']);
  assert.deepEqual(names(without).needs, ['Why us?', 'National Insurance number']);
  const withAi = groups(v, null, { ai: true });
  assert.deepEqual(names(withAi).waiting, ['Email', 'Gender', 'CV', 'Why us?']);
  assert.deepEqual(names(withAi).needs, ['National Insurance number'], 'what the AI is never asked stays yours');
  assert.deepEqual(
    withAi.waiting.map((e) => coming(e.row)),
    ['ada@example.com', 'Your answer, not shown here', 'Your saved file', 'The AI answers it from your CV and the job'],
  );
  assert.equal(verdict(v, { needs: [], waiting: withAi.waiting }), '', 'nothing is said to be left before a fill');
  // Once a fill has been at it, what the AI couldn't answer is yours.
  const after = groups(view([{ ...v.rows[3], outcome: 'unknown' }]), null, { ai: true });
  assert.deepEqual(names(after).needs, ['Why us?']);
});

test('the CV tailored for this job, and its letter, are never said to be your profile’s', async () => {
  const { coming, whose } = await parts;
  const cv = row('CV', { kind: 'file', type: 'file.resume', by: 'rules', files: ['ada_cv_acme.pdf'], made: true });
  assert.equal(whose(cv), 'your CV, tailored for this job');
  assert.equal(whose({ ...cv, made: false }), 'your profile');
  assert.equal(whose({ ...cv, by: 'you' }), 'you', 'you attached it');
  assert.equal(whose(row('Cover letter', { type: 'coverLetter', by: 'rules', made: true })), 'written for this job');
  assert.equal(coming({ ...cv, fills: true }), 'Your tailored CV');
  assert.equal(coming({ ...cv, type: 'file.coverLetter', fills: true }), 'Your cover letter');
  assert.equal(coming({ ...cv, fills: true, made: false }), 'Your saved file');
});

test('the AI’s writing, and whatever it wasn’t sure of, is to be read; opened and left it is filled, until it changes', async () => {
  const { groups, restsOn } = await parts;
  const essay = full('Tell us about a project', 'I built a reconciliation tool.', 'ai', { kind: 'textarea' });
  const city = full('Preferred office', 'London', 'ai');
  const long = full('Summary', `Engineer ${'and more '.repeat(12)}`, 'ai');
  const sure = full('Do you have a driving licence?', 'Yes', 'ai');
  const mine = full('Cover note', 'Dear all, I wrote this myself.', 'you', { kind: 'textarea' });
  const run = {
    items: [
      {
        question: 'Tell us about a project',
        value: 'I built a reconciliation tool.',
        filled: true,
        warnings: [],
        evidence: [
          { quote: 'Built a reconciliation tool', from: 'material' },
          { quote: 'We build tools', from: 'posting' },
        ],
      },
      { question: 'Preferred office', value: 'London', filled: true, warnings: ['a guess'], evidence: [] },
      { question: 'Do you have a driving licence?', value: 'Yes', filled: true, warnings: [], evidence: [] },
    ],
  };
  const v = view([essay, city, long, sure, mine]);
  const g = groups(v, run);
  assert.deepEqual(names(g).read, ['Tell us about a project', 'Preferred office', 'Summary']);
  assert.deepEqual(names(g).filled, ['Do you have a driving licence?', 'Cover note']);
  assert.deepEqual(restsOn(g.read[0].item), ['Built a reconciliation tool'], 'your words, not the advert’s');

  const seen = new Map([[essay.id, essay.value]]);
  const later = groups(v, run, { seen });
  assert.deepEqual(names(later).read, ['Preferred office', 'Summary']);
  assert.equal(later.filled[0].seen, true);
  const again = groups(view([{ ...essay, value: 'Something else.' }]), run, { seen });
  assert.deepEqual(names(again).read, ['Tell us about a project']);
});

test('what is doubted of an answer is said in a line, and marked where it stands', async () => {
  const { doubtsOf, pieces } = await parts;
  const value = 'I built a scheduler. I led a team of 40 to test it. It works.';
  const item = { warnings: ['check this is true: “I led a team of 40 to test it.”', 'shortened to fit the limit'] };
  assert.equal(doubtsOf(item), 'Check this is true: “I led a team of 40 to test it.” · Shortened to fit the limit');
  assert.deepEqual(pieces(value, item), [
    { text: 'I built a scheduler. ', doubted: false },
    { text: 'I led a team of 40 to test it.', doubted: true },
    { text: ' It works.', doubted: false },
  ]);
  const whole = [{ text: value, doubted: false }];
  assert.deepEqual(pieces(value, null), whole);
  assert.deepEqual(pieces(value, { warnings: ['check this is true: “You changed this since.”'] }), whole);
  // Two doubts about the same words, and the marked pieces still make the answer.
  const both = { warnings: [...item.warnings, 'check this is true: “a team of 40 to test it. It works.”'] };
  assert.equal(pieces(value, both).filter((p) => p.doubted).length, 1);
  assert.equal(
    pieces(value, both)
      .map((p) => p.text)
      .join(''),
    value,
  );
  assert.equal(doubtsOf(null), '');
});

test('an AI answer is matched by question and value, and refused when two rows share both', async () => {
  const { itemOf } = await parts;
  const item = (question, value, more) => ({ question, value, filled: true, warnings: ['w'], evidence: [], ...more });
  const a = full('School', 'UCL', 'ai', { section: 'University' });
  const b = full('School', 'UCL', 'ai', { section: 'Sixth form' });
  const c = full('School', 'Eton', 'ai', { section: 'Sixth form' });
  assert.equal(itemOf(a, { items: [item('School', 'UCL')] }, [a, b]), null, 'which of the two it was can’t be told');
  assert.ok(itemOf(a, { items: [item('School', 'UCL')] }, [a, c]), 'one holds that value');
  assert.ok(itemOf(a, { items: [item('University: School', 'UCL')] }, [a, b]), 'its section says which');
  assert.equal(itemOf(c, { items: [item('School', 'UCL')] }, [c]), null, 'changed since: nothing is said of it');
  assert.equal(itemOf({ ...a, by: 'you' }, { items: [item('School', 'UCL')] }, [a]), null);
  assert.ok(itemOf(a, { items: [], earlier: [item('School', 'UCL')] }, [a]), 'an earlier run’s doubts are kept');
  const ticks = full('Which languages?', 'Python, SQL', 'ai');
  assert.ok(itemOf(ticks, { items: [item('Which languages?', ['Python', 'SQL'])] }, [ticks]));
});

test('a private answer the AI wasn’t sure of says so, and nothing more', async () => {
  const { groups, shown } = await parts;
  const r = full('Do you have a disability?', '', 'ai', { hidden: 'private', about: 'eeo' });
  const run = {
    items: [
      {
        question: 'Do you have a disability?',
        value: 'I do not wish to answer',
        filled: true,
        warnings: ['you said “I use a wheelchair”'],
        evidence: [{ quote: 'wheelchair', from: 'material' }],
      },
    ],
  };
  const g = groups(view([r]), run);
  assert.equal(g.read.length, 1);
  assert.doesNotMatch(JSON.stringify(g), /wheelchair|wish/);
  assert.equal(shown(r), 'Answered, not shown here');
  assert.equal(shown(full('Password', '', 'rules', { hidden: 'secret' })), 'Filled, never shown');
  assert.equal(shown(full('CV', '', 'rules', { kind: 'file', files: ['ada_cv.pdf'] })), 'ada_cv.pdf');
});

test('why a box is still empty is said in the words of whoever looked last: the check, then the AI', async () => {
  const { groups } = await parts;
  const long = 'Please describe a time you worked with a team to deliver something difficult under pressure';
  const rows = [
    row('Notice period', {
      required: true,
      why: 'missing',
      whyWords: 'your profile has no answer',
      outcome: 'missing',
    }),
    row('UCAS points', { required: true, why: 'unknown', whyWords: 'nothing answers it', outcome: 'unknown' }),
    row(long, { required: true, why: 'unknown', whyWords: 'nothing answers it', outcome: 'unknown' }),
    row('School', { required: true, section: 'A', why: 'missing', whyWords: 'no answer', outcome: 'missing' }),
    row('School', { required: true, section: 'B', why: 'missing', whyWords: 'no answer', outcome: 'missing' }),
    row('Certificate', { required: true, kind: 'file', why: 'missing', outcome: 'missing' }),
  ];
  const g = groups(
    view(rows),
    { skipped: [{ question: 'UCAS points', reason: 'your CV gives no points' }] },
    {
      check: {
        left: [
          { question: 'Notice period', why: 'none of the ways of writing your answer was taken' },
          { question: `${long.slice(0, 60)}…`, why: 'an answer the page turned down' },
          { question: 'School', why: 'an upload the page turned down' },
        ],
      },
    },
  );
  assert.deepEqual(
    g.needs.map((e) => e.why),
    [
      'None of the ways of writing your answer was taken.',
      'The AI left it to you: your CV gives no points.',
      'An answer the page turned down.',
      'No answer.',
      'No answer.',
      'You have no file saved for it: add one in Settings › Documents, or choose it on the page.',
    ],
  );
});

test('the same question asked twice is two rows, each with its section', async () => {
  const { groups, twice } = await parts;
  const rows = [
    full('School', 'UCL', 'rules', { section: 'University' }),
    full('Email', 'a@b.c'),
    full('school *', 'Eton', 'you', { section: 'Sixth form' }),
  ];
  assert.deepEqual([...twice(rows)], [rows[0].id, rows[2].id]);
  assert.equal(groups(view(rows), null).filled.length, 3);
});

test('with nothing left, the panel speaks only of what it could read', async () => {
  const { groups, verdict, liveLine, unreadLine } = await parts;
  const say = (v) => verdict(v, groups(v, null));
  assert.equal(say(view([])), '', 'a page with no boxes is spoken of elsewhere');
  const rows = [full('Email', 'ada@example.com')];
  assert.equal(say(view(rows)), 'Nothing on this page needs you.');
  assert.equal(say(view(rows, { unread: 1 })), 'Nothing left on what could be read.');
  assert.equal(say(view(rows, { more: true })), 'Nothing left on what could be read.');
  assert.equal(say(view(rows, { busy: true })), '', 'a fill at work: too soon to say');
  assert.equal(say(view([...rows, row('Name', { required: true })])), '');
  // What a run stopped over that no row asks: the form gone, or a folded section's questions. Its words, not "nothing".
  const stop = (left) => ({ kind: 'fill', state: 'stopped', message: 'The form is gone.', left, finishedAt: 3 });
  for (const left of [[], [{ question: '2. Your address', why: 'a folded section' }]]) {
    assert.equal(verdict(view(rows), groups(view(rows), null, { check: stop(left) }), stop(left)), '');
    assert.equal(liveLine({ run: stop(left), view: view(rows) }).text, 'The form is gone.');
  }
  const asked = [...rows, row('Salary', { required: true })];
  const left = stop([{ question: 'Salary', why: 'yours' }]);
  assert.equal(liveLine({ run: left, view: view(asked) }), null, 'a row says it already');
  assert.equal(unreadLine(0), '');
  assert.equal(unreadLine(1), 'One part of this page couldn’t be read.');
  assert.equal(unreadLine(2), 'Two parts of this page couldn’t be read.');
  assert.equal(unreadLine(14), '14 parts of this page couldn’t be read.');
});

test('the live line: what is being done, with the message that stops it, and what an ended run had to say', async () => {
  const { liveLine } = await parts;
  assert.equal(liveLine({}), null);
  assert.deepEqual(liveLine({ filling: true }), { text: 'Filling in your details…', busy: true });
  assert.deepEqual(liveLine({ ai: { status: 'running', asked: 4 } }), {
    text: 'The AI is answering 4 questions…',
    stop: 'jtf:ai-stop',
    busy: true,
  });
  assert.equal(liveLine({ ai: { status: 'running', asked: 1 } }).text, 'The AI is answering 1 question…');
  const auto = { kind: 'auto', state: 'running', step: 2, total: 5, message: 'checking the page…' };
  assert.deepEqual(liveLine({ run: auto, ai: { status: 'running', asked: 4 } }), {
    text: 'Apply for me, step 2 of 5: checking the page…',
    stop: 'jtf:run-stop',
    busy: true,
  });
  const check = { kind: 'fill', state: 'running', message: 'checking the page…' };
  assert.deepEqual(liveLine({ run: check }), { text: 'Checking the page…', stop: 'jtf:run-stop', busy: true });
  // Over: a plain fill's news is the list itself; an error, or Apply for me's own words, stay until closed.
  assert.equal(liveLine({ run: { ...check, state: 'stopped', message: '3 left for you.' } }), null);
  const ended = liveLine({ run: { ...auto, state: 'done', message: 'Stopped at Submit.', finishedAt: 7 } });
  assert.deepEqual(ended, { text: 'Apply for me: Stopped at Submit.', tone: '', url: '', key: 'run7' });
  const failed = { status: 'error', error: 'No credit left.', url: 'https://example.com/billing', finishedAt: 9 };
  assert.deepEqual(liveLine({ ai: failed }), {
    text: 'AI answers: No credit left.',
    tone: 'bad',
    url: 'https://example.com/billing',
    code: '',
    key: 'ai9',
  });
  assert.equal(liveLine({ ai: { status: 'error', error: 'Stopped.' } }), null, 'you stopped it: no news');
  assert.equal(liveLine({ notice: { text: 'It couldn’t.' }, ai: failed }).text, 'It couldn’t.');
});

test('nothing the panel says calls a form ready, complete or done with', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(__dirname, '..', '..', 'extension', 'panel');
  for (const file of ['groups.js', 'panel.js', 'panel.html']) {
    const code = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    const said = [...code.matchAll(/'([^'\n]*)'|`([^`]*)`|>([^<{]+)</g)].map((m) => m[1] || m[2] || m[3] || '');
    for (const s of said.filter((t) => / /.test(t)))
      assert.doesNotMatch(s, /\b(ready|complete|everything|all set|well done)\b|\d%|!$/i, `${file}: ${s}`);
  }
});
