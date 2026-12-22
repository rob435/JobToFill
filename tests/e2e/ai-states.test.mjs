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
  await h.setProfile(PROFILE);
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
