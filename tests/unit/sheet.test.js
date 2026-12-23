// The form as it stands: content/sheet.js over a stand-in page (its fields are descriptors with a box that holds a
// value), and lib/sheets.js, which puts the frames together and keeps the steps left behind.
'use strict';
const { mock, test } = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');

const JTF = load();
const { fields, matcher, decide, accounts } = JTF;
globalThis.JTF.answers = require('../../extension/lib/answers.js');
require('../../extension/content/snapshot.js');
const { create } = require('../../extension/content/sheet.js');
const sheets = require('../../extension/lib/sheets.js');

function ada() {
  const p = { ...fields.createProfile('Test'), id: 'ada' };
  Object.assign(p.personal, { firstName: 'Ada', lastName: 'Lovelace', dob: '1990-12-10' });
  Object.assign(p.contact, { email: 'ada@example.com', phoneCountryCode: '+44', phone: '20 7946 0958' });
  p.education = [
    {
      school: 'UCL',
      degree: 'BSc',
      field: 'Mathematics',
      startDate: '2012-09',
      endDate: '2016-06',
      gpa: '',
      location: '',
    },
  ];
  p.eeo = { ...p.eeo, gender: 'Female' };
  return p;
}

/** A box on the page: `label` is its question, `value` what it holds, `kind` and `options` as content/dom.js gives them. */
function box(label, value = '', { kind = 'text', options, ...more } = {}) {
  const el = {
    localName: kind === 'textarea' ? 'textarea' : 'input',
    isConnected: true,
    value,
    focused: 0,
    focus: () => el.focused++,
    ...more,
  };
  const signals = typeof label === 'string' ? { label } : label;
  return { el, kind, desc: desc(signals, { kind, options: options ? opts(...options) : null }) };
}

/** The page around the boxes: enough of a window for the reader, and a hand to press its buttons with. */
function form(boxes, more = {}) {
  const on = {};
  const listen = (type, fn) => (on[type] = [...(on[type] || []), fn]);
  const unlisten = (type, fn) => (on[type] = (on[type] || []).filter((f) => f !== fn));
  globalThis.document = {
    title: 'Apply',
    addEventListener: listen,
    removeEventListener: unlisten,
    hasFocus: () => true,
  };
  globalThis.addEventListener = listen;
  globalThis.location = { href: 'https://jobs.example.com/apply' };
  JTF.dom = { isRequired: (f) => !!f.el.required, isVisible: (el) => !el.unseen };
  JTF.fill = {
    hasValue: (f) => !!f.el.value,
    currentValue: (f) => f.el.value,
    scrollAndFlash: (el) => (page.shown = el),
  };
  const page = {
    boxes,
    sent: [],
    scans: 0,
    slow: 0,
    filling: false,
    dirty: false,
    outcomes: new Map(),
    by: new Map(),
    st: { application: true, progress: null, final: false, next: 'Next' },
    fire: (type, e = {}) => (on[type] || []).slice().forEach((fn) => fn(e)),
    /** Press a button by its words, by hand unless told otherwise. */
    press(words, isTrusted = true) {
      const button = { textContent: words, getAttribute: () => null, matches: (sel) => /button/.test(sel) };
      page.fire('click', { isTrusted, target: button, composedPath: () => [button] });
    },
    ...more,
  };
  const sheet = create({
    run: 'r1',
    scan(payload) {
      page.scans++;
      page.at += page.slow;
      const { results, context } = matcher.plan(
        page.boxes.map((f) => f.desc),
        (payload && payload.profile) || ada(),
      );
      return { fields: page.boxes, results, context };
    },
    busy: () => page.filling,
    step: () => page.st,
    about: () => ({ jobLocation: '' }),
    value(f, r, profile, context) {
      const d = decide.field(f.desc, r, profile, context, { ctx: { secrets: null } });
      return d.action === 'fill' ? d.value : null;
    },
    label: (f, r) => (r && r.type ? fields.labelOf(r.type) : f.kind),
    said: (f) => f.el.said || '',
    mine: (f) => page.by.get(f.el) || '',
    why: (f, r, def, has) => (has ? '' : r && r.type ? 'missing' : 'unknown'),
    files: (f) => f.el.files || [],
    took: (f) => !!f.el.sent,
    sending: (f) => !!f.el.sending,
    gone: () => page.gone || [],
    stand: (f) => (f.el.isConnected ? f.el : f.el.place || null),
    secret: (f) => !!f.el.never,
    captcha: (el) => !!el.captcha,
    outcome: (el) => page.outcomes.get(el) || '',
    watcher: () => ({ isDirty: () => page.dirty, reset: () => (page.dirty = false), disconnect: () => {} }),
    write: async (f, v) => ((f.el.value = v.text), !f.el.refuses),
    yours: () => (page.yours = true),
    send: (m) => page.sent.push(m),
  });
  const read = (payload) => sheet.read({ profile: ada(), docs: {}, ...payload });
  return { page, sheet, read, row: (q) => read().rows.find((r) => r.question === q) };
}

const SCHOOLS = ['Select…', 'University College London', 'Concordia University', 'Other'];

/* ------------------------------------------------------------ the reader */

test('what a box holds, and whether your profile says the same', () => {
  const { row } = form([
    box('Email', 'ada@exmaple.com'),
    box('Phone number', '020 7946 0958'),
    box('First name', 'ada'),
    box('School', 'UCL (University College London)'),
    box('Why do you want to work here?', 'The engines.', { kind: 'textarea' }),
  ]);
  assert.equal(row('Email').agrees, false, 'a letter out of place');
  assert.equal(row('Email').expected, 'ada@example.com');
  assert.equal(row('Phone number').agrees, true, 'the same number, written the local way');
  assert.equal(row('First name').agrees, true);
  assert.equal(row('School').agrees, true, 'the college by both its names');
  const essay = row('Why do you want to work here?');
  assert.deepEqual([essay.agrees, essay.value], [null, 'The engines.'], 'writing is no one fact to compare');
  const wrong = form([box('University', 'Concordia University', { kind: 'select', options: SCHOOLS })]).row(
    'University',
  );
  assert.deepEqual(
    [wrong.agrees, wrong.could],
    [false, 'University College London'],
    'and the option that would say it',
  );
});

test('a hidden upload that is empty again once your CV has gone in isn’t asked for twice', () => {
  // A form that takes the file from its input and clears it, showing only "Uploaded.".
  const cv = box('Resume/CV', '', { kind: 'file', required: true, unseen: true });
  const { read } = form([cv, box('Transcript', '', { kind: 'file', required: true, unseen: true })]);
  const asks = () => read().rows.map((r) => r.required);
  assert.deepEqual(asks(), [true, true], 'nothing has been sent yet');
  cv.el.sent = true;
  assert.deepEqual(asks(), [false, true], 'and the transcript beside it is still wanted');
});

test('a list left on its way out is no disagreement, and one without your answer offers none', () => {
  const at = (value, options) => form([box('University', value, { kind: 'select', options })]).row('University');
  assert.notEqual(at('Other', SCHOOLS).agrees, false);
  assert.notEqual(at('My university is not listed', [...SCHOOLS, 'My university is not listed']).agrees, false);
  const none = at('Concordia University', ['Select…', 'Concordia University', 'McGill University']);
  assert.deepEqual([none.agrees, none.could], [false, '']);
});

test('a question as a person reads it: its star, its upload’s button, one box of a date', () => {
  const { read } = form([
    box('Full name ✱', 'Ada Lovelace'),
    box('Resume Choose file', '', { kind: 'file', files: ['ada_cv.pdf'] }),
    box({ label: 'School', section: 'Education' }, 'UCL'),
    box({ placeholder: 'MM', section: 'Education', name: '[educations][][start_date][month]' }, '09'),
    box({ placeholder: 'YYYY', section: 'Education', name: '[educations][][start_date][year]' }, '2012'),
  ]);
  const { rows } = read();
  assert.deepEqual([rows[0].question, rows[0].required], ['Full name', true]);
  assert.deepEqual([rows[1].question, rows[1].state, rows[1].files], ['Resume', 'filled', ['ada_cv.pdf']]);
  assert.match(rows[3].question, /start.*: month$/i);
  assert.match(rows[4].question, /start.*: year$/i);
});

test('an upload whose box the page took away for its file keeps its row, where the box stood', () => {
  // Pinpoint (MNI) leaves a chip, “ada_cv.pdf ×”; the panel and the copy of what was sent had no CV at all.
  const phone = box('Phone');
  const chip = { compareDocumentPosition: (el) => (el === phone.el ? 4 : 2), focus: () => {} };
  const cv = box('Résumé / CV', '', { kind: 'file', files: ['ada_cv.pdf'], isConnected: false, place: chip });
  const { page, sheet, read } = form([box('Email', 'ada@example.com'), phone]);
  page.gone = [{ field: cv, r: { type: 'file.resume' } }];
  const { rows } = read();
  assert.deepEqual(
    rows.map((r) => [r.question, r.type, r.state, r.files]),
    [
      ['Email', 'email', 'filled', []],
      ['Résumé / CV', 'file.resume', 'filled', ['ada_cv.pdf']],
      ['Phone', 'phone', 'empty', []],
    ],
  );
  assert.equal(sheet.go(rows[1].id).ok, true);
  assert.equal(page.shown, chip, 'shown where it stands now');

  // Taken by the page, and not yet in: Greenhouse's bar.
  cv.el.sending = true;
  assert.equal(read().rows[1].state, 'empty');
});

test('before a fill, what your profile has is waiting to go in, not missing', () => {
  const { page, read } = form([
    box('First name'),
    box('Middle name'),
    box('Gender', '', { kind: 'select', options: ['Select…', 'Female', 'Male'] }),
    box('CV', '', { kind: 'file' }),
    box('Tell us about a hard problem you solved', '', { kind: 'textarea' }),
  ]);
  const of = (list) => list.map((r) => [r.fills, r.why, r.expected]);
  assert.deepEqual(of(read({ docs: { resume: { name: 'ada_cv.pdf' } } }).rows), [
    [true, '', 'Ada'],
    [false, 'missing', ''],
    [true, '', ''], // only that there is an answer: what it is stays private
    [true, '', ''],
    [false, 'unknown', ''],
  ]);
  assert.equal(read({ docs: {}, fresh: true }).rows[3].fills, false, 'no CV saved, none to put in');
  page.outcomes.set(page.boxes[0].el, 'filled');
  assert.equal(read().rows[0].fills, false, 'filled once and cleared by you: not promised again');
});

const SECRETS = ['hunter2!', '4111111111111111', 'QQ123456C', 'Female', '10/12/1990', 'One caution in 2019', '482913'];
const secretBoxes = () => [
  box('Password', 'hunter2!', { kind: 'password' }),
  box({ label: 'Card number', name: 'cardnumber' }, '4111111111111111'),
  box('National Insurance number', 'QQ123456C'),
  box('Gender', 'Female', { kind: 'select', options: ['Female', 'Male'] }),
  box('Date of birth', '10/12/1990'),
  box('Please give details of any criminal convictions', 'One caution in 2019', { kind: 'textarea' }),
  box('One-time code', '482913'),
];

test('a password, a card, an ID and your answers to sensitive questions never leave the page', () => {
  const { page, read } = form(secretBoxes());
  page.by.set(page.boxes[3].el, 'rules');
  const frame = read();
  const kept = frame.rows.map(sheets.clean);
  for (const secret of SECRETS) {
    assert.ok(!JSON.stringify(frame).includes(secret), secret);
    assert.ok(!JSON.stringify(kept).includes(secret), secret);
  }
  assert.deepEqual(
    kept.map((r) => [r.question, r.state, r.hidden]),
    [
      ['Password', 'filled', 'secret'],
      ['Card number', 'filled', 'secret'],
      ['National Insurance number', 'filled', 'private'],
      ['Gender', 'filled', 'private'],
      ['Date of birth', 'filled', 'private'],
      ['Please give details of any criminal convictions', 'filled', 'private'],
      ['One-time code', 'filled', 'secret'],
    ],
  );
});

test('what the page says of a private answer is given without it, of any other word for word', () => {
  const { read } = form([
    box({ label: 'National Insurance number', describedby: 'You gave QQ123456, which is too short.' }, 'QQ123456', {
      said: 'Error: QQ 12 34 56 is not a valid National Insurance number.',
    }),
    box('Date of birth', '1/2/1990', { said: 'The value ‘31/12/1990’ is not valid for Date of birth.' }),
    box('Notice period in weeks', '97', { said: '“97” is too long.' }),
  ]);
  const { rows } = read();
  assert.deepEqual(
    rows.map((r) => [r.said, r.help]),
    [
      ['Error: … is not a valid National Insurance number.', 'You gave …, which is too short.'],
      ['The value ‘…’ is not valid for Date of birth.', ''],
      ['“97” is too long.', ''],
    ],
  );
  // What only its help says of it, in other words ("Black Caribbean Chinese" under a list of tags): none of it is kept.
  const told = sheets.clean({
    question: 'Which ethnic groups do you belong to?',
    value: 'Black Caribbean, Chinese',
    help: 'Black Caribbean Chinese',
    said: '31 August 2010 is less than 18 years ago',
  });
  assert.doesNotMatch(JSON.stringify(told), /Caribbean|Chinese|August/);
  // A row no page took it out of: the complaint isn't kept at all.
  const kept = sheets.clean({ question: 'Passport number', value: 'X1234567', said: 'X1234567 is taken' });
  assert.deepEqual([kept.hidden, kept.value, kept.said], ['private', '', '']);
});

test('a captcha’s box is never a row, and a long form says there is more', () => {
  const many = Array.from({ length: 163 }, (_, i) => box(`Question number ${i}`, 'x'));
  const { read } = form([box('Type the letters', '', { captcha: true }), ...many]);
  const { rows, more } = read();
  assert.equal(rows.length, 160);
  assert.equal(more, true);
  assert.ok(!rows.some((r) => /letters/.test(r.question)));
  assert.equal(form([box('First name')]).read().more, false);
});

test('the page is scanned again only when it drew something, never into a fill, and one that never stops waits', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let now = 1000;
  mock.method(performance, 'now', () => (page ? (now += page.slow) : now));
  let page;
  try {
    const f = form([box('First name'), box('Email')]);
    page = f.page;
    f.read();
    f.sheet.follow(60e3);
    f.read();
    assert.equal(page.scans, 1, 'nothing drawn, nothing scanned');
    page.boxes[0].el.value = 'Ada';
    assert.equal(f.read().rows[0].value, 'Ada', 'though what a box holds is read each time');
    page.dirty = true;
    now += 5000;
    f.read();
    assert.equal(page.scans, 2);
    page.filling = true;
    page.dirty = true;
    now += 5000;
    const busy = f.read();
    assert.deepEqual([page.scans, busy.busy, busy.rows.length], [2, true, 2]);
    page.filling = false;
    page.slow = 40; // a big form: 40 ms a look at the clock
    f.read();
    assert.equal(page.scans, 3);
    page.dirty = true;
    f.read();
    assert.equal(page.scans, 3, 'so soon after so long a scan, what was read stands');
    now += 5000;
    f.read();
    assert.equal(page.scans, 4);
    assert.equal(f.read({ fresh: true }).reads, 5, 'unless it was asked for');
  } finally {
    mock.restoreAll();
    mock.timers.reset();
  }
});

test('a watched page says once that it changed, says when a fill starts, waits for its end, and stops by itself', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    const { page, sheet, read } = form([box('First name'), box('Email')]);
    const told = () => page.sent.filter((m) => m.type === 'jtf:sheet-changed' && !m.busy).length;
    const begun = () => page.sent.filter((m) => m.type === 'jtf:sheet-changed' && m.busy).length;
    read();
    sheet.follow(60e3);
    for (let i = 0; i < 30; i++) page.fire('input');
    mock.timers.tick(500);
    assert.equal(told(), 1, 'thirty letters, one word');
    page.fire('input');
    mock.timers.tick(5000);
    assert.equal(told(), 1, 'and no other until it was asked');
    read();
    page.filling = true;
    page.fire('change');
    mock.timers.tick(5000);
    assert.deepEqual([told(), begun()], [1, 1], 'a fill at work is said once, and nothing is asked for');
    page.filling = false;
    mock.timers.tick(500);
    assert.equal(told(), 2);
    read();
    // One that put nothing in, from the shortcut: the panel is told it is over all the same.
    page.filling = true;
    mock.timers.tick(3000);
    page.filling = false;
    for (let i = 0; i < 3; i++) mock.timers.tick(500);
    assert.deepEqual([told(), begun()], [3, 2]);
    read();
    mock.timers.tick(60e3);
    page.fire('input');
    page.filling = true;
    mock.timers.tick(5000);
    assert.deepEqual([told(), begun()], [3, 2], 'nobody asked for a minute');
  } finally {
    mock.timers.reset();
  }
});

test('the box you are in is said by its row, once, and never a fill’s own moves', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    const { page, sheet, read } = form([box('First name'), box('Email')]);
    const [first, email] = read().rows.map((r) => r.id);
    sheet.follow(60e3);
    const at = () => page.sent.filter((m) => m.type === 'jtf:sheet-focus').map((m) => m.id);
    page.fire('focusin', { target: page.boxes[0].el });
    page.fire('focusin', { target: page.boxes[0].el });
    page.fire('focusin', { target: page.boxes[1].el });
    assert.deepEqual(at(), [first, email]);
    page.filling = true;
    page.fire('focusin', { target: page.boxes[0].el });
    page.filling = false;
    assert.deepEqual(at(), [first, email]);
    page.fire('focusout', { relatedTarget: null });
    assert.deepEqual(at(), [first, email, ''], 'out of the boxes, onto the page');
    globalThis.document.hasFocus = () => false;
    page.fire('focusin', { target: page.boxes[1].el });
    page.fire('focusout', { relatedTarget: null });
    assert.equal(at().at(-1), email, 'gone to the panel: your place is kept');
  } finally {
    mock.timers.reset();
  }
});

test('a row’s box is shown and focused, a group’s at the choice you made, one drawn again is gone', () => {
  const group = box('Are you over 18?', 'Yes', { kind: 'radio', options: ['Yes', 'No'] });
  group.members = [0, 1].map((i) => ({ isConnected: true, checked: i === 1, focused: 0, focus() { this.focused++; } })); // prettier-ignore
  const { page, sheet, read } = form([box('First name', 'Ada'), group]);
  const [first, over] = read().rows;
  assert.deepEqual(sheet.go(first.id), { ok: true });
  assert.equal(page.shown, page.boxes[0].el);
  assert.equal(page.boxes[0].el.focused, 1);
  assert.ok(page.yours, 'the page stays where you were taken');
  sheet.go(over.id);
  assert.equal(group.members[1].focused, 1);
  page.boxes[0].el.isConnected = false;
  assert.deepEqual(sheet.go(first.id), { ok: false, reason: 'gone' });
  assert.deepEqual(sheet.go('r1-s99'), { ok: false, reason: 'gone' });
});

test('an answer goes into its box only while it holds what you saw, and never into a private one or a file', async () => {
  const { page, sheet, read } = form([
    box('University', 'Concordia', {}),
    box('Gender', '', { kind: 'select', options: ['Female', 'Male'] }),
    box('CV', '', { kind: 'file' }),
    box('Password', '', { kind: 'password' }),
    box('Why us?', 'Because.', { kind: 'textarea' }),
  ]);
  const [school, gender, cv, password, why] = read().rows;
  assert.deepEqual(await sheet.set(school.id, { rules: true, was: 'McGill' }), {
    ok: false,
    reason: 'changed',
    value: 'Concordia',
  });
  assert.deepEqual(await sheet.set(school.id, { rules: true, was: 'Concordia' }), { ok: true, value: 'UCL' });
  assert.equal(page.boxes[0].el.value, 'UCL');
  for (const r of [gender, cv, password])
    assert.equal((await sheet.set(r.id, { text: 'x', was: '' })).reason, 'refused', r.question);
  assert.deepEqual(await sheet.set(why.id, { text: 'No', was: 'Because.' }), { ok: true, value: 'No' });
  page.filling = true;
  assert.equal((await sheet.set(why.id, { text: 'Yes', was: 'No' })).reason, 'busy');
  page.filling = false;
  page.boxes[4].el.isConnected = false;
  assert.equal((await sheet.set(why.id, { text: 'Yes', was: 'No' })).reason, 'gone');
});

const lefts = (page) => page.sent.filter((m) => m.type === 'jtf:sheet-left');

test('what a page held is told as you leave it: your own press, once for what it holds', () => {
  const { page, sheet } = form([box('First name', 'Ada')]);
  page.press('Next');
  assert.equal(lefts(page).length, 0, 'a page no fill has been through and no panel has shown is none of its business');
  sheet.filled({ profile: ada() });
  page.press('Next', false);
  assert.equal(lefts(page).length, 0, 'the page’s own script pressed it');
  page.press('Next');
  page.fire('pagehide');
  assert.deepEqual(lefts(page).map((m) => m.why), ['next']); // prettier-ignore
  assert.equal(lefts(page)[0].frame.rows[0].value, 'Ada');
  page.boxes[0].el.value = 'Augusta';
  page.fire('pagehide');
  assert.deepEqual(lefts(page).map((m) => m.why), ['next', 'page'], 'it holds something else now'); // prettier-ignore
  page.press('Submit application');
  assert.equal(lefts(page).at(-1).why, 'send', 'sending it is told, though nothing changed since');
  page.press('Submit application');
  assert.equal(lefts(page).length, 3);
  page.press('Save draft');
  assert.equal(lefts(page).length, 3, 'a button that goes nowhere');
});

test('a page left for another is told as it starts to go: what it says from pagehide can be dropped with it', () => {
  const { page, sheet } = form([box('First name', 'Ada')]);
  sheet.filled({ profile: ada() });
  page.fire('beforeunload');
  assert.deepEqual(lefts(page).map((m) => m.why), ['page']); // prettier-ignore
  page.fire('pagehide');
  assert.equal(lefts(page).length, 1, 'and not a second time');
});

test('a page that is no application, or has nothing in it, is left without a word', () => {
  const quiet = form([box('Search', 'engines')]);
  quiet.page.st = { application: false };
  quiet.sheet.filled({ profile: ada() });
  quiet.page.press('Next');
  assert.equal(lefts(quiet.page).length, 0);
  const empty = form([box('First name')]);
  empty.sheet.filled({ profile: ada() });
  empty.page.press('Next');
  assert.equal(lefts(empty.page).length, 0);
});

test('a form filled is read once the page is at rest, so the first press isn’t the one that waits for it', () => {
  const idle = [];
  globalThis.requestIdleCallback = (fn) => idle.push(fn);
  try {
    const f = form([box('First name', 'Ada')]);
    f.page.slow = 0;
    f.sheet.filled({ profile: ada() });
    assert.equal(f.page.scans, 0, 'never in the way of the fill itself');
    idle.shift()();
    assert.equal(f.page.scans, 1);
    // Pressed before the page came to rest: read then, and not again after.
    f.sheet.filled({ profile: ada() });
    f.page.press('Next');
    const before = f.page.scans;
    idle.shift()();
    assert.equal(f.page.scans, before);
    // A fill at work is never read into.
    f.sheet.filled({ profile: ada() });
    f.page.filling = true;
    idle.shift()();
    assert.equal(f.page.scans, before);
  } finally {
    delete globalThis.requestIdleCallback;
  }
});

test('the first read, the slowest by far, sets no pace: what a page draws after it is read at once', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let now = 1000;
  let slow = 800;
  mock.method(performance, 'now', () => (now += slow));
  try {
    const { page, sheet, read } = form([box('First name')]);
    read();
    slow = 0;
    sheet.follow(60e3);
    page.dirty = true; // step 2, a moment later
    now += 100;
    read();
    assert.equal(page.scans, 2);
  } finally {
    mock.restoreAll();
    mock.timers.reset();
  }
});

test('a press is never held up: a form slow to read is told from the fields already known', () => {
  let now = 0;
  const f = form([box('First name', 'Ada')]);
  mock.method(performance, 'now', () => (now += f.page.slow));
  try {
    f.page.slow = 5;
    f.sheet.filled({ profile: ada() });
    f.page.press('Next');
    assert.equal(f.page.scans, 1);
    f.page.boxes[0].el.value = 'Augusta';
    f.page.press('Next');
    assert.equal(f.page.scans, 2, 'a quick one is read again: what was drawn since is in it');
    f.page.slow = 100;
    f.read({ fresh: true });
    const before = f.page.scans;
    f.page.boxes[0].el.value = 'Ada';
    f.page.press('Next');
    assert.equal(f.page.scans, before);
    assert.equal(lefts(f.page).at(-1).frame.rows[0].value, 'Ada', 'with what they hold now');
  } finally {
    mock.restoreAll();
  }
});

test('however slow a form is to read, a press tells the step it is on, not the one read before it', () => {
  let now = 0;
  const f = form([box('First name', 'Ada')]);
  const asked = () =>
    lefts(f.page)
      .at(-1)
      .frame.rows.map((r) => r.question);
  mock.method(performance, 'now', () => (now += f.page.slow));
  try {
    f.page.slow = 100;
    f.sheet.filled({ profile: ada() });
    f.page.press('Next');
    // The next step in its place, filled: its fields were never read.
    f.page.boxes[0].el.isConnected = false;
    f.page.boxes = [box('Last name', 'Lovelace')];
    f.page.press('Submit application');
    assert.deepEqual(asked(), ['Last name']);
    // A step drawn below the one before, which stays.
    f.page.boxes = [...f.page.boxes, box('Email', 'ada@example.com')];
    f.sheet.filled({ profile: ada() });
    f.page.press('Submit application');
    assert.deepEqual(asked(), ['Last name', 'Email']);
    assert.equal(f.page.scans, 3);
  } finally {
    mock.restoreAll();
  }
});

/* ----------------------------------------------------------- the background */

test('a row is kept as what it is, whatever the page made of it', () => {
  const hostile = {
    id: 'x'.repeat(500),
    question: 'What is your gender?',
    value: 'Female',
    expected: 'Female',
    could: 'Female',
    agrees: true,
    by: 'root',
    files: 'nope',
    extra: 'Female',
    kind: 'select',
  };
  const r = sheets.clean(hostile);
  assert.ok(!JSON.stringify(r).includes('Female'));
  assert.deepEqual([r.id.length, r.by, r.files, r.agrees, r.hidden], [40, '', [], null, 'private']);
  assert.deepEqual(sheets.clean(null).state, 'empty');
  const vague = sheets.clean({
    question: 'Please select',
    kind: 'select',
    value: 'Asian',
    options: ['White', 'Black', 'Asian'],
  });
  assert.deepEqual([vague.hidden, vague.value], ['private', ''], 'told by its choices, when its words say nothing');
  assert.ok(!('options' in vague));
});

const frameOf = (n, rows = [{ question: `Q${n}`, state: 'filled', value: 'v' }]) => ({
  url: 'https://jobs.example.com/apply?s=' + n,
  progress: { step: n, total: 20, label: `Part ${n}` },
  rows: rows.map(sheets.clean),
});

test('a step seen again takes its own place, and the oldest give way: fifteen steps, 400,000 characters', () => {
  let steps = [];
  for (let n = 1; n <= 15; n++) steps = sheets.withStep(steps, frameOf(n), n);
  steps = sheets.withStep(steps, frameOf(3, [{ question: 'Q3', state: 'filled', value: 'changed' }]), 99);
  assert.equal(steps.length, 15);
  assert.deepEqual([steps[2].label, steps[2].at, steps[2].rows[0].value], ['Part 3', 99, 'changed']);
  steps = sheets.withStep(steps, frameOf(16), 100);
  assert.deepEqual([steps.length, steps[0].label, steps.at(-1).label], [15, 'Part 2', 'Part 16']);
  const long = (n) => frameOf(n, Array.from({ length: 20 }, (_, i) => ({ question: `${n}.${i}`, state: 'filled', value: 'x'.repeat(7500) }))); // prettier-ignore
  steps = [1, 2, 3].reduce((all, n) => sheets.withStep(all, long(n), n), []);
  assert.deepEqual(steps.map((s) => s.label), ['Part 2', 'Part 3'], 'three of 150,000 don’t fit'); // prettier-ignore
});

/** The background's part, with one tab showing `frames`. */
function background(frames, { url = 'https://jobs.example.com/apply', facts, worked = false, made } = {}) {
  const held = {};
  const calls = [];
  const tab = { id: 7, url, title: 'Apply' };
  const b = { tab, held, calls };
  Object.assign(
    b,
    sheets.create({
      api: { tabs: { get: async (id) => (id === 7 && !b.gone ? tab : Promise.reject(new Error('No tab'))), onRemoved: { addListener: (fn) => (b.removed = fn) } } }, // prettier-ignore
      store: { getActive: async () => ({ profile: ada(), settings: {} }), docInfo: async () => ({}) },
      callFrames: async (id, name) => (calls.push(name), name === 'sheet' ? frames : []),
      execute: async () => (facts || [{ top: true, big: true, href: url, shown: [] }]).map((result) => ({ result })),
      readTrail: async () => [],
      area: () => ({
        get: async (k) => (k in held ? { [k]: structuredClone(held[k]) } : {}),
        set: async (o) => void Object.assign(held, structuredClone(o)),
        remove: async (k) => void delete held[k],
      }),
      appliedTabs: { current: async () => '' },
      hosts: () => [],
      jobOf: async () => null,
      why: (code) => ({ unknown: 'nothing answers it' })[code],
      cantRead: async () => 'JobToFill can’t run on this page.',
      worked: async () => worked,
      held: async () => ({ made }),
    }),
  );
  return b;
}
const page = (rows, more) => ({
  frameId: 0,
  url: 'https://jobs.example.com/apply',
  title: 'Apply',
  reads: 1,
  rows,
  ...more,
});

test('the frames of a page as one list, the top’s first, with the words for what is left', async () => {
  const b = background([
    page([{ id: 'b1', question: 'In the frame', state: 'empty', why: 'unknown' }], { frameId: 4, application: true }),
    page([{ id: 'a1', question: 'On top', state: 'filled', value: 'yes' }]),
    { frameId: 9, error: 'gone' },
  ]);
  const view = await b.read(7);
  assert.deepEqual(view.rows.map((r) => [r.frameId, r.question, r.whyWords]), [[0, 'On top', undefined], [4, 'In the frame', 'nothing answers it']]); // prettier-ignore
  assert.equal(view.application, true);
  assert.equal((await b.read(8)).closed, true);
});

test('the CV and letter written for this job are told from the ones your profile has, by what their boxes show', async () => {
  const made = { 'file.resume': 'ada_cv_acme.pdf', coverLetter: 'Dear Acme,\n\nI check trades.' };
  const file = (name, more) => ({ type: 'file.resume', kind: 'file', by: 'rules', files: name ? [name] : [], ...more });
  const letter = (value) => ({ type: 'coverLetter', kind: 'textarea', state: 'filled', value });
  const rows = [
    file('ada_cv_acme.pdf', { state: 'filled' }),
    file('ada_cv.pdf', { state: 'filled' }),
    file('', { state: 'empty', fills: true }),
    file('', { state: 'empty' }),
    letter('Dear Acme,\n\nI check trades.'),
    letter('Dear Acme,\n\nI check every trade.'),
    { type: 'email', state: 'filled', value: 'ada@example.com' },
  ];
  const read = async (made) => (await background([page(rows)], { made }).read(7)).rows.map((r) => !!r.made);
  assert.deepEqual(await read(made), [true, false, true, false, true, false, false]);
  assert.deepEqual(
    await read(undefined),
    rows.map(() => false),
  );
});

test('a frame you can see that nothing could be read from is counted, and a captcha’s or a tracker’s isn’t', () => {
  const top = (...shown) => ({ top: true, big: true, href: 'https://a.example', shown });
  const child = (href, big = true, ...shown) => ({ top: false, big, href, shown });
  assert.equal(sheets.unreadIn([top('https://b.example')]), 1);
  assert.equal(
    sheets.unreadIn([top('https://b.example'), child('https://b.example')]),
    0,
    'read, though it has no boxes',
  );
  assert.equal(
    sheets.unreadIn([top('https://b.example'), child('https://t.example', false)]),
    1,
    'a tracker’s 1×1 doesn’t stand in for it',
  );
  assert.equal(sheets.unreadIn([top('https://www.google.com/recaptcha/api2/bframe?x')]), 0);
  assert.equal(sheets.unreadIn([top('https://b.example'), child('https://b.example', true, 'data:text/html,x')]), 1);
  assert.ok(accounts.isCaptchaFrame('https://www.google.com/recaptcha/api2/bframe?x'));
});

test('a panel that follows the tab you are on reads none you haven’t asked it to', async () => {
  const b = background([page([{ id: 'a1', question: 'On top', state: 'empty' }])]);
  const first = await b.read(7, { known: true });
  assert.deepEqual([first.asked, first.title, first.rows], [false, 'Apply', undefined]);
  assert.deepEqual(b.calls, [], 'the page wasn’t touched');
  assert.equal((await b.read(7, { asked: true })).rows.length, 1);
  assert.equal((await b.read(7, { known: true })).rows.length, 1, 'asked once, it is read until the tab closes');
  b.removed(7);
  assert.deepEqual(Object.keys(b.held), []);
  const filled = background([page([{ id: 'a1', question: 'On top', state: 'empty' }])], { worked: true });
  assert.equal((await filled.read(7, { known: true })).rows.length, 1, 'a page you had filled was asked for');
  // A new tab, the browser's settings: said at once, not offered and then refused.
  b.tab.url = 'chrome://newtab/';
  assert.deepEqual(await b.read(7, { known: true }), { error: 'JobToFill can’t run on this page.' });
});

test('the steps you left are kept with the tab, until it goes on to another application', async () => {
  const b = background([
    page([{ id: 'a2', question: 'Second', state: 'empty' }], { progress: { step: 2, total: 2, label: 'Two' } }),
  ]);
  const seen = [];
  b.onLeft((e) => seen.push([e.why, e.record.steps.length]));
  const sender = { tab: b.tab, url: b.tab.url };
  const step1 = { url: b.tab.url, progress: { step: 1, total: 2, label: 'One' }, rows: [{ question: 'Gender', state: 'filled', value: 'Female', options: ['Male', 'Female'] }] }; // prettier-ignore
  await b.left({ why: 'next', frame: step1 }, sender);
  assert.deepEqual(seen, [['next', 1]]);
  const view = await b.read(7);
  assert.deepEqual(view.earlier.map((s) => [s.label, s.rows[0].state]), [['One', 'filled']]); // prettier-ignore
  assert.ok(!JSON.stringify(b.held).includes('Female'));
  await b.fine(7, 'school:1');
  assert.deepEqual((await b.read(7)).fine, ['school:1']);
  b.tab.url = 'https://boards.greenhouse.io/acme/jobs/2222';
  await b.left({ why: 'next', frame: { ...step1, url: b.tab.url } }, sender);
  b.tab.url = 'https://boards.greenhouse.io/other/jobs/3333';
  await b.left({ why: 'next', frame: { ...step1, url: b.tab.url } }, sender);
  const kept = b.held['sheet:7'];
  assert.deepEqual([kept.steps.length, kept.fine], [1, []], 'another application starts afresh');
});

test('a page that says what it held as its tab closes leaves nothing behind', async () => {
  const b = background([]);
  const seen = [];
  b.onLeft((e) => seen.push(e.record.steps.length));
  b.removed(7);
  b.gone = true;
  await b.left({ why: 'page', frame: { url: b.tab.url, rows: [{ question: 'School', state: 'filled', value: 'UCL' }] } }, { tab: b.tab, url: b.tab.url }); // prettier-ignore
  assert.deepEqual([seen, Object.keys(b.held)], [[1], []]);
});
