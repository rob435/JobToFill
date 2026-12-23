/*
 * JobToFill — which tab holds which application of the log, until its page says it was sent (lib/applied.js reads the
 * page, content/applied.js in it). A record per tab, in session storage (memory only, gone with the tab): its last few
 * applications, and the person's last press of a button that sends one. What a page reports is checked again here:
 * this application (no other job's address), on its own site or its recruiting system's own confirmation, after it was
 * filled, and for words after the press. Then the log's entry becomes "Applied", with the day and the page's own words.
 *
 * What the page never says is not lost: the press itself goes on the entry (`pressed`: { at, host }), whose stage stays
 * as it is, until a confirmation, a page that turned it down (refused()) or a new fill takes it off. And an application
 * filled today and sent tomorrow from another tab is known there by the job's number (resume()).
 * With Settings › "Keep an application log" off, no page is read and nothing is noted.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  function create({ api, store, execute, area, siteOf, readOpeners = async () => [] }) {
    const { applied, application, tracker: T } = JTF;
    const FILES = ['lib/util.js', 'lib/account.js', 'lib/applied.js', 'content/applied.js'];
    const PRESS_FOR = 10 * 60e3;
    const KEEP = 6; // applications remembered per tab
    const SAME_TAB = 6 * 3600e3;
    const SITTING = 3600e3; // a press this long after another is of another day
    const keyFor = (tabId) => `sent:${tabId}`;
    const queues = new Map();

    async function read(tabId) {
      const got = await area()
        .get(keyFor(tabId))
        .catch(() => ({}));
      const rec = got[keyFor(tabId)];
      return rec && Array.isArray(rec.apps) ? rec : { apps: [], press: null };
    }

    /** Change a tab's record, one change at a time (a press and the page after it arrive together). */
    function change(tabId, fn) {
      const done = (queues.get(tabId) || Promise.resolve()).then(async () => {
        const rec = await read(tabId);
        const out = await fn(rec);
        if (rec.apps.length) await area().set({ [keyFor(tabId)]: rec });
        return out;
      });
      const settled = done.catch(() => {});
      queues.set(tabId, settled);
      settled.then(() => queues.get(tabId) === settled && queues.delete(tabId));
      return done;
    }

    const off = async () => (await store.getSettings()).logApplications === false;

    const hostOf = (url) => {
      try {
        return new URL(url).hostname;
      } catch {
        return '';
      }
    };

    /**
     * The application this tab was filling, when `url` is another step of it: the same site, no other job in its
     * address and none visited since (application.matches), and not one already sent. Its id, or ''. (Never one only
     * known by its number, from another tab: a fill here is asked about first.)
     */
    async function current(tabId, { url, profileId, trail }) {
      const last = (await read(tabId)).apps.find((a) => a.at);
      if (!last || last.sent || Date.now() - last.at > SAME_TAB) return '';
      const entry = { url: last.url, jobIds: last.jobId ? [last.jobId] : [], profileId, tabId, at: last.at };
      return application.matches(entry, { url, tabId, profileId, trail }) ? last.id : '';
    }

    /**
     * The applications a tab has held, the last first: [{ id, sent, at }] (a step of one of them is no second go at it).
     * One only known by its number, filled in another tab, isn't among them before its button is pressed here: it is
     * asked about first.
     */
    async function held(tabId) {
      const { apps, press } = await read(tabId);
      const own = apps.filter((a) => a.at || a.sent || (press && press.app === a.id));
      return own.map(({ id, sent, at }) => ({ id, sent, at }));
    }

    /** A fill was logged: this tab holds that application now, and its pages are watched for the word that it went. */
    async function note(tabId, entry, { url, hosts = [], made = false } = {}) {
      if (!entry || !entry.id) return;
      await change(tabId, (rec) => {
        const old = rec.apps.find((a) => a.id === entry.id);
        const app = {
          id: entry.id,
          // The address that names the job stays, whatever step the tab is on.
          url: old ? application.anchor(old.url, url) : url,
          jobId: entry.jobId || '',
          firm: entry.company || '',
          hosts: [
            ...new Set([...((old && old.hosts) || []), hostOf(url), hostOf(entry.jobUrl), ...hosts].filter(Boolean)),
          ],
          since: (old && old.since) || Date.now(),
          at: Date.now(),
          // Made by this fill alone, on this page: Undo there takes the entry back as well.
          made: !old && made ? application.pageUrl(url) : '',
          sent: !!old && old.sent,
        };
        rec.apps = [app, ...rec.apps.filter((a) => a.id !== entry.id)].slice(0, KEEP);
      });
      await watch(tabId);
    }

    const lately = (press, now = Date.now()) => (press && now - press.at < PRESS_FOR ? press : null);
    const onSite = (app, url) => app.hosts.some((h) => siteOf(h) === siteOf(hostOf(url)));
    /** The recruiting system's own form in the employer's page (careers.acme.com/jobs?gh_jid=7012001), by its number. */
    const sameNumber = (app, url) => {
      const { own } = T.jobKeys({ url });
      return own.length > 0 && T.jobKeys({ url: app.url }).own.some((k) => own.includes(k));
    };

    /**
     * Has the press been answered on the employer's own site ("acme.tal.net", then "www.acme.com/careers/thank-you")? It is
     * one of the application's from then on; whatever else is opened after the press isn't read.
     */
    async function itsOwnSite(tabId, press, url) {
      if (!press || !press.app) return false;
      return change(tabId, (rec) => {
        const app = rec.apps.find((a) => a.id === press.app);
        if (!app || !app.firm || !application.hostNames(hostOf(url), app.firm)) return false;
        app.hosts.push(hostOf(url));
        return true;
      });
    }

    // Read for its job's number before the log is: no other page's address costs it a look.
    const JOBBY =
      /job|career|vacanc|position|opening|role|posting|requisition|recruit|appl[iy]|stelle|emploi|\bforms\b/i;

    /**
     * An application filled in another tab and finished in this one ("Continue" the next day): watched here as there, with
     * nothing said. Only by its job's number, on the same recruiting system for the same employer or on the same site, and
     * where one unsent application of the log has it: never by a name. Not in a private window.
     */
    async function byNumber({ id: tabId, url = '', incognito }) {
      if (incognito || (await off())) return false;
      const { id, board } = application.jobIdentity(url);
      if (!id || !(board || JOBBY.test(url))) return false;
      const { own } = T.jobKeys({ url });
      const says = (a) => `${a.url} ${a.jobUrl} ${a.jobId}`.toLowerCase().includes(id); // the quick look
      const mine = (await store.getHistory()).filter(
        (a) => !(a.old && a.old.into) && says(a) && T.jobKeys(a).own.some((k) => own.includes(k)),
      );
      const [app, more] = mine.filter((a) => !T.sentAt(a));
      if (!app || more) return false;
      // (The first one's confirmation, opened again, says nothing of a second go.)
      if (mine.length > 1 && applied.byAddress(url)) return false;
      const { activeProfileId } = await store.getSettings();
      if (app.profileId && app.profileId !== activeProfileId) return false;
      return change(tabId, (rec) => {
        if (rec.apps.some((a) => a.id === app.id)) return false;
        const hosts = [...new Set([url, app.url, app.jobUrl].map(hostOf).filter(Boolean))];
        // (`at` 0: known here, never filled here.)
        const known = { id: app.id, url, jobId: app.jobId || '', firm: app.company || '', hosts, since: Date.now() };
        rec.apps = [...rec.apps.slice(0, KEEP - 1), { ...known, at: 0, made: '', sent: false }];
        return true;
      });
    }

    /** A tab opened from the one the button was just pressed in may be the confirmation: it knows of that press too. */
    async function openedBy(tabId) {
      if ((await read(tabId)).apps.length) return false;
      for (const opener of await readOpeners(tabId)) {
        await queues.get(opener);
        const from = await read(opener);
        const press = lately(from.press);
        const app = press && from.apps.find((a) => a.id === press.app && !a.sent);
        if (!app) continue;
        await change(tabId, (rec) => Object.assign(rec, { apps: [{ ...app, at: 0, made: '' }], press }));
        return true;
      }
      return false;
    }

    /**
     * A tab shows a page: watched for the word that it went, at once where the tab is known (it may be closed again), else
     * once it is known what application it is of.
     */
    async function resume(tab) {
      if (!tab || tab.id == null) return;
      const now = watch(tab.id).catch(() => {});
      const opened = !tab.incognito && (await openedBy(tab.id));
      const known = (await byNumber(tab)) || opened;
      await now;
      if (known) await watch(tab.id);
    }

    /**
     * Put the watcher into a tab's frames (again after each page), with the press on the page before it. Only while the
     * tab is on the site of an application not sent yet, or on a recruiting system's confirmation: never on whatever
     * else the person opens in it.
     */
    async function watch(tabId) {
      await queues.get(tabId); // (a press on the page before this one may still be being written down)
      const rec = await read(tabId);
      const open = rec.apps.filter((a) => !a.sent);
      if (!open.length || (await off())) return;
      const { url = '' } = (await api.tabs.get(tabId).catch(() => null)) || {};
      const press = lately(rec.press);
      if (!open.some((a) => onSite(a, url)) && !applied.byAddress(url) && !(await itsOwnSite(tabId, press, url)))
        return;
      const probe = await execute(tabId, undefined, { func: () => !!globalThis.__jtfApplied });
      const missing = probe.filter((r) => r && r.result === false).map((r) => r.frameId);
      if (missing.length) await execute(tabId, missing, { files: FILES });
      await execute(tabId, undefined, {
        func: (args) => {
          if (globalThis.__jtfApplied) globalThis.__jtfApplied.start(args);
        },
        args: [press ? { pressedAt: press.at, before: press.before } : {}],
      });
    }

    api.tabs.onUpdated.addListener((tabId, info, tab) => {
      if (!tab || !/^https?:/.test(tab.url || '')) return;
      // (A step of a page that draws itself changes its address alone.)
      if (info.status === 'complete' || (info.url && tab.status === 'complete')) resume(tab).catch(() => {});
    });
    // (After what is still being written of it: a tab closed on its button's press.)
    api.tabs.onRemoved.addListener((tabId) => {
      (queues.get(tabId) || Promise.resolve()).then(() => area().remove(keyFor(tabId))).catch(() => {});
    });

    /** "Keep an application log" was switched off: the pages being read are let go of, and what is known of their tabs. */
    async function stop() {
      const keys = Object.keys((await area().get(null)) || {}).filter((k) => k.startsWith(keyFor('')));
      await area().remove(keys);
      const func = () => {
        if (globalThis.__jtfApplied) globalThis.__jtfApplied.stop();
      };
      await Promise.all(
        keys.map((k) => execute(Number(k.slice(keyFor('').length)), undefined, { func }).catch(() => {})),
      );
    }
    api.storage?.onChanged.addListener((changes, where) => {
      const { oldValue, newValue } = (where === 'local' && changes.settings) || {};
      if (!newValue || newValue.logApplications !== false || (oldValue && oldValue.logApplications === false)) return;
      return stop().catch(() => {});
    });

    /**
     * The person pressed a button that sends an application, on one of its own pages: noted for the tab, and on the entry
     * of the log, which it stays on if nobody ever says that it went (the tab closed at once, a confirmation in words no
     * rule knows). `held`: the browser itself won't send it (a required box is empty).
     */
    async function pressed(msg, sender) {
      const url = String(sender.url || msg.url || '');
      const before = (Array.isArray(msg.before) ? msg.before : []).slice(0, 20).map((s) => String(s).slice(0, 160));
      // (In the tab's turn from the first moment: the next page, or the tab closed, comes right behind it.)
      return change(sender.tab.id, async (rec) => {
        if (await off()) return { ok: false };
        const press = { at: Date.now(), host: hostOf(url), url, before };
        const mine = (a) => onSite(a, url) || sameNumber(a, url);
        const app = inOrder(rec, url).find((a) => mine(a) && !application.otherJob(a.url, url));
        rec.press = press;
        if (app && !onSite(app, url)) app.hosts.push(hostOf(url));
        if (!app || app.sent || msg.held) return { ok: true };
        press.app = app.id;
        await mark(press).catch((err) => console.warn('JobToFill: could not note that you pressed it:', err));
        return { ok: true };
      });
    }

    /** Put a press on its application's entry, unless something says that one went; what was put away comes back. */
    const mark = (press) =>
      store.updateHistory((list) => {
        const entry = T.keeper(list, press.app);
        if (!entry || T.sentAt(entry)) return list;
        // (Pressed another day with nothing seen, and turned down today: that day's press still stands.)
        if (entry.pressed && press.at - entry.pressed.at > SITTING) press.was = entry.pressed;
        const a = { ...entry, pressed: { at: press.at, host: press.host } };
        delete a.old;
        return list.map((x) => (x === entry ? a : x));
      });

    /** The page turned the press down (an error on the form, a step still to do): the entry is as it was before it. */
    async function refused(msg, sender) {
      if (await off()) return { ok: false };
      const url = String(sender.url || msg.url || '');
      return change(sender.tab.id, async ({ apps, press }) => {
        // (Said by one of its own pages: never by another frame in it, a sign-in's or an advert's.)
        const app = press && press.app && apps.find((a) => a.id === press.app);
        if (!app || !onSite(app, url) || application.otherJob(app.url, url)) return { ok: false };
        await store.updateHistory((list) => {
          const entry = T.keeper(list, press.app);
          if (!entry || !entry.pressed || entry.pressed.at !== press.at) return list;
          const a = { ...entry, pressed: press.was };
          if (!press.was) delete a.pressed;
          return list.map((x) => (x === entry ? a : x));
        });
        return { ok: true };
      });
    }

    /** The page says an application was sent: which of this tab's, if any, and written down on it. */
    async function seen(msg, sender) {
      if (await off()) return { ok: false };
      const tabId = sender.tab.id;
      const url = String(sender.url || msg.url || '');
      const now = Date.now();
      const quote = String(msg.quote || '').slice(0, 200);
      const event = { kind: 'sent', at: now, subject: quote || 'The confirmation page', quote, from: hostOf(url) };
      return change(tabId, async (rec) => {
        const app = whichSent(rec, { url, how: msg.how, now });
        if (!app) return { ok: false };
        // The log first: the page is asked again if that failed, and an application is sent once however often. Its entry
        // may have been merged into another since (housekeeping), or be gone: then nothing was sent.
        let id = app.id;
        if (!app.sent)
          await store.updateHistory((list) => {
            const entry = T.keeper(list, app.id);
            id = entry && entry.id;
            return list.map((a) => (a === entry ? T.advance(a, { ...event, messageId: `page:${id}` }) : a));
          });
        if (!id) return { ok: false };
        app.sent = true;
        return { ok: true, id };
      });
    }

    /** A tab's applications as a page is about them: the one its job's number names, the one just pressed, the last filled. */
    function inOrder({ apps, press }, url) {
      const { id } = application.jobIdentity(url);
      const rank = (a) =>
        id && application.jobIdentity(a.url).id === id ? 2 : press && press.app === a.id && lately(press) ? 1 : 0;
      return [...apps].sort((a, b) => rank(b) - rank(a));
    }

    /**
     * Which of a tab's applications a confirmation is for: the last filled whose address names no other job. An
     * address says so by itself, and only a recruiting system's own; a box needs its site; words need the press too,
     * after the application was filled and on its site.
     */
    function whichSent(rec, { url, how, now }) {
      const byAddress = applied.byAddress(url);
      if (how === 'address' && !byAddress) return null;
      const press = lately(rec.press, now);
      for (const app of inOrder(rec, url)) {
        if (application.otherJob(app.url, url)) continue;
        const own = onSite(app, url);
        const sent =
          press && press.at >= app.since && !application.otherJob(app.url, press.url) && onSite(app, press.url);
        if (how === 'words' ? own && sent : own || (byAddress && sent)) return app;
      }
      return null;
    }

    /**
     * What a fill put in was taken back (Undo): an application only that fill logged goes straight to the old attempts,
     * where it can be restored. Only when the tab still shows the page that fill was on (Undo on another form in it says
     * nothing of this one), and the person hasn't pressed what sends it. The tab keeps its record: filled by hand after
     * all and sent, it is an application.
     */
    async function undone(sender) {
      const tabId = sender.tab.id;
      const { apps, press } = await read(tabId);
      const [last] = apps;
      if (!last || !last.made || last.sent || (press && press.at >= last.since)) return false;
      const { url = '' } = (await api.tabs.get(tabId).catch(() => null)) || {};
      if (application.pageUrl(url) !== last.made) return false;
      await store.updateHistory((list) =>
        list.map((a) => (a.id === last.id && !a.old && !T.real(a) ? { ...a, old: { at: Date.now() } } : a)),
      );
      return true;
    }

    return { note, current, held, watch, resume, pressed, refused, seen, undone, whichSent };
  }
  JTF.appliedTabs = { create };
  if (typeof module === 'object' && module.exports) module.exports = JTF.appliedTabs;
})(globalThis);
