// Public application survey follow-up. Fixtures contain fictional employment and education records.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');
const { fields, decide, matcher } = load();
const context = { jobContext: true, today: new Date(2026, 9, 2) };
const page = (p, ds, planOpts) => decide.page(ds, p, { context, planOpts });
const ask = (p, label, kind = 'radio', options = opts('Yes', 'No')) => page(p, [desc(label, { kind, options })])[0];
const old = {
  company: 'Example Partners',
  title: 'Summer Analyst Intern',
  startDate: '2025-07',
  endDate: '2025-08',
  current: false,
  employerPhone: '+44 20 7946 0101',
  reasonForLeaving: 'Placement completed',
};
const current = {
  company: 'UCL Economics Society',
  title: 'Treasurer',
  startDate: '2025-09',
  current: true,
  employerPhone: '+44 20 7946 0102',
  reasonForLeaving: 'Outdated note',
};
function profile() {
  const p = fields.createProfile();
  p.experience = [{ ...old }, { ...current }];
  p.contact.phone = '+44 7700 900123';
  p.education = [
    {
      school: 'University College London',
      degree: 'BSc',
      field: 'Economics',
      startDate: '2024-09',
      endDate: '2027-06',
    },
  ];
  p.job.startDate = '2027-06-28';
  p.job.referralSource = 'Trackr';
  p.address.city = 'London';
  p.address.country = 'United Kingdom';
  return p;
}
const note =
  'Please provide your employment history below. If you have not had 4 employers, please fill what you can and write "N/A" for the remainder of your answers.';
const work = (label, extra = {}) => desc({ label, section: 'Employment' }, { required: true, ...extra });
function history(instruction = note) {
  const ds = [work(instruction, { kind: 'radio', options: opts('I have read this') })];
  for (let i = 1; i <= 4; i++)
    ds.push(
      work(i + '. Employer Name'),
      work('Employer Phone Number'),
      work('Is this your current employer?', { kind: 'radio', options: opts('Yes', 'No') }),
      work('Employment End Date (MM/YYYY)'),
      work('Reason for Leaving', { kind: 'textarea' }),
    );
  return ds;
}

test('saved employer details stay with their job and do not use the applicant’s number', () => {
  const p = profile();
  const ds = history();
  ds[2] = work('Employer Phone Number', { kind: 'tel', inputType: 'tel', autocomplete: 'tel' });
  const rows = page(p, ds);
  assert.deepEqual(
    rows.slice(1, 6).map((r) => r.text),
    [old.company, old.employerPhone, 'No', '08/2025', old.reasonForLeaving],
  );
  assert.deepEqual(
    rows.slice(6, 11).map((r) => r.text),
    [current.company, current.employerPhone, 'Yes', 'Present', undefined],
  );
  // A box that isn't required, or takes the date in parts, is left as it is.
  assert.equal(ds[9].signals.label, 'Employment End Date (MM/YYYY)');
  ds[9].required = false;
  assert.equal(page(p, ds)[9].text, undefined);
  delete p.experience[0].employerPhone;
  delete p.experience[0].reasonForLeaving;
  const upgraded = fields.upgradeProfile(p);
  assert.equal(upgraded.experience[0].employerPhone, '');
  assert.equal(upgraded.experience[0].reasonForLeaving, '');
  const missing = page(upgraded, history());
  for (const i of [2, 5]) {
    assert.equal(missing[i].action, 'missing');
    assert.ok(!missing[i].ai);
    assert.ok(decide.hidesAnswer(missing[i].type));
  }
  assert.notEqual(ask(p, 'Employer Phone Number', 'text', null).action, 'fill');
  assert.notEqual(ask(p, 'Reason for leaving', 'textarea', null).action, 'fill');
});

test('N/A needs an explicit instruction and complete, numbered, adjacent rows in one employment section', () => {
  const p = profile();
  const ds = history();
  for (const offset of [11, 16])
    assert.deepEqual(
      page(p, ds)
        .slice(offset, offset + 5)
        .map((r) => r.text),
      ['N/A', 'N/A', 'No', 'N/A', 'N/A'],
    );
  for (const mutate of [
    (d) => {
      d[0] = work('Please provide your employment history below.');
    },
    (d) => {
      d[0] = work(note.replace('write "N/A"', 'do not write "N/A"'));
    },
    (d) => {
      d[0].signals.section = 'Other information';
    },
    (d) => {
      d[0].formIndex = 4;
    },
    (d) => {
      d[11] = work('6. Employer Name');
    },
    (d) => {
      d.splice(16);
    },
    (d) => {
      d[13].formIndex = 7;
    },
  ]) {
    const altered = history();
    mutate(altered);
    assert.ok(
      page(p, altered)
        .slice(11)
        .every((r) => r.text === undefined),
    );
  }
  p.experience = [fields.blankExperience()];
  assert.ok(page(p, ds).every((r) => r.text !== 'N/A'));
});

test('one imported job detail protects its entire row while other unused rows still follow instructions', () => {
  const p = profile();
  const ds = history();
  for (const occupied of [11, 12, 13, 14, 15]) {
    const rows = page(p, ds, { workFieldState: (i) => ({ occupied: i === occupied, writable: i !== 17 }) });
    assert.ok(rows.slice(11, 16).every((r) => r.text === undefined));
    assert.equal(rows[16].text, 'N/A');
    assert.equal(rows[17].text, undefined);
    assert.equal(rows[18].text, 'No');
  }
  ds[12].required = false;
  ds[14].kind = 'date';
  ds[15].maxLength = 2;
  assert.deepEqual(
    page(p, ds)
      .slice(11, 16)
      .map((r) => r.text),
    ['N/A', undefined, 'No', undefined, undefined],
  );
});

test('a current-employer choice in an unused numbered slot prefers N/A and rejects ambiguous alternatives', () => {
  const p = profile();
  const ds = history();
  const radio = ds[13];
  radio.options = opts('No', 'Yes', 'Not applicable');
  assert.equal(page(p, ds)[13].text, 'Not applicable');
  radio.options = opts('Select...', 'No', 'Yes');
  assert.deepEqual(page(p, ds)[13].picked, [1]);
  radio.options[1].disabled = true;
  assert.equal(page(p, ds)[13].text, undefined);
  radio.options = opts('Yes', 'No, this is a former employer');
  assert.equal(page(p, ds)[13].text, undefined);
  radio.options = opts('Yes', 'No');
  radio.required = false;
  assert.equal(page(p, ds)[13].text, undefined);
  radio.required = true;
  radio.signals.label = 'Is this your current employer and can we contact them?';
  assert.equal(page(p, ds)[13].text, undefined);
});

test('positive evidence for leadership and current university memberships stays scoped to the organisation', () => {
  const p = profile();
  const leader =
    'Have you ever held, or do you currently hold, any leadership roles through employment, volunteer work, or university organizations such as clubs or societies?';
  const member = 'Are you currently a member of any university organizations, such as clubs or societies?';
  assert.equal(ask(p, leader).text, 'Yes');
  assert.equal(ask(p, member).text, 'Yes');
  p.experience[1].company = 'Example Economics Society';
  assert.equal(ask(p, member).text, undefined);
  p.experience[1].company = current.company;
  p.experience[1].current = false;
  assert.equal(ask(p, member).text, undefined);
  p.experience.pop();
  assert.equal(ask(p, leader).text, undefined);
});

test('prior internships count completed placements once, never years, a current job or a speculative zero', () => {
  const p = profile();
  const q = 'How many prior internships have you had?';
  const count = () => ask(p, q, 'radio', opts('0', '1', '2', '3+')).text;
  assert.equal(count(), '1');
  p.experience.push({ ...old });
  assert.equal(count(), '1');
  p.experience.push({ ...old, company: 'A different employer' });
  assert.equal(count(), '2');
  p.experience[0].endDate = '';
  assert.equal(count(), undefined);
  p.experience = [current];
  assert.equal(count(), undefined);
  assert.equal(ask(p, 'Do you have relevant internship experience at a proprietary trading firm?').text, undefined);
});

test('event and employee referral follow-ups depend on the saved source, not a guessed name', () => {
  const p = profile();
  const q = 'Did you hear about us from one of these events?';
  const events = opts('Edinburgh Careers Fair', 'London Careers Fair', 'None');
  const referral =
    'Have you been referred by a Hypersonica employee? If yes, please write their name and how you know them';
  assert.equal(ask(p, q, 'checkboxes', events).text, 'None');
  assert.equal(ask(p, referral, 'textarea', null).text, 'No');
  p.job.referralSource = 'University fair';
  assert.equal(ask(p, q, 'checkboxes', events).text, undefined);
  for (const source of ['', 'Employee referral', '-']) {
    p.job.referralSource = source;
    assert.equal(ask(p, referral, 'textarea', null).text, undefined);
  }
});

test('study status, degree list and full-time start use the candidate’s actual degree and dates', () => {
  const p = profile();
  const status = () =>
    ask(
      p,
      'Please select the option below which most applies to you.',
      'select',
      opts(
        'I have graduated from higher education',
        'I am a school leaver',
        'I am currently undertaking higher education (i.e. university)',
      ),
    ).text;
  const degree = 'What degree(s) have you or will you obtain by your graduation date?';
  const start =
    'Please enter the date you will be completed with your schooling and wanting to begin a FT position with a firm.';
  assert.match(status(), /currently undertaking/);
  assert.equal(ask(p, degree, 'textarea', null).text, 'BSc in Economics');
  assert.equal(ask(p, start, 'textarea', null).text, '28 June 2027');
  p.education[0].endDate = '2025-06';
  assert.match(status(), /graduated/);
  p.education = [];
  assert.equal(status(), undefined);
  assert.equal(ask(p, degree, 'textarea', null).text, undefined);
});

test('the designated office needs known location and willingness to work on site', () => {
  const p = profile();
  const q = 'Are you able to work at the designated office location and follow the required hybrid/in-office schedule?';
  const field = desc(q, { kind: 'select', options: opts('Yes', 'No') });
  const answer = (jobLocation) => decide.page([field], p, { context: { ...context, jobLocation } })[0].text;
  assert.equal(matcher.classify(field).type, 'job.workIn');
  assert.equal(answer('London'), undefined);
  p.job.onsite = 'Yes';
  assert.equal(answer('London'), 'Yes');
  assert.equal(answer(''), undefined);
  assert.equal(answer('London / Paris'), undefined);
  p.job.relocate = 'No';
  assert.equal(answer('Edinburgh'), 'No');
});
