'use strict';
// What the AI is never sent stays unsent, by every way a page's words, a saved answer or an earlier answer has into a
// prompt (tests/e2e/unsent.test.mjs reads the requests themselves).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseHTML } = require('linkedom');
const { load, flat } = require('./helpers');

const JTF = load();
for (const f of ['ai', 'letter', 'answers', 'jobpage', 'cvtex', 'discover', 'discover-outreach'])
  require(path.join(__dirname, '..', '..', 'extension', 'lib', f + '.js'));
const A = JTF.answers;
const FIXTURES = path.join(__dirname, '..', 'fixtures');
const TODAY = new Date('2026-10-02').getTime();

function profile() {
  const p = JTF.fields.createProfile('Test');
  Object.assign(p.personal, {
    firstName: 'Ada',
    lastName: 'Lovelace',
    dob: '1990-12-10',
  });
  Object.assign(p.contact, { email: 'ada@example.com', phone: '7700 900123', phoneCountryCode: '+44' });
  Object.assign(p.address, { line1: '12 Sussex Gardens', city: 'London', postalCode: 'W2 1UL' });
  Object.assign(p.eeo, { gender: 'Female', race: 'Black or African American', disability: 'Yes, I have a disability' });
  return p;
}

/** Everything one run of answers sends, as one text; the model skips every question. */
async function sentBy(input, items) {
  const sent = [];
  const chat = async (messages) => {
    sent.push(...flat(messages).map((m) => m.content));
    return { json: { answers: [], unsupported: [] } };
  };
  await A.answer(chat, { profile: profile(), kit: {}, cvText: '', today: TODAY, ...input }, items);
  return sent.join('\n');
}

// One question of each withheld kind, with an answer that is found nowhere else.
const WITHHELD = {
  eeo: ['What is your sexual orientation?', 'Bisexual, answered at Hooli'],
  consent: ['I confirm that the information I have given is true', 'Confirmed by me at Hooli'],
  identity: ['What is your National Insurance number?', 'QQ 12 34 56 C'],
  secret: ['What is your bank account number?', '12345678'],
  legal: ['Have you ever been convicted of a criminal offence?', 'A caution in 2019 for trespass'],
  health: ['Do you need any reasonable adjustments for a medical condition?', 'Extra time, for epilepsy'],
};
const KIND = { legal: 'legal', health: 'health', eeo: 'eeo', consent: 'consent', identity: 'identity' };

/* ------------------------------------------- saved and earlier answers */

test('saved answers: one to a question the AI is never sent isn’t sent beside another question', async () => {
  const p = profile();
  p.customAnswers = [
    { question: 'T-shirt size', answer: 'Medium' },
    ...Object.values(WITHHELD).map(([question, answer]) => ({ question, answer })),
  ];
  // The form asks the private ones too, in the same words: each goes, with what was saved, only once its kind may.
  const items = [{ id: 'a', question: 'What size T-shirt would you like?', kind: 'text' }];
  for (const [question] of Object.values(WITHHELD)) items.push({ id: `b${items.length}`, question, kind: 'text' });
  const general = { profile: p, formKind: 'questionnaire', settings: { aiQuestionnaires: true } };
  const sent = await sentBy(general, items);
  assert.match(sent, /Q: T-shirt size\n {2}A: Medium/);
  for (const [kind, [question, answer]] of Object.entries(WITHHELD))
    assert.ok(!sent.includes(answer) && !sent.includes(question), `${kind}: ${question}`);
  // A kind switched on brings its saved answer; answer guidance, the legal and health ones.
  for (const kind of Object.keys(KIND)) {
    const on = await sentBy({ ...general, allow: { [kind]: true } }, items);
    for (const [other, [, answer]] of Object.entries(WITHHELD))
      assert.equal(on.includes(answer), other === kind, other);
  }
  const guided = await sentBy({ ...general, guidance: 'I had a caution in 2019.' }, items);
  assert.deepEqual(
    Object.keys(WITHHELD).filter((k) => guided.includes(WITHHELD[k][1])),
    ['legal', 'health'],
  );
});

test('saved answers: only those the form asks about go, whatever else is saved', async () => {
  const p = profile();
  // The last ones are private in words no list has.
  const saved = [
    ['T-shirt size', 'Medium'],
    ['Dietary requirements', 'Vegetarian, no nuts'],
    ['Favourite code editor', 'Neovim'],
    ['Internal team code', 'ALPHA'],
    ['What keeps you up at night?', 'My brother’s gambling'],
    ['Wen haben Sie zuletzt gewählt?', 'Die Zedpartei'],
    ['Reason for the gap', 'I was in rehab'],
  ];
  p.customAnswers = saved.map(([question, answer]) => ({ question, answer }));
  const general = { profile: p, formKind: 'questionnaire', settings: { aiQuestionnaires: true } };
  const with_ = async (...questions) => {
    const sent = await sentBy(
      general,
      questions.map((question, i) => ({ id: `q${i}`, question, kind: 'text' })),
    );
    return saved.map(([, answer]) => answer).filter((answer) => sent.includes(answer));
  };
  assert.deepEqual(await with_('What size top do you take?'), ['Medium']);
  assert.deepEqual(await with_('Which meal would you like at dinner?', 'Which IDE do you use?'), [
    'Vegetarian, no nuts',
    'Neovim',
  ]);
  assert.deepEqual(await with_('Which team are you in?'), ['ALPHA']);
  assert.deepEqual(await with_('What brings you here?', 'Name of your guest', 'How did you travel?'), []);
});

test('earlier answers: one to a question the AI is never sent isn’t offered as the candidate’s own words', async () => {
  const items = [{ id: 'a', question: 'Why do you want to work here, and what is your story?', kind: 'textarea' }];
  const tail = ' and I would be glad to tell you more about it if you ask me in an interview.';
  const bank = [
    { question: 'Why do you want to work here?', answer: `Because I like small teams${tail}`, company: 'Hooli', at: 1 },
    ...Object.values(WITHHELD).map(([question, answer]) => ({
      // Asked in one breath with something the AI may see, so that it reads as a similar question.
      question: `Why do you want to work here, and what is your story? ${question}`,
      answer: answer + tail,
      company: 'Hooli',
      at: 1,
    })),
  ];
  const input = { bank, job: { company: 'Acme', title: 'Analyst', description: 'A desk that trades bonds.' } };
  const sent = await sentBy(input, items);
  assert.match(sent, /Because I like small teams/);
  for (const [kind, [, answer]] of Object.entries(WITHHELD)) assert.ok(!sent.includes(answer), `${kind}: ${answer}`);
  const on = await sentBy({ ...input, allow: { health: true } }, items);
  assert.match(on, /Extra time, for epilepsy/);
  // Nor does anything of them count as the candidate's material for a check.
  assert.ok(!on.includes(WITHHELD.legal[1]));
});

/* ------------------------------------------------- the page's own text */

const page = (name) => parseHTML(fs.readFileSync(path.join(FIXTURES, name), 'utf8')).document;
// What tests/fixtures/unsent-*.html show in their forms and above them.
const ON_THE_PAGE =
  /Black or African American|I have a disability|Bisexual|protected veteran|Quaker|QQ 12|caution in 2019|ada@example|Signed in/;

test('a page’s words: the job above a half-filled form, and nothing the form or the site’s header shows', () => {
  for (const address of [
    'https://careers.example.com/jobs/trading-intern/apply',
    'https://globalcampus-acme.icims.com/jobs/93128/trading-intern/questions',
  ]) {
    const context = JTF.jobpage.applicationContext(page('unsent-application.html'), address);
    assert.match(context.pageText, /^Trading Intern\n\nAbout the role\n\nOur desk trades listed options/);
    assert.match(context.pageText, /Applications close when places are filled\.$/);
    assert.equal(JTF.jobpage.completeness(context.pageText), 'full');
    assert.doesNotMatch(JSON.stringify(context), ON_THE_PAGE);
    assert.equal(context.title, 'Trading Intern');
    if (context.posting) assert.match(context.posting.description, /Our desk trades[\s\S]*places are filled\.$/);
  }
  const step = JTF.jobpage.applicationContext(page('unsent-step.html'), 'https://careers.example.com/apply/step-2');
  assert.doesNotMatch(JSON.stringify(step), ON_THE_PAGE);
});

test('a page’s words: an advert around or below a form’s own questions keeps its prose', () => {
  const about = page('unsent-job.html').querySelector('.about').innerHTML;
  const read = (html) => JTF.jobpage.applicationContext(parseHTML(html).document, 'https://x.example.com/jobs/1');
  const search =
    '<label>Search <input name="q"></label><label>City <select><option>London</option><option>Leeds</option></select></label>';
  // PageUp's filters and advert in one form; a "Save job" box in the middle of one; a sign-up under it.
  const cut = about.indexOf('<h2>What you will do');
  for (const html of [
    `<html><body><form><div>${search}</div><h1>Trading Intern</h1><div>${about}</div></form></body>`,
    `<html><body><h1>Trading Intern</h1>${about.slice(0, cut)}<label><input type="checkbox"> Save job</label>${about.slice(cut)}</body>`,
    `<html><body><h1>Trading Intern</h1><div>${about}</div><form><label>Job alerts by email <input type="email"></label></form></body>`,
  ]) {
    const context = read(html);
    for (const part of [
      /Our desk trades/,
      /Lead one project from start/,
      /People who ask questions/,
      /places are filled/,
    ])
      for (const text of [context.pageText, context.posting && context.posting.description]) assert.match(text, part);
    assert.doesNotMatch(context.pageText, /Leeds|Save job|Job alerts/);
  }
});

test('a page’s words: a field the fill’s reader knows, in a component too, goes with what is around it', () => {
  const { document } = parseHTML(
    `<html><body><h1>Trading Intern</h1><p id="a">Pronouns <b id="odd">she/her</b></p><p>Ethnicity <x-list id="host"><i>Asian</i></x-list></p></body></html>`,
  );
  const inside = { getRootNode: () => ({ host: document.getElementById('host') }) };
  const read = (fields) => JTF.jobpage.applicationContext(document, 'https://x.example.com/jobs/1', fields).pageText;
  assert.match(read(), /she\/her[\s\S]*Asian/, 'nothing else says these are fields');
  assert.doesNotMatch(read([document.getElementById('odd'), inside]), /she|Asian/);
});

/* ------------------------------------- what is left of it all the same */

test('fromPage: the person’s own details and answers go, whatever let them in; an advert stays as it is', () => {
  const p = profile();
  p.customAnswers = [
    { question: 'National Insurance number', answer: 'QQ 12 34 56 C' },
    { question: 'Religion or belief', answer: 'Quaker' },
    { question: 'T-shirt size', answer: 'Medium' },
  ];
  const { text, own, page: clean } = A.fromPage(p);
  assert.equal(
    text(
      [
        'Applying as ADA@example.com, +44 (0)7700 900 123 (NI QQ123456C, born 10 December 1990)',
        'Living at 12 Sussex Gardens, W2 1UL',
        'Gender Female',
        'Female',
        'Veteran status',
        'Religion or belief: Quaker *',
        'Medium',
      ].join('\n'),
    ),
    [
      'Applying as (withheld), (withheld) (NI (withheld), born (withheld))',
      'Living at (withheld), (withheld)',
      'Gender',
      'Veteran status',
      'Religion or belief:',
      'Medium',
    ].join('\n'),
  );
  const advert = [
    'About the role',
    'We welcome everyone, whatever their gender, ethnicity, religion or disability. Female founders led our last three investments.',
    '• Work with Quaker Oats, Medium and other clients in London',
    'Diversity and inclusion matter here.',
    'Contact careers@example.com or 020 7946 0000 by 10 December 2026',
  ].join('\n');
  assert.equal(text(advert), advert);
  assert.equal(own(advert), advert);
  // A plain box nothing says is a field, holding what no profile says.
  assert.equal(
    own('About the role\n\nDo you have a disability?\n\nI would rather not say\n\nYou will build models.'),
    'About the role\n\n\n\nYou will build models.',
  );
  // The review of an application is no description of a job, however much of one it shows.
  assert.equal(own(`${advert}\nEmail ada@example.com\nPostcode W2 1UL`), '');
  // A heading of the page's own is no label, though it has a word of one; what a form's label holds goes with it.
  const headings = `Our values and beliefs
We put clients first and think long term
Household income and savings products
Price loans and savings for retail customers
Cultural heritage and museums team
Catalogue the collection and run three exhibitions
Trade union and works council relations
Prepare papers for the monthly council meeting
14 weeks’ maternity leave and 12 weeks’ parental leave
ID
REQ-2026-1974`;
  assert.equal(own(headings), headings);
  for (const label of [
    'Sexual orientation',
    'Religion or belief',
    'Marital status',
    'NI number',
    'Trade union membership',
  ])
    assert.equal(own(`${label}\nZed value\nWe trade bonds.`), 'We trade bonds.', label);
  const posting = { title: 'Analyst', source: 'page-text', description: 'Email ada@example.com\nPostcode W2 1UL' };
  assert.equal(clean({ url: 'https://a.example', posting, pageText: '' }).posting, null);
  const listed = clean({ title: 'Analyst', pageText: '', posting: { title: 'Analyst', description: advert } });
  assert.deepEqual(listed.posting, { title: 'Analyst', description: advert });
});

test('answers: a question’s own words never say what the person answered, the question before it included', async () => {
  const p = profile();
  p.eeo.veteran = 'I am a protected veteran';
  const items = [
    {
      id: 'a',
      question: 'Why do you want to work here?',
      kind: 'textarea',
      help: 'We will write to ada@example.com.',
      follows: { question: 'Veteran status I am a protected veteran Required', answer: '' },
    },
  ];
  const job = { company: 'Acme', title: 'Analyst', description: 'A desk that trades bonds.\nGender Female' };
  const sent = await sentBy({ profile: p, job }, items);
  assert.match(sent, /"follows": \{ ?"question": "Veteran status"/);
  assert.match(sent, /We will write to \(withheld\)\./);
  assert.match(sent, /A desk that trades bonds\.\nGender\n/);
  assert.doesNotMatch(sent.replace(/<candidate_material>[\s\S]*?<\/candidate_material>/g, ''), /ada@example|Female/);
});

test('a page’s address says where the job is, never who is applying', async () => {
  const L = JTF.letter;
  const signed =
    'https://ada:pw@jobs.acme.com/apply/step4;jsessionid=A1?email=ada%40example.com&jobId=R-12&token=8f3a#t=9';
  const context = {
    url: signed,
    title: 'Analyst',
    company: 'Acme',
    location: 'London',
    jobIds: ['R-12'],
    pageText: 'Signed in as Ada Lovelace\nGender Female',
  };
  const posting = { url: signed, title: 'Analyst', description: 'A desk that trades bonds.' };
  const sent = [];
  const chat = async (messages) => {
    sent.push(
      flat(messages)
        .map((m) => m.content)
        .join('\n'),
    );
    return { json: { same: true, confidence: 0.9, reason: 'same title' } };
  };
  await L.sameJob(chat, context, posting);
  assert.match(
    sent[0],
    /<page>\nAddress: https:\/\/jobs\.acme\.com\/apply\/step4\?jobId=R-12\nTitle: Analyst\nCompany: Acme\nLocation: London\nJob IDs: R-12\n<\/page>/,
  );
  assert.match(sent[0], /Description: A desk that trades bonds\./);
  const items = [{ id: 'a', question: 'Why do you want to work here?', kind: 'textarea' }];
  sent.push(await sentBy({ job: posting }, items));
  await L.analyse(chat, { ...posting, description: 'A desk that trades bonds. '.repeat(10) }, context);
  // …and a web search for it.
  await L.findOnline(chat, { context, posting });
  assert.equal(sent.length, 4);
  for (const s of sent) {
    assert.match(s, /https:\/\/jobs\.acme\.com\/apply\/step4\?jobId=R-12\b/);
    assert.doesNotMatch(s, /email=|8f3a|jsessionid|:pw@|t=9|Gender Female/);
  }
  const inJob = (url) => L.briefText(null, { title: 'Analyst', url }).match(/Address: (.*)/)[1];
  const [form, uuid] = ['https://app2.greenhouse.io/application_form', '5f2c1d7e-8b1a-4c3d-9e2f-0a1b2c3d4e5f'];
  assert.equal(inJob(`${form}/9f8e7d6c5b4a39281706f5e4d3c2b1a0`), `${form}/…`);
  assert.equal(inJob('https://jobs.acme.com/ada%40example.com/apply'), 'https://jobs.acme.com/…/apply');
  for (const url of [
    `https://jobs.lever.co/acme/${uuid}`,
    'https://a.wd3.myworkdayjobs.com/Jobs/job/London/Analyst_R-12',
  ])
    assert.equal(inJob(url), url);
  const ids = (url) => JTF.jobpage.applicationContext(parseHTML('<html><body></body></html>').document, url).jobIds;
  assert.deepEqual(ids('https://jobs.acme.com/apply?token=8f3a-1234'), []);
  assert.deepEqual(ids('https://boards.greenhouse.io/embed/job_app?for=acme&token=7012001'), ['7012001']);
});

/* ------------------------------------------------- what they wrote themselves */

const STORY =
  'I built a reconciliation tool in Python which checks forty thousand trades a night, and it is still used. ';
const HEADED = `Ada Lovelace
Date of birth: 10/12/1990
Passport number: 912345678
Nationality: British
Marital status: divorced

Dear Hooli Recruitment Team,

${STORY.repeat(6)}

Yours sincerely,
Ada Lovelace`;
const HEADER = /10\/12\/19|912345678|Nationality: British|divorced|Born/;

test('example letters and the contact line go without a date of birth, a passport number or a marital status', async () => {
  const L = JTF.letter;
  const kit = {
    contact: 'ada@example.com | +44 7700 900123 | Born 10/12/1990 | Nationality: British',
    samples: [{ name: 'Hooli', text: HEADED }, HEADED],
  };
  const analysis = L.cleanAnalysis(
    { role: 'Analyst', company: 'Acme', keywords: ['Python'], eligibility: ['Visa'] },
    {},
  );
  const posting = { title: 'Analyst', company: 'Acme', description: 'A desk that trades bonds. '.repeat(20) };
  const sent = {};
  const chat = async (messages, o) => {
    (sent[o.schema.name] ||= []).push(
      flat(messages)
        .map((m) => m.content)
        .join('\n'),
    );
    if (o.schema.name === 'letter_check') return { json: { unsupported: [] } };
    return {
      json: {
        issues: [],
        answers: [{ id: 'a', answer: STORY.trim(), evidence: [], basis: 'material', skip: null }],
        unsupported: [],
        salutation: 'Dear Acme Recruitment Team,',
        paragraphs: [{ text: STORY.repeat(3).trim(), evidence: [], posting: [] }],
        closing: 'Yours sincerely,',
      },
    };
  };
  const input = { profile: profile(), kit, cvText: '', posting, analysis, today: TODAY };
  const written = await L.write(chat, input);
  await L.shorten(chat, input, written, 40);
  await L.eligibility(chat, analysis, input.profile, kit, '');
  const items = [{ id: 'a', question: 'What project are you proudest of?', kind: 'textarea' }];
  await A.answer(chat, { ...input, job: posting, allow: {} }, items);
  const all = Object.entries(sent);
  assert.ok(all.length >= 4, `${Object.keys(sent)}`);
  for (const [name, texts] of all) for (const text of texts) assert.doesNotMatch(text, HEADER, name);
  assert.match(sent.cover_letter[0], /--- Letter 1 ---\nAda Lovelace[\s\S]*Dear Hooli[\s\S]*--- Letter 2 ---/);
  assert.match(sent.cover_letter[0], /Contact: ada@example\.com \| \+44 7700 900123\n/);
  // The letter's own header is what they typed.
  assert.deepEqual(written.header.contact.slice(2), ['Born 10/12/1990', 'Nationality: British']);
  // One without any goes as it is, to the letter.
  const plain = [{ name: 'x', text: 'Dear Hooli,\n\n  I like  bonds.\n' }, 'Dear Acme,\nHello.'];
  assert.deepEqual(L.ownLetters({ samples: plain }), plain);
  // An email to a firm neither.
  const { text } = JTF.discoverOutreach.material({
    profile: profile(),
    kit: { ...kit, notes: 'NRIC: S7654321D' },
    cvText: HEADED,
  });
  assert.doesNotMatch(text, /10\/12\/19|912345678|Nationality: British|divorced|Born|S7654321D/);
  assert.match(text, /reconciliation tool/);
});

const BULLETS = [
  'Save the Children: ran a team of 12 fundraisers across four colleges',
  'Taught children: 30 pupils aged 8 to 11 every week',
  'Date of birth: 10/12/1990',
  'Bank account: churn model for a retail bank with AUC 0.87',
  'Digital Passport: a travel app in React with 3,000 users',
  'Dissertation on gender: a study of the pay gap in 300 firms',
  'Citizenship: taught Year 9 classes for a term',
];

test('a tailored CV: every bullet is whole, and what the AI wasn’t shown is back in its place', async () => {
  const L = JTF.letter;
  const details = {
    title: 'Personal Details',
    entries: [],
    lines: [
      { label: 'Date of birth', text: '10/12/1990' },
      { label: 'Marital status', text: 'divorced' },
    ],
  };
  const job = {
    heading: 'Babbage Labs',
    right: '2016 – 2020',
    subheading: 'Engineer',
    subright: 'Student ID: 20121234',
  };
  const master = {
    name: 'Ada Lovelace',
    contact: ['ada@example.com'],
    sections: [details, { title: 'Experience', entries: [{ ...job, bullets: BULLETS }], lines: [] }],
  };
  const analysis = L.cleanAnalysis({ role: 'Analyst', company: 'Acme', keywords: ['Python'] }, {});
  const sent = [];
  const tailor = (edit) =>
    L.tailor(
      async (messages) => {
        const said = flat(messages).map((m) => m.content);
        sent.push(said.join('\n'));
        return {
          json: { matches: [], changes: [], ...edit(JSON.parse(said[1].match(/<cv>\s*([\s\S]*?)\s*<\/cv>/)[1])) },
        };
      },
      { profile: profile(), kit: {}, cvText: '', master, analysis, today: TODAY },
    );
  const same = await tailor((cv) => cv);
  assert.deepEqual(
    same.cv.sections.map((s) => s.title),
    ['Personal Details', 'Experience'],
  );
  assert.deepEqual(same.cv.sections[0].lines, details.lines);
  assert.deepEqual(same.cv.sections[1].entries[0].bullets, BULLETS);
  assert.equal(same.cv.sections[1].entries[0].subright, 'Student ID: 20121234');
  assert.deepEqual([same.restored, same.changes, same.check.errors], [[], [], []]);
  // Claims nothing backs: the AI is told what the entry says, never the line it wasn't shown.
  const bold = await tailor((cv) => {
    cv.sections[0].entries[0].bullets = ['Led 40 engineers and made £4m', ...BULLETS.slice(0, 2)];
    return cv;
  });
  assert.ok(sent.length > 2, 'it was asked again');
  assert.ok(bold.cv.sections[1].entries[0].bullets.includes(BULLETS[2]), 'the detail is still in the CV');
  for (const s of sent) assert.doesNotMatch(s, /10\/12\/19|Date of birth|divorced|Marital|20121234|Personal Details/);
  assert.match(sent[0], /Save the Children: ran a team of 12 fundraisers across four colleges/);
});

test('relatives at the firm: that there are none may go; who and where is said once legal questions are the AI’s', async () => {
  const items = [{ id: 'a', question: 'Why this team?', kind: 'textarea' }];
  const p = profile();
  Object.assign(p.compliance, { relatives: 'Yes', relativesDetails: 'my uncle Bob Zedlace in Compliance' });
  assert.doesNotMatch(await sentBy({ profile: p }, items), /relatives|Zedlace/i);
  assert.match(await sentBy({ profile: p, allow: { legal: true } }, items), /relatives working .*: Yes \(my uncle Bob/);
  Object.assign(p.compliance, { relatives: 'No', relativesDetails: '' });
  assert.match(await sentBy({ profile: p }, items), /Has relatives working at this employer: No/);
});

test('an offer among a list’s boxes is never the AI’s to tick', async () => {
  const options = [
    'Email me about new jobs',
    'Large print',
    'Text me about new jobs',
    'Je souhaite recevoir vos offres',
  ];
  const items = [
    { id: 'a', question: 'Preferences', kind: 'checkboxes', options },
    { id: 'b', question: 'Which departments interest you?', kind: 'checkboxes', options: ['Marketing', 'Rates'] },
  ];
  const chat = async () => ({
    json: {
      answers: [
        { id: 'q1', answer: options, basis: 'inferred' },
        { id: 'q2', answer: ['Marketing', 'Rates'], basis: 'inferred' },
      ],
    },
  });
  const { answers } = await A.answer(chat, { profile: profile(), kit: {}, cvText: '', job: {}, today: TODAY }, items);
  assert.deepEqual(
    answers.map((x) => [x.id, x.value]),
    [
      ['a', ['Large print']],
      ['b', ['Marketing', 'Rates']],
    ],
  );
  // Nor to choose, where one of two answers is an offer.
  const how = { id: 'a', question: 'How long is this for?', kind: 'radio' };
  const pick = async (choices, answer) => {
    const reply = async () => ({ json: { answers: [{ id: 'q1', answer, basis: 'inferred' }] } });
    const input = { profile: profile(), kit: {}, cvText: '', job: {}, today: TODAY };
    return (await A.answer(reply, input, [{ ...how, options: choices }])).answers.map((x) => x.value);
  };
  assert.deepEqual(await pick(['The summer', 'Keep my application on file'], 'Keep my application on file'), []);
  assert.deepEqual(await pick(['The summer', 'Yes, and I can extend it'], 'Yes, and I can extend it'), [
    'Yes, and I can extend it',
  ]);
});
