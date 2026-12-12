'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers').load();
const D = require('../../extension/lib/discover.js');
const S = require('../../extension/lib/discover-sources.js');

// Only the public fields used by Discover. The boards also contain profiles of founders, which aren't needed here.
const yc = {
  name: 'Marble Books',
  slug: 'marble-books',
  batch: 'Spring 2025',
  status: 'Active',
  isHiring: true,
  website: 'https://www.marblebooks.example/?ref=yc',
  team_size: 7,
  industry: 'B2B',
  tags: ['Payments', 'AI'],
  all_locations: 'Cambridge, MA, USA; London, England, United Kingdom; Remote',
  one_liner: 'Tools for account reconciliation',
};
const seedcamp = (name, url) =>
  '<div class="company__item mix ai defense-resilience">' +
  '<a href="' +
  url +
  '" class="noline company__item__link">Website</a>' +
  '<span class="company__item__name heading-sm">' +
  name +
  ' <i></i></span>' +
  '<h6 class="company__item__year heading-xsml">2025</h6>' +
  '<div class="company__item__description__content font-semibold">Forecasts &amp; risk analysis</div></div>';
const seed = seedcamp('Peach &amp; Pine', 'http://peachpine.example');
const boardUrl = 'https://www.ycombinator.com/companies/marble-books/jobs';
const board = { ats: 'yc', slug: yc.slug, site: 'marblebooks.example' };

function fetcher(routes, seen = []) {
  return async (url, opts) => {
    seen.push({ url, credentials: opts.credentials, method: opts.method, body: opts.body });
    const body = routes[url];
    return {
      ok: body != null,
      status: body == null ? 404 : 200,
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body || {})),
    };
  };
}

test('Discover portfolios read two fixed public URLs, even for teams below the registry’s size floor', async () => {
  const seen = [];
  const cache = {};
  const fetch = fetcher({ [S.YC_HIRING]: [yc], [S.SEEDCAMP]: seed }, seen);
  const { firms, note } = await S.portfolios({ fetch, cache, now: 0 });
  assert.equal(note, '');
  assert.deepEqual(
    seen,
    [S.YC_HIRING, S.SEEDCAMP].map((url) => ({ url, credentials: 'omit', method: 'GET', body: undefined })),
  );
  assert.equal(firms.length, 2);
  const [team, startup] = firms;
  assert.deepEqual(
    [team.employees, team.yc, team.ycJobs, team.site],
    [7, 'X25', boardUrl, 'https://www.marblebooks.example'],
  );
  for (const place of ['london', 'remote', 'boston', 'us', 'uk', 'europe']) assert.ok(D.placeMatch(team, place), place);
  assert.ok(!D.placeMatch(team, 'cambridge'), 'Cambridge, MA is in the US');
  assert.deepEqual(
    [startup.name, startup.site, startup.about],
    ['Peach & Pine', 'https://peachpine.example', 'Forecasts & risk analysis'],
  );
  assert.deepEqual(
    [startup.seedcamp, startup.founded, startup.employees, startup.country, startup.yc],
    ['2025', null, null, '', null],
  );
  const names = (niche, place = 'any') => D.search(firms, { niches: [niche], place }).map((r) => r.firm.name);
  assert.deepEqual(names('defence'), [startup.name]);
  assert.deepEqual(names('fintech'), [team.name]);
  assert.deepEqual(names('startups'), [team.name, startup.name]);
  assert.deepEqual(names('ai', 'london'), [team.name]);
  assert.deepEqual(names('defence', 'remote'), []);
  await S.portfolios({ fetch, cache, now: 3600e3 });
  assert.equal(seen.length, 2, 'cache hit');
  const again = await S.portfolios({ fetch: fetcher({ [S.SEEDCAMP]: seed }), cache, now: 13 * 3600e3 });
  assert.deepEqual(again.firms, firms);
  assert.match(again.note, /YC couldn’t refresh/);
});

test('Discover portfolios drop closed, malformed and shared sites, and can run with one source down', async () => {
  const list = [
    { status: 'Inactive' },
    { isHiring: false },
    { slug: 'other/../../../jobs' },
    ...[
      'http://localhost',
      'http://127.0.0.1',
      'https://github.io',
      'https://www.linkedin.com/company/foo',
      'javascript:void(0)',
      'https://a:b@foo.example/',
    ].map((website) => ({ website })),
  ].map((overrides) => ({ ...yc, ...overrides }));
  const res = await S.portfolios({
    fetch: fetcher({ [S.YC_HIRING]: [null, ...list, yc], [S.SEEDCAMP]: '<html>Maintenance</html>' }),
  });
  assert.match(res.note, /Seedcamp couldn’t be read/);
  assert.equal(res.firms.length, 1);
  assert.equal(res.firms[0].ycJobs, boardUrl);
  const malformed = seedcamp('Missing link', '').replace('company__item__link', 'unrelated');
  const other = await S.portfolios({ fetch: fetcher({ [S.SEEDCAMP]: malformed + seed }) });
  assert.equal(other.firms.length, 1, 'the next card’s link never leaks into the first one');
  assert.equal(other.firms[0].name, 'Peach & Pine');
});

test('Discover portfolios preserve registry ids and ranking evidence, without cross-domain name collisions', async () => {
  const { firms } = await S.portfolios({
    fetch: fetcher({
      [S.YC_HIRING]: [yc],
      [S.SEEDCAMP]: seedcamp('Marble Books', 'https://marblebooks.example') + seed,
    }),
  });
  const old = D.firmFrom({ n: 'Marble Books Ltd', d: 'marblebooks.example', q: 'Q123', e: 22, t: ['software'] });
  const other = D.firmFrom({ n: 'Peach & Pine', d: 'peach.example' });
  const merged = S.withPortfolios([old, other], firms);
  assert.equal(merged.length, 3);
  assert.equal(old.employees, 22, 'later searches with the source off still use only the registry');
  assert.deepEqual(
    [merged[0].id, merged[0].employees, merged[0].seedcamp, merged[0].ycJobs],
    ['wd:Q123', 7, '2025', boardUrl],
  );
  assert.ok(!merged[1].seedcamp);
  assert.deepEqual(S.withPortfolios([old], [{ ...firms[0], name: 'Different firm' }]), [old]);
  assert.deepEqual(
    D.search(merged, { niches: ['startups'], hideTrackr: true }, { trackr: { domains: [old.domain] } }).map(
      (r) => r.firm.domain,
    ),
    ['peachpine.example'],
  );
});

function page(website = yc.website) {
  const job = {
    title: 'Software Engineer',
    url: '/companies/marble-books/jobs/a-1',
    location: 'London',
    minExperience: 'Any (new grads ok)',
  };
  const props = {
    company: { slug: yc.slug, website },
    relatedJobs: [{ ...job, title: 'Related intern' }],
    jobPostings: [
      job,
      { ...job, title: 'Senior Engineer', url: job.url + 'b' },
      { ...job, title: 'Quant Developer', type: 'Internship', url: job.url + 'c' },
      { ...job, title: 'Applications Engineer', minExperience: '3+ years', url: job.url + 'd' },
      { ...job, title: 'General Application', url: job.url + 'general' },
      { ...job, title: 'Incomplete intern', isIncomplete: true },
      { ...job, url: '/companies/another/jobs/b' },
      { ...job, url: 'https://another.example' },
      { ...job, url: '/companies/marble-books/jobs/../../other' },
    ],
  };
  return '<div data-page="' + JSON.stringify({ props }).replaceAll('&', '&amp;').replaceAll('"', '&quot;') + '"></div>';
}

test('Discover checks and watches the company’s YC board, distinguishing jobs open to new graduates', async () => {
  const {
    firms: [firm],
  } = await S.portfolios({ fetch: fetcher({ [S.YC_HIRING]: [yc] }) });
  assert.equal(D.boardRequest({ ...board, slug: '../another' }), null);
  const fetch = fetcher({ [boardUrl]: page(), [firm.site + '/']: '<title>Marble Books</title>' });
  const result = await D.careers(firm, { fetch });
  assert.equal(result.status, 'roles');
  assert.deepEqual(
    result.roles.map((j) => [j.kind, j.title]),
    [
      ['graduate', 'Software Engineer'],
      ['internship', 'Quant Developer'],
    ],
  );
  assert.equal(result.roles[0].url, boardUrl + '/a-1');
  assert.equal(result.other, 2);
  const entry = { firm, boards: result.boards, seen: [D.itemKey(result.roles[0])] };
  const watch = await D.check(entry, { fetch });
  assert.deepEqual(watch.fresh, [D.itemKey(result.roles[1])]);
  for (const text of [page('https://different.example'), '<div data-page="..."></div>', '<html>Sign in</html>']) {
    const broken = fetcher({ [boardUrl]: text });
    assert.equal((await D.check(entry, { fetch: broken })).status, 'unreachable');
    assert.equal((await D.careers(firm, { fetch: broken })).status, 'unread');
  }
});

test('a malformed response is not a quiet board and partial list damage preserves other postings', async () => {
  const lever = { ats: 'lever', slug: 'marble-books' };
  const valid = {
    text: 'Graduate Software Engineer',
    hostedUrl: 'https://jobs.lever.co/marble-books/role',
    createdAt: 'malformed',
  };
  const entry = { firm: {}, boards: [lever], seen: [] };
  const run = (data) => D.check(entry, { fetch: fetcher({ [D.boardRequest(lever).url]: data }) });
  assert.equal((await run({ error: 'maintenance' })).status, 'unreachable');
  assert.equal((await run([])).status, 'quiet');
  const result = await run([null, {}, valid, valid]);
  assert.equal(result.status, 'roles');
  assert.equal(result.roles[0].posted, null);
  assert.equal(result.fresh.length, 1);
  assert.deepEqual(D.parseBoard({ ats: 'ashby' }, { json: { jobs: {} } }), []);
  assert.deepEqual(
    D.parseBoard({ ats: 'smartrecruiters', slug: 'x' }, { json: { content: [null, { name: 'Intern' }] } }),
    [],
  );
  assert.equal(
    D.parseBoard(
      { ats: 'greenhouse' },
      { json: { jobs: [null, { title: 'Tech intern', absolute_url: valid.hostedUrl }] } },
    ).length,
    1,
  );
});

test('a second directory keeps known public boards and duplicate companies appear just once', async () => {
  const { firms } = await S.portfolios({ fetch: fetcher({ [S.YC_HIRING]: [yc, yc] }) });
  const old = D.firmFrom({ n: yc.name, d: 'marblebooks.example' });
  old.boards = [{ ats: 'lever', slug: 'marble-books' }];
  const merged = S.withPortfolios([old], firms);
  assert.equal(merged.length, 1);
  assert.deepEqual(
    merged[0].boards.map((b) => b.ats),
    ['lever', 'yc'],
  );
  assert.deepEqual(S.listedSet({ names: {}, domains: 'invalid' }, { names: ['a', null], domains: ['b'] }), {
    names: ['a'],
    domains: ['b'],
    at: null,
  });
});
