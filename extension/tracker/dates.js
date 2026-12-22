/*
 * JobToFill — the dates of an application, on Applications: what's next with its day ("Do the coding test: due Friday
 * 23:59"), the link to the test or the call, a calendar file, Done, and which day it is when an email could mean two;
 * in a row's More, every date with the sentence it came from, and a date set by hand. What a date is now is
 * lib/tracker.js's to say (next, dateState); the changes go through the background (editDates). `page`: see tracker.js.
 */
import { download, el } from '../ui/common.js';

const { tracker: T, when: W, ics } = globalThis.JTF;
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

/* ---------------------------------------------------------------- words */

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
const daysTo = (t, now) => Math.round((new Date(t).setHours(12, 0, 0, 0) - new Date(now).setHours(12, 0, 0, 0)) / DAY);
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

/** A day that has gone: "on 4 Dec", "today at 17:00". */
const goneText = (d, page, now) =>
  daysTo(d.at, now) === 0 && timed(d) ? `today at ${clock(d.at)}` : `on ${page.dateText(d.at)}`;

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

/** What an application needs next when a date, or a test, an interview or an offer, says so: its words, or null. */
function needOf(a, page, now) {
  const closes = page.state.closes[a.id];
  const n = T.next(a, { now, closes });
  const d = n.date;
  if (n.need === 'ask') {
    if (!d.ask) return { ...n, words: `A new email says ${fullText(d, now)}. Use it?` };
    const said = d.words
      ? `“${d.words}” could be ${COUNT[d.ask.length].toLowerCase()} dates`
      : `${COUNT[d.ask.length]} dates in the email`;
    return { ...n, words: `${said}: which is it?` };
  }
  if (d && d.kind === 'close') {
    if (n.need === 'late') return { ...n, words: `It closed ${goneText(d, page, now)}` };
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
      words: `The ${d.kind === 'offer' ? 'reply to the offer' : nameOf(d)} was due ${goneText(d, page, now)}`,
    };
  if (n.need === '' && d && d.done)
    return { ...n, words: d.kind === 'offer' ? 'You answered the offer' : `${upper(nameOf(d))} done, waiting to hear` };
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

/* -------------------------------------------------------------- calendar */

const slug = (s) =>
  String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);

/** One date as a calendar file, downloaded: every calendar opens it, and nothing is sent to one. */
function toCalendar(a, d, page) {
  const firm = page.firm(a);
  const at = timed(d) ? ` ${clock(d.at)}` : '';
  const title = {
    test: `${firm}: ${nameOf(d)} due${d.approx ? ' about today' : at}`,
    offer: `${firm}: reply to the offer${d.approx ? ' about today' : at && ` by${at}`}`,
  }[d.kind];
  const text = ics.event({
    title: title || `${firm}: ${nameOf(d)}`,
    // What is due ends when it is due: the half hour before it.
    ...(d.kind === 'interview' ? { at: d.at, ends: d.ends } : { at: d.at - (timed(d) ? HOUR / 2 : 0), ends: d.at }),
    allDay: !timed(d),
    url: d.link,
    notes: [page.employer(a).role, d.quote && `“${d.quote}”`, d.link].filter(Boolean).join('\n'),
    uid: `${a.id} ${d.uid || d.id}`,
  });
  const name = ['jobtofill', slug(firm), slug(nameOf(d))].filter(Boolean).join('-');
  download(new Blob([text], { type: 'text/calendar;charset=utf-8' }), `${name}.ics`);
}

/* ---------------------------------------------------------------- a row */

/** A button of a row or of its More. `key` names it to keepingFocus, which finds the row's More by what follows the ":". */
const button = (a, page, key, textContent, onclick, { quiet = false, about = '' } = {}) =>
  el('button', {
    type: 'button',
    className: quiet ? 'link small' : 'small',
    textContent,
    dataset: { key: `${key.replace(/:/g, '-')}:${a.id}` },
    attrs: { 'aria-label': `${textContent}: ${[about, page.named(a)].filter(Boolean).join(', ')}` },
    onclick,
  });

/** The link to the test or the call, and the site it leads to. */
function openLink(a, d, page) {
  if (!/^https:\/\//.test(d.link || '')) return null;
  const host = new URL(d.link).hostname;
  const site = W.site(host);
  const call = d.kind === 'interview' && /(?:^|\.)(?:zoom\.us|teams\.microsoft\.com|meet\.google\.com)$/.test(host);
  const words = call
    ? 'Join the call'
    : d.kind === 'interview' || d.detail === 'video'
      ? 'Open the interview'
      : 'Open the test';
  return el(
    'span',
    { className: 'date-pair' },
    el('a', {
      className: 'date-open',
      href: d.link,
      target: '_blank',
      rel: 'noopener noreferrer',
      textContent: words,
      dataset: { key: `open-date:${a.id}` },
      attrs: { 'aria-label': `${words}: ${page.named(a)}, on ${site}` },
    }),
    el('span', { className: 'muted small', textContent: site }),
  );
}

/** A test done, or an offer answered: Undo beside the note takes it back. */
const done = (a, id, what, page, quiet = true) =>
  button(
    a,
    page,
    'date-done',
    'Done',
    () => page.change({ action: 'date-done', id: a.id, dateId: id }, `${page.firm(a)}: ${what} done.`),
    { quiet, about: what },
  );

const setButton = (a, page, fill, quiet) =>
  button(a, page, 'set-date', 'Set a date', () => ask(a, page, fill), { quiet });

/** The buttons that say which day it is, of those an email gives, or of an email's and the one you set. */
function choices(a, d, page, now) {
  const answer = (at, said) => page.change({ action: 'date-answer', id: a.id, dateId: d.id, at }, said);
  const what = nameOf(d);
  const say = (o) => `${page.firm(a)}: ${what} ${d.kind === 'interview' ? '' : 'due '}${fullText(o, now)}.`;
  const yours = a.dates.find((h) => h.by === 'you' && h.kind === d.kind && T.dateState(a, h, now) === 'due');
  const keep =
    yours && button(a, page, 'keep-date', `Keep ${fullText(yours, now)}`, () => answer(0, say(yours)), { quiet: true });
  if (!d.ask) return [button(a, page, 'use-date', 'Use it', () => answer(d.at, say(d)), { about: say(d) }), keep];
  return [
    ...d.ask.map((o, i) => {
      const b = button(
        a,
        page,
        `pick-date-${i}`,
        `${o.approx ? 'About ' : ''}${fullText(o, now)}`,
        () => answer(o.at, say(o)),
        { about: what },
      );
      b.title = o.quote || '';
      return b;
    }),
    keep ||
      button(a, page, 'no-date', 'Neither', () => ask(a, page, { kind: d.kind, detail: d.detail, id: d.id }), {
        quiet: true,
        about: what,
      }),
  ];
}

const shown = new Map(); // what each row said when it was drawn, by application
let ticking = null;

/** What's next for application `a` when a date says so: { need, nodes } or null. */
export function next(a, page) {
  const now = Date.now();
  watch(page);
  const n = needOf(a, page, now);
  shown.set(a.id, n && n.words);
  if (!n) return null;
  const d = n.date;
  // From 24 hours before.
  const left = d && !d.ask ? (T.dueAt(d) - now) / DAY : n.need === 'send' ? n.days : n.due;
  const soon = n.group === 0 && n.need !== '' && left < 1 && (!!d || n.need === 'send');
  const what = d ? nameOf(d) : n.event ? nameOf(n.event) : '';
  const fill = d
    ? { kind: d.kind, detail: d.detail, id: d.id }
    : n.event
      ? { kind: n.need, detail: n.event.detail || '' }
      : {};
  const row = [];
  const lines = [];
  if (n.need === 'ask') row.push(...choices(a, d, page, now));
  else if (n.need === 'lapsed' || (n.need === '' && d && !d.done))
    row.push(done(a, d.id, what, page, false), setButton(a, page, fill));
  else if (d && n.need && d.kind !== 'close') {
    row.push(
      openLink(a, d, page),
      el(
        'span',
        { className: 'date-pair' },
        button(a, page, 'calendar', 'Add to calendar', () => toCalendar(a, d, page), { about: what }),
        d.kind === 'interview' ? null : done(a, d.id, d.kind === 'offer' ? 'reply to the offer' : what, page),
      ),
    );
    const from = [
      d.approx && d.words && `The email says “${d.words}”.`,
      !d.link && d.mail && (d.kind === 'interview' ? 'Join it from the email.' : 'Open it from the email.'),
    ].filter(Boolean);
    if (from.length) lines.push(from.join(' '));
  } else if (n.event) row.push(setButton(a, page, fill), done(a, n.event.messageId || `you:${n.need}`, what, page));
  if (n.also) lines.push(`Also: ${n.also.map((x) => lower(words(x, now))).join('; ')}`);
  return {
    need: n.words,
    nodes: [
      el('div', { className: `date-row${soon ? ' date-soon' : ''}`, hidden: !row.length }, row),
      ...lines.map((textContent) => el('div', { className: 'muted small', textContent })),
    ],
  };
}
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);

/** Once a minute: drawn again when the clock has changed what a row says ("due in 2 hours", "Interview: began at 14:00"). */
function watch(page) {
  if (ticking) return;
  ticking = setInterval(() => {
    const now = Date.now();
    const said = (a) => (needOf(a, page, now) || {}).words || null;
    if (page.state.apps.some((a) => shown.has(a.id) && (shown.get(a.id) || null) !== said(a))) page.refresh();
  }, 60000);
}

/* ------------------------------------------------------------ set a date */

const KINDS = { test: 'Test', interview: 'Interview', offer: 'Reply to the offer', close: 'Closing date' };
const drafts = new Map(); // what is being set and not saved yet, by application: { id, kind, detail, day, time, error }
let wanted = ''; // the application whose date box is to have the focus once it is drawn

/** Open a row's More at its date box, with what is known of it. */
function ask(a, page, { id = '', kind = '', detail = '' } = {}) {
  const d = (a.dates || []).find((x) => x.id === id && x.at);
  drafts.set(a.id, {
    asked: true,
    id,
    kind,
    detail,
    day: d ? T.dayKey(d.at) : '',
    time: d && timed(d) ? clock(d.at) : '',
  });
  page.state.open.add(a.id);
  wanted = a.id;
  page.refresh(document.activeElement);
}

/** The kinds of date an application can be given: when it closes, only while it isn't sent. */
const kindsFor = (a) =>
  a.stage === 'filled'
    ? ['close', 'test', 'interview']
    : ['test', 'interview', ...(a.stage === 'offer' ? ['offer'] : [])];

function form(a, page) {
  const kinds = kindsFor(a);
  const draft = drafts.get(a.id) || { id: '', kind: '', detail: '', day: '', time: '' };
  const kind = kinds.includes(draft.kind) ? draft.kind : kinds.includes(a.stage) ? a.stage : kinds[0];
  const keep = (more) => drafts.set(a.id, { ...draft, kind: pick.value, day: day.value, time: time.value, ...more });
  const box = (type, name, label, value) =>
    el('input', {
      type,
      value,
      dataset: { key: `${name}:${a.id}` },
      attrs: { 'aria-label': `${label}: ${page.named(a)}` },
      oninput: () => keep(),
    });
  const pick = el(
    'select',
    {
      dataset: { key: `date-kind:${a.id}` },
      attrs: { 'aria-label': `Kind of date: ${page.named(a)}` },
      onchange: () => keep(),
    },
    kinds.map((k) => el('option', { value: k, textContent: KINDS[k] })),
  );
  pick.value = kind;
  const day = box('date', 'date-day', 'Day', draft.day);
  const time = box('time', 'date-time', 'Time, if there is one', draft.time);
  const error = el('p', { className: 'date-error small', attrs: { role: 'alert' }, textContent: draft.error || '' });
  const save = el('button', {
    type: 'submit',
    className: 'small',
    textContent: 'Save',
    dataset: { key: `date-save:${a.id}` },
  });
  const had = (a.dates || []).find((d) => d.id === draft.id);
  const say = (text, at) => {
    keep({ error: text });
    error.textContent = text;
    at.focus();
  };
  const node = el(
    'form',
    {
      className: 'date-form',
      noValidate: true,
      attrs: { 'aria-label': `Set a date: ${page.named(a)}` },
      onsubmit: async (event) => {
        event.preventDefault();
        if (!day.value)
          return say(day.validity.badInput ? 'That isn’t a whole date yet.' : 'Choose the day first.', day);
        if (time.validity.badInput) return say('That isn’t a whole time yet: finish it, or clear it.', time);
        const [y, m, d] = day.value.split('-').map(Number);
        const [h, min] = time.value ? time.value.split(':').map(Number) : [12, 0];
        const date = {
          id: had ? had.id : '',
          kind: pick.value,
          at: new Date(y, m - 1, d, h, min).getTime(),
          allDay: !time.value,
        };
        if (!(T.dueAt(date) > Date.now()))
          return say(
            time.value && daysTo(date.at, Date.now()) === 0 ? 'That time has gone.' : 'That day has gone.',
            day,
          );
        if (draft.kind === date.kind) date.detail = draft.detail;
        const about = `${nameOf({ detail: '', ...date })} ${date.kind === 'test' ? 'due ' : ''}${fullText(date)}`;
        const typed = drafts.get(a.id);
        drafts.delete(a.id);
        save.focus(); // (a page isn't drawn again under a box being typed in)
        const r = await page.edit({ action: 'date-set', id: a.id, date });
        if (r)
          return page.note(
            `${page.firm(a)}: ${about}.`,
            r.undo && (() => page.edit({ action: 'put-back', undo: r.undo })),
          );
        drafts.set(a.id, typed);
        page.refresh();
      },
    },
    el('span', { className: 'muted small', textContent: had && had.at ? 'Change the date' : 'Set a date' }),
    pick,
    day,
    time,
    save,
    draft.asked
      ? button(
          a,
          page,
          'date-cancel',
          'Cancel',
          () => {
            drafts.delete(a.id);
            page.refresh(document.activeElement);
          },
          { quiet: true },
        )
      : null,
    error,
  );
  if (wanted === a.id) {
    wanted = '';
    setTimeout(() => {
      const at = document.querySelector(`[data-key="${CSS.escape(`date-day:${a.id}`)}"]`);
      if (at) at.focus();
    }, 0);
  }
  return node;
}

/* ------------------------------------------------------------ in More */

/** One date in a row's More: what and when, who said so, the sentence, and what can be done with it. */
function item(a, d, page, now) {
  const state = T.dateState(a, d, now);
  const about = `${nameOf(d)}${d.at ? `, ${fullText(d, now)}` : ''}`;
  const when = d.ask
    ? d.ask.map((o) => fullText(o, now)).join(' or ')
    : d.at
      ? `${d.approx ? 'about ' : ''}${fullText(d, now)}${d.ends ? ` – ${clock(d.ends)}` : ''}`
      : '';
  const who =
    d.by === 'you'
      ? d.at
        ? 'set by you'
        : ''
      : `from ${d.from ? `${d.from.replace(/\s*<.*$/, '') || d.from}’s email` : 'an email'} of ${page.dateText(d.set)}`;
  const NOW = {
    done: `done ${page.dateText(d.done)}`,
    instead: 'not used: you set the date yourself',
    new: 'not used yet: another date than the one you set',
    ask: 'not used yet: say which it is',
    past: d.kind === 'interview' ? 'over' : 'gone by',
  };
  const act = (key, text, message, said) =>
    button(a, page, `${key}-${d.id}`, text, () => page.change({ id: a.id, dateId: d.id, ...message }, said), {
      quiet: true,
      about,
    });
  return el(
    'li',
    {},
    el('strong', { textContent: [upper(nameOf(d)), when].filter(Boolean).join(': ') }),
    el('span', { className: 'muted small', textContent: [who, NOW[state]].filter(Boolean).join(' · ') }),
    state === 'done'
      ? act('undone', 'Not done yet', { action: 'date-done', on: false }, `${page.firm(a)}: ${nameOf(d)} not done yet.`)
      : null,
    state !== 'done' && kindsFor(a).includes(d.kind) && isOpen(a)
      ? button(a, page, `change-${d.id}`, 'Change', () => ask(a, page, d), { quiet: true, about })
      : null,
    act('drop', 'Remove', { action: 'date-drop' }, `${page.firm(a)}: removed the date of the ${nameOf(d)}.`),
    d.quote ? el('blockquote', { textContent: `“${d.quote}”` }) : null,
  );
}

const isOpen = (a) => !a.old && !T.OUTCOMES.includes(a.stage);

/** What a row's More shows of its dates, or null. */
export function detail(a, page) {
  const now = Date.now();
  const list = (a.dates || [])
    .filter((d) => T.dateState(a, d, now) !== 'aside')
    .sort((x, y) => (T.overAt(x) || x.done) - (T.overAt(y) || y.done));
  // When its form closes, as the posting, Trackr or the shortlist has it: yours to change.
  const day = page.state.closes[a.id];
  const closes =
    a.stage === 'filled' && day && !list.some((d) => d.kind === 'close')
      ? { at: Date.parse(`${day}T12:00`), allDay: true, kind: 'close' }
      : null;
  if (!list.length && !closes && !isOpen(a)) return null;
  return el(
    'div',
    { className: 'dates' },
    list.length || closes
      ? el(
          'ul',
          { className: 'plain date-list' },
          closes
            ? el(
                'li',
                {},
                el('strong', { textContent: `Closing date: ${fullText(closes, now)}` }),
                el('span', {
                  className: 'muted small',
                  textContent: day === a.closes ? 'from the posting or Trackr’s list' : 'from your shortlist',
                }),
                button(a, page, 'change-close', 'Change', () => ask(a, page, { kind: 'close' }), {
                  quiet: true,
                  about: 'closing date',
                }),
              )
            : null,
          list.map((d) => item(a, d, page, now)),
        )
      : null,
    isOpen(a) ? form(a, page) : null,
  );
}

/* ----------------------------------------------------------------- CSV */

/** The columns the exported list has for an application's dates, and what goes in them: days and times, never a link. */
export const COLUMNS = ['Test due', 'Interview on', 'Offer to answer by', 'Form closes'];
export function cells(a, page) {
  const now = Date.now();
  const iso = (d) => `${T.dayKey(d.at)}${timed(d) ? ` ${clock(d.at)}` : ''}`;
  const of = (kind) =>
    (a.dates || [])
      .filter((d) => d.kind === kind && d.at && /^(?:due|done|past)$/.test(T.dateState(a, d, now)))
      .sort((x, y) => x.at - y.at)
      .map(iso)
      .join('; ');
  return [of('test'), of('interview'), of('offer'), of('close') || page.state.closes[a.id] || ''];
}
