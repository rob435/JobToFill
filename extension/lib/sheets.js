/*
 * JobToFill — the form as it stands, for the pages that show it (content/sheet.js reads it, frame by frame): put
 * together for a tab, with what each step you left behind held, so the last step can still be looked at with the first.
 * A record per tab, in session storage (memory only, gone with the tab or the browser). The panel beside the page, the
 * last look, the copy of what you sent and Tonight all come here; none of them reads the page its own way.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  const STEPS = 15; // steps kept of one application
  const ROWS = 160; // rows kept of one step
  const VALUE = 8000; // characters of one answer
  const SIZE = 400e3; // characters of one tab's record: the oldest steps give way
  const keyFor = (tabId) => `sheet:${tabId}`;

  // Kinds of question whose answer goes no further than the page (answers.category()).
  const KEPT_BACK = new Set(['secret', 'optin', 'identity', 'eeo', 'consent', 'legal', 'health']);

  const str = (v, n) => String(v == null ? '' : v).slice(0, n);

  /** A page's row as it is kept: only what a row has, no longer than it may be, with nothing in it that is kept back. */
  function clean(row) {
    const r = row || {};
    const question = str(r.question, 600);
    const type = str(r.type, 60);
    const about =
      JTF.answers.category({
        question,
        help: str(r.help, 900),
        section: str(r.section, 120),
        kind: r.kind,
        guess: type ? { type } : null,
      }) || '';
    const back = !!r.hidden || (KEPT_BACK.has(about) && about !== 'consent');
    const out = {
      id: str(r.id, 40),
      question,
      help: str(r.help, 900),
      placeholder: str(r.placeholder, 120),
      section: str(r.section, 120),
      kind: str(r.kind, 20),
      type,
      label: str(r.label, 80),
      required: !!r.required,
      maxLength: Number(r.maxLength) || 0,
      state: r.state === 'filled' ? 'filled' : 'empty',
      value: back ? '' : str(r.value, VALUE),
      hidden: r.hidden === 'secret' || about === 'secret' ? 'secret' : back ? 'private' : '',
      about,
      by: /^(rules|ai|you|page)$/.test(r.by) ? r.by : '',
      files: (Array.isArray(r.files) ? r.files : []).slice(0, 5).map((f) => str(f, 160)),
      said: str(r.said, 300),
      why: str(r.why, 20),
      outcome: str(r.outcome, 20),
      agrees: back || typeof r.agrees !== 'boolean' ? null : r.agrees,
      expected: back ? '' : str(r.expected, 300),
      could: back ? '' : str(r.could, 200),
    };
    return out;
  }

  /** Which step a frame shows: its place in the steps, else its page, and the first thing it asks. */
  function stepKey(frame) {
    const p = frame.progress;
    const page = str(frame.url, 2000).split(/[?#]/)[0];
    const first = (frame.rows || [])[0];
    return [page, p ? `${p.step || ''}/${p.total || ''} ${p.label || ''}` : '', first ? first.question : ''].join('|');
  }

  /** A tab's steps with this one as it is now: in its own place when it was seen before, else last. */
  function withStep(steps, frame, at) {
    const p = frame.progress || {};
    const step = {
      key: stepKey(frame),
      label: str(p.label || frame.title, 80),
      progress: frame.progress || null,
      url: str(frame.url, 2000),
      final: !!frame.final,
      at,
      rows: frame.rows,
    };
    const i = steps.findIndex((s) => s.key === step.key);
    let list = (i >= 0 ? steps.map((s, n) => (n === i ? step : s)) : [...steps, step]).slice(-STEPS);
    while (list.length > 1 && JSON.stringify(list).length > SIZE) list = list.slice(1);
    return list;
  }

  /**
   * `callFrames` and `readTrail` as the background has them, `area()` session storage, `hosts(url)` the tab's own
   * application hosts, `jobOf(tabId, url, profileId)` the job found for the tab, `why(code)` why a box is empty, in words.
   */
  function create({ api, store, callFrames, readTrail, area, appliedTabs, hosts, jobOf, why }) {
    const { application } = JTF;
    const queues = new Map();
    const listeners = [];

    async function recordOf(tabId) {
      const got = await area()
        .get(keyFor(tabId))
        .catch(() => ({}));
      return got[keyFor(tabId)] || null;
    }

    /** Change a tab's record, one change at a time (a press and the page going away arrive together). */
    function change(tabId, fn) {
      const done = (queues.get(tabId) || Promise.resolve()).then(async () => {
        const rec = await fn(await recordOf(tabId));
        if (rec) await area().set({ [keyFor(tabId)]: rec });
        return rec;
      });
      const settled = done.catch(() => {});
      queues.set(tabId, settled);
      settled.then(() => queues.get(tabId) === settled && queues.delete(tabId));
      return done;
    }

    /** The record this page belongs to: the tab's own, or a new one when the tab has gone on to another application. */
    async function forPage(tabId, url, old) {
      const { profile } = await store.getActive();
      const trail = await readTrail(tabId).catch(() => []);
      const appId = await appliedTabs.current(tabId, { url, profileId: profile.id, trail }).catch(() => '');
      const other =
        !old ||
        old.profileId !== profile.id ||
        (old.appId && appId && old.appId !== appId) ||
        application.otherJob(old.url, url);
      const job = (await jobOf(tabId, url, profile.id).catch(() => null)) || {};
      const rec = other ? { profileId: profile.id, url, steps: [], fine: [] } : old;
      return {
        ...rec,
        appId: appId || rec.appId || '',
        company: str(job.company || rec.company, 120),
        role: str(job.title || rec.role, 160),
        at: Date.now(),
      };
    }

    /** What the page a tab shows holds now: see docs in new-beside.md, "The sheet". */
    async function read(tabId, { watch = 0, fresh = false } = {}) {
      const tab = await api.tabs.get(tabId).catch(() => null);
      if (!tab) return { error: 'The tab was closed.', closed: true };
      const { profile, settings } = await store.getActive();
      const payload = { profile, settings, applicationHosts: hosts(tab.url), fresh };
      const got = await callFrames(tabId, 'sheet', [payload]);
      if (watch) await callFrames(tabId, 'sheetFollow', [watch]).catch(() => {});
      const frames = got
        .filter((f) => f && !f.error && Array.isArray(f.rows))
        .sort((a, b) => a.frameId - b.frameId)
        .map((f) => ({ ...f, rows: f.rows.slice(0, ROWS).map((r) => ({ ...clean(r), frameId: f.frameId })) }));
      const rows = frames.flatMap((f) => f.rows).map((r) => (r.why ? { ...r, whyWords: why(r.why) || '' } : r));
      const rec = await forPage(tabId, tab.url, await recordOf(tabId));
      const here = new Set(frames.map(stepKey));
      const inside = frames.reduce((n, f) => n + (f.inside || 0), 0);
      return {
        tabId,
        url: tab.url,
        title: tab.title || '',
        at: Date.now(),
        busy: frames.some((f) => f.busy) || got.some((f) => f && f.busy),
        application: frames.some((f) => f.application),
        final: frames.some((f) => f.final),
        progress: (frames.find((f) => f.progress) || {}).progress || null,
        // Frames you can see that couldn't be read: never call a form complete while there is one.
        unread: Math.max(0, inside - (frames.length - 1)),
        appId: rec.appId,
        profileId: profile.id,
        company: rec.company,
        role: rec.role,
        rows,
        earlier: rec.steps.filter((s) => !here.has(s.key)),
        fine: rec.fine || [],
        reads: frames.reduce((n, f) => n + (f.reads || 0), 0),
      };
    }

    /** A page was left (its Next, its Submit, or gone): what it held is kept with the tab, and whoever asked is told. */
    async function left(msg, sender) {
      const tabId = sender.tab.id;
      const frame = msg.frame || {};
      if (!Array.isArray(frame.rows) || !frame.rows.length) return { ok: false };
      const url = String(sender.url || frame.url || '');
      const now = {
        url,
        title: str(frame.title, 200),
        progress: frame.progress || null,
        final: !!frame.final,
        rows: frame.rows.slice(0, ROWS).map(clean),
      };
      const rec = await change(tabId, async (old) => {
        const next = await forPage(tabId, sender.tab.url || url, old);
        next.steps = withStep(next.steps, now, Date.now());
        return next;
      });
      for (const fn of listeners) await Promise.resolve(fn({ tabId, why: msg.why, record: rec })).catch(() => {});
      return { ok: true };
    }

    /** Show a row's field on its page; `front`: bring the tab forward first (the sheet open as a page of its own). */
    async function go(tabId, frameId, id, { front = false, focus = true } = {}) {
      const tab = await api.tabs.get(tabId).catch(() => null);
      if (!tab) return { ok: false, reason: 'closed' };
      if (front) {
        await api.tabs.update(tabId, { active: true }).catch(() => {});
        if (api.windows) await api.windows.update(tab.windowId, { focused: true }).catch(() => {});
      }
      const [r] = await callFrames(tabId, 'sheetGo', [id, { focus }], [frameId || 0]).catch(() => []);
      return r && typeof r.ok === 'boolean' ? r : { ok: false, reason: 'gone' };
    }

    /** Put an answer in a row's box, while it still holds `was`: `text`, or with `rules` what your profile says. */
    async function set(tabId, { frameId = 0, id, text = '', rules = false, was = '' }) {
      const [r] = await callFrames(tabId, 'sheetSet', [id, { text, rules, was }], [frameId]).catch(() => []);
      return r && typeof r.ok === 'boolean' ? r : { ok: false, reason: 'gone' };
    }

    /** “It’s right”: a finding you looked at isn't said again for this application (`on` false takes that back). */
    async function fine(tabId, finding, on = true) {
      const tab = await api.tabs.get(tabId).catch(() => null);
      if (!tab) return { ok: false };
      await change(tabId, async (old) => {
        const rec = await forPage(tabId, tab.url, old);
        const rest = (rec.fine || []).filter((f) => f !== finding);
        return { ...rec, fine: (on ? [...rest, str(finding, 200)] : rest).slice(-60) };
      });
      return { ok: true };
    }

    api.tabs.onRemoved.addListener((tabId) => {
      area()
        .remove(keyFor(tabId))
        .catch(() => {});
    });

    return {
      read,
      record: recordOf,
      left,
      go,
      set,
      fine,
      /** `fn({ tabId, why: 'next' | 'send' | 'page', record })` after each page left. */
      onLeft: (fn) => listeners.push(fn),
      handlers: {
        'jtf:sheet': (msg) => read(msg.tabId, { watch: Number(msg.watch) || 0, fresh: !!msg.fresh }),
        'jtf:sheet-go': (msg) => go(msg.tabId, msg.frameId, msg.id, msg),
        'jtf:sheet-set': (msg) => set(msg.tabId, msg),
        'jtf:sheet-fine': (msg) => fine(msg.tabId, msg.finding, msg.on !== false),
        'jtf:sheet-left': left,
      },
    };
  }

  JTF.sheets = { create, clean, stepKey, withStep, KEPT_BACK };
  if (typeof module === 'object' && module.exports) module.exports = JTF.sheets;
})(typeof globalThis !== 'undefined' ? globalThis : this);
