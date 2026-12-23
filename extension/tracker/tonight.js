/*
 * JobToFill — Tonight, at the top of Applications: your open applications in one list, which to read and send, which
 * need you, and which are being got ready. The list is the background's (lib/night-run.js) and what each row says is
 * worked out in lib/night.js; here it is drawn, and its buttons ask. `page`: see tracker.js.
 */
import { $, api, el, plural, sectionFor } from '../ui/common.js';

const { store, night } = globalThis.JTF;

const GROUPS = [
  ['send', 'Read and send'],
  ['you', 'Needs you'],
  ['way', 'Under way'],
];
const state = { items: [], walk: null };
let page = null;

/** Ask the background for something; what it couldn't do is said at the foot of the page. */
async function ask(message) {
  const r = await page.send(message).catch((err) => ({ error: String(err.message || err) }));
  if (r && r.error) page.note(r.error);
  return r && r.error ? null : r || {};
}

export async function load() {
  const { profile } = await store.getActive();
  const [items, kept] = await Promise.all([store.getTonight(profile.id), api.storage.session.get(night.WALK)]);
  state.items = items;
  state.walk = kept[night.WALK] || null;
}

/** "IMC", or the site when no employer is known. */
const firmOf = (item) => item.company || night.hostOf(item.form || item.url).replace(/^www\./, '') || 'This page';
const nameOf = (item) => [firmOf(item), item.role].filter(Boolean).join(' · ');

const DO = {
  open: (item) => ask({ type: 'jtf:night-open', id: item.id }),
  again: (item) => ask({ type: 'jtf:night-again', id: item.id }),
  fact: (item) =>
    api.tabs.create({ url: api.runtime.getURL(`options/options.html#${sectionFor(item.facts[0].type)}`) }),
};

/** Take one off, or them all, with the way back. */
async function takeOff(id, said) {
  const r = await ask({ type: 'jtf:night-off', id });
  if (!r) return;
  await page.refresh();
  page.note(said, async () => {
    await ask({ type: 'jtf:night-add', items: r.undo.items });
    await page.refresh();
  });
}

function row(item, group) {
  const closes = night.closing(item.closes || page.state.closes[item.appId]);
  const name = nameOf(item);
  const buttons = night.actions(item).map((a) =>
    el('button', {
      type: 'button',
      className: `small${a.primary || (group === 'send' && a.id === 'open') ? ' primary' : ''}`,
      textContent: a.label,
      dataset: { key: `tonight-${a.id}-${item.id}` },
      attrs: { 'aria-label': `${a.label}: ${name}` },
      onclick: () => DO[a.id](item),
    }),
  );
  return el(
    'li',
    { className: `tonight-row ${group}`, dataset: { id: item.id } },
    el(
      'p',
      { className: 'tonight-job' },
      el('strong', { textContent: firmOf(item) }),
      item.role ? el('span', { className: 'muted', textContent: ` · ${item.role}` }) : null,
    ),
    el(
      'p',
      { className: 'tonight-line' },
      el('span', { textContent: night.words(item, { full: night.isFull(state.items) }) }),
      closes
        ? el(
            'span',
            { className: `tonight-closes ${/today|tomorrow|closed/.test(closes) ? 'soon' : 'muted'}` },
            el('span', { className: 'dot', textContent: ' · ' }),
            closes,
          )
        : null,
    ),
    el('div', { className: 'row tonight-do' }, ...buttons),
    el('button', {
      type: 'button',
      className: 'tonight-off',
      textContent: '×',
      title: 'Take it off the list (its tab stays open)',
      dataset: { key: `tonight-off-${item.id}` },
      attrs: { 'aria-label': `Take ${name} off the list` },
      onclick: () => takeOff(item.id, `${firmOf(item)} is off tonight’s list. Its tab stays open.`),
    }),
  );
}

const PAUSED = {
  left: 'Paused.',
  stopped: 'Paused: you stopped the last one.',
  covered: 'Paused: the window was covered, and a covered tab fills slowly.',
};

/** What "one after another" is doing, and what of the list it leaves out. */
function walkWords() {
  const { walk, items } = state;
  if (!walk) return '';
  if (walk.paused) return PAUSED[walk.paused] || PAUSED.left;
  const apart = items.filter((x) => night.nextToFill([x]) && x.windowId !== walk.windowId).length;
  return [
    walk.tabId == null
      ? 'Waiting for the next letter and CV…'
      : 'Filling them one after another. Leave this window in view: a covered tab fills slowly.',
    apart
      ? `${plural(apart, 'more is', 'more are')} in another window: open ${apart === 1 ? 'it' : 'them'} yourself.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** The buttons beside the heading: fill them in turn, or carry on or stop where that is under way. */
function walkButtons() {
  const { walk, items } = state;
  const button = (key, label, on, className = 'small') =>
    el('button', {
      type: 'button',
      className,
      textContent: label,
      dataset: { key: `tonight-walk-${key}` },
      onclick: () => ask({ type: 'jtf:night-walk', on }),
    });
  if (walk)
    return [
      walk.paused ? button('on', 'Carry on', true, 'small primary') : null,
      button('off', walk.paused ? 'Leave it there' : 'Stop', false),
    ];
  const coming = items.filter((x) => /^(waiting|opening|writing)$/.test(x.state) || night.nextToFill([x]));
  return coming.length > 1 && night.nextToFill(items) ? [button('on', 'Fill them one after another', true)] : [];
}

/** The section's frame, drawn once: what is said in it is read out as it changes. */
function frame(section) {
  section.append(
    el(
      'div',
      { className: 'card-head' },
      el('h2', { id: 'tonight-title', textContent: 'Tonight' }),
      el('div', { id: 'tonight-walk', className: 'row' }),
    ),
    el('p', { id: 'tonight-said', className: 'small muted', attrs: { role: 'status', 'aria-live': 'polite' } }),
    el('div', { id: 'tonight-groups' }),
    el(
      'div',
      { className: 'tonight-foot' },
      el('button', {
        type: 'button',
        id: 'tonight-clear',
        className: 'link small',
        textContent: 'Clear the list',
        dataset: { key: 'tonight-clear' },
        onclick: () => takeOff('all', 'Tonight’s list is cleared. The tabs stay open.'),
      }),
    ),
  );
}

export function render(ctx) {
  const first = !page;
  page = ctx;
  const section = $('#tonight');
  if (first) begin(section);
  section.hidden = !state.items.length;
  $('#tonight-walk').replaceChildren(...walkButtons().filter(Boolean));
  const said = walkWords();
  if ($('#tonight-said').textContent !== said) $('#tonight-said').textContent = said;
  $('#tonight-said').hidden = !said;
  $('#tonight-groups').replaceChildren(
    ...GROUPS.flatMap(([group, title]) => {
      const mine = night.order(
        state.items.filter((x) => night.group(x) === group),
        page.state.closes,
      );
      if (!mine.length) return [];
      return [
        el('h3', { id: `tonight-${group}`, textContent: `${title} (${mine.length})` }),
        el(
          'ul',
          { className: 'plain tonight-list', attrs: { 'aria-labelledby': `tonight-${group}` } },
          ...mine.map((x) => row(x, group)),
        ),
      ];
    }),
  );
}

/** Once: the frame, and what the rows say looked at again whenever you come back to the page. */
function begin(section) {
  frame(section);
  const look = () => document.visibilityState === 'visible' && state.items.length && ask({ type: 'jtf:night-look' });
  look();
  document.addEventListener('visibilitychange', look);
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && changes[night.WALK]) page.refresh();
  });
}
