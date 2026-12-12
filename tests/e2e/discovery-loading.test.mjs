// Public source fixtures only. No live service, AI or user data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFirefox, launch } from './harness.mjs';
const chromium = { skip: isFirefox && 'uses Playwright request routing', timeout: 30000 };

test('Discover can use YC while Seedcamp stalls, without late changes or another YC request', chromium, async (t) => {
  const h = await launch();
  t.after(() => h.close());
  await h.bg(() => {
    const current = { names: [], domains: [], at: Date.now(), answered: 2, asked: 2 };
    return globalThis.JTF.store.setDiscoverCache({ trackr: current, listed: current });
  });
  const page = await h.context.newPage();
  const calls = [],
    errors = [];
  let release;
  const slow = new Promise((r) => {
    release = r;
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/^https?:/, async (route) => {
    const url = route.request().url();
    calls.push(url);
    if (url === 'https://yc-oss.github.io/api/companies/hiring.json')
      return route.fulfill({
        json: [
          {
            name: 'Marble Orbit',
            slug: 'marble-orbit',
            website: 'https://marble-orbit.example',
            status: 'Active',
            isHiring: true,
            tags: ['AI'],
            all_locations: 'London, United Kingdom',
            team_size: 3,
          },
        ],
      });
    if (url === 'https://seedcamp.com/our-companies/') {
      await slow;
      return route.fulfill({
        body: '<div class="company__item mix ai"><a class="company__item__link" href="https://waterfall.example">Link</a><span class="company__item__name">Waterfall</span><h6 class="company__item__year">2025</h6></div>',
      });
    }
    return route.abort();
  });
  await page.goto(h.extUrl('discover/discover.html'));
  await page.waitForFunction(() => !!document.querySelector('#registry-info')?.textContent);
  await page.click('#explore-tech');
  await page.click('#show-available');
  await page.waitForSelector('#search:enabled');
  await page.selectOption('#portfolio-filter', 'new');
  assert.match(await page.textContent('#portfolio-note'), /Seedcamp/);
  assert.deepEqual(await page.locator('#results .firm-name').allTextContents(), ['Marble Orbit']);
  release();
  await page.waitForSelector('#lists-ready:visible');
  assert.deepEqual(await page.locator('#results .firm-name').allTextContents(), ['Marble Orbit']);
  await page.click('#search');
  await page.waitForSelector('#search:enabled');
  await page.selectOption('#portfolio-filter', 'new');
  assert.deepEqual((await page.locator('#results .firm-name').allTextContents()).sort(), ['Marble Orbit', 'Waterfall']);
  assert.equal(calls.length, 2);
  assert.deepEqual(errors, []);
});

test('Find jobs can stop a stalled source and retry only the missing lists', chromium, async (t) => {
  const h = await launch();
  t.after(() => h.close());
  const page = await h.context.newPage();
  const calls = [],
    errors = [];
  let stop;
  const waiting = new Promise((resolve) => {
    stop = resolve;
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/^https?:/, async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'api.the-trackr.com') return route.abort();
    const type = url.searchParams.get('type');
    const late = type === 'off-cycle-internships';
    const held = late && !calls.includes(type);
    calls.push(type);
    if (held) {
      await waiting;
      return route.abort().catch(() => {});
    }
    return route.fulfill({
      json: {
        programmes: [
          {
            company: { name: 'Marble Orbit' },
            name: late ? 'Off-cycle developer' : 'Software engineer',
            url: 'https://example.org/' + type,
          },
        ],
      },
    });
  });
  await page.goto(h.extUrl('tracker/jobs.html'));
  await page.waitForSelector('#load:enabled');
  await page.selectOption('#group', 'Hong Kong Finance');
  await page.uncheck('#extras');
  await page.uncheck('#simplify');
  await page.click('#load');
  await page.waitForSelector('.posting');
  await page.click('#stop');
  await page.waitForSelector('#load:enabled');
  assert.equal(await page.locator('.posting').count(), 1);
  assert.match(await page.textContent('#notice'), /Stopped early/);
  stop();
  await page.click('#load');
  await page.waitForSelector('#refresh:enabled:visible');
  assert.equal(await page.locator('.posting').count(), 2);
  assert.deepEqual(calls.sort(), ['off-cycle-internships', 'off-cycle-internships', 'summer-internships']);
  assert.deepEqual(errors, []);
});
