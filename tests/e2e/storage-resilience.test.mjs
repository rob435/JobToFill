// Two extension contexts, one storage area. All records and edits are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, until } from './harness.mjs';

test('a tracker tab and the background both record every simultaneous application', async () => {
  const h = await launch();
  try {
    const page = await h.extPage('tracker/jobs.html');
    const record = async (start) => {
      for (let i = start; i < start + 12; i++) {
        await globalThis.JTF.store.addHistory({
          host: 'acme.example',
          url: 'https://acme.example/jobs/' + i,
          jobId: String(i),
          role: 'Engineer ' + i,
        });
      }
      return true;
    };
    await Promise.all([page.call(record, 123000), h.bg(record, 234000)]);
    const ids = await h.bg(async () => (await globalThis.JTF.store.getHistory()).map((a) => a.jobId));
    assert.equal(new Set(ids).size, 24);
    await page.close();
  } finally {
    await h.close();
  }
});

test('Settings retries a transient failure without losing a simultaneous change from another tab', async () => {
  const h = await launch();
  try {
    const page = await h.extPage('options/options.html#personal');
    await until(page.call, () => !!document.querySelector('[name="personal.firstName"]'));
    await page.call(() => {
      const store = globalThis.JTF.store;
      const original = store.saveProfile;
      let attempt = 0;
      store.saveProfile = async (...args) => {
        if (++attempt === 1) throw new Error('Interrupted write');
        // A save by another context between the page reading and committing the profile.
        if (attempt === 2) {
          const { profile } = await store.getActive();
          profile.personal.lastName = 'Byron';
          await original(profile);
        }
        return original(...args);
      };
      const box = document.querySelector('[name="personal.firstName"]');
      box.value = 'Ada';
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await until(page.call, () => document.querySelector('#save-state').textContent === 'All changes saved', null, 5000);
    const person = await h.bg(async () => (await globalThis.JTF.store.getActive()).profile.personal);
    assert.equal(person.firstName, 'Ada');
    assert.equal(person.lastName, 'Byron');
    await page.close();
  } finally {
    await h.close();
  }
});

test('an employer edit follows its row through a simultaneous reorder in a second tab', async (t) => {
  const h = await launch();
  t.after(() => h.close());
  await h.setProfile({
    experience: [
      { company: 'Example Alpha', title: 'Analyst' },
      { company: 'Example Beta', title: 'Engineer' },
    ],
  });
  const page = await h.extPage('options/options.html#experience');
  await until(page.call, () => document.querySelectorAll('[name="employerPhone"]').length === 2);
  await page.call(async () => {
    const { store } = globalThis.JTF;
    const { profile } = await store.getActive();
    const phone = document.querySelector('[name="employerPhone"]');
    phone.focus();
    phone.value = '020 7946 0123';
    phone.dispatchEvent(new Event('input', { bubbles: true }));
    profile.experience.reverse();
    profile.experience[0].reasonForLeaving = 'Placement ended';
    await store.saveProfile(profile);
  });
  await until(
    page.call,
    () =>
      document.querySelector('#save-state').textContent === 'All changes saved' &&
      document.querySelector('[name="reasonForLeaving"]').value === 'Placement ended',
  );
  const saved = await h.bg(async () => (await globalThis.JTF.store.getActive()).profile.experience);
  assert.deepEqual(
    saved.map((e) => [e.company, e.employerPhone, e.reasonForLeaving]),
    [
      ['Example Beta', '', 'Placement ended'],
      ['Example Alpha', '020 7946 0123', ''],
    ],
  );
  const focused = await page.call(() =>
    Array.from(document.querySelectorAll('[name="employerPhone"]')).indexOf(document.activeElement),
  );
  assert.equal(focused, 1);
  await page.close();
});
