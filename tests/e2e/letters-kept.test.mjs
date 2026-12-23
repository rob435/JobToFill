// The letter and tailored CV of an application, once written, are its own until it is sent: “Fill + letter & CV” puts
// them in again without the AI, days later and after the browser was restarted, and one that failed is all that is
// written. And the log learns what the posting said of the job, when it is found after the form was filled.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { PROFILE, launch, panelGroups, until } from './harness.mjs';
import { gatedAi } from './ai-gate.mjs';
import { CV_WITH_ERROR, TAILORED_CV } from './mock-ai.mjs';
import { inDays } from '../fixtures/serve.mjs';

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
let invents = false; // the tailored CV has a figure yours doesn't ("8765 users")

before(async () => {
  h = await launch();
  ai = await gatedAi({ replies: { cv: () => (invents ? CV_WITH_ERROR : TAILORED_CV) } });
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

// Each test starts with no application open or logged, nothing written and an AI that answers.
let open = [];
beforeEach(async () => {
  for (const key of Object.keys(ai.rules)) delete ai.rules[key];
  for (const page of open) await page.close().catch(() => {});
  open = [];
  await h.bg((ids) => globalThis.JTF.api.tabs.remove(ids).catch(() => {}), await studios());
  await h.bg(async () => {
    const { store, api } = globalThis.JTF;
    await store.clearHistory();
    await store.clearQuickApply();
    await api.storage.local.set({ letters: [], oldLetters: [] });
    await api.storage.session.clear();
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
const autopilot = async (page) => {
  await h.handler('jtf:autopilot', page);
  return runEnds(page);
};
/** The studio tabs now open: each writes for one application. */
const studios = () =>
  h.bg(async () => {
    const { api } = globalThis.JTF;
    // (Chromium shows no address of the extension's own tabs without the “tabs” permission.)
    const open = api.runtime.getContexts
      ? await api.runtime.getContexts({ contextTypes: ['TAB'] })
      : (await api.tabs.query({})).map((t) => ({ tabId: t.id, documentUrl: t.url }));
    return open.filter((c) => /studio\/studio\.html/.test(c.documentUrl)).map((c) => c.tabId);
  });
/** How many times the AI was asked for anything so far. */
const asked = () => ai.calls.length;
const letters = () => h.bg(() => globalThis.JTF.store.getLetters());
const log = () => h.bg(() => globalThis.JTF.store.getHistory());
const docsFor = async (page) => h.bg((id) => globalThis.JTFBackground.docsFor(id), await h.tabId(page));
/** The letters were written `days` ago, and the browser has been started again since. “Did you send it?”: “Carry on”. */
const later = (days) =>
  h.bg(async (ms) => {
    const { store, api } = globalThis.JTF;
    const at = Date.now() - ms;
    const { letters = [] } = await api.storage.local.get('letters');
    await api.storage.local.set({
      letters: letters.map((l) => ({ ...l, tabId: 9999, createdAt: at, attachedAt: at })),
    });
    const carried = { passed: ['filled'], asked: Date.now() };
    await store.updateHistory((list) => list.map((a) => ({ ...a, date: at, updatedAt: at, ...carried })));
    await api.storage.session.clear();
    await store.clearQuickApply();
  }, days * 86400000);
/** The page said this application went, two hours ago. */
const wasSent = () =>
  h.bg(async () => {
    const { store, tracker } = globalThis.JTF;
    await store.updateHistory((list) =>
      list.map((a) => tracker.advance(a, { kind: 'sent', at: Date.now() - 2 * 3600e3, messageId: `page:${a.id}` })),
    );
  });
const JOB = 'letters/apply-full.html?job=R-1234';
/** An application written for, `days` ago, whose tab was closed. */
async function writtenBefore(days, file = JOB) {
  const page = await application(file);
  assert.equal((await quickApply(page)).state, 'done');
  // (The entry names its letter before the fill that puts it in is logged: that one is waited for, or it would be today's.)
  const [{ attachedAt }] = await letters();
  await until(async () => (await log()).some((a) => a.letterId && a.updatedAt >= attachedAt));
  await page.close();
  // (Midnight between this and the form opened again would make “yesterday” the day before.)
  const left = new Date().setHours(24, 0, 0, 0) - Date.now();
  if (left < 20e3) await new Promise((resolve) => setTimeout(resolve, left + 100));
  await later(days);
}

test('a letter and tailored CV written yesterday go in again, with your details, and nothing is asked of the AI', async () => {
  await writtenBefore(1);
  const [was] = await letters();
  assert.ok(was, 'kept when the browser started: its application was never sent');
  const before = asked();

  const page = await application(JOB);
  const has = await docsFor(page);
  assert.deepEqual(has, { letterId: was.id, at: was.createdAt, has: { letter: true, cv: true } });
  const r = await quick(page);
  assert.equal(r.reused, true);
  const card = await says(page, /cover letter and tailored CV/);
  assert.match(card.message, /^Your cover letter and tailored CV from yesterday are in\. Review before submitting\./);
  assert.deepEqual(card.actions, ['Write new ones']);
  assert.deepEqual(await files(page, '#resume'), [TAILORED]);
  assert.deepEqual(await files(page, '#cover'), [LETTER]);
  assert.equal(await page.$eval('#cover-text', (el) => el.value), was.text);
  assert.equal(await page.$eval('#first', (el) => el.value), 'Ada');
  assert.equal(await page.$eval('#privacy', (el) => el.checked), true, 'as a Quick apply does');
  assert.equal(asked(), before);
  assert.equal((await studios()).length, 0);
  assert.equal((await letters()).length, 1);
  assert.equal((await log()).length, 1);

  // The popup says the same, with the same button; and the letter page has it.
  const view = await h.handler('jtf:desk', page);
  assert.match(view.text, /^Your cover letter and tailored CV from yesterday are in\./);
  assert.deepEqual(
    view.actions.map((a) => a.id),
    ['anew'],
  );
  assert.equal((await h.bg(() => globalThis.JTF.store.getQuickResults()))[0].letterId, was.id);

  // Pressed again: no second of anything.
  await quick(page);
  assert.equal(asked(), before);
  assert.equal((await h.bg(() => globalThis.JTF.store.getQuickResults())).length, 1);

  // "Write new ones": written afresh, and in where the old ones were.
  await press(page, 'Write new ones');
  await until(() => asked() > before);
  const done = await settled(page);
  assert.equal(done.state, 'done', done.message);
  const now = await letters();
  assert.notEqual(now[0].id, was.id);
  assert.deepEqual(await files(page, '#resume'), [TAILORED]);
  await until(async () => (await log())[0].letterId === now[0].id);
  assert.equal((await docsFor(page)).letterId, now[0].id);
});

test('the letter written and the CV not: days later only the CV is, and both are in', async () => {
  ai.rules.cv = { status: 503 };
  await writtenBefore(6);
  delete ai.rules.cv;
  const [was] = await letters();
  assert.ok(was && was.text && !was.cv);
  const page = await application(JOB);
  assert.deepEqual((await docsFor(page)).has, { letter: true, cv: false });
  const written = ai.seen('letter');
  const done = await quickApply(page);
  assert.equal(done.state, 'done', done.message);
  assert.equal(ai.seen('letter'), written, 'the letter was written already');
  assert.deepEqual(await files(page, '#resume'), [TAILORED]);
  assert.deepEqual(await files(page, '#cover'), [LETTER]);
  assert.equal(await page.$eval('#first', (el) => el.value), 'Ada');
  const now = await letters();
  assert.deepEqual([now.length, now[0].id, now[0].text, !!now[0].cv], [1, was.id, was.text, true]);
  const toasts = (await said(page)).map((t) => t.message).join('\n');
  assert.match(toasts, /Your cover letter from .+ (is in|is kept)/);
  assert.doesNotMatch(toasts, /failed|couldn’t/);
});

test('“Apply for me” puts in what was written before, and writes only what is missing', async () => {
  await writtenBefore(2);
  const before = ai.seen('letter') + ai.seen('cv');
  const page = await application(JOB);
  await autopilot(page);
  assert.deepEqual(await files(page, '#resume'), [TAILORED]);
  assert.deepEqual(await files(page, '#cover'), [LETTER]);
  assert.equal(ai.seen('letter') + ai.seen('cv'), before);
});

test('once the application was sent its letter goes with it, and another go at the job gets its own', async () => {
  await writtenBefore(1);
  const [was] = await letters();
  await wasSent();
  const page = await application(JOB);
  assert.equal(await docsFor(page), null);
  const before = ai.seen('letter');
  assert.equal((await quick(page)).ask.kind, 'sent');
  const r = await h.handler('jtf:quick-start', page, { before: 'before-anyway' });
  assert.ok(r.ok && !r.reused);
  await settled(page);
  assert.equal(ai.seen('letter') > before, true);
  await h.bg(() => globalThis.JTF.store.sweepQuickLetters());
  assert.ok(!(await letters()).some((l) => l.id === was.id), 'the copy of what was sent has it');
});

test('opened again the next day, “Did you send it?” is asked before anything goes in; “Carry on” uses what there is', async () => {
  await writtenBefore(1);
  await h.bg(() => globalThis.JTF.store.updateHistory((list) => list.map(({ passed: _, asked: _at, ...a }) => a)));
  const before = asked();
  const page = await application(JOB);
  const { ask } = await quick(page);
  assert.match(ask.text, /^You filled this in .+\. Did you send it\?$/);
  assert.deepEqual(
    ask.actions.map((a) => a.label),
    ['I sent it', 'Carry on'],
  );
  assert.deepEqual(await files(page, '#resume'), []);
  assert.equal((await h.handler('jtf:quick-start', page, { before: 'before-carry' })).reused, true);
  await says(page, /^Your cover letter and tailored CV from yesterday are in\./);
  assert.deepEqual([await files(page, '#resume'), asked()], [[TAILORED], before]);
});

test('another role at the same employer is written for, never given the letter of the first', async () => {
  await writtenBefore(1);
  const page = await application('letters/apply-full.html?job=R-5678');
  assert.equal(await docsFor(page), null);
});

test('a letter the fact checks doubted has the doubt beside it when it goes in again, until you change it', async () => {
  invents = true;
  try {
    await writtenBefore(1);
  } finally {
    invents = false;
  }
  const page = await application(JOB);
  await quick(page);
  const card = await says(page, /from yesterday are in/);
  assert.match(card.message, /Read the tailored CV before you send it\. .*8765/);
  await h.bg(async () => {
    const { store } = globalThis.JTF;
    const [l] = await store.getLetters();
    await store.saveLetter({ id: l.id, cv: { ...l.cv, size: l.cv.size + 1 } });
  });
  const view = await h.handler('jtf:desk', page);
  assert.match(view.text, /are in/);
  assert.doesNotMatch(view.text, /8765/);
});

test('your CV changed since the tailored one was made: it goes in, and the card says how to use the new one', async () => {
  await writtenBefore(1);
  await h.bg(async () => {
    const { store } = globalThis.JTF;
    const { profile } = await store.getActive();
    await store.setDoc(profile.id, 'resume', { ...(await store.getDoc(profile.id, 'resume')), updatedAt: Date.now() });
  });
  const page = await application(JOB);
  await quick(page);
  const card = await says(page, /from yesterday are in/);
  assert.match(card.message, /You’ve changed your CV since: “Write new ones” uses it\./);
});

test('on the job’s own page they are said to be ready for its form, and nothing is written', async () => {
  await writtenBefore(1);
  const before = asked();
  const page = await application('letters/posting.html?id=R-1234');
  assert.equal((await quick(page)).reused, true);
  const card = await says(page, /cover letter and tailored CV/);
  assert.match(
    card.message,
    /^Your cover letter and tailored CV from yesterday are ready, but this page has no form\./,
  );
  assert.deepEqual(card.actions, ['Write new ones']);
  assert.equal(asked(), before);
});

test('the panel says the CV in the form is the tailored one', async () => {
  await writtenBefore(1);
  const page = await application(JOB);
  await quick(page);
  await says(page, /from yesterday are in/);
  const sheet = await h.handler('jtf:sheet', page, { asked: true });
  const rows = Object.values(await panelGroups(sheet)).flat();
  const { whose } = await import('../../extension/panel/groups.js');
  const cv = rows.find(({ row }) => row.type === 'file.resume').row;
  assert.deepEqual([cv.files, whose(cv)], [[TAILORED], 'your CV, tailored for this job']);
});

test('the job found after the form was filled: its entry gets the employer, the role and the day it closes', async () => {
  await h.setSettings({ aiAnswers: true });
  const page = await application('letters/apply-closing.html?job=R-1234');
  await h.fill(page);
  const [entry] = await until(async () => (await log()).length && log());
  const whole = await until(
    async () => {
      const [a] = await log();
      return a.closes && a;
    },
    null,
    null,
    20000,
  );
  assert.deepEqual(
    [whole.id, whole.company, whole.role, whole.closes, /posting-closing/.test(whole.jobUrl)],
    [entry.id, 'Acme Capital', 'Operations Analyst', inDays(40), true],
  );
  assert.equal(whole.filled, entry.filled, 'no new fill');
});
