// What a person watching the page sees while JobToFill works on it, counted: a recorder that goes into a page before it
// loads and notes, for every control, each change to what it shows, each time its menu opens, each time it takes the
// focus and each time its outline is drawn or taken away. A fill that is sure of itself writes a box once, opens a list
// once and leaves it; one that keeps coming back to its own answers shows here as rewrites, reopenings and flicker.
//   const page = await openRecorded(h, 'greenhouse.html');
//   await h.fill(page);
//   const churn = await churnOf(page);   // { controls: { name: { shown: [...], opens, focuses, outlines } }, … }
//   steady(churn);                       // asserts nothing was written, opened or outlined twice
import assert from 'node:assert/strict';

/** Runs in the page: samples every control each frame, so only what a person could see counts as a change. */
function record() {
  if (globalThis.__churn) return;
  const seen = new Map();
  const started = performance.now();
  const at = () => Math.round(performance.now() - started);
  const CONTROLS =
    'input:not([type="hidden"]), textarea, select, [role="combobox"], button[aria-haspopup], [contenteditable="true"]';
  const nameOf = (el) => {
    const own = el.id || el.name || el.getAttribute('data-automation-id') || el.getAttribute('aria-label') || '';
    if (own && !/^(react-select-\d+|:r|radix-)/.test(own))
      return el.type === 'radio' || el.type === 'checkbox' ? `${own}=${el.value}` : own;
    const label =
      (el.labels && el.labels[0]) || el.closest('label, fieldset, [data-automation-id^="formField"], .field');
    return `${el.localName}:${((label && label.textContent) || el.textContent || '').trim().slice(0, 40)}`;
  };
  const shownBy = (el) => {
    if (el.type === 'radio' || el.type === 'checkbox') return el.checked ? 'ticked' : '';
    if (el.type === 'file') return Array.from(el.files || [], (f) => f.name).join(', ');
    if (el.type === 'password') return el.value ? '•'.repeat(el.value.length) : '';
    if (el.localName === 'select') {
      const text = el.selectedOptions[0] ? el.selectedOptions[0].text.trim() : '';
      // "-- Loading --" giving way to "Please select" is a list with no answer yet, not an answer rewritten.
      return el.value && !/^\W*(please )?(select|choose|pick|loading)\b/i.test(text) ? text : '';
    }
    if (el.localName === 'button' || el.isContentEditable) return el.textContent.trim();
    return el.value == null ? '' : el.value;
  };
  // A box that is typed into to search a list keeps its answer beside it (a chip, a line of text): the words its widget
  // shows, but for its menu's, tell a search that ended in a pick from one that found nothing.
  const searches = (el) =>
    el.localName === 'input' &&
    (el.getAttribute('role') === 'combobox' ||
      el.hasAttribute('aria-autocomplete') ||
      /^searchBox$/.test(el.getAttribute('data-automation-id') || '') ||
      el.type === 'search');
  const LIST =
    '[role="listbox"]:not([data-automation-id*="selected"]), [role="menu"], [role="dialog"], [aria-live], [role="alert"], script, style';
  const widgetText = (el) => {
    let box = el.parentElement;
    for (let a = box; a && a.parentElement && a.parentElement.querySelectorAll(CONTROLS).length === 1;)
      box = a = a.parentElement;
    if (!box) return '';
    let text = '';
    const walk = (n) => {
      if (n.nodeType === 3) text += ` ${n.data}`;
      else if (n.nodeType === 1 && !n.matches(LIST)) n.childNodes.forEach(walk);
    };
    walk(box);
    return text.replace(/\s+/g, ' ').trim();
  };
  const entry = (el) => {
    let e = seen.get(el);
    if (!e) {
      e = { name: nameOf(el), first: shownBy(el), last: shownBy(el), shown: [], opened: [], focuses: 0, outlines: 0 };
      e.open = el.getAttribute('aria-expanded') === 'true';
      e.lit = el.hasAttribute('data-jtf-hl');
      e.beside = searches(el) ? [{ at: 0, text: widgetText(el) }] : null;
      seen.set(el, e);
    }
    return e;
  };
  const roots = [document];
  const walk = () => {
    for (const root of roots)
      for (const el of root.querySelectorAll('*'))
        if (el.shadowRoot && !roots.includes(el.shadowRoot) && el.localName !== 'jobtofill-ui')
          roots.push(el.shadowRoot);
  };
  let frame = 0;
  const look = () => {
    if (frame++ % 30 === 0) walk();
    for (const root of roots) {
      for (const el of root.querySelectorAll(CONTROLS)) {
        const e = entry(el);
        const now = shownBy(el);
        if (now !== e.last) {
          e.shown.push({ at: at(), value: now.slice(0, 80) });
          e.last = now;
        }
        if (e.beside && (e.shown.length || e.opened.length)) {
          const text = widgetText(el);
          if (text !== e.beside[e.beside.length - 1].text) e.beside.push({ at: at(), text });
        }
        const open = el.getAttribute('aria-expanded') === 'true';
        if (open && !e.open) e.opened.push(at());
        e.open = open;
      }
      // Outlines go round what the person sees: the control, a tick box's words, an upload's row.
      for (const el of root.querySelectorAll('[data-jtf-hl]')) if (!seen.has(el)) entry(el).lit = false;
    }
    for (const [el, e] of seen) {
      const lit = el.hasAttribute('data-jtf-hl');
      if (lit !== e.lit) e.outlines++;
      e.lit = lit;
    }
    requestAnimationFrame(look);
  };
  // The focus arriving, and the event a fill sends besides for a widget that listens for it, are one visit.
  let focused = null;
  document.addEventListener('focusin', (ev) => {
    const el = ev.composedPath()[0];
    if (el === focused) return;
    focused = el;
    if (el && el.matches && el.matches(CONTROLS)) entry(el).focuses++;
  });
  document.addEventListener('focusout', () => (focused = null));
  // The page itself, or a pane of the form, moving: not a menu's own list. `turns`: times it went back the way it came.
  let scrolls = 0;
  let turns = 0;
  let tops = new Map();
  document.addEventListener(
    'scroll',
    (ev) => {
      const el = ev.target;
      if (el !== document && !(el.querySelectorAll && el.querySelectorAll(CONTROLS).length > 1)) return;
      scrolls++;
      const top = Math.round(el === document ? globalThis.scrollY : el.scrollTop);
      const was = tops.get(el) || { top: 0, way: 0 };
      const way = Math.sign(top - was.top);
      if (way && was.way && way !== was.way) turns++;
      tops.set(el, { top, way: way || was.way });
    },
    true,
  );
  const start = () => requestAnimationFrame(look);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
  globalThis.__churn = {
    reset() {
      seen.clear();
      scrolls = turns = 0;
      tops = new Map();
    },
    read: () => ({
      scrolls,
      turns,
      controls: Array.from(seen.values(), ({ open, lit, ...e }) => ({ ...e, open, lit })),
    }),
  };
}

/** Open a fixture with the recorder in it from the start (Chromium: Playwright's init scripts). */
export async function openRecorded(h, file, host) {
  const page = await h.newPage();
  await page.addInitScript(record);
  await page.goto(/^https?:/.test(file) ? file : h.url(file, host));
  return page;
}

/**
 * A job's description at the foot of a fixture that is a form alone: Quick apply writes nothing for a job it can't
 * read, and stops there. A page that has one (or a live site's) is left as it is.
 */
export const withJob = (page) =>
  page.evaluate(() => {
    if (location.protocol === 'https:' || document.querySelector('#job-description')) return;
    const job = document.body.appendChild(document.createElement('section'));
    job.id = 'job-description';
    job.innerHTML = `<h2>About the role</h2><p>Acme Capital is hiring technology interns for its London office. You will
      build and test Python services that reconcile trades every night, write data quality checks in SQL and explain what
      broke to the traders and engineers who depend on them.</p><h2>What we look for</h2><ul><li>You are studying for a
      degree in computer science, mathematics or a related subject.</li><li>You write clear Python or SQL and test what
      you write.</li><li>You explain technical problems plainly to people who are not engineers.</li></ul><p>The
      internship runs for ten weeks from June. We welcome applications from all backgrounds.</p>`;
  });

/** Is `value` one a control only passes through on its way to `to`: typed letter by letter, a search for it? */
const onTheWay = (value, to) => !!value && to.toLowerCase().startsWith(value.toLowerCase());

// A date being typed part by part: letters of its pattern still showing, or a part padded with noughts until its last
// digit is in ("10/MM/YYYY", "01" on the way to 12, "0019" to 1990).
const HALF_TYPED = /[MDY]{2,4}|\b0{1,3}\d{0,3}$|^0\d?$|\b0\d{3}\b/;

/** Did a search box's widget show something new beside it from `from` to `until` (the pick: a chip, a line of text)? */
function picked(beside, from, until) {
  for (let i = 1; i < beside.length; i++)
    if (beside[i].at >= from - 50 && beside[i].at <= until && beside[i].text.length > beside[i - 1].text.length)
      return true;
  return false;
}

/** Times a control's finished answer was changed or emptied, or a list that hadn't got it searched for it again. */
function rewritesOf(c) {
  let n = 0;
  let missed = 0; // searches that ended without a pick
  c.shown.forEach(({ at, value: v }, i) => {
    const was = i ? c.shown[i - 1].value : c.first;
    if (!was || onTheWay(was, v) || (/^[\dMDY/. -]+$/.test(was) && HALF_TYPED.test(was))) return;
    if (c.beside) {
      if (!i) return;
      if (picked(c.beside, c.shown[i - 1].at, at + 400)) return;
      // One search that finds nothing is how a list says it hasn't got it. Any more is asking it again.
      if (!missed++) return;
    } else if (!i) return;
    n++;
  });
  return n;
}

/**
 * What the recorder saw. Each control that changed: `shown` (every value it showed, in order), `rewrites` (times a
 * finished answer was changed or emptied, not counting letters typed on the way to one, or a search's words giving way
 * to its pick), `opens` (when: `opened`), `focuses` and `outlines` (times its outline was drawn or taken away; one is a fill). Totals
 * beside them.
 */
export async function churnOf(page) {
  // The form may be in a frame of its own (iCIMS): what every frame saw, together.
  const seen = await Promise.all(
    page.frames().map((f) => f.evaluate(() => globalThis.__churn && globalThis.__churn.read()).catch(() => null)),
  );
  const frames = seen.filter(Boolean);
  const [scrolls, turns] = ['scrolls', 'turns'].map((k) => frames.reduce((n, f) => n + f[k], 0));
  const controls = frames.flatMap((f) => f.controls);
  const out = { scrolls, turns, rewrites: 0, reopens: 0, refocuses: 0, flicker: 0, controls: {} };
  for (const c of controls) {
    const opens = c.opened.length;
    if (!c.shown.length && !opens && !c.outlines && c.focuses < 2) continue;
    const rewrites = rewritesOf(c);
    const name = out.controls[c.name] ? `${c.name} (${Object.keys(out.controls).length})` : c.name;
    out.controls[name] = {
      shown: c.shown,
      rewrites,
      opens,
      opened: c.opened,
      focuses: c.focuses,
      outlines: c.outlines,
    };
    out.rewrites += rewrites;
    out.reopens += Math.max(0, opens - 1);
    out.refocuses += Math.max(0, c.focuses - 1);
    out.flicker += Math.max(0, c.outlines - 1);
  }
  return out;
}

/**
 * Nothing the run did was done again: no answer rewritten, no list opened twice, no outline redrawn. A list the AI
 * answers (`asked`) is opened once to read what it offers and once for the answer that comes back. The page goes down
 * the form and back to where it was, for the fill and again for the AI's answers (3 `turns`; more on a form a menu near
 * its end makes longer while it is open, which jumps back as it closes).
 */
export function steady(churn, { except = [], asked = [], turns = 3 } = {}) {
  const is = (res, name) => res.some((re) => re.test(name));
  const busy = Object.entries(churn.controls)
    .filter(([name]) => !is(except, name))
    .filter(([name, c]) => c.rewrites || c.opens > (is(asked, name) ? 2 : 1) || c.outlines > 1)
    .map(
      ([name, c]) =>
        `${name}: ${c.rewrites} rewrites, opened at ${c.opened.join(', ') || 'no time'}, ${c.outlines} outline changes ` +
        c.shown.map((s) => `${s.at}ms “${s.value.slice(0, 24)}”`).join(' → '),
    );
  assert.deepEqual(busy, [], 'every field is answered once and left alone');
  assert.ok(churn.turns <= turns, `the page scrolled back and forth: it turned ${churn.turns} times`);
}
