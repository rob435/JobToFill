'use strict';
// What is said before an application is begun (lib/before.js): the one thing said, by what is known; the words and the
// buttons; and that an answer holds. (On a real page, from every way of starting: tests/e2e/before.test.mjs.)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { load } = require('./helpers.js');

const JTF = load();
const LIB = path.join(__dirname, '..', '..', 'extension', 'lib');
for (const f of ['jobpage', 'tracker', 'again', 'signin', 'employer', 'advert', 'desk', 'before', 'tab-jobs'])
  require(path.join(LIB, `${f}.js`));
const { before, tracker } = JTF;

const DAY = 86400e3;
const NOW = Date.parse('2026-12-23T12:00:00Z');
const ago = (days) => NOW - days * DAY;
/** An application of the log: filled `days` ago, and sent then unless `sent` is false. */
const app = (id, days, { sent = true, ...more } = {}) =>
  tracker.settle({
    id,
    date: ago(days),
    updatedAt: ago(days),
    url: `https://acme.com/jobs/${id}`,
    company: 'Acme',
    role: 'Operations Analyst',
    filled: 12,
    stage: 'filled',
    events: sent ? [{ kind: 'sent', at: ago(days) }] : [],
    ...more,
  });
const hit = (a, sure = 'sure') => ({ app: a, sure, state: tracker.standing(a), at: tracker.sentAt(a) || a.updatedAt });
const said = (f, way, opts) => {
  const q = before.pick(f, way, { now: NOW, ...opts });
  return q && { ...q, buttons: before.actionsOf({ ...q, way, copy: true }).map((b) => b.label) };
};

test('before: an application sent stops every way of starting, with its day and how it stands', () => {
  for (const way of ['fill', 'quick', 'auto', 'letter', 'night', 'answer']) {
    const q = said({ hit: hit(app('a', 20)) }, way);
    assert.equal(q.stop, true, way);
    assert.equal(q.text, 'You applied to this on 3 December. Status: Applied.');
  }
  assert.deepEqual(said({ hit: hit(app('a', 20)) }, 'fill').buttons, [
    'See what I sent',
    'Fill it anyway',
    'It’s a different role',
  ]);
  assert.equal(said({ hit: hit(app('a', 20)) }, 'letter').buttons[1], 'Write it anyway');
});

test('before: matched by name alone, it says which job it means', () => {
  assert.equal(
    said({ hit: hit(app('a', 20), 'likely') }).text,
    'You applied for Operations Analyst at Acme on 3 December, and this looks like the same job. Status: Applied.',
  );
  assert.equal(said({ hit: hit(app('a', 20), 'maybe') }), null, 'half a match says nothing');
});

test('before: days as they are said', () => {
  assert.equal(before.dayWords(NOW - 3600e3, NOW), 'today');
  assert.equal(before.dayWords(ago(1), NOW), 'yesterday');
  assert.equal(before.dayWords(ago(400), NOW), 'on 18 November 2025');
});

test('before: filled and never marked as sent is asked about once it has been left', () => {
  const left = app('a', 20, { sent: false });
  const q = said({ hit: hit(left) });
  assert.deepEqual([q.kind, q.text], ['filled', 'You filled this in on 3 December. Did you send it?']);
  assert.deepEqual(q.buttons, ['I sent it', 'Carry on']);
  assert.equal(said({ hit: hit(app('a', 0.1, { sent: false })) }), null, 'filled this morning, in another tab');
  // A sign-in page filled is logged at its job's address: no application begun, nor is a box or two.
  const few = (more) => said({ hit: hit(app('a', 20, { sent: false, ...more })) });
  assert.equal(few({ filled: 2 }), null);
  assert.equal(few({ filled: 5, ats: 'workday' }), null, 'its sign-in or Create Account');
  assert.equal(few({ filled: 9, ats: 'workday' }).kind, 'filled');
  assert.equal(few({ filled: 5, ats: 'lever' }).kind, 'filled', 'a short form that asks for no account');
});

test('before: Submit pressed with no confirmation seen is asked about at once', () => {
  const pressed = app('a', 20, { sent: false, filled: 2, pressed: { at: ago(19.9), host: 'acme.com' } });
  const q = said({ hit: { ...hit(pressed), at: pressed.pressed.at } });
  assert.deepEqual(
    [q.kind, q.text],
    ['pressed', 'You pressed Submit on this on 3 December, but JobToFill didn’t see it go through. Did it?'],
  );
  assert.deepEqual(q.buttons, ['I sent it', 'Carry on']);
  // The site's own word answers it: “You have applied” is what it saw go through.
  const before = { quote: 'You applied for this job on 3 December 2026' };
  assert.deepEqual(said({ hit: hit(pressed), said: { before } }).buttons, ['Add it to Applications', 'Fill it anyway']);
});

test('before: turned down is said, and stops nothing', () => {
  const no = app('a', 60, {
    events: [
      { kind: 'sent', at: ago(60) },
      { kind: 'rejected', at: ago(5) },
    ],
  });
  const q = said({ hit: hit(no) }, 'auto');
  assert.deepEqual([q.kind, q.stop, q.buttons], ['past', false, []]);
  assert.match(q.text, /turned you down/);
  // On a site that takes no second go it is a question all the same.
  const said2 = said({ hit: hit(no), said: { before: { quote: 'You have already applied for this job.' } } }, 'auto');
  assert.deepEqual(
    [said2.kind, said2.stop, said2.text],
    ['sent', true, 'You applied to this on 24 October. Status: Rejected at the CV screen.'],
  );
});

test('before: a job of the same name under another number, and a closing day gone by, are only said', () => {
  const twin = { ...hit(app('a', 20), 'maybe'), why: 'twin', other: 'R57170' };
  const q = said({ hit: twin }, 'quick');
  assert.deepEqual(
    [q.stop, q.text],
    [
      false,
      'You applied for a job of this name on 3 December, under another number (R57170). It may be the same one put up again.',
    ],
  );
  const never = { ...hit(app('a', 20, { sent: false }), 'maybe'), why: 'twin', other: '' };
  assert.equal(said({ hit: never }), null, 'never sent');
  const late = said({ said: { past: '2026-11-29' } }, 'auto');
  assert.deepEqual([late.stop, late.text], [false, 'Its closing date, 29 November, has gone by.']);
});

test('before: the worst first, and one thing at a time', () => {
  const f = {
    hit: hit(app('a', 20)),
    said: { before: { quote: 'You have already applied.' }, closed: { quote: 'No longer accepting applications' } },
    fit: [{ quote: 'You must graduate in 2028.', yours: 'your profile says you graduate in 2027' }],
  };
  assert.equal(said(f, 'quick').kind, 'sent');
  assert.equal(said({ ...f, hit: null }, 'quick').kind, 'page');
  const closed = said({ ...f, hit: null, said: { closed: f.said.closed } }, 'quick');
  assert.deepEqual(
    [closed.kind, closed.text, closed.buttons],
    ['closed', 'This job is closed: the page says “No longer accepting applications”.', ['Write it anyway']],
  );
  const unfit = said({ fit: f.fit }, 'quick');
  assert.deepEqual(
    [unfit.text, unfit.buttons],
    [
      'The advert says “You must graduate in 2028”, and your profile says you graduate in 2027.',
      ['Carry on', 'Fix my profile'],
    ],
  );
  // A plain fill costs nothing: what doesn't fit is a line, and a closed page has no form.
  assert.equal(said({ said: { closed: f.said.closed } }, 'fill'), null);
  assert.equal(said({ fit: f.fit }, 'fill').stop, false);
});

test('before: an employer that takes one application a year', () => {
  const quote = 'You may only apply to one programme per recruitment cycle.';
  const spent = [{ app: app('a', 20), at: ago(20), role: 'Summer Analyst', state: 'sent' }];
  assert.equal(
    said({ limit: { n: 1, quote }, spent }).text,
    'The advert says: “You may only apply to one programme per recruitment cycle”. You applied there for Summer Analyst on 3 December.',
  );
  assert.equal(said({ limit: { n: 3, quote }, spent }), null, 'three allowed, one spent');
  assert.equal(said({ limit: { n: 1, quote }, spent: [] }), null);
  // Its careers page's rule, which the advert leaves out.
  assert.match(
    said({ limit: { n: 1, quote, company: 'Barclays' }, spent }).text,
    /^Barclays’ careers page says: “You may/,
  );
  const q = said({
    wait: {
      quote: 'You must wait six months.',
      company: 'EY',
      country: 'GB',
      until: Date.parse('2027-05-02T12:00:00Z'),
    },
    turned: { at: ago(51) },
  });
  assert.equal(
    q.text,
    'EY turned you down on 2 November. EY’s UK careers page says: “You must wait six months”. That is until about 2 May 2027.',
  );
  assert.deepEqual(q.buttons, ['See what I sent', 'Fill it anyway']);
});

test('before: what was answered is never asked again', () => {
  const f = { hit: hit(app('a', 20)) };
  assert.equal(said(f, 'fill', { passed: ['sent'] }), null);
  const here = { url: 'https://acme.com/jobs/a?step=1', jobId: '', company: 'Acme', role: 'Operations Analyst' };
  const a = app('a', 20);
  assert.equal(before.earlier([a], here, NOW, { asking: true }).app.id, 'a');
  assert.equal(before.earlier([{ ...a, passed: ['sent'] }], here, NOW, { asking: true }), null);
  assert.equal(before.earlier([{ ...a, passed: ['sent'] }], here, NOW, {}).app.id, 'a', 'still known');
  // “It's a different role”: of that page and that title, for good.
  assert.equal(before.earlier([{ ...a, unlike: before.namesOf(here) }], here, NOW, {}), null);
  // Gone ahead with, and sent: that second one is news again.
  const second = app('b', 2, { again: 'a' });
  assert.equal(before.earlier([second, { ...a, passed: ['sent'] }], here, NOW, { asking: true }).app.id, 'b');
});

/* ------------------------------------------------------------- a tab's question */

/**
 * The gate over a made-up browser with this log. `open(page, says, tab)`: a tab shows a page ({ url, company, role,
 * location }) that says this of itself; → { ask(way), answer(what), view() }.
 */
function gate(log) {
  const mem = {};
  const tabs = {};
  const profile = { ...JTF.fields.createProfile('Ada'), id: 'p1' };
  const none = { addListener() {} };
  const b = before.create({
    api: { tabs: { get: async (id) => tabs[id], onUpdated: none, onRemoved: none }, storage: { onChanged: none } },
    store: {
      getActive: async () => ({ profile, all: { profiles: { p1: profile } } }),
      getHistory: async () => log,
      getPast: async () => [],
      updateHistory: async (fn) => (log = await fn(log)),
    },
    area: () => ({
      get: async (k) => (k in mem ? { [k]: structuredClone(mem[k]) } : {}),
      set: async (o) => void Object.assign(mem, structuredClone(o)),
      remove: async (ks) => [].concat(ks).forEach((k) => delete mem[k]),
    }),
    mine: async () => [],
    here: async (id) => tabs[id].page,
    pageSays: async (id) => ({ before: null, closed: null, past: '', text: '', ...tabs[id].says }),
    docsFor: async () => null,
    showToast: async () => {},
  });
  const open = (page, says = {}, id = Object.keys(tabs).length + 1) => {
    const ats = JTF.jobpage.ats(page.url);
    const named = { ats: ats.name || '', jobId: ats.jobId || '', atsCompany: ats.company || '', location: 'London' };
    const follows = JTF.tabJobs.isFollowUp({ url: page.url, title: page.role, ats });
    tabs[id] = { id, url: page.url, title: '', says, page: { ...named, profileId: 'p1', title: '', follows, ...page } };
    return {
      id,
      ask: async (way = 'fill') => {
        const r = await b.ask(id, way);
        return r && (r.ask ? [r.ask.kind, r.ask.text] : [r.line]);
      },
      answer: (what) => b.answer(id, `before-${what}`),
      view: async () => ((await b.view(id)) || {}).kind || '',
      went: () => b.went(id, tabs[id].url),
    };
  };
  return { open, log: () => log };
}
/** An application of a log the gate reads: sent `days` ago with a real clock. */
const was = (company, role, url, { days = 20, ...more } = {}) => {
  const at = Date.now() - days * DAY;
  return app(company, 0, {
    ...{ url, company, role, location: 'London', profileId: 'p1', date: at, updatedAt: at },
    events: more.sent === false ? [] : [{ kind: 'sent', at }],
    ...more,
  });
};

test('before: a question left on one employer’s page is no other’s in the same tab, nor is its answer', async () => {
  const { open } = gate([was('Acme', 'Graduate Engineer', 'https://apply.acme.com/')]);
  const page = { url: 'https://apply.acme.com/', company: 'Acme', role: 'Graduate Engineer' };
  const next = { url: 'https://www.zenith.example/careers/scheme/apply', company: 'Zenith', role: 'Law Scheme 2027' };
  const tab = open(page);
  assert.equal((await tab.ask())[0], 'sent');
  assert.equal(await tab.view(), 'sent', 'kept until it is answered');
  assert.equal(await open(next, {}, tab.id).view(), '');
  await open(page, {}, tab.id).answer('anyway');
  assert.deepEqual((await open(next, {}, tab.id).went()).passed, []);
});

test('before: a rule for students counts what a student sent there, never a Saturday job', async () => {
  const intern = {
    url: 'https://barclays.wd3.myworkdayjobs.com/x/job/London/Technology-Summer-Internship-2027_JR-0000012345/apply',
    company: 'Barclays',
    role: 'Technology Summer Internship 2027',
  };
  const other = (role) => was('Barclays', role, 'https://barclays.wd3.myworkdayjobs.com/x/job/York/a_JR-0000099999');
  assert.equal(
    await gate([other('Customer Service Advisor')])
      .open(intern)
      .ask(),
    null,
  );
  assert.equal(
    (
      await gate([other('Risk Spring Insight Programme')])
        .open(intern)
        .ask()
    )[0],
    'limit',
  );
  // …nor of a job that isn't theirs: “Programme Manager”, “Customer Insights Analyst”.
  for (const role of ['Programme Manager', 'Java Spring Developer', 'Customer Insights Analyst'])
    assert.equal(
      await gate([other('Risk Summer Internship')])
        .open({ ...intern, role })
        .ask(),
      null,
      role,
    );
});

test('before: “Fill it anyway” is not followed by the employer’s rule about that very application', async () => {
  const url = 'https://barclays.wd3.myworkdayjobs.com/x/job/London/Technology-Summer-Internship-2027_JR-0000012345';
  const role = 'Technology Summer Internship 2027';
  const { open } = gate([was('Barclays', role, url)]);
  const tab = open({ url, company: 'Barclays', role });
  assert.equal((await tab.ask())[0], 'sent');
  await tab.answer('anyway');
  assert.equal(await tab.ask(), null);
});

test('before: a rule is said once for each application that counts, not again on the form a tab further on', async () => {
  const text = 'You can only apply to one vacancy per intake year.';
  const at = (n) => `https://acme.wd3.myworkdayjobs.com/x/job/London/a_R${n}`;
  const page = { url: at(2222222), company: 'Acme', role: 'Risk Summer Analyst' };
  const { open } = gate([was('Acme', 'Trading Summer Analyst', at(1111111))]);
  const posting = open(page, { text });
  assert.equal((await posting.ask('letter'))[0], 'limit');
  await posting.answer('anyway');
  assert.equal(await open({ ...page, url: `${page.url}/apply` }, { text }).ask(), null);
});

test('before: a wait before applying again is for those they turned down', async () => {
  // Monzo's: said to someone whose first application is still being read, it would be wrong.
  const text = 'If you’ve recently applied and have been unsuccessful, please wait 6 months before applying again.';
  const at = (n) => `https://job-boards.greenhouse.io/acme/jobs/${n}`;
  const page = { url: at(7000002), company: 'Acme', role: 'Backend Engineering Intern' };
  const first = (more) => gate([was('Acme', 'Data Science Intern', at(7000001), more)]).open(page, { text });
  assert.equal(await first().ask('letter'), null);
  const no = {
    events: [
      { kind: 'sent', at: Date.now() - 20 * DAY },
      { kind: 'rejected', at: Date.now() - DAY },
    ],
  };
  assert.equal(((await first({ ...no, stage: 'rejected' }).ask('letter')) || [])[0], 'limit');
});

test('before: “It’s a different role” holds for its next steps, whatever they are headed', async () => {
  const { open } = gate([was('Acme', 'Operations Analyst', 'https://acme.example/one')]);
  const page = { url: 'https://apply.acme.com/start', company: 'Acme', role: 'Operations Analyst' };
  const tab = open(page);
  assert.equal((await tab.ask())[0], 'sent');
  await tab.answer('other');
  const step = open({ ...page, url: 'https://apply.acme.com/two', role: 'Operations Analyst (London)' }, {}, tab.id);
  assert.equal(await step.ask(), null);
});

test('before: “Did you send it?” is not said again once you carry on', async () => {
  const url = 'https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-944455566677';
  const { open } = gate([was('Acme', 'Operations Analyst', url, { sent: false })]);
  const page = { url, company: 'Acme', role: 'Operations Analyst' };
  const tab = open(page);
  assert.equal((await tab.ask())[0], 'filled');
  await tab.answer('carry');
  assert.equal(await tab.view(), '');
  assert.equal(await open(page).view(), '', 'nor in another tab');
});

test('before: one address for several jobs: what the page is headed tells them apart', async () => {
  const asks = async (from, role, to, now) =>
    ((await gate([was('Acme', role, from, { days: 60 })])
      .open({ url: to, company: 'Acme', role: now })
      .ask()) || [])[0];
  const scheme = 'https://www.acme.com/careers/vacation-scheme/'; // (a law firm's winter one, then its spring one)
  assert.equal(await asks(scheme, 'Winter Vacation Scheme 2026', scheme, 'Spring Vacation Scheme 2027'), undefined);
  assert.equal(await asks(scheme, 'Spring Vacation Scheme 2027', scheme, 'Spring Vacation Scheme 2027'), 'sent');
  assert.equal(await asks(scheme, 'Spring Vacation Scheme 2027', scheme, 'Tell us about yourself'), 'sent', 'a step');
  // A campaign's number, in the address of each of its jobs.
  const at = (name) => `https://careers.acme.com/campaign/477124/${name}`;
  assert.equal(await asks(at('civil'), 'Graduate Civil Engineer', at('data'), 'Graduate Data Analyst'), undefined);
  assert.equal(await asks(at('civil'), 'Graduate Civil Engineer', at('civil'), 'Graduate Civil Engineer'), 'sent');
  // What a recruiter asks of you next, at the job's own number.
  const job = 'https://careers.acme.com/jobs/112233';
  assert.equal(
    await asks(`${job}/apply`, 'Software Intern', `${job}/questions`, 'Internship Questionnaire'),
    undefined,
  );
});

test('before: a surveyor’s application is no survey about one', async () => {
  const url = 'https://apply.acme.com/start';
  const { open } = gate([was('Acme', 'Graduate Quantity Surveyor', url)]);
  assert.equal((await open({ url, company: 'Acme', role: 'Graduate Quantity Surveyor' }).ask())[0], 'sent');
  assert.equal(await open({ url, company: 'Acme', role: 'Candidate Survey' }).ask(), null);
});

test('before: an address all of an employer’s jobs share says nothing of which one it is', async () => {
  // HSBC's portal: only the names match, so it says which job it means…
  const url = 'https://apply.careers.hsbc.com/';
  const { open } = gate([was('HSBC', 'Global Banking Internship', url)]);
  const first = open({ url, company: 'HSBC', role: 'Global Banking Internship 2027' });
  assert.match(
    (await first.ask())[1],
    /^You applied for Global Banking Internship at HSBC \(London\) on .* looks like/,
  );
  // …and “It’s a different role” is about this one, not about whatever is there next.
  await first.answer('other');
  assert.equal(await open({ url, company: 'HSBC', role: 'Global Banking Internship 2027' }).ask(), null);
  assert.equal((await open({ url, company: 'HSBC', role: 'Global Banking Internship' }).ask())[0], 'sent');
});
