'use strict';
// What is put away and later removed by itself, on an injected clock: never twice, never the person's own, and never
// without having been where it can be taken back.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, installChrome } = require('./helpers');
require('../../extension/lib/tracker.js');
globalThis.DOMParser = require('linkedom').DOMParser;
const JTF = load();
require('../../extension/lib/jobpage.js');
require('../../extension/lib/discover.js');
require('../../extension/lib/discover-sources.js');
require('../../extension/lib/jobs.js');
const H = require('../../extension/lib/housekeeping.js');
const { store } = JTF;

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 3, 9);
const app = (id, daysAgo, over = {}) => ({
  id,
  url: `https://${id}.example.com/apply`,
  host: `${id}.example.com`,
  company: `Firm ${id}`,
  role: 'Analyst',
  filled: 10,
  stage: 'filled',
  date: NOW - daysAgo * DAY,
  updatedAt: NOW - daysAgo * DAY,
  ...over,
});
const ids = (list) => list.map((a) => a.id);

test('housekeeping: an application never sent goes to the old attempts after a fortnight, and for good 60 days later', () => {
  const list = [app('a', 13), app('b', 14)];
  const first = H.applications(list, { now: NOW });
  assert.deepEqual([first.old, first.removed, first.list.map((a) => a.old)], [1, 0, [undefined, { at: NOW }]]);
  assert.equal(H.applications(first.list, { now: NOW }).list, first.list, 'nothing to write the second time');
  const before = H.applications(first.list, { now: NOW + 59 * DAY });
  assert.deepEqual(ids(before.list), ['a', 'b']);
  const after = H.applications(first.list, { now: NOW + 60 * DAY });
  assert.deepEqual([ids(after.list), after.removed], [['a'], 1]);
  assert.equal(H.goneFrom(first.list[1]), NOW + 60 * DAY);
});

test('housekeeping: long unopened, it is still put away first: nothing goes unseen', () => {
  const { list, old, removed } = H.applications([app('a', 400)], { now: NOW });
  assert.deepEqual([ids(list), old, removed], [['a'], 1, 0]);
});

test('housekeeping: how long is the person’s to choose, and "Never" is never', () => {
  assert.deepEqual(
    [7, 14, 30, 0, '7', 3, null, undefined].map((n) => H.tidyDays({ tidyAttempts: n })),
    [7, 14, 30, 0, 7, 14, 14, 14],
  );
  const at = (days, list) => H.applications(list, { now: NOW, days }).old;
  assert.deepEqual([at(7, [app('a', 8)]), at(14, [app('a', 8)]), at(30, [app('a', 29)])], [1, 0, 0]);
  const never = [app('a', 900), app('b', 900, { old: { at: NOW - 500 * DAY } })];
  assert.equal(H.applications(never, { now: NOW, days: 0 }).list, never);
});

test('housekeeping: any sign of a real application keeps it', () => {
  const signs = {
    sent: { events: [{ kind: 'sent', at: NOW - 90 * DAY, messageId: 'page:sent' }], stage: 'applied' },
    email: { events: [{ kind: 'received', at: NOW - 90 * DAY, messageId: 'm' }], stage: 'applied' },
    news: { events: [{ kind: null, at: NOW - 90 * DAY, messageId: 'm' }] },
    stage: { manual: { stage: 'withdrawn', at: 1 }, stage: 'withdrawn' },
    note: { notes: 'Ask Grace' },
    restored: { kept: 1 },
    added: { added: true },
  };
  const list = Object.entries(signs).map(([id, over]) => app(id, 300, over));
  assert.equal(H.applications(list, { now: NOW }).list, list);
  // Put away, and then an email came for it.
  const back = H.applications([app('a', 80, { ...signs.email, old: { at: NOW - 70 * DAY } })], { now: NOW });
  assert.deepEqual([ids(back.list), back.list[0].old, back.removed], [['a'], undefined, 0]);
});

test('housekeeping: a fill of a box or two, or of a page on this machine, is the first to go', () => {
  const list = [app('a', 3, { filled: 2 }), app('b', 3, { host: 'localhost' }), app('c', 3)];
  assert.deepEqual(
    H.applications(list, { now: NOW }).list.map((a) => !!a.old),
    [true, true, false],
  );
});

test('housekeeping: a form still open isn’t given up on before the day after it closes', () => {
  const list = [app('a', 20, { closes: '2026-12-03' }), app('b', 20, { closes: '2026-12-01' }), app('c', 20)];
  assert.deepEqual(
    H.applications(list, { now: NOW }).list.map((a) => !!a.old),
    [false, true, true],
  );
  assert.equal(H.applications([list[0]], { now: NOW + 2 * DAY }).old, 1);
});

test('housekeeping: the link to a test goes once it is done, or two weeks after', () => {
  const date = (over) => ({
    id: 'm',
    kind: 'test',
    at: NOW,
    link: 'https://www.hackerrank.com/test/1',
    set: NOW,
    ...over,
  });
  const list = [app('a', 1, { stage: 'test', manual: { stage: 'test', at: NOW }, dates: [date()] })];
  assert.equal(H.applications(list, { now: NOW + 13 * DAY }).list, list, 'nothing to write');
  const after = H.applications(list, { now: NOW + 15 * DAY }).list;
  assert.equal(after[0].dates[0].link, '');
  assert.equal(H.applications(after, { now: NOW + 15 * DAY }).list, after);
});

test('housekeeping: after an update, what was there before gets its full time', () => {
  const list = [app('a', 300), app('b', 300, { filled: 1 })];
  const since = NOW - DAY;
  assert.equal(H.applications(list, { now: NOW, since }).list, list);
  assert.equal(H.applications(list, { now: NOW + 13 * DAY, since }).old, 2);
  const old = [app('a', 300, { old: { at: NOW - 100 * DAY } })];
  assert.equal(H.applications(old, { now: NOW, since }).list, old, 'an old attempt a backup brought back');
});

test('housekeeping: a log too long loses old attempts, then attempts, then ended applications, never one still going', () => {
  const list = [
    app('going', 500, { manual: { stage: 'interview', at: NOW - 400 * DAY }, stage: 'interview' }),
    app('ended', 400, { manual: { stage: 'rejected', at: NOW - 300 * DAY }, stage: 'rejected' }),
    app('attempt', 1),
    app('old', 1, { old: { at: NOW } }),
  ];
  assert.equal(H.trim(list, 4), list);
  assert.deepEqual(ids(H.trim(list, 3)), ['going', 'ended', 'attempt']);
  assert.deepEqual(ids(H.trim(list, 2)), ['going', 'ended']);
  assert.deepEqual(ids(H.trim(list, 1)), ['going']);
});

/* -------------------------------------------------------------- shortlist */

const role = (key, over = {}) => ({
  key,
  url: `https://x.example/${key}`,
  opens: '',
  closes: '',
  sources: [],
  ...over,
});

test('housekeeping: a closed role leaves the shortlist after 30 days, unless starred, noted or applied to', () => {
  const shut = { closes: '2026-12-01', savedAt: NOW - 9 * DAY };
  const list = [
    role('open', { closes: '2026-12-20', savedAt: NOW }),
    role('shut', shut),
    role('star', { ...shut, star: true }),
    role('note', { ...shut, note: 'Ask again in January' }),
    role('applied', shut),
  ];
  const applied = (r) => r.key === 'applied';
  const first = H.shortlist(list, { now: NOW, applied });
  assert.deepEqual(
    first.map((r) => r.closedAt),
    [undefined, NOW, NOW, NOW, NOW],
  );
  assert.equal(H.shortlist(first, { now: NOW, applied }), first);
  assert.equal(H.shortlist(first, { now: NOW + 15 * DAY, applied }).length, 5);
  assert.deepEqual(
    H.shortlist(first, { now: NOW + 30 * DAY, applied }).map((r) => r.key),
    ['open', 'star', 'note', 'applied'],
  );
  // The employer put the deadline back.
  assert.equal(H.shortlist([{ ...first[1], closes: '2026-12-30' }], { now: NOW })[0].closedAt, undefined);
});

test('housekeeping: a role saved before this keeps its place, its clock starting now; with no deadline, half a year', () => {
  const [saved] = H.shortlist([role('a')], { now: NOW });
  assert.deepEqual([saved.savedAt, saved.closedAt], [NOW, undefined]);
  assert.equal(H.shortlist([saved], { now: NOW + 179 * DAY })[0].closedAt, undefined);
  assert.equal(H.shortlist([saved], { now: NOW + 180 * DAY })[0].closedAt, NOW + 180 * DAY);
});

/* ---------------------------------------------------- shelves and caches */

test('housekeeping: a full list’s oldest goes on a shelf, for half a year', () => {
  const list = [{ id: 'c' }, { id: 'b' }, { id: 'a' }];
  assert.equal(H.shelve(list, 3, NOW).list, list);
  const { list: kept, over } = H.shelve(list, 2, NOW);
  assert.deepEqual([ids(kept), over], [['c', 'b'], [{ id: 'a', old: { at: NOW } }]]);
  assert.equal(H.shelf(over, { now: NOW + 179 * DAY }), over);
  assert.deepEqual(H.shelf(over, { now: NOW + 180 * DAY }), []);
  assert.equal(H.shelf(over, { now: NOW + 180 * DAY, since: NOW + DAY }).length, 1);
});

test('housekeeping: emails to sort follow a merged application, and are dropped after two months', () => {
  const list = [
    { messageId: 'm1', at: NOW - DAY, apps: ['c', 'a'] },
    { messageId: 'm2', at: NOW - 61 * DAY },
  ];
  assert.deepEqual(H.unsorted(list, { now: NOW, moved: { c: 'a' } }), [
    { messageId: 'm1', at: NOW - DAY, apps: ['a'] },
  ]);
  assert.equal(H.unsorted(list.slice(0, 1), { now: NOW }).length, 1);
});

test('housekeeping: stale lists and checks go, the queue’s drafts and typed addresses never do', () => {
  const discoverCache = {
    trackr: { at: NOW - 31 * DAY, boards: [1] },
    hn: { at: NOW - DAY, threads: [] },
    careers: { old: { at: NOW - 91 * DAY }, new: { at: NOW } },
    hooks: { old: { at: NOW - 91 * DAY } },
    queue: { at: NOW - 900 * DAY, items: ['a draft'] },
    typed: { x: { at: 1 } },
  };
  const out = H.caches({ discoverCache }, NOW).discoverCache;
  assert.deepEqual(
    [out.trackr, out.hn, Object.keys(out.careers), out.hooks, out.queue, out.typed],
    [null, discoverCache.hn, ['new'], {}, discoverCache.queue, discoverCache.typed],
  );
  assert.equal(H.caches({ discoverCache: out }, NOW).discoverCache, out);
  assert.deepEqual(H.rebuildable(discoverCache), { queue: discoverCache.queue, typed: discoverCache.typed });
});

/* ------------------------------------------------------------ store.tidyUp */

const local = () => globalThis.chrome.storage.local;

test('housekeeping: it runs once a day, starts the clocks of what was there, and writes only what changed', async () => {
  installChrome();
  await local().set({
    history: [app('new', 1), app('old', 200)],
    'shortlist:p1': [{ url: 'https://job-boards.greenhouse.io/acme/jobs/1', name: 'Analyst', company: 'Acme' }],
    'watch:gone': { seen: [1] },
    'watch:w1': { seen: [2] },
    watchlist: [{ id: 'w1', firm: 'Acme' }],
  });
  assert.deepEqual(await store.tidyUp({ now: NOW }), { old: 0, removed: 0, merged: 0, roles: 0 });
  assert.deepEqual(await store.getTidy(), { since: NOW, ranAt: NOW });
  assert.equal(local()._dump()['watch:gone'], undefined, 'what a firm no longer watched left behind');
  assert.ok(local()._dump()['watch:w1']);
  assert.equal(await store.tidyUp({ now: NOW + 3600e3 }), null);
  assert.equal((await store.tidyUp({ now: NOW + 13 * DAY })).old, 0);
  assert.equal((await store.tidyUp({ now: NOW + 14 * DAY })).old, 2);
  assert.equal((await store.getTidy()).since, NOW, 'the first run’s, for good');
  assert.deepEqual(ids((await store.getHistory()).filter((a) => a.old)), ['new', 'old']);
  // From before the update, so either may have been sent: neither goes before the person was asked.
  assert.equal((await store.tidyUp({ now: NOW + 200 * DAY })).removed, 0);
  await store.setTidy({ asked: NOW + 200 * DAY });
  assert.equal((await store.tidyUp({ now: NOW + 259 * DAY })).removed, 0);
  assert.equal((await store.tidyUp({ now: NOW + 260 * DAY })).removed, 2);
  assert.equal((await store.getTidy()).asked, NOW + 200 * DAY, 'kept by every run');
  // One filled since goes after its fourteen days and sixty.
  await local().set({ history: [app('since', 0)] });
  assert.equal((await store.tidyUp({ now: NOW + 14 * DAY, force: true })).old, 1);
  assert.equal((await store.tidyUp({ now: NOW + 73 * DAY })).removed, 0);
  assert.equal((await store.tidyUp({ now: NOW + 74 * DAY })).removed, 1);
  // The computer's clock was wrong and is put back: housekeeping still runs.
  assert.notEqual(await store.tidyUp({ now: NOW }), null);
});

test('housekeeping: "Never" keeps every attempt; duplicates are still merged, and their emails follow', async () => {
  installChrome();
  await store.saveSettings({ ...(await store.getSettings()), tidyAttempts: 0 });
  const url = 'https://jobs.lever.co/acme/0f4a1a5e-7f3e-4d55-9d2e-1f8c6c1f2a11';
  await local().set({
    history: [app('b', 299, { url: `${url}/apply` }), app('a', 300, { url })].map((a) => ({
      ...a,
      host: 'jobs.lever.co',
      company: 'Acme',
    })),
    tracker: { seen: [], unsorted: [{ messageId: 'm', at: NOW, apps: ['b'] }] },
  });
  const done = await store.tidyUp({ now: NOW + 900 * DAY });
  assert.deepEqual([done.merged, done.old], [1, 0]);
  // (The merged one's own copy waits in the old attempts.)
  assert.deepEqual(
    (await store.getHistory()).map((a) => [a.id, a.old && a.old.into]),
    [
      ['b', 'a'],
      ['a', undefined],
    ],
  );
  await store.tidyUp({ now: NOW, force: true });
  assert.deepEqual((await store.getTracker()).unsorted, []);
});

test('housekeeping: a role applied to stays on the shortlist once it has closed', async () => {
  installChrome();
  const url = 'https://job-boards.greenhouse.io/acme/jobs/123456';
  const board = { region: 'UK', industry: 'Tech', season: 2027, type: 'summer-internships' };
  const listed = (at) => ({ name: 'Analyst', company: { name: 'Acme' }, url: at, closingDate: '2026-11-01' });
  const roles = JTF.jobs.trackr([listed(url), listed(url + '7')], board);
  await local().set({
    'shortlist:p1': roles,
    history: [
      app('a', 60, {
        url,
        host: 'job-boards.greenhouse.io',
        profileId: 'p1',
        stage: 'applied',
        manual: { stage: 'applied', at: NOW - 60 * DAY },
      }),
    ],
  });
  await store.tidyUp({ now: NOW });
  assert.equal((await store.getShortlist('p1')).length, 2);
  assert.equal((await store.tidyUp({ now: NOW + 30 * DAY })).roles, 1);
  assert.deepEqual(
    (await store.getShortlist('p1')).map((r) => r.url),
    [url],
  );
});
