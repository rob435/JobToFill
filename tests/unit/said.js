// A page as a snapshot and a redacted page map would have its words (content/given.js), on pages parsed by linkedom:
// shared by given.test.js and review.test.js.
'use strict';
const { parseHTML } = require('linkedom');
const { load, desc } = require('./helpers');

const JTF = load();
require('../../extension/lib/answers.js');
require('../../extension/content/dom.js');
require('../../extension/content/review.js');
const given = require('../../extension/content/given.js');
require('../../extension/content/snapshot.js');
globalThis.CSS = globalThis.CSS || { escape: (s) => String(s) };
JTF.fill = JTF.fill || { currentValue: (f) => f.el.value || '' };

/**
 * A page's text as it may be passed on, its lines parted by "|". `fields`: [id, label, kind, options] of its boxes;
 * `profile`: whose details are redacted. Returns { text, g, document }.
 */
function said(html, { fields = [], results = [], profile = {}, title = '' } = {}) {
  const { document } = parseHTML(
    `<!doctype html><html><head><title>${title}</title></head><body>${html}</body></html>`,
  );
  const list = fields.map(([id, label, kind = 'text', options]) => {
    const el = document.getElementById(id);
    return { el, kind, members: [el], desc: desc(label, { kind, options: options || null }) };
  });
  const plan = (descs) => JTF.matcher.plan(descs, null).results;
  const found = results.length ? results : plan(list.map((f) => f.desc));
  const g = given.read(document, { fields: list, results: found, profile });
  const out = [];
  const walk = (n) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 1) walk(c);
      if (c.nodeType !== 3) continue;
      const now = g.text.has(c) ? g.text.get(c) : c.data;
      const text = g.say(now).replace(/\s+/g, ' ').trim();
      if (text) out.push(text);
    }
  };
  walk(document.body);
  return { text: out.join('|'), g, document };
}

module.exports = { JTF, said, given };
