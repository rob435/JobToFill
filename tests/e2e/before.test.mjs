// End-to-end: a role applied to already is said before anything is filled, written or paid for, from every way of starting
// one (lib/before.js): on the page, in the popup, in the panel, in the letter studio and in Tonight. Each answer does what
// it says and is never asked for twice, the first application stays as it was in the log, and what only looks like a
// repeat (the next step, a survey after it, the same title in another office, another role there) is filled without a word.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isFirefox, launch, listen, pressToast, PROFILE, RESUME_PDF, toasts, until } from './harness.mjs';
import { mockAi } from './mock-ai.mjs';

const DAY = 86400000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const chromium = { skip: isFirefox && 'needs Chromium’s request routing' };
const fixture = (name) => fs.readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');

let h;
let ai;

before(async () => {
  ai = await mockAi();
  h = await launch();
  const id = await h.setProfile(PROFILE);
  await h.bg(
    async ([profileId, dataUrl, base]) => {
      const { store } = globalThis.JTF;
      await store.setDoc(profileId, 'resume', { name: 'ada_cv.pdf', type: 'application/pdf', size: 60, dataUrl });
      await store.saveSettings({ ai: { provider: 'custom', baseUrl: base, model: 'mock' }, scanEnabled: false });
      await store.setAiKey('k');
    },
    [id, RESUME_PDF, ai.url],
  );
});
after(async () => {
  if (h) await h.close();
  if (ai) await ai.close();
});
beforeEach(() =>
  h.bg(async () => {
    const { store } = globalThis.JTF;
    await store.clearHistory();
    for (const id of (await store.getActive()).all.order) await store.updateTonight(id, () => []);
  }),
);

const history = () => h.bg(() => globalThis.JTF.store.getHistory());
/** Applications there have been: { days: how long ago, sent, … } of the fixture's job unless it says otherwise. */
const had = (...apps) =>
  h.bg(async (list) => {
    const { store, tracker } = globalThis.JTF;
    const { profile } = await store.getActive();
    const made = list.map(({ days = 20, sent = true, ...a }, i) => {
      const at = Date.now() - days * 86400000;
      const events = sent ? [{ kind: 'sent', at, subject: 'x', from: 'acme.com', messageId: `m${i}` }] : [];
      const host = new URL(a.url).hostname;
      const base = { id: `had${i}`, date: at, updatedAt: at, stage: 'filled', filled: 6, profileId: profile.id, host };
      return tracker.settle({ ...base, title: '', company: 'Acme', role: 'Graduate Software Engineer', events, ...a });
    });
    await store.updateHistory(() => made);
  }, apps);
const dayOf = (days) =>
  new Date(Date.now() - days * DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const boxes = (page) =>
  page.$$eval('input:not([type="file"]), textarea', (all) => all.map((el) => el.value).filter(Boolean).length);
const files = (page) => page.$$eval('input[type="file"]', (all) => all.reduce((n, el) => n + el.files.length, 0));
const tabCount = () => h.bg(async () => (await globalThis.JTF.api.tabs.query({})).length);
/** The fill the shortcut and the right-click menu make. */
const shortcut = async (page) =>
  h.bg((id) => globalThis.JTFBackground.fillTab(id, { toast: true, flow: true }), await h.tabId(page));
const JOB = 'sent/apply.html';
const asked = async (page, re) => {
  const deadline = Date.now() + 8000;
  for (;;) {
    const hit = (await toasts(page)).findLast((t) => re.test(t.message));
    if (hit || Date.now() > deadline) return hit;
    await wait(100);
  }
};

test('before: every way of starting says so before a box is filled and before the AI is asked', async () => {
  const url = h.url(JOB);
  const ways = {
    'the shortcut': (page) => shortcut(page),
    'the right-click menu': (page) => h.menu(page, 'jtf-fill'),
    'Fill this page': (page) => h.handler('jtf:fill', page, { ai: true }),
    'the panel': (page) => h.handler('jtf:fill', page, { ai: true, toast: true, by: 'panel' }),
    'Fill + letter & CV': (page) => h.handler('jtf:quick-start', page),
    'Apply for me': (page) => h.handler('jtf:autopilot', page),
    Tonight: (page) => h.handler('jtf:night-add', page),
    'Write cover letter': (page) => h.handler('jtf:before-ask', page),
  };
  for (const [name, start] of Object.entries(ways)) {
    await had({ url });
    const page = await h.open(JOB);
    await listen(h, page);
    const [tabs, calls] = [await tabCount(), ai.calls.length];
    const r = await start(page);
    if (name === 'the right-click menu') assert.ok(await asked(page, /You applied to this/), name);
    else {
      assert.ok(r && r.ask, `${name}: ${JSON.stringify(r)}`);
      assert.equal(r.ask.text, `You applied to this on ${dayOf(20)}. Status: Applied.`, name);
      assert.deepEqual(
        r.ask.actions.map((a) => a.label).filter((l) => !/anyway/.test(l)),
        ['Show it in Applications', 'It’s a different role'],
        name,
      );
    }
    await wait(900);
    assert.deepEqual([await boxes(page), await files(page)], [0, 0], `${name}: nothing is filled`);
    assert.equal(ai.calls.length, calls, `${name}: the AI isn’t asked`);
    assert.equal(await tabCount(), tabs, `${name}: nothing is opened`);
    const log = await history();
    assert.deepEqual([log.length, log[0].id], [1, 'had0'], name);
    // Said where it is seen: on the page, unless the popup, the panel or the studio draws it.
    const onPage = (await toasts(page)).length;
    assert.equal(onPage, /shortcut|menu/.test(name) ? 1 : 0, `${name}: ${onPage} said on the page`);
    await page.close();
  }
});

test('before: “Fill it anyway” fills, keeps the first as it was, and never asks again', async () => {
  await had({ url: h.url(JOB), days: 40 });
  const [first] = await history();
  let page = await h.open(JOB);
  await listen(h, page);
  await shortcut(page);
  assert.ok(await asked(page, /You applied to this/));
  assert.equal(await pressToast(h, page, 'Fill it anyway'), true);
  await until(async () => (await boxes(page)) >= 4);
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory()).length === 2);
  const [again, before] = await history();
  assert.deepEqual([again.again, again.stage], ['had0', 'filled']);
  const { passed, ...kept } = before;
  assert.deepEqual([passed, kept], [['sent'], first], 'the first is as it was');
  assert.equal((await shortcut(page)).ask, undefined);
  await page.close();
  page = await h.open(JOB);
  assert.equal((await shortcut(page)).ask, undefined, 'nor in another tab');
  assert.equal((await history()).length, 2);
  await page.close();
});

test('before: “It’s a different role” fills, and is remembered for that role alone', async () => {
  await had({ url: 'https://acme.example/apply', days: 9 });
  let page = await h.open(JOB);
  const said = await h.handler('jtf:fill', page, {});
  assert.match(said.ask.text, /^You applied for Graduate Software Engineer at Acme on .* looks like the same job\./);
  const r = await h.handler('jtf:fill', page, { before: 'before-other' });
  assert.ok(r.filled >= 4, JSON.stringify(r));
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory()).length === 2);
  const [other, first] = await history();
  assert.deepEqual([other.again, first.id, first.events.length], [undefined, 'had0', 1]);
  assert.equal((await h.handler('jtf:fill', page, {})).ask, undefined);
  await page.close();
  await h.bg(() => globalThis.JTF.store.tidyUp({ force: true }));
  assert.equal((await history()).filter((a) => !a.old).length, 2, 'the daily tidy leaves them two');
  page = await h.open(JOB);
  assert.equal((await h.handler('jtf:fill', page, {})).ask, undefined);
  await page.close();
});

test('before: filled and never marked as sent: “I sent it” marks it, “Carry on” goes on with it', async () => {
  await had({ url: h.url(JOB), days: 3, sent: false });
  const [was] = await history();
  let page = await h.open(JOB);
  await listen(h, page);
  const r = await shortcut(page);
  assert.equal(r.ask.text, `You filled this in on ${dayOf(3)}. Did you send it?`);
  assert.equal(await pressToast(h, page, 'I sent it'), true);
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory())[0].stage === 'applied');
  const [sent] = await history();
  assert.equal(await h.bg((a) => globalThis.JTF.tracker.sentAt(a), sent), was.updatedAt, 'on the day it was filled');
  assert.equal(await boxes(page), 0);
  await page.close();

  await had({ url: h.url(JOB), days: 3, sent: false });
  page = await h.open(JOB);
  assert.equal((await shortcut(page)).ask.kind, 'filled');
  const go = await h.handler('jtf:fill', page, { before: 'before-carry' });
  assert.ok(go.filled >= 4);
  await wait(800);
  const log = await history();
  assert.deepEqual([log.length, log[0].id, log[0].stage], [1, 'had0', 'filled']);
  await page.close();
  page = await h.open(JOB);
  assert.equal((await shortcut(page)).ask, undefined, 'asked once');
  await page.close();
});

test('before: no word about what only looks like a repeat', async () => {
  // The form of another role there, and the same title in another office.
  await had({ url: h.url(`${JOB}?role=Data+Scientist&job=20202`), role: 'Data Scientist' });
  let page = await h.open(`${JOB}?job=10101`);
  let r = await shortcut(page);
  assert.equal(r.ask, undefined, JSON.stringify(r.ask));
  assert.ok(r.filled >= 4);
  await page.close();
  const there = { company: 'Northmoor Capital', role: 'Quantitative Research Intern', days: 9 };
  await had({ ...there, url: 'https://northmoor.example/jobs/9', location: 'Hong Kong' });
  page = await h.open('sent/steps.html');
  r = await shortcut(page);
  assert.equal(r.ask, undefined, JSON.stringify(r.ask));
  await page.close();

  // The next step of the same application, in the same tab.
  await h.bg(() => globalThis.JTF.store.clearHistory());
  page = await h.open('sent/steps.html');
  assert.equal((await shortcut(page)).ask, undefined);
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory()).length > 0);
  assert.equal((await shortcut(page)).ask, undefined);
  await page.close();

  // A recruiter's questionnaire about the one that was sent.
  await had({
    url: 'https://boards.greenhouse.io/addepar/jobs/1',
    company: 'Addepar',
    role: 'Software Engineering Intern',
  });
  page = await h.open('greenhouse-questionnaire.html');
  r = await shortcut(page);
  assert.equal(r.ask, undefined, JSON.stringify(r.ask));
  await page.close();
});

test('before: the popup says it as it opens, and its buttons answer', async () => {
  await had({ url: h.url(JOB) });
  const page = await h.open(JOB);
  const popup = await h.extPage(`popup/popup.html?tab=${await h.tabId(page)}`);
  const shown = () =>
    popup.call(() => {
      const box = document.querySelector('#before');
      return box.hidden
        ? null
        : [box.querySelector('p').textContent, [...box.querySelectorAll('button')].map((b) => b.textContent)];
    });
  await until(popup.call, () => !document.querySelector('#before').hidden);
  assert.deepEqual(await shown(), [
    `You applied to this on ${dayOf(20)}. Status: Applied.`,
    ['Show it in Applications', 'Fill it anyway', 'It’s a different role'],
  ]);
  // Pressing Fill all the same asks, and fills nothing.
  await popup.call(() => document.querySelector('#fill').click());
  await until(
    popup.call,
    () => document.activeElement.dataset.press === 'before-see' && !document.querySelector('#fill').disabled,
  );
  assert.equal(await boxes(page), 0);
  await popup.call(() => document.querySelector('[data-press="before-anyway"]').click());
  await until(
    popup.call,
    () => !document.querySelector('#result').hidden && /filled/.test(document.querySelector('#result').textContent),
  );
  assert.ok((await boxes(page)) >= 4);
  await popup.close();
  const later = await h.extPage(`popup/popup.html?tab=${await h.tabId(page)}`);
  await wait(700);
  assert.equal(
    await later.call(() => document.querySelectorAll('#before button').length),
    0,
    'a line now, no question',
  );
  await later.close();
  await page.close();
});

test('before: the panel asks in its own place', async () => {
  await had({ url: h.url(JOB) });
  const page = await h.open(JOB);
  const panel = await h.extPage(`panel/panel.html?tab=${await h.tabId(page)}`);
  await until(panel.call, () => document.querySelectorAll('#before button').length === 3);
  await panel.call(() => document.querySelector('[data-press="before-anyway"]').click());
  await until(async () => (await boxes(page)) >= 4);
  await until(panel.call, () => !document.querySelectorAll('#before button').length);
  await panel.close();
  await page.close();
});

test('before: Tonight leaves out a role that was applied to, and says so', async () => {
  const url = h.url(`${JOB}?role=Data+Scientist&from=list`);
  await had({ url: 'https://boards.greenhouse.io/acmeinc/jobs/4412345', days: 6, role: 'Trading Intern' });
  const calls = ai.calls.length;
  const roles = [
    { url: 'https://job-boards.greenhouse.io/acmeinc/jobs/4412345', company: 'Acme', role: 'Trading Intern', key: 'a' },
  ];
  const r = await h.handler('jtf:night-add', null, { roles });
  assert.deepEqual([r.added, r.sent.map((x) => [x.company, x.when])], [0, [['Acme', `on ${dayOf(6)}`]]]);
  // One whose own page gives it away: stopped before its letter is paid for.
  await had({ url: 'https://acme.example/jobs/9', role: 'Data Scientist' });
  await h.handler('jtf:night-add', null, { roles: [{ url, company: '', role: '', key: 'b' }] });
  const item = () =>
    h.bg(async () => {
      const { store } = globalThis.JTF;
      return (await store.getTonight((await store.getActive()).profile.id))[0];
    });
  await until(async () => ((await item()) || {}).state === 'stopped', null, null, 20000).catch(async (err) => {
    throw new Error(`${err.message}: ${JSON.stringify(await item())}`);
  });
  assert.deepEqual([(await item()).code, ai.calls.length], ['asks', calls]);
  assert.match((await item()).about, /^You applied/);
});

test('before: the letter studio asks before it writes', async () => {
  await had({ url: h.url(JOB) });
  const page = await h.open(JOB);
  const calls = ai.calls.length;
  const studio = await h.extPage(`studio/studio.html?tab=${await h.tabId(page)}`);
  await until(studio.call, () => document.querySelectorAll('#before button').length === 3);
  await wait(500);
  assert.equal(ai.calls.length, calls);
  await studio.call(() => document.querySelector('[data-press="before-anyway"]').click());
  await until(studio.call, () => document.querySelector('#before').hidden);
  await studio.close();
  await page.close();
});

test('before: the toolbar button says “Sent” on the posting itself, by its address alone', chromium, async () => {
  const at = 'https://job-boards.greenhouse.io/acmeinc/jobs/4412345';
  await had({ url: 'https://boards.greenhouse.io/acmeinc/jobs/4412345?gh_src=x' });
  await h.context.route('https://job-boards.greenhouse.io/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixture('sent/greenhouse.html') }),
  );
  const page = await h.context.newPage();
  const badge = async () =>
    h.bg(
      async (id) => {
        const { action } = globalThis.JTF.api;
        return [await action.getBadgeText({ tabId: id }), await action.getTitle({ tabId: id })];
      },
      await h.tabId(page),
    );
  await page.goto(at);
  await until(async () => (await badge())[0] === 'Sent');
  assert.match((await badge())[1], /^JobToFill: you applied to this on /);
  await page.goto('https://job-boards.greenhouse.io/acmeinc/jobs/5555555');
  await wait(600);
  assert.equal((await badge())[0], '');
  // A site that goes from one job to the next without loading a page.
  await page.goto(at);
  await until(async () => (await badge())[0] === 'Sent');
  await page.evaluate(() => history.pushState({}, '', '/acmeinc/jobs/5555555'));
  await until(async () => (await badge())[0] === '');
  await page.close();
  await h.context.unroute('https://job-boards.greenhouse.io/**');
});

test('before: past a sign-in, the page that names the job is still looked up; the next steps of it are not', async () => {
  await had({ url: h.url(JOB) });
  const page = await h.open(JOB);
  // What the account flow and Apply for me fill by themselves once they are in.
  const onward = async (opts) =>
    h.bg(([id, o]) => globalThis.JTFBackground.fillTab(id, { toast: true, ...o }), [await h.tabId(page), opts]);
  const r = await onward({ advance: true });
  assert.equal(r.ask && r.ask.kind, 'sent');
  assert.equal((await onward({ pilot: true, keep: true })).ask.kind, 'sent');
  assert.equal(await boxes(page), 0);
  await page.close();
  await had({ url: h.url(JOB), sent: false });
  const later = await h.open(JOB);
  const own = await h.bg((id) => globalThis.JTFBackground.fillTab(id, { advance: true }), await h.tabId(later));
  assert.equal(own.ask, undefined, 'one left half done is carried on with');
  await later.close();
});

test('before: an old attempt and an entry an email made are looked at too', async () => {
  await had(
    { url: h.url(JOB), days: 50, sent: false, old: { at: Date.now() - 30 * DAY } },
    { url: 'https://acme.example/', days: 12, role: 'Data Scientist', title: 'Thank you for applying' },
  );
  await h.bg(() =>
    globalThis.JTF.store.updateHistory((list) => list.map((a) => (a.id === 'had1' ? { ...a, url: '', host: '' } : a))),
  );
  let page = await h.open(JOB);
  let r = await h.handler('jtf:fill', page, {});
  assert.equal(r.ask && r.ask.kind, 'filled', JSON.stringify(r));
  await page.close();
  page = await h.open(`${JOB}?role=Data+Scientist&job=20202`);
  r = await h.handler('jtf:fill', page, {});
  assert.match((r.ask && r.ask.text) || JSON.stringify(r), /^You applied for Data Scientist at Acme on /);
  await page.close();
});
