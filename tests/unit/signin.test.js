'use strict';
// Signing in before creating an account (lib/signin.js): the decision table (what the page is and says, what there is to
// try and what is known → the next step), the passwords worth trying and in what order, what says an account exists, the
// refused ones left alone, how often the flow may click, the proof that a sign-in was taken, what is kept of it and the
// words when it stops.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

const { signin, accounts } = load();

const DAY = 24 * 3600e3;
const NOW = Date.UTC(2026, 9, 20, 12);
const SF = 'career8.successfactors.com';
const MOODYS = 'company:moodysprod';
const WD = 'acme.wd3.myworkdayjobs.com';

/* --------------------------------------------------------- the decisions */

const LOGIN = { kind: 'login', toSignup: true };
const SIGNUP = { kind: 'signup', toSignin: true };
const KNOWN = { evidence: { why: 'login' } };
const TABLE = [
  // What the page is and says, what is known → what comes next.
  ['a choice of ways in', { kind: 'chooser' }, 'to-email'],
  ['a choice of ways in, with an account known', { kind: 'chooser', ...KNOWN, next: true }, 'to-email'],

  ['sign-in, a login saved for this employer in the box', { ...LOGIN, ...KNOWN, next: true, typed: 'next' }, 'signin'],
  ['sign-in, only the default password to try', { ...LOGIN, next: true, typed: 'next' }, 'signin'],
  ['sign-in, the box empty or holding an older try', { ...LOGIN, next: true, typed: 'other' }, 'retype'],
  ['…and it won’t stay in the box', { ...LOGIN, next: true, typed: '', stuck: true }, 'stop', 'stuck'],
  ['sign-in, a password the person typed', { ...LOGIN, next: true, typed: 'yours' }, 'signin', 'yours'],
  ['…after another was refused', { ...LOGIN, ...KNOWN, typed: 'yours', bad: true, refusals: 2 }, 'signin', 'yours'],
  ['…which the page has just refused itself', { ...LOGIN, next: true, typed: 'other', bad: true }, 'retype'],
  ['sign-in, an old “wrong password” still showing', { ...LOGIN, next: true, typed: 'next', bad: true }, 'signin'],

  [
    'the saved login refused, the default one left',
    { ...LOGIN, ...KNOWN, next: true, bad: true, refusals: 1 },
    'retype',
  ],
  ['every password refused, an account known', { ...LOGIN, ...KNOWN, bad: true, refusals: 2 }, 'stop', 'refused'],
  ['the default refused, nothing says there is one', { ...LOGIN, bad: true, refusals: 1 }, 'to-signup', 'refused'],
  ['…on a page with no way to create one', { kind: 'login', bad: true, refusals: 1 }, 'stop', 'maybe'],
  ['Fill again, the default refused minutes ago', { ...LOGIN, ...KNOWN, refusals: 1 }, 'stop', 'refused'],
  ['three wrong sign-ins', { ...LOGIN, next: true, refusals: 3, bad: true }, 'stop', 'enough'],
  ['the account is locked', { ...LOGIN, ...KNOWN, next: true, locked: true }, 'stop', 'locked'],
  ['…on a page that opens on sign-up', { ...SIGNUP, next: true, locked: true }, 'to-signin', 'known'],
  ['no such account, says the page', { ...LOGIN, next: true, absent: true }, 'to-signup', 'absent'],
  ['…though you applied there', { ...LOGIN, ...KNOWN, next: true, absent: true }, 'stop', 'absent'],

  ['sent twice, and no answer anyone could read', { ...LOGIN, unsure: true }, 'stop', 'unsure'],
  ['…on a page that opens on sign-up', { ...SIGNUP, unsure: true }, 'to-signin', 'try'],
  ['three sent, and nothing said of two', { ...LOGIN, next: true, refusals: 1, sends: 3 }, 'stop', 'unsure'],

  ['nothing to try, nothing known', LOGIN, 'to-signup', 'nothing'],
  ['…on a page with no way to create one', { kind: 'login' }, 'stop', 'nothing'],
  ['nothing to try, an account known', { ...LOGIN, ...KNOWN }, 'stop', 'unknown'],
  ['the email turned out to have an account', { ...LOGIN, exists: true }, 'stop', 'unknown'],

  ['opens on sign-up, an account known', { ...SIGNUP, ...KNOWN, next: true }, 'to-signin', 'known'],
  ['opens on sign-up, an account known, no password', { ...SIGNUP, ...KNOWN }, 'to-signin', 'known'],
  ['opens on sign-up, the default to try', { ...SIGNUP, next: true }, 'to-signin', 'try'],
  ['opens on sign-up, nothing to try', SIGNUP, 'create'],
  ['opens on sign-up with no way to sign in', { kind: 'signup', next: true }, 'create'],
  ['sign-up, come to once signing in was refused', { ...SIGNUP, creating: true, refusals: 1 }, 'create'],
  ['sign-up, with a password the person typed', { ...SIGNUP, next: true, typed: 'yours' }, 'create'],
  ['sign-up opened by the person, an account known', { ...SIGNUP, ...KNOWN, creating: true }, 'stop', 'yours'],
  ['sign-up with no way to sign in, an account known', { kind: 'signup', ...KNOWN, next: true }, 'stop', 'yours'],
  ['“An account with this email already exists”', { ...SIGNUP, creating: true, exists: true }, 'to-signin', 'exists'],
  ['…with no link to sign in', { kind: 'signup', exists: true }, 'stop', 'exists'],
  ['sign-up, too many wrong sign-ins', { ...SIGNUP, next: true, refusals: 3 }, 'create'],
];

test('what comes next, by what the page is and what is known', () => {
  for (const [what, state, does, why] of TABLE) {
    const step = signin.next({ typed: '', refusals: 0, ...state });
    assert.equal(step.do, does, what);
    if (why) assert.equal(step.why, why, what);
  }
});

test('an account is never created where anything says one exists', () => {
  const bools = [false, true];
  for (const kind of ['login', 'signup', 'chooser'])
    for (const typed of ['', 'next', 'other', 'yours'])
      for (const refusals of [0, 1, 3])
        for (const next of bools)
          for (const creating of bools)
            for (const bad of bools)
              for (const has of [{ exists: true }, { evidence: { why: 'sent' } }])
                for (const links of [{}, { toSignin: true }, { toSignup: true }]) {
                  const step = signin.next({ kind, typed, refusals, next, creating, bad, ...has, ...links });
                  assert.ok(!['create', 'to-signup'].includes(step.do), JSON.stringify([kind, typed, step]));
                }
});

/**
 * A site played through: `site` { account: password or null, opens, sso, silent (a create with a known email goes back with
 * nothing said), up: false (no sign-up) }, `here` what JobToFill holds. → { path, end, tries, creates }.
 */
function play(site, { saved = [], usual = '', strategy = 'default', evidence = null } = {}) {
  const passwords = [...saved, ...(usual ? [usual] : [])];
  let known = evidence;
  let page = { kind: site.opens || 'login' };
  let rec = {};
  let creating = false;
  const clicks = [];
  const path = [];
  const tries = [];
  let creates = 0;
  const kindOfSignin = site.sso ? 'chooser' : 'login';
  for (let i = 0; i < 40; i++) {
    const left = passwords.find((p) => !signin.spent(rec, p, NOW));
    const step = signin.next({
      ...page,
      evidence: known,
      next: !!left,
      typed: page.typed === left ? 'next' : page.typed ? 'other' : left && !page.bad ? 'next' : '',
      refusals: signin.refusals(rec, NOW),
      creating,
      toSignin: page.kind === 'signup',
      toSignup: page.kind === 'login' && site.up !== false,
    });
    if (step.do === 'stop') return { path, end: step.why, tries, creates };
    if (step.do === 'retype') {
      page = { ...page, bad: false, typed: left };
      continue;
    }
    const which = /^(signin|create)$/.test(step.do) ? 'submit' : step.do;
    if (!signin.room(clicks, which, page.kind)) return { path, end: 'room', tries, creates };
    clicks.push({ which, kind: page.kind });
    path.push(step.do);
    if (step.do === 'to-email') page = { kind: 'login' };
    else if (step.do === 'to-signin') page = { kind: kindOfSignin };
    else if (step.do === 'to-signup') {
      creating = true;
      page = { kind: 'signup' };
    } else if (step.do === 'signin') {
      tries.push(left);
      rec = signin.noteTry(rec, left, NOW);
      if (left === site.account) return { path, end: 'in', tries, creates };
      rec = signin.refuse(rec, left, NOW);
      page = { kind: 'login', bad: true, typed: left };
    } else if (step.do === 'create') {
      creates++;
      if (!site.account) return { path, end: 'made', tries, creates };
      known = { why: 'said' };
      page = site.silent ? { kind: kindOfSignin } : { kind: 'signup', exists: true };
    }
  }
  return { path, end: 'loop', tries, creates };
}

test('played through: signed in first, created only where there is no account, whatever the strategy', () => {
  const usual = 'Usual-1';
  const shell = { opens: 'chooser', sso: true, silent: true };
  // The account has the default password and nothing is saved: two clicks, nothing created.
  assert.deepEqual(play({ ...shell, account: usual }, { usual }), {
    path: ['to-email', 'signin'],
    end: 'in',
    tries: [usual],
    creates: 0,
  });
  // The same tenant opening on “Create Account”.
  assert.deepEqual(play({ ...shell, opens: 'signup', account: usual }, { usual }).path, [
    'to-signin',
    'to-email',
    'signin',
  ]);
  // No account: the default password once, then the account.
  assert.deepEqual(play({ ...shell, account: null }, { usual }), {
    path: ['to-email', 'signin', 'to-signup', 'create'],
    end: 'made',
    tries: [usual],
    creates: 1,
  });
  // The longest way: a stale login, the default refused, created, sent back to the choice, and stopped there: known now.
  const long = play({ ...shell, opens: 'signup', account: 'Other' }, { saved: ['Old'], usual });
  assert.deepEqual(long, {
    path: ['to-signin', 'to-email', 'signin', 'signin', 'to-signup', 'create', 'to-email'],
    end: 'refused',
    tries: ['Old', usual],
    creates: 1,
  });
  // Nothing to try (“generate”, no default password): creates, is sent back, stops; the next visit only signs in.
  const none = play({ opens: 'signup', silent: true, account: 'Other' });
  assert.deepEqual([none.creates, none.end], [1, 'unknown']);
  const next = play({ opens: 'signup', silent: true, account: 'Other' }, { evidence: { why: 'said' } });
  assert.deepEqual(next, { path: ['to-signin'], end: 'unknown', tries: [], creates: 0 });
});

test('every sign-in sent counts, answered or not', () => {
  const rec = signin.refuse(signin.noteTry(signin.noteTry(signin.noteTry({}, 'a', NOW), 'a', NOW), 'b', NOW), 'b', NOW);
  assert.equal(signin.refusals(rec, NOW), 1);
  assert.equal(signin.sends(rec, NOW), 3, 'the site may count those it says nothing of');
  assert.equal(signin.sends(rec, NOW + 31 * 60e3), 0);
});

test('no site can keep it clicking, and no password goes twice', () => {
  for (const opens of ['login', 'signup', 'chooser'])
    for (const sso of [false, true])
      for (const silent of [false, true])
        for (const up of [true, false])
          for (const account of [null, 'A', 'Usual', 'Other'])
            for (const saved of [[], ['A'], ['A', 'B'], ['A', 'B', 'C', 'D']])
              for (const usual of ['', 'Usual'])
                for (const evidence of [null, { why: 'sent' }]) {
                  const r = play({ opens, sso, silent, up, account }, { saved, usual, evidence });
                  const what = JSON.stringify({ opens, sso, silent, up, account, saved, usual, evidence, r });
                  assert.ok(!['loop', 'room'].includes(r.end), what);
                  assert.equal(new Set(r.tries).size, r.tries.length, what);
                  assert.ok(r.tries.length <= 4 && r.creates <= 1, what);
                  if (evidence) assert.equal(r.creates, 0, what);
                  if (saved.concat(usual).slice(0, 3).includes(account) && !(opens === 'signup' && false))
                    assert.equal(r.end, 'in', what);
                }
});

test('the flow’s clicks: enough for the longest way that ends well, never enough for a loop', () => {
  const clicks = [];
  const click = (which, kind) => {
    assert.ok(signin.room(clicks, which, kind), `${clicks.length + 1}: ${which} on ${kind}`);
    clicks.push({ which, kind });
  };
  click('to-signin', 'signup');
  click('to-email', 'chooser');
  click('submit', 'login');
  click('submit', 'login');
  click('to-signup', 'login');
  click('submit', 'signup');
  click('to-email', 'chooser');
  click('submit', 'login');
  click('submit', 'verify');
  assert.equal(signin.room(clicks, 'submit', 'signup'), false, 'one account, once');
  assert.equal(signin.room(clicks, 'to-signup', 'login'), false);
  const many = Array.from({ length: 12 }, () => ({ which: 'other', kind: 'login' }));
  assert.equal(signin.room(many, 'to-email', 'chooser'), false);
});

/* -------------------------------------------------------- what to try */

const cred = (id, extra) => ({ id, host: SF, username: 'ada@example.com', password: `pw-${id}`, ...extra });

test('the passwords worth trying: this employer’s login, one with no employer named, then the default', () => {
  const data = {
    defaultPassword: 'Usual',
    credentials: [
      cred('unnamed'),
      cred('others', { portal: 'company:acme' }),
      cred('moodys', { portal: MOODYS, username: 'al123@cam.ac.uk' }),
      cred('elsewhere', { host: 'other.example.com' }),
      cred('barclays', { employer: 'Barclays' }),
    ],
  };
  const here = { host: SF, portal: MOODYS, email: 'ada@example.com', useDefault: true };
  const list = signin.candidates(data, here);
  assert.deepEqual(
    list.map((c) => [c.source, c.id, c.username]),
    [
      ['saved', 'moodys', 'al123@cam.ac.uk'],
      ['saved', 'unnamed', 'ada@example.com'],
      // The account here is under the university address: that is what the default password goes with.
      ['default', null, 'al123@cam.ac.uk'],
    ],
  );
  // A login typed in Settings with the employer's name is that employer's, however its system spells it.
  const named = { credentials: [cred('typed', { employer: 'Moody’s' })], defaultPassword: '' };
  assert.deepEqual(
    signin.candidates(named, here).map((c) => c.id),
    ['typed'],
  );
  assert.equal(signin.evidence({ data: named, ...here }).why, 'login');
  assert.deepEqual(signin.candidates(named, { ...here, portal: 'company:acme' }), []);
  // On a page that doesn't say which employer: never one saved for a named one.
  assert.deepEqual(
    signin.candidates(data, { ...here, portal: '' }).map((c) => c.id),
    ['unnamed', null],
  );
  // The default only where it may be used, and once: the same password isn't tried again as “the default”.
  assert.deepEqual(
    signin.candidates({ defaultPassword: 'Usual', credentials: [] }, { ...here, useDefault: false }),
    [],
  );
  const twice = { defaultPassword: 'Usual', credentials: [cred('same', { portal: MOODYS, password: 'Usual' })] };
  assert.deepEqual(
    signin.candidates(twice, here).map((c) => [c.source, c.isDefault]),
    [['saved', true]],
  );
  // One made up for this sign-up form is no reason to leave it and sign in; back on the sign-in page it is tried.
  const fresh = { defaultPassword: '', credentials: [cred('made', { portal: MOODYS, pending: true })] };
  assert.deepEqual(signin.candidates(fresh, { ...here, signup: true }), []);
  assert.deepEqual(
    signin.candidates({ ...fresh, defaultPassword: 'Usual' }, { ...here, signup: true }).map((c) => c.source),
    ['default'],
  );
  assert.equal(signin.candidates(fresh, here).length, 1);
  // An email the person typed is kept: only what goes with it is tried.
  assert.deepEqual(
    signin.candidates(data, { ...here, username: 'Ada@Example.com' }).map((c) => [c.id, c.username]),
    [
      ['unnamed', 'ada@example.com'],
      [null, 'Ada@Example.com'],
    ],
  );
});

test('a login typed in Settings with an employer’s name is that employer’s, never one that merely sounds like it', () => {
  const at = (employer, portal) => {
    const data = { credentials: [cred('typed', { employer })], defaultPassword: '' };
    return signin.candidates(data, { host: SF, portal, email: 'ada@example.com' }).length;
  };
  for (const [employer, portal] of [
    ['Moody’s', MOODYS],
    ['Moody’s Analytics', MOODYS],
    ['Shell', 'company:shellplcT1'],
    ['HSBC', 'company:hsbcbank'],
    ['BP', 'company:BPprod'],
    ['JP Morgan', 'company:jpmorganchase'],
    ['Rolls-Royce plc', 'company:rollsroyce'],
    ['The Access Group', 'company:accessgroup'],
  ])
    assert.equal(at(employer, portal.toLowerCase()), 1, `${employer} at ${portal}`);
  for (const [employer, portal] of [
    ['Bank of America', 'company:deutschebank'],
    ['Boeing', 'company:ing'],
    ['Disney', 'company:ey'],
    ['Morgan Stanley', 'company:jpmorgan'],
    ['Morgan Stanley', 'company:morgansindall'],
    ['Royal Bank of Canada', 'company:royalmail'],
    ['Citi', 'company:citizensbank'],
    ['BP', 'company:bpp'],
    ['Aon', 'company:chaone'],
  ])
    assert.equal(at(employer, portal), 0, `${employer} at ${portal}: its password would go to another employer`);
});

test('the employer’s name, only where the address gives one worth saying', () => {
  for (const [url, name] of [
    ['https://shell.wd3.myworkdayjobs.com/en-US/ShellCareers/login', 'Shell'],
    ['https://jane-street.wd1.myworkdayjobs.com/x', 'Jane Street'],
    ['https://careers-moodys.icims.com/jobs/1/x/login', 'Moodys'],
    ['https://gs.wd3.myworkdayjobs.com/x', ''],
    ['https://career8.successfactors.com/career?company=MoodysProd', ''],
    ['https://wd3.myworkdaysite.com/en-US/recruiting/acme/Careers', ''],
    ['http://localhost:3000/x', ''],
    ['', ''],
  ])
    assert.equal(signin.firmAt(url), name, url);
});

/* ------------------------------------------------- is there an account? */

const APPLY = `https://${WD}/en-US/Acme/job/London/Intern_R1/apply/applyManually`;
const sentApp = (extra) => ({
  id: 'x',
  host: WD,
  url: APPLY,
  ats: 'workday',
  company: 'Acme',
  date: NOW - 9 * DAY,
  updatedAt: NOW - 9 * DAY,
  manual: { stage: 'applied', at: NOW - 9 * DAY },
  ...extra,
});

test('what says an account exists here', () => {
  const nothing = { data: { credentials: [] }, host: WD, portal: '', url: APPLY };
  assert.equal(signin.evidence(nothing), null);
  assert.equal(signin.evidence({ ...nothing, known: { exists: NOW } }).why, 'said');
  assert.equal(signin.evidence({ ...nothing, known: { asked: NOW } }), null);
  const login = { credentials: [cred('a', { host: WD })] };
  assert.equal(signin.evidence({ ...nothing, data: login }).why, 'login');
  // One JobToFill made up for a sign-up form that nobody finished says nothing.
  const made = { credentials: [cred('a', { host: WD, pending: true })] };
  assert.equal(signin.evidence({ ...nothing, data: made }), null);

  // An application sent on this very site.
  const sent = signin.evidence({ ...nothing, history: [sentApp()] });
  assert.deepEqual([sent.why, sent.company, sent.at], ['sent', 'Acme', NOW - 9 * DAY]);
  assert.equal(signin.evidence({ ...nothing, history: [sentApp({ host: 'other.wd3.myworkdayjobs.com' })] }), null);
  // Cripps and another firm both on jobs.dayforcehcm.com: what was sent to one is no account at the other.
  const DAYFORCE = 'jobs.dayforcehcm.com';
  const cripps = sentApp({ host: DAYFORCE, url: `https://${DAYFORCE}/en-GB/crippspeople/TALENT/jobs/1164/apply` });
  const at = (tenant) => {
    const url = `https://${DAYFORCE}/en-GB/${tenant}/CANDIDATEPORTAL/login`;
    return { ...nothing, host: DAYFORCE, portal: accounts.portal(url), url, history: [cripps] };
  };
  assert.equal(signin.evidence(at('crippspeople')).why, 'sent');
  assert.equal(signin.evidence(at('stonefleming')), null);
  assert.equal(
    signin.evidence({ ...nothing, profileId: 'p1', history: [sentApp({ profileId: 'p2' })] }),
    null,
    'another profile’s: another person, or another email',
  );

  // Only filled in: behind Workday's sign-in it was signed in to. (Not where that sign-in isn't what stands before it.)
  const filled = sentApp({ manual: undefined, filled: 14 });
  assert.equal(signin.evidence({ ...nothing, history: [filled] }).why, 'filled');
  assert.equal(signin.evidence({ ...nothing, url: `https://${WD}/en-US/Acme/login`, history: [filled] }), null);
  // The sign-in page itself, filled in and left, is logged as an application at the same address.
  for (const n of [0, 2, 5]) assert.equal(signin.evidence({ ...nothing, history: [{ ...filled, filled: n }] }), null);
  const guest = {
    ...filled,
    ats: 'smartrecruiters',
    host: 'jobs.smartrecruiters.com',
    url: 'https://jobs.smartrecruiters.com/a',
  };
  assert.equal(
    signin.evidence({ ...nothing, host: 'jobs.smartrecruiters.com', url: guest.url, history: [guest] }),
    null,
    'a form anyone can fill in as a guest',
  );
});

test('an email the portal sent an account of yours says there is one; an invitation from it doesn’t', () => {
  assert.equal(signin.mailbox(`https://${WD}/en-US/AcmeCareers/login`), 'acme@myworkday.com');
  assert.equal(signin.mailbox(`https://${SF}/career?company=MoodysProd`), '', 'no address of its own is known');
  assert.equal(signin.mailbox('https://acme.wd3.myworkdayjobs.com.evil.example/login'), '');
  const at = Date.UTC(2026, 9, 3, 12);
  const mail = (subject, email = 'acme@myworkday.com') => ({ subject, from: [{ email }], date: at / 1000 });
  const said = (...list) => signin.mailed(list, 'acme@myworkday.com');
  for (const subject of ['Verify your candidate account', 'Thank you for applying to Acme', 'Reset your password'])
    assert.equal(said(mail(subject)), at, subject);
  assert.equal(said(mail('Your Application: Summer Intern', 'Acme@MyWorkday.com')), at);
  for (const subject of ['Acme invites you to apply: Summer Intern', 'New jobs at Acme', ''])
    assert.equal(said(mail(subject)), 0);
  assert.equal(said(mail('Verify your candidate account', 'beta@myworkday.com')), 0, 'another employer’s');
  assert.equal(said(), 0);
  // What is known better goes first.
  const here = { data: { credentials: [] }, host: WD, portal: '', url: APPLY, known: { mailed: at } };
  assert.deepEqual(signin.evidence(here), { why: 'mailed', at, company: '' });
  assert.equal(signin.evidence({ ...here, history: [sentApp()] }).why, 'sent');
  assert.match(
    signin.said('refused', {
      firm: 'Acme',
      host: WD,
      evidence: signin.evidence(here),
      tried: ['default'],
      button: 'Create Account',
    }),
    /^Acme emailed you from this portal on 3 October( 2026)?, so you should have an account, but it didn’t take your default password\. .*If you never made one, press “Create Account” yourself\.$/,
  );
});

test('on a host employers share, an application tells of its own employer’s account alone', () => {
  const at = (portal, history) => signin.evidence({ data: {}, host: SF, portal, url: `https://${SF}/career`, history });
  const byAddress = sentApp({
    host: SF,
    url: `https://${SF}/career?company=MoodysProd&career_job_req_id=1`,
    ats: 'successfactors',
  });
  assert.equal(at(MOODYS, [byAddress]).why, 'sent');
  assert.equal(at('company:acme', [byAddress]), null);
  // Its later steps' address names nobody: the recruiting system's name for the employer does.
  const session = { ...byAddress, url: `https://${SF}/portalcareer?_s.crb=abc`, atsCompany: 'MoodysProd' };
  assert.equal(at(MOODYS, [session]).why, 'sent');
  assert.equal(at(MOODYS, [{ ...session, atsCompany: '' }]), null, 'nobody can tell whose');
  const only = { ...byAddress, manual: undefined, filled: 21 };
  assert.equal(at(MOODYS, [only]).why, 'filled');
  assert.equal(at(MOODYS, [{ ...only, filled: 12 }]), null, 'its sign-up page has a dozen boxes of its own');
});

/* ------------------------------------------------------ the refused ones */

test('a refused password is left alone for half an hour, and what says so can’t be read back', async () => {
  const place = signin.placeOf('WWW.Acme.com', 'Tenant:Acme');
  assert.equal(place, 'acme.com|tenant:acme');
  const d = await signin.digest('salt', place, 'Ada@example.com', 'Secret-Pass-1');
  assert.match(d, /^[0-9a-f]{32}$/);
  assert.equal(await signin.digest('salt', place, 'ada@example.com ', 'Secret-Pass-1'), d);
  for (const other of [
    signin.digest('salt2', place, 'ada@example.com', 'Secret-Pass-1'),
    signin.digest('salt', 'acme.com|', 'ada@example.com', 'Secret-Pass-1'),
    signin.digest('salt', place, 'al123@cam.ac.uk', 'Secret-Pass-1'),
    signin.digest('salt', place, 'ada@example.com', 'secret-pass-1'),
  ])
    assert.notEqual(await other, d);

  let rec = signin.noteTry(undefined, d, NOW);
  assert.equal(signin.spent(rec, d, NOW), false, 'on its way: the site hasn’t answered');
  rec = signin.refuse(rec, d, NOW);
  assert.equal(signin.spent(rec, d, NOW + 29 * 60e3), true);
  assert.equal(signin.refusals(rec, NOW), 1);
  assert.equal(signin.spent(rec, d, NOW + 31 * 60e3), false);
  assert.equal(signin.refusals(signin.refuse(signin.refuse(rec, 'e', NOW), 'f', NOW), NOW), signin.MOST);
  assert.equal(JSON.stringify(rec).includes('Secret'), false);
  assert.equal(signin.latest(signin.noteTry(rec, 'e', NOW + 1), NOW + 2), 'e', 'which one the site is answering');
  assert.equal(signin.latest(rec, NOW), '', 'an old “wrong password” is about none that is on its way');
  assert.equal(
    signin.spent(signin.untry(signin.noteTry({}, d, NOW), d, NOW), d, NOW),
    false,
    'a click that never came',
  );
  // An answer nobody could read: sent once more at most.
  const twice = signin.noteTry(signin.noteTry({}, d, NOW), d, NOW);
  assert.equal(signin.spent(twice, d, NOW), true);
  assert.equal(signin.unsure(twice, NOW), true);
  assert.equal(signin.unsure(signin.refuse(twice, d, NOW), NOW), false);
  // An answer about something else (“Complete the check”): it may go again.
  assert.equal(signin.spent(signin.release(twice, d, NOW), d, NOW), false);
});

/* ---------------------------------------------------- was it taken? */

test('a sign-in counts as taken only on proof', () => {
  const none = { kind: 'none', passwords: 0, session: '' };
  assert.equal(signin.signedIn([]), '');
  assert.equal(signin.signedIn([none]), '', 'the form being gone proves nothing: a page still loading');
  assert.equal(signin.signedIn([{ ...none, session: 'in' }]), 'home');
  assert.equal(signin.signedIn([{ ...none, kind: 'application' }]), 'application');
  assert.equal(signin.signedIn([none, { ...none, kind: 'application' }]), 'application', 'framed, as iCIMS’s');
  assert.equal(
    signin.signedIn([
      { ...none, session: 'out' },
      { ...none, kind: 'application' },
    ]),
    '',
    '“Sign In” still offered',
  );
  assert.equal(signin.signedIn([{ ...none, session: 'in', badLogin: true }]), '');
  assert.equal(signin.signedIn([{ ...none, session: 'in', passwords: 1 }]), '', 'a change-password page');
  for (const kind of ['login', 'signup', 'verify', 'chooser'])
    assert.equal(
      signin.signedIn([
        { ...none, session: 'in' },
        { ...none, kind },
      ]),
      '',
      kind,
    );
});

/* ------------------------------------------------------- what is kept */

const make = (host, username, password, portal, note) => ({
  id: 'new',
  host,
  username,
  password,
  note,
  ...(portal ? { portal } : {}),
});

test('a login is kept once it has worked, and never another employer’s', () => {
  const data = {
    credentials: [
      cred('others', { portal: 'company:acme' }),
      cred('unnamed', { pending: true }),
      cred('unnamed2', { username: 'x@example.com' }),
    ],
  };
  const who = { host: SF, portal: MOODYS, firm: 'Moody’s', username: 'ada@example.com' };
  // The one that was used: its employer is known now.
  signin.keepLogin(data, { ...who, id: 'unnamed' }, make, NOW);
  assert.deepEqual(data.credentials[1], cred('unnamed', { portal: MOODYS, employer: 'Moody’s' }));
  // The default password took the place of the one saved, which is kept beside it.
  signin.keepLogin(data, { ...who, password: 'Usual', note: 'n' }, make, NOW);
  assert.equal(data.credentials[1].password, 'Usual');
  assert.equal(data.credentials[1].previousPassword, 'pw-unnamed');
  assert.equal(data.credentials.length, 3);
  // Nothing of this employer's: added. The unnamed login may be another employer's, so it stays as it is.
  const add = { credentials: [cred('others', { portal: 'company:acme' }), cred('unnamed')] };
  signin.keepLogin(add, { ...who, password: 'Usual' }, make, NOW);
  assert.deepEqual(
    add.credentials.map((c) => [c.id, c.portal, c.password]),
    [
      ['others', 'company:acme', 'pw-others'],
      ['unnamed', undefined, 'pw-unnamed'],
      ['new', MOODYS, 'Usual'],
    ],
  );
  // A login for a whole domain keeps its reach.
  const wide = { credentials: [cred('wide', { host: 'successfactors.com' })] };
  signin.keepLogin(wide, { ...who, id: 'wide' }, make, NOW);
  assert.equal(wide.credentials[0].portal, undefined);
});

test('a sign-in typed by hand: the default password kept unasked, another asked about once', () => {
  const held = { host: WD, portal: '', username: 'ada@example.com', password: 'Typed' };
  const data = { defaultPassword: 'Usual', credentials: [] };
  assert.equal(signin.handStep(data, held, null), 'ask');
  assert.equal(signin.handStep(data, held, { asked: NOW }), 'none');
  assert.equal(signin.handStep(data, { ...held, password: 'Usual' }, { no: true }), 'save');
  const saved = { ...data, credentials: [cred('a', { host: WD, password: 'Typed' })] };
  assert.equal(signin.handStep(saved, held, null), 'stamp');
  // The login saved for it is out of date: asked about again, unless “Not here” was pressed.
  const stale = { ...data, credentials: [cred('a', { host: WD })] };
  assert.equal(signin.handStep(stale, held, { asked: NOW }), 'ask');
  assert.equal(signin.handStep(stale, held, { asked: NOW, no: true }), 'none');
});

/* --------------------------------------------------------------- words */

test('the right words for each way it stops', () => {
  const about = { firm: 'Shell', host: 'shell.wd3.myworkdayjobs.com', email: 'ada@example.com', hasDefault: true };
  const login = { evidence: { why: 'login' }, tried: ['default'] };
  assert.equal(
    signin.said('refused', { ...about, ...login }),
    'You have an account with Shell here, but it didn’t take your default password. Use “Forgot your password?” on this page to set a new one (your default password, if you like), then press Fill. JobToFill tried ada@example.com.',
  );
  const refused = (extra) => signin.said('refused', { ...about, ...login, ...extra });
  assert.match(
    refused({ tried: ['saved', 'default'] }),
    /didn’t take the password saved for it or your default password\./,
  );
  assert.doesNotMatch(refused({ hasDefault: false }), /if you like/);
  assert.match(refused({ other: 'al123@cam.ac.uk' }), /if your account is under al123@cam\.ac\.uk, sign in with that/);
  assert.match(refused({ maybeLocked: true }), /may also be locked/);
  assert.match(refused({ firm: '' }), /^You have an account on shell\.wd3\.myworkdayjobs\.com, but/);
  const sent = { evidence: { why: 'sent', at: new Date(2026, 9, 3).getTime() } };
  assert.match(refused(sent), /^You applied to Shell here on 3 October( 2026)?, so you have an account, but/);
  assert.match(
    refused({ evidence: { ...sent.evidence, why: 'filled' } }),
    /^You filled in an application to Shell here on 3 October/,
  );
  assert.match(
    signin.said('unknown', { ...about, hasDefault: false }),
    /doesn’t have its password \(no default password is set/,
  );
  assert.doesNotMatch(signin.said('unknown', about), /no default/);
  assert.match(signin.said('locked', about), /^Shell says the account is locked/);
  assert.match(signin.said('enough', about), /refused 3 sign-ins/);
  assert.match(
    signin.said('maybe', { ...about, tried: ['default'] }),
    /either there’s no account for that address here, or it has another password/,
  );
  assert.match(signin.said('yours', { ...about, button: 'Create Account' }), /Press “Create Account” yourself/);
});

test('a sign-in’s email is the one its password goes with; an application’s stays the profile’s', () => {
  const { fields } = load();
  const p = { contact: { email: 'ada@example.com' }, personal: {}, education: [] };
  const secrets = { credential: { username: 'al123@cam.ac.uk', password: 'x' } };
  const email = (ctx) => fields.resolve('email', p, ctx).text;
  assert.equal(email({ signin: true, secrets }), 'al123@cam.ac.uk');
  assert.equal(email({ secrets }), 'ada@example.com');
  assert.equal(email({ signin: true, secrets: { credential: { username: 'ada.l' } } }), 'ada@example.com');
  assert.equal(email({ signin: true }), 'ada@example.com');
});
