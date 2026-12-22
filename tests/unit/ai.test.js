'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./helpers');
const {
  streamed,
  json,
  event,
  pieces,
  claudeEvents,
  openaiEvents,
  claudeApi,
  message,
  MODELS,
} = require('./ai-standin');

const JTF = load();
require('../../extension/lib/ai.js');
const { ai } = JTF;
// The real waits, in thousandths.
const TIMING = { ...ai.TIMING };
const quick = () => {
  for (const k of ['delay', 'spacing', 'warm']) ai.TIMING[k] = TIMING[k] / 100;
  for (const k of ['first', 'idle', 'limit', 'plain']) ai.TIMING[k] = TIMING[k] / 1000;
  ai.TIMING.tell = 0;
};
quick();

/** A fetch that gives each request the next reply: a Response, { status, body, headers }, or an error to throw. */
function scripted(replies) {
  const seen = [];
  const fn = async (url, init) => {
    seen.push({ url, body: init.body ? JSON.parse(init.body) : null, headers: init.headers, at: Date.now() });
    const r = replies.shift();
    if (!r) throw new Error('asked once too often');
    if (r instanceof Error) throw r;
    return r instanceof Response ? r : json(r.status, r.body, r.headers);
  };
  return Object.assign(fn, { seen });
}

const reply = (content, extra) => ({
  status: 200,
  body: { model: 'm', choices: [{ message: { content }, finish_reason: 'stop' }], ...extra },
});
const bad = (msg, status = 400) => ({ status, body: { error: { message: msg } } });
const router = (model = '', more) => ({ provider: 'openrouter', apiKey: 'sk-or-test', model, ...more });
const claude = (model = '', more) => ({ provider: 'anthropic', apiKey: 'sk-ant-test', model, ...more });
const own = (model, more) => ({ provider: 'custom', baseUrl: 'https://ai.example/v1', apiKey: 'k', model, ...more });
const ask = [
  { role: 'system', content: 'Rules.' },
  { role: 'user', content: 'Write.' },
];
const SCHEMA = {
  name: 'letter',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['ok'],
    properties: { ok: { type: ['boolean', 'null'] } },
  },
};
const code = (c, re) => (err) => {
  assert.equal(err.name, 'AIError', err.stack);
  assert.equal(err.code, c, err.message);
  if (re) assert.match(err.message, re);
  return true;
};

/* -------------------------------------------- each model, asked rightly the first time */

test('ai: every Claude model takes the first request, whatever the work', async () => {
  for (const model of Object.keys(MODELS))
    for (const options of [
      { json: true },
      { schema: SCHEMA },
      { effort: 'medium' },
      { effort: 'high', schema: SCHEMA },
    ]) {
      const api = claudeApi();
      const r = await ai.chat(claude(model, { fast: true }), {
        messages: ask,
        temperature: 0.4,
        fetch: api,
        ...options,
      });
      assert.deepEqual(api.refused, [], `${model} ${JSON.stringify(options.effort)}`);
      assert.equal(api.seen.length, 1, model);
      assert.match(r.text, /ok/);
      assert.equal(api.seen[0].body.stream, true);
    }
});

test('ai: how each Claude model is told to think, or not to', async () => {
  const sent = async (model, options = {}) => {
    const api = claudeApi();
    await ai.chat(claude(model), { messages: ask, fetch: api, ...options });
    const { thinking, output_config: output } = api.seen[0].body;
    return [thinking && thinking.type, output && output.effort];
  };
  const cases = {
    // model: [asked for low, asked for medium]
    '': [undefined, 'low', undefined, 'medium'],
    'claude-opus-5-6': [undefined, 'low', undefined, 'medium'],
    'claude-fable-5-2': [undefined, 'low', undefined, 'medium'],
    'claude-opus-5-5': [undefined, 'low', undefined, 'medium'],
    'claude-sonnet-5-5': ['between_tools', 'low', undefined, 'medium'],
    'claude-haiku-5-5': ['disabled', 'low', undefined, 'medium'],
    'claude-opus-4-8': ['disabled', 'low', 'adaptive', 'medium'],
    'claude-haiku-4-5': [undefined, undefined, undefined, undefined],
    'claude-haiku-4-5-20251001': [undefined, undefined, undefined, undefined],
    'claude-sonnet-6': [undefined, 'low', undefined, 'medium'],
  };
  for (const [model, want] of Object.entries(cases)) {
    assert.deepEqual([...(await sent(model)), ...(await sent(model, { effort: 'medium' }))], want, model || 'default');
    // A little thinking, asked for: low effort never switches it off.
    const [thinking, effort] = await sent(model, { effort: 'low', think: true });
    assert.deepEqual([thinking, effort], [want[2], want[3] && 'low'], `${model || 'default'}, with a little thinking`);
  }
  // `reasoning` is the old name; none of it is low effort.
  assert.deepEqual(await sent('claude-haiku-5-5', { reasoning: 'none' }), ['disabled', 'low']);
  assert.deepEqual(await sent('claude-haiku-5-5', { reasoning: 'high' }), [undefined, 'high']);
  assert.deepEqual(await sent('claude-haiku-5-5', { reasoning: 'high', effort: 'low' }), ['disabled', 'low']);
});

test('ai: Claude through Anthropic’s Messages API: what is sent, and what comes back', async () => {
  const api = claudeApi();
  const r = await ai.chat(claude(''), {
    messages: [
      { role: 'system', content: 'Rules.' },
      { role: 'user', content: 'Write.' },
      { role: 'assistant', content: '{"draft": 1}' },
      { role: 'user', content: 'Fix it.' },
    ],
    json: true,
    temperature: 0.4,
    maxTokens: 3000,
    fetch: api,
  });
  const { url, headers, body } = api.seen[0];
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(headers['x-api-key'], 'sk-ant-test');
  assert.equal(headers['anthropic-version'], '2023-06-01');
  assert.equal(headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(headers['anthropic-beta'], 'server-side-fallback-2026-07-01');
  assert.equal(headers.Authorization, undefined);
  assert.deepEqual(body, {
    model: 'claude-sonnet-5-6',
    max_tokens: 7000,
    messages: [
      { role: 'user', content: 'Write.' },
      { role: 'assistant', content: '{"draft": 1}' },
      { role: 'user', content: 'Fix it.' },
    ],
    output_config: { effort: 'low' },
    fallbacks: 'default',
    stream: true,
    system: [{ type: 'text', text: 'Rules.', cache_control: { type: 'ephemeral' } }],
  });
  assert.deepEqual(r.json, { ok: true });
  assert.equal(r.model, 'claude-sonnet-5-6');
  assert.deepEqual(r.usage, {
    prompt_tokens: 3000,
    completion_tokens: 500,
    cached_tokens: 2000,
    written_tokens: 0,
    thinking_tokens: 120,
    cost: (1000 * 2 + 2000 * 0.1 + 500 * 10) / 1e6,
  });
  assert.equal('fallback' in r, false);
});

test('ai: room for the reply grows with the effort and with a schema, within what a model writes', async () => {
  const room = async (config, options) => {
    const api = config.provider === 'anthropic' ? claudeApi() : scripted([reply('{"ok":true}')]);
    await ai.chat(config, { messages: ask, maxTokens: 3000, fetch: api, ...options });
    return api.seen[0].body.max_tokens;
  };
  assert.equal(await room(claude(''), {}), 7000);
  assert.equal(await room(claude(''), { effort: 'medium' }), 15000);
  assert.equal(await room(claude(''), { effort: 'high' }), 27000);
  assert.equal(await room(claude(''), { effort: 'high', schema: SCHEMA }), 30000, 'twice the reply, to match a schema');
  assert.equal(await room(claude(''), { effort: 'high', maxTokens: 90000 }), 64000);
  assert.equal(await room(claude('claude-3-5-haiku-20241022'), {}).catch(() => 'gone'), 'gone', 'a retired model');
  // OpenRouter reserves credit for the longest reply it's asked for: room for thinking only where there will be any.
  assert.equal(await room(router(''), {}), 3000);
  assert.equal(await room(router(''), { effort: 'medium' }), 15000);
  assert.equal(await room(router('anthropic/claude-sonnet-5.6'), {}), 7000);
  assert.equal(await room(own('m'), { effort: 'high' }), 3000, 'whether it thinks is its own business');
});

test('ai: OpenRouter: each family told to think its own way, Claude’s prompts cached', async () => {
  const sent = async (model, options = {}) => {
    const fetch = scripted([reply('{"ok":true}', { usage: { cost: 0.001 } })]);
    const r = await ai.chat(router(model), { messages: ask, json: true, temperature: 0.4, fetch, ...options });
    assert.equal(r.usage.cost, 0.001);
    return fetch.seen[0];
  };
  const first = await sent('');
  assert.equal(first.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(first.headers.Authorization, 'Bearer sk-or-test');
  assert.deepEqual(first.body, {
    model: 'deepseek/deepseek-v4.1-flash',
    messages: ask,
    max_tokens: 4000,
    temperature: 0.4,
    response_format: { type: 'json_object' },
    reasoning: { enabled: false },
    stream: true,
  });
  // OpenRouter lists both 5.6 models' reasoning as mandatory: switched off, it's a 400.
  const sonnet = (await sent('anthropic/claude-sonnet-5.6')).body;
  assert.deepEqual(sonnet.reasoning, { effort: 'low', exclude: true });
  assert.equal('temperature' in sonnet, false);
  assert.deepEqual(sonnet.messages[0].content, [
    { type: 'text', text: 'Rules.', cache_control: { type: 'ephemeral' } },
  ]);
  assert.equal(sonnet.messages[1].content, 'Write.');
  assert.deepEqual((await sent('anthropic/claude-haiku-5.5')).body.reasoning, { enabled: false });
  assert.deepEqual((await sent('anthropic/claude-haiku-5.5', { effort: 'medium' })).body.reasoning, {
    effort: 'medium',
    exclude: true,
  });
  for (const k of ['fallbacks', 'speed', 'thinking', 'output_config']) assert.equal(k in sonnet, false, k);
});

test('ai: DeepSeek’s own API: today’s model names, its own thinking switch, plain JSON mode', async () => {
  const fetch = scripted([reply('{"ok":true}'), reply('{"ok":true}')]);
  const ds = { provider: 'deepseek', apiKey: 'sk-ds' };
  await ai.chat(ds, { messages: ask, schema: SCHEMA, fetch });
  assert.equal(fetch.seen[0].url, 'https://api.deepseek.com/chat/completions');
  assert.deepEqual(fetch.seen[0].body, {
    model: 'deepseek-flash',
    messages: ask,
    max_tokens: 4000,
    temperature: 0.4,
    response_format: { type: 'json_object' },
    thinking: { type: 'disabled' },
    stream: true,
    stream_options: { include_usage: true },
  });
  await ai.chat(ds, { messages: ask, effort: 'high', fetch });
  assert.deepEqual(fetch.seen[1].body.thinking, { type: 'enabled' });
  assert.equal(fetch.seen[1].body.reasoning_effort, 'high');
  assert.deepEqual(
    ai.suggestions('deepseek').map((m) => m.id),
    ['deepseek-flash', 'deepseek-v4-pro'],
    'deepseek-chat and deepseek-reasoner were switched off in July 2026',
  );
});

test('ai: any other provider gets the plain request everyone takes', async () => {
  const fetch = scripted([reply('hello')]);
  const r = await ai.chat(own('some-model'), { messages: ask, effort: 'high', fetch });
  assert.equal(r.text, 'hello');
  assert.deepEqual(fetch.seen[0].body, {
    model: 'some-model',
    messages: ask,
    max_tokens: 4000,
    temperature: 0.4,
  });
});

/* ------------------------------------------------------------- parts and caching */

const parts = [
  { role: 'system', content: [{ text: 'Rules. ' }, { text: 'More rules.' }] },
  { role: 'user', content: [{ text: 'Candidate. ', cache: true }, 'Posting. ', { text: '' }, { text: 'Question?' }] },
];

test('ai: parts join with nothing between; a cache mark goes where the shared prefix ends', async () => {
  const api = claudeApi();
  await ai.chat(claude(''), { messages: parts, fetch: api });
  const { system, messages } = api.seen[0].body;
  assert.deepEqual(system, [{ type: 'text', text: 'Rules. More rules.', cache_control: { type: 'ephemeral' } }]);
  assert.deepEqual(messages, [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Candidate. ', cache_control: { type: 'ephemeral' } },
        { type: 'text', text: 'Posting. ' },
        { type: 'text', text: 'Question?' },
      ],
    },
  ]);

  const fetch = scripted([reply('ok'), reply('ok'), reply('ok')]);
  await ai.chat(router(''), { messages: parts, fetch });
  assert.deepEqual(fetch.seen[0].body.messages, [
    { role: 'system', content: 'Rules. More rules.' },
    { role: 'user', content: 'Candidate. Posting. Question?' },
  ]);
  await ai.chat(router('anthropic/claude-opus-5.6'), { messages: parts, fetch });
  assert.deepEqual(fetch.seen[1].body.messages[1].content[0], {
    type: 'text',
    text: 'Candidate. ',
    cache_control: { type: 'ephemeral' },
  });
  // Parts with no mark are only a string in pieces.
  const plain = [{ role: 'user', content: [{ text: 'a' }, { text: 'b' }] }];
  await ai.chat(router('anthropic/claude-opus-5.6'), { messages: plain, fetch });
  assert.deepEqual(fetch.seen[2].body.messages, [{ role: 'user', content: 'ab' }]);
});

test('ai: never more cache marks than the API takes', async () => {
  const api = claudeApi();
  const many = [1, 2, 3, 4, 5].map((n) => ({ text: `Part ${n}. `, cache: true }));
  await ai.chat(claude(''), {
    messages: [
      { role: 'system', content: 'Rules.' },
      { role: 'user', content: many },
    ],
    fetch: api,
  });
  assert.deepEqual(api.refused, []);
  assert.deepEqual(
    api.seen[0].body.messages[0].content.map((b) => !!b.cache_control),
    [false, false, true, true, true],
  );
});

test('ai: of the calls that share a prompt, the first goes ahead to put it in the cache', async () => {
  ai.TIMING.warm = 2000;
  const shared = 'What everyone shares. '.repeat(200);
  let begin;
  const begun = new Promise((r) => (begin = r));
  const api = claudeApi(async (body, n) => {
    if (n === 1) await begun;
    return '{"ok":true}';
  });
  const call = (q, text = shared) =>
    ai.chat(claude(''), {
      messages: [
        { role: 'system', content: 'Rules.' },
        { role: 'user', content: [{ text, cache: true }, { text: q }] },
      ],
      json: true,
      fetch: api,
    });
  const all = Promise.all([call('one'), call('two'), call('three'), call('other', 'Another prompt. '.repeat(200))]);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(api.seen.length, 2, 'the first of those sharing it, and the one that doesn’t');
  begin();
  await all;
  assert.equal(api.seen.length, 4);
  // It's in the cache now: nobody waits for anybody.
  await Promise.all([call('four'), call('five')]);
  assert.equal(api.seen.length, 6);
  quick();
});

/* ------------------------------------------------------------------ streaming */

test('ai: a stream cut anywhere between two bytes reads the same', async () => {
  const text = '{"ok": true, "said": "Größe – “ok” 👍"}';
  const whole = claudeEvents(
    message('claude-sonnet-5-6', [
      { type: 'thinking', thinking: '', signature: 's' },
      { type: 'text', text },
    ]),
  );
  const bytes = Buffer.from(whole.join(''));
  for (const size of [1, 3, 17, 1000]) {
    const chunks = [];
    for (let i = 0; i < bytes.length; i += size) chunks.push(bytes.subarray(i, i + size));
    const body = new ReadableStream({
      start(c) {
        for (const x of chunks) c.enqueue(new Uint8Array(x));
        c.close();
      },
    });
    const api = claudeApi(() => new Response(body, { headers: { 'content-type': 'text/event-stream' } }));
    const r = await ai.chat(claude(''), { messages: ask, json: true, fetch: api });
    assert.equal(r.text, text, `${size} bytes at a time`);
    assert.equal(r.usage.completion_tokens, 500, 'the counts at the end, not those it began with');
  }
  // Windows line ends, and no blank line after the last event.
  const crlf = whole.join('').replace(/\n/g, '\r\n').trimEnd();
  const r = await ai.chat(claude(''), {
    messages: ask,
    json: true,
    fetch: claudeApi(() => streamed(pieces(crlf, 11))),
  });
  assert.equal(r.json.ok, true);
});

test('ai: a streamed reply says what it’s doing: thinking, then writing, and how much', async () => {
  const told = [];
  await ai.chat(claude(''), {
    messages: ask,
    fetch: claudeApi(() => 'Dear hiring team, I am writing.'),
    onProgress: (p) => told.push(p),
  });
  assert.deepEqual(told[0], { stage: 'thinking', chars: 0 });
  assert.deepEqual(told[told.length - 1], { stage: 'writing', chars: 31 });
  const chars = told.filter((p) => p.stage === 'writing').map((p) => p.chars);
  assert.deepEqual(
    chars,
    [...chars].sort((a, b) => a - b),
  );

  const routed = [];
  const events = openaiEvents({
    model: 'm',
    text: 'Dear hiring team',
    usage: { prompt_tokens: 5, completion_tokens: 9 },
  });
  events.splice(1, 0, `data: ${JSON.stringify({ choices: [{ delta: { reasoning: 'Hmm' } }] })}\n\n`);
  await ai.chat(router(''), { messages: ask, fetch: scripted([streamed(events)]), onProgress: (p) => routed.push(p) });
  assert.deepEqual([routed[0].stage, routed[routed.length - 1]], ['thinking', { stage: 'writing', chars: 16 }]);

  // Not at every word: the same stage a few times a second at most.
  ai.TIMING.tell = 1000;
  const few = [];
  await ai.chat(claude(''), {
    messages: ask,
    fetch: claudeApi(() => 'word '.repeat(500)),
    onProgress: (p) => few.push(p),
  });
  assert.deepEqual(
    few.map((p) => p.stage),
    ['thinking', 'writing'],
  );
  quick();
});

test('ai: one line says what every call a card waits on is doing', async () => {
  const opus = claude('claude-opus-5-6');
  assert.equal(ai.doing(opus, []), '');
  assert.equal(ai.doing(opus, {}), 'Waiting for Claude Opus 5.6’s reply…');
  assert.equal(ai.doing(own('llama-4'), {}), 'Waiting for llama-4’s reply…');
  assert.equal(ai.doing(opus, { stage: 'thinking', chars: 0 }), 'Claude Opus 5.6 is thinking…');
  assert.equal(
    ai.doing(router(''), { stage: 'waiting', chars: 0, seconds: 12 }),
    'OpenRouter asked for a pause: carrying on within 12 seconds',
  );
  const looking = (more) => ai.doing(opus, { stage: 'searching', chars: 0, ...more });
  assert.equal(looking({ query: 'HBK careers' }), 'Searching the web for “HBK careers”');
  assert.equal(looking({ url: 'https://www.hbk.com/careers/' }), 'Reading hbk.com/careers');

  const said = [];
  const watched = ai.watch(router(''), (words) => said.push(words));
  const call = (steps) => watched(async (onProgress) => steps(onProgress));
  let finishFirst;
  const first = call(async (tell) => {
    tell({ stage: 'writing', chars: 1000 });
    await new Promise((resolve) => (finishFirst = resolve));
  });
  const second = call(async (tell) => {
    tell({ stage: 'thinking', chars: 0 });
    tell({ stage: 'writing', chars: 200 });
    finishFirst();
    await first;
    tell({ stage: 'writing', chars: 300 });
    throw new Error('stopped');
  });
  await assert.rejects(second, /stopped/);
  const writing = (n) => `DeepSeek V4.1 Flash is writing: ${n} characters so far`;
  assert.deepEqual(said, [
    'Waiting for DeepSeek V4.1 Flash’s reply…',
    writing('1,000'),
    writing('1,200'),
    writing('1,300'),
    '',
  ]);
});

test('ai: OpenRouter’s stream: its keep-alive comments, its usage at the end, its errors half-way', async () => {
  const usage = {
    prompt_tokens: 1000,
    completion_tokens: 300,
    prompt_tokens_details: { cached_tokens: 700 },
    completion_tokens_details: { reasoning_tokens: 40 },
    cost: 0.0012,
  };
  let fetch = scripted([
    streamed(pieces(openaiEvents({ model: 'deepseek/x', text: '{"ok":true}', usage }).join(''), 13)),
  ]);
  let r = await ai.chat(router(''), { messages: ask, json: true, fetch });
  assert.deepEqual(r.json, { ok: true });
  assert.equal(r.model, 'deepseek/x');
  assert.deepEqual([r.usage.cost, r.usage.cached_tokens, r.usage.thinking_tokens], [0.0012, 700, 40]);

  // It never said it was done, but the model had finished.
  fetch = scripted([streamed(openaiEvents({ model: 'm', text: 'ok' }, { done: false }))]);
  assert.equal((await ai.chat(router(''), { messages: ask, fetch })).text, 'ok');

  const half = openaiEvents({ model: 'm', text: '{"ok":true}' }).slice(0, 3);
  const error = { code: 429, message: 'Rate limit exceeded', metadata: { error_type: 'rate_limit_exceeded' } };
  half.push(`data: ${JSON.stringify({ error, choices: [{ delta: { content: '' }, finish_reason: 'error' }] })}\n\n`);
  fetch = scripted([streamed(half), reply('{"ok":true}')]);
  r = await ai.chat(router(''), { messages: ask, json: true, fetch });
  assert.equal(fetch.seen.length, 2);
  assert.deepEqual(r.json, { ok: true });
});

test('ai: a provider or proxy that answers a streamed request in one piece is read just the same', async () => {
  for (const respond of [
    (body) => json(200, message(body.model, '{"ok": true}')),
    // Its events, gathered up and sent as something else, or as nothing in particular.
    (body) =>
      new Response(claudeEvents(message(body.model, '{"ok": true}')).join(''), {
        headers: { 'content-type': 'text/plain' },
      }),
    (body) => ({
      ok: true,
      status: 200,
      text: async () => claudeEvents(message(body.model, '{"ok": true}')).join(''),
    }),
  ]) {
    const seen = [];
    const fetch = async (url, init) => {
      seen.push(url);
      return respond(JSON.parse(init.body));
    };
    const r = await ai.chat(claude(''), { messages: ask, json: true, fetch });
    assert.deepEqual(r.json, { ok: true });
    assert.equal(r.usage.completion_tokens, 500);
    assert.equal(seen.length, 1);
  }
});

test('ai: a stream that breaks half-way is asked for again, never read as if it were whole', async () => {
  // All of the JSON arrived, but nothing said the message was finished.
  const unfinished = () => claudeEvents(message('claude-sonnet-5-6', '{"ok": false}'), { stop: false }).slice(0, -1);
  for (const broken of [
    () => streamed(unfinished()),
    () => streamed(unfinished(), { end: 'cut' }),
    () => streamed([...unfinished(), 'event: message_delta\ndata: {"type":"mess']),
  ]) {
    const api = claudeApi((body, n) => (n === 1 ? broken() : '{"ok": true}'));
    const r = await ai.chat(claude(''), { messages: ask, json: true, fetch: api });
    assert.deepEqual(r.json, { ok: true });
    assert.equal(api.seen.length, 2);
  }
  const api = claudeApi(() => streamed(unfinished()));
  await assert.rejects(ai.chat(claude(''), { messages: ask, fetch: api }), code('network', /dropped/));
  assert.equal(api.seen.length, 3);
  // OpenRouter's, the same.
  const cut = () => streamed(openaiEvents({ model: 'm', text: '{"ok":false}' }, { done: false }).slice(0, -1));
  const fetch = scripted([cut(), reply('{"ok":true}')]);
  assert.deepEqual((await ai.chat(router(''), { messages: ask, json: true, fetch })).json, { ok: true });
});

test('ai: an error inside a stream is the error it would have been', async () => {
  const start = claudeEvents(message('claude-sonnet-5-6', 'x')).slice(0, 3);
  const failing = (type) => () => streamed([...start, event('error', { error: { type, message: 'Overloaded' } })]);
  let api = claudeApi((body, n) => (n === 1 ? failing('overloaded_error')() : 'fine'));
  assert.equal((await ai.chat(claude(''), { messages: ask, fetch: api })).text, 'fine');
  api = claudeApi(failing('overloaded_error'));
  await assert.rejects(ai.chat(claude(''), { messages: ask, fetch: api }), code('overloaded', /overloaded right now/));
  assert.equal(api.seen.length, 5);
  api = claudeApi(failing('invalid_request_error'));
  await assert.rejects(ai.chat(claude(''), { messages: ask, fetch: api }), code(null, /returned an error \(400\)/));
  assert.equal(api.seen.length, 1);
});

test('ai: silence ends a reply, not length', async () => {
  Object.assign(ai.TIMING, { first: 60, idle: 60, limit: 5000, plain: 60, delay: 1 });
  const events = claudeEvents(message('claude-sonnet-5-6', '{"ok": true}'));
  // Four times the idle limit all told, a ping or a word at least every 20 ms.
  const pings = Array.from({ length: 10 }, () => 'event: ping\ndata: {"type": "ping"}\n\n');
  let api = claudeApi((b, n, init) =>
    streamed([events[0], ...pings, ...events.slice(1)], { gap: 20, signal: init.signal }),
  );
  assert.deepEqual((await ai.chat(claude(''), { messages: ask, json: true, fetch: api })).json, { ok: true });
  assert.equal(api.seen.length, 1);

  // Gone quiet: given up on, and tried once more.
  api = claudeApi((b, n, init) => streamed(events.slice(0, 4), { end: 'hang', signal: init.signal }));
  await assert.rejects(ai.chat(claude(''), { messages: ask, fetch: api }), code('timeout', /took too long/));
  assert.equal(api.seen.length, 2);
  // Never even begun.
  const never = (url, init) =>
    new Promise((resolve, reject) =>
      init.signal.addEventListener('abort', () => reject(new DOMException('x', 'AbortError'))),
    );
  await assert.rejects(ai.chat(claude(''), { messages: ask, fetch: never }), code('timeout'));
  await assert.rejects(ai.chat(own('m'), { messages: ask, fetch: never }), code('timeout'));
  // Pings for ever are no reply either.
  ai.TIMING.limit = 90;
  api = claudeApi((b, n, init) =>
    streamed([events[0], ...pings, ...pings, ...pings], { gap: 10, end: 'hang', signal: init.signal }),
  );
  await assert.rejects(ai.chat(claude(''), { messages: ask, fetch: api }), code('timeout'));
  quick();
});

test('ai: Stop stops a reply half-way, and a wait', async () => {
  const stop = () => Object.assign(new Error('Stopped.'), { name: 'AbortError' });
  const events = claudeEvents(message('claude-sonnet-5-6', 'A long letter. '.repeat(50)));
  let controller = new AbortController();
  const api = claudeApi((b, n, init) => streamed(events, { gap: 3, signal: init.signal }));
  await assert.rejects(
    ai.chat(claude(''), {
      messages: ask,
      fetch: api,
      signal: controller.signal,
      onProgress: (p) => p.chars > 20 && controller.abort(stop()),
    }),
    /Stopped/,
  );
  assert.equal(api.seen.length, 1);
  controller = new AbortController();
  const fetch = scripted([{ status: 429, body: {}, headers: { 'retry-after': '30' } }]);
  setTimeout(() => controller.abort(stop()), 20);
  const started = Date.now();
  await assert.rejects(
    ai.chat(own('stopped', { apiKey: 'stopped' }), { messages: ask, fetch, signal: controller.signal }),
    /Stopped/,
  );
  assert.ok(Date.now() - started < 1000);
  await assert.rejects(ai.chat(claude(''), { messages: ask, fetch: api, signal: controller.signal }), /Stopped/);
  assert.equal(api.seen.length, 1, 'a call already stopped asks nothing');
});

/* ------------------------------------------------------------------- schemas */

test('ai: a schema goes to each provider in its own form, and is JSON whatever it does with it', async () => {
  const api = claudeApi();
  const r = await ai.chat(claude(''), { messages: ask, schema: SCHEMA, fetch: api });
  assert.deepEqual(r.json, { ok: true });
  assert.deepEqual(api.seen[0].body.output_config, {
    effort: 'low',
    format: { type: 'json_schema', schema: SCHEMA.schema },
  });
  const format = {
    type: 'json_schema',
    json_schema: { name: 'letter', strict: true, schema: SCHEMA.schema },
  };
  for (const config of [router(''), router('anthropic/claude-sonnet-5.6'), own('takes-schemas')]) {
    const fetch = scripted([reply('{"ok":true}')]);
    assert.deepEqual((await ai.chat(config, { messages: ask, schema: SCHEMA, fetch })).json, { ok: true });
    assert.deepEqual(fetch.seen[0].body.response_format, format);
  }
});

test('ai: a schema a provider won’t take: plain JSON mode, then the prompt’s words, and other schemas still tried', async () => {
  const config = own('no-schemas');
  let fetch = scripted([
    bad('Invalid value: response_format.type json_schema is unavailable'),
    bad('response_format is not supported'),
    reply('{"ok":true}'),
  ]);
  const chat = (schema, f) => ai.chat(config, { messages: ask, schema, fetch: f });
  assert.deepEqual((await chat(SCHEMA, fetch)).json, { ok: true });
  assert.deepEqual(
    fetch.seen.map((s) => s.body.response_format && s.body.response_format.type),
    ['json_schema', 'json_object', undefined],
  );
  fetch = scripted([reply('{"ok":true}'), reply('{"ok":true}')]);
  await chat(SCHEMA, fetch);
  assert.equal('response_format' in fetch.seen[0].body, false, 'not asked for again');
  await chat({ ...SCHEMA, name: 'another' }, fetch);
  assert.equal(fetch.seen[1].body.response_format.json_schema.name, 'another');

  // A server that only says the request is bad: it worked before there were schemas, so it goes on working.
  fetch = scripted([{ status: 422, body: { detail: 'Unprocessable Entity' } }, reply('{"ok":true}')]);
  assert.deepEqual((await ai.chat(own('terse'), { messages: ask, schema: SCHEMA, fetch })).json, { ok: true });
  // OpenRouter, when no host of the model takes one.
  fetch = scripted([bad('No endpoints found that can handle the requested parameters.', 404), reply('{"ok":true}')]);
  await ai.chat(router('some/model'), { messages: ask, schema: SCHEMA, fetch });
  assert.deepEqual(fetch.seen[1].body.response_format, { type: 'json_object' });
  // Claude says what it can't compile, by the schema's own fault.
  const loose = { name: 'loose', schema: { type: 'object', properties: {} } };
  const api = claudeApi();
  assert.deepEqual((await ai.chat(claude(''), { messages: ask, schema: loose, fetch: api })).json, { ok: true });
  assert.equal(api.refused.length, 1);
});

test('ai: a reply that never matched its schema is thrown away: once more, then without the schema', async () => {
  const missed = (model) => message(model, '{"ok": fal', { stop_reason: 'schema_enforcement_failed' });
  let api = claudeApi((body, n) => (n < 3 ? missed(body.model) : '{"ok": true}'));
  const r = await ai.chat(claude(''), { messages: ask, schema: SCHEMA, fetch: api });
  assert.deepEqual(r.json, { ok: true });
  assert.deepEqual(
    api.seen.map((s) => !!s.body.output_config.format),
    [true, true, false],
  );
  api = claudeApi();
  await ai.chat(claude(''), { messages: ask, schema: SCHEMA, fetch: api });
  assert.ok(api.seen[0].body.output_config.format, 'for that call alone');
  // Too many schemas compiled this minute: this call does without.
  const busy = {
    error: {
      type: 'rate_limit_error',
      message: 'x',
      details: { error_code: 'schema_compilation_rate_limit_exceeded' },
    },
  };
  api = claudeApi((body, n) => (n === 1 ? json(429, busy) : '{"ok": true}'));
  await ai.chat(claude(''), { messages: ask, schema: SCHEMA, fetch: api });
  assert.deepEqual(
    api.seen.map((s) => !!s.body.output_config.format),
    [true, false],
  );
  // Held to a schema, the JSON is the last of what it wrote.
  api = claudeApi((body) =>
    message(body.model, [
      { type: 'text', text: 'Here is {the} answer.' },
      { type: 'text', text: '{"ok": true}' },
    ]),
  );
  assert.deepEqual((await ai.chat(claude(''), { messages: ask, schema: SCHEMA, fetch: api })).json, { ok: true });
});

test('ai: replies that can’t be used are asked for again: not JSON, empty, or cut short, with more room', async () => {
  let fetch = scripted([reply('not json'), reply('{"a":1}')]);
  assert.deepEqual((await ai.chat(router(''), { messages: ask, json: true, fetch })).json, { a: 1 });
  fetch = scripted([reply('no'), reply('no'), reply('no')]);
  await assert.rejects(ai.chat(router(''), { messages: ask, json: true, fetch }), code('json', /not valid JSON/));

  for (const [text, options] of [
    ['', { json: true }],
    ['{"ok": tr', { json: true }],
    ['Dear hiring te', {}],
  ]) {
    const api = claudeApi((body, n) =>
      n === 1 ? message(body.model, text ? text : [], { stop_reason: 'max_tokens' }) : '{"ok": true}',
    );
    const r = await ai.chat(claude(''), { messages: ask, maxTokens: 1000, fetch: api, ...options });
    assert.equal(r.text, '{"ok": true}');
    assert.deepEqual(
      api.seen.map((s) => s.body.max_tokens),
      [5000, 10000],
    );
  }
  const cut = { status: 200, body: { model: 'm', choices: [{ message: { content: '' }, finish_reason: 'length' }] } };
  fetch = scripted([cut, structuredClone(cut), reply('x')]);
  await ai.chat(own('short'), { messages: ask, maxTokens: 6000, fetch });
  assert.deepEqual(
    fetch.seen.map((s) => s.body.max_tokens),
    [6000, 12000, 16000],
    'never above what a provider is asked for at most',
  );
});

/* ---------------------------------------------------- what a model refuses, remembered */

test('ai: a setting a model refuses is left out, then and on every later call', async () => {
  // A reasoning model on OpenRouter that can't be told not to: the least of it instead.
  let fetch = scripted([
    bad('Reasoning is mandatory for this endpoint and cannot be disabled.'),
    reply('{"ok":true}'),
    reply('{"ok":true}'),
  ]);
  const config = router('some/thinker');
  await ai.chat(config, { messages: ask, json: true, fetch });
  assert.deepEqual(fetch.seen[1].body.reasoning, { effort: 'low', exclude: true });
  await ai.chat(config, { messages: ask, json: true, fetch });
  assert.deepEqual(fetch.seen[2].body.reasoning, { effort: 'low', exclude: true }, 'no second 400');

  // What the provider said is in OpenRouter's metadata.
  const raw = '{"error":{"message":"`temperature` is not supported for this model."}}';
  fetch = scripted([
    { status: 400, body: { error: { message: 'Provider returned error', code: 400, metadata: { raw } } } },
    reply('ok'),
  ]);
  await ai.chat(router('some/cold'), { messages: ask, temperature: 0.4, fetch });
  assert.equal(fetch.seen[0].body.temperature, 0.4);
  assert.equal('temperature' in fetch.seen[1].body, false);

  // OpenAI's newer models, through "Other": the same limit by another name.
  fetch = scripted([
    bad("Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead."),
    reply('ok'),
  ]);
  await ai.chat(own('gpt-next'), { messages: ask, fetch });
  assert.equal(fetch.seen[1].body.max_completion_tokens, 4000);
  assert.equal('max_tokens' in fetch.seen[1].body, false);

  // A Claude newer than this list that thinks its own way: the effort its refusal also names stays.
  const refuse = (msg) => json(400, { type: 'error', error: { type: 'invalid_request_error', message: msg } });
  const later = claudeApi((body, n) =>
    n === 1 ? refuse('"thinking.type.disabled" is not supported for this model. Use "output_config.effort".') : 'ok',
  );
  await ai.chat(claude('claude-haiku-5-5'), { messages: ask, fetch: later });
  assert.equal('thinking' in later.seen[1].body, false);
  assert.deepEqual(later.seen[1].body.output_config, { effort: 'low' });

  // A 400 about something else is an error, not a setting to drop.
  const api = claudeApi(() => refuse('messages: text content blocks must be non-empty'));
  await assert.rejects(ai.chat(claude(''), { messages: ask, fetch: api }), code(null, /non-empty/));
  assert.equal(api.seen.length, 1);
});

/** The client as a background started afresh has it, with `area` as its storage.session. */
function restarted(area) {
  const source = fs.readFileSync(path.join(__dirname, '../../extension/lib/ai.js'), 'utf8');
  const fresh = { util: JTF.util, api: { storage: { session: area } } };
  new Function('globalThis', 'module', source)({ JTF: fresh, fetch: () => {} }, undefined);
  Object.assign(fresh.ai.TIMING, { delay: 1, spacing: 1 });
  return fresh.ai;
}

test('ai: what a model refused is remembered when the background restarts, until the browser closes', async () => {
  let kept = {};
  const area = {
    get: async (k) => (k in kept ? { [k]: structuredClone(kept[k]) } : {}),
    set: async (items) => void Object.assign(kept, structuredClone(items)),
  };
  const config = router('some/thinker');
  let fetch = scripted([bad('Reasoning is mandatory and cannot be disabled'), reply('ok')]);
  await restarted(area).chat(config, { messages: ask, fetch });
  assert.equal(fetch.seen.length, 2);
  assert.doesNotMatch(JSON.stringify(kept), /sk-or-test|Write/, 'neither the key nor anything asked');
  fetch = scripted([reply('ok')]);
  await restarted(area).chat(config, { messages: ask, fetch });
  assert.deepEqual(fetch.seen[0].body.reasoning, { effort: 'low', exclude: true });
  // Test connection asks afresh: a key may be allowed more by now.
  fetch = scripted([reply('{"ok":true}'), reply('ok')]);
  const again = restarted(area);
  await again.test(config, { fetch });
  assert.deepEqual(fetch.seen[0].body.reasoning, { enabled: false });
  // The browser was closed.
  kept = {};
  fetch = scripted([reply('ok')]);
  await restarted(area).chat(config, { messages: ask, fetch });
  assert.deepEqual(fetch.seen[0].body.reasoning, { enabled: false });
  // A browser without one, or one that fails, is no trouble.
  const failing = {
    get: async () => Promise.reject(new Error('no')),
    set: async () => Promise.reject(new Error('no')),
  };
  fetch = scripted([bad('Reasoning is mandatory and cannot be disabled'), reply('ok')]);
  assert.equal((await restarted(failing).chat(config, { messages: ask, fetch })).text, 'ok');
});

test('ai: a model that needs data kept, for an organisation that keeps none: Sonnet answers, and says so', async () => {
  const config = claude('claude-opus-5-6');
  const api = claudeApi(undefined, { retention: false });
  const r = await ai.chat(config, { messages: ask, json: true, fetch: api });
  assert.equal(r.model, 'claude-sonnet-5-6');
  assert.deepEqual([r.fallback.from, r.fallback.to], ['Claude Opus 5.6', 'Claude Sonnet 5.6']);
  assert.match(r.fallback.reason, /data kept for 30 days/);
  assert.equal(r.usage.cost, (1000 * 2 + 2000 * 0.1 + 500 * 10) / 1e6);
  assert.equal(api.refused.length, 1);
  const next = await ai.chat(config, { messages: ask, json: true, fetch: api });
  assert.equal(api.refused.length, 1, 'asked straight away from then on');
  assert.equal(next.fallback.to, 'Claude Sonnet 5.6');
  // Turned on since: Test connection finds out.
  const on = claudeApi();
  const t = await ai.test(config, { fetch: on });
  assert.equal(t.model, 'claude-opus-5-6');
  assert.equal('fallback' in t, false);
  const off = await ai.test(config, { fetch: claudeApi(undefined, { retention: false }) });
  assert.equal(off.fallback.to, 'Claude Sonnet 5.6');
  await ai.test(config, { fetch: on });
});

/* -------------------------------------------------- refusals, prices and fast mode */

test('ai: a request Claude declines goes to the model Anthropic hands it to, said and paid for as such', async () => {
  const usage = {
    input_tokens: 400,
    output_tokens: 200,
    iterations: [
      { type: 'message', model: 'claude-sonnet-5-6', input_tokens: 500, output_tokens: 10 },
      { type: 'fallback_message', model: 'claude-opus-4-8', input_tokens: 400, output_tokens: 200 },
    ],
  };
  const content = [
    { type: 'fallback', from: { model: 'claude-sonnet-5-6' }, to: { model: 'claude-opus-4-8' } },
    { type: 'text', text: '{"ok": true}' },
  ];
  // Handed over half-way through a stream, the message still opened with the first model's name.
  const api = claudeApi(() => message('claude-sonnet-5-6', content, { usage }));
  const r = await ai.chat(claude(''), { messages: ask, json: true, fetch: api });
  assert.equal(r.model, 'claude-opus-4-8');
  assert.deepEqual(r.fallback, {
    from: 'Claude Sonnet 5.6',
    to: 'Claude Opus 4.8',
    reason: 'Claude Sonnet 5.6 declined this one',
  });
  assert.equal(r.usage.cost, (500 * 2 + 10 * 10 + 400 * 5 + 200 * 25) / 1e6, 'both are billed');

  const no = claudeApi((body) =>
    message(body.model, [], { stop_reason: 'refusal', stop_details: { type: 'refusal' } }),
  );
  await assert.rejects(ai.chat(claude(''), { messages: ask, fetch: no }), code('refusal', /declined/));
  await assert.rejects(ai.chat(claude(''), { messages: ask, schema: SCHEMA, fetch: no }), code('refusal'));
  assert.equal(no.seen.length, 2, 'a refusal is not asked again');
  const refused = { message: { content: null, refusal: 'I can’t help with that.' }, finish_reason: 'stop' };
  const fetch = scripted([{ status: 200, body: { choices: [refused] } }]);
  await assert.rejects(ai.chat(router(''), { messages: ask, fetch }), code('refusal'));
});

test('ai: a reply handed over half-way is one reply: the text either side of the hand-over is read together', async () => {
  const over = { type: 'fallback', from: { model: 'claude-sonnet-5-6' }, to: { model: 'claude-opus-4-8' } };
  const text = (t) => ({ type: 'text', text: t });
  const whole = '{"ok": true, "text": "I built a reconciliation tool in Python."}';
  const [half, rest] = [whole.slice(0, 47), whole.slice(47)];
  for (const [content, said] of [
    [[text(half), over, text(rest)], whole],
    // Thinking comes before the words that carry on; and a second hand-over is no different.
    [[text(half), over, { type: 'thinking', thinking: '', signature: 'c2ln' }, text(rest)], whole],
    [[text(half), over, text(rest.slice(0, 9)), over, text(rest.slice(9))], whole],
    // One that starts afresh is whole by itself.
    [[text(half), over, text(whole)], whole],
    [[text('Here it is.'), text(whole)], whole],
  ]) {
    const api = claudeApi(() => message('claude-sonnet-5-6', content));
    const r = await ai.chat(claude(''), { messages: ask, schema: SCHEMA, fetch: api });
    assert.equal(r.json.text, 'I built a reconciliation tool in Python.');
    assert.equal(r.text, said, 'what a round of fixes answers to is the whole of it');
    assert.equal(api.seen.length, 1, 'never paid for twice');
  }
  // Half a reply and nothing after it is still asked for again.
  const api = claudeApi((body, n) => message(body.model, n > 1 ? whole : [text(half), over, text(' tool')]));
  assert.equal((await ai.chat(claude(''), { messages: ask, schema: SCHEMA, fetch: api })).json.ok, true);
  assert.equal(api.seen.length, 2);
});

test('ai: what each Claude model’s tokens cost', async () => {
  const cost = async (model, usage, more = {}) => {
    const api = claudeApi((body) => message(body.model, 'ok', { usage }));
    return (await ai.chat(claude(model, more), { messages: ask, fetch: api })).usage.cost;
  };
  const usage = {
    input_tokens: 1e4,
    cache_creation_input_tokens: 1e4,
    cache_read_input_tokens: 1e4,
    output_tokens: 1e4,
  };
  // Dollars per million: input, a cache write (1.25×), a cache read, output.
  const table = {
    'claude-sonnet-5-6': [2, 2.5, 0.1, 10],
    'claude-opus-5-6': [4, 5, 0.2, 20],
    'claude-haiku-5-5': [0.1, 0.125, 0.01, 0.5],
    'claude-fable-5-2': [8, 10, 0.2, 40],
    'claude-opus-5-5': [4, 5, 0.2, 20],
    'claude-sonnet-5-5': [2, 2.5, 0.1, 10],
    'claude-opus-5': [5, 6.25, 0.5, 25],
    'claude-haiku-4-5-20251001': [1, 1.25, 0.1, 5],
  };
  const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-9, `${why}: ${a}, not ${b}`);
  for (const [model, p] of Object.entries(table))
    near(await cost(model, usage), p.reduce((a, b) => a + b) / 100, model);
  const long = { input_tokens: 9e4, cache_read_input_tokens: 2e4, output_tokens: 1000 };
  near(
    await cost('claude-haiku-5-5', long),
    (9e4 * 0.5 + 2e4 * 0.05 + 1000 * 2.5) / 1e6,
    'a prompt over 100,000 tokens',
  );
  assert.equal(await cost('claude-sonnet-6', usage), undefined, 'one it has no price for');
  near(await cost('claude-fable-5-2', { ...usage, speed: 'fast' }, { fast: true }), (2 * 58.2) / 100, 'fast mode');
});

test('ai: fast mode: asked for where there is one, priced at its premium, dropped when unavailable', async () => {
  const opus = (more) => claude('claude-opus-5-5', { fast: true, ...more });
  const fastReply = (body) => {
    const m = message(body.model, '{"ok": true}');
    m.usage.speed = body.speed || 'standard';
    return m;
  };
  let api = claudeApi(fastReply);
  let r = await ai.chat(opus(), { messages: ask, json: true, fetch: api });
  assert.equal(api.seen[0].body.speed, 'fast');
  assert.doesNotMatch(api.seen[0].headers['anthropic-beta'], /fast-mode/, 'no longer a beta on Opus 5.5');
  assert.equal(r.usage.speed, 'fast');
  assert.equal(r.usage.cost, (2 * (1000 * 4 + 2000 * 0.2 + 500 * 20)) / 1e6, 'twice the price');
  await ai.chat(claude('claude-opus-5', { fast: true }), { messages: ask, json: true, fetch: api });
  assert.match(api.seen[1].headers['anthropic-beta'], /fast-mode-2026-02-01/, 'Opus 5 still needs it');

  for (const config of [
    claude('', { fast: true }),
    claude('claude-opus-5-6', { fast: true }),
    claude('claude-opus-5-5'),
  ]) {
    api = claudeApi();
    await ai.chat(config, { messages: ask, json: true, fetch: api });
    assert.equal('speed' in api.seen[0].body, false, config.model);
  }
  const has = (model) => ai.hasFastMode('anthropic', model);
  assert.deepEqual(['claude-opus-5-5', 'claude-fable-5-2', 'claude-opus-5-6', 'claude-opus-4-8', ''].map(has), [
    true,
    true,
    false,
    false,
    false,
  ]);
  assert.equal(ai.hasFastMode('openrouter', 'anthropic/claude-opus-5.5'), false, 'Anthropic’s own API only');

  // Its own rate limit used up: on at the usual speed straight away, and fast again the next time.
  ai.TIMING.delay = 5000;
  api = claudeApi((body) => (body.speed ? json(429, { error: { message: 'rate_limit_error' } }) : fastReply(body)));
  r = await ai.chat(opus(), { messages: ask, json: true, fetch: api });
  assert.equal(r.usage.speed, 'standard');
  assert.deepEqual(
    api.seen.map((s) => s.body.speed),
    ['fast', undefined],
  );
  api = claudeApi(fastReply);
  assert.equal((await ai.chat(opus(), { messages: ask, json: true, fetch: api })).usage.speed, 'fast');
  quick();

  // A key that can't use it yet: the usual speed from then on, and Test connection says so.
  const notYet = claude('claude-opus-5', { fast: true });
  const denied = { error: { type: 'permission_error', message: 'Fast mode is not available to this organization.' } };
  api = claudeApi((body) => (body.speed ? json(403, denied) : '{"ok": true}'));
  assert.equal((await ai.test(notYet, { fetch: api })).fast, false);
  await ai.chat(notYet, { messages: ask, json: true, fetch: api });
  assert.equal(api.seen.length, 3, 'no second refusal');
  assert.equal((await ai.test(opus(), { fetch: claudeApi(fastReply) })).fast, true);
  assert.equal('fast' in (await ai.test(claude(''), { fetch: claudeApi() })), false);
});

/* ------------------------------------------------------------ what goes wrong, in words */

test('ai: each kind of trouble has its code, says what to do, and says whether asking again could help', async () => {
  const anthropic = (type, msg, details) => ({
    type: 'error',
    error: { type, message: msg, ...(details ? { details } : {}) },
  });
  const cases = [
    [
      claude(''),
      401,
      anthropic('authentication_error', 'invalid x-api-key'),
      'key',
      /rejected the API key.*platform\.claude\.com\/settings\/keys/,
      false,
    ],
    [
      claude(''),
      403,
      anthropic('permission_error', 'Your API key does not have permission to use the specified resource.'),
      'key',
      /rejected|isn’t allowed/,
      false,
    ],
    [claude(''), 403, anthropic('forbidden', 'Request not allowed from your region'), 'key', /where you are/, false],
    // Not the key: an organisation whose data settings turn requests from a browser away, whoever's key it is.
    [
      claude(''),
      401,
      anthropic(
        'authentication_error',
        'CORS requests are not allowed for this Organization because of custom retention settings.',
      ),
      'key',
      /organisation doesn’t take requests from a browser.*another organisation/,
      false,
    ],
    // The role of whoever made it, in the workspace asked for.
    [
      claude('', { workspace: 'wrkspc_01AbCdEfGhJkLmNpQrStUvWx' }),
      403,
      anthropic('permission_error', 'The account linked to this API key does not have permission for this endpoint.'),
      'workspace',
      /isn’t allowed to use the API in the workspace wrkspc_/,
      false,
    ],
    [
      claude(''),
      400,
      anthropic('invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'),
      'credit',
      /out of credit.*billing/,
      false,
    ],
    [claude(''), 402, anthropic('billing_error', 'Check your payment details.'), 'credit', /out of credit/, false],
    [
      claude(''),
      429,
      anthropic('rate_limit_error', 'x', { error_code: 'enforced_spend_limit_reached' }),
      'credit',
      /spending limit/,
      false,
    ],
    [
      claude(''),
      400,
      anthropic(
        'invalid_request_error',
        'You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.',
      ),
      'credit',
      /spending limit\. Raise it at platform\.claude\.com\/spending\/spend-limits, or wait until 1 January\./,
      false,
    ],
    [
      claude('claude-nope'),
      404,
      anthropic('not_found_error', 'model: claude-nope'),
      'model',
      /doesn’t offer the model “claude-nope”/,
      false,
    ],
    [
      claude(''),
      413,
      anthropic('request_too_large', 'Request exceeds the maximum size'),
      null,
      /too long for Claude Sonnet 5\.6/,
      false,
    ],
    [
      claude(''),
      429,
      anthropic('rate_limit_error', 'This request would exceed your rate limit'),
      'rate',
      /rate-limiting/,
      true,
    ],
    [claude(''), 529, anthropic('overloaded_error', 'Overloaded'), 'overloaded', /overloaded right now/, true],
    [claude(''), 500, anthropic('api_error', 'Internal server error'), 'overloaded', /had a problem \(500\)/, true],
    [claude(''), 504, anthropic('timeout_error', 'x'), 'timeout', /too long to answer/, true],
    [
      router(''),
      403,
      { error: { code: 403, message: 'Key limit exceeded (monthly limit).' } },
      'credit',
      /spending limit.*openrouter\.ai\/settings\/keys/,
      false,
    ],
    [
      router(''),
      403,
      { error: { code: 403, message: 'Your input was flagged', metadata: { reasons: ['x'] } } },
      'refusal',
      /declined/,
      false,
    ],
    [
      router('x/y'),
      400,
      { error: { code: 400, message: 'x/y is not a valid model ID' } },
      'model',
      /doesn’t offer the model “x\/y”/,
      false,
    ],
    [
      own('m'),
      429,
      { error: { code: 'insufficient_quota', message: 'You exceeded your current quota' } },
      'credit',
      /out of credit/,
      false,
    ],
    [own('m'), 400, { error: { message: 'The model `m` does not exist' } }, 'model', /doesn’t offer/, false],
    [own('m'), 400, { error: { message: 'Model Not Exist' } }, 'model', /doesn’t offer/, false],
    [
      claude(''),
      400,
      anthropic('invalid_request_error', 'This model does not support assistant message prefill.'),
      null,
      /prefill/,
      false,
    ],
    [own('m'), 401, 'Unauthorized', 'key', /ai\.example rejected the API key/, false],
    // An address without its "/v1", or with one too many: a page that isn't there, not a model that isn't.
    [
      own('m'),
      404,
      '<html><body>404 Not Found</body></html>',
      'setup',
      /nothing at ai\.example\/v1\/chat\/completions.*Check the API address/,
      false,
    ],
    [own('m'), 404, { error: { message: 'The model `m` does not exist' } }, 'model', /doesn’t offer/, false],
  ];
  for (const [config, status, body, want, words, retry] of cases) {
    const why = `${status} ${JSON.stringify(body)}`;
    const fetch = async () => json(status, body);
    const err = await ai
      .chat({ ...config, apiKey: `${config.apiKey}${status}` }, { messages: ask, fetch })
      .catch((e) => e);
    assert.equal(err.name, 'AIError', why);
    assert.equal(err.code, want, `${why}: ${err.message}`);
    assert.match(err.message, words, why);
    assert.equal(err.retry, retry, why);
  }
  const offline = await ai
    .chat(claude(''), { messages: ask, fetch: scripted([1, 2, 3].map(() => new TypeError('Failed to fetch'))) })
    .catch((e) => e);
  assert.equal(offline.code, 'network');
  assert.match(offline.message, /Couldn’t reach Claude \(Anthropic\).*isn’t blocking api\.anthropic\.com/);
  // A 200 with an error in it (OpenRouter, when the model's host failed).
  const inside = scripted([{ status: 200, body: { error: { code: 402, message: 'Insufficient credits' } } }]);
  await assert.rejects(ai.chat(router(''), { messages: ask, fetch: inside }), code('credit'));
});

test('ai: a rate limit is waited out for as long as the provider says, or given up on when that’s too long', async () => {
  ai.TIMING.patience = 2000;
  const limited = (after) => ({ status: 429, body: {}, headers: after ? { 'retry-after': String(after) } : {} });
  let fetch = scripted([limited(1), reply('ok')]);
  const told = [];
  await ai.chat(router('', { apiKey: 'a' }), { messages: ask, fetch, onProgress: (p) => told.push(p) });
  assert.ok(fetch.seen[1].at - fetch.seen[0].at >= 950, 'waited about a second');
  assert.deepEqual([told[0].stage, told[0].seconds >= 1], ['waiting', true]);

  fetch = scripted([limited(1200)]);
  await assert.rejects(
    ai.chat(router('', { apiKey: 'b' }), { messages: ask, fetch }),
    code('rate', /about 20 minutes/),
  );
  // Not while another provider could answer now.
  fetch = scripted([limited(10), reply('from the other')]);
  const both = router('', { apiKey: 'c', fallback: { provider: 'deepseek', apiKey: 'sk-ds', model: '' } });
  assert.equal((await ai.chat(both, { messages: ask, fetch })).text, 'from the other');
  // OpenRouter's 402 that passes: credit held by calls still running.
  fetch = scripted([{ status: 402, body: {}, headers: { 'retry-after': '1' } }, reply('ok')]);
  assert.equal((await ai.chat(router('', { apiKey: 'd' }), { messages: ask, fetch })).text, 'ok');
  ai.TIMING.patience = TIMING.patience;
});

test('ai: ten calls refused together go one after another, not all at once again', async () => {
  Object.assign(ai.TIMING, { delay: 40, spacing: 40 });
  const at = [];
  let n = 0;
  const fetch = async () => {
    n++;
    at.push(Date.now());
    return n <= 10 ? json(429, { error: { message: 'slow down' } }) : json(200, reply('ok').body);
  };
  const config = router('', { apiKey: 'ten' });
  await Promise.all(Array.from({ length: 10 }, () => ai.chat(config, { messages: ask, fetch })));
  assert.equal(at.length, 20, 'none was refused twice');
  const again = at.slice(10);
  const together = Math.max(...again.map((t) => again.filter((u) => Math.abs(u - t) < 15).length));
  assert.ok(together <= 2, `${together} at the same moment`);
  assert.ok(again[9] - again[0] > 200, `spread over ${again[9] - again[0]} ms`);
  // A different key was never told to wait, and this one is free again afterwards.
  const started = Date.now();
  await ai.chat(router('', { apiKey: 'other' }), { messages: ask, fetch });
  await ai.chat(config, { messages: ask, fetch });
  assert.ok(Date.now() - started < 200);
  quick();
});

test('ai: OpenRouter with little credit left: a shorter reply, when that’s still the whole of it', async () => {
  const poor = (n) =>
    bad(
      `This request requires more credits, or fewer max_tokens. You requested up to 7000 tokens, but can only afford ${n}.`,
      402,
    );
  let fetch = scripted([poor(5200), reply('ok')]);
  const config = router('anthropic/claude-sonnet-5.6');
  await ai.chat(config, { messages: ask, maxTokens: 3000, fetch });
  assert.equal(fetch.seen[1].body.max_tokens, 5200);
  fetch = scripted([poor(900)]);
  await assert.rejects(ai.chat(config, { messages: ask, maxTokens: 3000, fetch }), code('credit', /out of credit/));
});

test('ai: another provider stands in when one is out of credit or down, not when the key is wrong', async () => {
  const both = router('', { fallback: { provider: 'deepseek', apiKey: 'sk-ds', model: '' } });
  let fetch = scripted([{ status: 402, body: {} }, reply('{"a":1}')]);
  let r = await ai.chat(both, { messages: ask, json: true, fetch });
  assert.deepEqual(r.json, { a: 1 });
  assert.equal(fetch.seen[1].url, 'https://api.deepseek.com/chat/completions');
  assert.equal(fetch.seen[1].body.model, 'deepseek-flash', 'its own model, not OpenRouter’s');
  assert.equal(fetch.seen[1].headers.Authorization, 'Bearer sk-ds');
  assert.equal(fetch.seen[1].body.reasoning, undefined, 'OpenRouter’s reasoning setting stays with OpenRouter');
  assert.deepEqual([r.fallback.from, r.fallback.to], ['OpenRouter', 'DeepSeek']);
  assert.match(r.fallback.reason, /out of credit/);
  assert.equal(r.fallback.url, 'https://openrouter.ai/settings/credits', 'where to put that right, while it stands in');

  // Down after its retries.
  fetch = scripted([...[1, 2, 3].map(() => ({ status: 503, body: {} })), reply('ok')]);
  r = await ai.chat(both, { messages: ask, fetch });
  assert.equal(r.text, 'ok');
  assert.equal(fetch.seen.length, 4);

  // Neither can: each is said by its name, the chosen one's trouble first and its page the one to open.
  fetch = scripted([
    { status: 402, body: {} },
    { status: 401, body: {} },
  ]);
  await assert.rejects(ai.chat(both, { messages: ask, fetch }), (err) => {
    assert.match(err.message, /^Your OpenRouter account is out of credit.*DeepSeek, which stands in for it, couldn’t/);
    assert.match(err.message, /DeepSeek rejected the API key/);
    assert.equal(err.url, 'https://openrouter.ai/settings/credits');
    return code('credit')(err);
  });

  // A rejected key is the person's to fix: no stand-in hides it.
  fetch = scripted([{ status: 401, body: {} }, reply('ok')]);
  await assert.rejects(ai.chat(both, { messages: ask, fetch }), code('key'));
  assert.equal(fetch.seen.length, 1);
});

/* ------------------------------------------------------------ keys and the settings page */

test('ai: a request that never got through says why: offline, not allowed out, or something in the way', async (t) => {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const online = (onLine) => Object.defineProperty(globalThis, 'navigator', { value: { onLine }, configurable: true });
  const allowed = (yes) => (globalThis.chrome.permissions = { contains: async () => yes });
  t.after(() => {
    delete globalThis.chrome.permissions;
    if (had) Object.defineProperty(globalThis, 'navigator', had);
  });
  const failed = async () => {
    const fetch = async () => {
      throw new TypeError('NetworkError when attempting to fetch resource.');
    };
    const config = { provider: 'deepseek', apiKey: 'sk-1' };
    const err = await ai.chat(config, { messages: [{ role: 'user', content: 'Hi' }], fetch, retries: 0 }).then(
      () => assert.fail('it can’t have worked'),
      (e) => e,
    );
    return [err.code, err.message];
  };
  online(true);
  allowed(true);
  let [code, message] = await failed();
  assert.equal(code, 'network');
  assert.match(message, /^Couldn’t reach DeepSeek .* isn’t blocking api\.deepseek\.com\.$/);
  // Firefox, before "Allow JobToFill on websites": DeepSeek's server lets no other site's page in.
  allowed(false);
  [code, message] = await failed();
  assert.equal(code, 'access');
  assert.match(message, /your browser hasn’t allowed it on websites yet\. Press Allow/);
  online(false);
  [code, message] = await failed();
  assert.deepEqual([code, message], ['network', 'You’re offline. Connect to the internet, then try again.']);
});

test('ai: the page an error points to has a plain name for its link', () => {
  const { anthropic, openrouter, deepseek } = ai.PROVIDERS;
  const names = [
    [anthropic.creditUrl, 'Add credit'],
    [deepseek.creditUrl, 'Add credit'],
    [anthropic.keyUrl, 'Open your API keys'],
    [openrouter.limitUrl, 'Open your API keys'],
    [anthropic.limitUrl, 'Change the spending limit'],
    [ai.WORKSPACES_URL, 'Find the workspace’s ID'],
    ['https://platform.claude.com/data-controls/retention', 'Turn on data retention'],
    ['https://ai.example/help', 'Open ai.example'],
  ];
  for (const [url, name] of names) assert.equal(ai.linkName(url), name, url);
});

test('ai: a key is taken as it was pasted, and one in the wrong box is recognised', () => {
  for (const pasted of [
    ' sk-ant-api03-abc ',
    '"sk-ant-api03-abc"',
    '‘sk-ant-api03-abc’',
    'sk-ant-api03\n-abc',
    'Bearer sk-ant-api03-abc',
    'x-api-key: sk-ant-api03-abc',
    'ANTHROPIC_API_KEY=sk-ant-api03-abc',
    'export ANTHROPIC_API_KEY="sk-ant-api03-abc"',
    'sk-ant-api03-abc,',
    '\u200bsk-ant-api03-abc\u00a0',
  ])
    assert.equal(ai.cleanKey(pasted), 'sk-ant-api03-abc', JSON.stringify(pasted));
  assert.equal(ai.cleanKey(undefined), '');
  assert.equal(ai.cleanKey('plainkey-123'), 'plainkey-123');

  const said = (provider, key) => ai.keyTrouble(provider, key);
  assert.equal(said('openrouter', ' "sk-ant-api03-x" ').provider, 'anthropic');
  assert.match(said('openrouter', 'sk-ant-api03-x').message, /That’s an Anthropic key: choose Claude \(Anthropic\)/);
  assert.equal(said('anthropic', 'sk-or-v1-x').provider, 'openrouter');
  assert.equal(said('deepseek', 'sk-or-v1-x').provider, 'openrouter');
  assert.equal(said('anthropic', 'sk-proj-x').provider, 'custom');
  assert.match(said('anthropic', 'sk-ant-admin01-x').message, /admin key/);
  assert.match(said('anthropic', 'sk-ant-oat01-x').message, /sign-in token/);
  for (const [provider, key] of [
    ['anthropic', 'sk-ant-api03-x'],
    ['openrouter', 'sk-or-v1-x'],
    ['deepseek', 'sk-0123'],
    ['custom', 'sk-ant-x'],
    ['anthropic', 'something-else'],
    ['anthropic', ''],
  ])
    assert.equal(said(provider, key), null, `${provider} ${key}`);
  assert.match(ai.problem(claude('', { apiKey: 'sk-or-v1-x' })), /OpenRouter key/, 'said before it is ever sent');
  assert.equal(ai.problem(claude('', { apiKey: '  ' })), 'Add your API key first.');
  assert.match(ai.problem(own('m', { baseUrl: 'ftp://x' })), /API address/);
  assert.equal(ai.problem(own('m')), null);
  assert.match(ai.problem(own('')), /Choose a model/);
  assert.equal(
    ai.resolve({ provider: 'custom', baseUrl: 'https://x.example/v1/chat/completions' }).base,
    'https://x.example/v1',
  );
});

test('ai: an Anthropic key for a whole organisation: which workspace it’s for goes with every request', async () => {
  const id = 'wrkspc_01AbCdEfGhJkLmNpQrStUvWx';
  const org = (workspace) => claude('', { apiKey: 'sk-ant-api03-orgkey', ...(workspace ? { workspace } : {}) });
  const WORKSPACES = 'https://platform.claude.com/settings/workspaces';
  const said = async (config, options = { workspace: id }) => {
    const api = claudeApi(undefined, options);
    const err = await ai.test(config, { fetch: api }).catch((e) => e);
    assert.equal(err.name, 'AIError', JSON.stringify(err));
    assert.equal(err.code, 'workspace', err.message);
    assert.equal(err.url, WORKSPACES);
    assert.equal(err.retry, false);
    assert.equal(api.seen.length, 1, 'asking again would get the same answer');
    return err.message;
  };
  // Without it, today's 400: what's wrong, and the two ways to put it right.
  assert.equal(
    await said(org()),
    'This key belongs to a whole organisation. Paste the workspace’s ID in Settings › Cover letters & AI, or make a key inside a workspace.',
  );
  // An ID of a workspace the key can't reach, or one copied wrongly.
  assert.match(await said(org('wrkspc_01ZzZzZzZzZzZzZzZzZzZzZz')), /can’t use the workspace wrkspc_01Zz.*clear/);
  assert.match(await said(org('wrkspc_1')), /isn’t a workspace’s ID/);
  // The right one goes with every kind of request: the test, a letter, a search, the model list.
  const api = claudeApi(undefined, { workspace: id });
  assert.equal((await ai.test(org(` "${id}" `), { fetch: api })).ok, true);
  await ai.chat(org(id), { messages: ask, fetch: api });
  await ai.search(org(id), { messages: ask, fetch: api });
  assert.ok((await ai.models(org(id), { fetch: api })).length);
  assert.deepEqual([...new Set(api.seen.map((r) => r.headers['anthropic-workspace-id']))], [id]);
  assert.equal(api.seen.length, 4);
  // Nobody else is told it, and a key made inside a workspace needs none.
  const inside = claudeApi();
  await ai.chat(claude(''), { messages: ask, fetch: inside });
  assert.equal('anthropic-workspace-id' in inside.seen[0].headers, false);
  const other = scripted([reply('ok')]);
  await ai.chat(router('', { workspace: id }), { messages: ask, fetch: other });
  assert.equal('anthropic-workspace-id' in other.seen[0].headers, false);
});

test('ai: a workspace’s ID is taken as it was pasted, and anything else is caught before it’s sent', async () => {
  const id = 'wrkspc_01AbCdEfGhJkLmNpQrStUvWx';
  for (const pasted of [id, ` ${id}\n`, `"${id}"`, `anthropic-workspace-id: ${id}`, `\u200b${id},`])
    assert.equal(ai.cleanWorkspace(pasted), id, JSON.stringify(pasted));
  assert.equal(ai.cleanWorkspace(undefined), '');
  assert.equal(ai.workspaceTrouble(id), '');
  assert.equal(ai.workspaceTrouble(''), '');
  assert.match(ai.workspaceTrouble('Default'), /starts with wrkspc_/);
  assert.match(ai.workspaceTrouble('sk-ant-api03-x'), /starts with wrkspc_/);
  assert.match(ai.problem(claude('', { workspace: 'Default' })), /starts with wrkspc_/);
  assert.equal(ai.problem(claude('', { workspace: id })), null);
  assert.equal(ai.problem(router('', { workspace: 'Default' })), null, 'Anthropic’s alone');
});

test('ai: Settings knows a key needs its workspace, whichever page found out, until it works', async () => {
  const kept = {};
  const area = {
    get: async (k) => (k in kept ? { [k]: structuredClone(kept[k]) } : {}),
    set: async (items) => void Object.assign(kept, structuredClone(items)),
  };
  const id = 'wrkspc_01AbCdEfGhJkLmNpQrStUvWx';
  const org = claude('', { apiKey: 'sk-ant-api03-secretsecretWxYz' });
  const api = claudeApi(undefined, { workspace: id });
  await restarted(area)
    .chat(org, { messages: ask, fetch: api })
    .catch(() => {});
  assert.doesNotMatch(JSON.stringify(kept), /secret/, 'never the key itself');
  const settings = restarted(area);
  assert.equal(await settings.needsWorkspace(org), true);
  assert.equal(await settings.needsWorkspace({ ...org, apiKey: 'sk-ant-api03-another' }), false, 'that key, no other');
  await settings.test({ ...org, workspace: id }, { fetch: api });
  assert.equal(await settings.needsWorkspace(org), true, 'it works because of the ID: the key still needs one');
  await settings.test(org, { fetch: claudeApi() });
  assert.equal(await settings.needsWorkspace(org), false);
});

test('ai: Test connection makes the request the real ones make', async () => {
  const api = claudeApi();
  const r = await ai.test(claude(''), { fetch: api });
  assert.equal(r.ok, true);
  assert.equal(r.model, 'claude-sonnet-5-6');
  const { body } = api.seen[0];
  assert.equal(body.stream, true);
  assert.equal(body.output_config.effort, 'low');
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.ok(body.system[0].cache_control);
  await assert.rejects(
    ai.test(claude('claude-nope'), { fetch: claudeApi() }),
    code('model', /Pick another one in Settings/),
  );
  await assert.rejects(
    ai.test(own('odd'), { fetch: scripted([reply('{"yes":1}')]) }),
    code('json', /answered, but not what/),
  );
  await assert.rejects(ai.test(claude('', { apiKey: '' }), { fetch: api }), code('setup'));
});

test('ai: the models each provider suggests, said in words', async () => {
  const ids = (p) => ai.suggestions(p).map((m) => m.id);
  assert.deepEqual(ids('anthropic'), ['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-5-5', 'claude-fable-5-2']);
  assert.deepEqual(ids('openrouter'), [
    'deepseek/deepseek-v4.1-flash',
    'anthropic/claude-sonnet-5.6',
    'anthropic/claude-opus-5.6',
    'anthropic/claude-haiku-5.5',
    'anthropic/claude-fable-5.2',
  ]);
  for (const p of Object.keys(ai.PROVIDERS))
    if (ai.PROVIDERS[p].suggest) assert.equal(ai.PROVIDERS[p].model, ids(p)[0], `${p}: the default leads the list`);
  assert.match(ai.describe('anthropic', 'claude-sonnet-5-6'), /^Recommended: .* about 8¢ a letter\.$/);
  assert.match(ai.describe('anthropic', 'claude-opus-5-6'), /30 days/);
  assert.equal(ai.describe('openrouter', 'some/other-model'), '');
  assert.deepEqual(ai.suggestions('custom'), []);
  assert.equal(Object.keys(ai.PROVIDERS)[0], 'anthropic', 'Claude comes first in the list');
  assert.deepEqual(
    ['claude-opus-5-6', 'anthropic/claude-fable-5.2', 'claude-haiku-4-5-20251001', 'claude-opus-5', 'x/y'].map(
      ai.modelName,
    ),
    ['Claude Opus 5.6', 'Claude Fable 5.2', 'Claude Haiku 4.5', 'Claude Opus 5', 'x/y'],
  );

  const listed = scripted([{ status: 200, body: { data: [{ id: 'claude-sonnet-5-6' }, { id: 'claude-haiku-5-5' }] } }]);
  assert.deepEqual(await ai.models(claude(''), { fetch: listed }), ['claude-sonnet-5-6', 'claude-haiku-5-5']);
  assert.equal(listed.seen[0].url, 'https://api.anthropic.com/v1/models?limit=100');
  assert.equal(listed.seen[0].headers['x-api-key'], 'sk-ant-test');
  await assert.rejects(ai.models(claude(''), { fetch: scripted([new TypeError('Failed to fetch')]) }), code('network'));
});

test('ai: JSON after thinking text, with trailing commas, still parses', () => {
  assert.deepEqual(ai.parseJson('<think>maybe {a:1}</think>\n{"ok": true, "list": [1, 2,],}'), {
    ok: true,
    list: [1, 2],
  });
  assert.deepEqual(ai.parseJson('Here you go:\n```json\n{"a": "b"}\n```'), { a: 'b' });
  assert.throws(() => ai.parseJson('no json here'), /not valid JSON/);
});

/* ---------------------------------------------------------------- web search */

const result = (url, title) => ({ type: 'web_search_result', url, title, encrypted_content: 'x' });
const searched = (id, query, results) => [
  { type: 'server_tool_use', id, name: 'web_search', input: { query } },
  { type: 'web_search_tool_result', tool_use_id: id, content: results },
];

test('ai.search: a streamed search: what it looks for as it looks, its results and citations, resumed in full', async () => {
  const cited = {
    type: 'web_search_result_location',
    url: 'https://b.example',
    title: 'B',
    cited_text: 'first.last@b.example',
  };
  const usage = { input_tokens: 100, output_tokens: 10, server_tool_use: { web_search_requests: 1 } };
  const turns = [
    [
      { type: 'thinking', thinking: '', signature: 'c2ln' },
      ...searched('s1', 'HBK careers', [result('https://a.example', 'A')]),
    ],
    searched('s2', 'HBK email', [result('https://b.example', 'B')]),
    [
      { type: 'text', text: 'Here is what I found:\n' },
      { type: 'text', text: '{"people": ', citations: [cited] },
      { type: 'text', text: '["Jane"]}' },
    ],
  ];
  const api = claudeApi((body, n) =>
    message(body.model, structuredClone(turns[n - 1]), { usage, stop_reason: n < 3 ? 'pause_turn' : 'end_turn' }),
  );
  const told = [];
  const r = await ai.search(claude(''), { messages: ask, fetch: api, onProgress: (p) => told.push(p) });
  assert.deepEqual(r.json, { people: ['Jane'] });
  assert.equal(r.searches, 3);
  assert.ok(Math.abs(r.usage.cost - (3 * (100 * 2 + 10 * 10)) / 1e6 - 0.03) < 1e-9);
  assert.deepEqual(
    r.sources.map((s) => [s.kind, s.url, s.text]),
    [
      ['result', 'https://a.example', ''],
      ['result', 'https://b.example', ''],
      ['cited', 'https://b.example', 'first.last@b.example'],
    ],
  );
  assert.deepEqual(
    told.filter((p) => p.stage === 'searching').map((p) => p.query),
    ['HBK careers', 'HBK email'],
  );
  const { body } = api.seen[0];
  assert.deepEqual(
    body.tools.map((t) => t.type),
    ['web_search_20260318', 'web_fetch_20260318'],
  );
  assert.equal(body.output_config.effort, 'medium');
  assert.equal('format' in body.output_config, false, 'a reply held to a schema carries no citations');
  // Each pause gives back all of the turn so far, as it was.
  assert.deepEqual(api.seen[1].body.messages[1], { role: 'assistant', content: turns[0] });
  assert.deepEqual(api.seen[2].body.messages[1].content, [...turns[0], ...turns[1]]);
});

test('ai.search: the web tools each model takes, learnt when it must be', async () => {
  const types = (s) => s.body.tools.map((t) => t.type);
  const old = claudeApi();
  await ai.search(claude('claude-haiku-4-5'), { messages: ask, fetch: old });
  assert.deepEqual(types(old.seen[0]), ['web_search_20250305', 'web_fetch_20250910']);
  const refuse = (msg) => json(400, { error: { type: 'invalid_request_error', message: msg } });
  const api = claudeApi((body) =>
    body.tools.some((t) => t.name === 'web_fetch')
      ? refuse('tools.1: web_fetch is not enabled for this organization')
      : /2026/.test(body.tools[0].type)
        ? refuse("tools.0: 'web_search_20260318' needs allowed_callers")
        : '{"ok": true}',
  );
  const config = claude('claude-sonnet-6');
  assert.deepEqual((await ai.search(config, { messages: ask, fetch: api })).json, { ok: true });
  assert.deepEqual(api.seen.map(types), [
    ['web_search_20260318', 'web_fetch_20260318'],
    ['web_search_20260318'],
    ['web_search_20250305'],
  ]);
  await ai.search(config, { messages: ask, fetch: api });
  assert.equal(api.seen.length, 4, 'and not refused again');
  const no = claudeApi((body) => message(body.model, [], { stop_reason: 'refusal' }));
  await assert.rejects(ai.search(claude(''), { messages: ask, fetch: no }), code('refusal', /declined this search/));
});

test('ai.search: OpenRouter’s web plugin, streamed, its citations kept as sources', async () => {
  const events = openaiEvents({
    model: 'm',
    text: '{"people": []}',
    usage: { prompt_tokens: 5, completion_tokens: 5, cost: 0.03 },
  });
  const annotations = [
    { type: 'url_citation', url_citation: { url: 'https://a.example', title: 'A', content: 'Jane, HBK' } },
  ];
  events.splice(3, 0, `data: ${JSON.stringify({ choices: [{ delta: { annotations } }] })}\n\n`);
  const fetch = scripted([streamed(events)]);
  const r = await ai.search(router(''), { messages: ask, fetch });
  assert.deepEqual(fetch.seen[0].body.plugins, [{ id: 'web', max_results: 10 }]);
  assert.deepEqual(r.sources, [{ url: 'https://a.example', title: 'A', text: 'Jane, HBK', kind: 'cited' }]);
  assert.deepEqual([r.json, r.usage.cost, r.searches], [{ people: [] }, 0.03, 1]);
});
