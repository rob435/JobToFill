// The documents an application waits for, end to end with a scripted AI: several Quick applies side by side, a tailoring
// that fails once and one that always does, an application that carries on at another site, the usual CV making way for
// the tailored one, a job nobody could find, and a tab closed half-way. The rule they all keep: once someone asks for a
// tailored CV, the usual one never goes in unsaid.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { PROFILE, launch, panelGroups, typeInto, until } from './harness.mjs';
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
const runEnds = async (page) =>
  until(
    h.bg,
    async (id) => {
      const r = await globalThis.JTFBackground.runStatus(id);
      return r && r.state !== 'running' && r;
    },
    await h.tabId(page),
    90000,
  );
const runSays = async (page, re) =>
  until(
    h.bg,
    async ([id, re]) => new RegExp(re).test(((await globalThis.JTFBackground.runStatus(id)) || {}).message),
    [await h.tabId(page), re.source],
    40000,
  );
const autopilot = async (page) => {
  await h.handler('jtf:autopilot', page);
  return runEnds(page);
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

test('a CV’s box left to you is said wherever a page asks for one, starred or not, and in the panel (Crédit Agricole)', async () => {
  // “13. Please upload a copy of your resume”, without a star: the popup said “Everything the page asks for is in.”, the
  // notice on the page that the CV box is left for you.
  ai.rules.cv = { status: 503 };
  const page = await application('letters/apply-full.html?job=R-1234&unstarred');
  await page.$eval('label[for="resume"]', (el) => (el.textContent = '13. Please upload a copy of your resume'));
  await quickApply(page);
  const run = await runEnds(page);
  const why = 'left for you, as the one for this job couldn’t be written: try again, or attach your own';
  assert.deepEqual(
    run.left.map((x) => [x.question, x.why]),
    [['Please upload a copy of your resume', why]],
  );
  assert.equal(run.state, 'stopped');
  assert.doesNotMatch(run.message, /Everything the page asks for is in/);
  const last = (await said(page)).at(-1).message;
  assert.match(last, /The CV box is left for you/);
  assert.doesNotMatch(last, /Left for you:/, 'said once');
  const view = await h.bg((tab) => globalThis.JTFBackground.sheets.read(tab, { asked: true }), await h.tabId(page));
  assert.deepEqual(
    (await panelGroups(view, null, { check: run })).needs.map((e) => [e.row.type, e.why]),
    [['file.resume', `L${why.slice(1)}.`]],
  );

  // Your own put in there: nothing is left of it.
  await press(page, 'Attach my usual CV');
  await until(async () => (await files(page, '#resume')).length === 1);
  await h.handler('jtf:fill', page, { check: true });
  assert.match((await runEnds(page)).message, /Everything the page asks for is in/);
});

test('one upload for the letter and the CV together gets one PDF, the letter first', async () => {
  // Agentis Capital: only the CV went in, and the page was said to have everything it asks for.
  const page = await application('letters/combined.html?job=R-1234');
  const inBox = async () => {
    const [name, url] = await page.$eval('#docs', async (el) => {
      const f = el.files[0];
      if (!f) return ['', ''];
      const read = new FileReader();
      await new Promise((resolve) => ((read.onload = resolve), read.readAsDataURL(f)));
      return [f.name, read.result];
    });
    const text = url && (await h.bg(async (u) => (await globalThis.JTF.doctext.fromDataUrl(u)).text, url));
    return { name, text };
  };
  // No letter to put in it yet: the CV alone, which is said, and is no page with everything it asks for.
  const filled = await h.handler('jtf:fill', page, { check: true });
  assert.equal((await inBox()).name, USUAL);
  assert.match(filled.notes.join(' '), /asks for your CV and cover letter in one file: only your CV is in it/);
  const run = await runEnds(page);
  assert.match(run.message, /^Left for you: “Please attach a copy of your cover letter and resume/);
  assert.match(run.left[0].why, /cover letter in the same file, and only your CV is in it/);

  // Written for the job, the two take its place.
  const done = await quickApply(page);
  assert.equal(done.state, 'done', done.message);
  assert.equal((await runEnds(page)).message, 'Everything the page asks for is in.');
  const both = await inBox();
  assert.equal(both.name, 'ada_lovelace_cover_letter_and_cv_acme_capital.pdf');
  assert.match(both.text, /^Ada Lovelace[\s\S]*Dear Acme Capital Recruitment Team,[\s\S]*Analytical Engines Inc/);
  await says(page, /cover letter, tailored CV and your details are in/);
  // A Fill afterwards leaves them as they are.
  const again = await h.fill(page);
  assert.equal((await inBox()).name, both.name);
  assert.doesNotMatch(again.notes.join(' '), /in one file/);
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

/* -------------------------------------------------- whose form is it, when it doesn’t say */

const documents = () => h.url('letters/step-documents.html', '127.0.0.1');
const list = (go) => h.url(`letters/programmes.html?go=${encodeURIComponent(go)}`, 'tracker.localhost');
/** Put a link on a page that opens in a new tab, which isn’t told where it came from. */
const link = (page, href) =>
  page.evaluate((href) => {
    const a = Object.assign(document.createElement('a'), { href, target: '_blank', rel: 'noreferrer', id: 'go' });
    document.body.append(Object.assign(a, { textContent: 'Apply' }));
  }, href);
/** Click a link that opens a new tab, and return its page. */
async function opened(page, sel) {
  const [tab] = await Promise.all([h.context.waitForEvent('page'), page.click(sel)]);
  open.push(tab);
  await tab.waitForSelector('#resume');
  await listen(tab);
  return tab;
}

test('another employer’s form in the same tab gets nothing written for the last one', async () => {
  const page = await application('letters/apply.html?job=R-1234');
  assert.equal((await quickApply(page)).state, 'done');
  await page.goto(h.url('letters/step-globex.html', 'globex.localhost'));
  await listen(page);
  const filled = await h.fill(page);
  assert.equal(await page.$eval('#cover-text', (el) => el.value), PROFILE.coverLetter);
  assert.deepEqual(await files(page, '#resume'), [USUAL], 'an application of its own');
  assert.deepEqual(filled.actions, [{ id: 'tailor', label: 'Tailor it for this job' }]);
});

test('…nor while it is still being written, with nothing pressed there', async () => {
  const gate = latch();
  const before = ai.seen('letter');
  ai.rules.letter = { hold: gate.hold };
  const page = await application('letters/apply.html?job=R-1234');
  await quick(page);
  await until(async () => ai.seen('letter') > before, null, null, 30000);
  await page.goto(h.url('letters/step-globex.html', 'globex.localhost'));
  await listen(page);
  gate.open();
  await until(async () => !studios().length, null, null, 60000);
  assert.deepEqual(await files(page, '#resume'), []);
  assert.deepEqual(await page.$$eval('#first, #cover-text', (els) => els.map((el) => el.value)), ['', '']);
});

test('while the letter and the CV are being written, the panel says so of their boxes, starred or not', async () => {
  const gate = latch();
  const before = ai.seen('letter');
  ai.rules.letter = { hold: gate.hold };
  const page = await application('letters/apply.html?job=R-1234');
  await quick(page);
  await until(async () => ai.seen('letter') > before, null, null, 30000);
  const boxes = async () => {
    const { rows } = await h.bg((t) => globalThis.JTFBackground.sheets.read(t, { asked: true }), await h.tabId(page));
    const g = await panelGroups({ rows });
    return ['needs', 'optional'].flatMap((name) => g[name]).filter((e) => /resume|letter/i.test(e.row.question));
  };
  assert.deepEqual(
    (await boxes()).map((e) => [e.row.question, e.why]),
    ['Resume/CV', 'Cover letter', 'Cover letter (or paste it here)'].map((q) => [
      q,
      'Waiting for the one being written for this job: it goes in when it’s ready.',
    ]),
  );
  gate.open();
  await until(async () => !studios().length, null, null, 60000);
  assert.deepEqual(await boxes(), []);
});

test('a form that says nothing, opened from a list of programmes in the application’s tab: the card asks', async () => {
  const page = await application('letters/apply.html?job=R-1234');
  assert.equal((await quickApply(page)).state, 'done');
  await page.goto(list(h.url('letters/step-globex.html?title=Your+application', 'globex.localhost')));
  const form = await opened(page, '#go');
  const filled = await h.fill(form);
  assert.equal(await form.$eval('#first', (el) => el.value), 'Ada');
  assert.deepEqual(await files(form, '#resume'), []);
  assert.equal(await form.$eval('#cover-text', (el) => el.value), '');
  assert.match(filled.notes.join(' '), /doesn’t say whether it is still that one/);
  // The check lists the CV's box, and leaves the card and its buttons up.
  await listen(form);
  await h.handler('jtf:fill', form, { check: true });
  const cv = (await runEnds(form)).left.find((x) => /resume|CV/i.test(x.question));
  assert.match((cv && cv.why) || '', /^this page doesn’t say whether it is the application/);
  const card = await says(form, /^Checked the page\..*doesn’t say whether it is still that one/s);
  assert.deepEqual(card.actions, ['Use the tailored CV here', 'Attach my usual CV']);
  // Apply for me with no AI to write another stops there, and says why it is left just as the check does.
  const key = (k) => h.bg((k) => globalThis.JTF.store.setAiKey(k), k);
  await key('');
  const run = await autopilot(form).finally(() => key('test-key'));
  assert.deepEqual([run.left[0].question, run.left[0].why], ['CV', cv.why], run.message);
  // It is that application after all, and is not asked about again.
  assert.deepEqual(filled.actions[0], { id: 'here', label: 'Use the tailored CV here' });
  await h.handler('jtf:card', form, { press: 'here' });
  assert.deepEqual(await files(form, '#resume'), [TAILORED]);
  assert.match(await form.$eval('#cover-text', (el) => el.value), /Acme Capital/);
  assert.doesNotMatch((await h.fill(form)).notes.join(' '), /doesn’t say whether/);
});

test('the same application is known without asking: the posting’s Apply link in a new tab, a sign-in on the way', async () => {
  const page = await application('letters/apply.html?job=R-1234');
  assert.equal((await quickApply(page)).state, 'done');
  await link(page, documents());
  const form = await opened(page, '#go');
  await h.fill(form);
  assert.deepEqual(await files(form, '#resume'), [TAILORED]);
  // The same tab, by way of the sign-in’s own site.
  const via = h.url(`letters/signin.html?next=${encodeURIComponent(documents())}`, 'login.localhost');
  const steps = await application(`letters/step-details.html?job=R-1234&tab=b&next=${encodeURIComponent(via)}`);
  assert.equal((await quickApply(steps)).state, 'done');
  await steps.click('#onward');
  await steps.waitForURL(/signin/);
  await carryOn(steps);
  const filled = await h.fill(steps);
  assert.deepEqual(await files(steps, '#resume'), [TAILORED], filled.notes.join(' '));
});

test('the next job started from the first tab leaves the one whose form is open in another its letter and CV', async () => {
  const gate = latch();
  const before = ai.seen('letter');
  ai.rules.letter = { hold: gate.hold };
  const first = await application('letters/posting.html?id=R-1234');
  await quick(first);
  await until(async () => ai.seen('letter') > before, null, null, 30000);
  await link(first, h.url('letters/apply.html?job=R-1234'));
  const form = await opened(first, '#go');
  assert.match((await h.fill(form)).notes.join(' '), /puts them in when they’re ready/);
  await first.goto(h.url('letters/thin-posting.html'));
  await quick(first);
  await until(async () => studios().length === 2);
  gate.open();
  await until(async () => (await files(form, '#resume'))[0] === TAILORED, null, null, 60000);
  await until(async () => (await files(form, '#cover'))[0] === LETTER, null, null, 10000); // the box after it
  const second = await settled(first);
  assert.equal(second.state, 'done', second.message);
  // Each is one of the last few, whichever tab it was asked for in.
  const results = await h.bg(async () => (await globalThis.JTF.store.getQuickResults()).map((r) => r.role));
  assert.deepEqual(results.sort(), ['Intern, London', 'Operations Analyst']);
  assert.deepEqual((await h.fill(form)).notes, []);
  assert.deepEqual(await files(form, '#resume'), [TAILORED]);
});

/* ------------------------------------------- a page opened while it was still at work */

const typed = (page) => page.$$eval('input:not([type="file"]), textarea', (els) => els.map((el) => el.value).join(''));

test('the check after a fill is for the page that was filled, never one opened while the AI answered', async () => {
  const gate = latch();
  ai.rules.answers = { hold: gate.hold };
  const page = await application('letters/apply-question.html?job=R-1234');
  await h.handler('jtf:fill', page);
  await until(async () => ai.seen('answers') > 0, null, null, 30000);
  await page.goto(h.url('letters/enquiry.html', 'brochures.localhost'));
  gate.open();
  const run = await runEnds(page);
  assert.equal(await typed(page), '');
  assert.deepEqual([run.state, run.message], ['stopped', 'The page changed: press Fill here.']);
});

test('Apply for me stops when the tab goes to another employer’s form while it waits, and fills nothing there', async () => {
  const gate = latch();
  const before = ai.seen('letter');
  ai.rules.letter = { hold: gate.hold };
  const page = await application('letters/apply.html?job=R-1234');
  await h.handler('jtf:autopilot', page);
  await until(async () => ai.seen('letter') > before, null, null, 40000);
  await runSays(page, /waiting for your cover letter and tailored CV/);
  await page.goto(h.url('letters/step-globex.html', 'globex.localhost'));
  gate.open();
  const run = await runEnds(page);
  assert.equal(await typed(page), '');
  assert.deepEqual(await files(page, '#resume'), []);
  assert.match(run.message, /^The tab went to another page, so it stopped/);
});

test('Apply for me pressed again straight after Stop: one run, and each document put in once', async () => {
  const page = await application('letters/apply-full.html?job=R-1234');
  await page.evaluate(() => {
    window.put = [];
    for (const id of ['resume', 'cover'])
      document.getElementById(id).addEventListener('change', () => window.put.push(id));
  });
  await h.handler('jtf:autopilot', page);
  await runSays(page, /filling in your details/);
  await h.handler('jtf:run-stop', page);
  assert.deepEqual(await h.handler('jtf:autopilot', page), { ok: true });
  assert.equal((await runEnds(page)).state, 'done');
  await until(async () => !studios().length);
  assert.deepEqual((await page.evaluate(() => window.put)).sort(), ['cover', 'resume']);
  const told = (await said(page)).map((t) => t.message);
  assert.ok(!told.some((m) => /stopped/i.test(m)), told.join('\n'));
});

/* ------------------------------------------------------- the usual CV, and after */

for (const [name, start] of [
  ['Quick apply', async (page) => (await quickApply(page)).message],
  ['Apply for me', async (page) => (await autopilot(page)).message],
])
  test(`your usual CV in its box from an earlier Fill is said to be there when ${name} can’t tailor one`, async () => {
    const page = await application('letters/apply-full.html?job=R-1234');
    await h.fill(page);
    assert.deepEqual(await files(page, '#resume'), [USUAL]);
    ai.rules.cv = { status: 400, message: 'too long' };
    await start(page);
    const card = await says(page, /couldn’t tailor your CV/);
    assert.match(card.message, /Your usual CV is still in its box/);
    assert.doesNotMatch(card.message, /not filled with your usual CV/);
    assert.ok(!card.actions.includes('Attach my usual CV'), card.actions.join());
    assert.deepEqual(await files(page, '#resume'), [USUAL]);
  });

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
  const card = await says(page, /couldn’t find this job’s description, and it doesn’t guess at one/);
  assert.match(card.message, /^Your details are in \(3 fields\)\.\nJobToFill couldn’t write your cover letter/);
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

test('no letter, but the rest is in: what is left is said by name, then why there is no letter', async () => {
  // Thackray Williams' Microsoft Form: nowhere to put a CV or a letter, and nothing about the job. It said "Quick apply
  // stopped: … it wrote nothing", with twelve answers in and three required ones still empty, never named.
  const page = await application('letters/questions-apply.html');
  await quickApply(page);
  const first = await says(
    page,
    /^Your details are in \(3 fields\)\.\nNo cover letter was written: this page has no box/,
  );
  assert.deepEqual(first.actions, [], 'nothing to choose');
  assert.equal((await desk(page)).state, 'done');
  const run = await runEnds(page);
  assert.equal(run.kind, 'quick');
  assert.deepEqual(
    run.left.map((x) => x.question),
    ['Any additional information you would like to add'],
    JSON.stringify(run, null, 1),
  );
  const last = (await said(page)).at(-1).message;
  assert.match(last, /^Your details are in \(3 fields\)\. .*Left for you: “Any additional information/);
  assert.match(last, /\nNo cover letter was written: this page has no box for one, or for a CV/);
  assert.doesNotMatch(JSON.stringify(await said(page)), /stopped|couldn’t write/);
  const { text, actions, bad } = await h.handler('jtf:desk', page);
  assert.match(text, /^Your details are in \(3 fields\)\. No cover letter was written: this page has no box for one/);
  assert.deepEqual([actions, bad], [[], false]);
});

test('Paylocity: no letter without the job, but your details are in behind its “Apply with resume” dialog', async () => {
  // Advantage Capital and CCK Strategies: "it couldn’t find this job’s description, so it wrote nothing", and every box
  // was left empty too, the country at the page's "United States".
  const page = await application('paylocity.html');
  const done = await quickApply(page);
  assert.equal(done.state, 'error', done.message);
  const card = await says(page, /couldn’t find this job’s description/);
  assert.match(card.message, /^Your details are in \(\d+ fields\)\./);
  const held = (id) => page.$eval(`[id="${id}"]`, (el) => el.value);
  assert.equal(await held('info.firstName'), 'Ada');
  assert.equal(await held('info.lastName'), 'Lovelace');
  assert.match(await held('info.cellPhone'), /^\+1/);
  assert.equal(await page.$eval('#force', (el) => !!el), true, 'no CV has gone in: that is yours to choose');
  assert.deepEqual(card.actions, ['Paste the description', 'Try again', 'Attach my usual CV']);
});

test('an employer that rules out AI: your details and usual CV go in, and the questions left are named', async () => {
  // Talos Trading: stopped by design, with the two essays, the GPA and the rest still to answer, none of them named.
  const page = await application('letters/questions-apply.html?own=1');
  const asked = ai.calls.length;
  await quickApply(page);
  const run = await runEnds(page);
  assert.equal(ai.calls.length, asked, 'nothing was sent to the AI');
  assert.deepEqual(await files(page, '#resume'), [USUAL]);
  assert.deepEqual(
    run.left.map((x) => x.question),
    ['Why do you want to train with us?', 'Any additional information you would like to add'],
  );
  assert.ok(
    run.left.every((x) => /application without AI/.test(x.why)),
    JSON.stringify(run.left),
  );
  const last = (await said(page)).at(-1).message;
  assert.match(last, /^Your details are in \(3 fields\)\. Left for you: “Why do you want to train with us\?” and “Any/);
  assert.match(
    last,
    /\nThe employer asks you to complete this application without AI: JobToFill wrote no cover letter/,
  );
  assert.match(last, /, and your usual CV is in\.$/);
  const { text } = await h.handler('jtf:desk', page);
  assert.match(
    text,
    /^Your details are in \(3 fields\)\. The employer asks you to complete this application without AI/,
  );
});

test('…and a CV the page then turned down isn’t said to be in (Talos)', async () => {
  // “Alex_Morgan_CV.pdf failed to upload” on the page, “Resume” left for you, and “your usual CV is in” in one notice.
  const page = await application('letters/questions-apply.html?own=1&fails');
  await page.$eval('#resume', (el) =>
    el.addEventListener('change', () => {
      const [file] = el.files;
      if (!file) return;
      setTimeout(() => {
        el.value = '';
        const words = `<div role="status"><p>${file.name} failed to upload</p></div>`;
        document.body.insertAdjacentHTML('beforeend', words);
      }, 300);
    }),
  );
  await quickApply(page);
  const run = await runEnds(page);
  const cv = run.left.find((x) => x.question === 'CV');
  assert.equal(cv && cv.why, 'the page says “ada_cv.pdf failed to upload”: attach it yourself');
  const last = (await said(page)).at(-1).message;
  assert.match(last, /application without AI: JobToFill wrote no cover letter\.$/);
  assert.doesNotMatch(last, /your usual CV is in/);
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
