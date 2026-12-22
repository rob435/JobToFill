/*
 * JobToFill — chat client for the cover letter and CV writer and the AI answers.
 * Speaks Anthropic's Messages API (Claude) and the OpenAI-compatible chat completions API that OpenRouter,
 * DeepSeek and most other providers offer. Calls are made from the extension's own pages and background, with the
 * person's own API key; nothing goes anywhere else.
 *
 * chat(config, { messages, ...options }) is what the pipelines get. messages: [{ role, content }], content a string or
 * parts [{ text, cache }] that join with nothing between (`cache` marks the end of a prefix other calls repeat byte for
 * byte, three at most). Options: json; schema: { name, schema }; effort: 'low'|'medium'|'high' (`reasoning` is its old
 * name), and `think` for a little thinking even at low, where a model can do without; maxTokens, for the visible reply
 * alone; temperature; signal; onProgress({ stage, chars }).
 *
 * In order below: the providers, and what each model takes; what goes wrong, in words; one request sent and its reply
 * read, streamed or whole; asking until it's answered; web search; the connection test.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const textOf = (content) => JTF.util.textOf(content);

  // What things cost on the person's own key, in US cents: a number, or [from, to]. Every sentence that names a price
  // reads it here (the note under each model, Settings), and tests/unit/ai-costs.test.js holds the README and docs to
  // it, so a new measurement goes in this table and nowhere else. A letter is the analysis, the draft and its fact
  // checks, thinking included (tests/eval's summary.json).
  const COSTS = {
    letter: { sonnet: 8, opus: 15, haiku: 0.2, fable: 30, flash: 0.5, pro: [1, 3] },
    search: [2, 5], // one web search: the tokens of the pages read, and the provider's own charge for it
  };

  /** A cost in words: "about 8¢", "1¢ to 3¢", "under 1¢"; "well under 1¢" for less than a third of one. */
  function costWords(cost) {
    if (Array.isArray(cost)) return `${cost[0]}¢ to ${cost[1]}¢`;
    if (cost < 1) return cost < 1 / 3 ? 'well under 1¢' : 'under 1¢';
    return `about ${Math.round(cost)}¢`;
  }
  const aLetter = (model) => `${costWords(COSTS.letter[model])} a letter`;

  const KEPT = 'Anthropic keeps what it’s sent for 30 days';
  const CLAUDE = {
    sonnet: ['Claude Sonnet 5.6', `recommended: the best letters and answers for the money, ${aLetter('sonnet')}`],
    opus: ['Claude Opus 5.6', `more careful and a little slower, ${aLetter('opus')}; ${KEPT}`],
    haiku: ['Claude Haiku 5.5', `fast and the cheapest, ${aLetter('haiku')}`],
    fable: ['Claude Fable 5.2', `the most capable and the slowest, ${aLetter('fable')}; ${KEPT}`],
  };
  const FLASH = ['DeepSeek V4.1 Flash', `cheap and quick, ${aLetter('flash')}`];
  const suggest = (id, [name, note]) => ({ id, name, note });

  const PROVIDERS = {
    anthropic: {
      label: 'Claude (Anthropic)',
      api: 'anthropic',
      base: 'https://api.anthropic.com/v1',
      model: 'claude-sonnet-5-6',
      keyUrl: 'https://platform.claude.com/settings/keys',
      creditUrl: 'https://platform.claude.com/settings/billing',
      limitUrl: 'https://platform.claude.com/spending/spend-limits',
      keyHint: 'sk-ant-…',
      suggest: [
        suggest('claude-sonnet-5-6', CLAUDE.sonnet),
        suggest('claude-opus-5-6', CLAUDE.opus),
        suggest('claude-haiku-5-5', CLAUDE.haiku),
        suggest('claude-fable-5-2', CLAUDE.fable),
      ],
      // Longest reply asked for, thinking included (every current model takes 128,000; only what's written is billed).
      maxTokens: 64000,
    },
    openrouter: {
      label: 'OpenRouter',
      base: 'https://openrouter.ai/api/v1',
      model: 'deepseek/deepseek-v4.1-flash',
      keyUrl: 'https://openrouter.ai/settings/keys',
      creditUrl: 'https://openrouter.ai/settings/credits',
      // Its spending limits are each key's own.
      limitUrl: 'https://openrouter.ai/settings/keys',
      keyHint: 'sk-or-…',
      suggest: [
        suggest('deepseek/deepseek-v4.1-flash', FLASH),
        suggest('anthropic/claude-sonnet-5.6', CLAUDE.sonnet),
        suggest('anthropic/claude-opus-5.6', CLAUDE.opus),
        suggest('anthropic/claude-haiku-5.5', CLAUDE.haiku),
        suggest('anthropic/claude-fable-5.2', CLAUDE.fable),
      ],
      maxTokens: 32000,
    },
    deepseek: {
      label: 'DeepSeek',
      base: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      keyUrl: 'https://platform.deepseek.com/api_keys',
      creditUrl: 'https://platform.deepseek.com/top_up',
      keyHint: 'sk-…',
      suggest: [
        suggest('deepseek-flash', FLASH),
        suggest('deepseek-v4-pro', ['DeepSeek V4 Pro', `more careful, slower and dearer, ${aLetter('pro')}`]),
      ],
      maxTokens: 32000,
    },
    custom: {
      label: 'Other (OpenAI-compatible)',
      base: '',
      model: '',
      keyUrl: '',
      creditUrl: '',
      keyHint: '',
      maxTokens: 16000,
    },
  };

  const DEFAULT_CONFIG = { provider: 'openrouter', model: '', baseUrl: '' };

  // Milliseconds. A streamed reply says something at least every 30 seconds while it's alive (Anthropic's pings are
  // that far apart while a model holds its reply to a schema), so silence is the sign of trouble, not the time taken.
  const TIMING = {
    first: 120e3, // for a streamed reply to begin
    idle: 75e3, // between two pieces of it
    limit: 600e3, // for the whole of it
    plain: 300e3, // for a reply that comes in one piece
    delay: 1500, // before the first retry, doubled each time
    patience: 60e3, // the longest wait a provider may ask for before the person is told instead
    spacing: 1000, // between calls that waited out the same rate limit
    warm: 6000, // for the first of several calls to put their shared prompt in the cache
    tell: 250, // between two reports of the same progress
  };

  class AIError extends Error {
    /**
     * code: 'setup', 'key', 'workspace', 'credit', 'model', 'rate', 'overloaded', 'timeout', 'network', 'access',
     * 'json' or 'refusal'.
     */
    constructor(message, { status, retry, code, detail, url } = {}) {
      super(message);
      this.name = 'AIError';
      this.status = status;
      this.retry = !!retry;
      this.code = code || null;
      // The provider's own words ("`temperature` is not supported for this model"), for deciding what to retry.
      this.detail = detail || '';
      // Where it's put right (the provider's keys or billing page), for a link beside the message.
      this.url = url || '';
    }
  }

  /** Provider, base URL and model with the defaults filled in. */
  function resolve(config) {
    const c = Object.assign({}, DEFAULT_CONFIG, config || {});
    const p = PROVIDERS[c.provider] || PROVIDERS.custom;
    const base = String(c.provider === 'custom' ? c.baseUrl || '' : c.baseUrl || p.base)
      .trim()
      .replace(/\/+$/, '')
      .replace(/\/chat\/completions$/, '');
    // Errors name the provider; for a custom one, by its address ("api.example.com").
    let label = p.label;
    if (c.provider === 'custom' || !PROVIDERS[c.provider]) {
      try {
        label = new URL(base).hostname;
      } catch (err) {
        label = 'your AI provider';
      }
    }
    return {
      ...c,
      base,
      model: String(c.model || p.model || '').trim(),
      apiKey: cleanKey(c.apiKey),
      workspace: apiOf(c) === 'anthropic' ? cleanWorkspace(c.workspace) : '',
      label,
    };
  }

  /** A pasted key as the provider gave it: without the spaces, line breaks, quotes, "Bearer" or "NAME=" around it. */
  function cleanKey(key) {
    return String(key || '')
      .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
      .trim()
      .replace(/^(?:export\s+)?[A-Z][A-Z0-9_]*KEY\s*[=:]\s*/i, '')
      .replace(/^["'“”‘’`]+/, '')
      .replace(/^(?:authorization\s*:\s*)?bearer\s+|^(?:authorization|x-api-key)\s*:\s*/i, '')
      .replace(/["'“”‘’`,;]+$/, '')
      .replace(/\s+/g, '');
  }

  // Keys that say whose they are. A key in another provider's box is only ever refused there, as if it were wrong.
  const KEY_OWNERS = [
    [/^sk-ant-/, 'anthropic', 'an Anthropic key'],
    [/^sk-or-/, 'openrouter', 'an OpenRouter key'],
    [/^sk-(?:proj|svcacct|None)-/, 'custom', 'an OpenAI key'],
  ];

  /**
   * What's plainly wrong with a key before it's ever sent: { message, provider? }, `provider` the one it belongs to,
   * or null. A shape it doesn't know is left for the provider to judge.
   */
  function keyTrouble(provider, key) {
    const k = cleanKey(key);
    const owner = KEY_OWNERS.find(([re]) => re.test(k));
    if (owner && provider !== 'custom' && owner[1] !== provider) {
      const to =
        owner[1] === 'custom'
          ? `${PROVIDERS.custom.label}, with the address https://api.openai.com/v1,`
          : PROVIDERS[owner[1]].label;
      return { message: `That’s ${owner[2]}: choose ${to} as the provider to use it.`, provider: owner[1] };
    }
    if (provider === 'anthropic' && /^sk-ant-admin/.test(k))
      return { message: 'That’s an Anthropic admin key, which can’t write anything. Make an API key instead.' };
    if (provider === 'anthropic' && /^sk-ant-(?:oat|ort|sid)/.test(k))
      return { message: 'That’s a sign-in token for Claude, not an API key. Make an API key instead.' };
    return null;
  }

  /** A pasted workspace ID on its own: without the spaces, quotes and header name around it. */
  const cleanWorkspace = (id) => cleanKey(String(id || '').replace(/anthropic-workspace-id\s*[:=]\s*/i, ''));

  /** What's plainly wrong with a workspace ID before it's ever sent, or ''. */
  const workspaceTrouble = (id) =>
    cleanWorkspace(id) && !/^wrkspc_\w+$/.test(cleanWorkspace(id))
      ? 'A workspace’s ID starts with wrkspc_ (its name won’t do). Copy it from the ID column.'
      : '';

  function problem(config) {
    const c = resolve(config);
    if (!c.apiKey) return 'Add your API key first.';
    const trouble = keyTrouble(c.provider, c.apiKey);
    if (trouble) return trouble.message;
    if (workspaceTrouble(c.workspace)) return workspaceTrouble(c.workspace);
    if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(c.base))
      return 'Set the provider’s API address (https://…).';
    if (!c.model) return 'Choose a model.';
    return null;
  }

  /** The model ids a provider suggests, each with its name and what it's good for (the settings' model list). */
  const suggestions = (provider) => (PROVIDERS[provider] && PROVIDERS[provider].suggest) || [];

  /** What a suggested model is good for, as a sentence ("Fast and the cheapest, …"), or '' for any other id. */
  function describe(provider, model) {
    const s = suggestions(provider).find((m) => m.id === String(model || '').trim());
    return s ? s.note.charAt(0).toUpperCase() + s.note.slice(1) + '.' : '';
  }

  /* ----------------------------------------------- what each model takes */

  // How each Claude model is spoken to; the first line that matches its id. So every one is asked rightly the first
  // time, not after a 400 at the start of every session.
  //   off        what switches its thinking off, for work that needs none (low effort); without it, it always thinks
  //   asks       it thinks only when asked to
  //   thinks     false: it thinks in a way of its own that isn't used here
  //   effort, schema   it takes output_config's effort, and its format
  //   fallbacks  Anthropic may hand a request it declines to another model
  //   fast       fast mode: what it multiplies the price by, and its beta header where it still has one
  //   stand      who answers where the organisation doesn't let Anthropic keep data, which this model requires
  //   old        from before 4.6: the first versions of the web tools
  //   cap        the longest reply it writes, where that's short
  const CLAUDES = [
    [/^claude-opus-5-6$/, { fallbacks: true, stand: 'claude-sonnet-5-6' }],
    [/^claude-sonnet-5-6$/, { fallbacks: true }],
    [/^claude-(?:fable|mythos)-5-2$/, { fallbacks: true, fast: { price: 2 }, stand: 'claude-sonnet-5-6' }],
    [/^claude-fable-5(?:-1)?$/, { fallbacks: true, stand: 'claude-sonnet-5-6' }],
    [/^claude-opus-5-5$/, { fallbacks: true, fast: { price: 2 } }],
    [/^claude-sonnet-5-5$/, { off: 'between_tools', fallbacks: true }],
    [/^claude-haiku-5-5$/, { off: 'disabled' }],
    [/^claude-opus-5$/, { off: 'disabled', fallbacks: true, fast: { price: 2, beta: 'fast-mode-2026-02-01' } }],
    [/^claude-sonnet-5$/, { off: 'disabled' }],
    [/^claude-(?:opus-4-[678]|sonnet-4-6)$/, { off: 'disabled', asks: true }],
    [/^claude-opus-4-5$/, { thinks: false, old: true }],
    [/^claude-(?:sonnet|haiku)-4-5$/, { thinks: false, effort: false, old: true }],
    [
      /^claude-(?:(?:opus|sonnet)-4(?:-[01])?|\d.*|instant.*)$/,
      { thinks: false, effort: false, schema: false, old: true, cap: 8000 },
    ],
  ];
  // One it doesn't know is newer than this list: it takes what the newest take, less what only some do.
  const NEWEST = { thinks: true, effort: true, schema: true };

  /** A model's id as Anthropic writes it: "anthropic/claude-opus-5.6" and "claude-opus-5-6-20261001" are claude-opus-5-6. */
  const claudeId = (model) =>
    String(model || '')
      .trim()
      .toLowerCase()
      .replace(/^~?anthropic\//, '')
      .replace(/:.*$/, '')
      .replace(/-\d{8}$/, '')
      .replace(/(\d)\.(\d)/g, '$1-$2');

  /** What a Claude model takes (CLAUDES), or null for a model that isn't Claude. */
  function claudeTakes(model) {
    const id = claudeId(model);
    if (!/^claude-/.test(id)) return null;
    const line = CLAUDES.find(([re]) => re.test(id));
    return { ...NEWEST, ...(line && line[1]) };
  }

  /** A model as people say it: "Claude Opus 5.6" for claude-opus-5-6; any other by its id. */
  function modelName(model) {
    const m = claudeId(model).match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?$/);
    return m ? `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : String(model || '');
  }

  // US dollars per million tokens through Anthropic's own API: input, output, cache read (a cache write is 1.25× input).
  // Haiku charges five times as much for a prompt over 100,000 tokens. OpenRouter says what each call cost.
  const PRICES = {
    'claude-sonnet-5-6': [2, 10, 0.1],
    'claude-opus-5-6': [4, 20, 0.2],
    'claude-haiku-5-5': [0.1, 0.5, 0.01, { over: 100000, times: 5 }],
    'claude-fable-5-2': [8, 40, 0.2],
    'claude-fable-5-1': [10, 50, 0.25],
    'claude-opus-5-5': [4, 20, 0.2],
    'claude-sonnet-5-5': [2, 10, 0.1],
    'claude-opus-5': [5, 25, 0.5],
    'claude-sonnet-5': [2, 10, 0.2],
    'claude-opus-4-8': [5, 25, 0.5],
    'claude-opus-4-7': [5, 25, 0.5],
    'claude-opus-4-6': [5, 25, 0.5],
    'claude-sonnet-4-6': [3, 15, 0.3],
    'claude-haiku-4-5': [1, 5, 0.1],
  };

  /** What Claude's token counts cost in dollars at Anthropic's prices, or undefined for a model not listed. */
  function costOf(model, u) {
    // A request one model declined and another answered lists what each used, and both are billed.
    const tries = u.iterations || [];
    if (tries.some((t) => t.type === 'fallback_message')) {
      const each = tries.map((t) => costOf(t.model || model, { ...t, iterations: null, speed: u.speed }));
      return each.every((x) => x !== undefined) ? each.reduce((a, b) => a + b, 0) : undefined;
    }
    const p = PRICES[claudeId(model)];
    if (!p) return undefined;
    const [input, output, read, long] = p;
    const wrote = u.cache_creation_input_tokens || 0;
    const cached = u.cache_read_input_tokens || 0;
    const plain = u.input_tokens || 0;
    const takes = claudeTakes(model);
    const premium = u.speed === 'fast' && takes.fast ? takes.fast.price : 1;
    const times = long && plain + wrote + cached > long.over ? long.times : 1;
    return (
      (premium * times * (plain * input + wrote * input * 1.25 + cached * read + (u.output_tokens || 0) * output)) / 1e6
    );
  }

  /** Does this provider's model have a fast mode (Claude Fable 5.2 does; Opus 5.6, Sonnet 5.6 and Haiku 5.5 don't)? */
  function hasFastMode(provider, model) {
    const p = PROVIDERS[provider];
    const takes = p && p.api === 'anthropic' && claudeTakes(String(model || '').trim() || p.model);
    return !!(takes && takes.fast);
  }

  const isOpenRouter = (c) => /(?:^|[/.])openrouter\.ai(?:[/:]|$)/.test(c.base);
  const isDeepSeek = (c) => /(?:^|[/.])deepseek\.com(?:[/:]|$)/.test(c.base);
  const apiOf = (c) => (PROVIDERS[c.provider] && PROVIDERS[c.provider].api) || 'openai';
  const capOf = (c) => (PROVIDERS[c.provider] || PROVIDERS.custom).maxTokens;

  // What each model has refused with a 400, so later calls leave it out instead of paying for the same 400 again. Kept
  // in the browser's session storage too: Chromium stops the background after half a minute without work, and what it
  // learned went with it. "address model" → what it won't take (REFUSALS), read once and added to.
  const learned = new Map();
  const LEARNED_KEY = 'aiLearned';
  const sessionArea = () => (JTF.api && JTF.api.storage && JTF.api.storage.session) || null;
  const learnedId = (c) => `${c.base} ${c.model}`;
  let recalled = null;

  /** What earlier runs of this browser session learned, read once. */
  function recall() {
    recalled =
      recalled ||
      (async () => {
        const area = sessionArea();
        const kept = area ? await area.get(LEARNED_KEY).catch(() => ({})) : {};
        for (const [id, facts] of Object.entries((kept && kept[LEARNED_KEY]) || {}))
          learned.set(id, new Set([...facts, ...(learned.get(id) || [])]));
      })();
    return recalled;
  }

  /** Keeps what's been learned for the rest of the browser session. */
  function keepLearned() {
    const area = sessionArea();
    if (area)
      area
        .set({ [LEARNED_KEY]: Object.fromEntries([...learned].map(([id, facts]) => [id, [...facts]])) })
        .catch(() => {});
  }

  // An Anthropic key for a whole organisation is noted by its last letters, as the console lists it, never the key.
  const keyFact = (c) => `${c.base} key …${c.apiKey.slice(-4)}`;

  /** Has this key been refused for want of a workspace? Settings shows the box for one then. */
  async function needsWorkspace(config) {
    const c = resolve(config);
    await recall();
    return !!c.apiKey && learned.has(keyFact(c));
  }

  /** What may be asked of this model: what its family or provider takes, less what it has refused. */
  function takesNow(c) {
    const claude = claudeTakes(c.model);
    const direct = apiOf(c) === 'anthropic';
    const takes = {
      ...(claude || { thinks: isOpenRouter(c) || isDeepSeek(c), off: 'disabled', schema: !isDeepSeek(c) }),
      claude: !!claude,
      stream: direct || isOpenRouter(c) || isDeepSeek(c),
      // The settings of OpenRouter and DeepSeek that say whether to think; other providers pick by model.
      reasoning: isOpenRouter(c) || isDeepSeek(c),
      json: true,
      // Claude has set its own since 4.7.
      temperature: !claude,
      caches: !!claude && (direct || isOpenRouter(c)),
      fetch: true,
      maxTokens: 'max_tokens',
    };
    if (!direct) Object.assign(takes, { fallbacks: false, fast: null, stand: null });
    const no = learned.get(learnedId(c)) || new Set();
    for (const k of no) if (k in takes && k !== 'maxTokens') takes[k] = false;
    if (no.has('maxTokens')) takes.maxTokens = 'max_completion_tokens';
    takes.refuses = (what) => no.has(what);
    return takes;
  }

  /**
   * Does the model think before it writes, asked this way? Low effort is none at all where it can be, unless the caller
   * wants a little (`think`).
   */
  const thinksAt = (takes, o) => !!takes.thinks && (o.effort !== 'low' || !!o.think || !takes.off);

  const EFFORTS = ['low', 'medium', 'high'];
  /** How hard to think, from `effort` or its old name `reasoning` ('none', or nothing asked, is low). */
  const effortOf = (o) => [o.effort, o.reasoning].find((e) => EFFORTS.includes(e)) || 'low';
  // Room for thinking on top of the reply the caller budgets for: it counts towards the same limit.
  const THINKING_ROOM = { low: 4000, medium: 12000, high: 24000 };

  /** The longest reply to ask for: the caller's budget, room for thinking, and more after one that was cut off. */
  function roomFor(c, o, takes) {
    const thinks = thinksAt(takes, o) || apiOf(c) === 'anthropic';
    // A model held to a schema counts what it wrote and threw away: Anthropic says to leave about twice the reply.
    const reply = o.maxTokens * (takes.claude && o.schema && takes.schema ? 2 : 1);
    return Math.min(
      (reply + (thinks ? THINKING_ROOM[o.effort] : 0)) * o.room,
      takes.cap || capOf(c),
      o.afford || Infinity,
    );
  }

  /* ------------------------------------------------ what goes wrong, in words */

  const SETTINGS = 'Settings › Cover letters & AI';
  const RETENTION_URL = 'https://platform.claude.com/data-controls/retention';
  const WORKSPACES_URL = 'https://platform.claude.com/settings/workspaces';
  /** An address as people read it: "platform.claude.com/settings/keys". */
  const plainUrl = (url) =>
    String(url || '')
      .replace(/^https?:\/\/(?:www\.)?/, '')
      .replace(/\/$/, '');

  // A 400 about a setting ("`temperature` is not supported for this model") isn't about a missing model.
  const SETTING =
    /temperature|top_p|response_format|json_schema|output_config|schema|reasoning|max_tokens|max_completion_tokens|thinking|effort|speed|fallbacks|cache_control|stream|header/i;

  // "The model `x` does not exist", "x is not a valid model ID", "Model Not Exist"; not "This model does not support…".
  const NO_MODEL =
    /(?:invalid|unknown|unsupported|no such) model|not a valid model|model\b[^.]{0,80}\b(?:not found|(?:does )?not exist|doesn[’']t exist|not available|unavailable|not supported|retired|deprecated)/i;

  /** What the page an error points to (AIError's `url`) is for, as a link to it reads: "Add credit". */
  function linkName(url) {
    if (url === RETENTION_URL) return 'Turn on data retention';
    if (url === WORKSPACES_URL) return 'Find the workspace’s ID';
    const all = Object.values(PROVIDERS).filter((p) => p.keyUrl);
    if (all.some((p) => p.creditUrl === url)) return 'Add credit';
    if (all.some((p) => p.keyUrl === url)) return 'Open your API keys';
    if (all.some((p) => p.limitUrl === url)) return 'Change the spending limit';
    return `Open ${plainUrl(url).split('/')[0]}`;
  }

  /** What a key for a whole organisation needs, said where its box is: "below", or in Settings. */
  const workspaceNeeded = (where = `in ${SETTINGS}`) =>
    `This key belongs to a whole organisation. Paste the workspace’s ID ${where}, or make a key inside a workspace.`;

  /**
   * What Anthropic says about the workspace a request is for, in words, or '' when it's about something else. A key
   * "not scoped to a workspace" names one with every request; one it can't use is refused in three ways.
   */
  function workspaceWords(status, detail, c) {
    if (apiOf(c) !== 'anthropic') return '';
    if (/not scoped to a workspace/i.test(detail)) return workspaceNeeded();
    if (!c.workspace) return '';
    if (/anthropic-workspace-id/i.test(detail))
      return `“${c.workspace}” isn’t a workspace’s ID. Copy it again into ${SETTINGS}: it starts with wrkspc_.`;
    if (status === 404 && /\bworkspace\b/i.test(detail))
      return `This key can’t use the workspace ${c.workspace}. Check its ID in ${SETTINGS}, or clear it there if the key was made inside a workspace.`;
    if (status === 403 && /account linked to this API key/i.test(detail))
      return `Whoever made this key isn’t allowed to use the API in the workspace ${c.workspace}. Paste another workspace’s ID in ${SETTINGS}, or ask for a role in that one.`;
    return '';
  }

  /** The kind of error a provider's status, type, code and words come to: one of AIError's codes, or null. */
  function kindOfError(status, said) {
    if (status === 401) return 'key';
    // Anthropic says it in a 400 ("Your credit balance is too low to access the Anthropic API"), or in a 429 for a
    // spending limit ("enforced_spend_limit_reached"); OpenRouter in a 403 for a key's own limit ("Key limit exceeded").
    if (
      status === 402 ||
      ([400, 403, 429].includes(status) &&
        /credit balance|insufficient[_ ](?:quota|balance|credits)|spend[_ ]limit|usage limits|billing_error/i.test(
          said,
        )) ||
      (status === 403 && /limit exceeded|key limit|budget/i.test(said))
    )
      return 'credit';
    if (status === 403) return /moderat|flagged|content_policy|refus|guardrail/i.test(said) ? 'refusal' : 'key';
    if (status === 404 || (status === 400 && !SETTING.test(said) && NO_MODEL.test(said))) return 'model';
    if (status === 429) return 'rate';
    if (status === 504 || status === 408) return 'timeout';
    return status >= 500 ? 'overloaded' : null;
  }

  /** When a spending limit starts afresh: "until 1 September" ("You will regain access on 2026-09-01 at 00:00 UTC"). */
  function resetDay(said) {
    const day = /regain access on (\d{4}-\d\d-\d\d)/i.exec(said);
    const date = day && new Date(`${day[1]}T00:00:00Z`);
    return date && !Number.isNaN(+date)
      ? `until ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })}`
      : 'for it to reset';
  }

  /** What went wrong, in words a person can act on (with the provider's own words kept as `detail`). */
  function explain(status, body, c) {
    const e = (body && typeof body === 'object' && body.error) || body || {};
    const meta = (typeof e === 'object' && e.metadata) || {};
    const words = String((typeof e === 'object' ? e.message : e) || '');
    // OpenRouter's message is "Provider returned error": what the provider said is in its metadata.
    const raw = typeof meta.raw === 'string' ? meta.raw : meta.raw ? JSON.stringify(meta.raw) : '';
    const detail = [words, raw].filter(Boolean).join(' ').slice(0, 600);
    const type = [e.type, meta.error_type, e.details && e.details.error_code, e.code]
      .filter((x) => typeof x === 'string')
      .join(' ');
    const p = PROVIDERS[c.provider] || PROVIDERS.custom;
    const code = kindOfError(status, `${type} ${detail}`);
    const err = (message, o = {}) => new AIError(message, { status, detail: `${type} ${detail}`.trim(), code, ...o });
    if (/data retention/i.test(detail) && claudeTakes(c.model)?.stand)
      return err(
        `${modelName(c.model)} needs your Anthropic organisation to keep data for 30 days, and it doesn’t. Turn that on in the Claude Console, or pick another model in ${SETTINGS}.`,
        { code: 'model', url: RETENTION_URL },
      );
    const workspace = workspaceWords(status, detail, c);
    if (workspace) return err(workspace, { code: 'workspace', url: WORKSPACES_URL });
    if (code === 'key') {
      // "CORS requests are not allowed for this Organization because of custom retention settings": no key of its own
      // would do any better.
      if (/CORS requests/i.test(detail))
        return err(
          `This key’s organisation doesn’t take requests from a browser, which is where JobToFill runs: its data-retention settings rule them out. Use a key from another organisation (your own account, say), or another provider, in ${SETTINGS}.`,
          { url: p.keyUrl },
        );
      if (status === 403 && /region|countr|territor|location/i.test(detail))
        return err(`${c.label} doesn’t answer from where you are (a VPN can cause this too).`);
      if (
        status === 403 &&
        /permission|allow|access|organi[sz]ation|workspace/i.test(detail) &&
        !/api key/i.test(detail)
      )
        return err(
          `This API key isn’t allowed to use ${modelName(c.model)}. Allow it at ${plainUrl(p.keyUrl) || c.label}, or pick another model in ${SETTINGS}.`,
          { url: p.keyUrl },
        );
      return err(
        `${c.label} rejected the API key. ${p.keyUrl ? `Copy it again, or make a new one, at ${plainUrl(p.keyUrl)}, and paste it in` : 'Check it in'} ${SETTINGS}.`,
        { url: p.keyUrl },
      );
    }
    if (code === 'credit') {
      const limit = /limit/i.test(`${type} ${detail}`) && !/balance/i.test(detail);
      const at = limit ? p.limitUrl : p.creditUrl;
      return err(
        limit
          ? `Your ${c.label} account or key has reached its spending limit. Raise it${at ? ` at ${plainUrl(at)}` : ''}, or wait ${resetDay(detail)}.`
          : `Your ${c.label} account is out of credit. Top it up${at ? ` at ${plainUrl(at)}` : ''}, then try again.`,
        { url: at },
      );
    }
    if (code === 'refusal') return err(`${c.label} declined this request. Edit it or try another model.`);
    // A typed address without its "/v1" finds a page that isn't there; a model that isn't is named.
    if (code === 'model' && !PROVIDERS[c.provider]?.base && !/model/i.test(detail))
      return err(
        `There’s nothing at ${plainUrl(c.base)}${WIRES.openai.path}. Check the API address in ${SETTINGS}: most end in /v1.`,
        { code: 'setup' },
      );
    if (code === 'model')
      return err(`${c.label} doesn’t offer the model “${c.model}”. Pick another one in ${SETTINGS}.`);
    if (code === 'rate') return err(`${c.label} is rate-limiting requests. Try again in a minute.`, { retry: true });
    if (code === 'timeout') return err(`${c.label} took too long to answer. Try again shortly.`, { retry: true });
    if (code === 'overloaded')
      return err(
        status === 529 || status === 503
          ? `${c.label} is overloaded right now. Try again in a minute.`
          : `${c.label} had a problem (${status}). Try again shortly.`,
        { retry: true },
      );
    if (status === 413 || /too long|context.length|maximum context|too many tokens/i.test(detail))
      return err(`This was too long for ${modelName(c.model)}. Shorten the material, or pick another model.`);
    return err(
      `${c.label} returned an error (${status})${words ? ': ' + (words + (raw ? ` ${raw}` : '')).slice(0, 300) : ''}`,
    );
  }

  /**
   * May this browser's JobToFill reach other sites at all? Firefox leaves it to the person (Allow in the popup), and a
   * request to a provider whose own server doesn't let a browser in then fails like a lost connection.
   */
  async function sitesAllowed() {
    const permissions = root.JTF.api?.permissions;
    return !permissions || (await permissions.contains({ origins: ['<all_urls>'] }).catch(() => true));
  }

  /** A request that never got through: offline, not allowed out, or something on the way to the provider blocking it. */
  async function unreachable(c, err) {
    const offline = root.navigator && root.navigator.onLine === false;
    let host = c.base;
    try {
      host = new URL(c.base).hostname;
    } catch (e) {
      /* as typed */
    }
    if (!offline && !(await sitesAllowed()))
      return new AIError(
        `JobToFill can’t reach ${c.label}: your browser hasn’t allowed it on websites yet. Press Allow at the top of the JobToFill popup or of Settings, then try again.`,
        { code: 'access' },
      );
    return new AIError(
      offline
        ? 'You’re offline. Connect to the internet, then try again.'
        : `Couldn’t reach ${c.label} (${(err && err.message) || err}). Check your connection, and that a firewall, VPN or ad blocker isn’t blocking ${host}.`,
      { retry: !offline, code: 'network' },
    );
  }

  /** Waits, unless the signal stops it first. */
  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) return reject(signal.reason);
      const stop = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', stop);
        resolve();
      }, ms);
      if (signal) signal.addEventListener('abort', stop, { once: true });
    });
  }

  /** Small, safe repairs for JSON that is almost right: trailing commas, curly quotes around keys. */
  function repairJson(s) {
    return s
      .replace(/,\s*([}\]])/g, '$1')
      .replace(/[“”]([A-Za-z_]+)[“”]\s*:/g, '"$1":')
      .replace(/^\uFEFF/, '');
  }

  /**
   * Pull a JSON object out of a reply that may be wrapped in a code fence, preceded by the model's
   * thinking (<think>…</think>) or chatter, or carry a trailing comma.
   */
  function parseJson(text) {
    if (text == null) throw new AIError('The model returned nothing.', { retry: true, code: 'json' });
    const s = String(text)
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '');
    const start = s.indexOf('{');
    const end = s.lastIndexOf('}');
    const tries = [s, start >= 0 && end > start ? s.slice(start, end + 1) : null].filter(Boolean);
    for (const t of tries)
      for (const candidate of [t, repairJson(t)]) {
        try {
          return JSON.parse(candidate);
        } catch (err) {
          /* next */
        }
      }
    throw new AIError('The model’s reply was not valid JSON.', { retry: true, code: 'json' });
  }

  /** A text's JSON as parseJson() reads it, or null when it has none. */
  function jsonOrNull(text) {
    try {
      return parseJson(text);
    } catch (err) {
      return null;
    }
  }

  /* ------------------------------------------- how each API is spoken and read */

  const CACHED = { type: 'ephemeral' };

  /** The system messages as one prompt. */
  const systemOf = (messages) =>
    messages
      .filter((m) => m.role === 'system')
      .map((m) => textOf(m.content))
      .join('\n\n');

  /** A message's text as blocks, a cache mark on each part that ends a shared prefix; a string when there is none. */
  function blocksOf(content, marks) {
    const parts = Array.isArray(content) ? content.map((p) => (typeof p === 'string' ? { text: p } : p)) : [];
    if (!parts.some((p) => marks.has(p))) return textOf(content);
    return parts
      .filter((p) => p.text)
      .map((p) => ({ type: 'text', text: p.text, ...(marks.has(p) ? { cache_control: CACHED } : {}) }));
  }

  /** The parts that get a cache mark: the last three asked for (an API takes four, and the system prompt has one). */
  const marksIn = (messages) =>
    new Set(
      messages
        .filter((m) => m.role !== 'system' && Array.isArray(m.content))
        .flatMap((m) => m.content.filter((p) => p && p.cache && p.text))
        .slice(-3),
    );

  /** An object without the keys it gives as null. */
  const known = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v != null));

  /** A piece of a stream's data as JSON; one that isn't whole is a connection that broke in the middle of it. */
  function readData(text) {
    try {
      return JSON.parse(text);
    } catch (err) {
      throw broken();
    }
  }

  const broken = () =>
    new AIError('The connection dropped before the reply was finished. Try again.', { retry: true, code: 'network' });

  /** The events of a reply streamed as server-sent events, each one's data as JSON ('done' for "[DONE]"). */
  async function* events(chunks) {
    let buffer = '';
    const read = (block) => {
      const data = block
        .split(/\r\n|\n|\r/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');
      return !data.trim() ? null : data.trim() === '[DONE]' ? 'done' : readData(data);
    };
    for await (const chunk of chunks) {
      buffer += chunk;
      for (let end; (end = /\r\n\r\n|\n\n|\r\r/.exec(buffer));) {
        const event = read(buffer.slice(0, end.index));
        buffer = buffer.slice(end.index + end[0].length);
        if (event) yield event;
      }
    }
    // The last one, from a server that ends without the blank line after it. Half of one is a broken connection.
    const last = read(buffer);
    if (last) yield last;
  }

  /** The pieces of a response's body as text, `beat` called as each arrives. */
  async function* bodyText(res, beat) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        beat();
        yield decoder.decode(value, { stream: true });
      }
      yield decoder.decode();
    } finally {
      reader.cancel().catch(() => {});
    }
  }

  // The HTTP status an error inside a stream would have had: the stream began with a 200.
  const STATUS_OF = {
    overloaded_error: 529,
    rate_limit_error: 429,
    timeout_error: 504,
    api_error: 500,
    authentication_error: 401,
    billing_error: 402,
    permission_error: 403,
    not_found_error: 404,
    invalid_request_error: 400,
  };

  /**
   * How each API is spoken: where a chat goes, the request's body, a streamed reply put back together as the API
   * returns it whole (`collect`), and that reply as { text, tail, cut (by the token limit), usage, model, refused }, with
   * `whole` where another model may have finished the text a first one began.
   */
  const WIRES = {
    openai: {
      path: '/chat/completions',
      request(c, o, takes) {
        const marks = takes.caches ? marksIn(o.messages) : new Set();
        const messages = o.messages.map((m) => ({
          role: m.role,
          content:
            m.role === 'system' && takes.caches && textOf(m.content)
              ? [{ type: 'text', text: textOf(m.content), cache_control: CACHED }]
              : blocksOf(m.content, marks),
        }));
        const body = { model: c.model, messages, [takes.maxTokens]: roomFor(c, o, takes) };
        if (takes.temperature) body.temperature = o.temperature;
        if (o.schema && takes.schema && !takes.refuses(`schema:${o.schema.name}`))
          body.response_format = {
            type: 'json_schema',
            json_schema: { name: o.schema.name, strict: true, schema: o.schema.schema },
          };
        else if (o.json && takes.json) body.response_format = { type: 'json_object' };
        const thinks = thinksAt(takes, o);
        if (takes.reasoning && isDeepSeek(c)) {
          body.thinking = { type: thinks ? 'enabled' : 'disabled' };
          if (thinks) body.reasoning_effort = o.effort;
        } else if (takes.reasoning) body.reasoning = thinks ? { effort: o.effort, exclude: true } : { enabled: false };
        if (takes.stream) body.stream = true;
        if (takes.stream && isDeepSeek(c)) body.stream_options = { include_usage: true };
        return body;
      },
      async collect(stream, tell, c) {
        const message = { content: '', refusal: '', annotations: [] };
        let finish = null;
        let usage = null;
        let model = '';
        for await (const e of stream) {
          if (e === 'done') {
            finish = finish || 'stop';
            continue;
          }
          if (e.error) throw explain(+e.error.code || STATUS_OF[e.error.type] || 502, e, c);
          model = e.model || model;
          usage = e.usage || usage;
          const choice = (e.choices || [])[0];
          if (!choice) continue;
          const d = choice.delta || choice.message || {};
          if (d.content) {
            message.content += d.content;
            tell('writing', message.content.length);
          } else if (d.reasoning || d.reasoning_content) tell('thinking');
          if (d.refusal) message.refusal += d.refusal;
          if (d.annotations) message.annotations.push(...d.annotations);
          finish = choice.finish_reason || finish;
        }
        if (!finish || finish === 'error') throw broken();
        return { model, usage, choices: [{ message, finish_reason: finish }] };
      },
      reply(data, c) {
        const choice = (data && data.choices && data.choices[0]) || {};
        const message = choice.message || {};
        const text = Array.isArray(message.content)
          ? textOf(message.content.filter((p) => p.text))
          : message.content || '';
        const u = data && data.usage;
        const prompt = (u && u.prompt_tokens_details) || {};
        const written = (u && u.completion_tokens_details) || {};
        return {
          text,
          tail: text,
          cut: choice.finish_reason === 'length',
          refused: choice.finish_reason === 'content_filter' || (!!message.refusal && !text),
          usage: u && {
            ...u,
            cached_tokens: prompt.cached_tokens || u.prompt_cache_hit_tokens || 0,
            thinking_tokens: written.reasoning_tokens || 0,
          },
          model: (data && data.model) || c.model,
        };
      },
    },
    anthropic: {
      path: '/messages',
      // System messages become the system prompt, cached: the answers' batches, their fixes and a letter's drafts share
      // it. The rest of the conversation is cached where the pipeline marks a prefix other calls repeat, and nowhere
      // else: writing a cache nobody reads costs a quarter more than not. JSON without a schema is asked for in words.
      request(c, o, takes) {
        const system = systemOf(o.messages);
        const marks = takes.caches ? marksIn(o.messages) : new Set();
        const body = {
          model: c.model,
          max_tokens: roomFor(c, o, takes),
          messages: o.messages
            .filter((m) => m.role !== 'system')
            .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: blocksOf(m.content, marks) })),
        };
        const output = {};
        if (takes.effort) output.effort = o.effort;
        if (o.schema && takes.schema && !takes.refuses(`schema:${o.schema.name}`))
          output.format = { type: 'json_schema', schema: o.schema.schema };
        if (Object.keys(output).length) body.output_config = output;
        const thinks = thinksAt(takes, o);
        if (takes.thinks && !thinks) body.thinking = { type: takes.off };
        else if (thinks && takes.asks) body.thinking = { type: 'adaptive' };
        if (takes.fallbacks) body.fallbacks = 'default';
        if (c.fast && takes.fast && !o.slow) body.speed = 'fast';
        if (takes.stream) body.stream = true;
        if (system) body.system = [{ type: 'text', text: system, ...(takes.caches ? { cache_control: CACHED } : {}) }];
        return body;
      },
      async collect(stream, tell, c) {
        let message = null;
        let whole = false;
        let chars = 0;
        for await (const e of stream) {
          if (e.type === 'error') throw explain(STATUS_OF[(e.error || {}).type] || 500, e, c);
          if (e.type === 'message_start') message = { ...e.message, content: [] };
          if (e.type === 'message_stop') whole = true;
          if (!message) continue;
          const block = message.content[e.index];
          if (e.type === 'content_block_start') {
            message.content[e.index] = { ...e.content_block };
            if (/thinking$/.test(e.content_block.type)) tell('thinking');
          } else if (e.type === 'content_block_delta' && block) {
            const d = e.delta || {};
            if (d.type === 'text_delta') {
              block.text = (block.text || '') + d.text;
              tell('writing', (chars += d.text.length));
            } else if (d.type === 'thinking_delta') {
              block.thinking = (block.thinking || '') + (d.thinking || '');
              tell('thinking');
            } else if (d.type === 'signature_delta') block.signature = d.signature;
            else if (d.type === 'citations_delta') (block.citations = block.citations || []).push(d.citation);
            else if (d.type === 'input_json_delta') block.partial = (block.partial || '') + d.partial_json;
          } else if (e.type === 'content_block_stop' && block) {
            if (block.partial) block.input = readData(block.partial);
            delete block.partial;
            if (block.type === 'server_tool_use') tell('searching', 0, block.input);
          } else if (e.type === 'message_delta') {
            Object.assign(message, e.delta);
            message.usage = { ...message.usage, ...known(e.usage) };
          }
        }
        if (!message || !whole) throw broken();
        message.content = message.content.filter(Boolean);
        return message;
      },
      reply(data, c, o) {
        const content = (data && data.content) || [];
        const u = (data && data.usage) || {};
        const read = u.cache_read_input_tokens || 0;
        const wrote = u.cache_creation_input_tokens || 0;
        const texts = content.filter((b) => b.type === 'text').map((b) => b.text || '');
        // A model that declines half-way hands over mid-sentence, and the next carries on from its words: the text either
        // side of a "fallback" is one.
        const runs = [];
        let handed = false;
        for (const b of content)
          if (b.type === 'fallback') handed = true;
          else if (b.type === 'text') {
            if (handed && runs.length) runs.push(runs.pop() + (b.text || ''));
            else runs.push(b.text || '');
            handed = false;
          }
        // Another model answered what this one declined: the last hand-over names it.
        const to = content.filter((b) => b.type === 'fallback' && b.to).pop();
        const served = (to && to.to.model) || (data && data.model) || c.model;
        const passed = to || (u.iterations || []).some((t) => t.type === 'fallback_message');
        const lastTool = content.findLastIndex
          ? content.findLastIndex((b) => /_tool_(?:use|result)$/.test(b.type))
          : -1;
        return {
          // Held to a schema, the JSON is the last text; what comes before it is said around it.
          text: o.schema && texts.length ? texts[texts.length - 1] : texts.join(''),
          whole: o.schema && runs.length ? runs[runs.length - 1] : texts.join(''),
          tail: content
            .slice(lastTool + 1)
            .filter((b) => b.type === 'text')
            .map((b) => b.text)
            .join(''),
          cut: !!data && data.stop_reason === 'max_tokens',
          missed: !!data && data.stop_reason === 'schema_enforcement_failed',
          refused: !!data && data.stop_reason === 'refusal',
          usage: {
            prompt_tokens: (u.input_tokens || 0) + read + wrote,
            completion_tokens: u.output_tokens || 0,
            cached_tokens: read,
            written_tokens: wrote,
            thinking_tokens: (u.output_tokens_details && u.output_tokens_details.thinking_tokens) || 0,
            cost: costOf(served, u),
            // "fast" when fast mode wrote it; "standard" when it was asked for but the key can't use it yet.
            ...(u.speed ? { speed: u.speed } : {}),
          },
          model: served,
          ...(passed && served !== c.model
            ? {
                fallback: {
                  from: modelName(c.model),
                  to: modelName(served),
                  reason: `${modelName(c.model)} declined this one`,
                },
              }
            : {}),
        };
      },
    },
  };

  function headers(c, body) {
    // Anthropic's API answers an extension page only when it says it calls from a browser on purpose.
    if (apiOf(c) === 'anthropic') {
      const h = {
        'Content-Type': 'application/json',
        'x-api-key': c.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      };
      if (c.workspace) h['anthropic-workspace-id'] = c.workspace;
      // Each beta's header goes with the requests that use it, and only those.
      const betas = [
        body && body.fallbacks && 'server-side-fallback-2026-07-01',
        body && body.speed && (claudeTakes(body.model).fast || {}).beta,
      ].filter(Boolean);
      if (betas.length) h['anthropic-beta'] = betas.join(',');
      return h;
    }
    const h = { 'Content-Type': 'application/json', Authorization: `Bearer ${c.apiKey}` };
    // OpenRouter's optional app attribution.
    if (isOpenRouter(c))
      Object.assign(h, { 'HTTP-Referer': 'https://github.com/rob435/JobToFill', 'X-Title': 'JobToFill' });
    return h;
  }

  /* ----------------------------------------------- what it's doing, in words */

  /** A config's model as the person chose it: "DeepSeek V4.1 Flash", "Claude Opus 5.6", or its id. */
  function nameOf(config) {
    const c = resolve(config);
    const known = suggestions(c.provider).find((m) => m.id === c.model);
    return known ? known.name : modelName(c.model) || c.label;
  }

  /**
   * What calls in progress are doing, in words for a card: "Claude Opus 5.6 is writing: 1,200 characters so far".
   * `progress`: what onProgress was last told of one call, or a list of them (nothing told yet is {}), '' for none.
   */
  function doing(config, progress) {
    const calls = [].concat(progress || []);
    const at = (stage) => calls.filter((p) => p.stage === stage);
    const name = nameOf(config);
    const writing = at('writing').reduce((n, p) => n + p.chars, 0);
    if (writing) return `${name} is writing: ${writing.toLocaleString('en-GB')} characters so far`;
    const [looking] = at('searching').filter((p) => p.query || p.url);
    if (looking)
      return looking.query
        ? `Searching the web for “${looking.query}”`
        : `Reading ${plainUrl(looking.url).slice(0, 80)}`;
    if (at('thinking').length) return `${name} is thinking…`;
    const [waiting] = at('waiting');
    if (waiting) return `${resolve(config).label} asked for a pause: carrying on within ${waiting.seconds} seconds`;
    return calls.length ? `Waiting for ${name}’s reply…` : '';
  }

  /**
   * One line for all the calls a card is waiting on, which may run side by side: `show(words)` is told when it changes,
   * '' once none is left. → watched(call), which runs call(onProgress) and keeps the line up to date with it.
   */
  function watch(config, show) {
    const calls = new Set();
    let words = '';
    let at = 0;
    let finished = 0;
    const say = () => {
      const all = [...calls];
      // What finished calls wrote counts too while another is writing, so the number never goes down.
      if (all.some((p) => p.stage === 'writing')) all.push({ stage: 'writing', chars: finished });
      const now = doing(config, all);
      const same = now.replace(/[\d,]+/g, '') === words.replace(/[\d,]+/g, '');
      if (now === words || (same && Date.now() - at < TIMING.tell)) return;
      words = now;
      at = Date.now();
      show(words);
    };
    return async (call) => {
      if (!calls.size) finished = 0;
      let now = {};
      calls.add(now);
      say();
      try {
        return await call((p) => {
          calls.delete(now);
          calls.add((now = p));
          say();
        });
      } finally {
        calls.delete(now);
        if (now.stage === 'writing') finished += now.chars;
        say();
      }
    };
  }

  /* ------------------------------------------------- one request, sent and read */

  /**
   * One request, and its reply as the API returns it whole. A streamed reply is timed by its silences, not its length;
   * a provider or proxy that answers a streamed request in one piece is read just the same. `begun` is called when a
   * reply starts to arrive.
   */
  async function post(c, body, { signal, fetch: fetchImpl, tell, begun = () => {} }) {
    const wire = WIRES[apiOf(c)];
    const controller = new AbortController();
    const slow = () =>
      controller.abort(new AIError('The model took too long to answer.', { retry: true, code: 'timeout' }));
    const limit = setTimeout(slow, body.stream ? TIMING.limit : TIMING.plain);
    let idle;
    const beat = (ms = TIMING.idle) => {
      clearTimeout(idle);
      idle = setTimeout(slow, ms);
    };
    if (body.stream) beat(TIMING.first);
    const onAbort = () => controller.abort(signal.reason);
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    // Whatever a stopped or silent connection throws, the reason it was stopped for is what went wrong.
    const reach = async (work, otherwise) => {
      try {
        return await work();
      } catch (err) {
        if (controller.signal.aborted) throw controller.signal.reason;
        throw err instanceof AIError ? err : await otherwise(err);
      }
    };
    try {
      const res = await reach(
        () =>
          fetchImpl(`${c.base}${wire.path}`, {
            method: 'POST',
            headers: headers(c, body),
            body: JSON.stringify(body),
            signal: controller.signal,
            credentials: 'omit',
          }),
        (err) => unreachable(c, err),
      );
      const header = (name) => (res.headers && typeof res.headers.get === 'function' && res.headers.get(name)) || '';
      if (res.ok && res.body && /event-stream/i.test(header('content-type'))) {
        begun();
        return await reach(() => wire.collect(events(bodyText(res, beat)), tell, c), broken);
      }
      clearTimeout(idle);
      const raw = await reach(() => res.text(), broken);
      begun();
      // A stream whose type a proxy left out.
      if (res.ok && body.stream && /^\s*(?:event|data|id|retry)?:/.test(raw))
        return await wire.collect(events([raw]), tell, c);
      let data = null;
      try {
        data = raw ? JSON.parse(raw) : null;
      } catch (err) {
        data = raw;
      }
      const wait = Number(header('retry-after')) * 1000 || 0;
      // OpenRouter answers 402 with a Retry-After when the credit is only held by calls still running.
      if (!res.ok)
        throw Object.assign(explain(res.status === 402 && wait ? 429 : res.status, data, c), { waitMs: wait });
      // OpenRouter reports upstream failures inside a 200 response.
      if (data && data.error) throw explain(+data.error.code || 502, data, c);
      return data;
    } finally {
      clearTimeout(limit);
      clearTimeout(idle);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }

  // What a 400 says a model won't take, and the setting of takesNow() it switches off: each with whether the request
  // had it. The way thinking is switched off comes before effort, since its refusal names both.
  const REFUSALS = [
    ['stand', /data retention/i, (b, takes) => !!takes.stand],
    [
      'off',
      /thinking|reasoning/i,
      (b) => /disabled|between/.test((b.thinking || {}).type) || (b.reasoning || {}).enabled === false,
    ],
    ['asks', /thinking/i, (b) => (b.thinking || {}).type === 'adaptive'],
    ['schema', /schema|output_config\.format|response_format|structured|grammar/i, (b) => !!schemaIn(b)],
    ['json', /response_format|json/i, (b) => (b.response_format || {}).type === 'json_object'],
    ['effort', /effort|output_config/i, (b) => !!(b.output_config || {}).effort],
    ['reasoning', /reasoning|thinking/i, (b) => !!(b.reasoning || b.reasoning_effort || b.thinking)],
    ['temperature', /temperature/i, (b) => 'temperature' in b],
    ['fast', /speed|fast/i, (b) => !!b.speed],
    ['fallbacks', /fallback/i, (b) => !!b.fallbacks],
    ['maxTokens', /max_completion_tokens/i, (b) => 'max_tokens' in b],
    ['caches', /cache_control/i, (b) => /"cache_control"/.test(JSON.stringify([b.system, b.messages]))],
    ['fetch', /web_fetch/i, (b) => (b.tools || []).some((t) => t.name === 'web_fetch')],
    ['tools', /web_search|allowed_callers/i, (b) => (b.tools || []).some((t) => t.type === WEB_TOOLS.search[0])],
    ['stream', /stream/i, (b) => !!b.stream],
  ];
  const schemaIn = (b) =>
    (b.output_config && b.output_config.format) || (b.response_format && b.response_format.json_schema) || null;

  /**
   * What a refused request shows the model won't take, noted for the session: true when asking again without it could
   * help. A schema is noted by its name, since one it can't hold says nothing of the others.
   */
  function learn(c, err, body, o, takes) {
    // The key's need, not the model's, and nothing to leave out: noted for Settings to ask for it.
    if (err.code === 'workspace') {
      if (!c.workspace) learned.set(keyFact(c), new Set(['workspace']));
      keepLearned();
      return false;
    }
    const badRequest = err.status === 400 || err.status === 422;
    // OpenRouter's 404 when no host of the model takes a setting: "No endpoints found that can handle the requested…".
    const noHost = err.status === 404 && /no endpoints found/i.test(err.detail);
    if (!badRequest && !noHost && err.status !== 403) return false;
    const had = REFUSALS.filter(([, , used]) => used(body, takes));
    const hit =
      had.find(([k, re]) => re.test(err.detail) && (err.status !== 403 || k === 'fast')) ||
      // Not every server says what it didn't like: a schema is what an OpenAI-compatible one is likeliest not to know.
      ((noHost || (badRequest && !err.code && !takes.claude)) && had.find(([k]) => k === 'schema' || k === 'json'));
    if (!hit) return false;
    const what = hit[0] === 'schema' ? `schema:${o.schema.name}` : hit[0];
    if (takes.refuses(what)) return false;
    learned.set(learnedId(c), new Set(learned.get(learnedId(c))).add(what));
    keepLearned();
    return true;
  }

  // Which key a provider told to slow down: until when to leave it alone, and the next free turn after that. Ten calls
  // refused together then go one after another, not all at once again.
  const queues = new Map();
  const queueId = (c) => `${c.base} ${c.apiKey}`;
  const jitter = (ms) => ms * (0.75 + Math.random() / 2);

  /** Leaves a provider alone for a while: it said it's getting too many requests. */
  function holdOff(c, ms) {
    const q = queues.get(queueId(c)) || { until: 0, next: 0 };
    q.until = Math.max(q.until, Date.now() + ms);
    q.next = Math.max(q.next, q.until + Math.random() * TIMING.spacing);
    queues.set(queueId(c), q);
  }

  /** Waits for this call's turn when the provider has said to slow down; straight on otherwise. */
  async function myTurn(c, signal, tell) {
    for (;;) {
      const q = queues.get(queueId(c));
      const now = Date.now();
      if (!q || q.next <= now) return void queues.delete(queueId(c));
      const at = q.next;
      q.next += jitter(TIMING.spacing);
      tell('waiting', 0, { seconds: Math.ceil((at - now) / 1000) });
      await sleep(at - now, signal);
      // Another call was refused meanwhile: wait again.
      if (q.until <= Date.now()) return;
    }
  }

  // Calls sent together that share a marked prompt: only a reply that has begun leaves it in the cache, so the first
  // goes ahead and the others wait for that moment. Ten batches then pay for it once, not ten times over.
  // prompt → { ready: a promise, at }
  const warming = new Map();
  const WARM_FOR = 240e3; // Anthropic keeps a cache for five minutes after its last use

  /** What other calls may share of a request: all up to its first cache mark, or its system prompt; '' if too short to cache. */
  function sharedPrompt(c, body) {
    const system = body.system || body.messages.filter((m) => m.role === 'system');
    const blocks = body.messages.filter((m) => m.role !== 'system').flatMap((m) => [].concat(m.content));
    const shared = blocks.slice(0, blocks.findIndex((b) => b && b.cache_control) + 1);
    const text = JSON.stringify([system, shared]);
    return /"cache_control"/.test(text) && text.length > 2000
      ? JSON.stringify([c.apiKey, c.model, body.speed, body.output_config, body.thinking]) + text
      : '';
  }

  /** Lets the first call with a shared prompt go ahead; → what to call once its reply begins (or fails). */
  async function shareCache(c, body, signal) {
    const prompt = sharedPrompt(c, body);
    if (!prompt) return () => {};
    const now = Date.now();
    for (const [k, w] of warming) if (now - w.at > WARM_FOR) warming.delete(k);
    const first = warming.get(prompt);
    if (first) {
      await Promise.race([first.ready, sleep(TIMING.warm, signal)]);
      return () => {};
    }
    let ready;
    warming.set(prompt, { at: now, ready: new Promise((resolve) => (ready = resolve)) });
    return (failed) => {
      if (failed) warming.delete(prompt);
      ready();
    };
  }

  /** onProgress as the client uses it: told at once when the stage changes, and a few times a second within one. */
  function teller(onProgress) {
    let stage = '';
    let at = 0;
    return (now, chars = 0, more = null) => {
      if (!onProgress || (now === stage && Date.now() - at < TIMING.tell)) return;
      stage = now;
      at = Date.now();
      onProgress({ stage: now, chars, ...more });
    };
  }

  // How often each kind of trouble is worth trying again.
  const RETRIES = { timeout: 1, rate: 4, overloaded: 4 };

  /**
   * Asks until it's answered: `build(c, o, takes)` makes the request, `read(data, c, o)` its reply, or throws for one
   * to ask for again. A setting the model won't take is left out from then on; a rate limit or an overloaded provider is
   * waited out in turn; a dropped connection is tried again.
   */
  async function ask(config, o, build, read) {
    await recall();
    let failures = 0;
    for (;;) {
      if (o.signal) o.signal.throwIfAborted();
      let c = config;
      let takes = takesNow(c);
      // The model needs data kept that this organisation doesn't keep: Sonnet 5.6, which needs none kept, answers.
      const standIn = takes.refuses('stand') && claudeTakes(c.model).stand;
      if (standIn) {
        c = { ...c, model: standIn };
        takes = takesNow(c);
      }
      const body = build(c, o, takes);
      let begun = () => {};
      try {
        await myTurn(c, o.signal, o.tell);
        begun = await shareCache(c, body, o.signal);
        const result = read(await post(c, body, { ...o, begun }), c, o, body);
        if (standIn)
          result.fallback = {
            from: modelName(config.model),
            to: modelName(standIn),
            reason: `${modelName(config.model)} needs data kept for 30 days, which your Anthropic organisation doesn’t allow`,
            url: RETENTION_URL,
          };
        return result;
      } catch (err) {
        begun(true);
        if (o.signal && o.signal.aborted) throw err;
        if (!(err instanceof AIError)) throw err;
        if (learn(c, err, body, o, takes)) continue;
        // Compiling the schema ran into a limit of its own: this once, the prompt's words will do.
        if (/schema_compilation/i.test(err.detail) && o.schema) {
          o = { ...o, schema: null, json: true };
          continue;
        }
        const busy = err.code === 'rate' || err.code === 'overloaded';
        // Fast mode has a rate limit of its own: when it runs out, carry on at the usual speed rather than wait.
        if (busy && body.speed) {
          o = { ...o, slow: true };
          continue;
        }
        // OpenRouter won't start a reply longer than the credit left could pay for, though most are far shorter.
        const afford = +((err.detail.match(/can only afford (\d+)/i) || [])[1] || 0);
        if (err.code === 'credit' && afford >= o.maxTokens && !o.afford) {
          o = { ...o, afford };
          continue;
        }
        if (err.again) o = { ...o, ...err.again };
        // With another provider ready to stand in, a long wait helps nobody.
        const patience = config.fallback ? 5000 : TIMING.patience;
        const tries = config.fallback ? 2 : (RETRIES[err.code] ?? 2);
        if (err.waitMs > patience) throw waitLonger(err, c);
        if (!err.retry || ++failures > tries) throw err;
        const wait = jitter(TIMING.delay * 2 ** (failures - 1));
        if (busy) holdOff(c, err.waitMs || wait);
        else if (!err.again) await sleep(wait, o.signal);
      }
    }
  }

  /** A rate limit that says to wait longer than is worth waiting, in words. */
  function waitLonger(err, c) {
    const minutes = Math.ceil(err.waitMs / 60000);
    const when = minutes < 90 ? `${minutes} minute${minutes === 1 ? '' : 's'}` : `${Math.round(minutes / 60)} hours`;
    err.message = `${c.label} is rate-limiting requests: it says to try again in about ${when}.`;
    return err;
  }

  /* ------------------------------------------------------------------ chat */

  /** The options every request is built from, their defaults filled in. */
  function optionsOf(options, defaults) {
    const o = { messages: [], temperature: 0.4, maxTokens: 4000, ...defaults, ...known(options) };
    return {
      ...o,
      json: !!(o.json || o.schema),
      effort: effortOf(o),
      fetch: o.fetch || root.fetch.bind(root),
      tell: teller(o.onProgress),
      room: 1,
      misses: 0,
    };
  }

  /** A reply that can't be used, and what to ask for differently next time. */
  const askAgain = (message, again, code = 'json') =>
    Object.assign(new AIError(message, { retry: true, code }), { again });

  /** A chat's reply as the pipelines get it: { text, json?, usage, model }, or an error to ask again after. */
  function readChat(data, c, o, body) {
    const { text, whole, cut, missed, refused, usage, model, fallback } = WIRES[apiOf(c)].reply(data, c, o);
    if (refused)
      throw new AIError(`${c.label} declined to write this. Edit the request or try another model.`, {
        code: 'refusal',
      });
    // The model never matched the schema: once more as it is, then with the shape asked for in words alone.
    if (missed) {
      const misses = o.misses + 1;
      throw askAgain('The model’s reply didn’t fit the form asked for.', {
        misses,
        ...(misses > 1 ? { schema: null, json: true } : {}),
      });
    }
    const more = cut && (body.max_tokens || body.max_completion_tokens) < capOf(c) ? { room: o.room * 2 } : {};
    // Thinking used up the whole reply: more room, and ask again.
    if (!text.trim()) throw askAgain('The model returned an empty reply.', more, null);
    const rest = { usage, model, ...(fallback ? { fallback } : {}) };
    if (!o.json) {
      if (cut && more.room && o.room < 4) throw askAgain('The model’s reply was cut short.', more, null);
      return { text: text.trim(), ...rest };
    }
    try {
      return { text, json: parseJson(text), ...rest };
    } catch (err) {
      // The last text is only the end of it when another model finished what the first began.
      const json = whole && whole !== text ? jsonOrNull(whole) : null;
      if (json) return { text: whole, json, ...rest };
      throw askAgain(cut ? 'The model’s reply was cut short.' : err.message, more);
    }
  }

  /** One chat completion from one provider (see chat()). */
  async function chatWith(config, options) {
    const c = resolve(config);
    const bad = problem(c);
    if (bad) throw new AIError(bad, { code: 'setup' });
    return ask(c, optionsOf(options), (to, o, takes) => WIRES[apiOf(to)].request(to, o, takes), readChat);
  }

  // Problems another provider doesn't share: out of credit, rate-limited, down, unreachable, too slow.
  const PROVIDER_TROUBLE = new Set(['credit', 'rate', 'overloaded', 'network', 'access', 'timeout']);

  /**
   * One chat completion (its messages and options: see the top of this file). Returns { text, json, usage, model },
   * usage { prompt_tokens, completion_tokens, cached_tokens, thinking_tokens, cost } as far as the provider says. When
   * the provider has trouble of its own and `config.fallback` names another provider with a key, that one answers
   * instead, and the result says so in `fallback: { from, to, reason, url }`, as it does when another model stood in.
   */
  async function chat(config, options) {
    try {
      return await chatWith(config, options);
    } catch (err) {
      const backup = config && config.fallback;
      const trouble = err instanceof AIError && PROVIDER_TROUBLE.has(err.code);
      if (!backup || !trouble || (options && options.signal && options.signal.aborted)) throw err;
      const r = await chatWith(backup, options).catch((second) => {
        // Both are said, or a backup key's trouble reads as the chosen provider's. Its own comes first: that's the one
        // to put right.
        if (second instanceof AIError)
          err.message += ` ${resolve(backup).label}, which stands in for it, couldn’t either: ${second.message}`;
        throw second instanceof AIError ? err : second;
      });
      return {
        ...r,
        fallback: { from: resolve(config).label, to: resolve(backup).label, reason: err.message, url: err.url },
      };
    }
  }

  /* ------------------------------------------------------------ web search */

  // Claude's web search runs on Anthropic's servers at $10 per 1,000 searches, on top of the tokens; OpenRouter's web
  // plugin costs about $4 per 1,000 results. Both are billed to the person's own key.
  const SEARCH_PRICE = { anthropic: 0.01, openrouter: 0.004 };
  // The web tools' newest version (it filters results before the model reads them), for Claude 4.6 and later, and the
  // first, for the models before it and for one that won't take the newest.
  const WEB_TOOLS = {
    search: ['web_search_20260318', 'web_search_20250305'],
    fetch: ['web_fetch_20260318', 'web_fetch_20250910'],
  };
  // Rounds a search may pause and be resumed for, when it runs long on Anthropic's side ("pause_turn").
  const RESUMES = 3;

  /** Can this provider search the web for a reply: Claude through Anthropic's API, or any model on OpenRouter? */
  function canSearch(config) {
    const c = resolve(config);
    return apiOf(c) === 'anthropic' || isOpenRouter(c);
  }

  /**
   * What the search engine itself returned, collected from a reply's blocks: each result's address and title, the
   * passages a reply cites (word for word, as the engine gave them) and the text of a page the model fetched. The
   * model's own words are never a source. → [{ url, title, text, kind: 'result'|'cited'|'page' }]
   */
  function sourcesIn(content) {
    const out = [];
    const walk = (v, depth) => {
      if (!v || typeof v !== 'object' || depth > 6) return;
      if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
      if (v.type === 'web_search_result' && v.url)
        out.push({ url: v.url, title: v.title || '', text: '', kind: 'result' });
      if (v.type === 'web_search_result_location' && v.url)
        out.push({ url: v.url, title: v.title || '', text: v.cited_text || '', kind: 'cited' });
      if (v.type === 'web_fetch_result' && v.url) {
        const doc = v.content || {};
        const src = doc.source || {};
        const text = src.type === 'text' || /^text\//.test(src.media_type || '') ? String(src.data || '') : '';
        out.push({ url: v.url, title: doc.title || '', text, kind: 'page' });
      }
      if (Array.isArray(v.citations)) walk(v.citations, depth + 1);
      if (v.content && typeof v.content === 'object') walk(v.content, depth + 1);
    };
    walk(content, 0);
    return out;
  }

  /** Claude's web search and web fetch tools, in the versions this model takes. */
  function searchTools(takes, maxSearches, maxFetches) {
    const version = takes.old || takes.refuses('tools') ? 1 : 0;
    const tools = [{ type: WEB_TOOLS.search[version], name: 'web_search', max_uses: maxSearches }];
    if (maxFetches > 0 && takes.fetch)
      tools.push({
        type: WEB_TOOLS.fetch[version],
        name: 'web_fetch',
        max_uses: maxFetches,
        max_content_tokens: 6000,
      });
    return tools;
  }

  /**
   * A reply that may search the web first, for Discover's research: Claude with Anthropic's web search and fetch
   * tools, or any model on OpenRouter with its web plugin. Takes chat()'s options less `schema` (a reply held to one
   * carries no citations, and those are the evidence), with maxSearches and maxFetches; onProgress is also told
   * 'searching', with the `query` or the `url`. → { text, json (with `json: true`), sources (sourcesIn()), searches,
   * usage, model }. A provider that can't search throws an AIError with code 'nosearch'.
   */
  async function search(config, { maxSearches = 5, maxFetches = 3, ...options }) {
    const c = resolve(config);
    const bad = problem(c);
    if (bad) throw new AIError(bad, { code: 'setup' });
    if (!canSearch(c))
      throw new AIError(`${c.label} can’t search the web: choose Claude or OpenRouter for this page.`, {
        code: 'nosearch',
      });
    const o = optionsOf({ ...options, schema: null }, { json: true, maxTokens: 6000, effort: 'medium' });
    const direct = apiOf(c) === 'anthropic';
    const said = [];
    let turn = [];
    const build = (to, opts, takes) => {
      const body = WIRES[apiOf(to)].request(to, opts, takes);
      if (!direct)
        return { ...body, plugins: [{ id: 'web', max_results: Math.max(3, Math.min(10, maxSearches * 2)) }] };
      if (turn.length) body.messages.push({ role: 'assistant', content: turn });
      return { ...body, tools: searchTools(takes, maxSearches, maxFetches) };
    };
    const read = (data, to, opts) => {
      const r = WIRES[apiOf(to)].reply(data, to, opts);
      if (r.refused) throw new AIError(`${c.label} declined this search.`, { code: 'refusal' });
      return { ...r, data };
    };
    const sources = [];
    let searches = 0;
    let last;
    const usage = { prompt_tokens: 0, completion_tokens: 0, cached_tokens: 0, thinking_tokens: 0, cost: 0 };
    for (let round = 0; round <= RESUMES; round++) {
      last = await ask(c, o, build, read);
      const { data, usage: u = {} } = last;
      const n = direct ? ((data.usage || {}).server_tool_use || {}).web_search_requests || 0 : 1;
      searches += n;
      for (const k of Object.keys(usage)) usage[k] += u[k] || 0;
      if (direct) usage.cost += n * SEARCH_PRICE.anthropic;
      else usage.cost = typeof u.cost === 'number' ? u.cost : undefined;
      said.push(last.text);
      const message = direct ? data : ((data.choices || [])[0] || {}).message || {};
      sources.push(...sourcesIn(message.content));
      for (const a of (!direct && message.annotations) || []) {
        const cited = a && (a.url_citation || a);
        if (cited && cited.url)
          sources.push({ url: cited.url, title: cited.title || '', text: cited.content || '', kind: 'cited' });
      }
      // A long search pauses: the turn so far goes back as it was, and Claude carries on from there.
      if (!direct || data.stop_reason !== 'pause_turn') break;
      turn = [...turn, ...data.content];
    }
    const text = said.join('').trim();
    if (!text) throw new AIError('The model returned nothing.', { retry: true });
    return { text, json: o.json ? jsonIn(last.tail, text) : null, sources, searches, usage, model: last.model };
  }

  /** The JSON of a reply that talked on its way there: what it said after its last search, else all of it. */
  function jsonIn(tail, text) {
    try {
      return parseJson(tail);
    } catch (err) {
      return parseJson(text);
    }
  }

  /* ------------------------------------------------------------ the settings page */

  const TEST_SCHEMA = {
    name: 'connection_test',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['ok'],
      properties: { ok: { type: 'boolean' } },
    },
  };

  /**
   * Proves the key, the address and the model with a tiny request made just as the real ones are: a system prompt to
   * cache, a schema to hold the reply to, an effort, streamed. What the model refused before is asked afresh (fast mode
   * may be open to this key by now). → { ok, model, ms, fast?, fallback? }, or the AIError that says what to put right.
   */
  async function test(config, options) {
    const c = resolve(config);
    await recall();
    // The key too, when it's tried without a workspace: if it still needs one, the answer says so again.
    const afresh = [learnedId(c), ...(c.workspace ? [] : [keyFact(c)])].filter((id) => learned.delete(id));
    if (afresh.length) keepLearned();
    const started = Date.now();
    const r = await chat(config, {
      ...options,
      messages: [
        { role: 'system', content: 'You check that a connection works. Reply with JSON and nothing else.' },
        { role: 'user', content: 'Reply with this JSON: {"ok": true}' },
      ],
      schema: TEST_SCHEMA,
      effort: 'low',
      maxTokens: 400,
      temperature: 0,
    });
    if (!r.json || r.json.ok !== true)
      throw new AIError(
        `${modelName(c.model)} answered, but not what it was asked for. Try again, or pick another model: small ones can’t always follow a form.`,
        { code: 'json' },
      );
    // Whether fast mode wrote it: false when it was asked for but this key can't use it yet.
    const fast = !r.fallback && !!config.fast && hasFastMode(config.provider, c.model);
    return {
      ok: true,
      model: r.model,
      ms: Date.now() - started,
      ...(fast ? { fast: r.usage.speed === 'fast' } : {}),
      ...(r.fallback ? { fallback: r.fallback } : {}),
    };
  }

  /** Model ids the provider offers (OpenRouter lists them without a key; Anthropic needs one). */
  async function models(config, { fetch: fetchImpl } = {}) {
    const c = resolve(config);
    const doFetch = fetchImpl || root.fetch.bind(root);
    let res;
    try {
      res = await doFetch(`${c.base}/models${apiOf(c) === 'anthropic' ? '?limit=100' : ''}`, {
        headers: c.apiKey ? headers(c) : {},
        credentials: 'omit',
      });
    } catch (err) {
      throw await unreachable(c, err);
    }
    if (!res.ok) throw explain(res.status, await res.text().catch(() => ''), c);
    const data = await res.json();
    return (data.data || data.models || []).map((m) => m.id || m.name).filter(Boolean);
  }

  const ai = {
    PROVIDERS,
    COSTS,
    costWords,
    PRICES,
    TIMING,
    AIError,
    resolve,
    problem,
    cleanKey,
    keyTrouble,
    cleanWorkspace,
    workspaceTrouble,
    workspaceNeeded,
    needsWorkspace,
    WORKSPACES_URL,
    linkName,
    chat,
    test,
    models,
    modelName,
    parseJson,
    search,
    canSearch,
    sourcesIn,
    suggestions,
    describe,
    hasFastMode,
    doing,
    watch,
  };
  JTF.ai = ai;
  if (typeof module === 'object' && module.exports) module.exports = ai;
})(typeof globalThis !== 'undefined' ? globalThis : this);
