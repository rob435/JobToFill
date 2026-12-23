'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');

const { fields, decide, matcher } = load();

/** A UCL economics student with a CV, as the survey applicant. */
function student() {
  const p = fields.createProfile('Test');
  Object.assign(p.personal, { firstName: 'Alex', lastName: 'Morgan', nationality: 'British' });
  Object.assign(p.contact, { email: 'alex@example.com', phoneCountryCode: '+44', phone: '7700 900123' });
  Object.assign(p.address, {
    line1: '12 Gower Street',
    city: 'London',
    postalCode: 'WC1E 6BT',
    country: 'United Kingdom',
  });
  Object.assign(p.job, { authorized: 'Yes', sponsorship: 'No', startDate: '2027-06-28', referralSource: 'Trackr' });
  p.education = [
    {
      school: 'University College London',
      degree: 'BSc',
      field: 'Economics',
      gpa: '2:1',
      location: 'London, UK',
      startDate: '2024-09',
      endDate: '2027-06',
    },
  ];
  return p;
}

const radios = (q, ...options) => desc({ question: q }, { kind: 'radio', options: opts(...options) });
const DOCS = { 'file.resume': true };

test('page: what a fill puts in each field, which option, and what it leaves', () => {
  const page = decide.page(
    [
      desc('First Name'),
      desc('Email', { kind: 'email', inputType: 'email' }),
      radios('Do you require sponsorship to work in the UK?', 'Yes', 'No'),
      desc({ label: 'University' }, { kind: 'select', options: opts('Select…', 'King’s College London', 'UCL') }),
      desc({ label: 'Resume' }, { kind: 'file' }),
      desc({ label: 'Cover letter' }, { kind: 'file' }),
      desc('Salary expectations'),
      desc('Why do you want to join us?', { kind: 'textarea' }),
      desc({ label: 'I agree to receive marketing emails' }, { kind: 'checkbox', options: opts('I agree') }),
    ],
    student(),
    { docs: DOCS },
  );
  const brief = page.map((e) => [e.type, e.action, e.text || '', !!e.ai]);
  assert.deepEqual(brief, [
    ['name.first', 'fill', 'Alex', false],
    ['email', 'fill', 'alex@example.com', false],
    ['job.sponsorship', 'fill', 'No', false],
    ['edu.school', 'fill', 'UCL', false],
    ['file.resume', 'upload', 'file.resume', false],
    ['file.coverLetter', 'missing', '', false],
    ['job.salary', 'missing', '', false],
    [null, 'none', '', true],
    ['optIn', 'leave', '', false],
  ]);
  assert.deepEqual(page[2].picked, [1]);
});

test('page: a list none of whose options is yours goes to the AI with the rules’ guess', () => {
  const [e] = decide.page(
    [radios('Preferred office location', 'Paris', 'Madrid')],
    Object.assign(student(), { job: Object.assign(student().job, { locations: 'London' }) }),
  );
  assert.equal(e.action, 'nomatch');
  assert.equal(e.ai, true);
  assert.equal(e.guess, 'London');
});

test('field: "…or write N/A" is N/A until its list is on "Other", then yours to write', () => {
  const p = student();
  const na = { type: 'na', part: null };
  const box = desc('If you selected ‘Other’, please specify or write N/A');
  assert.equal(decide.field(box, na, p, {}, { followed: 'Economics' }).action, 'fill');
  assert.equal(decide.field(box, na, p, {}, { followed: 'Other' }).action, 'skip');
  assert.equal(decide.field(box, na, p, {}, { followed: '' }).action, 'skip');
});

test('field: acknowledgements are left unless they may be ticked; what the profile lacks is missing', () => {
  const p = student();
  const terms = desc({ label: 'I agree to the privacy policy' }, { kind: 'checkbox', options: opts('I agree') });
  assert.equal(decide.field(terms, { type: 'consent' }, p, {}).action, 'consent');
  assert.equal(decide.field(terms, { type: 'consent' }, p, {}, { ctx: { consents: true } }).action, 'fill');
  const salary = decide.field(desc('Salary expectations'), { type: 'job.salary' }, p, {});
  assert.deepEqual([salary.action, salary.unresolved], ['missing', true]);
});

test('picks: a checklist takes each of a list, a lone checkbox a yes, a select its one match', () => {
  const offices = desc({ question: 'Offices' }, { kind: 'checkboxes', options: opts('London', 'Paris', 'New York') });
  assert.deepEqual(decide.picks(offices, fields.val('London, New York')), [0]);
  assert.deepEqual(
    decide.picks(offices, { text: 'London, New York', kind: 'list', items: ['London', 'New York'] }),
    [0, 2],
  );
  const box = desc({ label: 'I am over 18' }, { kind: 'checkbox', options: opts('I am over 18') });
  assert.deepEqual(decide.picks(box, { text: 'Yes', canonical: 'yes' }), [0]);
  assert.deepEqual(decide.picks(box, { text: 'No', canonical: 'no' }), []);
  assert.equal(decide.picks(desc('First name'), fields.val('Alex')), null);
});

test('forAi: never contact details, diversity answers or what is left empty on purpose', () => {
  const p = student();
  assert.equal(decide.forAi(desc('Email', { kind: 'email' }), null, p, {}), null);
  assert.equal(decide.forAi(radios('Gender', 'Male', 'Female'), { type: 'eeo.gender' }, p, {}), null);
  assert.deepEqual(decide.forAi(desc('Why us?', { kind: 'textarea' }), null, p, {}), { guess: null });
  // "If other, please specify" after a diversity question belongs to it.
  assert.equal(decide.forAi(desc('If other, please specify'), null, p, {}, 'eeo.race'), null);
});

test('hidesAnswer: the field before a question for the AI never passes on a private answer or a secret', () => {
  for (const type of [
    'dob',
    'age',
    'pronouns',
    'name.prefix',
    'job.adjustments',
    'eeo.gender',
    'eeo.race',
    'account.password',
    'account.username',
    'cc.number',
    'cc.cvc',
    'otp',
  ]) {
    assert.equal(decide.hidesAnswer(type), true, type);
    // A diversity answer passes once the AI answers those itself (it has them in its own block); nothing else does.
    const ALL = { eeo: true, consent: true, legal: true, health: true, identity: true };
    assert.equal(decide.hidesAnswer(type, ALL), !/^eeo\./.test(type), `${type}, everything allowed`);
  }
  for (const type of [null, undefined, '', 'job.otherOffers', 'compliance.relatives', 'edu.school', 'custom'])
    assert.equal(decide.hidesAnswer(type), false, String(type));
});

test('follows: the question before one for the AI, without what its list shows', () => {
  const veteran = desc({ aria: 'Veteran status I am a protected veteran Required' }, { kind: 'combo' });
  const on = decide.follows(veteran, 'eeo.veteran', 'I am a protected veteran', null, { needed: true, by: 'rules' });
  assert.deepEqual(
    [on.question, on.context, on.type, on.answer, on.answered],
    ['Veteran status', 'Veteran status', 'eeo.veteran', '', true],
  );
  const office = desc('Which office?', { kind: 'select', options: opts('London', 'Paris') });
  const of = (value, next) => {
    const { question, options, answer, answered } = decide.follows(office, null, value, null, next);
    return [question, options, answer, answered];
  };
  const which = ['Which office?', ['London', 'Paris']];
  assert.deepEqual(of('London', { needed: true }), [...which, 'London', false]);
  assert.deepEqual(of('London'), [...which, '', true], 'only where the next question needs it');
  assert.deepEqual(of(''), [...which, '', false]);
});

test('follows: of what the log fills in about applying here before, the AI hears that you did, never which or when', () => {
  const box = desc('If yes, which role and when?');
  const list = desc('Have you applied to us before?', { kind: 'select', options: opts('Yes, this year', 'No') });
  const said = (field, value) => {
    const on = decide.follows(field, 'compliance.previouslyApplied', value, null, { needed: true, by: 'rules' });
    return [on.answer, on.answered];
  };
  assert.deepEqual(said(box, 'Operations Analyst, December 2026'), ['', true]);
  assert.deepEqual(said(list, 'Yes, this year'), ['', true]);
  assert.deepEqual(said(list, 'Yes'), ['Yes', false]);
  assert.deepEqual(said(list, 'No'), ['No', false]);
});

test('forAi: what the rules leave empty goes to the AI for the kinds the candidate allows, and only those', () => {
  const p = student();
  const ALL = { eeo: true, consent: true, legal: true, health: true, identity: true };
  const NONE = { eeo: false, consent: false, legal: false, health: false, identity: false };
  const ai = (d, type, allow, extra = {}) =>
    decide.forAi(d, type ? { type, ...extra } : null, p, {}, extra.prev || null, null, allow);
  const gender = radios('Gender', 'Woman', 'Man', 'Prefer not to say');
  // A diversity answer left on "— don't fill —", one no option matches, Menzies' income-support question.
  assert.equal(ai(gender, 'eeo.gender', NONE), null);
  assert.equal(ai(gender, 'eeo.gender', undefined), null);
  assert.equal(ai(gender, 'eeo.gender', { ...ALL, eeo: false }), null);
  assert.deepEqual(ai(gender, 'eeo.gender', { eeo: true }), { guess: null });
  p.eeo.gender = 'Female';
  assert.deepEqual(ai(gender, 'eeo.gender', { eeo: true }), { guess: { type: 'eeo.gender', value: 'Female' } });
  const support = radios('Did your household receive income support during your school years?', 'Yes', 'No');
  assert.equal(ai(support, 'eeo.incomeSupport', NONE), null);
  assert.deepEqual(ai(support, 'eeo.incomeSupport', { eeo: true }), { guess: null });
  // Northern Ireland's community background, the rules' to leave whatever the job: the AI's to decline once allowed.
  const community = radios('Community background', 'Protestant community', 'Roman Catholic community', 'Neither');
  assert.equal(ai(community, 'eeo.community', NONE), null);
  assert.deepEqual(ai(community, 'eeo.community', { eeo: true }), { guess: null });
  // "If other, please specify" after a diversity question, once those are the AI's too.
  const specify = desc('If other, please specify');
  assert.equal(ai(specify, null, NONE, { prev: 'eeo.race' }), null);
  assert.deepEqual(ai(specify, null, { eeo: true }, { prev: 'eeo.race' }), { guess: null });
  assert.equal(ai(specify, null, ALL, { prev: 'cc.number' }), null, 'never after a card');
  // Sanctions statements the profile can't settle, without the rules' "It depends".
  const sanctions = radios('Are you a citizen or resident of Cuba, Iran, North Korea or Syria?', 'Yes', 'No');
  assert.equal(ai(sanctions, 'compliance.sanctions', NONE), null);
  assert.deepEqual(ai(sanctions, 'compliance.sanctions', { legal: true }), { guess: null });
  // A government-official question the profile leaves empty goes either way: legal allowed only changes the answer.
  const official = radios('Are you a current or former government official?', 'Yes', 'No');
  assert.deepEqual(ai(official, 'compliance.government', NONE), { guess: null });
  assert.deepEqual(ai(official, 'compliance.government', { legal: true }), { guess: null });
  // A date of birth in one box, never its day, month or year boxes apart.
  const dob = desc('Date of birth', { kind: 'date' });
  assert.equal(ai(dob, 'dob', NONE), null);
  assert.deepEqual(ai(dob, 'dob', { identity: true }), { guess: null });
  assert.equal(ai(desc('Day'), 'dob', { identity: true }, { part: 'day' }), null);
  // Never, whatever is allowed: acknowledgements (the rules' setting), opt-ins, referees, fax numbers, the page's own
  // search box, other people's email, secrets, uploads, passwords, the CAPTCHA.
  const box = (q) => desc({ label: q }, { kind: 'checkbox', options: opts(q) });
  for (const [d, type] of [
    [box('I have read the privacy notice'), 'consent'],
    [box('Keep me updated about future opportunities'), 'optIn'],
    [desc('Referee name'), 'referee'],
    [desc('Fax'), 'contact.other'],
    [desc('Search jobs'), 'page'],
    [desc('Referrer email', { kind: 'email' }), 'email'],
    [desc('Card number'), 'cc.number'],
    [desc('Password', { kind: 'password' }), 'account.password'],
    [desc('CV', { kind: 'file' }), 'file.resume'],
    [box('I am not a robot'), 'human'],
  ])
    assert.equal(ai(d, type, ALL), null, type);
});

test('outcome: what the rules’ turn left a field as, one of OUTCOMES', () => {
  const r = { type: 'address.state' };
  assert.equal(decide.outcome(null, null, null), 'unknown');
  assert.equal(decide.outcome({ type: null }, null, null), 'unknown');
  assert.equal(decide.outcome(r, { action: 'fill' }, { status: 'filled' }), 'filled');
  assert.equal(decide.outcome(r, { action: 'fill' }, { status: 'skipped', reason: 'has value' }), 'kept');
  assert.equal(
    decide.outcome(r, { action: 'fill' }, { status: 'skipped', reason: 'not one of your answers' }),
    'skipped',
  );
  assert.equal(decide.outcome(r, { action: 'fill' }, { status: 'nomatch', options: ['Yes', 'No'] }), 'nomatch');
  assert.equal(decide.outcome(r, { action: 'fill' }, { status: 'error' }), 'failed');
  assert.equal(decide.outcome(r, { action: 'consent' }, null), 'left');
  assert.equal(decide.outcome(r, { action: 'leave' }, null), 'left');
  assert.equal(decide.outcome(r, { action: 'leave', unresolved: true }, null), 'blank');
  assert.equal(decide.outcome(r, { action: 'skip' }, null), 'skipped');
  assert.equal(decide.outcome(r, { action: 'missing', unresolved: true }, null), 'missing');
  assert.equal(decide.outcome(r, { action: 'upload' }, null), 'missing');
  // Every outcome says what may follow; what holds an answer is never the AI's, and a closed list is read again only
  // where its options could change the answer.
  for (const [name, o] of Object.entries(decide.OUTCOMES))
    assert.deepEqual(Object.keys(o).sort(), ['ai', 'reread', 'yours'], name);
  assert.deepEqual(
    Object.keys(decide.OUTCOMES).filter((k) => !decide.OUTCOMES[k].ai),
    ['kept', 'filled'],
  );
  assert.deepEqual(
    Object.keys(decide.OUTCOMES).filter((k) => decide.OUTCOMES[k].reread),
    ['blank', 'unknown', 'missing', 'nomatch'],
  );
});

test('forAi: a list the rules misread goes without their guess; a dropdown’s own prompt is no question', () => {
  const p = student();
  p.address.state = 'England';
  const ctx = { today: new Date(2026, 10, 13) };
  // Lloyds' credit question as it was once read: a county, by a word of its legend, over Yes and No.
  const ccj = desc(
    { aria: 'Select One Required', group: 'Do you have four or more County Court Judgements or judgment debts?' },
    { kind: 'combo', options: opts('Yes', 'No') },
  );
  const county = { type: 'address.state', score: 0.45, source: 'rule' };
  // Contact details are never the AI's…
  assert.equal(decide.forAi(desc('County', { kind: 'combo' }), county, p, ctx, null), null);
  // …but a list none of whose options is one was misread: asked as a question nobody recognised. Not under a
  // dropdown's own prompt, though ("Select One Required" asks nothing).
  assert.equal(decide.forAi(ccj, county, p, ctx, null, null, null, 'nomatch'), null);
  const asked = desc(
    { question: 'Do you have four or more County Court Judgements or judgment debts?' },
    { kind: 'combo', options: opts('Yes', 'No') },
  );
  assert.deepEqual(decide.forAi(asked, county, p, ctx, null, null, null, 'nomatch'), { guess: null });
  assert.equal(decide.forAi(asked, county, p, ctx, null, null, null, 'missing'), null);
  // One that does list countries, or their codes, was read right: yours is further down, and nobody else picks one.
  const codes = desc(
    { question: 'Prefix' },
    { kind: 'combo', options: opts('Afghanistan +93', 'Åland Islands +358', 'Albania +355', 'Algeria +213') },
  );
  const code = { type: 'phone.countryCode', score: 0.9, source: 'rule' };
  assert.equal(decide.forAi(codes, code, p, ctx, null, null, null, 'nomatch'), null);
  const bare = desc({ question: 'Prefix' }, { kind: 'combo', options: opts('+93', '+358', '+355') });
  assert.equal(decide.forAi(bare, code, p, ctx, null, null, null, 'nomatch'), null);
  const named = desc({ question: 'Country' }, { kind: 'combo', options: opts('Afghanistan', 'Albania', 'Algeria') });
  const country = { type: 'address.country', score: 0.9, source: 'rule' };
  assert.equal(decide.forAi(named, country, p, ctx, null, null, null, 'nomatch'), null);
  const rest = desc({ question: 'Country' }, { kind: 'combo', options: opts('Spain', 'Italy', 'Rest of the world') });
  assert.deepEqual(decide.forAi(rest, country, p, ctx, null, null, null, 'nomatch'), { guess: null });
  assert.deepEqual(decide.forAi(asked, code, p, ctx, null, null, null, 'nomatch'), { guess: null });
  // Never a diversity question or an acknowledgement, whatever its options.
  assert.equal(
    decide.forAi(asked, { type: 'eeo.gender', score: 1, source: 'rule' }, p, ctx, null, null, null, 'nomatch'),
    null,
  );
  assert.equal(
    decide.forAi(asked, { type: 'consent', score: 1, source: 'rule' }, p, ctx, null, null, null, 'nomatch'),
    null,
  );
  // What holds an answer is never asked.
  assert.equal(decide.forAi(asked, null, p, ctx, null, null, null, 'filled'), null);
  assert.equal(decide.forAi(asked, null, p, ctx, null, null, null, 'kept'), null);
  assert.deepEqual(decide.forAi(asked, null, p, ctx, null, null, null, 'unknown'), { guess: null });

  // A yes or no read only from what stands around the field is no guess to pass on: the question itself may ask the
  // opposite ("…the legal right to work… without requiring… sponsorship?" under a paragraph on sponsorship).
  const rightToWork = desc(
    { question: 'Which of these describes you?', group: 'Sponsorship' },
    { kind: 'combo', options: opts('I am a citizen', 'I hold a visa') },
  );
  const around = { type: 'job.sponsorship', score: 0.45, source: 'rule' };
  assert.deepEqual(decide.forAi(rightToWork, around, p, ctx, null), { guess: null });
  const own = { type: 'job.sponsorship', score: 1, source: 'rule' };
  assert.deepEqual(decide.forAi(rightToWork, own, p, ctx, null), { guess: { type: 'job.sponsorship', value: 'No' } });
});

test('forAi: a school read from the words around a question, over a list that names none, is no school', () => {
  const p = student();
  const ctx = { today: new Date(2026, 10, 13) };
  const around = (text) =>
    `${text} and gets to know it well over the length of the programme. Which pathway do you feel best aligns with your skillset?`;
  const q = around('Each of our teams looks after one kind of client, a bank, a council or a college,');
  const list = (...texts) => desc(q, { kind: 'combobox', options: opts(...texts) });
  const ask = (d, r) => decide.forAi(d, r, p, ctx, null, null, null, 'nomatch');
  const teams = list('Education', 'Finance', 'Institutional Sales');
  const read = matcher.classify(teams);
  assert.deepEqual([read.type, read.score < 0.6], ['edu.school', true]);
  assert.deepEqual(ask(teams, read), { guess: null, misread: true });
  // A list of schools, or one with an "Other", is what it was taken for; so is a question that asks for yours itself.
  const school = { type: 'edu.school', value: p.education[0].school };
  assert.deepEqual(ask(list('University of Leeds', 'Durham University'), read), { guess: school });
  assert.deepEqual(ask(list('Education', 'Other'), read), { guess: school });
  assert.deepEqual(ask(teams, { type: 'edu.school', score: 1, source: 'rule' }), { guess: school });
  // Not read yet: what its options are isn't known.
  assert.deepEqual(ask(desc(q, { kind: 'combobox', options: null }), read), { guess: school });
});

test('page: Lloyds’ questionnaire, each field as a fill leaves it', () => {
  const p = student();
  p.education[0] = { ...p.education[0], gpa: '', classification: '2:1', endDate: '2028-06' };
  p.compliance.previouslyEmployed = 'No';
  const YN = opts('Yes', 'No');
  const q = (question, options, kind = 'combo') => desc({ question }, { kind, options });
  const descs = [
    q('Country of Study', opts('France', 'United Kingdom')),
    q('Undergraduate degree type', opts('Bachelor Degree', 'Integrated Masters Degree')),
    q('Undergraduate degree subject area', opts('Economics', 'Law')),
    q('Full degree title', null, 'textarea'),
    q('Undergraduate subject grade', opts('1st', '2:1', '2:2', '3rd')),
    q('Is your undergraduate grade Expected or Obtained?', opts('Expected', 'Obtained')),
    q('Post Graduate Qualification?', YN),
    q('Do you have the legal right to work in the UK without requiring a visa or sponsorship?', YN),
    q('Will you require sponsorship from Lloyds Banking Group to carry out this role?', YN),
    q('Are you re-joining LBG after arranging a career break?', YN),
    q('Do you have four or more County Court Judgements or judgment debts?', YN),
  ];
  const out = decide.page(descs, p, { context: { today: new Date(2026, 10, 13) } });
  assert.deepEqual(
    out.map((e) => [e.type, e.index, e.action, e.text || '']),
    [
      ['edu.country', 0, 'fill', 'United Kingdom'],
      ['edu.degree', 0, 'fill', 'Bachelor Degree'],
      ['edu.field', 0, 'fill', 'Economics'],
      // More of the same degree, never a second entry's.
      ['edu.degree', 0, 'fill', 'BSc Economics'],
      ['edu.classification', 0, 'fill', '2:1'],
      ['edu.completed', 0, 'fill', 'Expected'],
      ['edu.attended', 0, 'fill', 'No'],
      ['job.authorized', 0, 'fill', 'Yes'],
      ['job.sponsorship', 0, 'fill', 'No'],
      ['compliance.previouslyEmployed', 0, 'fill', 'No'],
      [null, 0, 'none', ''],
    ],
  );
  assert.equal(out[10].ai, true);
});

test('asks: a question answered in your own words, never a box’s name or a site’s search', () => {
  for (const q of [
    'Addepar brings together complex portfolio and market data from many sources. Do you have any coursework, project experience or personal interest in financial instruments or portfolio data? (Max 150 words)',
    'Describe a scenario where you encountered messy, incomplete, or inconsistent data, particularly within large datasets.',
    'How do you leverage AI tooling to accelerate your coding, troubleshooting, or learning',
    'Do you have any hands-on experience using SQL for data querying and analysis.',
    'Tell us about a project you are proud of',
    'In 200 words, outline your interest in markets',
    'Your motivation for applying (300 words max)',
    'Which events would you like to see this year?',
  ])
    assert.equal(decide.asks(q), true, q);
  for (const q of [
    'Gift message',
    'Order notes',
    'Search',
    'Company (optional)',
    'Delivery instructions for the courier',
    'Why?',
    '',
  ])
    assert.equal(decide.asks(q), false, q);
});

test('forJob: a page whose title or headings say it is part of applying for a job', () => {
  for (const t of [
    'Greenhouse | Form Addepar Internship Questionnaire- Edi Data',
    'Spring Week 2027 – Additional Questions - Google Forms',
    'Candidate Questionnaire',
    'Graduate Programme: video interview preferences',
    'Off-cycle internship follow-up',
  ])
    assert.equal(decide.forJob(t), true, t);
  for (const t of ['Join the Coding Society', 'Checkout - Example Store', 'Customer satisfaction survey', ''])
    assert.equal(decide.forJob(t), false, t);
});

test('preview checks visible choices without opening menus or exposing the projected answer', () => {
  const p = student();
  const previous = radios('Do you require sponsorship?', 'Yes', 'No');
  const follow = desc('If yes, please specify. Type N/A if not applicable');
  const run = () => {
    const preview = decide.preview(p, {});
    return [
      preview(previous, { type: 'job.sponsorship' }, 0),
      preview(follow, { type: 'na', follows: 0, ifNo: true }, 1),
    ];
  };
  assert.deepEqual(run(), ['ok', 'ok']);
  previous.options[1].disabled = true;
  assert.deepEqual(run(), ['nomatch', 'consent']);
  p.job.sponsorship = 'Yes';
  assert.deepEqual(run(), ['ok', 'consent']);
  const preview = decide.preview(p, {});
  assert.equal(preview(previous, { type: 'custom', answer: 'No' }, 0), 'nomatch');
  assert.equal(preview(desc('Country', { kind: 'combobox' }), { type: 'address.country' }, 1), 'ok');
  assert.equal(preview(desc('Question'), null, 2), 'unknown');
  assert.equal(preview(desc('Country', { kind: 'select', options: [] }), { type: 'address.country' }, 3), 'nomatch');
});
