/*
 * JobToFill — what is said before an application is begun, while nothing is filled, written or paid for yet: you applied
 * to this on 3 December; the site says you have; it has closed; you filled this in and may have sent it; this employer
 * takes one application a year. One question at a time, the worst first (pick), asked from every way of starting (a
 * fill, Fill + letter & CV, Apply for me, a letter, Tonight) through one function (ask), and never twice: the answer is
 * written on the application it is about (`passed`: what was asked of it; `unlike`: the pages said to be another role).
 * What only says something (turned down before, a job of the same name under another number) is a line, and stops nothing.
 *
 * Two halves: the rules and the words, which need no browser, and create(), which reads the log and the page for a tab
 * and keeps its question in session storage until it is answered (the popup draws it again when it is opened).
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  const HOUR = 3600e3;
  const DAY = 24 * HOUR;
  const JUST_SENT = 30 * 60e3; // sent from this tab so lately: its next page is a survey, not a second go
  const LEFT = 6 * HOUR; // filled longer ago than this, in another tab: it was left, or sent unnoticed
  const FORGOT = 7 * DAY; // “Carry on” answers “Did you send it?” this long: after it, it may well have gone unseen
  const SEASON = 200 * DAY; // how long another role at the same employer is worth a mention
  const SENT_BADGE = 'Sent';
  const SHOWN = 60e3; // the question stays on the page this long

  /* ------------------------------------------------------------- words */

  /** "today", "yesterday", "on 3 December", "on 3 December 2025" when that was another year. */
  function dayWords(at, now = Date.now()) {
    const day = (t) => new Date(t).toDateString();
    if (day(at) === day(now)) return 'today';
    if (day(at) === day(now - DAY)) return 'yesterday';
    return `on ${dayOf(at, now)}`;
  }

  /** "3 December", with the year when that is another one. */
  const dayOf = (at, now) =>
    new Date(at).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
    });

  /** “Operations Analyst at Acme (London)”, or what there is of it; '' for nothing. */
  function jobName(app) {
    const { role, company } = JTF.tracker.employerOf(app);
    const name = [role, company].filter(Boolean).join(role && company ? ' at ' : '');
    return name && app.location ? `${name} (${app.location})` : name;
  }

  const quoted = (s) =>
    `“${String(s)
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[.\s]+$/, '')}”`;

  /** “Its advert”, or whose page says it and since when: “Barclays’ careers page”. */
  const whose = ({ company, country }) =>
    `${company}${/s$/i.test(company) ? '’' : '’s'} ${country === 'GB' ? 'UK ' : ''}careers page`;

  /** The words on the buttons, by what was pressed. */
  const ANYWAY = {
    letter: 'Write it anyway',
    night: 'Get it ready anyway',
    answer: 'Answer them anyway',
    fill: 'Fill it anyway',
  };
  const ACTIONS = {
    see: (q) => (q.copy ? 'See what I sent' : 'Show it in Applications'),
    anyway: (q) => (q.kind === 'closed' ? ANYWAY.letter : ANYWAY[q.way] || ANYWAY.fill),
    other: () => 'It’s a different role',
    sent: () => 'I sent it',
    carry: () => 'Carry on',
    record: () => 'Add it to Applications',
    profile: () => 'Fix my profile',
  };

  /** The one sentence or two each kind says. `f`: see pick(). */
  const WORDS = {
    sent: ({ hit }, now) => {
      const when = dayWords(hit.at, now);
      const status = `Status: ${JTF.tracker.stageWords(JTF.tracker.settle({ ...hit.app, old: null })) || 'Applied'}.`;
      // By name alone it can be another job of the same title: named, so that the person can tell.
      const what = jobName(hit.app);
      return hit.sure === 'sure' || hit.samePage || !what
        ? `You applied to this ${when}. ${status}`
        : `You applied for ${what} ${when}, and this looks like the same job. ${status}`;
    },
    page: ({ said }) => `The site says you have applied to this already: ${quoted(said.before.quote)}.`,
    closed: ({ said }) => JTF.jobpage.closedText(said.closed),
    pressed: ({ hit }, now) =>
      `You pressed Submit on this ${dayWords(hit.at, now)}, but JobToFill didn’t see it go through. Did it?`,
    filled: ({ hit }, now) => `You filled this in ${dayWords(hit.at, now)}. Did you send it?`,
    limit: ({ limit, spent }, now) => {
      const [last, ...more] = spent;
      const role = last.role ? ` for ${last.role}` : '';
      const others = more.length ? `, and for ${more.length} more role${more.length === 1 ? '' : 's'} before that` : '';
      const says = limit.company ? whose(limit) : 'The advert';
      return `${says} says: ${quoted(limit.quote)}. You applied there${role} ${dayWords(last.at, now)}${others}.`;
    },
    wait: ({ wait, turned }, now) =>
      `${wait.company} turned you down ${dayWords(turned.at, now)}. ${whose(wait)} says: ${quoted(wait.quote)}. That is until about ${dayOf(wait.until, now)}.`,
    unfit: ({ fit }) =>
      fit
        .slice(0, 2)
        .map((x) => `The advert says ${quoted(x.quote)}, and ${x.yours}.`)
        .join(' '),
    twin: ({ hit }, now) =>
      `You applied for a job of this name ${dayWords(hit.at, now)}, under another number${hit.other ? ` (${hit.other})` : ''}. It may be the same one put up again.`,
    late: ({ said }, now) => `Its closing date, ${dayOf(Date.parse(`${said.past}T12:00:00`), now)}, has gone by.`,
    past: ({ hit }, now) =>
      hit.state === 'rejected'
        ? `They turned you down for this before: you applied ${dayWords(hit.at, now)}.`
        : hit.state === 'withdrawn'
          ? `You applied to this ${dayWords(hit.at, now)}, and withdrew.`
          : `You applied to an earlier intake of this ${dayWords(hit.at, now)}.`,
  };

  // (The first begins nothing and costs nothing: the keyboard is put on it.)
  const BUTTONS = {
    sent: ['see', 'anyway', 'other'],
    page: ['record', 'anyway'],
    closed: ['anyway'],
    pressed: ['sent', 'carry'],
    filled: ['sent', 'carry'],
    limit: ['see', 'anyway'],
    wait: ['see', 'anyway'],
    past: ['see', 'anyway'],
    unfit: ['profile', 'carry'],
  };

  /* ------------------------------------------------------------- rules */

  // What costs money or minutes is asked about where a plain fill only says a line.
  const SPENDS = /^(quick|auto|letter|night)$/;
  // A closed job: a letter can be written for it all the same, and a fill (of the sign-up for news its page still has)
  // says so in a line. Tonight and Apply for me say it for themselves.
  const WRITES = /^(quick|letter)$/;
  const OVER = /^(rejected|withdrawn)$/;
  // What is said in the middle of one, where a sign-in stood before the page that names the job.
  const REPEAT = ['sent', 'page', 'pressed'];
  // What is only said, and stops nothing.
  const LINES = ['past', 'twin', 'late'];
  // Asked of an application of the log, and kept with it; the others are asked of the job itself.
  const ITS_OWN = /^(sent|pressed|filled|past)$/;

  /**
   * Does a fill never marked as sent look like an application begun? One of a box or two doesn't, nor, on a system that
   * asks to sign in first, one of its sign-in or sign-up page.
   */
  const begun = (app) => (app.filled || 0) >= ((JTF.signin && JTF.signin.PAST_SIGNIN[app.ats]) || 3);

  /**
   * What there is to say before a way of starting ('fill', 'quick', 'auto', 'letter', 'night', 'answer'), the worst
   * first: { kind, stop, text } or null. `f`, what is known: { hit (tracker.earlier), said (what the page says of
   * itself: { before, closed, past }), limit ({ n, quote, company }: `company` when it is its careers page that says it)
   * and spent (what counts against it, newest first: tracker.atFirm), wait ({ quote, company, country, until }) and turned
   * ({ at }: the day they turned one down), fit ([{ quote, yours }]) }. `passed`: the kinds already answered for this
   * application. `only` 'repeat': begun already, and only a second application is worth stopping it for.
   */
  function pick(f, way = 'fill', { now = Date.now(), passed = [], only = null } = {}) {
    const { hit, said, limit, spent = [], wait, turned, fit = [] } = f;
    const state = hit && hit.sure !== 'maybe' ? hit.state : '';
    const { before = null, closed = null, past = '' } = said || {};
    const twin = !!hit && hit.why === 'twin' && /^(sent|pressed|rejected)$/.test(hit.state);
    const kinds = [
      // (One they turned down, on a site that takes no second go.)
      (state === 'sent' || (before && OVER.test(state))) && 'sent',
      before && state !== 'sent' && !OVER.test(state) && 'page',
      closed && WRITES.test(way) && 'closed',
      state === 'pressed' && 'pressed',
      state === 'filled' && now - hit.at > LEFT && begun(hit.app) && 'filled',
      limit && spent.length >= limit.n && 'limit',
      wait && turned && 'wait',
      closed && way === 'fill' && 'closed',
      (state === 'past' || OVER.test(state)) && 'past',
      fit.length && 'unfit',
      twin && 'twin',
      past && !closed && 'late',
    ].filter((k) => k && !passed.includes(k) && (!only || REPEAT.includes(k)));
    const [kind] = kinds;
    if (!kind) return null;
    // (Turned down for it days ago: Tonight would write its letter with nobody there to read the line.)
    const alone = way === 'night' && kind === 'past' && OVER.test(state);
    const stop = alone || (!LINES.includes(kind) && !(/^(unfit|closed)$/.test(kind) && !SPENDS.test(way)));
    return { kind, stop, text: WORDS[kind](f, now) };
  }

  /** The buttons of a question: [{ id: 'before-see', label }]. */
  const actionsOf = (q) =>
    (q.stop ? BUTTONS[q.kind] || [] : []).map((id) => ({ id: `before-${id}`, label: ACTIONS[id](q) }));

  /** What a page is known by where the person said it is another role than an application's: its address and its job. */
  function namesOf(here) {
    const { role } = JTF.tracker.employerOf(here);
    return [
      JTF.application.pageUrl(here.url),
      role && [here.company, role].map((s) => JTF.util.normalize(s || '')).join('|'),
    ].filter(Boolean);
  }

  /**
   * Did the person say this page is another role than the application found there? By its address or what the job is
   * called; found by name alone, by that name (HSBC's one address is every job's). Said of another job with its own name,
   * the name says nothing on the page of the application itself.
   */
  const unlike = ({ app, why }, here) =>
    namesOf(here)
      .slice(why === 'name' ? -1 : 0)
      .some((name) => (app.unlike || []).includes(name) && (why === 'name' || name !== namesOf(app)[1]));

  /** Was this asked about the application a `hit` is, and does the answer still hold? */
  const answered = ({ app, at }, kind, now) =>
    (app.passed || []).includes(kind) && !(kind === 'filled' && now - Math.max(at, app.asked || 0) > FORGOT);

  /** Was “Fill it anyway” said of one, before they turned it down or after? */
  const anyway = ({ app }) => (app.passed || []).includes('sent');

  /**
   * The earlier application there is something to say of: tracker.earlier() without those the person said are another
   * role, and (`asking`) those already asked about.
   */
  function earlier(apps, here, now, { skip = [], asking = false } = {}) {
    const out = [...skip];
    for (;;) {
      const hit = JTF.tracker.earlier(apps, here, now, { skip: out });
      if (!hit) return null;
      const kind = OVER.test(hit.state) ? 'past' : hit.state;
      const { pageUrl } = JTF.application;
      // Of one deleted from the log only a line stayed: its number tells it, never its names alone.
      const sure = !hit.app.gone || hit.sure === 'sure';
      if (sure && !unlike(hit, here) && !(asking && answered(hit, kind, now)))
        return { ...hit, samePage: !!here.url && hit.why !== 'name' && pageUrl(hit.app.url) === pageUrl(here.url) };
      out.push(hit.app.id);
    }
  }

  /* -------------------------------------------------------------- a tab's */

  /**
   * The question for a tab. `deps`: { api, store, area (session storage), mine (async (tabId) => the applications this
   * tab has held: [{ id, sent, at }]), here (async (tabId, tab, profileId) => its page as a log entry, with `follows`:
   * a form about an application already made), readTrail (async (tabId) => where the tab has been), drawn (async (tabId)
   * => once its page has its form, or is through with drawing), pageSays (async (tabId) => { before, closed, past, text }),
   * docsFor (async (tabId) => the letter and CV there are for its page: { letterId, at, has: { letter, cv } }), showToast,
   * openEntry (async (id) => shows an application of the log), change (async (action, id) => the log's own "sent"),
   * again ({ fill, quick, auto, night, answer }: what a press started, (tabId, opts)) }.
   */
  function create({
    api,
    store,
    area,
    mine,
    here: hereOf,
    readTrail,
    drawn,
    pageSays,
    docsFor,
    showToast,
    openEntry,
    change,
    again,
  }) {
    const { application } = JTF;
    const askKey = (tabId) => `before:${tabId}`;
    const wentKey = (tabId) => `went:${tabId}`;

    const read = async (key) =>
      ((await area()
        .get(key)
        .catch(() => ({}))) || {})[key] || null;

    /**
     * Is a tab, now at `here` (an entry, or as much of one as is known), still on the job of `rec` ({ page, at }: where it
     * was asked, and when)? By its number or its names; many addresses name no job, and some sites have one for all their
     * forms (apply.careers.hsbc.com/): there, with no name to go by, the way the tab took tells. On another site only the
     * names do: “Carry on” at Acme says nothing of Zenith's form, opened in that tab next.
     */
    async function stillOn(tabId, rec, here) {
      const [a, b] = [rec.page.url, here.url].map((url) => application.behind(url || ''));
      if (application.otherJob(a, b)) return false;
      const { earlier: find, roleKey } = JTF.tracker;
      const same = find([{ ...rec.page, id: 'then', date: rec.at, updatedAt: rec.at }], here);
      if (same && same.sure !== 'maybe') return true;
      if (!same && [rec.page, here].every((p) => p.company && roleKey(p.role))) return false;
      const entry = { url: a, jobIds: rec.page.jobId ? [rec.page.jobId] : [], tabId, at: rec.at };
      return application.matches(entry, { url: b, tabId, trail: await readTrail(tabId).catch(() => []) });
    }

    /** What was answered in this tab about the job its page (`here`) is of: { passed, anew, other, carry }. */
    async function went(tabId, here) {
      const rec = await read(wentKey(tabId));
      return rec && Date.now() - rec.at < DAY && (await stillOn(tabId, rec, here)) ? rec : { passed: [] };
    }

    /**
     * The same for the entry a fill of this tab makes. What was said of the application before it stays with that one:
     * this one, gone ahead with and sent, is news again.
     */
    async function forEntry(tabId, here) {
      const { passed, ...rec } = await went(tabId, here);
      return { ...rec, passed: passed.filter((kind) => !ITS_OWN.test(kind)) };
    }

    async function note(tabId, page, patch) {
      const old = await went(tabId, page);
      const passed = [...new Set([...(old.passed || []), ...(patch.passed || [])])];
      await area().set({ [wentKey(tabId)]: { ...old, ...patch, passed, page, at: Date.now() } });
    }

    /** A page as it is kept with a question: named after the application it is of, where its own words weren't read. */
    function kept({ follows, ...page }, hit) {
      const of = hit && hit.sure === 'sure' ? hit.app : {};
      const names = ['company', 'role', 'location'].map((k) => [k, page[k] || of[k] || '']);
      return { ...page, ...Object.fromEntries(names) };
    }

    /** What the page's address alone gives of an application: enough to know a job by its number. */
    function byAddress(url, profileId) {
      const ats = JTF.jobpage.ats(url);
      return { url, jobUrl: '', ats: ats.name || '', jobId: ats.jobId || '', atsCompany: ats.company || '', profileId };
    }

    /** Could a page be a job's or an application's, by its address? The popup reads no other. */
    function jobby(url, apps) {
      const { hostname } = new URL(url);
      const known = JTF.jobpage.ats(url).name || JTF.jobpage.looksLikeJobPage(url);
      return !!known || apps.some((a) => a.host === hostname);
    }

    /**
     * What is known of the job in a tab. `asking`: before something is begun, when its page is read for what it says
     * itself; else only as far as the log goes (the popup being opened), its words read (`names`) only on a job's page, or
     * where a question is `waiting`: is it still that job's?
     */
    async function look(tabId, way, opts = {}) {
      const { asking = true, names = true, waiting = null, only = null, own = '', now = Date.now() } = opts;
      // (Fill pressed while a React page still says "Loading": it has no name to know the job by yet.)
      if (asking) await drawn(tabId).catch(() => {});
      const tab = await api.tabs.get(tabId).catch(() => null);
      const url = (tab && tab.url) || '';
      if (!/^(https?|file):/.test(url)) return null;
      const { profile, all } = await store.getActive();
      const [apps, held] = await Promise.all([mineOf(profile, all.profiles), mine(tabId)]);
      // This tab's own application isn't one before it, until it was sent (and what it asks right after is still its).
      const sentAt = (id) => JTF.tracker.sentAt(apps.find((x) => x.id === id) || {});
      const its = [own, ...held.map((a) => a.id)].filter((id) => !sentAt(id) || now - sentAt(id) < JUST_SENT);
      const f = { hit: null };
      let page = byAddress(url, profile.id);
      let gone = await went(tabId, page);
      // (Nor one that this was said to be another role than, whatever its next step is headed.)
      const find = () => earlier(apps, page, now, { skip: [...its, gone.other], asking });
      if (apps.length || asking || waiting) {
        f.hit = find();
        // (A job's number on a recruiting system says it all. One in an employer's own address may be a campaign's, and a
        // law firm's "/careers/vacation-scheme" is its winter one's, then its spring one's: what the page is headed tells.)
        const told = !!f.hit && f.hit.sure === 'sure' && f.hit.why === 'number' && !!page.ats;
        if (!told && (asking || waiting || (names && jobby(url, apps)))) {
          page = (await hereOf(tabId, tab, profile.id).catch(() => null)) || page;
          // A questionnaire about an application already made is a part of it.
          if (page.follows) return null;
          gone = await went(tabId, page);
          f.hit = find();
        }
      }
      const was = asking ? earlier(apps, page, now, {}) : null;
      // (An employer's limit gone on with yesterday, in another tab, is written on the application begun then: the first
      // go at this job, or the second.)
      const before = (asking ? apps : []).flatMap((a) => {
        const kinds = (a.passed || []).filter((kind) => !ITS_OWN.test(kind));
        const its = kinds.length ? earlier([a], page, now, {}) : null;
        return its && its.sure !== 'maybe' && its.state !== 'past' ? kinds : [];
      });
      // (…and what was said here, of the application there was then: one sent from this tab since is news.)
      const news = !!f.hit && f.hit.at > gone.at;
      const here = gone.passed.filter((kind) => !(news && ITS_OWN.test(kind)));
      const passed = asking ? [...here, ...before] : [];
      let found = pick(f, way, { now, only, passed });
      // (What the site says itself comes before what the log can't tell: one filled, or pressed, may well have gone.)
      if (asking && !(found && found.kind === 'sent')) {
        const said = await Promise.resolve(pageSays(tabId)).catch(() => null);
        // (What the log has already, and was asked about or has only just gone, isn't news on the site's word.)
        const known = said && said.before && was && (!(f.hit && f.hit.app === was.app) || anyway(was));
        const old = known && was.sure !== 'maybe' && /^(sent|rejected|withdrawn)$/.test(was.state);
        f.said = old ? { ...said, before: null } : said;
        // (Known by its number alone so far: what the employer says goes by its name, and by where the job is.)
        if (said && !only && page.follows === undefined)
          page = (await hereOf(tabId, tab, profile.id).catch(() => null)) || page;
        if (said && !only) Object.assign(f, employerSays(said.text || '', apps, page, profile, its, now));
        found = pick(f, way, { now, only, passed }) || found;
      }
      return { url, page, apps, held, f, found };
    }

    /**
     * The log as this profile's: with what stayed of applications deleted from it, and those made with another profile of
     * the same person ("Finance" and "Tech"), who applied all the same.
     */
    async function mineOf(profile, profiles) {
      const [apps, past] = await Promise.all([store.getHistory(), store.getPast()]);
      const ids = new Set(apps.map((a) => a.id));
      return JTF.employer.yours([...apps, ...past.filter((a) => !ids.has(a.id))], profile, profiles);
    }

    // The jobs an employer's own rule on applying again is about: its students' and graduates'.
    const EARLY =
      /\b(?:intern(?:ship)?s?|(?:under)?grad(?:uate)?s?|placements?|insight|spring(?! boot)|summer|winter|off-?cycle|students?|trainees?|training contract|apprentice(?:ship)?s?|early (?:careers?|talent)|programmes?|vacation|year in industry)\b/i;
    // ("Programme Manager", "Java Spring Developer", "Summer Campaign Lead": somebody else's jobs.)
    const SURELY = /\b(?:intern(?:ship)?s?|(?:under)?grad(?:uate)?s?|placements?|trainees?|apprentice(?:ship)?s?)\b/i;
    const LATER = /\b(?:managers?|directors?|leads?|heads?|principal|senior|vice president|vp|java)\b/i;
    const early = (title) => EARLY.test(title) && (SURELY.test(title) || !LATER.test(title));

    /** What the advert and the employer say that the log and the profile answer: { limit, spent, wait, turned, fit }. */
    function employerSays(text, apps, page, profile, skip, now) {
      const { advert, tracker, geo } = JTF;
      const country = page.location || '';
      const { company, role } = tracker.employerOf(page);
      const student = early(`${role} ${page.title || ''}`);
      // (A Saturday job at Barclays is no application to its programmes. One an email made may not say what it was for.)
      const there = tracker
        .atFirm(apps, page, { skip })
        .filter((a) => a.state !== 'withdrawn' && (!student || !a.role || early(a.role)));
      const rule = company && student ? advert.waitFor(company, { country }) : null;
      // One of this very job is asked about as such, and so is each once: what you said of it is on it (`spent`).
      const same = ({ app }) => (tracker.earlier([app], page, now) || { sure: 'maybe' }).sure !== 'maybe';
      const news = (list) => {
        const others = list.filter((a) => !(a.state === 'sent' || anyway(a)) || !same(a));
        return others.length && !(others[0].app.passed || []).includes('spent') ? others : [];
      };
      // (A rule for the UK counts what was sent there, or nobody knows where.)
      const counts = ({ app }) => {
        const at = rule && rule.country ? geo.countriesIn(app.location || '') : [];
        return !at.length || at.includes(rule.country);
      };
      const ends = (w) => (a) => advert.waitEnds(w, { state: a.state, at: a.at, ended: endedAt(a.app) }) > now;
      const fit = advert.fitIn(text, profile, { now, country });
      // “You can only apply to one vacancy per intake year”, for all its roles together: a year of theirs ends in August.
      const line = advert.limitIn(text, { country });
      if (line && line.scope === 'firm' && (line.max || line.wait)) {
        const w = { when: 'sent', months: line.wait || 12, season: !line.wait };
        // (A wait alone is for one they turned down: Monzo's “…have been unsuccessful, please wait 6 months”.)
        const only = !line.max ? 'rejected' : line.atOnce ? 'sent' : '';
        const spent = there.filter(ends(w)).filter((a) => !only || a.state === only);
        return { fit, limit: { n: line.max || 1, quote: line.quote }, spent: news(spent) };
      }
      const own = rule && { quote: rule.words, company, country: rule.country };
      if (rule && rule.when === 'sent')
        return { fit, limit: { ...own, n: 1 }, spent: news(there.filter(counts).filter(ends(rule))) };
      const [no] = rule ? there.filter((a) => a.state === 'rejected' && counts(a)).filter(ends(rule)) : [];
      if (!no || (no.app.passed || []).includes('spent')) return { fit };
      const ended = endedAt(no.app);
      const until = advert.waitEnds(rule, { state: no.state, at: no.at, ended });
      return { fit, wait: { ...own, until }, turned: { app: no.app, at: ended || no.at } };
    }

    /** When an application was turned down: the email's day, or the day the person said so; 0 when nothing says. */
    const endedAt = (app) =>
      Math.max(
        0,
        ...(app.events || []).filter((e) => e.kind === 'rejected' && !e.ignored).map((e) => e.at),
        app.manual && app.manual.stage === 'rejected' ? app.manual.at : 0,
      );

    /** What a question is to the popup, the panel and the page: { kind, stop, text, way, actions }. */
    const viewOf = (q) => q && { kind: q.kind, stop: q.stop, text: q.text, way: q.way, actions: actionsOf(q) };

    /** A question kept for the tab until it is answered. */
    async function keep(tabId, way, { page, f, found }, press) {
      const app = found.kind === 'limit' ? f.spent[0].app : found.kind === 'wait' ? f.turned.app : f.hit && f.hit.app;
      const about = /^(page|closed|unfit|twin|late)$/.test(found.kind) ? null : app;
      const of = { id: about ? about.id : '', copy: !!(about && about.copy) };
      const q = { ...found, ...of, way, press, page: kept(page, f.hit), at: Date.now() };
      if (found.kind === 'page') q.said = f.said.before;
      if (found.kind === 'sent') q.over = OVER.test(f.hit.state);
      // (“Fix my profile” opens at what the advert asks about.)
      if (found.kind === 'unfit')
        q.section = { sponsorship: 'work', nationality: 'personal' }[f.fit[0].kind] || 'education';
      await area().set({ [askKey(tabId)]: q });
      return q;
    }

    /**
     * Asked before anything is begun in a tab: { ask: the question, now up } when it waits for the person, { line } when
     * there is only something to say, null for neither. `press`: how it was begun, for the answer to begin it again.
     * `toast`: ask on the page (whatever "Say what was filled" is set to: a press that does nothing must say why).
     * `only` 'repeat': a fill the account flow or Apply for me makes on the way (see pick). `own`: the id of the entry it
     * is known to go on with.
     */
    async function ask(tabId, way, { press = {}, toast = true, only = null, own = '' } = {}) {
      // Whatever goes wrong here, it never stops a fill.
      const known = await look(tabId, way, { only, own }).catch((err) => {
        console.warn('JobToFill: could not look for an earlier application:', err);
        return null;
      });
      if (!only && !(known && known.found && known.found.stop)) await letGo(tabId);
      if (!known || !known.found) return null;
      const { found, page } = known;
      const here = kept(page, known.f.hit);
      try {
        if (!found.stop) {
          // (Filled now, it is a second go at the one that ended: the emails to come are for that one.)
          const { app, sure } = known.f.hit || {};
          const { anew } = await went(tabId, here); // (…unless they said which one it is a second go at)
          if (found.kind === 'past' && sure !== 'maybe') await note(tabId, here, { anew: anew || app.id });
          // (Tonight gets it ready with nobody there: it is said when the form is filled in front of them.)
          if (way === 'night') return { line: found.text };
          if (found.kind === 'past') await pass(app.id, 'past');
          else if (found.kind !== 'closed') await note(tabId, here, { passed: [found.kind] });
          return { line: found.text };
        }
        const q = await keep(tabId, way, known, press);
        if (toast) await show(tabId);
        return { ask: viewOf(q) };
      } catch (err) {
        // (No room left to keep the question, and an answer would find none: it is filled, with that said beside it.)
        console.warn('JobToFill: could not ask about an earlier application:', err);
        return { line: found.text };
      }
    }

    /**
     * Something was begun here that asks nothing: what another way of starting asked (“Get it ready anyway”, of a form you
     * then fill yourself) is over. The letter studio's is answered there, before it writes.
     */
    async function letGo(tabId) {
      const q = await read(askKey(tabId));
      if (q && q.way !== 'letter')
        await area()
          .remove(askKey(tabId))
          .catch(() => {});
    }

    /** The question waiting for a tab, on its page. */
    async function show(tabId) {
      const q = await read(askKey(tabId));
      if (q) await showToast(tabId, q.text, { actions: actionsOf(q), duration: SHOWN, asks: true });
    }

    /** Was a question answered since it was asked here: in another tab, or in Applications (“I sent it”, or deleted)? */
    function settled({ id, kind }, apps) {
      const app = apps.find((a) => a.id === id);
      if (!id || !app) return !!id;
      if (/^(limit|wait)$/.test(kind)) return (app.passed || []).includes('spent');
      if (/^(filled|pressed)$/.test(kind) && JTF.tracker.sentAt(app)) return true;
      if (kind === 'pressed' && !app.pressed) return true; // (filled again since)
      return answered({ app, at: 0 }, kind, Date.now());
    }

    /** What the popup and the panel say of a tab when they are opened: the question waiting, else what the log knows. */
    async function view(tabId, { names = true } = {}) {
      const waiting = await read(askKey(tabId));
      const known = await look(tabId, 'fill', { asking: false, names, waiting });
      if (!known) return null;
      const { f, found, apps, page, held } = known;
      // (The letter studio's own question is answered there: “Write it anyway” begins nothing from here.)
      if (waiting && waiting.way !== 'letter' && !settled(waiting, apps) && (await stillOn(tabId, waiting, page)))
        return { ...viewOf(waiting), waiting: true };
      let fact = null;
      if (found) {
        const { kind, stop, text } = found;
        const told = answered(f.hit, kind, Date.now()) || (await went(tabId, page)).passed.includes(kind);
        if (stop && !told) return viewOf(await keep(tabId, 'fill', known, {}));
        // (Answered already: what is known, without the question, and after what is of more use now.)
        fact = { kind, stop: false, text: told ? text.replace(/ Did (?:you send )?it\?$/, '') : text };
        if (!(told && /^(pressed|filled)$/.test(kind))) return fact;
      }
      const written = await docs(tabId, held, apps).catch(() => '');
      if (written) return { kind: 'docs', stop: false, text: written };
      if (fact) return fact;
      const others = JTF.tracker.atFirm(apps, page, {}).filter((a) => Date.now() - a.at < SEASON);
      if (!others.length || !page.company) return null;
      const { company } = JTF.tracker.employerOf(others[0].app);
      return { kind: 'firm', stop: false, text: `${company}: ${rolesSent(others)}.`, id: others[0].app.id };
    }

    /** The letter and CV written for this job and not put in yet, by the fill in this tab say; '' for none. */
    async function docs(tabId, held, apps) {
      const d = await docsFor(tabId);
      if (!d || held.some(({ id }) => (apps.find((a) => a.id === id) || {}).letterId === d.letterId)) return '';
      const what = [d.has.letter && 'cover letter', d.has.cv && 'tailored CV'].filter(Boolean);
      return `You have a ${what.join(' and ')} for this job, ${JTF.desk.since(d.at)}. Fill puts ${what.length > 1 ? 'them' : 'it'} in.`;
    }

    /** “you applied for Operations Analyst on 3 December”, “… and 2 more roles”. */
    function rolesSent([last, ...rest]) {
      const more = rest.length ? `, and for ${rest.length} more role${rest.length === 1 ? '' : 's'}` : '';
      return `you applied ${last.role ? `for ${last.role} ` : ''}${dayWords(last.at)}${more}`;
    }

    /** Of these roles ({ url, company, role }), those an application of the log was sent for: [{ url, company, role, when }]. */
    async function sentFor(roles, profileId) {
      const { all } = await store.getActive();
      const apps = await mineOf(all.profiles[profileId] || { id: profileId }, all.profiles);
      return roles.flatMap((r) => {
        const here = { ...byAddress(r.url, profileId), company: r.company || '', role: r.role || '' };
        const hit = earlier(apps, here, Date.now(), { asking: true });
        const sent = !!hit && hit.sure !== 'maybe' && /^(sent|pressed)$/.test(hit.state);
        return sent ? [{ url: r.url, company: r.company, role: r.role, when: dayWords(hit.at) }] : [];
      });
    }

    /** An application changed in the log; one deleted from it, of which a line stayed, is put back first. */
    async function mend(id, change) {
      const gone = (await store.getPast()).find((a) => a.id === id);
      await store.updateHistory((list) => {
        const { gone: line, ...entry } = gone || {};
        const all = !line || list.some((a) => a.id === id) ? list : [...list, { stage: 'filled', ...entry }];
        return all.map((a) => (a.id === id ? change(a) : a));
      });
      if (gone) await store.forgetPast([{ id }]);
    }

    /** Written on an application of the log: it was asked about this. */
    const pass = (id, ...kinds) =>
      mend(id, (a) => ({ ...a, passed: [...new Set([...(a.passed || []), ...kinds])], asked: Date.now() }));
    /** …and that it counts against another one there, said once: not again on that one's form, a tab further on. */
    const spend = async (id) => ((await store.getHistory()).some((a) => a.id === id) ? pass(id, 'spent') : null);

    const ONWARD = /^(anyway|other|carry)$/; // the answers that begin what was pressed after all

    /**
     * An answer to a tab's question ('before-anyway', …): { ok, go: true when what was pressed is to be begun after all,
     * said: what came of it }.
     */
    async function answer(tabId, id) {
      const q = await read(askKey(tabId));
      const what = String(id).replace(/^before-/, '');
      if (!q || !(BUTTONS[q.kind] || []).includes(what)) return { ok: false, go: false };
      if (what === 'see') {
        await openEntry(q.id);
        return { ok: true, go: false, waiting: true };
      }
      if (what === 'profile') {
        await api.tabs.create({ url: api.runtime.getURL(`options/options.html#${q.section || 'education'}`) });
        return { ok: true, go: false, waiting: true };
      }
      await area().remove(askKey(tabId));
      const { profile, all } = await store.getActive();
      const tab = await api.tabs.get(tabId).catch(() => null);
      const known = tab && tab.url ? await hereOf(tabId, tab, profile.id).catch(() => null) : null;
      const page = known || (tab && tab.url ? byAddress(tab.url, profile.id) : q.page);
      // A site that goes from one job to the next without loading a page keeps the question up: an answer to it says
      // nothing of the job there now, which is asked about in its turn.
      if (!(await stillOn(tabId, q, page)))
        return ONWARD.test(what) ? { ok: true, go: true } : { ok: false, go: false };
      if (what === 'sent') {
        await pass(q.id, q.kind);
        await change('sent', q.id);
        return { ok: true, go: false, said: 'Noted: it’s in Applications as sent.' };
      }
      if (what === 'record') return recorded(page, profile, all.profiles, q);
      if (what === 'other') {
        await mend(q.id, (a) => ({ ...a, unlike: [...new Set([...(a.unlike || []), ...namesOf(page)])].slice(-12) }));
        await note(tabId, q.page, { other: q.id });
        return { ok: true, go: true };
      }
      // (“Status: Rejected” has said that they turned it down.)
      if (q.id && ITS_OWN.test(q.kind)) await pass(q.id, q.kind, ...(q.over ? ['past'] : []));
      if (q.id && /^(limit|wait)$/.test(q.kind)) await spend(q.id);
      await note(tabId, q.page, {
        passed: [q.kind],
        ...(/^(sent|past)$/.test(q.kind) ? { anew: q.id } : /^(pressed|filled)$/.test(q.kind) ? { carry: q.id } : {}),
      });
      return { ok: true, go: true };
    }

    /** The site said it had this application already: it goes into the log as sent, on the entry there is or a new one. */
    async function recorded(page, profile, profiles, q) {
      const now = Date.now();
      const words = q.said || {};
      const event = {
        kind: 'sent',
        at: words.at || now,
        subject: words.quote || 'The site said so',
        quote: words.quote || '',
        from: new URL(q.page.url).hostname,
        messageId: `already:${JTF.util.uid()}`,
      };
      await store.updateHistory((list) => {
        const hit = earlier(JTF.employer.yours(list, profile, profiles), page, now, {});
        if (hit && hit.sure === 'sure' && /^(sent|rejected|withdrawn)$/.test(hit.state)) return list;
        const own = hit && hit.sure !== 'maybe' && /^(filled|pressed)$/.test(hit.state) ? hit.app : null;
        // (On the day its Submit was pressed, or it was last filled, where the site gives none.)
        const at = words.at || (own && ((own.pressed || {}).at || own.updatedAt || own.date));
        if (own) return list.map((a) => (a.id === own.id ? JTF.tracker.advance(a, { ...event, at }) : a));
        const entry = {
          ...page,
          id: JTF.util.uid(),
          date: event.at,
          updatedAt: event.at,
          filled: 0,
          profile: profile.name,
        };
        delete entry.follows;
        return [JTF.tracker.advance(entry, event), ...list];
      });
      return { ok: true, go: false, said: 'It’s in Applications now, as sent.' };
    }

    /** An answer given on the page: what was pressed is begun again, or what came of it is said there. */
    async function press(tabId, id) {
      const q = await read(askKey(tabId));
      const r = await answer(tabId, id);
      if (!r.ok) {
        const error = 'That question was about another page, or is answered already. Press Fill again.';
        await showToast(tabId, error, { duration: 8000 });
        return { error };
      }
      if (!r.go && r.said) await showToast(tabId, r.said, { duration: 8000 });
      const begin = r.go && again[q.way];
      return begin ? begin(tabId, q.press || {}) : r;
    }

    /**
     * The toolbar button on a page of a job you have applied to: “Sent”, by the page's address alone (its number), so that
     * it is there before anything is pressed. On any other page it says what it says elsewhere (updateBadge's number).
     */
    async function mark(tabId, url) {
      if (!/^https?:/.test(url || '')) return;
      // Every page of every tab comes by here: the log (up to 2,000 entries) is read once, until it changes.
      const apps = await (sent = sent || sentOnes());
      const hit = apps.length ? earlier(apps, byAddress(url, ''), Date.now()) : null;
      const went = !!hit && hit.sure === 'sure';
      // (A new page drops a tab's own badge by itself; one that changes its address without loading doesn't.)
      if (!went && (await api.action.getBadgeText({ tabId })) !== SENT_BADGE) return;
      const title = went ? `JobToFill: you applied to this ${dayWords(hit.at)}` : await api.action.getTitle({});
      if (went) await api.action.setBadgeBackgroundColor({ tabId, color: '#b45309' });
      await api.action.setBadgeText({ tabId, text: went ? SENT_BADGE : null });
      await api.action.setTitle({ tabId, title });
    }

    let sent = null; // a promise of the applications sent, whichever profile they went with
    const sentOnes = async () => (await store.getHistory()).filter((a) => JTF.tracker.sentAt(a));

    api.tabs.onUpdated.addListener((tabId, info, tab) => {
      if (info.url || info.status === 'complete') mark(tabId, (tab && tab.url) || info.url).catch(() => {});
    });
    api.storage.onChanged.addListener(async (changes, where) => {
      if (where !== 'local' || !changes.history) return;
      sent = null;
      for (const tab of await api.tabs.query({ active: true }).catch(() => []))
        await mark(tab.id, tab.url).catch(() => {});
    });
    api.tabs.onRemoved.addListener((tabId) => {
      area()
        .remove([askKey(tabId), wentKey(tabId)])
        .catch(() => {});
    });

    return { ask, show, view, answer, press, went: forEntry, look, sentFor, mark };
  }

  const before = { JUST_SENT, LEFT, SEASON, dayWords, jobName, pick, actionsOf, earlier, namesOf, create };
  JTF.before = before;
  if (typeof module === 'object' && module.exports) module.exports = before;
})(globalThis);
