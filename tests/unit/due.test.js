'use strict';
// The one thing of all your applications that can't wait, in the words Applications says it in (lib/due.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');
load();
for (const f of ['jobpage', 'tracker', 'again', 'due']) require(`../../extension/lib/${f}.js`);
const { due } = globalThis.JTF;

const HOUR = 3600e3;
const NOW = new Date(2026, 11, 23, 10, 0).getTime(); // a Wednesday
const at = (day, h = 0, m = 0) => new Date(2026, 11, day, h, m).getTime();
let n = 0;
/** An application of the log, sent, with these events and dates. */
const app = (company, more = {}) => ({
  id: `a${++n}`,
  date: at(1),
  updatedAt: at(1),
  filled: 20,
  company,
  role: 'Operations Analyst',
  url: `https://careers.${company.toLowerCase().replace(/\W/g, '')}.example/jobs/r-${1000 + n}`,
  events: [{ kind: 'sent', at: at(1), messageId: `page:${n}` }],
  ...more,
});
const waiting = (company, closes, more) => app(company, { events: [], closes, ...more });
const dated = (company, kind, when, more = {}) => {
  const a = app(company);
  const id = `m${n}`;
  a.events.push({ kind, detail: more.detail || '', at: at(20), messageId: id });
  a.dates = [{ id, kind, by: 'email', set: at(20), at: when, ...more }];
  return a;
};
const says = (...apps) => (due.pressing(apps, NOW) || {}).text;

test('a test, an interview or an offer due within the day is said, the soonest first', () => {
  const coding = dated('Acme Capital', 'test', at(23, 23, 59), { detail: 'coding' });
  const call = dated('Globex', 'interview', at(24, 9, 0));
  const offer = dated('Initech', 'offer', at(24, 9, 30));
  assert.equal(says(coding), 'Do the coding test: due today 23:59 (Acme Capital)');
  assert.equal(says(call), 'Interview tomorrow 09:00 (Globex)');
  assert.equal(says(offer), 'Reply to the offer: by tomorrow 09:30 (Initech)');
  assert.deepEqual(due.pressing([offer, call, coding], NOW), {
    app: coding,
    what: 'test',
    due: at(23, 23, 59),
    text: 'Do the coding test: due today 23:59 (Acme Capital)',
  });
  assert.equal(
    says(dated('Acme Capital', 'interview', NOW + HOUR * 1.5)),
    'Interview at 11:30, in 1 hour (Acme Capital)',
  );
});

test('…an email whose dates you must choose from too', () => {
  const a = dated('Acme Capital', 'interview', 0, {
    ask: [
      { at: at(23, 14, 0), quote: 'today at 2pm' },
      { at: at(29, 14, 0), quote: 'or on the 29th' },
    ],
  });
  const r = due.pressing([a], NOW);
  assert.equal(r.what, 'ask');
  assert.equal(r.text, 'Two dates in the email: which is it? (Acme Capital)');
});

test('else an application never sent whose form closes today or tomorrow', () => {
  const [today, tomorrow] = [waiting('Acme Capital', '2026-12-23'), waiting('Globex', '2026-12-24')];
  assert.equal(says(tomorrow), 'Send it: closes tomorrow (Globex)');
  assert.deepEqual(due.pressing([tomorrow, today], NOW), {
    app: today,
    what: 'send',
    due: new Date(2026, 11, 23, 23, 59, 59, 999).getTime(),
    text: 'Send it: closes today (Acme Capital)',
  });
  const call = dated('Initech', 'interview', at(24, 9, 0));
  assert.equal(says(today, call), 'Interview tomorrow 09:00 (Initech)', 'what an employer waits for comes first');
  // Your own day for it, with its hour; and the shortlist's, which the log doesn't hold.
  const yours = waiting('Acme Capital', '2027-02-01', {
    dates: [{ id: 'you:1', kind: 'close', by: 'you', at: at(23, 17, 0), set: at(20) }],
  });
  assert.equal(says(yours), 'Send it: closes today 17:00 (Acme Capital)');
  const listed = waiting('Globex', '');
  assert.equal(says(listed), undefined);
  assert.equal(due.pressing([listed], NOW, { [listed.id]: '2026-12-24' }).text, 'Send it: closes tomorrow (Globex)');
});

test('nothing is said of what can wait, has gone, was done, was put away or was sent already', () => {
  const url = 'https://careers.acme.example/jobs/r-77';
  const quiet = {
    'two days off': [dated('Acme', 'test', at(25, 11, 0))],
    'closes in three days': [waiting('Acme', '2026-12-26')],
    'closed yesterday': [waiting('Acme', '2026-12-22')],
    'no day known': [waiting('Acme', ''), app('Globex')],
    'a test with no date': [app('Acme', { events: [{ kind: 'test', at: at(22), messageId: 'm' }] })],
    'a test done': [dated('Acme', 'test', at(23, 23, 59), { done: at(22) })],
    'turned down': [app('Acme', { closes: '2026-12-23', events: [{ kind: 'rejected', at: at(20), messageId: 'm' }] })],
    'put away': [waiting('Acme', '2026-12-23', { old: { at: at(20) } })],
    'a box or two filled by a passing press': [waiting('Acme', '2026-12-23', { filled: 1 })],
    'opened again after it was sent': [
      app('Acme', { url }),
      waiting('Acme', '2026-12-23', { url, updatedAt: at(22), date: at(22) }),
    ],
    'an empty log': [],
  };
  for (const [what, apps] of Object.entries(quiet)) assert.equal(due.pressing(apps, NOW), null, what);
  assert.equal(due.pressing(null, NOW), null);
});

test('an employer the log can’t name is its site’s, and nothing is said twice for one with neither', () => {
  const a = waiting('', '2026-12-23', { url: 'https://apply.initech.example/form', host: 'apply.initech.example' });
  assert.match(says(a), /^Send it: closes today \(Initech\)$/);
  assert.equal(says({ ...a, url: '', host: '', title: '' }), 'Send it: closes today');
});
