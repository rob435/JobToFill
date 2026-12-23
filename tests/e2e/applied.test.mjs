// End-to-end: what the application log learns from the page. An application filled is "Filled" until the person presses
// the button that sends it and the page says it went; the same words anywhere else change nothing. On an employer's own
// site (tests/fixtures/sent/apply.html, both browsers), and on Lever's and Greenhouse's own addresses, their pages as
// they are served (Chromium, which can answer for them).
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { frameWith, isFirefox, launch, PROFILE, until } from './harness.mjs';

let h;
const DAY = 86400000;
const UUID = '0f4a1a5e-7f3e-4d55-9d2e-1f8c6c1f2a11';
const OTHER = '7c1b2d3e-1111-4222-8333-444455556666';
const fixture = (name) => fs.readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const chromium = { skip: isFirefox && 'needs Chromium’s request routing' };

before(async () => {
  h = await launch();
  await h.setProfile(PROFILE);
  await h.setSettings({ aiAnswers: false, scanEnabled: false });
});
after(() => h && h.close());
beforeEach(() => h.bg(() => globalThis.JTF.store.clearHistory()));

const history = () => h.bg(() => globalThis.JTF.store.getHistory());
const stages = async () => (await history()).map((a) => [a.role, a.stage]);
/** The log once it says this, or as it is after the wait. */
async function settled(want, timeout = 8000) {
  const deadline = Date.now() + timeout;
  let got = await stages();
  while (JSON.stringify(got) !== JSON.stringify(want) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    got = await stages();
  }
  return got;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Fill the page of a tab and wait for its entry in the log. */
async function filled(page, n = 1) {
  const result = await h.fill(page);
  assert.ok(result.filled >= 4, `filled ${result.filled}`);
  await until(h.bg, async (min) => (await globalThis.JTF.store.getHistory()).length >= min, n);
  return result;
}

test('sent: "Filled" until the person submits and the page says so, then "Applied", with the day and its words', async () => {
  const page = await h.open('sent/apply.html?then=swap');
  await filled(page);
  assert.deepEqual(await stages(), [['Graduate Software Engineer', 'filled']]);
  // Saving a draft is not sending it, nor is the posting's own "Once your application has been submitted…".
  await page.click('#save');
  await wait(1200);
  assert.deepEqual(await stages(), [['Graduate Software Engineer', 'filled']]);
  await page.click('button[type="submit"]');
  assert.deepEqual(await settled([['Graduate Software Engineer', 'applied']]), [
    ['Graduate Software Engineer', 'applied'],
  ]);
  const [a] = await history();
  assert.deepEqual([a.events.length, a.events[0].kind], [1, 'sent']);
  assert.equal(a.events[0].quote, 'Your application has been submitted.');
  assert.ok(Math.abs(a.events[0].at - Date.now()) < 60000);
  await page.close();
});

test('sent: turned down by the form, and later words on other pages, never count', async () => {
  const page = await h.open('sent/apply.html?then=nothing');
  await filled(page);
  await page.click('button[type="submit"]');
  await wait(1500);
  for (const near of ['near-posting', 'near-privacy', 'near-list', 'near-form']) {
    await page.goto(h.url(`sent/${near}.html`));
    await wait(700);
  }
  assert.deepEqual(await stages(), [['Graduate Software Engineer', 'filled']]);
  await page.close();
});

test('sent: a confirmation with nothing pressed, or in another tab, is not this application’s', async () => {
  const page = await h.open('sent/apply.html');
  await filled(page);
  await page.goto(h.url('sent/workable.html'));
  const other = await h.open('sent/workable.html');
  await wait(1200);
  assert.deepEqual(await stages(), [['Graduate Software Engineer', 'filled']]);
  await other.close();
  // The page is read on the application's own site only, never on what else is opened in its tab.
  const reads = async () =>
    h.bg(
      async (tabId) =>
        (
          await globalThis.JTF.api.scripting.executeScript({
            target: { tabId },
            func: () => !!globalThis.__jtfApplied,
          })
        )[0].result,
      await h.tabId(page),
    );
  assert.equal(await reads(), true);
  await page.goto(h.url('sent/workable.html', '127.0.0.1'));
  await wait(700);
  assert.equal(await reads(), false);
  await page.close();
});

test('sent: the next page says it, or the same page seconds later in a shadow root', async () => {
  const page = await h.open('sent/apply.html?then=page&to=successfactors.html');
  await filled(page);
  await page.click('button[type="submit"]');
  assert.deepEqual(await settled([['Graduate Software Engineer', 'applied']]), [
    ['Graduate Software Engineer', 'applied'],
  ]);
  await page.goto(h.url('sent/apply.html?then=slow&role=Data+Scientist&job=20202'));
  await filled(page, 2);
  await page.click('button[type="submit"]');
  const both = [
    ['Data Scientist', 'applied'],
    ['Graduate Software Engineer', 'applied'],
  ];
  assert.deepEqual(await settled(both), both);
  await page.close();
});

test('sent: the next page asks for a code, shows a last look or failed: it stays filled', async () => {
  const page = await h.open('sent/apply.html');
  for (const [i, say] of ['code', 'look', 'failed'].entries()) {
    await page.goto(h.url(`sent/apply.html?then=page&to=not-yet.html?say=${say}&role=Role+${say}&job=3030${i}`));
    await filled(page, i + 1);
    await page.click('button[type="submit"]');
    await page.waitForFunction(() => /not-yet/.test(location.pathname));
    await wait(1800);
    assert.deepEqual((await stages())[0], [`Role ${say}`, 'filled']);
  }
  await page.close();
});

test(
  'sent: a second job at a portal whose forms share one address is its own, and is marked when it goes',
  chromium,
  async () => {
    const form = fixture('sent/apply.html');
    const posting = (role, n) =>
      `<title>${role} | HSBC</title><h1>${role}</h1><a id="apply" href="https://apply.careers.hsbc.example/">Apply</a><script>sessionStorage.role='${role}'</script>${n}`;
    const jobs = { 1373576757: 'Markets Off-Cycle Internship', 1373565757: 'Private Bank Graduate Programme' };
    await h.context.route('https://apply.careers.hsbc.example/**', (route) => {
      const n = (/\/(\d+)\/$/.exec(new URL(route.request().url()).pathname) || [])[1];
      const body = n
        ? posting(jobs[n], n)
        : form.replace('<script>', "<script>document.getElementById('role').textContent = sessionStorage.role;");
      route.fulfill({ contentType: 'text/html', body });
    });
    const page = await h.context.newPage();
    let n = 0;
    for (const [id, role] of Object.entries(jobs)) {
      await page.goto(`https://apply.careers.hsbc.example/emergingtalent/job/London-${role.replace(/ /g, '-')}/${id}/`);
      await page.click('#apply');
      await page.waitForSelector('#application');
      await filled(page, ++n);
      await page.click('button[type="submit"]');
      await until(h.bg, async () => (await globalThis.JTF.store.getHistory())[0].stage === 'applied');
    }
    assert.deepEqual(
      (await history()).map((a) => a.stage),
      ['applied', 'applied'],
    );
    await page.close();
  },
);

test('sent: Undo on another form in the tab leaves the application; with the log off, nothing is read or written', async () => {
  const page = await h.open('sent/apply.html');
  await filled(page);
  await page.goto(h.url('sent/not-yet.html?say=enquiry'));
  await h.fill(page);
  const { undone } = await h.handler('jtf:undo', page);
  assert.ok(undone > 0);
  await wait(600);
  assert.deepEqual(
    (await history()).filter((a) => a.old),
    [],
  );

  // The page is being read for its word; switched off, it is let go of, and what it says is nobody's news.
  await page.goto(h.url('sent/apply.html?role=Data+Scientist&job=20202'));
  await filled(page, 1);
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory()).some((a) => a.role === 'Data Scientist'));
  await h.setSettings({ logApplications: false });
  await wait(400);
  await page.click('button[type="submit"]');
  await wait(1500);
  assert.ok((await history()).every((a) => a.stage === 'filled'));
  assert.deepEqual(
    await h.bg(async () =>
      Object.keys(await globalThis.JTF.api.storage.session.get(null)).filter((k) => /^sent:/.test(k)),
    ),
    [],
  );
  await h.setSettings({ logApplications: true });
  await page.close();
});

test('sent: filled again is one entry, and taking a fill back puts it with the old attempts', async () => {
  const page = await h.open('sent/apply.html');
  await filled(page);
  await page.reload();
  await h.fill(page);
  await wait(500);
  const [only, ...rest] = await history();
  assert.equal(rest.length, 0);
  // Refilled, it is more than this one fill's: Undo leaves it.
  await h.handler('jtf:undo', page);
  await wait(500);
  assert.equal((await history())[0].old, undefined);

  await page.goto(h.url('sent/apply.html?role=Data+Scientist&job=20202'));
  await filled(page, 2);
  await h.handler('jtf:undo', page);
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory()).some((a) => a.old));
  const [undone, first] = await history();
  assert.deepEqual([undone.role, !!undone.old, first.id, !!first.old], ['Data Scientist', true, only.id, false]);
  // Filled again after all, it is back; and sent, it is an application.
  await h.fill(page);
  await until(h.bg, async () => !(await globalThis.JTF.store.getHistory()).some((a) => a.old));
  await page.click('button[type="submit"]');
  const end = [
    ['Data Scientist', 'applied'],
    ['Graduate Software Engineer', 'filled'],
  ];
  assert.deepEqual(await settled(end), end);
  await page.close();
});

test('sent: Lever’s own thanks page, and never another job’s', chromium, async () => {
  const form = fixture('lever.html').replace('</form>', '<button type="submit">Submit application</button></form>');
  await h.context.route('https://jobs.lever.co/**', (route) => {
    const thanks = /\/thanks$/.test(new URL(route.request().url()).pathname);
    // The form posts to its own address and is answered with the thanks page's.
    if (route.request().method() === 'POST')
      return route.fulfill({ status: 303, headers: { location: `/acme/${UUID}/thanks` } });
    return route.fulfill({ contentType: 'text/html', body: thanks ? fixture('sent/lever.html') : form });
  });
  const page = await h.context.newPage();
  await page.goto(`https://jobs.lever.co/acme/${UUID}/apply`);
  await filled(page);
  await page.goto(`https://jobs.lever.co/acme/${OTHER}/thanks`);
  await wait(1200);
  assert.equal((await history())[0].stage, 'filled', 'another job’s confirmation');
  await page.goto(`https://jobs.lever.co/acme/${UUID}/apply`);
  await h.fill(page);
  await page.evaluate(() => {
    document.querySelector('#application-form').action = location.pathname;
    document.querySelector('#application-form').noValidate = true;
  });
  await page.goto(`https://jobs.lever.co/acme/${UUID}/thanks`); // where its own submit goes
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory())[0].stage === 'applied');
  const [a, ...rest] = await history();
  assert.deepEqual([rest.length, a.events[0].quote], [0, 'Application submitted!']);
  await page.close();
});

test('sent: a Greenhouse board in an employer’s page confirms inside its frame', chromium, async () => {
  const board = 'https://job-boards.greenhouse.io/embed/job_app';
  await h.context.route('https://job-boards.greenhouse.io/**', (route) => {
    const { pathname } = new URL(route.request().url());
    const done = pathname.endsWith('/confirmation');
    const form = fixture('greenhouse.html').replace(
      '</body>',
      `<button id="send" type="button">Submit application</button><script>document.getElementById('send').onclick = () => {
        location.href = '${board}/confirmation?for=acme&token=7012001';
      };</script></body>`,
    );
    route.fulfill({ contentType: 'text/html', body: done ? fixture('sent/greenhouse.html') : form });
  });
  await h.context.route('https://careers.acme-robots.example/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<title>Data Engineer at Acme Robots</title><h1>Data Engineer</h1><p>Once your application has been submitted, we will be in touch.</p>
        <iframe id="grnhse_iframe" width="800" height="900" src="${board}?for=acme&token=7012001"></iframe>`,
    }),
  );
  const page = await h.context.newPage();
  await page.goto('https://careers.acme-robots.example/jobs/data-engineer');
  const frame = await frameWith(page, 'greenhouse.io', '#send');
  await filled(page);
  assert.equal((await history())[0].stage, 'filled');
  await frame.focus('#send'); // by the keyboard: a press like any other
  await page.keyboard.press('Enter');
  await until(h.bg, async () => (await globalThis.JTF.store.getHistory())[0].stage === 'applied');
  const [a] = await history();
  assert.deepEqual([a.events[0].from, a.host], ['job-boards.greenhouse.io', 'careers.acme-robots.example']);
  await page.close();
});

test('housekeeping: an attempt never sent is put away on its day and kept there two months', async () => {
  const page = await h.open('sent/apply.html');
  await filled(page);
  await page.close();
  // (A page on this machine is a try-out, the first to go: this one is an employer's.)
  await h.bg(() =>
    globalThis.JTF.store.updateHistory((list) => list.map((a) => ({ ...a, host: 'careers.acme.example' }))),
  );
  const run = (days) =>
    h.bg((ms) => globalThis.JTFBackground.tidyUp({ now: Date.now() + ms, force: true }), days * DAY);
  // (The clocks started before it: one from before the log could tell is kept until the person was asked.)
  await h.bg((ms) => globalThis.JTF.store.setTidy({ since: Date.now() - ms }), DAY);
  assert.equal((await run(13)).old, 0);
  assert.equal((await run(15)).old, 1);
  const [a] = await history();
  assert.ok(a.old.at > Date.now());
  assert.equal((await run(74)).removed, 0);
  assert.equal((await run(76)).removed, 1);
  assert.deepEqual(await history(), []);
  // And the alarm that runs it is set.
  assert.equal(await h.bg(async () => (await globalThis.JTF.api.alarms.get('jtf-tidy')).periodInMinutes), 1440);
});
