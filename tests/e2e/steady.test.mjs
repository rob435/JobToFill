// A fill that is sure of itself, watched as a person watches it (churn.mjs records every control, frame by frame): each
// box is written once, each list opened once, each outline drawn once and the page doesn't scroll about, with the
// popup's three buttons. And what went in stays in: a page that empties a box long after its upload ("It filled my
// school email… then after the quick apply finished the email just disappeared") gets it put back, but for what the
// person cleared or typed themselves, and never for ever. Chromium (the recorder is one of Playwright's init scripts).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { PROFILE, isFirefox, launch, selectedText, until, value } from './harness.mjs';
import { mockAi } from './mock-ai.mjs';
import { churnOf, openRecorded, steady } from './churn.mjs';

const only = { skip: isFirefox && 'uses Playwright page APIs' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CV_LINES = [
  'Ada Lovelace',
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
  if (isFirefox) return;
  h = await launch();
  ai = await mockAi();
  const id = await h.setProfile({ ...PROFILE, contact: { ...PROFILE.contact, schoolEmail: 'ada@student.gla.ac.uk' } });
  await h.bg(
    async ([profileId, url, base]) => {
      const { store } = globalThis.JTF;
      await store.setDoc(profileId, 'resume', {
        name: 'ada_cv.pdf',
        type: 'application/pdf',
        size: url.length,
        dataUrl: url,
      });
      await store.saveSettings({ ai: { provider: 'custom', baseUrl: base, model: 'mock' } });
      await store.setAiKey('test-key');
      await store.saveKit(profileId, { minWords: 80 });
    },
    [id, await cvPdf(), ai.url],
  );
});

after(async () => {
  if (h) await h.close();
  if (ai) await ai.close();
});

const BUTTONS = { quick: 'jtf:quick-start', auto: 'jtf:autopilot' };

/** Press one of the popup's three buttons ('fill', 'quick', 'auto') on a page. */
async function press(page, mode) {
  const tab = await h.tabId(page);
  if (mode === 'fill')
    await h.bg((tabId) => globalThis.JTFBackground.handlers['jtf:fill']({ tabId, check: true }, {}), tab);
  else {
    const started = await h.handler(BUTTONS[mode], page);
    assert.equal(started.error, undefined);
  }
  return tab;
}

/** What the run's card says once it has ended (Quick apply that stops before it writes anything says so itself). */
function ended(tab, mode) {
  return until(
    h.bg,
    async ([tabId, kind]) => {
      const run = await globalThis.JTFBackground.runStatus(tabId);
      if (run && run.kind === kind && run.state !== 'running') return run;
      const quick = kind === 'quick' ? await globalThis.JTF.store.getQuickStatus() : null;
      return quick && quick.state === 'error' && quick.tabId === tabId ? { state: 'stopped', quick } : null;
    },
    [tab, mode],
    60000,
  );
}

/** Press a button on a fixture and wait for its run to end. */
async function done(file, mode, host) {
  const page = await openRecorded(h, file, host);
  const tab = await press(page, mode);
  return { page, tab, run: await ended(tab, mode) };
}

const parsed = (page) => page.waitForFunction(() => globalThis.parsed > 0, null, { timeout: 20000 });

/* ---------------------------------------------------- what went in stays in */

const LATE = {
  '#first': 'Ada',
  '#last': 'Lovelace',
  '#email': 'ada@example.com',
  '#school-email': 'ada@student.gla.ac.uk',
  '#city': 'San Francisco',
};

/** Everything the late parser emptied is back in a page's boxes. */
async function allBack(page) {
  await page.waitForFunction(
    (want) => Object.entries(want).every(([s, v]) => document.querySelector(s).value === v),
    LATE,
    { timeout: 8000 },
  );
  assert.equal(await selectedText(page, '#country'), 'United States');
}

for (const mode of ['fill', 'quick', 'auto'])
  test(
    `${mode}: a CV read long after the run said it was done empties boxes, and they are put back`,
    only,
    async () => {
      const { page, run } = await done(`late-parser.html?late=6000&reads=${encodeURIComponent('020 7946 0000')}`, mode);
      assert.equal(run.state, 'done', run.message);
      assert.equal(await value(page, '#school-email'), LATE['#school-email']);
      assert.equal(await page.evaluate(() => globalThis.parsed), 0, 'the run was over before the CV was read');
      await parsed(page);
      await allBack(page);
      assert.equal(await value(page, '#phone'), '020 7946 0000', 'what the site read in place of an answer is left');
      await page.close();
    },
  );

test('quick apply that stops, its CV put in alone: the boxes the CV parse emptied are put back', only, async () => {
  const { page, run } = await done('cv-parse.html', 'quick');
  assert.match(run.quick.message, /couldn’t find this job’s description/);
  await page.waitForFunction(() => document.getElementById('status').textContent === 'Done');
  await page.waitForFunction(
    () => ['first', 'last', 'email', 'city'].every((id) => document.getElementById(id).value),
    null,
    { timeout: 8000 },
  );
  assert.equal(await value(page, '#email'), 'ada@example.com');
  assert.equal(await page.$eval('#resume', (el) => el.files[0].name), 'ada_cv.pdf');
  await page.close();
});

test('a page that keeps emptying a box is not fought for ever: it is left, and said', only, async () => {
  const { page, tab, run } = await done('late-parser.html?late=4000&wipes=9', 'fill');
  assert.equal(run.state, 'done', run.message);
  await parsed(page);
  const said = await until(
    h.bg,
    async (tabId) => {
      const r = await globalThis.JTFBackground.runStatus(tabId);
      return r.left.length ? r : null;
    },
    tab,
    20000,
  );
  assert.equal(said.state, 'stopped');
  assert.deepEqual(
    said.left.map((x) => x.question),
    ['School email'],
  );
  assert.match(said.message, /School email.*the page keeps emptying it/);
  await sleep(1500);
  const { controls } = await churnOf(page);
  const puts = Object.entries(controls)
    .filter(([name]) => /^school-email/.test(name))
    .flatMap(([, c]) => c.shown.filter((s) => s.value));
  assert.ok(puts.length <= 3, `put in once and put back twice at most: ${puts.length}`);
  assert.equal(await value(page, '#school-email'), '');
  assert.equal(await value(page, '#first'), 'Ada', 'the rest is back');
  await page.close();
});

test('a box you cleared, typed in or are in stays yours when the page empties it', only, async () => {
  const { page } = await done('late-parser.html?late=5000', 'fill');
  await page.click('#city');
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await page.click('#last');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Byron');
  await page.click('#first');
  await parsed(page);
  await page.waitForFunction(() => document.getElementById('school-email').value, null, { timeout: 8000 });
  await sleep(1500);
  assert.equal(await value(page, '#city'), '', 'you cleared it');
  assert.notEqual(await value(page, '#last'), 'Lovelace', 'you typed another');
  assert.equal(await value(page, '#first'), '', 'you are in it');
  await page.close();
});

test('Undo ends it: nothing is put back in a form you took back', only, async () => {
  const { page } = await done('late-parser.html?late=4000', 'fill');
  await h.bg(
    (tabId) => globalThis.JTF.api.scripting.executeScript({ target: { tabId }, func: () => globalThis.__jtf.undo() }),
    await h.tabId(page),
  );
  assert.equal(await value(page, '#school-email'), '');
  await parsed(page);
  await sleep(2500);
  assert.equal(await value(page, '#school-email'), '');
  assert.equal(await value(page, '#first'), '');
  await page.close();
});

void steady;
