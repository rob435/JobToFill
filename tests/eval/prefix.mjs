// How much of a run's prompts a provider could have read from its cache: for each call, the longest start it has in
// common with an earlier call of the same case (one form, or one letter). No provider needed: it reads the cassette.
//
//   node tests/eval/prefix.mjs <runDir> [<runDir> …]
//
// Two readings, in tokens (characters ÷ 4):
//   repeated   any earlier call: what DeepSeek and others that keep every prompt's start can reuse
//   marked     up to a `cache: true` part or the end of the system message, and only from a call with the same effort and
//              reply shape: what Claude is sure to reuse (changing either starts its cache again)
// Calls sent at the same moment can't read each other, which a cassette can't show: a form's batches go together, and only
// a client that lets the first one start before the rest (ai.js, for Claude) gets what "marked" says for them.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';

const partsOf = (content) => (Array.isArray(content) ? content : [{ text: String(content ?? '') }]);

/** A call's prompt as one string, and the places in it a cache can end: [{ text, marks: [length] }]. */
export function laidOut(messages) {
  let text = '';
  const marks = [];
  for (const m of messages) {
    text += `\n[${m.role}]\n`;
    for (const p of partsOf(m.content)) {
      text += typeof p === 'string' ? p : p.text;
      if (p.cache) marks.push(text.length);
    }
    if (m.role === 'system') marks.push(text.length);
  }
  return { text, marks };
}

/** What a call is for, by its system prompt. */
export function kindOf(messages) {
  const system = laidOut(messages.slice(0, 1)).text;
  const fixing = messages.length > 2;
  if (/fact-checker/.test(system)) return 'fact check';
  if (/You extract facts from a job posting/.test(system)) return 'reading the job';
  if (/You answer job application form questions/.test(system)) return fixing ? 'answers, fixed' : 'answers';
  if (/You write job application cover letters/.test(system)) return fixing ? 'letter, fixed' : 'letter';
  return 'other';
}

function common(a, b) {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  return i;
}

/** Per kind of call: { calls, input, repeated, marked } in characters, over a cassette's calls. */
export function shared(calls) {
  const out = {};
  const byCase = new Map();
  for (const c of calls) byCase.set(c.case, [...(byCase.get(c.case) || []), c]);
  for (const list of byCase.values()) {
    const before = [];
    for (const c of list.sort((a, b) => a.i - b.i)) {
      const { text, marks } = laidOut(c.messages);
      const o = c.options || {};
      const how = JSON.stringify([o.effort || o.reasoning || '', o.schema ? o.schema.name : '']);
      const starts = before.map((b) => ({ b, n: common(text, b.text) }));
      const repeated = Math.max(0, ...starts.map((s) => s.n));
      const marked = Math.max(
        0,
        ...starts.filter((s) => s.b.how === how).flatMap((s) => marks.filter((m) => m <= s.n && s.b.marks.includes(m))),
      );
      const kind = kindOf(c.messages);
      const row = (out[kind] = out[kind] || { calls: 0, input: 0, repeated: 0, marked: 0 });
      row.calls++;
      row.input += text.length;
      row.repeated += repeated;
      row.marked += marked;
      before.push({ text, marks, how });
    }
  }
  return out;
}

async function main(dirs) {
  if (!dirs.length) throw new Error('Give a run directory: node tests/eval/prefix.mjs tests/eval/runs/<run>');
  for (const dir of dirs) {
    const lines = (await readFile(path.join(dir, 'cassette.jsonl'), 'utf8')).split('\n').filter(Boolean);
    const rows = shared(lines.map((l) => JSON.parse(l)).filter((c) => c.messages));
    const t = (n) => Math.round(n / 4);
    const pc = (a, b) => `${b ? Math.round((a / b) * 100) : 0}%`;
    console.log(`\n${path.basename(dir)}\ncall              calls  tokens/call  repeated       marked`);
    const total = { calls: 0, input: 0, repeated: 0, marked: 0 };
    for (const [kind, r] of Object.entries(rows)) {
      for (const k of Object.keys(total)) total[k] += r[k];
      print(kind, r);
    }
    print('all', total);
    function print(kind, r) {
      console.log(
        `${kind.padEnd(17)} ${String(r.calls).padStart(5)}  ${String(t(r.input / r.calls)).padStart(11)}  ${`${t(r.repeated / r.calls)} (${pc(r.repeated, r.input)})`.padEnd(13)}  ${t(r.marked / r.calls)} (${pc(r.marked, r.input)})`,
      );
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
