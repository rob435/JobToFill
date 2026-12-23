/*
 * JobToFill — what an application needs of you next, in words: "Do the coding test: due tomorrow 23:59", "Send it: closes
 * today". What it is, is lib/tracker.js's to say (next, dateState); Applications says these beside each application
 * (tracker/dates.js), and pressing() finds the one of them all that can't wait.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const HOUR = 3600 * 1000;
  const DAY = 24 * HOUR;

  const DO = {
    video: 'Record the video interview',
    coding: 'Do the coding test',
    game: 'Do the game-based test',
    assessment: 'Do the online test',
  };
  const NAMES = {
    video: 'video interview',
    coding: 'coding test',
    game: 'game-based test',
    assessment: 'online test',
  };
  /** What a date is of: "coding test", "assessment centre", "interview", "offer", "closing date". */
  const nameOf = (d) =>
    d.kind === 'test'
      ? NAMES[d.detail] || 'test'
      : d.kind === 'interview'
        ? d.detail || 'interview'
        : d.kind === 'offer'
          ? 'offer'
          : 'closing date';
  const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  const two = (n) => String(n).padStart(2, '0');
  const clock = (t) => `${two(new Date(t).getHours())}:${two(new Date(t).getMinutes())}`;
  /** Whole days from today to a moment's day, by the calendar. */
  const daysTo = (t, now) =>
    Math.round((new Date(t).setHours(12, 0, 0, 0) - new Date(now).setHours(12, 0, 0, 0)) / DAY);
  const timed = (d) => !d.allDay && !d.approx;

  /** A day and its time in full: "Fri 4 Dec, 23:59"; with its year once it is more than half a year away. */
  function fullText(d, now = Date.now()) {
    const day = new Date(d.at).toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      ...(Math.abs(d.at - now) > 180 * DAY ? { year: 'numeric' } : {}),
    });
    return `${day.replace(',', '')}${timed(d) ? `, ${clock(d.at)}` : ''}`;
  }

  /** The same as it is said of what is close: "today 23:59", "tomorrow", "Friday 23:59". */
  function nearText(d, now) {
    const days = daysTo(d.at, now);
    if (days < 0 || days > 6 || (d.approx && days > 1)) return fullText(d, now);
    const day =
      days === 0 ? 'today' : days === 1 ? 'tomorrow' : new Date(d.at).toLocaleDateString('en-GB', { weekday: 'long' });
    return `${day}${timed(d) ? ` ${clock(d.at)}` : ''}`;
  }

  /** What is left of the last three hours: "2 hours", "40 minutes"; rounded down, so never more than there is. '' before. */
  function leftText(d, now) {
    const left = d.at - now;
    if (!timed(d) || left < 0 || left >= 3 * HOUR) return '';
    const [hours, minutes] = [Math.floor(left / HOUR), Math.floor(left / 60000)];
    return hours ? `${hours} hour${hours === 1 ? '' : 's'}` : minutes > 1 ? `${minutes} minutes` : 'a minute';
  }

  const shortDate = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  /** A day that has gone: "on 4 Dec", "today at 17:00". `dateText`: how the page that says it writes a day. */
  const goneText = (d, now, dateText = shortDate) =>
    daysTo(d.at, now) === 0 && timed(d) ? `today at ${clock(d.at)}` : `on ${dateText(d.at)}`;

  const COUNT = { 2: 'Two', 3: 'Three', 4: 'Four' };

  /** What a date asks of you, in words. */
  function words(d, now) {
    const left = leftText(d, now);
    const near = `${d.approx ? 'about ' : ''}${nearText(d, now)}`;
    if (d.kind === 'test') return `${DO[d.detail] || 'Do the test'}: due ${left ? `in ${left}` : near}`;
    if (d.kind === 'offer') {
      if (left) return `Reply to the offer: due in ${left}`;
      return `Reply to the offer: ${daysTo(d.at, now) === 0 && !d.approx ? `due ${near}` : `by ${near}`}`;
    }
    const what = upper(nameOf(d));
    if (timed(d) && d.at <= now) return `${what}: began at ${clock(d.at)}`;
    return left ? `${what} at ${clock(d.at)}, in ${left}` : `${what} ${near}`;
  }

  /**
   * What an application needs next when a date, or a test, an interview or an offer, says so: tracker.next()'s answer
   * with its `words`, or null. `closes`: the day its form closes, as its posting or a list says.
   */
  function needOf(a, { now = Date.now(), closes = '', dateText } = {}) {
    const n = JTF.tracker.next(a, { now, closes });
    const d = n.date;
    if (n.need === 'ask') {
      if (!d.ask) return { ...n, words: `A new email says ${fullText(d, now)}. Use it?` };
      const said = d.words
        ? `“${d.words}” could be ${COUNT[d.ask.length].toLowerCase()} dates`
        : `${COUNT[d.ask.length]} dates in the email`;
      return { ...n, words: `${said}: which is it?` };
    }
    if (d && d.kind === 'close') {
      if (n.need === 'late') return { ...n, words: `It closed ${goneText(d, now, dateText)}` };
      if (n.days > 7) return { ...n, words: `Send it by ${fullText(d, now)}` };
      const day = n.days > 1 ? `in ${n.days} days` : nearText(d, now);
      return {
        ...n,
        words: `Send it: closes ${leftText(d, now) ? `in ${leftText(d, now)}` : timed(d) ? nearText(d, now) : day}`,
      };
    }
    if (n.need === 'send' && n.days === 0) return { ...n, words: 'Send it: closes today' };
    if (n.need === 'lapsed' || (n.need === '' && d && !d.done && d.kind !== 'interview' && d.at))
      return {
        ...n,
        words: `The ${d.kind === 'offer' ? 'reply to the offer' : nameOf(d)} was due ${goneText(d, now, dateText)}`,
      };
    if (n.need === '' && d && d.done)
      return {
        ...n,
        words: d.kind === 'offer' ? 'You answered the offer' : `${upper(nameOf(d))} done, waiting to hear`,
      };
    if (!/^(?:test|interview|offer)$/.test(n.need)) return null;
    if (d) return { ...n, words: words(d, now) };
    // Its email gave no date, or it was put here by hand.
    const event = n.event || (a.events || []).find((e) => e.kind === n.need && !e.ignored) || { kind: n.need };
    const bare = {
      test: { ...DO, assessment: '' }[event.detail] || 'Do the test',
      interview: 'Prepare for the interview',
    };
    return { ...n, event, words: bare[n.need] || 'Reply to the offer' };
  }

  /**
   * Was the job of an application never sent already applied to? One opened again by accident, or filled a second time,
   * asks nothing of you.
   */
  function sentBefore(a, apps, now) {
    if (a.again) return true;
    const was = JTF.tracker.earlier(apps, a, now, { skip: [a.id] });
    return !!was && was.sure !== 'maybe' && was.state !== 'filled';
  }

  /**
   * The one thing of all your applications that can't wait: a test, an interview, an offer, or a date in an email that is
   * yours to choose (`ask`), due within 24 hours; else an application never sent whose form closes today or tomorrow. →
   * { app, what: 'test' | 'interview' | 'offer' | 'ask' | 'send', due (a moment), text: "Do the coding test: due tomorrow
   * 09:00 (Acme Capital)" }, or null: most days there is none. `closes`: { [id]: 'YYYY-MM-DD' }, the days the shortlist
   * knows (jobs.deadlines), over the entries' own.
   */
  function pressing(apps, now = Date.now(), closes = {}) {
    const T = JTF.tracker;
    const list = (apps || []).filter((a) => a && !a.old);
    const found = list.flatMap((app) => {
      const on = closes[app.id] || app.closes || '';
      const n = T.next(app, { now, closes: on });
      if (n.need === 'send') {
        if (!(n.days >= 0 && n.days <= 1) || app.pressed || T.weak(app) || sentBefore(app, list, now)) return [];
        const due = n.date ? T.dueAt(n.date) : new Date(`${on}T23:59:59.999`).getTime();
        const said = needOf(app, { now, closes: on });
        return [{ app, what: 'send', due, words: said ? said.words : 'Send it: closes tomorrow' }];
      }
      if (!/^(?:test|interview|offer|ask)$/.test(n.need) || !n.date || !(n.due < 1)) return [];
      return [{ app, what: n.need, due: n.need === 'ask' ? n.at : T.dueAt(n.date), words: needOf(app, { now }).words }];
    });
    const first = found.sort((x, y) => (x.what === 'send') - (y.what === 'send') || x.due - y.due)[0];
    if (!first) return null;
    const { company } = T.employerOf(first.app);
    return { app: first.app, what: first.what, due: first.due, text: first.words + (company ? ` (${company})` : '') };
  }

  const due = { nameOf, upper, clock, daysTo, timed, fullText, nearText, words, needOf, pressing };
  JTF.due = due;
  if (typeof module === 'object' && module.exports) module.exports = due;
})(globalThis);
