'use strict';
// Which uploads wait for the documents someone asked for, what is said of them, and whose turn it is (lib/desk.js).
const test = require('node:test');
const assert = require('node:assert/strict');
require('../../extension/lib/util.js');
const desk = require('../../extension/lib/desk.js');

const LETTER = ['file.coverLetter', 'coverLetter'];
const running = { state: 'running', only: null };

test('desk: an application being written for keeps its CV and letter boxes until each is ready', () => {
  assert.deepEqual(desk.holds(null), []);
  for (const state of ['wanted', 'queued', 'running'])
    assert.deepEqual(desk.holds({ ...running, state }), ['file.resume', ...LETTER]);
  // The CV alone ("Tailor it for this job"): the letter's box is as any fill leaves it.
  assert.deepEqual(desk.holds({ ...running, only: 'cv' }), ['file.resume']);
  assert.deepEqual(desk.holds({ ...running, only: 'letter' }), LETTER);
  // Written, and on their way in: nothing waits.
  const letter = { text: 'Dear…', useCv: true, cv: { name: 'cv.pdf' } };
  assert.deepEqual(desk.holds({ ...running, cv: 'ready', letter: 'ready' }, letter), []);
  assert.deepEqual(desk.holds({ state: 'done', cv: 'ready', letter: 'ready' }, letter), []);
});

test('desk: a CV that couldn’t be tailored holds its box until the person says what goes there', () => {
  const failed = { state: 'error', cv: 'failed', letter: 'ready' };
  assert.deepEqual(desk.holds(failed, { text: 'Dear…' }), ['file.resume']);
  assert.deepEqual(desk.holds({ ...failed, usual: true }, { text: 'Dear…' }), [], '“Attach my usual CV”');
  // Tailored by hand in the studio since: that one goes in.
  assert.deepEqual(desk.holds(failed, { text: 'Dear…', useCv: true, cv: { name: 'cv.pdf' } }), []);
  // One made for the job before the person asked again never stands in for the one being written.
  assert.deepEqual(desk.holds(running, { text: 'Dear…', useCv: true, cv: { name: 'old.pdf' } }).length, 3);
  // Nobody has a CV to tailor: the box is as any fill leaves it.
  assert.deepEqual(desk.holds({ state: 'done', cv: 'none', letter: 'ready' }, { text: 'Dear…' }), []);
});

test('desk: a run that stopped fails only what it hadn’t written', () => {
  assert.deepEqual(desk.failed(running, 'the AI is busy'), {
    state: 'error',
    reason: 'the AI is busy',
    message: 'Quick apply stopped: the AI is busy',
    cv: 'failed',
    letter: 'failed',
  });
  assert.equal(desk.failed({ ...running, letter: 'ready' }, 'x').letter, undefined);
  assert.equal(desk.failed({ ...running, only: 'cv' }, 'x').letter, undefined);
});

test('desk: the card says which document is missing, why, that its box is yours, and what to press', () => {
  const cv = desk.failedNote({ state: 'error', cv: 'failed', reason: 'the AI service is overloaded.' });
  assert.equal(
    cv.text,
    'JobToFill couldn’t tailor your CV: the AI service is overloaded. The CV box is left for you, not filled with your usual CV: try again, attach the usual one, or put one in yourself.',
  );
  assert.deepEqual(cv.actions, ['retry', 'usual']);
  const letter = desk.failedNote({ state: 'done', letter: 'failed', cv: 'ready', reason: 'no' });
  assert.match(letter.text, /couldn’t write your cover letter: no\. The cover letter’s box is left for you/);
  assert.deepEqual(letter.actions, ['retry'], 'your usual CV is no answer to a missing letter');
  // Their usual CV was in already when they asked for the tailored one: it stands, and is said.
  const kept = desk.failedNote({ state: 'error', cv: 'failed', reason: 'no', inPlace: true });
  assert.match(kept.text, /Your usual CV is still in its box/);
  assert.deepEqual(kept.actions, ['retry']);
  // From the job's own posting, before any form.
  assert.match(desk.failedNote({ cv: 'failed', reason: 'no' }, false).text, /won’t go into this application unless/);
});

test('desk: a fill that met those boxes says what they wait for', () => {
  assert.match(desk.heldNote(running).text, /still writing your cover letter and tailoring your CV/);
  assert.match(
    desk.heldNote({ state: 'queued' }).text,
    /next in the queue \(JobToFill writes for 3 applications at a time\)/,
  );
  assert.match(desk.heldNote({ state: 'queued', only: 'cv' }).text, /^Your tailored CV is next in the queue/);
  const unsure = desk.heldNote({ state: 'done', startedAt: 1, posting: { title: 'Analyst', company: 'Acme' } }, true);
  assert.match(unsure.text, /tailored your CV for “Analyst at Acme” in this tab/);
  assert.deepEqual(unsure.actions, ['here', 'usual']);
  // A letter alone, used in this tab: the CV's box is none of its business.
  const letter = { id: 'l', letter: {}, text: 'Dear…', posting: { title: 'Analyst', company: 'Acme' } };
  const alone = desk.heldNote(letter, true);
  assert.match(alone.text, /wrote a cover letter for “Analyst at Acme”.*The cover letter’s box is left for you/);
  assert.deepEqual(alone.actions, ['letterHere']);
  assert.deepEqual(desk.doubted(letter), desk.LETTER);
  assert.deepEqual(desk.doubted({ ...letter, useCv: true, cv: {} }), desk.DOCS);
  assert.deepEqual(desk.doubted({ startedAt: 1, only: 'cv' }), ['file.resume']);
  for (const id of [...unsure.actions, ...alone.actions, 'retry', 'tailor', 'paste']) assert.ok(desk.ACTIONS[id]);
});

test('desk: three applications at a time, the oldest asked next, and one gone quiet gives up its place', () => {
  const now = 1e12;
  const at = (state, startedAt, more) => ({ state, startedAt, at: now, ...more });
  const queue = [at('queued', 3), at('queued', 1), at('queued', 2)];
  assert.deepEqual(
    desk.nextUp(queue, now).map((d) => d.startedAt),
    [1, 2, 3],
  );
  const busy = [at('running', 0), at('running', 0)];
  assert.deepEqual(
    desk.nextUp([...busy, ...queue], now).map((d) => d.startedAt),
    [1],
  );
  assert.deepEqual(desk.nextUp([...busy, at('running', 0), ...queue], now), []);
  const quiet = at('running', 0, { at: now - desk.STALE - 1 });
  assert.equal(desk.stale(quiet, now), true);
  assert.equal(desk.nextUp([...busy, quiet, ...queue], now).length, 1);
  // A place in the queue can wait as long as it takes, and one only promised takes none.
  assert.equal(desk.stale(at('queued', 0, { at: 0 }), now), false);
  assert.equal(desk.nextUp([at('wanted', 0), ...busy, ...queue], now).length, 1);
});
