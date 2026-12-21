// Does JobToFill see every control on a page? An independent count, from outside the extension: Chromium's own DOM tree
// (closed shadow roots and frames included), its accessibility tree (roles, names, required marks) and its event
// listeners say what the page really has, and each control is then looked up in the extension's page map. A control the
// map can't account for is "missed"; one in sight that is no field, and a name or a required mark the two read
// differently, are listed next to it. Runs the real extension; nothing is filled, clicked or sent.
//
//   node scripts/coverage.mjs [<url | fixture.html> …] [--all] [--apply] [--verbose] [--json out.json] [--wait ms]
//
// A bare name is a page from tests/fixtures, --all every one of them. --apply follows a live posting's "Apply" link to
// its form first (never a button in one). On a live page every request that isn't a read is blocked.
// tests/e2e/coverage.test.mjs runs the same check over the fixtures.
import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ----------------------------------------------------- what the page has */

// Input types that are buttons, and the roles a person answers with.
const BUTTONS = new Set(['submit', 'button', 'reset', 'image']);
const ROLES = new Set([
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'checkbox',
  'radio',
  'switch',
  'slider',
  'spinbutton',
  'tree',
]);

/** A CDP session's targets: the page's own, and one for each frame Chromium keeps in another process. */
async function sessionsOf(page) {
  const context = page.context();
  const out = [await context.newCDPSession(page)];
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    const session = await context.newCDPSession(frame).catch(() => null);
    if (session) out.push(session);
  }
  return out;
}

const attrsOf = (node) => {
  const out = {};
  for (let i = 0; i < (node.attributes || []).length; i += 2) out[node.attributes[i]] = node.attributes[i + 1];
  return out;
};

/** Every element of a session's documents, shadow roots (closed ones too) and same-process frames, with its parent. */
function flatten(rootNode, topFrame) {
  const out = [];
  const visit = (node, parent, where) => {
    let self = parent;
    if (node.nodeType === 1) {
      self = { id: node.backendNodeId, tag: node.localName, attrs: attrsOf(node), parent, ...where };
      out.push(self);
    }
    for (const child of node.children || []) visit(child, self, where);
    for (const shadow of node.shadowRoots || [])
      // A browser's own shadow roots (inside <input type="date">) are its drawing of the control.
      if (shadow.shadowRootType !== 'user-agent')
        visit(shadow, self, { ...where, closed: where.closed || shadow.shadowRootType === 'closed' });
    if (node.contentDocument)
      visit(node.contentDocument, self, { closed: false, frame: node.frameId || node.contentDocument.frameId });
  };
  visit(rootNode, null, { closed: false, frame: topFrame });
  return out;
}

const up = function* (node) {
  for (let n = node.parent; n; n = n.parent) yield n;
};
const editable = (n) => 'contenteditable' in n.attrs && !/^false$/i.test(n.attrs.contenteditable);

/**
 * What kind of control an element is, by the browser's trees alone: 'input:text', 'select', 'editor', 'role:switch',
 * 'pressed' (a toggle button), 'popup' (a button that opens a list), 'button', or null for no control at all.
 */
function controlKind(n, ax, formAssociated) {
  const { tag, attrs } = n;
  const role = (attrs.role || '').trim().toLowerCase().split(/\s+/)[0] || '';
  if (tag === 'input') {
    const type = (attrs.type || 'text').toLowerCase();
    if (type === 'hidden') return 'value';
    return BUTTONS.has(type) && !attrs['aria-haspopup'] ? 'button' : `input:${type}`;
  }
  if (tag === 'select' || tag === 'textarea') return tag;
  if (editable(n)) return [...up(n)].some(editable) ? null : 'editor';
  if (ROLES.has(role)) return `role:${role}`;
  if (role === '' && ax && ROLES.has(ax.role) && !ax.ignored) return `role:${ax.role}`;
  if ('aria-pressed' in attrs) return 'pressed';
  if (/^(listbox|tree|grid)$/.test(attrs['aria-haspopup'] || '')) return 'popup';
  if (formAssociated.has(tag)) return `element:${tag}`;
  if (tag === 'button' || role === 'button') return 'button';
  return null;
}

/** The accessibility tree of a session's frames: element -> { role, name, required, ignored }. */
async function accessibility(cdp, frames) {
  const out = new Map();
  await cdp.send('Accessibility.enable').catch(() => {});
  for (const frameId of frames) {
    const tree = await cdp.send('Accessibility.getFullAXTree', frameId ? { frameId } : {}).catch(() => null);
    for (const node of (tree && tree.nodes) || []) {
      if (node.backendDOMNodeId == null) continue;
      const prop = (name) => ((node.properties || []).find((p) => p.name === name) || { value: {} }).value.value;
      out.set(node.backendDOMNodeId, {
        role: (node.role && node.role.value) || '',
        name: ((node.name && node.name.value) || '').replace(/\s+/g, ' ').trim(),
        required: prop('required') === true,
        ignored: !!node.ignored,
      });
    }
  }
  return out;
}

/** Run in the page (its own world): can a person see this element, by its box, its styles and everything around it? */
function seenInPage() {
  const el = this;
  if (!el.isConnected) return { seen: false };
  if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
    return { seen: false };
  const r = el.getBoundingClientRect();
  let box = { l: r.left, t: r.top, r: r.right, b: r.bottom };
  const win = el.ownerDocument.defaultView;
  const own = win.getComputedStyle(el);
  if (own.clip === 'rect(0px, 0px, 0px, 0px)' || /^inset\((50|100)%/.test(own.clipPath)) return { seen: false };
  for (let a = el.assignedSlot || el.parentElement || (el.getRootNode() || {}).host; a;) {
    const s = win.getComputedStyle(a);
    const ar = a.getBoundingClientRect();
    if (s.clip === 'rect(0px, 0px, 0px, 0px)' || /^inset\((50|100)%/.test(s.clipPath)) return { seen: false };
    // What a box clips and nothing scrolls into view.
    if (s.overflowX === 'hidden' || s.overflowX === 'clip')
      box = { ...box, l: Math.max(box.l, ar.left), r: Math.min(box.r, ar.right) };
    if (s.overflowY === 'hidden' || s.overflowY === 'clip')
      box = { ...box, t: Math.max(box.t, ar.top), b: Math.min(box.b, ar.bottom) };
    a = a.assignedSlot || a.parentElement || (a.getRootNode() || {}).host;
  }
  const seen = box.r - box.l >= 2 && box.b - box.t >= 2 && box.r + win.scrollX > 0 && box.b + win.scrollY > 0;
  return { seen, w: Math.round(box.r - box.l), h: Math.round(box.b - box.t) };
}

/** Run in the page: does clicking this do something by itself (React's props or a framework's listeners)? */
function handlesClick() {
  const key = Object.keys(this).find((k) => k.startsWith('__reactProps$') || k.startsWith('__reactEventHandlers$'));
  const props = key ? this[key] : null;
  return !!(props && (props.onClick || props.onMouseDown || props.onPointerDown)) || typeof this.onclick === 'function';
}

/* ------------------------------------------------- what the extension says */

/** The extension's own world in each frame of a session (its content scripts are in it once a map was asked for). */
async function extensionWorlds(cdp) {
  const worlds = [];
  const add = ({ context }) => {
    if (context.auxData && context.auxData.type === 'isolated' && context.origin.startsWith('chrome-extension://'))
      worlds.push(context);
  };
  cdp.on('Runtime.executionContextCreated', add);
  await cdp.send('Runtime.enable');
  await sleep(50);
  cdp.off('Runtime.executionContextCreated', add);
  return worlds;
}

/** Run in the extension's world: how its last map accounts for this element. */
function accountInExtension() {
  const api = globalThis.__jtf;
  if (!api) return { as: 'unmapped' };
  return (api.pageMapAccount && api.pageMapAccount(this)) || null;
}

/** Call a function on an element: in the page's world, or in the extension's in its frame. Null when it can't be. */
async function callOn(cdp, n, fn, worlds) {
  const world = worlds && worlds.find((w) => w.auxData.frameId === n.frame);
  if (worlds && !world) return { as: 'unmapped' };
  const node = await cdp
    .send('DOM.resolveNode', { backendNodeId: n.id, ...(world && { executionContextId: world.id }) })
    .catch(() => null);
  if (!node) return null;
  const { objectId } = node.object;
  const r = await cdp
    .send('Runtime.callFunctionOn', { objectId, functionDeclaration: fn.toString(), returnByValue: true })
    .catch(() => null);
  await cdp.send('Runtime.releaseObject', { objectId }).catch(() => {});
  return r && !r.exceptionDetails ? r.result.value : null;
}

/* ---------------------------------------------------------------- compare */

const words = (s) =>
  String(s || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Do the two names say the same thing: one inside the other, or most of the shorter one's words shared? */
function sameName(a, b) {
  const [x, y] = [words(a), words(b)];
  if (!x || !y || x.includes(y) || y.includes(x)) return true;
  const [xs, ys] = [new Set(x.split(' ')), new Set(y.split(' '))];
  const shared = [...xs].filter((w) => ys.has(w)).length;
  return shared / Math.min(xs.size, ys.size) >= 0.6;
}

// What a widget's button or box says of itself, never of the question: an upload's "Attach", a dropdown's "Select one"
// or its choice ("× Italy"), a date's "Day".
const BOILERPLATE =
  /^(attach|choose|select|browse|upload|start typing|pick|search)\b.{0,20}$|^(day|month|year)$|^×|^your answer$|^(text field|enter text)$/i;

const describe = (c) =>
  `${c.kind} <${c.tag}${['id', 'name', 'type', 'role', 'class']
    .map((k) => (c.attrs[k] ? ` ${k}="${c.attrs[k].slice(0, 60)}"` : ''))
    .join('')}>${c.name ? ` “${c.name.slice(0, 80)}”` : ''}${c.closed ? ' (closed shadow root)' : ''}`;

/**
 * Every control of a page and how the page map accounts for it: { url, tally, controls, missed, buttons (missed ones),
 * apart (in sight, and still no field), unseen (a field nothing of which shows), names, options, required, suspects
 * (clickable, no control), map }.
 */
export async function coverage(h, page, { clickable = true } = {}) {
  const res = await h.handler('jtf:pagemap', page, { values: 'state' });
  if (res.error) throw new Error(res.error);
  const map = res.map;
  const controls = [];
  const suspects = [];
  for (const cdp of await sessionsOf(page)) {
    await cdp.send('DOM.enable');
    const { root: doc } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const { frameTree } = await cdp.send('Page.getFrameTree');
    const nodes = flatten(doc, frameTree.frame.id);
    const frameIds = [];
    (function list(t) {
      frameIds.push(t.frame.id);
      (t.childFrames || []).forEach(list);
    })(frameTree);
    const ax = await accessibility(cdp, frameIds);
    const worlds = await extensionWorlds(cdp);
    const tags = [...new Set(nodes.map((n) => n.tag).filter((t) => t.includes('-')))];
    const { result } = await cdp.send('Runtime.evaluate', {
      expression: `${JSON.stringify(tags)}.filter((t) => { const C = customElements.get(t); return !!C && C.formAssociated === true; })`,
      returnByValue: true,
    });
    const formAssociated = new Set((result && result.value) || []);
    for (const n of nodes) {
      const a = ax.get(n.id);
      n.kind = controlKind(n, a, formAssociated);
      if (!n.kind) continue;
      n.name = (a && a.name) || '';
      // …or its name ends on a star, which the accessibility tree reads even when a style sheet draws it.
      n.required = !!(a && (a.required || (!/radio|checkbox/.test(n.kind) && /[*✱]\s*$/.test(a.name || ''))));
      n.ignored = !a || a.ignored;
      // In a template or a frame of another process nothing resolves: such a node is no control of this document.
      Object.assign(n, (await callOn(cdp, n, seenInPage)) || { seen: false, detached: true });
      n.account = await callOn(cdp, n, accountInExtension, worlds);
      controls.push(n);
    }
    if (!clickable) {
      await cdp.detach().catch(() => {});
      continue;
    }
    // What acts on a click without being a control to the browser: a widget made of plain elements, perhaps.
    const inControl = (n) => n.kind || [...up(n)].some((p) => p.kind || p.tag === 'a' || p.tag === 'label');
    const holds = new Set(
      nodes.filter((n) => n.kind && n.kind !== 'value').flatMap((n) => [...up(n)].map((p) => p.id)),
    );
    const inForm = (n) => [...up(n)].some((p) => p.tag === 'form' || p.attrs.role === 'form');
    for (const n of nodes) {
      if (n.tag === 'a' || n.tag === 'label' || /^(option|path|svg|summary)$/.test(n.tag)) continue;
      if (inControl(n) || holds.has(n.id) || !inForm(n)) continue;
      const node = await cdp.send('DOM.resolveNode', { backendNodeId: n.id }).catch(() => null);
      if (!node) continue;
      const { listeners } = await cdp
        .send('DOMDebugger.getEventListeners', { objectId: node.object.objectId })
        .catch(() => ({ listeners: [] }));
      await cdp.send('Runtime.releaseObject', { objectId: node.object.objectId }).catch(() => {});
      const acts =
        listeners.some((l) => /^(click|mousedown|pointerdown|keydown)$/.test(l.type)) ||
        (await callOn(cdp, n, handlesClick));
      if (!acts) continue;
      const { seen } = (await callOn(cdp, n, seenInPage)) || {};
      const account = await callOn(cdp, n, accountInExtension, worlds);
      if (seen && !account) suspects.push({ ...n, kind: 'clickable', name: '' });
    }
    await cdp.detach().catch(() => {});
  }
  return { url: page.url(), map, text: res.text, controls, suspects, ...compare(controls) };
}

/** Does the map account for it. A frame the extension isn't in (its content scripts can't go there) says nothing. */
const known = (c) => !!c.account && c.account.as !== 'unmapped';

/** The list of what doesn't add up. */
function compare(controls) {
  const real = controls.filter((c) => c.kind !== 'value' && !c.detached);
  const answerable = real.filter((c) => c.kind !== 'button');
  const tally = {};
  for (const c of answerable) {
    const as = known(c) ? c.account.as : 'missed';
    tally[as] = (tally[as] || 0) + 1;
  }
  const mine = answerable.filter((c) => c.account && c.account.as === 'field');
  return {
    tally,
    missed: answerable.filter((c) => !known(c)),
    buttons: real.filter((c) => c.kind === 'button' && c.seen && !c.ignored && !known(c)),
    // In sight, and still no field: each needs a reason a person would accept.
    apart: answerable.filter((c) => c.seen && c.account && !/^(field|part|captcha|action)$/.test(c.account.as)),
    unseen: mine.filter((c) => !c.seen && !c.account.visible),
    // Its accessible name is nowhere on its line of the map: not one that only says what is picked or how to answer.
    names: mine.filter(
      (c) =>
        c.name &&
        !c.account.option &&
        !BOILERPLATE.test(c.name) &&
        !c.account.said.some((said) => sameName(c.name, said)),
    ),
    options: mine.filter((c) => c.name && c.account.option != null && !sameName(c.name, c.account.option)),
    required: mine.filter((c) => !c.ignored && c.required && c.account.required === false),
  };
}

/** The report of one page, as lines. */
export function report(r, opts = {}) {
  const lines = [];
  const list = (title, items, extra = () => '') => {
    if (!items.length) return;
    lines.push(`  ${title} (${items.length})`);
    for (const c of items) lines.push(`    ${describe(c)}${extra(c)}`);
  };
  lines.push(`${r.url}`);
  lines.push(
    `  ${
      Object.entries(r.tally)
        .map(([k, n]) => `${n} ${k}`)
        .join(', ') || 'no controls'
    }`,
  );
  if (r.map.tally) lines.push(`  ${r.map.tally}`);
  list('MISSED', r.missed);
  list('MISSED BUTTONS', r.buttons);
  list('IN SIGHT, BUT NO FIELD', r.apart, (c) => ` → ${[c.account.as, c.account.why].filter(Boolean).join(': ')}`);
  list('A FIELD NOTHING SHOWS OF', r.unseen, (c) => ` ${c.account.ref}`);
  list('NAMED DIFFERENTLY', r.names, (c) => ` → ${c.account.ref} “${c.account.question}”`);
  list('OPTION NAMED DIFFERENTLY', r.options, (c) => ` → ${c.account.ref} “${c.account.option}”`);
  list('REQUIRED, NOT SAID SO', r.required, (c) => ` → ${c.account.ref} “${c.account.question}”`);
  if (opts.verbose) {
    list('CLICKABLE, NO CONTROL', r.suspects);
    for (const c of r.controls)
      if (c.kind !== 'value')
        lines.push(`    ${describe(c)} ${c.seen ? 'seen' : 'unseen'} → ${JSON.stringify(c.account)}`);
  }
  return lines;
}

/** Wait for the page to go quiet: no requests for a moment (at most 15 s), then `extra` ms more. */
export async function settle(page, extra = 0) {
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await sleep(300 + extra);
}

/** A read some job boards send as a POST: a GraphQL query (Ashby's posting), Phenom's widgets. */
function readPost(request) {
  const { pathname } = new URL(request.url());
  const body = request.postData() || '';
  if (/graphql/i.test(pathname)) return !/\bmutation\b/.test(body);
  return /^\/widgets\/?$/.test(pathname);
}

/** Every request off this machine that isn't a read stops here: no employer hears from a check, and nothing is typed. */
export async function readOnly(page) {
  await page.context().route('**/*', (route) => {
    const request = route.request();
    const local = /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(request.url());
    const read = /^(GET|HEAD|OPTIONS)$/.test(request.method()) || readPost(request);
    return read || local ? route.continue().catch(() => {}) : route.abort().catch(() => {});
  });
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (name) => args.includes(`--${name}`);
  const value = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : null);
  const valued = new Set(['--json', '--wait'].flatMap((k) => (args.includes(k) ? [args.indexOf(k) + 1] : [])));
  let targets = args.filter((a, i) => !a.startsWith('--') && !valued.has(i));
  if (flag('all'))
    targets = (await readdir(path.join(root, 'tests', 'fixtures'))).filter((f) => f.endsWith('.html')).sort();
  if (!targets.length) {
    console.error('Usage: node scripts/coverage.mjs [<url | fixture.html> …] [--all] [--verbose] [--json out.json]');
    process.exit(2);
  }
  const { launch, PROFILE } = await import('../tests/e2e/harness.mjs');
  const { reachForm } = flag('apply') ? await import('../tests/live/survey.mjs') : {};
  const h = await launch();
  const first = h.context.pages()[0];
  const out = [];
  let missed = 0;
  try {
    await h.setProfile(PROFILE);
    for (const target of targets) {
      let page = await h.newPage();
      await readOnly(page);
      try {
        const live = /^[a-z][\w+.-]*:/i.test(target);
        if (flag('apply')) page = await reachForm(page, target);
        else await page.goto(live ? target : h.url(target), { waitUntil: 'load', timeout: 60000 });
        await settle(page, Number(value('wait')) || 400);
        const r = await coverage(h, page);
        missed += r.missed.length;
        out.push(r);
        console.log(report(r, { verbose: flag('verbose') }).join('\n'));
      } catch (err) {
        console.log(`${target}\n  FAILED ${String((err && err.message) || err)}`);
      }
      for (const p of h.context.pages()) if (p !== first) await p.close().catch(() => {});
    }
  } finally {
    await h.close();
  }
  if (value('json'))
    await writeFile(value('json'), JSON.stringify(out, (k, v) => (k === 'parent' ? undefined : v), 1) + '\n');
  console.log(`\n${out.length} pages, ${missed} controls missed`);
  process.exit(missed ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
