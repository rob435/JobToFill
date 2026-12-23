// The last look: what is wrong with an application before it is sent (lib/lastlook.js), one case for and one against each
// thing it says. The answers are a fictional applicant's.
'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { load, installChrome } = require('./helpers');

const JTF = load();
const lib = (name) => require(path.join('..', '..', 'extension', 'lib', `${name}.js`));
for (const name of ['jobpage', 'tracker', 'employer', 'answers', 'letter', 'lastlook']) lib(name);
const { findings, covered, create } = JTF.lastlook;

const PROFILE = {
  id: 'p1',
  personal: { firstName: 'Alex', lastName: 'Morgan' },
  contact: { email: 'alex.morgan@example.com', phone: '+44 7700 900123' },
  education: [{ school: 'University College London', degree: 'BSc Economics' }],
  experience: [{ company: 'Highbury Books', title: 'Bookseller', description: 'Served customers.' }],
  story: {},
  job: {},
};

let made = 0;
/** A filled row as lib/sheets.js clean() leaves it. */
const row = (question, value, more = {}) => ({
  frameId: 0,
  id: `r${++made}`,
  question,
  help: '',
  placeholder: '',
  section: '',
  label: '',
  kind: 'text',
  type: '',
  required: false,
  maxLength: 0,
  state: value ? 'filled' : 'empty',
  value,
  hidden: '',
  about: '',
  by: value ? 'rules' : '',
  files: [],
  said: '',
  why: '',
  whyWords: '',
  outcome: '',
  agrees: null,
  expected: '',
  could: '',
  fills: false,
  ...more,
});
const essay = (question, value, more = {}) => row(question, value, { kind: 'textarea', by: 'ai', ...more });
const view = (rows, more = {}) => ({
  tabId: 7,
  url: 'https://jobs.example.com/imc/apply/1',
  title: 'Apply',
  at: 1,
  busy: false,
  application: true,
  final: true,
  progress: null,
  unread: 0,
  more: false,
  appId: 'a1',
  profileId: 'p1',
  company: 'IMC Trading',
  role: 'Trading Intern',
  rows,
  earlier: [],
  fine: [],
  ...more,
});
const step = (n, rows, more = {}) => ({
  key: `s${n}`,
  label: `Step ${n}`,
  progress: { step: n, total: 5 },
  final: false,
  at: n,
  rows: rows.map(({ frameId: _frame, ...r }) => ({ ...r, agrees: null })),
  ...more,
});
const NAMES = ['Optiver', 'Man Group', 'Citadel', 'PwC', 'Jane Street', 'IMC'];
const look = (rows, ctx = {}, more = {}) => findings(view(rows, more), { profile: PROFILE, names: NAMES, ...ctx });
const kinds = (list) => list.map((f) => `${f.level} ${f.kind}`);
const words = (n) => Array.from({ length: n }, (_, i) => ['the', 'market', 'moves', 'quickly'][i % 4]).join(' ');
const WHY = 'Why do you want to work here?';

/* ------------------------------------------------------------ your profile */

const SCHOOL = { type: 'edu.school', label: 'School', section: 'Education', kind: 'combo', by: 'ai', agrees: false };

test('a school that isn’t yours is said, both sides, and changed where its list has yours', () => {
  const wrong = { ...SCHOOL, expected: 'University College London' };
  const [f, ...rest] = look([
    row('School', 'Concordia University', { ...wrong, could: 'University College London (UCL)' }),
  ]);
  assert.equal(rest.length, 0);
  assert.equal(f.level, 'first');
  assert.equal(f.kind, 'profile');
  assert.equal(f.saw, 'School says “Concordia University”.');
  assert.equal(f.should, 'Your profile says University College London (UCL).');
  assert.deepEqual(f.fix, { label: 'Change it to University College London (UCL)', was: 'Concordia University' });
  assert.deepEqual(f.where, { step: '', section: 'Education', label: '' });
  assert.equal(f.by, 'filled by the AI');
  // Its list hasn't got it: nothing to press but the box itself.
  const [none] = look([row('School', 'Concordia University', wrong)]);
  assert.equal(none.fix, null);
  assert.equal(none.should, 'Your profile says University College London.');
});

test('two schools given the same wrong one are two findings, each with its own', () => {
  const twice = look([
    row('School', 'University of Cambridge', { ...SCHOOL, expected: 'University College London' }),
    row('School', 'University of Cambridge', { ...SCHOOL, expected: 'Highbury Grove School' }),
  ]);
  assert.deepEqual(
    twice.map((f) => f.should),
    ['Your profile says University College London.', 'Your profile says Highbury Grove School.'],
  );
  assert.notEqual(twice[0].id, twice[1].id);
});

test('what your profile says another way is no difference', () => {
  const same = [
    ['edu.school', 'UCL (University College London)', 'University College London'],
    ['edu.school', 'Other / not listed', 'University College London'],
    ['email', 'Alex.Morgan@example.com', 'alex.morgan@example.com'],
    ['phone', '07700 900123', '+44 7700 900123'],
    ['phone', '+447700900123', '+44 7700 900123'],
    ['name.first', 'Alexander', 'Alex'],
    ['name.full', 'MORGAN, Alex', 'Alex Morgan'],
    ['edu.degree', "Bachelor's degree", 'BSc Economics'],
    ['edu.end', 'June 2027', '2027-06'],
    ['edu.end', '2027 or later', '2027-06'],
    ['job.sponsorship', 'I will need sponsorship at some point in the future', 'No'],
  ];
  for (const [type, value, expected] of same)
    assert.deepEqual(look([row('A', value, { type, agrees: false, expected })]), [], `${type}: ${value}`);
});

test('a wrong email, phone, name, degree, year or right to work is said', () => {
  const wrong = [
    ['email', 'old.address@example.org', 'alex.morgan@example.com', true],
    ['phone', '020 7946 0000', '+44 7700 900123', true],
    ['name.last', 'Economics', 'Morgan', true],
    ['edu.degree', "Master's degree", 'BSc Economics', false],
    ['edu.end', '2025', '2027-06', false],
    // Ashby's own year beside the month it was given: BlockTech's "September 2026".
    ['edu.start', '2026', '2024-09', false],
    ['job.sponsorship', 'Yes', 'No', false],
  ];
  for (const [type, value, expected, change] of wrong) {
    const [f] = look([row('A', value, { type, agrees: false, expected, by: 'page' })]);
    assert.equal(f && f.kind, 'profile', type);
    assert.equal(!!f.fix, change, `${type}: a text box takes only what is certain`);
    assert.equal(f.by, 'put there by the page');
  }
});

test('never what you put there yourself, a kind that may well differ, or a profile with nothing to say', () => {
  const wrong = { type: 'edu.school', agrees: false, expected: 'University College London' };
  assert.deepEqual(look([row('School', 'King’s College London', { ...wrong, by: 'you' })]), []);
  assert.deepEqual(look([row('Location', 'Leeds', { type: 'city', agrees: false, expected: 'London' })]), []);
  assert.deepEqual(look([row('School', 'Leeds', { ...wrong, expected: '' })]), []);
  // "Other", with the school in the next box: the page's own comparison can't tell, and nor does this.
  assert.deepEqual(look([row('School', 'Other', { ...wrong, agrees: null })]), []);
});

test('a school of yours in another box than your profile has it is still yours; the same one twice isn’t', () => {
  const profile = { ...PROFILE, education: [...PROFILE.education, { school: 'Highbury Grove School' }] };
  const at = (value, expected) => row('School', value, { ...SCHOOL, by: 'page', expected });
  const [ucl, highbury] = ['University College London', 'Highbury Grove School'];
  assert.deepEqual(look([at(highbury, ucl), at(ucl, highbury)], { profile }), []);
  const twice = look([row('School', ucl, { ...SCHOOL, agrees: true }), at(ucl, highbury)], { profile });
  assert.deepEqual(
    twice.map((f) => f.should),
    ['Your profile says Highbury Grove School.'],
  );
});

test('a step left behind is held against all your profile has: there the page’s own comparison is gone', () => {
  const profile = {
    ...PROFILE,
    education: [
      { school: 'University College London', degree: 'BSc Economics', endDate: '2027-06' },
      { school: 'Highbury Grove School', degree: 'A levels', endDate: '2024-06' },
    ],
  };
  const left = (...rows) => look([row('City', 'London')], { profile }, { earlier: [step(2, rows)] });
  const [f, ...rest] = left(
    row('First name', 'Alex', { type: 'name.first' }),
    row('Email', 'alex.morgan@example.com', { type: 'email' }),
    row('Phone', '07700 900123', { type: 'phone' }),
    row('School', 'Concordia University', { type: 'edu.school', label: 'School', by: 'ai' }),
    row('School', 'Highbury Grove School', { type: 'edu.school', label: 'School' }),
    row('Year you finish', '2024', { type: 'edu.end' }),
    row('Month you finish', 'June', { type: 'edu.end' }),
  );
  assert.equal(rest.length, 0);
  assert.equal(f.saw, 'School says “Concordia University”.');
  assert.equal(f.should, 'Your profile says University College London and Highbury Grove School.');
  assert.equal(f.where.step, 'step 2');
  assert.equal(f.fix, null, 'nothing to press on a page that is gone');
  assert.deepEqual(left(row('School', 'Leeds', { type: 'edu.school', by: 'you' })), []);
  assert.deepEqual(left(row('Name of your referee', 'Sam Poole', { type: 'name.full', by: 'page' })), []);
  // Whether you need a visa turns on the country the question was asked of, which a step left behind doesn't say.
  assert.deepEqual(left(row('Sponsorship?', 'Yes', { type: 'job.sponsorship' })), []);
});

/* -------------------------------------------------------- another employer */

test('another employer you applied to, named where you say why this one', () => {
  const text =
    'I follow options markets closely. I would be excited to join Optiver’s trading floor this summer. Thank you.';
  const [f, ...rest] = look([essay(WHY, text)]);
  assert.equal(rest.length, 0);
  assert.equal(f.level, 'first');
  assert.equal(f.kind, 'employer');
  assert.equal(f.saw, '“I would be excited to join Optiver’s trading floor this summer.”');
  const long =
    'I have read about markets since school and I would be excited to join Optiver’s trading floor this summer, with people who read about them too.';
  assert.match(look([essay(WHY, long)])[0].saw, /^“….* join Optiver’s trading floor this summer.*…”$/);
  assert.equal(f.should, 'This application is to IMC Trading.');
  assert.equal(f.where.label, WHY);
  assert.equal(f.by, 'written by the AI');
  assert.equal(f.say, `“${WHY}” names Optiver, and this application is to IMC Trading`);
  // What you typed yourself is read the same: a paste from last night's form is the likeliest of all.
  assert.deepEqual(kinds(look([essay(WHY, text, { by: 'you' })])), ['first employer']);
});

test('both named in one sentence, or named with nothing wanted: only worth checking', () => {
  assert.deepEqual(kinds(look([essay(WHY, 'Unlike Optiver, IMC lets interns trade, which is why I want to join.')])), [
    'check employer',
  ]);
  assert.deepEqual(kinds(look([essay('Tell us about yourself', 'My cousin Sam trades options for Optiver.')])), [
    'check employer',
  ]);
  assert.deepEqual(kinds(look([essay(WHY, 'I enjoyed the Optiver trading competition, and want to do more of it.')])), [
    'check employer',
  ]);
});

test('a firm it is right to name is no finding', () => {
  const text = 'I want to join Citadel because its traders and researchers sit together.';
  const quiet = (what, ctx, more) => assert.deepEqual(look([essay(WHY, text)], ctx, more), [], what);
  assert.deepEqual(kinds(look([essay(WHY, text)])), ['first employer']);
  quiet('you worked there', {
    profile: { ...PROFILE, experience: [{ company: 'Citadel LLC', title: 'Intern', description: '' }] },
  });
  quiet('your CV says so', { mine: 'Finalist, Citadel Datathon 2026' });
  quiet(
    'the form is theirs, under its longer name',
    {},
    { company: 'Citadel Securities', title: 'Citadel Securities' },
  );
  quiet('the page itself names it', {}, { title: 'Citadel and IMC: joint programme' });
  quiet('the posting does', { posting: 'Our traders came from Citadel and elsewhere.' });
  quiet('no employer is known for this form', {}, { company: '' });
  const asked = (question) => look([essay(question, text)]);
  assert.deepEqual(asked('Why would you choose us over Citadel?'), []);
  assert.deepEqual(asked('Do you have any other offers or live applications?'), []);
  assert.deepEqual(look([essay('Description', text, { section: 'Work experience 1' })]), []);
});

test('what students write of firms they use, met or studied is never wrong on its face', () => {
  const names = [
    'AWS',
    'Barclays',
    'Tesco',
    'Goldman Sachs',
    'J.P. Morgan',
    'Jane Street',
    'Optiver',
    'Apple',
    'GitHub',
  ];
  const level = (text) => kinds(look([essay(WHY, text)], { names }))[0] || '';
  for (const [text, as] of [
    ['I am applying because I want to work with AWS, Docker and Kubernetes at scale.', ''],
    ['I contributed to open source on GitHub, and I would like to work with engineers who do the same.', ''],
    ['I have always been interested in how Apple designs its products.', ''],
    ['My first job was at Tesco, where I learned to work with customers and a team.', 'check employer'],
    ['I took part in the J.P. Morgan virtual internship and want to learn more.', 'check employer'],
    ['I met your traders at the Jane Street and Optiver poker night and want to join you.', 'check employer'],
    ['I follow how Goldman Sachs and your firm advised on it, and am excited to join the team.', 'check employer'],
    ['I am interested in your work with Barclays as a client.', 'check employer'],
    ['The firm competes with Jane Street for talent and attracts top engineers.', 'check employer'],
    ['Working for Barclays would let me combine economics and code.', 'first employer'],
    ['I am writing to apply for the Summer Analyst role at Goldman Sachs.', 'first employer'],
    ['Optiver’s culture of feedback is what draws me to the role.', 'first employer'],
    ['I learned at a talk how its desks work, and I am excited to join Optiver.', 'first employer'],
  ])
    assert.equal(level(text), as, text);
  // A question about the world may be answered with anyone; one about this place may not, whatever it is called.
  const deal = 'I followed Goldman Sachs closely and would love to work at Goldman Sachs on such a deal.';
  assert.deepEqual(look([essay('Tell us about a recent deal', deal)], { names }), []);
  assert.deepEqual(kinds(look([essay('Why do you want to join our Spring Insight programme?', deal)], { names })), [
    'first employer',
  ]);
});

test('one employer under two names is one employer', () => {
  const text = 'I want to join PwC because of its graduate scheme and the people I met.';
  assert.deepEqual(
    look([essay(WHY, text)], {}, { company: 'PricewaterhouseCoopers', title: 'Careers at PricewaterhouseCoopers' }),
    [],
  );
  // And by the part of its name people use.
  const short = 'I am excited to join IMC and Point72 alike, for the people and the training.';
  assert.deepEqual(
    look([essay(WHY, short)], { names: ['IMC', 'Point72 Asset Management'] })[0].saw.match(/Point72/)?.[0],
    'Point72',
  );
  const place = 'I am excited to work in Oxford or Boston, and to learn from the traders there.';
  assert.deepEqual(look([essay(WHY, place)], { names: ['Oxford Capital', 'Boston Trading'] }), []);
  const bank = 'I am excited to join J.P. Morgan and its markets team in London this summer.';
  const ctx = { names: ['JPMorgan Chase & Co.', 'Morgan Stanley'] };
  assert.deepEqual(look([essay(WHY, bank)], ctx, { company: 'J.P. Morgan', title: 'J.P. Morgan | Apply' }), []);
  assert.deepEqual(
    kinds(look([essay(WHY, bank)], ctx, { company: 'Morgan Stanley', title: 'Morgan Stanley | Apply' })),
    ['first employer'],
  );
});

test('a name nothing else on the page bears out is nobody’s: read off real forms that say little', () => {
  const text = 'I would be excited to join Optiver’s trading floor this summer.';
  const at = (company, title, url) => look([essay(WHY, text)], {}, { company, title, url }).map((f) => f.should);
  for (const [company, title, url] of [
    [
      'Delivery (Manchester)',
      '2027 BNY Summer Internship Program - Delivery (Manchester)',
      'https://eofe.fa.oraclecloud.com/1',
    ],
    ['candidature', 'Stagiaire – candidature', 'https://acme.recruitee.com/o/1'],
    ['down', 'Apply', 'https://www.balfourbeatty.com/careers/job-search/details/apply/?jobId=PD'],
    ['Private Equity Analyst Application', 'Advantage Capital Management - Private Equity Analyst Application', ''],
    ['Global Markets Americas Yello Enterprise', 'SMBC | Global Markets Americas Yello Enterprise', ''],
    ['Join Our', 'Job Application for Intern at Join Our Talent Community', 'https://job-boards.greenhouse.io/axon'],
    ['2026 Survey', 'Future Leaders Program Application - 2026 Survey', 'https://www.surveymonkey.com/r/FCSQNP8'],
    ['Dayforce', 'Manual Application | Dayforce Jobs', 'https://jobs.dayforcehcm.com/en-US/acme/apply'],
    ['Oliver Wyman Group', 'Applying for a job | Marsh careers', 'https://careers.marsh.com/global/en/apply'],
  ])
    assert.deepEqual(at(company, title, url), [], company);
  for (const [company, title, url, name] of [
    ['Marshall Wace Internship Programmes', 'Intern - London at Marshall Wace', '', 'Marshall Wace'],
    ['Marshall Wace - Graduate & Associate roles', 'Quant Developer at Marshall Wace', '', 'Marshall Wace'],
    [
      'Octopus Energy Group',
      'Octopus Energy Group - Investment Intern',
      'https://jobs.lever.co/octoenergy/1/apply',
      '',
    ],
    ['Royal Bank of Canada', 'Applying Job.. | Jobs at RBC', 'https://jobs.rbc.com/ca/en/apply', ''],
  ])
    assert.deepEqual(at(company, title, url), [`This application is to ${name || company}.`], company);
  assert.deepEqual(at('EY', 'Apply', 'https://careers.ey.com/apply/1'), ['This application is to EY.']);
  assert.deepEqual(at('kos.ai', 'Intern @ kos.ai', 'https://jobs.ashbyhq.com/kos.ai/1'), [
    'This application is to kos.ai.',
  ]);
  assert.deepEqual(at('adidas', 'Apply', 'https://careers.adidas.com/1'), ['This application is to adidas.']);
  const embedded = 'https://job-boards.greenhouse.io/embed/job_app?for=addepar&token=1';
  assert.deepEqual(at('Addepar', 'Greenhouse | Form', embedded), ['This application is to Addepar.']);
  assert.deepEqual(at('Ordnance Survey', '', 'https://jobs.ordnancesurvey.co.uk/1'), [
    'This application is to Ordnance Survey.',
  ]);
  // The posting it came from has the name, where the form has none.
  const bare = { company: 'G-Research', title: 'Form', url: 'https://share-eu1.hsforms.com/1zMPde' };
  assert.deepEqual(look([essay(WHY, text)], {}, bare), []);
  assert.equal(look([essay(WHY, text)], { posting: 'G-Research is a research firm in London.' }, bare).length, 1);
});

test('a firm and the letters it goes by are one', () => {
  const harris = 'I would love to join Harris Associates for the people I met at its open evening.';
  const at = (title) => look([essay(WHY, harris)], { names: ['Harris Associates'] }, { company: 'Oakmark', title });
  assert.deepEqual(at('Summer Internship at Harris | Oakmark'), []);
  assert.equal(at('Summer Internship at Oakmark').length, 1);
  for (const [ours, theirs] of [
    ['CTC Campus - External, Not Advertised', 'Chicago Trading Company'],
    ['FT Partners', 'Financial Technology Partners'],
    ['RBC Capital Markets', 'Royal Bank of Canada'],
    ['KBRA', 'Kroll Bond Rating Agency'],
  ]) {
    const text = `I would love to join ${theirs} because of the people I met at its open evening.`;
    assert.deepEqual(
      look([essay(WHY, text)], { names: [theirs] }, { company: ours, title: `Intern at ${ours}` }),
      [],
      ours,
    );
  }
});

test('an everyday word is an employer’s name only where the sentence makes it one', () => {
  const manual = 'I manage a man and a woman on Man Friday duty, and want to contribute to your team.';
  assert.deepEqual(look([essay(WHY, manual)]), []);
  assert.deepEqual(kinds(look([essay(WHY, 'I have wanted to join Man Group since I read its research.')])), [
    'first employer',
  ]);
  const ctx = { names: ['Google', 'Bloomberg', 'Visa', 'Stripe', 'Wise'] };
  for (const text of [
    'I want to join your team because I built the dashboard with Google Sheets and Stripe.',
    'I am excited to work with a Bloomberg terminal every day, as I do at university.',
    'I hold a Student Visa and am keen to work for you after I graduate next summer.',
    'I am eager to join a team at a Wise and thoughtful firm like yours next summer.',
  ])
    assert.deepEqual(look([essay(WHY, text)], ctx), [], text);
  assert.deepEqual(kinds(look([essay(WHY, 'I would love to join Bloomberg as an engineering intern.')], ctx)), [
    'first employer',
  ]);
});

/* ------------------------------------------------------------------ files */

const upload = (name, more = {}) => row('CV', name, { kind: 'file', type: 'file.resume', files: [name], ...more });

test('a CV named for another employer, or written for one, is said', () => {
  const [f] = look([upload('ada_lovelace_cv_optiver.pdf')]);
  assert.equal(f.level, 'first');
  assert.equal(f.kind, 'file');
  assert.equal(f.saw, '“ada_lovelace_cv_optiver.pdf” is named for Optiver.');
  assert.equal(f.should, 'This application is to IMC Trading.');
  assert.equal(f.by, 'attached by JobToFill');
  assert.equal(look([upload('AlexMorganCV-JaneStreet.pdf')]).length, 1);
  assert.equal(look([upload('cv_man.pdf')], {}, {}).length, 1);
  // A letter's own PDF, kept with who it was written for, whatever the file is called.
  const letters = [{ company: 'Optiver', files: ['letter-final.pdf'] }];
  const [g] = look([upload('letter-final.pdf')], { letters });
  assert.equal(g.saw, '“letter-final.pdf” was written for Optiver.');
});

test('your own file, this employer’s, and one several letters share are no finding', () => {
  const letters = [
    { company: 'Optiver', files: ['alex_morgan_cv.pdf', 'letter.pdf'] },
    { company: 'IMC Trading', files: ['letter.pdf'] },
  ];
  assert.deepEqual(look([upload('alex_morgan_cv.pdf')], { letters, docs: ['alex_morgan_cv.pdf'] }), []);
  assert.deepEqual(look([upload('letter.pdf')], { letters }), []);
  assert.deepEqual(look([upload('alex_morgan_cv_imc_trading.pdf')], { letters }), []);
  assert.deepEqual(look([upload('alex_morgan_cv_optiver.pdf')], {}, { company: '' }), []);
  // The firm's name is the applicant's own, or a word in the middle of a name.
  const profile = { ...PROFILE, personal: { firstName: 'Jane', lastName: 'Street' } };
  assert.deepEqual(look([upload('jane_street_cv.pdf')], { profile }), []);
  assert.deepEqual(look([upload('cv for a man of ideas.pdf')]), []);
});

/* --------------------------------------------------- this employer, before */

const APPLIED = { type: 'compliance.previouslyApplied', label: 'Applied here before', kind: 'radio' };
const BEFORE = 'Have you previously applied to IMC?';
const DEC = Date.UTC(2026, 11, 13, 12);
/** What lib/employer.js says of this form: an application sent to IMC on 13 December. */
const sentHere = (more = {}) => ({
  employer: { name: 'IMC Trading', names: ['IMC Trading', 'imc'] },
  appliedHere: [
    { role: 'Graduate Software Engineer', at: DEC, state: 'sent', reached: 'applied', same: false, ...more },
  ],
  today: new Date(2026, 11, 23),
});

test('a “No” to having applied before, where the log has an application there', () => {
  const no = row(BEFORE, 'No', { ...APPLIED, by: 'you', could: 'Yes', expected: 'Yes', agrees: false });
  const [f, ...rest] = look([no], sentHere());
  assert.equal(rest.length, 0);
  assert.equal(`${f.level} ${f.kind}`, 'first before');
  assert.equal(f.saw, 'Previously applied says “No”.');
  assert.equal(f.should, 'You applied to IMC Trading on 13 December (Graduate Software Engineer).');
  assert.deepEqual(f.fix, { label: 'Change it to Yes', was: 'No' });
  assert.equal(f.by, 'typed by you');
  // A year other than this one is said, a role nobody knows isn't, and a list without a plain Yes has no button.
  const old = look([{ ...no, could: '' }], sentHere({ at: Date.UTC(2025, 9, 2, 12), role: '' }))[0];
  assert.equal(old.should, 'You applied to IMC Trading on 2 October 2025.');
  assert.equal(old.fix, null);
  // "Is this your first application to us?" is the other way about.
  const first = row('Is this your first application to IMC?', 'Yes', { ...APPLIED, by: 'page', could: 'No' });
  const [g] = look([first], sentHere());
  assert.equal(g.saw, '“Is this your first application to IMC?” says “Yes”.');
  assert.equal(g.fix.label, 'Change it to No');
  // "I have not previously applied to IMC" is too.
  const never = row('I have not previously applied to IMC', 'Yes', { ...APPLIED, by: 'page', could: 'No' });
  assert.equal(look([never], sentHere())[0].fix.label, 'Change it to No');
  // Another firm the question names is called what it is.
  const both = { ...no, question: 'Have you previously applied to IMC or IMC Financial Markets?' };
  const [other] = look([both], sentHere({ firm: 'IMC Financial Markets' }));
  assert.equal(other.should, 'You applied to IMC Financial Markets on 13 December (Graduate Software Engineer).');
  // On a step left behind there is nothing to press.
  const [behind] = look([], sentHere(), { earlier: [step(2, [no])] });
  assert.equal(behind.where.step, 'step 2');
  assert.equal(behind.row, null);
  assert.equal(behind.fix, null);
});

test('having applied before: no word where the log doesn’t say so for certain', () => {
  const no = (question, value = 'No') => row(question, value, { ...APPLIED, by: 'you' });
  const none = (rows, ctx) => assert.deepEqual(look(rows, ctx), []);
  none([no(BEFORE)]);
  none([no(BEFORE)], { ...sentHere(), appliedHere: undefined });
  none([no(BEFORE, 'Yes')], sentHere());
  none([no('Is this your first application to IMC?')], sentHere());
  // Not in the time it asks of, not this role, a firm of another name, and what may be this very application.
  none([no('Have you applied to IMC in the last 12 months?')], sentHere({ at: Date.UTC(2025, 6, 1) }));
  none([no('Have you applied for this role before?')], sentHere());
  none([no('Have you applied to Optiver before?')], sentHere());
  none([no(BEFORE)], sentHere({ same: null, own: true }));
  // Nor one the log can't tell of: turned down, for another role, a like name's, or only pressed.
  none([no('Have you previously applied to IMC and been unsuccessful?')], sentHere());
  none([no('Have you applied to the IMC Trading Intern position before?')], sentHere());
  none([no(BEFORE)], sentHere({ firm: 'IMC Financial Markets' }));
  none([no(BEFORE)], sentHere({ state: 'pressed', reached: 'filled' }));
  // Your own custom answer is yours.
  none([{ ...no(BEFORE), type: 'custom', by: 'rules' }], sentHere());
  // A box for the details isn't the question, and an answer kept from the background isn't read.
  none([no('If yes, please tell us which role', 'N/A')], sentHere());
  none([{ ...no(BEFORE, ''), state: 'filled', hidden: 'private' }], sentHere());
});

const ROLES = [
  { company: 'IMC Trading', role: 'Quant Analyst Internship 2027 (R-10223)' },
  { company: 'IMC', role: 'Quantitative Researcher - Graduate' },
  { company: 'Optiver', role: 'Marketing Intern' },
];
const LETTER = 'Cover letter';
const forRole = (role, text, more = {}, ctx = {}) =>
  look([essay(LETTER, `${text} Thank you for reading this.`, more)], { roles: ROLES, ...ctx }, { role });

test('a letter for another role at this employer is said', () => {
  const [f, ...rest] = forRole('Data Engineer', 'I am applying for the Quant Analyst internship at IMC.', {
    by: 'you',
  });
  assert.equal(rest.length, 0);
  assert.equal(`${f.level} ${f.kind}`, 'first role');
  assert.equal(f.saw, '“I am applying for the Quant Analyst internship at IMC.”');
  assert.equal(f.should, 'This application is for Data Engineer.');
  assert.equal(
    f.say,
    '“Cover letter” speaks of the Quant Analyst internship, and this application is for Data Engineer',
  );
  assert.deepEqual(
    kinds(forRole('Data Engineer (R-10555)', 'I am very interested in the Quantitative Research role.')),
    ['check role'],
  );
  assert.deepEqual(
    kinds(forRole('Quantitative Trader', 'Please accept my application for the Quantitative Researcher job in Leeds.')),
    ['first role'],
  );
});

test('a role it is right to name, or hardly one, is no finding', () => {
  const none = (...args) => assert.deepEqual(forRole(...args), [], args[1]);
  none('Quant Analyst', 'I am applying for the Quant Analyst internship.');
  none('Quantitative Analytics Intern', 'I am applying for the Quant Analyst internship.');
  none('', 'I am applying for the Quant Analyst internship.');
  none('Summer Internship 2027', 'I am applying for the Quant Analyst internship.');
  none('Data Engineer', 'I am applying for the summer internship at IMC.');
  none('Data Engineer', 'I am applying for the Data Engineer role.');
  // Something you did or applied for, both roles in one breath, or another firm's.
  none('Data Engineer', 'Last summer I was a Quant Analyst intern, and I liked the work.');
  none('Data Engineer', 'I also applied for the Quant Analyst internship last year.');
  none('Data Engineer', 'My application for the Data Engineer role follows one for the Quant Analyst internship.');
  none('Data Engineer', 'I am applying for the Marketing internship.');
  // A kind of work, no job of theirs.
  none('Risk Analyst', 'I am interested in marketing roles and in quant analyst positions that touch risk.');
  none('Risk Analyst', 'I am interested in a quant analyst role one day, and in the quant side of this one.');
  // The advert speaks of that role itself.
  none(
    'Trading Programme Europe',
    'I am applying for the Quant Analyst internship.',
    {},
    { posting: 'You join as a Quantitative Analyst intern on our desk.' },
  );
  // A question about other roles.
  const other = essay(
    'Which other roles are you interested in?',
    'I am interested in the Quant Analyst internship as well.',
  );
  assert.deepEqual(look([other], { roles: ROLES }, { role: 'Data Engineer' }), []);
});

/* ----------------------------------------------------------------- length */

test('longer than the question says: 142 words under “in 100 words”, never 103', () => {
  const q = 'Why us? (100 words)';
  assert.deepEqual(look([essay(q, words(103))]), []);
  const [f] = look([essay(q, words(142))]);
  assert.equal(`${f.level} ${f.kind}`, 'first limit');
  assert.equal(f.saw, '142 words, and the question asks for 100.');
  assert.equal(f.should, '');
  assert.equal(f.say, '“Why us? (100 words)” is 142 words, and the question asks for 100');
});

test('the limits real forms state are read, wherever they state them', () => {
  const over = (question, n, more) => kinds(look([essay(question, words(n), more)]));
  for (const [question, more] of [
    ['In 150 words, tell us why you applied', {}],
    ['Why this role?', { help: 'Please limit your response to 150 words.' }],
    ['Why this role? (max. 150 words)', {}],
    ['Why this role?', { placeholder: '150 words or less' }],
    ['Why this role?', { help: 'Up to 150 words.' }],
    ['Why this role? (no more than 150 words please)', {}],
  ]) {
    assert.deepEqual(over(question, 190, more), ['first limit'], question + JSON.stringify(more));
    assert.deepEqual(over(question, 150, more), [], question + JSON.stringify(more));
  }
  assert.deepEqual(over('What interests you? (255 char limit)', 60), ['first limit']);
  assert.deepEqual(over('In 150 characters or fewer, describe yourself', 24), []);
});

test('no limit is made out of a box, a counter, a rough length or somebody else’s number', () => {
  const quiet = (question, n, more) => assert.deepEqual(look([essay(question, words(n), more)]), [], question);
  quiet(WHY, 500, { maxLength: 200 });
  quiet(WHY, 60, { help: '305 / 5000 characters' });
  quiet(WHY, 60, { help: '12 words remaining' });
  quiet(WHY, 330, { help: 'Answers are typically 100-300 words.' });
  // Well over what is usual is worth a look, and no rule of theirs is made of it.
  const [f] = look([essay(WHY, words(500), { help: 'Answers are typically 100-300 words.' })]);
  assert.equal(`${f.level} ${f.saw}`, 'check 500 words, and the question suggests 100 to 300.');
  const said = (q, n) => look([essay(q, words(n))]).map((x) => `${x.level} ${x.saw}`)[0];
  assert.equal(said('Why us, in about 100 words?', 142), 'check 142 words, and the question suggests 100.');
  assert.equal(said('Why us? (recommended length: 100 words)', 142), 'check 142 words, and the question suggests 100.');
  assert.equal(said('Why Technology (max. 200 words).', 242), 'first 242 words, and the question asks for 200.');
  // “Tell us about…” is not “about 100 words”.
  assert.equal(said('Tell us about a project (100 words)', 142), 'first 142 words, and the question asks for 100.');
  quiet('What is your typing speed? (words per minute)', 60);
  quiet('Tell us about two projects (100 words each)', 180);
  quiet('Describe yourself in a few sentences', 120);
  quiet('What do you make of our 10,000 word report?', 80);
});

test('under a stated minimum is worth checking, not wrong', () => {
  const q = 'Why us? (minimum 100 words)';
  assert.deepEqual(kinds(look([essay(q, words(40))])), ['check limit']);
  assert.deepEqual(look([essay(q, words(99))]), []);
  assert.equal(
    look([essay('Why us? (100-150 words)', words(40))])[0].saw,
    '40 words, and the question asks for at least 100.',
  );
});

/* ------------------------------------------------- gaps, blanks and doubts */

test('a gap left to fill in is said, and what a person writes in brackets isn’t one', () => {
  const [f] = look([essay('Cover letter', 'Dear team,\nI am applying to [company] because of its people.')]);
  assert.equal(`${f.level} ${f.kind}`, 'first placeholder');
  assert.match(f.saw, /applying to \[company\] because/);
  assert.equal(f.should, '“[company]” is still to be filled in.');
  for (const text of [
    'My paper [1] showed that arrays such as x[i] can be read in one pass, twice as fast.',
    'I built a TODO app in my first year and had two hundred users by the spring term.',
    'I came up with the company name for our student start-up and drew its first logo.',
  ])
    assert.deepEqual(look([essay('Tell us about a project', text)]), [], text);
});

test('what must be answered and isn’t, and what the page turns down, in one finding', () => {
  const [f, ...rest] = look([
    row('Right to work', '', { required: true }),
    row('Date of birth', '', { required: true, hidden: 'private' }),
    row('I agree to the terms', '', { required: true, kind: 'checkbox' }),
    row('Notice period', '', { required: true }),
    row('Middle name', ''),
    row('Postcode', '1', { by: 'you', said: 'Enter a UK postcode.' }),
  ]);
  assert.equal(rest.length, 0);
  assert.equal(`${f.level} ${f.kind}`, 'first blank');
  assert.equal(f.saw, '“Right to work”, “Date of birth”, “I agree to the terms” and 1 more are required and empty.');
  assert.equal(f.should, 'The page turns down “Postcode”: “Enter a UK postcode”.');
  // A box that was empty when the page complained, and is filled now; and an empty one nobody asks for.
  assert.deepEqual(look([row('City', 'London', { said: 'This field is required' }), row('Middle name', '')]), []);
  // Greenhouse ties a box's own question to it as if it were an error: no complaint.
  const own = 'Please provide your target start date.';
  assert.deepEqual(look([row(own, '01/06/2027', { said: own })]), []);
  // Two boxes of one name are said once; one with no words of its own goes by what it was taken for, or none.
  const empty = (question, more) => row(question, '', { required: true, ...more });
  const [g] = look([empty('Country'), empty('Country'), empty('text', { label: 'text' }), empty('Select One')]);
  assert.equal(g.saw, '“Country” and “a box with no question” are required and empty.');
});

test('a choice of two ticks is made with one, and a sign-up marked required is yours to say', () => {
  // Thales: both halves required, and only one of them can be ticked.
  const tick = (question, value, more) => row(question, value, { kind: 'checkbox', required: true, ...more });
  const [yes, no] = [
    'I have read the Privacy Notice and I agree to the use of AI.',
    'I have read the Privacy Notice and I do not agree to the use of AI.',
  ];
  assert.deepEqual(look([tick(yes, ''), tick(no, 'Yes', { by: 'you' })]), []);
  assert.deepEqual(kinds(look([tick(yes, ''), tick(no, '')])), ['first blank'], 'neither ticked');
  assert.deepEqual(kinds(look([tick(yes, 'Yes', { by: 'you' }), tick('I agree to the terms', '')])), ['first blank']);
  const other = 'I want to be considered for other Job Opportunities.';
  const [f] = look([tick(other, '', { about: 'optin', hidden: 'private' })]);
  assert.equal(
    `${f.level} ${f.saw}`,
    'check “I want to be considered for other Job…” is marked required and isn’t ticked.',
  );
  assert.equal(f.should, 'Whether to tick is up to you.');
  // Marked required by the page, and asked only of some.
  const [g] = look([row('If you selected “No”, please give your current immigration status', '', { required: true })]);
  assert.equal(g.level, 'check');
  assert.match(g.saw, /^“If you selected “No”, please give your current…” is marked required and isn’t answered\.$/);
  assert.equal(g.should, 'Answer it if it applies to you.');
  const said = { required: true, said: 'Tell us your status.' };
  assert.deepEqual(
    kinds(look([row('If not, your immigration status', '', said)])),
    ['first blank'],
    'the page asks for it',
  );
});

test('a sign-up box beside the form, and the end of a job you still have, aren’t missing from it', () => {
  const city = row('City', 'London');
  const need = { required: true, section: 'Sign up for job alerts', type: 'optIn' };
  const signUp = [
    row('Email', '', { ...need, kind: 'email' }),
    row('Region of residence', '', { ...need, kind: 'select' }),
    row('I consent to alerts', '', { ...need, kind: 'checkbox', about: 'optin' }),
  ];
  assert.deepEqual(look([city, ...signUp]), []);
  // A list of yours to choose from in the application itself is (Markel's “Permission”).
  const permission = row('Permission', '', { required: true, section: 'Documents', type: 'optIn', kind: 'select' });
  assert.deepEqual(kinds(look([city, permission, ...signUp])), ['first blank']);

  const job = (end, current) => [
    row('Company', 'Finch & Partners', { type: 'exp.company' }),
    row('To', end, { type: 'exp.end', required: true }),
    row('I currently work here', current, { type: 'exp.current', kind: 'checkbox' }),
  ];
  const [now] = look([...job('08/2025', ''), ...job('', 'Yes')]);
  assert.equal(now.level, 'check');
  assert.equal(now.should, 'Answer it if it applies to you.');
  assert.equal(look([...job('', ''), ...job('', 'Yes')])[0].level, 'first', 'the one before it has ended');
});

test('the AI’s own doubt, while what it doubts is still there', () => {
  const text = 'I led a team of 40 volunteers and wrote the rota in Kafka over two summers.';
  const run = (...warnings) => ({
    items: [{ question: 'Tell us about yourself', value: text, warnings, filled: true }],
  });
  const say = (value, ...w) => look([essay('Tell us about yourself', value, { by: 'you' })], { run: run(...w) });
  const [f] = say(text, 'check this is true: 40 isn’t in your material');
  assert.equal(`${f.level} ${f.kind}`, 'check doubt');
  assert.match(f.saw, /team of 40 volunteers/);
  assert.equal(f.should, '40 isn’t in your CV or profile. Is it right?');
  assert.match(say(text, 'check this is true: your material doesn’t mention kafka')[0].should, /don’t mention Kafka/);
  assert.match(
    say(text, 'check this is true: “I led a team of 40 volunteers”')[0].saw,
    /^“I led a team of 40 volunteers”$/,
  );
  assert.match(say(text, 'check this is true (the fact check couldn’t run)')[0].should, /couldn’t run/);
  // You changed that part, or the answer it was said of.
  const mine = 'I led a team of volunteers and wrote their rota over two long summers.';
  for (const w of [
    'check this is true: 40 isn’t in your material',
    'check this is true: “I led a team of 40 volunteers”',
    'check this is true: your material doesn’t mention kafka',
    'check this is true (the fact check couldn’t run)',
  ])
    assert.deepEqual(say(mine, w), [], w);
  // How it was cut, or how it sounds, is no doubt of its truth.
  assert.deepEqual(say(text, 'shortened to fit the limit'), []);
});

/* --------------------------------------------------------- worth a line */

test('an optional “Why us?” left empty, and a letter that isn’t attached, are worth a line', () => {
  const [f] = look([essay('Why IMC?', '', { by: '' })]);
  assert.equal(`${f.level} ${f.kind}`, 'check worth');
  assert.equal(f.saw, '“Why IMC?” is empty.');
  assert.equal(f.should, 'It’s optional, but worth answering.');
  assert.equal(f.right, 'Leave it empty');
  assert.deepEqual(look([essay('Anything else you would like to add?', '', { by: '' })]), []);
  const letterBox = row('Cover letter', '', { kind: 'file', type: 'file.coverLetter' });
  assert.deepEqual(look([letterBox]), []);
  const ready = [{ company: 'IMC Trading', files: ['l.pdf'], ready: true }];
  assert.deepEqual(kinds(look([letterBox], { letters: ready })), ['check worth']);
});

test('one fact given two ways, each with its step', () => {
  const mail = (value) => row('Email', value, { type: 'email', label: 'Email' });
  const earlier = [step(2, [mail('alex.morgan@example.com')])];
  const more = { earlier, progress: { step: 5, total: 5 } };
  const [f] = look([mail('alex@example.org')], {}, more);
  assert.equal(`${f.level} ${f.kind}`, 'check twice');
  assert.equal(`${f.saw} ${f.should}`, 'Email is “alex.morgan@example.com” on step 2 and “alex@example.org”.');
  assert.equal(f.right, 'Both are right');
  assert.ok(f.row, 'it goes to the one on this page');
  assert.deepEqual(look([mail('Alex.Morgan@example.com')], {}, more), []);
});

/* ------------------------------------------------------- order, ids, hidden */

test('what to put right comes first, in the page’s order, then what is worth checking', () => {
  const list = look(
    [
      essay('Why us? (minimum 100 words)', words(20)),
      row('School', 'Concordia University', { ...SCHOOL, expected: 'University College London' }),
      row('Right to work', '', { required: true }),
      essay('Why us? (100 words)', words(142)),
    ],
    {},
    { earlier: [step(1, [essay('Cover letter', 'I want to join [company] this summer, for its people.')])] },
  );
  assert.deepEqual(kinds(list), ['first placeholder', 'first profile', 'first limit', 'first blank', 'check limit']);
  assert.equal(list[0].where.step, 'step 1');
  assert.equal(list[0].row, null, 'a step left behind has nothing to go to');
});

test('a finding’s id is its question and its value: the same at each read, another once the answer changes', () => {
  const at = (value, id, more) => look([essay(WHY, value, { id, ...more })])[0].id;
  const text = 'I am excited to join Optiver and its trading floor this summer.';
  assert.equal(at(text, 'a1'), at(text, 'b2'));
  assert.notEqual(at(text, 'a1'), at(`${text} Truly.`, 'a1'));
  assert.ok(at(text.repeat(40), 'a1').length < 80);
  assert.ok(!at(text, 'a1').includes('Optiver'));
});

test('a private or secret answer is never looked into', () => {
  const back = { hidden: 'private', kind: 'textarea', agrees: false, expected: 'No', said: 'Not “autism” again' };
  const list = look([row('Any adjustments? (10 words)', 'I want to join Optiver [company]', back)]);
  assert.ok(!JSON.stringify(list).match(/Optiver|autism|\[company\]/));
});

/* ----------------------------------------------------- what was looked at */

test('what was checked and what wasn’t, counted and in words', () => {
  const some = (n) => Array.from({ length: n }, (_, i) => row(`Q${i}`, 'yes'));
  const at = (now, before, rows = some(4), more = {}) =>
    covered(view(rows, { progress: { step: now, total: 5 }, earlier: before.map((n) => step(n, some(10))), ...more }));
  const r = at(5, [2, 3, 4]);
  assert.equal(r.said, 'Checked 34 answers on steps 2 to 5.');
  assert.deepEqual(r.steps, [2, 5]);
  assert.deepEqual(r.unseen, ['Step 1 wasn’t seen.']);
  assert.equal(at(5, [2, 4]).said, 'Checked 24 answers on steps 2, 4 and 5.');
  assert.deepEqual(at(5, [2, 4]).unseen, ['Steps 1 and 3 weren’t seen.']);
  assert.deepEqual(at(2, [1]).unseen, []);
  assert.equal(covered(view(some(1))).said, 'Checked 1 answer on this page.');
  // The site's own review page, its answers as text.
  const review = at(5, [1, 2, 3, 4], []);
  assert.equal(review.said, 'Checked 40 answers on steps 1 to 4.');
  assert.deepEqual(review.unseen, ['Read from the steps before this page.']);
  assert.deepEqual(covered(view(some(1), { unread: 1, more: true })).unseen, [
    'Part of this page couldn’t be read.',
    'This page has more boxes than JobToFill reads.',
  ]);
  assert.match(covered(view(some(1), { company: '' }), { names: ['Optiver'] }).unseen[0], /doesn’t know whose/);
  assert.deepEqual(covered(view(some(1), { company: '' })).unseen, [], 'nothing to look for, so nothing missed');
  const hidden = [...some(2), row('Gender', '', { hidden: 'private', state: 'filled' })];
  assert.equal(
    covered(view(hidden)).said,
    'Checked 2 answers on this page.',
    'what it doesn’t look into isn’t counted',
  );
});

/* -------------------------------------------------------- the background's */

let store;
beforeEach(() => {
  installChrome();
  store = JTF.store;
});

/** The background's half over a given view and log. */
async function background(shown, { log = [], letters = [], run = null, aboutHere } = {}) {
  await chrome.storage.local.set({ history: log, letters });
  const { profile } = await store.getActive();
  Object.assign(profile.contact, PROFILE.contact);
  let reads = 0;
  const read = async (_tab, opts) => {
    assert.equal(opts, undefined, 'never `fresh`: a panel that is watching has read it already');
    reads++;
    return { ...shown, profileId: profile.id };
  };
  return { ...create({ store, sheets: { read }, aiRun: async () => ({ run }), aboutHere }), reads: () => reads };
}
const LOG = [{ id: 'h1', date: Date.now(), url: 'https://optiver.example/1', company: 'Optiver', role: 'Trader' }];
const JOIN = 'I am excited to join Optiver and its trading floor this summer.';

test('look(): the findings of a tab, without those you said are right', async () => {
  const v = view([essay(WHY, JOIN)]);
  const b = await background(v, { log: LOG });
  const r = await b.look(7);
  assert.equal(b.reads(), 1);
  assert.equal(r.first, 1);
  assert.equal(r.shown, 'last');
  assert.equal(r.busy, false);
  assert.deepEqual(r.seen, { answers: 1, steps: null });
  assert.deepEqual(kinds(r.findings), ['first employer']);
  v.fine = [r.findings[0].id];
  const again = await b.look(7);
  assert.equal(again.first, 0);
  assert.deepEqual(again.findings, []);
  assert.deepEqual(await b.handlers['jtf:look']({ tabId: 7 }), again);
  assert.deepEqual(await (await background({ error: 'No' })).look(7), { error: 'No' });
});

test('whose application it is, from its own entry in the log, though that was written since the last look', async () => {
  const v = view([essay(WHY, JOIN)], { company: '' });
  const b = await background(v, { log: LOG });
  const before = await b.look(7);
  assert.deepEqual(before.findings, []);
  assert.match(before.unseen[0], /doesn’t know whose application this is/);
  const own = { id: 'a1', date: Date.now(), url: v.url, company: 'IMC Trading', role: 'Trading Intern' };
  await chrome.storage.local.set({ history: [own, ...LOG] });
  assert.match(await b.line(7), /names Optiver, and this application is to IMC Trading/);
  const after = await b.look(7);
  assert.equal(after.company, 'IMC Trading');
  assert.deepEqual(after.unseen, []);
});

test('look(): before the last step only what is wrong on its face; nothing on a form nobody has begun', async () => {
  const rows = [essay(WHY, JOIN), row('City', '', { required: true }), essay('Why IMC?', '', { by: '' })];
  const early = await (await background(view(rows, { final: false }), { log: LOG })).look(7);
  assert.equal(early.shown, 'step');
  assert.deepEqual(kinds(early.findings), ['first employer']);
  const last = await (await background(view(rows), { log: LOG })).look(7);
  assert.deepEqual(kinds(last.findings), ['first employer', 'first blank', 'check worth']);
  const none = await (await background(view(rows.slice(1)), { log: LOG })).look(7);
  assert.equal(none.shown, '');
  assert.deepEqual(none.findings, []);
  const page = await (await background(view(rows, { application: false }), { log: LOG })).look(7);
  assert.equal(page.shown, '', 'no application');
});

test('line(): one sentence for a toast, with the count of the rest', async () => {
  const school = row('School', 'Concordia University', { ...SCHOOL, expected: 'University College London' });
  const say = async (rows, opts) => (await background(view(rows), { log: LOG, ...opts })).line(7);
  assert.equal(
    await say([school]),
    'Last look: School says “Concordia University”, your profile says University College London. Open JobToFill beside the page to put it right.',
  );
  assert.equal(
    await say([school, essay(WHY, JOIN), essay('Why us? (10 words)', words(40))]),
    'Last look: School says “Concordia University”, your profile says University College London. 2 more things look wrong. Open JobToFill beside the page to put them right.',
  );
  assert.equal(await say([essay('Why IMC?', '', { by: '' }), row('A', 'b'), row('City', '', { required: true })]), '');
  assert.equal(await say([school], { run: { status: 'running', items: [] } }), '', 'not while the AI is at work');
});

test('look(): what the log has of this employer, and the other roles there', async () => {
  const asks = [];
  const aboutHere = async (tab, profile) => {
    asks.push([tab, profile.id]);
    return { ...sentHere({ at: Date.now() - 86400e3 }), today: undefined };
  };
  const rows = [
    row(BEFORE, 'No', { ...APPLIED, by: 'you' }),
    essay(LETTER, 'I am applying for the Quant Analyst internship.'),
  ];
  const v = view(rows, { role: 'Data Engineer' });
  const log = [
    { id: 'h2', date: Date.now(), url: 'https://imc.example/2', company: 'IMC', role: 'Quant Analyst Internship' },
  ];
  const r = await (await background(v, { log, aboutHere })).look(7);
  assert.deepEqual(kinds(r.findings), ['first before', 'first role']);
  assert.deepEqual(asks[0][0], { id: 7, url: v.url, title: 'Apply' });
  // This job under another name, in its own entry of the log or one of its address, is no other job.
  for (const own of [{ id: 'a1' }, { url: `${v.url}?step=2`, id: 'h3' }]) {
    const job = view([rows[1]], { role: 'Data Engineer', url: 'https://job-boards.greenhouse.io/imc/jobs/4412345' });
    const known = [{ ...log[0], url: 'https://job-boards.greenhouse.io/imc/jobs/4412345/apply', ...own }];
    if (own.url) known[0].url = `${job.url}?gh_src=x`;
    assert.deepEqual((await (await background(job, { log: known })).look(7)).findings, []);
  }
});
