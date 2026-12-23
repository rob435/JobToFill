'use strict';
// lib/answer-session.js: what the AI answers' card is told while the model works.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');
const { claudeApi } = require('./ai-standin');

const JTF = load();
for (const f of ['doctext', 'profile-edits', 'answers', 'ai', 'answer-session']) require(`../../extension/lib/${f}.js`);

const QUESTIONS = [
  { id: 'q1', frameId: 0, question: 'Why do you want to work here?', type: 'textarea', kind: 'text' },
  { id: 'q2', frameId: 0, question: 'What are you proudest of?', type: 'textarea', kind: 'text' },
];

/**
 * One round with a stand-in for Claude, each question asked in a call of its own, side by side (how the questions are
 * split and worded is answers.js's own business); → what the card was told.
 */
async function round(job, options, { questions = QUESTIONS, batch } = {}) {
  const reports = [];
  const tab = { id: job, url: `https://jobs.example/apply/${job}`, title: 'Analyst' };
  const { profile, settings } = await JTF.store.getActive();
  const session = JTF.answerSession.create({
    api: { tabs: { get: async () => tab } },
    callFrames: async (tabId, method, [list]) => [
      { filled: list.length, results: list.map((a) => ({ id: a.id, status: 'filled' })) },
    ],
    readTrail: async () => [],
    jobFor: async () => ({ company: 'Acme', title: 'Analyst', description: 'Build things.' }),
    hostOf: () => 'jobs.example',
    humanApplication: async () => false,
    aiAllowedForKind: () => ({ ok: true }),
    aiConsent: async () => true,
  });
  const { chat } = JTF.ai;
  const { answerBatch } = JTF.answers;
  const fetch = claudeApi(() => 'Because Acme builds things people use every day.', options);
  JTF.ai.chat = (config, o) => chat(config, { ...o, fetch });
  JTF.answers.answerBatch = async (ask, input, items) =>
    batch
      ? batch(items)
      : {
          answers: await Promise.all(
            items.map(async (it) => ({
              id: it.id,
              kind: 'text',
              value: (await ask([{ role: 'user', content: it.question }], {})).text,
              basis: 'the job',
              warnings: [],
            })),
          ),
          skipped: [],
          calls: items.length,
        };
  try {
    const result = await session.answerRound(tab.id, questions, {
      profile,
      settings,
      config: { provider: 'anthropic', apiKey: 'sk-ant-test', model: 'claude-opus-5-6' },
      controller: new AbortController(),
      report: (patch) => reports.push(patch),
      tab,
      job: null,
      cost: 0,
    });
    if (batch) return result;
    assert.equal(result.filled, 2);
    return reports;
  } finally {
    JTF.ai.chat = chat;
    JTF.answers.answerBatch = answerBatch;
  }
}

test('answer session: the card is told what the model is doing, and that it’s done', async () => {
  const doing = (await round(1)).filter((r) => 'doing' in r).map((r) => r.doing);
  assert.equal(doing[0], 'Waiting for Claude Opus 5.6’s reply…');
  assert.ok(doing.includes('Claude Opus 5.6 is thinking…'), doing.join('\n'));
  assert.ok(
    doing.some((d) => /^Claude Opus 5\.6 is writing: \d+ characters so far$/.test(d)),
    doing.join('\n'),
  );
  assert.equal(doing[doing.length - 1], '');
});

test('answer session: a model that stood in is named to the card, with why', async () => {
  const { fallback } = (await round(2, { retention: false })).find((r) => r.fallback);
  assert.equal(fallback.to, 'Claude Sonnet 5.6');
  assert.match(fallback.reason, /30 days/);
});

test('answer session: a tick box alone the page doesn’t ask for is answered as it stands; the rest says what it is', async () => {
  // Jane Street: “2 questions left for you.” of two optional boxes that were right to stay unticked.
  const box = (id, question, more) => ({ id, frameId: 0, question, kind: 'checkbox', type: null, ...more });
  const questions = [
    box('a', 'I don’t have a school email.', { optional: true }),
    box('b', 'I confirm I can travel.', { required: true }),
    { id: 'c', frameId: 0, question: 'What else should we know?', kind: 'textarea', optional: true },
    { id: 'd', frameId: 0, question: 'Why us?', kind: 'textarea', required: true },
    // A page that doesn't say what it requires (Crédit Agricole's), and a reply that never came: neither is settled.
    box('e', 'I am available on all four dates.', { required: false }),
    box('f', 'I have a secondary major.', { optional: true }),
  ];
  const batch = (items) => ({
    answers: [],
    skipped: items.map((it) => ({ id: it.id, reason: 'left unticked', unread: /:f$/.test(it.id) })),
    calls: 1,
  });
  const { skipped } = await round(3, undefined, { questions, batch });
  assert.deepEqual(
    skipped.map((x) => [x.question, x.optional, x.asIs]),
    [
      ['I don’t have a school email.', true, true],
      ['I confirm I can travel.', false, false],
      ['What else should we know?', true, false],
      ['Why us?', false, false],
      ['I am available on all four dates.', false, false],
      ['I have a secondary major.', true, false],
    ],
  );
});
