'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, installChrome } = require('./helpers');
const { store } = load();
require('../../extension/lib/jobpage.js');
require('../../extension/lib/tracker.js');
const J = require('../../extension/lib/jobs.js');
const D = require('../../extension/lib/discover.js');

test.beforeEach(() => installChrome());
const url = 'https://jobs.example/apply?jobId=R-1234';
const data = { profileId: 'a', host: 'jobs.example', url, tabId: 19, company: 'Acme' };
const item = { key: 'q', question: 'Why here?', value: 'The people.', kind: 'essay' };
const save = async (where) => {
  await store.saveAnswers({ ...where, items: [item] });
  return store.saveLetter({ ...where, jobIds: ['R-1234'], attachedAt: Date.now() });
};
test('a letter and its tailored CV cannot follow the browser to a different role, even in the same tab', async () => {
  await save(data);
  assert.equal(await store.letterFor({ ...data, url: url + '5' }), null);
});
test('a reused URL path with a new requisition cannot inherit the last job’s answers', async () => {
  await save(data);
  assert.equal((await store.answersFor({ ...data, url: 'https://jobs.example/apply?jobId=R-4321' })).length, 0);
});
test('matching page and tab do not carry someone else’s generated letter', async () => {
  await save(data);
  assert.equal(await store.letterFor({ ...data, profileId: 'other' }), null);
});
test('a newer attachment wins even if the letter was originally written first', async () => {
  const older = await store.saveLetter({ ...data, text: 'older' });
  await store.saveLetter({ ...data, text: 'newer', attachedAt: Date.now() - 200 });
  await store.saveLetter({ id: older.id, attachedAt: Date.now() });
  assert.equal((await store.letterFor(data)).id, older.id);
});

const pairs = [
  ['https://jobs.example/application?reqId=JR00011', 'https://jobs.example/application?reqId=JR00012'],
  ['https://jobs.example/careers/#/jobs/12451/apply', 'https://jobs.example/careers/#/jobs/12452/apply'],
  ['https://jobs.example/apply#/apply?job_id=AB123', 'https://jobs.example/apply#/apply?job_id=CD123'],
  [
    'https://boards.greenhouse.io/embed/job_app?for=apples&token=123456',
    'https://boards.greenhouse.io/embed/job_app?for=pears&token=123456',
  ],
  ['https://apply.workable.com/one/j/7777ABC111/', 'https://apply.workable.com/one/j/7777ABC112/apply/'],
  ['https://job-boards.greenhouse.io/one/jobs/123456', 'https://job-boards.greenhouse.io/two/jobs/123456'],
  ['https://jobs.example/20271231/roles/456789', 'https://jobs.example/20271231/roles/456790'],
  ['https://jobs.example/application?jobId=123456', 'https://jobs.example/application?jobId=1234567'],
  [
    'https://jobs.example/application?jobId=123456',
    'https://jobs.example/application?jobId=123457&utm_campaign=123456',
  ],
  ['https://jobs.example/jobs/graduate-analyst/apply', 'https://jobs.example/jobs/ml-engineer/apply'],
  ['https://jobs.example/roles/analyst', 'https://jobs.example/roles/developer'],
  ['https://jobs.example/careers/#/jobs/finance-intern', 'https://jobs.example/careers/#/jobs/tech-intern'],
  ['https://jobs.example/#!/jobs/analyst', 'https://jobs.example/#!/jobs/engineer'],
  // Mace: every job's address ends in one number, its own before it.
  [
    'https://macegroup.engageats.co.uk/Vacancies/W/5811/0/477124/22130/2027-data-analytics-graduate-london',
    'https://macegroup.engageats.co.uk/Vacancies/W/5737/0/477089/22130/2027-data-analytics-apprenticeship-london',
  ],
  // Morgan Sindall: "job" where another site has the job's name.
  [
    'https://morgansindall.career-portal.co.uk/jobs/job/Graduate-Civil-Engineer-Nuclear/611',
    'https://morgansindall.career-portal.co.uk/jobs/job/Graduate-Electrical-Engineer-England-Wales/582',
  ],
  ['https://jobs.example/jobs/job/Graduate-Engineer/611', 'https://jobs.example/jobs/job/Graduate-Engineer/583'],
];
for (const [i, [a, b]] of pairs.entries())
  test('distinct postings stay separate in URL pair ' + (i + 1), async () => {
    assert.equal(store.otherJob(a, b), true, a + ' vs ' + b);
    const first = { ...data, host: new URL(a).hostname, url: a };
    const next = { ...data, host: new URL(b).hostname, url: b };
    await save(first);
    assert.equal(await store.letterFor(next), null);
    assert.deepEqual(await store.answersFor(next), []);
  });
test('a change of application step, language or tracking tags retains the correct job', async () => {
  await save(data);
  for (const to of [
    url + '&utm_source=jobs',
    url + '&lang=fr',
    'https://jobs.example/review?step=2&jobId=R-1234',
    'https://jobs.example/flow/step3',
  ]) {
    assert.equal(store.otherJob(url, to), false);
    assert.equal((await store.letterFor({ ...data, url: to })).company, 'Acme');
    assert.deepEqual(await store.answersFor({ ...data, url: to }), [item]);
  }
});
test('a readable job name stays separate from steps, and the posting ID survives translation', () => {
  const site = 'https://jobs.example/jobs/';
  for (const path of ['apply', 'review', 'application', 'step-2', 'graduate-analyst/apply/step-2'])
    assert.equal(store.otherJob(site + 'graduate-analyst', site + path), false);
  assert.equal(store.otherJob(site + 'graduate-analyst?jobId=12345', site + 'analyste-junior?jobId=12345'), false);
});

test('same-title requisitions and equally named profiles have separate application histories', async () => {
  const first = { ...data, profile: 'Main', filled: 3, jobId: 'R-1234', role: 'Graduate' };
  const original = await store.addHistory(first);
  await store.addHistory({ ...first, profileId: 'b' });
  await store.addHistory({ ...first, jobId: 'R-1235', url: url.replace('1234', '1235') });
  await store.addHistory({ ...first, profile: 'Renamed', filled: 5 });
  const history = await store.getHistory();
  assert.equal(history.length, 3);
  assert.equal(history.find((e) => e.id === original.id).filled, 5);
});
test('a profile rename keeps its log matches while an identically named different profile sees the job', () => {
  const r = J.trackr(
    [{ company: { name: 'Acme' }, url: 'https://job-boards.greenhouse.io/acme/jobs/123456', name: 'Graduate' }],
    D.trackrBoards()[0],
  )[0];
  const history = [{ url: r.url, profileId: 'a', profile: 'Main' }];
  assert.equal(J.rank([r], { profile: { name: 'Main', id: 'b' }, history })[0].inLog, false);
  assert.equal(J.rank([r], { profile: { name: 'Renamed', id: 'a' }, history })[0].inLog, true);
});

const application = require('../../extension/lib/application.js');
/** A Quick apply's record for Acme's Operations Analyst, and the page it was made on. */
const desk = {
  url: 'https://careers.acme.example/jobs/operations-analyst-R-1234/apply',
  posting: { title: 'Operations Analyst', company: 'Acme Capital', url: 'https://careers.acme.example/jobs/r-1234' },
  jobIds: ['R-1234'],
};
const portal = 'https://acme.apply-portal.example/candidate/documents';
const since = 1000;
const where = (url, page, trail = []) => ({ url, trail, page });
const on = (title, more) => ({ url: portal, title, company: 'Acme Capital', referrer: '', links: [], ...more });

test('an application that carries on at the employer’s portal is the same one, when nothing says it is another', () => {
  const rel = (w) => application.relation(desk, w, since);
  assert.equal(rel(where(desk.url)), 'same');
  assert.equal(rel(where('https://careers.acme.example/jobs/trader-R-9876/apply')), 'other');
  // Its address says nothing: the page is asked.
  assert.equal(rel(where(portal)), 'unknown');
  assert.equal(rel(where(portal, on('Operations Analyst'))), 'same');
  assert.equal(rel(where(portal, on('Your documents', { referrer: desk.url }))), 'same');
  assert.equal(rel(where(portal, on('Your documents', { referrer: 'https://jobs.globex.example/' }))), 'unknown');
  // Its number is in the address.
  assert.equal(rel(where('https://acme.apply-portal.example/apply?jobId=R-1234')), 'same');
  // The number of another job, on the page.
  assert.equal(rel(where(portal, on('Trader', { jobIds: ['R-9876'] }))), 'other');
});

test('another job opened in the tab since leaves a page that names none in doubt', () => {
  const trail = [{ url: 'https://jobs.globex.example/jobs/quant-trader-5512', title: 'Quant Trader', at: since + 1 }];
  const page = on('Your documents');
  assert.equal(application.relation(desk, where(portal, page, trail), since), 'unknown');
  // Its own posting, read again, is no other job.
  const again = [{ url: desk.posting.url, title: 'Operations Analyst', at: since + 1, next: new URL(portal).hostname }];
  assert.equal(application.relation(desk, where(portal, page, again), since), 'same');
});

test('where an application carried on is remembered by its host, once', () => {
  assert.equal(application.carriedOn(desk, desk.url + '?step=2'), null, 'the same host');
  assert.deepEqual(application.carriedOn(desk, portal), [portal]);
  const known = { ...desk, also: [portal] };
  assert.equal(application.carriedOn(known, portal + '?page=3'), null);
  assert.equal(application.relation(known, where(portal), since), 'same');
});

/* ---- Whose application is a page that doesn’t say? Never the last one’s without something that shows it. */

const { parseHTML } = require('linkedom');
const J2 = require('../../extension/lib/jobpage.js');
/** A form as the job page reader reads it: its tab’s title, its heading, and what else it says. */
function form(url, title, { heading = title.split(/ [|–] /)[0], words = '', head = '', referrer = '' } = {}) {
  const { document } = parseHTML(
    `<!doctype html><html><head><title>${title}</title>${head}</head><body><h1>${heading}</h1><p>${words}</p>
     <form><label>First name <input name="fn"></label><label>CV <input type="file" name="cv"></label></form></body></html>`,
  );
  Object.defineProperty(document, 'referrer', { value: referrer });
  return { url, page: J2.applicationContext(document, url) };
}
const ops = {
  url: 'https://careers.acme.example/jobs/12345/operations-analyst',
  posting: {
    title: 'Operations Analyst',
    company: 'Acme Capital',
    url: 'https://careers.acme.example/jobs/12345/operations-analyst',
  },
  jobIds: ['12345'],
};
const intern = {
  url: 'https://jobs.janestreet.example/apply/swe',
  posting: { title: 'Software Engineer Internship', company: 'Jane Street', location: 'London', url: '' },
};
const acmeWas = Object.freeze({ url: ops.url, title: 'Operations Analyst', at: since - 60 });
const visit = (url, at = since + 1, title = '') => ({ url, title, at });
/** The decision for a page reached after `before` (newest first), as the tab’s trail has them (lib/tab-jobs.js). */
function whose(entry, { url, page }, before = [acmeWas]) {
  const trail = [visit(url, since + 9), ...before];
  for (const [i, v] of trail.entries()) if (i) trail[i] = { next: new URL(trail[i - 1].url).hostname, ...v };
  return application.relation(entry, { url, page, trail }, since);
}

const own = 'https://apply.globex.example/';
const strangers = {
  'its tab names another employer': [
    ops,
    form(`${own}application`, 'Application form | Globex', { words: 'Globex.' }),
    'other',
  ],
  '…and it was reached from that employer’s own page': [
    ops,
    form(`${own}application`, 'Application form | Globex', { referrer: own }),
    'other',
  ],
  'only the site’s name says whose it is': [
    ops,
    form(`${own}docs`, 'Your documents', { head: '<meta property="og:site_name" content="Globex">' }),
    'other',
  ],
  'a portal in the employer’s own name': [
    ops,
    form('https://globex.tal.net/candidate/application/form', 'Application form', { heading: 'Your details' }),
    'other',
  ],
  'a programme whose title names no kind of job': [
    ops,
    form(`${own}spring-week`, 'Spring Week 2027 | Globex'),
    'other',
  ],
  'nothing says whose it is, and nothing how it was reached': [
    ops,
    form(`${own}insight`, 'Spring Insight Week 2027'),
    'unknown',
  ],
  'nothing says whose it is, a page into the site': [
    ops,
    form(`${own}insight/2`, 'Your details', { referrer: own }),
    'unknown',
  ],
  'a job of the same name, at nobody says which employer': [
    intern,
    form(`${own}swe`, 'Software Engineer Internship'),
    'unknown',
  ],
  'an employer with a word of the same name (Jane Street, State Street)': [
    intern,
    form('https://apply.statestreet.example/swe', 'Software Engineer Internship – London | State Street'),
    'other',
  ],
  '…(J.P. Morgan, Morgan Stanley)': [
    {
      ...intern,
      posting: { ...intern.posting, title: '2027 Investment Banking Summer Analyst', company: 'J.P. Morgan' },
    },
    form('https://apply.ms.example/ib', '2027 Investment Banking Summer Analyst – London | Morgan Stanley'),
    'other',
  ],
  'another employer’s requisition with the same number': [
    ops,
    form(`${own}jobs/12345/apply`, 'Risk Analyst | Globex'),
    'other',
  ],
};
for (const [name, [entry, page, answer]] of Object.entries(strangers))
  test(`a page is not the last application’s: ${name}`, () => assert.equal(whose(entry, page), answer));

test('a Trackr list opened in the application’s tab, and a form opened from it in a new one, is not that application', () => {
  // (Trackr’s links are target=_blank rel=noreferrer.)
  const list = { ...visit('https://app.the-trackr.com/uk-finance/summer-internships'), opened: true };
  assert.equal(whose(ops, form(`${own}insight`, 'Your application'), [list, acmeWas]), 'unknown');
});

test('an address typed after the application, by way of a page that is no job’s, is not the application', () => {
  // The sign-in is Globex’s: the tab went to its site first.
  const left = { ...acmeWas, next: 'www.globex.example' };
  const page = form(`${own}insight`, 'Your details', { referrer: 'https://login.microsoftonline.com/' });
  assert.equal(whose(ops, page, [left]), 'unknown');
  // …and in the tab the posting’s Apply link opened.
  assert.equal(whose(ops, form(`${own}insight`, 'Your details'), [{ ...left, opened: true }]), 'unknown');
});

test('two forms made with the same form builder are two applications', () => {
  for (const [a, b] of [
    [
      'https://docs.google.com/forms/d/e/1FAIpQLSdAcme-abc/viewform',
      'https://docs.google.com/forms/d/e/1FAIpQLSeGlobex-xyz/viewform',
    ],
    [
      'https://forms.office.com/Pages/ResponsePage.aspx?id=AcmeAbc',
      'https://forms.office.com/Pages/ResponsePage.aspx?id=GlobexXyz',
    ],
    ['https://form.typeform.com/to/AcmeAb', 'https://form.typeform.com/to/GlobeX'],
    ['https://airtable.com/appA1/shrAcme', 'https://airtable.com/appB2/shrGlobex'],
    ['https://tally.so/r/wAcme', 'https://tally.so/r/wGlobx'],
  ]) {
    const entry = { url: a, posting: { title: 'Trainee', company: 'Acme Capital' } };
    assert.equal(application.relation(entry, { url: b, trail: [] }, since), 'other', b);
    assert.equal(
      application.relation(entry, { url: a + (a.includes('?') ? '&' : '?') + 'usp=pp_url', trail: [] }, since),
      'same',
      a,
    );
  }
});

test('on the employer’s own site, another job’s page isn’t this one’s, and a step that names no job is', () => {
  const entry = { url: 'https://acme.example/careers/operations-analyst', posting: ops.posting };
  const about = `<script type="application/ld+json">${JSON.stringify({
    '@type': 'JobPosting',
    title: 'Quant Trader',
    description:
      'You will price options and manage risk with the desk every day, learning from senior traders. '.repeat(9),
    hiringOrganization: { name: 'Acme Capital' },
  })}</script>`;
  const trader = form('https://acme.example/careers/quant-trader', 'Quant Trader | Acme Capital', { head: about });
  const at = (page) => application.relation(entry, { ...page, trail: [visit(page.url)] }, since);
  assert.equal(at(trader), 'other');
  assert.equal(at(form('https://acme.example/careers/documents', 'Your documents | Acme Capital')), 'same');
  assert.equal(at(form('https://acme.example/careers/2', 'Graduate application, step 2 | Acme Capital')), 'same');
  // A page that couldn’t be read: its address is all there is.
  assert.equal(at({ url: 'https://acme.example/careers/documents', page: null }), 'same');
});

test('one address for every job (apply.careers.hsbc.com/): another posting opened since leaves it in doubt', () => {
  const entry = {
    url: 'https://apply.careers.acme.example/',
    posting: { title: 'Operations Analyst', company: 'Acme Capital', url: 'https://jobs.acme.example/jobs/12345' },
    jobIds: ['12345'],
  };
  const page = form(entry.url, 'Your application | Acme Capital');
  const at = (...trail) =>
    application.relation(entry, { ...page, trail: [visit(entry.url, since + 9), ...trail] }, since);
  assert.equal(at(), 'same');
  assert.equal(at(visit('https://jobs.acme.example/jobs/67890', since + 1, 'Trader')), 'unknown');
  assert.equal(at(visit(entry.posting.url, since + 1, 'Operations Analyst')), 'same', 'its own posting');
});

test('what was written or found for one job is not taken for the next one at the address they share', () => {
  const at = 'https://apply.careers.acme.example/';
  const job = { title: 'Operations Analyst', company: 'Acme Capital', url: 'https://jobs.acme.example/jobs/12345' };
  const base = { url: at, tabId: 4, profileId: 'p' };
  const where = (...trail) => ({ url: at, tabId: 4, profileId: 'p', trail: [visit(at, since + 9), ...trail] });
  const other = visit('https://jobs.acme.example/jobs/67890', since + 1, 'Trader');
  const found = { ...base, job, at: since };
  const letter = { ...base, posting: job, attachedAt: since };
  const now = since + 60e3;
  assert.equal(application.matches(found, where(), now), true);
  assert.equal(application.matches(found, where(other), now), false);
  assert.equal(application.chooseLetter([letter], where(), now), letter);
  assert.equal(application.chooseLetter([letter], where(other), now), null);
});

test('a letter for one of a firm’s programmes is not offered on another whose address shares a number or a word', () => {
  const mace = 'https://macegroup.engageats.co.uk/Vacancies/W/5811/0/';
  const sindall = 'https://morgansindall.career-portal.co.uk/jobs/job/';
  for (const [a, b] of [
    [
      mace + '477124/22130/2027-data-analytics-graduate-london',
      mace + '477136/22130/2027-ai-solutions-graduate-london',
    ],
    [sindall + 'Graduate-Civil-Engineer-Nuclear/611', sindall + 'Graduate-Electrical-Engineer-England-Wales/582'],
  ]) {
    const letter = {
      url: a,
      tabId: 4,
      profileId: 'p',
      posting: { title: '', company: 'Mace', url: a },
      attachedAt: since,
    };
    const on = (url) => ({ url, tabId: 5, profileId: 'p', trail: [] });
    assert.equal(application.chooseLetter([letter], on(a), since + 60e3), letter, 'its own');
    assert.equal(application.chooseLetter([letter], on(b), since + 60e3), null, b);
  }
});

test('one portal for two employers: the second one’s form, reached from its own site, is asked about', () => {
  const first = 'https://apply-hr.example/candidate/acme/form';
  const entry = { ...ops, also: [first] };
  const page = form('https://apply-hr.example/candidate/globex/form', 'Your documents | Globex');
  const at = (next) =>
    application.relation(
      entry,
      { ...page, trail: [visit(page.url, since + 9), { ...visit(first), ...(next && { next }) }] },
      since,
    );
  assert.equal(at('www.globex.example'), 'unknown');
  assert.equal(at(), 'same', 'the portal’s next step, whatever it calls itself');
});

const portalForm = (url, more) => form(url, 'Your documents', more);
const portal1 = 'https://apply-hr.example/candidate/1';
const carried = {
  'the form’s own link, from the application’s page': [
    portalForm(portal1, { referrer: 'https://careers.acme.example/' }),
  ],
  'the posting’s Apply link opened it in a new tab, saying nothing of where from': [
    portalForm(portal1),
    [{ ...acmeWas, opened: true }],
  ],
  '…and on that tab’s next page': [
    portalForm(portal1 + '?step=2', { referrer: 'https://apply-hr.example/' }),
    [visit(portal1, since + 5), { ...acmeWas, opened: true }],
  ],
  'a sign-in page came between': [portalForm(portal1, { referrer: 'https://login.microsoftonline.com/' })],
  '…one of the employer’s own': [portalForm(portal1, { referrer: 'https://sso.acme.example/' })],
  'the portal says whose it is': [
    form(portal1, 'Your documents | Acme Capital', { referrer: 'https://apply-hr.example/' }),
  ],
  'its address does (Taleo’s application.jss)': [
    form('https://acmecapital.taleo.net/careersection/application.jss', 'Personal information', {
      referrer: 'https://acmecapital.taleo.net/',
    }),
  ],
  'the number of the job is in its address (Workday)': [
    form(
      'https://acmecapital.wd3.myworkdayjobs.com/en-US/Careers/job/London/Operations-Analyst_12345/apply',
      'My information',
    ),
  ],
  'it names the job and the employer': [
    form('https://acmecapital.greenhouse.example/x', 'Operations Analyst | Acme Capital'),
  ],
  'another job was read since, then the form’s own link followed': [
    portalForm(portal1, { referrer: 'https://careers.acme.example/' }),
    [
      visit(ops.url, since + 5, 'Operations Analyst'),
      visit('https://careers.acme.example/jobs/99999/trader', since + 1),
    ],
  ],
};
for (const [name, [page, before]] of Object.entries(carried))
  test(`an application that plainly carried on is still the same one: ${name}`, () =>
    assert.equal(whose(ops, page, before), 'same'));

test('a link from the application to another programme of the same employer’s is asked about', () => {
  const from = { referrer: 'https://careers.acme.example/' };
  assert.equal(whose(ops, form(portal1, 'Spring Insight Week 2027 | Acme Capital', from)), 'unknown');
  const week = { ...ops, posting: { ...ops.posting, title: 'Spring Insight Week' } };
  assert.equal(whose(week, form(portal1, 'Spring Insight Week 2027 | Acme Capital', from)), 'same');
});

test('a link from the application to a page in another employer’s name is asked about', () => {
  const page = form(portal1, 'Your documents | eCandidate', { referrer: 'https://careers.acme.example/' });
  assert.equal(whose(ops, page), 'unknown');
});

// A form left half done for a week, and the letter written for it: still that job's, by the number the job has there.
const DAY = 86400000;
const old = (url, more) => ({ url, profileId: 'p', tabId: 3, text: 'x', attachedAt: 1, createdAt: 1, ...more });
const week = 7 * DAY;
const at = (url, more) => ({ url, profileId: 'p', tabId: 3, ...more });
const finds = (letter, url, now = week) => application.chooseLetter([letter], at(url), now) === letter;

test('a letter is good for as long as it is kept where the job’s number says it is the same job', () => {
  for (const [from, to] of [
    ['https://job-boards.greenhouse.io/acme/jobs/4412345', 'https://job-boards.greenhouse.io/acme/jobs/4412345?step=2'],
    [
      'https://acme.wd3.myworkdayjobs.com/en-US/Careers/job/London/Analyst_R-10223/apply',
      'https://acme.wd3.myworkdayjobs.com/en-US/Careers/job/London/Analyst_R-10223/apply/applyManually',
    ],
    [
      'https://boards.greenhouse.io/embed/job_app?token=4412345',
      'https://boards.greenhouse.io/embed/job_app?token=4412345',
    ],
    ['https://careers.acme.example/jobs/r-1234/apply', 'https://careers.acme.example/apply?jobId=R-1234'],
  ])
    assert.ok(finds(old(from), to), to);
  // The address it was used at names none; its posting on the same site does.
  const posting = { url: 'https://careers.acme.example/jobs/r-1234' };
  assert.ok(
    finds(old('https://careers.acme.example/apply', { posting }), 'https://careers.acme.example/apply?jobId=R-1234'),
  );
});

test('…and for three days where it is only the address, the job’s name or the tab', () => {
  const cases = [
    ['https://careers.acme.example/jobs/product-designer', 'https://careers.acme.example/jobs/product-designer/apply'],
    ['https://careers.acme.example/apply', 'https://careers.acme.example/apply/step-2'],
    // A form's own number is no job's: one Google Form takes applications for several.
    [
      'https://docs.google.com/forms/d/e/1FAIpQLSdAcme/viewform',
      'https://docs.google.com/forms/d/e/1FAIpQLSdAcme/viewform',
    ],
    // A short number at an address every employer shares, with nothing to say whose.
    [
      'https://career5.successfactors.eu/career?career_job_req_id=1234',
      'https://career5.successfactors.eu/career?career_job_req_id=1234',
    ],
  ];
  for (const [from, to] of cases) {
    assert.ok(!finds(old(from), to), to);
    assert.ok(finds(old(from), to, 3600e3), `${to} an hour on`);
  }
});

test('…never the letter for another role, or another employer’s of the same number', () => {
  const pairs = [
    ['https://job-boards.greenhouse.io/acme/jobs/4412345', 'https://job-boards.greenhouse.io/acme/jobs/4412346'],
    ['https://job-boards.greenhouse.io/acme/jobs/4412345', 'https://job-boards.greenhouse.io/globex/jobs/4412345'],
    [
      'https://career5.successfactors.eu/career?career_job_req_id=1234&company=ACME',
      'https://career5.successfactors.eu/career?career_job_req_id=1234&company=GLOBEX',
    ],
    [
      'https://career5.successfactors.eu/career?career_job_req_id=1234&company=ACME',
      'https://career5.successfactors.eu/career?career_job_req_id=1234',
    ],
  ];
  for (const [from, to] of pairs) assert.ok(!finds(old(from), to), to);
});

test('…nor once the application it was written for was sent: another go at it is another application', () => {
  const url = 'https://job-boards.greenhouse.io/acme/jobs/4412345';
  const letter = old(url, { id: 'l1' });
  const entry = (more) => ({ id: 'a', url, date: 1, updatedAt: 1, stage: 'filled', ...more });
  const sent = { stage: 'applied', events: [{ kind: 'sent', at: DAY, messageId: 'page:a' }] };
  assert.equal(application.spent(letter, []), false);
  assert.equal(application.spent(letter, [entry({ letterId: 'l1' })]), false);
  assert.equal(application.spent(letter, [entry({ letterId: 'l1', ...sent })]), true);
  assert.equal(application.spent(letter, [entry(sent)]), true, 'by the job’s number, where the log names no letter');
  assert.equal(
    application.spent({ ...letter, createdAt: 2 * DAY }, [entry(sent)]),
    false,
    'written after that one went',
  );
  assert.equal(
    application.spent(letter, [entry({ letterId: 'l1', ...sent }), entry({ id: 'b', letterId: 'l1', again: 'a' })]),
    false,
    'a second go, not sent yet, has it',
  );
  assert.equal(application.spent(letter, [entry({ ...sent, url: `${url}6` })]), false, 'another job’s');
});

test('the letter of a sent application isn’t found for it again, days after', async () => {
  const url = 'https://job-boards.greenhouse.io/acme/jobs/4412345';
  const then = Date.now() - week;
  await store.saveLetter({ id: 'l1', profileId: 'p', url, text: 'x', createdAt: then, attachedAt: then });
  const find = () => store.letterFor(at(url)).then((l) => l && l.id);
  assert.equal(await find(), 'l1');
  const app = { id: 'a', url, date: then, updatedAt: then, stage: 'filled', letterId: 'l1' };
  await store.updateHistory(() => [app]);
  assert.equal(await find(), 'l1');
  const { tracker } = globalThis.JTF;
  await store.updateHistory(() => [tracker.advance(app, { kind: 'sent', at: then + DAY, messageId: 'page:a' })]);
  assert.equal(await find(), null);
});
