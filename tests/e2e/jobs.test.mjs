// Public list and advert fixtures only. No requests leave the test browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFirefox, launch, until, PROFILE } from './harness.mjs';

test(
  'Find jobs reads on demand, compares an advert, recognises the log and keeps simultaneous saves across tabs',
  { skip: isFirefox && 'uses Playwright request routing' },
  async (t) => {
    const h = await launch();
    t.after(() => h.close());
    await h.setProfile({ ...PROFILE, skills: 'C++, Java, Python' });
    const url = 'https://job-boards.greenhouse.io/acme/jobs/123456';
    const date = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
    const opening = {
      url,
      name: 'Software Engineer',
      company: { name: 'Acme' },
      openingDate: date(-1),
      closingDate: date(1),
    };
    const calls = [],
      errors = [];
    const open = async () => {
      const page = await h.context.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route(/^https?:/, async (route) => {
        const request = route.request();
        const u = new URL(request.url());
        calls.push(request.method() + ' ' + u.href);
        if (u.hostname === 'api.the-trackr.com') {
          const programmes =
            u.searchParams.get('type') === 'summer-internships'
              ? [
                  opening,
                  { ...opening, url: url + '1', name: 'C++ AI engineer' },
                  { ...opening, url: url + '2', openingDate: date(3), closingDate: date(6) },
                ]
              : Array.from({ length: 35 }, (_, i) => ({
                  ...opening,
                  name: 'Business analyst ' + i,
                  url: url + '3' + i,
                  closingDate: null,
                }));
          return route.fulfill({ json: { programmes } });
        }
        if (u.href === 'https://boards-api.greenhouse.io/v1/boards/acme/jobs/123456')
          return route.fulfill({
            json: {
              id: 123456,
              title: opening.name,
              company_name: 'Acme',
              content:
                'Working with our engineering team, you will build services in C++ and Python. You must have the right to work in the UK. Previous experience in JavaScript is useful.',
            },
          });
        return route.abort();
      });
      await page.goto(h.extUrl('tracker/jobs.html'));
      await page.waitForSelector('#load:enabled');
      await page.selectOption('#group', 'Hong Kong Finance');
      await page.uncheck('#extras');
      await page.uncheck('#simplify');
      return page;
    };
    const a = await open();
    assert.deepEqual(calls, []);
    const load = async (page) => {
      await page.click('#load');
      await page.waitForSelector('#refresh:enabled:visible');
    };
    await load(a);
    assert.equal(calls.length, 2);
    assert.equal(await a.locator('.posting').count(), 30);
    await a.click('#more');
    assert.equal(await a.locator('.posting').count(), 37);
    await a.check('#soon');
    assert.equal(await a.locator('.posting').count(), 2);
    await a.check('#upcoming');
    assert.equal(await a.locator('.posting').count(), 3);
    await a.uncheck('#upcoming');
    await a.fill('#query', 'Software');
    await a.click('.timing .link');
    await a.waitForSelector('.evidence li');
    assert.match(await a.textContent('.evidence'), /C\+\+, Python.*right to work/);
    assert.equal(calls.length, 3);
    const b = await open();
    await load(b);
    assert.equal(calls.length, 3, 'second tab reused both public lists');
    await b.uncheck('#interests input[value=Defence]');
    await a.waitForFunction(() => !document.querySelector('#interests input[value=Defence]').checked);
    await b.fill('#query', 'C++ AI');
    await Promise.all([a.click('.save'), b.click('.save')]);
    for (const page of [a, b])
      await page.waitForFunction(() => document.querySelector('#saved').textContent === 'Shortlist (2)');
    await h.bg(
      (jobUrl) =>
        globalThis.JTF.store.addHistory({
          jobUrl,
          url: jobUrl + '?gh_src=example',
          role: 'Software Engineer',
          company: 'Acme',
        }),
      url,
    );
    await a.waitForFunction(() => !document.querySelector('.posting'));
    await a.uncheck('#hide');
    assert.match(await a.textContent('.posting'), /Filled \d+ \w+, not sent/);
    opening.closingDate = date(-2); // closed in every time zone: date() is a UTC day, the page's is the machine's
    await a.click('#refresh');
    await a.waitForSelector('#refresh:enabled:visible');
    await a.reload();
    await a.waitForSelector('#load:enabled');
    // Back with roles saved: the shortlist is what the page opens on, its closed roles in a group of their own.
    assert.equal(await a.getAttribute('#saved', 'aria-pressed'), 'true');
    assert.equal(await a.locator('#roles .posting').count(), 0);
    assert.equal(await a.textContent('#closed-title'), 'Closed (2)');
    await a.click('#closed-title');
    assert.equal(await a.locator('.posting').count(), 2);
    assert.equal(
      await a.locator('.posting .pill.warn').filter({ hasText: 'Closed' }).count(),
      2,
      'fresh deadlines stay on the offline shortlist',
    );
    // A note put on one, then the role taken off and put back: the note is still there.
    const card = a.locator('.posting').first();
    assert.match(await card.textContent(), /Leaves your shortlist on \d+ \w+/);
    await card.locator('.marks .link').click();
    await card.locator('textarea').fill('Ask Grace'); // kept as it is typed, without leaving the box
    await a.waitForFunction(() => /Stays on your shortlist/.test(document.querySelector('.posting').textContent));
    await card.locator('.save').click();
    await b.waitForFunction(() => document.querySelector('#saved').textContent === 'Shortlist (1)');
    await card.locator('.save').click();
    await b.waitForFunction(() => document.querySelector('#saved').textContent === 'Shortlist (2)');
    // A month later the other has gone, and the one with a note is still there.
    const later = await h.bg(async (ms) => {
      const { store } = globalThis.JTF;
      await globalThis.JTFBackground.tidyUp({ force: true });
      await globalThis.JTFBackground.tidyUp({ force: true, now: Date.now() + ms });
      return (await store.getShortlist((await store.getActive()).profile.id)).map((r) => r.note);
    }, 31 * 86400000);
    assert.deepEqual(later, ['Ask Grace']);
    await b.waitForFunction(() => document.querySelector('#saved').textContent === 'Shortlist (1)');
    assert.equal(calls.length, 5);
    assert.ok(calls.every((c) => c.startsWith('GET ')));
    assert.deepEqual(errors, []);
  },
);

test('Find jobs opens a saved role offline, separates profiles and removes a deleted profile’s preferences', async (t) => {
  const h = await launch();
  t.after(() => h.close());
  const current = await h.setProfile(PROFILE);
  const page = await h.extPage('tracker/jobs.html');

  await until(page.call, () => !document.querySelector('#load').disabled);
  await page.call(async (id) => {
    const { jobs, discover } = globalThis.JTF;
    const [board] = discover.trackrBoards();
    const list = jobs.trackr(
      [{ name: 'Placement', url: 'https://jobs.example/software', company: { name: 'Example' } }],
      board,
    );
    await globalThis.JTF.api.storage.local.set({
      ['shortlist:' + id]: [null, { url: list[0].url }, ...list, { ...list[0], key: 'obsolete' }],
    });
    document.querySelector('#interests input').click();
  }, current);
  await until(page.call, () => document.querySelector('#saved').textContent === 'Shortlist (1)');
  await page.call(() => document.querySelector('#saved').click());
  const title = await until(page.call, () => document.querySelector('.posting .title')?.textContent);
  assert.equal(title, 'Placement');
  await page.close();
  const check = await h.bg(async (id) => {
    const { store, api } = globalThis.JTF;
    const keys = ['shortlist:' + id, 'jobInterests:' + id];
    const data = await api.storage.local.get(keys);
    const backup = await store.exportData();
    const other = await store.createProfile('Other');
    const second = await api.storage.local.get('shortlist:' + other.id);
    await store.deleteProfile(id);
    return [
      Object.keys(data).length,
      Object.keys(second).length,
      Object.keys(await api.storage.local.get(keys)).length,
      JSON.stringify(backup).includes('jobs.example/software'),
    ];
  }, current);
  assert.deepEqual(check, [2, 0, 0, false]);
});

test('Find jobs: a role you applied to under another profile of yours is one you applied to, a friend’s is not', async (t) => {
  const h = await launch();
  t.after(() => h.close());
  const current = await h.setProfile(PROFILE);
  await h.bg(async (id) => {
    const { store, jobs, discover, api } = globalThis.JTF;
    const { all } = await store.getActive();
    const finance = await store.createProfile('Finance');
    const friend = await store.createProfile('Grace');
    const { personal, contact } = all.profiles[id];
    await store.saveProfile({ ...finance, personal, contact });
    const hers = { firstName: 'Grace', lastName: 'Hopper' };
    await store.saveProfile({ ...friend, personal: hers, contact: { email: 'grace@example.org' } });
    const url = (n) => `https://job-boards.greenhouse.io/acme/jobs/${n}`;
    const row = (n) => ({ name: `Analyst ${n}`, url: url(n), company: { name: 'Acme' } });
    const [board] = discover.trackrBoards();
    const at = Date.now();
    const sent = (n, profileId) => ({
      ...{ id: 'a' + n, url: url(n), jobUrl: url(n), role: `Analyst ${n}`, company: 'Acme', profileId },
      ...{ date: at, updatedAt: at, stage: 'applied', manual: { stage: 'applied', at } },
    });
    await api.storage.local.set({
      ['shortlist:' + id]: jobs.trackr([row(4412345), row(4412346)], board),
      history: [sent(4412345, finance.id), sent(4412346, friend.id)],
    });
  }, current);
  const page = await h.extPage('tracker/jobs.html');
  const said = await until(page.call, () => {
    const cards = [...document.querySelectorAll('.posting')];
    return (
      cards.length === 2 && cards.map((c) => [c.querySelector('.title').textContent, /Applied/.test(c.textContent)])
    );
  });
  assert.deepEqual(
    new Map(said),
    new Map([
      ['Analyst 4412345', true],
      ['Analyst 4412346', false],
    ]),
  );
});

test('Check advert: a job Workday’s board has closed is said to be, and the shortlist then has it under Closed', async (t) => {
  const h = await launch();
  t.after(() => h.close());
  const profile = await h.setProfile(PROFILE);
  await h.bg(async (id) => {
    const { jobs, discover, store } = globalThis.JTF;
    const at = 'https://acme.wd103.myworkdayjobs.com/Acme/job/London-UK/';
    const closes = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
    const list = ['Summer-Analyst_R3691', 'Spring-Week_R3692'].map((path) => ({
      name: path.replace(/_.*/, '').replace('-', ' '),
      company: { name: 'Acme' },
      url: at + path,
      closingDate: closes,
    }));
    await store.updateShortlist(id, () => jobs.trackr(list, discover.trackrBoards()[0]));
  }, profile);
  const page = await h.extPage('tracker/jobs.html');
  await until(page.call, () => !document.querySelector('#load').disabled);
  // What its board answers for a job it has and shows no more.
  await page.call(() => {
    globalThis.fetch = async (url) => {
      const gone = /R3691/.test(String(url));
      const body = gone ? { errorCode: 'S22', httpStatus: 403, message: 'permission denied' } : {};
      return new Response(JSON.stringify(body), { status: gone ? 403 : 500 });
    };
  });
  await until(page.call, () => document.querySelectorAll('#roles .posting').length === 2);
  const say = (role) =>
    page.call((r) => {
      const card = [...document.querySelectorAll('.posting')].find((c) => c.textContent.includes(r));
      card.querySelector('.timing .link').click();
    }, role);
  await say('Summer Analyst');
  await say('Spring Week');
  const words = () => [...document.querySelectorAll('.evidence')].map((e) => e.textContent).sort();
  await until(page.call, () => /closed/.test([...document.querySelectorAll('.evidence')].map((e) => e.textContent)));
  await until(page.call, () => /Couldn’t/.test([...document.querySelectorAll('.evidence')].map((e) => e.textContent)));
  assert.deepEqual(await page.call(words), [
    'Couldn’t confirm the advert. Open the employer’s link to check.',
    'This job has closed.',
  ]);
  await until(h.bg, async (id) => (await globalThis.JTF.store.getShortlist(id)).some((r) => r.goneAt), profile);
  await page.close();
  const again = await h.extPage('tracker/jobs.html');
  await until(again.call, () => document.querySelector('#closed-title')?.textContent === 'Closed (1)');
  const closed = await again.call(() => document.querySelector('#closed-roles').textContent);
  assert.match(closed, /Summer Analyst.*Closed.*No longer taking applications/s);
  assert.match(closed, /Leaves your shortlist on/);
  assert.equal(await again.call(() => document.querySelectorAll('#roles .posting').length), 1);
  await again.close();
});
test(
  'Find jobs marks what looks applied to, was tried or was turned down, and shows what Trackr notes of a role',
  { skip: isFirefox && 'uses Playwright request routing' },
  async (t) => {
    const h = await launch();
    t.after(() => h.close());
    await h.setProfile(PROFILE);
    const now = Date.now(); // once: a run across midnight compares with the days it stored
    const ago = (days) => now - days * 86400000;
    const day = (at) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const site = (n) => 'https://careers.acme.example/jobs/' + n;
    const names = ['Summer Analyst', 'Summer Trader', 'Data Intern', 'Risk Intern', 'Quant Intern'];
    const programmes = names.map((name, i) => ({
      name,
      url: site(1001 + i),
      company: { name: 'Acme' },
      openingDate: new Date(ago(60)).toISOString(),
      locations: ['UK|London'],
      ...(i === 4 ? { notes: '2027 and 2028 grads only', cv: true, coverLetter: 'No' } : {}),
    }));
    const page = await h.context.newPage();
    await page.route(/^https?:/, (route) => {
      const type = new URL(route.request().url()).searchParams.get('type');
      return route.fulfill({ json: { programmes: type === 'summer-internships' ? programmes : [] } });
    });
    const sent = (at) => [{ kind: 'sent', at, messageId: 'page:x' }];
    await h.bg(
      async (entries) => {
        for (const e of entries) await globalThis.JTF.store.addHistory({ ...e, updatedAt: e.date });
      },
      [
        // Sent on the employer's Workday, listed by its own careers site.
        {
          url: 'https://acme.wd3.myworkdayjobs.com/en-GB/Careers/job/London/Summer-Analyst_R-10223',
          company: 'Acme Ltd',
          role: 'Summer Analyst (R-10223)',
          location: 'London',
          date: ago(9),
          stage: 'applied',
          events: sent(ago(9)),
        },
        { url: site(1002), company: 'Acme', role: names[1], date: ago(29), old: { at: ago(12) } },
        {
          url: site(1003),
          company: 'Acme',
          role: names[2],
          date: ago(20),
          stage: 'rejected',
          events: [...sent(ago(20)), { kind: 'rejected', at: ago(6), messageId: 'm1' }],
        },
        // Last year's: “Applied 8 Dec” would read as this month's.
        { url: site(1004), company: 'Acme', role: names[3], date: ago(380), stage: 'applied', events: sent(ago(380)) },
      ],
    );
    await page.goto(h.extUrl('tracker/jobs.html'));
    await page.waitForSelector('#load:enabled');
    await page.selectOption('#group', 'Hong Kong Finance');
    await page.uncheck('#extras');
    await page.uncheck('#simplify');
    await page.click('#load');
    await page.waitForSelector('#refresh:enabled:visible');
    const card = (name) => page.locator('.posting').filter({ hasText: name });
    // “Hide applied” is ticked from the start: it hides what the log is sure of, never what only looks applied to.
    assert.equal(await page.isChecked('#hide'), true);
    assert.equal(await page.locator('.posting').count(), 3);
    assert.ok((await card(names[0]).textContent()).includes('Looks applied, ' + day(ago(9))));
    assert.ok((await card(names[1]).textContent()).includes('Tried ' + day(ago(29)) + ', not sent'));
    const noted = await card(names[4]).textContent();
    assert.match(noted, /No letter/);
    assert.match(noted, /Trackr: 2027 and 2028 grads only/);
    await page.uncheck('#hide');
    assert.equal(await page.locator('.posting').count(), 5);
    const said = await card(names[2]).textContent();
    assert.ok(said.includes('Turned down ' + day(ago(6))) && !/Applied/.test(said));
    assert.ok(
      (await card(names[3]).textContent()).includes(`Applied ${day(ago(380))} ${new Date(ago(380)).getFullYear()}`),
    );
    if (process.env.JTF_SHOT) await page.screenshot({ path: process.env.JTF_SHOT, fullPage: true });
    // On the shortlist, only the ones sent for certain can't be got ready again.
    for (const name of names) {
      await card(name).locator('.save').click();
      await page.waitForFunction(
        (n) => document.querySelector('#saved').textContent === `Shortlist (${n})`,
        [names.indexOf(name) + 1],
      );
    }
    await page.click('#saved');
    const ready = await page
      .locator('.posting')
      .filter({ has: page.locator('.tick') })
      .locator('.title')
      .allTextContents();
    assert.deepEqual(ready.sort(), [names[0], names[1], names[4]].sort());
    assert.match(await card(names[4]).textContent(), /Trackr: 2027 and 2028 grads only/);
  },
);
