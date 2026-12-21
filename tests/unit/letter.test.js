'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, flat } = require('./helpers');

const JTF = load();
require('../../extension/lib/ai.js');
require('../../extension/lib/letter.js');
const { ai, letter: L, fields } = JTF;

const profile = fields.upgradeProfile({
  personal: { firstName: 'Ada', lastName: 'Lovelace' },
  contact: { email: 'ada@example.com', phone: '07700 900123' },
  links: { github: 'https://github.com/ada' },
  education: [
    { school: 'University of Leeds', degree: 'BSc', field: 'Mathematics', startDate: '2024-09', endDate: '2027-06' },
  ],
  experience: [
    {
      company: 'Northwind',
      title: 'Data intern',
      startDate: '2025-06',
      endDate: '2025-08',
      description: 'Cleaned 12,000 customer records in Python and SQL; cut duplicate invoices by 30%.',
    },
  ],
  skills: 'Python, SQL, Excel',
});
const kit = {
  minWords: 80,
  notes: 'Captain of the university chess team.',
  samples: [
    {
      text: 'Dear Contoso Recruitment Team,\n\nI am applying for the Summer Internship. I built a dashboard used by 40 people.',
    },
  ],
};
const posting = {
  url: 'https://jobs.example.com/acme/123',
  title: 'Operations Summer Analyst',
  company: 'Acme Capital',
  location: 'London',
  description:
    'Acme Capital is hiring an Operations Summer Analyst in London for summer 2026. You will reconcile trades, investigate breaks and improve processes. We look for attention to detail, Excel and VBA, and clear communication. ' +
    'The team supports 3 trading desks.',
};
const ctx = {
  company: 'Acme Capital',
  role: 'Operations Summer Analyst',
  sources: L.materials(profile, kit, ''),
  posting: posting.description,
  samples: kit.samples,
  today: Date.parse('2025-10-01'),
  minWords: 40,
  maxWords: 400,
};
const good = {
  salutation: 'Dear Acme Capital Recruitment Team,',
  paragraphs: [
    'I am applying for the Operations Summer Analyst role in London. I am a second-year Mathematics student at the University of Leeds, graduating in June 2027.',
    'At Northwind I cleaned 12,000 customer records in Python and SQL, and cut duplicate invoices by 30%. Finding the cause of a break and fixing the process behind it is the part of operations I enjoy most.',
    'I am also captain of the university chess team, which is good practice at staying careful under a clock.',
    'I would welcome the chance to join Acme Capital next summer. Thank you for considering my application.',
  ],
  closing: 'Yours sincerely,',
};

test('letter: a faithful draft passes every check', () => {
  const check = L.checkLetter(good, ctx);
  assert.deepEqual(check.errors, []);
  assert.equal(check.severe, 0);
});

test('letter: invented numbers, unclaimed skills and the wrong company are caught', () => {
  const bad = structuredClone(good);
  bad.paragraphs[1] = 'At Northwind I cleaned 15,000 records with VBA and Excel for 4 years.';
  bad.paragraphs[2] = 'Like my letter to Contoso, I am keen on markets.';
  const check = L.checkLetter(bad, ctx);
  const all = check.errors.join('\n');
  assert.match(all, /15000/);
  assert.match(all, /\b4\b/);
  assert.match(all, /vba/i);
  const learning = structuredClone(good);
  learning.paragraphs[2] =
    'I want to build up my VBA skills next summer, and I am captain of the university chess team.';
  assert.doesNotMatch(L.checkLetter(learning, ctx).errors.join('\n'), /vba/i, 'wanting to learn it is not a claim');
  assert.doesNotMatch(all, /excel/i, 'Excel is in the profile');
  assert.match(all, /Contoso/);
  assert.ok(check.severe >= 3);
});

test('letter: placeholders, markdown, dashes, stock phrases and a missing company', () => {
  const bad = {
    salutation: 'Dear Hiring Team,',
    paragraphs: [
      'I am writing to express my passion for this role — truly!',
      '- one\n- two',
      '[One sentence on a market theme you follow.]',
    ],
    closing: 'Yours sincerely,',
  };
  const all = L.checkLetter(bad, ctx).errors.join('\n');
  for (const re of [
    /placeholder/,
    /markdown/,
    /dashes/,
    /exclamation/,
    /i am writing to express/,
    /Mention Acme Capital/,
  ])
    assert.match(all, re);
});

test('letter: each severe error is also said for the person, as the letter writes it, never as the model’s instruction', () => {
  const bad = {
    salutation: 'Dear Hiring Team,',
    paragraphs: [
      'I am applying for the Operations Summer Analyst role in London.',
      'At Northwind I cleaned 15,000 records with VBA for 4 years, and cut duplicate invoices by 35%.',
      'Like my letter to Contoso, I am keen on markets. [Add a sentence on the desk.]',
      'I would welcome the chance to join you next summer. Thank you for considering my application.',
    ],
    closing: 'Yours sincerely,',
  };
  const check = L.checkLetter(bad, ctx);
  assert.deepEqual(check.faults, [
    'has a placeholder, “[Add a sentence on the desk.]”',
    'doesn’t name Acme Capital',
    'names “Contoso”, the company from your example letter',
    'says “35%”, which isn’t how your material puts it',
    'gives 15,000, 4 and 35, which aren’t in your material',
    'claims VBA, which your material doesn’t mention',
  ]);
  assert.equal(check.faults.length, check.severe);
  assert.deepEqual(L.checkLetter(good, ctx).faults, []);
  assert.deepEqual(L.checkLetter({ paragraphs: [] }, ctx).faults, ['is empty']);
});

test('letter: describing the job advert instead of the candidate is flagged', () => {
  const meta = structuredClone(good);
  meta.paragraphs[1] =
    'The internship asks for Python and SQL. At Northwind I cleaned 12,000 customer records in Python and SQL.';
  assert.match(L.checkLetter(meta, ctx).errors.join('\n'), /job advert/);
});

test('letter: a letter must end with its own short closing paragraph', () => {
  const noClose = structuredClone(good);
  noClose.paragraphs = good.paragraphs.slice(0, 3);
  assert.match(L.checkLetter(noClose, ctx).errors.join('\n'), /closing paragraph/);
  assert.doesNotMatch(L.checkLetter(good, ctx).errors.join('\n'), /closing paragraph/);
});

test('letter: cleanLetter separates the greeting and sign-off and fixes typography', () => {
  const out = L.cleanLetter(
    {
      paragraphs: ['Dear Acme Team,', "I don't stop.", 'Thanks again. Yours sincerely,', 'Yours sincerely,'],
      closing: 'Yours sincerely,\nAda Lovelace',
    },
    { salutation: 'Dear X,', closing: 'Kind regards,' },
  );
  assert.equal(out.salutation, 'Dear Acme Team,');
  assert.deepEqual(out.paragraphs, ['I don’t stop.', 'Thanks again.']);
  assert.equal(out.closing, 'Yours sincerely,');
});

test('letter: contact line, date and companies from example letters', () => {
  assert.deepEqual(L.contactLine(profile, {}), ['07700 900123', 'ada@example.com', 'github.com/ada']);
  assert.deepEqual(L.contactLine(profile, { contact: 'a | b' }), ['a', 'b']);
  assert.equal(L.formatDate(new Date(2026, 9, 1)), '1 October 2026');
  assert.equal(L.formatDate(new Date(2026, 9, 1), 'en-US'), 'October 1, 2026');
  assert.deepEqual(L.sampleCompanies(kit.samples), ['Contoso']);
  assert.deepEqual(L.companyAliases('Jump Trading Group LLC'), ['Jump Trading Group LLC', 'Jump Trading']);
});

/** A scripted model: each call returns the next reply; records what it was asked. */
function scripted(replies) {
  const calls = [];
  const chat = async (messages, opts) => {
    messages = flat(messages);
    calls.push({ messages: structuredClone(messages), opts });
    const next = replies.shift();
    if (!next) throw new Error('unexpected call');
    return { json: typeof next === 'function' ? next(messages) : next };
  };
  return { chat, calls };
}

test('letter: write() sends failed checks back, audits facts and keeps the best draft', async () => {
  const sloppy = structuredClone(good);
  sloppy.paragraphs[1] = 'At Northwind I cleaned 99,000 records.';
  const embellished = structuredClone(good);
  embellished.paragraphs[2] = 'I also deployed software daily as part of an Agile team.';
  const { chat, calls } = scripted([
    sloppy, // draft 1: invented number -> revise without auditing
    embellished, // draft 2: passes rules, audit doubts a claim -> revise
    { unsupported: [{ quote: 'I also deployed software daily', problem: 'not in the material' }] },
    good, // draft 3: clean
    { unsupported: [] },
  ]);
  const analysis = L.cleanAnalysis({ company: 'Acme Capital', role: 'Operations Summer Analyst' }, posting, {});
  const stages = [];
  const result = await L.write(
    chat,
    { profile, kit, cvText: '', posting, analysis, today: Date.parse('2025-10-01') },
    { onProgress: (s) => stages.push(s) },
  );
  assert.deepEqual(result.letter.paragraphs, good.paragraphs);
  assert.deepEqual(result.check.errors, []);
  assert.equal(result.attempts, 3);
  assert.deepEqual(stages, ['writing', 'checking', 'revising', 'auditing', 'checking', 'revising', 'auditing']);
  assert.match(calls[1].messages.at(-1).content, /99000/, 'the second draft is asked to fix the number');
  assert.match(calls[3].messages.at(-1).content, /deployed software daily/, 'and the third the unsupported claim');
  assert.equal(result.header.name, 'Ada Lovelace');
  assert.equal(result.header.date, '1 October 2025');
  assert.match(L.asText(result), /^Dear Acme Capital Recruitment Team,\n\nI am applying/);
});

test('letter: when every draft fails, the least wrong one is returned with what is left to check', async () => {
  const embellished = structuredClone(good);
  embellished.paragraphs[2] = 'I also deployed software daily as part of an Agile team.';
  const doubt = { unsupported: [{ quote: 'I also deployed software daily', problem: 'not in the material' }] };
  const { chat } = scripted([embellished, doubt, embellished, doubt, embellished, doubt]);
  const analysis = L.cleanAnalysis({ company: 'Acme Capital' }, posting, {});
  const result = await L.write(chat, { profile, kit, cvText: '', posting, analysis, today: Date.parse('2025-10-01') });
  assert.equal(result.check.errors.length, 0);
  assert.match(result.check.warnings.join(), /Check this is true: “I also deployed software daily”/);
  assert.deepEqual(result.check.unsupported, doubt.unsupported, 'the studio can still show the flagged words');
});

test('letter: the shorter version gets its own fact check and an invalid verdict stays visible', async () => {
  const embellished = structuredClone(good);
  embellished.paragraphs[2] = 'I also deployed software daily as part of an Agile team.';
  const doubt = { unsupported: [{ quote: 'I also deployed software daily', problem: 'not in the material' }] };
  const { chat } = scripted([good, { unsupported: [] }, embellished, doubt, embellished, {}]);
  const analysis = L.cleanAnalysis({ company: 'Acme Capital' }, posting, {});
  const input = { profile, kit, cvText: '', posting, analysis, today: Date.parse('2025-10-01') };
  const original = await L.write(chat, input);
  const shorter = await L.shorten(chat, input, original, 60);
  assert.deepEqual(shorter.check.unsupported, doubt.unsupported);
  assert.deepEqual(original.check.unsupported, []);
  const unchecked = await L.shorten(chat, input, original, 60);
  assert.match(unchecked.check.auditFailure, /second fact check couldn’t run/);
});

test('letter: tailor() rejects invented facts in a CV', async () => {
  const cvText = [
    'Ada Lovelace',
    'Education: University of Leeds, BSc Mathematics, 2024 – 2027',
    'Experience: Northwind, Data intern, Jun 2025 – Aug 2025',
    '• Cleaned 12,000 customer records in Python and SQL',
    '• Cut duplicate invoices by 30%',
    'Skills: Python, SQL, Excel',
  ]
    .join('\n')
    .repeat(3);
  const cv = (bullets, skills, org = 'Northwind') => ({
    sections: [
      {
        title: 'Education',
        entries: [{ heading: 'University of Leeds', right: '2024 – 2027', subheading: 'BSc Mathematics', bullets: [] }],
      },
      {
        title: 'Experience',
        entries: [{ heading: org, right: 'Jun 2025 – Aug 2025', subheading: 'Data intern', bullets }],
      },
      { title: 'Skills', lines: [{ label: 'Tools', text: skills }] },
    ],
    changes: ['Moved Excel first'],
  });
  const { chat } = scripted([
    cv(['Reconciled 50,000 records'], 'Excel, VBA, Python', 'Goldman Sachs'),
    cv(
      ['Cleaned and reconciled 12,000 customer records in Python and SQL', 'Cut duplicate invoices by 30%'],
      'Excel, Python, SQL',
    ),
  ]);
  const analysis = { company: 'Acme', role: 'Analyst', keywords: ['Excel', 'reconcile', 'VBA'], requirements: [] };
  const result = await L.tailor(chat, { profile, kit, cvText, analysis });
  assert.deepEqual(result.check.errors, []);
  assert.equal(result.cv.name, 'Ada Lovelace');
  assert.deepEqual(result.after.missing, ['VBA'], 'a keyword the candidate lacks is never added');
  const first = L.checkCv(cv(['Reconciled 50,000 records'], 'Excel, VBA', 'Goldman Sachs'), { cvText, sources: '' });
  assert.match(first.errors.join('\n'), /50000/);
  assert.match(first.errors.join('\n'), /vba/i);
  assert.match(first.errors.join('\n'), /Goldman Sachs/);
});

test('letter: keyword coverage tolerates plurals and verb forms', () => {
  const c = L.coverage(
    ['reconciliations', 'Excel', 'process improvement', 'VBA'],
    'I reconciliation trades in excel and improve the process.',
  );
  assert.deepEqual(c.matched, ['reconciliations', 'Excel']);
  assert.deepEqual(c.missing, ['process improvement', 'VBA']);
});

/* --------------------------------------------------------------------- ai */

function fakeFetch(responses) {
  const seen = [];
  const fn = async (url, init) => {
    seen.push({ url, body: init.body ? JSON.parse(init.body) : null, headers: init.headers });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return {
      ok: r.status < 400,
      status: r.status,
      text: async () => JSON.stringify(r.body),
      json: async () => r.body,
    };
  };
  fn.seen = seen;
  return fn;
}

const reply = (content, extra) => ({
  status: 200,
  body: { model: 'm', choices: [{ message: { content }, finish_reason: 'stop' }], ...extra },
});
const cfg = { provider: 'openrouter', apiKey: ' sk-or-test ', model: '' };

test('ai: JSON replies are parsed, the default model and headers are used', async () => {
  const fetch = fakeFetch([reply('```json\n{"ok": true}\n```', { usage: { cost: 0.001 } })]);
  const r = await ai.chat(cfg, { messages: [{ role: 'user', content: 'hi' }], json: true, fetch });
  assert.deepEqual(r.json, { ok: true });
  assert.equal(r.usage.cost, 0.001);
  const sent = fetch.seen[0];
  assert.equal(sent.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(sent.body.model, 'deepseek/deepseek-v4.1-flash');
  assert.deepEqual(sent.body.response_format, { type: 'json_object' });
  assert.deepEqual(sent.body.reasoning, { enabled: false });
  assert.equal(sent.headers.Authorization, 'Bearer sk-or-test');
});

test('ai: retries server errors and bad JSON, explains key and credit problems', async () => {
  const fetch = fakeFetch([{ status: 503, body: {} }, reply('not json'), reply('{"a":1}')]);
  const r = await ai.chat(cfg, { messages: [], json: true, fetch });
  assert.deepEqual(r.json, { a: 1 });
  assert.equal(fetch.seen.length, 3);

  await assert.rejects(
    ai.chat(cfg, { messages: [], fetch: fakeFetch([{ status: 401, body: { error: { message: 'no' } } }]) }),
    /rejected the API key/,
  );
  await assert.rejects(ai.chat(cfg, { messages: [], fetch: fakeFetch([{ status: 402, body: {} }]) }), /out of credit/);
  await assert.rejects(ai.chat({ ...cfg, apiKey: '' }, { messages: [], fetch: fakeFetch([]) }), /API key/);
});

test('ai: a provider without JSON mode is asked again without it', async () => {
  const fetch = fakeFetch([
    { status: 400, body: { error: { message: 'response_format is not supported' } } },
    reply('{"ok":true}'),
  ]);
  const r = await ai.chat({ provider: 'deepseek', apiKey: 'k' }, { messages: [], json: true, fetch });
  assert.deepEqual(r.json, { ok: true });
  assert.equal(fetch.seen[0].url, 'https://api.deepseek.com/chat/completions');
  assert.equal(fetch.seen[1].body.response_format, undefined);
  assert.equal(fetch.seen[0].body.reasoning, undefined, 'only OpenRouter gets the reasoning switch');
});

test('ai: a model that sets its own temperature is asked again without one', async () => {
  const fetch = fakeFetch([
    { status: 400, body: { error: { message: '`temperature` is not supported for this model.' } } },
    reply('{"ok":true}'),
  ]);
  const r = await ai.chat(
    { provider: 'openrouter', apiKey: 'k', model: 'anthropic/claude-opus-5.5' },
    { messages: [], json: true, temperature: 0.4, fetch },
  );
  assert.deepEqual(r.json, { ok: true });
  // A model the provider doesn't have is still said as much, and not asked again.
  await assert.rejects(
    ai.chat(cfg, {
      messages: [],
      fetch: fakeFetch([{ status: 400, body: { error: { message: 'The model `x/y` does not exist' } } }]),
    }),
    (err) => err.code === 'model' && /doesn’t offer the model/.test(err.message),
  );
  assert.equal(fetch.seen[0].body.temperature, 0.4);
  assert.equal('temperature' in fetch.seen[1].body, false);
  assert.equal(fetch.seen.length, 2);
});

const claudeReply = (text, extra) => ({
  status: 200,
  body: {
    model: 'claude-sonnet-5-5',
    stop_reason: 'end_turn',
    content: [
      { type: 'thinking', thinking: '', signature: 'x' },
      { type: 'text', text },
    ],
    usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 2000, cache_creation_input_tokens: 0 },
    ...extra,
  },
});
const claude = { provider: 'anthropic', apiKey: ' sk-ant-test ', model: '' };

test('ai: Claude through Anthropic’s Messages API, its system prompt cached, its cost counted', async () => {
  const fetch = fakeFetch([claudeReply('{"ok": true}')]);
  const r = await ai.chat(claude, {
    messages: [
      { role: 'system', content: 'Rules.' },
      { role: 'user', content: 'Write.' },
      { role: 'assistant', content: '{"draft": 1}' },
      { role: 'user', content: 'Fix it.' },
    ],
    json: true,
    temperature: 0.4,
    maxTokens: 3000,
    fetch,
  });
  assert.deepEqual(r.json, { ok: true });
  const { url, headers, body } = fetch.seen[0];
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(headers['x-api-key'], 'sk-ant-test');
  assert.equal(headers['anthropic-version'], '2023-06-01');
  assert.equal(headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(headers.Authorization, undefined);
  assert.equal(body.model, 'claude-sonnet-5-5', 'Sonnet unless another is chosen');
  assert.deepEqual(body.system, [{ type: 'text', text: 'Rules.', cache_control: { type: 'ephemeral' } }]);
  assert.deepEqual(
    body.messages.map((m) => m.role),
    ['user', 'assistant', 'user'],
  );
  assert.deepEqual(body.cache_control, { type: 'ephemeral' });
  assert.deepEqual(body.output_config, { effort: 'low' }, 'no reasoning asked for is low effort');
  assert.equal(body.max_tokens, 7000, 'room for thinking on top of the reply');
  for (const k of ['temperature', 'response_format', 'reasoning']) assert.equal(k in body, false, k);
  assert.equal(r.usage.prompt_tokens, 3000);
  assert.equal(r.usage.completion_tokens, 500);
  assert.equal(r.usage.cost, (1000 * 2 + 2000 * 0.2 + 500 * 10) / 1e6);
  assert.equal(r.model, 'claude-sonnet-5-5');

  const writing = fakeFetch([claudeReply('Dear team')]);
  await ai.chat({ ...claude, model: 'claude-opus-5-5' }, { messages: [], reasoning: 'medium', fetch: writing });
  assert.deepEqual(writing.seen[0].body.output_config, { effort: 'medium' });
  assert.equal(writing.seen[0].body.system, undefined);
});

test('ai: Claude’s refusals, cut-off replies, empty credit and its model list', async () => {
  const refused = fakeFetch([claudeReply('', { stop_reason: 'refusal', content: [] })]);
  await assert.rejects(
    ai.chat(claude, { messages: [{ role: 'user', content: 'x' }], fetch: refused }),
    (err) => err.code === 'refusal' && /declined/.test(err.message),
  );
  assert.equal(refused.seen.length, 1, 'a refusal is not asked again');

  const cut = fakeFetch([claudeReply('', { stop_reason: 'max_tokens', content: [] }), claudeReply('{"ok":true}')]);
  const r = await ai.chat(claude, {
    messages: [{ role: 'user', content: 'x' }],
    json: true,
    maxTokens: 1000,
    fetch: cut,
  });
  assert.deepEqual(r.json, { ok: true });
  assert.equal(cut.seen[1].body.max_tokens, cut.seen[0].body.max_tokens * 2, 'more room the second time');

  const broke = fakeFetch([
    {
      status: 400,
      body: {
        type: 'error',
        error: {
          type: 'invalid_request_error',
          message: 'Your credit balance is too low to access the Anthropic API.',
        },
      },
    },
    reply('{"ok":true}'),
  ]);
  const backed = await ai.chat(
    { ...claude, fallback: { provider: 'openrouter', apiKey: 'sk-or' } },
    { messages: [{ role: 'user', content: 'x' }], json: true, fetch: broke },
  );
  assert.deepEqual(backed.fallback.to, 'OpenRouter', 'out of credit: the other provider answers');
  assert.match(backed.fallback.reason, /out of credit/);

  const listed = fakeFetch([
    { status: 200, body: { data: [{ id: 'claude-sonnet-5-5' }, { id: 'claude-haiku-5-5' }] } },
  ]);
  assert.deepEqual(await ai.models(claude, { fetch: listed }), ['claude-sonnet-5-5', 'claude-haiku-5-5']);
  assert.equal(listed.seen[0].url, 'https://api.anthropic.com/v1/models?limit=100');
  assert.equal(listed.seen[0].headers['x-api-key'], 'sk-ant-test');
});

test('ai: Claude doesn’t think first unless asked to, spelt the way each model takes it', async () => {
  const sent = async (model, options = {}) => {
    const fetch = fakeFetch([claudeReply('{"ok": true}')]);
    await ai.chat({ ...claude, model }, { messages: [{ role: 'user', content: 'x' }], json: true, fetch, ...options });
    return fetch.seen[0].body;
  };
  assert.deepEqual((await sent('')).thinking, { type: 'between_tools' }, 'Sonnet 5.5, the default');
  assert.deepEqual((await sent('claude-haiku-5-5')).thinking, { type: 'disabled' });
  assert.deepEqual((await sent('claude-opus-4-8')).thinking, { type: 'disabled' });
  const opus = await sent('claude-opus-5-5');
  assert.equal('thinking' in opus, false, 'Opus 5.5 always thinks: low effort is the least');
  assert.deepEqual(opus.output_config, { effort: 'low' });
  assert.deepEqual((await sent('', { reasoning: 'none' })).thinking, { type: 'between_tools' }, 'none is none too');
  const writing = await sent('claude-haiku-5-5', { reasoning: 'medium' });
  assert.equal('thinking' in writing, false, 'asked to reason: it thinks, as much as the effort says');
  assert.deepEqual(writing.output_config, { effort: 'medium' });
});

test('ai: a setting a Claude model refuses is left out, then and on every later call', async () => {
  const refuse = (message) => ({
    status: 400,
    body: { type: 'error', error: { type: 'invalid_request_error', message } },
  });
  // A model that turns thinking off another way, in the words Sonnet 5.5 uses.
  let fetch = fakeFetch([
    refuse(
      '"thinking.type.disabled" is not supported for this model. Use "thinking.type.between_tools" for the lowest thinking setting, or "thinking.type.adaptive" and "output_config.effort" to control thinking behavior.',
    ),
    claudeReply('{"ok": true}'),
  ]);
  const later = { ...claude, model: 'claude-sonnet-6' };
  const r = await ai.chat(later, { messages: [], json: true, fetch });
  assert.deepEqual(r.json, { ok: true });
  assert.deepEqual(fetch.seen[0].body.thinking, { type: 'disabled' });
  assert.equal('thinking' in fetch.seen[1].body, false, 'asked again without it');
  assert.deepEqual(fetch.seen[1].body.output_config, { effort: 'low' }, 'the effort it also names stays');
  fetch = fakeFetch([claudeReply('{"ok": true}')]);
  await ai.chat(later, { messages: [], json: true, fetch });
  assert.equal(fetch.seen.length, 1, 'no second 400');
  assert.equal('thinking' in fetch.seen[0].body, false);

  // Haiku 4.5 takes no effort at all.
  fetch = fakeFetch([refuse('output_config.effort: not supported on this model'), claudeReply('{"ok": true}')]);
  await ai.chat({ ...claude, model: 'claude-haiku-4-5' }, { messages: [], json: true, fetch });
  assert.equal('output_config' in fetch.seen[1].body, false);
  assert.deepEqual(fetch.seen[1].body.thinking, { type: 'disabled' });

  // A 400 about something else is still an error, not a setting to drop.
  fetch = fakeFetch([refuse('messages: text content blocks must be non-empty')]);
  await assert.rejects(ai.chat({ ...claude, model: 'claude-haiku-5-5' }, { messages: [], fetch }), /non-empty/);
  assert.equal(fetch.seen.length, 1);
});

test('ai: fast mode on Claude Opus: asked for with its beta, priced at its premium, dropped when unavailable', async () => {
  const fastOpus = { ...claude, model: 'claude-opus-5-5', fast: true };
  const fastReply = (text) => {
    const r = claudeReply(text, { model: 'claude-opus-5-5' });
    r.body.usage = { ...r.body.usage, speed: 'fast' };
    return r;
  };
  let fetch = fakeFetch([fastReply('{"ok": true}')]);
  let r = await ai.chat(fastOpus, { messages: [{ role: 'user', content: 'x' }], json: true, fetch });
  assert.equal(fetch.seen[0].body.speed, 'fast');
  assert.equal(fetch.seen[0].headers['anthropic-beta'], 'fast-mode-2026-02-01');
  assert.equal(r.usage.speed, 'fast');
  assert.equal(r.usage.cost, (2 * (1000 * 4 + 2000 * 0.2 + 500 * 20)) / 1e6, 'twice the price');

  // Only Opus has it; and only when it's switched on.
  for (const config of [
    { ...claude, fast: true },
    { ...claude, model: 'claude-haiku-5-5', fast: true },
    { ...claude, model: 'claude-opus-5-5' },
  ]) {
    fetch = fakeFetch([claudeReply('{"ok": true}')]);
    r = await ai.chat(config, { messages: [], json: true, fetch });
    assert.equal('speed' in fetch.seen[0].body, false, config.model);
    assert.equal(fetch.seen[0].headers['anthropic-beta'], undefined);
    assert.equal(r.usage.speed, undefined);
  }
  assert.equal(ai.hasFastMode('anthropic', 'claude-opus-5-5'), true);
  assert.equal(ai.hasFastMode('anthropic', ''), false, 'the default is Sonnet');
  assert.equal(ai.hasFastMode('openrouter', 'anthropic/claude-opus-5.5'), false, 'Anthropic’s own API only');

  // Its own rate limit used up: on at the usual speed straight away, without the beta.
  fetch = fakeFetch([{ status: 429, body: { error: { message: 'rate_limit_error' } } }, claudeReply('{"ok": true}')]);
  const started = Date.now();
  r = await ai.chat(fastOpus, { messages: [], json: true, fetch });
  assert.deepEqual(r.json, { ok: true });
  assert.ok(Date.now() - started < 1000, 'no waiting');
  assert.equal('speed' in fetch.seen[1].body, false);
  assert.equal(fetch.seen[1].headers['anthropic-beta'], undefined);
  fetch = fakeFetch([fastReply('{"ok": true}')]);
  await ai.chat(fastOpus, { messages: [], json: true, fetch });
  assert.equal(fetch.seen[0].body.speed, 'fast', 'a rate limit passes: the next call is fast again');

  // A key that can't use it yet: the usual speed, the setting left out from then on, and Test connection says so.
  const notYet = { ...fastOpus, model: 'claude-opus-5' };
  fetch = fakeFetch([
    {
      status: 403,
      body: { error: { type: 'permission_error', message: 'Fast mode is not available to this organization.' } },
    },
    claudeReply('{"ok": true}'),
    claudeReply('{"ok": true}'),
  ]);
  const t = await ai.test(notYet, { fetch });
  assert.equal(t.fast, false);
  assert.equal('speed' in fetch.seen[1].body, false);
  await ai.chat(notYet, { messages: [], json: true, fetch });
  assert.equal(fetch.seen.length, 3, 'no second refusal');
  assert.equal('speed' in fetch.seen[2].body, false);
  assert.equal((await ai.test(fastOpus, { fetch: fakeFetch([fastReply('{"ok": true}')]) })).fast, true);
  assert.equal('fast' in (await ai.test(claude, { fetch: fakeFetch([claudeReply('{"ok": true}')]) })), false);
  // A wrong key is still a wrong key.
  fetch = fakeFetch([{ status: 403, body: { error: { type: 'permission_error', message: 'Invalid API key' } } }]);
  await assert.rejects(ai.chat(fastOpus, { messages: [], fetch }), /rejected the API key/);
});

test('ai: the models each provider suggests, said in words', () => {
  assert.deepEqual(
    ai.suggestions('anthropic').map((m) => m.id),
    ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'],
  );
  assert.ok(ai.suggestions('openrouter').some((m) => m.id === 'anthropic/claude-sonnet-5.5'));
  assert.equal(ai.describe('anthropic', 'claude-haiku-5-5'), 'Fast and the cheapest: well under 1¢ a letter.');
  assert.equal(ai.describe('openrouter', 'some/other-model'), '');
  assert.deepEqual(ai.suggestions('custom'), []);
  assert.equal(Object.keys(ai.PROVIDERS)[0], 'anthropic', 'Claude comes first in the list');
});

test('ai: custom providers need an https address', () => {
  assert.match(ai.problem({ provider: 'custom', apiKey: 'k', model: 'm', baseUrl: 'ftp://x' }), /API address/);
  assert.equal(ai.problem({ provider: 'custom', apiKey: 'k', model: 'm', baseUrl: 'https://x.example/v1/' }), null);
  assert.equal(
    ai.resolve({ provider: 'custom', baseUrl: 'https://x.example/v1/chat/completions' }).base,
    'https://x.example/v1',
  );
});

test('letter: a tailored CV may not drop a school or employer', () => {
  const cvText = 'University of Leeds, BSc Mathematics, 2024 – 2027\nNorthwind, Data intern, 2025\nSkills: Python';
  const tailored = {
    sections: [{ title: 'Experience', entries: [{ heading: 'Northwind', bullets: ['Data work in Python'] }] }],
  };
  const check = L.checkCv(tailored, {
    cvText,
    sources: '',
    orgs: ['University of Leeds', 'Northwind', 'Acme (not in the CV)'],
  });
  assert.match(check.errors.join('\n'), /missing: University of Leeds\./);
});

test('letter: odd reply shapes still give a letter', () => {
  const defaults = { salutation: 'Dear X,', closing: 'Yours sincerely,' };
  const nested = L.cleanLetter({ letter: { Salutation: 'Dear Acme Team,', Paragraphs: ['One.', 'Two.'] } }, defaults);
  assert.deepEqual([nested.salutation, nested.paragraphs], ['Dear Acme Team,', ['One.', 'Two.']]);
  const asString = L.cleanLetter({ paragraphs: 'First paragraph.\n\nSecond paragraph.' }, defaults);
  assert.deepEqual(asString.paragraphs, ['First paragraph.', 'Second paragraph.']);
  const asObjects = L.cleanLetter({ paragraphs: [{ text: 'A.' }, { content: 'B.' }] }, defaults);
  assert.deepEqual(asObjects.paragraphs, ['A.', 'B.']);
  assert.deepEqual(L.cleanLetter(['not', 'an', 'object'], defaults).paragraphs, []);
});

test('letter: the candidate’s own instructions count as facts; a failed audit is reported', async () => {
  const told = structuredClone(good);
  told.paragraphs[2] = 'I am also fluent in French, which I used for 2 years as a volunteer translator.';
  let calls = 0;
  const chat = async (messages) => {
    messages = flat(messages);
    calls++;
    if (/strict fact-checker/.test(messages[0].content)) throw new Error('provider down');
    return { json: told };
  };
  const analysis = L.cleanAnalysis({ company: 'Acme Capital', role: 'Operations Summer Analyst' }, posting, {});
  const result = await L.write(chat, {
    profile,
    kit,
    cvText: '',
    posting,
    analysis,
    today: Date.parse('2025-10-01'),
    instructions: 'Mention that I am fluent in French and volunteered as a translator for 2 years.',
  });
  assert.deepEqual(result.check.errors, [], 'the 2 years come from the instruction');
  assert.match(result.check.warnings.join(), /second fact check couldn’t run/);
  assert.equal(calls, 2, 'one draft, one (failed) audit');
});

test('letter: postings in other languages are recognised', () => {
  assert.equal(L.postingLanguage(posting.description), 'en');
  const de =
    'Wir suchen für unser Team in Frankfurt eine Praktikantin oder einen Praktikanten. Ihre Aufgaben: Sie unterstützen das Team bei der Analyse und Sie arbeiten mit unseren Kunden. Das bringen Sie mit: ein Studium der Wirtschaftswissenschaften und Freude an der Arbeit mit Zahlen. Wir bieten Ihnen eine spannende Aufgabe und die Möglichkeit, Verantwortung zu übernehmen.';
  assert.equal(L.postingLanguage(de), 'de');
  const fr =
    'Nous recherchons pour notre équipe à Paris un stagiaire. Vos missions : vous participez à l’analyse des données et vous travaillez avec les équipes de nos clients. Votre profil : une formation en finance et le goût du travail en équipe. Nous vous offrons un environnement stimulant et des responsabilités dès votre arrivée dans les bureaux.';
  assert.equal(L.postingLanguage(fr), 'fr');
});

test('ai: JSON after thinking text, with trailing commas, still parses', () => {
  assert.deepEqual(ai.parseJson('<think>maybe {a:1}</think>\n{"ok": true, "list": [1, 2,],}'), {
    ok: true,
    list: [1, 2],
  });
  assert.deepEqual(ai.parseJson('Here you go:\n```json\n{"a": "b"}\n```'), { a: 'b' });
  assert.throws(() => ai.parseJson('no json here'), /not valid JSON/);
});

test('ai: a rate limit waits for Retry-After before trying again', async () => {
  let n = 0;
  const started = Date.now();
  const fetch = async () => {
    n++;
    if (n === 1)
      return {
        ok: false,
        status: 429,
        headers: { get: (h) => (h === 'retry-after' ? '1' : null) },
        text: async () => '{}',
      };
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
    };
  };
  const r = await ai.chat(cfg, { messages: [], json: true, fetch });
  assert.deepEqual(r.json, { ok: true });
  assert.ok(Date.now() - started >= 950, 'waited about a second');
});

test('letter: HTML entities from pages never reach the letter', () => {
  assert.equal(
    L.decodeEntities('FICC &amp; Equities, Sales &amp;amp; Trading &#8211; London&nbsp;'),
    'FICC & Equities, Sales & Trading – London ',
  );
  assert.equal(L.tidy('Investors&#39; money &amp; markets'), 'Investors’ money & markets');
  const a = L.cleanAnalysis({}, { title: '2027 | FICC &amp; Equities', company: 'Goldman Sachs &amp; Co.' }, {});
  assert.equal(a.role, '2027 | FICC & Equities');
  assert.equal(a.company, 'Goldman Sachs & Co.');
});

test('letter: analysis says when the text is not a job posting', async () => {
  const chat = async () => ({ json: { isPosting: false, company: 'Verition', role: 'Your Privacy' } });
  const notJob = { title: 'Your Privacy', company: 'Verition', description: 'We use cookies. '.repeat(30) };
  assert.equal((await L.analyse(chat, notJob, {})).isPosting, false);
  const yes = async () => ({ json: { company: 'Acme', role: 'Analyst' } });
  assert.equal((await L.analyse(yes, posting, {})).isPosting, true, 'missing means yes');
  const banner = { ...posting, title: 'Your Privacy' };
  assert.equal((await L.analyse(async () => ({ json: { company: 'Acme' } }), banner, {})).role, '', 'not a role');
  assert.equal((await L.analyse(yes, banner, {})).role, 'Analyst');
});

test('letter: finance terms and training programmes are not stock phrases or invented qualifications', () => {
  const finance = {
    ...ctx,
    role: 'Graduate Programme 2027 - ACA Deal Advisory',
    posting: 'Our team works on leveraged loans, dynamic hedging and the ACA qualification, which we sponsor.',
  };
  const say = (sentence) => {
    const draft = structuredClone(good);
    draft.paragraphs[2] = sentence;
    return L.checkLetter(draft, finance).errors.join('\n');
  };
  assert.doesNotMatch(say('I want to understand how leveraged loans are priced.'), /stock phrases/);
  assert.doesNotMatch(say('I am curious about dynamic hedging.'), /stock phrases/);
  assert.doesNotMatch(say('I read about market dynamics every week.'), /stock phrases/);
  assert.match(say('I would leverage my skills.'), /“leverage”/);
  assert.match(say('I am leveraging my chess.'), /“leverage”/);
  assert.match(say('I thrive in a dynamic team.'), /“dynamic”/);
  assert.doesNotMatch(say('I would like to join while working towards the ACA qualification.'), /aca/i);
  assert.doesNotMatch(say('I am applying for the 2027 ACA Graduate Programme in Deal Advisory.'), /aca/i);
  assert.match(say('I am ACA qualified.'), /doesn’t mention aca/);
});

test('letter: a letter a few words under the target is a warning, far under is an error', () => {
  const count = L.checkLetter(good, ctx).words;
  const check = L.checkLetter(good, { ...ctx, minWords: count + 10 });
  assert.ok(!check.errors.some((e) => /short/i.test(e)));
  assert.ok(check.warnings.some((w) => /A little short/.test(w)));
  assert.ok(L.checkLetter(good, { ...ctx, minWords: count + 60 }).errors.some((e) => /Too short/.test(e)));
});

test('ai: another provider stands in when one is out of credit or down, not when the key is wrong', async () => {
  const both = {
    provider: 'openrouter',
    apiKey: 'sk-or',
    fallback: { provider: 'deepseek', apiKey: 'sk-ds', model: '' },
  };
  let fetch = fakeFetch([{ status: 402, body: {} }, reply('{"a":1}')]);
  let r = await ai.chat(both, { messages: [], json: true, fetch });
  assert.deepEqual(r.json, { a: 1 });
  assert.equal(fetch.seen[1].url, 'https://api.deepseek.com/chat/completions');
  assert.equal(fetch.seen[1].body.model, 'deepseek-chat', 'its own model, not OpenRouter’s');
  assert.equal(fetch.seen[1].headers.Authorization, 'Bearer sk-ds');
  assert.equal(fetch.seen[1].body.reasoning, undefined, 'OpenRouter’s reasoning setting stays with OpenRouter');
  assert.deepEqual([r.fallback.from, r.fallback.to], ['OpenRouter', 'DeepSeek']);
  assert.match(r.fallback.reason, /out of credit/);

  // Down after its retries.
  fetch = fakeFetch([{ status: 503, body: {} }, { status: 503, body: {} }, { status: 503, body: {} }, reply('ok')]);
  r = await ai.chat(both, { messages: [], fetch });
  assert.equal(r.text, 'ok');
  assert.equal(fetch.seen.length, 4);

  // A rejected key is the person's to fix: no stand-in hides it.
  fetch = fakeFetch([{ status: 401, body: {} }, reply('ok')]);
  await assert.rejects(ai.chat(both, { messages: [], fetch }), /rejected the API key/);
  assert.equal(fetch.seen.length, 1);
});

test('ai: DeepSeek’s own API gets replies it accepts', async () => {
  const ds = { provider: 'deepseek', apiKey: 'sk-ds' };
  const cut = { status: 200, body: { model: 'm', choices: [{ message: { content: '' }, finish_reason: 'length' }] } };
  const fetch = fakeFetch([cut, structuredClone(cut), reply('x')]);
  const r = await ai.chat(ds, { messages: [], maxTokens: 6000, fetch });
  assert.equal(r.text, 'x');
  assert.deepEqual(
    fetch.seen.map((s) => s.body.max_tokens),
    [6000, 8192, 8192],
    'never above its 8,192 limit',
  );
  assert.equal(fetch.seen[0].body.model, 'deepseek-chat');
  assert.equal(fetch.seen[0].url, 'https://api.deepseek.com/chat/completions');
});

/* ------------------------------------------------------------ master CV */

const fs = require('node:fs');
const path = require('node:path');
require('../../extension/lib/cvtex.js');
const { cvtex } = JTF;
const MASTER = cvtex.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'cv', 'robin-li.tex'), 'utf8')).cv;

test('letter: extra details from the profile reach the candidate material', () => {
  const withExtra = { ...profile, extraDetails: 'Won the 2024 regional robotics cup with a team of six.' };
  assert.match(
    L.materials(withExtra, kit, ''),
    /Extra details from the candidate:\nWon the 2024 regional robotics cup/,
  );
  assert.doesNotMatch(L.materials(profile, kit, ''), /Extra details/);
  assert.doesNotMatch(L.materials({ ...profile, extraDetails: undefined }, kit, ''), /Extra details/);
});

test('letter: Your story reaches the material after the CV, each box under its label, and nothing when empty', () => {
  const story = {
    projects: 'PriceWatch: checks 2,000 listings a day.',
    achievements: '',
    motivation: 'I like work where the answer can be checked.',
    moments: '  ',
    interests: 'Rowing.',
  };
  const text = L.materials({ ...profile, story }, kit, 'Experience\nNorthwind analyst.');
  assert.match(
    text,
    /\nCV:\nExperience\nNorthwind analyst\.\n\nAbout the candidate, in their own words:\nProjects:\nPriceWatch: checks 2,000 listings a day\.\n\nWhy this kind of work:\nI like work where the answer can be checked\.\n\nOutside work:\nRowing\.$/,
  );
  assert.doesNotMatch(text, /Achievements:|Moments/, 'an empty box has no label');
  const blank = { projects: '', achievements: '', motivation: '', moments: '', interests: '' };
  assert.equal(L.materials({ ...profile, story: blank }, kit, ''), L.materials(profile, kit, ''));
  assert.equal(L.materials({ ...profile, story: undefined }, kit, ''), L.materials(profile, kit, ''));
  assert.deepEqual(
    L.STORY.map(([key]) => key),
    Object.keys(JTF.fields.createProfile().story),
    'every box on the settings page is read',
  );
});

test('letter: a long story is shared fairly, so a short box keeps all of it', () => {
  const story = {
    projects: 'Built a recorder. '.repeat(500),
    interests: 'Chess.',
    moments: 'Fixed a bug. '.repeat(500),
  };
  const text = L.storyText({ story }, 3000);
  assert.match(text, /\nOutside work:\nChess\.$/);
  assert.ok(text.length < 3200, `${text.length} characters`);
  const [, projects] = text.match(/Projects:\n([^\n]*)/);
  const [, moments] = text.match(/Moments that show how they work:\n([^\n]*)/);
  assert.ok(Math.abs(projects.length - moments.length) < 20, 'the two long boxes split what is left');
  assert.match(projects, / \[…\]$/);
  assert.equal(L.storyText({}), '');
});

test('letter: a story alone is enough to write from', () => {
  const thin = JTF.fields.upgradeProfile({});
  assert.equal(L.hasSubstance(thin, {}, ''), false);
  thin.story.projects = 'Built a market-data recorder that writes every trade and book change for 500 markets. '.repeat(
    4,
  );
  assert.equal(L.hasSubstance(thin, {}, ''), true);
});

test('letter: enforceCv restores every frozen field of the master, whatever the model writes', () => {
  const evil = structuredClone(MASTER);
  evil.name = 'Someone Else';
  evil.contact = ['evil@example.com'];
  evil.sections[0].entries[0].heading = 'Harvard University';
  evil.sections[0].entries[0].subright = 'Sep 2020 – Jun 2024';
  evil.sections[1].entries[0].subheading = 'Senior Technology Developer';
  evil.sections[1].entries[0].right = 'London, England';
  evil.sections[1].entries[0].bullets = ['Reworded a bullet.'];
  evil.sections[2].entries[0].right = 'Rust, Go, Kubernetes'; // a tech list may be reordered, not changed
  evil.sections[2].entries[1].right = 'Systemd, Linux, WebSockets, Python'; // a reordering is fine
  evil.sections[3].lines[0].text = 'World Chess Champion';
  evil.sections[4].lines[2].text = 'French (Native)';
  evil.sections[4].lines[0].text = 'NumPy, Python, pandas, SQL, Bash'; // reordered skills are fine
  evil.sections[4].lines[1].text = 'Git, Rust'; // new skill: no
  evil.sections.splice(0, 1); // dropping a whole section: no
  const { cv, restored } = L.enforceCv(MASTER, evil);
  assert.deepEqual(L.frozenDiffs(MASTER, cv), []);
  assert.equal(cv.name, 'Robin Li');
  assert.deepEqual(cv.contact, MASTER.contact);
  assert.equal(cv.sections.length, MASTER.sections.length, 'no section is lost');
  const byTitle = (t) => cv.sections.find((s) => s.title === t);
  assert.equal(byTitle('Education').entries[0].heading, 'University of Glasgow');
  assert.equal(byTitle('Experience').entries[0].subheading, 'Technology Developer Spring Week');
  assert.equal(byTitle('Experience').entries[0].right, 'Glasgow, Scotland');
  assert.deepEqual(
    byTitle('Experience').entries[0].bullets,
    ['Reworded a bullet.'],
    'bullets are the model’s to reword',
  );
  assert.equal(byTitle('Projects').entries[0].right, 'Python, eBay API, SQLite, Telegram');
  assert.equal(byTitle('Projects').entries[1].right, 'Systemd, Linux, WebSockets, Python');
  assert.deepEqual(byTitle('Achievements').lines, MASTER.sections[3].lines);
  assert.equal(byTitle('Skills').lines[2].text, 'English (Native), Mandarin (Proficient), Spanish (Conversational)');
  assert.equal(byTitle('Skills').lines[0].text, 'NumPy, Python, pandas, SQL, Bash');
  assert.equal(byTitle('Skills').lines[1].text, MASTER.sections[4].lines[1].text);
  assert.ok(restored.length >= 5);
  // A malformed reply still gives the whole master back.
  assert.deepEqual(L.enforceCv(MASTER, { sections: 'nonsense' }).cv, MASTER);
});

test('letter: tailor() edits the master CV, keeps frozen fields byte-identical and still fact-checks', async () => {
  const withExtra = { ...profile, extraDetails: 'Maintains an open-source CLI used by 40 people.' };
  const reply = (bullets, extraSkill) => {
    const cv = structuredClone(MASTER);
    cv.name = 'Robin L.';
    cv.sections[1].entries[0].heading = 'Barclays Capital';
    cv.sections[1].entries[0].subright = 'Mar 2027';
    cv.sections[1].entries[0].bullets = bullets;
    cv.sections[2].entries.reverse();
    cv.sections[4].lines[0].text += extraSkill;
    return { ...cv, changes: ['Projects: Market Tape first for data pipeline work'] };
  };
  const { chat, calls } = scripted([
    reply(['Built dashboards used by 900 analysts in Rust.'], ''), // invented number and skill
    reply(
      [
        'Built a personal finance dashboard in Python with a team of four in a 24-hour hackathon.',
        'Cleaned around 5,000 transactions with pandas and wrote regex rules to categorise them.',
      ],
      '',
    ),
  ]);
  const analysis = {
    company: 'Acme',
    role: 'Analyst',
    keywords: ['Python', 'data pipeline', 'Kafka'],
    requirements: [],
  };
  const result = await L.tailor(
    chat,
    { profile: withExtra, kit: { ...kit, cvMaster: MASTER }, cvText: '', analysis },
    {},
  );
  assert.equal(calls.length, 2, 'the first reply invented facts and was sent back');
  assert.match(calls[0].messages[1].content, /"heading":"Barclays"/, 'the model sees the master as JSON');
  assert.match(calls[0].messages[0].content, /Extra details from the candidate:\nMaintains an open-source CLI/);
  assert.doesNotMatch(calls[0].messages[1].content, /Barclays Capital/);
  assert.deepEqual(result.check.errors, []);
  assert.deepEqual(L.frozenDiffs(MASTER, result.cv), []);
  assert.equal(result.cv.name, 'Robin Li');
  assert.equal(result.cv.sections[1].entries[0].subright, 'Mar 2026');
  assert.equal(result.cv.sections[2].entries[0].heading, 'Market Tape', 'entries may be reordered');
  assert.equal(result.cv.sections[1].entries[0].bullets.length, 2);
  assert.ok(result.restored.length > 0);
  assert.deepEqual(result.after.missing, ['data pipeline', 'Kafka']);
  // The tailored CV renders as LaTeX and parses back to the same thing.
  assert.deepEqual(cvtex.parse(cvtex.render(result.cv)).cv, cvtex.normalize(result.cv));
});

test('letter: with Your story the writer looks there first; without one the prompt has nothing about it', async () => {
  const analysis = L.cleanAnalysis({ company: 'Acme Capital', role: 'Operations Summer Analyst' }, posting, {});
  const run = async (p) => {
    const { chat, calls } = scripted([good, { unsupported: [] }]);
    await L.write(chat, { profile: p, kit, cvText: '', posting, analysis, today: Date.parse('2025-10-01') });
    return calls[0].messages;
  };
  const plain = await run(profile);
  const moments = 'Found the bug in our group project’s import a week before the deadline.';
  const told = await run({ ...profile, story: { ...profile.story, moments } });
  const LINE =
    /\n- The material ends with a part headed “About the candidate, in their own words”[^\n]*use what isn’t on the CV[^\n]*/;
  assert.doesNotMatch(plain[0].content, LINE);
  assert.match(told[0].content, LINE);
  const rules = (m) => m[0].content.split('</candidate_material>')[1];
  assert.equal(rules(told).replace(LINE, ''), rules(plain), 'nothing else changes');
  assert.match(
    told[0].content,
    /About the candidate, in their own words:\nMoments that show how they work:\nFound the bug/,
  );
});

// Your story as the CV tests give it: two projects, only one of them on the master CV.
const STORY = {
  projects:
    'Trading engine (Rust, Python; April 2026 to now). Replays any day byte for byte; 3,643 tests; the engine’s own share of tick-to-trade is 0.42 ms.\n\nMarket Tape: records 500 crypto futures markets.',
  motivation: 'I like work where the answer can be checked.',
};
const ENGINE = {
  heading: 'Trading engine',
  tagline: 'live trading system',
  right: 'Rust, Python',
  bullets: ['Built an engine that replays any day byte for byte, with 3,643 tests', 'Its own tick-to-trade is 0.42 ms'],
};
/** The master as the model sends it back with the engine in eBaySpy's place among the projects. */
const swapped = (entry = ENGINE) => {
  const cv = structuredClone(MASTER);
  const projects = cv.sections.find((s) => s.title === 'Projects');
  projects.entries = [entry, ...projects.entries.filter((e) => e.heading !== 'eBaySpy')];
  return { sections: cv.sections, changes: ['Projects: added Trading engine in place of eBaySpy'] };
};
const engineerJob = { company: 'Acme', role: 'Software Engineer', keywords: ['Rust', 'testing'], requirements: [] };

test('letter: tailor() brings a project from Your story onto the master CV in place of the least relevant one', async () => {
  const { chat, calls } = scripted([swapped()]);
  const p = { ...profile, story: { ...profile.story, ...STORY } };
  const result = await L.tailor(chat, {
    profile: p,
    kit: { ...kit, cvMaster: MASTER },
    cvText: '',
    analysis: engineerJob,
  });
  const projects = result.cv.sections.find((s) => s.title === 'Projects');
  assert.deepEqual(
    projects.entries.map((e) => e.heading),
    ['Trading engine', 'Market Tape'],
  );
  assert.deepEqual(projects.entries[0], ENGINE);
  assert.deepEqual(result.fromStory, { added: ['Trading engine'], dropped: ['eBaySpy'] });
  assert.deepEqual(result.check.errors, [], 'its numbers and tools are from Your story, and eBaySpy only made room');
  assert.match(calls[0].messages[0].content, /You may also bring in up to two projects from it/);
  assert.match(calls[0].messages[0].content, /About the candidate, in their own words:\nProjects:\nTrading engine/);
  // Every other frozen part of the CV is the master's.
  for (const title of ['Education', 'Experience', 'Achievements', 'Skills'])
    assert.deepEqual(
      result.cv.sections.find((s) => s.title === title),
      MASTER.sections.find((s) => s.title === title),
    );
});

test('letter: a new CV entry stays out without Your story, or when the story names no such project', async () => {
  const run = async (p, reply) => {
    const { chat } = scripted([reply, reply, reply]);
    return L.tailor(chat, { profile: p, kit: { ...kit, cvMaster: MASTER }, cvText: '', analysis: engineerJob });
  };
  const without = await run(profile, swapped());
  const headings = (r) => r.cv.sections.find((s) => s.title === 'Projects').entries.map((e) => e.heading);
  assert.deepEqual(headings(without), ['Market Tape', 'eBaySpy']);
  assert.ok(without.restored.some((x) => /Removed “Trading engine”/.test(x)));
  assert.deepEqual(without.fromStory, { added: [], dropped: [] });
  const told = { ...profile, story: { ...profile.story, ...STORY } };
  const invented = await run(told, swapped({ ...ENGINE, heading: 'Quant fund' }));
  assert.deepEqual(headings(invented), ['Market Tape', 'eBaySpy']);
  assert.ok(invented.restored.some((x) => /Removed “Quant fund”/.test(x)));
  // Not a job or a school: only a projects section takes one.
  const job = swapped();
  job.sections.find((s) => s.title === 'Experience').entries.push(ENGINE);
  const intoJobs = await run(told, job);
  assert.deepEqual(
    intoJobs.cv.sections.find((s) => s.title === 'Experience').entries.map((e) => e.heading),
    ['Barclays'],
  );
});

test('letter: a CV rebuilt from its file may take a project from Your story too, and says so', async () => {
  const cvText =
    'Ada Lovelace\nExperience\nNorthwind, Data intern, 2025\nCleaned 12,000 customer records in Python and SQL.\n'.repeat(
      8,
    );
  const reply = {
    sections: [
      {
        title: 'Experience',
        entries: [
          {
            heading: 'Northwind',
            right: '2025',
            subheading: 'Data intern',
            bullets: ['Cleaned 12,000 customer records in Python and SQL'],
          },
        ],
      },
      {
        title: 'Projects',
        entries: [{ heading: 'Trading engine', tagline: 'live trading system', bullets: ENGINE.bullets }],
      },
    ],
  };
  const { chat, calls } = scripted([reply]);
  const p = { ...profile, story: { ...profile.story, ...STORY } };
  const result = await L.tailor(chat, { profile: p, kit, cvText, analysis: engineerJob });
  assert.match(calls[0].messages[0].content, /You may also bring in up to two projects from it/);
  assert.deepEqual(result.check.errors, []);
  assert.deepEqual(result.fromStory, { added: ['Trading engine'], dropped: [] });
});

test('letter: the CV writer reads the material every other call about the candidate starts with, Your story to its end', async () => {
  const long = { ...profile.story, ...STORY, moments: 'Fixed the import before the deadline. '.repeat(120) };
  const { chat, calls } = scripted([swapped()]);
  const p = { ...profile, story: long };
  await L.tailor(chat, { profile: p, kit: { ...kit, cvMaster: MASTER }, cvText: '', analysis: engineerJob });
  const { content } = calls[0].messages[0];
  assert.match(
    content,
    /\nWhy this kind of work:\nI like work where the answer can be checked\./,
    'the last box still arrives',
  );
  assert.match(content, /Name: Ada Lovelace/);
  assert.ok(content.includes(L.materials(p, { ...kit, cvMaster: MASTER }, '')), 'the same words as the letter gets');
});

test('letter: tailor() without a master still rebuilds the CV from the file text', async () => {
  const cvText = 'Ada Lovelace\n'.repeat(1) + 'Skills: Python, SQL, Excel\n'.repeat(30);
  const { chat, calls } = scripted([
    { sections: [{ title: 'Skills', lines: [{ label: 'Tools', text: 'Python, SQL' }] }] },
  ]);
  const result = await L.tailor(chat, { profile, kit, cvText, analysis: { keywords: ['Python'], requirements: [] } });
  assert.equal(result.cv.name, 'Ada Lovelace');
  assert.match(calls[0].messages[0].content, /headed “CV:”, the text extracted from their file/);
  assert.match(calls[0].messages[0].content, /\nCV:\nAda Lovelace\nSkills: Python, SQL, Excel/);
});

test('letter: a CV rebuilt from text has no tech list under a project’s name, and label rows, whatever the model sent', () => {
  const reply = {
    sections: [
      {
        title: 'Projects',
        entries: [
          // A tech list under the name: it goes (the technologies are in the bullets and Skills).
          {
            heading: 'eBaySpy',
            tagline: 'eBay deal detector',
            subheading: 'Python, eBay API, SQLite, Telegram',
            bullets: ['Built a bot that flags underpriced eBay listings.'],
          },
          // …or beside it, or in a field of its own.
          {
            heading: 'Market Tape',
            tagline: 'crypto market-data recorder',
            right: 'Python, WebSockets, Linux, systemd',
            tech: ['Python', 'WebSockets'],
            bullets: ['Records every trade for around 500 markets.'],
          },
        ],
      },
      {
        title: 'Education',
        entries: [
          {
            heading: 'University of Glasgow',
            right: 'Sep 2025 – Jun 2028',
            subheading: 'BSc Computing Science',
            subright: 'Glasgow, Scotland',
          },
        ],
      },
      {
        title: 'Achievements',
        entries: [
          { heading: 'Chess: University of Glasgow Chess Champion; 2000+ Rapid rating on Chess.com' },
          { heading: 'Mathematics:', text: 'UKMT Gold Award' },
          { heading: 'Duke of Edinburgh Silver Award' },
        ],
      },
      { title: 'Skills', lines: [{ text: 'Programming/Data: Python, SQL, Bash' }] },
    ],
  };
  const cv = L.tidyCvLayout(L.cleanCv(reply, { name: 'Robin Li', contact: [] }));
  const [proj, edu, ach, skills] = cv.sections;
  assert.deepEqual(proj.entries[0], {
    heading: 'eBaySpy',
    tagline: 'eBay deal detector',
    bullets: ['Built a bot that flags underpriced eBay listings.'],
  });
  assert.deepEqual(proj.entries[1], {
    heading: 'Market Tape',
    tagline: 'crypto market-data recorder',
    bullets: ['Records every trade for around 500 markets.'],
  });
  // A place or a date is never mistaken for a tech list.
  assert.equal(edu.entries[0].subright, 'Glasgow, Scotland');
  assert.equal(edu.entries[0].right, 'Sep 2025 – Jun 2028');
  // Achievements are rows with a bold label, not bold headings.
  assert.deepEqual(ach.entries, []);
  assert.deepEqual(ach.lines, [
    { label: 'Chess', text: 'University of Glasgow Chess Champion; 2000+ Rapid rating on Chess.com' },
    { label: 'Mathematics', text: 'UKMT Gold Award' },
    { text: 'Duke of Edinburgh Silver Award' },
  ]);
  assert.deepEqual(skills.lines, [{ label: 'Programming/Data', text: 'Python, SQL, Bash' }]);
  assert.equal(L.looksLikeTech('Glasgow, Scotland'), false);
  assert.equal(L.looksLikeTech('Sep 2025 – Jun 2028'), false);
  assert.equal(L.looksLikeTech('Python, WebSockets'), true);
  // It renders as LaTeX that reads back the same.
  const back = cvtex.parse(cvtex.render(cv)).cv;
  assert.deepEqual(back.sections[0].entries, proj.entries);
  assert.deepEqual(back.sections[2].lines, ach.lines);
  assert.deepEqual(back.sections[3].lines, skills.lines);
});

test('letter: tailor() without a master asks for no tech list and for label rows, and tidies the reply', async () => {
  const cvText = [
    'Robin Li',
    'Projects: eBaySpy, eBay deal detector. Python, eBay API, SQLite, Telegram.',
    'Built a bot that flags underpriced eBay listings and sends alerts to Telegram.',
    'Achievements: Chess: University of Glasgow Chess Champion.',
    'Skills: Python, SQL, Bash, pandas, NumPy, Git, Linux, systemd, pytest, WebSockets.',
  ]
    .join('\n')
    .concat('\nBuilt and tested data tools in Python with SQL and pandas.'.repeat(8));
  const { chat, calls } = scripted([
    {
      sections: [
        {
          title: 'Projects',
          entries: [
            {
              heading: 'eBaySpy',
              tagline: 'eBay deal detector',
              subheading: 'Python, eBay API, SQLite, Telegram',
              bullets: ['Built a bot that flags underpriced eBay listings and sends alerts to Telegram.'],
            },
          ],
        },
        { title: 'Achievements', entries: [{ heading: 'Chess: University of Glasgow Chess Champion' }] },
      ],
    },
  ]);
  const result = await L.tailor(chat, { profile, kit, cvText, analysis: { keywords: ['Python'], requirements: [] } });
  assert.match(calls[0].messages[0].content, /don’t list its technologies under or beside its name/);
  assert.doesNotMatch(calls[0].messages[0].content, /"tech"/);
  assert.match(calls[0].messages[0].content, /rows in "lines"/);
  assert.equal(result.cv.sections[0].entries[0].subheading, undefined);
  assert.equal(result.cv.sections[0].entries[0].tagline, 'eBay deal detector');
  assert.deepEqual(result.cv.sections[1].lines, [{ label: 'Chess', text: 'University of Glasgow Chess Champion' }]);
});

test('letter: a link as a letterhead or signature shows it, the profile and never its tracking', () => {
  const link = L.profileLink;
  assert.equal(link('https://github.com/alexmorgan-jtf/JobToFill'), 'github.com/alexmorgan-jtf');
  assert.equal(link('github.com/Ada?tab=repositories'), 'github.com/Ada');
  assert.equal(
    link('https://www.linkedin.com/in/alexmorgan-jtf?utm_source=share&utm_campaign=share_via&utm_medium=ios_app'),
    'linkedin.com/in/alexmorgan-jtf',
  );
  assert.equal(link('https://uk.linkedin.com/in/ada-l/details/skills/'), 'linkedin.com/in/ada-l');
  assert.equal(link('http://www.ada.dev/portfolio/#top'), 'ada.dev/portfolio');
  assert.equal(link('https://x.com/ada/status/1'), 'x.com/ada');
  // A shared file asks a stranger to sign in; an address or plain words are no link.
  for (const u of [
    'https://drive.google.com/file/d/x/view',
    'https://www.dropbox.com/s/x/cv.pdf',
    'mailto:a@b.co',
    'my site',
  ])
    assert.equal(link(u), '', u);
});

test('letter: the phone as someone abroad dials it, from the country code and the number as typed', () => {
  const phone = (c) => L.phoneOf(c);
  assert.equal(phone({ phone: '07700 900123', phoneCountryCode: '+44' }), '+44 7700 900123');
  assert.equal(phone({ phone: '7700 900123', phoneCountryCode: 'United Kingdom (+44)' }), '+44 7700 900123');
  assert.equal(phone({ phone: '0044 7700 900123' }), '+44 7700 900123');
  assert.equal(phone({ phone: '+447700900123' }), '+447700900123');
  // Italy dials its 0 from abroad too.
  assert.equal(phone({ phone: '06 6988 3145', phoneCountryCode: '+39' }), '+39 06 6988 3145');
  assert.equal(phone({ phone: '07700 900123' }), '07700 900123');
});

test('letter: the contact line takes clean links, and a typed line loses the name and its tracking', () => {
  const profile = {
    personal: { firstName: 'Ada', lastName: 'Lovelace' },
    contact: { email: 'ada@example.com', phone: '07700 900123', phoneCountryCode: '+44' },
    links: { github: 'https://github.com/ada/JobToFill', linkedin: 'https://www.linkedin.com/in/ada?utm_source=share' },
  };
  assert.deepEqual(L.contactLine(profile, {}), ['+44 7700 900123', 'ada@example.com', 'github.com/ada']);
  assert.deepEqual(
    L.contactLine(profile, {
      contact: 'Ada Lovelace | ada@example.com | https://www.linkedin.com/in/ada/?utm_source=share',
    }),
    ['ada@example.com', 'linkedin.com/in/ada'],
  );
});

test('letter: a posting that says little is read with the pages found about it, labelled, and only then', async () => {
  const short = {
    ...posting,
    title: 'Intern, London',
    company: '3i',
    description:
      '3i is an investment company. Please register your interest in an internship by clicking Apply. '.repeat(5),
  };
  const related = [
    {
      title: 'Intern, Frankfurt · Frankfurt, Germany',
      url: 'https://3i.wd103.myworkdayjobs.com/Intern_Career/job/Frankfurt-Germany/Intern--Frankfurt_',
      text: '• Support in preparing investment proposals for internal decision-making.\n• Market analysis of selected sectors.',
      kind: 'sibling',
    },
  ];
  const asked = [];
  const chat = async (messages) => {
    messages = flat(messages);
    asked.push(messages);
    return { json: { isPosting: true, company: '3i', role: 'Internship' } };
  };
  await L.analyse(chat, short, {});
  await L.analyse(chat, { ...short, related }, {});
  const [plain, more] = asked;
  assert.doesNotMatch(plain[0].content + plain[1].content, /MORE ABOUT THE JOB/);
  assert.match(more[0].content, /never from another office’s posting/);
  assert.match(
    more[1].content,
    /MORE ABOUT THE JOB[^\n]*\n--- Intern, Frankfurt · Frankfurt, Germany \(https:\/\/3i\.wd103/,
  );
  assert.match(more[1].content, /Support in preparing investment proposals/);
  assert.ok(
    more[1].content.indexOf('<job_posting>') < more[1].content.indexOf('MORE ABOUT THE JOB'),
    'the posting first',
  );
  assert.equal(L.relatedBlock(short), '');

  // The letter's prompt carries them too, and its rule on employer facts says so.
  const analysis = L.cleanAnalysis({ company: '3i', role: 'Internship' }, short, {});
  const letters = [];
  const write = async (messages, opts) => {
    messages = flat(messages);
    if (/write job application cover letters/.test(messages[0].content)) letters.push(messages);
    return { json: opts && opts.json && /fact-checker/.test(messages[0].content) ? { unsupported: [] } : good };
  };
  await L.write(write, {
    profile,
    kit,
    cvText: '',
    posting: { ...short, related },
    analysis,
    today: Date.parse('2025-10-01'),
  });
  assert.match(letters[0][0].content, /use only what <job_posting> and <more_about_the_job> say/);
  assert.match(letters[0][1].content, /<job_posting>\n[\s\S]*<more_about_the_job>\n[\s\S]*MORE ABOUT THE JOB/);
  await L.write(write, { profile, kit, cvText: '', posting: short, analysis, today: Date.parse('2025-10-01') });
  assert.match(letters.at(-1)[0].content, /About the employer and the job, use only what <job_posting> says,/);
  assert.doesNotMatch(letters.at(-1)[1].content, /MORE ABOUT THE JOB/);
});

test('letter: the web search for a job keeps only pages the search itself returned, never anything about you', async () => {
  let sent = null;
  const search = async (messages, opts) => {
    messages = flat(messages);
    sent = { messages, opts };
    return {
      json: {
        pages: [
          {
            url: 'https://www.3i.com/careers/early-careers/',
            title: 'Early careers',
            kind: 'programme',
            why: '3i’s internships',
          },
          { url: 'https://made-up.example.com/3i-intern', title: 'Invented', kind: 'posting' },
          { url: 'https://www.brightnetwork.co.uk/graduate-jobs/3i/intern-london', kind: 'posting' },
        ],
      },
      sources: [
        { url: 'https://www.3i.com/careers/early-careers', title: 'Early careers | 3i', text: '', kind: 'result' },
        {
          url: 'https://www.3i.com/careers/early-careers/',
          title: '',
          text: 'Our interns join a deal team for ten weeks.',
          kind: 'page',
        },
        {
          url: 'https://www.brightnetwork.co.uk/graduate-jobs/3i/intern-london',
          title: 'Intern, London | 3i',
          text: '',
          kind: 'result',
        },
      ],
      usage: { cost: 0.03 },
      searches: 2,
    };
  };
  const context = {
    url: 'https://3i.wd103.myworkdayjobs.com/en-US/Intern_Career/job/London-United-Kingdom/Intern--London_',
    title: 'Intern, London',
    company: '3i',
    jobIds: [],
  };
  const r = await L.findOnline(search, {
    context,
    posting: {
      title: 'Intern, London',
      company: '3i',
      location: 'London',
      description: 'Please register your interest.',
    },
  });
  assert.deepEqual(
    r.pages.map((p) => [p.url, p.kind]),
    [
      ['https://www.3i.com/careers/early-careers/', 'programme'],
      ['https://www.brightnetwork.co.uk/graduate-jobs/3i/intern-london', 'posting'],
    ],
  );
  assert.equal(r.pages[0].text, 'Our interns join a deal team for ten weeks.');
  assert.equal(r.pages[1].title, 'Intern, London | 3i');
  assert.equal(r.searches, 2);
  const brief = sent.messages.map((m) => m.content).join('\n');
  assert.match(brief, /Employer: 3i\nJob title: Intern, London/);
  assert.doesNotMatch(brief, /Ada|Lovelace|ada@example\.com|07700/);
  assert.equal(sent.opts.json, true);
});
