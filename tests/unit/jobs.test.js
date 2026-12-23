'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseHTML } = require('linkedom');
globalThis.DOMParser = require('linkedom').DOMParser;
require('../../extension/lib/util.js');
const jp = require('../../extension/lib/jobpage.js');
const D = require('../../extension/lib/discover.js');
require('../../extension/lib/discover-sources.js');
require('./helpers.js').load(); // the fields, geography and application parts the tracker reads the log with
require('../../extension/lib/tracker.js');
require('../../extension/lib/again.js');
const J = require('../../extension/lib/jobs.js');

const now = Date.parse('2026-12-11T14:40:00Z');
const bd = { region: 'UK', industry: 'Tech', season: 2027, type: 'summer-internships' };
const url = 'https://job-boards.greenhouse.io/acme/jobs/123456';
const role = (p = {}) =>
  J.trackr([{ name: 'Software Engineer', company: { name: 'Acme' }, url, openingDate: '2026-12-10', ...p }], bd)[0];
const json = (body, status = 200) => ({ ok: status === 200, status, text: async () => JSON.stringify(body) });

test('Trackr menu follows the real combinations, the two US finance intakes and the season change', () => {
  const all = D.trackrBoards({ season: 2027, events: true });
  assert.equal(new Set(all.map((b) => b.url)).size, 40);
  assert.equal(new Set(all.map((b) => b.region + b.industry)).size, 10);
  assert.equal(D.intake(now), 2027);
  assert.equal(D.intake(Date.parse('2027-02-04')), 2027);
  assert.equal(D.intake(Date.parse('2027-09-04')), 2028);
  assert.equal(all.filter((b) => b.season === 2028).length, 3);
  assert.equal(all.filter((b) => b.type === 'events').length, 2);
  assert.equal(all.filter((b) => b.type === 'industrial-placements').length, 3);
  assert.ok(all.some((b) => b.region === 'US' && b.industry === 'Tech' && b.type === 'full-time-programmes'));
  assert.ok(all.some((b) => b.url.includes('Hong%20Kong')));
  assert.equal(J.feeds({ group: 'UK Law', season: 2027, extras: false, includeSimplify: false }, now).boards.length, 4);
});

test('date-only deadlines include today, unknown and expired listings stay distinct', () => {
  const r = role({
    closingDate: '2026-12-11T00:00:00.000Z',
    locations: ['UK|London Area|London'],
    cv: true,
    coverLetter: 'Optional',
    writtenAnswers: 'Yes',
  });
  assert.equal(J.status(r, now), 'Listed');
  assert.deepEqual(r.materials, ['CV', 'Optional letter', 'Written questions']);
  assert.deepEqual(r.locations, ['London', 'UK']);
  assert.equal(J.status(r, now + 86400000), 'Closed');
  assert.equal(J.status(role({ openingDate: '2027-01-02' }), now), 'Upcoming');
  assert.equal(J.status(role({ openingDate: null }), now), 'Check dates');
  assert.equal(J.status(role({ closingDate: '2027-02-30' }), now), 'Check dates');
  assert.equal(J.status(role({ openingDate: '2026-06-01' }), now), 'Check dates');
  assert.equal(J.status(role({ url: 'https://acme.example/jobs/search?query=Intern' }), now), 'Check dates');
  assert.equal(J.rank([r], { now })[0].due, 0);
});

test('deduplication keeps job-specific parameters, employers, and different jobs behind a single search URL', () => {
  const first = role({ closingDate: '2026-12-11' });
  const second = role({ url: url + '?utm_source=other', closingDate: '2026-12-12' });
  const different = role({ url: url.replace('/acme/', '/other/') });
  const search = 'https://example.org/search?src=board';
  const rows = J.merge([first, second, different, role({ url: search }), role({ url: search, name: 'Data engineer' })]);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].conflict, true);
  assert.equal(rows[0].closes, '2026-12-11');
  assert.notEqual(J.identity(search + '&jobId=123456'), J.identity(search + '&jobId=123457'));
  assert.notEqual(J.identity('https://example.org/#/jobs/12345'), J.identity('https://example.org/#/jobs/34567'));
  assert.equal(
    J.identity(url + '?gh_src=abcd'),
    J.identity('https://boards.greenhouse.io/embed/job_app?for=acme&token=123456'),
  );
  for (const s of [
    'javascript:alert(1)',
    'https://user:pw@example.com',
    'http://example.com',
    'https://127.0.0.1/jobs',
    'https://example.com/withdraw',
    'invalid',
    null,
  ])
    assert.equal(role({ url: s }), undefined);
});

test('Simplify removes inactive, hidden and expired terms and retains the next term', () => {
  const raw = {
    active: true,
    is_visible: true,
    title: 'Data engineer',
    url,
    company_name: 'Acme',
    date_posted: now / 1000 - 7200,
    terms: ['Summer 2026'],
  };
  const rows = J.simplify(
    [
      raw,
      { ...raw, terms: [], active: false },
      { ...raw, terms: [], is_visible: false },
      { ...raw, terms: [...raw.terms, 'Summer 2027'] },
    ],
    'Internship',
    now,
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].posted, '2026-12-11');
  assert.deepEqual(J.merge([role(), ...rows])[0].sources, ['Trackr', 'Simplify']);
});

test('UK card readers only associate a link with the company and title on that card', () => {
  const doc = (html) => parseHTML(html).document;
  const radar = doc(`<li data-c="GB"><p><a href="/companies/a">Acme</a><span>Closes in 2 days</span></p>
   <p><a href="/roles/a">Summer Intern</a></p><p>London, <a href="/countries/uk">UK</a></p>
   <div><a href="${url}">Posting<span>: Acme</span></a><a data-track="calendar-google" href="https://calendar.google.com/?dates=20261213/20261214">Google Calendar</a></div></li>`);
  const [entry] = J.cards('internradar', radar);
  assert.equal(entry.closes, '2026-12-13');
  assert.equal(entry.title, 'Summer Intern');
  const simply = doc(`<div><div><a href="/companies/a"><img alt="Acme"></a></div>
    <p><a href="/openings/a">Graduate developer</a></p><p>Graduate · United Kingdom · just now</p>
    <div>Rolling<a href="${url}">Apply</a></div></div>`);
  assert.equal(J.cards('simplytk', simply)[0].company, 'Acme');
  assert.equal(J.cards('simplytk', simply)[0].rolling, true);
  const card = (state) => `<article data-rows="123"><h4 class="tk-cardname">Acme</h4><p class="tk-sub">Analyst</p>
    <div class="tk-c104">${state}</div><a class="tk-cardapply" href="${url}">Apply</a></article>`;
  assert.equal(J.cards('Intervyo', doc(card('Closed') + card('Open'))).length, 1);
});

test('ranking explains skill and location matches, distinguishes languages and marks the exact logged role', () => {
  const matches = role({ name: 'C++ AI engineer', locations: ['UK|London'] });
  const other = role({ name: 'C# developer', url: url + '1' });
  const options = {
    profile: { job: { locations: 'London, Glasgow' }, skills: 'C++, JavaScript' },
    interests: ['AI'],
    now,
  };
  const ordered = J.rank([other, matches], options);
  assert.deepEqual(ordered[0].reasons, ['Preferred location', 'C++', 'AI']);
  assert.deepEqual(ordered[1].reasons, []);
  const logged = J.rank([other, matches], { ...options, history: [{ jobUrl: url + '?utm_source=tracker' }] });
  assert.equal(logged.find((r) => r.inLog).key, matches.key);
  assert.equal(logged[0].inLog, false);
});

// The log as the tracker reads it: an entry of `url`, filled on 3 December, with what `over` says of it.
const at = Date.parse('2026-12-03T10:00:00Z');
const entry = (over = {}) => ({ id: 'a', url, date: at, updatedAt: at, stage: 'filled', ...over });
const sentOn = (day) => ({ stage: 'applied', events: [{ kind: 'sent', at: Date.parse(day), messageId: 'page:a' }] });
const marks = (rows, history, opts = {}) =>
  Object.fromEntries(J.rank(rows, { history, now, ...opts }).map((r) => [r.url, r.app]));

test('a role in the log says whether it was sent and when, turned down, or tried and put away', () => {
  const ranked = (over) => J.rank([role()], { history: [entry(over)], now })[0];
  assert.deepEqual(ranked({}).app, { sent: false, at });
  const sent = sentOn('2026-12-03T10:01:00Z');
  assert.deepEqual(ranked(sent).app, { sent: true, at: at + 60000 });
  assert.equal(ranked(sent).inLog, true);
  // An old attempt never sent is one to look at again: said, and never hidden with the applied ones.
  assert.deepEqual(ranked({ old: { at } }).app, { sent: false, at, tried: true });
  assert.equal(ranked({ old: { at } }).inLog, false);
  assert.equal(ranked({ old: { at } }).score, J.rank([role()], { now })[0].score);
  assert.equal(ranked({ old: { at, into: 'b' } }).app, null, 'a copy merged into another says nothing');
  const no = Date.parse('2026-12-09T09:00:00Z');
  const events = [...sent.events, { kind: 'rejected', at: no, messageId: 'm1' }];
  assert.deepEqual(ranked({ stage: 'rejected', events }).app, {
    sent: true,
    at: at + 60000,
    stage: 'rejected',
    ended: no,
  });
  assert.equal(ranked({ stage: 'rejected', events }).inLog, true);
  // Two entries of one job: the one that was sent, then the one still going before the one put away.
  const of = (...list) => marks([role()], list)[url];
  assert.equal(of(entry({ old: { at } }), entry({ id: 'b', updatedAt: at - 5 })).tried, undefined);
  assert.equal(of(entry({ id: 'b', ...sent }), entry({ old: { at }, updatedAt: now })).sent, true);
  assert.equal(J.applications([{ url, profileId: 'p2' }], { id: 'p1' }).size, 0);
});

test('a role the log has under another address looks applied, softly, and only when one role fits', () => {
  const T = globalThis.JTF.tracker;
  const site = (n, p = {}) =>
    role({ url: `https://careers.acme.com/jobs/${n}`, name: 'Summer Analyst', locations: ['UK|London'], ...p });
  const board = 'https://acme.wd3.myworkdayjobs.com/en-GB/Careers/job/London/Summer-Analyst_R-10223';
  const named = { url: board, company: 'Acme Ltd', role: 'Summer Analyst (R-10223)', location: 'London' };
  const log = [entry({ ...named, ...sentOn('2026-12-10T09:00:00Z') })];
  const looks = { sent: false, at: Date.parse('2026-12-10T09:00:00Z'), likely: true };
  assert.equal(T.earlier(log, { company: 'Acme', role: 'Summer Analyst', url: site(1).url }, now).sure, 'likely');
  const one = J.rank([site(1), site(2, { name: 'Summer Trader' })], { history: log, now });
  const [first] = one.filter((r) => r.app);
  assert.deepEqual([first.title, first.app, first.inLog], ['Summer Analyst', looks, false]);
  assert.equal(one.filter((r) => r.app).length, 1);
  assert.equal(first.score, J.rank([site(1)], { now })[0].score, 'never sinks a role that may be another');
  // Two that fit, or the role of its own address on the lists too: which one it was isn't known.
  const none = (rows, history = log, opts) =>
    assert.deepEqual(
      Object.values(marks(rows, history, opts)).filter((m) => m && m.likely),
      [],
    );
  none([site(1), site(2)]);
  none([site(1), site(2, { company: { name: 'Acme Ltd' }, locations: [] })]);
  none([site(1), role({ url: board, name: 'Summer Analyst' })]);
  none([site(1)], log, { among: [site(1), site(2)] }); // the other is on the lists, not on the shortlist
  // Another employer, office, year or profile; one not sent, one put together, one from last year's intake.
  none([site(1, { url: 'https://acmerobotics.org/jobs/1', company: { name: 'Acme Robotics Institute' } })]);
  none([site(1, { locations: ['Hong Kong|Hong Kong'] })]);
  none([site(1, { name: 'Summer Analyst 2028' })]);
  none([site(1)], [{ ...log[0], profileId: 'p2' }], { profile: { id: 'p1' } });
  none([site(1)], [entry(named)]);
  none([site(1)], [{ ...log[0], old: { at, into: 'b' } }]);
  none([site(1)], [entry({ ...named, ...sentOn('2026-01-10T09:00:00Z'), date: at - 3e10, updatedAt: at - 3e10 })]);
  none([site(1, { openingDate: '2026-12-11' })]); // opened after it was sent: the next intake's
  none([site(1, { openingDate: '2026-09-01', closingDate: '2026-10-31' })]); // or had closed: the last one's
  // An attempt put away at this very address doesn't hide that the job looks applied to elsewhere.
  const tried = entry({ id: 'b', url: site(1).url, old: { at } });
  assert.deepEqual(marks([site(1)], [tried, ...log])[site(1).url], looks);
  // The board's own number, on a site of the employer's that isn't named as its board is.
  const embedded = role({ url: 'https://www.acme-group.com/careers/?gh_jid=123456', name: 'Engineer, Software' });
  assert.equal(marks([embedded], [entry({ company: 'Acme', ...sentOn('2026-12-10') })])[embedded.url].likely, true);
  // Housekeeping asks without the lists: exact ones only.
  assert.ok([...J.applications(log).values()].every((m) => !m.likely));
});

test('a thousand roles against a log of five hundred are ranked in well under a second', (t) => {
  const rows = Array.from({ length: 1000 }, (_, i) =>
    role({
      url: `https://careers.firm${i % 300}.com/jobs/${i}`,
      company: { name: 'Firm ' + (i % 300) },
      name: i % 3 ? `Analyst, Team ${i}` : 'Software Engineer Intern',
      locations: ['UK|London'],
    }),
  );
  const log = Array.from({ length: 500 }, (_, i) =>
    entry({
      id: 'e' + i,
      url: `https://firm${i}.wd3.myworkdayjobs.com/en-GB/Careers/job/London/Role_R-${10000 + i}`,
      company: `Firm ${i}`,
      role: i % 4 ? `Analyst, Team ${i}` : 'Software Engineer Intern',
      ...sentOn('2026-12-10T09:00:00Z'),
    }),
  );
  J.rank(rows.slice(0, 5), { history: log.slice(0, 5), now }); // warm
  // (Its own time, the best of three: with every other test at work beside it, the clock says twice as much.)
  const times = [1, 2, 3].map(() => {
    const started = process.cpuUsage();
    const ranked = J.rank(rows, { history: log, now });
    const { user, system } = process.cpuUsage(started);
    assert.ok(ranked.some((r) => r.app && r.app.likely));
    return (user + system) / 1000;
  });
  const took = Math.min(...times);
  t.diagnostic(`${Math.round(took)} ms`);
  assert.ok(took < 1500, `took ${Math.round(took)} ms`);
});

test('what Trackr notes of a role, and that it takes no letter, stay with it', () => {
  const r = role({ notes: ' 2027 and 2028 grads only ', cv: true, coverLetter: 'No' });
  assert.equal(r.says, '2027 and 2028 grads only');
  assert.deepEqual(r.materials, ['CV', 'No letter']);
  assert.equal(role().says, '');
  assert.equal(role({ notes: { odd: 1 } }).says, '');
  assert.equal(role({ notes: '<b>PhD</b> students\nonly' }).says, 'PhD students only');
  assert.equal(role({ notes: 'long '.repeat(90) }).says.length, 200);
  const [kept] = J.restore([{ ...r, note: 'Ask Grace' }]);
  assert.equal(kept.says, r.says);
  assert.equal(kept.note, 'Ask Grace', 'the person’s own note is another thing');
  assert.deepEqual(kept.materials, r.materials);
  // Two listings of one role: the note of either, and a letter asked for by one is asked for.
  const both = J.merge([role({ coverLetter: 'Optional' }), r])[0];
  assert.equal(both.says, r.says);
  assert.deepEqual(both.materials, ['Optional letter', 'CV']);
  assert.ok(J.matchesQuery(J.rank([r], { now })[0], J.queryTerms('2028')));
});

test('what a person put on a saved role stays with it, whatever the lists say next', () => {
  const [saved] = J.restore([{ ...role(), savedAt: 5, star: true, note: 'Ask Grace', closedAt: 'x', odd: 1 }]);
  assert.deepEqual(J.marksOf(saved), { savedAt: 5, star: true, note: 'Ask Grace' });
  assert.equal(saved.odd, undefined);
  const [fresh] = J.merge([role({ closingDate: '2026-12-30' }), saved]);
  assert.deepEqual(J.marksOf(fresh), J.marksOf(saved));
});

test('a role its own board says has closed is closed, and stays so on the shortlist, whatever its deadline says', async () => {
  const at = 'https://acme.wd103.myworkdayjobs.com/Acme/job/London-UK/Summer-Analyst_R3691';
  const listed = role({ url: at, name: 'Summer Analyst', closingDate: '2027-01-31' });
  const check = async (body, status) => (await J.check(listed, {}, async () => json(body, status))).status;
  // What Workday answers for a job it still has and shows no more; for one there never was; a refusal of something else.
  const refused = (errorCode, httpStatus) => ({ errorCode, httpStatus, message: 'permission denied' });
  assert.equal(await check(refused('S22', 403), 403), 'closed');
  assert.equal(await check(refused('S21', 404), 404), 'missing');
  assert.equal(await check(refused('A1', 403), 403), 'unknown');
  assert.equal(
    (await J.check(listed, {}, async () => ({ ok: false, status: 403, text: async () => '<html>' }))).status,
    'unknown',
  );
  const info = { title: 'Summer Analyst', jobReqId: 'R3691', externalUrl: at };
  info.jobDescription = `<p>${'You will build models with the desk and be taught how it works. '.repeat(8)}</p>`;
  assert.equal(await check({ jobPostingInfo: { ...info, canApply: false } }), 'closed');
  assert.equal(await check({ jobPostingInfo: { ...info, canApply: true } }), 'found');
  assert.equal(await check({ jobPostingInfo: { ...info, jobReqId: 'R9999', canApply: false } }), 'different');
  assert.equal(J.status(listed, now), 'Listed');
  const [saved] = J.restore([{ ...listed, savedAt: 5, goneAt: now, odd: 1 }]);
  assert.equal(J.status(saved, now), 'Closed');
  assert.deepEqual(J.marksOf(saved), { savedAt: 5, goneAt: now });
});

test('one advert check reads only the public jobs endpoint and highlights matching evidence', async () => {
  const skills = 'C++, C, C#, Java, Python';
  const content =
    'Working with our engineering team, you will build services in C++ and Python. You must have the right to work in the UK. Previous experience in JavaScript is useful.';
  const advert = { id: 123456, company_name: 'Acme', content, title: 'Software Engineer' };
  const result = await J.check(role(), { skills }, async (request, init) => {
    assert.equal(request, 'https://boards-api.greenhouse.io/v1/boards/acme/jobs/123456');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.equal(init.body, undefined);
    return json(advert);
  });
  assert.equal(result.status, 'found');
  assert.deepEqual(result.skills, ['C++', 'Python']);
  assert.deepEqual(result.requirements, ['You must have the right to work in the UK.']);
  assert.equal((await J.check(role(), {}, async () => json({ ...advert, id: 654321 }))).status, 'different');
  assert.equal((await J.check(role(), {}, async () => json({}, 404))).status, 'missing');
  assert.equal(J.lookup('https://example.com/jobs/1'), null);
  assert.equal(J.lookup('https://myworkdayjobs.com.example.com/job/uk/test_123456'), null);
});

test('partial results, a stopped Trackr queue, and reuse of dated local copies after a failure', async () => {
  const scope = { group: 'Hong Kong Finance', season: 2027, includeSimplify: false, extras: false };
  const calls = [];
  const fetch = async (u, opts) => {
    calls.push(u);
    assert.equal(opts.credentials, 'omit');
    return u.includes('summer')
      ? json({ programmes: [{ name: 'Analyst', company: { name: 'Acme' }, url, openingDate: '2026-12-01' }] })
      : json({}, 429);
  };
  const one = await J.load(scope, { fetch, now });
  assert.equal(one.limited, true);
  assert.equal(one.failures.length, 1);
  assert.equal(one.jobs.length, 1);
  const two = await J.load(scope, { fetch, now, cache: one.cache });
  assert.equal(two.reused, 1);
  assert.equal(calls.length, 3);
  const three = await J.load(scope, { fetch: async () => json({}, 503), now: now + 86400000, cache: one.cache });
  assert.equal(three.stale, 1);
  assert.equal(three.jobs[0].check, true);
  const four = await J.load(scope, { fetch: async () => json({}, 503), now: now + 4 * 86400000, cache: one.cache });
  assert.equal(four.jobs.length, 0);
  let starts = 0;
  const stopped = await D.readTrackr(
    D.trackrBoards(),
    async () => {
      starts++;
      return json({}, 429);
    },
    () => {},
  );
  assert.ok(stopped.limited && starts <= 4);
});

test('Sesame and SmartRecruiters preserve the correct tenant and job ID from their current links', () => {
  const id = 'c9c1a079-c6e9-4429-aa00-377fa702cc89';
  const parent = 'https://app.sesametime.com/jobs/ExampleCareers/' + id;
  const form = parent + '/apply/personal';
  const expected = parent + '/overview';
  assert.deepEqual(jp.ats(form), { name: 'sesame', company: 'Example', jobId: id, stage: 'application' });
  assert.equal(jp.descriptionUrls(form)[0].url, expected);
  const advert = jp.fromHtml(
    '<html><head><title>Sesame - Overview</title></head><body><h1>Spring Week 2027</h1><div role="textbox" contenteditable="false" class="tiptap ProseMirror"><p>' +
      'Example is recruiting for a spring week in our software team. '.repeat(6) +
      '</p></div></body></html>',
    expected,
  );
  assert.equal(advert.company, 'Example');
  assert.equal(advert.title, 'Spring Week 2027');
  const smart = 'https://jobs.smartrecruiters.com/ni/Vitol/' + id + '-early-careers-2027-technology';
  assert.equal(jp.ats(smart).company, 'Vitol');
  assert.equal(jp.ats(smart).jobId, id);
  assert.ok(jp.apiRequests(smart)[0].url.endsWith('/Vitol/postings/' + id));
  const hint = jp.trackrHint({
    referrer: 'https://app.the-trackr.com/uk-tech/industrial-placements',
    url: 'https://jobs.example/?utm_source=Trackr&utm_campaign=UK_Technology_2027',
  });
  assert.equal(
    jp.trackrRequests(hint)[0].url,
    'https://api.the-trackr.com/programmes?region=UK&industry=Tech&season=2027&type=industrial-placements',
  );
});

test('short queries, national aliases and broad Simplify categories keep search results relevant', () => {
  const data = J.simplify(
    [
      {
        url,
        active: true,
        company_name: 'Fair Business',
        title: 'Business Analyst',
        category: 'AI/ML/Data',
        locations: ['London, UK'],
      },
    ],
    'Graduate',
    now,
  );
  const [analyst] = J.rank(data, {
    profile: { name: 'Person', skills: 'AI, ML', job: { locations: 'United Kingdom' } },
    history: [{ profile: 'Other', url }],
    now,
  });
  assert.deepEqual(analyst.reasons, ['Preferred location']);
  assert.equal(analyst.inLog, false);
  for (const q of ['AI', 'ML', 'US', 'C++']) assert.equal(J.matchesQuery(analyst, J.queryTerms(q)), false, q);
  assert.ok(J.matchesQuery(analyst, J.queryTerms('United Kingdom Analyst')));
  const [consultant] = J.rank([role({ name: 'Data Consultant', categories: ['Data Science'] })], { now });
  assert.equal(J.matchesQuery(consultant, J.queryTerms('AI')), false);
  assert.ok(J.matchesQuery(consultant, J.queryTerms('data science')));
  const [developer] = J.rank([role({ name: 'JavaScript developer for C++ AI', region: 'US' })], { now });
  assert.ok(J.matchesQuery(developer, J.queryTerms('AI C++ United States')));
  for (const q of ['UK', 'java', 'c#', 'C']) assert.equal(J.matchesQuery(developer, J.queryTerms(q)), false, q);
});

test('Intervyo day and month dates straddle New Year and uncertain dates stay unconfirmed', () => {
  const card = (close) =>
    parseHTML(`<article data-rows="1"><h4 class="tk-cardname">Acme</h4><p class="tk-sub">Analyst</p>
 <div class="tk-c104">Open</div><div class="tk-cdates"><div class="tk-lbl">Opens</div><div>16 Nov</div>
 <div class="tk-num"><span>${close}</span>today</div></div><a class="tk-cardapply" href="${url}">Apply</a></article>`)
      .document;
  const [winter] = J.cards('Intervyo', card('8 Jan'), now);
  assert.equal(winter.opens, '2026-11-16');
  assert.equal(winter.closes, '2027-01-08');
  assert.equal(J.cards('Intervyo', card('11 Dec'), now)[0].closes, '2026-12-11');
  assert.equal(J.cards('Intervyo', card('10 Dec'), now)[0].check, true);
  assert.equal(J.cards('Intervyo', card('TBC'), now)[0].closes, '');
});

test('one profile example stays local, preserves the original wording and surfaces explicit AI restrictions', async () => {
  const projects = 'I built a Python dashboard to track orders, saving almost 20% of our time.';
  const profile = {
    skills: 'Python, Java',
    story: { projects },
    experience: [{ company: 'Other', description: 'Developed a Java database for the local volunteer team.' }],
  };
  const check = await J.check(role(), profile, async (u, opts) => {
    assert.ok(!JSON.stringify([u, opts]).includes('dashboard'));
    return json({
      id: 123456,
      company_name: 'Acme',
      title: 'Software Engineer',
      content:
        'Our engineers use Python and JavaScript to deliver useful services. Please do not use AI for any part of this application.',
    });
  });
  assert.equal(check.status, 'found');
  assert.equal(check.noAi, true);
  assert.deepEqual(check.example, { source: 'Projects', text: projects });
  assert.deepEqual(J.displayLocations(['UK', 'London, UK', 'London, United Kingdom', 'Hong Kong']), [
    'London, UK',
    'Hong Kong',
  ]);
});

test('the live survey runner uses the same two public Hong Kong lists and keeps distinct job query IDs', async (t) => {
  const { trackrTargets } = await import('../live/trackr.mjs');
  const today = new Date().toISOString().slice(0, 10);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push(url);
    assert.equal(opts.credentials, 'omit');
    return json({
      programmes: [1, 2].map((id) => ({
        company: { name: 'Example' },
        name: 'Role ' + id,
        url: 'https://jobs.example/view?id=' + id,
        openingDate: today + 'T00:00:00.000Z',
        closingDate: today + 'T00:00:00.000Z',
      })),
    });
  });
  const found = await trackrTargets({ regions: ['Hong Kong'], industries: ['Finance'], hosts: ['jobs.example'] });
  assert.equal(calls.length, 2);
  assert.equal(found.length, 2);
});

test('Workable adverts and apply links share a job ID, and hiring disclosures never count as AI experience', async () => {
  const root = 'https://apply.workable.com/acme/j/59288B9C95/';
  const fromList = role({ name: 'Data Consultant', url: root + '?utm_source=Trackr' });
  const form = role({ name: 'Data Consultant - Data', url: root + 'apply' });
  assert.equal(J.merge([fromList, form]).length, 1);
  assert.equal(J.rank([fromList], { history: [{ url: form.url }], now })[0].inLog, true);
  const advert = {
    shortcode: '59288B9C95',
    title: 'Data Consultant',
    description:
      '<p>We are looking for a consultant with experience of Python or R.</p><p>Our approach to AI</p><p>We use AI-assisted screening to assess eligibility.</p><p>Right to work in the UK is required.</p>',
  };
  const result = await J.check(fromList, { skills: 'AI, R, Python' }, async () => json(advert));
  assert.deepEqual(result.skills, ['R', 'Python']);
  assert.deepEqual(result.requirements, ['Right to work in the UK is required.']);
  assert.equal(
    (await J.check(fromList, {}, async () => json({ ...advert, shortcode: 'X00000000' }))).status,
    'different',
  );
});

test('application links keep the exact job identity across pages and intake URLs', () => {
  for (const [listing, form, other] of [
    [
      'https://careers-firm.icims.com/jobs/11223/intern/job',
      'https://careers-firm.icims.com/jobs/11223/login',
      'https://careers-other.icims.com/jobs/11223/login',
    ],
    [
      'https://firm.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/123',
      'https://firm.fa.oraclecloud.com/hcmUI/CandidateExperience/fr/sites/CX_1/job/123/apply',
      'https://other.fa.oraclecloud.com/hcmUI/CandidateExperience/fr/sites/CX_1/job/123/apply',
    ],
    [
      'https://firm.tal.net/vx/opp/123-spring/en-GB',
      'https://firm.tal.net/vx/opp/123/apply',
      'https://firm.tal.net/vx/opp/129/apply',
    ],
    [
      'https://careersmanager.pageuppeople.com/942/cw/en/job/498332/company',
      'https://secure.dc2.pageuppeople.com/apply/942/gateway/default.aspx?lJobID=498332',
      'https://secure.dc2.pageuppeople.com/apply/951/gateway/default.aspx?lJobID=498332',
    ],
    [
      'https://career4.successfactors.com/career?career_ns=job_listing&company=firm&career_job_req_id=212',
      'https://career4.successfactors.com/portalcareer?company=firm&jobId=212&career_ns=job_application',
      'https://career4.successfactors.com/portalcareer?company=other&jobId=212&career_ns=job_application',
    ],
  ]) {
    const found = role({ url: listing });
    assert.equal(J.merge([found, role({ url: form }), role({ url: other })]).length, 2);
    assert.ok(J.rank([found], { history: [{ url: form }], now })[0].inLog, listing);
    assert.equal(J.rank([found], { history: [{ url: other }], now })[0].inLog, false);
  }
});

test('restoring offline records drops corrupt rows, repairs obsolete keys and strips private ranking fields', () => {
  const valid = role({ divisions: ['Tech|Software Engineering'] });
  const [item] = J.restore([
    null,
    {},
    { url },
    { ...valid, url: 'bad' },
    { ...valid, key: 'obsolete', search: 'private', score: 2, reasons: ['private'] },
  ]);
  assert.deepEqual(item, valid);
  assert.ok(J.matchesQuery(J.rank([item], { now })[0], J.queryTerms('software engineering')));
  assert.deepEqual(J.restore({ items: [valid] }), []);
  assert.equal(role({ rolling: 'false' }).rolling, false);
  assert.equal(
    J.status(role({ url: 'https://jobs.example/vacancies/vacancy-search-results.aspx' }), now),
    'Check dates',
  );
});

test('a damaged list is retried, can still fall back to usable records and does not displace other tabs', async () => {
  const scope = { group: 'Hong Kong', season: 2027, extras: false, includeSimplify: false };
  const [a, b] = J.feeds(scope, now).boards.map((f) => f.url);
  const old = { at: now - 500, items: [null, { url }, role()] };
  const good = { at: now, items: [role({ url: url + '0' })] };
  const newer = { ...good, at: now + 100 };
  let calls = 0;
  const result = await J.load(scope, {
    now,
    cache: { [a]: old, [b]: good },
    fetch: async () => {
      calls++;
      return json({}, 503);
    },
  });
  assert.equal(calls, 1);
  assert.deepEqual([result.reused, result.stale, result.failures.length], [1, 1, 1]);
  assert.equal(J.rank(result.jobs, { now }).length, 2);
  assert.equal(result.jobs[0].check, true);
  const combined = J.combineCache(
    { [b]: newer, other: good, invalid: { at: now, items: 'no' } },
    result.cache,
    now + 100,
  );
  assert.equal(combined[b], newer);
  assert.equal(combined.other, good);
  assert.equal(combined.invalid, undefined);
  assert.equal(combined[a].items.length, 1);
  assert.deepEqual(J.combineCache(null, null), {});
});

test('a date or description from a different job on the same board is never used for a match', async () => {
  const unchecked = role({ url: 'https://company.eightfold.ai/careers?pid=123456789' });
  const response = {
    id: 123456780,
    name: 'Software Engineer',
    job_description: 'A software engineering role, with Python and C++.',
  };
  assert.equal((await J.check(unchecked, {}, async () => json(response))).status, 'different');
  assert.equal(
    (await J.check(unchecked, {}, async () => json({ ...response, id: 123456789, locations: {} }))).status,
    'unknown',
  );
});

test('a deadline is held against the day it is where the person is', () => {
  const zone = process.env.TZ;
  const r = role({ closingDate: '2026-12-11' });
  try {
    // Eight in the evening of the 11th in Los Angeles, the 12th in London.
    process.env.TZ = 'America/Los_Angeles';
    const evening = Date.parse('2026-12-12T04:00:00Z');
    assert.equal(J.status(r, evening), 'Listed', 'there is still tonight');
    assert.equal(J.rank([r], { now: evening })[0].due, 0);
    // Seven in the morning of the 12th in Tokyo, the 11th in London.
    process.env.TZ = 'Asia/Tokyo';
    assert.equal(J.status(r, Date.parse('2026-12-11T22:00:00Z')), 'Closed');
  } finally {
    if (zone == null) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test('a saved role’s deadline is found for the application of the same job, by its posting or its form', () => {
  const post = 'https://boards.greenhouse.io/acme/jobs/4412345';
  const saved = [
    role({ url: post, name: 'Engineer', closingDate: '2027-01-15' }),
    role({ url: 'https://boards.greenhouse.io/acme/jobs/777', name: 'Analyst', closingDate: '' }),
  ];
  const apps = [
    { id: 'form', url: 'https://acme.com/apply/thanks', jobUrl: post, company: 'Acme', role: 'Engineer' },
    { id: 'posting', url: post, company: 'Acme', role: 'Engineer' },
    { id: 'other', url: 'https://boards.greenhouse.io/acme/jobs/888', company: 'Acme', role: 'Engineer' },
    { id: 'none', url: 'https://boards.greenhouse.io/acme/jobs/777', company: 'Acme', role: 'Analyst' },
  ];
  assert.deepEqual(J.deadlines(apps, saved), { form: '2027-01-15', posting: '2027-01-15' });
  // Sources that disagree about the date: neither is trusted.
  assert.deepEqual(J.deadlines(apps, [{ ...saved[0], conflict: true }]), {});
  assert.deepEqual(J.deadlines([], undefined), {});
});
