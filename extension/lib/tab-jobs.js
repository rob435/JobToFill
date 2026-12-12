/* JobToFill — application state that belongs to one browser tab. */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  function create({ api, store, readJobPages, findPosting, cantRun }) {
    const { util, application } = JTF;
    const lookups = new Map();

    /*
     * The job pages each tab showed before, newest first. Many application sites drop the job from
     * their address (SuccessFactors sends everyone to apply.careers.hsbc.com/), so the job page the user
     * clicked "Apply" on is often the only way back to the posting, and this works without the history
     * permission. Only pages that look job related are kept, at most a dozen for a few hours, in session
     * storage: in memory only, gone when the browser closes, never sent anywhere.
     */
    const TRAIL_MAX = 12;
    const TRAIL_AGE = 3 * 3600e3;
    const JOBBY =
      /job|career|vacanc|position|opening|role|intern|graduate|placement|apply|recruit|talent|hiring|posting|requisition|stellen|emploi|empleo|lavoro|vagas|greenhouse|lever\.co|ashby|workday|myworkday|icims|smartrecruiters|successfactors|taleo|oraclecloud|workable|teamtailor|recruitee|jobvite|bamboohr|breezy|pinpoint|eightfold|avature|phenom/i;
    const trailKey = (tabId) => `trail:${tabId}`;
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
      if (!JOBBY.test(url) && !JOBBY.test(title)) return;
      editTrail(tab.id, (list) => {
        const old = list.find((t) => t.url === url);
        if (old && old.title === (title || old.title) && Date.now() - old.at < 60e3 && list[0] === old) return null;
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
    // (Chromium leaves openerTabId out of onCreated for some new tabs, so it's looked up again.)
    api.tabs.onCreated.addListener((tab) => {
      if (tab.incognito) return;
      // Queue the copy immediately. An opener predates its child, so reads only wait in one direction.
      editTrail(tab.id, async (list) => {
        const opener = tab.openerTabId ?? (await api.tabs.get(tab.id).catch(() => ({}))).openerTabId;
        if (opener == null || opener === tab.id) return null;
        const from = await readTrail(opener);
        return from.length ? [...list, ...from.filter((t) => !list.some((x) => x.url === t.url))] : null;
      });
    });
    api.tabs.onRemoved.addListener((tabId) => {
      lookups.delete(tabId);
      enqueue(tabId, async () => {
        await trailArea()?.remove(trailKey(tabId));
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
      context.frames = frames.map((f) => f.url).filter(Boolean);
      const here = application.pageUrl(context.url);
      // readTrail waits for the opener snapshot. Never import the opener's later browsing.
      context.trail = (await readTrail(tabId)).filter((t) => t.url !== here);
      return context;
    }

    // Cache eligibility is the same decision as reusing a saved answer. Even the location
    // of an earlier job can change the answer to a work authorisation question.
    async function knownTabJob(tabId, url, profileId, trail) {
      const cached = await store.getTabJob(tabId);
      if (!cached?.job || !cached.profileId) return null;
      const where = {
        tabId,
        url,
        profileId: profileId || (await store.getSettings()).activeProfileId,
        trail: trail || (await readTrail(tabId)),
      };
      return application.matches({ ...cached, tabId }, where) ? cached.job : null;
    }

    // Duplicate requests for one page share the same lookup, including the external posting reader.
    // An older request must never repopulate the cache after another job supersedes it.
    async function jobFor(tabId) {
      const [tab, settings] = await Promise.all([api.tabs.get(tabId).catch(() => null), store.getSettings()]);
      const route = application.pageUrl(tab?.url);
      if (!route) return null;
      const profileId = settings.activeProfileId;
      const pending = lookups.get(tabId);
      if (pending?.route === route && pending.profileId === profileId) return pending.done;
      const request = { route, profileId };
      lookups.set(tabId, request);
      try {
        request.done = resolveJob(tabId, tab.url, request);
        return await request.done;
      } finally {
        if (lookups.get(tabId) === request) lookups.delete(tabId);
      }
    }

    async function resolveJob(tabId, url, request) {
      const { profileId, route } = request;
      const trail = await readTrail(tabId);
      const cached = await knownTabJob(tabId, url, profileId, trail);
      if (cached) return lookups.get(tabId) === request ? cached : null;
      const letter = await store.letterFor({ profileId, tabId, url, trail });
      if (lookups.get(tabId) !== request) return null;
      const job = letter?.analysis ? jobFromLetter(letter, url) : await jobFromPage(tabId, profileId, url);
      const [tab, settings] = await Promise.all([api.tabs.get(tabId).catch(() => null), store.getSettings()]);
      if (
        !job ||
        lookups.get(tabId) !== request ||
        application.pageUrl(tab?.url) !== route ||
        settings.activeProfileId !== profileId
      )
        return null;
      await store.setTabJob(tabId, { host: new URL(url).hostname, url, profileId, job });
      return job;
    }

    function jobFromLetter(letter, url) {
      const a = letter.analysis;
      const p = letter.posting || {};
      const list = (label, xs) => (xs && xs.length ? `${label}: ${xs.join('; ')}` : '');
      return {
        company: a.company || p.company || '',
        title: a.role || p.title || '',
        location: a.location || p.location || '',
        url: p.url || url,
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

    async function jobFromPage(tabId, profileId, url) {
      const context = await jobContext(tabId);
      const sameCompany = (p) =>
        !!p &&
        !!p.company &&
        !!context.company &&
        util.normalize(p.company).split(' ')[0] === util.normalize(context.company).split(' ')[0];
      const fits = (f) =>
        !!f &&
        !!f.posting &&
        (['same', 'likely'].includes(f.verdict) || (f.verdict === 'unsure' && sameCompany(f.posting)));
      let found = await findPosting(context).catch(() => null);
      // A recruiter's follow-up names the employer but no job (Greenhouse's "Addepar Internship Questionnaire"): when
      // nothing else is found, the application it follows, from the log, does, and its job page is read as if you had
      // given its address. Never ahead of what the page itself leads to (a second role at the same firm).
      const followed = !fits(found) ? await followedApplication(context, profileId).catch(() => null) : null;
      if (followed) {
        Object.assign(context, {
          pasted: followed.jobUrl || followed.url,
          company: followed.company || context.company,
          title: followed.role || context.title,
          location: followed.location || context.location,
        });
        found = (await findPosting(context).catch(() => null)) || found;
      }
      const ok = fits(found);
      // (Not an application step's text, which the finder has weighed already: Greencore's "Question Summary".)
      const onPage =
        context.posting &&
        !(context.ats && context.ats.stage === 'application') &&
        String(context.posting.description || '').split(/\s+/).length > 120
          ? context.posting
          : null;
      const posting = (ok && found.posting) || onPage;
      const hint = (found && found.hint) || null;
      // A posting that says little comes with the employer's own pages and its postings for other offices (find()).
      const more = ok && posting === found.posting && Array.isArray(found.extra) ? found.extra : [];
      return {
        company: (posting && posting.company) || context.company || (hint && hint.company) || '',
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
      };
    }

    /**
     * The application in the log a page follows up, when the page is about no job of its own (no posting, no job id: a
     * recruiter's questionnaire): the one whose employer its heading or words name, as an email of theirs would be put on
     * it (tracker.match: the role decides between two at one firm). Null when none is, or it can't tell which.
     */
    async function followedApplication(context, profileId) {
      if (!context || context.posting || (context.jobIds || []).length || (context.ats && context.ats.jobId))
        return null;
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

    return { readTrail, jobContext, knownTabJob, jobFor };
  }
  JTF.tabJobs = { create };
  if (typeof module === 'object' && module.exports) module.exports = JTF.tabJobs;
})(globalThis);
