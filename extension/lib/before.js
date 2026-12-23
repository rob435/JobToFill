/*
 * JobToFill — what is said before an application is begun, while nothing is filled, written or paid for yet: you applied
 * to this on 3 December; the site says you have; it has closed; you filled this in and may have sent it; this employer
 * takes one application a year. One question at a time, the worst first (pick), asked from every way of starting (a
 * fill, Fill + letter & CV, Apply for me, a letter, Tonight) through one function (ask), and never twice: the answer is
 * written on the application it is about (`passed`: what was asked of it; `unlike`: the pages said to be another role).
 * What only says something (turned down before, another role there) is a line, and stops nothing.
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
  const SEASON = 200 * DAY; // how long an application counts against an employer that takes one a cycle
  const SENT_BADGE = 'Sent';
  const SHOWN = 60e3; // the question stays on the page this long

  /* ------------------------------------------------------------- words */

  /** "today", "yesterday", "on 3 December", "on 3 December 2025" when that was another year. */
  function dayWords(at, now = Date.now()) {
    const day = (t) => new Date(t).toDateString();
    if (day(at) === day(now)) return 'today';
    if (day(at) === day(now - DAY)) return 'yesterday';
    const year = new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' };
    return `on ${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...year })}`;
  }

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

  /** The words on the buttons, by what was pressed. */
  const ANYWAY = {
    letter: 'Write it anyway',
    night: 'Get it ready anyway',
    answer: 'Answer them anyway',
    fill: 'Fill it anyway',
  };
  const ACTIONS = {
    see: (q) => (q.copy ? 'See what I sent' : 'Show it in Applications'),
    anyway: (q) => ANYWAY[q.way] || ANYWAY.fill,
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
    closed: ({ said }) =>
      said.closed.quote ? `This job has closed: the page says ${quoted(said.closed.quote)}.` : 'This job has closed.',
    pressed: ({ hit }, now) =>
      `You pressed the button that sends this ${dayWords(hit.at, now)}, and JobToFill saw no confirmation. Did it go?`,
    filled: ({ hit }, now) => `You filled this in ${dayWords(hit.at, now)}. Did you send it?`,
    limit: ({ limit, spent }, now) => {
      const [last] = spent;
      const role = last.role ? ` for ${last.role}` : '';
      return `This employer says ${quoted(limit.quote)}. You applied there${role} ${dayWords(last.at, now)}.`;
    },
    wait: ({ wait, turned }, now) =>
      `${wait.company || 'This employer'} turned you down ${dayWords(turned.at, now)}, and turns down anyone who applies again within ${wait.months} months: ${quoted(wait.quote)}.`,
    unfit: ({ fit }) => fit.map((x) => x.text).join(' '),
    past: ({ hit }, now) =>
      hit.state === 'rejected'
        ? `They turned you down for this before: you applied ${dayWords(hit.at, now)}.`
        : hit.state === 'withdrawn'
          ? `You applied to this ${dayWords(hit.at, now)}, and withdrew.`
          : `You applied to an earlier intake of this ${dayWords(hit.at, now)}.`,
  };

  const BUTTONS = {
    sent: ['see', 'anyway', 'other'],
    page: ['record', 'anyway'],
    closed: ['anyway'],
    pressed: ['sent', 'carry'],
    filled: ['sent', 'carry'],
    limit: ['see', 'anyway'],
    wait: ['see', 'anyway'],
    unfit: ['carry', 'profile'],
  };

  /* ------------------------------------------------------------- rules */

  // What costs money or minutes is asked about where a plain fill only says a line.
  const SPENDS = /^(quick|auto|letter|night)$/;
  const LOOKS = ['sent', 'pressed'];
  // What is said in the middle of one, where a sign-in stood before the page that names the job.
  const REPEAT = ['sent', 'page', 'pressed'];

  /**
   * What there is to say before a way of starting ('fill', 'quick', 'auto', 'letter', 'night', 'answer'), the worst
   * first: { kind, stop, text } or null. `f`, what is known: { hit (tracker.earlier), said (what the page says of
   * itself: { before, closed }), limit ({ n, quote }) and spent (what was sent there this cycle, tracker.atFirm), wait
   * ({ months, quote, company }) and turned (the last they turned down), fit ([{ text }]) }. `passed`: the kinds already
   * answered for this application. `only` 'repeat': begun already, and only a second application is worth stopping it for.
   */
  function pick(f, way = 'fill', { now = Date.now(), passed = [], only = null } = {}) {
    const { hit, said, limit, spent = [], wait, turned, fit = [] } = f;
    const state = hit && hit.sure !== 'maybe' ? hit.state : '';
    const kinds = [
      state === 'sent' && 'sent',
      said && said.before && !LOOKS.includes(state) && 'page',
      said && said.closed && SPENDS.test(way) && 'closed',
      state === 'pressed' && 'pressed',
      state === 'filled' && now - hit.at > LEFT && 'filled',
      limit && spent.length >= (limit.n || 1) && 'limit',
      wait && turned && 'wait',
      /^(rejected|withdrawn|past)$/.test(state) && 'past',
      fit.length && 'unfit',
    ].filter((k) => k && !passed.includes(k) && (!only || REPEAT.includes(k)));
    const [kind] = kinds;
    if (!kind) return null;
    const stop = kind !== 'past' && !(kind === 'unfit' && !SPENDS.test(way));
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

  /** Did the person say this page is another role than `app`? */
  const unlike = (app, here) => (app.unlike || []).some((name) => namesOf(here).includes(name));

  /**
   * The earlier application there is something to say of: tracker.earlier() without those the person said are another
   * role, and (`asking`) those already asked about.
   */
  function earlier(apps, here, now, { skip = [], asking = false } = {}) {
    const out = [...skip, ...apps.filter((a) => unlike(a, here)).map((a) => a.id)];
    for (;;) {
      const hit = JTF.tracker.earlier(apps, here, now, { skip: out });
      const kind = hit && { rejected: 'past', withdrawn: 'past' }[hit.state];
      if (!hit) return null;
      const { pageUrl } = JTF.application;
      if (!asking || !(hit.app.passed || []).includes(kind || hit.state))
        return { ...hit, samePage: !!here.url && pageUrl(hit.app.url) === pageUrl(here.url) };
      out.push(hit.app.id);
    }
  }

  /* -------------------------------------------------------------- a tab's */

  /**
   * The question for a tab. `deps`: { api, store, area (session storage), mine (async (tabId) => the applications this
   * tab has held: [{ id, sent, at }]), here (async (tabId, tab, profileId) => its page as a log entry, with `follows`:
   * a form about an application already made), pageSays (async (tabId) => { before, closed, text }), showToast,
   * openEntry (async (id) => shows an application of the log), change (async (action, id) => the log's own "sent"),
   * again ({ fill, quick, auto, night, answer }: what a press started, (tabId, opts)) }.
   */
  function create({ api, store, area, mine, here: hereOf, pageSays, showToast, openEntry, change, again }) {
    const { application } = JTF;
    const askKey = (tabId) => `before:${tabId}`;
    const wentKey = (tabId) => `went:${tabId}`;

    const read = async (key) =>
      ((await area()
        .get(key)
        .catch(() => ({}))) || {})[key] || null;
    const sameJob = (a, b) => !!a && !!b && !application.otherJob(a, b);

    /** What was answered in this tab about the job its page is of: { passed, anew, other, carry }. */
    async function went(tabId, url) {
      const rec = await read(wentKey(tabId));
      return rec && sameJob(rec.url, url) && Date.now() - rec.at < DAY ? rec : { passed: [] };
    }

    async function note(tabId, url, patch) {
      const old = await went(tabId, url);
      const passed = [...new Set([...(old.passed || []), ...(patch.passed || [])])];
      await area().set({ [wentKey(tabId)]: { ...old, ...patch, passed, url, at: Date.now() } });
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
     * itself; else only as far as the log goes (the popup being opened), its words read (`names`) only on a job's page.
     */
    async function look(tabId, way, { asking = true, names = true, only = null, own = '', now = Date.now() } = {}) {
      const tab = await api.tabs.get(tabId).catch(() => null);
      const url = (tab && tab.url) || '';
      if (!/^(https?|file):/.test(url)) return null;
      const { profile } = await store.getActive();
      const [apps, held, gone] = await Promise.all([store.getHistory(), mine(tabId), went(tabId, url)]);
      // This tab's own application isn't one before it, until it was sent (and what it asks right after is still its).
      const sentAt = (id) => JTF.tracker.sentAt(apps.find((x) => x.id === id) || {});
      const skip = [own, ...held.map((a) => a.id)].filter((id) => !sentAt(id) || now - sentAt(id) < JUST_SENT);
      const f = { hit: null };
      let page = byAddress(url, profile.id);
      if (apps.length) {
        f.hit = earlier(apps, page, now, { skip, asking });
        if (!(f.hit && f.hit.sure === 'sure') && (asking || (names && jobby(url, apps)))) {
          page = (await hereOf(tabId, tab, profile.id).catch(() => null)) || page;
          // A questionnaire about an application already made is a part of it.
          if (page.follows) return null;
          f.hit = earlier(apps, page, now, { skip, asking });
        }
      }
      let found = pick(f, way, { now, only, passed: asking ? gone.passed : [] });
      if (asking && !(found && found.stop)) {
        const said = await Promise.resolve(pageSays(tabId)).catch(() => null);
        f.said = said;
        if (said && !only) Object.assign(f, employerSays(said.text || '', apps, page, profile, held, now));
        found = pick(f, way, { now, only, passed: gone.passed }) || found;
      }
      return { url, page, apps, f, found, profile };
    }

    /** What the advert and the employer say that the log and the profile answer: { limit, spent, wait, turned, fit }. */
    function employerSays(text, apps, page, profile, held, now) {
      const { advert, tracker } = JTF;
      if (!advert) return {};
      const there = tracker.atFirm(apps, page, { skip: held.map((a) => a.id) });
      const company = tracker.employerOf(page).company;
      const wait = advert.waitFor ? advert.waitFor(company) : null;
      return {
        limit: advert.limitIn(text),
        spent: there.filter((a) => now - a.at < SEASON && a.state !== 'withdrawn'),
        wait: wait && { ...wait, company },
        turned: wait ? there.find((a) => a.state === 'rejected' && now - a.at < wait.months * 30.5 * DAY) : null,
        fit: advert.fitIn(text, profile, { now }),
      };
    }

    /** What a question is to the popup, the panel and the page: { kind, stop, text, way, actions }. */
    const viewOf = (q) => q && { kind: q.kind, stop: q.stop, text: q.text, way: q.way, actions: actionsOf(q) };

    /** A question kept for the tab until it is answered. */
    async function keep(tabId, way, { url, f, found }, press) {
      const app = found.kind === 'limit' ? f.spent[0].app : found.kind === 'wait' ? f.turned.app : f.hit && f.hit.app;
      const about = /^(page|closed|unfit)$/.test(found.kind) ? null : app;
      const q = { ...found, way, press, url, at: Date.now(), id: about ? about.id : '', copy: !!(about && about.copy) };
      if (found.kind === 'page') q.said = f.said.before;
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
      if (!known || !known.found) return null;
      const { found, url } = known;
      if (!found.stop) {
        if (known.f.hit && found.kind === 'past') await pass(known.f.hit.app.id, 'past');
        else await note(tabId, url, { passed: [found.kind] });
        return { line: found.text };
      }
      const q = await keep(tabId, way, known, press);
      if (toast) await showToast(tabId, q.text, { actions: actionsOf(q), duration: SHOWN, asks: true });
      return { ask: viewOf(q) };
    }

    /** What the popup and the panel say of a tab when they are opened: the question waiting, else what the log knows. */
    async function view(tabId, { names = true } = {}) {
      const known = await look(tabId, 'fill', { asking: false, names });
      if (!known) return null;
      const waiting = await read(askKey(tabId));
      if (waiting && sameJob(waiting.url, known.url)) return { ...viewOf(waiting), waiting: true };
      const { f, found, apps, page } = known;
      if (found) {
        const passed = [...((f.hit.app && f.hit.app.passed) || []), ...(await went(tabId, known.url)).passed];
        if (!found.stop || passed.includes(found.kind)) return { kind: found.kind, stop: false, text: found.text };
        return viewOf(await keep(tabId, 'fill', known, {}));
      }
      const others = JTF.tracker.atFirm(apps, page, {}).filter((a) => Date.now() - a.at < SEASON);
      if (!others.length || !page.company) return null;
      const { company } = JTF.tracker.employerOf(others[0].app);
      return { kind: 'firm', stop: false, text: `${company}: ${rolesSent(others)}.`, id: others[0].app.id };
    }

    /** “you applied for Operations Analyst on 3 December”, “… and 2 more roles”. */
    function rolesSent([last, ...rest]) {
      const more = rest.length ? `, and for ${rest.length} more role${rest.length === 1 ? '' : 's'}` : '';
      return `you applied ${last.role ? `for ${last.role} ` : ''}${dayWords(last.at)}${more}`;
    }

    /** Of these roles ({ url, company, role }), those an application of the log was sent for: [{ url, company, role, when }]. */
    async function sentFor(roles, profileId) {
      const apps = await store.getHistory();
      return roles.flatMap((r) => {
        const here = { ...byAddress(r.url, profileId), company: r.company || '', role: r.role || '' };
        const hit = earlier(apps, here, Date.now(), { asking: true });
        const sent = !!hit && hit.sure !== 'maybe' && LOOKS.includes(hit.state);
        return sent ? [{ url: r.url, company: r.company, role: r.role, when: dayWords(hit.at) }] : [];
      });
    }

    /** Written on an application of the log: it was asked about this. */
    const pass = (id, kind) =>
      store.updateHistory((list) =>
        list.map((a) => (a.id === id ? { ...a, passed: [...new Set([...(a.passed || []), kind])] } : a)),
      );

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
        await api.runtime.openOptionsPage();
        return { ok: true, go: false, waiting: true };
      }
      await area().remove(askKey(tabId));
      if (what === 'sent') {
        await change('sent', q.id);
        return { ok: true, go: false, said: 'Noted: it’s in Applications as sent.' };
      }
      if (what === 'record') return recorded(tabId, q);
      if (what === 'other') {
        const { profile } = await store.getActive();
        const tab = await api.tabs.get(tabId).catch(() => null);
        const page = (tab && (await hereOf(tabId, tab, profile.id).catch(() => null))) || { url: q.url };
        await store.updateHistory((list) =>
          list.map((a) =>
            a.id === q.id ? { ...a, unlike: [...new Set([...(a.unlike || []), ...namesOf(page)])].slice(-12) } : a,
          ),
        );
        await note(tabId, q.url, { other: q.id });
        return { ok: true, go: true };
      }
      if (q.id && /^(sent|pressed|filled)$/.test(q.kind)) await pass(q.id, q.kind);
      await note(tabId, q.url, {
        passed: [q.kind],
        ...(q.kind === 'sent' ? { anew: q.id } : /^(pressed|filled)$/.test(q.kind) ? { carry: q.id } : {}),
      });
      return { ok: true, go: true };
    }

    /** The site said it had this application already: it goes into the log as sent, on the entry there is or a new one. */
    async function recorded(tabId, q) {
      const { profile } = await store.getActive();
      const tab = await api.tabs.get(tabId).catch(() => null);
      const page = (tab && (await hereOf(tabId, tab, profile.id).catch(() => null))) || { url: q.url };
      const now = Date.now();
      const words = q.said || {};
      const event = {
        kind: 'sent',
        at: words.at || now,
        subject: words.quote || 'The site said so',
        quote: words.quote || '',
        from: new URL(q.url).hostname,
        messageId: `already:${JTF.util.uid()}`,
      };
      await store.updateHistory((list) => {
        const hit = earlier(list, page, now, {});
        const own = hit && hit.sure !== 'maybe' && /^(filled|pressed)$/.test(hit.state) ? hit.app : null;
        if (own) return list.map((a) => (a.id === own.id ? JTF.tracker.advance(a, event) : a));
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
      if (!r.ok) return { error: 'That question isn’t open any more. Press Fill again.' };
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

    return { ask, view, answer, press, went, look, sentFor, mark };
  }

  const before = { JUST_SENT, LEFT, SEASON, dayWords, jobName, pick, actionsOf, earlier, namesOf, create };
  JTF.before = before;
  if (typeof module === 'object' && module.exports) module.exports = before;
})(globalThis);
