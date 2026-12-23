/*
 * JobToFill — the last look, at the top of the panel: what is wrong with this application before you send it
 * (lib/lastlook.js finds it, by rules alone), five at a time, each with what the form says and what it is set against.
 * It changes a box only when you press _Change it to…_, never presses anything on the page, and never says an
 * application is ready. _Read it through_ is every step as you left it, to be read as one document.
 */
import { el } from '../ui/common.js';
import { shown } from './groups.js';

const FEW = 5; // findings shown before “and 2 more”
const APART = 1000; // ms between two looks
const PATIENCE = 30e3; // ms an answer is waited for: a page still loading holds its own up
const SAID = 8000; // ms “Changed” and “Undo” stay at least; then until the next look

/* ------------------------------------------------ what is said, without a page */

/** The findings to show, and how many wait behind “and 2 more”: `all`, once that was pressed. */
export function few(list, all = false) {
  const now = all ? list : list.slice(0, FEW);
  return { now, more: list.length - now.length };
}

/** What a step is headed when it is read back: “Step 2: My Experience” of “current step 2 of 6 My Experience”. */
export function stepTitle(step, none = 'A step before this page') {
  const p = step.progress || {};
  const name = String(p.label || step.label || '')
    .replace(/^(?:current )?(?:step|page|stage|part) \d+ ?(?:of|\/|out of) ?\d+\W*/i, '')
    .replace(/^(?:step|page|stage|part) \d+\W*$/i, '')
    .trim();
  return [p.step ? `Step ${p.step}` : '', name].filter(Boolean).join(': ') || none;
}

/** What an application holds, to be read through: [{ title, here, parts: [{ name, rows }] }], in the order you met it. */
export function script(view) {
  const steps = view.earlier.map((s) => ({ title: stepTitle(s), here: false, rows: s.rows }));
  // A form of one page needs no heading over it.
  const title = steps.length ? stepTitle(view, 'This page') : '';
  if (view.rows.length) steps.push({ title, here: true, rows: view.rows });
  return steps.map(({ rows, ...step }) => {
    const parts = [];
    for (const row of rows) {
      const last = parts[parts.length - 1];
      if (last && last.name === row.section) last.rows.push(row);
      else parts.push({ name: row.section, rows: [row] });
    }
    return { ...step, parts };
  });
}

/* ------------------------------------------------------------- what is known */

const looks = new Map(); // tab -> { found: the last look, all, open, done: finding id -> what was done about it }
const blank = () => ({ found: null, view: null, all: false, open: false, done: new Map(), order: [] });

let host = null;
let ctx = null;
let drawn = ''; // what is on the panel now, so that the same answer touches nothing

const here = () => {
  if (!looks.has(ctx.tabId)) looks.set(ctx.tabId, blank());
  return looks.get(ctx.tabId);
};

let asking = false;
let after = false; // asked for again meanwhile
let last = 0;
let timer = 0;

/** Is the keyboard on what stands in a settled finding's place? It isn't taken away from under it. */
const held = (id) => {
  const box = document.hasFocus() && host.contains(document.activeElement) && document.activeElement.closest('.done');
  return !!box && box.dataset.id === id;
};

/** Look again: at once, or a second after the last look, with one more after it for whatever changed meanwhile. */
function look() {
  if (asking) return void (after = true);
  if (timer) return;
  timer = setTimeout(ask, Math.max(0, last + APART - Date.now()));
}

async function ask() {
  timer = 0;
  asking = true;
  last = Date.now();
  const tab = ctx.tabId;
  const mine = here();
  const slow = new Promise((resolve) => setTimeout(resolve, PATIENCE));
  const found = await Promise.race([ctx.send({ type: 'jtf:look', tabId: tab }), slow]);
  asking = false;
  // (No answer, or a tab gone: the panel says that itself. What was found last stands.)
  if (found && !found.error) {
    for (const [id, d] of mine.done) if (Date.now() - d.at > SAID && !held(id)) mine.done.delete(id);
    mine.found = found;
  }
  if (tab === ctx.tabId) draw();
  if (after) {
    after = false;
    look();
  }
}

/** Draw the last look into `into`, and look again when the page was read since. `given`: see panel.js. */
export function renderLook(into, given) {
  host = into;
  ctx = given;
  const mine = here();
  if (mine.view !== ctx.view) {
    mine.view = ctx.view;
    look();
  }
  draw();
}

/* ------------------------------------------------------------- what is drawn */

const press = (textContent, onclick, className = 'small') =>
  el('button', { type: 'button', className, textContent, onclick });
const line = (className, textContent) => (textContent ? el('p', { className, textContent }) : null);
const rowOf = (at) => at && ctx.view.rows.find((r) => r.id === at.id && r.frameId === at.frameId);

/** Show a finding's box on the page. */
function show(at) {
  const row = rowOf(at);
  if (row) ctx.go(row);
  else ctx.refresh();
}

/** Take the keyboard to what stands where the button just pressed was. */
function focusOn(selector) {
  const node = host.querySelector(selector);
  if (node) node.focus({ preventScroll: true });
}

/** One finding: both sides, where it is, and what can be done about it. */
function item(f, mine) {
  const box = el('li', { className: `find ${f.level}` });
  const said = el('p', { className: 'came', attrs: { role: 'status' } });
  const where = [f.where.label || f.where.section, f.by].filter(Boolean).join(' · ');
  const settle = (how) => {
    mine.done.set(f.id, { f, how, at: Date.now(), place: Math.max(0, mine.order.indexOf(f.id)) });
    draw();
    focusOn(`.done[data-id="${CSS.escape(f.id)}"] button`);
  };
  const change = async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    said.textContent = '';
    const row = rowOf(f.row);
    const r = row ? await ctx.set(row, { rules: true, was: f.fix.was }) : { reason: 'gone' };
    button.disabled = false;
    if (r && r.ok) settle('changed');
    // Drawn again or typed into since: what was said may no longer be so. It is read again, and said again if it is.
    else if (r && r.reason === 'busy')
      said.textContent = 'JobToFill is filling the page: press it again when that’s done.';
    else if (r && r.reason === 'refused')
      said.replaceChildren(
        'The page didn’t take it. ',
        press('Show me', () => show(f.row), 'link'),
      );
    await ctx.refresh();
  };
  const right = async () => {
    settle('right');
    await ctx.send({ type: 'jtf:sheet-fine', finding: f.id, on: true });
    look();
  };
  box.dataset.id = f.id;
  box.append(
    ...[
      line('saw', f.saw),
      line('should', f.should),
      line('at', where),
      // JobToFill never presses the page's own Back.
      f.where.step ? line('at', `On ${f.where.step}: go back to it on the page.`) : null,
      el(
        'div',
        { className: 'acts' },
        f.fix ? press(f.fix.label, change, 'small change') : null,
        f.row ? press('Show me', () => show(f.row)) : null,
        press(f.right, right, 'link right'),
      ),
      said,
    ].filter(Boolean),
  );
  return box;
}

/** What stands in a finding's place once you settled it: “Changed”, or what you said is right, with Undo. */
function settled(f, how, mine) {
  const box = el('li', { className: 'find done' });
  box.dataset.id = f.id;
  const undo = async () => {
    mine.done.delete(f.id);
    mine.back = f.id;
    await ctx.send({ type: 'jtf:sheet-fine', finding: f.id, on: false });
    look();
  };
  const what = (f.where.label || f.title).replace(/(?<![?!…])$/, '.');
  box.append(
    el(
      'p',
      { attrs: { role: 'status' } },
      el('span', { textContent: how === 'changed' ? `Changed: ${what} ` : `Left as it is: ${what} ` }),
      how === 'changed' ? press('Show me', () => show(f.row), 'link') : press('Undo', undo, 'link'),
    ),
  );
  return box;
}

const items = new Map(); // finding id -> its node, the same for as long as it says the same

/** The findings with those just settled in their old places, as nodes. */
function list(found, mine) {
  const entries = found.findings.filter((f) => !mine.done.has(f.id)).map((f) => ({ f, how: '' }));
  for (const { f, how, place } of [...mine.done.values()].sort((a, b) => a.place - b.place))
    entries.splice(Math.min(place, entries.length), 0, { f, how });
  mine.order = entries.map((e) => e.f.id);
  const { now, more } = few(entries, mine.all);
  const keep = new Set();
  const nodes = now.map(({ f, how }) => {
    const key = JSON.stringify([ctx.tabId, how, f]);
    keep.add(key);
    if (!items.has(key)) items.set(key, how ? settled(f, how, mine) : item(f, mine));
    return { level: f.level, node: items.get(key) };
  });
  for (const key of [...items.keys()]) if (!keep.has(key)) items.delete(key);
  return { nodes, more };
}

/** What a row holds, in the read-through. */
function holds(row) {
  if (row.kind === 'checkbox' && !row.hidden) return row.state === 'filled' ? 'Ticked' : 'Not ticked';
  return row.state === 'filled' ? shown(row) : 'Left empty';
}

/** One question and its answer in the read-through. */
function pair(row, live) {
  const quiet = row.state !== 'filled' || row.hidden;
  const at = live ? press('Show me', () => show(row), 'link') : null;
  // Read out alone, a dozen of these say nothing.
  if (at) at.setAttribute('aria-label', `Show me: ${row.question}`);
  return el(
    'div',
    { className: 'pair' },
    el('dt', {}, el('span', { textContent: row.question || 'A box with no question' }), at),
    el('dd', { className: quiet ? 'quiet' : '', textContent: holds(row) }),
  );
}

/** Every step as you left it, set like a document. */
function through() {
  return script(ctx.view).flatMap(({ title, here: live, parts }) => [
    title ? el('h3', { textContent: title }) : null,
    ...parts.flatMap(({ name, rows }) => [
      name ? el(title ? 'h4' : 'h3', { textContent: name }) : null,
      el('dl', {}, ...rows.map((row) => pair(row, live))),
    ]),
  ]);
}

/** Put `want` in `parent`, in order, moving only what is out of place: whoever has the keyboard keeps it. */
function place(parent, want) {
  const keep = new Set(want);
  for (const n of [...parent.childNodes]) if (!keep.has(n)) n.remove();
  want.forEach((n, i) => {
    if (parent.childNodes[i] !== n) parent.insertBefore(n, parent.childNodes[i] || null);
  });
}

const shell = {}; // the section's own parts, made once
function make() {
  if (shell.head) return shell;
  shell.count = el('span', { className: 'count' });
  shell.name = el('span', { className: 'name' });
  shell.head = el('h2', { className: 'head' }, shell.name, shell.count);
  shell.first = el('ul', { className: 'rows' });
  shell.check = el('ul', { className: 'rows' });
  shell.subs = {
    first: el('h3', { textContent: 'Put right first' }),
    check: el('h3', { textContent: 'Worth checking' }),
  };
  shell.more = press(
    '',
    () => {
      const next = here().order[FEW];
      here().all = true;
      draw();
      focusOn(`[data-id="${CSS.escape(next || '')}"] button`);
    },
    'link more',
  );
  shell.said = el('p', { className: 'said' });
  shell.open = el('button', {
    type: 'button',
    className: 'link through',
    textContent: 'Read it through',
    attrs: { 'aria-controls': 'through' },
  });
  shell.open.addEventListener('click', () => ((here().open = !here().open), draw()));
  shell.doc = el('div', { id: 'through', className: 'doc' });
  return shell;
}

function draw() {
  const mine = here();
  const { found } = mine;
  if (!found || !found.shown || !ctx.view || !ctx.view.rows) return clear();
  const lastStep = found.shown === 'last';
  const said = found.busy
    ? 'Checking again when the answers are in.'
    : [found.said, ...found.unseen].filter(Boolean).join(' ');
  const open = lastStep && mine.open;
  const as = JSON.stringify([
    ctx.tabId,
    found,
    mine.all,
    [...mine.done].map(([id, d]) => [id, d.how]),
    open && ctx.view.rows,
    open && ctx.view.earlier.length,
  ]);
  if (as === drawn && host.childElementCount) return;
  const { nodes, more } = found.busy ? { nodes: [], more: 0 } : list(found, mine);
  // On a step before the last, only what is wrong on its face: with nothing of that, nothing at all.
  if (!nodes.length && !lastStep) return clear();
  drawn = as;
  const s = make();
  const of = (level) => nodes.filter((n) => n.level === level).map((n) => n.node);
  const [first, check] = [of('first'), of('check')];
  const has = document.activeElement;
  s.name.textContent = lastStep ? 'Last look' : 'Put right first';
  const wrong = found.busy ? 0 : found.findings.filter((f) => f.level === 'first' && !mine.done.has(f.id)).length;
  s.count.textContent = wrong ? String(wrong) : '';
  s.count.hidden = !s.count.textContent;
  place(s.first, first);
  place(s.check, check);
  s.more.textContent = more ? `and ${more} more` : '';
  const left = found.findings.filter((f) => !mine.done.has(f.id));
  const none = lastStep && !found.busy && !left.length && found.seen.answers > 0;
  // (What you said is right was found all the same.)
  const calm = found.aside || mine.done.size ? 'Nothing else looks wrong.' : 'Nothing looks wrong.';
  s.said.replaceChildren(...(none ? [el('strong', { textContent: calm }), ' '] : []), said);
  s.open.setAttribute('aria-expanded', String(open));
  if (open) s.doc.replaceChildren(...through().filter(Boolean));
  host.className = `group look${wrong ? ' needs' : ''}`;
  place(host, [
    s.head,
    ...(first.length ? [...(lastStep ? [s.subs.first] : []), s.first] : []),
    ...(check.length ? [s.subs.check, s.check] : []),
    ...(more ? [s.more] : []),
    ...(lastStep ? [s.said, s.open] : []),
    ...(open ? [s.doc] : []),
  ]);
  if (has && has !== document.activeElement && has.isConnected && has.offsetParent) has.focus({ preventScroll: true });
  if (mine.back && left.some((f) => f.id === mine.back)) {
    focusOn(`[data-id="${CSS.escape(mine.back)}"] .right`);
    mine.back = '';
  }
}

function clear() {
  drawn = '';
  host.className = '';
  host.replaceChildren();
}
