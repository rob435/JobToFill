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

  /**
   * Every address an entry's application is known by: where it was made, and where it carried on (`also`: the employer's
   * portal, on a host of its own).
   */
  const addressesOf = (entry) => [entry.url, ...(Array.isArray(entry.also) ? entry.also : [])].filter(Boolean);

  function movedOn(entry, trail, at) {
    const original = jobIdentity(entry.url);
    const ids = idsFor(entry);
    if (original.id) ids.add(original.id);
    const known = addressesOf(entry).map(jobIdentity);
    return (Array.isArray(trail) ? trail : []).some((visit) => {
      if (!visit?.url || !(visit.at > at)) return false;
      const next = jobIdentity(visit.url);
      if (!next.host) return false;
      if (known.some((k) => k.host === next.host && k.id === next.id && k.slug === next.slug)) return false;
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
    return addressesOf(entry).some((url) => matchesAt({ ...entry, url }, where, now, letter));
  }

  function matchesAt(entry, where, now, letter) {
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
    // (Or a tab it opened: "Apply" in a new tab.)
    if (tabId == null || ![tabId, ...(where.openers || [])].includes(entry.tabId) || !(now - at < TAB_TTL))
      return false;
    return !movedOn(entry, trail, at);
  }

  const hostOf = (url) => {
    try {
      return new URL(url).hostname;
    } catch {
      return '';
    }
  };

  /** Was another job's page opened in this tab since? (Not this job's own, by its address, its number or its title.) */
  function openedAnother(entry, trail, since, url) {
    const J = JTF.jobpage;
    if (!J) return false;
    const job = entry.posting || entry.job || {};
    const ids = idsFor(entry);
    const own = new Set([...addressesOf(entry), job.url, url].map(pageUrl));
    return (Array.isArray(trail) ? trail : []).some((visit) => {
      if (!visit?.url || !(visit.at > since) || own.has(pageUrl(visit.url)) || !J.looksLikeJobPage(visit.url))
        return false;
      if (ids.has(jobIdentity(visit.url).id)) return false;
      return !(J.titleSimilarity(job.title, visit.title || '', { company: job.company }) >= 0.85);
    });
  }

  /**
   * Is the page a tab shows still the application `entry` (a letter, a Quick apply, the job found) was made for? 'same',
   * 'other', or 'unknown' when its address can't say: an application carries on at another host ("careers.acme.com" to
   * acme.wd3.myworkdayjobs.com), under another number, or at an address that names no job. `page`, the page's own
   * applicationContext, then decides: the job it names, or, when it names none ("Your documents"), whether it was
   * reached from the application with no other job opened in between.
   */
  function relation(entry, { url, trail, page }, since) {
    const now = jobIdentity(url);
    if (!now.host) return 'unknown';
    const moved = movedOn(entry, trail, since);
    let other = false;
    for (const from of addressesOf(entry)) {
      const then = jobIdentity(from);
      const near = then.host === now.host;
      if (near && conflict(then, now)) other = true;
      else if (near && compatible({ ...entry, url: from }, url, then, now)) {
        if (!moved || (then.id && then.id === now.id) || (then.slug && then.slug === now.slug)) return 'same';
      } else if (!near && then.board && then.board === now.board && conflict(then, now)) other = true;
    }
    if (now.id && idsFor(entry).has(now.id)) return 'same';
    if (other) return 'other';
    if (!page || !JTF.jobpage) return 'unknown';
    const job = entry.posting || entry.job || {};
    const cmp = JTF.jobpage.compare(page, { ...job, jobIds: [...idsFor(entry)] });
    const names = JTF.jobpage.namesJob(page);
    if (cmp.verdict === 'same') return 'same';
    if (
      cmp.verdict === 'different' &&
      (names || cmp.reasons.some((r) => /^(different job ID|another employer|company differs)/.test(r)))
    )
      return 'other';
    if (names)
      return cmp.reasons.includes('title matches') && !cmp.reasons.includes('company differs') ? 'same' : 'unknown';
    const from = hostOf(page.referrer);
    const known = [...addressesOf(entry), job.url, url].map(hostOf);
    return !moved && (!from || known.includes(from)) && !openedAnother(entry, trail, since, url) ? 'same' : 'unknown';
  }

  /** `entry`'s other addresses with `url` among them, when it is on a host the application wasn't known at; else null. */
  function carriedOn(entry, url) {
    const at = pageUrl(url);
    const known = addressesOf(entry);
    if (!at || known.some((k) => hostOf(k) === hostOf(at))) return null;
    return [...known.slice(1), at].slice(-6);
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

  const application = {
    canAttach,
    pageUrl,
    jobIdentity,
    otherJob,
    anchor,
    compatible,
    matches,
    relation,
    carriedOn,
    chooseLetter,
  };
  JTF.application = application;
  if (typeof module === 'object' && module.exports) module.exports = application;
})(globalThis);
