// Leaving a page while it is being filled. A browser keeps the page you leave, frozen, for its Back button, and a script
// that was running in it then never answers: the next page's Fill must not wait for it, nor be told how that one went.
// Chromium (its Back button's pages are switched on for this file: see `keepsPages` in harness.mjs).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE, RESUME_PDF, isFirefox, launch, until, value } from './harness.mjs';
import { gatedAi, latch } from './ai-gate.mjs';

const only = { skip: isFirefox && 'uses Playwright page APIs' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NEXT = 'letters/step-details.html';

let h;
let ai;

before(async () => {
  if (isFirefox) return;
  h = await launch({ keepsPages: true });
  ai = await gatedAi();
  await h.setProfile(PROFILE);
});

after(async () => {
  if (h) await h.close();
  if (ai) await ai.close();
});

/** Start a fill and leave it to run; `ended(name)` is what it returned, once it has. */
const start = async (page, name, options) =>
  h.bg(
    ([id, as, o]) => {
      globalThis.JTFBackground.fillTab(id, o).then(
        (r) => (globalThis[as] = { filled: r.filled || 0, error: r.error || '' }),
        (e) => (globalThis[as] = { threw: String(e) }),
      );
      return null;
    },
    [await h.tabId(page), name, options],
  );
const ended = (name) => h.bg((as) => globalThis[as] || null, name);

/** Go on to another employer's page, by a link as a person does, and wait for it to load. */
async function goOn(page, host = '127.0.0.1') {
  const url = h.url(NEXT, host);
  await page.evaluate((to) => {
    location.href = to;
  }, url);
  await page.waitForURL(url);
}

test('a page left in the middle of its fill doesn’t hold up the next page’s', only, async () => {
  const page = await h.open('workday.html');
  await start(page, 'left', { ai: false });
  await sleep(200);
  assert.equal(await ended('left'), null, 'the first page is still being filled as it is left');
  await goOn(page);
  await start(page, 'next', { ai: false });
  await until(ended, 'next', undefined, 10000).catch(() => {});
  assert.deepEqual(await ended('next'), { filled: 3, error: '' });
  assert.equal(await value(page, '#first'), 'Ada');
  // The fill of the page that was left is over too, and says why (once it has made sure no upload sent the page away).
  await until(ended, 'left', undefined, 5000).catch(() => {});
  assert.match(((await ended('left')) || {}).error || '', /^The page changed/);
  await page.close();
});

test('a page left as soon as Fill was pressed is the only one that press was for', only, async () => {
  const page = await h.open('workday.html');
  await start(page, 'quick', { ai: false });
  await goOn(page);
  await until(ended, 'quick', undefined, 5000).catch(() => {});
  assert.match(((await ended('quick')) || {}).error || '', /^The page changed/);
  assert.equal(await value(page, '#first'), '', 'the next one waits for a press of its own');
  await page.close();
});

test('nor does one that waits for the AI', only, async () => {
  await h.bg(async (baseUrl) => {
    const { store } = globalThis.JTF;
    await store.saveSettings({ ai: { provider: 'custom', baseUrl, model: 'mock' } });
    await store.setAiKey('test-key');
  }, ai.url);
  const gate = latch();
  ai.rules.answers = { hold: gate.hold };
  try {
    const page = await h.open('emptied.html?with=friday');
    await start(page, 'asking', { waitAi: true });
    await until(() => ai.seen('answers') > 0, null, null, 20000);
    await goOn(page);
    await start(page, 'after', { ai: false });
    await until(ended, 'after', undefined, 10000).catch(() => {});
    assert.deepEqual(await ended('after'), { filled: 3, error: '' });
    await page.close();
  } finally {
    gate.open();
    await h.bg(() => globalThis.JTF.store.setAiKey(''));
  }
});

test('a page you go back to can be filled again', only, async () => {
  const page = await h.open('workday.html');
  await page.evaluate(() => (globalThis.wasHere = true));
  await start(page, 'first', { ai: false });
  await sleep(250);
  await goOn(page);
  await page.goBack({ waitUntil: 'commit' });
  assert.equal(await page.evaluate(() => globalThis.wasHere), true, 'the browser kept it: it isn’t loaded again');
  const again = await h.fill(page);
  assert.equal(again.error, undefined);
  assert.equal(await page.$eval('[data-automation-id="legalNameSection_firstName"]', (el) => el.value), 'Ada');
  await page.close();
});

test('a page its own CV upload sends away is still that fill’s when it comes back', only, async () => {
  const id = await h.setProfile({});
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
  try {
    const page = await h.open('emptied.html?sends=yes');
    await page.evaluate(() => (globalThis.wasHere = true));
    await start(page, 'sent', { ai: false });
    await page.waitForFunction(() => !globalThis.wasHere && document.readyState === 'complete');
    // Fill pressed again as the page comes back joins the one that fills it.
    await start(page, 'pressed', { ai: false });
    await until(ended, 'pressed', undefined, 30000);
    // The CV and the four details of the page as it was, then those of the page as it came back.
    assert.deepEqual(await ended('sent'), { filled: 5, error: '' });
    assert.deepEqual(await ended('pressed'), await ended('sent'));
    assert.equal(await value(page, '#first_name'), 'Ada');
    await page.close();
    // Nor does the check after it send the CV again, for its box being empty: the page would go, and every answer with it.
    const next = await h.open('emptied.html?sends=yes');
    const tab = await h.tabId(next);
    await h.bg((tabId) => globalThis.JTFBackground.handlers['jtf:fill']({ tabId, check: true }, {}), tab);
    const over = async (t) =>
      ((await globalThis.JTFBackground.runStatus(t)) || { state: 'running' }).state !== 'running';
    await until(h.bg, over, tab, 60000);
    assert.equal(await value(next, '#first_name'), 'Ada');
    const run = await h.bg((t) => globalThis.JTFBackground.runStatus(t), tab);
    assert.deepEqual(
      run.left.map((x) => x.question),
      ['Resume/CV'],
    );
    await next.close();
  } finally {
    await h.bg((profileId) => globalThis.JTF.store.removeDoc(profileId, 'resume'), id);
  }
});
