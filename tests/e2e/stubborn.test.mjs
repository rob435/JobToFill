// End-to-end: boxes that don't simply keep what is set from script. The fill reads back what it wrote once the page
// has settled, writes it again another way where it didn't hold, and lists what the page still turns down.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE, launch, value } from './harness.mjs';

let h;

before(async () => {
  h = await launch();
  await h.setProfile(PROFILE);
});

after(() => h.close());

test('typed, pasted, reformatted, re-made and refused boxes', async () => {
  const page = await h.open('stubborn.html');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  const state = JSON.parse(await page.$eval('#state', (el) => el.textContent));
  assert.equal(state.first, 'Ada', 'a box that only keeps keys gets them');
  assert.equal(state.last, 'Lovelace', 'a box that only takes a paste gets one');
  assert.equal(state.mobile, '4155550100', 'digits only, as its pattern says');
  assert.equal(await page.$eval('#mobile', (el) => el.validity.valid), true);
  assert.equal(state.dob, '1990-12-10', 'the date written the way its message asks');
  assert.equal(await page.$eval('#dob', (el) => el.getAttribute('aria-invalid')), 'false');
  assert.equal(state.city, 'San Francisco', 'the re-made box gets its answer again');
  assert.equal(state.zip, '94105', 'the emptied box gets its answer again');
  assert.match(state.linkedin, /^(www\.)?linkedin\.com\/in\/ada$/, 'the link without its scheme');
  assert.equal(state.source, 'LinkedIn', 'the select put back is chosen again');
  assert.equal(state.start, '11/02/2026');
  assert.equal(
    await page.$eval('#calendar', (el) => el.style.display),
    'none',
    'a calendar that fades in from nothing is closed again',
  );
  assert.equal(await value(page, '#source'), 'LinkedIn');
  // Nothing in a US profile satisfies "UK numbers only": that one is left to check, with what the page says.
  assert.deepEqual(r.check, ['Phone (“Please enter a UK mobile number starting with +44”)']);
  assert.ok(r.repaired >= 4, `repaired ${r.repaired}`);
  assert.match(
    await page.$eval('#phone2', (el) => el.style.outline),
    /220, 38, 38/,
    'the box to check is outlined in red',
  );
});

test('lists a page hides until their box is on screen: brought into view once, and the page left where you had it', async () => {
  const school = {
    school: 'Hillhead High School',
    degree: 'A-levels',
    field: 'Mathematics',
    gpa: 'AAB',
    location: 'UK',
  };
  await h.setProfile({
    ...PROFILE,
    education: [PROFILE.education[0], { ...school, startDate: '2006-09', endDate: '2012-06' }],
  });
  const page = await h.open('hidden-lists.html');
  await h.fill(page);
  const state = JSON.parse(await page.$eval('#state', (el) => el.textContent));
  assert.equal(state.location, 'San Francisco, California, United States of America');
  assert.equal(state['school-0'], 'University of Cambridge');
  assert.equal(state['school-1'], 'Other', 'a school the list hasn’t got');
  assert.deepEqual([state['degree-0'], state['degree-1']], ['Bachelor', 'Other'], 'A-levels on a list of degrees');
  assert.equal(state.region, 'AMER');
  const opened = await page.evaluate(() => window.opened);
  assert.deepEqual(opened, { location: 1, 'school-0': 1, 'school-1': 1 }, 'each list opened once');
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(await page.evaluate(() => Math.round(scrollY)), 0);
  // "Please select the region…" is that field's name, in a class that would colour it red were it wrong.
  const checked = await h.bg(
    async (id) => {
      const { profile, settings } = await globalThis.JTF.store.getActive();
      const [f] = await globalThis.JTFBackground.callFrames(id, 'problems', [{ profile, settings }], [0]);
      return f.items.map((it) => it.question);
    },
    await h.tabId(page),
  );
  assert.deepEqual(checked, []);
  await h.setProfile(PROFILE);
});

test('lists and boxes made of buttons that would send the form: answered, and nothing is sent', async () => {
  const page = await h.open('sending-buttons.html');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  const now = await page.evaluate(() => ({
    work: document.getElementById('work').textContent,
    visa: document.getElementById('visa').textContent,
    over18: document.getElementById('over18').getAttribute('aria-checked'),
    age: document.querySelector('sending-list').shadowRoot.getElementById('age').textContent,
    open: document.querySelectorAll('[aria-expanded="true"]').length,
    sent: window.sent,
  }));
  assert.deepEqual(now, { work: 'Yes', visa: 'No', over18: 'true', age: 'Yes', open: 0, sent: 0 });
  // The person's own press still sends it.
  await page.click('#send');
  assert.equal(await page.evaluate(() => window.sent), 1);
});
