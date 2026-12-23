'use strict';
// The dates an employer's email gives, in the systems' and recruiters' own ways of writing them, half of them traps.
// Everything here holds in any time zone: the last test runs this file again in London, New York and Mumbai.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
require('../../extension/lib/util.js');
const T = require('../../extension/lib/tracker.js');
const when = require('../../extension/lib/when.js');

// Tuesday 1 December 2026, 10:12, on the clock of whoever runs this.
const SENT = new Date(2026, 11, 1, 10, 12).getTime();
const HR = [{ name: 'IMC Recruitment', email: 'recruitment@imc-example.com' }];
const UK = [{ name: 'Acme Careers', email: 'careers@acme.co.uk' }];
const HACKERRANK = [{ name: 'HackerRank', email: 'support@hackerrankforwork.com' }];

const pad = (n) => String(n).padStart(2, '0');
const day = (t) => `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
const said = (d) => {
  const t = new Date(d.at);
  const at = `${day(t)}${d.allDay ? '' : ` ${pad(t.getHours())}:${pad(t.getMinutes())}`}`;
  const ends = d.ends ? `–${pad(new Date(d.ends).getHours())}:${pad(new Date(d.ends).getMinutes())}` : '';
  return `${d.approx ? '~' : ''}${at}${ends}`;
};
/** What read() makes of an email, short: '2026-12-04 23:59', '2026-12-04' (the day alone), '~…' (worked out), 'A or B'. */
const read = (kind, text, over = {}) => {
  const r = when.read({ kind, subject: '', text, sentAt: SENT, now: SENT, from: HR, ...over });
  return r && (r.ask ? r.ask.map(said).join(' or ') : said(r));
};
/** A moment in UTC as the clock here shows it; where that is midnight, the last minute of the day it ends. */
const utc = (iso) => {
  let t = new Date(iso);
  if (!t.getHours() && !t.getMinutes()) t = new Date(t - 60000);
  return `${day(t)} ${pad(t.getHours())}:${pad(t.getMinutes())}`;
};
const check = (kind, cases) => {
  for (const [text, want, over] of cases) assert.equal(read(kind, text, over), want, text);
};

test('when: by when a test is due, as the testing systems and recruiters write it', () => {
  check('test', [
    // HackerRank, Codility, CodeSignal, HireVue, SHL, Pymetrics, Arctic Shores, Cappfinity, Aon.
    ['This invitation will expire on 04 Dec 2026, 11:59 PM GMT.', utc('2026-12-04T23:59Z'), { from: HACKERRANK }],
    ['Please complete the test before: Dec 4, 2026 11:59 PM EST', utc('2026-12-05T04:59Z')],
    ['The test will be available until 2026-12-04 23:59 UTC.', utc('2026-12-04T23:59Z')],
    ['Your test link is valid until 2026-12-04T22:59:00Z.', utc('2026-12-04T22:59Z')],
    ['Your invitation expires on December 4, 2026 at 5:00 PM UTC.', utc('2026-12-04T17:00Z')],
    [
      'Please complete your interview by Friday, December 4, 2026 at 11:59 PM Eastern Standard Time.',
      utc('2026-12-05T04:59Z'),
    ],
    ['Please complete the assessment(s) by 04-Dec-2026 23:59 (GMT).', utc('2026-12-04T23:59Z')],
    ['You will need to finish the games by 11:59pm GMT on Sunday 6th December.', utc('2026-12-06T23:59Z')],
    ['You have until 23:59 on 6th December to complete your assessment.', '2026-12-06 23:59'],
    ['Available until: 06.12.2026, 23:59 (CET)', utc('2026-12-06T22:59Z')],
    ['Deadline\n4 December 2026, 23:59', '2026-12-04 23:59'],
    ['Deadline: Friday 4 December 2026 at 11.59pm', '2026-12-04 23:59'],
    // Recruiters.
    ['Please complete the online assessment by 5pm on Friday 4 December.', '2026-12-04 17:00'],
    [
      'Please complete the online assessment by 5 p.m. on Fri. 4 Dec. The link will be sent separately.',
      '2026-12-04 17:00',
    ],
    ['The deadline to complete the test, which takes about 90 minutes, is 4 December.', '2026-12-04'],
    ['The assessment must be submitted by noon on 4 December.', '2026-12-04 12:00'],
    ['Please finish it by midnight on Friday 4 December.', '2026-12-04 23:59'],
    ['The test is due on Friday the 4th of December.', '2026-12-04'],
    ['Friday 4 December is the deadline for your coding test.', '2026-12-04'],
    ['By Friday 4 December, please complete the coding challenge.', '2026-12-04'],
    ['Please complete the test by\nFriday 4 December.', '2026-12-04'],
    ['The test needs to be done by Friday.', '2026-12-04'],
    ['Please submit your solution by 17:00 this Friday.', '2026-12-04 17:00'],
    ['Reminder: your assessment expires tomorrow at 9:30.', '2026-12-02 09:30'],
    ['Your test is due by the end of the day on Friday 4th.', '2026-12-04'],
    ['The assessment window is open from Tuesday 1 December to Friday 4 December.', '2026-12-04'],
    ['The test will be open between 9am on 3 December and 5pm on 7 December.', '2026-12-07 17:00'],
    ['Please complete it by EOD Friday.', '2026-12-04'],
    ['The test opens on 2 December and closes on 4 December at 17.00.', '2026-12-04 17:00'],
    ['The link will no longer work after 4 December.', '2026-12-04'],
    ['We have extended your deadline from 4 December to 7 December.', '2026-12-07'],
    ['If you do not complete the test by 4 December, we will withdraw your application.', '2026-12-04'],
    ['Please complete the test by 9 January.', '2027-01-09'],
    // "Before" the 4th ends with the 3rd; midnight at the start of the 5th, with the 4th.
    ['Please complete the test before 4 December.', '2026-12-03'],
    ['Please complete the test on or before 4 December.', '2026-12-04'],
    ['The test closes at 00:00 on 5 December.', '2026-12-04 23:59'],
  ]);
});

test('when: a number of days or hours is worked out from the email’s own time, and said to be', () => {
  check('test', [
    ['Please complete the assessment within 5 days.', '~2026-12-06 10:12'],
    ['Please complete it within five (5) working days of receiving this email.', '~2026-12-08 10:12'],
    ['You have 72 hours to complete the test.', '~2026-12-04 10:12'],
    ['Your test expires in 3 days.', '~2026-12-04 10:12'],
    ['You have one week from today to complete the challenge.', '~2026-12-08 10:12'],
    ['Only 6 hours left to complete your test!', '~2026-12-01 16:12'],
    // How long the test takes, or what runs from its start, is no deadline.
    ['You have 3 hours to complete the test.', null],
    ['The test takes 90 minutes and must be taken in one sitting.', null],
    ['Complete the test within 24 hours of starting it.', null],
    ['Once you open the link, you have 48 hours to submit your solution.', null],
    // "Until Friday", on a Friday.
    ['You have until Friday to complete the test.', '~2026-12-11', { sentAt: new Date(2026, 11, 4, 9).getTime() }],
  ]);
  const { words, quote } = when.read({
    kind: 'test',
    text: 'Hello Ada. Please finish the test within 5 days.',
    sentAt: SENT,
  });
  assert.deepEqual([words, quote], ['within 5 days', 'Please finish the test within 5 days.']);
});

test('when: a date that is something else’s is no deadline', () => {
  for (const text of [
    'You applied on 3 December for the Software Engineer Intern role. Please complete the online assessment.',
    'We’ll be in touch by 18 December. Please complete the online assessment.',
    'We aim to review all assessments by 18 December.',
    'By 18 December, we will let you know the outcome of your test.',
    'Results will be released by 18 December.',
    'You will hear from us before 18 December.',
    'We will get back to you within 5 working days of completing the test.',
    'Shortlisted candidates will be contacted by 18 December.',
    'Applications close on 31 December, so please complete the test soon.',
    'The internship starts on 5 July 2027.',
    'You must complete the test before the programme begins on 5 July 2027.',
    'If you need any adjustments for the test, please contact us by 4 December.',
    'Please let us know by Friday if you need extra time.',
    'Our offices are closed from 24 December. Please complete the assessment.',
    '© 2026 IMC, 4 December 2026. All rights reserved.',
    'Join our careers webinar on the test by 4 December.',
    'Thank you for completing the online assessment on 1 December.',
    'Your test was completed on 4 December 2025.',
    'Please complete the test by 4 December 2028.',
    'Our phone lines are open Monday to Friday, 9am to 5pm. Please complete the test.',
    'If successful, you will be invited to interview on 15 December. Please complete the test.',
    'Your right to work must be valid until 30 September 2027. Please complete the test.',
    'Please complete the test by 31 February.',
    'Only 5 may attempt the test before lunch.',
    'We’re here 24/7: complete the test as soon as you can.',
    'The test is worth 4/12 of your score.',
    'Please complete the online assessment as soon as possible.',
    'We will be interviewing between 10 and 14 December. Please complete the test soon.',
    'Your interview for Acme is scheduled for Tuesday, December 8, 2026 at 2:00 PM.',
    'The assessment centre will be held on 8 January. Please complete the test first.',
  ])
    assert.equal(read('test', text), null, text);
});

test('when: two dates that could both be it are asked about, never picked', () => {
  check('test', [
    [
      'Please complete the test by 4 December. The link expires on 7 December at 12:00.',
      '2026-12-04 or 2026-12-07 12:00',
    ],
    ['Assessment deadlines:\nGroup A: 3 December\nGroup B: 5 December', '2026-12-03 or 2026-12-05'],
    ['The deadline is Group A: 3 Dec, Group B: 5 Dec', '2026-12-03 or 2026-12-05'],
    [
      'Please complete the test by 5pm on 4 December. Deadline: 4 December, 23:59.',
      '2026-12-04 17:00 or 2026-12-04 23:59',
    ],
    // The day and the date don't agree.
    ['Please complete the test by Thursday 4 December.', '2026-12-03 or 2026-12-04'],
    // "Next Friday", on a Tuesday.
    ['Please complete the test by next Friday.', '2026-12-04 or 2026-12-11'],
    ['Please complete the test by next Monday.', '2026-12-07'],
    // On a Friday morning, 5pm on Friday is today's or next week's.
    [
      'Please complete it by 5pm on Friday.',
      '2026-12-04 17:00 or 2026-12-11 17:00',
      { sentAt: new Date(2026, 11, 4, 9).getTime() },
    ],
    // The same date twice is one, and a subject's day with the body's time.
    ['Complete the test by 4 December. Remember: the deadline is Friday 4 December at 23:59.', '2026-12-04 23:59'],
    [
      'The link expires on 4 December 2026 at 23:59.',
      '2026-12-04 23:59',
      { subject: 'Complete your test by 4 December' },
    ],
    // One it states and one worked out: the stated one, when it comes first or within a day.
    ['Please complete the test within 7 days. The link expires on 8 December.', '2026-12-08'],
    ['Please complete the test within 7 days. The link expires on 5 December.', '2026-12-05'],
    ['Please complete the test within 7 days. The link expires on 20 December.', '~2026-12-08 10:12 or 2026-12-20'],
    // A timetable is no question.
    ['The test must be completed by 3, 4, 5, 6 or 7 December.', '2026-12-06 or 2026-12-07'],
  ]);
  const r = when.read({ kind: 'test', text: 'Please complete the test by Thursday 4 December.', sentAt: SENT });
  assert.deepEqual([r.at, r.words, r.ask.length], [0, 'Thursday 4 December', 2]);
});

test('when: 4/12/2026 is the 4th of December, unless the sender could mean April', () => {
  const may = new Date(2026, 1, 2, 9).getTime();
  check('test', [
    ['Please complete the test by 04/12/2026.', '2026-04-12 or 2026-12-04', { sentAt: may }],
    ['Please complete the test by 04/12/2026.', '2026-12-04', { sentAt: may, from: UK }],
    ['Please complete the test by 04/12/2026. Call us on +44 20 7946 0000.', '2026-12-04', { sentAt: may }],
    ['Please complete the test by 04.12.2026.', '2026-12-04', { sentAt: may }],
    ['Please complete the test by 12/04/2026.', '2026-04-12', { sentAt: may, from: UK }],
    ['Please complete the test by 12/24/2026.', '2026-12-24', { sentAt: may, from: UK }],
    ['Please complete the test by 24/12/2026.', '2026-12-24', { sentAt: may }],
    ['Please complete the test by Friday 4/12/2026.', '2026-12-04', { sentAt: may }],
    // In December, April has gone: only one of them can be meant.
    ['Please complete the test by 4/12/2026.', '2026-12-04'],
    ['Please complete the test by 4/12.', '2026-12-04'],
    ['Please complete the test by 5/12.', '2026-12-05'],
  ]);
  const r = when.read({ kind: 'test', text: 'Due by 04/12/2026.', sentAt: may, from: HR });
  assert.equal(r.words, '04/12/2026');
});

test('when: an interview is on the day it says, at its time', () => {
  check('interview', [
    ['Your interview is confirmed for Tuesday 8 December at 14:00.', '2026-12-08 14:00'],
    ['We would like to invite you to interview on Tuesday 8 December, 14:00 – 14:45.', '2026-12-08 14:00–14:45'],
    ['We’d like to schedule a call with you on 8 December from 2 to 3pm.', '2026-12-08 14:00–15:00'],
    [
      'Your interview with Grace at 2pm will take place on Tuesday 8 December in our London office.',
      '2026-12-08 14:00',
    ],
    [
      'Interview details\nDate: Tuesday 8 December 2026\nTime: 14:00 – 14:45 (GMT)\nLocation: Teams',
      `${utc('2026-12-08T14:00Z')}–${utc('2026-12-08T14:45Z').slice(-5)}`,
    ],
    ['Your interview will be on 8 December. It will start at 9.30am.', '2026-12-08 09:30'],
    ['Please join us for an assessment centre on 8 January 2027.', '2027-01-08'],
    ['Your interview is confirmed.\nTuesday 8 December 2026, 14:00 – 14:45', '2026-12-08 14:00–14:45'],
    ['Your interview is confirmed for Thursday at 14:00.', '2026-12-03 14:00'],
    ['Your interview is confirmed for Tuesday at 14:00.', '2026-12-01 14:00 or 2026-12-08 14:00'],
    ['We look forward to meeting you tomorrow at 10:00.', '2026-12-02 10:00'],
    ['Your interview on 8 December has been moved to 10 December at 11:00.', '2026-12-10 11:00'],
    ['We can offer an interview on Tue 8 Dec at 14:00 or Wed 9 Dec at 10:00.', '2026-12-08 14:00 or 2026-12-09 10:00'],
    // Half past two, in the morning or the afternoon: the day alone.
    ['Your interview is on 8 December at 2:30.', '2026-12-08'],
    // Not the interview: when to answer by, when they reply, everyone's.
    ['Please book your interview by Friday 4 December.', null],
    ['Please confirm your attendance at the interview by 4 December.', null],
    ['Thank you for your application on 3 December. We would like to invite you to interview.', null],
    ['We would like to invite you to interview. We’ll be in touch by 18 December.', null],
    ['Interviews will take place between 7 and 11 December.', null],
    ['Interviews are being held the week commencing 7 December.', null],
    ['If you are successful, you will be invited to an assessment centre on 15 January.', null],
    ['1 December 2026\nDear Ada, we would like to invite you to interview.', null],
    ['We would like to invite you to interview for the internship starting on 5 July 2027.', null],
    ['Your interview is on Tuesday.', null],
  ]);
});

test('when: an offer’s date is the one to answer by', () => {
  check('offer', [
    ['Please let us know your decision by Friday 4 December.', '2026-12-04'],
    ['This offer is open until 5pm on 11 December.', '2026-12-11 17:00'],
    ['The offer expires on 11 December 2026.', '2026-12-11'],
    ['Please sign and return the contract within 5 days.', '~2026-12-06 10:12'],
    ['We are delighted to offer you the role, starting on 5 July 2027.', null],
    ['The offer is conditional on you completing your degree by 1 August 2027.', null],
    ['Please send your references by 10 December.', null],
  ]);
});

test('when: a zone is honoured, one that can’t be trusted leaves the day alone', () => {
  const july = new Date(2026, 6, 1, 9).getTime();
  check('test', [
    ['The test closes on 4 December at 17:00 CET.', utc('2026-12-04T16:00Z')],
    ['The test closes on 10 July at 17:00 BST.', utc('2026-07-10T16:00Z'), { sentAt: july }],
    ['The test closes on 10 July at 17:00 CEST.', utc('2026-07-10T15:00Z'), { sentAt: july }],
    ['The test closes on 10 July at 17:00 EDT.', utc('2026-07-10T21:00Z'), { sentAt: july }],
    ['The test closes on 10 July at 17:00 ET.', utc('2026-07-10T21:00Z'), { sentAt: july }],
    ['The test closes on 4 December at 17:00 ET.', utc('2026-12-04T22:00Z')],
    ['The test closes at 23:59 on 4 December (UTC).', utc('2026-12-04T23:59Z')],
    ['The test closes on 4 December at 17:00 GMT+1.', utc('2026-12-04T16:00Z')],
    ['The test closes on 4 December at 17:00 GMT / 18:00 CET.', utc('2026-12-04T17:00Z')],
    ['All times are in CET.\nThe test closes on 4 December at 17:00.', utc('2026-12-04T16:00Z')],
    ['The test closes on 4 December at 23:59 your local time.', '2026-12-04 23:59'],
    // India's, Israel's or Ireland's; a clock nobody is on in July; two times that aren't one.
    ['The test closes on 4 December at 17:00 IST.', '2026-12-04'],
    ['The test closes on 4 December at 5pm Singapore time.', '2026-12-04'],
    ['The test closes on 10 July at 17:00 EST.', '2026-07-10', { sentAt: july }],
    ['The test closes on 4 December at 17:00 BST.', '2026-12-04'],
    ['The test closes on 4 December at 17:00 GMT / 17:30 CET.', '2026-12-04'],
    // A testing system means GMT in July; a person in Britain means the clock on the wall.
    ['The test closes on 10 July at 17:00 GMT.', utc('2026-07-10T17:00Z'), { sentAt: july, from: HACKERRANK }],
    ['The test closes on 10 July at 17:00 GMT.', '2026-07-10', { sentAt: july, from: UK }],
  ]);
});

test('when: days are the calendar’s, over a change of the clocks', () => {
  // Britain's go forward on 28 March 2027 and back on 31 October; New York's on 14 March and 7 November.
  const at = (m, d) => new Date(2027, m, d, 10, 12).getTime();
  check('test', [
    ['Please complete the test within 5 days.', '~2027-03-30 10:12', { sentAt: at(2, 25) }],
    ['Please complete the test by 23:59 on 28 March.', '2027-03-28 23:59', { sentAt: at(2, 25) }],
    ['Please complete the test within 7 days.', '~2027-11-01 10:12', { sentAt: at(9, 25) }],
    ['Please complete the test by 5pm on Sunday 31 October.', '2027-10-31 17:00', { sentAt: at(9, 25) }],
    ['Please complete the test within 5 days.', '~2027-03-17 10:12', { sentAt: at(2, 12) }],
  ]);
});

/* --------------------------------------------------------------- links */

const LINK = 'https://www.hackerrank.com/test/4k2j/login';
const due = '<p>Please complete the test by 4 December.</p>';
/** What read() keeps of an email's links: the address, 'in the email' (one it doesn't trust or can't choose), or ''. */
const link = (html, over = {}) => {
  const body = due + html;
  const r = when.read({
    kind: 'test',
    subject: '',
    text: T.plainText(body),
    html: body,
    sentAt: SENT,
    from: HACKERRANK,
    ...over,
  });
  return r.link || (r.mail ? 'in the email' : '');
};
const a = (href, words) => `<a href="${href}">${words}</a>`;

test('when: a link is kept on a testing system, or on the sender’s or the employer’s own site', () => {
  assert.equal(link(a(LINK, 'Start test')), LINK);
  assert.equal(
    link(
      `<table><td class="b"><a style="color:#fff" target=_blank href='${LINK}?a=1&amp;b=2'><b>Take the test</b></a></td></table>`,
    ),
    `${LINK}?a=1&b=2`,
  );
  assert.equal(link(`<p>Start here: ${LINK}.</p>`), LINK, 'an address in the text');
  // A tracking redirect on the system's own domain.
  assert.equal(link(a('https://click.hackerrank.com/f/a/xyz', 'Start test')), 'https://click.hackerrank.com/f/a/xyz');
  const own = 'https://assess.imc-example.com/start/77';
  assert.equal(link(a(own, 'Begin your assessment'), { from: HR }), own, 'the sender’s own');
  const theirs = 'https://tests.acme.co.uk/ada';
  assert.equal(
    link(a(theirs, 'Open the test'), { employer: { domains: ['acme.co.uk'] } }),
    theirs,
    'the employer’s own',
  );
  assert.equal(link(a('https://zoom.us/j/99', 'Join the briefing')), 'in the email', 'a call is no test');
  const call = {
    kind: 'interview',
    text: 'Your interview is on 8 December at 14:00. Join: https://acme.zoom.us/j/99?pwd=x',
    sentAt: SENT,
    from: HR,
  };
  assert.equal(when.read(call).link, 'https://acme.zoom.us/j/99?pwd=x');
});

test('when: a link that isn’t the test’s, or could be anyone’s, isn’t', () => {
  for (const [html, want = '', over] of [
    [a('https://hackerrank.com.example.net/test/1', 'Start test'), 'in the email'],
    [a('https://hackerrank.com@example.net/test/1', 'Start test'), 'in the email'],
    [a('https://ada:secret@www.hackerrank.com/test/1', 'Start test'), 'in the email'],
    [a('http://www.hackerrank.com/test/1', 'Start test'), 'in the email'],
    [a('javascript:alert(1)', 'Start test')],
    [a('data:text/html,hi', 'Start test')],
    [a('https://u77.ct.sendgrid.net/ls/click?upn=abc', 'Start test'), 'in the email'],
    [a(`${LINK}?x=${'y'.repeat(2000)}`, 'Start test'), 'in the email'],
    [a('https://www.hackerrank.com/', 'HackerRank')],
    [a('https://www.hackerrank.com/unsubscribe/9', 'Unsubscribe')],
    [a('https://support.hackerrank.com/start', 'Get started')],
    [a('https://www.hackerrank.com/privacy', 'Privacy policy')],
    [`<p>To practise before you start, click ${a('https://www.hackerrank.com/tests/sample', 'here')}.</p>`],
    [a('https://www.hackerrank.com/test/4k2j/decline', 'Decline this invitation')],
    [a('https://calendar.google.com/calendar/render?x=1', 'Add to calendar')],
    [a('https://www.imc-example.com/careers', 'Our careers page'), '', { from: HR }],
    [a('https://mail.google.com/x', 'Open the test'), 'in the email', { from: [{ email: 'ada.hr@gmail.com' }] }],
    // Two tests, and nothing says which.
    [a(LINK, 'Start the numerical test') + a(`${LINK}2`, 'Start the verbal test'), 'in the email'],
    // In the thread it quotes.
    [`<blockquote>${a(LINK, 'Start test')}</blockquote>`],
    [`<div><b>From:</b> Acme<br><b>Sent:</b> Monday</div>${a(LINK, 'Start test')}`],
  ])
    assert.equal(link(html, over), want, html.slice(0, 120));
});

test('when: of two links, the one whose words start it; the same one twice is one', () => {
  const rules = a('https://www.hackerrank.com/test/4k2j/rules', 'The rules of the test');
  assert.equal(link(rules + a(LINK, 'Start test')), LINK);
  assert.equal(link(a(LINK, 'Start test') + `<p>Or paste this into your browser: ${a(LINK, LINK)}</p>`), LINK);
  assert.equal(
    link(
      `<p>To take the test, click ${a(LINK, 'here')}. For anything else, click ${a('https://www.hackerrank.com/x/1', 'here')}.</p>`,
    ),
    LINK,
  );
});

test('when: whole emails: a testing system’s, a recruiter’s own, a table of tests, a call’s invitation', () => {
  const whole = (kind, html, over = {}) => {
    const r = when.read({ kind, text: T.plainText(html), html, sentAt: SENT, now: SENT, from: HR, ...over });
    return r && [r.ask ? r.ask.map(said).join(' or ') : said(r), r.link || (r.mail ? 'in the email' : ''), r.quote];
  };
  const system = `<html><body><table><tr><td><p>Hi Ada,</p><p>You have been invited to IMC’s online assessment.</p>
    <ul><li>Duration: 90 minutes</li><li>Starts: Immediately</li><li>Ends: 08 Dec 2026, 11:59 PM GMT (UTC +00:00)</li></ul>
    <p>The link is valid until <b>08 Dec 2026, 11:59 PM GMT</b>. Finish the test in one sitting once you start.</p>
    <p><a href="${LINK}">Start Test</a></p>
    <p>Before you begin, try a <a href="https://www.hackerrank.com/tests/sample">sample test</a> or read the
    <a href="https://support.hackerrank.com/faq">FAQ</a>.</p><p>© 2026 HackerRank.
    <a href="https://www.hackerrank.com/privacy">Privacy</a> <a href="https://www.hackerrank.com/">HackerRank</a></p>
    </td></tr></table></body></html>`;
  assert.deepEqual(whole('test', system, { from: HACKERRANK }), [
    utc('2026-12-08T23:59Z'),
    LINK,
    'Ends: 08 Dec 2026, 11:59 PM GMT (UTC +00:00)',
  ]);
  const grace = `Hi Ada,

Thanks for applying to our Summer Internship. We were impressed by your CV and would
like you to complete a short take-home exercise (attached). It should take no more
than 3 hours. Please send it back to me by 5pm next Wednesday (9 December).

If you need any adjustments, let me know by Thursday.

We hope to get back to everyone by 18 December.

Best wishes,
Grace

Grace Hopper | Early Careers | Acme Ltd | +44 20 7946 0123
Our offices will be closed from 24 December to 4 January.`;
  assert.deepEqual(whole('test', grace, { from: UK }), [
    '2026-12-09 17:00',
    '',
    'Please send it back to me by 5pm next Wednesday (9 December).',
  ]);
  const rows = (
    b,
  ) => `<table><tr><th>Assessment</th><th>Deadline</th></tr><tr><td>Numerical</td><td>04.12.2026 23:59</td></tr>
    <tr><td>Situational judgement</td><td>${b}</td></tr></table>`;
  assert.equal(whole('test', rows('04.12.2026 23:59'))[0], '2026-12-04 23:59');
  assert.equal(whole('test', rows('07.12.2026 23:59'))[0], '2026-12-04 23:59 or 2026-12-07 23:59');
  const call = `<p>I’m pleased to confirm your interview:</p><table><tr><td>Date</td><td>Tuesday 8 December 2026</td></tr>
    <tr><td>Time</td><td>14:00 - 14:45</td></tr></table><p><a href="https://teams.microsoft.com/l/meetup-join/19">Join the
    meeting now</a></p><p><a href="https://teams.microsoft.com/meetingOptions/?x">Meeting options</a></p>
    <p>Please confirm by Friday 4 December.</p>`;
  assert.deepEqual(whole('interview', call).slice(0, 2), [
    '2026-12-08 14:00–14:45',
    'https://teams.microsoft.com/l/meetup-join/19',
  ]);
});

test('when: what isn’t a test, an interview or an offer has no date, and an empty email none', () => {
  assert.equal(read('received', 'Please complete the test by 4 December.'), null);
  assert.equal(read('test', ''), null);
  assert.equal(when.read(), null);
  assert.equal(when.site('click.hackerrank.com'), 'hackerrank.com');
  assert.equal(when.site('careers.acme.co.uk'), 'acme.co.uk');
});

test('when: the same in London, New York and Mumbai', { skip: !!process.env.WHEN_ZONE }, () => {
  for (const TZ of ['Europe/London', 'America/New_York', 'Asia/Kolkata'])
    execFileSync(process.execPath, ['--test', __filename], {
      env: { ...process.env, TZ, WHEN_ZONE: TZ, NODE_TEST_CONTEXT: undefined },
      stdio: 'pipe',
    });
});
