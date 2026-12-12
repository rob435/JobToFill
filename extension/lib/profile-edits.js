/* JobToFill — rebase a Settings edit onto the latest stored profile, even after the page closes. */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const hasIds = (...lists) =>
    lists.every((list) => list.every((x) => isObject(x) && typeof x.id === 'string' && x.id));

  /** Do two stored values hold the same (keys in any order, a key set to undefined as good as absent)? */
  function same(a, b) {
    if (a === b) return true;
    if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
    if (!isObject(a) || !isObject(b)) return false;
    const keys = (o) => Object.keys(o).filter((k) => o[k] !== undefined);
    const mine = keys(a);
    return mine.length === keys(b).length && mine.every((k) => same(a[k], b[k]));
  }

  /**
   * What to store: `theirs` (the profile as stored now) with what this page changed on top, that is where `mine` (the
   * page's copy) differs from `base` (the stored profile it last matched). A value the page didn't change is
   * theirs; one it did is its own, also when both changed it (the page's is what the person sees). Undefined: the
   * value is gone.
   * Work, education and custom answer rows have persistent IDs. Index-based merges
   * can put an edit onto a different employer after a concurrent insert, move or deletion.
   */
  function mergeEdits(base, mine, theirs) {
    if (same(mine, base)) return theirs;
    if (same(theirs, base) || same(theirs, mine)) return mine;
    if (isObject(mine) && isObject(theirs) && (base === undefined || isObject(base))) {
      const b = base || {};
      const out = {};
      for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine), ...Object.keys(b)])) {
        const value = mergeEdits(b[key], mine[key], theirs[key]);
        if (value !== undefined) out[key] = value;
      }
      return out;
    }
    if (Array.isArray(base) && Array.isArray(mine) && Array.isArray(theirs)) return mergeList(base, mine, theirs);
    return mine;
  }

  /** mergeEdits for a list that both sides changed. */
  function mergeList(base, mine, theirs) {
    if (hasIds(base, mine, theirs)) {
      const ids = (list) => list.map((x) => x.id);
      const byId = (list) => new Map(list.map((x) => [x.id, x]));
      const [b, m, t] = [byId(base), byId(mine), byId(theirs)];
      // In the page's order when it added, removed or moved one, else in theirs; what only the other has goes after.
      const lead = same(ids(mine), ids(base)) ? [theirs, mine] : [mine, theirs];
      const order = new Set([...ids(lead[0]), ...ids(lead[1]), ...ids(base)]);
      return [...order].map((id) => mergeEdits(b.get(id), m.get(id), t.get(id))).filter((x) => x !== undefined);
    }
    return mine;
  }

  JTF.profileEdits = { same, mergeEdits };
  if (typeof module === 'object' && module.exports) module.exports = JTF.profileEdits;
})(globalThis);
