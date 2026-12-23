'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, installChrome } = require('./helpers');
const T = require('../../extension/lib/tracker.js');
const nylas = require('../../extension/lib/nylas.js');

const DAY = 86400000;
const NOW = Date.UTC(2026, 10, 20, 12);
const JS = [{ name: 'Jane Street Recruiting', email: 'recruiting@janestreet.com' }];

/** What classify() makes of an email from Jane Street: its kind only. */
const kind = (subject, text, from = JS) => T.classify({ from, subject, text }).kind;

/* -------------------------------------------------------------- classify */

test('tracker: confirmations, tests, interviews, offers and rejections, in the employers’ own words', () => {
  const cases = [
    // Received.
    [
      'Thank you for applying to Jane Street',
      'Hi Ada, Thank you for applying for the Software Engineer Intern position. Our team will review your application and be in touch. If your application is successful, you may be invited to complete an online assessment.',
      'received',
    ],
    [
      'Application received',
      'We have received your application and will be in touch. Unsuccessful candidates will be notified by email.',
      'received',
    ],
    [
      'Your Goldman Sachs application',
      'Thank you for your application. Our recruitment process includes online assessments, a video interview and a superday.',
      'received',
    ],
    // Tests.
    [
      'Online assessment',
      'We would like to invite you to complete our online assessment. Please complete it within 5 days.',
      'test',
    ],
    ['Reminder: complete your HackerRank test', 'Your test link expires in 2 days.', 'test'],
    [
      'Your assessment link',
      'Unfortunately the link has expired. Please complete your assessment with this new link: https://x',
      'test',
    ],
    [
      'Video interview',
      'Congratulations! You have been invited to complete a HireVue video interview. Please complete it by Friday.',
      'test',
    ],
    ['Citadel: your video interview', 'Citadel would like you to complete an OnDemand video interview.', 'test'],
    [
      'Invitation: Codility test from Citadel',
      'Citadel has invited you to take a Codility test. You have 7 days to start it.',
      'test',
    ],
    [
      'Lloyds Banking Group - Next steps',
      'Congratulations, you have been successful at the application stage and are invited to complete the Lloyds Banking Group online assessments. Please complete them by 20 November.',
      'test',
    ],
    [
      'Action required: Arctic Shores assessment',
      'Please play the Arctic Shores game-based assessment by Sunday.',
      'test',
    ],
    [
      'Thank you for completing your HireVue interview',
      'We have received your responses and will be in touch.',
      'test',
    ],
    // Interviews.
    [
      'Interview invitation',
      'We were impressed by your application and would like to invite you to a first-round interview with our team. Please let us know your availability.',
      'interview',
    ],
    [
      'Assessment centre',
      'We are pleased to offer you the opportunity to attend our assessment centre on 12 March.',
      'interview',
    ],
    [
      'Your application to Lloyds',
      'Thank you for completing the online assessment. We are pleased to let you know you have progressed to the next stage.',
      'interview',
    ],
    ['Superday', 'You have been invited to our Superday on 3 December.', 'interview'],
    [
      'Interview availability',
      'Could you share your availability for a 30-minute call with the hiring manager next week?',
      'interview',
    ],
    ['Schedule your interview', 'Please use the link below to book an interview slot with our team.', 'interview'],
    // Offers.
    ['Offer', 'We are delighted to offer you a place on our 2027 Summer Internship Programme.', 'offer'],
    ['Your offer', 'Congratulations! Please find attached your offer letter for the Summer Analyst position.', 'offer'],
    // Rejections, even when they mention the interview before.
    [
      'Your application',
      'Dear Ada, Thank you for your interest in Jane Street. Unfortunately, after careful consideration, we will not be moving forward with your application at this time, but if we have suitable roles we will be in touch.',
      'rejected',
    ],
    [
      'Next steps',
      'Thank you for your interview last week. Unfortunately we have decided to pursue other candidates whose experience more closely matches.',
      'rejected',
    ],
    ['Re: speculative', 'We regret to inform you that the position has been filled.', 'rejected'],
    [
      'Your application status',
      'We have reviewed your application and regret that we are unable to offer you a place on this occasion.',
      'rejected',
    ],
    [
      'Application update',
      'We wanted to let you know that we will not be progressing your application to the next stage.',
      'rejected',
    ],
    // Not news.
    ['New jobs for you', 'Jobs you may be interested in: Software Engineer at Jane Street.', null],
    ['Update', 'If you are not successful, we will let you know.', null],
    ['Weekly newsletter from Jane Street', 'Read our latest blog posts. Unsubscribe.', null],
    ['Your job alert: Software Engineer', '5 new jobs match your search.', null],
    ['Your application has been withdrawn', 'You withdrew your application.', null],
  ];
  for (const [subject, text, want] of cases) assert.equal(kind(subject, text), want, `${subject}: ${text}`);
});

test('tracker: the quote is the sentence that says it, and a test says what kind', () => {
  const r = T.classify({
    from: [{ name: 'HireVue', email: 'noreply@hirevue.com' }],
    subject: 'Your interview with Lloyds',
    text: 'Hi Ada,\nCongratulations! Lloyds Banking Group invites you to complete a video interview on HireVue by 22 November.\nGood luck.',
  });
  assert.deepEqual(r, {
    kind: 'test',
    detail: 'video',
    quote: 'Lloyds Banking Group invites you to complete a video interview on HireVue by 22 November.',
  });
  assert.equal(
    T.classify({ subject: 'Your coding challenge', text: 'Please take the HackerRank coding challenge within 7 days.' })
      .detail,
    'coding',
  );
  assert.equal(
    T.classify({ subject: 'Superday', text: 'We would like to invite you to our Superday.' }).detail,
    'assessment centre',
  );
});

test('tracker: an email’s body as text, without the thread it quotes', () => {
  const html =
    '<html><head><style>p{}</style></head><body><p>Dear Ada,</p><p>Unfortunately we won&rsquo;t be progressing&nbsp;your application.</p>' +
    '<div>On Tue, 3 Nov 2026 at 09:12, Ada &lt;ada@example.org&gt; wrote:</div><blockquote>Thank you for the interview</blockquote></body></html>';
  const text = T.plainText(html);
  assert.equal(text, 'Dear Ada,\nUnfortunately we won’t be progressing your application.');
  assert.equal(kind('Re: your application', text), 'rejected');
  // A line broken in the source is no line of the email, unless it is laid out by them.
  assert.equal(
    T.plainText('<p>Please complete the test by\n   4 December.</p>\n<p>Good luck</p>'),
    'Please complete the test by 4 December.\nGood luck',
  );
  assert.equal(T.plainText('<pre>Date: 4 December\nTime: 14:00</pre>'), 'Date: 4 December\nTime: 14:00');
});

test('tracker: an interview’s date being set or moved is an interview, a recorded one’s closing is a test', () => {
  for (const said of [
    'Your interview for Acme is scheduled for Tuesday, December 8, 2026 at 2:00 PM GMT.',
    'Your interview is confirmed for Tuesday 8 December at 14:00.',
    'Your first-round interview has been moved to Thursday 10 December.',
    'Your interview will take place on 8 December.',
  ])
    assert.equal(kind('Hello', said), 'interview', said);
  assert.equal(kind('Hello', 'Your HireVue interview is scheduled to close on Friday. Please complete it.'), 'test');
  assert.equal(
    kind('Hello', 'Your interview was on Monday, and unfortunately we will not be progressing.'),
    'rejected',
  );
});

/* ----------------------------------------------------------------- match */

const APPS = [
  {
    id: 'js',
    date: NOW - 20 * DAY,
    url: 'https://job-boards.greenhouse.io/janestreet/jobs/123/apply',
    company: 'Jane Street Capital',
    role: 'Software Engineer Intern',
  },
  {
    id: 'lloyds',
    date: NOW - 20 * DAY,
    url: 'https://lloyds.wd3.myworkday.com/en-US/lloyds/job/London/Graduate_R1/apply',
    company: 'Lloyds Banking Group',
    role: 'Technology Graduate Programme',
  },
  {
    id: 'gs1',
    date: NOW - 20 * DAY,
    url: 'https://hdpc.fa.us2.oraclecloud.com/x',
    company: 'Goldman Sachs',
    role: 'Summer Analyst, Engineering',
  },
  {
    id: 'gs2',
    date: NOW - 18 * DAY,
    url: 'https://hdpc.fa.us2.oraclecloud.com/y',
    company: 'Goldman Sachs',
    role: 'Summer Analyst, Global Markets',
  },
  // Logged before the employer and role were kept: they come from the page's title.
  {
    id: 'citadel',
    date: NOW - 60 * DAY,
    url: 'https://boards.greenhouse.io/citadel/jobs/9',
    title: 'Job Application for Quant Intern at Citadel',
  },
  {
    id: 'man',
    date: NOW - 20 * DAY,
    url: 'https://www.man.com/careers/apply',
    company: 'Man Group',
    role: 'Quant Intern',
  },
  { id: 'optiver', date: NOW + 5 * DAY, company: 'Optiver', role: 'Trader Intern' },
];
const match = (from, subject, text) => T.match({ from, subject, text, at: NOW }, APPS);

test('tracker: an email goes on the application its sender, subject or words name', () => {
  // Greenhouse sends for the firm: its name is the sender's.
  assert.equal(
    match([{ name: 'Jane Street', email: 'no-reply@us.greenhouse-mail.io' }], 'Thank you for applying', 'Hi').id,
    'js',
  );
  // Workday writes from the tenant's own address.
  assert.equal(match([{ name: '', email: 'lloydsbankinggroup@myworkday.com' }], 'Your application', 'Hi').id, 'lloyds');
  // HackerRank names the employer only in its words.
  assert.equal(
    match(
      [{ name: 'HackerRank', email: 'support@hackerrankforwork.com' }],
      'Invitation to test',
      'Citadel has invited you to take a test.',
    ).id,
    'citadel',
  );
  // Man Group's own domain, though "Man" alone is every man on the web.
  assert.equal(match([{ name: 'Careers', email: 'careers@man.com' }], 'Your application', 'hi').id, 'man');
  assert.equal(match([{ name: 'Some Guy', email: 'x@y.com' }], 'Hello man', 'the man said'), null);
  // A short name, in the capitals it is written with; an everyday word never on its capitals alone.
  const short = [
    { id: 'imc', date: NOW - DAY, company: 'IMC', role: 'SWE Intern' },
    { id: 'pwc', date: NOW - DAY, company: 'PwC', role: 'Analyst' },
    { id: 'ubs', date: NOW - DAY, company: 'Ubs', role: 'Analyst' },
    { id: 'next', date: NOW - DAY, company: 'Next', role: 'Analyst' },
  ];
  const rank = [{ name: 'HackerRank', email: 'support@hackerrankforwork.com' }];
  const at = (subject, text) => (T.match({ from: rank, subject, text, at: NOW }, short) || {}).id;
  assert.equal(at('IMC: coding test invitation', 'Hi Ada, …'), 'imc');
  assert.equal(at('Invitation to test', 'PwC has invited you to take a test.'), 'pwc');
  assert.equal(at('Invitation to test', 'UBS has invited you to take a test.'), 'ubs');
  assert.equal(at('WHAT HAPPENS NEXT', 'Claims, simcity, next steps'), undefined);
  // Applied to after the email arrived: not this one.
  assert.equal(match([{ name: 'Optiver', email: 'x@optiver.com' }], 'Interview', ''), null);
});

test('tracker: two applications at one firm are told apart by the role, never by taking the first', () => {
  const gs = [{ name: 'Goldman Sachs Recruiting', email: 'gs@gs.com' }];
  const either = match(gs, 'Update on your application', 'Unfortunately…');
  assert.deepEqual(either.ambiguous, ['gs1', 'gs2']);
  assert.match(either.why, /^the log has 2 applications to Goldman Sachs and it/, 'neither is known to have been sent');
  assert.equal(match(gs, 'Update on your Summer Analyst, Global Markets application', 'Unfortunately…').id, 'gs2');
});

test('tracker: news only a sent application can have goes to the one that was sent', () => {
  const acme = [{ name: 'Acme Recruiting', email: 'jobs@acme.com' }];
  const at = (id, days, sent, more) => ({
    id,
    date: NOW - days * DAY,
    updatedAt: NOW - days * DAY,
    url: `https://careers.acme.com/jobs/${id}`,
    company: 'Acme',
    role: `Analyst ${id}`,
    events: sent ? [{ at: NOW - days * DAY, kind: 'sent' }] : [],
    ...more,
  });
  const put = (apps, subject, text = '') => T.match({ from: acme, subject, text, at: NOW }, apps);
  const [sent, filled] = [at('one', 9, true), at('two', 1, false)];
  const TEST = ['Online assessment', 'We would like to invite you to complete our online assessment within 5 days.'];
  const NO = ['Your application', 'Unfortunately, we will not be taking your application further.'];
  for (const mail of [TEST, NO])
    assert.deepEqual(put([filled, sent], ...mail), {
      id: 'one',
      why: 'Acme named in its sender, and the only one you sent',
    });
  // The first word that the second went too, perhaps.
  const thanks = put([filled, sent], 'Thank you for applying', 'We have received your application.');
  assert.deepEqual(thanks.ambiguous.sort(), ['one', 'two']);
  assert.match(thanks.why, /^the log has 2 applications to Acme and /);
  // Two sent: which, nobody knows, and that is what is said.
  const both = put([at('two', 1, true), sent], ...TEST);
  assert.match(both.why, /^you applied to Acme 2 times and /);
  // Sent once the email had come.
  assert.ok(put([at('two', -2, true), at('one', 9, false), at('three', 8, false)], ...TEST).ambiguous);
  // Two goes at one job: the later.
  const again = { ...at('two', 1, true), role: 'Analyst one', again: 'one' };
  assert.deepEqual(put([sent, again], ...TEST), {
    id: 'two',
    why: 'Acme named in its sender, and the last one you sent',
  });
  // One you pressed Submit on may well have gone: a rejection isn't put on the other for want of its confirmation.
  const pressed = { ...filled, pressed: { at: NOW - DAY, host: 'careers.acme.com' } };
  assert.deepEqual(put([pressed, sent], ...NO).ambiguous.sort(), ['one', 'two']);
  assert.equal(put([pressed, at('three', 8, false)], ...TEST).id, 'two');
  assert.equal(put([sent, { ...pressed, again: 'one' }], ...TEST).id, 'two', 'the later go');
  // The role it names still comes first.
  assert.ok(put([filled, sent], 'Online assessment: Analyst two', TEST[1]).id !== 'one');
  // Whichever of two goes at one job had its name on its page.
  const next = { ...filled, again: 'one' };
  assert.equal(put([next, { ...sent, role: 'My Information' }], 'Your Analyst two application', NO[1]).id, 'one');
  const grads = { ...filled, role: 'Software Engineer - 2027 Grads' };
  assert.equal(put([grads, sent], 'Online assessment', `For ${grads.role}. ${TEST[1]}`).id, 'two', 'its year in it');
});

test('tracker: the day it was sent stays, whatever is filled since', () => {
  const day = (n) => NOW - (20 - n) * DAY;
  const app = { id: 'a', date: day(0), updatedAt: day(6), company: 'Acme', url: 'https://careers.acme.com/jobs/1' };
  const mail = { ...app, events: [{ at: day(6.1), kind: 'received', messageId: 'm' }] };
  const hand = { ...app, manual: { stage: 'applied', at: day(6.1) } };
  for (const sent of [mail, hand]) {
    assert.equal(T.sentAt(sent), day(6));
    let now = sent;
    for (const n of [12, 20]) now = T.mergeApps(now, { ...app, id: `f${n}`, date: day(n), updatedAt: day(n) });
    assert.deepEqual([now.updatedAt, T.sentAt(now)], [day(20), day(6)]);
  }
  // The page's own word for it is the day, and nothing is made up for one never sent.
  const page = { ...app, events: [{ at: day(3), kind: 'sent' }] };
  assert.equal(T.sentAt(T.mergeApps(page, { ...app, id: 'b', date: day(9), updatedAt: day(9) })), day(3));
  const never = T.mergeApps(app, { ...app, id: 'b', date: day(9), updatedAt: day(9) });
  assert.deepEqual([T.sentAt(never), 'sentOn' in never], [0, false]);
});

test('tracker: a role that starts as a step’s heading does is still a role', () => {
  for (const [role, key] of [
    [
      'Information & Digital Technology (IDT) - Shell Graduate Programme 2027',
      'information and digital technology idt shell graduate programme 2027',
    ],
    ['Information Technology - 12 Month Placement Scheme', 'information technology 12 month placement scheme'],
    ['Work Experience 2027', 'work experience 2027'],
    ['Education Technology Paralegal', 'education technology paralegal'],
    ['Application Support Analyst', 'application support analyst'],
  ])
    assert.equal(T.roleKey(role), key);
  for (const step of [
    'My Information',
    'My Information - Summer Analyst',
    'Application Form - Graduate Scheme',
    'Work Experience',
    'Review | Summer Analyst',
    'Voluntary Disclosures',
    'Step 2 of 5',
  ])
    assert.equal(T.roleKey(step), '', step);
});

test('tracker: the names an employer goes by', () => {
  assert.ok(T.knownAs('JP Morgan Asset Management').includes('JPMC'));
  assert.ok(T.knownAs('PricewaterhouseCoopers LLP').includes('PwC'));
  assert.deepEqual(T.knownAs('Acme'), []);
  // Sister firms hire each for itself.
  assert.deepEqual(T.knownAs('Credit Suisse'), []);
  assert.ok(T.knownAs('Credit Suisse', { group: true }).includes('UBS'));
});

test('tracker: the role and the employer from a page’s title alone, whichever comes first', () => {
  const read = (title, company) => {
    const e = T.employerOf({ title, company });
    return [e.role, e.company];
  };
  for (const [title, role, company] of [
    ['Data Engineer | Acme Capital careers', 'Data Engineer', 'Acme Capital'],
    ['Operations Analyst (R-1234) | Acme Capital Careers', 'Operations Analyst (R-1234)', 'Acme Capital'],
    ['Off-Cycle Analyst - Harrow Capital', 'Off-Cycle Analyst', 'Harrow Capital'],
    ['Graduate Trading Analyst - Harrow Capital', 'Graduate Trading Analyst', 'Harrow Capital'],
    ['Apply: Operations Analyst | Acme Capital', 'Operations Analyst', 'Acme Capital'],
    ['Operations Intern 2027 - Acme Capital - Application Questions', 'Operations Intern 2027', 'Acme Capital'],
    // As before: the employer first, and two that both read as a role.
    ['Palantir - Software Engineer', 'Software Engineer', 'Palantir'],
    ['Acme Capital careers | Data Engineer', 'Data Engineer', 'Acme Capital careers'],
    ['Internship - Buy-out Fund of Funds (Paris or London)', 'Buy-out Fund of Funds (Paris or London)', 'Internship'],
    ['Job Application for Software Engineer Intern at Jane Street', 'Software Engineer Intern', 'Jane Street'],
  ])
    assert.deepEqual(read(title), [role, company], title);
  // The employer known, its name is no role.
  assert.deepEqual(read('Markets 2027 | Jane Street', 'Jane Street'), ['Markets 2027', 'Jane Street']);
  assert.deepEqual(read('Shell Assessed Internship Programme 2027 | Shell Careers', 'Shell'), [
    'Shell Assessed Internship Programme 2027',
    'Shell',
  ]);
  assert.deepEqual(read('Shell - Assessed Internship 2027', 'Shell'), ['Assessed Internship 2027', 'Shell']);
});

test('tracker: who an application is with, from what was logged', () => {
  assert.deepEqual(T.employerOf(APPS[4]), {
    company: 'Citadel',
    role: 'Quant Intern',
    slug: 'citadel',
    forms: ['citadel'],
    caps: [],
    domains: [],
  });
  const lloyds = T.employerOf(APPS[1]);
  assert.equal(lloyds.slug, 'lloyds');
  assert.deepEqual(lloyds.forms, ['lloyds banking group', 'lloyds banking', 'lloyds']);
  assert.deepEqual(
    T.employerOf({ url: 'https://jobs.lever.co/palantir/abc', title: 'Palantir - Software Engineer' }).company,
    'Palantir',
  );
  assert.deepEqual(T.employerOf({ url: 'https://careers.janestreet.com/apply' }).domains, ['janestreet.com']);
});

test('tracker: worth reading in full: recruiting systems, employers applied to, an application’s words; never your own', () => {
  assert.equal(T.worth({ from: [{ email: 'no-reply@greenhouse.io', name: 'Acme' }], subject: 'hi' }, APPS), true);
  assert.equal(T.worth({ from: [{ email: 'news@citadel.com', name: 'Citadel' }], subject: 'hello' }, APPS), true);
  assert.equal(
    T.worth({ from: [{ email: 'x@acme.com', name: 'Acme' }], subject: 'Your interview on Tuesday' }, APPS),
    true,
  );
  assert.equal(
    T.worth({ from: [{ email: 'x@facebookmail.com', name: 'Facebook' }], subject: 'A new friend' }, APPS),
    false,
  );
  const mine = { from: [{ email: 'ada@example.org' }], subject: 'Re: your application' };
  assert.equal(T.worth(mine, APPS, { me: 'ada@example.org' }), false);
});

test('tracker: a later step of the same application is the same entry', () => {
  const first = {
    url: 'https://lloyds.wd3.myworkday.com/x/apply/step1',
    host: 'lloyds.wd3.myworkday.com',
    jobId: 'R1',
    company: 'Lloyds',
    role: 'Graduate',
    date: NOW - DAY,
    updatedAt: NOW - DAY,
  };
  assert.equal(
    T.sameApplication(
      first,
      { url: 'https://lloyds.wd3.myworkday.com/x/apply/step3', host: 'lloyds.wd3.myworkday.com', jobId: 'R1' },
      NOW,
    ),
    true,
  );
  assert.equal(
    T.sameApplication(first, { url: 'https://other', host: 'x', company: 'Lloyds', role: 'Graduate' }, NOW),
    true,
  );
  // Never sent, it is the same one for as long as it can be seen; sent, a fill three weeks later is next season's.
  const later = { url: 'https://other', host: 'x', company: 'Lloyds', role: 'Graduate' };
  assert.equal(T.sameApplication(first, later, NOW + 20 * DAY), true);
  assert.equal(T.sameApplication(T.setStage(first, 'applied', NOW), later, NOW + 20 * DAY), false);
  assert.equal(
    T.sameApplication(first, { url: 'https://other', host: 'x', company: 'Lloyds', role: 'Summer intern' }, NOW),
    false,
  );
});

/* ---------------------------------------------------------------- stages */

const ev = (kind, days, extra = {}) => ({
  kind,
  at: NOW - days * DAY,
  messageId: `${kind}-${days}`,
  subject: kind,
  ...extra,
});

test('tracker: never backwards, a rejection keeps how far it got, an email counts once', () => {
  let a = { id: 'a', date: NOW - 30 * DAY };
  a = T.advance(a, ev('test', 20));
  a = T.advance(a, ev('received', 25)); // older and less: changes nothing
  assert.equal(a.stage, 'test');
  a = T.advance(a, ev('interview', 10));
  a = T.advance(a, ev('received', 5)); // a late "Thank you for applying"
  assert.equal(a.stage, 'interview');
  a = T.advance(a, ev('rejected', 2));
  assert.deepEqual([a.stage, a.reached, a.stageAt], ['rejected', 'interview', NOW - 2 * DAY]);
  const again = T.advance(a, ev('rejected', 2));
  assert.equal(again.events.length, a.events.length);
  // Read in any order, the same answer: a rejection read before the invitation it followed.
  let b = { id: 'b', date: NOW - 30 * DAY };
  b = T.advance(b, ev('rejected', 2));
  b = T.advance(b, ev('interview', 10));
  assert.deepEqual([b.stage, b.reached], ['rejected', 'interview']);
});

test('tracker: a stage set by hand wins over the emails before it, and later ones still move it on', () => {
  let a = T.advance({ id: 'a', date: NOW - 30 * DAY }, ev('interview', 10));
  a = T.setStage(a, 'applied', NOW - 5 * DAY); // the "interview" was a webinar invitation
  assert.equal(a.stage, 'applied');
  assert.equal(a.manual.stage, 'applied');
  a = T.advance(a, ev('test', 3));
  assert.equal(a.stage, 'test');
  a = T.setStage(a, 'withdrawn', NOW - 2 * DAY);
  a = T.advance(a, ev('rejected', 1));
  assert.deepEqual([a.stage, a.reached], ['withdrawn', 'test']);
  a = T.setStage(a, null);
  assert.equal(a.stage, 'rejected');
  // An offer after a rejection stands.
  const o = T.advance(T.advance({ id: 'o', date: NOW - 30 * DAY }, ev('rejected', 5)), ev('offer', 1));
  assert.equal(o.stage, 'offer');
});

/* --------------------------------------------------------- funnel, cuts */

/** n applications that ended as `events` say, filled 60 days ago. */
const apps = (n, ...events) =>
  Array.from({ length: n }, (_, i) =>
    events.reduce((a, [k, d, extra]) => T.advance(a, ev(k, d, { messageId: `${k}-${d}-${i}`, ...extra })), {
      id: `${events.map((e) => e[0]).join('-')}-${i}`,
      date: NOW - 60 * DAY,
    }),
  );

test('tracker: the funnel counts how far each got, and the rejections at each stage', () => {
  const list = [
    ...apps(6, ['rejected', 40]),
    ...apps(3, ['test', 50], ['rejected', 40]),
    ...apps(2, ['test', 50], ['interview', 30], ['rejected', 20]),
    ...apps(1, ['test', 50], ['interview', 30], ['offer', 10]),
    ...apps(2, ['received', 59]),
  ];
  const f = T.funnel(list, NOW);
  assert.deepEqual(
    f.stages.map((s) => [s.stage, s.count, s.movedOn]),
    [
      // A test, an interview or an offer means it was sent: they count as applied too.
      ['filled', 14, 8],
      ['applied', 8, 6],
      ['test', 6, 3],
      ['interview', 3, 1],
      ['offer', 1, 0],
    ],
  );
  assert.deepEqual(f.rejected, { screen: 6, test: 3, interview: 2, total: 11 });
  assert.equal(f.offers, 1);
  // Two that heard nothing since the confirmation two months ago: likely silent rejections.
  assert.equal(f.silent, 2);
});

test('tracker: where you’re being cut, once there are enough outcomes', () => {
  assert.match(T.diagnose(apps(3, ['rejected', 5]), NOW)[0].text, /^Too few outcomes yet .*: 3 so far/);
  const cv = T.diagnose([...apps(14, ['rejected', 40]), ...apps(4, ['test', 50], ['rejected', 40])], NOW);
  assert.match(cv[0].text, /^14 of 18 rejections came before any test or interview: your CV is the first thing to fix/);
  const tests = T.diagnose(
    [
      ...apps(4, ['test', 50, { detail: 'video' }], ['rejected', 40]),
      ...apps(2, ['test', 50, { detail: 'coding' }], ['rejected', 40]),
      ...apps(3, ['test', 50], ['interview', 30]),
    ],
    NOW,
  );
  assert.equal(tests[0].tone, 'warn');
  assert.match(
    tests[0].text,
    /^6 of 9 firms that sent you a test didn’t take you further \(4 after video interviews, 2 after coding tests\)/,
  );
  const interviews = T.diagnose(apps(5, ['interview', 30], ['rejected', 20]), NOW);
  assert.match(interviews[0].text, /^5 of 5 interviews ended in a rejection/);
  // No reply for a month is said apart, never as a rejection.
  const silent = T.diagnose([...apps(5, ['rejected', 40]), ...apps(3, ['received', 59])], NOW);
  assert.match(
    silent[silent.length - 1].text,
    /^3 applications have had no reply for 30 days or more: likely silent rejections/,
  );
});

/* ------------------------------------------- one application, one entry */

// What names the job in an address: the background always has both.
load();
require('../../extension/lib/jobpage.js');
const GH = 'https://job-boards.greenhouse.io/acme/jobs/4412345';
const entry = (over = {}) => ({
  id: 'a',
  url: GH,
  host: 'job-boards.greenhouse.io',
  title: 'Job Application for Data Engineer at Acme',
  company: 'Acme',
  role: 'Data Engineer',
  ats: 'greenhouse',
  atsCompany: 'acme',
  jobId: '4412345',
  filled: 12,
  stage: 'filled',
  date: NOW - 2 * DAY,
  updatedAt: NOW - 2 * DAY,
  profileId: 'p1',
  ...over,
});
const same = (a, b, opts) => T.sameApplication(entry(a), entry({ id: 'b', ...b }), NOW, opts);

test('tracker: the same application again: a refill, the posting’s address, the form’s, another way of writing it', () => {
  assert.equal(same({}, { url: `${GH}#app`, title: 'x' }), true);
  const own = { url: 'https://acme.com/careers/data-engineer?gh_jid=4412345', host: 'acme.com', ats: '', jobId: '' };
  assert.equal(same({}, { ...own, atsCompany: '' }), true, 'the employer’s page of the same Greenhouse job');
  const workable = { url: 'https://apply.workable.com/acme/j/AB12CD34EF/apply/', host: 'apply.workable.com' };
  const elsewhere = { ...workable, ats: 'workable', atsCompany: 'acme', jobId: 'AB12CD34EF' };
  const bare = { url: 'https://acme.com/jobs/data-engineer', host: 'acme.com', ats: '', atsCompany: '', jobId: '' };
  assert.equal(same(bare, { ...elsewhere, company: 'Acme Ltd', role: 'Data Engineer (R-10223)' }), true);
});

test('tracker: another job, employer, profile or season is another entry', () => {
  const other = { url: GH.replace('4412345', '4412399'), jobId: '4412399' };
  assert.equal(same({}, other), false, 'the same title in another city');
  assert.equal(same({}, { ...other, role: 'Data Analyst' }), false);
  assert.equal(same({}, { profileId: 'p2' }), false);
  const own = { url: 'https://acme.com/a', host: 'acme.com', ats: '', atsCompany: '', jobId: '' };
  assert.equal(same(own, { ...own, url: 'https://initech.com/a', host: 'initech.com', company: 'Initech' }), false);
  // Two employers' Google Forms are both on docs.google.com.
  const form = (id, title) => ({
    url: `https://docs.google.com/forms/d/e/${id}/viewform`,
    host: 'docs.google.com',
    title,
    company: '',
    role: '',
    ats: '',
    atsCompany: '',
    jobId: '',
  });
  assert.equal(same(form('1FAx', 'Acme internship'), form('1FAy', 'Initech internship')), false);
  // Rejected in the spring, and filled again now: a new application.
  const ended = { events: [{ kind: 'rejected', at: NOW - 40 * DAY, messageId: 'm' }], stage: 'rejected' };
  assert.equal(same({ ...ended, updatedAt: NOW - 60 * DAY, date: NOW - 60 * DAY }, {}), false);
});

test('tracker: a step that names no job is the tab’s own application, never another’s', () => {
  const step = {
    url: 'https://apply.acme.com/step/2',
    host: 'apply.acme.com',
    title: 'My Information',
    company: '',
    role: 'My Information',
    ats: '',
    atsCompany: '',
    jobId: '',
  };
  const first = { ...step, url: 'https://apply.acme.com/start', title: 'Data Engineer', role: 'Data Engineer' };
  assert.equal(same(first, step), false, 'nothing ties it');
  assert.equal(same(first, step, { sameTab: true }), true);
  assert.equal(same({}, { ...step, role: 'Data Analyst' }, { sameTab: true }), false);
});

test('tracker: two entries become one with the richest of both', () => {
  const a = entry({
    jobUrl: '',
    location: '',
    notes: 'Referred by Grace.',
    events: [{ kind: 'received', at: NOW - 30 * 3600e3, messageId: 'm1' }],
  });
  const b = entry({
    id: 'b',
    date: NOW - DAY,
    updatedAt: NOW - DAY,
    url: 'https://acme.com/apply/step3',
    host: 'acme.com',
    role: 'Review and submit',
    company: '',
    location: 'London',
    jobUrl: 'https://acme.com/jobs/data-engineer',
    jobId: '',
    ats: '',
    filled: 4,
    notes: 'Deadline Friday.',
    events: [{ kind: 'interview', at: NOW - 3600e3, messageId: 'm2' }],
  });
  for (const m of [T.mergeApps(a, b), T.mergeApps(b, a)]) {
    assert.deepEqual(
      [m.id, m.date, m.updatedAt, m.filled, m.company, m.role, m.location, m.jobId, m.jobUrl, m.url, m.stage],
      [
        'a',
        a.date,
        b.updatedAt,
        12,
        'Acme',
        'Data Engineer',
        'London',
        '4412345',
        'https://acme.com/jobs/data-engineer',
        GH,
        'interview',
      ],
    );
    assert.deepEqual(m.events.map((e) => e.messageId).sort(), ['m1', 'm2']);
    assert.match(m.notes, /Referred by Grace\./);
    assert.match(m.notes, /Deadline Friday\./);
  }
  // Filled again, an old attempt is back in the list; two old ones stay old.
  const old = { ...a, events: [], notes: '', old: { at: NOW - DAY } };
  assert.equal(T.mergeApps(old, entry({ id: 'b', date: NOW, updatedAt: NOW })).old, undefined);
  assert.ok(T.mergeApps(old, { ...b, events: [], notes: '', old: { at: NOW } }).old);
});

test('tracker: a log’s duplicates are merged, each id accounted for, and a second look changes nothing', () => {
  const log = [
    entry({ id: 'c', date: NOW, updatedAt: NOW, url: `${GH}?gh_src=x` }),
    entry({
      id: 'b',
      date: NOW - DAY,
      updatedAt: NOW - DAY,
      url: GH.replace('4412345', '99'),
      jobId: '99',
      role: 'PM',
    }),
    entry({ id: 'a' }),
  ];
  const { list, moved } = T.mergeDuplicates(log);
  assert.deepEqual([list.map((a) => a.id), moved], [['b', 'a'], { c: 'a' }]);
  assert.equal(T.mergeDuplicates(list).list, list);
});

test('tracker: any sign of an application, and when it was sent', () => {
  assert.equal(T.real(entry()), false);
  assert.equal(T.real(entry({ notes: 'x' })), true);
  assert.equal(T.real(entry({ kept: NOW })), true);
  assert.equal(T.real(T.setStage(entry(), 'withdrawn', NOW)), true);
  const put = entry({ events: [{ kind: 'received', at: NOW, messageId: 'm', ignored: true }] });
  assert.equal(T.real(put), false, 'an email you took off it');
  assert.equal(T.sentAt(entry()), 0);
  const sent = T.advance(entry({ old: { at: NOW } }), { kind: 'sent', at: NOW, subject: 'x', messageId: 'page:a' });
  assert.deepEqual([sent.stage, sent.old, T.sentAt(sent)], ['applied', undefined, NOW]);
  // Only an email says it: it was sent when it was last filled, before the email.
  const mail = T.advance(entry(), { kind: 'received', at: NOW, subject: 'x', messageId: 'm' });
  assert.equal(T.sentAt(mail), NOW - 2 * DAY);
  assert.equal(T.weak(entry({ filled: 2 })), true);
  assert.equal(T.weak(entry({ filled: 3 })), false);
  assert.equal(T.weak(entry({ host: 'localhost' })), true);
  assert.equal(T.weak(entry({ filled: 1, notes: 'x' })), false);
});

test('tracker: old attempts are no part of the funnel, and unsent ones are counted apart', () => {
  const f = T.funnel(
    [entry(), entry({ id: 'b', old: { at: NOW } }), T.setStage(entry({ id: 'c' }), 'applied', NOW)],
    NOW,
  );
  assert.deepEqual([f.total, f.unsent, f.stages[1].count, f.open, f.silent], [2, 1, 1, 1, 0]);
});

/* ----------------------------------------------------------------- nylas */

const config = { apiKey: 'nyk_x', region: 'us', grantId: 'g-1', email: 'ada@example.org' };

/** A fetch that answers with `reply(url)` and keeps what was asked. */
function fake(reply, log) {
  return async (url, init = {}) => {
    log.push({ url, init });
    const { status = 200, data = {} } = reply(url, init);
    return { ok: status < 400, status, text: async () => JSON.stringify(data) };
  };
}

test('nylas: messages listed a page at a time without their bodies, and one read in full', async () => {
  const log = [];
  const fetchFn = fake(
    (url) =>
      /\/messages\/m-2/.test(url)
        ? {
            data: {
              data: { id: 'm-2', subject: 'Interview', from: [{ email: 'a@b.co' }], date: 5, body: '<p>Hi</p>' },
            },
          }
        : {
            data: {
              data: [{ id: 'm-1', subject: 'Hello', from: [], date: 7, snippet: 'x', body: 'never kept' }],
              next_cursor: 'p2',
            },
          },
    log,
  );
  const page = await nylas.listMessages(config, {
    since: 1763000000000,
    until: 1763600000000,
    pageToken: 'p1',
    fetch: fetchFn,
  });
  assert.deepEqual(page, { messages: [{ id: 'm-1', subject: 'Hello', from: [], date: 7, snippet: 'x' }], next: 'p2' });
  const url = new URL(log[0].url);
  assert.equal(url.pathname, '/v3/grants/g-1/messages');
  assert.equal(url.searchParams.get('select'), 'id,subject,from,date,snippet');
  assert.equal(url.searchParams.get('received_after'), '1763000000');
  assert.equal(url.searchParams.get('received_before'), '1763600000');
  assert.equal(url.searchParams.get('page_token'), 'p1');
  assert.equal(url.searchParams.get('limit'), '200');
  const m = await nylas.message(config, 'm-2', { fetch: fetchFn });
  assert.equal(m.body, '<p>Hi</p>');
  assert.equal(new URL(log[1].url).pathname, '/v3/grants/g-1/messages/m-2');
});

test('nylas: an older API that refuses "select" is asked again without it', async () => {
  const log = [];
  const fetchFn = fake(
    (url) =>
      new URL(url).searchParams.has('select')
        ? { status: 400, data: { error: { message: 'unknown query parameter: select' } } }
        : { data: { data: [] } },
    log,
  );
  assert.deepEqual(await nylas.listMessages(config, { fetch: fetchFn }), { messages: [], next: '' });
  assert.equal(log.length, 2);
  await assert.rejects(nylas.listMessages({ apiKey: 'k' }), (e) => e.code === 'setup');
});

/* ----------------------------------------------------------------- store */

test('store: a later step of an application updates its entry, keeping the date it was first filled', async () => {
  installChrome();
  const JTF = load();
  require('../../extension/lib/tracker.js');
  const { store } = JTF;
  await store.clearHistory();
  const first = await store.addHistory({
    url: 'https://lloyds.wd3.myworkday.com/x/apply/1',
    host: 'lloyds.wd3.myworkday.com',
    title: 'Apply',
    filled: 9,
    company: 'Lloyds Banking Group',
    role: 'Technology Graduate Programme',
    jobId: 'R1',
  });
  assert.ok(first.id);
  assert.equal(first.stage, 'filled');
  const next = await store.addHistory({
    url: 'https://lloyds.wd3.myworkday.com/x/apply/3',
    host: 'lloyds.wd3.myworkday.com',
    title: 'Apply',
    filled: 4,
    company: '',
    role: '',
    jobId: 'R1',
  });
  assert.equal(next.id, first.id);
  const [only, ...rest] = await store.getHistory();
  assert.equal(rest.length, 0);
  assert.deepEqual(
    [only.date, only.filled, only.company, only.url],
    [first.date, 9, 'Lloyds Banking Group', 'https://lloyds.wd3.myworkday.com/x/apply/3'],
  );
  // An entry logged before entries had ids gets one, the same every time.
  await JTF.api.storage.local.set({ history: [{ date: 1, url: 'https://a', host: 'a', title: 'x', filled: 1 }] });
  const [old] = await store.getHistory();
  assert.equal(old.id, (await store.getHistory())[0].id);
  await store.setTracker({ unsorted: [{ messageId: 'm' }], seen: ['m'] });
  assert.deepEqual((await store.getTracker()).seen, ['m']);
});

/* ------------------------------------------------------------- what needs doing */

test('tracker: what an application needs next, and the order that puts a list in', () => {
  const at = (days, over = {}) => ({
    id: 'a',
    date: NOW - days * DAY,
    updatedAt: NOW - days * DAY,
    filled: 9,
    ...over,
  });
  const event = (kind, days) => ({ kind, at: NOW - days * DAY, messageId: `${kind}${days}`, subject: '', from: '' });
  const day = (n) => new Date(NOW + n * DAY).toISOString().slice(0, 10);
  const next = (a, closes = '') => T.next(a, { now: NOW, closes });
  const cases = [
    ['offer', 0, at(40, { events: [event('offer', 3)] })],
    ['interview', 0, at(40, { events: [event('interview', 3)] })],
    ['test', 0, at(40, { events: [event('test', 13)] })],
    ['', 3, at(40, { events: [event('test', 15)] })], // done, or past doing
    ['send', 1, at(2)],
    ['chase', 2, at(40, { events: [event('received', 40)] })],
    ['', 3, at(5, { events: [event('received', 5)] })],
    ['', 4, at(40, { events: [event('received', 40), event('rejected', 1)] })],
    ['', 4, at(60, { old: { at: NOW } })],
  ];
  for (const [need, group, a] of cases) {
    const n = next(a);
    assert.deepEqual([n.need, n.group], [need, group], JSON.stringify(a.events || a));
  }
  // The shortlist's deadline: today is day 0, a past one is said, and one within the week comes first.
  assert.deepEqual(next(at(2), day(0)), { need: 'send', group: 0, due: 0, days: 0 });
  assert.deepEqual(next(at(2), day(7)), { need: 'send', group: 0, due: 7, days: 7 });
  assert.deepEqual(next(at(2), day(20)), { need: 'send', group: 1, due: 20, days: 20 });
  assert.deepEqual(next(at(2), day(-1)), { need: 'late', group: 1, due: 1000, days: -1 });
  const list = [next(at(2)), next(at(2), day(-3)), next(at(2), day(20)), next(at(2), day(2)), next(cases[1][2])];
  const order = [...list].sort((x, y) => x.group - y.group || x.due - y.due);
  assert.deepEqual(
    order.map((n) => [n.need, n.days]),
    [
      ['interview', undefined],
      ['send', 2],
      ['send', 20],
      ['send', undefined],
      ['late', -3],
    ],
  );
});

/* ----------------------------------------------------------------- dates */

const HOUR = 3600000;
/** An application at IMC, sent ten days ago; `emails` put on it in turn, `dates` as they are. */
const imc = (emails = [], over = {}) => {
  const a = { id: 'imc', date: NOW - 10 * DAY, updatedAt: NOW - 10 * DAY, filled: 9, company: 'IMC', ...over };
  return emails.reduce((x, e) => T.advance(x, e), T.setStage(a, 'applied', NOW - 10 * DAY));
};
let count = 0;
/** An email about it: its kind, `days` ago, and the date when.read found in it. */
const mail = (type, days, date, over = {}) => ({
  kind: type,
  at: NOW - days * DAY,
  messageId: `m${++count}`,
  from: 'HackerRank <support@hackerrank.com>',
  detail: type === 'test' ? 'coding' : '',
  subject: '',
  quote: '',
  ...(date
    ? { date: { ends: 0, allDay: false, approx: false, quote: `“${type}”`, link: '', ask: null, ...date } }
    : {}),
  ...over,
});
const link = 'https://www.hackerrank.com/test/1';
const need = (a, now = NOW, closes = '') => {
  const n = T.next(a, { now, closes });
  return [n.need, n.group, Math.round(n.due * 100) / 100];
};

test('tracker: an email’s date goes on its application once, and what’s next is said by the clock', () => {
  const due = mail('test', 2, { at: NOW + 1.5 * DAY, link });
  const a = imc([due]);
  assert.equal(a.stage, 'test');
  const [d] = a.dates;
  assert.deepEqual(
    [d.id, d.kind, d.detail, d.by, d.link, d.from, d.set, d.done],
    [due.messageId, 'test', 'coding', 'email', link, due.from, due.at, 0],
  );
  assert.equal('date' in a.events[0], false, 'the event stays as it was');
  assert.deepEqual(T.advance(a, due).dates, a.dates, 'once per message');
  assert.deepEqual(need(a), ['test', 0, 1.5]);
  // A test due tonight comes before an offer to answer some time, and an interview and a test with no day after it.
  const rows = {
    offer: imc([mail('offer', 1)]),
    interview: imc([mail('interview', 1)]),
    test: imc([mail('test', 1)]),
    tonight: imc([mail('test', 5, { at: NOW + 11 * HOUR })]),
    friday: imc([mail('interview', 5, { at: NOW + 4 * DAY })]),
    unsent: imc([], { manual: undefined, id: 'u' }),
  };
  rows.unsent = T.setStage(rows.unsent, 'filled', NOW);
  const order = Object.entries(rows)
    .map(([k, x]) => [k, T.next(x, { now: NOW, closes: k === 'unsent' ? T.dayKey(NOW + 2 * DAY) : '' })])
    .sort(([, x], [, y]) => x.group - y.group || x.due - y.due)
    .map(([k]) => k);
  assert.deepEqual(order, ['tonight', 'offer', 'interview', 'unsent', 'test', 'friday']);
});

test('tracker: a reminder takes the earlier date’s place, from the same sender only and never the other way round', () => {
  const [first, moved] = [mail('test', 5, { at: NOW + DAY, link }), mail('test', 1, { at: NOW + 3 * DAY })];
  const a = imc([first, moved]);
  assert.deepEqual(
    a.dates.map((d) => [d.id, d.at, d.link, d.uid]),
    [[moved.messageId, NOW + 3 * DAY, link, first.messageId]],
  );
  assert.deepEqual(
    imc([moved, first]).dates.map((d) => d.at),
    [NOW + 3 * DAY],
    'read out of order',
  );
  // Another system's test, and another kind of test from the same one, are theirs alone.
  const other = mail('test', 1, { at: NOW + 3 * DAY }, { from: 'SHL <no-reply@shl.com>', detail: 'assessment' });
  assert.equal(imc([first, other]).dates.length, 2);
  assert.equal(imc([first, mail('test', 1, { at: NOW + 3 * DAY }, { detail: 'video' })]).dates.length, 2);
  // The same day from two senders is one date: the one with a time, and the link.
  const day = new Date(NOW + 3 * DAY).setHours(12, 0, 0, 0);
  const said = mail('test', 4, { at: day, allDay: true }, { from: 'Grace <grace@imc.com>' });
  const system = mail('test', 3, { at: day + 8 * HOUR, link });
  const [one, ...none] = imc([said, system]).dates;
  assert.deepEqual([one.at, one.allDay, one.link, none.length], [day + 8 * HOUR, false, link, 0]);
  // "Within 5 days", then the day: the day.
  const about = mail(
    'test',
    4,
    { at: day + 9 * HOUR, approx: true, words: 'within 5 days' },
    { from: 'grace@imc.com' },
  );
  assert.deepEqual(
    imc([about, system]).dates.map((d) => [d.at, d.approx, d.words]),
    [[day + 8 * HOUR, false, undefined]],
  );
  // A first interview that is over isn't what the second one moves; one still to come is, whoever at the firm says so.
  const grace = { from: 'Grace <grace@imc.com>' };
  const round1 = mail('interview', 6, { at: NOW - 3 * DAY }, grace);
  assert.equal(imc([round1, mail('interview', 1, { at: NOW + 3 * DAY }, grace)]).dates.length, 2);
  const booked = mail('interview', 6, { at: NOW + 2 * DAY }, grace);
  const alan = { from: 'Alan <alan@imc.com>' };
  assert.equal(imc([booked, mail('interview', 1, { at: NOW + 3 * DAY, moved: true }, alan)]).dates.length, 1);
  assert.equal(imc([booked, mail('interview', 1, { at: NOW + 3 * DAY }, alan)]).dates.length, 2);
});

test('tracker: a date set by hand wins, and an email since with another day asks', () => {
  const [day, email] = [NOW + 2 * DAY, mail('test', 3, { at: NOW + 4 * DAY, link })];
  const set = (a, at = day, over = {}) => T.setDate(a, { kind: 'test', id: 'you:1', at, ...over }, NOW - DAY);
  const a = set(imc([email]));
  assert.deepEqual(
    a.dates.map((d) => [d.by, T.dateState(a, d, NOW)]),
    [
      ['email', 'instead'],
      ['you', 'due'],
    ],
  );
  const n = T.next(a, { now: NOW });
  assert.deepEqual([n.need, n.at, n.date.link], ['test', day, link], 'the link is still the test’s');
  // A newer email: another day asks, the same day adds what it knows.
  const later = mail('test', 0.5, { at: NOW + 6 * DAY });
  const asked = T.advance(a, later);
  const q = T.next(asked, { now: NOW });
  assert.deepEqual([q.need, q.group, q.date.id], ['ask', 0, later.messageId]);
  const used = T.answerDate(asked, later.messageId, later.date.at, NOW);
  assert.deepEqual([T.next(used, { now: NOW }).at, used.dates.some((d) => d.by === 'you')], [NOW + 6 * DAY, false]);
  const kept = T.answerDate(asked, later.messageId, 0, NOW);
  assert.equal(T.next(kept, { now: NOW }).at, day);
  // (Also one the mail server dates a minute from now.)
  const ahead = T.advance(a, mail('test', -0.001, { at: NOW + 6 * DAY }));
  assert.equal(T.next(ahead, { now: NOW }).need, 'ask');
  assert.equal(T.next(T.answerDate(ahead, ahead.dates.at(-1).id, 0, NOW), { now: NOW }).at, day);
  const noon = new Date(day).setHours(12, 0, 0, 0);
  const confirmed = T.advance(set(imc(), noon, { allDay: true }), mail('test', 0.5, { at: noon + 6 * HOUR, link }));
  assert.deepEqual(
    confirmed.dates.map((d) => [d.by, d.at, d.link]),
    [['you', noon + 6 * HOUR, link]],
  );
  // Done is the test done, whatever the email since says; and it never comes back for the one it stood in for.
  assert.deepEqual(need(T.doneDate(asked, 'you:1', true, NOW)), ['', 3, 0]);
  assert.deepEqual(need(T.doneDate(a, 'you:1', true, NOW)), ['', 3, 0]);
});

test('tracker: a date by hand with no inbox: the stage it means, another day for it, a form’s closing date', () => {
  const a = T.setDate(imc(), { kind: 'interview', id: 'you:1', at: NOW + 3 * DAY }, NOW);
  assert.deepEqual([a.stage, need(a)], ['interview', ['interview', 0, 3]]);
  const b = T.setDate(a, { kind: 'interview', id: 'you:1', at: NOW + 5 * DAY }, NOW);
  assert.deepEqual(
    b.dates.map((d) => d.at),
    [NOW + 5 * DAY],
  );
  assert.equal(T.dropDate(b, 'you:1').stage, 'applied');
  assert.equal('dates' in T.dropDate(b, 'you:1'), false);
  const fill = { id: 'f', date: NOW - DAY, updatedAt: NOW - DAY, filled: 3 };
  const closing = T.setDate(fill, { kind: 'close', at: NOW + 5 * HOUR }, NOW);
  assert.equal(closing.stage, 'filled');
  assert.equal(T.real(closing), true, 'one you set a date for is no attempt');
  assert.deepEqual(need(closing, NOW, '2026-12-20'), ['send', 0, 0.21], 'yours before the shortlist’s');
  assert.deepEqual(need(closing, NOW + 6 * HOUR), ['late', 1, 1000]);
  assert.equal(T.setDate(closing, { kind: 'close', at: NOW + DAY }, NOW).dates.length, 1);
  for (const bad of [{ kind: 'party', at: NOW }, { kind: 'test', at: 'soon' }, { kind: 'test' }])
    assert.equal(T.setDate(fill, bad, NOW), fill);
});

test('tracker: done, over and lapsed', () => {
  const at = NOW + DAY;
  const a = imc([mail('test', 2, { at, link })]);
  const done = T.doneDate(a, a.dates[0].id, true, NOW);
  assert.deepEqual(need(done), ['', 3, 0]);
  assert.deepEqual([T.next(done, { now: NOW }).date.done, done.dates[0].link], [NOW, '']);
  assert.deepEqual(need(T.doneDate(done, a.dates[0].id, false, NOW)), ['test', 0, 1]);
  // A reminder of the day it was due says nothing new; a new test does.
  const again = T.advance(done, mail('test', -0.1, { at, link }));
  assert.deepEqual([need(again), again.dates[0].link], [['', 3, 0], '']);
  assert.equal(
    T.next(T.advance(done, mail('test', -0.1, { at: NOW + 3 * DAY }, { detail: 'video' })), { now: NOW }).need,
    'test',
  );
  // Lapsed for a week, then only "The test was due"; never once an interview followed.
  assert.deepEqual(need(a, at + 2 * DAY), ['lapsed', 1, 2]);
  assert.deepEqual(need(a, at + 8 * DAY), ['', 3, 0]);
  assert.equal(T.next(a, { now: at + 8 * DAY }).date.done, 0);
  const on = T.advance(a, mail('interview', -1.5, { at: at + 9 * DAY }));
  assert.equal(T.next(on, { now: at + 2 * DAY }).need, 'interview');
  assert.equal(T.next(on, { now: at - HOUR }).need, 'test', 'an interview never hides a test still due');
  // An interview is over two hours after it began, one with an end when it ends, a day with the day.
  const call = (over) => imc([mail('interview', 1, { at, ...over })]);
  assert.equal(T.next(call(), { now: at + HOUR }).need, 'interview');
  assert.deepEqual(need(call(), at + 2 * HOUR), ['', 3, 0]);
  assert.equal(T.next(call({ ends: at + 7 * HOUR }), { now: at + 6 * HOUR }).need, 'interview');
  const day = call({ at: new Date(at).setHours(12, 0, 0, 0), allDay: true });
  assert.equal(T.next(day, { now: new Date(at).setHours(23, 30) }).need, 'interview');
  // A test whose email gave no date can be done too.
  const bare = imc([mail('test', 1)]);
  const e = bare.events[0];
  const did = T.doneDate(bare, e.messageId, true, NOW);
  assert.deepEqual([need(bare)[0], need(did), did.dates[0].at], ['test', ['', 3, 0], 0]);
  assert.equal('dates' in T.doneDate(did, e.messageId, false, NOW), false);
  // Over, once it ended: nothing is said of its dates.
  assert.deepEqual(need(T.setStage(a, 'withdrawn', NOW)), ['', 4, 0]);
});

test('tracker: an email that gives two dates asks, and the answer is its date', () => {
  const ask = [
    { at: NOW + DAY, ends: 0, allDay: false, approx: false, quote: 'by 5pm' },
    { at: NOW + 4 * DAY, ends: 0, allDay: true, approx: false, quote: 'expires' },
  ];
  const email = mail('test', 1, { at: 0, ask, words: '4/12/2026' });
  const a = imc([email]);
  assert.deepEqual(need(a), ['ask', 0, 1]);
  const b = T.answerDate(a, email.messageId, ask[1].at, NOW);
  const [d] = b.dates;
  assert.deepEqual(
    [d.at, d.allDay, d.quote, d.by, d.ask, d.words],
    [NOW + 4 * DAY, true, 'expires', 'email', undefined, undefined],
  );
  assert.equal(T.answerDate(a, email.messageId, 12345, NOW), a, 'none it gave');
  assert.equal(T.next(a, { now: NOW + 9 * DAY }).need, '', 'nothing to choose once both have gone');
  // One by hand is "Neither".
  assert.equal(T.next(T.setDate(a, { kind: 'test', at: NOW + 2 * DAY }, NOW), { now: NOW }).at, NOW + 2 * DAY);
});

test('tracker: links go when a test is done or two weeks after; eight dates at most', () => {
  const a = imc([mail('test', 2, { at: NOW, link })]);
  assert.equal(T.settleDates(a, NOW + 14 * DAY), a, 'the same when nothing is due');
  assert.equal(T.settleDates(a, NOW + 14 * DAY + HOUR).dates[0].link, '');
  assert.equal(T.settleDates({ id: 'x' }, NOW).id, 'x');
  const many = imc(
    Array.from({ length: 12 }, (_, i) =>
      mail('test', 12 - i, { at: NOW + (i - 6) * DAY + HOUR }, { from: `t${i}@x.com` }),
    ),
  );
  assert.equal(many.dates.length, 8);
  assert.ok(many.dates.some((d) => d.at > NOW + 4 * DAY));
  assert.ok(!many.dates.some((d) => d.at < NOW - 5 * DAY));
});

test('tracker: two entries of one application keep every date, and the earlier closing day', () => {
  const [x, y] = [mail('test', 3, { at: NOW + DAY }), mail('interview', 1, { at: NOW + 5 * DAY })];
  const [a, b] = [imc([x], { closes: '2026-12-15' }), imc([x, y], { date: NOW - 2 * DAY, closes: '2026-12-01' })];
  a.dates = T.doneDate(a, x.messageId, true, NOW).dates;
  const one = T.mergeApps(a, b);
  assert.deepEqual(
    one.dates.map((d) => [d.kind, !!d.done]),
    [
      ['test', true],
      ['interview', false],
    ],
  );
  assert.equal(one.closes, '2026-12-01');
  // Last year's, on a form filled again this year.
  assert.equal(
    T.mergeApps(imc([], { closes: '2026-11-12' }), imc([], { date: NOW, closes: '2027-01-15' })).closes,
    '2027-01-15',
  );
  assert.equal(T.mergeApps(imc([], { closes: '2026-12-15' }), imc([], { date: NOW, closes: '' })).closes, '2026-12-15');
  assert.equal('closes' in T.mergeApps(imc(), imc()), false);
});

test('tracker: a change to a date taken back leaves what came since', () => {
  const a = imc([mail('test', 2, { at: NOW + DAY, link })]);
  const done = T.doneDate(a, a.dates[0].id, true, NOW);
  const since = T.advance(done, mail('interview', 0, { at: NOW + 5 * DAY }));
  const [back] = T.takeBack([since], { was: [a], now: [done] });
  assert.deepEqual(
    back.dates.map((d) => [d.kind, d.done, d.link]),
    [
      ['interview', 0, ''],
      ['test', 0, link],
    ],
  );
  const set = T.setDate(imc(), { kind: 'interview', at: NOW + DAY }, NOW);
  const [none] = T.takeBack([set], { was: [imc()], now: [set] });
  assert.deepEqual([none.stage, none.dates], ['applied', undefined]);
  const dropped = T.dropDate(a, a.dates[0].id);
  assert.deepEqual(T.takeBack([dropped], { was: [a], now: [dropped] })[0].dates, a.dates);
});

test('tracker: a stage in the words people read', () => {
  const words = (over) => T.stageWords({ stage: 'applied', reached: 'applied', ...over });
  assert.equal(words({ stage: 'filled' }), 'Not sent yet');
  assert.equal(T.stageWords({}), 'Not sent yet');
  assert.equal(words({}), 'Applied');
  assert.equal(words({ stage: 'filled', old: { at: 1 } }), 'Old attempt');
  assert.equal(words({ stage: 'rejected' }), 'Rejected at the CV screen');
  assert.equal(words({ stage: 'rejected', reached: 'test' }), 'Rejected after a test');
  assert.equal(words({ stage: 'rejected', reached: 'interview' }), 'Rejected after an interview');
});

test('tracker: an employer named in a text, in the text’s own words', () => {
  const named = (text, company, more = {}) => T.namedIn(text, { ...T.employerOf({ company }), ...more });
  assert.equal(named('I want to join Optiver’s trading floor', 'Optiver'), 'Optiver');
  assert.equal(named('I want to join J.P. Morgan in London', 'JP Morgan'), 'J.P. Morgan');
  assert.equal(named('Jane-Street, that is', 'Jane Street'), 'Jane-Street');
  assert.equal(named('the people at McDonald’s', 'McDonald’s'), 'McDonald’s');
  assert.equal(named('Citadel’s traders', 'Citadel Securities'), 'Citadel');
  assert.equal(named('excited about EY', 'Ernst & Young', { also: ['EY'] }), 'EY');
  // With its capital, as a name is written, and as a word of its own.
  assert.equal(named('I manage a man', 'Man Group'), '');
  assert.equal(named('Management at Mango', 'Man Group'), '');
  assert.equal(named('optiver', 'Optiver'), '');
  assert.equal(named('My sister is Jane. Street food is my subject', 'Jane Street'), '');
  assert.equal(named('Morgan Stanley', 'JP Morgan'), '');
  assert.equal(named('', 'Optiver'), '');
  assert.equal(named('Optiver', ''), '');
});

test('tracker: a name that is hardly anything else is sure, an everyday word isn’t', () => {
  const sure = (text, company) => T.namings(text, T.employerOf({ company })).map((n) => n.sure);
  assert.deepEqual(sure('Optiver and Optiver', 'Optiver'), [true, true]);
  assert.deepEqual(sure('I read Man Group’s letters', 'Man Group'), [true]);
  assert.deepEqual(sure('Man of the match', 'Man Group'), [false]);
  assert.deepEqual(sure('built with Stripe', 'Stripe'), [false]);
  assert.deepEqual(sure('I study at Oxford', 'Oxford Capital'), [false]);
  assert.deepEqual(sure('UBS and PwC', 'UBS'), [true]);
  assert.equal(T.namings('at Man Group', T.employerOf({ company: 'Man Group' }))[0].at, 3);
});
