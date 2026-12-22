// Whose answer is private (lib/redact.js: the one rule for snapshots, page maps and the panel), and the answers a page
// says back as text (content/given.js), on pages parsed by linkedom. tests/e2e/snapshot.test.mjs reads whole copies.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseHTML } = require('linkedom');
const { desc } = require('./helpers');
const { JTF, said } = require('./said');

/** The private kind of each question, asked in this order. */
const privacy = (questions) => {
  const descs = questions.map((q) => (typeof q === 'string' ? desc(q) : q));
  return JTF.redact.privateFields(descs, JTF.matcher.plan(descs, null).results);
};

/* ------------------------------------------------------------- the rule */

test('one rule for whose answer is private: by the rules’ type, else by the kind of question', () => {
  for (const q of [
    'Gender',
    'Pronouns',
    'Date of birth',
    'How old are you?',
    'Do you have any unspent convictions?',
    'Do you have a medical condition we should know about?',
    'National Insurance number',
    'NI number',
    'Passport number',
    'Social security number',
    'Religion',
    'Do you need any reasonable adjustments?',
    'Name of a referee',
  ])
    assert.deepEqual(privacy([q]), ['private'], q);
  for (const q of ['Card number', 'PIN', 'One-time code', 'IBAN', 'Security answer'])
    assert.deepEqual(privacy([q]), ['secret'], q);
  for (const q of [
    'First name',
    'Email',
    'City',
    'How did you hear about us?',
    'Do you require sponsorship?',
    'How many years of Swift experience do you have?',
    'Why do you want to work here?',
    'I would like to hear about future opportunities',
  ])
    assert.deepEqual(privacy([q]), [''], q);
});

test('a box for more on an answer is as private as the answer', () => {
  assert.deepEqual(privacy(['Do you have a disability?', 'If yes, please specify']), ['private', 'private']);
  assert.deepEqual(privacy(['Have you worked here before?', 'If yes, please specify']), ['', '']);
  assert.deepEqual(privacy(['Do you have a disability?', 'Describe a project you led']), ['private', '']);
  // However it asks, in whatever language: a box to write in that says nothing of its own.
  const after = (first, second) =>
    privacy([
      desc(first, { kind: 'radio', options: [{ text: 'Yes' }, { text: 'No' }] }),
      desc(second, { kind: 'textarea' }),
    ])[1];
  for (const more of [
    'Nature of condition',
    'If other, please specify',
    'I use another term (please state)',
    'Explanation',
    'Could you tell us a little more?',
    'Falls ja, bitte näher erläutern',
    'Si oui, précisez',
    'En caso afirmativo, especifique cuál',
    'Se sim, qual?',
    'Jeśli tak, proszę opisać',
  ])
    assert.equal(after('Do you have a disability?', more), 'private', more);
  for (const other of ['Why do you want to work here?', 'Cover letter', 'Notice period'])
    assert.equal(after('Do you have a disability?', other), '', other);
});

test('a code, a key and a bank’s number are secret, whatever they are called', () => {
  for (const q of [
    'Token',
    'Enter the token from your authenticator app',
    'API secret',
    'SWIFT',
    'SWIFT/BIC',
    'Sort code',
  ])
    assert.deepEqual(privacy([q]), ['secret'], q);
  for (const q of ['Driver’s licence number', 'TIN (if applicable)', 'Passport no.', 'Nat. Ins. no.'])
    assert.notDeepEqual(privacy([q]), [''], q);
  for (const q of ['How many years of Swift experience do you have?', 'Which token standards have you worked with?'])
    assert.deepEqual(privacy([q]), [''], q);
});

test('an ID number saved with its question goes however it is spaced; other saved answers stay', () => {
  const r = JTF.redact.redactor({
    customAnswers: [
      { question: 'National Insurance number', answer: 'QQ 12 34 56 C' },
      { question: 'How many units have you sold?', answer: 'AB1234567' },
    ],
  });
  for (const s of ['QQ123456C', 'qq 12 34 56 c', 'QQ-12-34-56-C'])
    assert.equal(r.text(`Yours: ${s}.`), 'Yours: [ID number].');
  assert.equal(r.strict('<b>QQ123456C</b>'), '<b>[ID number]</b>');
  assert.equal(r.text('XQQ123456C1 AB1234567'), 'XQQ123456C1 AB1234567');
});

test('your details go in every form a page writes them: dates in other languages, numbers in parts, soft hyphens', () => {
  const profile = {
    personal: { firstName: 'Nkechi', lastName: 'Fairweather', dob: '1998-02-09' },
    contact: { email: 'nkechi.fairweather@posthaus.example', phoneCountryCode: '+44', phone: '07700 900461' },
    customAnswers: [{ question: 'National Insurance number', answer: 'SN 48 21 07 B' }],
  };
  for (const date of [
    '9. Februar 1998',
    '9 février 1998',
    '9 de febrero de 1998',
    '09/02/98',
    '9-Feb-98',
    '1998年2月9日',
    '19980209',
  ])
    assert.match(said(`<p>Seen: ${date}.</p>`, { profile }).text, /^Seen: \[date of birth\]\.$/, date);
  assert.equal(said('<p>Your start: 9 March 1998</p>', { profile }).text, 'Your start: 9 March 1998');
  assert.equal(
    said('<p><span>SN</span> <span>48</span> <span>21</span> <span>07</span> <span>B</span></p>', { profile }).text,
    '[ID number]',
  );
  assert.doesNotMatch(said('<p>Nke\u00adchi Fair\u00adweather</p>', { profile }).text, /chi|weather/);
  for (const at of ['nkechi.fairweather<wbr>@posthaus.example', 'nkechi.fairweather\u200b@posthaus.example'])
    assert.doesNotMatch(said(`<p>Code sent to ${at}</p>`, { profile }).text, /nkechi|fairweather|posthaus/, at);
});

/* ------------------------------------------------ what the page says back */

test('a review’s answers, in each way pages lay them out', () => {
  const cases = {
    dl: ['<dl><dt>Gender</dt><dd>Female</dd></dl>', 'Gender|[private answer]'],
    'a table by rows': ['<table><tr><th>Religion</th><td>Quaker</td></tr></table>', 'Religion|[private answer]'],
    'two plain cells': [
      '<table><tr><td>Passport number</td><td>912345678</td></tr></table>',
      'Passport number|[ID number]',
    ],
    'a line': ['<p>Disability: Yes, I am dyslexic</p>', 'Disability: [private answer]'],
    'a question and its answer': ['<p>Do you have a disability? Yes</p>', 'Do you have a disability? [private answer]'],
    'two lines of one block': [
      '<p>Marital status: Civil partner<br>City: San Francisco</p>',
      'Marital status: [private answer]|City: San Francisco',
    ],
    'a table under “Question” and “Your answer”': [
      '<table><thead><tr><th>Question</th><th>Your answer</th></tr></thead><tbody><tr><td>Do you have any unspent convictions?</td><td>Yes, shoplifting</td></tr><tr><td>Why us?</td><td>The research</td></tr></tbody></table>',
      'Question|Your answer|Do you have any unspent convictions?|[private answer]|Why us?|[value]',
    ],
    'a table under the names of details': [
      '<table><tr><th>Name</th><th>Religion</th></tr><tr><td>Grace Hopper</td><td>Quaker</td></tr></table>',
      'Name|Religion|[name]|[private answer]',
    ],
    'a table whose rows start with a word for one': [
      '<table><tr><th>Document</th><th>Passport number</th><th>Expires</th></tr><tr><td>Passport number 2</td><td>812345679</td><td>2031</td></tr></table>',
      'Document|Passport number|Expires|[value]|[ID number]|[value]',
    ],
    'the label in bold': ['<p><b>Gender</b> Female</p>', 'Gender|[private answer]'],
    'the answer in bold': ['<p>Gender <strong>Female</strong></p>', 'Gender|[private answer]'],
    'a card': [
      '<div class="card"><div class="label">Ethnicity</div><div>Mixed White and Asian</div></div>',
      'Ethnicity|[private answer]',
    ],
    'an answer of several lines': [
      '<div><h4>Have you ever been convicted of a criminal offence?</h4><p>Yes</p><p>Shoplifting, in 2019</p></div>',
      'Have you ever been convicted of a criminal offence?|[private answer]|[private answer]',
    ],
    'a widget no scan knows, showing its answer': [
      '<div><div>Veteran status</div><button>I am a protected veteran</button></div><button>Next</button>',
      'Veteran status|[private answer]|Next',
    ],
    'the choices of one': [
      '<div><div>Veteran status</div><button>I am a protected veteran</button><button>I am not</button></div>',
      'Veteran status|I am a protected veteran|I am not',
    ],
    'the answer’s own Edit': [
      '<div><label>Which religion do you follow?</label><span>Quaker</span> <a href="#">Edit</a></div>',
      'Which religion do you follow?|[private answer]|Edit',
    ],
  };
  for (const [name, [html, text]] of Object.entries(cases)) assert.equal(said(html).text, text, name);
});

test('with several of your details in one list, what else you gave there goes too; the job’s own facts stay', () => {
  assert.equal(
    said(
      '<ul><li>Location: London</li><li>Salary: £45,000 pro rata</li></ul>' +
        '<dl><dt>Name</dt><dd>Grace Hopper</dd><dt>Phone</dt><dd>020 7946 0991</dd><dt>Expected salary</dt><dd>£52,250</dd><dt>Degree</dt><dd>BSc</dd></dl>',
    ).text,
    'Location: London|Salary: £45,000 pro rata|Name|[name]|Phone|[phone]|Expected salary|[value]|Degree|BSc',
  );
});

test('the page’s own words stay: prose, benefits, headings, a form’s questions and their help', () => {
  for (const html of [
    '<p>We are an equal opportunities employer: gender, race and disability play no part in who we hire.</p>',
    '<h3>Diversity</h3><p>We welcome applications from everyone.</p>',
    '<ul><li>Health insurance</li><li>25 days of holiday</li></ul>',
    '<h2>Equal opportunities</h2><p>Our hiring is monitored for fairness.</p>',
    '<h3>Health</h3><p>Private cover from day one</p>',
    '<h3>Diversity – a priority</h3><p>Disability: tell us if you need anything.</p>',
    '<p>Do you have a disability? Please tell us what would help.</p>',
    '<p>Gender (optional)</p><p>Please choose one</p>',
    '<p>Do you hold shares in a competitor? Applicants should also be aware that other holdings count.</p>',
  ]) {
    const plain = parseHTML(`<body>${html}</body>`).document;
    const lines = [...plain.querySelectorAll('p, h2, h3, li')].map((n) => n.textContent).join('|');
    assert.equal(said(html).text, lines, html);
  }
  for (const [html, text] of [
    ['<p>Gender <em>(optional)</em></p>', 'Gender|(optional)'],
    ['<p>Disability <a href="#">Read more</a></p>', 'Disability|Read more'],
    ['<p>Health <b>Insurance</b></p>', 'Health|Insurance'],
  ])
    assert.equal(said(html).text, text);
  assert.equal(
    said(
      '<div><label for="g">Gender</label><p>As on your passport</p><select id="g"><option value="">Select</option><option>Female</option></select></div>',
      { fields: [['g', 'Gender', 'select', [{ text: 'Select' }, { text: 'Female' }]]] },
    ).text,
    'Gender|As on your passport|Select|Female',
  );
});

test('a message that repeats what was typed says there was a value; the options of a list never change', () => {
  const box = (value, message) =>
    `<div><label for="a">Notice period in weeks</label><input id="a" value="${value}" aria-invalid="true" aria-describedby="e"><span id="e" class="error">${message}</span></div>`;
  assert.equal(
    said(box('97', '97 is too long. Please enter at most 26.'), { fields: [['a', 'Notice period in weeks']] }).text,
    'Notice period in weeks|[value] is too long. Please enter at most 26.',
  );
  assert.equal(
    said('<div><input id="n" value="52250"><p>You entered £52,250. Our range ends at 50,000.</p></div>', {
      fields: [['n', 'Salary expectation']],
    }).text,
    'You entered £[value]. Our range ends at 50,000.',
  );
  const far = '<main><p>Salary expectation</p><input id="n" value="52250"><i></i><input id="x" value=""></main>';
  assert.equal(said(`${far}<p>We budget 52,250 at most.</p>`).text, 'Salary expectation|We budget [value] at most.');
  // Far from the box, only what could be nobody else's: a number, an address, never one plain word.
  const { text } = said(
    '<p>Hello hopper@navy.example, you chose Python. Learn Python with us.</p><input id="m" value="hopper@navy.example"><div><input id="p" value="Python"></div>',
    {
      fields: [
        ['m', 'Email'],
        ['p', 'Favourite language'],
      ],
    },
  );
  assert.equal(text, 'Hello [email], you chose Python. Learn Python with us.');
  assert.equal(
    said('<label for="c">Are you married or in a civil partnership?</label><input id="c" value="civil partnership">', {
      fields: [['c', 'Are you married or in a civil partnership?']],
    }).text,
    'Are you married or in a civil partnership?',
    'a question’s own words are no answer, whatever was typed',
  );
  const list = said(
    '<input id="s" value="University of Oxford"><select id="u"><option>University of Oxford</option></select>',
    {
      fields: [
        ['s', 'Where did you study last?'],
        ['u', 'School', 'select', [{ text: 'University of Oxford' }]],
      ],
    },
  );
  assert.equal(list.text, 'University of Oxford');
});

test('what was typed goes in the forms a page says it back in: cut short, in words, by its first part', () => {
  const typed = (label, value, rest, kind = 'text') =>
    said(`<div><label for="a">${label}</label><input id="a" value="${value}"></div>${rest}`, {
      fields: [['a', label, kind]],
    }).text;
  assert.equal(
    typed('Full name', 'Folasade Adeyemi', '<p>Thanks Folasade, nearly there</p>'),
    'Full name|Thanks [name], nearly there',
  );
  assert.equal(
    typed('Email', 'folasade.adeyemi@posthaus.example', '<p>Signed in as folasade.adeyemi</p>'),
    'Email|Signed in as [email]',
  );
  assert.doesNotMatch(typed('Date of birth', '31/08/1997', '<p>You were born on 31 August 1997.</p>'), /1997|August/);
  assert.doesNotMatch(
    typed('Date of birth', '31/08/1997', '<p>31. August 1997 und 31 août 1997</p>'),
    /1997|August|août/,
  );
  const essay = 'After my mother lost her savings in 2009 I chose risk and never looked back at the bakery.';
  assert.doesNotMatch(
    typed('Why us?', essay, '<div class="card"><p>After my mother lost her savings in 2009 I…</p></div>'),
    /mother|savings/,
  );
  // Three boxes of one date, said in words by the message under them.
  const three = said(
    `<fieldset><legend>Date of birth</legend><label for="d">Day</label><input id="d" value="31"><label for="m">Month</label><input id="m" value="8"><label for="y">Year</label><input id="y" value="1997"></fieldset><p>31 August 1997 is less than 18 years ago</p>`,
    { fields: ['d', 'm', 'y'].map((id, i) => [id, `Date of birth ${['Day', 'Month', 'Year'][i]}`]) },
  );
  assert.match(three.text, /\|\[[\w ]+\] is less than 18 years ago$/);
  // The box is empty again, and the message still says what was in it.
  const emptied = (message) =>
    said(
      `<div><label for="a">National Insurance number</label><input id="a" value=""><span class="error">${message}</span></div>`,
      {
        fields: [['a', 'National Insurance number']],
      },
    ).text;
  assert.doesNotMatch(emptied('SN482107B is already used by another applicant.'), /482107/);
  assert.match(emptied('Enter it in the form QQ 12 34 56 C.'), /QQ 12 34 56 C/, 'an example of one stays');
});

test('the names of documents go, with their spaces; a posting’s title in a review stays', () => {
  for (const name of [
    'GP letter epilepsy.png',
    'BRP front Okonkwo.heic',
    'Autism diagnosis (Dr Osei).pdf',
    'Dyslexia assessment report (final) v2.docx',
  ])
    assert.doesNotMatch(said(`<ul><li>${name} · 1.1 MB</li></ul>`).text, /letter|BRP|Autism|Osei|Dyslexia/, name);
  assert.equal(said('<li>Grace Hopper passport scan.pdf</li>').text, '[file]');
  assert.equal(said('<p>Attached: my CV (final).docx</p>').text, 'Attached: [file]');
  assert.equal(said('<p>Your CV: ada cv.pdf (step 1)</p>').text, 'Your CV: [file] (step 1)');
  assert.equal(
    said('<p>Upload a .pdf or .docx, such as cv.pdf, here.</p>').text,
    'Upload a .pdf or .docx, such as [file], here.',
  );
  assert.equal(
    said(
      '<main><h1>Summer Analyst, Technology</h1><p>Ten weeks in the summer</p><div><h4>Gender</h4><p>Female</p></div></main>',
    ).text,
    'Summer Analyst, Technology|Ten weeks in the summer|Gender|[private answer]',
  );
});

test('a hundred thousand characters without a space are read in no time', () => {
  const { g } = said('<p>x</p>');
  const from = performance.now();
  for (const s of ['a'.repeat(1e5), '/'.repeat(1e5) + '?', `${'a'.repeat(1e5)}@`, `${'a-'.repeat(5e4)}.pdf`]) g.say(s);
  assert.ok(performance.now() - from < 1500, `${performance.now() - from} ms`);
});

test('a control’s name is read as its question and its answer; an address’s query goes', () => {
  const { g } = said('<p>x</p>');
  assert.equal(g.shows('Edit veteran status: I am a protected veteran'), 'Edit veteran status: [private answer]');
  assert.equal(g.shows('Edit work experience: Analyst'), 'Edit work experience: Analyst');
  assert.equal(
    g.shows('Resume at https://jobs.acme.example/continue?email=grace%40example.org&token=s3cr3t'),
    'Resume at https://jobs.acme.example/continue?[query]',
  );
  assert.equal(g.shows('grace@example.org is taken'), '[email] is taken');
  assert.equal(g.shows('Change gender, currently woman'), 'Change gender, currently [private answer]');
  assert.equal(g.shows('Edit religion (Rastafarian)'), 'Edit religion ([private answer])');
});
