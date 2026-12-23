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
import { churnOf, openRecorded, steady, withJob } from './churn.mjs';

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

/** What the run's card says once it has ended (Quick apply that finds no job stops at once: its fill is still going). */
function ended(tab, mode) {
  return until(
    h.bg,
    async ([tabId, kind]) => {
      const quick = kind === 'quick' ? await globalThis.JTF.store.getQuickStatus() : null;
      const run = await globalThis.JTFBackground.runStatus(tabId);
      if (run && run.kind === kind && run.state !== 'running') return { ...run, quick };
      const over = quick && quick.state === 'error' && quick.tabId === tabId && quick.first;
      return over ? { state: 'stopped', quick } : null;
    },
    [tab, mode],
    60000,
  );
}

/** Press a button on a fixture and wait for its run to end. */
async function done(file, mode, host, { job = true } = {}) {
  const page = await openRecorded(h, file, host);
  if (mode === 'quick' && job) await withJob(page);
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

test(
  'quick apply that stops, the usual CV put in by its button: the boxes the CV parse emptied are put back',
  only,
  async () => {
    const { page, run } = await done('cv-parse.html', 'quick', undefined, { job: false });
    assert.match(run.quick.message, /couldn’t find this job’s description/);
    assert.equal(await page.$eval('#resume', (el) => el.files.length), 0, 'the usual CV isn’t put in unasked');
    const put = await h.handler('jtf:card', page, { press: 'usual' });
    assert.equal(put.error, undefined);
    await page.waitForFunction(() => document.getElementById('status').textContent === 'Done');
    await page.waitForFunction(
      () => ['first', 'last', 'email', 'city'].every((id) => document.getElementById(id).value),
      null,
      { timeout: 8000 },
    );
    assert.equal(await value(page, '#email'), 'ada@example.com');
    assert.equal(await page.$eval('#resume', (el) => el.files[0].name), 'ada_cv.pdf');
    await page.close();
  },
);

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

/* ---------------------------------------------------- one pass, sure of itself */

const ICIMS = 'jobs/93127/summer-2027-software-engineer-intern/candidate';
// What each form asks the AI: lists opened once to read what they offer, and once for its answer. `min`: how many
// controls the run fills, so a run that does nothing isn't steady for it.
const FORMS = {
  fill: [
    ['greenhouse.html', { min: 12 }],
    ['ashby.html', { min: 12 }],
    ['lever.html', { min: 6 }],
    ['greenhouse-remix.html', { min: 10, asked: [/^question_100[78]$/, /^offices$/], turns: 9 }],
    // Its lists are known from what the board keeps about them: none is opened just to be read.
    ['greenhouse-remix.html?data', { min: 10, turns: 9 }],
    ['workday-experience.html', { min: 10 }],
    ['workday-prompts.html', { min: 10, asked: [/^language-/], turns: 5 }],
    // The site puts in what it read from the CV, wrong, and your answers go over it once.
    // (The country of a job in “London” is the AI's to say. The page goes down for that job's entry, again when the CV
    // has had the site draw the form anew, for the AI's answers, and for the State its Country then asks for.)
    [
      ICIMS,
      {
        min: 8,
        host: 'globalcampus-acme.icims.com',
        except: [/\.AddressCountry$/, /\.Major$/],
        asked: [/^-2_WorkExperienceFields\.Country/, /^— Type to Search —/],
        turns: 7,
      },
    ],
    ['lib-mui.html', { min: 12, asked: [/^locations$/, /^teams$/] }],
    ['lib-antd.html', { min: 12, asked: [/^apply_offices$/] }],
    ['lib-headless.html', { min: 4, asked: [/^headlessui-/] }],
    ['cv-parse.html', { min: 4 }],
  ],
  quick: [
    ['greenhouse.html', { min: 12 }],
    ['ashby.html', { min: 12 }],
    ['workday-experience.html', { min: 10 }],
    ['lib-mui.html', { min: 12, asked: [/^locations$/, /^teams$/] }],
  ],
  auto: [
    ['greenhouse.html', { min: 12 }],
    ['ashby.html', { min: 12 }],
    ['workday-experience.html', { min: 10 }],
  ],
};

for (const [mode, forms] of Object.entries(FORMS))
  for (const [file, { host, min, ...allowed }] of forms)
    test(`${mode} ${host || file}: every box is answered once, every list opened once`, only, async () => {
      const { page } = await done(file, mode, host);
      const churn = await churnOf(page);
      steady(churn, allowed);
      const filled = Object.values(churn.controls).filter((c) => c.shown.length || c.opens || c.outlines).length;
      assert.ok(filled >= min, `${filled} controls filled`);
      await page.waitForFunction(() => scrollY === 0, null, { timeout: 3000 }); // where you had it
      await page.close();
    });

// Two education entries, as nine live Greenhouse forms had them: the school your profile names or the list's "Other",
// never what the AI would sooner pick ("Aalborg University", the first of the hundred the list opens on).
const STUDENT = {
  education: [
    {
      school: 'University College London',
      degree: 'BSc',
      field: 'Economics',
      gpa: '2:1',
      location: 'London',
      startDate: '2024-09',
      endDate: '2027-06',
    },
    {
      school: 'Highbury Grove School',
      degree: 'A-levels',
      field: 'Mathematics, Economics',
      gpa: 'A*A',
      location: 'London',
      startDate: '2022-09',
      endDate: '2024-06',
    },
  ],
  address: { city: 'London', state: '', country: 'United Kingdom', line1: '1 High St', postalCode: 'N1 1AA' },
};

// RBC's form comes with the United States chosen, asks for another country's fields once you choose it, and loses what
// went in before they came. Molson Coors' comes with none, and says it is asking with a loader over the page.
// Every Phenom form saves itself a moment after a box is changed, by a timer its email box doesn't start again.
for (const late of ['?late=1800', '?static', '?blank', '?static&timer'])
  test(`a new country’s own fields are waited for before anything else goes in (${late})`, only, async () => {
    const was = await h.profile();
    await h.setProfile({ ...STUDENT, personal: { ...was.personal, prefix: 'Ms' } });
    try {
      const { page } = await done(`country-late.html${late}`, 'fill');
      const churn = await churnOf(page);
      const value = (id) => page.$eval(`#${id}`, (el) => el.value);
      assert.equal(await value('country'), 'GB');
      assert.equal(await value('nameTitle'), late.startsWith('?static') ? 'Ms._US' : 'Ms._GB');
      assert.deepEqual(
        [await value('city'), await value('postalCode'), await value('email')],
        ['London', 'N1 1AA', 'ada@example.com'],
      );
      steady(churn, { except: [/^dial$/] }); // the page changes the dialling code by itself
      await page.close();
    } finally {
      await h.setProfile(was);
    }
  });

test(
  'Greenhouse’s schools and subjects: yours or “Other”, each list opened once, whatever the AI says',
  only,
  async () => {
    const was = await h.profile();
    await h.setProfile(STUDENT);
    try {
      const { page } = await done('greenhouse-education.html', 'fill');
      const s = JSON.parse(await page.textContent('#state'));
      assert.deepEqual(s, {
        'school--0': 'UCL (University College London)',
        'degree--0': "Bachelor's Degree",
        'discipline--0': 'Economics', // not "Applied Economics", in the hundred the list opens on
        'school--1': 'Other',
        'degree--1': 'High School',
        'discipline--1': 'Mathematics',
        question_1: 'United Kingdom', // read, not searched for by spelling
        // question_2: ten North American schools, none of them yours and no "Other": left for you, never "Concordia".
      });
      const churn = await churnOf(page);
      steady(churn);
      assert.deepEqual(await page.evaluate(() => globalThis.searches), [
        'school: University College London',
        'discipline: Economics',
        'school: Highbury Grove School',
        'school: Highbury Grove',
        'school: Other',
        'discipline: Mathematics, Economics',
        'discipline: Mathematics',
      ]);
      await page.close();

      // A server too slow to say what it has: left for you, never "Other" for a school it may well list.
      const slow = await done('greenhouse-education.html?slow=9000&entries=1', 'fill');
      const t = JSON.parse(await slow.page.textContent('#state'));
      assert.equal(t['school--0'], undefined);
      await slow.page.close();

      // One that was down for a moment (Readystate's): its list showed nothing at all, so it is asked again at the end.
      const down = await done('greenhouse-education.html?down=5&entries=1', 'fill');
      const d = JSON.parse(await down.page.textContent('#state'));
      assert.equal(d['school--0'], 'UCL (University College London)');
      await down.page.close();
    } finally {
      await h.setProfile({ education: was.education, address: was.address });
    }
  },
);

for (const [format, typed] of [
  ['MM/dd/yyyy', '11/02/2026'],
  ['dd/MM/yyyy', '02/11/2026'],
])
  test(
    `a date in a calendar that reads ${format} is the right day, and typed once where the order is yours`,
    only,
    async () => {
      const { page } = await done(`start-date.html?format=${format}`, 'fill');
      assert.match(await page.textContent('#state'), /2026-11-02/);
      const { controls } = await churnOf(page);
      const shown = Object.entries(controls)
        .find(([name]) => /^start/.test(name))[1]
        .shown.map((x) => x.value);
      assert.deepEqual(shown, format === 'MM/dd/yyyy' ? [typed] : ['11/02/2026', typed]);
      await page.close();
    },
  );

test('a date box that only takes a typed date on Enter has it, written once, and nothing is sent', only, async () => {
  const { page, run } = await done('fillout-date.html', 'fill');
  const at = await page.evaluate(() => ({ taken: globalThis.taken, writes: globalThis.writes, sent: globalThis.sent }));
  const date = await page.inputValue('#start');
  assert.match(date, /^\d\d\/\d\d\/\d{4}$/, JSON.stringify(run));
  assert.deepEqual(at, { taken: date.split('/').reverse().join('-'), writes: [date], sent: 0 });
  assert.ok(await page.locator('#cal').isHidden(), 'the calendar is closed again');
  await page.close();
});

test('the page is back where you had it, and stays where you put it meanwhile', only, async () => {
  const { page } = await done('greenhouse-remix.html', 'fill');
  await page.waitForFunction(() => globalThis.scrollY === 0, null, { timeout: 3000 });
  await page.close();
});

/* ---------------------------------------------------- questions drawn only once they are in view */

const sweep = async (page) =>
  h.bg(
    async (tabId) => {
      await globalThis.JTFBackground.ensureInjected(tabId);
      const [r] = await globalThis.JTF.api.scripting.executeScript({
        target: { tabId },
        func: () => globalThis.__jtf.sweep(),
      });
      return r.result;
    },
    await h.tabId(page),
  );

test('questions a page draws as you reach them are drawn without scrolling it', only, async () => {
  const page = await h.newPage();
  await page.goto(h.url('lazy-form.html'));
  assert.equal(await page.$$eval('input', (all) => all.length), 2);
  assert.deepEqual(await sweep(page), { grew: 4 });
  assert.deepEqual(await page.$$eval('input', (all) => all.map((el) => el.id)), [
    'first',
    'last',
    'email',
    'phone',
    'linkedin',
    'city',
  ]);
  assert.equal(await page.evaluate(() => globalThis.scrolled), 0, 'nothing moved');
  assert.equal(await page.$$eval('[style*="translate"], [style*="hidden"]', (all) => all.length), 0);
  await page.close();
});

test('a placeholder that waits for scrolling is scrolled to, and the page put back', only, async () => {
  const page = await h.newPage();
  await page.goto(h.url('lazy-form.html?scroll=1'));
  await page.evaluate(() => scrollTo(0, 200));
  assert.deepEqual(await sweep(page), { grew: 5 });
  assert.ok(await page.$('#postcode'));
  assert.equal(await page.evaluate(() => scrollY), 200);
  await page.close();
});

test('a form that is all there is left alone', only, async () => {
  const page = await h.newPage();
  await page.goto(h.url('greenhouse.html'));
  await sweep(page);
  const started = Date.now();
  assert.deepEqual(await sweep(page), { grew: 0 });
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
  await page.close();
});
