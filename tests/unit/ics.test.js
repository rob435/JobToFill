'use strict';
// A date as a calendar file, read back the way a calendar reads it.
const test = require('node:test');
const assert = require('node:assert/strict');
const ics = require('../../extension/lib/ics.js');

const NOW = Date.UTC(2026, 11, 1, 10, 12);
const AT = Date.UTC(2026, 11, 4, 23, 59);

/** The file's properties, unfolded and unescaped: { SUMMARY: '…', 'DTSTART;VALUE=DATE': '…' }. */
function parse(text) {
  assert.ok(text.endsWith('\r\n') && !/[^\r]\n/.test(text), 'every line ends with CRLF');
  for (const line of text.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, `${Buffer.byteLength(line)} octets`);
  const out = {};
  for (const line of text.replace(/\r\n /g, '').trim().split('\r\n')) {
    const [, name, value] = line.match(/^([^:]+):(.*)$/);
    if (!(name in out)) out[name] = value.replace(/\\([\\;,n])/g, (m, c) => (c === 'n' ? '\n' : c));
  }
  return out;
}

test('ics: a time in UTC, forty-five minutes when nothing says how long, a reminder the day before', () => {
  const r = parse(ics.event({ title: 'Interview with IMC', at: AT, uid: 'm1', now: NOW, url: 'https://zoom.us/j/1' }));
  assert.equal(r.DTSTART, '20261204T235900Z');
  assert.equal(r.DTEND, '20261205T004400Z');
  assert.equal(r.DTSTAMP, '20261201T101200Z');
  assert.equal(r.SUMMARY, 'Interview with IMC');
  assert.equal(r.URL, 'https://zoom.us/j/1');
  assert.equal(r.TRIGGER, '-P1D');
  assert.equal(parse(ics.event({ title: 'x', at: AT, ends: AT + 90 * 60000, now: NOW })).DTEND, '20261205T012900Z');
});

test('ics: under two days away it reminds three hours before, and not at all once that has gone', () => {
  const trigger = (now) => parse(ics.event({ title: 'x', at: AT, now })).TRIGGER;
  assert.equal(trigger(AT - 47 * 3600000), '-PT3H');
  assert.equal(trigger(AT - 2 * 3600000), undefined);
});

test('ics: a date without a time is the whole day, in the person’s own calendar', () => {
  const at = new Date(2026, 11, 31, 12).getTime();
  const r = parse(ics.event({ title: 'Test due', at, allDay: true, now: NOW }));
  assert.equal(r['DTSTART;VALUE=DATE'], '20261231');
  assert.equal(r['DTEND;VALUE=DATE'], '20270101');
  assert.equal(r.DTSTART, undefined);
  assert.equal(r.TRIGGER, '-PT15H');
});

test('ics: long lines are folded by octets, never inside a character; commas and lines are escaped', () => {
  const title = `Café Société Générale; ${'é'.repeat(80)}, the test 🧮${'🧮'.repeat(30)}`;
  const notes = 'Please complete it by 4 December, 23:59; no later.\nPath C:\\tests\r\nBEGIN:VEVENT';
  const text = ics.event({ title, notes, at: AT, now: NOW });
  const r = parse(text);
  assert.equal(r.SUMMARY, title);
  assert.equal(r.DESCRIPTION, 'Please complete it by 4 December, 23:59; no later.\nPath C:\\tests\nBEGIN:VEVENT');
  assert.equal(text.match(/^BEGIN:VEVENT/gm).length, 1, 'nothing in an email starts an event of its own');
});

test('ics: the same date is the same event again, a later file the newer one; its id gives nothing away', () => {
  const at = (uid, now) => parse(ics.event({ title: 'x', at: AT, uid, now }));
  assert.equal(at('19abc@mail', NOW).UID, at('19abc@mail', NOW + 3600000).UID);
  assert.notEqual(at('19abc@mail', NOW).UID, at('19abd@mail', NOW).UID);
  assert.ok(+at('m', NOW + 3600000).SEQUENCE > +at('m', NOW).SEQUENCE);
  assert.ok(!ics.event({ title: 'x', at: AT, uid: '19abc@mail', now: NOW }).includes('19abc'));
  assert.equal(parse(ics.event({ title: 'x', at: AT, now: NOW, url: 'javascript:alert(1)' })).URL, undefined);
});
