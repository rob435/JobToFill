// No live calls. Exercise the extension's controls, links, persistence and referrals to careers checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFirefox, launch } from './harness.mjs';

test(
  'Explore tech firms keeps other sectors, ranks overlap first and links directly to portfolio evidence',
  {
    skip: isFirefox && 'uses Playwright request routing',
  },
  async (t) => {
    const h = await launch();
    t.after(() => h.close());
    await h.bg(() =>
      globalThis.JTF.store.setDiscoverCache({
        trackr: { names: [], domains: ['alreadylisted.example'], at: Date.now(), answered: 3, asked: 5 },
        listed: { names: [], domains: [], at: Date.now(), answered: 2, asked: 2 },
      }),
    );
    const page = await h.context.newPage();
    const errors = [];
    const seen = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const firm = {
      name: 'Zephyr Metrics',
      slug: 'zephyr-metrics',
      website: 'https://zephyr.example',
      status: 'Active',
      isHiring: true,
      team_size: 5,
      batch: 'Summer 2025',
      tags: ['AI', 'Fintech', 'Defense'],
      all_locations: 'London, England, United Kingdom',
      one_liner: 'Financial forecasting',
    };
    const yc = 'https://yc-oss.github.io/api/companies/hiring.json';
    const seed = 'https://seedcamp.com/our-companies/';
    const jobs = 'https://www.ycombinator.com/companies/zephyr-metrics/jobs';
    let releaseSite;
    const siteGate = new Promise((resolve) => {
      releaseSite = resolve;
    });
    await page.route(/^https?:/, async (route) => {
      const url = route.request().url();
      seen.push(url);
      if (url === yc)
        return route.fulfill({
          json: [
            firm,
            {
              ...firm,
              name: 'Atlas Water',
              slug: 'atlaswater',
              tags: ['Hardware'],
              website: 'https://water.example',
              team_size: 21,
            },
            { ...firm, name: 'Already listed', slug: 'alreadylisted', website: 'https://alreadylisted.example' },
          ],
        });
      if (url === seed)
        return route.fulfill({
          body:
            '<div class="company__item mix ai">' +
            '<a class="company__item__link" href="http://patchwork.example">Link</a>' +
            '<span class="company__item__name">Patchwork</span><h6 class="company__item__year">2024</h6></div>',
        });
      if (url === jobs) {
        const props = {
          company: firm,
          jobPostings: [
            {
              title: 'Data Analyst',
              url: '/companies/zephyr-metrics/jobs/test',
              minExperience: 'Any (new grads ok)',
              location: 'London',
            },
          ],
        };
        return route.fulfill({
          body: '<div data-page="' + JSON.stringify({ props }).replaceAll('"', '&quot;') + '"></div>',
        });
      }
      if (url === firm.website + '/') {
        await siteGate;
        return route.fulfill({ body: '<title>Zephyr Metrics</title>' });
      }
      return route.fulfill({ status: 404, body: 'Not found' });
    });

    await page.goto(h.extUrl('discover/discover.html'));
    await page.waitForFunction(() => !!document.querySelector('#registry-info')?.textContent);
    assert.equal(await page.isChecked('#use-portfolios'), false);
    await page.click('#search');
    await page.waitForSelector('#results .firm');
    assert.deepEqual(seen, [], 'opt-in sources stay off for a registry search');
    await page.fill('#text', 'Unrelated earlier company');
    await page.click('#explore-tech');
    await page.waitForSelector('#portfolio-tools:not([hidden])');
    await page.waitForFunction(() => !document.querySelector('#search').disabled);
    assert.deepEqual([...seen].sort(), [yc, seed].sort(), 'two public lists only, no query or profile');
    assert.equal(await page.inputValue('#place'), 'any');
    assert.match(await page.textContent('#portfolio-note'), /3 firms beyond/);
    assert.match(await page.textContent('#status'), /incomplete \(Trackr\)/);
    await page.selectOption('#portfolio-filter', 'new');
    const names = () => page.$$eval('#results .firm-name', (els) => els.map((e) => e.textContent));
    assert.deepEqual(await names(), ['Zephyr Metrics', 'Patchwork', 'Atlas Water']);
    assert.equal(await page.getAttribute('#results .firm a[href*="ycombinator"]', 'href'), jobs);
    await page.selectOption('#portfolio-filter', 'seedcamp');
    assert.deepEqual(await names(), ['Patchwork']);
    assert.match(await page.textContent('#results'), /Seedcamp 2024/);
    await page.selectOption('#portfolio-filter', 'small');
    assert.deepEqual(await names(), ['Zephyr Metrics']);
    await page.click('#check-yc');
    await page.waitForSelector('#results .yc-post .roles a');
    assert.equal(await page.textContent('#results .yc-post .roles a'), 'Data Analyst');
    assert.deepEqual(seen.slice(2), [jobs], 'no contact crawl, AI call, or unrelated board');
    await page.selectOption('#portfolio-filter', 'roles');
    assert.deepEqual(await names(), ['Zephyr Metrics']);
    await page.click('#results .check');
    await page.getByRole('button', { name: 'Watch', exact: true }).click();
    releaseSite();
    await page.waitForSelector('#results .found .roles a');
    assert.equal(await page.getAttribute('#results .roles a', 'href'), jobs + '/test');
    assert.match(await page.textContent('#results .roles'), /New grads welcome/);
    await page.waitForFunction(() => !document.querySelector('#results .check').disabled);
    await page.getByRole('button', { name: 'Watching', exact: true }).waitFor();
    const baseline = await h.bg(async () => {
      const [watched] = await globalThis.JTF.store.getWatchlist();
      const before = await globalThis.JTF.store.getWatchState(watched.id);
      return [watched.boards.map((b) => b.ats), before.roles, before.seen.length];
    });
    assert.deepEqual(baseline, [['yc'], 1, 1], 'Watch shares the running full check and records its existing roles');
    assert.equal(await page.locator('#results .roles').count(), 1, 'the full check supersedes the quick check');
    await page.click('#search');
    await page.waitForFunction(() => !document.querySelector('#search').disabled);
    assert.equal(seen.filter((u) => u === yc || u === seed).length, 2);
    assert.deepEqual(errors, []);
  },
);

test(
  'a slow exclusion list can be left running once, with stale coverage labelled and no late reshuffle',
  { skip: isFirefox && 'uses Playwright request routing' },
  async (t) => {
    const h = await launch();
    t.after(() => h.close());
    await h.bg(() =>
      globalThis.JTF.store.setDiscoverCache({
        trackr: {
          at: Date.now() - 48 * 3600e3,
          names: ['man group', 'man'],
          domains: ['man.com'],
          answered: 1,
          asked: 1,
        },
        listed: { at: Date.now(), names: [], domains: [], answered: 2, asked: 2 },
      }),
    );
    const page = await h.context.newPage();
    await page.route(/^https?:/, (route) => route.abort());
    await page.goto(h.extUrl('discover/discover.html'));
    await page.waitForFunction(() => !!document.querySelector('#registry-info')?.textContent);
    await page.evaluate(() => {
      globalThis.calls = 0;
      globalThis.JTF.discover.trackrCompanies = async () => {
        globalThis.calls++;
        await new Promise((resolve) => {
          globalThis.finishList = resolve;
        });
        return { at: Date.now(), answered: 1, asked: 1, names: [], domains: [] };
      };
    });
    await page.selectOption('#place', 'any');
    await page.selectOption('#size', 'any');
    for (let i = 0; i < 2; i++) {
      await page.click('#search');
      await page.click('#show-available', { timeout: 5500 });
      await page.waitForSelector('#search:enabled');
      assert.match(await page.textContent('#status'), /incomplete \(Trackr\)/);
      assert.doesNotMatch(await page.textContent('#results'), /Man Group/);
    }
    assert.equal(await page.evaluate(() => globalThis.calls), 1);
    const names = () => page.$$eval('#results .firm-name', (els) => els.map((el) => el.textContent));
    const before = await names();
    assert.ok(before.length > 0);
    await page.evaluate(() => globalThis.finishList());
    await page.waitForSelector('#lists-ready:visible');
    assert.deepEqual(await names(), before);
    await page.click('#search');
    await page.waitForSelector('#search:enabled');
    assert.doesNotMatch(await page.textContent('#status'), /incomplete/);
    assert.equal(await page.isHidden('#lists-ready'), true);
    assert.equal(await page.evaluate(() => globalThis.calls), 1);
  },
);
