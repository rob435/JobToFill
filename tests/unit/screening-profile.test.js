'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');
const { fields, decide } = load();
require('../../extension/lib/redact.js');

const ask = (p, q, kind = 'text', options = null, extra = {}) =>
  decide.page([desc(q, { kind, options, ...extra })], p, { context: { jobContext: true } })[0];
const duration = (lang) => 'How much experience in ' + lang + ' programming language do you have?';
const bands = ['<3 months', '3-5 months', '6–9 months', '10 months +'];

test('programming experience preserves punctuation, boundaries and explicit zeroes across forms', () => {
  const p = fields.createProfile();
  p.job.yearsExperience = '10';
  p.skills = 'Python, Java, C, C++, C#, JavaScript';
  p.job.languageMonths = 'C: 0\nC++: 3\nC#: 6\nJava: 10\nJavaScript: 5 months\nRust: 9';
  for (const [lang, band] of [
    ['C', 0],
    ['C++', 1],
    ['C#', 2],
    ['Java', 3],
    ['JavaScript (JS)', 1],
    ['Rust', 2],
  ]) {
    for (const order of [bands, bands.slice().reverse()]) {
      assert.equal(ask(p, duration(lang), 'select', opts(...order)).text, bands[band], lang);
    }
  }
  assert.equal(ask(p, 'How many months of experience do you have with C++?', 'number').text, '3');
  assert.equal(ask(p, duration('C++'), 'number').text, undefined);
  assert.equal(ask(p, duration('Python'), 'select', opts(...bands)).text, undefined);
  assert.equal(ask(p, duration('Python'), 'select', opts(...bands)).ai, undefined);
  assert.equal(ask(p, duration('C'), 'radio', opts('No experience', '1 to 4 months')).text, 'No experience');
});

test('a missing, disabled, contradictory or ambiguous month band is left for review', () => {
  const p = fields.createProfile();
  p.job.languageMonths = 'C++: 7\nJavaScript: 6\nJS: 7\nC#: -4';
  const disabled = opts(...bands);
  disabled[2].disabled = true;
  for (const choices of [
    disabled,
    opts('6 to 8 months', '7+ months'),
    opts('6 to 9 years'),
    opts('6–9 months', '6–9 months'),
  ]) {
    assert.equal(ask(p, duration('C++'), 'select', choices).text, undefined);
  }
  for (const lang of ['JavaScript', 'C#', 'C', 'C++ and Java'])
    assert.equal(ask(p, duration(lang), 'radio', opts(...bands)).text, undefined);
});

test('an alternate email and hometown stay distinct even when a form supplies generic autocomplete hints', () => {
  const p = fields.createProfile();
  p.contact.email = 'main@example.org';
  p.address.city = 'York';
  const email = (q = 'Alternate email address') => ask(p, q, 'email', null, { autocomplete: 'email' }).text;
  const hometown = () => ask(p, 'Where is your hometown?', 'text', null, { autocomplete: 'address-level2' }).text;
  assert.equal(email(), undefined);
  assert.equal(hometown(), undefined);
  for (const invalid of ['MAIN@example.org', 'incorrect']) {
    p.contact.alternateEmail = invalid;
    assert.equal(email(), undefined);
  }
  p.contact.alternateEmail = 'spare@example.org';
  p.personal.hometown = 'Dundee';
  assert.equal(email(), p.contact.alternateEmail);
  assert.equal(hometown(), p.personal.hometown);
  assert.equal(email('Email'), p.contact.email);
  assert.equal(email('Other e-mail address'), p.contact.alternateEmail);
  for (const section of ['Supervisor', 'Employer Details', 'Friend', 'Colleague']) {
    assert.equal(email({ label: 'Alternate email address', section }), undefined);
    assert.equal(
      ask(p, { label: 'Hometown', section }, 'text', null, { autocomplete: 'address-level2' }).text,
      undefined,
    );
  }
  assert.equal(email({ label: 'Alternate email address', section: 'References' }), undefined);
  assert.equal(email({ label: 'Secondary email', section: 'Emergency contact' }), undefined);
});

test('a short box or a different unit must not silently change contact details or experience', () => {
  const p = fields.createProfile();
  p.contact.alternateEmail = 'someone@example.com';
  p.job.languageMonths = 'C++: 124';
  assert.equal(ask(p, 'Alternate email', 'email', null, { maxLength: 8 }).text, undefined);
  assert.equal(
    ask(p, 'How many months of experience do you have with C++?', 'text', null, { maxLength: 2 }).text,
    undefined,
  );
  assert.equal(ask(p, duration('C++'), 'text', null, { placeholderRaw: 'Years' }).text, undefined);
  assert.equal(ask(p, { label: duration('C++'), describedby: 'Enter the number of years.' }).text, undefined);
});

test('preferred departments follow the applicant’s order with exact choices and an explicit select-all', () => {
  const p = fields.createProfile();
  p.job.departments = 'Design, Research, Data, Operations';
  const teams = opts('Research Operations', 'Operations', 'Data', 'Design');
  teams[3].disabled = true;
  for (const options of [teams, teams.slice().reverse()]) {
    const ranked = (rank) =>
      'Which type of engineering work are you most excited to do at Acme? Select your ' + rank + ' choice.';
    assert.equal(ask(p, ranked('first'), 'select', options).text, 'Data');
    const paired = ['first', 'second'].map((rank) => desc(ranked(rank), { kind: 'select', options }));
    assert.deepEqual(
      decide.page(paired, p).map((r) => r.text),
      ['Data', 'Operations'],
    );
    assert.equal(ask(p, ranked('second'), 'select', opts('Data')).text, undefined);
    assert.equal(ask(p, 'Which department are you most interested in?', 'checkboxes', options).text, 'Data');
    assert.equal(
      ask(p, 'In which department(s) are you interested in interning (select all that apply)?', 'checkboxes', options)
        .text,
      'Data | Operations',
    );
  }
  assert.equal(ask(p, 'Preferred department').text, 'Design');
  assert.equal(
    ask(p, 'Which department are you most interested in?', 'select', opts('Research Operations')).text,
    undefined,
  );
});

test('the second department excludes the actual first choice even on menus offering different teams', () => {
  const p = fields.createProfile();
  p.job.departments = 'Data, Design, Backend';
  const box = (rank, options, formIndex = 0) =>
    desc('Which type of engineering work are you most excited to do? Select your ' + rank + ' choice.', {
      kind: 'select',
      options,
      formIndex,
    });
  const all = opts('Design', 'Data', 'Backend');
  const subset = opts('Backend', 'Design');
  const pair = (first, second, form = 0) =>
    decide.page([box('first', first), box('second', second, form)], p).map((r) => r.text);
  assert.deepEqual(pair(all, subset), ['Data', 'Design']);
  assert.deepEqual(pair(subset, all), ['Design', 'Data']);
  assert.deepEqual(pair(all, opts('Data')), ['Data', undefined]);
  assert.deepEqual(pair(all, all, 1), ['Data', undefined]);
  assert.deepEqual(pair(opts('Support'), all), [undefined, undefined]);
});

test('the interview language and strongest language are independent preferences', () => {
  const p = fields.createProfile();
  const strong = 'What is your strongest coding language?';
  const interview = 'Preferred programming language for interviews?';
  p.skills = 'C++, Java, C#, SQL';
  assert.equal(ask(p, strong).text, undefined);
  p.job.strongestLanguage = 'C++';
  assert.equal(ask(p, interview).text, undefined);
  p.job.interviewLanguage = 'C#';
  const languages = opts('C#', 'C++', 'C');
  assert.equal(ask(p, strong, 'radio', languages).text, 'C++');
  assert.equal(ask(p, interview, 'select', languages).text, 'C#');
  assert.equal(ask(p, interview, 'radio', opts('C', 'C++')).text, undefined);
  assert.equal(ask(p, strong, 'radio', opts('C#', 'C')).text, undefined);
});

test('saved writing is used verbatim for a matching question and respects limits and instructions', () => {
  const p = fields.createProfile();
  const label = 'Please provide a brief summary of your top two academic or professional achievements.';
  p.job.achievements = 'I built a booking system. I led a team of four.';
  assert.equal(ask(p, label, 'textarea').text, p.job.achievements);
  assert.equal(ask(p, label, 'textarea', null, { maxLength: 10 }).text, undefined);
  assert.equal(ask(p, { label, describedby: 'Do not use AI.' }, 'textarea').text, undefined);
  assert.equal(ask(p, 'What were your top two achievements in your last role?', 'textarea').text, undefined);
});

test('preferences do not answer current salary or commit to extra working conditions', () => {
  const p = fields.createProfile();
  const weekends = 'Are you willing and able to work nights and weekends?';
  assert.equal(ask(p, weekends, 'radio', opts('Yes', 'No')).text, undefined);
  Object.assign(p.job, {
    salary: 'Negotiable',
    nightsWeekends: 'Yes',
    placementType: 'Summer',
    employmentType: 'Full-time',
  });
  assert.equal(ask(p, 'Expected salary').text, 'Negotiable');
  assert.equal(ask(p, 'What are your current salary and compensation expectations?').text, undefined);
  assert.equal(ask(p, weekends, 'radio', opts('Yes, including holidays', 'No')).text, undefined);
  assert.equal(ask(p, weekends, 'radio', opts('Yes', 'No')).text, 'Yes');
  assert.equal(
    ask(p, 'Desired employment', 'select', opts('Full-time or Internship', 'Not full-time')).text,
    undefined,
  );
  assert.equal(ask(p, 'Preferred placement type', 'select', opts('Autumn', 'Summer or winter')).text, undefined);
  assert.equal(ask(p, 'Preferred placement type', 'select', opts('Autumn', 'Summer')).text, 'Summer');
});

test('saved screening details stay out of bug report snapshots', () => {
  const p = fields.createProfile();
  p.personal.hometown = 'Chester';
  p.contact.alternateEmail = 'secondary@example.com';
  p.job.achievements = 'I led the weekly reading programme. I created a campus newsletter.';
  p.job.experienceNotes = 'I completed a summer internship in a museum.';
  const r = globalThis.JTF.redact.redactor(p);
  for (const value of [p.personal.hometown, p.contact.alternateEmail, p.job.achievements, p.job.experienceNotes])
    assert.ok(!r.text(value).includes(value), value);
});

test('prepared replay is opt-in, reuses one profile on separate forms and keeps all required questions', async () => {
  const { stress } = await import('../live/stress.mjs');
  const { SURVEY_PROFILE } = await import('../live/profile.mjs');
  const original = structuredClone(SURVEY_PROFILE);
  const box = (q, kind = 'text', options = null) => desc(q, { kind, options, required: true });
  const forms = [
    { ats: 'sample', questions: [box('First name'), box('Your hometown'), box('Transcript', 'file')] },
    {
      ats: 'sample',
      questions: [
        box('Your hometown'),
        box('How many months of experience do you have with Python?', 'select', opts('12+ months', '1 to 11 months')),
      ],
    },
  ];
  const before = stress(forms);
  const prepared = stress(forms, { prepared: true });
  const files = stress(forms, { prepared: true, withFiles: true });
  for (const result of [before, prepared, files]) {
    assert.equal(result.forms, 2);
    assert.equal(result.baseline.required, 5);
    assert.deepEqual(result.differences, []);
  }
  assert.equal(before.baseline.requiredCovered, 1);
  assert.equal(prepared.baseline.requiredCovered, 4);
  assert.equal(files.baseline.requiredCovered, 5);
  assert.throws(() => stress(forms, { withFiles: true }), /requires --prepared/);
  assert.deepEqual(SURVEY_PROFILE, original);
  assert.deepEqual(stress(forms), before);
});
