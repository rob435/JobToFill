'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');

const { matcher, fields, util, decide } = load();
const typeOf = (d) => {
  const r = matcher.classify(d);
  return r ? r.type + (r.part ? ':' + r.part : '') : null;
};

test('labels on text inputs', () => {
  const cases = {
    'First Name *': 'name.first',
    'Given name': 'name.first',
    'Last Name': 'name.last',
    Surname: 'name.last',
    'Family name': 'name.last',
    'Middle name': 'name.middle',
    Name: 'name.full',
    'Full name': 'name.full',
    'Your name': 'name.full',
    'Legal name': 'name.full',
    'Preferred First Name': 'name.preferred',
    Nickname: 'name.preferred',
    'Preferred name': 'name.preferred',
    'Preferred full name': 'name.preferred',
    'Preferred Name (optional)': 'name.preferred',
    'Name you go by': 'name.preferred',
    'Known as': 'name.preferred',
    'Display name': 'name.display',
    'What should we call you?': 'name.preferred',
    'Nom d’usage': 'name.preferred',
    'Bevorzugter Name': 'name.preferred',
    'Nombre preferido': 'name.preferred',
    'Gender pronouns': 'pronouns',
    'Preferred pronouns': 'pronouns',
    'Legal first name': 'name.first',
    'Full legal name': 'name.full',
    'Name as on passport': 'name.full',
    'Legal last name': 'name.last',
    Email: 'email',
    'E-mail address': 'email',
    'Confirm email': 'email.confirm',
    Phone: 'phone',
    'Mobile number': 'phone',
    Telephone: 'phone',
    Address: 'address.line1',
    'Street address': 'address.line1',
    'Address Line 1': 'address.line1',
    'Address Line 2': 'address.line2',
    'Apartment, suite, etc.': 'address.line2',
    City: 'address.city',
    'Town / City': 'address.city',
    State: 'address.state',
    Province: 'address.state',
    'ZIP code': 'address.postalCode',
    Postcode: 'address.postalCode',
    'Zip / Postal Code': 'address.postalCode',
    Country: 'address.country',
    'Location (City)': 'location',
    'Current location': 'location',
    'LinkedIn Profile': 'links.linkedin',
    'LinkedIn URL': 'links.linkedin',
    GitHub: 'links.github',
    'Portfolio URL': 'links.portfolio',
    Website: 'links.website',
    'Personal website': 'links.website',
    Twitter: 'links.twitter',
    School: 'edu.school',
    University: 'edu.school',
    'College or University': 'edu.school',
    GPA: 'edu.gpa',
    'Field of study': 'edu.field',
    Major: 'edu.field',
    Company: 'exp.company',
    Employer: 'exp.company',
    'Job title': 'exp.title',
    Title: 'exp.title',
    'Current company': 'job.currentCompany',
    'Current title': 'job.currentTitle',
    'Years of experience': 'job.yearsExperience',
    'Desired salary': 'job.salary',
    'Salary expectations': 'job.salary',
    'Notice period': 'job.noticePeriod',
    'When can you start?': 'job.startDate',
    Pronouns: 'pronouns',
    Skills: 'skills',
    Username: 'account.username',
    'Card number': 'cc.number',
    'Name on card': 'cc.name',
    'Cardholder name': 'cc.name',
    CVV: 'cc.cvc',
    'Card security code': 'cc.cvc',
    'Expiration date': 'cc.exp',
    'Expiry month': 'cc.exp:month',
    'Expiry year': 'cc.exp:year',
    'Graduation year': 'edu.end:year',
    'Start date': 'gen.start',
    'End date': 'gen.end',
    From: 'gen.start',
    To: 'gen.end',
  };
  for (const [label, want] of Object.entries(cases)) assert.equal(typeOf(desc(label)), want, label);
});

test('combined and split name boxes keep the right parts of the applicant’s name', () => {
  const p = fields.createProfile();
  Object.assign(p.personal, { firstName: 'Alex', lastName: 'Quinn' });
  const dryRun = (...boxes) => {
    const ds = boxes.map((box) => desc(box));
    return decide.page(ds, p).map((row) => row.text);
  };
  for (const box of [
    'First & Last Name *',
    'First name / last name',
    'Full name (first and last)',
    'What is your given name and surname?',
    'Please enter your first and last name as it appears on your passport',
    'Forename(s) and surname',
    { aria: 'Given name + family name' },
    { placeholder: 'First name, Last name' },
  ])
    assert.deepEqual(dryRun(box), ['Alex Quinn'], JSON.stringify(box));

  for (const label of ['First & Last Name', 'Given name and family name'])
    assert.deepEqual(
      dryRun({ label, placeholder: 'Given name' }, { label, placeholder: 'Family name' }),
      ['Alex', 'Quinn'],
      label,
    );
  for (const box of [
    'First and last name of your referee',
    'Emergency contact first and last name',
    'Partner’s first & last name',
    { label: 'Full legal name of your manager', name: 'fullName' },
    { label: 'Referee name', placeholder: 'First & Last Name' },
    'First and last day worked',
  ])
    assert.deepEqual(dryRun(box), [undefined], JSON.stringify(box));
});

test('things that are not personal fields are left alone', () => {
  for (const label of [
    'Referrer name',
    'Emergency contact name',
    'Hiring manager email',
    'Company website',
    'Search',
    'Coupon code',
    'Passport expiration date',
    'Additional information',
    'Name of your previous manager',
    'Why do you want to work here?',
  ]) {
    const t = typeOf(desc(label));
    assert.ok(!t || !/^(name\.|email|cc\.|links\.website)/.test(t), `${label} -> ${t}`);
  }
});

test('long screening questions', () => {
  const sel = (label) => typeOf(desc({ question: label }, { kind: 'radio', options: opts('Yes', 'No') }));
  assert.equal(sel('Are you legally authorized to work in the United States?'), 'job.authorized');
  assert.equal(
    sel('Will you now or in the future require sponsorship for employment visa status (e.g., H-1B visa status)?'),
    'job.sponsorship',
  );
  assert.equal(
    sel('Are you legally authorized to work in the country in which the job is located without sponsorship?'),
    'job.authorized',
  );
  assert.equal(sel('Are you willing to relocate to New York City?'), 'job.relocate');
  assert.equal(sel('Are you at least 18 years of age?'), 'job.over18');
  assert.equal(sel('How did you hear about this job? (e.g. LinkedIn, company website)'), 'job.referralSource');
  assert.equal(sel('Are you Hispanic/Latino?'), 'eeo.hispanic');
  assert.equal(sel('Veteran Status'), 'eeo.veteran');
  assert.equal(sel('Do you have a disability?'), 'eeo.disability');
  assert.equal(sel('Gender'), 'eeo.gender');
  assert.equal(sel('Race/Ethnicity'), 'eeo.race');
});

test('name attributes and ATS automation ids', () => {
  assert.equal(typeOf(desc({ name: 'job_application[first_name]' })), 'name.first');
  assert.equal(typeOf(desc({ name: 'urls[LinkedIn]' })), 'links.linkedin');
  assert.equal(typeOf(desc({ name: 'urls[GitHub]' })), 'links.github');
  assert.equal(typeOf(desc({ name: 'org' })), 'job.currentCompany');
  assert.equal(typeOf(desc({ name: 'name' })), 'name.full');
  assert.equal(typeOf(desc({ attrs: 'legalNameSection_firstName' })), 'name.first');
  assert.equal(typeOf(desc({ attrs: 'addressSection_countryRegion' }, { kind: 'combo' })), 'address.state');
  assert.equal(typeOf(desc({ attrs: 'addressSection_postalCode' })), 'address.postalCode');
  assert.equal(
    typeOf(
      desc({
        aria: 'Month',
        placeholder: 'MM',
        attrs: 'dateSectionMonth-input',
        ancestors: 'formField-startDate workExperience-1',
      }),
    ),
    'gen.start:month',
  );
  assert.equal(typeOf(desc({ aria: 'Year', placeholder: 'YYYY', ancestors: 'formField-endDate' })), 'gen.end:year');
  assert.equal(
    typeOf(desc({ label: 'Name', name: 'first_name' })),
    'name.first',
    'specific name attribute beats a generic "Name" label',
  );
  assert.equal(
    typeOf(desc({ label: 'Phone', name: 'phone_country_code' }, { kind: 'select', options: opts('+1', '+44') })),
    'phone.countryCode',
  );
  // iCIMS's "Type" in "Phones (1)" and in "Addresses (1)", told apart by their ids.
  const type = (id, ...options) =>
    typeOf(desc({ label: 'Type', id, name: id }, { kind: 'select', options: opts(...options) }));
  assert.equal(type('-1_PersonProfileFields.PhoneType', 'Home', 'Mobile', 'Work'), 'phone.type');
  assert.equal(type('-1_PersonProfileFields.AddressType', 'Mailing', 'Work', 'Home', 'Other'), 'address.type');
  assert.equal(
    typeOf(desc({ label: 'Address Type' }, { kind: 'select', options: opts('Home', 'Work') })),
    'address.type',
  );
});

test('autocomplete attributes win, but not the new-password trick', () => {
  assert.equal(typeOf(desc({ label: 'Something odd' }, { autocomplete: 'shipping given-name' })), 'name.first');
  assert.equal(typeOf(desc({}, { autocomplete: 'cc-exp-month', kind: 'select' })), 'cc.exp:month');
  assert.equal(typeOf(desc({}, { autocomplete: 'section-a billing postal-code' })), 'address.postalCode');
  assert.equal(typeOf(desc({ label: 'City' }, { autocomplete: 'new-password' })), 'address.city');
  assert.equal(typeOf(desc({ label: 'City' }, { autocomplete: 'off' })), 'address.city');
});

test('input types constrain the guess', () => {
  assert.equal(typeOf(desc({ label: 'Contact' }, { kind: 'email' })), 'email');
  assert.equal(typeOf(desc({ label: 'Website' }, { kind: 'email' })), 'email');
  assert.equal(typeOf(desc({}, { kind: 'tel' })), 'phone');
  assert.equal(typeOf(desc({ label: 'Password' }, { kind: 'password' })), 'account.password');
  assert.equal(typeOf(desc({ label: 'Confirm password' }, { kind: 'password' })), 'account.passwordConfirm');
  assert.equal(typeOf(desc({ label: 'Re-enter password' }, { kind: 'password' })), 'account.passwordConfirm');
  assert.equal(typeOf(desc({}, { kind: 'password' })), 'account.password');
  assert.equal(typeOf(desc({ label: 'Resume/CV' }, { kind: 'file' })), 'file.resume');
  assert.equal(typeOf(desc({ label: 'Cover Letter' }, { kind: 'file' })), 'file.coverLetter');
  assert.equal(typeOf(desc({ label: 'Profile photo' }, { kind: 'file' })), null);
  assert.equal(typeOf(desc({ label: 'Cover letter' }, { kind: 'textarea' })), 'coverLetter');
  assert.equal(typeOf(desc({ label: 'First name' }, { kind: 'file' })), null);
});

test('single checkboxes: yes/no questions, acknowledgements, one option of a checklist', () => {
  const box = (signals) => typeOf(desc(signals, { kind: 'checkbox' }));
  assert.equal(box({ label: 'I currently work here' }), 'exp.current');
  assert.equal(box({ label: 'I am legally authorized to work in the US' }), 'job.authorized');
  assert.equal(box({ label: 'I confirm I am authorised to work in the UK' }), 'job.authorized');
  // Acknowledgements are recognised (and only ticked when the setting is on)…
  assert.equal(box({ label: 'I agree to the terms and conditions' }), 'consent');
  assert.equal(
    box({
      label: 'Acknowledge/Confirm',
      question: 'Review our Notice at Collection to learn how we will process your personal data.',
    }),
    'consent',
  );
  assert.equal(box({ label: 'I have read and understood the candidate privacy notice' }), 'consent');
  // …but marketing and talent-pool opt-ins never are: they are opt-ins, left for you.
  assert.equal(box({ label: 'Email me job alerts' }), 'optIn');
  assert.equal(box({ label: 'I agree to receive marketing emails' }), 'optIn');
  assert.equal(box({ label: 'I consent to being contacted about future opportunities' }), 'optIn');
  assert.equal(
    box({
      label: 'I agree',
      question: 'Do you agree to allow Redgate to contact you about job opportunities for up to 2 years?',
    }),
    'optIn',
    'Redgate’s talent pool on Ashby',
  );
  assert.equal(box({ label: 'Join our talent community' }), 'optIn');
  // Brevan Howard's job-alert box on Phenom, and Armstrong Watson's third-party sharing: opt-ins, never ticked.
  assert.equal(
    box({ label: 'By checking, you are allowing to receive emails regarding employment opportunities' }),
    'optIn',
  );
  assert.equal(
    box({
      label: 'Yes',
      question: 'Are you happy for us to share your information with third party training providers?',
    }),
    'optIn',
  );
  assert.equal(
    box({ label: 'London', question: 'Which other locations are you interested in relocating to?' }),
    'job.locations',
  );
});

test('application questions whose wording used to slip through', () => {
  const sel = (label, ...options) =>
    typeOf(desc({ label }, { kind: 'combobox', options: options.length ? opts(...options) : null }));
  assert.equal(sel('What degree are you currently pursuing?', 'Bachelor’s', 'Master’s', 'PhD'), 'edu.degree');
  assert.equal(sel('What degree are you currently pursuing?'), 'edu.degree');
  assert.equal(sel('Which degree are you studying for?'), 'edu.degree');
  assert.equal(sel('Type of degree'), 'edu.degree');
  // Five Rings: the degree after this one is nobody's to guess.
  const next = ['Bachelor’s', 'Master’s', 'PhD or Doctorate', 'Other'];
  assert.equal(sel('If so, please specify the type of degree you plan to pursue.', ...next), null);
  assert.equal(sel('Which degree would you like to study?', ...next), null);
  assert.equal(sel('Please select the degree you are pursuing or plan to pursue', ...next), 'edu.degree');
  assert.notEqual(sel('Are you currently pursuing a degree?', 'Yes', 'No'), 'edu.degree');
  assert.notEqual(sel('What degree are you currently pursuing?', 'Yes', 'No'), 'edu.degree');
  assert.equal(sel('What is your expected graduation date?'), 'edu.end');
  assert.equal(sel('When do you expect to graduate?'), 'edu.end');
  assert.equal(sel('Please select your current school from the list below:'), 'edu.school');
  assert.equal(sel('Which is your preferred internship location?'), 'job.locations');
  assert.equal(sel('Preferred office location'), 'job.locations');
  assert.equal(sel('Where would you like to work?'), 'job.locations');
  // Meta Careers, on a job in several cities.
  assert.equal(
    typeOf(
      desc(
        { question: "Please select one or more locations where you'd like to apply." },
        { kind: 'checkboxes', options: opts('Menlo Park, CA', 'London, UK') },
      ),
    ),
    'job.locations',
  );
  assert.equal(sel('Are you willing to relocate?'), 'job.relocate');
  assert.equal(sel('Location (City)'), 'location');
  assert.equal(
    sel('Do you currently have any offers from other firms or deadlines we should be aware of?'),
    'job.otherOffers',
  );
  assert.equal(sel('If you said yes above, please tell us about your offers and deadlines.'), 'job.otherOffers');
  assert.equal(sel('Non-compete/Notice period comments'), 'job.nonCompete');
  assert.equal(sel('Are you subject to a non-compete agreement?'), 'job.nonCompete');
  assert.equal(sel('Notice period'), 'job.noticePeriod');
  assert.equal(
    typeOf(
      desc(
        {
          question:
            'Other than the location posted for this role, please indicate which other locations you are interested in relocating to:',
        },
        { kind: 'checkboxes', options: opts('Chicago', 'New York', 'London') },
      ),
    ),
    'job.locations',
  );
  assert.equal(
    typeOf(
      desc(
        { question: 'Which programming languages do you use?' },
        { kind: 'checkboxes', options: opts('Python', 'C++') },
      ),
    ),
    'skills',
  );
  assert.notEqual(sel('What is your favourite programming language?'), 'skills');
});

test('uploads: an "Attach" button takes its meaning from its group, id or name', () => {
  const file = (signals) => typeOf(desc(signals, { kind: 'file' }));
  assert.equal(file({ label: 'Attach', question: 'Resume/CV', id: 'resume' }), 'file.resume');
  assert.equal(file({ label: 'Attach', question: 'Cover Letter', id: 'cover_letter' }), 'file.coverLetter');
  assert.equal(file({ label: 'Attach', id: 'cover_letter' }), 'file.coverLetter');
  assert.equal(file({ label: 'Upload', name: 'transcript' }), 'file.transcript');
  assert.equal(file({ label: 'Attach' }), 'file.resume');
});

test('uploads that name the CV with other documents are the CV’s; one naming only a letter or transcript is not', () => {
  const file = (signals) => typeOf(desc(signals, { kind: 'file', inputType: 'file' }));
  // Shell's Workday: "Resume/CV/Transcripts" over "(transcripts are required for all US applications)".
  const shell = {
    question: 'Resume/CV/Transcripts',
    nearby: 'Upload a file (5MB max)* Drop files here or',
    attrs: 'file-upload-input-ref',
    ancestors: 'file-upload-drop-zone formField-resume resumeSection',
    section: 'Resume/CV/Transcripts',
  };
  assert.equal(file(shell), 'file.resume');
  assert.equal(
    file({ ...shell, nearby: '(transcripts are required for all US applications) Upload a file (5MB max)*' }),
    'file.resume',
    'the note about transcripts doesn’t make it the transcript’s upload',
  );
  assert.equal(
    file({
      nearby: 'Resume/CV/Transcripts (transcripts are required for all US applications) Upload a file (5MB max)*',
    }),
    'file.resume',
  );
  for (const label of [
    'CV and cover letter',
    'Resume, cover letter and transcripts',
    'Resume / CV / Transcript',
    'Transcripts and CV',
  ])
    assert.equal(file({ label }), 'file.resume', label);
  // An upload naming only one other document stays that document's.
  assert.equal(file({ label: 'Transcript' }), 'file.transcript');
  assert.equal(file({ label: 'Upload', question: 'Transcript', id: 'file-upload' }), 'file.transcript');
  assert.equal(file({ label: 'Academic transcripts (undergraduate and postgraduate)' }), 'file.transcript');
  assert.equal(file({ label: 'Cover letter' }), 'file.coverLetter');
  assert.equal(file({ label: 'Attach', question: 'Cover Letter', id: 'resume-cover-letter' }), 'file.coverLetter');
  assert.equal(file({ label: 'Upload a file', question: 'Transcript', section: 'Resume' }), 'file.transcript');
});

test('a country picker inside a "Phone" group is the dialling code', () => {
  assert.equal(typeOf(desc({ label: 'Country', group: 'Phone' }, { kind: 'combobox' })), 'phone.countryCode');
  assert.equal(typeOf(desc({ label: 'Country', group: 'Address' }, { kind: 'combobox' })), 'address.country');
});

test('options refine the guess', () => {
  assert.equal(
    typeOf(desc({ label: 'Title' }, { kind: 'select', options: opts('Mr', 'Mrs', 'Ms', 'Dr') })),
    'name.prefix',
  );
  assert.equal(
    typeOf(
      desc(
        { label: 'Country' },
        { kind: 'select', options: opts('United States (+1)', 'United Kingdom (+44)', 'India (+91)') },
      ),
    ),
    'phone.countryCode',
  );
  const months = opts(
    'Month',
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  );
  assert.equal(typeOf(desc({ label: 'Start date' }, { kind: 'select', options: months })), 'gen.start:month');
  assert.equal(
    typeOf(desc({ label: 'Start date' }, { kind: 'select', options: opts('2020', '2021', '2022', '2023') })),
    'gen.start:year',
  );
  assert.equal(typeOf(desc({ label: 'Date of birth', placeholder: 'DD/MM/YYYY' })), 'dob');
});

test('student and graduate-scheme questions', () => {
  const ask = (label, kind, options) =>
    typeOf(desc({ question: label }, { kind: kind || 'text', options: options ? opts(...options) : null }));
  const years = ['1st year', '2nd year', 'Final year'];
  assert.equal(ask('When does your course finish?'), 'edu.end');
  assert.equal(ask('When are you graduating?'), 'edu.end');
  // Whether that degree is finished (iCIMS's "Did You Graduate?" [In Progress | Not Received | Received]), never a date.
  assert.equal(ask('Did you graduate?', 'radio', ['Yes', 'No']), 'edu.completed');
  assert.equal(ask('Did You Graduate?', 'select', ['In Progress', 'Not Received', 'Received']), 'edu.completed');
  // iCIMS's "Highest Degree (Completed or Not Completed)" is each entry's degree, not the highest one you hold.
  const degrees = ['High School Diploma or Equivalent', 'Some College', "Bachelor's Degree", "Master's Degree"];
  assert.equal(ask('Highest Degree (Completed or Not Completed)', 'combo', degrees), 'edu.degree');
  assert.equal(ask('Highest Degree Obtained', 'select', degrees), 'edu.level');
  // iCIMS's date the degree is (or will be) received, in three parts; its "Country/Region/Location" is a country.
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  assert.equal(ask('Date Received / Date Expected to Receive (Month / Day / Year)', 'select', months), 'edu.end:month');
  assert.equal(typeOf(desc({ aria: 'Date Received / Date Expected to Receive Year' })), 'edu.end:year');
  assert.equal(typeOf(desc({ label: 'Country/Region/Location' }, { kind: 'combo' })), 'address.country');
  assert.equal(typeOf(desc({ label: 'Location (City, Country)' })), 'location');
  // "— Make a Selection —" is iCIMS's empty choice, never an answer.
  assert.equal(matcher.isPlaceholder(util.normalize('— Make a Selection —')), true);
  assert.equal(matcher.isPlaceholder(util.normalize('Please make a selection')), true);
  // A school-leaving year is a date too, answered from a school entry (eduLevelOf), never the degree's.
  assert.equal(ask('High school graduation year'), 'edu.end');
  assert.equal(ask('A level completion year'), 'edu.end');
  assert.equal(ask('What year of study are you in?', 'select', years), 'edu.year');
  assert.equal(ask('Current year of study', 'select', years), 'edu.year');
  assert.equal(ask('Class standing', 'select', ['Freshman', 'Sophomore', 'Junior', 'Senior']), 'edu.year');
  assert.equal(ask('Year of university entry', 'select'), null, 'the year you started is not your year of study');
  assert.equal(ask('Degree classification', 'select', ['First', '2:1', '2:2']), 'edu.classification');
  assert.equal(ask('Predicted degree class', 'select', ['First', '2:1', '2:2']), 'edu.classification');
  // Social-mobility questions mention "school" but ask about your background, not your university.
  assert.equal(ask('Did you receive free school meals?', 'select', ['Yes', 'No']), 'eeo.freeSchoolMeals');
  assert.equal(
    ask('What type of school did you attend between the ages of 11 and 16?', 'select', [
      'State-run or state-funded school',
      'Independent or fee-paying school',
    ]),
    'eeo.schoolType',
  );
  assert.equal(ask('I confirm that I will graduate in 2027', 'radio', ['Yes', 'No']), 'edu.end');
  assert.equal(ask('I confirm that I will graduate in 2027', 'checkbox'), 'edu.end');
  assert.equal(
    ask(
      'Tell us about a time you used university resources to solve a problem in your school or college life',
      'textarea',
    ),
    null,
    'an essay question is not the school name',
  );
});

test('work history, start dates and locations', () => {
  const ask = (label, kind, options) =>
    typeOf(desc({ question: label }, { kind: kind || 'text', options: options ? opts(...options) : null }));
  assert.equal(ask('Employment start date'), 'exp.start');
  assert.equal(ask('Employment end date'), 'exp.end');
  assert.equal(ask('Employer location'), 'exp.location');
  assert.equal(ask('Company city'), 'exp.location');
  assert.equal(ask('Preferred employment start date'), null);
  assert.equal(ask('Is your contract open ended?', 'textarea'), null);
  assert.equal(ask('Preferred start date'), 'job.startDate');
  assert.equal(ask('Start date for the internship'), 'job.startDate');
  assert.equal(ask('When are you able to start?'), 'job.startDate');
  assert.equal(ask('When will you be available to start?'), 'job.startDate');
  assert.equal(ask('Where would you be willing to relocate?', 'select'), 'job.locations');
  assert.equal(ask('How did you connect with us?', 'select'), 'job.referralSource');
});

test('contact and identity questions that only look like personal fields', () => {
  const ask = (label, kind, options) =>
    typeOf(desc({ question: label }, { kind: kind || 'text', options: options ? opts(...options) : null }));
  assert.equal(ask('Business phone'), null);
  assert.equal(ask('Company phone number'), null);
  assert.equal(ask('I consent to receive SMS text messages to my phone', 'checkbox'), 'optIn');
  assert.equal(ask('State'), 'address.state');
  assert.equal(ask('Please state your notice period'), 'job.noticePeriod');
  assert.equal(ask('Please state any reasonable adjustments you require', 'textarea'), null);
  assert.equal(ask('Nationality', 'select'), 'nationality');
  // Not your nationality: whether you hold another (No with one in your profile).
  assert.equal(ask('Do you hold any other citizenships?', 'select', ['Yes', 'No']), 'personal.dualNationality');
  assert.equal(ask('Dual nationality'), 'personal.dualNationality');
  assert.equal(ask('Pronouns'), 'pronouns');
  // Neither your pronouns nor your name.
  assert.equal(ask('How do you pronounce your name?'), 'name.pronunciation');
  assert.equal(ask('Name pronunciation'), 'name.pronunciation');
  assert.equal(ask('Has a bonding company ever denied you coverage?', 'select', ['Yes', 'No']), null);
  // The box for "Other" is for an answer the profile doesn't have.
  assert.equal(ask('If you selected Other, please specify'), null);
  assert.equal(ask('Other, please specify'), null);
  assert.equal(ask('If other, please state'), null);
  // A word in the help text alone is not enough.
  assert.equal(typeOf(desc({ label: 'Tell us more', describedby: 'Please follow your university policy' })), null);
});

test('skills and spoken languages', () => {
  const ask = (label, kind, options) =>
    typeOf(desc({ question: label }, { kind: kind || 'text', options: options ? opts(...options) : null }));
  assert.equal(ask('Which languages are you fluent in?'), 'languages');
  assert.equal(ask('Language fluency'), 'languages');
  assert.equal(ask('What programming languages do you know?'), 'skills');
  assert.equal(ask('What is your level of Python?', 'select'), null);
  assert.equal(ask('How proficient are you with Excel?', 'select'), null);
  assert.equal(
    ask('Do you have programming experience with any of the following?', 'checkboxes', ['Python', 'C++']),
    'skills',
  );
  // One of Workday's language entries ("Languages 1"): the language, "I am fluent in this language." and each skill's
  // level. A lone "Language" question is the list of your languages.
  const inEntry = (label, kind, extra) => typeOf(desc({ label, section: 'Languages 1' }, { kind, ...extra }));
  assert.equal(inEntry('Language', 'combo'), 'lang.name');
  assert.equal(inEntry('I am fluent in this language.', 'checkbox', { inputType: 'checkbox' }), 'lang.native');
  assert.equal(inEntry('Speaking', 'combo'), 'lang.level:speaking');
  assert.equal(inEntry('Overall', 'select'), 'lang.level:overall');
  assert.equal(inEntry('Proficiency Level', 'combo'), 'lang.level:proficiency level');
  // However a tenant words them: a required "Comprehension", "Reading Proficiency", "Understanding" and the like.
  for (const asked of [
    'Comprehension*',
    'Listening',
    'Understanding',
    'Reading Proficiency',
    'Writing Proficiency',
    'Overall Proficiency',
    'Level of proficiency in reading',
    'Reading / Writing',
    'Fluency Level',
    'How well do you speak it?',
  ])
    assert.match(inEntry(asked, 'combo'), /^lang\.level:/, asked);
  for (const tick of ['Native', 'Fluent', 'Mother tongue', 'Is this your native language?'])
    assert.equal(inEntry(tick, 'checkbox', { inputType: 'checkbox' }), 'lang.native', tick);
  assert.equal(inEntry('Language Name', 'combo'), 'lang.name', 'not yours');
  const LEVELS = opts('Beginner', 'Intermediate', 'Advanced', 'Fluent');
  const own = (label, section) => typeOf(desc({ label, section }, { kind: 'select', options: LEVELS }));
  assert.match(own('What is your level of French?', 'Questions'), /^lang\.level/);
  assert.match(own('Reading', 'French'), /^lang\.level/, 'under a heading that names the language');
  assert.equal(own('What is your level of Python?', 'Questions'), null, 'no spoken language');
  assert.equal(typeOf(desc({ label: 'Language' })), 'languages');
  assert.equal(typeOf(desc({ label: 'Speaking' }, { kind: 'select' })), null, 'no language entry around it');
});

test('acknowledgements can be dropdowns too', () => {
  assert.equal(
    typeOf(
      desc(
        { question: 'Please review our privacy notice and confirm' },
        { kind: 'select', options: opts('I confirm') },
      ),
    ),
    'consent',
  );
  for (const answer of ['I confirm', 'Acknowledged', 'I accept', 'Agree', 'I understand', 'Confirmed'])
    assert.equal(matcher.canonicalOf(answer), 'yes', answer);
});

test('real screening questions from graduate application forms', () => {
  const ask = (label, kind, options) =>
    typeOf(desc({ label, aria: label }, { kind: kind || 'combobox', options: options ? opts(...options) : null }));
  // Schools picked from a list, asked as a question.
  assert.equal(ask('Which university are you currently attending? Select "Other" if not listed'), 'edu.school');
  assert.equal(ask('Please re-confirm the university you currently attend'), 'edu.school');
  assert.equal(ask('Which institution do you currently attend/have most recently attended?'), 'edu.school');
  assert.equal(ask('What school do you currently attend?'), 'edu.school');
  assert.equal(
    ask('Are you currently enrolled at a university?', 'select', ['Yes', 'No']),
    'edu.enrolled',
    'not a school',
  );
  assert.equal(ask('Have you attended a university?'), null);
  assert.equal(ask('Please specify the grading scale used by your current school.'), 'edu.gpaScale', 'not the school');
  // Not a sponsorship, relocation or salary question just because a word appears.
  assert.equal(
    ask(
      'If you require any support or adjustments during the recruitment process for any reason including those related to a disability, please indicate here and we will be in contact. This does NOT include questions related to visa sponsorship or our recruitment timelines.',
    ),
    'job.adjustments',
  );
  assert.equal(
    ask(
      'Do you require any reasonable adjustments or accommodations to participate in the recruitment process? (i.e extra time on assessments, relocation of interview venue)',
    ),
    'job.adjustments',
  );
  assert.equal(ask('Are you willing to work in the office 5-days a week?'), 'job.onsite');
  assert.equal(ask('Are you comfortable being onsite 5 days a week at our Needham, MA Headquarters?'), null);
  assert.equal(
    ask(
      'We have several job paths as part of our QTA program. To help us understand which path(s) is/are best for you, which of these statements best describes your interest in CTC?',
    ),
    null,
  );
  assert.equal(ask('Expected CTC', 'text'), 'job.salary');
  assert.equal(ask('Are you available to work full-time for 6 consecutive months?'), null);
  assert.equal(
    ask('Are you able to work on-site at our Jupiter, FL office for a 10-week Summer 2027 internship?'),
    null,
  );
  assert.equal(ask('Are you legally able to work in the UK?'), 'job.authorized');
  assert.equal(
    ask(
      'Do you have the right to work in the United States? Rothesay will not sponsor a work visa for this internship.',
    ),
    'job.authorized',
  );
  assert.equal(
    ask('Can you perform all of the essential functions of this role with or without reasonable accommodations?'),
    null,
  );
  // A yes/no question is never answered with a name, a username or a subject.
  assert.equal(
    ask(
      'Are you related to anyone now working for Graham or anyone who has previously worked for Graham? If yes, list (name, relationship)',
      'text',
    ),
    'compliance.relatives',
    'never a name: answered from "Relatives working here"',
  );
  assert.equal(
    ask(
      'Do you have an immediate family member or domestic partner employed by Ernst & Young, that engages in audit work?',
      'text',
    ),
    'compliance.acquaintances',
    'the auditors, not the employer: yours to say',
  );
  // Never a subject: Yes or No, from whether yours is one of those named (Appian).
  assert.equal(
    ask(
      'Are you currently pursuing a Major in one of the following disciplines: Computer Science or Computer Engineering',
    ),
    'edu.majorIn',
  );
  assert.equal(
    ask('Do you have a GitHub profile? Please share the link', 'text'),
    'links.github',
    'a link box is still a link box',
  );
});

test('education questions from graduate application forms', () => {
  const ask = (label, kind, options) =>
    typeOf(desc({ label, aria: label }, { kind: kind || 'combobox', options: options ? opts(...options) : null }));
  assert.equal(
    ask('Please select all fields of study that closely align with your education background', 'checkboxes', [
      'Statistics',
      'Mathematics',
      'Computer Science',
    ]),
    'edu.field',
  );
  assert.equal(ask('Please select your Subjects(s)', 'checkboxes', ['Computer Science', 'Mathematics']), 'edu.field');
  assert.equal(ask('For your most recent degree, what is/was your GPA (normalized to a 4.0 scale)?'), 'edu.gpa');
  assert.equal(ask('GPA (Graduate)'), 'edu.gpa');
  assert.equal(ask('Undergraduate GPA', 'text'), 'edu.gpa');
  assert.equal(
    ask('What is your graduation year (class of 2030 and 2031 undergraduate degrees will not be considered)?'),
    'edu.end:year',
  );
  assert.equal(ask('Are you an undergraduate student?', 'select', ['Yes', 'No']), 'edu.enrolled', 'at that level');
  assert.equal(ask('What year do you plan on finishing your university studies?'), 'edu.end:year');
  assert.equal(ask('In which year will you/ did you leave academia?'), 'edu.end:year');
  assert.equal(
    ask('Please indicate the maximum possible score/GPA at your institution, if applicable.', 'text'),
    'edu.gpaScale',
    'what a GPA is out of, never the GPA',
  );
  assert.equal(
    ask('What are you on track to receive/ did you receive in your Undergraduate degree?', 'select', [
      'First Class',
      'Upper-Second Class',
      'Lower-Second Class',
      'Third Class',
    ]),
    'edu.classification',
  );
  assert.equal(ask('What is the approximate date that you could start?', 'text'), 'job.startDate');
  assert.equal(
    ask('Please indicate the employer or organization of your most recent working experience.', 'text'),
    'job.currentCompany',
  );
  assert.equal(
    ask('Indicate the title of your most recent work experience, if applicable.', 'text'),
    'job.currentTitle',
  );
});

test('acknowledgements, demographics and answers given by the options', () => {
  const ask = (label, kind, options) =>
    typeOf(desc({ label, aria: label }, { kind: kind || 'combobox', options: options ? opts(...options) : null }));
  assert.equal(ask('Candidate Confidentiality Agreement'), 'consent');
  assert.equal(ask('Recruitment Privacy Notice', 'select', ['Acknowledge']), 'consent');
  assert.equal(ask('Privacy Notice', 'checkboxes', ['Acknowledge']), 'consent');
  assert.equal(ask('Essay portion: answer at least 2 of the 3 essays below', 'select', ['I understand']), 'consent');
  assert.equal(
    ask('Programme', 'select', ['Summer Internship']),
    null,
    'one option is not an acknowledgement by itself',
  );
  for (const answer of ['Acknowledge/Confirm', 'I acknowledge and agree', 'Acknowledge & Agree', 'Understood'])
    assert.equal(matcher.canonicalOf(answer), 'yes', answer);
  assert.equal(
    ask('Voluntary Demographic Questions (for applicants residing in the UK ONLY)', 'select', [
      'Male',
      'Female',
      'Prefer not to say',
    ]),
    'eeo.gender',
  );
  assert.equal(ask('Age', 'select', ['16 - 17', '18 - 21', '22 - 30']), 'age');
  assert.equal(ask('What is your age range?'), 'age');
  assert.equal(ask('Average deal size'), null);
});

test('help text and wrapper ids do not make a phone field', () => {
  assert.equal(
    typeOf(
      desc({
        label: 'Start your job search here',
        placeholder: 'Enter keywords here',
        name: 'searchKeyword',
        ancestors: 'advanced_search_filters_mobile_modal_no_show',
      }),
    ),
    null,
  );
  assert.equal(
    typeOf(
      desc({
        label:
          'Mobile Number (required) For international numbers, start with a + and then the country code, followed by the phone number.',
      }),
    ),
    'phone',
  );
  assert.equal(typeOf(desc({ label: 'Phone number (including country code)' })), 'phone');
  assert.equal(
    typeOf(desc({ label: 'Country code' }, { kind: 'select', options: opts('+1', '+44') })),
    'phone.countryCode',
  );
});

test('live survey (Glasgow undergraduate): a box for the whole number, code included, is the phone, not its code', () => {
  const type = (label, kind = 'text') => typeOf(desc(label, { kind, inputType: kind }));
  for (const label of [
    'Mobile number (inc. country code)',
    'Mobile number (inc country code)',
    'Telephone number (with international dialling code)',
    'Mobile phone number including international dialling code',
    'Phone number, including country and area code',
    'Mobile phone number (country code + number)',
    'Mobile Number (+CountryCode)',
    'Mobile (incl. dialling code)',
    'Mobile Number (incl. international code)',
    'Mobile number including area code',
    'Phone number (country code first)',
    'Phone (+44…)',
    'Phone (mobile or landline)',
    'WhatsApp number',
    'Home telephone number',
  ])
    assert.equal(type(label), 'phone', label);
  assert.equal(type('Mobile number (inc. country code)', 'tel'), 'phone');
  assert.equal(type('Mobile (incl. dialling code)', 'number'), 'phone');
  // A box of its own for the code still is one; an area code or a texted code is no phone number.
  for (const label of [
    'Country code',
    'Phone country code',
    'Dialling code',
    'International dialling code',
    'Phone number country code',
    'Mobile Phone Country Code',
  ])
    assert.equal(type(label), 'phone.countryCode', label);
  assert.equal(
    typeOf(desc('Country/Region Code:*', { kind: 'select', options: opts('- Select -', 'UNITED KINGDOM (+44)') })),
    'phone.countryCode',
  );
  assert.equal(type('Phone area code'), null);
  assert.equal(type('Area code'), null);
  assert.equal(type('Mobile verification code'), 'otp');
  // Another number than your mobile is left empty, in a tel box too: one it calls another is yours to add (never the
  // AI's), the rest unrecognised.
  for (const label of ['Alternative phone number', 'Secondary phone', 'Other phone'])
    assert.equal(type(label), 'contact.other', label);
  for (const label of ['Mobile number (if different from above)', 'Landline', 'Home phone (landline)'])
    assert.equal(type(label), null, label);
  assert.equal(type('Alternative phone number', 'tel'), 'contact.other');
  // Names are still names.
  assert.equal(type('First name (as on passport)'), 'name.first');
  assert.equal(type('First'), 'name.first');
});

test('salary currency and pay period boxes are not the salary; a green card is not a payment card', () => {
  const currencies = opts('US Dollar ($)', 'Canadian Dollar ($)', 'Euro (€)', 'British Pound (£)');
  assert.equal(
    typeOf(
      desc(
        { nearby: 'Desired Salary', name: 'salaryCurrency', attrs: 'candidate.salary.currency' },
        { kind: 'select', options: currencies },
      ),
    ),
    'job.salaryCurrency',
  );
  assert.equal(
    typeOf(
      desc({ attrs: 'candidate.salary.period' }, { kind: 'select', options: opts('Hourly', 'Monthly', 'Yearly') }),
    ),
    null,
  );
  assert.equal(typeOf(desc({ label: 'Desired Salary Type' }, { kind: 'combo' })), null);
  assert.equal(typeOf(desc({ placeholder: 'Desired Salary', name: 'cSalary' })), 'job.salary');
  assert.equal(
    typeOf(
      desc(
        { label: 'Are you a US citizen or lawful permanent resident (green card holder)?' },
        { kind: 'select', options: opts('Yes', 'No') },
      ),
    ),
    'citizen',
    'answered from your nationality, never a card field',
  );
});

test('salary ranges in a dropdown are still the salary', () => {
  assert.equal(
    typeOf(
      desc({ label: 'Salary expectations' }, { kind: 'select', options: opts('$80k-$120k', '$120k-$160k', '$160k+') }),
    ),
    'job.salary',
  );
});

test('an "Autofill from resume" upload is not the resume field', () => {
  const file = (signals) => typeOf(desc(signals, { kind: 'file' }));
  assert.equal(
    file({ nearby: 'Autofill from resume Upload your resume here to autofill key application fields.' }),
    null,
  );
  assert.equal(
    file({ nearby: "Apply with resume Upload your resume and we'll automatically fill out your application" }),
    null,
  );
  assert.equal(file({ label: 'Resume' }), 'file.resume');
});

test("an employer's location or address is the job's, not yours", () => {
  assert.equal(typeOf(desc('Employer Location (City, State, Zip)')), 'exp.location');
  assert.equal(typeOf(desc('Employer Address')), 'exp.location');
  assert.equal(typeOf(desc('Company city')), 'exp.location');
  assert.equal(typeOf(desc('State')), 'address.state');
  assert.equal(typeOf(desc('Street address')), 'address.line1');
});

test('Ashby UK internship form: right to work, graduation window, parents, AI policy', () => {
  const yn = ['Yes', 'No'];
  const ask = (label, kind, options) =>
    typeOf(desc({ question: label }, { kind: kind || 'radio', options: options ? opts(...options) : null }));
  assert.equal(
    ask(
      'Do you have the right to work in the region? This role will be in the office 5 days a week. Work authorization in the internship location is required. Sponsorship for internships is not available at this time.',
      'radio',
      yn,
    ),
    'job.authorized',
  );
  assert.equal(ask('Are you able to work in the UK without restrictions?', 'radio', yn), 'job.authorized');
  assert.equal(
    ask('Are you currently a university student who will graduate Fall of 2027 or Spring 2028?', 'radio', yn),
    'edu.end',
  );
  assert.equal(ask('Are you a recent graduate?', 'radio', yn), null);
  assert.equal(
    ask('What is the highest level of education completed by either of your parents or guardians?', 'radio', [
      'Primary school or below',
      'Secondary school (High school)',
      "Bachelor's degree (University undergraduate degree)",
    ]),
    'eeo.parentsDegree',
  );
  assert.equal(
    ask(
      'AI Policy for Application While we support the use of AI tools to enhance productivity in your role, we ask that you refrain from using AI assistants during the application process.',
      'radio',
      yn,
    ),
    null,
  );
});

test('round 2 (US tech / EU finance Greenhouse forms): what each question really asks', () => {
  const yn = ['Yes', 'No'];
  const ask = (label, kind, options) =>
    typeOf(desc({ label }, { kind: kind || 'combobox', options: options ? opts(...options) : null }));
  // SpaceX: a "Portfolio" upload (button "Attach") is not the CV; the CV upload still is.
  assert.equal(
    typeOf(desc({ label: 'Attach', question: 'Portfolio', id: 'question_37206157002' }, { kind: 'file' })),
    null,
  );
  assert.equal(typeOf(desc({ label: 'Attach', question: 'Resume/CV', id: 'resume' }, { kind: 'file' })), 'file.resume');
  assert.equal(typeOf(desc({ label: 'Resume / portfolio' }, { kind: 'file' })), 'file.resume');
  // "How much experience in C programming language do you have?" {Less than 3 months…} is not your skills list.
  assert.equal(ask('How much experience in C++ programming language do you have?'), 'job.languageMonths');
  assert.equal(ask('Which programming languages do you know?', 'checkboxes', ['Python', 'C++']), 'skills');
  assert.equal(ask('Please select the month you will be able to start your internship.'), 'job.startDate:month');
  assert.equal(ask('Answer Certification', 'combobox', yn), 'consent');
  assert.equal(ask('What is your highest level of completed education?'), 'edu.level');
  // Anduril: "…technology that is subject to U.S. export controls" is not a field of study.
  assert.equal(
    ask(
      'EXPORT CONTROLS - This position requires access to information and technology that is subject to U.S. export controls.',
    ),
    null,
  );
  assert.equal(
    ask('Language Skill(s) (Check all that apply)', 'checkboxes', ['English (ENG)', 'French (FRA)']),
    'languages',
  );
  assert.equal(ask('Additional languages', 'combobox'), 'languages');
  // Palantir: the hint to pick "Other" belongs to the school question itself.
  assert.equal(
    ask(
      'Which university are you currently attending or did you last attend? Please select "Other (School Not Listed)" if your school is not listed.',
      'select',
      ['Aalborg University', 'Other (School Not Listed)'],
    ),
    'edu.school',
  );
  assert.equal(ask('If your school is not listed, please enter it here', 'text'), null);
  // KKR: Yes/No questions mentioning portfolio companies; a polite request is not a yes/no question.
  assert.equal(
    ask('Have you interviewed with KKR, its affiliates or any of its portfolio companies in the past?', 'combobox'),
    null,
  );
  assert.equal(ask('Do you have a portfolio? Please share the link', 'text'), 'links.portfolio');
  assert.equal(
    ask("Could you please provide your Bachelor's degree classification?", 'combobox'),
    'edu.classification',
  );
  assert.equal(ask('Could you relocate to London?', 'combobox', yn), 'job.relocate');
  // Examples don't say what the question asks for.
  assert.equal(
    ask(
      'Please share what you are actively involved in outside of the classroom. For example: student clubs, partner organizations, research, work study',
      'text',
    ),
    null,
  );
  assert.equal(
    ask('Are you fluent in French? (Please note this is a requirement for this role)', 'radio', yn),
    'languages',
  );
  assert.equal(ask('Do you speak any languages?', 'radio', yn), null);
  // William Blair: the facts come first, the question after them.
  assert.equal(
    ask(
      'The internship is a 3 month placement running from 1 July to 30 September 2027. Can you confirm that you are available to work on a full-time basis for the duration of the internship?',
      'combobox',
      yn,
    ),
    'job.startDate',
  );
});

test('round 2 (Ashby / Gemini): combined uploads, acknowledgement checklists, SMS opt-ins, school questions', () => {
  const ask = (signals, kind, options) =>
    typeOf(desc(signals, { kind: kind || 'radio', options: options ? opts(...options) : null }));
  // Agentis: one upload for both documents takes the CV; a cover letter upload is still the letter.
  assert.equal(
    ask({ label: 'Please attach a copy of your cover letter and resume in a single combined document.' }, 'file'),
    'file.resume',
  );
  assert.equal(ask({ label: 'Cover Letter' }, 'file'), 'file.coverLetter');
  assert.equal(ask({ label: 'Attach', id: 'cover_letter' }, 'file'), 'file.coverLetter');
  // Gemini: a required group of statements to tick is an acknowledgement.
  assert.equal(
    ask({ question: 'Applicant Privacy Statement', name: 'question_68277061[]' }, 'checkboxes', [
      'By clicking this box and submitting your application, you consent to our Applicant Privacy Statement.',
      'By clicking this box and submitting your application, you consent to third-party background checks.',
    ]),
    'consent',
  );
  // Base Power: an SMS opt-in named "communicationConsent" is not.
  assert.equal(
    ask(
      {
        question:
          'Check Yes or No to indicate your agreement to receive text message updates from Base Power Inc. regarding your job application.',
        name: 'communicationConsent',
      },
      'radio',
      ['Yes - I consent to receiving text messages', 'No - I do not consent to receiving text messages'],
    ),
    'optIn',
  );
  assert.equal(ask({ label: 'Interview Recording Consent' }, 'radio', ['Yes', 'No']), 'consent');
  assert.equal(
    ask(
      {
        label:
          'Which university are you currently enrolled in, or from which institution did you receive your most recent degree?',
      },
      'combobox',
    ),
    'edu.school',
  );
  assert.equal(ask({ label: 'What university degree do you hold?' }, 'text'), null);
  assert.equal(
    ask({ question: 'Are you interested in full-time employment opportunities with us upon graduation?' }, 'radio', [
      'Yes',
      'No',
    ]),
    null,
  );
});

test('round 2 (UK engineering / EU Greenhouse): right to work after a preamble, modules, essays, uploads', () => {
  const ask = (label, kind, options) =>
    typeOf(desc({ label }, { kind: kind || 'combobox', options: options ? opts(...options) : null }));
  // BakerHicks: the sponsorship sentence is a preamble; the question is about your right to work.
  assert.equal(
    ask(
      'Due to recent changes to salary thresholds set by UKVI, this position does not support visa sponsorship in any capacity. Do you currently have the right to work in the UK?',
    ),
    'job.authorized',
  );
  assert.equal(ask('Will you now or in the future require visa sponsorship?'), 'job.sponsorship');
  // Armstrong Watson on Pinpoint: needing a permit is needing sponsorship, and having one is the right to work.
  assert.equal(ask('Do you require a Work Permit to work in the United Kingdom?'), 'job.sponsorship');
  assert.equal(ask('Do you have a valid work permit?'), 'job.authorized');
  // An essay about your visa status wants more than "No".
  assert.equal(
    ask(
      'BakerHicks are unable to consider applications from candidates on the Graduate visa. Therefore, please outline your current UK right to work status, including visa type and expiry date, whether you require sponsorship now or in the future',
      'textarea',
    ),
    null,
  );
  assert.equal(ask('Do you require sponsorship?', 'textarea'), 'job.sponsorship');
  // "Building Services" modules are not a flat number.
  assert.equal(
    ask(
      'Which of the following relevant Building Services or Mechanical Engineering modules have you completed as part of your degree?',
      'checkboxes',
      ['HVAC', 'Thermodynamics'],
    ),
    null,
  );
  assert.equal(
    ask('What inspired you to pursue a career in mechanical building services engineering?', 'textarea'),
    null,
  );
  assert.equal(ask('Flat / building', 'text'), 'address.line2');
  assert.equal(ask('Apartment, suite, unit, building, floor, etc.', 'text'), 'address.line2');
  assert.equal(ask('When would you like to start your internship? (Month/Year)', 'text'), 'job.startDate');
  assert.equal(ask('Please attach any other documents (School report, University certificate etc).', 'file'), null);
  // Teamtailor: "Additional files" whose id says "file".
  assert.equal(
    typeOf(
      desc(
        {
          label: 'Additional files',
          aria: 'Drop your file or upload, Additional files',
          id: 'candidate_file_remote_url',
        },
        { kind: 'file' },
      ),
    ),
    null,
  );
  assert.equal(
    typeOf(
      desc(
        { label: 'Upload CV', aria: 'Drop your file or upload, Upload CV', id: 'candidate_resume_remote_url' },
        { kind: 'file' },
      ),
    ),
    'file.resume',
  );
  assert.equal(ask('Current Notice Period', 'combobox'), 'job.noticePeriod');
  assert.equal(ask('From what date are you available for an internship?', 'text'), 'job.startDate');
  assert.equal(ask('When will you be available?', 'text'), 'job.startDate');
});

test('round 2 (FR / DE / IT / ES forms): whole-name labels, dial-code pickers, Personio custom question ids', () => {
  assert.equal(typeOf(desc({ label: 'Nom complet', placeholder: 'Prénom et nom' })), 'name.full');
  assert.equal(typeOf(desc({ label: 'Name', placeholder: 'Vor- und Nachname' })), 'name.full');
  assert.equal(typeOf(desc('Nombre y apellidos')), 'name.full');
  assert.equal(typeOf(desc('Nome e cognome')), 'name.full');
  assert.equal(typeOf(desc('Nom et prénom')), 'name.full');
  assert.equal(typeOf(desc('Prénom')), 'name.first');
  assert.equal(typeOf(desc('Nom')), 'name.last');
  assert.equal(typeOf(desc('Nachname')), 'name.last');
  assert.equal(typeOf(desc('Cognome')), 'name.last');
  assert.equal(
    typeOf(
      desc(
        { aria: "Sélectionner l'indicatif du pays: France", id: 'country-select-input-candidate.phone-8' },
        { kind: 'combo' },
      ),
    ),
    'phone.countryCode',
  );
  assert.equal(
    typeOf(desc({ label: 'Ländervorwahl' }, { kind: 'select', options: opts('+49', '+44', '+33') })),
    'phone.countryCode',
  );
  // Personio: "field-custom_attribute_…" ids.
  const personio = (label, kind, options) =>
    typeOf(
      desc(
        { label, id: 'field-custom_attribute_4621875', name: 'custom_attribute_4621875' },
        { kind: kind || 'text', options: options ? opts(...options) : null },
      ),
    );
  assert.equal(
    personio('Academical Transcripts', 'select', ['Please select', 'High School Degree', 'University Degrees']),
    null,
  );
  assert.equal(personio('Which tech startup would you recommend to us for further evaluation? And Why?'), null);
  assert.equal(personio('Alternative office'), null);
  assert.equal(personio('Field of study'), 'edu.field');
  assert.equal(typeOf(desc('Field')), 'edu.field');
});

test('round 2 (defence / engineering): security clearance held vs eligible, citizenship yes/no', () => {
  const yn = ['Yes', 'No'];
  const ask = (q) => typeOf(desc({ question: q }, { kind: 'radio', options: opts(...yn) }));
  assert.equal(ask('Do you currently hold an active US security clearance?'), 'job.clearance');
  assert.equal(ask('What is your current security clearance level?'), 'job.clearance');
  assert.equal(
    ask('Are you eligible to obtain the security clearance specified in the job description?'),
    'job.clearanceEligible',
  );
  assert.equal(ask('Are you able to hold a U.S. Security Clearance?'), 'job.clearanceEligible');
  assert.equal(ask('Are you willing to undergo a security clearance process?'), 'job.clearanceEligible');
  assert.equal(ask('Do you hold, or are you willing to obtain, SC clearance?'), 'job.clearanceEligible');
  assert.equal(
    ask('This role requires a UK security clearance and background checks. These include holding British Citizenship.'),
    'job.clearanceEligible',
  );
  assert.equal(ask('Are you a U.S. citizen?'), 'citizen');
  assert.equal(ask('Are you an EU citizen?'), 'citizen');
  assert.equal(ask('Are you a dual citizen?'), null);
});

test('round 2 (Pinpoint DE / UK law): school-leaving grades, "please state", processing consent, current firm', () => {
  const ask = (label, kind, options) =>
    typeOf(desc({ label }, { kind: kind || 'text', options: options ? opts(...options) : null }));
  assert.equal(ask('Please state what university you studied at'), 'edu.school');
  assert.equal(ask('State', 'text'), 'address.state');
  assert.equal(ask('(Required) Allow us to process your personal information.', 'checkbox'), 'consent');
  assert.equal(
    ask(
      'DECLARATION OF CONSENT FOR INCLUSION IN THE APPLICANT DATABASE I consent to Cinven storing my data for future vacancies',
      'combobox',
    ),
    'optIn',
  );
  assert.equal(ask('Which firm/organisation do you currently work for?'), 'job.currentCompany');
  assert.equal(
    ask('Is the Gender you identify with the same as registered at birth?', 'combobox'),
    'eeo.genderIdentitySame',
  );
  assert.equal(ask('Gender', 'combobox'), 'eeo.gender');
  assert.equal(
    fields.eduLevelOf(util.normalize('Final grade obtained in School Graduation (Abitur or equivalent)')),
    'highschool',
  );
  assert.equal(fields.eduLevelOf(util.normalize('Final grade obtained in Bachelor’s Degree')), 'bachelor');
  assert.equal(fields.eduLevelOf(util.normalize('Baccalaureate degree GPA')), null);
});

test('diversity and background questions: FSM, care, carers, refugees, bursaries, religion, orientation, identity', () => {
  const yn = ['Yes', 'No', 'Prefer not to say'];
  const ask = (q, kind, options) =>
    typeOf(desc({ question: q }, { kind: kind || 'radio', options: opts(...(options || yn)) }));
  for (const q of [
    'If you finished school after 1980, were you eligible for free school meals at any point during your school years?',
    'Free school meals eligibility',
    'Did you receive free school meals during your school years?',
    'Were you eligible for Pupil Premium?',
    'Did you qualify for free or reduced-price lunch?',
  ])
    assert.equal(ask(q), 'eeo.freeSchoolMeals', q);
  assert.equal(ask('Have you ever been in care?'), 'eeo.careLeaver');
  assert.equal(ask('Are you a care leaver?'), 'eeo.careLeaver');
  assert.equal(ask('Have you spent time in local authority care?'), 'eeo.careLeaver');
  assert.equal(ask('Are you a young carer?'), 'eeo.carer');
  assert.equal(ask('Do you have caring responsibilities?'), 'eeo.carer');
  assert.equal(ask('Are you a refugee or asylum seeker?'), 'eeo.refugee');
  assert.equal(ask('Are you a refugee under 8 U.S.C. 1157?'), null, 'work authorisation, not diversity');
  assert.equal(ask('Did you receive a means-tested bursary or grant at university?'), 'eeo.bursary');
  assert.equal(ask('Were you in receipt of a maintenance grant?'), 'eeo.bursary');
  assert.equal(
    ask('What type of school did you attend?', 'select', ['State school', 'Independent school with a bursary']),
    'eeo.schoolType',
  );
  assert.equal(ask('What is your religion or belief?', 'select', ['Christian', 'Muslim']), 'eeo.religion');
  assert.equal(ask('What is your sexual orientation?', 'select', ['Bi', 'Gay/Lesbian']), 'eeo.sexualOrientation');
  assert.equal(
    ask('Is the gender you identify with the same as the sex you were registered at birth?'),
    'eeo.genderIdentitySame',
  );
  assert.equal(ask('Do you identify as transgender?'), 'eeo.genderIdentitySame');
  assert.equal(
    ask('How would you describe your gender identity?', 'select', ['Man', 'Woman', 'Non-binary']),
    'eeo.gender',
  );
  assert.equal(ask('Do you identify as LGBTQIA (Lesbian, Gay, Bisexual, Transgender, Queer)?'), 'eeo.lgbt');
  assert.equal(ask('Do you consider yourself to be neurodivergent?'), 'eeo.neurodivergent');
  assert.equal(
    typeOf(desc('What was the postcode of your home when you were 14?')),
    'eeo.postcodeAt14',
    'not your current postcode',
  );
  assert.equal(typeOf(desc('Postcode')), 'address.postalCode');
});

test('conflicts of interest: government officials and PEPs, relatives, worked here before', () => {
  const ask = (q, kind) => typeOf(desc({ question: q }, { kind: kind || 'radio', options: opts('Yes', 'No') }));
  for (const q of [
    'Are you, or is any immediate family member (parent, spouse, sibling, child), a current or former government official, public official, or employee of a state-owned entity?',
    'Are you a politically exposed person (PEP)?',
    'Were your parents involved in government?',
    'Are you related to a government official?',
    'Do you or anyone in your family have a personal, client, and/or government connection to KKR?',
  ])
    assert.equal(ask(q), 'compliance.government', q);
  assert.equal(
    typeOf(
      desc({
        label:
          'Government officials engaged in enforcing laws may review this information as required by law; it will be kept confidential.',
      }),
    ),
    null,
    'EEO notice text',
  );
  assert.equal(
    ask('Do you have any family members currently employed by KKR (inclusive of Global Atlantic)?'),
    'compliance.relatives',
  );
  assert.equal(ask('Have you previously worked at Man?'), 'compliance.previouslyEmployed');
  assert.equal(ask('Have you ever been employed by William Blair?'), 'compliance.previouslyEmployed');
  assert.equal(ask('Have you previously applied to Point72?'), 'compliance.previouslyApplied');
  assert.equal(ask('Are you currently, or have you ever been, employed by Deloitte in any capacity?'), null);
});

test('Hong Kong and EU personal details: Chinese / English names, ID cards, German / French / Italian labels', () => {
  const cases = {
    'Chinese name': null,
    'Name in Chinese': null,
    'Name (native script)': null,
    'English name': 'name.preferred',
    'Full name (as shown on HKID)': 'name.full',
    'Identity card number': null,
    'HKID number': null,
    'Card number': 'cc.number',
    'Straße und Hausnummer': 'address.line1',
    Mobilnummer: 'phone',
    Gehaltsvorstellung: 'job.salary',
    'Frühester Eintrittstermin': 'job.startDate',
    Kündigungsfrist: 'job.noticePeriod',
    Nationalité: 'nationality',
    Nazionalità: 'nationality',
    'Data di nascita': 'dob',
    'Prétentions salariales': 'job.salary',
    Disponibilité: 'job.startDate',
  };
  for (const [label, want] of Object.entries(cases)) assert.equal(typeOf(desc(label)), want, label);
});

test('public function / public trust questions are the government-official answer', () => {
  for (const q of [
    'Do you hold or have you held a prominent public function?',
    'Have you ever held a position of public trust?',
    'Are you a politically exposed person (PEP)?',
  ])
    assert.equal(typeOf(desc(q, { kind: 'radio' })), 'compliance.government', q);
});

test('a privacy notice to "acknowledge/confirm" is an acknowledgement however the form asks it', () => {
  const q = 'Please review Graham’s Privacy Notice for Job Applicants below and acknowledge/confirm.*';
  const ask = (signals, kind, options) => typeOf(desc(signals, { kind, options: options ? opts(...options) : null }));
  assert.equal(ask({ label: 'Acknowledge/Confirm', question: q }, 'checkbox'), 'consent');
  assert.equal(ask({ label: q }, 'checkbox'), 'consent');
  assert.equal(ask({ label: q }, 'checkboxes', ['Acknowledge/Confirm']), 'consent');
  assert.equal(ask({ label: q }, 'select', ['Please select', 'Acknowledge/Confirm']), 'consent');
  assert.equal(ask({ label: q }, 'combobox', ['Acknowledge/Confirm']), 'consent');
  assert.equal(ask({ label: q }, 'radio', ['Yes', 'No']), 'consent');
  // The answer each of those gets once acknowledgements are ticked.
  const v = fields.resolve('consent', {}, { consents: true });
  assert.equal(matcher.matchOption(opts('Please select', 'Acknowledge/Confirm'), v), 1);
  assert.equal(matcher.matchOption(opts('Yes', 'No'), v), 0);
});

test('SuccessFactors account pages: "Country/Region Code", "Country/Region of Residence" and their kin', () => {
  const sel = (label) => typeOf(desc(label, { kind: 'select', options: opts('- Select -', 'FRANCE', 'GERMANY') }));
  // Real SuccessFactors labels (Moody's "Create an Account").
  assert.equal(sel('Country/Region Code:*'), 'phone.countryCode');
  assert.equal(sel('Country/Region of Residence:*'), 'address.country', 'a country, not a state or region');
  assert.equal(typeOf(desc({ aria: 'Country/Region of Residence' }, { kind: 'select' })), 'address.country');
  for (const label of ['Country/Region', 'Country or Region', 'Country / Territory', 'Country and Region'])
    assert.equal(sel(label), 'address.country', label);
  for (const label of ['Mobile Phone Country Code', 'Phone Country/Region Code', 'Country / Region Dialing Code'])
    assert.equal(sel(label), 'phone.countryCode', label);
  // A state is still a state, and Workday's "countryRegion" id is its state box.
  for (const label of ['State / Province / Region', 'Region', 'State/Territory'])
    assert.equal(sel(label), 'address.state', label);
  assert.equal(typeOf(desc({ attrs: 'addressSection_countryRegion' }, { kind: 'combo' })), 'address.state');
});

test('account pages: retyped emails, chosen and retyped passwords, passcodes, "I’m not a robot"', () => {
  const pw = (label) => typeOf(desc(label, { kind: 'password', inputType: 'password' }));
  for (const label of ['Retype Email Address:*', 'Confirm Email', 'Re-enter email', 'Verify email address'])
    assert.equal(typeOf(desc(label)), 'email.confirm', label);
  for (const label of ['Choose Password:*', 'Create Password', 'New Password', 'Password'])
    assert.equal(pw(label), 'account.password', label);
  for (const label of [
    'Retype Password:*',
    'Re-enter password',
    'Verify New Password',
    'Confirm New Password',
    'Repeat password',
  ])
    assert.equal(pw(label), 'account.passwordConfirm', label);
  // SuccessFactors' emailed passcode box is type="password": the code, never your password.
  assert.equal(pw('*Passcode:'), 'otp');
  assert.equal(pw('One-Time Password'), 'otp');
  assert.equal(typeOf(desc('Verification code')), 'otp');
  assert.equal(typeOf(desc('Enter the 6-digit code')), 'otp');
  assert.equal(typeOf(desc('Security code')), null, 'bare "Security code" is gated without card context');
  assert.equal(
    typeOf(desc({ label: 'Security code', section: 'Payment' })),
    'cc.cvc',
    'a card’s security code in a payment section is not an emailed code',
  );
  assert.equal(typeOf(desc('Promo code')), 'page');
  // A plain checkbox, never a CAPTCHA widget's ARIA box.
  const box = (label, inputType) => typeOf(desc(label, { kind: 'checkbox', inputType }));
  assert.equal(box("I'm not a robot", 'checkbox'), 'human');
  assert.equal(box('Confirm you are human', 'checkbox'), 'human');
  assert.equal(box("I'm not a robot", 'div'), null);
});

test('UK education questions: courses are what you study, never the university (Teamtailor: Alloyed)', () => {
  const ask = (label, kind, options) =>
    typeOf(desc({ label }, { kind: kind || 'text', options: options ? opts(...options) : null }));
  // Teamtailor labels end in a screen-reader "Required"; the dropdown is a menu button.
  assert.equal(ask('University: Required', 'combo'), 'edu.school');
  for (const label of [
    'University Course',
    'University Course Required',
    'Course',
    'Course title',
    'Course studied',
    'Name of course',
    'Programme name',
    'Course / subject',
    'Which course are you studying?',
    'Which university course are you studying?',
  ])
    assert.equal(ask(label), 'edu.field', label);
  assert.equal(ask('Degree course'), 'edu.degree', 'a text box gets "BSc in Computer Science"');
  assert.equal(ask('When does your course finish?'), 'edu.end');
  assert.equal(ask('Relevant courses'), null, 'a list of courses is not your degree subject');
  assert.equal(ask('Course code'), null);
  // "Other" boxes after a school list are for a school the list didn't have.
  for (const label of [
    'University (if other, please specify)',
    'University (Other)',
    'Other university',
    'School name (if not listed)',
  ])
    assert.equal(ask(label), null, label);
});

test('degree classification is its own question; A-levels, UCAS points and a role classification are not', () => {
  const ask = (label, kind, options) =>
    typeOf(desc({ label }, { kind: kind || 'text', options: options ? opts(...options) : null }));
  for (const label of [
    'Expected/Achieved Degree Classification',
    'Predicted degree classification',
    'Expected/achieved grade',
    'Degree result',
    'Final degree grade (or predicted)',
    'What degree classification do you expect to achieve?',
    'Degree class',
    'Honours',
    'Expected honours',
  ])
    assert.equal(ask(label), 'edu.classification', label);
  assert.equal(
    ask('Expected/Achieved Degree Classification', 'combo'),
    'edu.classification',
    '"degree" in the label never makes it the degree',
  );
  assert.equal(
    ask('What did you receive in your degree?', 'select', ['First Class Honours (1st)', '2:1', '2:2', 'Third']),
    'edu.classification',
  );
  assert.equal(ask('Grade', 'select', ['1st', '2:1', '2:2', 'Pass']), 'edu.classification');
  assert.equal(ask('A-level grades'), 'edu.gpa', 'answered from a school entry, never the degree class');
  assert.equal(ask('Predicted A-level grades'), 'edu.gpa');
  assert.equal(ask('UCAS points'), 'edu.ucasPoints', 'added up from A-level grades');
  assert.equal(ask('GPA'), 'edu.gpa');
  assert.equal(ask('Overall Result (GPA)'), 'edu.gpa', 'Workday asks for the GPA');
  assert.equal(
    ask(
      'Graduate Engineer / Summer Internship Please select which role classification you would like to progress with.',
      'radio',
      ['Graduate Engineer', 'Summer Internship'],
    ),
    null,
  );
  assert.equal(ask('Year of study', 'select', ['1st year', '2nd year', 'Final year']), 'edu.year');
  assert.equal(ask('Year of graduation'), 'edu.end:year');
});

test('an average mark is a grade; a percentage of anything else is not', () => {
  const ask = (label, kind) => typeOf(desc({ label }, { kind: kind || 'text' }));
  for (const label of [
    'What is your average percentage?',
    'Average mark (%)',
    'Overall percentage to date',
    'Percentage obtained in your degree',
    'Current average mark',
    'Degree percentage',
    'Marks obtained',
  ])
    assert.equal(ask(label), 'edu.gpa', label);
  for (const label of [
    'What percentage of your time are you willing to travel?',
    'Travel percentage',
    'Commission percentage',
    'Remote work percentage',
  ])
    assert.notEqual(ask(label), 'edu.gpa', label);
});

test('Accenture on Pinpoint: degree results, Degree or equivalent, a postgraduate qualification, the age question', () => {
  const ask = (signals, kind, options) => typeOf(desc(signals, { kind, options: options ? opts(...options) : null }));
  const results = [
    'First-Class Honours (1st)',
    'Upper Second-Class Honours (2:1)',
    'Lower Second-Class Honours (2:2)',
    'Third-Class Honours (3rd)',
    'Pass (Ordinary Degree/Non-Honours)',
    'Other',
  ];
  assert.equal(
    ask({ label: "Please select your bachelor's degree results/expected results from the options below." }, 'combobox'),
    'edu.classification',
  );
  assert.equal(
    ask(
      { label: "Please select your bachelor's degree results/expected results from the options below." },
      'select',
      results,
    ),
    'edu.classification',
  );
  assert.equal(
    ask({ label: 'Are you currently studying for an undergraduate degree or equivalent?' }, 'combobox', [
      'Degree',
      'Degree Equivalent ',
    ]),
    'edu.enrolled',
  );
  assert.equal(
    ask({ label: 'Do you currently have or are you working towards a postgraduate qualification?' }, 'radio', [
      'Yes',
      'No',
    ]),
    'edu.attended',
  );
  assert.notEqual(
    ask({ label: 'Do you currently have or are you working towards a driving licence?' }, 'radio', ['Yes', 'No']),
    'edu.attended',
  );
  // Pinpoint cuts the question short; what it asks is kept, and a radio group's question has a focus too.
  const age =
    'Accenture is committed to not hiring employees who are not of the minimum legal age to work. For individuals under the age of 18, we have to confirm that they are legally entitled to work. Are you at least 18 years of age?';
  const cut = util.cleanLabel(age, 200);
  assert.ok(cut.endsWith('… Are you at least 18 years of age?'), cut);
  assert.ok(cut.length <= 200);
  for (const key of ['label', 'question', 'group'])
    assert.equal(ask({ [key]: cut }, 'radio', ['Yes', 'No']), 'job.over18', key);
  // A requirement whose one answer acknowledges it, and a paragraph that asks you to confirm you understand it.
  const office =
    'Accenture is a people first business that thrives on collaboration and knowledge sharing. You must live within commutable distance of your assigned office and come in to the office regularly. Due to the nature of our work, you may deliver projects at client sites across the UK and occasionally outside the UK. You are expected to work on client site or in your assigned office for a minimum of 3 days a week, potentially up to 5 days depending on business needs. Please confirm if you understand this requirement.  If you do not agree with this requirement, we will be unable to progress your application.';
  assert.equal(ask({ label: util.cleanLabel(office) }, 'combobox'), 'consent');
  assert.equal(
    ask({ label: 'Are you able to commute to our London office?' }, 'select', ['Yes, I understand ']),
    'consent',
  );
  assert.equal(
    ask({ label: 'Are you able to commute to our London office?' }, 'select', ['Yes', 'No']),
    'location.commute',
  );
  // Special circumstances: what your caring, care and refugee answers say yes to, never the AI's guess.
  const circumstances = 'Do you have any special circumstances you would like us to consider in your application?';
  const options = opts(
    'Primary carer for a close relative ',
    'Parent or legal guardian for a child or children for whom you have significant caring responsibilities ',
    'Refugee status',
    'Care Leaver',
    'Not applicable',
    'Other',
  );
  const special = desc({ label: circumstances }, { kind: 'select', options });
  assert.equal(typeOf(special), 'eeo.circumstances');
  const p = fields.createProfile('Student');
  const pick = () => {
    const v = fields.resolve('eeo.circumstances', p, { question: util.normalize(circumstances), kind: 'select' });
    return v ? options[matcher.matchOption(options, v)].text : null;
  };
  Object.assign(p.eeo, { carer: 'No', careLeaver: 'No', refugee: 'No' });
  assert.equal(pick(), null, 'a child you care for is not in your profile: left for you');
  assert.equal(decide.forAi(special, { type: 'eeo.circumstances' }, p, {}), null);
  p.eeo.careLeaver = 'Yes';
  assert.equal(pick(), 'Care Leaver');
  p.eeo.carer = 'Yes';
  assert.equal(pick(), 'Primary carer for a close relative ');
  // Da Vinci: what is agreed to, not how to take it back.
  const keep =
    'I consent to Da Vinci retaining my personal data after the recruitment process has ended so that Da Vinci may ' +
    'contact me about future job opportunities. I understand that I can withdraw my consent at any time.';
  assert.match(util.cleanLabel(keep, 80), /^I consent to Da Vinci retaining my personal data/);
  // Oxford Economics: what is chosen, not how many.
  const teams =
    'Please select the top 3 teams that you would prefer to be placed with during the programme. You will spend the ' +
    'year with one of the teams. Please select at least 3 up to a maximum of 3';
  assert.match(util.cleanLabel(teams, 80), /^Please select the top 3 teams/);
  // Where the count comes with what is chosen, or taking it back with what is agreed to, it is the ask.
  const offices = 'We have offices in London, Paris, Milan, New York, Chicago, Singapore, Tokyo and in Sydney. ';
  const upTo = 'Please select up to 3 locations you would like to work in.';
  assert.ok(util.cleanLabel(offices + upTo, 100).endsWith(upTo));
  const texts = 'I agree to receive text messages about future roles and can opt out at any time.';
  assert.ok(
    util.cleanLabel(`We may write to you about other roles, by e-mail or by text. ${texts}`, 100).endsWith(texts),
  );
  // A label without a question is cut as before.
  assert.equal(util.cleanLabel('word '.repeat(80), 50), 'word '.repeat(10).trim() + '…');
});

test('a long question cut for the popup still reads as one: from its own start, never the middle of a sentence', () => {
  // Optiver: an employer's rule on AI at its end is kept only where there is room for what leads to it.
  const promise =
    'By submitting this application, you confirm and agree that you will complete any assessment for Optiver ' +
    'independently and without the use of AI, and that breaking this rule may lead to the withdrawal of your application.';
  assert.match(
    util.cleanLabel(promise, 80),
    /^By submitting this application, you confirm and agree that you will.*…$/,
  );
  assert.match(
    util.cleanLabel(promise, 130),
    /^By submitting this application, .*… complete any .* without the use of AI$/,
  );
  // D.A. Davidson: initials end no sentence…
  const sponsor =
    'Will you now or in the future require D.A. Davidson Companies to commence ("sponsor") an immigration case to ' +
    'lawfully employ you in the United States (for example, H-1B or other employment-based immigration case)?';
  assert.match(util.cleanLabel(sponsor, 160), /^Will you now or in the future require D\.A\. Davidson/);
  const asked = (question) => matcher.questionText({ kind: 'radio', signals: { question } });
  const called =
    ' This is sometimes called "sponsorship" for an employment-based visa status, in the words of the law.';
  assert.match(asked(sponsor + called), /^Will you now or in the future require D\.A\. Davidson Companies/);
  assert.equal(matcher.asksInNote('Work Authorization', sponsor), sponsor, 'nor for the rules');
  // …but the U.S. does where the next one starts.
  const us =
    'We are not able to help with permits for people who are not yet able to work in the U.S. Do you need one from us now?';
  assert.match(util.cleanLabel(us, 80), /… Do you need one from us now\?$/);
  const tell =
    'We can only take people who are already able to work in the U.S. Please describe your visa in a few words.';
  assert.equal(util.cleanLabel(tell, 60), 'Please describe your visa in a few words.');
  assert.match(util.cleanLabel(tell.replace('Please describe', 'Describe') + ' Is it yours?', 60), /^We can only take/);
  // (Told or asked, a sentence of its own: matcher reads the last that asks.)
  assert.equal(
    tell.replace('Please describe', 'Describe').split(new RegExp(`(?<=[.?])${util.ENDS_ONE}\\s+`)).length,
    2,
  );
  // "z. B." and "p. ex." end none either.
  const german =
    'Bitte beschreiben Sie Ihre Erfahrung im Studium und im Beruf. Haben Sie bereits mit Datenbanken (z. B. PostgreSQL) gearbeitet?';
  assert.equal(util.cleanLabel(german, 80), 'Haben Sie bereits mit Datenbanken (z. B. PostgreSQL) gearbeitet?');
  const french =
    'Avez-vous déjà travaillé avec des outils bureautiques (p. ex. Excel, Word) dans un cadre professionnel ?';
  assert.match(util.cleanLabel(french, 60), /^Avez-vous déjà travaillé/);
  // A follow-up alone doesn't say what it follows: the question before it does.
  const licensed =
    'Are you presently licensed in the insurance or securities industry? If so, are the disclosures on your Form U-4 up to date?';
  assert.equal(util.shortName(licensed, 80), 'Are you presently licensed in the insurance or securities industry?…');
  assert.equal(util.shortName(licensed, 200), licensed);
  assert.equal(util.shortName('If so, please give details', 80), 'If so, please give details');
  const octopus = "When would you be available to start in this position? Or what's the length of your notice period?";
  assert.equal(util.shortName(octopus, 80), 'When would you be available to start in this position?…');
  // Two of them: still by what was asked first.
  const twice =
    'Have you worked for us before? If so, when? If yes, in which office, and who was your manager at the time you were there?';
  assert.match(util.shortName(twice, 80), /^Have you worked for us before\?/);
});

test('UK degree classes however a list spells them', () => {
  const cases = {
    'First Class Honours (1st)': 'first',
    '1st': 'first',
    'First / 1st': 'first',
    '70%+ - First class honours': 'first',
    'Upper Second Class Honours (2:1)': 'upper',
    '2:1': 'upper',
    2.1: 'upper',
    '2(i)': 'upper',
    '2i': 'upper',
    'Upper Second (2:1) – predicted': 'upper',
    'Upper-Second Class': 'upper',
    '60-69% - Second class honours: Grade 1': 'upper',
    'Second Class Honours (Upper Division)': 'upper',
    'Lower Second Class Honours (2:2)': 'lower',
    '2(ii)': 'lower',
    '2ii': 'lower',
    2.2: 'lower',
    'Third Class Honours': 'third',
    '3rd': 'third',
    'Ordinary/Pass': 'pass',
    Pass: 'pass',
    Distinction: 'distinction',
    Merit: 'merit',
    Other: null,
    'N/A – not yet known': null,
    '3.00 - 3.49': null,
    '2.1 - 2.5': null,
    'First name': null,
    'Third party': null,
  };
  for (const [text, want] of Object.entries(cases)) assert.equal(fields.degreeClassOf(text), want, text);
});

test('where a school or employer is: country and city questions inside an entry (SuccessFactors)', () => {
  const ask = (label, kind, options) =>
    typeOf(desc({ label }, { kind: kind || 'text', options: options ? opts(...options) : null }));
  const countries = ['No Selection', 'France', 'United Kingdom'];
  assert.equal(ask('Country of School', 'select', countries), 'edu.country');
  assert.equal(ask('School Country', 'select', countries), 'edu.country');
  assert.equal(ask('Institution country', 'select', countries), 'edu.country');
  assert.equal(ask('Country where you obtained your degree', 'select', countries), 'edu.country');
  assert.equal(ask('Country of Employer', 'select', countries), 'exp.country');
  assert.equal(ask('In which country do you want to work?', 'select', countries), 'address.country');
  for (const label of ['State/City/Region of School', 'City of School', 'School Location', 'School City/State'])
    assert.equal(ask(label), 'edu.location', label);
  assert.equal(ask('From Date'), 'gen.start');
  assert.equal(ask('Expected or Completed Graduation'), 'edu.end');
  assert.equal(ask('School (Please use the full name, for example, University of Connecticut)'), 'edu.school');
});

test('live survey (British student in Glasgow): residence, commuting, UK visa and citizenship questions', () => {
  const yn = ['Yes', 'No'];
  const ask = (q, kind = 'select', o = yn) => typeOf(desc(q, { kind, options: o ? opts(...o) : null }));
  // Where you live: "located / based / living in" a place.
  assert.equal(ask('Are you located in London?'), 'location.in');
  assert.equal(ask('Are you based in the UK?'), 'location.in');
  assert.equal(ask('Are you currently living in the UK?'), 'location.in');
  assert.equal(ask('Do you currently reside in the United Kingdom?'), 'location.in');
  assert.equal(ask('Are you based in the UK?', 'text', null), 'location.in', 'a yes/no question, not your location');
  assert.equal(ask('Where are you currently based?', 'text', null), 'location');
  assert.equal(ask('Have you been continually resident in the UK for the last 5 years?'), null);
  // Commuting, and willingness to work somewhere in particular.
  assert.equal(ask('Are you able to commute into our London office?'), 'location.commute');
  assert.equal(ask('Do you live within commuting distance of our London office?'), 'location.commute');
  assert.equal(ask('Are you able to commute into our Rowayton, CT and/or New York, NY offices?'), 'location.commute');
  assert.equal(
    ask(
      'Confirm that you will be able to commute to and from our HQ in the South Bay Area of Los Angeles through your full internship duration.',
    ),
    'location.commute',
  );
  assert.equal(ask('Willing to work in London?'), 'job.workIn');
  assert.equal(ask('Are you willing to work in London?'), 'job.workIn');
  assert.equal(ask('Would you be willing to be based in our London office?'), 'job.workIn');
  assert.equal(ask('Are you willing to work onsite at our Chicago office 5 days a week?'), 'job.workIn');
  // Unchanged: the office in general, relocation, and permission.
  assert.equal(ask('Are you willing to work in the office 5 days a week?'), 'job.onsite');
  assert.equal(ask('Are you willing to work in-person for 12 weeks during the internship?'), 'job.onsite');
  assert.equal(
    ask('Are you currently based in the Los Angeles area or willing to relocate to the Los Angeles area?'),
    'job.relocate',
  );
  assert.equal(
    ask(
      'This role is based onsite at our Cheltenham office. Please confirm you are happy to relocate or commute to this location?',
      'radio',
    ),
    'job.relocate',
  );
  assert.equal(ask('Are you able to work in London?'), 'job.authorized');
  // UK visas and citizenship.
  assert.equal(ask('Do you hold a valid UK visa?'), 'job.visa');
  assert.equal(
    ask('Do you currently hold a UK visa?', 'select', ['Yes', 'No', 'Not applicable – British/Irish citizen']),
    'job.visa',
  );
  assert.equal(ask('Do you hold a visa that allows you to work in the UK?'), null, 'that asks for your right to work');
  assert.equal(ask('Visa type (if applicable)', 'text', null), null);
  assert.equal(
    ask('What is your immigration status in the UK?', 'select', [
      'British citizen',
      'Settled status',
      'Skilled Worker visa',
    ]),
    'job.authorized',
  );
  assert.equal(ask('Do you hold British citizenship?'), 'citizen');
  assert.equal(ask('Do you have a British passport?'), 'citizen');
  assert.equal(ask('Do you hold any other citizenships?'), 'personal.dualNationality');
  // The sanctions questions are not citizenship yes/no questions: they are sanctions declarations.
  assert.equal(
    ask(
      'Do you hold citizenship or permanent residency in any of the following countries: Cuba, Iran, North Korea, Syria?',
    ),
    'compliance.sanctions',
  );
  assert.equal(
    ask('Citizen or permanent resident of Cuba, Iran, North Korea, Syria, or the Crimea region', 'checkboxes', yn),
    'compliance.sanctions',
  );
  // "Is there any other context…?" about sponsorship is still a sponsorship question.
  assert.equal(
    ask(
      'Is there any other context you’d like to share about your U.S. Immigration sponsorship needs?',
      'textarea',
      null,
    ),
    'job.sponsorship',
  );
});

test('live survey (Glasgow undergraduate): what each education and background question asks', () => {
  const ask = (label, kind, options) =>
    typeOf(desc({ label }, { kind: kind || 'text', options: options ? opts(...options) : null }));
  const yn = ['Yes', 'No'];
  const cases = [
    // A box for what the list didn't have (IMC), never another answer.
    ['If your year of graduation is not listed, please specify.', null],
    ['If latest field of study is not listed, please specify.', null],
    ['If current year of studies is not listed, please specify.', null],
    ['If residing in another country, please specify.', null],
    // School-level questions (answered from a school entry).
    ['What grades did you achieve in your secondary education?', 'edu.gpa'],
    ['What A Level grades (or International Equivalent) did you achieve?', 'edu.gpa'],
    ['Highers / Advanced Highers results', 'edu.gpa'],
    ['Name of secondary school', 'edu.school'],
    ['What year did you graduate from high school?', 'edu.end:year'],
    ['Year of completion of A-levels', 'edu.end:year'],
    ['UCAS points', 'edu.ucasPoints'],
    // Workday's education dates.
    ['From (Actual)', 'gen.start'],
    ['To (Actual or Expected)', 'gen.end'],
    ['End Date (or expected)', 'gen.end'],
    ['GPA Scale', 'edu.gpaScale'],
    ["If you are in your first year of studies and yet to receive your results, please type 'N/A'", null],
    ['Current city', 'location'],
    ['Which city are you based in?', 'location'],
    [
      'Please disclose below whether AI tools were used to generate all or a significant portion of the submitted code sample.',
      null,
    ],
  ];
  for (const [label, want] of cases) assert.equal(ask(label), want, label);
  const choices = [
    ['Are you currently an undergraduate student?', yn, 'edu.enrolled'],
    ['Are you a final year student?', yn, 'edu.year'],
    ['Are you a penultimate year student?', yn, 'edu.year'],
    ['Do you have a 2:1 or above (or equivalent)?', yn, 'edu.classAtLeast'],
    ['Are you predicted at least a 2:1?', yn, 'edu.classAtLeast'],
    ['Have you achieved or are you on track for a First or 2:1?', yn, 'edu.classAtLeast'],
    ['Minimum 2:1 required — do you meet this?', yn, 'edu.classAtLeast'],
    ['Do you expect to graduate with honours?', yn, 'edu.classAtLeast'],
    // Armstrong Watson on Pinpoint: "achieved or predicted" asks for the class, not whether you have finished.
    [
      'Do you possess either a 2:1 degree or above (achieved or predicted), or a professional qualification?',
      yn,
      'edu.classAtLeast',
    ],
    ['When did you graduate from High School?', ['2021', '2022', '2023'], 'edu.end:year'],
    [
      'Please specify the grading scale used by your current school.',
      ['4.0 Scale', 'UK Grading System'],
      'edu.gpaScale',
    ],
    [
      'Which socio-economic background do you identify with?',
      ['Professional', 'Intermediate', 'Working class'],
      'eeo.socioEconomic',
    ],
    ['State (If N/A, Select Other)', ['AL', 'AK', 'AZ', 'Other'], 'address.state'],
    [
      'This role requires that you are willing to relocate to one of the following locations New York, NY, USA or San Francisco, CA, USA. Please confirm that you are willing to relocate for this role?',
      yn,
      'job.relocate',
    ],
    [
      'Are you in your penultimate year of your master’s or bachelor’s degree, and graduating in 2028?',
      yn,
      'edu.end:year',
    ],
  ];
  for (const [label, options, want] of choices) assert.equal(ask(label, 'select', options), want, label);
  assert.equal(
    ask(
      'If you would like to share a file of your code sample, please upload here. You can upload your sample as a .zip file.',
      'file',
    ),
    null,
  );
});

test('ordinal lists that are not degree classes: dates, rankings, years of study', () => {
  const ask = (label, options) => typeOf(desc(label, { kind: 'select', options: opts(...options) }));
  // "1st" and "First" open these options too, but they rank or date something else.
  assert.notEqual(
    ask('Which intake would you like?', ['1st June 2027', '1st July 2027', '1st September 2027']),
    'edu.classification',
  );
  assert.notEqual(ask('Rank this office', ['First choice', 'Second choice', 'Third choice']), 'edu.classification');
  assert.notEqual(ask('Preference', ['1st preference', '2nd preference', '3rd preference']), 'edu.classification');
  assert.notEqual(ask('Status', ['First year', 'Second year', 'Third year', 'Final year']), 'edu.classification');
  // Real class lists still are, with or without a label.
  assert.equal(ask('Expected degree', ['First', '2:1', '2:2']), 'edu.classification');
  assert.equal(
    ask('Result', [
      'First Class Honours (1st)',
      'Upper Second Class Honours (2:1)',
      'Lower Second Class Honours (2:2)',
      'Third Class Honours',
    ]),
    'edu.classification',
  );
});

test('boxes that are not yours to fill from the profile: a name "if different", a second or university email', () => {
  // DRW: the legal name is only asked for when it differs from the preferred one.
  assert.equal(typeOf(desc('Legal First Name (if different from preferred name)')), 'name.legalIfDifferent');
  assert.equal(typeOf(desc('Legal Last Name (if different from preferred name)')), 'name.legalIfDifferent');
  assert.equal(typeOf(desc('Preferred Name')), 'name.preferred');
  assert.equal(typeOf(desc('Alternate Email')), 'email.alternate', 'yours to add, never the AI’s');
  assert.equal(typeOf(desc('Confirm email')), 'email.confirm');
  const p = fields.createProfile('Student');
  p.contact.email = 'alex.morgan@gmail.com';
  const ask = (q) => fields.resolve('email', p, { question: util.normalize(q) });
  // Its own type (Settings › Contact › University / school email); one that lands on Email is still not yours.
  assert.equal(typeOf(desc('Please provide your university email address.')), 'email.school');
  assert.equal(fields.resolve('email.school', p, {}), null, 'a personal address is not a university one');
  assert.equal(
    ask('Please provide your university email address.'),
    null,
    'a personal address is not a university one',
  );
  assert.equal(ask('Email address').text, 'alex.morgan@gmail.com');
  assert.equal(ask('Email (university address preferred)').text, 'alex.morgan@gmail.com');
  p.contact.email = 'am123@st-andrews.ac.uk';
  assert.equal(ask('University email').text, 'am123@st-andrews.ac.uk');
});

test('Revolut: the questions over its "Select one" dropdowns, an "Other – not listed" university, links once', () => {
  const ask = (question, describedby) =>
    typeOf(desc({ question, describedby: describedby || '', placeholder: 'Select one' }, { kind: 'combo' }));
  const note = 'If not listed, select “Other – not listed”';
  assert.equal(ask('Select the university you’ve graduated (or are about to graduate) from', note), 'edu.school');
  assert.equal(ask('Select the school you attended'), 'edu.school');
  assert.equal(ask('Select your graduation year'), 'edu.end');
  assert.equal(ask('In which year did you graduate from university?'), 'edu.end', 'the year, not the university');
  assert.equal(ask('Select your faculty'), 'edu.field');
  assert.equal(typeOf(desc('Which faculty member referred you?')), null, 'a person, not what you study');
  assert.equal(ask('How did you hear about our job posting?'), 'job.referralSource');
  assert.equal(ask('Have you previously been employed by Revolut?'), 'compliance.previouslyEmployed');
  // What the list offers when yours isn't in it, as its note says: never without the note.
  const p = fields.createProfile('Student');
  p.education = [{ ...fields.blankEducation(), school: 'University of Sussex', endDate: '2027-06' }];
  const school = (help) =>
    fields.resolve('edu.school', p, {
      jobContext: true,
      index: 0,
      kind: 'combo',
      question: util.normalize('Select the university you’ve graduated (or are about to graduate) from'),
      help: util.normalize(help),
    });
  const listed = opts('Imperial College London', 'University of Warwick', 'Other – not listed');
  assert.equal(matcher.matchOption(listed, school(note)), 2);
  assert.equal(matcher.matchOption(listed, school('')), -1);
  assert.equal(school(note).text, 'University of Sussex', 'yours, when the list has it');
  // A box asking for links in general takes your next link when its own is in another box already.
  p.links = { linkedin: 'linkedin.com/in/alex', github: 'https://github.com/alex', portfolio: 'alex.dev', website: '' };
  const taken = new Set(['https://www.linkedin.com/in/alex/', 'github.com/alex'].map(fields.linkKey));
  const general = util.normalize('Links to your Github, portfolio, etc. (optional)');
  assert.equal(fields.nextLink(p, taken, general).text, 'https://alex.dev');
  assert.equal(fields.nextLink(p, new Set([...taken, fields.linkKey('https://alex.dev')]), general), null);
  assert.equal(fields.nextLink(p, taken, util.normalize('GitHub profile')), null, 'a box asking for one thing');
});

test('every rule and autocomplete token names a type some part defines', () => {
  // "gen.start", "gen.end" and "gen.description" become an education or job entry's once the planner knows the section.
  const types = [...fields.RULES.map((r) => r.type), ...Object.values(fields.AUTOCOMPLETE).map(([type]) => type)];
  assert.deepEqual([...new Set(types.filter((t) => !fields.DEFS[t] && !/^gen\./.test(t)))], []);
  for (const [type, def] of Object.entries(fields.DEFS))
    assert.ok(def.label && (typeof def.get === 'function' || def.file || def.consent), type);
});

// Lloyds Banking Group's Workday questionnaire (lbg.wd3.myworkdayjobs.com, November 2026): each question a rich-text
// legend, read line by line.
test('asks: the line of a rich-text question that asks, and the rest', () => {
  const CONTACT =
    'If you wish to speak to us prior to submitting your application please contact us by emailing talent@example.com or calling on 0345 000 0000.';
  const cases = [
    // A heading, a note, then the label.
    [
      [
        'Your University',
        'Please note: You may be asked to prove any of your qualifications at a later stage in the application process.',
        'Country of Study',
      ],
      'Country of Study',
    ],
    // The question first, then who must answer what.
    [
      [
        'Are you currently employed by Lloyds Banking Group?',
        'Important: Information for Contingent Workers and Lloyds Banking Group employees:',
        '• If you are a contingent worker (employed by a third party to work at Lloyds Banking Group), you must apply via the Contingent Worker careers site and answer ‘No’ to this question. Failure to do so will result in your application being automatically declined.',
      ],
      'Are you currently employed by Lloyds Banking Group?',
    ],
    // What a "No" costs, then the question.
    [
      [
        'Important – eligibility requirement',
        'This programme has a minimum academic requirement.',
        'If you answer “No” to the question below, your application will not be progressed and will be automatically declined, as you would not meet the essential eligibility criteria for this role.',
        'Are you on track to achieve, or have already achieved, an undergraduate degree, or higher (e.g. Masters, PhD), or international equivalent?',
      ],
      'Are you on track to achieve, or have already achieved, an undergraduate degree, or higher (e.g. Masters, PhD), or international equivalent?',
    ],
    // A note in brackets after it.
    [
      [
        'Have you previously taken part in a Lloyds Banking Group Next Gen Talent Programme within the last 12 months?',
        '(This includes an Internship, Industrial Placement, Graduate Programme, or Apprenticeship.)',
      ],
      'Have you previously taken part in a Lloyds Banking Group Next Gen Talent Programme within the last 12 months?',
    ],
    // The question in the middle: a note and who to contact after it.
    [
      [
        'You will be asked to complete our Online Assessment. This may have an impact on the ability to complete the assessment in a fair manner and you may require additional time or adjustments.',
        'If you have a disability, long term health or neurodiverse condition you may require reasonable adjustments to be made in order to take this assessment.',
        'We advise that if you are unsure whether you require adjustments, please do reach out to have a discussion before taking the tests as unfortunately they cannot be repeated.',
        'Do you require an industry standard adjustment of 25%?',
        '(Please note if you select yes this will trigger the adjustment to be applied, we will contact you to validate this is correct)',
        CONTACT,
      ],
      'Do you require an industry standard adjustment of 25%?',
    ],
    // No question at all: the statement to agree to, under four paragraphs.
    [
      [
        'Reasonable adjustments during recruitment process',
        'We recognise that everyone is different and at Lloyds Banking Group we want to ensure that every candidate feels comfortable. If you are a person with a disability, we would be happy to make adjustments or accommodations for you.',
        CONTACT,
        'I have read and understood',
      ],
      'I have read and understood',
    ],
    // A follow-up on the answer, after the question on its line.
    [
      ['Background checks', 'Have you ever been convicted? If yes, please give details.'],
      'Have you ever been convicted? If yes, please give details.',
    ],
  ];
  for (const [lines, question] of cases) {
    const got = matcher.asks(lines);
    assert.equal(got && got.question, question, lines[0]);
    assert.equal(got.help, lines.filter((t) => t !== question).join(' '), 'the rest is kept, in order');
  }
  // A question that heads its own answer, then the statement to agree to: the statement is the ask (the live form's
  // Disability Confident Scheme paragraphs).
  const dcs = matcher.asks([
    'Disability Confident Scheme (DCS) - Lloyds Banking Group is committed to building an inclusive and diverse workforce.',
    'If you are considering making an application under the Disability Confident Scheme (DCS), and have any questions, please contact the team at dcs@example.com or by calling 0345 000 0000.',
    'What do we mean by disability?',
    'The Equality Act 2010 describes people with disabilities, long term health or neuro-diverse conditions as someone who has a physical or mental impairment.',
    'I have read and understood',
  ]);
  assert.equal(dcs.question, 'I have read and understood');
  // What a "No" costs, after the question (the live "penultimate year" step).
  const year = matcher.asks([
    'Important – Eligibility Requirement',
    'This programme is only open to students in their penultimate year of study. Please ensure you meet this requirement before answering.',
    'Are you currently in your penultimate year of study?',
    'If you answer "No", your application will be declined and you will not be considered for this opportunity.',
  ]);
  assert.equal(year.question, 'Are you currently in your penultimate year of study?');
  // One line, or prose with nothing that asks: the whole text stays the question.
  assert.equal(matcher.asks(['Country of Study']), null);
  assert.equal(matcher.asks(['We value integrity.', 'Our people are our strength.']), null);
});

test('Lloyds’ questions, each by the line that asks', () => {
  const YN = opts('Yes', 'No');
  const combo = (question, options, preamble) =>
    typeOf(desc({ question, preamble: preamble || '' }, { kind: 'combo', options: options || null }));
  // With its options known (a list read once), and before (a Workday Select is closed until opened).
  for (const o of [YN, null]) {
    assert.equal(combo('Country of Study', null), 'edu.country');
    assert.equal(
      combo('Is your undergraduate grade Expected or Obtained?', o && opts('Expected', 'Obtained')),
      'edu.completed',
    );
    assert.equal(
      combo(
        'Are you on track to achieve, or have already achieved, an undergraduate degree, or higher (e.g. Masters, PhD), or international equivalent?',
        o,
      ),
      'edu.attended',
    );
    assert.equal(combo('Post Graduate Qualification?', o), 'edu.attended');
    assert.equal(
      combo('Do you have the legal right to work in the UK without requiring a visa or sponsorship?', o),
      'job.authorized',
    );
    assert.equal(
      combo('Will you require sponsorship from Lloyds Banking Group to carry out this role?', o),
      'job.sponsorship',
    );
    assert.equal(combo('Are you currently employed by Lloyds Banking Group?', o), 'compliance.previouslyEmployed');
    assert.equal(combo('Are you re-joining LBG after arranging a career break?', o), 'compliance.previouslyEmployed');
    assert.equal(
      combo(
        'Have you been made redundant by Lloyds Banking Group within the past two years, including any subsidiary companies of Lloyds Banking Group.',
        o,
      ),
      'compliance.previouslyEmployed',
    );
    assert.equal(
      combo(
        'Have you previously taken part in a Lloyds Banking Group Next Gen Talent Programme within the last 12 months?',
        o,
      ),
      'compliance.previouslyEmployed',
    );
    assert.equal(combo('Do you require an industry standard adjustment of 25%?', o), 'job.adjustments');
    assert.equal(
      combo('For the Job Insight Assessment do you require an industry standard adjustment of 25%?', o),
      'job.adjustments',
    );
    // "County Court Judgements" is no county, a credit question nothing in a profile answers.
    assert.equal(combo('Do you have four or more County Court Judgements or judgment debts?', o), null);
    // Under four paragraphs on adjustments, it is still the acknowledgement: the paragraphs classify nothing.
    assert.equal(
      combo(
        'I have read and understood',
        o,
        'Reasonable adjustments during recruitment process We recognise that everyone is different… If you are a person with a disability, we would be happy to make adjustments or accommodations for you.',
      ),
      'consent',
    );
  }
  // "(expected or achieved)" after a label says either will do: it still asks for the class (Charles River).
  assert.equal(
    typeOf(
      desc('Bachelor’s Degree Class (expected or achieved)', {
        kind: 'select',
        options: opts('4.0', '3.9', '2.1 Upper Second Class Honours'),
      }),
    ),
    'edu.classification',
  );
  // A grade list is your class once its options are read, a grade before.
  assert.equal(combo('Undergraduate subject grade', opts('1st', '2:1', '2:2', '3rd')), 'edu.classification');
  assert.equal(combo('Undergraduate subject grade', null), 'edu.gpa');
  assert.equal(combo('Undergraduate degree subject area', null), 'edu.field');
  // The live list names the qualifications and ends in a "No" of its own: still whether you have one. A list of
  // qualifications alone is no yes or no.
  const POSTGRAD = opts(
    'Master’s Degree',
    'Doctoral Degree (including PhD/DPhil)',
    'Postgraduate Certificates and Diplomas',
    'Other Level 7 & 8 Qualifications',
    'Other (Please Specify)',
    'No',
  );
  assert.equal(combo('Post Graduate Qualification?', POSTGRAD), 'edu.attended');
  assert.notEqual(combo('Post Graduate Qualification?', opts('MSc', 'PhD')), 'edu.attended');
  // The other steps: a declaration that sends nothing, and the year you are in.
  assert.equal(
    combo(
      'Are you happy to submit your application?',
      opts('Yes', 'No'),
      'Next Steps… By submitting this application form, you declare that the information in this form is to the best of your knowledge true and correct.',
    ),
    'consent',
  );
  assert.equal(combo('Are you currently in your penultimate year of study?', opts('Yes', 'No')), 'edu.year');
  assert.equal(
    combo(
      'Please indicate the basis on which you have the legal right to work in the UK',
      opts('British/Irish citizen', 'Indefinite leave to remain in the UK', 'Time limited visa', 'Other'),
    ),
    'job.authorized',
  );
  // A redundancy or a programme anywhere else says nothing about this employer.
  assert.equal(combo('Have you ever been made redundant by a previous employer?', YN), null);
  assert.notEqual(combo('Are you currently employed by a recruitment agency?', YN), 'compliance.previouslyEmployed');
});

test('a long question flattened into one label still asks its last question, past the cut', () => {
  // The same legends where nothing splits them into lines (one <label>, a legend of plain text).
  const sponsorship =
    'Lloyds Banking Group is only able to consider offering sponsorship to applicants that meet the Home Office requirements. Our ability to sponsor candidates is limited and therefore we aim to use our sponsorship certificates when recruiting in to skill shortage areas or our most specialist roles. Do you have the legal right to work in the UK without requiring a visa or sponsorship?';
  assert.ok(sponsorship.length > 300);
  assert.equal(typeOf(desc({ question: sponsorship }, { kind: 'combo' })), 'job.authorized');
  assert.equal(
    typeOf(desc({ question: sponsorship }, { kind: 'radio', options: opts('Yes', 'No') })),
    'job.authorized',
  );
  // "(e.g. Masters, PhD)" ends no sentence.
  const onTrack =
    'Important – eligibility requirement. This programme has a minimum academic requirement. If you answer “No” to the question below, your application will not be progressed. Are you on track to achieve, or have already achieved, an undergraduate degree, or higher (e.g. Masters, PhD), or international equivalent?';
  assert.equal(typeOf(desc({ question: onTrack }, { kind: 'radio', options: opts('Yes', 'No') })), 'edu.attended');
  // Cut short, a label keeps the statement it asks you to agree to.
  const understood =
    'Reasonable adjustments during recruitment process. We recognise that everyone is different and at Lloyds Banking Group we want to ensure that every candidate feels comfortable and is given the opportunity to perform at their best. If you are a person with a disability, or if you have a condition that you believe may affect your performance during the selection process, we would be happy to make adjustments. I have read and understood';
  assert.match(util.cleanLabel(understood, 300), /… I have read and understood$/);
  // The sponsorship question asked the other way round is the right to work's.
  for (const q of [
    'Please confirm you do not require visa sponsorship to work in the UK',
    'Do you NOT require sponsorship to work in the UK?',
  ])
    assert.equal(typeOf(desc(q, { kind: 'select', options: opts('Yes', 'No') })), 'job.authorized', q);
});

test('Trackr’s forms: what each misread question really asks', () => {
  const YN = ['Yes', 'No'];
  const ask = (question, kind = 'text', options = null) =>
    typeOf(desc({ question }, { kind, options: options ? opts(...options) : null }));
  const cases = [
    // StepStone's programme for students of colour is called Sponsors for Educational Opportunity: no visa in it.
    [
      'Are you currently participating in the Sponsors for Educational Opportunity (SEO) program?',
      'combobox',
      null,
      null,
    ],
    ['What are your achieved/predicted grades at College and University?', 'textarea', null, 'edu.summary'], // Dains
    ['What grade did you achieve at University?', 'radio', ['1st Class', '2:1', '2:2'], 'edu.classification'], // Acturis
    ['Please provide details of the university modules you are currently taking.', 'textarea', null, null],
    ['Please state which subject you are currently studying', 'textarea', null, 'edu.field'], // Mako
    ['Primary Location of Interest', 'combobox', null, 'job.locations'], // William Blair
    ['Sex Assigned at Birth (required for health benefits)', 'combobox', null, 'eeo.gender'],
    ['What is the gender you were assigned at birth?', 'combobox', null, 'eeo.gender'], // mthree
    ['Genre', 'combobox', null, 'eeo.gender'],
    ['Quel genre de poste recherchez-vous ?', 'text', null, null], // "what kind of job"
    [
      'Undergraduate degree GPA (or current GPA if currently enrolled in undergrad).',
      'select',
      ['>=3.7', '3.5 - 3.7', '3.0-3.4', '<2.5'],
      'edu.gpa',
    ],
    ['GPA/Grade (Major) Achieved', 'number', null, 'edu.gpa'], // D. E. Shaw
    ['GPA/Grade (Major) Total', 'number', null, 'edu.gpaScale'],
    ['GPA/Grade (Cumulative) Total', 'number', null, 'edu.gpaScale'],
    [
      'If applicable, please indicate if you hold any additional passports',
      'select',
      ['Afghanistan', 'France', 'United Kingdom'],
      'personal.dualNationality',
    ],
    [
      'If you are currently employed, what is the length of your notice period or non compete (weeks and months)?',
      'textarea',
      null,
      'job.noticePeriod',
    ],
    [
      'If you are an undergraduate considering a master’s degree following graduation, when is your potential master’s graduation date?',
      'combobox',
      null,
      null,
    ], // Akuna
    [
      'Please indicate years experience in related field (including internships)',
      'select',
      ['0-1', '1-2', '2-3', '3-5'],
      'job.yearsExperience',
    ],
    [
      'Please select the track that you feel best aligns with your skills and interests (please bear in mind that allocation to teams will be dependent on a number of factors)',
      'checkboxes',
      [
        'C++ -- Roles involving development of real time, distributed systems',
        'Python -- Roles involving applications',
      ],
      null,
    ],
    [
      'Engineering Discipline Which engineering discipline are you most interested in developing within',
      'radio',
      ['Structural Design', 'Civil Infrastructure Design', 'Unsure / Open to Either'],
      null,
    ], // Curtins
    [
      'Degree Status * ? Please indicate whether degree completed or in progress.',
      'select',
      ['Graduated', 'Incomplete', 'Now Attending/Enrolled', 'On Hold'],
      'edu.completed',
    ], // D. E. Shaw
    [
      'Do you have in-depth experience with at least one major programming language and exposure to object-oriented programming (e.g., C#, Java or C++)? Please provide details',
      'textarea',
      null,
      null,
    ], // Acturis
    [
      'Which programming language would you like to work with during your internship?',
      'select',
      ['C++', 'Python'],
      null,
    ],
    ['Is English your primary language?', 'combobox', null, 'languages'],
    // Where you live now says nothing about where you would live then.
    ['If successful, where will you live during your employment?', 'text', null, null],
    [
      'If your eligibility for employment in the United States is based on a visa, state the type of visa and expiration date of such visa',
      'text',
      null,
      'job.visaDetails',
    ], // Crédit Agricole
    [
      'Have you previously taken part in an FT Early careers programme? e.g. FT Talent Challenge, FT News School, work experience etc.',
      'combobox',
      null,
      null,
    ],
    [
      'Please confirm that you understand the following and meet this criteria: This role is part of StepStone’s First STEP Program, our entry level early careers program designed for graduating undergraduate students. The anticipated start date for this position is August 2027 and is open to any undergraduate.',
      'combobox',
      null,
      'consent',
    ],
    // Curtins: a right to work without sponsorship is the right to work's, never the sponsorship's.
    [
      'Right to work Do you have permanent and unrestricted right to work in the UK for the duration of your employment, without requiring current or future visa sponsorship?',
      'radio',
      YN,
      'job.authorized',
    ],
  ];
  const wrong = cases
    .map(([q, kind, o, want]) => ({ q: q.slice(0, 90), want, got: ask(q, kind, o) }))
    .filter((c) => c.got !== c.want);
  assert.deepEqual(wrong, []);
});

test('"institutional clients" names no school; "Institutional affiliation" does', () => {
  const channel =
    'Preferred Channel Our team works across two channels: Account Management, where you will help expand relationships with existing accounts, and New Business, where you will prospect and win new institutional clients. Which pathway do you feel best aligns with your skillset?';
  const list = { kind: 'combobox', options: opts('Account Management', 'New Business') };
  assert.equal(typeOf(desc(channel, list)), null);
  assert.equal(typeOf(desc('Which institutional clients have you worked with?')), null);
  for (const q of ['Institution', 'Name of institution', 'Educational institution', 'Institutional affiliation'])
    assert.equal(typeOf(desc(q)), 'edu.school', q);
});

test('what a written question says it doesn’t want is not what it asks', () => {
  const asks = (question, kind) => (matcher.classify(desc({ label: question, question }, { kind })) || {}).type;
  for (const kind of ['textarea', 'text']) {
    for (const question of [
      'Describe a time you led a team. We are an equal opportunity employer and do not discriminate on grounds of gender, race or age.',
      'Please tell us about a project you are proud of. Please do not include your date of birth, gender or nationality.',
      'Is there anything else you would like us to know? Do not include your date of birth or a photograph.',
    ])
      assert.equal(asks(question, kind), undefined, question);
    assert.equal(asks('Tell us about yourself. Please do not include your date of birth.', kind), 'summary');
    assert.equal(asks('Write a short bio (do not mention your age, gender or marital status)', kind), 'summary');
    // Asked for all the same, with such a line beside it.
    assert.equal(asks('Please state your date of birth. We do not discriminate on grounds of age.', kind), 'dob');
    assert.equal(asks('Gender (we do not discriminate on grounds of gender)', kind), 'eeo.gender');
    assert.equal(asks('If you do not give your date of birth we cannot process your application', kind), 'dob');
  }
});

test('Paylocity’s job and school entries: a company’s website is no name, and “School Type” is the kind of school it is', () => {
  const box = (question, attrs, patch) => desc({ nearby: question, attrs }, { kind: 'text', ...patch });
  const page = [
    box('Company Name', 'workHistoryCompanyName0'),
    box('Position', 'workHistoryPosition0'),
    box('Company Website', 'workHistoryCompanyUrl0'),
    box('Company Phone Number', 'workHistoryCompanyPhone0'),
    box('Start Date', 'txt-workHistory-startDate-0'),
    ...[0, 1].flatMap((i) => [
      box('School Name', `educationHistoryName${i}`),
      box('Area of Study', `educationHistoryAreaOfStudy${i}`),
      box('School Type', '', { kind: 'combo' }),
      box('GPA', `educationHistoryGpa${i}`),
      box('Did you Graduate?', '', { kind: 'combo' }),
    ]),
  ];
  const p = fields.createProfile('Student');
  p.education = [
    { ...fields.blankEducation(), school: 'University College London', degree: 'BSc' },
    { ...fields.blankEducation(), school: 'Highbury Grove School', degree: 'A-Levels' },
  ];
  const { results } = matcher.plan(page, p, { jobContext: true });
  assert.deepEqual(
    results.map((r) => (r && r.type ? `${r.type} ${r.index}` : null)),
    [
      ...['exp.company 0', 'exp.title 0', null, null, 'exp.start 0'],
      ...['edu.school 0', 'edu.field 0', 'edu.schoolType 0', 'edu.gpa 0', 'edu.completed 0'],
      ...['edu.school 1', 'edu.field 1', 'edu.schoolType 1', 'edu.gpa 1', 'edu.completed 1'],
    ],
  );
  const kind = (index) => fields.resolve('edu.schoolType', p, { jobContext: true, index, kind: 'combo' });
  const listed = opts(
    '--',
    'Unspecified',
    'High School',
    'Community College',
    'College / University',
    'Graduate School',
  );
  assert.deepEqual(
    [kind(0), kind(1)].map((v) => matcher.matchOption(listed, v)),
    [4, 2],
  );
  // Asked by itself, it is the school you went to at 11 to 16.
  assert.equal(typeOf(desc('What type of school did you attend?', { kind: 'select' })), 'eeo.schoolType');
});

test('applied or worked here before, however it is asked', () => {
  const ask = (q, kind = 'select', o = ['Yes', 'No']) =>
    typeOf(desc(q, { kind, options: kind === 'textarea' || kind === 'text' ? null : opts(...o) }));
  for (const q of [
    'Have you previously submitted an application to Northwind?',
    'Have you ever submitted an application with us?',
    'Have you already made an application to this company?',
    'Have you made a previous application to this organisation?',
    'Do you have a previous application with us?',
    'Is this your first application to Northwind?',
    'Is this the first time you have applied to Northwind?',
    'Are you a first-time applicant?',
    'Are you a returning applicant?',
    'Are you a previous applicant?',
    'Are you reapplying?',
    'Are you re-applying to Northwind?',
    'Is this a reapplication?',
    'Have you applied to Northwind within the past 6 months?',
    'Have you applied here before?',
    'Have you applied before?',
    'Did you apply to Northwind last year?',
    'Have you applied and been rejected for the Trading Intern position in Hong Kong within the last 12 months?',
    'Have you previously interned or worked at Northwind, or applied before?',
    'Have you worked for or applied for a position at the company before?',
    'Have you ever previously interviewed for employment with Northwind?',
    'Have you previously been interviewed by Northwind?',
    'Have you previously applied for a Grants Officer role at Northwind?',
  ])
    assert.equal(ask(q), 'compliance.previouslyApplied', q);
  for (const q of [
    'If you have applied to Northwind before, please give details',
    'Which other roles at Northwind have you applied for?',
    'What other positions have you applied for at Northwind?',
    'Please list any other positions you have applied for at our firm',
    'Please list any roles you have previously applied for with us',
  ])
    assert.equal(ask(q, 'textarea'), 'compliance.previouslyApplied', q);
  for (const q of [
    'Have you previously worked here?',
    'Have you worked here before?',
    'Are you a former Northwind employee?',
    'Are you a current or former employee of Northwind?',
    'Have you previously completed an internship or work experience at Northwind?',
  ])
    assert.equal(ask(q), 'compliance.previouslyEmployed', q);

  // The job this very form is for, other employers, and what is no job at all.
  for (const [q, kind] of [
    ['Which role are you applying for?', 'text'],
    ['What position have you applied for?', 'text'],
    ['Please list the roles you are applying for', 'textarea'],
    ['Please list any other companies you have applied to', 'textarea'],
    ['Which other firms have you applied to?', 'textarea'],
    ['Is this your first application for an internship?', 'select'],
    ['Have you submitted an application for a visa?', 'select'],
    ['I confirm that I have completed this application myself', 'checkbox'],
    ['Have you submitted an application to university?', 'select'],
    ['Have you made any applications to other graduate schemes?', 'select'],
    ['When did you submit your application?', 'text'],
    // IMC's, and Allegiant's.
    ['Have you applied for or received any fellowships so far? If yes, please include the details below.', 'textarea'],
    ['Have you applied to or are you currently in the hiring process with any other employer?', 'textarea'],
    ['Have you applied to any other investment banks?', 'select'],
    ['Have you previously applied for security clearance?', 'select'],
    ['Have you ever applied machine learning to a real problem?', 'select'],
    ['Which skills have you previously applied in a work setting?', 'textarea'],
  ])
    assert.notEqual(ask(q, kind), 'compliance.previouslyApplied', q);
});

test('which role and when, right after “Have you applied to us before?”', () => {
  const plan = (...fields_) =>
    matcher.plan(
      fields_.map(([q, kind]) => desc(q, { kind, options: kind === 'select' ? opts('Yes', 'No') : null })),
      fields.createProfile('T'),
    ).results;
  const before = ['Have you applied to Northwind before?', 'select'];
  for (const q of [
    'If yes, please provide details',
    'If yes, please provide the role and date of your application',
    'If so, when and for which position?',
  ]) {
    const [, r] = plan(before, [q, 'text']);
    assert.deepEqual([r.type, r.part, r.follows], ['compliance.previouslyApplied', 'details', 0], q);
    assert.equal(r.about, 'have you applied to northwind before', q);
  }
  // The one after that too, but never the box of the question between.
  const [, , when] = plan(before, ['If yes, which role?', 'text'], ['If yes, when?', 'text']);
  assert.deepEqual([when.type, when.part], ['compliance.previouslyApplied', 'details']);
  const [, , other] = plan(
    before,
    ['How did you hear about us?', 'select'],
    ['If yes, please provide details', 'text'],
  );
  assert.notEqual(other.type, 'compliance.previouslyApplied');
});
