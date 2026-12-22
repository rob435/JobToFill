// What the AI is never sent, read off the requests themselves: every one JobToFill makes for an application that shows
// the person's diversity answers, ID number, convictions and email, with every setting at its default.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { ICIMS_HOST, PROFILE, launch, until } from './harness.mjs';
import { mockAi } from './mock-ai.mjs';

// The CV the mock's letter and tailored CV are written from (mock-ai.mjs).
const CV_LINES = [
  'Ada Lovelace, ada@example.com',
  // What a CV may say of the person, and no request does.
  'Date of birth: 10 December 1990 | Nationality: Ruritanian',
  'NI number: AB 98 76 54 D',
  'Marital status: divorced',
  'Bank account: 55779911, sort code 12-34-56',
  'Education: University of Cambridge, BSc Mathematics, 2012 - 2016',
  'Experience: Analytical Engines Inc, Senior Engineer, 2020 - present',
  '- Built a reconciliation tool in Python that checks 40,000 trades a night',
  '- Cut manual checks for the operations team from 3 hours to 20 minutes',
  'Babbage Labs, Engineer, 2016 - 2020',
  '- Wrote data quality tests for the settlement pipeline in SQL',
  '- Explained breaks to traders and engineers every morning',
  'Skills: Python, SQL, Mathematics',
];

async function cvPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  CV_LINES.forEach((line, i) => page.drawText(line, { x: 50, y: 790 - i * 18, size: 11, font }));
  return 'data:application/pdf;base64,' + Buffer.from(await doc.save()).toString('base64');
}

let h;
let ai;

before(async () => {
  h = await launch();
  ai = await mockAi();
  const id = await h.setProfile({
    ...PROFILE,
    job: { ...PROFILE.job, adjustments: 'Yes, extra time for dyslexia' },
    eeo: { ...PROFILE.eeo, gender: 'Female' },
    customAnswers: [
      { id: 's1', question: 'National Insurance number', answer: 'QQ 12 34 56 C' },
      { id: 's2', question: 'NI no.', answer: 'QQ123456C' },
      { id: 's3', question: 'Passport details', answer: 'PP5550199' },
      { id: 's4', question: 'Do you have any long-term conditions?', answer: 'Crohn’s disease' },
      { id: 's5', question: 'Memorable word', answer: 'Fluffykins' },
      { id: 's6', question: 'Reference', answer: 'ZZ 12 34 56 D' },
    ],
  });
  await h.bg(
    async ([profileId, base, dataUrl]) => {
      const { store } = globalThis.JTF;
      await store.saveSettings({ ai: { provider: 'custom', baseUrl: base, model: 'mock' } });
      await store.setAiKey('test-key');
      await store.saveKit(profileId, { notes: 'Built a reconciliation tool in Python.' });
      const file = { name: 'Ada_Lovelace_CV.pdf', type: 'application/pdf', size: dataUrl.length, dataUrl };
      await store.setDoc(profileId, 'resume', file);
      // Written for another firm once, and to a question the AI is never sent.
      await store.saveAnswers({
        profileId,
        url: 'https://jobs.example.com/hooli/1/apply',
        company: 'Hooli',
        items: [
          {
            key: 'x',
            kind: 'essay',
            question: 'Tell us about a hard problem you solved: do you have a medical condition we should adjust for?',
            value: 'I solved the problem of timed tests by asking for extra time, which I need because of my epilepsy.',
            warnings: [],
          },
        ],
      });
    },
    [id, ai.url, await cvPdf()],
  );
});

after(async () => {
  await h.close();
  ai.close();
});

const textOf = (content) =>
  Array.isArray(content) ? content.map((p) => (typeof p === 'string' ? p : p.text || '')).join('') : content;

// Each is on the page, in the profile or in an earlier answer, and nowhere the AI may read.
const NEVER = [
  'Female',
  'Black or African American',
  'I have a disability',
  'protected veteran',
  'Bisexual',
  'Quaker',
  'QQ 12 34 56 C',
  '1990',
  '10 December',
  'caution in 2019',
  'epilepsy',
  'Signed in as',
  'SECRET-TOKEN',
  'email=',
  'Ruritanian',
  'AB 98 76 54 D',
  'divorced',
  '55779911',
  '12-34-56',
  'dyslexia',
  'QQ123456C',
  'PP5550199',
  'Fluffykins',
  'ZZ 12 34 56 D',
  'Zebedee',
  '10/12/1990',
  'Non-binary',
  'Yes, I have one',
  'Crohn',
  'Yes, married',
  'Yes, long-term',
  'Yes, once',
  'geschieden',
  'Asthme',
];

/** Every request made so far, checked, then forgotten: the kinds of request there were. */
function check(calls) {
  assert.ok(calls.length, 'the AI was asked');
  const found = [];
  for (const { kind, json } of calls) {
    const said = json.messages.map((m) => textOf(m.content)).join('\n');
    // Their own material gives their email, as their CV does; nothing the page says of them does.
    const page = said.replace(/<(candidate_material|person_profile)>[\s\S]*?<\/\1>/g, '');
    for (const [words, text] of [...NEVER.map((w) => [w, said]), ['ada@example.com', page]]) {
      const at = text.indexOf(words);
      if (at >= 0)
        found.push(`${kind}: ${words}: …${text.slice(Math.max(0, at - 60), at + 60).replace(/\n/g, ' / ')}…`);
    }
  }
  const kinds = [...new Set(calls.map((c) => c.kind))].sort();
  calls.length = 0;
  assert.deepEqual(found, []);
  return kinds;
}

const fillAndWait = async (page) =>
  h.bg((id) => globalThis.JTFBackground.fillTab(id, { waitAi: true }), await h.tabId(page));

/** The words of the job every prompt about it should still have. */
const describes = (calls, kind) =>
  calls.some((c) => c.kind === kind && /Our desk trades listed options/.test(JSON.stringify(c.json)));

const SIGNED = '?email=ada%40example.com&token=SECRET-TOKEN-1234';

for (const [name, file, host] of [
  ['a page that is the job’s too', `unsent-application.html${SIGNED}`],
  ['a step whose own words are all there is of the job', `jobs/93128/trading-intern/questions${SIGNED}`, ICIMS_HOST],
])
  test(`${name}: its description goes to the AI, never the form or who is signed in`, async () => {
    const page = await h.open(file, host);
    const r = await fillAndWait(page);
    assert.equal(await page.$eval('#gender', (el) => el.textContent), 'Female', 'the rules filled it');
    assert.ok(await page.$eval('#why', (el) => el.value), JSON.stringify(r));
    assert.ok(describes(ai.calls, 'answers'), 'what the page says of the job is there');
    assert.ok(check(ai.calls).includes('answers'));
    await page.close();
  });

test('is it the same job? the check gets what names the job, not the page or its address', async () => {
  const job = await h.open('unsent-job.html');
  const page = await h.open(`unsent-step.html${SIGNED}`);
  await fillAndWait(page);
  const same = ai.calls.find((c) => c.kind === 'same-job');
  assert.ok(same, 'the page and the posting were compared');
  assert.match(textOf(same.json.messages[1].content), /Title: Summer Analyst, Technology\n/);
  assert.ok(check(ai.calls).includes('answers'));
  await page.close();
  await job.close();
});

test('the letter, the CV and their checks: none of them says what the form holds', async () => {
  const page = await h.open(`jobs/93128/trading-intern/questions${SIGNED}`, ICIMS_HOST);
  await fillAndWait(page);
  const started = await h.handler('jtf:quick-start', page);
  assert.equal(started.error, undefined);
  const done = async () => {
    const s = await globalThis.JTF.store.getQuickStatus();
    return s && s.state !== 'running' && s.state;
  };
  await until(h.bg, done, null, 60000);
  const ended = await h.bg(() => globalThis.JTF.store.getQuickStatus());
  assert.ok(
    describes(ai.calls, 'analyse'),
    `the job was read: ${ai.calls.map((c) => c.kind)} ${JSON.stringify(ended)}`,
  );
  const kinds = check(ai.calls);
  for (const kind of ['analyse', 'letter', 'cv']) assert.ok(kinds.includes(kind), `${kind} in ${kinds}`);
  await page.close();
});

/** The questions the AI was asked, as it read them. */
const asked = (calls) =>
  calls
    .filter((c) => c.kind === 'answers')
    .map((c) => c.json.messages.map((m) => textOf(m.content).split('QUESTIONS:\n')[1]).find(Boolean))
    .flatMap((text) => JSON.parse(text));

test('a form half filled in by hand: every ordinary question is asked, and none says what the one before it holds', async () => {
  const page = await h.open('unsent-half.html');
  const picked = { dis: 'Yes, I have one', mar: 'Yes, married', ill: 'Yes, long-term', jail: 'Yes, once' };
  for (const [id, option] of Object.entries(picked)) await page.selectOption(`#${id}`, option);
  await fillAndWait(page);
  const questions = asked(ai.calls);
  const said = Object.fromEntries(questions.map((q) => [q.question, q.follows]));
  for (const q of [
    'What project are you proudest of?',
    'Which programming language do you enjoy most?',
    'What is your favourite book about markets?',
    'Describe a market event that interested you recently.',
    'What do you do at weekends?',
    'Which sport do you follow?',
    'Which newspaper do you read most often?',
    'What is your favourite podcast?',
    'What made you laugh this week?',
    'Welche Zeitung lesen Sie am liebsten?',
    'Quel est votre film préféré ?',
  ])
    assert.ok(q in said, `${q} in ${Object.keys(said).join(' | ')}`);
  assert.equal(said['Which sport do you follow?'].answer, '(withheld)');
  // Its detail boxes are as private as the questions they are about, the second box of a chain too.
  assert.deepEqual(
    questions.map((q) => q.question).filter((q) => /^(if yes|si oui|please (explain|tell))/i.test(q)),
    [],
  );
  for (const id of ['disd2', 'illd', 'jaild', 'sante2']) assert.equal(await page.$eval(`#${id}`, (el) => el.value), '');
  // A question that needs the answer before it has it.
  assert.deepEqual([said['Why?'].question, said['Why?'].answer], ['Which desk interests you most?', 'Inflation swaps']);
  assert.ok(check(ai.calls).includes('answers'));
  // Nor is any of it offered for the profile's saved answers; what is ordinary is.
  const learned = await h.handler('jtf:learn', page);
  const kept = learned.customAnswers.map((x) => x.question);
  assert.deepEqual(kept.filter((q) => /desk interests/i.test(q)).length, 1, kept.join(' | '));
  const own = /maiden|NI number|pass ref|gender|tell us more|married|illness|prison|Familienstand|problèmes/i;
  assert.deepEqual(
    kept.filter((q) => own.test(q)),
    [],
  );
  assert.equal(await page.evaluate(() => window.submits), 0);
  await page.close();
});

test('offers to write, keep or pass on: none is ticked or sent, whatever the settings; what must be agreed to is', async () => {
  const kinds = (on) => ({ eeo: on, consent: on, legal: on, health: on, identity: on });
  for (const on of [false, true]) {
    await h.setSettings({ consents: true, aiSensitive: kinds(on) });
    // What the AI said of this form a moment ago is asked again.
    await h.bg(() => globalThis.JTF.api.storage.local.remove('answers'));
    const page = await h.open('unsent-opt-ins.html');
    await fillAndWait(page);
    const questions = [...new Set(asked(ai.calls).map((q) => q.question))];
    assert.ok(questions.includes('What project are you proudest of?'), 'the AI was asked');
    const consents = questions.filter((q) => /Souhlasím/.test(q));
    assert.equal(consents.length, on ? 1 : 0, 'a consent nobody here reads is the AI’s only where you say so');
    assert.deepEqual(
      questions.filter((q) => q !== 'What project are you proudest of?' && !consents.includes(q)),
      [],
    );
    const ticked = await page.evaluate(() =>
      [...document.querySelectorAll('input:checked')].map((el) => el.id || el.name),
    );
    assert.deepEqual(ticked, ['c1', 'c2', 'c3', ...(on && ticked.includes('c4') ? ['c4'] : [])]);
    assert.equal(await page.evaluate(() => window.submits), 0);
    ai.calls.length = 0;
    await page.close();
  }
  await h.setSettings({ consents: false, aiSensitive: kinds(false) });
});

test('an everyday form: no saved answer to a private question goes along with it', async () => {
  await h.setSettings({ aiQuestionnaires: true });
  const page = await h.open('unsent-survey.html');
  await fillAndWait(page);
  assert.ok(ai.calls.length, 'the AI was asked');
  check(ai.calls);
  await page.close();
});
