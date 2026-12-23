// What a model call costs. OpenRouter reports each call's cost (usage.cost, in dollars) and ai.js works out Claude's;
// otherwise it's the tokens times this table: dollars per million tokens, uncached input / output / cache reads / cache
// writes, as published in December 2026. A model that isn't here has no price (shown as "?").
import { createRequire } from 'node:module';

const ai = createRequire(import.meta.url)('../../extension/lib/ai.js');

export const PRICES = {
  // OpenRouter's usual price for it; it says what each call really cost.
  'deepseek-v4.1-flash': { input: 0.13, output: 0.59, cacheRead: 0.002 },
  // DeepSeek's own API at its peak hours (weekdays 01:00–04:00 and 06:00–10:00 UTC): half this at any other time.
  'deepseek-flash': { input: 0.3, output: 1.2, cacheRead: 0.006 },
  'deepseek-v4-pro': { input: 1.32, output: 3.96, cacheRead: 0.044 },
  // Claude's are the extension's own (a cache write costs a quarter more than plain input).
  ...Object.fromEntries(
    Object.entries(ai.PRICES).map(([id, [input, output, cacheRead, long]]) => [
      id,
      { input, output, cacheRead, cacheWrite: input * 1.25, ...(long ? { long } : {}) },
    ]),
  ),
};

/** The table's key for a model id: "anthropic/claude-opus-5.5" and "claude-opus-5-5-20260901" are claude-opus-5-5. */
export function modelKey(model) {
  let k = String(model || '')
    .trim()
    .toLowerCase()
    .replace(/^[\w.-]+\//, '')
    .replace(/:.*$/, '')
    .replace(/-\d{8}$/, '');
  if (/^claude-/.test(k)) k = k.replace(/(\d)\.(\d)/g, '$1-$2');
  return k;
}

export const priceOf = (model) => PRICES[modelKey(model)] || null;

/**
 * Token counts from any of the usage shapes: ai.js's own (prompt_tokens, with cached_tokens and written_tokens among
 * them), OpenAI-compatible (cached tokens in prompt_tokens_details, or DeepSeek's prompt_cache_hit_tokens) or
 * Anthropic's (input_tokens, cache_read_…). `thinking` is the part of `output` the model thought with, where it says.
 */
export function tokens(usage) {
  const u = usage || {};
  const thinking =
    u.thinking_tokens ||
    (u.output_tokens_details || {}).thinking_tokens ||
    (u.completion_tokens_details || {}).reasoning_tokens ||
    0;
  if (u.input_tokens != null || u.output_tokens != null)
    return {
      input: u.input_tokens || 0,
      cacheRead: u.cache_read_input_tokens || 0,
      cacheWrite: u.cache_creation_input_tokens || 0,
      output: u.output_tokens || 0,
      thinking,
    };
  const cached = u.cached_tokens || (u.prompt_tokens_details || {}).cached_tokens || u.prompt_cache_hit_tokens || 0;
  const written = u.written_tokens || 0;
  return {
    input: Math.max(0, (u.prompt_tokens || 0) - cached - written),
    cacheRead: cached,
    cacheWrite: written,
    output: u.completion_tokens || 0,
    thinking,
  };
}

/** A call's cost in dollars: { cost, source: 'reported' | 'table' }, or { cost: null } when there's no telling. */
export function callCost(usage, model) {
  if (usage && typeof usage.cost === 'number') return { cost: usage.cost, source: 'reported' };
  const p = priceOf(model);
  if (!p || !usage) return { cost: null, source: null };
  const t = tokens(usage);
  // Haiku charges more for a long prompt.
  const times = p.long && t.input + t.cacheRead + t.cacheWrite > p.long.over ? p.long.times : 1;
  const cost =
    (times *
      (t.input * p.input +
        t.cacheRead * (p.cacheRead != null ? p.cacheRead : p.input) +
        t.cacheWrite * (p.cacheWrite != null ? p.cacheWrite : p.input) +
        t.output * p.output)) /
    1e6;
  return { cost, source: 'table' };
}
