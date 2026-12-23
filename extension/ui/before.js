/*
 * JobToFill — what is said before an application is begun (lib/before.js), as the popup and the panel draw it: the
 * question with its buttons, or a quiet line (“You applied to Acme for Operations Analyst on 3 December”).
 */
import { el } from './common.js';

/**
 * Draw it in `box`, or hide the box when there is nothing to say. `press(id, view)`: a button was pressed. `loud`: it
 * was just asked for, so the keyboard goes to it.
 */
export function drawBefore(box, view, press, { loud = false } = {}) {
  // Drawn already: left as it is. The panel draws its head at every change of the page, and a screen reader would hear the
  // question each time, and the keyboard lose the button it was on.
  const shows = JSON.stringify(view && [view.text, view.way, view.actions]);
  if (!loud && box.dataset.shows === shows) return;
  box.dataset.shows = shows;
  box.hidden = !view;
  box.className = `before${view && view.stop ? ' asks' : ''}`;
  if (!view) return box.replaceChildren();
  const buttons = (view.actions || []).map(({ id, label }) =>
    el('button', {
      type: 'button',
      className: 'small',
      textContent: label,
      dataset: { press: id },
      onclick: () => press(id, view),
    }),
  );
  box.replaceChildren(
    el('p', { textContent: view.text }),
    ...(buttons.length ? [el('div', { className: 'before-do' }, ...buttons)] : []),
  );
  if (loud && buttons.length) buttons[0].focus();
}
