// The panel's last look (panel/look.js): five findings at a time, what a step is headed, and the application set out to
// be read through. The page's part of it is tests/e2e/lastlook.test.mjs.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

load();
const look = import('../../extension/panel/look.js');

const row = (question, section = '') => ({ question, section });

test('five at a time, and how many more', async () => {
  const { few } = await look;
  const eight = [1, 2, 3, 4, 5, 6, 7, 8];
  assert.deepEqual(few(eight), { now: [1, 2, 3, 4, 5], more: 3 });
  assert.deepEqual(few(eight, true), { now: eight, more: 0 });
  assert.deepEqual(few([1, 2, 3, 4, 5]), { now: [1, 2, 3, 4, 5], more: 0 });
  assert.deepEqual(few([]), { now: [], more: 0 });
});

test('a step is headed by its number and what the page calls it, once each', async () => {
  const { stepTitle } = await look;
  const named = (label, step = 2) => stepTitle({ progress: { step, total: 6, label } });
  assert.equal(named('My Experience'), 'Step 2: My Experience');
  assert.equal(named('current step 2 of 6 My Experience'), 'Step 2: My Experience', 'Workday’s own wording');
  assert.equal(named('Step 2 of 6'), 'Step 2');
  assert.equal(named('Step 2'), 'Step 2');
  assert.equal(named(''), 'Step 2');
  assert.equal(named('Part 2/6 – Education'), 'Step 2: Education');
  assert.equal(stepTitle({ progress: null, label: 'Education' }), 'Education');
  assert.equal(stepTitle({}), 'A step before this page');
});

test('the read-through: every step in the order you met it, under the sections the page gives', async () => {
  const { script } = await look;
  const earlier = [
    {
      progress: { step: 1, total: 2, label: 'About you' },
      rows: [row('First name', 'Name'), row('Last name', 'Name')],
    },
  ];
  const rows = [row('School', 'Education 1'), row('School', 'Education 2'), row('Why us?')];
  const steps = script({ earlier, rows, progress: { step: 2, total: 2, label: 'Education' } });
  assert.deepEqual(
    steps.map((s) => [s.title, s.here, s.parts.map((p) => [p.name, p.rows.length])]),
    [
      ['Step 1: About you', false, [['Name', 2]]],
      [
        'Step 2: Education',
        true,
        [
          ['Education 1', 1],
          ['Education 2', 1],
          ['', 1],
        ],
      ],
    ],
  );
  assert.deepEqual(
    script({ earlier: [], rows, progress: null }).map((s) => s.title),
    [''],
    'one page: nothing to tell apart',
  );
  assert.deepEqual(
    script({ earlier, rows: [], progress: null }).map((s) => s.title),
    ['Step 1: About you'],
    'a review page with no boxes of its own',
  );
});
