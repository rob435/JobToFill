/*
 * JobToFill — the panel beside the page: every question on it, what went in, who put it there, and what is left for
 * you. It reads the page's sheet (lib/sheets.js) and asks again when the page says it changed. Opened for one tab
 * (?tab=12), or by the browser's own button, when it follows the tab you are on and reads none you haven't had filled
 * or asked it to read. It writes nothing on the page itself: Fill this page, a row's box shown, an answer changed.
 */
import {
  $,
  api,
  el,
  NOT_ASKED,
  NOT_SETTINGS,
  plural,
  requestAiConsent,
  requestSiteAccess,
  tell,
} from '../ui/common.js';
import { drawBefore } from '../ui/before.js';
import {
  coming,
  doubtsOf,
  groups,
  liveLine,
  pieces,
  restsOn,
  shown,
  twice,
  unreadLine,
  verdict,
  WHO,
  whose,
} from './groups.js';
import { renderLook } from './look.js';
import { openRework, reworkable, tooLong } from './rework.js';

const { store, ai, application } = globalThis.JTF;

const FOLLOW = 45e3; // the page tells of changes this long after it was last asked
const AGAIN = 20e3; // asked again this often, while the panel can be seen
const PATIENCE = 30e3; // the longest an answer is waited for: a page still loading holds its own up
const query = new URLSearchParams(location.search);
const FIXED = Number(query.get('tab')) || 0; // the tab it was opened for; 0: the one you are on
const ALONE = query.has('page'); // a page of its own, in a tab

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---------------------------------------------------------- what it knows */

/** What is known of a tab. Kept while the panel is open, so going back to a tab shows it at once. */
const blank = (id) => ({
  id,
  asked: !!FIXED,
  view: null, // the sheet, as last read
  trouble: '', // 'closed' | 'off' | 'access' | the words of what went wrong
  run: null, // the last fill's check, or Apply for me
  ai: null, // the AI's last run
  notice: null, // what this panel's own Fill had to say
  before: null, // what there is to say before the application is begun (lib/before.js)
  filling: false, // Fill was pressed, here or elsewhere, and the page isn't settled yet
  loading: false,
  open: null, // the row that is open
  here: '', // the row whose box you are in on the page
  seen: new Map(), // rows opened and left: id -> the value read
  lines: new Set(), // ended lines you closed
});

const tabs = new Map();
let now = blank(FIXED);
let aiReady = false; // an AI model is connected: Fill this page asks it too

/** Say something to the background: once more when its worker was asleep, and plainly when the extension went away. */
async function ask(message) {
  for (let i = 0; ; i++) {
    try {
      return await api.runtime.sendMessage({ tabId: now.id, ...message });
    } catch (err) {
      if (!api.runtime.id || /context invalidated/i.test(err.message)) return { error: 'gone' };
      if (i) return { error: String(err.message || err) };
      await sleep(500);
    }
  }
}

/** What the parts are given: the sheet as last read, and what they may ask for. */
const ctx = {
  get tabId() {
    return now.id;
  },
  get view() {
    return now.view;
  },
  send: ask,
  refresh,
  go,
  set: (row, change) => ask({ type: 'jtf:sheet-set', frameId: row.frameId, id: row.id, was: row.value, ...change }),
};

/* ---------------------------------------------------------------- reading */

let going = null; // the read under way
let next = null; // the one that follows it
let afresh = false; // whoever asked last wants the page scanned again, changed or not

/** Read the page again: one read at a time, and one more after it for whatever changed meanwhile. */
function refresh({ fresh = false } = {}) {
  afresh = afresh || fresh;
  if (!going) {
    const tab = now;
    const patience = sleep(PATIENCE).then(() => {
      if (going !== mine || tab.view) return;
      tab.trouble = 'It gave no answer.'; // until it does
      draw();
    });
    const mine = Promise.race([read(), patience]).finally(() => {
      if (going === mine) going = null;
    });
    return (going = mine);
  }
  if (!next) {
    const after = going.then(() => {
      if (next !== after) return null; // another tab's by now
      next = null;
      return refresh();
    });
    next = after;
  }
  return next;
}

async function read() {
  const tab = now;
  const fresh = afresh;
  afresh = false;
  if (!tab.id) return;
  const how = tab.asked ? { asked: true } : { known: true };
  const [view, run, aiRun, first] = await Promise.all([
    ask({ type: 'jtf:sheet', tabId: tab.id, watch: FOLLOW, fresh, ...how }),
    ask({ type: 'jtf:run-status', tabId: tab.id }),
    ask({ type: 'jtf:ai-status', tabId: tab.id }),
    // Once a page: what is known of it from the log, its own words read only where you asked for the page to be.
    tab.beforeOf === tab.asked ? null : ask({ type: 'jtf:before', tabId: tab.id, names: tab.asked }),
  ]);
  if (tab.closed) return; // a look taken just before it went is no news of it
  if (first && 'view' in first) Object.assign(tab, { before: first.view, beforeOf: tab.asked });
  if (run && 'run' in run) tab.run = run.run;
  if (aiRun && 'run' in aiRun) tab.ai = aiRun.run;
  const error = !view ? 'It gave no answer.' : view.error;
  tab.loading = false;
  if (error) {
    tab.trouble = view && view.closed ? 'closed' : told(error);
    // A page swapped under the question ("Frame with ID 0 was removed"): asked once more before anything is said.
    if (tab === now && !tab.retried && !/^(closed|off|access|gone)$/.test(tab.trouble)) {
      tab.retried = true;
      setTimeout(() => refresh(), 1000);
      return;
    }
  } else {
    tab.trouble = '';
    tab.retried = false;
    if (view.asked !== false) {
      tab.asked = true;
      if (!view.busy) tab.filling = tab.pressed || false;
    }
    // A fill at work before its page was ever read has no rows to give: what is shown stays.
    if (!(view.busy && !view.rows.length && tab.view && (tab.view.rows || []).length)) tab.view = view;
    if (view.busy) tab.filling = true;
  }
  if (tab === now) draw();
}

/** What an error of the background's is to the panel. */
function told(error) {
  if (error === 'gone') return 'gone';
  if (/can’t run on this page/.test(error)) return 'off';
  if (/access to this site/.test(error)) return 'access';
  if (/tab was closed|no tab with id/i.test(error)) return 'closed';
  return error;
}

/** Follow the tab you are on (a panel opened by the browser's own button): what is known of it at once, then read. */
async function follow(tabId) {
  let id = tabId;
  if (!id) id = ((await api.tabs.query({ active: true, currentWindow: true }))[0] || {}).id;
  if (!id || id === now.id) return;
  if (now.id) tabs.set(now.id, now);
  now = tabs.get(id) || blank(id);
  now.here = '';
  going = next = null; // what was being asked was about the other tab
  draw();
  refresh();
}

/* ------------------------------------------------------------- what it does */

/** Show a row's box on the page. One the page has drawn again since: say so, and read the page once more. */
async function go(row) {
  const r = await ask({ type: 'jtf:sheet-go', frameId: row.frameId, id: row.id, ...(ALONE ? { front: true } : {}) });
  const node = nodes.get(row.id);
  if (r && r.ok) return r;
  if (r && r.reason === 'closed') {
    now.trouble = 'closed';
    draw();
  } else if (node) {
    node.say('The page redrew this. Reading it again…');
    await refresh({ fresh: true });
    node.say('');
  }
  return r || { ok: false, reason: 'gone' };
}

/** Fill this page, as the popup does: the rules, the AI's answers, then a check. The page's own toast has Undo. */
async function fill({ before = '' } = {}) {
  const consent = aiReady ? requestAiConsent() : Promise.resolve(false); // Firefox asks only straight from the click
  const tab = now;
  Object.assign(tab, { filling: true, pressed: true, notice: null });
  drawHead();
  await consent.catch(() => false);
  const press = { type: 'jtf:fill', check: true, ai: true, toast: true, by: 'panel', before };
  const r = (await ask({ ...press, tabId: tab.id })) || {};
  Object.assign(tab, { filling: false, pressed: false, before: r.ask || null });
  if (r.ask) {
    if (tab === now) drawHead();
    return;
  }
  tab.notice = r.error ? { text: r.error } : r.nowhere ? { text: r.says, tone: '' } : notAsked(r.ai);
  if (tab === now) drawHead();
  await refresh();
}

/** A button of what is said before an application is begun. */
async function answerBefore(id, view) {
  if (/^before-(anyway|other|carry)$/.test(id) && view.way === 'fill') return fill({ before: id });
  const r = await ask({ type: 'jtf:card', press: id });
  if (r && r.waiting) return;
  now.before = r && r.said ? { text: r.said } : null;
  drawHead();
}

const aiSettings = (textContent) => ({ textContent, onclick: () => openTab('options/options.html#letters') });

/** Questions the AI could have answered, had it been set up or allowed: a line saying so, with what puts it right. */
function notAsked(run) {
  const words = run && run.asked && NOT_ASKED[run.status];
  if (!words) return null;
  const action = {
    setup: aiSettings('Set up AI answers'),
    consent: { textContent: 'Allow', onclick: () => fill() },
    'opt-in-required': aiSettings('Open AI settings'),
  }[run.status];
  return { text: `${plural(run.asked, 'question')} still empty. ${words}`, tone: '', action };
}

/** Open one of the extension's pages beside the application (in a window that may not hold it: in another). */
async function openTab(path, beside) {
  const url = api.runtime.getURL(path);
  const tab = beside && (await api.tabs.get(now.id).catch(() => null));
  const at = tab ? { windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id } : {};
  await api.tabs.create({ url, ...at }).catch(() => api.tabs.create({ url }));
}

const openMap = () => openTab(`map/map.html?tab=${now.id}`, true);

/* ----------------------------------------------------------------- the head */

const running = () => (now.run && now.run.state === 'running') || (now.ai && now.ai.status === 'running');

/** A run, when it is this page's and not one of the application the tab showed before. */
const ofThisPage = (run) => (run && run.page && now.view && application.otherJob(run.page, now.view.url) ? null : run);
const runHere = () => ofThisPage(now.run);

function set(node, text) {
  if (node.textContent !== text) node.textContent = text;
  node.hidden = !text;
}

const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch (err) {
    return '';
  }
};

/** What the page is, what to press, and the one line about what is being done. */
function drawHead() {
  const { view } = now;
  const quiet = !!now.trouble;
  const known = view && view.asked !== false;
  const p = known && view.progress;
  const step = p && p.total ? `step ${p.step} of ${p.total}` : '';
  set($('#what'), quiet ? '' : view ? view.role || view.title || 'This page' : '');
  $('#what').title = $('#what').textContent;
  set($('#where'), quiet || !view ? '' : [view.company || hostOf(view.url), step].filter(Boolean).join(' · '));
  const button = $('#fill');
  const rows = known && view.rows.length;
  const busy = !!rows && (now.filling || running());
  button.hidden = quiet || !view;
  if (!button.hidden) {
    set(button, !known ? 'Read this page' : !rows ? 'Read it again' : busy ? 'Filling…' : 'Fill this page');
    button.disabled = busy;
    button.classList.toggle('busy', busy);
    button.onclick = !known ? readThis : rows ? () => fill() : () => refresh({ fresh: true });
  }
  $('#more').hidden = quiet || !known;
  drawBefore($('#before'), quiet || !view ? null : now.before, answerBefore);
  $('#head').hidden = quiet || !view;
  document.body.classList.toggle('bare', quiet || !view); // nothing but a line of words: in the middle
  if (ALONE) document.title = `${$('#what').textContent || 'JobToFill'} · beside the page`;
  drawLive();
}

function readThis() {
  now.asked = true;
  refresh();
}

/** The live line, changed only where it says something else: Stop stays under the pointer. */
function drawLive() {
  const line = liveLine({ ...now, run: runHere(), ai: ofThisPage(now.ai), busy: !!(now.view && now.view.busy) });
  const box = $('#live');
  const say = line && !(line.key && now.lines.has(line.key)) ? line : null;
  box.hidden = !say;
  const as = say ? JSON.stringify([say.stop, say.url, say.tone, say.key, !!say.action]) : '';
  if (box.dataset.as === as) return void (say && set($('.words', box), say.text));
  box.dataset.as = as;
  if (!say) return box.replaceChildren();
  box.className = say.busy ? 'busy' : say.tone || '';
  // Trouble with no page of the provider's to put it right on (a key turned down): the AI settings.
  const ours = say.code != null && !say.url && !NOT_SETTINGS.has(say.code) ? aiSettings('Open AI settings') : null;
  const words = el('p', {});
  tell(words, el('span', { className: 'words', textContent: say.text }), { url: say.url, action: say.action || ours });
  const close = press('×', () => (now.lines.add(say.key), drawLive()), 'icon close');
  close.setAttribute('aria-label', 'Close this message');
  box.replaceChildren(words, ...(say.stop ? [press('Stop', () => ask({ type: say.stop }))] : say.key ? [close] : []));
}

/* ----------------------------------------------------------------- the rows */

const nodes = new Map(); // row id -> its node on the panel, the same for as long as the page keeps the box

const words = (className, textContent = '') => el('span', { className, textContent, hidden: !textContent });
const press = (textContent, onclick, className = 'small') =>
  el('button', { type: 'button', className, textContent, onclick });
const line = (className, textContent) => (textContent ? el('p', { className, textContent }) : null);

/** An answer in full, what is doubted of it marked where it stands. */
const answer = (row, item) =>
  el(
    'p',
    { className: 'full' },
    ...pieces(shown(row), item).map((p) => (p.doubted ? el('mark', { textContent: p.text }) : p.text)),
  );

/** What an open row says besides its question: the value in full, the page's help, the profile's word, the quotes. */
function factsOf({ row, item, group }) {
  const quotes = restsOn(item);
  const full = row.state === 'filled';
  // Said where it helps: the page holds something else, or had no place for it (“LinkedIn”, not on its list).
  const mine = row.expected && (full ? row.agrees === false : group !== 'waiting');
  return [
    full ? answer(row, item) : group === 'waiting' ? line('full', coming(row)) : null,
    mine ? line('help', `Your profile says “${row.expected}”.`) : null,
    line('help', row.help),
    quotes.length ? line('from', 'It rests on your own words:') : null,
    ...quotes.map((t) => el('blockquote', { textContent: t })),
    item && item.reused ? line('help', 'Written earlier for this application.') : null,
  ].filter(Boolean);
}

/** A row's node, the same for as long as the page keeps its box: { li, button, row, group, draw(entry), open(yes) … }. */
function rowNode() {
  const parts = { q: words('q'), who: words('who'), v: words('v'), why: words('why'), doubt: words('doubt') };
  const button = el(
    'button',
    { type: 'button', className: 'ask', tabIndex: -1, attrs: { 'aria-expanded': 'false' } },
    ...Object.values(parts),
  );
  const facts = el('div', { className: 'facts' });
  const note = el('p', { className: 'said', hidden: true, attrs: { role: 'status' } });
  const acts = el('div', { className: 'acts' });
  const slot = el('div', { className: 'slot' });
  const body = el('div', { className: 'body', hidden: true }, facts, note, acts, slot);
  const li = el('li', { className: 'ask-row' }, button, body);
  let entry = null;
  let drawn = '';
  let close = null; // the editor's, while an answer is being changed here
  let at = null; // { tab, url }: where the row was read

  const editing = () => !!close && slot.childElementCount > 0;
  function shut() {
    if (close) close();
    close = null;
    name();
  }
  function name() {
    const yes = editing();
    change.textContent = yes ? 'Close' : entry && entry.row.state !== 'filled' ? 'Write it here' : 'Change it here';
    change.setAttribute('aria-expanded', String(yes));
  }
  const change = press('Change it here', () => {
    if (editing()) return shut();
    close = openRework(slot, entry.row, ctx) || (() => slot.replaceChildren());
    name();
  });
  // Not “Go to it”: the page's box is ready, but Chrome leaves the keyboard here until you click the page.
  const show = press('Show it', () => go(entry.row));
  button.addEventListener('click', () => toggle(entry.row.id));

  return {
    li,
    button,
    group: '',
    get row() {
      return entry.row;
    },
    editing,
    /** Where the row was read, while its answer is being changed here; `held()`: with words in it that are nowhere else. */
    from: () => (editing() && close.update ? at : null),
    held: () => close.held(),
    /** The page has no such box any more. Its row as last drawn, for the list. */
    gone() {
      close.update(null);
      return entry;
    },
    say: (text) => set(note, text),
    open(yes) {
      if (!yes) shut();
      body.hidden = !yes;
      li.classList.toggle('open', yes);
      button.setAttribute('aria-expanded', String(yes));
    },
    draw(e) {
      entry = e;
      at = { tab: now.id, url: now.view.url };
      const { row, item, group } = e;
      if (editing() && close.update) close.update(row);
      const doubts = doubtsOf(item);
      const can = reworkable(row, now.view);
      const as = JSON.stringify([row, doubts, item && item.evidence, e.why, group, e.seen, e.twin, can]);
      if (as === drawn) return;
      drawn = as;
      const full = row.state === 'filled';
      Object.assign(li.dataset, { id: row.id, frame: row.frameId, group });
      li.classList.toggle('private', !!row.hidden && full);
      parts.q.hidden = false;
      parts.q.replaceChildren(
        row.question || 'A box with no question',
        // The star is for what is still wanted: on a box with an answer in it, it says nothing.
        ...(row.required && !full && group !== 'waiting'
          ? [
              el('span', { className: 'star', textContent: ' *', attrs: { 'aria-hidden': 'true' } }),
              el('span', { className: 'visually-hidden', textContent: ' (required)' }),
            ]
          : []),
        ...(e.twin && row.section ? [el('span', { className: 'under', textContent: ` ${row.section}` })] : []),
      );
      // (Typed into while it waited, it keeps its place: what is in it now is yours.)
      const by = full || group !== 'waiting' ? row.by : row.fills ? 'rules' : 'ai';
      parts.who.className = `who ${by}`;
      set(parts.who, WHO[by] ? whose(row, by) + (e.seen ? ', read' : '') : '');
      set(parts.v, full ? shown(row) : group === 'waiting' ? coming(row) : '');
      li.classList.toggle('answered', full);
      set(parts.why, e.why);
      parts.why.classList.toggle('bad', !!row.said);
      set(parts.doubt, doubts);
      facts.replaceChildren(...factsOf(e));
      name();
      acts.replaceChildren(show, ...(can ? [change] : tooLong(row) ? [line('help', 'Too long to change here')] : []));
    },
  };
}

/** Is this row open? One whose answer is being changed stays so while you look at others. */
const isOpen = (id) => id === now.open || (nodes.has(id) && nodes.get(id).editing());

/** Press a row: it opens and the page goes to its box; pressed again, it closes. */
function toggle(id) {
  const node = nodes.get(id);
  const was = isOpen(id);
  if (was) node.open(false);
  leave();
  if (was) return draw();
  now.open = id;
  draw();
  node.li.scrollIntoView({ block: 'nearest' });
  go(node.row);
}

/** Leave the open row: one of the AI's to read has been read. */
function leave() {
  const node = now.open && nodes.get(now.open);
  if (node && node.row.state === 'filled') now.seen.set(node.row.id, node.row.value);
  now.open = null;
}

/* --------------------------------------------------------------- the groups */

const NAMES = { needs: 'Needs you', read: 'Read these', waiting: 'Not filled yet', filled: 'Filled' };
const folds = { needs: true, read: true, waiting: true, filled: false, optional: false };
let peek = ''; // a closed group opened for the row you are in on the page, and closed again after it
const groupsDrawn = {}; // name -> its section, made once

const chevron = () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M9 5.5 15.5 12 9 18.5');
  svg.append(path);
  return svg;
};

/** A group's section, or the fold of optional boxes: { box, head, name, count, list }. */
function section(name) {
  if (groupsDrawn[name]) return groupsDrawn[name];
  const list = el('ul', { id: `g-${name}`, className: 'rows' });
  const title = el('span', { className: 'name', textContent: NAMES[name] || '' });
  const count = el('span', { className: 'count', hidden: true });
  const attrs = { 'aria-controls': list.id };
  const head = el('button', { type: 'button', className: 'fold', attrs }, title, count, chevron());
  head.addEventListener('click', () => {
    folds[name] = !(folds[name] || peek === name);
    peek = '';
    draw();
  });
  const top = name === 'optional' ? head : el('h2', {}, head);
  const box = el('section', { className: `group ${name}` }, top, list);
  if (name === 'needs') head.title = 'Press N for the next one';
  if (name === 'waiting') list.before(el('p', { className: 'hint', textContent: 'Fill this page puts these in.' }));
  return (groupsDrawn[name] = { box, head, title, count, list });
}

/** Put `want` in `parent`, in order, moving only what is out of place. */
function place(parent, want) {
  const keep = new Set(want);
  for (const n of [...parent.children]) if (!keep.has(n)) n.remove();
  want.forEach((n, i) => {
    if (parent.children[i] !== n) parent.insertBefore(n, parent.children[i] || null);
  });
}

const SECTIONED = new Set(['filled', 'waiting']); // long lists of facts: under the page's own headings
const headings = new Map(); // a group, a section of the page and its place -> its heading there
const heading = (group, name, at) => {
  const key = `${group}:${at}:${name}`;
  if (!headings.has(key)) headings.set(key, el('li', { className: 'sec' }, el('h3', { textContent: name })));
  return headings.get(key);
};

/**
 * The rows the page no longer has go, but for one whose answer is being changed here: it goes on with the box the page
 * drew in its place (a form that draws itself anew keeps the question, not the element), or stays, when there is something
 * in it to copy. Returns those that stay.
 */
function letGo(view, at) {
  const stay = [];
  for (const [id, node] of [...nodes]) {
    if (at.has(id)) continue;
    const from = node.from();
    if (from && from.tab !== now.id) continue; // another tab's, there when you come back to it
    nodes.delete(id);
    if (!from) continue;
    const { row } = node;
    const asks = (r) => r.frameId === row.frameId && r.question === row.question && r.section === row.section;
    const same = application.otherJob(from.url, view.url) ? [] : view.rows.filter((r) => !nodes.has(r.id) && asks(r));
    const next = same.length === 1 ? same[0].id : id;
    if (next === id && !node.held()) continue;
    nodes.set(next, node);
    if (now.open === id) now.open = next;
    if (next === id) stay.push(node);
  }
  return stay;
}

/**
 * The groups, each with the page's order kept. A row that is open, or whose box you are in on the page, stays where it
 * was until you leave it: it doesn't move away while you type the answer it wanted.
 */
function drawList() {
  const { view } = now;
  const g = groups(view, ofThisPage(now.ai), { check: runHere(), ai: aiReady, seen: now.seen });
  const twins = twice(view.rows);
  const at = new Map(view.rows.map((r, i) => [r.id, i]));
  const stay = letGo(view, at);
  if (now.open && !nodes.has(now.open)) now.open = null;
  const lists = { needs: [], optional: [], read: [], waiting: [], filled: [] };
  for (const node of stay) {
    at.set(node.row.id, -1);
    lists[node.group].push({ ...node.gone(), stays: true });
  }
  for (const [name, list] of Object.entries(g))
    for (const e of list) {
      const { id } = e.row;
      const node = nodes.get(id);
      const stays = node && node.group && (isOpen(id) || id === now.here);
      const group = stays ? node.group : name;
      lists[group].push({ ...e, group, twin: twins.has(id) && !SECTIONED.has(group) });
    }
  const order = [];
  for (const [name, list] of Object.entries(lists)) {
    const s = section(name);
    const n = g[name].length;
    const shut = !(folds[name] || peek === name);
    s.head.setAttribute('aria-expanded', String(!shut));
    s.list.hidden = shut;
    if (name === 'optional') s.title.textContent = `${n} optional ${n === 1 ? 'box is' : 'boxes are'} empty`;
    else set(s.count, n ? String(n) : '');
    const lis = [];
    let under = '';
    for (const e of list.sort((a, b) => at.get(a.row.id) - at.get(b.row.id))) {
      let node = nodes.get(e.row.id);
      if (!node) nodes.set(e.row.id, (node = rowNode()));
      node.group = name;
      if (!e.stays) node.draw(e);
      node.open(isOpen(e.row.id));
      node.li.classList.toggle('here', e.row.id === now.here);
      if (SECTIONED.has(name) && e.row.section !== under) {
        under = e.row.section;
        if (under) lis.push(heading(name, under, lis.length));
      }
      lis.push(node.li);
    }
    place(s.list, lis);
    if (list.length) order.push(s.box);
  }
  // Not beside what this panel's own Fill had to say (“The form is gone”): that is what stands, whatever the rows say.
  const said = now.notice ? '' : verdict(view, g, runHere());
  if (said && !lists.needs.length) order.unshift(quiet(said));
  place($('#list'), order);
}

let calm = null;
/** “Nothing on this page needs you.” */
function quiet(text) {
  calm = calm || el('p', { className: 'calm' });
  set(calm, text);
  return calm;
}

/** What stands in the list's place: a page with no form, one it can't work on, a tab that is gone. */
function noteFor() {
  const { trouble, view } = now;
  if (trouble === 'closed') return ['That tab was closed.'];
  if (trouble === 'off') return ['JobToFill can’t work on this page.'];
  if (trouble === 'gone') return ['JobToFill was updated. Reopen this panel.'];
  if (trouble === 'access')
    return [
      el('strong', { textContent: 'Allow JobToFill on websites' }),
      'Needed once, so it can read and fill forms, including ones embedded from other sites.',
      press('Allow', () => requestSiteAccess().then((yes) => yes && refresh()), 'primary'),
    ];
  if (trouble)
    return [
      'The page didn’t answer. If it is still loading, wait for it, then read it again.',
      press('Read it again', () => refresh({ fresh: true }), ''),
    ];
  if (!view) return slow ? ['Reading this page…'] : [];
  if (view.asked === false) return ['Lists every question here. Nothing is filled or sent.'];
  if (view.rows.length || view.busy) return [];
  if (now.loading) return ['Reading this page…'];
  return ['No form found on this page. If it opens after a button (“Apply”), press that, then Read it again.'];
}

function draw() {
  drawHead();
  const { view, trouble } = now;
  const note = noteFor();
  const box = $('#note');
  const as = JSON.stringify(note.map((n) => (typeof n === 'string' ? n : n.textContent)));
  if (box.dataset.as !== as) {
    box.dataset.as = as;
    box.replaceChildren(...note.map((n) => (typeof n === 'string' ? el('p', { textContent: n }) : n)));
  }
  box.hidden = !note.length;
  const known = !trouble && !!view && view.asked !== false;
  const has = document.activeElement;
  $('#list').hidden = !known;
  if (known) drawList();
  $('#look').hidden = !known;
  $('#foot').hidden = !known;
  if (known) {
    set($('#unread'), unreadLine(view.unread));
    set($('#over'), view.more ? 'The page has more than fits here: see the page map.' : '');
    renderLook($('#look'), ctx);
  }
  document.body.classList.toggle('loading', now.loading);
  // A row moved to another group takes the keyboard with it.
  if (has && has !== document.body && has !== document.activeElement && has.isConnected && has.offsetParent)
    has.focus({ preventScroll: true });
  rove();
}

/* ----------------------------------------------------------------- the keys */

const buttons = () => [...document.querySelectorAll('.ask-row > .ask')].filter((b) => b.offsetParent);
let stop = null; // the one row Tab comes to

/** One tab stop for the whole list: where you were, else the first row. */
function rove(to) {
  const all = buttons();
  if (to) stop = to;
  if (!all.includes(stop)) stop = all[0] || null;
  for (const b of all) b.tabIndex = b === stop ? 0 : -1;
}

function toRow(button) {
  if (!button) return;
  rove(button);
  button.focus();
}

const typing = (n) => !!n && (/^(input|textarea|select)$/i.test(n.localName) || n.isContentEditable);

document.addEventListener('focusin', (e) => e.target.matches('.ask-row > .ask') && rove(e.target));
document.addEventListener('keydown', (e) => {
  if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || !$('#menu').hidden) return;
  const all = buttons();
  const i = all.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!all.length) return;
    e.preventDefault();
    toRow(i < 0 ? stop || all[0] : all[i + (e.key === 'ArrowDown' ? 1 : -1)]);
  } else if (e.key.toLowerCase() === 'n' && !e.repeat) {
    const at = i < 0 ? -1 : i;
    if (groupsDrawn.needs && !folds.needs) {
      folds.needs = true;
      draw();
    }
    const mine = buttons().filter((b) => b.closest('.needs'));
    toRow(mine.find((b) => buttons().indexOf(b) > at) || mine[0]);
  }
});

/* ----------------------------------------------------------------- the menu */

const menu = $('#menu');
const items = () => [...menu.querySelectorAll('[role="menuitem"]')].filter((b) => !b.hidden);

function openMenu(yes, back) {
  menu.hidden = !yes;
  $('#more').setAttribute('aria-expanded', String(yes));
  if (yes) items()[0].focus();
  else if (back) $('#more').focus();
}
$('#more').addEventListener('click', () => openMenu(menu.hidden, true));
menu.addEventListener('keydown', (e) => {
  const all = items();
  const i = all.indexOf(document.activeElement);
  const to = { ArrowDown: i + 1, ArrowUp: i - 1 + all.length, Home: 0, End: all.length - 1 }[e.key];
  if (to != null) {
    e.preventDefault();
    all[to % all.length].focus();
  } else if (e.key === 'Escape') openMenu(false, true);
  else if (e.key === 'Tab') openMenu(false);
});
menu.addEventListener('click', () => openMenu(false));
document.addEventListener('pointerdown', (e) => !menu.hidden && !e.target.closest('#do') && openMenu(false));
$('#open-map').addEventListener('click', openMap);
$('#foot-map').addEventListener('click', openMap);
$('#open-page').addEventListener('click', () => openTab(`panel/panel.html?tab=${now.id}&page=1`, true));
$('#open-page').hidden = ALONE;
$('#open-settings').addEventListener('click', () => openTab('options/options.html'));

/* -------------------------------------------------------------- what it hears */

/** The box you are in on the page: its row marked and brought into view, never while you are typing here. */
function mark(id) {
  if (now.here === id) return;
  now.here = id;
  if (!now.view || !now.view.rows) return;
  draw();
  const node = nodes.get(id);
  const wants = node && !folds[node.group] ? node.group : '';
  if (wants !== peek) {
    peek = wants;
    draw();
  }
  if (node && !typing(document.activeElement)) node.li.scrollIntoView({ block: 'nearest' });
}

api.runtime.onMessage.addListener((msg, sender) => {
  if (!msg) return;
  const from = sender.tab && sender.tab.id;
  if (msg.type === 'jtf:sheet-changed' && from === now.id) {
    if (msg.busy) {
      now.filling = true;
      drawHead();
    } else refresh();
  } else if (msg.type === 'jtf:sheet-focus' && from === now.id) mark(String(msg.id || ''));
  else if (msg.type === 'jtf:run-progress' && msg.tabId === now.id) heard({ run: msg.run }, msg.run.state);
  else if (msg.type === 'jtf:ai-progress' && msg.tabId === now.id) heard({ ai: msg.run }, msg.run.status);
});

/**
 * A run's news: its line at once, with the list when the run is over (or “Nothing on this page needs you.” stands under
 * “The form is gone” until the page is read again). The page is read then, or when it never was (a fill from the popup).
 */
function heard(news, state) {
  const first = !now.asked;
  Object.assign(now, news, { asked: true });
  if (state === 'running') drawHead();
  else draw();
  if (first || state !== 'running') refresh();
}

api.tabs.onUpdated.addListener((id, change) => {
  const known = id === now.id ? now : tabs.get(id);
  if (known && (change.url || change.status === 'loading')) Object.assign(known, { before: null, beforeOf: undefined });
  if (id !== now.id) return;
  if (change.status === 'loading') {
    now.loading = true;
    now.here = '';
    document.body.classList.add('loading');
  }
  if (change.status === 'complete' || change.url || change.title) refresh();
});
api.tabs.onRemoved.addListener((id) => {
  tabs.delete(id);
  if (id !== now.id || !FIXED) return;
  now.closed = true;
  now.trouble = 'closed';
  draw();
});
if (!FIXED)
  api.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
    const here = await api.windows.getCurrent().catch(() => null);
    if (!here || here.id === windowId) follow(tabId);
  });

document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && refresh());
setInterval(() => document.visibilityState === 'visible' && refresh(), AGAIN);

/* ------------------------------------------------------------------ opening */

// The head stays in sight: a row brought into view stops below it.
new ResizeObserver(() => document.documentElement.style.setProperty('--head', `${$('#head').offsetHeight}px`)).observe(
  $('#head'),
);
document.documentElement.classList.toggle('alone', ALONE);

/** Is an AI model connected (then a question the rules can't answer waits for Fill, and isn't yours yet)? */
async function lookForAi() {
  const settings = await store.getSettings().catch(() => null);
  aiReady = !!settings && !ai.problem(await store.aiConfig().catch(() => null));
}
api.storage.onChanged.addListener(async (changes, area) => {
  // The question of lib/before.js, answered on the page: it is no question here either.
  for (const tab of new Set([now, ...tabs.values()])) {
    const asked = changes[`before:${tab.id}`];
    if (!asked || asked.newValue || !tab.before || !tab.before.stop) continue;
    tab.before = null;
    if (tab === now) drawHead();
  }
  if (area !== 'local') return;
  // …and one answered in another tab of the job, or in Applications, is written in the log.
  for (const tab of changes.history ? new Set([now, ...tabs.values()]) : []) {
    if (!tab.before || !tab.before.stop) continue;
    tab.beforeOf = undefined;
    if (tab === now) refresh();
  }
  await lookForAi();
  if (now.view && now.view.rows) draw();
});

let slow = false; // the first read is taking long enough to say so
setTimeout(() => {
  slow = true;
  if (!now.view && !now.trouble) draw();
}, 400);
await lookForAi();
if (FIXED) refresh();
else follow();
