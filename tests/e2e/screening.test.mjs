// End-to-end: US sanctions declarations, "How did you hear about us?" (LinkedIn), interview availability, contact
// preferences and "Otherwise, enter N/A" boxes, on replicas of the forms they were reported on.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE, isFirefox, launch, selectedText, text, value } from './harness.mjs';

let h;

before(async () => {
  h = await launch();
  await h.setProfile(PROFILE);
});

after(() => h.close());

const state = async (page) => JSON.parse(await text(page, '#state'));

test('Databricks on Greenhouse’s job board: sanctions multi-selects and a free-text "How did you hear"', async () => {
  const original = await h.profile();
  // A British student living in the US who never filled in "How did you hear about us?".
  await h.setProfile({ personal: { nationality: 'British' }, job: { referralSource: '' } });
  try {
    const page = await h.open('greenhouse-remix.html?databricks');
    await page.waitForSelector('#question_1013');
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    const s = await state(page);
    assert.equal(s.heard, 'LinkedIn', 'a blank answer is LinkedIn');
    assert.deepEqual(s.sanctions, ['None of the above']);
    assert.deepEqual(s.sanctionsFollowUp, [
      'Not applicable (i.e., I selected “none of the above” for the prior question)',
    ]);
    assert.equal(s.source, 'Social Media (e.g., LinkedIn, Reddit, Discord, Facebook, X, Instagram)');
    assert.ok(!r.unmatched.some((label) => /sanction|heard/i.test(label)), JSON.stringify(r.unmatched));
    await page.close();

    // Without a nationality the declaration is left for you, and never goes to the AI.
    await h.setProfile({ personal: { nationality: '' } });
    const again = await h.open('greenhouse-remix.html?databricks');
    await again.waitForSelector('#question_1013');
    const r2 = await h.fill(again);
    const s2 = await state(again);
    assert.equal(s2.sanctions, null);
    assert.equal(s2.sanctionsFollowUp, null);
    assert.equal(r2.pending, r.pending, 'the two unanswered declarations are not among the AI’s questions');
    await again.close();
  } finally {
    await h.setProfile({ personal: original.personal, job: original.job });
  }
});

test('Pinpoint’s Singleselect and Multiselect: "How did you hear…?" and interview slots in react-select', async () => {
  const page = await h.open('pinpoint.html');
  await page.waitForSelector('#application_form_application_answers_attributes_12_text_answer');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  const s = await state(page);
  const slots = JSON.parse(await text(page, '#slots'));
  assert.equal(s.application_form_application_answers_attributes_11_text_answer, 'Linkedin');
  // Monday 10–11 and Tuesday 2–3 fit weekdays 8am–8pm; Wednesday 6:30–9pm and Saturday don't.
  assert.deepEqual(s.application_form_application_answers_attributes_12_text_answer, slots.slice(0, 2));
  assert.deepEqual(r.unmatched, []);
  await page.close();
});

test('A follow-up waits for the list above it, its menu closed until it is asked', async () => {
  const original = await h.profile();
  const british = {
    personal: { nationality: 'British' },
    job: { workCountries: 'United Kingdom', startDate: '2027-07-01' },
    education: [{ school: 'University College London', degree: 'BSc', field: 'Economics', endDate: '2027-06' }],
  };
  await h.setProfile(british);
  try {
    const page = await h.open('greenhouse-remix.html?followups');
    await page.waitForSelector('#question_207');
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    const s = await state(page);
    assert.deepEqual([s.right, s.sponsor], ['No', 'Yes'], 'a starred list with no “N/A” asks everyone');
    assert.deepEqual([s.firm, s.which, s.details], [null, null, null], 'nobody has answered the one they hang on');
    assert.equal(s.held, 'Other');
    assert.match(s.status, /^British citizen\. I don’t have the right to work in the United States/);
    assert.equal(s.intake, 'September 2027');
    // Norwest: the box under the list is about it, though the list's own input is far deeper in the page than the box.
    assert.equal(s.employer, 'Yes');
    assert.match(s.explain, /^I don’t have the right to work in the United States and would need visa sponsorship/);
    // Oxford Economics: a BSc by the question, a subject once the list is open.
    assert.equal(s.studying, 'Economics');
    // General Matter: none of the three is true of someone British, and the reason doesn't say to choose the nearest.
    assert.equal(s.person, null);
    const { rows } = await h.bg((id) => globalThis.JTFBackground.sheets.read(id), await h.tabId(page));
    assert.match(rows.find((x) => /US person status/.test(x.question)).whyWords, /none of its choices is true of you/);
    assert.equal(await page.$$eval('.select__menu', (menus) => menus.length), 0, 'every menu closed again');
    await page.close();
  } finally {
    await h.setProfile({ personal: original.personal, job: original.job, education: original.education });
  }
});

test('Accenture on Pinpoint: degree results from an average mark, "Other" for a GPA, the age question', async () => {
  const original = await h.profile();
  // A British second-year at UCL who needs no sponsor, wrote "68%" as their grade and no class, and (to tell the two
  // apart) has no right to work but is over 18.
  const ucl = {
    school: 'University College London',
    degree: 'BSc',
    field: 'Economics',
    gpa: '68%',
    classification: '',
    location: 'London, UK',
    startDate: '2025-09',
    endDate: '2028-06',
  };
  await h.setProfile({
    address: { ...original.address, city: 'London', state: '', postalCode: 'WC1E 6BT', country: 'United Kingdom' },
    job: { ...original.job, authorized: 'No', over18: 'Yes' },
    eeo: { ...original.eeo, carer: 'Yes', careLeaver: 'No', refugee: 'No' },
    education: [ucl],
  });
  const open = async () => {
    const page = await h.open('pinpoint-accenture.html');
    await page.waitForSelector('#application_form_application_answers_attributes_12_text_answer');
    return page;
  };
  try {
    let page = await open();
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    let s = await state(page);
    assert.equal(s[0], 'Yes', 'a penultimate-year student graduating in 2028');
    assert.equal(s[2], 'Degree');
    assert.equal(s[4], 'Bachelor of Science (BSc)');
    assert.equal(s[6], 'University College London (UCL)');
    assert.equal(s[8], 'Economics');
    assert.equal(s[10], '1 September 2025');
    assert.equal(s[11], '1 June 2028');
    assert.equal(s[12], 'Upper Second-Class Honours (2:1)', '68% at a UK university is a 2:1');
    assert.equal(s[13], undefined, 'no "If you selected other…" box for a class the list has');
    assert.equal(s[14], 'No', 'no postgraduate qualification');
    assert.equal(s[42], 'Yes', '"…legally entitled to work. Are you at least 18 years of age?" asks your age');
    assert.equal(s[40], 'Primary carer for a close relative ', 'special circumstances from your caring answer');
    assert.equal(s[1], undefined, 'the office-days requirement is an acknowledgement, left for you');
    assert.equal(s[43], undefined, 'so is the declaration');
    assert.equal(r.consents, 2);
    await page.close();

    // A GPA no UK class names: "Other", and the grade in the box that appears for it.
    await h.setProfile({
      education: [{ ...ucl, gpa: '3.9/4.0', location: 'Boston, MA', school: 'Boston University' }],
    });
    await h.setSettings({ consents: true });
    page = await open();
    await h.fill(page);
    s = await state(page);
    assert.equal(s[12], 'Other');
    assert.equal(s[13], 'GPA 3.9/4.0');
    assert.equal(s[1], 'Yes, I understand ', 'acknowledged once "Tick acknowledgement boxes" is on');
    assert.equal(s[43], 'Yes I confirm with this statement');
    // "Other" is no classification to learn for someone whose grade is a GPA.
    const { suggestions } = await h.handler('jtf:learn', page);
    assert.ok(!suggestions.some((x) => /classification|gpa/.test(x.path || '')), JSON.stringify(suggestions));
    await page.close();
  } finally {
    await h.setSettings({ consents: false });
    await h.setProfile({
      address: original.address,
      job: original.job,
      eeo: original.eeo,
      education: original.education,
    });
  }
});

test('Teamtailor (Alloyed): "How did you hear about Alloyed?" and interview slots in menus of ticks', async () => {
  const original = await h.profile();
  // Free from noon: the afternoon slots fit, the mornings don't.
  await h.setProfile({ job: { referralSource: '' }, availability: { ...original.availability, from: '12:00' } });
  try {
    const page = await h.open('teamtailor.html');
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    const s = await state(page);
    assert.equal(s['How did you hear about Alloyed?'], 'LinkedIn', 'LinkedIn alone, in a menu that takes several');
    const slots = await page.$$eval('#dropdown-12 [role="menuitemcheckbox"]', (items) =>
      items.map((i) => i.textContent.trim()),
    );
    const afternoons = slots.filter((t) => / - PM$/.test(t));
    assert.equal(afternoons.length, 7);
    assert.deepEqual(s['1st Stage Video Interview Availability (Multiple Choice)'], afternoons);
    assert.equal(
      await page.$eval('#dropdown-12', (m) => m.classList.contains('hidden')),
      true,
      'the menu is closed again',
    );
    assert.ok(!r.unmatched.some((label) => /availab|hear/i.test(label)), JSON.stringify(r.unmatched));
    // Filling again keeps them.
    const refill = await h.fill(page);
    assert.equal(refill.filled, 0, JSON.stringify(refill));
    await page.close();
  } finally {
    await h.setProfile({ job: original.job, availability: original.availability });
  }
});

test('SuccessFactors (Moody’s): communication preference, a personal relationship, "Otherwise, enter N/A"', async () => {
  const original = await h.profile();
  await h.setProfile({
    personal: { nationality: 'British' },
    compliance: { ...original.compliance, relatives: 'No' },
  });
  try {
    const page = await h.open('successfactors-questions.html');
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    assert.equal(await selectedText(page, '#q_comm'), 'Email');
    assert.equal(await selectedText(page, '#q_rel'), 'No');
    assert.equal(await value(page, '#q_rel_name'), 'N/A');
    assert.equal(await selectedText(page, '#q_source'), 'LinkedIn');
    assert.equal(await selectedText(page, '#q_sanctions'), 'No');
    assert.equal(await value(page, '#q_avail'), 'Weekdays, 8am–8pm');
    await page.close();
  } finally {
    await h.setProfile({ personal: original.personal, compliance: original.compliance });
  }
});

test(
  'settings: interview availability, contact preference and the LinkedIn default are shown and saved',
  { skip: isFirefox && 'uses Playwright page APIs' },
  async () => {
    const original = await h.profile();
    await h.setProfile({ job: { referralSource: '' } });
    const page = await h.context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      await page.goto(h.extUrl('options/options.html#work'));
      const day = (d) => `input[name="availability.days-${d}"]`;
      await page.waitForSelector(day('mon'));
      const ticked = await page.$$eval('[name^="availability.days-"]', (boxes) => boxes.map((b) => b.checked));
      assert.deepEqual(ticked, [true, true, true, true, true, false, false], 'weekdays by default');
      assert.equal(await page.getAttribute('input[name="job.referralSource"]', 'placeholder'), 'LinkedIn');
      await page.uncheck(day('mon'));
      await page.check(day('sat'));
      await page.fill('[name="job.departments"]', 'Research, Data');
      await page.fill('[name="job.satScore"]', '1380/1600');
      await page.selectOption('[name="job.furtherEducation"]', 'Considering');
      await page.click('#nav a[href="#writing"]');
      await page.fill('[name="job.languageMonths"]', 'Java: 0\nJavaScript: 12');
      await page.click('#nav a[href="#work"]');
      await page.fill('input[name="availability.from"]', '09:30');
      await page.fill('textarea[name="availability.unavailable"]', '12–23 January 2027 (exams)');
      await page.click('#nav a[href="#personal"]');
      await page.selectOption('select[name="contact.preferredContact"]', 'Phone');
      await page.waitForSelector('#save-state.saved');
      await page.waitForTimeout(500);
      const p = await h.profile();
      assert.deepEqual(p.availability, {
        days: 'Tue, Wed, Thu, Fri, Sat',
        from: '09:30',
        to: '20:00',
        unavailable: '12–23 January 2027 (exams)',
      });
      assert.equal(p.contact.preferredContact, 'Phone');
      assert.equal(p.job.satScore, '1380/1600');
      assert.equal(p.job.furtherEducation, 'Considering');
      assert.equal(p.job.departments, 'Research, Data');
      assert.equal(p.job.languageMonths, 'Java: 0\nJavaScript: 12');
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
      await h.setProfile({ availability: original.availability, contact: original.contact, job: original.job });
    }
  },
);

test('saved screening facts drive both preview and fill, with no guess for an omitted language', async () => {
  const original = await h.profile();
  const achievements = 'I built a data catalogue. I also designed an internship programme.';
  const page = await h.open('screening-profile.html');
  try {
    await h.setProfile({
      personal: { hometown: 'Chester' },
      contact: { alternateEmail: 'example.other@example.com' },
      job: {
        satScore: '1350/1600',
        languageMonths: 'C++: 7\nC#: 0',
        strongestLanguage: 'C++',
        departments: 'Research, Data, Operations',
        achievements,
      },
    });
    const read = () =>
      page.$eval('form', (form) =>
        Array.from(form.querySelectorAll('input:not([type=radio]),select,textarea'), (e) => e.value).concat(
          form.querySelector('input:checked')?.value || '',
          document.body.dataset.submitted || '',
        ),
      );
    const before = await read();
    const { map } = await h.handler('jtf:pagemap', page, { values: 'redacted' });
    assert.deepEqual(await read(), before);
    assert.equal(map.fields.length, 11);
    assert.deepEqual(
      map.fields.map((f) => f.rules.type),
      [
        'email.alternate',
        'address.hometown',
        'edu.satScore',
        'job.languageMonths',
        'job.languageMonths',
        'job.languageMonths',
        'job.departments',
        'job.departments',
        'job.departments',
        'job.strongestLanguage',
        'job.achievements',
      ],
    );
    assert.equal(map.fields.filter((f) => f.rules.status === 'ok').length, 10);
    assert.doesNotMatch(JSON.stringify(map), /Chester|example\.other|catalogue/);
    await h.fill(page);
    assert.deepEqual(await read(), [
      'example.other@example.com',
      'Chester',
      '1350 out of 1600',
      '6–9 months',
      'Less than 3 months',
      '',
      'Research',
      'Data',
      'C++',
      achievements,
      'data',
      '',
    ]);
  } finally {
    await page.close();
    await h.setProfile({ personal: original.personal, contact: original.contact, job: original.job });
  }
});

test('starred boxes about a case that isn’t yours take “N/A”: Capula’s “If you have selected ‘Other’…”', async () => {
  const original = await h.profile();
  await h.setProfile({ ...PROFILE, compliance: { ...PROFILE.compliance, previouslyEmployed: 'No' } });
  try {
    const page = await h.open('not-yours.html');
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    assert.equal(await value(page, '#school'), 'University of Cambridge');
    for (const box of ['#other', '#details', '#referred']) assert.equal(await value(page, box), 'N/A', box);
    assert.equal(await value(page, '#more'), '', 'a box the page doesn’t insist on is left alone');
    assert.equal(await value(page, '#heard'), 'LinkedIn');
    // The job alerts under it have a form of their own: nothing goes in, and nothing in it is left for you to do.
    assert.equal(await value(page, '#alert_email'), '');
    assert.equal(r.emptyRequiredCount, 0);
    await page.close();

    const summed = await h.open('not-yours.html?sum');
    await h.fill(summed);
    assert.equal(await value(summed, '#sum'), '', 'a sum that keeps robots out is yours');
    const left = await h.bg(
      async ([tabId, profile]) => {
        const settings = await globalThis.JTF.store.getSettings();
        const [f] = await globalThis.JTFBackground.callFrames(tabId, 'problems', [{ profile, settings }]);
        return f.items.map((it) => [it.question, it.why]);
      },
      [await h.tabId(summed), await h.profile()],
    );
    assert.deepEqual(left, [['Security Check * 10 × 4 =', 'human']]);
    await summed.close();
  } finally {
    await h.setProfile(original);
  }
});

test('Lever (D.A. Davidson): five employers wanted of someone with two, "N/A" in the rest as the form says', async () => {
  const original = await h.profile();
  const job = (company, title, startDate, endDate, current) => ({
    ...{ company, title, startDate, endDate, current, location: 'London, UK', description: 'Sector notes.' },
    ...{ employerPhone: '', reasonForLeaving: '' },
  });
  await h.setProfile({
    experience: [
      job('Finch & Partners', 'Summer Analyst Intern', '2025-07', '2025-08', false),
      job('Economics Society', 'Treasurer', '2025-09', '', true),
    ],
  });
  try {
    const page = await h.open('lever-employment.html');
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    const card = (n) => `[name="cards[980aae51-27b1-4928-ab12-3b6d14769972][field${n}]"]`;
    const rows = await page.evaluate(
      (names) => names.map((q) => (document.querySelector(`${q}:checked`) || document.querySelector(q)).value),
      Array.from({ length: 46 }, (_, n) => card(n)),
    );
    assert.equal(rows[1], 'Finch & Partners');
    assert.equal(rows[10], 'Economics Society');
    assert.equal(rows[15], 'Present', 'a job you still have');
    assert.deepEqual([rows[2], rows[9], rows[11], rows[18]], ['', '', '', ''], 'theirs to know: yours to add');
    for (const from of [19, 28, 37])
      assert.deepEqual(rows.slice(from, from + 9), ['N/A', 'N/A', 'No', 'N/A', 'N/A', 'N/A', 'N/A', 'N/A', 'N/A']);
    await page.close();
  } finally {
    await h.setProfile(original);
  }
});
