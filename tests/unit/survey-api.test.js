'use strict';
// Offline replay of the same descriptors the public board readers return.
const test = require('node:test');
const assert = require('node:assert/strict');
const { desc, opts } = require('./helpers');

async function replay(questions, settings = {}, edit = () => {}) {
  const { loadEngine, simulate, leftovers } = await import('../live/survey-api.mjs');
  const { SURVEY_PROFILE } = await import('../live/profile.mjs');
  const JTF = loadEngine();
  const profile = JTF.fields.upgradeProfile(structuredClone(SURVEY_PROFILE));
  edit(profile);
  const results = simulate(JTF, questions, profile, { today: new Date(2026, 9, 2), ...settings });
  return { results, items: leftovers(JTF, { questions, results }) };
}

test('survey: other locations exclude the selected office, even when the first choice was disabled', async () => {
  const first = desc('What is your preferred work location?', { kind: 'select', options: opts('London', 'New York') });
  const extra = desc("From the cities above, are there any other IMC locations you'd consider? Select up to 2.", {
    kind: 'checkboxes',
    options: opts('New York', 'London', 'Paris'),
  });
  const initial = await replay([first, extra]);
  assert.deepEqual(
    initial.results.map((r) => r.answer),
    ['London', 'New York'],
  );
  assert.deepEqual(initial.items, []);
  first.options[0].disabled = true;
  const changed = await replay([first, extra]);
  assert.deepEqual(
    changed.results.map((r) => r.answer),
    ['New York', 'London'],
  );
});

test('survey: multiple selections, file slots and acknowledgements retain the survey report format', async () => {
  const questions = [
    desc('Which research topics are you interested in?', {
      kind: 'select',
      multiple: true,
      options: opts('Calculus', 'Optimisation', 'Numerical methods'),
    }),
    desc('Resume', { kind: 'file' }),
    desc('Privacy Policy', { kind: 'checkbox' }),
    desc('Email me with news and offers', { kind: 'checkbox' }),
  ];
  const { results, items } = await replay(questions, { consents: true }, (p) => {
    p.customAnswers = [{ id: 'x', question: 'which research topics', answer: 'Numerical methods, Optimisation' }];
  });
  assert.deepEqual(results, [
    { outcome: 'filled', type: 'custom', answer: 'Numerical methods; Optimisation' },
    { outcome: 'file', type: 'file.resume' },
    { outcome: 'filled', type: 'consent', answer: 'ticked' },
    { outcome: 'skipped', type: 'optIn' },
  ]);
  assert.deepEqual(items, []);
  assert.equal((await replay(questions)).results[2].outcome, 'consent');
  questions[2].options = [{ text: 'Acknowledge', value: 'old', disabled: true }];
  assert.equal((await replay(questions, { consents: true })).results[2].outcome, 'skipped');
});

test('survey: a blank need not be eligible for a draft, and a human-only prompt never becomes context', async () => {
  const questions = [
    desc('Do you require sponsorship?', { kind: 'radio', options: opts('Yes', 'No') }),
    desc('If yes, please provide the applicable deadline or timeline.'),
    desc('Expected salary'),
    desc('What is your National Insurance number?'),
    desc('Is there any medical information we should know?'),
    desc(
      { label: 'Describe a team project.', describedby: 'Do not use AI to answer this question.' },
      { kind: 'textarea' },
    ),
    desc('Why do you want to join our company?', { kind: 'textarea' }),
  ];
  const { results, items } = await replay(questions);
  assert.equal(results[0].answer, 'No');
  assert.equal(results[2].outcome, 'missing');
  assert.deepEqual(
    items.map((it) => it.id),
    ['6'],
  );
  assert.equal(items[0].follows, null);
  const guided = await replay(questions, { guidance: 'Nothing to declare.' });
  assert.deepEqual(
    guided.items.map((it) => it.id),
    ['4', '6'],
  );
});

test('survey: draft choices exclude disabled options and only include safe guesses from the rules', async () => {
  const questions = [
    desc('How did you hear about us?', { kind: 'select', options: opts('LinkedIn', 'Indeed') }),
    desc('Country of residence', { kind: 'select', options: opts('Spain', 'Italy', 'Rest of the world') }),
    desc(
      { question: 'Which desk interests you most?', preamble: 'Pick one or more.' },
      {
        kind: 'select',
        options: opts('Select one', 'Retired', 'Seat A', 'Seat B'),
        multiple: true,
        required: true,
      },
    ),
  ];
  questions[2].options[1].disabled = true;
  const { items } = await replay(questions);
  // Where Trackr isn't listed the source is the person's to pick, never the AI's (OCU Group got "LinkedIn").
  assert.equal(items.length, 2);
  assert.equal(items[0].guess, null);
  assert.deepEqual(items[1].options, ['Seat A', 'Seat B']);
  assert.ok(items[1].multiple && items[1].required);
  assert.equal(items[1].context, 'Pick one or more.');
});

test('survey: private answers never accompany the next question, even when the profile filled them', async () => {
  const answers = [
    desc('Gender', { kind: 'select', options: opts('Female', 'Male') }),
    desc('Date of birth', { kind: 'date' }),
    desc('Email address', { kind: 'email' }),
    desc('Employer phone number'),
    desc('Reason for leaving'),
    desc('Do you require sponsorship?', { kind: 'radio', options: opts('Yes', 'No') }),
  ];
  const questions = answers.flatMap((d) => [d, desc('Why do you want to join us?', { kind: 'textarea' })]);
  const { results, items } = await replay(questions, {}, (p) => {
    p.experience[0].employerPhone = '+44 5000 8000';
    p.experience[0].reasonForLeaving = 'Private reasons';
  });
  assert.ok(answers.every((_, i) => results[2 * i].answer));
  assert.deepEqual(
    items.map((it) => it.follows.answer),
    ['', '', '', '', '', 'No'],
  );
});
