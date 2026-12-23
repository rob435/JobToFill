/*
 * JobToFill — housekeeping: what is put away, and later removed, by itself. The rules only, each a pure function of
 * what is stored and the time; store.tidyUp runs them (once a day, on an alarm and as the browser starts), and
 * docs/development.md › "What is kept, and for how long" lists every key with its limit and lifetime.
 *
 *   applications(list, { now, since, days, asked }) → the log: duplicates merged, applications never sent put with the
 *                                               old attempts after `days` and removed OLD_DAYS later; the links of
 *                                               tests done and calls long over removed (tracker.settleDates)
 *   tombstone(app)                            → the line that stays of one it deletes, to know the job by, or null
 *   earlier(list, { since, answered }) → those from before it was noted whether one was sent: only you know
 *   shortlist(items, { now, since, applied }) → Find jobs' shortlist: closed roles noted, and removed CLOSED_DAYS later
 *   shelve(list, limit, now)                  → { list, over }: what a full list pushes out, for its shelf
 *   shelf(items, { now, since, limit })       → older letters and answers: removed SHELF_DAYS after they were shelved
 *   caches({ jobsCache, discoverCache }, now) → what can be fetched again, once it is stale
 *
 * Nothing the person did or wrote goes without having been shown first where it can be taken back, for at least
 * OLD_DAYS, CLOSED_DAYS or SHELF_DAYS; the clocks of what was there before start with `since` (the first run after an
 * update, or a restored backup). An application from before `since` may have been sent with nobody noting it: it is
 * never removed before the Applications page asked which were (`asked`, when it did). Each rule gives back the very list
 * it was given when nothing is due, so a second run writes nothing. An application you pressed Submit on (`pressed`) is
 * not on these clocks: it stays in the list until you, an email or its page say whether it went.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const DAY = 86400000;

  // Settings › Application log › "Tidy away applications I never sent after": days, 0 for never.
  const TIDY_DAYS = [7, 14, 30, 0];
  const DEFAULT_TIDY = 14;
  const WEAK_DAYS = 2; // a fill that was hardly an application (tracker.weak)
  const OLD_DAYS = 60; // how long an old attempt can be restored
  const CLOSED_DAYS = 30; // how long a closed role stays on the shortlist
  const STALE_DAYS = 180; // a role saved this long ago with no deadline has most likely closed
  const SHELF_DAYS = 180; // how long older letters and answers can be put back
  const UNSORTED_DAYS = 60; // emails the tracker couldn't place
  const LIST_DAYS = 30; // Trackr's, Simplify's and Hacker News's lists on Discover
  const FIRM_DAYS = 90; // a firm's careers check, contacts, research and reasons to write

  const tidyDays = (settings) => {
    const n = Number(settings && settings.tidyAttempts);
    return settings && settings.tidyAttempts != null && TIDY_DAYS.includes(n) ? n : DEFAULT_TIDY;
  };

  /** When an application that was never sent goes to the old attempts, or null when it doesn't. */
  function oldFrom(a, { since = 0, days = DEFAULT_TIDY } = {}) {
    const T = JTF.tracker;
    if (!days || !a || a.old || T.real(a)) return null;
    const left = Math.max(a.updatedAt || 0, a.date || 0, since) + (T.weak(a) ? Math.min(WEAK_DAYS, days) : days) * DAY;
    // One whose form is still open ("closes 15 January") isn't given up on before the day after.
    return Math.max(left, (!T.weak(a) && Date.parse(`${a.closes}T00:00`) + 2 * DAY) || 0);
  }

  /** When the person said on its form that one isn't sent (“Did you send it?” → “Carry on”, lib/before.js); 0 for never. */
  const toldOf = (a) => ((a.passed || []).includes('filled') && a.asked) || 0;

  /**
   * When an old attempt is removed for good, or null: it isn't one, "Never" is chosen, it is from before `since` and
   * the person hasn't been asked yet whether it was sent, or it is the copy of a merged one that was sent or noted.
   */
  function goneFrom(a, { since = 0, days = DEFAULT_TIDY, asked: all = 0 } = {}) {
    const asked = all || (a && toldOf(a));
    if (!days || !a || !a.old || ((a.date || 0) < since && !asked)) return null;
    if (a.old.into && JTF.tracker.real(a)) return null;
    return Math.max(a.old.at || 0, since, (a.date || 0) < since ? asked : 0) + OLD_DAYS * DAY;
  }

  /**
   * The applications from before it was noted whether one was sent, which only the person can say, those put away since
   * among them. None once it is answered; nor one answered on its own form (“Did you send it?” → “Carry on”).
   */
  function earlier(list, { since = 0, answered = 0 } = {}) {
    if (!since || answered) return [];
    return (list || []).filter(
      (a) => (a.date || 0) < since && !(a.old && a.old.into) && !toldOf(a) && !JTF.tracker.real(a),
    );
  }

  /** The log as it should be now: { list, moved (ids merged into another), old (put away), removed, gone (those) }. */
  function applications(list, { now = Date.now(), since = 0, days = DEFAULT_TIDY, asked = 0 } = {}) {
    const T = JTF.tracker;
    const merged = T.mergeDuplicates(list, now);
    const all = merged.copies.length
      ? [...merged.list, ...merged.copies].sort((a, b) => (b.date || 0) - (a.date || 0))
      : merged.list;
    const before = new Set((list || []).filter((a) => a.old).map((a) => a.id));
    const again = merged.list.filter((a) => a.old && !before.has(a.id)).length;
    const out = { moved: merged.moved, old: again, removed: 0, gone: [] };
    let changed = all !== list;
    const next = [];
    for (const app of all) {
      const a = T.settleDates(app, now); // the links of tests done and calls long over
      if (a !== app) changed = true;
      // (The copy of a merged entry has the emails and notes of the one it went into.)
      if (a.old && !a.old.into && T.real(a)) {
        const back = { ...a };
        delete back.old;
        next.push(back);
        changed = true;
        continue;
      }
      const gone = goneFrom(a, { since, days, asked });
      if (gone != null && now >= gone) {
        out.removed++;
        out.gone.push(a);
        continue;
      }
      const old = oldFrom(a, { since, days });
      if (old != null && now >= old) {
        next.push({ ...a, old: { at: now } });
        out.old++;
      } else next.push(a);
    }
    changed = changed || !!(out.old || out.removed);
    return { ...out, list: changed ? next : list };
  }

  // What stays of an application the log lets go: enough to know the job by when it is opened again, and to say when that
  // was. Not its notes, its emails' words or its dates.
  const LINE = ['id', 'url', 'jobUrl', 'company', 'role', 'location', 'ats', 'jobId', 'atsCompany', 'host', 'profileId', 'date', 'updatedAt', 'pressed', 'filled']; // prettier-ignore

  /** That line, or null for what was hardly an application (a box or two) and for the copy of a merged entry. */
  function tombstone(a) {
    if (!a || (a.old && a.old.into) || JTF.tracker.weak(a)) return null;
    const line = Object.fromEntries(LINE.filter((k) => a[k]).map((k) => [k, a[k]]));
    if (a.title && !(a.company && a.role)) line.title = a.title;
    // One that was sent (only a log over its limit lets it go) says when, and how it ended.
    const events = (a.events || []).filter((e) => !e.ignored).map(({ kind, at }) => ({ kind, at }));
    if (events.length) line.events = events;
    if (a.manual) line.manual = a.manual;
    return { ...line, gone: true };
  }

  /**
   * The newest `limit` of a log too long to keep whole: old attempts go first, then attempts, then applications that
   * ended, each the oldest first; one still going is the last to go.
   */
  function trim(list, limit) {
    if (list.length <= limit) return list;
    const T = JTF.tracker;
    const worth = (a) => (a.old ? 0 : !T.real(a) ? 1 : T.OUTCOMES.includes(T.settle({ ...a }).stage) ? 2 : 3);
    const drop = new Set(
      list
        .map((a) => ({ a, worth: worth(a), at: Math.max(T.lastNews(a), a.updatedAt || 0) }))
        .sort((x, y) => x.worth - y.worth || x.at - y.at)
        .slice(0, list.length - limit)
        .map((x) => x.a),
    );
    return list.filter((a) => !drop.has(a));
  }

  /** Has a saved role closed: its deadline has passed, or it was saved half a year ago and never had one? */
  function closed(role, now) {
    const state = JTF.jobs.status(role, now);
    return (
      state === 'Closed' ||
      (!role.closes && state !== 'Upcoming' && !!role.savedAt && now - role.savedAt >= STALE_DAYS * DAY)
    );
  }

  const keepsRole = (role, applied) => !!(role.star || String(role.note || '').trim() || (applied && applied(role)));
  /** When a closed role leaves the shortlist, or null (still open, starred, noted or applied to). */
  const roleGone = (role, applied) =>
    role.closedAt && !keepsRole(role, applied) ? role.closedAt + CLOSED_DAYS * DAY : null;

  /** The shortlist as it should be now; `applied(role)`: is it an application that was sent? */
  function shortlist(items, { now = Date.now(), applied } = {}) {
    let changed = false;
    const next = [];
    for (const item of items || []) {
      const role = { ...item };
      if (!role.savedAt) role.savedAt = now;
      const shut = closed(role, now);
      if (shut && !role.closedAt) role.closedAt = now;
      else if (!shut && role.closedAt) delete role.closedAt; // its deadline was put back
      const gone = roleGone(role, applied);
      if (gone != null && now >= gone) {
        changed = true;
        continue;
      }
      if (role.savedAt !== item.savedAt || role.closedAt !== item.closedAt) changed = true;
      next.push(role);
    }
    return changed ? next : items || [];
  }

  /** A list over its limit, newest first: { list, over } with what no longer fits marked with when it was put away. */
  function shelve(list, limit, now = Date.now()) {
    if (list.length <= limit) return { list, over: [] };
    return { list: list.slice(0, limit), over: list.slice(limit).map((x) => ({ ...x, old: { at: now } })) };
  }

  /** When something on a shelf is removed for good. */
  const shelfGone = (item, since = 0) => Math.max((item.old && item.old.at) || 0, since) + SHELF_DAYS * DAY;

  function shelf(items, { now = Date.now(), since = 0, limit = Infinity } = {}) {
    const next = (items || []).filter((x) => now < shelfGone(x, since)).slice(0, limit);
    return next.length === (items || []).length ? items || [] : next;
  }

  /** The emails to sort: put on the application kept when theirs was merged into it, and dropped after two months. */
  function unsorted(list, { now = Date.now(), moved = {} } = {}) {
    const next = (list || []).filter((u) => now - (u.at || 0) < UNSORTED_DAYS * DAY);
    const has = next.some((u) => (u.apps || []).some((id) => moved[id]));
    if (!has && next.length === (list || []).length) return list || [];
    return next.map((u) => (u.apps ? { ...u, apps: [...new Set(u.apps.map((id) => moved[id] || id))] } : u));
  }

  /**
   * What was fetched and can be fetched again, without what is stale: { jobsCache, discoverCache }, each the very object
   * it was given when nothing is. The review queue's drafts and the addresses typed by hand are the person's: never
   * touched.
   */
  function caches({ jobsCache, discoverCache }, now = Date.now()) {
    const out = { jobsCache, discoverCache };
    if (jobsCache && JTF.jobs) {
      const fresh = JTF.jobs.combineCache(jobsCache, {}, now);
      if (Object.keys(fresh).length !== Object.keys(jobsCache).length) out.jobsCache = fresh;
    }
    if (discoverCache && typeof discoverCache === 'object') {
      const next = { ...discoverCache };
      let changed = false;
      const ageOf = (x) => now - (Number(x && x.at) || 0);
      for (const k of ['trackr', 'hn', 'listed'])
        if (next[k] && Number(next[k].at) && ageOf(next[k]) >= LIST_DAYS * DAY) {
          next[k] = null;
          changed = true;
        }
      for (const k of ['careers', 'contacts', 'research', 'hooks']) {
        const all = Object.entries(next[k] || {});
        const kept = all.filter(([, x]) => ageOf(x) < FIRM_DAYS * DAY);
        if (kept.length === all.length) continue;
        next[k] = Object.fromEntries(kept);
        changed = true;
      }
      if (changed) out.discoverCache = next;
    }
    return out;
  }

  /** Fetched lists dropped to make room when the disk is full: everything a page fetches again when it is asked. */
  function rebuildable(discoverCache) {
    if (!discoverCache || typeof discoverCache !== 'object') return null;
    return { queue: discoverCache.queue, typed: discoverCache.typed };
  }

  const housekeeping = {
    TIDY_DAYS,
    DEFAULT_TIDY,
    OLD_DAYS,
    CLOSED_DAYS,
    STALE_DAYS,
    SHELF_DAYS,
    tidyDays,
    oldFrom,
    goneFrom,
    earlier,
    applications,
    tombstone,
    trim,
    closed,
    roleGone,
    shortlist,
    shelve,
    shelfGone,
    shelf,
    unsorted,
    caches,
    rebuildable,
  };
  JTF.housekeeping = housekeeping;
  if (typeof module === 'object' && module.exports) module.exports = housekeeping;
})(typeof globalThis !== 'undefined' ? globalThis : this);
