'use strict';
// Sanctions and export-control declarations, "How did you hear about us?", interview availability, contact
// preferences and "Otherwise, enter N/A" follow-ups: classification, values from the profile and option matching.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');

const { matcher, fields, util } = load();

const TODAY = new Date(2026, 9, 3); // Saturday 3 October 2026
const typeOf = (q, kind = 'select', o = ['Yes', 'No']) =>
  (matcher.classify(desc(q, { kind, options: o ? opts(...o) : null })) || {}).type || null;

function british() {
  const p = fields.createProfile('Student');
  Object.assign(p.personal, { firstName: 'Ada', lastName: 'Lovelace', nationality: 'British' });
  Object.assign(p.address, { city: 'Glasgow', state: '', country: 'United Kingdom' });
  Object.assign(p.job, { authorized: 'Yes', sponsorship: 'No', relocate: '' });
  return p;
}
const ask = (p, type, question, extra) =>
  fields.resolve(
    type,
    p,
    Object.assign({ jobContext: true, index: 0, question: util.normalize(question), today: TODAY }, extra),
  );
/** The option texts a value picks: every one for a checklist or multi-select (`all`), else the one. */
const picks = (o, v, all) =>
  (all ? matcher.matchAll(o, v) : [matcher.matchOption(o, v)]).filter((i) => i >= 0).map((i) => o[i].text);

/* ------------------------------------------------------------------ sanctions */

// Databricks' Greenhouse form (boards-api.greenhouse.io/v1/boards/databricks/jobs/8133715002?questions=true).
const SANCTIONS_Q =
  'Please confirm whether any of the below applies to you.  Select all that apply.\n\nNote: This information will only be used to ensure compliance with U.S. sanctions and export controls.';
const SANCTIONS = opts(
  'Citizen or permanent resident of Cuba, Iran, North Korea, or Syria',
  'Ordinarily a resident of Cuba, Iran, North Korea, Syria or the Crimea, Donetsk, Luhansk, Zaporizhzhia, or Kherson regions of Ukraine',
  'Ordinarily a resident of Russia or Belarus and not willing to relocate for a Databricks role',
  'None of the above',
);
const FOLLOW_UP_Q =
  'If you selected a response to the prior question other than “none of the above,” please confirm whether any of the following also applies to you.  Select all that apply.';
const FOLLOW_UP = opts(
  'U.S. citizen',
  'U.S. non-citizen national',
  'U.S. permanent resident (Green Card holder)',
  'Individual granted asylum in the U.S.',
  'Individual granted refugee status in the U.S.',
  'Individual granted citizenship in a country other than Cuba, Iran, North Korea, or Syria',
  'Individual granted permanent residency in a country other than Cuba, Iran, North Korea, or Syria',
  'None of these apply to me',
  'Not applicable (i.e., I selected “none of the above” for the prior question)',
);
const YES_NO_SHAPES = [
  'Are you a citizen or resident of Cuba, Iran, North Korea, Syria, or the Crimea region of Ukraine?',
  'Are you located in or ordinarily resident in a comprehensively sanctioned country or region?',
  'Are you a national of any country subject to US embargo (E:1/E:2 countries)?',
];

test('sanctions: every shape of the question is recognised, never as nationality, citizenship or refugee', () => {
  assert.equal(typeOf(SANCTIONS_Q, 'combobox', null), 'compliance.sanctions', 'react-select multi, options unseen');
  assert.equal(
    typeOf(
      SANCTIONS_Q,
      'checkboxes',
      SANCTIONS.map((o) => o.text),
    ),
    'compliance.sanctions',
  );
  // The follow-up, by its options (a checklist) or by following the question (a closed dropdown, see plan below).
  assert.equal(
    typeOf(
      FOLLOW_UP_Q,
      'checkboxes',
      FOLLOW_UP.map((o) => o.text),
    ),
    'compliance.sanctions',
  );
  for (const q of YES_NO_SHAPES) {
    assert.equal(typeOf(q), 'compliance.sanctions', q);
    assert.equal(typeOf(q, 'radio'), 'compliance.sanctions', q);
  }
  assert.equal(
    typeOf('Are you a resident or citizen of any of the following countries/regions: Cuba, Iran, North Korea, Syria?'),
    'compliance.sanctions',
  );
  // One statement of a list of separately named boxes.
  assert.equal(
    typeOf('Citizen or permanent resident of Cuba, Iran, North Korea, or Syria', 'checkbox', ['x']),
    'compliance.sanctions',
  );
  const lone = desc(
    { label: SANCTIONS[0].text, question: SANCTIONS_Q },
    { kind: 'checkbox', options: opts(SANCTIONS[0].text) },
  );
  assert.equal(matcher.classify(lone).type, 'compliance.sanctions');

  assert.equal(typeOf('Do you hold Cuban, Iranian, North Korean or Syrian nationality?'), 'compliance.sanctions');
  assert.equal(
    typeOf('Are you located in Cuba, Iran, North Korea, Syria, or the Crimea region?'),
    'compliance.sanctions',
  );
  assert.equal(typeOf('Do you hold a passport from Cuba, Iran, North Korea or Syria?'), 'compliance.sanctions');

  // What it must leave alone.
  assert.notEqual(typeOf('Are you willing to work in Cuba or Iran?'), 'compliance.sanctions');
  assert.equal(typeOf('Have you travelled to Cuba, Iran, North Korea or Syria in the last 5 years?'), null);
  assert.equal(typeOf('Are you a US citizen?'), 'citizen');
  assert.equal(typeOf('Nationality', 'select', ['British', 'Cuban', 'Iranian', 'Syrian']), 'nationality');
  assert.equal(
    typeOf('Country', 'select', ['Cuba', 'Iran', 'North Korea', 'Syria', 'United Kingdom']),
    'address.country',
  );
  assert.equal(typeOf('Are you a refugee or asylum seeker?'), 'eeo.refugee');
  const mena = 'Middle Eastern or North African (e.g. Lebanese, Iranian, Egyptian, Syrian)';
  assert.equal(typeOf('What is your ethnicity?', 'select', ['White', mena, 'Asian']), 'eeo.race');
  assert.equal(typeOf('Ethnic background (e.g. Iranian, Syrian, Kurdish)', 'select', ['White', mena]), 'eeo.race');
  assert.equal(
    typeOf('Have you ever been subject to any regulatory sanctions or disciplinary action?'),
    'compliance.regulatory',
    'regulatory history, not sanctions',
  );
  assert.equal(
    typeOf('Do you consent to sanctions and background screening of your country of residence?'),
    'consent',
    'an acknowledgement, not a declaration',
  );
  assert.equal(
    typeOf('Are you legally authorized to work in the country in which you are applying?'),
    'job.authorized',
  );
});

test('sanctions: a British student gets "None of the above", then the follow-up’s "Not applicable"', () => {
  const p = british();
  assert.deepEqual(picks(SANCTIONS, ask(p, 'compliance.sanctions', SANCTIONS_Q, { kind: 'combobox' }), true), [
    'None of the above',
  ]);
  assert.deepEqual(picks(FOLLOW_UP, ask(p, 'compliance.sanctions', FOLLOW_UP_Q, { kind: 'combobox' }), true), [
    FOLLOW_UP[8].text,
  ]);
  for (const q of YES_NO_SHAPES)
    assert.deepEqual(picks(opts('Yes', 'No'), ask(p, 'compliance.sanctions', q)), ['No'], q);
  const demonyms = 'Do you hold Cuban, Iranian, North Korean or Syrian nationality?';
  assert.deepEqual(picks(opts('Yes', 'No'), ask(p, 'compliance.sanctions', demonyms)), ['No']);
  // Yes/No options worded as statements.
  const worded = opts(
    'Yes, I am a citizen or resident of one of these countries',
    'No, I am not a citizen or resident of any of these countries',
  );
  assert.deepEqual(picks(worded, ask(p, 'compliance.sanctions', YES_NO_SHAPES[0])), [worded[1].text]);
  // A checklist of separately named boxes: "None of the above" ticked, each statement left alone.
  const v = ask(p, 'compliance.sanctions', SANCTIONS_Q, { kind: 'checkbox' });
  assert.deepEqual(picks(opts('None of the above'), v, true), ['None of the above']);
  assert.deepEqual(picks(opts(SANCTIONS[0].text), v, true), []);
});

test('sanctions: what is true of you is ticked; what your profile can’t tell is left for you', () => {
  const p = british();
  const primary = () => picks(SANCTIONS, ask(p, 'compliance.sanctions', SANCTIONS_Q, { kind: 'checkboxes' }), true);
  const follow = () => picks(FOLLOW_UP, ask(p, 'compliance.sanctions', FOLLOW_UP_Q, { kind: 'checkboxes' }), true);
  const yesNo = (q) => picks(opts('Yes', 'No'), ask(p, 'compliance.sanctions', q))[0] || null;

  // A dual national: the citizenship statement, and the follow-up is yours (residency and asylum aren't known).
  p.personal.nationality = 'British, Iranian';
  assert.deepEqual(primary(), [SANCTIONS[0].text]);
  assert.deepEqual(follow(), []);
  assert.equal(yesNo(YES_NO_SHAPES[0]), 'Yes');
  assert.equal(yesNo(YES_NO_SHAPES[1]), 'No', 'lives in the UK');
  assert.equal(yesNo(YES_NO_SHAPES[2]), 'Yes');
  p.personal.nationality = 'British';

  // Living in Russia: whether you would relocate decides the Databricks statement.
  Object.assign(p.address, { country: 'Russia', city: 'Moscow' });
  assert.deepEqual(primary(), [], 'relocation unknown');
  p.job.relocate = 'Yes';
  assert.deepEqual(primary(), ['None of the above']);
  assert.deepEqual(follow(), [], 'other lists ask about Russia without the condition');
  p.job.relocate = 'No';
  assert.deepEqual(primary(), [SANCTIONS[2].text]);
  assert.equal(yesNo(YES_NO_SHAPES[1]), 'No', 'Russia is not comprehensively sanctioned');

  // Living in Ukraine: the region decides.
  Object.assign(p.address, { country: 'Ukraine', city: '', state: '' });
  assert.deepEqual(primary(), []);
  assert.equal(yesNo(YES_NO_SHAPES[1]), null);
  p.address.city = 'Kyiv';
  assert.deepEqual(primary(), ['None of the above']);
  assert.deepEqual(follow(), [FOLLOW_UP[8].text]);
  p.address.state = 'Kherson Oblast';
  assert.deepEqual(primary(), [SANCTIONS[1].text]);
  assert.equal(yesNo(YES_NO_SHAPES[0]), 'No', 'Kherson is not Crimea');
  assert.equal(yesNo(YES_NO_SHAPES[1]), 'Yes');

  // No nationality: citizenship can't be told (where you live still answers a residence question).
  Object.assign(p.address, { country: 'United Kingdom', city: 'Glasgow', state: '' });
  p.personal.nationality = '';
  assert.deepEqual(primary(), []);
  assert.deepEqual(follow(), []);
  assert.equal(yesNo(YES_NO_SHAPES[0]), null);
  assert.equal(yesNo(YES_NO_SHAPES[1]), 'No');
  p.address.country = '';
  assert.equal(ask(p, 'compliance.sanctions', SANCTIONS_Q, { kind: 'checkboxes' }), null);
});

test('sanctions: statements are read for who and where, "other than", and conditions', () => {
  const facts = { nations: ['GB', 'IR'], home: 'GB', regions: [], relocate: 'yes' };
  const applies = (text) => fields.sanctionsApplies(text, facts);
  assert.equal(applies('Citizen or permanent resident of Cuba, Iran, North Korea, or Syria'), true);
  assert.equal(applies('Ordinarily a resident of Cuba, Iran, North Korea, Syria or the Crimea region'), false);
  assert.equal(applies('Ordinarily a resident of Russia or Belarus and not willing to relocate'), false);
  assert.equal(
    applies('Individual granted citizenship in a country other than Cuba, Iran, North Korea, or Syria'),
    true,
  );
  assert.equal(applies('A national of North Korea'), false, 'North Korea is not South Korea');
  assert.equal(applies('I am not a citizen or resident of Cuba, Iran, North Korea or Syria'), false);
  assert.equal(applies('None of the above'), undefined);
  assert.equal(applies('Have you ever lived in Cuba, Iran, North Korea or Syria?'), null, 'the past isn’t known');
  const family = 'Are you, or is any member of your family, a national of Cuba, Iran, North Korea or Syria?';
  assert.equal(applies(family), true);
  assert.equal(fields.sanctionsApplies(family, { ...facts, nations: ['GB'] }), null, 'your family’s isn’t known');
  assert.equal(applies('U.S. sanctions apply to nationals of comprehensively sanctioned countries'), true);
});

test('sanctions: a lone box is a declaration about you, an acknowledgement that mentions sanctions is not', () => {
  const box = (label, question) =>
    (matcher.classify(desc({ label, question }, { kind: 'checkbox', options: opts(label) })) || {}).type;
  const declaration = 'I confirm that I am not a citizen or resident of Cuba, Iran, North Korea or Syria';
  assert.equal(box(declaration), 'compliance.sanctions');
  assert.equal(box('None of the above', SANCTIONS_Q), 'compliance.sanctions');
  assert.equal(
    box('I acknowledge this information is used to ensure compliance with U.S. sanctions and export controls'),
    'consent',
  );
  const v = ask(british(), 'compliance.sanctions', declaration, { kind: 'checkbox' });
  assert.deepEqual(picks(opts(declaration), v, true), [declaration], 'true of a British student: ticked');
});

test('sanctions: the follow-up of a closed dropdown is found by what it follows; dual nationality elsewhere', () => {
  const { results } = matcher.plan(
    [
      desc(SANCTIONS_Q, { kind: 'combobox' }),
      desc(FOLLOW_UP_Q, { kind: 'combobox' }),
      desc('If you selected any of the above, please explain', { kind: 'textarea' }),
    ],
    british(),
  );
  assert.deepEqual(
    results.map((r) => r && r.type),
    ['compliance.sanctions', 'compliance.sanctions', null],
  );
  // Dual nationals in the other answers: both countries' rights, either citizenship, a list gets the first.
  const p = british();
  p.personal.nationality = 'British, Irish';
  assert.deepEqual(fields.workCountries(p), ['GB', 'IE']);
  assert.equal(ask(p, 'citizen', 'Are you an Irish citizen?').text, 'Yes');
  const nation = ask(p, 'nationality', 'Nationality');
  assert.equal(nation.text, 'British, Irish');
  assert.equal(matcher.matchOption(opts('France', 'Ireland', 'United Kingdom'), nation), 2);
});

/* ------------------------------------------------------- how did you hear */

test('how did you hear: LinkedIn by default, matched however the form spells it', () => {
  const p = british();
  assert.equal(fields.createProfile().job.referralSource, 'LinkedIn', 'new profiles');
  p.job.referralSource = '';
  const hear = (...o) => picks(opts(...o), ask(p, 'job.referralSource', 'How did you hear about Alloyed?'))[0] || null;
  assert.equal(ask(p, 'job.referralSource', 'How did you hear about this job?', { kind: 'text' }).text, 'LinkedIn');
  assert.equal(hear('Indeed', 'Linkedin', 'Other'), 'Linkedin');
  assert.equal(hear('Glassdoor', 'LinkedIn Jobs', 'Other'), 'LinkedIn Jobs');
  assert.equal(hear('LinkedIn job posting', 'LinkedIn recruiter message'), 'LinkedIn job posting');
  assert.equal(
    hear('Social Media (Linkedin, Instagram…)', 'Job board (Indeed, Glassdoor…)', 'Other'),
    'Social Media (Linkedin, Instagram…)',
  );
  assert.equal(
    hear('Social Media (Facebook, Instagram…)', 'Job board (Linkedin, Indeed…)', 'Other'),
    'Job board (Linkedin, Indeed…)',
  );
  assert.equal(hear('Friend', 'Social media', 'Job board'), 'Social media');
  assert.equal(
    hear('Social Media > Facebook', 'Social Media > LinkedIn', 'Job Board / Indeed'),
    'Social Media > LinkedIn',
  );
  assert.equal(hear('Job Board / LinkedIn', 'Job Board / Indeed', 'Company website'), 'Job Board / LinkedIn');
  assert.equal(
    hear('Job Board', 'Social Media', 'Referral', 'Company Website'),
    'Social Media',
    'Workday’s first level',
  );
  assert.equal(hear('No Selection', 'Not Applicable', 'LinkedIn', 'Indeed'), 'LinkedIn', 'SuccessFactors');
  // Live Greenhouse lists (Datadog, Samsara): the job posting, not the company page or a recruiter's message.
  assert.equal(
    hear('Glassdoor', 'LinkedIn (Datadog Page)', 'LinkedIn (Job Posting)', 'Other'),
    'LinkedIn (Job Posting)',
  );
  assert.equal(
    hear('Samsara Careers Site', 'LinkedIn InMail / Message from a Recruiter', 'LinkedIn Jobs'),
    'LinkedIn Jobs',
  );
  // "Select all that apply": LinkedIn alone.
  const all = opts('Indeed', 'LinkedIn', 'Social media', 'Friend', 'Other');
  const v = ask(p, 'job.referralSource', 'How did you hear about us? Select all that apply', { kind: 'checkboxes' });
  assert.equal(all[matcher.matchOption(all, v)].text, 'LinkedIn');
  // "-" leaves it for you; anything else is used as written.
  p.job.referralSource = '-';
  assert.equal(ask(p, 'job.referralSource', 'How did you hear about us?'), null);
  p.job.referralSource = 'Bright Network';
  assert.equal(hear('LinkedIn', 'Bright Network', 'Other'), 'Bright Network');
  assert.equal(hear('LinkedIn', 'Online job board', 'Other'), 'Online job board');
});

test('how did you hear: a job opened from Trackr says so, unless you said where yourself', () => {
  const p = british(); // (as a new profile has it: LinkedIn, and nobody's choice)
  const from = { heardFrom: 'Trackr' };
  const hear = (...o) => {
    const v = ask(p, 'job.referralSource', 'How did you hear about us?', { ...from, options: opts(...o) });
    return v && picks(opts(...o), v)[0];
  };
  assert.equal(hear('LinkedIn', 'Job board', 'Other'), 'Job board');
  assert.equal(hear('LinkedIn', 'Indeed', 'Other job board', 'Other'), 'Other job board');
  assert.equal(hear('LinkedIn', 'Online Job Board', 'Friend'), 'Online Job Board');
  assert.equal(hear('LinkedIn', 'Indeed', 'Company website', 'Other'), 'Other');
  assert.equal(hear('LinkedIn', 'Trackr', 'Other'), 'Trackr');
  assert.equal(ask(p, 'job.referralSource', 'Please specify', { ...from, part: 'specify' }).text, 'Trackr');
  assert.equal(ask(p, 'job.referralSource', 'How did you hear about us?', { ...from, kind: 'text' }).text, 'Trackr');
  assert.equal(ask(p, 'job.referralSource', 'How did you hear about us?', { kind: 'text' }).text, 'LinkedIn');
  // Which is no referral. (Nor is LinkedIn; a blank says nothing of it.)
  const referred = 'Were you referred by a current employee?';
  assert.equal(ask(p, 'job.referred', referred, from).text, 'No');
  assert.equal(ask(p, 'job.referred', referred).text, 'No');
  p.job.referralSource = '';
  assert.equal(ask(p, 'job.referred', referred), null);
  assert.equal(ask(p, 'job.referred', referred, from).text, 'No');
  assert.equal(hear('LinkedIn', 'Job board', 'Other'), 'Job board', 'one left blank');
  // Your own answer, and “-”. A LinkedIn an older profile holds may be yours.
  const heard = (q) => ask(q, 'job.referralSource', 'How did you hear about us?', { ...from, kind: 'text' });
  p.job.referralSource = 'Bright Network';
  assert.equal(heard(p).text, 'Bright Network');
  assert.equal(heard(fields.upgradeProfile({ job: { referralSource: 'LinkedIn' } })).text, 'LinkedIn');
  assert.equal(heard(fields.upgradeProfile(fields.createProfile())).text, 'Trackr');
  Object.assign(p.job, { referralSource: 'LinkedIn', referralDefault: false });
  assert.equal(heard(p).text, 'LinkedIn');
  p.job.referralSource = '-';
  assert.equal(ask(p, 'job.referralSource', 'How did you hear about us?', from), null);
});

/* ------------------------------------------------------- interview availability */

const SLOTS = opts(
  'Monday 12th October – 10:00-11:00',
  'Tue 13/10 AM',
  'Wednesday 14 October 2026 (2pm - 4pm)',
  'Thursday 15th October 6pm - 9pm',
  'Saturday 17th October 10am',
  'w/c 19th October',
  'Morning (9am-12pm)',
  'Any time',
  'None of these dates work for me',
);

test('availability: interview-slot questions are recognised; "when can you start?" stays the start date', () => {
  for (const q of [
    '1st Stage Video Interview Availability (Multiple Choice) Please select ALL dates/times for which you are available...',
    'Please select ALL dates/times for which you are available',
    'Interview availability',
    'Which of these slots work for you?',
    'Assessment centre dates',
    'Select your preferred interview slot(s)',
    'When are you available for a first-round interview?',
  ]) {
    assert.equal(typeOf(q, 'checkboxes', ['Mon 12 Oct 10:00', 'Tue 13 Oct 14:00']), 'job.availability', q);
    assert.equal(typeOf(q, 'combobox', null), 'job.availability', q);
  }
  assert.equal(typeOf('Interview availability', 'textarea', null), 'job.availability');
  for (const q of ['When are you available to start?', 'Availability', 'What is your earliest start date?'])
    assert.equal(typeOf(q, 'text', null), 'job.startDate', q);
  assert.equal(typeOf('Which days are you available to work?', 'checkboxes', ['Monday', 'Tuesday']), null);
  assert.equal(typeOf('Are you available for an interview in the week of 19 October?', 'radio'), null, 'Yes / No');
  assert.equal(typeOf('Please select all dates for which you are available for the internship', 'text', null), null);
});

test('availability: every slot that fits is ticked; one choice gets the earliest; a text box gets a sentence', () => {
  const p = british();
  assert.deepEqual(p.availability, { days: 'Mon, Tue, Wed, Thu, Fri', from: '08:00', to: '20:00', unavailable: '' });
  const v = ask(p, 'job.availability', 'Please select ALL dates/times for which you are available', {
    kind: 'combobox',
  });
  assert.deepEqual(picks(SLOTS, v, true), [
    'Monday 12th October – 10:00-11:00',
    'Tue 13/10 AM',
    'Wednesday 14 October 2026 (2pm - 4pm)',
    'w/c 19th October',
    'Morning (9am-12pm)',
  ]);
  const one = ask(p, 'job.availability', 'Select your preferred interview slot', { kind: 'radio' });
  assert.deepEqual(picks(opts(...SLOTS.slice(1, 6).map((o) => o.text)).reverse(), one), ['Tue 13/10 AM']);
  assert.equal(ask(p, 'job.availability', 'Interview availability', { kind: 'textarea' }).text, 'Weekdays, 8am–8pm');

  // Dates you can't do, other hours and days.
  p.availability.unavailable = '12–14 October 2026 (exams)\n19 Oct';
  assert.deepEqual(picks(SLOTS, ask(p, 'job.availability', 'Interview availability', { kind: 'checkboxes' }), true), [
    'w/c 19th October',
    'Morning (9am-12pm)',
  ]);
  Object.assign(p.availability, { days: 'Mon, Wed, Sat', from: '09:30', to: '17:00' });
  assert.equal(
    ask(p, 'job.availability', 'Interview availability', { kind: 'text' }).text,
    'Mon, Wed and Sat, 9:30am–5pm, except 12–14 October 2026, 19 Oct',
  );
  p.availability.unavailable = '';
  assert.deepEqual(picks(SLOTS, ask(p, 'job.availability', 'Interview availability', { kind: 'checkboxes' }), true), [
    'Monday 12th October – 10:00-11:00',
    'Wednesday 14 October 2026 (2pm - 4pm)',
    'Saturday 17th October 10am',
    'w/c 19th October',
  ]);
  // Nothing fits: "None of these dates work for me", never alone in a list of separate boxes.
  Object.assign(p.availability, { days: 'Mon, Tue, Wed, Thu, Fri', from: '08:00', to: '20:00' });
  const weekend = opts('Sat 17 Oct 10:00', 'Sun 18 Oct 10:00', 'None of these dates work for me');
  const w = ask(p, 'job.availability', 'Interview availability', { kind: 'checkboxes' });
  assert.deepEqual(picks(weekend, w, true), ['None of these dates work for me']);
  assert.deepEqual(picks(opts('None of these dates work for me'), w, true), []);
  // "Any time" when every slot offered suits you.
  assert.deepEqual(picks(opts('Mon 12 Oct 10:00', 'Tue 13 Oct 15:00', 'Any time'), w, true), [
    'Mon 12 Oct 10:00',
    'Tue 13 Oct 15:00',
    'Any time',
  ]);
  assert.deepEqual(
    picks(
      opts('Mornings', 'Afternoons', 'Any time'),
      ask(p, 'job.availability', 'Interview availability', { kind: 'radio' }),
    ),
    ['Any time'],
  );
  // A slot in the past is never offered as yours.
  assert.deepEqual(picks(opts('Thursday 1st October 10:00', 'Monday 12th October 10:00'), w, true), [
    'Monday 12th October 10:00',
  ]);
  // No day ticked: left for you.
  p.availability.days = '';
  assert.equal(ask(p, 'job.availability', 'Interview availability', { kind: 'checkboxes' }), null);
});

test('availability: UK and US date orders, 12 and 24 hour clocks, years left out', () => {
  const p = british();
  const at = (o, extra) =>
    picks(
      opts(...o),
      ask(p, 'job.availability', 'Interview availability', Object.assign({ kind: 'checkboxes' }, extra)),
      true,
    );
  // 13/10 is day first, 10/14 month first; the weekday settles 03/11 (Tuesday 3 November).
  assert.deepEqual(at(['13/10 09:00', '17/10 09:00']), ['13/10 09:00']);
  assert.deepEqual(at(['10/13 9am', '10/17 9am']), ['10/13 9am']);
  assert.deepEqual(at(['Tue 03/11 9am', 'Sat 07/11 9am']), ['Tue 03/11 9am']);
  assert.deepEqual(at(['Tue 11/03 9am', 'Sat 11/07 9am']), ['Tue 11/03 9am']);
  // Nothing to tell them apart: the page’s own order.
  assert.deepEqual(
    at(['11/07 9am', '11/09 9am'], { dateOrder: 'mdy' }),
    ['11/09 9am'],
    'Saturday 7, Monday 9 November',
  );
  assert.deepEqual(at(['11/07 9am', '11/09 9am']), [], 'day first: Sunday 11 July and Saturday 11 September 2027');
  // Clocks.
  assert.deepEqual(at(['Mon 12 Oct 7am - 9am', 'Mon 12 Oct 11-1pm', 'Mon 12 Oct 19:30-20:30', 'Mon 12 Oct 12 noon']), [
    'Mon 12 Oct 11-1pm',
    'Mon 12 Oct 12 noon',
  ]);
  // Missing years: the next time the date comes round (January is next year, a weekday that says otherwise wins).
  assert.deepEqual(at(['Tuesday 12 January 10:00', 'Monday 12 January 10:00']), ['Tuesday 12 January 10:00']);
  assert.deepEqual(at(['2026-10-12 10:00', '14.10.2026 10:00', 'October 16, 2026 10:00']), [
    '2026-10-12 10:00',
    '14.10.2026 10:00',
    'October 16, 2026 10:00',
  ]);
});

/* ------------------------------------- contact preference, relationships, N/A */

test('communication preference: Email by default, never a marketing opt-in', () => {
  assert.equal(
    typeOf('* What is your communication preference?', 'select', ['No Selection', 'Email', 'Phone', 'Text Message']),
    'contact.preference',
  );
  for (const q of [
    'Preferred method of contact',
    'Preferred method of communication',
    'How would you like us to contact you?',
    'Preferred contact method',
  ])
    assert.equal(typeOf(q, 'radio', ['Email', 'Phone', 'SMS', 'WhatsApp', 'Post']), 'contact.preference', q);
  assert.notEqual(typeOf('I would like to receive job alerts by SMS', 'checkbox', null), 'contact.preference');
  assert.equal(
    typeOf('Communication preferences: keep me updated about marketing', 'checkboxes', ['Email', 'SMS']),
    null,
  );
  const p = british();
  assert.equal(p.contact.preferredContact, 'Email');
  const v = ask(p, 'contact.preference', 'What is your communication preference?', { kind: 'select' });
  assert.deepEqual(picks(opts('No Selection', 'Phone', 'E-mail', 'Text Message'), v), ['E-mail']);
  assert.deepEqual(picks(opts('Email me job alerts', 'Phone', 'Email'), v), ['Email']);
  p.contact.preferredContact = 'Text message';
  assert.deepEqual(
    picks(opts('Email', 'Phone call', 'SMS'), ask(p, 'contact.preference', 'Preferred contact method')),
    ['SMS'],
  );
});

const MOODYS_RELATIONSHIP =
  "* Do you have a Personal Relationship with a current employee of Moody's or one of its affiliates or subsidiaries? Individuals in a Personal Relationship are defined as follows: relatives (through marriage, domestic partnership, or adoption); domestic partners; individuals cohabitating and sharing responsibilities; and/or individuals in a romantic and/or sexual relationship.";
const MOODYS_NAME =
  "* If you selected 'Yes' to the previous question, what is the name of the employee with whom you have a Personal Relationship? Otherwise, enter N/A.";

test('relationships with employees: long definitions, and "Otherwise, enter N/A" after a No', () => {
  const sf = ['No Selection', 'Yes', 'No'];
  assert.equal(typeOf(MOODYS_RELATIONSHIP, 'select', sf), 'compliance.relatives');
  assert.equal(
    typeOf(
      "Do you have a Personal Relationship with a current Moody's or one of its affiliates or subsidiaries?",
      'select',
      sf,
    ),
    'compliance.relatives',
  );
  assert.equal(
    typeOf('Are you related to or in a relationship with anyone currently employed by Acme?'),
    'compliance.relatives',
  );
  assert.equal(
    typeOf('Do you have any family or personal relationships with employees of Acme?'),
    'compliance.relatives',
  );

  const p = british();
  p.compliance.relatives = 'No';
  const { results } = matcher.plan(
    [desc(MOODYS_RELATIONSHIP, { kind: 'select', options: opts(...sf) }), desc(MOODYS_NAME, { kind: 'text' })],
    p,
  );
  assert.deepEqual(
    results.map((r) => r.type),
    ['compliance.relatives', 'compliance.relativesDetails'],
  );
  assert.deepEqual(picks(opts(...sf), ask(p, 'compliance.relatives', MOODYS_RELATIONSHIP, { kind: 'select' })), ['No']);
  assert.equal(ask(p, 'compliance.relativesDetails', MOODYS_NAME, { kind: 'text' }).text, 'N/A');
  assert.equal(ask(p, 'compliance.relatives', MOODYS_NAME, { kind: 'text' }).text, 'N/A', 'without its question');
  // The token as written; a plain "If yes, please give details" box stays empty after a No.
  assert.equal(
    ask(p, 'compliance.relativesDetails', "If yes, give their name. If not, please write 'None'.", { kind: 'textarea' })
      .text,
    'None',
  );
  assert.equal(
    ask(p, 'compliance.relativesDetails', 'Their name (enter N/A if not applicable)', { kind: 'text' }).text,
    'N/A',
  );
  assert.equal(ask(p, 'compliance.relativesDetails', 'If yes, please give details', { kind: 'textarea' }), null);
  assert.equal(
    ask(p, 'job.sponsorship', 'If yes, which visa do you need? If no, type N/A', { kind: 'text' }).text,
    'N/A',
  );
  // After a Yes: the details, never "N/A".
  Object.assign(p.compliance, { relatives: 'Yes', relativesDetails: 'Grace Hopper (aunt), Ratings' });
  assert.equal(
    ask(p, 'compliance.relativesDetails', MOODYS_NAME, { kind: 'text' }).text,
    'Grace Hopper (aunt), Ratings',
  );
  // Unanswered: nothing.
  p.compliance.relatives = '';
  assert.equal(ask(p, 'compliance.relativesDetails', MOODYS_NAME, { kind: 'text' }), null);
});

test('SuccessFactors’ "No Selection" is the empty choice, never a No', () => {
  assert.equal(matcher.isPlaceholder(util.normalize('No Selection')), true);
  const p = british();
  p.compliance.relatives = 'No';
  const choices = opts('No Selection', 'Yes', 'I do not have a personal relationship with an employee');
  assert.deepEqual(picks(choices, ask(p, 'compliance.relatives', MOODYS_RELATIONSHIP, { kind: 'select' })), [
    choices[2].text,
  ]);
});

/* ---------------------------------------------------------- declarations */

test('declarations: criminal and regulatory history are recognised, never a check you agree to', () => {
  const regulatory = [
    // BNY on Oracle Recruiting Cloud.
    'Have you ever been suspended or barred from being associated with any entity or issuer by the Public Company Accounting Oversight Board?',
    'The following question is in relation ONLY to financial regulatory agencies, banking securities or investment activities: Have you ever, or at this time are any administrative or regulatory charges pending against you; been fined, or a had a license revoked; subject to order, judgement, decree or sanction arising out of any banking, securities or investment activities?',
    'Have you ever been the subject of a FINRA disciplinary action?',
    'Has any professional license held by you ever been revoked or suspended?',
    'Are you currently subject to any regulatory investigations?',
  ];
  for (const q of regulatory) assert.equal(typeOf(q), 'compliance.regulatory', q);
  const criminal = [
    'Have you ever been convicted of a criminal offence?',
    'Do you have any unspent convictions?',
    'Have you ever been convicted of, or pleaded guilty to, a felony or misdemeanor (excluding minor traffic violations)?',
  ];
  for (const q of criminal) assert.equal(typeOf(q), 'compliance.criminal', q);
  // What they must leave alone.
  assert.notEqual(typeOf('Are you willing to undergo a criminal background check?'), 'compliance.criminal');
  assert.notEqual(typeOf('Do you consent to a DBS criminal record check?'), 'compliance.criminal');
  assert.notEqual(typeOf('Do you hold FINRA licenses (SIE, Series 7)?'), 'compliance.regulatory');
  assert.notEqual(typeOf('Has your driving licence ever been revoked?'), 'compliance.regulatory');
  assert.notEqual(typeOf('Would you be willing to register with the FCA?'), 'compliance.regulatory');

  const p = british();
  assert.equal(ask(p, 'compliance.regulatory', regulatory[0]), null, 'blank: left for you');
  Object.assign(p.compliance, { criminal: 'No', regulatory: 'No' });
  assert.deepEqual(picks(opts('Yes', 'No'), ask(p, 'compliance.regulatory', regulatory[0])), ['No']);
  assert.deepEqual(picks(opts('Yes', 'No'), ask(p, 'compliance.criminal', criminal[1])), ['No']);
});

// BNY's "Do any of the following apply to you?" (Oracle's multiple-choice pills).
const BNY_STATEMENTS = opts(
  'You are currently serving as a Government Official or you have served as a Government Official at any time during the past five years',
  'You are subject to post-employment restrictions or employment bans as a result of employment with a government or regulatory authority',
  'You, any member of your household, or any business partner of yours is a current or former United States Federal Government employee/official acting in a procurement capacity, or personally or substantially involved in a procurement matter',
  'None of these apply to me',
);

test('declarations: a list of statements is answered statement by statement; "None…" when every one is a No', () => {
  const q = 'Do any of the following apply to you?';
  assert.equal(
    typeOf(
      q,
      'checkboxes',
      BNY_STATEMENTS.map((o) => o.text),
    ),
    'compliance.declarations',
  );
  const list = matcher.declarationList(BNY_STATEMENTS);
  assert.deepEqual(
    list.statements.map((s) => s.type),
    ['compliance.government', 'compliance.government', 'compliance.government'],
  );
  assert.equal(list.none.text, 'None of these apply to me');
  // Not a list of declarations: offices, answers, statements nothing in the profile speaks for.
  assert.equal(matcher.declarationList(opts('London', 'New York', 'None of the above')), null);
  assert.equal(matcher.declarationList(opts('Yes', 'No', 'Not applicable')), null);
  assert.equal(
    matcher.declarationList(opts('You have a full driving licence and access to a car', 'None of these apply to me')),
    null,
  );

  const p = british();
  const ctx = { kind: 'checkboxes', options: BNY_STATEMENTS };
  assert.equal(ask(p, 'compliance.declarations', q, ctx), null, 'the profile can’t tell: left for you');
  Object.assign(p.compliance, { governmentOfficial: 'No', familyGovernmentOfficial: 'No' });
  assert.deepEqual(picks(BNY_STATEMENTS, ask(p, 'compliance.declarations', q, ctx), true), [
    'None of these apply to me',
  ]);
  // A family member in government: the household statement, not the one about you, and never "None…".
  p.compliance.familyGovernmentOfficial = 'Yes';
  assert.deepEqual(picks(BNY_STATEMENTS, ask(p, 'compliance.declarations', q, ctx), true), [BNY_STATEMENTS[2].text]);
  // A statement about relatives and one about regulators, judged from their own answers.
  const mixed = opts(
    'A member of your immediate family is employed by the Company',
    'You have been fined or suspended by a financial regulator',
    'None of the above',
  );
  Object.assign(p.compliance, { relatives: 'No', regulatory: '' });
  assert.equal(ask(p, 'compliance.declarations', q, { kind: 'checkboxes', options: mixed }), null);
  p.compliance.regulatory = 'No';
  assert.deepEqual(picks(mixed, ask(p, 'compliance.declarations', q, { kind: 'checkboxes', options: mixed }), true), [
    'None of the above',
  ]);
});

test('BNY on Oracle: the source after "How did you first hear", "Educator", and boxes that are not yours', () => {
  assert.equal(typeOf('How did you first hear about BNY?', 'combobox', null), 'job.referralSource');
  assert.equal(typeOf('Please select the specific source', 'combobox', null), 'job.referralSource');
  const p = british();
  const specific = opts('Facebook', 'Instagram', 'LinkedIn', 'TikTok', 'Other Social Media');
  assert.deepEqual(picks(specific, ask(p, 'job.referralSource', 'Please select the specific source')), ['LinkedIn']);
  assert.equal(typeOf('Educator', 'text', null), 'edu.school');
  // A workplace postcode (Northern Ireland's statutory parental bereavement pay) is never your home postcode, nor a
  // company name.
  assert.equal(typeOf('Northern Ireland Workplace Postcode for SPBP due to miscarriage', 'text', null), null);
  assert.equal(typeOf('Postcode', 'text', null), 'address.postalCode');
  // A veteran's civilian start date, in Day / Month / Year lists, is neither the veteran question nor a start date.
  for (const part of ['Day', 'Month', 'Year'])
    assert.equal(typeOf(`Veteran First Civilian Start Date ${part}`, 'combobox', null), null, part);
  assert.equal(typeOf('Veteran status', 'select', ['I am not a protected veteran', 'I am a veteran']), 'eeo.veteran');
});

test('sanctions: a list of US visas ("…E-1/E-2, and E-3") is a sponsorship question, answered as one', () => {
  // IMC (Chicago): its E-1 and E-2 are treaty visas, not Country Groups E:1 and E:2.
  const q =
    'Will you require immigration sponsorship to begin working for IMC? Examples of sponsorship would include (but is not limited to) F-1 OPT, H-1B, H-4 EAD, L-1, L-2, TN, O-1, J-1, E-1/E-2, and E-3.';
  assert.equal(typeOf(q, 'select', ['Yes', 'No', 'Maybe/I don’t know']), 'job.sponsorship');
  assert.equal(typeOf('Are you a national of a country in Country Group E:1 or E:2?'), 'compliance.sanctions');
  // An American needs no sponsorship for a Chicago role; before, the sanctions answer said Yes.
  const p = british();
  Object.assign(p.personal, { nationality: 'American' });
  Object.assign(p.address, { city: 'Chicago', state: 'IL', country: 'United States' });
  const o = opts('Yes', 'No', 'Maybe/I don’t know');
  assert.deepEqual(picks(o, ask(p, 'job.sponsorship', q, { jobLocation: 'Chicago, United States', options: o })), [
    'No',
  ]);
});

test('live forms: options about sponsorship under an eligibility label, and essays that mention skills', () => {
  // Aquatic Capital (Chicago): "Employment eligibility status" whose options answer whether you need sponsoring.
  const o = opts('Yes, will require firm sponsorship', 'No. already has permanent work authorization');
  assert.equal(
    typeOf(
      'Employment eligibility status',
      'select',
      o.map((x) => x.text),
    ),
    'job.sponsorship',
  );
  const p = british();
  assert.deepEqual(picks(o, ask(p, 'job.sponsorship', 'Employment eligibility status', { jobLocation: 'Chicago' })), [
    'Yes, will require firm sponsorship',
  ]);
  // circleback: an authorization question whose Yes options add sponsorship, and a plain No.
  const c = opts(
    'Yes, but I will need visa sponsorship in the future',
    'Yes, but I will need a visa transfer',
    'Yes',
    "No, I can't legally work in the US yet",
  );
  assert.equal(
    typeOf(
      'Are you authorized to work in the United States?',
      'select',
      c.map((x) => x.text),
    ),
    'job.authorized',
  );
  // Essays go to the AI, not the skills list.
  for (const q of [
    'Describe a product or system you built from scratch (0-to-1). Include: what you built, your specific contributions, the tech stack used, and the outcome or impact.',
    'What unique skills, abilities, or experience would you bring to the role?',
    'What are some AI specific technologies you are comfortable with?',
  ])
    assert.notEqual(typeOf(q, 'textarea', null), 'skills', q);
  assert.equal(typeOf('Technical skills', 'textarea', null), 'skills');
  assert.equal(typeOf('Which programming languages are you proficient in?', 'textarea', null), 'skills');
});

/* ------------------------------------------------- Lloyds' Workday questions */

test('Lloyds: grade expected or obtained, studying at that level or higher, and what only a former employee says yes to', () => {
  const p = british();
  p.education = [
    {
      school: 'University of Glasgow',
      degree: 'BSc',
      field: 'Computing Science',
      gpa: '',
      classification: '2:1',
      location: 'Glasgow, Scotland',
      startDate: '2025-09',
      endDate: '2028-06',
    },
  ];
  const status = opts('Expected', 'Obtained');
  const q = 'Is your undergraduate grade Expected or Obtained?';
  assert.deepEqual(picks(status, ask(p, 'edu.completed', q)), ['Expected']);
  const graduate = british();
  graduate.education = [{ ...p.education[0], startDate: '2021-09', endDate: '2025-06' }];
  assert.deepEqual(picks(status, ask(graduate, 'edu.completed', q)), ['Obtained']);

  const onTrack =
    'Are you on track to achieve, or have already achieved, an undergraduate degree, or higher (e.g. Masters, PhD), or international equivalent?';
  assert.equal(ask(p, 'edu.attended', onTrack).text, 'Yes');
  assert.equal(ask(p, 'edu.attended', 'Post Graduate Qualification?').text, 'No');
  // "…or higher": a master's alone is one too.
  const masters = british();
  masters.education = [{ ...p.education[0], degree: 'MSc', classification: '' }];
  assert.equal(ask(masters, 'edu.attended', onTrack).text, 'Yes');
  assert.equal(ask(masters, 'edu.attended', 'Post Graduate Qualification?').text, 'Yes');
  assert.equal(ask(p, 'edu.country', 'Country of Study').text, 'United Kingdom');
  // As the live lists offer them: where you studied as "Within UK", your class as "2.1", and a list of postgraduate
  // qualifications ending in "No".
  assert.deepEqual(picks(opts('Within UK', 'Outside of the UK'), ask(p, 'edu.country', 'Country of Study')), [
    'Within UK',
  ]);
  const abroad = british();
  abroad.education = [{ ...p.education[0], school: 'Sorbonne', location: 'Paris, France' }];
  assert.deepEqual(picks(opts('Within UK', 'Outside of the UK'), ask(abroad, 'edu.country', 'Country of Study')), [
    'Outside of the UK',
  ]);
  const GRADES = opts('1st', '2.1', '2.2', '3rd', 'Distinction', 'Merit', 'Pass', 'Fail', 'Other');
  assert.equal(
    matcher.classify(desc({ question: 'Undergraduate subject grade' }, { kind: 'combo', options: GRADES })).type,
    'edu.classification',
  );
  assert.deepEqual(picks(GRADES, ask(p, 'edu.classification', 'Undergraduate subject grade')), ['2.1']);
  const POSTGRAD = opts('Master’s Degree', 'Doctoral Degree (including PhD/DPhil)', 'Other (Please Specify)', 'No');
  assert.deepEqual(picks(POSTGRAD, ask(p, 'edu.attended', 'Post Graduate Qualification?')), ['No']);
  assert.deepEqual(picks(POSTGRAD, ask(masters, 'edu.attended', 'Post Graduate Qualification?')), ['Master’s Degree']);
  assert.deepEqual(
    picks(
      opts('British/Irish citizen', 'Indefinite leave to remain in the UK', 'Time limited visa', 'Other'),
      ask(p, 'job.authorized', 'Please indicate the basis on which you have the legal right to work in the UK'),
    ),
    ['British/Irish citizen'],
  );

  // Never having worked there answers them all No; having worked there says nothing about a career break, a
  // redundancy or its programmes.
  const asked = [
    'Are you currently employed by Lloyds Banking Group?',
    'Are you re-joining LBG after arranging a career break?',
    'Have you been made redundant by Lloyds Banking Group within the past two years, including any subsidiary companies of Lloyds Banking Group.',
    'Have you previously taken part in a Lloyds Banking Group Next Gen Talent Programme within the last 12 months?',
  ];
  p.compliance.previouslyEmployed = 'No';
  for (const question of asked) assert.equal(ask(p, 'compliance.previouslyEmployed', question).text, 'No', question);
  p.compliance.previouslyEmployed = 'Yes';
  for (const question of asked) assert.equal(ask(p, 'compliance.previouslyEmployed', question), null, question);
  p.compliance.previouslyEmployed = '';
  for (const question of asked) assert.equal(ask(p, 'compliance.previouslyEmployed', question), null, question);

  // Extra time in an assessment is the adjustments answer, when the profile gives one.
  assert.equal(typeOf('Do you require an industry standard adjustment of 25%?'), 'job.adjustments');
  assert.equal(ask(p, 'job.adjustments', 'Do you require an industry standard adjustment of 25%?'), null);
  p.job.adjustments = 'No';
  assert.equal(ask(p, 'job.adjustments', 'Do you require an industry standard adjustment of 25%?').text, 'No');
});

/* ------------------------------------------- applied here before, by the log */

const DEC = new Date(2026, 11, 23); // Wednesday 23 December 2026
const YN = opts('Yes', 'No');
/** An application the log has at this employer, as lib/employer.js hands it to the rules. */
const sent = (role, y, m, d, extra) => ({
  role,
  at: new Date(y, m - 1, d, 12).getTime(),
  state: 'sent',
  reached: 'applied',
  same: false,
  ...extra,
});
const ANALYST = sent('Operations Analyst', 2026, 12, 13);
const LAST_YEAR = sent('Data Engineer', 2025, 10, 4, { state: 'rejected' });
/** What "applied before?" (or "worked before?") gets on Acme's form: the option picked, or the words for a text box. */
function onAcme(
  p,
  question,
  { log = [], options = YN, kind = 'radio', type = 'compliance.previouslyApplied', ...more } = {},
) {
  const v = ask(p, type, question, {
    kind,
    asked: question,
    today: DEC,
    options: kind === 'textarea' || kind === 'text' ? null : options,
    ...(log.length ? { appliedHere: log } : {}),
    employer: { name: 'Acme', names: ['Acme', 'Acme Capital Ltd'] },
    ...more,
  });
  if (!v) return null;
  return kind === 'textarea' || kind === 'text' ? v.text : picks(options, v)[0] || null;
}
const says = (previouslyApplied) => {
  const p = british();
  p.compliance.previouslyApplied = previouslyApplied;
  return p;
};

test('applied here before: the log says so, over a No for employers in general', () => {
  const asked = [
    'Have you applied to us before?',
    'Have you previously applied to Acme?',
    'Have you ever submitted an application to Acme Capital?',
    'Are you a returning applicant?',
    'Have you been engaged in the recruiting process, spoken to anyone about a role at Acme or interviewed for a position?',
  ];
  for (const q of asked)
    for (const said of ['No', '', 'Yes'])
      assert.equal(onAcme(says(said), q, { log: [ANALYST] }), 'Yes', `${q} (${said})`);
  // A log with nothing in it says nothing: what the profile says stands, and a blank one stays blank.
  for (const q of asked) {
    assert.equal(onAcme(says('No'), q), 'No', q);
    assert.equal(onAcme(says(''), q), null, q);
  }
  // The other way round.
  const first = 'Is this your first application to Acme?';
  assert.equal(onAcme(says('No'), first, { log: [ANALYST] }), 'No');
  assert.equal(onAcme(says(''), first, { log: [ANALYST] }), 'No');
  assert.equal(onAcme(says('No'), first), 'Yes');
  assert.equal(onAcme(says('Yes'), first), 'No');
  assert.equal(onAcme(says(''), first), null);
  const thisYear = 'Is this your first application to us this year?';
  assert.equal(onAcme(says('No'), thisYear, { log: [ANALYST] }), 'No');
  assert.equal(onAcme(says('No'), thisYear), 'Yes');
  assert.equal(onAcme(says('Yes'), thisYear), null);
  // What isn't about a job here at all.
  for (const q of ['Have you applied for a visa before?', 'Have you applied to any other companies?'])
    for (const log of [[ANALYST], []]) assert.equal(onAcme(says('No'), q, { log }), null, q);
  // A recruiting system's own name for it, all in one word.
  const system = { log: [ANALYST], employer: { name: 'dadavidson', names: ['dadavidson'] } };
  assert.equal(onAcme(says('No'), 'Have you applied to D.A. Davidson Companies before?', system), 'Yes');
  // Another firm of the group, or the employer under a name the log hasn't got: nobody can tell.
  assert.equal(onAcme(says('No'), 'Have you previously applied to Fabrikam Partners?', { log: [ANALYST] }), null);
});

test('applied here before: within a time, for this role, and interviewed', () => {
  const old = [LAST_YEAR]; // 4 October 2025: more than a year ago
  const both = [ANALYST, LAST_YEAR];
  const q12 = 'Have you applied to Acme in the last 12 months?';
  assert.equal(onAcme(says('No'), q12, { log: both }), 'Yes');
  assert.equal(onAcme(says('No'), q12, { log: old }), 'No');
  assert.equal(onAcme(says(''), q12, { log: old }), null); // the log may not have everything
  assert.equal(onAcme(says('No'), 'Have you applied to us within the past six (6) months?', { log: both }), 'Yes');
  assert.equal(onAcme(says('No'), 'Have you applied to us within the past six (6) months?', { log: old }), 'No');
  assert.equal(onAcme(says('No'), 'Have you applied to Acme in the past two years?', { log: old }), 'Yes');
  assert.equal(
    onAcme(says('No'), 'Have you already applied for another role at Acme this season?', { log: both }),
    'Yes',
  );
  assert.equal(
    onAcme(says('No'), 'Have you already applied for another role at Acme this season?', { log: old }),
    'No',
  );
  // This role: a second go at it, not another job there.
  const role = 'Have you previously applied for this role?';
  assert.equal(onAcme(says('No'), role, { log: [ANALYST] }), 'No');
  assert.equal(onAcme(says('No'), role, { log: [{ ...ANALYST, same: true }] }), 'Yes');
  assert.equal(onAcme(says('No'), role, { log: [{ ...ANALYST, same: null }] }), null);
  // IMC's, which takes "similar" ones: only you know what is.
  const similar =
    'Have you previously applied to this role or a similar role with us this season? i.e any 2027 roles or programmes?';
  assert.equal(onAcme(says('No'), similar, { log: [{ ...ANALYST, same: true }] }), 'Yes');
  assert.equal(onAcme(says('No'), similar, { log: [ANALYST] }), null);
  assert.equal(onAcme(says('No'), similar, { log: old }), 'No');
  // Applied, and never seen to be interviewed: no Yes, and no more a No.
  const met = 'Have you interviewed with Acme before?';
  assert.equal(onAcme(says('No'), met, { log: [ANALYST] }), null);
  assert.equal(onAcme(says('No'), met, { log: [{ ...ANALYST, state: 'rejected', reached: 'interview' }] }), 'Yes');
  assert.equal(onAcme(says('No'), met), 'No');
  assert.equal(onAcme(says('No'), 'Have you applied to or interviewed with Acme before?', { log: [ANALYST] }), 'Yes');
  // Left for you, and said why: neither missing from the profile nor the AI's.
  const ctx = { question: util.normalize(met), asked: met, kind: 'radio', appliedHere: [ANALYST], today: DEC };
  assert.equal(fields.leftEmpty('compliance.previouslyApplied', says('No'), ctx), true);
  assert.equal(fields.leftWhy('compliance.previouslyApplied', says('No'), ctx), 'before');
  assert.equal(fields.leftEmpty('compliance.previouslyApplied', says('No'), { ...ctx, appliedHere: undefined }), false);
});

test('applied here before: whatever else the question asks has to be so too', () => {
  const all = { ...ANALYST, role: 'Software Engineer Intern 2027' };
  const met = { ...LAST_YEAR, reached: 'interview' };
  const HAUL = 'Have you applied to the Haul Truck Operator position in the last 3 months?';
  const MAVEN = 'Have you applied to any of our 2027 Intern or Graduate programs?';
  const TURNED = 'Have you previously applied to Acme and been unsuccessful?';
  const FLOW =
    'Have you applied and been rejected for the Acme Trading Intern position in Hong Kong within the last 12 months?';
  // Something nobody told the log: left for you, whatever the profile says.
  for (const [q, app] of [
    [HAUL, ANALYST],
    [MAVEN, ANALYST],
    [MAVEN, LAST_YEAR],
    [TURNED, ANALYST],
    [FLOW, ANALYST],
    ['Have you applied for our Ads quality rater opportunity?', ANALYST],
    ['Have you previously applied for a Summer Internship at Acme?', ANALYST],
    ['Have you previously applied to our London office?', ANALYST],
    ['Have you ever applied to Acme through an agency?', ANALYST],
    ['Have you applied to Acme in the last few months?', ANALYST],
    ['Have you previously applied to Acme and been interviewed?', ANALYST],
    // (Applied over a year ago: the interview may have been since.)
    ['Have you previously interviewed with Acme within the past year?', met],
  ])
    for (const said of ['No', '']) assert.equal(onAcme(says(said), q, { log: [app] }), null, `${q} (${said})`);
  // The same, where it is so; and what only makes a question wider.
  for (const [q, app] of [
    [HAUL, { ...ANALYST, role: 'Haul Truck Operator' }],
    [MAVEN, all],
    [TURNED, LAST_YEAR],
    ['Have you previously applied for an internship at Acme?', all],
    ['Have you applied to Acme in 2026?', ANALYST],
    ['Have you applied for a role at Acme, across any of our offices, in the last 24 months?', ANALYST],
    ['Have you ever applied to a full time or internship position with Acme in the past?', ANALYST],
    ['Have you applied to Acme or any of its affiliates before?', ANALYST],
    ['Have you applied to Acme or Acme Securities before?', ANALYST],
    ['Have you spoken to anyone about a role at Acme Capital or applied for a position?', ANALYST],
    ['Have you previously interned or worked at Acme, or applied before?', ANALYST],
  ])
    assert.equal(onAcme(says('No'), q, { log: [app] }), 'Yes', q);
  assert.equal(onAcme(says('No'), 'Have you applied to Acme in 2025?', { log: [ANALYST] }), 'No');
  // The other way round, or either way.
  for (const q of [
    'I have not previously applied to Acme',
    'Please confirm that you have not applied to any other role at Acme this year',
  ]) {
    assert.equal(onAcme(says('No'), q, { log: [ANALYST] }), 'No', q);
    assert.equal(onAcme(says('No'), q), 'Yes', q);
  }
  for (const log of [[ANALYST], []])
    assert.equal(onAcme(says('No'), 'Have you not applied to Acme before?', { log }), null);
  // (A note after it is no part of it.)
  const note = 'Have you applied to us before? If you have not applied before, please select “No”.';
  assert.equal(onAcme(says('No'), note, { log: [ANALYST] }), 'Yes');
  assert.equal(onAcme(says('No'), note), 'No');
});

test('applied or worked here before, in one question: either is a Yes', () => {
  const q = 'Have you worked for or applied for a position at the company before?'; // Excel Sports Management
  const p = says('No');
  p.compliance.previouslyEmployed = 'No';
  assert.equal(onAcme(p, q), 'No');
  assert.equal(onAcme(p, q, { log: [ANALYST] }), 'Yes');
  p.experience = [{ company: 'Acme', title: 'Summer Intern', startDate: '2025-06', endDate: '2025-08' }];
  assert.equal(onAcme(p, q), 'Yes');
  assert.equal(onAcme(p, 'Have you applied to Acme before?'), 'No');
  assert.equal(onAcme(p, 'Have you applied to or worked for Acme in the last 12 months?'), null);
  // Not known whether you worked there: no No.
  p.experience = [];
  p.compliance.previouslyEmployed = '';
  assert.equal(onAcme(p, q), null);
});

test('applied here before: a list with more than one Yes, by when it was', () => {
  const MW = opts('Yes - in a previous year', 'Yes- this year', 'No'); // Marshall Wace
  const q = 'Have you applied to Acme before?';
  const at = (log, options = MW) => onAcme(says('No'), q, { log, options });
  assert.equal(at([ANALYST]), 'Yes- this year');
  assert.equal(at([ANALYST, LAST_YEAR]), 'Yes- this year');
  assert.equal(at([LAST_YEAR]), 'Yes - in a previous year');
  // March 2026, now December: this year, and last year's intake. Which of them they mean is theirs to say.
  assert.equal(at([sent('Analyst', 2026, 3, 2)]), null);
  const WHEN = opts('No', 'Yes, within the last 12 months', 'Yes, more than 12 months ago');
  assert.equal(at([ANALYST], WHEN), 'Yes, within the last 12 months');
  assert.equal(at([LAST_YEAR], WHEN), 'Yes, more than 12 months ago');
  assert.equal(at([LAST_YEAR], opts('Yes, in the last 6 months', 'No')), null);
  assert.equal(at([ANALYST], opts('Yes (please give details below)', 'No')), 'Yes (please give details below)');
  // The one Yes there is says more than the log does.
  const DOWN = opts('Yes, and I was unsuccessful', 'No');
  assert.equal(at([ANALYST], DOWN), null);
  assert.equal(at([LAST_YEAR], DOWN), 'Yes, and I was unsuccessful');
  assert.equal(at([ANALYST], opts('Yes, through an agency', 'Yes, directly', 'No')), null);
  assert.equal(at([ANALYST], opts('Yes', 'No', 'Cannot Recall')), 'Yes');
  assert.equal(at([], MW), 'No');
});

test('applied here before: a firm of a like name, and one whose button was only pressed', () => {
  const sister = { ...ANALYST, firm: 'Acme Securities' };
  const pressed = { ...ANALYST, state: 'pressed' };
  const why = (question, app) =>
    fields.leftWhy('compliance.previouslyApplied', says('No'), {
      question: util.normalize(question),
      asked: question,
      kind: 'radio',
      today: DEC,
      employer: { name: 'Acme', names: ['Acme'] },
      appliedHere: [app],
    });
  const [plain, group] = [
    'Have you applied to Acme before?',
    'Have you applied to Acme or any of its affiliates before?',
  ];
  // It is another firm, unless the question names it. Whether it is an affiliate is for you to say.
  assert.equal(onAcme(says('No'), plain, { log: [sister] }), 'No');
  assert.equal(onAcme(says('No'), 'Have you applied to Acme or Acme Securities before?', { log: [sister] }), 'Yes');
  assert.equal(onAcme(says('No'), group, { log: [sister] }), null);
  assert.equal(why(group, sister), 'alike');
  // Nobody saw it go: neither a Yes nor a No.
  assert.equal(onAcme(says('No'), plain, { log: [pressed] }), null);
  assert.equal(why(plain, pressed), 'pressed');
  assert.equal(onAcme(says('No'), plain, { log: [pressed, LAST_YEAR] }), 'Yes');
});

test('applied here before: which and when, in a box of its own', () => {
  const both = [ANALYST, LAST_YEAR];
  const box = (q, log, more) => onAcme(says('No'), q, { log, kind: 'textarea', ...more });
  const graham = 'Have you ever applied for Acme employment before? If yes, please list dates and position.';
  assert.equal(box(graham, [ANALYST]), 'Operations Analyst, December 2026');
  assert.equal(box(graham, both), 'Operations Analyst, December 2026; Data Engineer, October 2025');
  assert.equal(box(graham, []), 'No');
  assert.equal(box('Have you applied to Acme before?', [ANALYST]), 'Yes');
  assert.equal(
    box('If you have applied to Acme before, please give details', [ANALYST]),
    'Operations Analyst, December 2026',
  );
  assert.equal(box('Which other roles have you applied for here?', both), 'Operations Analyst; Data Engineer');
  assert.equal(
    box('Which other roles have you applied for here?', [{ ...ANALYST, same: true }, LAST_YEAR]),
    'Data Engineer',
  );
  // The box after it ("If yes, …"), which goes by the question before it too.
  const after = (q, log, about = 'have you applied to acme before') => box(q, log, { part: 'details', about });
  assert.equal(after('If yes, please provide details', [ANALYST]), 'Operations Analyst, December 2026');
  assert.equal(after('If yes, when did you apply?', both), 'December 2026; October 2025');
  assert.equal(after('If yes, which role?', both), 'Operations Analyst; Data Engineer');
  assert.equal(
    after('If yes, which role?', both, 'have you applied to us in the last 12 months'),
    'Operations Analyst',
  );
  assert.equal(after('If yes, please provide details', []), null);
  // What the log hasn't got, and what won't fit: yours.
  assert.equal(after('If yes, please provide your candidate reference number', [ANALYST]), null);
  assert.equal(after('If yes, what has changed since your last application?', [ANALYST]), null);
  assert.equal(after('If yes, which team?', [ANALYST]), null);
  assert.equal(box('How many times have you applied to Acme?', [ANALYST]), null);
  // (DivcoWest's.)
  const frame = 'If yes, please share for which role and estimated time frame.';
  assert.equal(after(frame, [ANALYST]), 'Operations Analyst, December 2026');
  // When you applied isn't when they met you.
  const met = [{ ...ANALYST, reached: 'interview' }];
  assert.equal(after('If yes, when?', met, 'have you interviewed with acme before'), null);
  assert.equal(after('If yes, which role?', [{ ...ANALYST, role: '' }]), null);
  assert.equal(
    after('If yes, please provide details', both, undefined),
    'Operations Analyst, December 2026; Data Engineer, October 2025',
  );
  assert.equal(
    onAcme(says('No'), graham, { log: both, kind: 'text', maxLength: 40 }),
    'Operations Analyst, December 2026',
  );
  assert.equal(onAcme(says('No'), graham, { log: both, kind: 'text', maxLength: 10 }), null);
});

test('worked here before: this employer among your jobs, however the question names it', () => {
  const p = british();
  p.compliance.previouslyEmployed = 'No';
  p.experience = [
    { company: 'Acme Capital Ltd', title: 'Summer Intern', startDate: '2025-06', endDate: '2025-08', current: false },
    { company: 'Greggs', title: 'Team Member', startDate: '2025-09', endDate: '', current: true },
  ];
  const worked = (q, more) => onAcme(p, q, { type: 'compliance.previouslyEmployed', ...more });
  for (const q of [
    'Have you worked for us before?',
    'Have you previously worked here?',
    'Are you a current or former employee of Acme?',
    'Are you a current or former Acme employee?',
    'Have you previously completed an internship or work experience at Acme?',
    'Have you ever been employed by our company?',
    'Have you previously been employed by Acme Capital?',
  ])
    assert.equal(worked(q), 'Yes', q);
  assert.equal(worked('Are you currently employed by Acme?'), 'No');
  assert.equal(worked('Do you currently work for us?'), 'No');
  // Another employer, or nobody's name known: what the profile says.
  assert.equal(worked('Have you worked for us before?', { employer: { name: 'Fabrikam', names: ['Fabrikam'] } }), 'No');
  assert.equal(worked('Have you worked for us before?', { employer: null }), 'No');
  // "Citadel" isn't "Citadel Securities".
  assert.equal(
    worked('Have you worked for us before?', {
      employer: { name: 'Acme Capital Securities', names: ['Acme Capital Securities'] },
    }),
    'No',
  );
  // Bridgewater's list of ways: an intern was no full-time employee.
  const WAYS = opts(
    'No',
    'Yes - Full Time Employee',
    'Yes - Temporary Hire',
    'Yes – Intern',
    'Yes - Consultant or Vendor',
  );
  assert.equal(worked('Have you ever worked for Acme before?', { options: WAYS }), 'Yes – Intern');
  p.experience[0].title = 'Operations Assistant';
  assert.equal(worked('Have you ever worked for Acme before?', { options: WAYS }), null);
  assert.equal(worked('Have you ever worked for Acme before?'), 'Yes');
  // An internship there is what it says: not any job.
  assert.equal(worked('Have you previously completed an internship at Acme?'), null);
  // What isn't that work: too long ago, another way of working, somebody else's, or the opposite.
  p.experience[0] = { company: 'Acme', title: 'Summer Intern', startDate: '2024-06', endDate: '2024-08' };
  for (const [q, is] of [
    ['Have you been employed by Acme in the past year?', null],
    ['Have you been employed by Acme in the past three years?', 'Yes'],
    ['Have you ever worked for Acme as a contractor?', null],
    ['Have you previously been employed by us on a full-time basis?', null],
    ['Have you ever worked for Acme as an employee, intern or contractor?', 'Yes'],
    ['Have you worked for Acme in any capacity (including as a contractor)?', 'Yes'],
    ['I was previously employed directly by Acme, not as a sub-contractor.', 'Yes'],
    ['Have you worked for an Acme customer in the past ten years?', null],
    ['Have you previously worked for an Acme company?', 'Yes'],
    ['Have you ever worked for a health insurance company?', null],
    ['Have you ever worked for our company under a different name?', null],
    ['Have you ever been employed by the U.S. Government in a civilian or military capacity?', null],
    ['Were you previously employed by Acme and dismissed for misconduct?', null],
    ['I have not previously worked for Acme', 'No'],
  ])
    assert.equal(worked(q), is, q);
  const note =
    'Have you worked for Fabrikam within the past two years? If you have not worked for it, please select “No.”';
  assert.equal(worked(note), 'No');
  // One you still have.
  p.experience[0] = { company: 'Acme', title: 'Placement Student', startDate: '2026-09', endDate: '', current: true };
  assert.equal(worked('Are you currently employed by us?'), 'Yes');
  assert.equal(worked('Are you a current or former employee?'), 'Yes');
});
