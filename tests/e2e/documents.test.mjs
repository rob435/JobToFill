// The documents an application waits for, end to end with a scripted AI: several Quick applies side by side, a tailoring
// that fails once and one that always does, an application that carries on at another site, the usual CV making way for
// the tailored one, a job nobody could find, and a tab closed half-way. The rule they all keep: once someone asks for a
// tailored CV, the usual one never goes in unsaid.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { PROFILE, launch, typeInto, until } from './harness.mjs';
import { gatedAi, latch } from './ai-gate.mjs';

const USUAL = 'ada_cv.pdf';
const TAILORED = 'ada_lovelace_cv_acme_capital.pdf';
const LETTER = 'ada_lovelace_cover_letter_acme_capital.pdf';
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

let h;
let ai;

before(async () => {
  h = await launch();
  ai = await gatedAi();
  await setUp(h);
});

/** A profile with a CV to tailor, and the stand-in AI, in a browser. */
async function setUp(h) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  CV_LINES.forEach((line, i) => page.drawText(line, { x: 50, y: 790 - i * 18, size: 11, font }));
  const url = 'data:application/pdf;base64,' + Buffer.from(await doc.save()).toString('base64');
  const id = await h.setProfile(PROFILE);
  await h.bg(
    async ([id, url, name, base]) => {
      const { store } = globalThis.JTF;
      await store.setDoc(id, 'resume', { name, type: 'application/pdf', size: url.length, dataUrl: url });
      await store.saveSettings({ ai: { provider: 'custom', baseUrl: base, model: 'mock' } });
      await store.setAiKey('test-key');
      await store.saveKit(id, { minWords: 80 });
    },
    [id, url, USUAL, ai.url],
  );
}

after(async () => {
  await h.close();
  await ai.close();
});

// Each test starts with no application open, nothing written and an AI that answers.
let open = [];
beforeEach(async () => {
  for (const key of Object.keys(ai.rules)) delete ai.rules[key];
  for (const page of open) await page.close().catch(() => {});
  open = [];
  for (const page of studios()) await page.close().catch(() => {});
  await h.bg(async () => {
    const { store, api } = globalThis.JTF;
    await store.clearQuickApply();
    await api.storage.local.set({ letters: [] });
  });
});

/** An application page, whose toasts are kept: page.said() has them all, page.press(label) clicks a card's button. */
async function application(file, host) {
  const page = await h.open(file, host);
  open.push(page);
  await listen(page);
  return page;
}

/** Keep what a page's toasts say, on its <html>, and their (closed) shadow root for a button to be pressed. */
async function listen(page) {
  await h.bg(
    async (id) => {
      await globalThis.JTFBackground.ensureInjected(id);
      await globalThis.JTF.api.scripting.executeScript({
        target: { tabId: id, frameIds: [0] },
        func: () => {
          const attach = Element.prototype.attachShadow;
          Element.prototype.attachShadow = function (init) {
            return (globalThis.__toastRoot = attach.call(this, init));
          };
          const show = globalThis.__jtf.toast;
          globalThis.__jtf.toast = (message, opts) => {
            const root = document.documentElement;
            const said = JSON.parse(root.dataset.toasts || '[]');
            const actions = ((opts && opts.actions) || []).map((a) => a.label);
            root.dataset.toasts = JSON.stringify([...said, { message, actions }]);
            return show(message, opts);
          };
        },
      });
    },
    await h.tabId(page),
  );
}

const said = (page) => page.$eval('html', (el) => JSON.parse(el.dataset.toasts || '[]'));
/** Wait for the page to say something that matches: { message, actions }. */
const says = (page, re) =>
  until(async () => (await said(page)).findLast((t) => re.test(t.message)), null, null, 30000).catch(async (err) => {
    throw new Error(`${err.message}\nsaid: ${JSON.stringify(await said(page), null, 1)}`);
  });
/** Click a button of the card on the page. */
const press = async (page, label) =>
  h.bg(
    async ([id, label]) => {
      const [r] = await globalThis.JTF.api.scripting.executeScript({
        target: { tabId: id, frameIds: [0] },
        func: (label) => {
          const button = [...globalThis.__toastRoot.querySelectorAll('button')].find((b) => b.textContent === label);
          if (button) button.click();
          return !!button;
        },
        args: [label],
      });
      if (!r.result) throw new Error(`no button “${label}”`);
    },
    [await h.tabId(page), label],
  );

const files = (page, sel) => page.$eval(sel, (el) => Array.from(el.files || []).map((f) => f.name));
const desk = async (page) => h.bg((id) => globalThis.JTF.store.getQuickStatus(id), await h.tabId(page));
const quick = async (page) => {
  const r = await h.handler('jtf:quick-start', page);
  assert.equal(r.error, undefined);
  return r;
};
/** Wait for a page's own Quick apply to end, and return its record. */
const settled = async (page) =>
  until(
    h.bg,
    async (id) => {
      const s = await globalThis.JTF.store.getQuickStatus(id);
      return s && /^(done|error)$/.test(s.state) && s;
    },
    await h.tabId(page),
    60000,
  );
const quickApply = async (page) => (await quick(page), settled(page));
const autopilot = async (page) => {
  await h.handler('jtf:autopilot', page);
  return until(
    h.bg,
    async (id) => {
      const r = await globalThis.JTFBackground.runStatus(id);
      return r && r.state !== 'running' && r;
    },
    await h.tabId(page),
    90000,
  );
};
const letters = () => h.bg(async () => (await globalThis.JTF.store.getLetters()).length);
/** The studio tabs now open: each writes for one application. */
const studios = () => h.context.pages().filter((p) => /studio\/studio\.html/.test(p.url()));
/** Follow a page's link to the employer's portal, at another host. */
async function carryOn(page) {
  await page.$eval('#onward', (el) => el.click());
  await until(async () =>
    page.evaluate(() => location.hostname === '127.0.0.1' && document.readyState === 'complete').catch(() => false),
  );
  await listen(page);
}
const steps = () =>
  `letters/step-details.html?job=R-1234&next=${encodeURIComponent(h.url('letters/step-documents.html', '127.0.0.1'))}`;

/* ------------------------------------------------------------ several at once */

test('two applications are written for side by side, each in its own tab with its own letter and CV', async () => {
  const gate = latch();
  ai.rules.letter = { hold: gate.hold };
  const a = await application('letters/apply.html?job=R-1234&tab=a');
  const b = await application('letters/apply-full.html?job=R-1234&tab=b');
  await quick(a);
  await quick(b);
  await until(async () => studios().length === 2);
  assert.deepEqual([(await desk(a)).state, (await desk(b)).state], ['running', 'running']);
  assert.match((await h.handler('jtf:quick-start', a)).error, /already running/, 'once per application');
  gate.open();
  const [one, two] = [await settled(a), await settled(b)];
  assert.deepEqual([one.state, two.state], ['done', 'done'], `${one.message} | ${two.message}`);
  for (const page of [a, b]) {
    assert.deepEqual(await files(page, '#resume'), [TAILORED]);
    assert.deepEqual(await files(page, '#cover'), [LETTER]);
  }
  assert.notEqual(one.letterId, two.letterId);
  // The first tab's page is loaded again: what was written for it is still there, whatever was written since.
  await a.reload();
  await h.fill(a);
  assert.deepEqual(await files(a, '#resume'), [TAILORED]);
});

test('Apply for me in one tab has its own letter and CV while Quick apply writes in another', async () => {
  const gate = latch();
  const before = ai.seen('letter');
  ai.rules.letter = { hold: gate.hold, times: 1 };
  const a = await application('letters/apply.html?job=R-1234&tab=a');
  await quick(a);
  await until(async () => ai.seen('letter') > before, null, null, 30000);
  const b = await application('letters/apply-full.html?job=R-1234&tab=b');
  const run = await autopilot(b);
  assert.equal(run.state, 'done', run.message);
  assert.deepEqual(await files(b, '#resume'), [TAILORED]);
  assert.equal((await desk(a)).state, 'running');
  gate.open();
  assert.equal((await settled(a)).state, 'done');
  assert.deepEqual(await files(a, '#resume'), [TAILORED]);
});

test('a fourth application waits its turn, says so, and goes when one is done', async () => {
  const gate = latch();
  ai.rules.letter = { hold: gate.hold };
  const pages = [];
  for (const tab of ['a', 'b', 'c', 'd']) pages.push(await application(`letters/apply.html?job=R-1234&tab=${tab}`));
  for (const page of pages.slice(0, 3)) assert.equal((await quick(page)).queued, false);
  const last = pages[3];
  assert.equal((await quick(last)).queued, true);
  await until(async () => studios().length === 3);
  await says(last, /next in the queue \(JobToFill writes for 3 applications at a time\)/);
  const view = await h.handler('jtf:desk', last);
  assert.equal(view.desk.state, 'queued');
  assert.match(view.text, /next in the queue/);
  assert.deepEqual(await files(last, '#resume'), []);
  gate.open();
  for (const page of pages) {
    const done = await settled(page);
    assert.equal(done.state, 'done', done.message);
    assert.deepEqual(await files(page, '#resume'), [TAILORED]);
  }
});

test('closing the application’s tab ends its Quick apply; closing the writing tab leaves the CV to you', async () => {
  const gate = latch();
  ai.rules.letter = { hold: gate.hold };
  const a = await application('letters/apply.html?job=R-1234&tab=a');
  const b = await application('letters/apply.html?job=R-1234&tab=b');
  const before = ai.seen('letter');
  await quick(a);
  await quick(b);
  await until(async () => ai.seen('letter') > before + 1, null, null, 30000);
  await a.close();
  await until(h.bg, async () => (await globalThis.JTF.store.getQuickStatuses()).length === 1);
  await until(async () => studios().length === 1);
  const { studioTabId } = await desk(b);
  await h.bg((id) => globalThis.JTF.api.tabs.remove(id), studioTabId);
  const card = await says(b, /couldn’t write your cover letter or tailor your CV: its tab was closed/);
  assert.deepEqual(card.actions, ['Try again', 'Attach my usual CV']);
  assert.deepEqual(await files(b, '#resume'), []);
  gate.open();
  assert.equal(await letters(), 0, 'nothing is kept for an application nobody has open');
});

/* ------------------------------------------------------------- when it fails */

test('a tailoring the AI service fails once is tried again, and goes in', async () => {
  ai.rules.cv = { status: 503, times: 1 };
  const page = await application('letters/apply.html?job=R-1234');
  const [cvs, written] = [ai.seen('cv'), ai.seen('letter')];
  const done = await quickApply(page);
  assert.equal(done.message, 'done');
  assert.deepEqual(await files(page, '#resume'), [TAILORED]);
  assert.deepEqual([ai.seen('cv') - cvs > 1, ai.seen('letter') - written], [true, 1]);
});

test('a CV that can’t be tailored leaves its box to you, with the letter in: “Try again” writes just the CV', async () => {
  ai.rules.cv = { status: 503 };
  const page = await application('letters/apply-full.html?job=R-1234');
  const done = await quickApply(page);
  assert.equal(done.state, 'done');
  assert.match(done.message, /CV not tailored/);
  assert.deepEqual(await files(page, '#cover'), [LETTER], 'one that fails doesn’t take the other with it');
  assert.deepEqual(await files(page, '#resume'), []);
  const card = await says(page, /couldn’t tailor your CV/);
  assert.match(card.message, /The CV box is left for you, not filled with your usual CV/);
  assert.deepEqual(card.actions, ['Try again', 'Attach my usual CV']);

  // A Fill, however often, still leaves it, and says so again; the popup shows the same card.
  const filled = await h.fill(page);
  assert.equal(filled.held, 1);
  assert.match(filled.notes.join(' '), /couldn’t tailor your CV/);
  assert.deepEqual(
    (await h.handler('jtf:desk', page)).actions.map((a) => a.id),
    ['retry', 'usual'],
  );

  delete ai.rules.cv;
  const written = ai.seen('letter');
  await press(page, 'Try again');
  await says(page, /Your tailored CV is in now/);
  assert.deepEqual(await files(page, '#resume'), [TAILORED]);
  assert.deepEqual(await files(page, '#cover'), [LETTER]);
  assert.equal(ai.seen('letter'), written, 'the letter was written already');
  assert.equal(await letters(), 1);
  assert.deepEqual((await h.handler('jtf:desk', page)).actions, []);
});

test('“Attach my usual CV” puts it in, once you say so, on the later steps too', async () => {
  ai.rules.all = { status: 401, message: 'No auth credentials found' };
  const page = await application('letters/apply-full.html?job=R-1234');
  const done = await quickApply(page);
  assert.equal(done.state, 'error');
  const card = await says(page, /couldn’t write your cover letter or tailor your CV/);
  assert.match(card.message, /rejected the API key/);
  assert.deepEqual(await files(page, '#resume'), []);
  await press(page, 'Attach my usual CV');
  await says(page, /Your usual CV is in\./);
  assert.deepEqual(await files(page, '#resume'), [USUAL]);
  await page.reload();
  await h.fill(page);
  assert.deepEqual(await files(page, '#resume'), [USUAL]);
});

test('Apply for me stops at a CV it couldn’t tailor, and carries on when you have said what goes in', async () => {
  ai.rules.cv = { status: 503 };
  const page = await application('letters/apply-full.html?job=R-1234');
  const run = await autopilot(page);
  assert.equal(run.state, 'stopped', run.message);
  assert.match(run.message, /couldn’t tailor your CV/);
  assert.deepEqual(await files(page, '#resume'), []);
  assert.deepEqual(await files(page, '#cover'), [LETTER]);
  await h.handler('jtf:card', page, { press: 'usual' });
  await until(async () => (await files(page, '#resume'))[0] === USUAL, null, null, 30000);
});

/* ------------------------------------------------------ steps, on another site */

test('the documents step at the employer’s portal, on another host, gets the tailored CV', async () => {
  const page = await application(steps());
  assert.equal((await quickApply(page)).state, 'done');
  assert.equal(await page.$eval('#first', (el) => el.value), 'Ada');
  await carryOn(page);
  await h.fill(page);
  assert.deepEqual(await files(page, '#resume'), [TAILORED]);
});

test('a letter and CV ready after the tab moved on to that portal go in there', async () => {
  const gate = latch();
  const before = ai.seen('letter');
  ai.rules.letter = { hold: gate.hold };
  const page = await application(steps());
  await quick(page);
  await until(async () => ai.seen('letter') > before, null, null, 30000);
  await carryOn(page);
  // Filled meanwhile: the box waits.
  const filled = await h.fill(page);
  assert.ok(filled.held >= 1);
  assert.deepEqual(await files(page, '#resume'), []);
  gate.open();
  await until(async () => (await files(page, '#resume'))[0] === TAILORED, null, null, 60000);
});

test('a tab that has gone to another job since is never given this one’s letter and CV', async () => {
  const gate = latch();
  const before = ai.seen('letter');
  ai.rules.letter = { hold: gate.hold };
  const page = await application('letters/apply.html?job=R-1234');
  await quick(page);
  await until(async () => ai.seen('letter') > before, null, null, 30000);
  await page.goto(h.url('letters/apply.html?job=R-9876'));
  await listen(page);
  gate.open();
  await until(async () => !studios().length, null, null, 60000);
  assert.deepEqual(await files(page, '#resume'), []);
  assert.equal(await page.$eval('#cover-text', (el) => el.value), '');
});

/* ------------------------------------------------------- the usual CV, and after */

for (const box of ['many', 'single'])
  test(`the tailored CV takes the usual one’s place in an upload that lists its files (${box})`, async () => {
    const page = await application(`letters/upload-list.html?job=R-1234&box=${box}`);
    const held = () => page.evaluate(() => window.held);
    const plain = await h.fill(page);
    assert.deepEqual((await held()).resume, [USUAL], 'and a plain Fill puts it in once');
    assert.match(plain.notes.join(' '), /Attached your usual CV/);
    assert.deepEqual(plain.actions, [{ id: 'tailor', label: 'Tailor it for this job' }]);
    const cvs = ai.seen('letter');
    await h.handler('jtf:card', page, { press: 'tailor' });
    await says(page, /Your tailored CV is in now/);
    assert.deepEqual(await held(), { resume: [TAILORED], letter: [] });
    assert.equal(ai.seen('letter'), cvs, 'only the CV was asked for');
    // And the whole of it: the letter too, no file twice.
    assert.equal((await quickApply(page)).message, 'done');
    assert.deepEqual(await held(), { resume: [TAILORED], letter: [LETTER] });
    assert.equal(await page.evaluate(() => window.submitted), 0);
  });

test('a CV you put in yourself is never taken out for the tailored one', async () => {
  const page = await application('letters/upload-list.html?job=R-1234&box=many');
  await page.evaluate(() => {
    window.held.resume.push('my_ada_cv.pdf');
    document.querySelector('#resume').dispatchEvent(new Event('change', { bubbles: true }));
  });
  await quickApply(page);
  const { resume } = await page.evaluate(() => window.held);
  assert.ok(resume.includes('my_ada_cv.pdf'), JSON.stringify(resume));
});

/* ------------------------------------------------------- whose job is it anyway */

test('a page with a privacy notice for a job description: nothing is written from it, and you can paste the job', async () => {
  const page = await application('letters/privacy-apply.html');
  const asked = ai.calls.length;
  const done = await quickApply(page);
  assert.equal(done.state, 'error', JSON.stringify(done, null, 1));
  assert.equal(ai.calls.length, asked, 'nothing was sent to the AI');
  const card = await says(page, /couldn’t find this job’s description, so it wrote nothing rather than guess/);
  assert.deepEqual(card.actions, ['Paste the description', 'Try again', 'Attach my usual CV']);
  assert.deepEqual(await files(page, '#resume'), []);
  assert.equal((await h.handler('jtf:find-job', page)).found.quality, 'none');

  await press(page, 'Paste the description');
  await until(async () => /paste it in the JobToFill tab/.test((await desk(page)).message), null, null, 20000);
  assert.equal(studios().length, 1, 'the one that stopped was closed');
  const [studio] = studios();
  await typeInto(
    studio,
    '#job-manual-text',
    `Risk Analyst at Acme Capital. ${'Responsibilities: you will measure the risk of our trading book every day, write Python that checks it, and explain what you found. Requirements: a numerate degree, SQL and clear writing. '.repeat(4)}`,
  );
  await studio.click('#job-manual-use');
  const pasted = await settled(page);
  assert.equal(pasted.state, 'done', pasted.message);
  assert.match(
    ai.calls
      .filter((c) => c.kind === 'analyse')
      .at(-1)
      .json.messages.at(-1).content,
    /measure the risk of/,
  );
  assert.deepEqual(await files(page, '#resume'), [TAILORED]);
});

test('the popup is told where the job was read and how whole it is, and it is read once', async () => {
  const page = await application('letters/apply.html?job=R-1234');
  await quickApply(page);
  const { found } = (await h.handler('jtf:desk', page)).desk;
  assert.match(found.url, /letters\/posting\.html\?id=R-1234$/);
  assert.equal(found.title, 'Operations Analyst');
  assert.equal(found.quality, 'partial');
  const again = await h.handler('jtf:find-job', page);
  assert.equal(again.found.source, found.url);
  assert.ok(again.job.brief || again.job.description);
});

test('the posting you read before is found in your browsing history once you allow it, and only then', async () => {
  // (The permission's prompt can't be answered by a test: the browser's history is stood in for.)
  const searches = () => h.bg(() => globalThis.__searches || 0);
  await h.bg((url) => {
    const { api } = globalThis.JTF;
    const visit = {
      url,
      title: 'Operations Analyst (R-1234) | Acme Capital Careers',
      lastVisitTime: Date.now() - 60e3,
    };
    const contains = api.permissions.contains.bind(api.permissions);
    api.permissions.contains = async (p) => (p.permissions || []).includes('history') || contains(p);
    const history = { search: async () => ((globalThis.__searches = (globalThis.__searches || 0) + 1), [visit]) };
    Object.defineProperty(api, 'history', { value: history, configurable: true });
  }, h.url('letters/posting.html?id=R-1234'));
  try {
    const page = await application('letters/no-link.html');
    const off = await quickApply(page);
    assert.equal(off.state, 'error', off.message);
    assert.equal(await searches(), 0);
    assert.deepEqual(await files(page, '#resume'), []);
    await h.setSettings({ searchHistory: true });
    await press(page, 'Try again');
    await until(async () => (await files(page, '#resume'))[0] === TAILORED, null, null, 60000);
    assert.ok((await searches()) > 0);
    assert.match((await desk(page)).found.url, /letters\/posting\.html\?id=R-1234$/);
    // What the AI was given: the posting's words, never where they were found.
    const sent = ai.calls.slice(-6).map((c) => JSON.stringify(c.json.messages));
    assert.ok(sent.some((t) => /reconcile trades across three desks/i.test(t)));
    assert.ok(!sent.some((t) => /browsing history|lastVisitTime/i.test(t)));
  } finally {
    await h.setSettings({ searchHistory: false });
  }
});

test('the browser stopping the extension’s worker half-way changes nothing: the letter and CV still go in', async () => {
  // (In a browser of its own: the others' handle on the worker wouldn't outlive it. Chromium only: Firefox's background
  // is an event page.)
  const own = await launch();
  try {
    await setUp(own);
    const popup = await own.extPage('popup/popup.html');
    const cdp = await own.context.newCDPSession(popup.page);
    const gate = latch();
    const written = ai.seen('letter');
    ai.rules.letter = { hold: gate.hold };
    const page = await own.open('letters/apply-full.html?job=R-1234');
    const tabId = await own.tabId(page);
    const started = await popup.call(
      (tabId) => globalThis.JTF.api.runtime.sendMessage({ type: 'jtf:quick-start', tabId }),
      tabId,
    );
    assert.equal(started.error, undefined);
    await until(async () => ai.seen('letter') > written, null, null, 30000);
    await until(async () => (await page.$eval('#first', (el) => el.value)) === 'Ada', null, null, 30000);
    const went = [];
    cdp.on('ServiceWorker.workerVersionUpdated', (e) => went.push(...e.versions.map((v) => v.runningStatus)));
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopAllWorkers');
    gate.open();
    await until(async () => (await files(page, '#resume'))[0] === TAILORED, null, null, 60000);
    // The letter's box is the same fill's next one.
    await until(async () => (await files(page, '#cover')).length > 0, null, null, 10000);
    assert.deepEqual(await files(page, '#cover'), [LETTER]);
    assert.ok(went.indexOf('running', went.indexOf('stopped')) > 0, `it stopped, and started again: ${went}`);
    const state = async () => (await popup.call((id) => globalThis.JTF.store.getQuickStatus(id), tabId)).state;
    await until(async () => (await state()) === 'done', null, null, 30000);
  } finally {
    await own.close();
  }
});
