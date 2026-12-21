// The stand-in AI provider (mock-ai.mjs) with its replies held or failed one kind at a time: `gate.rules.cv = { status:
// 503, times: 1 }` fails the next CV once, `{ hold: promise }` keeps its reply until the promise settles, `{ when: 'text' }`
// only for a prompt that says so (one of two applications running side by side).
import http from 'node:http';
import { kindOf, mockAi } from './mock-ai.mjs';

export async function gatedAi(options) {
  const inner = await mockAi(options);
  const rules = {};
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      const messages = (JSON.parse(body || '{}').messages || []).map((m) => String(m.content || ''));
      const kind = kindOf(messages[0] || '');
      seen.push(kind);
      const rule = rules[kind] || rules.all;
      if (rule && (!rule.when || messages.join('\n').includes(rule.when)) && (rule.times == null || rule.times-- > 0)) {
        if (rule.hold) await rule.hold;
        if (rule.status) {
          res.writeHead(rule.status, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: { message: rule.message || 'The model is overloaded', code: rule.status } }));
          return;
        }
      }
      const reply = await fetch(inner.url.replace(/\/v1$/, '') + req.url, {
        method: 'POST',
        headers: req.headers,
        body,
      });
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(await reply.text());
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    ...inner,
    url: `http://127.0.0.1:${server.address().port}/v1`,
    rules,
    /** How many requests of a kind have come in, held and failed ones too. */
    seen: (kind) => seen.filter((k) => k === kind).length,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
      await inner.close();
    },
  };
}

/** A promise with its resolve beside it. */
export function latch() {
  let open;
  const hold = new Promise((resolve) => (open = resolve));
  return { hold, open };
}
