/*
 * JobToFill — one date as a calendar file, which every calendar opens. Made here, downloaded, sent nowhere.
 *
 *   event({ title, at, ends, allDay, url, notes, uid, now }) → the text of an .ics file
 *
 * Times are in UTC, so a calendar shows them in whatever zone it is in; a date without a time is the whole day. `uid`:
 * what makes it the same event again (a calendar that opens the file twice updates the first), hashed, as it may be an
 * email's id. One reminder: a day before, or three hours before what is under two days away.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  const HOUR = 3600000;
  const DAY = 24 * HOUR;
  const LENGTH = 45 * 60000; // an interview whose end the email doesn't say

  const pad = (n) => String(n).padStart(2, '0');
  /** A moment in UTC: "20261204T235900Z". */
  const stamp = (t) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, '');
  /** A day as the person's own calendar has it, `n` days on: "20261204". */
  const dayOf = (t, n = 0) => {
    const d = new Date(t);
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
    return `${day.getFullYear()}${pad(day.getMonth() + 1)}${pad(day.getDate())}`;
  };

  /** Text as a property's value: its commas, semicolons, backslashes and line ends escaped, no control characters. */
  const text = (s) =>
    String(s == null ? '' : s)
      .replace(/\r\n?/g, '\n')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ')
      .replace(/[\\;,]/g, '\\$&')
      .replace(/\n/g, '\\n');

  const octets = (c) => {
    const n = c.codePointAt(0);
    return n < 0x80 ? 1 : n < 0x800 ? 2 : n < 0x10000 ? 3 : 4;
  };
  /** A line folded so that none is over 75 octets, never inside a character ("é" is two of them). */
  function fold(line) {
    let out = '';
    let used = 0;
    for (const c of line) {
      if (used + octets(c) > 75) {
        out += '\r\n ';
        used = 1;
      }
      out += c;
      used += octets(c);
    }
    return out;
  }

  /** A short name for a string, the same every time (FNV-1a, twice over): an id that gives nothing away. */
  function hash(s) {
    const run = (seed) => {
      let h = seed;
      for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
      return (h >>> 0).toString(16).padStart(8, '0');
    };
    return run(0x811c9dc5) + run(0x1b873593);
  }

  /** How long before it to remind, as a calendar writes it: "-P1D", "-PT3H", or '' when it is too soon for either. */
  function alarm(at, allDay, now) {
    // A day begins at midnight: remind at nine the morning before, or that morning.
    if (allDay) {
      const midnight = new Date(at).setHours(0, 0, 0, 0);
      return now < midnight - 15 * HOUR ? '-PT15H' : now < midnight + 9 * HOUR ? 'PT9H' : '';
    }
    if (at - now >= 2 * DAY) return '-P1D';
    return at - now > 3 * HOUR ? '-PT3H' : '';
  }

  function event({ title, at, ends = 0, allDay = false, url = '', notes = '', uid = '', now = Date.now() }) {
    const remind = alarm(at, allDay, now);
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//JobToFill//Applications//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:${hash(String(uid || `${title} ${at}`))}@jobtofill`,
      `DTSTAMP:${stamp(now)}`,
      // A later file for the same event replaces the earlier: calendars go by this number.
      `SEQUENCE:${Math.max(0, Math.floor((now - Date.UTC(2026, 0, 1)) / 60000))}`,
      ...(allDay
        ? [`DTSTART;VALUE=DATE:${dayOf(at)}`, `DTEND;VALUE=DATE:${dayOf(at, 1)}`, 'TRANSP:TRANSPARENT']
        : [`DTSTART:${stamp(at)}`, `DTEND:${stamp(ends > at ? ends : at + LENGTH)}`]),
      `SUMMARY:${text(title)}`,
      notes && `DESCRIPTION:${text(notes)}`,
      /^https:\/\/\S+$/.test(url || '') && `URL:${url}`,
      ...(remind
        ? ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(title)}`, `TRIGGER:${remind}`, 'END:VALARM']
        : []),
      'END:VEVENT',
      'END:VCALENDAR',
    ];
    return lines
      .filter(Boolean)
      .map((line) => `${fold(line)}\r\n`)
      .join('');
  }

  JTF.ics = { event };
  if (typeof module === 'object' && module.exports) module.exports = JTF.ics;
})(typeof globalThis !== 'undefined' ? globalThis : this);
