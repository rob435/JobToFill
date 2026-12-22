// End-to-end: Workable's application form, whose Education and Experience sections each open an editor of their own
// with "+ Add" that counts only once its "Update" keeps the entry. A fill adds and saves each of your entries, in
// order, and never submits. Chromium or Firefox.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE, RESUME_PDF, isFirefox, launch, text, typeInto, value } from './harness.mjs';

let h;

before(async () => {
  h = await launch();
  const id = await h.setProfile(PROFILE);
  await h.bg(
    ([pid, dataUrl]) =>
      globalThis.JTF.store.setDoc(pid, 'resume', {
        name: 'Ada_Lovelace_CV.pdf',
        type: 'application/pdf',
        size: 60,
        dataUrl,
      }),
    [id, RESUME_PDF],
  );
});

after(() => h.close());

const state = async (page) => JSON.parse(await text(page, '#state'));
const cards = (page, kind) =>
  page.$eval(`[data-ui="${kind}"]`, (el) =>
    Array.from(el.querySelectorAll('[data-ui="edit-section"]'), (a) => a.getAttribute('aria-label')),
  );

test('one fill adds and saves each school and job in its editor, the rest of the form filled, nothing submitted', async () => {
  const page = await h.open('workable.html');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  const s = await state(page);
  assert.deepEqual(s.education, [
    {
      school: 'University of Cambridge',
      field_of_study: 'Mathematics',
      degree: 'Bachelor of Science',
      start_date: '09/2012',
      end_date: '06/2016',
    },
  ]);
  // Workable puts each new entry on top: the older job is added first, so the form shows your current job first.
  assert.deepEqual(
    s.experience,
    [
      {
        title: 'Engineer',
        company: 'Babbage Labs',
        industry: '',
        summary: 'Built difference engines.',
        start_date: '08/2016',
        end_date: '02/2020',
        current: false,
      },
      {
        title: 'Senior Engineer',
        company: 'Analytical Engines Inc',
        industry: '',
        summary: 'Leading the engine team.',
        start_date: '03/2020',
        end_date: '',
        current: true,
      },
    ],
    'each job with its own description as the editor’s "Summary", "I currently work here" for the current one',
  );
  assert.equal(s.editors, 0, 'every editor is saved and closed');
  assert.equal(s.refused, 0, 'no "Update" was turned down');
  assert.deepEqual(await cards(page, 'education'), ['Edit University of Cambridge']);
  assert.deepEqual(
    await cards(page, 'experience'),
    ['Edit Senior Engineer', 'Edit Engineer'],
    'in your profile’s order',
  );
  // The profile's own "Summary" (the same id as the experience editor's) is your summary, not a job's.
  assert.equal(await value(page, 'textarea[data-ui="summary"]'), PROFILE.summary);
  assert.equal(await value(page, '#cover_letter'), PROFILE.coverLetter);
  assert.equal(await value(page, '#firstname'), 'Ada');
  assert.equal(
    await page.$eval('[data-ui="resume"]', (el) => (el.files[0] ? el.files[0].name : '')),
    'Ada_Lovelace_CV.pdf',
  );
  assert.ok(!r.notes.some((n) => /entry/.test(n)), JSON.stringify(r.notes));
  // Filled again: everything is there already, nothing is added twice.
  await h.fill(page);
  const again = await state(page);
  assert.deepEqual(again.adds, { education: 1, experience: 2 }, 'each "+ Add" pressed once per entry, over both fills');
  assert.equal(again.experience.length, 2);
  assert.equal(again.submits, 0, 'the application is never submitted');
  await page.close();
});

test('a degree still going: its editor takes no end date to come, and that is said', async () => {
  // Ccaventus, Control Risks: "Period September 2024" for a degree that ends in June 2027, and not a word about it.
  const end = `${new Date().getFullYear() + 1}-06`;
  await h.setProfile({ education: [{ ...PROFILE.education[0], startDate: '2024-09', endDate: end }] });
  try {
    const page = await h.open('workable.html');
    const r = await h.fill(page);
    const [degree] = (await state(page)).education;
    assert.deepEqual([degree.start_date, degree.end_date], ['09/2024', '']);
    assert.ok(
      r.notes.some((n) => /takes no date still to come: “[^”]+” \(June \d{4}\)/.test(n)),
      JSON.stringify(r.notes),
    );
    await page.close();
  } finally {
    await h.setProfile(PROFILE);
  }
});

test('the address Workable guesses from your connection gives way to yours; one you typed is kept', async () => {
  // Ccaventus, Onyx, Capula, Civic: "Columbus, United States of America" in the Address of someone in London.
  const guessed = await h.open('workable.html?geo');
  await h.fill(guessed);
  assert.match(await value(guessed, '#address'), /^1 Market St/);
  await guessed.close();

  // In a form nobody has begun, but typed there: the browser says so, though JobToFill wasn't in the page yet.
  if (!isFirefox) {
    const typed = await h.open('workable.html');
    await typed.click('#address');
    await typed.keyboard.type('Paris, France');
    await typed.click('#headline');
    await h.fill(typed);
    assert.equal(await value(typed, '#firstname'), 'Ada');
    assert.equal(await value(typed, '#address'), 'Paris, France');
    await typed.close();
  }

  // An account's saved details came with a name: its address is a real one.
  const saved = await h.open('workable.html?geo');
  await saved.$eval('#firstname', (el) => (el.value = 'Augusta'));
  await h.fill(saved);
  assert.equal(await value(saved, '#address'), 'Columbus, United States of America');
  await saved.close();
});

test('a job without the title the editor requires is not added, and the form says why', async () => {
  await h.setProfile({ experience: [PROFILE.experience[0], { ...PROFILE.experience[1], title: '' }] });
  try {
    const page = await h.open('workable.html');
    const r = await h.fill(page);
    assert.equal(r.error, undefined);
    const s = await state(page);
    assert.deepEqual(
      s.experience.map((e) => e.title),
      ['Senior Engineer'],
    );
    assert.deepEqual(s.adds, { education: 1, experience: 1 }, 'no editor opened that could not be saved');
    assert.equal(s.editors, 0);
    assert.ok(
      r.notes.includes('Your second job entry wasn’t added: the form needs “Job title”, which it hasn’t got.'),
      JSON.stringify(r.notes),
    );
    assert.equal(s.submits, 0);
    await page.close();
  } finally {
    await h.setProfile({ experience: PROFILE.experience });
  }
});

test('an editor you have started typing in is yours: not saved, its words kept, the other section still added', async () => {
  const page = await h.open('workable.html');
  await page.$eval('[aria-label="Add Experience"]', (el) => el.click());
  await typeInto(page, '[data-ui="experience"] #title', 'Founder');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  const s = await state(page);
  assert.deepEqual(s.experience, [], 'its "Update" is yours to press');
  assert.equal(s.editors, 1);
  assert.equal(await value(page, '[data-ui="experience"] #title'), 'Founder');
  assert.deepEqual(
    s.education.map((e) => e.school),
    ['University of Cambridge'],
  );
  assert.equal(s.submits, 0);
  await page.close();
});

test('the cookie consent over the form is turned down with its own "Decline all", never accepted, and the entries go in', async () => {
  const page = await h.open('workable.html?cookies');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  assert.equal(await page.evaluate(() => window.cookieAnswer), 'declined');
  assert.ok(
    r.notes.includes('The cookie banner over the form was turned down (“Decline all”).'),
    JSON.stringify(r.notes),
  );
  const s = await state(page);
  assert.deepEqual(await cards(page, 'experience'), ['Edit Senior Engineer', 'Edit Engineer']);
  assert.equal(s.education.length, 1);
  assert.equal(await value(page, '#firstname'), 'Ada', 'the rest of the form is filled');
  assert.equal(s.submits, 0);
  await page.close();
});

test('a banner over the form with no way to turn the cookies down is left, and the note says what to do', async () => {
  const page = await h.open('workable.html?cookies');
  await page.$eval('#decline', (el) => el.remove());
  const r = await h.fill(page);
  const s = await state(page);
  assert.deepEqual(s.adds, { education: 0, experience: 0 });
  assert.equal(await page.evaluate(() => window.cookieAnswer), undefined, 'nothing in the banner is pressed');
  assert.ok(
    r.notes.includes(
      'Your first education entry wasn’t added: something in front of the form (a cookie banner or a dialog) covers its “+ Add”. Close it, then fill again.',
    ),
    JSON.stringify(r.notes),
  );
  assert.equal(r.notes.filter((n) => /covers its/.test(n)).length, 1, 'said once, not for each section');
  await page.close();
});

test('the application’s own data-privacy consent over the form is never answered, even with a "Decline all"', async () => {
  const page = await h.open('workable.html?privacy');
  const r = await h.fill(page);
  assert.equal(await page.evaluate(() => window.privacyAnswer), undefined);
  assert.ok(!r.notes.some((n) => /cookie banner over the form was turned down/.test(n)), JSON.stringify(r.notes));
  assert.equal((await state(page)).submits, 0);
  await page.close();
});

test('a cookie banner inside the form whose "Reject all" would send it is not pressed', async () => {
  const page = await h.open('workable.html?cookieform');
  const r = await h.fill(page);
  const s = await state(page);
  assert.equal(s.submits, 0, 'the form is never sent');
  assert.deepEqual(s.adds, { education: 0, experience: 0 });
  assert.ok(
    r.notes.some((n) => /covers its/.test(n)),
    JSON.stringify(r.notes),
  );
  await page.close();
});

test('a "Save" laid over an editor’s "Update" that sends the form is never pressed in its place', async () => {
  const page = await h.open('workable.html?stickysave');
  await h.fill(page);
  assert.equal((await state(page)).submits, 0);
  await page.close();
});

test('a saved card that reads like a section title ("Languages") doesn’t lose the section', async () => {
  await h.setProfile({
    education: [
      { ...PROFILE.education[0], field: 'Languages' },
      {
        ...PROFILE.education[0],
        school: 'Imperial College London',
        field: 'Physics',
        startDate: '2016-10',
        endDate: '2017-09',
      },
    ],
  });
  try {
    const page = await h.open('workable.html');
    const r = await h.fill(page);
    const s = await state(page);
    assert.deepEqual(s.education.map((e) => e.school).sort(), ['Imperial College London', 'University of Cambridge']);
    assert.equal(s.editors, 0);
    assert.ok(!r.notes.some((n) => /education entry/.test(n)), JSON.stringify(r.notes));
    await h.fill(page);
    assert.deepEqual((await state(page)).adds.education, 2, 'nothing added on a second fill');
    await page.close();
  } finally {
    await h.setProfile({ education: PROFILE.education });
  }
});
