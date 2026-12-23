/*
 * JobToFill — Find jobs. Read only public lists. Build a small record per posting before bringing sources together.
 * Only fixed list addresses reach fetch. Ranking and matching against the application log stay in the browser.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const D = JTF.discover;
  const DAY = 86400000;
  const norm = (s) => JTF.util.normalize(String(s || '').toLowerCase());
  const unique = (values) => Array.from(new Set(values.filter(Boolean)));
  const clean = (s, max = 200) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const list = (arr) => (Array.isArray(arr) ? unique(arr.map((s) => clean(s, 90))) : []);
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  /** The day it is where the person is ("2026-12-03"), which a deadline's own day is held against. */
  const localDay = (ms) => {
    const d = new Date(ms);
    return day(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  };
  const dated = (s) => {
    const text = clean(s, 10);
    const ms = Date.parse(text);
    return /^20\d\d-\d\d-\d\d$/.test(text) && Number.isFinite(ms) && day(ms) === text ? text : '';
  };

  /** Preserve job query parameters and hash routes. Two employers can use the same requisition number. */
  function identity(url) {
    if (typeof url !== 'string') return '';
    let u;
    try {
      u = new URL(url);
    } catch {
      return '';
    }
    if (
      u.protocol !== 'https:' ||
      u.username ||
      u.password ||
      !u.hostname.includes('.') ||
      /(?:^|[./])(?:localhost|local|internal)$|^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) ||
      /(?:^|\/)(?:logout|withdraw|unsubscribe|signout|reset-password|delete)(?:\/|$)/i.test(u.pathname)
    )
      return '';
    const a = JTF.jobpage.ats(u.href);
    // These portals change the path, query or language on the way to the form. A job number is
    // meaningful only on that tenant. PageUp also switches host when applications begin.
    if (a.jobId) {
      if (a.name === 'pageup' && a.client) return JSON.stringify([a.name, a.client, a.jobId]);
      if (/^(oracle|icims|taleo|tal\.net|avature|eightfold)$/.test(a.name))
        return JSON.stringify([a.name, u.host, a.jobId]);
      if (a.name === 'successfactors' && a.company && /\.(?:successfactors|sapsf)\.(?:com|eu|cn)$/.test(u.hostname))
        return JSON.stringify([a.name, a.company.toLowerCase(), a.jobId]);
    }
    if (
      a.company &&
      a.jobId &&
      /^(greenhouse|workday|lever|ashby|sesame|smartrecruiters|workable|recruitee|bamboohr)$/.test(a.name)
    )
      return JSON.stringify([a.name, a.company.toLowerCase(), a.jobId]);
    for (const k of [...u.searchParams.keys()])
      if (/^(utm_.*|gh_src|referrer|lever-source|source|src|trackingid|_gl)$/i.test(k)) u.searchParams.delete(k);
    u.searchParams.sort();
    if (/^#(apply|application|job-description)$/i.test(u.hash)) u.hash = '';
    return u.origin + u.pathname.replace(/\/+$/, '') + u.search + u.hash;
  }

  const INTERESTS = [
    ['AI', /\b(ai|ml|artificial intelligence|machine learning|deep learning|computer vision|llms?|nlp)\b/i],
    [
      'Finance',
      /\b(financ\w*|fintech|fin tech|markets|bank(?:ing|s)?|hedge funds?|investments?|trading|quant(?:s|itative)?|capital)\b/i,
    ],
    ['Defence', /\b(defen[sc]e|military|aerospace|avionics|space systems|naval)\b/i],
    [
      'Tech',
      /\b(software|tech(nology)?|developers?|programmers?|engineer(?:ing)?|swe|data|cyber\w*|cloud|robotics|platform|hardware|systems?)\b/i,
    ],
  ];
  const KINDS = {
    'summer-internships': 'Internship',
    'off-cycle-internships': 'Off-cycle',
    'industrial-placements': 'Placement',
    'training-contracts': 'Training contract',
    'graduate-programmes': 'Graduate',
    'full-time-programmes': 'Full-time',
    'spring-weeks': 'Spring week',
    'insight-programs': 'Insight',
    'first-year-schemes': 'First year',
    'vacation-schemes': 'Vacation scheme',
    'non-law-internships': 'Internship',
    apprenticeships: 'Apprenticeship',
    'pre-university': 'Pre-university',
    events: 'Event',
  };

  /** The same careers index can advertise many roles. Only collapse a generic link if the names agree, too. */
  function posting(source, raw) {
    const url = clean(raw.url, 4096);
    const company = clean(raw.company, 120),
      title = clean(raw.title);
    const id = identity(url);
    if (!company || !title || !id || url.length === 4096 || /^(?:tbc|n\/a|coming soon|none)$/i.test(title)) return null;
    const generic = !JTF.jobpage.urlJobIds(url).length && !id.startsWith('[');
    const key = generic ? JSON.stringify([id, norm(company), norm(title)]) : id;
    const tags = list(raw.tags);
    // Broad buckets such as Simplify’s “AI/ML/Data” cannot by themselves establish that a role is AI work.
    const about = [title, company, ...tags.filter((t) => t !== 'AI/ML/Data')]
      .join(' ')
      .replace(/environmental defen[cs]e fund/gi, '');
    const interests = INTERESTS.filter(([, re]) => re.test(about)).map(([name]) => name);
    return {
      key,
      company,
      title,
      url,
      sources: [source],
      locations: list(raw.locations),
      tags,
      interests,
      kind: clean(raw.kind, 40) || 'Other',
      opens: dated(raw.opens),
      closes: dated(raw.closes),
      posted: dated(raw.posted),
      rolling: raw.rolling === true,
      materials: list(raw.materials),
      says: clean(typeof raw.says === 'string' ? raw.says.replace(/<[^>]*>/g, ' ') : ''),
      check: !!raw.check,
      board:
        generic &&
        /\/(?:search|(?:job|vacancy)-search(?:-results)?(?:\.aspx)?|search-(?:roles|results)|jobs|careers|vacancies|openings)\/?$/i.test(
          new URL(url).pathname,
        ),
    };
  }

  // What the person put on a saved role, what housekeeping noted of it and when its own board said it had closed
  // (goneAt, check()): apart from the listing itself, which each reading of the lists replaces.
  const MARKS = {
    savedAt: (v) => (Number.isFinite(v) && v > 0 ? v : 0),
    closedAt: (v) => (Number.isFinite(v) && v > 0 ? v : 0),
    goneAt: (v) => (Number.isFinite(v) && v > 0 ? v : 0),
    star: (v) => v === true,
    note: (v) => (typeof v === 'string' ? v.slice(0, 2000) : ''),
  };
  /** A saved role's marks: { savedAt, closedAt, goneAt, star, note }, those it has. */
  const marksOf = (item) =>
    Object.fromEntries(
      Object.entries(MARKS)
        .map(([k, read]) => [k, read(item && item[k])])
        .filter(([, v]) => v),
    );

  /** Shortlists survive upgrades. Reconstruct the key from the actual URL and keep only public fields and the marks.
   * One obsolete or malformed item must not disable the whole page or poison the other saved roles. */
  function restore(items) {
    const out = [];
    for (const item of Array.isArray(items) ? items : []) {
      const sources = list(item?.sources);
      if (!sources.length) continue;
      const role = posting(sources[0], item);
      if (!role) continue;
      role.sources = sources;
      if (item.conflict === true) role.conflict = true;
      if ((item.opens && !role.opens) || (item.closes && !role.closes)) role.check = true;
      out.push(Object.assign(role, marksOf(item)));
    }
    return out;
  }

  /** Trackr dates are calendar days at midnight UTC. The deadline includes the date printed in its table. */
  function trackr(listings, board) {
    const out = [];
    for (const p of listings) {
      if (!p?.company?.name || !p.url) continue;
      const type = clean(p.type) || board.type;
      const region = p.region || board.region;
      const locations = list(p.locations).map((l) => l.split('|').pop());
      const materials = [];
      if (p.cv === true) materials.push('CV');
      if (p.coverLetter === 'Yes') materials.push('Cover letter');
      if (p.coverLetter === 'Optional') materials.push('Optional letter');
      if (p.coverLetter === 'No') materials.push('No letter');
      if (p.writtenAnswers === 'Yes') materials.push('Written questions');
      const r = posting('Trackr', {
        url: p.url,
        title: p.name,
        company: p.company.name,
        kind: KINDS[type],
        locations: unique([...locations, region]),
        tags: [
          p.industry || board.industry,
          String(p.season || board.season),
          ...list(p.categories),
          ...list(p.disciplines),
          ...list(p.divisions).flatMap((d) => d.split('|').slice(1)),
        ],
        opens: p.openingDate,
        closes: p.closingDate || p.eventDate,
        rolling: p.rolling,
        materials,
        says: p.notes, // "2027 and 2028 grads only", "Must be US Citizen"
        check: !dated(p.openingDate) || ((p.closingDate || p.eventDate) && !dated(p.closingDate || p.eventDate)),
      });
      if (r) out.push(r);
    }
    return out;
  }

  /** Some internships remain flagged active long after the advertised term. A later term keeps the listing. */
  function pastTerm(terms, now) {
    return (
      terms.length > 0 &&
      terms.every((t) => {
        const m = /^(spring|summer|fall|autumn|winter) (20\d\d)$/i.exec(t);
        return (
          m && Date.UTC(+m[2], { spring: 6, summer: 9, fall: 12, autumn: 12, winter: 15 }[m[1].toLowerCase()]) <= now
        );
      })
    );
  }

  function simplify(rows, kind, now) {
    const out = [];
    for (const p of rows) {
      if (!p || p.active !== true || p.is_visible === false) continue;
      const terms = list(p.terms);
      if (kind === 'Internship' && pastTerm(terms, now)) continue;
      const ms = ['string', 'number'].includes(typeof p.date_posted) ? Number(p.date_posted) * 1000 : 0;
      const r = posting('Simplify', {
        url: p.url,
        company: p.company_name,
        title: p.title,
        locations: p.locations,
        kind,
        tags: [p.category, ...terms],
        posted: ms > 0 && ms < now + DAY ? day(ms) : '',
        check: !ms || ms > now + DAY || now - ms > 90 * DAY,
      });
      if (r) out.push(r);
    }
    return out;
  }

  // Intervyo prints "8 Jan", without a year. On open cards use the most recent opening and the next
  // plausible deadline. An implausible interval is more likely a stale card than a year-long window.
  function cardWindow(open, close, now) {
    const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
    const today = localDay(now);
    const year = Number(today.slice(0, 4));
    function read(text, opening) {
      const m = /^(\d{1,2}) ([a-z]{3})$/i.exec(text);
      if (!m) return '';
      const md = String(months.indexOf(m[2].toLowerCase()) + 1).padStart(2, '0') + '-' + m[1].padStart(2, '0');
      const shift = opening ? -Number(md > today.slice(5)) : Number(md < today.slice(5));
      const iso = dated(year + shift + '-' + md);
      return Math.abs(Date.parse(iso) - Date.parse(today)) <= 270 * DAY ? iso : '';
    }
    const opens = read(open, true),
      closes = read(close, false);
    return { opens, closes, check: !!(close && !closes && close !== 'TBC') };
  }

  /** Keep each outbound link within its own card. A missing employer link, or a change in markup, is not a vacancy. */
  function cards(source, doc, now = Date.now()) {
    const text = (node, selector) => clean(node.querySelector(selector)?.textContent);
    const out = [];
    for (const a of doc.querySelectorAll('a[href^="https://"]')) {
      const label = clean(a.textContent);
      let row;
      if (source === 'internradar' && /^Posting\s*:/i.test(label)) {
        const card = a.closest('li[data-c]');
        if (!card) continue;
        const status = text(card, 'p span');
        const calendar = card.querySelector('a[data-track="calendar-google"]')?.getAttribute('href') || '';
        const date = /[?&]dates=(20\d\d)(\d\d)(\d\d)/.exec(calendar);
        row = {
          company: text(card, 'a[href^="/companies/"]'),
          title: text(card, 'a[href^="/roles/"]'),
          locations: [card.querySelector('a[href^="/countries/"]')?.closest('p')?.textContent, 'UK'],
          closes: date && /closes|open until/i.test(status) ? date.slice(1).join('-') : '',
          rolling: /rolling/i.test(status),
        };
      } else if (source === 'simplytk' && label === 'Apply') {
        const card = a.parentElement?.parentElement;
        if (!card || card.querySelectorAll('a[href^="/openings/"]').length !== 1) continue;
        const firm = card.querySelector('a[href^="/companies/"]');
        const type = text(card, 'p + p').split(' · ');
        row = {
          company: firm?.textContent || firm?.querySelector('img')?.getAttribute('alt'),
          title: text(card, 'a[href^="/openings/"]'),
          locations: [type[1], 'UK'],
          tags: [type[0]],
          rolling: /rolling/i.test(a.parentElement.textContent),
        };
      } else if (source === 'Intervyo' && label === 'Apply') {
        const card = a.closest('article[data-rows]');
        if (!card || card.querySelectorAll('a.tk-cardapply').length !== 1 || text(card, '.tk-c104') !== 'Open')
          continue;
        const dates = cardWindow(text(card, '.tk-cdates .tk-lbl + div'), text(card, '.tk-cdates .tk-num span'), now);
        row = {
          company: text(card, '.tk-cardname'),
          title: text(card, '.tk-sub'),
          locations: ['UK'],
          tags: ['Finance'],
          ...dates,
        };
      }
      if (!row) continue;
      const kind = D.roleKind([row.title, ...(row.tags || [])].join(' '));
      const role = posting(source, {
        ...row,
        url: a.getAttribute('href'),
        kind: kind && kind[0].toUpperCase() + kind.slice(1),
      });
      if (role) out.push(role);
    }
    return out;
  }

  /** Conflicting deadlines use the earliest, with an explicit warning. A later feed never reopens an expired job. */
  function merge(rows) {
    const map = new Map();
    for (const r of rows) {
      const old = map.get(r.key);
      if (!old) {
        map.set(r.key, { ...r });
        continue;
      }
      for (const k of ['sources', 'locations', 'tags', 'interests', 'materials']) old[k] = unique([...old[k], ...r[k]]);
      // One listing saying there is no letter gives way to one that asks for it.
      if (old.materials.some((m) => /^(?:Cover|Optional) letter$/.test(m)))
        old.materials = old.materials.filter((m) => m !== 'No letter');
      old.says = old.says || r.says;
      old.conflict = !!(old.conflict || (old.closes && r.closes && old.closes !== r.closes));
      old.closes = [old.closes, r.closes].filter(Boolean).sort()[0] || '';
      old.opens = old.opens || r.opens;
      old.posted = old.posted || r.posted;
      old.check = old.check && r.check;
      old.rolling = old.rolling || r.rolling;
      Object.assign(old, { ...marksOf(r), ...marksOf(old) });
    }
    return Array.from(map.values());
  }

  /** The keys a listing of an application's job would have, from its posting's and its form's addresses. */
  function keysOf(a) {
    return [a.jobUrl, a.url].flatMap((url) => {
      const id = identity(url);
      if (!id) return [];
      const own = id.startsWith('[') || JTF.jobpage.urlJobIds(url).length;
      return [own ? id : JSON.stringify([id, norm(a.company), norm(a.role)])];
    });
  }

  /** The deadlines the saved roles give applications in the log: { [application id]: '2027-01-15' }. */
  function deadlines(apps, roles) {
    const closes = new Map((roles || []).filter((r) => r.closes && !r.conflict).map((r) => [r.key, r.closes]));
    const of = (a) =>
      keysOf(a)
        .map((k) => closes.get(k))
        .find(Boolean);
    return Object.fromEntries((apps || []).map((a) => [a.id, of(a)]).filter(([, day]) => day));
  }

  /**
   * What the log says of one application on a listing: { sent (the page, an email or the person says it was), at (when it
   * was sent, or filled last) }, with { stage: 'rejected', ended (the day, 0 when it isn't known) } for one turned down
   * and { tried: true } for one never sent and put with the old attempts.
   */
  function markOf(a) {
    const T = JTF.tracker;
    const at = T ? T.sentAt(a) : 0;
    const mark = { sent: !!at, at: at || a.updatedAt || a.date || 0 };
    if (a.old && !at) return { ...mark, tried: true };
    const { stage, stageAt } = T ? T.settle({ ...a }) : a;
    return stage === 'rejected' ? { ...mark, stage, ended: stageAt || 0 } : mark;
  }

  // Of two entries of one job, the one that was sent says more, then the one still going, then the newest.
  const weight = (m) => (m.sent ? 2 : m.tried ? 0 : 1);

  /**
   * The roles in a profile's application log, by the key a listing has: markOf() of each, its own address or its form's.
   * With `roles` (the listings), also those the log names under another address: { sent: false, at, likely: true }.
   */
  function applications(history, profile = {}, { roles = null, now = Date.now() } = {}) {
    const out = new Map();
    const mine = (history || []).filter(
      (a) =>
        a &&
        !(a.old && a.old.into) &&
        (a.profileId && profile.id
          ? a.profileId === profile.id
          : !a.profile || !profile.name || a.profile === profile.name),
    );
    const keys = new Map(mine.map((a) => [a, keysOf(a)]));
    for (const a of mine) {
      const mark = markOf(a);
      for (const key of keys.get(a)) {
        const known = out.get(key);
        if (!known || weight(mark) > weight(known) || (weight(mark) === weight(known) && mark.at > known.at))
          out.set(key, mark);
      }
    }
    if (!roles || !JTF.tracker || !JTF.application) return out;
    const listed = new Set(roles.map((r) => r.key));
    const loose = mine.filter((a) => !keys.get(a).some((k) => listed.has(k)));
    for (const [key, at] of looksApplied(roles, loose, now))
      if (!out.has(key) || out.get(key).tried) out.set(key, { sent: false, at, likely: true });
    return out;
  }

  /**
   * The listings that look applied to although the log has them under another address (sent on the employer's Workday,
   * listed by its careers site): [[key, when it was sent]]. By tracker.earlier(): the same job number, or the same
   * employer, role and place within a season. Where an application's name fits two listings, or a listing opened only
   * after it was sent or had closed before, which one it was isn't known, and nothing is said.
   */
  function looksApplied(roles, apps, now) {
    const T = JTF.tracker;
    // The log by what earlier() needs to be equal, so that a listing is held against a few entries, not all of them.
    const index = new Map();
    const put = (k, a) => (index.has(k) ? index.get(k).push(a) : index.set(k, [a]));
    const idsOf = (urls) => unique(urls.flatMap((u) => (u ? JTF.jobpage.urlJobIds(u) : [])).map((id) => '#' + id));
    for (const a of apps) {
      if (!T.sentAt(a)) continue;
      const role = T.roleKey(T.employerOf(a).role);
      for (const k of [role, ...idsOf([a.url, a.jobUrl])]) if (k) put(k, a);
    }
    if (!index.size) return [];
    const fits = new Map(); // application → the listings it fits
    for (const r of new Map(roles.map((x) => [x.key, x])).values()) {
      const near = unique([T.roleKey(r.title), ...idsOf([r.url])].flatMap((k) => index.get(k) || []));
      if (!near.length) continue;
      const here = { url: r.url, jobUrl: r.url, company: r.company, role: r.title, location: r.locations.join(', ') };
      const found = T.earlier(near, here, now);
      if (!found || found.sure === 'maybe') continue;
      const day = (d) => (d ? Date.parse(d) : found.at);
      const other = found.sure === 'likely' && (day(r.opens) > found.at || day(r.closes) + 3 * DAY < found.at);
      if (!other) fits.set(found.app, [...(fits.get(found.app) || []), { key: r.key, at: found.at, sure: found.sure }]);
    }
    return [...fits.values()].flatMap((all) => {
      const sure = all.filter((f) => f.sure === 'sure');
      return (sure.length ? sure : all.length === 1 ? all : []).map((f) => [f.key, f.at]);
    });
  }

  function status(r, now = Date.now()) {
    const today = localDay(now);
    if (r.goneAt || (r.closes && r.closes < today)) return 'Closed';
    if (r.opens && r.opens > today) return 'Upcoming';
    if (r.conflict || r.check || r.board || (!r.closes && r.opens && now - Date.parse(r.opens) > 90 * DAY))
      return 'Check dates';
    return 'Listed';
  }

  /** Match a skill as a whole phrase. A C# or C++ requirement cannot stand in for C or vice versa. */
  const skillText = (s) =>
    norm(
      s
        .replace(/c\+\+/gi, 'cplusplus')
        .replace(/c#/gi, 'csharp')
        .replace(/\.net\b/gi, 'dotnet'),
    );
  const parts = (s) =>
    unique(
      String(s || '')
        .split(/[,;\n|]/)
        .map((v) => v.trim())
        .filter(Boolean),
    ).slice(0, 70);
  const profileSkills = (profile) =>
    parts(profile.skills)
      .map((s) => [s, skillText(s)])
      .filter(([s, k]) => k.length > 1 || k === 'c' || s === 'R');
  const aliases = (s) =>
    s
      .replace(/\b(?:united kingdom|u k)\b/g, 'uk')
      .replace(/\b(?:united states(?: of america)?|usa|u s(?: a)?)\b/g, 'us');
  const queryTerms = (s) => aliases(skillText(s)).split(' ').filter(Boolean);
  /** Some feeds give “UK” and another gives “London, UK” for the same advert. */
  function displayLocations(locations) {
    const names = new Map();
    for (const s of locations) {
      const k = aliases(norm(s));
      if (k && !names.has(k)) names.set(k, s);
    }
    const parts = new Set(
      [...names.values()].flatMap((s) =>
        s
          .split(',')
          .slice(1)
          .map((part) => aliases(norm(part))),
      ),
    );
    return [...names.entries()].filter(([k]) => !parts.has(k)).map(([, s]) => s);
  }
  const matchesQuery = (r, terms) =>
    terms.every((t) => (t.length <= 3 || t === 'java' ? r.search.includes(' ' + t + ' ') : r.search.includes(t)));

  /** Checking one advert reads only a recognised board's public job endpoint. Never fetch an arbitrary tracker URL. */
  function lookup(url) {
    if (!identity(url)) return null;
    const request = JTF.jobpage.apiRequests(url)[0];
    if (!request || request.method !== 'GET') return null;
    const target = new URL(request.url);
    if (
      target.port ||
      target.protocol !== 'https:' ||
      !/(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|myworkdaysite\.com|smartrecruiters\.com|workable\.com|oraclecloud\.com|recruitee\.com|bamboohr\.com|50skills\.app|sainoo\.com|eightfold\.ai)$/.test(
        target.hostname,
      )
    )
      return null;
    return request;
  }

  /** Pick an example to discuss, retaining the applicant's wording, numbers and any qualifications. */
  function example(profile, skills) {
    if (!skills.length) return null;
    const material = [
      ['Projects', profile.story?.projects],
      ['Achievements', profile.story?.achievements],
      ['Your story', profile.story?.moments],
      ...(profile.experience || []).map((e) => [e?.company || 'Experience', e?.description]),
    ];
    let best = null,
      score = 0;
    for (const [source, raw] of material) {
      if (typeof raw !== 'string') continue;
      for (const line of raw.slice(0, 15000).split(/[\n•]+/)) {
        const text = line.trim();
        if (text.length < 25 || text.length > 420) continue;
        const words = ' ' + skillText(text) + ' ';
        const count = skills.filter((k) => words.includes(' ' + skillText(k) + ' ')).length;
        const points = count * 2 + Number(/\d/.test(text));
        if (count && points > score) {
          best = { source, text };
          score = points;
        }
      }
    }
    return best;
  }

  const parsed = (text) => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };

  /** Show evidence from the advert, including hard requirements worth a human check. Never infer eligibility. */
  async function check(role, profile, fetchFn) {
    const req = lookup(role.url);
    if (!req) return { status: 'unsupported' };
    const response = await D.get((url, init) => fetchFn(url, { ...init, redirect: 'error' }), req.url, {
      json: true,
      retries: 0,
      timeout: 12000,
    });
    if ([404, 410].includes(response.status)) return { status: 'missing' };
    if (!response.ok && JTF.jobpage.closedInApi(req.kind, parsed(response.text), response.status))
      return { status: 'closed' };
    if (!response.ok || !response.json) return { status: 'unknown' };
    const a = JTF.jobpage.ats(role.url);
    const json = response.json;
    // Some endpoints return an index or redirect to another role. Check the returned ID before fromApi adds the requested one.
    const ids = {
      greenhouse: [json.id],
      lever: [json.id],
      smartrecruiters: [json.id, json.uuid],
      workday: [json.jobPostingInfo?.jobReqId],
      workable: [json.shortcode],
      oracle: [json.items?.[0]?.Id, json.items?.[0]?.RequisitionNumber],
      recruitee: [json.offer?.id, json.offer?.slug],
      bamboohr: [json.result?.jobOpening?.id],
      eightfold: [json.id, json.display_job_id, json.ats_job_id],
      sainoo: [json.data?.id],
      '50skills': [json.id],
    }[req.kind];
    if (
      ids?.some(Boolean) &&
      !ids.some((id) => id != null && String(id).toLowerCase() === String(a.jobId).toLowerCase())
    )
      return { status: 'different' };
    if (JTF.jobpage.closedInApi(req.kind, json, response.status)) return { status: 'closed' };
    let p;
    try {
      p = JTF.jobpage.fromApi(req.kind, json, role.url);
    } catch {
      return { status: 'unknown' };
    }
    if (!p?.description || !p.title) return { status: 'unknown' };
    const comparison = JTF.jobpage.compare({ url: role.url, title: role.title, company: role.company }, p);
    if (
      comparison.verdict === 'different' ||
      (!p.companyGuessed && comparison.reasons.includes('company differs')) ||
      comparison.reasons.includes('title differs')
    )
      return { status: 'different', title: p.title };
    // E.g. Grayce discloses AI screening and gives applicants an AI policy. Neither is a skill requirement.
    // Read policy from the complete advert below, even if this is the only place it mentions AI.
    const lines = p.description
      .split(/\n+|(?<=[.!?])\s+/)
      .map((t) => t.replace(/^[•\s-]+/, '').trim())
      .filter(
        (t) =>
          !(
            /\b(?:AI|artificial intelligence|ChatGPT)\b/i.test(t) &&
            /\b(?:approach to AI|responsible use of AI|AI[- ](?:assisted )?screening|screen(?:ing)? (?:applications|candidates)|(?:your|their|this|the) application(?:s| process)?|(?:application|hiring|recruitment) process|AI policy)\b/i.test(
              t,
            )
          ),
      );
    const description = ' ' + skillText(lines.join(' ')) + ' ';
    const skills = profileSkills(profile)
      .filter(([, k]) => description.includes(' ' + k + ' '))
      .map(([label]) => label);
    const requirements = unique(
      lines.filter(
        (t) =>
          t.length > 12 &&
          t.length <= 360 &&
          /\b(eligib\w*|right to work|authori[sz]\w* to work|visa|sponsor(?:ship)?|clearance|citizenship|graduat(?:ing|ion)|penultimate|enro[l]+ed|must (?:have|be|hold))\b/i.test(
            t,
          ),
      ),
    ).slice(0, 3);
    const noAi = JTF.util.applicationDisallowsAi(p.description);
    return {
      status: 'found',
      title: p.title,
      location: p.location,
      skills,
      requirements,
      noAi,
      example: example(profile, skills),
    };
  }

  /**
   * Interest weights only order results. No estimate of interview odds, eligibility or sponsorship. `among`: the other
   * listings known, when only some are shown (the shortlist): a role of the log that fits two of them marks neither.
   */
  function rank(rows, { profile = {}, history = [], interests = [], now = Date.now(), among = [] } = {}) {
    const skills = profileSkills(profile);
    const places = parts(profile.job?.locations).map((p) => aliases(norm(p)));
    const mine = applications(history, profile, { roles: [...rows, ...among], now });
    return rows
      .map((r) => {
        const reasons = [];
        const where = ' ' + aliases(norm(r.locations.join(' '))) + ' ';
        const what = ' ' + skillText([r.title, ...r.tags.filter((t) => t !== 'AI/ML/Data')].join(' ')) + ' ';
        const matches = skills.filter(([, k]) => what.includes(' ' + k + ' ')).map(([s]) => s);
        const focus = r.interests.filter((t) => interests.includes(t));
        let score = 0;
        if (places.some((p) => p && where.includes(' ' + p + ' '))) {
          score += 4;
          reasons.push('Preferred location');
        }
        if (matches.length) {
          score += Math.min(6, matches.length * 3);
          reasons.push(...matches.slice(0, 2));
        }
        if (focus.length) {
          score += 2 * focus.length + Number(focus.includes('Tech') || focus.includes('AI')) * 2;
          reasons.push(...focus);
        }
        const state = status(r, now);
        const due = r.closes ? Math.round((Date.parse(r.closes) - Date.parse(localDay(now))) / DAY) : null;
        if (due != null && due >= 0 && due <= 7) score += 2;
        if (r.rolling) score++;
        if ((r.opens || r.posted) && now - Date.parse(r.opens || r.posted) < 7 * DAY) score++;
        if (state !== 'Listed') score -= 8;
        const app = mine.get(r.key) || null;
        // One that only looks applied to, or was tried and never sent, is still one to look at.
        const inLog = !!app && !app.likely && !app.tried;
        if (inLog) score -= 12;
        const search =
          ' ' +
          aliases(skillText([what, where, r.company, r.kind, r.says, ...r.interests, ...r.sources].join(' '))) +
          ' ';
        return { ...r, inLog, app, score, reasons: unique(reasons), state, due, search };
      })
      .sort(
        (a, b) =>
          b.score - a.score ||
          (a.closes || 'z').localeCompare(b.closes || 'z') ||
          (b.opens || b.posted).localeCompare(a.opens || a.posted) ||
          a.company.localeCompare(b.company),
      );
  }

  /** The five public sources. Only the intake and fixed menu choices can affect what gets fetched. */
  function feeds(
    { group = 'all', season, extras = true, includeSimplify = true, events = false } = {},
    now = Date.now(),
  ) {
    const boards = D.trackrBoards({ season: season ?? D.intake(now), events }).filter(
      (b) => group === 'all' || group === b.region || group === b.region + ' ' + b.industry,
    );
    const other = [];
    if (extras)
      other.push(
        { name: 'internradar', url: 'https://internradar.eu/countries/united-kingdom/' },
        { name: 'Intervyo', url: 'https://www.intervyo.co.uk/tracker' },
        { name: 'simplytk', url: 'https://simplytk.com/internship-tracker/' + D.intake(now) },
      );
    if (includeSimplify) {
      const [url, fallback, grad] = JTF.discoverSources.simplifyUrls(now);
      other.push(
        { name: 'Simplify internships', kind: 'Internship', url, fallback },
        { name: 'Simplify graduates', kind: 'Graduate', url: grad },
      );
    }
    return { boards, other };
  }

  /** Cache by list, keeping successful lists when one source is down. Never cache HTML or personal search terms. */
  async function load(scope, { fetch, cache = {}, now = Date.now(), refresh = false, progress = () => {}, signal }) {
    const { boards, other } = feeds(scope, now);
    const all = [...boards, ...other];
    const missing = [],
      failures = [],
      rows = new Map();
    const snapshot = () => merge(all.flatMap((f) => rows.get(f.url) || []));
    let reused = 0,
      stale = 0;
    const next = validCache(cache, now);
    const accept = (feed, items) => {
      if (items) {
        next[feed.url] = { at: now, items };
        rows.set(feed.url, items);
      } else {
        failures.push(feed.name || [feed.region, feed.industry, feed.season, feed.type.replaceAll('-', ' ')].join(' '));
        const old = next[feed.url];
        if (old) stale++;
        rows.set(feed.url, old ? old.items.map((r) => ({ ...r, check: true })) : []);
      }
      progress(rows.size, all.length, snapshot);
    };
    for (const f of all) {
      const item = next[f.url];
      if (item) {
        const valid = restore(item.items);
        if (item.damaged || valid.length !== item.items.length) {
          // Retain usable rows as a fallback, but refetch the damaged list even during its reuse window.
          if (valid.length) next[f.url] = { at: item.at, items: valid, damaged: true };
          else delete next[f.url];
          if (!f.name) missing.push(f);
          continue;
        }
        next[f.url] = { at: item.at, items: valid };
      }
      if (!refresh && item && item.at > now - DAY / 2) {
        rows.set(f.url, next[f.url].items);
        reused++;
      } else if (!f.name) missing.push(f);
    }
    progress(rows.size, all.length, snapshot);
    const [result] = await Promise.all([
      D.readTrackr(missing, fetch, (board, entries) => accept(board, entries && trackr(entries, board)), signal),
      D.pool(
        other.filter((f) => !rows.has(f.url)),
        3,
        async (f) => {
          if (signal?.aborted) return;
          let items = null;
          try {
            const opts = { json: !!f.kind, retries: 0, timeout: f.kind ? 45000 : 18000, signal };
            let r = await D.get(fetch, f.url, opts);
            if (f.fallback && r.status === 404) r = await D.get(fetch, f.fallback, opts);
            if (r.ok && !r.blocked) {
              if (f.kind) {
                if (JTF.discoverSources.isSimplifyList(r.json)) items = simplify(r.json, f.kind, now);
              } else {
                // Never mount external markup. Only read the captions and outbound addresses.
                const doc = new DOMParser().parseFromString(r.text, 'text/html');
                const found = cards(f.name, doc, now);
                if (found.length) items = found;
              }
            }
          } finally {
            accept(f, items);
          }
        },
      ),
    ]);
    // A rate limit stops the queue. Account for every unrequested list, using its older copy if we have one.
    for (const f of all) if (!rows.has(f.url)) accept(f, null);
    return {
      jobs: snapshot(),
      cache: next,
      total: all.length,
      failures,
      stale,
      reused,
      limited: result.limited,
      stopped: !!signal?.aborted,
    };
  }

  function validCache(cache, now) {
    return Object.fromEntries(
      Object.entries(cache || {}).filter(
        ([, item]) =>
          Number.isFinite(item?.at) && item.at > now - 3 * DAY && item.at <= now && Array.isArray(item.items),
      ),
    );
  }

  /** Concurrent loads finish in arbitrary order. Never overwrite another tab's more recent lists. */
  function combineCache(current, received, now = Date.now()) {
    const next = validCache(current, now);
    for (const [url, list] of Object.entries(validCache(received, now)))
      if (!next[url] || next[url].at <= list.at) next[url] = list;
    return next;
  }

  const jobs = {
    lookup,
    check,
    queryTerms,
    matchesQuery,
    displayLocations,
    identity,
    restore,
    marksOf,
    applications,
    deadlines,
    combineCache,
    trackr,
    simplify,
    cards,
    merge,
    rank,
    status,
    localDay,
    feeds,
    load,
  };
  JTF.jobs = jobs;
  if (typeof module === 'object' && module.exports) module.exports = jobs;
})(typeof globalThis !== 'undefined' ? globalThis : this);
