// The letter studio over a letter's life, end to end with a scripted AI: a saved letter opened again with the CV tailored
// beside it, a job that turns out to be another one, "Try again" from where it stopped, and a letter that couldn't be
// shortened. The rule they all keep: what was written for one job is only ever used for that one, and nothing paid for
// is thrown away.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { PROFILE, launch, until } from './harness.mjs';
import { gatedAi } from './ai-gate.mjs';
import { TAILORED_CV } from './mock-ai.mjs';

const USUAL = 'ada_cv.pdf';
const TAILORED = 'ada_lovelace_cv_acme_capital.pdf';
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
const CV = {
  ...TAILORED_CV,
  changes: [{ where: 'Analytical Engines Inc', what: '“reconciliation tool” → “trade reconciliation tool”', why: '' }],
};
const GLOBEX = `Globex Bank is hiring a Graduate Trader in London. ${'You will price rates products, quote clients and manage risk with the desk every day, learning from senior traders. '.repeat(8)}`;
const ACME = `Acme Capital is hiring an Operations Analyst in London. ${'You will reconcile trades across three desks, investigate breaks before they cause losses, and automate the checks the team runs every morning. '.repeat(8)}`;

let h;
let ai;
const replies = {};

/** What the posting in a prompt is for: Globex's trader, or Acme's analyst. */
function analyse(prompt, job) {
  Object.assign(
    job,
    /Globex/.test(prompt)
      ? { company: 'Globex Bank', role: 'Graduate Trader' }
      : { company: 'Acme Capital', role: 'Operations Analyst' },
  );
  return { ...job, location: 'London', keywords: ['Python'], requirements: [], isPosting: true };
}

before(async () => {
  h = await launch();
  ai = await gatedAi({ replies });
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
});

after(async () => {
  await h.close();
  await ai.close();
});

// Each test starts with nothing open or written, and an AI that answers.
let open = [];
beforeEach(async () => {
  for (const key of Object.keys(ai.rules)) delete ai.rules[key];
  for (const key of Object.keys(replies)) delete replies[key];
  Object.assign(replies, { analyse, cv: CV });
  for (const page of open) await page.close().catch(() => {});
  open = [];
  await h.bg(async () => {
    const { store, api } = globalThis.JTF;
    await store.clearQuickApply();
    await api.storage.local.set({ letters: [] });
  });
});

async function application(file = 'letters/apply.html?job=R-1234') {
  const page = await h.open(file);
  open.push(page);
  return page;
}
const files = (page, sel) => page.$eval(sel, (el) => Array.from(el.files || []).map((f) => f.name));
const letters = () =>
  h.bg(async () =>
    (await globalThis.JTF.store.getLetters()).map((l) => ({
      id: l.id,
      company: l.posting.company,
      useCv: !!l.useCv,
      cv: l.cv ? l.cv.name : '',
      text: l.text,
    })),
  );

/** The letter studio for an application, with what a person does there. */
async function studio(page) {
  const { page: tab, call } = await h.extPage(`studio/studio.html?tab=${await h.tabId(page)}`);
  open.push(tab);
  const click = (sel) => call((sel) => document.querySelector(sel).click(), sel);
  const text = (sel) =>
    call((sel) => {
      const el = document.querySelector(sel);
      return !el || el.hidden || el.closest('[hidden]') ? '' : el.textContent;
    }, sel);
  const error = () => text('#error');
  const s = {
    call,
    click,
    text,
    error,
    close: () => tab.close(),
    letter: () =>
      call(() =>
        document.querySelector('#editor').hidden
          ? ''
          : `${document.querySelector('#salutation').value}\n${document.querySelector('#body').value}`,
      ),
    /** The letter's run over: its last step done, or a message saying why not. */
    ended: () =>
      until(
        call,
        () =>
          document.querySelector('#stop').hidden &&
          (!document.querySelector('#error').hidden ||
            /done|warn/.test(document.querySelector('[data-step="pdf"]')?.dataset.state)),
        null,
        40000,
      ),
    previous: async (label) => {
      await until(call, () => !!document.querySelector('#previous'), null, 30000);
      await call(
        (label) =>
          [...document.querySelectorAll('#previous button')].find((b) => b.textContent.includes(label)).click(),
        label,
      );
    },
    tailor: async () => {
      await until(call, () => !document.querySelector('#cv-card').hidden, null, 30000);
      await click('#cv-make');
      await until(call, () => !document.querySelector('#cv-result').hidden, null, 30000);
    },
    /** The box "Upload this CV for this application": what it says, or set to `on`. */
    ticked: () =>
      call(() => !document.querySelector('#cv-use-wrap').hidden && document.querySelector('#cv-use').checked),
    tick: (on) =>
      call((on) => {
        const box = document.querySelector('#cv-use');
        if (box.checked !== on) box.click();
      }, on),
    paste: async (text) => {
      await click('#job-change');
      await call((text) => (document.querySelector('#job-manual-text').value = text), text);
      await click('#job-manual-use');
    },
    use: async () => {
      await click('#use');
      await until(call, () => /Attached|Saved|Draft|Not/.test(document.querySelector('#use-status').textContent));
      return text('#use-status');
    },
  };
  return s;
}
/** A letter written for the application, with a CV tailored beside it that is to go in. */
async function writtenWithCv(page) {
  const s = await studio(page);
  await s.ended();
  assert.equal(await s.error(), '');
  await s.tailor();
  await s.tick(true);
  await until(async () => (await letters())[0]?.useCv, null, null, 10000);
  return s;
}

/* ---------------------------------------------------------------- opened again */

test('a saved letter opened again brings the CV tailored beside it, and “Use for this application” puts both in', async () => {
  const page = await application();
  await (await writtenWithCv(page)).close();
  const again = await studio(page);
  await again.previous('Open it');
  await until(again.letter);
  assert.equal(await again.ticked(), true);
  assert.match(await again.text('#cv-changes'), /trade reconciliation tool/);
  await until(again.call, () => document.querySelector('#tab-cv').hidden === false);
  assert.match(await again.use(), /^Attached/);
  assert.deepEqual(await files(page, '#resume'), [TAILORED]);
  assert.deepEqual(
    (await letters()).map((l) => [l.useCv, l.cv]),
    [[true, TAILORED]],
  );
  // The next step's fill, and the page loaded again.
  await page.reload();
  await h.fill(page);
  assert.deepEqual(await files(page, '#resume'), [TAILORED]);
  // Not this time: said with its box, and only then.
  await again.tick(false);
  await until(async () => !(await letters())[0].useCv);
  assert.equal((await letters())[0].cv, TAILORED, 'kept, to be ticked again');
});

test('a new letter for the same job keeps the CV already tailored for it', async () => {
  const page = await application();
  await (await writtenWithCv(page)).close();
  const again = await studio(page);
  await again.previous('Write a new one');
  await until(again.letter, null, null, 40000);
  await again.ended();
  assert.equal(await again.ticked(), true);
  assert.match(await again.use(), /^Attached/);
  assert.deepEqual(await files(page, '#resume'), [TAILORED]);
  assert.equal(ai.count('cv') >= 1, true);
});

test('a letter written in the studio after Quick apply’s takes its place', async () => {
  const page = await application();
  assert.equal((await h.handler('jtf:quick-start', page)).error, undefined);
  await until(
    h.bg,
    async (id) => /^(done|error)$/.test(((await globalThis.JTF.store.getQuickStatus(id)) || {}).state),
    await h.tabId(page),
    60000,
  );
  const again = await studio(page);
  await again.previous('Write a new one');
  await until(again.letter, null, null, 40000);
  await again.ended();
  await again.call(() => {
    const body = document.querySelector('#body');
    body.value = body.value.replace('Thank you', 'Many thanks');
    body.dispatchEvent(new Event('input'));
  });
  assert.match(await again.use(), /^Attached/);
  assert.match(await page.$eval('#cover-text', (el) => el.value), /Many thanks/);
  assert.deepEqual(await files(page, '#resume'), [TAILORED]);
});

/* ---------------------------------------------------------------- another job */

test('another job pasted: the letter is a new one, and the CV tailored to the last job goes nowhere near it', async () => {
  const page = await application();
  const s = await writtenWithCv(page);
  await s.use();
  assert.deepEqual(await files(page, '#resume'), [TAILORED]);
  const [acme] = await letters();
  await page.reload();
  await s.paste(GLOBEX);
  await until(async () => /Globex Bank/.test(await s.letter()), null, null, 40000);
  await s.ended();
  assert.equal(await s.text('#cv-result'), '');
  assert.equal(await s.ticked(), false);
  assert.match(
    await s.text('#cv-note'),
    /tailored CV was for “Operations Analyst at Acme Capital”: tailor it again for “Graduate Trader at Globex Bank”/,
  );
  // Two letters now, the first as it was.
  await until(async () => (await letters()).length === 2);
  const [globex, before] = await letters();
  assert.deepEqual([globex.company, globex.useCv, globex.cv], ['Globex Bank', false, '']);
  assert.deepEqual([before.id, before.text, before.cv], [acme.id, acme.text, acme.cv]);
  // The first isn't this application's any more, used on it or not.
  await h.fill(page);
  assert.deepEqual(await files(page, '#resume'), [USUAL]);
  assert.doesNotMatch(await page.$eval('#cover-text', (el) => el.value), /Acme/);
  await page.reload();
  assert.match(await s.use(), /^Attached/);
  assert.match(await page.$eval('#cover-text', (el) => el.value), /Globex Bank/);
  assert.deepEqual(await files(page, '#resume'), []);
  // Tailored again, it is this one's.
  await s.tailor();
  assert.equal(await s.text('#cv-note'), '');
  await s.tick(true);
  await until(async () => (await letters())[0].useCv);
  assert.equal((await letters())[0].cv, 'ada_lovelace_cv_globex_bank.pdf');
});

test('the same job pasted whole: its letter is written again in place, and keeps its tailored CV', async () => {
  const page = await application();
  const s = await writtenWithCv(page);
  await s.use();
  const [before] = await letters();
  const wrote = ai.count('letter');
  await s.paste(ACME);
  await until(async () => ai.count('letter') > wrote && !!(await s.letter()), null, null, 40000);
  await s.ended();
  assert.equal(await s.ticked(), true);
  assert.equal(await s.text('#cv-note'), '');
  await until(async () => (await letters())[0].useCv);
  assert.deepEqual(
    (await letters()).map((l) => [l.id, l.useCv, l.cv]),
    [[before.id, true, TAILORED]],
  );
  await page.reload();
  await h.fill(page);
  assert.deepEqual(await files(page, '#resume'), [TAILORED], 'still this application’s');
});

test('an address with no job on it leaves the letter there is as it was', async () => {
  const page = await application();
  const s = await studio(page);
  await s.ended();
  await s.paste(h.url('letters/enquiry.html', 'brochures.localhost'));
  await until(() => s.text('#job-manual-error'), null, null, 30000);
  assert.match(await s.letter(), /Acme Capital/);
  await s.call(() => {
    const body = document.querySelector('#body');
    body.value = body.value.replace('Thank you', 'Many thanks');
    body.dispatchEvent(new Event('input'));
  });
  await until(async () => /Many thanks/.test((await letters())[0].text), null, null, 10000);
  assert.equal((await letters())[0].company, 'Acme Capital');
});

/* ---------------------------------------------------------------- Try again */

test('reading the pasted job fails: “Try again” reads that job, not the last one', async () => {
  const page = await application();
  const s = await studio(page);
  await s.ended();
  await s.use();
  ai.rules.analyse = { status: 401, times: 1 };
  const [read, wrote] = [ai.count('analyse'), ai.count('letter')];
  await s.paste(GLOBEX);
  await until(s.error, null, null, 30000);
  // The person said the last one was for the wrong job: it doesn't go into this application meanwhile.
  await page.reload();
  await h.fill(page);
  assert.doesNotMatch(await page.$eval('#cover-text', (el) => el.value), /Acme/);
  assert.equal(await s.letter(), '');
  await s.click('#retry');
  await until(async () => !!(await s.letter()), null, null, 40000);
  assert.deepEqual([ai.count('analyse') > read, ai.count('letter') > wrote], [true, true]);
  assert.match(await s.letter(), /^Dear Globex Bank/);
  // (Kept a moment after it is shown.)
  assert.ok(await until(async () => (await letters())[0].company === 'Globex Bank', null, null, 10000));
});

test('a text refused as no job description is refused again by “Try again”, and nothing is written from it', async () => {
  replies.analyse = { company: '', role: '', isPosting: false };
  const page = await application('letters/opportunities.html');
  const s = await studio(page);
  await until(s.error, null, null, 40000);
  assert.match(await s.error(), /doesn’t read like a job description/);
  const wrote = ai.count('letter');
  await s.click('#retry');
  await until(async () => (await s.error()) || (await s.letter()), null, null, 30000);
  assert.match(await s.error(), /doesn’t read like a job description/);
  assert.equal(ai.count('letter'), wrote);
  assert.deepEqual(await letters(), []);
});

/* ---------------------------------------------------------------- too long for its page */

const more =
  'At Babbage Labs I wrote data quality tests for the settlement pipeline in SQL and explained breaks to traders and engineers every morning, so clear communication about what went wrong is part of how I work. ';
/** A letter that runs over its page, until it is asked for a shorter one. */
const long = (prompt, job) => ({
  salutation: `Dear ${job.company} Recruitment Team,`,
  paragraphs: [
    `I am applying for the ${job.role} at ${job.company}. I am a Senior Engineer at Analytical Engines Inc.`,
    ...(/runs over one page/.test(prompt) ? [more.trim()] : Array.from({ length: 6 }, () => more.repeat(4).trim())),
    `I would welcome the chance to join ${job.company}. Thank you for considering my application.`,
  ],
  closing: 'Yours sincerely,',
});

test('a letter that couldn’t be shortened is shown as it is, and “Try again” only shortens it', async () => {
  replies.letter = long;
  ai.rules.letter = { status: 402, when: 'runs over one page', times: 1 };
  const page = await application();
  const s = await studio(page);
  await until(s.error, null, null, 60000);
  assert.match(await s.error(), /over one page, and it couldn’t be shortened: .*credit/);
  assert.match(await s.letter(), /settlement pipeline/);
  assert.match(await s.text('#checks'), /Runs over one page/);
  assert.equal((await letters()).length, 1, 'saved, as it is');
  const [id] = (await letters()).map((l) => l.id);
  const wrote = ai.count('letter');
  await s.click('#retry');
  await until(async () => /Fits on one page/.test(await s.text('#checks')), null, null, 40000);
  assert.equal(ai.count('letter'), wrote + 1);
  assert.deepEqual(
    (await letters()).map((l) => l.id),
    [id],
  );
});

test('Quick apply puts a letter in that it couldn’t shorten, says so, and writes no second one', async () => {
  replies.letter = long;
  ai.rules.letter = { status: 402, when: 'runs over one page' };
  const page = await application('letters/apply-full.html?job=R-1234');
  const [wrote, asked] = [ai.count('letter'), ai.seen('letter')];
  await h.handler('jtf:quick-start', page);
  const done = await until(
    h.bg,
    async (id) => {
      const s = await globalThis.JTF.store.getQuickStatus(id);
      return s && /^(done|error)$/.test(s.state) && s;
    },
    await h.tabId(page),
    60000,
  );
  assert.equal(done.state, 'done', done.message);
  assert.match(done.message, /over one page/);
  assert.deepEqual(await files(page, '#cover'), ['ada_lovelace_cover_letter_acme_capital.pdf']);
  // (Its drafts, and one request to shorten the last.)
  assert.equal(ai.seen('letter') - asked, ai.count('letter') - wrote + 1);
});

/* ---------------------------------------------------------------- what a letter rests on */

test('Quick apply says a paragraph rests on words found nowhere, and the saved letter keeps saying it', async () => {
  const claim = 'Led the retail research team at Finch & Partners';
  replies.letter = (prompt, job) => ({
    salutation: `Dear ${job.company} Recruitment Team,`,
    paragraphs: [
      { text: `I am applying for the ${job.role} at ${job.company}.`, evidence: [], posting: [] },
      {
        text: more.trim(),
        evidence: [claim],
        posting: [],
      },
      { text: `I would welcome the chance to join ${job.company}.`, evidence: [], posting: [] },
    ],
    closing: 'Yours sincerely,',
  });
  const page = await application('letters/apply-full.html?job=R-1234');
  await h.handler('jtf:quick-start', page);
  const done = await until(
    h.bg,
    async (id) => {
      const s = await globalThis.JTF.store.getQuickStatus(id);
      return s && /^(done|error)$/.test(s.state) && s;
    },
    await h.tabId(page),
    60000,
  );
  assert.match(done.message, /Finch & Partners/);
  assert.match(await h.bg(async () => (await globalThis.JTF.store.getQuickResults())[0].note), /Finch & Partners/);
  const s = await studio(page);
  await s.previous('Open it');
  await until(s.letter);
  assert.match(await s.text('#checks'), /Check paragraph 2 is true.*Finch & Partners/);
});
