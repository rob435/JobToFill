import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE, launch } from './harness.mjs';
let h;
before(async () => {
  h = await launch();
  await h.setProfile({
    ...PROFILE,
    job: { ...PROFILE.job, startDate: '2027-06-02' },
    address: { country: 'United Kingdom' },
    contact: { phoneCountryCode: '+44', phone: '07700 900123' },
  });
});
after(() => h.close());

test('Sesame identifies the real required fields and drives its search menu, plain menu and VCalendar', async () => {
  const page = await h.open('sesame.html');
  const { text } = await h.handler('jtf:pagemap', page);
  assert.match(text, /8 required/);
  await h.fill(page);
  assert.deepEqual(await page.$$eval('.hr-input', (els) => els.map((e) => e.value)), [
    'Ada',
    'Lovelace',
    '07700900123',
  ]);
  const state = () => page.$eval('#state', (e) => ({ ...e.dataset }));
  assert.deepEqual(await state(), { dial: '+44', source: 'LinkedIn', date: '2027-06-02' });
  assert.equal(await page.$eval('textarea', (e) => e.value), PROFILE.summary);
  assert.equal(await page.$eval('input[type=checkbox]', (e) => e.checked), false);
  await h.fill(page);
  assert.deepEqual(await state(), { dial: '+44', source: 'LinkedIn', date: '2027-06-02' });
  assert.equal(await page.$$eval('[data-testid=dropdown-content],.vc-monthly', (els) => els.length), 0);
  await page.close();
});

test('A list that says “No results” while it asks its server is waited for, and never picked from by guess', async () => {
  const page = await h.open('sesame.html?lag=2200');
  await h.fill(page);
  assert.equal(await page.$eval('#state', (e) => e.dataset.dial), '+44');
  assert.equal(await page.$$eval('[data-testid=dropdown-content]', (els) => els.length), 0);
  await page.close();
});

test('A disabled calendar day stays empty', async () => {
  const page = await h.open('sesame.html?disabled');
  await h.fill(page);
  assert.equal(await page.$eval('[readonly]', (e) => e.value), '');
  assert.equal(await page.$eval('#state', (e) => e.dataset.date), undefined);
  await page.close();
});
