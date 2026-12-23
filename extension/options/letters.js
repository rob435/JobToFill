/* JobToFill settings — cover letters: the AI model, what to write about, example letters, layout. */
import { api, download, el, modelPicker, plural, requestAiConsent, tell, workspaceBox } from '../ui/common.js';
import { control, grid, group, sectionHead, table } from './controls.js';
import { cvFonts, cvReport } from '../ui/cvcheck.js';

const { store, ai, doctext, letter: L, cvtex, cvcheck } = globalThis.JTF;

const MAX_SAMPLE_BYTES = 5 * 1024 * 1024;

function readBytes(file) {
  return file.arrayBuffer().then((b) => new Uint8Array(b));
}

async function aiGroup() {
  const settings = await store.getSettings();
  const cfg = { ...store.DEFAULT_SETTINGS.ai, ...settings.ai };
  const keys = await store.getAiKeys();
  // The model chosen for each provider (older versions kept one, for the provider chosen then).
  cfg.models = { ...(cfg.models || {}) };
  if (cfg.models[cfg.provider] == null && cfg.model) cfg.models[cfg.provider] = cfg.model;
  const modelOf = (id) => cfg.models[id] || '';
  const status = el('span', { id: 'ai-status', className: 'muted', attrs: { 'aria-live': 'polite' } });
  const say = (words, { at = status, ...more } = {}) => tell(at, words, more);

  const provider = el(
    'select',
    { name: 'ai-provider' },
    Object.entries(ai.PROVIDERS).map(([id, p]) => el('option', { value: id, textContent: p.label })),
  );
  provider.value = cfg.provider;
  const base = el('input', {
    type: 'url',
    name: 'ai-base',
    value: cfg.baseUrl || '',
    autocomplete: 'off',
    spellcheck: false,
  });
  const key = el('input', {
    type: 'password',
    name: 'ai-key',
    value: keys[cfg.provider] || '',
    autocomplete: 'off',
    spellcheck: false,
  });
  const keyLink = el('a', { target: '_blank', rel: 'noopener' });
  const where = el('span', {}, 'Get one at ', keyLink, '. ');
  const saved = el('span', { id: 'ai-keys-saved' });
  // A key that's plainly someone else's is said under its own box.
  const keyNote = el('small', { id: 'ai-key-note', className: 'error', attrs: { role: 'alert' } });
  const baseField = el('label', { className: 'field wide' }, el('span', { textContent: 'API address' }), base);
  const workspace = workspaceBox({ name: 'ai-workspace', value: cfg.workspace, onChange: () => saveWorkspace() });
  const checkbox = (name, checked, text) => {
    const box = el('input', { type: 'checkbox', name, checked });
    return [box, el('label', { className: 'check' }, box, el('span', { textContent: text }))];
  };
  const [fallback, fallbackRow] = checkbox(
    'ai-fallback',
    cfg.fallback !== false,
    'If it’s out of credit or down, use another provider I’ve added a key for',
  );
  const [backupKeys, backupRow] = checkbox(
    'ai-backup-keys',
    cfg.backupKeys !== false,
    'Keep my API keys in the backup file, so they come back if JobToFill is reinstalled',
  );
  const [fast, fastRow] = checkbox(
    'ai-fast',
    cfg.fast === true,
    'Fast mode: Claude writes up to 2.5× as fast, at twice the price',
  );
  const fastNote = el('small', { className: 'muted' });
  // What the person chose, kept while a model without fast mode shows the switch off.
  let wantFast = cfg.fast === true;

  const showSaved = () => {
    // In the order the provider list shows them.
    const names = Object.keys(ai.PROVIDERS)
      .filter((id) => keys[id])
      .map((id) => ai.PROVIDERS[id].label);
    saved.textContent = names.length ? `Keys saved for: ${names.join(', ')}.` : '';
  };
  // The provider's suggested models in a list, with what each is good for; any other id it offers can be typed.
  const picker = modelPicker({
    name: 'ai-model',
    list: (id) =>
      ai.models({ provider: id, baseUrl: base.value.trim(), apiKey: key.value, workspace: workspace.value }),
    onChange: () => (syncFast(), saveSettings()),
  });
  picker.set(cfg.provider, modelOf(cfg.provider));
  const current = () => ({ provider: provider.value, model: picker.value, baseUrl: base.value.trim() });
  // Fast mode is Claude's, on some models: the switch says so for any other.
  const syncFast = () => {
    const claude = provider.value === 'anthropic';
    const able = ai.hasFastMode(provider.value, picker.value);
    fastRow.hidden = fastNote.hidden = !claude;
    fast.disabled = !able;
    fast.checked = able && wantFast;
    fastNote.textContent = able
      ? 'If your key can’t use it yet, Claude writes at its usual speed and Test connection says so.'
      : 'Of the current Claude models, only Fable 5.2 has a fast mode.';
  };
  const sync = () => {
    const p = ai.PROVIDERS[provider.value];
    key.placeholder = p.keyHint || '';
    baseField.hidden = provider.value !== 'custom';
    where.hidden = !p.keyUrl;
    keyLink.href = p.keyUrl || '#';
    keyLink.textContent = p.keyUrl ? p.keyUrl.replace(/^https:\/\//, '') : '';
    showSaved();
    syncFast();
    syncWorkspace();
  };
  const syncWorkspace = async () => {
    if (await workspace.sync(provider.value, key.value)) say(ai.workspaceNeeded('below'), { at: keyNote });
  };
  /** Saves the workspace's ID; false when it plainly isn't one. */
  const saveWorkspace = async () => {
    say('');
    if (!workspace.check()) return false;
    keyNote.replaceChildren();
    await store.saveAiSettings({ workspace: workspace.value });
    await syncWorkspace();
    say('Saved.');
    return true;
  };
  // What's on screen belongs to the provider shown when it was typed: note it before anything waits,
  // so a quick switch of provider can't file a key or model under the wrong one.
  const saveSettings = async () => {
    const now = current();
    cfg.models = { ...cfg.models, [now.provider]: now.model };
    const kept = await store.saveAiSettings({
      ...now,
      fallback: fallback.checked,
      backupKeys: backupKeys.checked,
      fast: wantFast,
    });
    showMoved(kept.moved);
    say('Saved.');
  };
  const keep = async (id, value) => {
    if (value) keys[id] = value;
    else delete keys[id];
    showSaved();
    await store.setAiKey(value, id);
  };
  /** Saves the key as its provider gave it; false when it is plainly another provider's, or no API key at all. */
  const saveKey = async () => {
    const id = provider.value;
    const value = (key.value = ai.cleanKey(key.value));
    const trouble = value && ai.keyTrouble(id, value);
    keyNote.replaceChildren();
    if (!trouble) {
      await keep(id, value);
      await syncWorkspace();
      say('Saved.');
      return true;
    }
    const other = trouble.provider;
    say('');
    say(trouble.message, {
      at: keyNote,
      url: other ? '' : ai.PROVIDERS[id].keyUrl,
      // In the wrong box: one press puts it in the right one and shows that provider.
      action: other && {
        textContent: `Use it with ${ai.PROVIDERS[other].label}`,
        onclick: async () => {
          await keep(other, value);
          if (other === 'custom' && !base.value.trim()) base.value = 'https://api.openai.com/v1';
          provider.value = other;
          await switchProvider();
          if (other === 'custom') await saveSettings();
        },
      },
    });
    return false;
  };

  // The models a newer one took the place of (store.moveModels): what each was, and the way back to it.
  const movedBox = el('div', { id: 'ai-moved', className: 'callout stack' });
  function showMoved(moved = {}) {
    const named = (p, id) => (ai.suggestions(p).find((m) => m.id === id) || {}).name || ai.modelName(id);
    const lines = Object.entries(moved).filter(([, m]) => keys[m.provider]);
    const settle = async (id, options) => {
      const kept = await store.settleMovedModel(id, options);
      if (!options && id !== 'discover') {
        cfg.models = { ...kept.models };
        if (provider.value === id) picker.set(id, modelOf(id));
        syncFast();
      }
      showMoved(kept.moved);
      say('Saved.');
    };
    movedBox.replaceChildren(
      ...lines.map(([id, m]) => {
        const [was, now] = [named(m.provider, m.from), named(m.provider, m.to)];
        const place = id === 'discover' ? 'On Discover you now use' : `With ${ai.PROVIDERS[id].label} you now use`;
        return el(
          'p',
          {},
          m.gone
            ? `${ai.PROVIDERS[m.provider].label} has switched ${was} off. ${place} ${now}. `
            : `${place} ${now}, which took ${was}’s place${/5[.-]5$/.test(m.from) ? ' at the same price' : ''}.${
                // Opus 5.6 and Fable: what's sent isn't kept at all for the others.
                /30 days/.test(ai.describe(m.provider, m.to)) ? ' Anthropic keeps what it’s sent for 30 days.' : ''
              } `,
          m.gone
            ? null
            : el('button', {
                type: 'button',
                className: 'link',
                textContent: `Go back to ${was}`,
                onclick: () => settle(id),
              }),
          m.gone ? null : ' · ',
          el('button', {
            type: 'button',
            className: 'link',
            textContent: 'OK',
            attrs: { 'aria-label': `OK, keep ${now}` },
            onclick: () => settle(id, { keep: true }),
          }),
        );
      }),
    );
    movedBox.hidden = !lines.length;
  }
  // Each provider keeps its own key and model: switching shows the ones saved for it.
  const switchProvider = async () => {
    keyNote.replaceChildren();
    workspace.say('');
    key.value = keys[provider.value] || '';
    picker.set(provider.value, modelOf(provider.value));
    sync();
    cfg.provider = provider.value;
    await store.saveAiSettings({ provider: provider.value, baseUrl: base.value.trim() });
    say('Saved.');
  };
  provider.addEventListener('change', switchProvider);
  key.addEventListener('change', saveKey);
  for (const input of [base, fallback, backupKeys]) input.addEventListener('change', saveSettings);
  fast.addEventListener('change', () => {
    wantFast = fast.checked;
    saveSettings();
  });
  sync();
  showMoved(cfg.moved);

  const test = async () => {
    const consent = requestAiConsent(); // straight from the click, as Firefox requires
    await saveSettings();
    if (!(await saveKey())) return key.focus();
    if (!workspace.field.hidden && !(await saveWorkspace())) return workspace.focus();
    if (!(await consent)) return say('JobToFill needs your permission to send letters’ material to the AI provider.');
    say('Testing…');
    const config = { ...(await store.aiConfig()), fallback: null };
    try {
      // A busy provider can keep it waiting: then it says so.
      const r = await ai.test(config, { onProgress: (p) => p.stage === 'waiting' && say(ai.doing(config, p)) });
      const works = `Works: ${ai.modelName(r.model)} answered in ${(r.ms / 1000).toFixed(1)} s`;
      // The model chosen didn't answer itself: say why (Opus 5.6 needs data kept for 30 days).
      if (r.fallback) say(`${works}, standing in: ${r.fallback.reason}.`, { url: r.fallback.url });
      else if (r.fast === false)
        say(`${works}. Fast mode wasn’t available to this key, so it answered at the usual speed.`);
      else say(`${works}${r.fast ? ' in fast mode' : ''}.`);
    } catch (err) {
      if (err.code !== 'workspace') return say(err.message, err);
      // Said where it's put right: under the key for one that needs an ID, under the ID for one it can't use.
      await syncWorkspace();
      say('Not connected yet: see the workspace’s ID above.');
      if (config.workspace) workspace.say(err.message);
      workspace.focus();
    }
  };

  return group(
    'AI model',
    'Cover letters, tailored CVs and answers to the questions a fill leaves are written by the model you choose, with your own API key. Under each model is what it’s good for and roughly what a letter costs, thinking included. Claude Sonnet 5.6 is the one to start with; OpenRouter offers the same Claude models beside DeepSeek V4.1 Flash, if you’d rather keep one account. Each provider keeps its own key and model. Keys are stored only in this browser and in your own backup file.',
    movedBox,
    grid(
      el('label', { className: 'field' }, el('span', { textContent: 'Provider' }), provider),
      el('label', { className: 'field' }, el('span', { textContent: 'Model' }), ...picker.parts),
      baseField,
      el(
        'label',
        { className: 'field wide' },
        el('span', { textContent: 'API key' }),
        key,
        keyNote,
        // One line: a field has four rows of the grid, and the note above takes one when there is something to say.
        el('small', {}, where, saved),
      ),
      workspace.field,
    ),
    el('div', { className: 'stack' }, fastRow, fastNote, fallbackRow, backupRow),
    el(
      'div',
      { className: 'row spaced' },
      el('button', { type: 'button', textContent: 'Test connection', onclick: test }),
      status,
    ),
  );
}

/** Where the AI's material about you lives now: Your story (its notes box was here). */
function aboutGroup() {
  return group(
    'What to write about',
    null,
    el(
      'p',
      { className: 'hint' },
      'The AI writes from your CV, your profile and ',
      el('a', { href: '#story', textContent: 'Your story' }),
      ': your projects, achievements, why you want this kind of work, moments that show how you work, and life outside work. It never adds facts that aren’t there or in your example letters.',
    ),
  );
}

/** A tiny generic example, to show the shape the parser reads (not anyone's real CV). */
const EXAMPLE_CV = {
  name: 'Ada Example',
  contact: ['07700 900123', 'ada@example.com', 'github.com/ada-example'],
  sections: [
    {
      title: 'Education',
      entries: [
        {
          heading: 'University of Example',
          right: 'Leeds, England',
          subheading: 'BSc Mathematics',
          subright: 'Sep 2024 – Jun 2027',
        },
      ],
      lines: [],
    },
    {
      title: 'Projects',
      entries: [
        {
          heading: 'PriceWatch',
          tagline: 'price tracker',
          right: 'Python, SQLite',
          bullets: ['Built a tracker that checks 2,000 listings a day and alerts me to price drops.'],
        },
      ],
      lines: [],
    },
    { title: 'Skills', entries: [], lines: [{ label: 'Languages', text: 'Python, SQL' }] },
  ],
};

/** The text of the uploaded CV file, read once per file and kept with the cover letter material (as the studio does). */
async function cvFileText(profile, kit, saveKit) {
  const doc = await store.getDoc(profile.id, 'resume');
  if (!doc) return null;
  if (kit.cv && kit.cv.updatedAt === doc.updatedAt && kit.cv.name === doc.name)
    return { name: doc.name, text: kit.cv.text || '' };
  try {
    const out = await doctext.fromDataUrl(doc.dataUrl, { type: doc.type, name: doc.name });
    await saveKit({ cv: { name: doc.name, updatedAt: doc.updatedAt, text: out.text } });
    return { name: doc.name, text: out.text };
  } catch (err) {
    return { name: doc.name, text: '', error: err.message };
  }
}

function cvGroup(kit, saveKit, profile) {
  const box = el('textarea', {
    name: 'cv-tex',
    className: 'mono',
    rows: 14,
    value: kit.cvTex || '',
    spellcheck: false,
    placeholder: '\\documentclass[11pt,a4paper]{article}\n…\n\\begin{document}\n…\n\\end{document}',
  });
  const status = el('span', { className: 'muted', attrs: { 'aria-live': 'polite' } });
  const report = el('div', { className: 'stack', attrs: { 'aria-live': 'polite' } });
  const checked = el('div', { className: 'cv-check-out', attrs: { 'aria-live': 'polite' } });
  const checkButton = el('button', { type: 'button', textContent: 'Check my CV', name: 'cv-check' });
  // The check of the LaTeX in the box (or the CV saved), set as its PDF would be; with none, the uploaded file's text.
  const runCheck = async () => {
    checkButton.disabled = true;
    checked.replaceChildren(el('p', { className: 'muted', textContent: 'Checking…' }));
    try {
      // Read again: a Save or Remove since this section was drawn changed it.
      kit = await store.getKit(profile.id);
      const cv = box.value.trim() ? read().cv : kit.cvMaster;
      if (cv && cv.sections && cv.sections.length) {
        const result = cvcheck.check(cv, { fonts: await cvFonts(), paper: kit.paper || 'a4', now: Date.now() });
        checked.replaceChildren(cvReport(result));
        return;
      }
      const file = await cvFileText(profile, kit, saveKit);
      if (!file)
        return checked.replaceChildren(
          el('p', {
            className: 'muted',
            textContent: 'No CV to check: paste it as LaTeX above, or upload it under Settings › Resume & files.',
          }),
        );
      if (!file.text)
        return checked.replaceChildren(
          el('p', {
            className: 'error',
            textContent: `Couldn’t read ${file.name}${file.error ? `: ${file.error}` : ''}.`,
          }),
        );
      checked.replaceChildren(
        cvReport(cvcheck.checkText(file.text, { now: Date.now() }), {
          note: `From the text of ${file.name}: its grades, years and bullets only. Paste your CV as LaTeX above to check its layout too (lines that end on one word, the space left on the page).`,
        }),
      );
    } catch (err) {
      checked.replaceChildren(el('p', { className: 'error', textContent: `Couldn’t check your CV: ${err.message}` }));
    } finally {
      checkButton.disabled = false;
    }
  };
  checkButton.addEventListener('click', runCheck);
  const show = (cv, warnings) => {
    report.replaceChildren(
      el(
        'ul',
        {},
        cvtex.summarize(cv).map((t) => el('li', { textContent: t })),
      ),
      ...(warnings.length
        ? [
            el('p', { className: 'hint', textContent: 'Heads up:' }),
            el(
              'ul',
              {},
              warnings.map((t) => el('li', { textContent: t })),
            ),
          ]
        : []),
    );
  };
  const read = () => cvtex.parse(box.value);
  const parse = () => {
    if (!box.value.trim()) {
      report.replaceChildren();
      status.textContent = 'Paste your LaTeX first.';
      return null;
    }
    const out = read();
    show(out.cv, out.warnings);
    status.textContent = '';
    return out;
  };
  const save = async () => {
    const out = parse();
    if (!out) return;
    if (!out.cv.sections.length) {
      status.textContent = 'Nothing saved: no sections were found (each needs a \\section{…}).';
      return;
    }
    await saveKit({ cvTex: box.value, cvMaster: out.cv });
    status.textContent = `Saved. Tailoring now edits this CV (${out.cv.sections.length} sections) instead of reading your PDF.`;
    await runCheck();
  };
  const clear = async () => {
    await saveKit({ cvTex: '', cvMaster: null });
    box.value = '';
    report.replaceChildren();
    checked.replaceChildren();
    status.textContent = 'Removed. Tailoring reads your uploaded CV file again.';
  };
  const downloadTex = () => {
    const text = box.value.trim() ? box.value : kit.cvMaster ? cvtex.render(kit.cvMaster) : '';
    if (!text) {
      status.textContent = 'There is no CV to download yet.';
      return;
    }
    download(new Blob([text], { type: 'application/x-tex' }), 'cv.tex');
  };
  return group(
    'Your CV as LaTeX',
    'Paste the LaTeX of your CV. JobToFill reads its structure (name, contact line, sections, entries, bullets) and uses it as the ground truth: tailoring only rewords bullets and reorders what the AI may touch, and your names, dates, places, titles and grades are always kept exactly. The tailored CV is drawn like your template and can be downloaded as .tex to compile in Overleaf. Lines starting with % are ignored. Saved in this browser and in your backup.',
    box,
    el(
      'div',
      { className: 'row spaced' },
      el('button', { type: 'button', textContent: 'Parse', onclick: parse }),
      el('button', { type: 'button', className: 'primary', textContent: 'Save', onclick: save }),
      checkButton,
      el('button', { type: 'button', textContent: 'Download .tex', onclick: downloadTex }),
      el('button', {
        type: 'button',
        textContent: 'Insert example',
        onclick: () => {
          box.value = cvtex.render(EXAMPLE_CV);
          parse();
        },
      }),
      kit.cvMaster
        ? el('button', { type: 'button', className: 'small danger', textContent: 'Remove', onclick: clear })
        : null,
      status,
    ),
    report,
    el('p', {
      className: 'hint',
      textContent:
        'Check my CV sets it exactly as its PDF is drawn and points out what a reader trips on: a bullet whose last line is one or two words (with how many characters to cut to pull it up), the space left at the foot of the page, an education entry without a year or grades, bullets without a number, and weak openers like “Responsible for”. Nothing is sent anywhere.',
    }),
    checked,
  );
}

/** A local preview of the style instructions the AI receives. Never use the sample as evidence. */
function voiceGroup(kit, saveKit) {
  const voice = { ...kit.voice };
  if (typeof voice.sample !== 'string') voice.sample = '';
  const preview = el('p', { className: 'voice-preview', attrs: { 'aria-live': 'polite' } });
  const status = el('small', { className: 'muted', attrs: { role: 'status' } });
  const show = () => {
    const waiting = voice.sample.trim() && !L.rhythm(voice.sample);
    const guide = L.voiceGuide(voice);
    preview.textContent =
      [guide, waiting ? 'Add at least three sentences and twelve words to pick up your rhythm.' : '']
        .filter(Boolean)
        .join(' ') || 'Using the usual style. Choose a tone or add a sample to see the guidance here.';
  };
  let edit = 0;
  const change = async (patch) => {
    Object.assign(voice, patch);
    show();
    const n = ++edit;
    try {
      await saveKit({ voice: patch });
      if (n === edit) status.textContent = 'Saved for this profile.';
    } catch {
      if (n === edit) status.textContent = 'Couldn’t save these preferences. Please try again.';
    }
  };
  const field = (key, spec) => control({ path: 'kit.voice.' + key, ...spec }, voice[key], (v) => change({ [key]: v }));
  const tone = field('tone', {
    label: 'How should it sound?',
    type: 'select',
    options: [
      ['', 'Usual style'],
      ['warm', 'Warm and direct'],
      ['bold', 'Bold and conversational'],
      ['quiet', 'Concise and understated'],
    ],
  });
  const focus = field('focus', {
    label: 'What should stand out?',
    type: 'select',
    options: [
      ['', 'Best match for the job'],
      ['people', 'What changed for people'],
      ['result', 'The result'],
      ['craft', 'How I solved the problem'],
      ['ownership', 'My part in the work'],
    ],
  });
  const preset = () => {
    tone.querySelector('select').value = 'warm';
    focus.querySelector('select').value = 'people';
    change({ tone: 'warm', focus: 'people' });
  };
  show();
  return group(
    'Your voice',
    'Set how you want to sound in written job answers, cover letters and Discover emails. The sample stays in your browser and backup. Your AI gets the style guidance below. Add facts you want it to use under Your story.',
    el(
      'div',
      { className: 'row' },
      el('button', { type: 'button', textContent: 'Use warm and direct', onclick: preset }),
      status,
    ),
    grid(
      tone,
      focus,
      field('sample', {
        label: 'How would you tell a friend about something you did?',
        type: 'textarea',
        rows: 3,
        wide: true,
        maxLength: 2000,
        placeholder: 'Write a few sentences as you’d say them. What did you change? Who did it help?',
      }),
      field('avoid', {
        label: 'Words and phrases you wouldn’t use',
        wide: true,
        maxLength: 500,
        placeholder: 'e.g. fast learner, outside the box, dream job',
        hint: 'Separate phrases with commas. If a draft uses one, the AI gets a chance to rephrase it.',
      }),
    ),
    preview,
  );
}

function samplesGroup(kit, saveKit, refresh) {
  const message = el('small', { className: 'error' });
  const picker = el('input', { type: 'file', hidden: true, multiple: true, accept: '.pdf,.docx,.odt,.txt,.md' });
  picker.addEventListener('change', async () => {
    message.textContent = '';
    const samples = [...kit.samples];
    for (const file of picker.files) {
      if (file.size > MAX_SAMPLE_BYTES) {
        message.textContent = `${file.name} is over 5 MB.`;
        continue;
      }
      try {
        const out = await doctext.extract(await readBytes(file), { type: file.type, name: file.name });
        if (L.words(out.text) < 80) throw new Error('there is hardly any text in it');
        samples.push({ id: globalThis.JTF.util.uid(), name: file.name, text: out.text, addedAt: Date.now() });
      } catch (err) {
        message.textContent = `Couldn’t read ${file.name}: ${err.message}`;
      }
    }
    picker.value = '';
    await saveKit({ samples: samples.slice(-5) });
    refresh();
  });
  const paste = el('textarea', { rows: 6, placeholder: 'Or paste a letter you wrote here', name: 'sample-paste' });
  const addPasted = async () => {
    const text = paste.value.trim();
    if (L.words(text) < 80) {
      message.textContent = 'Paste a whole letter (at least a few paragraphs).';
      return;
    }
    await saveKit({
      samples: [
        ...kit.samples,
        { id: globalThis.JTF.util.uid(), name: 'Pasted letter', text, addedAt: Date.now() },
      ].slice(-5),
    });
    refresh();
  };
  const rows = kit.samples.map((s) =>
    el(
      'tr',
      {},
      el('td', { textContent: s.name }),
      el('td', { textContent: `${L.words(s.text)} words` }),
      el('td', { textContent: L.sampleCompanies([s]).join(', ') || '—' }),
      el(
        'td',
        {},
        el('button', {
          type: 'button',
          className: 'small danger',
          textContent: 'Remove',
          onclick: async () => {
            await saveKit({ samples: kit.samples.filter((x) => x.id !== s.id) });
            refresh();
          },
        }),
      ),
    ),
  );
  return group(
    'Your example letters',
    'Choose up to five letters you wrote. Your AI can read them for style and reuse facts about you. Check that those facts still hold. To share only style guidance, use the sample under Your voice.',
    rows.length
      ? table(['File', 'Length', 'Written for', ''], rows)
      : el('p', { className: 'empty', textContent: 'None yet.' }),
    el(
      'div',
      { className: 'row spaced' },
      el('button', {
        type: 'button',
        className: 'primary',
        textContent: 'Add letters (PDF, Word, text)…',
        onclick: () => picker.click(),
      }),
      picker,
    ),
    paste,
    el(
      'div',
      { className: 'row' },
      el('button', { type: 'button', textContent: 'Add pasted letter', onclick: addPasted }),
      message,
    ),
  );
}

function layoutGroup(kit, saveKit, profile) {
  const auto = L.contactLine(profile, {}).join(' | ');
  return group(
    'Letter layout',
    'The PDF matches a classic LaTeX letter: your name, a contact line, the date, then justified paragraphs on one page.',
    grid(
      control(
        {
          path: 'kit.contact',
          label: 'Contact line',
          placeholder: auto || 'phone | email | github.com/you',
          hint: 'Separate items with |. Leave empty to use your profile.',
          wide: true,
        },
        kit.contact,
        (v) => saveKit({ contact: v }),
      ),
      control({ path: 'kit.closing', label: 'Sign-off', placeholder: 'Yours sincerely,' }, kit.closing, (v) =>
        saveKit({ closing: v }),
      ),
      control(
        {
          path: 'kit.spelling',
          type: 'select',
          label: 'Spelling',
          options: [
            ['auto', 'From the job’s country'],
            ['en-GB', 'British English'],
            ['en-US', 'American English'],
          ],
        },
        kit.spelling,
        (v) => saveKit({ spelling: v }),
      ),
      control(
        {
          path: 'kit.paper',
          type: 'select',
          label: 'Paper',
          options: [
            ['a4', 'A4'],
            ['letter', 'US Letter'],
          ],
        },
        kit.paper,
        (v) => saveKit({ paper: v }),
      ),
    ),
  );
}

// The kinds of question the AI never sees unless switched on (settings.aiSensitive, answers.withheld).
const SENSITIVE = [
  [
    'eeo',
    'Diversity and equal opportunity',
    'Answered from Voluntary disclosures; one you left on “— don’t fill —” gets “Prefer not to say”. Your answers go to your AI provider.',
  ],
  [
    'consent',
    'Declarations and consents',
    '“The information I have provided is accurate”, privacy notices, typed signatures (your full legal name) and whether AI helped (it did). Marketing and talent-pool opt-ins are never ticked.',
  ],
  [
    'legal',
    'Government, legal and security vetting',
    'Public officials, criminal and regulatory history, clearance, background checks, where you’ve lived. Answered from your profile and answer guidance; where they say nothing, as someone with nothing to declare. Only switch this on if that’s true of you.',
  ],
  ['health', 'Health and adjustments', 'Where your profile and guidance say nothing: no adjustments needed.'],
  [
    'identity',
    'ID numbers and date of birth',
    'Only numbers in your profile, CV or answer guidance; never made up. Passwords and card numbers are never sent.',
  ],
];

/** "Questions the AI may also answer": a switch for each sensitive kind, and one for all of them (mixed when some). */
function sensitiveGroup(settings) {
  const allow = store.aiSensitiveSettings(settings);
  const toggle = (name, label, hint, onchange) => {
    const box = el('input', { type: 'checkbox', name, onchange });
    const row = el(
      'label',
      { className: 'check top' },
      box,
      el(
        'span',
        {},
        el('strong', { textContent: label }),
        el('br'),
        el('span', { className: 'muted', textContent: hint }),
      ),
    );
    return [box, row];
  };
  const save = () => store.saveSettings({ aiSensitive: { ...allow } });
  const sync = () => {
    for (const [key, box] of boxes) box.checked = allow[key];
    const on = SENSITIVE.filter(([key]) => allow[key]).length;
    all.checked = on === SENSITIVE.length;
    all.indeterminate = on > 0 && on < SENSITIVE.length;
  };
  const [all, allRow] = toggle(
    'ai-sensitive-all',
    'All of them',
    'Every question on an application can then be answered, as below.',
    () => {
      for (const [key] of SENSITIVE) allow[key] = all.checked;
      sync();
      save();
    },
  );
  const boxes = [];
  const rows = SENSITIVE.map(([key, label, hint]) => {
    const [box, row] = toggle(`ai-sensitive-${key}`, label, hint, () => {
      allow[key] = box.checked;
      sync();
      save();
    });
    boxes.push([key, box]);
    return row;
  });
  sync();
  return el(
    'div',
    { className: 'field wide', attrs: { role: 'group', 'aria-label': 'Questions the AI may also answer' } },
    el('span', { textContent: 'Questions the AI may also answer' }),
    el('div', { className: 'stack' }, allRow, ...rows),
  );
}

async function answersGroup(kit, saveKit, settings, profile, refresh) {
  const box = el('input', { type: 'checkbox', checked: settings.aiAnswers !== false, name: 'ai-answers' });
  const generalBox = el('input', {
    type: 'checkbox',
    checked: settings.aiQuestionnaires === true,
    disabled: !box.checked,
    name: 'ai-questionnaires',
  });
  box.addEventListener('change', async () => {
    // Firefox asks once before anything is sent to the AI provider; straight from the click.
    if (box.checked && !(await requestAiConsent())) box.checked = false;
    generalBox.disabled = !box.checked;
    await store.saveSettings({ aiAnswers: box.checked });
  });
  generalBox.addEventListener('change', async () => {
    if (generalBox.checked && !(await requestAiConsent())) generalBox.checked = false;
    await store.saveSettings({ aiQuestionnaires: generalBox.checked });
  });
  const any = el('input', { type: 'checkbox', checked: settings.aiAnyForm === true, name: 'ai-any-form' });
  any.addEventListener('change', async () => {
    if (any.checked && !(await requestAiConsent())) any.checked = false;
    await store.saveSettings({ aiAnyForm: any.checked });
  });
  const [entries, older] = (await Promise.all([store.getAnswers(), store.getOldAnswers()])).map((list) =>
    list.filter((e) => e.profileId === profile.id),
  );
  const answersRow = (e, act) =>
    el(
      'tr',
      {},
      el('td', { textContent: new Date(e.at).toLocaleDateString() }),
      el(
        'td',
        {},
        el(
          'details',
          {},
          el('summary', { textContent: [e.role, e.company].filter(Boolean).join(' · ') || e.host }),
          el(
            'dl',
            { className: 'answers-list' },
            (e.items || []).flatMap((i) => [
              el('dt', { textContent: i.question }),
              el(
                'dd',
                {},
                Array.isArray(i.value) ? i.value.join('; ') : String(i.value),
                i.draft != null
                  ? el('small', { textContent: i.draft ? ' (as you changed it)' : ' (as you wrote it)' })
                  : null,
              ),
            ]),
          ),
        ),
      ),
      el('td', { textContent: String((e.items || []).length) }),
      el('td', { className: 'row' }, act),
    );
  const rows = entries.map((e) =>
    answersRow(
      e,
      deleteButton(() => store.removeAnswers(e.id), refresh),
    ),
  );
  return group(
    'Answers to new questions',
    'Your AI can draft answers to questions left blank after a fill, using your CV, notes and the job description. JobToFill checks choices, lengths and claims. Review the answers outlined in dashed orange before submitting. Check the employer’s rules too. When JobToFill detects a request to write without AI, it leaves that question or application to you. Diversity questions, declarations and ID numbers require your permission below. Legal and health questions need guidance or permission. Passwords, card details and marketing opt-ins stay out of AI answers.',
    el(
      'div',
      { className: 'stack' },
      el(
        'label',
        { className: 'check top' },
        box,
        el(
          'span',
          {},
          el('strong', { textContent: 'Answer new questions with AI when I fill a page' }),
          el('br'),
          el('small', {
            className: 'muted',
            textContent:
              'Uses your API key above. When it’s off, the shortcut and right-click fill without the AI; the popup’s buttons still answer with it.',
          }),
        ),
      ),
      el(
        'label',
        { className: 'check top sub-check' },
        generalBox,
        el(
          'span',
          {},
          el('strong', { textContent: 'Also answer unfamiliar questions on general forms and questionnaires' }),
          el('br'),
          el('small', {
            className: 'muted',
            textContent:
              'Uses your profile and saved answers on surveys, event registrations and contact forms. Never runs on checkouts, payment pages or sign-in pages; passwords, cards and marketing opt-ins are never sent.',
          }),
        ),
      ),
    ),
    el(
      'label',
      { className: 'check top' },
      any,
      el(
        'span',
        {},
        el('strong', { textContent: 'Answer open questions on any form, not just job applications' }),
        el('br'),
        el('small', {
          className: 'muted',
          textContent:
            'A society’s “Why do you want to join?”, a scholarship’s “Describe a project you’re proud of (max 200 words)”: sent to your AI provider with your CV and profile, as for an application. Never on sign-in, sign-up or checkout pages. A recruiter’s follow-up questionnaire (“Addepar Internship Questionnaire”) counts as an application either way.',
        }),
      ),
    ),
    el(
      'div',
      { className: 'stack spaced' },
      sensitiveGroup(settings),
      control(
        {
          path: 'kit.answerNotes',
          type: 'textarea',
          rows: 6,
          label: 'Answer guidance',
          hint: 'Facts and rules the AI may rely on for questions your CV doesn’t settle. Only what’s true for every application.',
          placeholder:
            'e.g. I have never applied to or worked for any of these firms before, and have no relatives working at them.\nI have no criminal convictions and no regulatory history.\nI don’t need any adjustments for interviews.\nI’m happy to work in the office five days a week.\nI haven’t taken the SAT, ACT or GRE.',
          wide: true,
        },
        kit.answerNotes,
        (v) => saveKit({ answerNotes: v }),
      ),
    ),
    rows.length
      ? table(['When', 'Application (click to see the answers)', 'Answers', ''], rows.slice(0, 30))
      : el('p', { className: 'empty', textContent: 'No AI answers yet.' }),
    rows.length > 30
      ? el(
          'details',
          {},
          el('summary', { textContent: `${plural(rows.length - 30, 'earlier application')}` }),
          table(['When', 'Application (click to see the answers)', 'Answers', ''], rows.slice(30)),
        )
      : null,
    shelfGroup('answers', older, {
      title: 'Older answers',
      hint: 'JobToFill reuses the answers of your last 80 applications. These came before them.',
      headers: ['When', 'Application (click to see the answers)', 'Answers', ''],
      row: answersRow,
      refresh,
    }),
  );
}

async function findingGroup(settings) {
  const granted = await api.permissions.contains({ permissions: ['history'] }).catch(() => false);
  const box = el('input', { type: 'checkbox', checked: !!settings.searchHistory && granted, name: 'search-history' });
  box.addEventListener('change', async () => {
    if (box.checked) {
      // Requested straight from the click, as browsers require.
      const ok = await api.permissions.request({ permissions: ['history'] }).catch(() => false);
      box.checked = ok;
      await store.saveSettings({ searchHistory: ok });
    } else {
      await store.saveSettings({ searchHistory: false });
      await api.permissions.remove({ permissions: ['history'] }).catch(() => {});
    }
  });
  const web = el('input', { type: 'checkbox', checked: !!settings.jobWebSearch, name: 'job-web-search' });
  web.addEventListener('change', () => store.saveSettings({ jobWebSearch: web.checked }));
  return group(
    'Finding the job description',
    'Application forms often don’t include the job description. JobToFill looks for it on the page, through the job site’s public listings, and on pages linked from the form, then checks it is the same job (same job ID, company and title) before writing anything. When the posting says little about the work (3i’s “Please register your interest… by clicking Apply”), it also reads the same programme’s postings for other offices and the employer’s own pages about it.',
    el(
      'label',
      { className: 'check top' },
      box,
      el(
        'span',
        {},
        el('strong', { textContent: 'Also look in my browsing history' }),
        el('br'),
        el('small', {
          className: 'muted',
          textContent:
            'Finds the job page you read before clicking Apply, and the employer’s own pages about the programme you looked at. History is searched in this browser only; just the matching pages are opened.',
        }),
      ),
    ),
    el(
      'label',
      { className: 'check top' },
      web,
      el(
        'span',
        {},
        el('strong', { textContent: 'Search the web when a description can’t be found or says little' }),
        el('br'),
        el('small', {
          className: 'muted',
          textContent: `Your AI model searches the web for the job (Claude’s web search or OpenRouter’s web plugin, about ${ai.costWords(ai.COSTS.search)} a search on your key) with the employer’s name, the job’s title and its address, never anything about you. Off, the letter studio offers it as a button.`,
        }),
      ),
    ),
  );
}

const deleteButton = (remove, refresh) =>
  el('button', {
    type: 'button',
    className: 'small danger',
    textContent: 'Delete',
    onclick: async () => {
      await remove();
      refresh();
    },
  });

/**
 * What a full list pushed out (store.unshelve: 'letters' or 'answers'), shut until asked for: each can be put back, or
 * deleted, for half a year.
 */
function shelfGroup(key, items, { title, hint, headers, row, refresh }) {
  if (!items.length) return null;
  const { shelfGone, SHELF_DAYS } = globalThis.JTF.housekeeping;
  return el(
    'details',
    { className: 'shelf', dataset: { shelf: key } },
    el('summary', { textContent: `${title} (${items.length})` }),
    el('p', { className: 'hint', textContent: `${hint} Each is deleted ${SHELF_DAYS} days after it came here.` }),
    table(
      headers,
      items.map((x) =>
        row(x, [
          el('button', {
            type: 'button',
            className: 'small',
            textContent: 'Put back',
            title: `Deleted on ${new Date(shelfGone(x)).toLocaleDateString()}`,
            onclick: async () => {
              await store.unshelve(key, x.id);
              refresh();
            },
          }),
          deleteButton(() => store.dropShelved(key, x.id), refresh),
        ]),
      ),
    ),
  );
}

async function recentGroup(refresh) {
  const [letters, older] = await Promise.all([store.getLetters(), store.getOldLetters()]);
  const letterRow = (l, act) =>
    el(
      'tr',
      {},
      el('td', { textContent: new Date(l.createdAt).toLocaleString() }),
      el('td', {
        textContent: [l.posting && l.posting.title, l.posting && l.posting.company].filter(Boolean).join(' · '),
      }),
      el('td', { textContent: l.attachedAt ? 'Used' : '' }),
      el(
        'td',
        { className: 'row' },
        l.pdf || l.pdfStale
          ? el('button', {
              type: 'button',
              className: 'small',
              textContent: 'PDF',
              // Laid out again by the background when the studio closed before the PDF caught up with an edit.
              onclick: async () => {
                const pdf =
                  (await api.runtime.sendMessage({ type: 'jtf:letter-pdf', id: l.id }).catch(() => null)) || l.pdf;
                if (pdf && pdf.dataUrl) download(await (await fetch(pdf.dataUrl)).blob(), pdf.name);
              },
            })
          : null,
        act,
      ),
    );
  const rows = letters.map((l) =>
    letterRow(
      l,
      deleteButton(() => store.removeLetter(l.id), refresh),
    ),
  );
  return group(
    plural(letters.length, 'recent letter'),
    'The last 25 letters you generated. A letter you chose with “Use for this application” is attached automatically while you fill that application.',
    rows.length
      ? table(['When', 'Job', '', ''], rows)
      : el('p', {
          className: 'empty',
          textContent: 'None yet. On a job application, open the JobToFill popup and click “Write cover letter”.',
        }),
    shelfGroup('letters', older, {
      title: 'Older letters',
      hint: 'Letters before your last 25.',
      headers: ['When', 'Job', '', ''],
      row: letterRow,
      refresh,
    }),
  );
}

export async function renderLetters({ state, refresh }) {
  const profile = state.profile;
  let kit = await store.getKit(profile.id);
  const saveKit = async (patch) => {
    kit = await store.saveKit(profile.id, patch);
    return kit;
  };
  const settings = await store.getSettings();
  return [
    sectionHead(
      'Cover letters & AI answers',
      'Choose “Write cover letter” in the popup to draft a letter from your CV and the job description. Review the wording and any flagged claims before attaching the PDF. The same model can tailor your CV and draft answers to questions left blank after a fill.',
    ),
    await aiGroup(),
    voiceGroup(kit, saveKit),
    cvGroup(kit, saveKit, profile),
    aboutGroup(),
    await answersGroup(kit, saveKit, settings, profile, refresh),
    samplesGroup(kit, saveKit, refresh),
    layoutGroup(kit, saveKit, profile),
    await findingGroup(settings),
    await recentGroup(refresh),
  ];
}
