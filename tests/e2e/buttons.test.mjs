// End-to-end: the popup's three buttons, with a stand-in AI provider (mock-ai.mjs). "Fill this page" fills, has the AI
// answer what the rules leave, then checks the page and puts right what it still wants (a run of kind 'fill'); "Fill +
// letter & CV" is Quick apply with the same check (kind 'quick'); "Apply for me" does everything on every step: the
// letter and tailored CV, your details, the AI's answers, the step's own "Save and Continue", what the page says when
// it turns a step down, until the step that submits (kind 'auto'). Nothing is ever submitted, and what you typed is
// never written over. Chromium; the tests that type as a person or open the popup use Playwright's page APIs and are
// skipped in Firefox.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { PROFILE, isFirefox, launch, text, typeInto, until, value } from './harness.mjs';
import { mockAi } from './mock-ai.mjs';

const playwright = { skip: isFirefox && 'uses Playwright page APIs' };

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

/** A real CV, as a PDF the letter writer can read (more than 60 words, so there is enough to write from). */
async function cvPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  CV_LINES.forEach((line, i) => page.drawText(line, { x: 50, y: 790 - i * 18, size: 11, font }));
  return 'data:application/pdf;base64,' + Buffer.from(await doc.save()).toString('base64');
}

let h;
let ai;
// Every request that isn't a plain page load, from a page or the extension, other than to a stand-in AI (Chromium).
const posts = [];
const aiOrigins = new Set();

before(async () => {
  h = await launch();
  ai = await mockAi();
  // (Relatives at the employer are said: that is never the AI's to deny, and a run stops at it otherwise.)
  const profileId = await h.setProfile({ ...PROFILE, compliance: { relatives: 'No' } });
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
  aiOrigins.add(new URL(ai.url).origin);
  if (h.context)
    h.context.on('request', (req) => {
      const url = req.url();
      if (req.method() !== 'GET' && !aiOrigins.has(new URL(url).origin) && !/^(chrome-extension|data|blob):/.test(url))
        posts.push(`${req.method()} ${url}`);
    });
});

after(async () => {
  await h.close();
  await ai.close();
});

/* ------------------------------------------------------------------ helpers */

const state = async (page) => JSON.parse(await text(page, '#state'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** From now on, a form sent from the page, or a press of anything that says Submit, Apply or Send, is kept on it. */
const guard = (page) =>
  page.$eval('html', (root) => {
    const note = (what) => (root.dataset.sent = JSON.stringify([...JSON.parse(root.dataset.sent || '[]'), what]));
    document.addEventListener('submit', (e) => note(`submit ${e.target.id || 'a form'}`), true);
    document.addEventListener(
      'click',
      (e) => {
        const el = e.target.closest('button, input, a, [role="button"]');
        const label = el ? (el.getAttribute('aria-label') || el.value || el.textContent || '').trim() : '';
        if (/^(submit|apply|send)\b/i.test(label)) note(`press ${label}`);
      },
      true,
    );
  });

/** Nothing was sent: no form submitted or Submit pressed on the page, and no request but page loads (Chromium). */
async function nothingSent(page) {
  assert.deepEqual(await page.$eval('html', (el) => JSON.parse(el.dataset.sent || '[]')), [], 'nothing pressed');
  assert.deepEqual(posts.splice(0), [], 'no request but page loads left the browser');
}

/** Open a fixture with the submit guard on. */
async function open(file) {
  const page = await h.open(file);
  await guard(page);
  return page;
}

/** The latest run on the page's tab, as the popup reads it (null when there is none). */
const runOf = async (page) => h.bg((id) => globalThis.JTFBackground.runStatus(id), await h.tabId(page));

/** Wait for the run on the page's tab (of `kind`, when given) to end, and return it. */
async function runEnds(page, kind, timeout = 180000) {
  const id = await h.tabId(page);
  return until(
    h.bg,
    async ([tab, k]) => {
      const r = await globalThis.JTFBackground.runStatus(tab);
      return r && r.state !== 'running' && (!k || r.kind === k) ? r : null;
    },
    [id, kind],
    timeout,
  );
}

/** Wait for the run on the page's tab to say something that matches `re`, and return it. */
async function runSays(page, re, timeout = 60000) {
  const id = await h.tabId(page);
  return until(
    h.bg,
    async ([tab, source]) => {
      const r = await globalThis.JTFBackground.runStatus(tab);
      return r && new RegExp(source).test(r.message) ? r : null;
    },
    [id, re.source],
    timeout,
  );
}

/** Press Apply for me as the popup does: it answers at once, then runs on in the background. */
async function startPilot(page) {
  const started = await h.handler('jtf:autopilot', page);
  assert.deepEqual(started, { ok: true });
}

/** Press Apply for me and wait for its run to end. */
async function applyForMe(page, timeout) {
  await startPilot(page);
  return runEnds(page, 'auto', timeout);
}

/** Press Fill this page as the popup does: the fill's summary at once, the check in the background. */
const fillThisPage = (page) => h.handler('jtf:fill', page, { check: true });

/** Quick apply (started by a button) is no longer writing, and its working tabs are closed. */
async function quickIdle() {
  await until(
    h.bg,
    async () => {
      const s = await globalThis.JTF.store.getQuickStatus();
      return !s || s.state !== 'running';
    },
    null,
    120000,
  );
  await h.bg(async () => {
    const tabs = await globalThis.JTF.api.tabs.query({});
    for (const t of tabs) if (/studio\/studio\.html/.test(t.url)) await globalThis.JTF.api.tabs.remove(t.id);
  });
}

/** Forget the answers the AI wrote (they are used again on the same application), so the next are written afresh. */
const forgetAnswers = () => h.bg(() => globalThis.JTF.api.storage.local.set({ answers: [] }));

/** The name of the file in an upload box ('' when there is none). */
const fileName = (page, sel) => page.$eval(sel, (el) => (el.files[0] ? el.files[0].name : ''));

/** The questions the AI was asked since `from` calls, by their words. */
const askedSince = (from) =>
  ai.calls
    .slice(from)
    .filter((c) => c.kind === 'answers')
    .flatMap((c) => {
      const user = (c.json.messages || []).find((m) => m.role === 'user');
      try {
        return JSON.parse(String(user.content).split('QUESTIONS:\n')[1]);
      } catch {
        return [];
      }
    });

/** What a run says, for an assertion's message. */
const told = (run) => JSON.stringify({ state: run.state, message: run.message, left: run.left }, null, 1);

/** The rules fill contact details, dates, links, diversity and consent questions: the AI never sees those. */
function rulesOnly(asked) {
  const words = asked.map((q) => q.question).join(' | ');
  assert.doesNotMatch(words, /phone|start date|linkedin|e-?mail/i, 'contact details, dates and links are the rules’');
  assert.doesNotMatch(words, /gender|veteran|consent/i, 'diversity and consent questions are never the AI’s');
}

/* ------------------------------------------------------------ Apply for me */

// A step whose Save and Continue opens "You're about to submit your application. [Cancel] [Continue]": that Continue is
// the submit, whatever it says. Once a bug: a press that didn't move read the step again and took the dialog's
// Continue for its way on.
for (const [mode, why] of [
  ['1', 'a dialog over the step'],
  ['box', 'a dialog with a box to tick'],
]) {
  test(`Apply for me: ${why} that a press opens is never answered, and nothing is sent`, async () => {
    const page = await open(`workday-validate.html?start=4&confirm=${mode}`);
    try {
      const run = await applyForMe(page);
      const s = await state(page);
      assert.equal(run.state, 'stopped', told(run));
      assert.match(run.message, /^The page opened .*answer it yourself \(JobToFill never does\)/);
      assert.match(run.message, /about to submit your application/);
      assert.equal(s.submitted, false, 'the dialog’s Continue was never pressed');
      assert.equal(s.presses[4], 1, 'Save and Continue pressed once, never again under the dialog');
      if (mode === 'box')
        assert.equal(await page.$eval('#certify', (el) => el.checked), false, 'the dialog’s box is left alone');
      await nothingSent(page);
    } finally {
      await quickIdle();
      await page.close();
    }
  });
}

// As auto-advance: an answer the AI's own fact-check couldn't stand behind goes in and is said at the end, never a stop.
test('Apply for me: a written answer the fact-check doubts goes in, the run carries on, and the end says so', async () => {
  const doubting = await mockAi({ doubt: true });
  aiOrigins.add(new URL(doubting.url).origin);
  await forgetAnswers();
  const use = (url) =>
    h.bg((u) => globalThis.JTF.store.saveSettings({ ai: { provider: 'custom', baseUrl: u, model: 'mock' } }), url);
  await use(doubting.url);
  const page = await open('workday-validate.html?start=3');
  try {
    const run = await applyForMe(page);
    const s = await state(page);
    assert.equal(run.state, 'done', told(run));
    assert.equal(run.final, true, told(run));
    assert.ok(s.presses[3] >= 1, 'the step with the doubted answer was left');
    assert.match(run.message, /Check what the AI wrote for “[^”]+”: its fact check couldn’t confirm all of it\./);
    assert.ok(s.values.why, 'the doubted answer is in');
    assert.equal(s.submitted, false);
    await nothingSent(page);
  } finally {
    await use(ai.url);
    await quickIdle();
    await page.close();
    await doubting.close();
  }
});

// Undo during Fill this page's check: what it took back stays taken back.
test('Fill this page: Undo while the AI answers stops the check, and nothing comes back', async () => {
  const slow = await mockAi({ delay: 2500 });
  aiOrigins.add(new URL(slow.url).origin);
  await forgetAnswers();
  const use = (url) =>
    h.bg((u) => globalThis.JTF.store.saveSettings({ ai: { provider: 'custom', baseUrl: u, model: 'mock' } }), url);
  await use(slow.url);
  const page = await open('workday-validate.html?start=3');
  try {
    await fillThisPage(page);
    await h.handler('jtf:undo', page);
    const run = await runEnds(page, 'fill');
    assert.equal(run.state, 'stopped', told(run));
    assert.match(run.message, /^Undone/);
    await sleep(3500);
    const s = await state(page);
    assert.equal(s.values.auth || '', '', 'the rules’ answers stay taken back');
    assert.equal(s.values.why || '', '', 'nor does the AI’s answer go in afterwards');
  } finally {
    await use(ai.url);
    await page.close();
    await slow.close();
  }
});

test('a form drawn but kept out of sight while the page loads is waited for, and one never shown is said', async () => {
  // Brevan Howard's: only the upload is to be seen when Fill is pressed, and the rest shows once the run would be over.
  const page = await open('veiled.html?for=6000');
  await fillThisPage(page);
  const run = await runEnds(page, 'fill');
  const held = await page.evaluate(() => window.held);
  assert.equal(held.givenName, 'Ada', told(run));
  assert.equal(held.familyName, 'Lovelace');
  assert.ok(held.email && held.phone && held.addressLine1 && held.city && held.postalCode, JSON.stringify(held));
  assert.deepEqual([run.state, run.left], ['done', []], told(run));
  await page.close();
  const never = await open('veiled.html?for=never');
  await fillThisPage(never);
  const stopped = await runEnds(never, 'fill');
  assert.equal(stopped.state, 'stopped');
  assert.match(stopped.message, /^The page hasn’t shown the rest of its form yet, so it isn’t filled in\./);
  assert.deepEqual(await never.evaluate(() => window.held), {});
  assert.equal(await never.evaluate(() => window.sent || 0), 0);
  await never.close();
});

test('Fill this page: Paylocity’s phone error is on its row alone, and the county is no street address', async () => {
  const before = await h.profile();
  const from = ai.calls.length;
  await h.setProfile({
    contact: { ...before.contact, phone: '7700 900123', phoneCountryCode: '+44' },
    address: {
      ...before.address,
      line1: '12 Gower Street',
      line2: '',
      city: 'London',
      state: 'Greater London',
      postalCode: 'WC1E 6BT',
      country: 'United Kingdom',
    },
    job: { ...before.job, referralSource: 'Trackr' },
  });
  const page = await open('paylocity.html');
  try {
    await fillThisPage(page);
    const run = await runEnds(page, 'fill');
    const s = await state(page);
    const held = (id) => page.$eval(`[id="${id}"]`, (el) => el.value);
    assert.equal(await held('public-site-address-line-1'), '12 Gower Street');
    assert.equal(await held('public-site-address-city'), 'London');
    assert.equal(await held('public-site-address-admin-area'), 'Greater London', 'it once said “12 Gower Street”');
    assert.equal(await held('public-site-address-postal-code'), 'WC1E 6BT');
    // "Invalid phone number format", in a row marked form-error: written the next way, and said once at most.
    assert.equal(await held('info.cellPhone'), '+447700900123');
    assert.deepEqual(s.phones, ['+44 7700 900123', '+447700900123']);
    assert.equal(await page.$eval('#cell', (el) => el.className), 'form-group');
    assert.deepEqual([run.state, run.left], ['done', []], told(run));
    // Nobody referred you when you heard of it from a job site: never the AI's to answer.
    assert.equal(await held('referredBy'), '');
    assert.ok(!askedSince(from).some((q) => /Referred by/.test(q.question)));
    // The dialog over the page closes once the CV is in.
    assert.equal(s.resume, 'ada_cv.pdf');
    assert.equal(await page.$('#force'), null);
    await nothingSent(page);
  } finally {
    await h.setProfile({ contact: before.contact, address: before.address, job: before.job });
    await page.close();
  }
});

test('Apply for me: every step of a Workday application that checks each one, up to Review, never Submit', async () => {
  const from = ai.calls.length;
  const page = await open('workday-validate.html?t=a');
  const run = await applyForMe(page);
  const s = await state(page);
  assert.equal(run.kind, 'auto');
  assert.equal(run.state, 'done', told(run));
  assert.equal(run.final, true);
  assert.match(run.message, /^Ready to submit \(step 5 of 5\)/);
  assert.match(run.message, /press Submit yourself/);
  assert.deepEqual([run.step, run.total, run.steps], [5, 5, 4]);
  assert.deepEqual(run.left, []);
  assert.ok(run.fixed >= 2, `fixed ${run.fixed}`);
  assert.ok(run.ai >= 1, `ai ${run.ai}`);

  // On Review, and never sent.
  assert.equal(s.step, 5);
  assert.equal(s.submitted, false);
  assert.equal(s.presses[5], undefined, 'Submit never pressed');
  // My Information was turned down once (the phone's spaces, the start date nobody marked required), then put right
  // by the rules; every other step went through at the first press.
  assert.deepEqual(s.refused, { 1: 1 });
  assert.deepEqual(s.presses, { 1: 2, 2: 1, 3: 1, 4: 1 });
  assert.equal(s.values.phone, '4155550100');
  assert.equal(s.values.start, '11/2026');
  assert.equal(s.values.linkedin, 'https://www.linkedin.com/in/ada');
  assert.equal(s.values.first, 'Ada');
  assert.equal(s.experience, 2, 'an entry for each job');
  assert.equal(s.education, 1);
  // The AI wrote the essay, long enough the first time; the profile answered the rest.
  assert.ok(s.values.why.length >= 150, `${s.values.why.length} characters`);
  assert.equal(s.values.auth, 'Yes');
  assert.equal(s.values.spons, 'No');
  assert.equal(s.values.relative, 'No');
  assert.equal(s.values.gender, 'Female');
  assert.equal(s.values.consent, true, 'the data consent ticked');
  const asked = askedSince(from);
  assert.ok(
    asked.some((q) => /Why do you want to join/.test(q.question)),
    JSON.stringify(asked.map((q) => q.question)),
  );
  rulesOnly(asked);
  // The tailored CV went into My Experience's Resume/CV, not the usual one.
  assert.notEqual(s.values.resume, 'ada_cv.pdf');
  assert.match(s.values.resume, /^ada_lovelace_cv[\w]*\.pdf$/);
  await nothingSent(page);
  await quickIdle();
  await page.close();
});

test('Apply for me: a question drawn only once it is scrolled into view is answered too', async () => {
  const page = await open('workday-validate.html?lazy=1');
  const run = await applyForMe(page);
  const s = await state(page);
  assert.equal(run.state, 'done', told(run));
  assert.equal(run.final, true);
  assert.equal(s.step, 5);
  assert.equal(s.submitted, false);
  // The sweep scrolled Application Questions' last question into view before the fill: it went through at once.
  assert.equal(s.values.relative, 'No');
  assert.equal(s.refused[3], undefined, 'Application Questions went through at the first press');
  await nothingSent(page);
  await quickIdle();
  await page.close();
});

test('Apply for me: the step with the CV upload waits for the tailored CV, then gets it, not your usual one', async () => {
  let release;
  ai.gate.letter = new Promise((resolve) => (release = resolve));
  const page = await open('workday-validate.html?t=c');
  try {
    await startPilot(page);
    // My Information goes through while the letter is written; My Experience, with the Resume/CV, waits.
    const waiting = await runSays(page, /waiting for your cover letter and tailored CV/);
    assert.equal(waiting.state, 'running');
    assert.equal(waiting.stage, 'letters');
    await sleep(2500);
    let s = await state(page);
    assert.equal(s.step, 2);
    assert.equal(s.presses[2], undefined, 'Save and Continue not pressed while the CV is coming');
    assert.equal(await fileName(page, '#resume'), '', 'the usual CV doesn’t take its place meanwhile');
    assert.equal((await runOf(page)).state, 'running');

    release();
    const run = await runEnds(page, 'auto');
    s = await state(page);
    assert.equal(run.state, 'done', told(run));
    assert.equal(run.final, true);
    assert.equal(s.submitted, false);
    assert.notEqual(s.values.resume, 'ada_cv.pdf');
    assert.match(s.values.resume, /^ada_lovelace_cv[\w]*\.pdf$/);
    assert.doesNotMatch(run.message, /usual CV|No cover letter/);
    // The letter and CV it wrote are kept for "Last quick apply".
    const record = await h.bg(() => globalThis.JTF.store.getQuickApply());
    assert.match(record.cv.pdf, /^data:application\/pdf;base64,/);
    assert.match(record.letter.text, /^Dear /);
    await nothingSent(page);
  } finally {
    ai.gate.letter = null;
    if (release) release();
    await quickIdle();
    await page.close();
  }
});

// What the owner saw on Workable: “Your usual CV went in: the cover letter and tailored CV weren’t ready (The letter
// still needs a fact check…)”, the Cover letter box left empty. Whatever the checks still doubt, both go in and are said.
test('Apply for me: a letter its fact check doubts and a CV its checks fault still go in, ready to submit', async () => {
  const doubting = await mockAi({ letterDoubt: true, cvError: true });
  aiOrigins.add(new URL(doubting.url).origin);
  const use = (url) =>
    h.bg((u) => globalThis.JTF.store.saveSettings({ ai: { provider: 'custom', baseUrl: u, model: 'mock' } }), url);
  await use(doubting.url);
  // (The letter written for this job before is its application's until it is sent.)
  await h.bg(() => globalThis.JTF.store.clearHistory().then(() => globalThis.JTF.store.clearQuickApply()));
  const page = await open('letters/apply-workable.html?job=R-1234');
  try {
    const run = await applyForMe(page);
    assert.equal(run.state, 'done', told(run));
    assert.equal(run.final, true, told(run));
    assert.match(run.message, /^Ready to submit/);
    assert.doesNotMatch(run.message, /usual CV|weren’t ready|No cover letter/);
    // The doubts are said, as something to read.
    assert.match(run.message, /Check the letter’s “I built a reconciliation tool in Python”/);
    assert.match(run.message, /Read the tailored CV before you send it\. .*8765/);
    // The plain Cover letter box has the letter, the Resume upload the tailored CV.
    assert.match(await value(page, '#cover_letter'), /^Dear Acme Capital Recruitment Team,/);
    assert.match(await value(page, '#cover_letter'), /I built a reconciliation tool in Python/);
    assert.match(await fileName(page, '#resume'), /^ada_lovelace_cv_acme_capital\.pdf$/);
    assert.equal(await value(page, '#summary'), 'Engineer and mathematician.');
    assert.equal(await value(page, '#firstname'), 'Ada');
    const record = await h.bg(() => globalThis.JTF.store.getQuickApply());
    assert.match(record.cv.pdf, /^data:application\/pdf;base64,/);
    assert.match(record.note, /reconciliation tool in Python.*8765/);
    assert.equal(await page.$eval('html', (el) => el.dataset.submitted || ''), '', 'never submitted');
    await nothingSent(page);
  } finally {
    await use(ai.url);
    await quickIdle();
    await page.close();
    await doubting.close();
  }
});

// The page's message, read as the box's help too, repeats "at least 150 characters": answers.limits() takes the second
// for a ceiling ("at most 150 characters, at least 150 characters"), so the answer written again is cut short again.
// Once a bug: limits() reads a floor said twice as a ceiling too (answers.js FLOOR replaces only the first).

test('Apply for me: a step its essay doesn’t pass is pressed again once the AI has written it as the page asks', async () => {
  const terse = await mockAi({ terse: true });
  aiOrigins.add(new URL(terse.url).origin);
  // The essay the AI wrote on this site before would be used again: this one is written afresh.
  await forgetAnswers();
  await h.bg(
    (url) => globalThis.JTF.store.saveSettings({ ai: { provider: 'custom', baseUrl: url, model: 'mock' } }),
    terse.url,
  );
  const page = await open('workday-validate.html?start=3');
  try {
    const run = await applyForMe(page);
    const s = await state(page);
    assert.equal(run.state, 'done', told(run));
    assert.equal(run.final, true);
    assert.equal(s.step, 5);
    assert.equal(s.submitted, false);
    // The first answer was one sentence: the page turned the step down ("Enter at least 150 characters"), the AI was
    // told what it said and what it refused, and its second answer went in in place of the first.
    assert.equal(s.refused[3], 1);
    assert.ok(s.values.why.length >= 150, `${s.values.why.length} characters`);
    const fixes = terse.asked().filter((q) => q.pageError);
    assert.ok(fixes.length >= 1, JSON.stringify(terse.asked()));
    assert.match(fixes[0].question, /Why do you want to join/);
    assert.match(fixes[0].pageError, /at least 150 characters/);
    assert.ok(fixes[0].rejected && fixes[0].rejected.length < 150, 'told the answer it refused');
    assert.notEqual(s.values.why, fixes[0].rejected);
    rulesOnly(terse.asked());
    await nothingSent(page);
  } finally {
    await h.bg(
      (url) => globalThis.JTF.store.saveSettings({ ai: { provider: 'custom', baseUrl: url, model: 'mock' } }),
      ai.url,
    );
    await terse.close();
    await forgetAnswers();
    await quickIdle();
    await page.close();
  }
});

test('Apply for me: a Workday application that says nothing of its job stops at the CV, then reaches Review with yours', async () => {
  const page = await open('workday-steps.html?values=1');
  const stop = await applyForMe(page);
  assert.equal(stop.state, 'stopped', told(stop));
  assert.match(
    stop.message,
    /^Stopped at the CV .*couldn’t find this job’s description.*not filled with your usual CV/,
  );
  assert.equal((await state(page)).step, 2);
  // “Attach my usual CV”: said once, and the application is carried on with, its essay the AI's.
  assert.deepEqual(await h.handler('jtf:card', page, { press: 'usual' }), { ok: true });
  const run = await runEnds(page, 'auto');
  const s = await state(page);
  assert.equal(run.state, 'done', told(run));
  assert.equal(run.final, true);
  assert.deepEqual([run.step, run.total], [4, 4]);
  assert.equal(s.step, 4);
  assert.equal(s.submitted, false);
  assert.ok(s.values.values.length > 80, s.values.values);
  assert.equal(s.experience, 2);
  await nothingSent(page);
  await quickIdle();
  await page.close();
});

test('Apply for me: a value you typed that the page turns down is never written over', playwright, async () => {
  // Typed before JobToFill ever looked at the page, and typed over what a Fill put there.
  const before = await open('workday-validate.html?t=e1');
  await before.fill('#phone', '415-555-0199');
  const over = await open('workday-validate.html?t=e2');
  await h.fill(over);
  assert.equal(await value(over, '#phone'), '+1 415 555 0100');
  await over.fill('#phone', '415-555-0199');
  for (const page of [before, over]) {
    const run = await applyForMe(page);
    const s = await state(page);
    assert.equal(run.state, 'stopped', told(run));
    assert.equal(await value(page, '#phone'), '415-555-0199', 'what you typed is still there');
    assert.equal(s.step, 1);
    assert.equal(s.submitted, false);
    const phone = run.left.find((x) => /Phone Number/.test(x.question));
    assert.ok(phone, told(run));
    assert.match(phone.why, /you typed this yourself/);
    assert.match(run.message, /Phone Number/);
    // The start date wasn't yours: that one was put right.
    assert.equal(s.values.start, '11/2026');
    await nothingSent(page);
    await quickIdle();
    await page.close();
  }
});

test('Stop: Apply for me ends where it is, and nothing is pressed afterwards', async () => {
  let release;
  ai.gate.letter = new Promise((resolve) => (release = resolve));
  const page = await open('workday-validate.html?t=f');
  try {
    await startPilot(page);
    await runSays(page, /waiting for your cover letter and tailored CV/);
    const stopped = await h.handler('jtf:run-stop', page);
    assert.deepEqual(stopped, { stopped: true });
    const run = await runEnds(page, 'auto', 20000);
    assert.equal(run.state, 'stopped', told(run));
    assert.match(run.message, /^Stopped/);
    const at = await state(page);
    assert.equal(at.step, 2);
    // The letter it was waiting for arrives afterwards: still nothing is pressed.
    release();
    await quickIdle();
    await sleep(3000);
    const s = await state(page);
    assert.deepEqual(s.presses, at.presses);
    assert.equal(s.step, 2);
    assert.equal(s.submitted, false);
    assert.deepEqual(await h.handler('jtf:run-stop', page), { stopped: false }, 'nothing left running');
    await nothingSent(page);
  } finally {
    ai.gate.letter = null;
    if (release) release();
    await quickIdle();
    await page.close();
  }
});

// When Apply for me stops while its letter is still being written, the letter's own fill still runs once it is ready
// (quickFill: the run's entry in `pilots` is gone), and with auto-advance on, that fill presses the step's Next.
// Once a bug: after Stop, Quick apply’s late fill runs as if alone, and auto-advance presses Next.

test('Stop with “Move through multi-step applications for me” on: the letter arriving later presses nothing', async () => {
  await h.setSettings({ autoAdvance: true });
  let release;
  ai.gate.letter = new Promise((resolve) => (release = resolve));
  const page = await open('workday-validate.html?t=f2');
  try {
    await startPilot(page);
    await runSays(page, /waiting for your cover letter and tailored CV/);
    await h.handler('jtf:run-stop', page);
    const run = await runEnds(page, 'auto', 20000);
    const at = await state(page);
    release();
    await quickIdle();
    await sleep(6000);
    const s = await state(page);
    assert.deepEqual(s.presses, at.presses, 'nothing pressed after Stop');
    assert.equal(s.step, at.step);
    assert.equal(s.submitted, false);
    assert.doesNotMatch(run.message, /took too long/, 'it was stopped, not slow');
  } finally {
    await h.setSettings({ autoAdvance: false });
    ai.gate.letter = null;
    if (release) release();
    await quickIdle();
    await page.close();
  }
});

test(
  'Apply for me: what you type while the AI rewrites an answer the page turned down is what stays',
  playwright,
  async () => {
    const slow = await mockAi({ terse: true, delay: 2500 });
    aiOrigins.add(new URL(slow.url).origin);
    await forgetAnswers();
    await h.bg(
      (url) => globalThis.JTF.store.saveSettings({ ai: { provider: 'custom', baseUrl: url, model: 'mock' } }),
      slow.url,
    );
    const mine =
      'I want to join Ada & Co because reconciling trades and chasing breaks is the work I did at Analytical Engines, ' +
      'and I would like to do it on a trading desk in London.';
    const page = await open('workday-validate.html?start=3&t=race');
    try {
      await startPilot(page);
      // The page turned the one-sentence essay down; while the AI writes it again, the person types their own.
      await until(async () => slow.asked().some((q) => q.pageError), null, null, 90000);
      await page.fill('#why', mine);
      const run = await runEnds(page, 'auto');
      const s = await state(page);
      assert.equal(s.values.why, mine, told(run));
      assert.equal(s.submitted, false);
      assert.equal(run.state, 'done', told(run));
      assert.equal(s.step, 5);
      await nothingSent(page);
    } finally {
      await h.bg(
        (url) => globalThis.JTF.store.saveSettings({ ai: { provider: 'custom', baseUrl: url, model: 'mock' } }),
        ai.url,
      );
      await slow.close();
      await forgetAnswers();
      await quickIdle();
      await page.close();
    }
  },
);

test('Apply for me on one-page forms: filled, and left for you to submit, never with the usual CV unsaid', async () => {
  // (The first three say nothing of their job but its title: their CV is yours to choose.)
  for (const file of ['greenhouse.html', 'lever.html', 'ashby.html', 'letters/apply.html?job=R-1234']) {
    const described = /apply/.test(file);
    const from = ai.calls.length;
    const page = await open(file);
    const run = await applyForMe(page);
    assert.equal(run.kind, 'auto');
    assert.ok(['done', 'stopped'].includes(run.state), `${file}: ${told(run)}`);
    if (run.state === 'done') {
      assert.match(run.message, /submit it yourself|press Submit yourself/, file);
      assert.deepEqual(run.left, [], file);
    } else {
      assert.ok(run.left.length, `${file}: a stop says what is left`);
      assert.ok(run.message.includes(run.left[0].question), `${file}: ${told(run)}`);
    }
    if (run.final) assert.match(run.message, /^Ready to submit/, file);
    assert.equal(run.steps, 0, `${file}: one page, nothing pressed`);
    assert.ok(run.filled > 3, `${file}: filled ${run.filled}`);
    // Each upload with a file has the tailored CV or the letter: never the usual CV in the tailored one's place.
    const files = await page.$$eval('input[type="file"]', (els) => els.map((el) => (el.files[0] || {}).name || ''));
    assert.equal(
      files.some((n) => /^ada_lovelace_cv/.test(n)),
      described,
      `${file}: ${files}`,
    );
    assert.equal(run.state, described ? 'done' : 'stopped', `${file}: ${told(run)}`);
    assert.ok(!files.includes('ada_cv.pdf'), `${file}: ${files}`);
    rulesOnly(askedSince(from));
    await nothingSent(page);
    await quickIdle();
    await page.close();
  }
  // Greenhouse's form is taken for the last step: with the CV chosen, ready to submit.
  const page = await open('greenhouse.html?again=1');
  await applyForMe(page);
  await h.handler('jtf:card', page, { press: 'usual' });
  const run = await runEnds(page, 'auto');
  assert.equal(run.final, true, told(run));
  assert.equal(await page.$eval('#resume', (el) => el.files[0].name), 'ada_cv.pdf');
  await quickIdle();
  await page.close();
});

test('Apply for me without an AI key: the profile’s answers, the rules’ fixes, and a stop at the essay', async () => {
  const calls = ai.calls.length;
  await h.bg(() => globalThis.JTF.store.setAiKey(''));
  const page = await open('workday-validate.html?t=j');
  try {
    const run = await applyForMe(page);
    const s = await state(page);
    assert.equal(run.state, 'stopped', told(run));
    assert.match(run.message, /No AI is set up \(Settings › Cover letters & AI\)/);
    assert.equal(run.ai, 0);
    assert.equal(ai.calls.length, calls, 'no request to any AI');
    // My Information turned down once and put right by the rules alone; My Experience with your usual CV.
    assert.deepEqual(s.refused, { 1: 1 });
    assert.equal(s.values.phone, '4155550100');
    assert.equal(s.values.start, '11/2026');
    assert.equal(s.values.resume, 'ada_cv.pdf');
    // Application Questions' essay is yours: not pressed with it empty.
    assert.equal(s.step, 3);
    assert.equal(s.presses[3], undefined);
    assert.equal(s.submitted, false);
    assert.ok(
      run.left.some((x) => /Why do you want to join/.test(x.question)),
      told(run),
    );
    assert.match(run.message, /Why do you want to join/);
    await nothingSent(page);
  } finally {
    await h.bg(() => globalThis.JTF.store.setAiKey('test-key'));
    await quickIdle();
    await page.close();
  }
});

test('Apply for me without an AI key: what is left says no AI is set up, not that the AI couldn’t answer', async () => {
  await h.bg(() => globalThis.JTF.store.setAiKey(''));
  const page = await open('workday-validate.html?start=3&t=j2');
  try {
    const run = await applyForMe(page);
    assert.equal(run.state, 'stopped', told(run));
    const essay = run.left.find((x) => /Why do you want to join/.test(x.question));
    assert.ok(essay, told(run));
    assert.doesNotMatch(essay.why, /the AI couldn’t answer/);
    assert.match(essay.why, /no AI|AI is set up|yours/i);
  } finally {
    await h.bg(() => globalThis.JTF.store.setAiKey('test-key'));
    await quickIdle();
    await page.close();
  }
});

test('Apply for me on a sign-in page stops and says so, with nothing pressed', async () => {
  // With the account flow on (the default) and no saved login, and with it off.
  for (const accountFlow of [true, false]) {
    await h.setSettings({ accountFlow });
    const page = await open(`login.html?flow=${accountFlow}`);
    try {
      const run = await applyForMe(page);
      assert.equal(run.state, 'stopped', told(run));
      assert.match(run.message, accountFlow ? /sign in yourself/ : /^This is a sign-in page: sign in/);
      assert.equal(await value(page, '#pw'), '');
      assert.equal(run.steps, 0);
      await nothingSent(page);
    } finally {
      await h.setSettings({ accountFlow: true });
      await quickIdle();
      await page.close();
    }
  }
});

/* ------------------------------------------------- no application on the page */

/** What each of the page's boxes holds, and how often its own forms were sent. */
const untouched = (page) =>
  page.$eval('body', (body) => ({
    boxes: [...body.querySelectorAll('input, select')].map((el) => (el.type === 'checkbox' ? el.checked : el.value)),
    sent: body.querySelector('#sent').textContent,
  }));

const START = {
  'Fill this page': async (page) => (await fillThisPage(page)).says,
  // (A closed job is a question first: "Write it anyway".)
  'Fill + letter & CV': async (page) => {
    const r = await h.handler('jtf:quick-start', page);
    return r.ask ? r.ask.text : r.error;
  },
  'Apply for me': async (page) => (await applyForMe(page)).message,
};

for (const [button, press] of Object.entries(START)) {
  const short = button.replace(' this page', '');
  test(`${button} on a list of jobs: says what to do, writes nothing, and leaves its search and filters alone`, async () => {
    // PKF's and Jane Street's lists: a letter and CV were written, the AI answered the filters, and the run ended
    // "Everything the page asks for is in."
    const from = ai.calls.length;
    const written = () => h.bg(async () => ((await globalThis.JTF.store.getQuickApply()) || {}).createdAt || null);
    const last = await written();
    const page = await open('jobs?department=');
    const before = await untouched(page);
    const said = await press(page);
    assert.equal(said, `This is a list of jobs. Open the job, press Apply, then press ${short} here.`);
    await sleep(400);
    assert.deepEqual(await untouched(page), before);
    assert.equal(ai.calls.length, from, 'nothing asked');
    assert.equal(await written(), last, 'nothing written');
    const run = await runOf(page);
    assert.ok(!run || run.state === 'stopped', told(run || {}));
    await page.close();
  });
}

test('A job its own page says is closed: every button says so in the page’s words, and nothing is written or filled', async () => {
  // Dare's page: Quick apply wrote a letter and a CV for it, and Fill said to press an Apply that wasn't there.
  const closed = 'This job is closed: the page says “This position is no longer active”.';
  const from = ai.calls.length;
  for (const button of Object.keys(START)) {
    const page = await open('vacancies/8360237-graduate-trading-analyst');
    // (Fill fills a sign-up for the firm's news, as any form that isn't an application.)
    if (button === 'Fill this page') await page.evaluate(() => document.querySelector('#connect').remove());
    const boxes = () => page.$$eval('input', (els) => els.map((el) => el.value));
    const before = await boxes();
    assert.equal(await START[button](page), closed, button);
    assert.deepEqual(await boxes(), before, button);
    await nothingSent(page);
    await page.close();
  }
  assert.equal(ai.calls.length, from, 'nothing asked, nothing written');
  // Its job is read all the same: what it says of the job isn't taken for a frame that went away.
  const page = await open('vacancies/8360237-graduate-trading-analyst');
  const [context] = await h.bg(
    async (id) => {
      await globalThis.JTFBackground.pageSays(id); // (it puts the reader of jobs there)
      return globalThis.JTFBackground.callFrames(id, 'jobContext', [], [0], { allFrames: true });
    },
    await h.tabId(page),
  );
  assert.deepEqual([context.gone, context.posting && context.posting.title], [true, 'Graduate Trading Analyst']);
  await page.close();
  // Phenom's hidden "has been filled", and what may happen once it has closed, are in the pages of open jobs.
  for (const as of ['hidden', 'maybe']) {
    const open1 = await open(`vacancies/8360237-graduate-trading-analyst?as=${as}`);
    assert.match(await START['Fill this page'](open1), /^This page describes the job: .* Press Apply/, as);
    await open1.close();
  }
  // Over its own application, whatever is said there: it is filled.
  const form = await open('vacancies/8360237-graduate-trading-analyst?as=form');
  const filled = await fillThisPage(form);
  assert.equal(filled.nowhere, undefined);
  assert.equal(await value(form, '[name=first_name]'), 'Ada');
  if (filled.checking) await runEnds(form, 'fill');
  await form.close();
});

test('A job’s own page with a sign-up for alerts: Fill and Apply for me say to press Apply, and fill nothing', async () => {
  for (const button of ['Fill this page', 'Apply for me']) {
    const page = await open('jobs/8832270-technology-internship-2027');
    const before = await untouched(page);
    assert.match(
      await START[button](page),
      /This page describes the job: its application form isn’t on it. Press Apply/,
    );
    assert.deepEqual(await untouched(page), before, button);
    await nothingSent(page);
    await page.close();
  }
});

test('Fill + letter & CV on a job’s own page writes for the job, and leaves its sign-up for alerts alone', async () => {
  const page = await open('jobs/8832270-technology-internship-2027');
  const before = await untouched(page);
  const from = ai.calls.length;
  assert.equal((await h.handler('jtf:quick-start', page)).ok, true);
  await quickIdle();
  const { state: ended, message } = await h.bg(() => globalThis.JTF.store.getQuickStatus());
  assert.equal(ended, 'done', message);
  assert.ok(ai.calls.length > from, 'written');
  assert.deepEqual(await untouched(page), before);
  await nothingSent(page);
  await page.close();
});

/** What each box of a contact form holds, in the page or in its frame. */
const inContact = async (page) => {
  const frame = page.frames().find((f) => /contact-frame/.test(f.url())) || page.mainFrame();
  return frame.$$eval('form input, form textarea, form select', (els) =>
    Object.fromEntries(els.filter((e) => e.value && !/^(checkbox|submit)$/.test(e.type)).map((e) => [e.id, e.value])),
  );
};

test('A firm’s contact form is no application: no letter, nothing filled for one, and where the application is', async () => {
  // Cripps, Leathes Prior and Broadfield: their contact forms got "Company: UCL Economics & Finance Society" and "Job
  // title: Treasurer", a letter and a CV were written, and it was called done.
  const writes = 'The form on this page is for writing to the employer, not for applying.';
  for (const [form, link] of [
    ['full', { text: 'Apply now', url: h.url('apply-elsewhere.html?job=1164') }],
    ['frame', { text: 'Apply now', url: h.url('apply-elsewhere.html?job=1164') }],
    ['team', { text: 'Apply Here' }],
  ]) {
    const from = ai.calls.length;
    const page = await open(`contact-page.html?form=${form}`);
    if (form === 'frame') await page.waitForSelector('iframe');
    const quick = await h.handler('jtf:quick-start', page);
    assert.equal(
      quick.error,
      `${writes} Press the page’s own “${link.text}”, then press Fill + letter & CV there.`,
      form,
    );
    assert.deepEqual([quick.nowhere, quick.apply], ['contact', link]);
    const run = await applyForMe(page);
    assert.equal(run.state, 'stopped', told(run));
    assert.equal(run.message, `${writes} Press the page’s own “${link.text}”, then press Apply for me there.`);
    assert.deepEqual(run.apply, link);
    assert.deepEqual(await inContact(page), {}, form);
    assert.equal(ai.calls.length, from, 'nothing asked, nothing written');
    await page.close();
  }
});

test('popup: a contact form’s page has a button that opens the application it links to', playwright, async () => {
  const page = await open('contact-page.html?form=full&popup=1');
  const popup = await h.context.newPage();
  const ways = async () =>
    popup.$$eval('button', (els) => els.map((b) => b.textContent).filter((t) => /^Open “/.test(t)));
  try {
    await applyForMe(page);
    await popup.goto(h.extUrl(`popup/popup.html?tab=${await h.tabId(page)}`));
    await popup.waitForSelector('#run .pill');
    assert.deepEqual(await ways(), ['Open “Apply now”']);
    // (No application here: the two job buttons wait behind “Job tools”.)
    await popup.click('#job-tools-toggle');
    await popup.click('#quick-apply');
    await until(
      async () => /writing to the employer/.test(await popup.textContent('#quick-status')),
      null,
      null,
      20000,
    );
    assert.equal(await popup.isVisible('#quick-actions button'), true);
    const [opened] = await Promise.all([h.context.waitForEvent('page'), popup.click('#quick-actions button')]);
    await opened.waitForURL(/apply-elsewhere/);
    assert.equal(opened.url(), h.url('apply-elsewhere.html?job=1164'));
    assert.deepEqual(await inContact(page), {}, 'and the page itself is as it was');
    await opened.close();
  } finally {
    if (!popup.isClosed()) await popup.close();
    await page.close();
  }
});

test('Fill this page on a contact form fills it as any form, and says that it isn’t the application', async () => {
  const from = ai.calls.length;
  const page = await open('contact-page.html?form=team');
  const summary = await fillThisPage(page);
  assert.deepEqual(await inContact(page), { n: 'Ada Lovelace', e: 'ada@example.com', p: '+1 415 555 0100' });
  assert.match(summary.notes[0], /^This is a form for writing to the employer, not the application: .*“Apply Here”\.$/);
  assert.equal(summary.jobContext, false, 'and no application is logged');
  assert.equal(ai.calls.length, from);
  // The same boxes and a CV (Roxel): an application, filled as one.
  const roxel = await open('contact-page.html?form=cv');
  const filled = await fillThisPage(roxel);
  assert.equal(filled.apply, undefined);
  assert.equal((await inContact(roxel)).n, 'Ada Lovelace');
  assert.ok(await roxel.$eval('#cv', (el) => el.files.length));
  await runEnds(roxel, 'fill');
  await roxel.close();
  // A small firm's posting whose one form is a message, and no "Apply" anywhere: how it takes applications.
  const small = await open('contact-page.html?form=team&of=small');
  await small.evaluate(() => {
    document.getElementById('days').remove();
    const posting = { '@context': 'https://schema.org', '@type': 'JobPosting', title: 'Trainee Solicitor' };
    const ld = Object.assign(document.createElement('script'), { type: 'application/ld+json' });
    ld.textContent = JSON.stringify({
      ...posting,
      description: 'Trainees sit in four seats over two years. '.repeat(12),
    });
    document.head.append(ld);
  });
  const where = (p) =>
    h.tabId(p).then((id) => h.bg(([t, profile]) => globalThis.JTFBackground.nowhereIn(t, { profile }), [id, PROFILE]));
  assert.equal(await where(small), '');
  assert.equal(await where(page), 'contact');
  await small.close();
  // The same boxes where the page says how to apply, in words of its own, or its button does: nothing else to press.
  const says = (html) => (p) =>
    p.evaluate((h) => {
      document.getElementById('days').remove();
      document.querySelector('main > p').outerHTML = h;
    }, html);
  const button = (p) =>
    p.evaluate(() => {
      document.getElementById('days').remove();
      document.querySelector('form button').outerHTML = '<input type="submit" value="Apply now">';
    });
  for (const [is, how] of [
    ['', says('<p>Please complete the following form to apply for the internship.</p>')],
    ['', says('<p>To apply, send us your details and a few words about yourself.</p>')],
    ['', says('<p>Ten weeks in London. <a href="#contact">Apply now</a></p>')],
    ['', button],
    // (An "Apply now" that opens elsewhere, by a script of the page's: the form is still for writing.)
    ['contact', says('<p>Our window is open. <button type="button">Apply now</button></p>')],
    ['contact', says('<p>We take on six trainees a year.</p>')],
    // (Its question is yours to write, though the page is about an internship.)
    [
      'contact',
      (p) =>
        p.evaluate(() => {
          document.title = 'Summer Internship | Harrow LLP';
          document.querySelector('h1').textContent = 'Summer Internship';
          document.querySelector('label[for="m"]').textContent = 'How can we help you?';
        }),
    ],
  ]) {
    const one = await open('contact-page.html?form=team&of=wording');
    await how(one);
    assert.equal(await where(one), is, await one.$eval('main', (el) => el.innerText.slice(0, 200)));
    const done = await fillThisPage(one);
    assert.equal((await inContact(one)).n, 'Ada Lovelace');
    const other = /writing to the employer, not the application/.test(done.notes.join(' '));
    assert.equal(other, !!done.apply, 'and said to be something else only where there is something else');
    if (!is) assert.equal(done.apply, undefined);
    else
      assert.deepEqual([done.jobContext, done.pending], [false, 0], 'nothing asked of the AI, no application logged');
    if (done.checking) await runEnds(one, 'fill');
    await one.close();
  }
  await page.close();
});

test('A form that goes away is said to have gone, with the page’s words, never called done', async () => {
  // Workable (Control Risks): "Sorry, an unknown error occurred" in place of the form once its CV upload failed. A
  // chat's box beside it isn't the form.
  for (const said of ['Sorry, an unknown error occurred', '']) {
    const page = await open('cv-parse.html');
    await page.$eval(
      '#resume',
      (el, words) =>
        el.addEventListener('change', () =>
          setTimeout(
            () =>
              (document.body.innerHTML = `<h1>${words || 'Smith & Cooper'}</h1><a href="/">Home</a><iframe src="/chat-box.html"></iframe>`),
            600,
          ),
        ),
      said,
    );
    const summary = await fillThisPage(page);
    assert.ok(summary.filled >= 4, JSON.stringify(summary));
    const run = await runEnds(page, 'fill');
    assert.equal(run.state, 'stopped', told(run));
    assert.match(
      run.message,
      said ? /The form is gone: the page says “Sorry, an unknown error/ : /no longer on this page/,
    );
    await page.close();
  }
});

/* --------------------------------------------------------- Fill this page */

test('Fill this page: an answer the page had chosen already is in, not asked for again', async () => {
  // CFC (Pinpoint): “Country code”, required, on "United Kingdom (+44)" from the start, was put in three times and left
  // for you as "your profile has no answer the page takes". +44 is the United Kingdom's, never Jersey's, wherever it
  // stands in the list.
  const original = await h.profile();
  try {
    await h.setProfile({
      contact: { ...original.contact, phoneCountryCode: '+44', phone: '07386 526574' },
      address: { ...original.address, country: 'United Kingdom' },
      job: { ...original.job, authorized: 'Yes', sponsorship: 'No' },
    });
    for (const at of ['GB', 'US']) {
      const page = await open(`pinpoint-phone.html?at=${at}`);
      await fillThisPage(page);
      const run = await runEnds(page, 'fill');
      assert.equal(run.state, 'done', told(run));
      assert.deepEqual(run.left, []);
      assert.equal(await value(page, '#application_form_application_phone_iso2'), 'GB', at);
      assert.equal(await page.$eval('[name=sponsor][value=no]', (el) => el.checked), true);
      await nothingSent(page);
      await page.close();
    }
  } finally {
    await h.setProfile(original);
  }
});

test('Fill this page: a box that keeps only figures is asked about again, and what the page rewrites is still JobToFill’s', async () => {
  await forgetAnswers();
  const from = ai.calls.length;
  const page = await open('keeps-figures.html');
  await fillThisPage(page);
  const run = await runEnds(page, 'fill');
  // The page made "." and "202003." of these answers in words: asked again, told so, one is answered with the year. The other's number
  // isn't in the material: its box is empty, with what the page did said, never left holding the ".".
  assert.equal(await value(page, '#QA_2'), '2016', told(run));
  assert.equal(await value(page, '#QA_1'), '');
  assert.equal(await value(page, '#QA_3'), '3', 'the one number of “3 years.”');
  const [first, again] = askedSince(from).filter((q) => /first work on a live project/.test(q.question));
  assert.equal(first.pageError, undefined);
  assert.match(again.pageError, /kept nothing of “The year I joined .+”: it may take only a number/);
  assert.equal(run.state, 'stopped', told(run));
  assert.deepEqual(
    run.left.map((l) => [l.question.slice(0, 18), l.message]),
    [['What year of study', 'The box kept nothing of “Final year.”: it may take only a number.']],
  );
  // Who the panel says each answer is from: the phone number the page wrote its own way and the team it drew again too.
  const rows = await h.bg(async (id) => (await globalThis.JTFBackground.sheets.read(id)).rows, await h.tabId(page));
  const by = Object.fromEntries(rows.map((r) => [r.question.replace(/ \*$/, '').slice(0, 20), r.by]));
  assert.deepEqual(by, {
    'First name': 'rules',
    'Last name': 'rules',
    Email: 'rules',
    Phone: 'rules',
    'What year of study w': '',
    'Which year did you f': 'ai',
    'Which team would you': 'ai',
    'How long is your cou': 'ai',
  });
  await nothingSent(page);
  await page.close();
});

test('Fill this page: a list taken for one of schools that names none is still the AI’s to answer', async () => {
  // MNI: "…win new institutional clients. Which pathway do you feel best aligns with your skillset?" was read as your
  // school once its choices had been seen, and left as a list without yours.
  const page = await open('pinpoint.html?ask=pathway');
  await fillThisPage(page);
  const run = await runEnds(page, 'fill');
  const chosen = JSON.parse(await text(page, '#state'));
  const answer = (n) => chosen[`application_form_application_answers_attributes_${n}_text_answer`];
  assert.match(answer(13) || '', /^(Account Management|New Business)$/, told(run));
  assert.match(answer(14) || '', /^(Education|Finance|Government)$/, told(run));
  assert.deepEqual(run.left, []);
  await nothingSent(page);
  await page.close();
});

test('Fill this page: an upload the page couldn’t take is tried once more, then said, never called done', async () => {
  // Pinpoint: "Upload failed. Please try again." under an empty box, while the run said "Everything the page asks for
  // is in."
  for (const fails of [1, 9]) {
    const page = await open(`pinpoint-phone.html?fails=${fails}`);
    await fillThisPage(page);
    const run = await runEnds(page, 'fill');
    assert.equal(await page.evaluate(() => window.uploads), 2, 'tried twice, never more');
    if (fails === 1) {
      assert.equal(run.state, 'done', told(run));
      assert.equal(await fileName(page, '.file-field__input'), 'ada_cv.pdf');
    } else {
      assert.equal(run.state, 'stopped', told(run));
      assert.deepEqual(run.left, [
        {
          question: 'Résumé / CV',
          message: 'Upload failed. Please try again.',
          why: 'the page says “Upload failed. Please try again.”: attach it yourself',
        },
      ]);
    }
    await nothingSent(page);
    await page.close();
  }
});

test('Fill this page: a CV the form asks for and the profile hasn’t got is said, though its box is hidden', async () => {
  const id = await h.bg(async () => {
    const { profile } = await globalThis.JTF.store.getActive();
    globalThis.keptCv = await globalThis.JTF.store.getDoc(profile.id, 'resume');
    await globalThis.JTF.store.removeDoc(profile.id, 'resume');
    return profile.id;
  });
  try {
    const page = await open('pinpoint-phone.html?cv=required');
    await fillThisPage(page);
    const run = await runEnds(page, 'fill');
    assert.equal(run.state, 'stopped', told(run));
    assert.deepEqual(run.left, [
      {
        question: 'Attach Résumé / CV',
        message: 'required',
        why: 'your profile has no file for it: add one in Settings, or attach it here',
      },
    ]);
    await page.close();
  } finally {
    await h.bg((profileId) => globalThis.JTF.store.setDoc(profileId, 'resume', globalThis.keptCv), id);
  }
});

test('Fill this page: with your CV in, another upload the form requires is still said to be empty', async () => {
  // Five Rings, DRW, Aprio, AQR: "Please upload your most recent transcript.*", its box hidden behind "Attach", under
  // "Everything the page asks for is in."
  const page = await open('greenhouse-transcripts.html');
  await fillThisPage(page);
  const run = await runEnds(page, 'fill');
  assert.equal(await fileName(page, '#resume'), 'ada_cv.pdf');
  assert.equal(run.state, 'stopped', told(run));
  assert.deepEqual(run.left, [
    {
      question: 'Please provide a recent transcript of your undergraduate studies.',
      message: 'required',
      why: 'your profile has no file for it: add one in Settings, or attach it here',
    },
  ]);
  await page.close();
});

test('Fill this page: a number Workable turns down is said in its words, though its classes are only hashes', async () => {
  const page = await open('workable.html?phone=bad');
  await fillThisPage(page);
  const run = await runEnds(page, 'fill');
  const phone = (run.left || []).find((x) => x.question === 'Phone');
  assert.equal(phone && phone.message, 'The phone number is invalid.', told(run));
  await nothingSent(page);
  await page.close();
});

test('Fill this page: the AI’s answers, then a check of the page (a run of kind “fill”), and no step pressed', async () => {
  await forgetAnswers();
  const from = ai.calls.length;
  const page = await open('workday-validate.html?start=3&t=h1');
  const summary = await fillThisPage(page);
  assert.equal(summary.error, undefined);
  assert.ok(summary.detected >= 2, JSON.stringify(summary));
  assert.ok(summary.pending >= 1, 'the essay goes to the AI');
  assert.equal(summary.checking, true);
  const run = await runEnds(page, 'fill');
  const s = await state(page);
  assert.equal(run.state, 'done', told(run));
  assert.match(run.message, /Everything the page asks for is in/);
  assert.ok((await value(page, '#why')).length >= 150, 'the AI’s answer to the essay');
  assert.equal(await value(page, '#auth'), 'Yes');
  assert.ok(askedSince(from).some((q) => /Why do you want to join/.test(q.question)));
  rulesOnly(askedSince(from));
  assert.deepEqual(s.presses, {}, 'one page only: Save and Continue is the person’s');
  await nothingSent(page);
  await page.close();
});

test('Fill this page: a page with nothing to fill starts no check', async () => {
  const page = await open('letters/posting.html');
  const summary = await fillThisPage(page);
  assert.ok(!summary.checking);
  await sleep(500);
  assert.equal(await runOf(page), null);
  await page.close();
});

test('Fill this page: what the page turned down at Save and Continue is put right by the rules', async () => {
  const page = await open('workday-validate.html?t=h2');
  await h.fill(page);
  // A Last Name cleared (not by a person's own typing: as a site's script would), then Save and Continue pressed.
  await typeInto(page, '#last', '');
  await page.$eval('#filter', (el) => el.click());
  let s = await state(page);
  assert.equal(s.refused[1], 1);
  const summary = await fillThisPage(page);
  assert.equal(summary.checking, true, JSON.stringify(summary));
  const run = await runEnds(page, 'fill');
  assert.equal(run.state, 'done', told(run));
  assert.match(run.message, /^Put right \d+ fields? the page still wanted/);
  assert.equal(await value(page, '#last'), 'Lovelace');
  assert.equal(await value(page, '#phone'), '4155550100');
  assert.equal(await value(page, '#start'), '11/2026');
  s = await state(page);
  assert.equal(s.step, 1, 'not pressed');
  // The person presses Save and Continue: now it goes through.
  await page.$eval('#filter', (el) => el.click());
  await until(
    (fn, arg) => page.$eval('#state', fn, arg),
    (el) => JSON.parse(el.textContent).step === 2,
    null,
    10000,
  );
  await nothingSent(page);
  await page.close();
});

test('Fill this page: a value you typed that the page turned down is listed, never rewritten', playwright, async () => {
  const page = await open('workday-validate.html?t=h5');
  await h.fill(page);
  await page.fill('#phone', '415-555-0199');
  await typeInto(page, '#last', '');
  await page.$eval('#filter', (el) => el.click());
  assert.equal((await state(page)).refused[1], 1);
  const summary = await fillThisPage(page);
  assert.equal(summary.checking, true, JSON.stringify(summary));
  const run = await runEnds(page, 'fill');
  assert.equal(await value(page, '#phone'), '415-555-0199', 'what you typed is still there');
  assert.equal(await value(page, '#start'), '11/2026', 'what JobToFill wrote is put right');
  assert.equal(run.state, 'stopped', told(run));
  const phone = run.left.find((x) => /Phone Number/.test(x.question));
  assert.ok(phone, told(run));
  assert.match(phone.why, /you typed this yourself/);
  assert.equal((await state(page)).step, 1);
  await nothingSent(page);
  await page.close();
});

test('Fill this page: pressed again on a step the page turned down, it puts right what it said', async () => {
  const page = await open('workday-validate.html?t=h3');
  await h.fill(page);
  await page.$eval('#filter', (el) => el.click());
  assert.equal((await state(page)).refused[1], 1);
  const summary = await fillThisPage(page);
  try {
    assert.equal(summary.checking, true, 'a check starts');
    const run = await runEnds(page, 'fill', 30000);
    assert.equal(run.state, 'done', told(run));
    assert.equal(await value(page, '#phone'), '4155550100');
    assert.equal(await value(page, '#start'), '11/2026');
  } finally {
    await page.close();
  }
});

test('Fill this page: a box the page still turns down after the fixes is listed, never called done', async () => {
  const page = await open('stubborn.html?t=h4');
  try {
    const summary = await fillThisPage(page);
    assert.equal(summary.checking, true);
    const run = await runEnds(page, 'fill');
    assert.equal(run.kind, 'fill');
    // Nothing in a US profile satisfies "Please enter a UK mobile number starting with +44".
    assert.equal(
      await page.$eval('#phone2-error', (el) => el.textContent),
      'Please enter a UK mobile number starting with +44',
    );
    assert.equal(run.state, 'stopped', told(run));
    assert.ok(
      run.left.some((x) => /Mobile \(UK numbers only\)/.test(x.question)),
      told(run),
    );
    assert.doesNotMatch(run.message, /Everything the page asks for is in/);
  } finally {
    await page.close();
  }
});

// JobToFill types key by key where a box keeps nothing else (execCommand), and the browser marks those input events,
// and the change on blur, as trusted, as it does a person's: main.js `touched` then takes its own answer for yours.
// Once a bug: JobToFill’s own typing fires trusted events, so `touched` takes its answer for the person’s.

test('the check: what JobToFill typed key by key is still its own, not “you typed this yourself”', async () => {
  const page = await open('stubborn.html?t=typed');
  try {
    await h.fill(page);
    assert.equal(await value(page, '#first'), 'Ada');
    // The page turns the first name down afterwards, as a server would.
    await page.$eval('#first', (el) => {
      el.setAttribute('aria-invalid', 'true');
      el.insertAdjacentHTML('afterend', '<span class="error">Error: First name must not contain spaces.</span>');
    });
    const check = await h.bg((id) => globalThis.JTFBackground.checkAndFix(id, {}), await h.tabId(page));
    const first = check.items.find((it) => /First name/.test(it.question));
    assert.ok(first, JSON.stringify(check.items));
    assert.equal(first.mine, true, 'JobToFill put “Ada” there');
    assert.notEqual(first.why, 'typed');
  } finally {
    await page.close();
  }
});

/* --------------------------------------------------- Fill + letter & CV */

test('Fill + letter & CV: the letter and tailored CV go in, then the page is checked (a run of kind “quick”)', async () => {
  const page = await open('letters/apply.html?job=R-1234&t=i');
  const started = await h.handler('jtf:quick-start', page);
  assert.equal(started.error, undefined);
  await quickIdle();
  const status = await h.bg(() => globalThis.JTF.store.getQuickStatus());
  assert.equal(status.state, 'done', status.message);
  const run = await runEnds(page, 'quick');
  assert.equal(run.state, 'done', told(run));
  assert.match(run.message, /Everything the page asks for is in/);
  assert.match(await fileName(page, '#resume'), /^ada_lovelace_cv_acme_capital\.pdf$/);
  assert.match(await fileName(page, '#cover'), /^ada_lovelace_cover_letter_acme_capital\.pdf$/);
  assert.equal(await value(page, '#first'), 'Ada');
  await nothingSent(page);
  await page.close();
});

test('Fill + letter & CV on a step with nothing left for its second fill still checks the page', async () => {
  const page = await open('workday-validate.html?t=i2');
  try {
    await h.handler('jtf:quick-start', page);
    await quickIdle();
    const run = await runEnds(page, 'quick', 20000);
    assert.equal(run.kind, 'quick');
  } finally {
    await page.close();
  }
});

/* ------------------------------------------------------------------ popup */

test(
  'popup: the three buttons, and the run card while Apply for me runs and once it has ended',
  playwright,
  async () => {
    const form = await open('greenhouse.html?t=l');
    const tabId = await h.tabId(form);
    const popup = await h.context.newPage();
    await popup.goto(h.extUrl(`popup/popup.html?tab=${tabId}`));
    await popup.waitForSelector('#profile option', { state: 'attached' });
    assert.match(await popup.textContent('#fill'), /Fill this page/);
    assert.equal((await popup.textContent('#quick-apply')).trim(), 'Fill + letter & CV');
    assert.equal((await popup.textContent('#autopilot')).trim(), 'Apply for me');
    assert.equal(await popup.isVisible('#run'), false, 'no run yet');

    await popup.click('#autopilot');
    await popup.waitForSelector('#run:not([hidden])');
    await popup.waitForSelector('#run .pill', { timeout: 120000 });
    // The page says nothing of the job but its title: no CV was tailored for it, and yours goes in on your word.
    assert.equal((await popup.textContent('#run .pill')).trim(), 'Needs you');
    assert.match(await popup.textContent('#run .run-msg'), /^Stopped at the CV\..*not filled with your usual CV/);
    assert.deepEqual(await popup.$$eval('#run .result-actions button', (els) => els.map((b) => b.textContent)), [
      'Paste the description',
      'Try again',
      'Attach my usual CV',
    ]);
    await popup.click('#run .result-actions button:has-text("Attach my usual CV")');
    await popup.waitForSelector('#run .pill.ok', { timeout: 120000 });
    assert.equal((await popup.textContent('#run .pill')).trim(), 'Ready to submit');
    assert.match(await popup.textContent('#run .run-head'), /^Apply for me/);
    assert.match(
      await popup.textContent('#run .run-msg'),
      /Ready to submit: every field the page asks for is filled in/,
    );
    // Nothing left for you: no list under the message, and no stray “null” where it would be.
    assert.equal(await popup.$eval('#run', (el) => el.children.length), 2);
    assert.doesNotMatch(await popup.textContent('#run'), /null/);
    assert.equal(await popup.isVisible('#run button'), false, 'no Stop once it has ended');
    assert.equal(await popup.isDisabled('#autopilot'), false);
    await quickIdle();

    // Opened again later, it shows the run that ended.
    await popup.reload();
    await popup.waitForSelector('#run .pill');
    assert.equal((await popup.textContent('#run .pill')).trim(), 'Ready to submit');
    await nothingSent(form);
    await Promise.all([popup.close(), form.close()]);
  },
);

test('popup: a run that stopped lists what is left for you, and why', playwright, async () => {
  await h.bg(() => globalThis.JTF.store.setAiKey(''));
  const form = await open('workday-validate.html?t=l2');
  try {
    const run = await applyForMe(form);
    assert.equal(run.state, 'stopped');
    const popup = await h.context.newPage();
    await popup.goto(h.extUrl(`popup/popup.html?tab=${await h.tabId(form)}`));
    await popup.waitForSelector('#run .pill');
    assert.equal((await popup.textContent('#run .pill')).trim(), 'Needs you');
    assert.match(await popup.textContent('#run .run-head'), /^Apply for me · step 3 of 5/);
    assert.match(await popup.textContent('#run .run-msg'), /No AI is set up/);
    await popup.close();
  } finally {
    await h.bg(() => globalThis.JTF.store.setAiKey('test-key'));
    await quickIdle();
    await form.close();
  }
});
