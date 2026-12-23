// Whose doing an empty box is (content/keep.js). A page that empties what a fill put in gets it put back, into the box
// that still asks the same and no other; what the person clears, retypes, sends to a list or is typing stays as they
// have it; and an answer that is given up is said, never left to be found out from the site's own refusal. Each page
// here empties its boxes when the test says so. Chromium (trusted presses and keys are Playwright's).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE, RESUME_PDF, isFirefox, launch, selectedText, text, until, value } from './harness.mjs';
import { mockAi } from './mock-ai.mjs';

const only = { skip: isFirefox && 'uses Playwright page APIs' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DETAILS = {
  first_name: 'Ada',
  last_name: 'Lovelace',
  email: 'ada@example.com',
  school_email: 'ada@student.gla.ac.uk',
  city: 'San Francisco',
};
const ALL_IN = 'Everything the page asks for is in.';

let h;
let ai;

before(async () => {
  if (isFirefox) return;
  h = await launch();
  ai = await mockAi();
  const id = await h.setProfile({ ...PROFILE, contact: { ...PROFILE.contact, schoolEmail: DETAILS.school_email } });
  await h.bg(
    ([profileId, dataUrl]) =>
      globalThis.JTF.store.setDoc(profileId, 'resume', {
        name: 'ada_cv.pdf',
        type: 'application/pdf',
        size: 60,
        dataUrl,
      }),
    [id, RESUME_PDF],
  );
});

after(async () => {
  if (h) await h.close();
  if (ai) await ai.close();
});

/** Let the AI answer what the rules leave, for one test. */
async function withAi(fn) {
  await h.bg(async (baseUrl) => {
    const { store } = globalThis.JTF;
    await store.saveSettings({ ai: { provider: 'custom', baseUrl, model: 'mock' } });
    await store.setAiKey('test-key');
  }, ai.url);
  try {
    await fn();
  } finally {
    await h.bg(() => globalThis.JTF.store.setAiKey(''));
  }
}

/** What the run's card says now: { state, message, left }. */
const card = async (page) =>
  h
    .bg(async (id) => globalThis.JTFBackground.runStatus(id), await h.tabId(page))
    .then((r) => ({
      state: r.state,
      message: r.message,
      left: (r.left || []).map((x) => x.question),
      why: (r.left || []).map((x) => x.why),
    }));

/** Press Fill in the popup and wait until the page has been checked. */
async function fillAndCheck(page) {
  const tab = await h.tabId(page);
  await h.bg((tabId) => globalThis.JTFBackground.handlers['jtf:fill']({ tabId, check: true }, {}), tab);
  await until(
    h.bg,
    async (id) => {
      const run = await globalThis.JTFBackground.runStatus(id);
      return run && run.state !== 'running';
    },
    tab,
    60000,
  );
}

/** A fill with options of its own, as Quick apply makes them. */
const fillWith = async (page, options) =>
  h.bg(([id, o]) => globalThis.JTFBackground.fillTab(id, o).then(() => null), [await h.tabId(page), options]);

const values = (page, ids = Object.keys(DETAILS)) =>
  page.evaluate((list) => Object.fromEntries(list.map((id) => [id, document.getElementById(id).value])), ids);

async function retype(page, selector, words) {
  await page.click(selector);
  await page.keyboard.press('Control+A');
  await page.keyboard.type(words, { delay: 15 });
}

/** Wait until `fn` (in the page) holds, or a while has gone by: what the page then shows is for the test to judge. */
const settled = (page, fn, arg, timeout = 8000) => page.waitForFunction(fn, arg, { timeout }).catch(() => {});
const full = (ids) => ids.every((id) => document.getElementById(id).value);

/* ------------------------------------------------------ the same question's box */

test('step two’s questions never get step one’s answers, though they are asked in the same boxes', only, async () => {
  const page = await h.open('reused-boxes.html');
  const asked = () =>
    page.$$eval('input', (all) => Object.fromEntries(all.map((el) => [el.labels[0].textContent, el.value])));
  await h.fill(page);
  assert.equal((await asked())['First name'], 'Ada');
  await page.click('#next');
  await page.waitForSelector('#referral_code');
  await h.fill(page);
  await sleep(1500);
  const STEP_TWO = {
    'Employee referral code': '',
    'Name of your line manager for this programme': '',
    'Second email for our newsletter team': '',
    'Preferred desk number': '',
    'LinkedIn profile URL': 'https://www.linkedin.com/in/ada',
  };
  assert.deepEqual(await asked(), STEP_TWO);
  await page.close();
});

test('nor with no fill at all, on a site whose button says “Weiter”', only, async () => {
  const page = await h.open('reused-boxes.html?next=Weiter');
  await h.fill(page);
  await page.click('#next');
  await sleep(2500);
  assert.deepEqual(await page.$$eval('input', (all) => all.map((el) => el.value)), ['', '', '', '', '']);
  await page.close();
});

/* ------------------------------------------------------ what you changed, and what you emptied */

for (const late of [400, 4000])
  test(
    `a correction typed after the first fill outlives the CV upload that empties it ${late} ms on`,
    only,
    async () => {
      const page = await h.open(`emptied.html?late=${late}`);
      await fillWith(page, { quick: true, hold: ['file.resume', 'file.coverLetter'], consents: true, ai: false });
      assert.deepEqual(await values(page), DETAILS);
      await retype(page, '#email', 'ada.lovelace@work.com');
      await retype(page, '#school_email', 'al@cam.ac.uk');
      await retype(page, '#city', 'Oakland');
      await page.click('h1');
      await fillWith(page, {
        quick: true,
        keep: true,
        replace: ['file.resume'],
        consents: true,
        check: true,
        ai: false,
      });
      await page.waitForFunction(() => globalThis.emptied > 0);
      await settled(page, full, Object.keys(DETAILS));
      await sleep(800);
      assert.deepEqual(await values(page), {
        ...DETAILS,
        email: 'ada.lovelace@work.com',
        school_email: 'al@cam.ac.uk',
        city: 'Oakland',
      });
      await page.close();
    },
  );

test('a choice you cleared long after the fill stays cleared through JobToFill’s next one', only, () =>
  withAi(async () => {
    const page = await h.open('emptied-lists.html?cv=no');
    const desk = () => page.$eval('#state', (el) => JSON.parse(el.textContent).desk);
    await fillAndCheck(page);
    assert.equal(await desk(), 'Rates desk');
    await sleep(8500);
    await page.click('.desk__clear-indicator');
    await page.keyboard.press('Escape');
    await page.click('h1');
    assert.equal(await desk(), null);
    await fillWith(page, { quick: true, keep: true, ai: false });
    await sleep(600);
    assert.equal(await desk(), null);
    await page.close();
  }),
);

for (const add of ['Add', 'Hinzufügen'])
  test(`an entry you “${add}” to the form’s list leaves its boxes empty for the next one`, only, async () => {
    const page = await h.open(`emptied.html?with=study&add=${encodeURIComponent(add)}`);
    await h.fill(page);
    const entry = await values(page, ['school', 'degree', 'major']);
    assert.equal(entry.school, 'University of Cambridge');
    await page.click('#add');
    await sleep(2500);
    assert.equal(await text(page, '#entries'), Object.values(entry).join(' / '));
    assert.deepEqual(await values(page, ['school', 'degree', 'major']), { school: '', degree: '', major: '' });
    // The rest of the form is still looked after: the entry's button has nothing to do with it.
    await page.evaluate(() => globalThis.empty('email'));
    await settled(page, full, ['email'], 4000);
    assert.equal(await value(page, '#email'), DETAILS.email);
    await page.close();
  });

test('a step that asks for nothing but entries takes each one you “Hinzufügen” without a word', only, async () => {
  const page = await h.open('emptied.html?with=study&add=Hinzuf%C3%BCgen');
  await page.evaluate(() => {
    for (const field of document.querySelectorAll('#form > .field')) field.remove();
  });
  await fillAndCheck(page);
  const before = await card(page);
  assert.equal((await values(page, ['school'])).school, 'University of Cambridge');
  await page.click('#add');
  await sleep(8500);
  assert.deepEqual(await values(page, ['school', 'degree', 'major']), { school: '', degree: '', major: '' });
  assert.deepEqual(await card(page), before, 'nothing is said of the boxes the button emptied');
  await page.close();
});

/* ------------------------------------------------------ what you did elsewhere */

test('a choice the AI’s answer ticks is no reason to let another box go', only, () =>
  withAi(async () => {
    const page = await h.open('emptied.html?with=friday');
    await page.evaluate(() => {
      for (const r of document.querySelectorAll('[name="friday"]'))
        r.addEventListener('change', () => setTimeout(() => globalThis.empty('school_email'), 100));
    });
    await fillAndCheck(page);
    assert.equal(await page.evaluate(() => globalThis.emptied), 1);
    await settled(page, full, ['school_email']);
    assert.equal(await value(page, '#school_email'), DETAILS.school_email);
    await page.close();
  }),
);

test('a choice you make as the page empties the boxes above it doesn’t cost you them', only, async () => {
  const page = await h.open('emptied.html?with=friday');
  await fillAndCheck(page);
  await page.click('#traders');
  await sleep(400);
  await page.evaluate(() => globalThis.empty());
  await settled(page, full, Object.keys(DETAILS));
  assert.deepEqual(await values(page), DETAILS);
  assert.equal(await page.$eval('#traders', (el) => el.checked), true);
  await page.close();
});

test('boxes you only tabbed through are put back like the rest', only, async () => {
  const page = await h.open('emptied.html');
  await fillAndCheck(page);
  await page.focus('#resume');
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  await sleep(500);
  await page.evaluate(() => globalThis.empty());
  await settled(page, full, Object.keys(DETAILS));
  assert.deepEqual(await values(page), DETAILS);
  await page.close();
});

test('the box you are in is yours while you are in it, and put back once you leave it as it was', only, async () => {
  const page = await h.open('emptied.html');
  await fillAndCheck(page);
  await page.click('#last_name');
  await page.evaluate(() => globalThis.empty());
  await settled(page, full, ['first_name', 'email']);
  await sleep(600);
  assert.deepEqual(await values(page), { ...DETAILS, last_name: '' });
  await page.click('h1');
  await settled(page, full, ['last_name']);
  assert.deepEqual(await values(page), DETAILS);
  await page.close();
});

test('what you are typing goes on where you are typing it, and the rest waits for you', only, async () => {
  const page = await h.open('emptied-lists.html?late=2500');
  const state = () => page.$eval('#state', (el) => JSON.parse(el.textContent));
  await h.fill(page);
  assert.equal((await state()).country, 'United States');
  const words =
    'I built a reconciliation tool in Python that checks forty thousand trades a night, and I explained every break.';
  await page.click('#why');
  await page.keyboard.type(words, { delay: 50 });
  assert.equal(await page.evaluate(() => globalThis.emptied), 1, 'the page emptied them as you typed');
  assert.equal(await value(page, '#why'), words);
  // A pause: they are put back, and the caret is where it was.
  await settled(page, () => /Ada.*United States/.test(document.getElementById('state').textContent));
  assert.deepEqual(await state(), { first: 'Ada', country: 'United States', desk: null });
  await settled(page, () => document.activeElement.id === 'why', null, 2000);
  await page.keyboard.type(' It worked.');
  assert.equal(await value(page, '#why'), words + ' It worked.');
  await page.close();
});

/* ------------------------------------------------------ what is given up is said */

test('a list that waits for the one before it is put back once it has its options', only, async () => {
  const page = await h.open('emptied.html?with=place');
  await fillAndCheck(page);
  assert.equal(await selectedText(page, '#state'), 'California');
  await page.evaluate(() => globalThis.redrawPlace());
  await settled(page, () => document.getElementById('state').selectedIndex > 0);
  assert.deepEqual(
    [await selectedText(page, '#country'), await selectedText(page, '#state')],
    ['United States', 'California'],
  );
  assert.deepEqual(await card(page), { state: 'done', message: ALL_IN, left: [], why: [] });
  await page.close();
});

test('what choosing another country takes with it is yours to answer again, and said', only, async () => {
  const page = await h.open('emptied.html?with=place');
  await fillAndCheck(page);
  await page.focus('#country');
  await page.keyboard.press('ArrowUp');
  assert.equal(await selectedText(page, '#country'), 'United Kingdom');
  await until(async () => (await card(page)).left.length, null, null, 15000).catch(() => {});
  assert.equal(await selectedText(page, '#state'), 'Select…');
  const now = await card(page);
  assert.deepEqual([now.state, now.left], ['stopped', ['State']]);
  assert.match(now.why[0], /you chose/);
  // The panel beside the page says the same of it.
  const { rows } = await h.bg((id) => globalThis.JTFBackground.sheets.read(id), await h.tabId(page));
  const state = rows.find((r) => r.question === 'State');
  assert.deepEqual([state.why, state.whyWords], ['swept', now.why[0]]);
  await page.close();
});

test('a box you are still in when the watch ends is said, if it is still empty', only, async () => {
  const page = await h.open('emptied.html');
  await fillAndCheck(page);
  await page.click('#email');
  await page.evaluate(() => globalThis.empty('email'));
  // The CV went in, so the boxes are looked at for 45 seconds.
  await until(async () => (await card(page)).left.length, null, null, 60000).catch(() => {});
  const now = await card(page);
  assert.deepEqual([now.state, now.left], ['stopped', ['Email']]);
  await page.close();
});

/* ------------------------------------------------------ a folded section */

test('required boxes in a folded section are said, and filled once it is open', only, async () => {
  const page = await h.open('emptied.html?with=fold,shut');
  await fillAndCheck(page);
  assert.deepEqual(await values(page, ['line1', 'town', 'postcode', 'linkedin']), {
    line1: '',
    town: '',
    postcode: '',
    linkedin: '',
  });
  const now = await card(page);
  assert.equal(now.state, 'stopped');
  assert.deepEqual(now.left, ['2. Your address', '3. Your links'], 'not the referee you may add');
  assert.match(now.why[0], /folded.*open it.*Fill/i);
  await page.click('#open-address');
  await page.click('#open-links');
  await fillAndCheck(page);
  assert.deepEqual(await values(page, ['line1', 'postcode', 'linkedin']), {
    line1: '1 Market St',
    postcode: '94105',
    linkedin: 'https://www.linkedin.com/in/ada',
  });
  assert.doesNotMatch((await card(page)).message, /folded/);
  await page.close();
});
