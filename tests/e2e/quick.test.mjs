// Quick apply end to end, with a scripted stand-in for the AI provider: one request from the popup's
// button writes the letter, tailors the CV, fills the whole form in the application tab, keeps a temporary
// result for the "Last quick apply" page, and closes its working tab. (Several at once, and what happens when a document
// can't be written: documents.test.mjs.)
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { PROFILE, launch, until } from './harness.mjs';
import { TAILORED_CV as CV } from './mock-ai.mjs';

const CV_LINES = [
  'Ada Lovelace',
  'Education: University of Cambridge, BSc Mathematics, 2012 – 2016',
  'Experience: Analytical Engines Inc, Senior Engineer, 2020 – present',
  '• Built a reconciliation tool in Python that checks 40,000 trades a night',
  '• Cut manual checks for the operations team from 3 hours to 20 minutes',
  'Babbage Labs, Engineer, 2016 – 2020',
  '• Wrote data quality tests for the settlement pipeline in SQL',
  '• Explained breaks to traders and engineers every morning',
  'Skills: Python, SQL, Mathematics',
];

const LETTER = (number) => ({
  salutation: 'Dear Acme Capital Recruitment Team,',
  paragraphs: [
    'I am applying for the Operations Analyst role in London. I am a Senior Engineer at Analytical Engines Inc.',
    `At Analytical Engines I built a reconciliation tool in Python that checks ${number} trades a night, and I cut the operations team’s manual checks from 3 hours to 20 minutes. Getting the details right before they cause losses is the work I enjoy.`,
    'At Babbage Labs I wrote data quality tests for the settlement pipeline in SQL and explained breaks to traders and engineers every morning, so clear communication about what went wrong is part of how I work.',
    'I would welcome the chance to join Acme Capital in London. Thank you for considering my application.',
  ],
  closing: 'Yours sincerely,',
});

/** An OpenAI-compatible endpoint that answers by prompt type and records every request. */
function mockAi() {
  const calls = [];
  // Set `fail.status` to answer every request with that HTTP error instead.
  const fail = { status: 0 };
  // Set `gate.letter` to a promise to hold the cover letter's reply until it settles.
  const gate = { letter: null };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      const json = JSON.parse(body || '{}');
      const system = (json.messages && json.messages[0] && json.messages[0].content) || '';
      calls.push({ path: req.url, auth: req.headers.authorization, json });
      if (fail.status) {
        res.writeHead(fail.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'No auth credentials found', code: fail.status } }));
        return;
      }
      let reply;
      if (/extract facts from a job posting/.test(system))
        reply = {
          company: 'Acme Capital',
          role: 'Operations Analyst',
          location: 'London',
          keywords: ['reconcile trades', 'breaks', 'Python', 'data quality', 'VBA'],
          requirements: ['Python or SQL'],
        };
      else if (/write job application cover letters/.test(system)) {
        if (gate.letter) await gate.letter;
        // `fail.number`: every draft gives a figure the CV doesn't have, so it fails its own checks.
        reply = LETTER(fail.number ? '55,000' : '40,000');
      } else if (/strict fact-checker/.test(system)) {
        reply = { unsupported: fail.audit ? [{ quote: 'I built a reconciliation tool', problem: 'unverified' }] : [] };
        if (fail.invalidAudit) reply = { unsupported: [null] };
      } else if (/compare an application page/.test(system))
        reply = { same: true, confidence: 0.9, reason: 'same title' };
      else if (/tailor a candidate’s CV/.test(system)) {
        reply = structuredClone(CV);
        if (fail.cv) reply.sections[0].entries[0].bullets.push('Used VBA to build a dashboard for 8765 users');
        if (fail.swapped) reply.sections[0].entries[1].bullets = ['Validated 40,000 trades a night in Python.'];
      } else reply = { ok: true };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'mock',
          choices: [{ message: { content: JSON.stringify(reply) }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 10, cost: 0.0001 },
        }),
      );
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, calls, fail, gate })));
}

async function cvPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  CV_LINES.forEach((line, i) => page.drawText(line.replace('•', '-'), { x: 50, y: 790 - i * 18, size: 11, font }));
  return 'data:application/pdf;base64,' + Buffer.from(await doc.save()).toString('base64');
}

let h;
let ai;

before(async () => {
  h = await launch();
  ai = await mockAi();
  const profileId = await h.setProfile(PROFILE);
  const dataUrl = await cvPdf();
  await h.bg(
    async ([id, url, base]) => {
      const { store } = globalThis.JTF;
      await store.setDoc(id, 'resume', { name: 'ada_cv.pdf', type: 'application/pdf', size: url.length, dataUrl: url });
      await store.saveSettings({ ai: { provider: 'custom', baseUrl: base, model: 'mock' } });
      await store.setAiKey('test-key');
      await store.saveKit(id, { minWords: 80 });
    },
    [profileId, dataUrl, `http://127.0.0.1:${ai.server.address().port}/v1`],
  );
});

after(async () => {
  await h.close();
  ai.server.close();
});

const status = () => h.bg(() => globalThis.JTF.store.getQuickStatus());

/** Start Quick apply for the page the way the popup does. */
async function quickStart(page) {
  const started = await h.handler('jtf:quick-start', page);
  assert.equal(started.error, undefined);
  assert.ok(started.studioTabId != null);
  return started;
}

/** Wait for the Quick apply that is running to finish. */
async function quickDone() {
  await until(
    h.bg,
    async () => {
      const s = await globalThis.JTF.store.getQuickStatus();
      return s && s.state !== 'running';
    },
    null,
    60000,
  );
  return status();
}

/** Start Quick apply for the page the way the popup does, and wait for it to finish. */
async function quickApply(page) {
  await quickStart(page);
  return quickDone();
}

const fileName = (page, sel) => page.$eval(sel, (el) => (el.files[0] ? el.files[0].name : ''));

async function closeStudios() {
  await h.bg(async () => {
    const tabs = await globalThis.JTF.api.tabs.query({});
    for (const t of tabs) if (/studio\/studio\.html/.test(t.url)) await globalThis.JTF.api.tabs.remove(t.id);
  });
}

// Every test here is for one job: what the last one wrote for it is still its application's (letters-kept.test.mjs), so
// each starts with nothing written and nothing in the log.
beforeEach(() =>
  h.bg(async () => {
    const { store } = globalThis.JTF;
    await store.clearHistory();
    await store.clearQuickApply();
  }),
);

test('quick apply: letter, tailored CV and the form are done in one go, and kept until they are cleared', async () => {
  const apply = await h.open('letters/apply.html?job=R-1234');
  const done = await quickApply(apply);
  assert.equal(done.state, 'done', done.message);
  assert.equal(done.url, apply.url(), 'the record still says which page the application is on');

  // The form got the letter (file and pasted text), the tailored CV and the plain profile fields.
  assert.match(await apply.$eval('#cover', (el) => el.files[0].name), /^ada_lovelace_cover_letter_acme_capital\.pdf$/);
  assert.match(await apply.$eval('#resume', (el) => el.files[0].name), /^ada_lovelace_cv_acme_capital\.pdf$/);
  assert.match(await apply.$eval('#cover-text', (el) => el.value), /^Dear Acme Capital Recruitment Team,/);
  assert.equal(await apply.$eval('#first', (el) => el.value), 'Ada');

  // The working tab closed itself.
  const studios = await h.bg(
    async () => (await globalThis.JTF.api.tabs.query({})).filter((t) => /studio\/studio\.html/.test(t.url)).length,
  );
  assert.equal(studios, 0);

  // One temporary record, in session memory, with the letter and CV.
  const record = await h.bg(() => globalThis.JTF.store.getQuickApply());
  assert.equal(record.company, 'Acme Capital');
  assert.equal(record.role, 'Operations Analyst');
  assert.match(record.letter.text, /checks 40,000 trades a night/);
  assert.match(record.letter.pdf, /^data:application\/pdf;base64,/);
  assert.match(record.cv.pdf, /^data:application\/pdf;base64,/);
  assert.match(record.cv.tex, /documentclass/);
  assert.ok(record.cv.changes.length);
  const local = await h.bg(() => globalThis.JTF.api.storage.local.get(null));
  assert.ok(!('quickApply' in local), 'not written to disk');
  const backup = await h.bg(async () => JSON.stringify(await globalThis.JTF.store.exportData()));
  assert.ok(!backup.includes('before they cause losses') && !backup.includes('quickApply'), 'not in the backup');

  // The viewer shows both, with downloads, and Clear forgets them.
  const view = await h.extPage('quick/quick.html');
  await until(view.call, () => !document.querySelector('#result').hidden);
  assert.match(await view.call(() => document.querySelector('#job').textContent), /Operations Analyst at Acme Capital/);
  assert.ok(await view.call(() => document.querySelector('#preview').src.startsWith('blob:')));
  assert.equal(await view.call(() => document.querySelector('#download-tex').hidden), true);
  await view.call(() => document.querySelector('#tab-cv').click());
  assert.equal(await view.call(() => document.querySelector('#download-tex').hidden), false);
  assert.equal(await view.call(() => document.querySelector('#tab-cv').getAttribute('aria-selected')), 'true');
  assert.ok(await view.call(() => document.querySelector('#changes-list').children.length > 0));

  // The same application in another tab: they go in as they are, and the AI is asked for nothing.
  const apply2 = await h.open('letters/apply.html?job=R-1234&again=1');
  const asked = ai.calls.length;
  assert.equal((await h.handler('jtf:quick-start', apply2)).reused, true);
  await until(async () => /_cv_acme_capital\.pdf$/.test(await fileName(apply2, '#resume')));
  await until(async () => /_cover_letter_acme_capital\.pdf$/.test(await fileName(apply2, '#cover')));
  assert.equal(ai.calls.length, asked);
  // “Write new ones”: they are kept beside the first; the page shows the newest, and either can be chosen.
  assert.equal((await h.handler('jtf:card', apply2, { press: 'anew' })).ok, true);
  assert.equal((await quickDone()).state, 'done');
  assert.ok(ai.calls.length > asked);
  const kept = () =>
    h.bg(async () => ({
      results: (await globalThis.JTF.store.getQuickResults()).map((r) => r.id),
      letters: (await globalThis.JTF.store.getLetters()).filter((l) => l.quick).length,
    }));
  const again = await kept();
  assert.deepEqual([again.results.length, again.results[1], again.letters], [2, record.id, 2]);
  await until(view.call, () => document.querySelector('#which').options.length === 2);
  assert.equal(await view.call(() => document.querySelector('#which').selectedIndex), 0);
  assert.match(await view.call(() => document.querySelector('#read').textContent), /The job was read from localhost/);

  // Clear forgets the one shown, and the letter kept for its form.
  await view.call(() => document.querySelector('#clear').click());
  await until(view.call, () => document.querySelector('#which').hidden);
  await until(async () => (await kept()).letters === 1);
  assert.deepEqual((await kept()).results, [record.id]);
  await view.call(() => document.querySelector('#clear').click());
  await until(view.call, () => !document.querySelector('#empty').hidden);
  assert.match(await view.call(() => document.querySelector('#empty').textContent), /Nothing stored/);
  await until(async () => (await kept()).letters === 0);
  assert.deepEqual((await kept()).results, []);
  await view.close();
  await apply.close();
  await apply2.close();
});

test('quick apply: a page with no job on it stops with a clear error and keeps nothing', async () => {
  const page = await h.open('signup.html');
  const done = await quickApply(page);
  assert.equal(done.state, 'error');
  assert.match(done.message, /couldn’t find this job’s description/);
  assert.equal(await h.bg(() => globalThis.JTF.store.getQuickApply()), null);
  await closeStudios(); // the tab it left open for the details
  await page.close();
});

test('quick apply: your details go in at once, a Fill meanwhile leaves the CV to it, the tailored CV and letter follow', async () => {
  assert.equal((await h.bg(() => globalThis.JTF.store.getSettings())).consents, false);
  let release;
  ai.gate.letter = new Promise((resolve) => (release = resolve));
  const page = await h.open('letters/apply-full.html?job=R-1234');
  try {
    await quickStart(page);
    // The CV is tailored while the letter is still being written, not after it.
    await until(
      async () => ai.calls.some((c) => /tailor a candidate’s CV/.test(c.json.messages[0].content)),
      null,
      null,
      30000,
    );
    // Before the letter is written: the details are in, the privacy notice acknowledged (whatever the setting
    // says), the job-alerts opt-in left alone, and the CV and letter fields kept free for what's coming.
    await until(page.evaluate.bind(page), () => document.querySelector('#first').value === 'Ada');
    assert.equal(await page.$eval('#email', (el) => el.value), 'ada@example.com');
    assert.ok(await page.$eval('#phone', (el) => el.value));
    assert.equal(await page.$eval('#privacy', (el) => el.checked), true);
    assert.equal(await page.$eval('#alerts', (el) => el.checked), false);
    assert.equal(await fileName(page, '#resume'), '');
    assert.equal(await fileName(page, '#cover'), '');
    assert.equal(await page.$eval('#cover-text', (el) => el.value), '');
    assert.equal((await status()).state, 'running');

    // Pressing Fill while it writes doesn't put the usual CV where the tailored one is going.
    const meanwhile = await h.fill(page);
    assert.ok(meanwhile.held >= 3, `held ${meanwhile.held}`);
    assert.match(meanwhile.notes.join(' '), /still writing your cover letter/);
    assert.equal(await fileName(page, '#resume'), '');

    release();
    const done = await quickDone();
    assert.equal(done.state, 'done', done.message);
    assert.equal(done.message, 'done', 'nothing left to attach by hand');
    assert.equal(await fileName(page, '#resume'), 'ada_lovelace_cv_acme_capital.pdf');
    assert.equal(await fileName(page, '#cover'), 'ada_lovelace_cover_letter_acme_capital.pdf');
    assert.match(await page.$eval('#cover-text', (el) => el.value), /^Dear Acme Capital Recruitment Team,/);
    // The page cleared the phone box when the CV went in: it was put back.
    await until(page.evaluate.bind(page), () => !!document.querySelector('#phone').value);
    assert.equal(await page.$eval('#privacy', (el) => el.checked), true);
    assert.equal(await page.$eval('#alerts', (el) => el.checked), false);
    // The setting itself is untouched: a plain Fill still leaves acknowledgements to you.
    assert.equal((await h.bg(() => globalThis.JTF.store.getSettings())).consents, false);
  } finally {
    ai.gate.letter = null;
    if (release) release();
    await page.close();
  }
});

test('quick apply: the tailored CV takes the place of the usual one a Fill attached before', async () => {
  const page = await h.open('letters/apply.html?job=R-1234&filled=1');
  await h.fill(page);
  assert.equal(await fileName(page, '#resume'), 'ada_cv.pdf');
  const done = await quickApply(page);
  assert.equal(done.state, 'done', done.message);
  assert.equal(done.message, 'done');
  assert.equal(await fileName(page, '#resume'), 'ada_lovelace_cv_acme_capital.pdf');
  assert.equal(await fileName(page, '#cover'), 'ada_lovelace_cover_letter_acme_capital.pdf');
  await page.close();
});

test('quick apply: a claim that survives every CV revision still goes in, with what to check said', async () => {
  ai.fail.cv = true;
  const page = await h.open('letters/apply.html?job=R-1234&invented=1');
  try {
    const done = await quickApply(page);
    assert.equal(done.state, 'done', done.message);
    assert.match(done.message, /Read the tailored CV before you send it\. .*8765/);
    assert.equal(await fileName(page, '#resume'), 'ada_lovelace_cv_acme_capital.pdf');
    assert.equal(await fileName(page, '#cover'), 'ada_lovelace_cover_letter_acme_capital.pdf');
    const record = await h.bg(() => globalThis.JTF.store.getQuickApply());
    assert.match(record.cv.pdf, /^data:application\/pdf;base64,/);
    assert.match(record.note, /8765/);
  } finally {
    ai.fail.cv = false;
    await page.close();
  }
});

test('quick apply: a valid figure attributed to a different employer goes in, said so', async () => {
  ai.fail.swapped = true;
  const page = await h.open('letters/apply.html?job=R-1234&wrong-job-claim=1');
  try {
    const done = await quickApply(page);
    assert.equal(done.state, 'done', done.message);
    assert.match(done.message, /Read the tailored CV before you send it\. .*Babbage Labs/);
    assert.equal(await fileName(page, '#resume'), 'ada_lovelace_cv_acme_capital.pdf');
    const record = await h.bg(() => globalThis.JTF.store.getQuickApply());
    assert.ok(record.cv);
    assert.match(record.note, /Babbage Labs/);
    assert.match(record.letter.text, /40,000/);
  } finally {
    ai.fail.swapped = false;
    await page.close();
  }
});

test('quick apply: a letter its fact check still doubts goes in, the doubt said where you will read it', async () => {
  ai.fail.audit = true;
  const page = await h.open('letters/apply-full.html?job=R-1234&audit=1');
  try {
    const done = await quickApply(page);
    assert.equal(done.state, 'done', done.message);
    assert.match(
      done.message,
      /Check the letter’s “I built a reconciliation tool”: the fact check couldn’t find it in your material\./,
    );
    assert.equal(await fileName(page, '#resume'), 'ada_lovelace_cv_acme_capital.pdf');
    assert.equal(await fileName(page, '#cover'), 'ada_lovelace_cover_letter_acme_capital.pdf');
    assert.match(await page.$eval('#cover-text', (el) => el.value), /I built a reconciliation tool/);
    const record = await h.bg(() => globalThis.JTF.store.getQuickApply());
    assert.match(record.note, /Check the letter’s “I built a reconciliation tool”/);
  } finally {
    ai.fail.audit = false;
    await closeStudios();
    await page.close();
  }
});

test('quick apply: a letter that still fails a check of its own goes in, what is wrong and unread said plainly', async () => {
  ai.fail.number = true;
  const page = await h.open('letters/apply-full.html?job=R-1234&number=1');
  const audits = () =>
    ai.calls.filter((c) => /fact-checker for cover letters/.test(c.json.messages?.[0]?.content || '')).length;
  const before = audits();
  try {
    const done = await quickApply(page);
    assert.equal(done.state, 'done', done.message);
    const said =
      'The letter gives 55,000, which isn’t in your material: put that right before you send it. Its fact check didn’t read it: read every claim about you.';
    assert.ok(done.message.includes(said), done.message);
    assert.doesNotMatch(
      done.message,
      /don’t use them|unresolved check/,
      'never the model’s instructions, nor a bare count',
    );
    assert.equal(audits(), before, 'no draft was clean enough for the fact check');
    assert.equal(await fileName(page, '#cover'), 'ada_lovelace_cover_letter_acme_capital.pdf');
    assert.match(await page.$eval('#cover-text', (el) => el.value), /checks 55,000 trades a night/);
    const record = await h.bg(() => globalThis.JTF.store.getQuickApply());
    assert.ok(record.note.includes(said), record.note);
  } finally {
    ai.fail.number = false;
    await closeStudios();
    await page.close();
  }
});

test('quick apply: a letter’s doubt isn’t to be put right on a page that takes no letter, and is said where one goes in', async () => {
  // Waterfall's form: “put that right before you send it” and “This page doesn’t ask for a cover letter” in one notice.
  ai.fail.number = true;
  const page = await h.open('letters/apply-full.html?job=R-1234&number=2');
  await page.$$eval('#cover, #cover-text', (els) => els.forEach((el) => el.parentElement.remove()));
  const doubt = /The letter gives 55,000, which isn’t in your material: put that right before you send it\./;
  try {
    const done = await quickApply(page);
    assert.equal(done.state, 'done', done.message);
    assert.equal(await fileName(page, '#resume'), 'ada_lovelace_cv_acme_capital.pdf');
    assert.doesNotMatch(done.message, doubt);
    const record = await h.bg(() => globalThis.JTF.store.getQuickApply());
    assert.match(record.note, doubt, 'under Last quick apply, with the letter');

    // The next step does ask for one: it goes in there, and what is doubted of it is said then, once.
    await page.$eval('form', (form) =>
      form.insertAdjacentHTML(
        'beforeend',
        '<div><label for="cover">Cover letter</label><input id="cover" type="file"></div>',
      ),
    );
    const next = await h.fill(page);
    assert.equal(await fileName(page, '#cover'), 'ada_lovelace_cover_letter_acme_capital.pdf');
    assert.match(next.notes.join('\n'), doubt);
    assert.doesNotMatch((await h.fill(page)).notes.join('\n'), doubt);
  } finally {
    ai.fail.number = false;
    await closeStudios();
    await page.close();
  }
});

test('quick apply: an explicit application-wide ban stops AI writing and keeps the normal profile fill', async () => {
  const page = await h.open('letters/apply-full.html?job=R-1234&policy=1');
  await page.$eval('form', (form) => {
    const note = document.createElement('p');
    note.textContent = 'We ask that you refrain from using AI assistants during the application process.';
    form.prepend(note);
  });
  const calls = ai.calls.length;
  try {
    const done = await quickApply(page);
    assert.equal(done.state, 'error');
    assert.match(done.message, /complete this application without AI/);
    await until(page.evaluate.bind(page), () => !!document.querySelector('#resume').files.length);
    assert.equal(await fileName(page, '#resume'), 'ada_cv.pdf');
    assert.equal(await page.$eval('#first', (el) => el.value), 'Ada');
    assert.equal(ai.calls.length, calls);
  } finally {
    await closeStudios();
    await page.close();
  }
});

test('quick apply: when the AI fails, the form still gets your details, and the CV box is left to you', async () => {
  ai.fail.status = 401;
  const page = await h.open('letters/apply-full.html?job=R-1234&fails=1');
  try {
    const done = await quickApply(page);
    assert.equal(done.state, 'error');
    assert.match(done.message, /rejected the API key/);
    assert.equal(await page.$eval('#first', (el) => el.value), 'Ada');
    assert.equal(await page.$eval('#privacy', (el) => el.checked), true);
    assert.equal(await fileName(page, '#resume'), '', 'never the usual CV in the tailored one’s place, unsaid');
  } finally {
    ai.fail.status = 0;
    await closeStudios();
    await page.close();
  }
});

test('quick apply: malformed audit findings never pass as a clean letter, and never hold it back', async () => {
  const page = await h.open('letters/apply-full.html?job=R-1234&invalid-audit=1');
  ai.fail.invalidAudit = true;
  try {
    const done = await quickApply(page);
    assert.equal(done.state, 'done', done.message);
    assert.match(done.message, /The letter’s fact check couldn’t run: read every claim about you\./);
    assert.equal(await fileName(page, '#resume'), 'ada_lovelace_cv_acme_capital.pdf');
    assert.equal(await fileName(page, '#cover'), 'ada_lovelace_cover_letter_acme_capital.pdf');
    assert.match(await page.$eval('#cover-text', (el) => el.value), /^Dear Acme Capital Recruitment Team,/);
    assert.match((await h.bg(() => globalThis.JTF.store.getQuickApply())).note, /fact check couldn’t run/);
  } finally {
    ai.fail.invalidAudit = false;
    await closeStudios();
    await page.close();
  }
});

for (const when of ['during', 'after']) {
  test(`quick apply: an applicant’s edits ${when} the initial fill win over a late generated letter`, async () => {
    const page = await h.open('letters/apply-full.html?job=R-1234&user-edit=' + when);
    let release;
    ai.gate.letter = new Promise((resolve) => (release = resolve));
    const start = ai.calls.length;
    try {
      await quickStart(page);
      await until(
        async () =>
          ai.calls.slice(start).some((c) => /write job application cover letters/.test(c.json.messages[0].content)),
        null,
        null,
        20000,
      );
      const mine = 'I prefer to explain my experience in my own words.';
      if (when === 'during') {
        await until(page.evaluate.bind(page), () => document.querySelector('#first').value === 'Ada');
        await page.$eval(
          '#cover-text',
          (el, text) => {
            el.value = text;
            for (const name of ['input', 'change']) el.dispatchEvent(new Event(name, { bubbles: true }));
          },
          mine,
        );
      } else {
        // The first fill has finished and released the page. The model is still waiting on its gate.
        await until(
          h.bg,
          async (id) => !!((await globalThis.JTF.store.getQuickStatus(id)) || {}).first,
          await h.tabId(page),
          15000,
        );
        await page.focus('#cover-text');
        await page.keyboard.type(mine);
        await page.keyboard.press('Tab');
      }
      assert.equal(await page.$eval('#cover-text', (el) => el.value), mine);
      release();
      const result = await quickDone();
      assert.equal(result.state, 'done', result.message);
      assert.equal(await page.$eval('#cover-text', (el) => el.value), mine);
    } finally {
      release();
      ai.gate.letter = null;
      await closeStudios();
      await page.close();
    }
  });
}

test('quick apply: what it wrote is shown in the oldest browser the extension runs in (no URL.canParse)', async () => {
  await h.bg(() =>
    globalThis.JTF.store.saveQuickApply({
      company: 'Acme Capital',
      role: 'Operations Analyst',
      tabUrl: 'https://careers.acme.example/apply',
      found: { url: 'https://careers.acme.example/jobs/1', words: 412 },
      letter: { text: 'Dear Acme…', pdf: 'data:application/pdf;base64,AA==', name: 'letter.pdf' },
      note: 'Check the letter’s “…”.',
    }),
  );
  await h.context.addInitScript(() => delete URL.canParse);
  const view = await h.extPage('quick/quick.html');
  await until(view.call, () => !document.querySelector('#result').hidden);
  await until(view.call, () => document.querySelector('#preview').src.startsWith('blob:'), null, 5000);
  assert.match(
    await view.call(() => document.querySelector('#read').textContent),
    /read from careers\.acme\.example \(412 words\)/,
  );
  assert.match(await view.call(() => document.querySelector('#site').textContent), /on careers\.acme\.example/);
  assert.equal(await view.call(() => document.querySelector('#note').hidden), false);
  await view.close();
});
