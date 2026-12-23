/*
 * JobToFill — Tonight, worked a tab at a time: each application asked for is opened, its job found and its letter and CV
 * written while you do something else; its form is filled when you open its tab, once, by itself (Apply for me). What
 * each came to is on the list (lib/night.js has the rules, the applications page shows it).
 *
 * The list is all there is: the background can stop at any moment (Chromium's worker does after half a minute's quiet), so
 * every waking looks at the list and the tabs, and does the next thing (`pump`).
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  const ALARM = 'jtf-night'; // every minute, only while something is being got ready
  const LOOKS = 5; // a page still busy is asked again, this often
  const FOUND_WITHIN = 20e3; // the browser puts its tabs back within this of starting
  const SIGNING = 20e3; // at a site's sign-in for this long, a fill has got nowhere by itself
  const COVERED = 20e3; // a page out of sight for this long holds "one after another" up
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // What a run left on an item, before the next one.
  const BLANK = {
    code: '',
    line: '',
    about: '',
    left: [],
    leftCount: 0,
    facts: [],
    has: false,
    first: null,
    checks: 0,
    unseen: [],
    waits: '',
    signingAt: 0,
    signin: false,
    apply: false,
    away: false,
  };
  // Got ready ahead, and not filled yet.
  const AHEAD = /^(opening|writing|prepared)$/;

  /**
   * `quickStart`, `autopilot`, `runStatus`, `showToast`, `aiAvailable`, `humanApplication`, `sheets`, `lastLook` and
   * `readOpeners` as the background has them; `documentsIn(tabId)` the letter and record of the application in a tab,
   * `attach(tabId, letterId, url)` a letter put to it, `nowhere(tabId)` 'list' where a tab shows jobs to choose from,
   * 'closed' where its page says its job is, `signInPage(tabId)` whether it asks to sign in, `flowOf(tabId)` the sign-in
   * under way in a tab, `sameSite(a, b)` whether two addresses are one site's, `jobOf(tabId, url)` the job found for it,
   * `why(code)` why a run left a box, in its words, `area()` session storage, `before` what is asked before an
   * application is begun (lib/before.js).
   */
  function create(deps) {
    const { api, store, lastLook, sheets, quickStart, autopilot, runStatus, showToast, area } = deps;
    const { night, application, tracker, formAddress, util } = JTF;
    const asks = deps.before || { ask: async () => null, answer: async () => null, sentFor: async () => null };
    // Tabs whose documents go in when they are opened, and every tab on the list: from storage, as often as it changes.
    const waits = new Set();
    const ours = new Set();
    const signing = new Set(); // tabs whose fill is at the site's sign-in

    const tabOf = (id) => (id == null ? null : api.tabs.get(id).catch(() => null));
    const profiles = async () => (await store.getActive()).all.order;
    const isPlain = (tab) => !!tab && !tab.incognito;

    /* -------------------------------------------------------- the list */

    /** Keep a tab from being put to sleep while it is on the list (Chrome only: Firefox refuses the property). */
    const keepAwake = async (tabId, on) => {
      await api.tabs.update(tabId, { autoDiscardable: !on });
    };

    function follow(before, after) {
      const tabs = (list) => list.map((x) => x.tabId).filter((id) => id != null);
      const [was, now] = [new Set(tabs(before)), new Set(tabs(after))];
      for (const id of was)
        if (!now.has(id)) {
          ours.delete(id);
          waits.delete(id);
          keepAwake(id, false).catch(() => {});
        }
      for (const id of now)
        if (!was.has(id)) {
          ours.add(id);
          keepAwake(id, true).catch(() => {});
        }
      for (const x of after) if (x.tabId != null) waits[AHEAD.test(x.state) && !x.started ? 'add' : 'delete'](x.tabId);
    }

    /** Change a profile's list: `fn(items)` gives it as it should be, null for as it is. → the list then. */
    async function change(profileId, fn) {
      let before = [];
      const after = await store.updateTonight(profileId, (list) => fn((before = list)));
      follow(before, after);
      return after;
    }

    /** Change one item, by its id: an object put over it, or `fn(item)` giving one (null: nothing). → the item then, or null. */
    async function patch(profileId, id, what) {
      let out = null;
      await change(profileId, (list) => {
        const old = list.find((x) => x.id === id);
        const p = old && (typeof what === 'function' ? what(old) : what);
        if (!p) return null;
        out = { ...old, ...p, updatedAt: Date.now() };
        return list.map((x) => (x === old ? out : x));
      });
      return out;
    }

    /** The item a tab is on the list as, whoever's list it is: { profileId, item }, or null. */
    async function at(tabId) {
      for (const profileId of await profiles()) {
        const item = (await store.getTonight(profileId)).find((x) => x.tabId === tabId);
        if (item) return { profileId, item };
      }
      return null;
    }

    /** `waits` and `ours` again, from what is stored: this worker has just started. */
    const ready = (async () => {
      for (const x of await store.getTonight()) {
        if (x.tabId == null) continue;
        ours.add(x.tabId);
        if (AHEAD.test(x.state) && !x.started) waits.add(x.tabId);
      }
    })().catch(() => {});

    /* ------------------------------------------------- a tab's own runs */

    // (A number on another site says nothing: "careers.acme.com/jobs/12" may well apply at Greenhouse's "/acme/jobs/9087".)
    /** Is an address another job's on the same site? */
    const otherThere = (u, url) => application.otherJob(u, url) && deps.sameSite(u, url);

    /**
     * The item whose "Apply" led to this application, in its own tab or a new one: no other job by its address, its
     * employer or its role, and the same employer and role by name where the two sites number it differently.
     */
    function appliedFrom(list, tabs, entry, url) {
      const same = (a, b) => !a || !b || util.normalize(a) === util.normalize(b);
      return list.find((x) => {
        const own = [x.url, x.form].filter(Boolean);
        const firm = application.sameFirm(x.company || '', entry.company || '');
        if (!tabs.includes(x.tabId) || own.some((u) => otherThere(u, url)) || firm === false) return false;
        const named = firm === true && !!x.role && !!entry.role;
        return same(x.role, entry.role) && (named || !own.some((u) => application.otherJob(u, url)));
      });
    }

    /**
     * A fill has been through an application in a tab, and is in the log as `entry`: it is on the list from now on, or the
     * item it was goes on in this tab.
     */
    async function saw(tabId, { entry, url }) {
      await ready;
      const tab = await tabOf(tabId);
      if (!isPlain(tab) || !entry || !entry.profileId || tracker.sentAt(entry)) return;
      const openers = await Promise.resolve(deps.readOpeners(tabId)).catch(() => []);
      const run = await runStatus(tabId);
      const going = !!run && run.state === 'running';
      const now = Date.now();
      let saved = null;
      await change(entry.profileId, (list) => {
        const old =
          night.find(list, { tabId, appId: entry.id, url, jobUrl: entry.jobUrl }) ||
          appliedFrom(list, [tabId, ...openers], entry, url);
        if (!old && !going && !entry.filled) return null;
        const item = {
          ...(old || {
            id: util.uid(),
            key: '',
            url: entry.jobUrl || url,
            form: url,
            closes: '',
            letterId: null,
            addedBy: 'run',
            at: now,
          }),
          company: entry.company || (old && old.company) || '',
          role: entry.role || (old && old.role) || '',
          ...BLANK,
          appId: entry.id,
          tabId,
          windowId: tab.windowId,
          last: url,
          started: true,
          state: going ? 'filling' : 'opened',
          step: going ? run.step : null,
          total: going ? run.total : null,
          byHand: !going || run.kind !== 'auto',
          filled: entry.filled || 0,
          updatedAt: now,
        };
        saved = item;
        // (This tab went on from another application of the list: that one's is no longer here.)
        const rest = list.map((x) => (x !== old && x.tabId === tabId ? { ...x, ...gone('left') } : x));
        return old ? rest.map((x) => (x === old ? item : x)) : night.add(rest, item);
      });
      // Its run was over before the log had it, or ended while the list was being written.
      const last = saved && (await runStatus(tabId));
      if (last && last.state !== 'running' && last.finishedAt >= now - 5000) await ended(tabId, last);
    }

    const gone = (code) => ({ ...BLANK, state: 'closed', code, tabId: null, updatedAt: Date.now() });

    /** The form in a tab and what the last look finds on it, once nothing is at work there. */
    async function asItStands(tabId, looking) {
      let sheet = null;
      let look = null;
      for (let i = 0; i < LOOKS; i++) {
        if (i) await sleep(1500);
        sheet = await sheets.read(tabId).catch((err) => ({ error: String((err && err.message) || err) }));
        look =
          looking && !sheet.error && !sheet.busy ? await Promise.resolve(lastLook.look(tabId)).catch(() => null) : null;
        if (!sheet.busy && !(look && look.busy)) break;
      }
      return { sheet, look };
    }

    /** A run in a tab is over: its item says what it came to, in the list's own words (night.judge). */
    async function ended(tabId, run) {
      if (!run || !/^(auto|fill|quick)$/.test(run.kind)) return;
      await ready;
      const found = await at(tabId);
      if (!found || run.code === 'closed') return;
      const { profileId, item } = found;
      // Your own Stop holds "one after another" up as well.
      const walk = /^(stopped|undone)$/.test(run.code) ? await walkOf() : null;
      if (walk && walk.tabId === tabId) await pause(walk, 'stopped');
      const { sheet, look } = await asItStands(tabId, run.code === 'ready');
      // Another run has begun there meanwhile: what it comes to is what will be said.
      const now = await runStatus(tabId);
      if (now && now.startedAt !== run.startedAt) return;
      const byHand = run.kind !== 'auto';
      const filled = byHand ? Math.max(run.filled || 0, item.filled || 0) : run.filled;
      const next = night.judge({ ...run, filled }, sheet, look);
      const { profile } = await store.getActive();
      next.facts = profile.id === profileId ? night.facts(run, sheet, profile, deps.why('missing')) : [];
      await patch(profileId, item.id, (x) =>
        x.tabId === tabId ? { ...next, waits: '', signingAt: 0, byHand, started: true, lookedAt: 0 } : null,
      );
      await walkOn();
    }

    /* ------------------------------------------------------ got ready */

    /** What a tab's page is: 'visible', 'hidden', 'error' (the browser's own "can't reach it" page), or '' (it won't say). */
    async function pageState(tabId) {
      try {
        const [r] = await api.scripting.executeScript({ target: { tabId }, func: () => document.visibilityState });
        return (r && r.result) || '';
      } catch (err) {
        return /error page/i.test(String((err && err.message) || err)) ? 'error' : '';
      }
    }

    /** Is a tab in front of you: the one its window shows, in a window that isn't covered? */
    async function inFront(tabId) {
      const tab = await tabOf(tabId);
      return !!tab && tab.active && (await pageState(tabId)) !== 'hidden';
    }

    /** A window to open pages in: the one they were asked for from, else any that isn't private. */
    async function windowFor(item) {
      if (!api.windows) return {};
      const all = await api.windows.getAll({ windowTypes: ['normal'] }).catch(() => []);
      const open = all.filter((w) => !w.incognito);
      const w = open.find((x) => x.id === item.windowId) || open.find((x) => x.focused) || open[0];
      return w ? { windowId: w.id } : {};
    }

    async function openPage(profileId, item, active = false) {
      const url = item.last || item.form || item.url;
      const now = Date.now();
      await patch(profileId, item.id, { ...BLANK, state: 'opening', tabId: null, loadAt: now });
      const tab = await api.tabs.create({ url, active, ...(await windowFor(item)) }).catch(() => null);
      if (!tab) return patch(profileId, item.id, { state: 'stopped', code: 'noload' });
      setTimeout(pump, night.LOAD_TAKES + 500);
      const seen = active ? { seenAt: now } : {};
      const out = await patch(profileId, item.id, { tabId: tab.id, windowId: tab.windowId, ...seen });
      // (A quick page was in before its tab was known to be the item's: nothing else will say so.)
      if (((await tabOf(tab.id)) || {}).status === 'complete') pump();
      return out;
    }

    /** An item whose page is loading: gone, stuck, or in, when its letter and CV are begun. */
    async function onOpening(profileId, item) {
      const tab = await tabOf(item.tabId);
      if (!tab) return patch(profileId, item.id, gone('closed'));
      if (tab.status !== 'complete' || !tab.url || tab.url.startsWith('about:blank')) {
        if (Date.now() - item.loadAt > night.LOAD_TAKES)
          await patch(profileId, item.id, { state: 'stopped', code: 'noload' });
        return;
      }
      if ((await pageState(tab.id)) === 'error')
        return patch(profileId, item.id, { state: 'stopped', code: 'noload', loadedAt: Date.now() });
      const now = Date.now();
      await patch(profileId, item.id, {
        state: 'writing',
        queued: false,
        landed: tab.url,
        loadedAt: now,
        writeAt: now,
      });
      const next = await write(tab, item).catch(() => ({ docs: 'failed' }));
      if (next && next.state === 'stopped') await patch(profileId, item.id, (x) => (x.started ? null : next));
      else if (next) await prepared(profileId, item, next);
    }

    /** Does a tab show the job, and no form of it yet: the site's own Apply leads there? */
    const describes = async (tabId) => (await Promise.resolve(deps.nowhere(tabId)).catch(() => '')) === 'job';

    /** An item has all it will get ahead: it is filled when you open it, unless its page asks something of you first. */
    async function prepared(profileId, { id, tabId }, what) {
      const signin = !!(await Promise.resolve(deps.signInPage(tabId)).catch(() => false));
      const apply = !signin && (await describes(tabId));
      // (A page may send its visitor on once it is in: where that led is its place, if nobody has been in the tab since.)
      const tab = await tabOf(tabId);
      const landed = tab && !tab.active && tab.url ? { landed: tab.url } : {};
      return patch(profileId, id, (x) => (x.started ? null : { ...what, ...landed, state: 'prepared', signin, apply }));
    }

    /** Have the letter and CV written for the application in a tab. → what they come to at once, or null: they're under way. */
    async function write({ id: tabId, url }, item) {
      const nowhere = await deps.nowhere(tabId);
      if (/^(list|closed)$/.test(nowhere)) return { state: 'stopped', code: 'noform', about: nowhere };
      // Nobody is there to be asked: an application there was before stops it here, before anything is paid for.
      const first = await asks.ask(tabId, 'night', { toast: false, own: item.appId });
      if (first && first.ask) return { state: 'stopped', code: 'asks', about: first.ask.text };
      const { profile, settings } = await store.getActive();
      if (!(await deps.aiAvailable(settings, { force: true })).ok)
        return { docs: (await store.getDoc(profile.id, 'resume')) ? 'noai' : 'bare' };
      if (await deps.humanApplication(tabId)) return { docs: 'own' };
      const { desk, letter: here } = await deps.documentsIn(tabId);
      let letter = here;
      // (Its page was opened again: the letter written for it is put to this tab, not written twice.)
      if (!letter && item.letterId && [item.last, item.form, item.url].some((u) => night.sameJob(u, url)))
        ({ letter } = await deps.attach(tabId, item.letterId, url));
      if (letter && !JTF.desk.missing(letter) && !(desk && /failed/.test(`${desk.letter}${desk.cv}`)))
        return { docs: 'both', letterId: letter.id };
      if (desk && JTF.desk.working(desk)) return null;
      const r = await quickStart(tabId, { pilot: true });
      return r && r.error && !(await deps.documentsIn(tabId)).desk ? { docs: 'failed' } : null;
    }

    /** What the letter and CV of a record came to, in a word (night.js PREPARED). */
    function docsOf(desk) {
      if (!desk) return 'failed';
      if (desk.usual) return 'own';
      const [cv, letter] = [desk.cv === 'ready', desk.letter === 'ready'];
      return cv && letter ? 'both' : cv ? 'cv' : letter ? 'letter' : 'failed';
    }

    /** An item whose letter and CV are being written: where they are, by the application's own record. */
    async function onWriting(profileId, item, desks) {
      const desk = desks.find(
        (d) => d.tabId === item.tabId || d.formTab === item.tabId || (d.was || []).includes(item.tabId),
      );
      if (!desk && Date.now() - item.writeAt < 8000) return;
      if (desk && JTF.desk.working(desk) && !JTF.desk.stale(desk)) {
        const queued = desk.state === 'queued';
        if (queued !== !!item.queued) await patch(profileId, item.id, { queued });
        return;
      }
      const job = (desk && desk.posting) || {};
      const found = {
        queued: false,
        letterId: (desk && desk.letterId) || item.letterId,
        company: item.company || String(job.company || '').slice(0, 120),
        role: item.role || String(job.title || '').slice(0, 160),
      };
      // It couldn't find a job to write for: a list is yours to get past (a sign-in page is said, and tried when you open it).
      const nowhere = desk && desk.noJob ? await deps.nowhere(item.tabId) : '';
      if (/^(list|closed)$/.test(nowhere))
        return patch(profileId, item.id, { ...found, state: 'stopped', code: 'noform', about: nowhere });
      await prepared(profileId, item, { ...found, docs: docsOf(desk) });
    }

    /* ------------------------------------------------- filled in view */

    /** Fill an item's form: Apply for me, begun once by itself (`again`: on your press). */
    async function start(profileId, item, { again = false } = {}) {
      const { profile, settings } = await store.getActive();
      const run = await runStatus(item.tabId);
      const going = !!run && run.state === 'running';
      if (profile.id !== profileId || (going && again)) return;
      // You may have taken the tab somewhere else since, and the job's description has nothing to fill: the one start is kept
      // for its form (the one that Apply leads to).
      if (!again && !going) {
        const away = !itsPlace(item, ((await tabOf(item.tabId)) || {}).url);
        const apply = !away && (await describes(item.tabId));
        if (away || apply) {
          if (item.away === away && item.apply === apply) return;
          await patch(profileId, item.id, { away, apply, signin: false });
          return void pump();
        }
      }
      let mine = false;
      await patch(profileId, item.id, (x) => {
        if ((x.started && !again) || x.tabId !== item.tabId) return null;
        mine = !going; // a fill of yours is at work there: it is that press's now
        return { ...BLANK, state: 'filling', started: true, seenAt: null, step: null, total: null };
      });
      if (!mine) return;
      if (settings.toast !== false) {
        const walk = await walkOf();
        const said = walk && walk.tabId === item.tabId ? ' Leave this window in view: a covered tab fills slowly.' : '';
        await Promise.resolve(
          showToast(item.tabId, `Tonight: filling this in. It never presses Submit.${said}`, {
            duration: 12000,
            actions: [{ id: 'stop', label: 'Stop' }],
          }),
        ).catch(() => {});
      }
      const r = await autopilot(item.tabId);
      if (r && r.ask) await patch(profileId, item.id, { state: 'stopped', code: 'asks', about: r.ask.text });
      if (r && r.error) await patch(profileId, item.id, { state: 'stopped', code: 'error', line: r.error });
    }

    /** Is a tab where an item's form would be: on the site it was opened at, or a recruiting system's, and no other job's? */
    function itsPlace(item, url) {
      const own = [item.last, item.form, item.url, item.landed].filter(Boolean);
      if (!url || own.some((u) => otherThere(u, url))) return false;
      if (own.some((u) => deps.sameSite(u, url))) return true;
      const { name, company } = JTF.jobpage.ats(url);
      return !!name && (!company || application.sameFirm(item.company || '', company) !== false);
    }

    /** Is an item's tab still on it, at this address: its form's, or one it goes on to? */
    const standsAt = (item, url) =>
      item.started ? !application.otherJob(item.last || item.form, url) : !url || itsPlace(item, url);

    /** A tab has come to the front: its form is filled when its letter and CV are ready, or PATIENCE later without them. */
    async function inView(tabId) {
      await ready;
      if (!waits.has(tabId)) return;
      const found = await at(tabId);
      if (!found || found.item.started || found.item.here || !AHEAD.test(found.item.state) || !(await inFront(tabId)))
        return;
      const { profileId, item } = found;
      if (item.state === 'prepared') return start(profileId, item);
      if (item.seenAt) return;
      await patch(profileId, item.id, { seenAt: Date.now() });
      setTimeout(pump, night.PATIENCE + 200);
    }

    /** An item in view since `seenAt`, its documents still to come: filled once they are, or once it has waited enough. */
    async function onSeen(profileId, item) {
      if (!(await inFront(item.tabId))) return patch(profileId, item.id, { seenAt: null });
      if (item.state === 'prepared' || (item.state === 'writing' && Date.now() - item.seenAt >= night.PATIENCE))
        await start(profileId, item);
    }

    /* ------------------------------------------------------- the pump */

    let going = null;
    let more = false;
    /** Look at the list and the tabs, and do the next thing: one look at a time, and another when asked meanwhile. */
    function pump() {
      more = true;
      if (!going)
        going = (async () => {
          await ready;
          while (more) {
            more = false;
            await step();
          }
        })()
          .catch((err) => console.warn('JobToFill: Tonight stopped at', err))
          .finally(() => (going = null));
      return going;
    }

    async function step() {
      // (Another profile's list waits until it is that profile's turn: letters are written from the active one.)
      const { profile } = await store.getActive();
      const all = () => store.getTonight(profile.id);
      await findTabs(profile.id);
      for (const x of (await all()).filter((i) => i.state === 'opening')) await onOpening(profile.id, x);
      const writing = (await all()).filter((i) => i.state === 'writing');
      const desks = writing.length ? await store.getQuickStatuses() : [];
      for (const x of writing) await onWriting(profile.id, x, desks);
      for (const x of (await all()).filter((i) => i.seenAt && !i.started)) await onSeen(profile.id, x);
      for (const x of (await all()).filter((i) => (i.apply || i.away) && !i.started)) await inView(x.tabId); // is its form there now?
      for (const x of (await all()).filter((i) => i.state === 'filling')) await onFilling(profile.id, x);
      const items = await all();
      const loading = items.some((x) => x.state === 'waiting') ? await api.tabs.query({ status: 'loading' }) : [];
      const hosts = loading.map((t) => night.hostOf(t.pendingUrl || t.url)).filter(Boolean);
      for (const x of night.nextToOpen(items, hosts)) await openPage(profile.id, x);
      await walkOn();
      const now = await all();
      if (now.some((x) => x.state === 'waiting') && !night.isFull(now)) setTimeout(pump, night.GAP + 100);
      await alarm(now.some((x) => /^(waiting|opening|writing|filling)$/.test(x.state) || x.lost));
    }

    /** An item being filled, whose run this worker knows nothing of, or that ended before anyone was told. */
    async function onFilling(profileId, item) {
      const run = await runStatus(item.tabId);
      if (run && run.state === 'running') return onSigning(profileId, item, run);
      if (run && Date.now() - run.finishedAt < 15e3) return;
      if (!run && Date.now() - item.updatedAt < 15e3) return;
      if (run) return ended(item.tabId, run);
      return patch(profileId, item.id, {
        state: 'stopped',
        code: 'error',
        line: 'JobToFill was interrupted here. What’s filled in stays.',
      });
    }

    /**
     * A fill at the site's sign-in: under way while JobToFill signs you in or makes the account, yours once it waits for you
     * ("Complete the “I’m not a robot” check: JobToFill then signs you in"), or has got nowhere for SIGNING.
     */
    async function onSigning(profileId, { id, tabId, signingAt = 0, waits: said = '' }, run) {
      const there = run.stage === 'account';
      // (Between two tries the run reads and fills the page again: it is still there.)
      const since = there ? signingAt || Date.now() : /^(reading|filling)$/.test(run.stage) ? signingAt : 0;
      signing[since ? 'add' : 'delete'](tabId);
      const flow = there ? await deps.flowOf(tabId) : null;
      const asked = flow && flow.waiting ? String(run.message || '').replace(/[.\s]+$/, '') : '';
      const now = asked || (since && Date.now() - since >= SIGNING ? 'signin' : '');
      if (since && !now) setTimeout(pump, SIGNING - (Date.now() - since) + 200);
      if (since !== signingAt || now !== said) await patch(profileId, id, { signingAt: since, waits: now });
    }

    async function alarm(on) {
      const set = await api.alarms.get(ALARM);
      if (on && !set) await api.alarms.create(ALARM, { periodInMinutes: 1 });
      if (!on && set) await api.alarms.clear(ALARM);
    }

    /** Take off what was sent, and what nothing has happened to for three days. */
    async function sweep() {
      const lists = await store.getTonight();
      if (!lists.length) return;
      const history = await store.getHistory();
      const sent = (x) => {
        const app = x.appId && tracker.keeper(history, x.appId);
        return !!app && !!tracker.sentAt(app);
      };
      for (const id of await profiles())
        await change(id, (list) => {
          const kept = night.current(list, Date.now(), sent);
          return kept.length === list.length ? null : kept;
        });
    }

    /* ------------------------------------------------ the browser restarted */

    /** The browser has started: the tabs of last time are other tabs now, and a page it brings back holds an empty form. */
    async function restarted() {
      const lost = Date.now();
      for (const id of await profiles())
        await change(id, (list) =>
          list.map((x) => {
            if (/^(waiting|opening|writing)$/.test(x.state))
              return { ...x, ...BLANK, state: 'stopped', code: 'held', tabId: null, seenAt: null, lost };
            if (x.state === 'closed') return x;
            const next = { ...x, tabId: null, seenAt: null, lost };
            return x.state === 'prepared' ? next : { ...next, ...BLANK, state: 'stopped', code: 'restarted' };
          }),
        );
      waits.clear();
      ours.clear();
      await area().remove(night.WALK);
      setTimeout(pump, FOUND_WITHIN + 500);
      return pump();
    }

    /** The tabs the browser brought back, by their addresses; an item whose tab it didn't was closed. */
    async function findTabs(profileId) {
      const items = await store.getTonight(profileId);
      if (!items.some((x) => x.lost)) return;
      const tabs = (await api.tabs.query({})).filter(isPlain);
      const taken = new Set(items.map((x) => x.tabId));
      for (const x of items.filter((i) => i.lost)) {
        const its = tabs.find(
          (t) => !taken.has(t.id) && [x.last, x.form, x.url].some((u) => night.sameJob(t.pendingUrl || t.url, u)),
        );
        if (its) taken.add(its.id);
        if (its) await patch(profileId, x.id, { tabId: its.id, windowId: its.windowId, lost: 0 });
        else if (Date.now() - x.lost > FOUND_WITHIN)
          await patch(profileId, x.id, x.code === 'held' ? { lost: 0 } : { ...gone('closed'), lost: 0 });
      }
    }

    /* -------------------------------------------------- one after another */

    const walkOf = async () => (await area().get(night.WALK))[night.WALK] || null;
    const putWalk = (walk) => (walk ? area().set({ [night.WALK]: walk }) : area().remove(night.WALK));

    /** Bring a tab to the front of its own window, and that window with it. */
    async function focus(tabId) {
      const tab = await api.tabs.update(tabId, { active: true }).catch(() => null);
      if (tab && api.windows && tab.windowId != null)
        await api.windows.update(tab.windowId, { focused: true }).catch(() => {});
      return !!tab;
    }

    const pause = (walk, why) => putWalk({ ...walk, paused: why });

    /**
     * Fill the forms got ready one after another, each brought to the front of the window they are in: the one now in
     * hand first, then the next, and back to the list while the next letter is written. Over when nothing more is coming.
     */
    async function walkOn() {
      const walk = await walkOf();
      if (!walk || walk.paused) return;
      const { profile } = await store.getActive();
      const items = await store.getTonight(profile.id);
      const inHand = walk.tabId != null && items.find((x) => x.tabId === walk.tabId);
      // (One held up at a sign-in is yours to get past: the next is taken up meanwhile.)
      const unfilled = (x) => !!night.nextToFill([x]);
      if (inHand && !inHand.waits && (inHand.state === 'filling' || unfilled(inHand))) return watchWalk();
      const here = [];
      for (const x of items) {
        const tab = unfilled(x) ? await tabOf(x.tabId) : null;
        if (tab && tab.windowId === walk.windowId) here.push(x);
      }
      const next = night.nextToFill(here);
      if (next) {
        await patch(profile.id, next.id, { here: false });
        // (You may have gone elsewhere, or stopped it, while the next was looked for.)
        const now = await walkOf();
        if (!now || now.paused) return;
        await putWalk({ ...now, tabId: next.tabId, hiddenAt: 0 });
        await focus(next.tabId);
        await inView(next.tabId);
        return watchWalk();
      }
      const coming =
        items.some((x) => /^(opening|writing)$/.test(x.state)) ||
        (items.some((x) => x.state === 'waiting') && !night.isFull(items));
      if (walk.tabId == null && coming) return;
      await putWalk(coming ? { ...walk, tabId: null } : null);
      const home = await tabOf(walk.home);
      if (home && home.windowId === walk.windowId) await api.tabs.update(home.id, { active: true }).catch(() => {});
    }

    let watching = false;
    /** While a form is filled in turn: a window covered for COVERED holds it up, and is said. */
    async function watchWalk() {
      if (watching) return;
      watching = true;
      try {
        for (let hidden = 0; ;) {
          const walk = await walkOf();
          if (!walk || walk.paused || walk.tabId == null) return;
          hidden = (await pageState(walk.tabId)) === 'hidden' ? hidden || Date.now() : 0;
          if (hidden && Date.now() - hidden >= COVERED) return await pause(walk, 'covered');
          const found = await at(walk.tabId);
          const it = found && found.item;
          if (!it || it.waits || it.apply || it.away || (it.started && it.state !== 'filling')) return;
          if (!it.started) await inView(walk.tabId);
          await sleep(3000);
        }
      } finally {
        watching = false;
      }
    }

    /** Begin, or carry on: in the window most of the prepared forms are in (`home`: the list's own tab). */
    async function walk(on, home) {
      const now = await walkOf();
      if (!on) return void (await putWalk(null));
      if (now && now.paused) {
        await putWalk({ ...now, paused: '' });
        const inHand = now.tabId != null && (await at(now.tabId));
        if (inHand && inHand.item.state === 'filling') await focus(now.tabId);
        return walkOn();
      }
      const { profile } = await store.getActive();
      const windows = new Map();
      for (const x of await store.getTonight(profile.id)) {
        const tab = AHEAD.test(x.state) && !x.started ? await tabOf(x.tabId) : null;
        if (tab) windows.set(tab.windowId, (windows.get(tab.windowId) || 0) + (x.state === 'prepared' ? 1 : 0.01));
      }
      const [most] = [...windows].sort((a, b) => b[1] - a[1] || (home && a[0] === home.windowId ? -1 : 1));
      if (!most) return;
      await putWalk({ windowId: most[0], tabId: null, home: home ? home.id : null, paused: '' });
      return walkOn();
    }

    /* --------------------------------------------------- what is asked */

    /** An item as it is put on the list, before anything has been done for it. */
    const fresh = (x) => ({
      id: util.uid(),
      key: '',
      closes: '',
      tabId: null,
      windowId: null,
      appId: '',
      letterId: null,
      docs: '',
      started: false,
      step: null,
      total: null,
      filled: 0,
      seenAt: null,
      loadAt: 0,
      loadedAt: 0,
      ...BLANK,
      ...x,
      url: String(x.url || '').slice(0, 2000),
      form: String(x.form || x.url || '').slice(0, 2000),
      company: String(x.company || '').slice(0, 120),
      role: String(x.role || '').slice(0, 160),
      at: Date.now(),
      updatedAt: Date.now(),
    });

    /**
     * Get roles of the shortlist ready: each opened in its turn, or taken from the tab it is open in. One you applied to
     * already isn't put on the list, and is given back (`sent`: [{ company, role, when }]).
     */
    async function addRoles(asked, sender) {
      const { profile } = await store.getActive();
      const sent = (await asks.sentFor(asked, profile.id)) || [];
      const roles = asked.filter((r) => !sent.some((x) => x.url === r.url));
      const tabs = (await api.tabs.query({})).filter(isPlain);
      const windowId = isPlain(sender) ? sender.windowId : null;
      let added = 0;
      let full = 0;
      await change(profile.id, (list) => {
        let next = list;
        for (const r of roles) {
          if (!/^https?:/.test(r.url || '')) continue;
          const form = formAddress.of(r.url);
          const item = fresh({ ...r, form, windowId, addedBy: 'list', state: 'waiting' });
          const old = night.find(next, { key: item.key, url: item.url, form });
          if (old && !night.over(old)) {
            next = next.map((x) => (x === old ? { ...x, key: item.key, closes: item.closes || x.closes } : x));
            continue;
          }
          const tab = tabs.find((t) => [item.url, form].some((u) => night.sameJob(t.pendingUrl || t.url, u)));
          if (tab && !next.some((x) => x.tabId === tab.id))
            Object.assign(item, {
              tabId: tab.id,
              windowId: tab.windowId,
              state: 'opening',
              loadAt: Date.now(),
              here: tab.active,
            });
          if (tab && tab.discarded) api.tabs.reload(tab.id).catch(() => {});
          if (old) Object.assign(item, { appId: old.appId, letterId: old.letterId });
          const now = night.add(next, item);
          if (now) next = now;
          if (now) added++;
          else full++;
        }
        return next;
      });
      pump();
      return { ok: true, added, full, sent };
    }

    /** Get the application in a tab ready for later: its form is filled when you come back to it. */
    async function addTab(tabId, { by = '' } = {}) {
      const tab = await tabOf(tabId);
      if (!isPlain(tab) || !/^https?:/.test(tab.url || ''))
        return { error: 'JobToFill can’t put this page on the list.' };
      const first = await asks.ask(tabId, 'night', { toast: by !== 'popup' });
      if (first && first.ask) return { ask: first.ask };
      const { profile } = await store.getActive();
      const job = (await Promise.resolve(deps.jobOf(tabId, tab.url, profile.id)).catch(() => null)) || {};
      let full = false;
      await change(profile.id, (list) => {
        const old = night.find(list, { tabId, url: tab.url });
        const still = !!old && standsAt(old, tab.url);
        // (Stopped to ask about an earlier application, which has just been answered here: it is got ready after all.)
        if (still && old.tabId === tabId && old.code === 'asks')
          return list.map((x) => (x === old ? { ...x, ...afresh(), state: 'opening' } : x));
        if (still && old.tabId === tabId && !night.over(old)) return null;
        // (This tab went on from another application of the list: that one's is no longer here.)
        if (old && !still) list = list.map((x) => (x === old ? { ...x, ...gone('left') } : x));
        const item = fresh({
          ...{
            url: tab.url,
            form: tab.url,
            company: job.company,
            role: job.title,
            windowId: tab.windowId,
            addedBy: 'you',
          },
          ...{ tabId, state: 'opening', loadAt: Date.now(), here: true },
        });
        const next = night.add(list, item);
        full = !next;
        return next;
      });
      if (full) return { error: `Tonight’s list is full (${night.LIMIT}): take some off it first.` };
      pump();
      return { ok: true };
    }

    /** The item of an id, on the active profile's list. */
    async function mine(id) {
      const { profile } = await store.getActive();
      const item = (await store.getTonight(profile.id)).find((x) => x.id === id);
      return item ? { profileId: profile.id, item } : null;
    }

    /** Go to an item's tab, or open its page again: where nothing was filled yet, it is got ready and filled in front of you. */
    async function open(id) {
      const found = await mine(id);
      if (!found) return { error: 'It isn’t on the list any more.' };
      const { profileId, item } = found;
      if (!item.away && (await tabOf(item.tabId))) {
        if (item.here) await patch(profileId, id, { here: false });
        await focus(item.tabId);
        await inView(item.tabId);
        return { ok: true };
      }
      const { started } = item;
      await openPage(profileId, item, true);
      if (started) await patch(profileId, id, { state: 'stopped', code: 'again', seenAt: null });
      else pump();
      return { ok: true };
    }

    /** An item as it was before it was begun. */
    const afresh = () => ({ ...BLANK, started: false, seenAt: null, loadAt: Date.now() });

    /** Try an item again: its page loaded again, got ready after all, or filled again in front of you. */
    async function again(id) {
      const found = await mine(id);
      if (!found) return { error: 'It isn’t on the list any more.' };
      const { profileId, item } = found;
      const tab = await tabOf(item.tabId);
      // “Get it ready anyway”: that is the answer to what stopped it.
      if (item.code === 'asks' && tab) {
        for (const press of ['before-anyway', 'before-carry']) await asks.answer(tab.id, press);
        await patch(profileId, id, { ...afresh(), state: 'opening' });
        pump();
        return { ok: true };
      }
      if (/^(noload|held)$/.test(item.code)) {
        await patch(profileId, id, tab ? { ...afresh(), state: 'opening' } : { ...afresh(), state: 'waiting' });
        if (tab && item.code === 'noload') await api.tabs.reload(tab.id).catch(() => {});
        pump();
      } else if (tab) {
        await focus(tab.id);
        await start(profileId, item, { again: true });
      } else {
        await patch(profileId, id, afresh());
        await openPage(profileId, item, true);
        pump();
      }
      return { ok: true };
    }

    /** Stop writing for a tab that is off the list: nobody is waiting for it. */
    async function stopWriting(tabId) {
      const desk = tabId == null ? null : await store.getQuickStatus(tabId);
      if (!desk || !JTF.desk.working(desk)) return;
      await store.removeQuickStatus(desk.tabId);
      if (desk.studioTabId != null) await api.tabs.remove(desk.studioTabId).catch(() => {});
    }

    /** Take an item off the list, or all of them (its tab stays open). → { undo } for putBack. */
    async function off(id) {
      const { profile } = await store.getActive();
      let taken = [];
      await change(profile.id, (list) => {
        taken = list.filter((x) => id === 'all' || x.id === id);
        return taken.length ? list.filter((x) => !taken.includes(x)) : null;
      });
      if (id === 'all') await putWalk(null);
      for (const x of taken) if (/^(opening|writing)$/.test(x.state)) await stopWriting(x.tabId);
      pump();
      return { ok: true, undo: { items: taken } };
    }

    /** Put back what was just taken off, as it was; what was being written then is begun again. */
    async function putBack(items) {
      const { profile } = await store.getActive();
      const tabs = new Set((await api.tabs.query({})).map((t) => t.id));
      await change(profile.id, (list) =>
        (items || []).reduce((next, x) => {
          if (!x || !x.id || next.some((y) => y.id === x.id) || next.length >= night.LIMIT) return next;
          const stands = x.tabId != null && tabs.has(x.tabId);
          if (/^(opening|writing)$/.test(x.state))
            x = { ...x, state: stands ? 'opening' : 'waiting', tabId: stands ? x.tabId : null, loadAt: Date.now() };
          else if (x.tabId != null && !stands) x = { ...x, ...gone('closed') };
          return [...next, { ...x, updatedAt: Date.now() }];
        }, list),
      );
      pump();
      return { ok: true };
    }

    /**
     * The list is being looked at: what its items say of tabs you have been in since is put right by the forms as they
     * stand now (night.since), and what was sent goes.
     */
    async function look() {
      await sweep();
      const { profile } = await store.getActive();
      const found = new Map();
      for (const x of await store.getTonight(profile.id)) {
        if (!/^(stopped|ready|opened)$/.test(x.state) || x.tabId == null) continue;
        const tab = await tabOf(x.tabId);
        // (Looked at since you were last in it: `lookedAt` is only kept of a tab that wasn't the one in front.)
        if (!tab || tab.status !== 'complete' || (tab.lastAccessed && tab.lastAccessed < (x.lookedAt || 0))) continue;
        if (application.otherJob(x.last || x.form, tab.url)) {
          found.set(x.id, { x, what: gone('left') });
          continue;
        }
        const run = await runStatus(x.tabId);
        if (run && run.state === 'running') continue;
        const what = night.since(x, await sheets.read(x.tabId).catch(() => null));
        found.set(x.id, {
          x,
          what: { ...(what && { ...what, updatedAt: Date.now() }), lookedAt: tab.active ? 0 : Date.now() },
        });
      }
      if (found.size)
        await change(profile.id, (list) =>
          list.map((y) => {
            const { x, what } = found.get(y.id) || {};
            return x && x.updatedAt === y.updatedAt ? { ...y, ...what } : y;
          }),
        );
      pump();
      return { ok: true };
    }

    /** Your profile changed: does it have now what a form still wanted from it? */
    async function profileChanged() {
      const { profile } = await store.getActive();
      const items = await store.getTonight(profile.id);
      if (!items.some((x) => (x.facts || []).length)) return;
      await change(profile.id, (list) =>
        list.map((x) =>
          (x.facts || []).length ? { ...x, has: x.facts.every((f) => night.holds(profile, f.type)) } : x,
        ),
      );
    }

    /** What getting roles ready comes to, for the shortlist: { ai: '' (letters and CVs are written) or why not, cv }. */
    async function plan() {
      const { profile, settings } = await store.getActive();
      const ai = await deps.aiAvailable(settings, { force: true });
      return { ai: ai.ok ? '' : ai.reason, cv: !!(await store.getDoc(profile.id, 'resume')) };
    }

    /** Is the application in a tab on the list? For the popup: { on, state }. */
    async function onList(tabId) {
      const [found, tab] = [await at(tabId), await tabOf(tabId)];
      const on = !!found && standsAt(found.item, (tab && tab.url) || '');
      return on ? { on, state: found.item.state } : { on };
    }

    /* ----------------------------------------------------- what is heard */

    api.tabs.onUpdated.addListener(async (tabId, info) => {
      if (info.status !== 'complete' && !info.url) return;
      await ready;
      if (ours.has(tabId) || (await store.getTonight()).some((x) => x.lost)) pump();
    });

    api.tabs.onRemoved.addListener(async (tabId) => {
      await ready;
      if (!ours.has(tabId)) return;
      const found = await at(tabId);
      if (found) await patch(found.profileId, found.item.id, gone('closed'));
      pump();
    });

    api.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
      const now = await walkOf();
      if (now && !now.paused && now.windowId === windowId && tabId !== (now.tabId ?? now.home))
        await pause(now, 'left');
      await ready;
      if (!ours.size) return;
      // One put on the list from its own tab has been left: from now on, coming back to it fills it.
      for (const profileId of await profiles())
        if ((await store.getTonight(profileId)).some((x) => x.here && x.windowId === windowId && x.tabId !== tabId))
          await change(profileId, (list) =>
            list.map((x) => (x.here && x.windowId === windowId && x.tabId !== tabId ? { ...x, here: false } : x)),
          );
      await inView(tabId);
    });

    if (api.windows && api.windows.onFocusChanged)
      api.windows.onFocusChanged.addListener(async (windowId) => {
        await ready;
        if (!waits.size || windowId == null || windowId < 0) return;
        const [tab] = await api.tabs.query({ active: true, windowId }).catch(() => []);
        if (tab) await inView(tab.id);
      });

    let soon = null;
    api.storage.onChanged.addListener(async (changes, where) => {
      // (A run is kept with its tab as it goes: background.js reportRun.)
      if (where === 'session')
        for (const [key, { newValue: run }] of Object.entries(changes)) {
          const tabId = /^run:\d+$/.test(key) ? Number(key.slice(4)) : null;
          if (tabId == null || !run || run.state !== 'running' || !ours.has(tabId)) continue;
          if (run.stage === 'account' || signing.has(tabId)) pump();
        }
      if (where === 'session' && changes.quickStatus) {
        clearTimeout(soon);
        soon = setTimeout(async () => {
          await ready;
          if (waits.size) pump();
        }, 300);
      }
      if (where !== 'local') return;
      if (changes.history) await sweep();
      if (changes.profiles) await profileChanged();
    });

    api.alarms.onAlarm.addListener((a) => {
      if (a.name === ALARM) sweep().then(pump, pump);
    });

    api.runtime.onStartup.addListener(() => restarted());

    /** A handler's answer, or why it couldn't be done. */
    const say = (fn) => async (msg, sender) =>
      fn(msg || {}, (sender && sender.tab) || null).catch((err) => ({ error: String((err && err.message) || err) }));

    return {
      ready,
      addTab,
      waiting: (tabId) => waits.has(tabId),
      saw,
      ended,
      pump,
      restarted,
      handlers: {
        'jtf:night-add': say((msg, tab) =>
          msg.items
            ? putBack(msg.items)
            : msg.roles
              ? addRoles(msg.roles.slice(0, night.LIMIT), tab)
              : asks.answer(msg.before ? msg.tabId : null, msg.before).then(() => addTab(msg.tabId, { by: 'popup' })),
        ),
        'jtf:night-open': say((msg) => open(msg.id)),
        'jtf:night-again': say((msg) => again(msg.id)),
        'jtf:night-off': say((msg) => off(msg.id)),
        'jtf:night-walk': say(async (msg, tab) => (await walk(!!msg.on, tab), { ok: true })),
        'jtf:night-look': say(look),
        'jtf:night-plan': say(plan),
        'jtf:night-on': say((msg) => onList(msg.tabId)),
      },
    };
  }

  JTF.nightRun = { create, ALARM };
  if (typeof module === 'object' && module.exports) module.exports = JTF.nightRun;
})(typeof globalThis !== 'undefined' ? globalThis : this);
