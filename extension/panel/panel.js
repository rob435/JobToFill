/*
 * JobToFill — the panel beside the page (its first shape: a plain list, for the parts that draw into it). It shows the
 * tab in its address (?tab=12), asks the background for that page's sheet, and asks again when the page says it changed.
 */
import { $, api, el } from '../ui/common.js';
import { renderLook } from './look.js';
import { openRework, reworkable } from './rework.js';

const FOLLOW = 30e3; // the page tells of changes this long; asked again before it is over
const tabId = Number(new URLSearchParams(location.search).get('tab'));
const send = (message) => api.runtime.sendMessage({ tabId, ...message });

/** What the parts are given: the sheet as last read, and what they may ask for. */
const ctx = {
  tabId,
  view: null,
  send,
  refresh,
  go: (row) => send({ type: 'jtf:sheet-go', frameId: row.frameId, id: row.id }),
  set: (row, change) => send({ type: 'jtf:sheet-set', frameId: row.frameId, id: row.id, was: row.value, ...change }),
};

function render() {
  const { view } = ctx;
  $('#what').textContent = [view.role, view.company].filter(Boolean).join(' at ') || view.title;
  $('#rows').replaceChildren(
    ...view.rows.map((row) => {
      const slot = el('div');
      return el(
        'li',
        { dataset: { id: row.id, frame: row.frameId } },
        el('button', { type: 'button', className: 'link', textContent: row.question, onclick: () => ctx.go(row) }),
        el('p', { textContent: row.hidden ? 'Answered, not shown here' : row.value || row.whyWords || '' }),
        reworkable(row, view)
          ? el('button', { type: 'button', textContent: 'Change it here', onclick: () => openRework(slot, row, ctx) })
          : null,
        slot,
      );
    }),
  );
  renderLook($('#look'), ctx);
}

async function refresh() {
  const view = await send({ type: 'jtf:sheet', watch: FOLLOW });
  $('#state').textContent = (view && view.error) || '';
  if (!view || view.error) return;
  ctx.view = view;
  render();
}

api.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'jtf:sheet-changed' && sender.tab && sender.tab.id === tabId) refresh();
});
setInterval(refresh, FOLLOW - 10e3);
refresh();
