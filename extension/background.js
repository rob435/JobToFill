/*
 * JobToFill — background (service worker in Chromium, event page in Firefox).
 * Owns everything that needs privileges: injecting the content scripts on
 * demand, running a fill across all frames, handing out passwords and cards (only
 * to the frame being filled, only over HTTPS), the keyboard shortcut, context
 * menus, the automatic backup file, verification codes from email and the Discover
 * watchlist checks.
 */
// Chromium loads the libraries here; Firefox lists them in manifest.json "background.scripts".
if (typeof importScripts === 'function') {
  importScripts(
    'lib/util.js',
    'lib/geo.js',
    'lib/fields-values.js',
    'lib/fields-profile.js',
    'lib/fields-personal.js',
    'lib/fields-education.js',
    'lib/fields-documents.js',
    'lib/fields-availability.js',
    'lib/fields-work.js',
    'lib/fields-diversity.js',
    'lib/fields-compliance.js',
    'lib/fields-rules.js',
    'lib/fields.js',
    'lib/matcher.js',
    'lib/sensitive.js',
    'lib/account.js',
    'lib/redact.js',
    'lib/passwords.js',
    'lib/application.js',
    'lib/profile-edits.js',
    'lib/housekeeping.js',
    'lib/store.js',
    'lib/ai.js',
    'lib/letter.js',
    'lib/pdfdoc.js',
    'lib/answers.js',
    'lib/jobpage.js',
    'lib/pagemap.js',
    'lib/doctext.js',
    'lib/otp.js',
    'lib/nylas.js',
    'lib/when.js',
    'lib/ics.js',
    'lib/tracker.js',
    'lib/again.js',
    'lib/signin.js',
    'lib/due.js',
    'lib/tab-jobs.js',
    'lib/employer.js',
    'lib/desk.js',
    'lib/answer-session.js',
    'lib/discover.js',
    'lib/jobs.js',
    'lib/advert.js',
    'lib/applied.js',
    'lib/applied-tabs.js',
    'lib/sheets.js',
    'lib/lastlook.js',
    'lib/rework.js',
    'lib/record.js',
    'lib/form-address.js',
    'lib/night.js',
    'lib/night-run.js',
    'lib/before.js',
  );
}

const {
  store,
  application,
  profileEdits,
  passwords,
  util,
  fields,
  answers,
  jobpage,
  otp,
  nylas,
  pagemap,
  pdfdoc,
  doctext,
  letter: letters,
  redact: redaction,
  desk: desks,
  signin,
} = globalThis.JTF;
const llm = globalThis.JTF.ai;
const api = globalThis.JTF.api;

const CONTENT_FILES = [
  'lib/util.js',
  'lib/geo.js',
  'lib/fields-values.js',
  'lib/fields-profile.js',
  'lib/fields-personal.js',
  'lib/fields-education.js',
  'lib/fields-documents.js',
  'lib/fields-availability.js',
  'lib/fields-work.js',
  'lib/fields-diversity.js',
  'lib/fields-compliance.js',
  'lib/fields-rules.js',
  'lib/fields.js',
  'lib/matcher.js',
  'lib/sensitive.js',
  'lib/decide.js',
  'lib/account.js',
  'lib/redact.js',
  'lib/answers.js', // which questions are private (category()): redact.privateAs()
  'content/dom.js',
  'content/fill.js',
  'content/review.js',
  'content/given.js',
  'content/snapshot.js',
  'content/account.js',
  'content/keep.js',
  'content/sheet.js',
  'content/main.js',
];

// Right-click → "Insert from profile" entries.
// prettier-ignore
const INSERT_TYPES = [
  'name.full', 'name.first', 'name.last', 'name.display', 'account.username', 'email', 'phone',
  'personal.organization',
  'address.line1', 'address.city', 'address.state', 'address.postalCode', 'address.country',
  'links.linkedin', 'links.github', 'links.website',
  'edu.school', 'edu.degree', 'edu.field', 'job.currentCompany', 'job.currentTitle',
  'summary', 'coverLetter',
];
const INSERT_FALLBACK_LABELS = {
  'account.username': 'Username',
  'name.display': 'Display name',
  'personal.organization': 'Organisation',
  'billing.address': 'Billing address',
};
const menuLabelFor = (type) => (fields.DEFS[type] ? fields.labelOf(type) : INSERT_FALLBACK_LABELS[type] || type);

/* ---------------------------------------------------------- active fills */

// tabId -> { count, expires, email, names, letter }. Secrets and documents are only served while a fill runs.
const activeFills = new Map();

function beginFill(tabId, email, letter, names, profileId, sourceUrl, flow) {
  const current = activeFills.get(tabId) || { count: 0 };
  activeFills.set(tabId, {
    count: current.count + 1,
    expires: Date.now() + 120000,
    email,
    letter,
    names: names || [],
    profileId,
    sourceUrl,
    // The account flow may act on this fill's sign-in page ({ quick }): what goes in is what it will sign in with.
    flow: flow || null,
  });
}

function endFill(tabId) {
  const current = activeFills.get(tabId);
  if (!current || current.count <= 1) activeFills.delete(tabId);
  else current.count--;
}

function fillInProgress(sender) {
  const current = sender.tab && activeFills.get(sender.tab.id);
  return current && current.expires > Date.now() ? current : null;
}

/* ------------------------------------------------------------- injection */

/**
 * The child frames a turned-down injection says are gone: "Frame with ID 118 was removed." (the only one asked for),
 * "No frame with id 118 in tab with id 5." or Firefox's "Invalid frame IDs: [118, 120]" (nothing has run in the rest).
 * Firefox says "Missing host permission for the tab" of frames none of which has a page to answer from any more (each
 * just replaced by another); of the page itself, the first frame, it means what it says.
 */
function goneFrames(err, frameIds) {
  const said = String((err && err.message) || err);
  if (/^missing host permission/i.test(said) && !frameIds.includes(0)) return frameIds;
  const [, ids] = /(?:^|\b)(?:frame with id|no frame with id|invalid frame ids:) \[?([\d, ]+)/i.exec(said) || [];
  const named = (ids || '').match(/\d+/g) || [];
  return frameIds.filter((id) => id !== 0 && named.includes(String(id)));
}

/** The frames of a tab that a script can run in, each with when the page in it started. null when none can say. */
const framesNow = (tabId) =>
  Promise.race([
    api.scripting.executeScript({
      target: { tabId, allFrames: true },
      injectImmediately: true,
      func: () => performance.timeOrigin,
    }),
    sleep(2000).then(() => null),
  ]).then(
    (found) => found && new Map(found.map((r) => [r.frameId, r.result])),
    () => null,
  );

/**
 * execute() for Firefox, which never answers for a frame that goes away while a script runs in it (an advert changed for
 * the next one, a CAPTCHA done with), nor then for any other frame in the call: a fill would never end. So each frame is
 * asked on its own, and one that no longer holds the page it was asked about, looked at twice, answers { frameId }.
 */
async function executeApart(tabId, frameIds, details) {
  const began = (await framesNow(tabId)) || new Map();
  const ids = frameIds || [...new Set([0, ...began.keys()])];
  const waiting = new Map(); // child frame -> { missed, gone() }
  const ask = async (frameId) => {
    try {
      return await api.scripting.executeScript({ ...details, target: { tabId, frameIds: [frameId] } });
    } catch (err) {
      if (goneFrames(err, [frameId]).length) return [{ frameId }];
      if (frameIds || !frameId) throw err;
      return [{ frameId, error: err }];
    }
  };
  const calls = ids.map((frameId) => {
    if (!frameId || !began.has(frameId)) return ask(frameId);
    const left = new Promise((resolve) => waiting.set(frameId, { missed: 0, gone: () => resolve([{ frameId }]) }));
    return Promise.race([ask(frameId).finally(() => waiting.delete(frameId)), left]);
  });
  const watch = async () => {
    for (let wait = 250; waiting.size; wait = Math.min(1000, wait * 1.5)) {
      await sleep(wait);
      const now = waiting.size ? await framesNow(tabId) : null;
      if (!now) continue;
      for (const [frameId, one] of waiting) {
        one.missed = now.get(frameId) === began.get(frameId) ? 0 : one.missed + 1;
        if (one.missed > 1 && waiting.delete(frameId)) one.gone();
      }
    }
  };
  watch();
  return (await Promise.all(calls)).flat();
}

/**
 * Run a script injection in every frame of a tab (or the given frames). A frame that has gone away since it was seen (an
 * ad's, a CAPTCHA's, an upload's) answers { frameId } and no result: the page is still there.
 */
async function execute(tabId, frameIds, details) {
  if (util.isFirefox() && !(frameIds && frameIds.every((id) => id === 0)))
    return executeApart(tabId, frameIds, details);
  if (frameIds)
    try {
      return await api.scripting.executeScript({ ...details, target: { tabId, frameIds } });
    } catch (err) {
      const gone = goneFrames(err, frameIds);
      if (!gone.length) throw err;
      const rest = frameIds.filter((id) => !gone.includes(id));
      return [...(rest.length ? await execute(tabId, rest, details) : []), ...gone.map((frameId) => ({ frameId }))];
    }
  try {
    return await api.scripting.executeScript({ ...details, target: { tabId, allFrames: true } });
  } catch (err) {
    return api.scripting.executeScript({ ...details, target: { tabId } });
  }
}

async function ensureInjected(tabId, frameIds, opts) {
  const allFrames = !opts || opts.allFrames !== false || !!frameIds;
  const probe = await execute(tabId, frameIds, {
    func: (forceAll) => {
      if (globalThis.__jtf?.version === 1 && globalThis.__jtf.ready) return { ready: true, needsInject: false };
      let isTop;
      try {
        isTop = window.self === window.top;
      } catch (err) {
        isTop = false;
      }
      if (isTop || forceAll) return { ready: false, needsInject: true };
      const dom = globalThis.JTF && globalThis.JTF.dom;
      if (dom && typeof dom.hasInteractiveControls === 'function')
        return { ready: false, needsInject: !!dom.hasInteractiveControls(document) };
      const sel =
        'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), select, textarea, [contenteditable]:not([contenteditable="false"]), [role="combobox"], [role="listbox"], [role="textbox"], [role="checkbox"], [role="radio"], [role="switch"], form button';
      if (document.designMode === 'on' || document.querySelector(sel)) return { ready: false, needsInject: true };
      const root = document.documentElement || document;
      if (root && document.createTreeWalker) {
        const walker = document.createTreeWalker(root, 1);
        // A web component can keep its boxes in a closed shadow root, which only JTF.dom can look into.
        for (let n = walker.nextNode(); n; n = walker.nextNode())
          if (n.shadowRoot || n.localName.includes('-')) return { ready: false, needsInject: true };
      }
      return { ready: false, needsInject: false };
    },
    args: [allFrames],
  });
  const missing = probe.filter((r) => r.result && !r.result.ready && r.result.needsInject).map((r) => r.frameId);
  if (missing.length) await execute(tabId, missing, { files: CONTENT_FILES });
}

// tabId -> what waits on the page in it (whenLeft).
const pageWaits = new Map();
const PAGE_LEFT = 'The page changed before JobToFill had finished with it: try again on this one.';
/** Did a call fail because its page was left: in our words, or the browser's ("Frame with ID 0 was removed.")? */
const pageLeft = (err) => /^The page changed before|\bframe with id 0\b/i.test(String((err && err.message) || err));

/** Which page a tab shows, told from any other it comes to show: when it started. null when no script can run in it. */
const pageIn = (tabId) =>
  api.scripting
    .executeScript({
      target: { tabId, frameIds: [0] },
      injectImmediately: true,
      func: () => performance.timeOrigin,
    })
    .then(
      ([r]) => (r && r.result) || null,
      () => null,
    );

/** Run `gone`, once, when the page a tab shows is left for another: { page, end() }, `page` the one it shows now. */
function whenLeft(tabId, gone) {
  const waits = pageWaits.get(tabId) || new Set();
  const end = () => {
    waits.delete(wait);
    if (!waits.size && pageWaits.get(tabId) === waits) pageWaits.delete(tabId);
  };
  // Not answered yet when the next page has (undefined): the one asked is frozen, and never will.
  const wait = { page: undefined, gone, end };
  pageIn(tabId).then((page) => (wait.page = page));
  pageWaits.set(tabId, waits.add(wait));
  return wait;
}

api.tabs.onUpdated.addListener(async (tabId, info) => {
  const waits = pageWaits.get(tabId);
  if (!waits || (!info.status && !info.url)) return;
  const asked = [...waits];
  // A frame that loads and an address a script changes say so too: only another page is one that was left.
  const now = await pageIn(tabId);
  for (const wait of asked) if (wait.page !== null && wait.page !== now && waits.delete(wait)) wait.gone();
});

/**
 * A call into a tab's page, turned down once the page is left. A browser keeps that page, frozen, for its Back button
 * and never answers for it.
 */
function whileThere(tabId, call) {
  return new Promise((resolve, reject) => {
    const wait = whenLeft(tabId, () => reject(new Error(PAGE_LEFT)));
    call.then(resolve, reject).finally(wait.end);
  });
}

// The turns that can scroll the page as they go (content/main.js inPlace).
const MOVES = new Set(['fill', 'applyAnswers', 'pending', 'problems']);
// The turns that work out the rules' answers again after a fill, by what the fill had (fillPayload).
const RULED = new Set(['pending', 'problems', 'sheet', 'inspect']);

/** A call's arguments with what the log says of this tab's employer beside the profile (lib/employer.js). */
async function withEmployer(tabId, args) {
  const [payload, ...more] = args || [];
  if (!payload || !payload.profile) return args;
  const tab = await api.tabs.get(tabId).catch(() => null);
  const about = await employers.about(tab, payload.profile).catch(() => ({}));
  return [{ ...about, ...payload }, ...more];
}

/** Have a page with frames in it keep its place while they are filled: each frame knows only its own scrolling. */
async function holdPage(tabId) {
  const func = () => {
    if (!window.frames.length) return 'alone';
    return globalThis.__jtf?.ready ? globalThis.__jtf.stay(true) : 'cold';
  };
  const ask = async () => (await execute(tabId, [0], { func }))[0]?.result;
  try {
    const held = await ask();
    if (held !== 'cold') return held === true;
    await ensureInjected(tabId, [0]);
    return (await ask()) === true;
  } catch {
    return false; // The call itself says what is wrong with the page.
  }
}

/** They are done: the page goes back to where you had it, unless you scrolled, clicked or typed in it or a frame. */
async function letPageGo(tabId) {
  const frames = await execute(tabId, null, { func: () => !!globalThis.__jtf?.ready && globalThis.__jtf.stirred() });
  const target = { tabId, frameIds: [0] };
  const args = [frames.some((f) => f.result)];
  await api.scripting.executeScript({ target, args, func: (yours) => globalThis.__jtf?.stay(false, yours) });
}

/** What each frame's content script answers to a call (callEach), the page around them keeping its place meanwhile. */
async function callFrames(tabId, method, ...rest) {
  if (RULED.has(method)) rest[0] = await withEmployer(tabId, rest[0]);
  const held = MOVES.has(method) && (await holdPage(tabId));
  try {
    return await callEach(tabId, method, ...rest);
  } finally {
    if (held) letPageGo(tabId).catch(() => {});
  }
}

/**
 * Call globalThis.__jtf[method](...args) in the content script of each frame.
 * Warm frames execute in a single executeScript roundtrip (probe + dispatch combined). Cold frames without
 * interactive controls (blank/ad/tracker child iframes) skip injecting CONTENT_FILES unless opts.allFrames or
 * explicit frameIds are given. A frame whose call threw answers { frameId, error }; one that went away during it,
 * { frameId, away: true } (never `gone`: the job page's reader says that of a job, "This position is no longer active").
 * The page itself going away ends the call (PAGE_LEFT).
 */
async function callEach(tabId, method, args, frameIds, opts) {
  const allFrames = !!(opts && opts.allFrames) || !!frameIds;
  const run = (...what) => whileThere(tabId, execute(tabId, ...what));
  const results = await run(frameIds, {
    func: async (name, params, forceAll) => {
      if (globalThis.__jtf?.version === 1 && globalThis.__jtf.ready) {
        try {
          return { ready: true, value: await globalThis.__jtf[name](...params) };
        } catch (err) {
          return { ready: true, value: { error: String((err && err.message) || err) } };
        }
      }
      let isTop;
      try {
        isTop = window.self === window.top;
      } catch (err) {
        isTop = false;
      }
      if (isTop || forceAll) return { ready: false, needsInject: true };
      const dom = globalThis.JTF && globalThis.JTF.dom;
      if (dom && typeof dom.hasInteractiveControls === 'function')
        return { ready: false, needsInject: !!dom.hasInteractiveControls(document) };
      const sel =
        'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), select, textarea, [contenteditable]:not([contenteditable="false"]), [role="combobox"], [role="listbox"], [role="textbox"], [role="checkbox"], [role="radio"], [role="switch"], form button';
      if (document.designMode === 'on' || document.querySelector(sel)) return { ready: false, needsInject: true };
      const root = document.documentElement || document;
      if (root && document.createTreeWalker) {
        const walker = document.createTreeWalker(root, 1);
        // A web component can keep its boxes in a closed shadow root, which only JTF.dom can look into.
        for (let n = walker.nextNode(); n; n = walker.nextNode())
          if (n.shadowRoot || n.localName.includes('-')) return { ready: false, needsInject: true };
      }
      return { ready: false, needsInject: false };
    },
    args: [method, args || [], allFrames],
  });
  const coldIds = results.filter((r) => r.result && !r.result.ready && r.result.needsInject).map((r) => r.frameId);
  const merged = new Map();
  for (const r of results) {
    if (r.result && r.result.ready) {
      merged.set(r.frameId, {
        frameId: r.frameId,
        ...(r.error ? { error: String(r.error.message || r.error) } : {}),
        ...(r.result.value || {}),
      });
    } else if (r.error) {
      merged.set(r.frameId, { frameId: r.frameId, error: String(r.error.message || r.error) });
    }
  }
  if (coldIds.length) {
    await run(coldIds, { files: CONTENT_FILES });
    const dispatch = {
      func: async (name, params) => {
        if (!globalThis.__jtf?.ready) return { incompleteLoad: true };
        try {
          return { value: await globalThis.__jtf[name](...params) };
        } catch (err) {
          return { value: { error: String((err && err.message) || err) } };
        }
      },
      args: [method, args || []],
    };
    const ran = await run(coldIds, dispatch);
    // Retry an incomplete installation once, only in frames where the method never ran.
    // Replaying a fill or a click after dispatch could repeat a real action.
    const partial = ran.filter((r) => r.result?.incompleteLoad).map((r) => r.frameId);
    if (partial.length) {
      await run(partial, { files: CONTENT_FILES });
      ran.push(...(await run(partial, dispatch)));
    }
    for (const r of ran) {
      merged.set(r.frameId, {
        frameId: r.frameId,
        ...(r.error ? { error: String(r.error.message || r.error) } : {}),
        ...(r.result?.incompleteLoad
          ? { error: 'The form tools could not finish loading. Reload this page and try again.' }
          : (r.result && r.result.value) || {}),
      });
    }
    results.push(...ran);
  }
  // Every frame answers something: one that didn't has no page to answer from any more.
  for (const r of results) if (!r.result && !r.error) merged.set(r.frameId, { frameId: r.frameId, away: true });
  if ((merged.get(0) || {}).away) throw new Error(PAGE_LEFT);
  return [...merged.values()];
}

const CANT_RUN = 'JobToFill can’t run on this page (browser pages and add-on stores are off-limits).';
const NEEDS_ACCESS =
  'JobToFill doesn’t have access to this site yet. Open the JobToFill toolbar popup and click “Allow”.';

/**
 * Turn an injection error into something a person can act on. Firefox reports both restricted
 * pages and a missing permission as "Missing host permission", so check which one it is.
 */
async function explainError(err, tabId) {
  const msg = String((err && err.message) || err);
  if (/cannot access|cannot be scripted|extensions gallery|webstore|privileged/i.test(msg)) return CANT_RUN;
  if (pageLeft(err)) return PAGE_LEFT;
  if (!/permission/i.test(msg)) return msg;
  const tab = tabId == null ? null : await api.tabs.get(tabId).catch(() => null);
  if (!tab || !/^(https?|file):/.test(tab.url || '')) return CANT_RUN;
  return (await api.permissions.contains({ origins: ['<all_urls>'] })) ? CANT_RUN : NEEDS_ACCESS;
}

/* ------------------------------------------------------------------ fill */

const docMeta = (d) => (d ? { name: d.name, size: d.size, type: d.type, updatedAt: d.updatedAt } : null);

/**
 * What a letter and a CV put in one file are called ("ada_lovelace_cover_letter_and_cv_acme.pdf"), for an upload that
 * asks for both together (Agentis Capital). '' unless both are there, as PDFs.
 */
function jointName(letter, cv) {
  if (![letter, cv].every((d) => d && /\.pdf$/i.test(d.name || ''))) return '';
  const named = letter.name.replace(/cover([_ -]?)letter/i, (m, gap) => `${m}${gap || '_'}and${gap || '_'}cv`);
  return named === letter.name ? letter.name.replace(/\.pdf$/i, '_and_cv.pdf') : named;
}

/** A separate declaration can rule out AI throughout the form, even in an embedded application. */
const humanApplication = async (tabId) => (await callFrames(tabId, 'writingPolicy')).some((f) => f.humanApplication);

/**
 * What a fill puts on the page: the active profile, plus the cover letter (and tailored CV) written
 * for the application open in this tab, which take the place of the stored ones.
 */
async function fillPayload(tabId) {
  const { profile, settings } = await store.getActive();
  const tab = await api.tabs.get(tabId).catch(() => null);
  const here = await applicationHere(tabId, tab, profile.id);
  const letter = here.letter && !(await humanApplication(tabId)) ? here.letter : null;
  const docs = await store.docInfo(profile.id);
  // The documents that may be standing where this fill's go: yours, and what was written for you, by name.
  const made = (await store.getLetters()).filter((l) => l.profileId === profile.id);
  const nameOf = (d) => (d ? [d.name] : []);
  const ours = {
    'file.resume': [...new Set([docs.resume, ...made.map((l) => l.cv)].flatMap(nameOf))],
    'file.coverLetter': [...new Set([docs.coverLetter, ...made.map((l) => l.pdf)].flatMap(nameOf))],
  };
  // (And a letter and a CV in one file, whichever they were.)
  const cvs = (d) => [d.resume || d.cv, docs.resume].map((cv) => jointName(d.coverLetter || d.pdf, cv));
  const joint = [...new Set([docs, ...made].flatMap(cvs).filter(Boolean))];
  const usual = {};
  let filled = profile;
  // How well you speak a language your profile only names, as your CV says it ("French (B2)"): the file is read once.
  if (docs.resume && fields.languageEntries(profile).some((e) => !e.said)) {
    const text = await cvTextFor(profile, await store.getKit(profile.id));
    filled = { ...profile, cvLanguages: fields.cvLanguages(text) };
  }
  if (letter) {
    filled = { ...filled, coverLetter: letter.text || profile.coverLetter };
    if (letter.pdf && docs.coverLetter) usual['file.coverLetter'] = docs.coverLetter.name;
    docs.coverLetter = docMeta(letter.pdf) || docs.coverLetter;
    if (letter.useCv && letter.cv) {
      if (docs.resume) usual['file.resume'] = docs.resume.name;
      docs.resume = docMeta(letter.cv);
    }
  }
  const now = jointName(docs.coverLetter, docs.resume);
  ours['file.resume'].push(...joint);
  usual['file.resume'] = [usual['file.resume'], ...joint].filter((n) => n && n !== now);
  // Where the job is ("…authorized to work in the country where this role is based?"), from what this tab already
  // knows: the job found for it (Quick apply, AI answers) or its letter. Never a new request; else the page says.
  const known = await knownTabJob(tabId, tab && tab.url, profile.id);
  const written = letter
    ? (letter.analysis && letter.analysis.location) || (letter.posting && letter.posting.location)
    : '';
  const jobLocation = (known && known.location) || written || '';
  // Who it is to, and what was sent there before ("Have you applied to us before?").
  const about = await employers.about(tab, profile, known).catch(() => ({}));
  const payload = { profile: filled, settings, docs, ours, usual, jobLocation, ...about };
  return { payload, letter, here, tab, sourceProfile: profile };
}

/**
 * Derive initial application hosts from the tab URL and any previously known step hosts, avoiding a redundant
 * pre-fill executeScript roundtrip across all frames (child frames also check their own ATS URL in byAddress()).
 */
function initialApplicationHosts(tabUrl, also) {
  const hosts = new Set(also || []);
  if (tabUrl && jobpage.ats(tabUrl).stage === 'application') {
    const h = hostOf(tabUrl);
    if (h) hosts.add(h);
  }
  return [...hosts];
}

/**
 * The hosts of a tab's frames whose address is a job application's (iCIMS's …/questions?in_iframe=1, Workday's
 * …/apply), and `also` (the step before's, when auto-advance or Apply for me moved on from it): a step there holding
 * nothing but the employer's own questions is still part of the application, and those questions are the AI's.
 */
async function applicationHosts(tabId, also) {
  const frames = await execute(tabId, undefined, { func: () => location.href }).catch(() => []);
  const hosts = new Set(also || []);
  for (const f of frames) {
    const url = typeof f.result === 'string' ? f.result : '';
    if (url && jobpage.ats(url).stage === 'application') hosts.add(new URL(url).hostname);
  }
  return [...hosts];
}

// Form kinds ordered by priority when merging multiple frames in one tab.
const FORM_KIND_ORDER = ['job', 'checkout', 'account', 'questionnaire', 'general'];
function pickFormKind(frames) {
  const kinds = (frames || []).map((f) => (f && f.formKind) || (f && f.jobContext ? 'job' : null)).filter(Boolean);
  for (const k of FORM_KIND_ORDER) if (kinds.includes(k)) return k;
  return 'general';
}

/** Can the AI answer leftover questions on this formKind under these settings? Never on checkout or account. */
function aiAllowedForKind(formKind, settings, anyForm = false) {
  const kind = formKind || 'job';
  if (kind === 'checkout' || kind === 'account') return { ok: false, reason: 'blocked-form-kind' };
  if (kind === 'questionnaire' || kind === 'general') {
    if (settings && settings.aiQuestionnaires === true) return { ok: true };
    if (anyForm && settings && settings.aiAnyForm === true) return { ok: true, anyForm: true };
    return { ok: false, reason: 'opt-in-required' };
  }
  return { ok: true };
}

// tabId -> the fill running in that tab: { plain, own, page, done }. Two at once would each take the other's changes for
// the page's own, and Undo would put back nothing. The same plain fill asked for again (the shortcut pressed twice, Fill
// during an auto-advance) joins the running one; any other (Quick apply's letter and CV, a letter attached) waits for
// it, then runs. So does one you press while the check fills (`own`): that fill asks no AI, and read the settings before
// the popup's "Always tick these" changed them. A fill whose page was left has nothing to do with the next page's, which
// starts at once. The account flow's own fills don't wait: it takes one look at a time itself (flowBusy), and a sign-in
// filled again with another password runs inside the click step of the fill that asked for it.
const tabFills = new Map();
const FILL_QUEUE_WAIT = 5 * 60e3; // the longest a fill waits for the one before, the time its AI answers take apart

/**
 * Fill the form in a tab. Options: toast (say what happened on the page), only (just these field types,
 * replacing what is there unless force: false), hold (leave these types alone), replace (overwrite these
 * types even when they hold something), consents (tick acknowledgements whatever the setting says), ai
 * (false: no AI answers), aiToast (say on the page when the AI answers are in), waitAi, quick (a fill
 * Quick apply makes itself), flow (a fill the person started: on a sign-in or sign-up page it may sign in or
 * create the account, see accountStep), auto (a fill the account flow made itself, after one of its clicks),
 * advance (the next step's fill, after auto-advance clicked "Next"), page (the address it is for: none other is
 * filled), since (when the check it is for began: nothing goes in if Undo was pressed after that), announce (async
 * (summary, lines) => true when it said on the page what happened, before any click, in place of the fill's own toast),
 * by (who drew what it says already: 'popup' or 'panel', so nothing is asked on the page as well).
 *
 * One the person started asks first (lib/before.js): on a job they applied to already it fills nothing, and answers with
 * the question, { ask }.
 */
function fillTab(tabId, options) {
  const opts = { toast: false, ...options };
  const plain = !opts.only && !opts.replace && !opts.hold && !opts.quick && !opts.auto && !opts.consents;
  const running = tabFills.get(tabId);
  const entry = { plain, own: !!opts.pilot, page: followPage(tabId) };
  entry.done = (async () => {
    if (running && (await running.page.here())) {
      if (plain && running.plain && (!running.own || opts.pilot)) return running.done;
      if (!opts.auto) await Promise.race([running.done.catch(() => {}), fillStuck(tabId)]);
    }
    const asks = askFirst(tabId, opts, plain);
    const first = await asks;
    if (first && first.ask) return asked(first.ask);
    // (Left while it was looked up: the page there now is not the one Fill was pressed on.)
    const own = opts.auto || opts.pilot || opts.advance;
    if (asks && !own && !(await entry.page.here())) return { error: PAGE_LEFT };
    return fillOnce(tabId, { ...opts, line: (first && first.line) || '' });
  })();
  tabFills.set(tabId, entry);
  const clear = () => {
    entry.page.end();
    if (tabFills.get(tabId) === entry) tabFills.delete(tabId);
  };
  entry.done.then(clear, clear);
  return entry.done;
}

/**
 * Is there something to ask before a fill (before.ask)? One the person started is asked everything; one JobToFill makes
 * itself further on (the account flow's, Apply for me's, the next step's) only stops where the site now says that they
 * have applied already, which many say no sooner than you are signed in.
 */
function askFirst(tabId, opts, plain) {
  const own = opts.pilot || opts.auto || opts.advance;
  if (opts.only || (opts.keep && !opts.pilot) || opts.reloaded || !(plain || own || opts.consents)) return null;
  const { cardId, forceAi, check, flow } = opts;
  return before.ask(tabId, opts.pilot ? 'auto' : 'fill', {
    press: { toast: true, cardId, forceAi, check, flow },
    toast: !opts.pilot && (own || opts.toast) && opts.by !== 'panel',
    only: own ? 'repeat' : null,
  });
}

/** What a fill that asked first answers: nothing was filled. */
const asked = (ask) => ({
  ask,
  says: ask.text,
  filled: 0,
  detected: 0,
  skipped: 0,
  missing: [],
  unmatched: [],
  notes: [],
});

/** The page a tab's fill is for: { here(), end() }. One its own upload sends away to be read comes back (refill). */
function followPage(tabId) {
  const away = () => (pageReloads.get(tabId) || {}).frameId === 0;
  let left = false;
  let wait;
  const follow = () => (wait = whenLeft(tabId, () => (away() ? follow() : (left = true))));
  follow();
  return {
    end: () => wait.end(),
    /** Has the tab shown it all along? Gone back to since, it is filled anew. */
    async here() {
      const now = await pageIn(tabId);
      return !left && (away() || wait.page === null || wait.page === now);
    },
  };
}

/** Resolves once the fill running in a tab has been at it too long, the time the AI writes for it not counted. */
async function fillStuck(tabId) {
  for (let left = FILL_QUEUE_WAIT; left > 0;) {
    await sleep(1000);
    if (!aiRunning(tabId)) left -= 1000;
  }
}

/** One fill of a tab (fillTab runs them one at a time). */
async function fillOnce(tabId, opts) {
  const { payload, letter, here, tab, sourceProfile } = await fillPayload(tabId);
  if (opts.expectedLetter && letter?.id !== opts.expectedLetter)
    return { error: 'The application or selected document changed. No document was attached.' };
  if (opts.page && opts.page !== application.pageUrl(tab?.url)) return { error: 'The page changed.' };
  if (opts.consents) payload.settings = { ...payload.settings, consents: true };
  // A fill JobToFill makes itself, after your press (the check's, Apply for me's later ones): never over what you typed
  // since, whatever Overwrite says.
  if (opts.keep) payload.settings = { ...payload.settings, overwrite: false };
  const { settings } = payload;
  if (opts.only) Object.assign(payload, { only: opts.only, force: opts.force !== false });
  if (opts.replace) payload.replace = opts.replace;
  if (opts.since) payload.since = opts.since;
  if (opts.cardId) payload.cardId = String(opts.cardId);
  // A letter and CV asked for this application that are still being written, or couldn't be: every fill leaves their
  // uploads alone, so your usual CV never goes in unsaid (lib/desk.js). Not one that puts in just those, asked for.
  const waits = opts.only ? [] : here.unsure ? desks.doubted(here.unsure) : desks.holds(here.desk, letter);
  const hold = [...new Set([...(opts.hold || []), ...waits])];
  if (hold.length) payload.hold = hold;
  // With AI answers on, the page opens custom dropdowns it left empty to read their options for the model.
  const aiReady =
    opts.only || opts.ai === false
      ? { ok: false, reason: 'off' }
      : await aiAvailable(settings, { force: !!opts.forceAi });
  payload.ai = aiReady.ok;
  payload.applicationHosts = initialApplicationHosts(tab && tab.url, opts.applicationHosts);
  payload.accountFlow = !!opts.flow && !opts.only && settings.accountFlow !== false;
  // So is the next step of an application, after auto-advance clicked "Next" (Workday shows its header and step bar
  // a moment before the step's questions).
  if (opts.auto || opts.advance) payload.settleFirst = true;
  // A fill JobToFill makes itself on a page it may have been through (Quick apply's second, the account flow's)
  // builds on the one before it; one the person presses tries everything again.
  payload.again = !!(opts.quick || opts.auto || opts.replace || opts.pilot);
  payload.anyway = !!(opts.onward || opts.auto || opts.advance);
  if (payload.accountFlow) {
    const flow = await getFlow(tabId);
    if (flow) payload.accountIgnore = flowIgnore(flow);
  }

  if (payload.accountFlow) flowEnter(tabId);
  try {
    return await fillFrames(tabId, { ...opts, sourceUrl: tab?.url, sourceProfile, here }, payload, letter, aiReady);
  } finally {
    if (payload.accountFlow) flowLeave(tabId);
  }
}

/**
 * Probe child frames for visible interactive controls after a top-frame cascade (e.g. changing Country or payment
 * method on Stripe Checkout Demo unhides a card iframe), returning child frameIds that were unfilled or newly mounted.
 */
async function revealedChildFrames(tabId, priorFrames) {
  const filledIds = new Set(priorFrames.filter((f) => f && f.filled > 0).map((f) => f.frameId));
  const probed = await execute(tabId, undefined, {
    func: () => {
      try {
        if (window.self === window.top) return false;
      } catch (err) {
        /* cross-origin child frame */
      }
      if (!document.body) return false;
      const sel =
        'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), select, textarea, [contenteditable]:not([contenteditable="false"]), [role="combobox"], [role="textbox"]';
      const hasVisible = (root) => {
        for (const el of root.querySelectorAll(sel)) {
          const r = el.getBoundingClientRect();
          if (r.width > 0 || r.height > 0) return true;
        }
        return false;
      };
      if (hasVisible(document)) return true;
      const walker = document.createTreeWalker(document.documentElement || document, 1);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.shadowRoot && hasVisible(n.shadowRoot)) return true;
      }
      return false;
    },
  }).catch(() => []);
  return probed.filter((r) => r.frameId !== 0 && r.result === true && !filledIds.has(r.frameId)).map((r) => r.frameId);
}

/**
 * What a page's own scripts keep about the questions on it, by the frame's address: Greenhouse's boards hold every
 * list's options (dom.takeLists), which no content script can see. It is only read, and goes no further than the frame.
 */
async function pageAsks(tabId) {
  const read = await execute(tabId, undefined, {
    world: 'MAIN',
    func: () => {
      try {
        const data = (globalThis.__remixRouter || globalThis.__remixContext || {}).state;
        const route = Object.values((data && data.loaderData) || {}).find((r) => r && r.jobPost);
        if (!route) return null;
        const { questions, eeoc_sections, demographic_questions } = route.jobPost;
        return {
          at: location.href,
          post: JSON.parse(JSON.stringify({ questions, eeoc_sections, demographic_questions })),
        };
      } catch (err) {
        return null;
      }
    },
  }).catch(() => []);
  return read.map((r) => r.result).filter(Boolean);
}

/** fillOnce, once its payload is ready: the frames' fills, the AI's turn, the account flow's or the steps' next move. */
async function fillFrames(tabId, opts, payload, letter, aiReady) {
  const { profile, settings } = payload;
  if (letter || opts.reloaded) {
    const [current, active] = await Promise.all([api.tabs.get(tabId).catch(() => null), store.getSettings()]);
    if (
      active.activeProfileId !== profile.id ||
      !current ||
      application.pageUrl(current.url) !== application.pageUrl(opts.sourceUrl)
    )
      return { error: 'The application or profile changed. Fill again on the new page.' };
  }
  const fillStartedAt = Date.now();
  let frames;
  let nowhere = '';
  const names = [profile.personal.firstName, profile.personal.lastName, profile.personal.preferredName];
  const forFlow = payload.accountFlow ? { quick: !!opts.quick } : null;
  beginFill(tabId, profile.contact.email, letter && letter.id, names, profile.id, opts.sourceUrl, forFlow);
  pageReloads.delete(tabId);
  payload.asks = await pageAsks(tabId);
  try {
    frames = await orReload(tabId, callFrames(tabId, 'fill', [payload]));
    // No form in any frame: nothing was touched. What the page is, where that can be told; else it is filled as it is.
    if (frames.some((f) => f.formless) && !frames.some((f) => f.detected || f.reloading)) {
      const looks = frames.map((f) => ({ ...f, form: !f.formless && !f.away && f.frame !== 'captcha' }));
      nowhere = await nowhereIn(tabId, { looks }).catch(() => '');
      if (!nowhere) frames = await orReload(tabId, callFrames(tabId, 'fill', [{ ...payload, anyway: true }]));
    }
    // Cross-frame cascade re-fill: when a top-frame cascade (Country / billing / payment toggle) reveals or mounts
    // a previously hidden/empty child frame (e.g. Stripe card iframe), fill those child frames while secrets are open.
    if (
      !opts.only &&
      !pageReloads.has(tabId) &&
      !frames.some((f) => f.reloading) &&
      frames.some((f) => f.cascadeChanged) &&
      (frames.some((f) => f.hasIframes) || frames.length > 1)
    ) {
      await sleep(200);
      const retryIds = await revealedChildFrames(tabId, frames);
      if (retryIds.length) {
        const retried = await callFrames(tabId, 'fill', [{ ...payload, again: true }], retryIds).catch(() => []);
        for (const rf of retried) {
          const idx = frames.findIndex((f) => f.frameId === rf.frameId);
          if (idx >= 0) frames[idx] = rf;
          else frames.push(rf);
        }
      }
    }
  } catch (err) {
    // A frame that went away mid-fill (Firefox then turns down the whole call) because an upload sent it to be read.
    if (!pageReloads.has(tabId)) return { error: await explainError(err, tabId) };
    frames = [];
  } finally {
    endFill(tabId);
  }
  // An upload sent its page away to be read (iCIMS's résumé box): the page it comes back as is filled instead. Each
  // time takes a document not put in before, so it ends.
  const gone = frames.find((f) => f.reloading);
  const reload = pageReloads.get(tabId) || (gone && { frameId: gone.frameId, ...gone.reloading });
  if (reload && reload.docs.some((t) => !(payload.attached || []).includes(t)))
    return refill(tabId, opts, payload, letter, aiReady, reload);

  // A sign-in step that asks for an emailed code: look out for it even when automatic watching is off.
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!opts.only && tab && !tab.incognito && (await otpReady())) watchOtp(tabId).catch(() => {});

  const summary = mergeReports(frames);
  if (nowhere) Object.assign(summary, { nowhere, ...(await nowhereSaid(tabId, nowhere, 'Fill')) });
  // Filled as the everyday form it is (Fill pressed on Cripps's "Contact us"), and said not to be the application where
  // the page has its own way to that.
  if (frames.some((f) => f.contact) && !frames.some((f) => f.detected && !f.contact)) {
    const apply = await applyLinkOn(tabId);
    if (apply) {
      summary.apply = apply;
      summary.notes.unshift(
        `This is a form for writing to the employer, not the application: that is under the page’s own “${apply.text}”.`,
      );
    }
  }
  // What went in before the page drew itself again from your CV (see refill).
  if (opts.reloaded) {
    for (const t of opts.reloaded.docs) summary.docs[t] = 'filled';
    summary.filled += opts.reloaded.docs.length;
    summary.notes.unshift(
      'The site read your CV and drew the form again from it: JobToFill filled the form again from your profile.',
    );
  }
  summary.letter = letter && letter.text ? { id: letter.id, company: letter.posting && letter.posting.company } : null;
  const card = await documentsCard(tabId, summary, letter, opts.here);
  if (card) {
    summary.notes.unshift(card.text);
    summary.actions = cardActions(card.actions);
  }
  // The letter's doubts, not said on the step before, which had no box for one.
  const owing = opts.here && opts.here.desk;
  if (owing && owing.owes && letterWent(summary.docs)) {
    summary.notes.unshift(owing.owes);
    await store.patchQuickStatus(owing.tabId, owing.id, { owes: '' });
  }
  // What the gate says without asking (lib/before.js) comes first: it is about the whole application.
  // (That the job is closed, where there is nothing to fill, is what the fill itself says.)
  if (opts.line && opts.line !== summary.says) summary.notes.unshift(opts.line);
  const top = frames.find((f) => f.frameId === 0);
  // Logged on the side: reading the employer and the role off the page never holds up the fill.
  // Only genuine job applications (with profile fields filled) are logged (never checkouts, accounts, or general forms).
  if (
    summary.formKind === 'job' &&
    summary.jobContext &&
    !opts.only &&
    settings.logApplications !== false &&
    top &&
    top.url
  )
    logApplication(tabId, top, summary.filled, profile.name, profile.id, stepHosts(payload, frames), {
      letter,
      desk: opts.here && opts.here.desk,
    }).catch(() => {});
  // A last step with no boxes ("Review and submit"), reached another day in another tab: watched for what sends it.
  else if (!opts.only) appliedTabs.resume(tab).catch(() => {});
  // What the rules left empty goes to the AI, in the background: the fill doesn't wait for it.
  // Gated by formKind: allowed on 'job' when aiAnswers is on, on 'questionnaire'/'general' only when aiQuestionnaires
  // (or aiAnyForm for open questions) is explicitly opted in, and never on 'checkout' or 'account'.
  const pending = frames.flatMap((f) => (f.pending || []).map((item) => ({ ...item, frameId: f.frameId })));
  summary.pending = pending.length;
  let run = null;
  // Stopped meanwhile (Apply for me's Stop): no AI is started, and nothing is clicked.
  const halted = () => !!(opts.signal && opts.signal.aborted);
  const anyForm = !frames.some((f) => f.jobContext) && summary.anyForm;
  const kindGate = aiAllowedForKind(summary.formKind, settings, anyForm);
  if (pending.length && !opts.only && opts.ai !== false && !halted() && kindGate.ok) {
    if (aiReady.ok) {
      summary.ai = { status: 'running', stage: summary.formKind === 'job' ? 'job' : 'writing', asked: pending.length };
      const aiToast = opts.aiToast != null ? opts.aiToast : opts.toast;
      run = answerWithAi(tabId, pending, {
        source: { url: opts.sourceUrl, profile: opts.sourceProfile, settings },
        toast: aiToast && settings.toast !== false,
        again: payload.again,
        formKind: summary.formKind,
        // Only another form's open questions (Settings › "Answer open questions on any form"): no job to look for.
        noJob: !frames.some((f) => f.jobContext),
        anyForm,
      });
      if (opts.waitAi) summary.ai = await run;
    } else summary.ai = { status: aiReady.reason, asked: pending.length };
  }
  // Signing in and creating job-portal accounts (Settings › "Sign in and create job-portal accounts for me").
  const pageReadyAt = frames.reduce((max, f) => Math.max(max, (f && f.readyAt) || 0), 0) || fillStartedAt;
  const account = await accountStep(tabId, frames, settings, { ...opts, fillStartedAt: pageReadyAt }).catch((err) => ({
    lines: [`JobToFill couldn’t continue signing you in: ${String((err && err.message) || err)}`],
    end: true,
  }));
  const flowLines = (account && account.lines) || [];
  summary.account = account ? { lines: flowLines, clicked: account.clicked || [] } : null;
  // A multi-step application's next step (Settings › "Move through multi-step applications for me"): hard-blocked on
  // checkout forms so autoAdvance never advances a purchase flow.
  const stepping =
    summary.formKind !== 'checkout' &&
    !flowLines.length &&
    !opts.only &&
    !opts.pilot &&
    !pilots.has(tabId) &&
    settings.autoAdvance &&
    (opts.advance || frames.some((f) => f.jobContext));
  // A step is only left once it is done: the AI's answers first (this fill's, or those an earlier fill still writes).
  const settle = async () => {
    if (run) summary.ai = await run;
    else await aiSettled(tabId);
  };
  const advance = stepping
    ? await advanceStep(tabId, payload, opts, {
        held: summary.held > 0 && (desks.working(opts.here.desk) ? 'writing' : 'yours'),
        settle,
        hosts: stepHosts(payload, frames),
      }).catch(() => null)
    : null;
  const stepLines = (advance && advance.lines) || [];
  // Said before any click: the fill's summary (a chained step's empty Review needs none), what the account flow and the
  // steps do next and why they stop.
  const lines = [...flowLines, ...stepLines];
  summary.onward = lines.length > 0;
  const said = opts.announce ? await opts.announce(summary, lines).catch(() => false) : false;
  // (A page with nothing for a fill, where the account flow acts or only looks, needs no "No form to fill on this page".)
  const bare = !summary.detected && (opts.advance || (payload.accountFlow && (opts.auto || flowLines.length > 0)));
  const head = opts.toast && !bare ? [summaryText(summary)] : [];
  if (!said && settings.toast !== false && (head.length || lines.length))
    await showToast(tabId, [...head, ...lines].join('\n'), {
      undo: !!head.length && summary.undoable,
      actions: [...((head.length && summary.actions) || []), ...((account && account.actions) || [])],
      duration:
        summary.ai && summary.ai.status === 'running'
          ? 120000
          : account && (account.end || (account.actions || []).length)
            ? 60000 // seventy words on why signing in stopped and the way on, or “Remember this sign-in?”, asked once
            : lines.length || (summary.actions || []).length
              ? 20000
              : undefined,
    });
  summary.notes.push(...lines);
  // Fill this page: once the AI's answers are in, the page is checked and what it still wants put right (checkAfter).
  const isApplication = frames.some((f) => f.jobContext);
  if (opts.check && !summary.error && !summary.onward && summary.detected && isApplication)
    summary.checking = !!checkAfter(tabId, opts.quick ? 'quick' : 'fill', {
      settle,
      url: opts.sourceUrl,
      hosts: stepHosts(payload, frames),
      // Quick apply's second fill leaves the AI to the run its first started: the check may still ask it.
      ai: aiReady.ok || (!!opts.quick && (await aiAvailable(settings)).ok),
      filled: summary.filled + ((opts.first && opts.first.filled) || 0),
      uploaded: uploadedIn(summary),
      sent: opts.reloaded ? opts.reloaded.docs : [],
      ...(opts.after ? opts.after() : {}),
    });
  // The click (or the wait for a CAPTCHA) comes after the toast that announces it.
  if (account && account.act && !halted()) await account.act().catch(() => {});
  // The next step is filled in the background: the fill that got here is done.
  if (advance && advance.act) advance.act().catch(() => advancing.delete(tabId));
  return summary;
}

/**
 * What a fill says of an application's CV and letter, with what to press: { text, actions }, or null. Uploads it left
 * for the ones being written (which then know where to go), or that couldn't be; or your usual CV put in, where a
 * tailored one could go.
 */
async function documentsCard(tabId, summary, letter, { desk, unsure } = {}) {
  // Its CV's box, left for the tailored one, may hold your usual one from the fill before: what is said of it later.
  if (desk && desks.holds(desk, letter).includes('file.resume')) {
    const inBox = summary.standing['file.resume'] || '';
    const { resume } = await store.docInfo(desk.profileId);
    const inPlace = !!inBox && !!resume && inBox === resume.name;
    desk = { ...desk, inPlace, inBox };
    await store.patchQuickStatus(desk.tabId, desk.id, { inPlace, inBox });
  }
  if (summary.held && (desk || unsure)) {
    if (desk && desks.working(desk) && (desk.formTab ?? desk.tabId) !== tabId)
      await store.patchQuickStatus(desk.tabId, desk.id, { formTab: tabId });
    // This step has their boxes, whatever the first one had.
    if (desk && !desk.boxes) {
      desk = { ...desk, boxes: true };
      await store.patchQuickStatus(desk.tabId, desk.id, { boxes: true });
    }
    return desk && !desks.working(desk) ? deskCard(desk) : desks.heldNote(unsure || desk, !!unsure);
  }
  const tailored = letter && letter.useCv && letter.cv;
  if ((summary.docs || {})['file.resume'] !== 'filled' || tailored || !summary.jobContext || (desk && desk.usual))
    return null;
  const ready = !llm.problem(await store.aiConfig()) && !(await humanApplication(tabId));
  return { text: 'Attached your usual CV.', actions: ready ? ['tailor'] : [] };
}

/** The hosts this step of an application is on: those its address names, and the frames the fill took for one. */
const stepHosts = (payload, frames) => [
  ...new Set([...(payload.applicationHosts || []), ...frames.filter((f) => f.jobContext && f.host).map((f) => f.host)]),
];

// tabId -> { frameId, docs, loadedAt }: the frame a fill's upload sent away to be read (iCIMS's résumé box), what went
// in, and when the page that went had started.
const pageReloads = new Map();
// tabId -> what the fill running there does on hearing of one (see orReload).
const reloadWatch = new Map();
// How long a page's other frames are waited for once one of them has gone away to be read.
const RELOAD_GRACE = 2000;

/**
 * A fill's call into a tab's frames: what they answer or, a moment after an upload sent one frame's page away to be
 * read, nothing. Firefox never answers for a page that went away during the call; the page that comes back is filled
 * instead (see refill).
 */
function orReload(tabId, call) {
  return new Promise((resolve, reject) => {
    const watch = () => setTimeout(() => resolve([]), RELOAD_GRACE);
    reloadWatch.set(tabId, watch);
    // The page that went away says so in a message of its own (jtf:reloading), which can come a moment later.
    const told = async () => {
      for (const by = Date.now() + 300; Date.now() < by && !pageReloads.has(tabId);) await sleep(20);
    };
    const answer = async () => {
      const frames = await call;
      if (frames.some((f) => f.away)) await told();
      return frames;
    };
    answer()
      .catch(async (err) => {
        if (pageLeft(err)) await told();
        throw err;
      })
      .then(resolve, reject)
      .finally(() => {
        if (reloadWatch.get(tabId) === watch) reloadWatch.delete(tabId);
      });
  });
}

/**
 * A fill whose upload sent its page away (iCIMS's résumé box sends the whole profile form, to read the CV): once the
 * page is back, it is filled again. The documents that went in are not put in a second time, and what the site read
 * from the CV gives way to your profile's answers whatever Overwrite says: the site wrote it, not you.
 */
async function refill(tabId, opts, payload, letter, aiReady, reload) {
  // Said until it is back: the page that goes away meanwhile is this fill's own doing (fillTab).
  pageReloads.set(tabId, reload);
  const back = await frameBack(tabId, reload);
  pageReloads.delete(tabId);
  if (!back) return { error: 'The page reloaded once your CV went in, and hasn’t come back: press Fill when it has.' };
  const docs = [...new Set([...(payload.attached || []), ...reload.docs])];
  const tab = await api.tabs.get(tabId).catch(() => null);
  const again = {
    ...payload,
    attached: docs,
    settleFirst: true,
    settings: { ...payload.settings, overwrite: true },
    applicationHosts: initialApplicationHosts(tab && tab.url, payload.applicationHosts),
  };
  return fillFrames(tabId, { ...opts, reloaded: { docs } }, again, letter, aiReady);
}

/**
 * Wait (half a minute at most) for the frame a page went away from (`frameId`) to hold its next one, loaded: a page
 * that started after `loadedAt`, the one that went (whatever else injected itself there since, the code watch).
 */
async function frameBack(tabId, { frameId, loadedAt }) {
  const look = () =>
    whileThere(
      tabId,
      api.scripting.executeScript({
        target: { tabId, frameIds: [frameId] },
        func: (was) => document.readyState === 'complete' && performance.timeOrigin > was,
        args: [Number(loadedAt) || 0],
      }),
    ).catch(() => []);
  for (const until = Date.now() + 30e3; Date.now() < until;) {
    await sleep(300);
    if (!(await api.tabs.get(tabId).catch(() => null))) return false;
    // Firefox holds a look into a page still loading until it has loaded: never past the wait.
    const [r] = await Promise.race([look(), sleep(Math.max(0, until - Date.now())).then(() => [])]);
    if (r && r.result === true) return true;
  }
  return false;
}

/** Wait for the AI answers being written for this tab to be in, however long the run takes (one gone quiet ends itself). */
async function aiSettled(tabId) {
  while (aiRunning(tabId)) await sleep(500);
}

/*
 * Multi-step applications (Settings › "Move through multi-step applications for me", off unless you switch it on):
 * once a fill has done a step, the step's own "Next" or "Save and Continue" is clicked when nothing on it is left for
 * you (content/account.js stepState: no required box empty, no terms, no error, no CAPTCHA), and the next step is
 * filled, up to ADVANCE_STEPS steps. It stops before the step that submits the application: that is always yours.
 */
const ADVANCE_STEPS = 12;
const ADVANCE_WAIT = 20e3; // how long the next step may take to show
// tabId -> { steps, ai, unsure }: the steps clicked through since the Fill you pressed, the answers the AI put in on
// them, and the questions whose answer its fact-check doubted
const advancing = new Map();

/**
 * What the AI put into the step a fill has just done, counted once a run: { filled, unsure }, `unsure` the questions
 * whose written answer says something about you that your material doesn't back up ("check this is true: …").
 */
function aiOnStep(tabId) {
  const run = aiRuns.get(tabId);
  if (!run || run.status !== 'done' || run.counted) return { filled: 0, unsure: [] };
  run.counted = true;
  const unsure = (run.items || [])
    .filter((it) => it.filled && (it.warnings || []).some((w) => /^check this is true/.test(w)))
    .map((it) => it.question);
  return { filled: run.filled || 0, unsure };
}

/**
 * After a fill: the step's next move, { lines, act? }, or null when it isn't a step of an application. `held`: the
 * fill left uploads on this step for the letter and CV still being written ('writing'), or that couldn't be ('yours');
 * `settle()`: waits for the AI's answers, before the step is looked at again and left.
 */
async function advanceStep(tabId, payload, opts, { held, settle, hosts = [] } = {}) {
  const so = opts.advance && advancing.has(tabId) ? advancing.get(tabId) : { steps: 0, ai: 0, unsure: [] };
  const steps = so.steps;
  const look = async () => {
    const states = await callFrames(tabId, 'stepState', [{ profile: payload.profile, applicationHosts: hosts }]).catch(
      () => [],
    );
    // Hard-block auto-advance on checkout flows under any circumstances.
    if (states.some((s) => s && s.formKind === 'checkout')) return null;
    // A step without questions (Workday's Review) only counts on the way through the steps before it.
    const step = (s) => s.application || (steps > 0 && !s.fields);
    return states.find((s) => s.application && s.next) || states.find((s) => step(s) && (s.final || s.progress));
  };
  // The questions whose answer the AI's own check doubted, on the steps left behind and, once its AI is in, this one:
  // said however the run ends, never a reason to stop.
  let unsure = so.unsure;
  const end = (line) => {
    advancing.delete(tabId);
    const said = withDoubts(line, unsure);
    return said ? { lines: [said] } : null;
  };
  let page = await look();
  if (!page) return end('');
  const p = page.progress;
  const where = p && p.total ? ` (step ${p.step} of ${p.total})` : '';
  // A form of one page offers its submit too: only a form of steps says so. The steps left behind without a look are
  // accounted for: what the AI answered on them is yours to read before you send it.
  const byAi = so.ai
    ? ` The AI answered ${plural(so.ai, 'question')} on the way (dashed orange outline on their steps): read them first.`
    : '';
  if (page.final)
    return end(
      steps || (p && p.total > 1)
        ? `That’s the last step${where}: check your application and submit it yourself.${byAi}`
        : '',
    );
  if (!page.next) return end('');
  // Quick apply's fill puts them in, and carries on from there.
  if (held)
    return end(
      held === 'writing'
        ? 'JobToFill carries on to the next step once your cover letter and CV are in.'
        : 'JobToFill stays on this step until you’ve said what goes into the CV and cover letter boxes.',
    );
  if (settle) {
    await settle();
    page = await look();
    if (!page || page.final || !page.next) return advanceStep(tabId, payload, opts);
  }
  const ai = aiOnStep(tabId);
  unsure = [...so.unsure, ...ai.unsure];
  const carry = 'then press Fill to carry on';
  if (page.errors.length) return end(`The page says “${page.errors[0]}”: fix that, ${carry}.`);
  if (page.blockers.some((b) => b.kind === 'captcha')) return end(`Complete the “I’m not a robot” check, ${carry}.`);
  const terms = page.blockers.filter((b) => b.kind === 'terms');
  if (terms.length) return end(`Tick ${joinList(terms.map((b) => `“${b.label}”`))} yourself, ${carry}.`);
  const empty = page.blockers.filter((b) => b.kind === 'missing');
  if (empty.length) {
    const names = empty.map((b) => `“${b.label}”`);
    return end(`Fill in ${util.sayList(names, 4)}, ${carry}.`);
  }
  if (!page.ready) return end('');
  if (steps >= ADVANCE_STEPS) return end(`JobToFill stopped after ${ADVANCE_STEPS} steps: carry on yourself.`);
  advancing.set(tabId, { steps: steps + 1, ai: so.ai + ai.filled, unsure });
  return {
    lines: [`Clicking “${page.next}” for the next step${where}…`],
    act: async () => {
      const [res] = await callFrames(
        tabId,
        'advance',
        [page.next, { profile: payload.profile, applicationHosts: hosts }],
        [page.frameId],
      );
      const stop = (line) => {
        advancing.delete(tabId);
        return payload.settings.toast !== false
          ? showToast(tabId, withDoubts(line, unsure), { duration: 15000 })
          : null;
      };
      if (!res || !res.clicked) return stop(`JobToFill couldn’t click “${page.next}”: carry on yourself.`);
      if (!(await nextStepShown(tabId, page, payload.profile, hosts)))
        return stop(`The page didn’t move on after “${page.next}”: check it for a message.`);
      // The next step is part of the same application, whatever its address says.
      await fillTab(tabId, { toast: true, advance: true, applicationHosts: hosts });
    },
  };
}

/** Wait for the step after `before` to show (a new page, or the same one drawn anew), but not for a refusal. */
async function nextStepShown(tabId, before, profile, hosts) {
  const until = Date.now() + ADVANCE_WAIT;
  let last = null;
  await sleep(800);
  while (Date.now() < until) {
    const tab = await api.tabs.get(tabId).catch(() => null);
    if (!tab) return false;
    if (tab.status !== 'loading') {
      // A frame that is gone, or couldn't say, is no step.
      const states = (
        await callFrames(tabId, 'stepState', [{ profile, applicationHosts: hosts }]).catch(() => [])
      ).filter((s) => s.signature);
      const now = states.find((s) => s.frameId === before.frameId) || states[0];
      // Another step, once it stays the same for a look: one still being drawn (Workday's next step, whose first
      // questions are there before the rest) isn't taken for it, nor filled half-drawn.
      if (now && now.signature !== before.signature && now.signature === last) return true;
      // Still the same step, now with an error ("Please fill in all required fields"): it was turned down.
      if (now && now.signature === before.signature && now.errors.length) return false;
      last = now ? now.signature : null;
    }
    await sleep(500);
  }
  return false;
}

function mergeReports(frames) {
  const summary = {
    filled: 0,
    detected: 0,
    skipped: 0,
    failed: 0,
    unknown: 0,
    consents: 0,
    missing: [],
    missingTypes: [],
    unmatched: [],
    check: [],
    notes: [],
    frames: frames.length,
    undoable: false,
    jobContext: false,
    formKind: pickFormKind(frames),
    anyForm: frames.some((f) => !!f.anyForm),
    emptyRequiredCount: 0,
    pendingEditsCount: 0,
    wantsLetter: false,
    ticked: 0,
    held: 0,
    // What the uploads a fill left alone hold already, by type (content/main.js standing).
    standing: {},
    passwordSource: null,
    // Upload fields by type: 'filled' when any frame put the document in, else how it went.
    docs: {},
  };
  const errors = [];
  for (const f of frames) {
    // A frame whose fill threw (see callFrames) says so, rather than passing for a page with nothing to fill.
    if (f.error && typeof f.filled !== 'number') errors.push(f.error);
    if (typeof f.filled !== 'number') continue;
    // prettier-ignore
    for (const key of ['filled', 'detected', 'skipped', 'failed', 'unknown', 'consents', 'restored', 'revealed', 'repaired', 'ticked', 'held', 'emptyRequiredCount', 'pendingEditsCount'])
      summary[key] = (summary[key] || 0) + (f[key] || 0);
    Object.assign(summary.standing, f.standing);
    for (const [type, status] of Object.entries(f.docs || {}))
      if (summary.docs[type] !== 'filled') summary.docs[type] = status;
    for (const key of ['missing', 'missingTypes', 'unmatched', 'check', 'notes']) summary[key].push(...(f[key] || []));
    summary.undoable = summary.undoable || !!f.undoable;
    summary.jobContext = summary.jobContext || (f.jobContext && f.filled > 0);
    summary.wantsLetter = summary.wantsLetter || !!f.wantsLetter;
    summary.passwordSource = summary.passwordSource || f.passwordSource || null;
  }
  for (const key of ['missing', 'missingTypes', 'unmatched', 'check', 'notes'])
    summary[key] = [...new Set(summary[key])];
  if (errors.length && !summary.detected)
    summary.error = `JobToFill ran into an error on this page and stopped: “${errors[0]}”.`;
  else if (errors.length) summary.notes.unshift(`Part of this page couldn’t be filled: “${errors[0]}”.`);
  return summary;
}

/**
 * What a page with no application on it is told to be, and what to press: a list of jobs, the job's own page, a form for
 * writing to the employer (`apply`: the page's own link to its application, jobpage.applyLink), or a job that is closed,
 * in the page's own words (`closed`, jobpage.closedHere).
 */
function nowhereText(kind, button, apply, closed) {
  if (kind === 'closed') return jobpage.closedText(closed);
  if (kind === 'list') return `This is a list of jobs. Open the job, press Apply, then press ${button} here.`;
  if (kind === 'contact')
    return `The form on this page is for writing to the employer, not for applying. ${apply ? `Press the page’s own “${apply.text}”` : 'Open the application itself'}, then press ${button} there.`;
  return `This page describes the job: its application form isn’t on it. Press Apply, then press ${button} here.`;
}

/** The same with the page's own way to its application: { says, apply: { text, url } }, `apply` null where it has none. */
async function nowhereSaid(tabId, kind, button) {
  if (kind === 'closed') return { says: nowhereText(kind, button, null, (await pageSays(tabId)).closed), apply: null };
  const apply = kind === 'list' ? null : await applyLinkOn(tabId);
  return { says: nowhereText(kind, button, apply), apply };
}

/** A tab's page's own "Apply now" link (jobpage.applyLink), or null. */
async function applyLinkOn(tabId) {
  try {
    await addJobReader(tabId, [0]);
    const func = () => globalThis.JTF.jobpage.applyLink(document, location.href);
    const [r] = await execute(tabId, [0], { func });
    return (r && r.result) || null;
  } catch (err) {
    return null;
  }
}

/**
 * What the tab is when no application is on it, asked before anything is written, asked or filled: 'closed' (a job its
 * own page says is closed), 'list' (jobs to choose from), 'job' (the job's own page) or '' (an application, in any of its
 * frames, or nobody can tell). `looks`: what each frame says of a form (content/account.js hasForm), when a fill has
 * asked them.
 */
async function nowhereIn(tabId, { profile, hosts = [], signal = null, looks = null } = {}) {
  const frames =
    looks || (await within(callFrames(tabId, 'hasForm', [{ profile, applicationHosts: hosts }]), 15e3, signal));
  if (!frames.length || frames.some((f) => (f.frameId && f.form && !f.contact) || f.error)) return '';
  // Before any other form of the page's own, a sign-up for its news say, and before what its address says: a closed job's
  // address is a job's still. (closedHere() knows an application's form, and says nothing over one.)
  if ((await pageSays(tabId)).closed) return 'closed';
  if (frames.some((f) => f.form && !f.contact)) return '';
  const contact = frames.some((f) => f.contact) ? 'contact' : '';
  const tab = await api.tabs.get(tabId).catch(() => null);
  const url = (tab && tab.url) || '';
  const { stage } = jobpage.ats(url);
  if (stage === 'application') return '';
  if (!contact && (stage === 'description' || jobpage.looksLikeJobPage(url))) return 'job';
  await addJobReader(tabId, [0]);
  const [r] = await execute(tabId, [0], {
    func: () => {
      const page = globalThis.JTF.jobpage;
      const [doc, at] = [document, location.href];
      const kind = page.listsJobs(doc, at) ? 'list' : page.ownPosting(doc, at) ? 'job' : '';
      const { flow } = globalThis.JTF;
      return { kind, apply: !!page.applyLink(doc, at), applies: !!flow && flow.appliesHere() };
    },
  });
  const { kind = '', apply = false, applies = false } = (r && r.result) || {};
  if (!contact) return kind;
  // Leathes Prior's three "Apply Here"s make its page a list too: its form is said to be no application all the same.
  if (kind === 'list' && !apply) return kind;
  // (A form in a frame of its own can't see that the page round it says to apply by it.)
  return applies ? '' : contact;
}

function consentText(n) {
  return `${n === 1 ? 'One acknowledgement box is' : `${n} acknowledgement boxes are`} left for you to tick.`;
}

/** The fields the page didn't keep or turned down after every way of writing them (outlined in red). */
function checkText(list) {
  return `Check ${list.length === 1 ? 'this field' : 'these fields'} (outlined in red): ${list.slice(0, 4).join(', ')}${list.length > 4 ? '…' : ''}`;
}

function tickedText(n) {
  return `Ticked ${n === 1 ? 'an acknowledgement box' : `${n} acknowledgement boxes`} (privacy notice, terms): untick any you don’t agree to.`;
}

/** “Add to your profile: Notice period”, what a fill found nothing for, less what the AI has answered since; '' for none. */
function toAdd(missing, run) {
  const done = new Set(
    ((run && run.items) || []).flatMap((it) => (it.filled && it.type ? fields.labelOf(it.type) : [])),
  );
  const list = missing.filter((label) => !done.has(label));
  return list.length ? `Add to your profile: ${list.slice(0, 5).join(', ')}${list.length > 5 ? '…' : ''}` : '';
}

function summaryText(s) {
  if (s.error) return s.error;
  if (s.says) return s.says;
  if (!s.detected && !s.unknown)
    return 'No form to fill on this page. If it opens after a click (“Apply”, “Start application”), open it, then press Fill again.';
  // Only questions your profile can't answer (iCIMS's "Job Specific Questions"): the AI's line says the rest.
  const lines = [
    s.filled || !s.pending
      ? `Filled ${s.filled} field${s.filled === 1 ? '' : 's'}.`
      : 'None of these questions is in your profile.',
  ];
  const add = toAdd(s.missing, s.ai);
  if (add) lines.push(add);
  if (s.check && s.check.length) lines.push(checkText(s.check));
  if (s.consents) lines.push(consentText(s.consents));
  if (s.ticked) lines.push(tickedText(s.ticked));
  lines.push(...s.notes.slice(0, 2));
  if (s.ai && s.ai.status === 'running') lines.push(`Answering ${plural(s.ai.asked, 'more question')} with AI…`);
  // Waited for before the next step: this toast takes the place of the AI's own, so it says what that would.
  else if (s.ai && s.ai.status === 'done' && s.ai.filled)
    lines.push(`AI answered ${plural(s.ai.filled, 'question')} (dashed orange outline). ${toRead(s.ai.filled)}`);
  else if (s.ai && s.ai.status === 'setup')
    lines.push(`${plural(s.ai.asked, 'question')} left: add an AI key in JobToFill settings to answer them.`);
  return lines.join('\n');
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const toRead = (n) => `Read ${n === 1 ? 'it' : 'them'} before you submit.`;

async function showToast(tabId, message, opts, frameIds) {
  try {
    await callFrames(tabId, 'toast', [message, opts || {}], frameIds || [0]);
  } catch (err) {
    /* the page can't be scripted */
  }
}

async function activeTabId() {
  const [tab] = await api.tabs.query({ active: true, lastFocusedWindow: true });
  return tab && tab.id;
}

/* --------------------------------------------------------------- secrets */

function isSecureUrl(url) {
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

// Card fields often live in a payment provider's iframe. Cards go to the top page, frames on the
// same site, or these processors only — never to an arbitrary third-party frame (ads, widgets).
// prettier-ignore
const PAYMENT_HOSTS = [
  'stripe.com', 'stripe.network', 'braintreegateway.com', 'braintree-api.com', 'adyen.com', 'adyenpayments.com',
  'paypal.com', 'checkout.com', 'squareup.com', 'squarecdn.com', 'recurly.com', 'chargify.com', 'shopifycs.com',
  'shopifyinc.com', 'pay.shopify.com', 'authorize.net', 'worldpay.com', 'mollie.com', 'klarna.com',
  'cybersource.com', 'globalpay.com', 'globalpayments.com', 'paddle.com', 'chargebee.com', 'razorpay.com',
  'paystack.com', 'vgs.io', 'verygoodvault.com', 'bluesnap.com', 'spreedly.com', 'airwallex.com', 'worldline.com',
  'mercadopago.com', 'elavon.com', 'fiserv.com', 'shift4.com', 'zuora.com', 'fastspring.com', 'lemonsqueezy.com',
  'nmi.com', 'payrix.com', 'finix.com', 'cardinalcommerce.com',
];

/** Good enough for "same site": the last two labels (three for co.uk-style domains). */
function siteOf(host) {
  const parts = host.toLowerCase().split('.');
  const n = parts.length > 2 && parts[parts.length - 2].length <= 3 && parts[parts.length - 1].length === 2 ? 3 : 2;
  return parts.slice(-n).join('.');
}

/** Is the frame asking the tab's top page, or a frame on the same site as it? */
function ownSiteFrame(sender) {
  if (sender.frameId === 0) return true;
  const frameHost = new URL(sender.url).hostname;
  const topHost = sender.tab && sender.tab.url ? new URL(sender.tab.url).hostname : '';
  return !!topHost && siteOf(frameHost) === siteOf(topHost);
}

function cardAllowedIn(sender) {
  return ownSiteFrame(sender) || PAYMENT_HOSTS.some((h) => util.hostMatches(new URL(sender.url).hostname, h));
}

/**
 * May the frame asking have your default password, or a new one made and saved for it? The top page, a frame on its
 * site, or a job portal's own frame (an iCIMS application framed on the employer's careers site): never a chat
 * widget's or an ad's frame. A login saved for the frame's own site goes to it wherever it is.
 */
function passwordAllowedIn(sender) {
  if (ownSiteFrame(sender)) return true;
  const family = otp.familyOf(otp.site(new URL(sender.url).hostname));
  return !!family && family !== 'google' && family !== 'microsoft';
}

function newCredential(host, username, password, portal, note) {
  const now = Date.now();
  const cred = {
    id: util.uid(),
    host,
    username,
    password,
    createdAt: now,
    updatedAt: now,
    note: note || 'Generated by JobToFill',
  };
  if (portal) cred.portal = portal;
  return cred;
}

// tabId -> where the last password filled in that tab came from ({ source, host, portal, username, id, isDefault, mark }),
// so an account created with your default password can be remembered, and a login that turns out wrong forgotten.
// Never the password itself. Kept in session storage beside the flow (secrets:<tabId>), so a worker restarted while a
// CAPTCHA is waited for still knows which password went in; get() is async.
const secretsKey = (tabId) => `secrets:${tabId}`;
const lastSecrets = {
  kept: new Map(),
  set(tabId, entry) {
    this.kept.set(tabId, entry);
    sessionArea()
      .set({ [secretsKey(tabId)]: entry })
      .catch(() => {});
  },
  async get(tabId) {
    return this.kept.has(tabId) ? this.kept.get(tabId) : sessionGet(secretsKey(tabId), undefined);
  },
  delete(tabId) {
    this.kept.delete(tabId);
    sessionArea()
      .remove(secretsKey(tabId))
      .catch(() => {});
  },
};

/** The password rules a sign-up page sent (its help text and attributes), as passwords.parseRules reads them. */
function rulesFrom(msg) {
  const r = msg && msg.rules;
  if (!r || typeof r !== 'object') return null;
  return passwords.parseRules({
    text: String(r.text || '').slice(0, 4000),
    minLength: +r.minLength || 0,
    maxLength: +r.maxLength || 0,
    pattern: String(r.pattern || '').slice(0, 500),
  });
}

/**
 * What a fill puts in a sign-in form the account flow acts on: { credential, notes }, the password it signs in with next
 * (lib/signin.js), never one the site has refused. A sign-up form where signing in comes first gets nothing
 * ({ signinFirst }): no password is made up for it. Null for any other fill, which secretsFor() sees to.
 */
async function flowSecrets(msg, sender, fill, portal) {
  const { page } = msg;
  // (`emailFirst`: a sign-in that asks for the email alone gets the one that goes with the password to come.)
  if (!fill.flow || !page || !(page.pure || page.emailFirst) || !sender.tab) return null;
  const tabId = sender.tab.id;
  const flow = await getFlow(tabId);
  const { hostname: host } = new URL(sender.url);
  if (globalThis.JTF.accounts.everyday(host)) return null;
  if (!page.jobPortal && !flow && !fill.flow.quick && !(await onJobTrail(tabId, sender.url))) return null;
  const here = { ...page, host, portal: portal || (flow && flow.portal) || '', url: sender.url };
  const allowed = passwordAllowedIn(sender);
  const look = await inboxKnows(here, await signinLook(here, allowed), flow, allowed);
  if (msg.password === 'signup')
    return signin.next(signinState(here, look, flow)).do === 'to-signin' ? { signinFirst: true } : null;
  // Sent back by a site that knew the email already: the password made up a moment ago for its sign-up can't be the one.
  const existed = flow && sentBack(flow, page) && flow.generated;
  const next = existed
    ? look.list.find((c) => c.id !== flow.generated && !signin.spent(look.rec, c.mark, Date.now()))
    : look.next;
  if (page.emailFirst) return next ? { credential: { source: next.source, username: next.username } } : null;
  if (!next) return { notes: [] }; // the flow says so
  const { source, username, password, mark, id, isDefault } = next;
  lastSecrets.set(tabId, { source, host, portal: here.portal, username, id, isDefault, mark });
  return { credential: { source, username, password, mark }, notes: [] };
}

/**
 * Passwords and cards for the frame being filled. A sign-up page gets the password saved for the site, else your
 * default password (strategy "default"), else a new one saved for the site; anything it hands a sign-up page fits
 * the rules the page states (length, kinds of character, banned characters, pattern). Your default password, when
 * the page wouldn't take it, is replaced by a fitting one saved for that site, and the fill says so. A login page
 * gets the saved password, else your default one (strategy "default"). A frame from another site gets only a login
 * saved for that site: never your default password, nor a new one (see passwordAllowedIn).
 */
async function secretsFor(msg, sender) {
  const fill = fillInProgress(sender);
  if (!fill) return { error: 'No fill in progress.' };
  const url = new URL(sender.url);
  if (!isSecureUrl(url))
    return { error: `Passwords and cards are only filled on secure (https) pages — skipped ${url.hostname}.` };

  const data = await passwords.read();
  const settings = await store.getSettings();
  const out = { notes: [] };
  const host = url.hostname;
  // Which employer on a shared portal host (SuccessFactors' "company:moodysprod"); passwords stay keyed to the host.
  const portal = typeof msg.portal === 'string' ? msg.portal.slice(0, 120) : '';

  const flowed = msg.password || msg.email ? await flowSecrets(msg, sender, fill, portal) : null;
  if (flowed) Object.assign(out, flowed);
  if (msg.password && !flowed) {
    const signup = msg.password === 'signup';
    const rules = signup ? rulesFrom(msg) : null;
    const personal = { email: fill.email, names: fill.names };
    const problems = (pw) => (rules ? passwords.checkPassword(pw, rules, personal) : []);
    // Your default password, used everywhere, and a new one saved for this host only go to the page's own site (or a
    // job portal's frame): a chat widget framed on the page gets neither.
    const allowed = passwordAllowedIn(sender);
    const fallback = allowed && settings.passwordStrategy === 'default' ? data.defaultPassword || '' : '';
    let cred = passwords.findCredential(data, host, portal);
    let source = cred ? 'saved' : null;
    // A login saved for this host that this sign-up page wouldn't take (made for another employer here): a new one.
    if (cred && signup && problems(cred.password).length && cred.portal !== portal) cred = source = null;
    if (!cred && signup && allowed) {
      if (fallback && !problems(fallback).length) {
        cred = { username: fill.email || '', password: fallback };
        source = 'default';
      } else {
        const made = newCredential(host, fill.email || '', passwords.generatePassword({ rules }), portal);
        made.pending = true; // until a site takes it: says nothing of an account
        // Saved before it goes into the page, added to what is stored now (another frame may have saved one too).
        await passwords.update((d) => d.credentials.push(made));
        cred = made;
        source = 'generated';
        if (fallback)
          out.notes.push(
            `Your default password doesn’t meet ${host}’s rules (${problems(fallback).join(', ')}), so JobToFill made one that does and saved it for this site.`,
          );
        else if (settings.passwordStrategy === 'default')
          out.notes.push(`No default password is set, so JobToFill made a password for ${host} and saved it.`);
        else out.notes.push(`Generated a new password for ${host} and saved it.`);
      }
    }
    if (!cred && fallback) {
      cred = { username: fill.email || '', password: fallback };
      source = 'default';
    }
    if (cred) {
      out.credential = { username: cred.username || fill.email || '', password: cred.password, source };
      out.credential.mark = await markOf({ host, portal }, out.credential.username, cred.password);
    } else if (!allowed)
      out.notes.push(`Password not filled into a frame from ${host}: only a login saved for that site goes there.`);
    else out.notes.push(`No saved password for ${host}.`);
    if (source && sender.tab)
      lastSecrets.set(sender.tab.id, {
        source,
        host,
        portal,
        username: (cred && cred.username) || fill.email || '',
        id: (cred && cred.id) || null,
        isDefault: !!cred && !!data.defaultPassword && cred.password === data.defaultPassword,
        mark: out.credential ? out.credential.mark : '',
      });
  }

  if (msg.card) {
    const wantId = typeof msg.cardId === 'string' && msg.cardId ? msg.cardId : null;
    const card =
      (wantId && (data.cards || []).find((c) => c.id === wantId)) || passwords.defaultCard(data, wantId || undefined);
    if (!cardAllowedIn(sender)) out.notes.push(`Card not filled into a frame from ${url.hostname}.`);
    else if (!card) out.notes.push('No card saved: add one under JobToFill › Passwords & cards.');
    else
      out.card = {
        name: card.name,
        number: card.number,
        expMonth: card.expMonth,
        expYear: card.expYear,
        cvc: card.cvc,
        billingPostalCode: card.billingPostalCode || '',
      };
  }

  return out;
}

let letterFonts = null;
/** The fonts letters are set in, read once per background (and again after a failed read). */
function fontsForLetters() {
  letterFonts =
    letterFonts ||
    pdfdoc
      .loadFonts(async (file) => {
        const res = await fetch(api.runtime.getURL('fonts/' + file));
        if (!res.ok) throw new Error(`Missing font ${file}`);
        return new Uint8Array(await res.arrayBuffer());
      })
      .catch((err) => {
        letterFonts = null;
        throw err;
      });
  return letterFonts;
}

/**
 * A letter's PDF as its text is now. The studio closed before its layout caught up with an edit (`pdfStale`): it is
 * laid out again here, as the studio would, and saved, so a form never gets a PDF older than the text pasted beside it.
 */
async function freshLetterPdf(letter, { save = true } = {}) {
  if (!letter.pdfStale || !letter.letter || !letter.header) return letter.pdf;
  const kit = await store.getKit(letter.profileId);
  const out = await pdfdoc.coverLetter(letters.pdfInput(letter), {
    fonts: await fontsForLetters(),
    paper: kit.paper || 'a4',
    fit: true,
  });
  const pdf = {
    name: (letter.pdf && letter.pdf.name) || 'cover_letter.pdf',
    type: 'application/pdf',
    size: out.bytes.length,
    dataUrl: util.dataUrl(out.bytes, 'application/pdf'),
  };
  if (!save) return pdf;
  const saved = await store.saveLetter(
    { id: letter.id, pdf, pdfStale: false },
    { existingOnly: true, expectedText: letter.text },
  );
  if (!saved) throw new Error('The letter changed while its PDF was being prepared. Try again.');
  return pdf;
}

/** A stored letter's PDF for Settings › Letters: the text as it is now (laid out again if the studio didn't). */
async function letterPdf(msg) {
  const recent = (await store.getLetters()).find((l) => l.id === msg.id);
  const letter = recent || (await store.getOldLetters()).find((l) => l.id === msg.id);
  if (!letter) return { error: 'That letter no longer exists.' };
  const pdf = await freshLetterPdf(letter, { save: !!recent });
  return pdf ? { name: pdf.name, dataUrl: pdf.dataUrl } : { error: 'This letter has no PDF yet.' };
}

const bytesOf = (doc) => Uint8Array.from(atob(doc.dataUrl.split(',')[1]), (c) => c.charCodeAt(0));

/**
 * A document for the fill that asks: { name, type, dataUrl }. `joined`: the CV's upload asks for the letter in the same
 * file (Agentis Capital's "…cover letter and resume in a single combined document"): both, the letter first, or the CV
 * alone where there is no letter or the two can't be joined (a Word file, a protected PDF).
 */
async function documentFor(msg, sender) {
  if (msg.joined) {
    const cv = await documentFor({ which: 'resume' }, sender);
    const letter = cv.dataUrl ? await documentFor({ which: 'coverLetter' }, sender) : {};
    const name = letter.dataUrl && jointName(letter, cv);
    const bytes = name && (await doctext.joinPdfs([letter, cv].map(bytesOf)).catch(() => null));
    if (!bytes) return cv;
    return { name, type: 'application/pdf', dataUrl: util.dataUrl(bytes, 'application/pdf'), joined: true };
  }
  const fill = fillInProgress(sender);
  if (!fill) return { error: 'No fill in progress.' };
  const { profile } = await store.getActive();
  if (
    profile.id !== fill.profileId ||
    (sender.tab.url && application.pageUrl(sender.tab.url) !== application.pageUrl(fill.sourceUrl))
  )
    return { error: 'The application or active profile changed. Fill again to attach the right document.' };
  if (fill.letter) {
    // The letter written for this application, and its tailored CV for the CV upload only (never a transcript's).
    const letter = (await store.getLetters()).find((l) => l.id === fill.letter);
    if (!letter || letter.profileId !== fill.profileId) return { error: 'The selected letter is no longer available.' };
    let doc;
    // (A CV tailored on its own came with no letter: yours, if you have one stored.)
    if (msg.which === 'coverLetter' && letter.text) {
      try {
        doc = await freshLetterPdf(letter);
      } catch {
        return { error: 'The letter changed or its PDF could not be prepared. Check the draft and fill again.' };
      }
    } else if (msg.which === 'resume' && letter.useCv) doc = letter.cv;
    if (doc) return { name: doc.name, type: doc.type, dataUrl: doc.dataUrl };
  }
  const doc = await store.getDoc(fill.profileId, msg.which);
  return doc ? { name: doc.name, type: doc.type, dataUrl: doc.dataUrl } : { error: 'No document' };
}

/* --------------------------------------------------------------- backups */

// Extension storage is deleted when an extension is removed, and Firefox removes temporary add-ons
// every time it restarts. So a copy of everything is kept in Downloads/JobToFill, rewritten shortly
// after each change, and offered back when JobToFill starts out empty.
const BACKUP_FILE = 'JobToFill/jobtofill-backup.json';

api.storage.onChanged.addListener((changes, areaName) => {
  // Re-created on every change, so the file is written once things have been quiet for half a minute.
  if (areaName === 'local' && Object.keys(changes).some(store.backsUp))
    api.alarms.create('jtf-backup', { delayInMinutes: 0.5 });
  if (areaName === 'local' && ('profiles' in changes || 'settings' in changes)) createMenus().catch(() => {});
});

/** Firefox's background page can make blob URLs; Chromium's service worker can't, so it gets a data URL. */
function fileUrl(text, type) {
  if (typeof URL.createObjectURL === 'function') return URL.createObjectURL(new Blob([text], { type }));
  return util.dataUrl(new TextEncoder().encode(text), type);
}

const jsonUrl = (json) => fileUrl(json, 'application/json');

async function finishedDownload(id) {
  for (let i = 0; i < 150; i++) {
    const [item] = await api.downloads.search({ id });
    if (!item || item.state !== 'in_progress') return item || null;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return null;
}

/** Earlier writes of the backup file, newest first (the browser's download list outlives the extension). */
async function backupDownloads() {
  return (await api.downloads.search({ orderBy: ['-startTime'] })).filter(store.isBackupDownload);
}

/**
 * Write the backup file. Skipped while automatic backups are off or a restore is pending, unless
 * `force` (the "Back up now" button), and always when there is nothing to back up yet.
 */
async function writeBackup(options) {
  const force = !!(options && options.force);
  const [settings, info] = await Promise.all([store.getSettings(), store.getBackupInfo()]);
  if (!force && settings.autoBackup === false) return { skipped: 'off' };
  if (!force && info.paused) return { skipped: 'restore pending' };
  if (!(await store.hasData())) return { skipped: 'nothing to back up yet' };

  const url = jsonUrl(JSON.stringify(await store.exportData()));
  try {
    const id = await api.downloads.download({ url, filename: BACKUP_FILE, conflictAction: 'overwrite', saveAs: false });
    const item = await finishedDownload(id);
    if (!item || item.state !== 'complete') throw new Error((item && item.error) || 'The backup file was not written.');
    // Keep the download list to one entry for the backup file.
    for (const old of await backupDownloads()) if (old.id !== id) await api.downloads.erase({ id: old.id });
    await store.setBackupInfo({ at: Date.now(), path: item.filename, error: null, paused: false });
    return { ok: true, path: item.filename };
  } catch (err) {
    const error = String((err && err.message) || err);
    await store.setBackupInfo({ error, errorAt: Date.now() });
    return { error };
  } finally {
    if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}

/**
 * On a fresh install, look for a backup an earlier install wrote. If there is one, hold automatic
 * backups (so the empty new profile can't replace it) until the person restores it or starts fresh.
 */
async function lookForPreviousBackup() {
  if (await store.hasData()) return null;
  const [found] = (await backupDownloads()).filter((item) => item.exists !== false);
  if (!found) return null;
  const previous = { path: found.filename, at: Date.parse(found.endTime || found.startTime) || null };
  await store.setBackupInfo({ previous, paused: true, dismissed: false });
  return previous;
}

/* -------------------------------------------------------------- snapshot */

// "Save a snapshot for a bug report": the form in a tab as one HTML file a developer can open and turn into a test
// fixture, without the person in it. Each frame copies itself (content/snapshot.js: typed values left out, personal
// details replaced, scripts gone); the file is only ever saved to the person's own disk.

const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
// What the file says about itself, at its top. An HTML comment: no "--" in it.
const snapshotNote = (version, when) =>
  `Redacted snapshot made by JobToFill ${version} on ${localDate(when)} ${localTime(when)}: form values and your personal details are removed. Send it with your bug report.

  Taken out: whatever is typed into fields, your name, email, phone, address, postcode, date of birth, ID numbers,
  links, file names, employers and longer answers (they read [first name], [email]…), the answers a review page or
  an error message shows back ([value], [private answer]), scripts, images and hidden tokens.
  Kept: city, country, school and degree names (forms list them as options), and which options are ticked or
  picked, except in diversity, health, legal and ID questions.
  The page's other frames follow it in <template data-frame-url> blocks; what JobToFill saw and did is in the
  jtf-trace JSON at the end, with the page map (the page as an outline of its text, fields and buttons) in pageMap.
  The Content-Security-Policy at the top keeps anything in the page from running.`;

const escapeReg = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Scrub 3- or 4-digit card security codes next to CVC/CVV/security-code labels without corrupting CSS/ports. */
function scrubCvcs(text, cvcs) {
  if (typeof text !== 'string' || !cvcs || !cvcs.length) return text;
  let out = text;
  for (const cvc of cvcs) {
    const re = new RegExp(
      `((?:cvc|cvv|csc|cid|security\\s*code|card\\s*code)[^\\d\\n]{0,16})${escapeReg(cvc)}(?!\\d)`,
      'gi',
    );
    out = out.replace(re, '$1[cvc]');
  }
  return out;
}

/**
 * Saved logins, cards and extended profile details for the redactor (never sent to a page). Card PANs (raw, digits,
 * spaced/dashed), CVCs and billing/extended profile values are passed through so snapshots and page maps stay PII-free.
 */
async function snapshotSecrets(hosts, profile) {
  const data = await passwords.read().catch(() => null);
  const usernames = [];
  const secrets = [];
  const cards = [];
  const cvcs = [];
  if (data) {
    const creds = (data.credentials || []).filter((c) => hosts.some((h) => h && util.hostMatches(h, c.host)));
    for (const c of creds) {
      if (c.username) usernames.push(c.username);
      if (c.password) secrets.push(c.password);
    }
    if (data.defaultPassword) secrets.push(data.defaultPassword);
    for (const card of data.cards || []) {
      cards.push(card);
      const raw = String(card.number || '').trim();
      const digits = raw.replace(/\D/g, '');
      if (raw.length >= 12) secrets.push(raw);
      if (digits.length >= 12) {
        secrets.push(digits);
        if (digits.length === 15) {
          const g = [digits.slice(0, 4), digits.slice(4, 10), digits.slice(10)];
          secrets.push(g.join(' '), g.join('-'));
        } else {
          const g = digits.match(/.{1,4}/g) || [];
          if (g.length > 1) secrets.push(g.join(' '), g.join('-'));
        }
      }
      if (card.cvc) {
        const cvc = String(card.cvc).trim();
        if (cvc.length >= 4) secrets.push(cvc);
        if (cvc.length >= 3) cvcs.push(cvc);
      }
      if (card.billingPostalCode && String(card.billingPostalCode).trim().length >= 3)
        usernames.push(String(card.billingPostalCode).trim());
    }
  }
  const p = (profile && profile.personal) || {};
  const b = (profile && profile.billing) || {};
  for (const v of [p.username, p.displayName, p.organization, b.line1, b.line2, b.postalCode]) {
    if (v && String(v).trim().length >= 3) usernames.push(String(v).trim());
  }
  return {
    usernames: [...new Set(usernames)],
    secrets: [...new Set(secrets)],
    cards,
    cvcs: [...new Set(cvcs)],
  };
}

// Chromium hands results over with their keys sorted: the ones a reader looks for first go first again.
// prettier-ignore
const FIELD_KEYS = [
  'kind', 'question', 'section', 'type', 'index', 'part', 'hasValue', 'required', 'invalid', 'validity',
  'validationMessage', 'options', 'optionCount', 'inputType', 'autocomplete', 'path',
];
const TRACE_KEYS = ['at', 'question', 'kind', 'type', 'status', 'reason', 'ms', 'path'];
const ordered = (obj, keys) =>
  Object.assign(Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k]])), obj);

/**
 * The frames' copies as one self-contained file: the page, its other frames in templates, and the trace (with the
 * redacted page map's text, `pageMap`, when there is one).
 */
function snapshotFile(frames, redact, { version, when, pageMap }) {
  const top = frames.find((f) => f.frameId === 0);
  const others = frames.filter((f) => f !== top && typeof f.html === 'string');
  const trace = {
    url: top.url,
    title: top.title,
    when: when.toISOString(),
    version,
    ...(typeof pageMap === 'string' ? { pageMap } : {}),
    frames: frames.map((f) => {
      const out = {
        url: f.url || '',
        fields: (f.fields || []).map((x) => ordered(x, FIELD_KEYS)),
        fillTrace: (f.fillTrace || []).map((x) => ordered(x, TRACE_KEYS)),
      };
      if (f.skipped || f.error || f.scanError) out.problem = f.skipped || f.error || f.scanError;
      return out;
    }),
  };
  // As script data, "</script>" or "<!--" in the JSON would end or confuse the block: no "<" in it at all.
  const json = JSON.stringify(trace, null, 1).replace(/</g, '\\u003c');
  const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const tail =
    others.map((f) => `\n<template data-frame-url="${attr(f.url || '')}">${f.html}</template>`).join('') +
    `\n<script type="application/json" id="jtf-trace">\n${json}\n</script>\n`;
  let page = top.html;
  const end = page.lastIndexOf('</body>') >= 0 ? page.lastIndexOf('</body>') : page.lastIndexOf('</html>');
  page = end >= 0 ? page.slice(0, end) + tail + page.slice(end) : page + tail;
  // A last pass over the whole file for what can be matched in markup too (email, phone, links, saved logins).
  return redact.strict(`<!doctype html>\n<!--\n  ${snapshotNote(version, when)}\n-->\n${page}\n`);
}

/**
 * Snapshot the form in a tab. Saves jobtofill-snapshot-<host>-<yyyymmdd-hhmm>.html with a Save As dialog, or
 * returns { html } when `returnHtml` (tests); `saveAs: false` saves straight to Downloads.
 */
async function snapshotTab(tabId, opts = {}) {
  const { payload } = await fillPayload(tabId);
  const { profile, docs } = payload;
  const files = Object.entries(docs || {})
    .filter(([, d]) => d && d.name)
    .map(([which, d]) => ({ which, name: d.name }));
  let frames;
  try {
    frames = await callFrames(tabId, 'snapshot', [{ profile, files }], undefined, { allFrames: true });
  } catch (err) {
    return { error: await explainError(err, tabId) };
  }
  frames.sort((a, b) => a.frameId - b.frameId);
  const top = frames.find((f) => f.frameId === 0);
  if (!top || typeof top.html !== 'string')
    return { error: `Couldn’t copy this page${top && top.error ? `: ${top.error}` : ''}. Reload it and try again.` };
  const tab = await api.tabs.get(tabId).catch(() => null);
  const host = (() => {
    try {
      return new URL(tab.url).hostname;
    } catch (err) {
      return '';
    }
  })();
  const extraSecrets = await snapshotSecrets([host, ...frames.map((f) => f.host)], profile);
  const redact = redaction.redactor(profile, { files, ...extraSecrets });
  // A frame that couldn't redact itself still names where it is and what it's called: those go through here.
  for (const f of frames)
    Object.assign(f, {
      url: scrubCvcs(redact.text(f.url || ''), extraSecrets.cvcs),
      title: scrubCvcs(redact.text(f.title || ''), extraSecrets.cvcs),
    });
  // How the extension saw the page, as the AI would be shown it: redacted in each frame, then again here with the
  // saved logins and cards. A page map that fails leaves the snapshot as it was.
  const mapped = await pageMapTab(tabId, { values: 'redacted', payload }).catch((err) => ({ error: String(err) }));
  const pageMap = mapped.error ? null : scrubCvcs(redact.text(mapped.text), extraSecrets.cvcs);
  const when = new Date();
  const html = scrubCvcs(
    snapshotFile(frames, redact, { version: api.runtime.getManifest().version, when, pageMap }),
    extraSecrets.cvcs,
  );
  if (opts.returnHtml) return { html };

  const stamp = `${localDate(when).replace(/-/g, '')}-${localTime(when).replace(':', '')}`;
  const filename = `jobtofill-snapshot-${host.replace(/[^a-z0-9.-]+/gi, '-') || 'page'}-${stamp}.html`;
  // The byte order mark keeps the file UTF-8 when it is opened from disk, whatever the browser would guess.
  const url = fileUrl('﻿' + html, 'text/html;charset=utf-8');
  try {
    const id = await api.downloads.download({
      url,
      filename,
      saveAs: opts.saveAs !== false,
      conflictAction: 'uniquify',
    });
    return { ok: true, id, filename };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  } finally {
    // Firefox's download() returns once the Save As dialog is answered, and reads the blob then: let it go later.
    if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 5 * 60e3);
  }
}

/* -------------------------------------------------------------- page maps */

// The page map (lib/pagemap.js, content/pagemap.js): a tab's frames as one outline of its text, every field the fill
// scans with its ref, question, state and classification, the buttons and the frames; for the AI, bug-report
// snapshots, the page map viewer (map/, from the popup) and developers (scripts/pagemap.mjs). Its walker goes into a
// page only when a map is asked for, never with a fill, and only reads it (the viewer's reveal scrolls, on a click).
const PAGEMAP_FILES = ['lib/pagemap.js', 'content/census.js', 'content/pagemap.js'];
const PAGEMAP_VALUES = new Set(['state', 'redacted', 'full']);

/** Put the page map's walker into each frame (after the content scripts it builds on), once. */
async function ensurePageMap(tabId, frameIds) {
  await ensureInjected(tabId, frameIds, { allFrames: true });
  const probe = await execute(tabId, frameIds, { func: () => !!(globalThis.__jtf && globalThis.__jtf.pageMap) });
  const missing = probe.filter((r) => !r.result).map((r) => r.frameId);
  if (missing.length) await execute(tabId, missing, { files: PAGEMAP_FILES });
}

/**
 * The page map of a tab: { map, text }, or { error }. opts: values ('state': what is picked, never what is typed;
 * 'redacted': also every text through the snapshot's redactor, and the text again here with the site's saved logins,
 * which never go to a page; 'full': typed values too, for developers), maxChars (the text's budget), payload (a fill
 * payload already read).
 */
async function pageMapTab(tabId, opts = {}) {
  const { profile, settings, docs, jobLocation, employer, appliedHere, heardFrom } =
    opts.payload || (await fillPayload(tabId)).payload;
  const values = PAGEMAP_VALUES.has(opts.values) ? opts.values : 'state';
  const files = Object.entries(docs || {})
    .filter(([, d]) => d && d.name)
    .map(([which, d]) => ({ which, name: d.name }));
  // Which documents there are, never their names (those only go to the redactor, which takes them out).
  const has = Object.fromEntries(Object.entries(docs || {}).map(([which, d]) => [which, !!d]));
  const args = {
    profile,
    settings: { consents: !!(settings && settings.consents) },
    docs: has,
    jobLocation,
    about: { employer, appliedHere, heardFrom },
    values,
    files: values === 'redacted' ? files : [],
  };
  let frames;
  try {
    await ensurePageMap(tabId);
    frames = await execute(tabId, null, {
      func: (o) => (globalThis.__jtf && globalThis.__jtf.pageMap ? globalThis.__jtf.pageMap(o) : null),
      args: [args],
    });
  } catch (err) {
    return { error: await explainError(err, tabId) };
  }
  const map = pagemap.merge(frames.map((r) => ({ frameId: r.frameId, ...(r.result || { problem: 'not mapped' }) })));
  const text = pagemap.render(map, { maxChars: opts.maxChars });
  if (values !== 'redacted') return { map, text };
  // "Account adal_1815" on a review page: the logins saved for the page's sites go too, as in a snapshot.
  const tab = await api.tabs.get(tabId).catch(() => null);
  const hosts = [tab && tab.url, ...map.frames.map((f) => f.url)].map((u) => {
    try {
      return new URL(u).hostname;
    } catch (err) {
      return '';
    }
  });
  const extraSecrets = await snapshotSecrets(hosts, profile);
  const redact = redaction.redactor(profile, { files, ...extraSecrets });
  return {
    map: redactedMap(map, redact, extraSecrets.cvcs),
    text: scrubCvcs(redact.text(text), extraSecrets.cvcs),
  };
}

/** Every text in a page map through the redactor (`scripts/pagemap.mjs --json` saves it), its refs and formKind left as they are. */
function redactedMap(map, redact, cvcs) {
  const walk = (v, key) => {
    if (typeof v === 'string')
      return key === 'ref' || key === 'local' || key === 'formKind' ? v : scrubCvcs(redact.text(v), cvcs);
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
  };
  return walk(map);
}

/**
 * Show a field, button or frame of a tab's last page map (the viewer's click on its line): the tab brought to the
 * front, the element scrolled to the middle and outlined for a moment. `ref` is the frame's own (a field's `local`).
 * { ok }, or { ok: false, reason }: 'closed' (the tab), 'gone' (the page changed since the map) or 'hidden'.
 */
async function pageMapReveal(tabId, frameId, ref) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab) return { ok: false, reason: 'closed' };
  const show = (dry) =>
    execute(tabId, [frameId || 0], {
      func: (r, d) =>
        globalThis.__jtf && globalThis.__jtf.pageMapReveal ? globalThis.__jtf.pageMapReveal(r, { dry: d }) : null,
      args: [String(ref), dry],
    }).then(
      ([r] = []) => (r && r.result) || { ok: false, reason: 'gone' },
      () => ({ ok: false, reason: 'gone' }),
    );
  // Looked for first, so a field that has gone leaves the viewer in front to say so.
  const found = await show(true);
  if (!found.ok) return found;
  await api.tabs.update(tabId, { active: true }).catch(() => {});
  if (api.windows && tab.windowId != null) await api.windows.update(tab.windowId, { focused: true }).catch(() => {});
  return show(false);
}

/**
 * Draw the page map's refs on the page, each at the top left of its field, button or frame (for a screenshot), from a
 * map made now: { on, marks, map, text }. Off takes them all away again.
 */
async function pageMapMarks(tabId, on, opts = {}) {
  const draw = (o, names) =>
    globalThis.__jtf && globalThis.__jtf.pageMapMarks ? globalThis.__jtf.pageMapMarks(o, names) : null;
  if (!on) {
    try {
      await execute(tabId, null, { func: draw, args: [false, null] });
    } catch (err) {
      return { error: await explainError(err, tabId) };
    }
    return { on: false };
  }
  const res = await pageMapTab(tabId, opts);
  if (res.error) return res;
  let marks = 0;
  // Each frame draws the page's refs for its own fields and buttons.
  for (const frame of res.map.frames) {
    if (frame.problem) continue;
    const [r] = await execute(tabId, [frame.frameId], {
      func: draw,
      args: [true, pagemap.labels(res.map, frame.index)],
    }).catch(() => []);
    marks += (r && r.result && r.result.marks) || 0;
  }
  return { on: true, marks, ...res };
}

/* ---------------------------------------------------------- cover letters */

// Only needed for cover letters, so it isn't injected with every fill.
const JOB_FILE = 'lib/jobpage.js';

/**
 * Call the in-page jobContext() in each frame, adding the job page reader where it's missing. What the pages show of the
 * person stays out of it: an AI may read the rest (answers.fromPage).
 */
async function readJobPages(tabId, frameIds) {
  await ensureInjected(tabId, frameIds, { allFrames: true });
  await addJobReader(tabId, frameIds);
  const pages = await callFrames(tabId, 'jobContext', [], frameIds, { allFrames: true });
  return pages.map(globalThis.JTF.answers.fromPage((await store.getActive()).profile).page);
}

/** Put the job page reader in the frames that haven't got it. */
async function addJobReader(tabId, frameIds) {
  const probe = await execute(tabId, frameIds, { func: () => !!(globalThis.JTF && globalThis.JTF.jobpage) });
  const missing = probe.filter((r) => !r.result).map((r) => r.frameId);
  if (missing.length) await execute(tabId, missing, { files: [JOB_FILE] });
}

const PAGE_SAYS = 4000; // a page that hasn't answered by then says nothing
const DRAWN_WAIT = 6000; // longer than a page waits for its own form (content/main.js drawn())
const SAYS_FILES = { util: 'lib/util.js', applied: 'lib/applied.js', jobpage: JOB_FILE };

/**
 * What a tab's page itself says of its job: { before, closed, past, text }. `before` { quote, at }: you applied for this
 * job already (applied.before); `closed` { quote, how }: it is closed (jobpage.closedHere); `past`: its closing day has
 * gone by ('2026-11-29', jobpage.pastClose), only a doubt; `text`: the posting's words, else what the page shows (never
 * what is in its form), at most 20,000 characters, for rules over the advert. The text stays in the browser: it is not
 * put through answers.fromPage(), so never send it to a model. A page that can't be read, or takes too long, says nothing.
 */
function pageSays(tabId) {
  const nothing = { before: null, closed: null, past: '', text: '' };
  const read = async () => {
    const [top] = await readSays(tabId, [0]);
    if (!top) return nothing;
    // The job may be in a board's frame: iCIMS's own, Greenhouse's on an employer's page.
    const boards = top.boards ? (await boardFrames(tabId).catch(() => [])).map((b) => b.frameId) : [];
    const inside = await readSays(tabId, boards).catch(() => []);
    const all = [top, ...inside];
    const say = (key) => (all.find((f) => f[key]) || top)[key];
    const words = all.find((f) => f.posting) || all.find((f) => f.text) || top;
    const closed = all.some((f) => f.form) ? null : say('closed');
    return { before: say('before'), closed, past: say('past'), text: words.text };
  };
  return within(read(), PAGE_SAYS, null, nothing);
}

/** The frames of a tab that show a job board's page: [{ frameId, url }]. */
async function boardFrames(tabId) {
  const at = await execute(tabId, null, { func: () => location.href, injectImmediately: true });
  const board = (r) => r.frameId && r.result && jobpage.ats(r.result).name;
  return at
    .filter(board)
    .map((r) => ({ frameId: r.frameId, url: r.result }))
    .slice(0, 3);
}

/**
 * The job board's form an employer's own page holds, by its address: "acme.com/careers/apply" names no job, and the
 * Greenhouse frame in it does (…/embed/job_app?for=acme&token=4412345). null for none, or for several jobs' frames.
 */
async function boardJob(tabId, url) {
  if (jobpage.ats(url).jobId) return null;
  const its = (await boardFrames(tabId).catch(() => [])).filter((b) => jobpage.ats(b.url).jobId);
  return its.length === 1 ? its[0] : null;
}

/** What the pages in some of a tab's frames say (pageSays): one call, and where its files aren't there yet, they go in. */
async function readSays(tabId, frameIds) {
  if (!frameIds.length) return [];
  const call = (what) => execute(tabId, frameIds, { ...what, injectImmediately: true });
  const read = () =>
    call({
      func: async () => {
        const { util = {}, applied = {}, jobpage: page = {} } = globalThis.JTF || {};
        const has = { util: util.sentencesWith, applied: applied.before, jobpage: page.closedHere };
        const missing = Object.keys(has).filter((key) => !has[key]);
        if (missing.length) return { missing };
        // (A page still coming in, or a shell its script has yet to draw, gets a moment.)
        const bare = () =>
          document.readyState === 'loading' || !document.body || !/\S{3}/.test(document.body.innerText);
        for (let i = 0; i < 12 && bare(); i++) await new Promise((done) => setTimeout(done, 100));
        return page.says(document, location.href, applied);
      },
    });
  const answers = (all) => all.map((r) => r.result).filter(Boolean);
  const said = answers(await read());
  const files = Object.keys(SAYS_FILES).filter((key) => said.some((s) => (s.missing || []).includes(key)));
  if (!files.length) return said;
  await call({ files: files.map((key) => SAYS_FILES[key]) });
  return answers(await read()).filter((s) => !s.missing);
}

// A tab's navigation trail, job lookup and cache share one boundary. Register listeners synchronously
// on worker startup, including when a browser event woke the worker.
const { readTrail, readOpeners, jobContext, knownTabJob, jobFor, findJob } = globalThis.JTF.tabJobs.create({
  api,
  store,
  readJobPages,
  findPosting,
  moreAbout,
  scrape: scrapeInTab,
  judge: sameJob,
  firmSite,
  cantRun: CANT_RUN,
});
// The employer a tab's form is to, and what was sent there before (lib/employer.js).
const employers = globalThis.JTF.employer.create({
  store,
  readTrail,
  jobOf: knownTabJob,
  readPage: async (tabId) => {
    const [page] = await readJobPages(tabId, [0]);
    return page && !page.error ? page : null;
  },
});
// Which tab holds which application of the log, until its page says it was sent (lib/applied.js).
const appliedTabs = globalThis.JTF.appliedTabs.create({
  api,
  store,
  execute,
  area: () => sessionArea(),
  siteOf,
  readOpeners,
});

// What is asked before an application is begun (lib/before.js): every way of starting one goes through before.ask().
const before = globalThis.JTF.before.create({
  api,
  store,
  area: () => sessionArea(),
  mine: (tabId) => appliedTabs.held(tabId),
  here: async (tabId, tab, profileId) =>
    jobHere(tabId, { url: tab.url, host: hostOf(tab.url), title: tab.title || '' }, profileId, true),
  readTrail,
  drawn: (tabId) => within(callFrames(tabId, 'drawn', [], [0]), DRAWN_WAIT, null, null),
  pageSays: (tabId) => pageSays(tabId),
  docsFor: (tabId) => docsFor(tabId),
  showToast: (...args) => showToast(...args),
  openEntry: (id) => openApplications(id),
  change: (action, id) => editApplications({ action, id }),
  again: {
    fill: (tabId, press) => fillTab(tabId, press),
    auto: (tabId) => autopilot(tabId),
    quick: (tabId, press) => quickStart(tabId, press),
    night: async (tabId) => {
      const r = await night.addTab(tabId);
      if (r.error) await showToast(tabId, r.error, { duration: 12000 });
      return r;
    },
    answer: (tabId, press) => answerPage(tabId, press),
  },
});

// The form as it stands, for the panel and what is built on it (lib/sheets.js, read by content/sheet.js).
const sheets = globalThis.JTF.sheets.create({
  api,
  store,
  callFrames,
  execute,
  readTrail,
  appliedTabs,
  area: () => sessionArea(),
  worked: async (tabId) => !!((await runStatus(tabId)) || aiRuns.get(tabId) || (await keptAiRun(tabId))),
  hosts: (url) => initialApplicationHosts(url),
  jobOf: knownTabJob,
  why: (code) => LEFT_WHY[code],
  cantRead: (tabId) => explainError('Missing host permission', tabId),
  held: uploadsLeft,
});

// The last look before you send (lib/lastlook.js).
const lastLook = globalThis.JTF.lastlook.create({
  store,
  sheets,
  trailOf: readTrail,
  aiRun: (tabId) => HANDLERS['jtf:ai-status']({ tabId }),
  aboutHere: employers.about,
});

// One written answer said differently (lib/rework.js).
const reworks = globalThis.JTF.rework.create({
  api,
  store,
  sheets,
  callFrames,
  readTrail,
  jobFor,
  knownTabJob,
  cvTextFor: (...args) => cvTextFor(...args),
  aiConsent,
  humanApplication,
  pickFormKind,
  aiAllowedForKind,
  hostOf: (url) => hostOf(url),
  aboutHere: employers.toTell,
});

// A copy of what you sent (lib/record.js).
const records = globalThis.JTF.record.create({
  store,
  knownTabJob,
  readTrail,
  readOpeners,
  aiRun: (tabId) => HANDLERS['jtf:ai-status']({ tabId }),
  showToast,
  area: () => sessionArea(),
});
sheets.onLeft(records.left);

// Tonight's list, worked a tab at a time (lib/night-run.js).
const night = globalThis.JTF.nightRun.create({
  api,
  store,
  sheets,
  lastLook,
  quickStart: (...args) => quickStart(...args),
  autopilot: (...args) => autopilot(...args),
  runStatus,
  showToast,
  before,
  aiAvailable,
  humanApplication,
  readOpeners,
  jobOf: knownTabJob,
  area: () => sessionArea(),
  why: (code) => LEFT_WHY[code],
  // The letter and CV written, or being written, for the application in a tab.
  documentsIn: async (tabId) => applicationHere(tabId, await api.tabs.get(tabId), (await store.getActive()).profile.id),
  attach: (tabId, letterId, url) => selectLetter(tabId, letterId, url, true),
  nowhere: async (tabId) => {
    const { url } = await api.tabs.get(tabId);
    const { profile } = await store.getActive();
    return nowhereIn(tabId, { profile, hosts: initialApplicationHosts(url) }).catch(() => '');
  },
  flowOf: (tabId) => getFlow(tabId),
  sameSite: (a, b) => sameSite(hostOf(a), hostOf(b)),
  signInPage: async (tabId) => {
    const { profile } = await store.getActive();
    const [state] = await within(callFrames(tabId, 'accountState', [{ profile }], [0]), 15e3);
    return !!state && /^(login|signup|verify|chooser)$/.test(state.kind || '');
  },
});

function waitForTab(tabId, timeout) {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      api.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    const listener = (id, info) => id === tabId && info.status === 'complete' && done();
    const timer = setTimeout(done, timeout);
    api.tabs.onUpdated.addListener(listener);
    api.tabs.get(tabId).then((t) => t.status === 'complete' && done(), done);
  });
}

/**
 * Some job pages are built entirely by scripts (Workday, SuccessFactors, Oracle, Phenom), so fetching
 * them returns an empty shell. Open such a page in a background tab, read it, and close it again.
 */
async function scrapeInTab(url) {
  if (!/^https?:\/\//.test(url || '')) return { error: 'Not a web page.' };
  const tab = await api.tabs.create({ url, active: false });
  try {
    await waitForTab(tab.id, 20000);
    let context = null;
    for (let i = 0; i < 6; i++) {
      // Script-built pages keep rendering after "complete"; wait until the description shows up.
      await new Promise((r) => setTimeout(r, i ? 1500 : 1200));
      context = (await readJobPages(tab.id, [0]))[0];
      if (context && context.posting && context.posting.description && context.posting.description.length > 600) break;
    }
    return context || { error: 'The page could not be read.' };
  } finally {
    api.tabs.remove(tab.id).catch(() => {});
  }
}

// Studio can confirm a different URL for one manual attachment. `same`: applicationHere made sure the page is its own.
function selectLetter(tabId, letterId, confirmedUrl, same) {
  return store.attachLetter(
    letterId,
    tabId,
    async () => {
      const trail = await readTrail(tabId);
      const tab = await api.tabs.get(tabId).catch(() => null);
      return { url: tab?.url, trail, same };
    },
    confirmedUrl,
  );
}

/** "Use for this application": remember the letter for this tab and put it into the form now. */
async function attachLetter(tabId, letterId, confirmedUrl) {
  const { letter, error } = await selectLetter(tabId, letterId, confirmedUrl);
  if (error) return { error };
  const only = [...(letter.text ? desks.LETTER : []), ...(letter.useCv && letter.cv ? ['file.resume'] : [])];
  // A letter put in by hand settles what Quick apply couldn't write for this application, and stands in for what it did.
  const { desk } = await applicationHere(tabId, await api.tabs.get(tabId).catch(() => null), letter.profileId);
  if (desk && !desks.working(desk) && desk.letterId !== letterId) await store.removeQuickStatus(desk.tabId);
  const summary = await fillTab(tabId, { only, expectedLetter: letterId });
  if (summary.error) return { saved: true, error: summary.error };
  return { saved: true, filled: summary.filled, detected: summary.detected };
}

// A closing Chromium tab hands its last edit to the worker through a one-use
// in-memory record. Never overwrite the whole profiles dictionary from a page snapshot.
const savingEdits = new Set();
async function finishEdit(key) {
  if (savingEdits.has(key)) return;
  savingEdits.add(key);
  try {
    const change = (await api.storage.session.get(key))[key];
    if (!change) return;
    await keepEdits(change);
    await api.storage.session.remove(key);
  } finally {
    savingEdits.delete(key);
  }
}

api.storage.onChanged.addListener((changes, area) => {
  if (area !== 'session') return;
  for (const [key, change] of Object.entries(changes))
    if (key.startsWith(store.EDIT_PREFIX) && change.newValue) finishEdit(key).catch(() => {});
});
// Resume a handoff interrupted by the browser suspending the worker.
api.storage.session
  ?.getKeys?.()
  .then((keys) => {
    for (const key of keys) if (key.startsWith(store.EDIT_PREFIX)) finishEdit(key).catch(() => {});
  })
  .catch(() => {});

/**
 * What the settings page or the letter studio hadn't saved yet as its tab closed, sent as it closes: Firefox drops
 * a closing page's own write of an object (a message gets here). `edit`: the page's copy, its edits on the profile
 * as it last saw it stored; `letter`: { id, letter, text, pdfStale, pdf }; `logins`: what was typed into saved logins
 * ({ id, username, password }) and `defaultPassword`. Nothing that no longer exists is made again.
 */
async function keepEdits(msg) {
  if (msg.edit?.profile?.id && msg.edit.base?.id === msg.edit.profile.id)
    await store.saveProfile(msg.edit.profile, (latest) =>
      profileEdits.mergeEdits(msg.edit.base, msg.edit.profile, latest),
    );
  if (msg.letter) await store.saveLetter(msg.letter, { existingOnly: true });
  if (msg.logins || typeof msg.defaultPassword === 'string')
    await passwords.update((d) => {
      if (typeof msg.defaultPassword === 'string') d.defaultPassword = msg.defaultPassword;
      for (const typed of msg.logins || []) {
        const login = d.credentials.find((c) => c.id === typed.id);
        const patch = Object.fromEntries(
          ['username', 'password', 'employer'].filter((k) => k in typed).map((k) => [k, typed[k]]),
        );
        if (login) Object.assign(login, patch, { updatedAt: Date.now() });
      }
    });
  return { ok: true };
}

/* ------------------------------------------------------------ AI answers */

// Firefox asks before an add-on sends personal data anywhere (granted from the popup or settings).
const AI_DATA = { data_collection: ['personallyIdentifyingInfo', 'websiteContent'] };

async function aiConsent() {
  if (!util.isFirefox()) return true;
  try {
    return await api.permissions.contains(AI_DATA);
  } catch (err) {
    return true; // a Firefox without data-collection permissions doesn't ask
  }
}

/** Can a fill hand its leftover questions to the AI? { ok } or { ok: false, reason: off | setup | consent }. */
async function aiAvailable(settings, { force } = {}) {
  if (settings.aiAnswers === false && !force) return { ok: false, reason: 'off' };
  if (llm.problem(await store.aiConfig())) return { ok: false, reason: 'setup' };
  if (!(await aiConsent())) return { ok: false, reason: 'consent' };
  return { ok: true };
}

// tabId -> the latest AI run for that tab (what the popup shows), with its AbortController.
const aiRuns = new Map();
const aiRunning = (tabId) => !!aiRuns.get(tabId) && aiRuns.get(tabId).status === 'running';
// How long a run may go without a word from the AI before it is over: the longest one reply may take (lib/ai.js gives
// up on it then), and a minute for what comes between two. What waits for a run (the step's next click, the next fill,
// the page that keeps this worker awake) follows the run itself, so no wait is shorter than the AI's own.
const aiQuiet = () => llm.TIMING.limit + 60e3;
const AI_BEAT = 20e3; // how often a run is looked at: under the half minute after which Chromium stops an idle worker

const runView = (run) => {
  const view = { ...run };
  delete view.controller;
  delete view.toast;
  return view;
};

function broadcast(tabId, run) {
  api.runtime.sendMessage({ type: 'jtf:ai-progress', tabId, run: runView(run) }).catch(() => {});
  if (run.status !== 'running') keepAiRun(tabId, run).catch(() => {});
}

// A tab's last AI run once it is over, in session storage: this worker's memory goes when it is stopped for being idle,
// and what the answers rest on, and the doubts about them, with it.
const aiRunKey = (tabId) => `airun:${tabId}`;
const AI_RUN_SIZE = 200e3; // characters

/**
 * The page a run is for, and what earlier runs answered on the same application (a check that asks one question more
 * forgets none of their doubts), put on the run itself: `page`, `earlier`.
 */
async function placeAiRun(tabId, run) {
  const tab = await api.tabs.get(tabId);
  const kept = await sessionGet(aiRunKey(tabId), null);
  const same = kept && !application.otherJob(kept.page, tab.url);
  run.page = tab.url;
  run.earlier = !same
    ? []
    : kept.startedAt === run.startedAt
      ? kept.earlier || []
      : [...(kept.items || []), ...(kept.earlier || [])].slice(0, 120);
}

/** An AI answer as it is kept: one to a diversity, health, legal or ID question only as answered, and as doubted. */
const keptItem = (item) => {
  if (!item.about || !sheets.keepsBack(item.about)) return item;
  const warnings = item.warnings && item.warnings.length ? ['check this one on the page'] : [];
  return { ...item, value: 'Answered, not shown here', warnings, evidence: [] };
};

/** Keep a run that is over; past AI_RUN_SIZE what its answers rest on goes first, then the oldest answers. */
async function keepAiRun(tabId, run) {
  await placeAiRun(tabId, run);
  const view = {
    ...runView(run),
    items: (run.items || []).map(keptItem),
    earlier: [...run.earlier],
    finishedAt: run.finishedAt || Date.now(),
  };
  const over = () => JSON.stringify(view).length > AI_RUN_SIZE;
  const bare = (list) => list.map((i) => ({ ...i, evidence: [] }));
  if (over()) Object.assign(view, { items: bare(view.items), earlier: bare(view.earlier) });
  while (over() && view.earlier.length) view.earlier.pop();
  while (over() && view.items.length) view.items.shift();
  if (aiRuns.get(tabId) === run) await sessionArea().set({ [aiRunKey(tabId)]: view });
}

/** The AI run kept for a tab, once this worker has forgotten it: while its application is still on the tab, else null. */
async function keptAiRun(tabId) {
  const kept = await sessionGet(aiRunKey(tabId), null);
  const tab = kept && (await api.tabs.get(tabId).catch(() => null));
  return tab && !application.otherJob(kept.page, tab.url) ? kept : null;
}

// Chromium's service worker has no DOMParser, which reading a job page's HTML needs: an offscreen document
// does that part. (Firefox's background page has one; job boards' JSON APIs need none.)
const OFFSCREEN = 'offscreen/offscreen.html';
let offscreenReady = null;

function ensureOffscreen() {
  if (!offscreenReady)
    offscreenReady = (async () => {
      const url = api.runtime.getURL(OFFSCREEN);
      const open = api.runtime.getContexts
        ? await api.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] })
        : [];
      if (!open.length)
        await api.offscreen
          .createDocument({
            url,
            reasons: ['DOM_PARSER'],
            justification: 'Read job postings from job sites to answer application questions about the job.',
          })
          .catch((err) => {
            if (!/single offscreen|already/i.test(String(err && err.message))) throw err;
          });
    })().catch((err) => {
      offscreenReady = null;
      throw err;
    });
  return offscreenReady;
}

// The most a search for a job reads, and how long it waits for each page: a person is waiting for the form.
const FIND_LIMITS = { budget: 8, timeout: 8000 };

/** One of jobpage's readers (find, related), run where a DOMParser is; else here, where only the boards' data is read. */
async function readingHtml(method, args, opts) {
  if (typeof DOMParser === 'undefined' && api.offscreen) {
    try {
      await ensureOffscreen();
      const r = await api.runtime.sendMessage({ type: 'jtf:offscreen-read', method, args, opts });
      if (r && r.found) return r.found;
    } catch (err) {
      /* fall back to the board APIs, which need no DOMParser */
    }
  }
  return jobpage[method](...args, { ...opts, fetch: jobpage.safeFetch, now: Date.now() });
}

/** The posting behind an application (jobpage.find), and what else is said about a job whose posting says little. */
function findPosting(context, opts) {
  return readingHtml('find', [context], { ...FIND_LIMITS, ...opts });
}

function moreAbout(context, posting, opts) {
  return readingHtml('related', [context, posting], opts);
}

/** The AI's opinion on whether a posting is the job a page is for (letter.sameJob), or null without an AI to ask. */
async function sameJob(context, posting) {
  const config = await store.aiConfig();
  if (llm.problem(config) || !(await aiConsent())) return null;
  let usage = null;
  const chat = async (messages, options) => {
    const r = await llm.chat(config, { ...options, messages });
    usage = r.usage;
    return r;
  };
  return { ...(await letters.sameJob(chat, context, posting)), usage };
}

let firms = null;

/** The employer's website, from Discover's registry ("3i" → https://www.3i.com), or ''. */
async function firmSite(company) {
  const key = (name) =>
    util
      .normalize(name)
      .replace(/\b(the|plc|ltd|limited|llp|llc|lp|inc|group|holdings?|co|company|corp|corporation|gmbh|ag|sa)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const want = key(company);
  if (!want) return '';
  try {
    if (!firms)
      firms = fetch(api.runtime.getURL('data/firms.json'))
        .then((r) => r.json())
        .then((j) => (j && j.firms) || []);
    const list = await firms;
    const hit = list.find((f) => key(f.n) === want) || list.find((f) => (f.a || []).some((a) => key(a) === want));
    return hit ? hit.s || (hit.d ? `https://${hit.d}` : '') : '';
  } catch (err) {
    firms = null;
    return '';
  }
}

/* ---------------------------------------------------- verification codes */

// The verification code watcher (content/otp.js) runs on its own: it is small, and once Nylas is connected
// it goes into every page as it loads, so a code box is filled without anyone pressing anything.
const OTP_FILES = ['content/otp.js'];
const OTP_EXPLICIT_LOOKBACK = 15 * 60e3;

/** Start the code watcher in a tab's frames. */
async function watchOtp(tabId, frameIds, options) {
  const probe = await execute(tabId, frameIds, { func: () => !!globalThis.__jtfOtp });
  const missing = probe.filter((r) => !r.result).map((r) => r.frameId);
  if (missing.length) await execute(tabId, missing, { files: OTP_FILES });
  const settings = store.otpSettings(await store.getSettings());
  return execute(tabId, frameIds, {
    func: (opts) => globalThis.__jtfOtp && globalThis.__jtfOtp.watch(opts),
    args: [{ links: settings.links !== false, ...(options || {}) }],
  });
}

async function otpReady() {
  const config = await store.getNylas();
  return config && config.grantId ? config : null;
}

api.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (
    info.status !== 'complete' ||
    !tab ||
    tab.incognito ||
    !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(tab.url || '')
  )
    return;
  try {
    if (!(await otpReady()) || store.otpSettings(await store.getSettings()).auto === false) return;
    await watchOtp(tabId);
  } catch (err) {
    /* a page that can't be scripted */
  }
});

// Remembered in session storage (memory only, cleared when the browser closes): the emails whose code has
// been used, so one code isn't typed twice, and codes offered with "Use it" but not yet taken.
const memory = new Map();
const sessionArea = () =>
  (api.storage && api.storage.session) || {
    get: async (k) => (memory.has(k) ? { [k]: memory.get(k) } : {}),
    set: async (o) => Object.entries(o).forEach(([k, v]) => memory.set(k, v)),
    remove: async (keys) => [].concat(keys).forEach((k) => memory.delete(k)),
  };

async function sessionGet(key, fallback) {
  const got = await sessionArea()
    .get(key)
    .catch(() => ({}));
  return got[key] != null ? got[key] : fallback;
}

async function markUsed(id) {
  const used = await sessionGet('otpUsed', []);
  await sessionArea().set({ otpUsed: [id, ...used.filter((x) => x !== id)].slice(0, 100) });
}

// Every frame of a page polls on its own: one request to Nylas serves them all for a few seconds.
let mailCache = null;
async function recentMail(config, since) {
  const now = Date.now();
  if (mailCache && mailCache.grant === config.grantId && now - mailCache.at < 2500 && mailCache.since <= since)
    return mailCache.list;
  const list = await nylas.messages(config, { since, limit: 15 });
  mailCache = { grant: config.grantId, at: now, since, list };
  return list;
}

const sameSite = (a, b) => {
  const [x, y] = [otp.site(a), otp.site(b)];
  return x === y || (!!otp.familyOf(x) && otp.familyOf(x) === otp.familyOf(y));
};

const hostOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch (err) {
    return '';
  }
};

const { answerRound, validateRun, forgetDeclines, cvTextFor } = globalThis.JTF.answerSession.create({
  api,
  callFrames,
  readTrail,
  jobFor,
  hostOf,
  humanApplication,
  aiAllowedForKind,
  aiConsent,
  aboutHere: employers.toTell,
});

function aiSummaryText(run) {
  if (run.status === 'error') return `AI answers: ${run.error}`;
  if (!run.answered && !run.asked) return 'No questions left to answer.';
  const lines = [];
  if (run.filled)
    lines.push(`AI answered ${plural(run.filled, 'question')} (dashed orange outline). ${toRead(run.filled)}`);
  else if (run.answered) lines.push('The AI’s answers couldn’t be put into the form.');
  // (An optional box left unticked, Jane Street's “I don't have a school email.”, is answered as it stands.)
  const skipped = (run.skipped || []).filter((s) => !s.asIs);
  const left = run.asked - run.filled - ((run.skipped || []).length - skipped.length);
  // The check of the same page says “Everything the page asks for is in.”: what it doesn't ask for is said to be that.
  const optional = skipped.length === left && skipped.every((s) => s.optional);
  if (left > 0) lines.push(`${plural(left, `${optional ? 'optional ' : ''}question`)} left for you.`);
  const policy = (run.skipped || []).find((s) => s.withheld === 'human');
  if (policy) lines.push(policy.reason);
  return lines.join('\n') || 'No questions left to answer.';
}

/**
 * Answer the questions a fill left empty and put the answers into the form. An answer can bring up a question
 * of its own ("Other" → "Please specify"): those get one more round.
 */
async function answerWithAi(tabId, pending, opts = {}) {
  if (aiRunning(tabId)) aiRuns.get(tabId).controller.abort();
  const controller = new AbortController();
  const run = {
    status: 'running',
    stage: 'job',
    asked: pending.length,
    answered: 0,
    filled: 0,
    items: [],
    skipped: [],
    startedAt: Date.now(),
    heardAt: Date.now(),
    controller,
    // Say on the page when it's done (Quick apply turns this on for a run it finds still going).
    toast: !!opts.toast,
  };
  aiRuns.set(tabId, run);
  placeAiRun(tabId, run).catch(() => {});
  // A run another one replaced (Fill or "Answer with AI" pressed again) finishes on its own: it no longer speaks for
  // the tab, nor lets go of the page's keep-alive the new run is using.
  const current = () => aiRuns.get(tabId) === run;
  const report = (patch) => {
    Object.assign(run, patch, { heardAt: Date.now() });
    if (current()) broadcast(tabId, run);
  };
  // The page keeps this worker awake for as long as the run goes on, asked again at each beat (which itself keeps
  // Chromium's awake while the tab is out of sight and its timers run once a minute).
  const hold = () => callFrames(tabId, 'hold', [aiQuiet()], [0]).catch(() => {});
  const beat = setInterval(() => {
    if (Date.now() - run.heardAt < aiQuiet()) return void (current() && hold());
    clearInterval(beat);
    const quiet = `Nothing from the AI for ${Math.round(aiQuiet() / 60e3)} minutes, so JobToFill stopped waiting. Try again.`;
    controller.abort(new Error(quiet));
    report({ status: 'error', stage: 'done', error: quiet });
  }, AI_BEAT);
  await hold();
  try {
    const { profile, settings } = await store.getActive();
    const tab = await api.tabs.get(tabId);
    const ctx = {
      profile,
      settings,
      config: await store.aiConfig(),
      controller,
      report,
      // Told by every call as it goes, thinking included, which the card says nothing new of.
      heard: () => (run.heardAt = Date.now()),
      tab,
      // A form that isn't a job's is known by its address alone: no job posting is looked for.
      job: opts.noJob ? { url: tab.url } : null,
      cost: 0,
      // A fix asks only what the page still wants: what the model declined on this page stays declined.
      again: !!opts.again || !!opts.fix,
      formKind: opts.formKind || 'job',
      anyForm: !!opts.anyForm,
    };
    if (opts.source) await validateRun(tabId, ctx, opts.source);
    const first = await answerRound(tabId, pending, ctx);
    const total = { ...first };
    if (first.filled) {
      // Give the page a moment to show what the answers revealed, then answer only questions not asked before.
      await new Promise((resolve) => setTimeout(resolve, 700));
      // The delayed rules pass writes profile facts too. A stopped run must never touch a new page.
      await validateRun(tabId, ctx);
      // What the answers revealed is the rules' first ("Full degree title" once the degree type is chosen).
      const frames = await callFrames(tabId, 'pending', [
        { profile, settings, ai: true, rules: true, anyForm: !!opts.noJob },
      ]).catch(() => []);
      const seen = new Set(first.keys);
      const fresh = frames
        .flatMap((f) => (f.items || []).map((item) => ({ ...item, frameId: f.frameId })))
        .filter((item) => !seen.has(answers.askedKey(item)));
      if (fresh.length) {
        report({ asked: run.asked + fresh.length, items: first.items });
        const next = await answerRound(tabId, fresh, ctx);
        Object.assign(total, {
          answered: first.answered + next.answered,
          filled: first.filled + next.filled,
          items: [...first.items, ...next.items],
          skipped: [...first.skipped, ...next.skipped],
        });
      }
    }
    report({
      status: 'done',
      stage: 'done',
      answered: total.answered,
      filled: total.filled,
      items: total.items,
      skipped: total.skipped,
      company: (ctx.job && ctx.job.company) || '',
      cost: ctx.cost,
      finishedAt: Date.now(),
    });
    if (run.toast && current()) await showToast(tabId, aiSummaryText(run), { undo: total.filled > 0 });
    return runView(run);
  } catch (err) {
    const stopped = !!err && err.name === 'AbortError';
    const error = stopped ? 'Stopped.' : String((err && err.message) || err);
    // With where it's put right (the provider's own page), and the kind of trouble it was.
    report({
      status: 'error',
      stage: 'done',
      error,
      code: stopped ? 'stopped' : err?.code || '',
      url: err?.url || '',
    });
    if (run.toast && current() && !stopped) await showToast(tabId, aiSummaryText(run));
    return runView(run);
  } finally {
    clearInterval(beat);
    // Apply for me holds the page for the whole run: an AI run inside it never lets go of that.
    if (current() && !pilots.has(tabId)) callFrames(tabId, 'release', [], [0]).catch(() => {});
  }
}

/** "Answer with AI" from the popup: the questions on the page now, respecting formKind safety gates. */
async function answerPage(tabId, opts = {}) {
  const { profile, settings } = await store.getActive();
  const sourceTab = await api.tabs.get(tabId);
  const ready = await aiAvailable(settings, { force: true });
  if (!ready.ok) return { status: ready.reason };
  const frames = await callFrames(tabId, 'pending', [{ profile, settings, ai: true }]);
  const formKind = pickFormKind(frames);
  const anyForm = frames.some((f) => !!f.anyForm);
  const kindGate = aiAllowedForKind(formKind, settings, anyForm);
  if (!kindGate.ok) return { status: kindGate.reason, asked: 0, answered: 0, filled: 0, items: [], skipped: [] };
  const pending = frames.flatMap((f) => (f.items || []).map((item) => ({ ...item, frameId: f.frameId })));
  if (!pending.length) return { status: 'done', asked: 0, answered: 0, filled: 0, items: [], skipped: [] };
  const press = { toast: !!opts.toast };
  const first = formKind === 'job' && (await before.ask(tabId, 'answer', { press, toast: opts.by !== 'popup' }));
  if (first && first.ask) return { ask: first.ask };
  const run = answerWithAi(tabId, pending, {
    source: { url: sourceTab.url, profile, settings },
    toast: !!opts.toast,
    formKind,
    noJob: formKind !== 'job',
    anyForm,
  });
  return opts.wait ? run : { status: 'running', stage: formKind === 'job' ? 'job' : 'writing', asked: pending.length };
}

// The page keeps a port open while the AI works; each ping is an event, which keeps this worker awake.
api.runtime.onConnect.addListener((port) => {
  if (port.name === 'jtf-hold') port.onMessage.addListener(() => {});
});

/* ------------------------------------------------------------ quick apply */

/*
 * Quick apply, and Apply for me's letter and CV: each application has a record of its own (store.getQuickStatus, by tab;
 * lib/desk.js says what it holds back), kept in session storage, so several tabs can be at it and a worker restart loses
 * none. desk.LIMIT are written at a time, each in a studio tab beside its application; the rest wait their turn.
 */

// tabId -> the fill Quick apply starts with (a promise). What it did is kept on the application's record (`first`).
const quickFirst = new Map();

/** The record of the application in a tab: its own, or that of the tab it was opened from ("Apply" in a new tab). */
async function deskOf(tabId) {
  const all = await store.getQuickStatuses().catch(() => []);
  if (!all.length) return null;
  for (const id of [tabId, ...(await readOpeners(tabId))]) {
    const desk = all.find((d) => d.tabId === id);
    if (desk) return desk;
  }
  return null;
}

/**
 * A record as it really is: one whose writing tab went without a word, or has said nothing for desk.STALE, has failed;
 * one Apply for me only promised (it ended first, or this worker was restarted) asks for nothing any more.
 */
async function settledDesk(d) {
  if (!d || !desks.working(d) || d.state === 'queued') return d;
  if (d.state === 'wanted') {
    if (pilots.has(d.tabId)) return d;
    await store.removeQuickStatus(d.tabId);
    return null;
  }
  const alive =
    d.studioTabId == null ? Date.now() - d.at < 60e3 : !!(await api.tabs.get(d.studioTabId).catch(() => null));
  if (alive && !desks.stale(d)) return d;
  return store.patchQuickStatus(d.tabId, d.id, desks.failed(d, 'the writing stopped halfway'));
}

/**
 * The letter and CV for the page a tab shows: { desk, letter, unsure }. `desk`: this application's record, with what is
 * being written for it or couldn't be; `letter`: the one that is ready; `unsure`: what was written in this tab for an
 * application the page may or may not be (it doesn't say), for the person to decide.
 */
async function applicationHere(tabId, tab, profileId) {
  const url = tab && tab.url;
  const [trail, openers, kept, all] = await Promise.all([
    readTrail(tabId),
    readOpeners(tabId),
    deskOf(tabId).then(settledDesk),
    store.getLetters(),
  ]);
  // The page itself is only read when its address can't say whose application it is.
  let page = null;
  const is = async (entry, since) => {
    const said = application.relation(entry, { url, trail }, since);
    if (said !== 'unknown') return said;
    page = page || jobContext(tabId).catch(() => null);
    return application.relation(entry, { url, trail, page: await page }, since);
  };
  let desk = kept && kept.profileId === profileId ? kept : null;
  let unsure = null;
  if (desk) {
    // (`sure`: when the person last said a page was this application's. Apply for me, going through the tab, took it to
    // this one itself.)
    const said = await is(desk, desk.sure || desk.startedAt);
    const whose = said === 'unknown' && desk.state === 'wanted' ? 'same' : said;
    const also = whose === 'same' && application.carriedOn(desk, url);
    if (also) desk = (await store.patchQuickStatus(desk.tabId, desk.id, { also })) || desk;
    if (whose === 'unknown' && !desk.usual) unsure = desk;
    if (whose !== 'same') desk = null;
  }
  // (attachedAt 0: taken back in the letter studio, where the job it was written for turned out to be another.)
  const letters = all.filter((l) => l.profileId === profileId && l.attachedAt !== 0);
  let letter = (desk && desk.letterId && letters.find((l) => l.id === desk.letterId)) || null;
  if (!letter) letter = application.chooseLetter(letters, { profileId, url, trail });
  // (Its address and tab say so; the page may name another job: "acme.com/careers/trader".)
  if (letter && (!desk || letter.id !== desk.letterId) && (await is(letter, letter.attachedAt)) !== 'same')
    letter = null;
  // One used in this tab: the application carried on where its address doesn't say so (the employer's own portal).
  if (!letter) {
    const used = letters.filter(
      (l) => [tabId, ...openers].includes(l.tabId) && Date.now() - l.attachedAt < LETTER_IN_TAB,
    );
    for (const l of used.sort((a, b) => b.attachedAt - a.attachedAt)) {
      const whose = await is(l, l.attachedAt);
      if (whose === 'unknown' && !desk) unsure = unsure || l;
      if (whose !== 'same') continue;
      const also = application.carriedOn(l, url);
      letter = (also && (await store.saveLetter({ id: l.id, also }, { existingOnly: true }))) || l;
      break;
    }
  }
  // (Another go at a job is another application: what was sent with the first is no part of it.)
  if (letter && application.spent(letter, await store.getHistory())) letter = null;
  return { desk, letter, unsure: letter ? null : unsure };
}

/**
 * The letter and tailored CV there are already for the page a tab shows, which its next fill puts in: { letterId, at
 * (when they were written), has: { letter, cv } }, or null. Not while they are being written, nor where
 * the employer rules AI out. Cheap: the page itself is only read where there is a letter that could be its own.
 */
async function docsFor(tabId) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || !/^(https?|file):/.test(tab.url || '') || !(await store.getLetters()).length) return null;
  const { profile } = await store.getActive();
  const { desk, letter } = await applicationHere(tabId, tab, profile.id);
  const has = { letter: !!(letter && letter.text), cv: !!(letter && letter.useCv && letter.cv) };
  if ((!has.letter && !has.cv) || desks.working(desk) || (await humanApplication(tabId))) return null;
  return { letterId: letter.id, at: letter.createdAt, has };
}

const LETTER_IN_TAB = 6 * 3600e3; // how long a letter used in a tab is asked after on the pages that follow there

/**
 * A tab's application record, in place of the one it had. `old`: that one, when it is of the same application; another's
 * goes on in the tab that has its form ("Apply" in a new tab). Else a studio still writing for it has nothing left to do.
 */
async function putDesk(desk, old) {
  const before = await store.getQuickStatus(desk.tabId);
  const to = before && before.id !== (old && old.id) ? await otherTab(before, desk.tabId) : null;
  const moved = to != null && (await store.moveQuickStatus(before.tabId, to));
  if (moved && quickFirst.has(before.tabId)) {
    quickFirst.set(to, quickFirst.get(before.tabId));
    quickFirst.delete(before.tabId);
  }
  await store.setQuickStatus(desk);
  if (!moved && before && before.studioTabId != null && desks.working(before))
    await api.tabs.remove(before.studioTabId).catch(() => {});
}

/**
 * Another tab an application is open in than `not`, which it has left: the one its uploads were last left waiting in, or
 * one opened from its own that shows it, or may. Null when there is none.
 */
async function otherTab(d, not) {
  const opened = [];
  for (const tab of await api.tabs.query({}))
    if (tab.id !== not && (tab.id === d.formTab || (await readOpeners(tab.id)).includes(d.tabId))) opened.push(tab);
  for (const tab of opened.sort((a, b) => (b.id === d.formTab) - (a.id === d.formTab))) {
    const { desk, unsure } = await applicationHere(tab.id, tab, d.profileId);
    if ([desk, unsure].some((x) => x && x.id === d.id)) return tab.id;
  }
  return null;
}

/** A new record for the application a tab shows. */
const newDesk = (tab, profileId, patch) => ({
  id: util.uid(),
  state: 'queued',
  message: 'waiting for its turn…',
  tabId: tab.id,
  url: tab.url,
  also: [],
  profileId,
  startedAt: Date.now(),
  studioTabId: null,
  pilot: false,
  only: null,
  letterId: null,
  ...patch,
});

/**
 * "Quick apply": the whole letter, CV and form in one go. The form gets your details at once (everything
 * but the CV and letter, which it is about to write). The AI work runs in the studio page (long calls die in
 * the worker), opened here as a background tab next to the application with ?quick=1; it reports progress
 * on the application's record and asks for the rest of the fill with 'jtf:quick-fill'. Options: pilot (Apply for me
 * asks: it makes its own fills), only ('cv' or 'letter': just that one), again (only what failed), paste (the studio
 * opens in front, for the description to be pasted), anew (both, whatever there is already), by ('popup': see fillTab).
 * { ask } when there is something to ask first.
 *
 * A letter and CV this application has already go in as they are (quickReuse); of the two, only one missing is written.
 */
async function quickStart(tabId, opts = {}) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || !/^(https?|file):/.test(tab.url || '')) return { error: CANT_RUN };
  const { profile } = await store.getActive();
  const { desk: old, letter } = await applicationHere(tabId, tab, profile.id);
  if (desks.working(old) && old.state !== 'wanted') return { error: 'Quick apply is already running.' };
  // (Apply for me has asked for itself.)
  const { by, ...press } = opts;
  const first = opts.pilot ? null : await before.ask(tabId, 'quick', { press, toast: by !== 'popup' });
  if (first && first.ask) return { ask: first.ask };
  // A list of jobs (PKF's, Jane Street's) has no job to write for, and its search and filters aren't yours to answer.
  if (!opts.pilot && !old && !opts.paste) {
    const nowhere = await nowhereIn(tabId, { profile, hosts: initialApplicationHosts(tab.url) }).catch(() => '');
    // (A closed job was asked about first: here it is one to write for all the same.)
    if (/^(list|contact)$/.test(nowhere)) {
      const { says, apply } = await nowhereSaid(tabId, nowhere, 'Fill + letter & CV');
      return { error: says, nowhere, apply };
    }
  }
  const asks = opts.anew || opts.paste || opts.only || (opts.again && !opts.pilot);
  const lacks = letter && !asks && !(await humanApplication(tabId)) ? desks.missing(letter) : 'both';
  const line = (first && first.line) || '';
  if (!lacks && !opts.pilot) return quickReuse(tab, profile.id, letter, old, line);
  const failed = opts.again && !opts.anew && old ? ['cv', 'letter'].filter((k) => old[k] === 'failed') : [];
  const only = opts.only || (failed.length === 1 ? failed[0] : null) || (/^(cv|letter)$/.test(lacks) ? lacks : null);
  const finish = only === lacks;
  const desk = newDesk(tab, profile.id, {
    pilot: !!opts.pilot,
    line,
    only,
    // The other of the two is there already: it goes in with your details, and this one beside it.
    ...(finish ? { finish, [only === 'cv' ? 'letter' : 'cv']: 'ready' } : {}),
    paste: !!opts.paste,
    // What the CV's box was last seen to hold.
    inPlace: !!(opts.inPlace || (old && old.inPlace)),
    inBox: (old && old.inBox) || '',
    // Written beside what this application has already: one entry holds its letter and its CV.
    letterId: only && letter ? letter.id : null,
    also: old ? [...new Set([old.url, ...(old.also || [])])].slice(0, 6) : [],
  });
  await putDesk(desk, old);
  if (opts.again) await closeStudio(old);
  await pumpDesks();
  if (!opts.pilot && (!only || finish)) quickFirst.set(tabId, quickFirstFill(tabId, desk.id));
  const now = await store.getQuickStatus(tabId);
  if (now && now.id === desk.id && now.state === 'error') return { error: now.message };
  return { ok: true, studioTabId: (now && now.studioTabId) ?? null, queued: !!now && now.state === 'queued' };
}

/**
 * "Fill + letter & CV" where this application has both already (a tab closed yesterday, a browser started again): they
 * go in with your details, nothing is written or paid for, and the page says from when they are, with “Write new ones”.
 */
async function quickReuse(tab, profileId, letter, old, line) {
  const { error } = await selectLetter(tab.id, letter.id, null, true);
  if (error) return { error };
  // (Asked for by this button, the tailored CV goes in, whatever was chosen the last time.)
  if (!letter.useCv) await store.saveLetter({ id: letter.id, useCv: true }, { existingOnly: true });
  const { url, title, company, location } = letter.posting || {};
  const desk = newDesk(tab, profileId, {
    state: 'done',
    message: 'done',
    line,
    reused: true,
    cv: 'ready',
    letter: 'ready',
    letterId: letter.id,
    posting: { url, title, company, location },
    jobIds: letter.jobIds || [],
    also: old ? [...new Set([old.url, ...(old.also || [])])].slice(0, 6) : [],
  });
  await putDesk(desk, old);
  await closeStudio(old);
  const kept = (await store.getQuickResults()).some((r) => r.letterId === letter.id);
  if (!kept) await store.saveQuickApply(quickResult(tab, letter)).catch(() => {});
  quickPutIn(tab, desk, letter, !!old && old.letterId === letter.id).catch((err) =>
    console.warn('JobToFill: could not put the letter and CV in:', err),
  );
  return { ok: true, studioTabId: null, queued: false, reused: true };
}

/** A letter and CV from before as “Last quick apply” shows them. */
const quickResult = (tab, { id, createdAt, analysis, posting, text, pdf, cv, cvChanges }) => ({
  createdAt,
  tabId: tab.id,
  letterId: id,
  tabUrl: tab.url,
  company: (analysis && analysis.company) || (posting && posting.company) || '',
  role: (analysis && analysis.role) || (posting && posting.title) || '',
  letter: text && pdf ? { text, pdf: pdf.dataUrl, name: pdf.name } : null,
  cv: cv ? { pdf: cv.dataUrl, name: cv.name, changes: cvChanges || [] } : null,
  note: '',
});

/** Has your CV changed since one was tailored from it? Said, not acted on: the tailored one may be just as good. */
async function cvChanged(letter) {
  const [{ resume }, kit] = await Promise.all([store.docInfo(letter.profileId), store.getKit(letter.profileId)]);
  const master = kit.cvMaster && kit.cvMaster.sections && kit.cvMaster.sections.length;
  return !master && !!resume && resume.updatedAt > (letter.cvAt || letter.createdAt);
}

/** quickReuse's fill: everything Quick apply's two do in one, as nothing is waited for. */
async function quickPutIn(tab, desk, letter, again) {
  const { letter: letterNote, cv: cvNote } = desks.doubts(letter);
  const note = [letterNote, cvNote].filter(Boolean).join('\n');
  const when = desks.since(letter.createdAt);
  const changed = await cvChanged(letter);
  const actions = cardActions(['anew']);
  let done = null;
  const ends = (summary) => {
    done = quickDoneText(summary, {}, { withCv: true, withLetter: true, when, changed, note, letterNote });
    return done;
  };
  // What the popup says of it: its first line, and what the checks doubted for as long as they do.
  const tell = () =>
    store.patchQuickStatus(desk.tabId, desk.id, {
      said: done.head,
      note,
      letterNote,
      ...(done.unasked ? { owes: letterNote } : {}),
    });
  const announce = async (summary, next) => {
    ends(summary);
    await tell();
    const text = [done.text, desk.line, ...next].filter(Boolean).join('\n');
    await showToast(tab.id, text, { undo: summary.undoable, duration: 60000, actions });
    return true;
  };
  const summary = await fillTab(tab.id, {
    quick: true,
    consents: true,
    flow: true,
    forceAi: true,
    aiToast: true,
    // (A letter this tab was given already may have been put right in its box since.)
    replace: again ? desks.DOCS.filter((type) => /^file/.test(type)) : desks.DOCS,
    expectedLetter: letter.id,
    announce,
    check: true,
    // (The check's notice takes the place of this one: what it said, and its button, stay.)
    after: () => ({
      intro: done ? done.head : '',
      card: async (...args) => (await openCard(...args)) || { text: note, actions: ['anew'], kept: true },
    }),
  });
  if (summary.error) {
    await store.patchQuickStatus(desk.tabId, desk.id, { said: summary.error });
    await showToast(tab.id, summary.error, { duration: 20000 });
  } else if (!done) {
    ends(summary);
    await tell();
  }
}

/** Start the applications whose turn it is, each in a studio tab beside it (one look at the queue at a time). */
let pumping = Promise.resolve();
function pumpDesks() {
  pumping = pumping.then(startQueued).catch(() => {});
  return pumping;
}

async function startQueued() {
  for (const d of desks.nextUp(await store.getQuickStatuses())) {
    const tab = await deskTab(d);
    if (!tab) {
      await store.removeQuickStatus(d.tabId);
      continue;
    }
    if (!(await store.patchQuickStatus(d.tabId, d.id, { state: 'running', message: 'starting…' }))) continue;
    const url = `${api.runtime.getURL('studio/studio.html')}?tab=${tab.id}&quick=1&desk=${d.tabId}&run=${d.id}`;
    try {
      const studio = await api.tabs.create({ url, active: !!d.paste, windowId: tab.windowId, index: tab.index + 1 });
      // (Closed or started again while that tab opened: nobody waits for it now.)
      if (!(await store.patchQuickStatus(d.tabId, d.id, { studioTabId: studio.id }))) await api.tabs.remove(studio.id);
    } catch (err) {
      await store.patchQuickStatus(d.tabId, d.id, desks.failed(d, String((err && err.message) || err)));
    }
  }
}

/** Close the tab a stopped attempt left open with why: the person has said what happens instead. */
async function closeStudio(desk) {
  const tab = desk && desk.studioTabId != null && (await api.tabs.get(desk.studioTabId).catch(() => null));
  // (The browser gives no address for the extension's own pages: one it gives is a page you went to there.)
  if (tab && (!tab.url || tab.url.includes(`run=${desk.id}`))) await api.tabs.remove(tab.id).catch(() => {});
}

// One finished, failed or went: the next in the queue takes its place.
api.storage.onChanged.addListener((changes) => {
  if (changes.quickStatus) pumpDesks();
});

/** The tab a record's documents go into: where its uploads were last left waiting, else where it was asked for. */
async function deskTab(d) {
  for (const id of [d.formTab, d.tabId]) {
    const tab = id == null ? null : await api.tabs.get(id).catch(() => null);
    if (tab) return tab;
  }
  return null;
}

/** Quick apply's first fill: your details (acknowledgements ticked) while the letter and CV are written. */
async function quickFirstFill(tabId, runId) {
  // Said before the fill clicks anything (a sign-in, the step's "Next"): what Quick apply is doing, with what the account
  // flow and the steps do next. Once the letter is in (that fill has said its piece), the fill's own toast says those.
  const announce = async (summary, next) => {
    const desk = await store.getQuickStatus(tabId);
    if (!desk || desk.id !== runId || !desks.working(desk)) return false;
    const flow = (summary.account && summary.account.lines) || [];
    const lines = [desk.line].filter(Boolean);
    if (summary.filled) lines.push(`Quick apply: your details are in (${plural(summary.filled, 'field')}).`);
    if (desk.finish) lines.push(await finishText(desk, summary));
    lines.push(...flow);
    lines.push(
      desk.state === 'queued'
        ? desks.heldNote(desk).text
        : desk.finish
          ? `Now ${desk.only === 'cv' ? 'tailoring your CV' : 'writing your cover letter'}: it goes in by itself when ready (a minute or two), no need to press Fill.`
          : summary.detected || summary.held
            ? 'Now writing your cover letter and tailoring your CV: they go in by themselves when ready (a minute or two), no need to press Fill.'
            : 'Quick apply is writing your cover letter and tailoring your CV.',
    );
    lines.push(...next.slice(flow.length));
    if (summary.ticked) lines.push(tickedText(summary.ticked));
    if (summary.ai && summary.ai.status === 'running')
      lines.push(`The AI is answering ${plural(summary.ai.asked, 'other question')}.`);
    await showToast(tabId, lines.join('\n'), { undo: summary.undoable, duration: 30000 });
    return true;
  };
  let summary;
  try {
    summary = await fillTab(tabId, {
      quick: true,
      consents: true,
      aiToast: false,
      flow: true,
      forceAi: true,
      announce,
    });
  } catch (err) {
    return { error: String((err && err.message) || err) };
  }
  if (summary.error) return summary;
  const { filled, detected, ticked, held, onward, formKind: kind } = summary;
  await store.patchQuickStatus(tabId, runId, { first: { filled, detected, ticked, held, onward, kind } });
  return summary;
}

/** What Quick apply's first fill says of the letter or the CV there was already: “Your cover letter from yesterday is in.” */
async function finishText({ only, letterId }, summary) {
  const letter = (await store.getLetters()).find((l) => l.id === letterId);
  const isIn = only === 'cv' ? letterWent(summary.docs, true) : docIn(summary.docs, 'file.resume', true);
  const which = only === 'cv' ? 'cover letter' : 'tailored CV';
  return `Your ${which} ${desks.since(letter && letter.createdAt)} ${isIn ? 'is in' : 'is kept for this application'}.`;
}

/** What Quick apply's first fill did for this application, once it is over ({} when it didn't run). */
async function quickFirstOf(desk) {
  await (quickFirst.get(desk.tabId) || Promise.resolve()).catch(() => null);
  quickFirst.delete(desk.tabId);
  const now = await store.getQuickStatus(desk.tabId);
  return (now && now.id === desk.id && now.first) || {};
}

/**
 * The studio finished writing: attach its letter (and tailored CV) to the application's tab and fill the rest of the
 * form. What is ready (`options.cv`, and the letter unless `options.letter` is false) takes the place of anything
 * already in its fields (the usual CV a Fill put there, say); everything else is only filled where it is still empty.
 * Says what happened on the page, with `options.note`: what the letter's and CV's checks still doubt ("Check the
 * letter’s “…”"), for the person to read; `options.letterNote` is the line of it that is about the letter, said once a
 * page takes one. A tab that shows something else by now gets nothing: they are kept for the application, and go in on
 * the next Fill there (`elsewhere`).
 */
async function quickFill(tabId, letterId, options) {
  const { note = '', letterNote = '', run } = options || {};
  let { cv: withCv = false, letter: withLetter = true } = options || {};
  const kept = run ? await store.getQuickRun(tabId, run) : await store.getQuickStatus(tabId);
  const desk =
    kept &&
    (await store.patchQuickStatus(tabId, kept.id, { letterId, note: String(note), letterNote: String(letterNote) }));
  const tab = desk && (await deskTab(desk));
  if (!tab) return { filled: 0, detected: 0, elsewhere: true };
  const here = await applicationHere(tab.id, tab, desk.profileId);
  if (!here.desk || here.desk.id !== desk.id) {
    if (here.unsure && here.unsure.id === desk.id && !pilots.has(tab.id)) await askWhose(tab.id, desk);
    return { filled: 0, detected: 0, elsewhere: true };
  }
  const { letter, error } = await selectLetter(tab.id, letterId, null, true);
  if (error) return { error };
  await store.saveLetter({ id: letterId, doubts: doubtsOf(letter, options) }, { existingOnly: true });
  if (desk.appId && letter.quick) await store.tieLetter(desk.appId, letterId);
  // Apply for me is going through the application, or will when you open its tab (Tonight): it puts them in, on the step
  // that has their uploads.
  await night.ready;
  if (pilots.has(tab.id) || night.waiting(tab.id))
    return { filled: 0, detected: 0, letter: withLetter, cv: withCv, deferred: true };
  const replace = [...(withLetter ? desks.LETTER : []), ...(withCv ? ['file.resume'] : [])];
  // (The one there was already went in with your details; it is said with the new one.)
  if (desk.finish && !desk.pilot) [withCv, withLetter] = [!!(letter.useCv && letter.cv), !!letter.text];
  const failing = (d) => (d.cv === 'failed' || d.letter === 'failed' ? deskCard(d) : null);
  let failure = failing(desk);
  // Only the documents were asked for (Apply for me ended, or was stopped, before they were ready; a fill's “Tailor it
  // for this job”): they go into their uploads, and nothing else is filled, ticked or pressed.
  if (desk.pilot || (desk.only && !desk.finish)) {
    const put = await fillTab(tab.id, { quick: true, only: replace, force: true, expectedLetter: letterId });
    const docsIn = (put && put.docs) || {};
    const cvIn = withCv && docsIn['file.resume'] === 'filled';
    const letterIn = withLetter && letterWent(docsIn);
    const unasked = withLetter && !letterIn && !(put && put.wantsLetter);
    const what = [letterIn && 'cover letter', cvIn && 'tailored CV'].filter(Boolean).join(' and ');
    const lines = [
      what && `Your ${what} ${cvIn && letterIn ? 'are' : 'is'} in now.`,
      what && (unasked ? withoutLetter(note, letterNote) : note),
    ];
    if (!cvIn && withCv && docsIn['file.resume']) lines.push(CV_BY_HAND);
    if (failure) lines.push(failure.text);
    if (lines.some(Boolean))
      await showToast(tab.id, lines.filter(Boolean).join('\n'), {
        duration: failure ? 60000 : 15000,
        actions: failure && cardActions(failure.actions),
      });
    if (unasked) await store.patchQuickStatus(desk.tabId, desk.id, { owes: String(letterNote) });
    return {
      filled: (put && put.filled) || 0,
      detected: (put && put.detected) || 0,
      letter: letterIn,
      unasked,
      cv: cvIn,
    };
  }
  const first = await quickFirstOf(desk);
  // (What that fill saw in the CV's box is on the record by now.)
  failure = failing((await store.getQuickRun(desk.tabId, desk.id)) || desk);
  // AI answers the first fill started carry on (and say when they're in): a new run would start them over.
  const prior = aiRuns.get(tab.id);
  const busy = aiRunning(tab.id);
  const uploads = (await uploadsIn(tab.id)).some((f) => f.input || f.file);
  const doneText = (summary) => {
    const run = summary.ai && summary.ai.status === 'running' ? summary.ai : aiRuns.get(tab.id);
    return quickDoneText(summary, first, {
      withCv,
      withLetter,
      standing: !!desk.finish,
      failure,
      run: run ? runView(run) : null,
      note,
      letterNote,
      uploads,
    });
  };
  let done = null;
  // Said before the fill clicks anything: on an application in steps it carries on to the next one from here.
  const announce = async (summary, next) => {
    if (busy) prior.toast = true;
    done = doneText(summary);
    // (Before the next step is opened: that one may take the letter.)
    if (done.unasked) await store.patchQuickStatus(desk.tabId, desk.id, { owes: String(letterNote) });
    await showToast(tab.id, [done.text, ...next].join('\n'), {
      undo: summary.undoable,
      duration: failure ? 60000 : 20000,
      actions: failure && cardActions(failure.actions),
    });
    return true;
  };
  const summary = await fillTab(tab.id, {
    quick: true,
    expectedLetter: letterId,
    consents: true,
    replace,
    // Everything else only where it is still empty, whatever Overwrite says: the first fill has written it.
    keep: true,
    ai: !busy,
    aiToast: true,
    announce,
    check: true,
    first,
    forceAi: true,
  });
  if (summary.error) return { error: summary.error };
  done = done || doneText(summary);
  return {
    filled: summary.filled + (first.filled || 0),
    detected: summary.detected,
    ai: summary.ai && summary.ai.filled,
    letter: done.letter,
    unasked: done.unasked,
    cv: done.cv,
    ticked: summary.ticked + (first.ticked || 0),
  };
}

/** What the checks doubted in a letter and CV, as its entry keeps it: with what each was then (desk.doubts). */
function doubtsOf(letter, { cv, letter: wrote = true, note = '', letterNote = '' }) {
  const old = letter.doubts || {};
  const size = letter.cv ? letter.cv.size : 0;
  return {
    ...(wrote ? { letter: letterNote, text: letter.text } : { letter: old.letter || '', text: old.text }),
    ...(cv ? { cv: withoutLetter(note, letterNote), size } : { cv: old.cv || '', size: old.size }),
  };
}

/** What each frame of a tab shows of uploads: a box for a file (`input`), or a file's name, where one is in (`file`). */
async function uploadsIn(tabId) {
  const look = () => ({
    input: !!document.querySelector('input[type="file"]'),
    file: /[\w)\]]\.(pdf|docx?|odt|rtf)\b/i.test((document.body && document.body.innerText) || ''),
  });
  const frames = await execute(tabId, undefined, { func: look }).catch(() => []);
  return frames.map((f) => f.result).filter(Boolean);
}

/** Written, and the tab shows uploads that may or may not be that application's: the page asks, and nothing goes in yet. */
async function askWhose(tabId, desk) {
  if (!(await uploadsIn(tabId)).some((f) => f.input)) return;
  const card = desks.heldNote(desk, true);
  await showToast(tabId, card.text, { duration: 60000, actions: cardActions(card.actions) });
}

const CV_BY_HAND =
  'The tailored CV couldn’t go into the CV upload: attach it by hand (it’s under Last quick apply in the JobToFill popup).';

/** Did a letter go in, as a file or as text? `docs`: a fill's own word of each document. */
const letterWent = (docs, standing) => desks.LETTER.some((type) => docIn(docs, type, standing));

/** Did a document go in, or (`standing`) was it in its box already? */
const docIn = (docs, type, standing) => (standing ? /^(filled|skipped)$/ : /^filled$/).test((docs || {})[type]);

/**
 * What the checks doubt in what Quick apply wrote, less the letter's line: on a page with no box for a letter
 * (Waterfall's asks for the CV alone) there is nothing of it to put right before it is sent.
 */
const withoutLetter = (note, letterNote) =>
  String(note || '')
    .split('\n')
    .filter((line) => line !== letterNote)
    .join('\n');

/**
 * The toast at the end of a Quick apply: what went in, what its checks doubt, and anything left to do by hand.
 * `unasked`: it wrote a letter this page has no box for. `when`: they were written before (“from yesterday”), and your
 * CV `changed` since; `standing`: one of them may be in its box from the fill before. → `head`: its first line.
 */
function quickDoneText(
  summary,
  first,
  { withCv, withLetter, failure, run, note = '', letterNote = '', uploads, when = '', changed, standing = !!when },
) {
  const docs = summary.docs || {};
  const letter = withLetter && letterWent(docs, standing);
  const cv = withCv && docIn(docs, 'file.resume', standing);
  const unasked = withLetter && !letter && !summary.wantsLetter;
  const lines = [];
  if (!summary.detected && !first.detected) {
    const wrote = [withLetter && 'wrote your cover letter', withCv && 'tailored your CV'].filter(Boolean);
    const ready = `Your cover letter and tailored CV ${when} are ready`;
    lines.push(
      when
        ? `${ready}, but this page has no form. On the application form, press Fill: they go in with your details.`
        : `Quick apply ${joinList(wrote)}, but this page has no form. On the application form, press Fill: ${wrote.length > 1 ? 'they go' : 'it goes'} in with your details.`,
    );
    if (failure) lines.push(failure.text);
    return { text: lines.join('\n'), head: lines[0], letter, cv, unasked: false };
  }
  const list = joinList([letter && 'cover letter', cv && 'tailored CV', 'your details'].filter(Boolean));
  const both = joinList([letter && 'cover letter', cv && 'tailored CV'].filter(Boolean));
  lines.push(
    !when
      ? `Quick apply done: ${list} are in. Review before submitting.`
      : both
        ? `Your ${both} ${when} ${letter && cv ? 'are' : 'is'} in. Review before submitting.`
        : `${summary.filled ? 'Your details are in. ' : ''}Your cover letter and tailored CV ${when} are kept for this application.`,
  );
  if (cv && changed) lines.push('You’ve changed your CV since: “Write new ones” uses it.');
  const doubts = unasked ? withoutLetter(note, letterNote) : note;
  if (doubts) lines.push(doubts);
  if (withCv && !cv)
    lines.push(
      docs['file.resume']
        ? CV_BY_HAND
        : uploads
          ? 'There’s no free CV upload here. If your usual CV is already attached, remove it and press Fill: the tailored one goes in (a later step gets it too).'
          : 'This page has no CV upload: the tailored CV goes in on the step that has one.',
    );
  if (withLetter && !letter)
    lines.push(
      summary.wantsLetter
        ? 'The cover letter couldn’t go in: attach it by hand (it’s under Last quick apply in the JobToFill popup).'
        : `This page doesn’t ask for a cover letter; it’s under Last quick apply if you need it${letterNote ? ', with what its checks doubt' : ''}.`,
    );
  if (failure) lines.push(failure.text);
  const ticked = (summary.ticked || 0) + (first.ticked || 0);
  if (ticked) lines.push(tickedText(ticked));
  const add = toAdd(summary.missing, run);
  if (add) lines.push(add);
  if (run && run.status === 'running')
    lines.push(`The AI is still answering ${plural(run.asked, 'question')}: it says here when they’re in.`);
  else if (run && run.status === 'done' && run.filled)
    lines.push(
      `AI answered ${plural(run.filled, 'question')} (dashed orange outline): check ${run.filled === 1 ? 'it' : 'them'}.`,
    );
  return { text: lines.join('\n'), head: lines[0], letter, cv, unasked };
}

/**
 * The writing stopped before both documents were ready: what it hadn't written stays out of the form, never your usual
 * CV in the tailored one's place without a word (lib/desk.js), and the page says why, with what to press. Your details
 * went in while it wrote, so that is said first, then what the page still wants, by name (checkAfter), then why there
 * is no letter. `usual`: the employer asks for applicants' own words, so there is nothing to wait for: your usual CV and
 * letter go in, and that is said. `paste`: the job's description couldn't be found, which is no failure where the page
 * has no box for either document.
 */
async function quickFail(tabId, runId, reason, { usual = false, paste = false, url = '' } = {}) {
  const old = await (runId ? store.getQuickRun(tabId, runId) : store.getQuickStatus(tabId));
  if (!old) return { attached: false };
  let desk = await store.patchQuickStatus(tabId, old.id, {
    ...desks.failed(old, reason),
    usual,
    ownWords: usual,
    noJob: paste,
    // (The record's own `url` is the application's page.)
    fixUrl: url,
  });
  const first = await quickFirstOf(desk);
  const tab = await deskTab(desk);
  // (Apply for me, going through the application, says it on the step that has the uploads; so does one of Tonight's, when
  // its tab is opened.)
  await night.ready;
  if (!tab || pilots.has(tab.id) || night.waiting(tab.id)) return { attached: false };
  const here = await applicationHere(tab.id, tab, desk.profileId);
  const mine = !!here.desk && here.desk.id === desk.id;
  desk = { ...desk, ...(await store.getQuickRun(desk.tabId, desk.id)), first };
  let attached = false;
  if (usual && mine) {
    const put = await fillTab(tab.id, { quick: true, only: desks.DOCS, force: false });
    attached = !put.error && (put.docs || {})['file.resume'] === 'filled';
  }
  // (An upload no fill saw a CV's in is still a box for one, as far as anyone can tell.)
  if (!usual && desks.quiet(desk)) {
    const boxes = (await uploadsIn(tab.id)).some((f) => f.input);
    const patch = boxes ? { boxes } : { state: 'done', message: 'done' };
    desk = { ...desk, ...((await store.patchQuickStatus(desk.tabId, desk.id, patch)) || patch) };
  }
  const quietCard = (cvIn) => desks.quiet(desk) && { text: desks.quietNote(desk, cvIn), actions: [] };
  const quiet = quietCard(attached);
  const card = quiet || deskCard(desk);
  await showToast(tab.id, [desks.detailsIn(desk), card.text].filter(Boolean).join('\n'), {
    duration: 60000,
    actions: mine ? cardActions(card.actions) : [],
  });
  // (A sign-in or sign-up page is no application yet: nothing on it is left for you to answer.)
  if (
    mine &&
    first.detected &&
    !first.onward &&
    (!desk.only || desk.finish) &&
    !/^(account|checkout)$/.test(first.kind)
  )
    checkAfter(tab.id, 'quick', {
      settle: () => aiSettled(tab.id),
      url: tab.url,
      hosts: await applicationHosts(tab.id),
      filled: first.filled,
      uploaded: attached,
      ai: !usual && (await aiAvailable(await store.getSettings(), { force: true })).ok,
      ...(usual ? { noai: reason } : {}),
      intro: desks.detailsIn(desk),
      // (The page may have turned your CV down since: Talos' “Alex_Morgan_CV.pdf failed to upload”.)
      ...(quiet
        ? { card: async (_, { items }) => quietCard(attached && !items.some((it) => it.type === 'file.resume')) }
        : {}),
    });
  return { attached };
}

/** What the page and the popup say of an application whose documents couldn't be written, with what to press. */
function deskCard(desk) {
  const card = desks.failedNote(desk, desk.boxes || (!desk.first && !desk.pilot) || !!(desk.first && desk.first.held));
  return desk.noJob ? { ...card, actions: ['paste', ...card.actions] } : card;
}

/**
 * The card of the application in a tab whose uploads were left to the person, while it stands; else null. `left`: what a
 * check of the page left, a CV's box nobody can tell the owner of included.
 */
async function openCard(tabId, { left }) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  const { profile } = await store.getActive();
  const { desk, unsure } = tab ? await applicationHere(tabId, tab, profile.id) : { desk: null };
  if (unsure && left.some((x) => x.why === LEFT_WHY.whose)) return desks.heldNote(unsure, true);
  const failed = !!desk && !desks.working(desk) && (desk.cv === 'failed' || desk.letter === 'failed');
  return failed && !desk.usual && !desks.quiet(desk) ? deskCard(desk) : null;
}

const cardActions = (ids) => (ids || []).map((id) => (id.label ? id : { id, label: desks.ACTIONS[id] }));

/**
 * A button of the card, on the page or in the popup: what the person wants where the letter and CV are left to them.
 * Where Apply for me stopped for it, it carries on from there.
 */
async function cardAction(tabId, action) {
  if (/^copies-/.test(action)) return records.choose(action === 'copies-keep', tabId);
  if (/^before-/.test(action)) return before.press(tabId, action);
  if (/^signin-/.test(action)) return signinAnswer(tabId, action === 'signin-remember');
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab) return { error: 'The application tab was closed.' };
  const { profile } = await store.getActive();
  const here = await applicationHere(tabId, tab, profile.id);
  const run = await runStatus(tabId);
  const pilot = !!run && run.kind === 'auto' && run.state === 'stopped' && !!run.card;
  // (What was only for the uploads stays so: Apply for me stopped, and the page is the person's.)
  const again = { again: true, pilot: !!(here.desk && here.desk.pilot) };
  if (action === 'retry') return pilot ? autopilot(tabId) : quickStart(tabId, again);
  if (action === 'anew') return quickStart(tabId, { ...again, anew: true });
  if (action === 'paste') return quickStart(tabId, { ...again, paste: true });
  if (action === 'tailor') {
    const r = await quickStart(tabId, { only: 'cv', inPlace: true });
    if (r.ask) return r;
    const said = r.error || 'Tailoring your CV for this job: it takes your usual one’s place here when it’s ready.';
    await showToast(tabId, said, { duration: 12000 });
    return r;
  }
  if (action === 'here' || action === 'letterHere') return documentsHere(tabId, tab, here);
  if (action !== 'usual') return { error: 'JobToFill doesn’t know that button.' };
  // This application's record says so from now on: its later steps get the usual CV too.
  await closeStudio(here.desk);
  if (here.desk) await store.patchQuickStatus(here.desk.tabId, here.desk.id, { usual: true });
  else await putDesk(newDesk(tab, profile.id, { state: 'done', message: '', usual: true }));
  if (here.letter && here.letter.useCv)
    await store.saveLetter({ id: here.letter.id, useCv: false }, { existingOnly: true });
  const put = await fillTab(tabId, { quick: true, only: desks.DOCS, force: false });
  if (put.error) return put;
  const cv = (put.docs || {})['file.resume'];
  const said =
    cv === 'filled'
      ? 'Your usual CV is in.'
      : cv
        ? 'Your usual CV couldn’t go into the CV upload: attach it by hand.'
        : 'Your usual CV goes in where this application asks for one.';
  if (pilot) return autopilot(tabId);
  await showToast(tabId, said, { duration: 12000 });
  return { ok: true, filled: put.filled, docs: put.docs };
}

/** “Use the tailored CV here”: the person says this page is the application the letter and CV were written for. */
async function documentsHere(tabId, tab, { unsure }) {
  if (!unsure) return { error: 'There’s no tailored CV waiting for this page.' };
  const letterId = unsure.letterId || (unsure.letter !== undefined && unsure.id);
  const also = [...(unsure.also || []), application.pageUrl(tab.url)].slice(-6);
  if (unsure.startedAt) await store.patchQuickStatus(unsure.tabId, unsure.id, { also, sure: Date.now() });
  if (!letterId) return { error: 'The tailored CV isn’t ready yet: it goes in here when it is.' };
  await store.saveLetter({ id: letterId, also }, { existingOnly: true });
  return attachLetter(tabId, letterId, tab.url);
}

/** What the popup says of a letter and CV put in from before, with what the checks doubted in them for as long as they do. */
function reusedText(desk, letter) {
  const { letter: letterNote, cv } = desks.doubts(letter);
  const head = desk.said || `Putting in your cover letter and tailored CV ${desks.since(letter.createdAt)}…`;
  return [head, !desk.owes && letterNote, cv].filter(Boolean).join(' ');
}

/** The application in a tab, for the popup: how its letter and CV stand, what to press, and where its job was read. */
async function deskView(tabId) {
  pumpDesks();
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || !/^(https?|file):/.test(tab.url || '')) return { desk: null };
  const { profile } = await store.getActive();
  const { desk, letter } = await applicationHere(tabId, tab, profile.id);
  if (!desk || desk.state === 'wanted' || (desk.usual && !desk.ownWords)) return { desk: null };
  const failed = !desks.working(desk) && (desk.cv === 'failed' || desk.letter === 'failed');
  const quiet = failed && desks.quiet(desk);
  // (Written before: it says from when, and has a button for new ones.)
  const from = desk.reused && letter && letter.id === desk.letterId;
  if (desk.reused && !from) return { desk: null };
  const card = quiet
    ? { text: desks.quietNote(desk), actions: [] }
    : failed
      ? deskCard(desk)
      : from
        ? { text: reusedText(desk, letter), actions: ['anew'] }
        : null;
  if (card) card.text = [desks.detailsIn(desk), card.text].filter(Boolean).join(' ');
  return {
    desk: { state: desk.state, message: desk.message, only: desk.only, at: desk.at, found: desk.found || null },
    text: card ? card.text : desk.state === 'queued' ? desks.heldNote(desk).text : '',
    actions: card ? cardActions(card.actions) : [],
    // Where what stopped it is put right: the AI provider's page for adding credit, say.
    url: card ? desk.fixUrl || '' : '',
    // Something went wrong that nothing went in for, or that only you can put right (credit, a key).
    bad: desk.state === 'error' && !quiet && (!!desk.fixUrl || !(desk.first && desk.first.filled)),
  };
}

api.tabs.onRemoved.addListener(async (tabId) => {
  for (const d of await store.getQuickStatuses().catch(() => [])) {
    if (d.studioTabId === tabId && d.state === 'running')
      await quickFail(d.tabId, d.id, 'its tab was closed.').catch(() => {});
    else if (d.tabId === tabId || d.formTab === tabId) await leaveDesk(d, tabId).catch(() => {});
  }
});

/** An application's tab was closed: its record goes on in the tab opened from it, else it and its writing end. */
async function leaveDesk(d, closed) {
  let left = [d.tabId, d.formTab].find((id) => id != null && id !== closed);
  if (left != null && !(await api.tabs.get(left).catch(() => null))) left = null;
  if (left == null) left = await otherTab(d, closed);
  if (left != null) return store.patchQuickStatus(d.tabId, d.id, { formTab: left });
  await store.removeQuickStatus(d.tabId);
  if (desks.working(d) && d.studioTabId != null) await api.tabs.remove(d.studioTabId).catch(() => {});
  return store.sweepQuickLetters();
}

/* -------------------------------------------- the check after a fill, and Apply for me */

/*
 * Each of the popup's three buttons ends with a check of the page: what it still wants (required boxes empty, boxes
 * it turned down with a message) is put right where JobToFill can, the rules first and then the AI, never over what
 * you typed. "Apply for me" does the rest too: the cover letter and CV, every step's own Next until the step that
 * submits, the page's messages after each press. It never presses anything that sends the application.
 */

// tabId -> the run a button started there: { kind: fill | quick | auto, state: running | done | stopped | error, stage,
// message, step, total, steps (Next presses), filled, ai (AI answers put in), fixed, left: [{ question, why }],
// problems, final (reached the step that submits), lines (what it said on the page), startedAt, finishedAt }.
const runs = new Map();
const runKey = (tabId) => `run:${tabId}`;
// tabId -> the run of Apply for me going through that tab (one started again takes the place of one still stopping). The
// letter and CV it asked for are on the application's record: when it has ended (stopped, or done, or this worker was
// restarted) before they are ready, they go into their uploads and nothing else is filled or pressed on a page the
// person has taken back (quickFill).
const pilots = new Map();

const PILOT_STEPS = 15; // steps pressed through at most
const PILOT_TRIES = 3; // presses of one step the page may turn down before it stops
const PILOT_TOTAL = 25 * 60e3; // the longest a whole run takes
const CHECK_ROUNDS = 3;

/**
 * What a run says to the popup (jtf:run-progress) and keeps for one opened later (session storage). One another run
 * replaced (Apply for me pressed during Fill this page's check) says nothing more.
 */
function reportRun(tabId, run, patch) {
  Object.assign(run, patch || {});
  const view = reportView(run);
  if (runs.get(tabId) !== run) return view;
  api.runtime.sendMessage({ type: 'jtf:run-progress', tabId, run: view }).catch(() => {});
  sessionArea()
    .set({ [runKey(tabId)]: view })
    .catch(() => {});
  return view;
}

/** A new run in a tab, in place of one still going there (which stops). */
function startRun(tabId, kind) {
  const prior = runs.get(tabId);
  if (prior && prior.state === 'running') prior.controller.abort();
  const run = {
    kind,
    state: 'running',
    stage: 'starting',
    message: '',
    step: null,
    total: null,
    steps: 0,
    filled: 0,
    ai: 0,
    fixed: 0,
    left: [],
    problems: [],
    final: false,
    lines: [],
    startedAt: Date.now(),
    finishedAt: null,
    controller: new AbortController(),
  };
  runs.set(tabId, run);
  // The page it was for: a panel open on the tab doesn't say of the next application what was left on this one.
  api.tabs.get(tabId).then(
    (tab) => (run.page = tab.url),
    () => {},
  );
  reportRun(tabId, run);
  return run;
}

/**
 * A run is over. `patch.code` says why in a word (lib/night.js WORDS has them all), for what shows it in words of its own:
 * Tonight's list.
 */
function finishRun(tabId, run, state, message, patch) {
  if (run.state !== 'running') return reportRun(tabId, run);
  const view = reportRun(tabId, run, { ...patch, state, message, stage: 'done', finishedAt: Date.now() });
  if (runs.get(tabId) === run) night.ended(tabId, view).catch(() => {});
  return view;
}

/** The latest run in a tab (this worker's, else the one kept from before it restarted), or null. */
async function runStatus(tabId) {
  const run = runs.get(tabId);
  if (run) return reportView(run);
  const kept = await sessionGet(runKey(tabId), null);
  if (!kept || kept.state !== 'running') return kept;
  // Kept as running, but this worker never started it: the one that did was stopped in the middle.
  const view = {
    ...kept,
    state: 'error',
    stage: 'done',
    finishedAt: Date.now(),
    message: 'Stopped: JobToFill was restarted in the middle. What’s filled in stays: carry on yourself.',
  };
  await sessionArea()
    .set({ [runKey(tabId)]: view })
    .catch(() => {});
  return view;
}
/** A run as the popup and session storage see it: no controller, and no field values in its problems. */
function reportView(run) {
  const view = { ...run };
  delete view.controller;
  delete view.done;
  if (Array.isArray(view.problems)) view.problems = view.problems.map(({ value, ai, ...it }) => it);
  return view;
}

/** `promise`, or `fallback` once `ms` have passed or `signal` aborts: no call into a page holds a run up for ever. */
function within(promise, ms, signal, fallback = []) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    const done = (v) => {
      clearTimeout(timer);
      resolve(v);
    };
    Promise.resolve(promise).then(done, () => done(fallback));
    if (signal) signal.addEventListener('abort', () => done(fallback), { once: true });
  });
}

// Why a field is left for you, by what the page said about it (content/main.js problems).
const LEFT_WHY = {
  typed: 'you typed this yourself: JobToFill leaves it as it is',
  there: 'it was on the page already: JobToFill leaves it as it is',
  upload: 'an upload the page turned down',
  unsent: 'the page couldn’t take the file: attach it yourself',
  sending: 'still being uploaded: wait until the page has it before you send',
  nofile: 'your profile has no file for it: add one in Settings, or attach it here',
  attach: 'a file JobToFill hasn’t got: attach it yourself',
  secret: 'a password or card detail',
  consent: 'a declaration for you to confirm',
  kept: 'a question JobToFill leaves to you (Settings › Cover letters & AI › Questions the AI may also answer)',
  unknown: 'nothing in your profile or CV answers it',
  ai: 'the AI couldn’t answer it from your profile and CV',
  fill: 'your profile has no answer the page takes',
  rules: 'none of the ways of writing your answer was taken',
  waiting: 'JobToFill wrote it the way the page asks, but the page still says so: check it',
  attached: 'the file is in, but the page still says so: check it',
  optin: 'an opt-in (talent pool, keeping your data, marketing): always yours',
  human: 'the page’s check that you’re a person: yours to answer',
  places: 'the job is in several countries, and your answer isn’t the same for all: answer for the one you want',
  elsewhere: 'a notice for applicants who live somewhere else',
  applications: 'a statement about your other applications there: yours to make',
  dates: 'which of their dates suit you: yours to choose',
  people: 'whether you know someone there, or your family does: yours to say',
  before: 'your log has an application of yours there, but not what this asks: yours to say',
  alike: 'you applied to a firm of a like name, which may be one of theirs: yours to say',
  pressed: 'you pressed Submit there before, but JobToFill didn’t see it go through: yours to say',
  defence: 'whether you would work on defence projects: yours to say',
  commute: 'whether you could travel there each day: yours to say',
  start: 'you have no notice to give, but your start date is a while away: say what the form should know',
  after: 'when you could start the job after this one: yours to say',
  role: 'which of their jobs you want: the page doesn’t say clearly enough',
  edu: 'it takes only an address with another ending than yours (“.edu”, say)',
  legal: 'job forms get your legal name: type the name you go by if you want them to use it',
  grade: 'grades are never converted from one system to another: write it as the form asks',
  nomatch: 'its list hasn’t got your answer: choose the nearest yourself',
  untrue: 'none of its choices is true of you, by what your profile says: check before you choose one',
  half: 'JobToFill couldn’t find yours in its list: choose the nearest, or remove this entry, which JobToFill added',
  missing: 'your profile has nothing for it: add it in Settings, or type it in',
  digits: 'the box takes only a number, and your profile’s answer isn’t one: write it as the form asks',
  nodegree: 'your profile has no degree or school at that level: leave it, or add yours in Settings',
  degree: 'it asks about a degree your profile hasn’t got, and the page wants an answer: the choice is yours',
  referee: 'about somebody else, whose details your profile hasn’t got: type them in',
  either: 'two boxes, one of them to tick: the choice is yours',
  short: 'the form asks for more choices than it has: choose the rest yourself',
  long: 'your cover letter is longer than the box takes: shorten it and paste it in',
  emptied: 'JobToFill filled it, and the page keeps emptying it: type it in yourself',
  swept: 'the page emptied it when you chose or pressed something else: answer it again',
  folded: 'a folded section with questions the page requires: open it and press Fill again',
  lost: 'the page emptied it, and JobToFill couldn’t put your answer back: type it in yourself',
  noai: 'yours to answer: no AI answers questions here (Settings › Cover letters & AI)',
  coming: 'waiting for the one being written for this job: it goes in when it’s ready',
  apart: 'it asks for your cover letter in the same file, and only your CV is in it: put the two in one file yourself',
  choice: 'left for you, as the one for this job couldn’t be written: try again, or attach your own',
  whose: 'this page doesn’t say whether it is the application JobToFill wrote it for: choose which goes in',
};

// What the page itself says of a box (content/main.js problems), rather than a word of ours for how it stands.
const boxSays = (it) =>
  /^(turned down|unfinished|emptied|folded|marked invalid|The box kept nothing of .*)$|\brequired\b|^please (fill|complete)\b/i.test(
    it.message || '',
  )
    ? ''
    : util.cleanLabel(it.message, 120);

/** The field a problem is about, as a person reads it. */
const problemName = (it) => util.shortName(it.question || it.label || 'a field', 80);

/**
 * Check the page and put right what it still wants, a few rounds at most: the rules first (a fill for what they have
 * an answer to, the value written again the way the page's message asks), then the AI for the questions it may answer,
 * told what the page said and what it turned down. `fill()` makes the rules' fill (its options are the caller's);
 * `refused`: the step was just sent and turned down, so each message now is the page's verdict on what is there.
 * `elsewhere()`: whether the tab shows another page by now, asked before anything is read or put in ({ moved: true }
 * then); `cvLeft`: list the CV's box where it is left for the one written for this job, starred or not.
 * Returns { fixed, right (of those, the ones the page doesn't complain of still), items (what is still wrong, with who
 * could put it right), errors (the page's banners), left, gone (the form isn't there any more: { said, the page's words
 * for why }), veiled (most of it is still kept out of sight), notes (what a fill of the page said that is still so: a
 * date it has no way to take) }.
 */
async function checkAndFix(
  tabId,
  { hosts = [], ai = false, noai = LEFT_WHY.noai, run = null, refused = false, fill = null, elsewhere, cvLeft } = {},
) {
  const { profile, settings } = await store.getActive();
  const sourceTab = ai && (await api.tabs.get(tabId).catch(() => null));
  const s = { ...settings, consents: true };
  const since = run ? run.startedAt : 0;
  const signal = run ? run.controller.signal : null;
  const { held } = cvLeft ? await cvLeftFor(tabId, profile.id) : {};
  const look = (fix, fresh) =>
    within(
      callFrames(tabId, 'problems', [
        { profile, settings: s, fix, refused: fresh, since, held, applicationHosts: hosts },
      ]),
      60e3,
      signal,
    );
  const asked = new Set();
  // The AI's written answers on this page its own fact-check couldn't stand behind ("check this is true: …").
  const unsure = [];
  const noteUnsure = (out) => {
    for (const it of (out && out.items) || [])
      if (it.filled && (it.warnings || []).some((w) => /^check this is true/.test(w))) unsure.push(it.question);
  };
  // Why the AI left a question (the fill's run, then the check's own): "diversity question: yours…", "not in the
  // material". Keyed by the question's words.
  const reasons = new Map();
  const keyOf = (q) => util.normalize(q).slice(0, 120);
  const noteSkipped = (out) => {
    for (const x of (out && out.skipped) || [])
      if (x.question && x.reason) reasons.set(keyOf(x.question), { reason: x.reason, withheld: !!x.withheld });
  };
  noteSkipped(aiRuns.get(tabId));
  const moved = async () => !!elsewhere && (await elsewhere());
  const nothing = (why) => ({
    fixed,
    right: fixed,
    items: [],
    errors: [],
    left: [],
    waiting: [],
    notes: [],
    unsure,
    ...why,
  });
  let fixed = 0;
  // Filled again (the page's wants, and how many a fill put in) or answered by this check: what still stands in the end
  // was not put right.
  const tried = new Set();
  let refilled = { items: [], filled: 0 };
  const which = (it) => `${it.frameId}|${it.type || ''}|${it.question}`;
  let stands = null;
  for (let round = 0; round < CHECK_ROUNDS; round++) {
    if (run && run.controller.signal.aborted) break;
    if (await moved()) return nothing({ moved: true });
    const frames = await look(true, refused && round === 0);
    // Undo pressed since this check began: what it put back stays put back.
    if (frames.some((f) => f.undone)) return nothing({ undone: true });
    if (signal && signal.aborted) break;
    const items = frames.flatMap((f) => (f.items || []).map((it) => ({ ...it, frameId: f.frameId })));
    const rewrote = frames.reduce((n, f) => n + (f.rewrote || 0), 0);
    fixed += rewrote;
    const fills = items.filter((it) => it.fix === 'fill');
    // (A follow-up by the question it goes with too: “If yes, please explain” is another one under another.)
    const key = (it) => [it.frameId, it.question, it.message, it.value, answers.goesWith(it.ai)].join('|');
    const toAi = ai ? items.filter((it) => it.fix === 'ai' && it.ai && !asked.has(key(it))) : [];
    const filling = fills.length && fill && round === 0;
    if (!filling && !toAi.length && !rewrote) {
      // Nothing was done about it, so there is nothing to look at again: this is how the page stands.
      stands = frames;
      break;
    }
    if (await moved()) return nothing({ moved: true });
    if (filling) {
      if (run) reportRun(tabId, run, { stage: 'fixing', message: 'putting in what your profile answers…' });
      const r = await fill().catch(() => null);
      fixed += (r && r.filled) || 0;
      refilled = { items: fills.map(which), filled: (r && r.filled) || 0 };
      // Whether an upload went is only known a moment later (Pinpoint's "Upload failed. Please try again.").
      if (r && uploadedIn(r)) await sleep(UPLOAD_TAKES);
    }
    if (toAi.length) {
      toAi.forEach((it) => asked.add(key(it)));
      if (run)
        reportRun(tabId, run, {
          stage: 'fixing',
          message: `asking the AI about ${plural(toAi.length, 'field')} the page still wants…`,
        });
      if (signal && signal.aborted) break;
      if (await moved()) return nothing({ moved: true });
      const out = await answerWithAi(
        tabId,
        toAi.map((it) => ({ ...it.ai, frameId: it.frameId })),
        { fix: true, source: { url: sourceTab?.url, profile, settings } },
      );
      noteSkipped(out);
      noteUnsure(out);
      fixed += (out && out.filled) || 0;
      const took = new Set(((out && out.items) || []).flatMap((x) => (x.filled ? x.id : [])));
      toAi.forEach((it) => took.has(it.ai.id) && tried.add(which(it)));
      if (run) run.ai += (out && out.filled) || 0;
    }
  }
  if (await moved()) return nothing({ moved: true });
  let frames = stands || (await look(false, false));
  // The form is gone and nothing took its place: given a while to be drawn again (a site that reads your CV takes the
  // form away meanwhile), then said. An empty page wants nothing, which isn't the same as having everything.
  for (
    let waited = 0;
    frames.length && !frames.some((f) => f.stands || f.error) && waited < GONE_WAIT;
    waited += 1000
  ) {
    if (signal && signal.aborted) break;
    await sleep(1000);
    if (await moved()) return nothing({ moved: true });
    frames = await look(false, false);
  }
  const gone = frames.length > 0 &&
    !frames.some((f) => f.stands || f.error) && { said: frames.map((f) => f.said).find(Boolean) };
  let items = frames.flatMap((f) => (f.items || []).map((it) => ({ ...it, frameId: f.frameId })));
  const uploads = items.some((it) => desks.DOCS.includes(it.type) || it.kind === 'file')
    ? await uploadsLeft(tabId, profile.id)
    : null;
  // (Written since the check began: on its way in, and no box of the person's.)
  items = items.filter((it) => !it.held || uploads.held.includes(it.type));
  // Eurazeo's two uploads, attached again and turned down again, are left for you, not "put right". (A transcript your
  // profile hasn't got stands too, but no fill put one in: it takes nothing off a field that was put right beside it.)
  const still = new Set(items.filter((it) => it.fix !== 'waiting').map(which));
  const standing = refilled.items.filter((w) => still.has(w)).length;
  const inVain = Math.min(standing, Math.max(0, refilled.filled - (refilled.items.length - standing)));
  fixed = Math.max(0, fixed - inVain - [...tried].filter((w) => still.has(w)).length);
  const errors = [...new Set(frames.flatMap((f) => f.errors || []))];
  const said = (it) => reasons.get(keyOf(it.question || '')) || reasons.get(keyOf((it.ai && it.ai.question) || ''));
  // A file or an answer of yours the page turned down is said in its own words (“The phone number is invalid.”).
  const byPage = (it) => {
    const words = (it.fix === 'fill' || /^(rules|unsent|upload)$/.test(it.why)) && boxSays(it);
    return (
      words &&
      `the page says “${words}”${desks.DOCS.includes(it.type) || it.kind === 'file' ? ': attach it yourself' : ''}`
    );
  };
  const leftOf = (it) => {
    const why = it.fix === 'ai' && !it.why && said(it);
    const verdict = it.fix === 'waiting' && boxSays(it);
    const code = it.fix === 'fill' && uploads && uploads.none.includes(it.type) ? 'nofile' : it.why || it.fix;
    const file = it.kind === 'file' || it.type === 'file.resume';
    return {
      question: problemName(it),
      message: it.message,
      why: why
        ? why.withheld
          ? why.reason
          : `${LEFT_WHY.ai} (“${util.cleanLabel(why.reason, 80)}”)`
        : uploads && uploads.held.includes(it.type)
          ? uploads.why
          : byPage(it) ||
            (verdict && LEFT_WHY[file ? 'attached' : 'waiting'].replace('says so', `says “${verdict}”`)) ||
            LEFT_WHY[code] ||
            LEFT_WHY.unknown,
    };
  };
  // With no AI to ask, a question the AI would have answered is yours: not one "the AI couldn't answer".
  const left = items
    .filter((it) => it.fix !== 'waiting')
    .map((it) => (it.fix === 'ai' && !ai && !it.why ? { ...leftOf(it), why: noai } : leftOf(it)));
  // Written again the way the page asks, and the page still says the same: its verdict, or one it gives only when the
  // step is sent. Apply for me presses to find out; a check with no press to follow lists them.
  const waiting = items.filter((it) => it.fix === 'waiting').map(leftOf);
  // Written again, and the page says so still: none it can say it put right (Workable's “The phone number is invalid.”).
  const vain = items.reduce((n, it) => n + (it.rewrites || 0), 0);
  const right = Math.max(0, fixed - vain);
  const notes = [...new Set(frames.flatMap((f) => f.notes || []))];
  return { fixed, right, items, errors, left, waiting, unsure, gone, veiled: frames.some((f) => f.veiled), notes };
}

/**
 * The uploads every fill leaves alone on a tab's page, for the letter or CV written for its job (`held`), and why (its
 * `code`, and in words); those your profile has no file for (`none`); and what is there to put in them (`made`).
 */
async function uploadsLeft(tabId, profileId) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  const { desk, letter, unsure } = tab ? await applicationHere(tabId, tab, profileId) : {};
  const held = unsure ? desks.doubted(unsure) : desks.holds(desk, letter);
  const info = await store.docInfo(profileId);
  const none = Object.keys(fields.DEFS).filter((type) => fields.DEFS[type].file && !info[fields.DEFS[type].file]);
  const code = unsure ? 'whose' : desks.working(desk) ? 'coming' : 'choice';
  // What was written for this very job, as its boxes show it (the panel says so of what they hold).
  const made = letter && {
    ...(letter.useCv && letter.cv ? { 'file.resume': letter.cv.name } : {}),
    ...(letter.pdf ? { 'file.coverLetter': letter.pdf.name } : {}),
    ...(letter.text ? { coverLetter: letter.text } : {}),
  };
  return { held, none, code, why: LEFT_WHY[code], made: made || {} };
}

/**
 * The CV's box alone, where it is left (see uploadsLeft): an application asks for a CV whether it stars the box or not
 * (Crédit Agricole's doesn't), so that is said of it where a letter you may leave out isn't.
 */
async function cvLeftFor(tabId, profileId) {
  const { held, code } = await uploadsLeft(tabId, profileId);
  return { held: held.filter((type) => type === 'file.resume'), code };
}

/** A list of fields, as a sentence: “A”, “B”, “C” and 2 more. */
function fieldList(left, max = 3) {
  return util.sayList([...new Set(left.map((x) => `“${x.question}”`))], max);
}

/** Why a list of fields is left for you, where one reason is all of theirs (else the popup gives each its own). */
const whyLeft = (left) => (left.length && left.every((x) => x.why === left[0].why) ? left[0].why : '');

/** What a run's check found, as lines for the page and the popup. */
function checkLines(check) {
  if (!check.left.length) return [];
  const why = whyLeft(check.left);
  return [`Left for you: ${fieldList(check.left)}.`, ...(why ? [`(${why})`] : [])];
}

/** What a check left, less the CV's box: its card says that beside it (“The CV box is left for you: …”). */
function besidesCv({ left, items }) {
  const cv = items.filter((it) => it.type === 'file.resume').map(problemName);
  return left.filter((x) => ![LEFT_WHY.choice, LEFT_WHY.whose].includes(x.why) || !cv.includes(x.question));
}

// How long a form that has gone is waited for before it is said to have, and how long a page has to take an upload in
// before the form counts as standing: a site whose upload fails draws its error a moment later.
const GONE_WAIT = 8000;
const UPLOAD_TAKES = 2500;

/** Did a fill put a document into an upload? */
const uploadedIn = (summary) => Object.entries(summary.docs || {}).some(([t, s]) => /^file/.test(t) && s === 'filled');

/**
 * What to say of a page with no form on it any more: “Sorry, an unknown error occurred”. `filled`: whether anything went
 * in before it went (Cargill's careers page: nothing had).
 */
const goneText = ({ said }, button, filled) =>
  said
    ? `The form is gone: the page says “${said}”. Reload the page, then press ${button} again.`
    : !filled
      ? `There’s no form on this page now. Open the application itself, then press ${button} there.`
      : `The form JobToFill filled is no longer on this page. If you didn’t move on from it yourself, reload the page and press ${button} again.`;

/** What to say of a page that has drawn its form and still keeps most of it out of sight. */
const veiledText = (button) =>
  `The page hasn’t shown the rest of its form yet, so it isn’t filled in. Once you can see it, press ${button} again.`;

/**
 * The check after Fill this page or Quick apply: once the AI's answers are in (`settle`), the page is checked and what
 * it still wants put right. Runs in the background; its run says how it went. Returns the run. `url`: the page that was
 * filled: one opened in the tab since (while the AI answered) was not asked to be, and nothing is put in there. `noai`:
 * why no AI answers here, where the employer rules it out; `filled`: how many boxes the fill put something in. `intro`
 * and `card(tabId, check)`: what its toast says before and after what is left, as it takes the place of the fill's own
 * (`kept`: a card that says nothing of the CV's box).
 */
function checkAfter(
  tabId,
  kind,
  { settle, url, hosts, ai, noai, filled, uploaded = false, sent = [], intro = 'Checked the page.', card = openCard },
) {
  if (pilots.has(tabId)) return null;
  const run = startRun(tabId, kind);
  const taken = Date.now() + (uploaded ? UPLOAD_TAKES : 0);
  reportRun(tabId, run, { stage: 'answering', message: 'the AI is answering the questions left…' });
  const stopped = () => runs.get(tabId) !== run || run.controller.signal.aborted;
  const page = application.pageUrl(url);
  const elsewhere = async () => {
    const tab = await api.tabs.get(tabId).catch(() => null);
    return !!page && application.pageUrl(tab && (tab.pendingUrl || tab.url)) !== page;
  };
  const own = { pilot: true, ai: false, keep: true, since: run.startedAt };
  run.done = (async () => {
    if (settle) await settle();
    if (stopped()) return finishRun(tabId, run, 'stopped', 'Stopped before checking the page.', { code: 'stopped' });
    reportRun(tabId, run, { stage: 'checking', message: 'checking the page…' });
    await sleep(Math.max(0, taken - Date.now()));
    const check = await checkAndFix(tabId, {
      hosts,
      ai,
      noai,
      run,
      elsewhere,
      cvLeft: true,
      // Never over what you typed since you pressed, whatever Overwrite says.
      fill: () => fillTab(tabId, { ...own, applicationHosts: hosts, page, hold: sent }),
    });
    if (check.moved) return finishRun(tabId, run, 'stopped', 'The page changed: press Fill here.', { code: 'other' });
    if (check.undone) return finishRun(tabId, run, 'stopped', 'Undone: the check stopped there.', { code: 'undone' });
    if (stopped()) return finishRun(tabId, run, 'stopped', 'Stopped.', { code: 'stopped' });
    if (check.gone) {
      const said = goneText(check.gone, kind === 'quick' ? 'Fill + letter & CV' : 'Fill', filled);
      if ((await store.getActive()).settings.toast !== false) await showToast(tabId, said, { duration: 30000 });
      return finishRun(tabId, run, 'stopped', said, { code: 'errors', about: check.gone.said || '' });
    }
    if (check.veiled) {
      const said = veiledText(kind === 'quick' ? 'Fill + letter & CV' : 'Fill');
      if ((await store.getActive()).settings.toast !== false) await showToast(tabId, said, { duration: 30000 });
      return finishRun(tabId, run, 'stopped', said, { code: 'other', left: check.left });
    }
    const left = [...check.left, ...check.waiting];
    const fixed = check.right ? `Put right ${plural(check.right, 'field')} the page still wanted. ` : '';
    // All in is not all right: a school its list guessed, another firm's name in “Why us?” (lib/lastlook.js).
    const wrong = left.length ? '' : await lastLook.line(tabId).catch(() => '');
    // (Its notice takes the place of the fill's own: Workable's calendar without your degree's end was said there alone.)
    const saying = (list) => `${fixed}${checkLines({ left: list }).join(' ')}`;
    const said = left.length ? saying(left) : `${fixed}${wrong || 'Everything the page asks for is in.'}`;
    const message = [said, ...check.notes].join(' ');
    const { settings } = await store.getActive();
    if (settings.toast !== false && (check.fixed || left.length || wrong)) {
      // It takes the place of the fill's own: what that said of a CV left to you, and its buttons, stay.
      const last = await card(tabId, check);
      const lines = last && !last.kept && left.length ? saying(besidesCv({ left, items: check.items })) : said;
      const own = last && last.text ? [last.text] : [];
      await showToast(tabId, [`${intro} ${lines}`.trim(), ...check.notes, ...own].join('\n'), {
        duration: last ? 60000 : 15000,
        actions: last && cardActions(last.actions),
      }).catch(() => {});
    }
    return finishRun(tabId, run, left.length || wrong ? 'stopped' : 'done', message, {
      code: left.length ? 'missing' : 'ready',
      fixed: run.fixed + check.fixed,
      left,
      problems: check.items,
      notes: check.notes,
    });
  })().catch((err) => finishRun(tabId, run, 'error', String((err && err.message) || err)));
  return run;
}

/** What a toast says of boxes the page left empty, all for one reason (see pageEmptied). */
function emptiedLine(left) {
  const [names, them] = [fieldList(left), left.length > 1 ? 'them' : 'it'];
  switch (left[0].why) {
    case LEFT_WHY.swept:
      return `The page emptied ${names} when you chose or pressed something else: answer ${them} again.`;
    case LEFT_WHY.lost:
      return `The page emptied ${names}, and JobToFill couldn’t put your answer${left.length > 1 ? 's' : ''} back: type ${them} in yourself.`;
    default:
      return `The page keeps emptying ${names}: JobToFill put ${them} back twice, and now leaves ${them} to you.`;
  }
}

/**
 * Boxes a page emptied and that stay empty (content/keep.js), each by what it asks and why: { question, why }. A run
 * still going says so itself, at its last look; one that ended is put right, so its card never says a box is in that
 * isn't.
 */
async function pageEmptied(tabId, fields) {
  const left = []
    .concat(fields || [])
    .slice(0, 10)
    .filter((f) => f && ['emptied', 'swept', 'lost'].includes(f.why))
    .map((f) => ({ question: problemName(f), message: 'emptied', why: LEFT_WHY[f.why] }));
  const view = left.length ? await runStatus(tabId) : null;
  if (!left.length || (view && view.state === 'running')) return { ok: true };
  if (view) {
    const run = runs.get(tabId) || view;
    if (!runs.has(tabId)) runs.set(tabId, run);
    const all = [...(run.left || []).filter((x) => !left.some((l) => l.question === x.question)), ...left];
    const auto = run.kind === 'auto';
    const lines = [...checkLines({ left: all }), ...((!auto && run.notes) || [])].join(' ');
    reportRun(tabId, run, {
      left: all,
      code: run.code === 'ready' ? 'missing' : run.code,
      state: auto ? run.state : 'stopped',
      message: auto ? `${run.message} ${lines}` : lines,
      ...(auto ? { lines: [...(run.lines || []), lines] } : {}),
    });
    night.ended(tabId, reportView(run)).catch(() => {});
  }
  const { settings } = await store.getActive();
  if (settings.toast !== false)
    await showToast(
      tabId,
      [...new Set(left.map((x) => x.why))].map((why) => emptiedLine(left.filter((x) => x.why === why))).join(' '),
      { duration: 15000 },
    ).catch(() => {});
  return { ok: true };
}

/**
 * "Apply for me" from the popup: { ok } once it has started (it runs on in the background), { error }, or { ask } when
 * there is something to ask first (`by`: see fillTab).
 */
async function autopilot(tabId, { by = '' } = {}) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || !/^(https?|file):/.test(tab.url || '')) return { error: CANT_RUN };
  const going = () => {
    const prior = runs.get(tabId);
    return !!prior && prior.kind === 'auto' && prior.state === 'running';
  };
  if (going()) return { error: 'Apply for me is already running on this page.' };
  const first = await before.ask(tabId, 'auto', { toast: by !== 'popup' });
  if (first && first.ask) return { ask: first.ask };
  if (going()) return { ok: true }; // pressed twice while it looked
  const run = startRun(tabId, 'auto');
  run.line = (first && first.line) || '';
  run.done = pilotRun(tabId, run).catch((err) => finishRun(tabId, run, 'error', String((err && err.message) || err)));
  return { ok: true };
}

/**
 * What the steps say now: the step to work on, as advanceStep reads it; null when every frame answered and none is a
 * step of an application; { failed: true } when the look itself failed (the page was going away mid-look).
 */
async function pilotLook(tabId, profile, hosts, steps, stale, signal) {
  const states = await within(
    callFrames(tabId, 'stepState', [{ profile, applicationHosts: hosts, stale }]),
    15e3,
    signal,
  );
  const read = states.filter((s) => s && s.signature);
  if (!read.length) return { failed: true };
  const step = (s) => s.application || (steps > 0 && !s.fields);
  return (
    read.find((s) => s.application && s.next) ||
    read.find((s) => step(s) && (s.final || s.progress)) ||
    read.find((s) => s.application) ||
    null
  );
}

/**
 * After a press of a step's Next: 'moved' (another step, once it stays the same for a look), 'refused' (still the same
 * step, now with an error), 'dialog' (a dialog opened over it), 'stuck' (nothing changed) or 'gone' (the tab closed). Only the step's own frame is read. A
 * refusal is looked for first: an error under its fields can change what they say (the signature) without the step
 * changing. A banner up before the press (Workday's "Errors Found") says nothing until it has gone and come back: a
 * slow save is no refusal.
 */
async function afterPress(tabId, before, profile, hosts, signal) {
  const until = Date.now() + ADVANCE_WAIT;
  const at = (s) => (s.progress ? `${s.progress.step}/${s.progress.total}` : '');
  let last = null;
  let cleared = false;
  await sleep(800);
  while (Date.now() < until && !(signal && signal.aborted)) {
    const tab = await api.tabs.get(tabId).catch(() => null);
    if (!tab) return 'gone';
    if (tab.status !== 'loading') {
      const states = await within(callFrames(tabId, 'stepState', [{ profile, applicationHosts: hosts }]), 15e3, signal);
      const now = states.find((s) => s && s.frameId === before.frameId && s.signature);
      if (!now) {
        last = null;
        await sleep(500);
        continue;
      }
      // A dialog opened over the step, or the step now asked inside one: stop before anything touches it.
      const opened = (now.dialogs || []).some((d) => !(before.dialogs || []).includes(d));
      if (opened || (now.inDialog && !before.inDialog)) return 'dialog';
      const fresh = now.errors.some((e) => !before.errors.includes(e));
      if (before.errors.some((e) => !now.errors.includes(e))) cleared = true;
      const sameStep = at(now) === at(before) && now.fields === before.fields && now.next === before.next;
      if (now.errors.length && sameStep && (fresh || cleared)) return 'refused';
      if (now.signature !== before.signature && now.signature === last) return 'moved';
      last = now.signature;
    }
    await sleep(500);
  }
  return 'stuck';
}

/**
 * Wait until the letter and CV being written for an application are ready, or couldn't be, saying where they are:
 * its record then (null when it went). They take what they take: only a run's own end (`until`) stops the wait.
 */
async function documentsReady(desk, { until, signal, say }) {
  let now = desk;
  while (desks.working(now) && Date.now() < until && !signal.aborted) {
    say(now);
    await sleep(1000);
    now = await settledDesk(await store.getQuickRun(desk.tabId, desk.id));
  }
  return now;
}

/** Wait (ADVANCE_WAIT at most) for the tab to have finished loading, and a moment more. */
async function tabSettled(tabId, signal) {
  for (const until = Date.now() + ADVANCE_WAIT; Date.now() < until && !(signal && signal.aborted);) {
    const tab = await api.tabs.get(tabId).catch(() => null);
    if (!tab || tab.status === 'complete') break;
    await sleep(400);
  }
  await sleep(800);
}

/** The questions the AI answered whose written answer its own fact-check couldn't stand behind. */
const unsureOf = (ai) =>
  ((ai && ai.items) || [])
    .filter((it) => it.filled && (it.warnings || []).some((w) => /^check this is true/.test(w)))
    .map((it) => it.question);

/** Those questions as a line to read when a run ends: in, outlined, and yours to check. Never a reason to stop. */
function doubtLine(questions) {
  const names = [...new Set(questions.map((question) => `“${problemName({ question })}”`))];
  return `Check what the AI wrote for ${util.sayList(names, 3)}: its fact check couldn’t confirm all of it.`;
}

/** The line a run of steps ends on (or none), then the doubtLine for `questions`, if any. */
function withDoubts(line, questions) {
  return [line, questions.length ? doubtLine(questions) : ''].filter(Boolean).join(' ');
}

/** Has a tab gone from `from` to another site, or to another job's page there? `desk`: the application's record, if any. */
async function wentElsewhere(tabId, from, desk, since) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  const url = tab && (tab.pendingUrl || tab.url);
  if (!url || application.pageUrl(url) === application.pageUrl(from)) return false;
  if (hostOf(url) !== hostOf(from)) return true;
  const { posting, jobIds } = desk || {};
  const page = await jobContext(tabId).catch(() => null);
  return application.relation({ url: from, posting, jobIds }, { url, page }, since) === 'other';
}

/** Apply for me's run: see autopilot(). */
async function pilotRun(tabId, run) {
  const { profile, settings } = await store.getActive();
  const signal = run.controller.signal;
  const started = Date.now();
  pilots.set(tabId, run);
  const say = (stage, message) => reportRun(tabId, run, { stage, message });
  const where = () => (run.total ? ` (step ${run.step} of ${run.total})` : '');
  const notes = [run.line].filter(Boolean); // what there was to say before it began (lib/before.js)
  // The questions whose written answer the AI's own fact-check doubted: said when the run ends, never a stop.
  const doubted = [];
  let asksLetter = false; // a step of it had a box for a letter
  const seesLetter = (s) => {
    asksLetter = asksLetter || !!(s && (s.wantsLetter || desks.LETTER.some((type) => (s.docs || {})[type])));
  };
  /** This application's record (what is being written for it, or couldn't be) and its letter, for the page as it is now. */
  const documents = async () => {
    const tab = await api.tabs.get(tabId).catch(() => null);
    return tab ? { tab, ...(await applicationHere(tabId, tab, profile.id)) } : { desk: null, letter: null };
  };
  /** The run ends: `line` says it here, `code` in a word for what shows it elsewhere, `about` what the page or box is called. */
  const done = async (state, line, card, code, about = '') => {
    const { desk } = await documents();
    if (desks.working(desk) && desk.state !== 'wanted')
      notes.push(
        signal.aborted
          ? 'Your cover letter and tailored CV are still being written: they go into their uploads when ready (nothing else is filled or pressed), and they’re under Last quick apply.'
          : 'Your cover letter and tailored CV are still being written: they go in by themselves when ready.',
      );
    // (Said already where the step that has the uploads stopped for it.)
    else if (!card && desk && (desk.cv === 'failed' || desk.letter === 'failed')) {
      if (desks.quiet(desk)) notes.push(desks.quietNote(desk));
      else if (!desk.usual) card = deskCard(desk);
    }
    // (A letter none of its steps had a box for is no part of it: Waterfall's form asks for the CV alone.)
    const note = desk && desk.state === 'done' && (asksLetter ? desk.note : withoutLetter(desk.note, desk.letterNote));
    if (note) notes.push(note);
    // (On a list of jobs or a sign-in page, nothing was filled for this to explain.)
    if (!ready.ok && run.filled)
      notes.unshift(
        ready.reason === 'setup'
          ? 'No AI is set up (Settings › Cover letters & AI), so JobToFill filled what your profile answers and wrote no cover letter: your usual CV goes in where one is asked for.'
          : 'JobToFill may not send anything to the AI yet (Settings › Cover letters & AI), so it filled what your profile answers and wrote no cover letter: your usual CV goes in where one is asked for.',
      );
    const lines = [line.replace(/^./, (c) => c.toUpperCase()), ...notes].filter(Boolean);
    if (card && !lines[0].includes(card.text)) lines.push(card.text);
    if (run.ai) lines.push(`The AI answered ${plural(run.ai, 'question')} (dashed orange outline): read them first.`);
    if (doubted.length) lines.push(doubtLine(doubted));
    const actions = card ? cardActions(card.actions) : [];
    if (settings.toast !== false && runs.get(tabId) === run)
      await showToast(tabId, `Apply for me: ${lines.join('\n')}`, {
        duration: actions.length ? 60000 : 30000,
        actions,
      });
    const patch = { lines, card: actions.length ? { actions } : null, code, about };
    return finishRun(tabId, run, state, lines.join(' '), patch);
  };

  const ready = await aiAvailable(settings, { force: true });
  let hosts = await applicationHosts(tabId);
  // The tailored CV is coming: said on the application's record before the first fill, so that no step's upload gets the
  // usual one meanwhile (the sign-in page it starts on says nothing of a job to write for yet).
  const promise = async () => {
    const { tab, desk, letter } = await documents();
    if (!tab || desk || (letter && letter.cv)) return;
    await putDesk(newDesk(tab, profile.id, { state: 'wanted', message: '', pilot: true }));
  };
  // The letter and CV, once the page is an application (or the job's own posting): a checkout's or a sign-in's text is
  // no job to write for. Those already written for this application, or being written (Quick apply), are carried on with;
  // ones that couldn't be are tried again. `uploads`: the step has their boxes.
  let asked = false;
  const startLetters = async (uploads) => {
    if (!ready.ok || asked || signal.aborted) return;
    if (!uploads) {
      const look = await pilotLook(tabId, profile, hosts, run.steps, [], signal);
      const tab = await api.tabs.get(tabId).catch(() => null);
      const described = jobpage.ats((tab && tab.url) || '').stage === 'description';
      if (!(look && look.application) && !described) return;
    }
    asked = true;
    const { desk, letter } = await documents();
    if (desk && desk.usual) return;
    if (desks.working(desk) && desk.state !== 'wanted') {
      await store.patchQuickStatus(desk.tabId, desk.id, { pilot: true });
      return;
    }
    if (letter && !desks.missing(letter) && !(desk && desk.letter === 'failed')) return;
    // Past a sign-in the page may be the first to say which job this is: asked before its letter is paid for.
    const first = uploads ? null : await before.ask(tabId, 'auto', { toast: false, only: 'repeat' });
    if (first && first.ask) return first.ask;
    say('letters', 'writing your cover letter and tailoring your CV…');
    const q = await quickStart(tabId, { pilot: true, again: true }).catch((err) => ({
      error: String((err && err.message) || err),
    }));
    if (q.error) await quickFail(tabId, null, q.error);
  };
  if (ready.ok) await promise();
  let tries = 0;
  let refused = false;
  let stale = [];
  let flowWaits = 0;
  let lookFails = 0;
  let passes = 0;
  // What was on the page when Next was last pressed: the control, the dialogs over the step, whether the step was in one.
  let pressed = null;
  // The page it is at, and whether a press or a sign-in of its own may be taking the tab on from there. Any other move is
  // yours (another employer's form, opened while the letter was written): it fills nothing it wasn't started on.
  let at = '';
  let own = true;
  const strayed = async () => {
    if (!own && (await wentElsewhere(tabId, at, await store.getQuickStatus(tabId), started))) return true;
    at = ((await api.tabs.get(tabId).catch(() => null)) || {}).url || at;
    return false;
  };
  try {
    for (;;) {
      if (signal.aborted)
        return done('stopped', 'stopped. What’s filled in stays: carry on yourself.', null, 'stopped');
      if (await strayed())
        return done(
          'stopped',
          'the tab went to another page, so it stopped. To fill that one, press Apply for me there.',
          null,
          'other',
        );
      const led = own;
      own = false;
      if (Date.now() - started > PILOT_TOTAL)
        return done('stopped', 'stopped after 25 minutes: carry on yourself.', null, 'other');
      // The page that keeps this worker awake is a new one after each step (and the AI's runs let go of it).
      await within(callFrames(tabId, 'hold', [PILOT_TOTAL], [0]), 15e3, signal);
      say('reading', `reading the page${where()}…`);
      await within(callFrames(tabId, 'sweep'), 30e3, signal);
      if (signal.aborted) continue;
      // A list of jobs, or a job's description with no application on it (Brevan Howard's posting, whose only form is
      // "Sign up to receive job alerts"): nothing there is the application's, so nothing is filled.
      if (!run.steps) {
        const nowhere = await nowhereIn(tabId, { profile, hosts, signal }).catch(() => '');
        const tab = await api.tabs.get(tabId).catch(() => null);
        const described = jobpage.ats((tab && tab.url) || '').stage === 'description';
        if (nowhere || (described && (await pilotLook(tabId, profile, hosts, 0, [], signal)) === null)) {
          const { says, apply } = await nowhereSaid(tabId, nowhere || 'job', 'Apply for me');
          reportRun(tabId, run, { apply });
          return done('stopped', says, null, 'noform', nowhere || 'job');
        }
      }
      const ask = await startLetters();
      if (signal.aborted) continue;
      if (ask) return done('stopped', ask.text, ask, 'asks', ask.text);
      say('filling', `filling in your details${where()}…`);
      // Only the first fill may write over what is there (Settings › Overwrite): later ones never touch what you typed.
      const summary = await fillTab(tabId, {
        pilot: true,
        consents: true,
        flow: true,
        forceAi: true,
        waitAi: ready.ok,
        ai: ready.ok ? undefined : false,
        keep: passes++ > 0,
        signal,
        applicationHosts: hosts,
        onward: run.steps > 0,
      });
      seesLetter(summary);
      if (signal.aborted) continue;
      // Past the sign-in, the page says which job this is, or that it has your application already.
      if (summary.ask) return done('stopped', summary.ask.text, summary.ask, 'asks', summary.ask.text);
      if (summary.error) {
        // The page was going away under the fill (a step saving, a redirect): it is read again once it has loaded.
        own = led;
        if (lookFails++ < 2) {
          await tabSettled(tabId, signal);
          continue;
        }
        return done('error', summary.error, null, 'error');
      }
      run.filled += summary.filled || 0;
      run.ai += (summary.ai && summary.ai.filled) || 0;
      hosts = await applicationHosts(tabId, hosts);
      // A sign-in or sign-up page: the account flow (Settings › Sign in and create job-portal accounts for me) acts,
      // and the application is carried on with once it is there; one it can't get through is yours.
      const account = summary.account || { lines: [], clicked: [] };
      if (account.clicked && account.clicked.length) own = true;
      if ((await getFlow(tabId)) && flowWaits < 8) {
        // Signing in or creating the account is under way (a click, an emailed code): carried on once it's done.
        flowWaits++;
        own = true;
        say('account', account.lines[0] || 'signing you in…');
        for (const until = Date.now() + 90e3; Date.now() < until && !signal.aborted;) {
          await sleep(1500);
          if (!(await getFlow(tabId))) break;
        }
        await sleep(1500);
        continue;
      }
      if (account.lines && account.lines.length && !summary.jobContext && !/^Signed in/.test(account.lines[0]))
        return done('stopped', account.lines.join(' '), null, 'signin');
      // The letter and CV go into this step's uploads: it waits for them (they may be ready already: the fill held the
      // uploads while they were still being written).
      let uploads = uploadedIn(summary);
      // What to choose where the CV for this job couldn't be written: it stops there, once the rest of the step is seen to.
      let choose = null;
      if (summary.held) {
        await startLetters(true);
        const { desk, unsure } = await documents();
        if (desks.working(desk)) {
          const at = await pilotLook(tabId, profile, hosts, run.steps, stale, signal);
          if (at && at.progress && at.progress.total)
            reportRun(tabId, run, { step: at.progress.step, total: at.progress.total });
        }
        const now = await documentsReady(desk, {
          until: started + PILOT_TOTAL,
          signal,
          say: (d) =>
            say(
              'letters',
              d.state === 'queued'
                ? `your cover letter and tailored CV are next in the queue${where()}…`
                : `waiting for your cover letter and tailored CV to go in${where()}… (${d.message.replace(/[….]+$/, '')})`,
            ),
        });
        if (signal.aborted || desks.working(now) || (await strayed())) continue;
        const replace = [
          ...(now && now.letter === 'ready' ? desks.LETTER : []),
          ...(now && now.cv === 'ready' ? ['file.resume'] : []),
        ];
        const put = await fillTab(tabId, {
          pilot: true,
          consents: true,
          ai: false,
          keep: true,
          signal,
          ...(replace.length ? { replace } : {}),
          applicationHosts: hosts,
        });
        run.filled += (put && put.filled) || 0;
        seesLetter(put);
        uploads = uploads || uploadedIn(put || {});
        // Nobody can tell whether the tailored CV is this page's, or it couldn't be written: what goes in is yours to say.
        if (unsure || (now && now.cv === 'failed' && !now.usual)) {
          choose = unsure ? desks.heldNote(unsure, true) : deskCard(now);
        }
        if (now && now.usual) notes.push(`Your usual CV went in, as this employer asks for your own words.`);
      }
      if (signal.aborted) continue;
      say('checking', `checking the page${where()}…`);
      if (uploads) await sleep(UPLOAD_TAKES);
      const check = await checkAndFix(tabId, {
        hosts,
        ai: ready.ok,
        run,
        refused,
        elsewhere: strayed,
        fill: () =>
          fillTab(tabId, { pilot: true, consents: true, ai: false, keep: true, signal, applicationHosts: hosts }),
      });
      if (check.undone) return done('stopped', 'undone: Apply for me stopped there.', null, 'undone');
      if (signal.aborted || check.moved) continue;
      if (check.gone && summary.detected)
        return done('stopped', goneText(check.gone, 'Apply for me', run.filled), null, 'errors', check.gone.said || '');
      if (check.veiled) return done('stopped', veiledText('Apply for me'), null, 'other');
      refused = false;
      run.fixed += check.fixed;
      doubted.push(...unsureOf(summary.ai), ...(check.unsure || []));
      reportRun(tabId, run, { left: check.left, problems: check.items });
      for (const note of check.notes) if (!notes.includes(note)) notes.push(note);
      if (choose) {
        const others = check.left.filter((x) => ![LEFT_WHY.choice, LEFT_WHY.whose].includes(x.why));
        const also = others.length ? ` Also left for you: ${fieldList(others)}.` : '';
        const box = choose.actions.includes('letterHere') ? 'cover letter' : 'CV';
        const why = choose.actions.some((a) => /here$/i.test(a)) ? LEFT_WHY.whose : LEFT_WHY.choice;
        reportRun(tabId, run, { left: [{ question: box.replace(/^c/, 'C'), why }, ...others] });
        const line = `stopped at the ${box}${where()}. ${choose.text}${also}`;
        return done('stopped', line, choose, 'documents', choose.text);
      }
      const page = await pilotLook(tabId, profile, hosts, run.steps, stale, signal);
      if (page && page.failed) {
        if (lookFails++ < 3) {
          await tabSettled(tabId, signal);
          continue;
        }
        return done(
          'stopped',
          `the page kept changing while JobToFill read it${where()}: carry on yourself.`,
          null,
          'other',
        );
      }
      lookFails = 0;
      if (!page) {
        const [acct] = await within(callFrames(tabId, 'accountState', [{ profile }], [0]), 15e3, signal);
        if (acct && /^(login|signup|verify|chooser)$/.test(acct.kind || ''))
          return done(
            'stopped',
            'this is a sign-in page: sign in (or create your account), then press Apply for me again on the application.',
            null,
            'signin',
          );
        if (!summary.detected && !run.steps)
          return done(
            'stopped',
            'there’s no application form on this page: open the application itself, then press Apply for me again.',
            null,
            'noform',
          );
        return done(
          check.left.length ? 'stopped' : 'done',
          check.left.length
            ? checkLines(check).join(' ')
            : 'everything on this page is filled in. Check it, then submit it yourself.',
          null,
          check.left.length ? 'missing' : 'ready',
        );
      }
      const p = page.progress;
      if (p && p.total) reportRun(tabId, run, { step: p.step, total: p.total });
      // A dialog the last press opened ("You're about to submit your application. [Cancel] [Continue]", "Are you
      // sure?"), or a step now asked inside one: never answered for you.
      if (pressed) {
        const opened = (page.dialogs || []).filter((d) => !pressed.dialogs.includes(d));
        if (opened.length || (page.inDialog && !pressed.inDialog))
          return done(
            'stopped',
            `the page opened “${util.cleanLabel(opened[0] || page.inDialog, 90)}”${where()}: answer it yourself (JobToFill never does), then press Apply for me again.`,
            null,
            'dialog',
            opened[0] || page.inDialog,
          );
      }
      const left = check.left;
      if (page.final) {
        run.final = true;
        const wrong = await lastLook.line(tabId).catch(() => '');
        if (wrong) notes.push(wrong);
        // All in, but not all right: never "ready" beside "looks wrong".
        if (wrong && !left.length)
          return done(
            'stopped',
            `everything the page asks for is in${where()}, but something looks wrong. Put it right, then press Submit yourself.`,
            null,
            'ready',
          );
        if (left.length)
          return done(
            'stopped',
            `${run.steps || run.total ? `this is the last step${where()}, but the page still wants` : 'the form still wants'} ${fieldList(left)}${whyLeft(left) && `: ${whyLeft(left)}`}. Fill ${left.length === 1 ? 'it' : 'them'} in, then submit it yourself.`,
            null,
            'missing',
          );
        const waiting = check.items.filter((it) => it.fix === 'waiting');
        return done(
          'done',
          `ready to submit${where()}: every ${run.steps ? 'step is' : 'field the page asks for is'} filled in and the page shows no errors${waiting.length ? ` (it hasn’t yet said whether it takes ${fieldList(waiting)})` : ''}. Check your application, then press Submit yourself.`,
          null,
          'ready',
        );
      }
      if (!page.next)
        return done(
          left.length ? 'stopped' : 'done',
          left.length
            ? checkLines(check).join(' ')
            : 'everything on this page is filled in. Check it, then submit it yourself.',
          null,
          left.length ? 'missing' : 'ready',
        );
      if (page.blockers.some((b) => b.kind === 'captcha'))
        return done('stopped', 'complete the “I’m not a robot” check, then press Apply for me again.', null, 'captcha');
      const terms = page.blockers.filter((b) => b.kind === 'terms');
      if (terms.length) {
        const boxes = joinList(terms.map((b) => `“${b.label}”`));
        return done('stopped', `tick ${boxes} yourself, then press Apply for me again.`, null, 'terms', boxes);
      }
      const missing = page.blockers.filter((b) => b.kind === 'missing');
      if (missing.length) {
        const named = left.length ? left : missing.map((b) => ({ question: b.label, why: LEFT_WHY.unknown }));
        reportRun(tabId, run, { left: named });
        return done(
          'stopped',
          `fill in ${fieldList(named)}${where()}${whyLeft(named) && ` (${whyLeft(named)})`}, then press Apply for me again.`,
          null,
          'missing',
        );
      }
      // A banner on the step counts as answered only once something answered it: this step pressed and turned down, or
      // a field put right since.
      const real = page.errors.filter((e) => !stale.includes(e));
      const answeredSince = tries > 0 || check.fixed > 0 || (check.waiting || []).length > 0;
      if (real.length && (left.length || !answeredSince))
        return done(
          'stopped',
          left.length
            ? `the page says “${real[0]}”${where()}: ${fieldList(left)} ${left.length === 1 ? 'is' : 'are'} yours to put right${whyLeft(left) && ` (${whyLeft(left)})`}. Then press Apply for me again.`
            : `the page says “${real[0]}”${where()}: fix that, then press Apply for me again.`,
          null,
          left.length ? 'missing' : 'errors',
          real[0],
        );
      if (run.steps >= PILOT_STEPS)
        return done('stopped', `stopped after ${PILOT_STEPS} steps: carry on yourself.`, null, 'other');
      // Pressed again only as the same control: what the step offers now isn't what was pressed (a dialog's own
      // "Continue", another button) is yours to judge.
      if (tries > 0 && pressed && page.next !== pressed.next)
        return done(
          'stopped',
          `the page now offers “${page.next}” where it offered “${pressed.next}”${where()}: carry on yourself.`,
          null,
          'other',
        );
      // Stopped meanwhile (a fill or the AI's answers were under way), or gone elsewhere: nothing more is pressed.
      if (signal.aborted || (await strayed())) continue;
      // Press the step's own Next: banners already answered by the fixes above don't hold it back.
      stale = page.errors;
      pressed = { next: page.next, dialogs: page.dialogs || [], inDialog: !!page.inDialog };
      own = true;
      say('next', `pressing “${page.next}”${where()}…`);
      const [res] = await within(
        callFrames(tabId, 'advance', [page.next, { profile, applicationHosts: hosts, stale }], [page.frameId]),
        15e3,
        signal,
      );
      if (signal.aborted) continue;
      if (!res || !res.clicked)
        return done(
          'stopped',
          `JobToFill couldn’t press “${page.next}”${res && res.refused ? ` (${res.refused})` : ''}: carry on yourself.`,
          null,
          'other',
        );
      const moved = await afterPress(tabId, page, profile, hosts, signal);
      if (moved === 'gone')
        return finishRun(tabId, run, 'error', 'The application tab was closed.', { code: 'closed' });
      if (moved === 'dialog') {
        const now = await pilotLook(tabId, profile, hosts, run.steps, [], signal);
        const opened = ((now && now.dialogs) || []).filter((d) => !pressed.dialogs.includes(d));
        const words = opened[0] || (now && now.inDialog) || '';
        return done(
          'stopped',
          `the page opened ${words ? `“${util.cleanLabel(words, 90)}”` : 'a dialog'} after “${page.next}”${where()}: answer it yourself (JobToFill never does), then press Apply for me again.`,
          null,
          'dialog',
          words,
        );
      }
      if (moved === 'moved') {
        run.steps++;
        tries = 0;
        stale = [];
        reportRun(tabId, run, { steps: run.steps });
        continue;
      }
      tries++;
      refused = true;
      if (tries >= PILOT_TRIES) {
        const now = await pilotLook(tabId, profile, hosts, run.steps, [], signal);
        const says =
          now && !now.failed && now.errors.length
            ? `the page still says “${now.errors[0]}”`
            : `the page doesn’t move on after “${page.next}”`;
        return done(
          'stopped',
          `${says}${where()}. Check that step, then press Apply for me again.`,
          null,
          'errors',
          (now && !now.failed && now.errors[0]) || '',
        );
      }
      say('fixing', `the page turned the step down${where()}: reading what it says…`);
    }
  } finally {
    // (Started again while this one was stopping: the marks on the tab are the new run's.)
    if (pilots.get(tabId) === run) {
      pilots.delete(tabId);
      // Only promised, never started (it ended on a sign-in page): nothing waits for it any more.
      const left = await store.getQuickStatus(tabId).catch(() => null);
      if (left && left.state === 'wanted') await store.removeQuickStatus(tabId).catch(() => {});
      // Stopped: a sign-in the run started goes no further either.
      if (signal.aborted) {
        clearTimeout(flowTimers.get(tabId));
        flowTimers.delete(tabId);
        endFlow(tabId).catch(() => {});
      }
      callFrames(tabId, 'release', [], [0]).catch(() => {});
    }
  }
}

/**
 * A content script asks for the code (or verify link) a page is waiting for. Only a code from an email
 * that clearly comes from this site is handed over; one from an unrecognised sender is only offered
 * ("Use it"), never filled by itself. Codes go to secure pages only.
 */
async function otpFor(msg, sender) {
  const config = await otpReady();
  if (!config) return { stop: true };
  let url;
  try {
    url = new URL(sender.url);
  } catch (err) {
    return { stop: true };
  }
  if (!isSecureUrl(url)) return { stop: true };
  const settings = store.otpSettings(await store.getSettings());
  if (msg.kind === 'link' && (settings.links === false || sender.frameId !== 0)) return { stop: true };
  // A framed form shares the top page's trust only when it is the same site (or the same tracking
  // system): an ad or widget frame on careers.acme.com doesn't get Acme's code. Whole addresses, as some tracking
  // systems name the employer only in the path (Oracle's /sites/BNY-Careers/).
  const top = hostOf(sender.tab && sender.tab.url);
  const hosts = [url.href];
  if (top && top !== url.hostname && sameSite(url.hostname, top)) hosts.push(sender.tab.url);
  const since = Math.max(Number(msg.since) || 0, Date.now() - 30 * 60e3);
  let list;
  try {
    list = await recentMail(config, since);
  } catch (err) {
    return { error: err.message, fatal: ['key', 'grant', 'setup'].includes(err.code) };
  }
  const want =
    msg.want && typeof msg.want === 'object' ? { length: +msg.want.length || 0, numeric: !!msg.want.numeric } : {};
  const found = otp.pick(list, {
    kind: msg.kind === 'link' ? 'link' : 'code',
    hosts,
    since,
    want,
    used: await sessionGet('otpUsed', []),
  });
  if (!found) return { waiting: true };
  const from = found.from || 'your inbox';

  if (msg.kind === 'link') {
    if (found.relevance !== 'strong') return { waiting: true };
    await markUsed(found.id);
    const tab = sender.tab || {};
    const opened = await api.tabs.create({
      url: found.link,
      active: false,
      index: tab.index != null ? tab.index + 1 : undefined,
      openerTabId: tab.id,
    });
    // Creating an account for you: once the link has done its work, sign in where the account was made.
    const flow = await getFlow(tab.id);
    if (flow && flow.stage === 'verify-email') {
      flow.stage = 'link-opened';
      flow.linkOpened = true;
      await putFlow(flow);
      afterVerifyLink(tab.id, opened && opened.id).catch(() => {});
    }
    return { opened: true, from };
  }
  if (found.relevance === 'strong') {
    await markUsed(found.id);
    return { code: found.code, from, subject: found.subject };
  }
  // Not obviously from this site: offer it, and keep the code here until the person says yes.
  const token = util.uid();
  const claims = (await sessionGet('otpClaims', {})) || {};
  for (const [k, c] of Object.entries(claims)) if (c.expires < Date.now()) delete claims[k];
  claims[token] = {
    code: found.code,
    id: found.id,
    tabId: sender.tab && sender.tab.id,
    expires: Date.now() + 5 * 60e3,
  };
  await sessionArea().set({ otpClaims: claims });
  return { suggest: token, from, subject: found.subject };
}

async function otpClaim(msg, sender) {
  const claims = (await sessionGet('otpClaims', {})) || {};
  const claim = claims[msg.token];
  if (!claim || claim.expires < Date.now() || claim.tabId !== (sender.tab && sender.tab.id))
    return { error: 'That code has expired.' };
  delete claims[msg.token];
  await sessionArea().set({ otpClaims: claims });
  await markUsed(claim.id);
  return { code: claim.code };
}

/** Right-click → "Insert verification code from email": the newest code, into the box you clicked. */
async function insertOtp(tab, info, frameIds) {
  const config = await otpReady();
  if (!config) {
    await showToast(tab.id, 'Connect your inbox first: JobToFill settings › Email codes.', {}, frameIds);
    return;
  }
  let url = null;
  try {
    url = new URL(info.frameUrl || tab.url);
  } catch (err) {
    /* not a web page */
  }
  if (!url || !isSecureUrl(url) || tab.incognito) {
    await showToast(tab.id, 'Verification codes are only filled on secure (https) pages.', {}, frameIds);
    return;
  }
  const hosts = [url.href, tab.url].filter(Boolean);
  const since = Date.now() - OTP_EXPLICIT_LOOKBACK;
  let found;
  try {
    const list = await nylas.messages(config, { since, limit: 15 });
    found = otp.pick(list, { kind: 'code', hosts, since, explicit: true });
  } catch (err) {
    await showToast(tab.id, err.message, {}, frameIds);
    return;
  }
  if (!found) {
    await watchOtp(tab.id, frameIds);
    await showToast(
      tab.id,
      'No code in your inbox from the last 15 minutes yet. JobToFill will keep checking.',
      {},
      frameIds,
    );
    return;
  }
  await execute(tab.id, frameIds, { files: OTP_FILES });
  const typed = await execute(tab.id, frameIds, {
    func: (code) => (globalThis.__jtfOtp ? globalThis.__jtfOtp.fillFocused(code) : null),
    args: [found.code],
  });
  // Typed only into the box that has the focus. None (the right-click landed beside it), or a box that didn't take
  // it, means nothing went in: the code stays unused for the next try.
  if (!typed.some((r) => r.result)) {
    const none = typed.every((r) => r.result == null);
    await showToast(
      tab.id,
      none
        ? 'Click into the code box first, then right-click it › Insert verification code from email.'
        : `That box didn’t take the code from ${found.from || 'your inbox'}: type it in yourself.`,
      {},
      frameIds,
    );
    return;
  }
  await markUsed(found.id);
  await showToast(tab.id, `Inserted the code from ${found.from || 'your inbox'}.`, {}, frameIds);
}

/* ------------------------------------------------------ portal accounts */

/*
 * Signing in and creating job-portal accounts (Settings › "Sign in and create job-portal accounts for me", on by
 * default). After a fill the person started (button, shortcut, menu, Quick apply), on a secure page that is only
 * a sign-in or sign-up form (no job-application questions or uploads), what comes next is lib/signin.js's to say:
 *   - it signs in first, with each password worth trying once: the login saved for this employer, one saved for the site
 *     with no employer named, your default password. A page that opens on "Create Account" is left by its own "Sign In",
 *     a page of ways in (Workday's "Sign in with Google / Apple / email") by "Sign in with email";
 *   - it creates an account only where that was refused, or there was nothing to try, and nothing says there is one: a
 *     login, an application sent there, the site's own word. Once everything is in and any CAPTCHA is solved by the
 *     person, it clicks "Create account"; the code it emails is typed in by the code watcher, which confirms that step;
 *   - "An account with this email already exists": back to sign in, and remembered. Workday says it without words:
 *     "Create Account" with a known email lands on its sign-in page with nothing on it, where a new account gets "An
 *     email has been sent to you. Please verify your account.";
 *   - "Please verify your account": the link the site emailed is opened (with Nylas connected), then sign in;
 *   - a sign-in that asks for the email first (iCIMS): the email is in, "Next" is the person's, and the page with the
 *     password is then filled and signed in.
 * A password the site refused isn't sent again for half an hour (session storage "signins": digests, never the password),
 * and after three refusals nothing is. A sign-in that worked is remembered (signinTaken).
 * One flow per tab, kept for minutes in session storage, with so many clicks and no more (signin.room), only on the same
 * site (and employer), ended when the tab goes elsewhere. The page side (content/account.js) only clicks controls whose
 * wording passes JTF.accounts.intent(), and re-checks the page before each click.
 */
const FLOW_TTL = 10 * 60e3;
const FLOW_WAIT = 5 * 60e3; // how long a CAPTCHA or the terms are waited for
const VERIFY_WAIT = 6 * 60e3; // how long the email with the verification link is waited for (content/otp.js polls 5)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const flowKey = (tabId) => `flow:${tabId}`;

async function getFlow(tabId) {
  if (tabId == null) return null;
  const flow = await sessionGet(flowKey(tabId), null);
  if (flow && flow.expires < Date.now()) {
    await endFlow(tabId);
    return null;
  }
  return flow;
}

async function putFlow(flow) {
  await sessionArea()
    .set({ [flowKey(flow.tabId)]: flow })
    .catch(() => {});
}

async function endFlow(tabId) {
  // A page still watching for its CAPTCHA to be solved stops looking: the flow it would carry on is over. Read as
  // stored (getFlow ends an expired flow, so it would come back here).
  const flow = await sessionGet(flowKey(tabId), null);
  if (flow && flow.waiting)
    execute(tabId, [flow.waiting.frameId], {
      func: () => globalThis.__jtf && globalThis.__jtf.accountStop(),
    }).catch(() => {});
  await sessionArea()
    .remove(flowKey(tabId))
    .catch(() => {});
}

function flowPlace(url) {
  const host = hostOf(url);
  return { site: host ? siteOf(host) : '', family: (host && otp.familyOf(otp.site(host))) || '' };
}

/** Is `url` still the flow's site (or its tracking system) and employer? */
function sameFlowSite(flow, url, portal) {
  const place = flowPlace(url);
  if (!place.site || !(place.site === flow.site || (place.family && place.family === flow.family))) return false;
  return !(portal && flow.portal && portal !== flow.portal);
}

const quote = (list) => list.map((x) => `“${x}”`).join(', ');

const joinList = (items) => util.sayList(items);

/** "Complete the “I’m not a robot” check and accept the Terms of Use". */
function waitText(waits) {
  const parts = [];
  if (waits.some((b) => b.kind === 'captcha')) parts.push('complete the “I’m not a robot” check');
  if (waits.some((b) => b.kind === 'robot')) parts.push('tick “I’m not a robot”');
  const terms = waits.filter((b) => b.kind === 'terms').map((b) => b.label);
  if (terms.length) parts.push(`accept ${joinList(terms.map((t) => `“${t}”`))}`);
  const text = joinList(parts);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/* What the site refused lately: session storage "signins", { salt, places: { [site and employer]: see lib/signin.js } }. */
const SIGNINS = 'signins';
let signinQueue = Promise.resolve();

/** Read it (made with a new salt the first time), and let `fn` change it: one at a time. */
function withSignins(fn) {
  const run = signinQueue.then(async () => {
    const all = (await sessionGet(SIGNINS, null)) || { salt: crypto.randomUUID(), places: {} };
    const was = JSON.stringify(all.places);
    if (fn) fn(all);
    if (!fn || JSON.stringify(all.places) !== was) await sessionArea().set({ [SIGNINS]: all });
    return all;
  });
  signinQueue = run.catch(() => {});
  return run;
}

/** Change what is known of the sign-ins at one place: fn(record, now) → the record, or null to forget it. */
const noteSignins = (place, fn) =>
  withSignins(({ places }) => {
    const rec = fn(places[place] || {}, Date.now());
    if (rec) places[place] = rec;
    else delete places[place];
  });

/** What a password at a site is known by from here on (signin.digest). */
const markOf = async ({ host, portal }, username, password) =>
  signin.digest((await withSignins()).salt, signin.placeOf(host, portal), username, password);

/**
 * What JobToFill knows of signing in where this page is: the passwords worth trying, in order, each with its mark, the first
 * not refused yet (`next`), and what says there is an account. `allowed`: may your default password go to this frame?
 */
async function signinLook(page, allowed = true) {
  const { host, portal = '', url } = page;
  const place = signin.placeOf(host, portal);
  const [data, settings, { profile }, history, known, { salt, places }] = await Promise.all([
    ...[passwords.read(), store.getSettings(), store.getActive(), store.getHistory(), passwords.placeKnown(place)],
    withSignins(),
  ]);
  const { email = '', schoolEmail = '', alternateEmail = '' } = profile.contact;
  const firm = signin.firmAt(url);
  const at = { host, portal, url, firm, email, data, known, history, profileId: profile.id };
  const evidence = signin.evidence(at);
  const useDefault = allowed && (!!page.jobPortal || settings.passwordStrategy === 'default');
  const username = page.kept === false ? '' : page.username || '';
  const list = signin.candidates(data, { ...at, username, useDefault, signup: page.kind === 'signup' });
  for (const c of list) c.mark = await signin.digest(salt, place, c.username, c.password);
  const rec = places[place] || {};
  const now = Date.now();
  return {
    ...{ place, rec, list, evidence, firm: (evidence && evidence.company) || firm, hasDefault: !!data.defaultPassword },
    next: list.find((c) => !signin.spent(rec, c.mark, now)) || null,
    refused: list.filter((c) => signin.refused(rec, c.mark, now)),
    emails: [schoolEmail, alternateEmail, email, ...data.credentials.map((c) => c.username || '')].filter((x) =>
      /^\S+@\S+$/.test(x),
    ),
  };
}

/** The page and what is known of it, as signin.next() takes them. */
function signinState(page, look, flow) {
  const { rec, next } = look;
  const now = Date.now();
  const typed =
    !page.typed || page.typed === 'yours' ? page.typed || '' : next && page.typed === next.mark ? 'next' : 'other';
  return {
    ...{ kind: page.kind, typed, next: !!next, evidence: look.evidence },
    exists: !!page.exists || !!(flow && flow.existed),
    ...{ bad: !!page.badLogin, absent: !!page.absent },
    // (The lock lasts longer than the page that says so.)
    locked: page.locked === 'yes' || (typed !== 'yours' && signin.within(rec.lockedAt, now)),
    ...{ refusals: signin.refusals(rec, now), sends: signin.sends(rec, now), unsure: signin.unsure(rec, now) },
    ...{ toSignin: !!page.toSignin, toSignup: !!page.toSignup, creating: signin.within(rec.creating, now) },
    stuck: !!(flow && next && flow.retyped === next.mark),
  };
}

/**
 * Did this portal write to an account of yours before (“Verify your candidate account”, “Thank you for applying”)? Looked
 * for in the inbox you connected, by the portal's own address, once in half an hour; only the day of it is noted.
 */
async function mailedHere(page, { place, rec }) {
  const [config, from] = [await otpReady(), signin.mailbox(page.url)];
  if (!config || !from || signin.within(rec.mailRead, Date.now())) return false;
  await noteSignins(place, (old, now) => ({ ...old, mailRead: now }));
  // (A slow inbox doesn't hold up signing in.)
  const read = nylas.messages(config, { from }).catch(() => []);
  const at = signin.mailed(await Promise.race([read, sleep(5000).then(() => [])]), from);
  if (at) await passwords.notePlace(place, { mailed: at });
  return !!at;
}

/** signinLook()'s `look`, with, where it would come to a new account and nothing here knows of one, what your inbox knows. */
async function inboxKnows(page, look, flow, allowed) {
  const making = /^(to-signup|create)$/.test(signin.next(signinState(page, look, flow)).do);
  return making && (await mailedHere(page, look)) ? signinLook(page, allowed) : look;
}

/** Why the flow stops here, in words (signin.said). */
function signinSaid(why, page, look) {
  const used = look.refused.length ? look.refused[look.refused.length - 1].username : page.username || '';
  const email = /@/.test(used) ? used : '';
  const others = look.emails.filter((x) => email && x.toLowerCase() !== email.toLowerCase());
  return signin.said(why, {
    ...{ firm: look.firm, host: page.host, evidence: look.evidence, hasDefault: look.hasDefault, email },
    tried: look.refused.map((c) => (c.source === 'default' || c.isDefault ? 'default' : 'saved')),
    other: others[0] || '',
    maybeLocked: page.locked === 'maybe' && look.refused.length > 1,
    button: page.kind === 'signup' ? page.submit : page.toSignup,
  });
}

/**
 * An account created with your default password: remember it with your saved logins, in doubt until the site lets it in
 * (`pending`). Returns the new login's id (taken back if the site then says the account already existed).
 */
async function rememberDefault(tabId, page) {
  const last = await lastSecrets.get(tabId);
  if (!last || last.source !== 'default' || last.host !== page.host) return null;
  let id = null;
  await passwords.update((data) => {
    if (!data.defaultPassword || passwords.findCredential(data, page.host, last.portal, true)) return;
    const { username, portal } = last;
    const cred = newCredential(page.host, username, data.defaultPassword, portal, 'Created with your default password');
    cred.pending = true;
    data.credentials.push(cred);
    id = cred.id;
  });
  return id;
}

/** There is an account here: remembered, and “Create Account”, gone to on purpose until now, is wanted no more. */
async function accountIs(place) {
  await passwords.notePlace(place, { exists: Date.now() });
  await noteSignins(place, (rec) => ({ ...rec, creating: 0 }));
}

/**
 * The account existed before this flow: the logins it saved on the way (one made up for the sign-up page, one
 * "Created with your default password") aren't its password after all. That there is one is remembered.
 */
async function accountExisted(flow, place) {
  flow.existed = true;
  const ids = [flow.remembered, flow.generated].filter(Boolean);
  flow.remembered = flow.generated = flow.made = null;
  await accountIs(place);
  if (ids.length)
    await passwords.update((data) => (data.credentials = data.credentials.filter((c) => !ids.includes(c.id))));
}

/** The login made up for a sign-up form (`pending`) that `mark` stands for goes: the site has refused it. */
async function dropMadeUp({ host, portal = '' }, mark) {
  const { salt } = await withSignins();
  const place = signin.placeOf(host, portal);
  await passwords.update(async (data) => {
    const keep = [];
    for (const c of data.credentials)
      if (!c.pending || (await signin.digest(salt, place, c.username, c.password)) !== mark) keep.push(c);
    data.credentials = keep;
  });
}

/** The account was made, so there is one: its login is no longer in doubt, and its password, refused before, goes again. */
async function accountMade(flow, place) {
  const { id, mark } = flow.made || {};
  await accountIs(place);
  if (mark) await noteSignins(place, (rec, now) => signin.release(rec, mark, now));
  if (id)
    await passwords.update((data) => data.credentials.filter((c) => c.id === id).forEach((c) => delete c.pending));
}

/* ------------------------------------------------- sign-ins that worked */

// A sign-in the person typed themselves, until the site has answered it: { host, portal, url, username, password, mark,
// at, expires }, in memory only (session storage), two minutes at most.
const HAND_TTL = 2 * 60e3;
const handKey = (tabId) => `hand:${tabId}`;
const dropHand = (tabId) =>
  sessionArea()
    .remove(handKey(tabId))
    .catch(() => {});
async function handSignin(tabId) {
  const held = await sessionGet(handKey(tabId), null);
  if (!held || held.expires > Date.now()) return held;
  await dropHand(tabId);
  return null;
}

/** The two minutes are over: whatever is still held goes, whether anyone asks for it or not. */
async function dropHeld() {
  const all = await sessionArea()
    .get(null)
    .catch(() => ({}));
  const old = Object.keys(all || {}).filter((k) => /^hand:/.test(k) && all[k].expires <= Date.now() + 1000);
  if (old.length) await sessionArea().remove(old);
}

/**
 * The site has taken a sign-in (`who`: { host, portal, url, username, mark, id?, hand? }): its login is remembered with
 * its site and employer, whatever page came next. One typed by hand is kept without asking when it is your default
 * password, or saved already; about another you are asked, once: returns { line, actions } for the toast, else null.
 */
async function signinTaken(tabId, who) {
  const { host, portal = '', username } = who;
  const place = signin.placeOf(host, portal);
  const firm = signin.firmAt(who.url);
  const { salt } = await noteSignins(place, () => null);
  const held = who.hand ? await handSignin(tabId) : null;
  // (Typed in a private window, the password isn't held: nothing to ask about.)
  if (!held || !held.password) {
    await dropHand(tabId);
    if (who.hand) return null;
    const { email } = (await store.getActive()).profile.contact;
    await passwords.update(async (data) => {
      const here = { host, portal, firm, email, useDefault: true };
      for (const c of [...signin.candidates(data, { ...here, username }), ...signin.candidates(data, here)]) {
        if ((await signin.digest(salt, place, c.username, c.password)) !== who.mark) continue;
        const note = c.isDefault ? 'Your default password signed in' : undefined;
        const login = { ...who, firm, id: c.id, username: username || c.username, password: c.password, note };
        signin.keepLogin(data, login, newCredential);
        return;
      }
      // An account just made, whose sign-in was the site's own doing.
      for (const c of data.credentials) if (who.id && c.id === who.id) delete c.pending;
    });
    return null;
  }
  const known = await passwords.placeKnown(place);
  await passwords.notePlace(place, { exists: Date.now() });
  const what = held.username ? signin.handStep(await passwords.read(), { ...held, firm }, known) : 'none';
  if (what === 'ask') {
    await passwords.notePlace(place, { asked: Date.now() });
    await sessionArea().set({ [handKey(tabId)]: { ...held, asked: true } });
    return {
      line: `Remember this sign-in for ${firm || host}?`,
      actions: [
        { id: 'signin-remember', label: 'Remember' },
        { id: 'signin-not-here', label: 'Not here' },
      ],
    };
  }
  await dropHand(tabId);
  const note = what === 'save' ? 'Your default password signed in' : undefined;
  if (what !== 'none') await passwords.update((data) => signin.keepLogin(data, { ...held, firm, note }, newCredential));
  return null;
}

/** “Remember” or “Not here”, pressed on the page. */
async function signinAnswer(tabId, yes) {
  const held = await handSignin(tabId);
  await dropHand(tabId);
  if (!held) return { ok: false };
  const firm = signin.firmAt(held.url);
  if (!yes) await passwords.notePlace(signin.placeOf(held.host, held.portal), { no: Date.now() });
  else {
    const note = 'Remembered when you signed in';
    await passwords.update((data) => signin.keepLogin(data, { ...held, firm, note }, newCredential));
    await showToast(tabId, `Remembered. JobToFill signs you in to ${firm || held.host} next time.`);
  }
  return { ok: true };
}

/**
 * The person pressed a sign-in page's own button (content/account.js followSignins), its "Create Account" or another
 * service's (`other`; `signup`: its sign-up form is gone to on purpose), or "Forgot your password?", after which a
 * password refused here may be right. What they typed is held until the site has answered (HAND_TTL); a flow in
 * the tab goes on from it as from its own click.
 */
async function signinNoted(msg, sender) {
  const tabId = sender.tab.id;
  const url = new URL(sender.url);
  if (!isSecureUrl(url) || (await store.getSettings()).accountFlow === false) return { ok: false };
  const flow = await getFlow(tabId);
  const portal = String(msg.portal || (flow && flow.portal) || '').slice(0, 120);
  const here = { host: url.hostname, portal, url: sender.url };
  const place = signin.placeOf(here.host, portal);
  // Another way in (a new account, a new password, “Sign in with Google”): what was typed before is not what gets in.
  if (msg.reset || msg.other) await dropHand(tabId);
  if (msg.signup) await noteSignins(place, (rec, now) => ({ ...rec, creating: now }));
  if (msg.reset) {
    await noteSignins(place, (rec) => ({ ...rec, tries: [], lockedAt: 0 }));
    await endFlow(tabId);
  } else if (msg.other && flow && flow.signin) await endFlow(tabId);
  if (msg.reset || msg.other) return { ok: true };
  const username = String(msg.username || '').slice(0, 200);
  const password = String(msg.password || '').slice(0, 300);
  const mark = password ? await markOf(here, username, password) : String(msg.mark || '');
  if (!mark) return { ok: false };
  await noteSignins(place, (rec, now) => signin.noteTry(rec, mark, now));
  // (An earlier “wrong password” on the page says nothing of this one: its answer is given longer, as a flow's retry is.)
  const who = { ...here, username, mark, hand: !!password, at: Date.now(), wait: msg.again ? 8000 : 2000 };
  const keep = password && !sender.tab.incognito;
  await sessionArea().set({ [handKey(tabId)]: { ...who, password: keep ? password : '', expires: who.at + HAND_TTL } });
  // (One a tab: a second tab's would put off the first's.)
  api.alarms.create(`jtf-hand:${tabId}`, { delayInMinutes: HAND_TTL / 60e3 });
  if (flow && sameFlowSite(flow, sender.url, portal)) {
    await putFlow({ ...flow, signin: who, stage: 'signin', waiting: null });
    scheduleFlow(tabId, msg.again ? 8000 : 3000);
  } else for (const after of [2500, 5000, 10000, 20000]) setTimeout(() => handLook(tabId).catch(() => {}), after);
  return { ok: true };
}

const handLooks = new Map(); // tab → the last look asked for

/**
 * Has the site taken the sign-in the person sent? Looked at a few times and as pages load, until it has or hasn't, one
 * look after another: of two at once, the second let go of the sign-in the first had just asked about, and “Remember”
 * then had nothing to keep.
 */
function handLook(tabId) {
  const look = (handLooks.get(tabId) || Promise.resolve()).then(() => lookByHand(tabId));
  const done = look.catch(() => {}).then(() => handLooks.get(tabId) === done && handLooks.delete(tabId));
  handLooks.set(tabId, done);
  return look;
}

/** One such look. */
async function lookByHand(tabId) {
  const held = await handSignin(tabId);
  if (!held || held.asked || (await getFlow(tabId))) return;
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || tab.status === 'loading' || !sameFlowSite({ ...flowPlace(held.url), portal: '' }, tab.url || '', ''))
    return;
  const { profile } = await store.getActive();
  const states = (await callFrames(tabId, 'accountState', [{ profile }]).catch(() => [])).filter(Boolean);
  if (states.some((s) => s.badLogin || s.absent || s.locked === 'yes') && Date.now() - held.at > held.wait) {
    // What the site refused is nothing to remember: another way in may come next.
    await noteSignins(signin.placeOf(held.host, held.portal), (rec, now) => signin.refuse(rec, held.mark, now));
    return dropHand(tabId);
  }
  if (!signin.signedIn(states)) return;
  const ask = await signinTaken(tabId, { ...held, hand: !!held.password });
  if (!ask) return dropHand(tabId);
  await showToast(tabId, ask.line, { actions: ask.actions, duration: Math.max(10e3, held.expires - Date.now()) });
}

/** What is still on the page from before and means nothing now (sent to the page with each look and click). */
const flowIgnore = (flow) => [...(flow.seen || []), ...(flow.stale || [])];

/** Click one of the page's account controls (after the toast): record it, or end the flow and say why not. */
function clickStep(tabId, flow, page, which, line, after) {
  // The same click on the same kind of page moments ago: the page hasn't answered it yet. Never click twice, unless
  // it is the one more try with another password (the page answered the first: "wrong password").
  const retrying = !!(flow.stale && flow.stale.length);
  const last = flow.clicks[flow.clicks.length - 1];
  if (last && last.which === which && last.kind === page.kind && Date.now() - last.at < 30e3 && !retrying)
    return { lines: [], clicked: flow.clicks.map((c) => c.label) };
  const labels = { 'to-signup': page.toSignup, 'to-signin': page.toSignin, 'to-email': page.toEmail };
  flow.clicks.push({ which, label: labels[which] || page.submit, kind: page.kind, url: page.url, at: Date.now() });
  // An old "wrong password" is passed over for this one click (after the password was replaced), then counts again:
  // a sign-in that fails as well shows it again. That click's answer is given longer to arrive.
  const ignore = flowIgnore(flow);
  flow.stale = null;
  if (after) Object.assign(flow, after);
  if (retrying && after && after.signin) flow.signin.wait = 8000;
  return {
    lines: [line],
    clicked: flow.clicks.map((c) => c.label),
    act: async () => {
      // Real job portals (notably Workday) enforce a ~500ms minimum dwell time before accepting an account submit
      // click; ensure a brief human-paced pause when the fill finished faster than that.
      if (which === 'submit' && flow.fillStartedAt) {
        const elapsed = Date.now() - flow.fillStartedAt;
        if (elapsed < 600) await sleep(600 - elapsed);
      }
      // The code it emails: watched for in this tab, whatever "Fill codes by themselves" says.
      if (which === 'submit' && page.kind === 'signup' && (await otpReady())) await watchOtp(tabId).catch(() => {});
      // Which password went in, before the next page's fill says another.
      const made = which === 'submit' && page.kind === 'signup' ? await lastSecrets.get(tabId) : null;
      // A sign-in is written down before it goes, so that no password can go twice, whatever happens next.
      const place = signin.placeOf(page.host, page.portal);
      const sending =
        which === 'submit' && page.kind === 'login' && flow.signin && !flow.signin.hand && flow.signin.mark;
      if (sending) await noteSignins(place, (rec, now) => signin.noteTry(rec, sending, now));
      const { profile } = await store.getActive();
      const [res] = await callFrames(
        tabId,
        'accountClick',
        [which, { profile, ignore, allowNonJob: !!flow.allowNonJob }],
        [page.frameId],
      ).catch(() => [null]);
      if (res && res.clicked) {
        if (made) {
          flow.generated = made.source === 'generated' ? made.id : null;
          flow.remembered = await rememberDefault(tabId, page).catch(() => null);
          const { host, portal = '', url } = page;
          flow.made = { host, portal, url, username: made.username, mark: made.mark, id: made.id || flow.remembered };
          await putFlow(flow);
        }
        // Pages that change in place (Workday's sign-in turning into its sign-up, an error under the form) have no
        // load to continue from: look again shortly. A real page load reschedules this.
        scheduleFlow(tabId, which !== 'submit' ? 2000 : retrying ? 8000 : 3000);
        return;
      }
      if (sending && res && res.refused) await noteSignins(place, (rec, now) => signin.untry(rec, sending, now));
      await endFlow(tabId);
      const why = { 'not ready': 'the page isn’t ready', covered: 'something covers it' }[res && res.refused];
      await showToast(
        tabId,
        `JobToFill didn’t click “${flow.clicks[flow.clicks.length - 1].label}”${why ? `: ${why}` : ''}. Finish here yourself.`,
        { duration: 12000 },
      );
    },
  };
}

/** Fill the sign-in page again with the password to try next (flowSecrets), in place of the one refused. */
function refillStep(tabId, flow, line) {
  return {
    lines: [line],
    act: () =>
      fillTab(tabId, {
        toast: true,
        flow: true,
        auto: true,
        replace: ['account.password'],
        consents: flow.quick || undefined,
        quick: false,
      }),
  };
}

// How long the answer to a sign-in, or to any click of the flow's, is waited for on the page it was made on, and how often
// it is looked for.
const ANSWER_WAIT = 25e3;
const ANSWER_LOOK = 2000;

/** The flow's last click, where it was to go to another form and this is still the page it was made on; else null. */
function goingOn(flow, page) {
  const last = flow.signin ? null : flow.clicks[flow.clicks.length - 1];
  return last && last.which !== 'submit' && last.kind === page.kind ? last : null;
}

/** Is it too soon after another password for what the page says to be of that one? */
const early = (flow, page) =>
  !!flow.signin && !!page.sent && Date.now() - (flow.signin.at || 0) < (flow.signin.wait || 0);

/**
 * Is the site still thinking about what was pressed? A sign-in or a new account: its password in the box as it went, and
 * not a word said. A way to another form (“Sign In”, “Create Account”): the page it was pressed on.
 */
function thinking(flow, page) {
  const last = flow.signin || flow.clicks[flow.clicks.length - 1];
  if (!last || Date.now() - (last.at || 0) >= ANSWER_WAIT) return false;
  // (Another password went, and the page still says what it said of the last: a Fill of yours meanwhile isn't its answer.)
  if (goingOn(flow, page) || early(flow, page)) return true;
  const said = page.badLogin || page.absent || page.exists || page.locked === 'yes' || page.verifyEmail;
  return !!page.sent && !page.errors.length && !said && (!!flow.signin || page.kind === 'signup');
}

/** What the frames of a tab are, as the flow reads them. */
async function accountStates(tabId, flow) {
  const { profile } = await store.getActive();
  const states = await callFrames(tabId, 'accountState', [{ profile, ignore: flowIgnore(flow) }]).catch(() => []);
  return states.filter(Boolean);
}

/** Is this Workday's sign-in page right after "Create Account", with nothing on it: does the email have an account already? */
const sentBack = (flow, page) =>
  flow.stage === 'registered' &&
  page.kind === 'login' &&
  !page.verifyEmail &&
  (page.system === 'workday' || flow.family === 'workday');

/**
 * What a sign-in or sign-up page says of the flow's last step, written down for what comes next: the password was refused,
 * the account was made, or existed before. Returns a step where the answer is to wait for the email that verifies a new
 * account (or to stop for want of it), else null.
 */
async function siteAnswer(tabId, flow, page, opts) {
  const { host } = page;
  const site = signin.firmAt(page.url) || host; // “Shell”, not shell.wd3.myworkdayjobs.com
  const place = signin.placeOf(host, page.portal);
  if (page.kind === 'signup') {
    if (page.exists) await accountExisted(flow, place);
    return null;
  }
  // (Whatever came between: its “Verify your email” code, a page that asks for the email first.)
  const made = !!flow.registered;
  flow.registered = false;
  // Waiting for the email: another look at the page changes nothing, but your own Fill means you verified it.
  if (flow.stage === 'verify-email') {
    if (opts && opts.auto) return { lines: [] };
    flow.stage = 'link-opened';
  }

  // The account is locked: left alone for a while, on this page or any other of the site's; and there is one.
  if (page.locked === 'yes') {
    await noteSignins(place, (rec, now) => ({ ...rec, lockedAt: now }));
    await passwords.notePlace(place, { exists: Date.now() });
    await dropHand(tabId);
    // (Locked at the password the account was made with moments ago: it isn't its password, as below.)
    if (flow.signin && flow.made && flow.made.mark === flow.signin.mark) await accountExisted(flow, place);
    flow.signin = null;
    return null;
  }

  if (page.badLogin || page.absent) {
    // (Nor is what the person typed, sent by their Fill, anything to remember now.)
    await dropHand(tabId);
    let mark = '';
    await noteSignins(place, (rec, now) => {
      mark = signin.latest(rec, now);
      return mark ? signin.refuse(rec, mark, now) : rec;
    });
    // The password the account was made with moments ago isn't its password: it existed before.
    if (page.badLogin && mark && flow.made && flow.made.mark === mark) await accountExisted(flow, place);
    // Nor is one made up for a sign-up form an earlier day, once the site says there was an account.
    if (page.badLogin && mark && flow.existed) await dropMadeUp(page, mark);
    flow.signin = null;
    return null;
  }

  // The account was made and waits for the link the site emailed (or a sign-in found it not verified yet).
  if (page.verifyEmail) {
    if (made) await accountMade(flow, place);
    // (The password wasn't what it minded.)
    const { mark } = flow.signin || {};
    if (mark) await noteSignins(place, (rec, now) => signin.release(rec, mark, now));
    flow.signin = null;
    // Your own Fill, once you were told to open the link, means that you have (the page may go on asking for it).
    let told = 0;
    await noteSignins(place, (rec, now) => {
      told = rec.verify;
      return { ...rec, verify: now };
    });
    if (flow.stage === 'link-opened' || (!opts.auto && signin.within(told, Date.now()))) {
      flow.stage = 'link-opened';
      flow.stale = page.notices || [];
      return null;
    }
    const stop = (line) => ({ lines: [line], end: true, clicked: flow.clicks.map((c) => c.label) });
    if (flow.linkOpened)
      return stop(
        `${site} still says your account isn’t verified: open the link in its email yourself, then press Fill.`,
      );
    flow.stage = 'verify-email';
    // That notice stays on the page: it says nothing about the sign-in that follows.
    flow.seen = [...new Set([...(flow.seen || []), ...(page.notices || [])])];
    const what = made
      ? `Account created ${site === host ? 'on' : 'with'} ${site}.`
      : `${site} wants your account verified first.`;
    if (await otpReady()) {
      flow.expires = Math.max(flow.expires, Date.now() + VERIFY_WAIT);
      return {
        lines: [`${what} Waiting for the email that verifies it: JobToFill opens its link, then signs you in.`],
        act: () => watchOtp(tabId).catch(() => {}),
      };
    }
    return stop(
      `${what} Open the link it emailed you, then press Fill: JobToFill signs you in. (Connect your inbox under Settings › Email codes to have the link opened for you.)`,
    );
  }

  // Sent back to sign in right after "Create Account", with nothing said: Workday's way of saying the email already
  // has an account (a new one gets "An email has been sent to you"). The password just made up isn't its password.
  // Anywhere else it is the way in to the account just made.
  if (made && !page.errors.length) {
    if (sentBack(flow, page)) await accountExisted(flow, place);
    else await accountMade(flow, place);
    flow.stage = 'back';
  }
  return null;
}

/**
 * Is the password in the box, typed by nobody on this page (your browser's own, or one the site kept in it), one that
 * was refused here lately? It is yours to send, but it comes back with every page, and would go each time.
 */
async function sentBefore(tabId, page, rec) {
  if (page.kind !== 'login' || page.typed !== 'yours' || page.typedAt || !signin.sends(rec, Date.now())) return false;
  const { profile } = await store.getActive();
  const [box] = await callFrames(tabId, 'accountTyped', [{ profile }], [page.frameId]).catch(() => []);
  return !!(box && box.password) && signin.spent(rec, await markOf(page, box.username, box.password), Date.now());
}

/** “the password saved for it”, by where a password to try came from. */
const passwordWords = (c) =>
  c.isDefault || c.source === 'default' ? 'your default password' : 'the password saved for it';

/**
 * The next step on a sign-in, sign-up or code page (signin.next): { lines, act?, end? }. `opts.auto`: a look the flow took
 * itself (after one of its clicks), not a Fill you pressed.
 */
async function flowDecide(tabId, flow, page, opts) {
  const host = page.host;
  const stop = (line) => ({ lines: [line], end: true, clicked: flow.clicks.map((c) => c.label) });
  if (page.kind === 'verify') {
    const told = opts.auto && flow.stage === 'verify';
    flow.stage = 'verify';
    if (await otpReady()) {
      await watchOtp(tabId).catch(() => {});
      return { lines: ['Waiting for the code emailed to you: JobToFill types it in and carries on.'] };
    }
    // (Yours to type: the flow goes on from there, so the account just made is known to be one once it has let you in.)
    const line = 'Enter the code emailed to you (connect your inbox under Settings › Email codes to have it typed in).';
    return { lines: told ? [] : [line], clicked: flow.clicks.map((c) => c.label) };
  }
  // What was pressed is on its way still (goingOn: whatever that page says is no answer to it). Nothing else is meanwhile.
  const going = goingOn(flow, page);
  const answer =
    going || early(flow, page) || page.kind === 'chooser' ? null : await siteAnswer(tabId, flow, page, opts);
  if (answer) return answer;
  if (thinking(flow, page)) {
    const what = flow.signin ? 'the sign-in' : `“${flow.clicks[flow.clicks.length - 1].label}”`;
    return {
      lines: opts.auto ? [] : [`Waiting for ${signin.firmAt(page.url) || host} to answer ${what}…`],
      clicked: flow.clicks.map((c) => c.label),
      act: async () => scheduleFlow(tabId, ANSWER_LOOK),
    };
  }
  if (going && opts.auto)
    return stop(`“${going.label}” opened nothing on ${host}: press it yourself, then press Fill.`);
  // You are typing one in, maybe half way: it is yours to send, and the flow goes on from there (signinNoted).
  if (opts.auto && page.kind === 'login' && page.typed === 'yours' && page.typedAt > (flow.pressed || 0))
    return { lines: [], clicked: flow.clicks.map((c) => c.label) };
  let look = await signinLook(page);
  if (await sentBefore(tabId, page, look.rec)) page = { ...page, typed: 'sent' };
  look = await inboxKnows(page, look, flow);
  const state = signinState(page, look, flow);
  const step = signin.next(state);
  const place = signin.placeOf(host, page.portal);
  const { firm, next } = look;
  const site = firm || host;
  const at = firm ? `with ${firm} here` : `on ${host}`;
  const tried = look.refused.map(passwordWords);
  const refusal = `${site} didn’t take ${[...new Set(tried)].join(' or ') || 'that password'}`;
  // An error that is about neither the password nor the account: a box to put right, a session gone.
  const minds = page.exists || page.badLogin || page.absent || state.locked;
  if (page.errors && page.errors.length && !minds)
    return stop(`The page says: “${page.errors[0]}”. Fix that and press Fill again.`);
  // A sign-in went, and the site came back without a word of it, to its sign-in or to “Create Account”: nothing more goes
  // unasked, neither this password nor the next, and never an account on top of the one it may have let in.
  // (Your own Fill may be the first to see it.)
  if (flow.signin && page.kind !== 'chooser') {
    if (state.unsure || state.sends >= signin.MOST) return stop(signinSaid('unsure', page, look));
    const did = page.sent ? 'hasn’t answered the sign-in' : 'came back without saying whether it took the sign-in';
    return stop(`${site} ${did}: sign in yourself, or press Fill to try once more.`);
  }
  if (!opts.auto) flow.signin = null;
  const click = (which, line, after) =>
    signin.room(flow.clicks.slice(flow.from || 0), which, page.kind)
      ? clickStep(tabId, flow, page, which, line, after)
      : stop(`JobToFill stopped after ${plural(flow.clicks.length, 'step')}: finish here yourself.`);
  if (step.do === 'stop') return stop(signinSaid(step.why, page, look));
  if (step.do === 'to-email') return click('to-email', `Choosing “${page.toEmail}”…`);
  if (step.do === 'to-signin') {
    const line = {
      exists: `${site} already has an account with your email: going to “${page.toSignin}”…`,
      known: `You have an account ${at}, so JobToFill signs in rather than create another: opening “${page.toSignin}”…`,
      try: `Signing in first, in case you have an account ${at}: opening “${page.toSignin}”…`,
    }[step.why];
    return click('to-signin', line, { stage: 'to-signin', registered: false });
  }
  if (step.do === 'to-signup') {
    // Gone to on purpose, signing in having come to nothing: that form is what is wanted next (signin.next `creating`).
    await noteSignins(place, (rec, now) => ({ ...rec, creating: now }));
    const line = {
      refused: `${refusal}, and nothing says you have an account there: opening “${page.toSignup}” to create one…`,
      absent: `${site} says there’s no account for your email: opening “${page.toSignup}” to create one…`,
      nothing: `No account for ${site} in JobToFill yet: opening “${page.toSignup}” to create one…`,
    }[step.why];
    // (What it said of the password is no answer to this click.)
    flow.stale = page.notices || [];
    return click('to-signup', line, { stage: 'to-signup' });
  }
  if (step.do === 'retype') {
    flow.retyped = next.mark;
    flow.stale = page.notices || [];
    const why = tried.length ? `${refusal}: trying` : 'Trying';
    return refillStep(tabId, flow, `${why} ${passwordWords(next)}…`);
  }
  if (!page.passwordFilled)
    return stop(
      page.kind === 'signup'
        ? 'No password to create the account with: fill one in and press Fill again.'
        : `No password for ${site}: sign in yourself.`,
    );
  const doing = page.kind === 'signup' ? 'creates the account' : 'signs you in';
  const typed = page.blockers.filter((b) => !b.wait);
  // A CAPTCHA that doesn't say when it's solved (Arkose): yours to finish, then Fill again.
  if (typed.some((b) => b.kind === 'captcha'))
    return stop(`Complete the “I’m not a robot” check, then press Fill again: JobToFill then ${doing}.`);
  if (typed.some((b) => b.kind === 'mismatch')) return stop('The two passwords differ: fix them and press Fill again.');
  if (typed.length)
    return stop(`Fill in ${joinList(typed.map((b) => `“${b.label}”`))} and press Fill again: JobToFill then ${doing}.`);
  const waits = page.blockers.filter((b) => b.wait);
  if (waits.length) {
    flow.waiting = { token: util.uid(), frameId: page.frameId, since: Date.now() };
    flow.expires = Math.max(flow.expires, Date.now() + FLOW_WAIT + 60e3);
    const token = flow.waiting.token;
    return {
      lines: [`${waitText(waits)}: JobToFill then ${doing}.`],
      act: async () => {
        const { profile } = await store.getActive();
        await callFrames(tabId, 'accountWait', [token, { timeout: FLOW_WAIT, profile }], [page.frameId]).catch(
          () => {},
        );
      },
    };
  }
  if ((!page.ready && !page.badLogin) || !page.submit)
    return stop(`JobToFill couldn’t find the button that ${doing}: finish here yourself.`);
  if (page.kind === 'signup')
    return click('submit', `Creating your account ${at} (clicking “${page.submit}”)…`, {
      stage: 'registered',
      registered: true,
    });
  // An older "wrong password" still showing says nothing of this one.
  if (page.badLogin) flow.stale = page.notices || [];
  const yours = step.why === 'yours';
  const who = {
    host,
    portal: page.portal || '',
    url: page.url,
    username: page.username || (next && next.username) || '',
  };
  const existing = flow.existed
    ? `${site} already has an account with your email: signing in`
    : `Signing you in to ${site}`;
  return click(
    'submit',
    `${existing} with ${yours ? `the password ${page.typedAt ? 'you typed' : 'in the box'}` : passwordWords(next)} (clicking “${page.submit}”)…`,
    {
      stage: 'signin',
      signin: { ...who, at: Date.now(), ...(yours ? { hand: true } : { mark: next.mark, id: next.id }) },
      linkOpened: flow.linkOpened || flow.stage === 'link-opened',
    },
  );
}

/**
 * After a fill: start or continue the account flow for this tab. `frames` are the fill's frame reports, each
 * with the page's account state. Returns { lines, act?, clicked } or null.
 */
async function accountStep(tabId, frames, settings, opts) {
  if (opts.only) return null;
  let flow = await getFlow(tabId);
  if (settings.accountFlow === false) {
    if (flow) await endFlow(tabId);
    return null;
  }
  if (!opts.flow && !flow) return null;
  const states = frames.filter((f) => f.account).map((f) => ({ ...f.account, frameId: f.frameId }));
  const applying = states.some((s) => s.kind === 'application');
  const pick = (kind) => states.find((s) => s.kind === kind && s.pure);
  let page = applying ? null : pick('signup') || pick('login') || pick('verify') || pick('chooser');
  if (!page) {
    // (One the flow came to itself too, not one it is waiting on already.)
    const asks = !applying && !opts.pilot && !(opts.auto && flow && flow.stage === 'email-first');
    const first = asks && states.find((s) => s.emailFirst && s.username);
    if (first) return emailFirst(tabId, flow, first, opts);
    if (!flow) return null;
    // Did the site take the sign-in (or let the new account in)? Whatever page it opened on, its login is remembered.
    const at = signin.signedIn(states);
    // Nothing to tell by yet, moments after a click: the page may still be drawing itself (continueFlow looks again).
    if (!applying && !at && opts.auto) return null;
    await endFlow(tabId);
    const who = flow.signin || flow.made;
    const ask = at && who ? await signinTaken(tabId, who).catch(() => null) : null;
    const actions = ask ? ask.actions : [];
    // Say what was clicked on the way.
    const clicked = flow.clicks.map((c) => c.label);
    const lines = [
      ...((applying || at) && clicked.length
        ? [`Signed in: JobToFill clicked ${quote([...new Set(clicked)])} on the way here.`]
        : []),
      ...(ask ? [ask.line] : []),
    ];
    return lines.length ? { lines, clicked, actions } : null;
  }
  let secure = false;
  try {
    secure = isSecureUrl(new URL(page.url));
  } catch (err) {
    /* not a web page */
  }
  if (!secure) return null;
  // Never run account auto-submit on checkout pages, nor where your Google or LinkedIn account signs in.
  if (page.formKind === 'checkout' || globalThis.JTF.accounts.everyday(page.host)) {
    if (flow) await endFlow(tabId);
    return null;
  }
  if (flow && !sameFlowSite(flow, page.url, page.portal)) {
    await endFlow(tabId);
    flow = null;
    if (!opts.flow) return null;
  }
  // P0 safety: never auto-click Sign in / Create account on everyday non-job sites unless this tab is already in
  // an active job-portal flow, Quick apply, or came from a same-site job trail.
  let allowNonJob = false;
  if (!flow && !opts.quick && !page.jobPortal) {
    if (!(await onJobTrail(tabId, page.url))) return null;
    allowNonJob = true;
  }
  if (!flow) flow = newFlow(tabId, page, { quick: !!opts.quick, allowNonJob: allowNonJob || !!opts.quick });
  if (page.portal && !flow.portal) flow.portal = page.portal;
  // (SuccessFactors names the employer on the first page of its sign-in, and not always on the next.)
  page = { ...page, portal: page.portal || flow.portal };
  // (You pressed its “Sign In” yourself a moment ago, and it is thinking still: that one is waited for first.)
  const held = page.sent && !flow.signin && (await handSignin(tabId));
  if (held && held.host === page.host) flow.signin = { ...held, password: '' };
  // Each Fill you press may go the whole way again.
  if (!opts.auto) Object.assign(flow, { from: flow.clicks.length, retyped: '', pressed: Date.now() });
  if (opts.fillStartedAt) flow.fillStartedAt = opts.fillStartedAt;
  flow.waiting = null;
  const step = await flowDecide(tabId, flow, page, { auto: !!opts.auto });
  if (step.end) await endFlow(tabId);
  else await putFlow(flow);
  return step;
}

/** Did this tab come here from a job's page on the same site? */
async function onJobTrail(tabId, url) {
  const trail = await readTrail(tabId);
  const here = (url || '').split('#')[0];
  return trail.some((t) => t.url !== here && sameSite(hostOf(t.url), hostOf(url)));
}

const newFlow = (tabId, page, more) => ({
  ...{ id: util.uid(), tabId, ...flowPlace(page.url), portal: page.portal || '', clicks: [], stage: 'start' },
  ...{ startedAt: Date.now(), expires: Date.now() + FLOW_TTL },
  ...more,
});

/**
 * A sign-in that asks for the email first (iCIMS's "Next", Eightfold's): JobToFill typed it, "Next" is yours to press, and
 * the flow goes on from the page with the password, or from the box once it shows here.
 */
async function emailFirst(tabId, flow, page, opts) {
  let secure = false;
  try {
    secure = isSecureUrl(new URL(page.url));
  } catch (err) {
    /* not a web page */
  }
  if (!secure || (flow && !sameFlowSite(flow, page.url, page.portal))) return null;
  const token = util.uid();
  const waiting = { token, frameId: page.frameId, since: Date.now() };
  const on = {
    ...(flow || newFlow(tabId, page, { quick: !!opts.quick, allowNonJob: false })),
    stage: 'email-first',
    waiting,
  };
  await putFlow(on);
  const { next, firm } = await signinLook({ ...page, portal: page.portal || on.portal });
  const { profile } = await store.getActive();
  return {
    // (Oracle emails a code instead of asking for a password.)
    lines:
      (next || on.registered) && otp.familyOf(otp.site(page.host)) !== 'oracle'
        ? [`Press “${page.emailFirst}”: if ${firm || 'the site'} then asks for your password, JobToFill signs you in.`]
        : [],
    act: () =>
      callFrames(tabId, 'accountWait', [token, { timeout: FLOW_WAIT, profile, password: true }], [page.frameId]).catch(
        () => {},
      ),
  };
}

/** After the email of an email-first sign-in: is the next page one to sign in on? An application ends it: that is yours. */
async function pastEmail(tabId) {
  const { profile } = await store.getActive();
  const states = (await callFrames(tabId, 'accountState', [{ profile }]).catch(() => [])).filter(Boolean);
  if (states.some((s) => /^(login|signup|verify)$/.test(s.kind) && s.pure)) return true;
  if (states.some((s) => s.kind === 'application')) await endFlow(tabId);
  return false;
}

/** A page in the flow finished loading after one of its clicks: fill it, which takes the flow on. */
const flowTimers = new Map();
function scheduleFlow(tabId, delay) {
  clearTimeout(flowTimers.get(tabId));
  flowTimers.set(
    tabId,
    setTimeout(() => {
      flowTimers.delete(tabId);
      continueFlow(tabId).catch(() => {});
    }, delay),
  );
}

// One look at a tab's page at a time: two at once (a page load and a script-made change moments apart) would each
// decide on their own, one with a password the other has just replaced. A look asked for meanwhile comes after.
const flowBusy = new Map(); // tabId -> { n, again }
function flowEnter(tabId) {
  const busy = flowBusy.get(tabId) || { n: 0, again: false };
  busy.n++;
  flowBusy.set(tabId, busy);
}
function flowLeave(tabId) {
  const busy = flowBusy.get(tabId);
  if (!busy || --busy.n > 0) return;
  flowBusy.delete(tabId);
  // A look already scheduled (after a click, for its answer) comes anyway.
  if (busy.again && !flowTimers.has(tabId)) scheduleFlow(tabId, 300);
}

/**
 * The fill stopped to ask (“The site says you have applied to this already”), behind the sign-in: that it was taken is
 * remembered all the same. One typed by hand waits for the next time: one question at once.
 */
async function behindAsk(tabId, flow) {
  const who = flow.signin || flow.made;
  const at = signin.signedIn(await accountStates(tabId, flow));
  await endFlow(tabId);
  if (at && who && !who.hand) await signinTaken(tabId, who);
}

async function continueFlow(tabId) {
  const busy = flowBusy.get(tabId);
  if (busy) {
    busy.again = true;
    return;
  }
  flowEnter(tabId);
  try {
    // Only after one of the flow's own clicks, or yours that it goes on from (a wait it was in ended with the page it
    // was on).
    const flow = await getFlow(tabId);
    if (!flow || !(flow.clicks.length || flow.signin || flow.stage === 'email-first')) return;
    // Mid-navigation: the page's "complete" brings this back.
    const tab = await api.tabs.get(tabId).catch(() => null);
    if (!tab || tab.status === 'loading') return;
    if (flow.stage === 'email-first' && !(await pastEmail(tabId))) return;
    // A slow site's answer is waited for without filling its page again and again.
    if ((await accountStates(tabId, flow)).some((s) => s.pure && thinking(flow, s)))
      return void scheduleFlow(tabId, ANSWER_LOOK);
    // Pages built by scripts (Workday) show their form a moment after loading.
    for (let i = 0; i < 4; i++) {
      const summary = await fillTab(tabId, {
        toast: true,
        flow: true,
        auto: true,
        consents: flow.quick || undefined,
        quick: false,
      });
      if (summary.error || summary.account || !(await getFlow(tabId))) return;
      if (summary.ask) return await behindAsk(tabId, flow);
      if (summary.detected) break;
      await sleep(1500);
      if (!(await getFlow(tabId))) return;
    }
    // Nothing here is a sign-in, and nothing says it was taken: the flow is over.
    const now = await api.tabs.get(tabId).catch(() => null);
    if (now && now.status !== 'loading' && now.url === tab.url) await endFlow(tabId);
  } finally {
    flowLeave(tabId);
  }
}

/**
 * The link that verifies a new account is open in a tab beside it: once that page has loaded and done its work, close
 * it (unless it went to another site) and sign in where the account was made.
 */
async function afterVerifyLink(tabId, linkTabId) {
  const deadline = Date.now() + 30e3;
  while (linkTabId != null && Date.now() < deadline) {
    const t = await api.tabs.get(linkTabId).catch(() => null);
    if (!t || t.status === 'complete') break;
    await sleep(500);
  }
  // Pages built by scripts (Workday) check the link's token after they load.
  await sleep(4000);
  const flow = await getFlow(tabId);
  if (!flow || flow.stage !== 'link-opened') return;
  const t = linkTabId != null ? await api.tabs.get(linkTabId).catch(() => null) : null;
  if (t && sameFlowSite(flow, t.url || '', '')) await api.tabs.remove(linkTabId).catch(() => {});
  await continueFlow(tabId);
}

// The page a site's own "reset your password" email opens: the password refused there before may be right from now on.
const RESET_PAGE = /\/[^?#]*(?:password-?reset|reset-?password|(?:change|new|set|create)-?password)/i;

api.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (!info.url && info.status !== 'complete') return;
  if (info.url && RESET_PAGE.test(info.url.replace(/^https?:\/\/[^/]+/, ''))) {
    const site = signin.placeOf(hostOf(info.url), '');
    withSignins(({ places }) => {
      for (const [place, rec] of Object.entries(places))
        if (place.startsWith(site)) Object.assign(rec, { tries: [], lockedAt: 0 });
    }).catch(() => {});
  }
  if (info.status === 'complete') handLook(tabId).catch(() => {});
  const flow = await getFlow(tabId).catch(() => null);
  if (!flow) return;
  // Gone to another site (or another employer on a shared portal): the flow ends.
  const url = info.url || (tab && tab.url) || '';
  let portal = '';
  try {
    portal = globalThis.JTF.accounts.portal(url);
  } catch (err) {
    /* not a web page */
  }
  if (url && !sameFlowSite(flow, url, portal)) {
    await endFlow(tabId);
    return;
  }
  if (info.status === 'complete') scheduleFlow(tabId, 700);
  else if (info.url && tab && tab.status === 'complete') scheduleFlow(tabId, 1500); // a script-made page change
});

api.tabs.onRemoved.addListener((tabId) => {
  endFlow(tabId);
  dropHand(tabId);
  lastSecrets.delete(tabId);
  advancing.delete(tabId);
  forgetDeclines(tabId);
  // A run still asking the model for a closed tab would spend the person's credit on answers with nowhere to go.
  if (aiRunning(tabId)) aiRuns.get(tabId).controller.abort();
  aiRuns.delete(tabId);
  // So would a check or Apply for me: they stop, and nothing of theirs is kept for a tab that is gone.
  const kept = runs.get(tabId);
  if (kept && kept.state === 'running') kept.controller.abort();
  runs.delete(tabId);
  pilots.delete(tabId);
  sessionArea()
    .remove([runKey(tabId), aiRunKey(tabId)])
    .catch(() => {});
});

/** The page's CAPTCHA was solved (or its terms accepted): check the page again and take the next step. */
async function flowReady(msg, sender) {
  const tabId = sender.tab && sender.tab.id;
  const flow = await getFlow(tabId);
  if (!flow || !flow.waiting || flow.waiting.token !== msg.token) return { ok: false };
  flow.waiting = null;
  await putFlow(flow);
  const settings = await store.getSettings();
  if (msg.timedOut || settings.accountFlow === false) {
    await endFlow(tabId);
    if (msg.timedOut && flow.stage !== 'email-first')
      await showToast(tabId, 'JobToFill stopped waiting: finish signing in here yourself.', { duration: 10000 });
    return { ok: true };
  }
  // The password box of an email-first sign-in is there now: that page is filled, then signed in.
  if (flow.stage === 'email-first') {
    scheduleFlow(tabId, 300);
    return { ok: true };
  }
  const { profile } = await store.getActive();
  const [state] = await callFrames(
    tabId,
    'accountState',
    [{ profile, ignore: flowIgnore(flow) }],
    [sender.frameId],
  ).catch(() => [null]);
  const page = state && { ...state, frameId: sender.frameId, portal: state.portal || flow.portal };
  if (!page || !page.pure || !['login', 'signup', 'verify'].includes(page.kind)) {
    await endFlow(tabId);
    return { ok: false };
  }
  const step = await flowDecide(tabId, flow, page, { auto: true });
  if (step.end) await endFlow(tabId);
  else await putFlow(flow);
  if (settings.toast !== false && step.lines.length)
    await showToast(tabId, step.lines.join('\n'), { duration: step.end ? 60000 : 15000 });
  if (step.act) await step.act().catch(() => {});
  return { ok: true };
}

/** The code watcher typed in the emailed code during a flow: confirm that step ("Continue", "Verify"). */
async function otpFilled(msg, sender) {
  const tabId = sender.tab && sender.tab.id;
  const flow = await getFlow(tabId);
  if (!flow || !['registered', 'signin', 'verify'].includes(flow.stage)) return { ok: false };
  const settings = await store.getSettings();
  if (settings.accountFlow === false) return { ok: false };
  await new Promise((resolve) => setTimeout(resolve, 600));
  const { profile } = await store.getActive();
  const [state] = await callFrames(
    tabId,
    'accountState',
    [{ profile, ignore: flowIgnore(flow) }],
    [sender.frameId],
  ).catch(() => [null]);
  const room = signin.room(flow.clicks.slice(flow.from || 0), 'submit', 'verify');
  if (!state || state.kind !== 'verify' || !state.pure || !state.ready || !room) return { ok: false };
  const page = { ...state, frameId: sender.frameId };
  const step = clickStep(
    tabId,
    flow,
    page,
    'submit',
    `Entered the code from your email and clicked “${page.submit}”.`,
    { stage: 'verified' },
  );
  await putFlow(flow);
  if (settings.toast !== false) await showToast(tabId, step.lines.join('\n'), { duration: 10000 });
  await step.act();
  return { ok: true };
}

/* ------------------------------------------------------------- watchlist */

// Firms on the Discover watchlist are re-checked a few times a day; anything new shows as a number on the
// toolbar button until it's seen on the Discover page. Small firms post once a year, often quietly.
const WATCH_MINUTES = 360;
let watching = null;

function checkWatchlist() {
  // One run at a time: the alarm and "Check now" can coincide.
  if (!watching) watching = runWatchChecks().finally(() => (watching = null));
  return watching;
}

async function runWatchChecks() {
  const { discover } = globalThis.JTF;
  const list = await store.getWatchlist();
  const fetchFn = (url, init) => fetch(url, init);
  let fresh = 0;
  await discover.pool(list, 2, async (entry) => {
    const state = (await store.getWatchState(entry.id)) || {};
    const res = await discover.check({ ...entry, seen: state.seen }, { fetch: fetchFn });
    // Merged with what is stored when it is written: a "Mark as seen" pressed while this check ran stays, and a firm
    // removed meanwhile stays removed (null).
    const next = await store.setWatchState(entry.id, (now) => discover.afterCheck(now, res, Date.now()));
    if (next) fresh += next.fresh.length;
  });
  await updateBadge();
  return { checked: list.length, fresh };
}

/** The toolbar number: new roles and programmes on watched firms not yet seen. */
async function updateBadge() {
  const list = await store.getWatchlist();
  const states = await store.getWatchStates(list.map((w) => w.id));
  const n = Object.values(states).reduce((sum, st) => sum + ((st && st.fresh && st.fresh.length) || 0), 0);
  await api.action.setBadgeBackgroundColor({ color: '#2563eb' });
  await api.action.setBadgeText({ text: n ? String(Math.min(n, 99)) : '' });
  return n;
}

/* ------------------------------------------------------ application tracker */

/**
 * The application log's entry for a fill: the page, and the job (employer, role, place, posting) as already found for
 * the tab, else as the page itself names it (JTF.jobpage.applicationContext in the top frame; nothing is fetched).
 * A later step of the same application updates its entry (store.addHistory). `hosts`: the application's own frames. The
 * tab is then watched for the page that says it was sent (lib/applied-tabs.js). `letter`, `desk`: those of the application
 * (applicationHere): the entry names a letter Quick apply wrote, now or once it has, which is kept until it is sent.
 */
async function logApplication(tabId, top, filled, profileName, profileId, hosts = [], { letter, desk } = {}) {
  const { follows, ...job } = await jobHere(tabId, top, profileId);
  const trail = await readTrail(tabId).catch(() => []);
  const [sameTab, went] = await Promise.all([
    appliedTabs.current(tabId, { url: top.url, profileId, trail }).catch(() => ''),
    before.went(tabId, { ...job, url: top.url }),
  ]);
  const { anew, other, carry, passed } = went;
  const fill = { ...job, filled, profile: profileName, ...(passed.length ? { passed } : {}) };
  if (letter && letter.quick) fill.letterId = letter.id;
  const entry = await store.addHistory(fill, { sameTab, trail, follows, anew, other, carry, began: top.readyAt });
  const made = entry.date === entry.updatedAt;
  await appliedTabs.note(tabId, entry, { url: top.url, hosts, made }).catch(() => {});
  night.saw(tabId, { entry, url: top.url }).catch(() => {});
  const its = desk && (await store.patchQuickStatus(desk.tabId, desk.id, { appId: entry.id }).catch(() => null));
  // (The letter was ready while this fill was under way.)
  if (its && its.letterId && its.letterId !== entry.letterId) {
    const written = (await store.getLetters()).find((l) => l.id === its.letterId);
    if (written && written.quick) await store.tieLetter(entry.id, written.id);
  }
  // (So was the job's posting.)
  await completeEntry(tabId).catch(() => {});
  return entry;
}

/**
 * The job a tab's page is of, as the log writes it: found already for the tab, else as the page itself names it.
 * `read`: read the page whatever is known, for whether its form only follows an application already made (`follows`).
 */
async function jobHere(tabId, top, profileId, read = false) {
  const known = await knownTabJob(tabId, top.url, profileId).catch(() => null);
  const board = await boardJob(tabId, top.url);
  let page = null;
  let inner = null; // the board's own page, which names the job where the one around it says "Join us"
  if (read || !known || !known.company || !known.title) {
    const frames = await readJobPages(tabId, board ? [0, board.frameId] : [0]).catch(() => []);
    const frame = frames.find((f) => f.frameId === 0);
    page = frame && !frame.error && application.pageUrl(top.url) === application.pageUrl(frame.url) ? frame : null;
    inner = (board && frames.find((f) => f.frameId === board.frameId && !f.error)) || null;
  }
  const k = known || {};
  const p = { ...(page || {}) };
  if (inner && inner.title) Object.assign(p, { title: inner.title, company: inner.company || p.company });
  const ats = p.ats && p.ats.name ? p.ats : jobpage.ats(board ? board.url : top.url);
  const posting = p.posting && p.posting.url ? p.posting.url : board ? board.url : '';
  // When its form closes, as the posting or Trackr says. (None says nothing: a date known before stays.)
  const closes = k.closes || (p.posting && p.posting.closes) || '';
  return {
    url: top.url,
    host: top.host,
    title: top.title,
    profileId,
    company: String(k.company || p.company || '').slice(0, 120),
    role: String(k.title || p.title || '').slice(0, 160),
    location: String(k.location || p.location || '').slice(0, 120),
    jobUrl: k.url && k.url !== top.url ? k.url : posting || p.canonical || '',
    ats: ats.name || '',
    jobId: String(ats.jobId || (p.jobIds || [])[0] || ''),
    atsCompany: ats.company || '',
    ...(closes ? { closes } : {}),
    follows: !!page && globalThis.JTF.tabJobs.isFollowUp(page),
  };
}

/** Applications, at one of them: a tab that shows it is brought forward, else a new one is opened. */
async function openApplications(id) {
  const url = api.runtime.getURL('tracker/tracker.html');
  const open = api.runtime.getContexts ? await api.runtime.getContexts({ contextTypes: ['TAB'] }).catch(() => []) : [];
  const there = open.find((c) => c.tabId >= 0 && String(c.documentUrl || '').split(/[?#]/)[0] === url);
  const at = `${url}${id ? `#app-${id}` : ''}`;
  if (!there) return void (await api.tabs.create({ url: at }));
  await api.tabs.update(there.tabId, { active: true, url: at });
  await api.windows.update(there.windowId, { focused: true }).catch(() => {});
}

/**
 * The job behind the form in a tab is known now, by the AI's answers, a letter or the studio: its entry of the log gets
 * what it had to leave empty, the day the form closes above all (tab-jobs.js completion). No new fill, nothing fetched.
 */
async function completeEntry(tabId) {
  const [tab, settings] = await Promise.all([api.tabs.get(tabId).catch(() => null), store.getSettings()]);
  if (!tab || settings.logApplications === false) return;
  const at = { url: tab.url, profileId: settings.activeProfileId, trail: await readTrail(tabId).catch(() => []) };
  const id = await appliedTabs.current(tabId, at);
  const job = id && (await knownTabJob(tabId, at.url, at.profileId));
  const { tabJobs, tracker } = globalThis.JTF;
  const add = (list) => tabJobs.completion(tracker.keeper(list, id), job);
  if (!job || !add(await store.getHistory())) return;
  await store.updateHistory((list) => {
    const app = tracker.keeper(list, id);
    const more = add(list);
    return list.map((a) => (more && a === app ? { ...a, ...more } : a));
  });
}

api.storage.onChanged.addListener((changes, where) => {
  if (where !== 'session') return;
  for (const [key, { newValue }] of Object.entries(changes))
    if (key.startsWith('tabjob:') && newValue && newValue.job)
      completeEntry(Number(key.slice('tabjob:'.length))).catch(() => {});
});

// The inbox is read every few hours while the tracker is on, and when its page opens or asks.
const TRACK_MINUTES = 180;
// The first look goes back to the oldest application still open, at most this far; each look after starts an hour
// before the last one ended, so a message that arrived late is still seen.
const TRACK_BACK = 120 * 24 * 3600 * 1000;
const TRACK_OVERLAP = 3600 * 1000;
// Per look: messages listed (newest first, without their bodies), and messages read in full.
const TRACK_LIST = 2000;
const TRACK_READ = 60;
let tracking = null;

/** Read the inbox for news of the applications in the log (one look at a time: the alarm and the page can coincide). */
function checkApplications(opts) {
  if (!tracking) tracking = runTracker(opts).finally(() => (tracking = null));
  return tracking;
}

/** What a message's sender looks like on the tracker page: "Jane Street Recruiting <recruiting@janestreet.com>". */
const senderLine = (from) =>
  []
    .concat(from || [])
    .map((f) => (f && f.name ? `${f.name} <${f.email || ''}>` : (f && f.email) || ''))
    .filter(Boolean)
    .join(', ');

/** The date an email gives for a test, an interview or an offer, with its link (when.js): read once it is known whose it is. */
const dateIn = (n, app) =>
  globalThis.JTF.when.read({
    kind: n.kind,
    subject: n.subject,
    text: n.text,
    html: n.html,
    sentAt: n.at,
    from: n.fromList,
    employer: globalThis.JTF.tracker.employerOf(app),
  });

// How far back, and how many, of the emails seen before their dates were read are read again for them.
const DATES_BACK = 14 * 24 * 3600 * 1000;
const DATES_READ = 30;

/**
 * Once, at the first look at the inbox after reading dates came: the tests, interviews and offers of the last fortnight
 * still going, read again for the dates their emails gave. An email deleted since is passed over; an inbox that can't
 * be reached leaves it for the next look.
 */
async function readDates(config) {
  const { tracker } = globalThis.JTF;
  if ((await store.getTracker()).datesRead) return;
  const since = Date.now() - DATES_BACK;
  const dated = (a, e) => (a.dates || []).some((d) => d.id === e.messageId);
  const emails = (await store.getHistory())
    .filter((a) => !a.old && !tracker.OUTCOMES.includes(tracker.settle({ ...a }).stage))
    .flatMap((a) => (a.events || []).map((e) => ({ app: a, e })))
    .filter(({ app, e }) => /^(?:test|interview|offer)$/.test(e.kind) && !e.ignored && e.at >= since && !dated(app, e))
    .filter(({ e }) => e.messageId)
    .sort((x, y) => x.e.at - y.e.at)
    .slice(-DATES_READ);
  const found = [];
  for (const { app, e } of emails) {
    let full;
    try {
      full = await nylas.message(config, e.messageId);
    } catch (err) {
      if (err && err.status === 404) continue;
      return;
    }
    const text = tracker.plainText(full.body || full.snippet);
    const n = { ...e, subject: full.subject, text, html: full.body, fromList: full.from };
    found.push({ id: app.id, event: { ...e, date: dateIn(n, app) } });
  }
  if (found.some(({ event }) => event.date))
    await store.updateHistory((list) => {
      for (const { id, event } of found) {
        const to = tracker.keeper(list, id);
        if (to) list[list.indexOf(to)] = tracker.settle({ ...tracker.takeDate(to, event) });
      }
      return list;
    });
  await store.setTracker({ datesRead: Date.now() });
}

/**
 * One look at the inbox (Settings › Application log › "Follow my applications in my inbox"): the messages since the
 * last look, listed without their bodies; those from a recruiting system or naming an employer applied to read in
 * full; each one sorted (tracker.classify) and put on its application (tracker.match, tracker.advance), with the date it
 * gives for a test, an interview or an offer (when.read). One that is
 * news but could be no application or several waits under "Unsorted" for you. Nothing is sent, moved, marked or
 * deleted, and nothing goes to the AI. → { read, looked, news, matched, unsorted, more, error }.
 */
async function runTracker() {
  const { tracker } = globalThis.JTF;
  const settings = await store.getSettings();
  if (!settings.trackApplications) return { off: true };
  const config = await otpReady();
  if (!config) return { error: 'Connect your inbox first (Settings › Email codes).' };
  await readDates(config);
  const state = await store.getTracker();
  const apps = await store.getHistory();
  const now = Date.now();
  if (!apps.length) {
    const run = { at: now, read: 0, looked: 0, news: 0, matched: 0, unsorted: 0, more: 0 };
    await store.setTracker({ lastRun: run, checkedAt: now });
    return run;
  }
  const open = apps.filter((a) => !['rejected', 'withdrawn', 'offer'].includes(tracker.settle({ ...a }).stage));
  const oldest = Math.min(...(open.length ? open : apps).map((a) => a.date || now));
  const since = state.checkedAt ? state.checkedAt - TRACK_OVERLAP : Math.max(oldest - 86400000, now - TRACK_BACK);
  // The stretches of mail still to read: since the last look, then any a look before ran out of room for.
  const windows = [{ after: since, before: 0 }, ...(state.windows || [])];
  const later = [];
  const seen = new Set(state.seen || []);
  const listed = [];
  try {
    for (const w of windows) {
      if (listed.length >= TRACK_LIST) {
        later.push(w);
        continue;
      }
      let token = '';
      const got = [];
      do {
        const page = await nylas.listMessages(config, { since: w.after, until: w.before, pageToken: token });
        got.push(...page.messages);
        token = page.next;
      } while (token && listed.length + got.length < TRACK_LIST);
      listed.push(...got);
      // Newest first: what this look had no room for is older than the last message listed.
      if (token && got.length) later.push({ after: w.after, before: Math.min(...got.map((m) => m.date || 0)) * 1000 });
    }
  } catch (err) {
    const error = String((err && err.message) || err);
    await store.setTracker({ lastRun: { at: now, error } });
    return { error };
  }
  const me = config.email || '';
  // Oldest first, so each application's events land in the order they happened.
  const worth = listed
    .filter((m) => !seen.has(m.id) && tracker.worth(m, apps, { me }))
    .sort((a, b) => (a.date || 0) - (b.date || 0));
  const reading = worth.slice(0, TRACK_READ);
  // Those left unread are listed again next time (the ones read are remembered as seen).
  const left = worth.slice(TRACK_READ);
  if (left.length)
    later.push({ after: (left[0].date || 0) * 1000 - 1000, before: (left[left.length - 1].date || 0) * 1000 + 1000 });
  const news = [];
  const done = [];
  let failed = 0;
  for (const m of reading) {
    let full;
    try {
      full = await nylas.message(config, m.id);
    } catch (err) {
      failed++;
      continue;
    }
    done.push(m.id);
    const text = tracker.plainText(full.body || full.snippet || m.snippet);
    const what = tracker.classify({ from: full.from, subject: full.subject, text });
    if (!what.kind) continue;
    const at = (full.date || m.date || 0) * 1000;
    news.push({
      messageId: m.id,
      at,
      from: senderLine(full.from),
      fromList: full.from,
      subject: full.subject || m.subject,
      text,
      html: full.body,
      ...what,
    });
  }
  // Put on their applications, against the log as it is now (a stage set by hand meanwhile stays).
  let matched = 0;
  const placed = new Set();
  const unsorted = [];
  await store.updateHistory((list) => {
    const byId = new Map(list.map((a) => [a.id, a]));
    for (const n of news) {
      const hit = tracker.match({ from: n.fromList, subject: n.subject, text: n.text, at: n.at }, list);
      if (hit && hit.id && byId.has(hit.id)) {
        const app = byId.get(hit.id);
        const next = tracker.advance(app, { ...n, why: hit.why, date: dateIn(n, app) });
        byId.set(hit.id, next);
        list[list.findIndex((a) => a.id === hit.id)] = next;
        matched++;
        placed.add(n.messageId);
      } else if (n.kind !== 'received' || (n.fromList || []).some((f) => tracker.fromSystem(f && f.email))) {
        // News for no application or for several: yours to sort. A bare "Thank you for applying" from a sender no
        // fill names (a newsletter sign-up, a credit card) only when a recruiting system sent it.
        unsorted.push({
          messageId: n.messageId,
          at: n.at,
          from: n.from,
          subject: n.subject,
          quote: n.quote,
          kind: n.kind,
          detail: n.detail,
          apps: (hit && hit.ambiguous) || [],
          why: (hit && hit.why) || 'it names no employer you applied to',
        });
      }
    }
    return list;
  });
  const run = {
    at: now,
    since,
    read: listed.length,
    looked: done.length,
    news: news.length,
    matched,
    unsorted: unsorted.length,
    // Emails left for the next look (one look reads TRACK_READ in full), and whether older mail is still to list.
    more: left.length + failed,
    behind: later.length > (left.length ? 1 : 0),
  };
  await store.setTracker((t) => ({
    ...t,
    checkedAt: now,
    windows: later.slice(0, 8),
    seen: [...(t.seen || []), ...done],
    // (An email read again, after a backup brought the log back, may be here already.)
    unsorted: [
      ...unsorted,
      ...(t.unsorted || []).filter(
        (u) => !placed.has(u.messageId) && !unsorted.some((x) => x.messageId === u.messageId),
      ),
    ],
    lastRun: run,
  }));
  return run;
}

/**
 * A date of an application changed on the tracker page: set by hand ('date-set', msg.date), done or not after all
 * ('date-done'), removed ('date-drop'), or which one it is of those an email gives ('date-answer', msg.at).
 */
async function editDates(msg) {
  const { tracker } = globalThis.JTF;
  const now = Date.now();
  const CHANGES = {
    'date-set': (a) => tracker.setDate(a, { ...msg.date, id: (msg.date && msg.date.id) || `you:${util.uid()}` }, now),
    'date-done': (a) => tracker.doneDate(a, msg.dateId, msg.on !== false, now),
    'date-drop': (a) => tracker.dropDate(a, msg.dateId),
    'date-answer': (a) => tracker.answerDate(a, msg.dateId, Number(msg.at) || 0, now),
  };
  if (!Object.hasOwn(CHANGES, msg.action)) return { ok: false };
  const undo = { was: [], now: [] };
  await store.updateHistory((list) => {
    const to = tracker.keeper(list, msg.id);
    return list.map((a) => {
      const next = a === to ? CHANGES[msg.action](a) : a;
      if (next !== a) {
        undo.was.push(a);
        undo.now.push(next);
      }
      return next;
    });
  });
  return { ok: undo.now.length > 0, undo };
}

/** What of all the applications can't wait (lib/due.js), for the popup: { id, text }, or { text: '' } on most days. */
async function pressing() {
  const { due, jobs } = globalThis.JTF;
  const { profile } = await store.getActive();
  const apps = (await store.getHistory()).filter((a) => !a.profileId || a.profileId === profile.id);
  const first = due.pressing(
    apps,
    Date.now(),
    jobs.deadlines(apps, jobs.restore(await store.getShortlist(profile.id))),
  );
  return first ? { id: first.app.id, text: first.text } : { text: '' };
}

/**
 * The tracker page's changes, made here so they never cross a look at the inbox writing the log: a stage set by hand
 * (or cleared), notes, an application removed; applications you say you sent (`ids`), or that what you pressed didn't
 * go through ('not-sent'), old attempts restored or deleted, and any of these taken back (`undo`: what the change gave
 * back, { was, now }: tracker.takeBack); an unsorted email put on an application, added as a new one, or set aside.
 */
async function editApplications(msg) {
  if (/^date-/.test(msg.action)) return editDates(msg);
  const { tracker } = globalThis.JTF;
  const now = Date.now();
  if (msg.action === 'put-back') {
    await store.updateHistory((list) => tracker.takeBack(list, msg.undo));
    return { ok: true };
  }
  // Your word that it went, as the page's would be: news in emails from before you said so still counts.
  // (On the day you pressed what sends it, where that is known.)
  const sentByYou = (a) =>
    tracker.advance(a.manual && a.manual.stage === 'filled' ? { ...a, manual: null } : a, {
      kind: 'sent',
      at: (a.pressed && a.pressed.at) || a.updatedAt || a.date || now,
      subject: 'You said you sent it',
      from: 'you',
      messageId: `you:${a.id}`,
    });
  const CHANGES = {
    sent: sentByYou,
    // (Answered here, the same isn't asked again on its form tomorrow: lib/before.js.)
    'not-sent': (a) =>
      a.pressed ? { ...a, pressed: undefined, passed: [...new Set([...(a.passed || []), 'filled'])], asked: now } : a,
    restore: (a) => tracker.restore(a, now),
    'delete-old': (a) => (a.old ? null : a),
    remove: () => null,
    notes: (a) => ({ ...a, notes: String(msg.notes || '').slice(0, 4000) }),
    stage: (a) => tracker.setStage(a, msg.stage || null, now),
  };
  if (Object.hasOwn(CHANGES, msg.action)) {
    const undo = { was: [], now: [] };
    const ids = new Set([].concat(msg.ids || msg.id || []));
    await store.updateHistory((list) => {
      // The copy of a merged entry was sent when the one it went into was.
      if (msg.action === 'sent') for (const id of [...ids]) ids.add((tracker.keeper(list, id) || {}).id);
      return list.flatMap((a) => {
        if (!ids.has(a.id) || (msg.action === 'sent' && a.old && a.old.into)) return [a];
        const next = CHANGES[msg.action](a);
        if (next !== a) undo.was.push(a);
        if (next && next !== a) undo.now.push(next);
        return next ? [next] : [];
      });
    });
    if (msg.action === 'sent') for (const id of ids) await records.sent({ appId: id });
    if (msg.action === 'remove' || msg.action === 'delete-old') await store.forgetPast(undo.was);
    return { ok: true, undo };
  }
  if (msg.action === 'assign' || msg.action === 'dismiss') {
    const t = await store.getTracker();
    const u = (t.unsorted || []).find((x) => x.messageId === msg.messageId);
    if (!u) return { ok: false };
    if (msg.action === 'assign') {
      const event = { ...u, at: u.at || now };
      await store.updateHistory((list) => {
        if (msg.id === 'new') {
          const company = String(msg.company || '').trim() || 'Unknown employer';
          return [
            tracker.advance(
              {
                id: util.uid(),
                date: u.at || now,
                updatedAt: now,
                url: '',
                host: '',
                title: u.subject,
                filled: 0,
                company,
                role: '',
                added: 'email',
              },
              event,
            ),
            ...list,
          ];
        }
        const to = tracker.keeper(list, msg.id);
        return list.map((a) => (a === to ? tracker.advance(a, event) : a));
      });
    }
    await store.setTracker((s) => ({
      ...s,
      unsorted: (s.unsorted || []).filter((x) => x.messageId !== msg.messageId),
    }));
    return { ok: true };
  }
  return { ok: false };
}

/* -------------------------------------------------------------- messages */

const sum = (frames, key) => frames.reduce((n, f) => n + (f[key] || 0), 0);

const tabIdOf = async (msg) => (msg && msg.tabId != null ? msg.tabId : activeTabId());

const HANDLERS = {
  // From the popup and settings page.
  // Fill this page: the rules, the AI's answers, then the check (see checkAfter).
  'jtf:fill': async (msg) => {
    const tabId = await tabIdOf(msg);
    if (tabId == null) return { error: CANT_RUN };
    if (msg.before) await before.answer(tabId, msg.before);
    return fillTab(tabId, {
      toast: !!msg.toast,
      by: msg.by || 'popup',
      flow: true,
      check: msg.check !== false,
      forceAi: !!msg.ai,
      cardId: msg.cardId || null,
    });
  },
  'jtf:autopilot': async (msg) => {
    const tabId = await tabIdOf(msg);
    if (tabId != null && msg.before) await before.answer(tabId, msg.before);
    return tabId == null ? { error: CANT_RUN } : autopilot(tabId, { by: 'popup' });
  },
  'jtf:run-status': async (msg) => {
    const tabId = await tabIdOf(msg);
    return { run: tabId == null ? null : await runStatus(tabId) };
  },
  'jtf:run-stop': async (msg) => {
    const tabId = await tabIdOf(msg);
    if (tabId == null) return { stopped: false };
    const run = runs.get(tabId);
    if (!run || run.state !== 'running') {
      // A card left showing a run this worker never started (it was restarted mid-run): it is closed now.
      const view = await runStatus(tabId);
      if (view) api.runtime.sendMessage({ type: 'jtf:run-progress', tabId, run: view }).catch(() => {});
      return { stopped: false };
    }
    run.controller.abort();
    const ai = aiRuns.get(tabId);
    if (ai && ai.status === 'running') ai.controller.abort();
    // Apply for me's sign-in goes no further either.
    if (run.kind === 'auto') {
      clearTimeout(flowTimers.get(tabId));
      flowTimers.delete(tabId);
      endFlow(tabId).catch(() => {});
    }
    // Said at once, whatever the run was waiting on.
    finishRun(tabId, run, 'stopped', 'Stopped. What’s filled in stays: carry on yourself.', { code: 'stopped' });
    return { stopped: true };
  },
  'jtf:undo': async (msg) => {
    const tabId = await tabIdOf(msg);
    if (tabId == null) return { error: CANT_RUN };
    // A check or Apply for me still going would put back what this takes back: it stops first.
    const run = runs.get(tabId);
    if (run && run.state === 'running') {
      run.controller.abort();
      finishRun(tabId, run, 'stopped', 'Undone: stopped there.', { code: 'undone' });
    }
    return { undone: sum(await callFrames(tabId, 'undo'), 'undone') };
  },
  'jtf:inspect': async (msg) => {
    const tabId = await tabIdOf(msg);
    if (tabId == null) return { error: CANT_RUN };
    const { profile, settings } = await store.getActive();
    const frames = await callFrames(tabId, 'inspect', [{ profile, settings, docs: await store.docInfo(profile.id) }]);
    return {
      on: frames.some((f) => f.on),
      detected: sum(frames, 'detected'),
      formKind: pickFormKind(frames),
      pendingEditsCount: sum(frames, 'pendingEditsCount'),
      emptyRequiredCount: sum(frames, 'emptyRequiredCount'),
    };
  },
  'jtf:step-state': async (msg) => {
    const tabId = await tabIdOf(msg);
    if (tabId == null) return { error: CANT_RUN };
    const { profile } = await store.getActive();
    const tab = await api.tabs.get(tabId).catch(() => null);
    const hosts = initialApplicationHosts(tab && tab.url, msg.applicationHosts);
    const states = await callFrames(tabId, 'stepState', [{ profile, applicationHosts: hosts }]);
    const formKind = pickFormKind(states);
    const primary =
      states.find((s) => s.application && s.next) ||
      states.find((s) => s.application) ||
      states.find((s) => s.frameId === 0) ||
      states[0] ||
      {};
    return {
      formKind,
      pendingEditsCount: sum(states, 'pendingEditsCount'),
      emptyRequiredCount: sum(states, 'emptyRequiredCount'),
      application: !!primary.application,
      fields: sum(states, 'fields'),
      next: primary.next || '',
      final: !!primary.final,
      progress: primary.progress || null,
    };
  },
  'jtf:jump-next-required': async (msg) => {
    const tabId = await tabIdOf(msg);
    if (tabId == null) return { error: CANT_RUN };
    const { profile } = await store.getActive();
    const frames = await callFrames(tabId, 'jumpNextRequired', [{ profile }]);
    const hit = frames.find((f) => f && f.ok);
    const remaining = sum(frames, 'remaining');
    return hit
      ? { ok: true, label: hit.label || '', frameId: hit.frameId, remaining }
      : { ok: false, label: '', frameId: null, remaining: 0 };
  },
  'jtf:save-learned': async (msg) => {
    const profilePatches = msg.profilePatches || {};
    const customAnswers = Array.isArray(msg.customAnswers) ? msg.customAnswers : [];
    const patchCount = Array.isArray(profilePatches) ? profilePatches.length : Object.keys(profilePatches || {}).length;
    let updated;
    if (typeof store.mergeLearned === 'function') {
      updated = await store.mergeLearned(msg.profileId || null, { profilePatches, customAnswers });
    } else {
      const all = await store.loadAll();
      const targetId = (msg.profileId && all.profiles[msg.profileId] && msg.profileId) || all.settings.activeProfileId;
      const prof = all.profiles[targetId] || (await store.getActive()).profile;
      const next = structuredClone(prof);
      const entries = Array.isArray(profilePatches)
        ? profilePatches.map((p) => [p && p.path, p && p.value])
        : Object.entries(profilePatches || {});
      const FORBIDDEN_PATH = /(^|\.)(__proto__|constructor|prototype)(\.|$)|^(account|cc|passwords|cards)\b/i;
      for (const [p, v] of entries) {
        if (!p || typeof p !== 'string' || FORBIDDEN_PATH.test(p) || util.isBlank(v)) continue;
        util.setPath(next, p, String(v));
      }
      const list = Array.isArray(next.customAnswers) ? next.customAnswers.slice() : [];
      const now = Date.now();
      for (const ca of customAnswers) {
        const q = String((ca && ca.question) || '').trim();
        const ans = String((ca && (ca.answer != null ? ca.answer : ca.value)) || '').trim();
        if (!q || !ans) continue;
        if (/\b(password|passcode|otp|card number|cvv|cvc|ssn|social security)\b/i.test(q)) continue;
        const scope = ca.scope === 'host' ? 'host' : 'any';
        const host = scope === 'host' ? String(ca.host || '').trim() : '';
        const normQ = util.normalize(q);
        const idx = list.findIndex(
          (x) =>
            (ca.replaces && x.id === ca.replaces) ||
            (util.normalize(x.question || '') === normQ && (x.scope || 'any') === scope && (x.host || '') === host),
        );
        const entry = {
          id: idx >= 0 && list[idx].id ? list[idx].id : util.uid(),
          question: q,
          answer: ans,
          scope,
          host,
          matchMode: ca.matchMode || 'fuzzy',
          source: 'learned',
          updatedAt: now,
        };
        if (idx >= 0) list[idx] = { ...list[idx], ...entry };
        else list.push(entry);
      }
      next.customAnswers = list;
      updated = await store.saveProfile(next);
    }
    return {
      ok: true,
      saved: patchCount + customAnswers.length,
      profileId: updated && updated.id,
      profileName: updated && updated.name,
    };
  },
  'jtf:backup': () => writeBackup({ force: true }),
  'jtf:snapshot': (msg) => snapshotTab(msg.tabId, { returnHtml: !!msg.returnHtml, saveAs: msg.saveAs !== false }),
  'jtf:pagemap': (msg) => pageMapTab(msg.tabId, { values: msg.values, maxChars: msg.maxChars }),
  'jtf:pagemap-marks': (msg) => pageMapMarks(msg.tabId, !!msg.on, { values: msg.values, maxChars: msg.maxChars }),
  'jtf:pagemap-reveal': (msg) => pageMapReveal(msg.tabId, msg.frameId, msg.ref),
  ...sheets.handlers,
  ...lastLook.handlers,
  ...reworks.handlers,
  ...records.handlers,
  ...night.handlers,
  'jtf:job-context': (msg) => jobContext(msg.tabId),
  'jtf:find-job': (msg) => findJob(msg.tabId, { pasted: msg.pasted, again: msg.again }),
  'jtf:attach': (msg) => attachLetter(msg.tabId, msg.letterId, msg.confirmedUrl),
  'jtf:keep': keepEdits,
  'jtf:letter-pdf': letterPdf,
  // (A run this worker holds is told at once: only one it has forgotten has to be fetched.)
  'jtf:ai-status': (msg) => {
    const run = aiRuns.get(msg.tabId);
    return run ? { run: runView(run) } : keptAiRun(msg.tabId).then((kept) => ({ run: kept }));
  },
  'jtf:ai-answer': async (msg) => {
    if (msg.before) await before.answer(msg.tabId, msg.before);
    return answerPage(msg.tabId, { toast: !!msg.toast, by: 'popup' });
  },
  // What is asked before an application is begun (lib/before.js): the popup's and the panel's view of it, the studio's
  // look before it writes, and an answer that begins nothing here ("I sent it", or one the asking page goes on from).
  'jtf:before': async (msg) => ({ view: await before.view(msg.tabId, { names: msg.names !== false }) }),
  'jtf:pressing': pressing,
  'jtf:before-ask': async (msg) => (await before.ask(msg.tabId, 'letter', { toast: false })) || {},
  'jtf:before-answer': (msg) => before.answer(msg.tabId, msg.press),
  'jtf:ai-stop': (msg) => {
    const run = aiRuns.get(msg.tabId);
    if (run && run.status === 'running') run.controller.abort();
    return { stopped: !!run };
  },
  'jtf:quick-start': async (msg) => {
    if (msg.before) await before.answer(msg.tabId, msg.before);
    return quickStart(msg.tabId, { by: 'popup' });
  },
  'jtf:desk': (msg) => deskView(msg.tabId),
  'jtf:card': (msg) => cardAction(msg.tabId, msg.press),
  'jtf:card-action': (msg, sender) =>
    msg.press === 'stop' ? HANDLERS['jtf:run-stop']({ tabId: sender.tab.id }) : cardAction(sender.tab.id, msg.press),
  'jtf:quick-fill': (msg) => quickFill(msg.tabId, msg.letterId, msg),
  'jtf:quick-fail': (msg) => quickFail(msg.tabId, msg.run, String(msg.message || 'it couldn’t go on'), msg),
  'jtf:toast': async (msg) => (
    await showToast(msg.tabId, String(msg.message || ''), { duration: 10000 }),
    { ok: true }
  ),
  'jtf:watch-check': () => checkWatchlist(),
  // The tracker page: a look at the inbox, and its changes to the log (see editApplications).
  'jtf:tracker-check': () => checkApplications(),
  'jtf:tracker-edit': (msg) => editApplications(msg),
  // The popup: how many applications from before are waiting for you to say which were sent (housekeeping.js earlier).
  'jtf:earlier': async () => {
    const tidy = await store.getTidy();
    const quiet = tidy.asked || tidy.hinted || !tidy.since;
    const list = quiet ? [] : globalThis.JTF.housekeeping.earlier(await store.getHistory(), tidy);
    return { count: list.length, since: tidy.since || 0 };
  },
  'jtf:watch-badge': async () => ({ fresh: await updateBadge() }),
  'jtf:learn': async (msg) => {
    const tabId = await tabIdOf(msg);
    if (tabId == null) return { error: CANT_RUN };
    const { profile } = await store.getActive();
    const frames = await callFrames(tabId, 'learn', [{ profile }]);
    const profileFill = [];
    const profileUpdate = [];
    const customAnswers = [];
    let skippedSensitive = 0;
    const seenFill = new Set();
    const seenUpd = new Set();
    const seenCustom = new Set();
    for (const f of frames) {
      skippedSensitive += f.skippedSensitive || 0;
      for (const item of f.profileFill || []) {
        if (item.path && !seenFill.has(item.path)) {
          seenFill.add(item.path);
          profileFill.push(item);
        }
      }
      for (const item of f.profileUpdate || []) {
        if (item.path && !seenUpd.has(item.path)) {
          seenUpd.add(item.path);
          profileUpdate.push(item);
        }
      }
      for (const item of f.customAnswers || []) {
        const k = util.normalize(item.question || '');
        if (k && !seenCustom.has(k)) {
          seenCustom.add(k);
          customAnswers.push(item);
        }
      }
    }
    const items = [...profileFill, ...profileUpdate, ...customAnswers];
    return { profileFill, profileUpdate, customAnswers, skippedSensitive, items, suggestions: items };
  },
  // From content scripts, during a fill.
  'jtf:secrets': secretsFor,
  'jtf:document': documentFor,
  'jtf:otp': otpFor,
  'jtf:otp-claim': otpClaim,
  'jtf:otp-filled': otpFilled,
  'jtf:flow-ready': flowReady,
  'jtf:signin-noted': signinNoted,
  // The page of an application in the log: the person pressed what sends it, the page turned that down or says it went, a
  // frame of it loaded again (lib/applied-tabs.js).
  'jtf:sent-press': (msg, sender) => appliedTabs.pressed(msg, sender),
  'jtf:sent-refused': (msg, sender) => appliedTabs.refused(msg, sender),
  'jtf:sent-seen': async (msg, sender) => {
    const r = await appliedTabs.seen(msg, sender);
    if (r.ok) await records.sent({ tabId: sender.tab.id, appId: r.id }).catch(() => {});
    return r;
  },
  'jtf:sent-frame': async (msg, sender) => {
    await appliedTabs.watch(sender.tab.id);
    return { ok: true };
  },
  // What the fills put in was taken back, from the popup or the page's own toast.
  'jtf:undone': async (msg, sender) => ({ ok: await appliedTabs.undone(sender) }),
  // A written answer of the AI's was changed in the form: it is remembered as the person left it.
  'jtf:answer-edited': async (msg, { tab }) => {
    const { profile } = await store.getActive();
    const where = { profileId: profile.id, tabId: tab.id, url: tab.url, pageTitle: tab.title };
    where.trail = await readTrail(tab.id);
    return { ok: await store.editAnswer(where, { key: String(msg.key), value: String(msg.value) }) };
  },
  // The page went on emptying boxes a fill had filled, and they were given up (content/keep.js).
  'jtf:emptied': (msg, sender) => pageEmptied(sender.tab.id, msg.fields),
  // An upload sent the page away to be read, during a fill (see refill).
  'jtf:reloading': (msg, sender) => {
    if (!fillInProgress(sender)) return { ok: false };
    const docs = [].concat(msg.docs || []).map(String);
    pageReloads.set(sender.tab.id, { frameId: sender.frameId || 0, docs, loadedAt: Number(msg.loadedAt) || 0 });
    const watch = reloadWatch.get(sender.tab.id);
    if (watch) watch();
    return { ok: true };
  },
};

// Contract 4 action aliases accepted alongside canonical `jtf:*` message types.
const ACTION_TYPES = {
  fill: 'jtf:fill',
  stepState: 'jtf:step-state',
  jumpNextRequired: 'jtf:jump-next-required',
  saveLearned: 'jtf:save-learned',
  learn: 'jtf:learn',
  inspect: 'jtf:inspect',
  undo: 'jtf:undo',
};

// prettier-ignore
const CONTENT_ONLY = new Set([
  'jtf:secrets', 'jtf:document', 'jtf:otp', 'jtf:otp-claim', 'jtf:otp-filled', 'jtf:flow-ready', 'jtf:reloading',
  'jtf:sent-press', 'jtf:sent-refused', 'jtf:sent-seen', 'jtf:sent-frame', 'jtf:undone',
  'jtf:emptied', 'jtf:answer-edited', 'jtf:card-action', 'jtf:sheet-left', 'jtf:signin-noted',
]);
const isExtensionPage = (sender) => !!sender.url && sender.url.startsWith(api.runtime.getURL(''));
const isContentScript = (sender) => !!sender.tab && !isExtensionPage(sender);

// The popups open now, by the name each gives with what it sends.
const popups = new Set();
api.runtime.onConnect.addListener((port) => {
  if (!port.name.startsWith('jtf-popup:')) return;
  popups.add(port.name);
  port.onDisconnect.addListener(() => popups.delete(port.name));
});

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const type = msg && (msg.type || (msg.action && ACTION_TYPES[msg.action]));
  const handler = type && HANDLERS[type];
  if (!handler || sender.id !== api.runtime.id) return false;
  const allowed = CONTENT_ONLY.has(type) ? isContentScript(sender) : isExtensionPage(sender);
  if (!allowed) return false;
  Promise.resolve()
    .then(() => handler(msg, sender))
    .then((r) => {
      // Asked of a popup that has closed meanwhile (a click on the page is enough): on the page, or nobody would know.
      if (r && r.ask && msg.popup && !popups.has(msg.popup)) before.show(msg.tabId).catch(() => {});
      return r;
    })
    .then(sendResponse, async (err) => sendResponse({ error: await explainError(err, msg.tabId) }));
  return true;
});

/* --------------------------------------------------- shortcuts and menus */

/**
 * Open the panel beside a page. The browser allows it only within the press that asked, so nothing is waited for first.
 * Chrome's panel is that tab's own; Firefox's sidebar is the window's, and follows the tab you are on; a Chrome whose
 * panel can't be opened from here (before 116) gets a small window. (The popup's own: panel/open.js.)
 */
function openPanel(tab) {
  const failed = (err) => console.warn('JobToFill: could not open the panel:', err);
  if (api.sidebarAction) return void api.sidebarAction.open().catch(failed);
  if (!tab || tab.id == null) return;
  const path = `panel/panel.html?tab=${tab.id}`;
  if (api.sidePanel && api.sidePanel.open) {
    api.sidePanel.setOptions({ tabId: tab.id, path, enabled: true }).catch(failed);
    api.sidePanel.open({ tabId: tab.id }).catch(failed);
  } else api.windows.create({ type: 'popup', width: 400, height: 760, url: api.runtime.getURL(path) }).catch(failed);
}

api.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'open-panel') return openPanel(tab);
  const tabId = await activeTabId();
  if (tabId != null && command === 'fill-page') await fillTab(tabId, { toast: true, flow: true });
});

let menuQueue = Promise.resolve();
function createMenus() {
  menuQueue = menuQueue
    .catch(() => {})
    .then(async () => {
      await api.contextMenus.removeAll();
      const { profile } = await store.getActive().catch(() => ({ profile: null }));
      const add = (props) => api.contextMenus.create(props);
      add({ id: 'jtf-fill', title: 'Fill this page', contexts: ['page', 'editable', 'frame'] });
      add({ id: 'jtf-panel', title: 'Open JobToFill beside the page', contexts: ['page', 'editable', 'frame'] });
      add({ id: 'jtf-insert', title: 'Insert from profile', contexts: ['editable'] });
      const types = [...INSERT_TYPES];
      const b = profile && profile.billing;
      if (b && b.sameAsShipping === false && (b.line1 || b.city || b.postalCode)) {
        const idx = types.indexOf('address.country');
        types.splice(idx >= 0 ? idx + 1 : types.length, 0, 'billing.address');
      }
      for (const type of types) {
        add({ id: 'jtf-insert:' + type, parentId: 'jtf-insert', title: menuLabelFor(type), contexts: ['editable'] });
      }
      const saved = ((profile && profile.customAnswers) || [])
        .filter((a) => a && a.question && !util.isBlank(a.answer))
        .slice(0, 6);
      if (saved.length) {
        add({ id: 'jtf-saved', title: 'Saved answers', contexts: ['editable'] });
        saved.forEach((a, i) => {
          const aid = a.id || String(i);
          add({
            id: `jtf-saved:${aid}`,
            parentId: 'jtf-saved',
            title: util.cleanLabel(a.question, 55),
            contexts: ['editable'],
          });
        });
      }
      add({ id: 'jtf-genpass', title: 'Generate strong password', contexts: ['editable'] });
      add({ id: 'jtf-otp', title: 'Insert verification code from email', contexts: ['editable'] });
    });
  return menuQueue;
}

api.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'jtf-panel') return openPanel(tab);
  handleMenuClick(info, tab).catch((err) => console.warn('JobToFill menu action failed:', err));
});

async function handleMenuClick(info, tab) {
  if (!tab || tab.id == null) return;
  const frameIds = [info.frameId || 0];
  const id = String(info.menuItemId);

  if (id === 'jtf-fill') {
    await fillTab(tab.id, { toast: true, flow: true });
  } else if (id.startsWith('jtf-insert:')) {
    const { profile, settings } = await store.getActive();
    await callFrames(tab.id, 'fillActive', [id.slice('jtf-insert:'.length), { profile, settings }], frameIds);
  } else if (id.startsWith('jtf-saved:')) {
    const aid = id.slice('jtf-saved:'.length);
    const { profile, settings } = await store.getActive();
    const list = (profile && profile.customAnswers) || [];
    const hit = list.find((a, i) => (a && (a.id || String(i))) === aid);
    if (hit && !util.isBlank(hit.answer))
      await callFrames(tab.id, 'fillActiveText', [String(hit.answer), { profile, settings }], frameIds);
  } else if (id === 'jtf-genpass') {
    await generatePasswordInto(tab, info, frameIds);
  } else if (id === 'jtf-otp') {
    await insertOtp(tab, info, frameIds);
  }
}

async function generatePasswordInto(tab, info, frameIds) {
  const host = new URL(info.frameUrl || info.pageUrl || tab.url).hostname;
  const { profile } = await store.getActive();
  const password = passwords.generatePassword();
  // Whose form this is, where employers share the host: another one's login there is never written over.
  const [state] = await callFrames(tab.id, 'accountState', [{ profile }], frameIds).catch(() => [null]);
  const portal = (state && state.portal) || '';
  await passwords.update((data) => {
    const existing = passwords.findCredential(data, host, portal, true);
    if (existing && existing.host === host && (existing.portal || '') === portal) {
      existing.previousPassword = existing.password;
      existing.password = password;
      existing.updatedAt = Date.now();
    } else {
      const made = newCredential(host, profile.contact.email || '', password, portal);
      if (state && state.kind === 'signup') made.pending = true; // until the site has taken it
      data.credentials.push(made);
    }
  });
  await callFrames(tab.id, 'insertPassword', [password], frameIds);
  await showToast(tab.id, `Generated a strong password and saved it for ${host}.`, {}, frameIds);
}

/* ------------------------------------------------------------- lifecycle */

async function ensureAlarm() {
  if (!(await api.alarms.get('jtf-watch')))
    api.alarms.create('jtf-watch', { delayInMinutes: 5, periodInMinutes: WATCH_MINUTES });
  if (!(await api.alarms.get('jtf-track')))
    api.alarms.create('jtf-track', { delayInMinutes: 10, periodInMinutes: TRACK_MINUTES });
  if (!(await api.alarms.get('jtf-tidy')))
    api.alarms.create('jtf-tidy', { delayInMinutes: 15, periodInMinutes: 24 * 60 });
}

/** Housekeeping (store.tidyUp): once a day whichever asks first, the alarm or the browser starting. */
const tidyUp = async (opts) => {
  try {
    const done = await store.tidyUp(opts);
    // The letters of applications sent, put away or removed since go with it.
    if (done) await store.sweepQuickLetters();
    return done;
  } catch (err) {
    console.warn('JobToFill: housekeeping stopped:', err);
    return null;
  }
};

api.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'jtf-backup') await writeBackup();
  else if (alarm.name === 'jtf-watch' && (await store.getWatchlist()).length) await checkWatchlist();
  else if (alarm.name === 'jtf-track' && (await store.getSettings()).trackApplications)
    await checkApplications().catch(() => {});
  else if (alarm.name === 'jtf-tidy') await tidyUp();
  else if (alarm.name.startsWith('jtf-hand:')) await dropHeld();
});

// Passwords and cards kept by older versions in an encrypted vault: moved over by themselves while its key is still
// in memory (otherwise Settings › Passwords & cards asks for its master password once).
passwords.importLegacySession().catch(() => {});

api.runtime.onInstalled.addListener(async (details) => {
  await createMenus();
  await ensureAlarm();
  await store.loadAll();
  // The one-minute alarm older versions kept for locking passwords away.
  if (details.reason === 'update') await api.alarms.clear('jtf-autolock').catch(() => {});
  await tidyUp(); // after an update, the clocks of what is already there start now
  if (details.reason === 'install') {
    await lookForPreviousBackup().catch((err) => console.warn('JobToFill: could not look for a backup:', err));
    api.runtime.openOptionsPage();
  }
});

api.runtime.onStartup.addListener(async () => {
  await store.clearQuickApply().catch(() => {}); // a quick apply result only lasts until the browser closes
  await createMenus();
  await ensureAlarm();
  await tidyUp();
});

// For debugging from the background console, and for the end-to-end tests.
globalThis.JTFBackground = {
  before,
  execute,
  aiRuns,
  openPanel,
  fillTab,
  answerWithAi,
  answerPage,
  jobFor,
  quickStart,
  quickFill,
  docsFor,
  nowhereIn,
  pageSays,
  quickFail,
  cardAction,
  findJob,
  autopilot,
  runStatus,
  checkAndFix,
  runs,
  callFrames,
  ensureInjected,
  handleMenuClick,
  secretsFor,
  handLook,
  summaryText,
  cardAllowedIn,
  passwordAllowedIn,
  siteOf,
  writeBackup,
  lookForPreviousBackup,
  snapshotTab,
  pageMapTab,
  pageMapMarks,
  pageMapReveal,
  otpFor,
  watchOtp,
  getFlow,
  endFlow,
  checkWatchlist,
  updateBadge,
  logApplication,
  checkApplications,
  editApplications,
  appliedTabs,
  sheets,
  lastLook,
  records,
  night,
  tidyUp,
  handlers: HANDLERS,
  reworks,
};
