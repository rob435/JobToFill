'use strict';
// What a letter and a web search cost is written down once (lib/ai.js COSTS). The interface builds its sentences from
// it; the README and docs, which can't, are held to it here: a number changed there names every line to change with it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./helpers');

const JTF = load();
require('../../extension/lib/ai.js');
const { ai } = JTF;
const read = (file) => fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');
const letter = Object.fromEntries(Object.entries(ai.COSTS.letter).map(([k, v]) => [k, ai.costWords(v)]));
const search = ai.costWords(ai.COSTS.search);

test('ai: a cost in words: rounded, a range, or under a cent', () => {
  const said = { 8: 'about 8¢', 14.6: 'about 15¢', 0.5: 'under 1¢', 0.2: 'well under 1¢', 1: 'about 1¢' };
  for (const [cost, words] of Object.entries(said)) assert.equal(ai.costWords(+cost), words);
  assert.equal(ai.costWords([1, 3]), '1¢ to 3¢');
});

test('ai: the note under each model names its cost, from the one table', () => {
  const notes = ['anthropic', 'openrouter', 'deepseek'].flatMap((p) => ai.suggestions(p));
  const table = { Sonnet: 'sonnet', Opus: 'opus', Haiku: 'haiku', Fable: 'fable', Flash: 'flash', 'V4 Pro': 'pro' };
  for (const { name, note } of notes) {
    const key = table[Object.keys(table).find((k) => name.includes(k))];
    assert.ok(note.includes(`${letter[key]} a letter`), `${name}: ${note}`);
  }
});

test('docs: every price they name is the one the code says', () => {
  const lines = {
    'README.md': [`about ${ai.COSTS.letter.fable}¢, depending on the model (${letter.sonnet} with Claude Sonnet)`],
    'docs/using.md': [
      `Sonnet 5.6, the one to start with (${letter.sonnet} a letter)`,
      `Opus 5.6, more careful (${letter.opus})`,
      `Haiku 5.5, the quickest and cheapest (${letter.haiku})`,
      `Fable 5.2, the most capable (${letter.fable})`,
      `DeepSeek V4.1 Flash by default, ${letter.flash} a letter`,
      `V4.1 Flash (${letter.flash} a letter) or V4 Pro, more careful (${letter.pro})`,
    ],
    'docs/features.md': [
      `Sonnet 5.6, the one to start with (${letter.sonnet} a letter)`,
      `more careful and a little slower (${letter.opus})`,
      `the quickest and cheapest (${letter.haiku})`,
      `the most capable and the slowest (${letter.fable})`,
      `DeepSeek V4.1 Flash by default, ${letter.flash} a letter`,
      `V4 Pro at ${letter.pro}`,
      `about ${search} a search`,
    ],
    'docs/settings.md': [`about ${search} a search`],
  };
  for (const [file, want] of Object.entries(lines)) {
    const text = read(file);
    for (const line of want) assert.ok(text.includes(line), `${file} should say “${line}” (lib/ai.js COSTS)`);
    // And no other price than those: a sentence added later is added here too.
    const named = (text.match(/\d+¢/g) || []).length;
    const known = want.join(' ').match(/\d+¢/g).length;
    assert.ok(named <= known + (file === 'README.md' ? 1 : 0), `${file} names a price this test doesn’t know`);
  }
  assert.ok(read('extension/options/letters.js').includes('ai.costWords(ai.COSTS.search)'));
});
