'use strict';
// The questions Trackr's UK internship and graduate forms ask, word for word, and what one student's profile puts in
// each: the value or option that goes in, "AI" for a question the AI may answer, "left" for one that is the person's.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');

const { fields, decide, matcher } = load();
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
    ...{ noticePeriod: 'None', nonCompete: 'No', yearsExperience: '1', relocate: 'Yes', onsite: 'Yes' },
  });
  Object.assign(p.eeo, { gender: 'Male', race: 'White – British' });
  for (const k of ['criminal', 'previouslyEmployed', 'relatives', 'governmentOfficial', 'familyGovernmentOfficial'])
    p.compliance[k] = 'No';
  return p;
}

/** What a page of these questions gets, one [question, kind, options, help] each. */
function page(rows, p = student(), context = {}) {
  const descs = rows.map(([question, kind = 'text', options = null, signals = {}]) =>
    desc({ question, ...signals }, { kind, options: options ? opts(...options) : null }),
  );
  return decide
    .page(descs, p, {
      docs: { 'file.resume': true, 'file.coverLetter': true },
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
    ['Sex Assigned at Birth (required for health benefits)', 'combobox', ['Female', 'Male'], 'left'], // see below
    ['If applicable, which US state do you reside in?', 'combobox', ['Alabama', 'Alaska', 'New York'], 'left'],
    [
      'Are you subject to any conditions, whether or not tied to your current visa status, that would require you to depart the United States for a certain period of time in the future?',
      'textarea',
      null,
      'No',
    ],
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
  // Your sex at birth is your gender's only once you have said they are the same.
  for (const [same, want] of [
    ['No', 'left'],
    ['', 'left'],
    ['Yes', 'Male'],
  ]) {
    p.eeo.genderIdentitySame = same;
    assert.equal(answer('What is the gender you were assigned at birth?', 'combobox', ['Female', 'Male'], {}, p), want);
  }
  p.eeo.genderIdentitySame = 'Prefer not to say';
  const birth = ['Female', 'Male', "I don't wish to answer"];
  assert.equal(answer('Sex Assigned at Birth', 'combobox', birth, {}, p), birth[2]);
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

const ALEVELS = 'Mathematics A*, Further Mathematics A*, Economics A';
const GCSES =
  'Mathematics 9, English Language 7, English Literature 6, Physics 8, Chemistry 8, Biology 7, History 6, French 6, Computer Science 9';

test('Trackr’s forms: school results come from your A-levels and GCSEs, never from your degree class', () => {
  check([
    ['Have you achieved at least 5 GCSEs, grades 9-4 (A*-C)?', 'radio', YN, 'Yes'], // Menzies
    [
      'Have you achieved or predicted to achieve at least 2 A-Levels (A*-C) and one other A-Level or equivalent?',
      'radio',
      YN,
      'Yes',
    ],
    [
      'Do you hold a minimum of 7 GCSEs or 6 National 5s at Grade 5 (C) or above including Maths, English, and at least one Science?',
      'radio',
      YN,
      'Yes',
    ], // Armstrong Watson
    [
      'Do you hold a minimum of 96 UCAS points obtained at A Level or equivalent Level 3 qualifications across a maximum of three subjects, or from Scottish Highers / Advanced Highers across a maximum of five subjects?',
      'radio',
      YN,
      'Yes',
    ],
    ['Have you achieved a grade A at Maths A-Level (or Further Maths or Statistics)', 'radio', YN, 'Yes'], // Acturis
    ['Do you have GCSE Maths and English at grade C/4 or above?', 'radio', YN, 'Yes'],
    ['What A-levels did you study? Please confirm both subjects and grades', 'textarea', null, ALEVELS],
    ['Please provide your GCSE subjects and results', 'textarea', null, GCSES],
    ['Please list subjects and grades', 'textarea', null, `A-levels: ${ALEVELS}\nGCSEs: ${GCSES}`], // Menzies
    [
      'Please provide GCSE results or predicted',
      'radio',
      ['5 x 5s and above', '5 x 6s and above', '5 x 7s and above', '5 x 8s and above', '5 x 9s and above'],
      '5 x 7s and above',
    ], // PKF Smith Cooper
    // …and its A-levels: the best grade among the bands met, never the lowest.
    [
      'Please provide A-Levels or equivalent',
      'radio',
      ['2 x A and above', '2 x B and above', '2 x C and above', '2 x D and below'],
      '2 x A and above',
    ],
    ['UCAS points', 'text', null, '160'],
    ['How many UCAS points do you have?', 'select', ['Below 96', '96-111', '112-127', '128+'], '128+'],
    // The degree's class, from its own menu before it is opened too.
    [
      'Are you expecting to receive, or have you already achieved, a 2.1 or above (or equivalent grade) during your undergraduate studies?',
      'combobox',
      null,
      'Yes',
    ], // Plural
    [
      'Have you obtained or are you on track to obtain a minimum of a 2:2 degree (or equivalent qualification)?',
      'combobox',
      null,
      'Yes',
    ],
    ['Is your Degree Grade actual or predicted?', 'radio', ['Actual', 'Predicted'], 'Predicted'], // SmartestEnergy
    ['Degree classification (achieved or predicted)', 'select', ['First', '2:1', '2:2'], '2:1'],
  ]);
});

test('Trackr’s forms: school results your profile doesn’t settle are the AI’s or yours, never guessed', () => {
  const [five, seven, points] = [
    'Have you achieved at least 5 GCSEs, grades 9-4 (A*-C)?',
    'Do you hold a minimum of 7 GCSEs or 6 National 5s at Grade 5 (C) or above including Maths, English, and at least one Science?',
    'Do you hold a minimum of 96 UCAS points obtained at A Level or equivalent Level 3 qualifications across a maximum of three subjects?',
  ];
  const p = student();
  const gcses = p.education.pop();
  assert.equal(answer(five, 'radio', YN, {}, p), 'AI', 'no GCSEs in the profile');
  assert.equal(answer('Please list subjects and grades', 'textarea', null, {}, p), `A-levels: ${ALEVELS}`);
  const results = (field, gpa = '') => {
    p.education[2] = { ...gcses, field, gpa };
  };
  results('Mathematics (6), English Language (5), Combined Science (4)');
  assert.equal(answer(five, 'radio', YN, {}, p), 'AI', 'the profile may not list them all');
  results('', '9 GCSEs at grades 9–6');
  assert.equal(answer(five, 'radio', YN, {}, p), 'Yes');
  assert.equal(answer(seven, 'radio', YN, {}, p), 'AI', 'which subjects they are in is not said');
  results('Maths C, English C, Science B, History C, Art A, French C, Music B, Spanish C');
  assert.equal(answer(five, 'radio', YN, {}, p), 'Yes', 'letters against the letters the question gives');
  results('Maths 5, English 4, Science 6, History 5, Art 7, French 5, Music 6, Spanish 5');
  assert.equal(answer(seven, 'radio', YN, {}, p), 'AI', 'English is below the bar');
  // A grade in a subject you state is a plain yes or no; one you don't take is not.
  const maths = (g) => (p.education[1].gpa = g);
  maths('B, B, A');
  assert.equal(
    answer('Have you achieved a grade A at Maths A-Level (or Further Maths or Statistics)', 'radio', YN, {}, p),
    'No',
  );
  assert.equal(answer('Have you achieved a grade A at Physics A-Level?', 'radio', YN, {}, p), 'AI');
  maths('D, E, E');
  assert.equal(answer(points, 'radio', YN, {}, p), 'AI', '56 points from A-levels: there may be others');
  // "Have you achieved" is not about grades you are still waiting for.
  maths('A, A, A');
  p.education[1].endDate = '2027-06';
  assert.equal(answer('Have you achieved a grade A at Maths A-Level?', 'radio', YN, {}, p), 'AI');
  assert.equal(
    answer('Have you achieved, or are you predicted, a grade A at Maths A-Level?', 'radio', YN, {}, p),
    'Yes',
  );
});

test('Trackr’s forms: where you are in your studies answers what they ask about it', () => {
  check([
    [
      'Are you currently in your penultimate or last year of university (junior or senior year), or have you already graduated?',
      'combobox',
      null,
      'Yes',
    ], // Plural
    [
      'Are you currently in at least the penultimate year of your university degree (i.e., your second-to-last year or later)?',
      'radio',
      ['YES', 'NO'],
      'YES',
    ], // Burford
    ['Are you in Class of 2028?', 'radio', ['YES', 'NO'], 'NO'], // Ccaventus
    ['I confirm I am a 2nd year university student eligible for a year in industry 2027–2028', 'radio', YN, 'No'], // CFC
    [
      'What year of education are you in?',
      'select',
      ['Year 12', 'Year 13', '1st year', '2nd year', 'Final year'],
      'Final year',
    ],
    ['Are you currently part-way through a Level 7 qualification?', 'radio', YN, 'No'], // Armstrong Watson
    ['Do you have any formal education experience?', 'radio', YN, 'Yes'], // D. E. Shaw
    [
      'Is your degree in a quantitative subject (e.g. Mathematics, Statistics, Physics, Engineering, Computer Science, Economics, Actuarial Science, Financial Mathematics)?',
      'combobox',
      null,
      'Yes',
    ], // Man Group
    ['Is your cumulative undergraduate GPA at or above a 3.5?', 'combobox', null, 'left'], // Lincoln: a 2:1 is no GPA
  ]);
  const p = student();
  Object.assign(p.education[0], { startDate: '2025-09', endDate: '2028-06', field: 'History' });
  check(
    [
      [
        'Are you currently in your penultimate or last year of university, or have you already graduated?',
        'combobox',
        null,
        'Yes',
      ],
      // His year, but whether the course has a year in industry is his to say.
      ['I confirm I am a 2nd year university student eligible for a year in industry 2027–2028', 'radio', YN, 'left'],
      ['Are you in Class of 2028?', 'radio', ['YES', 'NO'], 'YES'],
      ['Is your degree in a quantitative subject (e.g. Mathematics, Statistics, Economics)?', 'combobox', null, 'AI'],
    ],
    p,
  );
  Object.assign(p.education[0], { startDate: '2026-09', endDate: '2029-06', gpa: '3.8' });
  check(
    [
      [
        'Are you currently in your penultimate or last year of university, or have you already graduated?',
        'combobox',
        null,
        'No',
      ],
      ['Is your cumulative undergraduate GPA at or above a 3.5?', 'combobox', null, 'Yes'],
    ],
    p,
  );
});

test('Trackr’s forms: the right to live there for good, a student visa, another nationality', () => {
  const permanent = 'By the time this role commences, will you have the right to live and work permanently in the UK?';
  const visa = 'Do you currently hold a student visa which will allow you to work in the country you are applying for?';
  const expires =
    'If you have a current work authorization/status, when does it expire? (Please enter N/A if you do not require work authorization.)';
  const another = 'Are you, or have you ever been, a Citizen or National of any country besides the UK?';
  const example =
    'Will you now or in the future require sponsorship for employment visa status (e.g., H-1B, E-3, TN visa status)?';
  const residency = 'Do you have Permanent Residency in the United Kingdom?';
  check([
    ['Do you have the right to live and work in the UK?', 'combobox', null, 'Yes'], // Actica
    [permanent, 'radio', YN, 'Yes'], // Volcore
    [residency, 'radio', YN, 'Yes'], // Armstrong Watson
    [visa, 'select', ['Select an option', 'Yes', 'No', 'N/A'], 'N/A'], // Squarepoint
    [expires, 'text', null, 'N/A'], // Akuna
    [another, 'radio', YN, 'left'], // Actica: a nationality you used to have isn't in your profile
    [example, 'combobox', null, 'No'], // William Blair, London: the H-1B is only its example
  ]);
  // The same H-1B on a job in the US is no example.
  assert.equal(answer(example, 'radio', YN, {}, student(), { jobLocation: 'Chicago, IL' }), 'Yes');

  // On a visa: the right to work now, and nothing in the profile that says for how long.
  const visaHolder = student();
  visaHolder.personal.nationality = 'Indian';
  check(
    [
      ['Do you have the right to live and work in the UK?', 'combobox', null, 'Yes'],
      [permanent, 'radio', YN, 'AI'],
      [residency, 'radio', YN, 'AI'],
      [visa, 'select', ['Select an option', 'Yes', 'No', 'N/A'], 'AI'],
      [another, 'radio', YN, 'Yes'],
    ],
    visaHolder,
  );
  Object.assign(visaHolder.job, { authorized: 'No', sponsorship: 'Yes', workCountries: 'India' });
  check(
    [
      [permanent, 'radio', YN, 'No'],
      [residency, 'radio', YN, 'No'],
    ],
    visaHolder,
  );
});

test('Trackr’s forms: working there now, people you know there and who referred you', () => {
  const lidl = 'Are you currently directly employed by Lidl?';
  const internal = 'Are you an internal applicant?';
  check([
    [lidl, 'combobox', null, 'No'],
    [internal, 'radio', YN, 'No'], // Armstrong Watson
    ['Are you a current OCU Group Employee?', 'radio', YN, 'No'],
    // Someone met at an event counts, which no relatives there says nothing of.
    ['Do you know anybody who works for SMBC?', 'text', null, 'left'],
    ['Do you know anyone at First Analysis?', 'radio', YN, 'left'],
    [
      'Were you referred to this role by a current Tower Research Capital employee? If so, please provide their name.',
      'text',
      null,
      'No',
    ],
    [
      'Are you or have you been entrusted with a position or function in any government, international organization (such as the UN or World Bank), or state-controlled or state-owned bank, brokerage firm, or other enterprise?',
      'combobox',
      null,
      'No',
    ], // Tower
    [
      'Are you an immediate family member of someone holding such a position? An Immediate family member is a parent, sibling, spouse or domestic partner, child, or in-law.',
      'combobox',
      null,
      'No',
    ],
    ['Who is your current or previous employer?', 'text', null, 'Finch & Partners'], // Stripe
    ['What is your current or previous job title?', 'text', null, 'Summer Analyst'],
  ]);
  const found = student();
  found.job.referralSource = 'Trackr';
  check(
    [
      [
        'Did a current Lidl employee refer you to this vacancy? If so, please provide their full name.',
        'text',
        null,
        'No',
      ],
      // Nobody told you about Akuna: nothing to give.
      ['If you heard about Akuna through an Akuna employee, please list their name', 'text', null, 'left'],
      ['If referred by a StepStone employee, please list their full name below.', 'text', null, 'left'],
      [
        'How did you hear about our Year in Industry placement opportunity? If you saw the vacancy advertised through your university, please specify the university name and where you saw the advert (e.g. careers portal, university email, placement team or careers fair).',
        'textarea',
        null,
        'Trackr',
      ], // Mountain Warehouse
      [
        'How did you hear about us, and why do you want to spend your summer working with our team here?',
        'textarea',
        null,
        'AI',
      ],
    ],
    found,
  );
  // Your work history comes before what you said of employers in general.
  const there = student();
  there.experience.push({
    company: 'Lidl GB',
    title: 'Customer Assistant',
    startDate: '2023-09',
    endDate: '',
    current: true,
  });
  check(
    [
      [lidl, 'combobox', null, 'Yes'],
      ['Have you ever worked for Lidl?', 'radio', YN, 'Yes'],
      ['Have you ever worked for Aldi?', 'radio', YN, 'No'],
      ['Are you currently directly employed by Aldi?', 'combobox', null, 'No'],
    ],
    there,
  );
  // …and with nothing said of employers, no job now is a No, a job somewhere is for you to say.
  there.compliance.previouslyEmployed = '';
  assert.equal(answer(internal, 'radio', YN, {}, there), 'AI');
  there.experience.pop();
  assert.equal(answer(internal, 'radio', YN, {}, there), 'No');
});

test('Trackr’s forms: dates, how long an internship lasts and what comes after it', () => {
  const whole =
    'Are you available for the full duration of the internship programme, from Monday 28 June to Friday 20 August 2027?';
  const nine =
    'Are you able to commit to 9 weeks over June - August 2027? (You will get pro rata annual leave for time off)';
  const blair =
    'The internship is a 9 week placement running from 21 June to 20 August 2027 . Can you confirm that you are available to work on a full-time basis for the duration of the internship with no other obligations (e.g. academic or professional)?';
  const year = 'Will you be available to work full-time from 1 July 2027 to 1 July 2028?';
  const after = 'Will you be available for a full-time role immediately post-internship?';
  check([
    [whole, 'radio', ['YES', 'NO'], 'YES'], // Control Risks
    [nine, 'radio', YN, 'Yes'], // CFC
    [blair, 'combobox', null, 'No'], // from 28 June, a week late
    [year, 'radio', YN, 'Yes'], // Oxford Economics: his degree ends that June
    [after, 'combobox', null, 'Yes'], // Qube RT
    ['Internship Start Date (MM/YYYY)', 'text', null, '06/2027'],
    ['Internship Duration', 'combobox', null, 'AI'],
  ]);
  const second = student();
  second.education[0].endDate = '2028-06';
  second.job.startDate = '2027-06-14';
  check(
    [
      [blair, 'combobox', null, 'Yes'],
      [year, 'radio', YN, 'AI'], // open only to a course with a placement year
      [after, 'combobox', null, 'No'],
      ['Are you able to commit to 12 weeks over July - August 2027?', 'radio', YN, 'Yes'],
    ],
    second,
  );
  second.job.startDate = '2027-08-02';
  check([[nine, 'radio', YN, 'No']], second);

  second.job.internshipLength = '6 months';
  check(
    [
      ['Internship Duration', 'combobox', null, '6 months'],
      [
        'Please indicate your preferred internship duration',
        'select',
        ['Select an option', '3 months', '4 months', '6 months', '6 months+'],
        '6 months',
      ], // Squarepoint
      ['For how many months could you join? (a minimum of 4 is required; 5 or 6 is preferred)', 'text', null, '6'], // DN Capital
      ['Can you commit to a 6 or 12 month internship within your course?', 'text', null, 'Yes'], // Cambridge Associates
    ],
    second,
  );
});

test('Trackr’s forms: a driving licence and marital status, once you say', () => {
  const ocu = 'Do you have a valid UK driving licence or do you plan on obtaining one before you start?';
  const curtins =
    'Driving licence Do you hold a full UK (or Ireland if applying for Dublin) driving licence, or are you working towards obtaining one?';
  const car =
    'This position requires a driving licence and travel to clients sites. Do you currently own a vehicle, or do you plan on acquiring one if you are to be successful in securing a role?';
  const levels = ['Yes', 'Currently learning', 'No'];
  const drives = (said, rows) => {
    const p = student();
    p.job.drivingLicence = said;
    check(
      rows.map(([q, options, want]) => [q, 'radio', options, want]),
      p,
    );
  };
  drives('', [
    [ocu, YN, 'AI'],
    [curtins, levels, 'AI'],
  ]);
  drives('Full', [
    [ocu, YN, 'Yes'],
    [curtins, levels, 'Yes'],
    [car, YN, 'AI'],
  ]);
  drives('Provisional', [
    [ocu, YN, 'Yes'],
    [curtins, levels, 'Currently learning'],
    ['Do you hold a full UK driving licence?', YN, 'No'],
  ]);
  drives('No', [
    [ocu, YN, 'left'], // whether you plan to get one is yours to say
    [curtins, levels, 'No'],
    ['Do you hold a full UK driving licence?', YN, 'No'],
  ]);

  // Monitoring data: nothing until you give it, and never the AI's.
  const statuses = ['Single', 'Married / Civil Partnership', 'Co-habiting', 'Divorced', 'Prefer not to say'];
  const p = student();
  assert.equal(answer('Marital Status', 'select', statuses, {}, p), 'left');
  const picks = {
    Single: 0,
    Married: 1,
    'In a civil partnership': 1,
    'Living with a partner': 2,
    'Prefer not to say': 4,
  };
  for (const [said, i] of Object.entries(picks)) {
    p.eeo.maritalStatus = said;
    assert.equal(answer('Marital Status', 'select', statuses, {}, p), statuses[i], said);
  }
});

test('Trackr’s forms: names, where you live, pay and offers', () => {
  check([
    [
      'We care about addressing everyone correctly. To help us get it right, please write out how your name is pronounced phonetically to share with the hiring team.',
      'text',
      null,
      'left', // it used to get the phone number
    ],
    ['Name Pronunciation ? Feel free to include the pronunciation of your name.', 'text', null, 'left'],
    ['Suffix', 'select', ['Jr.', 'Sr.', 'IV'], 'left'],
    ['Mobile/Alternate Phone', 'text', null, 'left'],
    ['I have a preferred name', 'select', ['Please Select', 'Yes', 'No'], 'No'],
    [
      'What is your legal first name? (Please also ensure that you input your legal first name in the *first name* field above).',
      'text',
      null,
      'Ada',
    ], // Akuna
    [
      'Do you have a preferred name, other than the name indicated above? If yes, please indicate that name below.',
      'text',
      null,
      'No',
    ],
    ['Personal email address - not a university or school email', 'text', null, 'ada@example.com'],
    ['College Email Address (must end in .edu)', 'text', null, 'left'],
    [
      'Please select your country of residence from the list below. Pinterest typically requires employees to work and reside in the country of their employment. Certain geographies may also have provincial requirements.',
      'combobox',
      null,
      'United Kingdom',
    ],
    ['Please select your current age category', 'select', ['16 to 24', '25 to 29'], 'left'],
    [
      'Can you write in fluent English to communicate complex business terms effectively without hesitation?',
      'radio',
      YN,
      'Yes',
    ],
    ['Please provide your standardized test score information (ACT and/or SAT).', 'text', null, 'left'], // Lincoln
    ['Are you able to work full-time in our London office?', 'radio', ['YES', 'NO'], 'YES'], // Burford
    [
      'This role requires regular attendance at the office location you have applied to. Are you able to meet this requirement from the start date?',
      'radio',
      YN,
      'Yes',
    ], // Armstrong Watson
  ]);
  const p = student();
  Object.assign(p.job, { salary: '45000', otherOffers: 'Yes, Acme, deadline 1 November', satScore: '1500/1600' });
  check(
    [
      [
        'To ensure our compensation is aligned with your expectations, please indicate your compensation expectations (base and bonus). this can be a range or a fixed figure. (Optional Question)',
        'text',
        null,
        '45000',
      ], // Squarepoint
      [
        'Do you currently have an offer? If so, what is your deadline to make a decision by?',
        'text',
        null,
        'Yes, Acme, deadline 1 November',
      ],
      ['Please provide your standardized test score information (ACT and/or SAT).', 'text', null, 'SAT: 1500/1600'],
    ],
    p,
  );
});

test('Trackr’s forms: your CV goes in the CV’s box, never in one that fills the form from it or asks for something else', () => {
  const file = (signals) =>
    page([[signals.question || '', 'file', null, signals]], student(), { jobContext: true })[0].replace('AI', 'left');
  const wrong = [
    // Read the CV into the form.
    [{ nearby: 'Autofill from resume Upload your resume here to autofill key application fields.' }, 'left'], // Wincent
    [
      {
        nearby:
          'Click Import Resume to add this information from your resume. You can also enter the information manually in the fields below.',
        id: 'jobPostingApplication_files_resume',
        name: 'file',
      },
      'left',
    ], // Corient
    [{ nearby: 'Apply with resume Upload your resume and we’ll automatically fill out your application' }, 'left'], // CCK
    [
      {
        label:
          'Upload CV and pre-fill your application form To save you time when applying for this role, we will pre-fill your application form with information from your CV.',
      },
      'left',
    ], // Husco
    [{ label: 'Upload a CV to create your profile automatically', id: 'cv' }, 'left'], // William Grant
    // Something else.
    [{ label: 'Photo Choose file', id: 'photo' }, 'left'], // Ccaventus
    [{ nearby: 'Photo' }, 'left'], // Advancy
    [{ label: 'Additional files' }, 'left'], // SmartestEnergy
    [{ label: 'Additional Attachments' }, 'left'], // Molson Coors
    [{ label: 'Other Attachment' }, 'left'], // Cambridge Associates
    [{ nearby: 'Additional Documents', id: 'jobPostingApplication_files_additionalDocument', name: 'file' }, 'left'],
    [
      {
        aria: 'Browse or drop a file',
        title: 'Browse or drop a file',
        nearby: 'Additional Documents',
        section: 'Additional Documents',
        name: 'EAOtherDocumentUploader',
        sectionHelp:
          'Accepted file types: DOCX, PDF, image and text (MSG, PPT and XLS are not allowed for CVs or cover letters)',
      },
      'left',
    ], // Lidl
    [
      {
        label:
          'Belfast applicants – Fair Employment Monitoring Form If you are applying for the Placement Programme based in Belfast, Northern Ireland, please upload your completed Fair Employment Monitoring Form',
      },
      'left',
    ], // Oxford Economics
    [
      {
        label: 'External Recruiters only - additional info please include any supporting documentation Attach',
      },
      'left',
    ], // Actica
    [{ label: 'Your Research (project) proposal' }, 'left'], // Teza
    [{ label: 'Letter of recommendation' }, 'left'], // GP Bullhound
    [{ label: 'Upload Written Reflection' }, 'left'], // D. E. Shaw
    // Yours, however little they say.
    [{ label: 'Attachment', id: 'jobPostingApplication_files_resume', name: 'file' }, 'file.resume'], // Corient
    [{ label: 'Resume Choose file' }, 'file.resume'], // Capula
    [
      {
        aria: 'Browse or drop a file',
        title: 'Browse or drop a file',
        nearby: 'CV',
        section: 'CV',
        name: 'EACVUploader',
      },
      'file.resume',
    ], // Lidl
    [{ label: 'Cover Letter', question: 'Resume / CV', id: 'cover_letter' }, 'file.coverLetter'], // Squarepoint
    [{ nearby: 'Cover Letter', id: 'jobPostingApplication_files_coverLetter', name: 'file' }, 'file.coverLetter'],
    [{ label: 'From Device', id: 'resumeFile' }, 'file.resume'], // Macquarie
  ]
    .map(([signals, want]) => ({ said: signals.label || signals.nearby || signals.aria, want, got: file(signals) }))
    .filter((c) => c.got !== c.want);
  assert.deepEqual(wrong, []);
});

test('Trackr’s forms: what is yours to agree to, and the page’s own controls', () => {
  const type = (question, kind, options, signals = {}, more = {}) =>
    (
      matcher.classify(
        desc(
          { question, ...signals },
          { kind, options: options || kind === 'checkbox' ? opts(...(options || [question])) : null, ...more },
        ),
      ) || {}
    ).type || null;
  const wrong = [
    // Being kept, tracked, passed on or recorded is a choice, never a notice to acknowledge.
    ['I want to be considered for other Job Opportunities.', 'checkbox', null, 'optIn'], // Thales
    ['I consent to receive update messages by email.', 'checkbox', null, 'optIn'],
    [
      'Are you interested in being considered for other positions at Nordic Semiconductor as well?',
      'radio',
      YN,
      'optIn',
    ],
    ['Would you like to be considered for an opportunity in another sector?', 'combobox', YN, 'optIn'], // William Blair
    [
      'Please select how you would like to be contacted to receive further communications from mthree about future news, information, events and opportunities.',
      'checkboxes',
      ['by email.', 'by phone.'],
      'optIn',
    ],
    [
      'mthree has merged with Peregrine. By submitting this application, you agree that mthree may share your candidate data with Peregrine clients in the UK so you can be considered for a wider range of opportunities across both organisations. More information can also be found in the privacy policy link…',
      'combobox',
      null,
      'optIn',
    ],
    ['I agree to be tracked through email tracking pixels for personalised communications.', 'checkbox', null, 'optIn'],
    [
      'I have read the Privacy Notice and I do not agree to the recruiter being assisted by an AI-enabled tool in the recruitment process.',
      'checkbox',
      null,
      'optIn',
    ], // Thales puts it beside "…and I agree to…": which of the two is yours to say
    ['Please confirm receipt of AQR’s privacy policies.', 'combobox', YN, 'consent'],
    ['I am aware the job I am applying for is based in Leeds', 'checkbox', null, 'consent'], // TPP
    [
      'Please specifically be advised that interviews conducted during our recruitment process may be subject to audio or video recording.',
      'select',
      ['Opt in', 'Opt out'],
      'consent',
    ], // Squarepoint
    // RBC's list of ethnic groups under a question that never says so: monitoring, so never the AI's.
    [
      'Which of the following best describes you?',
      'select',
      [
        'Asian or Pacific Islander',
        'Black or African American',
        'Hispanic or Latino',
        'White or Caucasian',
        'Multiracial',
      ],
      'eeo.race',
    ],
    ['Which of the following best describes you?', 'select', ['Student', 'Graduate', 'Career changer'], null],
    // The page's own.
    ['Chatbot User Input box with Send button', 'text', null, 'page'], // Phenom
    ['Tell us about a chatbot you have built', 'text', null, null],
    ['Security Check * 2 × 4 =', 'number', null, 'securityCheck'], // Arctic Lake
    ['Keywords', 'text', null, 'page', { placeholder: 'Keyword' }], // Veeva
    ['Line of Business', 'checkboxes', ['Audit (10 Results )', 'Tax (5 Results )'], 'page', { ancestors: 'facets' }],
    ['Show remote jobs only', 'checkbox', null, 'page', { ancestors: 'jobSearchFilterSidebar' }],
    ['No records found', 'checkboxes', ['Australia (17)', 'Canada (29)', 'United Kingdom (93)'], 'page'], // WSP
    ['Departments', 'select', ['Any Department', 'Engineering'], 'page'], // VetsEZ
    ['Dropdown to sort jobs by', 'combo', null, 'page'], // Kier
    ['English', 'select', ['English', '日本語'], 'page'], // TikTok
    ['Select a language', 'select', ['English (English)', 'Deutsch (German)'], 'page'], // Deutsche Bank
    ['Fill out application with my resume', 'checkbox', null, 'page'], // Paylocity
    ['Reject', 'checkbox', null, 'page'], // Lidl's cookie banner
    ['Employment Type', 'combobox', ['Permanent', 'Student'], 'optIn', { section: 'Sign up for job alerts' }], // Mercedes
    ['Select how often (in days) to receive an alert', 'number', null, 'optIn', { ancestors: 'savesearch' }], // Exxon
    // …and what only looks like it.
    ['Would you be interested in a full-time return offer?', 'radio', ['No', 'Yes (2027)', 'Yes (2028)'], null], // Wincent
    ['Preferred language for your interview', 'select', ['English', 'Français', 'Deutsch'], null],
    ['Country code', 'select', ['Ireland (353)', 'United Kingdom (44)'], 'phone.countryCode'],
  ]
    .map(([q, kind, options, want, signals]) => ({ q: q.slice(0, 90), want, got: type(q, kind, options, signals) }))
    .filter((c) => c.got !== c.want);
  assert.deepEqual(wrong, []);
});

test('Trackr’s forms: with acknowledgements ticked for you, what only you can promise still waits', () => {
  const act = (question, kind, options) =>
    decide.field(
      // A lone tick box's label is its only option, as the page reader makes it.
      desc({ question }, { kind, options: opts(...(options || [question])) }),
      { type: 'consent', part: null, score: 1 },
      student(),
      {},
      { ctx: { consents: true } },
    ).action;
  // Akuna, StepStone, Dedalus
  const mine = [
    'By submitting this application and answering “yes” below, I acknowledge that this role is my top preference and I will not be considered for other full-time Trading roles at Akuna this recruiting season.',
    'Please confirm that you understand the following and meet this criteria: This role is part of StepStone’s First STEP Program, our entry level early careers program designed for graduating undergraduate students.',
    'I chose this role and personally reviewed this application. It accurately describes my own work and writing, with any coauthors or AI assistance disclosed.',
  ];
  for (const q of mine) assert.equal(act(q, 'combobox', YN), 'leave', q);
  assert.equal(act('I have read the Privacy Notice and I do not agree to its terms', 'checkbox'), 'leave');
  assert.equal(act('I have read and understood the Privacy Policy', 'combobox', YN), 'fill');
});

test('Trackr’s forms, read a second time: what a question asks, not a word in it', () => {
  const p = student();
  Object.assign(p.job, { salary: '45000', otherOffers: 'No', referralSource: 'Trackr', over18: 'Yes' });
  Object.assign(p.job, { internshipLength: '3 months' });
  p.summary = 'Second-year Economics student with an internship in equity research.';
  const cases = [
    // Your agreements and rights: a wrong Yes or No is worse than a blank.
    [
      'To be eligible for this role, you must have the right to work in the UK for the full duration of the London Summer 2027 Internship. Optiver is unable to provide visa sponsorship, visa extension support, or other immigration support for this programme. Please confirm that you meet this requirement?',
      'combobox',
      YN,
      'Yes',
    ], // Optiver
    [
      'Are you currently subject to a confidentiality agreement or any other restrictions that would potentially prevent or limit you from performing your duties or require recusal in certain situations?',
      'combobox',
      YN,
      'No',
    ], // Solomon Partners
    [
      'Are you party to any agreement (e.g., non-compete or non-solicitation), that restricts your ability to perform the job you are applying for?',
      'combobox',
      YN,
      'No',
    ], // Norwest
    [
      'Are you subject to any agreements that may apply to your employment at Bridgewater Associates (e.g. non-compete)?',
      'combobox',
      YN,
      'No',
    ],
    [
      'Do you have any contractual obligations, agreements, relationships, or commitments to another person or entity that would impact, impede or interfere with your ability to join Axon?',
      'combobox',
      YN,
      'No',
    ],
    [
      'Yes, I have read and accept the terms and conditions. I confirm I am eligible to work at AWE.',
      'checkbox',
      ['Yes, I have read and accept the terms and conditions. I confirm I am eligible to work at AWE.'],
      'left',
    ],
    [
      'Do you know any current or former employee or consultant of Point72 or any of its affiliates?',
      'combobox',
      YN,
      'left',
    ],
    // Where, and which.
    [
      'This role is fully site based. Are you comfortable with commuting to the specified location?',
      'combobox',
      YN,
      'Yes',
    ], // Winthrop
    ['Preferred region', 'select', ['East Midlands', 'East of England', 'London', 'North East', 'Wales'], 'London'], // Markel
    [
      'Region',
      'select',
      ['East Anglia', 'East Midlands', 'England', 'Home Counties', 'London', 'Midlands', 'Scotland'],
      'London',
      { name: 'suboption_country' },
    ], // Balfour Beatty
    [
      'Address (Street Address, City, State/Province, ZIP/Postal Code, Country if outside of USA)',
      'text',
      null,
      '12 Gower Street, London, WC1E 6BT, United Kingdom',
    ], // William Blair
    ['First Address Line', 'text', null, '12 Gower Street'], // Lidl
    [
      'Where are you currently studying? Please select a region below.',
      'combobox',
      ['Europe', 'North America', 'United Kingdom'],
      'United Kingdom',
    ], // Optiver
    [
      'Please select the region your college / university is located in.',
      'combobox',
      ['Europe', 'United Kingdom', 'United States'],
      'United Kingdom',
    ], // Atlas SP
    [
      'Please indicate your preferred program date (make sure it matches the location of your university).',
      'combobox',
      ['12 April, London', '19 April, Amsterdam'],
      'AI',
    ],
    ['Test Location', 'select', ['Birmingham', 'Bristol', 'Cambridge'], 'AI'], // TPP
    [
      'On a scale from 0 to 100, how strongly do you prefer one location over the other? Please select a number that best matches your preference',
      'combobox',
      ['0', '50', '100'],
      'left',
    ], // CTC
    ['Where are you based? This role is office-based at our Kent campus', 'text', null, 'London, United Kingdom'], // Holiday Extras
    // Your studies.
    [
      '15. Please confirm your GCSE’s and grades',
      'textarea',
      null,
      'Mathematics 9, English Language 7, English Literature 6, Physics 8, Chemistry 8, Biology 7, History 6, French 6, Computer Science 9',
    ], // Thackray Williams
    [
      '14. Please confirm your A levels and grades',
      'textarea',
      null,
      'Mathematics A*, Further Mathematics A*, Economics A',
    ],
    [
      '13. Please confirm your degree, university, date of completion and grade or predicted grade',
      'textarea',
      null,
      'BSc Economics, University College London, September 2024 – June 2027 (expected), 2:1 (predicted)',
    ],
    [
      'What is your expected grade/GPA? Please provide the scale.',
      'text',
      null,
      '2:1 (predicted), UK degree classification',
    ], // Capula
    [
      'Please indicate your current Grade Point Average (GPA), or equivalent, and the maximum GPA/equivalent on the grading scale used by your institution',
      'text',
      null,
      '2:1 (predicted), UK degree classification',
    ], // Squarepoint
    [
      'What are you on track to receive/ did you receive in your Undergraduate degree?',
      'combobox',
      ['1st', '2:1', '2:2'],
      '2:1',
    ], // Marshall Wace
    [
      'Will you have completed a Level 7, Level 8, or Level 9 qualification in a relevant discipline by or before September 2027?',
      'radio',
      YN,
      'AI',
    ], // Winthrop (Ireland's levels)
    [
      'School Program Notes',
      'textarea',
      null,
      'AI',
      { describedby: '(e.g., special programs, honors tracks, dual degree programs, etc.)' },
    ],
    ['Please give your school reference contact details', 'textarea', null, 'left'], // Vitesse
    ['Still Student?', 'checkbox', ['Still Student?'], 'Still Student?', { section: 'Education' }], // BlockTech
    ['Will you be 18 or over by April 2027?', 'combobox', YN, 'Yes'], // Optiver
    ['If you are under the age of 18, please state your age', 'text', null, 'left'], // Atlas SP
    // Work, offers and money.
    ['What is your preferred internship duration?', 'radio', ['3 months', '6 months', '9 months', 'Other'], '3 months'], // Winthrop
    ['What is your current or more recent job title?', 'text', null, 'Summer Analyst'], // Scale AI
    [
      'What is your base pay expectation? (Please provide in currency where this role is based in, i.e. USD, INR, GBP)',
      'text',
      null,
      '45000',
    ],
    ['What are your current salary expectations?', 'number', null, '45000'], // Civica
    ['Do you currently have any confirmed internship or full-time employment offers?', 'combobox', YN, 'No'], // Optiver
    ['Did someone refer you?', 'combobox', YN, 'No'], // Warburg Pincus
    [
      'Were you referred by a current KBRA employee? If yes, then please indicate the specific KBRA employee. If no, then please say N/A.',
      'text',
      null,
      'N/A',
    ],
    [
      'If you were referred to this program by someone who has accepted an offer to join IMC (for example, an incoming intern or new grad), please list their full name here.',
      'text',
      null,
      'left',
    ],
    ['Recruitment Source', 'combobox', ['LinkedIn', 'Job board', 'Referral'], 'Job board'], // Battery
    [
      'Are you available to start full-time work at this time? (Based on plans for further study)',
      'combobox',
      YN,
      'AI',
    ], // Optiver
    ['Are you available to attend all five days of the program in Amsterdam?', 'combobox', YN, 'AI'], // Optiver
    [
      'Have you ever been discharged from any Employer (whether separated with or without cause or in connection to a layoff, or asked to resign or for any other reason)?',
      'combobox',
      YN,
      'left',
    ], // Atlas SP
    ['Have you ever been involuntarily discharged or asked to resign from a position?', 'combobox', YN, 'left'],
    ['Are you on a Graduate Visa, if yes please state when the visa ends', 'textarea', null, 'No'],
    // In your own words, never a list of skills or your summary.
    [
      'Please describe the most impressive and complex project you have worked on. This can be from previous internships, school projects or personal ones. Tell us what the goal was, the technologies you used, challenges you faced',
      'textarea',
      null,
      'AI',
    ], // Astranis
    [
      'Tell us about yourself and what makes you a great fit for this position? We’re interested in hearing about your skills, work experience, projects, achievements',
      'textarea',
      null,
      'AI',
    ], // Balfour Beatty
    ['Programming skills: Python', 'combobox', ['None', 'Basic', 'Advanced'], 'AI'], // Weiss
    // Your name, asked another way.
    ['4. What is your name (first and last name)', 'text', null, 'Ada Lovelace'], // Thackray Williams
    ['5. What is the best number to contact you on', 'text', null, '+44 7700 900123'],
    ['Legal Name (if different than above)', 'text', null, 'left'], // Cloudflare
    ['Legal First Name (if different from preferred name)', 'textarea', null, 'left'], // DRW
  ];
  check(cases, p);
});

test('Trackr’s forms: a job in the United States and a British student', () => {
  check(
    [
      [
        'Clearance Eligibility: This job may require a security clearance. To help us assess your clearance eligibility, are you a US citizen?',
        'combobox',
        YN,
        'No',
      ], // General Matter
      [
        'This job requires a US Q security clearance—a minimum requirement of which is to be a US Citizen. Can you confirm that you are currently a US Citizen?',
        'combobox',
        YN,
        'No',
      ],
      ['Clearance Eligibility', 'combobox', ['I am eligible', 'I am not eligible'], 'I am not eligible'],
      ['Are you a US citizen or primary resident?', 'combobox', YN, 'No'], // Solomon Partners
      ['Are you a US citizen or lawful permanent resident (green card holder)?', 'select', ['YES', 'NO'], 'NO'],
      [
        'If you need Bridgewater to sponsor you for a visa now or in the future, are you in F-1 status?',
        'combobox',
        YN,
        'No',
      ],
      [
        'If you answered “Yes” above to requiring visa sponsorship now or in the future for work authorization, please respond to the following questions. What is your current immigration status/basis of your current work authorization?',
        'combobox',
        ['F-1 CPT', 'F-1 OPT', 'H-1B', 'Non-immigrant other', 'Not applicable'],
        'Not applicable',
      ], // Akuna
    ],
    student(),
    { jobLocation: 'New York, United States' },
  );
});

test('Trackr’s forms, read a second time: agreements, the page’s own menus and what belongs to someone else', () => {
  const p = student();
  Object.assign(p.eeo, { parentsDegree: 'Yes', hispanic: 'No' });
  p.job.locations = 'London, Manchester';
  check(
    [
      // Yours to accept, whatever the box calls it: never a job preference, a licence or the AI's.
      ['Interview Conduct Policy', 'combobox', YN, 'left'], // IMC
      ['Candidate Personal Data Disclosure', 'combobox', YN, 'left'], // DV Trading
      ['Privacy', 'combobox', YN, 'left'],
      [
        'Please confirm that your name is your legal name as per your identification documents (passport/ drivers licence). If you are selected for the test you need to provide ID to enter the testing centre & that must match the information we give to the provider',
        'combobox',
        YN,
        'left',
      ], // Marshall Wace
      [
        'Please check & confirm all of the above information, including the spelling of personal details, is correct. We will not be able to reset accounts due to input errors.',
        'combobox',
        YN,
        'left',
      ], // Optiver
      [
        'We will only consider you for one role/location at a time. Therefore, if you are interested in multiple roles, please submit an application for your first preference only.',
        'combobox',
        YN,
        'left',
      ], // Optiver
      [
        'I consent to Baird or its affiliated companies contacting me about roles and recruitment activities.',
        'checkbox',
        ['I consent to Baird or its affiliated companies contacting me about roles and recruitment activities.'],
        'left',
      ],
      [
        'I consent to TPP processing my data & contacting me for recruitment purposes',
        'checkbox',
        ['I consent to TPP processing my data & contacting me for recruitment purposes'],
        'left',
      ],
      // Somebody else's, or another job's.
      ['References: Please enter names and contact information', 'textarea', null, 'left'], // Cleveland Research
      [
        'If yes, please provide full details including function held, firm name, start date and end date.',
        'textarea',
        null,
        'left',
      ], // William Blair
      [
        'External Organizations',
        'checkboxes',
        ['Sponsorship for Educational Opportunity (SEO)', 'Out 4 Undergrad (O4U)', 'None of the above'],
        'AI',
        { name: 'Sponsorship for Educational Opportunity (SEO)' },
      ], // Insight Partners
      ['Clubs/Organizations', 'text', null, 'AI'],
      [
        'If you answered "yes" to the question above, please provide the company and job title for the offer.',
        'text',
        null,
        'AI',
      ], // IMC
      [
        'If you answered "yes" to the question above, please provide the program name and the company.',
        'text',
        null,
        'AI',
      ],
      // Diversity: a list of another shape, and one your answer doesn't settle.
      [
        'Ethnicity',
        'radio',
        ['Not Specified', 'Hispanic or Latino', 'Not Hispanic or Latino', 'Prefer not to answer'],
        'Not Hispanic or Latino',
      ], // Insight Partners
      [
        'Parent or guardian qualification',
        'select',
        ['Above degree level (e.g. MA)', 'Degree or equivalent', 'Below degree level', 'Prefer not to say'],
        'left',
      ], // Markel
      // Where.
      [
        'Preferred Squarepoint Office Location (London only)',
        'checkboxes',
        ['Aarhus', 'London', 'Manchester', 'New York'],
        'London',
      ],
      [
        'In addition to the location of this role are there any other locations you would consider working in?',
        'combobox',
        ['Bristol', 'London', 'Manchester'],
        'Manchester',
      ], // OCU
      [
        'Do you hold the right to work in the UK? Please state what passport and/or visa do you hold?',
        'textarea',
        null,
        'British citizen (no visa needed)',
      ], // Capula
    ],
    p,
  );
  // "My answers" ticked for you: what only you can promise still waits, a plain acceptance doesn't.
  const act = (question, options = YN, kind = 'combobox') =>
    decide.page([desc({ question }, { kind, options: opts(...options) })], p, { consents: true })[0].action;
  assert.equal(act('We will only consider you for one role/location at a time.'), 'leave');
  const once =
    'We are only able to consider your application for one role/location in each cycle. Please only submit an application for your first preference.';
  assert.equal(act(once, ['Yes', 'No']), 'leave'); // Maven
  assert.equal(act(once, []), 'leave');
  assert.equal(act('I confirm that this application is my preference for role and location.'), 'leave');
  // A list whose answers say where you are isn't an acknowledgement (Brex), nor is a fact about you (Celonis).
  const office = [
    'Yes, I’m currently located here',
    'Yes, I’d relocate prior to the start of the role',
    'No, I’m not located nearby',
  ];
  const brex =
    'This role requires in-office work three days per week. Do you acknowledge and agree to this requirement?';
  const at = (jobLocation) => answer(brex, 'select', office, undefined, p, { jobLocation });
  assert.equal(at('London, UK'), office[0]);
  assert.equal(at('New York, NY'), 'left', 'which Yes is yours to say');
  assert.notEqual(act(brex.replace('per week.', 'per week (Mon, Wed, Thurs).'), office, 'select'), 'fill');
  assert.equal(act('I confirm that I already have a University Degree (Bachelor/Master) from a University.'), 'leave');
  assert.equal(act('Interview Conduct Policy'), 'fill');
  const tpp = 'I consent to TPP processing my data & contacting me for recruitment purposes';
  assert.equal(act(tpp, [tpp], 'checkbox'), 'fill');
  const baird = 'I consent to Baird or its affiliated companies contacting me about roles and recruitment activities.';
  assert.equal(act(baird, [baird], 'checkbox'), 'leave');
  assert.notEqual(act('Have you ever breached a confidentiality agreement?'), 'fill');
  // The page's own: a job list's menus, a map of offices, a CV reader.
  const type = (signals, spec) => (matcher.classify(desc(signals, spec)) || {}).type || null;
  const list = opts('Discipline', '---All disciplines---', 'Accounting and Finance');
  assert.equal(type({ name: 'discipline' }, { kind: 'select', options: list }), 'page');
  assert.equal(
    type(
      { label: 'Select location', id: 'locations-map-select-59292423' },
      { kind: 'select', options: opts('Derby', 'Leeds') },
    ),
    'page',
  );
  assert.equal(type({ label: 'Import data from my CV' }, { kind: 'file' }), null);
  assert.equal(
    type(
      { label: 'Please upload your CV / resume, and any other files (max 4) you wish to support your application.' },
      { kind: 'file' },
    ),
    'file.resume',
  );
  // "…form_template_field_option_uid" (Dornan) is no user name.
  const uid = 'form_submission[fields_attributes][3][form_template_field_option_uid]';
  assert.notEqual(
    type({ label: 'Department', name: uid }, { kind: 'select', options: opts('BIM', 'Finance') }),
    'account.username',
  );
});

test('Trackr’s forms: a right to work that runs out is no Yes to one that must last', () => {
  const q =
    'To be eligible for this role, you must have the right to work in the UK for the full duration of the London Summer 2027 Internship. Optiver is unable to provide visa sponsorship, visa extension support, or other immigration support for this programme. Please confirm that you meet this requirement?';
  const p = student();
  Object.assign(p.personal, { nationality: 'Indian' });
  Object.assign(p.job, { sponsorship: 'Yes' });
  assert.notEqual(answer(q, 'combobox', YN, undefined, p), 'Yes');
  // Someone from abroad with no right to work in the US, asked if they are a citizen or a resident there.
  const us = { jobLocation: 'New York, United States' };
  assert.equal(answer('Are you a US citizen or primary resident?', 'combobox', YN, undefined, p, us), 'No');
  p.address.country = 'United States';
  assert.notEqual(answer('Are you a US citizen or primary resident?', 'combobox', YN, undefined, p, us), 'No');
});

test('Trackr’s forms: 18 or over, asked either way round', () => {
  const p = student();
  p.job.over18 = 'Yes';
  assert.equal(answer('Are you 18 or over?', 'combobox', YN, undefined, p), 'Yes');
  assert.equal(answer('Are you under 18 years of age?', 'combobox', YN, undefined, p), 'No');
  const accenture =
    'For individuals under the age of 18, we have to confirm that they are legally entitled to work. Are you at least 18 years of age?';
  assert.equal(answer(accenture, 'combobox', YN, undefined, p), 'Yes');
  p.job.over18 = 'No';
  assert.equal(answer('Are you under the age of 18?', 'combobox', YN, undefined, p), 'Yes');
  assert.notEqual(answer('Will you be 18 or over by April 2027?', 'combobox', YN, undefined, p), 'No');
});

// Forms of 80 firms that aren't among those the rules were tuned on (Greenhouse's and Lever's public listings).
test('Forms never seen before: what each question asks, not the word it shares with your profile', () => {
  const p = student();
  Object.assign(p.job, { relocate: 'Yes', onsite: 'Yes', authorized: 'Yes', sponsorship: 'No' });
  p.compliance.previouslyEmployed = 'No';
  p.eeo.hispanic = 'No';
  const NY = { jobLocation: 'New York, United States' };
  const cases = [
    [
      'If you currently work, or have previously worked, at Capital One or a company acquired by Capital One, please provide your Employee ID (EID).',
      'text',
      null,
      'left',
    ],
    [
      'US Export Control laws 2026: Do you hold an ADDITIONAL citizenship, nationality, or permanent residency of any other country that is NOT Iran, Cuba, Syria or North Korea?',
      'select',
      ['N/A', 'Yes', 'No'],
      'No',
    ], // Intercom
    ['Please list any Accounting qualifications that you have obtained.', 'textarea', null, 'AI'], // Canonical
    [
      'In the past ten years, looking only at the time since you graduated your first undergraduate degree, how many companies have you worked for?',
      'select',
      ['0', '1', '2', '3', '4', '5', '6'],
      'AI',
    ],
    [
      'What was your bachelor’s university degree result, or expected result if you have not yet graduated?',
      'text',
      null,
      '2:1 (predicted)',
    ],
    ['Are you currently enrolled in a Dutch university?', 'radio', YN, 'No'], // Catawiki
    [
      'Will you be enrolled at a Dutch university for the duration of your internship, at least 6 months?',
      'radio',
      YN,
      'No',
    ],
    ['Are you currently enrolled at a UK university?', 'radio', YN, 'Yes'],
    [
      'Are you currently enrolled in a PhD program in Computer Science, Economics, Statistics, Operations Research, or a related quantitative field?',
      'select',
      YN,
      'No',
    ], // Instacart
    [
      'Are you currently enrolled in a bachelor’s or master’s degree in Economics or a related field?',
      'select',
      YN,
      'Yes',
    ],
    [
      'Why are you interested in joining Airbnb and specifically this internship? How does your educational background and work experience align with the role?',
      'textarea',
      null,
      'AI',
    ],
    ['In what countries do you have the unrestricted right to work?', 'text', null, 'United Kingdom'], // Elastic
    ['Are you able to work an average of 40 hours per week, Monday through Friday?', 'select', YN, 'AI'], // Epic Games
    ['If not, tell us a bit more about your location or relocation plans', 'textarea', null, 'AI'], // Reddit
    [
      'If your location differs from the location posted on the job description, are you willing to commute and/or relocate for this role? If not, please explain',
      'textarea',
      null,
      'AI',
    ],
    [
      'Candidates must reside in the Greater New York City, NY area to be considered, do you meet these requirements?',
      'select',
      YN,
      'No',
    ], // Fivetran
    [
      'Are you able to provide professional references and criminal record checks? As a regulated bank, we need to ask for it prior to your contract signing.',
      'select',
      YN,
      'left',
    ], // N26
    [
      'What is the address from which you plan on working? If you would need to relocate, please type "relocating".',
      'text',
      null,
      'AI',
    ], // Anthropic
    [
      "I confirm that I'm based in Madrid and am able to work from the Madrid office 3 days per week as required",
      'select',
      YN,
      'No',
    ],
    [
      'Have you held H-1B status, or had an H-1B petition approved on your behalf, within the preceding 6 years for an employer other than a cap exempt institution?',
      'select',
      YN,
      'AI',
      NY,
    ], // Amazon
    [
      'Would you need to relocate to work regularly from this office?',
      'select',
      [...YN, 'Unsure'],
      'Yes',
      { jobLocation: 'Bristol, UK' },
    ],
    [
      'Would you need to relocate to work regularly from this office?',
      'select',
      [...YN, 'Unsure'],
      'No',
      { jobLocation: 'London, UK' },
    ],
    ['If you heard about us through a referral, please state the Brex employee’s name.', 'text', null, 'left'],
    ['What is your GitLab username?', 'text', null, 'left'],
    ['This is a role based in Lahore. Would you be comfortable with this?', 'text', null, 'AI'], // Payoneer
    ['For this position, fluency in Dutch is required. Are you fluent in Dutch?', 'text', null, 'AI'], // Adyen
    // …and close to them, the ones that are still about you.
    ['This is a hybrid role based in London. Where are you based?', 'text', null, 'London, United Kingdom'],
    ['Are you legally able to work 40 hours a week in the UK?', 'select', YN, 'Yes'],
    ['Have you previously worked for us? If so, please give your employee number', 'select', YN, 'No'],
    ['Are you enrolled in a university in the United States?', 'select', YN, 'No'],
    ['Are you currently enrolled at an accredited university?', 'select', YN, 'Yes'],
    [
      'In which countries are you authorised to work?',
      'checkboxes',
      ['United Kingdom', 'United States'],
      'United Kingdom',
    ],
    ['Are you fluent in both English AND Mandarin', 'select', YN, 'AI'], // Coinbase
    ['Are you fluent in English? The entire selective process is conducted in English.', 'select', YN, 'Yes'],
    [
      'What Duolingo sponsored conferences have you attended and/or organizations are you a part of?',
      'text',
      null,
      'AI',
    ],
    [
      'Please identify your ethnicity.',
      'select',
      ['Hispanic or Latino', 'Not Hispanic or Latino', "I don't wish to answer"],
      'Not Hispanic or Latino',
    ],
    ['Please give an overview of your experience and how your skills align to this role.', 'textarea', null, 'AI'], // Monzo
    ['Where are you currently located?', 'radio', ['UK', 'Other'], 'UK'], // Form3
    ['Home Address CEP (Brazil Only)', 'text', null, 'left'], // SoFi
    [
      "(Required if you answered 'yes' to “Have you previously worked at The Trade Desk?”) What was your TTD work email?",
      'text',
      null,
      'AI',
    ],
    [
      'What is the source of your right to work where this role is listed?',
      'select',
      [
        'Citizen or permanent resident where this role is listed',
        'Citizen of a country with an unlimited right to work where this role is listed',
        'Valid visa with permission to work with any employer where this role is listed',
        'I do not currently have an unlimited right to work where this role is listed and will require sponsorship',
      ],
      'Citizen or permanent resident where this role is listed',
    ], // Twilio
    [
      'Will you now or in the future require our company to file a petition or application for employment - based immigration status on your behalf to begin or continue employment with our company?',
      'select',
      YN,
      'Yes',
      NY,
    ], // Match Group
  ];
  const wrong = [];
  for (const [question, kind, options, want, context] of cases) {
    const got = answer(question, kind, options, undefined, p, context);
    if (got !== want) wrong.push([question, got, want]);
  }
  assert.deepEqual(wrong, []);
  // A master's student who lists only the MSc: the bachelor's isn't a No.
  p.education = [{ ...p.education[0], degree: 'MSc' }];
  const bachelors = 'Do you have a bachelor’s degree in Economics or a related field?';
  assert.notEqual(answer(bachelors, 'select', YN, undefined, p), 'No');
});

test('Driving licence, marital status and internship length: an older profile gains them empty and keeps the rest', () => {
  const old = fields.createProfile();
  for (const [part, key] of [
    ['job', 'drivingLicence'],
    ['job', 'internshipLength'],
    ['eeo', 'maritalStatus'],
  ])
    delete old[part][key];
  Object.assign(old.job, { authorized: 'Yes' });
  Object.assign(old.eeo, { gender: 'Female' });
  const now = fields.upgradeProfile(old);
  assert.deepEqual([now.job.drivingLicence, now.job.internshipLength, now.eeo.maritalStatus], ['', '', '']);
  assert.deepEqual([now.job.authorized, now.eeo.gender], ['Yes', 'Female']);
  // Unanswered, they are left for you; marital status never reaches the AI by default.
  assert.equal(answer('Marital Status', 'combobox', ['Single', 'Married'], undefined, now), 'left');
});

test('How to answer is not the question, nor a currency the salary', () => {
  const typeOf = (question, kind, options) =>
    matcher.classify(desc({ question }, { kind, options: options ? opts(...options) : null }))?.type;
  const p = fields.createProfile();
  Object.assign(p.job, { adjustments: 'No', salary: '45000' });
  // Lloyds: the sentence that says when to pick Yes isn't the one asking, so it is still about adjustments.
  const lloyds =
    'Neurodiversity covers a whole range of conditions but is not limited to Autism, Asperger’s Syndrome, ADHD, Dyslexia, ' +
    'Dyscalculia, Dyspraxia. If you have not selected any of the adjustments above or if none of the adjustments shown are ' +
    'relevant we would welcome a further discussion with you regarding the assessment process and what adjustments you feel ' +
    'would be appropriate. Please select yes if that is the case and we will get in touch. Please do not complete the first ' +
    'stage assessment until we have spoken. There is no obligation to disclose this in order to request adjustments for the ' +
    'recruitment process.';
  assert.equal(typeOf(lloyds, 'combobox', ['Yes', 'No']), 'job.adjustments');
  assert.equal(answer(lloyds, 'combobox', ['Yes', 'No'], undefined, p), 'No');
  // BNY: a list of currencies, before it is opened and after; a box asking for the amount in one is still the salary.
  const currency = 'Salary Expectation in Local Currency';
  assert.notEqual(typeOf(currency, 'combobox'), 'job.salary');
  assert.notEqual(typeOf(currency, 'combobox', ['Euro', 'Pound Sterling', 'US Dollar']), 'job.salary');
  assert.equal(typeOf(currency, 'text'), 'job.salary');
});

test('Your primary or top location is the first you prefer; a question about several takes them all', () => {
  const p = fields.createProfile();
  p.job.locations = 'London, New York';
  assert.equal(answer('Primary Location of Interest', 'text', null, undefined, p), 'London');
  assert.equal(answer('What is your top location preference?', 'text', null, undefined, p), 'London');
  assert.equal(answer('Second Preferred Location', 'text', null, undefined, p), 'New York');
  assert.equal(answer('What are your preferred locations?', 'text', null, undefined, p), 'London, New York');
});

test('Asked on an internship’s form of the time after it, or of another box, not of your start date', () => {
  const p = student();
  const at = (question, kind, options, context) => answer(question, kind, options, undefined, p, context);
  const FULL_TIME = [
    'When will you be available to start a permanent, full-time graduate role?', // Squarepoint
    'If offered a full-time position upon graduation, what is your earliest available start date?', // Anthelion
    'A successful internship may lead to consideration for a full-time opportunity. If you were to receive a full-time offer, when would you be available to start?', // Cloudflare
  ];
  const ENROLLED = 'Will you be enrolled in a university at the time of this internship?'; // Cirrus Logic
  // In the penultimate year: the internship next summer, a full-time job only after the degree.
  Object.assign(p.education[0], { startDate: '2025-09', endDate: '2028-06' });
  p.job.startDate = '2027-06-28';
  for (const q of FULL_TIME) assert.equal(at(q, 'text'), 'June 2028', q);
  assert.equal(at('When are you available to start?', 'text'), '28 June 2027');
  assert.equal(at(ENROLLED, 'radio', YN), 'Yes');
  // In the final year, free from the month it starts: "upon graduation" is then, the job after the internship later.
  p.education[0].endDate = '2027-06';
  const intern = { pageTitle: 'Software Engineer Intern' };
  assert.equal(at(FULL_TIME[0], 'text'), '28 June 2027');
  // When the job after the internship could start is yours to say, never the AI's essay…
  assert.equal(at(FULL_TIME[0], 'text', null, intern), 'left');
  assert.equal(at(FULL_TIME[1], 'text', null, intern), '28 June 2027');
  assert.equal(at(FULL_TIME[2], 'text'), 'left');
  // …though a list in words is one it can read.
  const after = ['Immediately after the internship ends', 'Need to return to school and available upon graduation'];
  assert.equal(at(FULL_TIME[2], 'combobox', after), 'AI');
  assert.notEqual(at(ENROLLED, 'radio', YN), 'Yes');
  p.education[0].endDate = '2027-05';
  p.job.furtherEducation = 'Considering';
  assert.notEqual(at(ENROLLED, 'radio', YN), 'No', 'another degree may follow');
  p.job.furtherEducation = 'No';
  assert.equal(at(ENROLLED, 'radio', YN), 'No');
  assert.equal(at('Are you currently enrolled at a university?', 'radio', YN), 'Yes');

  // Octopus: both in one box. Tony Gee's work experience: school years.
  const either = 'When would you be available to start in this position? Or what’s the length of your notice period?';
  assert.equal(at(either, 'textarea'), '28 June 2027');
  assert.notEqual(
    at('Please specify which academic year are you in? (Year 10, Year 11, Year 12 or Year 13)', 'text'),
    '3rd year',
  );
  // Lidl's own box for the number; Jump's other offices are never the job's own.
  p.address.line1 = '12 Gower Street';
  assert.equal(at('House Number', 'text'), '12');
  p.address.line1 = 'Rose Cottage';
  assert.notEqual(at('House Number', 'text'), 'Rose Cottage');
  p.job.locations = 'London, New York';
  const jump =
    'Other than the location posted for this role, please indicate which other locations you are interested in relocating to';
  const offices = ['Chicago', 'New York', 'London', 'Bristol'];
  assert.deepEqual([at(jump, 'checkboxes', offices, { jobLocation: 'London, UK' })].flat(), ['New York']);
  // Akuna: no work permission there, so none to extend.
  p.personal.nationality = 'British';
  const extend =
    'If applicable, please list any extension options for your current work authorization status. (Please enter N/A if you do not require work authorization.)';
  assert.equal(at(extend, 'text', null, { jobLocation: 'Chicago, IL' }), 'N/A');
});

test('Marshall Wace’s “What Masters degree qualification…” is the degree’s name, never a grade or your bachelor’s', () => {
  const p = student();
  const q = 'What Masters degree qualification were you (or do you expect to be) awarded?';
  const list = ['MSc', 'MA', 'MEng', 'MPhil', 'N/A'];
  assert.equal(answer(q, 'combobox', list, undefined, p), 'N/A');
  assert.equal(answer(q, 'combobox', null, undefined, p), 'left', 'nothing typed in a list not yet opened');
  p.education.unshift({ ...p.education[0], degree: 'MSc', startDate: '2027-09', endDate: '2028-09' });
  assert.equal(answer(q, 'combobox', list, undefined, p), 'MSc');
});

/** What one page of several forms gets: [form index, question, kind, options, signals] each. */
function forms(rows, p = student()) {
  const descs = rows.map(([formIndex, question, kind = 'text', options = null, signals = {}]) =>
    desc({ question, ...signals }, { kind, formIndex, options: options ? opts(...options) : null }),
  );
  return decide
    .page(descs, p, {
      docs: { 'file.resume': true, 'file.coverLetter': true },
      context: { today: TODAY, jobContext: true, jobLocation: 'London, United Kingdom' },
      withheld: (item) => answers.withheld(item, ''),
    })
    .map((e) => (e.action === 'upload' ? e.type : e.action === 'fill' ? e.text : e.ai && !e.withheld ? 'AI' : 'left'));
}

test('A form beside the application is left empty as a whole: job alerts, a newsletter, a talent network, refer a friend', () => {
  const under = (section, sectionHelp = '') => ({ section, sectionHelp });
  // Laing O'Rourke: the application, "Job Alerts" and "Refer a Friend", three forms of one page.
  const alerts = under('Job Alerts', 'Sign up to receive alerts when we advertise new vacancies');
  const refer = under('Refer a Friend', 'Enter your details below and we will send you a referral link for this job');
  assert.deepEqual(
    forms([
      [0, 'First Name (required)', 'text', null, under('Apply Now')],
      [0, 'Email (required)', 'email', null, under('Apply Now')],
      [1, 'First Name (required)', 'text', null, alerts],
      [1, 'Email (required)', 'email', null, alerts],
      [1, 'Phone number', 'tel', null, alerts],
      [1, 'Departments', 'combobox', null, alerts],
      [2, 'First Name (required)', 'text', null, refer],
      [2, 'Email (required)', 'email', null, refer],
      [2, 'Mobile', 'tel', null, refer],
    ]),
    ['Ada', 'ada@example.com', ...Array(7).fill('left')],
  );
  // Cargill's alerts begin under a heading of their own, Dornan's network takes a CV and a consent.
  assert.deepEqual(
    forms([
      [1, 'Job Category', 'select', ['COMMERCIAL MANAGEMENT', 'ENGINEERING'], under('Interested In')],
      [1, 'Location', 'combobox', null, under('Interested In')],
      [1, 'First Name', 'text', null, under('Sign up for job alerts')],
      [1, 'Email Address', 'email', null, under('Sign up for job alerts')],
      [2, 'Last Name (required)', 'text', null, under('Join Our Talent Network!')],
      [2, 'Department (required)', 'select', ['Administration', 'BIM'], under('Join Our Talent Network!')],
      [2, 'Please feel free to add your CV', 'file', null, under('Join Our Talent Network!')],
    ]),
    Array(7).fill('left'),
  );
  for (const [question, section, help] of [
    ['Email address', 'Get notified for similar jobs', 'Sign up to receive job alerts'],
    ['Enter Email address', 'Get notified for similar jobs', 'You’ll receive updates once a week'],
    ['Email', 'Get Notified of Open Positions!', 'Sign up to receive emails when AQR posts open positions'],
    ['Email Address', 'Industry insights to your inbox', 'Subscribe to our newsletters for Clearsight announcements'],
    ['Enter your email', 'Stay up to date', 'Subscribe to our newsletter'],
  ])
    assert.deepEqual(forms([[0, question, 'email', null, under(section, help)]]), ['left'], section);
  // Engineering Power Solutions' lone "Enter Your Work Email", over "Subscribe >"; beside other boxes it is yours.
  assert.deepEqual(forms([[0, 'Enter Your Work Email', 'email']]), ['left']);
  assert.deepEqual(
    forms([
      [0, 'Full name', 'text'],
      [0, 'Work Email', 'email'],
    ]),
    ['Ada Lovelace', 'ada@example.com'],
  );
  // A page that is all one form keeps its application; so does an application for a firm's talent pool.
  assert.deepEqual(
    forms([
      [0, 'First Name', 'text', null, under('About you')],
      [0, 'Email', 'email', null, under('About you')],
      [0, 'Email', 'email', null, under('Sign up for job alerts')],
    ]),
    ['Ada', 'ada@example.com', 'left'],
  );
  assert.deepEqual(forms([[0, 'Email', 'email', null, under('Talent Pool – Quantitative Trading')]]), [
    'ada@example.com',
  ]);
});

test('A job search’s own boxes are the page’s, whatever they are called', () => {
  assert.deepEqual(
    forms([
      [0, 'Search for Job Title', 'combobox'],
      [0, 'Enter Location', 'combobox'],
      [1, 'Search job title or keyword', 'combobox'],
      [1, 'Choose a career area', 'combobox'],
      [1, 'Enter your town/city', 'combobox'],
      [2, 'Keyword', 'text'],
      [2, 'Postcode', 'text'],
      [2, 'Distance', 'select', ['10 miles', '20 miles']],
      [null, 'Search by Keyword', 'text'],
      [null, 'Job level', 'combobox'],
      [null, 'Country', 'combobox'],
      [3, 'United States. Choose your country', 'combo'],
    ]),
    Array(12).fill('left'),
  );
  // A search box in the page's header says nothing about the questions under it.
  assert.deepEqual(
    forms([
      [null, 'Search', 'text'],
      [null, 'Country', 'combobox'],
      [null, 'Do you require sponsorship?', 'combobox', YN],
    ]),
    ['left', 'United Kingdom', 'No'],
  );
});

test('Right to work: the status, permit or citizenship asked, never the nearest thing that says yes', () => {
  const rows = [
    // Mountain Warehouse, Capula: which status, not “Yes”.
    [
      'Please describe the Right to Work you hold to work in this country.',
      'text',
      null,
      'British citizen (no visa needed)',
    ],
    [
      'Do you hold the right to work in the UK? Please state what passport and/or visa do you hold?',
      'combobox',
      ['Yes, British Citizen', 'Yes, EU settled status', 'Yes, visa', 'No'],
      'Yes, British Citizen',
    ],
    [
      'Do you hold the right to work in the UK? Please state what passport and/or visa do you hold?',
      'combobox',
      YN,
      'Yes',
    ],
    // Winthrop, on a form for a UK job: a British citizen is none of the first four.
    [
      'Please indicate your current right-to-work status (select the option that best applies)',
      'radio',
      [
        'EU Citizen',
        'Permanent Resident',
        'Existing Work Visa / Permit',
        'Student / Graduate Permission',
        'Other (please specify)',
      ],
      'Other (please specify)',
    ],
    // Hypersonica: the UK is a NATO state.
    [
      'Please note that, due to the nature of the work we undertake, candidates must hold citizenship of an EU or NATO member state. Do you currently hold EU or Nato Citizenship?',
      'radio',
      YN,
      'Yes',
    ],
    ['Do you hold EU citizenship?', 'radio', YN, 'No'],
    // CoreTech: after a paragraph on clearance, your citizenship.
    [
      'This role requires a UK security clearance and background checks. These include holding British Citizenship and 5 years continuous UK residency. Please review the following link carefully to ensure you meet the criteria for UK residency and nationality before answering this question https://www.gov.uk/check-british-citizenship. Are you a British Citizen?',
      'select',
      YN,
      'Yes',
    ],
    // Cambridge Consultants: being able to get clearance says nothing of wanting defence work.
    [
      'Would you be willing to obtain security clearance and support some of our defence & security projects?',
      'checkboxes',
      ['Yes', 'No', 'N/A'],
      'left',
    ],
    ['Are you willing to obtain SC security clearance?', 'radio', YN, 'AI'],
    // Security vetting and export control facts are never the AI's to guess (Actica, Cambridge Consultants, Astranis, Axon).
    [
      'Have you lived continuously in the UK for the past five or more consecutive years? If you have been out of the UK for a period of 1 month or more in that time, please select "No"',
      'radio',
      YN,
      'left',
    ],
    [
      'Have you spent more than four consecutive months outside the UK during the last five years? If yes, please provide the country and duration of your stay.',
      'text',
      null,
      'left',
    ],
    [
      'Astranis complies with U.S. Government space technology export regulations, therefore will you state which of the following applies to you',
      'combobox',
      null,
      'left',
    ],
    [
      'If your scope of work requires exposure to U.S. Export Administration Controlled Technology and you are a Non-US Person as defined below, will you be able to coordinate with Axon Trade Compliance?',
      'combobox',
      null,
      'left',
    ],
  ];
  check(rows);
  // DRW asks for the permit straight after the right to work: a citizen has none. On its own it asks for the right.
  assert.deepEqual(
    page([
      ['Are you legally permitted to work in the UK?', 'radio', YN],
      ['Do you have a current UK work permit?', 'radio', YN],
    ]),
    ['Yes', 'No'],
  );
  assert.equal(answer('Do you have a valid work permit?', 'radio', YN), 'Yes');
  // Da Vinci's citizenship box, once the question before it is a Yes.
  const visa = (country) => [
    [`Do you require visa sponsorship to work in ${country}?`, 'radio', YN],
    ['If yes, please specify your citizenship (leave blank if not applicable).', 'text'],
  ];
  assert.deepEqual(page(visa('the Netherlands')), ['Yes', 'British']);
  assert.deepEqual(page(visa('the UK')), ['No', 'left']);
  // A job in Chicago: Akuna's list for someone with no status there, Plural's right to work without a sponsor.
  const usa = { jobLocation: 'Chicago, Illinois, United States' };
  check(
    [
      [
        'If you answered “Yes” above to requiring visa sponsorship now or in the future for work authorization, please respond to the following questions. What is your current immigration status/basis of your current work authorization?',
        'combobox',
        ['N/A', 'F-1 CPT', 'F-1 OPT', 'H-1B', 'Family Sponsorship', 'No Current Work Authorization'],
        'No Current Work Authorization',
      ],
      [
        'Do you have the legal right to complete a paid internship in the US without needing employer sponsorship of a visa?',
        'combobox',
        YN,
        'No',
        { describedby: '(We are unfortunately unable to offer visa sponsorship at the current time for Intern roles)' },
      ],
    ],
    student(),
    usa,
  );
  // Maven in Amsterdam: never the citizenship of the country.
  assert.equal(
    answer(
      'What is your current right to work status?',
      'combobox',
      [
        'I am a Netherlands citizen',
        'I am an EU citizen',
        'Other Netherlands right to work holder',
        'I do not have the right to work in the Netherlands',
      ],
      {},
      student(),
      { jobLocation: 'Amsterdam' },
    ),
    'I do not have the right to work in the Netherlands',
  );
});

test('A statement’s dates are checked to its end, however long it is (StepStone)', () => {
  const step = (span) =>
    `Please confirm that you understand the following and meet this criteria: This role is part of StepStone's First STEP Program, our entry level early careers program designed for graduating undergraduate students. The anticipated start date for this position is August 2027 and is open to any undergraduate students graduating from ${span}.`;
  check([
    [step('December 2026 through June 2027'), 'combobox', YN, 'Yes'],
    [step('December 2027 through June 2028'), 'combobox', YN, 'No'],
    // Akuna's note on its other sessions asks for no start date.
    [
      'By applying to the August Trading Sneak Peek Program, you acknowledge you will not be considered for other Trading Sneak Peek Programs (January and May 2027) at Akuna this recruiting season. Duplicate applications will be rejected. In the event that the August sessions fill with participants, please indicate your availability and/or preference for the other sessions below',
      'combobox',
      null,
      'left',
    ],
  ]);
});

test('A request to contact you is an opt-in, ticked for nobody (G-Research, Markel)', () => {
  for (const [q, kind, options] of [
    ['Do you agree for G-Research to contact you?', 'checkbox', ['Do you agree for G-Research to contact you?']],
    ['Permission', 'select', ['Yes, I give permission', 'No, I do not give permission']],
  ]) {
    const [e] = decide.page([desc({ question: q }, { kind, options: opts(...options) })], student(), {
      consents: true,
    });
    assert.deepEqual([e.type, e.action], ['optIn', 'leave'], q);
  }
});

test('The society you run is no employer, and a headline is no job title', () => {
  const p = student();
  const society = {
    company: 'UCL Economics & Finance Society',
    title: 'Treasurer',
    startDate: '2025-06',
    current: true,
  };
  p.experience.unshift(society);
  check(
    [
      ['Current or most recent employer', 'text', null, 'Finch & Partners'],
      ['Who is your current or previous employer?', 'text', null, 'Finch & Partners'],
      ['Current company', 'text', null, 'UCL Economics & Finance Society'],
      // Workable's line under your name.
      ['Headline', 'text', null, 'BSc Economics student at University College London'],
    ],
    p,
  );
  // Title and employer are the same job's.
  assert.deepEqual(page([['Current (or most recent) Job Title'], ['Current (or most recent) Employer']], p), [
    'Summer Analyst',
    'Finch & Partners',
  ]);
  assert.deepEqual(page([['Current Job Title'], ['Current Company']], p), ['Treasurer', society.company]);
  // Headlands says what a student writes.
  const help = "If currently a student, please list 'Student' and under Current Company, please list the school name.";
  assert.deepEqual(page([['Current job title', 'text', null, { describedby: help }], ['Current Company']], p), [
    'Student',
    'University College London',
  ]);
  // An employer whose name has the word in it is one.
  Object.assign(society, { company: 'Coventry Building Society', title: 'Branch Assistant' });
  assert.equal(answer('Current or most recent employer', 'text', null, {}, p), 'Coventry Building Society');
  // Arctic Lake's "Position" under "Personal Details": the one applied for, not one held.
  assert.equal(answer('Position', 'combo', null, { section: 'Personal Details' }, p), 'left');
});

test('Languages asked for at a level go in only at that level', () => {
  const at = (languages, q, kind = 'textarea', options, signals) => {
    const p = student();
    p.languages = languages;
    return answer(q, kind, options, signals, p);
  };
  const C1 = 'Please list all the languages you speak fluently (C1 or better).'; // Battery
  assert.equal(at('English, Spanish', C1), 'AI', 'nothing says how well the Spanish is');
  assert.equal(at('English (native), Spanish (conversational)', C1), 'English');
  assert.equal(at('English (native), Spanish (C1), French (B2)', C1), 'English, Spanish');
  const other = 'In which language(s), if any, are you fluent (written) other than English?'; // Point72
  assert.equal(at('English, Spanish (fluent)', other, 'text'), 'Spanish');
  // Plural, CRA: business fluency.
  const business =
    'Some language skills can be advantageous for the role, please select any of the below languages in which you have business fluency';
  const list = ['French', 'German', 'Spanish', 'Italian'];
  assert.equal(at('English, Spanish (conversational)', business, 'checkboxes', list), 'AI');
  assert.equal(at('English, Spanish (professional), French (basic)', business, 'checkboxes', list), 'Spanish');
  const help = { describedby: 'Please indicate below any languages with which you have business-level fluency.' };
  assert.equal(at('English (native), Spanish (basic)', 'Language Fluency', 'text', null, help), 'English');
  // Weiss: none of yours is on the list.
  const native = { describedby: 'Please select from below the languages in which you have native proficiency' };
  const asian = ['Korean', 'Japanese', 'Mandarin Chinese', 'None of the above'];
  assert.equal(
    at('English, Spanish', 'Language Skills (if applicable)', 'checkboxes', asian, native),
    'None of the above',
  );
  // Burford Capital: how well for each, or not at all.
  const each = 'What languages do you speak, and what is your level of proficiency in each?';
  assert.equal(at('English, Spanish', each), 'AI');
  assert.equal(at('English (native), Spanish (B2)', each), 'English (native), Spanish (B2)');
  assert.equal(at('English, German (basic)', 'Are you fluent in German?', 'radio', YN), 'No');
  assert.equal(at('English, German (fluent)', 'Are you fluent in German?', 'radio', YN), 'Yes');
  // Molson Coors: the language to write to you in.
  assert.equal(
    at('Polish (native), English (C1)', 'Preferred Language', 'select', ['Bulgarian', 'English', 'Polish']),
    'English',
  );
  // Headlands' ratings are yours to give.
  const rate = {
    describedby: 'Please rate each language: 0 = No Experience 1 = Used it before 2 = Confident User 3 = Expert User',
  };
  assert.equal(at('English', 'Top 3 programming languages', 'textarea', null, rate), 'AI');
});

test('One phone number goes in once; a box that can’t hold a postcode, or asks for all of an address, says so', () => {
  const p = student();
  assert.deepEqual(
    page(
      [
        ['Mobile Phone Number', 'tel'],
        ['Home Phone Number', 'tel'],
      ],
      p,
    ),
    [p.contact.phone, 'left'],
  );
  assert.deepEqual(
    page(
      [
        ['Cell Phone', 'tel'],
        ['Home or Alternate Phone', 'tel'],
      ],
      p,
    ),
    [p.contact.phone, 'left'],
  );
  assert.equal(answer('Home Phone', 'tel', null, {}, p), p.contact.phone);
  assert.equal(answer('Zip Code', 'number', null, {}, p), 'left'); // SMBC
  // Control Risks on Workable, beside a "City" of its own.
  const all = { describedby: 'Include your city, region, and country' };
  assert.deepEqual(page([['Address', 'text', null, all], ['City']], p), [
    '12 Gower Street, London, WC1E 6BT, United Kingdom',
    'London',
  ]);
  // Johnson Lambert calls its one box for a name "first_name".
  assert.deepEqual(
    page(
      [
        ['Name', 'text', null, { id: 'first_name', name: 'first_name' }],
        ['Email', 'email'],
      ],
      p,
    ),
    ['Ada Lovelace', 'ada@example.com'],
  );
  assert.deepEqual(page([['Name', 'text', null, { id: 'first_name' }], ['Surname']], p), ['Ada', 'Lovelace']);
  // Wealth Enhancement's "State (If N/A, Select Other)" and the box after it.
  p.address.state = 'Greater London';
  assert.deepEqual(
    page(
      [
        ['State (If N/A, Select Other)', 'combobox', ['Alabama', 'Alaska', 'New York', 'Other']],
        ['If Other, Please Specify'],
      ],
      p,
    ),
    ['Other', 'Greater London'],
  );
  assert.equal(
    answer('Please select the region you are currently located in', 'select', ['AMER', 'APAC', 'EMEA'], {}, p),
    'EMEA',
  );
});

test('Where and when you would work: what you said of moving, never where you live now or a date for something else', () => {
  check([
    ['Are you able to commute into our Rowayton, CT and/or New York, NY offices?', 'combobox', YN, 'Yes'],
    ['Do you live within commuting distance of our New York office?', 'combobox', YN, 'No'],
    // Ro
    [
      'This position is based in NYC. Are you located in the tri-state area and able to commute into the NYC office 2x a week?',
      'radio',
      YN,
      'No',
    ],
    // Civic's text box, Harris Associates, Astranis, Point72.
    [
      'This role is based in our Manchester studio, can you confirm you are happy with this and attending the studio regularly?',
      'textarea',
      null,
      'Yes',
    ],
    [
      'Hybrid Work Environment: Employees are required to work in the Chicago office a minimum of 4 days per week. Are you able to meet this requirement?',
      'combobox',
      YN,
      'Yes',
    ],
    ['Are you comfortable with working onsite at our San Francisco HQ 5 days a week?', 'combobox', YN, 'Yes'],
    [
      'Are you comfortable with working onsite at our San Francisco HQ 5 days a week and commit to 55 hours a week?',
      'combobox',
      YN,
      'AI',
    ],
    [
      'We have several offices that are open for US Interns. Please select the office(s) you are interested in being considered for.',
      'checkboxes',
      ['New York, NY', 'Stamford, CT', 'Chicago, IL'],
      'New York, NY',
    ],
    ['What is your Availability and/or Notice Period?', 'textarea', null, '28 June 2027'], // Actica
    // Holiday Extras: no notice to give, but free only in June.
    ['What is your notice period?', 'combobox', ['ASAP', '1 week', '2 weeks', '1 month'], 'left'],
    ['Have you received an offer for a summer 2028 internship?', 'combobox', YN, 'AI'], // IMC, nothing said of offers
  ]);
  // PKF Smith Cooper's boxes (Teamtailor), Headlands' short names.
  check([
    ['Locations', 'checkboxes', ['Ashbourne', 'Birmingham', 'Derby - Headquarters', 'London'], 'London'],
    ['Locations', 'checkboxes', ['Ashbourne', 'Birmingham', 'Derby - Headquarters'], 'AI'],
  ]);
  const p = student();
  p.job.locations = 'London, New York';
  const mark = 'Location Preference - Please mark each location you are open to relocating to.';
  assert.equal(answer(mark, 'checkboxes', ['Chicago', 'Amsterdam', 'NYC', 'London', 'Any/all'], {}, p), 'London; NYC');
  p.job.otherOffers = 'No';
  assert.equal(answer('Have you received an offer for a summer 2028 internship?', 'combobox', YN, {}, p), 'No');
  // The second box of Advantage Capital's salary range.
  p.job.salary = '£30,000 – £35,000';
  assert.deepEqual(page([['Desired Salary Range'], ['to']], p), ['£30,000 – £35,000', '£35,000']);
});

test('Studies: a scale of GPAs has no 2:1, New England is not England, and a degree under way is not a finished one', () => {
  const GPAS = ['<2.0', '2.0', '2.1', '2.2', '3.5', '3.9', '4.0', '>4.0'];
  const LEVELS = [
    'A-Levels / Scottish Highers',
    'BTEC / NVQ / Level 2',
    'GCSE / National',
    'Bachelors Degree',
    'Other',
  ];
  check([
    ['What is your GPA?', 'combobox', GPAS, 'left'], // Akuna
    ['What is your degree classification?', 'combobox', ['1st', '2.1', '2.2', '3rd'], '2.1'],
    ['What is the GPA scale at your institution?', 'combobox', ['4.0', '5.0', 'Other'], 'Other'], // Point72
    // Atlas SP
    [
      'Please select the region your college / university is located in.',
      'combobox',
      ['NY Metro / New England', 'DC Metro / Pennsylvania', 'Mid-West / West Coast', 'South'],
      'left',
    ],
    // Battery, Markel (an apprenticeship)
    [
      'Highest Degree Earned',
      'checkboxes',
      [
        'High School',
        'Bachelor of Science Degree',
        'Bachelor of Arts Degree (Currently Pursuing)',
        'Bachelor of Science Degree (Currently Pursuing)',
      ],
      'Bachelor of Science Degree (Currently Pursuing)',
    ],
    ['Highest level of qualification', 'select', LEVELS, 'A-Levels / Scottish Highers'],
    // Winthrop
    [
      'Are you currently studying towards completing a degree in a relevant Engineering or Construction discipline?',
      'radio',
      YN,
      'No',
    ],
    // Harrison Street's lone boxes
    ['Are you in your penultimate or final year of university?', 'checkbox', ['Yes'], 'Yes'],
    ['Are you on track to achieve an upper second class or first-class honors degree?', 'checkbox', ['Yes'], 'Yes'],
  ]);
  const when = 'When are you graduating? Please list the full month and year (e.g. December 2027).';
  assert.equal(answer('', 'text', null, { nearby: when }), 'June 2027');
  assert.equal(answer('Expected graduation', 'text'), '06/2027');
  assert.equal(answer('', 'text', null, { nearby: 'Expected Graduation Date (MM/YYYY)' }), '06/2027'); // D.A. Davidson
  const p = student();
  p.education[0].gpa = '2:2';
  assert.notEqual(
    answer('Are you on track to achieve an upper second class or first-class honors degree?', 'radio', YN, {}, p),
    'Yes',
  );
  // Control Risks' large box.
  assert.match(answer('Qualifications', 'textarea'), /^BSc Economics, University College London, .*\nA-levels /);
  // SpaceX: enrolled by the time the job starts, not today. Done in June 2027, so not that autumn, and yes that spring.
  const status = (pageTitle) =>
    answer(
      'Please select your enrollment status',
      'combobox',
      ["I will be enrolled in a bachelor's degree program by the start of employment", 'None of the above'],
      {},
      student(),
      { pageTitle },
    );
  assert.match(status('Spring 2027 Software Engineering Internship'), /bachelor/);
  assert.equal(status('Fall 2027 Software Engineering Internship'), 'AI');
  assert.equal(status('Summer 2027 Software Engineering Internship'), 'AI');
  // Dayforce's box beside each degree.
  const entry = (i) => [
    ['School', 'text', null, { section: `Education ${i}` }],
    ['Degree', 'text', null, { section: `Education ${i}` }],
    ['Not Completed', 'checkbox', ['Not Completed'], { section: `Education ${i}` }],
  ];
  assert.deepEqual(page(entry(1)), ['University College London', 'BSc', 'Not Completed']);
});

test('Compliance and diversity: answered for what is asked, or yours', () => {
  const p = student();
  p.compliance.previouslyApplied = 'No';
  p.compliance.regulatory = 'No';
  check(
    [
      [
        'Have you ever been engaged in the recruiting process, spoken to anyone about a role at Bridgewater Associates or interviewed for a position?',
        'combobox',
        YN,
        'No',
      ],
      [
        'Are you aware of any convictions or charges that may surface during the background check?',
        'combobox',
        YN,
        'No',
      ],
      [
        'Are you, a relative*, partner, or member of your household: (a) currently employed by, having prior employment history with, and/or having any past or present affiliation with an: asset management firm, broker or dealer; or (b) a senior political leader?',
        'combobox',
        YN,
        'left',
      ],
      [
        'If you answered “Yes” to either licensing question above, have you ever been disciplined by a regulatory authority, or had a license suspended or revoked?',
        'radio',
        ['Yes', 'No', 'N/A'],
        'left',
      ],
      [
        'Prior HNI Experience?',
        'radio',
        ['No', 'I am a Current Member/Employee', 'Yes - previously a Temp or a Contractor'],
        'No',
      ],
      ['Are you of required legal drinking age?', 'select', YN, 'AI'], // Molson Coors, over 18 not said
      ['Have you made any political contributions greater than $150 in the last 2 years?', 'combobox', YN, 'left'],
      ['Are you interested in our Women’s Winternship programme?', 'combobox', YN, 'left'],
      [
        'Please select all Employee Resource Groups you are interested in learning more about',
        'checkboxes',
        ['Black @ Insight', 'OUTsight (LGBTQIA+)', 'Women @ Insight'],
        'left',
      ],
      // Questions about work that only sound medical or legal (DRW, Cambridge Consultants).
      [
        'You prefer to take the extra time to automate a repetitive task rather than providing a deliverable early.',
        'combobox',
        null,
        'AI',
      ],
      [
        'Do you have a strong preference across working on innovative medical & healthcare, or telecommunications or defence & security projects?',
        'checkboxes',
        ['Medical & Healthcare', 'Telecommunications', 'Defence & Security'],
        'AI',
      ],
      ['Do you need extra time for the assessment?', 'radio', YN, 'left'],
      [
        'LIST RELEVANT EXPERIENCE AND SKILLS', // Beltways
        'textarea',
        null,
        'AI',
        { placeholder: 'List relevant experiences and skills that match the job description.' },
      ],
      [
        'Active Security Clearance(s)',
        'combobox',
        ['Top Secret', 'Secret', 'Never held a clearance'],
        'Never held a clearance',
      ],
    ],
    Object.assign(p, { job: { ...p.job, clearance: 'None' } }),
  );
  p.job.over18 = 'Yes';
  p.personal.dob = '2006-03-14';
  const drink = 'Are you of required legal drinking age?';
  assert.equal(answer(drink, 'select', YN, {}, p), 'Yes');
  assert.equal(answer(drink, 'select', YN, {}, p, { jobLocation: 'Chicago, Illinois, United States' }), 'No');
  // A relative there is someone you know.
  const known = student();
  Object.assign(known.compliance, { relatives: 'Yes', relativesDetails: 'Grace Hopper (aunt)' });
  assert.equal(answer('Do you know anyone at First Analysis?', 'radio', YN, {}, known), 'Yes');
  known.compliance.relatives = 'No';
  assert.equal(answer('Do any of your relatives work at First Analysis?', 'radio', YN, {}, known), 'No');
  // Bridgewater: nothing to elaborate until you have answered, nor until the AI has (it is asked again then).
  const elaborate = [
    'If "Yes", please elaborate, including if your organization has any current interface.',
    'textarea',
  ];
  const political =
    'Are you, a relative*, partner, or member of your household: (a) currently employed by, having prior employment history with, and/or having any past or present affiliation with an: asset management firm, broker or dealer; or (b) a senior political leader?';
  assert.deepEqual(page([[political, 'combobox', null], elaborate], p), ['left', 'left']);
  assert.deepEqual(page([['Have you built a trading strategy?', 'combobox', null], elaborate], p), ['AI', 'left']);
  // Softwire's other vacancies.
  assert.equal(
    answer(
      'Applying to multiple positions You’re applying for the Permanent role of Consultant software engineer. Please only select roles which you have a genuine interest in, and are relevant to your skills and experience.',
      'checkboxes',
      ['Delivery Lead', 'Lead AI Consultant'],
      {},
      p,
    ),
    'left',
  );
  // William Blair, Warburg Pincus: follow-ups to an answer you didn't give.
  assert.deepEqual(
    page(
      [
        ['Have you previously been employed by William Blair?', 'radio', YN],
        ['If yes, please enter your position title and dates.'],
      ],
      p,
    ),
    ['No', 'left'],
  );
  p.job.referralSource = 'Trackr';
  assert.deepEqual(
    page(
      [
        ['How did you hear about us?', 'combobox', ['LinkedIn', 'Campus Student Group or Club', 'Job Board', 'Other']],
        [
          'If "Campus Student Group or Club", please select the organization(s) where you heard of Warburg Pincus.',
          'checkboxes',
          ['SEO', 'Girls Who Invest'],
        ],
      ],
      p,
    ),
    ['Job Board', 'left'],
  );
  // Akuna's and Point72's names for a job board that isn't the employer's or a university's.
  check(
    [
      [
        'How did you hear about this job?',
        'combobox',
        ['LinkedIn', 'Third Party Job Board (Including Indeed)', 'University Career Website', 'Other'],
        'Third Party Job Board (Including Indeed)',
      ],
      [
        'How did you hear about our job opening?', // Binance
        'radio',
        [
          'LinkedIn job posting',
          'Company career page',
          'Blockchain specialised job board (Including Discord)',
          'Other',
        ],
        'Other',
      ],
      [
        'How did you learn about this position',
        'combobox',
        ['Campus Job Board', 'Non-campus Job Board', 'Other'],
        'Non-campus Job Board',
      ],
    ],
    p,
  );
  // CFC's list puts two facts together.
  const CFC = [
    'I was eligible for free school meals at any point during my school years',
    'Neither parent completed a University degree',
    'Neither of the above',
    'Both of the above',
    'Prefer not to say',
  ];
  const background = (freeSchoolMeals, parentsDegree) => {
    Object.assign(p.eeo, { freeSchoolMeals, parentsDegree });
    return answer('Socio-economic background', 'combobox', CFC, {}, p);
  };
  assert.equal(background('No', 'Yes'), CFC[2]);
  assert.equal(background('Yes', 'No'), CFC[3]);
  assert.equal(background('Yes', 'Yes'), CFC[0]);
  assert.equal(background('No', 'No'), CFC[1]);
  assert.equal(background('', 'Yes'), 'left');
});

test('A second pass over Trackr: the study region, a visa’s details for a job abroad, and the form’s own “save my progress”', () => {
  // Optiver's help under it says "region" too, which once made it your county.
  const region = 'Where are you currently studying? Please select a region below.';
  const help = 'If you are a university applicant in Switzerland please select Europe (EU) as your region.';
  assert.deepEqual(page([[region, 'combobox', null, { describedby: help }]]), ['United Kingdom']);
  // …and its box after "Sponsorship Requirements": N/A is for someone who needs none, and a job in New York needs one.
  const visa =
    'If so, please explain (visa status and expiration). If you do not require sponsorship, please type "N/A".';
  const rows = [['Sponsorship Requirements', 'combobox'], [visa]];
  assert.deepEqual(page(rows, student(), { jobLocation: 'London, United Kingdom' }), ['No', 'N/A']);
  assert.deepEqual(page(rows, student(), { jobLocation: 'New York, United States' }), [
    'Yes',
    'I don’t have the right to work in the United States and would need visa sponsorship.',
  ]);
  const save = 'Save my progress and resume later'; // IntoUniversity
  assert.equal(matcher.classify(desc({ label: save }, { kind: 'checkbox', options: opts(save) })).type, 'page');
});

test('Starred boxes about a case that isn’t yours take “N/A”, and only starred ones', () => {
  // Capula's application, word for word.
  const other = "If you have selected 'Other' from the options in the question above, please enter your school below";
  const referred = 'If you were referred by a Capula employee, please give their name below';
  const details = 'If yes, please give details';
  const rows = (required) =>
    [
      ['What school are you currently attending?', 'select', ['University College London', 'Other']],
      [other],
      ['Have you worked for Capula before?', 'select', YN],
      [details, 'textarea'],
      [referred],
      ['How did you hear about this vacancy?'],
    ].map(([question, kind = 'text', options = null]) =>
      desc({ question }, { kind, required, options: options ? opts(...options) : null }),
    );
  const answers = (required, p = student()) =>
    decide.page(rows(required), p, { context: { today: TODAY, jobContext: true } }).map((r) => r.text || r.action);
  const p = student();
  p.job.referralSource = 'Trackr';
  assert.deepEqual(answers(true, p), ['University College London', 'N/A', 'No', 'N/A', 'N/A', 'Trackr']);
  assert.deepEqual(
    [1, 3, 4].map((i) => answers(false, p)[i] === 'N/A'),
    [false, false, false],
  );
  // A school the list hasn't got, or a friend who works there: the boxes are about you after all.
  p.education[0].school = 'University of Nowhere';
  p.job.referralSource = 'Employee referral';
  const [school, name, , , who] = answers(true, p);
  assert.deepEqual([school, name], ['Other', 'University of Nowhere']);
  assert.notEqual(who, 'N/A');
});

test('DRW’s starred legal names, and the kind of job Headlands asks after', () => {
  const legal = (part, required) =>
    decide.page(
      [desc({ question: `Legal ${part} (if different from preferred name)` }, { kind: 'textarea', required })],
      student(),
      { context: { today: TODAY, jobContext: true } },
    )[0];
  assert.deepEqual(
    ['First Name', 'Last Name', 'Name'].map((n) => legal(n, true).text),
    ['Ada', 'Lovelace', 'Ada Lovelace'],
  );
  assert.equal(legal('First Name', false).action, 'leave');
  assert.ok(!legal('First Name', false).ai);
  const kind = (pageTitle) =>
    page([['Desired Employment', 'select', ['Full-time', 'Internship']]], student(), { pageTitle })[0];
  assert.equal(kind('Quantitative Researcher – New Grad'), 'Full-time');
  assert.equal(kind('Quantitative Trading Intern – Summer 2027'), 'Internship');
  assert.equal(kind('Quantitative Researcher'), 'left');
});
