/*
 * JobToFill — the dates an employer's email gives, and the link to the test or the call.
 *
 *   read({ kind, subject, text, html, sentAt, from, employer, now })
 *       → { at, ends, allDay, approx, words, quote, ask: [{ at, ends, allDay, approx, quote }], link, mail } or null
 *
 * `kind`: 'test' and 'offer' (by when it is due), or 'interview' (when it is). `text`: the email as tracker.plainText
 * gives it; `html`: its body, for the links; `employer`: what tracker.employerOf says of the application it is about,
 * whose own site a link may be on. `at` is a moment; with `allDay` only its day was given and `at` is noon of it (still
 * that day wherever it is read), to be taken as the end of the day. `approx`: worked out from "within 5 days".
 * `words`: how the email put a date that had to be worked out, or that could be two ("4/12/2026"). `ask`: it could be
 * any of these and nothing in the email settles it (then `at` is 0): never picked, always asked. `quote`: the sentence
 * it came from. `link`: '' unless it passes every rule of linkOf(); `mail`: there is one in the email all the same.
 *
 * A wrong date is worse than none. So a date counts only where the words right around it say it is the one ("due",
 * "expires", "complete … by"; "your interview is on"), never where they speak of something else ("we'll be in touch by",
 * "you applied on", "the internship starts on"). Pure: nothing is stored or fetched, and the clock is what it is given.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  const HOUR = 3600000;
  const DAY = 24 * HOUR;
  const QUOTE = 240;
  const AHEAD = 366; // a date further off than this is no test's or interview's
  const UNSAID = 270; // without a year, one this far ahead was the one just gone ("you applied on 3 December")
  const CHOICES = 4; // more dates than this are a timetable, not a question

  const flat = (s) =>
    String(s == null ? '' : s)
      .replace(/\s+/g, ' ')
      .trim();
  const any = (...res) => new RegExp(res.map((r) => (r instanceof RegExp ? r.source : r)).join('|'), 'i');

  /* ----------------------------------------------------------------- days */

  // A day is { y, m, d }, the month from 0. Built on the calendar, never by adding hours: the clocks change.
  const ms = (day, h = 12, min = 0) => new Date(day.y, day.m, day.d, h, min).getTime();
  const dayAt = (t) => {
    const d = new Date(t);
    return { y: d.getFullYear(), m: d.getMonth(), d: d.getDate() };
  };
  const plus = (day, n) => dayAt(ms({ ...day, d: day.d + n }));
  const ahead = (day, sent) => Math.round((ms(day) - ms(dayAt(sent))) / DAY);
  const weekday = (day) => new Date(ms(day)).getDay();
  const sameDay = (a, b) => ms(a) === ms(b);
  const real = (y, m, d) => {
    const t = new Date(y, m, d);
    return m >= 0 && t.getMonth() === m && t.getDate() === d ? { y, m, d } : null;
  };

  /** The day `d` of the month `m` an email sent at `sent` means: with no year, the next one, unless that is far off. */
  function dayOf(d, m, y, sent) {
    if (y) return real(+y < 100 ? 2000 + +y : +y, m, +d);
    const { y: year } = dayAt(sent);
    const day = [real(year, m, +d), real(year + 1, m, +d)].find((x) => x && ahead(x, sent) >= 0);
    return day && ahead(day, sent) <= UNSAID ? day : null;
  }

  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const nameIn = (list, s) => list.indexOf(String(s).slice(0, 3).toLowerCase());
  const MONTH =
    '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?';
  const WEEKDAY =
    '(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\\b';
  const ON = `(?:\\b${WEEKDAY}\\.?,?\\s+(?:the\\s+)?)?`; // "Friday, …", "Friday the …"
  const NTH = '(\\d{1,2})(?:\\s?(?:st|nd|rd|th))?';
  const YEAR = "(?:[\\s,]+(20\\d\\d)\\b|[\\s-]*['’](\\d\\d)\\b|-(20\\d\\d|\\d\\d)\\b)?";
  const g = (s) => new RegExp(s, 'gi');

  /* ---------------------------------------------------------------- times */

  // The zones an email names. `off`: minutes from UTC, `tz`: the place whose clocks it is; one with both holds only
  // while that place's clocks say so ("BST" in December, "EST" in July are slips). Any other is unknown.
  const ZONES = [
    [
      /^(?:GMT|UTC)\s?([+−-])\s?(\d{1,2})(?::?(\d{2}))?(?!\d)/i,
      (m) => ({ off: sign(m[1]) * (m[2] * 60 + +(m[3] || 0)) }),
    ],
    [/^(\+)\s?(\d{2}):?(\d{2})(?!\d)/, (m) => ({ off: m[2] * 60 + +m[3] })],
    [/^(?:UTC|Coordinated Universal Time)\b/i, { off: 0 }],
    [/^(?:GMT\s?\/\s?BST|BST\s?\/\s?GMT)\b/i, { tz: 'Europe/London' }],
    [/^(?:GMT|Greenwich Mean Time)\b/i, { tz: 'Europe/London', off: 0, gmt: true }],
    [/^(?:BST|British Summer Time)\b/i, { tz: 'Europe/London', off: 60 }],
    [/^(?:UK|London|British)\b(?:\s(?:local\s)?time)?/i, { tz: 'Europe/London' }],
    [/^(?:CEST|Central European Summer Time)\b/i, { tz: 'Europe/Paris', off: 120 }],
    [/^(?:CET|Central European (?:Standard )?Time)\b/i, { tz: 'Europe/Paris', off: 60 }],
    [/^(?:EST|Eastern Standard Time)\b/, { tz: 'America/New_York', off: -300 }],
    [/^(?:EDT|Eastern Daylight Time)\b/, { tz: 'America/New_York', off: -240 }],
    [/^(?:ET\b|(?:US )?Eastern\b(?: Time)?|New York(?: local)? time\b)/, { tz: 'America/New_York' }],
    [/^(?:(?:your|(?:the )?candidate['’]?s?['’]?)\s)?(?:own\s)?(?:local time|time ?zone)\b|^your time\b/i, {}],
    [/^(?!(?:AT|TEST|NOT|BUT|SAT|LET|GET)\b)(?:[A-Z]{1,4}T|MSK|WIB)\b/, { unknown: true }],
    [/^[A-Z][a-z]+(?: [A-Z][a-z]+)?(?: [Ss]tandard| [Dd]aylight| [Ss]ummer| local)? [Tt]ime\b/, { unknown: true }],
  ];
  const sign = (s) => (s === '+' ? 1 : -1);

  /** The zone at the start of `s` ("(GMT)", " CET,"), and how much of it that took; null when there is none. */
  function zoneAt(s) {
    const open = s.match(/^\s*[([]?\s*/)[0].length;
    for (const [re, zone] of ZONES) {
      const m = s.slice(open).match(re);
      if (m) return { ...(typeof zone === 'function' ? zone(m) : zone), length: open + m[0].length };
    }
    return null;
  }

  /** How far a place's clocks are from UTC at a moment, in minutes. */
  function offsetAt(tz, t) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    }).formatToParts(new Date(t));
    const of = (type) => +parts.find((p) => p.type === type).value;
    return Math.round(
      (Date.UTC(of('year'), of('month') - 1, of('day'), of('hour'), of('minute')) - Math.floor(t / 60000) * 60000) /
        60000,
    );
  }

  /**
   * The moment a day and a time in a zone are, or null when the zone can't be trusted: unknown ("IST" is India's, Israel's
   * and Ireland's), or not in force that day ("5pm EST" in July). A person in Britain writes "GMT" all summer for the time
   * on their clock; a testing system means it. No zone: the person's own.
   */
  function moment(day, { h, min }, zone, uk) {
    if (!zone || (zone.off == null && !zone.tz && !zone.unknown)) return ms(day, h, min);
    if (zone.unknown) return null;
    const utc = Date.UTC(day.y, day.m, day.d, h, min);
    if (!zone.tz) return utc - zone.off * 60000;
    const near = utc - offsetAt(zone.tz, utc) * 60000;
    const at = utc - offsetAt(zone.tz, near) * 60000;
    if (zone.off == null || offsetAt(zone.tz, at) === zone.off) return at;
    return zone.gmt && !uk ? utc : null;
  }

  const TO = '\\s*(?:-|–|—|\\bto\\b|\\band\\b|\\buntil\\b|\\btill\\b)\\s*';
  const CLOCK = '(\\d{1,2})(?:([:.])(\\d{2})(?::\\d{2})?)?(?:\\s?([ap])\\.?m\\b\\.?)?';
  const TIMES = [
    g(`(?<![\\w:./£$€#-])${CLOCK}(?:${TO}${CLOCK})?(?![\\w:/%]|\\.\\d)`),
    g('(?<![\\w:./£$€#-])([01]\\d|2[0-3])([0-5]\\d)\\s?(?:hrs|hours)\\b'),
    g('\\b(midnight|noon|midday)\\b'),
  ];

  /** An hour and minutes as written, on the 24-hour clock: { h, min, sure }, or null. */
  function clock(hour, minute, half) {
    let h = +hour;
    const min = +(minute || 0);
    if (h > 24 || min > 59 || (h === 24 && min)) return null;
    if (half && h <= 12) h = (h % 12) + (/p/i.test(half) ? 12 : 0);
    // "at 2:30" with neither am nor pm could be either; "02:30", "9:30" and "14:30" say.
    return { h, min, sure: !!half || h >= 8 || h === 0 || hour.length === 2 };
  }

  /** The times in a sentence, each { i, end, h, min, sure, to, zone }: "2–3pm (GMT)", "23:59", "midnight". */
  function times(s) {
    const out = [];
    for (const m of s.matchAll(TIMES[0])) {
      const [, h1, dot1, m1, half1, h2, dot2, m2, half2] = m;
      const pair = h2 && (half2 || m2) && (m1 || half1 || half2 || m2);
      let [a, b] = [clock(h1, m1, half1 || (pair && half2)), pair ? clock(h2, m2, half2 || half1) : null];
      if (!a || !(m1 || half1 || (pair && b))) continue;
      // "11–1pm" starts in the morning, "11am–1:00" ends after noon.
      if (b && !half1 && half2 && a.h > b.h) a = clock(h1, m1, 'a');
      if (b && half1 && !half2 && b.h < a.h) b = clock(h2, m2, 'p');
      const alone = !b && h2 ? m[0].search(new RegExp(TO + '\\d{1,2}[^\\d]*$', 'i')) : -1;
      const end = m.index + (alone > 0 ? alone : m[0].length);
      const dotted = (dot1 === '.' && !half1 && !half2) || (dot2 === '.' && !half2);
      out.push({ i: m.index, end, ...a, sure: a.sure && (!b || b.sure), to: b, dotted });
    }
    for (const m of s.matchAll(TIMES[1]))
      out.push({ i: m.index, end: m.index + m[0].length, ...clock(m[1], m[2]), sure: true });
    // Midnight is the end of the day it is said of.
    for (const m of s.matchAll(TIMES[2]))
      out.push({
        i: m.index,
        end: m.index + m[0].length,
        ...(/midnight/i.test(m[0]) ? { h: 23, min: 59, night: true } : { h: 12, min: 0 }),
        sure: true,
      });
    out.sort((x, y) => x.i - y.i);
    for (const t of out) {
      const zone = zoneAt(s.slice(t.end));
      if (zone) Object.assign(t, { zone, end: t.end + zone.length });
    }
    // "17:00 GMT / 18:00 CET": one moment said twice.
    return out.filter((t, k) => {
      const before = out[k - 1];
      if (!before || !before.zone || !t.zone || !/^[\s)\],/|(=–-]*(?:or\s)?$/.test(s.slice(before.end, t.i)))
        return true;
      before.also = [...(before.also || []), t];
      before.end = t.end;
      return false;
    });
  }

  /* ------------------------------------------------------- dates in words */

  const NUMBERS = {
    ...{ a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 },
    ...{ fourteen: 14, 'twenty four': 24, 'forty eight': 48, 'seventy two': 72 },
  };
  const COUNT =
    '((?:[a-z]+\\s*\\(\\s*\\d{1,3}\\s*\\))|\\d{1,3}|an?|one|two|three|four|five|six|seven|eight|nine|ten|fourteen|twenty[\\s-]four|forty[\\s-]eight|seventy[\\s-]two)';
  const SPAN = `${COUNT}[\\s-]*(working|business|calendar|full)?[\\s-]*(days?|hours?|hrs?|weeks?)\\b`;
  // "within 5 days", "in the next 48 hours", "expires in 3 days", "valid for 7 days", "you have 5 days", "2 days left".
  const SPANS = [
    g(`\\bwithin\\s+(?:the\\s+)?(?:next\\s+|following\\s+)?${SPAN}`),
    g(`\\b(?:in|over|during)\\s+the\\s+(?:next|coming|following)\\s+${SPAN}`),
    g(`\\b(?:expir\\w+|due|clos(?:es?|ing)|ends?)\\b[^.\\d]{0,20}?\\b(?:in|after)\\s+${SPAN}`),
    g(`\\b(?:expir\\w+|valid|active|open|available|accessible|live)\\s+(?:for\\s+)?(?:the\\s+next\\s+)?${SPAN}`),
    g(
      `\\byou\\s+(?:(?:will|now|still|only|both)\\s+)*have\\s+(?:(?:only|just|up\\s+to|a\\s+further|another|a|until)\\s+)*?${SPAN}`,
    ),
    g(`\\b${SPAN}\\s+(?:left|remaining)\\b`),
    g(`\\b${SPAN}\\s+to\\s+(?:complete|finish|submit|take|start|begin|sit|do|respond|reply|accept|decide)\\b`),
  ];
  // What a count of days may run from: the email. "Within 48 hours of starting" is how long the test takes.
  const FROM_EMAIL =
    /^\s*,?\s*(?:of|from|after|following|upon|on)\s+(?:receipt|receiving|getting|today|now|this|being (?:sent|invited)|your invit\w+|the (?:e-?mail|invit\w+|message)|the (?:date|day|time|moment|receipt)(?: and time)? (?:of (?:this|receipt|the (?:e-?mail|invit\w+))|you (?:receive|got)\w*|(?:it|this) (?:was|is) sent))/i;
  const STARTING = '(?:start|begin|beg[au]n|open|launch|click|activat|access|log)\\w*';
  const ONCE = any(`\\b(?:once|after|when|as soon as|from when|if)\\b[^.]{0,40}\\b${STARTING}`);

  /** The moment "within 5 days" of an email sent then runs out: { at, words }, or null when it is no such count. */
  function spanOf(m, s, sent) {
    const [count, working, unit] = m.slice(1);
    const [before, after] = [s.slice(0, m.index), s.slice(m.index + m[0].length)];
    if (/^\s*,?\s*(?:of|from|after|following|upon)\b/i.test(after) && !FROM_EMAIL.test(after)) return null;
    if (/^\s*(?:a|per|each) (?:week|month|year)\b|^\s*(?:notice|holiday)/i.test(after)) return null;
    if (ONCE.test(before) || any(`^[^.]{0,20}\\b(?:once|after|when|as soon as)\\b[^.]{0,20}\\b${STARTING}`).test(after))
      return null;
    const n = +(count.match(/\d+/) || [])[0] || NUMBERS[count.toLowerCase().replace(/[\s-]+/g, ' ')] || 0;
    if (!n || n > 200) return null;
    // "within 5 days"; of "you have 5 working days to complete", the days.
    const from = m[0].search(/\b(?:within|in|over|during|after|for)\b/i);
    const words = flat(from < 0 ? m[0].slice(m[0].indexOf(count), m[0].indexOf(unit) + unit.length) : m[0].slice(from));
    if (/^h/i.test(unit)) {
      // Under a day it is how long the test takes, unless it says that is what is left.
      if (n < 24 && !/expir|due|clos|ends?\b|left|remaining/i.test(m[0])) return null;
      return { at: sent + n * HOUR, words };
    }
    const start = new Date(sent);
    let day = dayAt(sent);
    if (/working|business/i.test(working || ''))
      for (let k = 0; k < n;) if (![0, 6].includes(weekday((day = plus(day, 1))))) k++;
    if (!/working|business/i.test(working || '')) day = plus(day, /^w/i.test(unit) ? n * 7 : n);
    return { at: ms(day, start.getHours(), start.getMinutes()), words };
  }

  /** The days a weekday can mean, from the day of the email: "next Friday" on a Tuesday is this week's or the one after. */
  function weekdays(wd, { mod = '', week = '', nth = 0 }, sent) {
    const today = dayAt(sent);
    const n = (wd - weekday(today) + 7) % 7;
    const [here, there] = [weekday(today), wd].map((x) => (x + 6) % 7); // from Monday
    if (nth) {
      // "Friday 4th", with no month.
      for (let k = n; k < 60; k += 7) if (plus(today, k).d === nth) return { options: [plus(today, k)] };
      return { options: [] };
    }
    if (/next/i.test(week)) return { options: [plus(today, 7 - here + there)] };
    if (/next/i.test(mod) && n && there > here) return { options: [plus(today, n), plus(today, n + 7)] };
    if (/this/i.test(mod + week) && !n) return { options: [today, plus(today, 7)] };
    // "You have until Friday", sent on a Friday.
    return n ? { options: [plus(today, n)] } : { options: [plus(today, 7)], again: today, approx: true };
  }

  // What stands right before a weekday that is a date of its own, and not one of a list ("open Monday to Friday").
  const TOWARDS =
    /(?:\b(?:by|before|until|till?|on|for|than|due|is|expires?|closes?|deadline|day|business|play|cob|eod|eob|noon|midnight|of|at|from|[ap]m|when|date)\b|\d|:|\))[\s,:]*(?:the\s+)?$/i;

  /**
   * Every date in a sentence, in order: { i, end, options (the days it can be, none when it is past or no day), words,
   * approx, at (a moment worked out), time (an ISO time) }. `joined`: written with the one before it ("7 and 8 December");
   * `first`: the start of a stretch whose end comes next ("1–4 December"). `uk`: is the sender British, for "4/12"?
   */
  function dates(s, sent, uk) {
    const out = [];
    const add = (m, found, span = {}) => {
      const at = { i: m.index, end: m.index + m[0].trimEnd().length, ...span };
      if (out.some((o) => o.i < at.end && at.i < o.end)) return;
      out.push({ ...at, words: flat(s.slice(at.i, at.end)).replace(/[.,]$/, ''), options: [], ...found });
    };
    const settle = (options, wd) => {
      const days = options.filter(Boolean).filter((d, i, all) => all.findIndex((x) => sameDay(x, d)) === i);
      if (!wd || !days.length) return { options: days };
      const w = nameIn(WEEKDAYS, wd);
      const right = days.filter((d) => weekday(d) === w);
      // "Thursday 4 December", when the 4th is a Friday: it is one or the other.
      const near =
        days.length === 1 && [-3, -2, -1, 1, 2, 3].map((n) => plus(days[0], n)).find((d) => weekday(d) === w);
      return { options: right.length ? right : near ? [days[0], near] : [] };
    };
    const month = (word) => (word === 'may' ? -1 : nameIn(MONTHS, word)); // "only 5 may attend"

    for (const m of s.matchAll(
      g(
        `${ON}\\b(20\\d\\d)[-/.](\\d{1,2})[-/.](\\d{1,2})(?!\\d)(?:T(\\d\\d):(\\d\\d)(?::\\d\\d(?:\\.\\d+)?)?(Z|[+-]\\d\\d:?\\d\\d)?)?`,
      ),
    )) {
      const off = m[7] && (m[7].match(/^([+-])(\d\d):?(\d\d)$/) || [0, '+', 0, 0]);
      const zone = off ? { off: sign(off[1]) * (off[2] * 60 + +off[3]) } : null;
      add(m, {
        ...settle([real(+m[2], m[3] - 1, +m[4])], m[1]),
        ...(m[5] ? { time: { h: +m[5], min: +m[6], sure: true, zone } } : {}),
      });
    }
    for (const m of s.matchAll(
      g(`${ON}(?<![\\d.:/-])(\\d{1,2})([/.-])(\\d{1,2})\\3(20\\d\\d|\\d\\d)(?![\\d]|[/.-]\\d)`),
    ))
      add(m, settle(numeric(+m[2], +m[4], m[5], m[3], sent, uk), m[1]));
    for (const m of s.matchAll(
      g(`(?<![\\d.:/-])${NTH}\\s*(-|–|—|to|until|till|and|or|&)\\s*${ON}${NTH}\\s+(?:of\\s+)?${MONTH}${YEAR}`),
    )) {
      const [y, mm] = [m[6] || m[7] || m[8], month(m[5])];
      const range = !/and|or|&/i.test(m[2]) || /\bbetween\s*$/i.test(s.slice(0, m.index));
      const cut = m.index + m[0].indexOf(m[2], m[1].length);
      if (mm < 0) continue;
      add(m, { ...settle([dayOf(m[1], mm, y, sent)]), first: range }, { end: cut });
      add(m, { ...settle([dayOf(m[4], mm, y, sent)], m[3]), joined: true }, { i: cut + m[2].length });
    }
    for (const m of s.matchAll(g(`${ON}(?<![\\d.:/-])${NTH}(?:\\s+of)?[\\s-]+${MONTH}${YEAR}`)))
      if (month(m[3]) >= 0) add(m, settle([dayOf(m[2], month(m[3]), m[4] || m[5] || m[6], sent)], m[1]));
    for (const m of s.matchAll(
      g(
        `${ON}\\b${MONTH}\\s+${NTH}\\b(?![:.]\\d|\\s?[ap]\\.?m\\b)(?:\\s*(-|–|—|to|and|or|&)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\b(?![:.]\\d|\\s?[ap]\\.?m\\b))?(?:,?\\s+(20\\d\\d)\\b)?`,
      ),
    )) {
      if (month(m[2]) < 0) continue;
      const day = (d) => dayOf(d, month(m[2]), m[6], sent);
      if (!m[5]) add(m, settle([day(m[3])], m[1]));
      else {
        const cut = m.index + m[0].lastIndexOf(m[4]);
        const range = !/and|or|&/i.test(m[4]) || /\bbetween\s*$/i.test(s.slice(0, m.index));
        add(m, { ...settle([day(m[3])], m[1]), first: range }, { end: cut });
        add(m, { ...settle([day(m[5])]), joined: true }, { i: cut + m[4].length });
      }
    }
    // "by 4/12": a day and a month only where something is due then; "24/7" is neither.
    for (const m of s.matchAll(
      g(`(?<=\\b(?:by|before|until|till|on|due|deadline):?\\s{1,2})${ON}(\\d{1,2})/(\\d{1,2})(?![\\d/])`),
    ))
      if (m[2] + m[3] !== '247') add(m, settle(numeric(+m[2], +m[3], '', '/', sent, uk), m[1]));
    for (const m of s.matchAll(
      g(
        `(?:\\b(this(?:\\s+coming)?|next|coming|following)\\s+)?\\b${WEEKDAY}(?:\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)\\b)?(?:,?\\s+(?:of\\s+)?(next|this)\\s+week\\b)?`,
      ),
    )) {
      const [, mod, wd, nth, week] = m;
      const short = !/day$/i.test(wd) && !/^[A-Z][a-z]/.test(wd); // "sat", "sun", "SAT"
      if (short || (!mod && !TOWARDS.test(s.slice(0, m.index)))) continue;
      if (/^\s*(?:-|–|to|through|and|or|\/|&)\s*(?:mon|tue|wed|thu|fri|sat|sun)/i.test(s.slice(m.index + m[0].length)))
        continue;
      if (/(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\s*(?:-|–|to|through|and|or|\/|&)\s*$/i.test(s.slice(0, m.index)))
        continue;
      add(m, { ...weekdays(nameIn(WEEKDAYS, wd), { mod, week, nth: +nth || 0 }, sent), named: true });
    }
    for (const m of s.matchAll(/\b(today|tonight|tomorrow)\b/gi))
      add(m, { options: [plus(dayAt(sent), /tomorrow/i.test(m[0]) ? 1 : 0)], near: true });
    for (const re of SPANS)
      for (const m of s.matchAll(re)) {
        const span = spanOf(m, s, sent);
        if (span) add(m, { ...span, approx: true });
      }
    out.sort((x, y) => x.i - y.i);
    // "Next Wednesday (9 December)", "Friday, the 4th of December": the date says which.
    for (const a of out.filter((x) => x.named)) {
      const beside = (x) =>
        x.i >= a.end ? /^[\s,(–-]*$/.test(s.slice(a.end, x.i)) : /^\s*\(\s*$/.test(s.slice(x.end, a.i));
      const b = out.find((x) => x !== a && !x.at && x.options.length && beside(x));
      if (!b || !a.options.length) continue;
      const right = b.options.filter((d) => weekday(d) === weekday(a.options[0]));
      b.options = right.length ? right : [...b.options, a.options[0]];
      Object.assign(b, { i: Math.min(a.i, b.i), end: Math.max(a.end, b.end) });
      out.splice(out.indexOf(a), 1);
    }
    // "from 1 December to 4 December", "between Monday 7 and Friday 11 December".
    out.forEach((b, k) => {
      const a = out[k - 1];
      if (!a || b.joined || a.at || b.at) return;
      const between = s.slice(a.end, b.i);
      const words =
        /^(?:[\s,\d:.()]|(?:[ap]m|gmt|bst|on|at|the)\b)*(?:-|–|—|\bto\b|\buntil\b|\btill\b|\bthrough\b)(?:[\s,\d:.()]|(?:[ap]m|gmt|bst|on|at|the)\b)*$/i;
      if (
        words.test(between) ||
        (/^[\s,\d:.]*(?:[ap]m\s*)?and\b(?:[\s,\d:.]|(?:[ap]m|on|the)\b)*$/i.test(between) &&
          /\bbetween\b[\s\w:.]{0,16}$/i.test(s.slice(0, a.i)))
      )
        Object.assign(a, { first: true }) && (b.joined = true);
    });
    return out;
  }

  /**
   * "4/12/2026": the day first, unless only the other way round is a day. An email from outside Britain may mean either:
   * both, when both could still come (one before the email can't be meant). With dots the day is first everywhere.
   */
  function numeric(a, b, y, mark, sent, uk) {
    const [first, second] = [dayOf(a, b - 1, y, sent), dayOf(b, a - 1, y, sent)];
    if (mark === '.' || uk || !second || a === b) return [first || (mark === '.' ? null : second)];
    // (With no year, one that is months off isn't meant beside one that is weeks off.)
    const near = [first, second].filter((d) => d && ahead(d, sent) >= 0 && ahead(d, sent) <= (y ? AHEAD : 90));
    const could = near.length ? near : [first, second].filter((d) => d && ahead(d, sent) >= 0);
    return could.length ? could : [first];
  }

  /* --------------------------------------------- what a date belongs to */

  // Promises and news of the employer's own: "we'll be in touch by", "you will hear from us", "results are due".
  const THEIRS = any(
    /\b(?:we|i|our (?:\w+ ){0,2}team|the (?:\w+ ){0,2}team|a (?:member|recruiter)\b[^.,]{0,30}|someone|recruiters?)(?:['’]ll| will| aim to| hope to| plan to| intend to| expect to| are (?:aiming|hoping|planning|looking) to| should| may| might| try to| endeavou?r to| would (?:hope|aim|expect) to)\b[^.]{0,30}?\b(?:be in touch|get|contact|reach|review|let you|respond|reply|update|come|decide|inform|notify|announce|share|send|mark|score|assess|confirm|call|email|follow|finali[sz]e|have (?:an?|the|our|made|some)|make|provide|issue|release|publish|consider|process|complete|advise|give|tell|start|begin|discuss|be (?:making|reviewing|contacting|announcing|sending|sharing|back|away|closed|holding|running))\b/,
    /\bwe (?:review|assess|mark|respond|reply|aim|endeavou?r)\b/,
    /\b(?:you|candidates|applicants)(?:['’]ll| will| should| can expect to| may)\b(?: \w+)?? (?:hear|receive|get|be (?:contacted|notified|informed|invited|told|updated))\b/,
    /\b(?:results?|feedback|decisions?|outcomes?)\b[^.]{0,30}\b(?:will|are|is|should|be|due|expected|available|released|announced|made|shared)\b/,
    /\b(?:will|should) be (?:reviewed|assessed|marked|made|announced|released|shared|published|contacted|notified|considered|processed|scored|evaluated)\b/,
  );
  // Of another thing: the application's own closing, the job's start, an event, a visa, an office shut for Christmas.
  const OTHER = any(
    /\bapplications? (?:will |must |should |are |is )?(?:now )?(?:clos\w+|be (?:received|submitted)|open\w*)|\bapplication (?:deadline|window|closing)|\b(?:deadline|closing date) (?:for|to|of) (?:the |all |your )?(?:applications?|applicants|apply)|\b(?:to )?apply(?:ing)? (?:by|before)\b/,
    /\b(?:internship|placement|programme|program|scheme|role|vacancy|position|job|employment|course|term|contract|cohort|you(?:['’]ll| will| would)?)\b[^.]{0,30}\b(?:clos\w+|starts?|starting|begins?|beginning|commenc\w+|runs?|join(?:s|ing)?)\b[^.]{0,6}$/,
    /\b(?:webinar|open (?:day|evening)|insight (?:day|evening|event|week)|event|newsletter|careers? fair|info(?:rmation)? session|workshop|q ?& ?a|drop-in|festive|christmas|bank holiday)\b/,
    /©|\bcopyright\b|\ball rights reserved\b|\b(?:offices?|help ?desk|support(?: team)?|phone lines?|lines)\b[^.]{0,20}\b(?:clos|open)|\bwe(?:['’]re| are| will be|['’]ll be) (?:closed|away|back)\b/,
    /\b(?:visa|passport|right to work|licen[cs]e|certificate|graduation|graduating)\b|\b(?:expected|expect|due|will|you) (?:to )?graduate\b/,
    /\b(?:w\/c|week (?:commencing|beginning|of|starting)|originally|previously|instead of|rather than|cancelled)\b/,
    /\b(?:reviewed|updated|version|dated|issued|ref(?:erence)?)\b[^.]{0,12}$/,
  );
  // What was: "you applied on", "thank you for completing the test on". ("Must be submitted by" is what is to come.)
  const PAST = any(
    /(?<!\bbe |\bto )\b(?:sent|received|applied|submitted|completed|took|taken|sat|created|registered|posted|invited|spoke|spoken|met|emailed|application|started|attended|signed up)\b[^.]{0,24}\bon\s*$/,
    /\bthank(?:s| you)(?: so much| very much)? for (?:completing|taking|submitting|sitting|applying|attending|your)\b[^.]{0,60}$/,
    /\b(?:following|after|since) (?:your|our) [^.]{0,40}$/,
  );
  // Asked of you about the test, not the test itself: "let us know by Friday if you need adjustments".
  const ASIDE =
    /\b(?:contact|e-?mail|call|write to|speak to) (?:us|me|the|our|your)\b|\b(?:let|tell|inform|notify) (?:us|me|the team)\b|\b(?:get in touch|reach out|reply|respond|reschedul\w+|withdraw|opt out|adjustments?|accommodations?)\b|\b(?:need|want|request|require|like) (?:an? |any |more )?(?:extension|extra time|more time)\b/i;
  const PAPERWORK =
    /\b(?:degree|documents?|references?|background|checks?|bank|payroll|forms?|screening|start(?:ing)?|join(?:ing)?|begin|commence|relocat\w+|adjustments?|accommodations?|webinar)\b/i;

  // Right before the date: "by", "no later than 5pm on" (its time already taken out).
  const BY =
    /\b(?:by|before|until|till?|(?:no|not) later than|(?:at the )?latest(?: by)?|up to)\b(?:[\s,:()-]|\b(?:(?:the )?(?:very )?(?:end|close) of(?: the)?|(?:the )?(?:day|business|play|working day)|cob|eod|eob|on|of|at|the|or|latest|local|time|your)\b)*$/i;
  const BEFORE = /\bbefore\b(?:[\s,:()]|\bon\b|\bthe\b)*$/i;
  const DUE =
    /\b(?:due|deadlines?|expir\w+|clos(?:es?|ing)|valid|complet\w+|finish|submit\w*|last (?:day|date|chance)|cut-?off|ends?|window)\b/i;
  const DUE_AFTER =
    /^\W*(?:(?:is|are|will be|being)\s+)?(?:(?:your|the|our|a|final|new|strict|absolute)\s+)*(?:deadline|due|last day|cut-?off)\b/i;
  const REPLY =
    /\b(?:repl\w+|respon\w+|accept\w*|decision|decid\w+|confirm\w*|sign\w*|let (?:us|me) know|return\w*|answer|offer|expir\w+|deadline|valid|hear from you|get back to (?:us|me))\b/i;
  // A date the test or the link stops at: "after 4 December the link will no longer work".
  const STOPS = /\b(?:no longer|not|cannot|can['’]?t|won['’]?t|unable|expire\w*|closed?|inactive|disabled)\b/i;
  const STARTS =
    /\b(?:starts?|starting|begins?|beginning|commenc\w+|opens?|opening|released?|launch(?:es|ed)?|from|since|as of|available|live|after)\s*(?:on|at|from|the)?\s*$/i;
  const WINDOW =
    /\b(?:open|available|accessible|active|live|valid|window|complet\w+|take|sit|submit\w*|log ?in|deadline|due)\b/i;
  const MEET =
    /\b(?:interview\w*|call|schedul\w+|invit\w+|confirm\w*|meet\w*|assessment (?:cent(?:re|er)|day)|super ?day|chat|speak\w*|conversation|appointment|booked|booking|slots?|join\w*|session|zoom|teams|see you|looking forward|take place|taking place|held|date|when|round|moved|rescheduled)\b/i;
  const PERHAPS =
    /\bif (?:you(?:['’]re| are)?|your application is|we)\b[^.]{0,30}\b(?:successful|shortlisted|selected|progress\w*|through)\b|\b(?:successful|shortlisted|selected) (?:candidates|applicants)\b/i;
  // The date that replaces the others an email names.
  const MOVED =
    /\b(?:moved|rescheduled|changed|postponed|brought forward|extended|pushed back|put back|new (?:deadline|date|time))\b[^.]*$/i;

  // Where another clause starts, so that what one says isn't taken for the next: "…, please contact us before …".
  const WHO = '(?:we|you|i|it|this|if|please|they|results?|once|should|let|tell|do)\\b';
  const CLAUSE = g(
    `[;.!?]\\s|\\s[–—-]\\s|,?\\s(?:and|but|so|or|then|while|otherwise|after which)\\s(?=${WHO}|(?:the|your|our)\\s(?:[\\w-]+\\s){1,4}?(?:is|are|will|must|should|expires?|closes?|needs?|has)\\b)|,\\s(?=${WHO})`,
  );
  /** The clause a date stands in, up to it: what is left of a sentence after its last break that says something. */
  function clauseOf(before) {
    const cuts = [...before.matchAll(CLAUSE)].map((m) => m.index + m[0].length).reverse();
    const says = (s) =>
      /[a-z]{3}/i.test(
        s.replace(
          /\b(?:by|on|at|the|until|till|before|than|later|not|for|end|day|date|time|latest|between|from)\b/gi,
          '',
        ),
      );
    return before.slice(cuts.find((i) => says(before.slice(i))) || 0);
  }

  /**
   * Is a date the one an email of this kind is about? true, false (something else's), or null (nothing near it says).
   * `before` and `after`: the words around it, up to the dates next to it, times taken out.
   */
  function belongs(kind, before, after, date) {
    const lead = clauseOf(before);
    const opens = lead.replace(/\b(?:by|before|on|until|no later than|the|end of|at)\b|\W/gi, '').length < 3; // "By Friday, …"
    const around = opens ? `${lead} ${after}` : lead;
    const by = BY.test(lead);
    if (THEIRS.test(around) || OTHER.test(lead) || (opens && OTHER.test(around)) || PAST.test(lead)) return false;
    if (kind === 'interview') {
      // "Book your interview by Friday" is no interview on Friday.
      if (by || date.at || STARTS.test(lead) || PERHAPS.test(`${before} ${after}`)) return false;
      return MEET.test(`${before} ${after}`) || null;
    }
    if (date.first) return false;
    if (/\bafter\s*(?:the\s*)?$/i.test(lead))
      return (
        STOPS.test(`${lead} ${after}`) &&
        (DUE.test(lead) || /\b(?:test|assessment|link|challenge|offer)\b/i.test(`${lead} ${after}`))
      );
    if (!date.joined && STARTS.test(lead)) return false;
    // "We will be interviewing between 10 and 14 December" is no window to take a test in.
    if (date.ends && !WINDOW.test(lead)) return false;
    if (kind === 'offer') {
      if (PAPERWORK.test(around) && !/\boffer\b[^.]{0,20}\b(?:open|valid|expires?|stands|held)\b/i.test(lead))
        return false;
      return (date.at || by || DUE.test(lead) || DUE_AFTER.test(after)) && REPLY.test(`${before} ${after}`)
        ? true
        : null;
    }
    if (ASIDE.test(around) && !/\b(?:complete|finish|submit|expires?)\b/i.test(lead)) return false;
    if (
      /\b(?:interviews?|assessment (?:cent(?:re|er)|day)|super ?day|call)\b[^.]{0,30}\b(?:on|at|for|is|be|held|place)\s*$/i.test(
        lead,
      )
    )
      return false;
    return !!(date.at || by || DUE.test(lead) || DUE_AFTER.test(after)) || null;
  }

  /* ------------------------------------------------------------- reading */

  // "Deadline:" on a line of its own, its date on the next.
  const LABEL =
    /^\W*(?:(?:test|assessment|interview|your|the|new|final|submission|completion|end|start)\s+)*(?:deadline|due(?: date| by)?|expir(?:y|es|ation)(?: date| on)?|complete by|date(?:\s*(?:and|&|\/)\s*time)?|day|when|time|closing date|(?:valid|available|open) until)\s*:?\s*$/i;
  const HANGS = /\b(?:by|before|until|on|at|is|the|to|and|of)$/i; // "… complete the test by", its date on the next line
  const NO_BREAK = /\b(?:mrs?|ms|dr|e\.g|i\.e|no|approx|incl)\.$/i;
  const SHORT = /\b(?:[ap]\.m|mon|tues?|wed|thurs?|fri|sat|sun|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.$/i;
  const GOES_ON = any(`^(?:${MONTH}|${WEEKDAY})`, /^(?:GMT|UTC|BST|CES?T|E[SD]?T|[a-z0-9(])/);

  /** The sentences of a line: "by 5 p.m. on Fri. 4 Dec. The link…" is two. */
  function sentences(line) {
    const out = [];
    let from = 0;
    for (const m of line.matchAll(/[.!?]["”’)]*\s+/g)) {
      const [left, right] = [line.slice(from, m.index + 1), line.slice(m.index + m[0].length)];
      if (NO_BREAK.test(left) || (SHORT.test(left) && GOES_ON.test(right) && !/^[A-Z][a-z]+ (?!\d)/.test(right)))
        continue;
      out.push(line.slice(from, m.index + m[0].length).trim());
      from = m.index + m[0].length;
    }
    return [...out, line.slice(from).trim()].filter(Boolean);
  }

  /**
   * An email as sentences to read a date in: { text, lead }, `lead` the line that heads a list ("The deadlines are:").
   * A line a mail program broke in two is one again, and so are a label and what it is of.
   */
  function units(subject, text) {
    const lines = [];
    let width = 0; // of the line before, as it was written
    for (const raw of String(text || '').split('\n')) {
      const line = flat(raw);
      if (!line) continue;
      const last = lines[lines.length - 1] || '';
      const broken = !/[.!?:;]["”’)]*$/.test(last) && !/^[-•*–\d]+[.)]?\s/.test(line);
      const joins =
        (broken && width >= 58) || HANGS.test(last) || (LABEL.test(last) && !LABEL.test(line) && !/:$/.test(line));
      if (last && joins) lines[lines.length - 1] = `${last} ${line}`;
      else lines.push(line);
      width = line.length;
    }
    let lead = '';
    const out = lines.flatMap((line) => {
      const all = sentences(line).map((s) => ({ text: s, lead }));
      if (/:$/.test(line)) lead = line;
      else if (line.length > 90) lead = '';
      return all;
    });
    return [...out, { text: flat(subject), lead: '', subject: true }].filter((u) => u.text.length > 3);
  }

  const BLANK = '\u0001';
  const blank = (s, spans) => spans.reduce((t, { i, end }) => t.slice(0, i) + BLANK.repeat(end - i) + t.slice(end), s);
  const unblank = (s) => s.split(BLANK).join(' ');
  const JOIN_AFTER =
    /^(?:[\s,;:(@|–—-]|\b(?:at|by|before|from|between|until|till?|the|latest|no|not|later|than|starting|start|starts|beginning|time|is|and|sharp)\b)*$/i;
  const JOIN_BEFORE = /^(?:[\s,;:)–—-]|\b(?:on|of|the|day|date|this|next|coming|end)\b)*$/i;
  const HOURS = /\b(?:open\w*|lines|office|hours|available|call us|monday to friday)\b/i;

  /** The time said of a date in its sentence, each time used once; `only`: it needn't stand next to it. */
  function timeOf(date, s, all, used, only) {
    if (date.time) return date.time;
    const free = all.filter((t) => !used.has(t));
    const before = free.filter((t) => t.end <= date.i && JOIN_BEFORE.test(s.slice(t.end, date.i))).pop();
    const after = free.find((t) => t.i >= date.end && JOIN_AFTER.test(s.slice(date.end, t.i)));
    const lone = only && free.length === 1 && !free[0].dotted && !HOURS.test(s.slice(0, free[0].i)) ? free[0] : null;
    const t = before || after || lone;
    if (t) used.add(t);
    // "23:59 on 4 December (GMT)"
    if (t && t === before && !t.zone) return { ...t, zone: zoneAt(s.slice(date.end)) };
    return t || null;
  }

  /** A date, one of the days it can be, and its time as what read() answers with; null when it can't be meant. */
  function dated(date, day, time, ctx) {
    const { sent, kind, uk, strict } = ctx;
    const due = kind !== 'interview';
    if (date.at) return date.at > sent ? { at: date.at, ends: 0, allDay: false, approx: true } : null;
    const zone = time && (time.zone || ctx.zone);
    const said = time && time.sure ? moment(day, due && time.to ? time.to : time, zone, uk) : null;
    // "17:00 GMT / 19:00 CET", which isn't one moment.
    const agree = said != null && !(time.also || []).some((t) => moment(day, t, t.zone, uk) !== said);
    if (agree) {
      // "By 00:00 on 5 December": the 4th is the last day there is.
      const at =
        due && !time.night && new Date(said).getHours() + new Date(said).getMinutes() === 0 ? said - 60000 : said;
      const ends = !due && time.to && time.to.sure ? moment(day, time.to, zone, uk) : 0;
      if (at < sent || ahead(day, sent) > AHEAD) return null;
      return { at, ends: ends && ends > at ? ends : 0, allDay: false, approx: !!date.approx };
    }
    // "Before 4 December" ends with the 3rd.
    const last = due && strict && !time ? plus(day, -1) : day;
    if (ahead(last, sent) < 0 || ahead(last, sent) > AHEAD) return null;
    return { at: ms(last), ends: 0, allDay: true, approx: !!date.approx };
  }

  /** The sentence around a date, short enough to show, the date always in it. */
  function quoteOf(s, date) {
    // ("… by <b>4 December</b>." leaves a space before its full stop.)
    if (s.length <= QUOTE) return s.replace(/ +([.,;:!?)])/g, '$1');
    const from = date.end <= QUOTE - 20 ? 0 : s.indexOf(' ', Math.max(0, date.end - QUOTE + 60)) + 1;
    const cut = s.slice(from, from + QUOTE - 2);
    return `${from ? '…' : ''}${from + cut.length < s.length ? `${cut.replace(/\s+\S*$/, '')}…` : cut}`;
  }

  const OTHER_ROW =
    /\b(?:interview\w*|assessment cent\w+|event|webinar|starts?|sent|today|appl\w+|results?|offer|call)\b/i;
  /** Is this line a row of a table: a few words, and one date at its end? */
  const isRow = (s, list) =>
    list.length === 1 && list[0].i < 70 && !/:\s*$/.test(s.slice(0, list[0].i)) && s.length - list[0].end < 16;

  /** Every date of an email that is its test's, its interview's or its offer's: [{ options, words, moved, quote }]. */
  function found(all, ctx) {
    const out = [];
    let row = -2; // the last line that was a table's row, its date one that counted
    all.forEach(({ text: s, lead }, k) => {
      const list = dates(s, ctx.sent, ctx.uk);
      if (!list.length) return;
      const clear = blank(s, list);
      const clocks = times(clear);
      const said = unblank(blank(clear, clocks));
      const used = new Set();
      let taken = null; // the one before it, when that counted
      list.forEach((date, i) => {
        const from = i ? list[i - 1].end : 0;
        const to = i + 1 < list.length ? list[i + 1].i : s.length;
        // The end of a stretch belongs where its start does ("open from 1 December to 4 December").
        const before =
          date.joined && i
            ? `${said.slice(i > 1 ? list[i - 2].end : 0, list[i - 1].i)} until `
            : said.slice(from, date.i);
        const ends = !!(date.joined && i && list[i - 1].first);
        let yes = belongs(ctx.kind, before, said.slice(date.end, to), { ...date, ends });
        if (
          yes == null &&
          taken &&
          /^[\s,;/&|]*(?:(?:or|and|group|cohort|\w+ group)\s*)*[\w\s:,(-]{0,24}$/i.test(before)
        )
          yes = true;
        // The next row of a table: "Numerical reasoning 4 December", "Situational judgement 7 December".
        if (yes == null && k === row + 1 && isRow(s, list) && !OTHER_ROW.test(before)) yes = true;
        if (yes == null && lead) yes = belongs(ctx.kind, `${lead} ${before}`, '', date);
        const alone =
          ctx.kind === 'interview' &&
          !/[a-z]{3}/i.test(blank(said, list).replace(/\b(?:date|day|time|when|from|gmt|bst|the)\b/gi, ''));
        let time = timeOf(date, s, clocks, used, ctx.kind === 'interview' && list.length === 1);
        if (ctx.kind === 'interview' && !time && list.length === 1) time = nextTime(all, k);
        // A line that is only a date and a time, in an invitation. The date alone heads a letter.
        if (yes == null && alone && (time || LABEL.test(s.slice(0, date.i)))) yes = true;
        if (yes && (date.first || ends) && ctx.kind === 'interview') yes = false;
        taken = yes ? date : null;
        if (yes && ctx.kind === 'test' && isRow(s, list)) row = k;
        if (!yes) return;
        const strict = BEFORE.test(clauseOf(before)) && !/\bon or before\b/i.test(before);
        // "On Tuesday" is the next one only with its time, in an invitation.
        if (date.named && ctx.kind === 'interview' && !time && !/\b(?:this|next|coming)\b/i.test(date.words)) return;
        // "By 5pm on Friday", sent on a Friday morning: today's, or next week's?
        const days = date.again && time ? [date.again, ...date.options] : date.options;
        const could = (date.at ? [null] : days)
          .map((day) => dated(date.again && time ? { ...date, approx: false } : date, day, time, { ...ctx, strict }))
          .filter(Boolean)
          .map((d, _, each) => ({ ...d, quote: quoteOf(s, date), strict: strict && d.allDay && each.length === 1 }));
        if (could.length) out.push({ options: could, words: date.words, moved: MOVED.test(clauseOf(before)) });
      });
    });
    return out;
  }

  /** The time on the line after (or before) an interview's date: "Time: 14:00 – 14:45 (GMT)", "It will start at 2pm". */
  function nextTime(all, k) {
    const starts =
      /^\W*(?:(?:start|begin)\w*(?: time)?|time|at|from|when|(?:it|this|the (?:interview|call|session))(?:['’]ll| will)? (?:start|begin|take|last|be)\w*)\b/i;
    for (const j of [k + 1, k + 2, k - 1]) {
      const unit = all[j];
      if (!unit || unit.subject) continue;
      const [t, more] = times(unit.text);
      const only = t && !/[a-z]{3}/i.test(unit.text.slice(0, t.i) + unit.text.slice(t.end).replace(/\([^)]*\)/g, ''));
      if (t && !more && (only || starts.test(unit.text)) && !dates(unit.text, 0, true).length) return t;
    }
    return null;
  }

  /** The same day twice is one date: the one with a time says more. Two times that day are two dates. */
  function distinct(list) {
    const out = [];
    for (const d of list) {
      const day = dayAt(d.at);
      const twin = out.findIndex(
        (o) => sameDay(dayAt(o.at), day) && (o.allDay || d.allDay || o.at === d.at || o.approx || d.approx),
      );
      // "Before 4 December" beside "deadline: 4 December".
      const eve = out.findIndex((o) => o.strict !== d.strict && Math.abs(ahead(dayAt(o.at), d.at)) === 1);
      const i = twin >= 0 ? twin : eve;
      if (i < 0) out.push(d);
      else if ((out[i].approx && !d.approx) || (out[i].allDay && !d.allDay && !d.approx) || (twin < 0 && out[i].strict))
        out[i] = d;
    }
    return out;
  }

  const ZONE_LINE =
    /\b(?:all )?times?(?: ?zone)?\b\s*(?::|(?:are|is|shown|given|stated|listed|in|quoted)\b)[^.\n\d]{0,24}?/i;
  /** The zone an email says all its times are in ("All times are GMT", "Time zone: Europe/London"), or null. */
  function zoneOf(text) {
    for (const line of String(text || '').split('\n')) {
      const m = line.match(ZONE_LINE);
      if (!m) continue;
      const rest = line
        .slice(m.index + m[0].length)
        .replace(/^(?:\s|[:,(]|\b(?:are|is|shown|given|stated|listed|quoted|in|the)\b)+/i, '');
      if (/^Europe\/London\b/i.test(rest)) return { tz: 'Europe/London' };
      const zone = zoneAt(rest);
      if (zone && Object.keys(zone).length > 1) return zone;
      if (/^[A-Z]\w+\/[A-Z]\w+/.test(rest)) return { unknown: true };
    }
    return null;
  }

  const emails = (from) =>
    []
      .concat(from || [])
      .map((f) =>
        String(
          (f && f.email) || (typeof f === 'string' ? (f.match(/[^\s<>]+@[^\s<>]+/) || [''])[0] : ''),
        ).toLowerCase(),
      )
      .filter(Boolean);

  function read({
    kind,
    subject = '',
    text = '',
    html = '',
    sentAt = 0,
    from = [],
    employer = null,
    now = Date.now(),
  } = {}) {
    if (!/^(?:test|interview|offer)$/.test(kind || '')) return null;
    const sent = Number(sentAt) || now;
    const uk = emails(from).some((e) => /\.uk$/.test(e) && !system(e)) || /\+44\b|\b0044\b/.test(text);
    const list = found(units(subject, text), { kind, sent, uk, zone: zoneOf(text) });
    if (!list.length) return null;
    // "Your interview on 8 December has been moved to 10 December", whichever way round.
    const last = list.some((x) => x.moved) ? list.filter((x) => x.moved) : list;
    const either = last.find((x) => x.options.length > 1);
    let all = distinct(last.flatMap((x) => x.options)).sort((x, y) => x.at - y.at);
    // "Please complete within 7 days. The link expires on 12 December": the date it states, unless the days run out first.
    const stated = all.filter((d) => !d.approx);
    if (stated.length) all = all.filter((d) => !d.approx || !stated.some((s) => over(s) <= d.at + DAY));
    if (all.length > CHOICES) return null;
    const link = linkOf({ kind, text, html, from, employer });
    const shape = ({ strict, ...d }) => d;
    if (all.length === 1) {
      const words = all[0].approx
        ? (last.find((x) => x.options.some((o) => o.at === all[0].at)) || {}).words || ''
        : '';
      return { ...shape(all[0]), words, ask: null, ...link };
    }
    // How the email wrote a date that could be two, when that is all there is to settle.
    const words = either && last.every((x) => x === either || x.words === either.words) ? either.words : '';
    return { at: 0, ends: 0, allDay: false, approx: false, words, quote: all[0].quote, ask: all.map(shape), ...link };
  }

  const over = (d) => (d.allDay ? ms(dayAt(d.at), 23, 59) : d.at);

  /* --------------------------------------------------------------- links */

  const MEETINGS = /(?:^|\.)(?:zoom\.us|teams\.microsoft\.com|meet\.google\.com)$/i;
  // Addresses anyone can have, and sites anyone can put a page on: sharing one makes a link nobody's own.
  const ANYONES =
    /^(?:gmail|googlemail|google|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|aol|gmx|mail|proton|protonmail|pm|office|microsoft|sharepoint|typeform|airtable|notion|jotform|github|forms)\.[a-z.]+$/i;
  const system = (host) => !!(JTF.tracker && JTF.tracker.fromSystem(host.includes('@') ? host : `a@${host}`));
  const testSystem = (host) => !!(JTF.tracker && JTF.tracker.TESTS.test(host));

  /** "click.hackerrank.com" → "hackerrank.com", "careers.acme.co.uk" → "acme.co.uk": the name someone registered. */
  function site(host) {
    const labels = String(host || '')
      .toLowerCase()
      .split('.');
    const two =
      labels.length > 2 &&
      labels[labels.length - 1].length === 2 &&
      /^(?:co|com|org|ac|gov|net|ltd|plc|edu)$/.test(labels[labels.length - 2]);
    return labels.slice(two ? -3 : -2).join('.');
  }

  const GO = /\b(?:start|begin|take|launch|open|join)\b/i;
  const DOES = /\b(?:start|begin|take|launch|open|join|tests?|assessments?|challenges?|games?|exercises?)\b/i;
  const VAGUE = /^(?:click )?(?:here|this link|the link|link|button|this|follow this link)?\W*$|^https?:|^www\./i;
  // Not the test: how to leave, get help, practise, change the time, put it in a calendar, or say no to it.
  const NOT_IT =
    /unsubscrib|opt[- ]?out|preferences|privacy|\bterms\b|cookie|legal|\bhelp\b|support|\bfaqs?\b|\bcontact\b|practi[cs]e|\bsample|\bdemo\b|tutorial|\bexamples?\b|\btips\b|\bguide|prepar|learn more|read more|find out more|\bblog\b|about us|system[- ]?(?:check|requirement)|compatib|declin|withdraw|\bcancel|reschedul|not interested|\breport\b|feedback|\bsurvey|adjustment|accommodation|extension|extra time|calendar|\.ics\b|linkedin|twitter|facebook|instagram|youtube|tiktok|glassdoor|view (?:this email|in (?:your )?browser)|\bforward\b|dial[- ]in/i;

  const decode = (s) =>
    String(s)
      .replace(/&amp;/gi, '&')
      .replace(/&#x3d;|&#61;/gi, '=')
      .replace(/&#x2f;|&#47;/gi, '/')
      .trim();

  /**
   * The links of the part of an email that was read (never the thread it quotes), each with its words: its own, or for a
   * bare "click here" and an address, those of its sentence.
   */
  function linksIn(text, html) {
    const T = JTF.tracker;
    const hrefs = [];
    const mark = (href) => ` \u27e6${hrefs.push(decode(href)) - 1}\u27e7 `;
    let body = String(text || '');
    if (T && /<a\b/i.test(html || ''))
      body = T.plainText(
        String(html).replace(
          /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi,
          (m, a, b, c, inner) => ` \u27e8${inner}${mark(a || b || c || '')}`,
        ),
      );
    // (An address in the text of a link is that link's words, not another.)
    body = body.replace(/\u27e8[^\u27e6]*\u27e6\d+\u27e7|https?:\/\/[^\s<>"')\]\u27e6]+/g, (m) =>
      m[0] === '\u27e8' ? m : `\u27e8${m} ${mark(m.replace(/[.,;:!?]+$/, ''))}`,
    );
    return body.split('\n').flatMap((line) =>
      [...line.matchAll(/\u27e8([^\u27e6]*)\u27e6(\d+)\u27e7/g)].map((m) => {
        const own = flat(m[1]);
        const [before, after] = [line.slice(0, m.index), line.slice(m.index + m[0].length)].map((s) =>
          s.replace(/\u27e8([^\u27e6]*)\u27e6\d+\u27e7/g, '. '),
        );
        const around = `${sentences(before).pop() || ''} ${sentences(after)[0] || ''}`;
        return { href: hrefs[+m[2]], words: VAGUE.test(own) ? flat(around) : own };
      }),
    );
  }

  /**
   * The link to the test or the call: { link ('' for none), mail }. Only on https, on a testing system's site or
   * a meeting's (for a call), or the sender's or the employer's own where its words say so; never one to unsubscribe, to
   * get help, to practise or to decline. Of several, the one whose words start or open something; when that doesn't
   * settle it, none: `mail` says there is one in the email.
   */
  function linkOf({ kind, text, html, from, employer }) {
    if (kind === 'offer') return { link: '', mail: false };
    const own = new Set(
      [...emails(from).map((e) => site(e.split('@')[1])), ...((employer && employer.domains) || []).map(site)].filter(
        (d) => d && !ANYONES.test(d),
      ),
    );
    const good = [];
    let mail = false;
    for (const { href, words } of linksIn(text, html)) {
      let u;
      try {
        u = new URL(href);
      } catch (err) {
        continue;
      }
      if (
        !/^https?:$/.test(u.protocol) ||
        NOT_IT.test(`${words} ${u.hostname.slice(0, -site(u.hostname).length)} ${u.pathname}`)
      )
        continue;
      const known = testSystem(u.hostname);
      const call = kind === 'interview' && MEETINGS.test(u.hostname);
      const theirs = own.has(site(u.hostname)) && (kind === 'interview' ? GO.test(words) : DOES.test(words));
      const page = u.pathname !== '/' || u.search || u.hash;
      if (
        u.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        u.href.length <= 2000 &&
        page &&
        (known || call || theirs)
      ) {
        if (!good.some((x) => x.href === u.href)) good.push({ href: u.href, words });
      } else if (GO.test(words) || (kind === 'test' && DOES.test(words) && !own.has(site(u.hostname)))) mail = true;
    }
    const going = good.length > 1 ? good.filter((x) => GO.test(x.words)) : good;
    return going.length === 1 ? { link: going[0].href, mail: false } : { link: '', mail: mail || good.length > 1 };
  }

  JTF.when = { read, site };
  if (typeof module === 'object' && module.exports) module.exports = JTF.when;
})(typeof globalThis !== 'undefined' ? globalThis : this);
