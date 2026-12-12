'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers').load();
require('../../extension/lib/jobpage.js');
const D = require('../../extension/lib/discover.js');
const S = require('../../extension/lib/discover-sources.js');
const J = require('../../extension/lib/jobs.js');
const modules = Promise.all([
  import('../../extension/discover/directories.js'),
  import('../../extension/discover/search.js'),
]);
const q = { niches: ['software'], seedNames: [], seeds: [], place: 'any', size: 'any', hideTrackr: true };
const list = () => ({ at: Date.now(), names: [], domains: [], answered: 2, asked: 2 });
const fakeStore = (cache = { trackr: list(), listed: list() }) => ({
  getDiscoverCache: async () => cache,
  setDiscoverCache: async (data) => Object.assign(cache, data),
});
const nextTick = () => new Promise((r) => setImmediate(r));

test('one fast directory is usable while two others are stalled, with no late edit or stale notification', async (t) => {
  const [{ createDirectoryReader }] = await modules;
  let finish,
    notices = 0;
  const held = new Promise((resolve) => {
    finish = resolve;
  });
  const calls = [];
  t.mock.method(S, 'portfolio', async (key) => {
    calls.push(key);
    if (key === 'yc') await held;
    return { firms: [{ name: key }] };
  });
  t.mock.method(S, 'hnHiring', async () => {
    calls.push('hn');
    await held;
    return { ...list(), posts: [] };
  });
  const read = createDirectoryReader({
    store: fakeStore(),
    fetch: async () => {
      throw Error('unexpected request');
    },
  });
  const results = [];
  for (let i = 0; i < 2; i++) {
    let release;
    const stopWaiting = new Promise((r) => {
      release = r;
    });
    const reading = read({ ...q, portfolios: true, hn: true }, { stopWaiting, onReady: () => notices++ });
    await nextTick();
    release();
    const done = await reading;
    assert.deepEqual(done.portfolio.firms, [{ name: 'seedcamp' }]);
    assert.equal(done.hn, null);
    assert.match(done.portfolio.note, /YC/);
    results.push(done);
  }
  assert.equal(calls.filter((c) => c === 'yc').length, 1);
  assert.equal(calls.filter((c) => c === 'hn').length, 1);
  await read(q);
  finish();
  await nextTick();
  assert.equal(notices, 0);
  assert.equal(results[0].portfolio.firms.length, 1);
});

test('a partial refresh keeps previously known employers and clearly identifies missing coverage', async (t) => {
  const [{ createDirectoryReader }] = await modules;
  const trackr = { ...list(), at: Date.now() - 48 * 3600e3, domains: ['old.example'] };
  const store = fakeStore({ trackr, listed: list() });
  t.mock.method(D, 'trackrCompanies', async () => ({ ...list(), answered: 1, names: ['new'] }));
  const read = createDirectoryReader({ store });
  const res = await read(q);
  assert.deepEqual(res.listed.names, ['new']);
  assert.deepEqual(res.listed.domains, ['old.example']);
  assert.equal(res.listNote, 'Trackr');
  assert.equal((await read(q)).listNote, 'Trackr');
});

test('HN role objects survive source validation and a matching name cannot attach an address to a different firm', async () => {
  const [{ createDirectoryReader }, { searchFirms }] = await modules;
  const firm = D.firmFrom({ n: 'Orbit', d: 'original.example', t: ['software'] });
  const post = S.parsePost({
    id: '120',
    html: 'Orbit | Software Engineering Intern | London | https://orbit.example<p>Send to jobs@orbit.example</p>',
  });
  assert.ok(post.roles[0].title);
  const hn = { ...list(), posts: [null, { company: 'Bad', urls: {} }, post] };
  const read = createDirectoryReader({ store: fakeStore({ trackr: list(), listed: list(), hn }) });
  const query = { ...q, hn: true };
  const { results } = searchFirms([firm], query, await read(query));
  assert.equal(results.length, 2);
  assert.equal(results.find((r) => r.firm.domain === firm.domain).firm.hn, undefined);
  assert.deepEqual(results.find((r) => r.flags.hn).firm.hn.emails, ['jobs@orbit.example']);
  assert.equal(firm.hn, undefined);
});

test('cache errors do not hide network results and stalled storage still allows the local registry', async (t) => {
  const [{ createDirectoryReader }, { searchFirms }] = await modules;
  const broken = async () => {
    throw Error('storage failed');
  };
  const store = { getDiscoverCache: broken, setDiscoverCache: broken };
  t.mock.method(D, 'trackrCompanies', async () => list());
  t.mock.method(S, 'simplifyListings', async () => list());
  const read = createDirectoryReader({ store });
  assert.deepEqual((await read(q)).sources, ['Trackr', 'Simplify']);
  store.getDiscoverCache = () => new Promise(() => {});
  const data = await read(q, { stopWaiting: Promise.resolve() });
  assert.match(data.listNote, /tracker lists/);
  const firm = D.firmFrom({ n: 'Orbit', d: 'original.example', t: ['software'] });
  assert.equal(searchFirms([firm], q, data).results.length, 1);
});

test(
  'Find jobs stops queued and uncooperative feeds while keeping the lists that finished',
  { timeout: 2500 },
  async () => {
    const controller = new AbortController();
    const url = 'https://jobs.example/role/123456';
    let calls = 0;
    const fetch = async () => {
      calls++;
      if (calls > 1) return new Promise(() => {});
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ programmes: [{ company: { name: 'Orbit' }, name: 'Graduate', url }] }),
      };
    };
    const result = await J.load(
      { group: 'all', extras: false, includeSimplify: false },
      {
        signal: controller.signal,
        fetch,
        progress: (n) => {
          if (n === 1) controller.abort();
        },
      },
    );
    assert.equal(result.stopped, true);
    assert.equal(result.jobs.length, 1);
    assert.equal(result.failures.length, result.total - 1);
    assert.equal(calls, 4);
    assert.equal(Object.keys(result.cache).length, 1);
  },
);

test('a stalled response body times out even when the provider ignores its signal', { timeout: 1500 }, async () => {
  const r = await D.get(
    async () => ({ ok: true, status: 200, text: () => new Promise(() => {}) }),
    'https://example.org/jobs',
    { retries: 0, timeout: 20 },
  );
  assert.equal(r.ok, false);
  assert.equal(r.error, 'timed out');
});

test('a partially damaged list is retried on the next load after a failed repair', async () => {
  const scope = { group: 'Hong Kong Finance', extras: false, includeSimplify: false };
  const [first, second] = J.feeds(scope).boards;
  const items = J.trackr(
    [{ company: { name: 'Example' }, name: 'Analyst', url: 'https://example.org/analyst' }],
    first,
  );
  const at = Date.now();
  const cache = { [first.url]: { at, items: [...items, null] }, [second.url]: { at, items: [] } };
  let calls = 0;
  const fetch = async () => {
    calls++;
    throw Error('offline');
  };
  const a = await J.load(scope, { fetch, cache });
  const b = await J.load(scope, { fetch, cache: a.cache });
  assert.equal(calls, 2);
  assert.equal(b.stale, 1);
  assert.equal(b.jobs[0].check, true);
});

test('HTTP success with an unrecognised feed cannot replace the previous jobs', async () => {
  const scope = { group: 'Hong Kong Finance', extras: false };
  const feeds = J.feeds(scope);
  const items = J.trackr(
    [{ company: { name: 'Example' }, name: 'Analyst', url: 'https://example.org/analyst' }],
    feeds.boards[0],
  );
  const cache = Object.fromEntries([...feeds.boards, ...feeds.other].map((f) => [f.url, { at: Date.now(), items }]));
  const fetch = async (url) => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify(url.includes('trackr') ? { programmes: [null, {}] } : [{ error: 'maintenance' }]),
  });
  const result = await J.load(scope, { fetch, cache, refresh: true });
  assert.equal(result.stale, 4);
  assert.equal(result.failures.length, 4);
  assert.equal(result.jobs.length, 1);
  assert.equal(result.jobs[0].check, true);
  assert.equal((await S.simplifyListings({ fetch })).answered, 0);
  assert.equal((await S.hnHiring({ fetch })).answered, 0);
});

test('a late Wikipedia result shared by repeated searches is available on the next search', async (t) => {
  const [{ createDirectoryReader }] = await modules;
  let finish,
    reads = 0,
    notices = 0;
  const held = new Promise((resolve) => {
    finish = resolve;
  });
  t.mock.method(D, 'wikiFind', async (name) => ({ title: name }));
  t.mock.method(D, 'wikiSimilar', async () => {
    reads++;
    await held;
    return [{ title: 'Nearby', shared: ['Tech'] }];
  });
  const read = createDirectoryReader({ store: fakeStore() });
  const query = { ...q, seedNames: ['Orbit'] };
  for (let i = 0; i < 2; i++) {
    let release;
    const stopWaiting = new Promise((r) => {
      release = r;
    });
    const snapshot = read(query, { stopWaiting, onReady: () => notices++ });
    await nextTick();
    release();
    assert.equal((await snapshot).similar, null);
  }
  finish();
  await nextTick();
  assert.equal(notices, 1);
  assert.equal((await read(query)).similar[0].title, 'Nearby');
  assert.equal(reads, 1);
});
