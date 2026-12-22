// End-to-end: Tonight's list at the top of Applications, with a stand-in AI provider (mock-ai.mjs) and one fixture that is
// a different employer's form each time (tonight.html). Forms filled by hand or by Apply for me are on it by themselves,
// saying what each came to; roles of the shortlist are opened in background tabs, their letters and CVs written, and each
// form filled once, when its tab is brought to the front. Nothing is ever submitted. (Playwright makes every tab look
// visible to its page: what a hidden tab really does is measured by scripts/hidden-tabs.mjs.) Chromium.
import { after, afterEach, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { PROFILE, isFirefox, launch, text, until } from './harness.mjs';
import { mockAi } from './mock-ai.mjs';

const skip = isFirefox && 'uses Playwright page APIs';

const CV_LINES = [
  'Ada Lovelace',
  'Education: University of Cambridge, BSc Mathematics, 2025 - 2028',
  'Experience: Analytical Engines Inc, Engineering Intern, 2026',
  '- Built a reconciliation tool in Python that checks 40,000 trades a night',
  '- Cut manual checks for the operations team from 3 hours to 20 minutes',
  'Babbage Labs, Research Assistant, 2025',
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
let profileId;
let page; // Applications
const errors = [];
const posts = []; // every request that isn't a page load, but those to the stand-in AI

before(async () => {
  if (skip) return;
  h = await launch();
  ai = await mockAi();
  profileId = await h.setProfile(PROFILE);
  await h.bg(
    async ([id, url, base]) => {
      const { store } = globalThis.JTF;
      await store.setDoc(id, 'resume', { name: 'ada_cv.pdf', type: 'application/pdf', size: url.length, dataUrl: url });
      await store.saveSettings({ ai: { provider: 'custom', baseUrl: base, model: 'mock' } });
      await store.setAiKey('test-key');
      await store.saveKit(id, { minWords: 80 });
    },
    [profileId, await cvPdf(), ai.url],
  );
  const own = new URL(ai.url).origin;
  h.context.on('request', (req) => {
    const url = req.url();
    if (req.method() !== 'GET' && !/^(chrome-extension|data|blob):/.test(url) && new URL(url).origin !== own)
      posts.push(`${req.method()} ${url}`);
  });
  page = await h.context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(h.extUrl('tracker/tracker.html'));
  await page.waitForSelector('#page:not([hidden])');
});

after(async () => {
  if (skip) return;
  await h.close();
  await ai.close();
});

// Whatever a test did, nothing was sent from any form of it, and the next one starts with no tab and no list.
afterEach(async () => {
  if (skip) return;
  for (const p of forms()) {
    const { submitted } = await stateOf(p);
    assert.equal(submitted, 0, `never submitted: ${p.url()}`);
  }
  assert.deepEqual(posts.splice(0), [], 'no request but page loads left the browser');
  assert.deepEqual(errors.splice(0), []);
  await h.bg(() => globalThis.JTFBackground.handlers['jtf:night-off']({ id: 'all' }));
  for (const p of h.context.pages()) if (p !== page) await p.close();
  await h.bg(() => globalThis.JTF.api.storage.local.set({ history: [], letters: [], answers: [] }));
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const forms = () => h.context.pages().filter((p) => /tonight\.html/.test(p.url()));
const stateOf = async (p) => JSON.parse(await text(p, '#state'));
let job = 1000;
/** A form's address: another employer's, and another job number, each time. */
const form = (firm, kind = 'ready', role = 'Trading Intern', host = 'localhost') =>
  h.url(`tonight.html?${new URLSearchParams({ job: String(++job), firm, role, kind })}`, host);

async function open(url) {
  const p = await h.context.newPage();
  await p.goto(url);
  return p;
}
const items = () => h.bg((id) => globalThis.JTF.store.getTonight(id), profileId);
const itemOf = async (firm) => (await items()).find((x) => x.company === firm);
/** Wait for an item to come to a state (or a code), and give it back. */
const comes = async (firm, what, timeout = 90000) => {
  const deadline = Date.now() + timeout;
  for (;;) {
    const x = await itemOf(firm);
    if (x && [x.state, x.code].includes(what)) return x;
    if (Date.now() > deadline)
      throw new Error(`${firm} never came to “${what}”: ${JSON.stringify(x || (await items()))}`);
    await sleep(150);
  }
};
/** The list as it reads: { 'Read and send (1)': ['IMC · Trading Intern | … | Open'] }. */
const list = () =>
  page.$$eval('#tonight-groups > h3', (heads) =>
    Object.fromEntries(
      heads.map((x) => [
        x.textContent,
        [...x.nextElementSibling.children].map((li) =>
          [
            li.querySelector('.tonight-job').textContent,
            li.querySelector('.tonight-line').textContent,
            ...[...li.querySelectorAll('.tonight-do button')].map((b) => b.textContent),
          ].join(' | '),
        ),
      ]),
    ),
  );
const reads = async (want) => {
  for (const deadline = Date.now() + 8000; ; await sleep(150)) {
    const now = await list();
    if (JSON.stringify(now) === JSON.stringify(want) || Date.now() > deadline) return assert.deepEqual(now, want);
  }
};
const active = () =>
  h.bg(async () => (await globalThis.JTF.api.tabs.query({ active: true, currentWindow: true }))[0]?.url);

/* ------------------------------------------------- what is on it by itself */

test(
  'Tonight: a form filled by hand and those Apply for me went through are on the list, each with what it came to',
  { skip },
  async () => {
    assert.equal(await page.isVisible('#tonight'), false, 'nothing on it: no section');
    const imc = await open(form('IMC'));
    assert.deepEqual(await h.handler('jtf:autopilot', imc), { ok: true });
    await comes('IMC', 'ready');
    const drw = await open(form('DRW', 'tick', 'Quant Intern'));
    assert.deepEqual(await h.handler('jtf:autopilot', drw), { ok: true });
    await comes('DRW', 'terms');
    const optiver = await open(form('Optiver', 'wants', 'Research Intern'));
    await h.handler('jtf:fill', optiver, { check: true });
    const x = await comes('Optiver', 'ready');
    assert.equal(x.byHand, true);
    await page.bringToFront();
    await reads({
      'Read and send (2)': [
        `IMC · Trading Intern | ${(await itemOf('IMC')).filled} boxes filled. Read it before you send it. | Open`,
        `Optiver · Research Intern | ${x.filled} boxes filled. Read it before you send it. | Open`,
      ],
      'Needs you (1)': ['DRW · Quant Intern | Tick “I have read and agree to the terms of DRW’s careers site” | Open'],
    });
    // Its button brings the tab to the front, and never presses anything there.
    await page.click('#tonight .you .tonight-do button');
    await until(async () => (await active()) === drw.url(), null);
    assert.equal((await stateOf(drw)).step, 1);
  },
);
