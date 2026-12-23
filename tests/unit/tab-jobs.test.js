'use strict';
// A disposable tab and the real store. No delays or HTTP requests, each test controls
// exactly when a posting becomes available relative to a navigation or a close.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, installChrome } = require('./helpers');
const { store, application } = load();
require('../../extension/lib/jobpage.js');
require('../../extension/lib/tracker.js');
const { create } = require('../../extension/lib/tab-jobs.js');

const site = 'https://jobs.example/';
const first = site + '#/jobs/alpha';
const second = site + '#/jobs/beta';
const generic = site + '#/apply';
const event = () => {
  let listener;
  return {
    addListener(fn) {
      listener = fn;
    },
    fire(...args) {
      listener(...args);
    },
  };
};

async function fixture(given = {}) {
  const api = installChrome();
  const { profile } = await store.getActive();
  const tab = { id: 1, url: first };
  api.tabs = {
    get: async () => ({ ...tab }),
    query: async () => [{ ...tab }],
    onCreated: event(),
    onUpdated: event(),
    onRemoved: event(),
  };
  const navigate = (url, extra = {}) => {
    Object.assign(tab, { url }, extra);
    api.tabs.onUpdated.fire(tab.id, { url }, { ...tab });
  };
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  const calls = [];
  const frames = [];
  const jobs = create({
    api,
    store,
    readJobPages: async () => [{ frameId: 0, url: tab.url, title: 'Engineer', company: 'Acme' }, ...frames],
    findPosting: async ({ url }) => {
      calls.push(url);
      started.resolve();
      if (url === first) await gate.promise;
      return { verdict: 'same', posting: { url, company: 'Acme', title: url, description: 'The right listing.' } };
    },
    moreAbout: async () => ({ extra: [], tried: [] }),
    scrape: async () => null,
    judge: async () => null,
    firmSite: async () => '',
    cantRun: 'can’t run here',
    ...given,
  });
  return { ...jobs, api, tab, profile, navigate, calls, frames, started: started.promise, release: gate.resolve };
}

test('twenty concurrent consumers share one posting read, including callers joining mid-flight', async () => {
  const f = await fixture();
  const jobs = Array.from({ length: 19 }, () => f.jobFor(1));
  await f.started;
  jobs.push(f.jobFor(1));
  f.release();
  assert.ok((await Promise.all(jobs)).every((job) => job.title === first));
  assert.equal((await f.jobFor(1)).title, first);
  assert.deepEqual(f.calls, [first]);
});
test('late research cannot replace the newer job even when both use the same outer URL', async () => {
  const f = await fixture();
  const earlier = f.jobFor(1);
  await f.started;
  f.navigate(second);
  assert.equal((await f.jobFor(1)).title, second);
  f.release();
  assert.equal(await earlier, null);
  assert.equal((await store.getTabJob(1)).url, second);
});
test('a navigation away and back still retires pending research', async () => {
  const f = await fixture();
  const research = f.jobFor(1);
  await f.started;
  f.navigate(second);
  f.navigate(first);
  f.release();
  assert.equal(await research, null);
  assert.equal(await store.getTabJob(1), null);
});
test('the profile changes during research, so nothing from that lookup becomes reusable', async () => {
  const f = await fixture();
  const research = f.jobFor(1);
  await f.started;
  const other = await store.createProfile('Other');
  await store.saveSettings({ activeProfileId: other.id });
  f.release();
  assert.equal(await research, null);
  assert.equal(await store.getTabJob(1), null);
});
test('closing a tab drains pending writes before removing both the lookup and trail', async () => {
  const f = await fixture();
  const research = f.jobFor(1);
  await f.started;
  for (let i = 0; i < 8; i++) f.navigate(site + '#/jobs/' + i);
  f.api.tabs.onRemoved.fire(1);
  f.release();
  assert.equal(await research, null);
  assert.deepEqual(await f.readTrail(1), []);
  assert.equal(await store.getTabJob(1), null);
});
test('a new tab gets a snapshot, ignores private browsing, and limits the in-memory trail to 12 distinct URLs', async () => {
  const f = await fixture();
  for (let i = 0; i < 16; i++) f.navigate(site + '#/jobs/' + i);
  f.navigate(site + '#/jobs/15');
  f.navigate(first, { incognito: true });
  f.api.tabs.onCreated.fire({ id: 2, openerTabId: 1 });
  const copied = await f.readTrail(2);
  assert.equal(copied.length, 12);
  assert.deepEqual(
    copied.map((e) => e.url),
    Array.from({ length: 12 }, (_, i) => site + '#/jobs/' + (15 - i)),
  );
  f.navigate(second, { incognito: false });
  assert.deepEqual(await f.readTrail(2), copied);
});
test('the trail says where the tab went from each job page, sign-ins aside, and which page’s link opened a new one', async () => {
  const f = await fixture();
  const hosts = async (id) => (await f.readTrail(id)).map((e) => [new URL(e.url).hostname, e.next, e.opened]);
  f.navigate(first);
  assert.deepEqual(await hosts(1), [['jobs.example', undefined, undefined]]);
  // “Apply” in a new tab: its first page is where the posting led, whatever that page is.
  f.api.tabs.onCreated.fire({ id: 2, openerTabId: 1 });
  const then = (id, url) => f.api.tabs.onUpdated.fire(id, { url }, { id, url });
  then(2, 'https://login.microsoftonline.com/common/oauth2');
  then(2, 'https://hr.example/form');
  assert.deepEqual(await hosts(2), [['jobs.example', 'hr.example', true]]);
  then(2, 'https://apply.globex.example/insight');
  assert.deepEqual(await hosts(2), [
    ['apply.globex.example', undefined, undefined],
    ['jobs.example', 'hr.example', true],
  ]);
  assert.deepEqual(await hosts(1), [['jobs.example', undefined, undefined]], 'the posting’s tab stays as it was');
  // The tab shows a page that isn’t in the trail: what it opens was not opened by the job page before it.
  f.navigate('https://news.example/');
  f.api.tabs.onCreated.fire({ id: 3, openerTabId: 1 });
  then(3, 'https://apply.globex.example/insight');
  assert.deepEqual((await hosts(3)).at(-1), ['jobs.example', 'apply.globex.example', false]);
  // Back at the posting: where it leads is open again.
  f.navigate(first);
  assert.deepEqual(await hosts(1), [['jobs.example', undefined, undefined]]);
});
test('an unrelated long posting in an embedded frame never wins solely by length', async () => {
  const f = await fixture();
  f.frames.push({
    frameId: 2,
    url: second,
    posting: { title: 'Other role', url: second, description: 'word '.repeat(1000) },
  });
  assert.equal((await f.jobContext(1)).posting, undefined);
  f.frames.push({
    frameId: 3,
    url: first,
    posting: { title: 'Correct role', url: first, description: 'word '.repeat(120) },
  });
  assert.equal((await f.jobContext(1)).posting.title, 'Correct role');
});

test('anonymous review steps retain the original job when answers are added', async () => {
  const { profile } = await fixture();
  const entry = { url: first, profileId: profile.id, host: 'jobs.example', tabId: 1 };
  await store.saveAnswers({ ...entry, items: [{ key: 'one' }] });
  await store.saveAnswers({ ...entry, url: generic, items: [{ key: 'two' }] });
  assert.equal((await store.getAnswers()).length, 1);
  assert.equal((await store.answersFor(entry)).length, 2);
  assert.deepEqual(await store.answersFor({ ...entry, url: second }), []);
  const trail = [{ url: second, at: Date.now() + 1 }];
  assert.deepEqual(await store.answersFor({ ...entry, url: generic, trail }), []);
  await store.saveAnswers({ ...entry, url: generic, items: [{ key: 'another' }] }, trail);
  assert.equal((await store.getAnswers()).length, 2);
  assert.equal((await store.getAnswers())[0].trail, undefined);
});
test('a shared application page cannot claim a specific posting by visiting it later', async () => {
  const { profile, knownTabJob } = await fixture();
  const entry = { url: generic, tabId: 1, profileId: profile.id, host: 'jobs.example' };
  await store.setTabJob(1, { ...entry, job: { title: 'Generic', location: 'New York' } });
  await store.saveLetter({ ...entry, attachedAt: Date.now() });
  assert.equal(await knownTabJob(1, second, profile.id), null);
  assert.equal(await store.letterFor({ ...entry, url: second }), null);
});
test('a deleted draft cannot be resurrected by a stale Studio tab', async () => {
  const { profile } = await fixture();
  const letter = await store.saveLetter({ profileId: profile.id, url: first });
  await store.removeLetter(letter.id);
  const result = await store.attachLetter(letter.id, 1, async () => ({ url: first }));
  assert.match(result.error, /no longer exists/);
  assert.deepEqual(await store.getLetters(), []);
});
test('ordinary anchors are ignored and hash routes and query selectors survive', () => {
  assert.equal(application.pageUrl(site + '#resume'), site);
  assert.equal(application.pageUrl(site + '#!/jobs/alpha'), first);
  assert.equal(application.pageUrl(site + '#job_id=R1234'), site + '#job_id=R1234');
  assert.equal(application.pageUrl('not a URL'), '');
  assert.equal(application.otherJob(site + '#/jobs/?id=1234', site + '#/jobs/?id=5678'), true);
  assert.equal(application.otherJob(site + 'jobs/research-analyst-2027', site + 'jobs/software-developer'), true);
  assert.equal(application.otherJob(site + 'jobs/analyst', site + 'jobs/step-2'), false);
});
test('anonymous addresses cannot share answers across tabs even if their titles match', () => {
  const entry = { url: generic, tabId: 1, at: Date.now(), pageTitle: 'Apply for this job' };
  assert.equal(application.matches(entry, { ...entry, tabId: 2 }), false);
  const named = { ...entry, url: site + 'acme-application.html', pageTitle: 'Analyst - Acme' };
  assert.equal(application.matches(named, { ...named, tabId: 2 }), true);
  assert.equal(application.matches(named, { ...named, tabId: 2, pageTitle: 'Engineer - Acme' }), false);
});

test('an old PDF cannot be marked current over a new edit or resurrect a removed letter', async () => {
  const { profile } = await fixture();
  const draft = await store.saveLetter({ profileId: profile.id, url: first, text: 'First draft', pdfStale: true });
  const render = { id: draft.id, pdf: { name: 'first.pdf' }, pdfStale: false };
  const options = { existingOnly: true, expectedText: draft.text };
  await store.saveLetter({ id: draft.id, text: 'New wording', pdfStale: true });
  assert.equal(await store.saveLetter(render, options), null);
  assert.equal((await store.getLetters())[0].pdfStale, true);
  await store.removeLetter(draft.id);
  assert.equal(await store.saveLetter(render, options), null);
  assert.equal(await store.saveLetter(draft, { existingOnly: true }), null);
  assert.deepEqual(await store.getLetters(), []);
});
test('duplicate entries in an older backup never replace a newer answer with the old one', async () => {
  const { profile, api } = await fixture();
  const where = { url: first, tabId: 1, profileId: profile.id };
  await api.storage.local.set({
    answers: [
      { ...where, at: Date.now(), items: [{ key: 'why', value: 'Current' }] },
      {
        ...where,
        at: Date.now() - 1000,
        items: [
          { key: 'why', value: 'Old' },
          { key: 'when', value: 'Monday' },
        ],
      },
    ],
  });
  assert.deepEqual(await store.answersFor(where), [
    { key: 'why', value: 'Current' },
    { key: 'when', value: 'Monday' },
  ]);
});

const DUTIES =
  'Responsibilities: you will reconcile trades across three desks, investigate breaks, write Python that checks the data, and explain what you found to traders each morning. ';
const ASKS = 'Requirements: a degree in a numerate subject, experience of SQL or Python, and careful, clear writing. ';
const WHOLE = 'What you will do. ' + DUTIES.repeat(4) + ASKS.repeat(4);

test('the job is read once per application, whoever asks: the letter, the answers and the popup share what was found', async () => {
  const f = await fixture();
  f.release();
  const { found, job, context } = await f.findJob(1);
  assert.equal(found.verdict, 'same');
  assert.equal(context.company, 'Acme');
  assert.deepEqual(job.source, { url: first, title: first, words: 3, quality: 'none', verdict: 'same' });
  assert.equal((await f.jobFor(1)).title, first);
  assert.equal((await f.findJob(1)).found.posting.title, first);
  assert.equal(f.calls.length, 1);
  await f.findJob(1, { again: true });
  assert.equal(f.calls.length, 2, 'unless it is asked to look again');
});

test('on a site whose addresses name no job, the next posting read in the tab is looked at itself, and the form’s next step isn’t', async () => {
  const at = 'https://www.acme.example/careers/';
  const posting = (title) => ({
    title,
    company: 'Acme',
    description: `${title}: what you will do. `.repeat(30),
    source: 'json-ld',
  });
  const pages = {
    [`${at}quant-trader`]: { title: 'Quant Trader', posting: posting('Quant Trader') },
    [`${at}form`]: { title: 'Your documents' },
    [`${at}operations-analyst`]: { title: 'Operations Analyst', posting: posting('Operations Analyst') },
  };
  const f = await fixture({
    readJobPages: async () => [{ frameId: 0, url: f.tab.url, company: 'Acme', ...pages[f.tab.url] }],
    findPosting: async ({ url, title }) => {
      f.calls.push(url);
      return { verdict: 'same', posting: { ...posting(title), url } };
    },
  });
  f.navigate(`${at}quant-trader`);
  assert.equal((await f.findJob(1)).found.posting.title, 'Quant Trader');
  f.navigate(`${at}form`);
  assert.equal((await f.findJob(1)).found.posting.title, 'Quant Trader');
  f.navigate(`${at}operations-analyst`);
  assert.equal((await f.findJob(1)).found.posting.title, 'Operations Analyst');
  assert.equal((await f.jobFor(1)).title, 'Operations Analyst');
  assert.deepEqual(f.calls, [`${at}quant-trader`, `${at}operations-analyst`]);
});
test('the form "Apply" opened in a new tab knows the job found in the first, and the tabs it came from', async () => {
  const f = await fixture();
  f.release();
  await f.findJob(1);
  f.api.tabs.onCreated.fire({ id: 2, openerTabId: 1 });
  f.api.tabs.onCreated.fire({ id: 3, openerTabId: 2 });
  assert.deepEqual(await f.readOpeners(3), [2, 1]);
  const { profile } = f;
  assert.equal((await f.knownTabJob(3, first, profile.id)).title, first);
  assert.equal(await f.knownTabJob(3, second, profile.id), null, 'not for another job opened there');
  f.api.tabs.onRemoved.fire(3);
  assert.deepEqual(await f.readOpeners(3), []);
  // One you open yourself is about whatever you go to there, though Chromium says it was opened from this one.
  f.api.tabs.onCreated.fire({ id: 4, openerTabId: 1, url: '', pendingUrl: 'chrome://newtab/' });
  assert.deepEqual([await f.readOpeners(4), await f.readTrail(4)], [[], []]);
});

test('a posting open in another tab is read there, never one in a private window', async () => {
  const asked = [];
  const f = await fixture({
    readJobPages: async (tabId) => [
      tabId === 1
        ? { frameId: 0, url: first, title: 'Operations Analyst', company: 'Acme' }
        : {
            frameId: 0,
            url: 'https://acme.example/careers/operations-analyst',
            posting: { title: 'Operations Analyst', description: WHOLE },
          },
    ],
    findPosting: async (context, opts) => {
      asked.push(opts.read);
      const [read] = opts.read;
      return read
        ? { verdict: 'same', reasons: [], posting: read.posting, source: read.url, tried: [] }
        : { posting: null, tried: [] };
    },
  });
  const other = {
    id: 9,
    url: 'https://acme.example/careers/operations-analyst',
    title: 'Operations Analyst - Acme',
    status: 'complete',
  };
  f.api.tabs.query = async () => [{ ...f.tab }, { ...other, incognito: true }];
  assert.equal((await f.findJob(1)).found.posting, null);
  assert.deepEqual(asked, [[]]);
  f.api.tabs.query = async () => [{ ...f.tab }, other];
  const { found } = await f.findJob(1, { again: true });
  assert.equal(found.source, other.url);
  assert.equal(found.quality, 'full');
  assert.equal(asked[1][0].reason, 'open in another tab');
});

test('browsing history is only searched when it was switched on and allowed, and stays this side of the search', async () => {
  const seen = [];
  const f = await fixture({
    findPosting: async (context, opts) => (seen.push(opts.items), { posting: null, tried: [] }),
  });
  let searched = 0;
  f.api.history = {
    search: async () => (searched++, [{ url: second, title: 'Beta', lastVisitTime: 5, visitCount: 9 }]),
  };
  f.api.permissions = { contains: async () => true };
  await f.findJob(1);
  assert.deepEqual([searched, seen[0]], [0, []], 'off');
  await store.saveSettings({ searchHistory: true });
  await f.findJob(1, { again: true });
  assert.ok(searched > 0);
  assert.deepEqual(seen[1][0], { url: second, title: 'Beta', lastVisitTime: 5 });
  f.tab.incognito = true;
  const before = searched;
  await f.findJob(1, { again: true });
  assert.equal(searched, before, 'nor from a private window');
});

test('a page only a browser can read is read in a background tab', async () => {
  const shell = 'https://careers.acme.example/job/7';
  const scraped = [];
  const f = await fixture({
    readJobPages: async () => [{ frameId: 0, url: first, title: 'Operations Analyst', company: 'Acme' }],
    findPosting: async () => ({
      posting: null,
      tried: [
        { url: 'https://careers.acme.example/api/jobs/7', outcome: 'failed: HTTP 403' },
        { url: first, outcome: 'no posting found on the page' },
        { url: shell, outcome: 'no posting on the page' },
      ],
    }),
    scrape: async (url) => {
      scraped.push(url);
      return { posting: { title: 'Operations Analyst', company: 'Acme', description: WHOLE } };
    },
  });
  const { found } = await f.findJob(1);
  assert.deepEqual(scraped, [shell], 'never a data address, nor the application, open already');
  assert.equal(found.source, shell);
  assert.equal(found.fits, true);
});

test('a page nobody could match to the job is judged once, and a posting for another job is not this one’s', async () => {
  let judged = 0;
  const unsure = (same) => ({
    findPosting: async () => ({
      verdict: 'unsure',
      reasons: [],
      tried: [],
      posting: { url: second, company: 'Globex', title: 'Trader', description: WHOLE },
    }),
    judge: async () => (judged++, { same, confidence: 0.9, reason: 'different title', usage: { cost: 1 } }),
  });
  const f = await fixture(unsure(false));
  const { found, job } = await f.findJob(1);
  assert.deepEqual([found.verdict, found.fits, judged], ['different', false, 1]);
  assert.equal(job.description, '', 'the answers are never told of it');
  assert.deepEqual(job.source, { quality: 'none' });
  const g = await fixture(unsure(true));
  assert.equal((await g.findJob(1)).found.fits, true);
});

test('a privacy notice is never the job, and a page’s own description is, when nothing else was found', async () => {
  const notice =
    'Applicant privacy notice. We collect, use and store your personal data to assess your application, on the legal basis of our legitimate interests. You have the right to access, correct or erase your personal data, and to complain to the Information Commissioner. We keep your personal data for twelve months. ';
  const page = (text) => ({
    readJobPages: async () => [
      { frameId: 0, url: first, title: 'Operations Analyst', company: 'Acme', pageText: text },
    ],
    findPosting: async () => ({ posting: null, tried: [] }),
  });
  const f = await fixture(page(notice.repeat(6)));
  assert.equal((await f.findJob(1)).found.posting, null);
  const g = await fixture(page(WHOLE));
  const { found } = await g.findJob(1);
  assert.deepEqual([found.source, found.verdict, found.quality], [first, 'likely', 'full']);
});

test('a page the person names is this job’s, whatever it says, and nothing else is looked at', async () => {
  const given = 'https://elsewhere.example/a-role';
  let context;
  const f = await fixture({
    findPosting: async (ctx, opts) => (
      (context = { ...ctx, items: opts.items, read: opts.read }),
      { verdict: 'unsure', reasons: [], tried: [], posting: { url: given, title: 'A role', description: WHOLE } }
    ),
    judge: async () => assert.fail('they chose it'),
  });
  const { found } = await f.findJob(1, { pasted: given });
  assert.deepEqual([found.verdict, found.source, found.fits], ['pasted', given, true]);
  assert.deepEqual([context.pasted, context.items, context.read], [given, [], []]);
});

test('a page that asks for applicants’ own words is never sent to a model', async () => {
  const asks = 'We ask that you refrain from using AI assistants during the application process. ';
  const f = await fixture({
    findPosting: async () => ({
      verdict: 'unsure',
      reasons: [],
      tried: [],
      posting: { url: first, title: 'Analyst', description: asks + WHOLE },
    }),
    judge: async () => assert.fail('nothing of it goes to a model'),
  });
  assert.equal((await f.findJob(1)).found.noAi, true);
});

test('a questionnaire is about the application it follows in the log; another role at that firm is not', async () => {
  const posting = 'https://acme.example/careers/operations-analyst';
  const on = (title, url = first) => ({
    readJobPages: async () => [
      { frameId: 0, url, title, company: 'Acme Capital', pageText: 'Thank you, Acme Capital' },
    ],
    findPosting: async (context) =>
      context.pasted
        ? {
            verdict: 'same',
            reasons: [],
            tried: [],
            source: context.pasted,
            posting: { url: context.pasted, title: 'Operations Analyst', company: 'Acme Capital', description: WHOLE },
          }
        : { posting: null, tried: [] },
  });
  const log = () => store.addHistory({ url: posting, company: 'Acme Capital', role: 'Operations Analyst' });
  const f = await fixture(on('Acme Capital Internship Questionnaire'));
  await log();
  assert.equal((await f.findJob(1)).found.source, posting);
  const g = await fixture(on('Risk Analyst'));
  await log();
  assert.equal((await g.findJob(1)).found.posting, null);
});

test('the answers don’t wait for a look that takes long, and what it finds is there for the letter', async () => {
  const f = await fixture({ answersWait: 20 });
  const job = await f.jobFor(1);
  assert.deepEqual(
    [job.title, job.company, job.description, job.source],
    ['Engineer', 'Acme', '', { quality: 'none' }],
  );
  const looked = f.findJob(1);
  f.release();
  assert.equal((await looked).found.posting.title, first);
  assert.deepEqual([(await f.jobFor(1)).title, f.calls.length], [first, 1]);
});

test('a job closes when its posting says, else when Trackr does, and never on a day gone by', async () => {
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const closes = async (posting, hint) => {
    const f = await fixture({
      findPosting: async ({ url }) => ({
        verdict: 'same',
        posting: { url, company: 'Acme', title: 'Engineer', description: 'The right listing.', ...posting },
        hint,
      }),
    });
    return (await f.jobFor(1)).closes;
  };
  const trackr = (deadline) => ({ source: 'Trackr', company: 'Acme', programme: 'Engineer', deadline });
  assert.equal(await closes({ closes: day(9) }, trackr(day(5))), day(9));
  assert.equal(await closes({}, trackr(day(5))), day(5));
  assert.equal(await closes({}, trackr(day(-300))), '', 'last year’s');
  assert.equal(await closes({}, trackr(null)), '');
  assert.equal(await closes({}, null), '');
});

const { completion } = require('../../extension/lib/tab-jobs.js');
const { tracker } = globalThis.JTF;
// A one-page form, logged by its first fill before the posting behind it was read.
const logged = (more) => ({
  id: 'a',
  date: 1,
  updatedAt: 1,
  stage: 'filled',
  url: 'https://jobs.acme.example/apply?jobId=R-1234',
  host: 'jobs.acme.example',
  title: 'Apply',
  company: '',
  role: 'Apply',
  location: '',
  jobUrl: '',
  ...more,
});
const post = {
  company: 'Acme Capital',
  title: 'Operations Analyst',
  location: 'London',
  url: 'https://www.acme.example/jobs/r-1234',
  closes: '2027-01-15',
  description: 'You will reconcile trades every day.',
};

test('the job found after a form was logged completes its entry: employer, role, place, posting and closing day', () => {
  assert.deepEqual(completion(logged(), post), {
    company: 'Acme Capital',
    role: 'Operations Analyst',
    location: 'London',
    jobUrl: post.url,
    closes: '2027-01-15',
  });
  // What the log knows stays: only what is missing is put in.
  const known = logged({
    company: 'Acme',
    role: 'Ops Analyst (2027)',
    location: 'Leeds',
    jobUrl: 'https://x.example/1',
  });
  assert.deepEqual(completion(known, post), { closes: '2027-01-15' });
  assert.equal(completion({ ...known, closes: '2026-12-31' }, post), null);
});

test('…never one that was sent, put away, another firm’s or another job’s, nor from a job that wasn’t found', () => {
  const sent = tracker.advance(logged(), { kind: 'sent', at: 5, messageId: 'page:a' });
  assert.equal(completion(sent, post), null);
  assert.equal(completion(logged({ old: { at: 5 } }), post), null);
  assert.equal(completion(null, post), null);
  assert.equal(completion(logged(), null), null);
  assert.equal(completion(logged({ company: 'Globex' }), post), null, 'another employer');
  assert.equal(completion(logged(), { ...post, url: 'https://jobs.acme.example/apply?jobId=R-5678' }), null);
  // Nothing found but what the page itself says, which the fill read already.
  assert.equal(completion(logged(), { company: 'Careers', title: 'Apply', url: logged().url, description: '' }), null);
});
