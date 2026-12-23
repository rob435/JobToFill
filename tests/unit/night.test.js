'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./helpers.js');

const JTF = load();
const LIB = path.join(__dirname, '..', '..', 'extension', 'lib');
for (const f of ['jobpage', 'night']) require(path.join(LIB, `${f}.js`));
const { night, fields } = JTF;

const NOW = new Date(2026, 11, 3, 21, 30).getTime(); // a Thursday evening
const DAY = 86400000;
let n = 0;
const item = (x) => ({
  id: `i${++n}`,
  url: `https://jobs.example.com/jobs/${1000 + n}`,
  form: '',
  company: 'IMC',
  role: 'Software Engineer Intern',
  closes: '',
  tabId: n,
  addedBy: 'list',
  at: NOW - 1000 + n,
  updatedAt: NOW,
  state: 'waiting',
  code: '',
  line: '',
  about: '',
  left: [],
  leftCount: 0,
  facts: [],
  first: null,
  checks: 0,
  unseen: [],
  ...x,
});

test('night: an item is to be read and sent, needs you, or is under way', () => {
  for (const state of ['waiting', 'opening', 'writing', 'prepared', 'filling'])
    assert.equal(night.group(item({ state })), 'way', state);
  for (const state of ['opened', 'stopped', 'closed']) assert.equal(night.group(item({ state })), 'you', state);
  assert.equal(night.group(item({ state: 'ready', first: 0 })), 'send');
  assert.equal(night.group(item({ state: 'ready', first: null })), 'send', 'nothing is known to be wrong');
  assert.equal(night.group(item({ state: 'ready', first: 2 })), 'you', 'something on it looks wrong');
});

test('night: every code a run can end with has words of its own, and the buttons that answer it', () => {
  const say = (x) => {
    const it = item({ state: 'stopped', ...x });
    return [night.words(it), night.actions(it).map((a) => a.label)];
  };
  const left = { left: ['Expected graduation', 'Notice period', 'Salary'], leftCount: 3 };
  assert.deepEqual(say({ code: 'missing', ...left }), ['Still wants “Expected graduation” and 2 more', ['Open']]);
  assert.deepEqual(say({ code: 'missing', left: ['Notice period'], leftCount: 1 })[0], 'Still wants “Notice period”');
  assert.deepEqual(say({ code: 'missing', byHand: true, ...left })[0], 'Filled. 3 left for you');
  assert.deepEqual(
    say({ code: 'missing', byHand: true, left: ['Notice period'], leftCount: 1 })[0],
    'Filled. 1 left for you: “Notice period”',
  );
  assert.deepEqual(say({ code: 'signin' }), ['Sign in or create your account', ['Open']]);
  assert.deepEqual(say({ code: 'noform' })[0], 'Press the site’s own Apply button, then Apply for me');
  assert.deepEqual(say({ code: 'noform', about: 'list' })[0], 'It opened a list of jobs: open the job itself');
  assert.deepEqual(say({ code: 'noform', about: 'closed' })[0], 'Its page says this job is closed');
  assert.deepEqual(say({ code: 'captcha' }), ['Do the “I’m not a robot” check', ['Open']]);
  assert.deepEqual(say({ code: 'terms', about: '“I have read the privacy notice”' }), [
    'Tick “I have read the privacy notice”',
    ['Open'],
  ]);
  assert.deepEqual(say({ code: 'dialog', about: 'Are you sure?' })[0], 'The page is asking “Are you sure?”');
  assert.deepEqual(
    say({ code: 'errors', about: 'Enter a valid phone number' })[0],
    'The page says “Enter a valid phone number”',
  );
  assert.deepEqual(
    say({ code: 'errors', line: 'The page doesn’t move on after “Next”.' })[0],
    'The page doesn’t move on after “Next”.',
  );
  assert.deepEqual(say({ code: 'documents', about: 'JobToFill couldn’t tailor your CV.' }), [
    'JobToFill couldn’t tailor your CV.',
    ['Open'],
  ]);
  assert.deepEqual(say({ code: 'other', line: 'Stopped after 25 minutes: carry on yourself.' }), [
    'Stopped after 25 minutes: carry on yourself.',
    ['Open', 'Try again'],
  ]);
  for (const code of ['stopped', 'undone']) assert.deepEqual(say({ code }), ['You stopped it', ['Open', 'Try again']]);
  assert.deepEqual(say({ code: 'error', line: 'The AI is out of credit.' }), [
    'The AI is out of credit.',
    ['Open', 'Try again'],
  ]);
  assert.deepEqual(say({ state: 'closed', code: 'closed', tabId: null }), ['Its tab was closed', ['Open again']]);
  assert.deepEqual(say({ code: 'noload' }), ['The page didn’t load', ['Try again']]);
  assert.deepEqual(say({ code: 'held', tabId: null })[1], ['Get it ready']);
  // A code from a version to come, or none: never an empty line.
  assert.deepEqual(say({ code: 'whatever' })[0], 'Open it and look');
});

test('night: every way Apply for me ends says why in a word the list knows', () => {
  const source = fs.readFileSync(path.join(LIB, '..', 'background.js'), 'utf8');
  const run = source.slice(source.indexOf('async function pilotRun('), source.indexOf('async function otpFor('));
  const calls = [];
  for (const m of run.matchAll(/\bdone\(/g)) {
    let depth = 0;
    let quote = '';
    let end = m.index + 4;
    const args = [''];
    for (; end < run.length; end++) {
      const c = run[end];
      if (quote) {
        // (A template's own `${…}` holds quotes and commas, none of them this call's.)
        if (quote === '`' && c === '$' && run[end + 1] === '{') {
          let inner = 0;
          do {
            if (run[end] === '{') inner++;
            if (run[end] === '}') inner--;
            end++;
          } while (inner || run[end - 1] !== '}');
          end--;
          continue;
        }
        if (c === quote) quote = '';
      } else if (/['"`]/.test(c)) quote = c;
      else if (/[([{]/.test(c) && depth++ === 0) continue;
      else if (/[)\]}]/.test(c) && --depth === 0) break;
      else if (c === ',' && depth === 1) {
        args.push('');
        continue;
      }
      args[args.length - 1] += c;
    }
    if (args.length > 1) calls.push(args.map((a) => a.trim()));
  }
  assert.ok(calls.length > 20, `${calls.length} calls read`);
  const known = new Set([...Object.keys(night.WORDS), 'ready']);
  for (const args of calls) {
    const codes = [...String(args[3] || '').matchAll(/'(\w+)'/g)].map((m) => m[1]);
    assert.ok(codes.length, `no code: done(${args.slice(0, 2).join(', ').slice(0, 140)})`);
    for (const code of codes) assert.ok(known.has(code), `“${code}” has no words`);
  }
  for (const m of source.matchAll(/code: '(\w+)'/g)) assert.ok(known.has(m[1]), `“${m[1]}” has no words`);
});

const rows = (filled, empty = 0) => [
  ...Array.from({ length: filled }, (_, i) => ({ question: `Q${i}`, state: 'filled' })),
  ...Array.from({ length: empty }, (_, i) => ({ question: `E${i}`, state: 'empty' })),
];
const SHEET = { rows: rows(20), earlier: [{ rows: rows(14) }], final: true, progress: null, unread: 0 };
const RUN = {
  kind: 'auto',
  state: 'done',
  code: 'ready',
  filled: 34,
  final: true,
  left: [],
  lines: ['Ready to submit.'],
};
const CLEAR = { first: 0, busy: false, findings: [], unseen: [] };
const says = (run, sheet, look) => {
  const it = item(night.judge(run, sheet, look));
  return [night.group(it), night.words(it)];
};

test('night: ready is said only when the run got there, filled something that is still there, and nothing looks wrong', () => {
  assert.deepEqual(says(RUN, SHEET, CLEAR), ['send', '34 boxes filled, nothing looks wrong']);
  assert.deepEqual(says(RUN, SHEET, { ...CLEAR, findings: [{ level: 'check', title: 'x' }] }), [
    'send',
    'Ready, 1 thing worth checking',
  ]);
  assert.deepEqual(says(RUN, SHEET, { ...CLEAR, unseen: ['Step 1 wasn’t seen.'] }), [
    'send',
    '34 boxes filled, nothing looks wrong. Step 1 wasn’t seen.',
  ]);
  // Something looks wrong: it is yours, by the first thing found.
  const wrong = { ...CLEAR, first: 1, findings: [{ level: 'first', title: 'Names another employer: Optiver' }] };
  assert.deepEqual(says(RUN, SHEET, wrong), ['you', 'Names another employer: Optiver']);
  // Nobody has looked, or can't now: nothing is said to be right.
  for (const look of [null, { error: 'gone' }, { ...CLEAR, busy: true }])
    assert.deepEqual(says(RUN, SHEET, look), ['send', '34 boxes filled. Read it before you send it.']);
  // Each condition on its own.
  assert.equal(says({ ...RUN, code: 'missing', left: [{ question: 'Notice period' }] }, SHEET, CLEAR)[0], 'you');
  assert.deepEqual(says({ ...RUN, filled: 0 }, SHEET, CLEAR), [
    'you',
    'JobToFill filled nothing here: open it and look',
  ]);
  assert.deepEqual(says(RUN, { ...SHEET, rows: rows(2, 30), earlier: [] }, CLEAR), [
    'you',
    'What was filled in isn’t on the page any more',
  ]);
  for (const sheet of [null, { error: 'closed' }, { ...SHEET, busy: true }])
    assert.deepEqual(says(RUN, sheet, CLEAR), ['you', 'JobToFill couldn’t read the page again: open it and look']);
  assert.match(
    says(RUN, { ...SHEET, unread: 1 }, CLEAR)[1],
    /nothing looks wrong\. Part of the page couldn’t be read\.$/,
  );
});

test('night: a step filled by hand is that step, never the whole form', () => {
  const run = { ...RUN, kind: 'fill', filled: 12 };
  const sheet = { ...SHEET, final: false, progress: { step: 2, total: 5, label: 'Experience' } };
  assert.deepEqual(says(run, sheet, CLEAR), ['you', 'Step 2 of 5 is filled in: carry on to the next']);
  assert.deepEqual(says(run, { ...sheet, final: true }, CLEAR), ['send', '12 boxes filled, nothing looks wrong']);
  assert.deepEqual(says({ ...run, filled: 1 }, SHEET, CLEAR), ['send', '1 box filled, nothing looks wrong']);
});

test('night: what the list says of a tab you have been in since is what its form shows now', () => {
  const stopped = (x) => item({ state: 'stopped', code: 'missing', left: ['Notice period'], leftCount: 1, ...x });
  const row = (state) => ({ question: 'Notice period', state });
  assert.equal(night.since(stopped(), { rows: [row('empty')], progress: null }), null);
  assert.deepEqual(night.since(stopped(), { rows: [row('filled')], progress: null }), { code: 'answered' });
  // More was left than the list keeps: it can't tell that all of it is answered.
  assert.equal(night.since(stopped({ leftCount: 5 }), { rows: [row('filled')], progress: null }), null);
  assert.deepEqual(night.since(stopped({ step: 2 }), { rows: [], progress: { step: 4, total: 5 } }), {
    code: 'on',
    step: 4,
    total: 5,
  });
  assert.equal(night.words(stopped({ code: 'on', step: 4, total: 5 })), 'You went on yourself: it’s at step 4 of 5');
  const signin = stopped({ code: 'signin', left: [], leftCount: 0 });
  assert.equal(night.since(signin, { rows: [row('empty')], application: false }), null);
  assert.deepEqual(night.since(signin, { rows: [row('empty')], application: true }), { code: 'in' });
  // The page was loaded again: nothing of it is ready to send.
  const done = item({ state: 'ready', first: 0, filled: 20 });
  assert.equal(night.since(done, { rows: rows(20), earlier: [] }), null);
  assert.equal(night.since(done, { rows: rows(1, 19), earlier: [] }).code, 'gone');
  assert.equal(night.since(done, { rows: [], busy: true }), null, 'a fill is at work there');
});

test('night: what stands before a form is yours: a sign-in, the site’s own Apply, a check a sign-in waits for', () => {
  const prepared = item({ state: 'prepared', docs: 'both', tabId: 1 });
  assert.equal(night.group(prepared), 'way');
  assert.equal(night.nextToFill([prepared]), prepared);
  const posting = { ...prepared, apply: true };
  assert.equal(night.group(posting), 'you');
  assert.equal(night.words(posting), 'Letter and CV ready. Press the site’s own Apply button, then Apply for me');
  assert.equal(night.nextToFill([posting]), null, 'there is nothing to fill there yet');
  const away = { ...prepared, away: true };
  assert.equal(night.group(away), 'you');
  assert.equal(night.words(away), 'Its tab went on to another page');
  assert.deepEqual(
    night.actions(away).map((a) => a.label),
    ['Open again'],
  );
  assert.equal(night.nextToFill([away]), null);
  const login = { ...prepared, docs: 'failed', signin: true };
  assert.equal(night.group(login), 'you');
  assert.equal(night.words(login), 'Sign in or create your account');
  assert.equal(night.nextToFill([login]), login, 'tried in its turn: your login may be saved');
  const filling = item({ state: 'filling', started: true });
  assert.equal(night.group(filling), 'way');
  assert.equal(night.group({ ...filling, waits: 'signin' }), 'you');
  assert.equal(night.words({ ...filling, waits: 'signin' }), 'Sign in or create your account');
  const robot = 'Complete the “I’m not a robot” check: JobToFill then signs you in';
  assert.equal(night.words({ ...filling, waits: robot }), robot);
});

test('night: a form that wants only what your profile lacks names it, and says when it has it', () => {
  const why = 'your profile has nothing for it: add it in Settings, or type it in';
  const run = { code: 'missing', left: [{ question: 'Expected graduation', why }], problems: [] };
  const sheet = { rows: [{ question: 'Expected graduation', type: 'edu.end', state: 'empty' }] };
  const none = fields.createProfile('Ada');
  const facts = night.facts(run, sheet, none, why);
  assert.deepEqual(facts, [{ type: 'edu.end', name: 'Expected graduation' }]);
  const it = item({ state: 'stopped', code: 'missing', facts, left: ['Expected graduation'], leftCount: 1 });
  assert.equal(night.words(it), 'Your profile has no expected graduation');
  assert.deepEqual(
    night.actions(it).map((a) => a.label),
    ['Add it', 'Try again'],
  );
  assert.equal(night.words({ ...it, has: true }), 'Your profile has it now');
  assert.deepEqual(night.actions({ ...it, has: true })[0], { id: 'again', label: 'Try again', primary: true });
  // No AI to ask, or one that had nothing to go on: the profile hasn't got it all the same.
  const noai = { ...run, left: [{ ...run.left[0], why: 'yours to answer: no AI answers questions here' }] };
  assert.deepEqual(night.facts(noai, sheet, none, why), facts);
  const written = { rows: [{ ...sheet.rows[0], type: 'coverLetter' }] };
  assert.deepEqual(night.facts(noai, written, none, why), [], 'only what a profile holds as a plain fact');
  // Anything else left with it, or a box nobody knows the kind of: it is said as what the form still wants.
  const other = { question: 'Why us?', why: 'the AI couldn’t answer it from your profile and CV' };
  assert.deepEqual(night.facts({ ...run, left: [...run.left, other] }, sheet, none, why), []);
  assert.deepEqual(night.facts(run, { rows: [] }, none, why), []);
  // The type the run's own check gave does as well as the form's row.
  assert.equal(night.facts({ ...run, problems: sheet.rows }, { rows: [] }, none, why).length, 1);
  // It has one: what is missing is another entry's, so nothing is said to be missing from the profile.
  const ada = { ...none, education: [{ ...fields.blankEducation(), school: 'UCL', endDate: '2028-06' }] };
  assert.equal(night.holds(ada, 'edu.end'), true);
  assert.deepEqual(night.facts(run, sheet, ada, why), []);
  assert.equal(
    night.factWords([{ type: 'edu.end' }, { type: 'phone' }, { type: 'nationality' }]),
    'Your profile has no expected graduation, no phone number and 1 more thing it asks for',
  );
  assert.equal(
    night.factWords([{ type: 'edu.end' }, { type: 'phone' }]),
    'Your profile has no expected graduation and no phone number',
  );
  assert.equal(
    night.factWords([{ type: 'job.internshipLength', name: 'How long would you like to intern for?' }]),
    'Your profile has nothing for “How long would you like to intern for?”',
  );
});

test('night: the nearest closing date comes first, then the oldest', () => {
  const list = [
    item({ id: 'old', at: 1 }),
    item({ id: 'past', at: 2, closes: '2026-12-01' }),
    item({ id: 'later', at: 3, closes: '2026-12-20' }),
    item({ id: 'soon', at: 4, closes: '2026-12-04' }),
    item({ id: 'log', at: 5, appId: 'a1' }),
  ];
  assert.deepEqual(
    night.order(list, { a1: '2026-12-05' }, NOW).map((x) => x.id),
    ['soon', 'log', 'later', 'old', 'past'],
  );
  assert.equal(night.closing('2026-12-03', NOW), 'closes today');
  assert.equal(night.closing('2026-12-04', NOW), 'closes tomorrow');
  assert.equal(night.closing('2026-12-09T23:59:00Z', NOW), 'closes in 6 days');
  assert.equal(night.closing('2026-12-02', NOW), 'closed yesterday');
  assert.equal(night.closing('2027-01-15', NOW), '', 'too far off to say');
  assert.equal(night.closing('', NOW), '');
});

test('night: pages are opened three at a time, one of a site at a time, with two seconds between', () => {
  const at = (host, x) => item({ form: `https://${host}/jobs/${++n}`, ...x });
  const list = [at('a.com'), at('a.com'), at('b.com'), at('c.com'), at('d.com')];
  const ids = (items, hosts, now = NOW) => night.nextToOpen(items, hosts, now).map((x) => night.hostOf(x.form));
  assert.deepEqual(ids(list), ['a.com', 'b.com', 'c.com']);
  assert.deepEqual(ids(list, ['b.com']), ['a.com', 'c.com', 'd.com'], 'another tab is loading a page of b.com');
  assert.deepEqual(ids([at('a.com', { state: 'opening' }), ...list]), ['b.com', 'c.com']);
  assert.deepEqual(ids([at('a.com', { state: 'writing', loadedAt: NOW - 1500 }), ...list]), [
    'b.com',
    'c.com',
    'd.com',
  ]);
  assert.deepEqual(ids([at('a.com', { state: 'writing', loadedAt: NOW - 2000 }), ...list])[0], 'a.com');
  // Twenty got ready and not sent: the rest wait for you, and say so.
  const many = Array.from({ length: 19 }, () => at('x.com', { state: 'prepared', loadedAt: 0 }));
  assert.equal(ids([...many, ...list]).length, 1);
  many.push(at('y.com', { state: 'stopped', code: 'missing' }));
  assert.deepEqual(ids([...many, ...list]), []);
  assert.equal(night.isFull(many), true);
  assert.equal(night.words(list[0], { full: true }), 'Waiting: 20 are ready for you already');
  assert.equal(night.words(list[0]), 'Waiting its turn');
  // Those filled by hand, closed, or that opened to nothing take no place.
  const none = [{ state: 'closed' }, { state: 'opened', addedBy: 'run' }, { state: 'stopped', code: 'noload' }];
  assert.equal(night.ahead(none.map((x) => at('z.com', x))), 0);
});

test('night: the next to fill is one got ready, in a tab, and not begun', () => {
  const a = item({ state: 'prepared', tabId: 7, closes: '2026-12-30' });
  const b = item({ state: 'prepared', tabId: 8, closes: '2026-12-04' });
  const now = new Date(2026, 11, 3).getTime();
  assert.ok(now);
  assert.equal(night.nextToFill([{ ...a, started: true }, { ...b, tabId: null }, item({ state: 'writing' })]), null);
  assert.equal(night.nextToFill([{ ...a, started: true }, b]), b);
});

test('night: one application is one item, however it is asked for again', () => {
  const posting = 'https://job-boards.greenhouse.io/imc/jobs/4412345';
  const one = item({
    url: posting,
    form: posting,
    key: '["gh","imc","4412345"]',
    appId: 'app1',
    tabId: 5,
    state: 'opened',
  });
  const list = [one, item({})];
  assert.equal(night.find(list, { url: `${posting}?gh_src=trackr` }), one);
  assert.equal(night.find(list, { url: 'https://boards.greenhouse.io/imc/jobs/4412345' }), one, 'its other address');
  assert.equal(night.find(list, { key: one.key, url: 'https://imc.com/careers/swe' }), one);
  assert.equal(night.find(list, { appId: 'app1', url: 'https://sso.example.com/' }), one);
  assert.equal(night.find(list, { tabId: 5, url: 'https://apply.example.com/form' }), one, 'its tab, at no other job');
  assert.equal(night.find(list, { tabId: 5, url: 'https://job-boards.greenhouse.io/imc/jobs/9999999' }), null);
  assert.equal(night.find(list, { url: 'https://job-boards.greenhouse.io/drw/jobs/4412345' }), null, 'DRW’s 4412345');
  assert.equal(night.sameJob('https://acme.com/careers/', 'https://acme.com/careers/#apply'), true);
  assert.equal(night.sameJob('https://acme.com/jobs/', 'https://globex.com/jobs/'), false);
  const next = night.add(list, item({ url: posting, closes: '2026-12-09', at: NOW }));
  assert.equal(next.length, 2);
  assert.deepEqual([next[0].id, next[0].at, next[0].closes], [one.id, one.at, '2026-12-09']);
});

test('night: the list keeps forty, closed ones giving way first, and nothing for longer than three days', () => {
  const list = Array.from({ length: 40 }, (_, i) =>
    item({ state: i === 7 ? 'opened' : i === 20 ? 'closed' : 'prepared', updatedAt: NOW - i }),
  );
  const first = night.add(list, item({}));
  assert.equal(first.length, 40);
  assert.ok(!first.some((x) => x.state === 'closed'));
  const second = night.add(first, item({}));
  assert.ok(!second.some((x) => x.state === 'opened'));
  assert.equal(night.add(second, item({})), null, 'every one is still at work: nothing is dropped for it');
  const kept = night.current(
    [item({ id: 'new' }), item({ id: 'late', updatedAt: NOW - 3 * DAY }), item({ id: 'sent', appId: 'a' })],
    NOW,
    (x) => x.appId === 'a',
  );
  assert.deepEqual(
    kept.map((x) => x.id),
    ['new'],
  );
});

test('night: while it is got ready an item says where it is', () => {
  const say = (x) => night.words(item(x));
  assert.equal(say({ state: 'opening' }), 'Opening its page…');
  assert.equal(say({ state: 'writing' }), 'Writing its cover letter and CV…');
  assert.equal(say({ state: 'writing', queued: true }), 'Its cover letter and CV are next in the queue');
  assert.equal(say({ state: 'prepared', docs: 'both' }), 'Letter and CV ready. It fills when you open it.');
  for (const docs of ['letter', 'cv', 'failed', 'noai', 'own'])
    assert.match(say({ state: 'prepared', docs }), /[Ii]t fills when you open it/);
  assert.equal(say({ state: 'filling', step: 2, total: 5 }), 'Filling it in… (step 2 of 5)');
  assert.equal(say({ state: 'opened', filled: 12 }), '12 boxes filled. Open it to see what’s left.');
  assert.deepEqual(night.actions(item({ state: 'writing' })), []);
  assert.deepEqual(night.actions(item({ state: 'prepared' }))[0].label, 'Open');
  assert.deepEqual(night.actions(item({ state: 'prepared', tabId: null }))[0].label, 'Open again');
});
