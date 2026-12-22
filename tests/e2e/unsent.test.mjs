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
    eeo: { ...PROFILE.eeo, gender: 'Female' },
    customAnswers: [{ id: 's1', question: 'National Insurance number', answer: 'QQ 12 34 56 C' }],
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
];

/** Every request made so far, checked, then forgotten: the kinds of request there were. */
function check(calls) {
  assert.ok(calls.length, 'the AI was asked');
  const found = [];
  for (const { kind, json } of calls) {
    const said = json.messages.map((m) => textOf(m.content)).join('\n');
    // Their own material gives their email, as their CV does; nothing the page says of them does.
    const page = said.replace(/<candidate_material>[\s\S]*?<\/candidate_material>/g, '');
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
