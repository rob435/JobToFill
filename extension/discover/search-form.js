/* Discover search controls and local preferences. A restored search never opts into AI suggestions. */
import { $, el } from '../ui/common.js';
import { isTech } from './search.js';
const { discover: D } = globalThis.JTF;

export function readQuery(firms) {
  const niches = [...document.querySelectorAll('#niches input:checked')].map((i) => i.value);
  const seedNames = $('#seeds')
    .value.split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    niches,
    place: $('#place').value,
    size: $('#size').value,
    text: $('#text').value.trim(),
    hideTrackr: $('#hide-trackr').checked,
    hn: $('#use-hn').checked,
    portfolios: $('#use-portfolios').checked,
    seedNames,
    seeds: seedNames.map((n) => D.lookup(firms, n)).filter(Boolean),
  };
}

const LAST_SEARCH = 'jobtofill-discover-search';

/** The search form as it was last searched, kept in this browser so the page opens on the same firms. */
export function rememberSearch() {
  const q = {
    niches: [...document.querySelectorAll('#niches input:checked')].map((i) => i.value),
    place: $('#place').value,
    size: $('#size').value,
    seeds: $('#seeds').value,
    sortTech: $('#sort-tech').checked,
    text: $('#text').value,
    hideTrackr: $('#hide-trackr').checked,
    hn: $('#use-hn').checked,
    portfolios: $('#use-portfolios').checked,
  };
  try {
    localStorage.setItem(LAST_SEARCH, JSON.stringify(q));
  } catch (err) {
    // Storage off: the page just opens on the defaults next time.
  }
}

/** The last search put back in the form; true when there was one. */
function restoreSearch() {
  let q;
  try {
    q = JSON.parse(localStorage.getItem(LAST_SEARCH) || 'null');
  } catch (err) {
    return false;
  }
  if (!q || typeof q !== 'object') return false;
  if (Array.isArray(q.niches))
    for (const box of document.querySelectorAll('#niches input')) box.checked = q.niches.includes(box.value);
  const set = (sel, v) => {
    const box = $(sel);
    if (typeof v === 'string' && (box.tagName !== 'SELECT' || [...box.options].some((o) => o.value === v)))
      box.value = v;
  };
  set('#place', q.place);
  set('#size', q.size);
  set('#seeds', q.seeds);
  set('#text', q.text);
  if (typeof q.hideTrackr === 'boolean') $('#hide-trackr').checked = q.hideTrackr;
  if (typeof q.hn === 'boolean') $('#use-hn').checked = q.hn;
  $('#use-portfolios').checked = q.portfolios === true;
  $('#sort-tech').checked = q.sortTech === true;
  return true;
}

function buildForm() {
  const groups = D.NICHE_GROUPS || { finance: 'Finance' };
  const byGroup = new Map(Object.keys(groups).map((g) => [g, []]));
  for (const [id, n] of Object.entries(D.NICHES)) {
    const g = n.group || 'finance';
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup
      .get(g)
      .push(
        el(
          'label',
          { className: 'chip' },
          el('input', { type: 'checkbox', value: id, checked: id === 'hedge' }),
          n.label,
        ),
      );
  }
  // Each group's kinds ticked or unticked at once ("All" the finance kinds, "None" of the tech ones).
  const setAll = (root, on) => {
    for (const box of root.querySelectorAll('input[type="checkbox"]')) box.checked = on;
  };
  $('#niches').replaceChildren(
    ...[...byGroup]
      .filter(([, chips]) => chips.length)
      .map(([g, chips]) => {
        const group = el(
          'div',
          { className: 'niche-group', dataset: { group: g }, attrs: { role: 'group', 'aria-label': groups[g] || g } },
          el(
            'div',
            { className: 'niche-title' },
            el('span', { className: 'niche-head', textContent: groups[g] || g }),
            el('button', {
              className: 'link small niche-all',
              type: 'button',
              textContent: 'All',
              attrs: { 'aria-label': `All ${groups[g] || g} kinds` },
              onclick: () => setAll(group, true),
            }),
            el('button', {
              className: 'link small niche-none',
              type: 'button',
              textContent: 'None',
              attrs: { 'aria-label': `No ${groups[g] || g} kinds` },
              onclick: () => setAll(group, false),
            }),
          ),
          el('div', { className: 'chips' }, chips),
        );
        return group;
      }),
  );
  $('#niche-all').onclick = () => setAll($('#niches'), true);
  $('#niche-none').onclick = () => setAll($('#niches'), false);
  $('#place').replaceChildren(
    ...Object.entries(D.PLACES).map(([id, p]) => el('option', { value: id, textContent: p.label })),
  );
  $('#place').value = 'london';
  $('#size').replaceChildren(
    ...Object.entries(D.SIZES).map(([id, s]) => el('option', { value: id, textContent: s.label })),
  );
  $('#size').value = 'small';
}

export function setupSearch(search) {
  buildForm();
  const searched = restoreSearch();
  $('#query').addEventListener('submit', search);
  $('#explore-tech').addEventListener('click', () => {
    for (const box of document.querySelectorAll('#niches input')) box.checked = isTech(box.value);
    $('#place').value = 'any';
    $('#size').value = 'any';
    $('#text').value = $('#seeds').value = '';
    $('#use-portfolios').checked = $('#sort-tech').checked = true;
    $('#sort-way').checked = $('#only-contact').checked = $('#only-open').checked = false;
    $('#use-ai').checked = false;
    $('#query').requestSubmit();
  });
  return searched;
}

/** Let the reader keep using the registry with the sources already available. */
export async function readAvailable(read, query) {
  const button = $('#show-available');
  const ready = $('#lists-ready');
  ready.hidden = true;
  const onReady = () => {
    ready.textContent = 'New lists are ready. Search again to include them.';
    ready.hidden = false;
  };
  let release;
  const stopWaiting = new Promise((resolve) => {
    release = () => resolve();
  });
  button.onclick = release;
  const show = setTimeout(() => {
    button.hidden = false;
  }, 1000);
  const limit = setTimeout(release, 25000);
  try {
    return await read(query, { stopWaiting, onReady });
  } finally {
    clearTimeout(show);
    clearTimeout(limit);
    button.hidden = true;
    button.onclick = null;
  }
}
