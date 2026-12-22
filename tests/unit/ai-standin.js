/*
 * Stand-ins for the AI providers' APIs, for the client's tests: a `fetch` that refuses what the real one refuses, in
 * its words, and answers in the shapes it documents (server-sent events or plain JSON). What each Claude model takes
 * is written here from Anthropic's documentation, apart from the table in lib/ai.js, so the two check each other.
 */
'use strict';

const encoder = new TextEncoder();

/** A Response whose body arrives in `chunks` (strings), one after another; `end: 'cut'` drops the connection after. */
function streamed(chunks, { headers = {}, end, gap = 0, signal } = {}) {
  let timer;
  const body = new ReadableStream({
    async start(controller) {
      const stop = () => {
        clearTimeout(timer);
        try {
          controller.error(signal.reason);
        } catch (err) {
          /* already over */
        }
      };
      if (signal) signal.addEventListener('abort', stop, { once: true });
      for (const c of chunks) {
        if (gap) await new Promise((r) => (timer = setTimeout(r, gap)));
        if (signal && signal.aborted) return;
        controller.enqueue(encoder.encode(c));
      }
      if (end === 'hang') return;
      if (end === 'cut') controller.error(new TypeError('network error'));
      else controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8', ...headers },
  });
}

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const event = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

/** Cuts a text into pieces of `size` characters, wherever that falls (mid-line, mid-escape). */
const pieces = (text, size) => text.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g')) || [];

/** A Claude message as the events its stream is made of. */
function claudeEvents(message, { stop = true } = {}) {
  const { content, stop_reason, usage, stop_details, ...rest } = message;
  const out = [
    event('message_start', {
      message: { ...rest, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1 } },
    }),
    'event: ping\ndata: {"type": "ping"}\n\n',
  ];
  content.forEach((block, index) => {
    const delta = (d) => out.push(event('content_block_delta', { index, delta: d }));
    if (block.type === 'text') {
      out.push(event('content_block_start', { index, content_block: { type: 'text', text: '' } }));
      for (const c of block.citations || []) delta({ type: 'citations_delta', citation: c });
      for (const p of pieces(block.text, 7)) delta({ type: 'text_delta', text: p });
    } else if (block.type === 'thinking') {
      out.push(
        event('content_block_start', { index, content_block: { type: 'thinking', thinking: '', signature: '' } }),
      );
      delta({ type: 'thinking_delta', thinking: '' });
      if (block.thinking) delta({ type: 'thinking_delta', thinking: block.thinking });
      delta({ type: 'signature_delta', signature: block.signature });
    } else if (block.type === 'server_tool_use') {
      out.push(event('content_block_start', { index, content_block: { ...block, input: {} } }));
      for (const p of pieces(JSON.stringify(block.input), 9)) delta({ type: 'input_json_delta', partial_json: p });
    } else out.push(event('content_block_start', { index, content_block: block }));
    out.push(event('content_block_stop', { index }));
  });
  out.push(
    event('message_delta', { delta: { stop_reason, stop_sequence: null, stop_details: stop_details || null }, usage }),
  );
  if (stop) out.push(event('message_stop', {}));
  return out;
}

/** An OpenAI-style completion as the chunks OpenRouter streams, with its keep-alive comments. */
function openaiEvents({ id = 'gen-1', model, text, finish = 'stop', usage }, { done = true } = {}) {
  const chunk = (delta, more = {}) =>
    `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason: null, ...more }] })}\n\n`;
  return [
    ': OPENROUTER PROCESSING\n\n',
    chunk({ role: 'assistant', content: '' }),
    ...pieces(text, 7).map((p) => chunk({ content: p })),
    chunk({ content: '' }, { finish_reason: finish }),
    ...(usage ? [`data: ${JSON.stringify({ id, model, choices: [], usage })}\n\n`] : []),
    ...(done ? ['data: [DONE]\n\n'] : []),
  ];
}

// What each Claude model takes (platform.claude.com/docs: migration guides, thinking, effort, fast mode, refusals and
// fallback, structured outputs, data retention).
const MODELS = {
  'claude-sonnet-5-6': { off: [], fallbacks: true, max: 128000 },
  'claude-opus-5-6': { off: [], fallbacks: true, max: 128000, retention: true },
  'claude-fable-5-2': { off: [], fallbacks: true, max: 128000, retention: true, fast: true },
  'claude-opus-5-5': { off: [], fallbacks: true, max: 128000, fast: true },
  'claude-sonnet-5-5': { off: ['between_tools'], fallbacks: true, max: 128000 },
  'claude-haiku-5-5': { off: ['disabled'], fallbacks: false, max: 128000 },
  'claude-opus-5': { off: ['disabled'], fallbacks: true, max: 128000, fast: 'fast-mode-2026-02-01' },
  'claude-sonnet-5': { off: ['disabled'], fallbacks: false, max: 128000 },
  'claude-opus-4-8': { off: ['disabled'], fallbacks: false, max: 128000 },
  'claude-haiku-4-5': {
    off: ['disabled'],
    effort: false,
    sampling: true,
    adaptive: false,
    fallbacks: false,
    max: 64000,
  },
  // One that doesn't exist yet: it takes what the newest take.
  'claude-sonnet-6': { off: [], fallbacks: false, max: 128000 },
};
const BETAS = ['fast-mode-2026-02-01', 'server-side-fallback-2026-07-01'];

/** Every object of a schema, however deep. */
function objectsIn(schema, out = []) {
  if (!schema || typeof schema !== 'object') return out;
  if (schema.type === 'object') out.push(schema);
  for (const v of Object.values(schema)) if (v && typeof v === 'object') objectsIn(v, out);
  return out;
}

/**
 * What Anthropic answers a key that isn't for the workspace asked for: `workspace`, the only one a whole organisation's
 * key may use (its documentation's words, "Workspaces" › "API keys and workspaces"); null for a key made inside one.
 */
function wrongWorkspace(headers, { workspace }) {
  const asked = headers['anthropic-workspace-id'];
  if (!workspace || asked === workspace) return null;
  if (!asked)
    return [
      400,
      'invalid_request_error',
      'This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header with the ID of the workspace to use. Add the header, or use an API key that is scoped to a workspace.',
    ];
  return /^wrkspc_\w{8,}$/.test(asked)
    ? [404, 'not_found_error', 'Workspace `0d0f9c1e-3c1c-4b60-a7ae-1d1d3a8a2b11` not found.']
    : [400, 'invalid_request_error', 'anthropic-workspace-id header must be a valid workspace ID.'];
}

/** The 400 Anthropic's API answers a request with, or null when the model takes it as it is. */
function refusal(body, headers, { retention = true } = {}) {
  const m = MODELS[body.model.replace(/-\d{8}$/, '')];
  if (!m) return [404, 'not_found_error', `model: ${body.model}`];
  const no = (message) => [400, 'invalid_request_error', message];
  if (m.retention && !retention)
    return no(
      'In order to access this model, your organization or workspace must have data retention enabled. Contact your account administrator or see the data retention documentation.',
    );
  const beta = (headers['anthropic-beta'] || '').split(',').filter(Boolean);
  const odd = beta.find((b) => !BETAS.includes(b));
  if (odd) return no(`Unexpected value(s) \`${odd}\` for the \`anthropic-beta\` header.`);
  const type = body.thinking && body.thinking.type;
  if (type && type !== 'adaptive' && !m.off.includes(type))
    return no(
      `"thinking.type.${type}" is not supported for this model. Use "thinking.type.adaptive" and "output_config.effort" to control thinking behavior.`,
    );
  if (type === 'adaptive' && m.adaptive === false) return no('adaptive thinking is not supported on this model');
  const effort = body.output_config && body.output_config.effort;
  if (effort && m.effort === false)
    return no('output_config.effort: This model does not support the effort parameter.');
  for (const k of ['temperature', 'top_p', 'top_k'])
    if (k in body && !m.sampling) return no(`\`${k}\` is not supported for this model.`);
  if ('fallbacks' in body && (!m.fallbacks || !beta.includes('server-side-fallback-2026-07-01')))
    return no('fallbacks: Extra inputs are not permitted');
  if ('speed' in body && (!m.fast || (typeof m.fast === 'string' && !beta.includes(m.fast))))
    return no(`speed: '${body.model}' does not support fast mode.`);
  if (body.max_tokens > m.max) return no(`max_tokens: ${body.max_tokens} > ${m.max}, which is the maximum allowed`);
  const blocks = [
    ...(Array.isArray(body.system) ? body.system : []),
    ...body.messages.flatMap((x) => (Array.isArray(x.content) ? x.content : [])),
  ];
  if (blocks.some((b) => b.type === 'text' && !b.text)) return no('messages: text content blocks must be non-empty');
  if (blocks.filter((b) => b.cache_control).length + (body.cache_control ? 1 : 0) > 4)
    return no('A maximum of 4 blocks with cache_control may be provided.');
  // A reply begun for it in words; a paused search handed back (it ends in the tool's results) is no such thing.
  const last = body.messages[body.messages.length - 1];
  const end = last && [].concat(last.content).pop();
  if (!last || (last.role !== 'user' && (typeof end === 'string' || end.type === 'text')))
    return no('This model does not support assistant message prefill. The conversation must end with a user message.');
  const format = body.output_config && body.output_config.format;
  if (format && objectsIn(format.schema).some((o) => o.additionalProperties !== false))
    return no("output_config.format.schema: For 'object' type, 'additionalProperties' must be explicitly set to false");
  return null;
}

/** A Claude message as the API returns it. */
const message = (model, content, more = {}) => ({
  id: 'msg_01',
  type: 'message',
  role: 'assistant',
  model,
  content: typeof content === 'string' ? [{ type: 'text', text: content }] : content,
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: {
    input_tokens: 1000,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 2000,
    output_tokens: 500,
    output_tokens_details: { thinking_tokens: 120 },
  },
  ...more,
});

/**
 * Anthropic's API: `answer(body, n)` gives each accepted request's reply (a string, a message, or a Response); a request
 * the model wouldn't take gets the 400 it would get. `.seen` lists every request, `.refused` the messages of the 400s.
 */
function claudeApi(answer = () => '{"ok": true}', options = {}) {
  const seen = [];
  const refused = [];
  const fn = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    seen.push({ url, body, headers: init.headers, signal: init.signal });
    if (init.signal && init.signal.aborted) throw init.signal.reason;
    const elsewhere = wrongWorkspace(init.headers, options);
    if (elsewhere) {
      refused.push(elsewhere[2]);
      return json(elsewhere[0], { type: 'error', error: { type: elsewhere[1], message: elsewhere[2] } });
    }
    if (!body) return json(200, { data: Object.keys(MODELS).map((id) => ({ id })) });
    const no = refusal(body, init.headers, options);
    if (no) {
      refused.push(no[2]);
      return json(no[0], { type: 'error', error: { type: no[1], message: no[2] } });
    }
    let r = await answer(body, seen.length - refused.length, init);
    if (r instanceof Response) return r;
    if (typeof r === 'string')
      r = message(body.model, [
        { type: 'thinking', thinking: '', signature: 'c2ln' },
        { type: 'text', text: r },
      ]);
    return body.stream ? streamed(claudeEvents(r), { signal: init.signal }) : json(200, r);
  };
  return Object.assign(fn, { seen, refused });
}

module.exports = { streamed, json, event, pieces, claudeEvents, openaiEvents, claudeApi, message, MODELS };
