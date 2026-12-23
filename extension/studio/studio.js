/*
 * JobToFill — cover letter studio. Opened from the popup for the application in a tab: finds the
 * job's real description, checks it's the same job, writes and fact-checks a letter in the person's
 * own style, renders it as a PDF like their template, and can tailor their CV to the same job.
 * Runs as an extension page, so long AI calls aren't cut short like they would be in the worker.
 */
import {
  $,
  api,
  download,
  el,
  hasAiConsent,
  hasSiteAccess,
  modelPicker,
  requestAiConsent,
  requestSiteAccess,
  tell,
  workspaceBox,
} from '../ui/common.js';
import { drawBefore } from '../ui/before.js';
import { cvHeadline, cvReport } from '../ui/cvcheck.js';
import { cvChanges, cvNeeds, letterWhy, whyDoubts, whyNow, whyOf } from './why.js';

const { store, ai, letter: L, jobpage, doctext, pdfdoc, cvtex, cvcheck, util } = globalThis.JTF;

const params = new URLSearchParams(location.search);
const tabId = params.has('tab') ? Number(params.get('tab')) : null;
// Quick apply: background.js opens this page unfocused with ?quick=1 and the whole chain runs without stopping. Its
// progress goes on the application's record (store.getQuickRun(deskId, runId)), as long as that is still this run's.
let quick = params.get('quick') === '1' && tabId != null;
const deskId = params.has('desk') ? Number(params.get('desk')) : tabId;
const runId = params.get('run');

const state = {
  profile: null,
  settings: null,
  kit: null,
  config: null,
  context: null, // the application page
  job: null, // { posting, verdict, reasons, source, tried, quality } (lib/tab-jobs.js findJob)
  cvText: '',
  analysis: null,
  result: null, // JTF.letter.write() result, kept in sync with the editor
  entry: null, // the saved letter (store.saveLetter)
  letterPdf: null, // { bytes, url, overflow, pages }
  cv: null, // { result (null: one saved before), pdf, tex, file (as the letter's entry keeps it), changes }
  earlier: null, // written before the job was read again, until it is known whether it is the same job (settleJob)
  at: 'job', // the step the letter's run is at, where "Try again" starts
  showing: 'letter',
  controller: null, // the letter's run (Stop, Rewrite)
  cvController: null, // the CV's tailoring, which can run beside the letter
  pasted: null, // Quick apply waiting for the description to be pasted: what to call with it
  cost: 0,
  tokens: 0,
  fast: false,
  fallback: null,
};

const send = (message) => api.runtime.sendMessage(message);

/* --------------------------------------------------------------- helpers */

const slug = (s) =>
  util
    .normalize(s)
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 40);

/** "ada_lovelace_cover_letter_acme_capital.pdf", like people name these files themselves. */
function fileName(kind, ext = 'pdf') {
  const company = slug((state.analysis && state.analysis.company) || (state.job && state.job.posting.company) || '');
  const parts = [slug(L.fullName(state.profile)), kind === 'cv' ? 'cv' : 'cover_letter', company];
  return parts.filter(Boolean).join('_') + '.' + ext;
}

/**
 * The AI call used by JTF.letter, with the running cost shown in the top bar. Stopped by the caller's signal (the
 * CV's own, when it is tailored beside the letter), else by the letter's.
 */
async function chat(messages, options = {}) {
  if (state.context?.humanApplication || util.applicationDisallowsAi(state.job?.posting?.description)) throw ownWords();
  const signal = options.signal || (state.controller && state.controller.signal);
  signal?.throwIfAborted();
  const r = await watched((onProgress) => ai.chat(state.config, { ...options, messages, signal, onProgress }));
  signal?.throwIfAborted();
  return counted(r);
}

/**
 * The profile, settings and AI key as they are now: what stopped a letter (a key, a name, credit on another provider) is
 * put right in Settings, in another tab, before "Try again" is pressed here.
 */
async function freshen() {
  const { all, settings } = await store.getActive();
  state.settings = settings;
  state.profile = all.profiles[state.profile.id] || state.profile;
  state.config = await store.aiConfig();
}

/** Runs a call to the AI with what it's doing now shown under the steps (the letter's and the CV's as one line). */
function watched(call) {
  if (state.watching?.config !== state.config) {
    const show = (words) => ($('#doing').textContent = words);
    state.watching = { config: state.config, run: ai.watch(state.config, show) };
  }
  return state.watching.run(call);
}

/** The employer asks for applicants' own words (`usual`: so the usual CV is the one to send). */
const ownWords = () => Object.assign(new Error(util.NO_AI_REASON), { usual: true });

/** The AI's web search (ai.search), for a job that can't be found or says little, counted like chat(). */
async function search(messages, options = {}) {
  const signal = options.signal || (state.controller && state.controller.signal);
  return counted(await watched((onProgress) => ai.search(state.config, { ...options, messages, signal, onProgress })));
}

/** A reply's cost added to the running total in the top bar. */
function counted(r) {
  // OpenRouter and Claude report the cost; DeepSeek's own API only the tokens.
  if (r.usage && typeof r.usage.cost === 'number') state.cost += r.usage.cost;
  else if (r.usage && r.usage.total_tokens) state.tokens += r.usage.total_tokens;
  if (r.usage && r.usage.speed === 'fast') state.fast = true;
  if (r.fallback) state.fallback = r.fallback;
  const parts = [];
  if (state.cost) parts.push(`AI cost so far: $${state.cost.toFixed(4)}`);
  if (state.tokens) parts.push(`${state.tokens.toLocaleString()} tokens`);
  if (state.fast) parts.push('fast mode');
  if (state.fallback) parts.push(`${state.fallback.to} stood in: ${state.fallback.reason}`);
  tell($('#cost'), parts.join(' · '), { url: state.fallback?.url });
  return r;
}

/* ---------------------------------------------------------------- steps */

const STEPS = [
  ['job', 'Find the job description'],
  ['cv', 'Read your CV'],
  ['analyse', 'Pick out what the job needs'],
  ['write', 'Write the letter'],
  ['check', 'Check every fact'],
  ['pdf', 'Lay out the PDF'],
];

function resetSteps(from) {
  $('#progress-card').hidden = false;
  $('#error').hidden = true;
  $('#retry').hidden = true;
  $('#error-settings').hidden = true;
  const list = $('#steps');
  if (!list.children.length)
    list.replaceChildren(
      ...STEPS.map(([id, label]) =>
        el(
          'li',
          { dataset: { step: id, state: 'pending' } },
          el('span', { textContent: label }),
          el('span', { className: 'detail' }),
        ),
      ),
    );
  let reset = !from;
  for (const li of list.children) {
    if (li.dataset.step === from) reset = true;
    if (reset) {
      li.dataset.state = 'pending';
      li.querySelector('.detail').textContent = '';
    }
  }
}

function step(id, stateName, detail) {
  const li = $(`#steps [data-step="${id}"]`);
  if (!li) return;
  li.dataset.state = stateName;
  if (detail != null) li.querySelector('.detail').textContent = detail;
}

// The settings sections a message can send the person to ("… in Settings › Resume & files"), by the start of its name.
const SECTIONS = [
  ['Personal', 'personal'],
  ['Resume', 'documents'],
  ['Cover letters', 'letters'],
  ['Skills', 'writing'],
  ['Experience', 'experience'],
];

/** The section of the first "Settings › …" a message names, or 'letters' for a problem with the AI's key or model. */
function sectionIn(message, code) {
  const named = (message.match(/Settings › ([^.,:;)]+)/) || [])[1];
  const hit = named && SECTIONS.find(([start]) => named.startsWith(start));
  if (hit) return hit[1];
  return /^(setup|key|workspace|credit|model)$/.test(code || '') ? 'letters' : null;
}

const openSettings = (section) =>
  api.tabs.create({ url: api.runtime.getURL('options/options.html') + (section ? '#' + section : '') });

function fail(err, stepId) {
  if (err && err.name === 'AbortError') return;
  if (stepId) step(stepId, 'fail');
  const box = $('#error');
  const message = String((err && err.message) || err);
  box.hidden = false;
  tell(box, message, { url: err && err.url });
  $('#retry').hidden = false;
  $('#stop').hidden = true;
  // What the message asks for is a click away.
  const section = sectionIn(message, err && err.code);
  $('#error-settings').hidden = !section;
  $('#error-settings').onclick = () => openSettings(section);
}

/* ---------------------------------------------------------------- setup */

function renderSetup(onDone) {
  const card = $('#setup');
  card.hidden = false;
  const provider = $('#setup-provider');
  provider.replaceChildren(
    ...Object.entries(ai.PROVIDERS).map(([id, p]) => el('option', { value: id, textContent: p.label })),
  );
  const cfg = state.config;
  provider.value = cfg.provider;
  $('#setup-base').value = cfg.baseUrl || '';
  const workspace = workspaceBox({ name: 'setup-workspace', value: state.settings.ai.workspace });
  $('#setup-workspace-field').replaceWith(workspace.field);
  const keyNow = () => ai.cleanKey($('#setup-key').value) || (provider.value === cfg.provider ? cfg.apiKey : '');
  const syncWorkspace = async () => {
    const wanting = await workspace.sync(provider.value, keyNow());
    $('#setup-key-note').textContent = wanting ? ai.workspaceNeeded('below') : '';
  };
  // The provider's suggested models, with what each is good for; any other id it offers can be typed.
  const picker = modelPicker({
    name: 'setup-model',
    list: (id) =>
      ai.models({
        provider: id,
        baseUrl: $('#setup-base').value.trim(),
        apiKey: keyNow(),
        workspace: workspace.value,
      }),
  });
  $('#setup-model-field').replaceChildren(el('span', { textContent: 'Model' }), ...picker.parts);
  picker.set(provider.value, cfg.model);
  const sync = () => {
    const p = ai.PROVIDERS[provider.value];
    $('#setup-key').placeholder = p.keyHint || '';
    $('#setup-base-wrap').hidden = provider.value !== 'custom';
    const link = $('#setup-key-link');
    link.href = p.keyUrl || '#';
    link.textContent = p.keyUrl ? p.keyUrl.replace(/^https:\/\//, '') : 'your provider';
    syncWorkspace();
  };
  // Another provider's model and key don't carry over.
  provider.onchange = () => {
    picker.set(provider.value, provider.value === cfg.provider ? cfg.model : '');
    sync();
  };
  sync();
  $('#setup-save').onclick = async () => {
    // Firefox's consent prompt only opens straight from the click.
    const consent = requestAiConsent();
    const status = $('#setup-status');
    const say = (words, more) => tell(status, words, more);
    if (!workspace.field.hidden && !workspace.check()) return workspace.focus();
    const next = {
      provider: provider.value,
      model: picker.value,
      baseUrl: $('#setup-base').value.trim(),
      workspace: workspace.value,
      apiKey: keyNow(),
    };
    if (!(await consent)) return say('JobToFill needs your permission to send this to the AI provider.');
    say('Testing…');
    try {
      // A busy provider can keep it waiting: then it says so.
      await ai.test(next, { onProgress: (p) => p.stage === 'waiting' && say(ai.doing(next, p)) });
    } catch (err) {
      if (err.code !== 'workspace') return say(err.message, err);
      await syncWorkspace();
      say('Not connected yet: see the workspace’s ID above.');
      if (next.workspace) workspace.say(err.message);
      return workspace.focus();
    }
    const { apiKey, ...chosen } = next;
    await store.saveAiSettings(chosen);
    await store.setAiKey(apiKey, next.provider);
    state.config = await store.aiConfig();
    status.textContent = 'Connected.';
    card.hidden = true;
    onDone();
  };
}

/* ------------------------------------------------------------------ job */

/**
 * The job behind the application, from the one finder the whole extension uses (lib/tab-jobs.js findJob: this tab's
 * earlier pages, other tabs, the board's data, the employer's site, history when you allowed it). `ask`: { pasted } an
 * address you gave, { again } a fresh look.
 */
async function findJob(ask = {}) {
  const r = await send({ type: 'jtf:find-job', tabId, ...ask });
  if (!r || r.error) throw new Error((r && r.error) || 'JobToFill couldn’t read this page.');
  const { context, found } = r;
  state.context = context;
  if (context.humanApplication || found.noAi) throw ownWords();
  if (found.usage) counted({ usage: found.usage });
  // Nothing found, or a posting that says little and nothing more about the job: the AI's web search, when it is
  // switched on (else the job card offers it as a button).
  if (!ask.pasted && wanting(found) && !found.searched && state.settings.jobWebSearch && ai.canSearch(state.config))
    await searchOnline(found).catch((err) =>
      found.tried.push({ url: 'web search', outcome: `failed: ${err.message}` }),
    );
  if (!ask.pasted) await newJob(found);
  return found;
}

/**
 * The job found, or given. When its posting isn't the one there was, the letter and CV written from that one are put
 * away, saved, until this one is read: settleJob() then says whether it is the same job. `wrong`: the person said the
 * job was the wrong one, so what was written for it is taken back from this application meanwhile.
 */
async function newJob(job, wrong) {
  const [was, now] = [state.job, job].map((j) => (j && j.posting) || {});
  if (was.url !== now.url || was.description !== now.description) {
    if (state.result || state.cv || state.entry) await putAway();
    if (wrong && state.earlier) await takeBack(state.earlier);
    if (state.cvController) state.cvController.abort();
    state.analysis = null;
  }
  state.job = job;
}

/** The letter and CV here are put away (state.earlier), their last edit saved. */
async function putAway() {
  $('#editor').hidden = true;
  $('#cv-card').hidden = true;
  if (editTimer) {
    clearTimeout(editTimer);
    editTimer = null;
    await afterEdit().catch(() => {});
  }
  await saving.catch(() => {});
  const { analysis, entry, cv } = state;
  state.earlier = { analysis, entry, cv, use: $('#cv-use').checked };
  if (state.letterPdf) URL.revokeObjectURL(state.letterPdf.url);
  Object.assign(state, { result: null, entry: null, letterPdf: null });
  hideCv();
  $('#cv-use').checked = false;
  showPreview('letter');
}

/**
 * A letter used for this application is taken back from it: it was written for another job. (attachedAt 0: no page is
 * given it, background.js applicationHere, until it is used again.)
 */
async function takeBack(earlier) {
  if (!earlier.entry || earlier.attachedAt != null) return;
  const kept = (await store.getLetters()).find((l) => l.id === earlier.entry.id);
  earlier.attachedAt = (kept && kept.attachedAt) || 0;
  await store.saveLetter({ id: earlier.entry.id, attachedAt: 0 }, { existingOnly: true });
}

/** “Operations Analyst at Acme Capital”, for a job as it was read. */
const jobNamed = (a, unnamed) => {
  const name = [a.role, a.company].filter(Boolean).join(' at ');
  return name ? `“${name}”` : unnamed;
};

/**
 * The posting is read: is what was written before for the same job? The same role at the same employer is one (its
 * description given whole, say): the letter is written again in its own entry, and its tailored CV stands. Else the new
 * letter is one of its own, the CV stays with the job it was tailored to, and that is said.
 */
async function settleJob() {
  const { earlier, analysis } = state;
  state.earlier = null;
  $('#cv-note').hidden = true;
  if (!earlier) return;
  const was = earlier.analysis || {};
  const same =
    globalThis.JTF.application.sameFirm(was.company, analysis.company) === true &&
    jobpage.titleSimilarity(was.role, analysis.role, { company: analysis.company }) >= 0.85;
  if (!same) {
    await takeBack(earlier);
    if (!earlier.cv) return;
    $('#cv-note').textContent =
      `Your tailored CV was for ${jobNamed(was, 'another job')}: tailor it again for ${jobNamed(analysis, 'this one')}.` +
      (earlier.use && earlier.attachedAt ? ' The form may still hold the old one.' : '');
    $('#cv-note').hidden = false;
    return;
  }
  state.entry = earlier.entry;
  if (earlier.attachedAt)
    await store.saveLetter({ id: earlier.entry.id, attachedAt: earlier.attachedAt }, { existingOnly: true });
  if (earlier.cv) showTailoredCv(earlier.cv, earlier.use);
  showPreview('letter');
}

const wanting = (job) =>
  !job || !job.posting || job.verdict === 'different' || (!!job.posting.thin && !(job.extra || []).length);

/**
 * The AI's web search for the job (letter.findOnline): with no posting, a page it found that is this job; with a
 * posting that says little, pages about the same programme, read beside it. Each page is read here, from the job
 * site itself; the search's own reading of it stands in only when the site won't load here.
 */
async function searchOnline(found) {
  const context = state.context || {};
  const thinPosting = !!found.posting && found.verdict !== 'different';
  const before = found.posting;
  const r = await L.findOnline(search, { context, posting: thinPosting ? found.posting : null });
  found.searched = true;
  if (!r.pages.length) found.tried.push({ url: 'web search', outcome: 'the web search found nothing about this job' });
  const extra = thinPosting ? [...(found.extra || [])] : [];
  const seen = (text) => {
    const head = String(text).replace(/\s+/g, ' ').slice(0, 300);
    return [found.posting ? found.posting.description : '', ...extra.map((x) => x.text)].some((t) =>
      String(t).replace(/\s+/g, ' ').includes(head),
    );
  };
  for (const page of r.pages) {
    const got = await jobpage.readPage(page.url, context, { fetch: jobpage.safeFetch }).catch(() => null);
    const note = (outcome) => found.tried.push({ url: page.url, outcome: `found by a web search: ${outcome}` });
    if (!found.posting || found.verdict === 'different') {
      // A page that is this job (or, read only by the search, one whose text is a real advert under its title).
      const p =
        (got && got.posting) ||
        (!got && L.words(page.text) >= 120 && !jobpage.thin(page.text)
          ? {
              url: page.url,
              title: page.title,
              company: context.company || '',
              location: context.location || '',
              description: page.text,
              jobIds: [],
              source: 'web-search',
            }
          : null);
      const cmp = p && jobpage.compare(context, p);
      note(cmp ? `${cmp.verdict} (${p.title || 'untitled'})` : got ? 'not a job posting' : 'couldn’t load it');
      // (A law firm's programme page is its posting; another office's posting never is this job's.)
      if (p && cmp.verdict !== 'different' && page.kind !== 'other-office') {
        Object.assign(found, {
          posting: p,
          verdict: cmp.verdict === 'same' ? 'same' : 'unsure',
          reasons: [...cmp.reasons, 'found by a web search'],
          source: page.url,
        });
      }
      continue;
    }
    const text =
      (got && got.posting && !jobpage.thin(got.posting.description) ? got.posting.description : got && got.text) ||
      page.text;
    if (L.words(text) < 80 || seen(text) || extra.length >= 3) {
      note('nothing new');
      continue;
    }
    extra.push({
      url: page.url,
      title: page.title || (got && got.posting && got.posting.title) || page.url,
      text: L.clip(text, 9000),
      kind: 'web',
      reason: page.why || 'found by a web search',
    });
    note(`read (${L.words(text)} words)`);
  }
  if (thinPosting && extra.length) {
    found.extra = extra;
    found.posting = { ...found.posting, thin: true, related: extra };
  }
  if (found.posting === before) return;
  if (util.applicationDisallowsAi(found.posting.description)) throw ownWords();
  // A page the search found is checked as any other before anything is written for it.
  if (found.verdict === 'unsure') {
    const second = await L.sameJob(chat, context, found.posting).catch(() => null);
    if (second && second.confidence >= 0.7) found.verdict = second.same ? 'likely' : 'different';
    if (second) found.reasons.push(`AI check: ${second.reason || (second.same ? 'same job' : 'different job')}`);
  }
  found.quality = jobpage.completeness(found.posting.description);
  found.fits = ['same', 'likely'].includes(found.verdict);
}

/** A job the AI may call "not a posting" but that is one: the job board's own data for this job, or the person's paste. */
function trustedPosting(job) {
  if (!job || !job.posting) return false;
  if (job.verdict === 'pasted' && job.posting.source !== 'page-text') return true;
  return ['same', 'likely'].includes(job.verdict) && !['page-text', 'web-search'].includes(job.posting.source || '');
}

const VERDICTS = {
  same: ['ok', 'Same job'],
  likely: ['ok', 'Very likely the same job'],
  unsure: ['warn', 'Couldn’t confirm it’s the same job'],
  different: ['bad', 'Looks like a different job'],
  pasted: ['ok', 'Your description'],
};

function renderJob() {
  const job = state.job;
  const body = $('#job-body');
  const verdict = $('#job-verdict');
  // History and the AI's web search, offered for a job not found or one whose posting says little (and nothing more
  // was found): history may hold the job's page, or the employer's own page about the programme.
  const more = wanting(job);
  $('#job-history').hidden = !more || !!state.settings.searchHistory;
  $('#job-change').hidden = !job || !job.posting;
  $('#job-web').hidden = tabId == null || !more || !!(job && job.searched) || !ai.canSearch(state.config || {});
  if (!job || !job.posting) {
    verdict.hidden = true;
    body.replaceChildren(
      el('p', {
        textContent:
          tabId == null
            ? 'Paste the job’s web address or its whole description below, and JobToFill writes a letter for it.'
            : 'JobToFill couldn’t find the description for this job. Paste its web address or the description itself, or open the job’s page and try again from there.',
      }),
    );
    $('#job-manual').hidden = false;
  } else {
    const p = job.posting;
    const [cls, label] = VERDICTS[job.verdict] || VERDICTS.unsure;
    verdict.hidden = false;
    verdict.className = 'pill ' + cls;
    verdict.textContent = label;
    const host = (() => {
      try {
        return new URL(job.source || p.url).hostname;
      } catch (err) {
        return '';
      }
    })();
    // replaceChildren writes a null as the text "null": only the parts there are go in.
    body.replaceChildren(
      ...[
        el('div', {
          className: 'job-title',
          textContent: p.title || (state.context && state.context.title) || 'Untitled job',
        }),
        el('div', { className: 'job-meta', textContent: [p.company, p.location].filter(Boolean).join(' · ') }),
        job.reasons && job.reasons.length
          ? el(
              'ul',
              { className: 'reasons' },
              job.reasons.map((r) => el('li', { textContent: r })),
            )
          : null,
        host
          ? el(
              'p',
              { className: 'small muted' },
              'From ',
              el('a', { href: job.source || p.url, target: '_blank', rel: 'noopener', textContent: host }),
              ` · ${L.words(p.description)} words · ${wholeness(job)}`,
            )
          : null,
        el('div', { className: 'job-desc', textContent: p.description }),
        p.thin ? moreAboutJob(job) : null,
      ].filter(Boolean),
    );
  }
  const tried = (job && job.tried) || [];
  $('#job-tried').hidden = !tried.length;
  $('#job-tried-list').replaceChildren(...tried.map((t) => el('li', { textContent: `${t.url} — ${t.outcome}` })));
}

/** How whole the description is, in words ("the whole description"). */
const wholeness = (job) =>
  ({ full: 'the whole description', partial: 'part of the description', thin: 'says little about the work' })[
    job.quality || jobpage.completeness(job.posting.description)
  ] || 'not a description';

/** For a posting that says little about the work: what else was read about the job, or that nothing was. */
function moreAboutJob(job) {
  const extra = job.extra || [];
  const n = L.words(job.posting.description);
  if (!extra.length)
    return el('p', {
      className: 'small warn-text',
      textContent: `The posting says little about the work (${n} words), and nothing more about it was found, so the letter can only draw on what it says.`,
    });
  const host = (url) => {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch (err) {
      return '';
    }
  };
  return el(
    'div',
    { className: 'job-more' },
    el('p', {
      className: 'small',
      textContent: `The posting says little about the work (${n} words), so the letter also draws on:`,
    }),
    el(
      'ul',
      { className: 'reasons' },
      extra.map((x) =>
        el(
          'li',
          {},
          el('a', { href: x.url, target: '_blank', rel: 'noopener', textContent: x.title || host(x.url) }),
          ` · ${host(x.url)} · ${L.words(x.text)} words: ${x.reason}`,
        ),
      ),
    ),
  );
}

/** Say what's wrong with what was pasted, under the box (not in a dialog that hides the page). */
function manualError(message) {
  $('#job-manual-error').textContent = message || '';
  $('#job-manual-error').hidden = !message;
  if (message) $('#job-manual-text').focus();
}

async function useManual() {
  const text = $('#job-manual-text').value.trim();
  manualError('');
  if (!text) return manualError('Paste the job’s web address or its description first.');
  const context = state.context || { url: '', title: '', company: '' };
  let job;
  if (/^https?:\/\/\S+$/.test(text)) {
    job = tabId == null ? await readAddress(context, text) : await findJob({ pasted: text });
    if (!job.posting)
      return manualError('JobToFill couldn’t read a job description from that address. Paste the description instead.');
  } else {
    if (L.words(text) < 60)
      return manualError('That’s too short to be a job description (under 60 words). Paste the whole thing.');
    job = {
      posting: {
        url: context.url,
        title: context.title,
        company: context.company,
        location: context.location,
        description: text,
        source: 'pasted',
      },
      verdict: 'pasted',
      reasons: ['pasted by you'],
      tried: [],
      quality: jobpage.completeness(text),
      fits: true,
    };
  }
  // (Quick apply, waiting for this, goes on with it by itself.)
  if (!state.pasted && state.controller) state.controller.abort();
  await newJob(job, true);
  $('#job-manual').hidden = true;
  renderJob();
  if (state.pasted) return state.pasted(true);
  run('cv');
}

/** The job at an address you gave, for a letter with no application tab. */
async function readAddress(context, url) {
  const found = await jobpage.find(
    { ...context, links: [{ url, text: 'pasted' }], pasted: url },
    { fetch: jobpage.safeFetch, now: Date.now() },
  );
  return found.posting ? { ...found, verdict: 'pasted', reasons: ['you chose this page'], source: url } : found;
}

/* -------------------------------------------------------------------- CV */

/** The text of the stored resume, read once per file and cached with the cover letter material. */
async function readCv() {
  // The pasted LaTeX master (Settings › Cover letters & AI) is cleaner than text scraped from a PDF.
  const master = state.kit.cvMaster && state.kit.cvMaster.sections && state.kit.cvMaster.sections.length;
  if (master) return { text: L.cvText(state.kit.cvMaster), note: '' };
  const doc = await store.getDoc(state.profile.id, 'resume');
  if (!doc) return { text: '', note: 'No CV uploaded (Settings › Resume & files), so the letter uses your profile.' };
  if (state.kit.cv && state.kit.cv.updatedAt === doc.updatedAt && state.kit.cv.name === doc.name)
    return { text: state.kit.cv.text || '', note: state.kit.cv.error || '' };
  try {
    const out = await doctext.fromDataUrl(doc.dataUrl, { type: doc.type, name: doc.name });
    state.kit = await store.saveKit(state.profile.id, {
      cv: { name: doc.name, updatedAt: doc.updatedAt, text: out.text },
    });
    return { text: out.text, note: '' };
  } catch (err) {
    const error = `Couldn’t read ${doc.name}: ${err.message}`;
    state.kit = await store.saveKit(state.profile.id, {
      cv: { name: doc.name, updatedAt: doc.updatedAt, text: '', error },
    });
    return { text: '', note: error };
  }
}

/* ------------------------------------------------------------------ PDF */

let fontsPromise = null;
function fonts() {
  if (!fontsPromise)
    fontsPromise = pdfdoc.loadFonts(async (path) => {
      const res = await fetch(api.runtime.getURL('fonts/' + path));
      if (!res.ok) throw new Error(`Missing font ${path}`);
      return new Uint8Array(await res.arrayBuffer());
    });
  return fontsPromise;
}

const letterForPdf = () => L.pdfInput(state.result);

/** The letter as its PDF lays it out, to tell whether a PDF was made from the text as it is now. */
const letterSource = () => JSON.stringify(letterForPdf());

async function buildLetterPdf(result) {
  // What is laid out is the letter at this moment: an edit made while it renders makes this PDF out of date.
  const letter = L.pdfInput(result);
  const source = JSON.stringify(letter);
  const out = await pdfdoc.coverLetter(letter, {
    fonts: await fonts(),
    paper: state.kit.paper || 'a4',
    fit: true,
  });
  return { ...out, source };
}

function presentLetterPdf(out) {
  if (state.letterPdf && state.letterPdf.url) URL.revokeObjectURL(state.letterPdf.url);
  state.letterPdf = {
    ...out,
    url: URL.createObjectURL(new Blob([out.bytes], { type: 'application/pdf' })),
  };
  if (state.showing === 'letter') showPreview('letter');
  return state.letterPdf;
}

async function renderLetterPdf() {
  const out = await buildLetterPdf(state.result);
  return out.source === letterSource() ? presentLetterPdf(out) : state.letterPdf;
}

function showPreview(which) {
  state.showing = which;
  const doc = which === 'cv' ? state.cv && state.cv.pdf : state.letterPdf;
  $('#tab-letter').setAttribute('aria-selected', String(which === 'letter'));
  $('#tab-cv').setAttribute('aria-selected', String(which === 'cv'));
  const frame = $('#preview');
  $('#preview-empty').hidden = !!doc;
  frame.hidden = !doc;
  $('#open-pdf').hidden = !doc;
  if (doc) {
    frame.src = doc.url + '#toolbar=0&view=FitH';
    $('#open-pdf').href = doc.url;
  }
}

/* --------------------------------------------------------------- editor */

function fillEditor() {
  const { letter } = state.result;
  $('#salutation').value = letter.salutation;
  $('#body').value = letter.paragraphs.join('\n\n');
  $('#closing').value = letter.closing;
  keepWhy();
  $('#editor').hidden = false;
  $('#cv-card').hidden = false;
  renderChecks();
}

/** What the letter rests on, noted as it is written, before an edit moves its paragraphs (null: nothing was named). */
function keepWhy() {
  const { result } = state;
  if (result.why === undefined) result.why = whyOf(result.letter, result.check.unfound);
  return result.why;
}

/** What each paragraph rests on, as the letter stands now. */
function renderWhy(now) {
  const panel = $('#why');
  panel.hidden = !keepWhy();
  if (panel.hidden) return;
  const doubts = whyDoubts(now).length;
  $('summary', panel).textContent = `What each paragraph rests on${doubts ? `: ${doubts} to check` : ''}`;
  $('#why-body').replaceChildren(letterWhy(now, showParagraph));
  markParagraph();
}

/** The paragraphs in the letter's box, each with where it starts and ends there. */
const paragraphsIn = (text) =>
  [...text.matchAll(/\S[^]*?(?=\n\s*\n|$)/g)].map((m) => ({ start: m.index, end: m.index + m[0].length }));

/** Paragraph `i` selected in the letter's box, and in view. */
function showParagraph(i) {
  const box = $('#body');
  const at = paragraphsIn(box.value)[i];
  if (!at) return;
  box.focus();
  box.setSelectionRange(at.start, at.end);
  markParagraph();
}

/** The paragraph being read or written is marked in the list of what each rests on. */
function markParagraph() {
  const box = $('#body');
  const here = document.activeElement === box ? box.selectionStart : -1;
  const at = paragraphsIn(box.value).findLastIndex((p) => p.start <= here);
  $('#why-body')
    .querySelectorAll('li')
    .forEach((li, i) => li.classList.toggle('here', i === at));
}

function checkContext() {
  const { profile, kit, cvText, analysis, job, result } = state;
  return L.letterContext({ profile, kit, cvText, analysis, posting: job.posting }, result.options);
}

function renderChecks() {
  const check = L.checkLetter(state.result.letter, checkContext());
  // Claims the fact audit doubted stay listed until the text they quote is edited away.
  const body = state.result.letter.paragraphs.join(' ');
  const doubts = (state.result.check.unsupported || []).filter((c) => body.includes(c.quote.slice(0, 40)));
  const now = whyNow(keepWhy(), state.result.letter.paragraphs);
  const items = [
    ...check.errors.map((t) => ['bad', t]),
    ...(state.result.check.auditFailure ? [['warn', state.result.check.auditFailure]] : []),
    ...doubts.map((c) => ['warn', `Check this is true: “${c.quote}” (${c.problem})`]),
    ...whyDoubts(now).map((m) => ['warn', `Check paragraph ${m.paragraph} is true: ${L.missingSaid(m)}.`]),
    ...check.warnings.map((t) => ['warn', t]),
  ];
  if (!check.errors.length) {
    items.unshift(['ok', 'The local checks passed. Review the details before sending.']);
    items.unshift([
      'ok',
      `Written for ${state.analysis.company || 'this company'}${state.analysis.role ? `, ${state.analysis.role}` : ''}.`,
    ]);
  }
  if (state.letterPdf)
    items.push(
      state.letterPdf.overflow
        ? ['bad', 'Runs over one page: cut a few sentences.']
        : [
            'ok',
            `Fits on one page${state.letterPdf.fontSize && state.letterPdf.fontSize < 11 ? ` (at ${state.letterPdf.fontSize} pt)` : ''}.`,
          ],
    );
  $('#checks').replaceChildren(...items.map(([cls, text]) => el('li', { className: cls, textContent: text })));
  $('#words').textContent = `${check.words} words`;
  renderWhy(now);
}

let editTimer = null;

/** An edit's PDF laid out, the checks run again, and the letter saved. */
async function afterEdit() {
  await renderLetterPdf();
  renderChecks();
  await saveEntry();
}

function onEdit() {
  if (!$('#stop').hidden) {
    // The person kept editing after asking for a rewrite. Their newer text wins.
    $('#stop').click();
    $('#use-status').textContent = 'Rewrite stopped to keep your edits.';
  }
  const letter = state.result.letter;
  letter.salutation = $('#salutation').value.trim();
  letter.closing = $('#closing').value.trim();
  letter.paragraphs = $('#body')
    .value.split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean);
  clearTimeout(editTimer);
  editTimer = setTimeout(() => {
    editTimer = null;
    afterEdit().catch(() => {});
  }, 500);
}

/** Another tab brought forward (the application, to press Fill): an edit still waiting is saved now. */
function onHidden() {
  if (document.visibilityState !== 'hidden' || !editTimer) return;
  clearTimeout(editTimer);
  editTimer = null;
  afterEdit().catch(() => {});
}

// Keep a last keystroke as a patch to this letter only. Rebuild the PDF from the
// saved text on demand instead of copying the entire library out of a closing tab.
function flushOnHide() {
  if (!state.result || !state.entry || letterSource() === savedSource) return;
  store.keepOnClose({
    letter: {
      id: state.entry.id,
      letter: state.result.letter,
      text: L.asText(state.result),
      pdfStale: true,
    },
  });
}

/* ---------------------------------------------------------------- saving */

let saving = Promise.resolve();
let savedSource = null;

/**
 * Save the letter (and `extra`, such as the CV) for this application. One save at a time: the CV, tailored beside
 * the letter, may finish while the letter's first save is under way, and must land in the same entry.
 */
function saveEntry(extra) {
  saving = saving.catch(() => {}).then(() => writeEntry(extra));
  return saving;
}

/** The day the job's form closes: as its posting says, else Trackr's list (one gone by was last year's); or ''. */
function closingDay() {
  const { posting, hint } = state.job;
  const listed = (hint && hint.deadline) || '';
  return posting.closes || (Date.parse(`${listed}T23:59`) >= Date.now() ? listed : '');
}

/** The job as a saved letter keeps it: whose it is, and where its description was read. */
function jobSaved() {
  const { posting, source, quality } = state.job;
  return {
    url: posting.url,
    title: posting.title,
    company: state.analysis.company || posting.company,
    location: posting.location,
    closes: closingDay(),
    source: { url: source || posting.url, title: posting.title, words: L.words(posting.description), quality },
  };
}

/** A PDF as a letter's entry keeps it, under the name it is uploaded with. */
const pdfFile = (kind, bytes) => ({
  name: fileName(kind),
  type: 'application/pdf',
  size: bytes.length,
  dataUrl: util.dataUrl(bytes, 'application/pdf'),
});

/**
 * The entry for the letter as it is now (a copy: an edit made while it is saved isn't half in it). `pdfStale`: the
 * PDF laid out last was of an earlier text (an edit still waiting for its layout), or there is none.
 */
function entryNow(extra) {
  const pdf = state.letterPdf;
  const posting = state.job.posting;
  const source = letterSource();
  return {
    ...(state.entry ? { id: state.entry.id } : {}),
    profileId: state.profile.id,
    url: (state.context && state.context.url) || posting.url,
    host: state.context && state.context.host,
    jobIds: [...new Set([...((state.context && state.context.jobIds) || []), ...(posting.jobIds || [])])],
    posting: jobSaved(),
    letter: structuredClone(state.result.letter),
    header: state.result.header,
    options: state.result.options,
    analysis: state.analysis,
    unsupported: state.result.check.unsupported || [],
    auditFailure: state.result.check.auditFailure || '',
    why: keepWhy(),
    text: L.asText(state.result),
    pdf: pdf ? pdfFile('letter', pdf.bytes) : null,
    pdfStale: !pdf || pdf.source !== source,
    source,
    ...extra,
  };
}

async function writeEntry(extra) {
  const { source, ...entry } = entryNow(extra);
  const saved = await store.saveLetter(entry, { existingOnly: !!state.entry });
  if (!saved) throw new Error('That letter was deleted. Download your edits before closing Studio.');
  state.entry = saved;
  savedSource = source;
  return state.entry;
}

/** Does the tab still show this application (same site; no other job's ID in the address)? */
async function stillSameJob(url) {
  const context = state.context;
  if (!context || !context.url || !url) return true;
  return globalThis.JTF.application.compatible(
    {
      url: context.url,
      posting: state.job?.posting,
      jobIds: [...(context.jobIds || []), ...(state.job?.posting?.jobIds || [])],
    },
    url,
  );
}

async function useForApplication() {
  const status = $('#use-status');
  if (tabId == null) {
    status.textContent = 'Saved. Download it to upload by hand.';
    return;
  }
  // The tab may have moved on to another job since the letter was written.
  const tab = await api.tabs.get(tabId).catch(() => null);
  if (!tab) {
    status.textContent = 'The application tab is closed. Download the PDF to upload it by hand.';
    return;
  }
  const different = !(await stillSameJob(tab.url));
  if (
    different &&
    !confirm(
      `That tab now shows ${tab.url}\n\nAttach the letter for ${state.analysis.company || 'this job'} there anyway?`,
    )
  ) {
    status.textContent = 'Not attached: the tab shows a different page.';
    return;
  }
  status.textContent = 'Attaching…';
  clearTimeout(editTimer);
  editTimer = null;
  await renderLetterPdf();
  await saveEntry(cvExtra());
  const r = await send({
    type: 'jtf:attach',
    tabId,
    letterId: state.entry.id,
    confirmedUrl: different ? tab.url : null,
  });
  if (r && r.error) status.textContent = `Draft saved. ${r.error}`;
  else if (r && r.filled)
    status.textContent = `Attached to the form (${r.filled} field${r.filled === 1 ? '' : 's'}). It will be used on the next steps too.`;
  else
    status.textContent =
      'Saved for this application: it goes in as soon as the form asks for a cover letter (when you click Fill).';
}

/* ------------------------------------------------------------------- CV */

/** The tailored CV as the letter's entry keeps it, and whether it goes in. With none here, nothing is said of either. */
const cvExtra = (use = $('#cv-use').checked) =>
  state.cv ? { useCv: use, cv: state.cv.file, cvAt: state.cv.at, cvChanges: state.cv.changes } : {};

/**
 * Tailor the CV to the analysed job and lay it out: no buttons, no page updates, so "Quick apply" can
 * call it too. Uses the master CV (Settings › Cover letters & AI) when there is one, else the text of the
 * uploaded file. Returns { result, pdf, tex, file, changes, at }: result is letter.tailor()'s { cv, check, before, after },
 * pdf is pdfdoc.cv()'s { bytes, pages, overflow, ... }, tex the same CV as a LaTeX file, file the PDF as it is saved.
 */
async function buildTailoredCv({ instructions = '', signal } = {}) {
  const master = state.kit.cvMaster && state.kit.cvMaster.sections && state.kit.cvMaster.sections.length;
  if (!master && !state.cvText)
    throw new Error(
      'JobToFill needs your CV to tailor it: paste it as LaTeX in Settings › Cover letters & AI, or add the file in Settings › Resume & files.',
    );
  const result = await L.tailor(
    chat,
    { profile: state.profile, kit: state.kit, cvText: state.cvText, analysis: state.analysis, instructions },
    { signal },
  );
  const pdf = await pdfdoc.cv(result.cv, { fonts: await fonts(), paper: state.kit.paper || 'a4', fit: true });
  signal?.throwIfAborted();
  return {
    result,
    pdf,
    tex: cvtex.render(result.cv),
    file: pdfFile('cv', pdf.bytes),
    changes: result.cv.changes,
    at: Date.now(),
  };
}

/** Hold back questionable edits until someone reviews them, including a CV that lost most of its text. */
function reviewReason(check) {
  return check.errors[0] || (check.incomplete ? check.warnings[0] : '');
}

/** "Added from Your story: Trading engine, in place of OutlierDetector.", as a check line, when it brought one in. */
function storyLines(fromStory) {
  const { added = [], dropped = [] } = fromStory || {};
  if (!added.length) return [];
  const list = (xs) => xs.map((x) => `“${x}”`).join(' and ');
  return [['ok', `Added from Your story: ${list(added)}${dropped.length ? `, in place of ${list(dropped)}` : ''}.`]];
}

/** The CV saved with a letter, as this page keeps one. What its checks said isn't kept; its changes are. */
function savedCv({ cv, cvChanges = [], cvAt, createdAt }) {
  const bin = atob(cv.dataUrl.split(',')[1]);
  return {
    result: null,
    pdf: { bytes: Uint8Array.from(bin, (c) => c.charCodeAt(0)) },
    tex: '',
    file: cv,
    changes: cvChanges,
    at: cvAt || createdAt,
  };
}

/** Keep a CV as the current one and show it, with what is known of it; `use`: the tick of its box, when it had one. */
function showTailoredCv(cv, use) {
  hideCv();
  const url = URL.createObjectURL(new Blob([cv.pdf.bytes], { type: 'application/pdf' }));
  state.cv = { ...cv, pdf: { ...cv.pdf, url } };
  if (use != null) $('#cv-use').checked = use;
  if (cv.result) showCvResult(cv);
  else {
    $('#cv-keywords').textContent = 'The CV you tailored for this job. Tailor it again to have it checked anew.';
    $('#cv-checks').replaceChildren();
    showCvChanges(cv.changes.map((what) => ({ what })));
  }
  for (const id of ['#cv-result', '#cv-use-wrap', '#cv-download', '#tab-cv']) $(id).hidden = false;
  $('#cv-download-tex').hidden = !cv.tex;
  $('#cv-make').textContent = 'Tailor again';
  showPreview('cv');
}

/** No tailored CV here. */
function hideCv() {
  if (state.cv && state.cv.pdf.url) URL.revokeObjectURL(state.cv.pdf.url);
  state.cv = null;
  for (const id of ['result', 'use-wrap', 'download', 'download-tex', 'coverage', 'needs', 'review', 'note'])
    $(`#cv-${id}`).hidden = true;
  $('#tab-cv').hidden = true;
  $('#cv-make').textContent = 'Tailor my CV';
}

function showCvChanges(changes) {
  const changed = cvChanges(changes);
  $('#cv-changes-title').textContent = changed.title;
  $('#cv-changes').replaceChildren(...changed.body);
}

/** What tailoring it came to: keywords, checks, what they want beside where it says so, and the changes. */
function showCvResult({ result, pdf }) {
  const { before, after, check } = result;
  $('#cv-coverage').hidden = false;
  $('#cv-coverage').className = reviewReason(check) ? 'pill warn' : 'pill ok';
  $('#cv-coverage').textContent =
    `Keywords: ${before.matched.length} → ${after.matched.length} of ${after.matched.length + after.missing.length}`;
  $('#cv-keywords').textContent = after.missing.length
    ? `This draft doesn’t include ${after.missing.slice(0, 12).join(', ')}. Add a term only if your experience supports it.`
    : after.matched.length
      ? 'This draft includes all the keywords identified in the posting.'
      : 'No keywords were identified in this posting.';
  $('#cv-checks').replaceChildren(
    ...[
      ...(check.errors.length
        ? check.errors.map((t) => ['bad', t])
        : check.incomplete
          ? []
          : [['ok', 'The automated checks found no discrepancies. Read each change before using this CV.']]),
      ...storyLines(result.fromStory),
      ...check.warnings.map((t) => ['warn', t]),
      ...(result.restored && result.restored.length ? result.restored.map((t) => ['warn', t]) : []),
      [pdf.overflow || pdf.pages > 1 ? 'warn' : 'ok', pdf.pages > 1 ? `${pdf.pages} pages.` : 'One page.'],
    ].map(([cls, text]) => el('li', { className: cls, textContent: text })),
  );
  const needs = cvNeeds(result);
  $('#cv-needs').hidden = !needs;
  if (needs) {
    $('#cv-needs summary').textContent = needs.title;
    $('#cv-needs-body').replaceChildren(...needs.body);
  }
  showCvChanges(result.changes || []);
  reviewCv(result.cv).catch(() => {});
}

/**
 * The tailored CV checked as its PDF is set (lib/cvcheck.js): what to fix goes into the CV's checks (a bullet ending on
 * one word, a CV squeezed to fit, a degree without grades), and the whole check, page thumbnail and all, below them.
 */
async function reviewCv(cv) {
  const result = cvcheck.check(cv, { fonts: await fonts(), paper: state.kit.paper || 'a4', now: Date.now() });
  // A CV tailored again meanwhile has its own check.
  if (state.cv?.result?.cv !== cv) return;
  const list = $('#cv-checks');
  for (const li of list.querySelectorAll('li.review')) li.remove();
  for (const f of result.findings.filter((x) => x.severity === 'warn'))
    list.append(el('li', { className: 'warn review', textContent: `${f.text} ${f.fix}` }));
  $('#cv-review').hidden = false;
  $('#cv-review').querySelector('summary').textContent = `Page and wording check: ${cvHeadline(result)}`;
  $('#cv-review-body').replaceChildren(cvReport(result));
}

/** "Tailor my CV": on its own controller, so it can run while the letter is still being written. */
async function tailorCv() {
  const button = $('#cv-make');
  button.disabled = true;
  button.textContent = 'Tailoring…';
  $('#cv-error').hidden = true;
  if (state.cvController) state.cvController.abort();
  state.cvController = new AbortController();
  const signal = state.cvController.signal;
  const analysis = state.analysis;
  try {
    await freshen();
    const built = await buildTailoredCv({ instructions: $('#instructions').value, signal });
    if (signal.aborted || analysis !== state.analysis) return;
    showTailoredCv(built, $('#cv-use').checked && !reviewReason(built.result.check));
    // Not written yet? The letter's own save takes the CV with it.
    if (state.result) await saveEntry(cvExtra());
  } catch (err) {
    if (err.name !== 'AbortError') {
      tell($('#cv-error'), err.message, { url: err.url });
      $('#cv-error').hidden = false;
    }
  } finally {
    button.disabled = false;
    button.textContent = state.cv ? 'Tailor again' : 'Tailor my CV';
  }
}

/* ------------------------------------------------------- before it is begun */

/**
 * You applied to this already, or it has closed (lib/before.js): asked before a letter is written and paid for. → true to
 * go on. (Quick apply has asked on the page.)
 */
async function askedFirst(jobNote) {
  const r = await send({ type: 'jtf:before-ask', tabId }).catch(() => null);
  if (!r || !r.ask) {
    drawBefore($('#before'), null);
    return true;
  }
  jobNote('Nothing is written yet.');
  return new Promise((resolve) => {
    const press = async (id) => {
      const said = await send({ type: 'jtf:before-answer', tabId, press: id }).catch(() => null);
      if (said && said.waiting) return;
      // (Answered in the popup or on the page meanwhile: looked at afresh, with that answer known.)
      if (said && !said.ok) {
        jobNote('Looking at the application…');
        return resolve(askedFirst(jobNote));
      }
      drawBefore($('#before'), said && said.said ? { text: said.said } : null);
      resolve(!said || said.go);
    };
    drawBefore($('#before'), r.ask, press, { loud: true });
  });
}

/* ------------------------------------------------------ earlier letters */

/** What this profile already wrote for the same job (same page, job ID or posting), newest first. */
async function writtenBefore() {
  const ids = new Set([...((state.context && state.context.jobIds) || []), ...(state.job.posting.jobIds || [])]);
  const postingUrl = state.job.posting.url;
  // The same application address isn't enough: some sites use one address for every job.
  const title = util.normalize(state.job.posting.title || '');
  const sameTitle = (l) => !!title && !!l.posting && util.normalize(l.posting.title || '') === title;
  return (await store.getLetters()).filter(
    (l) =>
      l.profileId === state.profile.id &&
      l.analysis &&
      ((state.context && l.url === state.context.url && sameTitle(l)) ||
        (postingUrl && l.posting && l.posting.url === postingUrl) ||
        (l.jobIds || []).some((id) => id && id.length >= 4 && ids.has(id))),
  );
}

/** Ask with buttons in the progress card; resolves true to reuse the earlier letter. */
function offerPrevious(previous) {
  return new Promise((resolve) => {
    const when = new Date(previous.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const box = el(
      'div',
      { className: 'row', id: 'previous' },
      el('span', { textContent: `You wrote a letter for this job on ${when}.` }),
      el('button', {
        type: 'button',
        className: 'primary small',
        textContent: 'Open it',
        onclick: () => (box.remove(), resolve(true)),
      }),
      el('button', {
        type: 'button',
        className: 'small',
        textContent: 'Write a new one',
        onclick: () => (box.remove(), resolve(false)),
      }),
    );
    $('#progress-card').append(box);
  });
}

/** A letter written before, as it was left, with the CV tailored beside it and whether that goes in. */
async function reopen(previous) {
  state.analysis = previous.analysis;
  await settleJob();
  state.entry = previous;
  state.result = {
    letter: previous.letter,
    header: previous.header,
    options: previous.options || { minWords: 280, maxWords: 400 },
    check: { errors: [], warnings: [], unsupported: previous.unsupported || [], auditFailure: previous.auditFailure },
    // (A letter saved before this was kept: only as its paragraphs still stand.)
    why: previous.why || whyOf(previous.letter),
  };
  state.kit = await store.getKit(state.profile.id);
  state.cvText = (await readCv()).text;
  for (const id of ['cv', 'analyse', 'write', 'check']) step(id, 'done', id === 'write' ? 'your earlier letter' : '');
  savedSource = letterSource();
  await renderLetterPdf();
  // Closed straight after an edit last time: its PDF is laid out from the text now, and kept.
  if (previous.pdfStale) await saveEntry();
  step('pdf', 'done', 'one page');
  if (previous.cv) showTailoredCv(savedCv(previous), !!previous.useCv);
  showPreview('letter');
  fillEditor();
  $('#stop').hidden = true;
}

/* ---------------------------------------------------------- eligibility */

async function checkEligibility(signal) {
  const list = $('#job-fit');
  list.hidden = true;
  try {
    const issues = await L.eligibility(chat, state.analysis, state.profile, state.kit, state.cvText, { signal });
    if (signal.aborted) return;
    const lang = L.postingLanguage(state.job.posting.description);
    const notes = L.LANG_NAMES[lang]
      ? [
          el('li', {
            className: 'warn',
            textContent: `This posting is in ${L.LANG_NAMES[lang]}. The letter is in English; check the employer accepts English applications.`,
          }),
        ]
      : [];
    list.replaceChildren(
      ...notes,
      ...(issues.length
        ? issues.map((i) =>
            el('li', { className: 'warn', textContent: `Check you can apply: ${i.requirement}. ${i.detail}` }),
          )
        : state.analysis.eligibility.length
          ? [el('li', { className: 'ok', textContent: 'You meet the requirements on who can apply.' })]
          : []),
    );
    list.hidden = !list.children.length;
  } catch (err) {
    /* advice only: the letter doesn't depend on it */
  }
}

/** The job found here also answers the application's questions (AI answers when filling the same tab). */
function shareJob() {
  if (tabId == null || !state.context || !state.job || !state.job.posting) return;
  const p = state.job.posting;
  const a = state.analysis || {};
  let host = state.context.host || '';
  try {
    host = host || new URL(state.context.url).hostname;
  } catch (err) {
    /* no address */
  }
  store
    .setTabJob(tabId, {
      profileId: state.profile.id,
      host,
      url: state.context.url,
      found: state.job,
      job: {
        company: a.company || p.company || '',
        title: a.role || p.title || '',
        location: a.location || p.location || '',
        url: p.url || state.context.url,
        closes: closingDay(),
        description: p.description || '',
        summary: a.summary || '',
        source: { ...jobSaved().source, verdict: state.job.verdict },
        // What the job wants, as the letter was written for it (letter.analyse()).
        brief: state.analysis || null,
      },
    })
    .catch(() => {});
}

/* ------------------------------------------------------------- pipeline */

async function run(from = 'job', again = false) {
  if (state.controller) state.controller.abort();
  state.controller = new AbortController();
  const signal = state.controller.signal;
  resetSteps(from);
  $('#stop').hidden = false;
  state.at = from;
  // Later steps reuse what earlier runs found: "Rewrite" starts at the writing step.
  const ORDER = ['job', 'cv', 'analyse', 'write', 'pdf'];
  const at = (id) => ORDER.indexOf(id) >= ORDER.indexOf(from);
  try {
    await freshen();
    if (at('job')) {
      step('job', 'active');
      const found = await findJob({ again });
      if (!found.posting && navigator.onLine === false) throw new Error(OFFLINE);
      renderJob();
      if (!found.posting || found.verdict === 'different') {
        step('job', 'warn', found.posting ? 'that page looks like a different job' : 'not found');
        $('#stop').hidden = true;
        $('#job-manual').hidden = false;
        return;
      }
      step(
        'job',
        found.verdict === 'unsure' ? 'warn' : 'done',
        VERDICTS[found.verdict] ? VERDICTS[found.verdict][1] : '',
      );
      // Already wrote one for this job? Offer it (with any edits) instead of paying for a new one.
      const before = await writtenBefore();
      const previous = before.find((l) => l.letter);
      if (previous && (await offerPrevious(previous))) {
        await reopen(previous);
        return;
      }
      // A new letter beside the CV tailored for it already, once the posting says it is the same job.
      const tailored = before.find((l) => l.cv);
      if (tailored && !state.earlier)
        state.earlier = { analysis: tailored.analysis, cv: savedCv(tailored), use: !!tailored.useCv };
    }
    if (signal.aborted) return;

    if (at('cv')) {
      state.at = 'cv';
      step('cv', 'active');
      state.kit = await store.getKit(state.profile.id);
      const cv = await readCv();
      state.cvText = cv.text;
      step('cv', cv.text ? 'done' : 'warn', cv.text ? `${L.words(cv.text)} words` : cv.note);
      if (!L.fullName(state.profile))
        throw new Error('Add your name in Settings › Personal & contact first: it goes at the top of the letter.');
      if (!L.hasSubstance(state.profile, state.kit, state.cvText))
        throw new Error(
          'There isn’t enough about you to write from yet. Upload your CV (Settings › Resume & files) or fill in Settings › Your story.',
        );
    }
    if (signal.aborted) return;

    if (at('analyse')) {
      state.at = 'analyse';
      step('analyse', 'active');
      const analysis = await L.analyse(chat, state.job.posting, state.context, { signal });
      if (signal.aborted) return;
      // The job board's own posting for this job is one, however little it says (3i's "Intern, London" is three
      // sentences about the firm): the model's doubt is for text read off a page.
      if (!analysis.isPosting && trustedPosting(state.job)) analysis.isPosting = true;
      // The page the finder settled on may not be a job description at all (a privacy notice, a job list).
      if (!analysis.isPosting) {
        step('analyse', 'warn', 'that page isn’t a job description');
        $('#job-manual').hidden = false;
        throw new Error(
          'The text JobToFill found doesn’t read like a job description (it may be a privacy notice or a list of jobs). Paste the job’s address or its description above.',
        );
      }
      state.analysis = analysis;
      step('analyse', 'done', [analysis.role, analysis.company].filter(Boolean).join(' at '));
      await settleJob();
      if (signal.aborted) return;
      shareJob();
      // Runs alongside the writing: does the person meet the hard requirements?
      checkEligibility(signal);
      // The CV needs only the job's analysis, so it can be tailored while the letter is written.
      $('#cv-card').hidden = false;
    }

    const input = {
      profile: state.profile,
      kit: state.kit,
      cvText: state.cvText,
      posting: state.job.posting,
      analysis: state.analysis,
      context: state.context,
      instructions: $('#instructions').value,
    };
    // Keep the previous letter editable until this entire rewrite, including any shortening, is ready.
    let { result } = state;
    if (at('write') || !result) {
      state.at = 'write';
      step('write', 'active');
      result = await writeLetter(input, signal);
      if (signal.aborted) return;
    }

    state.at = 'pdf';
    step('pdf', 'active');
    let pdf = await buildLetterPdf(result);
    if (signal.aborted) return;
    // A letter that couldn't be shortened is written and checked all the same: it is shown, and saved, as it is.
    let tooLong = null;
    if (pdf.overflow) {
      step('pdf', 'active', 'too long for one page, shortening');
      try {
        const shorter = await L.shorten(chat, input, result, 60, { signal });
        // (What it rests on is noted anew: its paragraphs are others.)
        if (shorter !== result) result = { ...shorter, why: undefined };
        pdf = await buildLetterPdf(result);
      } catch (err) {
        tooLong = err;
      }
      if (signal.aborted) return;
    }
    state.result = result;
    presentLetterPdf(pdf);
    step(
      'pdf',
      pdf.overflow ? 'warn' : 'done',
      pdf.overflow ? 'still over one page' : `one page${pdf.fontSize < 11 ? `, ${pdf.fontSize} pt` : ''}`,
    );
    fillEditor();
    await saveEntry(cvExtra());
    if (signal.aborted) return;
    $('#stop').hidden = true;
    if (tooLong) {
      const { url, code, message } = tooLong;
      throw Object.assign(new Error(`The letter runs over one page, and it couldn’t be shortened: ${message}`), {
        url,
        code,
      });
    }
  } catch (err) {
    if (!signal.aborted) fail(err, state.at);
  }
}

/** The letter written and checked, each step said as it goes. */
async function writeLetter(input, signal) {
  let fixes = 0;
  const result = await L.write(chat, input, {
    signal,
    onProgress: (stage, detail) => {
      if (stage === 'writing' || stage === 'revising') {
        step('write', 'active', stage === 'revising' ? `draft ${detail + 1}` : '');
        step('check', 'pending');
      }
      if (stage === 'auditing') {
        step('write', 'done');
        step('check', 'active', 'checking claims against your CV');
      }
      if (stage === 'checking') {
        fixes += detail.length;
        step('check', 'active', `fixing ${detail.length} problem${detail.length === 1 ? '' : 's'}`);
      }
    },
  });
  if (signal.aborted) return result;
  step('write', 'done', `${result.check.words} words`);
  const left = result.check.errors.length + result.check.warnings.length;
  step(
    'check',
    left ? 'warn' : 'done',
    left
      ? `${left} thing${left === 1 ? '' : 's'} for you to look at`
      : fixes
        ? `fixed ${fixes} problem${fixes === 1 ? '' : 's'}`
        : 'all good',
  );
  return result;
}

// Where "Try again" starts from the step that stopped. What stopped reading the posting may have been put right in
// Settings since (your CV, your name), so those are read again with it.
const AGAIN = { analyse: 'cv', tailor: 'write', fill: 'pdf' };

/* ------------------------------------------------------------ quick apply */

let studioTabId = null;

/**
 * Quick apply's progress, on the application's record. When that record is another run's by now (tried again, or its
 * tab closed), nobody is waiting for this one: it stops, and nothing more is paid for.
 */
async function quickStatus(message, patch) {
  const mine = await store.patchQuickStatus(deskId, runId, { message, studioTabId, ...patch }).catch(() => undefined);
  if (mine === null) state.controller.abort();
  state.controller.signal.throwIfAborted();
}

/** Show a step as running here and in the popup's status line. */
function phase(id, message) {
  step(id, 'active');
  return quickStatus(message);
}

const OFFLINE = 'You’re offline, so the job’s page can’t be read. Connect to the internet, then try again.';

/** Quick apply can't go on without the job: said before anything is written, with what the person can do. */
const noJob = (message) => Object.assign(new Error(message), { paste: true });

/**
 * The job for Quick apply, or an error that says what is missing: nothing is written from a page nobody could match to
 * this job, nor from one that says next to nothing about it. `desk.paste`: the person said they'd paste it.
 */
async function quickJob(desk) {
  if (desk.paste) {
    const context = await send({ type: 'jtf:job-context', tabId });
    if (!context || context.error) throw new Error((context && context.error) || 'JobToFill couldn’t read this page.');
    state.context = context;
    if (context.humanApplication) throw ownWords();
    await quickStatus('waiting for the job’s description: paste it in the JobToFill tab');
    $('#job-manual').hidden = false;
    $('#job-manual-text').focus();
    await new Promise((resolve, reject) => {
      state.pasted = (given) => (given ? resolve() : reject(noJob('no description was pasted')));
    }).finally(() => (state.pasted = null));
    return state.job;
  }
  const job = await findJob();
  if (!job.posting && navigator.onLine === false) throw new Error(OFFLINE);
  const page = job.posting && job.verdict !== 'different';
  if (!page) throw noJob('it couldn’t find this job’s description, and it doesn’t guess at one');
  if (!job.fits)
    throw noJob(`the closest description it found (“${job.posting.title || job.source}”) may be for another job`);
  if (job.quality === 'none') throw noJob('what it found isn’t a description of the job');
  return job;
}

/** What to say of a description that gives only part of the job: written from all the same, as nothing more was found. */
function jobDoubt(job) {
  const from = job.source === (state.context || {}).url ? 'the application page' : 'the posting';
  if (job.quality !== 'thin' || (job.extra || []).length) return '';
  return `Written from little: ${from} says only ${L.words(job.posting.description)} words about the job, and JobToFill found nothing more.`;
}

/**
 * Could the same work a second time? Not without a key, credit or a CV, nor when the model declines; a busy or lost
 * service, or a reply that couldn't be used, may.
 */
const worthAnother = (err) =>
  err.name !== 'AbortError' &&
  !err.usual &&
  !/^(setup|key|credit|model|refusal)$/.test(err.code || '') &&
  ![400, 401, 402, 403, 404].includes(err.status) &&
  !/needs your CV|read enough text from your CV/.test(err.message);

/** Its outcome, never thrown: { made } or { err }. Tried once more when that may work, after a breath if it was the service. */
async function twice(make) {
  for (let again = false; ; again = true) {
    try {
      return { made: await make(again) };
    } catch (err) {
      if (again || !worthAnother(err)) return { err };
      if (err.retry) await new Promise((resolve) => setTimeout(resolve, 4000));
      if (state.controller.signal.aborted) return { err };
    }
  }
}

/** The letter written, checked and laid out on one page. */
async function quickLetter() {
  const { signal } = state.controller;
  const input = {
    profile: state.profile,
    kit: state.kit,
    cvText: state.cvText,
    posting: state.job.posting,
    analysis: state.analysis,
    context: state.context,
    instructions: '',
  };
  step('write', 'active');
  state.result = await L.write(chat, input, {
    signal,
    onProgress: (stage) => {
      if (stage === 'auditing' || stage === 'checking') quickStatus('checking the letter…').catch(() => {});
    },
  });
  step('write', 'done', `${state.result.check.words} words`);
  let pdf = await renderLetterPdf();
  if (pdf.overflow) {
    await quickStatus('shortening the letter…');
    // (Only that is tried again: the letter is written, and goes in over its page if it must.)
    const { made } = await twice(() => L.shorten(chat, input, state.result, 60, { signal }));
    if (made) {
      state.result = made;
      pdf = await renderLetterPdf();
    }
  }
  // The best draft goes in whatever its checks still say: what they doubt is for the person to read.
  const notes = letterDoubts(pdf);
  step('check', notes.doubt ? 'warn' : 'done', notes.doubt || null);
  step('pdf', pdf.overflow ? 'warn' : 'done');
  return notes;
}

/**
 * Save what was written for this application, in one entry: beside what it had already when only one of the two was
 * asked for (`before`), and with the letter or the CV alone when the other couldn't be written.
 */
async function saveQuick(id, before) {
  const posting = state.job && state.job.posting;
  const own = state.result
    ? entryNow()
    : before
      ? {}
      : {
          profileId: state.profile.id,
          url: (state.context && state.context.url) || posting.url,
          host: state.context && state.context.host,
          jobIds: [...new Set([...((state.context && state.context.jobIds) || []), ...(posting.jobIds || [])])],
          posting: jobSaved(),
          analysis: state.analysis,
          letter: null,
          text: '',
          pdf: null,
        };
  delete own.source;
  const entry = { ...own, id, ...(before ? {} : { quick: true }), ...cvExtra(true) };
  const saved = await store.saveLetter(entry, { existingOnly: !!before });
  if (!saved) throw new Error('The letter this CV goes with was deleted meanwhile');
  state.entry = saved;
  const kept = (await store.getQuickResults()).find((r) => r.letterId === id);
  return { saved, tex: state.cv ? state.cv.tex : kept && kept.cv ? kept.cv.tex : '' };
}

/**
 * Quick apply: find the job, read the CV, write and fit the letter while the CV is tailored beside it, save both for this
 * application, then have the background fill the whole form. No confirmations. Each document has its own outcome: a
 * letter that fails doesn't take the CV with it. Keeps a temporary result for the "Last quick apply" page and closes
 * this tab when done.
 */
async function quickApply() {
  state.controller = new AbortController();
  const signal = state.controller.signal;
  const desk = await store.getQuickRun(deskId, runId);
  if (!desk) return closeSelf();
  const wants = { letter: desk.only !== 'cv', cv: desk.only !== 'letter' };
  const before = desk.letterId ? (await store.getLetters()).find((l) => l.id === desk.letterId) : null;
  const letterId = before ? before.id : util.uid();
  resetSteps();
  $('#progress-title').textContent = wants.letter ? 'Quick apply' : 'Tailoring your CV';
  $('#stop').hidden = true;
  const list = $('#steps');
  if (!wants.letter) for (const id of ['write', 'check', 'pdf']) list.querySelector(`[data-step="${id}"]`).remove();
  for (const [id, label] of [...(wants.cv ? [['tailor', 'Tailor your CV']] : []), ['fill', 'Fill the form']])
    list.append(
      el(
        'li',
        { dataset: { step: id, state: 'pending' } },
        el('span', { textContent: label }),
        el('span', { className: 'detail' }),
      ),
    );
  state.at = 'job';
  try {
    await phase('job', 'finding the job…');
    const job = await quickJob(desk);
    renderJob();
    const words = L.words(job.posting.description);
    step('job', job.quality === 'thin' ? 'warn' : 'done', `${(VERDICTS[job.verdict] || [])[1] || ''}, ${words} words`);
    // What the popup says of it, and whose job this record is on the application's next pages.
    const { title, company, location, url } = job.posting;
    const at = { url: job.source || url, title: title || '', words, quality: job.quality, verdict: job.verdict };
    const jobIds = [...new Set([...(state.context.jobIds || []), ...(job.posting.jobIds || [])])];
    await quickStatus('reading your CV…', { found: at, posting: { title, company, location, url }, jobIds });

    state.at = 'cv';
    step('cv', 'active');
    state.kit = await store.getKit(state.profile.id);
    const cv = await readCv();
    state.cvText = cv.text;
    step('cv', cv.text ? 'done' : 'warn', cv.text ? `${L.words(cv.text)} words` : cv.note);
    if (!L.fullName(state.profile))
      throw new Error('Add your name in Settings › Personal & contact first: it goes at the top of the letter.');
    if (!L.hasSubstance(state.profile, state.kit, state.cvText))
      throw new Error(
        'There isn’t enough about you to write from yet. Upload your CV (Settings › Resume & files) or fill in Settings › Your story.',
      );

    state.at = 'analyse';
    await phase('analyse', 'reading the job…');
    // (The other of the two was written from this very posting: what it asks for is known.)
    const known = before && before.analysis && (before.posting || {}).url === job.posting.url ? before.analysis : null;
    const analysed = known
      ? { made: known }
      : await twice(() => L.analyse(chat, job.posting, state.context, { signal }));
    if (analysed.err) throw analysed.err;
    state.analysis = analysed.made;
    if (!state.analysis.isPosting && trustedPosting(job)) state.analysis.isPosting = true;
    if (!state.analysis.isPosting) throw noJob('what it found doesn’t read like a job description');
    step('analyse', 'done', [state.analysis.role, state.analysis.company].filter(Boolean).join(' at '));
    shareJob();

    // The CV needs only the analysis: it is tailored while the letter is written, not after it.
    state.at = wants.letter ? 'write' : 'tailor';
    state.cv = null;
    if (wants.cv) step('tailor', 'active');
    await quickStatus(wants.letter ? 'writing the letter…' : 'tailoring your CV…');
    const [cvOut, letterOut] = await Promise.all([
      wants.cv ? twice(() => buildTailoredCv({ signal })) : null,
      wants.letter
        ? twice(quickLetter).then(async (out) => {
            if (out.err) step('write', 'fail', out.err.message);
            if (wants.cv) await quickStatus('tailoring your CV…').catch(() => {});
            return out;
          })
        : null,
    ]);
    signal.throwIfAborted();
    const { note: letterNote = '', doubt: letterDoubt = '' } = (letterOut && letterOut.made) || {};
    const made = cvOut && cvOut.made;
    const noCv = !!(cvOut && cvOut.err) && /needs your CV/.test(cvOut.err.message);
    let cvNote = noCv ? 'No CV to tailor (add one in Settings).' : '';
    if (made) {
      // Attached whatever its checks found: what they found is for the person to read before sending it.
      state.cv = { ...made };
      const reason = reviewReason(made.result.check);
      cvNote = reason ? `Read the tailored CV before you send it. ${reason}` : '';
      step('tailor', reason ? 'warn' : 'done', reason || `${made.result.cv.changes.length} changes`);
    } else if (cvOut) step('tailor', 'warn', noCv ? cvNote : `CV not tailored: ${cvOut.err.message}`);
    const errors = [letterOut, noCv ? null : cvOut].map((o) => o && o.err).filter(Boolean);
    if (errors.length && !made && !(letterOut && letterOut.made)) throw errors[errors.length - 1];

    // What there is is saved for this application, so the form fill attaches it.
    if ((await store.getActive()).profile.id !== state.profile.id)
      throw new Error('The active profile changed. Start again with the new profile.');
    const { saved, tex } = await saveQuick(letterId, before);
    const reason = errors.length ? String(errors[0].message) : '';
    await quickStatus('filling the form…', {
      letterId,
      ...(wants.letter ? { letter: letterOut.err ? 'failed' : 'ready' } : {}),
      ...(wants.cv ? { cv: made ? 'ready' : noCv ? 'none' : 'failed' } : {}),
      reason,
      fixUrl: (errors.length && errors[0].url) || '',
    });
    const about = jobDoubt(job);
    const failure = reason && `${letterOut && letterOut.err ? 'No cover letter' : 'CV not tailored'}: ${reason}`;
    await store.saveQuickApply({
      tabId: deskId,
      letterId,
      tabUrl: (state.context && state.context.url) || '',
      company: state.analysis.company || '',
      role: state.analysis.role || '',
      found: at,
      letter: saved.text && saved.pdf ? { text: saved.text, pdf: saved.pdf.dataUrl, name: saved.pdf.name } : null,
      cv:
        saved.useCv && saved.cv ? { pdf: saved.cv.dataUrl, name: saved.cv.name, tex, changes: saved.cvChanges } : null,
      note: [about, letterNote, cvNote, failure].filter(Boolean).join(' '),
    });

    state.at = 'fill';
    step('fill', 'active');
    // What the checks doubt in what goes in is said on the page too (and by Apply for me when it ends).
    const doubts = [about, letterDoubt, state.cv && cvNote].filter(Boolean).join('\n');
    const r = await send({
      type: 'jtf:quick-fill',
      tabId: deskId,
      run: runId,
      letterId,
      letter: !!(letterOut && letterOut.made),
      cv: !!state.cv,
      note: doubts,
      letterNote: letterDoubt,
    });
    if (!r || r.error) throw new Error((r && r.error) || 'Filling the form failed.');
    step('fill', 'done', `${r.filled} field${r.filled === 1 ? '' : 's'}`);
    const missed = r.elsewhere
      ? 'its tab shows another page now: they go in when you press Fill on the application'
      : state.cv && !r.cv && !r.deferred && 'the tailored CV isn’t attached yet: see the note on the page';
    // (Of a letter this form has no box for, there is nothing to put right before it is sent.)
    const notes = [about, !r.unasked && letterDoubt, cvNote, failure, missed].filter(Boolean).join('; ');
    await quickStatus(notes ? `done (${notes})` : 'done', { state: 'done' });
    await closeSelf();
  } catch (err) {
    if (signal.aborted || (err && err.name === 'AbortError')) return closeSelf();
    state.controller.abort();
    const message = String((err && err.message) || err);
    // Said on the application's page, since the person isn't looking at this tab, with what they can do about it.
    await send({
      type: 'jtf:quick-fail',
      tabId: deskId,
      run: runId,
      message,
      usual: !!err.usual,
      paste: !!err.paste,
      url: err.url || '',
    }).catch(() => {});
    fail(err, state.at);
  }
}

/** Close this tab: what it was opened for is done, or is another's now. */
async function closeSelf() {
  const me = await api.tabs.getCurrent();
  if (me) await api.tabs.remove(me.id);
}

/**
 * What Quick apply's letter checks still say, for the person: { doubt, note }. `doubt` is what its checks found wrong
 * or couldn't back (said when it's done and on the page), `note` that and any other check left (Last quick apply).
 * They never hold the letter back.
 */
function letterDoubts(pdf) {
  const checked = L.checkLetter(state.result.letter, checkContext());
  const { unsupported = [], unfound = [], auditFailure } = state.result.check;
  const body = state.result.letter.paragraphs.join(' ');
  const quotes = unsupported.filter((c) => body.includes(c.quote.slice(0, 40))).map((c) => `“${c.quote}”`);
  const left = checked.errors.length;
  const open = left ? `The letter has ${left} unresolved check${left === 1 ? '' : 's'}: read it before sending.` : '';
  const { faults } = checked;
  const doubts = [
    // A draft that still fails a check of its own ("names “Contoso”, the company from your example letter") never
    // went to the second fact check (reviewDraft stops first): both said, as what is wrong and what wasn't read.
    faults.length
      ? `The letter ${faults.join('; ')}: put ${faults.length === 1 ? 'that' : 'those'} right before you send it.`
      : '',
    faults.length && !auditFailure && !unsupported.length
      ? 'Its fact check didn’t read it: read every claim about you.'
      : '',
    quotes.length
      ? `Check the letter’s ${quotes.join(' and ')}: the fact check couldn’t find ${quotes.length === 1 ? 'it' : 'them'} in your material.`
      : '',
    ...unfound.map((m) => `Check the letter’s paragraph ${m.paragraph}: ${L.missingSaid(m)}.`),
    auditFailure ? 'The letter’s fact check couldn’t run: read every claim about you.' : '',
    pdf.overflow ? 'The letter runs over one page: cut a few sentences before you send it.' : '',
  ];
  const join = (xs) => xs.filter(Boolean).join(' ');
  return { doubt: join(doubts), note: join([...doubts, open]) };
}

/** A prerequisite is missing (site access, AI consent, an AI key): carry on as the normal page, in front. */
function leaveQuick() {
  if (!quick) return;
  quick = false;
  api.tabs.getCurrent().then((t) => t && api.tabs.update(t.id, { active: true }));
  const message = 'it needs one more step first: finish it in the JobToFill tab';
  send({ type: 'jtf:quick-fail', tabId: deskId, run: runId, message }).catch(() => {});
}

/* ----------------------------------------------------------------- boot */

async function boot() {
  const { profile, settings } = await store.getActive();
  state.profile = profile;
  state.settings = settings;
  state.kit = await store.getKit(profile.id);
  state.config = await store.aiConfig();
  // The PDF fonts load while the job is found and the letter written, not after (a failure shows at layout).
  fonts().catch(() => {});
  $('#profile-name').textContent = profile.name;
  if (quick) studioTabId = ((await api.tabs.getCurrent()) || {}).id ?? null;

  $('#open-settings').onclick = () => openSettings('letters');
  $('#retry').onclick = () => run(AGAIN[state.at] || state.at, true);
  $('#stop').onclick = () => {
    if (state.controller) state.controller.abort();
    for (const li of document.querySelectorAll('#steps [data-state="active"]'))
      step(li.dataset.step, 'warn', 'stopped');
    $('#stop').hidden = true;
    $('#retry').hidden = false;
  };
  $('#job-change').onclick = () => {
    $('#job-manual').hidden = false;
    $('#job-manual-text').focus();
  };
  $('#job-manual-cancel').onclick = () => {
    $('#job-manual').hidden = true;
    manualError('');
    if (state.pasted) state.pasted(false);
  };
  $('#job-manual-use').onclick = () => useManual().catch((err) => manualError(err.message));
  $('#job-web').onclick = async () => {
    const button = $('#job-web');
    button.disabled = true;
    button.textContent = 'Searching the web…';
    const failed = $('#job-web-error');
    failed.hidden = true;
    // Stopped before, it is asked for again: the letter's own controller would stop the search at once.
    if (state.controller?.signal.aborted) state.controller = new AbortController();
    const asked = state.job;
    const before = !!(asked && asked.posting && asked.verdict !== 'different');
    try {
      await freshen();
      const found = { ...asked, tried: [...asked.tried] };
      await searchOnline(found);
      // (Another job pasted meanwhile: that is the one.)
      if (state.job === asked) await newJob(found);
    } catch (err) {
      // Said beside the button, which stays for another try.
      state.job.tried.push({ url: 'web search', outcome: `failed: ${err.message}` });
      failed.hidden = false;
      tell(failed, err.message, { url: err.url });
      return renderJob();
    } finally {
      button.disabled = false;
      button.textContent = 'Search the web for it';
    }
    renderJob();
    if (state.job.posting && state.job.verdict !== 'different' && (!before || (state.job.extra || []).length)) {
      $('#job-manual').hidden = true;
      run('cv');
    }
  };
  $('#job-history').onclick = async () => {
    // Asked straight from the click, as browsers require for permission prompts.
    const granted = await api.permissions.request({ permissions: ['history'] }).catch(() => false);
    if (!granted) return;
    state.settings = await store.saveSettings({ searchHistory: true });
    run('job', true);
  };
  for (const id of ['#salutation', '#body', '#closing']) $(id).addEventListener('input', onEdit);
  for (const type of ['keyup', 'click', 'focus', 'blur', 'select']) $('#body').addEventListener(type, markParagraph);
  document.addEventListener('visibilitychange', onHidden);
  window.addEventListener('pagehide', flushOnHide);
  const rewrite = () => run(state.analysis ? 'write' : 'cv');
  $('#rewrite').onclick = rewrite;
  $('#instructions').addEventListener('keydown', (e) => e.key === 'Enter' && rewrite());
  $('#use').onclick = () => useForApplication().catch((err) => ($('#use-status').textContent = err.message));
  $('#download').onclick = async () => {
    await renderLetterPdf();
    download(new Blob([state.letterPdf.bytes], { type: 'application/pdf' }), fileName('letter'));
  };
  $('#copy').onclick = async () => {
    await navigator.clipboard.writeText(L.asText(state.result));
    $('#use-status').textContent = 'Copied.';
  };
  $('#cv-make').onclick = tailorCv;
  $('#cv-use').onchange = () => state.entry && saveEntry(cvExtra());
  $('#cv-download').onclick = () =>
    state.cv && download(new Blob([state.cv.pdf.bytes], { type: 'application/pdf' }), fileName('cv'));
  $('#cv-download-tex').onclick = () =>
    state.cv && download(new Blob([state.cv.tex], { type: 'application/x-tex' }), fileName('cv', 'tex'));
  $('#tab-letter').onclick = () => showPreview('letter');
  $('#tab-cv').onclick = () => showPreview('cv');

  // Steps after the job step use the AI; the job search itself doesn't need it.
  if (tabId == null) {
    state.context = { url: '', title: '', company: '' };
    state.job = { posting: null, tried: [] };
    renderJob();
  }
  // Each prerequisite is asked for from a click (browsers require it), then the next one.
  // Until a prerequisite is met the job isn't being looked for: the job card says what it waits on.
  const jobNote = (text) =>
    tabId != null && $('#job-body').replaceChildren(el('p', { className: 'muted', textContent: text }));
  const waiting = (what) => jobNote(`JobToFill looks for this job’s description once ${what}.`);
  const begin = async () => {
    if (tabId == null) return;
    const looking = () => jobNote('Looking at the application…');
    looking();
    if (quick) return quickApply();
    if (!(await askedFirst(jobNote))) return;
    looking(); // (it said “Nothing is written yet.” while it asked)
    return run('job');
  };
  const consent = async () => {
    if (await hasAiConsent()) return begin();
    leaveQuick();
    waiting('you allow the cover letter writer above');
    $('#consent').hidden = false;
    $('#consent-allow').onclick = async () => {
      if (!(await requestAiConsent())) return;
      $('#consent').hidden = true;
      begin();
    };
  };
  const setup = () => {
    if (!ai.problem(state.config)) return consent();
    leaveQuick();
    waiting('your AI model is connected above');
    renderSetup(begin);
  };
  if (await hasSiteAccess()) setup();
  else {
    leaveQuick();
    waiting('JobToFill is allowed on websites (above)');
    $('#access').hidden = false;
    $('#access-allow').onclick = async () => {
      if (!(await requestSiteAccess())) return;
      $('#access').hidden = true;
      setup();
    };
  }
}

boot().catch((err) => fail(err));
