// The cover letter studio end to end, with a scripted stand-in for the AI provider: find the job
// description from an application page, write and check a letter (the first draft invents a number
// and must be revised), lay out the PDF, attach it to the form, and tailor the CV.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { PROFILE, SF_HOST, isFirefox, launch, until } from './harness.mjs';
import { TAILORED_CV as CV, send } from './mock-ai.mjs';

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
  // Set `gate.letter` to a promise to hold the cover letter's reply until it settles, or `gate.half` to hold it half-way.
  const gate = { letter: null, half: null };
  // Set `judge.posting` to false to have the model call the posting no job description.
  const judge = { posting: true };
  let drafts = 0;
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
          isPosting: judge.posting,
        };
      else if (/write job application cover letters/.test(system)) {
        if (gate.letter) await gate.letter;
        reply = LETTER(drafts++ === 0 ? '90,000' : '40,000');
      } else if (/strict fact-checker/.test(system)) reply = { unsupported: [] };
      else if (/compare an application page/.test(system))
        reply = { same: true, confidence: 0.9, reason: 'same title' };
      else if (/tailor a candidate’s CV/.test(system)) reply = CV;
      else reply = { ok: true };
      send(res, json, reply, { half: /write job application cover letters/.test(system) && gate.half });
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, calls, fail, gate, judge })));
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
      // The scripted letters are short; a lower target keeps the length check out of the way.
      await store.saveKit(id, { minWords: 80 });
    },
    [profileId, dataUrl, `http://127.0.0.1:${ai.server.address().port}/v1`],
  );
});

after(async () => {
  await h.close();
  ai.server.close();
});

test('studio: finds the job, writes a checked letter, attaches it and a tailored CV', async () => {
  const apply = await h.open('letters/apply.html?job=R-1234');
  const tabId = await h.tabId(apply);
  const studio = await h.extPage(`studio/studio.html?tab=${tabId}`);
  const call = studio.call;

  // The letter appears once every step has run.
  await until(
    call,
    () => !document.querySelector('#editor').hidden || document.querySelector('#error').textContent,
    null,
    30000,
  );
  const error = await call(() =>
    document.querySelector('#error').hidden ? '' : document.querySelector('#error').textContent,
  );
  assert.equal(error, '');

  const job = await call(() => ({
    title: document.querySelector('.job-title').textContent,
    verdict: document.querySelector('#job-verdict').textContent,
    source: document.querySelector('#job-body a') && document.querySelector('#job-body a').href,
  }));
  assert.equal(job.title, 'Operations Analyst');
  assert.match(job.verdict, /same job/i);
  assert.match(job.source, /posting\.html/);

  // The invented "90,000" was sent back to the model and the revised draft kept the real figure.
  const letterCalls = ai.calls.filter((c) => /write job application cover letters/.test(c.json.messages[0].content));
  assert.equal(letterCalls.length, 2);
  assert.match(letterCalls[1].json.messages.at(-1).content, /90000/);
  assert.equal(ai.calls[0].auth, 'Bearer test-key');
  const [about, asked] = letterCalls[0].json.messages.map((m) => m.content);
  assert.match(about, /checks 40,000 trades a night/, 'the CV text was read from the PDF and sent');
  assert.match(asked, /Reconcile trades and positions every day/, 'and so was the job description');

  const body = await call(() => document.querySelector('#body').value);
  assert.match(body, /checks 40,000 trades a night/);
  const checks = await call(() =>
    [...document.querySelectorAll('#checks li')].map((li) => li.className + ': ' + li.textContent),
  );
  assert.ok(
    checks.some((c) => /^ok: Fits on one page/.test(c)),
    checks.join('\n'),
  );
  assert.ok(!checks.some((c) => c.startsWith('bad')), checks.join('\n'));
  assert.ok(await call(() => document.querySelector('#preview').src.startsWith('blob:')));

  // Editing re-checks the letter: a made-up number is flagged at once.
  await call(() => {
    const box = document.querySelector('#body');
    box.value = box.value.replace('40,000', '55,000');
    box.dispatchEvent(new Event('input'));
  });
  await until(call, () => [...document.querySelectorAll('#checks li.bad')].some((li) => /55000/.test(li.textContent)));
  await call(() => {
    const box = document.querySelector('#body');
    box.value = box.value.replace('55,000', '40,000');
    box.dispatchEvent(new Event('input'));
  });
  await until(call, () => !document.querySelector('#checks li.bad'));

  // Attach it to the open application.
  await call(() => document.querySelector('#use').click());
  await until(call, () => /Attached/.test(document.querySelector('#use-status').textContent), null, 15000);
  const attached = await apply.$eval(
    '#cover',
    (el) => el.files[0] && { name: el.files[0].name, type: el.files[0].type, size: el.files[0].size },
  );
  assert.match(attached.name, /^ada_lovelace_cover_letter_acme_capital\.pdf$/);
  assert.equal(attached.type, 'application/pdf');
  assert.ok(attached.size > 2000);
  const pasted = await apply.$eval('#cover-text', (el) => el.value);
  assert.match(pasted, /^Dear Acme Capital Recruitment Team,/);
  assert.match(pasted, /Yours sincerely,\nAda Lovelace$/);
  assert.equal(
    await apply.$eval('#resume', (el) => el.files.length),
    0,
    'attaching the letter leaves other fields alone',
  );

  // A normal fill of this application now uses the generated letter, not the stored one.
  const summary = await h.fill(apply);
  assert.equal(summary.letter && summary.letter.company, 'Acme Capital');
  assert.match(await apply.$eval('#cover', (el) => el.files[0].name), /cover_letter_acme_capital/);
  assert.equal(await apply.$eval('#resume', (el) => el.files[0].name), 'ada_cv.pdf');

  // Tailor the CV, choose it, and attach again: the resume field gets the tailored PDF.
  await call(() => document.querySelector('#cv-make').click());
  await until(call, () => !document.querySelector('#cv-result').hidden, null, 20000);
  const coverage = await call(() => document.querySelector('#cv-coverage').textContent);
  assert.match(coverage, /Keywords: \d+ → \d+ of 5/);
  assert.match(
    await call(() => document.querySelector('#cv-keywords').textContent),
    /VBA/,
    'a missing skill is reported, not added',
  );
  // The tailored CV checked as its PDF is set: the page drawn, what to fix listed.
  await until(call, () => !!document.querySelector('#cv-review-body .cv-headline'), null, 10000);
  assert.match(
    await call(() => document.querySelector('#cv-review summary').textContent),
    /^Page and wording check: (One page at [\d.]+pt|\d+ pages)/,
  );
  assert.ok(await call(() => !!document.querySelector('#cv-review-body svg.cv-thumb')));
  await call(() => {
    document.querySelector('#cv-use').checked = true;
    document.querySelector('#cv-use').dispatchEvent(new Event('change'));
    document.querySelector('#use').click();
  });
  await until(call, () => /Attached/.test(document.querySelector('#use-status').textContent), null, 15000);
  await until(() => apply.$eval('#resume', (el) => !!el.files[0] && /_cv_/.test(el.files[0].name)), null, null, 10000);
  assert.match(await apply.$eval('#resume', (el) => el.files[0].name), /^ada_lovelace_cv_acme_capital\.pdf$/);

  const saved = await h.bg(async () => (await globalThis.JTF.store.getLetters())[0]);
  assert.equal(saved.posting.company, 'Acme Capital');
  assert.ok(saved.attachedAt && saved.useCv && saved.cv);
  assert.deepEqual(saved.jobIds.includes('R-1234'), true);
  await studio.close();
  await apply.close();
});

// Closing and reopening have to be reproducible in isolation too. If the first test
// wasn't selected, create the draft through the same Studio workflow with the local provider.
async function ensureDraft(apply) {
  const present = async () =>
    (await globalThis.JTF.store.getLetters()).some((x) => x.pdf && x.text && (x.jobIds || []).includes('R-1234'));
  if (await h.bg(present)) return;
  const studio = await h.extPage(`studio/studio.html?tab=${await h.tabId(apply)}`);
  try {
    await until(h.bg, present, null, 30000);
  } finally {
    await studio.close();
  }
}

test('studio: reopening the same application offers the letter already written', async () => {
  const apply = await h.open('letters/apply.html?job=R-1234');
  await ensureDraft(apply);
  const studio = await h.extPage(`studio/studio.html?tab=${await h.tabId(apply)}`);
  const before = ai.calls.filter((c) => /write job application cover letters/.test(c.json.messages[0].content)).length;
  await until(studio.call, () => !!document.querySelector('#previous'), null, 30000);
  assert.match(
    await studio.call(() => document.querySelector('#previous').textContent),
    /You wrote a letter for this job/,
  );
  await studio.call(() =>
    [...document.querySelectorAll('#previous button')].find((b) => b.textContent === 'Open it').click(),
  );
  await until(studio.call, () => !document.querySelector('#editor').hidden, null, 15000);
  assert.match(await studio.call(() => document.querySelector('#body').value), /checks 40,000 trades a night/);
  const after = ai.calls.filter((c) => /write job application cover letters/.test(c.json.messages[0].content)).length;
  assert.equal(after, before, 'no new letter was written');
  assert.ok(await studio.call(() => document.querySelector('#preview').src.startsWith('blob:')));
  await studio.close();
  await apply.close();
});

test('studio: an edit made just before the studio is closed is kept, and its PDF laid out again next time', async () => {
  const apply = await h.open('letters/apply.html?job=R-1234');
  await ensureDraft(apply);
  const tabId = await h.tabId(apply);
  const open = async () => {
    const studio = await h.extPage(`studio/studio.html?tab=${tabId}`);
    await until(studio.call, () => !!document.querySelector('#previous'), null, 30000);
    await studio.call(() =>
      [...document.querySelectorAll('#previous button')].find((b) => b.textContent === 'Open it').click(),
    );
    await until(studio.call, () => !document.querySelector('#editor').hidden, null, 15000);
    return studio;
  };
  // The saved letter for this job (polled in the background): any, with the edit, or with the edit's own PDF.
  const saved = (want) =>
    until(
      h.bg,
      async (w) => {
        const l = (await globalThis.JTF.store.getLetters()).find((x) => (x.jobIds || []).includes('R-1234'));
        const edited = /start in September/.test(l.text);
        return w === 'any' || (edited && (w === 'edited' || l.pdfStale === false)) ? l : null;
      },
      want,
      10000,
    );
  const before = await saved('any');

  let studio = await open();
  await studio.call(() => {
    const box = document.querySelector('#body');
    box.value += '\n\nI could start in September.';
    box.dispatchEvent(new Event('input'));
  });
  // Closed straight away, inside the half second the studio waits before laying out the PDF and saving.
  await studio.close();
  const kept = await saved('edited');
  assert.equal(kept.letter.paragraphs.at(-1), 'I could start in September.');
  assert.equal(kept.pdfStale, true, 'the PDF is of the text before the edit, and says so');
  assert.equal(kept.pdf.dataUrl, before.pdf.dataUrl);

  // Settings › Letters › PDF (and a fill attaching it) get the text as it is now, laid out by the background.
  const got = await h.bg((id) => globalThis.JTFBackground.handlers['jtf:letter-pdf']({ id }), kept.id);
  assert.notEqual(got.dataUrl, before.pdf.dataUrl);
  const text = await h.bg(async (url) => (await globalThis.JTF.doctext.fromDataUrl(url)).text, got.dataUrl);
  assert.match(text.replace(/\s+/g, ' '), /I could start in September\./);
  const relaid = await saved('laid out');
  assert.equal(relaid.pdf.dataUrl, got.dataUrl, 'and saved, so it is laid out once');

  // Opened again: the edit is there, and the PDF is laid out from it and saved.
  studio = await open();
  assert.match(await studio.call(() => document.querySelector('#body').value), /I could start in September\.$/);
  const fresh = await saved('laid out');
  assert.notEqual(fresh.pdf.dataUrl, before.pdf.dataUrl);
  await studio.close();
  await apply.close();
});

test('studio: a posting that says little is written for anyway, with the employer’s own page read beside it', async () => {
  const page = await h.open('letters/thin-posting.html');
  // The model calls three sentences about the firm "not a job description": the page's own posting is one anyway.
  ai.judge.posting = false;
  const from = ai.calls.length;
  const studio = await h.extPage(`studio/studio.html?tab=${await h.tabId(page)}`);
  try {
    await until(
      studio.call,
      () => !document.querySelector('#editor').hidden || !document.querySelector('#error').hidden,
      null,
      30000,
    );
    assert.equal(await studio.call(() => document.querySelector('#error').hidden), true);
    const card = await studio.call(() => ({
      title: document.querySelector('.job-title').textContent,
      more: document.querySelector('.job-more') && document.querySelector('.job-more').textContent,
      link: document.querySelector('.job-more a') && document.querySelector('.job-more a').href,
      web: document.querySelector('#job-web').hidden,
    }));
    assert.equal(card.title, 'Intern, London');
    assert.match(card.more, /The posting says little about the work \(\d+ words\), so the letter also draws on:/);
    assert.match(card.more, /Early careers \| Acme Capital/);
    assert.match(card.link, /letters\/early-careers\.html$/);
    assert.equal(card.web, true, 'the custom provider can’t search the web: no button');
    // The model read the early-careers page beside the posting, and so did the letter's writer.
    const mine = ai.calls.slice(from);
    const analyse = mine.find((c) => /extract facts from a job posting/.test(c.json.messages[0].content));
    assert.match(
      analyse.json.messages[1].content,
      /MORE ABOUT THE JOB[\s\S]*Our internships put students in a deal team/,
    );
    const letter = mine.find((c) => /write job application cover letters/.test(c.json.messages[0].content));
    assert.match(letter.json.messages[0].content, /use only what <job_posting> and <more_about_the_job> say/);
    assert.match(letter.json.messages[1].content, /MORE ABOUT THE JOB/);
  } finally {
    ai.judge.posting = true;
    await studio.close();
    await page.close();
  }
});

test('studio: a job that cannot be found asks for the description', async () => {
  const page = await h.open('signup.html');
  const studio = await h.extPage(`studio/studio.html?tab=${await h.tabId(page)}`);
  await until(studio.call, () => !document.querySelector('#job-manual').hidden, null, 30000);
  const text = await studio.call(() => document.querySelector('#job-body').textContent);
  assert.match(text, /couldn’t find the description/);
  // Pasting it carries on with the letter.
  await studio.call(() => {
    document.querySelector('#job-manual-text').value =
      'Acme Capital is hiring an Operations Analyst in London to reconcile trades, investigate breaks with the trading desks and automate manual checks with Python. We look for attention to detail, data quality, Python or SQL, and clear communication with traders and engineers. The programme starts in September 2027 and includes training in our London office, with mentoring from senior analysts and a project you present at the end of the first year.';
    document.querySelector('#job-manual-use').click();
  });
  await until(studio.call, () => !document.querySelector('#editor').hidden, null, 30000);
  assert.match(await studio.call(() => document.querySelector('#job-verdict').textContent), /Your description/);
  await studio.close();
  await page.close();
});

test('studio: a rejected key is explained, and Try again carries on once it works', async () => {
  const apply = await h.open('letters/apply.html?try=again');
  const studio = await h.extPage(`studio/studio.html?tab=${await h.tabId(apply)}`);
  ai.fail.status = 401;
  try {
    // The job is found without the AI (the letter from the first test is declined); the first AI
    // call, reading the posting, fails.
    await until(studio.call, () => !!document.querySelector('#previous'), null, 30000);
    await studio.call(() =>
      [...document.querySelectorAll('#previous button')].find((b) => b.textContent === 'Write a new one').click(),
    );
    await until(studio.call, () => !document.querySelector('#error').hidden, null, 30000);
    assert.match(await studio.call(() => document.querySelector('#error').textContent), /rejected the API key/);
    assert.equal(await studio.call(() => document.querySelector('#retry').hidden), false);
    assert.equal(await studio.call(() => document.querySelector('#editor').hidden), true, 'no letter without the AI');
  } finally {
    ai.fail.status = 0;
  }
  await studio.call(() => document.querySelector('#retry').click());
  await until(studio.call, () => !document.querySelector('#editor').hidden, null, 30000);
  assert.equal(await studio.call(() => document.querySelector('#error').hidden), true);
  assert.match(await studio.call(() => document.querySelector('#body').value), /Acme Capital/);
  await studio.close();
  await apply.close();
});

test('studio: while the letter is written, a line says what the model is doing and how far it is', async () => {
  let release;
  ai.gate.half = new Promise((resolve) => (release = resolve));
  // Streamed, as OpenRouter's replies are: the client knows it by its address.
  const at = `http://127.0.0.1:${ai.server.address().port}`;
  const use = (baseUrl) => h.bg((url) => globalThis.JTF.store.saveAiSettings({ baseUrl: url }), baseUrl);
  await use(`${at}/openrouter.ai`);
  const apply = await h.open('letters/apply.html?doing=now');
  const studio = await h.extPage(`studio/studio.html?tab=${await h.tabId(apply)}`);
  const line = () => studio.call(() => document.querySelector('#doing').textContent);
  try {
    await until(studio.call, () => !!document.querySelector('#previous'), null, 30000);
    await studio.call(() =>
      [...document.querySelectorAll('#previous button')].find((b) => b.textContent === 'Write a new one').click(),
    );
    await until(async () => /^mock is writing: [\d,]+ characters so far$/.test(await line()), null, null, 30000);
    assert.equal(await studio.call(() => document.querySelector('#editor').hidden), true, 'half a letter is no letter');
    release();
    await until(studio.call, () => !document.querySelector('#editor').hidden, null, 30000);
    assert.match(await studio.call(() => document.querySelector('#body').value), /40,000 trades/);
    await until(async () => (await line()) === '', null, null, 5000);
    const asked = ai.calls.filter((c) => /^\/openrouter/.test(c.path));
    assert.ok(asked.length && asked.every((c) => c.json.stream), 'streamed');
  } finally {
    ai.gate.half = null;
    release();
    await use(`${at}/v1`);
    await studio.close();
    await apply.close();
  }
});

test('studio: the CV can be tailored while the letter is still being written, and is saved with it', async () => {
  // No CV was tailored for this job yet: the new letter would keep it.
  await h.bg(async () => {
    const { store } = globalThis.JTF;
    for (const { id } of await store.getLetters()) await store.saveLetter({ id, cv: null, useCv: false });
  });
  let release;
  ai.gate.letter = new Promise((resolve) => (release = resolve));
  const apply = await h.open('letters/apply.html?cv=meanwhile');
  const studio = await h.extPage(`studio/studio.html?tab=${await h.tabId(apply)}`);
  const call = studio.call;
  try {
    await until(call, () => !!document.querySelector('#previous'), null, 30000);
    await call(() =>
      [...document.querySelectorAll('#previous button')].find((b) => b.textContent === 'Write a new one').click(),
    );
    // Once the job is read, the CV card is there: no need to wait for the letter.
    await until(call, () => !document.querySelector('#cv-card').hidden, null, 30000);
    assert.equal(await call(() => document.querySelector('#editor').hidden), true, 'the letter is still being written');
    await call(() => document.querySelector('#cv-make').click());
    await until(call, () => !document.querySelector('#cv-result').hidden, null, 20000);
    assert.equal(await call(() => document.querySelector('#editor').hidden), true, 'the CV came first');
    assert.equal(await call(() => document.querySelector('#tab-cv').getAttribute('aria-selected')), 'true');
    assert.equal(await call(() => document.querySelector('#stop').hidden), false, 'the letter carries on');

    release();
    await until(call, () => !document.querySelector('#editor').hidden, null, 30000);
    assert.equal(await call(() => document.querySelector('#error').hidden), true);
    // The letter's save, just after it is shown, took the CV made while it was written.
    const saved = await until(h.bg, async () => {
      const latest = (await globalThis.JTF.store.getLetters())[0];
      return latest && /cv=meanwhile/.test(latest.url) ? latest : null;
    });
    assert.ok(saved.cv && saved.cv.name === 'ada_lovelace_cv_acme_capital.pdf', JSON.stringify(saved.cv));
    assert.equal(saved.useCv, false, 'uploaded only once you choose it');
  } finally {
    ai.gate.letter = null;
    if (release) release();
    await studio.close();
    await apply.close();
  }
});

test('job context: the job page a tab showed before is remembered, also in tabs it opens', async () => {
  const page = await h.open('letters/posting.html');
  const posting = page.url();
  // An application site that drops the job from its address.
  await page.goto(h.url('signup.html'));
  const trail = async (p) => (await h.handler('jtf:job-context', p)).trail || [];
  await until(async () => (await trail(page)).some((t) => t.url === posting), null, null, 10000);
  const first = (await trail(page))[0];
  assert.equal(first.url, posting);
  assert.ok(first.at <= Date.now());
  assert.ok(!(await trail(page)).some((t) => /signup/.test(t.url)), 'the page itself is left out');

  // "Apply" opening the form in a new tab: it starts with its opener's trail.
  const child = await h.bg(
    async ([url, opener]) => (await globalThis.JTF.api.tabs.create({ url, openerTabId: opener, active: false })).id,
    [h.url('signup.html?step=2'), await h.tabId(page)],
  );
  const childTrail = () =>
    h.bg(async (id) => (await globalThis.JTFBackground.handlers['jtf:job-context']({ tabId: id }, {})).trail, child);
  await until(
    async () => ((await childTrail().catch(() => [])) || []).some((t) => t.url === posting),
    null,
    null,
    15000,
  );
  await h.bg((id) => globalThis.JTF.api.tabs.remove(id), child);
  await page.close();
});

// The address is read in the page, where Firefox's URL is the page's and its parameters can't be iterated: Quick apply
// stopped at "qp.keys() is not iterable" on career2.successfactors.eu/portalcareer?_s.crb=….
test('job context: a SuccessFactors application at its session-only address names its job', async () => {
  const page = await h.open('portalcareer?_s.crb=7j2Y4LTYZ7WKSuG1ThSmI5W%252fuaXRnR0yOePlnyxnRQ4%253d', SF_HOST);
  const context = await h.handler('jtf:job-context', page);
  assert.equal(context.error, undefined);
  assert.deepEqual(context.ats, {
    name: 'successfactors',
    company: 'MoodysProd',
    jobId: '15437',
    stage: 'application',
  });
  await page.close();
});

test('settings: example letters are read from PDFs and the company they were for is noted', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const lines = [
    'Dear Contoso Recruitment Team,',
    'I am applying for the Summer Internship in Leeds. I am a second-year Mathematics student at the',
    'University of Leeds. Last summer I built a stock tool for a food bank that matches donations',
    'against its stock list each night and flags anything that went missing between delivery and shelf.',
    'The volunteers now spend twenty minutes on the stock check instead of two hours, and the tool has',
    'run every night since without anyone looking after it. I would welcome the chance to bring the same',
    'care to your operations team next summer, where getting the details right matters every day.',
    'Thank you for considering my application.',
    'Yours sincerely,',
    'Ada Lovelace',
  ];
  lines.forEach((line, i) => page.drawText(line, { x: 60, y: 780 - i * 16, size: 11, font }));
  const bytes = Buffer.from(await doc.save());

  const settings = await h.extPage('options/options.html#letters');
  await until(settings.call, () => !!document.querySelector('input[type=file][accept*=".pdf"][multiple]'));
  await settings.call(async (b64) => {
    const input = document.querySelector('input[type=file][accept*=".pdf"][multiple]');
    const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([data], 'contoso_letter.pdf', { type: 'application/pdf' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
  }, bytes.toString('base64'));
  const row = await until(settings.call, () => {
    const cells = [...document.querySelectorAll('td')].map((td) => td.textContent);
    return cells.includes('contoso_letter.pdf') && cells.join(' | ');
  });
  assert.match(row, /contoso_letter\.pdf \| \d+ words \| Contoso/);
  const kit = await h.bg(async () => {
    const { store } = globalThis.JTF;
    return store.getKit((await store.getActive()).profile.id);
  });
  const sample = kit.samples.find((x) => x.name === 'contoso_letter.pdf');
  assert.match(sample.text, /food bank that matches donations/);
  await settings.close();
});

test('settings: Claude, OpenRouter and DeepSeek each keep their own key and model, picked from a list that says what each is for', async () => {
  const before = await h.bg(async () => {
    const { store } = globalThis.JTF;
    return { settings: (await store.getSettings()).ai, keys: await store.getAiKeys() };
  });
  try {
    const settings = await h.extPage('options/options.html#letters');
    await until(settings.call, () => !!document.querySelector('select[name=ai-provider]'));
    const type = (name, value) =>
      settings.call(
        ([n, v]) => {
          const input = document.querySelector(`[name=${n}]`);
          input.value = v;
          input.dispatchEvent(new Event('change'));
        },
        [name, value],
      );
    const read = () =>
      settings.call(() => {
        const box = document.querySelector('[name=ai-model]');
        const choice = document.querySelector('[name=ai-model-choice]');
        return {
          providers: Array.from(document.querySelector('[name=ai-provider]').options, (o) => o.value),
          key: document.querySelector('[name=ai-key]').value,
          choice: choice.hidden ? null : choice.value,
          choices: Array.from(choice.options, (o) => o.textContent),
          typed: box.hidden ? null : box.value,
          note: box.closest('label').querySelector('.model-note').textContent,
          saved: document.querySelector('[name=ai-key]').closest('label').querySelector('#ai-keys-saved').textContent,
          backup: document.querySelector('[name=ai-backup-keys]').checked,
          fallback: document.querySelector('[name=ai-fallback]').checked,
          fast: [document.querySelector('[name=ai-fast]')].map((f) => ({
            shown: !f.closest('label').hidden,
            enabled: !f.disabled,
            checked: f.checked,
            note: f.closest('label').nextElementSibling.textContent,
          }))[0],
        };
      });
    assert.equal((await read()).providers[0], 'anthropic', 'Claude comes first');
    await type('ai-provider', 'openrouter');
    await type('ai-key', 'sk-or-e2e');
    let now = await read();
    assert.deepEqual(now.choices, [
      'DeepSeek V4.1 Flash (default)',
      'Claude Sonnet 5.6',
      'Claude Opus 5.6',
      'Claude Haiku 5.5',
      'Claude Fable 5.2',
      'Another model…',
    ]);
    await type('ai-model-choice', 'anthropic/claude-sonnet-5.6');
    now = await read();
    assert.equal(now.typed, null, 'no box to type in for a model from the list');
    assert.match(now.note, /^Recommended: the best letters and answers for the money, about 6¢ a letter\.$/);
    assert.equal(now.fast.shown, false, 'fast mode is Claude’s own');

    await type('ai-provider', 'deepseek');
    await until(async () => (await read()).key === '', null, null, 5000);
    assert.equal((await read()).choice, 'deepseek-flash', 'DeepSeek starts with its own default model');
    await type('ai-key', 'sk-ds-e2e');

    await type('ai-provider', 'anthropic');
    await until(async () => (await read()).key === '', null, null, 5000);
    now = await read();
    assert.equal(now.choice, 'claude-sonnet-5-6');
    assert.match(now.note, /Recommended/);
    assert.deepEqual([now.fast.shown, now.fast.enabled], [true, false], 'Sonnet has no fast mode');
    assert.match(now.fast.note, /Of the current Claude models, only Fable 5\.2 has a fast mode/);
    await type('ai-model-choice', 'claude-opus-5-6');
    now = await read();
    assert.match(now.note, /Anthropic keeps what it’s sent for 30 days/);
    assert.equal(now.fast.enabled, false, 'nor has Opus 5.6');
    await type('ai-model-choice', 'claude-fable-5-2');
    assert.equal((await read()).fast.enabled, true, 'Fable has one');
    await type('ai-key', 'sk-ant-e2e');
    // A model that isn't on the list: "Another model…" opens a box for its id.
    await type('ai-model-choice', '\u0000another');
    now = await read();
    assert.equal(now.typed, '', 'the box opens empty');
    assert.match(now.note, /Any model id/);
    await type('ai-model', 'claude-opus-5-5');
    now = await read();
    assert.deepEqual([now.fast.shown, now.fast.enabled], [true, true], 'Opus 5.5 has one');
    assert.match(now.fast.note, /Test connection says so/);
    await settings.call(() => document.querySelector('[name=ai-fast]').click());
    await until(() => h.bg(async () => (await globalThis.JTF.store.getSettings()).ai.fast === true), null, null, 5000);
    // Back to Sonnet: the switch shows off, but the choice is kept for Opus.
    await type('ai-model-choice', 'claude-sonnet-5-6');
    now = await read();
    assert.deepEqual([now.fast.enabled, now.fast.checked], [false, false]);
    assert.equal(await h.bg(async () => (await globalThis.JTF.store.getSettings()).ai.fast), true);
    await type('ai-model-choice', '\u0000another');
    await type('ai-model', 'claude-opus-5-5');
    assert.deepEqual([(await read()).fast.enabled, (await read()).fast.checked], [true, true]);
    await until(async () => /Claude \(Anthropic\), OpenRouter, DeepSeek/.test((await read()).saved), null, null, 5000);

    await type('ai-provider', 'openrouter');
    await until(async () => (await read()).key === 'sk-or-e2e', null, null, 5000);
    assert.equal((await read()).choice, 'anthropic/claude-sonnet-5.6');
    assert.equal((await read()).backup, true, 'keys are backed up unless switched off');
    assert.equal((await read()).fallback, true);

    // Still there when settings are opened again.
    await settings.close();
    const again = await h.extPage('options/options.html#letters');
    await until(again.call, () => !!document.querySelector('select[name=ai-provider]'));
    assert.equal(await again.call(() => document.querySelector('[name=ai-key]').value), 'sk-or-e2e');
    assert.equal(
      await again.call(() => document.querySelector('[name=ai-model-choice]').value),
      'anthropic/claude-sonnet-5.6',
    );
    await again.close();
    const state = await h.bg(async () => {
      const { store } = globalThis.JTF;
      return { config: await store.aiConfig(), backup: (await store.exportData()).aiKeys };
    });
    assert.equal(state.config.provider, 'openrouter');
    assert.equal(state.config.model, 'anthropic/claude-sonnet-5.6');
    assert.equal(state.config.apiKey, 'sk-or-e2e');
    assert.equal(state.config.fallback.provider, 'anthropic', 'Claude stands in first');
    assert.equal(state.config.fallback.model, 'claude-opus-5-5');
    assert.equal(state.config.fallback.apiKey, 'sk-ant-e2e');
    assert.equal(state.config.fallback.fast, true, 'standing in, Claude Opus keeps its fast mode');
    assert.deepEqual(state.backup, {
      ...before.keys,
      anthropic: 'sk-ant-e2e',
      openrouter: 'sk-or-e2e',
      deepseek: 'sk-ds-e2e',
    });
  } finally {
    await h.bg(async (b) => {
      const { store, api } = globalThis.JTF;
      await api.storage.local.set({ aiKeys: b.keys });
      await store.saveSettings({ ai: b.settings });
    }, before);
  }
});

test('settings: a key in the wrong box, a connection that works or doesn’t, and a model that was replaced', async () => {
  const before = await h.bg(async () => {
    const { store } = globalThis.JTF;
    return { settings: (await store.getSettings()).ai, keys: await store.getAiKeys() };
  });
  const url = `http://127.0.0.1:${ai.server.address().port}/v1`;
  try {
    // As the version before left them: Sonnet 5.5 chosen for Claude, Opus 5.5 for OpenRouter without a key.
    await h.bg(async () => {
      const { store, api } = globalThis.JTF;
      const models = { anthropic: 'claude-sonnet-5-5', openrouter: 'anthropic/claude-opus-5.5' };
      const saved = { provider: 'anthropic', model: models.anthropic, baseUrl: '', models };
      await api.storage.local.set({ aiKeys: { anthropic: 'sk-ant-e2e' } });
      const { settings } = await api.storage.local.get('settings');
      await api.storage.local.set({ settings: { ...settings, ai: saved } });
      return (await store.getSettings()).ai;
    });
    let tab = await h.extPage('options/options.html#letters');
    const call = (...args) => tab.call(...args);
    await until(call, () => !!document.querySelector('select[name=ai-provider]'));
    const read = () =>
      call(() => ({
        provider: document.querySelector('[name=ai-provider]').value,
        model: document.querySelector('[name=ai-model-choice]').value,
        typed: document.querySelector('[name=ai-model]').value,
        key: document.querySelector('[name=ai-key]').value,
        status: document.querySelector('#ai-status').textContent,
        note: document.querySelector('#ai-key-note').textContent,
        moved: Array.from(document.querySelectorAll('#ai-moved p'), (p) => p.textContent.replace(/\s+/g, ' ').trim()),
        shown: !document.querySelector('#ai-moved').hidden,
      }));
    const press = (text) =>
      call((t) => [...document.querySelectorAll('.group button')].find((b) => b.textContent === t).click(), text);
    const settled = (test) => until(async () => test(await read()), null, null, 10000);

    let now = await read();
    assert.equal(now.model, 'claude-sonnet-5-6');
    assert.deepEqual(now.moved, [
      'With Claude (Anthropic) you now use Claude Sonnet 5.6, which took Claude Sonnet 5.5’s place at the same price. Go back to Claude Sonnet 5.5 · OK',
    ]);
    await press('Go back to Claude Sonnet 5.5');
    await settled((x) => !x.shown);
    now = await read();
    assert.deepEqual([now.model, now.typed], ['\u0000another', 'claude-sonnet-5-5']);
    assert.equal(await h.bg(async () => (await globalThis.JTF.store.aiConfig()).model), 'claude-sonnet-5-5');

    // OpenRouter's key pasted, quotes and all, in Claude's box: said at once, and one press puts it right.
    const paste = async (value) => {
      await call(() => document.querySelector('[name=ai-key]').focus());
      await call((v) => {
        const box = document.querySelector('[name=ai-key]');
        box.value = v;
        box.dispatchEvent(new Event('change'));
      }, value);
    };
    await paste(' "sk-or-v1-e2e"\n');
    await settled((x) => /That’s an OpenRouter key/.test(x.note));
    const keys = () => h.bg(() => globalThis.JTF.store.getAiKeys());
    assert.deepEqual(await keys(), { anthropic: 'sk-ant-e2e' }, 'not kept as Claude’s');
    await press('Use it with OpenRouter');
    await settled((x) => x.provider === 'openrouter' && x.status === 'Saved.' && !x.note);
    assert.equal((await read()).key, 'sk-or-v1-e2e');
    assert.deepEqual(await keys(), { anthropic: 'sk-ant-e2e', openrouter: 'sk-or-v1-e2e' });

    // Test connection: a provider that works, and one that turns the key down. Firefox asks whether the letters' material
    // may be sent, and only from a person's own click, which a test's isn't there.
    if (!isFirefox) {
      await h.bg(async (base) => {
        const { store } = globalThis.JTF;
        await store.saveAiSettings({ provider: 'custom', baseUrl: base, model: 'mock' });
        await store.setAiKey('test-key', 'custom');
      }, url);
      await tab.close();
      tab = await h.extPage('options/options.html#letters');
      await until(call, () => !!document.querySelector('select[name=ai-provider]'));
      await press('Test connection');
      await settled((x) => /^Works: mock answered in \d+\.\d s\.$/.test(x.status));
      const sent = ai.calls[ai.calls.length - 1].json;
      assert.equal(sent.response_format.json_schema.strict, true, 'asked the way letters and answers are');
      ai.fail.status = 401;
      await press('Test connection');
      await settled((x) => /rejected the API key/.test(x.status));
    }
    await tab.close();
  } finally {
    ai.fail.status = 0;
    await h.bg(async (b) => {
      const { store, api } = globalThis.JTF;
      await api.storage.local.set({ aiKeys: b.keys });
      await store.saveSettings({ ai: b.settings });
    }, before);
  }
});

test('studio: an edit made during a slow rewrite wins in both the editor and the saved letter', async () => {
  const page = await h.open('letters/apply.html?job=R-1234&rewrite=1');
  const studio = await h.extPage(`studio/studio.html?tab=${await h.tabId(page)}`);
  const call = studio.call;
  let release;
  try {
    await until(
      call,
      () => !!document.querySelector('#previous') || !document.querySelector('#editor').hidden,
      null,
      30000,
    );
    await call(() =>
      [...document.querySelectorAll('#previous button')].find((b) => b.textContent === 'Open it')?.click(),
    );
    await until(call, () => !document.querySelector('#editor').hidden, null, 30000);
    const count = () =>
      ai.calls.filter((c) => /write job application cover letters/.test(c.json.messages?.[0]?.content)).length;
    const before = count();
    ai.gate.letter = new Promise((resolve) => (release = resolve));
    await call(() => document.querySelector('#rewrite').click());
    await until(async () => count() > before, null, null, 10000);
    const edit = 'I would like to explain this in person.';
    await call((text) => {
      const box = document.querySelector('#body');
      box.value += '\n\n' + text;
      box.dispatchEvent(new Event('input'));
    }, edit);
    release();
    await until(call, () => document.querySelector('#stop').hidden, null, 10000);
    assert.ok((await call(() => document.querySelector('#body').value)).endsWith(edit));
    await until(
      h.bg,
      async (text) =>
        (await globalThis.JTF.store.getLetters()).some((l) => l.letter.paragraphs.at(-1) === text && !l.pdfStale),
      edit,
      10000,
    );
  } finally {
    if (release) release();
    ai.gate.letter = null;
    await studio.close();
    await page.close();
  }
});
