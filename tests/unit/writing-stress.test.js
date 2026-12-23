'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { load, flat } = require('./helpers');
const JTF = load();
const L = require('../../extension/lib/letter');
const A = require('../../extension/lib/answers');
const profile = JTF.fields.upgradeProfile({ personal: { firstName: 'Ada', lastName: 'Example' }, skills: 'Python' });
const input = {
  profile,
  posting: { title: 'Analyst' },
  analysis: { company: 'Acme', role: 'Analyst', keywords: [] },
  kit: { minWords: 80 },
};
const essay = { id: 'e', kind: 'textarea', question: 'What did you build?' };
const choice = { id: 'c', kind: 'radio', question: 'Which location?', options: ['London', 'Edinburgh'] };
const letter = {
  paragraphs: [
    'I am applying to Acme for the Analyst role.',
    'I use Python to check trades for my team.',
    'Thank you for considering my application.',
  ],
};
const paragraph =
  'I wrote a program to check trades for my team in Python and we use that program whenever we get a new file from the exchange.';

test('a conflict, nested object or contradictory single choice spoils only its own answer', async () => {
  for (const bad of [
    [
      { id: 'q1', answer: 'London' },
      { id: 'q1', answer: 'Edinburgh' },
    ],
    [{ id: 'q1', answer: ['London', 'Edinburgh'] }],
    [{ id: 'q1', answer: { text: 'London' } }],
  ]) {
    const out = await A.answer(async () => ({ json: { answers: [...bad, { id: 'q2', answer: 'London' }] } }), input, [
      choice,
      { ...choice, id: 'good' },
    ]);
    assert.deepEqual(
      out.answers.map((a) => a.id),
      ['good'],
    );
  }
  for (const value of [{ text: 'draft' }, [null], [[1]], ['a', 'b']])
    assert.ok(A.validate({ answer: value }, essay, { facts: '', mine: '' }).skip);
});

test('punctuation distinguishes programming languages and a bare yes cannot resolve conflicting promises', () => {
  const languages = { ...choice, options: ['C', 'C#', 'C++'] };
  for (const answer of languages.options) assert.equal(A.validate({ answer }, languages, {}).value, answer);
  const commitment = { ...choice, options: ['Yes, part-time', 'Yes, full-time', 'No'] };
  assert.ok(A.validate({ answer: 'Yes' }, commitment, {}).skip);
});

test('an unparseable fact check cannot silently clear an essay or a letter', async () => {
  for (const verdict of [
    {},
    { unsupported: [null] },
    { unsupported: [{ id: 'q1', quote: 'words absent from the draft' }] },
  ]) {
    const chat = async (m) => ({
      json: /fact-checker/.test(flat(m)[0].content)
        ? verdict
        : /cover letters/.test(flat(m)[0].content)
          ? letter
          : {
              answers: [
                { id: 'q1', answer: paragraph },
                { id: 'q2', answer: 'London' },
              ],
            },
    });
    // The essay goes in, said to be unchecked: the person reads it rather than finding the question empty.
    const out = await A.answer(chat, input, [essay, choice]);
    assert.deepEqual(
      out.answers.map((a) => [a.id, a.warnings]),
      [
        ['e', ['check this is true (the fact check couldn’t run)']],
        ['c', []],
      ],
    );
    assert.match((await L.write(chat, input)).check.auditFailure, /fact check/);
  }
});

test('a provider that ignores cancellation cannot commit a late answer, letter or CV', async () => {
  for (const generate of [
    (chat, signal) => A.answer(chat, input, [choice], { signal }),
    (chat, signal) => L.write(chat, input, { signal }),
    (chat, signal) => L.tailor(chat, { ...input, cvText: paragraph.repeat(4) }, { signal }),
  ]) {
    const controller = new AbortController();
    let calls = 0;
    const chat = async () => {
      calls++;
      await new Promise((resolve) => setImmediate(resolve));
      return { json: { ...letter, answers: [{ id: 'q1', answer: 'London' }], unsupported: [] } };
    };
    const pending = generate(chat, controller.signal);
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(calls, 1);
  }
});

test('malformed nested text cannot become a drafted claim or a model-supplied contact', () => {
  const dirty = L.cleanLetter(
    { salutation: { text: 'Dear' }, paragraphs: [false, { content: {} }, null, 22, 'Actual text.'] },
    { salutation: 'Dear Team,' },
  );
  assert.deepEqual(dirty.paragraphs, ['Actual text.']);
  assert.equal(dirty.salutation, 'Dear Team,');
  const cv = L.cleanCv(
    {
      name: 'Invented',
      contact: ['invented@example.org'],
      sections: [{ title: 'Skills', entries: [null, { heading: { text: 'Python' } }], lines: [null, 'Python'] }],
    },
    { name: 'Ada', contact: [] },
  );
  assert.deepEqual(cv.contact, []);
  assert.doesNotMatch(L.cvText(cv), /object Object|false|undefined/);
});

test('doubted answers from older versions cannot become evidence in the next application', async () => {
  const { store } = JTF;
  const { profile: current } = await store.getActive();
  const item = {
    ...essay,
    key: A.questionKey(essay),
    kind: 'essay',
    value: paragraph,
    warnings: ['check this is true: “wrote a program”'],
  };
  await store.saveAnswers({ profileId: current.id, url: 'https://example.org/apply', items: [item] });
  assert.deepEqual(A.reuse([essay], [item]).reused, []);
  assert.deepEqual(await store.answerBank(current.id), []);
});

test('a style fix cannot sneak a new unverified claim past the original fact check', async () => {
  const inserted = 'I also ran the entire team.';
  const chat = async (m) => {
    const system = flat(m)[0].content;
    const last = flat(m).at(-1).content;
    if (/fact-checker/.test(system))
      return {
        json: { unsupported: last.includes(inserted) ? [{ id: 'q1', quote: inserted, problem: 'not stated' }] : [] },
      };
    const answer = /^Some answers/.test(last) ? paragraph + ' ' + inserted : paragraph + ' It was a dream project.';
    return { json: { answers: [{ id: 'q1', answer }] } };
  };
  const out = await A.answer(chat, { ...input, kit: { voice: { avoid: 'dream project' } } }, [essay]);
  assert.ok(!out.answers.some((a) => a.value.includes(inserted) && !a.warnings.length));
});
