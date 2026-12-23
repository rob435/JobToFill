/*
 * JobToFill — the employer a form is to, and what you have had to do with it: what the rules go by for “Have you applied
 * to us before?”, “Have you worked here before?” and “How did you hear about us?”, beyond your profile. It reads the
 * log, the job the tab is known to be about, its address and where it has been, and says nothing where the employer
 * isn't certain.
 *
 *   past(apps, here, now, opts)  → the applications sent to this employer before this one, newest first
 *   heardFrom(url, trail)        → 'Trackr' where the job was opened from there, or ''
 *   yours(apps, profile, profiles) → the log, with what you sent under another profile of your own as this one's
 *   roleOf(role)                 → a role without its number
 *   create({ … })                → { about(tab, profile, known), toTell(tab, profile) }, for the background
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;

  // A fill of a job sent less than this ago is the same sitting (store.addHistory): its thank-you page, a step after it.
  const SITTING = 3600e3;
  // A form about an application already made ("Addepar Internship Questionnaire", "Additional information"): that one is
  // no application before it.
  const FOLLOWS =
    /questionnaire|survey|follow[- ]?up|supplement|(additional|further|more|a few) (questions|information|details)|\binterview\b|next (step|stage|round)/i;

  const HEADING =
    /^(?:my|your|personal|contact|additional|application|apply|review|sign|log|create|welcome|step|page)\b/i;

  /** What a firm's name begins with, to look for in a title or an address: "northwind", "jpmorgan". */
  const firstWord = (name) => {
    const words = U.normalize(name || '').split(' ');
    const n = words.findIndex((w, i) => words.slice(0, i + 1).join('').length > 3);
    return n < 0 ? '' : words.slice(0, n + 1).join('');
  };
  const squash = (s) => U.normalize(s).replace(/ /g, '');
  /** A role without its number: "Summer Analyst (R-10223)" is "Summer Analyst". A year stays. */
  const roleOf = (role) =>
    String(role || '')
      .replace(/\s*[([]?\b(?:JR|REQ|R|ID|Ref)?[-_ #.:]*\d{4,}(?!\d)[)\]]?/gi, (m) =>
        /^\W*(?:19|20)\d\d\W*$/.test(m) ? m : ' ',
      )
      .replace(/\s+/g, ' ')
      .replace(/[\s,;:–—-]+$/, '')
      .trim();

  /**
   * The log as one person's: entries made with another profile of yours ("Finance" and "Tech", one name or email in both)
   * are this one's. Somebody else's stay theirs.
   */
  function yours(apps, profile, profiles) {
    const said = (s) => U.normalize(s || '');
    const name = (p) => said([p.personal?.firstName, p.personal?.lastName].filter(Boolean).join(' '));
    const email = (p) => String(p.contact?.email || '').toLowerCase();
    const same = (p) =>
      !!p && ((!!email(p) && email(p) === email(profile)) || (name(p).includes(' ') && name(p) === name(profile)));
    const mine = new Set(Object.keys(profiles || {}).filter((id) => same(profiles[id])));
    return apps.map((a) => (a.profileId !== profile.id && mine.has(a.profileId) ? { ...a, profileId: profile.id } : a));
  }

  /** Is an application in the log for the job `here` is? null where nobody can tell: an intake before, a role not known. */
  function sameJob(app, here, now) {
    const { tracker, jobpage } = JTF;
    const e = tracker.earlier([app], here, now);
    if (e) return e.sure === 'maybe' ? null : true;
    const [a, b] = [app, here].map((x) => tracker.employerOf(x).role);
    // ("Apply now", "My information": a page's heading is no job's name.)
    const none = [a, b].some((role) => !jobpage.titleWords(role).length || HEADING.test(role));
    if (none) return JTF.application.otherJob(app.url, here.url) ? false : null;
    return U.normalize(a) === U.normalize(b) || jobpage.titleSimilarity(a, b) >= 0.6 ? null : false;
  }

  /**
   * The applications sent to the employer `here` is about (an entry as logApplication() makes one), newest first:
   * [{ role, at, state, reached, same, own, firm }]. `same`: for this very job (null: can't tell). A second go at a job
   * sent before counts, as it is an application before this one; what this one sent within the hour doesn't, nor
   * (`followUp`) the application a recruiter's questionnaire is about. `own`: this may be that very one. Nothing only
   * filled counts (tracker.atFirm), nor an entry that names no employer (two forms on google.com are two firms'). One
   * whose Submit was pressed and nobody knows whether it went is there as 'pressed', but for this job's own. `firm`: the
   * name of another firm that begins alike ("Citadel Securities" on Citadel's form), which may be of the same group.
   */
  function past(apps, here, now = Date.now(), { followUp = false } = {}) {
    const { tracker } = JTF;
    const named = (apps || []).filter(
      (a) => !!(a.company || a.atsCompany || tracker.employerOf({ title: a.title }).company),
    );
    const found = tracker.atFirm(named, here, { pressed: true });
    const list = found
      .map(({ app, at, role, state, reached }) => {
        const same = sameJob(app, here, now);
        const recent = now - Math.max(app.updatedAt || app.date || 0, at) < SITTING;
        return {
          role: roleOf(role),
          at,
          state,
          reached,
          same,
          ...(recent && same == null ? { own: true } : {}),
          // (Filled again, one whose button was only pressed is still to be sent: store.addHistory.)
          mine: same === true && (recent || followUp || state === 'pressed'),
        };
      })
      .filter((a) => !a.mine)
      .map(({ mine, ...a }) => a);
    const [start, theirs] = [firstWord(here.company), new Set(found.map((f) => f.app))];
    for (const a of named.filter((app) => start && firstWord(app.company) === start && !theirs.has(app)))
      for (const { at, role, state, reached } of tracker.atFirm([a], { company: a.company, profileId: here.profileId }))
        list.push({ role: roleOf(role), at, state, reached, same: false, firm: a.company });
    // (A follow-up that doesn't say which it is about: the last of them may be it.)
    if (followUp && list.length && list[0].same !== false) list[0] = { ...list[0], own: true };
    return list;
  }

  const TRACKR = /(^|\.)the-trackr\.com$/i;
  // Another way of coming to a job, between Trackr and it.
  const ELSEWHERE =
    /(^|\.)(linkedin|indeed|glassdoor|gradcracker|brightnetwork|efinancialcareers|targetjobs|milkround|prospects|handshake|joinhandshake|google|bing|duckduckgo)\.[a-z.]+$/i;
  const urlOf = (url) => {
    try {
      return new URL(url);
    } catch (err) {
      return null;
    }
  };

  /**
   * Where the job was opened from, as its address or the pages this tab came by say: 'Trackr' for a link out of it
   * ("…?utm_source=Trackr&utm_campaign=UK_Finance_2027") or its own page, else ''. Only as far back as the tab came
   * straight here (`trail`, lib/tab-jobs.js, newest first): another employer's job, or a search, says nothing of this one.
   */
  function heardFrom(url, trail = []) {
    const { otherJob, signInHost } = JTF.application;
    let on = { url, host: urlOf(url)?.hostname || '' };
    for (const step of [{ url }, ...trail]) {
      const u = urlOf(step.url);
      if (!u) return '';
      const host = u.hostname;
      const straight = step.url === url || host === on.host || step.next === on.host || step.opened;
      if (!straight || (host === on.host && otherJob(url, step.url))) return '';
      const said = [...u.searchParams].filter(([k]) => /^(utm_source|source|src|ref|gh_src|trid)$/i.test(k));
      if (TRACKR.test(host) || said.some(([, v]) => /^trackr$/i.test(v))) return 'Trackr';
      if (ELSEWHERE.test(host) || said.some(([k]) => /^utm_source$/i.test(k))) return '';
      if (!signInHost(host)) on = { url: step.url, host };
    }
    return '';
  }

  /**
   * `readPage(tabId)`: the page's own applicationContext (lib/jobpage.js) or null, `readTrail(tabId)`: where the tab has
   * been, `jobOf(tabId, url, profileId)`: the job it is known to be about, or null.
   */
  const HELD = 5e3; // ms an answer is kept: a panel that is watching asks every second
  const UNNAMED = 30e3; // ms until a page that named nobody is asked again

  function create({ store, readPage, readTrail, jobOf }) {
    const told = new Map(); // tab → { key (its page and the profile), at, out }
    const read = new Map(); // what a tab's page said of its employer: { url, at, page }

    /** What the page says of its employer and job, asked once for each address (again later, where it named none). */
    async function pageOf(tab) {
      const url = JTF.application.pageUrl(tab.url);
      const had = read.get(tab.id);
      if (had && had.url === url && ((had.page && had.page.company) || Date.now() - had.at < UNNAMED)) return had.page;
      const page = await readPage(tab.id).catch(() => null);
      if (read.size > 40) read.clear();
      read.set(tab.id, { url, at: Date.now(), page });
      return page;
    }

    /**
     * What goes to the page beside the profile, each part only where there is something to say: { employer: { name, names
     * (every name it goes by here) }, appliedHere (past()), heardFrom }. The employer is the tab's job's, or what a
     * recruiting system's address calls it; the page itself is read only where its title or address names a firm you
     * applied to or worked at, and a name it only guesses is none.
     */
    async function about(tab, profile, known) {
      if (!tab || !/^https?:/.test(tab.url || '')) return {};
      const key = JSON.stringify([tab.url, tab.title, profile.id]);
      const had = told.get(tab.id);
      if (known === undefined && had && had.key === key && Date.now() - had.at < HELD) return had.out;
      const out = await workOut(tab, profile, known);
      if (told.size > 40) told.clear();
      told.set(tab.id, { key, at: Date.now(), out });
      return out;
    }

    async function workOut(tab, profile, known) {
      const { jobpage, tracker } = JTF;
      const [log, gone, { profiles }, trail, job] = await Promise.all([
        store.getHistory(),
        store.getPast(),
        store.loadAll(),
        readTrail(tab.id).catch(() => []),
        known === undefined ? jobOf(tab.id, tab.url, profile.id).catch(() => null) : known,
      ]);
      // (With what stays of those a log over its limit let go.)
      const kept = new Set(log.map((a) => a.id));
      const apps = yours([...log, ...gone.filter((a) => !kept.has(a.id))], profile, profiles);
      const from = heardFrom(tab.url, trail);
      const out = from ? { heardFrom: from } : {};
      const sent = apps.filter((a) => tracker.sentAt(a) || a.pressed);
      const k = job || {};
      let ats = jobpage.ats(tab.url);
      let page = null;
      if (!k.company && !ats.company) {
        const shown = squash(`${tab.title || ''} ${tab.url}`);
        const firms = [...sent, ...(profile.experience || [])].map((x) => firstWord(x && x.company));
        if (!firms.some((f) => f && shown.includes(f))) return out;
        page = await pageOf(tab);
        if (page && page.ats && page.ats.company) ats = page.ats;
      }
      const company = k.company || (page && !page.companyGuessed && page.company) || '';
      if (!company && !ats.company) return out;
      // ("Addepar Internship Questionnaire" names no job.)
      const role = k.title || (page && page.title) || tracker.employerOf({ title: tab.title }).role;
      const here = {
        url: tab.url,
        host: urlOf(tab.url).hostname,
        title: '',
        profileId: profile.id,
        company,
        role: FOLLOWS.test(role) ? '' : role,
        location: k.location || (page && page.location) || '',
        jobUrl: k.url && k.url !== tab.url ? k.url : '',
        ats: ats.name || '',
        jobId: String(ats.jobId || ''),
        atsCompany: ats.company || '',
      };
      const list = past(sent, here, Date.now(), { followUp: FOLLOWS.test(tab.title || '') });
      const theirs = tracker.atFirm(sent, here).map(({ app }) => app.company);
      const names = [...new Set([company, ...theirs, ats.company].filter(Boolean).map(String))];
      out.employer = { name: names[0], names };
      if (list.length) out.appliedHere = list;
      return out;
    }

    /**
     * What the AI's facts say of this very application, or null: that there was one before, never which or when. null in
     * it is where the profile's No is no fact: nobody knows if one went (its Submit was only pressed), or a job of theirs
     * was here (the CV has it).
     */
    async function toTell(tab, profile) {
      const { appliedHere = [], employer } = await about(tab, profile);
      const here = appliedHere.filter((a) => !a.own && !a.firm);
      const { sameFirm } = JTF.application;
      const worked = (profile.experience || []).some(
        (e) => employer && e && sameFirm(e.company, employer.name) === true,
      );
      const told = {
        ...(here.length ? { appliedBefore: here.some((a) => a.state !== 'pressed') || null } : {}),
        ...(worked ? { workedBefore: null } : {}),
      };
      return Object.keys(told).length ? told : null;
    }

    return { about, toTell };
  }

  JTF.employer = { past, yours, heardFrom, roleOf, create };
  if (typeof module === 'object' && module.exports) module.exports = JTF.employer;
})(typeof globalThis !== 'undefined' ? globalThis : this);
