'use strict';
// The application log over time, with the store, the tracker's rules, the housekeeping and the tab records together:
// two applications never become one, nothing is lost that can't be put back, and "sent" lands on the one that was sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, installChrome } = require('./helpers');
globalThis.DOMParser = require('linkedom').DOMParser;
const JTF = load();
for (const f of ['tracker', 'again', 'jobpage', 'discover', 'discover-sources', 'jobs', 'applied', 'applied-tabs'])
  require(`../../extension/lib/${f}.js`);
const { store, tracker: T, housekeeping: H } = JTF;

const DAY = 86400000;
const local = () => globalThis.chrome.storage.local;
const log = async (say) => (await store.getHistory()).map(say);

/** A fill as background.js logApplication writes it. */
const fill = (over = {}) => ({
  url: 'https://careers.acme.com/apply',
  host: 'careers.acme.com',
  title: '',
  filled: 20,
  profile: 'My profile',
  profileId: 'default',
  company: '',
  role: '',
  location: '',
  jobUrl: '',
  ats: '',
  jobId: '',
  atsCompany: '',
  ...over,
});
/** An entry of the log, first filled `days` ago. */
const entry = (id, days, over = {}) => ({
  id,
  date: Date.now() - days * DAY,
  updatedAt: Date.now() - days * DAY,
  stage: 'filled',
  ...fill(over),
});
const sent = (a, at = Date.now()) =>
  T.advance(a, { kind: 'sent', at, subject: 'Your application has been submitted.', messageId: `page:${a.id}` });

// HSBC's portal: one address for every form, the job's number only in its posting.
const HSBC = { url: 'https://apply.careers.hsbc.com/', host: 'apply.careers.hsbc.com', title: 'Career Opportunities' };
const posting = (name, n) => `https://apply.careers.hsbc.com/emergingtalent/job/${name}-E14-5HQ/${n}/`;
const banking = (location, n) =>
  fill({
    ...HSBC,
    company: 'HSBC',
    role: 'Global Banking Summer Internship',
    location,
    jobUrl: n ? posting(`${location.replace(/ /g, '-')}-Global-Banking-Summer-Internship`, n) : '',
  });

/**
 * The tab records over a fake browser whose tab 7 shows `at.url`; `put` holds the files put into it. `open(id, url)` loads
 * a page in another tab, opened from those in `openers[id]`.
 */
function tabs() {
  const mem = {};
  const at = { url: '' };
  const put = [];
  const stopped = [];
  const changed = [];
  const loaded = [];
  const closed = [];
  const started = [];
  const others = {};
  const openers = {};
  const area = {
    get: async (k) => structuredClone(k == null ? mem : { [k]: mem[k] }),
    set: async (o) => void Object.assign(mem, structuredClone(o)),
    remove: async (ks) => [].concat(ks).forEach((k) => delete mem[k]),
  };
  const api = {
    tabs: {
      get: async (id) => ({ id, url: at.url, ...others[id] }),
      onUpdated: { addListener: (fn) => loaded.push(fn) },
      onRemoved: { addListener: (fn) => closed.push(fn) },
    },
    storage: { onChanged: { addListener: (fn) => changed.push(fn) } },
  };
  const own = JTF.appliedTabs.create({
    api,
    store,
    area: () => area,
    siteOf: (h) => String(h).split('.').slice(-2).join('.'),
    readOpeners: async (id) => openers[id] || [],
    execute: async (tabId, frames, what) => {
      if (what.files) put.push(...what.files);
      else if (/\.stop\(/.test(String(what.func))) stopped.push(tabId);
      else if (what.args) started.push(what.args[0]);
      return [{ frameId: 0, result: false }];
    },
  });
  const sender = (id = 7) => {
    const { url } = { ...at, ...others[id] };
    return { tab: { id, url }, url, frameId: 0 };
  };
  const words = { how: 'words', quote: 'Your application has been submitted.' };
  return {
    ...own,
    at,
    put,
    mem,
    stopped,
    started,
    sender,
    /** The tab goes, as the browser says it: whatever else of it is under way. */
    close: (id = 7) => closed.forEach((fn) => fn(id)),
    /** Its next page has loaded, said in the same breath as whatever came before. */
    loads: (id = 7) => loaded.forEach((fn) => fn(id, { status: 'complete' }, { id, url: at.url, status: 'complete' })),
    openers,
    /** A page has loaded in a tab; → is it watched now? */
    async open(id, url, { incognito = false } = {}) {
      others[id] = { id, url, incognito, status: 'complete' };
      put.length = 0;
      for (const fn of loaded) fn(id, { status: 'complete' }, others[id]);
      await new Promise((r) => setTimeout(r, 20));
      return put.length > 0;
    },
    /** In a tab: the last button pressed, and what the page then says. */
    press: (id = 7, more = {}) => own.pressed({ url: sender(id).url, before: [], ...more }, sender(id)),
    says: (id = 7, how = words) => own.seen({ url: sender(id).url, ...how }, sender(id)),
    refuse: (id = 7) => own.refused({ url: sender(id).url }, sender(id)),
    /** Fill the tab's page, as logApplication does. */
    async fill(f, trail = []) {
      at.url = f.url;
      const sameTab = await own.current(7, { url: f.url, profileId: 'default', trail });
      const e = await store.addHistory(f, { sameTab, trail });
      await own.note(7, e, { url: f.url, made: e.date === e.updatedAt });
      await new Promise((r) => setTimeout(r, 5));
      return e;
    },
    /** Press the button that sends it; the page says it went. */
    async send() {
      await own.pressed({ url: at.url, before: [] }, sender());
      return own.seen({ url: at.url, how: 'words', quote: 'Your application has been submitted.' }, sender());
    },
    settings: (oldValue, newValue) =>
      Promise.all(changed.map((fn) => fn({ settings: { oldValue, newValue } }, 'local'))),
  };
}

/* ------------------------------------------------- two applications stay two */

test('log: the first tidy after an update keeps two postings of one title at one employer', async () => {
  installChrome();
  await local().set({
    history: [
      entry('hk', 20, banking('Hong Kong', '1373565757')),
      entry('ldn', 45, banking('London', '1373576757')),
      // No number anywhere: the two offices say it.
      entry('ny', 21, fill({ company: 'Jane Street', role: 'Software Engineer Internship', location: 'New York, NY' })),
      entry('js', 60, fill({ company: 'Jane Street', role: 'Software Engineer Internship', location: 'London' })),
    ],
  });
  assert.equal((await store.tidyUp({ force: true })).merged, 0);
  assert.deepEqual(await log((a) => [a.id, a.location, !!a.old]), [
    ['hk', 'Hong Kong', false],
    ['ldn', 'London', false],
    ['ny', 'New York, NY', false],
    ['js', 'London', false],
  ]);
});

test('log: a page’s bare title is no employer: "Application Form | Careers" at two firms is two applications', async () => {
  installChrome();
  const form = (host) => fill({ url: `https://${host}/apply/form`, host, title: 'Application Form | Careers' });
  const history = [entry('initech', 35, form('jobs.initech.com')), entry('acme', 50, form('careers.acme.com'))];
  await local().set({ history });
  await store.tidyUp({ force: true });
  assert.deepEqual(await log((a) => [a.id, a.host, !!a.old]), [
    ['initech', 'jobs.initech.com', false],
    ['acme', 'careers.acme.com', false],
  ]);
  // The very same title, logged by a fill now.
  await store.addHistory(form('www.globex.com'));
  assert.equal((await store.getHistory()).length, 3);
});

test('log: Citadel and Citadel Securities are two employers; Jane Street Capital at Jane Street’s own site is one', async () => {
  const at = (company, host) =>
    fill({
      url: `https://${host}/careers/details/software-engineer-intern-europe/`,
      host,
      company,
      role: 'Software Engineer – Intern (Europe)',
      location: 'London',
    });
  installChrome();
  const one = await store.addHistory(at('Citadel', 'www.citadel.com'));
  const two = await store.addHistory(at('Citadel Securities', 'www.citadelsecurities.com'));
  assert.notEqual(one.id, two.id);
  assert.deepEqual(await log((a) => a.company), ['Citadel Securities', 'Citadel']);
  const third = await store.addHistory({
    ...at('Citadel LLC', 'www.citadel.com'),
    url: 'https://www.citadel.com/apply',
  });
  assert.equal(third.id, one.id, '"LLC" is no part of a name');
  // Another way of writing one firm, said by its own site or its board.
  const role = { role: 'Trader Intern', location: 'London' };
  const js = await store.addHistory(fill({ url: 'https://www.janestreet.com/apply', company: 'Jane Street', ...role }));
  const cap = { url: 'https://www.janestreet.com/join/apply', company: 'Jane Street Capital', ...role };
  assert.equal((await store.addHistory(fill(cap))).id, js.id);

  installChrome();
  await local().set({
    history: [
      entry('cs', 90, at('Citadel Securities', 'www.citadelsecurities.com')),
      entry('c', 91, at('Citadel', 'www.citadel.com')),
    ],
  });
  assert.equal((await store.tidyUp({ force: true })).merged, 0);
  assert.deepEqual(await log((a) => [a.id, !!a.old]), [
    ['cs', false],
    ['c', false],
  ]);
});

test('log: a second job at a portal with one address for all, within the hour, is its own, watched and sent', async () => {
  installChrome();
  const tab = tabs();
  const markets = {
    ...banking('London'),
    role: 'Markets Sales and Trading Off-Cycle Internship',
    jobUrl: posting('London-Markets-Sales-and-Trading-Off-Cycle-Internship', '1373576757'),
  };
  const relationship = {
    ...banking('London'),
    role: 'Relationship Management Private Bank Graduate',
    jobUrl: posting('London-Relationship-Management-Private-Bank-Graduate', '1373565757'),
  };
  await tab.fill(markets);
  assert.equal((await tab.send()).ok, true);
  tab.put.length = 0;
  await tab.fill(relationship);
  assert.ok(tab.put.length, 'watched for its confirmation');
  assert.equal((await tab.send()).ok, true);
  assert.deepEqual(await log((a) => [a.role, a.stage, a.events.length]), [
    [relationship.role, 'applied', 1],
    [markets.role, 'applied', 1],
  ]);
  // Two postings of one title there are two as well; a step of either, at the same address, is not a third.
  installChrome();
  const hk = await store.addHistory(banking('Hong Kong', '1373565757'));
  assert.notEqual((await store.addHistory(banking('London', '1373576757'))).id, hk.id);
  await store.addHistory(fill({ ...HSBC, role: 'My Information' }));
  assert.equal((await store.getHistory()).length, 2);
  // Once sent, a fill that names a job is that job's; one that names none is still the page of the last.
  installChrome();
  const portal = fill({ ...HSBC, company: 'HSBC' });
  const first = await store.addHistory(portal);
  await store.updateHistory((list) => list.map((a) => sent(a)));
  assert.equal((await store.addHistory(portal)).id, first.id);
  assert.notEqual((await store.addHistory({ ...portal, role: 'Markets Summer Analyst' })).id, first.id);
});

test('log: where the page names no job, the postings its tab was on in between tell two apart, sent or not', async () => {
  for (const goes of [true, false]) {
    installChrome();
    const tab = tabs();
    const form = fill({ ...HSBC, company: 'HSBC' });
    const visit = (n) => ({ url: posting('London-Graduate', n), title: 'Graduate', at: Date.now() });
    const first = await tab.fill(form, [visit('1373576757')]);
    if (goes) assert.equal((await tab.send()).ok, true);
    await new Promise((r) => setTimeout(r, 5));
    const trail = [visit('1373565757')];
    await new Promise((r) => setTimeout(r, 5));
    const second = await tab.fill(form, trail);
    assert.notEqual(second.id, first.id, goes ? 'the first was sent' : 'the first was left');
    assert.equal((await tab.fill(form, trail)).id, second.id, 'its next step');
    assert.equal((await tab.send()).id, second.id);
    // The tidy keeps what was kept apart then.
    await store.tidyUp({ force: true });
    assert.equal((await store.getHistory()).filter((a) => !a.old).length, 2);
  }
});

test('log: a second go at a job that was sent is an entry of its own, and the first stays as it was', async () => {
  const job = fill({
    url: 'https://acme.wd3.myworkdayjobs.com/en-GB/Careers/job/London/Summer-Analyst_R205154/apply/applyManually',
    host: 'acme.wd3.myworkdayjobs.com',
    company: 'Acme',
    role: 'Summer Analyst',
    ats: 'workday',
    jobId: 'R205154',
  });
  for (const days of [5, 20, 40]) {
    installChrome();
    const at = Date.now() - days * 864e5;
    const { id } = await store.addHistory(job);
    await store.updateHistory((list) => list.map((a) => ({ ...sent(a, at), date: at, updatedAt: at })));
    const [first] = await store.getHistory();
    const second = await store.addHistory(job);
    assert.notEqual(second.id, id, `${days} days later`);
    assert.equal(second.again, id);
    assert.equal((await store.addHistory(job)).id, second.id, 'its next step');
    await store.tidyUp({ force: true });
    assert.deepEqual(
      (await store.getHistory()).find((a) => a.id === id),
      first,
      'untouched, after the daily tidy too',
    );
    assert.equal((await store.getHistory()).length, 2);
  }
});

test('log: the pages after its last step are no second go, however long its last page was worked on', async () => {
  // Filled at ten, its essays written by hand till noon, sent: then “Voluntary Disclosures”.
  const at = (sentAgo) => sent(entry('one', 4 / 24, workday()), Date.now() - sentAgo * 60e3);
  const step = workday({ role: 'Voluntary Disclosures', filled: 4 });
  installChrome();
  await local().set({ history: [at(5)] });
  assert.equal((await store.addHistory(step)).id, 'one');
  const [first, more] = await store.getHistory();
  assert.deepEqual([more, first.stage, Math.round((Date.now() - T.sentAt(first)) / 60e3)], [undefined, 'applied', 5]);
  await local().set({ history: [at(90)] });
  assert.equal((await store.addHistory(step)).again, 'one', 'an hour and a half later it is');
});

test('log: a second go whose page names no job has the first’s name for it, and its own emails', async () => {
  installChrome();
  const at = Date.now() - 20 * DAY;
  await local().set({ history: [sent(entry('one', 20, workday()), at)] });
  const step = workday({ role: 'My Information', company: '', location: '' });
  const second = await store.addHistory(step, { anew: 'one' });
  assert.deepEqual([second.again, second.company, second.role], ['one', 'Acme', 'Summer Analyst']);
  await store.updateHistory((list) => list.map((a) => (a.id === second.id ? sent(a) : a)));
  const mail = { from: [{ name: 'Acme', email: 'jobs@acme.com' }], subject: 'Your application', at: Date.now() };
  const text = 'Unfortunately, we will not be taking your application for the Summer Analyst role further.';
  assert.equal(T.match({ ...mail, text }, await store.getHistory()).id, second.id);
});

test('log: a third go stays apart from the first, and a second from the one its first was made one with', async () => {
  const at = (id, days, over) => sent(entry(id, days, workday(over)), Date.now() - days * DAY);
  const three = [at('one', 60), at('two', 30, { again: 'one' }), at('three', 5, { again: 'two' })];
  assert.deepEqual(T.mergeDuplicates(three).list, three);
  assert.equal(T.goesBefore(three, three[2]).pop().id, 'one', 'the tracker: “Again: first applied …”');
  assert.deepEqual(T.mergeDuplicates([three[2], three[0]]).moved, {}, 'the second deleted since');
  // Filled from its posting, then at a step whose address named no job: one application, once that is known.
  const first = [entry('try', 61, workday()), at('one', 60), at('two', 30, { again: 'one' })];
  const { list, moved } = T.mergeDuplicates(first);
  assert.deepEqual(
    [list.map((a) => [a.id, a.again]), moved],
    [
      [
        ['two', 'try'],
        ['try', undefined],
      ],
      { one: 'try' },
    ],
  );
});

/* --------------------------------------------------------- nothing is lost */

const LEVER = 'https://jobs.lever.co/acme/0f4a1a5e-7f3e-4d55-9d2e-1f8c6c1f2a11';
const lever = (url, over) =>
  fill({ url, host: 'jobs.lever.co', company: 'Acme', role: 'Analyst', ats: 'lever', atsCompany: 'acme', ...over });

test('log: an entry merged into another waits in the old attempts, comes back as it was, and stays apart', async () => {
  installChrome();
  const later = entry('b', 3, lever(`${LEVER}/apply`, { notes: 'Ask Grace', location: 'Leeds' }));
  await local().set({ history: [later, entry('a', 30, lever(LEVER))] });
  const now = Date.now();
  assert.equal((await store.tidyUp({ now, force: true })).merged, 1);
  const [copy, kept] = await store.getHistory();
  assert.deepEqual([copy.id, copy.old, copy.notes, copy.location], ['b', { at: now, into: 'a' }, 'Ask Grace', 'Leeds']);
  assert.deepEqual([kept.id, kept.old, kept.notes, kept.location], ['a', undefined, 'Ask Grace', 'Leeds']);
  // Neither the next day's tidy, a new fill nor an email takes the copy for an application; with a note on it, no
  // clock runs either.
  assert.equal(H.goneFrom(copy, { since: now - 99 * DAY }), null);
  assert.equal(H.goneFrom({ ...copy, notes: '' }, { since: now - 99 * DAY }), now + H.OLD_DAYS * DAY);
  await store.tidyUp({ now: now + DAY, force: true });
  assert.deepEqual(await log((a) => [a.id, !!a.old]), [
    ['b', true],
    ['a', false],
  ]);
  assert.equal((await store.addHistory(lever(`${LEVER}/apply`))).id, 'a');
  assert.equal((await store.addHistory(lever(`${LEVER}/apply`), { sameTab: 'b' })).id, 'a', 'the tab it was filled in');
  const mail = { at: now, from: [{ name: 'Acme', email: 'x@acme.com' }], subject: 'Your application', text: 'Hi' };
  assert.equal(T.match(mail, await store.getHistory()).id, 'a');
  // Restored, it is an application of its own for good.
  await store.updateHistory((list) => list.map((a) => (a.id === 'b' ? T.restore(a, now) : a)));
  assert.equal((await store.tidyUp({ now: now + 2 * DAY, force: true })).merged, 0);
  const back = (await store.getHistory()).find((a) => a.id === 'b');
  assert.deepEqual([back.old, back.date, back.url, back.notes], [undefined, later.date, later.url, 'Ask Grace']);
});

test('log: entries tied by name alone are never made one: the attempt filled again goes to the old attempts', async () => {
  installChrome();
  const acme = fill({ company: 'Acme', role: 'Data Engineer' });
  const history = [
    entry('again', 4, { ...acme, url: 'https://careers.acme.com/start' }),
    entry('try', 40, { ...acme, filled: 7 }),
    // Sent, or told apart by the person: both stay.
    entry('pm2', 5, { ...acme, role: 'Product Manager' }),
    sent(entry('pm1', 9, { ...acme, role: 'Product Manager' }), Date.now() - 9 * DAY),
    entry('qa2', 5, { ...acme, role: 'QA Engineer' }),
    entry('qa1', 9, { ...acme, role: 'QA Engineer', kept: 1 }),
  ];
  await local().set({ history });
  assert.deepEqual(await store.tidyUp({ force: true }), { old: 1, removed: 0, merged: 0, roles: 0 });
  const by = Object.fromEntries((await store.getHistory()).map((a) => [a.id, a]));
  assert.equal(Object.keys(by).length, 6);
  assert.deepEqual(
    Object.values(by)
      .filter((a) => a.old)
      .map((a) => [a.id, a.old.again, a.filled]),
    [['try', 'again', 7]],
  );
  assert.deepEqual(by.again, history[0], 'untouched');
});

test('log: both sent and no number to tie them, two entries are two applications', () => {
  const [a, b] = [9, 5].map((d) => sent(entry(`s${d}`, d, { company: 'Acme', role: 'Analyst' }), Date.now() - d * DAY));
  assert.deepEqual(T.mergeDuplicates([b, a]).moved, {});
});

test('log: nothing from before an update is deleted until the person was asked, then after its full time', () => {
  const now = Date.now();
  const since = now;
  const forty = Array.from({ length: 40 }, (_, i) =>
    entry(`a${i}`, 100 + i, {
      company: `Firm ${i}`,
      role: 'Analyst',
      url: `https://f${i}.com/apply`,
      host: `f${i}.com`,
    }),
  );
  const run = (list, day, tidy) => H.applications(list, { now: now + day * DAY, since, days: 14, ...tidy });
  const put = run(forty, 14);
  assert.deepEqual([put.old, put.list.length], [40, 40], 'put away as ever');
  const kept = run(put.list, 300);
  assert.deepEqual([kept.removed, kept.list.length], [0, 40]);
  assert.equal(H.goneFrom(put.list[0], { since, days: 14 }), null);
  // Asked on day 100: another 60 days from then.
  const asked = now + 100 * DAY;
  assert.equal(run(put.list, 159, { asked }).removed, 0);
  assert.equal(run(put.list, 160, { asked }).removed, 40);
  // Those to be asked about: put away or not, until it is answered.
  assert.equal(H.earlier(forty, { since }).length, 40);
  assert.equal(H.earlier(put.list, { since, asked }).length, 40);
  assert.equal(H.earlier(put.list, { since, asked, answered: asked }).length, 0);
  assert.equal(H.earlier([sent(forty[0]), entry('new', -1)], { since }).length, 0);
});

test('log: a restored backup has the inbox read again for what the log lost', async () => {
  installChrome();
  await local().set({ history: [entry('a', 20, { company: 'Acme', role: 'Analyst' })] });
  const backup = await store.exportData();
  await store.updateHistory((list) =>
    list.map((a) => T.advance(a, { kind: 'interview', at: Date.now(), messageId: 'm-int', subject: 'Interview' })),
  );
  const unsorted = [{ messageId: 'm-x', at: Date.now(), apps: [] }];
  const state = { checkedAt: Date.now(), seen: ['m-int'], windows: [{ after: 1, before: 2 }], unsorted };
  await store.setTracker({ ...state, lastRun: { at: Date.now() } });
  await store.setTidy({ asked: 5, answered: 6 });
  await store.importData(backup);
  const t = await store.getTracker();
  assert.deepEqual([t.checkedAt, t.seen, t.windows, t.lastRun, t.unsorted], [0, [], [], null, unsorted]);
  const tidy = await store.getTidy();
  assert.deepEqual(
    [tidy.asked, tidy.answered, tidy.ranAt],
    [undefined, undefined, 0],
    'what it brought back is asked about',
  );
  // A backup without the log leaves the inbox as it was read.
  await store.setTracker(state);
  const { history, ...rest } = backup;
  assert.ok(history);
  await store.importData(rest);
  assert.deepEqual((await store.getTracker()).seen, ['m-int']);
});

test('log: Undo takes back its own change, and nothing that has happened since', () => {
  const a = entry('a', 3, { company: 'Acme', role: 'Analyst', manual: { stage: 'filled', at: 1 } });
  const old = entry('o', 30, { company: 'Globex', old: { at: Date.now() - 9 * DAY } });
  const you = { kind: 'sent', at: a.date, from: 'you', messageId: 'you:a' };
  const now = [T.advance({ ...a, manual: null }, you), T.restore(old)];
  // At once, everything is as it was.
  const plain = (list) => list.map((x) => ({ ...x, stage: x.stage }));
  // (chrome.storage gives an object's keys back sorted.)
  const stored = (list) => JSON.parse(JSON.stringify(list, (k, v) => (v && v.kind ? { messageId: '', ...v } : v)));
  const undone = T.takeBack(stored(now), { was: [a, old], now });
  assert.deepEqual([undone[0].manual, undone[0].events, undone[0].stage], [a.manual, undefined, 'filled']);
  assert.deepEqual([undone[1].old, undone[1].kept], [old.old, undefined]);
  // A note typed and an email read since stay, and what had news is no old attempt.
  const mail = { kind: 'test', at: Date.now(), messageId: 'm1', subject: 'Your assessment' };
  const later = [
    { ...T.advance(now[0], mail), notes: 'Ask Grace' },
    { ...now[1], notes: 'Rang them' },
  ];
  const kept = T.takeBack(later, { was: [a, old], now });
  assert.deepEqual([kept[0].notes, kept[0].events.map((e) => e.messageId)], ['Ask Grace', ['m1']]);
  assert.deepEqual([kept[1].notes, kept[1].old], ['Rang them', undefined]);
  // Removed: it comes back, once; changed and removed since, it doesn't.
  assert.deepEqual(plain(T.takeBack([], { was: [a], now: [] })), plain([a]));
  assert.deepEqual(T.takeBack([a], { was: [a], now: [] }), [a]);
  assert.deepEqual(T.takeBack([], { was: [a], now: [now[0]] }), []);
  // A copy put back where it was, though the entry it is of was sent.
  const copy = { ...T.advance(entry('c', 9), you), old: { at: 5, into: 'a' } };
  const out = T.restore(copy, 1);
  assert.deepEqual(T.takeBack([out], { was: [copy], now: [out] })[0].old, { at: 5, into: 'a' });
});

/* ------------------------------------------------ which one an email is about */

test('log: an email that names the role of an old attempt is that one’s, and never another’s', () => {
  const acme = { company: 'Acme', url: 'https://acme.com/a', host: 'acme.com' };
  const swe = entry('swe', 40, { ...acme, role: 'Software Engineer Intern', old: { at: Date.now() - 20 * DAY } });
  const data = entry('data', 3, { ...acme, role: 'Data Analyst Intern (London)' });
  const mail = (role, text = '') => ({
    at: Date.now(),
    from: [{ name: 'Acme Recruiting', email: 'no-reply@us.greenhouse-mail.io' }],
    subject: role ? `Your application for ${role} at Acme` : 'Your application to Acme',
    text: `Dear Ada, thank you for ${role ? `applying for the ${role} role` : 'your interest'} at Acme. ${text}Unfortunately, we will not be moving forward with your application.`,
  });
  const match = (m, apps = [swe, data]) => T.match(m, apps);
  assert.equal(match(mail('Software Engineer Intern')).id, 'swe');
  assert.equal(match(mail('Data Analyst Intern')).id, 'data', 'written shorter than its page did');
  assert.equal(match(mail('')).id, 'data', 'no role named: the one still going');
  // Neither's: the person's to sort.
  assert.deepEqual(match(mail('Quantitative Trader')).ambiguous, ['swe', 'data']);
  // The same role twice: the one still going.
  const again = entry('again', 2, { ...acme, role: 'Software Engineer Intern' });
  assert.equal(match(mail('Software Engineer Intern'), [again, swe, data]).id, 'again');
  assert.deepEqual(match(mail(''), [again, swe, data]).ambiguous, ['again', 'swe', 'data']);
});

/* ------------------------------------------------------- the tab's own record */

test('log: an application merged or cleared while its form is open: sent is never said of nothing', async () => {
  installChrome();
  const tab = tabs();
  await local().set({ history: [entry('first', 10, lever(LEVER))] });
  // The form's first step says nothing of the job; its second does.
  await tab.fill(fill({ url: 'https://apply.acme.com/start', company: 'Acme', role: 'My Information' }));
  const step = fill({ url: 'https://apply.acme.com/step/2', company: 'Acme', role: 'Analyst', jobUrl: LEVER });
  const e = await tab.fill(step);
  assert.notEqual(e.id, 'first');
  assert.equal((await store.tidyUp({ force: true })).merged, 1);
  assert.deepEqual(await tab.send(), { ok: true, id: 'first' });
  assert.equal((await store.getHistory()).find((a) => a.id === 'first').stage, 'applied');

  await tab.fill(fill({ url: 'https://jobs.initech.com/apply', company: 'Initech', role: 'Trader' }));
  await store.clearHistory();
  assert.equal((await tab.send()).ok, false);
});

test('log: Undo puts away only the application whose own page it was pressed on, and never one submitted', async () => {
  installChrome();
  const tab = tabs();
  const acme = fill({ url: 'https://jobs.acme.com/jobs/66666/apply', company: 'Acme', role: 'Analyst' });
  await tab.fill(acme);
  const undo = (url) => {
    tab.at.url = url;
    return tab.undone(tab.sender());
  };
  const away = () => log((a) => !!a.old);
  assert.equal(await undo('https://www.brochure.example/request'), false);
  assert.equal(await undo('https://jobs.acme.com/contact'), false, 'another form on the same site');
  assert.deepEqual(await away(), [false]);
  assert.equal(await undo(`${acme.url}#main`), true);
  assert.deepEqual(await away(), [true]);

  await tab.fill(fill({ url: 'https://jobs.acme.com/jobs/77777/apply', company: 'Acme', role: 'Trader' }));
  await tab.pressed({ url: tab.at.url, before: [] }, tab.sender());
  assert.equal(await undo(tab.at.url), false, 'the person pressed what sends it');
});

test('log: switched off, no page is read for what was sent and nothing is written', async () => {
  installChrome();
  const tab = tabs();
  await tab.fill(fill({ url: 'https://jobs.acme.com/jobs/66666/apply', company: 'Acme', role: 'Analyst' }));
  assert.ok(tab.put.length);
  tab.put.length = 0;
  const before = await store.getSettings();
  const after = await store.saveSettings({ logApplications: false });
  // Even before the change is heard of.
  await tab.watch(7);
  assert.deepEqual(tab.put, []);
  assert.equal((await tab.send()).ok, false);
  assert.deepEqual(await log((a) => a.stage), ['filled']);
  // Then the pages open now are let go of, and the tab's record with them.
  assert.ok(tab.mem['sent:7']);
  await tab.settings(before, after);
  assert.deepEqual([tab.stopped, tab.mem['sent:7']], [[7], undefined]);
  await store.saveSettings({ logApplications: true });
});

/* ------------------------------------------------- pressed, and nothing seen */

const WD = 'https://acme.wd3.myworkdayjobs.com/en-GB/Careers/job/London';
const workday = (over = {}) =>
  fill({
    url: `${WD}/Summer-Analyst_R205154/apply/applyManually`,
    host: 'acme.wd3.myworkdayjobs.com',
    company: 'Acme',
    role: 'Summer Analyst',
    ats: 'workday',
    jobId: 'R205154',
    atsCompany: 'acme',
    ...over,
  });
const only = async () => (await store.getHistory())[0];

test('log: the press that sends an application is on its entry, and the stage waits for the page’s word', async () => {
  installChrome();
  const tab = tabs();
  await tab.fill(workday());
  const before = await only();
  await tab.press();
  const { pressed, ...rest } = await only();
  assert.ok(Math.abs(pressed.at - Date.now()) < 5000);
  assert.equal(pressed.host, 'acme.wd3.myworkdayjobs.com');
  assert.deepEqual(rest, before, 'nothing else of it moves');
  assert.equal(T.standing(await only()), 'pressed');
  // The page's word takes its place.
  assert.equal((await tab.says()).ok, true);
  const sentOne = await only();
  assert.deepEqual([sentOne.stage, sentOne.pressed, T.standing(sentOne)], ['applied', undefined, 'sent']);
  await tab.press();
  assert.equal((await only()).pressed, undefined, 'one that went has nothing to ask');
});

test('log: a press the page turned down, one its browser did, or a form filled again leaves no mark', async () => {
  installChrome();
  const tab = tabs();
  await tab.fill(workday());
  await tab.press(7, { held: true });
  assert.equal((await only()).pressed, undefined, 'a required box was empty: the browser never sent it');
  await tab.press();
  assert.equal((await tab.refuse()).ok, true);
  assert.equal((await only()).pressed, undefined);
  // Its words may still come: a check that took a while, not a refusal.
  assert.equal((await tab.says()).ok, true);
  assert.equal((await only()).stage, 'applied');

  installChrome();
  const again = tabs();
  await again.fill(workday());
  await again.press();
  await again.fill(workday());
  assert.equal((await only()).pressed, undefined);
  // (Pressed on another day, then turned down today: what the first press said still stands.)
  const day = Date.now() - 9 * DAY;
  await store.updateHistory((list) => list.map((a) => ({ ...a, pressed: { at: day, host: 'x' } })));
  await again.press();
  assert.ok((await only()).pressed.at > day);
  await again.refuse();
  assert.equal((await only()).pressed.at, day);
});

test('log: a press heard in the same breath as the next page, or as its tab closing, is not lost', async () => {
  const later = () => new Promise((r) => setTimeout(r, 20));
  // (The worker was asleep while the form was read: all that happened meanwhile reaches it at once.)
  installChrome();
  const tab = tabs();
  await tab.fill(workday());
  tab.started.length = 0;
  const pressed = tab.press();
  tab.loads();
  await pressed;
  await later();
  assert.ok(tab.started[0].pressedAt, 'the page after it is watched as one that may say it went');

  installChrome();
  const shut = tabs();
  await shut.fill(workday());
  const last = shut.press();
  shut.close();
  assert.deepEqual(await last, { ok: true });
  await later();
  assert.ok((await only()).pressed, 'asked about, as nobody saw it go');
  assert.equal(shut.mem['sent:7'], undefined);
});

test('log: a press made while a fill was still being logged is of now, and stays', async () => {
  installChrome();
  const tab = tabs();
  await tab.fill(workday());
  const began = Date.now() - 50;
  await tab.press();
  await store.addHistory(workday(), { sameTab: (await only()).id, began });
  assert.ok((await only()).pressed);
  await store.addHistory(workday(), { sameTab: (await only()).id, began: Date.now() + 50 });
  assert.equal((await only()).pressed, undefined, 'one before the fill is not');
});

test('log: a press on another job’s page, or on another site in the tab, marks nothing', async () => {
  installChrome();
  const tab = tabs();
  await tab.fill(workday());
  for (const url of [`${WD}/Trader_R999999/apply`, 'https://www.brochure.example/request']) {
    tab.at.url = url;
    await tab.press();
    assert.equal((await only()).pressed, undefined, url);
  }
});

test('log: a pressed entry says so, is asked about, and is dated by the press once anyone says it went', async () => {
  const at = Date.now() - 20 * DAY;
  const a = entry('a', 21, workday({ pressed: { at, host: 'acme.wd3.myworkdayjobs.com' } }));
  assert.equal(T.stageWords(T.settle({ ...a })), 'Not confirmed');
  assert.equal(T.next(a).need, 'pressed');
  assert.equal(T.next(a, { closes: T.dayKey(Date.now() + 2 * DAY) }).group, 0, 'its form closes in two days');
  assert.equal(T.next(a, { closes: T.dayKey(at) }).need, 'pressed', 'nor is it late');
  // An employer's email weeks later: it was sent on the day it was pressed.
  const mail = T.advance(a, { kind: 'rejected', at: Date.now(), messageId: 'm1' });
  assert.deepEqual([T.standing(mail), T.sentAt(mail)], ['rejected', at]);
  // "Filled", chosen by hand, is a no.
  assert.equal(T.setStage(a, 'filled').pressed, undefined);
  assert.equal(T.next({ ...a, pressed: undefined }).need, 'send');
});

/* --------------------------------------- filled today, sent tomorrow elsewhere */

test('log: finished the next day in another tab, it is known by the job’s number, watched and marked', async () => {
  installChrome();
  const tab = tabs();
  const { id } = await tab.fill(workday());
  assert.equal(await tab.open(9, `${WD}/Summer-Analyst_R205154/apply/applyManually?start=4`), true);
  assert.deepEqual(await tab.held(9), [], 'filled elsewhere: lib/before.js asks about it here');
  await tab.press(9);
  assert.deepEqual(
    (await tab.held(9)).map((a) => a.id),
    [id],
    'what comes after its button is a part of it',
  );
  assert.ok((await only()).pressed);
  assert.deepEqual(await tab.says(9), { ok: true, id });
  assert.equal((await only()).stage, 'applied');
  // It was never this tab's own: a fill there is asked about as in any other.
  assert.equal(await tab.current(9, { url: `${WD}/Summer-Analyst_R205154/apply`, profileId: 'default' }), '');
  // Sent, it has nothing left to watch for.
  assert.equal(await tab.open(10, `${WD}/Summer-Analyst_R205154`), false);
});

test('log: a board’s form in the employer’s page is that job’s by its number, and another board’s is not', async () => {
  installChrome();
  const tab = tabs();
  const url = 'https://careers.acme.example/roles?gh_jid=7012001';
  await local().set({ history: [entry('a', 1, fill({ url, ats: 'greenhouse', jobId: '7012001', company: 'Acme' }))] });
  assert.equal(await tab.open(9, url), true);
  const frame = (token) => `https://job-boards.greenhouse.io/embed/job_app?for=acme&token=${token}`;
  const inFrame = (at) => ({ tab: { id: 9, url }, url: at, frameId: 3 });
  await tab.pressed({ before: [] }, inFrame(frame('7099999')));
  assert.equal((await only()).pressed, undefined);
  await tab.pressed({ before: [] }, inFrame(frame('7012001')));
  assert.equal((await only()).pressed.host, 'job-boards.greenhouse.io');
  // A sign-in's frame, or an advert's, has no say in it.
  assert.equal((await tab.refused({}, inFrame('https://accounts.example/login'))).ok, false);
  const done = frame('7012001').replace('job_app?', 'job_app/confirmation?');
  assert.equal((await tab.seen({ how: 'address', quote: 'Thank you for applying.' }, inFrame(done))).ok, true);
  assert.equal((await only()).stage, 'applied');
});

test('log: an old attempt opened again and sent is an application after all', async () => {
  installChrome();
  const tab = tabs();
  await local().set({ history: [{ ...entry('a', 30, workday()), old: { at: Date.now() - DAY } }] });
  assert.equal(await tab.open(9, workday().url), true);
  await tab.press(9);
  const a = await only();
  assert.deepEqual([a.old, !!a.pressed], [undefined, true]);
});

test('log: another tab is never watched by a name, another number, another employer’s, in private or with the log off', async () => {
  installChrome();
  const tab = tabs();
  const { url } = workday();
  await local().set({
    history: [
      entry('a', 1, workday()),
      entry('b', 1, fill({ url: 'https://careers.initech.com/jobs/trader', company: 'Initech', role: 'Trader' })),
    ],
  });
  assert.equal(await tab.open(9, 'https://careers.initech.com/jobs/trader'), false, 'a name');
  assert.equal(await tab.open(9, url.replace('R205154', 'R205999')), false, 'another number');
  assert.equal(await tab.open(9, url.replace('acme.', 'initech.')), false, 'another employer’s R205154');
  assert.equal(await tab.open(9, url, { incognito: true }), false, 'a private window');
  await store.saveSettings({ logApplications: false });
  assert.equal(await tab.open(9, url), false, 'the log is off');
  await store.saveSettings({ logApplications: true });
  // Another profile's, or two it could be: it can't be told whose this is.
  const both = (over) => local().set({ history: [entry('a', 1, workday()), entry('c', 3, workday(over))] });
  await both({ filled: 8 });
  assert.equal(await tab.open(9, url), false, 'two unsent');
  await local().set({ history: [entry('a', 1, workday({ profileId: 'other' }))] });
  assert.equal(await tab.open(9, url), false, 'another profile’s');
  await local().set({ history: [entry('a', 1, workday())] });
  assert.equal(await tab.open(9, url), true);
  assert.deepEqual(Object.keys(tab.mem), ['sent:9']);
});

test('log: the first one’s confirmation, opened again, says nothing of a second go', async () => {
  installChrome();
  const tab = tabs();
  const job = 'https://job-boards.greenhouse.io/acme/jobs/7012001';
  const gh = fill({ url: job, host: 'job-boards.greenhouse.io', ats: 'greenhouse', jobId: '7012001', company: 'Acme' });
  const address = { how: 'address', quote: 'Thank you for applying.' };
  await local().set({ history: [entry('two', 1, { ...gh, again: 'one' }), sent(entry('one', 20, gh))] });
  assert.equal(await tab.open(9, `${job}/confirmation`), false);
  assert.equal((await tab.says(9, address)).ok, false);
  assert.equal(await tab.open(9, job), true, 'its form is watched all the same');
  // The only one there is: its confirmation in a tab of its own is its.
  await local().set({ history: [entry('one', 1, gh)] });
  assert.equal(await tab.open(11, `${job}/confirmation`), true);
  assert.deepEqual(await tab.says(11, address), { ok: true, id: 'one' });
});

test('log: a tab that held another application first marks the one whose number its page has', async () => {
  installChrome();
  const tab = tabs();
  // A portal's one address for every form, then the numbered form of another job in the same tab.
  const portal = await tab.fill(
    fill({ url: 'https://acme.wd3.myworkdayjobs.com/start', company: 'Acme', role: 'Trader' }),
  );
  await local().set({ history: [...(await store.getHistory()), entry('a', 2, workday())] });
  await tab.open(7, workday().url);
  await tab.press();
  const by = async () => Object.fromEntries((await store.getHistory()).map((a) => [a.id, !!a.pressed]));
  assert.deepEqual(await by(), { a: true, [portal.id]: false });
  await tab.open(7, 'https://acme.wd3.myworkdayjobs.com/done');
  assert.deepEqual(await tab.says(), { ok: true, id: 'a' }, 'and what follows the press is about that one');
  // The tab still carries on with what was filled in it.
  const where = { url: 'https://acme.wd3.myworkdayjobs.com/start', profileId: 'default' };
  assert.equal(await tab.current(7, where), portal.id);
});

/* ------------------------------------------ where the page's word comes instead */

test('log: the confirmation in a tab the press opened counts, and not in one opened before or beside it', async () => {
  installChrome();
  const tab = tabs();
  const { id } = await tab.fill(fill({ url: 'https://careers.acme.com/apply', company: 'Acme', role: 'Trader' }));
  const done = 'https://careers.acme.com/thank-you';
  tab.openers[8] = [7];
  assert.equal(await tab.open(8, done), false, 'nothing was pressed');
  await tab.press();
  assert.equal(await tab.open(9, done), false, 'nor was this one opened from it');
  assert.equal((await tab.says(9)).ok, false);
  assert.equal(await tab.open(8, 'https://www.brochure.example/'), false, 'another site');
  assert.equal(await tab.open(8, done), true);
  assert.deepEqual(await tab.says(8), { ok: true, id });
});

test('log: after the press, the employer’s own site may say it; no other site is read', async () => {
  installChrome();
  const tab = tabs();
  await tab.fill(fill({ url: 'https://forms.portal.example/a', company: 'Northmoor Capital', role: 'Trader' }));
  const thanks = 'https://www.northmoorcapital.com/careers/thank-you';
  assert.equal(await tab.open(7, thanks), false, 'nothing was pressed');
  await tab.open(7, 'https://forms.portal.example/a');
  await tab.press();
  assert.equal(await tab.open(7, 'https://news.example/'), false);
  assert.equal(await tab.open(7, thanks), true);
  assert.equal((await tab.says()).ok, true);
  assert.equal((await only()).stage, 'applied');
});

test('log: what was said of one job in a tab is never written on another’s entry', async () => {
  installChrome();
  // One address for every scheme of theirs, so the tab can't tell them apart: what they are called does.
  const at = (role) => fill({ url: 'https://apply.acme.com/', host: 'apply.acme.com', company: 'Acme', role });
  const winter = await store.addHistory(at('Winter Vacation Scheme'));
  const second = await store.addHistory(at('Training Contract'), { anew: winter.id });
  assert.equal(second.again, undefined, 'no second go at the first');
  const third = await store.addHistory(at('Graduate Data Analyst'), { carry: winter.id });
  assert.notEqual(third.id, winter.id, 'nor more of it');
  assert.deepEqual(await log((a) => a.role), ['Graduate Data Analyst', 'Training Contract', 'Winter Vacation Scheme']);
});

test('log: “Carry on” goes on with the one it was said of, put away or not, never with one that was sent', async () => {
  const one = sent(entry('one', 40, workday()), Date.now() - 40 * DAY);
  const two = entry('two', 20, workday({ again: 'one' }));
  const old = { ...two, old: { at: Date.now() - 6 * DAY } };
  for (const history of [
    [old, one],
    [two, one],
  ]) {
    await local().set({ history });
    assert.equal((await store.addHistory(workday(), { carry: 'two', anew: 'one' })).id, 'two');
    assert.deepEqual(await log((a) => [a.id, !!a.old]), [['two', false], ['one', false]]); // prettier-ignore
  }
  // (Said of it this morning, and it went since: “Fill it anyway” is what was said last.)
  await local().set({ history: [sent(two), one] });
  assert.equal((await store.addHistory(workday(), { carry: 'two', anew: 'two' })).again, 'two');
});

test('log: “Carry on”, sent, and the pages after it: still that application, whatever they are headed', async () => {
  // (The employer's own site: no number in its addresses, and once sent the tab no longer speaks for it.)
  const acme = { url: 'https://careers.acme.com/scheme/apply', company: 'Acme', role: 'Summer Analyst' };
  await local().set({ history: [sent(entry('one', 3, fill(acme)))] });
  const page = fill({ ...acme, url: 'https://careers.acme.com/scheme/monitoring', role: 'Voluntary Disclosures' });
  assert.equal((await store.addHistory(page, { carry: 'one' })).id, 'one');
});

test('log: what was said of an application of your other profile’s holds for the fill that follows', async () => {
  // (The gate asks about those too: “Finance” and “Tech” are one person's.)
  const one = entry('one', 3, workday({ profileId: 'finance', profile: 'Finance' }));
  const tech = workday({ profileId: 'tech', profile: 'Tech' });
  await local().set({ history: [sent(one)] });
  assert.equal((await store.addHistory(tech, { anew: 'one' })).again, 'one');
  await local().set({ history: [one] });
  await store.addHistory(tech, { carry: 'one' });
  assert.deepEqual(await log((a) => [a.id, a.profile]), [['one', 'Tech']]);
  await local().set({ history: [sent(one)] });
  assert.equal((await store.addHistory(tech)).again, undefined, 'nothing said: whose it is isn’t known here');
});

test('log: told it was pressed, going at it again is an entry of its own, in the same tab too', async () => {
  installChrome();
  const tab = tabs();
  const first = await tab.fill(workday());
  await tab.press();
  const second = await store.addHistory(workday(), { sameTab: first.id, anew: first.id });
  assert.deepEqual([second.again, second.pressed], [first.id, undefined]);
  assert.ok((await store.getHistory()).find((a) => a.id === first.id).pressed, 'the first keeps its press');
  await store.tidyUp({ force: true });
  assert.equal((await store.getHistory()).filter((a) => !a.old).length, 2);
});
