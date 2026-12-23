/* JobToFill — find and shortlist opportunities. No network request until Load listings or Refresh. */
import { $, $$, api, el, plural, requestAiConsent } from '../ui/common.js';
const { jobs: J, store, discover: D, housekeeping: H, night, formAddress, employer } = globalThis.JTF;
const size = 30;
let profile,
  profiles = {},
  key,
  history = [],
  jobs = [],
  ranked = [],
  saved = new Map(),
  showingSaved = false,
  sorted = 'match', // the results' order: the shortlist has its own, by deadline
  loaded = false,
  limit = size;
const date = (iso) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const shortDate = (at) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
/** The same, with the year of one from another season: an attempt put away can be from last autumn. */
const pastDate = (at) => shortDate(at) + (Date.now() - at > 300 * 86400000 ? ' ' + new Date(at).getFullYear() : '');
const number = (n) => n.toLocaleString('en-GB');
const option = (value, textContent = value) => el('option', { value, textContent });
const interests = () => $$('#interests input:checked').map((e) => e.value);
const scope = () => ({
  group: $('#group').value,
  season: Number($('#season').value),
  events: $('#events').checked,
  extras: $('#extras').checked,
  includeSimplify: $('#simplify').checked,
});
const warning = (text) => {
  $('#notice').textContent = text;
};

function readSaved(items) {
  return new Map(J.merge(J.restore(items)).map((r) => [r.key, r]));
}
const withLock = (name, write) => (navigator.locks ? navigator.locks.request(name, write) : write());
const plain = (map) => JSON.stringify([...readSaved([...map.values()]).values()]);
function syncSaved(items) {
  const next = readSaved(items);
  if (plain(next) === plain(saved)) return; // this page's own change, already shown
  saved = next;
  updateCounts();
  if (showingSaved) rerank();
  else for (const button of $$('#roles .save')) paintSaved(button, button.roleInfo);
}

/** Tonight's list changed: drawn again only when another role joined it or left it, not for each thing one says. */
async function syncTonight() {
  const on = () => ranked.filter((r) => showingSaved && listed(r)).map((r) => r.key);
  const before = on().join();
  tonight = await store.getTonight(profile.id);
  if (on().join() !== before) render(false);
}

// Roles taken off the shortlist while it is open stay in their place until it is left: Save puts one back as it was,
// with its star and note.
const removed = new Map();

/** Change the shortlist as it is now, whichever tab wrote it last. → was it kept? */
async function changeSaved(change) {
  try {
    const list = await store.updateShortlist(profile.id, (items) => {
      const current = readSaved(items);
      change(current);
      return [...current.values()];
    });
    saved = readSaved(list);
    updateCounts();
    return true;
  } catch (err) {
    warning(/is full/.test(err.message) ? err.message : 'Couldn’t change the shortlist. Please try again.');
    return false;
  }
}

/** Store public records and the person's marks only, never the skill matches, score or user's typed search. */
async function toggleSave(r, button) {
  button.disabled = true;
  const adding = !saved.has(r.key);
  const item = removed.get(r.key) || jobs.find((j) => j.key === r.key);
  const before = saved.get(r.key);
  if (before) removed.set(r.key, before); // before the write: its news may be here before its answer
  await changeSaved((current) => {
    if (!adding) current.delete(r.key);
    else if (item) current.set(r.key, { savedAt: Date.now(), ...item });
  });
  if (saved.has(r.key)) removed.delete(r.key);
  button.disabled = false;
  paintSaved(button, r);
  const card = button.closest('.posting');
  card.classList.toggle('gone', showingSaved && !saved.has(r.key));
  if (document.activeElement === document.body) button.focus({ preventScroll: true });
}

/** Star a saved role or put a note on it: either keeps it on the shortlist after it closes. */
async function mark(r, marks) {
  if (saved.has(r.key)) Object.assign(saved.get(r.key), marks); // shown already, so the write's news draws nothing again
  const done = await changeSaved((current) => {
    const role = current.get(r.key);
    if (role) current.set(r.key, Object.assign(role, marks));
  });
  if (done) Object.assign(r, marks);
  else saved = readSaved(await store.getShortlist(profile.id).catch(() => [...saved.values()]));
  return done;
}
function updateCounts() {
  $('#saved').textContent = 'Shortlist (' + number(saved.size) + ')';
}
function paintSaved(button, r) {
  const yes = saved.has(r.key);
  button.setAttribute('aria-pressed', String(yes));
  button.setAttribute('aria-label', (yes ? 'Saved' : 'Save') + ' · ' + r.title + ' at ' + r.company);
  button.title = yes ? 'Take it off your shortlist' : '';
  button.textContent = yes ? 'Saved ✓' : 'Save';
}

/** The star and the note of a saved role, and, once it has closed, how long it stays. */
function marksOf(r) {
  const about = r.title + ' at ' + r.company;
  const until = el('p', { className: 'muted small until' });
  const paint = () => {
    star.setAttribute('aria-pressed', String(!!r.star));
    star.textContent = r.star ? '★ Starred' : '☆ Star';
    add.textContent = r.note ? 'Edit note' : 'Add a note';
    text.textContent = r.note || '';
    text.hidden = !r.note || !box.hidden;
    if (!r.shut) return;
    const gone = H.roleGone({ ...r, closedAt: r.closedAt || Date.now() }, () => !!(r.app && r.app.sent));
    until.textContent = gone ? 'Leaves your shortlist on ' + shortDate(gone) : 'Stays on your shortlist';
  };
  const star = el('button', {
    type: 'button',
    className: 'small star',
    attrs: { 'aria-label': 'Star · ' + about },
    onclick: async () => (await mark(r, { star: !r.star })) && paint(),
  });
  let timer = null;
  const keep = async () => {
    clearTimeout(timer);
    if (box.value.trim() !== (r.note || '') && (await mark(r, { note: box.value.trim() }))) paint();
  };
  const box = el('textarea', {
    rows: 2,
    hidden: true,
    value: r.note || '',
    placeholder: 'Who to ask, what to mention…',
    attrs: { 'aria-label': 'Note on ' + about },
    onchange: keep,
    // As it is typed: a tab closed on it never says "change".
    oninput: () => {
      clearTimeout(timer);
      timer = setTimeout(keep, 500);
    },
  });
  const text = el('p', { className: 'own-note' });
  const add = el('button', {
    type: 'button',
    className: 'link small',
    attrs: { 'aria-expanded': 'false', 'aria-label': 'Note · ' + about },
    onclick: () => {
      box.hidden = !box.hidden;
      add.setAttribute('aria-expanded', String(!box.hidden));
      paint();
      if (!box.hidden) box.focus();
    },
  });
  paint();
  return el('div', { className: 'marks' }, el('div', { className: 'row' }, star, add, until), text, box);
}

/** A role's own board says it has closed, or shows it (again). It moves to where it belongs when the list is next drawn. */
async function boardSays(r, closed) {
  const listed = jobs.find((j) => j.key === r.key);
  if (listed) listed.goneAt = closed ? Date.now() : 0;
  if (saved.has(r.key) && !!saved.get(r.key).goneAt !== closed) await mark(r, { goneAt: closed ? Date.now() : 0 });
}

/** One explicit board check. Results belong to this profile and page only, never to the public list cache. */
const checks = new Map();
const expanded = new Set();
function checkButton(r, info) {
  if (!J.lookup(r.url)) return null;
  const panel = el('div', { className: 'evidence small', hidden: true, attrs: { 'aria-live': 'polite' } });
  info.append(panel);
  const button = el('button', {
    type: 'button',
    className: 'link small',
    textContent: 'Check advert',
    attrs: { 'aria-expanded': 'false' },
  });
  button.onclick = async () => {
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
    button.textContent = panel.hidden ? 'Check advert' : 'Hide check';
    if (panel.hidden) {
      expanded.delete(r.key);
      return;
    }
    expanded.add(r.key);
    panel.textContent = 'Reading the job board…';
    const prev = checks.get(r.key);
    if (!prev || Date.now() - prev.at > 600000)
      checks.set(r.key, {
        at: Date.now(),
        pending: J.check(r, profile, (url, opts) => fetch(url, opts)).catch(() => ({ status: 'unknown' })),
      });
    const check = checks.get(r.key);
    const result = await check.pending;
    // Kept with the saved role, whether or not this is still on show: its shortlist then says Closed.
    if (/^(found|closed)$/.test(result.status)) await boardSays(r, result.status === 'closed');
    if (checks.get(r.key) !== check || !panel.isConnected) return;
    if (result.status !== 'found') {
      expanded.delete(r.key);
      checks.delete(r.key);
      panel.textContent =
        result.status === 'closed'
          ? 'This job has closed.'
          : result.status === 'missing'
            ? 'The board couldn’t find this advert. It may have closed.'
            : result.status === 'different'
              ? 'The board returned a different role or employer. Check the link before applying.'
              : 'Couldn’t confirm the advert. Open the employer’s link to check.';
      return;
    }
    panel.replaceChildren(
      el('strong', { textContent: [result.title, result.location].filter(Boolean).join(' · ') }),
      el('p', {
        textContent: result.skills.length
          ? 'Your skills mentioned in the advert include ' + result.skills.join(', ') + '.'
          : 'No direct matches to your saved skills in the text.',
      }),
    );
    if (result.noAi) panel.append(el('p', { className: 'urgent', textContent: globalThis.JTF.util.NO_AI_REASON }));
    if (result.example)
      panel.append(
        el(
          'p',
          {},
          el('strong', { textContent: 'From ' + result.example.source + ' · ' }),
          el('span', { textContent: result.example.text }),
        ),
      );
    if (result.requirements.length)
      panel.append(
        el(
          'ul',
          {},
          result.requirements.map((textContent) => el('li', { textContent })),
        ),
      );
  };
  if (expanded.has(r.key) && Date.now() - checks.get(r.key)?.at < 600000) button.onclick();
  return button;
}

/* ------------------------------------------------- got ready together */

const ticked = new Set(); // roles of the shortlist picked to be got ready, by their keys
let tonight = []; // what is on tonight's list already
let plan = null; // what getting them ready comes to: { ai: '' or why no letters are written, cv }

/** Where a role stands on tonight's list, or null: one whose tab was closed is there to be asked for again. */
const listed = (r) => {
  const item = night.find(tonight, { key: r.key, url: r.url, form: formAddress.of(r.url) });
  return item && !night.over(item) ? item : null;
};
/** Can a role be got ready? One of the shortlist, open, with a page of its own, not applied to and not on the list. */
const canGetReady = (r) =>
  showingSaved &&
  saved.has(r.key) &&
  !r.shut &&
  !r.board &&
  r.state !== 'Upcoming' &&
  !(r.app && r.app.sent) &&
  !listed(r);

/** The employer and place of a role, with the box that picks it. */
function tickOf(r, words) {
  const box = el('input', {
    type: 'checkbox',
    checked: ticked.has(r.key),
    attrs: { 'aria-label': 'Get ready · ' + r.title + ' at ' + r.company },
    onchange: () => {
      ticked[box.checked ? 'add' : 'delete'](r.key);
      said = '';
      renderBar();
    },
  });
  return el('label', { className: 'check employer tick' }, box, el('span', { textContent: words }));
}

const PLAN = {
  ai: (n) => 'Writes ' + plural(n, 'letter') + ' and ' + plural(n, 'CV') + ' with your AI key.',
  cv: () => 'No AI key: each form is filled with your usual CV.',
  bare: () => 'No AI key, and your profile has no CV: each form is filled from the rest of it.',
};
const planned = () => (!plan || plan.ai === '' || plan.ai === 'consent' ? 'ai' : plan.cv ? 'cv' : 'bare');
const DONE = {
  ai: 'JobToFill opens each one and writes its cover letter and CV. A form is filled when you open its tab. Nothing is sent.',
  cv: 'JobToFill opens each one. A form is filled, with your usual CV, when you open its tab. Nothing is sent.',
  bare: 'JobToFill opens each one. A form is filled when you open its tab. Nothing is sent.',
};
let said = ''; // what the last press did, until something else is ticked

/** The bar under the shortlist, while anything on it is ticked, and what the last press did. */
function renderBar() {
  const able = new Map(ranked.filter(canGetReady).map((r) => [r.key, r]));
  for (const k of ticked) if (!able.has(k)) ticked.delete(k);
  const n = ticked.size;
  const shown = new Set($$('#roles .tick input:checked').map((e) => e.closest('.posting').dataset.key));
  const unseen = [...ticked].filter((k) => !shown.has(k)).length;
  $('#ready-bar').hidden = !showingSaved || (!n && !said);
  $('#ready-row').hidden = !n;
  $('#ready-count').textContent = plural(n, 'role') + (unseen ? ' (' + unseen + ' not shown)' : '');
  $('#ready').textContent = n === 1 ? 'Get it ready' : 'Get these ready';
  const words = n ? (plan ? PLAN[planned()](n) : '') : said;
  if ($('#ready-said').textContent !== words) $('#ready-said').textContent = words;
  $('#ready-list').hidden = !said;
  if (n && !plan) askPlan();
}

async function askPlan() {
  plan = await api.runtime.sendMessage({ type: 'jtf:night-plan' }).catch(() => null);
  if (plan && !plan.error) renderBar();
  else plan = null;
}

/** Put the ticked roles on tonight's list: each is opened in its turn, and its letter and CV written. */
async function getReady() {
  const consent = plan && plan.ai === 'consent' ? requestAiConsent() : null; // straight from the press, or Firefox refuses
  const roles = ranked
    .filter((r) => ticked.has(r.key))
    .map(({ url, company, title, closes, key }) => ({ url, company, role: title, closes, key }));
  $('#ready').disabled = true;
  if (consent) await consent;
  const r = await api.runtime.sendMessage({ type: 'jtf:night-add', roles }).catch((err) => ({ error: err.message }));
  $('#ready').disabled = false;
  if (!r || r.error)
    return warning('Couldn’t get them ready' + (r && r.error ? ': ' + r.error : '. Please try again.'));
  await askPlan();
  said = [
    r.added ? DONE[planned()] : '',
    r.full ? 'Tonight’s list is full: ' + plural(r.full, 'role was', 'roles were') + ' left out.' : '',
    ...(r.sent || []).map((x) => `${x.company || x.role || 'One of them'} was left out: you applied to it ${x.when}.`),
    !r.added && !r.full && !(r.sent || []).length ? 'They are on tonight’s list already.' : '',
  ]
    .filter(Boolean)
    .join(' ');
  ticked.clear();
  tonight = await store.getTonight(profile.id);
  render(false);
  $('#ready-list').focus({ preventScroll: true });
}

/** What the log says of a role: [its words, their tone, what they mean where that needs saying]. */
function appliedWords({ sent, at, stage, ended, tried, likely }) {
  if (likely)
    return [
      'Looks applied, ' + pastDate(at),
      'unsent',
      'You applied to a role of this name at this employer, at another address. Check it isn’t this one.',
    ];
  if (tried) return ['Tried ' + pastDate(at) + ', not sent', 'unsent'];
  if (stage === 'rejected') return ['Turned down' + (ended ? ' ' + pastDate(ended) : ''), ''];
  return sent ? ['Applied ' + pastDate(at), 'sent'] : ['Filled ' + pastDate(at) + ', not sent', 'unsent'];
}

function row(r) {
  const title = el('a', {
    className: 'title',
    textContent: r.title,
    href: r.url,
    target: '_blank',
    rel: 'noreferrer noopener',
  });
  const save = el('button', { type: 'button', className: 'save', onclick: () => toggleSave(r, save) });
  save.roleInfo = r;
  paintSaved(save, r);
  const line = (textContent, className = 'muted small') => el('p', { textContent, className });
  const badges = [];
  const chip = (textContent, tone = '', title = '') =>
    badges.push(el('span', { className: 'pill ' + tone, textContent, ...(title && { title }) }));
  if (r.app) chip(...appliedWords(r.app));
  if (showingSaved && listed(r)) chip('On tonight’s list', 'sent');
  if (r.shut) chip('Closed', 'warn');
  else if (r.state !== 'Listed') chip(r.state, r.state === 'Upcoming' ? '' : 'warn');
  if (r.board) chip('Search page');
  if (r.rolling) chip('Rolling');
  if (r.conflict) chip('Dates differ', 'warn');
  for (const m of r.materials) chip(m);
  const timing =
    r.state === 'Upcoming'
      ? 'Opens ' + date(r.opens)
      : r.closes
        ? (r.state === 'Closed' ? 'Closed ' : r.due === 0 ? 'Due today · ' : r.due === 1 ? 'Due tomorrow · ' : 'Due ') +
          date(r.closes)
        : 'No deadline listed';
  const places = J.displayLocations(r.locations);
  const location = places.slice(0, 3).join(' · ') + (places.length > 3 ? ' +' + (places.length - 3) : '');
  const where = [r.company, location].filter(Boolean).join('  ·  ');
  const info = el(
    'div',
    { className: 'info' },
    canGetReady(r) ? tickOf(r, where) : line(where, 'employer'),
    title,
    line([r.kind, r.sources.join(' + '), new URL(r.url).hostname].join('  ·  ')),
    r.says ? line('Trackr: ' + r.says) : null,
    badges.length ? el('div', { className: 'badges' }, badges) : null,
    r.reasons.length ? line('Matches ' + r.reasons.join(' · '), 'match small') : null,
    showingSaved ? marksOf(r) : null,
  );
  return el(
    'li',
    { className: 'posting' + (showingSaved && !saved.has(r.key) ? ' gone' : ''), dataset: { key: r.key } },
    info,
    el(
      'div',
      { className: 'timing' },
      r.goneAt
        ? line('No longer taking applications')
        : line(timing, r.due != null && r.due >= 0 && r.due <= 7 ? 'urgent' : ''),
      r.state !== 'Upcoming' && (r.posted || r.opens)
        ? line((r.posted ? 'Posted ' : 'Opened ') + date(r.posted || r.opens))
        : null,
      save,
      checkButton(r, info),
    ),
  );
}

/** Render just the first page of cards. Filters never refetch the lists. */
function render(reset = true) {
  if (reset) limit = size;
  const query = J.queryTerms($('#query').value);
  const kind = $('#kind').value,
    order = $('#order').value,
    soon = $('#soon').checked;
  const hide = !showingSaved && $('#hide').checked,
    upcoming = showingSaved || $('#upcoming').checked;
  const list = ranked.filter(
    (r) =>
      (showingSaved || r.state !== 'Closed') &&
      (upcoming || r.state !== 'Upcoming') &&
      (!hide || !r.inLog) &&
      (!kind || r.kind === kind) &&
      (!soon || (r.due != null && r.due >= 0 && r.due <= 7)) &&
      J.matchesQuery(r, query),
  );
  const sent = (r) => (showingSaved && r.app && r.app.sent ? 1 : 0); // done with: after the ones still to send
  if (order === 'deadline') list.sort((a, b) => sent(a) - sent(b) || (a.closes || 'z').localeCompare(b.closes || 'z'));
  if (order === 'new') list.sort((a, b) => (b.posted || b.opens).localeCompare(a.posted || a.opens));
  const first = !showingSaved && !loaded;
  const nothing = showingSaved && !saved.size && !removed.size;
  const open = list.filter((r) => !r.shut);
  const shut = list.filter((r) => r.shut).sort((a, b) => (b.closes || '').localeCompare(a.closes || ''));
  $('#empty').hidden = !first;
  $('#empty-saved').hidden = !nothing;
  $('#count').textContent =
    first || nothing
      ? ''
      : open.length
        ? number(open.length) +
          ' ' +
          (open.length === 1 ? 'role' : 'roles') +
          ' · Check availability on the employer’s page.'
        : shut.length
          ? 'Nothing open on your shortlist.'
          : 'No matches. Try clearing a filter or adding another source.';
  $('#roles').replaceChildren(...open.slice(0, limit).map(row));
  $('#more').hidden = open.length <= limit;
  $('#closed').hidden = !shut.length;
  $('#closed-title').textContent = 'Closed (' + number(shut.length) + ')';
  $('#closed-roles').replaceChildren(...shut.map(row));
  renderBar();
}
function rerank() {
  const available = new Map(jobs.map((j) => [j.key, j]));
  // What the lists say now, with the person's own marks on it.
  const mine = new Map([...removed, ...saved]);
  const rows = showingSaved
    ? [...mine.values()].map((r) => ({ ...(available.get(r.key) || r), ...J.marksOf(r) }))
    : jobs.map((r) => ({ ...r, goneAt: r.goneAt || (saved.get(r.key) || {}).goneAt || 0 }));
  // (Sent under your “Finance” profile, it is applied to under “Tech” as well.)
  const log = employer.yours(history, profile, profiles);
  ranked = J.rank(rows, { profile, history: log, interests: interests(), among: showingSaved ? jobs : [] });
  if (showingSaved) for (const r of ranked) r.shut = H.closed(r, Date.now());
  const kind = $('#kind').value;
  const kinds = [...new Set(ranked.map((r) => r.kind))].sort();
  $('#kind').replaceChildren(option('', 'All role types'), ...kinds.map((k) => option(k)));
  if (kinds.includes(kind)) $('#kind').value = kind;
  render();
}
function view(savedOnly) {
  if (savedOnly !== showingSaved) {
    if (savedOnly) sorted = $('#order').value;
    $('#order').value = savedOnly ? 'deadline' : sorted;
  }
  showingSaved = savedOnly;
  removed.clear();
  ticked.clear();
  said = '';
  $('.layout').classList.toggle('on-shortlist', savedOnly);
  $('#results').setAttribute('aria-pressed', String(!savedOnly));
  $('#saved').setAttribute('aria-pressed', String(savedOnly));
  for (const id of ['#hide', '#upcoming']) $(id).closest('label').hidden = savedOnly;
  $('#query').value = '';
  $('#kind').value = '';
  $('#soon').checked = false;
  rerank();
}
async function load(refresh) {
  if ($('#feed-options').disabled) return;
  $('#feed-options').disabled = $('#refresh').disabled = true;
  const controller = new AbortController();
  const stop = $('#stop');
  stop.hidden = false;
  stop.onclick = () => controller.abort();
  warning('');
  $('#issues').hidden = true;
  const progress = $('#progress');
  progress.textContent = 'Reading public lists…';
  if (showingSaved) view(false);
  let last = 0;
  try {
    const { jobsCache } = await api.storage.local.get('jobsCache').catch(() => ({}));
    const result = await J.load(scope(), {
      cache: jobsCache,
      refresh,
      signal: controller.signal,
      fetch: (url, opts) => fetch(url, opts),
      progress: (n, total, snapshot) => {
        progress.textContent = 'Read ' + n + ' of ' + total + ' lists…';
        // Offer early results on a cold start, without reordering cards under a reader's pointer.
        if (
          !n ||
          n === total ||
          showingSaved ||
          refresh ||
          (loaded && (!last || n - last < 8)) ||
          $('#roles').matches(':hover, :focus-within') ||
          expanded.size
        )
          return;
        const batch = snapshot();
        if (batch.length) {
          last = n;
          jobs = batch;
          loaded = true;
          rerank();
        }
      },
    });
    jobs = result.jobs;
    loaded = true;
    stop.hidden = true;
    const { failures, total, stale, reused, limited, stopped } = result;
    progress.textContent =
      total -
      failures.length +
      ' of ' +
      total +
      ' lists available' +
      (reused ? ' · ' + reused + ' from the last 12 hours' : '') +
      '.';
    if (failures.length) {
      warning(
        (stopped ? 'Stopped early. ' : limited ? 'Trackr reached its request limit. ' : '') +
          plural(failures.length, 'list') +
          ' unavailable.' +
          (stale ? ' Showing earlier results for ' + stale + ' of them.' : ''),
      );
      $('#issues p').textContent = failures.join(' · ');
      $('#issues').hidden = false;
    }
    $('#refresh').hidden = false;
    rerank();
    // Only update a saved advert after all requested lists answered. A partial selection must
    // not discard another source's closing date. Re-read under the same lock as Save and Remove.
    if (saved.size && !failures.length && !reused) {
      const byKey = new Map(jobs.map((j) => [j.key, j]));
      await store
        .updateShortlist(profile.id, (items) => {
          const current = readSaved(items);
          let changed = false;
          for (const [id, old] of current) {
            const item = byKey.get(id);
            if (!item || !old.sources.every((source) => item.sources.includes(source))) continue;
            const next = { ...item, ...J.marksOf(old) };
            if (JSON.stringify(next) === JSON.stringify(old)) continue;
            current.set(id, next);
            changed = true;
          }
          return changed ? [...current.values()] : null;
        })
        .catch(() => warning('Couldn’t update the offline shortlist. Your previous saved roles are still available.'));
    }
    // A cache-only visit shouldn't read, copy and rewrite several megabytes again.
    if (reused === total) return;
    await withLock('jobsCache', async () => {
      const latest = await api.storage.local.get('jobsCache');
      await api.storage.local.set({ jobsCache: J.combineCache(latest.jobsCache, result.cache) });
    }).catch(() => {
      progress.textContent += ' Couldn’t keep a local copy.';
    });
  } catch {
    progress.textContent = '';
    warning('Couldn’t load these lists. Check your connection and try again.');
  } finally {
    stop.hidden = true;
    stop.onclick = null;
    $('#feed-options').disabled = $('#refresh').disabled = false;
  }
}

function sourcesChanged() {
  const trackr = $('#group').value !== 'none';
  $('#season').disabled = $('#events').disabled = !trackr;
  $('#load').disabled = !trackr && !$('#extras').checked && !$('#simplify').checked;
  $('#refresh').hidden = true;
  if (loaded) $('#progress').textContent = 'Showing the last search. Load listings to use the new sources.';
}

async function init() {
  ({
    profile,
    all: { profiles },
  } = await store.getActive());
  key = 'shortlist:' + profile.id;
  const prefs = 'jobInterests:' + profile.id;
  $('#profile').textContent = profile.name;
  const [data, log] = await Promise.all([api.storage.local.get([key, prefs]), store.getHistory()]);
  history = log;
  tonight = await store.getTonight(profile.id);
  saved = readSaved(data[key]);
  updateCounts();
  if (Array.isArray(data[prefs])) for (const e of $$('#interests input')) e.checked = data[prefs].includes(e.value);
  const groups = new Set(D.trackrBoards().map((b) => b.region + ' ' + b.industry));
  for (const name of groups) $('#group').append(option(name));
  const year = D.intake();
  for (const y of [year - 1, year, year + 1])
    $('#season').append(option(String(y), String(y) + ' · US finance also ' + (y + 1)));
  $('#season').value = String(year);
  $('#sources').addEventListener('submit', (e) => {
    e.preventDefault();
    load(false);
  });
  $('#sources').addEventListener('change', sourcesChanged);
  $('#refresh').onclick = () => load(true);
  $('#results').onclick = () => view(false);
  $('#saved').onclick = () => view(true);
  $('#ready').onclick = getReady;
  $('#ready-none').onclick = () => {
    for (const box of $$('#roles .tick input:checked')) box.checked = false;
    ticked.clear();
    renderBar();
  };
  $('#more').onclick = () => {
    limit += size;
    render(false);
  };
  for (const n of $$('.filters input, .filters select')) n.addEventListener('input', () => render());
  $('#interests').addEventListener('change', () => {
    rerank();
    api.storage.local.set({ [prefs]: interests() }).catch(() => warning('Couldn’t keep your interests.'));
  });
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[key]) syncSaved(changes[key].newValue);
    if (changes.settings || changes.aiKeys) plan = null; // asked for again with the next tick
    if (changes['tonight:' + profile.id]) syncTonight();
    if (changes.settings?.newValue?.activeProfileId && changes.settings.newValue.activeProfileId !== profile.id) {
      location.reload();
      return;
    }
    const updated = changes[prefs]?.newValue;
    const otherTab = Array.isArray(updated) && interests().join() !== updated.join();
    if (changes.history || changes.profiles || otherTab) {
      if (otherTab) for (const e of $$('#interests input')) e.checked = updated.includes(e.value);
      if (changes.profiles?.newValue?.[profile.id]) {
        profiles = changes.profiles.newValue;
        profile = profiles[profile.id];
        checks.clear();
        expanded.clear();
        $('#profile').textContent = profile.name;
      }
      if (changes.history) history = changes.history.newValue || [];
      rerank();
    }
  });
  sourcesChanged();
  // Back for the roles saved before: they are what there is to do. A first visit starts with where to look.
  if (saved.size) view(true);
}
init()
  .catch(() => warning('Couldn’t read your profile. Reopen Find jobs to try again.'))
  .finally(() => ($('#page').hidden = false));
