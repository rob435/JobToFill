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
    'lib/account.js',
    'lib/redact.js',
    'lib/passwords.js',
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
    'lib/tracker.js',
    'lib/discover.js',
  );
}

const {
  store,
  passwords,
  util,
  fields,
  answers,
  jobpage,
  doctext,
  otp,
  nylas,
  pagemap,
  pdfdoc,
  letter: letters,
  redact: redaction,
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
  'lib/decide.js',
  'lib/account.js',
  'lib/redact.js',
  'content/dom.js',
  'content/fill.js',
  'content/snapshot.js',
  'content/account.js',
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

function beginFill(tabId, email, letter, names) {
  const current = activeFills.get(tabId) || { count: 0 };
  activeFills.set(tabId, { count: current.count + 1, expires: Date.now() + 120000, email, letter, names: names || [] });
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
 * Run a script injection in every frame of a tab (or the given frames). Firefox rejects the
 * whole call when any frame is off-limits, so fall back to the top frame in that case.
 */
async function execute(tabId, frameIds, details) {
  if (frameIds) return api.scripting.executeScript({ ...details, target: { tabId, frameIds } });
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
      if (globalThis.__jtf && globalThis.__jtf.version === 1) return { ready: true, needsInject: false };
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
      if (document.querySelector(sel)) return { ready: false, needsInject: true };
      const root = document.documentElement || document;
      if (root && document.createTreeWalker) {
        const walker = document.createTreeWalker(root, 1);
        for (let n = walker.nextNode(); n; n = walker.nextNode())
          if (n.shadowRoot) return { ready: false, needsInject: true };
      }
      return { ready: false, needsInject: false };
    },
    args: [allFrames],
  });
  const missing = probe.filter((r) => r.result && !r.result.ready && r.result.needsInject).map((r) => r.frameId);
  if (missing.length) await execute(tabId, missing, { files: CONTENT_FILES });
}

/**
 * Call globalThis.__jtf[method](...args) in the content script of each frame.
 * Warm frames execute in a single executeScript roundtrip (probe + dispatch combined). Cold frames without
 * interactive controls (blank/ad/tracker child iframes) skip injecting CONTENT_FILES unless opts.allFrames or
 * explicit frameIds are given. A frame whose call threw answers { frameId, error }.
 */
async function callFrames(tabId, method, args, frameIds, opts) {
  const allFrames = !!(opts && opts.allFrames) || !!frameIds;
  const results = await execute(tabId, frameIds, {
    func: async (name, params, forceAll) => {
      if (globalThis.__jtf && globalThis.__jtf.version === 1) {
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
      if (document.querySelector(sel)) return { ready: false, needsInject: true };
      const root = document.documentElement || document;
      if (root && document.createTreeWalker) {
        const walker = document.createTreeWalker(root, 1);
        for (let n = walker.nextNode(); n; n = walker.nextNode())
          if (n.shadowRoot) return { ready: false, needsInject: true };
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
    await execute(tabId, coldIds, { files: CONTENT_FILES });
    const ran = await execute(tabId, coldIds, {
      func: async (name, params) => {
        try {
          return globalThis.__jtf && (await globalThis.__jtf[name](...params));
        } catch (err) {
          return { error: String((err && err.message) || err) };
        }
      },
      args: [method, args || []],
    });
    for (const r of ran) {
      merged.set(r.frameId, {
        frameId: r.frameId,
        ...(r.error ? { error: String(r.error.message || r.error) } : {}),
        ...(r.result || {}),
      });
    }
  }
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
  if (!/permission/i.test(msg)) return msg;
  const tab = tabId == null ? null : await api.tabs.get(tabId).catch(() => null);
  if (!tab || !/^(https?|file):/.test(tab.url || '')) return CANT_RUN;
  return (await api.permissions.contains({ origins: ['<all_urls>'] })) ? CANT_RUN : NEEDS_ACCESS;
}

/* ------------------------------------------------------------------ fill */

const docMeta = (d) => (d ? { name: d.name, size: d.size, type: d.type, updatedAt: d.updatedAt } : null);

/**
 * What a fill puts on the page: the active profile, plus the cover letter (and tailored CV) written
 * for the application open in this tab, which take the place of the stored ones.
 */
async function fillPayload(tabId) {
  const { profile, settings } = await store.getActive();
  const tab = await api.tabs.get(tabId).catch(() => null);
  const letter = await store.letterFor({ tabId, url: tab && tab.url, trail: await readTrail(tabId) });
  const docs = await store.docInfo(profile.id);
  let filled = profile;
  if (letter && letter.profileId === profile.id) {
    filled = { ...profile, coverLetter: letter.text || profile.coverLetter };
    docs.coverLetter = docMeta(letter.pdf) || docs.coverLetter;
    if (letter.useCv && letter.cv) docs.resume = docMeta(letter.cv);
  }
  const mine = letter && letter.profileId === profile.id ? letter : null;
  // Where the job is ("…authorized to work in the country where this role is based?"), from what this tab already
  // knows: the job found for it (Quick apply, AI answers) or its letter. Never a new request; else the page says.
  const known = await knownTabJob(tabId, tab && tab.url);
  const written = letter
    ? (letter.analysis && letter.analysis.location) || (letter.posting && letter.posting.location)
    : '';
  const jobLocation = (known && known.location) || written || '';
  return { payload: { profile: filled, settings, docs, jobLocation }, letter: mine, tab };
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

// tabId -> the fill running in that tab: { plain, done }. Two at once would each take the other's changes for the
// page's own, and Undo would put back nothing. The same plain fill asked for again (the shortcut pressed twice, Fill
// during an auto-advance) joins the running one; any other (Quick apply's letter and CV, a letter attached) waits for
// it, then runs. The account flow's own fills don't wait: it takes one look at a time itself (flowBusy), and a sign-in
// filled again with another password runs inside the click step of the fill that asked for it.
const tabFills = new Map();
const FILL_QUEUE_WAIT = 5 * 60e3; // the longest a fill waits for the one before (which may wait for the AI's answers)

/**
 * Fill the form in a tab. Options: toast (say what happened on the page), only (just these field types,
 * replacing what is there unless force: false), hold (leave these types alone), replace (overwrite these
 * types even when they hold something), consents (tick acknowledgements whatever the setting says), ai
 * (false: no AI answers), aiToast (say on the page when the AI answers are in), waitAi, quick (a fill
 * Quick apply makes itself), flow (a fill the person started: on a sign-in or sign-up page it may sign in or
 * create the account, see accountStep), auto (a fill the account flow made itself, after one of its clicks),
 * advance (the next step's fill, after auto-advance clicked "Next"), announce (async (summary, lines) => true when it
 * said on the page what happened, before any click, in place of the fill's own toast).
 */
function fillTab(tabId, options) {
  const opts = { toast: false, ...options };
  const plain = !opts.only && !opts.replace && !opts.hold && !opts.quick && !opts.auto && !opts.consents;
  const running = tabFills.get(tabId);
  if (running && plain && running.plain) return running.done;
  const before = running && !opts.auto ? Promise.race([running.done.catch(() => {}), sleep(FILL_QUEUE_WAIT)]) : null;
  const entry = { plain };
  entry.done = (before || Promise.resolve()).then(() => fillOnce(tabId, opts));
  tabFills.set(tabId, entry);
  const clear = () => tabFills.get(tabId) === entry && tabFills.delete(tabId);
  entry.done.then(clear, clear);
  return entry.done;
}

/** One fill of a tab (fillTab runs them one at a time). */
async function fillOnce(tabId, opts) {
  const { payload, letter, tab } = await fillPayload(tabId);
  if (opts.consents) payload.settings = { ...payload.settings, consents: true };
  // A fill JobToFill makes itself, after your press (the check's, Apply for me's later ones): never over what you typed
  // since, whatever Overwrite says.
  if (opts.keep) payload.settings = { ...payload.settings, overwrite: false };
  const { settings } = payload;
  if (opts.only) Object.assign(payload, { only: opts.only, force: opts.force !== false });
  if (opts.replace) payload.replace = opts.replace;
  if (opts.cardId) payload.cardId = String(opts.cardId);
  let hold = opts.hold || null;
  // Quick apply is still writing this application's letter and tailoring its CV: a Fill meanwhile leaves
  // those uploads to it, so the tailored CV doesn't find the usual one already in its place.
  if (!opts.quick && !opts.only && (await quickRunningFor(tabId))) {
    hold = [...new Set([...(hold || []), ...QUICK_DOCS])];
    payload.quickHeld = true;
  }
  if (hold) payload.hold = hold;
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
  if (payload.accountFlow) {
    const flow = await getFlow(tabId);
    if (flow) payload.accountIgnore = flowIgnore(flow);
  }

  if (payload.accountFlow) flowEnter(tabId);
  try {
    return await fillFrames(tabId, opts, payload, letter, aiReady);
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

/** fillOnce, once its payload is ready: the frames' fills, the AI's turn, the account flow's or the steps' next move. */
async function fillFrames(tabId, opts, payload, letter, aiReady) {
  const { profile, settings } = payload;
  const fillStartedAt = Date.now();
  let frames;
  const names = [profile.personal.firstName, profile.personal.lastName, profile.personal.preferredName];
  beginFill(tabId, profile.contact.email, letter && letter.id, names);
  pageReloads.delete(tabId);
  try {
    frames = await orReload(tabId, callFrames(tabId, 'fill', [payload]));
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
  // What went in before the page drew itself again from your CV (see refill).
  if (opts.reloaded) {
    for (const t of opts.reloaded.docs) summary.docs[t] = 'filled';
    summary.filled += opts.reloaded.docs.length;
    summary.notes.unshift(
      'The site read your CV and drew the form again from it: JobToFill filled the form again from your profile.',
    );
  }
  summary.letter = letter ? { id: letter.id, company: letter.posting && letter.posting.company } : null;
  summary.quickHeld = !!payload.quickHeld;
  if (payload.quickHeld && summary.held)
    summary.notes.unshift(
      'Quick apply is still writing your cover letter and tailoring your CV: it puts them in when they’re ready.',
    );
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
    logApplication(tabId, top, summary.filled, profile.name).catch(() => {});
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
        held: summary.held > 0,
        settle,
        hosts: stepHosts(payload, frames),
      }).catch(() => null)
    : null;
  const stepLines = (advance && advance.lines) || [];
  // Said before any click: the fill's summary (a chained step's empty Review needs none), what the account flow and the
  // steps do next and why they stop.
  const lines = [...flowLines, ...stepLines];
  const said = opts.announce ? await opts.announce(summary, lines).catch(() => false) : false;
  const head = opts.toast && !(opts.advance && !summary.detected) ? [summaryText(summary)] : [];
  if (!said && settings.toast !== false && (head.length || lines.length))
    await showToast(tabId, [...head, ...lines].join('\n'), {
      undo: !!head.length && summary.undoable,
      duration: summary.ai && summary.ai.status === 'running' ? 120000 : lines.length ? 20000 : undefined,
    });
  summary.notes.push(...lines);
  // Fill this page: once the AI's answers are in, the page is checked and what it still wants put right (checkAfter).
  const application = frames.some((f) => f.jobContext);
  if (opts.check && !summary.error && !flowLines.length && !stepLines.length && summary.detected && application)
    summary.checking = !!checkAfter(tabId, opts.quick ? 'quick' : 'fill', {
      settle,
      hosts: stepHosts(payload, frames),
      // Quick apply's second fill leaves the AI to the run its first started: the check may still ask it.
      ai: aiReady.ok || (!!opts.quick && (await aiAvailable(settings)).ok),
    });
  // The click (or the wait for a CAPTCHA) comes after the toast that announces it.
  if (account && account.act && !halted()) await account.act().catch(() => {});
  // The next step is filled in the background: the fill that got here is done.
  if (advance && advance.act) advance.act().catch(() => advancing.delete(tabId));
  return summary;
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
    call.then(resolve, reject).finally(() => {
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
  pageReloads.delete(tabId);
  if (!(await frameBack(tabId, reload)))
    return { error: 'The page reloaded once your CV went in, and hasn’t come back: press Fill when it has.' };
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
    api.scripting
      .executeScript({
        target: { tabId, frameIds: [frameId] },
        func: (was) => document.readyState === 'complete' && performance.timeOrigin > was,
        args: [Number(loadedAt) || 0],
      })
      .catch(() => []);
  for (const until = Date.now() + 30e3; Date.now() < until;) {
    await sleep(300);
    if (!(await api.tabs.get(tabId).catch(() => null))) return false;
    // Firefox holds a look into a page still loading until it has loaded: never past the wait.
    const [r] = await Promise.race([look(), sleep(Math.max(0, until - Date.now())).then(() => [])]);
    if (r && r.result === true) return true;
  }
  return false;
}

/** Wait (a few minutes at most) for the AI answers a fill started on this tab to be in. */
async function aiSettled(tabId) {
  const until = Date.now() + 240e3;
  while (Date.now() < until && aiRuns.has(tabId) && aiRuns.get(tabId).status === 'running') await sleep(500);
}

/*
 * Multi-step applications (Settings › "Move through multi-step applications for me", off unless you switch it on):
 * once a fill has done a step, the step's own "Next" or "Save and Continue" is clicked when nothing on it is left for
 * you (content/account.js stepState: no required box empty, no terms, no error, no CAPTCHA), and the next step is
 * filled, up to ADVANCE_STEPS steps. It stops before the step that submits the application: that is always yours.
 */
const ADVANCE_STEPS = 12;
const ADVANCE_WAIT = 20e3; // how long the next step may take to show
// tabId -> { steps, ai }: the steps clicked through since the Fill you pressed, and the answers the AI put in on them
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
 * fill left uploads on this step for the letter and CV Quick apply is still writing; `settle()`: waits for the AI's
 * answers, before the step is looked at again and left.
 */
async function advanceStep(tabId, payload, opts, { held, settle, hosts = [] } = {}) {
  const so = opts.advance && advancing.has(tabId) ? advancing.get(tabId) : { steps: 0, ai: 0 };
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
  const end = (line) => {
    advancing.delete(tabId);
    return line ? { lines: [line] } : null;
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
  if (held) return end('JobToFill carries on to the next step once your cover letter and CV are in.');
  if (settle) {
    await settle();
    page = await look();
    if (!page || page.final || !page.next) return advanceStep(tabId, payload, opts);
  }
  const carry = 'then press Fill to carry on';
  if (page.errors.length) return end(`The page says “${page.errors[0]}”: fix that, ${carry}.`);
  if (page.blockers.some((b) => b.kind === 'captcha')) return end(`Complete the “I’m not a robot” check, ${carry}.`);
  const terms = page.blockers.filter((b) => b.kind === 'terms');
  if (terms.length) return end(`Tick ${joinList(terms.map((b) => `“${b.label}”`))} yourself, ${carry}.`);
  const empty = page.blockers.filter((b) => b.kind === 'missing');
  if (empty.length) {
    const named = joinList(empty.slice(0, 4).map((b) => `“${b.label}”`)) + (empty.length > 4 ? ' and the rest' : '');
    return end(`Fill in ${named}, ${carry}.`);
  }
  // A step isn't left on an answer the AI's own check couldn't stand behind.
  const ai = aiOnStep(tabId);
  if (ai.unsure.length)
    return end(
      `The AI’s answer to “${util.cleanLabel(ai.unsure[0], 80)}” says something your CV doesn’t back up: check it (the popup lists it), ${carry}.`,
    );
  if (!page.ready) return end('');
  if (steps >= ADVANCE_STEPS) return end(`JobToFill stopped after ${ADVANCE_STEPS} steps: carry on yourself.`);
  advancing.set(tabId, { steps: steps + 1, ai: so.ai + ai.filled });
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
        return payload.settings.toast !== false ? showToast(tabId, line, { duration: 15000 }) : null;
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
      const states = await callFrames(tabId, 'stepState', [{ profile, applicationHosts: hosts }]).catch(() => []);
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

function summaryText(s) {
  if (s.error) return s.error;
  if (!s.detected && !s.unknown) return 'No fillable fields found on this page.';
  // Only questions your profile can't answer (iCIMS's "Job Specific Questions"): the AI's line says the rest.
  const lines = [
    s.filled || !s.pending
      ? `Filled ${s.filled} field${s.filled === 1 ? '' : 's'}.`
      : 'None of these questions is in your profile.',
  ];
  if (s.missing.length)
    lines.push(`Add to your profile: ${s.missing.slice(0, 5).join(', ')}${s.missing.length > 5 ? '…' : ''}`);
  if (s.check && s.check.length) lines.push(checkText(s.check));
  if (s.consents) lines.push(consentText(s.consents));
  if (s.ticked) lines.push(tickedText(s.ticked));
  lines.push(...s.notes.slice(0, 2));
  if (s.ai && s.ai.status === 'running') lines.push(`Answering ${plural(s.ai.asked, 'more question')} with AI…`);
  // Waited for before the next step: this toast takes the place of the AI's own, so it says what that would.
  else if (s.ai && s.ai.status === 'done' && s.ai.filled)
    lines.push(`AI answered ${plural(s.ai.filled, 'question')} (dashed orange outline). Read them before you submit.`);
  else if (s.ai && s.ai.status === 'setup')
    lines.push(`${plural(s.ai.asked, 'question')} left: add an AI key in JobToFill settings to answer them.`);
  return lines.join('\n');
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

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

// tabId -> where the last password filled in that tab came from ({ source, host, portal, username, id, isDefault }),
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

  if (msg.password) {
    const signup = msg.password === 'signup';
    const rules = signup ? rulesFrom(msg) : null;
    const personal = { email: fill.email, names: fill.names };
    const problems = (pw) => (rules ? passwords.checkPassword(pw, rules, personal) : []);
    // Your default password, used everywhere, and a new one saved for this host only go to the page's own site (or a
    // job portal's frame): a chat widget framed on the page gets neither.
    const allowed = passwordAllowedIn(sender);
    const fallback = allowed && settings.passwordStrategy === 'default' ? data.defaultPassword || '' : '';
    // Signing in for you to an account that turned out to exist already: your default password, whatever is saved.
    const flow = !signup && sender.tab ? await getFlow(sender.tab.id) : null;
    const useDefault = allowed && !!flow && !!flow.useDefault && !!data.defaultPassword;
    let cred = useDefault ? null : passwords.findCredential(data, host, portal);
    let source = cred ? 'saved' : null;
    if (!cred && useDefault) {
      cred = { username: fill.email || '', password: data.defaultPassword };
      source = 'default';
    }
    // A login saved for this host that this sign-up page wouldn't take (made for another employer here): a new one.
    if (cred && signup && problems(cred.password).length && cred.portal !== portal) cred = source = null;
    if (!cred && signup && allowed) {
      if (fallback && !problems(fallback).length) {
        cred = { username: fill.email || '', password: fallback };
        source = 'default';
      } else {
        const made = newCredential(host, fill.email || '', passwords.generatePassword({ rules }), portal);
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
    if (cred) out.credential = { username: cred.username || fill.email || '', password: cred.password, source };
    else if (!allowed)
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
async function freshLetterPdf(letter) {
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
  await store.saveLetter({ id: letter.id, pdf, pdfStale: false });
  return pdf;
}

/** A stored letter's PDF for Settings › Letters: the text as it is now (laid out again if the studio didn't). */
async function letterPdf(msg) {
  const letter = (await store.getLetters()).find((l) => l.id === msg.id);
  if (!letter) return { error: 'That letter no longer exists.' };
  const pdf = await freshLetterPdf(letter);
  return pdf ? { name: pdf.name, dataUrl: pdf.dataUrl } : { error: 'This letter has no PDF yet.' };
}

async function documentFor(msg, sender) {
  const fill = fillInProgress(sender);
  if (!fill) return { error: 'No fill in progress.' };
  if (fill.letter) {
    // The letter written for this application, and its tailored CV for the CV upload only (never a transcript's).
    const letter = (await store.getLetters()).find((l) => l.id === fill.letter);
    const doc =
      letter &&
      (msg.which === 'coverLetter'
        ? await freshLetterPdf(letter).catch(() => letter.pdf)
        : msg.which === 'resume' && letter.useCv
          ? letter.cv
          : null);
    if (doc) return { name: doc.name, type: doc.type, dataUrl: doc.dataUrl };
  }
  const { profile } = await store.getActive();
  const doc = await store.getDoc(profile.id, msg.which);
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

  Taken out: whatever is typed into fields, your name, email, phone, address, postcode, date of birth, links,
  file names, employers and longer answers (they read [first name], [email]…), scripts, images and hidden tokens.
  Kept: city, country, school and degree names (forms list them as options), and which options are ticked or
  picked, except in equal-opportunity (diversity) questions.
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
const PAGEMAP_FILES = ['lib/pagemap.js', 'content/pagemap.js'];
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
  const { profile, settings, docs, jobLocation } = opts.payload || (await fillPayload(tabId)).payload;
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

/** Call the in-page jobContext() in each frame, adding the job page reader where it's missing. */
async function readJobPages(tabId, frameIds) {
  await ensureInjected(tabId, frameIds, { allFrames: true });
  const probe = await execute(tabId, frameIds, { func: () => !!(globalThis.JTF && globalThis.JTF.jobpage) });
  const missing = probe.filter((r) => !r.result).map((r) => r.frameId);
  if (missing.length) await execute(tabId, missing, { files: [JOB_FILE] });
  return callFrames(tabId, 'jobContext', [], frameIds, { allFrames: true });
}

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

async function readTrail(tabId) {
  const area = trailArea();
  if (!area || tabId == null) return [];
  const got = await area.get(trailKey(tabId)).catch(() => ({}));
  const now = Date.now();
  return (got[trailKey(tabId)] || []).filter((t) => t && t.url && now - t.at < TRAIL_AGE);
}

/** Changes to one tab's trail run one after another (a navigation fires several updates at once). */
function editTrail(tabId, change) {
  const area = trailArea();
  if (!area) return Promise.resolve();
  const run = () =>
    readTrail(tabId)
      .then((list) => {
        const next = change(list);
        return next && area.set({ [trailKey(tabId)]: next.slice(0, TRAIL_MAX) });
      })
      .catch(() => {});
  const done = (trailQueue.get(tabId) || Promise.resolve()).then(run);
  trailQueue.set(tabId, done);
  done.then(() => trailQueue.get(tabId) === done && trailQueue.delete(tabId));
  return done;
}

function noteVisit(tab, withTitle) {
  if (!tab || tab.incognito || !/^https?:\/\//.test(tab.url || '')) return;
  const url = tab.url.split('#')[0];
  const title = withTitle && tab.title && tab.title !== tab.url ? String(tab.title).slice(0, 200) : '';
  if (!JOBBY.test(url) && !JOBBY.test(title)) return;
  editTrail(tab.id, (list) => {
    const old = list.find((t) => t.url === url);
    if (old && old.title === (title || old.title) && Date.now() - old.at < 60e3 && list[0] === old) return null;
    const entry = { url, title: title || (old && old.title) || '', at: Date.now() };
    return [entry, ...list.filter((t) => t.url !== url)];
  });
}

api.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.url) noteVisit(tab, false);
  else if (info.title || info.status === 'complete') noteVisit(tab, true);
});
// "Apply" often opens the form in a new tab: it starts with the trail of the tab it came from.
// (Chromium leaves openerTabId out of onCreated for some new tabs, so it's looked up again.)
api.tabs.onCreated.addListener(async (tab) => {
  if (tab.incognito) return;
  const opener = tab.openerTabId != null ? tab.openerTabId : (await api.tabs.get(tab.id).catch(() => ({}))).openerTabId;
  if (opener == null) return;
  const from = await readTrail(opener);
  if (from.length) editTrail(tab.id, (list) => [...list, ...from.filter((t) => !list.some((x) => x.url === t.url))]);
});
api.tabs.onRemoved.addListener((tabId) => {
  const area = trailArea();
  if (area) area.remove(trailKey(tabId)).catch(() => {});
  store.removeTabJob(tabId).catch(() => {});
});

/**
 * What the application open in a tab says about the job. The top frame describes the page; a frame
 * (iCIMS, embedded Greenhouse boards) may hold the actual posting.
 */
async function jobContext(tabId) {
  const frames = await readJobPages(tabId);
  const top = frames.find((f) => f.frameId === 0 && f.url) || frames.find((f) => f.url);
  if (!top) throw new Error(CANT_RUN);
  const context = { ...top };
  const best = (f) => (f.posting && f.posting.description ? f.posting.description.length : 0);
  const framed = frames.filter((f) => f !== top && best(f) > best(top)).sort((a, b) => best(b) - best(a))[0];
  if (framed && best(framed) > 400) {
    context.posting = framed.posting;
    context.framePosting = framed.url;
  }
  for (const f of frames) if (f !== top && f.title && !context.title) context.title = f.title;
  context.frames = frames.map((f) => f.url).filter(Boolean);
  const here = (context.url || '').split('#')[0];
  // The tab that opened this one too, in case it opened before that tab's trail was copied.
  const tab = await api.tabs.get(tabId).catch(() => ({}));
  const own = await readTrail(tabId);
  const opened = tab.openerTabId != null ? await readTrail(tab.openerTabId) : [];
  context.trail = [...own, ...opened.filter((t) => !own.some((x) => x.url === t.url))].filter((t) => t.url !== here);
  return context;
}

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

/** "Use for this application": remember the letter for this tab and put it into the form now. */
async function attachLetter(tabId, letterId) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  const letter = (await store.getLetters()).find((l) => l.id === letterId);
  if (!letter) return { error: 'That letter no longer exists.' };
  await store.saveLetter({ id: letterId, tabId, attachedAt: Date.now(), url: (tab && tab.url) || letter.url });
  if (!tab) return { saved: true, filled: 0 };
  const only = ['file.coverLetter', 'coverLetter', ...(letter.useCv && letter.cv ? ['file.resume'] : [])];
  const summary = await fillTab(tabId, { only });
  if (summary.error) return { saved: true, error: summary.error };
  return { saved: true, filled: summary.filled, detected: summary.detected };
}

/**
 * What the settings page or the letter studio hadn't saved yet as its tab closed, sent as it closes: Firefox drops
 * a closing page's own write of an object (a message gets here). `profile`: the page's copy, its edits on the profile
 * as it last saw it stored; `letter`: { id, letter, text, pdfStale, pdf }; `logins`: what was typed into saved logins
 * ({ id, username, password }) and `defaultPassword`. Nothing that no longer exists is made again.
 */
async function keepEdits(msg) {
  if (msg.profile && (await store.loadAll()).profiles[msg.profile.id]) await store.saveProfile(msg.profile);
  if (msg.letter && (await store.getLetters()).some((l) => l.id === msg.letter.id)) await store.saveLetter(msg.letter);
  if (msg.logins || typeof msg.defaultPassword === 'string')
    await passwords.update((d) => {
      if (typeof msg.defaultPassword === 'string') d.defaultPassword = msg.defaultPassword;
      for (const typed of msg.logins || []) {
        const login = d.credentials.find((c) => c.id === typed.id);
        const patch = Object.fromEntries(['username', 'password'].filter((k) => k in typed).map((k) => [k, typed[k]]));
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

const runView = (run) => {
  const view = { ...run };
  delete view.controller;
  delete view.toast;
  return view;
};

function broadcast(tabId, run) {
  api.runtime.sendMessage({ type: 'jtf:ai-progress', tabId, run: runView(run) }).catch(() => {});
}

// Never fetch addresses that might do something when opened; GET only (or a JSON API's POST), no cookies.
const UNSAFE =
  /logout|log-out|signout|sign-out|unsubscribe|delete|remove|withdraw|cancel|confirm|verify|activate|reset|token=|password/i;

function safeFetch(url, init) {
  const method = ((init && init.method) || 'GET').toUpperCase();
  const isApi = !!(init && init.headers && /json/i.test(JSON.stringify(init.headers)));
  if (UNSAFE.test(url) && !isApi) return Promise.reject(new Error('skipped: looks like an action link'));
  if (method !== 'GET' && !(method === 'POST' && isApi)) return Promise.reject(new Error('skipped: not a page load'));
  return fetch(url, { credentials: 'omit', redirect: 'follow', ...init });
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

/** The posting behind an application (jobpage.find), with HTML pages read where a DOMParser is. */
async function findPosting(context) {
  const opts = { fetch: safeFetch, now: Date.now(), budget: 6, timeout: 8000 };
  if (typeof DOMParser === 'undefined' && api.offscreen) {
    try {
      await ensureOffscreen();
      const r = await api.runtime.sendMessage({ type: 'jtf:offscreen-find', context });
      if (r && r.found) return r.found;
    } catch (err) {
      /* fall back to the board APIs, which need no DOMParser */
    }
  }
  return jobpage.find(context, opts);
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

/** The job found for this tab before, unless the tab has moved on to another job (another job id in the address). */
async function knownTabJob(tabId, url) {
  const cached = await store.getTabJob(tabId);
  return cached && cached.host === hostOf(url || '') && cached.job && !store.otherJob(cached.url, url || '')
    ? cached.job
    : null;
}

/**
 * What the AI needs to know about the job behind the application in a tab: { company, title, location, url,
 * description, summary, companyNotes }. From the job found for this tab before, the letter written for this
 * application, the page itself, or the job site's listing (proved to be the same job).
 */
async function jobFor(tabId) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  const url = (tab && tab.url) || '';
  const host = hostOf(url);
  const cached = await knownTabJob(tabId, url);
  if (cached) return cached;

  let job;
  const letter = await store.letterFor({ tabId, url, trail: await readTrail(tabId) });
  if (letter && letter.analysis) {
    const a = letter.analysis;
    const p = letter.posting || {};
    const list = (label, xs) => (xs && xs.length ? `${label}: ${xs.join('; ')}` : '');
    job = {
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
  } else {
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
    const followed = !fits(found) ? await followedApplication(context).catch(() => null) : null;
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
    job = {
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
  await store.setTabJob(tabId, { host, url, job });
  return job;
}

/**
 * The application in the log a page follows up, when the page is about no job of its own (no posting, no job id: a
 * recruiter's questionnaire): the one whose employer its heading or words name, as an email of theirs would be put on
 * it (tracker.match: the role decides between two at one firm). Null when none is, or it can't tell which.
 */
async function followedApplication(context) {
  if (!context || context.posting || (context.jobIds || []).length || (context.ats && context.ats.jobId)) return null;
  const apps = (await store.getHistory()).filter((h) => h.url !== context.url && (h.company || h.title));
  const page = { subject: context.title || '', text: String(context.pageText || '').slice(0, 4000), at: Date.now() };
  const hit = globalThis.JTF.tracker.match(page, apps);
  return (hit && hit.id && apps.find((a) => a.id === hit.id)) || null;
}

/** The text of the profile's CV, read once per file and kept with the cover letter material. */
async function cvTextFor(profile, kit) {
  const doc = await store.getDoc(profile.id, 'resume');
  if (!doc) return '';
  if (kit.cv && kit.cv.updatedAt === doc.updatedAt && kit.cv.name === doc.name) return kit.cv.text || '';
  try {
    const out = await doctext.fromDataUrl(doc.dataUrl, { type: doc.type, name: doc.name });
    await store.saveKit(profile.id, { cv: { name: doc.name, updatedAt: doc.updatedAt, text: out.text } });
    return out.text;
  } catch (err) {
    await store.saveKit(profile.id, { cv: { name: doc.name, updatedAt: doc.updatedAt, text: '', error: err.message } });
    return '';
  }
}

function aiSummaryText(run) {
  if (run.status === 'error') return `AI answers: ${run.error}`;
  if (!run.answered && !run.asked) return 'No questions left to answer.';
  const lines = [];
  if (run.filled)
    lines.push(`AI answered ${plural(run.filled, 'question')} (dashed orange outline). Read them before you submit.`);
  else if (run.answered) lines.push('The AI’s answers couldn’t be put into the form.');
  const left = run.asked - run.filled;
  if (left > 0) lines.push(`${plural(left, 'question')} left for you.`);
  return lines.join('\n');
}

/**
 * One round of AI answers: reuse what this application already has, write the rest, put them into the form,
 * save the new ones. `pending`: the frames' reports, each with its frameId. Returns what was answered.
 */
// tabId -> { url, keys: Map(question key -> why) }: the questions the model declined on this page, so a fill JobToFill
// makes itself there (Quick apply's second) doesn't ask them all again on your key.
const declined = new Map();

/** The questions declined before on the page a tab shows now (none once it has moved on). */
function declinedOn(tabId, url) {
  const kept = declined.get(tabId);
  if (kept && kept.url === url) return kept.keys;
  const keys = new Map();
  declined.set(tabId, { url, keys });
  return keys;
}

async function answerRound(tabId, pending, ctx) {
  const { profile, settings, config, controller, report, tab } = ctx;
  const formKind = ctx.formKind || 'job';
  // Ids are per frame: the model gets them unique.
  const items = pending.map((p) => ({ ...p, id: `${p.frameId}:${p.id}` }));
  if (!aiAllowedForKind(formKind, settings, ctx.anyForm).ok)
    return { keys: items.map((it) => answers.questionKey(it)), answered: 0, filled: 0, items: [], skipped: [] };
  const byId = new Map(items.map((it) => [it.id, it]));
  const kit = await store.getKit(profile.id);
  // The candidate's own rules for answers: the answer guidance in settings and the profile's extra details.
  const guidance = [kit.answerNotes, profile.extraDetails]
    .map((x) => String(x || '').trim())
    .filter(Boolean)
    .join('\n\n');
  // The kinds of sensitive question the person lets the AI answer too (Settings › Cover letters & AI): none unless
  // switched on.
  const allow = store.aiSensitiveSettings(settings);
  const saved = await store.answersFor({ profileId: profile.id, tabId, url: tab.url });
  // An answer saved for this application stands in only for a question the AI may still be asked: never for a
  // declaration or a legal question it is kept from now (a setting switched off since, guidance taken out).
  // A question the page turned an answer down for is asked afresh, never answered again from memory.
  const fresh = items.filter((it) => !it.pageError && !it.overwrite);
  const reused = answers.reuse(fresh, saved).reused.filter((a) => !answers.withheld(byId.get(a.id), guidance, allow));
  const taken = new Set(reused.map((a) => a.id));
  // What the model declined a moment ago on this page it would decline again: a fill JobToFill makes itself doesn't
  // ask a second time (one the person presses, or "Answer with AI", does).
  const before = declinedOn(tabId, tab.url);
  const again = ctx.again ? items.filter((it) => !taken.has(it.id) && before.has(answers.questionKey(it))) : [];
  for (const it of again) taken.add(it.id);
  const rest = items.filter((it) => !taken.has(it.id));
  let written = { answers: [], skipped: [], calls: 0 };
  if (rest.length) {
    if (!ctx.job) {
      if (formKind === 'job') {
        report({ stage: 'job' });
        ctx.job = (await jobFor(tabId).catch(() => null)) || {};
      } else {
        ctx.job = { company: '', title: (tab && tab.title) || '', url: (tab && tab.url) || '' };
      }
    }
    report({ stage: 'writing', company: ctx.job.company || '' });
    const [cvText, bank] = await Promise.all([cvTextFor(profile, kit), store.answerBank(profile.id)]);
    const chat = async (messages, options) => {
      const r = await llm.chat(config, { messages, ...options, signal: controller.signal });
      if (r.usage && typeof r.usage.cost === 'number') ctx.cost = (ctx.cost || 0) + r.usage.cost;
      return r;
    };
    const runAnswers = typeof answers.answerBatch === 'function' ? answers.answerBatch : answers.answer;
    written = await runAnswers(
      chat,
      {
        profile,
        kit,
        cvText,
        job: ctx.job,
        bank,
        guidance,
        allow,
        today: Date.now(),
        formKind,
        anyForm: !!ctx.anyForm,
        settings,
        host: hostOf(tab && tab.url),
        page: { url: (tab && tab.url) || '', title: (tab && tab.title) || '' },
      },
      rest,
      {
        signal: controller.signal,
        onProgress: (stage) => report({ stage }),
      },
    );
  }
  if (controller.signal.aborted) throw Object.assign(new Error('Stopped.'), { name: 'AbortError' });

  report({ stage: 'filling' });
  const all = [...reused, ...written.answers];
  const frameOf = (id) => id.split(':')[0];
  const localId = (id) => id.split(':').slice(1).join(':');
  const status = new Map();
  let filled = 0;
  for (const frameId of [...new Set(all.map((a) => frameOf(a.id)))]) {
    const list = all
      .filter((a) => frameOf(a.id) === frameId)
      .map((a) => {
        const it = byId.get(a.id);
        const out = { ...a, id: localId(a.id), question: it.question };
        // A fix: it may take the place of the answer JobToFill put there, and the field then waits for the page.
        if (it.said != null) Object.assign(out, { overwrite: !!it.overwrite, said: it.said, pageError: it.pageError });
        return out;
      });
    const out = await callFrames(tabId, 'applyAnswers', [list, { settings }], [Number(frameId)]).catch(() => []);
    for (const f of out) {
      filled += f.filled || 0;
      for (const r of f.results || []) status.set(`${frameId}:${r.id}`, r.status);
    }
  }
  // An answer that fitted none of its list's options is not kept: reused, it would fail the same way every time.
  const kept = written.answers.filter((a) => !/^(nomatch|error)$/.test(status.get(a.id) || ''));
  if (kept.length)
    await store.saveAnswers({
      profileId: profile.id,
      url: tab.url,
      host: hostOf(tab.url),
      tabId,
      company: ctx.job.company || '',
      role: ctx.job.title || '',
      items: kept.map((a) => {
        const it = byId.get(a.id);
        return {
          key: answers.questionKey(it),
          question: it.question,
          kind: a.kind,
          value: a.value,
          basis: a.basis,
          warnings: a.warnings,
        };
      }),
    });
  return {
    keys: items.map((it) => answers.questionKey(it)),
    answered: all.length,
    filled,
    items: all.map((a) => ({
      question: byId.get(a.id).question,
      value: a.value,
      basis: a.basis,
      warnings: a.warnings || [],
      reused: !!a.reused,
      filled: status.get(a.id) === 'filled',
    })),
    skipped: [
      ...written.skipped.map((x) => {
        const it = byId.get(x.id);
        // Kept back by a setting is no answer of the model's: asked again as soon as the setting allows.
        if (it && !x.withheld) before.set(answers.questionKey(it), x.reason);
        return { question: (it || {}).question || '', reason: x.reason, withheld: x.withheld || null };
      }),
      ...again.map((it) => ({ question: it.question, reason: before.get(answers.questionKey(it)), withheld: null })),
    ],
  };
}

/**
 * Answer the questions a fill left empty and put the answers into the form. An answer can bring up a question
 * of its own ("Other" → "Please specify"): those get one more round.
 */
async function answerWithAi(tabId, pending, opts = {}) {
  const prior = aiRuns.get(tabId);
  const replacing = !!prior && prior.status === 'running';
  if (replacing) prior.controller.abort();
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
    controller,
    // Say on the page when it's done (Quick apply turns this on for a run it finds still going).
    toast: !!opts.toast,
  };
  aiRuns.set(tabId, run);
  // A run another one replaced (Fill or "Answer with AI" pressed again) finishes on its own: it no longer speaks for
  // the tab, nor lets go of the page's keep-alive the new run is using.
  const current = () => aiRuns.get(tabId) === run;
  const report = (patch) => {
    Object.assign(run, patch);
    if (current()) broadcast(tabId, run);
  };
  // The replaced run's keep-alive gives way to this one's, whose time limit counts from now.
  // Apply for me holds the page for the whole run: an AI run inside it never lets go of that.
  if (replacing && !pilots.has(tabId)) await callFrames(tabId, 'release', [], [0]).catch(() => {});
  await callFrames(tabId, 'hold', [240000], [0]).catch(() => {});
  try {
    const { profile, settings } = await store.getActive();
    const tab = await api.tabs.get(tabId);
    const ctx = {
      profile,
      settings,
      config: await store.aiConfig(),
      controller,
      report,
      tab,
      // A form that isn't a job's is known by its address alone: no job posting is looked for.
      job: opts.noJob ? { url: tab.url } : null,
      cost: 0,
      // A fix asks only what the page still wants: what the model declined on this page stays declined.
      again: !!opts.again || !!opts.fix,
      formKind: opts.formKind || 'job',
      anyForm: !!opts.anyForm,
    };
    const first = await answerRound(tabId, pending, ctx);
    const total = { ...first };
    if (first.filled) {
      // Give the page a moment to show what the answers revealed, then answer only questions not asked before.
      await new Promise((resolve) => setTimeout(resolve, 700));
      // What the answers revealed is the rules' first ("Full degree title" once the degree type is chosen).
      const frames = await callFrames(tabId, 'pending', [
        { profile, settings, ai: true, rules: true, anyForm: !!opts.noJob },
      ]).catch(() => []);
      const seen = new Set(first.keys);
      const fresh = frames
        .flatMap((f) => (f.items || []).map((item) => ({ ...item, frameId: f.frameId })))
        .filter((item) => !seen.has(answers.questionKey(item)));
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
    const error = err && err.name === 'AbortError' ? 'Stopped.' : String((err && err.message) || err);
    report({ status: 'error', stage: 'done', error });
    if (run.toast && current() && error !== 'Stopped.') await showToast(tabId, aiSummaryText(run));
    return runView(run);
  } finally {
    if (current() && !pilots.has(tabId)) callFrames(tabId, 'release', [], [0]).catch(() => {});
  }
}

/** "Answer with AI" from the popup: the questions on the page now, respecting formKind safety gates. */
async function answerPage(tabId, opts = {}) {
  const { profile, settings } = await store.getActive();
  const ready = await aiAvailable(settings, { force: true });
  if (!ready.ok) return { status: ready.reason };
  const frames = await callFrames(tabId, 'pending', [{ profile, settings, ai: true }]);
  const formKind = pickFormKind(frames);
  const anyForm = frames.some((f) => !!f.anyForm);
  const kindGate = aiAllowedForKind(formKind, settings, anyForm);
  if (!kindGate.ok) return { status: kindGate.reason, asked: 0, answered: 0, filled: 0, items: [], skipped: [] };
  const pending = frames.flatMap((f) => (f.items || []).map((item) => ({ ...item, frameId: f.frameId })));
  if (!pending.length) return { status: 'done', asked: 0, answered: 0, filled: 0, items: [], skipped: [] };
  const run = answerWithAi(tabId, pending, {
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

const QUICK_STALE = 15 * 60e3;
// What Quick apply writes for the application: the CV and letter uploads and the pasted letter wait for it.
const QUICK_DOCS = ['file.resume', 'file.coverLetter', 'coverLetter'];
// tabId -> the fill Quick apply starts with (a promise of its summary). What it did is kept in session
// storage too (quickFirst:<tabId>), in case this worker is restarted while the letter is being written.
const quickFirst = new Map();
const quickFirstKey = (tabId) => `quickFirst:${tabId}`;

/** Is Quick apply still writing the letter and CV for the application in this tab? */
async function quickRunningFor(tabId) {
  const status = await store.getQuickStatus().catch(() => null);
  return !!status && status.state === 'running' && status.tabId === tabId && Date.now() - status.at < QUICK_STALE;
}

/**
 * "Quick apply": the whole letter, CV and form in one go. The form gets your details at once (everything
 * but the CV and letter, which it is about to write). The AI work runs in the studio page (long calls die in
 * the worker), opened here as a background tab next to the application with ?quick=1; it reports progress
 * through store.setQuickStatus and asks for the rest of the fill with 'jtf:quick-fill'.
 */
async function quickStart(tabId, opts = {}) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || !/^(https?|file):/.test(tab.url || '')) return { error: CANT_RUN };
  const status = await store.getQuickStatus();
  if (status && status.state === 'running') {
    const fresh = Date.now() - status.at;
    const alive =
      status.studioTabId == null ? fresh < 60e3 : !!(await api.tabs.get(status.studioTabId).catch(() => null));
    if (alive && fresh < QUICK_STALE) return { error: 'Quick apply is already running.' };
  }
  await store.clearQuickApply(); // the previous result goes as soon as a new one is requested
  await sessionArea()
    .remove(quickFirstKey(tabId))
    .catch(() => {});
  await store.setQuickStatus({ state: 'running', message: 'filling in your details…', tabId, studioTabId: null });
  const url = api.runtime.getURL('studio/studio.html') + `?tab=${tabId}&quick=1`;
  const studio = await api.tabs.create({ url, active: false, windowId: tab.windowId, index: tab.index + 1 });
  const now = await store.getQuickStatus();
  if (now && now.state === 'running' && now.studioTabId == null)
    await store.setQuickStatus({ ...now, studioTabId: studio.id });
  // Apply for me makes its own fills, and puts the letter and CV in when they're ready (see pilotRun). A Quick apply of
  // its own is no late letter of an Apply for me before it.
  if (!opts.pilot) {
    await takePilotEnded(tabId);
    quickFirst.set(tabId, quickFirstFill(tabId));
  }
  return { ok: true, studioTabId: studio.id };
}

/** Quick apply's first fill: your details (acknowledgements ticked) while the letter and CV are written. */
async function quickFirstFill(tabId) {
  // Said before the fill clicks anything (a sign-in, the step's "Next"): what Quick apply is doing, with what the account
  // flow and the steps do next. Once the letter is in (that fill has said its piece), the fill's own toast says those.
  const announce = async (summary, next) => {
    if (!(await quickRunningFor(tabId))) return false;
    const flow = (summary.account && summary.account.lines) || [];
    const lines = [];
    if (summary.filled) lines.push(`Quick apply: your details are in (${plural(summary.filled, 'field')}).`);
    lines.push(...flow);
    lines.push(
      summary.detected || summary.held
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
      hold: QUICK_DOCS,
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
  await sessionArea()
    .set({ [quickFirstKey(tabId)]: { filled: summary.filled, detected: summary.detected, ticked: summary.ticked } })
    .catch(() => {});
  return summary;
}

/** What Quick apply's first fill did in this tab ({} when it didn't run), and forget it. */
async function takeQuickFirst(tabId) {
  const running = quickFirst.get(tabId);
  quickFirst.delete(tabId);
  if (running) await running.catch(() => null);
  const kept = await sessionGet(quickFirstKey(tabId), null);
  await sessionArea()
    .remove(quickFirstKey(tabId))
    .catch(() => {});
  return kept || {};
}

/**
 * The studio finished writing: attach its letter (and tailored CV) to this tab and fill the rest of the form.
 * The letter and tailored CV take the place of anything already in their fields (the usual CV a Fill put
 * there, say); everything else is only filled where it is still empty. Says what happened on the page.
 */
async function quickFill(tabId, letterId, options) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab) return { error: 'The application tab was closed.' };
  const letter = (await store.getLetters()).find((l) => l.id === letterId);
  if (!letter) return { error: 'The letter could not be found.' };
  await store.saveLetter({ id: letterId, tabId, attachedAt: Date.now(), url: tab.url });
  // Apply for me is going through the application: it puts them in, on the step that has their uploads.
  const pilot = pilots.get(tabId);
  if (pilot) {
    Object.assign(pilot, { letters: 'done', cv: !!(options && options.cv) });
    return { filled: 0, detected: 0, letter: true, cv: !!(options && options.cv), deferred: true };
  }
  // Apply for me ended (or was stopped) before they were ready: they go into their uploads, and nothing else is
  // filled, ticked or pressed.
  const ended = await takePilotEnded(tabId);
  if (ended) {
    const docs = ['file.coverLetter', 'coverLetter', ...(options && options.cv ? ['file.resume'] : [])];
    const put = await fillTab(tabId, { quick: true, only: docs, force: true });
    const docsIn = (put && put.docs) || {};
    const cvIn = docsIn['file.resume'] === 'filled';
    const letterIn = docsIn['file.coverLetter'] === 'filled' || docsIn.coverLetter === 'filled';
    if (cvIn || letterIn)
      await showToast(
        tabId,
        `Your ${[letterIn && 'cover letter', cvIn && 'tailored CV'].filter(Boolean).join(' and ')} ${cvIn && letterIn ? 'are' : 'is'} in now.`,
        { duration: 15000 },
      );
    return { filled: (put && put.filled) || 0, detected: (put && put.detected) || 0, letter: letterIn, cv: cvIn };
  }
  const first = await takeQuickFirst(tabId);
  const withCv = !!(options && options.cv);
  // AI answers the first fill started carry on (and say when they're in): a new run would start them over.
  const prior = aiRuns.get(tabId);
  const busy = !!prior && prior.status === 'running';
  const replace = ['file.coverLetter', 'coverLetter', ...(withCv ? ['file.resume'] : [])];
  const doneText = (summary) => {
    const run = summary.ai && summary.ai.status === 'running' ? summary.ai : aiRuns.get(tabId);
    return quickDoneText(summary, first, { withCv, run: run ? runView(run) : null });
  };
  let done = null;
  // Said before the fill clicks anything: on an application in steps it carries on to the next one from here.
  const announce = async (summary, next) => {
    if (busy) prior.toast = true;
    done = doneText(summary);
    await showToast(tabId, [done.text, ...next].join('\n'), { undo: summary.undoable, duration: 20000 });
    return true;
  };
  const summary = await fillTab(tabId, {
    quick: true,
    consents: true,
    replace,
    ai: !busy,
    aiToast: true,
    announce,
    check: true,
    forceAi: true,
  });
  if (summary.error) return { error: summary.error };
  done = done || doneText(summary);
  return {
    filled: summary.filled + (first.filled || 0),
    detected: summary.detected,
    ai: summary.ai && summary.ai.filled,
    letter: done.letter,
    cv: done.cv,
    ticked: summary.ticked + (first.ticked || 0),
  };
}

/** The toast at the end of a Quick apply: what went in, and anything left to do by hand. */
function quickDoneText(summary, first, { withCv, run }) {
  const docs = summary.docs || {};
  const letter = docs['file.coverLetter'] === 'filled' || docs.coverLetter === 'filled';
  const cv = docs['file.resume'] === 'filled';
  const lines = [];
  if (!summary.detected && !first.detected) {
    lines.push(
      'Quick apply wrote your cover letter and tailored your CV, but this page has no form. On the application form, press Fill: they go in with your details.',
    );
    return { text: lines.join('\n'), letter, cv };
  }
  const parts = [letter && 'cover letter', cv && (withCv ? 'tailored CV' : 'CV'), 'your details'].filter(Boolean);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
  lines.push(`Quick apply done: ${list} are in.${withCv ? '' : ' (CV not tailored.)'} Review before submitting.`);
  if (withCv && !cv)
    lines.push(
      docs['file.resume']
        ? 'The tailored CV couldn’t go into the CV upload: attach it by hand (it’s under Last quick apply in the JobToFill popup).'
        : 'There’s no free CV upload here. If your usual CV is already attached, remove it and press Fill: the tailored one goes in (a later step gets it too).',
    );
  if (!letter)
    lines.push(
      summary.wantsLetter
        ? 'The cover letter couldn’t go in: attach it by hand (it’s under Last quick apply in the JobToFill popup).'
        : 'This page doesn’t ask for a cover letter; it’s under Last quick apply if you need it.',
    );
  const ticked = (summary.ticked || 0) + (first.ticked || 0);
  if (ticked) lines.push(tickedText(ticked));
  if (summary.missing.length)
    lines.push(
      `Add to your profile: ${summary.missing.slice(0, 5).join(', ')}${summary.missing.length > 5 ? '…' : ''}`,
    );
  if (run && run.status === 'running')
    lines.push(`The AI is still answering ${plural(run.asked, 'question')}: it says here when they’re in.`);
  else if (run && run.status === 'done' && run.filled)
    lines.push(`AI answered ${plural(run.filled, 'question')} (dashed orange outline): check them.`);
  return { text: lines.join('\n'), letter, cv };
}

/**
 * Quick apply stopped before the letter was ready: put in what its first fill held back (your usual CV and
 * letter, as a Fill would), so the form isn't left without them, and say why it stopped.
 */
async function quickRelease(tabId, message) {
  const pilot = pilots.get(tabId);
  if (pilot) {
    Object.assign(pilot, { letters: 'failed', reason: message || 'Quick apply stopped' });
    return { attached: false };
  }
  // After an Apply for me that ended first, as after a Quick apply: the usual CV and letter, nothing else.
  await takePilotEnded(tabId);
  await takeQuickFirst(tabId);
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab) return { attached: false };
  const summary = await fillTab(tabId, { quick: true, only: QUICK_DOCS, force: false });
  const attached = !summary.error && (summary.docs || {})['file.resume'] === 'filled';
  if (message)
    await showToast(
      tabId,
      `Quick apply stopped: ${message}${attached ? '\nYour usual CV was attached instead.' : ''}`,
      { duration: 20000 },
    );
  return { attached };
}

api.tabs.onRemoved.addListener(async (tabId) => {
  const status = await store.getQuickStatus().catch(() => null);
  if (status && status.state === 'running' && status.studioTabId === tabId) {
    const message = 'its tab was closed.';
    await store.setQuickStatus({ ...status, state: 'error', message: `Quick apply stopped: ${message}` });
    if (status.tabId != null) await quickRelease(status.tabId, message).catch(() => {});
  }
});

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
// tabId -> Apply for me's state while it runs there: { letters: off | running | done | failed, cv, reason }.
const pilots = new Map();
// Tabs where Apply for me ended (stopped, or done) while its letter and CV were still being written, kept in session
// storage too (a worker restart must not forget it): when they arrive, they go into their uploads and nothing else is
// filled or pressed on a page the person has taken back.
const pilotEndedKey = (tabId) => `pilotEnded:${tabId}`;
const PILOT_ENDED_KEPT = 15 * 60e3;

/** Apply for me ended here with its letter and CV still being written (`stopped`: by the person). */
function markPilotEnded(tabId, stopped) {
  return sessionArea()
    .set({ [pilotEndedKey(tabId)]: { stopped: !!stopped, at: Date.now() } })
    .catch(() => {});
}

/** The mark markPilotEnded left for this tab, if fresh ({ stopped }), and forget it. */
async function takePilotEnded(tabId) {
  const kept = await sessionGet(pilotEndedKey(tabId), null);
  if (kept)
    await sessionArea()
      .remove(pilotEndedKey(tabId))
      .catch(() => {});
  return kept && Date.now() - kept.at < PILOT_ENDED_KEPT ? kept : null;
}

const PILOT_STEPS = 15; // steps pressed through at most
const PILOT_TRIES = 3; // presses of one step the page may turn down before it stops
const PILOT_LETTERS = 5 * 60e3; // the longest a step with uploads waits for the letter and CV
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
  reportRun(tabId, run);
  return run;
}

function finishRun(tabId, run, state, message, patch) {
  if (run.state !== 'running') return reportRun(tabId, run);
  return reportRun(tabId, run, { ...patch, state, message, stage: 'done', finishedAt: Date.now() });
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
  upload: 'an upload the page turned down',
  secret: 'a password or card detail',
  consent: 'a declaration for you to confirm',
  kept: 'a question JobToFill leaves to you (Settings › Cover letters & AI › Questions the AI may also answer)',
  unknown: 'nothing in your profile or CV answers it',
  ai: 'the AI couldn’t answer it from your profile and CV',
  fill: 'your profile has no answer the page takes',
  rules: 'none of the ways of writing your answer was taken',
  waiting: 'JobToFill wrote it the way the page asks, but the page still says so: check it',
  optin: 'an opt-in (talent pool, keeping your data, marketing): always yours',
  grade: 'grades are never converted from one system to another: write it as the form asks',
  missing: 'your profile has nothing for it: add it in Settings, or type it in',
  noai: 'yours to answer: no AI answers questions here (Settings › Cover letters & AI)',
};

/** The field a problem is about, as a person reads it. */
const problemName = (it) => util.cleanLabel(it.question || it.label || 'a field', 80);

/**
 * Check the page and put right what it still wants, a few rounds at most: the rules first (a fill for what they have
 * an answer to, the value written again the way the page's message asks), then the AI for the questions it may answer,
 * told what the page said and what it turned down. `fill()` makes the rules' fill (its options are the caller's);
 * `refused`: the step was just sent and turned down, so each message now is the page's verdict on what is there.
 * Returns { fixed, items (what is still wrong, with who could put it right), errors (the page's banners), left }.
 */
async function checkAndFix(tabId, { hosts = [], ai = false, run = null, refused = false, fill = null } = {}) {
  const { profile, settings } = await store.getActive();
  const s = { ...settings, consents: true };
  const since = run ? run.startedAt : 0;
  const signal = run ? run.controller.signal : null;
  const look = (fix, fresh) =>
    within(
      callFrames(tabId, 'problems', [{ profile, settings: s, fix, refused: fresh, since, applicationHosts: hosts }]),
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
  let fixed = 0;
  for (let round = 0; round < CHECK_ROUNDS; round++) {
    if (run && run.controller.signal.aborted) break;
    const frames = await look(true, refused && round === 0);
    // Undo pressed since this check began: what it put back stays put back.
    if (frames.some((f) => f.undone))
      return { fixed, items: [], errors: [], left: [], waiting: [], unsure, undone: true };
    if (signal && signal.aborted) break;
    const items = frames.flatMap((f) => (f.items || []).map((it) => ({ ...it, frameId: f.frameId })));
    const rewrote = frames.reduce((n, f) => n + (f.rewrote || 0), 0);
    fixed += rewrote;
    const fills = items.filter((it) => it.fix === 'fill');
    const key = (it) => `${it.frameId}|${it.question}|${it.message}|${it.value}`;
    const toAi = ai ? items.filter((it) => it.fix === 'ai' && it.ai && !asked.has(key(it))) : [];
    const filling = fills.length && fill && round === 0;
    if (!filling && !toAi.length && !rewrote) break;
    if (filling) {
      if (run) reportRun(tabId, run, { stage: 'fixing', message: 'putting in what your profile answers…' });
      const r = await fill().catch(() => null);
      fixed += (r && r.filled) || 0;
    }
    if (toAi.length) {
      toAi.forEach((it) => asked.add(key(it)));
      if (run)
        reportRun(tabId, run, {
          stage: 'fixing',
          message: `asking the AI about ${plural(toAi.length, 'field')} the page still wants…`,
        });
      if (signal && signal.aborted) break;
      const out = await answerWithAi(
        tabId,
        toAi.map((it) => ({ ...it.ai, frameId: it.frameId })),
        { fix: true },
      );
      noteSkipped(out);
      noteUnsure(out);
      fixed += (out && out.filled) || 0;
      if (run) run.ai += (out && out.filled) || 0;
    }
  }
  const frames = await look(false, false);
  const items = frames.flatMap((f) => (f.items || []).map((it) => ({ ...it, frameId: f.frameId })));
  const errors = [...new Set(frames.flatMap((f) => f.errors || []))];
  const said = (it) => reasons.get(keyOf(it.question || '')) || reasons.get(keyOf((it.ai && it.ai.question) || ''));
  const leftOf = (it) => {
    const why = it.fix === 'ai' && !it.why && said(it);
    return {
      question: problemName(it),
      message: it.message,
      why: why
        ? why.withheld
          ? why.reason
          : `${LEFT_WHY.ai} (“${util.cleanLabel(why.reason, 80)}”)`
        : LEFT_WHY[it.why] || LEFT_WHY[it.fix] || LEFT_WHY.unknown,
    };
  };
  // With no AI to ask, a question the AI would have answered is yours: not one "the AI couldn't answer".
  const left = items
    .filter((it) => it.fix !== 'waiting')
    .map((it) => (it.fix === 'ai' && !ai && !it.why ? { ...leftOf(it), why: LEFT_WHY.noai } : leftOf(it)));
  // Written again the way the page asks, and the page still says the same: its verdict, or one it gives only when the
  // step is sent. Apply for me presses to find out; a check with no press to follow lists them.
  const waiting = items.filter((it) => it.fix === 'waiting').map(leftOf);
  return { fixed, items, errors, left, waiting, unsure };
}

/** A list of fields, as a sentence: “A”, “B” and 2 more. */
function fieldList(left, max = 3) {
  const names = [...new Set(left.map((x) => `“${x.question}”`))];
  return joinList(names.slice(0, max)) + (names.length > max ? ` and ${plural(names.length - max, 'more')}` : '');
}

/** What a run's check found, as lines for the page and the popup. */
function checkLines(check) {
  if (!check.left.length) return [];
  const first = check.left[0];
  const lines = [`Left for you: ${fieldList(check.left)}.`];
  if (check.left.length === 1 || check.left.every((x) => x.why === first.why)) lines.push(`(${first.why})`);
  return lines;
}

/**
 * The check after Fill this page or Quick apply: once the AI's answers are in (`settle`), the page is checked and what
 * it still wants put right. Runs in the background; its run says how it went. Returns the run.
 */
function checkAfter(tabId, kind, { settle, hosts, ai }) {
  if (pilots.has(tabId)) return null;
  const run = startRun(tabId, kind);
  reportRun(tabId, run, { stage: 'answering', message: 'the AI is answering the questions left…' });
  const stopped = () => runs.get(tabId) !== run || run.controller.signal.aborted;
  run.done = (async () => {
    if (settle) await settle();
    if (stopped()) return finishRun(tabId, run, 'stopped', 'Stopped before checking the page.');
    reportRun(tabId, run, { stage: 'checking', message: 'checking the page…' });
    const check = await checkAndFix(tabId, {
      hosts,
      ai,
      run,
      // Never over what you typed since you pressed, whatever Overwrite says.
      fill: () => fillTab(tabId, { pilot: true, ai: false, keep: true, applicationHosts: hosts }),
    });
    if (check.undone) return finishRun(tabId, run, 'stopped', 'Undone: the check stopped there.');
    if (stopped()) return finishRun(tabId, run, 'stopped', 'Stopped.');
    const left = [...check.left, ...check.waiting];
    const lines = checkLines({ left });
    const fixed = check.fixed ? `Put right ${plural(check.fixed, 'field')} the page still wanted. ` : '';
    const message = left.length ? `${fixed}${lines.join(' ')}` : `${fixed}Everything the page asks for is in.`;
    const { settings } = await store.getActive();
    if (settings.toast !== false && (check.fixed || left.length))
      await showToast(tabId, `Checked the page. ${message}`.trim(), { duration: 15000 }).catch(() => {});
    return finishRun(tabId, run, left.length ? 'stopped' : 'done', message, {
      fixed: run.fixed + check.fixed,
      left,
      problems: check.items,
    });
  })().catch((err) => finishRun(tabId, run, 'error', String((err && err.message) || err)));
  return run;
}

/** "Apply for me" from the popup: { ok } once it has started (it runs on in the background), or { error }. */
async function autopilot(tabId) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab || !/^(https?|file):/.test(tab.url || '')) return { error: CANT_RUN };
  const prior = runs.get(tabId);
  if (prior && prior.kind === 'auto' && prior.state === 'running')
    return { error: 'Apply for me is already running on this page.' };
  const run = startRun(tabId, 'auto');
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

/** Wait for Quick apply's letter and CV (Apply for me started it), at most PILOT_LETTERS. */
async function lettersReady(tabId, pilot, signal) {
  const until = Date.now() + PILOT_LETTERS;
  while (pilot.letters === 'running' && Date.now() < until && !signal.aborted) {
    const status = await store.getQuickStatus().catch(() => null);
    // The writing tab went (closed, or a worker restart lost track of it): it isn't coming.
    if (!status || status.tabId !== tabId || status.state !== 'running') {
      if (pilot.letters === 'running') pilot.letters = status && status.state === 'done' ? 'done' : 'failed';
      if (pilot.letters === 'failed' && !pilot.reason)
        pilot.reason = String((status && status.message) || 'Quick apply stopped').replace(
          /^Quick apply stopped:\s*/,
          '',
        );
      break;
    }
    await sleep(1000);
  }
  if (pilot.letters === 'running' && !signal.aborted) {
    pilot.letters = 'failed';
    pilot.reason = 'they took too long';
  }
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

/** Apply for me's run: see autopilot(). */
async function pilotRun(tabId, run) {
  const { profile, settings } = await store.getActive();
  const signal = run.controller.signal;
  const started = Date.now();
  const pilot = { letters: 'off', cv: false, reason: '' };
  pilots.set(tabId, pilot);
  const toast = (text, duration) =>
    settings.toast !== false ? showToast(tabId, text, { duration: duration || 12000 }).catch(() => {}) : null;
  const say = (stage, message) => reportRun(tabId, run, { stage, message });
  const where = () => (run.total ? ` (step ${run.step} of ${run.total})` : '');
  const notes = [];
  const done = async (state, line) => {
    if (pilot.letters === 'running') {
      const status = await store.getQuickStatus().catch(() => null);
      if (status && status.state === 'error') Object.assign(pilot, { letters: 'failed', reason: status.message });
      else
        notes.push(
          signal.aborted
            ? 'Your cover letter and tailored CV are still being written: they go into their uploads when ready (nothing else is filled or pressed), and they’re under Last quick apply.'
            : 'Your cover letter and tailored CV are still being written: they go in by themselves when ready.',
        );
    }
    if (pilot.letters === 'failed' && !notes.some((n) => /usual CV/.test(n)))
      notes.push(
        `No cover letter or tailored CV: ${String(pilot.reason || 'Quick apply stopped').replace(/^Quick apply stopped:\s*/, '')}`,
      );
    const lines = [line.replace(/^./, (c) => c.toUpperCase()), ...notes].filter(Boolean);
    if (run.ai) lines.push(`The AI answered ${plural(run.ai, 'question')} (dashed orange outline): read them first.`);
    await toast(`Apply for me: ${lines.join('\n')}`, 30000);
    return finishRun(tabId, run, state, lines.join(' '), { lines });
  };

  const ready = await aiAvailable(settings, { force: true });
  let hosts = await applicationHosts(tabId);
  // The letter and CV, once the page is an application (or the job's own posting): a checkout's or a sign-in's text is
  // no job to write for. A Quick apply already writing for this tab is carried on with: its letter and CV are these.
  const startLetters = async () => {
    if (!ready.ok || pilot.letters !== 'off' || signal.aborted) return;
    const look = await pilotLook(tabId, profile, hosts, run.steps, [], signal);
    const tab = await api.tabs.get(tabId).catch(() => null);
    const described = jobpage.ats((tab && tab.url) || '').stage === 'description';
    if (!(look && look.application) && !described) return;
    if (await quickRunningFor(tabId)) {
      pilot.letters = 'running';
      return;
    }
    pilot.letters = 'asked';
    say('letters', 'writing your cover letter and tailoring your CV…');
    const q = await quickStart(tabId, { pilot: true }).catch((err) => ({ error: String((err && err.message) || err) }));
    if (!q.error || (await quickRunningFor(tabId))) pilot.letters = 'running';
    else notes.push(`No cover letter or tailored CV: ${q.error}`);
  };
  if (!ready.ok)
    notes.push(
      ready.reason === 'setup'
        ? 'No AI is set up (Settings › Cover letters & AI), so JobToFill filled what your profile answers and wrote no cover letter.'
        : 'The AI isn’t allowed to answer here, so JobToFill filled what your profile answers.',
    );
  let tries = 0;
  let refused = false;
  let stale = [];
  let flowWaits = 0;
  let lookFails = 0;
  let passes = 0;
  // What was on the page when Next was last pressed: the control, the dialogs over the step, whether the step was in one.
  let pressed = null;
  try {
    for (;;) {
      if (signal.aborted) return done('stopped', 'stopped. What’s filled in stays: carry on yourself.');
      if (Date.now() - started > PILOT_TOTAL) return done('stopped', 'stopped after 25 minutes: carry on yourself.');
      // The page that keeps this worker awake is a new one after each step (and the AI's runs let go of it).
      await within(callFrames(tabId, 'hold', [PILOT_TOTAL], [0]), 15e3, signal);
      say('reading', `reading the page${where()}…`);
      await within(callFrames(tabId, 'sweep'), 30e3, signal);
      if (signal.aborted) continue;
      // A job's description with no application on it (Brevan Howard's posting, whose only form is "Sign up to receive
      // job alerts"): nothing there is the application's, so nothing is filled.
      if (!run.steps) {
        const tab = await api.tabs.get(tabId).catch(() => null);
        const described = jobpage.ats((tab && tab.url) || '').stage === 'description';
        if (described && (await pilotLook(tabId, profile, hosts, 0, [], signal)) === null)
          return done(
            'stopped',
            'this is the job’s description, not its application: press its “Apply” button, then press Apply for me on the form.',
          );
      }
      await startLetters();
      if (signal.aborted) continue;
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
      });
      if (signal.aborted) continue;
      if (summary.error) {
        // The page was going away under the fill (a step saving, a redirect): it is read again once it has loaded.
        if (lookFails++ < 2) {
          await tabSettled(tabId, signal);
          continue;
        }
        return done('error', summary.error);
      }
      run.filled += summary.filled || 0;
      run.ai += (summary.ai && summary.ai.filled) || 0;
      hosts = await applicationHosts(tabId, hosts);
      // A sign-in or sign-up page: the account flow (Settings › Sign in and create job-portal accounts for me) acts,
      // and the application is carried on with once it is there; one it can't get through is yours.
      const account = summary.account || { lines: [], clicked: [] };
      if ((await getFlow(tabId)) && flowWaits < 8) {
        // Signing in or creating the account is under way (a click, an emailed code): carried on once it's done.
        flowWaits++;
        say('account', account.lines[0] || 'signing you in…');
        for (const until = Date.now() + 90e3; Date.now() < until && !signal.aborted;) {
          await sleep(1500);
          if (!(await getFlow(tabId))) break;
        }
        await sleep(1500);
        continue;
      }
      if (account.lines && account.lines.length && !summary.jobContext && !/^Signed in/.test(account.lines[0]))
        return done('stopped', account.lines.join(' '));
      // The letter and CV go into this step's uploads: it waits for them (they may be ready already: the fill held the
      // uploads while they were still being written).
      if (summary.held && /^(running|done|failed)$/.test(pilot.letters)) {
        if (pilot.letters === 'running') {
          const at = await pilotLook(tabId, profile, hosts, run.steps, stale, signal);
          if (at && at.progress && at.progress.total)
            reportRun(tabId, run, { step: at.progress.step, total: at.progress.total });
          say('letters', `waiting for your cover letter and tailored CV to go in${where()}…`);
          await lettersReady(tabId, pilot, signal);
        }
        if (signal.aborted) continue;
        const put =
          pilot.letters === 'done'
            ? await fillTab(tabId, {
                pilot: true,
                consents: true,
                ai: false,
                keep: true,
                signal,
                replace: ['file.coverLetter', 'coverLetter', ...(pilot.cv ? ['file.resume'] : [])],
                applicationHosts: hosts,
              })
            : await fillTab(tabId, { pilot: true, only: QUICK_DOCS, force: false });
        run.filled += (put && put.filled) || 0;
        if (pilot.letters !== 'done')
          notes.push(
            `Your usual CV went in: the cover letter and tailored CV weren’t ready (${pilot.reason || 'see Last quick apply'}).`,
          );
      }
      if (signal.aborted) continue;
      say('checking', `checking the page${where()}…`);
      const check = await checkAndFix(tabId, {
        hosts,
        ai: ready.ok,
        run,
        refused,
        fill: () =>
          fillTab(tabId, { pilot: true, consents: true, ai: false, keep: true, signal, applicationHosts: hosts }),
      });
      if (check.undone) return done('stopped', 'undone: Apply for me stopped there.');
      if (signal.aborted) continue;
      refused = false;
      run.fixed += check.fixed;
      reportRun(tabId, run, { left: check.left, problems: check.items });
      const page = await pilotLook(tabId, profile, hosts, run.steps, stale, signal);
      if (page && page.failed) {
        if (lookFails++ < 3) {
          await tabSettled(tabId, signal);
          continue;
        }
        return done('stopped', `the page kept changing while JobToFill read it${where()}: carry on yourself.`);
      }
      lookFails = 0;
      if (!page) {
        const [acct] = await within(callFrames(tabId, 'accountState', [{ profile }], [0]), 15e3, signal);
        if (acct && /^(login|signup|verify|chooser)$/.test(acct.kind || ''))
          return done(
            'stopped',
            'this is a sign-in page: sign in (or create your account), then press Apply for me again on the application.',
          );
        if (!summary.detected && !run.steps)
          return done(
            'stopped',
            'there’s no application form on this page: open the application itself, then press Apply for me again.',
          );
        return done(
          check.left.length ? 'stopped' : 'done',
          check.left.length
            ? checkLines(check).join(' ')
            : 'everything on this page is filled in. Check it, then submit it yourself.',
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
          );
      }
      const left = check.left;
      if (page.final) {
        run.final = true;
        if (left.length)
          return done(
            'stopped',
            `${run.steps || run.total ? `this is the last step${where()}, but the page still wants` : 'the form still wants'} ${fieldList(left)}: ${left[0].why}. Fill ${left.length === 1 ? 'it' : 'them'} in, then submit it yourself.`,
          );
        const waiting = check.items.filter((it) => it.fix === 'waiting');
        return done(
          'done',
          `ready to submit${where()}: every ${run.steps ? 'step is' : 'field the page asks for is'} filled in and the page shows no errors${waiting.length ? ` (it hasn’t yet said whether it takes ${fieldList(waiting)})` : ''}. Check your application, then press Submit yourself.`,
        );
      }
      if (!page.next)
        return done(
          left.length ? 'stopped' : 'done',
          left.length
            ? checkLines(check).join(' ')
            : 'everything on this page is filled in. Check it, then submit it yourself.',
        );
      if (page.blockers.some((b) => b.kind === 'captcha'))
        return done('stopped', 'complete the “I’m not a robot” check, then press Apply for me again.');
      const terms = page.blockers.filter((b) => b.kind === 'terms');
      if (terms.length)
        return done(
          'stopped',
          `tick ${joinList(terms.map((b) => `“${b.label}”`))} yourself, then press Apply for me again.`,
        );
      const missing = page.blockers.filter((b) => b.kind === 'missing');
      if (missing.length) {
        const named = left.length ? left : missing.map((b) => ({ question: b.label, why: LEFT_WHY.unknown }));
        return done(
          'stopped',
          `fill in ${fieldList(named)}${where()} (${named[0].why}), then press Apply for me again.`,
        );
      }
      // A step isn't left on an answer the AI's own fact-check couldn't stand behind (as auto-advance does).
      const unsure = [...unsureOf(summary.ai), ...(check.unsure || [])];
      if (unsure.length)
        return done(
          'stopped',
          `the AI’s answer to “${util.cleanLabel(unsure[0], 80)}”${where()} says something your CV doesn’t back up: check it (the popup lists it), then press Apply for me again.`,
        );
      // A banner on the step counts as answered only once something answered it: this step pressed and turned down, or
      // a field put right since.
      const real = page.errors.filter((e) => !stale.includes(e));
      const answeredSince = tries > 0 || check.fixed > 0 || (check.waiting || []).length > 0;
      if (real.length && (left.length || !answeredSince))
        return done(
          'stopped',
          left.length
            ? `the page says “${real[0]}”${where()}: ${fieldList(left)} ${left.length === 1 ? 'is' : 'are'} yours to put right (${left[0].why}). Then press Apply for me again.`
            : `the page says “${real[0]}”${where()}: fix that, then press Apply for me again.`,
        );
      if (run.steps >= PILOT_STEPS) return done('stopped', `stopped after ${PILOT_STEPS} steps: carry on yourself.`);
      // Pressed again only as the same control: what the step offers now isn't what was pressed (a dialog's own
      // "Continue", another button) is yours to judge.
      if (tries > 0 && pressed && page.next !== pressed.next)
        return done(
          'stopped',
          `the page now offers “${page.next}” where it offered “${pressed.next}”${where()}: carry on yourself.`,
        );
      // Stopped meanwhile (a fill or the AI's answers were under way): nothing more is pressed.
      if (signal.aborted) continue;
      // Press the step's own Next: banners already answered by the fixes above don't hold it back.
      stale = page.errors;
      pressed = { next: page.next, dialogs: page.dialogs || [], inDialog: !!page.inDialog };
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
        );
      const moved = await afterPress(tabId, page, profile, hosts, signal);
      if (moved === 'gone') return finishRun(tabId, run, 'error', 'The application tab was closed.');
      if (moved === 'dialog') {
        const now = await pilotLook(tabId, profile, hosts, run.steps, [], signal);
        const opened = ((now && now.dialogs) || []).filter((d) => !pressed.dialogs.includes(d));
        const words = opened[0] || (now && now.inDialog) || '';
        return done(
          'stopped',
          `the page opened ${words ? `“${util.cleanLabel(words, 90)}”` : 'a dialog'} after “${page.next}”${where()}: answer it yourself (JobToFill never does), then press Apply for me again.`,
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
        return done('stopped', `${says}${where()}. Check that step, then press Apply for me again.`);
      }
      say('fixing', `the page turned the step down${where()}: reading what it says…`);
    }
  } finally {
    pilots.delete(tabId);
    if (pilot.letters === 'running') markPilotEnded(tabId, signal.aborted);
    // Stopped: a sign-in the run started goes no further either.
    if (signal.aborted) {
      clearTimeout(flowTimers.get(tabId));
      flowTimers.delete(tabId);
      endFlow(tabId).catch(() => {});
    }
    callFrames(tabId, 'release', [], [0]).catch(() => {});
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
 * a sign-in or sign-up form (no job-application questions or uploads):
 *   - sign-in page, a login saved for this site (and employer): click its sign-in button;
 *   - sign-in page, no known account: click its "Create account" link, and fill the sign-up page that opens;
 *   - sign-up page: once everything is in and any CAPTCHA is solved by the person, click "Create account"; the
 *     code it emails is typed in by the code watcher, which then confirms that step;
 *   - "An account with this email already exists": go back to sign in, with the saved or default password.
 *     Workday says it without words: "Create Account" with a known email lands on its sign-in page with nothing
 *     on it, where a new account gets "An email has been sent to you. Please verify your account.";
 *   - "Please verify your account": the link the site emailed is opened (with Nylas connected), then sign in;
 *   - a sign-in refused with a password JobToFill made or saved: once more with your default password;
 *   - a page of ways in (Workday's "Sign in with Google / Apple / email"): "Sign in with email".
 * One flow per tab, kept for minutes in session storage, at most FLOW_CLICKS clicks, only on the same site (and
 * employer), ended when the tab goes elsewhere. The page side (content/account.js) only clicks controls whose
 * wording passes JTF.accounts.intent(), and re-checks the page before each click.
 */
const FLOW_TTL = 10 * 60e3;
const FLOW_CLICKS = 6;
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

function joinList(items) {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0] || '';
}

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

/** Is there an account at this site (and employer) as far as your saved logins know? */
async function accountKnown(page) {
  return !!passwords.findCredential(await passwords.read(), page.host, page.portal, true);
}

/**
 * An account created with your default password: remember it with your saved logins, so later sign-ins know it
 * exists. Returns the new login's id (taken back if the site then says the account already existed).
 */
async function rememberDefault(tabId, page) {
  const last = await lastSecrets.get(tabId);
  if (!last || last.source !== 'default' || last.host !== page.host) return null;
  let id = null;
  await passwords.update((data) => {
    if (!data.defaultPassword || passwords.findCredential(data, page.host, last.portal, true)) return;
    const cred = newCredential(
      page.host,
      last.username,
      data.defaultPassword,
      last.portal,
      'Created with your default password',
    );
    data.credentials.push(cred);
    id = cred.id;
  });
  return id;
}

/**
 * The account existed before this flow: the logins it saved on the way (one made up for the sign-up page, one
 * "Created with your default password") aren't its password after all.
 */
async function forgetMade(flow) {
  const ids = [flow.remembered, flow.generated].filter(Boolean);
  flow.remembered = flow.generated = null;
  if (ids.length)
    await passwords.update((data) => (data.credentials = data.credentials.filter((c) => !ids.includes(c.id))));
}

/**
 * Signed in with your default password where the login saved for the site (or none) didn't work: keep it for next
 * time, in place of the one that failed.
 */
async function rememberSignin(flow) {
  const who = flow.signin;
  if (!who) return;
  await passwords.update((data) => {
    if (!data.defaultPassword) return;
    const old = data.credentials.find((c) => c.id === who.stale);
    if (old) Object.assign(old, { password: data.defaultPassword, note: 'Your default password signed in' });
    else if (!passwords.findCredential(data, who.host, who.portal, true))
      data.credentials.push(
        newCredential(who.host, who.username, data.defaultPassword, who.portal, 'Your default password signed in'),
      );
  });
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
          await putFlow(flow);
        }
        // Pages that change in place (Workday's sign-in turning into its sign-up, an error under the form) have no
        // load to continue from: look again shortly. A real page load reschedules this.
        scheduleFlow(tabId, which !== 'submit' ? 2000 : retrying ? 8000 : 3000);
        return;
      }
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

/** Fill the sign-in page again with another password (the one `flow.useDefault` or the saved logins now give). */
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

/**
 * A sign-in page during a flow: what the site's answer to the last step means. Returns a step, or { line } to say
 * before signing in as usual, or null.
 */
async function loginStep(tabId, flow, page, opts) {
  const host = page.host;
  const stop = (line) => ({ lines: [line], end: true, clicked: flow.clicks.map((c) => c.label) });
  const tried = await lastSecrets.get(tabId);
  const made = flow.stage === 'registered';
  // Waiting for the email: another look at the page changes nothing, but your own Fill means you verified it.
  if (flow.stage === 'verify-email') {
    if (opts && opts.auto) return { lines: [] };
    flow.stage = 'link-opened';
  }

  // The account was made and waits for the link the site emailed (or a sign-in found it not verified yet).
  if (page.verifyEmail && !page.badLogin) {
    if (flow.stage === 'link-opened') return null;
    if (flow.linkOpened)
      return stop(
        `${host} still says your account isn’t verified: open the link in its email yourself, then press Fill.`,
      );
    flow.stage = 'verify-email';
    // That notice stays on the page: it says nothing about the sign-in that follows.
    flow.seen = [...new Set([...(flow.seen || []), ...(page.notices || [])])];
    const what = made ? `Account created on ${host}.` : `${host} wants your account verified first.`;
    if (await otpReady()) {
      flow.expires = Math.max(flow.expires, Date.now() + VERIFY_WAIT);
      return {
        lines: [`${what} Waiting for the email that verifies it: JobToFill opens its link, then signs you in.`],
        act: () => watchOtp(tabId).catch(() => {}),
      };
    }
    return stop(
      `${what} Open the link it emailed you, then press Fill: JobToFill signs you in. (Connect your inbox under JobToFill › Email codes to have the link opened for you.)`,
    );
  }

  if (page.badLogin) {
    const data = await passwords.read();
    // A password JobToFill made or saved didn't work: your default password, once.
    if (!flow.retried && data.defaultPassword && tried && tried.host === host && !tried.isDefault) {
      flow.retried = true;
      flow.useDefault = true;
      flow.stale = page.notices || [];
      flow.signin = {
        host,
        portal: page.portal || '',
        username: tried.username,
        stale: tried.source === 'saved' ? tried.id : null,
      };
      const ours = !!tried.id && [flow.generated, flow.remembered].includes(tried.id);
      // Logins saved on the way here aren't the account's password: it existed before.
      await forgetMade(flow);
      flow.stage = 'retry';
      const which = ours || tried.source !== 'saved' ? 'the password JobToFill made' : 'the password saved for it';
      return refillStep(tabId, flow, `${host} didn’t take ${which}: trying your default password…`);
    }
    await forgetMade(flow);
    const what =
      tried && tried.isDefault
        ? flow.signin && flow.signin.stale
          ? 'the password saved for it or your default password'
          : 'your default password'
        : 'the password JobToFill has for it';
    const already =
      flow.made || flow.accountExisted ? `An account with your email already exists on ${host}, but ` : '';
    const sentence = already ? `${already}it didn’t take ${what}` : `${host} didn’t take ${what}`;
    return stop(
      `${sentence}. Use “Forgot your password?” on this page to set a new one (your default password, if you like), then press Fill.`,
    );
  }

  // The box still holds a login just found wrong (its replacement is on its way): never signed in with.
  if (flow.useDefault && tried && tried.host === host && !tried.isDefault) return { lines: [] };

  // Sent back to sign in right after "Create Account", with nothing said: Workday's way of saying the email already
  // has an account (a new one gets "An email has been sent to you"). The password just made up isn't its password.
  if (made && (page.system === 'workday' || flow.family === 'workday') && !page.errors.length) {
    flow.accountExisted = true;
    flow.stage = 'existing';
    const madeUp = !!(tried && tried.id && tried.id === flow.generated);
    await forgetMade(flow);
    const data = await passwords.read();
    const saved = passwords.findCredential(data, host, page.portal);
    if (madeUp && !saved && !data.defaultPassword)
      return stop(
        `An account with your email already exists on ${host}, and JobToFill doesn’t have its password. Sign in yourself (“Forgot your password?” sets a new one).`,
      );
    const which = saved ? 'the password saved for it' : 'your default password';
    if (!saved) {
      flow.useDefault = true;
      flow.signin = { host, portal: page.portal || '', username: (tried && tried.username) || '', stale: null };
    }
    const line = `An account with your email already exists on ${host}: signing in with ${which}…`;
    if (madeUp) return refillStep(tabId, flow, line);
    return { line };
  }
  return null;
}

/**
 * The next step on a sign-in, sign-up or code page: { lines, act?, end? }. `opts.auto`: a look the flow took itself
 * (after one of its clicks), not a Fill you pressed.
 */
async function flowDecide(tabId, flow, page, opts) {
  const host = page.host;
  const stop = (line) => ({ lines: [line], end: true, clicked: flow.clicks.map((c) => c.label) });
  if (page.kind === 'verify') {
    flow.stage = 'verify';
    if (await otpReady()) {
      await watchOtp(tabId).catch(() => {});
      return { lines: ['Waiting for the code emailed to you: JobToFill types it in and carries on.'] };
    }
    return stop(
      'Enter the code emailed to you (connect your inbox under JobToFill › Email codes to have it typed in).',
    );
  }
  if (flow.clicks.length >= FLOW_CLICKS)
    return stop(`JobToFill stopped after ${FLOW_CLICKS} steps: finish here yourself.`);
  if (page.kind === 'chooser')
    return clickStep(tabId, flow, page, 'to-email', `Choosing “${page.toEmail}” on ${host}…`);
  if (page.kind === 'signup' && page.exists) {
    flow.accountExists = flow.accountExisted = true;
    await forgetMade(flow).catch(() => {});
    if (page.toSignin)
      return clickStep(
        tabId,
        flow,
        page,
        'to-signin',
        `An account with your email already exists on ${host}: going to “${page.toSignin}”…`,
        { stage: 'to-signin' },
      );
    return stop(`An account with your email already exists on ${host}: sign in with your password.`);
  }
  let said = '';
  if (page.kind === 'login') {
    const step = await loginStep(tabId, flow, page, opts);
    if (step && step.line) said = step.line;
    else if (step) return step;
  }
  if (page.errors.length) return stop(`The page says: “${page.errors[0]}”. Fix that and press Fill again.`);
  if (page.kind === 'login' && !flow.accountExists && !(await accountKnown(page))) {
    if (page.toSignup && flow.stage !== 'to-signin') {
      flow.stage = 'to-signup';
      return clickStep(
        tabId,
        flow,
        page,
        'to-signup',
        `No account for ${host} in JobToFill yet: opening “${page.toSignup}” to create one…`,
      );
    }
    if (!page.passwordFilled)
      return stop(`No login for ${host} saved in JobToFill: sign in yourself, or create an account.`);
  }
  if (!page.passwordFilled)
    return stop(
      page.kind === 'signup'
        ? 'No password to create the account with: fill one in and press Fill again.'
        : `No password for ${host}: sign in yourself.`,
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
  if (!page.ready || !page.submit)
    return stop(`JobToFill couldn’t find the button that ${doing}: finish here yourself.`);
  if (page.kind === 'signup')
    return clickStep(tabId, flow, page, 'submit', `Creating your account on ${host} (clicking “${page.submit}”)…`, {
      stage: 'registered',
      accountExists: true,
      made: true,
    });
  const signing = `Signing you in to ${host} (clicking “${page.submit}”)…`;
  return clickStep(tabId, flow, page, 'submit', said ? `${said}\n${signing}` : signing, {
    stage: 'signin',
    linkOpened: flow.linkOpened || flow.stage === 'link-opened',
  });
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
  const page = applying ? null : pick('signup') || pick('login') || pick('verify') || pick('chooser');
  if (!page) {
    if (!flow) return null;
    await endFlow(tabId);
    // Landed on the application after signing in: say what was clicked on the way.
    if (applying && flow.useDefault) await rememberSignin(flow).catch(() => {});
    if (applying && flow.clicks.length)
      return {
        lines: [`Signed in: JobToFill clicked ${quote(flow.clicks.map((c) => c.label))} on the way here.`],
        clicked: flow.clicks.map((c) => c.label),
      };
    return null;
  }
  let secure = false;
  try {
    secure = isSecureUrl(new URL(page.url));
  } catch (err) {
    /* not a web page */
  }
  if (!secure) return null;
  // Never run account auto-submit on checkout pages.
  if (page.formKind === 'checkout') {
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
    const trail = await readTrail(tabId);
    const here = (page.url || '').split('#')[0];
    const onJobTrail = trail.some((t) => t.url !== here && sameSite(hostOf(t.url), page.host));
    if (!onJobTrail) return null;
    allowNonJob = true;
  }
  if (!flow)
    flow = {
      id: util.uid(),
      tabId,
      ...flowPlace(page.url),
      portal: page.portal || '',
      startedAt: Date.now(),
      expires: Date.now() + FLOW_TTL,
      clicks: [],
      stage: 'start',
      quick: !!opts.quick,
      allowNonJob: allowNonJob || !!opts.quick,
    };
  if (page.portal && !flow.portal) flow.portal = page.portal;
  if (opts.fillStartedAt) flow.fillStartedAt = opts.fillStartedAt;
  flow.waiting = null;
  const step = await flowDecide(tabId, flow, page, { auto: !!opts.auto });
  if (step.end) await endFlow(tabId);
  else await putFlow(flow);
  return step;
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

async function continueFlow(tabId) {
  const busy = flowBusy.get(tabId);
  if (busy) {
    busy.again = true;
    return;
  }
  flowEnter(tabId);
  try {
    // Only after one of the flow's own clicks (a wait it was in ended with the page it was on).
    const flow = await getFlow(tabId);
    if (!flow || !flow.clicks.length) return;
    // Mid-navigation: the page's "complete" brings this back.
    const tab = await api.tabs.get(tabId).catch(() => null);
    if (!tab || tab.status === 'loading') return;
    // Pages built by scripts (Workday) show their form a moment after loading.
    for (let i = 0; i < 4; i++) {
      const summary = await fillTab(tabId, {
        toast: true,
        flow: true,
        auto: true,
        consents: flow.quick || undefined,
        quick: false,
      });
      if (summary.error || summary.detected || summary.account) return;
      await sleep(1500);
      if (!(await getFlow(tabId))) return;
    }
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

api.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (!info.url && info.status !== 'complete') return;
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
  lastSecrets.delete(tabId);
  advancing.delete(tabId);
  declined.delete(tabId);
  // A run still asking the model for a closed tab would spend the person's credit on answers with nowhere to go.
  const run = aiRuns.get(tabId);
  if (run && run.status === 'running') run.controller.abort();
  aiRuns.delete(tabId);
  // So would a check or Apply for me: they stop, and nothing of theirs is kept for a tab that is gone.
  const kept = runs.get(tabId);
  if (kept && kept.state === 'running') kept.controller.abort();
  runs.delete(tabId);
  pilots.delete(tabId);
  sessionArea()
    .remove([runKey(tabId), pilotEndedKey(tabId)])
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
    if (msg.timedOut)
      await showToast(tabId, 'JobToFill stopped waiting: finish signing in here yourself.', { duration: 10000 });
    return { ok: true };
  }
  const { profile } = await store.getActive();
  const [state] = await callFrames(
    tabId,
    'accountState',
    [{ profile, ignore: flowIgnore(flow) }],
    [sender.frameId],
  ).catch(() => [null]);
  const page = state && { ...state, frameId: sender.frameId };
  if (!page || !page.pure || !['login', 'signup', 'verify'].includes(page.kind)) {
    await endFlow(tabId);
    return { ok: false };
  }
  const step = await flowDecide(tabId, flow, page, { auto: true });
  if (step.end) await endFlow(tabId);
  else await putFlow(flow);
  if (settings.toast !== false && step.lines.length) await showToast(tabId, step.lines.join('\n'), { duration: 15000 });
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
  if (!state || state.kind !== 'verify' || !state.pure || !state.ready || flow.clicks.length >= FLOW_CLICKS)
    return { ok: false };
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
 * A later step of the same application updates its entry (store.addHistory).
 */
async function logApplication(tabId, top, filled, profileName) {
  const known = await knownTabJob(tabId, top.url).catch(() => null);
  let page = null;
  if (!known || !known.company || !known.title) {
    const [frame] = await readJobPages(tabId, [0]).catch(() => []);
    page = frame && !frame.error ? frame : null;
  }
  const k = known || {};
  const p = page || {};
  const ats = p.ats && p.ats.name ? p.ats : jobpage.ats(top.url);
  const posting = p.posting && p.posting.url ? p.posting.url : '';
  return store.addHistory({
    url: top.url,
    host: top.host,
    title: top.title,
    filled,
    profile: profileName,
    company: String(k.company || p.company || '').slice(0, 120),
    role: String(k.title || p.title || '').slice(0, 160),
    location: String(k.location || p.location || '').slice(0, 120),
    jobUrl: k.url && k.url !== top.url ? k.url : posting || p.canonical || '',
    ats: ats.name || '',
    jobId: String(ats.jobId || (p.jobIds || [])[0] || ''),
    atsCompany: ats.company || '',
  });
}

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

/**
 * One look at the inbox (Settings › Application log › "Follow my applications in my inbox"): the messages since the
 * last look, listed without their bodies; those from a recruiting system or naming an employer applied to read in
 * full; each one sorted (tracker.classify) and put on its application (tracker.match, tracker.advance). One that is
 * news but could be no application or several waits under "Unsorted" for you. Nothing is sent, moved, marked or
 * deleted, and nothing goes to the AI. → { read, looked, news, matched, unsorted, more, error }.
 */
async function runTracker() {
  const { tracker } = globalThis.JTF;
  const settings = await store.getSettings();
  if (!settings.trackApplications) return { off: true };
  const config = await otpReady();
  if (!config) return { error: 'Connect your inbox first (Settings › Email codes).' };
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
      ...what,
    });
  }
  // Put on their applications, against the log as it is now (a stage set by hand meanwhile stays).
  let matched = 0;
  const unsorted = [];
  await store.updateHistory((list) => {
    const byId = new Map(list.map((a) => [a.id, a]));
    for (const n of news) {
      const hit = tracker.match({ from: n.fromList, subject: n.subject, text: n.text, at: n.at }, list);
      if (hit && hit.id && byId.has(hit.id)) {
        const next = tracker.advance(byId.get(hit.id), { ...n, why: hit.why });
        byId.set(hit.id, next);
        list[list.findIndex((a) => a.id === hit.id)] = next;
        matched++;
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
    unsorted: [...unsorted, ...(t.unsorted || []).filter((u) => !unsorted.some((x) => x.messageId === u.messageId))],
    lastRun: run,
  }));
  return run;
}

/**
 * The tracker page's changes, made here so they never cross a look at the inbox writing the log: a stage set by hand
 * (or cleared), notes, an application removed; an unsorted email put on an application, added as a new one, or set
 * aside.
 */
async function editApplications(msg) {
  const { tracker } = globalThis.JTF;
  const now = Date.now();
  if (msg.action === 'stage' || msg.action === 'notes' || msg.action === 'remove') {
    await store.updateHistory((list) =>
      msg.action === 'remove'
        ? list.filter((a) => a.id !== msg.id)
        : list.map((a) => {
            if (a.id !== msg.id) return a;
            if (msg.action === 'notes') return { ...a, notes: String(msg.notes || '').slice(0, 4000) };
            return tracker.setStage(a, msg.stage || null, now);
          }),
    );
    return { ok: true };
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
        return list.map((a) => (a.id === msg.id ? tracker.advance(a, event) : a));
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
    return fillTab(tabId, {
      toast: !!msg.toast,
      flow: true,
      check: msg.check !== false,
      forceAi: !!msg.ai,
      cardId: msg.cardId || null,
    });
  },
  'jtf:autopilot': async (msg) => {
    const tabId = await tabIdOf(msg);
    return tabId == null ? { error: CANT_RUN } : autopilot(tabId);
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
    finishRun(tabId, run, 'stopped', 'Stopped. What’s filled in stays: carry on yourself.');
    return { stopped: true };
  },
  'jtf:undo': async (msg) => {
    const tabId = await tabIdOf(msg);
    if (tabId == null) return { error: CANT_RUN };
    // A check or Apply for me still going would put back what this takes back: it stops first.
    const run = runs.get(tabId);
    if (run && run.state === 'running') {
      run.controller.abort();
      finishRun(tabId, run, 'stopped', 'Undone: stopped there.');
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
  'jtf:job-context': (msg) => jobContext(msg.tabId),
  'jtf:scrape': (msg) => scrapeInTab(msg.url),
  'jtf:attach': (msg) => attachLetter(msg.tabId, msg.letterId),
  'jtf:keep': keepEdits,
  'jtf:letter-pdf': letterPdf,
  'jtf:ai-status': (msg) => {
    const run = aiRuns.get(msg.tabId);
    return { run: run ? runView(run) : null };
  },
  'jtf:ai-answer': (msg) => answerPage(msg.tabId, { toast: !!msg.toast }),
  'jtf:ai-stop': (msg) => {
    const run = aiRuns.get(msg.tabId);
    if (run && run.status === 'running') run.controller.abort();
    return { stopped: !!run };
  },
  'jtf:quick-start': (msg) => quickStart(msg.tabId),
  'jtf:quick-fill': (msg) => quickFill(msg.tabId, msg.letterId, msg),
  'jtf:quick-release': (msg) => quickRelease(msg.tabId, msg.message ? String(msg.message) : ''),
  'jtf:toast': async (msg) => (
    await showToast(msg.tabId, String(msg.message || ''), { duration: 10000 }),
    { ok: true }
  ),
  'jtf:watch-check': () => checkWatchlist(),
  // The tracker page: a look at the inbox, and its changes to the log (see editApplications).
  'jtf:tracker-check': () => checkApplications(),
  'jtf:tracker-edit': (msg) => editApplications(msg),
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
]);
const isExtensionPage = (sender) => !!sender.url && sender.url.startsWith(api.runtime.getURL(''));
const isContentScript = (sender) => !!sender.tab && !isExtensionPage(sender);

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const type = msg && (msg.type || (msg.action && ACTION_TYPES[msg.action]));
  const handler = type && HANDLERS[type];
  if (!handler || sender.id !== api.runtime.id) return false;
  const allowed = CONTENT_ONLY.has(type) ? isContentScript(sender) : isExtensionPage(sender);
  if (!allowed) return false;
  Promise.resolve()
    .then(() => handler(msg, sender))
    .then(sendResponse, async (err) => sendResponse({ error: await explainError(err, msg.tabId) }));
  return true;
});

/* --------------------------------------------------- shortcuts and menus */

api.commands.onCommand.addListener(async (command) => {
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
  await passwords.update((data) => {
    const existing = passwords.findCredential(data, host);
    if (existing && existing.host === host) {
      existing.previousPassword = existing.password;
      existing.password = password;
      existing.updatedAt = Date.now();
    } else {
      data.credentials.push(newCredential(host, profile.contact.email || '', password));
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
}

api.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'jtf-backup') await writeBackup();
  else if (alarm.name === 'jtf-watch' && (await store.getWatchlist()).length) await checkWatchlist();
  else if (alarm.name === 'jtf-track' && (await store.getSettings()).trackApplications)
    await checkApplications().catch(() => {});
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
  if (details.reason === 'install') {
    await lookForPreviousBackup().catch((err) => console.warn('JobToFill: could not look for a backup:', err));
    api.runtime.openOptionsPage();
  }
});

api.runtime.onStartup.addListener(async () => {
  await store.clearQuickApply().catch(() => {}); // a quick apply result only lasts until the browser closes
  await createMenus();
  await ensureAlarm();
});

// For debugging from the background console, and for the end-to-end tests.
globalThis.JTFBackground = {
  fillTab,
  answerWithAi,
  answerPage,
  jobFor,
  quickStart,
  quickFill,
  quickRelease,
  autopilot,
  runStatus,
  checkAndFix,
  runs,
  callFrames,
  ensureInjected,
  handleMenuClick,
  secretsFor,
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
  handlers: HANDLERS,
};
