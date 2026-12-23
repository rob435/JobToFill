'use strict';
// lib/advert.js: what an advert says of applying at all. The sentences are real ones, from live adverts and the
// employers' own pages; the people are made up.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const JTF = require('./helpers.js').load();
const A = require('../../extension/lib/advert.js');

const now = Date.parse('2026-12-23T12:00:00Z');
const limit = (text, country) => {
  const l = A.limitIn(text, { country });
  return l && [l.max, l.scope, l.wait];
};

/** A made-up student: a BSc from Example University, ending `end`, and whatever else is said of them. */
function student({
  end = '2027-06',
  degree = 'BSc',
  grade = '',
  nationality = '',
  home = '',
  job = {},
  more = [],
} = {}) {
  const p = JTF.fields.createProfile('Ada');
  p.personal.nationality = nationality;
  p.address.country = home;
  Object.assign(p.job, job);
  const course = (o) => ({ ...JTF.fields.blankEducation(), school: 'Example University', ...o });
  p.education = [course({ degree, endDate: end, classification: grade }), ...more.map(course)];
  return p;
}
const fit = (text, profile, country = '') => A.fitIn(text, profile, { now, country });
const kinds = (text, profile, country) => fit(text, profile, country).map((f) => f.kind);

/* ------------------------------------------------------------------ limits */

test('one application in all, in the words adverts use', () => {
  for (const line of [
    'Please note you can only apply to one vacancy per intake year.', // RBC Capital Markets
    'Please only apply for one internship position, choosing the role that best matches your skills.', // G-Research
    'Candidates are limited to one application per recruiting cycle.', // Jefferies
    'You can only make one application (globally) per recruitment season; duplicate profiles will not be reviewed.',
    'We accept one application per candidate per recruitment cycle, so please apply only to the role that interests you most.',
    'One application per cycle', // Marshall Wace
    'You cannot apply for multiple roles within the same recruiting season.', // Newton
    'Please note, you can only apply to one Early Careers programme, in one location, each cycle.', // Fidelity International
    'If you apply for more than one scheme, your applications will be rejected.', // E.ON
    'We can consider only one application from each candidate in a recruitment year.', // Cooley
    'As a reminder we accept one application per recruitment season.', // PwC
    'If you apply to multiple positions, we will only accept your first application.', // DLA Piper
    'If we receive more than one application from you, we’ll assess the first one submitted.', // Babcock
    'If you’re happy to relocate, simply choose your preferred region and submit one application only.', // Farrans
    'Note: We only allow you to submit one application; however, you can select a second and third office preference', // PwC
    'Please note, only one early career application per candidate.', // bp
    'You can only apply to one bp early careers opportunity globally per academic year – within this time, we will only process the first application you make.',
    'Withdrawing an application will not permit you to apply to another role during the same recruiting cycle.', // Jefferies
    'Please apply to one programme only.', // Babcock
  ])
    assert.deepEqual(limit(line), [1, 'firm', 0], line);
});

test('more than one, a wait, and the same role or programme only are told apart', () => {
  const cases = [
    ['Please note the maximum number of applications that you can submit per recruitment season is 8.', [8, 'firm', 0]],
    [
      'If you are interested in more than one office location, you may submit a maximum of 2 applications.',
      [2, 'firm', 0],
    ],
    [
      'Each applicant has the opportunity to apply to up to 4 separate business / location combinations in any given recruiting year.',
      [4, 'firm', 0],
    ],
    ['Candidates may submit up to 5 applications during any rolling 30-day period.', [5, 'firm', 1]], // Figma
    ['Application Limit: Candidates may submit no more than 3 applications in any 90 days.', [3, 'firm', 3]], // Robinhood
    [
      'To provide the best candidate experience, each candidate is limited to 10 applications across all open jobs within a 6-month period.',
      [10, 'firm', 6],
    ],
    ['You can only submit one application within a six-month period, so take time to review.', [1, 'firm', 6]],
    ['Please note - multiple applications are not accepted within an 18-month period.', [1, 'firm', 18]], // Advancy
    [
      'Only one application is accepted across our early careers programmes within any six-month period',
      [1, 'firm', 6],
    ],
    [
      'If you have completed an online assessment for a graduate role at any Optiver location in the past 8 months, please note that you are not yet eligible to reapply.',
      [0, 'firm', 8],
    ],
    [
      'Candidates may not reapply to the same role while an application is active or within 90 days of receiving a rejection.',
      [0, 'role', 3],
    ],
    ['We accept one application per role per year.', [1, 'role', 0]], // Optiver
    ['You are allowed to submit one application per position (i.e. SE Intern and QT Intern).', null],
    ['You may submit one application per role each year.', [1, 'role', 0]], // IMC
    [
      'We ask that you submit only one application for your preferred role rather than applying to both.', // Akuna's two
      [1, 'programme', 0],
    ],
    [
      'Please note, you may only submit one application to the Academy internship program globally, so only apply to the region you are most interested in.', // Point72
      [1, 'programme', 0],
    ],
  ];
  for (const [line, want] of cases) assert.deepEqual(limit(line), want, line);
});

test('advice, what is enough, a page’s template and other months say nothing', () => {
  for (const line of [
    'You only need to submit one application, even if you are interested in several locations.',
    'Applicants are able to apply to multiple positions, but we strongly encourage you to only apply to your top choice.',
    'We recommend that you only apply to one role.',
    'We would prefer that you submit only one application.',
    'There is no limit on the number of positions you can apply for, however you can only progress in one at a time.',
    'We only allow one application for this job and you have already applied to:', // UBS's own page
    'Can I submit more than one application?',
    'We will keep your application on file for 12 months.',
    'You will hear back from us within two weeks of your application.',
    'Hands-on experience building at least one application using large language models.',
    'Only one application form attachment can be uploaded.',
    'Though you may apply to multiple roles, please note that each application will be evaluated on its own.',
    'Multiple applications may result in delayed review of your application.', // Notion
    '',
  ])
    assert.equal(A.limitIn(line), null, line);
  assert.equal(A.limitIn(null), null);
});

test('a line for one part of the world counts for jobs there', () => {
  // Bank of America's advert has both, one after the other.
  const text =
    'Please note the maximum number of applications that you can submit per recruitment season is 8.\nEMEA applicants are limited to 1 application per recruitment season.';
  assert.deepEqual(limit(text, 'GB'), [1, 'firm', 0]);
  assert.equal(A.limitIn(text, { country: 'London, United Kingdom' }).region, 'EMEA');
  assert.deepEqual(limit(text, 'US'), [8, 'firm', 0]);
  assert.deepEqual(limit(text), [8, 'firm', 0], 'the general line while the place isn’t known');
  const morgan =
    'In EMEA: Candidates can apply up to 6 different opportunities.\nIn Asia (excluding India): Candidates can apply up to 3 different opportunities.';
  assert.deepEqual(limit(morgan, 'United Kingdom'), [6, 'firm', 0]);
  assert.deepEqual(limit(morgan, 'HK'), [3, 'firm', 0]);
  assert.equal(limit(morgan, 'US'), null);
  assert.equal(A.limitsIn(text).length, 2);
});

test('the quote is the advert’s own sentence, cut with “…” where it is long', () => {
  const line = 'Please note you can only apply to one vacancy per intake year.';
  assert.equal(A.limitIn(`About us\n• We are a bank.\n• ${line} Good luck!`).quote, line);
  const long = `${'We review every application by hand and with great care, '.repeat(5)}and so you may only submit one application per recruitment season across all of our offices and programmes in every country.`;
  const { quote } = A.limitIn(long);
  assert.ok(quote.length < 260 && quote.startsWith('…') && /only submit one application/.test(quote), quote);
  assert.ok(long.includes(quote.replace(/^…|…$/g, '')));
});

/* --------------------------------------------------------------------- fit */

test('a year to graduate in, against the end of the degree', () => {
  const [told] = fit('Requirements\n• Graduating between December 2027 and July 2028.', student());
  assert.deepEqual(told, {
    kind: 'graduation',
    quote: 'Graduating between December 2027 and July 2028.',
    yours: 'your profile says you graduate in June 2027',
  });
  assert.equal(
    fit('You must be graduating in 2028.', student({ end: '2026-06' }))[0].yours,
    'your profile says you graduated in June 2026',
  );
  assert.equal(
    fit('You must be graduating in 2029.', student({ end: '2027' }))[0].yours,
    'your profile says you graduate in 2027',
  );
  for (const [line, end, out] of [
    ['You must be graduating in 2028.', '2028-06', false],
    ['Graduating in 2027 or 2028', '2027-06', false],
    ['Graduating in 2027 or 2028', '2029-06', true],
    ['Expected graduation date: Summer 2027 and Summer 2028', '2027-06', false],
    ['The internship is open for students graduating in 2027 and early 2028.', '2028-07', false], // near enough
    ['Graduating in December 2027 or later', '2027-06', true],
    ['Graduating in December 2027 or later', '2030-06', false],
    ['graduating December 1st, 2027 or later', '2027-06', true],
    ['Must be graduating in 2027 or before.', '2028-06', true],
    ['Expected to graduate by Summer 2027 or Summer 2028', '2026-12', false],
    ['Anticipated graduation date of May/June 2028', '2028-06', false],
    ['graduating no earlier than 2029', '2028-06', true],
    ['2027 and 2028 grads only', '2029-06', true], // Trackr's note
    ['You must be graduating in 2028.', '2027', false], // no month given: December isn't far off
    ['Applicable Students: Undergraduate Class of 2029', '2028-06', true],
  ])
    assert.deepEqual(kinds(line, student({ end })), out ? ['graduation'] : [], `${line} / ${end}`);
});

test('a graduation line that could mean two things says nothing', () => {
  const early = student({ end: '2025-06' });
  for (const line of [
    'If you are graduating in 2027 please apply to the full time role.', // Marshall Wace
    'Ideally graduating in 2028.',
    'We are not currently recruiting those graduating in 2027.',
    'Undergraduate students with an anticipated graduation date of December 2027 will also be considered.',
    'You must be pursuing or have completed a degree, graduating in 2027 or within the last three years', // Shell
    'Recent college graduate (Class of 2026 or 2027) or rising senior', // Duetti
    'B.S. or M.S. in Computer Science (recently graduated or graduating Fall 2026/Spring 2027)',
    'Graduate Process Engineering Opportunities 2027',
    'Graduates will start on 6th September 2027.',
    'Our Zurich team is seeking an analyst to join as part of the Graduate Class of 2027.', // Houlihan Lokey
    'Dr. Myers was inducted into the Hall of Fame, Class of 2026, for his weather forecasting.',
    'Be available to complete the full internship programme from 21 June to 3 September 2027.', // bp
    'You must be a penultimate-year student.',
    'This role is intended for current high school students graduating in 2027 or later.',
    'Expected graduation in 2027 preferred.',
    'Preferred qualifications\n• Graduating in 2028',
    'Are you graduating in 2027?',
    'Internship Opportunity - Class of 2026', // HP
  ])
    assert.deepEqual(kinds(line, early), [], line);
  // One open line among several is enough to say nothing; two kinds of student, either will do.
  assert.deepEqual(
    kinds('Graduating in 2028.\nGraduating in 2027, ideally with a 2:1.', student({ end: '2027-06' })),
    [],
  );
  assert.deepEqual(
    kinds('Bachelor’s students graduating in 2028.\nMaster’s students graduating in 2027.', student()),
    [],
  );
});

test('someone who has graduated is told nothing where recent graduates are asked for too', () => {
  const ryan = 'This role is ideal for recent graduates who are curious.\nGraduation within May 2027-May 2028.';
  assert.deepEqual(kinds(ryan, student({ end: '2026-06' })), []);
  assert.deepEqual(kinds(ryan, student({ end: '2029-06' })), ['graduation']);
  // …nor a master's student where they are let in beside the year asked of the others.
  const both = 'Class of 2029; graduate and masters students will be considered.';
  assert.deepEqual(kinds(both, student({ degree: 'MSc', end: '2027-09' })), []);
  assert.deepEqual(kinds(both, student({ end: '2027-06' })), ['graduation']);
});

test('a profile that doesn’t say when you graduate is told nothing', () => {
  const line = 'You must be graduating in 2029.';
  assert.deepEqual(kinds(line, student()), ['graduation']);
  assert.deepEqual(kinds(line, student({ end: '' })), []);
  assert.deepEqual(kinds(line, student({ degree: 'Placement year' })), []);
  assert.deepEqual(kinds(line, student({ job: { furtherEducation: 'Committed' } })), []); // a master's to follow
  assert.deepEqual(kinds(line, student({ more: [{ degree: 'MSc', endDate: '2029-09' }] })), []);
  assert.equal(
    fit(line, student({ more: [{ degree: 'MSc', endDate: '2028-09' }] }))[0].yours,
    'your profile says you graduate in September 2028',
  );
  assert.deepEqual(kinds(line, { ...student(), education: [] }), []);
  assert.deepEqual(A.fitIn(line, null), []);
});

test('no sponsorship, where the profile gives no right to work', () => {
  const line = 'We are unable to provide visa sponsorship for this role.';
  const abroad = student({ end: '2027-06', nationality: 'Brazilian', home: 'Brazil', job: { authorized: 'Yes' } });
  assert.deepEqual(fit(line, abroad, 'GB'), [
    { kind: 'sponsorship', quote: line, yours: 'your profile gives you no right to work in the United Kingdom' },
  ]);
  assert.deepEqual(kinds(line, abroad, 'London, UK'), ['sponsorship']);
  assert.deepEqual(kinds(line, abroad, 'Brazil'), []);
  assert.deepEqual(kinds(line, abroad), [], 'the country isn’t known');
  assert.deepEqual(kinds(line, abroad, ['London, UK', 'São Paulo, Brazil']), [], 'one of its places will do');
  for (const said of [
    'Sponsorship is not available for this position.',
    'This role is not eligible for visa sponsorship.',
    'Applicants must have the right to work in the UK, without requiring visa sponsorship.',
    'Note: We cannot sponsor visas.',
  ])
    assert.deepEqual(kinds(said, abroad, 'GB'), ['sponsorship'], said);
  for (const said of [
    'We can sponsor visas for this role.',
    'We may not be able to sponsor every role.',
    'Offers are conditional on your authorization to receive controlled technology without sponsorship for an export license.',
    'Barclays will not sponsor applicants for work visas for individuals who do not graduate with a degree in a STEM field.',
    'We do not sponsor student visas; Skilled Worker visas are considered case by case.',
    `${line}\nWe do offer sponsorship for graduates who convert.`,
  ])
    assert.deepEqual(kinds(said, abroad, 'GB'), [], said);
});

test('sponsorship goes by the answers the fill itself would give', () => {
  const line = 'We are unable to provide visa sponsorship for this role.';
  const later = 'You must be able to work in the UK without sponsorship now or in the future.';
  const brit = student({ nationality: 'British', home: 'United Kingdom' });
  for (const c of ['GB', 'IE', 'JE', 'IM']) assert.deepEqual(kinds(line, brit, c), [], c);
  assert.deepEqual(kinds(line, brit, 'US'), ['sponsorship']);
  // On a student visa: may work now, will need sponsoring. Only a line about the future rules them out.
  const visa = student({
    nationality: 'Indian',
    home: 'United Kingdom',
    job: { authorized: 'Yes', sponsorship: 'Yes' },
  });
  assert.deepEqual(kinds(line, visa, 'GB'), []);
  assert.equal(fit(later, visa, 'GB')[0].yours, 'your profile says you need visa sponsorship');
  assert.deepEqual(kinds(later, brit, 'GB'), []);
  // Living there and never asked whether they may work: not known.
  assert.deepEqual(kinds(line, student({ nationality: 'Indian', home: 'United Kingdom' }), 'GB'), []);
  const not = student({ nationality: 'Indian', home: 'United Kingdom', job: { authorized: 'No' } });
  assert.equal(fit(line, not, 'GB')[0].yours, 'your profile says you aren’t authorised to work in the United Kingdom');
  assert.deepEqual(kinds(line, student(), 'GB'), [], 'an empty profile is told nothing');
  assert.deepEqual(
    kinds(line, student({ job: { workCountries: 'United Kingdom, Ireland' }, home: 'India' }), 'GB'),
    [],
  );
});

test('one country’s citizens only', () => {
  const line =
    'Please note, due to sensitivity of the role, successful applicants must be British Citizens and willing to undergo extensive background checks.';
  const french = student({ nationality: 'French' });
  assert.deepEqual(fit(line, french), [
    { kind: 'nationality', quote: line, yours: 'your profile gives your nationality as French' },
  ]);
  for (const nationality of ['British', 'French, British', 'British and Irish', 'United Kingdom', ''])
    assert.deepEqual(kinds(line, student({ nationality })), [], nationality);
  assert.deepEqual(
    kinds(
      'You must be a British Citizen who has been resident in the UK for the past 5 years to apply for SC clearance.',
      french,
    ),
    ['nationality'],
  );
  assert.deepEqual(
    kinds('Due to U.S. Government contract requirements, only U.S. citizens are eligible for this role.', french),
    ['nationality'],
  );
  assert.deepEqual(kinds('You must be a U.S. citizen to apply.', french), ['nationality']);
  for (const said of [
    'We are an equal opportunity employer regardless of citizenship; you must be a UK citizen or have the right to work.',
    'You must be a British citizen or have been resident in the UK for the past 5 years.', // PA Consulting
    'You must be a U.S. citizen, lawful permanent resident, or protected individual as defined by 8 U.S.C.',
    'U.S. Citizenship is required for all positions with a government clearance and certain other restricted positions.',
    'You must be a U.S. citizen.\nU.S. persons include green card holders.',
    'Desirable\n• You must be a British citizen to work on some of our projects',
  ])
    assert.deepEqual(kinds(said, french), [], said);
});

test('doctoral students only, when no other degree is named', () => {
  const line = 'You are currently pursuing a PhD in Computer Science or a related field.';
  assert.deepEqual(fit(line, student()), [{ kind: 'phd', quote: line, yours: 'the degree in your profile is a BSc' }]);
  // IMC's recruiter of them: “PhD Sourcing Specialist”.
  assert.deepEqual(kinds('Identify gaps in our current PhD engagement approach and develop new ones.', student()), []);
  assert.equal(fit(line, student({ degree: 'MSc' }))[0].yours, 'the degree in your profile is an MSc');
  assert.deepEqual(kinds(line, student({ degree: 'PhD' })), []);
  assert.deepEqual(kinds(line, student({ more: [{ degree: 'PhD', endDate: '2031-06' }] })), []);
  assert.deepEqual(kinds(`${line}\nWe also have places for Master’s students.`, student()), []);
  assert.deepEqual(kinds('Currently pursuing a Bachelor’s, Master’s or PhD in Physics.', student()), []);
  assert.deepEqual(
    kinds('This role is for researchers completing a PhD, as well as candidates with an equivalent record.', student()),
    [],
  );
  assert.deepEqual(kinds('You will work beside our PhD researchers.', student()), []);
});

test('a 2:1 against a degree that is plainly under one', () => {
  const line = 'You have achieved, or expect to achieve, a minimum 2:1 in any subject.';
  assert.deepEqual(fit(line, student({ grade: '2:2' })), [
    { kind: 'grade', quote: line, yours: 'your profile gives your degree as 2:2' },
  ]);
  for (const grade of ['2:1', 'First', '3.4 GPA', '58%', ''])
    assert.deepEqual(kinds(line, student({ grade })), [], grade);
  const under = student({ grade: '2:2' });
  for (const said of [
    'Minimum 2:1, or a 2:2 with a Master’s.',
    'Typically a 2:1 or above.',
    `${line}\nWe take contextual information into account.`,
    '2:1 401(k) match, up to 8% match immediately upon hire.',
    'Meet WCAG 2.1 AA accessibility requirements.',
    'A minimum 2:1, or relevant work experience.',
  ])
    assert.deepEqual(kinds(said, under), [], said);
  assert.deepEqual(kinds(line, student({ grade: '2:2', more: [{ degree: 'MSc', endDate: '2028-09' }] })), []);
});

test('a form’s own questions and answers are no advert', () => {
  const abroad = student({ end: '2023-06', nationality: 'Brazilian', home: 'Brazil', grade: '2:2' });
  for (const page of [
    'Will you require visa sponsorship?\nYes\nNo, I do not require visa sponsorship',
    'Can you work in the UK without visa sponsorship?',
    'Do you need sponsorship to work here?\nNo, will not require sponsorship',
    'Do you need a visa?\nAuthorised to work without sponsorship',
    'When do you graduate?\nGraduating in 2026\nGraduating in 2027\nGraduating in 2028',
    'I am graduating in 2027',
    'What is your degree class?\nFirst\n2:1 or above\n2:2\nThird',
    'Must you be a British citizen?',
  ])
    assert.deepEqual(kinds(page, abroad, 'GB'), [], page);
  // An advert that answers its own question still says so.
  const no = 'No, we are unable to sponsor visas for this role.';
  assert.equal(fit(`Do you sponsor visas?\n${no}`, abroad, 'GB')[0].quote, no);
});

/* ------------------------------------------------- employers' own pages */

test('an employer’s own page on applying again, by its whole name', () => {
  const shell = A.waitFor('Shell plc');
  assert.equal(shell.months, 10);
  assert.match(shell.words, /10-months following/);
  assert.match(shell.source, /^https:\/\/www\.shell\.com\//);
  assert.equal(shell.read, '2026-12-23');
  for (const name of [
    'Shell',
    'SHELL',
    'Shell UK',
    'The Shell Group',
    'EY',
    'Ernst & Young LLP',
    'EY-Parthenon',
    'Deloitte',
    'Barclays',
  ])
    assert.ok(A.waitFor(name), name);
  for (const name of [
    'bp',
    'BP plc',
    'UBS',
    'UBS AG',
    'Barclays Corporate & Investment Bank',
    'Barclays Investment Bank',
  ])
    assert.ok(A.waitFor(name), name);
  for (const name of [
    'Shell Cove Capital',
    'Eyemagine',
    'BPI France',
    'BPCE',
    'Seashell',
    'Barclays Center',
    'Deloitte Digital Arts',
    '',
    null,
  ])
    assert.equal(A.waitFor(name), null, String(name));
  assert.equal(A.waitFor('EY', { country: 'US' }), null, 'the UK firm’s rule');
  assert.equal(A.waitFor('EY', { country: 'London, UK' }).months, 6);
  assert.equal(A.waitFor('Barclays', { country: 'US' }).season, true, 'said to hold globally');
});

test('when the wait is over', () => {
  const day = (t) => (t ? new Date(t).toLocaleDateString('en-GB') : 0);
  const at = new Date(2026, 10, 10).getTime();
  const ended = new Date(2026, 11, 16).getTime();
  const shell = A.waitFor('Shell');
  assert.equal(day(A.waitEnds(shell, { state: 'rejected', at, ended })), '10/09/2027');
  assert.equal(A.waitEnds(shell, { state: 'sent', at }), 0, 'nothing for one not turned down');
  assert.equal(day(A.waitEnds(A.waitFor('EY'), { state: 'rejected', at, ended })), '16/06/2027');
  const barclays = A.waitFor('Barclays');
  assert.equal(day(A.waitEnds(barclays, { state: 'sent', at })), '01/09/2027');
  assert.equal(day(A.waitEnds(barclays, { state: 'sent', at: new Date(2026, 5, 1).getTime() })), '01/09/2026');
  for (const state of ['filled', 'pressed', 'withdrawn']) assert.equal(A.waitEnds(barclays, { state, at }), 0, state);
  assert.equal(A.waitEnds(null, { state: 'sent', at }), 0);
  assert.equal(A.waitEnds(shell, { state: 'rejected' }), 0, 'no day to count from');
});

test('a long page is read quickly, whatever it holds', () => {
  const page = [
    'apply to one one one '.repeat(4000),
    'graduating 2027 2027 2027, '.repeat(4000),
    'must be a british british '.repeat(4000),
    '((((((((( '.repeat(4000),
    'We cannot provide '.repeat(4000),
    `${'only submit one separate '.repeat(23)}\n`.repeat(400),
  ].join('\n');
  const started = performance.now();
  A.limitIn(page);
  A.fitIn(page, student({ nationality: 'French' }), { now, country: 'GB' });
  assert.ok(performance.now() - started < 1500);
});

test('advert: a sentence broken over two lines of the page’s source is read, and quoted, whole', () => {
  const page = `<p>We are looking for students graduating in
    2029 or 2030 with strong analytical skills, attention to detail and clear
    written communication.</p><p>You can only apply to one
    vacancy per intake year.</p><ul><li>graduating in 2029</li><li>a 2:1 degree</li></ul>`;
  const text = require('../../extension/lib/jobpage.js').htmlToText(page);
  assert.equal(
    fit(text, student({ end: '2027-06' }))[0].quote,
    'We are looking for students graduating in 2029 or 2030 with strong analytical skills, attention to detail and clear written communication.',
  );
  assert.equal(A.limitIn(text).quote, 'You can only apply to one vacancy per intake year.');
});
