/* Assemble one result set without mutating the registry, source caches or previous searches. */
const { discover: D, discoverSources: S, util } = globalThis.JTF;

export function searchFirms(registry, q, { tech, listed, portfolio, similar, hn, pending }) {
  const firms = portfolio ? S.withPortfolios(registry, portfolio.firms) : registry;
  const seeds = q.seedNames.map((n) => D.lookup(firms, n)).filter(Boolean);
  const results = D.search(firms, { ...q, seeds }, { trackr: listed });
  let note = '';
  if (similar?.length) mergeWiki(results, similar, q, firms, listed);
  if (pending.some((s) => s.startsWith('wiki:'))) note += ' Wikipedia results are still loading.';
  if (q.portfolios && !tech) note += ' Choose a Tech kind of firm to search YC and Seedcamp.';
  if (q.hn && !tech) note += ' Hacker News posts are tech: tick a Tech kind of firm to see them.';
  else if (q.hn) {
    const { count, answered } = addHn(results, hn, q, listed);
    if (!answered) note += ' Hacker News is unavailable.';
    else
      note += count
        ? ' ' + count + (count === 1 ? ' Hacker News post' : ' Hacker News posts') + ' among them.'
        : ' No Hacker News post fits this search.';
    if (hn && Date.now() - hn.at >= 12 * 3600e3) note += ' Showing earlier Hacker News results.';
  }
  return { results, note };
}

/** Wikipedia neighbours: registry firms get a reason and a boost; others join as Wikipedia-only firms. */
function mergeWiki(results, similar, q, firms, listed) {
  const byId = new Map(results.map((r) => [r.firm.id, r]));
  for (const s of similar) {
    if (s.shared.length < 1) continue;
    // Only neighbours in a category of the kind of firm asked for ("Hedge fund firms in…" for hedge funds).
    const kinds = q.niches.map((n) => D.NICHES[n] && D.NICHES[n].wiki).filter(Boolean);
    if (kinds.length && !s.shared.some((c) => kinds.some((re) => re.test(c)))) continue;
    const reason = `Shares ${s.shared.length > 1 ? `${s.shared.length} Wikipedia categories` : `“${s.shared[0]}”`} with the firms you named`;
    const known =
      firms.find((f) => f.wiki === s.title.replace(/ /g, '_') || f.wiki === s.title) || D.lookup(firms, s.title);
    if (known) {
      const r = byId.get(known.id);
      if (r) {
        r.score += 0.15 * s.shared.length;
        r.reasons.unshift(reason);
      }
      continue;
    }
    const firm = {
      id: s.qid ? 'wd:' + s.qid : 'w:' + s.title,
      name: s.title.replace(/\s*\([^)]*\)$/, ''),
      aliases: [],
      domain: '',
      site: '',
      cities: [],
      country: '',
      employees: null,
      aum: null,
      funds: null,
      crd: null,
      wiki: s.title,
      qid: s.qid,
      tags: [],
      source: 'wikipedia',
    };
    if (byId.has(firm.id) || (q.text && !D.normName(firm.name).includes(D.normName(q.text)))) continue;
    const st = D.standing(firm, { trackr: listed });
    if (q.hideTrackr && st.onTrackr) continue;
    const r = {
      firm,
      score: 0.3 + 0.1 * s.shared.length,
      reasons: [reason, ...st.reasons],
      flags: { onTrackr: st.onTrackr, similar: true },
    };
    results.push(r);
    byId.set(firm.id, r);
  }
  results.sort((a, b) => b.score - a.score);
}

/** Put extra results among the others, one every `every` places from the top, so both kinds show on the first page. */
function interleave(results, extra, every = 3) {
  extra.forEach((r, i) => results.splice(Math.min(i * every, results.length), 0, r));
}

export const isTech = (niche) => !!D.NICHES[niche] && D.NICHES[niche].group === 'tech';
/** The kind of firm a registry tag stands for ("hedge" → Hedge funds, "yc" → Backed startups), or null. */
export const nicheOfTag = (tag) => Object.values(D.NICHES).find((n) => (n.tags || []).includes(tag)) || null;

/** Is the firm in the place asked for? D.placeMatch where the registry's fields are, by its words otherwise. */
function placeFits(firm, place) {
  if (!place || place === 'any') return true;
  const located = (firm.cities || []).length > 0 || !!firm.country;
  // A post that says nothing about where is worth a look from anywhere; "Remote" ones too.
  if (place === 'remote') return !!firm.remote || !located;
  if (!located) return false;
  const p = D.PLACES[place] || {};
  const cities = (firm.cities || []).map((c) => util.normalize(c));
  // A post's country is its first location's ("NY, SF, London, UK & Toronto" → US), so a city named is enough.
  if (firm.source === 'hn' && p.cities && cities.some((c) => p.cities.includes(c))) return true;
  if (D.placeMatch) return D.placeMatch({ cities: [], country: '', ...firm }, place);
  if (p.cities) return cities.some((c) => p.cities.includes(c));
  if (p.countries) return p.countries.includes(firm.country);
  return !p.country || firm.country === p.country;
}

/**
 * Does a Hacker News post's firm fit the search? Only for tech kinds of firm (or none chosen): a finance-only search
 * shows no posts. A post tagged with what it does must share a tag with the tech kinds chosen; an untagged one fits.
 */
function hnFits(firm, q) {
  const tech = q.niches.filter(isTech);
  if (q.niches.length && !tech.length) return false;
  // A post says only "tech" (S.hnFirm); one tagged with a kind of its own must be a kind asked for.
  const tags = new Set(tech.flatMap((n) => D.NICHES[n].tags || [n]));
  const own = (firm.tags || []).filter(nicheOfTag);
  if (tags.size && own.length && !own.some((t) => tags.has(t))) return false;
  if (q.text && !D.normName(firm.name).includes(D.normName(q.text))) return false;
  return placeFits(firm, q.place);
}

/**
 * The Hacker News posts that fit the search, as result cards among the registry's (a firm in both gets the post).
 * → { count: the cards with a post, answered: whether Hacker News (or the copy kept) answered at all }
 */
function addHn(results, hn, q, listed) {
  const byDomain = new Map(results.filter((r) => r.firm.domain).map((r) => [r.firm.domain, r]));
  const byName = new Map();
  for (const r of results) {
    const key = D.normName(r.firm.name);
    byName.set(key, byName.has(key) ? null : r);
  }
  const extra = [];
  const seen = new Set();
  for (const post of (hn && hn.posts) || []) {
    const firm = S.hnFirm(post);
    if (!firm || !firm.name || seen.has(firm.id) || !hnFits(firm, q)) continue;
    seen.add(firm.id);
    // Do not attach another company's addresses or jobs merely because it has the same name.
    const named = byName.get(D.normName(firm.name));
    const known = (firm.domain && byDomain.get(firm.domain)) || ((!firm.domain || !named?.firm.domain) && named);
    if (known) {
      // The registry's firm, with what the post adds (its boards, the address to write to).
      known.firm = { ...known.firm, hn: firm.hn };
      for (const k of ['boards', 'pages']) known.firm[k] = [...(known.firm[k] || []), ...(firm[k] || [])];
      known.flags = { ...known.flags, hn: true };
      continue;
    }
    const st = D.standing(firm, { trackr: listed });
    if (q.hideTrackr && st.onTrackr) continue;
    extra.push({ firm, score: 0.9, reasons: st.reasons, flags: { onTrackr: st.onTrackr, hn: true } });
  }
  interleave(results, extra, 2);
  // hnHiring() never throws: a failure is a result with nothing answered.
  return { count: results.filter((r) => r.flags && r.flags.hn).length, answered: !!(hn && hn.answered) };
}
