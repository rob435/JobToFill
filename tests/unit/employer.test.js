'use strict';
// The employer a form is to: what was sent there before, which of it is this very application, and where the job was
// opened from (lib/employer.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, installChrome } = require('./helpers');
load();
require('../../extension/lib/jobpage.js');
require('../../extension/lib/tracker.js');
require('../../extension/lib/again.js');
require('../../extension/lib/tab-jobs.js');
const { past, yours, heardFrom, create } = require('../../extension/lib/employer.js');

const NOW = Date.UTC(2026, 11, 23, 12);
const DAY = 24 * 3600e3;
let made = 0;
/** An entry of the log, sent `days` ago unless `stage` says it was only filled. */
const entry = (company, role, days, extra) => ({
  id: `a${++made}`,
  url: `https://job-boards.greenhouse.io/${company.toLowerCase().replace(/\W/g, '')}/jobs/${4400000 + made}`,
  host: 'job-boards.greenhouse.io',
  title: '',
  company,
  role,
  profileId: 'p1',
  date: NOW - days * DAY,
  updatedAt: NOW - days * DAY,
  stage: 'applied',
  reached: 'applied',
  stageAt: NOW - days * DAY,
  manual: { stage: 'applied', at: NOW - days * DAY },
  ...extra,
});
const at = (company, role, extra) => ({ url: '', company, role, profileId: 'p1', title: '', ...extra });
const roles = (list) => list.map((a) => a.role);

test('sent here before: what the log shows was sent to this employer, newest first', () => {
  const log = [
    entry('Acme', 'Data Engineer (R-10223)', 400),
    entry('Acme', 'Operations Analyst', 10),
    entry('Acme', 'Risk Analyst', 5, { stage: 'filled', reached: 'filled', manual: undefined, filled: 20 }),
    entry('Fabrikam', 'Operations Analyst', 3),
    entry('Acme', 'Trader', 20, { profileId: 'p2' }),
  ];
  const got = past(log, at('Acme', 'Software Engineer'), NOW);
  assert.deepEqual(roles(got), ['Operations Analyst', 'Data Engineer']);
  assert.deepEqual(
    got.map((a) => [a.state, a.reached, a.same]),
    [
      ['sent', 'applied', false],
      ['sent', 'applied', false],
    ],
  );
  // Nothing but what a page needs to answer by goes to it.
  assert.deepEqual(Object.keys(got[0]).sort(), ['at', 'reached', 'role', 'same', 'state']);
  assert.deepEqual(past(log, at('Northwind', 'Analyst'), NOW), []);
  // Two firms' forms on one site, one of them logged without a name.
  const nameless = entry('', '', 3, { url: 'https://docs.google.com/forms/d/e/abc/viewform', host: 'docs.google.com' });
  const form = at('Acme', 'Analyst', {
    url: 'https://docs.google.com/forms/d/e/xyz/viewform',
    host: 'docs.google.com',
  });
  assert.deepEqual(past([nameless], form, NOW), []);
});

test('sent here before: a second go at this job is one, this very application isn’t', () => {
  const before = entry('Acme', 'Operations Analyst', 10);
  const here = at('Acme', 'Operations Analyst', { url: before.url, host: before.host });
  assert.deepEqual(
    past([before], here, NOW).map((a) => a.same),
    [true],
  );
  // Sent ten minutes ago: the page after it, asked or filled again, is still that one.
  const now = {
    ...before,
    id: 'n',
    date: NOW - 600e3,
    updatedAt: NOW - 600e3,
    manual: { stage: 'applied', at: NOW - 600e3 },
  };
  assert.deepEqual(past([now], here, NOW), []);
  // Another job there, sent ten minutes ago, is one before this.
  assert.deepEqual(roles(past([now], at('Acme', 'Software Engineer'), NOW)), ['Operations Analyst']);
  // …and a page that doesn't say which job it is about may be either.
  assert.deepEqual(
    past([now], at('Acme', ''), NOW).map((a) => [a.same, a.own]),
    [[null, true]],
  );
  assert.deepEqual(
    past([before], at('Acme', 'My Information'), NOW).map((a) => a.same),
    [null],
  );
  // (Two numbers on one board are two jobs, whatever they are called.)
  const other = at('Acme', '', { url: 'https://job-boards.greenhouse.io/acme/jobs/9912345', host: before.host });
  assert.deepEqual(
    past([before], other, NOW).map((a) => a.same),
    [false],
  );
  // A recruiter's questionnaire is about the application sent, not one after it.
  const after = (log, role) =>
    past(log, at('Acme', role), NOW, { followUp: true }).map((a) => [a.role, a.own || false]);
  assert.deepEqual(after([before], ''), [['Operations Analyst', true]]);
  assert.deepEqual(after([before], 'Operations Analyst'), []);
  assert.deepEqual(after([before, entry('Acme', 'Data Engineer', 90)], ''), [
    ['Operations Analyst', true],
    ['Data Engineer', false],
  ]);
  // The same role of an earlier intake: a second go or not, nobody can tell.
  const lastYear = entry('Acme', 'Operations Analyst', 380);
  assert.deepEqual(
    past([lastYear], at('Acme', 'Operations Analyst'), NOW).map((a) => a.same),
    [null],
  );
});

test('sent here before: a firm of a like name is said to be another; one only pressed, that nobody saw it go', () => {
  const log = [
    entry('Citadel Securities', 'Trader', 9),
    entry('Citadel', 'Risk Analyst', 20),
    entry('Fabrikam', 'Trader', 3),
    entry('Citadel Securities', 'Quant', 5, { stage: 'filled', reached: 'filled', manual: undefined }),
  ];
  const at_ = (list, role = 'Software Engineer') => past(list, at('Citadel', role), NOW);
  assert.deepEqual(
    at_(log).map((a) => [a.role, a.firm]),
    [
      ['Risk Analyst', undefined],
      ['Trader', 'Citadel Securities'],
    ],
  );
  const click = { stage: 'filled', reached: 'filled', manual: undefined };
  const pressed = entry('Citadel', 'Operations Analyst', 6, { ...click, pressed: { at: NOW - 6 * DAY, host: 'x' } });
  assert.deepEqual(
    at_([pressed]).map((a) => [a.state, a.same]),
    [['pressed', false]],
  );
  // (Filled again, it is still to be sent.)
  assert.deepEqual(at_([pressed], 'Operations Analyst'), []);
});

test('two profiles of one person share what was sent; another person’s doesn’t', () => {
  const ada = { personal: { firstName: 'Ada', lastName: 'Lovelace' }, contact: { email: 'ada@example.com' } };
  const profiles = {
    p1: { id: 'p1', ...ada },
    p2: { id: 'p2', personal: ada.personal, contact: { email: 'ada@ucl.example' } },
    p3: { id: 'p3', personal: { firstName: 'Alan', lastName: 'Turing' }, contact: { email: 'alan@example.com' } },
    p4: { id: 'p4', personal: {}, contact: {} },
  };
  const log = ['p1', 'p2', 'p3', 'p4', 'gone'].map((id) => entry('Acme', `Role ${id}`, 9, { profileId: id }));
  assert.deepEqual(
    yours(log, profiles.p1, profiles).map((a) => a.profileId),
    ['p1', 'p1', 'p3', 'p4', 'gone'],
  );
  assert.equal(yours(log, profiles.p4, profiles)[0].profileId, 'p1', 'a profile with no name yet is nobody’s');
  assert.equal(log[1].profileId, 'p2', 'the log itself is as it was');
});

test('heard of it from Trackr: by the link, as far back as the tab came straight here', () => {
  const link = 'https://careers.acme.com/jobs/analyst?utm_source=Trackr&utm_campaign=UK_Finance_2027';
  const form = 'https://acme.wd3.myworkdayjobs.com/Careers/job/London/Analyst_R1/apply';
  assert.equal(heardFrom(link), 'Trackr');
  assert.equal(heardFrom('https://careers.acme.com/jobs/analyst?utm_source=trackr'), 'Trackr');
  assert.equal(heardFrom(form), '');
  assert.equal(heardFrom(form, [{ url: link, next: 'acme.wd3.myworkdayjobs.com' }]), 'Trackr');
  assert.equal(heardFrom(form, [{ url: link, next: '', opened: true }]), 'Trackr');
  // Trackr's own list, and the job page between.
  const list = { url: 'https://app.the-trackr.com/uk-finance/summer-internships', next: 'careers.acme.com' };
  const page = { url: 'https://careers.acme.com/jobs/analyst', next: 'acme.wd3.myworkdayjobs.com' };
  assert.equal(heardFrom(form, [page, list]), 'Trackr');
  // Another job in the same tab before, or another way here.
  assert.equal(heardFrom(form, [{ url: link, next: 'www.google.com' }]), '');
  assert.equal(
    heardFrom(form, [
      { ...page, url: 'https://www.linkedin.com/jobs/view/1' },
      { ...list, next: 'www.linkedin.com' },
    ]),
    '',
  );
  assert.equal(heardFrom('https://careers.acme.com/jobs/analyst?utm_source=Gradcracker', [list]), '');
  const other = 'https://job-boards.greenhouse.io/fabrikam/jobs/4400001?utm_source=Trackr';
  assert.equal(heardFrom('https://job-boards.greenhouse.io/acme/jobs/4400002', [{ url: other }]), '');
  // A campaign that has the word in it isn't its source.
  assert.equal(heardFrom('https://careers.acme.com/jobs/analyst?q=trackr'), '');
});

test('the employer of a tab: the job known for it, its address, else a page that names it for certain', async () => {
  installChrome();
  let log = [];
  let gone = [];
  let page = null;
  let reads = 0;
  let job = null;
  const { about, toTell } = create({
    store: {
      getHistory: async () => log,
      getPast: async () => gone,
      loadAll: async () => ({ profiles: { p1: profile } }),
    },
    readTrail: async () => [],
    readPage: async () => (reads++, page),
    jobOf: async () => job,
  });
  const profile = { id: 'p1', experience: [{ company: 'Northwind plc', title: 'Intern' }] };
  const tab = (url, title = '') => ({ id: 1, url, title });
  // The first application anywhere: nobody is asked anything.
  const own = 'https://careers.acme.com/apply/operations';
  assert.deepEqual(await about(tab(own, 'Apply | Acme'), profile), {});
  assert.equal(reads, 0);

  log = [entry('Acme', 'Operations Analyst', 10)];
  log[0].date = log[0].updatedAt = log[0].manual.at = Date.now() - 10 * DAY;
  // A recruiting system's address has the employer in it.
  const board = await about(
    tab('https://job-boards.greenhouse.io/acme/jobs/4400999', 'Job Application for Trader at Acme'),
    profile,
  );
  assert.deepEqual(board.employer, { name: 'Acme', names: ['Acme', 'acme'] });
  assert.deepEqual(roles(board.appliedHere), ['Operations Analyst']);
  assert.equal(reads, 0);
  const elsewhere = await about(tab('https://job-boards.greenhouse.io/fabrikam/jobs/4400998'), profile);
  assert.equal(elsewhere.appliedHere, undefined);
  // On a site of its own the page says whose it is, asked once an address, and only for certain.
  page = { company: 'Acme', title: 'Trader', companyGuessed: true };
  assert.deepEqual(await about(tab(own, 'Apply | Acme'), profile), {});
  page = { company: 'Acme', title: 'Trader' };
  assert.deepEqual(roles((await about(tab(`${own}?2`, 'Apply | Acme'), profile)).appliedHere), ['Operations Analyst']);
  const before = reads;
  await about(tab(`${own}?2`, 'Apply | Acme'), profile);
  assert.equal(reads, before);
  // One you worked at is named for "Have you worked for us before?".
  page = { company: 'Northwind', title: 'Trader' };
  assert.deepEqual(await about(tab('https://careers.northwind.com/x', 'Northwind careers'), profile), {
    employer: { name: 'Northwind', names: ['Northwind'] },
  });
  // The job found for the tab before anything else.
  job = { company: 'Acme', title: 'Trader', url: 'https://acme.com/jobs/9' };
  assert.deepEqual(roles((await about(tab('https://forms.example.org/1'), profile)).appliedHere), [
    'Operations Analyst',
  ]);
  assert.deepEqual(await toTell(tab('https://forms.example.org/1'), profile), { appliedBefore: true });
  // What stays of one a full log let go counts.
  [log, gone] = [[], log];
  assert.deepEqual(roles((await about(tab('https://forms.example.org/2'), profile)).appliedHere), [
    'Operations Analyst',
  ]);
  // The AI is told of none that may not be one, a firm of a like name's or whose button was only pressed; nor, of the
  // second, that there was none.
  const click = { stage: 'filled', reached: 'filled', manual: undefined, pressed: { at: Date.now() - DAY, host: 'x' } };
  [log, gone] = [[entry('Acme Securities', 'Trader', 9), entry('Acme', 'Risk Analyst', 20, click)], []];
  const doubts = tab('https://forms.example.org/3');
  assert.deepEqual(roles((await about(doubts, profile)).appliedHere), ['Risk Analyst', 'Trader']);
  assert.deepEqual(await toTell(doubts, profile), { appliedBefore: null });
  log = log.slice(0, 1);
  assert.equal(await toTell(tab('https://forms.example.org/4'), profile), null);
  // Nor that you never worked where your profile says you did.
  job = { company: 'Northwind', title: 'Trader', url: 'https://northwind.com/jobs/9' };
  assert.deepEqual(await toTell(tab('https://forms.example.org/5'), profile), { workedBefore: null });
});

test('a surveyor’s form is a job’s, not a survey about the application before it', async () => {
  installChrome();
  const profile = { id: 'p1' };
  const sent = (company, role, days) => entry(company, role, days - (Date.now() - NOW) / DAY);
  const form = { id: 1, url: 'https://careers.acme.com/apply/surveyor', title: 'Graduate Quantity Surveyor | Acme' };
  const about = (log, title = form.title, job = { company: 'Acme', title: 'Graduate Quantity Surveyor' }) =>
    create({
      store: {
        getHistory: async () => log,
        getPast: async () => [],
        loadAll: async () => ({ profiles: { p1: profile } }),
      },
      readTrail: async () => [],
      readPage: async () => null,
      jobOf: async () => job,
    })
      .about({ ...form, title }, profile)
      .then(({ appliedHere = [] }) => appliedHere.map((a) => [a.role, a.same, a.own || false]));
  const page = (path) => ({ url: `https://careers.acme.com/apply/${path}`, host: 'careers.acme.com' });
  assert.deepEqual(await about([{ ...sent('Acme', 'Building Services Engineer', 40), ...page('engineer') }]), [
    ['Building Services Engineer', false, false],
  ]);
  assert.deepEqual(await about([{ ...sent('Acme', 'Graduate Quantity Surveyor', 40), ...page('surveyor') }]), [
    ['Graduate Quantity Surveyor', true, false],
  ]);
  // “Candidate survey” is about the application sent.
  const survey = [{ ...sent('Acme', 'Operations Analyst', 40), ...page('operations') }];
  assert.deepEqual(await about(survey, 'Candidate survey | Acme', { company: 'Acme', title: 'Candidate survey' }), [
    ['Operations Analyst', null, true],
  ]);
});
