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

async function fixture() {
  const api = installChrome();
  const { profile } = await store.getActive();
  const tab = { id: 1, url: first };
  api.tabs = {
    get: async () => ({ ...tab }),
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
