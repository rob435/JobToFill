/* JobToFill — toolbar popup. */
import {
  $,
  $$,
  api,
  el,
  fillShortcut,
  hasAiConsent,
  hasSiteAccess,
  NOT_ASKED,
  NOT_SETTINGS,
  plural,
  requestAiConsent,
  requestSiteAccess,
  tell,
  sectionFor,
} from '../ui/common.js';
import { drawBefore } from '../ui/before.js';
import * as beside from '../panel/open.js';

const { store, util, ai, fields, passwords } = globalThis.JTF;

const CONTEXT_LABELS = {
  job: 'Job application',
  checkout: 'Checkout',
  account: 'Sign-in',
  questionnaire: 'Questionnaire',
  general: 'Form',
};

let tab = null;
// The tab the popup is for, once init has looked it up (a click on Fill can come before that).
let tabFound = null;
// A page JobToFill can't run on (the browser's own pages, add-on stores): the page's buttons stay off.
let offPage = false;
let currentFormKind = null;
let pendingEditsCount = 0;
let savedCards = [];
let selectedCardId = null;
let jobToolsOpen = false;
let quickRunning = false;
let learnEntries = [];

// The popup is gone at the first click on the page: a question for it is then asked there (background.js popups).
const OPEN = `jtf-popup:${crypto.randomUUID()}`;
let port = null;
function send(message) {
  if (!port) {
    port = api.runtime.connect({ name: OPEN });
    port.onDisconnect.addListener(() => (port = null)); // Chromium stopped the background: the next one is told again
  }
  return api.runtime.sendMessage({ tabId: tab.id, popup: OPEN, ...message });
}

function openOptions(section) {
  api.tabs.create({ url: api.runtime.getURL('options/options.html') + (section ? '#' + section : '') });
  window.close();
}

/* ----------------------------------------------------- context & cards */

const last4 = (number) =>
  String(number || '')
    .replace(/\D/g, '')
    .slice(-4);

function cardTitle(c) {
  const name = c.label || (fields && fields.cardBrand(c.number)) || 'Card';
  const tail = last4(c.number);
  return tail ? `${name} •••• ${tail}` : name;
}

/** Quiet context pill and job-tools disclosure based on detected page mode. */
function renderContext() {
  const pill = $('#context-pill');
  const label = !offPage && currentFormKind ? CONTEXT_LABELS[currentFormKind] : '';
  pill.hidden = !label;
  if (label) {
    pill.textContent = label;
    pill.dataset.kind = currentFormKind;
  } else {
    delete pill.dataset.kind;
  }

  const tuck = !offPage && !!currentFormKind && currentFormKind !== 'job' && !quickRunning;
  const toggle = $('#job-tools-toggle');
  const row = $('#letter-row');
  toggle.hidden = !tuck;
  toggle.setAttribute('aria-expanded', String(jobToolsOpen));
  toggle.querySelector('.chev').textContent = jobToolsOpen ? '▾' : '▸';
  row.hidden = tuck && !jobToolsOpen;
  renderTonight();
}

// Where this page is on tonight's list (night-run.js onList), once it is known.
let onTonight = null;

/** Offered on a page that isn't on tonight's list; one put there for later says so, and leads to the list. */
function renderTonight() {
  const later = !!onTonight && onTonight.on && /^(waiting|opening|writing|prepared)$/.test(onTonight.state);
  const button = $('#tonight-add');
  button.hidden = offPage || $('#letter-row').hidden || !onTonight || (onTonight.on && !later);
  button.textContent = later ? 'On tonight’s list ✓' : 'Get this ready for later';
  button.title = later
    ? 'See it on Applications'
    : aiSetUp
      ? 'Writes its cover letter and CV while you do something else, and fills the form when you come back to this tab. It never presses Submit.'
      : 'Fills the form when you come back to this tab. It never presses Submit.';
}

const readTonight = async () => {
  if (offPage || !tab) return;
  onTonight = await send({ type: 'jtf:night-on' }).catch(() => null);
  renderTonight();
};

/** Put this page on tonight's list: its letter and CV are written now, and its form filled when you come back to the tab. */
async function addTonight({ before = '' } = {}) {
  if (onTonight && onTonight.on && !before) return openPage('tracker/tracker.html');
  const consent = aiSetUp ? requestAiConsent() : null; // straight from the press
  const button = $('#tonight-add');
  button.disabled = true;
  if (consent) await consent;
  const r = await send({ type: 'jtf:night-add', before }).catch((err) => ({ error: String(err.message || err) }));
  button.disabled = false;
  if (r.ask) return showBefore(r.ask, true);
  const said = $('#tonight-said');
  said.classList.toggle('error', !!r.error);
  said.textContent =
    r.error ||
    (aiSetUp
      ? 'JobToFill is writing its cover letter and CV. The form is filled when you come back to this tab.'
      : 'The form is filled when you come back to this tab.');
  said.hidden = false;
  await readTonight();
  button.focus();
}

/** Show inline saved-card pills on checkout pages when more than one card is stored. */
function renderCardPicker() {
  const box = $('#card-picker');
  const pills = $('#card-pills');
  const show = !offPage && currentFormKind === 'checkout' && savedCards.length > 1;
  box.hidden = !show;
  if (!show) return pills.replaceChildren();
  pills.replaceChildren(
    ...savedCards.map((c) =>
      el('button', {
        type: 'button',
        className: 'card-pill',
        textContent: cardTitle(c),
        dataset: { cardId: c.id },
        attrs: { role: 'radio', 'aria-checked': String(selectedCardId === c.id) },
        onclick: () => {
          selectedCardId = c.id;
          for (const btn of $$('#card-pills .card-pill'))
            btn.setAttribute('aria-checked', String(btn.dataset.cardId === selectedCardId));
        },
      }),
    ),
  );
}

/** Read saved cards for the checkout card selector. */
async function renderCards() {
  const data = passwords
    ? await passwords.read().catch(() => ({ cards: [], defaultCardId: null }))
    : (await api.storage.local.get('passwords').catch(() => ({}))).passwords || { cards: [], defaultCardId: null };
  savedCards = Array.isArray(data.cards) ? data.cards : [];
  if (!selectedCardId || !savedCards.some((c) => c.id === selectedCardId)) {
    const def = passwords
      ? passwords.defaultCard(data)
      : savedCards.find((c) => c.id === data.defaultCardId) || savedCards[0];
    selectedCardId = (def && def.id) || null;
  }
  renderCardPicker();
}

/** Show a count pill ("Learn · N") on the Learn tool when post-fill user edits are waiting. */
function renderLearnBadge() {
  const badge = $('#learn-badge');
  const label = $('#learn-label');
  const show = !offPage && pendingEditsCount > 0;
  label.hidden = show;
  badge.hidden = !show;
  if (show) badge.textContent = `Learn · ${pendingEditsCount}`;
}

/** Update popup context and badges from stepState, fill or inspect responses. */
function applyPageState(st) {
  if (!st || typeof st !== 'object') return;
  if (st.formKind && CONTEXT_LABELS[st.formKind]) currentFormKind = st.formKind;
  if (typeof st.pendingEditsCount === 'number') pendingEditsCount = Math.max(0, st.pendingEditsCount);
  renderContext();
  renderCardPicker();
  renderLearnBadge();
}

/* ------------------------------------------------------------- profiles */

async function renderProfiles() {
  const { profiles, order, settings } = await store.loadAll();
  const select = $('#profile');
  select.replaceChildren(
    ...order.map((id) =>
      el('option', { value: id, textContent: profiles[id].name, selected: id === settings.activeProfileId }),
    ),
  );
  select.hidden = order.length < 2;
  select.title = `Active profile: ${(profiles[settings.activeProfileId] || {}).name || ''}`;
  renderSetupPrompt(profiles[settings.activeProfileId]);
}

/** A profile with no name and no email fills next to nothing: say so, with the way to set it up. */
function renderSetupPrompt(profile) {
  const p = profile || {};
  const named = (p.personal && (p.personal.firstName || p.personal.lastName)) || (p.contact && p.contact.email);
  $('#setup-profile').hidden = !!named;
}

/* --------------------------------------------- before an application is begun */

/** What there is to say of the page before anything is begun (lib/before.js); `loud`: it was asked just now. */
const showBefore = (view, loud = false) => drawBefore($('#before'), view, pressBefore, { loud });

const readBefore = async () => {
  if (offPage || !tab) return null;
  const r = await send({ type: 'jtf:before' }).catch(() => null);
  if ($('#before').hidden) showBefore(r && r.view);
  return r && r.view;
};

/** The one thing of all your applications that can't wait (a test due tonight), under what is said of this page. */
async function readPressing() {
  const { id, text } = (await send({ type: 'jtf:pressing' }).catch(() => null)) || {};
  const button = $('#pressing');
  button.hidden = !text;
  button.textContent = text || '';
  button.onclick = () => openPage('tracker/tracker.html', `#app-${id}`);
}

/**
 * A button of that question. One that begins something is pressed for you again, with the answer (Firefox asks for the
 * AI's permission only straight from the click); any other is the background's to do.
 */
async function pressBefore(id, view) {
  const begin = { fill, quick: quickApply, auto: autopilot, night: addTonight, answer: answerWithAi }[view.way];
  if (/^before-(anyway|other|carry)$/.test(id) && begin) {
    showBefore(null);
    return begin({ before: id });
  }
  const r = await send({ type: 'jtf:before-answer', press: id }).catch((err) => ({ said: String(err.message || err) }));
  if (!r || r.waiting) return window.close();
  showBefore(r.said ? { text: r.said } : null);
}

/* ----------------------------------------------------------------- fill */

function showResult(...nodes) {
  const box = $('#result');
  box.hidden = false;
  box.replaceChildren(...nodes.filter(Boolean));
}

const resultLine = (label, items) =>
  el(
    'p',
    { className: 'result-list' },
    el('b', { textContent: label + ' ' }),
    items.slice(0, 8).join(', ') + (items.length > 8 ? '…' : ''),
  );

/** The browser's own wording for a tab that went away or a page that didn't answer, as what to do about it. */
function explain(message) {
  if (/no tab with id|tab was closed/i.test(message))
    return 'The tab this was for has closed. Open the page again, then click the JobToFill button there.';
  if (/receiving end does not exist|could not establish connection/i.test(message))
    return 'The page didn’t answer: it may still be loading. Reload it, then try again.';
  return message;
}

async function jumpNextRequired(button) {
  const res = await send({ type: 'jtf:jump-next-required', action: 'jumpNextRequired' }).catch(() => null);
  if (res && typeof res.remaining === 'number') {
    if (res.remaining <= 0) button.closest('.required-row').hidden = true;
    else button.textContent = `${res.remaining} required left — jump to next`;
  }
}

function renderResult(r) {
  if (r.error)
    return showResult(
      el('div', { className: 'result-head' }, el('span', { className: 'pill bad', textContent: 'Can’t fill' })),
      el('p', { className: 'result-list', textContent: explain(r.error) }),
    );
  // A list of jobs, or the job's own page: what to do instead, in the background's words, and the page's own way there.
  if (r.nowhere) {
    const way = applyButton(r.apply);
    return showResult(
      el('div', { className: 'result-head', textContent: 'No application on this page.' }),
      el('p', { className: 'result-list', textContent: r.says }),
      way.length ? el('div', { className: 'result-actions' }, ...way) : null,
    );
  }
  // A page of questions none of the rules know (iCIMS's "Job Specific Questions") has fields: the AI's to answer.
  if (!r.detected && !r.unknown)
    return showResult(
      el('div', { className: 'result-head', textContent: 'No form fields found on this page.' }),
      el('p', {
        className: 'result-list',
        textContent:
          'If the form is still loading, or opens after a click (“Apply”, “Start application”), open it and try again.',
      }),
    );

  const skipped = r.skipped
    ? el('span', {
        className: 'pill',
        textContent: `${r.skipped} already set`,
        title: 'Fields that already had a value were left alone. Turn on “Overwrite” in settings to replace them.',
      })
    : null;
  const actions = el(
    'div',
    { className: 'result-actions' },
    r.undoable ? el('button', { className: 'small', type: 'button', textContent: 'Undo', onclick: undo }) : null,
    r.missing.length
      ? el('button', {
          className: 'small ghost',
          type: 'button',
          textContent: 'Complete profile',
          onclick: () => openOptions(sectionFor(r.missingTypes[0])),
        })
      : null,
    // What a fill asks about the CV and letter: “Tailor it for this job”, “Try again”, “Attach my usual CV”.
    ...cardButtons(r.actions),
    ...applyButton(r.apply),
  );
  const emptyReq = Number(r.emptyRequiredCount) || 0;
  const jumpButton = emptyReq
    ? el('button', {
        id: 'jump-required',
        className: 'link small jump-required',
        type: 'button',
        textContent: `${emptyReq} required left — jump to next`,
        onclick: () => jumpNextRequired(jumpButton),
      })
    : null;
  showResult(
    el(
      'div',
      { className: 'result-head' },
      el('span', { className: 'count', textContent: String(r.filled) }),
      el('span', { textContent: r.filled === 1 ? 'field filled' : 'fields filled' }),
      skipped,
    ),
    jumpButton ? el('p', { className: 'result-list required-row' }, jumpButton) : null,
    r.missing.length ? resultLine('Missing from your profile:', r.missing) : null,
    r.unmatched.length ? resultLine('No matching option:', r.unmatched) : null,
    r.check && r.check.length ? resultLine('Check (outlined in red):', r.check) : null,
    r.consents ? consentLine(r.consents) : null,
    r.ticked
      ? el('p', {
          className: 'result-list',
          textContent: `Ticked ${r.ticked === 1 ? 'an acknowledgement box' : `${r.ticked} acknowledgement boxes`}: untick any you don’t agree to.`,
        })
      : null,
    r.letter
      ? el('p', {
          className: 'result-list',
          textContent: `Used the cover letter you wrote for ${r.letter.company || 'this job'}.`,
        })
      : r.wantsLetter && !r.held
        ? el(
            'p',
            { className: 'result-list' },
            'This form asks for a cover letter. ',
            el('button', {
              className: 'link',
              type: 'button',
              textContent: 'Write one for this job',
              onclick: writeLetter,
            }),
          )
        : null,
    ...r.notes.map((note) => el('p', { className: 'result-list', textContent: note })),
    actions.children.length ? actions : null,
  );
  renderAi(r.ai || null);
  // The AI step may already have moved on by the time the fill's own reply arrives.
  if (r.ai && r.ai.status === 'running')
    send({ type: 'jtf:ai-status' })
      .then((st) => st && st.run && renderAi(st.run))
      .catch(() => {});
}

/* ----------------------------------------------------------- AI answers */

const STAGES = {
  job: 'Reading the job…',
  writing: 'Writing answers…',
  asking: 'Writing answers…',
  checking: 'Checking every fact…',
  fixing: 'Fixing what didn’t pass the checks…',
  filling: 'Filling them in…',
};

function aiButton(text, onclick, primary) {
  return el('button', { type: 'button', className: primary ? 'small primary' : 'small', textContent: text, onclick });
}

/** Ask the background to answer what's left on the page (consent first in Firefox, straight from the click). */
async function answerWithAi({ before = '' } = {}) {
  const consent = requestAiConsent();
  if (!(await consent)) return renderAi({ status: 'consent', asked: 0 });
  renderAi({ status: 'running', stage: 'job', asked: 0 });
  const r = await send({ type: 'jtf:ai-answer', before });
  if (r && r.ask) {
    renderAi(null);
    return showBefore(r.ask, true);
  }
  if (r && r.error) renderAi({ status: 'error', error: r.error, code: 'page' });
  else if (r) renderAi(r);
}

/** The words of the person's own an answer rests on, two at most, so they can see why it says what it says; '' for none. */
const yours = (evidence) =>
  (evidence || [])
    .filter((e) => e.from === 'material')
    .slice(0, 2)
    .map((e) => `“${e.quote.length > 110 ? `${e.quote.slice(0, 109).trimEnd()}…` : e.quote}”`)
    .join(' · ');

/** What the AI's answers knew of the job: the page its description was read from, or that none was found. */
const jobLine = (found) =>
  found.url && found.quality !== 'none'
    ? sourceLine(found)
    : [
        'JobToFill found no description of this job, so the answers draw on your material and the form alone. ',
        el('button', {
          className: 'link',
          type: 'button',
          textContent: 'Give it the description',
          onclick: writeLetter,
        }),
      ];

/** The AI step's card: progress while it runs, then what it answered and what it left for you. */
function renderAi(run) {
  const box = $('#ai');
  // Several times a second while the model writes: only its own line changes then, and Stop stays under the pointer.
  const now = run && run.status === 'running' ? [run.asked, run.stage, run.company].join('|') : '';
  if (now && box.dataset.run === now) return void ($('.ai-doing', box).textContent = run.doing || '');
  box.dataset.run = now;
  if (run && run.status === 'done' && !run.asked) {
    box.hidden = false;
    box.replaceChildren(el('p', { className: 'result-list', textContent: 'No empty questions left on this page.' }));
    return;
  }
  if (!run || (!run.asked && !NOT_ASKED[run.status] && run.status !== 'running' && run.status !== 'error')) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const head = el('div', { className: 'card-head' });
  const body = [];
  if (run.status === 'running') {
    head.append(
      el('h2', {
        className: 'ai-busy',
        textContent: run.asked ? `AI: ${plural(run.asked, 'question')}` : 'AI answers',
      }),
      aiButton('Stop', () => send({ type: 'jtf:ai-stop' })),
    );
    body.push(
      el('p', {
        className: 'result-list',
        textContent: (STAGES[run.stage] || 'Working…') + (run.company ? ` (${run.company})` : ''),
      }),
      // Never read out: "1,240 characters so far" would talk over the stage above, the fill's result and Stop.
      el('p', { className: 'result-list ai-doing', textContent: run.doing || '', attrs: { 'aria-live': 'off' } }),
    );
  } else if (NOT_ASKED[run.status]) {
    head.append(el('h2', { textContent: run.asked ? `${plural(run.asked, 'question')} still empty` : 'AI answers' }));
    const act = {
      setup: () => aiButton('Set up AI answers', () => openOptions('letters'), true),
      'opt-in-required': () => aiButton('Open AI settings', () => openOptions('letters')),
      'blocked-form-kind': () => null,
    }[run.status];
    const button = act ? act() : aiButton('Answer them with AI', () => answerWithAi(), true);
    body.push(el('p', { className: 'result-list', textContent: NOT_ASKED[run.status] }));
    if (button) body.push(el('div', { className: 'result-actions' }, button));
  } else if (run.status === 'error') {
    head.append(
      el('h2', { textContent: 'AI answers' }),
      aiButton('Try again', () => answerWithAi()),
    );
    const said = el('p', { className: 'result-list' });
    tell(said, run.error || 'Something went wrong.', { url: run.url });
    body.push(said);
    // A rejected key, a model that's gone, credit run out: all put right in the AI settings.
    if (!NOT_SETTINGS.has(run.code))
      body.push(
        el(
          'div',
          { className: 'result-actions' },
          aiButton('Open AI settings', () => openOptions('letters')),
        ),
      );
  } else {
    const filled = run.filled || 0;
    head.append(
      el('h2', {
        textContent: filled ? `AI answered ${plural(filled, 'question')}` : 'AI answers',
      }),
      aiButton('Answer empty ones', () => answerWithAi()),
    );
    if (filled)
      body.push(
        el('p', {
          className: 'result-list',
          textContent:
            'Outlined in dashed orange on the page. Read each one before you submit.' +
            (run.cost ? ` (AI cost: $${run.cost.toFixed(4)})` : ''),
        }),
      );
    if (filled && run.fallback) {
      const said = el('p', { className: 'result-list' });
      tell(said, `${run.fallback.to} stood in: ${run.fallback.reason.replace(/\.$/, '')}.`, { url: run.fallback.url });
      body.push(said);
    }
    if (run.job) body.push(el('p', { className: 'result-list small' }, ...jobLine(run.job)));
    const items = (run.items || []).filter((i) => i.filled);
    if (items.length)
      body.push(
        el(
          'ul',
          { className: 'ai-list' },
          items.map((i) =>
            el(
              'li',
              {},
              el('div', { className: 'learn-q', textContent: i.question }),
              el('div', { className: 'ai-a', textContent: Array.isArray(i.value) ? i.value.join('; ') : i.value }),
              i.warnings && i.warnings.length
                ? el('div', { className: 'ai-warn', textContent: i.warnings.join(' · ') })
                : null,
              yours(i.evidence)
                ? el('div', { className: 'ai-note', textContent: `from your material: ${yours(i.evidence)}` })
                : null,
              i.reused
                ? el('div', { className: 'ai-note', textContent: 'written earlier for this application' })
                : null,
            ),
          ),
        ),
      );
    const left = (run.skipped || []).filter((x) => x.question && !x.asIs);
    if (left.length)
      body.push(
        el(
          'details',
          { className: 'ai-left' },
          el('summary', { textContent: `${plural(left.length, 'question')} left for you` }),
          el(
            'ul',
            {},
            left.map((x) => el('li', {}, el('b', { textContent: x.question }), ` — ${x.reason}`)),
          ),
          left.some((x) => x.withheld === 'guidance' || /material|guidance/.test(x.reason))
            ? el(
                'p',
                { className: 'result-list' },
                'Tell the AI how to answer these once: ',
                el('button', {
                  className: 'link',
                  type: 'button',
                  textContent: 'answer guidance',
                  onclick: () => openOptions('letters'),
                }),
                '.',
              )
            : null,
        ),
      );
  }
  box.replaceChildren(head, ...body);
}

/** "Privacy notice" style checkboxes are left alone unless the person opts in, right here or in settings. */
function consentLine(n) {
  return el(
    'p',
    { className: 'result-list' },
    `${n === 1 ? 'One acknowledgement box is' : `${n} acknowledgement boxes are`} left for you to tick. `,
    el('button', {
      className: 'link',
      type: 'button',
      textContent: 'Always tick these',
      title:
        'Tick privacy-notice and “I confirm” boxes from now on (never marketing opt-ins). You can turn this off in settings.',
      onclick: async () => {
        await store.saveSettings({ consents: true });
        await fill();
      },
    }),
  );
}

// An AI key is set up (read when the popup opens): Fill this page then asks Firefox's permission for it from the click.
let aiSetUp = false;

async function fill({ before = '' } = {}) {
  // Straight from the click, before any wait: Firefox only asks for a permission then.
  const consent = aiSetUp ? requestAiConsent() : Promise.resolve(false);
  const button = $('#fill');
  const label = button.firstElementChild;
  button.disabled = true;
  button.classList.add('busy');
  label.textContent = 'Filling…';
  try {
    tab = tab || (await tabFound);
    // The rules, the AI's answers (whatever "Answer new questions with AI" says: this button is the one that answers
    // everything), then a check of the page (the run card below says how that goes).
    await consent;
    const msg = { type: 'jtf:fill', action: 'fill', check: true, ai: true, before };
    if (currentFormKind === 'checkout' && selectedCardId) msg.cardId = selectedCardId;
    const res = await send(msg);
    if (res && res.ask) return showBefore(res.ask, true);
    showBefore(null);
    applyPageState(res);
    renderResult(res);
  } catch (err) {
    renderResult({ error: String(err.message || err) });
  } finally {
    button.disabled = offPage;
    button.classList.remove('busy');
    label.textContent = 'Fill this page';
  }
}

/** The cover letter studio, for the application in this tab. */
function writeLetter() {
  api.tabs.create({ url: api.runtime.getURL('studio/studio.html') + '?tab=' + tab.id });
  window.close();
}

/* ---------------------------------------------------------- quick apply */

/**
 * How the letter and CV of this tab's application stand (the background knows whose page it is), what the job was read
 * from, and the small "Last quick apply" tab when a result is kept.
 */
async function renderQuick() {
  const [view, record] = await Promise.all([
    tab && !offPage ? send({ type: 'jtf:desk' }).catch(() => null) : null,
    store.getQuickApply(),
  ]);
  $('#quick-last').hidden = !record;
  const desk = view && view.desk;
  const line = $('#quick-status');
  line.hidden = !desk;
  line.classList.toggle('error', !!(view && view.bad));
  if (desk)
    tell(
      line,
      view.text ||
        { running: `Quick apply: ${desk.message}`, done: `Quick apply ${desk.message}. Review before submitting.` }[
          desk.state
        ] ||
        desk.message,
      { url: view.url },
    );
  const buttons = cardButtons(view && view.actions);
  $('#quick-actions').hidden = !buttons.length;
  $('#quick-actions').replaceChildren(...buttons);
  renderFound(desk && desk.found);
  // Never back on for a page JobToFill can't run on (init turned it off).
  quickRunning = !!desk && /^(queued|running)$/.test(desk.state);
  $('#quick-apply').disabled = offPage || quickRunning;
  renderContext();
}

/** The page a job's description was read from, how much of the job it gives, and a way to give another. */
function renderFound(found) {
  const line = $('#quick-job');
  line.hidden = !found || !found.url;
  if (!line.hidden)
    line.replaceChildren(
      ...sourceLine(found),
      ' ',
      el('button', {
        className: 'link',
        type: 'button',
        textContent: 'Wrong job? Paste it',
        onclick: () => pressCard('paste'),
      }),
    );
}

const WHOLE = {
  full: 'the whole description',
  partial: 'part of the description',
  thin: 'it says little about the work',
};

/** “Job description: careers.acme.com (412 words, the whole description)”, the address a link. */
function sourceLine(found) {
  let host = found.url;
  try {
    host = new URL(found.url).hostname.replace(/^www\./, '');
  } catch (err) {
    /* not an address: said as it is */
  }
  const how = [found.words ? plural(found.words, 'word') : '', WHOLE[found.quality] || ''].filter(Boolean).join(', ');
  return [
    'Job description: ',
    el('a', { href: found.url, target: '_blank', rel: 'noopener', textContent: host, title: found.title || '' }),
    how ? ` (${how}).` : '.',
  ];
}

const cardButtons = (actions) =>
  (actions || []).map(({ id, label }) =>
    el('button', { className: 'small', type: 'button', textContent: label, onclick: () => pressCard(id) }),
  );

/** The page's own way to its application (“Apply now”), opened beside it: nothing on the page itself is pressed. */
const applyButton = (apply) =>
  apply && apply.url
    ? [
        el('button', {
          className: 'small',
          type: 'button',
          textContent: `Open “${apply.text}”`,
          title: apply.url,
          onclick: () => {
            api.tabs.create({ url: apply.url, windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id });
            window.close();
          },
        }),
      ]
    : [];

/** A button of the card: the background does it (the AI's permission, in Firefox, asked straight from the click). */
async function pressCard(press) {
  if (/^(retry|tailor|paste|anew)$/.test(press) && !(await requestAiConsent())) return;
  const r = await send({ type: 'jtf:card', press }).catch((err) => ({ error: err.message }));
  if (r && r.error) return showQuickError(new Error(r.error));
  await renderQuick();
}

/**
 * Quick apply: everything the application needs, without stopping to ask. The AI work runs in a background
 * tab (the studio page) that the background opens. If the AI key, its consent or site access is missing, the
 * normal studio opens instead so its setup cards can ask. The consent prompt must come straight from the click.
 */
async function quickApply({ before = '' } = {}) {
  const consent = requestAiConsent();
  const line = $('#quick-status');
  line.hidden = false;
  line.classList.remove('error');
  line.textContent = 'Quick apply: starting…';
  const [granted, access, config] = await Promise.all([consent, hasSiteAccess(), store.aiConfig()]);
  if (!granted || !access || ai.problem(config) || !(await hasAiConsent())) return writeLetter();
  const r = await send({ type: 'jtf:quick-start', before });
  if (r && r.ask) {
    line.hidden = true;
    return showBefore(r.ask, true);
  }
  if (r && r.error) {
    line.classList.add('error');
    line.textContent = r.error;
    const way = applyButton(r.apply);
    $('#quick-actions').replaceChildren(...way);
    $('#quick-actions').hidden = !way.length;
  } else await renderQuick();
}

/* ---------------------------------------------------------- apply for me */

const RUN_NAMES = { fill: 'Fill this page', quick: 'Fill + letter & CV', auto: 'Apply for me' };
const RUN_KEPT = 30 * 60e3;
const capital = (t) => String(t || '').replace(/^./, (c) => c.toUpperCase());

/**
 * The latest run on this tab: Fill this page's check, Fill + letter & CV's, or Apply for me going through the steps.
 * While it runs, what it is doing and Stop; then how it ended, and what is left for you and why.
 */
function renderRun(run) {
  const card = $('#run');
  const stale = run && run.state !== 'running' && Date.now() - (run.finishedAt || run.startedAt) > RUN_KEPT;
  if (!run || stale) {
    card.hidden = true;
    return;
  }
  const running = run.state === 'running';
  const verdict = running
    ? null
    : run.state === 'done'
      ? run.kind === 'auto' && run.final
        ? ['ok', 'Ready to submit']
        : ['ok', 'Done']
      : run.state === 'error'
        ? ['bad', 'Stopped']
        : ['warn', 'Needs you'];
  const step = run.total ? ` · step ${run.step} of ${run.total}` : '';
  const head = el(
    'div',
    { className: 'run-head' },
    el('span', { className: running ? 'run-busy' : '', textContent: (RUN_NAMES[run.kind] || 'JobToFill') + step }),
    el('span', { className: 'grow' }),
    verdict ? el('span', { className: `pill ${verdict[0]}`, textContent: verdict[1] }) : null,
    running
      ? el('button', {
          className: 'small',
          type: 'button',
          textContent: 'Stop',
          onclick: () => send({ type: 'jtf:run-stop' }).catch(() => {}),
        })
      : null,
  );
  const message = el('p', { className: 'run-msg', textContent: capital(run.message || (running ? 'starting…' : '')) });
  // One field the message already names needs no list under it.
  const named = run.left && run.left.length === 1 && String(run.message || '').includes(run.left[0].question);
  const left =
    !running && run.left && run.left.length && !named
      ? el(
          'ul',
          { className: 'run-left' },
          ...run.left.slice(0, 6).map((x) => el('li', {}, el('b', { textContent: x.question }), ` — ${x.why}`)),
        )
      : null;
  // replaceChildren writes a null as the text "null": only what there is goes in.
  const buttons = running ? [] : [...cardButtons(run.card && run.card.actions), ...applyButton(run.apply)];
  const actions = buttons.length ? el('div', { className: 'result-actions' }, ...buttons) : null;
  card.replaceChildren(...[head, message, left, actions].filter(Boolean));
  card.hidden = false;
  $('#autopilot').disabled = offPage || (running && run.kind === 'auto');
}

/**
 * Apply for me: the whole application, step by step, up to the one that submits (never that). It runs in the
 * background; the card says where it is. Firefox's AI permission is asked straight from the click; without it (or
 * without an AI key) it still fills what your profile answers, and says so.
 */
async function autopilot({ before = '' } = {}) {
  const consent = requestAiConsent();
  tab = tab || (await tabFound);
  renderRun({ kind: 'auto', state: 'running', message: 'starting…', startedAt: Date.now() });
  await consent;
  const r = await send({ type: 'jtf:autopilot', before });
  if (r && r.ask) {
    renderRun(null);
    return showBefore(r.ask, true);
  }
  if (r && r.error) renderRun({ kind: 'auto', state: 'error', message: r.error, startedAt: Date.now() });
}

function showQuickError(err) {
  const line = $('#quick-status');
  line.hidden = false;
  line.classList.add('error');
  line.textContent = String((err && err.message) || err);
}

function openLastQuick() {
  api.tabs.create({ url: api.runtime.getURL('quick/quick.html') });
  window.close();
}

/** The page map viewer for this tab, in a new tab beside it: the page as JobToFill and the AI see it. */
function openPageMap() {
  const url = api.runtime.getURL('map/map.html') + '?tab=' + tab.id;
  api.tabs.create({ url, windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id });
  window.close();
}

/** The list that stays open beside the page (panel/): opened first thing in the click, or the browser refuses. */
function openPanel() {
  beside.open(tab).then(
    () => window.close(),
    (err) => {
      $('#page-note').textContent = `The panel couldn’t be opened: ${err.message || err}`;
      $('#page-note').hidden = false;
    },
  );
}

/**
 * Discover: firms that keep a low profile, and the watchlist. A Discover tab already open is brought forward rather
 * than a second opened: the Review queue works in one tab at a time, and a second would show it as open elsewhere.
 */
async function openDiscover(hash) {
  return openPage('discover/discover.html', hash);
}

/** An extension page, brought forward when a tab already shows it (Discover, the application tracker). */
async function openPage(path, hash) {
  const url = api.runtime.getURL(path);
  const open = api.runtime.getContexts ? await api.runtime.getContexts({ contextTypes: ['TAB'] }).catch(() => []) : [];
  const there = open.find((c) => c.tabId >= 0 && String(c.documentUrl || '').split(/[?#]/)[0] === url);
  // Closed meanwhile: a new one, then.
  const shown =
    there &&
    (await api.tabs
      .update(there.tabId, { active: true, ...(hash ? { url: url + hash } : {}) })
      .then(() => api.windows.update(there.windowId, { focused: true }).catch(() => null))
      .then(
        () => true,
        () => false,
      ));
  if (!shown) await api.tabs.create({ url: url + (hash || '') });
  window.close();
}

/** New roles at watched firms (the number on the toolbar button). */
async function renderWatchNews() {
  const list = await store.getWatchlist();
  if (!list.length) return;
  const states = await store.getWatchStates(list.map((w) => w.id));
  const fresh = Object.values(states).reduce((n, s) => n + ((s && s.fresh && s.fresh.length) || 0), 0);
  if (!fresh) return;
  $('#watch-news-text').textContent = `${fresh} new on your watchlist`;
  $('#watch-news').hidden = false;
}

/**
 * Applications from before JobToFill could tell whether one was sent: only you know, and Applications asks. Not under
 * the same question of this page's own (`view`: “You filled this in on 20 December. Did you send it?”): one at a time.
 */
async function renderEarlier(view) {
  const { count, since } = (await send({ type: 'jtf:earlier' }).catch(() => null)) || {};
  if (!count || /^(filled|pressed)$/.test(((await view) || {}).kind)) return;
  const day = new Date(since).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  $('#earlier-text').textContent = `Did you send ${count === 1 ? 'this application' : `these ${count} applications`}?`;
  $('#earlier-why').textContent =
    `Filled before ${day}, when JobToFill couldn’t tell yet. None is deleted before you’ve looked.`;
  $('#earlier').hidden = false;
}

async function undo() {
  const r = await send({ type: 'jtf:undo' });
  showResult(el('p', { className: 'result-list', textContent: r.error || `Restored ${plural(r.undone, 'field')}.` }));
}

async function inspect() {
  const r = await send({ type: 'jtf:inspect' });
  if (r.error) return renderResult(r);
  applyPageState(r);
  const button = $('#inspect');
  button.setAttribute('aria-pressed', String(!!r.on));
  button.querySelector('span').textContent = r.on ? `Hide labels (${r.detected} found)` : 'Show detected fields';
}

/* ------------------------------------------------------------- snapshot */

/** A copy of the page's form without the person's details, saved to their disk for a bug report. */
async function snapshot() {
  const button = $('#snapshot');
  const status = $('#snapshot-status');
  button.disabled = true;
  status.hidden = false;
  status.classList.remove('error');
  status.textContent = 'Saving…';
  try {
    tab = tab || (await tabFound);
    const r = await send({ type: 'jtf:snapshot' });
    if (r && r.error) throw new Error(r.error);
    status.textContent = 'Snapshot saved';
  } catch (err) {
    status.classList.add('error');
    status.textContent = String((err && err.message) || err);
  } finally {
    button.disabled = false;
  }
}

/* ---------------------------------------------------------------- learn */

const LEARN_EMPTY_DEFAULT = 'Nothing new to learn here. Type your answers into the form first, then try again.';

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch (err) {
    return '';
  }
}

/** Normalise both Contract 4 bucketed responses and legacy { suggestions } into three groups. */
function normalizeLearn(r, tabUrl) {
  const fallbackHost = hostOf(tabUrl);
  const hasBuckets = Array.isArray(r.profileFill) || Array.isArray(r.profileUpdate) || Array.isArray(r.customAnswers);
  const out = hasBuckets
    ? {
        profileFill: (r.profileFill || []).map((x) => ({
          bucket: 'fill',
          path: x.path,
          label: x.label || x.question || x.path,
          value: x.value,
          checked: true,
        })),
        profileUpdate: (r.profileUpdate || []).map((x) => ({
          bucket: 'update',
          path: x.path,
          label: x.label || x.question || x.path,
          oldValue: x.oldValue || '',
          value: x.value,
          checked: false,
        })),
        customAnswers: (r.customAnswers || []).map((x) => ({
          bucket: 'custom',
          question: x.question,
          answer: x.answer != null ? x.answer : x.value,
          host: x.host || fallbackHost,
          kind: x.kind || 'text',
          scope: x.suggestedScope === 'host' && (x.host || fallbackHost) ? 'host' : 'any',
          replaces: x.replaces || null,
          checked: x.checked !== false,
        })),
        skippedSensitive: Number(r.skippedSensitive) || 0,
      }
    : (() => {
        const profileFill = [];
        const profileUpdate = [];
        const customAnswers = [];
        for (const s of r.suggestions || r.items || []) {
          if (s.kind === 'profile') {
            if (s.oldValue)
              profileUpdate.push({
                bucket: 'update',
                path: s.path,
                label: s.label || s.question || s.path,
                oldValue: s.oldValue,
                value: s.value,
                checked: false,
              });
            else
              profileFill.push({
                bucket: 'fill',
                path: s.path,
                label: s.label || s.question || s.path,
                value: s.value,
                checked: true,
              });
          } else {
            customAnswers.push({
              bucket: 'custom',
              question: s.question,
              answer: s.answer != null ? s.answer : s.value,
              host: s.host || fallbackHost,
              kind: s.kind || 'text',
              scope: s.suggestedScope === 'host' && (s.host || fallbackHost) ? 'host' : 'any',
              replaces: s.replaces || null,
              checked: s.checked !== false,
            });
          }
        }
        return { profileFill, profileUpdate, customAnswers, skippedSensitive: Number(r.skippedSensitive) || 0 };
      })();
  // When the person explicitly clicked Learn with only one short host-scoped answer on the page, pre-tick it
  // (still scoped to this site) so "Save selected" works in one click; multi-item sheets and long essays stay unticked.
  if (
    !out.profileFill.length &&
    !out.profileUpdate.length &&
    out.customAnswers.length === 1 &&
    !out.customAnswers[0].checked &&
    String(out.customAnswers[0].answer || '').trim().length <= 160
  ) {
    out.customAnswers[0].checked = true;
  }
  return out;
}

async function learn() {
  const r = await send({ type: 'jtf:learn' });
  if (r.error) return renderResult(r);
  const { profileFill, profileUpdate, customAnswers, skippedSensitive } = normalizeLearn(r, tab && tab.url);
  learnEntries = [];
  const nodes = [];

  const addGroup = (title, list, renderItem) => {
    if (!list.length) return;
    nodes.push(el('li', { className: 'learn-group-head', attrs: { role: 'presentation' }, textContent: title }));
    for (const item of list) {
      const index = learnEntries.push(item) - 1;
      nodes.push(renderItem(item, index));
    }
  };

  addGroup('Add to profile', profileFill, (item, index) =>
    el(
      'li',
      { className: 'learn-item', dataset: { bucket: 'fill' } },
      el(
        'label',
        {},
        el('input', { type: 'checkbox', checked: item.checked, dataset: { index: String(index) } }),
        el(
          'span',
          {},
          el('div', { className: 'learn-q', textContent: item.label }),
          el('div', { className: 'learn-a', textContent: item.value }),
        ),
      ),
    ),
  );

  addGroup('Update profile', profileUpdate, (item, index) =>
    el(
      'li',
      { className: 'learn-item', dataset: { bucket: 'update' } },
      el(
        'label',
        {},
        el('input', { type: 'checkbox', checked: item.checked, dataset: { index: String(index) } }),
        el(
          'span',
          {},
          el('div', { className: 'learn-q', textContent: item.label }),
          el(
            'div',
            { className: 'learn-diff' },
            el('span', { className: 'learn-old', textContent: item.oldValue }),
            ' → ',
            el('span', { className: 'learn-new', textContent: item.value }),
          ),
        ),
      ),
    ),
  );

  addGroup('Save as reusable answer', customAnswers, (item, index) => {
    const scopeBtn = el('button', {
      type: 'button',
      className: 'learn-scope',
      textContent: item.scope === 'host' ? 'This site only' : 'Any site',
      disabled: !item.host,
      title: item.host ? `Toggle between any site and ${item.host}` : 'Site address unavailable',
      attrs: { 'aria-pressed': String(item.scope === 'host') },
      onclick: () => {
        item.scope = item.scope === 'host' ? 'any' : 'host';
        scopeBtn.textContent = item.scope === 'host' ? 'This site only' : 'Any site';
        scopeBtn.setAttribute('aria-pressed', String(item.scope === 'host'));
      },
    });
    return el(
      'li',
      { className: 'learn-item', dataset: { bucket: 'custom' } },
      el(
        'label',
        {},
        el('input', { type: 'checkbox', checked: item.checked, dataset: { index: String(index) } }),
        el(
          'span',
          {},
          el('div', { className: 'learn-q', textContent: item.question }),
          el('div', { className: 'learn-a', textContent: item.answer }),
        ),
      ),
      el('div', { className: 'learn-scope-row' }, scopeBtn),
    );
  });

  $('#learn-panel').hidden = false;
  $('#learn-empty').textContent = LEARN_EMPTY_DEFAULT;
  $('#learn-empty').hidden = learnEntries.length > 0;
  $('#learn-save').hidden = learnEntries.length === 0;
  const skippedNote = $('#learn-skipped');
  skippedNote.hidden = !skippedSensitive;
  if (skippedSensitive)
    skippedNote.textContent = `Skipped ${plural(skippedSensitive, 'sensitive field')} (passwords, cards or opt-ins).`;
  $('#learn-list').replaceChildren(...nodes);
}

/** Local fallback when the background doesn't expose saveLearned yet. */
async function saveLearnedFallback(profile, profilePatches, customAnswers) {
  if (typeof store.mergeLearned === 'function') {
    await store.mergeLearned(profile.id, { profilePatches, customAnswers });
    return profile.name;
  }
  for (const p of profilePatches) if (p.path) util.setPath(profile, p.path, p.value);
  const now = new Date().toISOString();
  for (const c of customAnswers) {
    const scope = c.scope === 'host' ? 'host' : 'any';
    const host = scope === 'host' ? c.host || '' : '';
    const normQ = util.normalize(c.question);
    const existing =
      (c.replaces && profile.customAnswers.find((a) => a.id === c.replaces)) ||
      profile.customAnswers.find(
        (a) =>
          util.normalize(a.question) === normQ &&
          (a.scope || 'any') === scope &&
          (a.host || '').toLowerCase() === host.toLowerCase(),
      );
    if (existing) {
      existing.answer = c.answer;
      existing.scope = scope;
      existing.host = host;
      existing.matchMode = existing.matchMode || c.matchMode || 'smart';
      existing.source = existing.source || 'learned';
      existing.updatedAt = now;
    } else {
      profile.customAnswers.push({
        id: util.uid(),
        question: c.question,
        answer: c.answer,
        scope,
        host,
        matchMode: c.matchMode || 'smart',
        source: 'learned',
        updatedAt: now,
      });
    }
  }
  await store.saveProfile(profile);
  return profile.name;
}

async function saveLearned() {
  const picked = $$('#learn-list input[type="checkbox"]:checked').map((input) => learnEntries[+input.dataset.index]);
  if (!picked.length) return;
  const { profile } = await store.getActive();
  const profilePatches = picked
    .filter((s) => s.bucket === 'fill' || s.bucket === 'update')
    .map((s) => ({ path: s.path, value: s.value }));
  const customAnswers = picked
    .filter((s) => s.bucket === 'custom')
    .map((s) => ({
      question: s.question,
      answer: s.answer,
      scope: s.scope === 'host' ? 'host' : 'any',
      host: s.scope === 'host' ? s.host || '' : '',
      matchMode: 'smart',
      source: 'learned',
      ...(s.replaces ? { replaces: s.replaces } : {}),
    }));
  const res = await send({
    type: 'jtf:save-learned',
    action: 'saveLearned',
    profileId: profile.id,
    profilePatches,
    customAnswers,
  }).catch(() => null);
  let profileName = (res && res.profileName) || profile.name;
  if (!res || !res.ok) profileName = await saveLearnedFallback(profile, profilePatches, customAnswers);
  pendingEditsCount = 0;
  renderLearnBadge();
  $('#learn-list').replaceChildren();
  $('#learn-skipped').hidden = true;
  $('#learn-save').hidden = true;
  $('#learn-empty').hidden = false;
  $('#learn-empty').textContent = `Saved ${plural(picked.length, 'item')} to “${profileName}”.`;
}

/* --------------------------------------------------------------- access */

async function renderAccess() {
  $('#access').hidden = await hasSiteAccess();
}

async function allowAccess() {
  // requestSiteAccess() must run before any await so Firefox still sees the click.
  if (await requestSiteAccess()) $('#access').hidden = true;
}

/* ----------------------------------------------------------------- init */

async function init() {
  // popup.html?tab=<id> targets a specific tab (useful when the popup is opened as a page for debugging).
  const forced = new URLSearchParams(location.search).get('tab');
  tabFound = forced
    ? api.tabs.get(+forced)
    : api.tabs.query({ active: true, currentWindow: true }).then((tabs) => tabs[0]);
  // Ready at once: a Fill pressed while the popup is still starting waits for the tab instead of doing nothing.
  $('#fill').addEventListener('click', () => fill());
  tab = await tabFound;

  $('#version').textContent = 'v' + api.runtime.getManifest().version;
  const shortcut = await fillShortcut();
  $('#shortcut').textContent = shortcut;
  $('#shortcut').hidden = !shortcut;

  offPage = !tab || !/^(https?|file):/.test(tab.url || '');
  if (offPage) {
    for (const id of [
      '#fill',
      '#open-panel',
      '#inspect',
      '#learn',
      '#pagemap',
      '#write-letter',
      '#quick-apply',
      '#autopilot',
      '#snapshot',
    ])
      $(id).disabled = true;
    $('#page-note').hidden = false;
    $('#fill').setAttribute('aria-describedby', 'page-note');
  }

  // Told now which page the panel is for: the click itself may only open it.
  if (!offPage) beside.ready(tab).catch(() => {});
  $('#open-panel').addEventListener('click', openPanel);
  $('#job-tools-toggle').addEventListener('click', () => {
    jobToolsOpen = !jobToolsOpen;
    renderContext();
  });
  $('#tonight-add').addEventListener('click', () => addTonight());
  $('#write-letter').addEventListener('click', writeLetter);
  $('#quick-apply').addEventListener('click', () => quickApply().catch((err) => showQuickError(err)));
  $('#autopilot').addEventListener('click', () =>
    autopilot().catch((err) => renderRun({ kind: 'auto', state: 'error', message: String(err.message || err) })),
  );
  $('#quick-last').addEventListener('click', openLastQuick);
  const onStorage = (changes) => {
    if (changes.quickStatus || changes.quickApply) renderQuick();
    if (changes.passwords) renderCards();
  };
  api.storage.onChanged.addListener(onStorage);
  $('#inspect').addEventListener('click', inspect);
  $('#learn').addEventListener('click', learn);
  $('#snapshot').addEventListener('click', snapshot);
  $('#jobs').addEventListener('click', () => openPage('tracker/jobs.html'));
  $('#discover').addEventListener('click', () => openDiscover());
  $('#applications').addEventListener('click', () => openPage('tracker/tracker.html'));
  $('#pagemap').addEventListener('click', openPageMap);
  $('#watch-news-open').addEventListener('click', () => openDiscover('#watch'));
  $('#earlier-open').addEventListener('click', () => openPage('tracker/tracker.html'));
  $('#earlier-later').addEventListener('click', async () => {
    $('#earlier').hidden = true;
    await store.setTidy({ hinted: Date.now() });
  });
  $('#learn-save').addEventListener('click', saveLearned);
  $('#learn-close').addEventListener('click', () => ($('#learn-panel').hidden = true));
  $('#open-options').addEventListener('click', () => openOptions());
  $('#access-allow').addEventListener('click', allowAccess);
  $('#restore-open').addEventListener('click', () => openOptions('backup'));
  $('#setup-profile-open').addEventListener('click', () => openOptions('personal'));
  $('#profile').addEventListener('change', async (e) => {
    await store.setActive(e.target.value);
    $('#result').hidden = true;
    await renderProfiles();
  });

  aiSetUp = !ai.problem(await store.aiConfig().catch(() => ({})));
  // After a re-add, the background found the old backup file and is waiting for a restore.
  $('#restore').hidden = !(await store.getBackupInfo()).paused;

  // The AI step runs on in the background: show where it is, and what it did on the last fill of this tab.
  api.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'jtf:ai-progress' && tab && msg.tabId === tab.id) renderAi(msg.run);
    if (msg && msg.type === 'jtf:run-progress' && tab && msg.tabId === tab.id) renderRun(msg.run);
  });
  if (tab && tab.id != null) {
    const status = await send({ type: 'jtf:ai-status' }).catch(() => null);
    const run = status && status.run;
    if (run && (run.status === 'running' || Date.now() - (run.finishedAt || run.startedAt) < 15 * 60000)) renderAi(run);
    const latest = await send({ type: 'jtf:run-status' }).catch(() => null);
    renderRun(latest && latest.run);
  }

  const view = readBefore();
  readPressing();
  renderEarlier(view);
  const pageState = !offPage
    ? send({ type: 'jtf:step-state', action: 'stepState' }).catch(() => null)
    : Promise.resolve(null);
  const [st] = await Promise.all([
    pageState,
    renderProfiles(),
    renderCards(),
    renderAccess(),
    renderQuick(),
    renderWatchNews(),
    readTonight(),
  ]);
  applyPageState(st);
}

init();
