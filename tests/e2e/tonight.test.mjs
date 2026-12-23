// End-to-end: Tonight's list at the top of Applications, with a stand-in AI provider (mock-ai.mjs) and one fixture that is
// a different employer's form each time (tonight.html). Forms filled by hand or by Apply for me are on it by themselves,
// saying what each came to; roles of the shortlist are opened in background tabs, their letters and CVs written, and each
// form filled once, when its tab is brought to the front. Nothing is ever submitted. (Playwright makes every tab look
// visible to its page: what a hidden tab really does is measured by scripts/hidden-tabs.mjs.) Chromium.
import { after, afterEach, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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
const loads = []; // every page of a form asked for, and when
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
  const body = await readFile(new URL('../fixtures/tonight.html', import.meta.url), 'utf8');
  await h.context.route(/^https:\/\/careers\.\w+\.example\//, (route) => {
    loads.push({ url: route.request().url(), at: Date.now() });
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body });
  });
  await opensRouted(h);
  page = await h.context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(h.extUrl('tracker/tracker.html'));
  await page.waitForSelector('#page:not([hidden])');
});

/**
 * A tab the extension opens has asked for its page before Playwright can answer for the site: here it opens blank, and goes
 * to its address once Playwright has it.
 */
async function opensRouted(on) {
  await on.bg(() => {
    const { tabs } = globalThis.JTF.api;
    const create = tabs.create.bind(tabs);
    const later = (globalThis.later = {});
    tabs.create = async (props) => {
      if (!/\.example\//.test(props.url)) return create(props);
      const key = `about:blank#${Object.keys(later).length + 1}`;
      const tab = await create({ ...props, url: key });
      later[key] = () => tabs.update(tab.id, { url: props.url });
      return tab;
    };
  });
  on.context.on('page', async (p) => {
    const key = p.url();
    if (key.startsWith('about:blank#')) await until(on.bg, (k) => !!globalThis.later[k] && globalThis.later[k](), key);
  });
}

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
/** A form's address: at its employer's own site (served from the fixture: see `before`), another job number each time. */
const form = (firm, kind = 'ready', role = 'Trading Intern') =>
  `https://careers.${firm.toLowerCase().replace(/\W+/g, '')}.example/tonight.html?${new URLSearchParams({ job: String(++job), firm, role, kind })}`;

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
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('#tonight-groups > h3')].map((x) => [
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
/** The address of the tab in front ('' for one of the extension's own pages: the browser doesn't give theirs). */
const active = () =>
  h.bg(async () => (await globalThis.JTF.api.tabs.query({ active: true, currentWindow: true }))[0]?.url || '');
/** Is one of the extension's own pages the tab in front? */
const inFront = (p) => p.evaluate(async () => (await globalThis.JTF.api.tabs.getCurrent()).active);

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
        `IMC · Trading Intern | ${(await itemOf('IMC')).filled} boxes filled, nothing looks wrong | Open`,
        `Optiver · Research Intern | ${x.filled} boxes filled, nothing looks wrong | Open`,
      ],
      'Needs you (1)': ['DRW · Quant Intern | Tick “I have read and agree to the terms of DRW’s careers site” | Open'],
    });
    // Its button brings the tab to the front, and never presses anything there.
    await page.click('#tonight .you .tonight-do button');
    await until(async () => (await active()) === drw.url(), null);
    assert.equal((await stateOf(drw)).step, 1);
  },
);

/* ------------------------------------------------- got ready together */

/** The date `n` days from today where this runs, as the list counts them (not UTC's, another day around midnight). */
const day = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, '0')).join('-');
};
/** Put roles on the shortlist, as the lists give them: [firm, role, url, closes?]. */
const shortlist = (roles) =>
  h.bg(
    async ([id, list]) => {
      const { store } = globalThis.JTF;
      await store.updateShortlist(id, () =>
        list.map(([company, title, url, closes]) => ({
          key: '',
          company,
          title,
          url,
          closes: closes || '',
          sources: ['Trackr'],
          kind: 'Internship',
          locations: ['London'],
          savedAt: Date.now(),
        })),
      );
    },
    [profileId, roles],
  );

async function findJobs() {
  const p = await h.context.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(h.extUrl('tracker/jobs.html'));
  await p.waitForSelector('.posting');
  return p;
}
const tick = (p, firm) => p.locator('.posting', { hasText: firm }).locator('.tick input').check();
const formOf = (url) => forms().find((p) => p.url() === url);
/** What a form's boxes were given, how often: { first_name: 1, … }. */
const times = async (p) => Object.fromEntries(Object.entries((await stateOf(p)).puts).map(([k, v]) => [k, v.length]));
const letters = () => h.bg(async () => (await globalThis.JTF.store.getLetters()).map((l) => l.posting.company).sort());

test(
  'Get these ready: each role opened behind, its letter and CV written, and nothing filled until its tab is opened',
  { skip },
  async () => {
    const urls = {
      imc: form('IMC'),
      drw: form('DRW', 'tick', 'Quant Intern'),
      optiver: form('Optiver', 'signin', 'Research Intern'),
    };
    const applied = form('Citadel');
    await h.bg(async (url) => {
      const { store } = globalThis.JTF;
      const app = await store.addHistory({ url, jobUrl: url, company: 'Citadel', role: 'Trading Intern', filled: 8 });
      await globalThis.JTFBackground.handlers['jtf:tracker-edit']({ action: 'sent', ids: [app.id] }, {});
    }, applied);
    await shortlist([
      ['IMC', 'Trading Intern', urls.imc, day(9)],
      ['DRW', 'Quant Intern', urls.drw, day(1)],
      ['Optiver', 'Research Intern', urls.optiver],
      ['Citadel', 'Trading Intern', applied],
      ['Shut & Co', 'Analyst', form('Shut & Co'), day(-3)],
      ['Listing plc', 'Internships', 'https://careers.listing.example/careers/'],
    ]);
    const wrote = ai.count('letter');
    const jobs = await findJobs();
    assert.deepEqual((await jobs.$$eval('.tick input', (els) => els.map((x) => x.ariaLabel))).sort(), [
      'Get ready · Quant Intern at DRW',
      'Get ready · Research Intern at Optiver',
      'Get ready · Trading Intern at IMC',
    ]);
    assert.equal(await jobs.isVisible('#ready-bar'), false, 'nothing ticked: no bar');
    await tick(jobs, 'IMC');
    await jobs.waitForFunction(() => /1 letter and 1 CV/.test(document.querySelector('#ready-said').textContent));
    await tick(jobs, 'DRW');
    await tick(jobs, 'Optiver');
    assert.equal(await text(jobs, '#ready-count'), '3 roles');
    assert.equal(await text(jobs, '#ready-said'), 'Writes 3 letters and 3 CVs with your AI key.');
    await jobs.click('#ready');
    await jobs.waitForFunction(() =>
      /^JobToFill opens each one/.test(document.querySelector('#ready-said').textContent),
    );
    assert.equal(
      await text(jobs, '#ready-said'),
      'JobToFill opens each one and writes its cover letter and CV. A form is filled when you open its tab. Nothing is sent.',
    );
    assert.equal(await jobs.locator('.tick').count(), 0, 'on tonight’s list: nothing left to tick');
    assert.equal(await jobs.locator('.pill', { hasText: 'On tonight’s list' }).count(), 3);
    await jobs.bringToFront();
    for (const firm of ['IMC', 'DRW', 'Optiver']) await comes(firm, 'prepared', 120000);
    assert.equal(ai.count('letter') - wrote, 3, 'a letter each');
    assert.deepEqual(await letters(), ['DRW', 'IMC', 'Optiver']);
    assert.equal(forms().length, 3, 'a tab each');
    assert.equal(await inFront(jobs), true, 'every one of them behind');
    for (const p of forms()) {
      assert.deepEqual(await times(p), {}, 'nothing was put in a form nobody is looking at');
      assert.equal(await p.$$eval('input', (els) => els.some((x) => x.value && x.type !== 'checkbox')), false);
    }
    await page.bringToFront();
    const ready = 'Letter and CV ready. It fills when you open it.';
    await reads({
      'Needs you (1)': ['Optiver · Research Intern | Letter and CV ready. Sign in or create your account | Open'],
      'Under way (2)': [
        `DRW · Quant Intern | ${ready} · closes tomorrow | Open`,
        `IMC · Trading Intern | ${ready} | Open`,
      ],
    });

    // Each brought to the front: from the list, then by going to its tab.
    await page.click('#tonight li.way:nth-child(2) .tonight-do button');
    await comes('IMC', 'ready');
    const imc = formOf(urls.imc);
    const once = { first_name: 1, last_name: 1, email: 1, phone: 1, resume: 1, cover_letter: 1, linkedin: 1 };
    assert.deepEqual(await times(imc), once);
    assert.match((await stateOf(imc)).puts.cover_letter[0], /letter/i);
    assert.notEqual((await stateOf(imc)).puts.resume[0], 'ada_cv.pdf', 'the CV tailored for it');
    assert.deepEqual(await times(formOf(urls.drw)), {}, 'the others wait for their turn');
    await formOf(urls.optiver).bringToFront();
    await comes('Optiver', 'signin');
    await formOf(urls.drw).bringToFront();
    await comes('DRW', 'terms');
    // Back to each: it isn't filled a second time.
    for (const url of [urls.imc, urls.drw, urls.optiver]) {
      await formOf(url).bringToFront();
      await sleep(700);
    }
    assert.deepEqual(await times(imc), once);
    await page.bringToFront();
    await reads({
      'Read and send (1)': ['IMC · Trading Intern | 7 boxes filled, nothing looks wrong | Open'],
      'Needs you (2)': [
        'DRW · Quant Intern | Tick “I have read and agree to the terms of DRW’s careers site” · closes tomorrow | Open',
        'Optiver · Research Intern | Sign in or create your account | Open',
      ],
    });
    await jobs.close();
  },
);

/** Get roles ready as the shortlist's button does, and wait until each may be opened. */
async function getReady(roles) {
  await h.bg(async (list) => {
    const [tab] = await globalThis.JTF.api.tabs.query({ active: true, currentWindow: true });
    return globalThis.JTFBackground.handlers['jtf:night-add'](
      { roles: list.map(([company, role, url, closes]) => ({ company, role, url, closes, key: url })) },
      { tab },
    );
  }, roles);
  for (const [firm] of roles) await comes(firm, 'prepared', 120000);
}
const rowOf = (firm) => page.locator('.tonight-row', { hasText: firm });
/** Wait for a row to say something. */
const says = async (firm, line) => {
  for (const deadline = Date.now() + 8000; ; await sleep(150)) {
    const now = await rowOf(firm)
      .locator('.tonight-line')
      .textContent()
      .catch(() => '');
    if (now === line || Date.now() > deadline) return assert.equal(now, line);
  }
};
const runOf = async (firm) => h.bg((id) => globalThis.JTFBackground.runStatus(id), (await itemOf(firm)).tabId);
const buttonsOf = (firm) => rowOf(firm).locator('.tonight-do button').allTextContents();

test(
  'Fill them one after another: in turn, held up when you go elsewhere, and back at the list when it is done',
  { skip },
  async () => {
    await page.bringToFront();
    const urls = [form('Akuna'), form('Bridgewater', 'ready', 'Tech Intern')];
    await getReady([
      ['Akuna', 'Trading Intern', urls[0], day(2)],
      ['Bridgewater', 'Tech Intern', urls[1], day(5)],
    ]);
    await page.click('[data-key="tonight-walk-on"]');
    await comes('Akuna', 'filling');
    assert.equal(await active(), urls[0], 'the one that closes first, in front');
    // Off to something else in that window: the one in hand ends, and the next waits for you.
    await page.bringToFront();
    await page.waitForFunction(() => document.querySelector('#tonight-said').textContent === 'Paused.');
    await comes('Akuna', 'ready');
    await sleep(1500);
    assert.equal((await itemOf('Bridgewater')).state, 'prepared');
    assert.deepEqual(await times(formOf(urls[1])), {});
    await page.click('text=Carry on');
    await comes('Bridgewater', 'ready');
    await until(() => inFront(page), null);
    assert.equal((await runOf('Bridgewater')).startedAt > (await runOf('Akuna')).finishedAt, true, 'never two at once');
    assert.equal(
      await h.bg(async () => (await globalThis.JTF.api.storage.session.get('nightWalk')).nightWalk || null),
      null,
    );
    // (The list is drawn again from storage a moment after the last one is done.)
    await page.waitForFunction(() => document.querySelector('#tonight-said').hidden);
    for (const url of urls) assert.equal((await times(formOf(url))).first_name, 1);
    assert.equal(await page.locator('[data-key="tonight-walk-on"]').count(), 0, 'nothing left to fill in turn');
  },
);

test(
  'What comes before a form is said, and its one start is kept for the form; a tab taken elsewhere is left alone',
  { skip },
  async () => {
    await page.bringToFront();
    const urls = {
      wayve: form('Wayve', 'posting', 'Robotics Intern'),
      jump: form('Jump', 'account'),
      monzo: form('Monzo'),
    };
    await getReady([
      ['Wayve', 'Robotics Intern', urls.wayve],
      ['Jump', 'Trading Intern', urls.jump],
      ['Monzo', 'Trading Intern', urls.monzo],
    ]);
    await reads({
      'Needs you (2)': [
        'Wayve · Robotics Intern | Letter and CV ready. Press the site’s own Apply button, then Apply for me | Open',
        'Jump · Trading Intern | Sign in or create your account | Open',
      ],
      'Under way (1)': ['Monzo · Trading Intern | Letter and CV ready. It fills when you open it. | Open'],
    });
    // Another site in Monzo's tab: nothing is filled there unasked.
    const monzo = formOf(urls.monzo);
    await monzo.goto(h.url('greenhouse.html'));
    await monzo.bringToFront();
    await sleep(1500);
    assert.equal(await monzo.$eval('#first_name', (x) => x.value), '');
    assert.equal((await itemOf('Monzo')).started, false);
    await says('Monzo', 'Its tab went on to another page');
    assert.deepEqual(await buttonsOf('Monzo'), ['Open again']);
    // The posting in front: nothing to fill yet. Its form, once Apply is pressed, is filled by itself.
    await page.bringToFront();
    await rowOf('Wayve').locator('.tonight-do button').click();
    await sleep(1500);
    assert.equal((await itemOf('Wayve')).started, false);
    const wayve = formOf(urls.wayve);
    await wayve.click('#apply');
    await comes('Wayve', 'ready');
    assert.equal((await times(wayve)).first_name, 1);
    assert.equal((await times(wayve)).cover_letter, 1, 'with the letter written from its posting');
    // The sign-in: tried once it is opened, and yours once JobToFill gets nowhere by itself.
    await page.bringToFront();
    await rowOf('Jump').locator('.tonight-do button').click();
    await comes('Jump', 'filling');
    await page.bringToFront();
    await says('Jump', 'Filling it in…');
    await until(async () => !!(await itemOf('Jump')).waits, null, null, 40000);
    await says('Jump', 'Sign in or create your account');
    assert.deepEqual(Object.keys(await list()), ['Read and send (1)', 'Needs you (2)'], 'no longer under way');
  },
);

test(
  'A tab closed can be opened again, with the letter written for it; one taken off the list can be put back',
  { skip },
  async () => {
    await page.bringToFront();
    const url = form('Cubist');
    await getReady([['Cubist', 'Trading Intern', url]]);
    const wrote = ai.count('letter');
    await formOf(url).close();
    await says('Cubist', 'Its tab was closed');
    assert.deepEqual(await buttonsOf('Cubist'), ['Open again']);
    await rowOf('Cubist').locator('.tonight-do button').click();
    await comes('Cubist', 'ready');
    assert.equal(ai.count('letter'), wrote, 'its letter isn’t written twice');
    assert.match((await stateOf(formOf(url))).puts.cover_letter[0], /letter/i);
    await page.bringToFront();
    await rowOf('Cubist').locator('.tonight-off').click();
    await page.waitForFunction(() => document.querySelector('#tonight').hidden);
    assert.ok(formOf(url), 'its tab stays open');
    await page.click('text=Undo');
    await rowOf('Cubist').waitFor();
    assert.equal((await itemOf('Cubist')).state, 'ready');
    // Sent: nothing is left to do for it.
    await h.bg(
      async (id) => globalThis.JTFBackground.handlers['jtf:tracker-edit']({ action: 'sent', ids: [id] }, {}),
      (await itemOf('Cubist')).appId,
    );
    await page.waitForFunction(() => document.querySelector('#tonight').hidden);
  },
);

test(
  'Without an AI key nothing is written; what the profile lacks is named, and tried again once it has it',
  { skip },
  async () => {
    await page.bringToFront();
    const { education } = await h.profile();
    await h.setProfile({ education: education.map((e) => ({ ...e, endDate: '' })) });
    await h.bg(() => globalThis.JTF.store.setAiKey(''));
    try {
      const asked = ai.calls.length;
      const url = form('Palantir', 'wants', 'FDE Intern');
      await shortlist([['Palantir', 'FDE Intern', url]]);
      const jobs = await findJobs();
      await tick(jobs, 'Palantir');
      await jobs.waitForFunction(() => /^No AI key/.test(document.querySelector('#ready-said').textContent));
      assert.equal(await text(jobs, '#ready-said'), 'No AI key: each form is filled with your usual CV.');
      await jobs.click('#ready');
      await comes('Palantir', 'prepared');
      await jobs.close();
      await page.bringToFront();
      await says('Palantir', 'It fills when you open it, with your usual CV.');
      await rowOf('Palantir').locator('.tonight-do button').click();
      await comes('Palantir', 'missing');
      await page.bringToFront();
      await says('Palantir', 'Your profile has no expected graduation');
      assert.deepEqual(await buttonsOf('Palantir'), ['Add it', 'Try again']);
      const [settings] = await Promise.all([
        h.context.waitForEvent('page'),
        rowOf('Palantir').locator('.tonight-do button').first().click(),
      ]);
      await settings.waitForURL(/options\.html#education$/);
      await settings.close();
      await h.setProfile({ education });
      await says('Palantir', 'Your profile has it now');
      assert.deepEqual(await buttonsOf('Palantir'), ['Try again', 'Open']);
      assert.equal((await itemOf('Palantir')).state, 'stopped', 'never started again by itself');
      await rowOf('Palantir').locator('.tonight-do button').first().click();
      await comes('Palantir', 'ready');
      const { puts } = await stateOf(formOf(url));
      assert.match(puts.graduation[0], /2016/);
      assert.deepEqual(puts.resume, ['ada_cv.pdf']);
      assert.equal(puts.first_name.length, 1, 'what was in stays as it is');
      assert.equal(ai.calls.length, asked, 'nothing was asked of the AI');
    } finally {
      await h.setProfile({ education });
      await h.bg(() => globalThis.JTF.store.setAiKey('test-key'));
    }
  },
);

test(
  'Get this ready for later, in the popup: written now, filled when you come back to the tab, and stopped from there',
  { skip },
  async () => {
    const url = form('Dyson', 'ready', 'Software Intern');
    const p = await open(url);
    const tabId = await h.tabId(p);
    const popup = await h.context.newPage();
    popup.on('pageerror', (e) => errors.push(e.message));
    await popup.goto(h.extUrl(`popup/popup.html?tab=${tabId}`));
    await popup.waitForSelector('#tonight-add:not([hidden])');
    assert.equal(await text(popup, '#tonight-add'), 'Get this ready for later');
    await p.bringToFront(); // the popup opens over its page, which stays the tab in front
    await popup.evaluate(() => document.querySelector('#tonight-add').click());
    await popup.waitForFunction(() => /✓$/.test(document.querySelector('#tonight-add').textContent));
    assert.equal(
      await text(popup, '#tonight-said'),
      'JobToFill is writing its cover letter and CV. The form is filled when you come back to this tab.',
    );
    await comes('Dyson', 'prepared', 120000);
    await sleep(1000);
    assert.deepEqual(await times(p), {}, 'you are still on it: it is yours until you leave it');
    await page.bringToFront();
    await sleep(500);
    await p.bringToFront();
    await comes('Dyson', 'filling');
    // The toast's Stop.
    await h.bg((id) => globalThis.JTFBackground.handlers['jtf:card-action']({ press: 'stop' }, { tab: { id } }), tabId);
    await comes('Dyson', 'stopped');
    await page.bringToFront();
    await says('Dyson', 'You stopped it');
    assert.deepEqual(await buttonsOf('Dyson'), ['Open', 'Try again']);
    await sleep(500);
    await p.bringToFront();
    await sleep(1500);
    assert.equal((await itemOf('Dyson')).code, 'stopped', 'coming back to it doesn’t start it again');
    await popup.close();
  },
);

test(
  'The browser stopping the extension’s worker between two steps: the list goes on where it was',
  { skip },
  async () => {
    // (In a browser of its own: the others' handle on the worker wouldn't outlive it.)
    const own = await launch();
    const mine = await mockAi();
    try {
      const id = await own.setProfile(PROFILE);
      await own.bg(
        async ([profile, url, base]) => {
          const { store } = globalThis.JTF;
          await store.setDoc(profile, 'resume', {
            name: 'ada_cv.pdf',
            type: 'application/pdf',
            size: url.length,
            dataUrl: url,
          });
          await store.saveSettings({ ai: { provider: 'custom', baseUrl: base, model: 'mock' } });
          await store.setAiKey('test-key');
          await store.saveKit(profile, { minWords: 80 });
        },
        [id, await cvPdf(), mine.url],
      );
      const list = await own.context.newPage();
      await list.goto(own.extUrl('tracker/tracker.html'));
      await list.waitForSelector('#page:not([hidden])');
      const call = (fn, arg) => list.evaluate(fn, arg);
      const cdp = await own.context.newCDPSession(list);
      const went = [];
      cdp.on('ServiceWorker.workerVersionUpdated', (e) => went.push(...e.versions.map((v) => v.runningStatus)));
      await cdp.send('ServiceWorker.enable');
      // Two of one site (never both loading at once), each address served on this machine.
      const local = (role, n) => own.url(`tonight.html?${new URLSearchParams({ job: String(n), firm: 'Jump', role })}`);
      const roles = [local('Trading Intern', 1), local('Quant Intern', 2)];
      const now = (role) =>
        call(async ([p, r]) => (await globalThis.JTF.store.getTonight(p)).find((x) => x.role === r), [id, role]);
      const reaches = async (role, state) => {
        for (const deadline = Date.now() + 120000; ; await sleep(200)) {
          const x = await now(role);
          if (x && x.state === state) return x;
          if (Date.now() > deadline) throw new Error(`${role} never came to ${state}: ${JSON.stringify(x)}`);
        }
      };
      await call(
        (urls) =>
          globalThis.JTF.api.runtime.sendMessage({
            type: 'jtf:night-add',
            roles: urls.map((url, i) => ({
              url,
              key: url,
              company: 'Jump',
              role: i ? 'Quant Intern' : 'Trading Intern',
            })),
          }),
        roles,
      );
      const first = await reaches('Trading Intern', 'writing');
      await cdp.send('ServiceWorker.stopAllWorkers');
      // Nothing wakes it but what happens in the browser, and the alarm: here, the alarm's own.
      await call(() => globalThis.JTF.api.alarms.create('jtf-night', { when: Date.now() + 500, periodInMinutes: 1 }));
      await reaches('Trading Intern', 'prepared');
      const second = await reaches('Quant Intern', 'prepared');
      assert.ok(second.loadAt - first.loadedAt >= 1900, 'two seconds between two pages of one site');
      await cdp.send('ServiceWorker.stopAllWorkers');
      assert.ok(went.indexOf('running', went.indexOf('stopped')) > 0, `it stopped, and started again: ${went}`);
      const pages = roles.map((url) => own.context.pages().find((p) => p.url() === url));
      for (const p of pages) assert.deepEqual(await times(p), {});
      await pages[0].bringToFront();
      await reaches('Trading Intern', 'ready');
      assert.equal((await times(pages[0])).first_name, 1);
      assert.deepEqual(await times(pages[1]), {});
      for (const p of pages) assert.equal((await stateOf(p)).submitted, 0);
    } finally {
      await own.close();
      await mine.close();
    }
  },
);
