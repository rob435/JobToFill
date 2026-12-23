/*
 * JobToFill — profile, settings, document and history storage (storage.local).
 *
 * Layout:
 *   profiles      { [id]: profile }
 *   profileOrder  [id, ...]
 *   settings      see DEFAULT_SETTINGS
 *   doc:<id>:<which>  { name, type, size, dataUrl, updatedAt }   (resume / coverLetter / transcript files)
 *   history       the application log, newest first: [{ id, date (first filled), updatedAt, url, host, title, filled,
 *                 profile, company, role, location, jobUrl, ats, jobId, and what the tracker read of it (tracker.js):
 *                 events, manual, stage, reached, stageAt, notes, old, kept, pressed, and, with a copy of what it sent (record:<id>),
 *                 copy: { answers (how many), at, letterId, sentAt } }]
 *   past          what stays of the applications the log let go by itself, newest first (housekeeping.js tombstone): enough
 *                 to know the job by if it is opened again; in a backup with the log
 *   record:<id>   a copy of what an application sent, by its id in the log (lib/record.js); written only while
 *                 settings.keepSent is true, in a backup with the log
 *   (session) copy:<id>  the same, in memory only, until the person has said whether copies are kept (lib/record.js)
 *   shortlist:<id> saved public job listings per profile, kept locally outside the application log and backups, each
 *                 with what the person put on it: { savedAt, star, note }, when it was first seen closed (closedAt) and
 *                 when its own board said so (goneAt)
 *   tidy          housekeeping (tidyUp): { since (what was there before starts its clocks then), ranAt, asked (when
 *                 Applications first asked which from before `since` were sent), answered, hinted (the popup said so) }
 *   tracker       the application tracker's own state: { checkedAt (mail read up to), seen: [message id], unsorted:
 *                 [{ messageId, at, from, subject, quote, kind, detail, apps: [id], why }], lastRun }; never in a backup
 *   passwords     saved logins, your default password and payment cards, plain JSON (passwords.js); in backups
 *   vault         the encrypted vault of older versions, until it is moved into passwords or discarded (passwords.js)
 *   backupInfo    { at, path, error, paused, previous, dismissed }  the automatic backup file (background.js)
 *   kit:<id>      cover letter material per profile: { notes, samples: [{ id, name, text }], contact, closing,
 *                 spelling, paper, voice: { tone, focus, sample, avoid }, cv: { updatedAt, text } (resume file),
 *                 cvTex (the user's CV as LaTeX, as pasted) and cvMaster (cvtex.parse() of it: the model tailoring edits) }
 *   aiKeys        the AI providers' API keys ({ anthropic, openrouter, deepseek, custom }); in backups unless off
 *   letters       generated letters, newest first (see saveLetter), and oldLetters, those a full list pushed out
 *   answers       answers the AI wrote, per application, newest first (see saveAnswers), and oldAnswers, likewise
 *   (session) tabjob:<tabId>  the job found for the application open in a tab (see setTabJob)
 *   quickApply    what the last few Quick applies wrote (see getQuickResults), and quickStatus, each application tab's
 *                 progress (see getQuickStatuses). In storage.session where there is one (memory only), else storage.local; never in a backup.
 *   nylas         the Nylas connection for verification codes: { apiKey, region, grantId, email }; in backups
 *   finderKeys    the email finder's key for Discover ({ hunter }); in backups with the AI keys, unless that's off
 *                 with the AI keys
 *   watchlist     firms watched for new internships: [{ id, firm, boards, pages, emails, addedAt }] (Discover page)
 *   watch:<id>    what the last checks of a watched firm found: { seen: [key], fresh: [item], checkedAt, status,
 *                 roles, programmes } (written by the page and the background, so kept apart from the list)
 *   discoverCache what the Discover page fetched, kept so it isn't fetched again: { trackr (Trackr's company list),
 *                 listed (the names and domains on Simplify's lists, discoverSources.simplifyListings without its
 *                 roles), hn (this month's Hacker News "Who is
 *                 hiring" posts, discoverSources.hnHiring), careers: { [firmId]: { at, result } } (careers checks) and
 *                 contacts: { [firmId]: { at, result } } (discoverContacts.findContacts) and research: { [firmId]: { at, result } }
 *                 (discoverResearch.research and the address checks) and hooks: { [firmId]: { at, result } }
 *                 (discoverHooks.find: reasons to write) and typed: { [firmId]: { at, list: [{ address, name }] } } (addresses
 *                 the person typed in to write to) and queue: { items, at, cleared, declined, alerts, savedAt } (the review
 *                 queue: the firms an email is being prepared for, with the drafts, the ids of those cleared from it,
 *                 and the follow-ups skipped: { [firmId]: the sentAt of the email followed up }) }; never in a backup
 *   outreach      emails to firms, written on the Discover page: { [firmId]: { firm: { id, name, domain, site },
 *                 status: 'drafted'|'sent'|'replied'|'closed', to, subject, notes, contact: { name, title, email,
 *                 guessed }, way, at (first saved), sentAt, updatedAt, and for one sent from the review queue body
 *                 (the email as sent), reason (the label of the reason it opened with), sendAt (when a scheduled email
 *                 goes), followedUpAt } }; in backups
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  const DEFAULT_SETTINGS = {
    activeProfileId: null,
    overwrite: false,
    highlight: true,
    toast: true,
    comboboxes: true,
    // Acknowledgement and terms boxes ("I agree with the terms and conditions") are ticked; marketing never is.
    consents: true,
    // Settings saved before revision 2 had consents off by default: they are switched on once (see loadAll).
    revision: 2,
    autoBackup: true,
    passwordStrategy: 'generate',
    logApplications: true,
    // Keep a copy of what each application sent (lib/record.js): null until the person has been asked, then what they
    // said. Until then copies are in memory only.
    keepSent: null,
    // Applications filled and never sent are put with the old attempts after this many days (7, 14, 30; 0 never):
    // housekeeping.js applications().
    tidyAttempts: 14,
    // The application tracker reads employers' emails in the connected inbox (Nylas) to follow each application
    // (background.js runTracker). Off unless switched on.
    trackApplications: false,
    // models: the model chosen for each provider; fallback: use another provider you have a key for when
    // this one is out of credit or down; backupKeys: keep the API keys in the backup file; fast: Claude's fast mode,
    // on the models that have one (twice the price); moved: { [provider or 'discover']: { provider, from, to, gone } },
    // the models a new generation took the place of (moveModels), for Settings to say so. Settings saved without it
    // haven't been looked at yet. workspace: the ID of the one an Anthropic key for a whole organisation is used in.
    ai: {
      provider: 'anthropic',
      model: '',
      baseUrl: '',
      workspace: '',
      models: {},
      fallback: true,
      backupKeys: true,
      fast: false,
      moved: {},
    },
    searchHistory: false,
    // A job whose description can't be found, or says little about the work, is looked for on the web by the person's
    // AI model (its web search, at their cost) by itself; off, the letter studio offers it as a button.
    jobWebSearch: false,
    // Questions the rules leave empty are answered by the AI (when a key is set up) as part of each fill.
    aiAnswers: true,
    // Opt-in: let the AI answer unfamiliar questions on general forms and questionnaires (never checkouts, cards or
    // sign-ins).
    aiQuestionnaires: false,
    // …and, switched on, the open questions of any other form a fill meets ("What topics would you like covered?" on
    // a society's sign-up), not just a job application's (content/account.js questionnaire). Never a sign-in, sign-up or
    // checkout page's, nor a frame from another site.
    aiAnyForm: false,
    // Questions the AI never sees unless switched on here (Settings › Cover letters & AI, answers.withheld): eeo
    // (diversity and social-mobility monitoring), consent (declarations, typed signatures, AI-use disclosures; never
    // marketing opt-ins), legal (government officials, criminal and regulatory history, sanctions, vetting and checks),
    // health (adjustments, medical questions), identity (ID numbers and date of birth; never passwords or cards).
    aiSensitive: { eeo: false, consent: false, legal: false, health: false, identity: false },
    // Verification codes from email (Nylas): auto: watch pages for code boxes and fill them by themselves;
    // links: open the "verify your email" link when a page says one was sent.
    otp: { auto: true, links: true },
    // On a sign-in or sign-up page you fill: click its own "Sign in" / "Create account" (never an application's
    // submit), wait for you to solve any CAPTCHA, and carry on to the next page (background.js accountStep).
    accountFlow: true,
    // On a multi-step application: click the step's own "Next" once it is done, and fill the next one; never the
    // step that submits (background.js advanceStep). Off unless switched on.
    autoAdvance: false,
    // The settings page's "Get started" checklist was hidden by the person (it also goes once setup is done).
    setupDismissed: false,
    // The AI the Discover page uses: provider '' is the one under Settings › Cover letters & AI; effort 'quick' asks
    // for one round of ideas, 'thorough' for several angles and has pages read (discoverAiConfig).
    discoverAi: {
      provider: '',
      model: '',
      effort: 'quick',
      ask: 'internship',
      commonGround: false,
      theirMorning: true,
      keepReady: 0,
      hideWritten: true,
    },
  };

  // answerNotes: the candidate's own rules for answers ("I have never applied to any of these firms").
  const DEFAULT_KIT = {
    notes: '',
    samples: [],
    voice: { tone: '', focus: '', sample: '', avoid: '' },
    contact: '',
    closing: '',
    spelling: 'auto',
    paper: 'a4',
    cv: null,
    answerNotes: '',
    cvTex: '',
    cvMaster: null,
  };

  const DOC_TYPES = ['resume', 'coverLetter', 'transcript'];
  const HISTORY_LIMIT = 2000;
  const PAST_LIMIT = 1000; // what stays of the applications it let go
  const RECORD_LIMIT = 500;
  const TRACKER_SEEN_LIMIT = 5000;
  // Every fill reads the letters and the answers whole, so the lists stay short; what they push out goes on a shelf of
  // its own, shown in Settings, where it can be put back (housekeeping.js shelve).
  const LETTER_LIMIT = 25;
  const OLD_LETTER_LIMIT = 100;
  const OLD_ANSWERS_LIMIT = 300;
  const SHORTLIST_LIMIT = 1000;
  const WATCH_LIMIT = 200;
  const SEEN_LIMIT = 1000;
  const CAREERS_CACHE_LIMIT = 300;
  const OUTREACH_LIMIT = 2000;
  const OUTREACH_STATUSES = ['drafted', 'sent', 'replied', 'closed'];
  const local = () => JTF.api.storage.local;
  // Caches a page fetches again when asked, let go when the disk (or, without unlimitedStorage, the quota) is full.
  async function setOrMakeRoom(items) {
    try {
      await local().set(items);
    } catch (err) {
      const { jobsCache, discoverCache } = await local()
        .get(['jobsCache', 'discoverCache'])
        .catch(() => ({}));
      const lists = jobsCache && !('jobsCache' in items);
      const mine = !('discoverCache' in items) && JTF.housekeeping && JTF.housekeeping.rebuildable(discoverCache);
      if (!lists && !mine) throw err;
      if (lists) await local().remove('jobsCache');
      // Written over the whole one, never after removing it: its queue and typed addresses are the person's.
      if (mine) await local().set({ discoverCache: mine });
      await local().set(items);
    }
  }
  const area = () => ({
    get: (keys) => local().get(keys),
    set: setOrMakeRoom,
    remove: (keys) => local().remove(keys),
  });

  /** The name of everything stored, without reading what it holds where the browser can say. */
  const storedKeys = async () => (local().getKeys ? local().getKeys() : Object.keys(await local().get(null)));

  // The queue orders calls in this context. The Web Lock also covers the background and other
  // extension tabs, each of which has its own copy of this script and the same storage area.
  let queue = Promise.resolve();
  function exclusive(fn) {
    return (...args) => {
      const run = queue.then(() => {
        const locks = root.navigator?.locks;
        return locks?.request ? locks.request('jobtofill:storage', () => fn(...args)) : fn(...args);
      });
      queue = run.catch(() => {});
      return run;
    };
  }

  /**
   * The Discover page's AI choice over its defaults: { provider ('' = as Settings), model, effort, and the review
   * queue's ask ('internship' | 'call' | 'project'), commonGround (send the names of the person's university, school and
   * employers to the AI's web search; off unless switched on), theirMorning (a sent email arrives at 8:10 their
   * time when it's outside their working day; on), keepReady (how many emails Review keeps prepared ahead from the
   * last search: 0, off, by default; 5, 10 or 20) and hideWritten (firms already written to are left out of the
   * results; on) }.
   */
  function discoverAiSettings(settings) {
    const saved = (settings && settings.discoverAi) || {};
    return {
      provider: typeof saved.provider === 'string' ? saved.provider : '',
      model: typeof saved.model === 'string' ? saved.model : '',
      effort: saved.effort === 'thorough' ? 'thorough' : 'quick',
      ask: ['call', 'project'].includes(saved.ask) ? saved.ask : 'internship',
      commonGround: saved.commonGround === true,
      theirMorning: saved.theirMorning !== false,
      keepReady: [5, 10, 20].includes(saved.keepReady) ? saved.keepReady : 0,
      hideWritten: saved.hideWritten !== false,
    };
  }

  /** The kinds of question the AI may also answer: each of DEFAULT_SETTINGS.aiSensitive, true only when switched on. */
  function aiSensitiveSettings(settings) {
    const saved = (settings && settings.aiSensitive) || {};
    return Object.fromEntries(Object.keys(DEFAULT_SETTINGS.aiSensitive).map((k) => [k, saved[k] === true]));
  }

  /** Saved settings over the defaults, nested ones key by key (settings saved before a key existed get its default). */
  function withDefaults(saved) {
    const settings = Object.assign({}, DEFAULT_SETTINGS, saved || {});
    settings.aiQuestionnaires = settings.aiQuestionnaires === true;
    settings.aiAnyForm = settings.aiAnyForm === true;
    settings.aiSensitive = aiSensitiveSettings(settings);
    settings.discoverAi = discoverAiSettings(settings);
    return settings;
  }

  const record = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const profileKey = (id) => typeof id === 'string' && id.trim() && !id.includes(':') && !(id in Object.prototype);
  function orderedIds(profiles, order) {
    const ids = [...(Array.isArray(order) ? order : []), ...Object.keys(profiles)];
    return [...new Set(ids.filter((id) => profileKey(id) && Object.hasOwn(profiles, id) && record(profiles[id])))];
  }

  async function loadAll() {
    const data = await area().get(['profiles', 'profileOrder', 'settings', 'aiKeys', 'aiKey']);
    let profiles = record(data.profiles) ? data.profiles : {};
    let order = orderedIds(profiles, data.profileOrder);
    const settings = withDefaults(data.settings);
    let dirty = false;
    if (data.settings && !(data.settings.revision >= 2)) {
      settings.consents = true;
      settings.revision = 2;
      dirty = true;
    }
    if (moveModels(data.settings, settings, !!data.aiKey || Object.keys(data.aiKeys || {}).length > 0)) dirty = true;
    if (!order.length) {
      // Fixed id: several contexts (worker, popup, settings tab) may create the first profile at once.
      const p = JTF.fields.createProfile('My profile');
      p.id = 'default';
      profiles = { [p.id]: p };
      order = [p.id];
      dirty = true;
    }
    for (const id of order) profiles[id] = JTF.fields.upgradeProfile({ ...profiles[id], id });
    if (!order.includes(settings.activeProfileId)) {
      settings.activeProfileId = order[0];
      dirty = true;
    }
    if (dirty) await area().set({ profiles, profileOrder: order, settings });
    return { profiles, order, settings };
  }

  async function getActive() {
    const all = await loadAll();
    return { profile: all.profiles[all.settings.activeProfileId], settings: all.settings, all };
  }

  async function getSettings() {
    return (await loadAll()).settings;
  }

  const saveSettings = exclusive(async function saveSettings(patch) {
    const settings = await getSettings();
    const sensitive = settings.aiSensitive;
    Object.assign(settings, patch);
    if (patch && 'aiQuestionnaires' in patch) settings.aiQuestionnaires = patch.aiQuestionnaires === true;
    if (patch && 'aiAnyForm' in patch) settings.aiAnyForm = patch.aiAnyForm === true;
    // { aiSensitive: { legal: true } } switches that one on and leaves the others as they were.
    if (patch && patch.aiSensitive)
      settings.aiSensitive = aiSensitiveSettings({ aiSensitive: { ...sensitive, ...patch.aiSensitive } });
    await area().set({ settings });
    return settings;
  });

  async function putProfile(profile, merge) {
    const { profiles, order } = await loadAll();
    if (merge) {
      // A pending autosave is allowed to update an existing profile only. Rebase under the lock.
      if (!order.includes(profile.id)) return null;
      profile = merge(profiles[profile.id]);
    }
    profiles[profile.id] = profile;
    if (!order.includes(profile.id)) order.push(profile.id);
    await area().set({ profiles, profileOrder: order });
    return profile;
  }

  const saveProfile = exclusive(putProfile);

  const createProfile = exclusive(async function createProfile(name, copyFrom) {
    const p = copyFrom
      ? Object.assign(structuredClone(copyFrom), { id: JTF.util.uid(), name })
      : JTF.fields.createProfile(name);
    return putProfile(p);
  });

  const deleteProfile = exclusive(async function deleteProfile(id) {
    const { profiles, order, settings } = await loadAll();
    if (order.length <= 1) throw new Error('You need at least one profile.');
    delete profiles[id];
    const nextOrder = order.filter((x) => x !== id);
    if (settings.activeProfileId === id) settings.activeProfileId = nextOrder[0];
    await area().set({ profiles, profileOrder: nextOrder, settings });
    await area().remove([
      ...DOC_TYPES.map((w) => docKey(id, w)),
      kitKey(id),
      `shortlist:${id}`,
      `jobInterests:${id}`,
      `tonight:${id}`,
    ]);
  });

  async function setActive(id) {
    return saveSettings({ activeProfileId: id });
  }

  // Profile sections mergeLearned() may update; secrets (passwords, cards, bank details, tokens) are never written.
  const LEARNABLE_SCALARS = new Set(['skills', 'languages', 'summary', 'coverLetter', 'extraDetails']);
  const LEARNABLE_OBJECTS = new Set([
    'personal',
    'contact',
    'address',
    'billing',
    'links',
    'job',
    'eeo',
    'compliance',
    'availability',
  ]);
  const LEARNABLE_LISTS = new Set(['education', 'experience']);
  const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
  const SECRET_LEARNED =
    /\b(password|passcode|secret|cvc2?|cvv2?|card number|card pan|credit card|debit card|payment card|security code|iban|sort code|routing number|account number|bank account|api key|auth token|access token|refresh token|otp|pin)\b/;
  const MATCH_MODES = ['smart', 'exact', 'regex'];

  /** Is `path` a safe profile path mergeLearned() may write to (never prototype keys or sensitive secrets)? */
  function safeLearnedPath(path, profile) {
    if (typeof path !== 'string') return '';
    const trimmed = path.trim();
    if (!trimmed) return '';
    const parts = trimmed.split('.');
    if (parts.some((k) => !/^[a-zA-Z0-9_-]+$/.test(k) || UNSAFE_KEYS.has(k))) return '';
    if (SECRET_LEARNED.test(JTF.util.normalize(parts.join(' ')))) return '';
    const root = parts[0];
    if (LEARNABLE_SCALARS.has(root)) return parts.length === 1 ? trimmed : '';
    if (LEARNABLE_OBJECTS.has(root)) return parts.length === 2 ? trimmed : '';
    if (LEARNABLE_LISTS.has(root)) {
      if (parts.length !== 3 || !/^\d+$/.test(parts[1])) return '';
      const list = profile[root];
      return Array.isArray(list) && Number(parts[1]) < list.length ? trimmed : '';
    }
    return '';
  }

  /** Deduplication key for saved custom answers: normalised question + scope + host. */
  function customAnswerKey(entry) {
    const scope = entry && entry.scope === 'host' ? 'host' : 'any';
    const host =
      scope === 'host'
        ? String((entry && entry.host) || '')
            .trim()
            .toLowerCase()
        : '';
    return `${JTF.util.normalize((entry && entry.question) || '')}#${scope}#${host}`;
  }

  /**
   * Apply confirmed learned edits (`profilePatches` as { path: value } or [{ path, value }], and `customAnswers`) to
   * one profile in an exclusive read-modify-write. Ignores empty/invalid/secret paths and deduplicates custom answers
   * by normalised question + scope + host.
   */
  const mergeLearned = exclusive(async function mergeLearned(profileId, learned) {
    const { profiles, order, settings } = await loadAll();
    const id = profileId || settings.activeProfileId;
    const profile = profiles[id];
    if (!profile) throw new Error('Profile not found.');
    const { profilePatches, customAnswers } = learned || {};
    const patchEntries = Array.isArray(profilePatches)
      ? profilePatches.map((p) => (p && typeof p === 'object' ? [p.path, p.value] : ['', undefined]))
      : profilePatches && typeof profilePatches === 'object'
        ? Object.entries(profilePatches)
        : [];
    for (const [rawPath, rawValue] of patchEntries) {
      const path = safeLearnedPath(rawPath, profile);
      if (!path) continue;
      if (typeof rawValue === 'boolean') JTF.util.setPath(profile, path, rawValue);
      else if (typeof rawValue === 'number' && Number.isFinite(rawValue))
        JTF.util.setPath(profile, path, String(rawValue));
      else if (typeof rawValue === 'string' && rawValue.trim()) JTF.util.setPath(profile, path, rawValue.trim());
    }
    if (Array.isArray(customAnswers) && customAnswers.length) {
      const list = Array.isArray(profile.customAnswers) ? profile.customAnswers : (profile.customAnswers = []);
      const now = new Date().toISOString();
      for (const item of customAnswers) {
        if (!item || typeof item !== 'object') continue;
        const question = String(item.question || '').trim();
        const rawAnswer = item.answer != null ? item.answer : item.value;
        const answer =
          typeof rawAnswer === 'string' ? rawAnswer.trim() : rawAnswer == null ? '' : String(rawAnswer).trim();
        if (!question || !answer) continue;
        if (SECRET_LEARNED.test(JTF.util.normalize(question))) continue;
        const rawHost = String(item.host || '')
          .trim()
          .toLowerCase();
        const scope = item.scope === 'host' && rawHost ? 'host' : 'any';
        const host = scope === 'host' ? rawHost : '';
        const matchMode = MATCH_MODES.includes(item.matchMode) ? item.matchMode : 'smart';
        const key = customAnswerKey({ question, scope, host });
        const existing = list.find((x) => customAnswerKey(x) === key);
        const record = {
          id: (existing && existing.id) || item.id || JTF.util.uid(),
          question,
          answer,
          scope,
          host,
          matchMode,
          source: 'learned',
          updatedAt: now,
        };
        if (existing) Object.assign(existing, record);
        else list.push(record);
      }
    }
    profiles[id] = profile;
    if (!order.includes(id)) order.push(id);
    await area().set({ profiles, profileOrder: order });
    return profile;
  });

  /* -------------------------------------------------------------- documents */

  const docKey = (profileId, which) => `doc:${profileId}:${which}`;

  async function getDoc(profileId, which) {
    const key = docKey(profileId, which);
    return (await area().get(key))[key] || null;
  }

  async function setDoc(profileId, which, doc) {
    if (!DOC_TYPES.includes(which)) throw new Error('Unknown document type');
    await area().set({ [docKey(profileId, which)]: Object.assign({ updatedAt: Date.now() }, doc) });
  }

  async function removeDoc(profileId, which) {
    await area().remove(docKey(profileId, which));
  }

  /** { resume: {name, size, type} | null, coverLetter: … } without the file bytes. */
  async function docInfo(profileId) {
    const keys = DOC_TYPES.map((w) => docKey(profileId, w));
    const got = await area().get(keys);
    const out = {};
    DOC_TYPES.forEach((w, i) => {
      const d = got[keys[i]];
      out[w] = d ? { name: d.name, size: d.size, type: d.type, updatedAt: d.updatedAt } : null;
    });
    return out;
  }

  /* ---------------------------------------------------------- cover letters */

  const kitKey = (profileId) => `kit:${profileId}`;

  async function getKit(profileId) {
    const key = kitKey(profileId);
    return Object.assign(structuredClone(DEFAULT_KIT), (await area().get(key))[key] || {});
  }

  const saveKit = exclusive(async function saveKit(profileId, patch) {
    const kit = await getKit(profileId);
    if (patch.voice) patch = { ...patch, voice: { ...kit.voice, ...patch.voice } };
    Object.assign(kit, patch);
    await area().set({ [kitKey(profileId)]: kit });
    return kit;
  });

  const PROVIDER_IDS = ['anthropic', 'openrouter', 'deepseek', 'custom'];
  // Who stands in when the chosen provider is out of credit or down: the first other one with a key.
  const FALLBACK_ORDER = ['anthropic', 'openrouter', 'deepseek'];
  const aiSettings = (settings) => Object.assign({}, DEFAULT_SETTINGS.ai, (settings && settings.ai) || {});

  // The Claude models a newer one of the same kind took the place of, none of them cheaper than what replaced it.
  const CLAUDE_NEXT = {
    'sonnet-5.6': ['sonnet-5.5', 'sonnet-5', 'sonnet-4.6', 'sonnet-4.5'],
    'opus-5.6': ['opus-5.5', 'opus-5', 'opus-4.8', 'opus-4.7', 'opus-4.6', 'opus-4.5'],
    'haiku-5.5': ['haiku-4.5'],
    'fable-5.2': ['fable-5.1', 'fable-5'],
  };
  /** CLAUDE_NEXT with the ids as one provider writes them: { 'claude-sonnet-5-5': { to: 'claude-sonnet-5-6' }, … }. */
  const claudeNext = (id) =>
    Object.fromEntries(
      Object.entries(CLAUDE_NEXT).flatMap(([to, olds]) => olds.map((old) => [id(old), { to: id(to) }])),
    );
  // Every replaced model and what it is now (`gone`: its provider switched it off, so there is no going back). And each
  // provider's default before, which a choice left alone meant.
  const NEXT_MODELS = {
    anthropic: claudeNext((m) => `claude-${m.replace('.', '-')}`),
    openrouter: claudeNext((m) => `anthropic/claude-${m}`),
    deepseek: {
      'deepseek-chat': { to: 'deepseek-flash', gone: true },
      'deepseek-reasoner': { to: 'deepseek-flash', gone: true },
    },
  };
  const LAST_DEFAULTS = { anthropic: 'claude-sonnet-5-5', deepseek: 'deepseek-chat' };

  /**
   * Moves each saved model that a newer one took the place of to that one, once: `saved`, the settings as stored,
   * changed in `settings`; true when it did anything. Every older Claude goes to the current one of its kind, however it
   * was chosen; a dated id ("claude-sonnet-5-5-20260901") was typed to stay put. What moved is noted in ai.moved, for the
   * way back. Somebody who never set the AI up (OpenRouter, the default before, with no model chosen and no key for
   * anything: `keyed`) starts on Claude, the default now.
   */
  function moveModels(saved, settings, keyed) {
    if (!saved || (saved.ai && saved.ai.moved)) return false;
    const ai = { ...aiSettings(settings), provider: (saved.ai && saved.ai.provider) || 'openrouter' };
    const models = Object.assign({}, ai.models);
    const untouched = ai.provider === 'openrouter' && !keyed && !ai.model && !Object.values(models).some(Boolean);
    if (untouched) ai.provider = DEFAULT_SETTINGS.ai.provider;
    else if (models[ai.provider] == null) models[ai.provider] = ai.model || '';
    const discover = settings.discoverAi;
    const moved = {};
    const next = (provider, model) => NEXT_MODELS[provider]?.[model];
    for (const [provider, model] of Object.entries(models)) {
      const from = model || LAST_DEFAULTS[provider];
      const to = next(provider, from);
      if (!to) continue;
      moved[provider] = { provider, from, ...to };
      // A choice left to the default follows the default.
      if (model) models[provider] = to.to;
    }
    const to = next(discover.provider, discover.model);
    if (to) {
      moved.discover = { provider: discover.provider, from: discover.model, ...to };
      settings.discoverAi = { ...discover, model: to.to };
    }
    settings.ai = { ...ai, models, model: models[ai.provider] || '', moved };
    return true;
  }

  /** Settles one of ai.moved: the model it was (moveModels' way back), or with `keep` the one it was moved to. */
  const settleMovedModel = exclusive(async function settleMovedModel(id, { keep = false } = {}) {
    const settings = await getSettings();
    const ai = aiSettings(settings);
    const { [id]: was, ...moved } = ai.moved;
    if (!was) return ai;
    settings.ai = { ...ai, moved };
    if (!keep && !was.gone && id === 'discover') {
      const d = settings.discoverAi;
      if (d.provider === was.provider && d.model === was.to) settings.discoverAi = { ...d, model: was.from };
    } else if (!keep && !was.gone && ['', was.to].includes(modelFor(ai, id))) {
      settings.ai.models = { ...ai.models, [id]: was.from };
      if (ai.provider === id) settings.ai.model = was.from;
    }
    await area().set({ settings });
    return settings.ai;
  });

  /** The API keys, one per provider: { openrouter: 'sk-or-…', deepseek: 'sk-…' }. (Older versions kept one.) */
  async function getAiKeys() {
    const got = await area().get(['aiKeys', 'aiKey']);
    const keys = {};
    for (const [id, key] of Object.entries(got.aiKeys || {}))
      if (PROVIDER_IDS.includes(id) && typeof key === 'string' && key.trim()) keys[id] = key.trim();
    // The single key of older versions belongs to the provider chosen then: move it over once.
    if (got.aiKey) {
      const id = aiSettings(await getSettings()).provider;
      if (!keys[id]) keys[id] = String(got.aiKey).trim();
      await area().set({ aiKeys: keys });
      await area().remove('aiKey');
    }
    return keys;
  }

  /** The key for `provider` (by default the chosen one). */
  async function getAiKey(provider) {
    const id = provider || aiSettings(await getSettings()).provider;
    return (await getAiKeys())[id] || '';
  }

  const setAiKey = exclusive(async function setAiKey(key, provider) {
    const id = provider || aiSettings(await getSettings()).provider;
    const keys = await getAiKeys();
    const value = String(key || '').trim();
    if (value) keys[id] = value;
    else delete keys[id];
    await area().set({ aiKeys: keys });
    await area().remove('aiKey');
  });

  /**
   * Change the AI settings: { provider, model, baseUrl, workspace, fallback, backupKeys, fast }; models are kept per
   * provider.
   */
  const saveAiSettings = exclusive(async function saveAiSettings(patch) {
    const settings = await getSettings();
    const prev = aiSettings(settings);
    const ai = Object.assign({}, prev, patch);
    ai.models = Object.assign({}, prev.models);
    // Older versions kept one model: it belongs to the provider it was chosen for.
    if (ai.models[prev.provider] == null && prev.model) ai.models[prev.provider] = prev.model;
    if ('model' in patch) ai.models[ai.provider] = String(patch.model || '').trim();
    else ai.model = ai.models[ai.provider] != null ? ai.models[ai.provider] : '';
    // A model of the person's own choosing since: nothing left to say about the one it was moved to.
    const was = ai.moved[ai.provider];
    if (was && ![was.to, ''].includes(ai.models[ai.provider] || ''))
      ai.moved = Object.fromEntries(Object.entries(ai.moved).filter(([id]) => id !== ai.provider));
    settings.ai = ai;
    await area().set({ settings });
    return ai;
  });

  /** The model saved for a provider (for the chosen one, also what older versions saved). */
  function modelFor(ai, provider) {
    if (ai.models && ai.models[provider] != null) return ai.models[provider];
    return provider === ai.provider ? ai.model || '' : '';
  }

  /** What goes with every request to a provider: Claude's fast mode (left out by ai.js for others) and workspace. */
  const withEach = (ai) => (provider) => ({
    ...(ai.fast === true ? { fast: true } : {}),
    ...(provider === 'anthropic' && ai.workspace ? { workspace: ai.workspace } : {}),
  });

  /**
   * The AI settings with the key, ready for JTF.ai. With fallback on, another provider you have a key for
   * comes along as `fallback`, for when the chosen one is out of credit, rate-limited or down.
   */
  async function aiConfig() {
    const [settings, keys] = await Promise.all([getSettings(), getAiKeys()]);
    const ai = aiSettings(settings);
    const also = withEach(ai);
    const config = {
      provider: ai.provider,
      model: modelFor(ai, ai.provider),
      // The address is only for "Other" providers; Claude, OpenRouter and DeepSeek have their own.
      baseUrl: ai.provider === 'custom' ? ai.baseUrl || '' : '',
      apiKey: keys[ai.provider] || '',
      ...also(ai.provider),
    };
    const other = ai.fallback !== false && FALLBACK_ORDER.find((id) => id !== ai.provider && keys[id]);
    if (other)
      config.fallback = {
        provider: other,
        model: modelFor(ai, other),
        baseUrl: '',
        apiKey: keys[other],
        ...also(other),
      };
    return config;
  }

  /**
   * Change the Discover page's AI: { provider ('' = as Settings), model, effort ('quick' | 'thorough') }. A new
   * provider without a model starts from the one saved for it under Settings.
   */
  const saveDiscoverAi = exclusive(async function saveDiscoverAi(patch) {
    const settings = await getSettings();
    const prev = discoverAiSettings(settings);
    const next = discoverAiSettings({ discoverAi: Object.assign({}, prev, patch) });
    if (!PROVIDER_IDS.includes(next.provider)) next.provider = '';
    if (next.provider !== prev.provider && !('model' in (patch || {}))) next.model = '';
    if (!next.provider) next.model = '';
    next.model = next.model.trim();
    settings.discoverAi = next;
    await area().set({ settings });
    return next;
  });

  /**
   * The AI the Discover page uses, ready for JTF.ai: the provider chosen there with its model (or the one saved for
   * it under Settings, or its default) when there is a key for it, else aiConfig()'s. `source` says which
   * ('discover' | 'settings'), `effort` how hard to look; fast mode and the stand-in follow the Settings.
   */
  async function discoverAiConfig() {
    const [settings, keys] = await Promise.all([getSettings(), getAiKeys()]);
    const d = discoverAiSettings(settings);
    if (!d.provider || !keys[d.provider]) return { ...(await aiConfig()), source: 'settings', effort: d.effort };
    const ai = aiSettings(settings);
    const also = withEach(ai);
    const config = {
      provider: d.provider,
      model: d.model || modelFor(ai, d.provider),
      baseUrl: d.provider === 'custom' ? ai.baseUrl || '' : '',
      apiKey: keys[d.provider],
      ...also(d.provider),
    };
    const other = ai.fallback !== false && FALLBACK_ORDER.find((id) => id !== d.provider && keys[id]);
    if (other)
      config.fallback = {
        provider: other,
        model: modelFor(ai, other),
        baseUrl: '',
        apiKey: keys[other],
        ...also(other),
      };
    return { ...config, source: 'discover', effort: d.effort };
  }

  /* ---------------------------------------------------------- email finder */

  const FINDERS = ['hunter'];

  /** The email finder keys Discover uses: { hunter: '…' } (only those set). */
  async function getFinderKeys() {
    const got = (await area().get('finderKeys')).finderKeys || {};
    const keys = {};
    for (const id of FINDERS) if (typeof got[id] === 'string' && got[id].trim()) keys[id] = got[id].trim();
    return keys;
  }

  const setFinderKey = exclusive(async function setFinderKey(id, key) {
    if (!FINDERS.includes(id)) throw new Error(`Unknown email finder: ${id}`);
    const keys = await getFinderKeys();
    const value = String(key || '').trim();
    if (value) keys[id] = value;
    else delete keys[id];
    if (Object.keys(keys).length) await area().set({ finderKeys: keys });
    else await area().remove('finderKeys');
    return keys;
  });

  /* ------------------------------------------------------ verification codes */

  /** The Nylas connection: { apiKey, region, grantId, email }, or null when not set up. */
  async function getNylas() {
    const n = (await area().get('nylas')).nylas;
    return n && n.apiKey ? n : null;
  }

  const setNylas = exclusive(async function setNylas(patch) {
    const next = patch ? Object.assign({ region: 'us' }, (await area().get('nylas')).nylas || {}, patch) : null;
    if (!next || !String(next.apiKey || '').trim()) await area().remove('nylas');
    else await area().set({ nylas: { ...next, apiKey: String(next.apiKey).trim() } });
    return next;
  });

  const otpSettings = (settings) => Object.assign({}, DEFAULT_SETTINGS.otp, (settings && settings.otp) || {});

  // Chromium can drop a closing tab's runtime message. Its session storage still accepts
  // a write. Firefox reliably delivers the message and may drop the write instead.
  const EDIT_PREFIX = 'pending-edit:';
  function keepOnClose(change) {
    const send = () => JTF.api.runtime.sendMessage({ type: 'jtf:keep', ...change }).catch(() => {});
    if (!JTF.util.isFirefox() && JTF.api.storage.session)
      JTF.api.storage.session.set({ [EDIT_PREFIX + JTF.util.uid()]: change }).catch(send);
    else send();
  }

  async function getLetters() {
    return (await area().get('letters')).letters || [];
  }

  /**
   * Save (or update, by id) a generated letter: { id, profileId, createdAt, url, host, tabId, jobIds, posting,
   * letter, header, text, pdf: { name, type, size, dataUrl }, cv, useCv, attachedAt }.
   */
  const saveLetter = exclusive(async function saveLetter(entry, { existingOnly = false, expectedText } = {}) {
    const letters = await getLetters();
    const i = letters.findIndex((l) => l.id === entry.id);
    // A late close or PDF render is an update only. Never revive a deleted draft or
    // mark a stale layout current after another tab has edited the letter.
    if ((existingOnly && i < 0) || (expectedText !== undefined && letters[i]?.text !== expectedText)) return null;
    if (i >= 0) letters[i] = Object.assign(letters[i], entry);
    else letters.unshift(Object.assign({ id: JTF.util.uid(), createdAt: Date.now() }, entry));
    await area().set(await shelved('letters', letters));
    return i >= 0 ? letters[i] : letters[0];
  });

  // What each list's shelf is called, holds and keeps of an entry: a letter's PDF is laid out again from its text when
  // it is asked for (background.js freshLetterPdf), a tailored CV's can't be; Quick apply's own letters never go on it.
  const SHELVES = {
    letters: {
      shelf: 'oldLetters',
      limit: LETTER_LIMIT,
      keep: OLD_LETTER_LIMIT,
      fits: (l) => !l.quick,
      slim: (l) => (l.letter && l.header ? { ...l, pdf: null, pdfStale: true } : l),
    },
    answers: { shelf: 'oldAnswers', limit: 80, keep: OLD_ANSWERS_LIMIT, fits: () => true, slim: (e) => e },
  };

  /** A list within its limit, and its shelf with what that pushed out on top: { [key]: list, [shelf]: … } to store. */
  async function shelved(key, list, shelf) {
    const s = SHELVES[key];
    const same = shelf ? { [s.shelf]: shelf } : {};
    if (list.length <= s.limit || !JTF.housekeeping) return { [key]: list.slice(0, s.limit), ...same };
    const { list: kept, over } = JTF.housekeeping.shelve(list, s.limit, Date.now());
    const put = over.filter(s.fits).map(s.slim);
    if (!put.length) return { [key]: kept, ...same };
    const before = shelf || (await getShelf(s.shelf));
    const ids = new Set(put.map((x) => x.id));
    return { [key]: kept, [s.shelf]: [...put, ...before.filter((x) => !ids.has(x.id))].slice(0, s.keep) };
  }

  async function getShelf(shelf) {
    const list = (await area().get(shelf))[shelf];
    return Array.isArray(list) ? list.filter(record) : [];
  }
  const getOldLetters = () => getShelf('oldLetters');
  const getOldAnswers = () => getShelf('oldAnswers');

  /** Put an older letter or an application's older answers back at the top of its list (key: 'letters' | 'answers'). */
  const unshelve = exclusive(async function unshelve(key, id) {
    const { shelf } = SHELVES[key];
    const old = await getShelf(shelf);
    const found = old.find((x) => x.id === id);
    if (!found) return null;
    const back = { ...found };
    delete back.old;
    const list = [back, ...((await area().get(key))[key] || [])];
    // One write: off the shelf and on the list, and what the list now pushes out in its turn on the shelf.
    await area().set(
      await shelved(
        key,
        list,
        old.filter((x) => x.id !== id),
      ),
    );
    return back;
  });

  const dropShelved = exclusive(async function dropShelved(key, id) {
    const { shelf } = SHELVES[key];
    await area().set({ [shelf]: id == null ? [] : (await getShelf(shelf)).filter((x) => x.id !== id) });
  });

  // Re-read both the stored draft and its destination inside the write lock. Updating a
  // missing letter by saveLetter(id) would silently create a new, empty draft.
  const attachLetter = exclusive(async function attachLetter(id, tabId, destination, confirmedUrl) {
    const [letters, settings] = await Promise.all([getLetters(), getSettings()]);
    const letter = letters.find((entry) => entry.id === id);
    if (!letter) return { error: 'That letter no longer exists.' };
    if (letter.profileId !== settings.activeProfileId)
      return { error: 'The active profile changed while the letter was being written. No document was attached.' };
    // `same`: the caller has made sure the page is this letter's application, where its address alone can't say.
    const { url, trail, same } = await destination(letter);
    if (!url) return { error: 'The application tab was closed.' };
    if (url !== confirmedUrl && !same && !JTF.application.canAttach(letter, url, trail))
      return { error: 'The tab moved to a different job. No document was attached.' };
    const also = same && JTF.application.carriedOn(letter, url);
    const anchor = also ? letter.url : url === confirmedUrl ? url : JTF.application.anchor(letter.url, url);
    Object.assign(letter, { tabId, attachedAt: Date.now(), url: anchor, ...(also ? { also } : {}) });
    await area().set({ letters });
    return { letter };
  });

  const removeLetter = exclusive(async function removeLetter(id) {
    await area().set({ letters: (await getLetters()).filter((l) => l.id !== id) });
  });

  /* ------------------------------------------------------------ quick apply */

  const QUICK_KEYS = ['quickApply', 'quickStatus'];
  // The letters and CVs kept for “Last quick apply”: a few, as people apply in several tabs at once.
  const QUICK_RESULTS = 5;
  const quickAreas = () => {
    const s = JTF.api.storage;
    return s.session ? [s.session, s.local] : [s.local];
  };

  /**
   * What Quick apply wrote, newest first: [{ id, createdAt, tabId, letterId, tabUrl, company, role, letter: { text, pdf,
   * name } | null, cv: { pdf, name, tex, changes } | null, note }] (pdf: data URL), one per application. They live in
   * memory-only session storage where the browser has it, so they are gone when the browser closes.
   */
  async function getQuickResults() {
    for (const a of quickAreas()) {
      const got = (await a.get('quickApply').catch(() => ({}))).quickApply;
      if (Array.isArray(got) && got.length) return got;
    }
    return [];
  }

  const getQuickApply = async () => (await getQuickResults())[0] || null;

  async function setQuickResults(list) {
    const [first, ...rest] = quickAreas();
    for (const a of rest) await a.remove('quickApply').catch(() => {});
    if (!list.length) return first.remove('quickApply');
    try {
      await first.set({ quickApply: list });
    } catch (err) {
      // Session storage is small; local storage has room for the PDFs.
      await first.remove('quickApply').catch(() => {});
      for (const a of rest) await a.set({ quickApply: list });
      if (!rest.length) throw err;
    }
  }

  const saveQuickApply = exclusive(async function saveQuickApply(record) {
    const entry = Object.assign({ id: JTF.util.uid(), createdAt: Date.now() }, record);
    // One written again for the same application takes the place of the one before; another application's, asked for in
    // the same tab, stays.
    const { jobIdentity, otherJob } = JTF.application;
    const said = (r) => JTF.util.normalize(`${r.company || ''} | ${r.role || ''}`);
    const again = (r) => {
      if (entry.letterId && r.letterId === entry.letterId) return true;
      if (entry.tabId == null || r.tabId !== entry.tabId || otherJob(r.tabUrl, entry.tabUrl)) return false;
      const { id } = jobIdentity(entry.tabUrl);
      return (!!id && id === jobIdentity(r.tabUrl).id) || said(r) === said(entry);
    };
    await setQuickResults([entry, ...(await getQuickResults()).filter((r) => !again(r))].slice(0, QUICK_RESULTS));
    return entry;
  });

  /**
   * Quick apply's progress, one record per application tab: { id, tabId, studioTabId, url, state: 'wanted' | 'queued' |
   * 'running' | 'done' | 'error', message, at, … } (see lib/desk.js for the rest). Without a tab, the latest of any.
   */
  async function getQuickStatuses() {
    const got = (
      await quickAreas()[0]
        .get('quickStatus')
        .catch(() => ({}))
    ).quickStatus;
    return Object.values(got || {}).filter((s) => s && typeof s === 'object');
  }

  async function getQuickStatus(tabId) {
    const all = await getQuickStatuses();
    if (tabId !== undefined) return all.find((s) => s.tabId === tabId) || null;
    return all.sort((a, b) => b.at - a.at)[0] || null;
  }

  /** Change the records under the write lock: `change({ [tabId]: status })` edits them in place and returns the answer. */
  const editQuickStatus = exclusive(async function editQuickStatus(change) {
    const all =
      (
        await quickAreas()[0]
          .get('quickStatus')
          .catch(() => ({}))
      ).quickStatus || {};
    const out = change(all);
    await quickAreas()[0].set({ quickStatus: all });
    return out;
  });

  /** A tab's record, in place of the one it had. */
  const setQuickStatus = (status) =>
    editQuickStatus((all) => (all[status.tabId] = Object.assign({}, status, { at: Date.now() })));

  // A run's record: the tab's own, or one that went on in another tab since (moveQuickStatus), as its studio knows it.
  const runOf = (all, tabId, id) =>
    all.find((s) => s.id === id && (s.tabId === tabId || (s.was || []).includes(tabId))) || null;

  /** The record of the run `id` asked for in a tab, wherever its application is now; null once it was replaced. */
  const getQuickRun = async (tabId, id) => runOf(await getQuickStatuses(), tabId, id);

  /** Add to a tab's record, when it is still the same run (`id`): a late word from one replaced since says nothing. */
  const patchQuickStatus = (tabId, id, patch) =>
    editQuickStatus((all) => {
      const old = runOf(Object.values(all), tabId, id);
      return old && Object.assign(old, patch, { at: Date.now() });
    });

  /** A record goes on as another tab's, which has none of its own: the first tab is for another application now. */
  const moveQuickStatus = (tabId, to) =>
    editQuickStatus((all) => {
      const old = all[tabId];
      if (!old || all[to]) return null;
      delete all[tabId];
      return (all[to] = { ...old, tabId: to, formTab: null, was: [...(old.was || []), tabId] });
    });

  const removeQuickStatus = (tabId) => editQuickStatus((all) => delete all[tabId]);

  /** What is on a profile's list for tonight (lib/night-run.js); without one, on everyone's. */
  async function getTonight(profileId) {
    const { profileOrder: ids } = await area().get('profileOrder');
    const mine = (ids || []).filter((id) => !profileId || id === profileId);
    const got = mine.length ? await area().get(mine.map((id) => `tonight:${id}`)) : {};
    return Object.values(got).flatMap((t) => (t && Array.isArray(t.items) ? t.items : []));
  }

  /**
   * Change a profile's list for tonight: `fn(items)` returns it as it should be, read fresh under the same lock as every
   * other write (a run ends while the page takes another item off). Null, or the same list, changes nothing.
   */
  const updateTonight = exclusive(async function updateTonight(profileId, fn) {
    const { profileOrder: ids } = await area().get('profileOrder');
    const before = await getTonight(profileId);
    const next = (ids || []).includes(profileId) ? await fn(before) : null;
    if (!next || next === before) return before;
    if (next.length) await area().set({ [`tonight:${profileId}`]: { items: next } });
    else await area().remove(`tonight:${profileId}`);
    return next;
  });

  /** Is an application of the log still to be sent, so that what was written for it is wanted yet? */
  const unsent = (app) =>
    !app.old && (JTF.tracker ? /^(filled|pressed)$/.test(JTF.tracker.standing(app)) : !sentOf(app));

  /**
   * Quick apply's letters (flagged `quick`) that no result, no application still at work and none waiting to be sent
   * needs. `dropped`: the ids of those the person deleted, gone whatever the log says.
   */
  const sweepQuickLetters = exclusive(async function sweepQuickLetters(dropped = []) {
    const letters = await getLetters();
    if (!letters.some((l) => l.quick)) return;
    const [results, statuses, history, tonight, { settings }] = await Promise.all([
      getQuickResults(),
      getQuickStatuses(),
      getHistory(),
      getTonight(),
      area().get('settings'), // (as stored: the Last quick apply page, whose Clear asks this, has no profile to read)
    ]);
    // Nor one that was sent (its application's copy names it), nor one written ahead for Tonight.
    const sent = history.map((a) => a.copy).filter((c) => c && c.sentAt);
    // A form left for the weekend still has its letter and CV on Monday, however many were written since.
    const waiting = settings && settings.logApplications === false ? [] : history.filter(unsent);
    const needed = new Set(
      [...results, ...statuses, ...sent, ...tonight, ...waiting].map((x) => x.letterId).filter(Boolean),
    );
    // (An entry from before the log named its letter, 1.2.0.43 and earlier: the one written for its job.)
    const unnamed = JTF.application ? waiting.filter((a) => !a.letterId) : [];
    for (const l of letters)
      if (l.quick && unnamed.some((a) => JTF.application.matches(l, { url: a.url }, Date.now(), true)))
        needed.add(l.id);
    for (const id of dropped) needed.delete(id);
    const keep = letters.filter((l) => !l.quick || needed.has(l.id));
    if (keep.length !== letters.length) await area().set({ letters: keep });
  });

  /**
   * Forget one of Quick apply's results (or, without an id, them all) and the letter kept for its form. An application
   * still being written for keeps its place: its uploads must go on waiting.
   */
  const forget = exclusive(async function forget(id) {
    const gone = (await getQuickResults()).filter((r) => !id || r.id === id);
    await setQuickResults(
      (await getQuickResults()).filter((r) => !gone.includes(r) && !gone.some((g) => g.id === r.id)),
    );
    const letters = new Set(gone.map((r) => r.letterId).filter(Boolean));
    const all =
      (
        await quickAreas()[0]
          .get('quickStatus')
          .catch(() => ({}))
      ).quickStatus || {};
    for (const [key, s] of Object.entries(all))
      if (/^(done|error)$/.test(s.state) && (!id || letters.has(s.letterId))) delete all[key];
    await quickAreas()[0].set({ quickStatus: all });
    return [...letters];
  });

  async function forgetQuickResults(id) {
    await sweepQuickLetters(await forget(id));
  }

  /**
   * Forget Quick apply altogether (the browser started afresh): its results, its progress, and its letters but those of
   * applications in the log not sent yet.
   */
  async function clearQuickApply() {
    for (const a of quickAreas()) await a.remove(QUICK_KEYS).catch(() => {});
    await sweepQuickLetters();
  }

  /** The letter of the application open in a tab: not one of an application sent from another go at the job. */
  async function letterFor(where) {
    const letter = JTF.application.chooseLetter(await getLetters(), where);
    return letter && !JTF.application.spent(letter, await getHistory()) ? letter : null;
  }

  /** The log names the letter an application was given (`letterId`), which keeps it until the application is sent. */
  const tieLetter = (appId, letterId) =>
    updateHistory((list) => {
      const app = JTF.tracker ? JTF.tracker.keeper(list, appId) : list.find((a) => a.id === appId);
      return app && app.letterId !== letterId ? list.map((a) => (a === app ? { ...a, letterId } : a)) : list;
    });

  /* ------------------------------------------------------------ AI answers */

  async function getAnswers() {
    return (await area().get('answers')).answers || [];
  }

  /** The answers the AI already wrote for the application open in a tab: [{ key, question, kind, value, … }]. */
  async function answersFor(where) {
    const now = Date.now();
    // The answer library is newest first. A backup may contain duplicates from before
    // two addresses were recognised as the same job. Keep the newest version of each answer.
    const items = new Map();
    for (const entry of await getAnswers()) {
      if (!JTF.application.matches(entry, where, now) || !Array.isArray(entry.items)) continue;
      for (const item of entry.items) if (item?.key && !items.has(item.key)) items.set(item.key, item);
    }
    return [...items.values()];
  }

  /**
   * Remember answers written for an application: { profileId, url, host, tabId, company, role, items: [{ key,
   * question, kind, value, basis, warnings }] }. A later save for the same application adds to it.
   */
  const saveAnswers = exclusive(async function saveAnswers(entry, trail = []) {
    const list = await getAnswers();
    const now = Date.now();
    const old = list.find((e) => JTF.application.matches(e, { ...entry, trail }, now));
    if (old) {
      const keys = new Set(entry.items.map((i) => i.key));
      // An anonymous review page must not erase the original posting ID.
      const url = JTF.application.anchor(old.url, entry.url);
      Object.assign(old, entry, {
        url,
        at: now,
        items: [...entry.items, ...(old.items || []).filter((i) => !keys.has(i.key))],
      });
      list.splice(list.indexOf(old), 1);
      list.unshift(old);
    } else list.unshift({ id: JTF.util.uid(), at: now, ...entry });
    await area().set(await shelved('answers', list));
    return old || list[0];
  });

  const removeAnswers = exclusive(async function removeAnswers(id) {
    await area().set({ answers: (await getAnswers()).filter((e) => e.id !== id) });
  });

  /**
   * A written answer the person changed in the form, remembered as they left it. It is their own word from then on:
   * `draft` keeps what the AI had written, and goes again when they put that back.
   */
  const editAnswer = exclusive(async function editAnswer(where, { key, value }) {
    const list = await getAnswers();
    const now = Date.now();
    const item = list
      .filter((e) => JTF.application.matches(e, where, now))
      .flatMap((e) => e.items || [])
      .find((i) => i.key === key && i.kind === 'essay');
    if (!item || item.value === value) return false;
    const draft = item.draft ?? item.value;
    const words = (t) => String(t).replace(/\s+/g, ' ').trim();
    item.value = value;
    if (words(value) === words(draft)) delete item.draft;
    else {
      item.draft = draft;
      // What the draft rested on, and what was said about it, no longer speak for these words.
      delete item.evidence;
      item.warnings = [];
    }
    await area().set({ answers: list });
    return true;
  });

  /**
   * A written answer as the person left it in the form, where editAnswer() couldn't tell (a rich text editor, a draft
   * that was in doubt and so never saved, one they wrote from nothing): their own word, `draft` what the AI had written,
   * or ''. `entry`: the application's saved answers by `id`, else whose they are (as saveAnswers takes them); `item`:
   * { key, question, value, draft }. With `value` null the draft they rewrote goes, and nothing is put in its place.
   */
  const reviseAnswer = exclusive(async function reviseAnswer(entry, { key, question, value, draft = '' }, trail = []) {
    const list = await getAnswers();
    const now = Date.now();
    const at = entry.id ? list.find((e) => e.id === entry.id) : null;
    const old = at || list.find((e) => JTF.application.matches(e, { ...entry, trail }, now));
    const rest = ((old && old.items) || []).filter((i) => i.key !== key);
    if (value == null) {
      if (!old || rest.length === old.items.length) return false;
      old.items = rest;
      await area().set({ answers: list.filter((e) => e !== old || rest.length) });
      return true;
    }
    const item = { key, question, kind: 'essay', value, basis: 'yours', warnings: [], draft };
    if (old) old.items = [item, ...rest];
    else list.unshift({ ...entry, id: JTF.util.uid(), at: now, items: [item] });
    await area().set(await shelved('answers', list));
    return true;
  });

  /**
   * Written answers from every application, for the model to reuse: [{ question, answer, company, at, own }]. `own`:
   * the person wrote or changed it; otherwise it is the AI's draft, never proof of what it says. Theirs come first.
   */
  async function answerBank(profileId) {
    const bank = (await getAnswers())
      .filter((e) => !profileId || e.profileId === profileId)
      .flatMap((e) =>
        (e.items || [])
          .filter(
            (i) =>
              i.kind === 'essay' &&
              typeof i.value === 'string' &&
              !(i.warnings || []).some((w) => /^check this is true/i.test(w)),
          )
          .map((i) => ({
            question: i.question,
            answer: i.value,
            company: e.company || '',
            at: e.at,
            own: i.draft != null,
          })),
      );
    return bank.sort((a, b) => Number(b.own) - Number(a.own));
  }

  /* ------------------------------------------------------------- tab jobs */

  // The job behind the application open in a tab (found by the letter studio or a fill), kept in session
  // storage (memory only) so the next step of the same application doesn't look it up again.
  const sessionArea = () => (JTF.api.storage && JTF.api.storage.session) || null;
  const tabJobKey = (tabId) => `tabjob:${tabId}`;
  const TAB_JOB_TTL = 6 * 3600000;
  // A job found without its description or summary (the job site didn't answer, the page didn't say) is looked up
  // again after a few minutes rather than for the rest of the application.
  const TAB_JOB_RETRY = 5 * 60000;

  async function getTabJob(tabId) {
    const s = sessionArea();
    if (!s || tabId == null) return null;
    const got = (await s.get(tabJobKey(tabId)).catch(() => ({})))[tabJobKey(tabId)];
    if (!got) return null;
    const found = !!got.job && !!(got.job.description || got.job.summary);
    return Date.now() - got.at < (found ? TAB_JOB_TTL : TAB_JOB_RETRY) ? got : null;
  }

  /** { url, job: { company, title, location, url, description, summary, companyNotes } } for a tab. */
  async function setTabJob(tabId, entry) {
    const s = sessionArea();
    if (!s || tabId == null) return;
    const profileId = entry.profileId || (await getSettings()).activeProfileId;
    await s.set({ [tabJobKey(tabId)]: { ...entry, profileId, at: Date.now() } }).catch(() => {});
  }

  /** The tab was closed: its job goes with it. */
  async function removeTabJob(tabId) {
    const s = sessionArea();
    if (s && tabId != null) await s.remove(tabJobKey(tabId)).catch(() => {});
  }

  /* ---------------------------------------------------------------- history */

  /** An id for an entry logged before entries had one: the same every time it is read. */
  function legacyId(h) {
    let n = 0;
    for (const ch of `${h.date}|${h.url}`) n = (n * 31 + ch.charCodeAt(0)) | 0;
    return `h${Number(h.date || 0).toString(36)}${(n >>> 0).toString(36)}`;
  }

  async function getHistory() {
    const list = (await area().get('history')).history || [];
    return list.filter((h) => h && typeof h === 'object').map((h) => (h.id ? h : { ...h, id: legacyId(h) }));
  }

  // Without the tracker's rules (a page that only reads the log): what the first step found of the job stays.
  const STICKY = ['company', 'role', 'location', 'jobUrl', 'ats', 'jobId', 'atsCompany', 'title'];
  const withinLimit = (list) =>
    JTF.housekeeping && JTF.tracker ? JTF.housekeeping.trim(list, HISTORY_LIMIT) : list.slice(0, HISTORY_LIMIT);

  /** What stays of the applications that were deleted by their age, or pushed out of a full log: newest first. */
  async function getPast() {
    const { past } = await area().get('past');
    return Array.isArray(past) ? past.filter(record) : [];
  }

  /**
   * The log as it is written, within its limit, and with it a line of each application that goes with this: those
   * housekeeping deletes (`gone`), and those the limit pushes out. → what to write.
   */
  async function logged(list, gone = []) {
    const history = withinLimit(list);
    const kept = new Set(history);
    const out = history.length < list.length ? list.filter((a) => !kept.has(a)) : [];
    const lines = JTF.housekeeping && JTF.tracker ? [...gone, ...out].map(JTF.housekeeping.tombstone) : [];
    if (!lines.some(Boolean)) return { history };
    const byId = new Map([...(await getPast()), ...lines.filter(Boolean)].map((a) => [a.id, a]));
    const at = (a) => a.updatedAt || a.date || 0;
    return { history, past: [...byId.values()].sort((x, y) => at(y) - at(x)).slice(0, PAST_LIMIT) };
  }

  /** Nothing stays of these applications, deleted by hand, nor of an earlier one for the same job; without `apps`, of any. */
  const forgetPast = exclusive(async function forgetPast(apps) {
    const past = await getPast();
    const jobs = (a) => (JTF.tracker ? JTF.tracker.jobKeys(a).own : []);
    const ids = new Set((apps || []).map((a) => a.id));
    const keys = new Set((apps || []).flatMap(jobs));
    const next = apps ? past.filter((a) => !ids.has(a.id) && !jobs(a).some((k) => keys.has(k))) : [];
    if (next.length < past.length) await area().set({ past: next });
    return past.length - next.length;
  });

  const SITTING = 3600e3;
  /**
   * Log an application. A fill of one already in the log (another step, a refill, the form opened again, the posting's
   * address and the form's: JTF.tracker.findApplication) updates its entry with the richest of both, keeping the date
   * it was first filled. One that was sent already is left as it is: another go at it is an entry of its own, which says
   * so (`again`: the first one's id), unless this fill `follows` it (an employer's questionnaire) or comes within the hour
   * (the pages after its last step). What the person said when asked (lib/before.js): `anew`, the id of the one they go
   * again at; `carry`, of the one they carry on with; `other`, of the one this is another role than.
   * `sameTab`: the id of the application the tab was already filling; `trail`: where the tab has been; `began`: when the
   * fill read the page. → the entry.
   */
  const addHistory = exclusive(async function addHistory(entry, opts = {}) {
    const { sameTab = '', trail = [], follows = false, anew = '', other = '', carry = '', began = Infinity } = opts;
    const history = await getHistory();
    const now = Date.now();
    const T = JTF.tracker;
    let i = T
      ? T.findApplication(history, entry, now, { sameTab, trail })
      : history.findIndex((h) => h.url === entry.url && now - (h.updatedAt || h.date) < 3600000);
    const was = T && i >= 0 ? history[i] : null;
    const last = was ? Math.max(was.updatedAt || was.date || 0, T.sentAt(was)) : 0;
    const over = was && was.id !== sameTab && !follows && T.sentAt(was) && now - last >= SITTING;
    // (The tab may have gone on to another job of the same site since: no second go at that one, nor more of it.)
    const kept = (id) => {
      const app = id && history.find((h) => h.id === id);
      const its = [{ ...app, profileId: entry.profileId }]; // (it may be another profile's of theirs)
      return !!app && !(T && T.earlier && T.roleKey(entry.role) && !T.earlier(its, entry, now));
    };
    // (“Carry on” with one put away since: its number is also that of the one sent before it.)
    const on = T && kept(carry) && !(was && was.id === sameTab) && T.keeper(history, carry);
    if (on && !T.sentAt(on)) i = history.indexOf(on);
    else if (was && was.id === other) {
      entry = { ...entry, unlike: [was.id] };
      i = -1;
    } else if (was && (over || was.id === anew)) {
      entry = { ...entry, again: was.id };
      i = -1;
    } else if (i < 0 && kept(anew)) entry = { ...entry, again: anew };
    else if (i < 0 && on) i = history.indexOf(on);
    // Its page may only say “My Information”: it is the first one's job, or that one gets its emails.
    const first = T && i < 0 && entry.again && history.find((h) => h.id === entry.again);
    for (const k of first ? ['company', 'role', 'location', 'jobUrl'] : [])
      if (!entry[k] || (k === 'role' && !T.roleKey(entry.role))) entry = { ...entry, [k]: first[k] || entry[k] || '' };
    if (i < 0) history.unshift({ id: JTF.util.uid(), date: now, updatedAt: now, stage: 'filled', ...entry });
    else if (T) {
      history[i] = T.mergeApps(history[i], { ...entry, date: now, updatedAt: now });
      // Filled again, so it is still to be sent: what was pressed before is no longer asked about, and what is pressed
      // from now on is (a site that never confirms, sent on the second day).
      // (Not what was pressed since this fill `began`: the log is written a moment after it.)
      if (!T.sentAt(history[i]) && !((history[i].pressed || {}).at > began)) {
        delete history[i].pressed;
        if (history[i].passed) history[i].passed = history[i].passed.filter((kind) => kind !== 'pressed');
      }
    } else {
      const filled = Math.max(history[i].filled || 0, entry.filled || 0);
      for (const [k, v] of Object.entries(entry)) if (!(STICKY.includes(k) && history[i][k])) history[i][k] = v;
      Object.assign(history[i], { updatedAt: now, filled });
    }
    const out = history[Math.max(i, 0)];
    await area().set(await logged(history));
    return out;
  });

  /** Change the log: `fn(history)` returns it as it should be (read fresh and written at once). */
  const updateHistory = exclusive(async function updateHistory(fn) {
    const next = (await fn(await getHistory())) || [];
    await area().set(await logged(next));
    return next;
  });

  const emptyHistory = exclusive(async function emptyHistory() {
    await dropRecords(await recordKeys());
    await forgetCopies();
    await area().set({ history: [], past: [] });
  });

  /**
   * The log emptied, and with it every copy of what its applications sent, what stayed of those deleted before, and the
   * letters it kept for the others.
   */
  async function clearHistory() {
    await emptyHistory();
    await sweepQuickLetters();
  }

  /* ----------------------------------------- what was sent (lib/record.js) */

  const recordKey = (id) => `record:${id}`;
  const recordKeys = async () => (await storedKeys()).filter((k) => k.startsWith('record:'));
  /** Which applications have a copy kept, one removed today among them (its copy goes with the daily tidy). */
  const recordIds = async () => (await recordKeys()).map((k) => k.slice('record:'.length));
  const dropRecords = async (keys) => keys.length && area().remove(keys);

  /** The copies in memory, from before the person said whether to keep any: { [application id]: … }. */
  async function getCopies() {
    const all = (await (sessionArea() ? sessionArea().get(null) : {})) || {};
    const mine = Object.entries(all).filter(([k]) => k.startsWith('copy:'));
    return Object.fromEntries(mine.map(([k, v]) => [k.slice('copy:'.length), v]));
  }

  async function forgetCopies(ids) {
    const keys = (ids || Object.keys(await getCopies())).map((id) => `copy:${id}`);
    if (sessionArea() && keys.length) await sessionArea().remove(keys);
  }

  /** The copies kept of these applications (without `ids`, of all): { [id]: copy }, without those that have none. */
  async function getRecords(ids) {
    const keys = ids ? ids.map(recordKey) : await recordKeys();
    if (!keys.length) return {};
    const got = Object.values(await area().get(keys)).filter(record);
    return Object.fromEntries(got.map((r) => [r.id, r]));
  }

  const getRecord = async (id) => (await getRecords([id]))[id] || null;

  /** What an entry of the log says of the copy kept with it, so that its row can say so without reading it. */
  const marked = (app, r) => ({
    ...app,
    copy: { answers: r.answers.length, at: r.at, letterId: (r.letter && r.letter.id) || '', sentAt: r.sentAt || 0 },
  });
  const sentOf = (app) => (JTF.tracker ? JTF.tracker.sentAt(app) : (app.copy && app.copy.sentAt) || 0);

  /**
   * Keep a copy of what an application sent, with its entry of the log. Not while the person hasn't said that copies are
   * kept, or has said they aren't, unless one is put `back` (Undo); nor for an application the log no longer has. →
   * the copy as kept, or null.
   */
  const saveRecord = exclusive(async function saveRecord(rec, { back = false } = {}) {
    const settings = await getSettings();
    if (!back && (settings.keepSent !== true || settings.logApplications === false)) return null;
    const history = await getHistory();
    const app = JTF.tracker ? JTF.tracker.keeper(history, rec.id) : history.find((a) => a.id === rec.id);
    if (!app) return null;
    const kept = { ...rec, id: app.id, sentAt: sentOf(app) };
    // One write: an entry never says it has a copy that isn't there.
    await area().set({
      [recordKey(app.id)]: kept,
      history: history.map((a) => (a === app ? marked(a, kept) : a)),
    });
    return kept;
  });

  /** Delete the copies of these applications, or 'all' of them; their entries in the log stay. → how many went. */
  const removeRecords = exclusive(async function removeRecords(ids) {
    const all = ids === 'all';
    const keys = (await recordIds()).filter((id) => all || ids.includes(id)).map(recordKey);
    const history = await getHistory();
    const has = (a) => a.copy && (all || ids.includes(a.id));
    if (history.some(has)) await area().set({ history: history.map((a) => (has(a) ? unmarked(a) : a)) });
    await dropRecords(keys);
    await forgetCopies(all ? undefined : ids);
    return keys.length;
  });

  const unmarked = (app) => {
    const a = { ...app };
    delete a.copy;
    return a;
  };

  /**
   * Say on each copy, and on its entry, when its application was sent as the log has it by now: its page said so while
   * the browser was closing, an email did, you did, or you took that back. → how many changed.
   */
  const stampRecords = exclusive(async function stampRecords() {
    const history = await getHistory();
    const off = history.filter((a) => a.copy && !(a.old && a.old.into) && (a.copy.sentAt || 0) !== sentOf(a));
    if (!off.length) return 0;
    const kept = await getRecords(off.map((a) => a.id));
    const set = {
      history: history.map((a) => (off.includes(a) ? { ...a, copy: { ...a.copy, sentAt: sentOf(a) } } : a)),
    };
    for (const a of off) if (kept[a.id]) set[recordKey(a.id)] = { ...kept[a.id], sentAt: sentOf(a) };
    await area().set(set);
    return off.length;
  });

  /**
   * Which of two copies of one application stands for it: the one that was sent before one that wasn't (the form opened
   * again later says nothing of what went), else the newer.
   */
  const better = (a, b) => (!a || (b && (!!b.sentAt - !!a.sentAt || b.at - a.at) > 0) ? b : a);
  /** …and where both were sent, the first of them, with what the other said otherwise (record.js together). */
  function joined(a, b) {
    if (!a || !a.sentAt || !b.sentAt || !JTF.record) return better(a, b);
    const [first, next] = a.sentAt <= b.sentAt ? [a, b] : [b, a];
    return JTF.record.together(first, next, next.sentAt);
  }

  /**
   * The copies as they should be now, for tidyUp(): each with the entry its own was joined to, none without an entry,
   * no more than RECORD_LIMIT (over it, the oldest of the applications that ended, then of the rest, lose the job's
   * description, then go); and every entry saying what it has. → { set, gone (keys), history }.
   */
  async function tidyRecords(keys, history, moved) {
    const T = JTF.tracker;
    const out = { set: {}, gone: [], history };
    if (!T || (!keys.length && !history.some((a) => a.copy))) return out;
    const kept = new Map();
    for (const key of keys) {
      const id = key.slice('record:'.length);
      const app = T.keeper(history, id) || T.keeper(history, moved[id]);
      if (!app || app.id !== id) out.gone.push(key);
      if (!app) continue;
      const r = (await area().get(key))[key];
      if (record(r) && Array.isArray(r.answers)) kept.set(app.id, joined(kept.get(app.id), r));
      else out.gone.push(key);
    }
    const byId = new Map(history.map((a) => [a.id, a]));
    const rank = (id) => (T.OUTCOMES.includes(T.settle({ ...byId.get(id) }).stage) ? 0 : 1);
    const over = [...kept.keys()]
      .map((id) => ({ id, rank: rank(id), at: T.lastNews(byId.get(id)) || 0 }))
      .sort((x, y) => x.rank - y.rank || x.at - y.at)
      .slice(0, Math.max(0, kept.size - RECORD_LIMIT));
    for (const { id } of over) {
      const r = kept.get(id);
      if (r.posting && r.posting.text) kept.set(id, { ...r, posting: { ...r.posting, text: '' }, shortened: true });
      else {
        kept.delete(id);
        out.gone.push(recordKey(id));
      }
    }
    const was = await getRecords([...kept.keys()]);
    for (const [id, r] of kept) {
      const next = { ...r, id, sentAt: sentOf(byId.get(id)) };
      kept.set(id, next);
      if (JSON.stringify(next) !== JSON.stringify(was[id])) out.set[recordKey(id)] = next;
    }
    out.history = history.map((a) => {
      const r = kept.get(a.id);
      if (!r) return a.copy ? unmarked(a) : a;
      const next = marked(a, r);
      return JSON.stringify(a.copy) === JSON.stringify(next.copy) ? a : next;
    });
    if (out.history.every((a, i) => a === history[i])) out.history = history;
    return out;
  }

  /** The application tracker's state (see the top of this file). */
  async function getTracker() {
    const t = (await area().get('tracker')).tracker || {};
    return { checkedAt: 0, seen: [], unsorted: [], lastRun: null, ...t };
  }

  /** Change the tracker's state: an object merged in, or `fn(state)` returning the new one. */
  const setTracker = exclusive(async function setTracker(patch) {
    const now = await getTracker();
    const next = typeof patch === 'function' ? await patch(now) : { ...now, ...patch };
    next.seen = (next.seen || []).slice(-TRACKER_SEEN_LIMIT);
    next.unsorted = (next.unsorted || []).slice(0, 200);
    await area().set({ tracker: next });
    return next;
  });

  /* -------------------------------------------------------------- shortlist */

  const shortlistKey = (profileId) => `shortlist:${profileId}`;

  async function getShortlist(profileId) {
    const key = shortlistKey(profileId);
    const list = (await area().get(key))[key];
    return Array.isArray(list) ? list : [];
  }

  /**
   * Change a profile's shortlist: `fn(list)` returns it as it should be, read fresh under the same lock as every other
   * write (two Find jobs tabs, housekeeping). Null from `fn`, or a list over SHORTLIST_LIMIT, changes nothing.
   */
  const updateShortlist = exclusive(async function updateShortlist(profileId, fn) {
    const before = await getShortlist(profileId);
    const next = await fn(before);
    if (!next) return before;
    if (next.length > SHORTLIST_LIMIT && next.length > before.length)
      throw new Error(`Your shortlist is full (${SHORTLIST_LIMIT.toLocaleString('en-GB')} roles): remove some first.`);
    await area().set({ [shortlistKey(profileId)]: next });
    return next;
  });

  /* ----------------------------------------------------------- housekeeping */

  async function getTidy() {
    const t = (await area().get('tidy')).tidy;
    return record(t) ? t : { since: 0, ranAt: 0 };
  }

  /** Note on it when the person was asked about the applications from before, and answered (housekeeping.js earlier). */
  const setTidy = exclusive(async function setTidy(patch) {
    const next = { ...(await getTidy()), ...patch };
    await area().set({ tidy: next });
    return next;
  });

  const TIDY_EVERY = 20 * 3600000;

  /**
   * Put away and remove what is due (the rules and their days: housekeeping.js): the log's duplicates and attempts
   * never sent, closed roles on the shortlists, older letters and answers, emails left to sort, stale caches, and what
   * a firm no longer watched left behind. Once a day whoever asks (`force` runs it now); only what changed is written.
   * → { old, removed, merged, roles } or null when it isn't time.
   */
  const tidyUp = exclusive(async function tidyUp({ now = Date.now(), force = false } = {}) {
    const H = JTF.housekeeping;
    const tidy = await getTidy();
    // (A clock put back must not stop it for good.)
    if (!force && tidy.ranAt && now >= tidy.ranAt && now - tidy.ranAt < TIDY_EVERY) return null;
    const since = tidy.since || now;
    const settings = await getSettings();
    const keys = await storedKeys();
    const set = {};
    const history = await getHistory();
    const apps = H.applications(history, { now, since, days: H.tidyDays(settings), asked: tidy.asked });
    // (With the log off, nothing more is written of what goes.)
    if (apps.list !== history)
      Object.assign(set, await logged(apps.list, settings.logApplications === false ? [] : apps.gone));
    if (keys.includes('tracker')) {
      const t = await getTracker();
      const unsorted = H.unsorted(t.unsorted, { now, moved: apps.moved });
      if (unsorted !== t.unsorted) set.tracker = { ...t, unsorted };
    }
    let roles = 0;
    const live = apps.list.filter((a) => !a.old);
    for (const key of JTF.jobs ? keys.filter((k) => k.startsWith('shortlist:')) : []) {
      const id = key.slice('shortlist:'.length);
      const list = JTF.jobs.restore((await area().get(key))[key]);
      const applied = JTF.jobs.applications(live, { id });
      const next = H.shortlist(list, { now, applied: (r) => (applied.get(r.key) || {}).sent });
      if (next === list) continue;
      roles += list.length - next.length;
      set[key] = next;
    }
    for (const { shelf, keep } of Object.values(SHELVES)) {
      if (!keys.includes(shelf)) continue;
      const list = await getShelf(shelf);
      const next = H.shelf(list, { now, since, limit: keep });
      if (next !== list) set[shelf] = next;
    }
    const cached = await area().get(['jobsCache', 'discoverCache']);
    const fresh = H.caches(cached, now);
    for (const k of ['jobsCache', 'discoverCache']) if (fresh[k] !== cached[k]) set[k] = fresh[k];
    const watched = new Set((await getWatchlist()).map((w) => `watch:${w.id}`));
    const orphans = keys.filter((k) => k.startsWith('watch:') && !watched.has(k));
    // Copies of what was sent go where their applications went: written there first, then taken from where they were.
    const sent = await tidyRecords(
      keys.filter((k) => k.startsWith('record:')),
      set.history || history,
      apps.moved,
    );
    if (sent.history !== (set.history || history)) set.history = sent.history;
    await area().set({ ...set, ...sent.set, tidy: { ...tidy, since, ranAt: now } });
    if (orphans.length || sent.gone.length) await area().remove([...orphans, ...sent.gone]);
    return { old: apps.old, removed: apps.removed, merged: Object.keys(apps.moved).length, roles };
  });

  /* ---------------------------------------------------------------- backups */

  /** Is any leaf of `value` filled in, compared with the blank template `def`? */
  function filledIn(value, def) {
    if (Array.isArray(value)) return value.some((v) => filledIn(v, Array.isArray(def) ? def[0] : undefined));
    if (value && typeof value === 'object')
      return Object.keys(value).some(
        (k) => k !== 'id' && filledIn(value[k], def && typeof def === 'object' ? def[k] : undefined),
      );
    if (typeof value === 'string') return value.trim() !== '' && value !== def;
    if (typeof value === 'boolean') return value && value !== def;
    return value != null && value !== def;
  }

  // What the backup file holds (see exportData): a change to any of these rewrites it. Generated letters,
  // the last Quick apply, the application log and caches are left out (the log rides along with the rest, as does
  // what is known of portal accounts).
  // "vault": the encrypted vault of older versions, until its passwords are moved over (passwords.js).
  const BACKED_UP =
    /^(profiles|profileOrder|settings|passwords|vault|aiKeys|finderKeys|nylas|answers|watchlist|outreach|doc:.+|kit:.+)$/;
  const backsUp = (key) => BACKED_UP.test(key);

  /**
   * Has anything been entered that is worth backing up? A fresh install has one blank profile,
   * and its backup must never replace a real one. Passwords, API keys and the Nylas connection count.
   */
  async function hasData() {
    const { profiles, order } = await loadAll();
    const template = JTF.fields.createProfile();
    if (order.length > 1) return true;
    if (order.some((id) => filledIn({ ...profiles[id], id: undefined, name: undefined }, template))) return true;
    const all = await area().get(null);
    if (Object.keys(all).some((k) => k.startsWith('doc:') || k.startsWith('kit:'))) return true;
    const saved = all.passwords || {};
    if (saved.defaultPassword || (saved.credentials || []).length || (saved.cards || []).length || all.vault)
      return true;
    if (all.nylas || Object.values(all.aiKeys || {}).some((k) => String(k || '').trim())) return true;
    if (Object.values(all.finderKeys || {}).some((k) => String(k || '').trim())) return true;
    return (
      (Array.isArray(all.answers) && all.answers.length > 0) ||
      (Array.isArray(all.watchlist) && all.watchlist.length > 0) ||
      Object.keys(outreachOf(all.outreach)).length > 0
    );
  }

  /**
   * Is this item from the browser's download list (which outlives the extension) a backup file?
   * Matched by name, or as JSON this extension saved itself in case the browser renamed it.
   */
  function isBackupDownload(item) {
    if (!item || item.state !== 'complete') return false;
    if (/jobtofill-backup[^/\\]*\.json$/.test(item.filename || '')) return true;
    return item.byExtensionId === JTF.api.runtime.id && item.mime === 'application/json';
  }

  async function getBackupInfo() {
    return (await area().get('backupInfo')).backupInfo || {};
  }

  /* ------------------------------------------------------------ watchlist */

  async function getWatchlist() {
    return (await area().get('watchlist')).watchlist || [];
  }

  /** Add or update (by id) a watched firm: { id, firm, boards, pages, emails }. */
  const saveWatch = exclusive(async function saveWatch(entry) {
    const list = await getWatchlist();
    const i = list.findIndex((w) => w.id === entry.id);
    if (i >= 0) list[i] = Object.assign(list[i], entry);
    else list.unshift(Object.assign({ addedAt: Date.now() }, entry));
    await area().set({ watchlist: list.slice(0, WATCH_LIMIT) });
    return i >= 0 ? list[i] : list[0];
  });

  const removeWatch = exclusive(async function removeWatch(id) {
    await area().set({ watchlist: (await getWatchlist()).filter((w) => w.id !== id) });
    await area().remove('watch:' + id);
  });

  async function getWatchState(id) {
    const key = 'watch:' + id;
    return (await area().get(key))[key] || null;
  }

  /** Every watched firm's state: { [id]: state }. */
  async function getWatchStates(ids) {
    const keys = ids.map((id) => 'watch:' + id);
    const data = keys.length ? await area().get(keys) : {};
    const out = {};
    for (const id of ids) out[id] = data['watch:' + id] || null;
    return out;
  }

  /**
   * Change what a watched firm's checks found. `patch` is the fields to change, or a function of what is stored now
   * that returns them: a check that took a minute merges with a "Mark as seen" pressed meanwhile instead of undoing it.
   * Nothing is written back for a firm no longer on the watchlist (removed during the check): returns null.
   */
  const setWatchState = exclusive(async function setWatchState(id, patch) {
    if (!(await getWatchlist()).some((w) => w.id === id)) return null;
    const current = Object.assign({ seen: null, fresh: [] }, await getWatchState(id));
    const state = Object.assign(current, typeof patch === 'function' ? patch(current) : patch);
    if (Array.isArray(state.seen)) state.seen = state.seen.slice(-SEEN_LIMIT);
    state.fresh = (state.fresh || []).slice(0, 30);
    await area().set({ ['watch:' + id]: state });
    return state;
  });

  /**
   * Simplify's lists as kept: only the names and domains are used (to leave those firms out), and its 3,000 roles
   * would be rewritten with the cache on every check. An older cache loses them on its next write.
   */
  function listedOf(listed) {
    if (!listed || typeof listed !== 'object') return null;
    const out = Object.assign({}, listed);
    delete out.roles;
    return out;
  }

  async function getDiscoverCache() {
    const cache = (await area().get('discoverCache')).discoverCache || {};
    return Object.assign({ trackr: null, hn: null }, cache, {
      listed: listedOf(cache.listed),
      careers: cache.careers || {},
      contacts: cache.contacts || {},
      research: cache.research || {},
      hooks: cache.hooks || {},
      typed: cache.typed || {},
      queue: cache.queue && Array.isArray(cache.queue.items) ? cache.queue : null,
    });
  }

  /**
   * Remember what Discover fetched: Trackr's list, Simplify's names and domains and the Hacker News posts whole, and
   * firms' careers and contact checks by firm id ({ [firmId]: { at, result } }, the newest few hundred of each).
   */
  const setDiscoverCache = exclusive(async function setDiscoverCache({
    trackr,
    hn,
    listed,
    careers,
    contacts,
    research,
    hooks,
    typed,
    queue,
  }) {
    const cache = await getDiscoverCache();
    if (trackr) cache.trackr = trackr;
    if (hn) cache.hn = hn;
    if (listed) cache.listed = listedOf(listed);
    if (queue)
      cache.queue = Array.isArray(queue.items)
        ? {
            items: queue.items,
            at: Number(queue.at) || 0,
            cleared: Array.isArray(queue.cleared) ? queue.cleared : [],
            declined: queue.declined && typeof queue.declined === 'object' ? queue.declined : {},
            // What went wrong and wasn't read yet, for the Discover tab the queue is handed to next.
            alerts: Array.isArray(queue.alerts) ? queue.alerts : [],
            savedAt: Number(queue.savedAt) || 0,
          }
        : null;
    for (const [key, add] of [
      ['careers', careers],
      ['contacts', contacts],
      ['research', research],
      ['hooks', hooks],
      ['typed', typed],
    ]) {
      if (!add) continue;
      cache[key] = Object.assign(cache[key] || {}, add);
      const ids = Object.keys(cache[key]).sort((a, b) => (cache[key][b].at || 0) - (cache[key][a].at || 0));
      for (const id of ids.slice(CAREERS_CACHE_LIMIT)) delete cache[key][id];
    }
    await area().set({ discoverCache: cache });
  });

  /* ------------------------------------------------------------- outreach */

  /** A firm as an outreach record keeps it: just enough to name it and link to it. */
  const firmRef = (firm, id) => ({
    id: String((firm && firm.id) || id || ''),
    name: String((firm && firm.name) || id || '').trim(),
    domain: String((firm && firm.domain) || ''),
    site: String((firm && firm.site) || ''),
  });

  /** A time in milliseconds from a stored or imported one (a number, digits or a date), or null. */
  function timeOf(t) {
    const n = typeof t === 'number' ? t : typeof t === 'string' ? (/^\s*\d+\s*$/.test(t) ? +t : Date.parse(t)) : NaN;
    // Past 8.64e15 a Date is invalid, and the outreach export's toISOString() throws.
    return Number.isFinite(n) && n > 0 && n <= 8.64e15 ? n : null;
  }

  /**
   * The records worth keeping from a stored or imported outreach object, the newest OUTREACH_LIMIT. Past the limit a
   * draft nobody wrote a note on goes before a firm written to (that one stays left out of searches and followed up)
   * or Closed by hand (the person's decision), and never the record just written (`keep`: the page shows it).
   * Times are made numbers: an imported record without updatedAt is dated now (and at with it), and a sentAt that
   * isn't a time goes.
   */
  function outreachOf(raw, keep) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const now = Date.now();
    const entries = Object.entries(raw)
      .filter(([, e]) => e && typeof e === 'object' && e.firm && typeof e.firm.name === 'string' && e.firm.name.trim())
      .map(([id, e]) => {
        const updatedAt = timeOf(e.updatedAt) || now;
        const rec = { ...e, status: OUTREACH_STATUSES.includes(e.status) ? e.status : 'drafted', updatedAt };
        rec.at = timeOf(e.at) || updatedAt;
        const sentAt = timeOf(e.sentAt);
        if (sentAt) rec.sentAt = sentAt;
        else delete rec.sentAt;
        return [id, rec];
      });
    const newest = ([, a], [, b]) => b.updatedAt - a.updatedAt;
    const written = (r) => !!(r.sentAt || r.status !== 'drafted' || String(r.notes || '').trim());
    const rank = ([id, r]) => (id === keep ? 2 : written(r) ? 1 : 0);
    if (entries.length > OUTREACH_LIMIT)
      entries.splice(
        0,
        entries.length,
        ...entries.sort((a, b) => rank(b) - rank(a) || newest(a, b)).slice(0, OUTREACH_LIMIT),
      );
    return Object.fromEntries(entries.sort(newest));
  }

  /** Every firm written to (or drafted for): { [firmId]: record }. */
  async function getOutreach() {
    return outreachOf((await area().get('outreach')).outreach);
  }

  /**
   * Create or change a firm's outreach record: patch { firm, status, to, subject, notes, contact, way }, or a function
   * of the record as stored (null when there's none) that returns one (or nothing, to leave it), so a change made from
   * an older read (a reply line added to the notes) never undoes one written meanwhile. Status 'none', or a null patch, removes it. The first
   * save sets `at`; the first 'sent', `sentAt`; `opts.at` dates a record made again with a time of its own (one
   * removed and put back), never one that's there.
   * Returns the record as stored.
   */
  const setOutreach = exclusive(async function setOutreach(id, change, opts = {}) {
    const all = await getOutreach();
    if (!id) throw new Error('An outreach record needs the firm’s id.');
    const patch = typeof change === 'function' ? change(all[id] || null) : change;
    if (typeof change === 'function' && !patch) return all[id] || null;
    if (!patch || patch.status === 'none') {
      delete all[id];
      await area().set({ outreach: all });
      return null;
    }
    const now = Date.now();
    const old = all[id] || { status: 'drafted', to: '', subject: '', notes: '', at: now };
    const next = Object.assign({}, old, patch, { updatedAt: (!all[id] && timeOf(opts.at)) || now });
    next.firm = firmRef(patch.firm || old.firm, id);
    if (!OUTREACH_STATUSES.includes(next.status))
      next.status = OUTREACH_STATUSES.includes(old.status) ? old.status : 'drafted';
    if (next.status === 'sent' && !next.sentAt) next.sentAt = now;
    for (const k of ['to', 'subject', 'notes']) next[k] = String(next[k] == null ? '' : next[k]);
    all[id] = next;
    const kept = outreachOf(all, id);
    await area().set({ outreach: kept });
    return kept[id] || null;
  });

  /** Forget a firm's outreach record. */
  const removeOutreach = (id) => setOutreach(id, null);

  const setBackupInfo = exclusive(async function setBackupInfo(patch) {
    const info = Object.assign(await getBackupInfo(), patch);
    await area().set({ backupInfo: info });
    return info;
  });

  /* ---------------------------------------------------------- import/export */

  async function exportData(options) {
    const opts = Object.assign({ documents: true, passwords: true, history: true }, options || {});
    const all = await loadAll();
    const out = {
      app: 'JobToFill',
      format: 1,
      exportedAt: new Date().toISOString(),
      profiles: all.profiles,
      profileOrder: all.order,
      settings: all.settings,
    };
    if (opts.documents) {
      out.documents = {};
      for (const id of all.order) {
        for (const w of DOC_TYPES) {
          const d = await getDoc(id, w);
          if (d) out.documents[docKey(id, w)] = d;
        }
      }
    }
    out.kits = {};
    for (const id of all.order) {
      const key = kitKey(id);
      const kit = (await area().get(key))[key];
      if (kit) out.kits[key] = kit;
    }
    if (opts.passwords) {
      // As they are, like the API keys: the backup file is yours. An old encrypted vault not yet moved over too.
      const { passwords, portalAccounts, vault } = await area().get(['passwords', 'portalAccounts', 'vault']);
      if (passwords) out.passwords = passwords;
      if (portalAccounts) out.portalAccounts = portalAccounts; // or a second account is made where one is known of
      if (vault) out.vault = vault;
    }
    if (opts.history) {
      out.history = await getHistory();
      const past = await getPast();
      if (past.length) out.past = past;
      const records = await getRecords();
      if (Object.keys(records).length) out.records = records;
    }
    // Older answers go with the rest, marked as they are on their shelf.
    const answers = [...(await getAnswers()), ...(await getOldAnswers())];
    if (answers.length) out.answers = answers;
    const watchlist = await getWatchlist();
    if (watchlist.length) out.watchlist = watchlist;
    const outreach = await getOutreach();
    if (Object.keys(outreach).length) out.outreach = outreach;
    // The API keys come back with everything else after a reinstall, unless that's switched off.
    const keys = opts.keys != null ? opts.keys : aiSettings(all.settings).backupKeys !== false;
    if (keys) {
      const aiKeys = await getAiKeys();
      if (Object.keys(aiKeys).length) out.aiKeys = aiKeys;
      const nylas = await getNylas();
      if (nylas) out.nylas = nylas;
      const finderKeys = await getFinderKeys();
      if (Object.keys(finderKeys).length) out.finderKeys = finderKeys;
    }
    return out;
  }

  // Validate before the first write. A damaged file mustn't silently replace the user's data
  // with the blank profile that a new installation would otherwise create on its next read.
  function checkBackup(data) {
    if (!data || data.app !== 'JobToFill' || !record(data.profiles))
      throw new Error('This is not a JobToFill backup file.');
    if (data.format !== undefined && data.format !== 1) throw new Error('This backup version is not supported.');
    const invalid = (part) => {
      throw new Error('The backup has incomplete or invalid ' + part + '. Nothing was restored.');
    };
    if (!Object.keys(data.profiles).length) invalid('profiles');
    if (
      data.profileOrder !== undefined &&
      (!Array.isArray(data.profileOrder) ||
        data.profileOrder.some((id) => !profileKey(id) || !Object.hasOwn(data.profiles, id)))
    )
      invalid('profile order');
    const rows = (list) => Array.isArray(list) && list.every(record);
    const schema = JTF.fields.createProfile();
    for (const [id, p] of Object.entries(data.profiles)) {
      if (
        !profileKey(id) ||
        !record(p) ||
        !Object.keys(p).some((key) => key !== 'id' && Object.hasOwn(schema, key)) ||
        (p.id !== undefined && p.id !== id)
      )
        invalid('profiles');
      for (const [key, value] of Object.entries(schema)) {
        if (!Object.hasOwn(p, key)) continue;
        if (Array.isArray(value) && !rows(p[key])) invalid(key);
        if (record(value) && !record(p[key])) invalid(key);
        if (typeof value === 'string' && typeof p[key] !== 'string') invalid(key);
      }
    }
    for (const key of ['settings', 'documents', 'kits'])
      if (data[key] !== undefined && !record(data[key])) invalid(key);
    for (const key of ['history', 'past', 'answers', 'watchlist'])
      if (data[key] !== undefined && !rows(data[key])) invalid(key);
    if (data.records !== undefined && !(record(data.records) && Object.values(data.records).every(sentCopy)))
      invalid('copies of applications');
  }

  /** Is this a copy of what an application sent, as saveRecord() keeps them? */
  const sentCopy = (r) =>
    record(r) &&
    typeof r.id === 'string' &&
    !!r.id &&
    [r, ...(r.later === undefined ? [] : [].concat(r.later))].every(
      (c) =>
        record(c) &&
        Array.isArray(c.answers) &&
        c.answers.every((a) => record(a) && typeof a.question === 'string' && typeof a.value === 'string'),
    );

  const importData = exclusive(async function importData(data) {
    checkBackup(data);
    const order = orderedIds(data.profiles, data.profileOrder);
    const profiles = {};
    for (const id of order) profiles[id] = JTF.fields.upgradeProfile({ ...data.profiles[id], id });
    const set = { profiles, profileOrder: order, settings: withDefaults(data.settings) };
    if (data.history) {
      set.history = data.history;
      set.past = data.past || [];
      // News the restored log hasn't got was read already: the next look at the inbox reads it again, from the oldest
      // application still open.
      const { tracker } = await area().get('tracker');
      if (tracker) set.tracker = { ...tracker, checkedAt: 0, seen: [], windows: [], lastRun: null };
      for (const r of Object.values(data.records || {})) set[recordKey(r.id)] = r;
    }
    if (Array.isArray(data.answers)) {
      set.answers = data.answers.filter((e) => !e.old);
      set.oldAnswers = data.answers.filter((e) => e.old);
    }
    // What a backup brings back is given its full time again before any of it is put away or removed.
    set.tidy = { since: Date.now(), ranAt: 0 };
    if (Array.isArray(data.watchlist)) set.watchlist = data.watchlist.filter((w) => w && w.id && w.firm);
    if (data.outreach && typeof data.outreach === 'object') set.outreach = outreachOf(data.outreach);
    if (data.passwords && typeof data.passwords === 'object') set.passwords = data.passwords;
    if (record(data.portalAccounts)) set.portalAccounts = data.portalAccounts;
    // A backup from before passwords were kept as they are: its encrypted vault waits to be moved over (passwords.js).
    if (data.vault && typeof data.vault === 'object') set.vault = data.vault;
    for (const [key, doc] of Object.entries(data.documents || {})) {
      if (/^doc:[^:]+:(resume|coverLetter|transcript)$/.test(key)) set[key] = doc;
    }
    for (const [key, kit] of Object.entries(data.kits || {})) {
      if (/^kit:[^:]+$/.test(key) && kit && typeof kit === 'object') set[key] = kit;
    }
    if (data.aiKeys && typeof data.aiKeys === 'object') {
      const keys = await getAiKeys();
      for (const [id, key] of Object.entries(data.aiKeys))
        if (PROVIDER_IDS.includes(id) && typeof key === 'string' && key.trim()) keys[id] = key.trim();
      set.aiKeys = keys;
    }
    if (data.finderKeys && typeof data.finderKeys === 'object') {
      const keys = await getFinderKeys();
      for (const id of FINDERS)
        if (typeof data.finderKeys[id] === 'string' && data.finderKeys[id].trim())
          keys[id] = data.finderKeys[id].trim();
      if (Object.keys(keys).length) set.finderKeys = keys;
    }
    if (
      data.nylas &&
      typeof data.nylas === 'object' &&
      typeof data.nylas.apiKey === 'string' &&
      data.nylas.apiKey.trim()
    )
      set.nylas = {
        apiKey: data.nylas.apiKey.trim(),
        region: data.nylas.region === 'eu' ? 'eu' : 'us',
        grantId: String(data.nylas.grantId || ''),
        email: String(data.nylas.email || ''),
      };
    await area().set(set);
  });

  const store = {
    DEFAULT_SETTINGS,
    DOC_TYPES,
    loadAll,
    getActive,
    getSettings,
    saveSettings,
    saveProfile,
    mergeLearned,
    createProfile,
    deleteProfile,
    setActive,
    getDoc,
    setDoc,
    removeDoc,
    docInfo,
    getKit,
    saveKit,
    getAiKey,
    getAiKeys,
    setAiKey,
    saveAiSettings,
    settleMovedModel,
    aiConfig,
    saveDiscoverAi,
    discoverAiConfig,
    getNylas,
    setNylas,
    backsUp,
    otpSettings,
    aiSensitiveSettings,
    getLetters,
    EDIT_PREFIX,
    keepOnClose,
    getOldLetters,
    getOldAnswers,
    unshelve,
    dropShelved,
    saveLetter,
    attachLetter,
    removeLetter,
    letterFor,
    tieLetter,
    getAnswers,
    answersFor,
    saveAnswers,
    removeAnswers,
    editAnswer,
    reviseAnswer,
    answerBank,
    getTabJob,
    setTabJob,
    removeTabJob,
    otherJob: JTF.application.otherJob,
    getQuickApply,
    getQuickResults,
    saveQuickApply,
    getQuickStatus,
    getQuickStatuses,
    setQuickStatus,
    getQuickRun,
    patchQuickStatus,
    moveQuickStatus,
    removeQuickStatus,
    getTonight,
    updateTonight,
    sweepQuickLetters,
    forgetQuickResults,
    clearQuickApply,
    getHistory,
    addHistory,
    updateHistory,
    clearHistory,
    getPast,
    forgetPast,
    getCopies,
    forgetCopies,
    recordIds,
    getRecord,
    getRecords,
    saveRecord,
    removeRecords,
    stampRecords,
    getShortlist,
    updateShortlist,
    getTidy,
    setTidy,
    tidyUp,
    getTracker,
    setTracker,
    getWatchlist,
    saveWatch,
    removeWatch,
    getWatchState,
    getWatchStates,
    setWatchState,
    getDiscoverCache,
    setDiscoverCache,
    getFinderKeys,
    setFinderKey,
    getOutreach,
    setOutreach,
    removeOutreach,
    exportData,
    importData,
    hasData,
    isBackupDownload,
    getBackupInfo,
    setBackupInfo,
  };
  JTF.store = store;
  if (typeof module === 'object' && module.exports) module.exports = store;
})(typeof globalThis !== 'undefined' ? globalThis : this);
