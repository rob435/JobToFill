// End-to-end: the real extension filling realistic application pages, in Chromium or Firefox.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  PROFILE,
  RESUME_PDF,
  checked,
  frameWith,
  launch,
  selectedText,
  text,
  typeInto,
  until,
  value,
} from './harness.mjs';

let h;

before(async () => {
  h = await launch();
  const profileId = await h.setProfile(PROFILE);
  await h.bg(
    ([id, dataUrl]) =>
      globalThis.JTF.store.setDoc(id, 'resume', {
        name: 'Ada_Lovelace_CV.pdf',
        type: 'application/pdf',
        size: 60,
        dataUrl,
      }),
    [profileId, RESUME_PDF],
  );
});

after(() => h.close());

const fileName = (page, selector) => page.$eval(selector, (input) => (input.files[0] ? input.files[0].name : ''));

test('Greenhouse-style form: text, files, selects, EEO, education dates, custom answer', async () => {
  const page = await h.open('greenhouse.html');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  assert.equal(await value(page, '#first_name'), 'Ada');
  assert.equal(await value(page, '#last_name'), 'Lovelace');
  assert.equal(await value(page, '#email'), 'ada@example.com');
  assert.equal(await value(page, '#phone'), '+1 415 555 0100');
  assert.equal(await value(page, '#job_application_location'), 'San Francisco, CA');
  assert.equal(await fileName(page, '#resume'), 'Ada_Lovelace_CV.pdf');
  assert.equal(await fileName(page, '#cover_letter'), '', 'no cover letter file in the profile');
  assert.equal(await value(page, '#q_linkedin'), 'https://www.linkedin.com/in/ada');
  assert.equal(await value(page, '#q_website'), 'https://ada.dev');
  assert.equal(await selectedText(page, '#q_source'), 'LinkedIn');
  assert.equal(await selectedText(page, '#q_auth'), 'Yes');
  assert.equal(await selectedText(page, '#q_sponsor'), 'No');
  assert.equal(await value(page, '#q_why'), 'I love engines.');
  assert.equal(await value(page, '#school'), 'University of Cambridge');
  assert.equal(await selectedText(page, '#degree'), "Bachelor's Degree");
  assert.equal(await selectedText(page, '#discipline'), 'Mathematics');
  assert.equal(await value(page, '#edu_start_month'), '09');
  assert.equal(await value(page, '#edu_start_year'), '2012');
  assert.equal(await value(page, '#edu_end_month'), '06');
  assert.equal(await value(page, '#edu_end_year'), '2016');
  assert.equal(await selectedText(page, '#gender'), 'Female');
  assert.equal(await selectedText(page, '#hispanic'), 'No');
  assert.equal(await selectedText(page, '#veteran'), 'I am not a protected veteran');
  assert.equal(await selectedText(page, '#disability'), "I don't wish to answer");
  assert.ok(r.missing.includes('Cover letter file'), JSON.stringify(r.missing));
  await page.close();
});

test('Workday-style form: listbox buttons, automation ids, two work-history entries, radio question', async () => {
  const page = await h.open('workday.html');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  assert.equal(await text(page, '#btn-country'), 'United States of America');
  assert.equal(await value(page, '#input-1'), 'Ada');
  assert.equal(await value(page, '#input-2'), 'Lovelace');
  assert.equal(await value(page, '#input-3'), '1 Market St');
  assert.equal(await value(page, '#input-4'), 'San Francisco');
  assert.equal(await text(page, '#btn-region'), 'California');
  assert.equal(await value(page, '#input-5'), '94105');
  assert.equal(await text(page, '#btn-pdt'), 'Mobile');
  assert.equal(await value(page, '#input-7'), 'ada@example.com');
  assert.equal(await checked(page, '#prev-no'), true, 'custom answer for “previously worked for”');
  assert.equal(await text(page, '#btn-source'), 'LinkedIn', 'two-level prompt: Social Media, then LinkedIn');

  assert.equal(await value(page, '#we1-title'), 'Senior Engineer');
  assert.equal(await value(page, '#we1-company'), 'Analytical Engines Inc');
  assert.equal(await value(page, '#we1-loc'), 'San Francisco, CA');
  assert.equal(await checked(page, '#we1-current'), true);
  assert.equal(await value(page, '#we1-from-m'), '03');
  assert.equal(await value(page, '#we1-from-y'), '2020');
  assert.equal(await value(page, '#we1-to-y'), '', 'a current job has no end date');
  assert.equal(await value(page, '#we1-desc'), 'Leading the engine team.');

  assert.equal(await value(page, '#we2-title'), 'Engineer');
  assert.equal(await value(page, '#we2-company'), 'Babbage Labs');
  assert.equal(await checked(page, '#we2-current'), false);
  assert.equal(await value(page, '#we2-from-m'), '08');
  assert.equal(await value(page, '#we2-from-y'), '2016');
  assert.equal(await value(page, '#we2-to-m'), '02');
  assert.equal(await value(page, '#we2-to-y'), '2020');

  assert.equal(await value(page, '#ed1-school'), 'University of Cambridge');
  assert.equal(await text(page, '#btn-degree'), 'Bachelor of Science');
  assert.equal(await value(page, '#ed1-field'), 'Mathematics');
  assert.equal(await page.$$eval('ul[role=listbox]', (lists) => lists.length), 0, 'dropdowns are closed again');
  await page.close();
});

test('Lever-style form: div labels, url fields, radio custom question, EEO', async () => {
  const page = await h.open('lever.html');
  await h.fill(page);
  assert.equal(await value(page, 'input[name=name]'), 'Ada Lovelace');
  assert.equal(await value(page, 'input[name=email]'), 'ada@example.com');
  assert.equal(await value(page, 'input[name=org]'), 'Analytical Engines Inc');
  // "Current location" is kept only once a suggestion is picked: the right San Francisco, not Cebu's.
  assert.equal(await value(page, '#location-input'), 'San Francisco, CA, USA');
  assert.match(await value(page, '#selected-location'), /"name":"San Francisco, CA, USA"/);
  assert.equal(await page.$eval('.dropdown-container', (d) => d.style.display), 'none', 'the suggestions are closed');
  assert.equal(await value(page, 'input[name="urls[LinkedIn]"]'), 'https://www.linkedin.com/in/ada');
  assert.equal(await value(page, 'input[name="urls[GitHub]"]'), 'https://github.com/ada');
  assert.equal(await value(page, 'input[name="urls[Portfolio]"]'), 'https://ada.dev');
  assert.equal(await checked(page, 'input[name="cards[abc][field0]"][value=Yes]'), true);
  assert.equal(
    await value(page, 'textarea[name=comments]'),
    PROFILE.coverLetter,
    'Lever’s box says “Add a cover letter…”',
  );
  assert.equal(await selectedText(page, 'select[name="eeo[gender]"]'), 'Female');
  assert.equal(await selectedText(page, 'select[name="eeo[race]"]'), 'Decline to self-identify');
  assert.equal(await selectedText(page, 'select[name="eeo[veteran]"]'), 'I am not a veteran');
  assert.equal(await fileName(page, '#resume-upload-input'), 'Ada_Lovelace_CV.pdf');
  await page.close();
});

test('two fills at once take turns, and Undo takes back every fill since the last Undo', async () => {
  const page = await h.open('lever.html');
  const tabId = await h.tabId(page);
  const boxes = ['name', 'email', 'phone', 'org', 'urls[LinkedIn]', 'urls[GitHub]', 'urls[Portfolio]'].map(
    (name) => `input[name="${name}"]`,
  );
  const lists = ['eeo[gender]', 'eeo[race]', 'eeo[veteran]'].map((name) => `select[name="${name}"]`);
  const empty = async () => {
    for (const box of [...boxes, 'textarea[name=comments]']) assert.equal(await value(page, box), '', box);
    for (const list of lists) assert.equal(await selectedText(page, list), 'Select ...', list);
    assert.equal(await checked(page, 'input[name="cards[abc][field0]"][value=Yes]'), false);
  };
  // The frame asked to fill twice at once (Fill pressed twice, Quick apply's second fill while the first runs).
  const fillTwice = (id) =>
    globalThis.JTF.store.getActive().then(({ profile, settings }) => {
      const fill = () =>
        globalThis.JTFBackground.callFrames(id, 'fill', [{ profile, settings, docs: {} }], [0]).then((f) => f[0]);
      return Promise.all([fill(), fill()]);
    });
  const [first, second] = await h.bg(fillTwice, tabId);
  assert.ok(first.filled >= 12, JSON.stringify(first));
  assert.equal(second.filled, 0, 'the second waited, then found every box filled');
  assert.equal(await value(page, 'input[name=name]'), 'Ada Lovelace', 'typed once, not twice over');
  assert.equal(await selectedText(page, 'select[name="eeo[gender]"]'), 'Female');
  const undone = await h.handler('jtf:undo', page);
  assert.ok(undone.undone >= first.filled - 1, JSON.stringify(undone));
  await empty();

  // Filled again after the person emptied a box: Undo goes back to before the first fill, not just the second.
  await h.fill(page);
  await typeInto(page, 'input[name=org]', '');
  const again = await h.fill(page);
  assert.equal(again.filled, 1, JSON.stringify(again));
  assert.equal(await value(page, 'input[name=org]'), 'Analytical Engines Inc');
  await h.handler('jtf:undo', page);
  await empty();

  // A fill that stops part-way with an error: what it had already filled can still be undone.
  await h.bg(
    (id) =>
      globalThis.JTF.api.scripting.executeScript({
        target: { tabId: id, frameIds: [0] },
        func: () => {
          const fill = globalThis.JTF.fill;
          const highlight = fill.highlight;
          let n = 0;
          fill.highlight = (...args) => {
            if (++n < 4) return highlight(...args);
            fill.highlight = highlight;
            throw new Error('Stopped part-way');
          };
        },
      }),
    tabId,
  );
  await h.fill(page);
  assert.equal(await value(page, 'input[name=name]'), 'Ada Lovelace');
  assert.equal(await value(page, 'textarea[name=comments]'), '', 'the fill stopped before the end');
  assert.ok((await h.handler('jtf:undo', page)).undone >= 4);
  await empty();
  await page.close();
});

test('searchable dropdowns: react-select style, async search, free-text autocomplete', async () => {
  const page = await h.open('combobox.html');
  const r = await h.fill(page);
  const chip = (id) =>
    page.$eval(`#${id}`, (input) => {
      const selected = input.closest('.field').querySelector('.select__single-value');
      return selected ? selected.textContent : '';
    });
  assert.equal(await value(page, '#first_name'), 'Ada');
  assert.equal(await chip('country'), 'United States');
  assert.equal(await chip('auth'), 'Yes');
  assert.equal(await chip('school'), 'University of Cambridge');
  assert.equal(await value(page, '#location'), 'San Francisco, CA', 'kept typed text when no suggestion matched');
  assert.equal(await value(page, '#office_pref'), '', '“preferred office” is not your location');
  assert.equal(r.failed, 0, JSON.stringify(r));
  await page.close();
});

/** The replica's own React state: what the site registered, not just what the DOM shows. */
const reactState = async (page) => JSON.parse(await text(page, '#state'));

test('Greenhouse job board with real react-select: terms, multi-select, checklists, uploads, consent', async () => {
  const original = await h.profile();
  await h.setProfile({
    education: [
      {
        school: 'University of Glasgow',
        degree: 'BSc Computer Science',
        field: 'Computer Science',
        gpa: '',
        location: 'Glasgow',
        startDate: '2023-09',
        endDate: '2027-05',
      },
    ],
    job: { locations: 'London, New York', otherOffers: 'No', nonCompete: 'None' },
    links: { linkedin: 'https://www.linkedin.com/in/ada/?isSelfProfile=true' },
  });
  try {
    const page = await h.open('greenhouse-remix.html');
    await page.waitForSelector('#first_name');
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    const s = await reactState(page);
    assert.equal(s.first, 'Ada');
    assert.equal(s.email, 'ada@example.com');
    assert.equal(s.country, 'United States +1', 'the country picker in the Phone group is the dialling code');
    assert.equal(s.phone, '415 555 0100');
    assert.equal(s.location, 'San Francisco, California, United States');
    assert.equal(s.resume, 'Ada_Lovelace_CV.pdf');
    assert.equal(s.coverLetter, undefined, 'the cover letter "Attach" button does not get the resume');
    assert.equal(s.linkedin, 'https://www.linkedin.com/in/ada/');
    assert.equal(s.nonCompete, 'None. Notice period: 2 weeks');
    assert.equal(s.sponsorship, 'No');
    assert.equal(s.school, 'University of Glasgow', 'picked from 2,466 options');
    assert.deepEqual(s.degree, ['Bachelor’s']);
    assert.equal(s.graduation, 'Spring/Summer 2027');
    assert.equal(s.offers, 'No');
    assert.equal(s.offerDetails, undefined, '"If you said yes above" stays empty after a No');
    assert.deepEqual(s.relocation.sort(), ['London', 'New York']);
    assert.deepEqual(s.offices, ['London', 'New York'], 'every preferred location in a multi-select');
    assert.equal(s.source, 'Social Media (e.g., LinkedIn, Reddit, Discord, Facebook, X, Instagram)');
    assert.deepEqual(s.notice, [], 'acknowledgements are left for you by default');
    assert.equal(r.consents, 1);
    assert.deepEqual(r.unmatched, []);
    assert.ok(r.missing.includes('Cover letter file'), JSON.stringify(r.missing));
    assert.equal(await page.$$eval('#question_1007', (els) => els[0].value), '', 'no stray search text');

    // Filling again changes nothing: every widget type reports the answer it already has.
    const refill = await h.fill(page);
    assert.equal(refill.filled, 0, JSON.stringify(refill));
    assert.deepEqual(await reactState(page), s);

    // "Learn from this page" reads react-select choices, single and multi.
    const edu = (await h.profile()).education[0];
    await h.setProfile({ education: [{ ...edu, school: '', degree: '' }] });
    const { suggestions } = await h.handler('jtf:learn', page);
    const learned = Object.fromEntries(suggestions.filter((x) => x.kind === 'profile').map((x) => [x.path, x.value]));
    assert.equal(learned['education.0.school'], 'University of Glasgow');
    assert.equal(learned['education.0.degree'], 'Bachelor’s');
    await h.setProfile({ education: [edu] });

    await h.handler('jtf:undo', page);
    const undone = await reactState(page);
    assert.equal(undone.first, '');
    assert.equal(undone.school, null, 'clearable dropdowns are cleared');
    assert.deepEqual(undone.degree, []);
    assert.deepEqual(undone.relocation, []);
    await page.close();

    await h.setSettings({ consents: true });
    const again = await h.open('greenhouse-remix.html');
    await again.waitForSelector('#first_name');
    const r2 = await h.fill(again);
    assert.equal(r2.consents, 0);
    assert.equal((await reactState(again)).notice.length, 1, 'ticked once the setting is on');
    await again.close();
  } finally {
    await h.setSettings({ consents: false });
    await h.setProfile({ education: original.education, job: original.job, links: original.links });
  }
});

test('right to work where the job is: the page’s location line or its own words, else the job found for the tab', async () => {
  const original = await h.profile();
  await h.setProfile({
    personal: { nationality: 'British' },
    address: { city: 'Glasgow', state: 'Scotland', postalCode: 'G12 8RS', country: 'United Kingdom' },
  });
  try {
    // "New York, NY" above the form: a British student is not authorized there and needs sponsorship.
    const page = await h.open('work-rights.html');
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    assert.equal(await selectedText(page, '#q_based'), 'No');
    assert.equal(await selectedText(page, '#q_sponsor'), 'Yes');
    assert.match(await value(page, '#q_context'), /don’t have the right to work in the United States/);
    assert.equal(await checked(page, '#us-no'), true, 'never “Yes, but I will need visa sponsorship”');
    assert.equal(await selectedText(page, '#q_london'), 'No', 'Glasgow is not London');
    await page.close();
    // No location line, but the posting says "This role is based in our London office.": the UK answers.
    const said = await h.open('work-rights.html?said=1');
    await h.fill(said);
    assert.equal(await selectedText(said, '#q_based'), 'Yes');
    assert.equal(await selectedText(said, '#q_sponsor'), 'No');
    await said.close();
    // The job found for this tab before (Quick apply, AI answers) says London: the UK answers.
    const again = await h.open('work-rights.html');
    const tabId = await h.tabId(again);
    await h.bg(
      ([id, url]) => globalThis.JTF.store.setTabJob(id, { host: 'localhost', url, job: { location: 'London, UK' } }),
      [tabId, again.url()],
    );
    await h.fill(again);
    assert.equal(await selectedText(again, '#q_based'), 'Yes');
    assert.equal(await selectedText(again, '#q_sponsor'), 'No');
    assert.equal(await value(again, '#q_context'), 'I have the right to work and do not need visa sponsorship.');
    await again.close();
    // Beltways: a town no map of cities lists, under a plain "Location" label.
    const labelled = await h.open('work-rights.html?label=1');
    await h.fill(labelled);
    assert.equal(await selectedText(labelled, '#q_based'), 'No');
    assert.equal(await selectedText(labelled, '#q_sponsor'), 'Yes');
    await labelled.close();
    // Quick apply's first fill comes before the job is found: once it says Kentucky, our own answers are put right, and
    // the one the person has changed since is theirs.
    const unsaid = await h.open('work-rights.html?unsaid=1');
    await h.fill(unsaid);
    assert.equal(await selectedText(unsaid, '#q_sponsor'), 'No');
    assert.equal(await selectedText(unsaid, '#q_based'), 'Yes');
    await typeInto(unsaid, '#q_context', 'I hold an L-1 visa.');
    await h.bg(
      ([id, url]) => globalThis.JTF.store.setTabJob(id, { host: 'localhost', url, job: { location: 'Hebron, KY' } }),
      [await h.tabId(unsaid), unsaid.url()],
    );
    await h.fill(unsaid);
    assert.equal(await selectedText(unsaid, '#q_sponsor'), 'Yes', 'worked out again from where the job is');
    assert.equal(await value(unsaid, '#q_context'), 'I hold an L-1 visa.');
    await unsaid.close();
  } finally {
    await h.setProfile({ personal: original.personal, address: original.address });
  }
});

test('Ashby-style form: Yes/No toggle buttons, ARIA radios and checkboxes, label-titled fieldsets', async () => {
  const page = await h.open('ashby.html');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  const s = JSON.parse(await text(page, '#state'));
  assert.equal(await value(page, '#_systemfield_name'), 'Ada Lovelace');
  assert.equal(await value(page, '#_systemfield_email'), 'ada@example.com');
  assert.equal(await value(page, '#loc'), 'San Francisco, CA', 'label points nowhere: the question text is used');
  assert.equal(await value(page, '#start'), '11/02/2026');
  assert.equal(s.auth, 'yes', 'toggle button pressed, not the hidden checkbox');
  assert.equal(s.sponsor, 'no', 'the question, not its description, decides');
  assert.equal(s.tz, 'no', 'an answer already given is left alone');
  assert.equal(s.relocate, 'yes', 'role="radio" buttons');
  assert.equal(s.adult, true, 'role="checkbox" button');
  assert.equal(s.news, undefined, 'marketing opt-in left alone');
  assert.equal(await checked(page, '#g2'), true, 'radio group titled by a <label> inside the fieldset');
  assert.equal(await checked(page, '#arb'), false, 'acknowledgements are left for you by default');
  assert.equal(r.consents, 1);
  assert.equal(await page.$$eval('.bubble:checked', (els) => els.length), 0, 'hidden bubble inputs untouched');
  assert.equal(await fileName(page, '#_systemfield_resume'), 'Ada_Lovelace_CV.pdf');
  assert.equal(await fileName(page, '#autofill-resume'), '', '"Autofill from resume" would rewrite the form');
  assert.equal(await checked(page, '#src0'), true, 'checkbox group whose boxes have different names');
  assert.equal(await checked(page, '#src1'), false);
  assert.equal(await checked(page, '#src6'), false, 'one long option keeps the list a list');
  assert.equal(await checked(page, '#deg0'), true);
  assert.equal(await checked(page, '#deg1'), false);
  // A question tied to none of its boxes still says it is required: left empty, it is never "everything is in".
  const required = await h.bg(
    async (id) => {
      const [res] = await globalThis.JTF.api.scripting.executeScript({
        target: { tabId: id },
        func: () => {
          const { JTF } = globalThis;
          const fields = JTF.dom.collect(document).filter((f) => JTF.dom.isRequired(f));
          return fields.map((f) => JTF.util.cleanLabel(JTF.matcher.questionText(f.desc), 40));
        },
      });
      return res.result;
    },
    await h.tabId(page),
  );
  assert.deepEqual(required, [
    'Where are you currently located?',
    'Are you authorized to work in the countr…',
    'Degree Type',
    'Gender',
  ]);
  await page.close();
});

test('Ashby: boxes named after their option under two questions, a long Yes beside a No, one box per declaration', async () => {
  const original = await h.profile();
  await h.setProfile({ eeo: { race: 'Mixed – White and Asian' } });
  /** The options ticked in one question: its boxes' ids start with the question's. */
  const ticked = (page, prefix) =>
    page.$$eval(`input[id^="${prefix}-"]:checked`, (els) => els.map((e) => e.labels[0].textContent.trim()));
  try {
    const page = await h.open('ashby-diversity.html');
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    assert.deepEqual(
      await ticked(page, 'app_b4446ee4'),
      ['No'],
      'the long “Yes (If yes, please specify…)” is an answer',
    );
    const mixed = ['Mixed or multiple ethnic groups - White and Asian'];
    assert.deepEqual(await ticked(page, 'app_ethnicity'), mixed, 'one option, not every one named alike elsewhere');
    assert.deepEqual(await ticked(page, 'survey_ethnicity'), mixed, 'the survey asks again, and gets its answer');
    assert.deepEqual(await ticked(page, 'app_gender'), ['Woman']);
    assert.deepEqual(await ticked(page, 'survey_identity'), ['Woman'], 'not “Trans Woman”, listed before it');
    assert.deepEqual(await ticked(page, 'app_orientation'), [], 'no answer in the profile');
    assert.equal(r.consents, 2, 'each declaration is its own, left for you');
    assert.equal(await checked(page, '#talent'), false);
    await page.close();

    await h.setSettings({ consents: true });
    const again = await h.open('ashby-diversity.html');
    await h.fill(again);
    assert.deepEqual(await ticked(again, 'app_decl-true'), ['I confirm']);
    assert.deepEqual(await ticked(again, 'app_decl-privacy'), ['I confirm'], 'both declarations, not one of a pair');
    assert.equal(await checked(again, '#talent'), false, '“contact you about job opportunities” is a talent pool');
    await again.close();
  } finally {
    await h.setSettings({ consents: false });
    await h.setProfile({ eeo: original.eeo });
  }
});

test('acknowledgement groups: every statement you agree to, never an opt-in or an SMS sign-up', async () => {
  const page = await h.open('consent-groups.html');
  const r = await h.fill(page);
  // (Said as boxes: “3 acknowledgement boxes are left for you to tick”.)
  assert.equal(r.consents, 3, 'two boxes of one question, one of the next; not its opt-in, nor the SMS question');
  assert.equal(await checked(page, '#pp0'), false, 'left for you by default');
  await page.close();
  try {
    await h.setSettings({ consents: true });
    const again = await h.open('consent-groups.html');
    await h.fill(again);
    assert.equal(await checked(again, '#pp0'), true, 'privacy statement ticked');
    assert.equal(await checked(again, '#pp1'), true, 'second statement of the same question ticked too');
    assert.equal(await checked(again, '#pn0'), true);
    assert.equal(await checked(again, '#pn1'), false, 'marketing opt-in in the same group left alone');
    assert.equal(await checked(again, '#sms-yes'), false, 'SMS updates are an opt-in');
    assert.equal(await checked(again, '#sms-no'), false);
    await again.close();
  } finally {
    await h.setSettings({ consents: false });
  }
});

test('Recruitee / Personio-style form: French labels, a dial code already in the phone box, custom question ids', async () => {
  const page = await h.open('recruitee.html');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  assert.equal(await value(page, '#input-candidate\\.name-6'), 'Ada Lovelace');
  assert.equal(await value(page, '#input-candidate\\.email-7'), 'ada@example.com');
  assert.equal(await value(page, '#input-candidate\\.phone-8'), '+1 415 555 0100', '"+33" is not an answer');
  assert.equal(await text(page, '#country-select-input-candidate\\.phone-8'), 'United States', 'the widget follows');
  assert.equal(await fileName(page, '#input-candidate\\.photo-9'), '', 'a photo upload never gets the CV');
  assert.equal(await fileName(page, '#input-candidate\\.cv-10'), 'Ada_Lovelace_CV.pdf');
  assert.equal(await selectedText(page, '#field-custom_attribute_4621875'), 'Please select');
  assert.equal(await value(page, '#field-custom_attribute_4621876'), '', 'not a field of study');
  assert.equal(await value(page, '#field-custom_attribute_4621877'), '');
  await page.close();
});

test('UK law-firm style form: school and A-level boxes never get your degree, modules are not job titles', async () => {
  const page = await h.open('law-firm.html');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  assert.equal(await value(page, '#title'), '', '"Title" before the name boxes is Mr / Ms, not your job title');
  assert.equal(await value(page, '#forename'), 'Ada');
  assert.equal(await value(page, '#surname'), 'Lovelace');
  // Secondary education: the profile has a university only, so these stay empty.
  assert.equal(await value(page, '#sch_name'), '', 'not "University of Cambridge"');
  assert.equal(await value(page, '#sch_postcode'), '', "not your postcode: it's the school's");
  assert.equal(await value(page, '#sch_from'), '');
  assert.equal(await value(page, '#al_subject_1'), '', 'A-level subject is not your degree subject');
  assert.equal(await value(page, '#al_grade_1'), '', 'A-level grade is not your GPA');
  assert.equal(await selectedText(page, '#al_type_1'), 'Please select');
  // University: entry 1 of the profile.
  assert.equal(await value(page, '#uni'), 'University of Cambridge');
  assert.equal(await value(page, '#uni_degree'), 'Bachelor of Science');
  assert.equal(await value(page, '#uni_subject'), 'Mathematics');
  assert.equal(await value(page, '#uni_from'), '09/2012');
  assert.equal(await value(page, '#uni_to'), '06/2016');
  assert.equal(await value(page, '#mod_title_1'), '', 'a module is not a job title');
  assert.equal(await value(page, '#overall'), '', '"percentage to date" is not an end date');
  assert.equal(await selectedText(page, '#tc_start'), 'Please select');
  await page.close();
});

test('Pinpoint custom questions: Yes/No inside a page-wide fieldset, school vs degree grades, processing consent', async () => {
  const page = await h.open('pinpoint-questions.html');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  assert.equal(await checked(page, '#answers_0_true'), true, 'right to work: the question, not "3. Questions"');
  assert.equal(await checked(page, '#answers_1_false'), true, 'sponsorship: No');
  assert.equal(await value(page, '#answers_2_text'), 'University of Cambridge', '"Please state" is not a US state');
  assert.equal(await value(page, '#answers_3_text'), '', 'an Abitur grade is not your degree GPA');
  assert.equal(await value(page, '#answers_4_text'), '3.9');
  assert.equal(await value(page, '#answers_5_text'), 'Analytical Engines Inc');
  assert.equal(await checked(page, '#process_information'), false);
  assert.equal(r.consents, 0, 'its own words above say it is for contacting you with future jobs: an opt-in, yours');
  await page.close();
});

test('UK diversity page: two-step ethnicity, 2011-style list, background and conflict-of-interest questions', async () => {
  const original = await h.profile();
  try {
    await h.setProfile({
      eeo: {
        ...original.eeo,
        race: 'Asian – Chinese',
        hispanic: '',
        sexualOrientation: 'Bisexual',
        genderIdentitySame: 'Yes',
        religion: 'No religion or belief',
        neurodivergent: 'No',
        freeSchoolMeals: 'Not applicable',
        careLeaver: 'No',
        carer: 'No',
        refugee: 'No',
        bursary: 'Yes',
        postcodeAt14: 'M1 1AA',
      },
      compliance: {
        previouslyEmployed: 'No',
        relatives: 'No',
        relativesDetails: 'Should stay out',
        governmentOfficial: 'No',
        familyGovernmentOfficial: 'Yes',
        governmentDetails: 'My mother is a local councillor.',
      },
    });
    const page = await h.open('diversity.html');
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    assert.equal(await selectedText(page, '#eth_group'), 'Asian or Asian British', 'step one: the group');
    assert.equal(
      await page.$eval(
        '#eth_background',
        (s) => s.options[s.selectedIndex].text + ' / ' + s.options[s.selectedIndex].parentElement.label,
      ),
      'Chinese / Asian or Asian British',
      'step two: the subgroup',
    );
    assert.equal(await selectedText(page, '#cra'), 'Chinese - Chinese', 'never "Other Asian background"');
    assert.equal(await selectedText(page, '#orientation'), 'Bi');
    assert.equal(await checked(page, '#same-yes'), true);
    assert.equal(await selectedText(page, '#religion'), 'No religion or belief/Atheist');
    assert.equal(await checked(page, '#neuro-no'), true);
    assert.equal(await checked(page, '#fsm-na'), true);
    assert.equal(await checked(page, '#care-no'), true, '"I have not been in care"');
    assert.equal(await checked(page, '#carer-no'), true, '"I am not a carer"');
    assert.equal(await checked(page, '#refugee-no'), true);
    assert.equal(await selectedText(page, '#export'), 'Select...', 'refugee answer never used for work authorisation');
    assert.equal(await checked(page, '#bursary-yes'), true);
    assert.equal(await value(page, '#pc14'), 'M1 1AA');
    assert.equal(await value(page, '#pc'), '94105', 'the current postcode is still yours');
    assert.equal(await checked(page, '#gov-yes'), true, 'a family member is: Yes');
    assert.equal(await value(page, '#gov_details'), 'My mother is a local councillor.');
    assert.equal(await checked(page, '#rel-no'), true);
    assert.equal(await value(page, '#rel_details'), '', 'details stay empty after a No');
    assert.equal(await checked(page, '#prev-no'), true);
    await page.close();
  } finally {
    await h.setProfile({ eeo: original.eeo, compliance: original.compliance });
  }
});

test('a date picker that typing opened is closed again; a modal the form sits in is left open', async () => {
  const page = await h.open('datepicker.html');
  await h.fill(page);
  assert.equal(await value(page, '#start'), '11/02/2026');
  assert.equal(await page.$eval('#calendar', (c) => c.hidden), true, 'calendar closed (Ashby left it open)');
  await page.close();
  const modal = await h.open('datepicker.html?modal');
  await h.fill(modal);
  assert.equal(await value(modal, '#avail'), '11/02/2026');
  assert.equal(await modal.$eval('#modal', (m) => m.hidden), false, 'the modal the form sits in stays open');
  await modal.close();
});

test('cross-origin iframe (embedded application) is filled', async () => {
  const page = await h.open('embed.html');
  const frame = await frameWith(page, '127.0.0.1', '#first_name');
  const r = await h.fill(page);
  assert.equal(await value(frame, '#first_name'), 'Ada');
  assert.equal(await value(frame, '#email'), 'ada@example.com');
  assert.equal(await selectedText(frame, '#q_auth'), 'Yes');
  assert.ok(r.frames >= 2);
  await page.close();
});

test('shadow DOM web components are filled', async () => {
  const page = await h.open('shadow.html');
  await h.fill(page);
  const shadowValue = (name) =>
    page.$eval(
      'apply-form',
      (form, n) => {
        for (const field of form.shadowRoot.querySelectorAll('apply-field')) {
          const input = field.shadowRoot.querySelector(`input[name="${n}"]`);
          if (input) return input.value;
        }
        return null;
      },
      name,
    );
  assert.equal(await shadowValue('firstName'), 'Ada');
  assert.equal(await shadowValue('lastName'), 'Lovelace');
  assert.equal(await shadowValue('email'), 'ada@example.com');
  assert.equal(await shadowValue('linkedin'), 'https://www.linkedin.com/in/ada');
  await page.close();
});

test('strict Content-Security-Policy pages fill and show the toast', async () => {
  const page = await h.open('csp-form.html');
  const r = await h.bg((id) => globalThis.JTFBackground.fillTab(id, { toast: true }), await h.tabId(page));
  assert.equal(await value(page, '#first'), 'Ada');
  assert.equal(await value(page, '#email'), 'ada@example.com');
  assert.equal(r.filled, 2);
  assert.equal(await page.$$eval('jobtofill-ui', (hosts) => hosts.length), 1, 'toast host is in the page');
  await page.close();
});

test('tricky page: honeypots, existing values, custom radios, checkbox lists, ranges, dates', async () => {
  const page = await h.open('tricky.html');
  const r = await h.fill(page);
  assert.equal(await value(page, '#pre'), 'Augusta', 'existing values are not overwritten');
  assert.equal(await value(page, '#lastname'), 'Lovelace');
  assert.equal(await value(page, '#hp'), '', 'off-screen honeypot left empty');
  assert.equal(await value(page, '#hidden_email'), '', 'hidden field left empty');
  assert.equal(await value(page, '#realemail'), 'ada@example.com');
  assert.equal(await checked(page, 'input[name=age][value=y]'), true);
  assert.equal(await checked(page, 'input[name=langs][value=en]'), true);
  assert.equal(await checked(page, 'input[name=langs][value=fr]'), true);
  assert.equal(await checked(page, 'input[name=langs][value=es]'), false);
  assert.equal(await checked(page, '#auth'), true);
  assert.equal(await checked(page, '#terms'), false, 'never agrees to terms for you');
  assert.equal(await value(page, '#table_zip'), '94105');
  assert.equal(await value(page, '#inline_city'), 'San Francisco');
  assert.equal(await value(page, '#inline_state'), 'CA');
  assert.equal(
    await selectedText(page, '#country_default'),
    'United States',
    'a pre-selected default is not a user choice',
  );
  assert.equal(await selectedText(page, '#salary'), '$120k-$160k');
  assert.equal(await selectedText(page, '#yoe'), '5-10');
  assert.equal(await value(page, '#dob'), '1990-12-10');
  assert.equal(await value(page, '#start'), '2026-11-02');
  assert.equal(await value(page, '#fav'), '');
  // The help over the form is what a person reads there: no script source, no hidden error template.
  const help = await h.bg(
    async (id) => {
      const [res] = await globalThis.JTF.api.scripting.executeScript({
        target: { tabId: id },
        func: () => globalThis.JTF.dom.collect(document).find((f) => f.el.id === 'lastname').desc.signals.sectionHelp,
      });
      return res.result;
    },
    await h.tabId(page),
  );
  assert.equal(help, 'Fields marked * are required.');
  // Aluna's GPA bands, nameless checkboxes with no <label>: one question, the band of a 3.9.
  assert.deepEqual(await page.$$eval('.gpa input', (boxes) => boxes.map((b) => b.checked)), [
    false,
    true,
    false,
    false,
  ]);
  // A referee's boxes and a talent-pool opt-in are left, and not reported missing from your profile.
  assert.equal(await value(page, '#ref_name'), '');
  assert.equal(await value(page, '#ref_email'), '');
  assert.equal(await checked(page, '#pool'), false);
  assert.ok(!r.missing.some((m) => /referee|opt-in/i.test(m)), JSON.stringify(r.missing));
  // "…or write N/A if you selected another answer" after a list on Mathematics.
  assert.equal(await selectedText(page, '#subject'), 'Mathematics');
  assert.equal(await value(page, '#subject_other'), 'N/A');
  assert.ok(r.skipped >= 1);
  assert.ok(r.missing.includes('Twitter / X'));

  // Undo restores what was there before.
  const undone = await h.handler('jtf:undo', page);
  assert.ok(undone.undone > 5);
  assert.equal(await value(page, '#lastname'), '');
  assert.equal(await checked(page, '#auth'), false);
  assert.equal(await selectedText(page, '#country_default'), 'Canada');
  assert.equal(await value(page, '#pre'), 'Augusta');
  await page.close();
});

test('the box for an answer the list lacks stays empty once the list is on "Other"', async () => {
  const page = await h.open('tricky.html');
  await typeInto(page, '#subject', 'Other');
  await h.fill(page);
  assert.equal(await selectedText(page, '#subject'), 'Other', 'your choice is kept');
  assert.equal(await value(page, '#subject_other'), '', 'never "N/A" for the subject you are to name');
  await page.close();
});

test('one fill at a time per tab: Fill pressed twice joins the running fill, and Undo then puts back everything', async () => {
  const page = await h.open('greenhouse.html');
  // The shortcut pressed twice in a row (or Fill pressed during an auto-advance's fill).
  const [first, second] = await h.bg(
    async (id) => {
      const { fillTab } = globalThis.JTFBackground;
      return Promise.all([fillTab(id, { toast: true, flow: true }), fillTab(id, { toast: true, flow: true })]);
    },
    await h.tabId(page),
  );
  assert.ok(first.filled > 15, JSON.stringify(first));
  assert.deepEqual(second, first, 'one fill, its summary to both');
  assert.equal(await value(page, '#first_name'), 'Ada');
  const undone = await h.handler('jtf:undo', page);
  assert.ok(undone.undone > 10, JSON.stringify(undone));
  for (const id of ['#first_name', '#email', '#q_linkedin', '#school'])
    assert.equal(await value(page, id), '', `${id} put back as it was`);
  assert.equal(await selectedText(page, '#q_auth'), '--');
  // Another kind of fill asked for meanwhile (a letter attached, Quick apply's letter and CV) waits, then runs.
  const [all, letter] = await h.bg(
    async (id) => {
      const { fillTab } = globalThis.JTFBackground;
      return Promise.all([fillTab(id), fillTab(id, { only: ['name.first'], force: true })]);
    },
    await h.tabId(page),
  );
  assert.ok(all.filled > 15);
  assert.equal(letter.filled, 1, 'its own fill, after the first');
  await page.close();
});

test('Fill pressed while the check fills the page is a fill of its own, never an answer from the check’s', async () => {
  const page = await h.open('greenhouse-remix.html');
  const tabId = await h.tabId(page);
  // The check's own fill (checkAfter), which read the settings before "Always tick these" changed them.
  await h.bg((id) => {
    globalThis.checksFill = globalThis.JTFBackground.fillTab(id, { pilot: true, ai: false, keep: true });
  }, tabId);
  await until(async () => (await value(page, '#first_name')) === 'Ada');
  const [own, pressed] = await h.bg(async (id) => {
    await globalThis.JTF.store.saveSettings({ consents: true });
    return Promise.all([globalThis.checksFill, globalThis.JTFBackground.fillTab(id, { flow: true })]);
  }, tabId);
  await h.setSettings({ consents: false });
  assert.equal(own.consents, 1, 'the check’s fill left the box');
  assert.equal(pressed.consents, 0, 'the one you pressed ticks it');
  assert.equal(await page.$eval('input[name="question_1004[]"]', (e) => e.checked), true);
  await page.close();
});

test('overwrite setting replaces existing values', async () => {
  await h.setSettings({ overwrite: true });
  const page = await h.open('tricky.html');
  await h.fill(page);
  assert.equal(await value(page, '#pre'), 'Ada');
  await h.setSettings({ overwrite: false });
  await page.close();
});

test('learn from page suggests profile values and custom answers', async () => {
  const page = await h.open('tricky.html');
  await typeInto(page, '#fav', 'Rust');
  await typeInto(page, '#tw', 'https://x.com/ada');
  await typeInto(page, '#lastname', 'Lovelace');
  const { suggestions } = await h.handler('jtf:learn', page);
  const custom = suggestions.find((s) => s.kind === 'custom' && /favourite programming language/i.test(s.question));
  assert.ok(custom, JSON.stringify(suggestions));
  assert.equal(custom.value, 'Rust');
  const twitter = suggestions.find((s) => s.kind === 'profile' && s.path === 'links.twitter');
  assert.ok(twitter);
  assert.equal(twitter.value, 'https://x.com/ada');
  assert.ok(!suggestions.some((s) => s.path === 'personal.lastName'), 'already in the profile');
  await page.close();
});

test('inspect overlay toggles', async () => {
  const page = await h.open('greenhouse.html');
  const on = await h.handler('jtf:inspect', page);
  assert.equal(on.on, true);
  assert.ok(on.detected > 20);
  assert.equal(await page.$$eval('jobtofill-ui', (hosts) => hosts.length), 1);
  const off = await h.handler('jtf:inspect', page);
  assert.equal(off.on, false);
  await page.close();
});

test('right-click “Insert from profile” fills the focused field', async () => {
  const page = await h.open('tricky.html');
  await page.focus('#fav');
  await h.menu(page, 'jtf-insert:links.github');
  assert.equal(await value(page, '#fav'), 'https://github.com/ada');
  await page.close();
});

test('no card saved: the card fields are left with a note', async () => {
  const page = await h.open('checkout.html');
  const r = await h.fill(page);
  assert.equal(await value(page, '#fn'), 'Ada');
  assert.equal(await value(page, '#ccnum'), '');
  assert.ok(
    r.notes.some((n) => /No card saved/.test(n)),
    JSON.stringify(r.notes),
  );
  await page.close();
});

test('checkout: address with codes, company stays empty, the saved card', async () => {
  await h.bg(() =>
    globalThis.JTF.passwords.update((d) => {
      d.cards.push({
        id: 'k1',
        label: 'Visa',
        name: 'Ada Lovelace',
        number: '4242424242424242',
        expMonth: 4,
        expYear: 2029,
        cvc: '123',
      });
      d.defaultCardId = 'k1';
    }),
  );
  const page = await h.open('checkout.html');
  await h.fill(page);
  assert.equal(await value(page, '#email'), 'ada@example.com');
  assert.equal(await value(page, '#country'), 'US');
  assert.equal(await value(page, '#fn'), 'Ada');
  assert.equal(await value(page, '#ln'), 'Lovelace');
  assert.equal(await value(page, '#company'), '', 'your employer is not put on a shipping label');
  assert.equal(await value(page, '#a1'), '1 Market St');
  assert.equal(await value(page, '#a2'), 'Apt 5');
  assert.equal(await value(page, '#city'), 'San Francisco');
  assert.equal(await value(page, '#state'), 'CA');
  assert.equal(await value(page, '#zip'), '94105');
  assert.equal(await value(page, '#phone'), '+1 415 555 0100');
  assert.equal(await value(page, '#ccnum'), '4242424242424242');
  assert.equal(await value(page, '#ccname'), 'Ada Lovelace');
  assert.equal(await value(page, '#expm'), '04');
  assert.equal(await value(page, '#expy'), '2029');
  assert.equal(await value(page, '#cvc'), '123');
  assert.equal(await value(page, '#exp2'), '04/29');
  await page.close();
});

test('cards are not handed to a third-party iframe', async () => {
  const page = await h.open('third-party-frame.html');
  const frame = await frameWith(page, 'card-fields', '#ccnum');
  const r = await h.fill(page);
  assert.equal(await value(page, '#name'), 'Ada Lovelace', 'the top page gets the card');
  assert.equal(await value(frame, '#ccnum'), '');
  assert.ok(
    r.notes.some((n) => /Card not filled into a frame/.test(n)),
    JSON.stringify(r.notes),
  );
  const allowed = await h.bg(() => {
    const { cardAllowedIn, siteOf } = globalThis.JTFBackground;
    const tab = { url: 'https://shop.example/checkout' };
    return [
      cardAllowedIn({ frameId: 3, url: 'https://js.stripe.com/v3/elements', tab }),
      cardAllowedIn({
        frameId: 3,
        url: 'https://pay.shop.example/frame',
        tab: { url: 'https://www.shop.example/checkout' },
      }),
      cardAllowedIn({ frameId: 3, url: 'https://ads.tracker.example/x', tab }),
      siteOf('checkout.shop.co.uk'),
    ];
  });
  assert.deepEqual(allowed, [true, true, false, 'shop.co.uk']);
  await page.close();
});

test('sign-up generates and saves a password; login fills it back', async () => {
  const signup = await h.open('signup.html');
  const r = await h.fill(signup);
  const password = await value(signup, '#password');
  assert.equal(password.length, 20);
  assert.equal(await value(signup, '#password2'), password);
  assert.equal(await value(signup, '#email'), 'ada@example.com');
  assert.equal(await checked(signup, '#terms'), false);
  assert.ok(
    r.notes.some((n) => /Generated a new password for localhost/.test(n)),
    JSON.stringify(r.notes),
  );
  const saved = await h.bg(async () =>
    (await globalThis.JTF.passwords.read()).credentials.map((c) => [c.host, c.username, c.password]),
  );
  assert.deepEqual(saved, [['localhost', 'ada@example.com', password]]);

  // Filling the sign-up page again reuses the saved password rather than making another.
  const again = await h.open('signup.html');
  await h.fill(again);
  assert.equal(await value(again, '#password'), password);

  const login = await h.open('login.html');
  await h.fill(login);
  assert.equal(await value(login, '#user'), 'ada@example.com');
  assert.equal(await value(login, '#pw'), password);
  await Promise.all([signup.close(), again.close(), login.close()]);
});

test('the default password is only used when that strategy is chosen', async () => {
  await h.bg(() =>
    globalThis.JTF.passwords.update((d) => {
      d.defaultPassword = 'Default-Pass-123!';
    }),
  );
  const login = await h.open('login.html', '127.0.0.1');
  const r = await h.fill(login);
  assert.equal(await value(login, '#pw'), '', 'no saved login for 127.0.0.1 and the strategy is “generate”');
  assert.ok(
    r.notes.some((n) => /No saved password for 127\.0\.0\.1/.test(n)),
    JSON.stringify(r.notes),
  );
  await h.setSettings({ passwordStrategy: 'default' });
  await login.reload();
  await h.fill(login);
  assert.equal(await value(login, '#pw'), 'Default-Pass-123!');
  await h.setSettings({ passwordStrategy: 'generate' });
  await login.close();
});

test('passwords and cards: never into another site’s frame, nor into a box too small or faint to see', async () => {
  await h.bg(() =>
    globalThis.JTF.passwords.update((d) => {
      d.credentials = [];
      d.defaultPassword = 'Default-Pass-123!';
      if (!d.cards.some((c) => c.id === 'k1'))
        d.cards.push({ id: 'k1', name: 'Ada Lovelace', number: '4242424242424242', expMonth: 4, expYear: 2029 });
      d.defaultCardId = 'k1';
    }),
  );
  await h.setSettings({ passwordStrategy: 'default' });
  try {
    const page = await h.open('chat-widget.html');
    const frame = (host, variant) => frameWith(page, `${host}:${h.port}/chat-widget-frame.html?${variant}`, '#card');
    const [chat, own, faint] = [
      await frame('127.0.0.1', 'normal'),
      await frame('localhost', 'normal'),
      await frame('localhost', 'faint'),
    ];
    const r = await h.fill(page);
    assert.equal(await value(page, '#first'), 'Ada');
    // A support chat framed from another site: neither your default password nor the card.
    assert.deepEqual([await value(chat, '#password'), await value(chat, '#card')], ['', '']);
    assert.ok(
      r.notes.includes('Password not filled into a frame from 127.0.0.1: only a login saved for that site goes there.'),
      JSON.stringify(r.notes),
    );
    assert.ok(r.notes.includes('Card not filled into a frame from 127.0.0.1.'), JSON.stringify(r.notes));
    // A frame on the page's own site gets both, but not into a 2×2 px box or one faded to 5%.
    assert.deepEqual(
      [await value(own, '#password'), await value(own, '#card')],
      ['Default-Pass-123!', '4242424242424242'],
    );
    assert.deepEqual([await value(faint, '#password'), await value(faint, '#card')], ['', '']);
    const allowed = await h.bg(() => {
      const { passwordAllowedIn } = globalThis.JTFBackground;
      const tab = { url: 'https://www.acme.com/careers' };
      return [
        passwordAllowedIn({ frameId: 0, url: 'https://www.acme.com/careers', tab }),
        passwordAllowedIn({ frameId: 2, url: 'https://apply.acme.com/login', tab }),
        passwordAllowedIn({ frameId: 2, url: 'https://careers-acme.icims.com/jobs/1/login?in_iframe=1', tab }),
        passwordAllowedIn({ frameId: 2, url: 'https://widget.chat.example/messenger', tab }),
        passwordAllowedIn({ frameId: 2, url: 'https://docs.google.com/forms/d/1/viewform', tab }),
      ];
    });
    assert.deepEqual(allowed, [true, true, true, false, false]);
    await page.close();
  } finally {
    await h.setSettings({ passwordStrategy: 'generate' });
  }
});

test('a frame whose fill fails says what went wrong, never “No fillable fields found”', async () => {
  const page = await h.open('greenhouse.html');
  const tabId = await h.tabId(page);
  // A bug in the page's fill, as a site's markup might set off.
  await h.bg(async (id) => {
    await globalThis.JTFBackground.ensureInjected(id);
    await globalThis.JTF.api.scripting.executeScript({
      target: { tabId: id },
      func: () => {
        globalThis.JTF.matcher.plan = () => {
          throw new Error('Simulated failure');
        };
      },
    });
  }, tabId);
  const r = await h.fill(page);
  assert.equal(r.error, 'JobToFill ran into an error on this page and stopped: “Simulated failure”.');
  assert.equal(await h.bg((s) => globalThis.JTFBackground.summaryText(s), r), r.error, 'what the toast says');
  await page.close();
});

test('Undo counts only what it put back: an ARIA radio no click can empty isn’t “restored”', async () => {
  const page = await h.open('undo-choices.html');
  const r = await h.fill(page);
  assert.equal(r.filled, 3, JSON.stringify(r));
  assert.equal(await page.$eval('#auth [aria-checked="true"]', (el) => el.dataset.value), 'yes');
  assert.equal(await page.$eval('input[name="sponsorship"]:checked', (el) => el.value), 'no');
  const undo = await h.handler('jtf:undo', page);
  assert.equal(await value(page, '#first'), '');
  assert.equal(await page.$$eval('input[name="sponsorship"]:checked', (list) => list.length), 0);
  assert.equal(await page.$eval('#auth [aria-checked="true"]', (el) => el.dataset.value), 'yes', 'still checked');
  assert.equal(undo.undone, 2, 'the name and the sponsorship answer');
  await page.close();
});

test('passwords are not handed to insecure origins', async () => {
  // Any non-local http:// origin will do; *.localhost resolves to this machine in both browsers.
  const page = await h.open('login.html', 'insecure.localhost');
  const r = await h.fill(page);
  assert.equal(await value(page, '#pw'), '');
  assert.ok(
    r.notes.some((n) => /secure \(https\)/.test(n)),
    JSON.stringify(r.notes),
  );
  await page.close();
});

test('right-click “Generate strong password” fills and saves it', async () => {
  await h.bg(() =>
    globalThis.JTF.passwords.update((d) => {
      d.credentials = [];
    }),
  );
  const page = await h.open('signup.html');
  await page.focus('#password');
  await h.menu(page, 'jtf-genpass');
  const password = await value(page, '#password');
  assert.equal(password.length, 20);
  assert.equal(await value(page, '#password2'), password);
  const saved = await h.bg(async () => (await globalThis.JTF.passwords.read()).credentials.map((c) => c.password));
  assert.deepEqual(saved, [password]);
  await page.close();
});

test('application log records filled job applications only', async () => {
  const titles = (await h.bg(() => globalThis.JTF.store.getHistory())).map((entry) => entry.title);
  assert.ok(
    titles.some((t) => /Greenhouse-style/.test(t)),
    JSON.stringify(titles),
  );
  assert.ok(!titles.some((t) => /Checkout/.test(t)), 'checkout pages are not job applications');
});

test('restricted pages report a friendly error', async () => {
  const settings = await h.extPage('options/options.html');
  const tabId = await settings.call(() => globalThis.JTF.api.tabs.getCurrent().then((t) => t.id));
  const r = await h.bg((id) => globalThis.JTFBackground.fillTab(id), tabId);
  assert.match(r.error, /can’t run on this page/);
  await settings.close();
});

test('automatic backup: kept in Downloads/JobToFill and offered back after the extension is removed', async () => {
  const bg = (fn, arg) => h.bg(fn, arg);
  await h.setSettings({ autoBackup: true });
  const saved = await bg(() => globalThis.JTF.store.exportData());
  try {
    await h.setProfile({ personal: { pronouns: 'she/her' } });
    assert.ok(await bg(() => globalThis.JTF.api.alarms.get('jtf-backup')), 'a change schedules the backup');
    // Run it now rather than waiting the half minute.
    const first = await bg(() => globalThis.JTFBackground.writeBackup());
    assert.ok(first.ok, JSON.stringify(first));
    const file = JSON.parse(await readFile(first.path, 'utf8'));
    assert.equal(file.app, 'JobToFill');
    assert.equal(file.profiles[file.profileOrder[0]].personal.firstName, 'Ada');
    assert.ok(Object.keys(file.documents).length >= 1, 'the resume is in it');
    const second = await bg(() => globalThis.JTFBackground.writeBackup());
    assert.ok(second.ok);
    const entries = await bg(() =>
      globalThis.JTF.api.downloads
        .search({ orderBy: ['-startTime'] })
        .then((list) => list.filter(globalThis.JTF.store.isBackupDownload).length),
    );
    assert.equal(entries, 1, 'one entry in the download list, rewritten each time');

    // Removing the extension wipes its storage. The next install finds the file and holds backups
    // so the empty new profile can't overwrite it.
    await bg(async () => {
      await globalThis.JTF.api.storage.local.clear();
      await globalThis.JTF.store.loadAll();
    });
    const previous = await bg(() => globalThis.JTFBackground.lookForPreviousBackup());
    assert.equal(previous && previous.path, second.path);
    assert.deepEqual(await bg(() => globalThis.JTFBackground.writeBackup()), { skipped: 'restore pending' });
    const settings = await h.extPage('options/options.html');
    const banner = await until(settings.call, () => {
      const el = document.querySelector('#restore');
      return el && !el.hidden && document.querySelector('#restore-text').textContent;
    });
    assert.ok(banner.includes(second.path), banner);
    await settings.close();
  } finally {
    await bg((data) => globalThis.JTF.store.importData(data), saved);
    await bg(() => globalThis.JTF.store.setBackupInfo({ paused: false, dismissed: true, previous: null }));
    await h.setSettings({ autoBackup: false });
  }
});

test('Jobvite-style uploads: file inputs parked in popups at the end of the page', async () => {
  const page = await h.open('jobvite.html');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  assert.equal(await value(page, '#jv-field-a'), 'Ada');
  assert.equal(await fileName(page, '#file-input-0'), 'Ada_Lovelace_CV.pdf');
  assert.equal(await fileName(page, '#file-input-1'), '', 'the cover letter upload does not get the resume');
  assert.ok(r.missing.includes('Cover letter file'), JSON.stringify(r.missing));
  await page.close();
});

test('Gem-style form: span labels, "Click to upload" drop zones, radios and checkboxes without a name', async () => {
  const original = await h.profile();
  await h.setProfile({ job: { ...original.job, clearance: 'None' } });
  const page = await h.open('gem.html');
  const r = await h.fill(page);
  await h.setProfile({ job: original.job });
  assert.equal(r.error, undefined);
  assert.equal(await value(page, '#first'), 'Ada');
  assert.equal(await fileName(page, '#resume'), 'Ada_Lovelace_CV.pdf');
  assert.equal(await fileName(page, '#cover'), '', 'the cover letter drop zone does not get the resume');
  assert.equal(await checked(page, '#auth-yes'), true);
  assert.equal(await checked(page, '#auth-no'), false);
  assert.equal(await checked(page, '#spons-no'), true);
  assert.equal(await checked(page, '#spons-yes'), false);
  // Nominal's clearance levels are one question: "N/A - have never held…" for someone who holds none.
  assert.equal(await checked(page, '#clr-na'), true);
  for (const id of ['#clr-confidential', '#clr-secret', '#clr-top']) assert.equal(await checked(page, id), false, id);
  await page.close();
});

test('Meta Careers: a page kept aria-hidden with nothing open over it, searchable menus, a dial code labelled “Code”', async () => {
  const page = await h.open('metacareers.html');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  assert.equal(await value(page, '#first'), 'Ada');
  assert.equal(await value(page, '#last'), 'Lovelace');
  assert.equal(await value(page, '#email'), 'ada@example.com');
  assert.equal(await value(page, '#phone'), '415 555 0100');
  assert.equal(await page.$eval('#code__button', (b) => b.dataset.picked), '+1 United States');
  assert.equal(await page.$eval('#loc__button', (b) => b.dataset.picked), 'San Francisco, CA');
  assert.equal(await value(page, '#website'), 'https://www.linkedin.com/in/ada');
  assert.equal(await fileName(page, '#resume'), 'Ada_Lovelace_CV.pdf');
  assert.equal(await checked(page, 'input[value="female"]'), true);
  assert.equal(await page.$eval('#acct-password', (el) => el.getAttribute('aria-checked')), 'true');
  assert.equal(await page.$('.popover'), null, 'menus closed again');
  assert.equal(await page.evaluate(() => window.submitted || !!window.viewedJob), false);
  await page.close();
});

test('Pinpoint-style react-select: own input ids, read-only dropdowns, options without roles', async () => {
  const page = await h.open('pinpoint.html');
  await page.waitForSelector('#application_form_equality_monitoring_gender');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  const state = JSON.parse(await text(page, '#state'));
  assert.equal(state.application_form_application_country, 'United States');
  assert.equal(state.application_form_equality_monitoring_gender, 'Female');
  assert.equal(state.application_form_equality_monitoring_age_bracket, '35-44');
  assert.ok(!r.unmatched.includes('Gender'), JSON.stringify(r.unmatched));
  await page.close();
});

test('questions that appear after an answer are filled too: ethnic background, "if yes" details', async () => {
  const original = await h.profile();
  try {
    await h.setProfile({
      eeo: { ...original.eeo, race: 'Asian – Chinese' },
      compliance: {
        ...original.compliance,
        governmentOfficial: 'No',
        familyGovernmentOfficial: 'Yes',
        governmentDetails: 'My mother is a local councillor.',
      },
    });
    const page = await h.open('reveal.html');
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    assert.equal(await page.$eval('#group', (s) => s.value), 'Asian or Asian British');
    assert.equal(await page.$eval('#background', (s) => s.value), 'Chinese', 'the question that appeared');
    assert.equal(await page.$eval('input[name=family_gov][value=yes]', (i) => i.checked), true);
    assert.equal(await page.$eval('#gov_details', (t) => t.value), 'My mother is a local councillor.');
    assert.ok(r.revealed >= 2, JSON.stringify(r));
    await page.close();
  } finally {
    await h.setProfile({ eeo: original.eeo, compliance: original.compliance });
  }
});

test('Oracle-style country comboboxes and nickname boxes: aliases, mouse-only and keyboard-only lists', async () => {
  const original = await h.profile();
  await h.setProfile({
    personal: { firstName: 'Ada', lastName: 'Lovelace', preferredName: 'Countess' },
    address: { country: 'United Kingdom' },
  });
  try {
    const page = await h.open('oracle-combobox.html');
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    const picked = (id) => page.$eval(`#${id}`, (i) => [i.value, i.dataset.picked || '']);
    assert.deepEqual(await picked('country-a'), [
      'United Kingdom of Great Britain and Northern Ireland',
      'United Kingdom of Great Britain and Northern Ireland',
    ]);
    assert.deepEqual(await picked('country-b'), ['United Kingdom (GB)', 'United Kingdom (GB)']);
    assert.deepEqual(await picked('country-c'), ['Great Britain', 'Great Britain']);
    assert.equal(await value(page, '#preferred-name'), 'Ada', 'legal name, never the profile nickname');
    assert.equal(await value(page, '#preferred-full'), 'Ada Lovelace');
    assert.equal(await value(page, '#legal-first'), 'Ada');
    await page.close();
  } finally {
    await h.setProfile(original);
  }
});

test('Microsoft Forms: questions read without their hidden "Single line text." notes; a M/d/yyyy date picker', async () => {
  const original = await h.profile();
  await h.setProfile({
    personal: { firstName: 'Robin', lastName: 'Li', nationality: 'British' },
    contact: { email: 'robin@example.com' },
    address: { city: 'Glasgow', country: 'United Kingdom' },
    job: { authorized: 'Yes', sponsorship: 'No', startDate: '2027-06-28' },
  });
  try {
    const page = await h.open('msforms.html');
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    const s = JSON.parse(await text(page, '#state'));
    assert.deepEqual(s, { name: 'Robin Li', email: 'robin@example.com', rightToWork: 'Yes', start: '2027-06-28' });
    assert.equal(await value(page, '#DatePicker0-label'), '6/28/2027');
    const questions = await h.bg(
      async (id) => {
        const [res] = await globalThis.JTF.api.scripting.executeScript({
          target: { tabId: id },
          func: () =>
            globalThis.JTF.dom
              .collect(document)
              .map((f) => [f.desc.signals.label || f.desc.signals.question, globalThis.JTF.dom.isRequired(f)]),
        });
        return res.result;
      },
      await h.tabId(page),
    );
    // Each is required: its title carries Microsoft Forms' "Required to answer" star.
    assert.deepEqual(questions, [
      ['1. Full Name', true],
      ['2. Personal Email', true],
      ['3. Do you currently have a right to work in the UK?', true],
      ['4. Earliest Start Data avaliable', true],
    ]);
    await page.close();
  } finally {
    await h.setProfile(original);
  }
});
