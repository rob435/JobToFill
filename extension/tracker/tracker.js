/*
 * JobToFill — the application tracker page: every application you filled (the application log), how far each got,
 * the funnel and where you're being cut (lib/tracker.js), what each needs next, the emails it couldn't place, the old
 * attempts (never sent, housekeeping.js), and the stage, notes and removal you choose. With Settings › Application log
 * › "Follow my applications in my inbox" on, the background reads employers' emails through Nylas (background.js
 * runTracker); every change here goes through the background too, so it never crosses a look at the inbox writing the
 * log.
 */
import { $, api, download, el, plural } from '../ui/common.js';
import * as dates from './dates.js';
import * as records from './record.js';
import * as tonight from './tonight.js';

const { store, tracker: T, housekeeping: H, jobs: J } = globalThis.JTF;
const DAY = 24 * 3600 * 1000;

const state = {
  apps: [], // the list, without the old attempts
  old: [],
  closes: {}, // deadlines from the shortlist, by application
  tidy: {},
  sort: 'next',
  tracker: null,
  settings: null,
  nylas: null,
  filter: 'all',
  query: '',
  open: new Set(),
  drafts: new Map(), // notes typed and not saved yet, by application
  sorting: new Map(), // what was chosen for an email to sort and not put there yet, by email: { id, company }
  checking: false,
  pending: false, // to be drawn again once the person is done with the box or the button they are in
  turn: 0,
  pressing: false, // a button of the mouse is down: what is under it stays put until the click
};

const send = (message) => api.runtime.sendMessage(message);

/* ---------------------------------------------------------------- words */

const KIND_WORDS = {
  sent: 'Sent',
  received: 'Application received',
  test: 'Test',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Rejected',
};
const DETAIL_WORDS = {
  video: 'video interview',
  coding: 'coding test',
  game: 'game-based test',
  assessment: 'online test',
};
const TONE = { offer: 'ok', interview: 'ok', test: 'warn', rejected: 'bad', applied: 'sent', filled: 'unsent' };
const TARGET_OF = {
  sent: 'applied',
  received: 'applied',
  test: 'test',
  interview: 'interview',
  offer: 'offer',
  rejected: 'rejected',
};
/** A coloured word: an application's stage, or an email's news. */
const pill = (stage, textContent) => el('span', { className: `pill ${TONE[stage] || ''}`.trim(), textContent });

/** "11 Nov", or "11 Nov 2025" when it is more than half a year away. `zone`: only for a day with no time (dayText). */
function dateText(ms, zone) {
  if (!ms) return '';
  const d = new Date(ms);
  const opts = {
    day: 'numeric',
    month: 'short',
    ...(Math.abs(Date.now() - ms) > 180 * DAY ? { year: 'numeric' } : {}),
    ...(zone ? { timeZone: zone } : {}),
  };
  return d.toLocaleDateString('en-GB', opts);
}

/** A deadline's day ("2026-12-03") as it is written, wherever the reader is: never the evening before. */
const dayText = (iso) => dateText(Date.parse(iso), 'UTC');

/** "today", "yesterday", "12 days ago". */
function ago(ms) {
  const days = Math.floor((Date.now() - ms) / DAY);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}

/** What an event was, in words: "Test (video interview)", "Rejected". */
const eventWords = (e) =>
  `${KIND_WORDS[e.kind] || e.kind}${e.detail && DETAIL_WORDS[e.detail] ? ` (${DETAIL_WORDS[e.detail]})` : e.detail ? ` (${e.detail})` : ''}`;

const TEST_WORDS = {
  video: 'Record the video interview',
  coding: 'Do the coding test',
  game: 'Do the game-based test',
};
/** The day you pressed Submit, as it is said: "today", "on 3 December", "on 3 December 2025" half a year on. */
function pressedDay(ms) {
  if (T.dayKey(ms) === T.dayKey(Date.now())) return 'today';
  const year = Date.now() - ms > 180 * DAY ? { year: 'numeric' } : {};
  return `on ${new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...year })}`;
}

/** What an application needs from you, in words: "Send it: closes tomorrow", "Prepare for the interview". */
function needWords(a) {
  const closes = state.closes[a.id];
  const { need, days, group } = T.next(a, { closes });
  if (need === 'offer') return 'Reply to the offer';
  if (need === 'interview') return 'Prepare for the interview';
  if (need === 'test')
    return TEST_WORDS[((a.events || []).find((e) => e.kind === 'test') || {}).detail] || 'Do the test';
  if (need === 'pressed')
    return `You pressed Submit ${pressedDay(a.pressed.at)}, but JobToFill didn’t see it go through. Did it?`;
  if (need === 'late') return `It closed on ${dayText(closes)}`;
  if (need === 'send')
    return days == null
      ? 'Finish and send it'
      : days > 7
        ? `Send it by ${dayText(closes)}`
        : `Send it: closes ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`}`;
  if (need === 'chase') return `No reply for ${Math.floor((Date.now() - T.lastNews(a)) / DAY)} days: worth a follow-up`;
  return group === 3 ? 'Waiting to hear' : '';
}

/** The day an application was sent, or filled: "Applied 3 Dec". */
function whenWords(a) {
  const sent = T.sentAt(a);
  return sent ? `Applied ${dateText(sent)}` : `Filled ${dateText(a.updatedAt || a.date)}`;
}

/** The rules' settings for this log (housekeeping.js): when each clock started, and after how many days. */
const tidying = () => {
  const { since = 0, asked = 0, answered = 0 } = state.tidy;
  return { since, asked, answered, days: H.tidyDays(state.settings) };
};

/** "Jane Street", or the site when no employer is known. */
const firm = (a) => employer(a).company || a.host || 'this application';
const employer = (a) => T.employerOf(a);
const newest = (a) => (a.events || []).filter((e) => !e.ignored).sort((x, y) => y.at - x.at)[0] || null;

/* ---------------------------------------------------------------- load */

async function load() {
  const [apps, tracker, settings, nylas, tidy, { profile }] = await Promise.all([
    store.getHistory(),
    store.getTracker(),
    store.getSettings(),
    store.getNylas(),
    store.getTidy(),
    store.getActive(),
  ]);
  const settled = apps.map((a) => T.settle({ ...a }));
  state.apps = settled.filter((a) => !a.old);
  state.old = settled.filter((a) => a.old).sort((a, b) => b.old.at - a.old.at || b.date - a.date);
  // The shortlist's deadline, else what the posting or Trackr said as the form was filled.
  const closes = Object.fromEntries(state.apps.filter((a) => a.closes).map((a) => [a.id, a.closes]));
  state.closes = { ...closes, ...J.deadlines(state.apps, J.restore(await store.getShortlist(profile.id))) };
  Object.assign(state, { tracker, settings, nylas, tidy });
  await Promise.all([tonight.load(page), records.load(page)]);
}

const following = () => !!(state.settings && state.settings.trackApplications && state.nylas && state.nylas.grantId);

/* ---------------------------------------------------------------- setup */

function renderSetup() {
  const on = !!state.settings.trackApplications;
  const inbox = !!(state.nylas && state.nylas.grantId);
  $('#setup').hidden = following();
  $('#track').checked = on;
  $('#setup-inbox').hidden = inbox;
  $('#status').hidden = !following();
  renderStatus();
}

/** The line under "Check my inbox now": the last look, what it found, or what went wrong. */
function renderStatus(text) {
  const line = $('#status-text');
  if (text) {
    line.textContent = text;
    return;
  }
  const run = state.tracker && state.tracker.lastRun;
  if (state.checking) line.textContent = 'Looking at your inbox…';
  else if (!run) line.textContent = 'Not looked at your inbox yet.';
  else if (run.error) line.textContent = `Couldn’t read your inbox ${ago(run.at)}: ${run.error}`;
  else
    line.textContent =
      [
        `Looked at your inbox ${ago(run.at)} at ${new Date(run.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}: ${plural(run.read || 0, 'new email')}, ${run.looked || 0} read in full`,
        run.news
          ? `${plural(run.news, 'update')} (${run.matched || 0} put on applications${run.unsorted ? `, ${run.unsorted} to sort` : ''})`
          : 'no news',
        run.more || run.behind ? 'more to read next time' : '',
      ]
        .filter(Boolean)
        .join(' · ') + '. It looks again every three hours.';
}

/* --------------------------------------------------------------- funnel */

function renderFunnel() {
  const f = T.funnel(state.apps);
  $('#overview').hidden = !f.total;
  $('#totals').textContent = [plural(f.total, 'application'), f.withdrawn ? `${f.withdrawn} withdrawn` : '']
    .filter(Boolean)
    .join(', ');
  const max = Math.max(1, f.total);
  $('#funnel').replaceChildren(
    ...f.stages.map((s) => {
      const unsent = s.stage === 'filled';
      const count = unsent ? f.unsent : s.count;
      return el(
        'li',
        { className: `stage stage-${s.stage}` },
        el('span', { className: 'count', textContent: String(count) }),
        el('span', { className: 'label', textContent: unsent ? 'Not sent yet' : s.label }),
        el(
          'span',
          { className: 'bar', attrs: { 'aria-hidden': 'true' } },
          el('span', { style: `width:${Math.round((count / max) * 100)}%` }),
        ),
        el('span', {
          className: 'muted small',
          textContent: unsent
            ? 'filled, no sign they went'
            : s.stage === 'offer' || !count
              ? ' '
              : `${s.movedOn || 'none'} went further`,
        }),
      );
    }),
  );
  const r = f.rejected;
  $('#rejections').textContent = [
    r.total
      ? `Rejected: ${r.screen} at the CV screen · ${r.test} after a test · ${r.interview} after an interview`
      : 'No rejections',
    `${f.open} still waiting`,
    f.silent ? `${f.silent} with no reply for ${T.SILENT_DAYS}+ days` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  $('#diagnosis-list').replaceChildren(
    ...T.diagnose(state.apps).map((d) => el('li', { className: `finding ${d.tone}`, textContent: d.text })),
  );
}

/* ------------------------------------------------------------- unsorted */

/** "Jane Street Recruiting <…>" → "Jane Street": a guess at a new application's employer from the sender. */
function senderEmployer(from) {
  const name = String(from || '')
    .replace(/<[^>]*>/g, '')
    .replace(
      /\b(recruiting|recruitment|careers?|talent( acquisition)?|hiring( team)?|team|hr|no-?reply|jobs|early careers|campus|graduates?|people)\b/gi,
      '',
    )
    .replace(/[,|–—-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return name;
}

function renderUnsorted() {
  const list = (state.tracker && state.tracker.unsorted) || [];
  for (const id of state.sorting.keys()) if (!list.some((u) => u.messageId === id)) state.sorting.delete(id);
  // An old attempt was sent after all, if an employer writes about it.
  const old = state.old.filter((a) => !a.old.into);
  const all = [...state.apps, ...old];
  $('#unsorted').hidden = !list.length;
  $('#unsorted-title').textContent = `Emails to sort (${list.length})`;
  $('#unsorted-list').replaceChildren(
    ...list.map((u) => {
      const likely = (u.apps || []).map((id) => all.find((a) => a.id === id)).filter(Boolean);
      const option = (a) => {
        const e = employer(a);
        return el('option', {
          value: a.id,
          textContent: `${e.company || a.host}${e.role ? ` · ${e.role}` : ''} (${dateText(a.date)})`,
        });
      };
      const options = (label, apps) => {
        const rest = apps.filter((a) => apps === likely || !likely.includes(a));
        return rest.length ? el('optgroup', { label }, rest.map(option)) : null;
      };
      const pick = el(
        'select',
        { attrs: { 'aria-label': 'This is about' }, dataset: { key: `pick:${u.messageId}` } },
        el('option', { value: '', textContent: 'This is about…' }),
        options('Could be', likely),
        options(likely.length ? 'Or' : 'Your applications', state.apps),
        options('Old attempts', old),
        el('option', { value: 'new', textContent: 'A new application (one JobToFill didn’t fill)' }),
      );
      // What was chosen stays through a drawing of the page (a look at the inbox ends, a fill is logged).
      const chosen = state.sorting.get(u.messageId) || { id: '', company: senderEmployer(u.from) };
      pick.value = chosen.id === 'new' || all.some((a) => a.id === chosen.id) ? chosen.id : '';
      const company = el('input', {
        type: 'text',
        value: chosen.company,
        hidden: pick.value !== 'new',
        attrs: { 'aria-label': 'Employer' },
        dataset: { key: `employer:${u.messageId}` },
        placeholder: 'Employer',
      });
      const put = el('button', {
        type: 'button',
        className: 'small primary',
        textContent: 'Put it there',
        disabled: !pick.value,
        dataset: { key: `put:${u.messageId}` },
      });
      const keep = () => state.sorting.set(u.messageId, { id: pick.value, company: company.value });
      pick.addEventListener('change', () => {
        company.hidden = pick.value !== 'new';
        put.disabled = !pick.value;
        keep();
      });
      company.addEventListener('input', keep);
      put.addEventListener('click', () =>
        edit({ action: 'assign', messageId: u.messageId, id: pick.value, company: company.value }),
      );
      return el(
        'li',
        { className: 'unsorted-item' },
        el(
          'div',
          { className: 'row' },
          pill(TARGET_OF[u.kind], eventWords(u)),
          el('strong', { textContent: u.subject || '(no subject)' }),
          el('span', { className: 'muted small', textContent: `${u.from} · ${dateText(u.at)}` }),
        ),
        u.quote ? el('blockquote', { textContent: `“${u.quote}”` }) : null,
        el('p', { className: 'muted small', textContent: `Not put on an application: ${u.why}.` }),
        el(
          'div',
          { className: 'row' },
          pick,
          company,
          put,
          el('button', {
            type: 'button',
            className: 'small',
            textContent: 'Not about an application',
            dataset: { key: `dismiss:${u.messageId}` },
            onclick: () => edit({ action: 'dismiss', messageId: u.messageId }),
          }),
        ),
      );
    }),
  );
}

/* ----------------------------------------------------------------- list */

const FILTERS = [
  ['all', 'All', () => true],
  ['waiting', 'Waiting', (a) => ['applied', 'test', 'interview'].includes(a.stage)],
  ['filled', 'Not sent yet', (a) => a.stage === 'filled'],
  ['applied', 'Applied', (a) => a.stage === 'applied'],
  ['test', 'Test', (a) => a.stage === 'test'],
  ['interview', 'Interview', (a) => a.stage === 'interview'],
  ['offer', 'Offer', (a) => a.stage === 'offer'],
  ['rejected', 'Rejected', (a) => a.stage === 'rejected'],
  ['withdrawn', 'Withdrawn', (a) => a.stage === 'withdrawn'],
  ['silent', `No reply for ${T.SILENT_DAYS}+ days`, (a) => T.silent(a, Date.now())],
];

/** Does an application hold every word searched for (its employer, role, site, emails and notes)? */
function matches(a, query) {
  const e = employer(a);
  const hay = [
    e.company,
    e.role,
    a.host,
    a.location,
    a.notes,
    records.words(a, page),
    ...(a.events || []).flatMap((x) => [x.subject, x.quote, x.from]),
  ]
    .join(' ')
    .toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

function renderChips() {
  // A stage nothing is at has no chip (unless it's the one shown).
  const chips = FILTERS.map(([key, label, test]) => [key, label, state.apps.filter(test).length]).filter(
    ([key, , n]) => n || key === 'all' || key === state.filter,
  );
  $('#chips').replaceChildren(
    ...chips.map(([key, label, n]) =>
      el('button', {
        type: 'button',
        className: 'chip',
        textContent: `${label} ${n}`,
        dataset: { key: `chip:${key}` },
        attrs: { 'aria-pressed': String(state.filter === key) },
        onclick: () => show(key),
      }),
    ),
  );
}

/** Show the applications at one stage. */
function show(filter) {
  state.filter = filter;
  keepingFocus(renderList);
}

/**
 * Draw a part of the page again without losing the keyboard's place: the same button (its data-key), or the row's
 * More when it went ("I sent it"); in a box, the caret too.
 */
function keepingFocus(draw) {
  const was = document.activeElement;
  const key = was && was.dataset && was.dataset.key;
  const caret = key && was.matches('textarea') ? [was.selectionStart, was.selectionEnd] : null;
  draw();
  if (!key || document.activeElement !== document.body) return;
  const at = (k) => document.querySelector(`[data-key="${CSS.escape(k)}"]`);
  const next = at(key) || at(`more:${key.slice(key.indexOf(':') + 1)}`) || $('#search');
  next.focus({ preventScroll: true });
  if (caret && next.matches('textarea')) next.setSelectionRange(...caret);
}

/** The stage chooser: the stage the emails give, or one you set (it wins over the emails before it). */
function stageControl(a) {
  const auto = T.settle({ ...a, manual: null });
  const select = el(
    'select',
    { attrs: { 'aria-label': `Stage of ${firm(a)}` }, dataset: { key: `stage:${a.id}` } },
    el('option', { value: '', textContent: `As found: ${T.stageWords(auto)}` }),
    [...T.STAGES, ...T.OUTCOMES].map((s) => el('option', { value: s, textContent: `${T.LABELS[s]} (set by you)` })),
  );
  select.value = a.manual ? a.manual.stage : '';
  select.addEventListener('change', () =>
    edit({ action: 'stage', id: a.id, stage: select.value || null }, { done: select }),
  );
  return select;
}

/** Save the note being typed on application `id`; until it is saved, it is what every drawing of the page shows. */
async function saveNote(id) {
  const notes = state.drafts.get(id);
  if (notes == null || !(await edit({ action: 'notes', id, notes }, { quiet: true }))) return;
  if (state.drafts.get(id) !== notes) return; // typed on since
  state.drafts.delete(id);
  const app = state.apps.find((a) => a.id === id);
  if (app) app.notes = notes;
}

function detailRow(a) {
  const events = [...(a.events || [])].sort((x, y) => y.at - x.at);
  const notes = el('textarea', {
    value: state.drafts.has(a.id) ? state.drafts.get(a.id) : a.notes || '',
    rows: 2,
    placeholder: 'Notes: who you spoke to, the next date…',
    attrs: { 'aria-label': `Notes on ${firm(a)}` },
    dataset: { key: `notes:${a.id}` },
  });
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    return saveNote(a.id);
  };
  notes.addEventListener('input', () => {
    state.drafts.set(a.id, notes.value);
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  });
  notes.addEventListener('blur', save); // before whatever is pressed next (Remove)
  const link = (href, textContent, name) =>
    /^https?:/.test(href || '')
      ? el('a', { href, target: '_blank', rel: 'noopener', textContent, dataset: { key: `${name}:${a.id}` } })
      : null;
  const links = [link(a.url, 'The application page', 'page'), link(a.jobUrl, 'The job posting', 'posting')].filter(
    Boolean,
  );
  return el(
    'tr',
    { className: 'detail', id: `detail-${a.id}`, dataset: { for: a.id } },
    el(
      'td',
      { colSpan: 6 },
      el(
        'div',
        { className: 'detail-body' },
        el(
          'label',
          { className: 'row stage-pick' },
          el('span', { className: 'muted small', textContent: 'Stage' }),
          stageControl(a),
        ),
        events.length
          ? el(
              'ol',
              { className: 'timeline' },
              events.map((e) =>
                el(
                  'li',
                  { className: e.ignored ? 'ignored' : '' },
                  pill(TARGET_OF[e.kind], eventWords(e)),
                  el('span', {
                    className: 'muted small',
                    textContent: `${dateText(e.at)} · ${e.from === 'you' ? 'you said so' : e.kind === 'sent' ? `the page on ${e.from} said so` : e.from}`,
                  }),
                  e.kind === 'sent' ? null : el('strong', { textContent: e.subject || '(no subject)' }),
                  e.quote ? el('blockquote', { textContent: `“${e.quote}”` }) : null,
                ),
              ),
            )
          : el('p', {
              className: 'muted small',
              textContent: following()
                ? 'No email about it yet.'
                : 'Emails about it show here once JobToFill follows your applications in your inbox.',
            }),
        el(
          'p',
          { className: 'muted small' },
          `${a.added ? 'Added' : 'Filled'} ${dateText(a.date)}${a.filled ? ` (${plural(a.filled, 'field')})` : ''}${a.profile ? ` with the profile ${a.profile}` : ''}${a.location ? ` · ${a.location}` : ''}`,
          ...links.flatMap((l) => [' · ', l]),
        ),
        dates.detail(a, page),
        records.detail(a, page),
        notes,
        el(
          'div',
          { className: 'row' },
          el('button', {
            type: 'button',
            className: 'small danger',
            textContent: 'Remove',
            dataset: { key: `remove:${a.id}` },
            attrs: { 'aria-label': `Remove ${named(a)}` },
            onclick: () => change({ action: 'remove', id: a.id }, `Removed ${firm(a)}.`),
          }),
        ),
      ),
    ),
  );
}

/** The role, never a step's heading ("My Information") for one. */
function roleText(a) {
  const role = [employer(a).role, a.title].find((r) => r && T.roleKey(r));
  return el('span', role ? { textContent: role } : { className: 'muted', textContent: 'The page named no role' });
}

/** Of a second go at a job that was sent before (store.js addHistory): when the first was. */
function secondGo(a) {
  const first = a.again && [...state.apps, ...state.old].find((x) => x.id === a.again);
  const at = first && T.sentAt(first);
  return at ? el('div', { className: 'muted small', textContent: `Again: first applied ${dateText(at)}` }) : null;
}

/** An application as a button names it to a screen reader: "Jane Street, Software Engineer Intern". */
const named = (a) => [firm(a), employer(a).role].filter(Boolean).join(', ');

const SORTS = {
  next: (a, b) => {
    const [x, y] = [a, b].map((v) => T.next(v, { closes: state.closes[v.id] }));
    return x.group - y.group || x.due - y.due || (b.updatedAt || b.date) - (a.updatedAt || a.date);
  },
  new: (a, b) => (b.updatedAt || b.date) - (a.updatedAt || a.date),
  employer: (a, b) => firm(a).localeCompare(firm(b), 'en-GB') || b.date - a.date,
};

const sentButton = (a) =>
  el('button', {
    type: 'button',
    className: 'small',
    textContent: 'I sent it',
    dataset: { key: `sent:${a.id}` },
    attrs: { 'aria-label': `I sent it: ${named(a)}` },
    onclick: () => change({ action: 'sent', ids: [a.id] }, `${firm(a)} is marked as applied.`),
  });

/** The other answer to “Did it?”: it is asked once, and the application is one still to send. */
const notSentButton = (a) =>
  el('button', {
    type: 'button',
    className: 'small',
    textContent: 'No',
    dataset: { key: `not-sent:${a.id}` },
    attrs: { 'aria-label': `No, it didn’t go through: ${named(a)}` },
    onclick: () => change({ action: 'not-sent', ids: [a.id] }, `${firm(a)} stays marked as not sent.`),
  });

/** What's next for an application, and under it what that rests on: its last email, or when an unsent one is put away. */
function nextCell(a) {
  const last = newest(a);
  const from = H.oldFrom(a, tidying());
  const why = last && last.kind !== 'sent' ? `${last.subject || eventWords(last)} · ${dateText(last.at)}` : '';
  const dated = dates.next(a, page);
  const need = dated ? dated.need : needWords(a);
  return el(
    'td',
    { className: 'latest' },
    need
      ? el('div', { className: T.next(a, { closes: state.closes[a.id] }).group < 3 ? 'need' : '', textContent: need })
      : null,
    ...((dated && dated.nodes) || []),
    why ? el('div', { className: 'muted small', textContent: why, title: last.quote || '' }) : null,
    from && from - Date.now() < 7 * DAY
      ? el('div', { className: 'muted small', textContent: `Goes to Old attempts on ${dateText(from)}` })
      : null,
  );
}

function appRow(a) {
  const open = state.open.has(a.id);
  return el(
    'tr',
    { dataset: { id: a.id }, className: `app stage-${a.stage}` },
    el(
      'td',
      { className: 'firm' },
      el('strong', { textContent: firm(a) }),
      a.location ? el('div', { className: 'muted small', textContent: a.location }) : null,
    ),
    el('td', { className: 'role' }, roleText(a), secondGo(a), records.link(a, page)),
    el(
      'td',
      { className: 'stage-cell' },
      pill(a.stage, T.stageWords(a)),
      a.manual ? el('div', { className: 'muted small yours', textContent: 'Set by you' }) : null,
    ),
    el('td', { className: 'when', textContent: whenWords(a), title: new Date(a.date).toLocaleString('en-GB') }),
    nextCell(a),
    el(
      'td',
      { className: 'more' },
      a.stage === 'filled' ? sentButton(a) : null,
      a.stage === 'filled' && a.pressed ? notSentButton(a) : null,
      el('button', {
        type: 'button',
        className: 'small ghost',
        textContent: open ? 'Less' : 'More',
        dataset: { key: `more:${a.id}` },
        attrs: {
          'aria-expanded': String(open),
          'aria-label': `${open ? 'Less' : 'More'} about ${named(a)}`,
          ...(open ? { 'aria-controls': `detail-${a.id}` } : {}),
        },
        onclick: () => {
          if (state.open.has(a.id)) state.open.delete(a.id);
          else state.open.add(a.id);
          keepingFocus(renderList);
        },
      }),
    ),
  );
}

function renderList() {
  renderChips();
  const none = !state.apps.length;
  const test = (FILTERS.find((f) => f[0] === state.filter) || FILTERS[0])[2];
  const shown = state.apps
    .filter(test)
    .filter((a) => !state.query || matches(a, state.query))
    .sort(SORTS[state.sort]);
  $('#tools').hidden = $('#filters').hidden = none;
  $('#apps tbody').replaceChildren(
    ...shown.flatMap((a) => [appRow(a), state.open.has(a.id) ? detailRow(a) : []].flat()),
  );
  $('#apps').hidden = !shown.length;
  $('#empty').hidden = !!shown.length;
  if (!shown.length) $('#empty').replaceChildren(...emptyWords(none));
  renderEarlier();
  renderOld();
}

/** Why the list is empty, and what to do about it. */
function emptyWords(none) {
  if (!none)
    return [
      el('p', { textContent: state.query ? `Nothing matches “${state.query}”.` : 'No applications at this stage.' }),
      el('button', {
        type: 'button',
        className: 'small',
        textContent: 'Show them all',
        onclick: () => {
          state.query = $('#search').value = '';
          show('all');
        },
      }),
    ];
  if (state.settings.logApplications === false)
    return [
      el('h3', { textContent: 'The application log is off' }),
      el('p', {
        className: 'muted',
        textContent: 'Switch on Settings › Settings › “Keep an application log” to see what you fill here.',
      }),
    ];
  return [
    el('h3', { textContent: state.old.length ? 'Nothing in progress' : 'Nothing here yet' }),
    el(
      'p',
      { className: 'muted' },
      'Open a job application and press ',
      el('kbd', { textContent: 'Alt+Shift+F' }),
      ' to fill it. It shows up here by itself, and is marked Applied when the page says it was sent.',
    ),
    el('a', { className: 'button', href: 'jobs.html', textContent: 'Find jobs to apply to' }),
  ];
}

/**
 * Applications from before JobToFill looked for the page that says one was sent, in the list or put away since: only
 * you know. None of them is deleted until this has been shown (housekeeping.js goneFrom), and it shows until answered.
 */
function renderEarlier() {
  const tidy = tidying();
  const list = H.earlier([...state.apps, ...state.old], tidy);
  $('#earlier').hidden = !list.length;
  if (!list.length) return;
  if (!tidy.asked && document.visibilityState === 'visible') {
    tidy.asked = state.tidy.asked = Date.now();
    store.setTidy({ asked: tidy.asked }).catch(() => {});
  }
  const one = list.length === 1;
  const listed = list.filter((a) => !a.old);
  const by = Math.max(0, ...listed.map((a) => H.oldFrom(a, tidy) || 0));
  const gone = list.map((a) => H.goneFrom(a, tidy)).filter(Boolean);
  const rest = by
    ? `the rest move to Old attempts by ${dateText(by)}, where you can still restore them for ${H.OLD_DAYS} days.`
    : gone.length
      ? `the rest are deleted from Old attempts, the first on ${dateText(Math.min(...gone))}.`
      : '';
  $('#earlier-text').textContent =
    `JobToFill can’t tell whether ${one ? 'the application' : `the ${list.length} applications`} you filled before ${dateText(tidy.since)} ${one ? 'was' : 'were'} sent. ` +
    (rest ? `Say which you sent: ${rest}` : 'Say which you sent, so the counts above are right.');
  $('#earlier-sent').textContent = one ? 'I sent it' : 'I sent all of these';
  $('#earlier-none').textContent = one ? 'I didn’t send it' : 'I didn’t send these';
  $('#earlier-show').hidden = listed.length
    ? state.filter === 'filled' || listed.length === state.apps.length
    : $('#old').open;
  $('#earlier-show').onclick = () => {
    if (listed.length) return show('filled');
    $('#old').open = true;
    $('#old-title').scrollIntoView({ block: 'nearest' });
    $('#old-title').focus();
  };
  $('#earlier-sent').onclick = () =>
    change({ action: 'sent', ids: list.map((a) => a.id) }, `${plural(list.length, 'application')} marked as applied.`);
  $('#earlier-none').onclick = async () => {
    const answer = async (answered) => {
      await store.setTidy({ answered });
      await refresh();
    };
    await answer(Date.now());
    note(one ? 'It stays marked as not sent.' : 'They stay marked as not sent.', () => answer(0));
  };
}

/** The old attempts: filled, never sent as far as is known, and leaving by themselves. */
function renderOld() {
  const list = state.old;
  $('#old').hidden = !list.length;
  $('#old-title').textContent = `Old attempts (${list.length})`;
  const tidy = tidying();
  $('#old-text').textContent =
    'Filled, with no sign you sent them. They aren’t counted above. ' +
    (tidy.days ? `Each is deleted ${H.OLD_DAYS} days after it came here.` : 'They stay until you delete them.');
  const act = (a, textContent, message, said, className = 'small') =>
    el('button', {
      type: 'button',
      className,
      textContent,
      dataset: { key: `${message.action}:${a.id}` },
      attrs: { 'aria-label': `${textContent}: ${named(a)}` },
      onclick: () => change({ ids: [a.id], ...message }, said),
    });
  // One that isn't here for its age: the same job as another, whose row has what this one had.
  const why = (a) => {
    const other = T.keeper([...state.apps, ...state.old], a.old.into || a.old.again);
    if (!other || other === a) return '';
    return a.old.into ? ` · the same application as ${named(other)}` : ` · filled again on ${dateText(other.date)}`;
  };
  $('#old-list').replaceChildren(
    ...list.map((a) => {
      const gone = H.goneFrom(a, tidy);
      return el(
        'li',
        { dataset: { id: a.id } },
        el(
          'div',
          { className: 'old-what' },
          el('strong', { textContent: firm(a) }),
          roleText(a),
          el('span', {
            className: 'muted small',
            textContent: `Filled ${dateText(a.date)}${why(a)}${gone ? ` · deleted on ${dateText(gone)}` : ''}`,
          }),
        ),
        el(
          'div',
          { className: 'row' },
          act(a, 'Restore', { action: 'restore' }, `${firm(a)} is back in your applications.`),
          a.old.into ? null : act(a, 'I sent it', { action: 'sent' }, `${firm(a)} is marked as applied.`),
          act(a, 'Delete', { action: 'delete-old' }, `Deleted ${firm(a)}.`, 'small danger'),
        ),
      );
    }),
  );
}

/* ------------------------------------------------------------------ CSV */

function toCsv(apps) {
  const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const header = [
    'Date filled',
    'Date applied',
    'Employer',
    'Role',
    'Stage',
    'Got as far as',
    'Stage since',
    'Latest email',
    'Latest email date',
    'Location',
    'Application page',
    'Job posting',
    'Site',
    'Fields filled',
    'Profile',
    'Notes',
    ...dates.COLUMNS,
  ];
  const rows = apps.map((a) => {
    const e = employer(a);
    const last = newest(a);
    const iso = (ms) => (ms ? J.localDay(ms) : '');
    return [
      iso(a.date),
      iso(T.sentAt(a)),
      e.company,
      e.role,
      T.stageWords(a),
      a.stage === 'filled' ? '' : T.LABELS[a.reached] || '',
      iso(a.stageAt),
      last ? last.subject : '',
      last ? iso(last.at) : '',
      a.location,
      a.url,
      a.jobUrl,
      a.host,
      a.filled,
      a.profile,
      a.notes,
      ...dates.cells(a, page),
    ];
  });
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\n');
}

/* ---------------------------------------------------------------- write */

/**
 * A change, made by the background (see editApplications), then the page drawn again from what is stored. → what the
 * background says of it ({ undo }), or null when it couldn't be made. `done`: the list it was chosen from (busy).
 */
async function edit(message, { quiet = false, done = null } = {}) {
  const r = await send({ type: 'jtf:tracker-edit', ...message }).catch((err) => ({
    error: String(err.message || err),
  }));
  if (r && r.error) renderStatus(`Couldn’t save that: ${r.error}`);
  if (!quiet) await refresh(done);
  return r && r.error ? null : r || {};
}

let noteTimer = null;
/** Say what was just done, with the way back: a line over the page's foot, so nothing moves under the pointer. */
function note(text, undo) {
  const line = $('#note');
  clearTimeout(noteTimer);
  const lost = document.activeElement === document.body;
  const button =
    undo &&
    el('button', {
      type: 'button',
      className: 'small',
      textContent: 'Undo',
      onclick: async () => {
        await undo();
        line.replaceChildren();
        $('#search').focus({ preventScroll: true });
      },
    });
  line.replaceChildren(el('span', { textContent: text }), ...(button ? [button] : []));
  if (button && lost) button.focus({ preventScroll: true });
  const clear = () =>
    line.matches(':hover, :focus-within') ? (noteTimer = setTimeout(clear, 4000)) : line.replaceChildren();
  noteTimer = setTimeout(clear, 12000);
}

/** A change that can be taken back: that change alone, whatever has happened to the application since. */
async function change(message, said) {
  const r = await edit(message);
  if (r) note(said, r.undo && (() => edit({ action: 'put-back', undo: r.undo })));
}

async function check() {
  if (state.checking || !following()) return;
  state.checking = true;
  $('#check').disabled = true;
  renderStatus();
  const r = await send({ type: 'jtf:tracker-check' }).catch((err) => ({ error: String(err.message || err) }));
  state.checking = false;
  $('#check').disabled = false;
  await refresh();
  if (state.pending) state.tracker = await store.getTracker(); // a note is being typed: the line above it alone
  renderStatus(r && r.error ? `Couldn’t read your inbox: ${r.error}` : undefined);
}

/* --------------------------------------------------------------- render */

/** What the parts of this page kept in their own files (tonight.js, record.js, dates.js) are given of it. */
const page = { state, send, edit, change, note, refresh, firm, named, employer, dateText, eventWords, plural };

function render() {
  keepingFocus(() => {
    records.render(page);
    tonight.render(page);
    renderSetup();
    renderFunnel();
    renderUnsorted();
    renderList();
  });
  $('#page').hidden = false;
}

/**
 * Is the person typing in a box of the page, or pressing a button of it? A drawing would take either from under them.
 * Not in a list they have just chosen from (`done`, or the copy of it drawn since), which keeps the focus.
 */
function busy(done) {
  const active = document.activeElement;
  const typing =
    active &&
    active !== done &&
    !(done && active.dataset.key && active.dataset.key === done.dataset.key) &&
    active.matches &&
    active.matches('textarea, input:is([type="text"], [type="date"], [type="time"]), select') &&
    active.closest('#apps, #unsorted');
  return state.pressing || !!typing;
}

/** Drawn again from storage: at once, or as soon as the person is done with the box or the button they are in. */
async function refresh(done) {
  state.pending = true;
  if (busy(done)) return;
  const turn = ++state.turn;
  await load();
  if (busy(done) || turn !== state.turn) return; // taken up while it was read; or a later call draws what is newer
  state.pending = false;
  render();
}

/** What was put off is drawn once a box is left or a press has done its work (its click comes first). */
const settled = () =>
  setTimeout(() => {
    state.pressing = false;
    if (state.pending) refresh();
  }, 0);

/** Open at one application (#app-…: “See what I sent” on a page): shown whatever is filtered, unfolded, in view. */
function showOne() {
  const id = (location.hash.match(/^#app-(.+)$/) || [])[1];
  if (id && state.old.some((a) => a.id === id)) {
    $('#old').open = true;
    $(`#old-list [data-id="${CSS.escape(id)}"]`).scrollIntoView({ block: 'center' });
    return;
  }
  if (!id || !state.apps.some((a) => a.id === id)) return;
  Object.assign(state, { filter: 'all', query: '' });
  $('#search').value = '';
  state.open.add(id);
  records.unfold(id);
  refresh().then(() => {
    const row = document.querySelector(`.app[data-id="${CSS.escape(id)}"]`);
    if (row) row.scrollIntoView({ block: 'start' });
  });
}

async function boot() {
  await load();
  render();
  showOne();
  window.addEventListener('hashchange', showOne);
  $('#track').addEventListener('change', async (e) => {
    state.settings = await store.saveSettings({ trackApplications: e.target.checked });
    render();
    if (following()) check();
  });
  $('#stop-tracking').addEventListener('click', async () => {
    state.settings = await store.saveSettings({ trackApplications: false });
    render();
  });
  $('#open-email').addEventListener('click', () =>
    api.tabs.create({ url: api.runtime.getURL('options/options.html#email') }),
  );
  $('#check').addEventListener('click', check);
  $('#search').addEventListener('input', (e) => {
    state.query = e.target.value.trim();
    renderList();
  });
  $('#sort').addEventListener('change', (e) => {
    state.sort = e.target.value;
    renderList();
  });
  $('#old-delete').addEventListener('click', () => {
    const ids = state.old.map((a) => a.id);
    if (confirm(`Delete ${plural(ids.length, 'old attempt')} for good?`))
      change({ action: 'delete-old', ids }, `Deleted ${plural(ids.length, 'old attempt')}.`);
  });
  $('#export').addEventListener('click', () =>
    download(new Blob([toCsv(state.apps)], { type: 'text/csv' }), 'jobtofill-applications.csv'),
  );
  document.addEventListener('focusout', () => setTimeout(() => state.pending && refresh(), 0));
  document.addEventListener('pointerdown', () => (state.pressing = true), true);
  for (const type of ['pointerup', 'pointercancel', 'dragend', 'keydown'])
    document.addEventListener(type, settled, true);
  // Let go where no event says so: on a list's own menu, or outside the window. (A box says "change" as it is left.)
  document.addEventListener('change', (e) => e.target.matches('select') && settled(), true);
  document.addEventListener('pointermove', (e) => state.pressing && !e.buttons && settled(), true);
  window.addEventListener('blur', settled);
  window.addEventListener('pagehide', () => [...state.drafts.keys()].forEach(saveNote));
  // Opened in a tab behind: what it asks counts as asked once it is looked at.
  document.addEventListener('visibilitychange', () => renderEarlier());
  // A fill, a look at the inbox or another page changing the log or the settings: drawn again.
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (
      Object.keys(changes).some((k) =>
        /^(history|tracker|settings|nylas|tidy|shortlist:.*|tonight:.*|record:.*)$/.test(k),
      )
    )
      refresh();
  });
  // A look at the inbox as the page opens, unless one ran in the last ten minutes.
  const run = state.tracker && state.tracker.lastRun;
  if (following() && (!run || Date.now() - run.at > 10 * 60000)) check();
}

boot();
