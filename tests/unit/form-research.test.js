// Regression cases from public 2027 application forms. No network access or real applicant data.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');
const { fields, decide } = load();

function profile() {
  const p = fields.createProfile();
  Object.assign(p.personal, { firstName: 'Alex', lastName: 'Quinn' });
  Object.assign(p.address, { city: 'London', country: 'United Kingdom' });
  Object.assign(p.job, {
    startDate: '2027-06-28',
    locations: 'London, New York, Paris',
    onsite: 'Yes',
    relocate: 'Yes',
    referralSource: 'Trackr',
    yearsExperience: '3',
  });
  p.education = [
    {
      degree: 'BSc',
      school: 'University College London',
      field: 'Economics',
      location: 'London, UK',
      startDate: '2024-09',
      endDate: '2027-06',
    },
  ];
  p.skills = 'Python, C#, C++, JavaScript, pandas';
  p.contact.phone = '+44 7700 900123';
  return p;
}

const page = (p, ...ds) =>
  decide.page(ds, p, { context: { today: new Date(2026, 9, 2), jobContext: true }, consents: true });
const ask = (p, q, kind = 'text', options) => page(p, desc(q, { kind, options }))[0];
const yesNo = (p, q) => ask(p, q, 'radio', opts('Yes', 'No'));

test('adjacent surname and dial code fields disambiguate short labels within one form', () => {
  const p = profile();
  const prefix = desc('Prefix *', { kind: 'combo', options: opts('Afghanistan +93', 'United Kingdom +44') });
  const phone = desc('Phone *', { inputType: 'number' });
  const entries = page(p, desc('Name'), desc('Surname/s *'), prefix, phone, desc('Available since *'));
  assert.deepEqual(
    entries.map((r) => r.text),
    ['Alex', 'Quinn', 'United Kingdom +44', '7700900123', '28 June 2027'],
  );
  assert.equal(entries[3].part, 'national');
  assert.equal(ask(p, 'Name / Surname').text, 'Alex Quinn');
  assert.equal(page(p, desc('Name', { formIndex: 0 }), desc('Surname', { formIndex: 1 }))[0].type, 'name.full');
  assert.equal(page(p, prefix)[0].type, 'name.prefix');
  assert.equal(page(p, { ...prefix, options: opts('Mr', 'Ms') }, phone)[0].type, 'name.prefix');
  assert.equal(page(p, { ...prefix, formIndex: 1 }, { ...phone, formIndex: 2 })[0].type, 'name.prefix');
});

test('talent pools and future marketing remain manual even with consent filling enabled', () => {
  for (const label of [
    "I want to be included in the company's database and be contacted for other opportunities",
    'Future Consideration',
    'Keep me updated about future opportunities at Acme Capital',
    'Send me job alerts and marketing emails',
    'Notify me about future openings',
    'Job alerts',
    'Join our talent pool',
  ]) {
    const r = ask(profile(), label, 'checkbox');
    assert.equal(r.type, 'optIn');
    assert.equal(r.action, 'leave');
    assert.ok(!r.ai);
  }
});

test('school questions that mention graduation select the named school, or a genuine catch-all', () => {
  const p = profile();
  const q = 'What university are you currently studying at or have most recently graduated from?';
  const schools = opts('OTHER (non-UK university)', 'UCL (University College London)', 'Other');
  assert.deepEqual(ask(p, q, 'checkboxes', schools).picked, [1]);
  assert.deepEqual(
    ask(p, 'Which College or University are you currently enrolled in or have you graduated from?', 'select', schools)
      .picked,
    [1],
  );
  p.education[0].school = 'University of Manchester';
  assert.deepEqual(ask(p, q, 'checkboxes', schools).picked, [2]);
  assert.equal(ask(p, q, 'select', schools.slice(0, 2)).action, 'nomatch');
  assert.equal(ask(p, q, 'combobox', schools).action, 'nomatch');
});

test('a referral source cannot default to a particular type of other event', () => {
  const p = profile();
  const q = 'How did you hear about this job?';
  const sources = opts('Other conferences or events', 'Other (none of the above)');
  assert.deepEqual(ask(p, q, 'select', sources).picked, [1]);
  assert.equal(ask(p, q, 'select', sources.slice(0, 1)).action, 'nomatch');
  assert.equal(ask(p, 'Where did you see this job?').text, 'Trackr');
  assert.notEqual(ask(p, 'Where did you see our branded vehicle?').type, 'job.referralSource');
});

test('school dates, degree-specific completions and location use the correct education fields', () => {
  const p = profile();
  assert.equal(ask(p, 'Start Date at Current School:', 'select', opts('Fall 2024', 'Summer 2027')).text, 'Fall 2024');
  assert.equal(ask(p, 'Location of Institution (City, State, Country)').text, 'London, UK');
  assert.equal(ask(p, 'School Minor:', 'textarea').type, 'edu.minor');
  const end = () => page(p, desc('School'), desc('Attendence End Date (MM/YYYY or "Present" if still enrolled)'))[1];
  assert.equal(end().text, 'Present');
  p.education[0].endDate = '2025-06';
  assert.equal(end().text, '06/2025');
  assert.equal(ask(p, 'When do you complete your PhD?').text, undefined);
  p.education[0].degree = 'PhD';
  assert.match(ask(p, 'When do you complete your PhD?').text, /2025/);
});

test('a location text box can ask for the country instead of, or alongside, the state', () => {
  const p = profile();
  p.address.state = 'Greater London';
  const q =
    'Please confirm (in English) your current City / State and Country in English, in the following format : London, England / New York, USA / Boston, USA / Paris, France / Zurich, Switzerland etc.';
  assert.equal(ask(p, q).text, 'London, England');
  assert.equal(ask(p, 'Location (City, Country)').text, 'London, United Kingdom');
  assert.equal(ask(p, 'Current city and country of residence', 'textarea').text, 'London, United Kingdom');
  assert.equal(ask(p, 'City, State and Country').text, 'London, Greater London, United Kingdom');
  assert.equal(ask(p, 'Location').text, 'London, United Kingdom');
  assert.equal(ask(p, 'Current city').text, 'London');
  assert.equal(ask(p, 'Location (City, State)').text, 'London, Greater London');
  assert.equal(ask(p, 'Location (City, Country)', 'combobox').text, 'London, United Kingdom');
  assert.equal(ask(p, 'Location (City, Country)', 'select', opts('London, Canada', 'London, UK')).text, 'London, UK');
  Object.assign(p.address, { city: 'Glasgow', state: 'Glasgow City' });
  assert.equal(ask(p, q).text, 'Glasgow, Scotland');
  Object.assign(p.address, { city: 'Boston', state: 'MA', country: 'United States' });
  assert.equal(ask(p, q).text, 'Boston, USA');
  assert.equal(ask(p, 'Location (City, State, Country)').text, 'Boston, MA, United States');
});

test('a future degree cannot determine where you currently study or promise a return to study', () => {
  const p = profile();
  const q = 'Are you currently studying in the USA?';
  assert.equal(yesNo(p, q).text, 'No');
  p.education.unshift({
    degree: 'MSc',
    school: 'MIT',
    location: 'Boston, USA',
    startDate: '2027-09',
    endDate: '2028-06',
  });
  assert.equal(yesNo(p, q).text, 'No');
  assert.equal(
    yesNo(
      p,
      'Are you currently enrolled in a university or program and will return to the program upon completion of internship?',
    ).text,
    undefined,
  );
  p.education.pop();
  assert.equal(yesNo(p, q).text, undefined);
  assert.notEqual(yesNo(p, 'Are you currently enrolled at a university?').text, 'Yes');
});

test('undergraduate year and course length must match the same alternative', () => {
  const p = profile();
  const q = 'Are you in your 1st year of a 3-year degree or your 2nd year of a 4-year degree?';
  const standing = 'Are you currently a Freshman or Sophomore in an undergraduate program?';
  assert.equal(yesNo(p, q).text, 'No');
  assert.equal(yesNo(p, standing).text, 'No');
  Object.assign(p.education[0], { startDate: '2025-09', endDate: '2029-06' });
  assert.equal(yesNo(p, q).text, 'Yes');
  assert.equal(yesNo(p, standing).text, 'Yes');
  p.education[0].endDate = '2028-06';
  assert.equal(yesNo(p, q).text, 'No');
  p.education[0].degree = 'MSc';
  assert.equal(yesNo(p, standing).text, 'No');
});

test('office questions use home, on-site and relocation answers, independently of location preferences', () => {
  const p = profile();
  const office = 'Are you able to work in our London office 3–5 days a week?';
  assert.equal(yesNo(p, 'Are you based out of the greater London area?').text, 'Yes');
  assert.equal(yesNo(p, office).text, 'Yes');
  p.job.onsite = '';
  assert.equal(yesNo(p, office).text, undefined);
  p.job.onsite = 'No';
  assert.equal(yesNo(p, office).text, 'No');
  assert.equal(ask(p, 'Third choice of location').text, 'Paris');
  assert.equal(ask(p, 'Fourth choice of location').text, undefined);
  assert.deepEqual(
    ask(p, 'What location are you applying for?', 'checkboxes', opts('London', 'New York', 'Rome')).picked,
    [0, 1],
  );
});

test('willingness to relocate alone does not establish residence, timing or funding', () => {
  const p = profile();
  const q =
    'This program is based in Edinburgh and relocation assistance will not be offered. Are you able to work on-site in Edinburgh for the full duration of the internship program?';
  const answers = opts(
    'Yes, I already live in or near Edinburgh',
    'Yes, I will arrange my own relocation to Edinburgh for the full internship',
    'No, I am unable to work on-site in Edinburgh',
  );
  assert.equal(ask(p, q, 'checkboxes', answers).action, 'nomatch');
  assert.equal(
    ask(
      p,
      'Are you currently based in the SF Bay Area, or ready to relocate?',
      'radio',
      opts(
        "Yes, I'm in SF / Bay Area",
        'Yes - I can relocate within 30 days',
        'Yes - I can relocate within 1–2 months',
        'No',
      ),
    ).action,
    'nomatch',
  );
  p.address.city = 'Edinburgh';
  p.job.relocate = 'No';
  assert.deepEqual(ask(p, q, 'checkboxes', answers).picked, [0]);
  assert.equal(yesNo(p, 'Are you currently based in Edinburgh or willing to relocate?').text, 'Yes');
  assert.equal(yesNo(p, 'Are you willing to relocate?').text, 'No');
});

test('one affirmative option can still require an unsupported relocation promise', () => {
  const p = profile();
  const q = 'Are you willing to relocate?';
  assert.equal(yesNo(p, q).text, 'Yes');
  assert.equal(yesNo(p, 'Can you relocate at your own expense?').text, undefined);
  assert.equal(yesNo(p, 'Are you willing to relocate before beginning employment?').text, undefined);
  for (const option of [
    'Yes, I will arrange my own relocation',
    'Yes, within 1–2 months',
    'Yes, I already live in Edinburgh',
  ])
    assert.equal(ask(p, q, 'radio', opts(option, 'No')).action, 'nomatch', option);
});

test('the available internship term comes from the job start date', () => {
  assert.deepEqual(
    ask(
      profile(),
      'Which term(s) are you available to intern?',
      'checkboxes',
      opts('Spring (January - April 2027)', 'Summer (May - September 2027)'),
    ).picked,
    [1],
  );
});

test('technical lists keep distinct languages separate and reject partial skill matches', () => {
  const p = profile();
  const q = 'Which programming languages do you use?';
  assert.deepEqual(
    ask(p, q, 'checkboxes', opts('Python', 'C', 'C++', 'C#', 'Java', 'JavaScript')).picked,
    [0, 3, 2, 5],
  );
  assert.equal(ask(p, q, 'select', opts('Java', 'C', 'Rust')).action, 'nomatch');
  assert.deepEqual(
    ask(
      p,
      'Please indicate which of the following machine learning libraries you are proficient with (select all that apply)',
      'checkboxes',
      opts('pandas', 'scikit-learn', 'TensorFlow'),
    ).picked,
    [0],
  );
});

test('an exercise, preference or specific experience question cannot use an unrelated profile fact', () => {
  const p = profile();
  assert.notEqual(
    ask(p, 'Submit a code sample and explain your choice. Any programming language is accepted.', 'textarea').type,
    'skills',
  );
  assert.notEqual(
    ask(p, 'Which of the following programming languages would you prefer?', 'select', opts('Python', 'C++')).type,
    'skills',
  );
  assert.notEqual(
    ask(p, 'If you have a preferred department or discipline, please state it here.', 'textarea').type,
    'edu.field',
  );
  assert.notEqual(ask(p, 'How many years of experience do you have with SQL?').type, 'job.yearsExperience');
  assert.notEqual(ask(p, 'How many years have you lived in the UK?').type, 'job.yearsExperience');
  assert.equal(ask(p, 'How many years of professional experience do you have?').text, '3');
});

test('a clearance preamble does not answer a direct citizenship question', () => {
  const p = profile();
  const preamble =
    'This role requires a UK security clearance and background checks. These include holding British Citizenship and 5 years continuous UK residency.';
  const q = preamble + ' Are you a British Citizen?';
  for (const kind of ['radio', 'select', 'checkboxes']) {
    for (const [nationality, clearanceEligible, expected] of [
      ['British', 'No', 'Yes'],
      ['French', 'Yes', 'No'],
      ['', 'Yes', undefined],
    ]) {
      p.personal.nationality = nationality;
      p.job.clearanceEligible = clearanceEligible;
      const r = ask(p, q, kind, opts('Select...', 'No', 'Yes'));
      assert.equal(r.type, 'citizen');
      assert.equal(r.text, expected);
    }
  }
  p.personal.nationality = 'British';
  assert.equal(yesNo(p, preamble + ' Are you a French citizen?').text, 'No');
  p.job.clearanceEligible = 'Yes';
  assert.equal(yesNo(p, preamble + ' Are you a French citizen? (required)').text, 'No');
  assert.equal(yesNo(p, preamble).type, 'job.clearanceEligible');
  assert.notEqual(yesNo(p, 'Are you a dual citizen?').type, 'citizen');
});

test('acknowledgement settings cannot promise that someone will not be taking classes', () => {
  const p = profile();
  const q =
    'I acknowledge the full-time commitment, and I confirm that I will not be enrolled in academic courses during the internship period.';
  for (const kind of ['checkbox', 'checkboxes', 'select']) {
    const r = ask(p, q, kind, opts('Acknowledgement'));
    assert.equal(r.action, 'leave');
    assert.ok(!r.ai);
  }
  assert.equal(ask(p, 'I acknowledge the privacy notice', 'checkbox').action, 'fill');
});

test('a conditional N/A needs a preceding No in the same form and section', () => {
  const p = profile();
  const previous = desc('Have you ever been employed by D.A. Davidson Companies?', {
    kind: 'radio',
    options: opts('Yes', 'No'),
  });
  const year = desc('If yes, what was your last year of employment with the company? Type N/A if not applicable');
  for (const value of ['Yes', '', 'No']) {
    p.compliance.previouslyEmployed = value;
    const [, r] = page(p, previous, year);
    assert.equal(r.text, value === 'No' ? 'N/A' : undefined);
  }
  assert.equal(page(p, year)[0].text, undefined);
  assert.equal(page(p, previous, { ...year, formIndex: 2 })[1].text, undefined);
  const under = (d, section) => ({ ...d, signals: { ...d.signals, section } });
  assert.equal(page(p, under(previous, 'Employment'), under(year, 'Education'))[1].text, undefined);
  assert.equal(page(p, previous, desc('If yes, what was your last year of employment?'))[1].text, undefined);
});

test('standalone notice captions respect the acknowledgement setting and exclude personal declarations', () => {
  const p = profile();
  const box = (label, caption, required = true) => desc(label, { kind: 'checkbox', required, options: opts(caption) });
  const notice = 'Your application will be reviewed for one position at a time.';
  for (const caption of ['I Understand', 'Acknowledged', 'I have read this']) {
    const d = box(notice, caption);
    const [off] = decide.page([d], p);
    assert.equal(off.type, 'consent');
    assert.equal(off.action, 'consent');
    assert.ok(!off.ai);
    assert.deepEqual(page(p, d)[0].picked, [0]);
  }
  for (const d of [
    box(notice, 'Yes'),
    box('You have never been convicted of an offence.', 'Acknowledged'),
    box('You will not be enrolled in any academic courses during this internship.', 'Acknowledged'),
    box('Tick this box to join our email list.', 'Acknowledged'),
    box(notice, 'Acknowledged', false),
    box('Maryland applicants only. Employers may request additional documentation.', 'Acknowledged'),
    box('I will attend the induction in person.', 'I Understand'),
    box('Send me job alerts and marketing emails', 'I Understand'),
    box('Are you able to commute to this office?', 'I Understand'),
    desc('Join our talent pool', { kind: 'select', options: opts('I acknowledge') }),
  ])
    assert.notEqual(page(p, d)[0].action, 'fill', d.signals.label);
});

test('an acknowledgement cannot select marketing, a negative answer or a bare Yes beside a disabled No', () => {
  const p = profile();
  const prompt = 'I consent to the following';
  const marketing = 'I agree to receive job alerts';
  for (const kind of ['checkbox', 'checkboxes', 'radio', 'select']) {
    const r = ask(p, prompt, kind, opts(marketing));
    assert.notEqual(r.action, 'fill', kind);
    assert.ok(!r.ai);
    const options = opts('No', 'Yes');
    options[0].disabled = true;
    assert.notEqual(ask(p, 'Do you own a car?', kind, options).action, 'fill', kind);
  }
  for (const caption of ['No', 'I do not agree', 'I decline']) {
    assert.notEqual(ask(p, prompt, 'checkbox', opts(caption)).action, 'fill', caption);
  }
  const mixed = ask(p, prompt, 'checkboxes', opts(marketing, 'I have read the privacy notice'));
  assert.deepEqual(mixed.picked, [1]);
});
