/*
 * Public directories for a Discover search. This module has no page state or UI dependencies.
 * A search gets one snapshot. Work still in progress can warm the next search but cannot change that snapshot.
 */
const { discover: D, discoverSources: S } = globalThis.JTF;
const HOUR = 3600e3;

function validList(value, now) {
  return Array.isArray(value?.names) && Array.isArray(value?.domains) && Number.isFinite(value.at) && value.at <= now
    ? value
    : null;
}

/** A bad post mustn't make the registry, or even its neighbours on the same thread, unavailable. */
function validHn(value, now) {
  if (!Array.isArray(value?.posts) || !Number.isFinite(value.at) || value.at > now) return null;
  const posts = value.posts.filter(
    (p) =>
      typeof p?.company === 'string' &&
      p.company.trim() &&
      ['domain', 'site', 'text', 'hnUrl'].every((key) => p[key] == null || typeof p[key] === 'string') &&
      ['locations', 'urls', 'kinds'].every(
        (key) => p[key] == null || (Array.isArray(p[key]) && p[key].every((s) => typeof s === 'string')),
      ) &&
      (p.roles == null ||
        (Array.isArray(p.roles) && p.roles.every((r) => typeof r === 'string' || typeof r?.title === 'string'))) &&
      (p.emails == null ||
        (Array.isArray(p.emails) && p.emails.every((e) => typeof e === 'string' || typeof e?.address === 'string'))) &&
      (p.boards == null || (Array.isArray(p.boards) && p.boards.every((b) => typeof b?.ats === 'string'))),
  );
  const threads = Array.isArray(value.threads) ? value.threads.filter((t) => t?.id) : [];
  return { ...value, posts, threads };
}

/** One independent request per public source for this tab. Incremental use never waits for an unrelated slow source. */
export function createDirectoryReader({ store, fetch }) {
  const running = new Map();
  const portfolios = {};
  let generation = 0;
  let lastWiki;
  let requestedWiki;
  function share(key, load) {
    if (!running.has(key)) {
      const task = Promise.resolve()
        .then(load)
        .catch(() => null)
        .finally(() => running.delete(key));
      running.set(key, task);
    }
    return running.get(key);
  }

  async function read(q, { stopWaiting, onReady = () => {} } = {}) {
    const id = ++generation;
    requestedWiki = JSON.stringify(q.seedNames);
    const tech = !q.niches.length || D.wantsTech(q.niches);
    const now = Date.now();
    const pending = [];
    // The same release button and deadline cover every public source, including optional directories.
    const take = async (key, load, fallback = null) => {
      const task = share(key, load);
      if (!stopWaiting) return (await task) || fallback;
      const released = Symbol();
      const value = await Promise.race([task, stopWaiting.then(() => released)]);
      if (value !== released) return value || fallback;
      pending.push(key);
      task.then((later) => {
        if (generation === id && later && !later.note) onReady();
      });
      return fallback;
    };
    const stored = store.getDiscoverCache().catch(() => ({}));
    const cache = stopWaiting ? await Promise.race([stored, stopWaiting.then(() => null)]) : await stored;
    if (!cache) return { tech, listed: null, sources: [], listNote: 'tracker lists', pending: [] };
    const cached = (key, load, age, validate) => {
      const old = validate(cache?.[key], now);
      if (old && now - old.at < age) return old;
      return take(
        key,
        async () => {
          const value = validate(await load(old), Date.now());
          if (!value?.answered) return null;
          // A partial outage mustn't evict a whole previous list of firms.
          if (old && key !== 'hn' && value.answered < (key === 'listed' ? 2 : value.asked))
            Object.assign(value, S.listedSet(old, value));
          await store.setDiscoverCache({ [key]: value }).catch(() => null);
          return value;
        },
        old,
      );
    };
    const directory = (key) =>
      take(key, () => S.portfolio(key, { fetch, cache: portfolios }), {
        firms: portfolios[key]?.firms || [],
        note:
          (key === 'yc' ? 'YC' : 'Seedcamp') +
          (portfolios[key] ? ' is showing earlier results.' : ' isn’t available yet.'),
      });
    // Do not persist seed names. Reuse only the last completed lookup in this tab.
    const wiki = async () => {
      const key = JSON.stringify(q.seedNames);
      if (lastWiki?.key === key && now - lastWiki.at < HOUR) return lastWiki.results;
      return take('wiki:' + key, async () => {
        const titles = q.seeds.map((s) => s.wiki).filter(Boolean);
        const unresolved = q.seedNames.filter((n) => !D.lookup(q.seeds, n)?.wiki);
        const found = await D.pool(unresolved, 2, (name) => D.wikiFind(name, { fetch }));
        const results = await D.wikiSimilar([...new Set([...titles, ...found.map((s) => s?.title).filter(Boolean)])], {
          fetch,
        });
        // Two searches for the same seeds can share this promise across search generations.
        if (results.length && key === requestedWiki) lastWiki = { key, at: now, results };
        return results;
      });
    };
    const [trackr, simplify, hn, yc, seedcamp, similar] = await Promise.all([
      cached('trackr', () => D.trackrCompanies({ fetch }), 24 * HOUR, validList),
      tech
        ? cached('listed', () => S.simplifyListings({ fetch }), 24 * HOUR, validList)
        : validList(cache?.listed, now),
      tech && q.hn ? cached('hn', (old) => S.hnHiring({ fetch, cache: old }), 12 * HOUR, validHn) : null,
      tech && q.portfolios ? directory('yc') : null,
      tech && q.portfolios ? directory('seedcamp') : null,
      q.seedNames.length ? wiki() : null,
    ]);
    const sources = [trackr && 'Trackr', simplify && 'Simplify'].filter(Boolean);
    const listed = sources.length ? S.listedSet(trackr, simplify) : null;
    const incomplete = (list, expected) =>
      !list || now - list.at >= 24 * HOUR || !(list.answered >= (expected || list.asked || 1));
    const listNote = [incomplete(trackr) && 'Trackr', tech && incomplete(simplify, 2) && 'Simplify']
      .filter(Boolean)
      .join(' and ');
    const portfolio =
      tech && q.portfolios
        ? {
            firms: [...(yc?.firms || []), ...(seedcamp?.firms || [])],
            note: [yc?.note, seedcamp?.note].filter(Boolean).join(' '),
          }
        : null;
    return { tech, listed, sources, listNote, hn, portfolio, similar, pending };
  }
  return read;
}
