// End-to-end: a role applied to already is said before anything is filled, written or paid for, from every way of starting
// one (lib/before.js): on the page, in the popup, in the panel, in the letter studio and in Tonight. Each answer does what
// it says and is never asked for twice, the first application stays as it was in the log, and what only looks like a
// repeat (the next step, a survey after it, the same title in another office, another role there) is filled without a word.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isFirefox, launch, listen, pressToast, PROFILE, RESUME_PDF, toasts, typeInto, until } from './harness.mjs';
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
/** Wait until the log has the fill begun at `from`: it is written after the fill is over, and not into the next test's. */
const logged = (from) =>
  until(h.bg, (t) => globalThis.JTF.store.getHistory().then((l) => l.some((a) => a.updatedAt >= t)), from);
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
/** The day so many days ago as it is said: "3 December", with its year once that is another. */
const dayOf = (days) => {
  const at = new Date(Date.now() - days * DAY);
  const year = at.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' };
  return at.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...year });
};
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
    'Answer them with AI': (page) => h.handler('jtf:ai-answer', page),
    Tonight: (page) => h.handler('jtf:night-add', page),
    'Write cover letter': (page) => h.handler('jtf:before-ask', page),
  };
  // With a question for the AI on the page, so that a request it shouldn't have been sent would be counted.
  const open = async () => {
    const page = await h.open(JOB);
    await listen(h, page);
    const proud = '<label>Describe a project you are proud of <textarea name="proud"></textarea></label>';
    await page.evaluate((html) => document.getElementById('error').insertAdjacentHTML('beforebegin', html), proud);
    return page;
  };
  for (const [name, start] of Object.entries(ways)) {
    await had({ url });
    const page = await open();
    const [tabs, calls] = [await tabCount(), ai.calls.length];
    const r = await start(page);
    if (name === 'the right-click menu') assert.ok(await asked(page, /You applied to this/), name);
    else {
      assert.ok(r && r.ask, `${name}: ${JSON.stringify(r)}`);
      assert.equal(r.ask.text, `You applied to this on ${dayOf(20)}.`, name);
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
  // The same page with nothing in the log: the AI is asked.
  await h.bg(() => globalThis.JTF.store.clearHistory());
  const [page, calls] = [await open(), ai.calls.length];
  assert.equal((await h.handler('jtf:fill', page, { ai: true })).ask, undefined);
  await until(async () => ai.calls.length > calls, null, null, 30000);
  await page.close();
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
  const { passed, asked: when, ...kept } = before;
  assert.deepEqual([passed, !!when, kept], [['sent'], true, first], 'the first is as it was');
  assert.equal((await shortcut(page)).ask, undefined);
  await page.close();
  page = await h.open(JOB);
  assert.equal((await shortcut(page)).ask, undefined, 'nor in another tab');
  assert.equal((await history()).length, 2);
  await page.close();
  // …until that one has gone too: a third is a second application again.
  await h.bg((id) => {
    const at = Date.now() - 2 * 86400000;
    const events = [{ kind: 'sent', at, subject: 'x', from: 'acme.com', messageId: 'again' }];
    const { store } = globalThis.JTF;
    return store.updateHistory((l) => l.map((a) => (a.id === id ? { ...a, date: at, updatedAt: at, events } : a)));
  }, again.id);
  page = await h.open(JOB);
  assert.match(((await shortcut(page)).ask || {}).text, new RegExp(`^You applied to this on ${dayOf(2)}`));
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

test(
  'before: the question on the page waits until it was seen, and while you look at what you sent',
  chromium,
  async () => {
    await had({ url: h.url(JOB) });
    const page = await h.open(JOB);
    await listen(h, page);
    const id = await h.tabId(page);
    assert.equal((await shortcut(page)).ask.kind, 'sent');
    const inPage = async (func, arg) =>
      h.bg(
        async ([tabId, code, a]) => {
          const target = { tabId, frameIds: [0] };
          // (Told by name: a function can’t be sent to the worker.)
          const run = {
            hide: (on) => {
              Object.defineProperty(document, 'hidden', { configurable: true, get: () => on });
              document.dispatchEvent(new Event('visibilitychange'));
            },
            ask: (duration) => {
              const actions = [
                { id: 'before-see', label: 'See what I sent' },
                { id: 'before-anyway', label: 'Fill it anyway' },
              ];
              globalThis.__jtf.toast('You applied to this on 3 December.', { asks: true, duration, actions });
            },
            role: () => {
              const box = globalThis.__toastRoot.querySelector('[role]');
              return box && box.getAttribute('role');
            },
          }[code];
          const [r] = await globalThis.JTF.api.scripting.executeScript({ target, func: run, args: [a] });
          return r.result;
        },
        [id, func, arg ?? null],
      );
    // Fill pressed, and on to another tab before the page has been read.
    await inPage('hide', true);
    await inPage('ask', 300);
    await wait(900);
    assert.equal(await inPage('role'), 'alert', 'still asked, and read out at once');
    await inPage('hide', false);
    await until(async () => !(await inPage('role')));
    await inPage('ask', 3000);
    const tabs = () => h.bg(async () => (await globalThis.JTF.api.tabs.query({})).map((t) => t.id));
    const open = await tabs();
    assert.equal(await pressToast(h, page, 'See what I sent'), true);
    await inPage('hide', true);
    await wait(3300);
    assert.equal(await inPage('role'), 'alert', 'that is no answer: it is there when you are back');
    await inPage('hide', false);
    assert.equal(await pressToast(h, page, 'Fill it anyway'), true);
    assert.notEqual(await inPage('role'), 'alert');
    await page.close();
    // (Applications, left open, asks “Did you send it?” itself as the log changes: the popup's card would then be over.)
    const [list] = await until(async () => {
      const more = (await tabs()).filter((t) => !open.includes(t));
      return more.length && more;
    });
    await h.bg((t) => globalThis.JTF.api.tabs.remove(t), list);
  },
);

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

  // With its number in the address the tab knows the application as it opens, to see it sent: it hasn't filled it.
  const numbered = `${JOB}?job=20202&role=Data+Scientist`;
  await had({ url: h.url(numbered), jobId: '20202', role: 'Data Scientist', days: 3, sent: false });
  page = await h.open(numbered);
  await until(
    h.bg,
    async (key) => ((await globalThis.JTF.api.storage.session.get(key))[key] || { apps: [] }).apps.length,
    `sent:${await h.tabId(page)}`,
  );
  assert.equal((await shortcut(page)).ask?.kind, 'filled');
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
    `You applied to this on ${dayOf(20)}.`,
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

test('before: a popup closed before it could ask leaves the question to the page', async () => {
  // (Firefox gives the AI's permission to a real click alone: Fill + letter & CV goes to the letter studio there, for it.)
  for (const button of ['#fill', ...(isFirefox ? [] : ['#quick-apply']), '#autopilot', '#tonight-add']) {
    await had({ url: h.url(JOB) });
    const page = await h.open(JOB);
    await listen(h, page);
    const popup = await h.extPage(`popup/popup.html?tab=${await h.tabId(page)}`);
    await until(popup.call, () => !document.querySelector('#before').hidden);
    // (A page still drawing itself: there is time to click on it.)
    await page.evaluate(() => {
      const main = document.querySelector('main');
      const busy = Object.assign(document.createElement('p'), { textContent: 'Loading' });
      busy.setAttribute('role', 'progressbar');
      main.before(busy);
      main.hidden = true;
      setTimeout(() => (busy.remove(), (main.hidden = false)), 2500);
    });
    await popup.call((sel) => document.querySelector(sel).click(), button);
    await wait(500);
    await popup.close();
    assert.ok(await asked(page, /^You applied to this /), button);
    assert.equal(await boxes(page), 0, button);
    await page.close();
  }
});

test('before: the popup asks once whether this page’s application was sent', async () => {
  // Filled before JobToFill could tell: the popup has a card for those (“Did you send this application?”).
  await had({ url: h.url(JOB), sent: false, days: 3 });
  const open = async (at) => {
    const page = await h.open(at);
    const popup = await h.extPage(`popup/popup.html?tab=${await h.tabId(page)}`);
    await until(popup.call, () => ['#before', '#earlier'].some((id) => !document.querySelector(id).hidden));
    await wait(700); // (time for the other one, were it to come up too)
    const said = await popup.call(() =>
      ['#before', '#earlier'].map((id) => document.querySelector(id)).map((b) => (b.hidden ? '' : b.textContent)),
    );
    await popup.close();
    await page.close();
    return said.map((s) => /Did you send (it|this application)\?/.test(s));
  };
  assert.deepEqual(await open(JOB), [true, false]);
  assert.deepEqual(await open(`${JOB}?role=Data+Scientist&firm=Other`), [false, true], 'on another page, the card');
});

test('before: the panel asks in its own place', async () => {
  await had({ url: h.url(JOB) });
  const page = await h.open(JOB);
  const panel = await h.extPage(`panel/panel.html?tab=${await h.tabId(page)}`);
  await until(panel.call, () => document.querySelectorAll('#before button').length === 3);
  // The keyboard stays on its button, and it is read out once, whatever changes on the page meanwhile.
  await panel.call(() => document.querySelector('[data-press="before-anyway"]').focus());
  await typeInto(page, 'input[name="linkedin"]', 'https://linkedin.com/in/ada');
  await until(panel.call, () => /linkedin\.com\/in\/ada/.test(document.body.innerText));
  assert.equal(await panel.call(() => document.activeElement.dataset.press), 'before-anyway');
  await typeInto(page, 'input[name="linkedin"]', '');
  await panel.call(() => document.querySelector('[data-press="before-anyway"]').click());
  await until(async () => (await boxes(page)) >= 4);
  await until(panel.call, () => !document.querySelectorAll('#before button').length);
  await panel.close();
  await page.close();
});

test('before: answered on the page, the panel beside it doesn’t go on asking', async () => {
  await had({ url: h.url(JOB) });
  const page = await h.open(JOB);
  await listen(h, page);
  const panel = await h.extPage(`panel/panel.html?tab=${await h.tabId(page)}`);
  await until(panel.call, () => document.querySelectorAll('#before button').length === 3);
  await shortcut(page);
  assert.equal(await pressToast(h, page, 'Fill it anyway'), true);
  await until(async () => (await boxes(page)) >= 4);
  await until(panel.call, () => document.querySelector('#before').hidden);
  await panel.close();
  await page.close();
});

test('before: answered in another tab of the job, the panel beside this one stops asking', async () => {
  await had({ url: h.url(JOB) });
  const [page, other] = [await h.open(JOB), await h.open(`${JOB}?ref=email`)];
  await h.handler('jtf:fill', page, {});
  const panel = await h.extPage(`panel/panel.html?tab=${await h.tabId(page)}`);
  await until(panel.call, () => document.querySelectorAll('#before button').length === 3);
  await h.handler('jtf:fill', other, {});
  await h.handler('jtf:before-answer', other, { press: 'before-anyway' });
  await until(panel.call, () => !document.querySelectorAll('#before button').length);
  assert.match(await panel.call(() => document.querySelector('#before').innerText), /^You applied to this on /);
  for (const p of [panel, page, other]) await p.close();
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
  // Its two buttons, “Get it ready anyway” the longer, stand beside those words and never over them.
  const list = await h.extPage('tracker/tracker.html');
  const [words, first] = await until(list.call, () => {
    const row = document.querySelector('.tonight-row');
    return (
      row && ['.tonight-line', '.tonight-do button'].map((at) => row.querySelector(at).getBoundingClientRect().toJSON())
    );
  });
  assert.ok(words.right <= first.left, `${words.right} > ${first.left}`);
  await list.close();
});

test('before: “Get it ready anyway” in Tonight’s own tab, from the popup and from the panel', async () => {
  const item = () =>
    h.bg(async () => {
      const { store } = globalThis.JTF;
      const [x] = await store.getTonight((await store.getActive()).profile.id);
      return x && { state: x.state, code: x.code };
    });
  for (const from of ['popup', 'panel']) {
    await had({ url: 'https://acme.example/jobs/9' });
    const page = await h.open(`${JOB}?from=${from}`);
    const tab = await h.tabId(page);
    assert.ok((await h.handler('jtf:night-add', page)).ask, from);
    // (As Tonight leaves one it opened itself and stopped at: on the list, with its question.)
    await h.bg(
      async ([tabId, url]) => {
        const { store } = globalThis.JTF;
        const base = { id: `n${tabId}`, url, form: url, tabId, state: 'stopped', code: 'asks', about: 'x' };
        const at = { addedAt: Date.now(), updatedAt: Date.now() };
        await store.updateTonight((await store.getActive()).profile.id, () => [{ ...base, ...at, started: true }]);
      },
      [tab, page.url()],
    );
    const view = await h.extPage(`${from}/${from}.html?tab=${tab}`);
    await until(view.call, () => document.querySelector('[data-press="before-anyway"]'));
    await view.call(() => document.querySelector('[data-press="before-anyway"]').click());
    await until(async () => ((await item()) || {}).code !== 'asks').catch(async (err) => {
      throw new Error(`${from}: ${err.message}: ${JSON.stringify(await item())}`);
    });
    await view.close().catch(() => {});
    await page.close();
    await h.bg(async () => {
      const { store } = globalThis.JTF;
      await store.updateTonight((await store.getActive()).profile.id, () => []);
    });
  }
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

test('before: the letter studio goes on when its question was answered in the popup', async () => {
  await had({ url: h.url(JOB) });
  const page = await h.open(JOB);
  const studio = await h.extPage(`studio/studio.html?tab=${await h.tabId(page)}`);
  await until(studio.call, () => document.querySelectorAll('#before button').length === 3);
  assert.equal((await h.handler('jtf:before-answer', page, { press: 'before-anyway' })).go, true);
  await studio.call(() => document.querySelector('[data-press="before-anyway"]').click());
  await until(studio.call, () => !/Nothing is written yet/.test(document.querySelector('#job-body').textContent));
  assert.equal(await studio.call(() => document.querySelector('#before').hidden), true);
  await studio.close();
  await page.close();
});

test('before: asked in the letter studio and answered elsewhere: the popup asks its own, the studio still writes', async () => {
  await had({ url: h.url(JOB) });
  const page = await h.open(JOB);
  const tab = await h.tabId(page);
  const studio = await h.extPage(`studio/studio.html?tab=${tab}`);
  await until(studio.call, () => document.querySelectorAll('#before button').length === 3);
  // Back on the application, the popup's buttons begin what the popup begins.
  const popup = await h.extPage(`popup/popup.html?tab=${tab}`);
  await until(popup.call, () => document.querySelectorAll('#before button').length === 3);
  assert.equal(
    await popup.call(() => document.querySelector('[data-press="before-anyway"]').textContent),
    'Fill it anyway',
  );
  await popup.call(() => document.querySelector('[data-press="before-anyway"]').click());
  await until(async () => (await boxes(page)) >= 4);
  await popup.close();
  await studio.call(() => document.querySelector('[data-press="before-anyway"]').click());
  await until(studio.call, () => document.querySelector('#before').hidden);
  assert.notEqual(await studio.call(() => document.querySelector('#job-body').textContent), 'Nothing is written yet.');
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
  const from = Date.now();
  const own = await h.bg((id) => globalThis.JTFBackground.fillTab(id, { advance: true }), await h.tabId(later));
  assert.equal(own.ask, undefined, 'one left half done is carried on with');
  await logged(from);
  await later.close();
});

test('before: Apply for me asks about the job it finds past a sign-in', chromium, async () => {
  const site = /^https:\/\/careers\.acme-example\.com\//;
  const signIn = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sign in</title></head><body><main>
    <h1>Sign in</h1><form id="f"><label for="e">Email address</label><input id="e" type="email" name="email" required>
    <label for="p">Password</label><input id="p" type="password" name="p" autocomplete="current-password" required>
    <button type="submit">Sign In</button></form></main><script>document.getElementById('f').onsubmit = (e) => {
    e.preventDefault(); location.href = '/in'; };</script></body></html>`;
  await h.context.route(site, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: /\/in$/.test(route.request().url()) ? fixture(JOB) : signIn,
    }),
  );
  const accounts = (list) =>
    h.bg((l) => globalThis.JTF.passwords.update((d) => Object.assign(d, { credentials: l })), list);
  const account = { id: 'c1', host: 'careers.acme-example.com', username: 'ada@example.com', updatedAt: 1 };
  await accounts([{ ...account, password: 'Acme-Pass-24' }]);
  await had({ url: 'https://acme.example/jobs/9' });
  const page = await h.context.newPage();
  await page.goto('https://careers.acme-example.com/start');
  const [tabs, calls] = [await tabCount(), ai.calls.length];
  assert.deepEqual(await h.handler('jtf:autopilot', page), { ok: true }, 'nothing is known of it yet');
  const status = async () => h.bg((id) => globalThis.JTFBackground.runStatus(id), await h.tabId(page));
  const run = await until(
    async () => {
      const r = await status();
      return r && r.state !== 'running' && r;
    },
    null,
    null,
    60000,
  );
  assert.deepEqual([run.state, run.code, /\/in$/.test(page.url())], ['stopped', 'asks', true], JSON.stringify(run));
  await wait(1500);
  assert.equal(await tabCount(), tabs, 'no letter studio is opened');
  assert.deepEqual([ai.calls.length, await boxes(page)], [calls, 0]);
  await accounts([]);
  await h.context.unroute(site);
  await page.close();
});

test('before: Fill pressed on a page still drawing itself asks once it names its job', chromium, async () => {
  const site = /^https:\/\/careers\.acme-example\.com\//;
  const [form] = fixture(JOB).match(/<main[\s\S]*<\/main>/);
  await h.context.route(site, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Careers</title></head><body>
      <div id="app"><div role="progressbar">Loading</div></div><script>setTimeout(() => {
      document.title = 'Graduate Software Engineer | Acme';
      document.getElementById('app').innerHTML = ${JSON.stringify(form)}; }, 1500);</script></body></html>`,
    }),
  );
  await had({ url: 'https://acme.example/jobs/9' });
  const page = await h.context.newPage();
  await page.goto('https://careers.acme-example.com/apply');
  await listen(h, page);
  const r = await shortcut(page);
  assert.equal(r.ask && r.ask.kind, 'sent', JSON.stringify(r));
  assert.equal(await boxes(page), 0);
  await h.context.unroute(site);
  await page.close();
});

test('before: a job in a Greenhouse frame on the employer’s page is known by its number', chromium, async () => {
  const sites = [/^https:\/\/careers\.acme-example\.com\//, /^https:\/\/boards\.greenhouse\.io\//];
  const board = 'https://boards.greenhouse.io/embed/job_app?for=acme&amp;token=4412345';
  const bodies = [
    `<!doctype html><html lang="en"><head><title>Join us</title></head><body><h1>Join us</h1>
     <iframe src="${board}" width="700" height="900"></iframe></body></html>`,
    fixture(JOB),
  ];
  for (const [i, site] of sites.entries())
    await h.context.route(site, (route) => route.fulfill({ contentType: 'text/html', body: bodies[i] }));
  const open = async () => {
    const page = await h.context.newPage();
    await page.goto('https://careers.acme-example.com/apply');
    await listen(h, page);
    return page;
  };
  await had({ url: 'https://boards.greenhouse.io/acme/jobs/4412345', role: 'Software Engineer, New Grad' });
  let page = await open();
  assert.equal(((await shortcut(page)).ask || {}).kind, 'sent');
  await page.close();
  // One applied for there is in the log by its name and number too.
  await had();
  page = await open();
  assert.ok((await shortcut(page)).filled >= 4);
  await until(async () => (await history()).length === 1);
  const [entry] = await history();
  assert.deepEqual(
    [entry.role, entry.company, entry.ats, entry.jobId],
    ['Graduate Software Engineer', 'Acme', 'greenhouse', '4412345'],
  );
  for (const site of sites) await h.context.unroute(site);
  await page.close();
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

/** Every way of starting, by what it asks: null where it begins. */
const ask = async (page, way) => {
  const from = Date.now();
  const r = await h.handler(way, page, way === 'jtf:fill' ? { ai: false } : {});
  if (r && r.filled) await logged(from);
  return r && r.ask ? [r.ask.kind, r.ask.text] : null;
};
const quickEnds = (page) =>
  until(
    async () => {
      const { desk } = (await h.handler('jtf:desk', page)) || {};
      return !!desk && !/^(wanted|queued|running)$/.test(desk.state) && desk;
    },
    null,
    null,
    60000,
  );

test('before: a job its own page says is closed: no letter is written for it unless you say so', async () => {
  const at = 'vacancies/8360237-graduate-trading-analyst';
  const calls = ai.calls.length;
  let page = await h.open(at);
  const words = 'This job is closed: the page says “This position is no longer active”.';
  // What is left on it is a sign-up for news, which a fill puts your email in: it says what the page is all the same.
  const { filled, notes } = await h.handler('jtf:fill', page, { ai: false });
  assert.deepEqual([filled, notes[0]], [1, words]);
  assert.deepEqual(await ask(page, 'jtf:quick-start'), ['closed', words]);
  assert.deepEqual(await ask(page, 'jtf:before-ask'), ['closed', words], 'the letter studio');
  assert.equal(ai.calls.length, calls);
  // The page is wrong, or the letter is wanted all the same.
  await listen(h, page);
  await h.bg((id) => globalThis.JTFBackground.quickStart(id), await h.tabId(page));
  assert.equal(await pressToast(h, page, 'Write it anyway'), true);
  // (This profile has nothing to write from: that is what ends it, once the job is read.)
  const desk = await quickEnds(page);
  assert.equal(desk.found.title, 'Graduate Trading Analyst', JSON.stringify(desk));
  await page.close();
  page = await h.open(`${at}?as=hidden`);
  assert.equal(await ask(page, 'jtf:before-ask'), null, 'one still open');
  await page.close();
});

test('before: an advert that takes one application a year, where one went to another of its roles', async () => {
  const says = 'You can only apply to one vacancy per intake year.';
  const at = `${JOB}?role=Data+Scientist&says=${encodeURIComponent(says)}`;
  // (An intake year begins on 1 September: one sent in August doesn't count in it.)
  const opens = new Date();
  opens.setFullYear(opens.getFullYear() - (opens.getMonth() < 8 ? 1 : 0), 8, 1);
  const days = Math.min(20, Math.floor((Date.now() - opens.setHours(0, 0, 0, 0)) / DAY));
  const when = ['today', 'yesterday'][days] || `on ${dayOf(days)}`;
  const other = { url: 'https://acme.example/jobs/9', role: 'Trading Intern', days };
  await had(other);
  let page = await h.open(at);
  const words = `The advert says: “You can only apply to one vacancy per intake year”. You applied there for Trading Intern ${when}.`;
  assert.deepEqual(await ask(page, 'jtf:fill'), ['limit', words]);
  assert.equal(await boxes(page), 0);
  const r = await h.handler('jtf:fill', page, { before: 'before-anyway', ai: false });
  assert.ok(r.filled >= 4);
  assert.equal(await ask(page, 'jtf:fill'), null, 'once');
  await until(async () => (await history()).length === 2);
  await page.close();
  // Nothing was sent there; it was withdrawn; or the advert says nothing of it.
  for (const [apps, url] of [
    [[{ ...other, sent: false, days: 3 }], at],
    [[{ ...other, manual: { stage: 'withdrawn', at: Date.now() } }], at],
    [[other], `${JOB}?role=Data+Scientist`],
  ]) {
    await had(...apps);
    page = await h.open(url);
    assert.equal(await ask(page, 'jtf:fill'), null, url);
    await page.close();
  }
});

test('before: an employer whose careers page says it turns down who applies again too soon', async () => {
  const no = (days) => ({
    url: 'https://shell.example/jobs/9',
    company: 'Shell',
    role: 'Trading Internship',
    days: 60,
    events: [
      { kind: 'sent', at: Date.now() - 60 * DAY, messageId: 'a' },
      { kind: 'rejected', at: Date.now() - days * DAY, messageId: 'b' },
    ],
  });
  await had(no(30));
  const page = await h.open(`${JOB}?role=Assessed+Internship+Programme+2027&firm=Shell`);
  const [kind, text] = await ask(page, 'jtf:fill');
  assert.equal(kind, 'wait');
  assert.match(
    text,
    new RegExp(`^Shell turned you down on ${dayOf(30)}\\. Shell’s careers page says: “If you were unsuccessful`),
  );
  assert.match(text, /That is until about \d+ \w+( \d{4})?\.$/);
  await page.close();
  // Not for a job that is no student's or graduate's, whose rule it isn't.
  const senior = await h.open(`${JOB}?role=Lead+Drilling+Engineer&firm=Shell`);
  assert.equal(await ask(senior, 'jtf:fill'), null);
  await senior.close();
});

test('before: what the advert asks and your profile hasn’t stops what costs money, and is only said by a fill', async () => {
  const year = new Date().getFullYear();
  const says = `You must be graduating in ${year + 4} or ${year + 5}.`;
  const at = `${JOB}?role=Summer+Intern&says=${encodeURIComponent(says)}`;
  const calls = ai.calls.length;
  let page = await h.open(at);
  const [kind, text] = await ask(page, 'jtf:quick-start');
  assert.equal(kind, 'unfit');
  assert.match(text, /^The advert says “You must be graduating in \d+ or \d+”, and your profile says you graduate/);
  assert.equal(ai.calls.length, calls);
  // “Fix my profile” opens at what is asked about, and the question waits.
  assert.equal((await h.handler('jtf:before-answer', page, { press: 'before-profile' })).waiting, true);
  if (!isFirefox) {
    const settings = () => h.context.pages().find((p) => /options\.html#education$/.test(p.url()));
    await until(async () => !!settings());
    await settings().close();
  }
  await page.close();
  page = await h.open(at);
  const r = await h.handler('jtf:fill', page, { ai: false });
  assert.ok(r.filled >= 4 && r.notes[0].startsWith('The advert says “You must be graduating'), JSON.stringify(r.notes));
  await until(async () => (await history()).length === 1);
  await page.close();
});

test('before: the site says you applied already: it goes in the log as sent, on the entry there is', async () => {
  const at = `${JOB}?says=${encodeURIComponent('You have already applied for this job.')}`;
  for (const apps of [[], [{ url: h.url(at), days: 3, sent: false }]]) {
    await had(...apps);
    const page = await h.open(at);
    await listen(h, page);
    const { ask: q } = await shortcut(page);
    assert.equal(q.text, 'The site says you have applied to this already: “You have already applied for this job”.');
    assert.deepEqual(
      [await boxes(page), q.actions.map((a) => a.label)],
      [0, ['Add it to Applications', 'Fill it anyway']],
    );
    assert.equal(await pressToast(h, page, 'Add it to Applications'), true);
    await until(h.bg, async () => ((await globalThis.JTF.store.getHistory())[0] || {}).stage === 'applied');
    const log = await history();
    assert.deepEqual(
      [log.length, log[0].role, log[0].company],
      [1, 'Graduate Software Engineer', 'Acme'],
      JSON.stringify(log),
    );
    // From then on the log knows it.
    await page.close();
    const again = await h.open(at);
    assert.equal((await ask(again, 'jtf:fill'))[0], 'sent');
    await again.close();
  }
});

test('before: an answer about one job says nothing of the next one opened in that tab', async () => {
  // Neither address names a job ("acme.com/apply"): only the names on them tell the two apart.
  const next = h.url(`${JOB}?firm=Zenith&role=Data+Analyst+Intern`, '127.0.0.1');
  const fills = async (page) => {
    await page.goto(next);
    await listen(h, page);
    const r = await shortcut(page);
    assert.ok(r.filled >= 4, JSON.stringify(r.ask));
    await until(h.bg, async () => (await globalThis.JTF.store.getHistory()).some((a) => a.company === 'Zenith'));
    return history();
  };
  // Not asked yet: another page is none of it, in the popup or the panel.
  await had({ url: h.url(JOB) });
  let page = await h.open(JOB);
  await listen(h, page);
  assert.equal((await shortcut(page)).ask.kind, 'sent');
  await page.goto(next);
  assert.equal((await h.handler('jtf:before', page)).view, null);
  await page.close();
  for (const [app, button] of [
    [{ sent: false }, 'Carry on'],
    [{ sent: true }, 'Fill it anyway'],
  ]) {
    await had({ url: h.url(JOB), ...app });
    page = await h.open(JOB);
    await listen(h, page);
    await shortcut(page);
    assert.equal(await pressToast(h, page, button), true);
    await until(async () => (await boxes(page)) >= 4);
    await wait(500);
    const log = await fills(page);
    const zenith = log.find((a) => a.company === 'Zenith');
    assert.deepEqual([zenith.role, zenith.again, zenith.passed], ['Data Analyst Intern', undefined, undefined], button);
    const first = log.find((a) => a.id === 'had0');
    assert.deepEqual([first.company, first.url], ['Acme', h.url(JOB)], `${button}: the first stays its own`);
    await page.close();
  }
  // What the site says of the next one is asked about in its turn.
  await had();
  const says = `says=${encodeURIComponent('You have already applied for this job.')}`;
  page = await h.open(`${JOB}?${says}`);
  await listen(h, page);
  await shortcut(page);
  assert.equal(await pressToast(h, page, 'Fill it anyway'), true);
  await until(async () => (await boxes(page)) >= 4);
  await page.goto(`${next}&${says}`);
  assert.equal(((await shortcut(page)).ask || {}).kind, 'page');
  await page.close();
});

test('before: a question still up when the site goes on to another job isn’t answered for that one', async () => {
  const at = `${JOB}?job=10101&says=${encodeURIComponent('You have already applied for this job.')}`;
  await had();
  const page = await h.open(at);
  await listen(h, page);
  const { ask: q } = await shortcut(page);
  assert.equal(q.kind, 'page');
  // (An address that changes without a page being loaded: the notice stays.)
  await page.evaluate(() => {
    history.pushState({}, '', '?job=20202&role=Data+Scientist');
    document.getElementById('role').textContent = 'Data Scientist';
    document.title = 'Data Scientist | Acme';
    document.querySelector('#main p').remove();
  });
  assert.equal(await pressToast(h, page, 'Add it to Applications'), true);
  assert.ok(await asked(page, /about another page/));
  assert.deepEqual(await history(), [], 'nobody said the second was applied for');
  await page.close();
});

test('before: Submit pressed with no word that it went, and an application deleted from the log since', async () => {
  const url = h.url(JOB);
  await had({ url, sent: false, days: 5, pressed: { at: Date.now() - 5 * DAY, host: '127.0.0.1' } });
  let page = await h.open(JOB);
  assert.deepEqual(await ask(page, 'jtf:fill'), [
    'pressed',
    `You pressed Submit on this on ${dayOf(5)}, but JobToFill didn’t see it go through. Did it?`,
  ]);
  await page.close();
  await had();
  await h.bg(
    ([line]) => globalThis.JTF.api.storage.local.set({ past: [line] }),
    [
      {
        id: 'g1',
        url: 'https://job-boards.greenhouse.io/acme/jobs/4412345',
        ats: 'greenhouse',
        jobId: '4412345',
        company: 'Acme',
        role: 'Graduate Software Engineer',
        host: 'job-boards.greenhouse.io',
        date: Date.now() - 120 * DAY,
        updatedAt: Date.now() - 120 * DAY,
        filled: 9,
        gone: true,
      },
    ],
  );
  // By its names alone nothing is said of it: half a year is a long time for a name.
  page = await h.open(JOB);
  assert.equal(await ask(page, 'jtf:fill'), null);
  await page.close();
});

test(
  'before: filled, or its Submit pressed, in another tab: asked about by the job’s number too',
  chromium,
  async () => {
    const url = 'https://job-boards.greenhouse.io/acmeinc/jobs/4412388';
    await h.context.route('https://job-boards.greenhouse.io/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: fixture('sent/apply.html') }),
    );
    const pressed = { at: Date.now() - 5 * DAY, host: 'job-boards.greenhouse.io' };
    for (const [kind, more] of [
      ['filled', {}],
      ['pressed', { pressed }],
    ]) {
      await had({ url, sent: false, days: 5, jobId: '4412388', ats: 'greenhouse', atsCompany: 'acmeinc', ...more });
      const page = await h.context.newPage();
      await page.goto(url);
      // (The new tab knows the application by its number by now, and watches for the word that it went.)
      await until(h.bg, async () =>
        Object.entries(await globalThis.JTF.api.storage.session.get(null)).some(
          ([k, v]) => k.startsWith('sent:') && v.apps.some((a) => a.id === 'had0'),
        ),
      );
      assert.deepEqual((await ask(page, 'jtf:fill'))[0], kind);
      await page.close();
    }
    await h.context.unroute('https://job-boards.greenhouse.io/**');
  },
);

test('before: one deleted from the log is known by its number, and “I sent it” puts it back', chromium, async () => {
  const at = 'https://job-boards.greenhouse.io/acmeinc/jobs/4412399';
  await h.context.route('https://job-boards.greenhouse.io/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixture('sent/apply.html') }),
  );
  await had();
  const days = 120;
  await h.bg(
    ([line]) => globalThis.JTF.api.storage.local.set({ past: [line] }),
    [
      {
        id: 'g1',
        url: at,
        ats: 'greenhouse',
        jobId: '4412399',
        atsCompany: 'acmeinc',
        company: 'Acme',
        role: 'Graduate Software Engineer',
        host: 'job-boards.greenhouse.io',
        date: Date.now() - days * DAY,
        updatedAt: Date.now() - days * DAY,
        filled: 9,
        gone: true,
      },
    ],
  );
  const page = await h.context.newPage();
  await page.goto(at);
  const [kind, text] = await ask(page, 'jtf:fill');
  assert.deepEqual(
    [kind, text],
    [
      'filled',
      `You filled this in on ${new Date(Date.now() - days * DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(new Date(Date.now() - days * DAY).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) })}. Did you send it?`,
    ],
  );
  await h.handler('jtf:before-answer', page, { press: 'before-sent' });
  const [app] = await history();
  assert.deepEqual(
    [app.id, app.stage, app.gone, (await h.bg(() => globalThis.JTF.store.getPast())).length],
    ['g1', 'applied', undefined, 0],
  );
  await page.close();
  await h.context.unroute('https://job-boards.greenhouse.io/**');
});

test('before: an application made with another profile of yours is one of yours', async () => {
  const mine = await h.bg(async () => (await globalThis.JTF.store.getActive()).profile.id);
  const other = await h.bg(async (p) => {
    const { store } = globalThis.JTF;
    const { profile } = await store.getActive();
    await store.saveProfile({ ...profile, id: 'tech', name: 'Tech' });
    await store.saveProfile({
      ...profile,
      id: 'friend',
      name: 'Friend',
      personal: { ...profile.personal, firstName: 'Sam', lastName: 'Okafor' },
      contact: { ...profile.contact, email: 'sam@example.com' },
    });
    await store.saveSettings({ activeProfileId: p });
    return 'tech';
  }, mine);
  const url = h.url(JOB);
  try {
    await had({ url, profileId: other });
    let page = await h.open(JOB);
    assert.equal((await ask(page, 'jtf:fill'))[0], 'sent');
    await page.close();
    await had({ url, profileId: 'friend' });
    page = await h.open(JOB);
    assert.equal(await ask(page, 'jtf:fill'), null, 'a friend’s, on the same computer');
    await page.close();
  } finally {
    await h.bg(async (p) => {
      const { store } = globalThis.JTF;
      for (const id of ['tech', 'friend']) await store.deleteProfile(id);
      await store.saveSettings({ activeProfileId: p });
    }, mine);
  }
});

test('before: the popup says what you have for this job already, and what can’t wait', async () => {
  const at = `${JOB}?job=4412345`;
  const day = new Date(Date.now() + DAY);
  const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  await had({ url: 'https://acme.example/jobs/9', role: 'Trading Intern', sent: false, days: 1, closes: iso });
  await h.bg(async (from) => {
    const { store } = globalThis.JTF;
    const { profile } = await store.getActive();
    await store.saveLetter({
      profileId: profile.id,
      text: 'Dear Acme,\n\nI would like to work with you.\n\nAda Lovelace',
      createdAt: Date.now() - 86400000,
      attachedAt: Date.now() - 86400000,
      url: from,
      posting: { url: from, title: 'Graduate Software Engineer', company: 'Acme' },
      analysis: { role: 'Graduate Software Engineer', company: 'Acme' },
    });
  }, h.url(at));
  const page = await h.open(at);
  const popup = await h.extPage(`popup/popup.html?tab=${await h.tabId(page)}`);
  await until(
    popup.call,
    () => !document.querySelector('#before').hidden && !document.querySelector('#pressing').hidden,
  );
  assert.deepEqual(
    await popup.call(() => [
      document.querySelector('#before').textContent,
      document.querySelector('#pressing').textContent,
    ]),
    ['You have a cover letter for this job, from yesterday. Fill puts it in.', 'Send it: closes tomorrow (Acme)'],
  );
  await popup.close();
  await page.close();
  await h.bg(async () => {
    for (const l of await globalThis.JTF.store.getLetters()) await globalThis.JTF.store.removeLetter(l.id);
  });
});

test('before: a page can’t answer for you, and no message meant for JobToFill’s own pages is taken from one', async () => {
  const url = h.url(JOB);
  await had({ url });
  const page = await h.open(JOB);
  await listen(h, page);
  await shortcut(page);
  assert.ok(await asked(page, /You applied to this/));
  // The page's own script pressing, clicking and posting at what JobToFill shows.
  await page.evaluate(() => {
    const ui = document.querySelector('jobtofill-ui');
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
      ui.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true, detail: 1 }));
    for (const key of ['Tab', 'Enter', ' ']) ui.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    for (const id of ['before-anyway', 'before-other'])
      for (const type of ['jtf:card-action', 'jtf:before-answer']) window.postMessage({ type, id }, '*');
  });
  await wait(700);
  assert.deepEqual([await boxes(page), await files(page)], [0, 0]);

  // Nor would JobToFill's part in a page be heard asking for what only its own pages may, nor one of those as a page.
  const source = fs.readFileSync(new URL('../../extension/background.js', import.meta.url), 'utf8');
  const fromPages = source.match(/const CONTENT_ONLY = new Set\(\[([^\]]*)/)[1].match(/jtf:[\w-]+/g);
  const all = await h.bg(() => Object.keys(globalThis.JTFBackground.handlers));
  assert.ok(['jtf:signin-noted', 'jtf:sent-refused'].every((type) => fromPages.includes(type)));
  const own = all.filter((type) => !fromPages.includes(type));
  assert.ok(['jtf:before', 'jtf:before-ask', 'jtf:before-answer', 'jtf:pressing'].every((type) => own.includes(type)));
  const id = await h.tabId(page);
  const heard = await h.bg(
    async ([tabId, args]) => {
      const func = async (types, more) => {
        const { api } = globalThis.JTF;
        const out = [];
        for (const type of types) {
          const r = await api.runtime.sendMessage({ type, ...more }).catch(() => null);
          if (r != null) out.push(type);
        }
        return out;
      };
      const [r] = await globalThis.JTF.api.scripting.executeScript({ target: { tabId }, func, args });
      return r.result;
    },
    [id, [[...own, 'jtf:signin-noted'], { tabId: id, id: 'before-anyway', press: 'before-anyway' }]],
  );
  assert.deepEqual(heard, ['jtf:signin-noted'], 'only what a page is there to say');
  const popup = await h.extPage(`popup/popup.html?tab=${id}`);
  const taken = await popup.call(
    async (types) => {
      const { api } = globalThis.JTF;
      const out = [];
      for (const type of types) if ((await api.runtime.sendMessage({ type }).catch(() => null)) != null) out.push(type);
      return out;
    },
    [...fromPages, 'jtf:before-answer'],
  );
  assert.deepEqual(taken, ['jtf:before-answer']);
  await popup.close();
  assert.deepEqual([await boxes(page), await files(page)], [0, 0]);
  await page.close();
});
