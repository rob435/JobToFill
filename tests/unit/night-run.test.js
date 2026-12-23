'use strict';
// Tonight worked a tab at a time (lib/night-run.js), over a browser made of plain objects: what a real one shows too slowly,
// or not at all in a test (a page nobody looks at, a worker that starts afresh, a browser that restarts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { load } = require('./helpers.js');

const JTF = load();
const LIB = path.join(__dirname, '..', '..', 'extension', 'lib');
for (const f of ['jobpage', 'tracker', 'desk', 'form-address', 'night', 'night-run'])
  require(path.join(LIB, `${f}.js`));

const event = () => {
  const on = [];
  return { addListener: (fn) => on.push(fn), fire: (...args) => Promise.all(on.map((fn) => fn(...args))) };
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 30));

/** A browser with nothing open, and what is stored in it. `worker()` starts the background afresh over the same two. */
function browser() {
  const tabs = new Map(); // id -> { id, url, active, windowId, status, seen: is its page in view? }
  const lists = {};
  const session = {};
  const alarms = new Map();
  let last = 100;
  const b = {
    tabs,
    lists,
    session,
    alarms,
    filled: [],
    wrote: [],
    shown: [],
    history: [],
    desks: [],
    place: {},
    runs: {},
    leads: {}, // an address -> where it sends its visitor on to
  };
  b.profiles = { p: { id: 'p', education: [], experience: [], customAnswers: [] }, q: { id: 'q' } };
  b.active = 'p';
  b.ai = { ok: true };
  b.open = (url, more) => {
    const tab = { id: ++last, url, active: false, windowId: 1, status: 'complete', seen: true, ...more };
    tabs.set(tab.id, tab);
    return tab;
  };
  b.worker = () => {
    const on = {
      updated: event(),
      removed: event(),
      activated: event(),
      focus: event(),
      changed: event(),
      alarm: event(),
    };
    const startup = event();
    const api = {
      tabs: {
        get: async (id) => tabs.get(id) || Promise.reject(new Error('No tab')),
        query: async (q) =>
          [...tabs.values()].filter((t) => Object.entries(q).every(([k, v]) => t[k] === v)).map((t) => ({ ...t })),
        create: async ({ url, active }) => ({ ...b.open(b.leads[url] || url, { active: !!active }) }),
        update: async (id, props) => {
          const tab = tabs.get(id);
          if (!tab) throw new Error('No tab');
          if (props.active) for (const t of tabs.values()) if (t.windowId === tab.windowId) t.active = false;
          Object.assign(tab, props);
          if (props.active) on.activated.fire({ tabId: id, windowId: tab.windowId });
          return { ...tab };
        },
        remove: async (id) => void tabs.delete(id),
        reload: async () => {},
        onUpdated: on.updated,
        onRemoved: on.removed,
        onActivated: on.activated,
      },
      windows: { getAll: async () => [{ id: 1, focused: true }], update: async () => {}, onFocusChanged: on.focus },
      alarms: {
        get: async (name) => alarms.get(name),
        create: async (name, a) => void alarms.set(name, a),
        clear: async (name) => void alarms.delete(name),
        onAlarm: on.alarm,
      },
      storage: { onChanged: on.changed },
      runtime: { onStartup: startup },
      scripting: {
        executeScript: async ({ target }) => [{ result: tabs.get(target.tabId).seen ? 'visible' : 'hidden' }],
      },
    };
    const store = {
      getActive: async () => ({
        profile: b.profiles[b.active],
        settings: {},
        all: { order: Object.keys(b.profiles) },
      }),
      getTonight: async (id) => structuredClone(id ? lists[id] || [] : Object.values(lists).flat()),
      updateTonight: async (id, fn) => {
        const before = structuredClone(lists[id] || []);
        const next = await fn(before);
        if (next) lists[id] = structuredClone(next);
        return structuredClone(lists[id] || []);
      },
      getQuickStatuses: async () => b.desks,
      getQuickStatus: async (tabId) => b.desks.find((d) => d.tabId === tabId) || null,
      getDoc: async () => ({}),
      getHistory: async () => b.history,
    };
    const run = JTF.nightRun.create({
      api,
      store,
      lastLook: { look: async () => null },
      sheets: { read: async () => ({ rows: [], earlier: [] }) },
      quickStart: async (tabId) => (b.wrote.push(tabId), { ok: true }),
      autopilot: async (tabId) => (b.filled.push(tabId), { ok: true }),
      runStatus: async (tabId) => b.runs[tabId] || null,
      showToast: async (tabId, words) => b.shown.push(words),
      aiAvailable: async () => b.ai,
      humanApplication: async () => false,
      readOpeners: async () => [],
      jobOf: async () => null,
      area: () => ({
        get: async (k) => ({ [k]: session[k] }),
        set: async (o) => void Object.assign(session, o),
        remove: async (k) => void delete session[k],
      }),
      why: () => 'missing',
      documentsIn: async () => ({ desk: null, letter: b.letter }),
      attach: async () => ({}),
      nowhere: async (tabId) => b.place[tabId] || '',
      signInPage: async () => false,
      flowOf: async (tabId) => (b.runs[tabId] || {}).flow || null,
      sameSite: (x, y) => new URL(x).host === new URL(y).host,
    });
    return { run, on, startup, act: (id) => api.tabs.update(id, { active: true }) };
  };
  return b;
}
const role = (n, firm = `firm${n}`) => ({
  url: `https://${firm}.example/jobs/${n}`,
  key: `k${n}`,
  company: firm,
  role: 'Intern',
});
/** An item of p's list, got ready in a tab behind another. */
async function prepared(b, w, n) {
  b.ai = { ok: false };
  await w.run.handlers['jtf:night-add']({ roles: [role(n)] });
  await settled();
  const item = b.lists.p.find((x) => x.key === `k${n}`);
  assert.equal(item.state, 'prepared');
  return item;
}

test('night-run: a form is filled when its tab is in view, once, and never while nobody can see it', async () => {
  const b = browser();
  const w = b.worker();
  const list = b.open('https://list.example/', { active: true });
  const { tabId } = await prepared(b, w, 1);
  assert.equal(b.tabs.get(tabId).active, false, 'opened behind');
  assert.equal(b.tabs.get(tabId).autoDiscardable, false, 'and kept awake');
  assert.equal(w.run.waiting(tabId), true);
  await w.on.updated.fire(tabId, { status: 'complete' });
  await settled();
  assert.deepEqual(b.filled, []);
  // Its tab is chosen in a window that something covers.
  b.tabs.get(tabId).seen = false;
  await w.act(tabId);
  await settled();
  assert.deepEqual(b.filled, []);
  // In view now: two things say so at once.
  b.tabs.get(tabId).seen = true;
  await Promise.all([w.on.focus.fire(1), w.on.activated.fire({ tabId, windowId: 1 })]);
  await settled();
  assert.deepEqual(b.filled, [tabId]);
  assert.match(b.shown[0], /^Tonight: filling this in\. It never presses Submit\.$/);
  assert.equal(w.run.waiting(tabId), false);
  await w.act(list.id);
  await w.act(tabId);
  await settled();
  assert.deepEqual(b.filled, [tabId], 'after that it is your press');
});

test('night-run: a tab you took to another site, or that only describes the job, isn’t filled by itself', async () => {
  const b = browser();
  const w = b.worker();
  const { tabId } = await prepared(b, w, 1);
  b.tabs.get(tabId).url = 'https://shop.example/checkout';
  await w.act(tabId);
  await settled();
  assert.deepEqual(b.filled, []);
  assert.equal(b.lists.p[0].away, true, 'and its row says so');
  // "Open again" opens the application afresh, and leaves your tab alone.
  await w.run.handlers['jtf:night-open']({ id: b.lists.p[0].id });
  await settled();
  assert.equal(b.tabs.get(tabId).url, 'https://shop.example/checkout');
  const afresh = b.lists.p[0].tabId;
  assert.notEqual(afresh, tabId);
  assert.equal(b.tabs.get(afresh).url, role(1).url);
  assert.deepEqual(b.filled.splice(0), [afresh]);
  const posting = await prepared(b, w, 2);
  b.place[posting.tabId] = 'job';
  await w.act(posting.tabId);
  await settled();
  assert.deepEqual(b.filled, []);
  assert.equal(b.lists.p.find((x) => x.id === posting.id).apply, true);
  // Apply leads on to a recruiting system's form.
  delete b.place[posting.tabId];
  b.tabs.get(posting.tabId).url = 'https://boards.greenhouse.io/firm2/jobs/4012345/apply';
  await w.on.updated.fire(posting.tabId, { status: 'complete' });
  await settled();
  assert.deepEqual(b.filled, [posting.tabId]);
  // Its number there is another: it is the same item still, by its employer and role.
  const url = b.tabs.get(posting.tabId).url;
  const entry = { id: 'a2', profileId: 'p', company: 'Firm2', role: 'Intern', jobUrl: url, filled: 9 };
  await w.run.saw(posting.tabId, { entry, url });
  assert.deepEqual(
    b.lists.p.map((x) => [x.key, x.appId || '']),
    [
      ['k1', ''],
      ['k2', 'a2'],
    ],
  );
  // Another employer's form in that tab is another application.
  const other = 'https://boards.greenhouse.io/monzo/jobs/88';
  b.tabs.get(posting.tabId).url = other;
  await w.run.saw(posting.tabId, { entry: { ...entry, id: 'a3', company: 'Monzo', jobUrl: other }, url: other });
  assert.deepEqual(
    b.lists.p.map((x) => [x.appId || '', x.code]),
    [
      ['', ''],
      ['a2', 'left'],
      ['a3', ''],
    ],
  );
});

test('night-run: another employer’s form, or another job on the same site, isn’t filled in an item’s tab', async () => {
  const b = browser();
  const w = b.worker();
  const { tabId } = await prepared(b, w, 1);
  for (const url of ['https://boards.greenhouse.io/monzo/jobs/88', 'https://firm1.example/jobs/2']) {
    b.tabs.get(tabId).url = url;
    await w.act(tabId);
    await settled();
    assert.deepEqual(b.filled, [], url);
  }
  b.tabs.get(tabId).url = role(1).url;
  await w.act(tabId);
  await settled();
  assert.deepEqual(b.filled, [tabId]);
});

test('night-run: an address that sends its visitor on elsewhere is filled where it led', async () => {
  const b = browser();
  const w = b.worker();
  b.leads['https://firm1.example/jobs/1'] = 'https://people.portal.example/apply/77';
  const { tabId } = await prepared(b, w, 1);
  await w.act(tabId);
  await settled();
  assert.deepEqual(b.filled, [tabId]);
});

test('night-run: one after another goes past what isn’t there to be filled, and back to the list', async () => {
  const b = browser();
  const w = b.worker();
  const list = b.open('https://list.example/', { active: true });
  const [one, two, three] = [await prepared(b, w, 1), await prepared(b, w, 2), await prepared(b, w, 3)];
  b.tabs.get(one.tabId).url = 'https://shop.example/checkout';
  b.place[two.tabId] = 'job';
  await w.run.handlers['jtf:night-walk']({ on: true }, { tab: { ...list } });
  await settled();
  assert.deepEqual(b.filled, [three.tabId]);
  assert.equal(b.tabs.get(three.tabId).active, true);
  const run = {
    kind: 'auto',
    state: 'stopped',
    code: 'missing',
    message: '',
    filled: 3,
    startedAt: 1,
    finishedAt: Date.now(),
  };
  b.runs[three.tabId] = run;
  await w.run.ended(three.tabId, run);
  await settled();
  assert.equal(b.tabs.get(list.id).active, true);
  assert.equal(b.session.nightWalk, undefined);
});

test('night-run: stopped while the next form is looked for, none is brought to the front', async () => {
  const b = browser();
  const w = b.worker();
  const list = b.open('https://list.example/', { active: true });
  const [one, two] = [await prepared(b, w, 1), await prepared(b, w, 2)];
  const { get } = b.tabs;
  b.tabs.get = (id) => {
    // Your press, while its tab is asked after.
    if (id === one.tabId) delete b.session.nightWalk;
    return get.call(b.tabs, id);
  };
  await w.run.handlers['jtf:night-walk']({ on: true }, { tab: { ...list } });
  await settled();
  const { nightWalk } = b.session;
  delete b.session.nightWalk; // (nothing goes on watching, whatever comes of this)
  assert.deepEqual([b.filled, nightWalk], [[], undefined]);
  assert.equal(get.call(b.tabs, list.id).active, true);
  assert.equal(get.call(b.tabs, two.tabId).active, false);
});

test('night-run: a fill that ends as it is put on the list is said to be over', async () => {
  const b = browser();
  const w = b.worker();
  const url = 'https://acme.example/apply/1';
  const { id } = b.open(url, { active: true });
  const run = { kind: 'fill', state: 'running', filled: 3, startedAt: Date.now() - 200 };
  const over = { ...run, state: 'stopped', code: 'missing', message: '', finishedAt: Date.now() };
  let looks = 0;
  Object.defineProperty(b.runs, id, { get: () => (looks++ ? over : run) });
  const entry = { id: 'a1', url, profileId: 'p', company: 'Acme', role: 'Intern', filled: 3 };
  await w.run.saw(id, { entry, url });
  await settled();
  assert.equal(b.lists.p.length, 1);
  assert.notEqual(b.lists.p[0].state, 'filling');
});

test('night-run: the popup, on a tab that went from one application to another: this one is offered, and put on the list', async () => {
  const b = browser();
  const w = b.worker();
  const { id, tabId } = await prepared(b, w, 1);
  const { handlers } = w.run;
  assert.deepEqual(await handlers['jtf:night-on']({ tabId }), { on: true, state: 'prepared' });
  b.tabs.get(tabId).url = 'https://people.other.example/apply/5';
  assert.deepEqual(await handlers['jtf:night-on']({ tabId }), { on: false });
  await handlers['jtf:night-add']({ tabId });
  await settled();
  assert.deepEqual(
    b.lists.p.map((x) => [x.state, x.code, x.tabId]),
    [
      ['closed', 'left', null],
      ['prepared', '', tabId],
    ],
  );
  assert.equal(b.lists.p[0].id, id);
  // Pressed twice, it is there once.
  await handlers['jtf:night-add']({ tabId });
  assert.equal(b.lists.p.length, 2);
});

test('night-run: a worker that starts afresh knows what waits from the list, and goes on with it', async () => {
  const b = browser();
  const before = b.worker();
  const { tabId } = await prepared(b, before, 1);
  const w = b.worker();
  await w.run.ready;
  assert.equal(w.run.waiting(tabId), true);
  await w.act(tabId);
  await settled();
  assert.deepEqual(b.filled, [tabId]);
  // Half-way through opening: nothing is opened twice, and the alarm goes on with it.
  b.lists.p.push({
    ...b.lists.p[0],
    ...role(2),
    id: 'x2',
    form: '',
    tabId: null,
    started: false,
    state: 'waiting',
    loadedAt: 0,
  });
  const again = b.worker();
  await again.on.alarm.fire({ name: JTF.nightRun.ALARM });
  await settled();
  const second = b.lists.p.find((x) => x.id === 'x2');
  assert.equal(second.state, 'prepared');
  assert.equal([...b.tabs.values()].filter((t) => t.url === role(2).url).length, 1);
  assert.equal(b.alarms.size, 1, 'the first is still being filled');
});

test('night-run: after the browser restarts nothing is opened or filled by itself', async () => {
  const b = browser();
  const w = b.worker();
  const first = await prepared(b, w, 1);
  b.lists.p.push({ ...b.lists.p[0], ...role(2), id: 'x2', tabId: null, state: 'waiting' });
  b.lists.p.push({ ...b.lists.p[0], ...role(3), id: 'x3', tabId: 7, started: true, state: 'ready', filled: 9 });
  b.tabs.clear();
  const back = b.open(role(1).url); // the browser brings this one back
  const next = b.worker();
  await next.startup.fire();
  await settled();
  const by = (id) => b.lists.p.find((x) => x.id === id);
  assert.deepEqual([by(first.id).state, by(first.id).tabId], ['prepared', back.id]);
  assert.deepEqual([by('x2').state, by('x2').code], ['stopped', 'held'], 'opened again only when you ask');
  assert.deepEqual([by('x3').state, by('x3').code], ['stopped', 'restarted'], 'never said to be ready still');
  assert.equal(b.tabs.size, 1);
  assert.deepEqual(b.filled, []);
});

test('night-run: a fill held up at a sign-in is yours, with the page’s own words when it waits for you', async () => {
  const b = browser();
  const w = b.worker();
  const { id, tabId } = await prepared(b, w, 1);
  const now = () => b.lists.p.find((x) => x.id === id);
  b.runs[tabId] = {
    kind: 'auto',
    state: 'running',
    stage: 'account',
    message: 'Signing you in…',
    startedAt: Date.now(),
  };
  await w.act(tabId);
  const told = (run) => w.on.changed.fire({ [`run:${tabId}`]: { newValue: run } }, 'session');
  // (A run is there already: it is that one's now, and nothing is begun over it.)
  await settled();
  assert.deepEqual(b.filled, []);
  await told(b.runs[tabId]);
  await settled();
  assert.equal(now().waits, '', 'JobToFill is signing in');
  const message = 'Complete the “I’m not a robot” check: JobToFill then signs you in.';
  b.runs[tabId] = { ...b.runs[tabId], message, flow: { waiting: {} } };
  await told(b.runs[tabId]);
  await settled();
  assert.equal(now().waits, message.slice(0, -1));
  b.runs[tabId] = { ...b.runs[tabId], stage: 'checking', flow: null };
  await told(b.runs[tabId]);
  await settled();
  assert.equal(now().waits, '', 'you are in: it goes on');
});

test('night-run: another profile’s list waits for its turn, and a private window is left out', async () => {
  const b = browser();
  const w = b.worker();
  const { tabId } = await prepared(b, w, 1);
  b.active = 'q';
  await w.act(tabId);
  await settled();
  assert.deepEqual(b.filled, [], 'it would be filled with the other profile');
  const hidden = b.open('https://firm9.example/jobs/9', { incognito: true });
  assert.ok((await w.run.handlers['jtf:night-add']({ tabId: hidden.id })).error);
  assert.deepEqual(b.lists.q || [], []);
});

test('night-run: a job whose page says it is closed is stopped before its letter and CV are paid for', async () => {
  for (const about of ['closed', 'list']) {
    const b = browser();
    const w = b.worker();
    b.place = new Proxy({}, { get: () => about }); // whichever tab it opens in
    await w.run.handlers['jtf:night-add']({ roles: [role(1)] });
    await settled();
    const [item] = b.lists.p;
    assert.deepEqual([item.state, item.code, item.about], ['stopped', 'noform', about]);
    assert.deepEqual(b.wrote, []);
  }
});

test('night-run: a letter and CV there already are used, and one of the two missing is all that is written', async () => {
  const text = 'Dear Acme…';
  const cv = { name: 'cv.pdf' };
  for (const [letter, wrote] of [
    [{ id: 'l1', text, cv }, 0],
    [{ id: 'l1', text, cv: null }, 1],
    [{ id: 'l1', text: '', cv }, 1],
  ]) {
    const b = browser();
    b.letter = letter;
    const w = b.worker();
    await w.run.handlers['jtf:night-add']({ roles: [role(1)] });
    await settled();
    assert.equal(b.wrote.length, wrote, JSON.stringify(letter));
    const [item] = b.lists.p;
    if (!wrote) assert.deepEqual([item.state, item.docs, item.letterId], ['prepared', 'both', 'l1']);
  }
});
