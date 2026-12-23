/*
 * JobToFill — which tab holds which application of the log, until its page says it was sent (lib/applied.js reads the
 * page, content/applied.js in it). A record per tab, in session storage (memory only, gone with the tab): its last few
 * applications, and the person's last press of a button that sends one. What a page reports is checked again here:
 * this application (no other job's address), on its own site or its recruiting system's own confirmation, after it was
 * filled, and for words after the press. Then the log's entry becomes "Applied", with the day and the page's own words.
 * With Settings › "Keep an application log" off, no page is read and nothing is noted.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  function create({ api, store, execute, area, siteOf }) {
    const { applied, application } = JTF;
    const FILES = ['lib/util.js', 'lib/account.js', 'lib/applied.js', 'content/applied.js'];
    const PRESS_FOR = 10 * 60e3;
    const KEEP = 6; // applications remembered per tab
    const SAME_TAB = 6 * 3600e3;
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
     * address and none visited since (application.matches), and not one already sent. Its id, or ''.
     */
    async function current(tabId, { url, profileId, trail }) {
      const last = (await read(tabId)).apps[0];
      if (!last || last.sent || Date.now() - last.at > SAME_TAB) return '';
      const entry = { url: last.url, jobIds: last.jobId ? [last.jobId] : [], profileId, tabId, at: last.at };
      return application.matches(entry, { url, tabId, profileId, trail }) ? last.id : '';
    }

    /** The applications a tab has held, the last first: [{ id, sent, at }] (a step of one of them is no second go at it). */
    const held = async (tabId) => (await read(tabId)).apps.map(({ id, sent, at }) => ({ id, sent, at }));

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

    /**
     * Put the watcher into a tab's frames (again after each page), with the press on the page before it. Only while the
     * tab is on the site of an application not sent yet, or on a recruiting system's confirmation: never on whatever
     * else the person opens in it.
     */
    async function watch(tabId) {
      const rec = await read(tabId);
      const sites = new Set(rec.apps.filter((a) => !a.sent).flatMap((a) => a.hosts.map(siteOf)));
      if (!sites.size || (await off())) return;
      const { url = '' } = (await api.tabs.get(tabId).catch(() => null)) || {};
      if (!sites.has(siteOf(hostOf(url))) && !applied.byAddress(url)) return;
      const probe = await execute(tabId, undefined, { func: () => !!globalThis.__jtfApplied });
      const missing = probe.filter((r) => r && r.result === false).map((r) => r.frameId);
      if (missing.length) await execute(tabId, missing, { files: FILES });
      const press = rec.press && Date.now() - rec.press.at < PRESS_FOR ? rec.press : null;
      await execute(tabId, undefined, {
        func: (args) => {
          if (globalThis.__jtfApplied) globalThis.__jtfApplied.start(args);
        },
        args: [press ? { pressedAt: press.at, before: press.before } : {}],
      });
    }

    api.tabs.onUpdated.addListener((tabId, info, tab) => {
      if (info.status === 'complete' && tab && /^https?:/.test(tab.url || '')) watch(tabId).catch(() => {});
    });
    api.tabs.onRemoved.addListener((tabId) => {
      area()
        .remove(keyFor(tabId))
        .catch(() => {});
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

    /** The person pressed a button that sends an application, on one of its own pages. */
    async function pressed(msg, sender) {
      if (await off()) return { ok: false };
      const url = String(sender.url || msg.url || '');
      const before = (Array.isArray(msg.before) ? msg.before : []).slice(0, 20).map((s) => String(s).slice(0, 160));
      await change(sender.tab.id, (rec) => {
        rec.press = { at: Date.now(), host: hostOf(url), url, before };
      });
      return { ok: true };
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
            const entry = JTF.tracker.keeper(list, app.id);
            id = entry && entry.id;
            return list.map((a) => (a === entry ? JTF.tracker.advance(a, { ...event, messageId: `page:${id}` }) : a));
          });
        if (!id) return { ok: false };
        app.sent = true;
        return { ok: true, id };
      });
    }

    /**
     * Which of a tab's applications a confirmation is for: the last filled whose address names no other job. An
     * address says so by itself, and only a recruiting system's own; a box needs its site; words need the press too,
     * after the application was filled and on its site.
     */
    function whichSent(rec, { url, how, now }) {
      const byAddress = applied.byAddress(url);
      if (how === 'address' && !byAddress) return null;
      const press = rec.press && now - rec.press.at < PRESS_FOR ? rec.press : null;
      for (const app of rec.apps) {
        if (application.otherJob(app.url, url)) continue;
        const sites = new Set(app.hosts.map(siteOf));
        const own = sites.has(siteOf(hostOf(url)));
        const sent =
          press && press.at >= app.since && !application.otherJob(app.url, press.url) && sites.has(siteOf(press.host));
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
        list.map((a) => (a.id === last.id && !a.old && !JTF.tracker.real(a) ? { ...a, old: { at: Date.now() } } : a)),
      );
      return true;
    }

    return { note, current, held, watch, pressed, seen, undone, whichSent };
  }
  JTF.appliedTabs = { create };
  if (typeof module === 'object' && module.exports) module.exports = JTF.appliedTabs;
})(globalThis);
