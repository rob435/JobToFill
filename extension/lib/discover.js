/*
 * JobToFill — Discover: reputable but low-profile employers (small hedge funds, quant shops, boutique
 * advisers…) that the big internship trackers don't list, and the internships on their own careers pages.
 * Pure logic plus fetches through an injected fetch (no extension APIs); runs in extension pages, the
 * background (watchlist checks) and Node tests. Uses JTF.util, and JTF.jobpage when it is loaded.
 *
 * Nothing here trusts a single source. A firm comes from a registry (SEC Form ADV, Wikipedia; bundled as
 * data/firms.json) or, when the AI suggests it, only after a live check proves it exists. A job board counts
 * when the firm's own site links to it, or when its board name matches the firm. A role counts when its
 * title says internship, summer analyst, off-cycle, insight, graduate…
 *
 *   loadFirms(json)                        → [firm]  (firms.json's short keys expanded; see firmFrom)
 *   search(firms, query, { trackr })       → [{ firm, score, reasons, flags }] best first
 *   similarTo(firms, seeds)                → [{ firm, score, reasons }] registry neighbours of the seed firms
 *   wikiSimilar(seeds, { fetch })          → [{ title, qid, shared: [category] }] firms sharing Wikipedia categories
 *   trackrCompanies({ fetch, now })        → { names: [normalised], domains: [], at }  everyone Trackr lists
 *   careers(firm, { fetch, now, boards, pages }) → { status, pages, boards, roles, programmes, mentions, texts, log }
 *                                          (boards and pages known already, as from a Hacker News post, go first)
 *   check(entry, { fetch, now })           → { roles, programmes, mentions, keys, fresh: [key], status, log }
 *                                          (watchlist)
 *   afterCheck(state, res, now)            → what that check changes in the firm's stored state (store.setWatchState)
 *   suggest(chat, query, firms, { fetch, angle }) → { found: [result], rejected: [{ name, why }] }  AI ideas, verified
 *
 * A firm is { id, name, aliases, domain, site, cities, country, employees, aum (USD bn), funds, crd, wiki,
 * qid, tags, yc (batch, "W21"), about, source } (a Hacker News firm, source 'hn', may carry remote, boards, pages).
 * A role is { title, url, location, posted, ats, kind: 'internship'|'graduate'|'insight' }. A programme is
 * { text, deadline, year } (a sentence that dates it); a mention is { text, kind } (one that describes it, undated).
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;

  const TIMEOUT = 20000;
  const JSON_HEADERS = { Accept: 'application/json' };

  /* ------------------------------------------------------------- niches */

  // What the search form offers, in its groups, and the firms.json tags each one covers.
  const NICHE_GROUPS = { finance: 'Finance', tech: 'Tech' };
  // prettier-ignore
  const NICHES = {
    hedge: { label: 'Hedge funds', group: 'finance', tags: ['hedge'], wiki: /hedge fund|tiger cub|alternative investment/i },
    quant: { label: 'Quant and systematic', group: 'finance', tags: ['quant'], wiki: /quantitative|hedge fund|derivative trading/i },
    trading: { label: 'Prop trading and market making', group: 'finance', tags: ['trading'], wiki: /trading|market mak/i },
    asset: { label: 'Asset managers', group: 'finance', tags: ['asset'], wiki: /investment management|asset management/i },
    credit: { label: 'Credit and distressed', group: 'finance', tags: ['credit'], wiki: /credit|hedge fund/i },
    pe: { label: 'Private equity', group: 'finance', tags: ['pe'], wiki: /private equity/i },
    ib: { label: 'Boutique advisory banks', fact: 'Investment banks', group: 'finance', tags: ['ib'], wiki: /investment bank/i },
    family: { label: 'Family offices', group: 'finance', tags: ['family'], wiki: /family office/i },
    vc: { label: 'Venture capital', group: 'finance', tags: ['vc'], wiki: /venture capital/i },
    software: { label: 'Software and SaaS', group: 'tech', tags: ['software'], wiki: /software|saas|cloud computing|internet compan/i },
    ai: { label: 'AI and machine learning', group: 'tech', tags: ['ai'], wiki: /artificial intelligence|machine learning/i },
    fintech: { label: 'Fintech and crypto', group: 'tech', tags: ['fintech'], wiki: /financial technology|fintech|cryptocurrency|payment/i },
    defence: { label: 'Defence technology', group: 'tech', tags: ['defence'], wiki: /defen[cs]e (companies|technology|industry)/i },
    deeptech: { label: 'Deep tech: chips, robotics, space', group: 'tech', tags: ['deeptech'], wiki: /semiconductor|robotics|spaceflight|quantum|hardware|photonics|electronics/i },
    cyber: { label: 'Cyber security', group: 'tech', tags: ['cyber'], wiki: /computer security|cybersecurity|information security/i },
    games: { label: 'Games', group: 'tech', tags: ['games'], wiki: /video game/i },
    startups: { label: 'Backed startups', group: 'tech', tags: ['yc', 'seedcamp'], wiki: /y combinator|seedcamp/i },
  };

  /** Does the query ask for any tech niche (where firms have no SEC record to check them by)? */
  function wantsTech(niches) {
    return (niches || []).some((n) => NICHES[n] && NICHES[n].group === 'tech');
  }

  // prettier-ignore
  const SIZES = {
    boutique: { label: 'Boutique (under 100 staff)', max: 100 },
    small: { label: 'Small (under 300)', max: 300 },
    mid: { label: 'Mid-sized (under 1,000)', max: 1000 },
    any: { label: 'Any size', max: Infinity },
  };

  // Places people search for, with what the registry calls them.
  // prettier-ignore
  const PLACES = {
    london: { label: 'London', cities: ['london'], country: 'GB' },
    cambridge: { label: 'Cambridge and Oxford', cities: ['cambridge', 'oxford'], country: 'GB' },
    manchester: { label: 'Manchester and Leeds', cities: ['manchester', 'leeds', 'salford'], country: 'GB' },
    scotland: { label: 'Scotland', cities: ['edinburgh', 'glasgow', 'aberdeen', 'dundee', 'st andrews'], country: 'GB' },
    uk: { label: 'United Kingdom', country: 'GB' },
    dublin: { label: 'Dublin', cities: ['dublin'], country: 'IE' },
    nyc: { label: 'New York', cities: ['new york', 'new york city', 'nyc', 'manhattan'], country: 'US' },
    greenwich: { label: 'Greenwich and Stamford', cities: ['greenwich', 'stamford', 'westport', 'old greenwich', 'darien', 'norwalk'], country: 'US' },
    boston: { label: 'Boston', cities: ['boston', 'cambridge'], country: 'US' },
    chicago: { label: 'Chicago', cities: ['chicago'], country: 'US' },
    sf: { label: 'San Francisco Bay Area', cities: ['san francisco', 'menlo park', 'palo alto', 'san mateo', 'redwood city', 'mountain view', 'oakland', 'burlingame'], country: 'US' },
    seattle: { label: 'Seattle', cities: ['seattle', 'bellevue', 'redmond', 'kirkland'], country: 'US' },
    la: { label: 'Los Angeles', cities: ['los angeles', 'santa monica', 'pasadena', 'irvine', 'culver city', 'el segundo'], country: 'US' },
    texas: { label: 'Texas', cities: ['dallas', 'houston', 'austin', 'fort worth', 'san antonio'], country: 'US' },
    us: { label: 'United States', country: 'US' },
    toronto: { label: 'Toronto and Waterloo', cities: ['toronto', 'waterloo', 'kitchener'], country: 'CA' },
    hk: { label: 'Hong Kong', country: 'HK' },
    sg: { label: 'Singapore', country: 'SG' },
    ch: { label: 'Switzerland', country: 'CH' },
    paris: { label: 'Paris', cities: ['paris'], country: 'FR' },
    germany: { label: 'Germany', country: 'DE' },
    netherlands: { label: 'Netherlands', country: 'NL' },
    europe: { label: 'Europe', countries: ['GB', 'IE', 'FR', 'DE', 'NL', 'CH', 'LU', 'SE', 'DK', 'NO', 'FI', 'IT', 'ES', 'BE', 'AT', 'JE', 'GG', 'MC'] },
    israel: { label: 'Israel', country: 'IL' },
    remote: { label: 'Remote', remote: true },
    any: { label: 'Anywhere' },
  };

  /* -------------------------------------------------------------- roles */

  // Titles of student roles, in the languages the trackers cover. "Internal", "International" and
  // "Internet" are not internships.
  const INTERN =
    /\b(interns?\b|internships?\b|summer (analyst|associate|programme|program|intern|placement|school)|off[- ]?cycle|industrial placement|placement (year|student|programme|program)|year in industry|co-?op\b|working student|werkstudent|praktik(um|ant)|stagiaire|stage (de|d’|d')|tirocin|práctica|becario)/i;
  const GRADUATE =
    /\b(graduate (programme|program|analyst|scheme|trader|researcher|developer|engineer|role|associate|software)|new grad|campus hire|class of 20\d\d|analyst (programme|program)|grad(uate)? 20\d\d|20\d\d graduate|entry[- ]level|early careers?|junior (analyst|trader|quant|researcher)|,\s*graduates?$|^graduates?\b|\bjunior\s*[/&]\s*graduate|\bgraduate\s*[/&]\s*junior)/i;
  const INSIGHT =
    /\b(insight (day|week|programme|program|event|evening)s?|spring (week|insight|programme|program|internship)|discovery (day|week|programme|program)|open day|taster|virtual (information|experience)|information session|informationals?|women in (trading|finance|technology|investing|quant)|diversity (programme|program|insight|fellowship)|fellowship|bootcamp)/i;
  const NOT_STUDENT =
    /\b(vp|principal|senior|sr|lead|staff engineer|manager|coordinator|recruiter|recruitment|officer|\d+\+? years)\b/i;

  /**
   * A job's kind from its title, or from the board's own employment type when the title doesn't say (Jane Street's
   * Greenhouse posts say "Summer Internship" and "New Grad" only in "Employment Type"); a senior title never.
   */
  function jobKind(j) {
    const byTitle = roleKind(j && j.title);
    if (byTitle || !j || !j.type) return byTitle;
    if (/\b(vice president|director|head of|senior|sr|lead|principal|manager|staff)\b/i.test(j.title || ''))
      return null;
    return (
      roleKind(j.type) ||
      (/^\s*(intern|internship|co-?op|placement|apprentice\w*)\s*$/i.test(j.type) ? 'internship' : null)
    );
  }

  /** 'internship', 'graduate', 'insight' or null: is this job title a student role? */
  function roleKind(title) {
    const t = String(title || '').replace(/\b(internal|international|internet)\b/gi, ' ');
    if (!t.trim() || /\b(vice president|director|head of|managing director)\b/i.test(t)) return null;
    if (INTERN.test(t)) return 'internship';
    if (INSIGHT.test(t)) return 'insight';
    if (GRADUATE.test(t) && !NOT_STUDENT.test(t.replace(GRADUATE, ' '))) return 'graduate';
    return null;
  }

  /* --------------------------------------------------------- names, hosts */

  const LEGAL =
    /\b(l[. ]?l[. ]?p|l[. ]?p|l[. ]?l[. ]?c|ltd|limited|inc|incorporated|plc|corp|corporation|co|company|gmbh|ag|sa|sarl|s\.?a\.?r\.?l|pte|pty|bv|nv|ab|as|oy|kk|holdings?|group|the|uk|us|usa|u\.s|u\.k|north america|europe|international|global|asia|hong kong|singapore|london|new york)\b/gi;
  const GENERIC =
    /\b(capital|management|asset|assets|investment|investments|investors|advisors|advisers|advisory|partners|partnership|fund|funds|associates|securities|trading|markets|global|financial|finance|research|technologies|technology|llc|lp)\b/gi;

  /** Comparable form of a firm name: "LANSDOWNE PARTNERS (UK) LLP" → "lansdowne partners". */
  function normName(s) {
    return U.normalize(
      String(s || '')
        .replace(/&/g, ' and ')
        .replace(/\([^)]*\)/g, ' '),
    )
      .replace(LEGAL, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** The distinctive part of a name: "HBK Capital Management" → "hbk", "Lansdowne Partners" → "lansdowne". */
  function coreName(s) {
    const n = normName(s);
    const core = n
      .replace(GENERIC, ' ')
      .replace(/\b(and|of|for)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return core || n;
  }

  /**
   * Strict: the same firm? Full names equal, or the distinctive parts are equal and long enough not to be a
   * coincidence ("GSA Capital" ↔ "GSA Capital Partners LLP" yes; "Man Group" ↔ "Man Investments" yes, by core
   * "man" only when both full names agree on the rest; "Capital Group" ↔ "Capula" no).
   */
  function sameFirm(a, b) {
    const na = normName(a);
    const nb = normName(b);
    if (!na || !nb) return false;
    if (na === nb || na.replace(/ /g, '') === nb.replace(/ /g, '')) return true;
    const ca = coreName(a);
    const cb = coreName(b);
    if (!ca || !cb) return false;
    if (ca === cb) {
      if (ca.length >= 4 || ca.includes(' ')) return true;
      // "GSA Capital" ↔ "GSA Capital Partners": a short core needs the longer names to agree too.
      const [x, y] = na.length <= nb.length ? [na, nb] : [nb, na];
      return x.includes(' ') && y.startsWith(x + ' ');
    }
    // "Davidson Kempner Capital Management" ↔ "Davidson Kempner"
    const short = ca.length <= cb.length ? ca : cb;
    const long = short === ca ? cb : ca;
    return short.length >= 6 && short.includes(' ') && (long.startsWith(short + ' ') || long.endsWith(' ' + short));
  }

  function parseUrl(url, base) {
    try {
      return new URL(url, base);
    } catch (err) {
      return null;
    }
  }

  /** The registrable-ish domain of a host or address: "careers.hbk.com" → "hbk.com", "x.co.uk" kept. */
  function domainOf(input) {
    const s = String(input || '').trim();
    if (!s) return '';
    const u = /^[a-z][a-z\d+.-]*:\/\//i.test(s) ? parseUrl(s) : parseUrl('https://' + s);
    if (!u) return '';
    const labels = u.hostname
      .toLowerCase()
      .replace(/^www\d?\./, '')
      .split('.')
      .filter(Boolean);
    if (labels.length <= 2) return labels.join('.');
    const sld = labels[labels.length - 2];
    const two = labels[labels.length - 1].length === 2 && /^(co|com|org|net|ac|gov|ltd|plc|edu)$/.test(sld);
    return labels.slice(two ? -3 : -2).join('.');
  }

  const SOCIAL =
    /(^|\.)(linkedin|twitter|x|facebook|instagram|youtube|bloomberg|crunchbase|wikipedia|medium|github|about|google|sec|adviserinfo|businesswire|prnewswire)\.(com|org|me|gov)$/i;

  /** A usable company website (https origin), or ''. */
  function siteOf(input) {
    const s = String(input || '').trim();
    if (!s) return '';
    const u = /^[a-z][a-z\d+.-]*:\/\//i.test(s) ? parseUrl(s) : parseUrl('https://' + s);
    if (!u || !/^https?:$/.test(u.protocol) || !u.hostname.includes('.') || SOCIAL.test(u.hostname)) return '';
    return 'https://' + u.hostname.toLowerCase();
  }

  /* ------------------------------------------------------------ registry */

  /** firms.json's compact record ({ n, a, d, s, c, k, e, m, f, r, w, q, t, y: YC batch, o: about }) as a firm. */
  function firmFrom(r) {
    if (!r || !r.n) return null;
    const domain = domainOf(r.d || '');
    return {
      id: r.r ? 'crd:' + r.r : r.q ? 'wd:' + r.q : domain ? 'd:' + domain : 'n:' + normName(r.n).replace(/ /g, '-'),
      name: String(r.n),
      aliases: Array.isArray(r.a) ? r.a.map(String) : [],
      domain,
      site: siteOf(r.s || r.d || ''),
      cities: Array.isArray(r.c) ? r.c.map(String) : [],
      country: r.k ? String(r.k).toUpperCase() : '',
      employees: Number.isFinite(r.e) ? r.e : null,
      aum: Number.isFinite(r.m) ? r.m : null,
      funds: Number.isFinite(r.f) ? r.f : null,
      crd: r.r || null,
      wiki: r.w ? String(r.w) : null,
      qid: r.q ? String(r.q) : null,
      tags: Array.isArray(r.t) ? r.t.map(String) : [],
      yc: r.y ? String(r.y) : null,
      founded: Number.isFinite(r.i) && r.i > 1500 ? r.i : null,
      about: r.o ? String(r.o).replace(/\s+/g, ' ').trim().slice(0, 300) : '',
      source: 'registry',
    };
  }

  function loadFirms(json) {
    const list = json && Array.isArray(json.firms) ? json.firms : Array.isArray(json) ? json : [];
    return list.map(firmFrom).filter(Boolean);
  }

  /** The registry's firm for a name or website, if there is one. */
  function lookup(firms, nameOrSite) {
    const s = String(nameOrSite || '').trim();
    if (!s) return null;
    const d = /\.[a-z]{2,}(\/|$)/i.test(s) && !/\s/.test(s) ? domainOf(s) : '';
    if (d) {
      const byDomain = firms.find((f) => f.domain === d);
      if (byDomain) return byDomain;
    }
    const n = normName(s);
    return (
      firms.find((f) => normName(f.name) === n) ||
      firms.find((f) => f.aliases.some((a) => normName(a) === n)) ||
      firms.find((f) => sameFirm(f.name, s) || f.aliases.some((a) => sameFirm(a, s))) ||
      // Typed as people say it: "HBK" for HBK Capital Management.
      (n.length >= 3 ? firms.find((f) => coreName(f.name) === n) : null) ||
      null
    );
  }

  /* --------------------------------------------------------- reputation */

  /**
   * Why this firm can be trusted (regulated, sizeable, written about) and how low its profile is.
   * reputation 0..1, humble 0..1, reasons: short phrases for the result card.
   */
  function standing(firm, { trackr } = {}) {
    const reasons = [];
    let rep = 0;
    if (firm.crd) {
      rep += 0.4;
      reasons.push('SEC-registered adviser');
    }
    if (firm.aum != null && firm.aum > 0) {
      rep += Math.min(0.3, Math.log10(1 + firm.aum) * 0.15);
      reasons.push(`$${firm.aum >= 10 ? Math.round(firm.aum) : firm.aum.toFixed(1)}bn under management`);
    }
    if (firm.wiki) {
      rep += 0.25;
      reasons.push('Wikipedia article');
    }
    if (firm.qid && !firm.wiki) rep += 0.1;
    if (firm.funds) rep += Math.min(0.1, firm.funds / 100);
    if (firm.verified && firm.verified.length) {
      rep += 0.15 * firm.verified.length;
      reasons.push(...firm.verified);
    }
    // Y Combinator picks and vouches for its companies; a "Who is hiring?" post means they hire now.
    if (firm.yc) {
      rep += 0.2;
      reasons.push('Y Combinator-backed');
    }
    // An investor's listing is evidence of backing. Only an actual job page can tell us who can apply.
    if (firm.seedcamp) rep += 0.2;
    if (firm.ycJobs) rep += 0.15;
    if (firm.source === 'hn') {
      rep += 0.15;
      reasons.push('Hiring on Hacker News this month');
    }
    let humble = 0.5;
    const e = firm.employees;
    if (e != null) {
      humble = e <= 50 ? 1 : e <= 150 ? 0.85 : e <= 400 ? 0.65 : e <= 1000 ? 0.4 : e <= 3000 ? 0.15 : 0;
      reasons.push(`${e.toLocaleString('en-GB')} staff`);
    }
    const onTrackr = !!(trackr && onList(trackr, firm));
    if (onTrackr) humble *= 0.3;
    return { reputation: Math.min(1, rep), humble, onTrackr, reasons };
  }

  /**
   * Is the firm on Trackr's lists ({ names, domains } from trackrCompanies)? By domain or full name; by the name's
   * distinctive part only when that is long enough not to be a coincidence, as in sameFirm (the lists hold "one"
   * and "ion" for One and ION Group, which mustn't hide One Investment Management or ION Asset Management); or as a
   * listed name of several words with more after it ("Capital One Financial" is Capital One).
   */
  function onList(list, firm) {
    if (!list) return false;
    if (firm.domain && (list.domains || []).includes(firm.domain)) return true;
    const names = [firm.name, ...(firm.aliases || [])];
    const set = list.nameSet || (list.nameSet = new Set(list.names || []));
    const listed = (n) => {
      const words = normName(n).split(' ');
      const core = coreName(n);
      if (set.has(words.join(' ')) || ((core.length >= 4 || core.includes(' ')) && set.has(core))) return true;
      for (let k = 2; k < words.length; k++) if (set.has(words.slice(0, k).join(' '))) return true;
      return false;
    };
    return names.some(listed);
  }

  /* --------------------------------------------------------------- search */

  function placeMatch(firm, place) {
    const p = PLACES[place];
    if (!p || place === 'any') return true;
    // Only a source that says so (a "REMOTE" Hacker News post) makes a firm remote.
    if (p.remote) return firm.remote === true;
    // YC lists each office separately. A Cambridge, MA office and a London office don't imply one in Cambridge, UK.
    if (firm.offices?.length) return firm.offices.some((office) => placeMatch(office, place));
    const cities = (firm.cities || []).map((c) => U.normalize(c));
    if (p.cities) return firm.country === p.country && cities.some((c) => p.cities.includes(c));
    if (p.countries) return p.countries.includes(firm.country);
    return firm.country === p.country;
  }

  /**
   * Registry firms that fit the query, ranked: a good name (regulated, sizeable, written about) with a low
   * profile (small team, not on Trackr). query: { niches: [], place, size, text, hideTrackr, seeds: [firm] }.
   */
  function search(firms, query, { trackr } = {}) {
    const q = query || {};
    const tags = new Set((q.niches || []).flatMap((n) => (NICHES[n] ? NICHES[n].tags : [n])));
    const max = (SIZES[q.size] || SIZES.any).max;
    const text = normName(q.text || '');
    const near = q.seeds && q.seeds.length ? new Map(similarTo(firms, q.seeds).map((s) => [s.firm.id, s])) : null;
    const out = [];
    for (const firm of firms) {
      if (tags.size && !firm.tags.some((t) => tags.has(t))) continue;
      if (!placeMatch(firm, q.place)) continue;
      if (firm.employees != null && firm.employees > max) continue;
      if (text && !normName([firm.name, ...firm.aliases].join(' ')).includes(text)) continue;
      if (q.seeds && q.seeds.some((s) => s.id === firm.id)) continue;
      const st = standing(firm, { trackr });
      if (q.hideTrackr && st.onTrackr) continue;
      const sim = near && near.get(firm.id);
      // Firms with nothing to go on (no website, no article) can't be checked, so they sink.
      const reachable = firm.site || firm.wiki ? 1 : 0.4;
      const score = (0.45 * st.reputation + 0.35 * st.humble + (sim ? 0.4 * sim.score : 0)) * reachable;
      out.push({
        firm,
        score: Math.round(score * 1000) / 1000,
        reasons: [...(sim ? sim.reasons : []), ...st.reasons],
        flags: { onTrackr: st.onTrackr, similar: !!sim },
      });
    }
    return out.sort((a, b) => b.score - a.score || a.firm.name.localeCompare(b.firm.name));
  }

  /** Registry neighbours of the seed firms: same niche, same city, a similar size. */
  function similarTo(firms, seeds) {
    const out = new Map();
    for (const seed of seeds || []) {
      if (!seed) continue;
      const seedCities = new Set(seed.cities.map((c) => U.normalize(c)));
      for (const f of firms) {
        if (f.id === seed.id) continue;
        let score = 0;
        const why = [];
        const shared = f.tags.filter((t) => seed.tags.includes(t));
        if (shared.length) score += 0.4;
        if (f.cities.some((c) => seedCities.has(U.normalize(c)))) score += 0.25;
        else if (f.country && f.country === seed.country) score += 0.1;
        if (f.employees && seed.employees) {
          const r = Math.max(f.employees, seed.employees) / Math.min(f.employees, seed.employees);
          if (r <= 3) score += 0.2;
          else if (r <= 8) score += 0.1;
        }
        if (f.aum && seed.aum) {
          const r = Math.max(f.aum, seed.aum) / Math.min(f.aum, seed.aum);
          if (r <= 4) score += 0.15;
        }
        if (score < 0.6 || !shared.length) continue;
        why.push(`Like ${seed.name}`);
        const prev = out.get(f.id);
        if (!prev || prev.score < score) out.set(f.id, { firm: f, score: Math.min(1, score), reasons: why });
      }
    }
    return [...out.values()].sort((a, b) => b.score - a.score);
  }

  /* ---------------------------------------------------------------- fetch */

  const UNSAFE =
    /logout|log-out|signout|sign-out|unsubscribe|delete|remove|withdraw|cancel|confirm|verify|activate|reset|token=|password/i;

  /** A cancelled queue shouldn't have to wait out the next rate-limit window. */
  function sleep(ms, signal) {
    if (signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
      }
      signal?.addEventListener('abort', done);
    });
  }

  /** Bound both connection and body reads, even if a fetch adapter ignores the abort signal. */
  async function readResponse(fetchFn, url, options, timeout, signal) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const timer = setTimeout(cancel, timeout);
    const aborted = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
    });
    signal?.addEventListener('abort', cancel);
    try {
      const res = await Promise.race([fetchFn(url, { ...options, signal: controller.signal }), aborted]);
      const text = await Promise.race([res.text(), aborted]);
      return { res, text };
    } finally {
      signal?.removeEventListener('abort', cancel);
      clearTimeout(timer);
    }
  }
  // A bot check served as an ordinary page (often with a 200): Imperva's "Pardon Our Interruption" on fico.com,
  // Cloudflare's "Just a moment...", Akamai's "Access Denied", DataDome and PerimeterX challenges. A browser gets
  // through; a check that reads one has been turned away, not shown an empty site.
  const BOT_WALL =
    /<title>\s*(Pardon Our Interruption|Just a moment\.\.\.|Attention Required! \| Cloudflare|Access Denied|Request Rejected|Security Check)|_Incapsula_Resource|cf_chl_opt|challenge-platform\/h\/|captcha-delivery\.com|px-captcha|Checking your browser before accessing/i;

  /**
   * One request with a timeout and a retry on 429/5xx. Returns { ok, status, url, text, json, blocked } and
   * never throws (failures come back as { ok: false, error }). A tiny 202 page is a bot check, not content.
   */
  async function get(
    fetchFn,
    url,
    { method = 'GET', headers, body, timeout = TIMEOUT, retries = 1, json, signal } = {},
  ) {
    // Never open an address that might do something (sign out, unsubscribe…); job board APIs are fine.
    if (UNSAFE.test(url) && !json) return { ok: false, status: 0, url, text: '', error: 'skipped' };
    let last = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (signal?.aborted) return { ok: false, status: 0, url, text: '', error: 'cancelled' };
      try {
        const { res, text } = await readResponse(
          fetchFn,
          url,
          {
            method,
            headers: headers || (json ? JSON_HEADERS : { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }),
            body: body == null ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
            credentials: 'omit',
            redirect: 'follow',
          },
          timeout,
          signal,
        );
        last = { ok: res.ok, status: res.status, url: res.url || url, text };
        if (res.status === 202 && text.length < 2000) last.blocked = true;
        if (!json && text.length < 60000 && BOT_WALL.test(text.slice(0, 20000))) last.blocked = true;
        // Radware's check is a redirect to its own host (Shva's home page lands on validate.perfdrive.com).
        if (/^https?:\/\/[^/]*\bperfdrive\.com\//i.test(last.url)) last.blocked = true;
        if (/^(429|5\d\d)$/.test(String(res.status)) && attempt < retries) {
          await sleep(2000 * 2 ** attempt, signal);
          continue;
        }
        if (json && res.ok) {
          try {
            last.json = JSON.parse(text);
          } catch (err) {
            last.ok = false;
            last.error = 'not JSON';
          }
        }
        return last;
      } catch (err) {
        last = {
          ok: false,
          status: 0,
          url,
          text: '',
          error: signal?.aborted
            ? 'cancelled'
            : (err && err.name === 'AbortError' && 'timed out') || String((err && err.message) || err),
        };
        if (attempt < retries) await sleep(1000, signal);
      }
    }
    return last;
  }

  /** Run tasks with at most `limit` at once; results in order. */
  async function pool(items, limit, fn) {
    const out = new Array(items.length);
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const i = next++;
        try {
          out[i] = await fn(items[i], i);
        } catch (err) {
          out[i] = null;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return out;
  }

  /* --------------------------------------------------------------- Trackr */

  const TRACKR_API = 'https://api.the-trackr.com/programmes';
  // Trackr's public menu and sitemap. A cross product both misses the names used on some boards and burns through
  // the daily allowance on empty lists. US Finance advertises two intakes at once, with insights on the later one.
  const SUMMER = 'summer-internships';
  const OFF_CYCLE = 'off-cycle-internships';
  const GRAD = 'graduate-programmes';
  const YEAR_OUT = 'industrial-placements';
  const FULL_TIME = 'full-time-programmes';
  const FINANCE = [SUMMER, OFF_CYCLE, GRAD];
  const TRACKERS = [
    ['UK', 'Finance', [...FINANCE, YEAR_OUT, 'spring-weeks', 'pre-university', 'events']],
    ['UK', 'Tech', [SUMMER, YEAR_OUT, GRAD, 'spring-weeks', 'pre-university', 'events']],
    ['UK', 'Law', ['training-contracts', 'vacation-schemes', 'non-law-internships', 'first-year-schemes']],
    ['UK', 'Engineering', [GRAD, YEAR_OUT, SUMMER, 'apprenticeships']],
    ['US', 'Finance', [SUMMER, FULL_TIME]],
    ['US', 'Finance', [SUMMER, FULL_TIME, 'insight-programs'], 1],
    ['US', 'Tech', [SUMMER, FULL_TIME, OFF_CYCLE]],
    ['France', 'Finance', FINANCE],
    ['Germany', 'Finance', FINANCE],
    ['Hong Kong', 'Finance', [SUMMER, OFF_CYCLE]],
    ['Italy', 'Finance', FINANCE],
  ];

  /** Default to the coming intake from July onwards. The search page lets people override it at the changeover. */
  function intake(now = Date.now()) {
    const d = new Date(now);
    return d.getUTCFullYear() + Number(d.getUTCMonth() >= 6);
  }

  /** One record per real list, retaining the public name, intake and category even when a list is empty. */
  function trackrBoards({ season = intake(), regions, industries, events = false, base = TRACKR_API } = {}) {
    const boards = [];
    for (const [region, industry, types, ahead = 0] of TRACKERS) {
      if ((regions && !regions.includes(region)) || (industries && !industries.includes(industry))) continue;
      for (const type of types) {
        if (!events && type === 'events') continue;
        const year = Number(season) + ahead;
        const url = `${base}?region=${encodeURIComponent(region)}&industry=${industry}&season=${year}&type=${type}`;
        boards.push({ region, industry, type, season: year, url });
      }
    }
    return boards;
  }

  /** Leave room for a separate posting lookup under Trackr's short-window limit. Stop the queue on a 429. */
  async function readTrackr(boards, fetchFn, onList, signal) {
    let limited = false;
    for (let i = 0; i < boards.length && !limited && !signal?.aborted; i += 8) {
      let lastStart = Date.now();
      await pool(boards.slice(i, i + 8), 4, async (board) => {
        if (limited || signal?.aborted) return;
        lastStart = Date.now();
        const r = await get(fetchFn, board.url, { json: true, timeout: 20000, retries: 0, signal });
        if (r.status === 429) limited = true;
        const rows = r.json?.programmes;
        const valid =
          Array.isArray(rows) &&
          (!rows.length || rows.some((row) => typeof row?.company?.name === 'string' && row.company.name.trim()));
        const list = r.ok && !r.blocked && valid ? rows : null;
        onList(board, list, r.status);
      });
      const wait = lastStart + 5200 - Date.now();
      if (!limited && i + 8 < boards.length && wait > 0) await sleep(wait, signal);
    }
    return { limited };
  }

  /** Firms on the finance and tech lists, including off-cycle programmes still running from this year's intake. */
  async function trackrCompanies({ fetch: fetchFn, now = Date.now(), regions, base = TRACKR_API } = {}) {
    const season = intake(now);
    const params = { regions, industries: ['Finance', 'Tech'], base };
    const requests = trackrBoards({ ...params, season });
    if (season !== new Date(now).getUTCFullYear())
      requests.push(...trackrBoards({ ...params, season: season - 1 }).filter((b) => b.type === OFF_CYCLE));
    const names = new Set();
    const domains = new Set();
    let answered = 0;
    await readTrackr(requests, fetchFn, (board, list) => {
      if (!list) return;
      answered++;
      for (const p of list) {
        const c = p && p.company;
        const name = (c && c.name) || '';
        if (name) {
          names.add(normName(name));
          // A short core is someone else's as often as not: "Capital One" → "one" would hide a firm called One.
          const core = coreName(name);
          if (core.length >= 4 || core.includes(' ')) names.add(core);
        }
        for (const link of [c && c.careersSite, p && p.url]) {
          const d = domainOf(link || '');
          // Job boards (greenhouse.io…) are shared by everyone, so only the firm's own domain counts.
          if (d && !ATS_DOMAIN.test(d)) domains.add(d);
        }
      }
    });
    names.delete('');
    return { names: [...names], domains: [...domains], at: now, answered, asked: requests.length };
  }

  /* ----------------------------------------------------------- Wikipedia */

  const WIKI_API = 'https://en.wikipedia.org/w/api.php';
  // Wikimedia asks API users to say who they are.
  const WIKI_HEADERS = {
    Accept: 'application/json',
    'Api-User-Agent': 'JobToFill (https://github.com/rob435/JobToFill)',
  };
  // Categories that say nothing about what a firm does.
  const WIKI_NOISE =
    /established in|establishments|disestablish|stubs|mergers and acquisitions|initial public offerings|companies formerly|privately held|companies based in (the )?(city of westminster|mayfair|manhattan)|^\d{4}|articles|pages|wikidata|cs1|webarchive|short description|use (dmy|mdy)|all /i;

  function wikiUrl(params) {
    const p = Object.assign({ action: 'query', format: 'json', formatversion: '2', origin: '*' }, params);
    return WIKI_API + '?' + new URLSearchParams(p).toString();
  }

  /**
   * Firms that share Wikipedia categories with the seeds ("Hedge fund firms in the United Kingdom", "Tiger Cub
   * firms"…), most shared first. seeds: Wikipedia titles.
   */
  async function wikiSimilar(seeds, { fetch: fetchFn, limit = 60 } = {}) {
    const titles = (seeds || []).filter(Boolean).slice(0, 10);
    if (!titles.length) return [];
    const r = await get(
      fetchFn,
      wikiUrl({ titles: titles.join('|'), redirects: '1', prop: 'categories', clshow: '!hidden', cllimit: 'max' }),
      { json: true, retries: 2, headers: WIKI_HEADERS },
    );
    if (!r.ok || !r.json || !r.json.query) return [];
    const cats = new Set();
    for (const p of r.json.query.pages || [])
      for (const c of p.categories || []) if (!WIKI_NOISE.test(c.title.replace(/^Category:/, ''))) cats.add(c.title);
    const seedTitles = new Set((r.json.query.pages || []).map((p) => p.title));
    const counts = new Map();
    await pool([...cats].slice(0, 12), 3, async (cat) => {
      const m = await get(
        fetchFn,
        wikiUrl({
          generator: 'categorymembers',
          gcmtitle: cat,
          gcmtype: 'page',
          gcmlimit: '200',
          prop: 'pageprops',
          ppprop: 'wikibase_item',
        }),
        { json: true, retries: 2, headers: WIKI_HEADERS },
      );
      for (const p of (m.ok && m.json && m.json.query && m.json.query.pages) || []) {
        if (seedTitles.has(p.title) || /^List of /i.test(p.title)) continue;
        const e = counts.get(p.title) || {
          title: p.title,
          qid: (p.pageprops && p.pageprops.wikibase_item) || null,
          shared: [],
        };
        e.shared.push(cat.replace(/^Category:/, ''));
        counts.set(p.title, e);
      }
    });
    return [...counts.values()].sort((a, b) => b.shared.length - a.shared.length).slice(0, limit);
  }

  /** The official website Wikidata records for an item (P856), or ''. */
  async function wikidataSite(qid, { fetch: fetchFn } = {}) {
    if (!/^Q\d+$/.test(String(qid || ''))) return '';
    const r = await get(
      fetchFn,
      `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&origin=*&props=claims&ids=${qid}`,
      { json: true, retries: 2, headers: WIKI_HEADERS },
    );
    const e = r.ok && r.json && r.json.entities && r.json.entities[qid];
    const claim = e && e.claims && e.claims.P856 && e.claims.P856[0];
    const v = claim && claim.mainsnak && claim.mainsnak.datavalue && claim.mainsnak.datavalue.value;
    return siteOf(v || '');
  }

  /** A Wikipedia article whose title is this firm, or null: { title, qid, description }. */
  async function wikiFind(name, { fetch: fetchFn } = {}) {
    const r = await get(
      fetchFn,
      wikiUrl({
        generator: 'search',
        gsrsearch: name,
        gsrlimit: '5',
        prop: 'pageprops|description',
        ppprop: 'wikibase_item',
      }),
      { json: true, retries: 2, headers: WIKI_HEADERS },
    );
    const pages = (r.ok && r.json && r.json.query && r.json.query.pages) || [];
    const hit = pages
      .sort((a, b) => (a.index || 0) - (b.index || 0))
      .find((p) => sameFirm(p.title.replace(/\s*\([^)]*\)$/, ''), name));
    if (!hit) return null;
    const desc = String(hit.description || '');
    // An article about a person or a fund of the same name doesn't vouch for the firm.
    if (
      desc &&
      !/compan|firm|fund|manager|management|bank|investment|financial|trading|advis|capital|office|partnership|private equity/i.test(
        desc,
      )
    )
      return null;
    return { title: hit.title, qid: (hit.pageprops && hit.pageprops.wikibase_item) || null, description: desc };
  }

  /* ------------------------------------------------------- SEC adviser data */

  /** Is there an active SEC-registered adviser by this name? { name, crd, city, country } or null. */
  async function secFind(name, { fetch: fetchFn } = {}) {
    const r = await get(
      fetchFn,
      `https://api.adviserinfo.sec.gov/search/firm?query=${encodeURIComponent(name)}&nrows=5&start=0&wt=json`,
      { json: true, retries: 1 },
    );
    const hits = (r.ok && r.json && r.json.hits && r.json.hits.hits) || [];
    for (const h of hits) {
      const s = h && h._source;
      if (!s || !s.firm_name) continue;
      const names = [s.firm_name, ...(s.firm_other_names || [])];
      if (!names.some((n) => sameFirm(n, name))) continue;
      if (s.firm_ia_scope && !/active/i.test(s.firm_ia_scope)) continue;
      let city = '';
      let country = '';
      try {
        const a = JSON.parse(s.firm_ia_address_details || '{}').officeAddress || {};
        city = a.city || '';
        country = a.country || '';
      } catch (err) {
        // The address is optional.
      }
      return { name: s.firm_name, crd: s.firm_source_id || null, city, country };
    }
    return null;
  }

  /* --------------------------------------------------------- careers pages */

  // "Internal Communications" (Synthesia's blog) and "Work with an accountant" (FreeAgent's help centre) are not. A
  // link that only says "Hiring" (Alignment Research Center's) is one; "Hiring an IT administrator" (a blog post) isn't.
  // Other languages: Aixtron's "Karriere bei AIXTRON", 99minutos' /unete-al-equipo, Access Games' "採用情報",
  // 4Paradigm's "招贤纳士" ("採用" alone is also a product's "adoption", so only its recruiting phrases).
  const CAREER_LINK =
    /career|\bjobs?\b|join[- ]?(us|our|the team)|opportunit|work(ing)?[- ]with[- ]us|work(ing)?[- ](for|at)[- ]|working[- ]here|vacanc|recruit|graduate|early[- ]careers|students?\b|campus|\bintern(ship)?s?\b|life[- ]at|people[- ]and[- ]culture|join\b|open (roles|positions)|openings|positions|^\s*(we['’]?re |we are |now )?hiring[\s!.]*$|karriere|stellenangebot|offene stellen|carri[eè]re|recrut|rejoignez[- ]nous|nous rejoindre|offres d['’]emploi|\bempleos?\b|bolsa de trabajo|trabaja con nosotros|[úu]nete al equipo|vacantes?\b|trabalhe conosco|\bvagas\b|carreira|lavora con noi|werken bij|vacature|採用情報|新卒採用|中途採用|キャリア採用|求人|招聘|招贤|加入我们|채용/i;
  // Pages that are something else unless their link says careers (a blog post, a help article).
  const NOT_CAREER =
    /\/(people|team|our-team|leadership|fund|funds|news|insights|press|media|contact|legal|privacy|cookie|investor|portfolio|post|blog|hc|articles?)(\/|$)|\.(pdf|jpg|png|zip)$|^mailto:|^tel:|^javascript:/i;
  // Investment strategies and products whose names say "opportunities".
  const INVESTING_PATH =
    /(credit|equity|equities|fund|funds|strategy|strategies|investment|investments|what-we-do|market|markets|income|bond|bonds)[-/][^/]*opportunit|opportunit[^/]*[-/](fund|strateg|credit|equit)/i;
  // Never a careers page, whatever the link says: Synthesia's "Join" leads to community.synthesia.io/sign_up.
  const NEVER_CAREER = /(^|\/)(sign[_-]?up|sign[_-]?in|log[_-]?in|register)(\/|$|[?.#])/i;
  // A job board's "Powered by Teamtailor" leads to the vendor's own site.
  const NOT_CAREER_TEXT =
    /\bjoin (the|our) (community|newsletter|mailing list|wait-?list|beta|webinar|conversation)\b|\bpowered by\b/i;
  // A firm's subdomains that aren't about working there (support.freeagent.com, community.synthesia.io).
  const NOT_CAREER_HOST = /^(support|help|docs|community|status|shop|store)$/i;
  // Without the slash: a site that wants one redirects there, but Squarespace answers 404 for AgentCollect's
  // /careers/ and serves /careers (one key for the crawl, so only one of the two is ever asked for).
  const CAREER_PATHS = [
    '/careers',
    '/career',
    '/join-us',
    '/jobs',
    '/opportunities',
    '/students',
    '/early-careers',
    '/graduates',
    '/internships',
  ];
  // A careers site on a host of its own: careers.222.place, jobs.alemhealth.com, careers.abb.
  const CAREER_HOST = /^(careers?|jobs|karriere|join|talent|recruiting|work)\./i;
  // Words a link to another of the firm's sites must start with, and its address must carry: ACD Systems'
  // "Careers" → acdsee.com/en/about/careers/, AdHoc Studio's "CareersCareers" → careers.adhocla.com.
  const CAREER_LABEL =
    /^\s*(careers?|jobs\b|job openings|open (roles|positions)|vacancies|join (us|our team|the team)|work with us|we['’]?re hiring|karriere|stellenangebote|carri[eè]res?|empleos?|trabaja con nosotros|vagas|carreiras?|lavora con noi|werken bij|vacatures|採用情報|求人|招聘|招贤纳士|加入我们|채용)/i;
  const CAREER_ADDRESS = /career|\bjobs?\b|karriere|recruit|talent|join|vacanc|hiring|empleo|vagas|stellen/i;
  // A portfolio's job board isn't the firm's own careers page, nor are job sites and social networks.
  const NOT_AWAY = /portfolio|network/i;
  const NOT_AWAY_HOST = /(^|\.)(glassdoor\.[a-z.]+|indeed\.[a-z.]+|getro\.com|wellfound\.com|angel\.co)$/i;
  // A section of the home page that is the careers page (a one-page site): 22cans' "Jobs", Adrian Lee & Partners'
  // "CAREERS".
  const CAREER_HEADING =
    /^(careers?|jobs|join (us|our team|the team)|work with us|we['’]?re hiring|vacancies|open (roles|positions)|current openings|karriere|carri[eè]res|empleos?|trabaja con nosotros|vagas|carreiras|lavora con noi|werken bij|vacatures|採用情報|求人情報|招聘|加入我们|채용)[\s.!:]*$/i;
  // A sitemap's careers page: the last segment of a short path (360 ONE's /wealth/careers), never a post under it
  // nor a product's "work with us" (ams OSRAM's /products/full-service-foundry/work-with-us).
  const SITEMAP_CAREER =
    /^\/(?:[^/]+\/)?(careers?|jobs|join-us|joinus|join|vacancies|open-positions|hiring|karriere|carrieres|stellenangebote|empleos?|trabaja-con-nosotros|vagas|carreiras|recruit|recruitment|recrutement|early-careers|internships?|students|graduates?)(?:\.html?)?\/?$/i;
  // Hosts that belong to job boards rather than to the firm.
  const ATS_DOMAIN =
    /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|myworkdayjobs\.com|myworkdaysite\.com|smartrecruiters\.com|recruitee\.com|teamtailor\.com|personio\.(de|com)|bamboohr\.com|icims\.com|taleo\.net|successfactors\.(com|eu)|oraclecloud\.com|tal\.net|hibob\.com|pinpointhq\.com|jobvite\.com|rippling\.com|dayforcehcm\.com|beapplied\.com|eightfold\.ai|avature\.net|phenompeople\.com|jobs\.net|applytojob\.com|breezy\.hr|comeet\.(co|com)|workforcenow\.adp\.com|workatastartup\.com|mokahr\.com)$/i;

  /**
   * An href that is markup or a template, not an address: Marshall Wace's commented-out `<a href="--><!--">` (cut at
   * its ">", it reads "--") and its "Early Careers, https://www.mwam.com/join-us/early-careers, ", Improbable's script
   * template `<a href="${job.jobUrl}">`, Synthesia's `'<a href="' + jobUrlWithUtm + '">'`.
   */
  function junkHref(raw, u) {
    if (/[<>]|\$\{|\{\{|%7B|['"`]\s*\+|\+\s*['"`]/i.test(raw) || /.https?:\/\//i.test(raw.split(/[?#]/)[0]))
      return true;
    let last = u.pathname.split('/').filter(Boolean).pop() || '';
    try {
      last = decodeURIComponent(last);
    } catch (err) {
      // Left as it is.
    }
    return !!last && !/[\p{L}\p{N}]/u.test(last);
  }

  /** The page's links: [{ url, text }] (absolute, deduplicated). Regex-based so it also runs in a service worker. */
  function links(html, base) {
    const out = [];
    const seen = new Set();
    const re = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
    let m;
    while ((m = re.exec(String(html || '')))) {
      const href = (m[1].match(/\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i) || [])[0];
      if (!href) continue;
      const value = href.replace(/^href\s*=\s*/i, '');
      // An opening quote with no closing one: the tag was cut short at a ">" inside the address.
      if (/^["']/.test(value) && value.slice(-1) !== value[0]) continue;
      const raw = decode(value.replace(/^["']|["']$/g, ''));
      const u = parseUrl(raw, base);
      if (!u || !/^https?:$/.test(u.protocol) || junkHref(raw, u)) continue;
      u.hash = '';
      if (seen.has(u.href)) continue;
      seen.add(u.href);
      const text = textOf(m[2]).slice(0, 120);
      const title = (m[1].match(/\b(?:title|aria-label)\s*=\s*"([^"]*)"/i) || [])[1] || '';
      out.push({ url: u.href, text: text || decode(title) });
    }
    return out;
  }

  function decode(s) {
    return String(s || '')
      .replace(/&amp;/g, '&')
      .replace(/&#0?38;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#x2F;/gi, '/')
      .replace(/&#0?39;|&apos;/g, "'");
  }

  /** Plain text of an HTML fragment (jobpage's converter when it's loaded). */
  function textOf(html) {
    if (JTF.jobpage && JTF.jobpage.htmlToText) return JTF.jobpage.htmlToText(html).replace(/\s+/g, ' ').trim();
    return decode(String(html || '').replace(/<[^>]*>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Readable text of a whole page, one block per line (for programme sentences). */
  function pageText(html) {
    const body = String(html || '').replace(/<(nav|header|footer)\b[\s\S]*?<\/\1\s*>/gi, ' ');
    if (JTF.jobpage && JTF.jobpage.htmlToText) return JTF.jobpage.htmlToText(body);
    return decode(
      body
        .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
        .replace(/<\/?(p|div|li|h\d|br|section|tr)\b[^>]*>/gi, '\n')
        .replace(/<[^>]*>/g, ' '),
    );
  }

  /**
   * Links on the firm's own pages that lead to its careers pages, likeliest first. domain: the firm's domain, or
   * several (its registered one and the one its site moved to); its subdomains count, job boards too. away: also a
   * link to another of its sites that says careers in its words and its address (`away: true` on those).
   */
  function careerLinks(html, base, domain, { away = false } = {}) {
    const own = [].concat(domain || domainOf(base)).filter(Boolean);
    return links(html, base)
      .filter((l) => {
        const d = domainOf(l.url);
        const ats = ATS_DOMAIN.test(d);
        const u = parseUrl(l.url);
        const path = u.pathname + u.search;
        if (!own.includes(d) && !ats)
          return (
            away &&
            l.text.length <= 40 &&
            CAREER_LABEL.test(l.text) &&
            !NOT_AWAY.test(l.text) &&
            CAREER_ADDRESS.test(u.hostname.split('.')[0] + ' ' + u.pathname.replace(/[-_/]/g, ' ')) &&
            !SOCIAL.test(u.hostname) &&
            !NOT_AWAY_HOST.test(u.hostname) &&
            !NOT_CAREER.test(path) &&
            !NEVER_CAREER.test(path)
          );
        const sub = u.hostname.toLowerCase().slice(0, -d.length).replace(/\.$/, '');
        if (!ats && NOT_CAREER_HOST.test(sub.split('.')[0])) return false;
        // A board vendor's own site, not a board on it: careers.adhocla.com's logo link to
        // www.teamtailor.com/en/?utm_campaign=poweredby.
        if (
          ats &&
          /^(www)?$/.test(sub) &&
          (/poweredby|powered_by/i.test(u.search) || /^\/([a-z]{2}(-[a-z]{2})?\/?)?$/i.test(u.pathname))
        )
          return false;
        if (NEVER_CAREER.test(path) || NOT_CAREER_TEXT.test(l.text)) return false;
        if (NOT_CAREER.test(path) && !CAREER_LINK.test(l.text)) return false;
        // A fund's "opportunities" is no careers page: TT International's /what-we-do/credit-opportunities/.
        if (INVESTING_PATH.test(path) && !/career|\bjobs?\b|vacanc|recruit|intern|graduate|join/i.test(l.text))
          return false;
        return CAREER_LINK.test(l.text) || CAREER_LINK.test(path.replace(/[-_/]/g, ' '));
      })
      .map((l) => {
        const t = (l.text + ' ' + l.url).toLowerCase();
        const d = domainOf(l.url);
        let w = 0;
        if (/\bintern(ship)?s?\b|student|graduate|campus|early/.test(t)) w += 3;
        if (/career|job|vacanc|opening|opportunit|position|join|karriere|carri[eè]re|stellen|recrut|empleo/.test(t))
          w += 2;
        if (ATS_DOMAIN.test(d)) w += 2;
        // The firm's own careers page first, the group's after it.
        if (!own.includes(d) && !ATS_DOMAIN.test(d)) return { ...l, weight: w - 1, away: true };
        return { ...l, weight: w };
      })
      .sort((a, b) => b.weight - a.weight);
  }

  // Job boards embedded in or linked from a careers page. Each gives { ats, slug, host?, site?, url }.
  const BOARD_PATTERNS = [
    [
      /(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/[\w/]+\?(?:[^"'\s<>]*?&(?:amp;)?)?for=)?([\w-]+)/gi,
      (m) => ({ ats: 'greenhouse', slug: m[1] }),
    ],
    [/boards-api\.greenhouse\.io\/v1\/boards\/([\w-]+)/gi, (m) => ({ ats: 'greenhouse', slug: m[1] })],
    [/jobs\.(eu\.)?lever\.co\/([\w.-]+)/gi, (m) => ({ ats: 'lever', slug: m[2], host: m[1] ? 'eu' : '' })],
    [/jobs\.ashbyhq\.com\/([\w.%-]+)/gi, (m) => ({ ats: 'ashby', slug: decodeURIComponent(m[1]) })],
    [
      /apply\.workable\.com\/(?:api\/v\d\/(?:widget\/)?accounts\/)?([\w-]+)/gi,
      (m) => ({ ats: 'workable', slug: m[1] }),
    ],
    [/\b([\w-]+)\.workable\.com/gi, (m) => ({ ats: 'workable', slug: m[1] })],
    [
      /\b([\w-]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([\w-]+)/g,
      (m) => ({ ats: 'workday', slug: m[1], host: `${m[1]}.${m[2]}.myworkdayjobs.com`, site: m[3] }),
    ],
    [
      /\b(wd\d+)\.myworkdaysite\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?recruiting\/([\w-]+)\/([\w-]+)/g,
      (m) => ({ ats: 'workday', slug: m[2], host: `${m[1]}.myworkdaysite.com`, site: m[3] }),
    ],
    [/(?:careers|jobs)\.smartrecruiters\.com\/([\w-]+)/gi, (m) => ({ ats: 'smartrecruiters', slug: m[1] })],
    [/\b([\w-]+)\.recruitee\.com/gi, (m) => ({ ats: 'recruitee', slug: m[1] })],
    [/\b([\w-]+)\.tal\.net/gi, (m) => ({ ats: 'oleeo', slug: m[1], host: `${m[1]}.tal.net` })],
    [/cdn\.phenompeople\.com\/CareerConnectResources\/(\w+)/gi, (m) => ({ ats: 'phenom', slug: m[1] })],
    [/\b([\w-]+)\.careers\.hibob\.com/gi, (m) => ({ ats: 'hibob', slug: m[1] })],
    [/\b([\w-]+)\.pinpointhq\.com/gi, (m) => ({ ats: 'pinpoint', slug: m[1] })],
    [/\b([\w-]+)\.teamtailor\.com/gi, (m) => ({ ats: 'teamtailor', slug: m[1] })],
    [
      /\b([\w-]+)\.jobs\.personio\.(de|com)/gi,
      (m) => ({ ats: 'personio', slug: m[1], host: `${m[1]}.jobs.personio.${m[2].toLowerCase()}` }),
    ],
    [/\b([\w-]+)\.bamboohr\.com\/(?:careers|jobs)/gi, (m) => ({ ats: 'bamboohr', slug: m[1] })],
    [/\b([\w-]+)\.icims\.com/gi, (m) => ({ ats: 'icims', slug: m[1] })],
    [/jobs\.jobvite\.com\/([\w-]+)/gi, (m) => ({ ats: 'jobvite', slug: m[1] })],
    [/\b([\w-]+)\.beapplied\.com/gi, (m) => ({ ats: 'applied', slug: m[1] })],
    [/\b([\w-]+)\.breezy\.hr/gi, (m) => ({ ats: 'breezy', slug: m[1] })],
    [/ats\.rippling\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?([\w-]+)/gi, (m) => ({ ats: 'rippling', slug: m[1] })],
  ];
  // Slugs that are parts of the boards' own addresses, not employers.
  const NOT_SLUG =
    /^(www|api|embed|jobs|boards|job-boards|apply|app|help|support|cdn|static|assets|careers|v\d|js|css|static\d*|images?|widget|accounts|login|signin|j|en|en-us|en-gb|static-assets)$/i;

  /** Job boards a page embeds or links to (deduplicated). */
  function detectBoards(html, pageUrl) {
    const s = String(html || '').replace(/\\\//g, '/');
    const out = [];
    const seen = new Set();
    for (const [re, make] of BOARD_PATTERNS) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(s))) {
        const b = make(m);
        if (!b.slug || NOT_SLUG.test(b.slug)) continue;
        const key = `${b.ats}:${b.slug.toLowerCase()}:${b.site || ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ ...b, url: pageUrl || null, found: 'linked' });
      }
    }
    // A firm-domain proxy of a Greenhouse board ("/careers/gh/?gh_jid=123") without the board's name.
    if (!out.some((b) => b.ats === 'greenhouse') && /[?&]gh_jid=\d+/.test(s))
      out.push({ ats: 'greenhouse', slug: null, url: pageUrl, found: 'linked' });
    // Phenom career sites list their jobs on the same host.
    for (const b of out) if (b.ats === 'phenom' && pageUrl) b.host = parseUrl(pageUrl).host;
    return out;
  }

  // Boards on the employer's own subdomain ({slug}.bamboohr.com), where a slug must be a host label.
  const SUBDOMAIN_ATS = /^(personio|bamboohr|pinpoint|breezy|teamtailor|icims|applied)$/;

  /** The request that lists a board's jobs. */
  function boardRequest(b) {
    if (!b || (!b.slug && b.ats !== 'phenom')) return null;
    if (SUBDOMAIN_ATS.test(b.ats) && !/^[a-z\d][\w-]*$/i.test(b.slug)) return null;
    const slug = encodeURIComponent(b.slug || '');
    switch (b.ats) {
      case 'personio': {
        // Personio's public XML feed, on .de or .com as the firm's link had it.
        const host = /^[\w-]+\.jobs\.personio\.(de|com)$/i.test(b.host || '') ? b.host : `${slug}.jobs.personio.de`;
        return { url: `https://${host}/xml`, json: false, headers: { Accept: 'application/xml,text/xml,*/*;q=0.8' } };
      }
      case 'bamboohr':
        return { url: `https://${slug}.bamboohr.com/careers/list`, json: true };
      case 'pinpoint':
        return { url: `https://${slug}.pinpointhq.com/postings.json`, json: true };
      case 'breezy':
        return { url: `https://${slug}.breezy.hr/json`, json: true };
      case 'rippling':
        return { url: `https://api.rippling.com/platform/api/ats/v1/board/${slug}/jobs`, json: true };
      case 'teamtailor':
        return { url: `https://${slug}.teamtailor.com/jobs`, json: false };
      case 'icims':
        // iCIMS lists its results in a frame (in_iframe=1); a search for each kind of student role.
        return {
          url: `https://${slug}.icims.com/jobs/search?ss=1&in_iframe=1&searchKeyword=intern`,
          json: false,
          searches: ['intern', 'graduate'],
          query: 'searchKeyword',
        };
      case 'jobvite':
        return { url: `https://jobs.jobvite.com/${slug}/jobs`, json: false };
      case 'applied':
        return { url: `https://${slug}.beapplied.com/`, json: false };
      case 'yc':
        return /^[\w-]+$/.test(b.slug)
          ? { url: 'https://www.ycombinator.com/companies/' + slug + '/jobs', json: false }
          : null;
      case 'greenhouse':
        return { url: `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`, json: true };
      case 'lever':
        return { url: `https://api.${b.host === 'eu' ? 'eu.' : ''}lever.co/v0/postings/${slug}?mode=json`, json: true };
      case 'ashby':
        return { url: `https://api.ashbyhq.com/posting-api/job-board/${slug}`, json: true };
      case 'workable':
        return { url: `https://apply.workable.com/api/v1/widget/accounts/${slug}`, json: true };
      case 'smartrecruiters':
        return { url: `https://api.smartrecruiters.com/v1/companies/${slug}/postings?limit=100`, json: true };
      case 'recruitee':
        return { url: `https://${slug}.recruitee.com/api/offers`, json: true };
      case 'workday':
        if (!b.host || !b.site) return null;
        return {
          url: `https://${b.host}/wday/cxs/${slug}/${encodeURIComponent(b.site)}/jobs`,
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: { appliedFacets: {}, limit: 20, offset: 0, searchText: '' },
          json: true,
          // Student roles hide among hundreds of jobs at bigger firms, so these searches go too.
          searches: ['intern', 'summer', 'graduate', 'analyst'],
        };
      case 'phenom':
        if (!b.host) return null;
        return { url: `https://${b.host}${b.locale || ''}/search-results?keywords=intern`, json: false };
      case 'oleeo':
        return b.url && /tal\.net/.test(b.url) ? { url: b.url, json: false } : null;
      default:
        return null;
    }
  }

  /** Each request a board needs: one, or one per search (Workday's in the body, iCIMS's in the address). */
  function boardRequests(req) {
    if (!req || !req.searches) return req ? [req] : [];
    return req.searches.map((searchText) => {
      if (req.body) return { ...req, body: { ...req.body, searchText } };
      const u = parseUrl(req.url);
      u.searchParams.set(req.query, searchText);
      return { ...req, url: u.href };
    });
  }

  /** The board's own name for its company, when the API says (for checking a guessed slug). */
  function boardName(b, json) {
    if (!json) return '';
    if (b.ats === 'workable') return json.name || '';
    if (b.ats === 'smartrecruiters') {
      const c = (json.content || [])[0];
      return (c && c.company && c.company.name) || '';
    }
    if (b.ats === 'greenhouse') {
      const j = (json.jobs || [])[0];
      return (j && j.company_name) || '';
    }
    if (b.ats === 'recruitee') {
      const o = (json.offers || [])[0];
      return (o && o.company_name) || '';
    }
    return '';
  }

  /** Only this company's jobs on YC. The page also carries related jobs at other companies and sign-in links. */
  function ycPostings(b, res) {
    const data = String(res?.text || '').match(/\sdata-page="([^"]+)"/);
    if (!data || res.blocked) return null;
    try {
      const { props } = JSON.parse(decode(data[1]));
      if (props?.company?.slug !== b.slug || !Array.isArray(props.jobPostings)) return null;
      // A company can change names or move. Don't use a reassigned slug for a watched firm.
      if (b.site && domainOf(props.company.website) !== b.site) return null;
      const base = '/companies/' + b.slug + '/jobs/';
      return props.jobPostings.filter(
        (j) =>
          !j?.isIncomplete &&
          typeof j?.title === 'string' &&
          typeof j.url === 'string' &&
          j.url.startsWith(base) &&
          /^[\w-]+$/.test(j.url.slice(base.length)),
      );
    } catch {
      return null;
    }
  }

  /** An unreadable company page mustn't look like a successful check with no vacancies. */
  async function readBoard(b, request, fetchFn) {
    const options = b.ats === 'yc' ? { ...request, timeout: 12000, retries: 0 } : request;
    const r = await get(fetchFn, request.url, options);
    if (r.blocked) return { ok: false, error: 'board unavailable' };
    if (r.ok && b.ats === 'yc') {
      r.postings = ycPostings(b, r);
      if (!r.postings) return { ok: false, error: 'couldn’t read the YC jobs page' };
    } else if (r.ok && request.json && !Array.isArray(boardRows(b.ats, r.json))) {
      return { ok: false, error: 'unrecognised board response' };
    }
    return r;
  }

  /** JSON board APIs each have one list. A maintenance message is different from an empty list. */
  function boardRows(ats, json) {
    switch (ats) {
      case 'greenhouse':
      case 'ashby':
      case 'workable':
        return json?.jobs;
      case 'lever':
      case 'breezy':
        return json;
      case 'rippling':
        return Array.isArray(json) ? json : json?.items;
      case 'smartrecruiters':
        return json?.content;
      case 'recruitee':
        return json?.offers;
      case 'workday':
        return json?.jobPostings;
      case 'bamboohr':
        return json?.result;
      case 'pinpoint':
        return json?.data;
      default:
        return [];
    }
  }

  const records = (items) => (Array.isArray(items) ? items.filter((item) => item && typeof item === 'object') : []);

  /** A Greenhouse job's own type from its custom fields ("Employment Type": "Summer Internship"), or ''. */
  function boardType(metadata) {
    for (const m of Array.isArray(metadata) ? metadata : []) {
      if (!m || !/type|level|category|program/i.test(m.name || '')) continue;
      const v = [].concat(m.value == null ? [] : m.value).join(', ');
      if (v) return v;
    }
    return '';
  }

  function parseBoard(b, res) {
    const rows = records(boardRows(b.ats, res?.json));
    const jobs = [];
    const add = (title, url, location, posted, type) => {
      if (typeof title !== 'string' || !title.trim() || typeof url !== 'string' || !url.trim()) return;
      jobs.push({
        title: String(title).replace(/\s+/g, ' ').trim().slice(0, 200),
        ...(type ? { type: String(type).replace(/\s+/g, ' ').trim().slice(0, 80) } : {}),
        url: String(url),
        location: String(location || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120),
        posted: posted ? String(posted).slice(0, 10) : null,
        ats: b.ats,
      });
    };
    switch (b.ats) {
      case 'yc':
        for (const j of res?.postings || ycPostings(b, res) || []) {
          // Even "General Application" can say "Any (new grads ok)". Keep the board link, count only roles.
          if (
            /\b((general|open|unsolicited|speculative) applications?|talent (pool|network)|expression of interest)\b/i.test(
              j.title,
            )
          )
            continue;
          const type = /^intern(ship)?$/i.test(j.type)
            ? 'Internship'
            : /^Any \(new grads ok\)$/i.test(j.minExperience)
              ? 'Any (new grads ok)'
              : '';
          add(j.title, 'https://www.ycombinator.com' + j.url, j.location, null, type);
        }
        break;
      case 'greenhouse':
        for (const j of rows)
          add(
            j.title,
            j.absolute_url,
            j.location && j.location.name,
            j.first_published || j.updated_at,
            boardType(j.metadata),
          );
        break;
      case 'lever':
        for (const j of rows)
          add(
            j.text,
            j.hostedUrl,
            j.categories && j.categories.location,
            j.createdAt && Number.isFinite(new Date(j.createdAt).getTime())
              ? new Date(j.createdAt).toISOString()
              : null,
            j.categories && j.categories.commitment,
          );
        break;
      case 'ashby':
        for (const j of rows)
          if (j.isListed !== false) add(j.title, j.jobUrl, j.location, j.publishedAt, j.employmentType);
        break;
      case 'workable':
        for (const j of rows)
          add(
            j.title,
            j.url || j.shortlink || (j.shortcode && `https://apply.workable.com/${b.slug}/j/${j.shortcode}/`),
            [j.city, j.country].filter(Boolean).join(', '),
            j.published_on || j.created_at,
          );
        break;
      case 'smartrecruiters':
        for (const j of rows)
          add(
            j.name,
            j.id && `https://jobs.smartrecruiters.com/${b.slug}/${j.id}`,
            j.location && [j.location.city, j.location.country].filter(Boolean).join(', '),
            j.releasedDate,
          );
        break;
      case 'recruitee':
        for (const j of rows) add(j.title, j.careers_url, j.location, j.published_at);
        break;
      case 'workday':
        for (const j of rows)
          add(
            j.title,
            j.externalPath
              ? `https://${b.host}/${/myworkdaysite/.test(b.host) ? `recruiting/${b.slug}/` : ''}${b.site}${j.externalPath}`
              : null,
            j.locationsText,
            null,
          );
        break;
      case 'phenom': {
        const ddo = phenomData(res && res.text);
        const list =
          (ddo && ddo.eagerLoadRefineSearch && ddo.eagerLoadRefineSearch.data && ddo.eagerLoadRefineSearch.data.jobs) ||
          [];
        for (const j of records(list)) {
          const url = j.applyUrl || (j.jobSeqNo && `https://${b.host}${b.locale || ''}/job/${j.jobSeqNo}`);
          add(j.title, url, [j.city, j.country].filter(Boolean).join(', '), j.postedDate);
        }
        break;
      }
      case 'oleeo':
        for (const l of links(res && res.text, res && res.url))
          if (/\/opp\/\d+/.test(l.url)) add(l.text, l.url, '', null);
        break;
      case 'personio': {
        const at = (parseUrl(res && res.url) || {}).host || '';
        const host = /\.jobs\.personio\.(de|com)$/i.test(at) ? at : `${b.slug}.jobs.personio.de`;
        for (const p of xmlBlocks(res && res.text, 'position')) {
          // A position's descriptions and other offices have <name> and <office> tags of their own.
          const own = p.replace(/<(jobDescriptions|additionalOffices)\b[\s\S]*?<\/\1\s*>/gi, ' ');
          const id = xmlTag(own, 'id');
          if (/^\d+$/.test(id))
            add(xmlTag(own, 'name'), `https://${host}/job/${id}`, xmlTag(own, 'office'), xmlTag(own, 'createdAt'));
        }
        break;
      }
      case 'bamboohr':
        for (const j of rows) {
          const loc = j.location || j.atsLocation || {};
          add(
            j.jobOpeningName,
            j.id != null && `https://${b.slug}.bamboohr.com/careers/${j.id}`,
            [loc.city, loc.state].filter(Boolean).join(', '),
            null,
          );
        }
        break;
      case 'pinpoint':
        for (const j of rows) {
          const u = j.url && parseUrl(j.url, `https://${b.slug}.pinpointhq.com/`);
          add(j.title, u && u.href, j.location && j.location.name, j.created_at);
        }
        break;
      case 'breezy':
        for (const j of rows) add(j.name, j.url, j.location && j.location.name, j.published_date);
        break;
      case 'rippling':
        for (const j of rows) add(j.name, j.url, j.workLocation && j.workLocation.label, null);
        break;
      case 'teamtailor':
        for (const l of boardLinks(res, /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?jobs\/\d+-[\w-]+\/?$/i))
          add(l.text, l.url, '', null);
        break;
      case 'icims':
        // A result's link carries the frame's query; the job's own address doesn't need it. "Title" is a hidden label.
        for (const l of boardLinks(res, /^\/jobs\/\d+\/.+\/job\/?$/))
          add(l.text.replace(/^(job )?title\b\s*:?\s*/i, ''), l.url.replace(/[?#].*$/, ''), '', null);
        break;
      case 'jobvite': {
        const own = new RegExp(`^/${String(b.slug).replace(/[^\w-]/g, '')}/job/[\\w-]+/?$`, 'i');
        for (const l of boardLinks(res, own)) add(l.text, l.url, '', null);
        break;
      }
      case 'applied':
        for (const l of boardLinks(res, /^\/apply\/[\w-]+\/?$/)) add(l.text, l.url, '', null);
        break;
      default:
        break;
    }
    return jobs;
  }

  /** The links on a board's HTML page whose path is a job's. */
  function boardLinks(res, pathRe) {
    return links(res && res.text, res && res.url).filter((l) => {
      const u = parseUrl(l.url);
      return u && pathRe.test(u.pathname) && l.text;
    });
  }

  /** Every <tag>…</tag> block of an XML document. */
  function xmlBlocks(xml, tag) {
    return [...String(xml || '').matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, 'gi'))].map(
      (m) => m[1],
    );
  }

  /** The text of the first <tag> in an XML fragment (CDATA unwrapped, entities decoded), or ''. */
  function xmlTag(xml, tag) {
    const m = String(xml || '').match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, 'i'));
    if (!m) return '';
    return decode(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Phenom career sites put their search results in `phApp.ddo = {…};`. */
  function phenomData(html) {
    const s = String(html || '');
    const i = s.indexOf('phApp.ddo');
    if (i < 0) return null;
    const start = s.indexOf('{', i);
    if (start < 0) return null;
    let depth = 0;
    let inStr = false;
    for (let j = start; j < s.length && j - start < 3e6; j++) {
      const c = s[j];
      if (inStr) {
        if (c === '\\') j++;
        else if (c === '"') inStr = false;
      } else if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        try {
          return JSON.parse(s.slice(start, j + 1));
        } catch (err) {
          return null;
        }
      }
    }
    return null;
  }

  /** Board slugs worth trying for a firm whose site doesn't say ("GSA Capital" → gsacapital, gsa-capital…). */
  function guessSlugs(firm) {
    const full = normName(firm.name);
    const core = coreName(firm.name);
    const words = full.split(' ').filter(Boolean);
    const out = [words.join(''), words.join('-')];
    // "GSA Capital Partners" → gsacapital: boards are often named without the last word or two.
    for (let k = words.length - 1; k >= 2; k--) out.push(words.slice(0, k).join(''));
    out.push(core.replace(/ /g, ''), (firm.domain || '').split('.')[0]);
    // A guess shorter than 5 letters is somebody else's board more often than not ("gsa", "man").
    return [...new Set(out)].filter((s) => s && s.length >= 5).slice(0, 5);
  }

  const TECH_TAGS = Object.values(NICHES).flatMap((n) => (n.group === 'tech' ? n.tags : []));

  /**
   * Websites worth trying for a firm with none on record, 3 at most: "Robey Warshaw" → www.robeywarshaw.com, then
   * .co.uk for a British firm and .ai or .io for a tech one.
   */
  function guessSites(firm) {
    const name = normName(firm.name).replace(/ /g, '');
    if (name.length < 5 || !/^[a-z\d]+$/.test(name)) return [];
    const tech = (firm.tags || []).some((t) => TECH_TAGS.includes(t));
    return ['com', firm.country === 'GB' && 'co.uk', tech && 'ai', tech && 'io']
      .filter(Boolean)
      .slice(0, 3)
      .map((tld) => `https://www.${name}.${tld}`);
  }

  // Boards that answer for any name, so a guess there proves nothing.
  const GUESSABLE = ['greenhouse', 'lever', 'ashby', 'workable'];

  /**
   * Does a board (reached by guessing its slug) belong to the firm? Without a name to compare, the slug must spell
   * the whole name (not just its first word) or the firm's domain (Wayve, wayve.ai: Ashby's "wayve"), in five
   * letters or more: three or four are somebody else's as often as not ("gsa", "man").
   */
  function boardIsFirm(b, res, firm) {
    const name = boardName(b, res && res.json);
    if (name) return sameFirm(name, firm.name) || (firm.aliases || []).some((a) => sameFirm(name, a));
    const slug = String(b.slug || '')
      .toLowerCase()
      .replace(/[-_]/g, '');
    if (slug.length < 5) return false;
    const label = domainOf(firm.domain || firm.site || '').split('.')[0];
    return (
      slug === normName(firm.name).replace(/ /g, '') ||
      slug === U.normalize(firm.name).replace(/ /g, '') ||
      slug === label.replace(/-/g, '')
    );
  }

  /* ------------------------------------------------------ programme pages */

  const MONTHS =
    'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
  const DATE = new RegExp(
    `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTHS})\\.?(?:,?\\s+(20\\d\\d))?\\b|\\b(${MONTHS})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d\\d))?\\b`,
    'i',
  );
  const DEADLINE =
    /\b(deadline|closing date|closes?|apply by|applications? (close|due|must be received)|by (mon|tues|wednes|thurs|fri|satur|sun)day|no later than|submit[^.]{0,80}\bby\b)/i;
  const PROGRAMME =
    /\b(intern(ship)?s?|summer (analyst|associate|programme|program)|off[- ]cycle|insight (day|week|programme|program)|spring (week|programme|program)|graduate (programme|program|scheme|role)|placement)\b/i;

  /** A deadline in a sentence as YYYY-MM-DD (the next such date after `now` when no year is given), or null. */
  function deadlineIn(sentence, now) {
    const m = String(sentence).match(DATE);
    if (!m) return null;
    const day = +(m[1] || m[5]);
    const monName = (m[2] || m[4]).slice(0, 3).toLowerCase();
    const month = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(monName) / 3 + 1;
    if (!month || day < 1 || day > 31) return null;
    let year = +(m[3] || m[6]) || 0;
    const today = new Date(now);
    if (!year) {
      year = today.getFullYear();
      if (
        new Date(Date.UTC(year, month - 1, day)) <
        new Date(Date.UTC(year, today.getMonth(), today.getDate()) - 864e5 * 30)
      )
        year++;
    }
    return `${year}-${U.pad2(month)}-${U.pad2(day)}`;
  }

  /**
   * What a plain careers page says about student programmes (for firms without a job board, like a
   * "2027 Summer Internship Programme… email your CV by Friday 6th November" page): sentences that name a
   * programme and either a current or next year or a deadline. [{ text, deadline, year }]
   */
  function programmesFromText(text, now = Date.now()) {
    const year = new Date(now).getFullYear();
    const sentences = String(text || '')
      .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9“"])|\s•\s/)
      .map((x) => x.replace(/\s+/g, ' ').replace(/^•\s*/, ''));
    const out = [];
    const seen = new Set();
    for (const raw of sentences) {
      const s = raw.trim();
      if (s.length < 20 || s.length > 400 || !PROGRAMME.test(s)) continue;
      if (
        /\binternal\b|\binternational\b/i.test(s) &&
        !/\bintern(ship)?s?\b/i.test(s.replace(/internal|international/gi, ''))
      )
        continue;
      const years = (s.match(/\b20\d\d\b/g) || []).map(Number);
      const current = years.some((y) => y >= year && y <= year + 2);
      const deadline = DEADLINE.test(s) ? deadlineIn(s, now) : null;
      const past = years.length && years.every((y) => y < year);
      if (past || !(current || deadline)) continue;
      const key = s.toLowerCase().slice(0, 80);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ text: s, deadline, year: years.find((y) => y >= year) || null });
    }
    // "Send your CV to … by Friday 6th November" rarely names the programme, but it is the deadline for it.
    if (out.length && !out.some((p) => p.deadline)) {
      for (const raw of sentences) {
        const s = raw.trim();
        if (s.length > 400 || !DEADLINE.test(s)) continue;
        const deadline = deadlineIn(s, now);
        if (deadline && deadline >= new Date(now).toISOString().slice(0, 10)) {
          out.unshift({ text: s, deadline, year: +deadline.slice(0, 4) });
          break;
        }
      }
    }
    return out.slice(0, 8);
  }

  // A named student programme: "Technology Internship Programme", "The HBK Summer Intern Experience", "our intern
  // class of 2022", "Business Operations Graduate Programme", "spring weeks", "a placement year".
  const NAMED_PROGRAMME =
    /\b(intern(ship)?s?|summer (analyst|associate|intern(ship)?)s?|off[- ]cycle( intern(ship)?s?)?|graduate|early[- ]careers?|(industrial )?placement|apprenticeship)\s+(programmes?|programs?|schemes?|class(es)?|experiences?|cohorts?)\b|\b(insight|spring) (weeks?|days?|programmes?|programs?)\b|\bplacement years?\b|\byear in industry\b/i;
  // The firm saying it runs one: "At Marshall Wace, we annually offer a range of internship programmes", "We host a
  // 12 week immersive paid internship program" (HBK).
  const WE_OFFER =
    /\bwe( \w+)? (offer|run|host|hold|operate)s?\b[^.!?]{0,80}?\b(intern(ship)?s?|summer (analyst|associate)s?|graduate (programme|program|scheme)s?|early[- ]careers? (programme|program)s?|placements?|insight (days?|weeks?)|spring weeks?)\b/i;
  const INTERNS_DO =
    /\binterns (work|join|spend|gain|receive|rotate|take part|participate|will|are (paired|given|assigned|placed))\b/i;
  // "We do not currently offer internships", "no internships at this time", "not currently recruiting".
  const NEGATIVE =
    /\b(do(es)?n['’]?t|do(es)? not|cannot|can['’]t|won['’]t|will not|are not|aren['’]t|is not|isn['’]t|no longer)\b[^.!?]{0,40}\b(offer|run|host|have|hire|hiring|accept|accepting|recruit|recruiting|take|taking|available|open)|\bno (current |open |available )?(internships?|interns|placements?|graduate|vacancies|openings|programmes?|programs?|positions?)\b|\bnot (currently |presently )?(hiring|accepting|recruiting|offering|running|available)\b/i;
  const BOILERPLATE =
    /\bcookies?\b|privacy|consent|gdpr|terms (of use|and conditions)|copyright|©|all rights reserved|registered (in|office|number|with)|regulated by|authori[sz]ed (and regulated )?by|disclaimer/i;
  // A testimonial ("I interned on the Strategy team", "my internship") is one person's summer, not the programme.
  const FIRST_PERSON = /(^|\s)I(\s|['’](m|ve|d|ll)\b)|\b(my|me|myself)\b/;

  /** A sentence or heading's weight as evidence of the firm's own student programme (0: none). */
  function mentionWeight(s, heading) {
    const t = s.replace(/\b(internal|international|internet)\w*/gi, ' ');
    if (/\?$/.test(s) || BOILERPLATE.test(s) || NEGATIVE.test(s) || FIRST_PERSON.test(s)) return 0;
    if (WE_OFFER.test(t)) return 3;
    const m = NAMED_PROGRAMME.exec(t);
    // In a sentence, the programme must be someone's ("our", "the", "Marshall Wace's"), not internships in general.
    if (
      m &&
      (heading || /\b(our|the|an?|its|this|these|[\w&]+['’]s)\s+([^\s.!?]+\s+){0,5}$/i.test(t.slice(0, m.index)))
    )
      return 2;
    return INTERNS_DO.test(t) ? 1 : 0;
  }

  /** 'insight', 'internship' or 'graduate': what kind of programme a mention describes. */
  function mentionKind(s) {
    const t = s.replace(/\b(internal|international|internet)\w*/gi, ' ');
    if (/\b(insight|spring) (weeks?|days?|programmes?|programs?)\b/i.test(t)) return 'insight';
    if (/\bintern|summer (analyst|associate)|off[- ]cycle|placement|year in industry|apprentice/i.test(t))
      return 'internship';
    return 'graduate';
  }

  /** Text cut to `max` characters at a word, with an ellipsis. */
  function clip(s, max) {
    return s.length <= max ? s : s.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
  }

  /**
   * What a careers page says about the firm's own student programmes when it gives no date (HBK's "The HBK Summer
   * Intern Experience", "Shray joined our intern class of 2022"; Marshall Wace's "we annually offer a range of
   * internship programmes"): up to 4 sentences or headings (a heading with the sentence under it), the strongest
   * evidence first chosen, in page order. Leaves out what programmesFromText() finds (dated), negatives ("we do not
   * currently offer internships"), testimonials and cookie text. [{ text, kind: 'internship'|'graduate'|'insight' }]
   */
  function mentionsFromText(text, now = Date.now()) {
    const units = [];
    String(text || '')
      .split('\n')
      .filter((line) => line.trim())
      .forEach((line, n) => {
        const parts = line
          .split(/(?<=[.!?])\s+(?=[A-Z0-9“"])|\s•\s/)
          .map((x) =>
            x
              .replace(/\s+/g, ' ')
              .replace(/^\s*•\s*/, '')
              .trim(),
          )
          .filter(Boolean);
        parts.forEach((s, k) => {
          // A heading: a short line of its own without a full stop ("Technology Internship Programme").
          const heading = parts.length === 1 && s.length <= 90 && !/[.!?:;,]$/.test(s) && s.split(' ').length <= 12;
          units.push({ s, heading, line: n, first: k === 0 });
        });
      });
    const dated = programmesFromText(text, now).map((p) => U.normalize(p.text));
    const out = [];
    const seen = new Set();
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (u.s.length < 15 || u.s.length > 400) continue;
      let weight = mentionWeight(u.s, u.heading);
      if (!weight) continue;
      let s = u.s;
      // A heading takes the sentence under it: "Technology Internship Programme — Find out more about our
      // Technology Internship available in London, New York, Singapore and Hong Kong."
      const next = units[i + 1];
      if (u.heading && next && next.line === u.line + 1 && next.first && !next.heading && next.s.length <= 250) {
        // "Summer Internship Programme — We don't run an internship programme this year." is none.
        if (NEGATIVE.test(next.s)) continue;
        if (!BOILERPLATE.test(next.s) && !FIRST_PERSON.test(next.s)) {
          weight = Math.max(weight, mentionWeight(next.s, false));
          s = `${s} — ${next.s}`;
          i++;
        }
      }
      const norm = U.normalize(s);
      if (dated.some((d) => d && (norm.includes(d) || d.includes(norm)))) continue;
      const key = U.normalize(u.heading ? u.s : s).slice(0, 80);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ text: clip(s, 300), kind: mentionKind(s), weight, at: out.length });
    }
    return out
      .sort((a, b) => b.weight - a.weight || a.at - b.at)
      .slice(0, 4)
      .sort((a, b) => a.at - b.at)
      .map(({ text: t, kind }) => ({ text: t, kind }));
  }

  /** An address Cloudflare hid ("/cdn-cgi/l/email-protection#…", data-cfemail): the first byte XORs the rest. */
  function cfEmail(hex) {
    const key = parseInt(hex.slice(0, 2), 16);
    let e = '';
    for (let i = 2; i + 1 < hex.length; i += 2) e += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
    return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e) ? e.toLowerCase() : '';
  }

  /** Addresses for applying by email, Cloudflare's hidden ones decoded ("/cdn-cgi/l/email-protection#…"). */
  function emails(html) {
    const out = new Set();
    const s = String(html || '');
    for (const m of decode(s).matchAll(/mailto:([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/gi)) out.add(m[1].toLowerCase());
    for (const m of s.matchAll(/(?:data-cfemail="|email-protection#)([\da-f]{8,})/gi)) {
      const e = cfEmail(m[1]);
      if (e) out.add(e);
    }
    return [...out]
      .filter((e) => /career|recruit|job|grad|intern|hr|people|talent|student|apply|join/i.test(e))
      .slice(0, 3);
  }

  /** Does a page look like this firm's, not a parked domain or someone else's? */
  function pageIsFirm(html, firm) {
    const s = String(html || '');
    if (s.length < 300) return false;
    if (
      /domain (is )?for sale|buy this domain|parked (free|domain)|this domain may be for sale|sedoparking|hugedomains/i.test(
        s,
      )
    )
      return false;
    const title = textOf((s.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const head = normName(title + ' ' + textOf(s.slice(0, 200000)).slice(0, 20000));
    const core = coreName(firm.name);
    if (!core) return false;
    return core
      .split(' ')
      .every((w) => w.length < 2 || new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(head));
  }

  /** A page's title. */
  function titleOf(html) {
    return textOf((String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  }

  /** Is a section of the home page (not its menu or footer) headed as the careers page? 22cans' "Jobs". */
  function careersSection(html) {
    const body = String(html || '').replace(/<(nav|header|footer)\b[\s\S]*?<\/\1\s*>/gi, ' ');
    for (const m of body.matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]\s*>/gi))
      if (CAREER_HEADING.test(textOf(m[1]))) return true;
    return false;
  }

  /**
   * Does a page reached by guessing a host read as careers (its title or headings, or the words on it)? A careers.
   * subdomain can be anything: careers.agentcollect.com is a "Secure payment" page.
   */
  function looksLikeCareers(html) {
    const heads = [...String(html || '').matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]\s*>/gi)].map((m) => textOf(m[1]));
    if ([titleOf(html), ...heads].some((t) => t.length <= 80 && CAREER_LINK.test(t))) return true;
    return (
      (textOf(html).match(/career|\bjobs?\b|vacanc|hiring|open (roles|positions)|join (us|our team)/gi) || []).length >=
      2
    );
  }

  /**
   * Careers pages a site's sitemap lists (from a sitemap index, the child with its pages, else its first), shortest
   * first: 360 ONE links /wealth/careers from no page but its sitemap. Two requests at most.
   */
  async function sitemapCareers(fetchFn, origin, own) {
    const locs = (xml) =>
      [...String(xml || '').matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/gi)].map((m) => decode(m[1]));
    const mine = (u) => {
      const p = parseUrl(u);
      return p && /^https?:$/.test(p.protocol) && own.includes(domainOf(p.hostname)) ? p : null;
    };
    let r = await get(fetchFn, origin + '/sitemap.xml', { retries: 0, timeout: 12000 });
    if (!r.ok) return [];
    if (/<sitemapindex\b/i.test(r.text)) {
      const kids = locs(r.text).filter(mine);
      const kid = kids.find((u) => /page/i.test(u)) || kids[0];
      if (!kid) return [];
      r = await get(fetchFn, kid, { retries: 0, timeout: 12000 });
      if (!r.ok) return [];
    }
    const out = [];
    for (const u of locs(r.text)) {
      const p = mine(u);
      if (p && SITEMAP_CAREER.test(p.pathname) && !out.some((x) => pageKey(x) === pageKey(p.href))) out.push(p.href);
    }
    return out.sort((a, b) => a.length - b.length).slice(0, 2);
  }

  /**
   * Everything the firm's careers pages show for students: boards found on its site (or guessed and proved to
   * be its), the student roles on them, and programme sentences on plain pages.
   * status: 'roles' (student roles open) · 'programme' (a programme page, no board) · 'described' (a page
   * describes a student programme but gives no date: `mentions`) · 'board' (a board, no student roles now) · 'page'
   * (a careers page, nothing for students) · 'none' (no careers page found) · 'blocked' (the site turns robots
   * away) · 'unreachable'.
   */
  async function careers(
    firm,
    {
      fetch: fetchFn,
      now = Date.now(),
      guess = true,
      all = false,
      boards: knownBoards = [],
      pages: knownPages = [],
    } = {},
  ) {
    const log = [];
    const result = {
      status: 'none',
      site: firm.site || '',
      pages: [],
      boards: [],
      roles: [],
      other: 0,
      programmes: [],
      mentions: [],
      emails: [],
      texts: [],
      log,
    };
    let site = firm.site;
    if (!site && firm.qid) site = await wikidataSite(firm.qid, { fetch: fetchFn });
    // No website on record (Robey Warshaw): its name as an address, kept only when the page there names the firm.
    let guessedHome = null;
    if (!site && guess) {
      for (const url of guessSites(firm)) {
        const r = await get(fetchFn, url + '/', { retries: 0, timeout: 12000 });
        if (!r.ok || r.blocked || !pageIsFirm(r.text, firm)) continue;
        site = siteOf(r.url) || url;
        guessedHome = r;
        log.push({ url: r.url, outcome: 'guessed site' });
        break;
      }
    }
    result.site = site || '';
    const boards = [];
    const addBoards = (list) => {
      for (const b of list) {
        // A Phenom site is one board, however many of its resources a page loads.
        const same = (x) =>
          x.ats === b.ats && (b.ats === 'phenom' || (x.slug === b.slug && (x.site || '') === (b.site || '')));
        if (!boards.some(same)) boards.push(b);
      }
    };
    // Boards and pages known already (a Hacker News post's links) count as found on the firm's site.
    addBoards(givenBoards([...(knownBoards || []), ...(firm.boards || [])], firm));
    const given = [...(knownPages || []), ...(firm.pages || [])].map((p) => siteUrl(p)).filter(Boolean);
    const pageTexts = [];
    const visited = new Set();
    const queue = [...new Set(given)];
    // Addresses tried on the off chance (/careers/, /internships/), as against those a page links to: Marshall Wace
    // links /join-us/internships/, which is no guess.
    const guesses = new Set();
    // A Hacker News firm's site is worked out from its post, not registered: when its home page doesn't name the
    // firm, nothing on that site is the firm's (Zephyr Labs "featured in the NYT" isn't hiring at nytimes.com).
    let foreign = false;
    // The firm's own domains: links elsewhere aren't followed, nor pages that land elsewhere read (Speech Graphics'
    // "Careers Handbook" redirects to a PDF on static1.squarespace.com), whatever host a page itself is on.
    const own = [firm.domain, domainOf(site), ...given.map(domainOf)].filter(Boolean);
    // Careers sites of the firm's group that its home page links to (Acres' acrescap.com/careers/): read wherever
    // they land.
    const away = new Set();
    // Hosts tried on the off chance (careers.222.place): kept only when the page there reads as careers.
    const hostGuesses = new Set();
    let home = null;
    if (site) {
      home = guessedHome || (await get(fetchFn, site + '/'));
      // Some firms only answer on www. (or only without it).
      if (!home.ok && !home.blocked) {
        const u = parseUrl(site);
        const other = u.hostname.startsWith('www.') ? u.hostname.slice(4) : 'www.' + u.hostname;
        const again = await get(fetchFn, `https://${other}/`, { retries: 0 });
        if (again.ok) home = again;
      }
      // A bot wall a browser gets through (Cloudflare's "Just a moment…" for AGW Capital, CloudFront's "Request
      // blocked" for 2K) is no sign the site is gone.
      if (!home.ok && /^(401|403|429)$/.test(String(home.status))) home = { ...home, blocked: true };
      // A site whose https is broken but that answers on http (Access Games' accessgames.co.jp), when it names the
      // firm there.
      if (!home.ok && !home.blocked && (!home.status || home.status >= 500)) {
        const plain = await get(fetchFn, site.replace(/^https:/, 'http:') + '/', { retries: 0, timeout: 12000 });
        if (plain.ok && pageIsFirm(plain.text, firm)) home = plain;
      }
      if (!guessedHome)
        log.push({
          url: site + '/',
          outcome: home.ok ? 'home page' : home.blocked ? 'blocked' : `failed: ${home.status || home.error}`,
        });
      if (home.blocked) result.status = 'blocked';
      else if (!home.ok) result.status = 'unreachable';
      if (home.ok) {
        const named = pageIsFirm(home.text, firm);
        if (!named) log.push({ url: home.url, outcome: 'doesn’t name the firm' });
        foreign = !named && firm.source === 'hn';
        if (!foreign) {
          // A site that moved (its old address redirects to the new) is the firm's under its new domain too.
          own.push(domainOf(home.url));
          addBoards(detectBoards(home.text, home.url));
          // The group's careers site only from a home page that names the firm (not an ISP's for ABA Games).
          for (const l of careerLinks(home.text, home.url, own, { away: named })) {
            queue.push(l.url);
            if (l.away) away.add(l.url);
          }
        }
      }
      // Sites without a careers link (or a menu built by script) usually still have /careers/.
      if (!foreign && (home.ok || home.status === 404)) {
        const origin = parseUrl(home.url || site).origin;
        for (const url of CAREER_PATHS.map((p) => origin + p).filter((u) => !queue.includes(u))) {
          queue.push(url);
          guesses.add(url);
        }
      }
    }
    // The home page's own address, as a guess that lands back on it is compared.
    const bare = (x) => {
      const u = parseUrl(x);
      return u ? (u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/+$/, '')).toLowerCase() : '';
    };
    const homeAt = home && home.ok ? bare(home.url) : '';
    /** A careers page found: its boards, addresses and text. */
    const keep = (r, outcome = 'careers page') => {
      log.push({ url: r.url, outcome });
      result.pages.push(r.url);
      addBoards(detectBoards(r.text, r.url));
      result.emails.push(...emails(r.text));
      const text = pageText(r.text);
      pageTexts.push(text);
      // What the page says, for the AI to read when there are no roles to show (a few pages, each clipped).
      if (result.texts.length < 3) result.texts.push({ url: r.url, text: tidyText(text).slice(0, 8000) });
    };
    let fetched = 0;
    const turnedAway = [];
    const crawl = async (limit) => {
      while (queue.length && fetched < limit) {
        const url = queue.shift();
        const key = pageKey(url);
        const guessed = guesses.has(url);
        // Guessed paths only until one answers.
        if (visited.has(key) || (guessed && result.pages.length)) continue;
        visited.add(key);
        // A link to a job board names the board: no need to load it.
        const linked = detectBoards(url, url).filter((b) => boardRequest(b));
        if (ATS_DOMAIN.test(domainOf(url)) && linked.length) {
          addBoards(linked);
          continue;
        }
        fetched++;
        const r = await get(fetchFn, url, { retries: 0, timeout: 15000 });
        if (!r.ok || r.blocked) {
          if (!guessed) log.push({ url, outcome: r.blocked ? 'blocked' : `failed: ${r.status || r.error}` });
          // A careers page its own site links to that won't load for a robot (Don't Nod's /en/careers/ answers 500
          // to a script, never to a browser): the site turns robots away, it isn't without one.
          if (!guessed && (r.blocked || /^(401|403|429|5\d\d)$/.test(String(r.status)))) turnedAway.push(url);
          continue;
        }
        const at = parseUrl(r.url);
        // A guessed path that lands back on the home page (or on the root of a host that isn't a careers site) isn't
        // a careers page, and nor is one that doesn't name the firm or says next to nothing without a title that
        // says careers: brookam.com/careers/ is a 114-byte redirect to a parking page; jobs.alemhealth.com, "Jobs at
        // AlemHealth", is a board drawn by script.
        if (
          guessed &&
          (!at || bare(r.url) === homeAt || (!at.pathname.replace(/\/+$/, '') && !CAREER_HOST.test(at.hostname)))
        )
          continue;
        if (
          guessed &&
          ((textOf(r.text).length < 200 && !CAREER_LINK.test(titleOf(r.text))) || !pageIsFirm(r.text, firm))
        ) {
          log.push({ url: r.url, outcome: 'guessed page doesn’t name the firm, skipped' });
          continue;
        }
        if (hostGuesses.has(url) && !looksLikeCareers(r.text)) {
          log.push({ url: r.url, outcome: 'guessed host isn’t a careers page, skipped' });
          continue;
        }
        if (/^\s*%PDF/.test(r.text)) {
          log.push({ url: r.url, outcome: 'PDF, not read' });
          continue;
        }
        const landed = domainOf(r.url);
        // A page the firm's own post links is its own wherever it lands, and so is the group careers site its home
        // page links to or its /careers redirects to (ABB's careers.abb); any other stays on its site or a job board.
        // Only a whole careers host becomes one of the firm's sites: from Aqua's page on ycombinator.com, YC's other
        // companies' jobs are not Aqua's.
        const elsewhere = away.has(url) || (guessed && CAREER_HOST.test(at.hostname));
        if (given.includes(url) || (elsewhere && CAREER_HOST.test(at.hostname))) own.push(landed);
        else if (!elsewhere && !own.includes(landed) && !ATS_DOMAIN.test(landed)) {
          log.push({ url: r.url, outcome: 'not the firm’s site' });
          continue;
        }
        // A page read already, reached again by a redirect.
        const atKey = pageKey(r.url);
        if (atKey !== key && result.pages.some((p) => pageKey(p) === atKey)) continue;
        visited.add(atKey);
        keep(r);
        // One level deeper: "Students", "Internships", "Open positions" (not on a site that isn't the firm's: only
        // the pages its post links are read there).
        if (!foreign && !ATS_DOMAIN.test(landed) && own.includes(landed)) {
          for (const l of careerLinks(r.text, r.url, own).slice(0, 4)) {
            guesses.delete(l.url);
            if (!visited.has(pageKey(l.url))) queue.push(l.url);
          }
        }
      }
    };
    await crawl(6);
    // Still nothing: the careers pages the sitemap lists, then the careers. and jobs. hosts, a few requests more.
    if (homeAt && !foreign && !result.pages.length && !boards.some((b) => boardRequest(b))) {
      const origin = parseUrl(home.url).origin;
      const next = await sitemapCareers(fetchFn, origin, own);
      for (const sub of ['careers', 'jobs']) {
        const url = `https://${sub}.${domainOf(home.url)}/`;
        if (bare(url) === homeAt) continue;
        next.push(url);
        guesses.add(url);
        hostGuesses.add(url);
      }
      queue.unshift(...next);
      await crawl(fetched + 4);
    }
    // A one-page site whose careers section is on the home page itself (22cans' "Jobs", with jobs@22cans.com).
    if (homeAt && !foreign && !result.pages.length && !boards.length && careersSection(home.text)) {
      keep(home, 'careers section on the home page');
    }
    // Known pages that all failed, with no site or board to go on, mean the firm couldn't be reached.
    if (!site && given.length && !result.pages.length && !boards.length) result.status = 'unreachable';
    // Pages on a board's own host (careers.brevanhoward.com) are the board.
    for (const b of boards) {
      if (b.ats === 'phenom' && b.url) {
        const u = parseUrl(b.url);
        b.host = u.host;
        b.locale = (u.pathname.match(/^\/[a-z]{2}\/[a-z]{2}(?=\/|$)/) || [''])[0];
      }
      if (b.ats === 'oleeo' && b.url && !/tal\.net/.test(b.url)) {
        const page = result.pages.find(Boolean);
        b.url = page && /tal\.net/.test(page) ? page : `https://${b.host}/vx/candidate/jobboard/vacancy/1/adv/`;
      }
    }
    // Nothing on the site: try the boards most firms like these use, and keep a board only if it is the firm's.
    if (guess && !boards.some((b) => boardRequest(b))) {
      // Not by the domain of a site that isn't the firm's ("nytimes").
      const who = foreign ? { ...firm, domain: '', site: '' } : { ...firm, domain: firm.domain || domainOf(site) };
      for (const slug of guessSlugs(who)) {
        // Every board for the slug, so an empty account doesn't win over the one with the jobs (Wayve's are on
        // Ashby, not on an empty Workable "wayve").
        const found = [];
        for (const ats of GUESSABLE) {
          const b = { ats, slug, found: 'guessed' };
          const req = boardRequest(b);
          const r = await get(fetchFn, req.url, { json: true, retries: 0, timeout: 12000 });
          if (!r.ok || !r.json) continue;
          if (!boardIsFirm(b, r, who)) {
            log.push({ url: req.url, outcome: 'someone else’s board' });
            continue;
          }
          log.push({ url: req.url, outcome: `${ats} board (by name)` });
          b.cached = r;
          found.push(b);
        }
        const listing = found.filter((b) => parseBoard(b, b.cached).length);
        boards.push(...(listing.length ? listing : found.slice(0, 1)));
        if (found.length) break;
      }
    }
    // List each board that has an API.
    let jobs = [];
    let unreadYc = false;
    for (const b of boards) {
      const req = boardRequest(b);
      if (!req) continue;
      const responses = [];
      if (b.cached) responses.push(b.cached);
      else
        for (const one of boardRequests(req)) {
          const r = await readBoard(b, one, fetchFn);
          if (r.ok) responses.push(r);
          else if (!req.searches) log.push({ url: req.url, outcome: `board failed: ${r.status || r.error}` });
        }
      delete b.cached;
      if (b.ats === 'yc' && !responses.length) unreadYc = true;
      b.jobs = 0;
      for (const r of responses) {
        const list = parseBoard(b, r);
        b.jobs += list.length;
        jobs.push(...list);
      }
      if (responses.length) log.push({ url: req.url, outcome: `${b.ats}: ${b.jobs} job${b.jobs === 1 ? '' : 's'}` });
    }
    const seen = new Set();
    jobs = jobs.filter((j) => !seen.has(j.url) && seen.add(j.url));
    result.boards = boards.map(({ ats, slug, host, site: s, locale, url, found, jobs: n }) => ({
      ats,
      slug,
      host,
      site: s,
      locale,
      url,
      found,
      jobs: n,
    }));
    result.roles = jobs.map((j) => ({ ...j, kind: jobKind(j) })).filter((j) => all || j.kind);
    result.other = jobs.length - result.roles.filter((r) => r.kind).length;
    result.emails = [...new Set(result.emails)];
    result.programmes = programmesFromText(pageTexts.join(' \n '), now).map((p) => ({
      ...p,
      text: p.text.replace(/\[email(?:\s|&#160;|&nbsp;)+protected\]/gi, result.emails[0] || 'the address on the page'),
    }));
    // Undated: the programmes the pages describe ("we annually offer a range of internship programmes").
    result.mentions = mentionsFromText(pageTexts.join(' \n '), now);
    if (unreadYc) result.ycUnavailable = true;
    if (result.roles.length) result.status = 'roles';
    else if (result.programmes.length) result.status = 'programme';
    else if (result.mentions.length) result.status = 'described';
    else if (unreadYc) result.status = 'unread';
    else if (boards.length) result.status = 'board';
    else if (result.pages.length) result.status = 'page';
    else if (turnedAway.length && result.status === 'none') result.status = 'blocked';
    // With roles to show there is nothing for the AI to read.
    if (result.status === 'roles') result.texts = [];
    return result;
  }

  /** A page's text with its runs of spaces and blank lines closed up (for the AI, which pays by the word). */
  function tidyText(text) {
    return String(text || '')
      .replace(/[ \t\u00a0]+/g, ' ')
      .replace(/ *\n[\s]*/g, '\n')
      .trim();
  }

  /**
   * Boards known from elsewhere (a Hacker News post), kept when they can be listed and their host is a board's,
   * or the firm's own for a Phenom site: { ats, slug, host?, site?, url?, found }.
   */
  function givenBoards(list, firm) {
    const out = [];
    for (const raw of list || []) {
      if (!raw || !raw.ats) continue;
      const b = { ...raw, found: raw.found || 'linked' };
      const host = String(b.host || '');
      if (/^(workday|oleeo)$/.test(b.ats) && !ATS_DOMAIN.test(host)) continue;
      if (b.ats === 'phenom' && (!firm.domain || domainOf(host || b.url) !== firm.domain)) continue;
      if (b.ats === 'oleeo' && !b.url) b.url = `https://${host}/vx/candidate/jobboard/vacancy/1/adv/`;
      if (boardRequest(b) || b.ats === 'phenom') out.push(b);
    }
    return out;
  }

  /**
   * A page's address as the crawl tells pages apart: without its hash, a trailing slash, or a tracking or scrolling
   * query (FreeAgent's careers.freeagent.com/?scroll_to=js-careers-jobs-block is careers.freeagent.com/).
   */
  function pageKey(url) {
    const u = parseUrl(url);
    if (!u) return String(url || '').toLowerCase();
    for (const k of [...u.searchParams.keys()])
      if (/^(utm_\w*|scroll_to|ref|source)$/i.test(k)) u.searchParams.delete(k);
    const query = u.searchParams.toString();
    return (u.origin + u.pathname.replace(/\/+$/, '') + (query ? '?' + query : '')).toLowerCase();
  }

  /** An http(s) address from a string or { url }, or ''. */
  function siteUrl(p) {
    const u = parseUrl(typeof p === 'string' ? p : p && p.url);
    return u && /^https?:$/.test(u.protocol) ? u.href : '';
  }

  /* ------------------------------------------------------------ watchlist */

  /** A stable key for a role or programme, for telling new ones from ones already seen. */
  function itemKey(item) {
    if (item.url && item.title) return 'r:' + item.url.replace(/[?#].*$/, '').toLowerCase();
    return 'p:' + U.normalize(item.text || '').slice(0, 120);
  }

  /**
   * Re-check a watched firm. entry: { firm, boards, pages, seen: [key] }. The known boards and pages are
   * fetched directly (no crawl), so a check is a handful of requests. fresh: keys not in entry.seen.
   */
  async function check(entry, { fetch: fetchFn, now = Date.now() } = {}) {
    const firm = entry.firm;
    const known = (entry.boards || []).filter((b) => boardRequest(b));
    let res;
    if (known.length || (entry.pages || []).length) {
      res = { status: 'none', roles: [], programmes: [], mentions: [], log: [] };
      for (const b of known) {
        for (const one of boardRequests(boardRequest(b))) {
          const r = await readBoard(b, one, fetchFn);
          res.log.push({ url: one.url, outcome: r.ok ? 'ok' : `failed: ${r.status || r.error}` });
          if (r.ok)
            res.roles.push(
              ...parseBoard(b, r)
                .map((j) => ({ ...j, kind: jobKind(j) }))
                .filter((j) => j.kind),
            );
        }
      }
      const texts = [];
      for (const url of (entry.pages || []).slice(0, 3)) {
        const r = await get(fetchFn, url, { retries: 1 });
        res.log.push({ url, outcome: r.ok ? 'ok' : `failed: ${r.status || r.error}` });
        if (r.ok && !/^\s*%PDF/.test(r.text)) texts.push(pageText(r.text));
      }
      res.programmes = programmesFromText(texts.join(' \n '), now);
      // Shown, but not items: only roles and programmes are new or seen.
      res.mentions = mentionsFromText(texts.join(' \n '), now);
      if (res.log.every((l) => l.outcome !== 'ok')) res.status = 'unreachable';
      else if (res.roles.length) res.status = 'roles';
      else if (res.programmes.length) res.status = 'programme';
      else if (res.mentions.length) res.status = 'described';
      else res.status = 'quiet';
    } else {
      res = await careers(firm, { fetch: fetchFn, now });
    }
    const seenRole = new Set();
    res.roles = res.roles.filter((r) => !seenRole.has(r.url) && seenRole.add(r.url));
    const keys = [...res.roles.map(itemKey), ...res.programmes.map(itemKey)];
    const seen = new Set(entry.seen || []);
    // The first check sets the baseline: nothing is "new" on the day you start watching.
    const fresh = entry.seen ? keys.filter((k) => !seen.has(k)) : [];
    return { ...res, keys, fresh, checkedAt: now };
  }

  /**
   * What a check (`res`, from check()) changes in a watched firm's stored state: the new roles and programmes go first
   * in `fresh`, and what is listed now goes last in `seen`, so past its limit the oldest keys no longer listed make way,
   * never a role listed all along (which would come back as "new"). A check that couldn't reach the firm keeps what was
   * seen, so a site being down doesn't make everything "new" later.
   */
  function afterCheck(state, res, now) {
    const before = (state && state.fresh) || [];
    const added = [...res.roles, ...res.programmes]
      .filter((it) => res.fresh.includes(itemKey(it)) && !before.some((f) => itemKey(f) === itemKey(it)))
      .map((it) => ({ ...it, foundAt: now }));
    const listed = new Set(res.keys);
    const seen = (state && state.seen) || null;
    return {
      seen: res.status === 'unreachable' ? seen : [...(seen || []).filter((k) => !listed.has(k)), ...listed],
      fresh: [...added, ...before],
      checkedAt: res.checkedAt,
      status: res.status,
      roles: res.roles.length,
      programmes: res.programmes.length,
    };
  }

  /* ------------------------------------------------------------------ AI */

  // suggest()'s reply, as strict decoding takes it. (Written out: the Jobs page loads this file without letter.js.)
  const FIRMS_SCHEMA = {
    name: 'firms',
    schema: {
      type: 'object',
      properties: {
        firms: {
          type: 'array',
          items: {
            type: 'object',
            properties: Object.fromEntries(['name', 'website', 'city', 'why'].map((k) => [k, { type: 'string' }])),
            required: ['name', 'website', 'city', 'why'],
            additionalProperties: false,
          },
        },
      },
      required: ['firms'],
      additionalProperties: false,
    },
  };

  /**
   * Ask the AI for more firms like the query, then keep only those that check out: in the registry, or with
   * a website that names them plus an SEC registration or a Wikipedia article (for tech, a careers page will
   * do instead). angle: a sentence steering the search ("Prefer firms that take speculative applications by
   * email."). chat: (messages, options) → { json }. Returns { found: [{ firm, reasons, why }], rejected:
   * [{ name, why }] }.
   */
  async function suggest(chat, query, firms, { fetch: fetchFn, exclude = [], signal, max = 20, angle = '' } = {}) {
    const q = query || {};
    const niches = (q.niches || []).map((n) => (NICHES[n] ? NICHES[n].label : n)).join(', ') || 'finance';
    const place = (PLACES[q.place] || PLACES.any).label;
    const size = (SIZES[q.size] || SIZES.any).label;
    const seeds = (q.seedNames || []).join(', ');
    const tech = wantsTech(q.niches);
    const { json } = await chat(
      [
        {
          role: 'system',
          content:
            'You help a student find internships at reputable but low-profile firms: well-regarded, regulated, often decades old, but small and rarely advertised, in finance (think HBK, Lansdowne Partners, Egerton Capital, Robey Warshaw, not Goldman Sachs or Citadel) or tech (well-funded, profitable or long-established companies of 20–500 people, not FAANG or the unicorns everyone applies to). ' +
            'Only name firms you are confident exist today, with their real website domain. Never invent a firm or a domain; fewer, real names are better. ' +
            'Leave out household names and anyone listed in "already known". ' +
            'Reply with JSON only: {"firms":[{"name":"","website":"example.com","city":"","why":"under 15 words"}]}',
        },
        {
          role: 'user',
          content:
            `Kind of firm: ${niches}\nWhere: ${place}\nSize: ${size}\n` +
            (seeds ? `Similar to: ${seeds}\n` : '') +
            (q.text ? `Also: ${q.text}\n` : '') +
            `Already known (don't repeat): ${exclude.slice(0, 80).join('; ')}\n` +
            `Up to ${max} firms.` +
            (angle ? `\nFocus: ${String(angle).trim()}` : ''),
        },
      ],
      { json: true, schema: FIRMS_SCHEMA, effort: 'low', temperature: 0.3, maxTokens: 2500, signal },
    );
    const ideas = (json && Array.isArray(json.firms) ? json.firms : []).slice(0, max);
    const found = [];
    const rejected = [];
    await pool(ideas, 3, async (idea) => {
      const name = String((idea && idea.name) || '')
        .trim()
        .slice(0, 120);
      if (!name) return;
      const why = String(idea.why || '').slice(0, 160);
      const known = lookup(firms, idea.website) || lookup(firms, name);
      if (known) {
        found.push({ firm: known, reasons: ['In the registry'], why });
        return;
      }
      const v = await verify({ name, website: idea.website, city: idea.city }, { fetch: fetchFn, tech });
      if (v.firm) found.push({ firm: v.firm, reasons: v.reasons, why });
      else rejected.push({ name, why: v.why });
    });
    return { found, rejected };
  }

  /**
   * Prove a firm the registry doesn't know exists: its website must load and name it, and an independent
   * record (an active SEC registration or a Wikipedia article about a firm) must agree. A tech firm has no SEC
   * record, so with `tech` its own careers page or job board will do instead of an article. { firm, reasons }
   * or { why }.
   */
  async function verify(idea, { fetch: fetchFn, tech = false } = {}) {
    const site = siteOf(idea.website || '');
    const stub = {
      name: idea.name,
      aliases: [],
      domain: domainOf(site),
      site,
      cities: idea.city ? [idea.city] : [],
      country: '',
      tags: [],
    };
    const [home, sec, wiki] = await Promise.all([
      site ? get(fetchFn, site + '/', { retries: 1 }) : Promise.resolve(null),
      secFind(idea.name, { fetch: fetchFn }).catch(() => null),
      wikiFind(idea.name, { fetch: fetchFn }).catch(() => null),
    ]);
    const reasons = [];
    const siteOk = !!(home && home.ok && pageIsFirm(home.text, stub));
    if (siteOk) reasons.push(`${stub.domain} names the firm`);
    if (sec) reasons.push(`SEC-registered (${[sec.city, sec.country].filter(Boolean).join(', ') || 'active'})`);
    if (wiki) reasons.push('Wikipedia article');
    const hiring = tech && siteOk && !(sec || wiki) && (await hasCareers(home, stub, fetchFn));
    if (hiring) reasons.push('Has a careers page');
    let finalSite = siteOk ? site : '';
    if (!finalSite && wiki && wiki.qid) finalSite = await wikidataSite(wiki.qid, { fetch: fetchFn });
    if (!(sec || wiki || hiring))
      return {
        why:
          site && !siteOk
            ? `${stub.domain || 'its website'} doesn’t load or doesn’t name it, and no registry knows it`
            : tech
              ? 'no Wikipedia article or careers page found'
              : 'no SEC registration or Wikipedia article found',
      };
    if (!finalSite) return { why: 'no working website found' };
    if (!siteOk && finalSite) reasons.push('website from Wikidata');
    return {
      firm: {
        ...stub,
        id: sec && sec.crd ? 'crd:' + sec.crd : wiki && wiki.qid ? 'wd:' + wiki.qid : 'd:' + domainOf(finalSite),
        site: finalSite,
        domain: domainOf(finalSite),
        crd: (sec && sec.crd) || null,
        wiki: wiki ? wiki.title : null,
        qid: wiki ? wiki.qid : null,
        employees: null,
        aum: null,
        funds: null,
        source: 'ai',
        verified: reasons,
      },
      reasons,
    };
  }

  /** Does the firm's home page carry a job board, or link to a careers page that loads? */
  async function hasCareers(home, firm, fetchFn) {
    if (detectBoards(home.text, home.url).some((b) => boardRequest(b))) return true;
    for (const l of careerLinks(home.text, home.url, domainOf(home.url) || firm.domain).slice(0, 2)) {
      if (ATS_DOMAIN.test(domainOf(l.url))) {
        if (detectBoards(l.url, l.url).some((b) => boardRequest(b))) return true;
        continue;
      }
      const r = await get(fetchFn, l.url, { retries: 0, timeout: 15000 });
      // A careers link that lands back on the home page is a menu built by script, not a page.
      if (r.ok && !r.blocked && parseUrl(r.url) && parseUrl(r.url).pathname.replace(/\/+$/, '') !== '') return true;
    }
    return false;
  }

  const discover = {
    NICHE_GROUPS,
    NICHES,
    SIZES,
    PLACES,
    roleKind,
    jobKind,
    wantsTech,
    normName,
    coreName,
    sameFirm,
    domainOf,
    siteOf,
    firmFrom,
    loadFirms,
    lookup,
    standing,
    onList,
    placeMatch,
    search,
    similarTo,
    get,
    pool,
    intake,
    trackrBoards,
    readTrackr,
    trackrCompanies,
    wikiSimilar,
    wikiFind,
    links,
    decode,
    textOf,
    pageText,
    pageIsFirm,
    cfEmail,
    careerLinks,
    detectBoards,
    boardRequest,
    boardRequests,
    parseBoard,
    programmesFromText,
    mentionsFromText,
    deadlineIn,
    emails,
    careers,
    itemKey,
    check,
    afterCheck,
    suggest,
    verify,
  };
  JTF.discover = discover;
  if (typeof module === 'object' && module.exports) module.exports = discover;
})(typeof globalThis !== 'undefined' ? globalThis : this);
