'use strict';
// What is said before an application is begun (lib/before.js): the one thing said, by what is known; the words and the
// buttons; and that an answer holds. (On a real page, from every way of starting: tests/e2e/before.test.mjs.)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { load, installChrome, startClockAt } = require('./helpers.js');

const JTF = load();
const LIB = path.join(__dirname, '..', '..', 'extension', 'lib');
for (const f of ['jobpage', 'tracker', 'again', 'signin', 'advert', 'tab-jobs', 'employer', 'desk', 'before'])
  require(path.join(LIB, `${f}.js`));
const { before, tracker } = JTF;

const DAY = 86400e3;
const NOW = Date.parse('2026-12-23T12:00:00Z');
// It is that day whenever this runs: "20 days ago" is another year's in January, and another intake's in September.
startClockAt(NOW);
const ago = (days) => NOW - days * DAY;
/** An application of the log: filled `days` ago, and sent then unless `sent` is false. */
const app = (id, days, { sent = true, ...more } = {}) =>
  tracker.settle({
    id,
    date: ago(days),
    updatedAt: ago(days),
    url: `https://acme.com/jobs/${id}`,
    company: 'Acme',
    role: 'Operations Analyst',
    filled: 12,
    stage: 'filled',
    events: sent ? [{ kind: 'sent', at: ago(days) }] : [],
    ...more,
  });
const hit = (a, sure = 'sure') => ({ app: a, sure, state: tracker.standing(a), at: tracker.sentAt(a) || a.updatedAt });
const said = (f, way, opts) => {
  const q = before.pick(f, way, { now: NOW, ...opts });
  return q && { ...q, buttons: before.actionsOf({ ...q, way, copy: true }).map((b) => b.label) };
};

test('before: an application sent stops every way of starting, with its day and how it stands', () => {
  for (const way of ['fill', 'quick', 'auto', 'letter', 'night', 'answer']) {
    const q = said({ hit: hit(app('a', 20)) }, way);
    assert.equal(q.stop, true, way);
    assert.equal(q.text, 'You applied to this on 3 December.');
  }
  assert.deepEqual(said({ hit: hit(app('a', 20)) }, 'fill').buttons, [
    'See what I sent',
    'Fill it anyway',
    'It’s a different role',
  ]);
  assert.equal(said({ hit: hit(app('a', 20)) }, 'letter').buttons[1], 'Write it anyway');
  // How it stands, once there is more to say than that you applied.
  const met = { ...app('a', 20), manual: { stage: 'interview', at: NOW - DAY } };
  assert.equal(said({ hit: hit(met) }).text, 'You applied to this on 3 December. Status: Interview.');
});

test('before: matched by name alone, it says which job it means', () => {
  assert.equal(
    said({ hit: hit(app('a', 20), 'likely') }).text,
    'You applied for Operations Analyst at Acme on 3 December, and this looks like the same job.',
  );
  assert.equal(said({ hit: hit(app('a', 20), 'maybe') }), null, 'half a match says nothing');
});

test('before: one made from an email is named by the role its words give, never by its subject', () => {
  const at = ago(12);
  const mail = (title, quote) =>
    app('m', 12, {
      ...{ url: '', added: 'email', title, role: '', filled: 0 },
      events: [{ kind: 'received', at, subject: title, quote }],
    });
  const here = { url: 'https://careers.acme.com/apply?job=7', company: 'Acme', role: 'Summer Analyst 2027' };
  const text = 'You applied for Summer Analyst 2027 at Acme on 11 December, and this looks like the same job.';
  const mails = [
    mail('Thank you for applying to Summer Analyst 2027 at Acme', 'Thank you for applying to Acme.'),
    mail('Thank you for applying to Summer Analyst 2027', 'Thank you for applying to Acme.'),
    mail('Your application', 'Thank you for your application for the Summer Analyst 2027 role.'),
  ];
  for (const a of mails) {
    assert.equal(said({ hit: tracker.earlier([a], here, NOW) }).text, text, a.title);
    assert.equal(tracker.atFirm([a], here)[0].role, 'Summer Analyst 2027', a.title);
  }
  // Known by its number, and the email gave no role.
  const { text: bare } = said({ hit: hit(mail('Your application', ''), 'likely') });
  assert.equal(bare, 'You applied to Acme on 11 December, and this looks like the same job.');
});

test('before: days as they are said', () => {
  assert.equal(JTF.util.dayWords(NOW - 3600e3, NOW), 'today');
  assert.equal(JTF.util.dayWords(ago(1), NOW), 'yesterday');
  assert.equal(JTF.util.dayWords(ago(400), NOW), 'on 18 November 2025');
});

test('before: filled and never marked as sent is asked about once it has been left', () => {
  const left = app('a', 20, { sent: false });
  const q = said({ hit: hit(left) });
  assert.deepEqual([q.kind, q.text], ['filled', 'You filled this in on 3 December. Did you send it?']);
  assert.deepEqual(q.buttons, ['I sent it', 'Carry on']);
  assert.equal(said({ hit: hit(app('a', 0.1, { sent: false })) }), null, 'filled this morning, in another tab');
  // A sign-in page filled is logged at its job's address: no application begun, nor is a box or two.
  const few = (more) => said({ hit: hit(app('a', 20, { sent: false, ...more })) });
  assert.equal(few({ filled: 2 }), null);
  assert.equal(few({ filled: 5, ats: 'workday' }), null, 'its sign-in or Create Account');
  assert.equal(few({ filled: 9, ats: 'workday' }).kind, 'filled');
  assert.equal(few({ filled: 5, ats: 'lever' }).kind, 'filled', 'a short form that asks for no account');
});

test('before: Submit pressed with no confirmation seen is asked about at once', () => {
  const pressed = app('a', 20, { sent: false, filled: 2, pressed: { at: ago(19.9), host: 'acme.com' } });
  const q = said({ hit: { ...hit(pressed), at: pressed.pressed.at } });
  assert.deepEqual(
    [q.kind, q.text],
    ['pressed', 'You pressed Submit on this on 3 December, but JobToFill didn’t see it go through. Did it?'],
  );
  assert.deepEqual(q.buttons, ['I sent it', 'Carry on']);
  // The site's own word answers it: “You have applied” is what it saw go through.
  const before = { quote: 'You applied for this job on 3 December 2026' };
  assert.deepEqual(said({ hit: hit(pressed), said: { before } }).buttons, ['Add it to Applications', 'Fill it anyway']);
});

test('before: turned down is said, and stops nothing', () => {
  const no = app('a', 60, {
    events: [
      { kind: 'sent', at: ago(60) },
      { kind: 'rejected', at: ago(5) },
    ],
  });
  const q = said({ hit: hit(no) }, 'auto');
  assert.deepEqual([q.kind, q.stop, q.buttons], ['past', false, []]);
  assert.match(q.text, /turned you down/);
  // On a site that takes no second go it is a question all the same.
  const said2 = said({ hit: hit(no), said: { before: { quote: 'You have already applied for this job.' } } }, 'auto');
  assert.deepEqual(
    [said2.kind, said2.stop, said2.text],
    ['sent', true, 'You applied to this on 24 October. Status: Rejected at the CV screen.'],
  );
});

test('before: a job of the same name under another number, and a closing day gone by, are only said', () => {
  const twin = { ...hit(app('a', 20), 'maybe'), why: 'twin', other: 'R57170' };
  const q = said({ hit: twin }, 'quick');
  assert.deepEqual(
    [q.stop, q.text],
    [
      false,
      'You applied for a job of this name on 3 December, under another number (R57170). It may be the same one put up again.',
    ],
  );
  const never = { ...hit(app('a', 20, { sent: false }), 'maybe'), why: 'twin', other: '' };
  assert.equal(said({ hit: never }), null, 'never sent');
  const late = said({ said: { past: '2026-11-29' } }, 'auto');
  assert.deepEqual([late.stop, late.text], [false, 'Its closing date, 29 November, has gone by.']);
});

test('before: the worst first, and one thing at a time', () => {
  const f = {
    hit: hit(app('a', 20)),
    said: { before: { quote: 'You have already applied.' }, closed: { quote: 'No longer accepting applications' } },
    fit: [{ quote: 'You must graduate in 2028.', yours: 'your profile says you graduate in 2027' }],
  };
  assert.equal(said(f, 'quick').kind, 'sent');
  assert.equal(said({ ...f, hit: null }, 'quick').kind, 'page');
  const closed = said({ ...f, hit: null, said: { closed: f.said.closed } }, 'quick');
  assert.deepEqual(
    [closed.kind, closed.text, closed.buttons],
    ['closed', 'This job is closed: the page says “No longer accepting applications”.', ['Write it anyway']],
  );
  const unfit = said({ fit: f.fit }, 'quick');
  assert.deepEqual(
    [unfit.text, unfit.buttons],
    [
      'The advert says “You must graduate in 2028”, and your profile says you graduate in 2027.',
      ['Fix my profile', 'Carry on'],
    ],
  );
  // A plain fill costs nothing: what doesn't fit is a line, and so is that a job is closed.
  assert.equal(said({ said: { closed: f.said.closed } }, 'fill').stop, false);
  assert.equal(said({ fit: f.fit }, 'fill').stop, false);
});

test('before: an employer that takes one application a year', () => {
  const quote = 'You may only apply to one programme per recruitment cycle.';
  const spent = [{ app: app('a', 20), at: ago(20), role: 'Summer Analyst', state: 'sent' }];
  assert.equal(
    said({ limit: { n: 1, quote }, spent }).text,
    'The advert says: “You may only apply to one programme per recruitment cycle”. You applied there for Summer Analyst on 3 December.',
  );
  const three = [...spent, { ...spent[0], at: ago(30) }, { ...spent[0], at: ago(40) }];
  assert.match(
    said({ limit: { n: 1, quote }, spent: three }).text,
    / on 3 December, and for 2 more roles before that\.$/,
  );
  assert.equal(said({ limit: { n: 3, quote }, spent }), null, 'three allowed, one spent');
  assert.equal(said({ limit: { n: 1, quote }, spent: [] }), null);
  // Its careers page's rule, which the advert leaves out.
  assert.match(
    said({ limit: { n: 1, quote, company: 'Barclays' }, spent }).text,
    /^Barclays’ careers page says: “You may/,
  );
  const q = said({
    wait: {
      quote: 'You must wait six months.',
      company: 'EY',
      country: 'GB',
      until: Date.parse('2027-05-02T12:00:00Z'),
    },
    turned: { at: ago(51) },
  });
  assert.equal(
    q.text,
    'EY turned you down on 2 November. EY’s UK careers page says: “You must wait six months”. That is until about 2 May 2027.',
  );
  assert.deepEqual(q.buttons, ['See what I sent', 'Fill it anyway']);
});

test('before: what was answered is never asked again', () => {
  const f = { hit: hit(app('a', 20)) };
  assert.equal(said(f, 'fill', { passed: ['sent'] }), null);
  const here = { url: 'https://acme.com/jobs/a?step=1', jobId: '', company: 'Acme', role: 'Operations Analyst' };
  const a = app('a', 20);
  assert.equal(before.earlier([a], here, NOW, { asking: true }).app.id, 'a');
  assert.equal(before.earlier([{ ...a, passed: ['sent'] }], here, NOW, { asking: true }), null);
  assert.equal(before.earlier([{ ...a, passed: ['sent'] }], here, NOW, {}).app.id, 'a', 'still known');
  // “It's a different role”: of that page and that title, for good.
  assert.equal(before.earlier([{ ...a, unlike: before.namesOf(here) }], here, NOW, {}), null);
  // Gone ahead with, and sent: that second one is news again.
  const second = app('b', 2, { again: 'a' });
  assert.equal(before.earlier([second, { ...a, passed: ['sent'] }], here, NOW, { asking: true }).app.id, 'b');
});

/** What a page's address says of its job: its number, on a recruiting system. */
const board = (url) => {
  const { name = '', jobId = '', company = '' } = JTF.jobpage.ats(url);
  return { ats: name, jobId, atsCompany: company };
};

/** The gate with the log behind it, as background.js joins them, and a tab for each day the job is opened. */
async function gate(says = '', { already = null, holds = async () => [] } = {}) {
  const { store } = JTF;
  await store.clearHistory();
  const tabs = new Map();
  const on = { addListener() {} };
  const { local, session } = globalThis.chrome.storage;
  await session.remove(Object.keys(await session.get(null))); // (what was answered in the test before's tabs)
  const here = (tabId, tab, profileId) => ({
    url: tab.url,
    host: new URL(tab.url).hostname,
    ...board(tab.url),
    profileId,
    company: tab.company || 'Acme',
    role: tab.role || 'Operations Analyst',
    location: 'London',
  });
  const g = before.create({
    api: {
      tabs: { get: async (id) => tabs.get(id), onUpdated: on, onRemoved: on },
      storage: { local, session, onChanged: on },
    },
    store,
    area: () => session,
    mine: holds,
    here: async (...at) => here(...at),
    pageSays: async () => ({ before: already, closed: null, past: '', text: says }),
    docsFor: async () => null,
    readTrail: async () => [],
    drawn: async () => {},
    showToast: async () => {},
    change: (...x) => change(...x),
  });
  /** An entry of the log 'sent', or 'rejected', now. */
  const change = (kind, id) => {
    const event = { kind, at: Date.now(), messageId: `${kind}:${Date.now()}` };
    return store.updateHistory((list) => list.map((a) => (a.id === id ? tracker.advance(a, event) : a)));
  };
  /** The job opened in a new tab, `days` ago: what is asked there, one answer after another. → the kinds asked. */
  const open = async (days, { answers = [], sends = false, presses = false, ...tab } = {}) => {
    const id = tabs.size + 1;
    const at = Date.now() - days * DAY;
    tabs.set(id, { id, url: `https://acme.com/careers/operations-analyst/${7001}`, ...tab });
    const asked = [];
    for (;;) {
      const r = await g.ask(id, 'fill');
      if (!r || !r.ask) break;
      asked.push(r.ask.kind);
      if (!answers.length) return asked;
      await g.answer(id, `before-${answers.shift()}`);
    }
    // …and it is filled, as logApplication() writes it.
    const { profile } = await store.getActive();
    const { passed, anew, carry } = await g.went(id, here(id, tabs.get(id), profile.id));
    const { id: made } = await store.addHistory(
      { ...here(id, tabs.get(id), profile.id), filled: 9, ...(passed.length ? { passed } : {}) },
      { anew, carry },
    );
    const event = { kind: 'sent', at, messageId: `page:${made}`, from: 'acme.com' };
    await store.updateHistory((list) =>
      list.map((a) => {
        if (a.id !== made) return a;
        const was = { ...a, date: at, updatedAt: at };
        return sends ? tracker.advance(was, event) : { ...was, ...(presses ? { pressed: { at } } : {}) };
      }),
    );
    return asked;
  };
  return { open, store, g, tabs, here, change };
}

test('before: gone ahead with and sent a second time, a third is asked about', async () => {
  const { open } = await gate();
  assert.deepEqual(await open(30, { sends: true }), []);
  assert.deepEqual(await open(20, { answers: ['anyway'], sends: true }), ['sent']);
  assert.deepEqual(await open(0), ['sent']);
});

test('before: a second go sent from the tab where “Fill it anyway” was said is asked about there too', async () => {
  const { open, store, g, tabs } = await gate();
  assert.deepEqual(await open(30, { sends: true }), []);
  const url = 'https://acme.com/careers/operations-analyst/7001';
  tabs.set(99, { id: 99, url });
  const kind = async () => ((await g.ask(99, 'fill')) || { ask: {} }).ask.kind;
  assert.equal(await kind(), 'sent');
  await g.answer(99, 'before-anyway');
  assert.equal(await kind(), undefined);
  const { anew } = await g.went(99, { url });
  const job = { url, company: 'Acme', role: 'Operations Analyst', location: 'London', filled: 9 };
  const { id } = await store.addHistory(job, { anew });
  const event = { kind: 'sent', at: Date.now() + 1, messageId: 'page:2', from: 'acme.com' };
  await store.updateHistory((list) => list.map((a) => (a.id === id ? tracker.advance(a, event) : a)));
  assert.equal(await kind(), 'sent', 'the one that went from here');
});

test('before: an employer’s limit is asked about once for a job, not each day it is opened', async () => {
  const { open, store } = await gate('You can only apply to one vacancy per intake year.');
  const other = { url: 'https://acme.com/careers/risk-analyst/9002', role: 'Risk Analyst' };
  assert.deepEqual(await open(30, { ...other, sends: true }), []);
  assert.deepEqual(await open(3, { answers: ['anyway'] }), ['limit']);
  assert.deepEqual(
    await open(2, { answers: ['carry'] }),
    ['filled'],
    'the day after: nor right behind another question',
  );
  assert.deepEqual(await open(1), []);
  assert.equal((await store.getHistory()).length, 2);
});

test('before: Submit pressed again on a site that never confirms is asked about again', async () => {
  const { open } = await gate();
  assert.deepEqual(await open(9, { presses: true }), []);
  assert.deepEqual(await open(5, { answers: ['carry'], presses: true }), ['pressed']);
  assert.deepEqual(await open(0), ['pressed']);
});

test('before: turned down for this very role, the employer’s rule on applying again is what is said, at the first press', async () => {
  const { open, store } = await gate();
  const job = { url: 'https://shell.example/jobs/57170', company: 'Shell', role: 'Assessed Internship Programme 2027' };
  assert.deepEqual(await open(40, { ...job, sends: true }), []);
  const event = { kind: 'rejected', at: Date.now() - 20 * DAY, messageId: 'no', from: 'shell.example' };
  await store.updateHistory((list) => list.map((a) => tracker.advance(a, event)));
  assert.deepEqual(await open(0, job), ['wait']);
});

test('before: what Tonight has nobody to say to is said once you are there', async () => {
  const { open, g, tabs } = await gate();
  const url = 'https://boards.greenhouse.io/acme/jobs/7001234';
  assert.deepEqual(await open(400, { url, sends: true }), []);
  tabs.set(99, { id: 99, url });
  assert.match((await g.ask(99, 'night', { toast: false })).line, /^You applied to an earlier intake of this/);
  assert.match((await g.ask(99, 'auto')).line, /^You applied to an earlier intake of this/);
  assert.equal(await g.ask(99, 'auto'), null, 'and only once');
});

test('before: Tonight writes nothing for a role that turned you down until you say so; a fill of yours only says it', async () => {
  const { open, store, g, tabs } = await gate();
  assert.deepEqual(await open(40, { sends: true }), []);
  const event = { kind: 'rejected', at: Date.now() - 5 * DAY, messageId: 'no', from: 'acme.com' };
  await store.updateHistory((list) => list.map((a) => tracker.advance(a, event)));
  const url = 'https://acme.com/careers/operations-analyst/7001';
  for (const id of [98, 99]) tabs.set(id, { id, url });
  const { ask } = await g.ask(99, 'night', { toast: false });
  assert.match(ask.text, /^They turned you down for this before/);
  assert.deepEqual(
    ask.actions.map((a) => a.label),
    ['Show it in Applications', 'Get it ready anyway'],
  );
  assert.deepEqual(await g.answer(99, 'before-anyway'), { ok: true, go: true });
  assert.equal(await g.ask(99, 'night', { toast: false }), null);
  const [app] = await store.getHistory();
  assert.equal((await g.went(99, { url })).anew, app.id, 'a second go at it');
  await store.updateHistory((list) => list.map((a) => ({ ...a, passed: [] })));
  assert.match((await g.ask(98, 'quick')).line, /^They turned you down for this before/);
});

test('before: a question of what you didn’t go on with is over once you fill the form yourself', async () => {
  const { open, store, g, tabs } = await gate(`You must be graduating in ${new Date().getFullYear() + 4}.`);
  const { profile } = await store.getActive();
  await store.saveProfile({
    ...profile,
    education: [{ school: 'Leeds', degree: 'BSc', startDate: '2025-09', endDate: '2028-06' }],
  });
  assert.deepEqual(await open(40, { sends: true }), []);
  const event = { kind: 'rejected', at: Date.now() - 5 * DAY, messageId: 'no', from: 'acme.com' };
  await store.updateHistory((list) => list.map((a) => tracker.advance(a, event)));
  tabs.set(97, { id: 97, url: 'https://acme.com/careers/operations-analyst/7001' });
  tabs.set(98, { id: 98, url: 'https://acme.com/careers/risk-analyst/7002', role: 'Risk Analyst' });
  // Tonight stops at one that turned you down, Fill + letter & CV at one you can’t take; Fill this page at neither.
  for (const [id, way, kind] of [
    [97, 'night', 'past'],
    [98, 'quick', 'unfit'],
  ]) {
    assert.equal((await g.ask(id, way, { toast: false })).ask.kind, kind);
    assert.equal((await g.view(id)).stop, true, `${kind}: still asked`);
    assert.ok((await g.ask(id, 'fill')).line, `${kind}: filled, and said in a line`);
    assert.ok(!((await g.view(id)) || {}).stop, `${kind}: no question beside the filled form`);
  }
  // (The letter studio’s own is answered there: it hasn’t written anything yet.)
  tabs.set(99, { id: 99, url: 'https://acme.com/careers/credit-analyst/7003', role: 'Credit Analyst' });
  assert.ok((await g.ask(99, 'letter', { toast: false })).ask);
  assert.ok((await g.ask(99, 'fill')).line);
  assert.deepEqual(await g.answer(99, 'before-carry'), { ok: true, go: true });
});

test('before: Tonight leaves out a role sent with another profile of yours', async () => {
  const { store, g } = await gate();
  const { profile } = await store.getActive();
  const me = (p) => store.saveProfile({ ...p, contact: { ...p.contact, email: 'sam.okafor@example.com' } });
  await me(profile);
  const tech = await me(await store.createProfile('Tech'));
  const url = 'https://boards.greenhouse.io/acme/jobs/7002';
  const job = { url, ats: 'greenhouse', jobId: '7002', company: 'Acme', filled: 9, profileId: tech.id };
  const { id } = await store.addHistory(job);
  const event = { kind: 'sent', at: Date.now() - DAY, messageId: 'page:1', from: 'acme.com' };
  await store.updateHistory((list) => list.map((a) => (a.id === id ? tracker.advance(a, event) : a)));
  assert.equal((await g.sentFor([{ url, company: 'Acme', role: '' }], profile.id)).length, 1);
});

test('before: “Add it to Applications” is written on the one your other profile filled in', async () => {
  const { store, g, tabs } = await gate('', { already: { quote: 'You have already applied for this job.' } });
  const { profile } = await store.getActive();
  const me = (p) => store.saveProfile({ ...p, contact: { ...p.contact, email: 'sam.okafor@example.com' } });
  await me(profile);
  const tech = await me(await store.createProfile('Tech'));
  const url = 'https://acme.com/careers/operations-analyst/7003';
  const { id } = await store.addHistory({ url, company: 'Acme', filled: 9, profileId: tech.id, profile: 'Tech' });
  tabs.set(1, { id: 1, url });
  assert.equal((await g.ask(1, 'fill')).ask.kind, 'page');
  await g.answer(1, 'before-record');
  assert.deepEqual(
    (await store.getHistory()).map((a) => [a.id, a.stage, a.profile]),
    [[id, 'applied', 'Tech']],
  );
});

test('before: “Did you send it?”, answered while it was being filled, is asked again weeks after', async () => {
  const { open, store, g, tabs } = await gate();
  const pass = (days) =>
    store.updateHistory((list) =>
      list.map((a) => ({
        ...a,
        date: a.date - days * DAY,
        updatedAt: a.updatedAt - days * DAY,
        ...(a.asked ? { asked: a.asked - days * DAY } : {}),
      })),
    );
  /** What the popup says of the job, opened in a tab of its own. */
  const popup = async (id) => {
    tabs.set(id, { id, url: 'https://acme.com/careers/operations-analyst/7001' });
    return g.view(id);
  };
  assert.deepEqual(await open(1), []);
  assert.deepEqual(await open(0, { answers: ['carry'] }), ['filled']);
  await pass(2);
  assert.match(
    (await popup(98)).text,
    /^You filled this in on \d+ \w+\.$/,
    'answered: no question with nothing to press',
  );
  assert.deepEqual(await open(0), [], 'an application of several days is asked about once');
  await pass(20);
  assert.deepEqual((await popup(99)).actions.length, 2);
  assert.deepEqual(await open(0), ['filled'], 'sent since, for all anyone knows');
});

test('before: “Not sent yet”, set by hand in Applications, answers it until the form is filled again', async () => {
  const { open, store } = await gate();
  assert.deepEqual(await open(30), []);
  await store.updateHistory((list) => list.map((a) => tracker.setStage(a, 'filled', Date.now() - 20 * DAY)));
  assert.deepEqual(await open(9), []);
  assert.deepEqual(await open(0), ['filled'], 'filled since: for all anyone knows, it went');
});

const LEVER = 'https://jobs.lever.co/acme/0f4a1a5e-7f3e-4d55-9d2e-1f8c6c1f2a11/apply';

/** The gate over a log of `apps`, in a tab on LEVER's form, which says of itself what `said` gives. */
async function onLever(apps, said = null) {
  installChrome();
  await JTF.store.updateHistory(() => apps);
  const mem = {};
  const none = { addListener() {} };
  const tab = (id) => ({ id, url: LEVER });
  return before.create({
    api: {
      tabs: { get: async (id) => tab(id), query: async () => [], onUpdated: none, onRemoved: none },
      storage: { onChanged: none },
    },
    store: JTF.store,
    area: () => ({
      get: async (k) => ({ [k]: mem[k] }),
      set: async (o) => void Object.assign(mem, o),
      remove: async (k) => void delete mem[k],
    }),
    mine: async () => [],
    here: async () => ({ url: LEVER }),
    pageSays: async () => said,
    readTrail: async () => [],
    drawn: async () => {},
    showToast: async () => {},
  });
}
const DAYS_AGO = (n) => ({ url: LEVER, date: Date.now() - n * DAY, updatedAt: Date.now() - n * DAY });

test('before: going again where they turned you down is a second go at that job', async () => {
  const no = { kind: 'rejected', at: Date.now() - 5 * DAY, messageId: 'no' };
  const gate = await onLever([app('a', 0, { ...DAYS_AGO(30), events: [no] })]);
  assert.match((await gate.ask(1, 'fill')).line, /^They turned you down for this before/);
  // (A test they send for it is this one's then: tracker.match goes by it.)
  const { anew } = await gate.went(1, { url: LEVER });
  const second = await JTF.store.addHistory({ url: LEVER, filled: 12, role: '', company: '' }, { anew });
  assert.deepEqual([second.again, second.role], ['a', 'Operations Analyst']);
});

test('before: “Add it to Applications” gives one filled three weeks ago that day, not today', async () => {
  const quote = 'You have already applied for this job.';
  const at = Date.now() - 20 * DAY;
  for (const [more, says, day] of [
    [{}, 0, 21],
    [{ pressed: { at, host: 'jobs.lever.co' } }, 0, 20],
    [{ pressed: { at, host: 'jobs.lever.co' } }, Date.now() - 19 * DAY, 19],
  ]) {
    const gate = await onLever([app('a', 0, { ...DAYS_AGO(21), events: [], ...more })], {
      before: { quote, at: says },
    });
    assert.equal((await gate.ask(1, 'fill')).ask.kind, 'page');
    await gate.answer(1, 'before-record');
    const [a, ...rest] = await JTF.store.getHistory();
    assert.deepEqual([rest.length, a.stage], [0, 'applied']);
    assert.equal(Math.round((Date.now() - tracker.sentAt(a)) / DAY), day);
  }
});

/* ------------------------------------------------------------- a tab's question */

/**
 * The gate over a made-up browser with this log. `open(page, says, tab)`: a tab shows a page ({ url, company, role,
 * location }) that says this of itself; → { ask(way), answer(what), view() }.
 */
function over(log) {
  const mem = {};
  const tabs = {};
  const profile = { ...JTF.fields.createProfile('Ada'), id: 'p1' };
  const none = { addListener() {} };
  const b = before.create({
    api: { tabs: { get: async (id) => tabs[id], onUpdated: none, onRemoved: none }, storage: { onChanged: none } },
    store: {
      getActive: async () => ({ profile, all: { profiles: { p1: profile } } }),
      getHistory: async () => log,
      getPast: async () => [],
      updateHistory: async (fn) => (log = await fn(log)),
    },
    area: () => ({
      get: async (k) => (k in mem ? { [k]: structuredClone(mem[k]) } : {}),
      set: async (o) => void Object.assign(mem, structuredClone(o)),
      remove: async (ks) => [].concat(ks).forEach((k) => delete mem[k]),
    }),
    mine: async () => [],
    here: async (id) => tabs[id].page,
    pageSays: async (id) => ({ before: null, closed: null, past: '', text: '', ...tabs[id].says }),
    docsFor: async () => null,
    readTrail: async () => [],
    drawn: async () => {},
    showToast: async () => {},
  });
  const open = (page, says = {}, id = Object.keys(tabs).length + 1) => {
    const ats = JTF.jobpage.ats(page.url);
    const named = { ats: ats.name || '', jobId: ats.jobId || '', atsCompany: ats.company || '', location: 'London' };
    const follows = JTF.tabJobs.isFollowUp({ url: page.url, title: page.role, ats });
    tabs[id] = { id, url: page.url, title: '', says, page: { ...named, profileId: 'p1', title: '', follows, ...page } };
    return {
      id,
      ask: async (way = 'fill') => {
        const r = await b.ask(id, way);
        return r && (r.ask ? [r.ask.kind, r.ask.text] : [r.line]);
      },
      answer: (what) => b.answer(id, `before-${what}`),
      view: async () => ((await b.view(id)) || {}).kind || '',
      says: async () => ((await b.view(id)) || {}).text || '',
      went: () => b.went(id, tabs[id].page),
    };
  };
  return { open, log: () => log };
}
/** An application of a log the gate reads: sent `days` ago with a real clock. */
const was = (company, role, url, { days = 20, ...more } = {}) => {
  const at = Date.now() - days * DAY;
  return app(company, 0, {
    ...{ url, company, role, location: 'London', profileId: 'p1', date: at, updatedAt: at },
    events: more.sent === false ? [] : [{ kind: 'sent', at }],
    ...more,
  });
};

test('before: “They turned you down” about the first go leaves “Fill it anyway” with the one it was said of', async () => {
  const url = 'https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-944455566677';
  const no = { events: [40, 5].map((n, i) => ({ kind: i ? 'rejected' : 'sent', at: Date.now() - n * DAY })) };
  const first = was('Acme', 'Operations Analyst', url, { ...no, id: 'one', stage: 'rejected' });
  const second = was('Acme', 'Operations Analyst', url, { id: 'two', days: 10, again: 'one' });
  const tab = over([second, first]).open({ url, company: 'Acme', role: 'Operations Analyst' });
  assert.equal((await tab.ask())[0], 'sent');
  await tab.answer('anyway');
  assert.match((await tab.ask())[0], /^They turned you down/);
  assert.equal((await tab.went()).anew, 'two');
});

test('before: a question left on one employer’s page is no other’s in the same tab, nor is its answer', async () => {
  const { open } = over([was('Acme', 'Graduate Engineer', 'https://apply.acme.com/')]);
  const page = { url: 'https://apply.acme.com/', company: 'Acme', role: 'Graduate Engineer' };
  const next = { url: 'https://www.zenith.example/careers/scheme/apply', company: 'Zenith', role: 'Law Scheme 2027' };
  const tab = open(page);
  assert.equal((await tab.ask())[0], 'sent');
  assert.equal(await tab.view(), 'sent', 'kept until it is answered');
  assert.equal(await open(next, {}, tab.id).view(), '');
  await open(page, {}, tab.id).answer('anyway');
  assert.deepEqual((await open(next, {}, tab.id).went()).passed, []);
});

test('before: a rule for students counts what a student sent there, never a Saturday job', async () => {
  const intern = {
    url: 'https://barclays.wd3.myworkdayjobs.com/x/job/London/Technology-Summer-Internship-2027_JR-0000012345/apply',
    company: 'Barclays',
    role: 'Technology Summer Internship 2027',
  };
  const other = (role) => was('Barclays', role, 'https://barclays.wd3.myworkdayjobs.com/x/job/York/a_JR-0000099999');
  assert.equal(
    await over([other('Customer Service Advisor')])
      .open(intern)
      .ask(),
    null,
  );
  assert.equal(
    (
      await over([other('Risk Spring Insight Programme')])
        .open(intern)
        .ask()
    )[0],
    'limit',
  );
  // …nor of a job that isn't theirs: “Programme Manager”, “Customer Insights Analyst”.
  for (const role of ['Programme Manager', 'Java Spring Developer', 'Customer Insights Analyst'])
    assert.equal(
      await over([other('Risk Summer Internship')])
        .open({ ...intern, role })
        .ask(),
      null,
      role,
    );
});

test('before: “Fill it anyway” is not followed by the employer’s rule about that very application', async () => {
  const url = 'https://barclays.wd3.myworkdayjobs.com/x/job/London/Technology-Summer-Internship-2027_JR-0000012345';
  const role = 'Technology Summer Internship 2027';
  const { open } = over([was('Barclays', role, url)]);
  const tab = open({ url, company: 'Barclays', role });
  assert.equal((await tab.ask())[0], 'sent');
  await tab.answer('anyway');
  assert.equal(await tab.ask(), null);
});

test('before: a rule is said once for each application that counts, not again on the form a tab further on', async () => {
  const text = 'You can only apply to one vacancy per intake year.';
  const at = (n) => `https://acme.wd3.myworkdayjobs.com/x/job/London/a_R${n}`;
  const page = { url: at(2222222), company: 'Acme', role: 'Risk Summer Analyst' };
  const { open } = over([was('Acme', 'Trading Summer Analyst', at(1111111))]);
  const posting = open(page, { text });
  assert.equal((await posting.ask('letter'))[0], 'limit');
  await posting.answer('anyway');
  assert.equal(await open({ ...page, url: `${page.url}/apply` }, { text }).ask(), null);
});

test('before: a wait before applying again is for those they turned down', async () => {
  // Monzo's: said to someone whose first application is still being read, it would be wrong.
  const text = 'If you’ve recently applied and have been unsuccessful, please wait 6 months before applying again.';
  const at = (n) => `https://job-boards.greenhouse.io/acme/jobs/${n}`;
  const page = { url: at(7000002), company: 'Acme', role: 'Backend Engineering Intern' };
  const first = (more) => over([was('Acme', 'Data Science Intern', at(7000001), more)]).open(page, { text });
  assert.equal(await first().ask('letter'), null);
  const no = {
    events: [
      { kind: 'sent', at: Date.now() - 20 * DAY },
      { kind: 'rejected', at: Date.now() - DAY },
    ],
  };
  assert.equal(((await first({ ...no, stage: 'rejected' }).ask('letter')) || [])[0], 'limit');
});

test('before: “It’s a different role” holds for its next steps, whatever they are headed', async () => {
  const { open } = over([was('Acme', 'Operations Analyst', 'https://acme.example/one')]);
  const page = { url: 'https://apply.acme.com/start', company: 'Acme', role: 'Operations Analyst' };
  const tab = open(page);
  assert.equal((await tab.ask())[0], 'sent');
  await tab.answer('other');
  const step = open({ ...page, url: 'https://apply.acme.com/two', role: 'Operations Analyst (London)' }, {}, tab.id);
  assert.equal(await step.ask(), null);
});

test('before: “It’s a different role” about one of the same name leaves the page of the one you sent as it was', async () => {
  const page = { url: 'https://acme.com/careers/operations-analyst-2', company: 'Acme', role: 'Operations Analyst' };
  const first = { ...page, url: 'https://acme.com/careers/operations-analyst' };
  const { open } = over([was('Acme', 'Operations Analyst', first.url)]);
  const tab = open(page);
  assert.match((await tab.ask())[1], /looks like the same job/);
  await tab.answer('other');
  assert.equal(await open(page).ask(), null, 'remembered for that one');
  assert.match((await open(first).ask())[1], /^You applied to this/);
  // …unless its own page is what it was said of: the next intake, at the same address.
  const own = over([was('Acme', 'Operations Analyst', first.url)]);
  const there = own.open(first);
  await there.ask();
  await there.answer('other');
  assert.equal(await own.open(first).ask(), null);
});

test('before: “Did you send it?” is not said again once you carry on', async () => {
  const url = 'https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-944455566677';
  const { open } = over([was('Acme', 'Operations Analyst', url, { sent: false })]);
  const page = { url, company: 'Acme', role: 'Operations Analyst' };
  const tab = open(page);
  assert.equal((await tab.ask())[0], 'filled');
  await tab.answer('carry');
  assert.match(await tab.says(), /^You filled this in on \d+ \w+( \d+)?\.$/);
  assert.equal(await open(page).says(), await tab.says(), 'nor in another tab');
});

test('before: what the site says of an application you were asked about already is no news the day after', async () => {
  const url = 'https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-944455566677';
  const page = { url, company: 'Acme', role: 'Operations Analyst' };
  const says = { before: { quote: 'You have already applied for this job.' } };
  const first = was('Acme', 'Operations Analyst', url, { passed: ['sent'] });
  const again = was('Acme', 'Operations Analyst', url, { id: 'b', sent: false, days: 1, again: 'Acme' });
  assert.equal((await over([again, first]).open(page, says).ask())[0], 'filled', 'the second go, left yesterday');
  // One they turned down is asked about as such, and that says it all: no line of it behind the answer, nor a tab on.
  const no = { events: [20, 5].map((n, i) => ({ kind: i ? 'rejected' : 'sent', at: Date.now() - n * DAY })) };
  const { open } = over([was('Acme', 'Operations Analyst', url, { ...no, stage: 'rejected' })]);
  const tab = open(page, says);
  assert.match((await tab.ask())[1], /Status: Rejected/);
  await tab.answer('anyway');
  assert.equal(await tab.ask(), null);
  assert.equal(await open(page, says).ask(), null);
});

test('before: what was turned down since, and gone at again, isn’t stopped for by the site’s word or the advert’s', async () => {
  const url = 'https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-944455566677';
  const page = { url, company: 'Acme', role: 'Operations Analyst Intern' };
  const says = { before: { quote: 'You have already applied for this job.' } };
  const text = 'You can only apply to one vacancy per intake year.';
  const no = { events: [20, 5].map((n, i) => ({ kind: i ? 'rejected' : 'sent', at: Date.now() - n * DAY })) };
  const one = (passed) => over([was('Acme', 'Operations Analyst Intern', url, { ...no, stage: 'rejected', passed })]);
  assert.match(
    (
      await one([])
        .open(page, { ...says, text })
        .ask()
    )[1],
    /Status: Rejected/,
  );
  // “Fill it anyway”, said while it was still with them: that they said no is news, in a line.
  assert.match(
    (
      await one(['sent'])
        .open(page, { ...says, text })
        .ask()
    )[0],
    /^They turned you down for this before/,
  );
  const { open } = one([]);
  const tab = open(page, { ...says, text });
  await tab.ask();
  await tab.answer('anyway');
  assert.equal(await tab.ask(), null, 'one question for one application');
  assert.equal((await one([]).open(page, { text }).ask())[0], 'limit', 'the site says nothing: the rule does');
});

test('before: what was gone on with at the second go is not asked about the day after, first go or not', async () => {
  const url = 'https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-944455566677';
  const page = { url, company: 'Acme', role: 'Operations Analyst Intern' };
  const closed = { closed: { quote: 'No longer accepting applications' } };
  const first = was('Acme', 'Operations Analyst Intern', url, { passed: ['sent'] });
  const second = { id: 'b', sent: false, days: 0.1, again: 'Acme' };
  const other = 'https://jobs.lever.co/acme/0c1d2c3d-1111-4222-8333-944455566677';
  const asks = async (at, passed) => {
    const again = was('Acme', at === url ? page.role : 'Risk Analyst Intern', at, { ...second, passed });
    return ((await over([first, again]).open(page, closed).ask('quick')) || [])[0];
  };
  assert.equal(await asks(url, []), 'closed');
  assert.equal(await asks(url, ['closed']), undefined);
  assert.equal(await asks(other, ['closed']), 'closed', 'said of another job there');
});

test('before: a question left up in the popup goes once it is answered elsewhere, or what it held up is begun', async () => {
  const url = 'https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-944455566677';
  const page = { url, company: 'Acme', role: 'Operations Analyst' };
  const ended = (tab) => tab.says().then((text) => !/\?$/.test(text));
  // Two tabs of one job, asked in both, and answered in one of them.
  const filled = over([was('Acme', 'Operations Analyst', url, { sent: false })]);
  const [left, other] = [filled.open(page), filled.open(page)];
  assert.deepEqual([(await left.ask())[0], (await other.ask())[0], await ended(left)], ['filled', 'filled', false]);
  await other.answer('carry');
  assert.equal(await ended(left), true);
  // (Filled again in the other one since its Submit was pressed: there is a new one to press.)
  const pressed = over([was('Acme', 'Operations Analyst', url, { sent: false, pressed: { at: Date.now() - DAY } })]);
  const still = pressed.open(page);
  assert.equal((await still.ask())[0], 'pressed');
  delete pressed.log()[0].pressed;
  assert.notEqual(await still.view(), 'pressed');
  const limit = 'You can only apply to one vacancy per intake year.';
  const next = { ...page, url: url.replace('0a1b', '0c1d'), role: 'Risk Analyst' };
  const one = over([was('Acme', 'Operations Analyst', url)]);
  const [here, there] = [one.open(next, { text: limit }), one.open(next, { text: limit })];
  assert.deepEqual([(await here.ask())[0], (await there.ask())[0]], ['limit', 'limit']);
  await there.answer('anyway');
  assert.notEqual(await here.view(), 'limit');
  // “Fill + letter & CV” stops for a closed job, a plain fill only says it: filled, its question is no question any more…
  const closed = { closed: { quote: 'No longer accepting applications' } };
  const tab = over([]).open(page, closed);
  assert.equal((await tab.ask('quick'))[0], 'closed');
  assert.equal(await tab.view(), 'closed');
  assert.match((await tab.ask('fill'))[0], /^This job is closed/);
  assert.equal(await tab.view(), '');
  // …but the letter studio's own waits there for its answer.
  await tab.ask('letter');
  await tab.ask('fill');
  assert.deepEqual(await tab.answer('anyway'), { ok: true, go: true });
});

test('before: one address for several jobs: what the page is headed tells them apart', async () => {
  const asks = async (from, role, to, now) =>
    ((await over([was('Acme', role, from, { days: 60 })])
      .open({ url: to, company: 'Acme', role: now })
      .ask()) || [])[0];
  const scheme = 'https://www.acme.com/careers/vacation-scheme/'; // (a law firm's winter one, then its spring one)
  assert.equal(await asks(scheme, 'Winter Vacation Scheme 2026', scheme, 'Spring Vacation Scheme 2027'), undefined);
  assert.equal(await asks(scheme, 'Spring Vacation Scheme 2027', scheme, 'Spring Vacation Scheme 2027'), 'sent');
  assert.equal(await asks(scheme, 'Spring Vacation Scheme 2027', scheme, 'Tell us about yourself'), 'sent', 'a step');
  // A campaign's number, in the address of each of its jobs.
  const at = (name) => `https://careers.acme.com/campaign/477124/${name}`;
  assert.equal(await asks(at('civil'), 'Graduate Civil Engineer', at('data'), 'Graduate Data Analyst'), undefined);
  assert.equal(await asks(at('civil'), 'Graduate Civil Engineer', at('civil'), 'Graduate Civil Engineer'), 'sent');
  // What a recruiter asks of you next, at the job's own number.
  const job = 'https://careers.acme.com/jobs/112233';
  assert.equal(
    await asks(`${job}/apply`, 'Software Intern', `${job}/questions`, 'Internship Questionnaire'),
    undefined,
  );
});

test('before: a surveyor’s application is no survey about one', async () => {
  const url = 'https://apply.acme.com/start';
  const { open } = over([was('Acme', 'Graduate Quantity Surveyor', url)]);
  assert.equal((await open({ url, company: 'Acme', role: 'Graduate Quantity Surveyor' }).ask())[0], 'sent');
  assert.equal(await open({ url, company: 'Acme', role: 'Candidate Survey' }).ask(), null);
});

test('before: an address all of an employer’s jobs share says nothing of which one it is', async () => {
  // HSBC's portal: only the names match, so it says which job it means…
  const url = 'https://apply.careers.hsbc.com/';
  const { open } = over([was('HSBC', 'Global Banking Internship', url)]);
  const first = open({ url, company: 'HSBC', role: 'Global Banking Internship 2027' });
  assert.match(
    (await first.ask())[1],
    /^You applied for Global Banking Internship at HSBC \(London\) on .* looks like/,
  );
  // …and “It’s a different role” is about this one, not about whatever is there next.
  await first.answer('other');
  assert.equal(await open({ url, company: 'HSBC', role: 'Global Banking Internship 2027' }).ask(), null);
  assert.equal((await open({ url, company: 'HSBC', role: 'Global Banking Internship' }).ask())[0], 'sent');
});

/** The gate itself, over a log of `apps`, for a tab at `page`: what it needs of the browser is made up. */
function onPage(apps, page, patch = {}) {
  const event = { addListener() {} };
  const profile = { id: 'p', name: 'Ada', data: {} };
  const kept = {};
  const store = {
    getHistory: async () => apps,
    getPast: async () => [],
    getActive: async () => ({ profile, all: { profiles: { p: profile }, order: ['p'] }, settings: {} }),
    updateHistory: async (change) => (apps = change(apps)),
  };
  const area = {
    get: async (key) => ({ [key]: kept[key] }),
    set: async (all) => void Object.assign(kept, all),
    remove: async (keys) => [].concat(keys).forEach((key) => delete kept[key]),
  };
  const deps = {
    api: {
      tabs: { get: async () => ({ id: 1, url: page.url, title: '' }), onUpdated: event, onRemoved: event },
      storage: { onChanged: event },
    },
    store,
    area: () => area,
    mine: async () => [],
    here: async () => page,
    readTrail: async () => [],
    drawn: async () => {},
    pageSays: async () => null,
    showToast: async () => {},
  };
  const own = typeof patch === 'function' ? patch({ store, area }) : patch;
  return before.create({ ...deps, ...own });
}

test('before: a storage that fails, reading or writing, never stops a fill', async () => {
  const page = { url: 'https://acme.com/jobs/10101' };
  const fails = async () => {
    throw new Error('Resource::kQuotaBytes quota exceeded');
  };
  const asks = (patch) => onPage([app('a', 20, page)], page, patch).ask(1, 'fill');
  const words = (await asks()).ask.text;
  assert.match(words, /^You applied to this on /);
  assert.equal(await asks(({ store }) => ({ store: { ...store, getHistory: fails } })), null);
  assert.equal((await asks(({ area }) => ({ area: () => ({ ...area, get: fails }) }))).ask.text, words);
  assert.deepEqual(
    await asks(({ area }) => ({ area: () => ({ ...area, set: fails }) })),
    { line: words },
    'filled, and said',
  );
});

test('before: one application is asked about once, also where the advert takes one a year', async () => {
  const page = { url: 'https://acme.com/jobs/10101', company: 'Acme', role: 'Operations Analyst' };
  const text = 'Please note that you can only apply to one vacancy per intake year.';
  const pageSays = async () => ({ before: null, closed: null, past: '', text });
  const once = onPage([app('a', 20, page)], page, { pageSays });
  assert.equal((await once.ask(1, 'fill')).ask.kind, 'sent');
  assert.equal((await once.answer(1, 'before-anyway')).go, true);
  assert.equal(await once.ask(1, 'fill'), null);
  // One sent for another of its roles is news.
  const other = app('b', 9, { url: 'https://acme.com/jobs/20202', role: 'Trading Intern' });
  const twice = onPage([app('a', 20, page), other], page, { pageSays });
  await twice.ask(1, 'fill');
  await twice.answer(1, 'before-anyway');
  assert.match((await twice.ask(1, 'fill')).ask.text, /You applied there for Trading Intern on /);
});

test('before: an answer is about the job it was given for, also where a site has one address for all its forms', async () => {
  const url = 'https://apply.careers.acme.com/';
  const page = { url, company: 'Acme', role: 'Operations Analyst' };
  const says = { before: { quote: 'You have already applied for this job' }, closed: null, past: '', text: '' };
  const g = onPage([], page, { pageSays: async () => says });
  const kind = async () => ((await g.ask(1, 'fill')) || { ask: {} }).ask.kind;
  assert.equal(await kind(), 'page');
  assert.equal((await g.view(1)).waiting, true);
  assert.deepEqual(await g.answer(1, 'before-anyway'), { ok: true, go: true });
  assert.equal(await kind(), undefined, 'not asked twice');
  page.role = 'Your application'; // its next step, which names no job
  assert.equal(await kind(), undefined);
  page.role = 'Trading Intern';
  assert.equal(await kind(), 'page', 'the next job there');
  page.role = 'Data Scientist';
  assert.equal(await g.view(1), null, 'a question about another job isn’t shown');
  assert.deepEqual(await g.answer(1, 'before-record'), { ok: false, go: false });
});

// Thirty events in any order, over the log as it is written: jobs opened, filled, sent, turned down, left for minutes or
// weeks, in three tabs at once. A seed that fails gives its own story back: `random(seed, console.log)`.
const AT = 'https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-94445556667';
const JOBS = [
  { url: `${AT}1`, company: 'Acme', role: 'Operations Analyst' },
  { url: `${AT}2`, company: 'Acme', role: 'Risk Analyst' },
  { url: 'https://job-boards.greenhouse.io/zenith/jobs/4412345', company: 'Zenith', role: 'Operations Analyst' },
];
async function random(seed, clock, say = () => {}) {
  let n = seed;
  /** The next number from 0 to `max` (mulberry32). */
  const dice = (max) => {
    let t = (n += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % max;
  };
  const open = new Map(); // the tabs: { id, url, company, role, job, own, filledAt }
  const mine = async (id) => (open.get(id).own ? [{ id: open.get(id).own, at: open.get(id).filledAt }] : []);
  const { store, g, tabs, here, change } = await gate('', { holds: mine });
  const jobOf = new Map(); // what each entry is of, by its id
  const first = new Map(); // when each was first sent
  const told = new Map(); // what was answered of each: 'id:kind' → when
  /** Is a question still one: answered never, or a week ago of one that is still being filled in? */
  const unanswered = ({ id, kind }, at = told.get(`${id}:${kind}`)) =>
    !at || (kind === 'filled' && Date.now() - at > 7 * DAY);
  const log = () => store.getHistory();
  const waiting = async (id) => (await globalThis.chrome.storage.session.get(`before:${id}`))[`before:${id}`];
  /** One press of Fill, its questions answered as the dice fall, and what it writes in the log. */
  async function fill(tab) {
    for (let again = 0; again < 4; again++) {
      const list = await log();
      const r = await g.ask(tab.id, 'fill');
      const q = await g.view(tab.id);
      say('fill', tab.id, tab.job, r ? (r.ask ? r.ask.text : r.line) : '');
      // The last one sent is asked about, until that is answered; not in the half hour after, where it was sent from.
      const [last] = list
        .filter((a) => jobOf.get(a.id) === tab.job && tracker.sentAt(a))
        .sort((a, b) => tracker.sentAt(b) - tracker.sentAt(a));
      const just = last && last.id === tab.own && Date.now() - tracker.sentAt(last) < 30 * 60e3;
      if (last && tracker.standing(last) === 'sent' && !just && !told.has(`${last.id}:sent`))
        assert.equal(r && r.ask && r.ask.kind, 'sent', 'asked about the one that was sent');
      if (!r || !r.ask) break;
      const kept = await waiting(tab.id);
      const { id, kind } = kept;
      assert.equal(q.waiting && q.text, r.ask.text, 'the popup has the question');
      assert.equal(jobOf.get(id), tab.job, 'about this job');
      assert.ok(unanswered(kept), `${kind}: asked once`);
      const word = { sent: ['anyway'], filled: ['sent', 'carry'] }[kind][dice(2)];
      if (!word) return; // (left as it is)
      const a = await g.answer(tab.id, `before-${word}`);
      say('answer', word);
      assert.ok(a.ok);
      told.set(`${id}:${kind}`, Date.now());
      if (!a.go) return;
      if (word === 'anyway') tab.anew = id;
    }
    const was = await log();
    const { profile } = await store.getActive();
    const page = here(tab.id, tab, profile.id);
    const { passed, anew, carry } = await g.went(tab.id, page);
    // (As applied-tabs.js has it: the one this tab was filling this morning, and hasn't seen sent.)
    const unsent = was.some((a) => a.id === tab.own && !tracker.sentAt(a));
    const sameTab = unsent && Date.now() - tab.filledAt < DAY / 4 ? tab.own : '';
    const made = await store.addHistory({ ...page, filled: 9, passed }, { sameTab, anew, carry });
    const old = was.find((a) => a.id === made.id);
    say('logged', made.id, old ? 'more of it' : 'new', made.again || '');
    if (!old) jobOf.set(made.id, tab.job);
    assert.equal(jobOf.get(made.id), tab.job, 'written on this job’s');
    if (tab.anew) {
      assert.ok(!old || !tracker.sentAt(old), '“Fill it anyway” leaves the one that was sent alone');
      assert.ok(made.again && jobOf.get(made.again) === tab.job, 'and says what it is a second go at');
    }
    Object.assign(tab, { own: made.id, filledAt: Date.now(), anew: '' });
  }
  for (let i = 0; i < 30; i++) {
    clock.tick(1000);
    const all = [...open.values()];
    const tab = all[dice(all.length || 1)];
    const does = tab ? dice(12) : 0;
    if (does < 2) {
      // Another job, in a new tab or in one of the three.
      const job = dice(3) % 2 ? dice(3) : 0;
      const id = all.length < 3 ? all.length + 1 : tab.id;
      const own = (open.get(id) || {}).job === job ? open.get(id) : {};
      open.set(id, { ...own, ...JOBS[job], id, job });
      say('open', id, job);
    } else if (does < 3) {
      Object.assign(tab, { url: `${JOBS[tab.job].url}/apply`, role: 'My Information' });
      say('its form', tab.id);
    } else if (does < 8) await fill(tab);
    else if (does < 10) {
      if (tab.own) await change('sent', tab.own);
      say('sent', tab.own);
    } else if (does < 11) {
      const sent = (await log()).filter((a) => tracker.standing(a) === 'sent');
      if (sent.length) await change('rejected', sent[dice(sent.length)].id);
      say('turned down');
    } else {
      const days = [0.02, 0.3, 2, 9, 30][dice(5)];
      clock.tick(days * DAY);
      say('later', days);
    }
    for (const t of open.values()) tabs.set(t.id, t);
    for (const a of await log()) {
      const at = tracker.sentAt(a);
      if (first.has(a.id)) assert.equal(at, first.get(a.id), 'the day it was sent stays');
      if (at) first.set(a.id, at);
    }
    // Nothing the popup says anywhere is a question about another job, or one that was answered.
    for (const t of open.values()) {
      const [v, q] = [await g.view(t.id), await waiting(t.id)];
      if (!v || !v.waiting) continue;
      assert.equal(jobOf.get(q.id), t.job, 'a question of this tab’s job');
      assert.ok(unanswered(q), 'and one nobody has answered');
    }
  }
}

test('before: whatever comes in whatever order, one question for one application, and no answer about another', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  for (let seed = 1; seed <= 24; seed++)
    await random(seed, t.mock.timers).catch((err) => {
      err.message = `seed ${seed}: ${err.message}`;
      throw err;
    });
});
