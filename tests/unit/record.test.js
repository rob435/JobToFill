'use strict';
// A copy of what you sent (lib/record.js, and store.js which keeps it): what goes in one and what never does, whose
// words an answer is, when it is written, how long it stays and how it goes. The rows are the ones lib/sheets.js keeps.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, installChrome } = require('./helpers');
const real = installChrome();
require('../../extension/lib/tracker.js');
const JTF = load();
JTF.answers = require('../../extension/lib/answers.js');
const sheets = require('../../extension/lib/sheets.js');
const R = require('../../extension/lib/record.js');
const { store, tracker } = JTF;

const DAY = 86400000;
const MIN = 60000;
const dump = () => real.storage.local._dump();
const memory = () => real.storage.session._dump();

/** A row as a page gives it, and as it is kept. */
const row = (question, value, over = {}) =>
  sheets.clean({ id: `r-${question}`, question, kind: 'text', type: '', state: 'filled', value, by: 'rules', ...over });
const essay = (question, value, by = 'ai', over = {}) => row(question, value, { kind: 'textarea', by, ...over });
const step = (rows, over = {}) => ({
  key: 'https://jobs.example.com/apply||First name',
  label: 'Apply',
  progress: null,
  url: 'https://jobs.example.com/apply',
  final: true,
  at: Date.now(),
  rows,
  ...over,
});
const answersOf = (record) => Object.fromEntries(record.answers.map((a) => [a.question, a]));

const WHY = 'Why do you want to work here?';
const DRAFT = 'I led a team of 40 engineers and won the Harlow Prize, so I would do well at your firm this summer.';
const HIS = 'I play chess at county level, and your traders talk about games the way I do: every move has a price.';

/* ------------------------------------------------------------- what is in it */

test('record: an answer of a private kind is counted, and is nowhere in the copy', () => {
  const never = {
    secret: row('Password', 'hunter2-secret', { hidden: 'secret' }),
    eeo: row('Gender', 'Female-secret', { type: 'eeo.gender' }),
    'eeo in German': row('Geschlecht', 'weiblich-secret', { kind: 'select' }),
    pronouns: row('Pronouns', 'she-secret', { type: 'pronouns' }),
    title: row('Title', 'Ms-secret', { type: 'name.prefix' }),
    health: row('Do you need any adjustments for the interview?', 'extra-time-secret', { kind: 'textarea' }),
    legal: row('Do you have any criminal convictions?', 'none-secret'),
    'government ties': row('Are any relatives of yours in government?', 'uncle-secret'),
    clearance: row('What security clearance do you hold?', 'sc-secret', { type: 'job.clearance' }),
    identity: row('National Insurance number', 'QQ123456C-secret'),
    passport: row('Passport number', '123456789-secret'),
    birth: row('Date of birth', '1990-12-10-secret', { type: 'dob' }),
    age: row('Age', '36-secret', { type: 'age' }),
    consent: row('I confirm the information is true', 'yes-secret', { kind: 'checkbox', type: 'consent' }),
    signature: row('Signature', 'Ada-signed-secret'),
    optin: row('Send me marketing emails about other jobs', 'on-secret', { kind: 'checkbox', type: 'optIn' }),
    street: row('Address line 1', '10 Dorset St-secret', { type: 'address.line1' }),
    'street in words': row('What is your home address?', '12 St James-secret'),
    postcode: row('Postcode', 'W1U-secret', { type: 'address.postalCode' }),
    'billing address': row('Billing city', 'Lond-secret', { type: 'billing.city' }),
    referee: row('Referee email', 'babbage-secret@example.com', { type: 'referee' }),
    'emergency contact': row('Emergency contact name', 'Byron-secret'),
  };
  for (const [kind, r] of Object.entries(never)) {
    const record = R.build([step([row('University', 'UCL', { type: 'edu.school' }), r])]);
    assert.equal(record.left, 1, kind);
    assert.deepEqual(
      record.answers.map((a) => a.value),
      ['UCL'],
      kind,
    );
    assert.doesNotMatch(JSON.stringify(record), /secret/, kind);
  }
  const all = R.build([step([row('University', 'UCL', { type: 'edu.school' }), ...Object.values(never)])]);
  assert.equal(all.left, Object.keys(never).length);
  assert.doesNotMatch(JSON.stringify(all), /secret/);
});

test('record: a file handed over for a private question isn’t named either', () => {
  const upload = (question, name, type) => row(question, '', { kind: 'file', type, files: [name] });
  const record = R.build([
    step([
      upload('Transcript', 'transcript.pdf', 'file.transcript'),
      upload('Copy of your passport number page', 'ada-id.pdf', ''),
    ]),
  ]);
  assert.deepEqual([record.files, record.left], [['transcript.pdf'], 1]);
  assert.doesNotMatch(JSON.stringify(record), /ada-id/);
});

test('record: a file the page was still taking when it was left went with it', () => {
  const upload = row('Resume/CV', '', { kind: 'file', type: 'file.resume', files: ['ada_cv.pdf'] });
  const { steps } = R.build([step([{ ...upload, state: 'empty', why: 'sending' }])]);
  assert.deepEqual(steps[0].files, [{ name: 'ada_cv.pdf', what: 'cv' }]);
});

test('record: the right to work, pay, notice and how to reach you are yours to read and marked as nobody else’s', () => {
  const record = R.build([
    step([
      row('Do you need a visa to work in the UK?', 'No', { type: 'job.sponsorship', kind: 'select' }),
      row('Bist du auf ein Visum angewiesen, or a visa?', 'Nein', { kind: 'select' }),
      row('What salary are you hoping for?', '£45,000', { type: 'job.salary' }),
      row('When could you start, given your notice period?', '1 July'),
      row('Email', 'ada@example.com', { type: 'email' }),
      row('Mobile number', '07700 900123', { type: 'phone' }),
      row('City', 'London', { type: 'address.city' }),
      row('University', 'UCL', { type: 'edu.school' }),
      essay(WHY, HIS),
    ]),
  ]);
  const by = answersOf(record);
  assert.deepEqual(
    record.answers.filter((a) => !a.local).map((a) => a.question),
    ['University', WHY],
  );
  assert.equal(by.Email.value, 'ada@example.com');
  assert.equal(record.left, 0);
});

test('record: whose words an answer is, against the draft the AI wrote', () => {
  const drafts = [
    { entry: 'e1', key: JTF.answers.questionKey({ question: WHY }), question: WHY, kind: 'essay', value: DRAFT },
    { entry: 'e1', key: 'x', question: 'Describe a project *', kind: 'essay', value: DRAFT },
    { entry: 'e1', key: 'y', question: 'What do you do for fun?', kind: 'essay', value: HIS, draft: DRAFT },
  ];
  const one = (r) => R.build([step([r])], { drafts }).answers[0].by;
  assert.equal(one(essay(WHY, DRAFT)), 'ai');
  assert.equal(one(essay(WHY, HIS, 'you')), 'edited');
  assert.equal(one(essay(WHY, `  ${DRAFT.replace(/ /g, '  ')}\n`, 'you')), 'ai', 'only its spaces changed');
  assert.equal(one(essay(WHY, DRAFT.slice(0, 90), 'page')), 'ai', 'the page cut it at its limit');
  assert.equal(one(essay('Describe a project', HIS, 'you')), 'edited', 'told by its words where its key has a star');
  assert.equal(one(essay('What do you do for fun?', HIS, 'page')), 'edited', 'a step gone back to');
  assert.equal(one(essay('Something nobody drafted', HIS, 'you')), 'you');
  assert.equal(one(essay('Something nobody drafted', HIS, 'page')), 'page');
  assert.equal(one(row('University', 'UCL', { by: 'rules' })), 'rules');
  // Two boxes that ask the same: which of them the draft was for can't be told.
  const twice = R.build([step([essay(WHY, HIS, 'you'), essay(WHY, DRAFT, 'you')])], { drafts });
  assert.deepEqual(
    twice.answers.map((a) => a.by),
    ['you', 'you'],
  );
});

test('record: a doubt goes with the AI’s words, and goes with them when they are changed', () => {
  const warnings = ['Check this is true: 40 isn’t in your material', 'shortened to fit the limit'];
  const run = { items: [{ question: WHY, value: DRAFT, warnings, filled: true }] };
  const [left] = R.build([step([essay(WHY, DRAFT)])], { run }).answers;
  assert.equal(left.doubt, 'Check this is true: 40 isn’t in your material');
  const [mine] = R.build([step([essay(WHY, HIS, 'you')])], { run }).answers;
  assert.deepEqual([mine.by, mine.doubt], ['edited', undefined]);
  // Read again as a new page, which knows neither who filled it nor what was said of it.
  const was = R.build([step([essay(WHY, DRAFT)], { at: 1 })], { run });
  const [again] = R.build([step([essay(WHY, DRAFT, 'page')], { at: 2 })], { was }).answers;
  assert.deepEqual([again.by, again.doubt], ['ai', left.doubt]);
});

test('record: a step read again takes its own place, and one no longer held stays', () => {
  const at = (n, rows, time) =>
    step(rows, { key: `s${n}`, label: `Part ${n}`, progress: { step: n, total: 3, label: `Part ${n}` }, at: time });
  const first = R.build([at(1, [row('University', 'UCL')], 1), at(2, [essay(WHY, DRAFT)], 2)]);
  // Step 1 gone back to and changed.
  const second = R.build([at(1, [row('University', 'Imperial')], 3), at(2, [essay(WHY, DRAFT)], 2)], { was: first });
  assert.deepEqual(
    second.answers.map((a) => [a.step, a.value]),
    [
      [0, 'Imperial'],
      [1, DRAFT],
    ],
  );
  // The browser was closed overnight: the tab holds only today's step.
  const third = R.build([at(3, [essay('Why now?', HIS, 'you')], 4)], { was: second });
  assert.deepEqual(
    third.answers.map((a) => a.value),
    ['Imperial', DRAFT, HIS],
  );
  // A second tab, where step 1 was filled before that: the later one stands.
  const other = R.build([at(1, [row('University', 'Oxford')], 2)], { was: third });
  assert.equal(answersOf(other).University.value, 'Imperial');
});

test('record: asked again under one heading, the later answer stands; two steps that each ask it both do', () => {
  const page = (key, value, at, progress = null) => step([essay(WHY, value, 'you')], { key, at, progress });
  // The same page again under another name (an error above the form, now what it asks first).
  assert.deepEqual(
    R.build([page('a', DRAFT, 1), page('b', HIS, 2)]).answers.map((a) => a.value),
    [HIS],
  );
  const part = (n) => ({ step: n, total: 3, label: `Questions ${n}` });
  assert.deepEqual(
    R.build([page('a', DRAFT, 1, part(1)), page('b', HIS, 2, part(2))]).answers.map((a) => a.value),
    [DRAFT, HIS],
  );
});

test('record: a form the page emptied once it was sent doesn’t empty the copy; a refused one is read again', () => {
  const full = [row('First name', 'Ada'), row('University', 'UCL'), row('City', 'London'), essay(WHY, HIS, 'you')];
  const sent = R.build([step(full, { at: 1 })], { sent: true });
  const emptied = R.build([step([row('Country', 'United Kingdom')], { at: 2 })], { was: sent });
  assert.equal(emptied.answers.length, 4);
  // Refused: put right and pressed again, the second is what went.
  const right = [...full.slice(0, 3), essay(WHY, `${HIS} Yes.`, 'you')];
  assert.equal(answersOf(R.build([step(right, { at: 3 })], { was: sent, sent: true }))[WHY].value, `${HIS} Yes.`);
  // Not sent, a step emptied by hand is an emptied step.
  const open = R.build([step(full, { at: 1 })]);
  assert.equal(R.build([step([row('First name', 'Ada')], { at: 2 })], { was: open }).answers.length, 1);
});

test('record: it holds 80 answers of 6,000 characters, what was written before what was chosen, and says what it cut', () => {
  const many = Array.from({ length: 90 }, (_, i) => row(`Detail ${i}`, `Value ${i}`, { kind: 'select' }));
  const long = 'word '.repeat(1500);
  const record = R.build([step([...many, essay(WHY, long, 'you')])]);
  assert.deepEqual([record.answers.length, record.more], [80, 11]);
  const why = record.answers.at(-1);
  assert.deepEqual([why.question, why.value.length <= 6000, why.cut], [WHY, true, true]);
  const job = { title: 'Trader', company: 'Acme', url: 'https://acme.example.com/1', description: 'x'.repeat(30000) };
  assert.equal(R.build([step([row('A', 'b')])], { job }).posting.text.length, 20000);
  // A job whose description nobody found has none, and nothing is made up for it.
  assert.equal(R.build([step([row('A', 'b')])], { job: { title: 'Trader', summary: 'A summary' } }).posting, null);
});

test('record: the letter and the tailored CV are in it only where the form took them', () => {
  const letter = {
    id: 'l1',
    text: 'Dear Acme, …',
    pdf: { name: 'ada_cover_letter_acme.pdf' },
    useCv: true,
    cv: { name: 'ada_cv_acme.pdf' },
    cvChanges: ['Projects: “Built a bot” → “Built a trading bot”'],
  };
  const upload = (type, ...files) => row(type, '', { kind: 'file', type, files });
  const both = R.build(
    [step([upload('file.resume', 'ada_cv_acme.pdf'), upload('file.coverLetter', 'ada_cover_letter_acme.pdf')])],
    { letter },
  );
  assert.deepEqual([both.letter.id, both.letter.text], ['l1', 'Dear Acme, …']);
  assert.deepEqual([both.cv, both.files], [{ name: 'ada_cv_acme.pdf', changes: letter.cvChanges }, []]);
  // Written, and not what went: the person put in their own files.
  const own = R.build([step([upload('file.resume', 'my-cv.pdf'), upload('file.coverLetter', 'mine.docx')])], {
    letter,
  });
  assert.deepEqual([own.letter, own.cv, own.files], [null, null, ['my-cv.pdf', 'mine.docx']]);
  // A later step, and the letter swept since: the copy keeps what it has.
  const next = R.build([step([row('University', 'UCL')], { key: 'two', at: Date.now() + 1 })], { was: both });
  assert.deepEqual([next.letter.text, next.cv.name], ['Dear Acme, …', 'ada_cv_acme.pdf']);
  // Pasted in a box, it is the letter, as the box holds it.
  const words = 'Dear Acme, '.repeat(30).trim();
  const typed = R.build([step([essay('Cover letter', words, 'you', { type: 'coverLetter' })])], { letter });
  assert.deepEqual([typed.letter.text, typed.letter.id, typed.answers.length], [words, '', 0]);
});

/* --------------------------------------------------------- read and searched */

const COPY = () =>
  R.build(
    [
      step([
        row('University', 'UCL', { type: 'edu.school', section: 'Education' }),
        essay(WHY, `It is a short walk. ${HIS} I wrote a Rust engine too.`, 'you'),
        row('Gender', 'Female', { type: 'eeo.gender' }),
      ]),
    ],
    { job: { title: 'Trader', company: 'Acme', description: 'You will trade. Haskell is a plus.' } },
  );

test('record: Copy all is the whole of it, in the order it is read', () => {
  const text = R.text(COPY(), { name: 'Acme, Trader', when: 'Sent 3 December 2026' });
  assert.equal(
    text,
    `Acme, Trader\nSent 3 December 2026\n\n\n${WHY}\n\nIt is a short walk. ${HIS} I wrote a Rust engine too.\n\n\n` +
      'Details and choices\n\nUniversity: UCL\n\n\nThe job as it was advertised\n\nYou will trade. Haskell is a plus.',
  );
});

test('record: sent again with other answers, both are in Copy all and found by a search', () => {
  const again = { at: Date.UTC(2026, 11, 9, 12), answers: [{ question: WHY, value: 'The Harlow Prize is why.', kind: 'essay', by: 'you' }], letter: { id: '', text: 'Dear Grace' }, files: ['two.pdf'] }; // prettier-ignore
  const copy = { ...COPY(), later: [again] };
  const text = R.text(copy, { name: 'Acme, Trader' });
  assert.ok(
    text.includes(
      `\n\n\nSent again on 9 December 2026, with:\n\n${WHY}\n\nThe Harlow Prize is why.\n\nCover letter\n\nDear Grace\n\n- two.pdf\n\n\nThe job as`,
    ),
    text,
  );
  assert.deepEqual(R.find(copy, ['harlow']), {
    where: `Sent again: ${WHY}`,
    before: 'The ',
    hit: 'Harlow',
    after: ' Prize is why.',
  });
  assert.match(R.words(copy), /Harlow Prize is why[^]*Dear Grace/);
});

test('record: the heading is said only where the form asked the same under two', () => {
  const copy = R.build([
    step([
      row('School', 'UCL', { section: 'University' }),
      row('School', 'Hills Road', { section: 'Sixth form' }),
      row('Subject', 'Physics', { section: 'University' }),
    ]),
  ]);
  assert.deepEqual(copy.answers.map(R.namer(copy)), ['University: School', 'Sixth form: School', 'Subject']);
});

test('record: a search finds the sentence that was sent, and not what only the job said', () => {
  const copy = COPY();
  assert.deepEqual(R.find(copy, ['CHESS']), {
    where: WHY,
    before: 'I play ',
    hit: 'chess',
    after: ' at county level, and your traders talk about games the way I do: every move has a price.',
  });
  assert.equal(R.find(copy, ['rust']).before, 'I wrote a ');
  assert.equal(R.find(copy, ['haskell']), null);
  assert.doesNotMatch(R.words(copy), /haskell|female/i);
  // Two words: the sentence that has both.
  assert.equal(R.find(copy, ['walk', 'chess', 'traders']).hit, 'chess');
  const long = R.build([
    step([essay(WHY, `${'so many words before it '.repeat(12)}chess ${'and after '.repeat(30)}`)]),
  ]);
  const cut = R.find(long, ['chess']);
  assert.ok(cut.before.startsWith('…') && cut.after.endsWith('…') && cut.before.length + cut.after.length < 260);
});

/* ------------------------------------------------------- when it is written */

const APP = {
  id: 'app1',
  url: 'https://jobs.example.com/apply',
  host: 'jobs.example.com',
  company: 'Acme',
  role: 'Trader',
};
const SENT = { kind: 'sent', at: Date.now(), subject: 'Thank you', from: 'jobs.example.com', messageId: 'page:app1' };

/** The background's part, over a browser that holds an application in its log and what its tab's sheet has. */
async function rig({
  keepSent = null,
  apps = [{ ...APP, stage: 'filled', date: Date.now(), updatedAt: Date.now() }],
  run,
  job,
} = {}) {
  await real.storage.local.clear();
  await real.storage.session.clear();
  const { id: profileId } = (await store.getActive()).profile;
  await store.saveSettings({ keepSent });
  await real.storage.local.set({ history: apps });
  const toasts = [];
  const records = R.create({
    store,
    knownTabJob: async () => job || null,
    readTrail: async () => [],
    readOpeners: async () => [],
    aiRun: async () => ({ run: run || null }),
    showToast: async (tabId, message, opts) => toasts.push({ tabId, message, opts }),
    area: () => real.storage.session,
  });
  const leave = (rows, why = 'next', over = {}) =>
    records.left({
      tabId: 7,
      why,
      record: {
        profileId,
        appId: 'app1',
        url: APP.url,
        company: 'Acme',
        role: 'Trader',
        steps: [step(rows, over)],
      },
    });
  const saved = (items) =>
    store.saveAnswers({ profileId, url: APP.url, host: APP.host, tabId: 7, company: 'Acme', role: 'Trader', items });
  const say = (id = 'app1') =>
    store.updateHistory((list) => list.map((a) => (a.id === id ? tracker.advance(a, { ...SENT, at: Date.now() }) : a)));
  return { records, leave, saved, say, toasts, profileId, handlers: records.handlers };
}
const draftItem = (over = {}) => ({
  key: JTF.answers.questionKey({ question: WHY }),
  question: WHY,
  kind: 'essay',
  value: DRAFT,
  basis: 'material',
  warnings: [],
  ...over,
});
const keys = (prefix, from = dump()) => Object.keys(from).filter((k) => k.startsWith(prefix));

test('record: until the person has said, nothing of it is on the disk; their yes keeps what was in memory', async () => {
  const { records, leave, saved, say, toasts } = await rig();
  await saved([draftItem()]);
  const before = JSON.stringify(dump());
  await leave([row('University', 'UCL'), essay(WHY, HIS, 'you')]);
  assert.equal(JSON.stringify(dump()), before);
  assert.deepEqual(keys('copy:', memory()), ['copy:app1']);
  assert.equal(toasts.length, 0, 'nothing is asked before it is sent');
  await say();
  await records.sent({ tabId: 7, appId: 'app1' });
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].message, /^Keep a copy of what you send\? .+Never diversity, health, legal or ID answers\.$/);
  assert.deepEqual(
    toasts[0].opts.actions.map((a) => a.label),
    ['Keep copies', 'No thanks'],
  );
  const early = memory()['copy:app1'].copy;
  assert.equal(await store.saveRecord(early), null, 'whoever asks for it');
  assert.deepEqual(keys('record:'), []);
  await records.choose(true, 7);
  const kept = await store.getRecord('app1');
  assert.equal(answersOf(kept)[WHY].by, 'edited');
  assert.ok(kept.sentAt > 0);
  const [app] = await store.getHistory();
  assert.deepEqual(app.copy, { answers: 2, at: kept.at, letterId: '', sentAt: kept.sentAt });
  assert.deepEqual(keys('copy:', memory()), []);
  // His words took the draft's place among the saved answers, and are marked as his.
  const [bank] = await store.answerBank();
  assert.deepEqual([bank.answer, bank.own], [HIS, true]);
  // From now on they are kept as they happen.
  await leave([row('University', 'UCL'), essay(WHY, HIS, 'you'), row('City', 'London')]);
  assert.equal((await store.getRecord('app1')).answers.length, 3);
});

test('record: their no lets the copies go, and the draft they rewrote with them', async () => {
  const { records, leave, saved, say } = await rig();
  await saved([draftItem(), draftItem({ key: 'k2', question: 'Describe a project', value: `${DRAFT} More.` })]);
  await leave([essay(WHY, HIS, 'you'), essay('Describe a project', `${DRAFT} More.`)]);
  await say();
  await records.sent({ tabId: 7, appId: 'app1' });
  await records.choose(false, 7);
  assert.deepEqual([keys('record:'), keys('copy:', memory())], [[], []]);
  assert.equal((await store.getHistory())[0].copy, undefined);
  const bank = await store.answerBank();
  assert.deepEqual(
    bank.map((b) => b.question),
    ['Describe a project'],
  );
  assert.doesNotMatch(JSON.stringify(dump()), /county level/);
  // And nothing of a later one is kept, in memory or out of it; the draft rewritten there goes too.
  await saved([draftItem()]);
  await leave([essay(WHY, HIS, 'you'), essay('One I wrote from nothing', `${HIS} And more.`, 'you')]);
  assert.deepEqual([keys('record:'), keys('copy:', memory())], [[], []]);
  assert.doesNotMatch(JSON.stringify(dump()), /county level/);
  assert.equal(
    (await store.getAnswers()).flatMap((e) => e.items).some((i) => i.question === WHY),
    false,
  );
});

test('record: asked at three sends, each application once, and not on a page when the person said so themselves', async () => {
  const apps = ['app1', 'app2', 'app3', 'app4'].map((id) => ({
    ...APP,
    id,
    url: `https://${id}.example.com/apply`,
    date: Date.now(),
  }));
  const { records, say, toasts, profileId } = await rig({ apps });
  for (const { id, url } of apps) {
    const steps = [step([essay(WHY, HIS, 'you')], { url })];
    await records.left({ tabId: 7, why: 'send', record: { profileId, appId: id, url, steps } });
    await say(id);
    await records.sent({ tabId: id === 'app2' ? undefined : 7, appId: id });
    await records.sent({ tabId: 7, appId: id }); // the confirmation loaded again
  }
  assert.equal(toasts.length, 3);
  assert.equal(keys('copy:', memory()).length, 4, 'and nothing is lost by not answering');
  await records.choose(true);
  assert.equal(keys('record:').length, 4);
  assert.equal(toasts.length, 3, 'said on the page it was asked on, and here it was on Applications');
});

test('record: a written answer they wrote from nothing is theirs too, where no rule knows the question', async () => {
  const { leave } = await rig({ keepSent: true });
  await leave([
    essay('What would you change about our app?', HIS, 'you'),
    essay('Anything else?', 'No, thank you.', 'you'),
    essay('Tell us about your visa situation', `${HIS} My visa runs out in May.`, 'you'),
    essay('Describe your role', `${HIS} At the shop.`, 'you', { type: 'exp.description' }),
    essay('Do you have a disability we should know about?', `${HIS} I have.`, 'you'),
  ]);
  const [entry] = await store.getAnswers();
  assert.deepEqual(
    entry.items.map((i) => [i.question, i.value, i.basis, i.draft]),
    [['What would you change about our app?', HIS, 'yours', '']],
  );
  assert.equal((await store.answerBank())[0].own, true);
});

test('record: a doubted draft was never saved: rewritten, it is their word; left as it was, it stays out', async () => {
  const run = { items: [{ question: WHY, value: DRAFT, warnings: ['Check this is true: 40'], filled: true }] };
  const { leave } = await rig({ keepSent: true, run });
  await leave([essay(WHY, DRAFT)]);
  assert.deepEqual(await store.getAnswers(), []);
  assert.match((await store.getRecord('app1')).answers[0].doubt, /40/);
  await leave([essay(WHY, HIS, 'you')]);
  assert.deepEqual(
    (await store.answerBank()).map((b) => [b.answer, b.own]),
    [[HIS, true]],
  );
});

test('record: what an application sent isn’t written over by its form opened again', async () => {
  const { records, leave, say } = await rig({ keepSent: true });
  await leave([essay(WHY, HIS, 'you')], 'send');
  await say();
  await records.sent({ tabId: 7, appId: 'app1' });
  const later = Date.now() + 5 * DAY;
  await leave([essay(WHY, `${HIS} Changed since.`, 'you')], 'next', { at: later });
  assert.equal((await store.getRecord('app1')).answers[0].value, HIS);
  // Sent again: they have both, and the first is still what went first.
  const { sentAt } = await store.getRecord('app1');
  await records.sent({ tabId: 7, appId: 'app1' });
  const both = await store.getRecord('app1');
  assert.deepEqual([both.answers[0].value, both.sentAt], [HIS, sentAt]);
  assert.deepEqual(
    both.later.map((l) => l.answers.map((a) => a.value)),
    [[`${HIS} Changed since.`]],
  );
  assert.ok(Math.abs(both.later[0].at - Date.now()) < 5000);
  assert.deepEqual(keys('copy:', memory()), []);
});

test('record: sent twice in one sitting, the first copy is what was sent first, and the second only what it said otherwise', async () => {
  const uni = row('University', 'UCL');
  for (const keepSent of [true, null]) {
    const { records, leave, say } = await rig({ keepSent });
    const now = async () => (keepSent ? store.getRecord('app1') : (memory()['copy:app1'] || {}).copy);
    await leave([uni, essay(WHY, HIS, 'you')], 'send');
    await say();
    await records.sent({ tabId: 7, appId: 'app1' });
    const first = await now();
    const later = (days, rows, over) => leave(rows, 'send', { at: Date.now() + days * DAY, ...over });
    // A page after it (the employer's questionnaire) only adds to it.
    await later(1, [row('Notice', 'None')], { key: 'https://acme.example.com/more' });
    await records.sent({ tabId: 7, appId: 'app1' });
    const added = await now();
    assert.deepEqual([added.answers.map((a) => a.value), added.later], [['UCL', HIS, 'None'], undefined]);
    // The same again says nothing new.
    await later(2, [uni, essay(WHY, HIS, 'you')]);
    await records.sent({ tabId: 7, appId: 'app1' });
    assert.equal((await now()).later, undefined);
    for (const n of [3, 4, 5, 6]) {
      await later(n, [uni, essay(WHY, `${HIS} Version ${n}.`, 'you')]);
      await records.sent({ tabId: 7, appId: 'app1' });
    }
    const end = await now();
    assert.equal(answersOf(end)[WHY].value, HIS);
    if (keepSent) assert.equal(end.sentAt, first.sentAt);
    assert.deepEqual(
      end.later.map((l) => l.answers.map((a) => a.value)),
      [4, 5, 6].map((n) => [`${HIS} Version ${n}.`]),
      'the last three',
    );
  }
});

test('record: a second go days or weeks later has a copy of its own, and the first one’s isn’t touched', async () => {
  const number = {
    url: 'https://boards.greenhouse.io/acme/jobs/4412345',
    host: 'boards.greenhouse.io',
    jobId: '4412345',
    ats: 'greenhouse',
    atsCompany: 'acme',
  };
  // Known by its number, and by its names alone.
  for (const [days, by] of [5, 20, 40].flatMap((n) => [
    [n, number],
    [n, { url: APP.url, host: APP.host }],
  ])) {
    const at = Date.now() - days * DAY;
    const events = [{ ...SENT, at }];
    const app = { ...APP, ...by, stage: 'applied', date: at, updatedAt: at, events };
    const { records, leave, profileId } = await rig({ keepSent: true, apps: [app] });
    await leave([row('University', 'UCL'), essay(WHY, HIS, 'you')], 'send', { at });
    await records.sent({ tabId: 7, appId: 'app1' });
    const first = await store.getRecord('app1');
    assert.equal(first.sentAt, at);
    const again = await store.addHistory({ ...by, company: 'Acme', role: 'Trader', profileId, filled: 9 });
    const id = again.id;
    assert.deepEqual([id === 'app1', (await store.getHistory()).length], [false, 2], `${days} days`);
    if (by === number) assert.equal(again.again, 'app1');
    const sheet = { profileId, appId: id, url: APP.url, company: 'Acme', role: 'Trader' };
    const steps = [step([row('University', 'UCL'), essay(WHY, `${HIS} Reworded.`, 'you')], { at: Date.now() })];
    await records.left({ tabId: 7, why: 'send', record: { ...sheet, steps } });
    await store.updateHistory((l) => l.map((a) => (a.id === id ? tracker.advance(a, { ...SENT, at: Date.now() }) : a)));
    await records.sent({ tabId: 7, appId: id });
    await store.tidyUp({ force: true });
    assert.deepEqual(await store.getRecord('app1'), first, `${days} days: the first copy`);
    const second = await store.getRecord(id);
    assert.equal(answersOf(second)[WHY].value, `${HIS} Reworded.`);
    assert.ok(Date.now() - second.sentAt < 60000 && !second.later);
    const [two, one] = await store.getHistory();
    assert.deepEqual([tracker.sentAt(one), one.copy.sentAt, two.copy.sentAt], [at, at, second.sentAt]);
  }
});

test('record: an application sent before there were copies gets none from its form opened again', async () => {
  const old = Date.now() - 20 * DAY;
  const app = tracker.advance({ ...APP, stage: 'filled', date: old, updatedAt: old }, { ...SENT, at: old });
  const { leave } = await rig({ keepSent: true, apps: [app] });
  await leave([essay(WHY, HIS, 'you')]);
  assert.equal(await store.getRecord('app1'), null);
  assert.equal((await store.getHistory())[0].copy, undefined);
});

test('record: its confirmation seen before the page was put down, it says when it went and the question comes', async () => {
  const { leave, say, toasts } = await rig();
  await say();
  await leave([essay(WHY, HIS, 'you')], 'send');
  assert.equal(toasts.length, 1);
  assert.ok(memory()['copy:app1'].copy.sentAt > 0);
});

test('record: with no application in the log, or the log off, nothing is kept anywhere', async () => {
  const gone = await rig({ apps: [] });
  await gone.leave([essay(WHY, HIS, 'you')]);
  const { leave } = await rig({ keepSent: true });
  await store.saveSettings({ logApplications: false });
  await leave([essay(WHY, HIS, 'you')]);
  assert.deepEqual([keys('record:'), keys('copy:', memory()), dump().answers], [[], [], undefined]);
});

test('record: 12 applications in memory, or 2 MB of them, the oldest making room', async () => {
  const apps = Array.from({ length: 14 }, (_, i) => ({
    ...APP,
    id: `a${i}`,
    url: `https://a${i}.example.com/apply`,
    date: Date.now(),
  }));
  const { records, profileId } = await rig({ apps });
  const put = async (id, rows) => {
    const url = `https://${id}.example.com/apply`;
    await records.left({ tabId: 7, why: 'next', record: { profileId, appId: id, url, steps: [step(rows)] } });
    await new Promise((r) => setTimeout(r, 2));
  };
  for (const { id } of apps) await put(id, [essay(WHY, HIS, 'you')]);
  assert.equal(keys('copy:', memory()).length, 12);
  assert.ok(!memory()['copy:a0'] && !memory()['copy:a1'] && memory()['copy:a13']);
  const big = Array.from({ length: 80 }, (_, i) => essay(`Question ${i}`, 'word '.repeat(1190), 'you'));
  for (const { id } of apps) await put(id, big);
  assert.ok(JSON.stringify(memory()).length < 2.1e6);
  assert.ok(memory()['copy:a13'] && !memory()['copy:a5']);
});

test('record: a full disk leaves the copy out, said once, and nothing else is touched', async () => {
  const { leave } = await rig({ keepSent: true });
  const { set } = real.storage.local;
  const said = [];
  const { warn } = console;
  console.warn = (...args) => said.push(args.join(' '));
  real.storage.local.set = async (items) => {
    if (keys('record:', items).length) throw new Error('QUOTA_BYTES quota exceeded');
    return set(items);
  };
  try {
    await leave([essay(WHY, DRAFT)]);
  } finally {
    real.storage.local.set = set;
    console.warn = warn;
  }
  assert.deepEqual([said.length, keys('record:')], [1, []]);
  assert.equal((await store.getHistory())[0].copy, undefined, 'no entry says it has a copy that isn’t there');
});

/* --------------------------------------------------- how long, and how it goes */

const copyOf = (id, over = {}) => ({
  v: 1,
  id,
  at: Date.now(),
  sentAt: 0,
  answers: [{ question: WHY, value: HIS, by: 'you', step: 0 }],
  steps: [],
  left: 0,
  posting: { title: 'Trader', text: 'You will trade.' },
  ...over,
});
const entry = (id, over = {}) => ({
  ...APP,
  id,
  url: `https://${id}.example.com/apply`,
  host: `${id}.example.com`,
  company: `Firm ${id}`,
  stage: 'filled',
  date: Date.now(),
  updatedAt: Date.now(),
  ...over,
});
/** The log and its copies as they are stored, then the daily tidy. */
async function tidied(history, copies) {
  await rig({ keepSent: true, apps: history });
  await real.storage.local.set(Object.fromEntries(copies.map((c) => [`record:${c.id}`, c])));
  await store.tidyUp({ force: true });
}

test('record: joined applications keep one copy, the one that was sent before one that wasn’t, else the newer', async () => {
  const same = {
    url: 'https://boards.greenhouse.io/acme/jobs/4412345',
    host: 'boards.greenhouse.io',
    jobId: '4412345',
    ats: 'greenhouse',
    atsCompany: 'acme',
  };
  const now = Date.now();
  const two = (over = {}) => [
    entry('new', { ...same, company: 'Acme', date: now, updatedAt: now }),
    entry('old', { ...same, company: 'Acme', date: now - DAY, updatedAt: now - DAY, ...over }),
  ];
  // A newer copy, on the entry that is joined to the other.
  await tidied(two(), [copyOf('new', { at: now }), copyOf('old', { at: now - DAY, answers: [] })]);
  assert.deepEqual(keys('record:'), ['record:old']);
  assert.deepEqual([(await store.getRecord('old')).id, (await store.getRecord('old')).answers.length], ['old', 1]);
  const [kept] = (await store.getHistory()).filter((a) => !a.old);
  assert.deepEqual([kept.id, kept.copy.answers], ['old', 1]);
  // The older was sent; the newer is its form opened again.
  const sent = { events: [{ ...SENT, at: now - DAY }], stage: 'applied', reached: 'applied' };
  await tidied(two(sent), [
    copyOf('new', { at: now, answers: [] }),
    copyOf('old', { at: now - DAY, sentAt: now - DAY }),
  ]);
  assert.equal((await store.getRecord('old')).answers.length, 1);
  assert.ok((await store.getRecord('old')).sentAt);
  // Both were sent: the first one's copy, and beside it what the second said otherwise.
  const said = (id, at, value) =>
    copyOf(id, { at, sentAt: at, answers: [{ question: WHY, value, by: 'you', step: 0 }] });
  const page = (id, at) => ({
    events: [{ ...SENT, at, messageId: `page:${id}` }],
    stage: 'applied',
    reached: 'applied',
  });
  const [b, a] = two();
  await tidied(
    [
      { ...b, ...page('new', now) },
      { ...a, ...page('old', now - DAY) },
    ],
    [said('new', now, 'Ten weeks'), said('old', now - DAY, 'A summer')],
  );
  const both = await store.getRecord('old');
  assert.deepEqual(
    [both.sentAt, both.answers[0].value, both.later.map((l) => [l.at, l.answers[0].value])],
    [now - DAY, 'A summer', [[now, 'Ten weeks']]],
  );
  assert.deepEqual(keys('record:'), ['record:old']);
});

test('record: a copy whose application was removed goes with the daily tidy, not before, so Undo still finds it', async () => {
  await rig({ keepSent: true, apps: [entry('a'), entry('b')] });
  await store.saveRecord(copyOf('a'));
  await store.saveRecord(copyOf('b'));
  const [was] = (await store.getHistory()).filter((a) => a.id === 'a');
  await store.updateHistory((list) => list.filter((a) => a.id !== 'a'));
  assert.ok(await store.getRecord('a'));
  await store.updateHistory((list) => [was, ...list]);
  await store.tidyUp({ force: true });
  assert.ok(await store.getRecord('a'), 'put back, it has its copy');
  await store.updateHistory((list) => list.filter((a) => a.id !== 'a'));
  await store.tidyUp({ force: true });
  assert.deepEqual(keys('record:'), ['record:b']);
});

test('record: an entry says it has a copy only while it has', async () => {
  await tidied([entry('a', { copy: { answers: 3, at: 1, letterId: '', sentAt: 0 } }), entry('b')], [copyOf('b')]);
  const [a, b] = await store.getHistory();
  assert.deepEqual([a.copy, b.copy.answers], [undefined, 1]);
  const written = JSON.stringify(dump().history);
  await store.tidyUp({ force: true });
  assert.equal(JSON.stringify(dump().history), written);
});

test('record: over 500, the oldest of the applications that ended lose the job’s description, then go', async () => {
  const now = Date.now();
  const list = Array.from({ length: 503 }, (_, i) => entry(`a${i}`, { date: now - i * MIN, updatedAt: now - i * MIN }));
  // The oldest are still open; these three were turned down.
  for (const i of [10, 20, 30]) {
    const at = now - i * MIN;
    list[i] = entry(`a${i}`, {
      date: at,
      updatedAt: at,
      events: [{ ...SENT, kind: 'rejected', at, messageId: `m${i}` }],
      stage: 'rejected',
    });
  }
  await tidied(
    list,
    list.map((a) => copyOf(a.id)),
  );
  const texts = async (...ids) =>
    ids.map((id) => (dump()[`record:${id}`] ? (dump()[`record:${id}`].posting.text ? 'whole' : 'cut') : 'gone'));
  assert.deepEqual(await texts('a10', 'a20', 'a30', 'a502'), ['cut', 'cut', 'cut', 'whole']);
  await store.tidyUp({ force: true });
  assert.deepEqual(await texts('a10', 'a20', 'a30', 'a502'), ['gone', 'gone', 'gone', 'whole']);
  assert.equal(keys('record:').length, 500);
  assert.equal((await store.getHistory()).find((a) => a.id === 'a10').copy, undefined);
});

test('record: Delete this copy, Delete all copies and Clear log, in memory and out of it', async () => {
  const { handlers } = await rig({ keepSent: true, apps: [entry('a'), entry('b'), entry('c')] });
  for (const id of ['a', 'b', 'c']) await store.saveRecord(copyOf(id));
  const gone = await handlers['jtf:record-delete']({ id: 'a' });
  assert.deepEqual(
    [keys('record:').sort(), (await store.getHistory()).map((a) => !!a.copy)],
    [
      ['record:b', 'record:c'],
      [false, true, true],
    ],
  );
  // Undo, with copies switched off since.
  await store.saveSettings({ keepSent: false });
  assert.deepEqual(await handlers['jtf:record-put-back']({ record: gone.undo }), { ok: true });
  assert.equal((await handlers['jtf:record']({ id: 'a' })).record.answers[0].value, HIS);
  assert.deepEqual(await handlers['jtf:record-delete']({ all: true }), { ok: true, removed: 3, undo: null });
  assert.deepEqual([keys('record:'), (await store.getHistory()).length], [[], 3]);

  await store.saveSettings({ keepSent: true });
  await store.saveRecord(copyOf('b'));
  await real.storage.session.set({ 'copy:c': { at: 1, copy: copyOf('c') } });
  await store.clearHistory();
  assert.deepEqual([keys('record:'), keys('copy:', memory()), await store.getHistory()], [[], [], []]);
});

test('record: sent as the log has it by now, whoever said so, and taken back with it', async () => {
  const { handlers } = await rig({ keepSent: true, apps: [entry('a')] });
  await store.saveRecord(copyOf('a'));
  // An email said so, with nothing of ours at work.
  const at = Date.now() - 1000;
  await store.updateHistory((list) =>
    list.map((a) => tracker.advance(a, { ...SENT, kind: 'received', at, messageId: 'm1' })),
  );
  assert.deepEqual(await handlers['jtf:record-stamp'](), { changed: 1 });
  assert.ok((await store.getRecord('a')).sentAt && (await store.getHistory())[0].copy.sentAt);
  assert.deepEqual(await handlers['jtf:record-stamp'](), { changed: 0 });
  await store.updateHistory(() => [entry('a', { copy: (dump().history[0] || {}).copy })]);
  await handlers['jtf:record-stamp']();
  assert.equal((await store.getRecord('a')).sentAt, 0);
});

test('record: a backup has the copies with the log, and not without it; a damaged one restores nothing', async () => {
  await rig({ keepSent: true, apps: [entry('a'), entry('b')] });
  await store.saveRecord(copyOf('a'));
  const backup = JSON.parse(JSON.stringify(await store.exportData()));
  assert.deepEqual(Object.keys(backup.records), ['a']);
  assert.equal((await store.exportData({ history: false })).records, undefined);
  assert.ok(!store.backsUp('record:a'), 'a step left never writes the backup file by itself');

  await rig();
  await store.importData(backup);
  assert.equal((await store.getRecord('a')).answers[0].value, HIS);
  assert.equal((await store.getSettings()).keepSent, true);
  await store.tidyUp({ force: true });
  assert.ok((await store.getHistory()).find((a) => a.id === 'a').copy);

  const later = [{ at: 1, answers: [{ question: WHY, value: 'x' }] }];
  await store.importData({ ...backup, records: { a: copyOf('a', { later }) } });
  assert.deepEqual((await store.getRecord('a')).later, later);
  const damaged = ['x', [null], [{ answers: 'x' }], [{ answers: [{ question: 1 }] }]];
  for (const records of [
    [],
    'x',
    { a: null },
    { a: { id: 'a' } },
    { a: copyOf('a', { answers: [{ question: 1 }] }) },
    ...damaged.map((l) => ({ a: copyOf('a', { later: l }) })),
  ])
    await assert.rejects(store.importData({ ...backup, records }), /copies of applications\. Nothing was restored/);
});
