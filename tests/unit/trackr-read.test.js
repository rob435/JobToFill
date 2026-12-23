'use strict';
// What reading every form of a live Trackr run found the rules getting wrong: each form's own questions, in its order,
// and what one student's profile puts in each: the option or value, "AI" for one the AI may answer, "left" for one that
// is the person's.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');

const { fields, decide } = load();
for (const f of ['ai', 'letter', 'answers']) require('../../extension/lib/' + f + '.js');
const { answers } = globalThis.JTF;

const TODAY = new Date(2026, 11, 22);
const YN = ['Yes', 'No'];

/** A British student at UCL until June 2027, one internship behind him, treasurer of a society, his A-levels done. */
function student(change) {
  const p = fields.createProfile('Student');
  Object.assign(p.personal, { firstName: 'Alex', lastName: 'Morgan', preferredName: 'Alex', nationality: 'British' });
  Object.assign(p.contact, { email: 'alex.morgan@example.com', schoolEmail: 'alex.morgan.24@students.example.com' });
  Object.assign(p.contact, { phoneCountryCode: '+44', phone: '7700 900123' });
  Object.assign(p.address, { line1: '12 Gower Street', city: 'London', state: 'Greater London' });
  Object.assign(p.address, { postalCode: 'WC1E 6BT', country: 'United Kingdom' });
  p.links.github = 'https://github.com/alexmorgan-example';
  const uk = { location: 'London, UK' };
  p.education = [
    { school: 'University College London', degree: 'BSc', field: 'Economics', gpa: '2:1', ...uk },
    {
      school: 'Highbury Grove School',
      degree: 'A-levels',
      field: 'Mathematics, Further Mathematics, Economics',
      ...uk,
    },
  ];
  Object.assign(p.education[0], { startDate: '2024-09', endDate: '2027-06' });
  Object.assign(p.education[1], { gpa: 'A*A*A', startDate: '2017-09', endDate: '2023-07' });
  p.experience = [
    { company: 'Finch & Partners', title: 'Summer Analyst Intern', startDate: '2025-07', endDate: '2025-08' },
    { company: 'UCL Economics & Finance Society', title: 'Treasurer', startDate: '2025-09', current: true },
  ];
  p.skills = 'Python, Excel, SQL';
  Object.assign(p.job, { authorized: 'Yes', sponsorship: 'No', startDate: '2027-06-28', referralSource: 'Trackr' });
  Object.assign(p.job, { locations: 'London, New York', relocate: 'Yes', onsite: 'Yes', noticePeriod: 'None' });
  Object.assign(p.job, { nonCompete: 'No', otherOffers: 'No', clearanceEligible: 'Yes', adjustments: 'No' });
  for (const k of ['previouslyEmployed', 'previouslyApplied', 'relatives', 'criminal']) p.compliance[k] = 'No';
  if (change) change(p);
  return p;
}

/**
 * What a form of these questions gets, one [question, kind, options, extra] each (`extra`: the field's other signals, and
 * `required`). `place`: where the job is; `planOpts`: what the page itself says.
 */
function form(rows, { place = '', p = student(), planOpts, ...context } = {}) {
  const descs = rows.map(([question, kind = 'text', options = null, { required, ...signals } = {}]) =>
    desc({ question, ...signals }, { kind, required, options: options ? opts(...options) : null }),
  );
  return decide
    .page(descs, p, {
      docs: { 'file.resume': true },
      planOpts,
      context: { today: TODAY, jobContext: true, jobLocation: place, ...context },
      withheld: (item) => answers.withheld(item, ''),
    })
    .map((e, i) => {
      if (e.picked && e.picked.length) return e.picked.map((k) => rows[i][2][k]).join('; ');
      if (e.action === 'fill' && !(rows[i][2] || []).length) return e.text;
      return e.ai && !e.withheld ? 'AI' : 'left';
    });
}
/** What the last question of a form gets. */
const last = (rows, opts) => form(rows, opts).at(-1);
/** What one question gets on its own. */
const alone = (question, kind, options, extra, opts) => last([[question, kind, options, extra]], opts);

const ENTRY = [['School'], ['Degree'], ['Discipline']];
const DATED = [...ENTRY, ['End date month', 'select', ['June', 'July']], ['End date year', 'number']];
/** An education section of two entries, one after the other, then `rows`. */
const after = (entry, ...rows) =>
  [...entry, ...entry].map((r) => [r[0], r[1], r[2], { section: 'Education' }]).concat(rows);

test('A graduation question after two education entries is about the degree, not the school before it', () => {
  const Optiver = ['Before April 2025', 'April 2025 - Dec 2026', 'Jan 2027 - Aug 2027', 'Sept 2027 - Feb 2028'];
  const cases = [
    [
      'Please re-confirm your expected university graduation time frame with the ability to work full time, including any anticipated, but not yet commenced studies.',
      Optiver,
      'Jan 2027 - Aug 2027',
    ],
    // Battery's: five words, straight under Greenhouse's second entry.
    [
      'When is your expected graduation?',
      ['Spring 2026 (January - July)', 'Fall 2026 (August - December)', 'Spring 2027 (January - July)'],
      'Spring 2027 (January - July)',
    ],
    [
      'What is your expected graduation date? Please select the date you will complete your final degree.',
      ['Before December 2026', 'Spring 2027 (January to May 2027)', 'Summer 2027 (June to August 2027)'],
      'Summer 2027 (June to August 2027)',
    ],
    ['Graduation Date', ['Fall 2026 - Spring 2027', 'Fall 2027 - Spring 2028'], 'Fall 2026 - Spring 2027'],
    ['What is your graduation year?', ['2026', '2027', '2028'], '2027'],
    [
      'When is your anticipated graduation date - please select a Graduation Date range',
      Optiver,
      'Jan 2027 - Aug 2027',
    ],
    ['Please confirm when you will complete your university studies.', null, 'June 2027'],
    ['When do you expect to graduate?', null, 'June 2027'],
    ['Your graduation month and year', null, 'June 2027'],
  ];
  for (const entry of [ENTRY, DATED])
    for (const [question, options, want] of cases)
      assert.equal(last(after(entry, [question, options ? 'select' : 'text', options])), want, question);
});

test('An education entry’s own end boxes stay that entry’s', () => {
  for (const label of ['Graduation date', 'When did you graduate?', 'Your graduation date', 'End date']) {
    const got = form(after([['School'], ['Degree'], [label]]));
    assert.match(got[2], /2027/, label);
    assert.match(got[5], /2023/, label);
  }
  // A degree still going hides its own end: the box the second entry shows is the second entry's.
  const start = (n) => [['School'], ['Start date'], ...(n ? [['End date']] : [])];
  assert.equal(last([...start(0), ...start(1)].map((r) => [r[0], 'text', null, { section: 'Education' }])), '07/2023');
});

test('A follow-up waits for the question it hangs on, and is nobody’s when that rules it out', () => {
  const firms = ['Jane Street', 'Citadel Securities', 'DRW', 'Other'];
  // DV Trading: the experience question is left for the person, so nothing under it is the AI's.
  assert.deepEqual(
    form([
      ['Do you have relevant internship experience at a proprietary trading firm?', 'combobox', YN],
      ['If yes, select your most recent proprietary trading firm experience', 'combobox', firms],
      ['If other, please specify'],
    ]),
    ['left', 'left', 'left'],
  );
  // Five Rings.
  const further =
    'Are you considering or committed to pursuing further education immediately after completing your current academic studies?';
  const degrees = ['Bachelor’s', 'Master’s', 'PhD or Doctorate', 'Other'];
  const plan = ['If so, please specify the type of degree you plan to pursue.', 'combobox', degrees];
  assert.deepEqual(form([[further, 'combobox', YN], plan]), ['left', 'left']);
  // William Blair: "Not Related" is no yes.
  const related = ['Are you related to a William Blair employee or client?', 'combobox'];
  const name = ['If applicable, please enter employee or client name.'];
  assert.deepEqual(form([[...related, ['Related to an Employee', 'Related to a Client', 'Not Related']], name]), [
    'Not Related',
    'left',
  ]);
  // Optiver: no other offer, so no timeline; the box hangs on the first question, past the follow-up between.
  const offers = 'Do you have any other offers we should be aware of as we process your application?';
  const timelines = 'If applicable, please share any relevant details, including any timelines you are working to';
  const optiver = [
    [offers, 'combobox', YN],
    ['If yes, please select the firm your offer is from', 'combobox', firms],
  ];
  assert.deepEqual(form([...optiver, [timelines, 'textarea']]), ['No', 'left', 'left']);
  const offered = student((p) => (p.job.otherOffers = 'Yes'));
  assert.deepEqual(form([...optiver, [timelines, 'textarea']], { p: offered }), ['Yes', 'AI', 'AI']);
  // Solomon Partners: the last box is about the agreement, not the statement you confirm.
  const details = ['If yes, please give the details'];
  assert.deepEqual(
    form([
      ['Are you currently subject to a confidentiality agreement?', 'combobox', YN],
      details,
      ['Confirm you understand that falsifying information on an employment application is grounds for dismissal', 'combobox', YN], // prettier-ignore
      details,
    ]),
    ['No', 'left', 'left', 'left'],
  );
  // Akuna, PDT and Xantium ask for a list of what you may not have: "No" is nothing to list.
  const lists = [
    'If you have upcoming deadlines, please indicate which company and when the deadline is',
    'If you have any time constraints or competing offer deadlines, please list them here.',
    'If applicable, please share any Notice Period, Garden Leave, and/or Non-Compete lengths that you may have with your current employer.',
  ];
  for (const q of lists) {
    assert.equal(alone(q), 'left', q);
    assert.equal(alone(q, 'text', null, { required: true }), 'None', q);
  }
  const bound = student((p) => Object.assign(p.job, { noticePeriod: '1 month', otherOffers: 'Acme, by 1 February' }));
  assert.match(alone(lists[2], 'text', null, {}, { p: bound }), /1 month/);
  assert.equal(alone(lists[0], 'text', null, {}, { p: bound }), 'Acme, by 1 February');
});

test('A list whose heading isn’t known still has its follow-up: the heading over the box alone parts nothing', () => {
  // Greenhouse: the boxes stand under the form's "Apply for this job", and no heading was found for the lists.
  const box = (q, kind = 'text') => [q, kind, null, { section: 'Apply for this job' }];
  const list = (q, options = YN) => [q, 'combobox', options];
  const US = 'I don’t have the right to work in the United States and would need visa sponsorship.';
  const usa = { place: 'New York, NY' };
  const norwest = list('Will you now, or in the future, require Norwest to sponsor an employment visa?');
  assert.deepEqual(form([norwest, box('If yes, please explain')], usa), ['Yes', US]);
  const trading = list('Do you now or in the future require visa sponsorship to work in the United States?');
  for (const q of [
    'If yes, please provide your current visa type and expiration date',
    'If yes, please provide your visa type and expiration date.',
  ])
    assert.deepEqual(form([trading, box(q)], usa), ['Yes', US], q);
  // Solomon Partners: the last box is about the agreement you haven't got, not the statement you confirm.
  const details = box('If yes, please give the details');
  const solomon = [
    list('Are you currently subject to a confidentiality agreement?'),
    details,
    list('Confirm you understand that falsifying information on an employment application is grounds for dismissal'),
    details,
  ];
  assert.deepEqual(form(solomon), ['No', 'left', 'left', 'left']);
  // Optiver: no other offer, so no timeline.
  const optiver = [
    list('Do you currently have any confirmed internship or full-time employment offers?'),
    list('If yes, please select the firm your offer is from', ['Citadel', 'DRW']),
    box('If applicable, please share any relevant details, including any timelines you are working to', 'textarea'),
  ];
  assert.deepEqual(form(optiver), ['No', 'left', 'left']);
  // Two headings the page does give are two sections.
  const apart = [
    ['Do you now or in the future require visa sponsorship?', 'combobox', YN, { section: 'Right to work' }],
    ['If yes, please explain', 'text', null, { section: 'Education' }],
  ];
  const { results } = globalThis.JTF.matcher.plan(
    apart.map(([question, kind, o, s]) => desc({ question, ...s }, { kind, options: o && opts(...o) })),
    student(),
  );
  assert.equal(results[1]?.follows, undefined);
});

test('“If applicable” on its own is no condition on whatever list happens to stand before it', () => {
  const smoker = ['Do you need a parking space?', 'combobox', YN];
  assert.equal(last([smoker, ['If applicable, tell us about your published research.', 'textarea']]), 'AI');
  assert.equal(last([smoker, ['If yes, tell us about your published research.', 'textarea']]), 'left');
});

test('A starred list with no “N/A” wants its answer whatever the one above it got', () => {
  // Appian, Solomon Partners: "If yes…" after a No, and the page won't go on without it.
  const right = ['Are you legally authorized to work for any employer in the United States?', 'combobox', YN];
  const q =
    'If you answered yes to the above, will you now or in the future require sponsorship for an employment-authorized visa status?';
  const place = 'New York, NY';
  const required = { required: true };
  assert.deepEqual(form([right, [q, 'combobox', YN, required]], { place }), ['No', 'Yes']);
  // …of the United States, wherever the advert is.
  assert.deepEqual(form([right, [q, 'combobox', YN, required]], { place: 'London' }), ['No', 'Yes']);
  assert.equal(last([right, [q, 'combobox', YN]], { place }), 'left');
  assert.equal(last([right, [q, 'combobox', [...YN, 'N/A'], required]], { place }), 'N/A');
  // Its menu not opened yet, it is to be read before anything goes in (content/main.js does).
  const d = desc({ question: q }, { kind: 'combobox', required: true });
  const r = { ...globalThis.JTF.matcher.classify(d), follows: 0 };
  const unread = decide.field(d, r, student(), { jobContext: true, jobLocation: place }, { followed: 'No' });
  assert.deepEqual([unread.action, decide.outcome(r, unread)], ['leave', 'blank']);
  assert.ok(decide.OUTCOMES.blank.reread);
  // Nothing of yours says: left, and never the AI's.
  const why = 'If you answered yes to the above, which state issued your licence?';
  assert.equal(last([right, [why, 'combobox', ['Ohio', 'Texas'], required]], { place }), 'left');
  // Nobody has answered the one above: it waits.
  const trading = ['Do you have relevant internship experience at a proprietary trading firm?', 'combobox', YN];
  assert.equal(last([trading, ['If yes, are you willing to relocate?', 'combobox', YN, required]]), 'left');
});

test('A follow-up the parent does call for is the profile’s to answer', () => {
  const US = 'I don’t have the right to work in the United States and would need visa sponsorship.';
  const sponsor = (q) => [q, 'combobox', YN];
  const norwest = sponsor('Will you now, or in the future, require Norwest to sponsor an employment visa?');
  const usa = { place: 'New York, NY' };
  assert.equal(last([norwest, ['If yes, please explain']], usa), US);
  // ATLAS SP names the country in the question above, and asks twice.
  const atlas = sponsor(
    'Do you now or in the future require visa sponsorship to continue working in the United States?',
  );
  const visa = ['If yes, please provide your current visa type and expiration date'];
  assert.deepEqual(form([atlas, ['If yes, please explain'], visa]), ['Yes', US, US]);
  assert.deepEqual(form([norwest, ['If yes, please explain'], visa], { place: 'London, UK' }), ['No', 'left', 'left']);
  // Someone on a visa here says more than the profile knows.
  const sponsored = student((p) => Object.assign(p.job, { sponsorship: 'Yes', workCountries: 'United Kingdom' }));
  assert.equal(last([norwest, ['If yes, please explain']], { place: 'London, UK', p: sponsored }), 'AI');

  // GP Bullhound, DRW: the name of the source its list called "other".
  const heard = (...options) => ['How did you hear about us?', 'combobox', options];
  assert.equal(last([heard('LinkedIn', 'other'), ['Enter the name', 'text', null, { required: true }]]), 'Trackr');
  const drw = ['Please provide additional detail if appropriate.'];
  assert.equal(last([heard('LinkedIn', 'Job Board - Other'), drw]), 'Trackr');
  assert.equal(last([heard('LinkedIn', 'Job Board'), drw]), 'left', 'the list had it');
  assert.equal(last([['First name'], ['Enter the name of your school']]), 'University College London');
});

test('A question about one answer of the source list is asked of those who gave it', () => {
  const qube = [
    'How did you hear about this role?',
    'combobox',
    ['Online job board', 'I attended a QRT campus event', 'LinkedIn'],
  ];
  const event = 'Which QRT campus event did you attend? Please specify which university and the name of the event.';
  assert.equal(last([qube, [`${event} Please enter N/A if not applicable.`]]), 'N/A');
  assert.equal(last([qube, [event]]), 'left');
  const went = student((p) => (p.job.referralSource = 'I attended a QRT campus event'));
  assert.equal(last([qube, [event]], { p: went }), 'AI');
  // Hypersonica.
  const van = ['How did you hear about us?', 'combobox', ['Company branded vehicle', 'LinkedIn', 'Other']];
  assert.equal(last([van, ['Where did you see our branded vehicle?']]), 'left');
  // All Options: its list has an "N/A" of its own.
  const all = ['How did you hear about us?', 'radio', ['Job board', 'Campus Event', 'Student Organization']];
  const which = [
    "If you selected 'Campus Event' or 'Student Organization', please specify which one.",
    'radio',
    ['Traders @ Michigan', 'NUFT', 'N/A'],
  ];
  assert.equal(last([all, [...which, { required: true }]]), 'N/A');
  const fair = student((p) => (p.job.referralSource = 'Student Organization'));
  assert.notEqual(last([all, [...which, { required: true }]], { p: fair }), 'N/A', 'the second it names counts too');
});

test('A US state is nobody’s to pick for someone who lives in London', () => {
  const states = ['Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'New York', 'Texas'];
  assert.equal(alone('If applicable, which US state do you reside in?', 'combobox', states), 'left');
  assert.equal(alone('State', 'select', states), 'left');
  assert.equal(alone('State', 'select', [...states, 'Outside the US']), 'Outside the US');
  const texan = student((p) => Object.assign(p.address, { city: 'Austin', state: 'TX', country: 'United States' }));
  assert.equal(alone('Which US state do you reside in?', 'combobox', states, {}, { p: texan }), 'Texas');
});

test('What you are in a country comes from your nationality and where you may work, never the AI', () => {
  // General Matter: the options are the question.
  const us = ['Yes, I am currently a US Citizen', 'No, I am not a US Citizen'];
  assert.equal(alone('Citizenship Status', 'combobox', us), us[1]);
  const uk = ['I am a British national', 'I am not a British national'];
  assert.equal(alone('Nationality', 'radio', uk), uk[0]);
  // FT Partners, and the box after its "Other".
  const held = ['US Citizen', 'H-1B', 'Green Card', 'TN Visa', 'STEM OPT Visa/F-1 Visa', 'Other'];
  const which = ['Do you hold one of the following:', 'combobox', held];
  const explain = [
    "If you answered 'Other' to the previous question, please explain your work authorization status:",
    'textarea',
  ];
  const usa = { place: 'San Francisco, CA' };
  assert.deepEqual(form([which, explain], usa), [
    'Other',
    'British citizen. I don’t have the right to work in the United States and would need visa sponsorship.',
  ]);
  assert.equal(alone('Current immigration status', 'select', held), 'Other');
  const statuses = ['US Citizen', 'Green Card', 'F-1 OPT', 'H-1B', 'Not authorized'];
  assert.equal(alone('Visa status', 'select', statuses, {}, usa), 'Not authorized');
  const none = [...held.slice(0, 3), 'None of these'];
  assert.equal(alone('Do you hold any of the following?', 'checkboxes', none, {}, usa), 'None of these');
  const here = ['British citizen', 'Tier 2 visa', 'Indefinite leave to remain', 'EU settled status'];
  assert.equal(alone('Which of the following applies to you?', 'select', here), 'British citizen');
  const american = student((p) => Object.assign(p.personal, { nationality: 'American' }));
  assert.deepEqual(form([which, explain], { ...usa, p: american }), ['US Citizen', 'left']);
  // Someone who may work in the US without being a citizen: on which of these, only they know.
  const permitted = student((p) => (p.job.workCountries = 'United Kingdom, United States'));
  assert.equal(last([which], { ...usa, p: permitted }), 'left');
  // Eurazeo.
  const theirs = 'Do you have the nationality of the country in which the role will be performed?';
  assert.equal(alone(theirs, 'radio', YN, {}, { place: 'London' }), 'Yes');
  assert.equal(alone(theirs, 'radio', YN, {}, { place: 'Paris' }), 'No');
  // Bridgewater: a visa you don't hold ties you to nothing.
  const depart =
    'Are you subject to any conditions, whether or not tied to your current visa status, that would require you to depart the United States for a certain period of time in the future (e.g., J visa foreign residency requirement)?';
  assert.equal(alone(`${depart} If “yes,” please provide details. If no, write N/A.`, 'textarea'), 'N/A');
  assert.equal(alone(depart, 'combobox', YN), 'No');
  assert.notEqual(alone(depart, 'combobox', YN, {}, { p: permitted }), 'No');
  assert.equal(alone('Are you subject to the two-year home residency requirement?', 'combobox', YN, {}, usa), 'No');
  const contract = 'Are there any conditions in your contract that require you to return to your employer?';
  assert.equal(alone(contract, 'combobox', YN), 'AI');
});

test('Sponsorship and the right to work are about the offices you chose, and yours where the answer differs', () => {
  const sponsor = 'Will you now or in the future require sponsorship for employment visa status?';
  const permitted = 'Are you permitted to work in the country the role is situated?';
  // Winthrop: the office picked on this form, not the advert's.
  const which = ['Which Location are you applying to?', 'combobox', ['Ireland', 'UK', 'Germany', 'Netherlands']];
  const rows = [[sponsor, 'combobox', YN], [permitted, 'combobox', YN], which];
  assert.deepEqual(form(rows, { place: 'Germany' }), ['No', 'Yes', 'UK']);
  // Marshall Wace, London; New York: a No would be untrue of one, a Yes of the other.
  const both = ['What is your preferred location for this role?', 'checkboxes', ['London', 'New York', 'Hong Kong']];
  const visa = 'Will you require VISA sponsorship for your preferred location?';
  assert.equal(last([both, [visa, 'combobox', YN]]), 'left');
  assert.equal(
    last([both, [visa, 'textarea']]),
    'I have the right to work in the United Kingdom, and would need visa sponsorship to work in the United States.',
  );
  // …whatever the advert's own place: both were chosen. "…where this role is based" is the advert's.
  assert.equal(last([both, [visa, 'combobox', YN]], { place: 'London' }), 'left');
  const here = 'Do you have the right to work in the country where this role is based?';
  assert.equal(last([both, [here, 'combobox', YN]], { place: 'London' }), 'Yes');
  // Places you wrote in a box of your own aren't the employer's: only the ones the job is in count.
  assert.equal(last([['Preferred location(s)'], [visa, 'combobox', YN]], { place: 'London' }), 'No');
  assert.equal(alone(visa, 'combobox', YN, {}, { place: 'London; New York' }), 'left');
  assert.equal(alone(visa, 'combobox', YN, {}, { place: 'London; Edinburgh' }), 'No');
  assert.equal(alone(visa, 'combobox', YN, {}, { place: 'Austin; New York' }), 'Yes');
  const d = desc({ question: visa }, { kind: 'combobox', options: opts(...YN) });
  const read = globalThis.JTF.matcher.classify(d);
  const left = decide.field(d, read, student(), { jobContext: true, jobLocation: 'London; New York' });
  assert.deepEqual([left.action, left.why], ['leave', 'places']);
  // Headlands: which of the offices it means is in the help below.
  const help =
    'If you selected a US location: Will you now, or will you in the future, require sponsorship for employment visa status to legally work for our company in the US?';
  // Oxford Economics: one office, from a list nobody has opened, is not both of the places you prefer.
  const oxford = [
    ['What is your preferred office location?', 'combobox'],
    ['Do you currently have the right to work in the UK?', 'radio', YN],
    ['Will you now or in the future require visa sponsorship?', 'radio', YN],
  ];
  assert.deepEqual(form(oxford).slice(1), ['Yes', 'No']);
  const headlands = ['Location Preference', 'checkboxes', ['Amsterdam', 'Austin', 'Chicago', 'London', 'NYC']];
  assert.deepEqual(form([headlands, ['Sponsorship', 'combobox', YN, { describedby: help }]]), ['London; NYC', 'Yes']);
  // Tudor: one office is asked for, so one is chosen, and the answer is that one's.
  const tudor = ['New York, NY', 'Stamford, CT', 'London, United Kingdom', 'Singapore'];
  const one = ['What location are you applying for?', 'checkboxes', tudor];
  const only = [...one, { describedby: 'Choose one of our office locations.' }];
  const place = 'NYC; Stamford, Connecticut; London, Singapore';
  assert.deepEqual(form([only, [sponsor, 'combobox', YN]], { place }), ['London, United Kingdom', 'No']);
  assert.deepEqual(form([one, [sponsor, 'combobox', YN]], { place }), ['London, United Kingdom; New York, NY', 'left']);
  // "One or multiple" is as many as you like.
  const any = [...one, { describedby: 'Please select one or multiple of our office locations.' }];
  assert.deepEqual(form([any]), ['London, United Kingdom; New York, NY']);
  // Frazier Deeter: two, of the three you would work in.
  const deeter =
    'Which Frazier Deeter office locations are your top two preferences? Please select no more than two locations.';
  const three = student((p) => (p.job.locations = 'London, New York, Tampa'));
  assert.equal(
    alone(deeter, 'checkboxes', ['Atlanta', 'London', 'New York', 'Tampa'], {}, { p: three }),
    'London; New York',
  );
  // A second list of others you'd consider says nothing of the one you apply for.
  const others = ['Which other offices would you consider?', 'checkboxes', ['New York', 'Paris']];
  assert.equal(last([only, others, [sponsor, 'combobox', YN]], { place }), 'No');
});

test('Sponsorship you need now is not one you will need in time', () => {
  // Optiver.
  const optiver = [
    'I will not require sponsorship now or in the future to work in the US',
    'I currently require sponsorship to work in the US',
    'I will require sponsorship in the future to work in the US',
  ];
  const ask = (p) => alone('Sponsorship Requirements', 'combobox', optiver, {}, { place: 'Chicago, IL', p });
  assert.equal(ask(), optiver[1]);
  assert.equal(ask(student((p) => (p.personal.nationality = 'American'))), optiver[0]);
  const later = student((p) => Object.assign(p.job, { sponsorship: 'Yes', workCountries: 'United States' }));
  assert.equal(ask(later), optiver[2]);
  // …and its "If so…" is of the country those options name, though London is the office picked below.
  const why =
    'If so, please explain (visa status and expiration). If you do not require sponsorship, please type "N/A".';
  const status = (p) =>
    form(
      [
        ['Sponsorship Requirements', 'combobox', optiver],
        [why, 'text', null, { required: true }],
        ['Please select office location(s) you are open to working in', 'combobox', ['Amsterdam', 'Austin', 'London']],
      ],
      { p },
    );
  const need = 'I don’t have the right to work in the United States and would need visa sponsorship.';
  assert.deepEqual(status(), [optiver[1], need, 'London']);
  assert.equal(status(student((p) => (p.personal.nationality = 'American')))[1], 'N/A');
});

test('Where you heard of a job is never the AI’s guess, and another site’s own option never yours', () => {
  const heard = (...options) => alone('How did you hear about this opportunity at OCU Group', 'combobox', options);
  // OCU Group, Mountain Warehouse: the AI said LinkedIn.
  assert.equal(heard('LinkedIn', 'Indeed', 'Company website', 'Referral'), 'left');
  assert.equal(heard('LinkedIn', 'Indeed', 'Company website', 'Other'), 'Other');
  assert.equal(heard('LinkedIn', 'Online job site', 'Friend'), 'Online job site');
  assert.equal(heard('Job Board - LinkedIn', 'Job Board - Indeed', 'Job Board - Other'), 'Job Board - Other');
  assert.equal(heard('Job Board: Glassdoor', 'Company website'), 'left');
  const linkedin = student((p) => (p.job.referralSource = ''));
  const list = ['Job Board', 'Job Board: Indeed', 'Job Board: LinkedIn'];
  assert.equal(alone('How did you hear about us?', 'combobox', list, {}, { p: linkedin }), 'Job Board: LinkedIn');
  const kept = student((p) => (p.job.referralSource = '-'));
  assert.equal(alone('How did you hear about us?', 'combobox', list, {}, { p: kept }), 'left', '“-” leaves it to you');
});

test('GPA bands are a grade whatever the list is called, and a box headed GPA takes your class as you write it', () => {
  // Optiver.
  const bands = ['A | 3.6 to 4.0 GPA', 'B | 3.0 to 3.5 GPA', 'C | 2.0 to 3.0 GPA', 'F | Under 1.0 GPA'];
  const rating = (level, p) => alone(`${level} Academic Performance Rating (US)`, 'combobox', bands, {}, { p });
  assert.equal(rating('Undergraduate'), 'left');
  assert.equal(rating('Postgrad'), 'left');
  assert.equal(alone('Which of these best describes your results?', 'radio', ['3.5+ GPA', '3.0 - 3.49 GPA']), 'left');
  const american = student((p) => (p.education[0].gpa = '3.7/4.0'));
  assert.equal(rating('Undergraduate', american), bands[0]);
  // Tidal Partners, Waterfall, PDT, Xantium: one question, one answer.
  const boxes = ['Current GPA', 'GPA', 'What is your undergraduate GPA?', 'What is your cumulative undergraduate GPA?'];
  for (const q of boxes) {
    assert.equal(alone(q), '2:1', q);
    assert.equal(alone(q, 'number'), 'left', q);
  }
  assert.equal(alone('What is your cumulative GPA out of 4.0?'), 'left');
  // A box that takes a number says so beside it.
  for (const describedby of ['Please enter a number between 0 and 4', 'Numbers only', 'e.g. 3.75'])
    assert.equal(alone('Cumulative GPA', 'text', null, { describedby }), 'left', describedby);
  for (const describedby of ['e.g. 3.75 or 2:1', 'e.g. 2:1', 'This form takes 3 to 5 minutes'])
    assert.equal(alone('Cumulative GPA', 'text', null, { describedby }), '2:1', describedby);
});

test('Subjects and grades belong to the qualification question above them, however many boxes stand between', () => {
  // Menzies.
  const grades = ['Please list subjects and grades', 'textarea', null, { required: true }];
  const menzies = [
    ['Have you achieved at least 5 GCSEs, grades 9-4 (A*-C)?', 'radio', YN],
    grades,
    grades,
    grades,
    ['Have you achieved or predicted to achieve at least 2 A-Levels (A*-C) and one other A-Level?', 'radio', YN],
    grades,
  ];
  const A = 'Mathematics A*, Further Mathematics A*, Economics A';
  assert.deepEqual(form(menzies).slice(1), ['left', 'left', 'left', 'Yes', A]);
  // Its placement form asks both, then has two boxes, and its audit one three after the A-levels: which is whose isn't
  // said, so the results say what they are.
  const [gcse, , , , aLevel] = menzies;
  assert.deepEqual(form([gcse, aLevel, grades, grades]).slice(2), [`A-levels: ${A}`, `A-levels: ${A}`]);
  assert.deepEqual(form([gcse, grades, aLevel, grades, grades]).slice(1), ['left', 'Yes', A, `A-levels: ${A}`]);
  const gcses = student((p) =>
    p.education.push({ school: 'Highbury Grove School', degree: 'GCSEs', field: 'Mathematics, English', gpa: '9, 8' }),
  );
  assert.equal(form(menzies, { p: gcses })[1], 'Mathematics 9, English 8');
  assert.equal(form(menzies, { p: gcses })[3], 'GCSEs: Mathematics 9, English 8');
});

test('A test you never took gets the “N/A” the form asks for, and no essay', () => {
  // Lincoln International.
  const help = 'If you did not take these tests, please type "N/A".';
  const lincoln = 'Please provide your standardized test score information (ACT and/or SAT).';
  assert.equal(alone(lincoln, 'text', null, { describedby: help, required: true }), 'N/A');
  assert.equal(alone(lincoln), 'left', 'the form says nothing of N/A');
  const american = student((p) => p.education.forEach((e) => (e.location = 'Austin, TX, United States')));
  assert.equal(alone(lincoln, 'text', null, { describedby: help }, { p: american }), 'left', 'one he may have taken');
  // Weiss.
  const weiss = { describedby: 'If you are not reporting this kind of test score, please input "N/A".' };
  assert.equal(alone('Math/Quantitative Reasoning Score', 'text', null, weiss), 'N/A');
  assert.equal(alone('Reading/Verbal Reasoning Score', 'text', null, weiss), 'N/A');
  const other =
    'If you are only able to provide scores from a test not listed above, please input them here, along with the name of the test.';
  assert.equal(alone(other), 'left');
  const which = ['SAT', 'ACT', 'GRE', 'GMAT', 'None', 'Other'];
  assert.equal(alone('Which test scores will you submit?', 'combobox', which), 'None');
  const sat = student((p) => (p.job.satScore = '1520'));
  assert.equal(alone('Which test scores will you submit?', 'combobox', which, {}, { p: sat }), 'SAT');
  assert.equal(alone('Math/Quantitative Reasoning Score', 'text', null, weiss, { p: sat }), 'left', 'only the total');
});

test('A short fact nothing of yours holds, asked in an optional box, is left as it is', () => {
  // RBC, Corient, Dedalus Labs, Tidal Partners, Acturis: the AI said "Yes." or wrote an essay.
  const mine = [
    'Address Line 3',
    'Division / Dept.',
    'What’s your Myers-Briggs (MBTI) type?',
    'Who have you spoken with at Tidal?',
    'Other university attended, degree studied, and grade achieved (if applicable)',
    'Desk number',
    'T-shirt size',
    'What is your GitLab handle?',
  ];
  for (const q of mine) assert.equal(alone(q), 'left', q);
  // What your CV tells, or a view in your own words, is the AI's in the shortest box…
  const its = [
    'Clubs/Organizations',
    'Relevant coursework',
    '(Optionally) include a short description of the work you’re proudest of',
    'What excites you about this role?',
    'What is your view on the outlook for European rates?',
    'Please list any other awards or accomplishments you feel are relevant to your application.',
  ];
  for (const q of its) assert.equal(alone(q), 'AI', q);
  // …and a starred box is still asked about: the page won't go on without it.
  assert.equal(alone('Division / Dept.', 'text', null, { required: true }), 'AI');
  // With nothing else to say of it, a diversity or ID question is the AI's only once you let it answer that kind.
  for (const [q, kind] of [
    ['National Insurance number', 'identity'],
    ['Passport number', 'identity'],
    ['Signature', 'consent'],
  ]) {
    const d = desc(q);
    const read = globalThis.JTF.matcher.classify(d);
    assert.equal(decide.forAi(d, read, student(), { jobContext: true }), null, q);
    assert.ok(decide.forAi(d, read, student(), { jobContext: true }, null, null, { [kind]: true }), q);
  }
});

/** What a box to agree to gets with acknowledgements switched on: its answer, or 'left' with the reason's code. */
function agreed(question, kind, options, extra, p = student()) {
  const d = desc({ question, ...extra }, { kind, required: true, options: options ? opts(...options) : null });
  const { results } = globalThis.JTF.matcher.plan([d], p);
  const e = decide.field(d, results[0], p, { jobContext: true, today: TODAY }, { ctx: { consents: true } });
  if (e.action !== 'fill') return [results[0].type, e.action, e.why].filter(Boolean).join(' ');
  const picks = decide.picks(d, e.value);
  return picks ? picks.map((k) => (options ? options[k] : 'ticked')).join('; ') : e.value.text;
}

test('A consent whose own words are about hearing from them again is an opt-in, yours to give', () => {
  // Pinpoint (CFC, Menzies, Dains, Actica): the same label, with and without the two sentences above it.
  const allow = '(Required) Allow us to process your personal information.';
  const notice = 'You can view our privacy notice for more information.';
  const future = (what) =>
    `In order to contact you with future ${what} that you may be interested in, we need to store your personal data. If you are happy for us to do so please click the checkbox below. ${notice}`;
  const box = (sectionHelp) => agreed(allow, 'checkbox', null, { sectionHelp });
  assert.equal(box(future('jobs')), 'optIn leave');
  assert.equal(box(future('vacancies')), 'optIn leave');
  const kept =
    'Please click here if you are happy for us to keep your data so that we can contact you with any future roles';
  assert.equal(box(kept), 'optIn leave'); // Mountain Warehouse, whose next line runs on: "…Not ready to submit…?"
  assert.equal(box(`${kept} that we feel may be suitable for you Not ready to submit yet?`), 'optIn leave');
  assert.equal(box(notice), 'ticked');
  assert.equal(box('In order to process your application, we need to store your personal data.'), 'ticked');
  // Point72's "Privacy *".
  const ads =
    'By selecting “Yes” below, you consent to Point72 collecting contact information. Point72 may use and share this contact information to deliver advertisements or direct messages either directly or indirectly through third party services, including social media. I accept:';
  assert.equal(agreed('Privacy', 'combobox', YN, { describedby: ads }), 'optIn leave');
  assert.equal(agreed('Privacy', 'combobox', YN, { describedby: 'I have read the privacy notice.' }), 'Yes');
  // Bridgewater: a list with one answer.
  assert.equal(agreed('Privacy Policy', 'combobox', ['Ok']), 'Ok');
  // One tick for both is an opt-in too; a notice that says they won't write, or that another box is for that, is a notice.
  assert.equal(
    box('By ticking you agree to us processing your data and contacting you about future opportunities.'),
    'optIn leave',
  );
  assert.equal(box('We will not send you marketing messages. Please tick this box to continue.'), 'ticked');
  assert.equal(
    box('We may also contact you about future roles if you opt in below. Please tick the box to go on.'),
    'ticked',
  );
  assert.equal(
    box('If you are happy for us to process your application please click the box. We will tell you of other steps.'),
    'ticked',
  );
  const both = { sectionHelp: 'If you are happy for us to contact you about future roles, tick the second box.' };
  const pair = ['I agree to the privacy policy', 'Contact me about future job opportunities'];
  const descs = pair.map((question) => desc({ question, ...both }, { kind: 'checkbox', options: opts(question) }));
  assert.deepEqual(
    globalThis.JTF.matcher.plan(descs, student()).results.map((r) => r.type),
    ['consent', 'optIn'],
  );
  // BlockTech and Vitesse on Ashby: the sentence stands under "Data Consent".
  const consent = (describedby) => agreed('Data Consent', 'radio', ['I agree', 'No, I do not agree'], { describedby });
  const jobs = (who, long) => `Do you agree to allow ${who} to contact you about job opportunities for up to ${long}?`;
  assert.equal(consent(jobs('BlockTech', '1 year')), 'optIn leave');
  assert.equal(consent(jobs('Vitesse PSP', '2 years')), 'optIn leave');
  assert.equal(consent('Do you agree that we may contact you about this job?'), 'I agree');
});

test('What reads as a declaration and isn’t yours to make as one is named for what it is', () => {
  // Aprio: a state's notice, for the people who live there.
  const maryland = 'MARYLAND APPLICANTS ONLY: Under Maryland law, an employer may not require a lie detector test.';
  assert.equal(agreed(maryland, 'combobox', ['Acknowledge']), 'consent leave elsewhere');
  const massachusetts = 'Massachusetts residents only: It is unlawful in Massachusetts to require a lie detector test.';
  assert.equal(agreed(massachusetts, 'combobox', ['Acknowledge']), 'consent leave elsewhere');
  assert.equal(agreed('Applicants in California only: I have read the notice.', 'checkbox'), 'consent leave elsewhere');
  const there = student((p) =>
    Object.assign(p.address, { city: 'Baltimore', state: 'MD', postalCode: '21201', country: 'United States' }),
  );
  assert.equal(agreed(maryland, 'combobox', ['Acknowledge'], {}, there), 'Acknowledge');
  assert.equal(agreed('All applicants only: I acknowledge the notice.', 'combobox', ['Acknowledge']), 'Acknowledge');
  const courses = 'I confirm that I will not be enrolled in academic courses during the internship period';
  assert.equal(agreed(courses, 'combobox', ['Acknowledge']), 'consent leave');
  // Optiver, Maven: whether you have another application there is no declaration.
  const one =
    'We will only consider you for one program/location at a time. Therefore, if you are interested in multiple programs, please submit an application for your first preference only.';
  const process = (role) => [`I am NOT currently in process for ${role}`, `I am currently in process for ${role}`];
  assert.equal(agreed(one, 'combobox', process('another Optiver program')), 'job.otherApplications leave applications');
  // Akuna: which of their other dates would do.
  const akuna =
    'By applying to the August Trading Sneak Peek Program, you acknowledge you will not be considered for other Trading Sneak Peek Programs at Akuna this recruiting season. In the event that the August sessions fill with participants, please select an alternative.';
  const dates = [
    'Trading Sneak Peek Program: January 2027 (Week of January 4, 2027)',
    'Trading Sneak Peek Program: Reaching Women+ (Week of May 24, 2027)',
    'Both alternative programs work for my schedule',
    'Neither alternative program works for my schedule',
  ];
  assert.equal(agreed(akuna, 'radio', dates), 'job.alternativeDates leave dates');
  // D.A. Davidson: the receipt above the referees' own boxes.
  const receipt = agreed('I have read this', 'radio', ['I have read this'], { section: 'References' });
  assert.equal(receipt, 'I have read this');
  assert.equal(agreed('Relationship', 'radio', ['Manager', 'Mentor'], { section: 'References' }), 'referee leave');
});

test('Your course: accredited in the UK, over by the internship, in the subject a list of subjects asks for', () => {
  // Hasbro, Anthelion.
  const q = 'Are you currently enrolled in an accredited undergraduate or graduate degree program?';
  assert.equal(alone(q, 'combobox', YN), 'Yes');
  // Cloudflare: until June 2027, and free from 28 June.
  const back =
    'Are you currently enrolled in a university or program and will return to the program upon completion of internship?';
  assert.equal(alone(back, 'combobox', YN), 'No');
  assert.equal(alone(back, 'combobox', YN, {}, { p: student((p) => (p.education[0].endDate = '2028-06')) }), 'Yes');
  const said = [
    'Will you be returning to university after the internship?',
    'Will you return to your studies after your placement?',
    'Do you intend to go back to full-time education following this internship?',
    'After the internship, will you return to university?',
  ];
  for (const q of said) assert.equal(alone(q, 'radio', YN), 'No', q);
  // Oxford Economics.
  const degree = (options, p) => alone('What degree are you currently studying?', 'combobox', options, {}, { p });
  const theirs = ['Other Economics-related degree', 'Economics', 'Non-Economics degree'];
  assert.equal(degree(theirs), 'Economics');
  assert.equal(degree(['Economics & Politics', 'Non-Economics degree']), 'Economics & Politics');
  const maths = student((p) => (p.education[0].field = 'Mathematics'));
  assert.equal(degree(theirs, maths), 'Non-Economics degree');
  assert.equal(degree(['BA', 'BSc', 'MSc']), 'BSc', 'a list of levels is still the level');
  assert.equal(degree(['BSc Economics', 'BSc Mathematics']), 'BSc Economics');
});

test('“BSc” is a degree of any kind only where the option says no more than that', () => {
  const { matcher } = globalThis.JTF;
  const bsc = (...texts) => {
    const i = matcher.matchOption(opts(...texts), fields.resolve('edu.degree', student(), { index: 0 }));
    return i < 0 ? null : texts[i];
  };
  // Oxford Economics, its menu still closed when the question was read: none of these is a level, so the list is read
  // again as what the degree is in, and "Economics" is there.
  const theirs = [
    'Economics',
    'Applied / Quantitative Economics',
    'Economics combined with another subject',
    'Mathematics / Statistics / Data Science',
    'Other Economics-related degree',
    'My degree is not related to Economics or a relevant quantitative subject',
  ];
  assert.equal(bsc(...theirs), null);
  assert.equal(alone('What degree are you currently studying?', 'combobox', theirs), 'Economics');
  assert.equal(bsc('Law degree', 'Non-law degree'), null);
  assert.equal(
    alone('What degree are you currently studying?', 'combobox', ['Law degree', 'Non-law degree']),
    'Non-law degree',
  );
  // Qualifications a BSc is not, and the one it is.
  const levels = ['GCSE', 'A-level', 'College-Apprenticeship or Technical degree', 'Below degree level'];
  assert.equal(bsc(...levels), null);
  assert.equal(
    bsc(...levels, 'University-Degree/Undergrad or equivalent'),
    'University-Degree/Undergrad or equivalent',
  );
  assert.equal(bsc('Engineering Degree', 'Degree or equivalent'), 'Degree or equivalent');
  for (const any of ['Degree level or above', 'University degree', 'First degree (or higher)', 'Degree'])
    assert.equal(bsc('No degree', any), any);
});

test('Where you study is never one of another country’s regions', () => {
  // ATLAS SP, all of them American; Optiver, whose Europe is the EU.
  const atlas = ['NY Metro / New England', 'DC Metro / Pennsylvania', 'Mid-West', 'West Coast', 'South'];
  assert.equal(alone('Please select the region your college / university is located in.', 'combobox', atlas), 'left');
  const bu = student((p) => Object.assign(p.education[0], { school: 'Boston University', location: 'Boston, MA, US' }));
  assert.equal(
    alone('Please select the region your college / university is located in.', 'combobox', atlas, {}, { p: bu }),
    'AI',
  );
  for (const q of ['Region of university', 'Please select the region your university is in', 'University region'])
    assert.equal(alone(q, 'combobox', [...atlas, 'Outside the US']), 'Outside the US', q);
  const optiver = 'Where are you currently studying? Please select a region below.';
  assert.equal(alone(optiver, 'combobox', ['Europe (EU)', 'Other']), 'Other');
  assert.equal(alone(optiver, 'combobox', ['United Kingdom', 'Europe (EU)', 'Other']), 'United Kingdom');
  assert.equal(alone(optiver, 'combobox', ['Europe (EU)', 'APAC']), 'left');
});

test('Every start past your studies suits a job after a return offer', () => {
  // Optiver.
  const q =
    'If you were to receive a return offer for a full-time position at Optiver following the program, when would you be available to start? Please select all options that apply.';
  const starts = ['February 2027', 'September 2027', 'February 2028', 'July 2028'];
  assert.equal(alone(q, 'checkboxes', starts), 'September 2027; February 2028; July 2028');
  const later = student((p) => (p.education[0].endDate = '2028-06'));
  assert.equal(alone(q, 'checkboxes', starts, {}, { p: later }), 'July 2028');
});

test('Names: a "Name" beside a first name is the surname, the only "Name" is all of it, and a preferred one is short', () => {
  // Roxel, an Anglo-French firm; then with a surname box of its own.
  assert.deepEqual(form([['First name'], ['Name'], ['Email', 'email']]).slice(0, 2), ['Alex', 'Morgan']);
  assert.deepEqual(form([['Name'], ['First name'], ['Email', 'email']]).slice(0, 2), ['Morgan', 'Alex']);
  assert.deepEqual(form([['First name'], ['Last name'], ['Name']]), ['Alex', 'Morgan', 'Alex Morgan']);
  assert.deepEqual(form([['Name'], ['Preferred first name']]), ['Alex Morgan', 'Alex']);
  // Leathes Prior: the site's own placeholder is wrong.
  const only = [
    ['Name', 'text', null, { placeholder: 'First Name', name: 'Name' }],
    ['Email Address', 'email'],
  ];
  assert.equal(form(only)[0], 'Alex Morgan');
  // SMBC, beside First Name and Last Name.
  assert.equal(alone('Preferred Name'), 'Alex');
  assert.equal(alone('Preferred Full Name'), 'Alex Morgan');
  assert.equal(alone('Preferred name (if different from your full legal name)'), 'Alex');
  // Akuna. A name of yours that differs is yours to add: job forms get the legal one.
  const other =
    'Do you have a preferred name, other than the name indicated above? If yes, please indicate that name below.';
  const called = (name) => student((p) => (p.personal.preferredName = name));
  assert.equal(alone(other), 'No');
  assert.equal(alone(other, 'text', null, {}, { p: called('') }), 'No');
  assert.equal(alone(other, 'text', null, {}, { p: called('Lex') }), 'left');
  assert.equal(alone('Do you have a preferred name different from your legal name?', 'radio', YN), 'No');
});

test('A second email box gets the other address, and one that must end in .edu only such an address', () => {
  const school = 'alex.morgan.24@students.example.com';
  const p = (change) => student((x) => ((x.contact.schoolEmail = school), change && change(x)));
  const box = (question, change, extra) => alone(question, 'text', null, extra, { p: p(change) });
  // SMBC.
  assert.equal(box('College Email Address (must end in .edu)'), 'left');
  // Its other forms, where that is the only email box.
  const only = { inputType: 'email', autocomplete: 'email', autocompleteTokens: ['email'] };
  assert.equal(box('College Email Address (must end in .edu)', null, only), 'left');
  assert.equal(box('College Email Address', null, only), school);
  assert.equal(
    box('School email', null, { describedby: 'Only .edu addresses are accepted. Must end with .edu' }),
    'left',
  );
  assert.equal(box('College Email Address'), school);
  const edu = (x) => (x.contact.schoolEmail = 'am24@nyu.edu');
  assert.equal(box('College Email Address (must end in .edu)', edu), 'am24@nyu.edu');
  const uk = (x) => (x.contact.schoolEmail = 'am24@ucl.ac.uk');
  assert.equal(box('University email (must end in .ac.uk)', uk), 'am24@ucl.ac.uk');
  assert.equal(box('University email (must end in .ac.uk)', edu), 'left');
  for (const q of ['University email (.ac.uk only)', 'Student email address: must be a valid .ac.uk one'])
    assert.deepEqual([box(q, uk), box(q)], ['am24@ucl.ac.uk', 'left'], q);
  assert.equal(box('University email, e.g. jo@uni.ac.uk'), school);
  // Insight Partners, Chicago Trading Company.
  assert.equal(box('Alternative Email'), school);
  assert.equal(
    box('Alternate Email', (x) => (x.contact.alternateEmail = 'am@example.org')),
    'am@example.org',
  );
  assert.equal(
    box('Alternate Email', (x) => (x.contact.schoolEmail = x.contact.email)),
    'left',
    'never the same twice',
  );
});

test('Where you are says the country outside the US, Canada and Australia, and a hometown is not your address', () => {
  // Tower, GP Bullhound, Dedalus Labs, Aquatic.
  for (const q of [
    'Where are you currently located?',
    'Location',
    'Where are you currently based?',
    'Current Location',
  ])
    assert.equal(alone(q), 'London, United Kingdom', q);
  assert.equal(alone('City, State'), 'London, Greater London');
  assert.equal(alone('Which city are you based in?'), 'London');
  const boston = student((p) => Object.assign(p.address, { city: 'Boston', state: 'MA', country: 'United States' }));
  assert.equal(alone('Where are you currently located?', 'text', null, {}, { p: boston }), 'Boston, MA');
  // TransMarket: the three boxes of one question.
  const town = [
    ['Where is your hometown?'],
    ['State/Province/Region'],
    ['Country', 'combobox', ['Ireland', 'United Kingdom']],
  ];
  assert.deepEqual(form(town), ['left', 'left', 'left']);
  const from = (hometown) => form(town, { p: student((p) => (p.personal.hometown = hometown)) });
  assert.deepEqual(from('Dublin, Ireland')[2], 'Ireland');
  assert.deepEqual(from('Leeds, United Kingdom')[2], 'United Kingdom');
  assert.notEqual(from('Leeds, United Kingdom')[1], 'Greater London');
  // An address asked for after it is still yours.
  assert.deepEqual(form([...town, ['City'], ['Country', 'combobox', ['Ireland', 'United Kingdom']]]).slice(3), [
    'London',
    'United Kingdom',
  ]);
});

test('Links to your work are your GitHub where you have no website', () => {
  const p = student(
    (x) => (x.links = { ...x.links, github: 'https://github.com/alexmorgan', website: '', portfolio: '' }),
  );
  const box = (q) => alone(q, 'url', null, {}, { p });
  assert.equal(box('Please share links to your most relevant technical work.'), 'https://github.com/alexmorgan'); // Dedalus
  assert.equal(box('Link to your best project'), 'https://github.com/alexmorgan');
  assert.equal(box('Website'), 'left');
});

test('Intakes, cohorts and the dates of an internship go by the day you can start, or are left', () => {
  // Menzies (its list says "January intake"), then a list that hasn't one you can make.
  const menzies = 'Which intake would you be looking to join?';
  const months = ['January intake', 'September intake'];
  assert.equal(alone(menzies, 'combobox', months), 'September intake');
  const starts = (day) => student((p) => (p.job.startDate = day));
  assert.equal(alone(menzies, 'combobox', months, {}, { p: starts('2027-11-01') }), 'January intake');
  assert.equal(alone(menzies, 'combobox', ['January 2027', 'February 2027']), 'left');
  assert.equal(alone(menzies, 'combobox', ['January 2027', 'September 2027', 'January 2028']), 'September 2027');
  // Someone with a year of their degree to go can't join a graduate intake before it, but an internship they can.
  const third = student((p) => (p.education[0].endDate = '2028-06'));
  const years = ['September 2027', 'September 2028'];
  assert.equal(alone(menzies, 'combobox', years, {}, { p: third }), 'September 2028');
  assert.equal(alone(menzies, 'combobox', years, {}, { p: third, pageTitle: 'Audit Intern' }), 'September 2027');
  // Onyx, with a posting of another year.
  const onyx = 'Which cohort are you applying for? (Please check corresponding dates listed on application page)';
  const terms = ['Spring 2027', 'Summer 2027', 'Autumn 2027', 'Winter 2027'];
  assert.equal(alone(onyx, 'checkboxes', terms), 'Summer 2027');
  assert.equal(alone(onyx, 'checkboxes', terms, {}, { pageTitle: 'Summer Internship 2028' }), 'left');
  // Beltways: whether you are an intern at all isn't said.
  const beltways = ['Not applicable', 'Spring 2027', 'Summer 2027', 'Fall 2027'];
  assert.equal(alone('INTERNSHIP COHORT', 'select', beltways), 'Summer 2027');
  assert.equal(alone('Cohort', 'select', beltways), 'left');
  assert.equal(alone('Which cohort did you join?', 'select', terms), 'AI');
  // Base Power: both have begun by 28 June.
  const base = ['Spring 2027 (January 11th - April 30th, 2027)', 'Summer 2027 (May 10th - August 20th, 2027)'];
  assert.equal(alone('Work Term Availability', 'checkboxes', base), 'left');
});

test('An internship’s own dates, in words', () => {
  const weeks = (n) => student((p) => (p.job.internshipLength = n));
  // Ashton Fire.
  const dates = 'What dates are you looking to complete your internship?';
  assert.equal(alone(dates), 'From 28 June 2027');
  assert.equal(alone(dates, 'text', null, {}, { p: weeks('10 weeks') }), '28 June 2027 to 3 September 2027');
  assert.equal(alone(dates, 'text', null, {}, { p: weeks('3 months') }), '28 June 2027 to 27 September 2027');
  // Astranis: a one-line box that got the AI's paragraph.
  const end = 'When do you plan on ending your internship?';
  assert.equal(alone(end, 'text', null, { required: true }), 'left');
  assert.equal(alone(end, 'text', null, { required: true }, { p: weeks('12 weeks') }), '17 September 2027');
  // Dedalus Labs.
  assert.equal(alone('When can you work onsite in San Francisco?'), '28 June 2027');
  assert.equal(alone('When could you start working in our London office?'), '28 June 2027');
});

test('No notice is "0" in a box of weeks', () => {
  const q = 'What is your current notice period in weeks?'; // the Financial Times, whose list has "Immediately available"
  assert.equal(alone(q), '0');
  assert.equal(alone(q, 'number'), '0');
  const month = student((p) => (p.job.noticePeriod = '1 month'));
  assert.equal(alone(q, 'text', null, {}, { p: month }), '4');
  assert.equal(alone('What is your notice period?', 'text', null, {}, { p: month }), '1 month');
  assert.equal(alone('Notice period (weeks)', 'number', null, {}, { p: month }), '4');
  assert.equal(alone('Notice period (months)', 'number', null, {}, { p: month }), '1');
  assert.equal(alone('Notice period (weeks or months)', 'text', null, {}, { p: month }), '1 month');
});

test('The job you are applying for is the page’s own, never your last one', () => {
  const at = (title, q, kind = 'text', options = null, extra = {}) =>
    alone(q, kind, options, extra, { pageTitle: title });
  // Lumsden McCormick.
  const lumsden = 'Audit Intern Summer 2027 | Lumsden McCormick CPA';
  assert.equal(at(lumsden, 'Position You Are Applying For'), 'Audit Intern Summer 2027');
  assert.equal(at('Audit Trainee - Autumn 2027 - Cambridge Associates', 'Role applied for'), 'Audit Trainee');
  assert.equal(at('Job Application for Data Analyst at Acme', 'Which role are you applying for?'), 'Data Analyst');
  // A firm with a job's word in its name is no job.
  const firms = [
    'Careers | Analyst Solutions Ltd',
    'Apply | Executive Search Associates',
    'Graduate Recruitment | Acme',
  ];
  for (const title of firms)
    assert.equal(at(title, 'Role applied for', 'text', null, { required: true }), 'left', title);
  assert.equal(at('Search Engineer | Analyst Solutions Ltd', 'Role applied for'), 'Search Engineer');
  // Arctic Lake: a bare "Position" beside your own name.
  const arctic = 'Graduate Software Engineer (High Performance Systems) - Arctic Lake';
  const roles = ['FPGA Engineer', 'Software Engineer Intern', 'Graduate Software Engineer (High Performance Systems)'];
  const personal = { section: 'Personal Details' };
  assert.equal(at(arctic, 'Position', 'combobox', roles, personal), roles[2]);
  assert.equal(at(arctic, 'Position', 'combobox', roles), roles[2]);
  const job = [['Company'], ['Position'], ['Start date']].map((r) => [
    ...r,
    'text',
    null,
    { section: 'Work experience' },
  ]);
  assert.deepEqual(form(job, { pageTitle: arctic }).slice(0, 2), ['Finch & Partners', 'Summer Analyst Intern']);
  // Ensis: a page of several, whose title says none of them.
  const ensis = [
    '2028 Summer Analyst - Restructuring',
    '2028 Summer Associate - Restructuring',
    '2027 Full Time Associate',
  ];
  assert.equal(at('Careers - Ensis Partners', 'Job Applying For', 'select', ensis), 'left');
  assert.equal(
    at('Careers - Ensis Partners', 'Position you are applying for', 'text', null, { required: true }),
    'left',
  );
});

test('Societies count where the form says so, and the ones you are in are named', () => {
  // Five Rings.
  const p = student((x) => {
    x.experience = [
      { company: 'Finch & Partners', title: 'Summer Analyst Intern', startDate: '2025-07', endDate: '2025-08' },
      {
        company: 'University College London Economics Society',
        title: 'Treasurer',
        startDate: '2025-09',
        current: true,
      },
    ];
  });
  const society = p.experience[1].company;
  const latest = (help) =>
    form(
      [
        [
          'Please indicate the employer or organization of your most recent working experience.',
          'text',
          null,
          { describedby: help },
        ],
        ['Indicate the title of your most recent work experience, if applicable.'],
      ],
      { p },
    );
  const wide = 'This can include experiences with extracurricular or academic organizations.';
  assert.deepEqual(latest(wide), [society, 'Treasurer']);
  assert.deepEqual(latest(''), ['Finch & Partners', 'Summer Analyst Intern']);
  // William Blair.
  const q = 'Do you belong to any university student societies or student associations ? If yes, which one(s)?';
  assert.equal(alone(q, 'text', null, { required: true }, { p }), `Yes: ${society} (Treasurer)`);
  assert.equal(alone('Are you part of any student societies?', 'radio', YN, {}, { p }), 'Yes');
  assert.equal(alone('Are you a member of any university societies or clubs?', 'radio', YN, {}, { p }), 'Yes');
  assert.equal(
    alone('Do you belong to any student clubs or societies? Please list them.', 'textarea', null, {}, { p }),
    `Yes: ${society} (Treasurer)`,
  );
  const none = student((x) => (x.experience = []));
  assert.equal(alone(q, 'text', null, { required: true }, { p: none }), 'AI');
});

test('where the job is counts first among the places you would work, and another place is never the one before again', () => {
  // IMC, for its job in Amsterdam.
  const offices = ['Chicago', 'New York', 'London', 'Amsterdam', 'Zug', 'Sydney', 'Hong Kong'];
  const rows = [
    ['What is your preferred work location?', 'select', offices],
    ['From the cities above, are there any other IMC locations you’d consider? Select up to 2.', 'checkboxes', offices],
  ];
  assert.deepEqual(form(rows, { place: 'Amsterdam, Netherlands' }), ['Amsterdam', 'London; New York']);
  assert.deepEqual(form(rows, { place: 'London' }), ['London', 'New York']);
  assert.deepEqual(form(rows, { place: 'New York, NY' }), ['New York', 'London']);
  // In several places, or for someone who won't move: yours as they stand.
  assert.deepEqual(form(rows, { place: 'Amsterdam; Sydney' }), ['London', 'New York']);
  const stays = student((x) => (x.job.relocate = 'No'));
  assert.equal(form(rows, { place: 'Amsterdam', p: stays })[0], 'London');
  // Qube, whose list has none of the others.
  const qube = ['Aarhus', 'Dubai', 'London', 'Paris', 'Zurich'];
  const other = 'Are you open to considering other locations? If so, please specify.';
  const asked = (list) =>
    form(
      [
        ['Preferred Work Location', 'combobox', list],
        [other, 'combobox', list],
      ],
      { place: 'London' },
    );
  assert.deepEqual(asked([...qube, 'None of above']), ['London', 'None of above']);
  assert.deepEqual(asked(qube), ['London', 'left']);
});

test('a contact form that takes your CV is an application: what the enquiry is, and where the letter goes', () => {
  const who = [
    ['Name', 'text'],
    ['Email', 'email'],
  ];
  const enquiry = ['Enquiry Type', 'select', ['Please Select', 'General Enquiry', 'Job Application']];
  const cv = ['Upload your CV', 'file'];
  const letter = student((x) => (x.coverLetter = 'Dear Roxel,\n\nI would like to join you.\n\nYours sincerely,\nAlex'));
  // Engineering Power Solutions.
  assert.equal(form([...who, enquiry, cv])[2], 'Job Application');
  assert.equal(form([...who, enquiry])[2], 'AI');
  // Roxel's page: "…send us your CV and motivation letter", and one box for it.
  const asks = { p: letter, planOpts: { asksLetter: true } };
  assert.equal(form([...who, ['Message', 'textarea'], cv], asks)[2], letter.coverLetter);
  assert.equal(form([...who, ['Message', 'textarea'], cv], { p: letter })[2], 'AI');
  const own = [...who, ['Message', 'textarea'], cv, ['Cover letter', 'file']];
  assert.equal(form(own, asks)[2], 'AI');
});

test('a letter goes in whole, or without a paragraph where its box is short, never cut off in a sentence', () => {
  const paragraphs = ['One', 'Two', 'Three', 'Four', 'Thank you'].map((w) => `${w} ${'word '.repeat(60)}end.`);
  const text = ['Dear Roxel,', ...paragraphs, 'Yours sincerely,\nAlex Morgan'].join('\n\n');
  const p = student((x) => (x.coverLetter = text));
  const box = (maxLength) => {
    const d = desc('Cover letter', { kind: 'textarea', maxLength });
    return decide.page([d], p, { context: { today: TODAY, jobContext: true } })[0];
  };
  assert.equal(box(0).text, text);
  assert.equal(box(text.length).text, text);
  const short = box(text.length - 100);
  assert.deepEqual(
    short.text.split('\n\n').map((t) => t.split(' ')[0]),
    ['Dear', 'One', 'Two', 'Three', 'Thank', 'Yours'],
  );
  assert.equal(box(300).action, 'leave');
  assert.ok(!box(300).ai);
});

test('an age range is answered from your date of birth, and postgraduate study from your degrees', () => {
  // Vitesse's programme for 13 to 16 year olds.
  const q =
    'The age group for this programme is aimed at age 13-16 year olds - please confirm you are in this age range and that you have confirmation that you can attend by your school and guardian*';
  const born = (dob) => student((x) => (x.personal.dob = dob));
  assert.equal(alone(q, 'radio', YN, {}, { p: born('2005-03-14') }), 'No');
  assert.equal(alone(q, 'radio', YN, {}, { p: born('2012-03-14') }), 'left');
  // KBRA.
  const level =
    'What is you current or planned level of postgraduate study (e.g Masters degree completed, in progress or planned)';
  const states = ['Masters degree - completed', 'Masters degree - in progress', 'Masters degree - planned', 'N/A'];
  assert.equal(alone(level, 'select', states), 'N/A');
  const msc = (startDate, endDate) =>
    student((x) => x.education.unshift({ school: 'LSE', degree: 'MSc', field: 'Finance', startDate, endDate }));
  assert.equal(alone(level, 'select', states, {}, { p: msc('2026-09', '2027-09') }), states[1]);
  assert.equal(alone(level, 'select', states, {}, { p: msc('2024-09', '2025-09') }), states[0]);
  const meng = student((x) => (x.education[0].degree = 'MEng'));
  assert.equal(alone(level, 'select', states, {}, { p: meng }), 'N/A');
});

test('a box for a university the list hasn’t got is empty when it had yours, whatever your school', () => {
  // Stripe: two education entries, then the box.
  const uni = ['UCL (University College London)', 'University of Leeds'];
  const box =
    'We are always aiming to keep our school list inclusive of all institutions. If you did not see your University listed in the previous question, please let us know your school name here.';
  const entry = (list) => [
    ['School', 'combobox', list],
    ['Degree', 'combobox', ['Bachelor’s Degree', 'High School', 'Other']],
  ];
  assert.equal(last([...entry(uni), ...entry(uni), [box]]), 'left');
});

test('People you know there are never the AI’s to name or deny', () => {
  // SMBC, D.A. Davidson, Graham (about its auditors, which "no relatives at the employer" says nothing of).
  const asked = [
    'Do you know anybody who works for SMBC?',
    'Please list all employees of D.A. Davidson Companies with whom you are acquainted, and indicate whether you are related',
    'Do you have an immediate family member or domestic partner employed by Ernst & Young, that, to your knowledge, engages in business activities with Graham? If yes, briefly provide details (i.e., family member name, relationship, role).',
    'Are you acquainted with any current employees?',
    'Does a relative of yours work for our auditors, KPMG?',
    'Do you know any of our employees? If so please name them',
    'Do you have any friends or relatives at Acme?',
    'Do you have any friends or family who work here?',
    'Names of any friends or relatives at Acme',
    // William Blair, Bridgewater.
    'Please indicate if you have networked with anyone at William Blair.',
    'Are you, a relative*, partner, or member of your household: (a) currently employed by, having prior employment history with, and/or having any past or present affiliation** with an: asset management firm, institutional investor, a broker or dealer in a trading or sales capacity, or (b) a senior political leader?',
  ];
  for (const q of asked) {
    assert.equal(alone(q, 'textarea', null, { required: true }), 'left', q);
    assert.equal(alone(q, 'radio', YN, { required: true }), 'left', q);
  }
  const theirs = 'Are any of your family members employed by Graham?';
  assert.equal(alone(theirs, 'radio', YN), 'No');
  assert.equal(alone('Do you have any relatives at Boston Consulting Group?', 'radio', YN), 'No');
  assert.equal(alone('Do you have any relatives who are employed by the firm?', 'radio', YN), 'No');
  for (const q of ['Do you have any family in the UK?', 'Do you have family here in London?'])
    assert.equal(alone(q, 'radio', YN), 'AI', q);
  // …and whose name the box after it is for.
  const asks = ['Do you have any relatives at Acme?', 'radio', YN];
  const name = ['If applicable, please enter their name', 'text'];
  assert.deepEqual(form([asks, name]), ['No', 'left']);
  const brother = student((p) => Object.assign(p.compliance, { relatives: 'Yes', relativesDetails: 'Sam Morgan' }));
  assert.deepEqual(form([asks, name], { p: brother }), ['Yes', 'Sam Morgan']);
  // William Blair: which of the two he is, a Yes doesn't say.
  const blair = [
    'Are you related to a William Blair employee or client?',
    'combobox',
    ['Employee', 'Client', 'Not Related'],
  ];
  const who = ['If applicable, please enter employee or client name.', 'text'];
  assert.equal(form([blair, who], { p: brother })[1], 'Sam Morgan');
  assert.deepEqual(form([blair, who]), ['Not Related', 'left']);
  const blank = student((p) => (p.compliance.relatives = ''));
  assert.equal(alone(theirs, 'radio', YN, {}, { p: blank }), 'left');
  const d = desc({ question: theirs }, { kind: 'radio', options: opts(...YN) });
  const read = globalThis.JTF.matcher.classify(d);
  assert.equal(decide.field(d, read, blank, { jobContext: true }).why, 'missing', 'a run says to add it in Settings');
  assert.equal(decide.forAi(d, read, blank, { jobContext: true }, null, null, { legal: true }), null);
});

test('Adjustments asked for after the firm’s own statement', () => {
  // Thackray Williams.
  const q =
    '11. Thackray Williams LLP is an equal opportunities employer and is committed to providing an inclusive and accessible hiring process for all applicants. If you have a disability, a medical condition or individual need that you require any support or adjustments with during the hiring process, please let us know.';
  const box = (adjustments) =>
    alone(q, 'text', null, { required: true }, { p: student((p) => (p.job.adjustments = adjustments)) });
  assert.equal(box('No'), 'No');
  assert.equal(box('Extra time in written tests'), 'Extra time in written tests');
  assert.equal(box('Yes'), 'left', 'it asks what they are');
});

test('Offices, desks and pay in the places you gave', () => {
  const at = (change) => ({ p: student(change), place: 'Chicago, IL' });
  // Weiss.
  assert.equal(
    alone('Where would you be interested in working long-term?', 'text', null, {}, at()),
    'London, New York',
  );
  // Chicago Trading.
  const scale =
    'On a scale from 0 to 100, how strongly do you prefer one location over the other? Please select a number that best matches your preference';
  const steps = [
    '0: I am only interested in Chicago',
    '25: I prefer Chicago, but am willing to work in New York',
    '50: I have no preference between Chicago and New York',
    '75: I prefer New York, but am willing to work in Chicago',
    '100: I am only interested in New York',
  ];
  assert.equal(alone('Do you prefer one location over the other?', 'radio', YN), 'AI', 'a yes or no has no steps');
  const pick = (locations, relocate) =>
    alone(
      scale,
      'combobox',
      steps,
      { required: true },
      at((p) => Object.assign(p.job, { locations, relocate })),
    );
  assert.equal(pick('London, New York', 'Yes'), steps[3]);
  assert.equal(pick('London, New York', 'No'), steps[4]);
  assert.equal(pick('Chicago, New York', 'No'), steps[1]);
  assert.equal(pick('London', 'Yes'), 'left');
  // MNI, misread as your county.
  const desk =
    'Regional Desk Preference We operate across three core desks - Asia, Europe, & the Americas - and your working hours will shift to match that region’s timezone.';
  const desks = ['APAC (e.g. 6am-3pm)', 'Europe (e.g. 7am-4pm)', 'Americas (e.g. 11am-8pm)'];
  assert.equal(alone(desk, 'combobox', desks), desks[1]);
  const typed = (q, kind, options) =>
    globalThis.JTF.matcher.classify(desc({ question: q }, { kind, options: options ? opts(...options) : null }))?.type;
  assert.equal(typed('Desk preference', 'select', ['Equities', 'Rates', 'FX']), undefined);
  assert.equal(typed('Where would you prefer to work: the office, home or hybrid?', 'text'), undefined);
  const us = student((p) => (p.job.locations = 'New York, London'));
  assert.equal(alone('Preferred desk', 'combobox', desks, {}, { p: us }), desks[2]);
  // The Financial Times.
  const money = 'Please select the currency of your salary expectations. If not listed, please select Other Currency.';
  const list = ['AUD ($)', 'CAD ($)', 'CHF (CHF)', 'EUR (€)', 'GBP (£)', 'USD ($)', 'Other Currency'];
  const currency = (place, salary = '') =>
    alone(money, 'combobox', list, {}, { place, p: student((p) => (p.job.salary = salary)) });
  assert.equal(currency('London'), 'GBP (£)');
  assert.equal(currency('New York'), 'USD ($)');
  assert.equal(currency('Stockholm, Sweden'), 'Other Currency');
  assert.equal(currency('New York', '£40,000'), 'GBP (£)', 'yours is written in pounds');
  assert.equal(alone('Salary currency', 'select', ['US Dollar', 'British Pound', 'Euro']), 'British Pound');
});

test('A journey nobody can work out is yours to say', () => {
  // Cirrus Logic: the AI said London is within commuting distance.
  const q = 'Are you based within commutable distance of the work location listed in the job posting?';
  const says = [
    'Yes, I am located within a commutable distance to this office',
    'No, I am not located within a commutable distance to this office',
  ];
  const follow = [
    'If you answered no the above question, are you willing to relocate to a commutable distance of this office?',
    'combobox',
    ['Yes, I am willing to relocate to a commutable distance of this office.', 'No, I am not willing to relocate.'],
  ];
  const both = (place) => form([[q, 'combobox', says], follow], { place });
  assert.deepEqual(both('Edinburgh, Scotland'), [says[1], follow[2][0]]);
  assert.deepEqual(both('Edinburgh, Scotland; Newbury, England'), ['left', 'left']);
});

test('“If applicable” with a subject of its own is no follow-up, and a heading that is the question is no section', () => {
  const box = (q, kind = 'text') => [q, kind, null, { section: 'Apply for this job' }];
  // Xantium on Greenhouse: "applicable" in both is all they share.
  const p = student((s) => Object.assign(s.job, { relocate: 'No', noticePeriod: '1 month', nonCompete: 'Yes: 3 months' })); // prettier-ignore
  const relocate = ['If applicable, are you willing to relocate?', 'combobox', ['Yes', 'No', 'N/A']];
  const xantium =
    'If applicable, please share any Notice Period, Garden Leave, and/or Non-Compete lengths that you may have with your current employer.';
  assert.deepEqual(form([relocate, box(xantium)], { p }), ['No', 'Yes: 3 months. Notice period: 1 month']);
  assert.deepEqual(form([relocate, box('If applicable, please provide details of your notice period')], { p }), [
    'No',
    '1 month',
  ]);
  // The list's own details still hang on it, and so does what speaks of what it asked (William Blair).
  assert.deepEqual(form([relocate, box('If applicable, please provide details')], { p }), ['No', 'left']);
  const related = ['Are you related to a William Blair employee or client?', 'combobox', ['Employee', 'Client', 'Not Related']]; // prettier-ignore
  assert.deepEqual(form([related, box('If applicable, please enter employee or client name.')]), [
    'Not Related',
    'left',
  ]);
  // A form that asks in headings: each question is its own "section".
  const asked = (q, kind, options) => [q, kind, options, { section: q }];
  const visa = asked('Will you now, or in the future, require visa sponsorship?', 'combobox', YN);
  const usa = { place: 'New York, NY' };
  const need = 'I don’t have the right to work in the United States and would need visa sponsorship.';
  assert.deepEqual(form([visa, asked('If yes, please explain', 'text', null)], usa), ['Yes', need]);
});

test('A degree of any kind is told however a list words it, and one under way from one completed', () => {
  const { matcher } = globalThis.JTF;
  const pick = (type, p, ...texts) => {
    const i = matcher.matchOption(
      opts(...texts),
      fields.resolve(type, p, { index: 0, today: new Date('2026-12-21'), question: '', kind: 'select' }),
    );
    return i < 0 ? null : texts[i];
  };
  const holder = (degree, endDate) =>
    student((p) => (p.education = [{ school: 'University of Leeds', degree, field: 'Physics', startDate: '2022-09', endDate }])); // prettier-ignore
  const bsc = holder('BSc', '2025-06');
  for (const list of [
    ['A-levels (Level 3)', 'Degree (Level 6)', 'Masters (Level 7)'],
    ['Leaving Certificate', 'Primary Degree', 'Masters Degree'],
    ['GCSEs', 'Degree / Professional Qualification', 'None'],
    ['Not degree qualified', 'Degree qualified'],
    ['No degree', 'Degree in any subject'],
    ['Graduate degree', 'Undergraduate degree'],
    ['Higher Degree', 'First Degree'],
    ['Foundation Degree', 'Honours Degree'],
  ])
    assert.equal(pick('edu.degree', bsc, ...list), list[1]);
  assert.equal(
    pick('edu.degree', holder('MSc', '2025-06'), 'Undergraduate degree', 'Graduate degree'),
    'Graduate degree',
  );
  assert.equal(pick('edu.degree', holder('MSc', '2025-06'), 'First Degree', 'Higher Degree'), 'Higher Degree');
  // Which of two: by when yours ends, and neither where that isn't said.
  for (const [going, done] of [
    ['Working towards a degree', 'Completed a degree'],
    ['I am in my final year of a degree', 'I have completed my degree'],
  ]) {
    assert.equal(pick('edu.degree', bsc, going, done, 'No degree'), done);
    assert.equal(pick('edu.degree', holder('BSc', '2028-06'), going, done, 'No degree'), going);
    assert.equal(pick('edu.degree', holder('BSc', ''), going, done, 'No degree'), null);
  }
  // No degree of yours, and none said of anyone else's (CFC, Five Rings).
  for (const other of [
    'Neither parent completed a University degree',
    'I have committed to another degree after my current program',
    'Degree Apprenticeship',
    'Economics degree',
  ])
    assert.equal(pick('edu.degree', bsc, 'High school', other), null, other);
});

test('Whether you need a visa, and another exam’s score, are not what Bridgewater’s questions ask', () => {
  const usa = { place: 'New York, NY' };
  // The visas are only examples of what you would need.
  for (const q of [
    'Do you require work authorization such as an H-1B, TN (Canada and Mexico) or E-3 (Australia) visa to work in the US?',
    'Will you require immigration support (for example H-1B, TN – Canada/Mexico, E-3 – Australia) to work in the United States?',
  ])
    assert.equal(alone(q, 'combobox', YN, {}, usa), 'Yes', q);
  assert.equal(
    alone('Are you eligible for a TN (Canada/Mexico), E-3 (Australia) or H-1B1 (Chile/Singapore) visa?', 'combobox', YN, {}, usa), // prettier-ignore
    'No',
  );
  // Britain has a treaty of its own with the United States (E-1, E-2): never No by the few a question names.
  for (const some of ['e.g., TN (Canada), E-3 (Australia)', 'i.e., E-2, E-3 (Australia), TN (Canada)'])
    assert.equal(
      alone(`Are you eligible for any visa based on a treaty between your home country and the United States (${some})?`, 'combobox', YN, {}, usa), // prettier-ignore
      'left',
      some,
    );

  // What each list says you didn't take is another test than Bridgewater's.
  const classes = ['First', '2:1', '2:2', 'I have not taken my final exams'];
  assert.equal(alone('What is your overall score?', 'combobox', classes), '2:1');
  assert.equal(alone('Reading score', 'combobox', ['7', '8', '9', 'I did not take IELTS']), 'AI');
  assert.equal(
    alone('Please select one standardised test you have taken', 'combobox', ['TOEFL', 'IELTS', 'PTE', 'None']),
    'AI',
  );

  // DRW's "if applicable" is about a visa you may not have; these ask first whether you need one, or may work there.
  const expiry = 'Please include visa status and expiration if applicable.';
  assert.equal(alone(`Are you authorized to work in the US? ${expiry}`, 'text', null, {}, usa), 'No');
  assert.equal(alone('Do you require a visa? If so, please state visa type and expiry date', 'text', null, {}, usa), 'Yes'); // prettier-ignore
  assert.match(
    alone('What is your current visa status and expiration date?', 'text', null, {}, usa),
    /would need visa/,
  );
  // Pinterest's box stays empty for someone who needs no support; a list has its "No", or its "None".
  const london = { place: 'London, UK' };
  assert.equal(
    alone('If you require sponsorship to work in the UK, please select Yes', 'select', YN, {}, london),
    'No',
  );
  assert.equal(
    alone('If you will require visa sponsorship, please indicate the type', 'select', ['Skilled Worker', 'Graduate', 'None'], {}, london), // prettier-ignore
    'None',
  );
});

test('A box that says you don’t is never ticked by a Yes', () => {
  const box = (text, opts) => alone(text, 'checkbox', [text], {}, opts);
  const usa = { place: 'New York, NY' };
  for (const no of [
    'I confirm that I do not require visa sponsorship now or in the future.',
    'I do not require sponsorship',
  ])
    assert.equal(box(no, usa), 'left', no);
  assert.equal(box('I require visa sponsorship', usa), 'I require visa sponsorship');
  // Cleveland Research Company's says what its Yes does.
  const robot = desc({ label: 'I’m not a robot' }, { kind: 'checkbox', options: opts('I’m not a robot') });
  assert.deepEqual(decide.picks(robot, fields.val('Yes')), [0]);
  assert.equal(box('I do not have the right to work in the UK', { place: 'London, UK' }), 'left');
  assert.equal(
    box('I have the right to work in the UK', { place: 'London, UK' }),
    'I have the right to work in the UK',
  );
});

test('A plain “Citizen” is of the country the job is in', () => {
  const list = ['Citizen', 'Permanent resident', 'Visa holder'];
  assert.equal(alone('Immigration status', 'select', list, {}, { place: 'London, UK' }), 'Citizen');
  assert.equal(alone('Immigration status', 'select', list, {}, { place: 'New York, NY' }), 'left');
});

test('Test scores by percentile, visas by treaty and the status of a US person: what your profile settles', () => {
  const usa = { place: 'New York, NY' };
  // Bridgewater: the test, then each score by percentile, for someone schooled in the UK with no score given.
  const bands = [
    '>97th Percentile',
    '95th to 97th Percentile',
    '1st to 49th Percentile',
    'Did not take any of these tests',
  ];
  const test =
    'Please select one standardized test you have taken and would like to report. (If other, please specify type of test on the next question)';
  const scores = ['What was your Composite Score?', 'Math/Quant Score', 'Verbal/Critical Reasoning Score'];
  assert.deepEqual(
    form(
      [
        [test, 'combobox', ['SAT', 'ACT', 'GMAT', 'GRE', 'None of the above']],
        ...scores.map((q) => [q, 'combobox', bands]),
      ],
      usa,
    ),
    ['None of the above', ...scores.map(() => 'Did not take any of these tests')],
  );
  // The words alone say no test: a school's own grade, a game's.
  assert.equal(alone('Math score', 'combobox', ['A', 'B', 'C']), 'AI');
  const taken = student((p) => (p.job.satScore = '1520'));
  assert.equal(alone(test, 'combobox', ['SAT', 'ACT', 'None of the above'], {}, { p: taken }), 'SAT');
  assert.notEqual(alone(scores[0], 'combobox', bands, {}, { p: taken }), 'Did not take any of these tests');

  // Bridgewater: three visas, and the five countries they are for.
  const treaty =
    'Are you eligible for any visa classification based on an agreement between your home country and the United States (i.e., E-3 (Australia), TN (Canada and Mexico) or H-1B1 (Chile and Singapore) visas)';
  const from = (nationality) => ({ ...usa, p: student((p) => Object.assign(p.personal, { nationality })) });
  assert.equal(alone(`${treaty} If yes, please explain, if no, write N/A.`, 'textarea', null, {}, usa), 'N/A');
  assert.equal(alone(treaty, 'combobox', YN, {}, usa), 'No');
  for (const nationality of ['Australian', 'British, Canadian', 'Mexican', 'Singaporean', ''])
    assert.equal(alone(treaty, 'combobox', YN, {}, from(nationality)), nationality ? 'left' : 'AI', nationality);
  // One that names no visa may mean another treaty (the UK's own E-1 and E-2).
  const unnamed = 'Are you eligible for a visa under a treaty between your home country and the United States?';
  assert.equal(alone(unnamed, 'combobox', YN, {}, usa), 'left');

  // DRW: a visa he hasn't got has no status and no expiry, and the box above it said so already.
  const drw = 'Please provide visa status and expiration if applicable.';
  assert.equal(alone(drw, 'text', null, {}, usa), 'left');
  assert.equal(alone(drw, 'text', null, {}, { place: 'London' }), 'left');
  assert.equal(alone(drw, 'text', null, { required: true }, usa), 'N/A');
  const there = student((p) => (p.job.workCountries = 'United Kingdom, United States'));
  assert.equal(alone(drw, 'text', null, {}, { ...usa, p: there }), 'AI', 'on some visa there: only you know which');
  // Pinterest, in Dublin: what support you need, of someone who needs none.
  const sponsor = ['Will you require sponsorship to work in the country this role is in?', 'combobox', YN];
  const support =
    'If you do require employee sponsorship or assistance for work authorization, please list the type of support you may require.';
  assert.deepEqual(form([sponsor, [support]], { place: 'Dublin, Ireland' }), ['No', 'left']);
  assert.match(last([sponsor, [support]], usa), /would need visa sponsorship/);
  assert.match(last([sponsor, [support, 'text', null, { required: true }]], { place: 'London' }), /do not need/);

  // General Matter: none of the three is true of him, so it is his to say, not the AI's; an American's is there.
  const person = ['US Citizen', 'Lawful Permanent Resident', 'Qualifying Asylee'];
  const controlled =
    'This job requires access to export-controlled information, a condition of which, absent certain exceptions, is US person status. Please confirm whether you are a (1) US Citizen, (2) Lawful Permanent Resident, or (3) Qualifying Asylee.';
  assert.equal(alone(controlled, 'radio', person, { required: true }, usa), 'left');
  assert.equal(alone(controlled, 'radio', [...person, 'None of the above'], {}, usa), 'None of the above');
  assert.equal(alone(controlled, 'radio', person, {}, from('American')), 'US Citizen');
  assert.equal(alone(controlled, 'radio', person, {}, { ...usa, p: there }), 'left');
});

test('A second address, and how pay is counted, are read for what they are', () => {
  // Insight Partners: the help says the label again.
  const help = { describedby: 'Please provide an alternative email address' };
  const { results } = globalThis.JTF.matcher.plan(
    [
      desc({ question: 'Alternative Email', ...help }, { kind: 'text' }),
      desc({ question: 'Secondary email address', describedby: 'please include a secondary email address' }, { kind: 'textarea' }), // prettier-ignore
      desc(
        { question: 'Alternative phone', describedby: 'Please provide an alternative phone number' },
        { kind: 'text' },
      ),
    ],
    student(),
  );
  assert.deepEqual(
    results.map((r) => r.type),
    ['email.alternate', 'contact.other', 'contact.other'],
  );
  // Advantage Capital: beside two amounts left for you, and never the AI's either.
  for (const q of [
    'Desired Salary Type',
    'Pay Frequency',
    'Salary Expectation Period',
    'What is your desired pay rate type?',
    'Expected pay basis (hourly / annual)',
  ])
    assert.equal(alone(q, 'select', ['Hourly', 'Salary', 'Commission']), 'left', q);
  assert.equal(alone('Employment type', 'select', ['Permanent', 'Contract', 'Apprenticeship']), 'AI');
});

test('No notice to give is no promise to start now, where your start date is months away', () => {
  const soon = student((p) => (p.job.startDate = '2027-01-11'));
  const undated = student((p) => (p.job.startDate = ''));
  const month = student((p) => (p.job.noticePeriod = '1 month'));
  const now = student((p) => (p.job.noticePeriod = 'Immediately available'));
  const at = (q, options, p, kind = 'combobox') => alone(q, kind, options, { required: true }, p && { p });
  // The Financial Times and Mountain Warehouse: the list's only answer for no notice says he is free today.
  const weeks = ['What is your current notice period in weeks?', ['Immediately available', '1', '2', '13+']];
  const warehouse = ['What is your current Notice Period?', ['Immediately available', '1 week', '1 month', '3 months']];
  for (const [q, options] of [weeks, warehouse]) {
    assert.equal(at(q, options), 'left', q);
    assert.equal(at(q, options, soon), 'Immediately available', q);
    assert.equal(at(q, options, undated), 'Immediately available', q);
    assert.equal(at(q, options, now), 'Immediately available', 'your own words');
  }
  // A list nobody has opened yet is told what not to pick there.
  const { fields, matcher } = globalThis.JTF;
  const closed = { kind: 'combobox', question: 'what is your current notice period', today: TODAY };
  const said = fields.resolve('job.noticePeriod', student(), closed);
  assert.equal(matcher.matchOption(opts('Immediately available', '1 week', '1 month'), said), -1);
  assert.equal(at(warehouse[0], warehouse[1], month), '1 month');
  // A list that has a word for none keeps it.
  assert.equal(at('Notice period', ['None', 'Immediately available', '1 month']), 'None');
  assert.equal(at('Notice period', ['Available immediately', '< 1 month', '1-3 months']), '< 1 month');
  // William Blair's, which asks for more than the notice.
  const blair =
    'Do you have a notice period with your current employer or other restrictions on your availability to start?';
  assert.equal(at(blair, YN), 'left');
  assert.equal(at(blair, YN, soon), 'No');
  assert.equal(at(blair, YN, month), 'AI');
  assert.equal(at('Do you have a notice period?', YN), 'No');
  const why = 'If yes, please outline notice period details or restrictions on your availability to start.';
  assert.equal(last([[blair, 'combobox', YN, { required: true }], [why]]), 'left');
  assert.equal(
    at('Please give your notice period or other restrictions on your availability to start', null, undefined, 'text'),
    'left',
  );
  // The same lists in German and French: "Keine" and "Aucun" are none, "Sofort verfügbar" is today.
  const german = ['Sofort verfügbar', '1 Monat', '3 Monate'];
  assert.equal(at('Kündigungsfrist', german), 'left');
  assert.equal(at('Kündigungsfrist', german, soon), 'Sofort verfügbar');
  assert.equal(at('Kündigungsfrist', ['Keine', ...german]), 'Keine');
  assert.equal(at('Préavis', ['Disponible immédiatement', '1 mois', '3 mois']), 'left');
  assert.equal(at('Préavis', ['Disponible immédiatement', 'Aucun', '1 mois']), 'Aucun');
  // A list with neither says nothing untrue: the AI may read it.
  assert.equal(at('Notice period', ['Student, no job to leave', '1 month']), 'AI');
});

test('A second or later choice of office is yours, and one job in two towns is not one of them', () => {
  // Ashton Fire (BambooHR), Qube and Point72: the profile's second place is none of theirs.
  const ashton = ['London', 'Birmingham', 'Manchester', 'Edinburgh', 'Glasgow', 'Ireland (Buncrana)'];
  assert.equal(
    last([
      ['Please indicate your first choice office location', 'radio', ashton],
      ['Please indicate your second choice office location', 'radio', ashton],
    ]),
    'left',
  );
  assert.equal(alone('Third choice office location', 'combobox', []), 'left');
  // Cirrus Logic: the job is in both, and which he would rather is his to say, unless he need not.
  const q = 'Please select your preferred location.';
  const both = { place: 'Edinburgh, Scotland; Newbury, England' };
  assert.equal(alone(q, 'combobox', ['Edinburgh, Scotland', 'Newbury, England'], {}, both), 'left');
  assert.equal(alone(q, 'combobox', ['Edinburgh', 'Newbury', 'Either of the above'], {}, both), 'Either of the above');
  assert.equal(alone(q, 'combobox', ['Edinburgh', 'Newbury'], {}, { place: 'Edinburgh, Scotland' }), 'Edinburgh');
  // A job in New York is not in York too.
  const leeds = student((p) => (p.job.locations = 'Leeds'));
  const york = { place: 'New York, NY', p: leeds };
  assert.equal(alone(q, 'combobox', ['York', 'New York', 'Leeds'], {}, york), 'New York');
  // Marshall Wace, whose list of all you would consider comes before it.
  const which =
    'If you selected more than one location that you would consider, which is your preferred location? (You do not need to answer this question if you only selected one previously)';
  assert.equal(alone(which, 'combobox', ['London', 'New York']), 'London');
});

test('Open to other locations means other than the one chosen before it, not than a second choice', () => {
  // Qube RT, its boxes in their order.
  const offices = ['Paris', 'London', 'Zurich', 'Dubai', 'Geneva', 'Amsterdam', 'Wroclaw'];
  const others = ['Dubai', 'Geneva', 'Hong Kong', 'London', 'Paris', 'Singapore', 'None of above'];
  const got = form([
    ['First Preferred Location', 'combobox', offices, { required: true }],
    ['Second Preferred Location', 'combobox', offices],
    ['How did you hear about QRT?', 'combobox', ['LinkedIn', 'QRT careers website', 'Other'], { required: true }],
    ['Are you open to considering other locations?', 'checkboxes', others, { required: true }],
  ]);
  assert.deepEqual(got, ['London', 'left', 'Other', 'None of above']);
});

test('A question about their event gets N/A where the list before it says you came another way', () => {
  // Qube RT: "Word of mouth on campus" and "Previous QRT event or programme" share a word with it, and are no such event.
  const sources = [
    ...['Word of mouth on campus', 'I attended a QRT campus event', 'University careers service / careers fair'],
    ...['University society or student group', 'QRT employee referral / recommendation', 'Friend or colleague'],
    ...['LinkedIn', 'QRT careers website', 'Online job board', 'Online search', 'Social media'],
    ...['Previous QRT event or programme', 'Other'],
  ];
  const event =
    'Which QRT campus event did you attend? Please specify which university and the name of the event. Please enter N/A if not applicable.';
  assert.equal(
    last([
      ['How did you hear about QRT?', 'combobox', sources, { required: true }],
      [event, 'textarea', null, { required: true }],
    ]),
    'N/A',
  );
  // Asked of you, whatever you picked: your university, and what you have been to.
  const after = (q, options) => last([['How did you hear about us?', 'combobox', options], [q]]);
  const attended = ['LinkedIn', 'I attended a university event', 'Other'];
  const uni = 'Which university did you attend? Please enter N/A if not applicable';
  assert.equal(after(uni, attended), 'University College London');
  assert.equal(after('Which university event did you attend? Please enter N/A if not applicable', attended), 'N/A');
  const company = ['LinkedIn', 'Attended a company event', 'Company website', 'Other'];
  assert.equal(after('Which company events have you attended in the last year?', company), 'AI');
});

test('Another university, where you have one, is yours to add', () => {
  const q = 'Other university attended, degree studied, and grade achieved (if applicable)'; // Acturis, a tall box
  assert.equal(alone(q, 'textarea'), 'left');
  const two = student((p) =>
    p.education.push({ school: 'University of Leeds', degree: 'MSc', field: 'Finance', location: 'Leeds, UK' }),
  );
  assert.equal(alone(q, 'textarea', null, {}, { p: two }), 'AI');
  // What a CV tells is still the AI's to say.
  assert.equal(alone('Previous internships (if applicable)', 'textarea'), 'AI');
});

test('A licence held with a regulator is a legal question, one to drive or for software is not', () => {
  const YES_NO = ['radio', YN, { required: true }];
  const legal = [
    // William Blair, D.A. Davidson, Chicago Trading Company.
    'Have you ever maintained any licenses or registrations (e.g. Series 7, Series 63)? This excludes CPA/CFA. Please answer even if your licenses have expired/lapsed.',
    'Have you ever been licensed in the insurance or securities industry?',
    'If "Yes" to above, are you actively maintaining any security licenses?',
    'Are you a licensed insurance agent?',
    'Do you hold a Series 3 license?',
    'Are you registered with the SRA?',
  ];
  for (const q of legal) {
    assert.equal(globalThis.JTF.sensitive.category({ question: q }), 'legal', q);
    assert.equal(alone(q, ...YES_NO), 'left', q);
  }
  for (const q of [
    'Do you have a driving licence or registration document?',
    'Do you manage software licences and registrations?',
    'Have you worked with time series 7 days apart?',
    'Have you worked in the insurance or securities industry?',
    'Please list and certifications or licenses you have earned.', // Battery
  ])
    assert.equal(globalThis.JTF.sensitive.category({ question: q }), null, q);
});

test('A phone box marked national takes your whole number where nothing carries the code', () => {
  const national = (question) => desc({ question, label: question }, { kind: 'text', autocomplete: 'tel-national' });
  const code = (options) => desc({ question: 'Country Phone Code' }, { kind: 'select', options });
  const got = (...descs) =>
    decide.page(descs, student(), { context: { today: TODAY } }).map((e) => (e.action === 'fill' ? e.text : 'left'));
  const type = desc({ question: 'Phone Type' }, { kind: 'select', options: opts('Home Phone', 'Cell/Mobile') });
  assert.equal(got(national('Phone'), type)[0], '+44 7700 900123'); // Molson Coors
  assert.equal(got(code(opts('France (+33)', 'United Kingdom (+44)')), national('Phone number'))[1], '7700 900123');
  // Corient's two, each with its "Country dialing code": the one number is the mobile's.
  const dial = () => desc({ aria: 'Country dialing code' }, { kind: 'combobox', options: null });
  const two = got(dial(), national('Home Phone Number'), dial(), national('Mobile Phone Number'));
  assert.deepEqual(two, ['left', 'left', '+44', '7700 900123']);
  // One code box for both numbers is the mobile's.
  const shared = got(dial(), national('Home Phone Number'), national('Mobile Phone Number'));
  assert.deepEqual(shared, ['+44', 'left', '7700 900123']);
  // Asked for without its code, or with the code two boxes away.
  assert.equal(got(national('Phone number (without country code)'))[0], '7700 900123');
  assert.equal(got(national('Mobile (excluding +44)'))[0], '7700 900123');
  assert.equal(got(national('Telefonnummer (ohne Ländervorwahl)'))[0], '7700 900123');
  assert.equal(got(national('Phone no. 2'))[0], '+44 7700 900123', 'a second number, not one without its code');
  const extension = desc({ question: 'Phone extension' }, { kind: 'text' });
  assert.equal(
    got(code(opts('France (+33)', 'United Kingdom (+44)')), extension, type, national('Phone'))[3],
    '7700 900123',
  );
});

test('What the page says of the job answers where it is, which it is and which season it is for', () => {
  // Eurazeo's title is the only place its form names.
  const nation = 'Do you have the nationality of the country in which the role will be performed?';
  const titled = (title) => alone(nation, 'radio', YN, { required: true }, { pageTitle: title });
  assert.equal(titled('Apply for INTERNSHIP – INFRASTRUCTURE – LONDON – S2 2026 | Application'), 'Yes');
  assert.equal(titled('Internship – Private Equity – Paris | Application'), 'No');
  for (const title of [
    'Associate | Boston Consulting Group',
    'Analyst - Paris or London',
    'Register - Bank of England',
  ])
    assert.notEqual(titled(title), 'No', title);
  assert.notEqual(titled('Register - Royal Bank of Canada'), 'No');
  // "HR" is no Croatia, "IT" no Italy, and a firm can be called what a city is.
  const right = 'Do you have the right to work in the country where this role is based?';
  const may = (title, url) => alone(right, 'radio', YN, { required: true }, { planOpts: { title, url } });
  for (const team of ['HR', 'IT', 'AI', 'QA', 'PR', 'PM']) assert.equal(may(`Internship – ${team}`), 'Yes', team);
  assert.equal(may('Summer Internship 2027 | Zurich', 'https://careers.zurich.example/job/12'), 'Yes');
  assert.equal(may('Summer Internship 2027 | Phoenix', 'https://jobs.lever.co/phoenixgroup/12'), 'Yes');
  assert.equal(may('Zurich | Intern', 'https://boards.greenhouse.io/embed/job_app?for=zurich&token=1'), 'Yes');
  assert.equal(may('Summer Internship 2027 | Zurich', 'https://jobs.lever.co/acme/internship-zurich'), 'No');
  assert.equal(may('Summer Internship | Zurich', 'https://acme.example/summer-internship-zurich'), 'No');
  assert.equal(may('Internship – US'), 'No');
  // Beltways' list of its jobs, the page's address saying which.
  const jobs = [
    ...['None', 'Marketing Intern', 'Mechanical Engineer Intern', 'Mechanical Engineer III', 'Product Designer Intern'],
    ...['Software Engineer Intern', 'Software Engineer III', 'Other'],
  ];
  // (As the page itself says it: what the fill reads is the plan's own context.)
  const page = (title, url) => ({ planOpts: { title, url } });
  const beltways = page(
    'Beltways | Software Engineer',
    'https://www.beltways.example/careers/software-engineer-intern',
  );
  assert.equal(
    alone('Select the job you want to apply for', 'select', jobs, { required: true }, beltways),
    'Software Engineer Intern',
  );
  // The address of an internship, or a senior job, is not their plain "Software Engineer".
  const plain = ['Software Engineer', 'Product Designer Intern', 'Mechanical Engineer'];
  for (const slug of ['software-engineer-intern', 'senior-software-engineer']) {
    const at = page('Beltways', `https://www.beltways.example/careers/${slug}`);
    assert.equal(alone('Select the job you want to apply for', 'select', plain, { required: true }, at), 'left', slug);
  }
  // Astranis.
  const season = 'Please confirm the season you are applying for.';
  const intern = { pageTitle: 'Flight Software Intern (Summer 2027)' };
  assert.equal(alone(season, 'combobox', ['Summer 2027'], { required: true }, intern), 'Summer 2027');
  assert.equal(alone(season, 'combobox', ['Winter 2026', 'Spring 2027'], { required: true }, intern), 'left');
});

test('Experience and skills asked for together are more than your list of skills', () => {
  // Beltways' box, whose heading only stands near it.
  const box = {
    nearby: 'LIST RELEVANT EXPERIENCE AND SKILLS',
    placeholder: 'List relevant experiences and skills that match the job description.',
    ...{ name: 'Relevant-skills-and-experiences', id: 'Relevant-skills-and-experiences' },
    attrs: 'Relevant skills and experiences.',
  };
  assert.equal(alone('', 'textarea', null, { required: true, ...box }), 'AI');
  assert.equal(alone('List your relevant skills', 'textarea'), 'Python, Excel, SQL');
  assert.equal(alone('Skills and experience', 'checkboxes', ['Python', 'Java', 'Excel']), 'Python; Excel');
});

test('Other student groups are the societies you are in now', () => {
  assert.equal(alone('Other Student Group(s)'), 'UCL Economics & Finance Society'); // Freeform
  assert.equal(alone('Other student group name (if applicable)'), 'UCL Economics & Finance Society', 'never your name');
  const none = student((p) => p.experience.pop());
  assert.equal(alone('Other Student Group(s)', 'text', null, {}, { p: none }), 'AI');
});

test('A CV kept in their database is an opt-in, whatever the box itself says', () => {
  // Eurazeo's "I agree", its notice above it.
  const asks =
    'Processing of your personal data Your personal data are processed by Eurazeo, acting as data controller. This processing is carried out for the purposes of managing the recruitment of new employees and creating a CV database. The collection of personal data from candidates applying for a position within Eurazeo is based, on the one hand, on Eurazeo’s legitimate interest in identifying relevant profiles, pre-selecting candidates and contacting them, and on the other hand, on the candidate’s consent to the inclusion of their CV in a CV database.';
  const boxed = (text) => {
    const d = desc({ question: 'I agree' }, { kind: 'checkbox', required: true, asks: text });
    const { results } = globalThis.JTF.matcher.plan([d], student());
    const ctx = { ctx: { consents: true } };
    return decide.field(d, results[0], student(), { jobContext: true, today: TODAY }, ctx).action;
  };
  assert.equal(boxed(asks), 'leave');
  assert.equal(boxed('Subject to your consent, your CV will be retained for a period of two years.'), 'leave');
  assert.equal(
    boxed('We store and use the data you give us with your consent. You may withdraw it at any time.'),
    'fill',
  );
  assert.equal(boxed('Processing of your personal data. We use your CV to assess your application.'), 'fill');
});
