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
    ['Do you know anybody who works for SMBC?', 'text', null, 'No'],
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
      'left',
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
