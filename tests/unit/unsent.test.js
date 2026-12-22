'use strict';
// What the AI is never sent stays unsent, by every way a page's words, a saved answer or an earlier answer has into a
// prompt (tests/e2e/unsent.test.mjs reads the requests themselves).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { load, flat } = require('./helpers');

const JTF = load();
for (const f of ['ai', 'letter', 'answers']) require(path.join(__dirname, '..', '..', 'extension', 'lib', f + '.js'));
const A = JTF.answers;
const TODAY = new Date('2026-10-02').getTime();

function profile() {
  const p = JTF.fields.createProfile('Test');
  Object.assign(p.personal, {
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    phone: '+44 7700 900123',
    dob: '1990-12-10',
  });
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
  const items = [{ id: 'a', question: 'What size T-shirt would you like?', kind: 'text' }];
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
