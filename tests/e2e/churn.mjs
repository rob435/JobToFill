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
    return `${el.localName}:${((label && label.textContent) || '').trim().slice(0, 40)}`;
  };
  const shownBy = (el) => {
    if (el.type === 'radio' || el.type === 'checkbox') return el.checked ? 'ticked' : '';
    if (el.type === 'file') return Array.from(el.files || [], (f) => f.name).join(', ');
    if (el.type === 'password') return el.value ? '•'.repeat(el.value.length) : '';
    if (el.localName === 'select') return el.selectedOptions[0] ? el.selectedOptions[0].text.trim() : '';
    if (el.localName === 'button' || el.isContentEditable) return el.textContent.trim();
    return el.value == null ? '' : el.value;
  };
  const entry = (el) => {
    let e = seen.get(el);
    if (!e) {
      e = { name: nameOf(el), first: shownBy(el), last: shownBy(el), shown: [], opens: 0, focuses: 0, outlines: 0 };
      e.open = el.getAttribute('aria-expanded') === 'true';
      e.lit = el.hasAttribute('data-jtf-hl');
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
    for (const root of roots)
      for (const el of root.querySelectorAll(CONTROLS)) {
        const e = entry(el);
        const now = shownBy(el);
        if (now !== e.last) {
          e.shown.push({ at: at(), value: now.slice(0, 80) });
          e.last = now;
        }
        const open = el.getAttribute('aria-expanded') === 'true';
        if (open && !e.open) e.opens++;
        e.open = open;
        const lit = el.hasAttribute('data-jtf-hl');
        if (lit !== e.lit) e.outlines++;
        e.lit = lit;
      }
    requestAnimationFrame(look);
  };
  document.addEventListener('focusin', (ev) => {
    const el = ev.composedPath()[0];
    if (el && el.matches && el.matches(CONTROLS)) entry(el).focuses++;
  });
  let scrolls = 0;
  document.addEventListener('scroll', () => scrolls++, true);
  const start = () => requestAnimationFrame(look);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
  globalThis.__churn = {
    reset() {
      seen.clear();
      scrolls = 0;
    },
    read: () => ({ scrolls, controls: Array.from(seen.values(), ({ open, lit, ...e }) => ({ ...e, open, lit })) }),
  };
}

/** Open a fixture with the recorder in it from the start (Chromium: Playwright's init scripts). */
export async function openRecorded(h, file, host) {
  const page = await h.newPage();
  await page.addInitScript(record);
  await page.goto(/^https?:/.test(file) ? file : h.url(file, host));
  return page;
}

/** Is `value` one a control only passes through on its way to `to`: typed letter by letter, a search for it? */
const onTheWay = (value, to) => !!value && to.toLowerCase().startsWith(value.toLowerCase());

/**
 * What the recorder saw. Each control that changed: `shown` (every value it showed, in order), `rewrites` (times a
 * finished answer was changed or emptied, not counting letters typed on the way to one), `opens`, `focuses` and
 * `outlines` (times its outline was drawn or taken away; one is a fill). Totals beside them.
 */
export async function churnOf(page) {
  const { scrolls, controls } = await page.evaluate(() => globalThis.__churn.read());
  const out = { scrolls, rewrites: 0, reopens: 0, refocuses: 0, flicker: 0, controls: {} };
  for (const c of controls) {
    if (!c.shown.length && !c.opens && !c.outlines && c.focuses < 2) continue;
    const values = c.shown.map((s) => s.value);
    let rewrites = 0;
    values.forEach((v, i) => {
      const was = i ? values[i - 1] : c.first;
      if (!i || !was || onTheWay(was, v)) return;
      rewrites++;
    });
    const name = out.controls[c.name] ? `${c.name} (${Object.keys(out.controls).length})` : c.name;
    out.controls[name] = { shown: c.shown, rewrites, opens: c.opens, focuses: c.focuses, outlines: c.outlines };
    out.rewrites += rewrites;
    out.reopens += Math.max(0, c.opens - 1);
    out.refocuses += Math.max(0, c.focuses - 1);
    out.flicker += Math.max(0, c.outlines - 1);
  }
  return out;
}

/** Nothing the fill did was done again: no answer rewritten, no list opened twice, no outline redrawn. */
export function steady(churn, { except = [] } = {}) {
  const busy = Object.entries(churn.controls)
    .filter(([name]) => !except.some((re) => re.test(name)))
    .filter(([, c]) => c.rewrites || c.opens > 1 || c.outlines > 1)
    .map(([name, c]) => `${name}: ${c.rewrites} rewrites, ${c.opens} opens, ${c.outlines} outline changes`);
  assert.deepEqual(busy, [], 'every field is answered once and left alone');
}
