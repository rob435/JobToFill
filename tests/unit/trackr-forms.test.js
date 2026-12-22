'use strict';
// The questions Trackr's UK internship and graduate forms ask, word for word, and what one student's profile puts in
// each: the value or option that goes in, "AI" for a question the AI may answer, "left" for one that is the person's.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');

const { fields, decide } = load();
for (const f of ['ai', 'letter', 'answers']) require('../../extension/lib/' + f + '.js');
const { answers } = globalThis.JTF;

const TODAY = new Date(2026, 11, 21);
const YN = ['Yes', 'No'];

/** A British student at UCL, on course for a 2:1, with nine GCSEs and three A-levels and a job offer from nobody. */
function student() {
  const p = fields.createProfile('Student');
  Object.assign(p.personal, { firstName: 'Ada', lastName: 'Lovelace', nationality: 'British' });
  Object.assign(p.contact, { email: 'ada@example.com', phone: '+44 7700 900123' });
  Object.assign(p.address, {
    line1: '12 Gower Street',
    city: 'London',
    postalCode: 'WC1E 6BT',
    country: 'United Kingdom',
  });
  p.education = [
    {
      ...{ school: 'University College London', degree: 'BSc', field: 'Economics', gpa: '2:1 (predicted)' },
      ...{ location: 'London, United Kingdom', startDate: '2024-09', endDate: '2027-06' },
    },
    {
      ...{ school: 'Highbury Grove School', degree: 'A-levels', field: 'Mathematics, Further Mathematics, Economics' },
      ...{ gpa: 'A*, A*, A', location: 'London, United Kingdom', startDate: '2021-09', endDate: '2023-07' },
    },
    {
      ...{ school: 'Highbury Grove School', degree: 'GCSEs', gpa: '' },
      field:
        'Mathematics (9), English Language (7), English Literature (6), Physics (8), Chemistry (8), Biology (7), History (6), French (6), Computer Science (9)',
      ...{ location: 'London, United Kingdom', startDate: '2016-09', endDate: '2021-07' },
    },
  ];
  p.experience = [{ company: 'Finch & Partners', title: 'Summer Analyst', startDate: '2026-06', endDate: '2026-08' }];
  p.skills = 'Python, SQL, Excel';
  p.languages = 'English, Spanish';
  Object.assign(p.job, {
    ...{ authorized: 'Yes', sponsorship: 'No', startDate: '2027-06-28', locations: 'London, New York' },
    ...{ noticePeriod: 'None', nonCompete: 'No', yearsExperience: '1', relocate: 'Yes' },
  });
  Object.assign(p.eeo, { gender: 'Male', race: 'White – British' });
  for (const k of ['criminal', 'previouslyEmployed', 'relativesAtCompany']) p.compliance[k] = 'No';
  return p;
}

/** What a page of these questions gets, one [question, kind, options, help] each. */
function page(rows, p = student(), context = {}) {
  const descs = rows.map(([question, kind = 'text', options = null, signals = {}]) =>
    desc({ question, ...signals }, { kind, options: options ? opts(...options) : null }),
  );
  return decide
    .page(descs, p, {
      docs: { resume: true },
      context: { today: TODAY, jobContext: true, jobLocation: 'London, United Kingdom', ...context },
      withheld: (item) => answers.withheld(item, ''),
    })
    .map((e, i) => {
      if (e.action === 'upload') return e.type;
      if (e.picked && e.picked.length) return e.picked.map((k) => rows[i][2][k]).join('; ');
      if (e.action === 'fill' && !(rows[i][2] || []).length) return e.text;
      return e.ai && !e.withheld ? 'AI' : 'left';
    });
}
const answer = (question, kind, options, signals, p, context) =>
  page([[question, kind, options, signals]], p, context)[0];

/** Every row of `cases` ([question, kind, options, expected, signals?]) at once, so one run shows all that is wrong. */
function check(cases, p, context) {
  const wrong = cases
    .map(([q, kind, options, want, signals]) => ({
      q: q.slice(0, 100),
      want,
      got: answer(q, kind, options, signals, p, context),
    }))
    .filter((c) => c.got !== c.want);
  assert.deepEqual(wrong, []);
}

test('Trackr’s forms: a question that only shares a word with your profile never gets its value', () => {
  check([
    [
      'Are you currently participating in the Sponsors for Educational Opportunity (SEO) program?',
      'combobox',
      YN,
      'AI',
    ],
    ['Please explain your interest in New York.', 'textarea', null, 'AI'],
    ['Please provide details of the university modules you are currently taking.', 'textarea', null, 'AI'],
    ['Primary Location of Interest', 'combobox', ['Chicago', 'London', 'New York'], 'London'],
    ['Sex Assigned at Birth (required for health benefits)', 'combobox', ['Female', 'Male'], 'Male'],
    [
      'Undergraduate degree GPA (or current GPA if currently enrolled in undergrad).',
      'select',
      ['>=3.7', '3.5 - 3.7', '3.0-3.4', '<2.5'],
      'left',
    ],
    ['Please state which subject you are currently studying', 'textarea', null, 'Economics'],
    ['What grade did you achieve at University?', 'radio', ['1st Class', '2:1', '2:2'], '2:1'],
    [
      'What are your achieved/predicted grades at College and University?',
      'textarea',
      null,
      [
        'BSc Economics, University College London, September 2024 – June 2027 (expected), 2:1 (predicted)',
        'A-levels (Mathematics, Further Mathematics, Economics), Highbury Grove School, September 2021 – July 2023, A*, A*, A',
        'GCSEs (Mathematics (9), English Language (7), English Literature (6), Physics (8), Chemistry (8), Biology (7), History (6), French (6), Computer Science (9)), Highbury Grove School, September 2016 – July 2021',
      ].join('\n'),
    ],
    ['GPA/Grade (Major) Achieved', 'number', null, 'left'],
    ['GPA/Grade (Cumulative) Total', 'number', null, 'left'],
    [
      'If applicable, please indicate if you hold any additional passports',
      'select',
      ['Afghanistan', 'France', 'Ireland', 'United Kingdom'],
      'left',
    ],
    [
      'If you are currently employed, what is the length of your notice period or non compete (weeks and months)?',
      'textarea',
      null,
      'None',
    ],
    [
      'If you are an undergraduate considering a master’s degree following graduation, when is your potential master’s graduation date?',
      'combobox',
      ['May 2027', 'June 2027', 'June 2028'],
      'AI',
    ],
    [
      'Please indicate years experience in related field (including internships)',
      'select',
      ['0-1', '1-2', '2-3', '3-5', '5-7', '7+'],
      '0-1',
    ],
    [
      'Please select the track that you feel best aligns with your skills and interests',
      'checkboxes',
      ['C++ -- Roles involving real time, distributed systems', 'Python -- Roles involving applications'],
      'AI',
    ],
    [
      'Engineering Discipline Which engineering discipline are you most interested in developing within',
      'radio',
      ['Structural Design', 'Civil Infrastructure Design', 'Unsure / Open to Either'],
      'AI',
    ],
    [
      'Degree Status * ? Please indicate whether degree completed or in progress.',
      'select',
      ['Graduated', 'Incomplete', 'Now Attending/Enrolled', 'On Hold'],
      'Now Attending/Enrolled',
    ],
    [
      'Do you have in-depth experience with at least one major programming language and exposure to object-oriented programming (e.g., C#, Java or C++)? Please provide details',
      'textarea',
      null,
      'AI',
    ],
    [
      'Which programming language would you like to work with during your internship?',
      'select',
      ['C++', 'Python'],
      'AI',
    ],
    ['Is English your primary language?', 'combobox', YN, 'Yes'],
    ['If successful, where will you live during your employment?', 'text', null, 'AI'],
    [
      'If your eligibility for employment in the United States is based on a visa, state the type of visa and expiration date of such visa',
      'text',
      null,
      'N/A',
    ],
    ['Visa / Permit details', 'textarea', null, 'British citizen (no visa needed)'],
    ['Do you have a clean criminal record (excluding spent convictions and traffic offenses)?', 'combobox', YN, 'Yes'],
    [
      'Have you previously taken part in an FT Early careers programme? e.g. FT Talent Challenge, FT News School, work experience etc.',
      'combobox',
      YN,
      'AI',
    ],
    [
      'Please confirm that you understand the following and meet this criteria: This role is part of StepStone’s First STEP Program. The anticipated start date for this position is August 2027 and is open to any undergraduate.',
      'combobox',
      YN,
      'left',
    ],
    [
      'Right to work Do you have permanent and unrestricted right to work in the UK for the duration of your employment, without requiring current or future visa sponsorship?',
      'radio',
      YN,
      'Yes',
    ],
    [
      'Do you have the permanent and unrestricted right to work in the UK for a minimum of 3 years?',
      'radio',
      YN,
      'Yes',
    ],
  ]);
});

test('Trackr’s forms: what the profile says decides those answers', () => {
  const p = student();
  p.compliance.criminal = 'Yes';
  assert.equal(answer('Do you have a clean criminal record?', 'combobox', YN, {}, p), 'left');
  p.eeo.genderIdentitySame = 'No';
  assert.equal(answer('What is the gender you were assigned at birth?', 'combobox', ['Female', 'Male'], {}, p), 'left');
  assert.equal(answer('Gender', 'combobox', ['Female', 'Male'], {}, p), 'Male');
  p.personal.nationality = 'British, Irish';
  const passports = 'If applicable, please indicate if you hold any additional passports';
  assert.equal(answer(passports, 'select', ['France', 'Ireland', 'United Kingdom'], {}, p), 'Ireland');
  p.languages = 'Spanish (native), English (C1)';
  assert.equal(answer('Is English your primary language?', 'combobox', YN, {}, p), 'No');
  p.languages = 'English (C1), Spanish (native)';
  assert.equal(answer('Is English your primary language?', 'combobox', YN, {}, p), 'No');
  // On a visa here: its details are yours to give, never "N/A".
  p.personal.nationality = 'Indian';
  p.job.countries = '';
  assert.notEqual(answer('Visa / Permit details', 'textarea', null, {}, p), 'N/A');
});
