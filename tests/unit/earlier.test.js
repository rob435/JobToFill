// Was there an application for this job before? (lib/again.js), on pairs of real postings and on made-up logs.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');
const JTF = load();
const J = require('../../extension/lib/jobpage.js');
const T = require('../../extension/lib/tracker.js');
require('../../extension/lib/again.js');
const A = JTF.application;

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 23, 12);
const { earlier, atFirm } = T;

const hostOf = (url) => (url ? new URL(url).hostname : '');

/** An entry as background.js logApplication() makes one, `days` ago; sent, unless `more` says otherwise. */
function entry(url, company = '', role = '', location = '', { days = 21, ...more } = {}) {
  const at = NOW - days * DAY;
  const ats = (url && J.ats(url)) || {};
  return {
    id: `${url || company}-${days}`,
    date: at,
    updatedAt: at,
    url,
    jobUrl: '',
    host: hostOf(url),
    title: '',
    company,
    role,
    location,
    ats: ats.name || '',
    jobId: String(ats.jobId || ''),
    atsCompany: ats.company || '',
    filled: 12,
    profileId: 'p1',
    events: [{ at, kind: 'sent' }],
    ...more,
  };
}
const page = (url, company, role, location, more) =>
  entry(url, company, role, location, { days: 0, events: [], id: 'now', ...more });

/** What earlier() says of a page, in short: "sure number sent", "maybe twin sent", or "" for nothing. */
function said(apps, here, options) {
  const r = earlier([].concat(apps), here, NOW, options);
  return r ? `${r.sure} ${r.why} ${r.state}` : '';
}

/* ------------------------------------------------- what was measured on */

/** A row of tests/fixtures/data/earlier-pairs.json: [group, expect, why, the application, the page (where it differs)]. */
function pair([group, expect, why, was, is]) {
  const side = ({ url, company, role, location, daysAgo, ...more }) =>
    entry(url, company, role, location, { days: daysAgo ?? 21, ...more });
  const now = page(is.url, is.company ?? was.company, is.role ?? was.role, is.location ?? was.location, is);
  return { group, expect, why, was: side(was), now };
}

/** How many of each answer earlier() gives for the pairs of each kind (`of` a pair): { same: { sure: 65, … }, … }. */
function score(pairs, of) {
  const out = {};
  for (const p of pairs) {
    const r = earlier([p.was], p.now, NOW);
    const row = (out[of(p)] ||= { sure: 0, likely: 0, maybe: 0, past: 0, none: 0, wrong: [] });
    const says = !r ? 'none' : r.state === 'past' ? 'past' : r.sure;
    row[says]++;
    if (p.expect !== 'same' && ['sure', 'likely'].includes(says))
      row.wrong.push(`${p.why}: ${p.was.company}, ${p.was.role} | ${p.now.company}, ${p.now.role}`);
  }
  return out;
}

test('earlier: no pair of two jobs is taken for one, and most repeats are known', () => {
  const pairs = require('../fixtures/data/earlier-pairs.json').map(pair);
  assert.equal(pairs.length, 208);
  const { same, other } = score(pairs, (p) => (p.expect === 'same' ? 'same' : 'other'));
  assert.deepEqual(other.wrong, []);
  assert.ok(other.maybe <= 9, `${other.maybe} of two jobs called a maybe`);
  assert.ok(same.sure >= 65, `${same.sure} sure`);
  assert.ok(same.sure + same.likely >= 110, `${same.sure + same.likely} sure or likely of ${pairs.length}`);
  assert.ok(same.none <= 4, `${same.none} repeats missed`);
});

// Postings of 80 boards the rules were not made on (what the rest of these boards' showed mended two about places).
test('earlier: nor among postings the rules had never seen', () => {
  const pairs = require('../fixtures/data/earlier-fresh.json').map(pair);
  assert.equal(pairs.length, 174);
  const by = score(pairs, (p) => p.group);
  assert.equal(by.address.sure, 40, 'a form’s address, then its posting’s');
  assert.deepEqual([by.sisters.wrong, by.firms.wrong], [[], []], 'a firm’s other openings, and other firms’');
  assert.ok(by.name.likely >= 28 && by.name.none <= 9, `by another site’s name for it: ${JSON.stringify(by.name)}`);
  // With no address, one written with the same words is taken for it ("Controls/Robotics Intern", "… – Summer 2027").
  assert.ok(by['sisters, by name'].wrong.length <= 2, by['sisters, by name'].wrong.join('\n'));
});

/* ------------------------------------------------------------- how it stood */

const SHELL = 'https://shell.wd3.myworkdayjobs.com/en-GB/ShellCareers/job/London/Assessed-Internship-2027_R205154';
const shell = (more) => entry(`${SHELL}/apply`, 'Shell', 'Assessed Internship Programme 2027', 'London', more);
const ON = page(SHELL, 'Shell', 'Assessed Internship Programme 2027', 'London');

test('earlier: found however the one before it ended, or was put away', () => {
  const at = NOW - 21 * DAY;
  assert.equal(said(shell(), ON), 'sure number sent');
  const events = [
    { at, kind: 'sent' },
    { at: at + DAY, kind: 'rejected' },
  ];
  assert.equal(said(shell({ events }), ON), 'sure number rejected');
  assert.equal(said(shell({ manual: { stage: 'withdrawn', reached: 'applied', at } }), ON), 'sure number withdrawn');
  assert.equal(said(shell({ old: { at: NOW - DAY } }), ON), 'sure number sent');
  assert.equal(said(shell({ old: { at: NOW - DAY, into: 'x' } }), ON), '', 'the copy of one merged');
  assert.equal(said(shell({ again: 'gone' }), ON), 'sure number sent');
  assert.equal(said(shell({ events: [], pressed: { at } }), ON), 'sure number pressed');
  assert.equal(said(shell({ events: [] }), ON), 'sure number filled');
  // One kept of an application since deleted: no events, no title.
  const kept = { id: 'k', url: `${SHELL}/apply`, jobUrl: '', company: 'Shell', role: '', location: '', host: '' };
  assert.equal(
    said({ ...kept, date: at, updatedAt: at, pressed: { at }, filled: 9, gone: true }, ON),
    'sure number pressed',
  );
});

test('earlier: the same role again is known where the log keeps the two apart (tracker.sameApplication)', () => {
  const board = 'https://job-boards.greenhouse.io/shell/jobs/4412345';
  const own = (days) => entry('https://careers.acme.com/apply', 'Acme', 'Operations Analyst', 'London', { days });
  const onOwn = page('https://careers.acme.com/form', 'Acme', 'Operations Analyst', 'London');
  const boarded = [board, 'Shell', 'Assessed Internship Programme 2027', 'London'];
  const onBoard = page(...boarded);
  const no = { at: NOW - 5 * DAY, kind: 'rejected' };
  const refused = shell({ days: 25, events: [{ at: NOW - 25 * DAY, kind: 'sent' }, no] });
  for (const [what, was, now, joined, says] of [
    ['one Workday number, 60 days on', shell({ days: 60 }), ON, true, 'sure number sent'],
    ['one Greenhouse number, 60 days on', entry(...boarded, { days: 60 }), onBoard, true, 'sure number sent'],
    ['on Workday, then on Greenhouse, 3 days on', shell({ days: 3 }), onBoard, true, 'likely name sent'],
    ['an employer’s own site, by name, 10 days on', own(10), onOwn, true, 'likely name sent'],
    ['an employer’s own site, by name, 20 days on', own(20), onOwn, false, 'likely name sent'],
    ['one Workday number, turned down 5 days ago', refused, ON, false, 'sure number rejected'],
  ]) {
    assert.equal(T.sameApplication(was, now, NOW), joined, what);
    assert.equal(said(was, now), says, what);
  }
});

test('earlier: when it was, and which one is told of several', () => {
  const r = earlier([shell()], ON, NOW);
  assert.deepEqual([r.at, r.days, r.intake, r.stood], [NOW - 21 * DAY, 21, 'same', 'sent']);
  const filled = shell({ id: 'filled', events: [], days: 1 });
  const first = shell({ id: 'first', days: 90 });
  const second = shell({ id: 'second', days: 30, again: 'first' });
  assert.equal(
    earlier([filled, first, second], ON, NOW).app.id,
    'second',
    'the last one sent, not the last one filled',
  );
  assert.equal(earlier([filled], ON, NOW).state, 'filled');
  assert.equal(said([filled, first], ON, { skip: ['filled', 'first'] }), '', 'this very fill');
  // The number's before the name's.
  const named = entry('', 'Shell', 'Assessed Internship Programme 2027', 'London', { id: 'mail', days: 2 });
  assert.equal(earlier([named, first], ON, NOW).app.id, 'first');
});

test('earlier: another profile’s applications are not this person’s', () => {
  assert.equal(said(shell({ profileId: 'p2' }), ON), '');
  assert.equal(said(shell({ profileId: '' }), ON), 'sure number sent');
});

test('earlier: an address alone is enough, and nothing is said of a page that says nothing', () => {
  assert.equal(said(shell(), { url: SHELL }), 'sure number sent');
  assert.equal(said(shell(), { url: '' }), '');
  assert.equal(said(shell(), {}), '');
  assert.equal(earlier(undefined, ON, NOW), null);
  assert.equal(said([null, { id: 'empty' }], ON), '');
});

/* -------------------------------------------------------------- addresses */

test('earlier: a sign-in page is the job’s it goes on to', () => {
  const to = encodeURIComponent('/en-GB/ShellCareers/job/London/Assessed-Internship-2027_R205154/apply/applyManually');
  const login = `https://shell.wd3.myworkdayjobs.com/en-GB/ShellCareers/login?redirect=${to}`;
  assert.equal(said(shell(), page(login, 'Shell')), 'sure number sent');
  // The entry logged on one.
  assert.equal(said({ ...shell(), url: login }, ON), 'sure number sent');
  assert.equal(said(shell({ id: 'other' }), page(login.replace('R205154', 'R205155'), 'Shell')), '');
});

test('application.behind: only a job of the same site, however it is written', () => {
  const at = 'https://acme.wd3.myworkdayjobs.com/en-GB/Careers';
  const job = `${at}/job/London/Analyst_R1234567/apply`;
  const path = new URL(job).pathname;
  for (const to of [
    path,
    encodeURIComponent(path),
    encodeURIComponent(encodeURIComponent(path)),
    encodeURIComponent(job),
  ])
    for (const key of ['redirect', 'returnUrl', 'next', 'return_to'])
      assert.equal(A.behind(`${at}/login?${key}=${to}`), job, `${key}=${to}`);
  assert.equal(
    A.behind(`https://acme.example/#/login?next=${encodeURIComponent('/jobs/4412345/apply')}`),
    'https://acme.example/jobs/4412345/apply',
  );
  for (const url of [
    `${at}/login?redirect=${encodeURIComponent('https://evil.example/job/Analyst_R1234567')}`,
    `${at}/login?redirect=//evil.example/job/Analyst_R1234567`,
    `${at}/login?redirect=${encodeURIComponent('/en-GB/Careers/userHome')}`,
    `${at}/login?redirect=javascript:alert(1)`,
    `${at}/login?redirect=%E0%A4%A`,
    `${at}/job/London/Analyst_R7654321?next=${encodeURIComponent(path)}`,
    `${at}/login`,
    'not an address',
    '',
  ])
    assert.equal(A.behind(url), url);
});

test('earlier: the posting’s own page, whatever number its form has', () => {
  const posting = 'https://jobs.smartrecruiters.com/AcmeGroup/744000152107209-graduate-analyst';
  const form =
    'https://jobs.smartrecruiters.com/oneclick-ui/company/AcmeGroup/publication/0b6f6c0e-6a0e-4c1c-9a83-2f7a1b0c9d11';
  const app = entry(form, 'Acme Group', '', '', { jobUrl: posting });
  assert.equal(said(app, page(posting, 'Acme Group', 'Graduate Analyst', 'London')), 'sure number sent');
  // The posting's address not kept: by name.
  const named = entry(form, 'Acme Group', 'Graduate Analyst', 'London');
  assert.equal(said(named, page(posting, 'Acme Group', 'Graduate Analyst', 'London')), 'likely name sent');
});

test('earlier: a page without a number is a job’s only when it is no one address for them all', () => {
  const at = (path, role = '', more = {}) => page(`https://careers.acme.example${path}`, 'Acme', role, '', more);
  const was = (path, role = '', more = {}) => ({
    ...at(path, role, more),
    ...entry(`https://careers.acme.example${path}`, 'Acme', role, '', more),
  });
  assert.equal(
    said(was('/graduate-scheme/apply', 'Graduate Scheme'), at('/graduate-scheme?utm_source=x', 'Graduate Scheme')),
    'sure posting sent',
  );
  assert.equal(said(was('/graduate-scheme/apply'), at('/graduate-scheme')), 'sure posting sent');
  // A portal's one address, and a list's.
  for (const path of [
    '/candidate/applications',
    '/apply',
    '/careers',
    '/portal/home',
    '/en-gb',
    '/jobs/search',
    '/#apply',
  ]) {
    assert.equal(said(was(path), at(path)), '', path);
    assert.equal(said(was(path, 'Risk Analyst'), at(path, 'Tax Analyst')), '', path);
  }
  // Two jobs told apart by the query, or by a route.
  assert.equal(said(was('/vacancy?ref=GR-A1', 'Risk Analyst'), at('/vacancy?ref=GR-B2', 'Tax Analyst')), '');
  assert.equal(said(was('/#/roles/risk'), at('/#/roles/tax')), '');
  // The page kept for next year's.
  assert.equal(
    said(
      was('/vacation-scheme', '2026 Vacation Scheme', { days: 340 }),
      at('/vacation-scheme', '2027 Vacation Scheme'),
    ),
    'maybe posting past',
  );
});

test('earlier: a page of several of a firm’s schemes is no one job’s by its address', () => {
  const at = (path, role) => page(`https://www.acme.example${path}`, 'Acme', role, 'London');
  const was = (path, role) => entry(`https://www.acme.example${path}`, 'Acme', role, 'London');
  for (const path of [
    '/careers/london-vacation-schemes',
    '/training-contracts/',
    '/jobs/internships',
    '/insight-weeks',
  ]) {
    assert.equal(said(was(path, 'Spring Vacation Scheme 2027'), at(path, '')), 'maybe posting sent', path);
    assert.equal(said(was(path, 'Spring Vacation Scheme 2027'), at(path, 'Tax Analyst')), '', path);
    assert.equal(said(was(path, 'Tax Analyst'), at(path, 'Tax Analyst')), 'likely posting sent', path);
  }
  // …and one's own page is its own on every step of it, whatever the step is headed.
  const own = '/careers/vacation-scheme/';
  for (const role of ['', 'Your details', 'Tell us about yourself'])
    assert.equal(said(was(own, 'Vacation Scheme 2027'), at(own, role)), 'sure posting sent', role);
});

test('earlier: a small employer’s two jobs of one name, by their short numbers', () => {
  const at = (n) => `https://careers.acme.example/jobs/job/Graduate-Civil-Engineer/${n}`;
  const was = entry(at(583), 'Acme', 'Graduate Civil Engineer', 'Leeds');
  assert.equal(said(was, page(at(583), 'Acme')), 'sure number sent');
  assert.equal(said(was, page(at(611), 'Acme', 'Graduate Civil Engineer', 'Leeds')), 'maybe twin sent');
  assert.equal(said(was, page(at(611), 'Acme', 'Graduate Civil Engineer', 'London')), '');
});

test('earlier: a number only its page said is never sure', () => {
  const url = 'https://jobs.acme.example/apply';
  const was = (more) => entry(url, 'Acme', 'Risk Analyst Internship 2027', 'London', { jobId: 'R205154', ...more });
  const on = (role, more) =>
    page('https://acme.wd3.myworkdayjobs.com/Careers/job/London/Risk_R205154', 'Acme', role, 'London', more);
  assert.equal(said(was(), on('Risk Analyst Internship 2027')), 'likely number sent');
  assert.equal(said(was(), on('')), 'maybe number sent');
  assert.equal(said(was(), on('Tax Analyst Internship 2027')), '');
  // Another number said of the same name: a second opening.
  const other = earlier([was({ jobId: 'R205199' })], on('Risk Analyst Internship 2027'), NOW);
  assert.deepEqual([other.sure, other.why, other.other], ['maybe', 'twin', 'R205199']);
  // Another firm's of the same number.
  assert.equal(said({ ...was(), company: 'Zenith', url: 'https://zenith.example/apply' }, on('')), '');
});

/* ------------------------------------------------------------- names, intakes */

const named = (role, location = 'London', more = {}) =>
  entry('', 'Acme Capital', role, location, { added: 'email', ...more });
const onAcme = (role, location = 'London') =>
  page('https://job-boards.greenhouse.io/acmecapital/jobs/4412345', 'Acme Capital', role, location);

test('earlier: the same name under another number is never more than a maybe, and says which', () => {
  const was = entry(
    'https://acme.wd3.myworkdayjobs.com/Careers/job/London/Analyst_R57170',
    'Acme',
    'Summer Analyst 2027',
    'London',
  );
  const now = page(
    'https://acme.wd3.myworkdayjobs.com/Careers/job/London/Analyst_R57171',
    'Acme',
    'Summer Analyst 2027',
    'London',
  );
  const r = earlier([was], now, NOW);
  assert.deepEqual([r.sure, r.why, r.other, r.state], ['maybe', 'twin', 'R57170', 'sent']);
  assert.equal(said({ ...was, location: 'Hong Kong' }, now), '', 'another office');
  assert.equal(said({ ...was, role: 'Winter Analyst 2027' }, now), '', 'another role');
});

test('earlier: one role as two pages write it', () => {
  const same = [
    ['Software Engineering Internship 2027', 'Software Engineer Intern - Summer 2027'],
    ['Intern, Software Engineer', 'Software Engineer Intern (R-10223)'],
    ['Quant Trader Graduate', 'Graduate Quantitative Trader (m/f/d)'],
    ['Summer Analyst 2027', '2027 Summer Analyst Programme, London'],
    ['Industrial Placement 2027', '2027 Placement'],
  ];
  for (const [was, now] of same) assert.equal(said(named(was), onAcme(now)), 'likely email sent', `${was} | ${now}`);
  const others = [
    ['Quantitative Researcher', 'Quantitative Researcher Intern'],
    ['Software Engineer Intern', 'Data Engineer Intern'],
    ['Summer Analyst 2027', 'Winter Analyst 2027'],
    ['Risk Analyst, Hong Kong', 'Risk Analyst, London'],
    ['Summer Internship, Q1 2027', 'Summer Internship, Q3 2027'],
    ['Summer Internship', 'Summer Internship - Tax'],
  ];
  for (const [was, now] of others) assert.equal(said(named(was, ''), onAcme(now, '')), '', `${was} | ${now}`);
  const half = [
    ['Risk Analyst 2027, Global Markets', 'Risk Analyst 2027'],
    ['Software Engineering Intern', 'Software Applications Engineering Intern'],
    ['Engineering Systems Intern', 'Systems Engineer Intern'],
    ['Software Engineer Internship - Spring 2027', 'Software Engineer Internship 2027'],
  ];
  for (const [was, now] of half) assert.equal(said(named(was), onAcme(now)).split(' ')[0], 'maybe', `${was} | ${now}`);
});

test('earlier: last year’s is said as last year’s, and never as this one', () => {
  const past = (r) => [r.sure, r.state, r.stood, r.intake];
  // Its title says so, or a year has gone by: one number kept for each intake.
  const old = { ...shell({ days: 400 }), role: 'Assessed Internship Programme 2026' };
  assert.deepEqual(past(earlier([old], ON, NOW)), ['maybe', 'past', 'sent', 'past']);
  const yearly = entry(`${SHELL}/apply`, 'Shell', 'Assessed Internship Programme', 'London', { days: 340 });
  assert.deepEqual(past(earlier([yearly], page(SHELL, 'Shell', 'Assessed Internship Programme'), NOW)), [
    'sure',
    'past',
    'sent',
    'past',
  ]);
  assert.equal(said({ ...yearly, events: [] }, page(SHELL, 'Shell')), '', 'one never sent, a year ago');
  // By name.
  assert.equal(
    said(named('Summer Analyst 2026', 'London', { days: 400 }), onAcme('Summer Analyst 2027')),
    'maybe email past',
  );
  assert.equal(said(named('Summer Analyst', 'London', { days: 400 }), onAcme('Summer Analyst')), 'maybe email past');
  assert.equal(said(named('Summer Analyst', 'London', { days: 250 }), onAcme('Summer Analyst')), 'maybe email sent');
  assert.equal(said(named('Summer Analyst 2028'), onAcme('Summer Analyst 2027')), '', 'a later one');
  // This intake's is told before a past one's, however sure that is.
  const both = [yearly, entry('', 'Shell', 'Assessed Internship Programme 2027', 'London', { id: 'new' })];
  assert.equal(earlier(both, ON, NOW).app.id, 'new');
  // "2026/27" may be another page's "2027".
  assert.equal(said(named('Industrial Placement 2026/27'), onAcme('Industrial Placement 2027')), 'maybe email sent');
});

test('earlier: an entry made from an email, by the role its words name, or only the firm', () => {
  const mail = (title, events = []) =>
    entry('', 'Acme Capital', '', '', {
      added: 'email',
      title,
      events: [{ at: NOW - 21 * DAY, kind: 'received', ...events }],
    });
  assert.equal(
    said(mail('Thank you for applying to Summer Analyst 2027 at Acme Capital'), onAcme('Summer Analyst 2027')),
    'likely email sent',
  );
  assert.equal(said(mail('Thank you for applying to Risk Analyst at Acme Capital'), onAcme('Summer Analyst 2027')), '');
  const quote = 'Thank you for your application for the Summer Analyst 2027 role.';
  assert.equal(said(mail('Your application', { quote }), onAcme('Summer Analyst 2027')), 'likely email sent');
  assert.equal(said(mail('Thank you for your application'), onAcme('Summer Analyst 2027')), 'maybe email sent');
  assert.equal(
    said({ ...mail('Thank you for your application'), company: 'Unknown employer' }, onAcme('Summer Analyst 2027')),
    '',
  );
});

/* ------------------------------------------------------------- one employer */

test('earlier, atFirm: one employer by its other name, and no other of a like name', () => {
  const was = (company, more) => entry('', company, 'Summer Analyst 2027', 'London', more);
  const on = (company) => page('https://careers.example.com/x', company, 'Summer Analyst 2027', 'London');
  for (const [a, b] of [
    ['JPMC', 'J.P. Morgan'],
    ['PwC', 'PricewaterhouseCoopers LLP'],
    ['Bank of America Merrill Lynch', 'BofA'],
    ['Marshall Wace', 'Marshall Wace Early Careers'],
    ['Acme', 'Acme Ltd'],
  ]) {
    assert.equal(said(was(a), on(b)), 'likely email sent', `${a} | ${b}`);
    assert.equal(atFirm([was(a)], on(b)).length, 1, `${a} | ${b}`);
  }
  for (const [a, b] of [
    ['Citadel', 'Citadel Securities'],
    ['UBS', 'Credit Suisse'],
    ['Royal London', 'Royal Mail'],
    ['Jane Street', 'State Street'],
    ['Morgan Stanley', 'J.P. Morgan'],
  ]) {
    assert.ok(['', 'maybe'].includes(said(was(a), on(b)).split(' ')[0]), `${a} | ${b}`);
    assert.equal(atFirm([was(a)], on(b)).length, 0, `${a} | ${b}`);
  }
});

test('atFirm: what was sent to a firm, newest first', () => {
  const at = (role, more) => entry('', 'Acme', role, '', { id: role, ...more });
  const apps = [
    at('Tax Analyst', { days: 40 }),
    at('Risk Analyst', { days: 5 }),
    at('Never sent', { events: [] }),
    at('A copy', { old: { at: NOW, into: 'Tax Analyst' } }),
    at('Another’s', { profileId: 'p2' }),
    entry('', 'Zenith', 'Tax Analyst'),
  ];
  const here = page('https://careers.example.com/x', 'Acme', 'Audit Analyst');
  assert.deepEqual(
    atFirm(apps, here).map((f) => [f.role, f.at, f.state, f.reached]),
    [
      ['Risk Analyst', NOW - 5 * DAY, 'sent', 'applied'],
      ['Tax Analyst', NOW - 40 * DAY, 'sent', 'applied'],
    ],
  );
  assert.deepEqual(
    atFirm(apps, here, { skip: ['Risk Analyst'] }).map((f) => f.role),
    ['Tax Analyst'],
  );
});

/* ------------------------------------------------------------------- speed */

test('earlier: a log of hundreds is looked through before anyone notices', () => {
  const pairs = require('../fixtures/data/earlier-pairs.json').map(pair);
  const log = Array.from({ length: 500 }, (v, i) => {
    const { was } = pairs[i % pairs.length];
    // Eight firms in ten are nobody's here.
    return {
      ...was,
      id: `e${i}`,
      ...(i % 10 < 8
        ? { company: `Firm ${i} Partners`, url: `https://careers.firm${i}.example/jobs/${70000 + i}` }
        : {}),
    };
  });
  const from = process.cpuUsage();
  earlier(log, ON, NOW);
  const { user, system } = process.cpuUsage(from);
  // (Some 20 ms: four times that is a machine with other things to do.)
  assert.ok((user + system) / 1000 < 120, `${(user + system) / 1000} ms`);
});
