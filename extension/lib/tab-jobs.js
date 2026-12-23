/* JobToFill — application state that belongs to one browser tab. */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  /**
   * What the job found for a tab adds to its application's entry of the log, or null. A one-page form is logged by its
   * first fill, before the posting behind it is read: its employer, role, place, posting and closing day are put in then.
   * Only what the entry has nothing for (a step's heading, “My information”, is no role), and never on one that was sent or
   * put away, nor from another job or another employer's.
   */
  function completion(entry, job) {
    const { application, tracker } = JTF;
    if (!entry || !job || entry.old || tracker.standing(entry) !== 'filled') return null;
    if ([entry.url, entry.jobUrl].some((url) => application.otherJob(url, job.url))) return null;
    if (entry.company && job.company && application.sameFirm(entry.company, job.company) === false) return null;
    const out = {};
    const put = (key, value, max) => value && !entry[key] && (out[key] = String(value).slice(0, max));
    // (With no posting behind it, a job is only what the page said, which the fill read already.)
    if (job.description || job.summary) {
      put('company', job.company, 120);
      put('location', job.location, 120);
      // (A page that doesn't say whose job it is hardly names it: “Apply now” is logged as a role called “now”.)
      const guessed = !entry.company || !tracker.roleKey(entry.role);
      const role = tracker.roleKey(job.title) ? job.title.slice(0, 160) : '';
      if (guessed && role && role !== entry.role) out.role = role;
      if (job.url !== entry.url) put('jobUrl', job.url);
    }
    put('closes', job.closes);
    return Object.keys(out).length ? out : null;
  }

  // What a form about an application already made calls itself ("Addepar Internship Questionnaire", "Further
  // questions", "Your interview"; "Graduate Quantity Surveyor" is a job).
  const FOLLOWS =
    /questionnaire|\bsurvey\b|follow[- ]?up|supplement|(additional|further|more|a few) (questions|information|details)|\binterview\b|next (step|stage|round)/i;
  const followsUp = (title) => FOLLOWS.test(title || '');

  /** Does a page say it follows an application already made, and is about no job of its own (no posting, no job id)? */
  function isFollowUp(context) {
    if (!context || context.posting || (context.jobIds || []).length || (context.ats && context.ats.jobId))
      return false;
    return /\/application_form\//.test(context.url || '') || followsUp(context.title);
  }

  /**
   * `findPosting(context, opts)` and `moreAbout(context, posting, opts)`: jobpage.find and jobpage.related, where a
   * DOMParser is; `scrape(url)`: a page read in a background tab; `judge(context, posting)`: the AI's opinion on whether
   * a posting is this job ({ same, confidence, reason, usage }), or null when there is none to ask.
   */
  function create({ api, store, readJobPages, findPosting, moreAbout, scrape, judge, firmSite, cantRun, answersWait }) {
    const { util, application, jobpage } = JTF;
    const ANSWERS_WAIT = answersWait || 25e3; // how long the AI's answers wait for the job to be found
    const lookups = new Map();

    /*
     * The job pages each tab showed before, newest first. Many application sites drop the job from
     * their address (SuccessFactors sends everyone to apply.careers.hsbc.com/), so the job page the user
     * clicked "Apply" on is often the only way back to the posting, and this works without the history
     * permission. Only pages that look job related are kept, at most a dozen for a few hours, in session
     * storage: in memory only, gone when the browser closes, never sent anywhere.
     *
     * Each says where the tab went from there, so that a page reached straight from an application is told from one
     * reached by way of somewhere else: `next`, the site that followed it, sign-in pages aside; `opened`, that a link on
     * it opened this tab.
     */
    const TRAIL_MAX = 12;
    const TRAIL_AGE = 3 * 3600e3;
    const JOBBY =
      /job|career|vacanc|position|opening|role|intern|graduate|placement|apply|recruit|talent|hiring|posting|requisition|stellen|emploi|empleo|lavoro|vagas|greenhouse|lever\.co|ashby|workday|myworkday|icims|smartrecruiters|successfactors|taleo|oraclecloud|workable|teamtailor|recruitee|jobvite|bamboohr|breezy|pinpoint|eightfold|avature|phenom/i;
    const trailKey = (tabId) => `trail:${tabId}`;
    const openersKey = (tabId) => `openers:${tabId}`;
    const trailArea = () => (api.storage && api.storage.session) || null;
    const trailQueue = new Map();

    async function storedTrail(tabId) {
      const area = trailArea();
      if (!area || tabId == null) return [];
      const got = await area.get(trailKey(tabId)).catch(() => ({}));
      const now = Date.now();
      const entries = got[trailKey(tabId)];
      return (Array.isArray(entries) ? entries : []).filter((t) => t && t.url && now - t.at < TRAIL_AGE);
    }

    // A read following a URL change must see the pending navigation. Writers never wait on themselves.
    async function readTrail(tabId) {
      await trailQueue.get(tabId);
      return storedTrail(tabId);
    }

    /**
     * The tabs this one was opened from, nearest first: "Apply" often opens the form in a new tab, and what was written
     * for the job in the first is for the form in the second.
     */
    async function readOpeners(tabId) {
      await trailQueue.get(tabId);
      return storedOpeners(tabId);
    }

    async function storedOpeners(tabId) {
      const area = trailArea();
      if (!area || tabId == null) return [];
      const got = (await area.get(openersKey(tabId)).catch(() => ({})))[openersKey(tabId)];
      return Array.isArray(got) ? got : [];
    }

    function enqueue(tabId, operation) {
      const done = (trailQueue.get(tabId) || Promise.resolve()).then(operation).catch(() => {});
      trailQueue.set(tabId, done);
      done.then(() => {
        if (trailQueue.get(tabId) === done) trailQueue.delete(tabId);
      });
      return done;
    }

    function editTrail(tabId, change) {
      const area = trailArea();
      if (!area) return Promise.resolve();
      return enqueue(tabId, async () => {
        const next = await change(await storedTrail(tabId));
        if (next) await area.set({ [trailKey(tabId)]: next.slice(0, TRAIL_MAX) });
      });
    }

    function noteVisit(tab, withTitle) {
      if (!tab || tab.incognito || !/^https?:\/\//.test(tab.url || '')) return;
      const url = application.pageUrl(tab.url);
      const at = Date.now();
      const title = withTitle && tab.title && tab.title !== tab.url ? String(tab.title).slice(0, 200) : '';
      const host = new URL(url).hostname;
      if (!application.signInHost(host))
        editTrail(tab.id, ([last, ...rest]) =>
          last && !last.next && new URL(last.url).hostname !== host ? [{ ...last, next: host }, ...rest] : null,
        );
      if (!JOBBY.test(url) && !JOBBY.test(title)) return;
      editTrail(tab.id, (list) => {
        const old = list.find((t) => t.url === url);
        const same = old && list[0] === old && !old.next && old.title === (title || old.title);
        if (same && Date.now() - old.at < 60e3) return null;
        const entry = { url, title: title || (old && old.title) || '', at };
        return [entry, ...list.filter((t) => t.url !== url)];
      });
    }

    api.tabs.onUpdated.addListener((tabId, info, tab) => {
      if (info.url) {
        if (lookups.get(tabId)?.route !== application.pageUrl(info.url)) lookups.delete(tabId);
        noteVisit(tab, false);
      } else if (info.title || info.status === 'complete') noteVisit(tab, true);
    });
    // "Apply" often opens the form in a new tab: it starts with the trail of the tab it came from.
    // (Chromium leaves openerTabId out of onCreated for some new tabs, so it's looked up again. It gives a tab you open
    // yourself, on its new-tab page, the one you were on: what you type there may be another job altogether.)
    const NEW_TAB = /^(?:[a-z-]+:\/\/(?:newtab|new-tab-page)|about:(?:newtab|home))\b/i;
    api.tabs.onCreated.addListener((tab) => {
      if (tab.incognito || NEW_TAB.test(tab.pendingUrl || tab.url || '')) return;
      // Queue the copy immediately. An opener predates its child, so reads only wait in one direction.
      editTrail(tab.id, async (list) => {
        const opener = tab.openerTabId ?? (await api.tabs.get(tab.id).catch(() => ({}))).openerTabId;
        if (opener == null || opener === tab.id) return null;
        const openers = [opener, ...(await readOpeners(opener))].slice(0, 5);
        await trailArea().set({ [openersKey(tab.id)]: openers });
        const from = (await readTrail(opener)).filter((t) => !list.some((x) => x.url === t.url));
        const shown = application.pageUrl((await api.tabs.get(opener).catch(() => ({}))).url);
        // (The page the link was on, unless that one is no job's: Trackr's list, a search.)
        if (from.length && !list.length) from[0] = { ...from[0], next: '', opened: from[0].url === shown };
        return from.length ? [...list, ...from] : null;
      });
    });
    api.tabs.onRemoved.addListener((tabId) => {
      lookups.delete(tabId);
      enqueue(tabId, async () => {
        await trailArea()?.remove([trailKey(tabId), openersKey(tabId)]);
        await store.removeTabJob(tabId);
      });
    });

    /**
     * What the application open in a tab says about the job. The top frame describes the page; a frame
     * (iCIMS, embedded Greenhouse boards) may hold the actual posting.
     */
    async function jobContext(tabId) {
      const frames = await readJobPages(tabId);
      const top = frames.find((f) => f.frameId === 0 && f.url) || frames.find((f) => f.url);
      if (!top) throw new Error(cantRun);
      const context = { ...top };
      if (frames.some((f) => f.humanApplication)) context.humanApplication = true;
      const best = (f) => (f.posting && f.posting.description ? f.posting.description.length : 0);
      // Job recommendation widgets can contain a longer posting than the actual page.
      // A conflicting public ID on the same board outweighs the length of its description.
      const consistent = (url) => {
        const a = application.jobIdentity(top.url);
        const b = application.jobIdentity(url);
        const sameBoard = a.host === b.host || (a.board && a.board === b.board);
        return !sameBoard || !application.otherJob(top.url, url);
      };
      const framed = frames
        .filter((f) => f !== top && best(f) > best(top) && consistent(f.url) && consistent(f.posting.url))
        .sort((a, b) => best(b) - best(a))[0];
      if (framed && best(framed) > 400) {
        context.posting = framed.posting;
        context.framePosting = framed.url;
      }
      for (const f of frames) if (f !== top && f.title && !context.title) context.title = f.title;
      // (The board's form inside the employer's page names it where the page's address only guesses: "Qube Research &
      // Technologies" on www.qube-rt.com, HNI's empty page around Jobvite.)
      const named = (f) => f !== top && f.ats && f.ats.name && f.company && !f.companyGuessed && consistent(f.url);
      const frame = !context.company || context.companyGuessed ? frames.find(named) : null;
      if (frame) Object.assign(context, { company: frame.company, companyGuessed: false });
      context.frames = frames.map((f) => f.url).filter(Boolean);
      const here = application.pageUrl(context.url);
      // readTrail waits for the opener snapshot. Never import the opener's later browsing.
      context.trail = (await readTrail(tabId)).filter((t) => t.url !== here);
      return context;
    }

    // Cache eligibility is the same decision as reusing a saved answer. Even the location
    // of an earlier job can change the answer to a work authorisation question.
    async function cachedFor(tabId, url, profileId, trail) {
      const openers = await readOpeners(tabId);
      const where = {
        tabId,
        openers,
        url,
        profileId: profileId || (await store.getSettings()).activeProfileId,
        trail: trail || (await readTrail(tabId)),
      };
      for (const id of [tabId, ...openers]) {
        const cached = await store.getTabJob(id);
        if (!cached?.job || !cached.profileId || !application.matches({ ...cached, tabId: id }, where)) continue;
        if (!(await anothersPage(cached, where))) return cached;
      }
      return null;
    }

    /** Does the tab show another job's own page, on the same site at an address that names none ("acme.com/careers/trader")? */
    async function anothersPage(cached, { tabId, url, trail }) {
      const said = application.relation(cached, { url, trail }, cached.at);
      if (said !== 'unknown') return said === 'other';
      const page = await jobContext(tabId).catch(() => null);
      return application.relation(cached, { url, trail, page }, cached.at) === 'other';
    }

    const knownTabJob = async (tabId, url, profileId, trail) =>
      ((await cachedFor(tabId, url, profileId, trail)) || {}).job || null;

    /** The page a tab shows and whose application it is: what a search for its job must still hold when it is done. */
    async function whereNow(tabId) {
      const [tab, settings] = await Promise.all([api.tabs.get(tabId).catch(() => null), store.getSettings()]);
      return { tab, route: application.pageUrl(tab?.url), profileId: settings.activeProfileId, settings };
    }

    // Duplicate requests for one page share the same search, whoever asks (the AI's answers while the studio looks too).
    // An older request must never repopulate the cache after another job supersedes it.
    async function shared(tabId, here, again, look) {
      const { route, profileId } = here;
      const pending = lookups.get(tabId);
      if (!again && pending?.route === route && pending.profileId === profileId) return pending.done;
      const request = { route, profileId };
      lookups.set(tabId, request);
      try {
        request.done = look(() => lookups.get(tabId) === request);
        return await request.done;
      } finally {
        if (lookups.get(tabId) === request) lookups.delete(tabId);
      }
    }

    /**
     * What the AI's answers are told about the job: the one found for this application, or its letter's. They wait for a
     * look that takes long (a job page read in a background tab) only so long: then they go by the form's own words, and
     * what the look finds is there for the letter and for the answers after.
     */
    async function jobFor(tabId) {
      const here = await whereNow(tabId);
      if (!here.route) return null;
      const looked = jobLook(tabId, here).then((out) => (out && out.job) || null);
      let timer;
      const late = new Promise((resolve) => (timer = setTimeout(resolve, ANSWERS_WAIT, 'late')));
      const job = await Promise.race([looked, late]).finally(() => clearTimeout(timer));
      if (job !== 'late') return job;
      looked.catch(() => {});
      const now = await whereNow(tabId);
      if (now.route !== here.route || now.profileId !== here.profileId) return null;
      return jobOf(await jobContext(tabId), { posting: null }, here.tab.url);
    }

    function jobLook(tabId, here) {
      const { profileId } = here;
      return shared(tabId, here, false, async (current) => {
        const url = here.tab.url;
        const trail = await readTrail(tabId);
        const cached = await cachedFor(tabId, url, profileId, trail);
        if (cached) return current() ? cached : null;
        const letter = await store.letterFor({ profileId, tabId, openers: await readOpeners(tabId), url, trail });
        if (!letter?.analysis) return current() ? search(tabId, here, current) : null;
        return keep(tabId, here, current, { job: jobFromLetter(letter, url) });
      });
    }

    /**
     * The job behind the application in a tab, with where its description came from and how whole it is:
     * { context, found, job }, or { error }. Read once per application: `again` looks afresh, `pasted` reads the address
     * the person gave instead.
     */
    async function findJob(tabId, { pasted = '', again = false } = {}) {
      const here = await whereNow(tabId);
      if (!here.route) return { error: cantRun };
      if (!pasted && !again) {
        const cached = await cachedFor(tabId, here.tab.url, here.profileId);
        if (cached?.found?.posting && !lookups.has(tabId))
          return { context: await jobContext(tabId), found: cached.found, job: cached.job };
      }
      const out = await shared(tabId, here, !!pasted || again, (current) => search(tabId, here, current, pasted));
      if (!out) return { error: 'The application tab moved to another page while JobToFill looked for the job.' };
      // The answers' own look can have ended at a letter: the page is still wanted here.
      return out.context
        ? out
        : { ...out, context: await jobContext(tabId), found: out.found || { posting: null, tried: [] } };
    }

    /** Keep what a look found for the tab, unless the tab moved on (or another look took over) meanwhile. */
    async function keep(tabId, here, current, out) {
      const now = await whereNow(tabId);
      if (!current() || now.route !== here.route || now.profileId !== here.profileId) return null;
      const url = here.tab.url;
      const { job, found = null } = out;
      if (job)
        await store.setTabJob(tabId, { host: new URL(url).hostname, url, profileId: here.profileId, job, found });
      return out;
    }

    /** Pages this browser visited that may be the job's, once “Also look in my browsing history” is switched on. */
    async function visited(context, settings, tab) {
      if (!settings.searchHistory || tab.incognito) return [];
      const allowed = await api.permissions.contains({ permissions: ['history'] }).catch(() => false);
      if (!allowed || !api.history) return [];
      const lists = await Promise.all(
        jobpage.historyQuery(context, Date.now()).map((q) => api.history.search(q).catch(() => [])),
      );
      return lists.flat().map(({ url, title, lastVisitTime }) => ({ url, title, lastVisitTime }));
    }

    /** This job's page where it is open in another tab, read as it stands there: no request, and signed in if you are. */
    async function openElsewhere(tab, context) {
      const others = (await api.tabs.query({}).catch(() => [])).filter(
        (t) => t.id !== tab.id && !!t.incognito === !!tab.incognito && !t.discarded && t.status === 'complete',
      );
      const read = await Promise.all(
        jobpage.openTabCandidates(context, others).map(async (c) => {
          const wait = new Promise((resolve) => setTimeout(resolve, 5000, []));
          const [page] = await Promise.race([readJobPages(c.id, [0]).catch(() => []), wait]);
          const posting = page && page.posting;
          return posting && posting.description
            ? {
                url: page.url || c.url,
                reason: c.reason,
                weight: Math.min(c.weight, 0.95),
                posting: { url: page.url || c.url, ...posting },
              }
            : null;
        }),
      );
      return read.filter(Boolean);
    }

    const sameCompany = (context, p) =>
      !!p &&
      !!p.company &&
      !!context.company &&
      util.normalize(p.company).split(' ')[0] === util.normalize(context.company).split(' ')[0];
    const fits = (context, f) =>
      !!f &&
      !!f.posting &&
      (['same', 'likely', 'pasted'].includes(f.verdict) || (f.verdict === 'unsure' && sameCompany(context, f.posting)));

    /**
     * Pages built entirely by scripts come back empty when fetched, and some sites block or throttle plain fetches (403,
     * 429, 503; Meta Careers answers 400 to a fetch it doesn't take for a browser's): read those in a background tab, as
     * the person would see them. So too when all there was is the text on an application step ("the job's own page didn't
     * confirm it"): the job's page may only show itself to a browser.
     */
    const samePage = (a, b) => application.pageUrl(a) === application.pageUrl(b);
    async function throughTabs(context, found) {
      const onlyThisPage = found.verdict === 'likely' && found.source === context.url;
      if (found.posting && found.verdict !== 'different' && !onlyThisPage) return;
      const blocked = /HTTP (400|401|403|429|5\d\d)|timed out|failed:/i;
      // Job board data addresses: worth fetching, but there is no page to open in a tab.
      const data = /\/api\/|\/wday\/cxs\/|graphql|\.json(\?|$)|[?&]format=json/i;
      const shells = (found.tried || [])
        .filter((t) => /empty|no posting|shell|script/i.test(t.outcome || '') || blocked.test(t.outcome || ''))
        // (Never the application itself, which was read as it stands in its own tab.)
        .filter((t) => /^https?:/.test(t.url || '') && !data.test(t.url) && !samePage(t.url, context.url))
        .filter((t, i, all) => all.findIndex((x) => x.url === t.url) === i)
        .slice(0, 2);
      for (const t of shells) {
        const page = await scrape(t.url).catch(() => null);
        if (!page || !page.posting || !page.posting.description) continue;
        const cmp = jobpage.compare(context, page.posting);
        const chosen = !!context.pasted;
        found.tried.push({ url: t.url, outcome: `read in a background tab: ${cmp.verdict}` });
        if (!chosen && (onlyThisPage ? cmp.verdict !== 'same' : cmp.verdict === 'different')) continue;
        Object.assign(found, { posting: page.posting, verdict: cmp.verdict, reasons: cmp.reasons, source: t.url });
        return;
      }
    }

    /**
     * The application page's own text as the job, when nothing better was found (many put the description above the form):
     * only one that reads as a description, never a form, a privacy notice or a teaser; nor, unless it is whole, an
     * application step's text (Greencore's "Question Summary"). (A page that is all a form keeps only the words it opens
     * with, which name the employer at best: jobpage.advert says which it is.)
     */
    function ownText(context) {
      const step = !!(context.ats && context.ats.stage === 'application');
      const own = !step && context.posting;
      if (own && jobpage.words(own.description) > 120 && jobpage.completeness(own.description) !== 'none') return own;
      const text = String(context.pageText || '');
      if (jobpage.words(text) < 150 || jobpage.completeness(text) !== 'full' || !jobpage.advert(text)) return null;
      const { url, title, company, location } = context;
      return { url, title, company, location, description: text.slice(0, 15000), jobIds: [], source: 'page-text' };
    }

    /** One search for the job behind an application: see findJob. */
    async function search(tabId, here, current, pasted = '') {
      const { settings, profileId, tab } = here;
      let context = await jobContext(tabId);
      if (context.humanApplication) return { context, found: { posting: null, tried: [], noAi: true }, job: null };
      if (pasted) context = { ...context, pasted, links: [{ url: pasted, text: 'pasted' }] };
      const [items, read] = pasted
        ? [[], []]
        : await Promise.all([visited(context, settings, tab), openElsewhere(tab, context)]);
      const look = async (ctx) => {
        const f = await findPosting(ctx, { items, read, related: false }).catch((err) => ({
          posting: null,
          verdict: null,
          reasons: [],
          tried: [{ url: ctx.url, outcome: `failed: ${String((err && err.message) || err)}` }],
        }));
        f.tried = f.tried || [];
        await throughTabs(ctx, f);
        return f;
      };
      let found = await look(context);
      // A recruiter's follow-up names the employer but no job (Greenhouse's "Addepar Internship Questionnaire"): when
      // nothing else is found, the application it follows, from the log, does, and its job page is read as if you had
      // given its address. Never ahead of what the page itself leads to (a second role at the same firm).
      const followed =
        !pasted && !fits(context, found) ? await followedApplication(context, profileId).catch(() => null) : null;
      if (followed) {
        const at = {
          ...context,
          pasted: followed.jobUrl || followed.url,
          company: followed.company || context.company,
          title: followed.role || context.title,
          location: followed.location || context.location,
        };
        const other = await look(at);
        if (other.posting) found = { ...other, tried: [...found.tried, ...other.tried] };
        context = { ...at, pasted: undefined };
      }
      if (!fits(context, found) || found.verdict === 'different') {
        const own = pasted ? null : ownText(context);
        if (own)
          Object.assign(found, {
            posting: own,
            verdict: 'likely',
            reasons: ['the text of the application page itself: nothing confirmed it elsewhere'],
            source: context.url,
          });
      }
      // The posting asks for applicants' own words: said by whoever asked, and nothing of it goes to a model.
      const noAi = !!found.posting && util.applicationDisallowsAi(found.posting.description);
      // Not sure? A quick second opinion from the model, before anything is written for the wrong job.
      if (found.posting && found.verdict === 'unsure' && !pasted && !noAi) {
        const second = await judge(context, found.posting).catch(() => null);
        if (second) {
          found.usage = second.usage;
          const say = second.reason || (second.same ? 'same job' : 'different job');
          found.reasons = [...(found.reasons || []), `AI check: ${say}`];
          if (second.confidence >= 0.7) found.verdict = second.same ? 'likely' : 'different';
        }
      }
      if (pasted && found.posting)
        Object.assign(found, { verdict: 'pasted', reasons: ['you chose this page'], source: pasted });
      // A posting that says little about the work (3i's "Please register your interest… by clicking Apply"): the same
      // programme's postings for other offices and the employer's own pages are read beside it.
      if (found.posting && found.verdict !== 'different' && jobpage.thin(found.posting.description)) {
        const site = await firmSite(found.posting.company || context.company).catch(() => '');
        const more = await moreAbout(context, found.posting, { items, site }).catch(() => null);
        found.tried.push(...((more && more.tried) || []));
        found.extra = (more && more.extra) || [];
        found.posting = { ...found.posting, thin: true, related: found.extra };
      }
      found.quality = found.posting ? jobpage.completeness(found.posting.description) : 'none';
      found.fits = fits(context, found);
      // (The letter reads the posting alone: its employer is the one settled on.)
      if (found.posting && found.fits)
        found.posting = { ...found.posting, company: jobpage.employerOf(found.posting, context, found.hint) };
      if (noAi) Object.assign(found, { noAi, fits: true });
      return keep(tabId, here, current, { context, found, job: jobOf(context, found, here.tab.url) });
    }

    /** Where a description came from and how whole it is, for the popup and the page: { url, title, words, quality }. */
    const sourceOf = (found) =>
      found && found.posting
        ? {
            url: found.source || found.posting.url || '',
            title: found.posting.title || '',
            words: jobpage.words(found.posting.description),
            quality: found.quality,
            verdict: found.verdict,
          }
        : { quality: 'none' };

    function jobFromLetter(letter, url) {
      const a = letter.analysis;
      const p = letter.posting || {};
      const list = (label, xs) => (xs && xs.length ? `${label}: ${xs.join('; ')}` : '');
      return {
        company: a.company || p.company || '',
        title: a.role || p.title || '',
        location: a.location || p.location || '',
        url: p.url || url,
        closes: p.closes || '',
        source: p.source || { url: p.url || '', title: p.title || '' },
        brief: a,
        summary: [
          a.summary,
          a.team && `Team: ${a.team}`,
          list('Responsibilities', a.responsibilities),
          list('Requirements', a.requirements),
          list('Values', a.values),
          a.asks && `The employer asks applicants to cover: ${a.asks}`,
        ]
          .filter(Boolean)
          .join('\n'),
      };
    }

    /** A closing date still to come, or '': one on Trackr's list that has gone by was last year's. */
    const open = (day) => (day && Date.parse(`${day}T23:59`) >= Date.now() ? day : '');

    /** What the AI's answers are told of a job found: only a posting that is this one's, else what the page says. */
    function jobOf(context, found, url) {
      const posting = found.fits ? found.posting : null;
      const hint = found.hint || null;
      // A posting that says little comes with the employer's own pages and its postings for other offices.
      const more = posting && Array.isArray(found.extra) ? found.extra : [];
      return {
        company: jobpage.employerOf(posting, context, hint),
        title: (posting && posting.title) || (hint && hint.programme) || context.title || '',
        location: (posting && posting.location) || context.location || ((hint && hint.locations) || []).join(', '),
        url: (posting && posting.url) || url,
        description: [
          (posting && posting.description) || '',
          ...more.map((x) => `More about the job (${x.reason}: ${x.title}):\n${x.text}`),
        ]
          .filter(Boolean)
          .join('\n\n'),
        companyNotes: (hint && hint.about) || '',
        // The day its form closes: the posting's own, else Trackr's.
        closes: (posting && posting.closes) || (hint && open(hint.deadline)) || '',
        source: sourceOf(posting ? found : null),
      };
    }

    /**
     * The application in the log a page follows up, when the page is about no job of its own (no posting, no job id: a
     * recruiter's questionnaire): the one whose employer its heading or words name, as an email of theirs would be put on
     * it (tracker.match: the role decides between two at one firm). Null when none is, it can't tell which, or the page
     * doesn't say it follows one: “Risk Analyst” at a firm you applied to for “Operations Analyst” is another application.
     */
    async function followedApplication(context, profileId) {
      if (!isFollowUp(context)) return null;
      const apps = (await store.getHistory()).filter(
        (h) => (!h.profileId || h.profileId === profileId) && h.url !== context.url && (h.company || h.title),
      );
      const page = {
        subject: context.title || '',
        text: String(context.pageText || '').slice(0, 4000),
        at: Date.now(),
      };
      const hit = globalThis.JTF.tracker.match(page, apps);
      return (hit && hit.id && apps.find((a) => a.id === hit.id)) || null;
    }

    return { readTrail, readOpeners, jobContext, knownTabJob, jobFor, findJob, sourceOf };
  }
  JTF.tabJobs = { create, followsUp, isFollowUp, completion };
  if (typeof module === 'object' && module.exports) module.exports = JTF.tabJobs;
})(globalThis);
