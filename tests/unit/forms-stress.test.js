// Deterministic boundary and counterfactual tests based on the public form survey.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');
const { fields, decide, matcher } = load();

function makeProfile() {
  const p = fields.createProfile();
  Object.assign(p.job, {
    authorized: 'Yes',
    sponsorship: 'Yes',
    workCountries: 'United Kingdom',
    startDate: '2027-06-28',
    onsite: 'Yes',
    locations: 'London, New York, Paris, Boston',
  });
  Object.assign(p.address, { city: 'London', country: 'United Kingdom' });
  return p;
}
const settings = { context: { today: new Date(2026, 9, 2), jobContext: true }, consents: true };
const page = (p, ...ds) => decide.page(ds, p, settings);
const ask = (p, q, options = ['Yes', 'No'], kind = 'radio') => page(p, desc(q, { kind, options: opts(...options) }))[0];

test('the same applicant can work now and still need a sponsor later', () => {
  const p = makeProfile();
  const q = 'Are you authorized to work in the United Kingdom without visa sponsorship, now or in the future?';
  for (const [authorized, sponsorship, expected] of [
    ['Yes', 'Yes', 'No'],
    ['No', 'Yes', 'No'],
    ['No', 'No', 'No'],
    ['Yes', 'No', 'Yes'],
    ['Yes', '', undefined],
  ]) {
    Object.assign(p.job, { authorized, sponsorship });
    for (const choices of [
      ['Yes', 'No'],
      ['No', 'Yes'],
    ]) {
      assert.equal(ask(p, q, choices).text, expected);
      assert.equal(ask(p, 'Are you legally authorised to work in the UK?', choices).text, authorized);
      assert.equal(ask(p, 'Will you require visa sponsorship in the UK?', choices).text, sponsorship || undefined);
    }
  }
});

test('sponsorship negation and the difference between now and the future survive paraphrases', () => {
  const p = makeProfile();
  for (const q of [
    'Can you work in the UK without requiring employer sponsorship?',
    'Do you have the right to work in London throughout the internship period, without sponsorship?',
    'Are you able to work in the UK without any form of sponsorship?',
    'Please confirm that you will not need visa sponsorship.',
  ])
    assert.equal(ask(p, q).text, 'No', q);
  assert.equal(ask(p, 'Are you currently authorised to work in the UK without visa sponsorship?').text, undefined);
  p.job.sponsorship = 'No';
  assert.equal(ask(p, 'Are you currently authorised to work in the UK without visa sponsorship?').text, 'Yes');
  assert.equal(ask(p, 'Are you authorised to work in the US without visa sponsorship?').text, 'No');
});

test('contradictory status options cannot fall back to the first Yes or send an incompatible guess to AI', () => {
  const p = makeProfile();
  const q = 'Do you have the right to work in the UK?';
  for (const kind of ['radio', 'select', 'checkboxes']) {
    for (const pair of [
      ['Yes, I do not need sponsorship', 'No, I am not authorised to work in the UK'],
      ['Yes, I can work without sponsorship', 'No'],
      ['Yes, I do not require sponsorship now or in the future', 'No, I do not have work authorisation'],
    ])
      for (const options of [pair, pair.slice().reverse()]) {
        const r = ask(p, q, options, kind);
        assert.equal(r.type, 'job.authorized');
        assert.equal(r.action, 'nomatch', options.join(' | '));
        assert.ok(!r.ai);
      }
    const exact = 'Yes, I will require sponsorship';
    for (const options of [
      ['Yes, I do not require sponsorship', exact, 'No'],
      [exact, 'No', 'Yes, I do not require sponsorship'],
    ])
      assert.equal(ask(p, q, options, kind).text, exact);
  }
});

test('a blank sponsorship answer supports neither an explicit requirement nor an exemption', () => {
  const p = makeProfile();
  const q = 'Do you have the right to work in the UK?';
  const statuses = ['No sponsorship required', 'I require sponsorship'];
  p.job.sponsorship = '';
  assert.equal(ask(p, q, statuses).action, 'nomatch');
  assert.equal(ask(p, q, ['Yes, I can work without sponsorship', 'No']).action, 'nomatch');
  assert.equal(ask(p, q, ['Yes', 'Yes, I will need sponsorship', 'No']).text, 'Yes');
  p.job.sponsorship = 'No';
  assert.equal(ask(p, q, statuses).text, statuses[0]);
  p.job.sponsorship = 'Yes';
  assert.equal(ask(p, q, statuses).text, statuses[1]);
});

test('a fixed start is tested to the day even if the applicant can attend most of the placement', () => {
  const p = makeProfile();
  const q = 'Work Term Availability';
  for (const [tooEarly, possible] of [
    ['Start 1 May, end 30 August 2027', 'Start 2 July, end 30 September 2027'],
    ['27 June - 20 August 2027', '28 June - 24 September 2027'],
    ['June 27 to August 20, 2027', 'June 28 to September 24, 2027'],
    ['2027-06-27 to 2027-08-30', '2027-06-28 to 2027-09-30'],
    ['01/05/2027 to 30/08/2027', '01/07/2027 to 30/09/2027'],
    ['06/27/2027 to 08/20/2027', '06/28/2027 to 09/24/2027'],
  ])
    for (const kind of ['select', 'checkboxes']) {
      for (const options of [
        [tooEarly, possible],
        [possible, tooEarly],
      ])
        assert.equal(ask(p, q, options, kind).text, possible, options.join(' | '));
      const r = ask(p, q, [tooEarly], kind);
      assert.equal(r.action, 'nomatch', tooEarly);
      assert.ok(!r.ai);
    }
  assert.equal(ask(p, q, ['01/05/2027', '01/07/2027'], 'select').action, 'nomatch');
  assert.equal(ask(p, q, ['Spring 2027', 'Summer 2027'], 'select').text, 'Summer 2027');
});

test('ISO and named date ranges compare the first calendar day, even when the dash is normalised away', () => {
  const p = makeProfile();
  for (const day of [1, 10, 27, 28, 29, 30]) {
    const dd = String(day).padStart(2, '0');
    const expected = day < 28 ? 'No' : 'Yes';
    for (const q of [
      'Are you available to start on 2027-06-' + dd + '?',
      'Are you available from 2027-06-' + dd + ' to 2027-09-01?',
      'Are you available from ' + dd + ' June – August 28 2027?',
      'Are you available from June ' + dd + ' to September 28, 2027?',
    ])
      assert.equal(ask(p, q).text, expected, q);
  }
});

test('an office preference cannot confirm an incompatible start or returning to university', () => {
  const p = makeProfile();
  const q = 'Are you able to work in our London office 5 days a week starting 1 May 2027?';
  assert.equal(ask(p, q).text, 'No');
  assert.equal(ask(p, 'Are you willing to work in person from 1 May to 31 August 2027?').text, 'No');
  assert.equal(
    ask(p, 'Are you able to work onsite full-time throughout the summer and return to school?').text,
    undefined,
  );
  p.job.startDate = '2027-05-01';
  assert.equal(ask(p, q).text, 'Yes');
  p.job.onsite = 'No';
  assert.equal(ask(p, q).text, 'No');
});

test('the applicant controls database retention, mailing lists and messages about other jobs', () => {
  const p = makeProfile();
  for (const label of [
    'I agree to join the candidate mailing list',
    'I consent to be contacted by email about other job openings',
    'Please retain my CV for future hiring',
    'I agree to receive information about new career opportunities',
    'I agree to the privacy policy and contact about future recruitment',
  ])
    for (const kind of ['checkbox', 'radio', 'select']) {
      const r = ask(p, label, kind === 'checkbox' ? [] : ['Yes', 'No'], kind);
      assert.equal(r.action, 'leave', label);
      assert.ok(!r.ai);
    }
  const mixed = ask(
    p,
    'I consent to the following',
    ['I agree to the privacy policy', 'I agree to join the candidate mailing list'],
    'checkboxes',
  );
  assert.deepEqual(mixed.picked, [0]);
});

test('other offices exclude the actual preferred office and respect a stated maximum after matching', () => {
  const p = makeProfile();
  const first = desc('What is your preferred work location?', {
    kind: 'select',
    options: opts('New York', 'London', 'Paris'),
  });
  const extra = desc("From the cities above, are there any other IMC locations you'd consider? Select up to 2.", {
    kind: 'checkboxes',
    options: opts('Boston', 'London', 'Paris', 'New York'),
  });
  assert.equal(page(p, first, extra)[1].text, 'New York | Paris');
  const { results, context } = matcher.plan([first, extra], p);
  const edited = decide.field(extra, results[1], p, context, { followed: 'New York' });
  assert.deepEqual(decide.picks(extra, edited.value), [1, 2]);
  const fewer = { ...extra, options: opts('London', 'Boston', 'Paris') };
  assert.equal(page(p, first, fewer)[1].text, 'Paris | Boston');
  assert.equal(page(p, { ...first, formIndex: 1 }, { ...extra, formIndex: 2 })[1].part, null);
  p.job.locations = 'London';
  assert.equal(page(p, first, extra)[1].action, 'skip');
});

test('a specific job board in brackets is different from a generic board with examples', () => {
  const p = makeProfile();
  p.job.referralSource = 'Trackr';
  const choices = ['LinkedIn', 'Indeed', 'ZipRecruiter', 'LocalBoard', 'other'].map(
    (site) => 'Searching a job board (' + site + ')',
  );
  const hear = (choices) => ask(p, 'How did you hear about us?', choices, 'select').text;
  assert.equal(hear(choices), 'Searching a job board (other)');
  assert.equal(hear(choices.toReversed()), 'Searching a job board (other)');
  assert.equal(hear(choices.slice(0, -1)), undefined);
  assert.equal(hear(['Job Board (Indeed, LinkedIn, etc.)', 'Other']), 'Job Board (Indeed, LinkedIn, etc.)');
  p.job.referralSource = 'ZipRecruiter';
  assert.equal(hear(choices), 'Searching a job board (ZipRecruiter)');
});

test('no disabled acknowledgement, even beside a second enabled copy with the same wording', () => {
  const p = makeProfile();
  const field = desc('Privacy Policy', {
    kind: 'checkboxes',
    options: [
      { text: 'Acknowledge', value: 'old', disabled: true },
      { text: 'Acknowledge', value: 'new' },
    ],
  });
  assert.deepEqual(page(p, field)[0].picked, [1]);
  field.options[1].disabled = true;
  assert.notEqual(page(p, field)[0].action, 'fill');
});

test('survey stress replay checks the same question five ways without changing the report', async () => {
  const { stress } = await import('../live/stress.mjs');
  const questions = [
    desc('How did you hear about us?', {
      kind: 'select',
      options: opts('Searching a job board (ZipRecruiter)', 'Searching a job board (other)'),
    }),
    desc('Privacy Policy', { kind: 'checkboxes', required: true, options: opts('Acknowledge') }),
  ];
  const saved = structuredClone(questions);
  assert.deepEqual(stress([{ questions }, {}]), {
    forms: 1,
    fields: 2,
    lists: 2,
    checks: 10,
    baseline: {
      recognised: 2,
      filled: 2,
      uploads: 0,
      required: 1,
      requiredRecognised: 1,
      requiredCovered: 1,
      eligibleForDraft: 0,
    },
    byBoard: {
      unknown: {
        forms: 1,
        withRequirements: 1,
        allRequiredCovered: 1,
        onlyDraftsLeft: 0,
        requiresManual: 0,
        required: 1,
        covered: 1,
        draftEligible: 0,
        manual: 0,
      },
    },
    differences: [],
  });
  const extra = stress([{ questions }], { shuffles: 8 });
  assert.equal(extra.checks, 26);
  assert.deepEqual(extra.differences, []);
  assert.deepEqual(extra, stress([{ questions }], { shuffles: 8 }));
  assert.throws(() => stress([], { shuffles: -1 }), /whole number/);
  assert.deepEqual(questions, saved);
});

test('coverage counts empty, partial and fully answered required sets separately, even without any dropdowns', async () => {
  const { stress } = await import('../live/stress.mjs');
  const known = desc('First name', { required: true });
  const unknown = desc('Upload an academic transcript', { kind: 'file', inputType: 'file', required: true });
  const report = stress([
    { ats: 'Example', questions: [known, unknown] },
    { ats: 'example', questions: [known] },
    { ats: 'example', questions: [desc('Last name')] },
    { ats: 'example', questions: [] },
  ]);
  assert.equal(report.baseline.requiredRecognised, 3);
  assert.equal(report.baseline.requiredCovered, 2);
  assert.deepEqual(report.byBoard.example, {
    forms: 3,
    withRequirements: 2,
    allRequiredCovered: 1,
    onlyDraftsLeft: 0,
    requiresManual: 1,
    required: 3,
    covered: 2,
    draftEligible: 0,
    manual: 1,
  });
});
