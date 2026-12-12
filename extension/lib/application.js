/*
 * A posting can keep its ID while changing pages, or keep the same URL while changing jobs.
 * Shared decisions for the worker, Studio, saved answers, letters and the application log.
 * No browser or storage access. The job reader supplies board-specific public IDs when loaded.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const TAB_TTL = 6 * 3600000;
  const LETTER_TTL = 3 * 86400000;

  // Keep SPA routes and job selectors. Ordinary anchors (including a jump to a form field) do not change pages.
  function routeOf(u) {
    const hash = u.hash.slice(1).replace(/^!(?=\/)/, '');
    return /^(?:\/|\??(?:job_?id|req_?id|job|gh_jid|vacancy_?id|position_?id|posting_?id)=)/i.test(hash) ? hash : '';
  }

  function pageUrl(url) {
    try {
      const u = new URL(url);
      if (!/^https?:$/.test(u.protocol)) return '';
      u.hash = routeOf(u);
      return u.href;
    } catch {
      return '';
    }
  }

  // Public posting identity. Prefer a board's own requisition number and tenant over shared portal
  // IDs, campaign numbers and other tracking parameters. Some single-page sites route under a hash.
  function jobIdentity(url) {
    if (!url || typeof url !== 'string') return {};
    let u;
    try {
      u = new URL(url);
      if (!/^https?:$/.test(u.protocol)) return {};
    } catch {
      return {};
    }
    const a = JTF.jobpage?.ats(u.href);
    const tenant = String(a?.client || a?.company || '').toLowerCase();
    const board = a?.name;
    let id = board && a?.jobId;
    const hash = routeOf(u);
    const path = hash.startsWith('/') ? hash.split('?')[0] : u.pathname;
    if (!id) {
      const queryKey =
        /^(?:job|[lns]?job_?id|currentjobid|jobreqid|gh_jid|ashby_jid|req|req_?id|requisition_?id|posting_?id|jobpostingid|career_job_req_id|vacancy_?id|position_?id|opportunity_?id|folderid|jid|jk)$/i;
      const routeQuery = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : hash;
      for (const params of [new URLSearchParams(routeQuery), u.searchParams]) {
        params.forEach((v, k) => {
          if (
            !id &&
            (queryKey.test(k) || (k === 'id' && /\b(?:apply|application|jobs?|vacancies|postings?)\b/i.test(path))) &&
            /^[\w.-]{1,96}$/.test(v)
          )
            id = v;
        });
      }
    }
    if (!id) {
      const named =
        /\/(?:jobs?|postings?|vacancies|positions?|roles?|requisitions?|openings?|opportunities)\/([\w.-]*\d[\w.-]*)(?:\/|$)/i.exec(
          path,
        )?.[1];
      // Workday may put a location before the title. Keep the final public ID, never a shared path prefix.
      const req = path.match(/(?:^|[^a-z0-9])((?:JR|REQ|R)[-_]?\d{3,}(?:-\d+)?)(?=$|[^a-z0-9])/i)?.[1];
      id =
        req ||
        JTF.jobpage?.urlJobIds(u.origin + path).at(-1) ||
        (named && !/^step[-_]?\d+$/i.test(named) && named) ||
        path.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|(?:\b(?:JR|R|REQ)[-_]?)?\d{5,}/gi)?.at(-1);
    }
    // Small employers often publish /jobs/product-designer with no numeric ID.
    // Only compare the job segment. A later /apply/step-2 is still the same role.
    const name = path.match(
      /\/(?:jobs?|postings?|vacancies|positions?|roles?|requisitions?|openings?|opportunities)\/([\w.-]+)(?:\/|$)/i,
    )?.[1];
    const slug =
      name &&
      !/^(?:apply|applications?|review|questions?|form|details?|list|search|view|index|login|step[-_]?\d+|results|apply-now|new|all|open|openings|search-results)(?:\.html?)?$/i.test(
        name,
      )
        ? name.toLowerCase()
        : '';
    return { id: String(id || '').toLowerCase(), tenant, board, slug, host: u.hostname, path };
  }

  /** An explicit mismatch vetoes shared paths, same-tab recency, profile names and matching role titles. */
  function otherJob(a, b) {
    if (!a || !b || a === b) return false;
    return conflict(jobIdentity(a), jobIdentity(b));
  }

  function conflict(x, y) {
    if (x.board && x.board === y.board && x.tenant && y.tenant && x.tenant !== y.tenant) return true;
    if (x.id && y.id) return x.id !== y.id;
    return !!(x.host === y.host && x.slug && y.slug && x.slug !== y.slug);
  }

  function anchor(previous, next) {
    const a = jobIdentity(previous);
    const b = jobIdentity(next);
    if (a.host !== b.host || conflict(a, b)) return next;
    return a.id || (a.slug && !b.id) ? previous : next;
  }

  const idsFor = (entry) =>
    new Set(
      [...(Array.isArray(entry.jobIds) ? entry.jobIds : []), jobIdentity(entry.posting?.url || entry.job?.url).id]
        .filter(Boolean)
        .map((v) => String(v).toLowerCase()),
    );

  // Used for the user's first attachment as well as for later steps. A generic tab cannot
  // claim a newly named job on recency alone. Known posting aliases may link the two.
  function compatible(entry, url, a = jobIdentity(entry.url), b = jobIdentity(url)) {
    if (!b.host || a.host !== b.host || conflict(a, b)) return false;
    if (b.id && !a.id) return idsFor(entry).has(b.id) || (!!a.slug && a.slug === b.slug);
    if (b.slug && !a.slug && !b.id) {
      const source = jobIdentity(entry.posting?.url || entry.job?.url);
      return source.host === b.host && source.slug === b.slug;
    }
    return true;
  }

  function movedOn(entry, trail, at) {
    const original = jobIdentity(entry.url);
    const ids = idsFor(entry);
    if (original.id) ids.add(original.id);
    return (Array.isArray(trail) ? trail : []).some((visit) => {
      if (!visit?.url || !(visit.at > at)) return false;
      const next = jobIdentity(visit.url);
      if (!next.host) return false;
      if (conflict(original, next)) return true;
      if (next.id && ids.has(next.id)) return false;
      if (next.host !== original.host || (!next.id && !next.slug)) return false;
      if (next.slug && next.slug === original.slug) return false;
      return !compatible(entry, visit.url, original, next);
    });
  }

  // Evidence in the address beats tab recency. Generic forms need the original tab and
  // no intervening visit to another posting. Never share an anonymous application across tabs.
  function matches(entry, where, now = Date.now(), letter = false) {
    if (!entry || !where || (where.profileId && entry.profileId !== where.profileId)) return false;
    const { url, tabId, trail } = where;
    const at = letter ? entry.attachedAt : entry.at;
    if (letter && (!at || now - at > LETTER_TTL)) return false;
    const before = jobIdentity(entry.url);
    const current = jobIdentity(url);
    if (!compatible(entry, url, before, current)) return false;
    if (before.id && before.id === current.id) return true;
    if (current.id && idsFor(entry).has(current.id)) return true;
    if (before.slug && before.slug === current.slug && !before.id && !current.id) return true;
    // A bookmarked static application may have no ID. Reuse answers only on its exact
    // address with the same descriptive title. Never use this as evidence for an attachment.
    if (
      !letter &&
      !before.id &&
      !current.id &&
      !current.slug &&
      where.pageTitle &&
      where.pageTitle === entry.pageTitle &&
      pageUrl(entry.url) === pageUrl(url) &&
      /[a-z]{3}.*[ _-].*[a-z]{3}/i.test(where.pageTitle) &&
      !/(?:^|\/)(?:apply|applications?|review|form|index|questions?|step[-_]?\d+)?(?:\.html?)?\/?$/i.test(
        current.path,
      ) &&
      !movedOn(entry, trail, at)
    )
      return true;
    if (tabId == null || entry.tabId !== tabId || !(now - at < TAB_TTL)) return false;
    return !movedOn(entry, trail, at);
  }

  function chooseLetter(letters, where, now = Date.now()) {
    let best = null;
    for (const letter of letters) {
      if (best && !(letter?.attachedAt > best.attachedAt)) continue;
      if (matches(letter, where, now, true)) best = letter;
    }
    return best;
  }

  function canAttach(entry, url, trail) {
    if (!compatible(entry, url)) return false;
    const dest = jobIdentity(url);
    return !!(dest.id || dest.slug) || !movedOn(entry, trail, entry.createdAt);
  }

  const application = { canAttach, pageUrl, jobIdentity, otherJob, anchor, compatible, matches, chooseLetter };
  JTF.application = application;
  if (typeof module === 'object' && module.exports) module.exports = application;
})(globalThis);
