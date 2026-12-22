// What the person sees when the AI can't answer: with no key, a key for a whole organisation (Anthropic's workspaces),
// no credit, and offline. Every place that asks the AI (Settings, the toolbar popup, the letter studio) says what
// happened and links to where it's put right. Claude's API is the unit tests' stand-in, in Anthropic's own words.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import standin from '../unit/ai-standin.js';
import { gatedAi, latch } from './ai-gate.mjs';
import { PROFILE, launch, until } from './harness.mjs';

const WORKSPACE = 'wrkspc_01AbCdEfGhJkLmNpQrStUvWx';

/** Claude's API on this machine: answers as `api.now`, one of the unit tests' stand-ins, does. */
function claudeServer() {
  const api = { now: standin.claudeApi(), seen: [] };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      api.seen.push(req.headers);
      const r = await api.now(req.url, { method: req.method, headers: req.headers, body: body || undefined });
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve(Object.assign(api, { server, base: `http://127.0.0.1:${server.address().port}/v1` })),
    ),
  );
}

const STORY = Array(4)
  .fill('I built the flight planner our robotics society flies with, and rewrote its tests after a crash in May.')
  .join(' ');

let h;
let claude;
let ai; // any other provider: mock-ai.mjs, its replies held or failed one kind at a time

/** An extension page that takes `claude` for Anthropic's API, with the AI settings as given. */
async function open(file) {
  const tab = await h.extPage(file);
  await until(tab.call, () => !!(globalThis.JTF && globalThis.JTF.ai));
  await tab.call((base) => void (globalThis.JTF.ai.PROVIDERS.anthropic.base = base), claude.base);
  return tab;
}

const setUp = (ai, keys) =>
  h.bg(
    async ([ai, keys, base]) => {
      const { store, api, ai: llm } = globalThis.JTF;
      llm.PROVIDERS.anthropic.base = base;
      await api.storage.local.set({ aiKeys: keys });
      const { settings } = await api.storage.local.get('settings');
      await api.storage.local.set({ settings: { ...settings, ai: { ...store.DEFAULT_SETTINGS.ai, ...ai } } });
    },
    [ai, keys, claude.base],
  );

before(async () => {
  h = await launch();
  claude = await claudeServer();
  ai = await gatedAi();
  await h.setProfile({ ...PROFILE, story: { moments: STORY } });
});

/** The AI settings for the stand-in provider. */
const useMock = async () => {
  await setUp({ provider: 'custom', baseUrl: ai.url, model: 'mock' }, { custom: 'test-key' });
  // Nothing answered before to use again.
  await h.bg(() => globalThis.JTF.api.storage.local.set({ answers: [] }));
};
const aiStatus = (page) =>
  h.tabId(page).then((id) => h.bg((t) => globalThis.JTFBackground.handlers['jtf:ai-status']({ tabId: t }).run, id));

after(async () => {
  await h.close();
  claude.server.close();
  await ai.close();
});

test('settings: a key for a whole organisation asks for its workspace’s ID, checks it, and sends it', async () => {
  await setUp({ provider: 'anthropic' }, { anthropic: 'sk-ant-api03-org-e2e' });
  claude.now = standin.claudeApi(undefined, { workspace: WORKSPACE });
  let tab = await open('options/options.html#letters');
  try {
    const call = (...args) => tab.call(...args);
    await until(call, () => !!document.querySelector('[name=ai-workspace]'));
    const read = () =>
      call(() => {
        const text = (s) => document.querySelector(s).textContent;
        const box = document.querySelector('[name=ai-workspace]');
        return {
          shown: box.getClientRects().length > 0,
          focused: document.activeElement === box,
          value: box.value,
          status: text('#ai-status'),
          key: text('#ai-key-note'),
          note: text('#ai-workspace-note'),
          link: document.querySelector('#ai-workspace-field a').href,
        };
      });
    const settled = (test) => until(async () => test(await read()), null, null, 10000);
    const press = () =>
      call(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Test connection').click());
    const paste = (value) =>
      call((v) => {
        const box = document.querySelector('[name=ai-workspace]');
        box.value = v;
        box.dispatchEvent(new Event('change'));
      }, value);
    const saved = () => h.bg(async () => (await globalThis.JTF.store.getSettings()).ai.workspace);

    assert.equal((await read()).shown, false, 'most keys need none, so nothing about it is said');
    await press();
    await settled((x) => x.shown && x.focused);
    const now = await read();
    assert.equal(
      now.key,
      'This key belongs to a whole organisation. Paste the workspace’s ID below, or make a key inside a workspace.',
    );
    assert.equal(now.link, 'https://platform.claude.com/settings/workspaces');
    assert.match(now.status, /Not connected yet/);

    // Its name instead of its ID: caught here, and never sent.
    await paste('Default');
    await settled((x) => /starts with wrkspc_/.test(x.note));
    assert.equal(await saved(), '');
    // An ID the key can't use.
    await paste('wrkspc_01ZzZzZzZzZzZzZzZzZzZzZz');
    await press();
    await settled((x) => /can’t use the workspace wrkspc_01Zz/.test(x.note));
    // The right one, with what came along when it was copied.
    await paste(` ${WORKSPACE}\n`);
    await settled((x) => x.status === 'Saved.' && !x.note && !x.key);
    assert.equal(await saved(), WORKSPACE);
    await press();
    await settled((x) => /^Works: Claude Sonnet 5\.6 answered in/.test(x.status));
    assert.equal(claude.seen.at(-1)['anthropic-workspace-id'], WORKSPACE);

    // Opened again: there while it's filled, and still there once cleared, since this key needs one.
    await tab.close();
    tab = await open('options/options.html#letters');
    await until(call, () => !!document.querySelector('[name=ai-workspace]'));
    await settled((x) => x.shown && x.value === WORKSPACE);
    await paste('');
    await settled((x) => x.shown && /belongs to a whole organisation/.test(x.key));
    // Another key: nothing says it needs one.
    await call(() => {
      const box = document.querySelector('[name=ai-key]');
      box.value = 'sk-ant-api03-made-inside';
      box.dispatchEvent(new Event('change'));
    });
    await settled((x) => !x.shown && !x.key);
  } finally {
    await tab.close();
  }
});

/** Moves the clock on by `ms`, in the background and in what JobToFill runs in a page. */
const later = (page, ms) =>
  h.tabId(page).then((id) =>
    h.bg(
      async ([tabId, by]) => {
        const jump = (n) => {
          const now = Date.now.bind(Date);
          Date.now = () => now() + n;
        };
        const { scripting } = globalThis.JTF.api;
        await scripting.executeScript({ target: { tabId }, func: jump, args: [by] });
        jump(by);
      },
      [id, ms],
    ),
  );

test('a slow model: the step, and the page that keeps the background awake, wait as long as it is still writing', async () => {
  await useMock();
  await h.setSettings({ autoAdvance: true });
  await h.bg(() => {
    globalThis.__holds = { open: 0 };
    globalThis.JTF.api.runtime.onConnect.addListener((port) => {
      if (port.name !== 'jtf-hold') return;
      globalThis.__holds.open++;
      port.onDisconnect.addListener(() => globalThis.__holds.open--);
    });
  });
  const reply = latch();
  ai.rules.answers = { hold: reply.hold };
  const page = await h.open('ai-step.html');
  try {
    const tabId = await h.tabId(page);
    const sent = () => page.$eval('body', (el) => el.dataset.sent || null);
    await h.bg((id) => globalThis.JTFBackground.answerPage(id, {}), tabId);
    await until(async () => ai.seen('answers') > 0, null, null, 15000);
    // A fill that asks nothing of its own, with the earlier run still writing.
    await h.bg((id) => void globalThis.JTFBackground.fillTab(id, { flow: true, ai: false }), tabId);
    await until(page.$eval.bind(page, '#last_name'), (el) => el.value === 'Lovelace', null, 15000);
    // Six minutes on, a reply may still be coming (ten is the longest one takes).
    await later(page, 6 * 60e3);
    await new Promise((resolve) => setTimeout(resolve, 12000));
    assert.equal(await sent(), null, 'the step was left before the AI’s answer was in');
    assert.equal((await aiStatus(page)).status, 'running');
    assert.equal(await h.bg(() => globalThis.__holds.open), 1, 'the page still keeps the background awake');
    reply.open();
    await until(sent, null, null, 20000);
    assert.match(await sent(), /^I want to join/, 'left with the answer in its box');
    await until(h.bg, () => globalThis.__holds.open === 0, null, 5000);
  } finally {
    reply.open();
    delete ai.rules.answers;
    await h.setSettings({ autoAdvance: false });
    await page.close();
  }
});

test('a run with no word from the AI for longer than any reply takes is ended, and says so', async () => {
  await useMock();
  const reply = latch();
  ai.rules.answers = { hold: reply.hold };
  const page = await h.open('ai-step.html');
  try {
    const tabId = await h.tabId(page);
    const before = ai.seen('answers');
    await h.bg((id) => globalThis.JTFBackground.answerPage(id, {}), tabId);
    await until(async () => ai.seen('answers') > before, null, null, 15000);
    await later(page, 12 * 60e3);
    const run = await until(
      async () => {
        const r = await aiStatus(page);
        return r && r.status === 'error' ? r : null;
      },
      null,
      null,
      30000,
    );
    assert.match(run.error, /Nothing from the AI for \d+ minutes/);
  } finally {
    reply.open();
    delete ai.rules.answers;
    await page.close();
  }
});

test('an answer the person changes in the form is remembered as they left it, and goes back that way', async () => {
  await useMock();
  const saved = () =>
    h.bg(async () => {
      const [entry] = await globalThis.JTF.store.getAnswers();
      return ((entry && entry.items) || []).find((i) => i.kind === 'essay') || null;
    });
  const answer = async (page) => {
    const tabId = await h.tabId(page);
    await h.bg((id) => globalThis.JTFBackground.answerPage(id, {}), tabId);
    await until(async () => ((await aiStatus(page)) || {}).status === 'done', null, null, 30000);
    return page.$eval('#why', (el) => el.value);
  };
  const page = await h.open('ai-questions.html');
  const mine = 'I want to join because I like pricing swaps by hand first and in Python second.';
  try {
    const draft = await answer(page);
    assert.deepEqual([(await saved()).value, (await saved()).draft], [draft, undefined]);
    // Leaving the box as it was changes nothing.
    await page.focus('#why');
    await page.keyboard.press('Tab');
    await page.focus('#why');
    await page.keyboard.press('Control+A');
    await page.keyboard.type(mine);
    await page.keyboard.press('Tab');
    const kept = await until(async () => ((await saved()).draft ? saved() : null), null, null, 5000);
    assert.deepEqual([kept.value, kept.draft], [mine, draft]);
    // The page opened again: what they wrote goes back, not the AI's draft.
    await page.reload();
    assert.equal(await answer(page), mine);
  } finally {
    await page.close();
  }
});

const NO_CREDIT =
  'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade.';
/** Claude's API with nothing left on the account, in Anthropic's words. */
const outOfCredit = () =>
  standin.claudeApi(() =>
    standin.json(400, { type: 'error', error: { type: 'invalid_request_error', message: NO_CREDIT } }),
  );
const BILLING = 'https://platform.claude.com/settings/billing';
/** An element's words and the links in it, by name. */
const said = (tab, selector) =>
  tab.call((s) => {
    const el = document.querySelector(s);
    if (!el || !el.getClientRects().length) return null;
    return {
      text: el.textContent,
      links: Object.fromEntries([...el.querySelectorAll('a')].map((a) => [a.textContent, a.href])),
    };
  }, selector);

test('no credit left: the popup’s card and the studio say so, with a link to add some', async () => {
  await setUp({ provider: 'anthropic' }, { anthropic: 'sk-ant-api03-e2e' });
  claude.now = outOfCredit();
  const page = await h.open('ai-questions.html');
  const tabId = await h.tabId(page);
  const popup = await open(`popup/popup.html?tab=${tabId}`);
  let studio;
  try {
    await until(popup.call, () => document.querySelector('#version').textContent);
    await popup.call(() => document.querySelector('#fill').click());
    const card = await until(
      async () => {
        const x = await said(popup, '#ai');
        return x && /out of credit/.test(x.text) ? x : null;
      },
      null,
      null,
      30000,
    );
    assert.equal(card.links['Add credit'], BILLING);
    assert.match(card.text, /Try again/);
    assert.match(card.text, /Open AI settings/);

    studio = await open(`studio/studio.html?tab=${tabId}`);
    const error = await until(() => said(studio, '#error'), null, null, 30000);
    assert.match(error.text, /^Your Claude \(Anthropic\) account is out of credit/);
    assert.equal(error.links['Add credit'], BILLING);
    assert.ok(await said(studio, '#error-settings'), 'the AI settings are a click away');
    // Another provider chosen in Settings meanwhile: "Try again" writes with it.
    await useMock();
    await studio.call(() => document.querySelector('#retry').click());
    await until(() => said(studio, '#editor'), null, null, 30000);
    assert.equal(await said(studio, '#error'), null);
  } finally {
    await popup.close();
    if (studio) await studio.close();
    await page.close();
  }
});

test('Quick apply stopped for want of credit: the popup’s line has the link too', async () => {
  const page = await h.open('ai-questions.html');
  const tabId = await h.tabId(page);
  // The record as the studio leaves it when a call fails there.
  await h.bg(
    async ([id, url]) => {
      const { store, api } = globalThis.JTF;
      const { url: at } = await api.tabs.get(id);
      const { profile } = await store.getActive();
      await store.setQuickStatus({
        id: 'run1',
        tabId: id,
        url: at,
        profileId: profile.id,
        state: 'running',
        also: [],
        startedAt: Date.now(),
      });
      const message = 'Your Claude (Anthropic) account is out of credit. Add some and try again.';
      await globalThis.JTFBackground.handlers['jtf:quick-fail']({ tabId: id, run: 'run1', message, url });
    },
    [tabId, BILLING],
  );
  const popup = await open(`popup/popup.html?tab=${tabId}`);
  try {
    const line = await until(() => said(popup, '#quick-status'), null, null, 10000);
    assert.match(line.text, /out of credit/);
    assert.equal(line.links['Add credit'], BILLING);
  } finally {
    await h.bg((id) => globalThis.JTF.store.removeQuickStatus(id), tabId);
    await popup.close();
    await page.close();
  }
});

test('no key: the popup says what one is for, and never drops the card you pressed', async () => {
  await setUp({ provider: 'openrouter' }, {});
  const page = await h.open('ai-questions.html');
  const popup = await open(`popup/popup.html?tab=${await h.tabId(page)}`);
  const press = (name) =>
    popup.call((n) => [...document.querySelectorAll('#ai button')].find((b) => b.textContent === n).click(), name);
  const card = (words) =>
    until(
      async () => {
        const x = await said(popup, '#ai');
        return x && x.text.includes(words) ? x.text : null;
      },
      null,
      null,
      30000,
    );
  try {
    await until(popup.call, () => document.querySelector('#version').textContent);
    await popup.call(() => document.querySelector('#fill').click());
    assert.match(
      await card('Connect an AI model with your own key'),
      /^\d+ questions still empty[^]*Set up AI answers$/,
    );
    // With a key they are answered; taken out again, the next press says so rather than putting the card away.
    await useMock();
    await popup.call(() => document.querySelector('#fill').click());
    await card('AI answered');
    await setUp({ provider: 'openrouter' }, {});
    await press('Answer empty ones');
    assert.match(await card('Connect an AI model with your own key'), /^AI answers/);
  } finally {
    await popup.close();
    await page.close();
  }
});

test('offline: the popup says so, and trying again once back works', async () => {
  await useMock();
  const page = await h.open('ai-questions.html');
  const tabId = await h.tabId(page);
  const popup = await open(`popup/popup.html?tab=${tabId}`);
  // The provider's address as a browser with no connection finds it.
  const line = (on) =>
    h.bg(
      ([on, url]) => {
        Object.defineProperty(navigator, 'onLine', { value: on, configurable: true });
        globalThis.JTF.store.saveAiSettings({ baseUrl: on ? url : 'http://127.0.0.1:9/v1' });
      },
      [on, ai.url],
    );
  try {
    await until(popup.call, () => document.querySelector('#version').textContent);
    await line(false);
    await popup.call(() => document.querySelector('#fill').click());
    const card = await until(
      async () => {
        const x = await said(popup, '#ai');
        return x && /offline/.test(x.text) ? x : null;
      },
      null,
      null,
      30000,
    );
    assert.match(card.text, /You’re offline\. Connect to the internet, then try again\./);
    assert.doesNotMatch(card.text, /settings/i, 'nothing to change there');
    await line(true);
    await popup.call(() =>
      [...document.querySelectorAll('#ai button')].find((b) => b.textContent === 'Try again').click(),
    );
    await until(
      async () => /AI answered \d+ question/.test(((await said(popup, '#ai')) || {}).text),
      null,
      null,
      30000,
    );
  } finally {
    await line(true);
    await popup.close();
    await page.close();
  }
});
