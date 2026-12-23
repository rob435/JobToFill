'use strict';
// What is said before an application is begun (lib/before.js): the one thing said, by what is known; the words and the
// buttons; and that an answer holds. (On a real page, from every way of starting: tests/e2e/before.test.mjs.)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { load } = require('./helpers.js');

const JTF = load();
const LIB = path.join(__dirname, '..', '..', 'extension', 'lib');
for (const f of ['jobpage', 'tracker', 'again', 'before']) require(path.join(LIB, `${f}.js`));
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
});

test('before: the worst first, and one thing at a time', () => {
  const f = {
    hit: hit(app('a', 20)),
    said: { before: { quote: 'You have already applied.' }, closed: { quote: 'No longer accepting applications' } },
    fit: [{ text: 'It asks for a 2028 graduate.' }],
  };
  assert.equal(said(f, 'quick').kind, 'sent');
  assert.equal(said({ ...f, hit: null }, 'quick').kind, 'page');
  assert.equal(said({ ...f, hit: null, said: { closed: f.said.closed } }, 'quick').kind, 'closed');
  assert.equal(said({ fit: f.fit }, 'quick').text, 'It asks for a 2028 graduate.');
  // A plain fill costs nothing: what doesn't fit is a line, and a closed page has no form.
  assert.equal(said({ said: { closed: f.said.closed } }, 'fill'), null);
  assert.equal(said({ fit: f.fit }, 'fill').stop, false);
});

test('before: an employer that takes one application a year', () => {
  const limit = { n: 1, quote: 'You may only apply to one programme per recruitment cycle.' };
  const spent = [{ app: app('a', 20), at: ago(20), role: 'Summer Analyst', state: 'sent' }];
  const q = said({ limit, spent });
  assert.equal(
    q.text,
    'This employer says “You may only apply to one programme per recruitment cycle”. You applied there for Summer Analyst on 3 December.',
  );
  assert.equal(said({ limit: { ...limit, n: 3 }, spent }), null, 'three allowed, one spent');
  assert.equal(said({ limit, spent: [] }), null);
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
