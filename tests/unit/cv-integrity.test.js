'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, flat } = require('./helpers');
const JTF = load();
const T = require('../../extension/lib/cvtex');
const L = require('../../extension/lib/letter');
const profile = JTF.fields.upgradeProfile({
  personal: { firstName: 'Alex', lastName: 'Example' },
  skills: 'Python, Rust, SQL',
});
const alpha = {
  heading: 'Alpha Labs',
  subheading: 'Analyst',
  right: '2023',
  bullets: ['Reviewed 12 accounts using SQL.'],
};
const beta = {
  heading: 'Beta Labs',
  subheading: 'Analyst',
  right: '2024',
  bullets: ['Built reports in Python for 40 clients.'],
};
const tools = { label: 'Languages and tools', text: 'Python, SQL' };
const project = {
  heading: 'Oak',
  tagline: 'Study planner',
  right: 'C++, SQLite',
  bullets: ['Helped 80 students plan their revision.'],
};
const master = T.normalize({
  name: 'Alex Example',
  contact: [{ text: 'GitHub', href: 'https://github.com/example' }],
  sections: [
    { title: 'Experience', entryGap: 4, entries: [alpha, beta] },
    { title: 'Projects', entries: [project] },
    {
      title: 'Skills',
      lines: [tools, { label: 'Code', text: 'C++, SQL' }, { label: 'Interests', text: 'Walking, swimming' }],
    },
  ],
});
const alter = (edit) => {
  const copy = structuredClone(master);
  edit(copy.sections, copy);
  return copy;
};
const input = { profile, master, kit: {}, analysis: { keywords: ['Python', 'C#'] } };
const call = (reply, overrides = {}) => L.tailor(async () => ({ json: reply }), { ...input, ...overrides });

test('similar employer names and a shared title do not identify an entry', () => {
  const fake = { ...alpha, heading: 'Gamma Labs', bullets: ['Invented unrelated work.'] };
  const reply = alter(
    ([s]) => (s.entries = [fake, { ...beta, bullets: ['Created reports in Python for 40 clients.'] }]),
  );
  const result = L.enforceCv(master, reply);
  const [first, other] = result.cv.sections[0].entries;
  assert.equal(first.heading, 'Beta Labs');
  assert.equal(first.bullets[0], 'Created reports in Python for 40 clients.');
  assert.deepEqual(other, alpha);
  assert.ok(result.restored.some((s) => s.includes('Gamma Labs')));
});

test('repeated roles are paired by period even when returned out of order', () => {
  const earlier = { ...alpha, right: '2021', bullets: ['Produced reports.'] };
  const original = alter(([s]) => (s.entries = [earlier, alpha]));
  const changed = structuredClone(original);
  changed.sections[0].entries.reverse();
  const result = L.enforceCv(original, changed);
  assert.deepEqual(result.cv.sections[0].entries, [alpha, earlier]);
  assert.deepEqual(L.frozenDiffs(original, result.cv), []);
  assert.ok(L.frozenDiffs(original, master).length);
  const ambiguous = alter(([s]) => (s.entries = [{ ...alpha, right: '', bullets: ['Ambiguous.'] }]));
  assert.deepEqual(L.enforceCv(original, ambiguous).cv.sections[0].entries, [earlier, alpha]);
});

test('C# is never a reordering of C++, including in project technology lists', () => {
  const reply = alter(([, p, s]) => {
    p.entries[0].right = 'C#, SQLite';
    s.lines[1].text = 'SQL, C#';
  });
  assert.deepEqual(L.enforceCv(master, reply).cv, master);
  assert.ok(L.frozenDiffs(master, reply).length >= 2);
});

test('the model cannot rewrite prose lines, achievements or grades outside the editable bullets', () => {
  const original = alter(([e]) => {
    e.entries[0].text = 'Second class honours.';
    e.entries[0].tagline = 'Graduate trainee';
  });
  const reply = structuredClone(original);
  Object.assign(reply.sections[0].entries[0], { text: 'First class honours.', tagline: 'Managing director' });
  assert.deepEqual(L.enforceCv(original, reply).cv, original);
});

test('a story addition needs a free project slot and can never replace a job', () => {
  const story = 'Elm: a scheduling tool.';
  const fresh = { heading: 'Elm', bullets: ['Built a scheduling tool.'] };
  const mixed = alter(([s]) => (s.title = 'Experience and Projects'));
  const reply = structuredClone(mixed);
  reply.sections[0].entries = [fresh];
  assert.deepEqual(L.enforceCv(mixed, reply, { story }).cv, mixed);
  const extra = alter(([, s]) => s.entries.push(fresh));
  assert.deepEqual(L.enforceCv(master, extra, { story }).cv, master);
  const repeated = alter(([, s]) => (s.entries = [fresh, fresh]));
  const out = L.enforceCv(master, repeated, { story });
  assert.deepEqual(out.added, ['Elm']);
  assert.deepEqual(out.dropped, ['Oak']);
});

test('numbers, tools and units stay with the employer and the dates stay out of results', async () => {
  for (const changed of [
    'Reviewed 40 accounts using Python.',
    'Reviewed 12 accounts using Rust.',
    'Reviewed 2023 accounts.',
    'Saved 12 hours on reviews.',
  ]) {
    const reply = alter(([e]) => (e.entries[0].bullets = [changed]));
    const result = await call(reply);
    assert.match(result.check.errors.join(' '), /Alpha Labs/, changed);
    assert.deepEqual(result.cv.sections[0].entries[0], alpha);
  }
});

test('an unsupported story metric leaves the original project in place', async () => {
  const reply = alter(
    ([, p]) => (p.entries = [{ heading: 'Elm', bullets: ['Built a scheduling tool for 40 clients in Python.'] }]),
  );
  const result = await call(reply, {
    profile: {
      ...profile,
      story: { projects: 'Elm: a scheduling tool in Rust.\n\nSpruce: used by 40 clients in Python.' },
    },
  });
  assert.match(result.check.errors.join(' '), /Elm/);
  assert.deepEqual(result.cv.sections[1].entries, [project]);
  assert.deepEqual(result.fromStory, { added: [], dropped: [] });
});

test('an empty reply is retried, a failed retry cannot silently pass as an edited master', async () => {
  let calls = 0;
  const valid = alter(([e]) => (e.entries[0].bullets = ['Checked 12 accounts using SQL.']));
  const result = await L.tailor(async () => ({ json: ++calls === 1 ? { sections: [] } : valid }), input);
  assert.equal(calls, 2);
  assert.equal(result.cv.sections[0].entries[0].bullets[0], 'Checked 12 accounts using SQL.');
  await assert.rejects(call({ sections: [], changes: ['Bogus change'] }), /CV/);
});

test('a CV rebuilt from file text cannot silently promote a role or combine employer names', async () => {
  const cvText =
    [
      'Experience',
      'Alpha Labs, Analyst, 2023',
      alpha.bullets[0],
      'Beta Labs, Analyst, 2024',
      beta.bullets[0],
      'Skills',
      'Python, SQL',
    ].join('\n') +
    '\n' +
    'Experienced with reviews and analysis. '.repeat(10);
  for (const changed of [
    { ...alpha, subheading: 'Managing Director' },
    { ...alpha, heading: 'Alpha Beta Labs' },
    { ...alpha, right: '2024' },
    { ...alpha, bullets: ['Reviewed 40 accounts using Python.'] },
  ]) {
    const result = await call(
      { sections: [{ title: 'Experience', entries: [changed, beta] }] },
      { master: null, cvText },
    );
    assert.ok(result.check.errors.length, JSON.stringify(changed));
  }
});

test('invalid structured text is ignored and safe original content remains available', () => {
  const dirty = alter(([e]) => (e.entries[0].bullets = [{ text: 'new' }, false, null]));
  assert.deepEqual(L.enforceCv(master, dirty).cv, master);
  assert.deepEqual(T.parse(T.render(master)).cv, master);
});

test('a measured estimate, scale or elapsed time cannot be converted to a different metric', async () => {
  const m = alter(([e]) => (e.entries[0].bullets = ['Reviewed around 12 accounts in 6 minutes. Saved £5k.']));
  for (const next of [
    'Reviewed 12 accounts.',
    'Reviewed around 12 accounts in 6 months.',
    'Saved $5k.',
    'Saved £5m.',
  ]) {
    const reply = structuredClone(m);
    reply.sections[0].entries[0].bullets = [next];
    const result = await call(reply, { master: m });
    assert.match(result.check.errors.join(' '), /Alpha Labs/, next);
    assert.deepEqual(result.cv.sections[0].entries[0].bullets, m.sections[0].entries[0].bullets);
  }
  const valid = structuredClone(m);
  valid.sections[0].entries[0].bullets = ['Reviewed about 12 accounts in 6 mins. Saved £5 thousand.'];
  const result = await call(valid, { master: m });
  assert.deepEqual(result.check.errors, []);
});

test('a corrected attempt can cite evidence for this employer and returns only actual changes', async () => {
  const bad = alter(([e]) => (e.entries[0].bullets = ['Reviewed 40 accounts using Python.']));
  const fixed = alter(([e]) => (e.entries[0].bullets = ['Used SQL to review 12 accounts and automate 8 checks.']));
  fixed.changes = ['I became a director and added C#.'];
  const prompts = [];
  const result = await L.tailor(
    async (msgs) => {
      msgs = flat(msgs);
      prompts.push(msgs.at(-1).content);
      return { json: prompts.length === 1 ? bad : fixed };
    },
    {
      ...input,
      profile: {
        ...profile,
        experience: [{ company: 'Alpha Labs', title: 'Analyst', description: 'Automated 8 checks.' }],
      },
    },
  );
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /Alpha Labs/);
  assert.deepEqual(result.check.errors, []);
  assert.doesNotMatch(result.cv.changes.join(' '), /director|C#/);
  assert.match(result.cv.changes.join(' '), /Alpha Labs/);
  assert.match(result.cv.changes.join(' '), /8 checks/);
  assert.deepEqual(master.sections[0].entries[0], alpha);
});

test('reconstructed skills cannot add an arbitrary product, and a truncated CV needs review', async () => {
  const cvText =
    'Skills: Python, SQL, Excel\n' +
    'I reviewed source records and explained every discrepancy to colleagues. '.repeat(8);
  const reply = { sections: [{ title: 'Skills', lines: [{ label: 'Tools', text: 'SQL, Python, SomeNewTool' }] }] };
  const result = await call(reply, { master: null, cvText });
  assert.match(result.check.errors.join(' '), /SomeNewTool/);
  assert.ok(result.check.incomplete);
});

test('a repeated section or an extra frozen row is visible in the independent diff', () => {
  const invalid = alter(([, p, s]) => s.lines.push({ label: 'Degree', text: 'MBA' }));
  assert.ok(L.frozenDiffs(master, invalid).length);
  const extra = structuredClone(master);
  extra.sections.push(extra.sections[0]);
  assert.ok(L.frozenDiffs(master, extra).length);
});

test('degree distinctions cannot appear in an edited education bullet without evidence', async () => {
  const school = {
    heading: 'Example College',
    subheading: 'BSc Mathematics',
    right: '2024',
    bullets: ['Completed a research dissertation.'],
  };
  const original = alter(([s]) => Object.assign(s, { title: 'Education', entries: [school] }));
  const edited = structuredClone(original);
  edited.sections[0].entries[0].bullets = ['Graduated with First Class Honours.'];
  const out = await call(edited, { master: original });
  assert.match(out.check.errors.join(' '), /Example College/);
  assert.deepEqual(out.cv.sections[0].entries[0], school);
});

test('a work date in a file header cannot turn into a result', async () => {
  const cvText =
    'Experience\nAlpha Labs, Analyst, 2023\n' +
    alpha.bullets[0] +
    '\n' +
    'I reviewed regular reports for colleagues. '.repeat(12);
  const reply = {
    sections: [{ title: 'Experience', entries: [{ ...alpha, bullets: ['Reviewed 2023 accounts using SQL.'] }] }],
  };
  const out = await call(reply, { master: null, cvText });
  assert.match(out.check.errors.join(' '), /Alpha Labs/);
});

test('400 seeded partial replies preserve all 4,800 original role, period and result pairings', () => {
  const original = alter(([s]) => {
    s.entries = Array.from({ length: 12 }, (_, n) => ({
      heading: ['Example Consulting', 'Another Consulting', 'Other Consulting'][n % 3],
      subheading: 'Analyst',
      right: String(2024 - Math.floor(n / 3)),
      bullets: ['Reviewed ' + (n + 1) + ' accounts in SQL.'],
    }));
  });
  let seed = 3;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 400; i++) {
    const reply = structuredClone(original);
    const entries = reply.sections[0].entries;
    for (let n = entries.length - 1; n > 0; n--) {
      const idx = Math.floor(random() * (n + 1));
      [entries[n], entries[idx]] = [entries[idx], entries[n]];
    }
    for (const entry of entries) {
      if (random() < 0.25) entry.bullets = ['Reviewed 15 accounts in SQL.'];
      if (random() < 0.1) entry.right = 'unlabelled';
      if (random() < 0.15) entry.heading = 'New Consulting';
    }
    entries.splice(0, Math.floor(random() * 5));
    const { cv } = L.enforceCv(original, reply);
    assert.deepEqual(L.frozenDiffs(original, cv), [], 'frozen changes in draft ' + i);
    assert.equal(cv.sections[0].entries.length, 12);
    for (const e of cv.sections[0].entries) {
      const correct = original.sections[0].entries.find((m) => m.heading === e.heading && m.right === e.right);
      assert.deepEqual(e, correct, 'cross-claim in draft ' + i);
    }
  }
});
