// How well you speak your languages: read from your profile (or your CV), against any scale a form has, and which
// language each box of a form's language entries is about (lib/fields-personal.js, lib/matcher.js, lib/decide.js).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');

const { matcher, fields, decide } = load();

const NUMBERED = [
  'Select One',
  '1 - Elementary',
  '2 - Limited Working',
  '3 - Professional Working',
  '4 - Full Professional',
  '5 - Native or Bilingual',
];
const CEFR = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const PLAIN = ['Select One', 'Beginner', 'Intermediate', 'Advanced', 'Fluent'];

const speaker = (languages, more) => Object.assign(fields.createProfile('Test'), { languages }, more);

/** The option picked for a language said to be spoken like `said`, from a list; for a skill when one is asked. */
function pick(said, options, ctx) {
  const v = fields.resolve('lang.level', speaker(`French (${said})`), { jobContext: true, index: 0, ...ctx });
  const i = v ? matcher.matchOption(opts(...options), v) : -1;
  return i < 0 ? null : options[i];
}

test('languages: every scale has its option for every way of saying how well', () => {
  const lists = {
    numbered: NUMBERED,
    cefr: CEFR,
    named: ['A1 Beginner', 'A2 Elementary', 'B1 Intermediate', 'B2 Upper Intermediate', 'C1 Advanced', 'C2 Proficient'],
    plain: PLAIN,
    quality: ['None', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'],
    three: ['Low', 'Medium', 'High'],
    work: ['Basic', 'Conversational', 'Business', 'Fluent', 'Native'],
    down: ['Native', 'Fluent', 'Proficient', 'Conversational', 'Basic', 'No proficiency'],
    pairs: ['Basic (A1-A2)', 'Independent (B1-B2)', 'Proficient (C1-C2)', 'Native'],
    german: ['Grundkenntnisse', 'Gut', 'Verhandlungssicher', 'Fließend', 'Muttersprache'],
    french: ['Débutant', 'Intermédiaire', 'Avancé', 'Courant', 'Langue maternelle'],
  };
  const want = {
    // Native is the top of whatever the list has.
    native: [
      '5 - Native or Bilingual',
      'C2',
      'C2 Proficient',
      'Fluent',
      'Excellent',
      'High',
      'Native',
      'Native',
      'Native',
      'Muttersprache',
      'Langue maternelle',
    ],
    'full professional proficiency': [
      '4 - Full Professional',
      'C1',
      'C1 Advanced',
      'Fluent',
      'Excellent',
      'High',
      'Fluent',
      'Fluent',
      'Proficient (C1-C2)',
      'Fließend',
      'Courant',
    ],
    C1: [
      '4 - Full Professional',
      'C1',
      'C1 Advanced',
      'Advanced',
      'Excellent',
      'High',
      'Fluent',
      'Proficient',
      'Proficient (C1-C2)',
      'Verhandlungssicher',
      'Avancé',
    ],
    'professional working': [
      '3 - Professional Working',
      'B2',
      'B2 Upper Intermediate',
      'Advanced',
      'Very good',
      'High',
      'Business',
      'Proficient',
      'Independent (B1-B2)',
      'Verhandlungssicher',
      'Avancé',
    ],
    B2: [
      '3 - Professional Working',
      'B2',
      'B2 Upper Intermediate',
      'Intermediate',
      'Good',
      'Medium',
      'Business',
      'Conversational',
      'Independent (B1-B2)',
      'Gut',
      'Intermédiaire',
    ],
    intermediate: [
      '2 - Limited Working',
      'B1',
      'B1 Intermediate',
      'Intermediate',
      'Good',
      'Medium',
      'Conversational',
      'Conversational',
      'Independent (B1-B2)',
      'Gut',
      'Intermédiaire',
    ],
    basic: [
      '1 - Elementary',
      'A1',
      'A1 Beginner',
      'Beginner',
      'Poor',
      'Low',
      'Basic',
      'Basic',
      'Basic (A1-A2)',
      'Grundkenntnisse',
      'Débutant',
    ],
  };
  for (const [said, answers] of Object.entries(want))
    assert.deepEqual(
      Object.values(lists).map((l) => pick(said, l)),
      answers,
      said,
    );
  assert.equal(pick('basic', ['Intermediate', 'Advanced', 'Fluent']), null, 'nothing on the list says as little');
  assert.equal(
    pick('B2', ['Beginner (I know a few basic phrases)', 'Advanced: I speak it fluently']),
    'Beginner (I know a few basic phrases)',
  );
});

test('languages: a list of numbers, by the ones that are explained or by what the question says of them', () => {
  const ends = ['1 - Basic', '2', '3', '4', '5 - Native'];
  assert.equal(pick('native', ends), '5 - Native');
  assert.equal(pick('C1', ends), '3');
  assert.equal(pick('basic', ends), '1 - Basic');
  const bare = ['1', '2', '3', '4', '5'];
  assert.equal(pick('fluent', bare), null, 'nothing says which end is which');
  assert.equal(pick('native', bare, { question: 'How well do you speak it, from 1 (basic) to 5 (native)?' }), '5');
  assert.equal(pick('native', bare, { question: 'Rate it (1 = native, 5 = beginner)' }), '1');
  assert.equal(pick('native', bare, { help: '1 being the lowest and 5 being the highest' }), '5');
});

test('languages: one level answers every skill, and a level for a skill answers that one', () => {
  const p = speaker('English (native), French (reading C1, speaking and writing B2), Mandarin (HSK 4), Welsh');
  const at = (index, part) => {
    const v = fields.resolve('lang.level', p, { jobContext: true, index, part });
    return v && CEFR[matcher.matchOption(opts(...CEFR), v)];
  };
  for (const part of ['reading', 'writing', 'speaking', 'listening', 'comprehension', 'overall', 'understanding'])
    assert.equal(at(0, part), 'C2', part);
  assert.equal(at(1, 'reading'), 'C1');
  assert.equal(at(1, 'writing proficiency'), 'B2');
  assert.equal(at(1, 'spoken'), 'B2');
  assert.equal(at(1, 'comprehension'), 'C1', 'what you take in, where only reading says');
  assert.equal(at(1, 'overall'), 'B2', 'the lowest of what you say');
  assert.equal(at(1, 'reading writing'), 'B2', 'both asked at once');
  assert.equal(at(2, 'reading'), null, 'no scale has "HSK 4"');
  assert.equal(at(3, 'reading'), null);
  assert.equal(fields.languageSaid(p, { index: 2 }), true, 'but there is something to go on');
  assert.equal(fields.languageSaid(p, { index: 3 }), false);
  // "I am fluent in this language." and a box for native speakers only.
  const tick = (languages, question) =>
    fields.resolve('lang.native', speaker(languages), { index: 0, question })?.canonical;
  assert.equal(tick('French (C1)', 'i am fluent in this language'), 'yes');
  assert.equal(tick('French (B2)', 'i am fluent in this language'), 'no');
  assert.equal(tick('French (C1)', 'native'), 'no');
  assert.equal(tick('French (native)', 'native'), 'yes');
  assert.equal(tick('French', 'native'), undefined);
});

test('languages: what is said beside each one, however it is written', () => {
  const read = (text, cvLanguages) =>
    fields.languageEntries(speaker(text, { cvLanguages })).map((e) => [e.name, e.level, ...(e.note ? [e.note] : [])]);
  assert.deepEqual(read('English - Native; Hindi – mother tongue; French B1/B2; German (upper-intermediate)'), [
    ['English', 70],
    ['Hindi', 70],
    ['French', 30],
    ['German', 40],
  ]);
  assert.deepEqual(read('English (native)\nfluent in French\nSpanish (GCSE)\nBrazilian Portuguese (conversational)'), [
    ['English', 70],
    ['French', 55],
    ['Spanish', 0, 'GCSE'],
    ['Brazilian Portuguese', 30],
  ]);
  // Your CV says it where your profile only names the language; what your profile says is what counts.
  assert.deepEqual(read('English, French, German (basic)', 'English (Native), French (B2), German (C1)'), [
    ['English', 70],
    ['French', 40],
    ['German', 15],
  ]);
});

test('languages: how well a CV says each is spoken, in its own words and never out of a sentence', () => {
  assert.equal(
    fields.cvLanguages('Skills\nPython, SQL\nLanguages: English (native), French (B2), Italian\nInterests: chess'),
    'English (native), French (B2)',
  );
  assert.equal(
    fields.cvLanguages('Languages\nEnglish – native\nFrench – fluent\n\nInterests'),
    'English (native), French (fluent)',
  );
  assert.equal(
    fields.cvLanguages('Taught French students (advanced class). Programming languages: Python (advanced)'),
    '',
  );
  assert.equal(fields.cvLanguages('I am fluent in the language of business'), '');
  assert.equal(fields.cvLanguages(''), '');
});

/** One of Workday's language entries, with the levels it asks for. */
const entry = (n, skills, options) => [
  desc({ label: 'Language', section: `Languages ${n}` }, { kind: 'combo' }),
  desc(
    { label: 'I am fluent in this language.', section: `Languages ${n}` },
    { kind: 'checkbox', inputType: 'checkbox' },
  ),
  ...skills.map((label) => desc({ label, section: `Languages ${n}` }, { kind: 'select', options: opts(...options) })),
];

test('languages: an entry is about the language it shows, not the one at its place in your list', () => {
  const p = speaker('English (native), French (C1), German');
  const skills = ['Comprehension', 'Overall', 'Reading Proficiency'];
  const descs = [...entry(1, skills, NUMBERED), ...entry(2, skills, NUMBERED), ...entry(3, skills, NUMBERED)];
  const about = (holds) => matcher.plan(descs, p, { holds }).results.map((r) => r.language);
  const each = (...names) => names.flatMap((n) => Array(5).fill(n));
  assert.deepEqual(
    about(() => ''),
    each('English', 'French', 'German'),
  );
  // Workday read French from the CV first: the next is the first of yours no entry has.
  assert.deepEqual(
    about((i) => (i === 0 ? 'French' : '')),
    each('French', 'English', 'German'),
  );
  assert.deepEqual(
    about((i) => (i === 5 ? 'Italian' : '')),
    each('English', 'Italian', 'French'),
  );

  const { results } = matcher.plan(descs, p, { holds: (i) => (i === 0 ? 'French' : '') });
  const value = (i) => fields.resolve('lang.level', p, decide.contextOf(descs[i], results[i]));
  assert.equal(value(3).level, 51, 'French, though it is the second of yours');
  assert.equal(value(8).level, 70, 'English');
  assert.equal(value(13), null, 'German: nothing says how well');
});

test('languages: a question or a heading that names a language is about that one', () => {
  const p = speaker('English (native), French (C1), German (basic)');
  const of = (label, section, options = PLAIN) => {
    const d = desc({ label, section }, { kind: 'select', options: opts(...options) });
    const r = matcher.plan([d], p).results[0];
    return r && [r.type, r.language, fields.resolve(r.type, p, decide.contextOf(d, r))?.text];
  };
  assert.deepEqual(of('What is your level of French?', 'Questions'), ['lang.level', 'French', 'Advanced']);
  assert.deepEqual(of('German proficiency', 'Questions'), ['lang.level', 'German', 'Basic']);
  assert.deepEqual(of('How well do you speak Spanish?', 'Questions'), ['lang.level', 'Spanish', undefined]);
  assert.deepEqual(of('Reading', 'German'), ['lang.level', 'German', 'Basic']);
  // A yes or no is the list of your languages, as before.
  assert.equal(of('Are you fluent in French?', 'Questions', ['Yes', 'No'])[0], 'languages');
});

test('languages: with nothing to say how well, it is yours to answer, by name, and never the AI’s to guess', () => {
  const p = speaker('English (native), German, Mandarin (HSK 4)');
  const descs = [1, 2, 3].flatMap((n) => entry(n, ['Reading'], NUMBERED));
  const { results } = matcher.plan(descs, p);
  assert.equal(fields.labelOf('lang.level', results[5].language), 'How well you know German');
  assert.equal(fields.labelOf('lang.native', results[4].language), 'How well you know German');
  assert.equal(fields.labelOf('lang.level'), 'How well you know a language');
  const ai = (i, tried = 'missing') => decide.forAi(descs[i], results[i], p, null, '', null, null, tried);
  assert.equal(ai(5), null, 'German: nothing to go on');
  assert.equal(ai(4), null);
  assert.ok(ai(8), 'Mandarin: "HSK 4" is something to go on');
  assert.equal(ai(2, 'nomatch'), null, 'a scale the rules read has nothing for it');
  // The question says which language it is about.
  assert.equal(decide.aiItem(descs[8], null, results[8].language).section, 'Languages 3: Mandarin');
  assert.equal(decide.aiItem(descs[8], null).section, 'Languages 3');
});
