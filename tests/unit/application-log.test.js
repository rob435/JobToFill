'use strict';
// The application log over time, with the store, the tracker's rules, the housekeeping and the tab records together:
// two applications never become one, nothing is lost that can't be put back, and "sent" lands on the one that was sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, installChrome } = require('./helpers');
globalThis.DOMParser = require('linkedom').DOMParser;
const JTF = load();
for (const f of ['tracker', 'jobpage', 'discover', 'discover-sources', 'jobs', 'applied', 'applied-tabs'])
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

/** The tab records over a fake browser whose tab 7 shows `at.url`; `put` holds the files put into it. */
function tabs() {
  const mem = {};
  const at = { url: '' };
  const put = [];
  const stopped = [];
  const changed = [];
  const area = {
    get: async (k) => structuredClone(k == null ? mem : { [k]: mem[k] }),
    set: async (o) => void Object.assign(mem, structuredClone(o)),
    remove: async (ks) => [].concat(ks).forEach((k) => delete mem[k]),
  };
  const api = {
    tabs: {
      get: async () => ({ url: at.url }),
      onUpdated: { addListener() {} },
      onRemoved: { addListener() {} },
    },
    storage: { onChanged: { addListener: (fn) => changed.push(fn) } },
  };
  const own = JTF.appliedTabs.create({
    api,
    store,
    area: () => area,
    siteOf: (h) => String(h).split('.').slice(-2).join('.'),
    execute: async (tabId, frames, what) => {
      if (what.files) put.push(...what.files);
      else if (/\.stop\(/.test(String(what.func))) stopped.push(tabId);
      return [{ frameId: 0, result: false }];
    },
  });
  const sender = () => ({ tab: { id: 7, url: at.url }, url: at.url, frameId: 0 });
  return {
    ...own,
    at,
    put,
    mem,
    stopped,
    sender,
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
    assert.deepEqual((await store.getHistory()).find((a) => a.id === id), first, 'untouched, after the daily tidy too');
    assert.equal((await store.getHistory()).length, 2);
  }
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
