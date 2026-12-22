'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');

const { fields, decide } = load();
function student() {
  const p = fields.createProfile();
  p.education = [
    {
      degree: 'BSc',
      school: 'University College London',
      location: 'London, UK',
      field: 'Economics',
      startDate: '2024-09',
      endDate: '2027-06',
    },
  ];
  Object.assign(p.address, { city: 'London', country: 'United Kingdom' });
  p.job.startDate = '2027-06-28';
  return p;
}

function ask(p, question, options, title = '') {
  const [row] = decide.page([desc(question, options ? { kind: 'select', options } : { kind: 'textarea' })], p, {
    context: { jobContext: true, today: new Date(2026, 9, 2) },
    planOpts: { title },
  });
  return row;
}

test('an enrolment summary covers all requested details and refers to a current course', () => {
  const p = student();
  const status = 'Are you currently enrolled in an accredited undergraduate or graduate degree program?';
  const summary =
    "Are you currently enrolled in an accredited undergraduate or graduate program? What's the name of the school / program? What is your expected graduation month and year for your current degree program?";
  const earned = 'Degree or Certification Earned';
  // A university in the UK or Ireland gives degrees only when recognised (Hasbro, Anthelion); one elsewhere may not be.
  assert.equal(ask(p, status, opts('No', 'Yes')).text, 'Yes');
  p.education[0].location = 'Austin, TX';
  assert.equal(ask(p, status, opts('No', 'Yes')).text, undefined, 'a name cannot prove accreditation');
  assert.ok(!ask(p, status, opts('No', 'Yes')).ai);
  assert.equal(ask(p, summary).text, undefined);
  p.education[0].accredited = 'No';
  assert.equal(ask(p, status, opts('No', 'Yes')).text, 'No');
  assert.equal(ask(p, summary).text, undefined);
  p.education[0].accredited = 'Yes';
  assert.equal(ask(p, status, opts('No', 'Yes')).text, 'Yes');
  assert.equal(
    ask(p, summary).text,
    'Yes. BSc in Economics at University College London, expected graduation in June 2027.',
  );
  assert.equal(ask(p, earned).text, 'BSc (in progress)');
  p.education[0].endDate = '2027';
  assert.equal(ask(p, summary).text, undefined, 'no invented month');
  p.education[0].endDate = '2026-06';
  assert.equal(ask(p, status, opts('No', 'Yes')).text, undefined);
  assert.equal(ask(p, summary).text, undefined);
  assert.equal(ask(p, earned).text, 'BSc');
  Object.assign(p.education[0], { startDate: '2027-09', endDate: '2030-06' });
  assert.equal(ask(p, summary).text, undefined);
  assert.equal(ask(p, earned).text, undefined);
  assert.equal(ask(p, status, opts('No', 'Yes')).text, undefined);
});

test('residence and study location must agree before selecting a combined region', () => {
  const p = student();
  const q = 'Please confirm the region you are currently situated and studying in';
  const regions = opts('Europe', 'UK', 'North America');
  assert.equal(ask(p, q, regions).text, 'UK');
  p.education[0].location = 'Rome, Italy';
  assert.equal(ask(p, q, regions).text, undefined);
  p.education[0].location = 'London, UK';
  p.education[0].endDate = '2025-06';
  assert.equal(ask(p, q, regions).text, undefined);
});

test('finishing the current course before an internship is different from currently being enrolled', () => {
  const p = student();
  const title = 'Summer 2027 Internship';
  const yn = opts('Yes', 'No');
  for (const q of [
    'Will you remain enrolled in your academic program for the full duration of the internship or co-op?',
    'Will you be returning to school at the end of the internship to continue academic studies for at least one quarter/semester',
    'Are you currently enrolled in a university or program and will return to the program upon completion of internship?',
  ]) {
    // Cloudflare: the degree ends in June 2027 and the internship is that summer.
    p.education[0].endDate = '2027-06-15';
    assert.equal(ask(p, q, yn, title).text, 'No');
    assert.equal(ask(p, q, yn).text, 'No', 'from the date you can start, when no year is named');
    assert.equal(ask(p, q, yn, 'Internship 2028').text, 'No');
    assert.equal(ask(p, q, yn, 'Internship 2026/2027').text, undefined);
    p.education[0].endDate = '2027-07';
    assert.equal(ask(p, q, yn, title).text, 'No', 'it ends during it');
    p.education[0].endDate = '2028-06';
    assert.equal(ask(p, q, yn, title).text, 'Yes', 'a year of it still to come');
    p.education[0].endDate = '2027-10';
    assert.equal(ask(p, q, yn, title).text, undefined, 'too soon after to say');
    assert.ok(!ask(p, q, yn, title).ai);
    p.education[0].endDate = '2027-06-15';
    p.education.push({ ...p.education[0], degree: 'MSc', startDate: '2027-09', endDate: '2028-06' });
    assert.equal(ask(p, q, yn, title).text, undefined);
    p.education.pop();
    p.job.furtherEducation = 'Considering';
    assert.equal(ask(p, q, yn, title).text, undefined);
    p.job.furtherEducation = '';
  }
});

test('further study plans come only from an explicit answer and distinguish considering from committed', () => {
  const p = student();
  const q =
    'Are you considering or committed to pursuing further education immediately after completing your current academic studies?';
  const options = opts(
    'No',
    'I am considering further education after my current program',
    'I have committed to another degree after my current program',
  );
  assert.equal(ask(p, q, options).text, undefined);
  for (const [i, value] of ['No', 'Considering', 'Committed'].entries()) {
    p.job.furtherEducation = value;
    assert.equal(ask(p, q, options).text, options[i].text);
    assert.equal(ask(p, q, options.slice().reverse()).text, options[i].text);
    assert.equal(
      ask(
        p,
        q,
        options.filter((_, k) => i !== k),
      ).text,
      undefined,
    );
  }
});

test('SAT and ACT totals use their own scale, never a subscore or an inferred testing history', () => {
  const p = student();
  const sat = opts('Did not take', '1540 out of 2400', '1540 out of 1600', '1530 out of 1600');
  const act = opts('Did not take/Do not recall', '33 out of 36', '32 out of 36');
  const score = (name, options) => ask(p, name + ' Score', options).text;
  assert.equal(score('SAT', sat), undefined);
  assert.equal(score('ACT', act), undefined);
  p.job.satScore = 'Did not take';
  p.job.actScore = 'Did not take';
  assert.equal(score('SAT', sat), sat[0].text);
  assert.equal(score('ACT', act), act[0].text);
  p.job.satScore = '1540/2400';
  p.job.actScore = '32';
  assert.equal(score('SAT', sat), sat[1].text);
  assert.equal(score('ACT', act), act[2].text);
  p.job.satScore = '1540';
  assert.equal(score('SAT', sat), sat[2].text);
  assert.equal(score('SAT', sat.slice().reverse()), sat[2].text);
  sat[2].disabled = true;
  assert.equal(score('SAT', sat), undefined);
  assert.ok(!ask(p, 'SAT Score', sat).ai, 'an unmatched score cannot be converted into another scale');
  assert.equal(score('SAT', opts(['1540 out of 2400', '1540'], '1530 out of 1600')), undefined);
  assert.equal(score('SAT', opts('1530', '1540')), '1540');
  assert.equal(score('SAT'), '1540');
  assert.equal(ask(p, 'SAT Math Score').text, undefined);
  assert.equal(ask(p, 'SAT Score out of 2400').text, undefined);
  p.job.actScore = '37';
  assert.equal(score('ACT'), undefined);
  p.job.satScore = '1610/1600';
  assert.equal(score('SAT'), undefined);
});

test('GPA bands respect exact thresholds and scales and never fall through to similar digits', () => {
  const p = student();
  const e = p.education[0];
  const q = 'What is your current cumulative GPA on a 4.0 scale?';
  const choice = (...options) => ask(p, q, opts(...options)).text;
  const bands = ['3.7 or Higher', '3.5 - 3.6', '3.0 - 3.4', '2.5 - 2.9', '2.4 or Below'];
  e.gpa = '3.8/4.0';
  assert.equal(choice(...bands), bands[0]);
  assert.equal(choice(...bands.slice().reverse()), bands[0]);
  assert.equal(choice(...bands.slice(1)), undefined);
  assert.equal(choice('3.8 out of 5.0', '3.8 out of 4.0'), '3.8 out of 4.0');
  assert.equal(choice('3.8 out of 5.0', '3.7 out of 4.0'), undefined);
  assert.equal(ask(p, 'GPA on a 5.0 scale', opts('3.8', '4.0', 'No GPA')).text, undefined);
  e.classification = '2:1';
  assert.equal(ask(p, 'What is your most up-to-date GPA (USA) or degree classifications (UK)?').text, '2:1');
  e.gpa = '3.9';
  assert.equal(choice('Over 3.9', '3.8 - 3.89'), undefined);
  e.gpa = '3.7';
  assert.equal(choice(...bands), bands[0]);
  e.gpa = '2.4';
  assert.equal(choice(...bands), bands[4]);
  e.gpa = '2:1';
  assert.equal(choice(...bands), undefined);
});
