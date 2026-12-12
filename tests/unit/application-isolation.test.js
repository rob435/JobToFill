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
