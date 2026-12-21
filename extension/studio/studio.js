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
} from '../ui/common.js';
import { cvHeadline, cvReport } from '../ui/cvcheck.js';

const { store, ai, letter: L, jobpage, doctext, pdfdoc, cvtex, cvcheck, util } = globalThis.JTF;

const params = new URLSearchParams(location.search);
const tabId = params.has('tab') ? Number(params.get('tab')) : null;
// Quick apply: background.js opens this page unfocused with ?quick=1 and the whole chain runs without stopping.
let quick = params.get('quick') === '1' && tabId != null;

const state = {
  profile: null,
  settings: null,
  kit: null,
  config: null,
  context: null, // the application page
  job: null, // { posting, verdict, reasons, source, tried }
  cvText: '',
  analysis: null,
  result: null, // JTF.letter.write() result, kept in sync with the editor
  entry: null, // the saved letter (store.saveLetter)
  letterPdf: null, // { bytes, url, overflow, pages }
  cv: null, // { result, pdf, tex }
  showing: 'letter',
  controller: null, // the letter's run (Stop, Rewrite)
  cvController: null, // the CV's tailoring, which can run beside the letter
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
  if (state.context?.humanApplication || util.applicationDisallowsAi(state.job?.posting?.description))
    throw new Error(util.NO_AI_REASON);
  const signal = options.signal || (state.controller && state.controller.signal);
  signal?.throwIfAborted();
  const r = await watched((onProgress) => ai.chat(state.config, { ...options, messages, signal, onProgress }));
  signal?.throwIfAborted();
  return counted(r);
}

/** Runs a call to the AI with what it's doing now shown under the steps (the letter's and the CV's as one line). */
function watched(call) {
  if (state.watching?.config !== state.config) {
    const show = (words) => ($('#doing').textContent = words);
    state.watching = { config: state.config, run: ai.watch(state.config, show) };
  }
  return state.watching.run(call);
}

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
  $('#cost').textContent = parts.join(' · ');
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

/** The section of the first "Settings › …" a message names, or 'letters' for a problem with the AI key. */
function sectionIn(message) {
  const named = (message.match(/Settings › ([^.,:;)]+)/) || [])[1];
  const hit = named && SECTIONS.find(([start]) => named.startsWith(start));
  if (hit) return hit[1];
  return /api key|credit|model/i.test(message) ? 'letters' : null;
}

const openSettings = (section) =>
  api.tabs.create({ url: api.runtime.getURL('options/options.html') + (section ? '#' + section : '') });

function fail(err, stepId) {
  if (err && err.name === 'AbortError') return;
  if (stepId) step(stepId, 'fail');
  const box = $('#error');
  const message = String((err && err.message) || err);
  box.hidden = false;
  box.textContent = message;
  $('#retry').hidden = false;
  $('#stop').hidden = true;
  // What the message asks for is a click away.
  const section = sectionIn(message);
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
  provider.value = cfg.provider || 'openrouter';
  $('#setup-base').value = cfg.baseUrl || '';
  // The provider's suggested models, with what each is good for; any other id it offers can be typed.
  const picker = modelPicker({
    name: 'setup-model',
    list: (id) =>
      ai.models({
        provider: id,
        baseUrl: $('#setup-base').value.trim(),
        apiKey: $('#setup-key').value.trim() || (id === cfg.provider ? cfg.apiKey : ''),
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
    const next = {
      provider: provider.value,
      model: picker.value,
      baseUrl: $('#setup-base').value.trim(),
      apiKey: $('#setup-key').value.trim() || (provider.value === cfg.provider ? cfg.apiKey : ''),
    };
    if (!(await consent)) {
      status.textContent = 'JobToFill needs your permission to send this to the AI provider.';
      return;
    }
    status.textContent = 'Testing…';
    try {
      await ai.test(next);
    } catch (err) {
      status.textContent = err.message;
      return;
    }
    await store.saveAiSettings({ provider: next.provider, model: next.model, baseUrl: next.baseUrl });
    await store.setAiKey(next.apiKey, next.provider);
    state.config = await store.aiConfig();
    status.textContent = 'Connected.';
    card.hidden = true;
    onDone();
  };
}

/* ------------------------------------------------------------------ job */

// Never fetch addresses that might do something when opened.
const UNSAFE =
  /logout|log-out|signout|sign-out|unsubscribe|delete|remove|withdraw|cancel|confirm|verify|activate|reset|token=|password/i;

// Job board data addresses: worth fetching, but there is no page to open in a tab.
const DATA_URL = /\/api\/|\/wday\/cxs\/|graphql|\.json(\?|$)|[?&]format=json/i;

/** fetch for the job finder: GET only, nothing that looks like an action, no cookies. */
async function safeFetch(url, init) {
  const method = ((init && init.method) || 'GET').toUpperCase();
  const isApi = !!(init && init.headers && /json/i.test(JSON.stringify(init.headers)));
  if (UNSAFE.test(url) && !isApi) throw new Error('skipped: looks like an action link');
  if (method !== 'GET' && !(method === 'POST' && isApi)) throw new Error('skipped: not a page load');
  return fetch(url, { credentials: 'omit', redirect: 'follow', ...init });
}

async function historyAllowed() {
  try {
    return await api.permissions.contains({ permissions: ['history'] });
  } catch (err) {
    return false;
  }
}

async function findJob() {
  const context = await send({ type: 'jtf:job-context', tabId });
  if (!context || context.error) throw new Error((context && context.error) || 'JobToFill couldn’t read this page.');
  state.context = context;
  if (context.humanApplication) throw new Error(util.NO_AI_REASON);

  const useHistory = state.settings.searchHistory && (await historyAllowed());
  const visited = [];
  const found = await jobpage.find(context, {
    fetch: safeFetch,
    historySearch: useHistory ? (q) => api.history.search(q) : null,
    onHistory: (items) => visited.push(...items),
    now: Date.now(),
    // The pages read beside a posting that says little come last, once the posting itself is settled (below).
    related: false,
  });

  // Pages built entirely by scripts come back empty when fetched, and some sites block or throttle
  // plain fetches (403, 429, 503; Meta Careers answers 400 to a fetch it doesn't take for a browser's): read those
  // pages in a background tab, as the user would see them. So too when all there was is the text on an application
  // step ("the job’s own page didn’t confirm it"): the job's page may only show itself to a browser.
  const onlyThisPage = found.verdict === 'likely' && found.source === context.url;
  if (!found.posting || found.verdict === 'different' || onlyThisPage) {
    const blocked = /HTTP (400|401|403|429|5\d\d)|timed out|failed:/i;
    const shells = (found.tried || [])
      .filter((t) => /empty|no posting|shell|script/i.test(t.outcome || '') || blocked.test(t.outcome || ''))
      .filter((t) => /^https?:/.test(t.url || '') && !DATA_URL.test(t.url))
      .filter((t, i, all) => all.findIndex((x) => x.url === t.url) === i)
      .slice(0, 2);
    for (const t of shells) {
      const page = await send({ type: 'jtf:scrape', url: t.url }).catch(() => null);
      if (page && page.posting && page.posting.description) {
        const verdict = jobpage.compare(context, page.posting);
        (found.tried || []).push({ url: t.url, outcome: `read in a background tab: ${verdict.verdict}` });
        if (onlyThisPage ? verdict.verdict === 'same' : verdict.verdict !== 'different') {
          Object.assign(found, {
            posting: page.posting,
            verdict: verdict.verdict,
            reasons: verdict.reasons,
            source: t.url,
          });
          break;
        }
      }
    }
  }

  // The application page itself may be all there is (many put the description above the form); not on an application
  // step, whose text the finder has weighed already (Greencore's "Question Summary").
  const step = !!(context.ats && context.ats.stage === 'application');
  if (!found.posting && !step && context.posting && L.words(context.posting.description) > 120) {
    Object.assign(found, {
      posting: context.posting,
      verdict: 'same',
      reasons: ['the description is on the application page'],
      source: context.url,
    });
  }

  // Still nothing: the AI's web search, when it is switched on (else the job card offers it as a button).
  if ((!found.posting || found.verdict === 'different') && state.settings.jobWebSearch && ai.canSearch(state.config))
    await searchOnline(found).catch((err) =>
      found.tried.push({ url: 'web search', outcome: `failed: ${err.message}` }),
    );

  // Unsure? A quick second opinion from the model before writing a letter for the wrong job.
  if (util.applicationDisallowsAi(found.posting?.description)) throw new Error(util.NO_AI_REASON);
  if (found.posting && found.verdict === 'unsure') {
    try {
      const second = await L.sameJob(chat, context, found.posting);
      found.reasons = [
        ...(found.reasons || []),
        `AI check: ${second.reason || (second.same ? 'same job' : 'different job')}`,
      ];
      if (second.same && second.confidence >= 0.7) found.verdict = 'likely';
      else if (!second.same && second.confidence >= 0.7) found.verdict = 'different';
    } catch (err) {
      /* keep "unsure" */
    }
  }
  // A posting that says little about the work (3i's "Please register your interest… by clicking Apply"): the same
  // programme's postings for other offices and the employer's own pages are read beside it.
  if (found.posting && found.verdict !== 'different' && jobpage.thin(found.posting.description)) {
    const site = await firmSite(found.posting.company || context.company);
    const more = await jobpage
      .related(context, found.posting, { fetch: safeFetch, items: visited, site })
      .catch(() => ({ extra: [], tried: [] }));
    found.tried.push(...more.tried);
    found.extra = more.extra;
    found.posting = { ...found.posting, thin: true, related: more.extra };
    if (!more.extra.length && state.settings.jobWebSearch && ai.canSearch(state.config))
      await searchOnline(found).catch((err) =>
        found.tried.push({ url: 'web search', outcome: `failed: ${err.message}` }),
      );
  }
  state.job = found;
  return found;
}

let firms = null;

/** The employer's website, from Discover's registry ("3i" → https://www.3i.com), or ''. */
async function firmSite(company) {
  const key = (s) =>
    util
      .normalize(s)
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

/**
 * The AI's web search for the job (letter.findOnline): with no posting, a page it found that is this job; with a
 * posting that says little, pages about the same programme, read beside it. Each page is read here, from the job
 * site itself; the search's own reading of it stands in only when the site won't load here.
 */
async function searchOnline(found) {
  const context = state.context || {};
  const thinPosting = !!found.posting && found.verdict !== 'different';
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
    const got = await jobpage.readPage(page.url, context, { fetch: safeFetch }).catch(() => null);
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
  const wanting =
    !job || !job.posting || job.verdict === 'different' || (job.posting.thin && !(job.extra || []).length);
  $('#job-history').hidden = !wanting || !!state.settings.searchHistory;
  $('#job-change').hidden = !job || !job.posting;
  $('#job-web').hidden = tabId == null || !wanting || !!(job && job.searched) || !ai.canSearch(state.config || {});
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
              ` · ${L.words(p.description)} words`,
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
  if (/^https?:\/\/\S+$/.test(text)) {
    const found = await jobpage.find(
      { ...context, links: [{ url: text, text: 'pasted' }], pasted: text },
      { fetch: safeFetch, now: Date.now() },
    );
    if (!found.posting) {
      const page = await send({ type: 'jtf:scrape', url: text }).catch(() => null);
      if (page && page.posting) Object.assign(found, { posting: page.posting, source: text });
    }
    if (!found.posting)
      return manualError('JobToFill couldn’t read a job description from that address. Paste the description instead.');
    state.job = { ...found, verdict: 'pasted', reasons: ['you chose this page'], source: text };
  } else {
    if (L.words(text) < 60)
      return manualError('That’s too short to be a job description (under 60 words). Paste the whole thing.');
    state.job = {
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
    };
  }
  $('#job-manual').hidden = true;
  renderJob();
  run('cv');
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
  $('#editor').hidden = false;
  $('#cv-card').hidden = false;
  renderChecks();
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
  const items = [
    ...check.errors.map((t) => ['bad', t]),
    ...(state.result.check.auditFailure ? [['warn', state.result.check.auditFailure]] : []),
    ...doubts.map((c) => ['warn', `Check this is true: “${c.quote}” (${c.problem})`]),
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
    posting: {
      url: posting.url,
      title: posting.title,
      company: state.analysis.company || posting.company,
      location: posting.location,
    },
    letter: structuredClone(state.result.letter),
    header: state.result.header,
    options: state.result.options,
    analysis: state.analysis,
    unsupported: state.result.check.unsupported || [],
    auditFailure: state.result.check.auditFailure || '',
    text: L.asText(state.result),
    pdf: pdf
      ? {
          name: fileName('letter'),
          type: 'application/pdf',
          size: pdf.bytes.length,
          dataUrl: util.dataUrl(pdf.bytes, 'application/pdf'),
        }
      : null,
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

function cvExtra(use = $('#cv-use').checked) {
  if (!state.cv) return { useCv: false };
  return {
    useCv: use,
    cv: {
      name: fileName('cv'),
      type: 'application/pdf',
      size: state.cv.pdf.bytes.length,
      dataUrl: util.dataUrl(state.cv.pdf.bytes, 'application/pdf'),
    },
    cvChanges: state.cv.result.cv.changes,
  };
}

/**
 * Tailor the CV to the analysed job and lay it out: no buttons, no page updates, so "Quick apply" can
 * call it too. Uses the master CV (Settings › Cover letters & AI) when there is one, else the text of the
 * uploaded file. Returns { result, pdf, tex }: result is letter.tailor()'s { cv, check, before, after },
 * pdf is pdfdoc.cv()'s { bytes, pages, overflow, ... }, tex the same CV as a LaTeX file.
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
  return { result, pdf, tex: cvtex.render(result.cv) };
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

/** Keep a built CV as the current one and show it (preview, keywords, checks, changes). */
function showTailoredCv({ result, pdf, tex }) {
  if (state.cv && state.cv.pdf.url) URL.revokeObjectURL(state.cv.pdf.url);
  state.cv = {
    result,
    tex,
    pdf: { ...pdf, url: URL.createObjectURL(new Blob([pdf.bytes], { type: 'application/pdf' })) },
  };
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
  $('#cv-changes').replaceChildren(...result.cv.changes.map((c) => el('li', { textContent: c })));
  reviewCv(result.cv).catch(() => {});
  $('#cv-result').hidden = false;
  $('#cv-use-wrap').hidden = false;
  if (reviewReason(check)) $('#cv-use').checked = false;
  $('#cv-download').hidden = false;
  $('#cv-download-tex').hidden = false;
  $('#tab-cv').hidden = false;
  showPreview('cv');
}

/**
 * The tailored CV checked as its PDF is set (lib/cvcheck.js): what to fix goes into the CV's checks (a bullet ending on
 * one word, a CV squeezed to fit, a degree without grades), and the whole check, page thumbnail and all, below them.
 */
async function reviewCv(cv) {
  const result = cvcheck.check(cv, { fonts: await fonts(), paper: state.kit.paper || 'a4', now: Date.now() });
  // A CV tailored again meanwhile has its own check.
  if (!state.cv || state.cv.result.cv !== cv) return;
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
    const built = await buildTailoredCv({ instructions: $('#instructions').value, signal });
    if (signal.aborted || analysis !== state.analysis) return;
    showTailoredCv(built);
    // Not written yet? The letter's own save takes the CV with it.
    if (state.result) await saveEntry(cvExtra());
  } catch (err) {
    if (err.name !== 'AbortError') {
      $('#cv-error').textContent = err.message;
      $('#cv-error').hidden = false;
    }
  } finally {
    button.disabled = false;
    button.textContent = state.cv ? 'Tailor again' : 'Tailor my CV';
  }
}

/* ------------------------------------------------------ earlier letters */

/** A letter this profile already wrote for the same job (same page, job ID or posting). */
async function previousLetter() {
  const ids = new Set([...((state.context && state.context.jobIds) || []), ...(state.job.posting.jobIds || [])]);
  const postingUrl = state.job.posting.url;
  // The same application address isn't enough: some sites use one address for every job.
  const title = util.normalize(state.job.posting.title || '');
  const sameTitle = (l) => !!title && !!l.posting && util.normalize(l.posting.title || '') === title;
  return (
    (await store.getLetters()).find(
      (l) =>
        l.profileId === state.profile.id &&
        l.letter &&
        l.analysis &&
        ((state.context && l.url === state.context.url && sameTitle(l)) ||
          (postingUrl && l.posting && l.posting.url === postingUrl) ||
          (l.jobIds || []).some((id) => id && id.length >= 4 && ids.has(id))),
    ) || null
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

async function reopen(previous) {
  state.entry = previous;
  state.analysis = previous.analysis;
  state.result = {
    letter: previous.letter,
    header: previous.header,
    options: previous.options || { minWords: 320, maxWords: 420 },
    check: { errors: [], warnings: [], unsupported: previous.unsupported || [], auditFailure: previous.auditFailure },
  };
  state.kit = await store.getKit(state.profile.id);
  state.cvText = (await readCv()).text;
  for (const id of ['cv', 'analyse', 'write', 'check']) step(id, 'done', id === 'write' ? 'your earlier letter' : '');
  savedSource = letterSource();
  await renderLetterPdf();
  // Closed straight after an edit last time: its PDF is laid out from the text now, and kept.
  if (previous.pdfStale) await saveEntry();
  step('pdf', 'done', 'one page');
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
      job: {
        company: a.company || p.company || '',
        title: a.role || p.title || '',
        location: a.location || p.location || '',
        url: p.url || state.context.url,
        description: p.description || '',
        summary: a.summary || '',
      },
    })
    .catch(() => {});
}

/* ------------------------------------------------------------- pipeline */

async function run(from = 'job') {
  if (state.controller) state.controller.abort();
  state.controller = new AbortController();
  const signal = state.controller.signal;
  resetSteps(from);
  $('#stop').hidden = false;
  let current = from;
  // Later steps reuse what earlier runs found: "Rewrite" starts at the writing step.
  const ORDER = ['job', 'cv', 'analyse', 'write'];
  const at = (id) => ORDER.indexOf(id) >= ORDER.indexOf(from);
  try {
    if (at('job')) {
      current = 'job';
      step('job', 'active');
      const found = await findJob();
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
      const previous = await previousLetter();
      if (previous && (await offerPrevious(previous))) {
        await reopen(previous);
        return;
      }
    }
    if (signal.aborted) return;

    if (at('cv')) {
      current = 'cv';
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

    if (at('analyse')) {
      current = 'analyse';
      step('analyse', 'active');
      state.analysis = await L.analyse(chat, state.job.posting, state.context, { signal });
      // The job board's own posting for this job is one, however little it says (3i's "Intern, London" is three
      // sentences about the firm): the model's doubt is for text read off a page.
      if (!state.analysis.isPosting && trustedPosting(state.job)) state.analysis.isPosting = true;
      // The page the finder settled on may not be a job description at all (a privacy notice, a job list).
      if (!state.analysis.isPosting) {
        step('analyse', 'warn', 'that page isn’t a job description');
        $('#job-manual').hidden = false;
        throw new Error(
          'The text JobToFill found doesn’t read like a job description (it may be a privacy notice or a list of jobs). Paste the job’s address or its description above.',
        );
      }
      step('analyse', 'done', [state.analysis.role, state.analysis.company].filter(Boolean).join(' at '));
      shareJob();
      // Runs alongside the writing: does the person meet the hard requirements?
      checkEligibility(signal);
      // The CV needs only the job's analysis, so it can be tailored while the letter is written.
      $('#cv-card').hidden = false;
    }

    current = 'write';
    step('write', 'active');
    const input = {
      profile: state.profile,
      kit: state.kit,
      cvText: state.cvText,
      posting: state.job.posting,
      analysis: state.analysis,
      context: state.context,
      instructions: $('#instructions').value,
    };
    let fixes = 0;
    // Keep the previous letter editable until this entire rewrite, including any shortening, is ready.
    let result = await L.write(chat, input, {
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
    if (signal.aborted) return;
    current = 'check';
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

    current = 'pdf';
    step('pdf', 'active');
    let pdf = await buildLetterPdf(result);
    if (signal.aborted) return;
    if (pdf.overflow) {
      step('pdf', 'active', 'too long for one page, shortening');
      result = await L.shorten(chat, input, result, 60, { signal });
      pdf = await buildLetterPdf(result);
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
    await saveEntry(state.cv ? cvExtra() : undefined);
    if (!signal.aborted) $('#stop').hidden = true;
  } catch (err) {
    if (!signal.aborted) fail(err, current);
  }
}

/* ------------------------------------------------------------ quick apply */

let studioTabId = null;

async function quickStatus(message, stateName = 'running') {
  await store.setQuickStatus({ state: stateName, message, tabId, studioTabId }).catch(() => {});
}

/** Show a step as running here and in the popup's status line. */
function phase(id, message) {
  step(id, 'active');
  return quickStatus(message);
}

/** The application page's own text, when the real posting can't be found: better than stopping to ask. */
function useApplicationPage(tried) {
  const context = state.context || {};
  const text = (context.posting && context.posting.description) || context.pageText || '';
  if (L.words(text) < 60) return false;
  state.job = {
    posting: {
      url: context.url,
      title: context.title,
      company: context.company,
      location: context.location,
      description: text.slice(0, 15000),
      source: 'page-text',
    },
    verdict: 'pasted',
    reasons: ['Quick apply used the text of the application page itself'],
    tried: tried || [],
  };
  return true;
}

/**
 * Quick apply: find the job (falling back to the application page), read the CV, write and fit the letter while
 * the CV is tailored beside it, save both for this application, then have the background fill the whole form. No
 * confirmations. Keeps one temporary result for the "Last quick apply" page and closes this tab when done.
 */
async function quickApply() {
  state.controller = new AbortController();
  const signal = state.controller.signal;
  resetSteps();
  $('#progress-title').textContent = 'Quick apply';
  $('#stop').hidden = true;
  const list = $('#steps');
  for (const [id, label] of [
    ['tailor', 'Tailor your CV'],
    ['fill', 'Fill the form'],
  ])
    list.append(
      el(
        'li',
        { dataset: { step: id, state: 'pending' } },
        el('span', { textContent: label }),
        el('span', { className: 'detail' }),
      ),
    );
  let current = 'job';
  try {
    await phase('job', 'finding the job…');
    const found = await findJob();
    let note = '';
    if (!found.posting || found.verdict === 'different') {
      if (!useApplicationPage(found.tried))
        throw new Error(
          'Quick apply couldn’t find this job’s description, and the application page doesn’t contain one. Use “Write cover letter” and paste it.',
        );
      note = 'used the application page';
    }
    step('job', 'done', note || (VERDICTS[state.job.verdict] || [])[1] || '');

    current = 'cv';
    await phase('cv', 'reading your CV…');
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

    current = 'analyse';
    await phase('analyse', 'reading the job…');
    state.analysis = await L.analyse(chat, state.job.posting, state.context, { signal });
    if (!state.analysis.isPosting && trustedPosting(state.job)) state.analysis.isPosting = true;
    if (!state.analysis.isPosting && state.job.posting.source !== 'page-text' && useApplicationPage(state.job.tried))
      state.analysis = await L.analyse(chat, state.job.posting, state.context, { signal });
    if (!state.analysis.isPosting)
      throw new Error(
        'The text Quick apply found doesn’t read like a job description. Use “Write cover letter” and paste it.',
      );
    step('analyse', 'done', [state.analysis.role, state.analysis.company].filter(Boolean).join(' at '));

    // The CV needs only the analysis: it is tailored while the letter is written, not after it. Its outcome is
    // kept (never thrown) until the letter is done; a letter that fails stops it (see the catch below).
    state.cv = null;
    step('tailor', 'active');
    const tailoring = buildTailoredCv({ signal }).then(
      (built) => ({ built }),
      (err) => ({ err }),
    );

    current = 'write';
    await phase('write', 'writing the letter…');
    const input = {
      profile: state.profile,
      kit: state.kit,
      cvText: state.cvText,
      posting: state.job.posting,
      analysis: state.analysis,
      context: state.context,
      instructions: '',
    };
    state.result = await L.write(chat, input, {
      signal,
      onProgress: (stage) => {
        if (stage === 'auditing' || stage === 'checking') quickStatus('checking the letter…');
      },
    });
    step('write', 'done', `${state.result.check.words} words`);
    let pdf = await renderLetterPdf();
    if (pdf.overflow) {
      await quickStatus('shortening the letter…');
      state.result = await L.shorten(chat, input, state.result, 60, { signal });
      pdf = await renderLetterPdf();
    }
    // The best draft goes in whatever its checks still say: what they doubt is for the person to read.
    const letterNotes = letterDoubts(pdf);
    step('check', letterNotes.doubt ? 'warn' : 'done', letterNotes.doubt || null);
    step('pdf', pdf.overflow ? 'warn' : 'done');

    current = 'tailor';
    let cvNote = '';
    await quickStatus('tailoring your CV…');
    const { built, err: cvErr } = await tailoring;
    if (built) {
      // Attached whatever its checks found: what they found is for the person to read before sending it.
      state.cv = { ...built };
      const reason = reviewReason(built.result.check);
      cvNote = reason ? `Read the tailored CV before you send it. ${reason}` : '';
      step('tailor', reason ? 'warn' : 'done', reason || `${built.result.cv.changes.length} changes`);
    } else {
      if (cvErr.name === 'AbortError') throw cvErr;
      cvNote = /needs your CV/.test(cvErr.message)
        ? 'No CV to tailor (add one in Settings).'
        : `CV not tailored: ${cvErr.message}`;
      step('tailor', 'warn', cvNote);
    }

    // The letter (with the CV, if there is one) is saved for this application so the form fill attaches them.
    if ((await store.getActive()).profile.id !== state.profile.id)
      throw new Error('The active profile changed. Start again with the new profile.');
    await saveEntry({ quick: true, ...cvExtra(true) });
    const letterText = L.asText(state.result);
    await store.saveQuickApply({
      tabUrl: (state.context && state.context.url) || '',
      company: state.analysis.company || '',
      role: state.analysis.role || '',
      letter: { text: letterText, pdf: state.entry.pdf.dataUrl, name: state.entry.pdf.name },
      cv: state.cv
        ? {
            pdf: state.entry.cv.dataUrl,
            name: state.entry.cv.name,
            tex: state.cv.tex,
            changes: state.cv.result.cv.changes,
          }
        : null,
      note: [letterNotes.note, cvNote].filter(Boolean).join(' '),
    });

    current = 'fill';
    await phase('fill', 'filling the form…');
    const tab = await api.tabs.get(tabId).catch(() => null);
    if (!tab)
      throw new Error(
        'The application tab was closed, so nothing was filled. Open “Last quick apply” to see the letter and CV.',
      );
    if (!(await stillSameJob(tab.url)))
      throw new Error(
        'The application tab moved to another site, so nothing was filled. Open “Last quick apply” to see the letter and CV.',
      );
    // What the checks doubt in what goes in is said on the page too (and by Apply for me when it ends).
    const doubts = [letterNotes.doubt, state.cv && cvNote].filter(Boolean).join(' ');
    const r = await send({ type: 'jtf:quick-fill', tabId, letterId: state.entry.id, cv: !!state.cv, note: doubts });
    if (!r || r.error) throw new Error((r && r.error) || 'Filling the form failed.');
    step('fill', 'done', `${r.filled} field${r.filled === 1 ? '' : 's'}`);
    const missed = [state.cv && !r.cv && 'the tailored CV isn’t attached yet: see the note on the page'].filter(
      Boolean,
    );
    const notes = [letterNotes.doubt, cvNote, ...missed].filter(Boolean).join('; ');
    await quickStatus(notes ? `done (${notes})` : 'done', 'done');
    const me = await api.tabs.getCurrent();
    if (me) await api.tabs.remove(me.id);
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    // Nothing more to pay for: stop the CV if it is still being tailored beside a letter that failed.
    state.controller.abort();
    const message = String((err && err.message) || err);
    await quickStatus(message, 'error');
    // Say so on the application page too, since the person isn't looking at this tab, and put in the usual
    // CV the first fill held back for the tailored one (unless the tab has gone to another site).
    await releaseQuick(message);
    fail(err, current);
  }
}

/**
 * What Quick apply's letter checks still say, for the person: { doubt, note }. `doubt` is what its checks found wrong
 * or couldn't back (said when it's done and on the page), `note` that and any other check left (Last quick apply).
 * They never hold the letter back.
 */
function letterDoubts(pdf) {
  const checked = L.checkLetter(state.result.letter, checkContext());
  const { unsupported = [], auditFailure } = state.result.check;
  const body = state.result.letter.paragraphs.join(' ');
  const quotes = unsupported.filter((c) => body.includes(c.quote.slice(0, 40))).map((c) => `“${c.quote}”`);
  const left = checked.errors.length + (pdf.overflow ? 1 : 0);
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
    auditFailure ? 'The letter’s fact check couldn’t run: read every claim about you.' : '',
  ];
  const join = (xs) => xs.filter(Boolean).join(' ');
  return { doubt: join(doubts), note: join([...doubts, open]) };
}

/** Quick apply won't finish: the application gets what its first fill held back, and is told why. */
async function releaseQuick(message) {
  const tab = await api.tabs.get(tabId).catch(() => null);
  const same = tab && (await stillSameJob(tab.url).catch(() => false));
  if (same) await send({ type: 'jtf:quick-release', tabId, message }).catch(() => {});
  else if (tab) await send({ type: 'jtf:toast', tabId, message: `Quick apply stopped: ${message}` }).catch(() => {});
}

/** A prerequisite is missing (site access, AI consent, an AI key): carry on as the normal page, in front. */
function leaveQuick() {
  if (!quick) return;
  quick = false;
  api.tabs.getCurrent().then((t) => t && api.tabs.update(t.id, { active: true }));
  const message = 'Quick apply needs one more step first: finish it in the JobToFill tab.';
  store
    .setQuickStatus({ state: 'error', message, tabId, studioTabId })
    .then(() => send({ type: 'jtf:quick-release', tabId }))
    .catch(() => {});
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
  $('#retry').onclick = () => run(!state.job || !state.job.posting ? 'job' : state.analysis ? 'write' : 'cv');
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
  };
  $('#job-manual-use').onclick = () => useManual().catch((err) => manualError(err.message));
  $('#job-web').onclick = async () => {
    const button = $('#job-web');
    button.disabled = true;
    button.textContent = 'Searching the web…';
    const before = !!(state.job && state.job.posting && state.job.verdict !== 'different');
    try {
      await searchOnline(state.job);
    } catch (err) {
      state.job.tried.push({ url: 'web search', outcome: `failed: ${err.message}` });
      state.job.searched = true;
    } finally {
      button.disabled = false;
      button.textContent = 'Search the web for it';
    }
    // A job found now is checked as any other; a posting with more read beside it is written for again.
    if (!before && state.job.posting && state.job.verdict === 'unsure') {
      const second = await L.sameJob(chat, state.context, state.job.posting).catch(() => null);
      if (second && second.confidence >= 0.7) state.job.verdict = second.same ? 'likely' : 'different';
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
    run('job');
  };
  for (const id of ['#salutation', '#body', '#closing']) $(id).addEventListener('input', onEdit);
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
  const begin = () => {
    if (tabId == null) return null;
    jobNote('Looking at the application…');
    return quick ? quickApply() : run('job');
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
