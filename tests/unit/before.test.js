'use strict';
// What is said before an application is begun (lib/before.js): the one thing said, by what is known; the words and the
// buttons; and that an answer holds. (On a real page, from every way of starting: tests/e2e/before.test.mjs.)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { load } = require('./helpers.js');

const JTF = load();
const LIB = path.join(__dirname, '..', '..', 'extension', 'lib');
for (const f of ['jobpage', 'tracker', 'again', 'employer', 'advert', 'signin', 'before'])
  require(path.join(LIB, `${f}.js`));
const { before, tracker } = JTF;

const DAY = 86400e3;
const NOW = Date.parse('2026-12-23T12:00:00Z');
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
    assert.equal(q.text, 'You applied to this on 3 December. Status: Applied.');
  }
  assert.deepEqual(said({ hit: hit(app('a', 20)) }, 'fill').buttons, [
    'See what I sent',
    'Fill it anyway',
    'It’s a different role',
  ]);
  assert.equal(said({ hit: hit(app('a', 20)) }, 'letter').buttons[1], 'Write it anyway');
});

test('before: matched by name alone, it says which job it means', () => {
  assert.equal(
    said({ hit: hit(app('a', 20), 'likely') }).text,
    'You applied for Operations Analyst at Acme on 3 December, and this looks like the same job. Status: Applied.',
  );
  assert.equal(said({ hit: hit(app('a', 20), 'maybe') }), null, 'half a match says nothing');
});

test('before: days as they are said', () => {
  assert.equal(before.dayWords(NOW - 3600e3, NOW), 'today');
  assert.equal(before.dayWords(ago(1), NOW), 'yesterday');
  assert.equal(before.dayWords(ago(400), NOW), 'on 18 November 2025');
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
      ['Carry on', 'Fix my profile'],
    ],
  );
  // A plain fill costs nothing: what doesn't fit is a line, and a closed page has no form.
  assert.equal(said({ said: { closed: f.said.closed } }, 'fill'), null);
  assert.equal(said({ fit: f.fit }, 'fill').stop, false);
});

test('before: an employer that takes one application a year', () => {
  const quote = 'You may only apply to one programme per recruitment cycle.';
  const spent = [{ app: app('a', 20), at: ago(20), role: 'Summer Analyst', state: 'sent' }];
  assert.equal(
    said({ limit: { n: 1, quote }, spent }).text,
    'The advert says: “You may only apply to one programme per recruitment cycle”. You applied there for Summer Analyst on 3 December.',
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

/** The gate itself, over a log of `apps`, for a tab at `page`: what it needs of the browser is made up. */
function gate(apps, page, patch = {}) {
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
  const asks = (patch) => gate([app('a', 20, page)], page, patch).ask(1, 'fill');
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
  const once = gate([app('a', 20, page)], page, { pageSays });
  assert.equal((await once.ask(1, 'fill')).ask.kind, 'sent');
  assert.equal((await once.answer(1, 'before-anyway')).go, true);
  assert.equal(await once.ask(1, 'fill'), null);
  // One sent for another of its roles is news.
  const other = app('b', 9, { url: 'https://acme.com/jobs/20202', role: 'Trading Intern' });
  const twice = gate([app('a', 20, page), other], page, { pageSays });
  await twice.ask(1, 'fill');
  await twice.answer(1, 'before-anyway');
  assert.match((await twice.ask(1, 'fill')).ask.text, /You applied there for Trading Intern on /);
});

test('before: an answer is about the job it was given for, also where a site has one address for all its forms', async () => {
  const url = 'https://apply.careers.acme.com/';
  const page = { url, company: 'Acme', role: 'Operations Analyst' };
  const says = { before: { quote: 'You have already applied for this job' }, closed: null, past: '', text: '' };
  const g = gate([], page, { pageSays: async () => says });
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
