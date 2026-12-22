/* JobToFill — one written answer said differently, in the panel (built in its own branch). */
/** Can this row's answer be reworked here? */
export const reworkable = () => false;
/** Open the editor for `row` in `host`; returns close(). `ctx`: see panel.js. */
export function openRework() {
  return () => {};
}
