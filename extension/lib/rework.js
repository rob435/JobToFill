/*
 * JobToFill — one written answer, said differently: the answer a box holds and what the person wants changed go to the
 * AI, and a new version comes back for them to look at. Nothing here writes on the page: the panel puts a version in
 * when they press for it (panel/rework.js), through the sheet.
 *
 * The first half needs no browser: which rows can be changed, how long an answer is against what its question asks for,
 * what "Shorter" aims at, whose words are whose. The panel and the background both use it. create() is the background's.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;
  const A = () => JTF.answers;
  const L = () => JTF.letter;
  const { normalize } = U;

  const LONG = 60; // characters: a one-line box that holds or takes more than this is writing
  const VALUE = 8000; // as much of an answer as a sheet gives (content/sheet.js): one that long may be longer still
  const LINE = 300; // characters of the person's own line
  // Boxes that hold a fact or a letter, however long: an address isn't said differently, and the letter has its studio.
  const NOT_WRITING = /^(name|address|billing|email|phone|links|account|coverLetter|contact|lang)(\.|$)/;

  /** Is a row's box one for writing: a text area, or a line that holds or asks for more than a few words? */
  function written(row) {
    if (row.kind !== 'textarea' && row.kind !== 'text') return false;
    if (NOT_WRITING.test(row.type || '')) return false;
    return row.kind === 'textarea' || String(row.value || '').length > LONG || A().answerKind(row) === 'essay';
  }

  /** Can a row's answer be changed beside the page: written, on the page now, and nothing kept back about it? */
  const mine = (row) => !!row && row.id != null && row.frameId != null && !row.hidden && !row.about && written(row);
  /** Too long to change here: the sheet may not have all of it. */
  const tooLong = (row) => mine(row) && String(row.value || '').length >= VALUE;
  const reworkable = (row) => mine(row) && !tooLong(row);

  /* -------------------------------------------------------------- lengths */

  const count = (n) => Number(n).toLocaleString('en-GB');
  const some = (n, one) => `${count(n)} ${n === 1 ? one : `${one}s`}`;

  /**
   * How long an answer is, in what its question counts: { text, over, under }: “142 words · asks for 100”, “612
   * characters · asks for 500”, “612 characters · the box takes 500” where only the box itself sets a limit.
   */
  function measure(row, text) {
    const said = A().limits({ ...row, maxLength: 0 });
    const box = row.maxLength > 0 ? row.maxLength : 0;
    const t = String(text || '').trim();
    const words = L().words(t);
    const between = (min, max) =>
      min && max ? `${count(min)}–${count(max)}` : min ? `at least ${count(min)}` : count(max);
    const inWords = said.maxWords || said.minWords;
    const inChars = said.maxChars || said.minChars;
    const over = {
      words: !!said.maxWords && words > said.maxWords,
      chars: (!!said.maxChars && t.length > said.maxChars) || (!!box && t.length > box),
    };
    const under = !!t && (words < said.minWords || t.length < said.minChars);
    // Both said: the one that is broken is the one to show.
    const chars = over.chars || (!inWords && (inChars || box));
    let asks = '';
    if (chars) {
      const max = [said.maxChars, box].filter(Boolean).sort((a, b) => a - b)[0] || 0;
      asks = max && max !== said.maxChars ? `the box takes ${count(max)}` : `asks for ${between(said.minChars, max)}`;
    } else if (said.sentences) asks = `asks for ${some(said.sentences, 'sentence')}`;
    else if (inWords) asks = `asks for ${between(said.minWords, said.maxWords)}`;
    const long = chars ? some(t.length, 'character') : some(words, 'word');
    return { text: [long, asks].filter(Boolean).join(' · '), over: over.words || over.chars, under };
  }

  const tidy = (n) => (n >= 60 ? Math.round(n / 5) * 5 : Math.round(n));

  /**
   * What "Shorter" aims at: the limit the question states when the answer is over it, else about two thirds of what it
   * is now, never under a length the question asks for at least. { words (for the model), within, line (for the person) }, or
   * null when there is nothing left to take out.
   */
  function target(row, text) {
    const said = A().limits({ ...row, maxLength: 0 });
    const words = L().words(text);
    const chars = String(text || '').trim().length;
    const most = [said.maxChars, row.maxLength].filter((n) => n > 0).sort((a, b) => a - b)[0] || 0;
    // (A model runs a little over what it is asked for, and a box that counts characters cuts a sentence in half.)
    if (most && chars > most)
      return {
        words: Math.max(3, Math.floor((most / 6.2) * 0.85)),
        within: some(most, 'character'),
        line: `Shorter aims for ${some(most, 'character')}.`,
      };
    if (said.maxWords && words > said.maxWords)
      return {
        words: tidy(said.maxWords * 0.9),
        within: some(said.maxWords, 'word'),
        line: `Shorter aims for ${some(said.maxWords, 'word')}.`,
      };
    const least = Math.max(said.minWords, Math.ceil(said.minChars / 6));
    const n = tidy(Math.max((words * 2) / 3, least * 1.05));
    if (words < 12 || n > words * 0.9) return null;
    return { words: n, within: '', line: `Shorter aims for about ${some(n, 'word')}.` };
  }

  /* --------------------------------------------------------- what to change */

  /**
   * What the person asked for, as the model is told it: one of the buttons, or their own line. `words`: that line, or for
   * "unproven" what is doubted.
   */
  function change(ask, words, aim) {
    const said = String(words || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, LINE);
    if (ask === 'shorter')
      return `Make it shorter: ${aim && aim.within ? `within ${aim.within}` : `about ${aim ? aim.words : 60} words`}. Keep the strongest facts, and take out repetition and general statements first.`;
    if (ask === 'example')
      return 'Use a different example from my CV or story than this one. If my material has no other that answers the question, say so.';
    if (ask === 'unproven')
      return `Take out what my material doesn’t back up, and keep the rest.${said ? ` In doubt: ${said}` : ''}`;
    return said;
  }

  /** Is this doubt about whether something is true (and not about its length or its style)? */
  const isDoubt = (w) => /^(check this is true|your material doesn’t mention)/i.test(String(w));

  /** The sentences of `text` in none of `drafts` (what is known not to be the person's own): the words they wrote. */
  function ownWords(text, drafts) {
    const theirs = (drafts || []).map((d) => ` ${normalize(d)} `);
    return String(text || '')
      .split(/(?<=[.?!…])\s+|\n+/)
      .filter((s) => normalize(s) && !theirs.some((d) => d.includes(` ${normalize(s)} `)))
      .join(' ');
  }

  /** The words a doubt quotes are still in the text (or it quotes none, and the text is as it was doubted). */
  function stands(doubt, text) {
    const quotes = [...String(doubt).matchAll(/“([^”]+)”/g)].map((m) => normalize(m[1]).slice(0, 60));
    return quotes.some((q) => q && normalize(text).includes(q));
  }

  /** The question for the model, all of it from the page. */
  const itemOf = (row) => ({
    id: 'a',
    question: row.question,
    help: row.help,
    section: row.section,
    placeholder: row.placeholder,
    kind: 'textarea',
    maxLength: row.maxLength,
    required: row.required,
  });

  /**
   * That question with the change asked for, as answers.answer() takes it (`revise`); null when nothing was asked. `ask`:
   * 'shorter', 'example', 'unproven', or '' for the person's own line (`words`); `now`: the answer to change; `drafts`:
   * what is known not to be their own words in it; `again`: the version they just turned down.
   */
  function asking(row, { ask, words, now, drafts, again }) {
    const button = ['shorter', 'example', 'unproven'].includes(ask) ? ask : '';
    const aim = button === 'shorter' ? target(row, now) : null;
    const said = change(button, words, aim);
    if (!said) return null;
    const revise = {
      now,
      change: said,
      asked: button ? '' : said,
      prune: button === 'unproven',
      mine: ownWords(now, drafts),
      again: String(again || '').slice(0, VALUE),
      aim: aim ? aim.words : 0,
    };
    return { ...itemOf(row), revise };
  }

  /**
   * What came of it, from what answers.answer() gave back: { value, warnings, evidence }, or { missing } (the fact it
   * needs, said to the person), or { withheld }, or { error }: why there is nothing to show.
   */
  function outcome(row, out) {
    const a = out.answers[0];
    // A line box takes no line breaks.
    const value = a && (row.kind === 'text' ? a.value.replace(/\s*\n+\s*/g, ' ') : a.value);
    if (a) return { value, warnings: a.warnings, evidence: a.evidence || [] };
    const { withheld, missing, reason = '' } = out.skipped[0] || {};
    if (withheld) return { withheld };
    if (missing) return { missing: sentence(reason) };
    if (/without inventing facts/.test(reason))
      return { error: 'The AI couldn’t do that from your material without making something up.' };
    if (!reason || reason === 'no answer')
      return { error: 'The AI gave no new version. Try again, or say it another way.' };
    return { error: `The AI’s version couldn’t be used: ${reason}.` };
  }

  /**
   * What to say of an answer as it is typed, with no AI: a number or a skill in what the AI wrote that the material
   * doesn't have, a placeholder, another employer's name. `given`: { facts, mine, others, company, role }, from the background;
   * `drafts` what the AI wrote; `doubts` what was said of the answer before. The person's own sentences are their word.
   */
  function checks(text, row, given, { drafts = [], doubts = [] } = {}) {
    if (!given || !String(text || '').trim()) return [];
    const own = ownWords(text, drafts);
    const ctx = { ...given, facts: `${given.facts}\n${own}`, mine: `${given.mine}\n${own}` };
    const { warnings, unverified } = A().checkText(text, { ...row, kind: 'textarea' }, ctx);
    // (An employer named in your own words is still the wrong one: a line pasted from another application.)
    const named = A().checkText(text, { ...row, kind: 'textarea' }, given).errors;
    const placeholder = String(text).match(L().PLACEHOLDER);
    const out = [
      ...doubts.filter((d) => isDoubt(d) && stands(d, text)),
      ...unverified,
      ...(placeholder ? [`“${placeholder[0]}” still has to be filled in`] : []),
      ...named.filter((e) => /is another employer;/.test(e)).map((e) => e.replace(/\.$/, '')),
      ...warnings.map((w) => w.replace(/\.$/, '')),
    ];
    return [...new Set(out)];
  }

  /* ------------------------------------------------------------ background */

  /** Why nothing was written, in this file's own words (`ours`); a provider's trouble comes as lib/ai.js throws it. */
  const no = (code, message = '', reason = '') => Object.assign(new Error(message), { ours: true, code, reason });
  const BEAT = 20e3; // under the half minute after which Chromium stops an idle worker
  const HOLD = 60e3; // asked for again at every beat, so the page lets go by itself soon after

  /** What the model said is missing, as a sentence to the person: “The candidate’s CV has no…” is theirs. */
  function sentence(reason) {
    const s = String(reason || '')
      .trim()
      .replace(/\bthe candidate[’']s\b/gi, 'your')
      .replace(/^./, (c) => c.toUpperCase());
    return !s || /[.?!…]$/.test(s) ? s : `${s}.`;
  }

  /**
   * The background's part. `sheets` reads the row afresh (lib/sheets.js); `callFrames`, `pickFormKind` and
   * `aiAllowedForKind` say whose form it is, as "Answer with AI" asks; `jobFor` finds the job (looked up when it must be),
   * `knownTabJob` only what the tab already knows; `cvTextFor`, `aiConsent`, `humanApplication`, `readTrail`, `hostOf` as
   * the background has them, and `aboutHere` as answer-session.js has it.
   */
  function create(deps) {
    const { api, store, sheets, callFrames, pickFormKind, aiAllowedForKind, jobFor, knownTabJob } = deps;
    const { cvTextFor, aiConsent, humanApplication, readTrail, hostOf, aboutHere } = deps;
    const running = new Map(); // tabId -> { id, controller, page }: the row whose answer is being written, and where
    const route = (url) => JTF.application.pageUrl(url) || url;

    /** End what is being written for a tab (for one `row` of it only, when given), saying why: 'stopped', 'gone', 'human'. */
    function stop(tabId, code = 'stopped', message = 'Stopped.', row = '') {
      const now = running.get(tabId);
      const run = now && (!row || now.id === row) ? now : null;
      if (run) run.controller.abort(no(code, message));
      return { stopped: !!run };
    }

    /** The row as the page has it now, with the question before it (what an "If yes…" is about). */
    async function find({ tabId, frameId, id }) {
      const view = await sheets.read(tabId);
      const rows = (view && view.rows) || [];
      const at = rows.findIndex((r) => r.frameId === frameId && r.id === id);
      if (at < 0) throw no('gone', 'This question is no longer on the page.');
      const before = rows[at - 1] && rows[at - 1].frameId === frameId ? rows[at - 1] : null;
      return { view, row: rows[at], before };
    }

    /** The person's own material for an answer, as a fill's AI answers have it (answer-session.js). */
    async function material() {
      const { profile, settings } = await store.getActive();
      const kit = await store.getKit(profile.id);
      const guidance = [kit.answerNotes, profile.extraDetails]
        .map((x) => String(x || '').trim())
        .filter(Boolean)
        .join('\n\n');
      return { profile, settings, kit, guidance, allow: store.aiSensitiveSettings(settings) };
    }

    /** May the AI be asked about this row? Throws with why not; else { formKind, anyForm, config }. */
    async function gate(tabId, { row, before }, { settings, profile, guidance, allow }) {
      if (row.hidden) throw no('withheld');
      // An "If yes, please elaborate" goes the way of the question before it. (Only whether that one is answered counts
      // here: its answer goes nowhere, and a private one isn't known.)
      const follows = before && {
        question: before.question,
        context: [before.question, before.help].filter(Boolean).join(' '),
        answer: before.hidden ? '' : before.value,
      };
      const why = A().withheld({ ...itemOf(row), type: row.type, ...(follows ? { follows } : {}) }, guidance, allow);
      if (why) throw no(why === 'human' ? 'human' : 'withheld');
      const frames = await callFrames(tabId, 'pending', [{ profile, settings }]);
      const formKind = pickFormKind(frames);
      const anyForm = frames.some((f) => !!f.anyForm);
      const allowed = aiAllowedForKind(formKind, settings, anyForm);
      if (!allowed.ok) throw no('off', '', allowed.reason);
      if (await humanApplication(tabId)) throw no('human');
      const config = await store.aiConfig();
      const trouble = JTF.ai.problem(config);
      if (trouble) throw no('key', trouble, 'setup');
      return { formKind, anyForm, config };
    }

    /** What is known not to be the person's own words in an answer: the AI's, or what stood in the box unasked. */
    async function notTheirs(tab, row, profileId, drafts) {
      const saved = await savedFor(tab, row, profileId);
      const list = [...(drafts || []), saved && (saved.draft == null ? saved.value : saved.draft)];
      return [...(row.by === 'you' ? [] : [row.value]), ...list].filter((t) => typeof t === 'string' && t.trim());
    }

    /**
     * The answer kept for this question on this application, or undefined. A follow-up's ("If yes, please explain") is
     * kept with the question it goes with (answers.askedKey()), which a row doesn't say: the only one there is, or none.
     */
    async function savedFor(tab, row, profileId) {
      const trail = await readTrail(tab.id);
      const list = await store.answersFor({ profileId, tabId: tab.id, url: tab.url, pageTitle: tab.title, trail });
      const key = A().questionKey(row);
      const kept = list.filter((i) => (i.key === key || i.key.startsWith(`${key}#`)) && typeof i.value === 'string');
      return kept.find((i) => i.key === key) || (kept.length === 1 ? kept[0] : undefined);
    }

    /** Write one answer again. `msg`: { tabId, frameId, id, ask, words, value, again, drafts }. */
    async function write(msg, run) {
      const { tabId } = msg;
      const { signal } = run.controller;
      const now = String(msg.value || '')
        .trim()
        .slice(0, VALUE);
      if (!now) throw no('provider', 'There is no answer to change yet.');
      const tab = await api.tabs.get(tabId);
      run.page = route(tab.url);
      const found = await find(msg);
      const { row } = found;
      const m = await material();
      const { formKind, anyForm, config } = await gate(tabId, found, m);
      const page = { url: tab.url || '', title: tab.title || '' };
      const job = formKind === 'job' ? { ...(await jobFor(tabId).catch(() => null)) } : { ...page, company: '' };
      if (formKind === 'job') job.company = job.company || found.view.company || '';
      signal.throwIfAborted();
      if (formKind === 'job' && U.applicationDisallowsAi(job.description)) throw no('human');
      const [cvText, all, before] = await Promise.all([
        cvTextFor(m.profile, m.kit),
        store.answerBank(m.profile.id),
        formKind === 'job' && aboutHere ? aboutHere(tab, m.profile).catch(() => null) : null,
      ]);
      // What was written for this very question here is what is being changed, not an earlier answer to go by.
      const asks = normalize(row.question);
      const here = (b) =>
        normalize(b.question) === asks &&
        (normalize(b.company) === normalize(job.company) || normalize(b.answer) === normalize(now));
      // With no employer known, one their own answer names is taken for this one, never called "another employer".
      const theirs = (name) => !job.company && !!name && ` ${normalize(now)} `.includes(` ${normalize(name)} `);
      const bank = all.filter((b) => !here(b)).map((b) => (theirs(b.company) ? { ...b, company: '' } : b));
      const drafts = await notTheirs(tab, row, m.profile.id, msg.drafts);
      const item = asking(row, { ask: msg.ask, words: msg.words, again: msg.again, now, drafts });
      if (!item) throw no('provider', 'Say what should change.');
      let cost = 0;
      // Asked before every call, the fact check's and the fix's too, as a fill's answers are.
      const chat = async (messages, options) => {
        const at = await api.tabs.get(tabId).catch(() => null);
        signal.throwIfAborted();
        if (!at || route(at.url) !== run.page) stop(tabId, 'gone', 'The page changed.');
        else if (await humanApplication(tabId)) stop(tabId, 'human', U.NO_AI_REASON);
        signal.throwIfAborted();
        if (!(await aiConsent())) throw no('key', 'AI permission was withdrawn.', 'consent');
        const r = await JTF.ai.chat(config, { messages, ...options, signal });
        if (r.usage && typeof r.usage.cost === 'number') cost += r.usage.cost;
        return r;
      };
      const { profile, settings, kit, guidance, allow } = m;
      const out = await A().answer(
        chat,
        {
          ...{ profile, kit, cvText, job, bank, guidance, allow, settings, formKind, anyForm, page },
          today: Date.now(),
          host: hostOf(tab.url),
          ...(before ? { here: before } : {}),
        },
        [item],
        { signal },
      );
      signal.throwIfAborted();
      const r = outcome(row, out);
      if (r.withheld) throw no(r.withheld === 'human' ? 'human' : 'withheld');
      if (r.error) throw no('provider', r.error);
      const { value = '', warnings = [], evidence = [], missing = '' } = r;
      return { ok: true, value, words: L().words(value), warnings, evidence, limit: A().limits(row), missing, cost };
    }

    /** What went wrong, as the panel is told: `code` what stood in the way, `why` the provider's own kind of trouble. */
    const failed = (err) => ({
      ok: false,
      error: String(err.message || ''),
      url: err.url || '',
      code: err.ours ? err.code : 'provider',
      reason: err.reason || '',
      why: err.ours ? '' : err.code || '',
    });

    async function rework(msg) {
      const { tabId } = msg;
      stop(tabId);
      const run = { id: String(msg.id), controller: new AbortController(), page: '' };
      const { signal } = run.controller;
      running.set(tabId, run);
      // The page keeps this worker awake while the AI writes, asked again at each beat, as for a fill's answers.
      const hold = () => callFrames(tabId, 'hold', [HOLD], [0]).catch(() => {});
      const beat = setInterval(hold, BEAT);
      hold();
      try {
        return await write(msg, run);
      } catch (err) {
        return failed(signal.aborted ? signal.reason : err);
      } finally {
        clearInterval(beat);
        if (running.get(tabId) === run) running.delete(tabId);
      }
    }

    /**
     * Before anything is asked: can this answer be rewritten, else why not (`code`, `reason`), and what the panel needs to
     * check what is typed by itself. Nothing is sent, and no job is looked up.
     */
    async function ready(msg) {
      const tab = await api.tabs.get(msg.tabId);
      const found = await find(msg);
      const m = await material();
      let can = { ok: true };
      try {
        await gate(msg.tabId, found, m);
      } catch (err) {
        can = failed(err);
      }
      if (can.code === 'human') return can;
      const { profile, kit, guidance, allow } = m;
      const [job, cvText, bank] = await Promise.all([
        knownTabJob(msg.tabId, tab.url, profile.id).catch(() => null),
        cvTextFor(profile, kit),
        store.answerBank(profile.id),
      ]);
      const mine = [
        A().candidateText({ profile, kit, cvText, allow, guidance }),
        guidance,
        ...bank.filter((b) => b.own).map((b) => b.answer),
      ].join('\n');
      const j = job || {};
      const company = j.company || found.view.company || '';
      const theirs = [j.description, j.summary, j.companyNotes, j.title, company, j.location];
      // (Whose application this is isn't always known, and then no name in an answer is known to be the wrong one.)
      const names = company ? [...new Set(bank.map((b) => b.company).filter(Boolean))] : [];
      const others = names.filter((c) => normalize(c) !== normalize(company));
      return {
        ...can,
        check: { facts: [mine, ...theirs].filter(Boolean).join('\n'), mine, others, company, role: j.title || '' },
      };
    }

    /**
     * An answer went into its box from the panel: kept for this application, in place of the one before. It is the
     * person's own word only where they wrote it (`draft`, what the AI had written, as store.editAnswer() marks it): a version
     * of the AI's put in as it came stays the AI's, no proof of what it says. One question asked twice on the page is
     * kept for neither: the next fill couldn't tell which it was for.
     */
    async function used(msg) {
      const value = String(msg.value || '').trim();
      const { view, row } = await find(msg);
      const key = A().questionKey(row);
      if (!value || !reworkable({ ...row, value }) || view.rows.filter((r) => A().questionKey(r) === key).length > 1)
        return { ok: true, saved: false };
      const tab = await api.tabs.get(msg.tabId);
      const saved = await savedFor(tab, row, view.profileId);
      const drafts = [saved && (saved.draft == null ? saved.value : saved.draft), ...(msg.drafts || [])].filter(
        Boolean,
      );
      const asWritten = drafts.some((d) => normalize(d) === normalize(value));
      await store.saveAnswers(
        {
          ...{ profileId: view.profileId, url: tab.url, pageTitle: tab.title, host: hostOf(tab.url), tabId: tab.id },
          ...(view.company ? { company: view.company } : {}),
          ...(view.role ? { role: view.role } : {}),
          items: [
            {
              ...{
                key: (saved || { key }).key,
                question: row.question,
                kind: 'essay',
                value,
                basis: 'yours',
                warnings: [],
              },
              ...(asWritten ? {} : { draft: drafts[drafts.length - 1] || '' }),
            },
          ],
        },
        await readTrail(tab.id),
      );
      return { ok: true, saved: true };
    }

    api.tabs.onRemoved.addListener((tabId) => stop(tabId, 'gone', 'The tab was closed.'));
    // The page left while a version is being written: there is nowhere for it to go.
    api.tabs.onUpdated.addListener((tabId, info) => {
      const run = running.get(tabId);
      if (run && run.page && info.url && route(info.url) !== run.page) stop(tabId, 'gone', 'The page changed.');
    });
    // The panel holds a line open while it waits: closed, nobody is left to look at a new version.
    api.runtime.onConnect.addListener((port) => {
      const [name, tabId, ...row] = String(port.name).split(':');
      if (name === 'jtf-rework')
        port.onDisconnect.addListener(() => stop(Number(tabId), 'stopped', 'Stopped.', row.join(':')));
    });

    return {
      handlers: {
        'jtf:rework': rework,
        'jtf:rework-stop': (msg) => stop(msg.tabId, 'stopped', 'Stopped.', msg.id),
        'jtf:rework-ready': (msg) => ready(msg).catch(failed),
        'jtf:rework-used': (msg) => used(msg).catch(() => ({ ok: false, saved: false })),
      },
      /** What is being written now (the tests look). */
      running,
    };
  }

  JTF.rework = {
    LINE,
    reworkable,
    tooLong,
    measure,
    target,
    change,
    asking,
    outcome,
    isDoubt,
    ownWords,
    checks,
    sentence,
    create,
  };
  if (typeof module === 'object' && module.exports) module.exports = JTF.rework;
})(typeof globalThis !== 'undefined' ? globalThis : this);
