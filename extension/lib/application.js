/*
 * A posting can keep its ID while changing pages, or keep the same URL while changing jobs.
 * Shared decisions for the worker, Studio, saved answers, letters and the application log.
 * No browser or storage access. The job reader supplies board-specific public IDs when loaded.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const TAB_TTL = 6 * 3600000;
  // How long a letter is taken for the application at an address or by a name; by the job's own number it is for good.
  const LETTER_TTL = 3 * 86400000;
  // The pages after an application's last step, and a word put right on it, are still the same go at it.
  const SITTING = 3600000;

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

  // One address for everybody's forms: only the form's own number tells one employer's Google Form from another's.
  const FORM_BUILDERS = [
    [/^docs\.google\.com$/, (u) => /^\/forms\/(?:u\/\d+\/)?d\/(?:e\/)?([\w-]+)/.exec(u.pathname)?.[1]],
    [
      /^forms\.(?:office|microsoft|cloud\.microsoft)(?:\.com)?$/,
      (u) => u.searchParams.get('id') || (/^\/[re]\/(\w+)/.exec(u.pathname) || [])[1],
    ],
    [/(?:^|\.)typeform\.com$/, (u) => /^\/to\/(\w+)/.exec(u.pathname)?.[1]],
    [/^airtable\.com$/, (u) => /\b((?:shr|pag)\w+)/.exec(u.pathname)?.[1]],
    [/^tally\.so$/, (u) => /^\/[re]\/(\w+)/.exec(u.pathname)?.[1]],
  ];

  // What a job's address has where another's has its name: "/jobs/job/Graduate-Civil-Engineer-Nuclear/611".
  const KINDS = 'jobs?|postings?|vacanc(?:y|ies)|positions?|roles?|requisitions?|openings?|opportunit(?:y|ies)';
  const NAMED = new RegExp(
    `\\/(?:${KINDS})\\/(?:(?:${KINDS}|details?|job-?details?|descriptions?)\\/)*([\\w.-]+)(?:\\/(\\d{2,4})(?=\\/|$))?(?:\\/|$)`,
    'i',
  );
  const NO_NAME = new RegExp(
    `^(?:${KINDS}|job-?details?|descriptions?|apply|applications?|review|questions?|form|details?|list|search|view|index|login|step[-_]?\\d+|results|apply-now|new|all|open|search-results|\\d+)(?:\\.html?)?$`,
    'i',
  );

  // Public posting identity. Prefer a board's own requisition number and tenant over shared portal
  // IDs, campaign numbers and other tracking parameters. Some single-page sites route under a hash.
  // `ids`: every number the path of an employer's own site has; `form`: a form builder's, which may ask for several jobs.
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
    const form = !id && FORM_BUILDERS.find(([host]) => host.test(u.hostname))?.[1](u);
    if (form) id = form;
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
    // Small employers often publish /jobs/product-designer with no numeric ID.
    // Only compare the job segment. A later /apply/step-2 is still the same role.
    const [, name, short] = NAMED.exec(path) || [];
    const slug = name && !NO_NAME.test(name) ? name.toLowerCase() : '';
    const ids = board || id ? [] : JTF.jobpage?.urlJobIds(u.origin + path) || [];
    if (!id) {
      const named =
        /\/(?:jobs?|postings?|vacancies|positions?|roles?|requisitions?|openings?|opportunities)\/([\w.-]*\d[\w.-]*)(?:\/|$)/i.exec(
          path,
        )?.[1];
      // Workday may put a location before the title. Keep the final public ID, never a shared path prefix.
      const req = path.match(/(?:^|[^a-z0-9])((?:JR|REQ|R)[-_]?\d{3,}(?:-\d+)?)(?=$|[^a-z0-9])/i)?.[1];
      id =
        req ||
        ids.at(-1) ||
        (named && !/^step[-_]?\d+$/i.test(named) && named) ||
        path.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|(?:\b(?:JR|R|REQ)[-_]?)?\d{5,}/gi)?.at(-1) ||
        // (Two postings of one name: ".../jobs/job/Graduate-Civil-Engineer/583" and "…/611".)
        (slug && short);
    }
    const out = { id: String(id || '').toLowerCase(), tenant, board, slug, host: u.hostname, path };
    if (ids.length > 1) out.ids = ids.map((v) => String(v).toLowerCase());
    if (form) out.form = true;
    return out;
  }

  // Where a sign-in page goes on to, in its address: Workday's /login?redirect=/en-GB/Careers/job/…_R205154/apply.
  const GOES_TO =
    /^(?:redirect(?:ion)?(?:_?(?:ur[il]|to))?|return(?:_?(?:ur[il]|to))?|next|continue|dest(?:ination)?|target|back_?url|goto|r)$/i;

  /** An address said in another's query, read from there: '' when it is none. */
  function saidIn(u, value) {
    try {
      const to = /^(?:%2f|https?%3a)/i.test(value) ? decodeURIComponent(value) : value;
      return /^(?:\/(?!\/)|https?:\/\/)/i.test(to) ? pageUrl(new URL(to, u).href) : '';
    } catch {
      return '';
    }
  }

  /**
   * The job's address behind a sign-in page's, when that names no job and goes on to one on the same site; else the
   * address itself.
   */
  function behind(url) {
    if (!pageUrl(url) || jobIdentity(url).id) return url;
    const u = new URL(url);
    let job = '';
    for (const params of [u.searchParams, new URLSearchParams(u.hash.split('?')[1] || '')])
      params.forEach((value, key) => {
        const to = !job && GOES_TO.test(key) ? saidIn(u, value) : '';
        if (to && hostOf(to) === u.hostname && jobIdentity(to).id) job = to;
      });
    return job || url;
  }

  /** An explicit mismatch vetoes shared paths, same-tab recency, profile names and matching role titles. */
  function otherJob(a, b) {
    if (!a || !b || a === b) return false;
    return conflict(jobIdentity(a), jobIdentity(b));
  }

  function conflict(x, y) {
    if (x.board && x.board === y.board && x.tenant && y.tenant && x.tenant !== y.tenant) return true;
    // (Every job of Mace's ends in one number, "/477124/22130/2027-data-analytics-graduate-london": each has one of its own.)
    const more = (p, q) => (p.ids || []).some((n) => !(q.ids || []).includes(n));
    if (x.id && y.id) return x.id !== y.id || (more(x, y) && more(y, x));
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

  /**
   * Is it the same job by the number it has there, at the same employer's? That holds for weeks, where an address
   * ("…/apply") or a title doesn't: a form left half done, and gone back to on the day it closes. A form's own number
   * (Google Forms) is no job's, and a short one at an address every employer shares, with nothing to say whose, is
   * anyone's (career5.successfactors.eu/career?career_job_req_id=1234).
   */
  function sameNumber(entry, url, a = jobIdentity(entry.url), b = jobIdentity(url)) {
    if (!b.id || a.tenant !== b.tenant || !compatible(entry, url, a, b)) return false;
    if (a.id !== b.id && !idsFor(entry).has(b.id)) return false;
    if (FORM_BUILDERS.some(([host]) => host.test(b.host))) return false;
    return !b.board || !!b.tenant || b.id.length > 6;
  }

  // Used for the user's first attachment as well as for later steps. A generic tab cannot
  // claim a newly named job on recency alone. Known posting aliases may link the two.
  function compatible(entry, url, a = jobIdentity(entry.url), b = jobIdentity(url)) {
    if (!b.host || a.host !== b.host || conflict(a, b)) return false;
    if (b.id && !a.id) {
      const source = jobIdentity(entry.posting?.url || entry.job?.url);
      if (source.id === b.id && conflict(source, b)) return false;
      return idsFor(entry).has(b.id) || (!!a.slug && a.slug === b.slug);
    }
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
    const before = jobIdentity(entry.url);
    const current = jobIdentity(url);
    if (letter && !at) return false;
    if (letter && now - at > LETTER_TTL) return sameNumber(entry, url, before, current);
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
    // (One address for every job, apply.careers.hsbc.com/: another posting opened since is all that tells them apart.)
    return !movedOn(entry, trail, at) && !((entry.posting || entry.job) && openedAnother(entry, trail, at, url));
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

  // What a firm's name has beside the name itself.
  const FIRM_FILLER =
    /^(?:the|and|of|inc|llc|llp|lp|ltd|limited|plc|corp|corporation|co|company|group|holdings?|gmbh|ag|sa|international|global|uk|us|usa|europe|emea|careers?|jobs?)$/;
  const firmWords = (name) => JTF.util.tokens(name || '').filter((w) => !FIRM_FILLER.test(w));

  /**
   * Are two names one employer's? null when that can't be told: a word in common is not enough ("Jane Street", "State
   * Street"; "J.P. Morgan", "Morgan Stanley"), nor always the first of several ("Royal London", "Royal Mail").
   */
  function sameFirm(a, b) {
    const said = JTF.jobpage.companyMatch(a, b);
    if (said !== true) return said;
    const [x, y] = [firmWords(a), firmWords(b)];
    const has = (p, q) => p.join('').includes(q.join('')) || q.every((w) => p.includes(w));
    if (!x.some((w) => y.includes(w)) || has(x, y) || has(y, x)) return true;
    return x[0] === y[0] ? null : false;
  }

  /** Does a host carry the employer's name ("acme.apply-portal.com", "careers.acme.com" for Acme Capital)? */
  function hostNames(host, company) {
    const name = firmWords(company).join('');
    const labels = host.split('.').slice(0, -1);
    return labels
      .map((label) => label.replace(/-/g, ''))
      .some((l) => Math.min(l.length, name.length) >= 4 && (name.startsWith(l) || l.startsWith(name)));
  }

  // A sign-in page between an application and its next step ("login.microsoftonline.com") is no page of its own.
  const SIGN_IN =
    /^(?:login|log-?on|sign-?in|sso|auth|oauth|passport|accounts?|id|idp|identity)\.|(?:^|\.)(?:okta(?:preview)?|onelogin|auth0|b2clogin|pingidentity|pingone)\.(?:com|eu)$/i;

  // A programme named without the word for a job ("Spring Insight Week 2027").
  const PROGRAMME =
    /\b(?:spring|summer|winter|insight|off-?cycle|industrial|graduate|apprentice\w*)\b.*\b(?:weeks?|programmes?|programs?|schemes?|insight|placements?|experience)\b/i;

  const signInHost = (host) => SIGN_IN.test(host || '');

  /**
   * How the tab came to the site it shows: { ours, followed }. `ours`: straight from the application's own page (sign-ins
   * aside), as its trail has it (lib/tab-jobs.js); that says nothing of an address typed there. `followed`: by a link, as
   * the page's referrer says (that page, or a sign-in after it), or because the link opened this tab. `doubt`: another
   * job was opened since.
   */
  function arrival(entry, { trail, page }, host, doubt) {
    const job = entry.posting || entry.job || {};
    const known = [...addressesOf(entry), job.url].filter(Boolean);
    const from = hostOf(page.referrer);
    const before = (Array.isArray(trail) ? trail : []).find((v) => {
      const at = hostOf(v?.url);
      return at && at !== host && !signInHost(at);
    });
    const near = (h) => known.some((k) => hostOf(k) === h) || hostNames(h, job.company);
    let own = false;
    if (before) {
      const its = jobIdentity(before.url);
      own =
        known.some((k) => pageUrl(k) === pageUrl(before.url)) ||
        (!!its.id && idsFor(entry).has(its.id)) ||
        // A page of the application's site whose address names no job.
        (!doubt && near(its.host) && !its.id && !its.slug);
    }
    const ours = own && before.next === host;
    if (!from || from === host) return { ours, followed: ours && !!before.opened };
    if (signInHost(from) && ours) return { ours, followed: true };
    const seen = !!before && hostOf(before.url) === from;
    return { ours, followed: near(from) && (own || (!seen && !doubt)) };
  }

  /**
   * Is the page a tab shows still the application `entry` (a letter, a Quick apply) was made for? 'same', 'other', or
   * 'unknown' when nothing shows it: an application carries on at another host ("careers.acme.com" to
   * acme.wd3.myworkdayjobs.com), under another number, or at an address that names no job. The address is asked first;
   * then `page`, the page's own applicationContext (left out: not read yet; null: it couldn't be): the employer and the
   * job it names; then how the tab came to it. One that names neither and wasn't reached from the application is never
   * taken for it: a letter to one employer must not go into another's form.
   */
  function relation(entry, where, since) {
    const { url, trail, page } = where;
    const J = JTF.jobpage;
    const now = jobIdentity(url);
    if (!now.host) return 'unknown';
    const job = entry.posting || entry.job || {};
    const ids = idsFor(entry);
    const doubt = movedOn(entry, trail, since) || openedAnother(entry, trail, since, url);
    let other = false;
    let here = false; // the application was at this very site
    let step = null; // …at an address that names no job, or this one doesn't
    for (const from of addressesOf(entry)) {
      const then = jobIdentity(from);
      if (then.host === now.host) {
        here = true;
        if (conflict(then, now)) other = true;
        else if (compatible({ ...entry, url: from }, url, then, now)) {
          if (now.id || (then.slug && then.slug === now.slug)) return 'same';
          step = step || from;
        }
      } else if (then.board && then.board === now.board && conflict(then, now)) other = true;
    }
    // (A short number is any employer's: 12345 at Globex isn't Acme's 12345.)
    const numbered = !!now.id && ids.has(now.id);
    if (numbered && (here || now.id.length > 6 || hostNames(now.host, job.company))) return 'same';
    if (other) return 'other';
    const known = step && !doubt;
    if (known && addressesOf(entry).some((from) => pageUrl(from) === pageUrl(url))) return 'same';
    if (!page || !J) return known && page === null ? 'same' : 'unknown';

    const cmp = J.compare(page, { ...job, jobIds: [...ids] });
    const says = (re) => cmp.reasons.some((r) => re.test(r));
    const names = J.namesJob(page);
    const firm = sameFirm(page.company, job.company);
    // The next step of the form, unless it is another job's own page there ("acme.com/careers/trader"), or another
    // employer's form on the portal both use, reached from somewhere else.
    if (known) {
      const seen = trail?.find((v) => hostOf(v?.url) === now.host && pageUrl(v.url) !== pageUrl(url));
      if (!names || !says(/^title differs/)) return firm === false && seen?.next ? 'unknown' : 'same';
      if (/json-ld|microdata|page-data/.test(page.posting?.source) || (firm === false && step === entry.url))
        return 'other';
      return firm === false || page.posting ? 'unknown' : 'same';
    }
    const theirs = firm === true || hostNames(now.host, job.company);
    const { ours, followed } = arrival(entry, where, now.host, doubt);
    const likely = followed || (theirs && ours);
    if (says(/^(different job ID|another employer)/)) return 'other';
    if (firm === false && !theirs) return followed ? 'unknown' : 'other';
    if (names && cmp.verdict === 'different') return likely ? 'unknown' : 'other';
    if (numbered || says(/^same job ID/)) return 'same';
    if (names || cmp.verdict === 'same' || PROGRAMME.test(page.title || ''))
      return (theirs || followed) && (!job.title || says(/^title matches/)) ? 'same' : 'unknown';
    return likely ? 'same' : 'unknown';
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

  /**
   * Was the application a letter was written for sent since (`apps`: the log)? Another go at the job is another
   * application, with a letter of its own. Told by the entry that names the letter, else by the job's number.
   */
  function spent(letter, apps, now = Date.now()) {
    const written = Math.max(letter.createdAt || 0, letter.attachedAt || 0);
    const sent = (a) => (JTF.tracker ? JTF.tracker.sentAt(a) : (a.copy && a.copy.sentAt) || 0);
    const at = [...addressesOf(letter), letter.posting?.url].filter(Boolean);
    const its = (a) =>
      a.letterId === letter.id ||
      [a.url, a.jobUrl].some((url) => url && at.some((from) => sameNumber({ jobIds: letter.jobIds, url: from }, url)));
    const mine = (apps || []).filter((a) => a && its(a));
    if (mine.some((a) => a.letterId === letter.id && !a.old && !sent(a))) return false;
    return mine.some((a) => sent(a) > written && now - sent(a) >= SITTING);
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
    behind,
    otherJob,
    anchor,
    compatible,
    matches,
    relation,
    carriedOn,
    chooseLetter,
    spent,
    signInHost,
    sameFirm,
    hostNames,
  };
  JTF.application = application;
  if (typeof module === 'object' && module.exports) module.exports = application;
})(globalThis);
