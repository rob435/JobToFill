/* JobToFill settings — application log, settings and backup sections. */
import {
  api,
  download,
  el,
  fillShortcut,
  isFirefox,
  openShortcutSettings,
  plural,
  toolbarPinned,
} from '../ui/common.js';
import { grid, group, sectionHead, table } from './controls.js';
import { setupComplete, setupSteps } from './setup.js';

const { store, tracker, housekeeping } = globalThis.JTF;

/* ------------------------------------------------------------ history */

function toCsv(history) {
  const cell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const header = ['Date', 'Employer', 'Role', 'Stage', 'Title', 'URL', 'Site', 'Fields filled', 'Profile'];
  const rows = history.map((h) => {
    const e = tracker.employerOf(h);
    return [
      new Date(h.date).toISOString(),
      e.company,
      e.role,
      tracker.stageWords(tracker.settle({ ...h })),
      h.title,
      h.url,
      h.host,
      h.filled,
      h.profile,
    ];
  });
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\n');
}

/** The application tracker page, brought forward when a tab already shows it. */
async function openTracker() {
  const url = api.runtime.getURL('tracker/tracker.html');
  const open = api.runtime.getContexts ? await api.runtime.getContexts({ contextTypes: ['TAB'] }).catch(() => []) : [];
  const there = open.find((c) => c.tabId >= 0 && String(c.documentUrl || '').split(/[?#]/)[0] === url);
  const shown =
    there &&
    (await api.tabs.update(there.tabId, { active: true }).then(
      () => true,
      () => false,
    ));
  if (!shown) await api.tabs.create({ url });
}

/** Settings › Application log › "Follow my applications in my inbox": off unless switched on, and only with Nylas. */
async function followGroup(settings) {
  const nylas = await store.getNylas();
  const inbox = !!(nylas && nylas.grantId);
  return group(
    'Follow my applications',
    null,
    el(
      'label',
      { className: 'check top' },
      el('input', {
        type: 'checkbox',
        name: 'trackApplications',
        checked: !!settings.trackApplications,
        onchange: (e) => store.saveSettings({ trackApplications: e.target.checked }),
      }),
      el(
        'span',
        {},
        el('strong', { textContent: 'Follow my applications in my inbox' }),
        el('br'),
        el('span', {
          className: 'muted',
          textContent:
            'Reads the emails employers send you (“Thank you for applying”, “complete your online assessment”, “we’d like to invite you to interview”, “Unfortunately…”) through your Nylas connection every few hours, and moves each application on by itself: applied → test → interview → offer. It never sends, moves or deletes an email, what it reads stays in this browser, and nothing goes to the AI.',
        }),
      ),
    ),
    inbox
      ? null
      : el('p', { className: 'muted', textContent: 'Needs your inbox connected first: Settings › Email codes.' }),
    el(
      'div',
      { className: 'row' },
      el('button', {
        type: 'button',
        className: 'primary',
        textContent: 'Open the application tracker',
        onclick: openTracker,
      }),
    ),
  );
}

/**
 * Settings › Application log › "Tidy away applications I never sent after": how long an attempt stays in the list, and
 * what is remembered of those deleted (`past`), which can be forgotten.
 */
function tidyGroup(settings, old, past, refresh) {
  const words = { 7: '1 week', 14: '2 weeks', 30: '1 month', 0: 'Never' };
  const pick = el(
    'select',
    {
      name: 'tidyAttempts',
      onchange: () => store.saveSettings({ tidyAttempts: Number(pick.value) }),
    },
    housekeeping.TIDY_DAYS.map((n) => el('option', { value: String(n), textContent: words[n] })),
  );
  pick.value = String(housekeeping.tidyDays(settings));
  const forget = async () => {
    const what = past === 1 ? 'the deleted application' : `all ${past} deleted applications`;
    const job = past === 1 ? 'that job' : 'one of those jobs';
    if (!confirm(`Forget ${what}? If you open ${job} again, JobToFill won’t know you had filled it in.`)) return;
    await store.forgetPast();
    refresh();
  };
  return group(
    'Old attempts',
    `An application you filled and never sent moves out of your list into “Old attempts” on the Applications page, where you can restore it for ${housekeeping.OLD_DAYS} days before it is deleted. One that was sent, had an email about it, or has a note or a stage you set always stays, and so does one you pressed Submit on. Of a deleted one JobToFill keeps only the employer, the role, its address and the dates, to know the job by if you open it again.`,
    grid(
      el(
        'label',
        { className: 'field' },
        el('span', { textContent: 'Tidy away applications I never sent after' }),
        pick,
      ),
    ),
    old
      ? el('p', { className: 'muted', textContent: `${plural(old, 'old attempt')} on the Applications page now.` })
      : null,
    past
      ? el(
          'div',
          { className: 'row spaced' },
          el('span', {
            className: 'muted',
            textContent: `${plural(past, 'deleted application')} ${past === 1 ? 'is' : 'are'} remembered.`,
          }),
          el('button', { type: 'button', textContent: past === 1 ? 'Forget it' : 'Forget them', onclick: forget }),
        )
      : null,
  );
}

/**
 * Settings › Application log › "Keep a copy of what I send": what is in one, and all of them deleted. The background is
 * told, as it holds the copies from before the person had said (lib/record.js).
 */
function copiesGroup(settings, copies, refresh) {
  const off = settings.logApplications === false;
  const send = async (message) => {
    const r = await api.runtime.sendMessage(message).catch((err) => ({ error: String(err.message || err) }));
    if (r && r.error) alert(`Couldn’t do that: ${r.error}`);
    refresh();
  };
  const remove = () => {
    const what = copies === 1 ? 'the copy' : `all ${copies} copies`;
    if (confirm(`Delete ${what} of what you sent? Your applications stay in the log.`))
      send({ type: 'jtf:record-delete', all: true });
  };
  return group(
    'What you sent',
    null,
    el(
      'label',
      { className: 'check top' },
      el('input', {
        type: 'checkbox',
        name: 'keepSent',
        checked: settings.keepSent === true,
        disabled: off,
        onchange: (e) => send({ type: 'jtf:record-choose', keep: e.target.checked }),
      }),
      el(
        'span',
        {},
        el('strong', { textContent: 'Keep a copy of what I send' }),
        el('br'),
        el('span', {
          className: 'muted',
          textContent:
            'Your answers and letter, what was changed in your CV, and the job’s description if JobToFill read it, with each application on the Applications page. In this browser and your backup file. Never diversity, health, legal or ID answers, passwords or cards. Off: the copies already made stay until you delete them.',
        }),
      ),
    ),
    off
      ? el('p', {
          className: 'muted',
          textContent: 'Needs the application log, which is off: Settings › Settings › “Keep an application log”.',
        })
      : null,
    copies
      ? el(
          'div',
          { className: 'row spaced' },
          el('span', {
            className: 'muted',
            textContent: `${plural(copies, 'copy', 'copies')} ${copies === 1 ? 'is' : 'are'} kept.`,
          }),
          el('button', { type: 'button', className: 'danger', textContent: 'Delete all copies', onclick: remove }),
        )
      : null,
  );
}

export async function renderHistory({ refresh }) {
  const all = await store.getHistory();
  const copies = (await store.recordIds()).length;
  const past = (await store.getPast()).length;
  const history = all.filter((h) => !h.old);
  const settings = await store.getSettings();
  const rows = history.map((h) => {
    const e = tracker.employerOf(h);
    return el(
      'tr',
      {},
      el('td', { textContent: new Date(h.date).toLocaleString() }),
      el('td', { textContent: e.company || '' }),
      el(
        'td',
        {},
        /^https?:\/\//.test(h.url || '')
          ? el('a', { href: h.url, target: '_blank', rel: 'noopener', textContent: e.role || h.title || h.url })
          : e.role || h.title || '',
      ),
      el('td', { textContent: tracker.stageWords(tracker.settle({ ...h })) }),
      el('td', { className: 'mono', textContent: h.host }),
      el('td', { textContent: String(h.filled) }),
      el('td', { textContent: h.profile || '' }),
    );
  });
  const clear = async () => {
    const also = [copies && 'the copies kept with it', past && 'what is remembered of deleted applications'];
    const words = also.filter(Boolean).join(' and ');
    if (!confirm(`Clear the application log, old attempts included${words && `, and ${words}`}?`)) return;
    await store.clearHistory();
    refresh();
  };
  return [
    sectionHead(
      'Application log',
      'Every job application you filled, when it was sent, and with the tracker how far each got. Stored only in this browser.',
    ),
    await followGroup(settings),
    copiesGroup(settings, copies, refresh),
    tidyGroup(settings, all.length - history.length, past, refresh),
    group(
      plural(history.length, 'application'),
      null,
      rows.length
        ? table(['When', 'Employer', 'Role', 'Stage', 'Site', 'Fields', 'Profile'], rows)
        : el('p', { className: 'empty', textContent: 'Nothing yet. Fill a job application and it will show up here.' }),
      el(
        'div',
        { className: 'row spaced' },
        el('button', {
          type: 'button',
          textContent: 'Export CSV',
          disabled: !rows.length,
          onclick: () => download(new Blob([toCsv(history)], { type: 'text/csv' }), 'jobtofill-applications.csv'),
        }),
        el('button', {
          type: 'button',
          className: 'danger',
          textContent: 'Clear log',
          disabled: !all.length && !past,
          onclick: clear,
        }),
      ),
    ),
  ];
}

/* ----------------------------------------------------------- settings */

const TOGGLES = [
  [
    'overwrite',
    'Overwrite fields that already have a value',
    'Off: only empty fields are filled, so nothing you typed gets replaced.',
  ],
  ['highlight', 'Highlight filled fields', 'Outlines each field JobToFill filled until you click into it.'],
  ['toast', 'Show a summary on the page', 'After filling with the keyboard shortcut or right-click menu.'],
  [
    'comboboxes',
    'Operate custom dropdowns',
    'Opens searchable dropdowns (Workday, Greenhouse, react-select…) and picks the matching option.',
  ],
  [
    'consents',
    'Tick acknowledgement boxes',
    'Privacy-notice, “I confirm” and “I agree with the terms and conditions” checkboxes. Marketing and talent-pool opt-ins are never ticked. Off: they are left for you.',
  ],
  [
    'logApplications',
    'Keep an application log',
    'Remember each job application you filled, and note when its page says it was sent. Read on your device; nothing is sent anywhere.',
  ],
  [
    'accountFlow',
    'Sign in and create job-portal accounts for me',
    'On a sign-in or sign-up page you fill, JobToFill clicks the page’s own “Sign in” or “Create account” (ticking the sign-up form’s terms box), waits for you to solve any “I’m not a robot” check, and fills the code emailed to you. It never submits a job application.',
  ],
  [
    'autoAdvance',
    'Move through multi-step applications for me',
    'On an application in steps (Workday, Oracle, Phenom…), JobToFill clicks the step’s own “Next” or “Save and Continue” once everything on it is filled, then fills the next step. It stops at anything left for you (a required box, the terms, an error) and before the step that submits: that is always yours. Never runs on checkouts. Each step is saved with the employer’s site as you go, as when you click “Next” yourself.',
  ],
];

/** Hidden by the person while something it lists is still to do (the optional steps aside)? */
async function setupHidden(settings, profile) {
  if (!settings.setupDismissed) return false;
  const resume = !!(await store.docInfo(profile.id)).resume;
  return !setupComplete(setupSteps({ profile, resume, pinned: await toolbarPinned() }));
}

export async function renderSettings({ state }) {
  const settings = await store.getSettings();
  const toggle = ([key, label, hint]) =>
    el(
      'label',
      { className: 'check top' },
      el('input', {
        type: 'checkbox',
        name: key,
        checked: !!settings[key],
        onchange: (e) => store.saveSettings({ [key]: e.target.checked }),
      }),
      el(
        'span',
        {},
        el('strong', { textContent: label }),
        el('br'),
        el('span', { className: 'muted', textContent: hint }),
      ),
    );
  const shortcut = (await fillShortcut()) || 'not set';
  const where = isFirefox ? 'about:addons → ⚙ → Manage Extension Shortcuts' : 'chrome://extensions/shortcuts';

  return [
    sectionHead('Settings'),
    group('Filling', null, el('div', { className: 'stack' }, TOGGLES.map(toggle))),
    group(
      'Keyboard shortcut',
      null,
      el(
        'p',
        {},
        'Fill the current page: ',
        el('kbd', { textContent: shortcut }),
        ' — ',
        el('button', {
          type: 'button',
          className: 'link',
          textContent: 'change shortcut',
          title: where,
          onclick: openShortcutSettings,
        }),
      ),
      el(
        'p',
        { className: 'muted' },
        'You can also right-click any page or field: “Fill this page”, “Insert from profile” and “Generate strong password”.',
      ),
    ),
    // The checklist at the top of the page, once hidden, can come back from here.
    (await setupHidden(settings, state.profile))
      ? group(
          'Get started',
          null,
          el('button', {
            type: 'button',
            textContent: 'Show the Get started list again',
            onclick: async (e) => {
              const card = e.currentTarget.closest('.group');
              await store.saveSettings({ setupDismissed: false });
              card.remove();
              window.scrollTo(0, 0);
            },
          }),
        )
      : null,
  ];
}

/* ------------------------------------------------------------- backup */

/** Automatic backup: the file the background keeps in Downloads/JobToFill, and its status. */
async function autoBackupGroup(saveNow) {
  const settings = await store.getSettings();
  const status = el('p', { className: 'muted', id: 'backup-status' });
  const show = el('button', { type: 'button', className: 'small ghost', textContent: 'Show file', hidden: true });

  const describe = async () => {
    const info = await store.getBackupInfo();
    if (info.error && (!info.at || info.errorAt > info.at)) {
      status.className = 'error';
      status.textContent = `The last backup failed: ${info.error}`;
    } else if (info.at) {
      status.className = 'muted';
      status.textContent = `Last saved ${new Date(info.at).toLocaleString()} to ${info.path}`;
    } else {
      status.className = 'muted';
      status.textContent = 'Nothing saved yet: the file is written once your profile has something in it.';
    }
    show.hidden = !info.at;
  };
  show.onclick = async () => {
    const [item] = (await api.downloads.search({ orderBy: ['-startTime'] })).filter(store.isBackupDownload);
    if (item) api.downloads.show(item.id);
  };
  const now = el('button', {
    type: 'button',
    className: 'small',
    textContent: 'Back up now',
    onclick: async () => {
      await saveNow();
      status.className = 'muted';
      status.textContent = 'Saving…';
      const r = await api.runtime.sendMessage({ type: 'jtf:backup' });
      if (r && r.skipped) status.textContent = 'Nothing to back up yet: fill in your profile first.';
      else await describe();
    },
  });
  await describe();

  return group(
    'Automatic backup',
    'Removing JobToFill from the browser deletes everything it stored (and Firefox removes temporary add-ons when it restarts). With this on, a copy is kept up to date in your Downloads folder, and JobToFill offers to restore it when it starts out empty.',
    el(
      'div',
      { className: 'stack' },
      el(
        'label',
        { className: 'check top' },
        el('input', {
          type: 'checkbox',
          name: 'autoBackup',
          checked: settings.autoBackup !== false,
          onchange: (e) => store.saveSettings({ autoBackup: e.target.checked }),
        }),
        el(
          'span',
          {},
          el('strong', { textContent: 'Keep a backup file up to date' }),
          el('br'),
          el('span', {
            className: 'muted',
            textContent:
              'Downloads › JobToFill › jobtofill-backup.json, saved half a minute after a change. It holds your passwords and cards too, unencrypted.',
          }),
        ),
      ),
      status,
      el('div', { className: 'row' }, now, show),
    ),
  );
}

export async function renderBackup({ saveNow, reload }) {
  const include = { documents: true, passwords: true, history: true };
  const check = (key, label) =>
    el(
      'label',
      { className: 'check' },
      el('input', { type: 'checkbox', checked: true, onchange: (e) => (include[key] = e.target.checked) }),
      label,
    );
  const message = el('p');
  const picker = el('input', { type: 'file', accept: 'application/json,.json', hidden: true, name: 'import' });

  picker.addEventListener('change', async () => {
    const file = picker.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!confirm('Replace your current profiles and settings with this backup?')) return;
      await store.importData(data);
      await store.setBackupInfo({ paused: false, dismissed: true, previous: null });
      await reload();
    } catch (err) {
      message.className = 'error';
      message.textContent = err.message;
    }
  });

  const exportBackup = async () => {
    await saveNow();
    const data = await store.exportData(include);
    const name = `jobtofill-backup-${new Date().toISOString().slice(0, 10)}.json`;
    download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), name);
  };

  return [
    sectionHead(
      'Backup & restore',
      'Keep your details safe when JobToFill is removed or re-added, or move them to another browser. Backups are plain JSON, passwords and cards included: keep the file somewhere only you can open.',
    ),
    await autoBackupGroup(saveNow),
    group(
      'Export',
      null,
      el(
        'div',
        { className: 'stack' },
        check('documents', 'Include resume and cover-letter files'),
        check('passwords', 'Include passwords and cards'),
        check('history', 'Include the application log'),
        el(
          'div',
          { className: 'row' },
          el('button', { type: 'button', className: 'primary', textContent: 'Download backup', onclick: exportBackup }),
        ),
      ),
    ),
    group(
      'Restore',
      'Replaces all profiles and settings in this browser.',
      el('button', { type: 'button', textContent: 'Choose backup file…', onclick: () => picker.click() }),
      picker,
      message,
    ),
  ];
}
