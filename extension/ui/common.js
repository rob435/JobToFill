/* JobToFill — helpers shared by the popup and the settings page (ES module). */
const { util } = globalThis.JTF;
export const api = globalThis.JTF.api;

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

/**
 * Create an element. `props` are assigned as properties, except:
 *   dataset: {…}  ->  data-* attributes
 *   attrs: {…}    ->  setAttribute
 *   onclick etc.  ->  addEventListener
 */
export function el(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'attrs') for (const [name, v] of Object.entries(value)) node.setAttribute(name, v);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else node[key] = value;
  }
  for (const child of children.flat()) if (child != null && child !== false) node.append(child);
  return node;
}

/** The settings section that holds the data for a field type. */
export function sectionFor(type) {
  if (!type) return 'personal';
  const prefixes = {
    'links.': 'links',
    'job.': 'work',
    'compliance.': 'work',
    'edu.': 'education',
    'exp.': 'experience',
    'eeo.': 'eeo',
    'file.': 'documents',
    'cc.': 'passwords',
    'account.': 'passwords',
    'billing.': 'personal',
  };
  for (const [prefix, section] of Object.entries(prefixes)) if (type.startsWith(prefix)) return section;
  return ['skills', 'languages', 'summary', 'coverLetter'].includes(type) ? 'writing' : 'personal';
}

/* ---------------------------------------------------------- AI models */

const ANOTHER = '\u0000another';

/**
 * The model chooser of the AI settings and the letter studio: the provider's suggested models in a list, with a line
 * on what the chosen one is good for ("Fast and the cheapest, …"), and "Another model…" for any id
 * the provider offers, typed with the provider's own list (`list(provider)` → ids, fetched when the box is first
 * used). A provider without suggestions ("Other") just gets the box. `onChange(id)` follows every choice.
 * Returns { parts (the elements, for a .field), set(provider, model), value }.
 */
export function modelPicker({ name = 'ai-model', list = async () => [], onChange = () => {} } = {}) {
  const { ai } = globalThis.JTF;
  const choice = el('select', { name: `${name}-choice`, attrs: { 'aria-label': 'Model' } });
  const box = el('input', { type: 'text', name, autocomplete: 'off', spellcheck: false });
  const ids = el('datalist', { id: `${name}-list` });
  box.setAttribute('list', ids.id);
  box.setAttribute('aria-label', 'Model id');
  const note = el('small', { className: 'model-note' });
  let provider = '';
  let listed = null;
  const typed = () => choice.hidden || choice.value === ANOTHER;
  const value = () => (typed() ? box.value.trim() : choice.value);
  const show = () => {
    box.hidden = !typed();
    note.textContent =
      ai.describe(provider, value()) || (typed() && ai.suggestions(provider).length ? 'Any model id it offers.' : '');
  };
  function set(id, model) {
    provider = id;
    const p = ai.PROVIDERS[id] || {};
    const suggested = ai.suggestions(id);
    const wanted = String(model || '').trim();
    const current = wanted || p.model || '';
    choice.replaceChildren(
      ...suggested.map((m) =>
        el('option', { value: m.id, textContent: m.id === p.model ? `${m.name} (default)` : m.name }),
      ),
      el('option', { value: ANOTHER, textContent: 'Another model…' }),
    );
    choice.hidden = !suggested.length;
    const known = suggested.some((m) => m.id === current);
    choice.value = known ? current : ANOTHER;
    box.value = known ? '' : wanted;
    box.placeholder = p.model || 'model id';
    ids.replaceChildren();
    listed = null;
    show();
  }
  choice.addEventListener('change', () => {
    show();
    if (typed()) box.focus();
    onChange(value());
  });
  box.addEventListener('input', show);
  box.addEventListener('change', () => onChange(value()));
  // The provider's full list only when someone goes to type one: it may need the key, and it's long.
  box.addEventListener('focus', async () => {
    if (listed === provider) return;
    listed = provider;
    const offered = await list(provider).catch(() => []);
    const known = new Set(ai.suggestions(provider).map((m) => m.id));
    ids.replaceChildren(
      ...offered
        .filter((x) => !known.has(x))
        .slice(0, 400)
        .map((x) => el('option', { value: x })),
    );
  });
  return {
    parts: [choice, box, ids, note],
    set,
    get value() {
      return value();
    },
  };
}

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A link to another site, in a tab of its own. */
const away = (href, textContent) => el('a', { href, target: '_blank', rel: 'noopener', textContent });

/**
 * What came of asking the AI, in `at`: the words, then where it's put right as a link with a plain name (AIError's
 * `url`: “Add credit”), or a button (`action`: its properties).
 */
export const tell = (at, words, { url = '', action } = {}) =>
  at.replaceChildren(
    words,
    ...(url ? [' ', away(url, globalThis.JTF.ai.linkName(url))] : []),
    ...(action ? [' ', el('button', { type: 'button', className: 'link', ...action })] : []),
  );

// Trouble the AI settings have no part in: it passes by itself (a busy provider, a connection that dropped), was asked
// for (Stop), or is put right elsewhere (Allow; a page JobToFill can't run on).
export const NOT_SETTINGS = new Set(['stopped', 'network', 'timeout', 'rate', 'overloaded', 'access', 'page']);

// Why the AI answered nothing, when nothing was asked of it yet.
export const NOT_ASKED = {
  setup:
    'Connect an AI model with your own key (Claude, OpenRouter, DeepSeek or another provider) and it answers questions like these from your CV and the job.',
  off: 'AI answers are switched off in Settings › Cover letters & AI. You can still have these answered once.',
  consent: 'JobToFill needs your permission to send your CV and the job to your AI provider.',
  'opt-in-required':
    'This doesn’t look like a job application. To have the AI answer other forms too, switch on “Answer open questions on any form” in Settings › Cover letters & AI.',
  'blocked-form-kind': 'JobToFill never uses AI on sign-in, sign-up and checkout pages.',
};

/**
 * The box for the workspace an Anthropic key is used in. Only a key for a whole organisation needs one, so it is
 * hidden until a request has said so, or while it has something in it. `sync(provider, key)` shows or hides it → is it
 * needed and still empty? `check()` tidies what was pasted → can it be sent? `say(words)` puts a note under it.
 */
export function workspaceBox({ name, value = '', onChange = () => {} }) {
  const { ai } = globalThis.JTF;
  const box = el('input', {
    type: 'text',
    name,
    value,
    placeholder: 'wrkspc_…',
    autocomplete: 'off',
    spellcheck: false,
  });
  const note = el('small', { id: `${name}-note`, className: 'error', attrs: { role: 'alert' } });
  const field = el(
    'label',
    { className: 'field wide', id: `${name}-field`, hidden: true },
    el('span', { textContent: 'Workspace ID' }),
    box,
    note,
    el(
      'small',
      {},
      'In the ID column at ',
      away(ai.WORKSPACES_URL, ai.WORKSPACES_URL.replace(/^https:\/\//, '')),
      '. A key made inside a workspace needs none.',
    ),
  );
  let asked = '';
  const say = (words) => note.replaceChildren(words);
  box.addEventListener('change', () => onChange());
  return {
    field,
    say,
    focus: () => box.focus(),
    get value() {
      return box.value.trim();
    },
    async sync(provider, apiKey) {
      const now = (asked = `${provider} ${apiKey}`);
      const needed = provider === 'anthropic' && (await ai.needsWorkspace({ provider, apiKey }));
      if (now !== asked) return false; // another provider or key since
      field.hidden = provider !== 'anthropic' || !(needed || box.value.trim());
      return needed && !box.value.trim();
    },
    check() {
      box.value = ai.cleanWorkspace(box.value);
      const trouble = ai.workspaceTrouble(box.value);
      say(trouble);
      return !trouble;
    },
  };
}

/** "1 firm", "3 firms"; "2 people" with the plural given. */
export const plural = (n, word, many) => `${n} ${n === 1 ? word : many || `${word}s`}`;

/* ------------------------------------------------------------ site access */

// Firefox treats host permissions as optional, so the user may need to grant them once.
const ALL_SITES = { origins: ['<all_urls>'] };

export function hasSiteAccess() {
  return api.permissions.contains(ALL_SITES);
}

/** Must be called straight from a click handler (no await before it) or Firefox refuses. */
export function requestSiteAccess() {
  return api.permissions.request(ALL_SITES);
}

/* ------------------------------------------------------------ AI consent */

// Firefox asks before an add-on sends personal data anywhere. The cover letter writer sends your CV,
// profile and the job page's text to the AI provider you chose, so it asks once, from a click.
const AI_DATA = { data_collection: ['personallyIdentifyingInfo', 'websiteContent'] };

export async function hasAiConsent() {
  if (!util.isFirefox()) return true;
  try {
    return await api.permissions.contains(AI_DATA);
  } catch (err) {
    return true; // a Firefox without data-collection permissions doesn't ask
  }
}

/** Must be called straight from a click handler (no await before it) or Firefox refuses. */
export function requestAiConsent() {
  if (!util.isFirefox()) return Promise.resolve(true);
  try {
    return api.permissions.request(AI_DATA).catch(() => false);
  } catch (err) {
    return Promise.resolve(true);
  }
}

/* -------------------------------------------------------------- shortcuts */

export async function fillShortcut() {
  try {
    const command = (await api.commands.getAll()).find((c) => c.name === 'fill-page');
    return (command && command.shortcut) || '';
  } catch (err) {
    return '';
  }
}

export function openShortcutSettings() {
  if (api.commands.openShortcutSettings) return api.commands.openShortcutSettings();
  return api.tabs.create({ url: 'chrome://extensions/shortcuts' });
}

/** Is the toolbar button pinned? true or false, or null where the browser doesn't say. */
export async function toolbarPinned() {
  try {
    const { isOnToolbar } = await api.action.getUserSettings();
    return typeof isOnToolbar === 'boolean' ? isOnToolbar : null;
  } catch (err) {
    return null;
  }
}

export const isFirefox = util.isFirefox();
