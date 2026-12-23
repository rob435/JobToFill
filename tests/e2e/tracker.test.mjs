// End-to-end, Chromium only: the application tracker. A job application is filled (the log keeps the employer and the
// role), then Nylas is mocked by routing the service worker's requests to api.us.nylas.com: the inbox holds Jane
// Street's rejection, a job alert and a newsletter, and the tracker page puts the rejection on the application.
import { after, before, test as base } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isFirefox, launch, until } from './harness.mjs';

// Playwright only routes requests made by service workers with this switched on (read at launch).
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';

const test = (name, fn) => base(name, { skip: isFirefox && 'needs Chromium service-worker routing' }, fn);
const NYLAS = { apiKey: 'nyk_test_key', region: 'us', grantId: 'grant-123', email: 'ada@example.com' };

let h;
let requests = [];
let hold = null; // a promise the inbox waits for before it answers
const DAY = 86400000;
const now = Math.floor(Date.now() / 1000);

// The inbox: what Nylas lists (no bodies), and each message as it reads one in full.
const MAIL = [
  {
    id: 'm-reject',
    subject: 'Your application to Jane Street',
    from: [{ name: 'Jane Street Recruiting', email: 'no-reply@us.greenhouse-mail.io' }],
    date: now - 3600,
    snippet: 'Thank you for your interest in Jane Street…',
    body: '<p>Dear Ada,</p><p>Thank you for your interest in Jane Street. Unfortunately, after careful consideration, we will not be moving forward with your application at this time.</p><p>Jane Street Recruiting</p>',
  },
  {
    id: 'm-alert',
    subject: 'New jobs for you: Software Engineer',
    from: [{ name: 'LinkedIn Job Alerts', email: 'jobalerts-noreply@linkedin.com' }],
    date: now - 7200,
    snippet: 'Jobs you may be interested in',
    body: '<p>Jobs you may be interested in: Software Engineer at Jane Street.</p>',
  },
  {
    id: 'm-news',
    subject: 'Your weekly digest',
    from: [{ name: 'The Economist', email: 'news@economist.com' }],
    date: now - 9000,
    snippet: 'This week…',
    body: '<p>This week…</p>',
  },
];

before(async () => {
  if (isFirefox) return;
  h = await launch();
  await h.context.route('https://api.us.nylas.com/**', async (route) => {
    await hold;
    const url = new URL(route.request().url());
    requests.push(url);
    const one = url.pathname.match(/\/messages\/([^/]+)$/);
    const pick = (m) => (one ? m : { id: m.id, subject: m.subject, from: m.from, date: m.date, snippet: m.snippet });
    if (one && !MAIL.some((m) => m.id === one[1])) return route.fulfill({ status: 404, body: '{}' });
    const data = one ? pick(MAIL.find((m) => m.id === one[1])) : MAIL.map(pick);
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ request_id: 'r', data }) });
  });
  await h.bg((config) => globalThis.JTF.store.setNylas(config), NYLAS);
});

after(() => h && h.close());

const errors = [];

/** An extension page, with its errors kept. */
async function openExt(path) {
  const page = await h.context.newPage();
  page.on('pageerror', (e) => errors.push(`${path}: ${e.message}`));
  await page.goto(h.extUrl(path));
  return page;
}

test('the log keeps the employer and role, and the tracker puts Jane Street’s rejection on that application', async () => {
  await h.bg(() => globalThis.JTF.store.clearHistory());
  // Two weeks ago, through Greenhouse: an entry as the fill writes it (the e2e fill test checks the fill writes one).
  await h.bg(
    (at) =>
      globalThis.JTF.api.storage.local.set({
        history: [
          {
            id: 'app-js',
            date: at,
            updatedAt: at,
            url: 'https://job-boards.greenhouse.io/janestreet/jobs/7012/apply',
            host: 'job-boards.greenhouse.io',
            title: 'Job Application for Software Engineer Intern at Jane Street',
            filled: 14,
            company: 'Jane Street',
            role: 'Software Engineer Intern',
            ats: 'greenhouse',
            stage: 'filled',
          },
          {
            id: 'app-other',
            date: at,
            updatedAt: at,
            url: 'https://jobs.lever.co/palantir/1b2c',
            host: 'jobs.lever.co',
            title: 'Palantir - Forward Deployed Engineer',
            filled: 9,
            company: 'Palantir',
            role: 'Forward Deployed Engineer',
            stage: 'filled',
          },
        ],
        tracker: { checkedAt: 0, seen: [], unsorted: [] },
      }),
    Date.now() - 14 * DAY,
  );
  await h.setSettings({ trackApplications: true });
  requests = [];

  // Opening the page looks at the inbox by itself.
  const page = await openExt('tracker/tracker.html');
  await page.waitForSelector('#apps tr[data-id="app-js"] .pill.bad');
  assert.equal(await page.textContent('#apps tr[data-id="app-js"] .pill'), 'Rejected at the CV screen');
  assert.equal(await page.textContent('#apps tr[data-id="app-other"] .pill'), 'Not sent yet');
  assert.match(
    await page.textContent('#status-text'),
    /3 new emails, 1 read in full · 1 update \(1 put on applications\)/,
  );
  assert.match(
    await page.textContent('#rejections'),
    /Rejected: 1 at the CV screen · 0 after a test · 0 after an interview/,
  );

  // Only the listing and the one from a recruiting system were asked for; the alert and the newsletter never in full.
  const read = requests.filter((u) => /\/messages\/[^/]+$/.test(u.pathname)).map((u) => u.pathname.split('/').pop());
  assert.deepEqual(read, ['m-reject']);
  const list = requests.find((u) => /\/messages$/.test(u.pathname));
  assert.equal(list.searchParams.get('select'), 'id,subject,from,date,snippet');
  assert.ok(+list.searchParams.get('received_after') > 0, 'only mail since the applications');

  // Its words, on opening the row.
  await page.click('#apps tr[data-id="app-js"] button[aria-expanded]');
  assert.match(await page.textContent('tr.detail'), /we will not be moving forward with your application at this time/);

  // A stage set by hand wins, and is said to be yours.
  await page.selectOption('#apps tr[data-for="app-js"] select', 'interview');
  await page.waitForSelector('#apps tr[data-id="app-js"] .yours');
  const stored = await h.bg(async () => (await globalThis.JTF.store.getHistory()).find((a) => a.id === 'app-js'));
  assert.equal(stored.stage, 'interview');
  assert.equal(stored.manual.stage, 'interview');

  // A second look reads nothing twice.
  requests = [];
  const again = await h.bg(() => globalThis.JTFBackground.checkApplications());
  assert.equal(again.looked, 0);
  assert.equal((await h.bg(async () => (await globalThis.JTF.store.getHistory())[0].events.length)) || 0, 1);
  await page.close();
});

test('with the tracker off, the page explains it and asks; Settings › Application log has the switch and the stage', async () => {
  await h.setSettings({ trackApplications: false });
  const page = await openExt('tracker/tracker.html');
  await page.waitForSelector('#setup:not([hidden])');
  assert.equal(await page.isChecked('#track'), false);
  assert.ok(await page.isHidden('#status'));
  await page.close();

  const settings = await openExt('options/options.html#history');
  await settings.waitForSelector('#sections[data-section="history"] input[name="trackApplications"]');
  assert.match(await settings.textContent('#sections table'), /Jane Street.*Software Engineer Intern/);
  await settings.check('input[name="trackApplications"]');
  await until(h.bg, async () => (await globalThis.JTF.store.getSettings()).trackApplications === true);
  await settings.close();
  assert.deepEqual(errors, []);
});

/** An entry of the log, last filled `days` ago. */
const entry = (id, days, over = {}) => ({
  id,
  date: Date.now() - days * DAY,
  updatedAt: Date.now() - days * DAY,
  url: `https://${id}.example.com/apply`,
  host: `${id}.example.com`,
  company: `${id[0].toUpperCase()}${id.slice(1)}`,
  role: 'Analyst',
  filled: 12,
  stage: 'filled',
  ...over,
});
/** The log and what goes with it, the inbox just looked at. */
const seed = (history, over = {}) =>
  h.bg((items) => globalThis.JTF.api.storage.local.set(items), {
    history,
    tidy: { since: Date.now() - 99 * DAY, ranAt: Date.now() },
    tracker: { checkedAt: Date.now() - DAY, seen: [], unsorted: [], lastRun: { at: Date.now() } },
    ...over,
  });
const stored = (id) => h.bg(async (i) => (await globalThis.JTF.store.getHistory()).find((a) => a.id === i) || null, id);

/** Applications with Acme's row open; `press` holds a button down for a moment, as a person does. */
async function openLog() {
  await seed([entry('acme', 3), entry('globex', 4), entry('initech', 5)]);
  const page = await openExt('tracker/tracker.html');
  await page.click('#apps tr[data-id="acme"] .more button[aria-expanded]');
  const press = async (selector) => {
    const button = page.locator(selector);
    await button.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await button.boundingBox();
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.waitForTimeout(250);
    await page.mouse.up();
  };
  return { page, press, note: '#detail-acme textarea' };
}

test('a note typed while the inbox is being read stays, and so does the caret in it', async () => {
  await h.setSettings({ trackApplications: true });
  const { page, note } = await openLog();
  let answer;
  hold = new Promise((resolve) => (answer = resolve));
  await page.click('#check');
  await page.click(note);
  await page.keyboard.type('Rang Grace');
  answer();
  hold = null;
  await page.waitForFunction(() => !document.querySelector('#check').disabled);
  await page.waitForTimeout(300);
  await page.keyboard.type(', again on Monday');
  assert.equal(await page.inputValue(note), 'Rang Grace, again on Monday');
  assert.match(await page.textContent('#status-text'), /^Looked at your inbox today/);
  await until(h.bg, async () => /Monday$/.test((await globalThis.JTF.store.getHistory())[0].notes));
  await page.close();
  assert.deepEqual(errors, []);
});

test('after typing a note, the next button works at the first press, and the note is saved', async () => {
  const { page, press, note } = await openLog();
  await page.click(note);
  await page.keyboard.type('Rang Grace');
  await page.waitForTimeout(800); // saved while the box still has the caret: a redraw is waiting
  await press('#apps tr[data-id="globex"] .more button[aria-expanded]');
  await page.waitForSelector('#detail-globex', { timeout: 2000 });
  // Left at once: saved all the same, and removed straight from the box, it comes back with its note.
  await page.click('#detail-globex textarea');
  await page.keyboard.type('Referred by Alan');
  await press('#detail-globex button.danger');
  await page.waitForFunction(() => !document.querySelector('#apps tr[data-id="globex"]'), null, { timeout: 2000 });
  await page.click('#note button');
  await page.waitForSelector('#apps tr[data-id="globex"]');
  assert.deepEqual([(await stored('acme')).notes, (await stored('globex')).notes], ['Rang Grace', 'Referred by Alan']);
  await page.close();
  assert.deepEqual(errors, []);
});

test('an email to sort keeps what was chosen for it through a drawing of the page, and can be an old attempt’s', async () => {
  const u = (id, apps) => ({
    messageId: id,
    at: Date.now() - DAY,
    from: 'Acme Recruiting <no-reply@us.greenhouse-mail.io>',
    subject: `About ${id}`,
    kind: 'test',
    detail: '',
    quote: 'Please complete the test.',
    why: 'you applied to Acme 2 times and it doesn’t say which role',
    apps,
  });
  const old = { company: 'Acme', role: 'Trader', old: { at: Date.now() - 3 * DAY } };
  await seed(
    [
      entry('acme', 3),
      entry('try', 30, old),
      entry('copy', 31, { ...old, role: 'Copy', old: { at: 1, into: 'acme' } }),
    ],
    {
      tracker: {
        checkedAt: Date.now() - DAY,
        seen: [],
        unsorted: [u('m-one', []), u('m-two', ['try', 'acme'])],
        lastRun: { at: Date.now() },
      },
    },
  );
  const page = await openExt('tracker/tracker.html');
  const one = '#unsorted-list li:nth-child(1)';
  await page.selectOption(`${one} select`, 'new');
  await page.fill(`${one} input`, '');
  await page.click(`${one} input`);
  await page.keyboard.type('Globex Trading');
  // A fill is logged meanwhile; then on to the button with the keyboard, and the page is drawn again.
  await h.bg(() => globalThis.JTF.store.updateHistory((list) => list.map((a) => ({ ...a, filled: 33 }))));
  await page.waitForTimeout(300);
  await page.evaluate(() => (document.querySelector('#unsorted-list li').dataset.before = 'yes'));
  await page.keyboard.press('Tab');
  await page.waitForFunction(() => !document.querySelector('#unsorted-list li[data-before]'));
  assert.equal(await page.inputValue(`${one} input`), 'Globex Trading');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('#unsorted-list li').length === 1);
  assert.equal((await h.bg(async () => (await globalThis.JTF.store.getHistory())[0].company)) || '', 'Globex Trading');

  assert.deepEqual(
    await page.locator(`${one} optgroup`).evaluateAll((gs) => gs.map((g) => [g.label, g.children.length])),
    [
      ['Could be', 2],
      ['Or', 1],
    ],
  );
  await page.selectOption(`${one} select`, 'try');
  await page.click(`${one} button.primary`);
  await page.waitForSelector('#unsorted', { state: 'hidden' });
  const back = await stored('try');
  assert.deepEqual([back.old, back.stage], [undefined, 'test'], 'an old attempt with news is an application');
  await page.close();
  assert.deepEqual(errors, []);
});

test('a stage chosen in the list shows at once, with the list still focused', async () => {
  const { page } = await openLog();
  const stage = '#detail-acme select';
  await page.focus(stage);
  await page.selectOption(stage, 'interview');
  await page.waitForSelector('#apps tr[data-id="acme"] .yours', { timeout: 3000 });
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'stage:acme');
  assert.equal(await page.inputValue(stage), 'interview');
  await page.close();
  assert.deepEqual(errors, []);
});

test('a stage chosen shows though the page is drawn again while it is being saved', async () => {
  const { page } = await openLog();
  const stage = '#detail-acme select';
  await page.evaluate(() => {
    const { runtime } = globalThis.JTF.api;
    const send = runtime.sendMessage.bind(runtime);
    runtime.sendMessage = async (m) => {
      const got = await send(m);
      if (m.type === 'jtf:tracker-edit') await new Promise((done) => (globalThis.let = done));
      return got;
    };
  });
  await page.focus(stage);
  await page.selectOption(stage, 'interview');
  await page.waitForFunction(() => globalThis.let);
  // The look at the inbox ends, say: the list you chose from is another one now.
  await page.$eval(stage, (n) => (n.dataset.before = 'yes'));
  await page.$eval('#track', (n) => n.dispatchEvent(new Event('change')));
  await page.waitForFunction((s) => !document.querySelector(s).dataset.before, stage);
  await page.evaluate(() => globalThis.let());
  await page.waitForSelector('#apps tr[data-id="acme"] .yours', { timeout: 3000 });
  assert.equal(await page.inputValue(stage), 'interview');
  await page.close();
  assert.deepEqual(errors, []);
});

test('Undo of “I sent it” takes back that alone: a note and an email since stay', async () => {
  const { page, press, note } = await openLog();
  await page.click('#apps tr[data-id="acme"] button:has-text("I sent it")');
  await page.waitForSelector('#apps tr[data-id="acme"] .pill.sent');
  await page.click(note);
  await page.keyboard.type('Rang Grace');
  await h.bg(() =>
    globalThis.JTF.store.updateHistory((list) => {
      const test = { kind: 'test', at: Date.now(), messageId: 'm-test', subject: 'Your test' };
      return list.map((a) => (a.id === 'acme' ? globalThis.JTF.tracker.advance(a, test) : a));
    }),
  );
  await page.waitForTimeout(800);
  await press('#note button');
  await page.waitForFunction(() => !document.querySelector('#note button'));
  const acme = await stored('acme');
  assert.deepEqual(
    [acme.notes, acme.events && acme.events.map((e) => e.messageId), acme.stage],
    ['Rang Grace', ['m-test'], 'test'],
  );
  await page.close();
  assert.deepEqual(errors, []);
});

test('one you pressed Submit on is asked about in its row: “I sent it” dates it, “No” ends it, and it isn’t put away', async () => {
  const at = Date.now() - 30 * DAY;
  const pressed = { at, host: 'x' };
  await seed([entry('acme', 31, { pressed }), entry('globex', 31, { pressed }), entry('initech', 1)]);
  await h.bg(() => globalThis.JTFBackground.tidyUp({ force: true }));
  const page = await openExt('tracker/tracker.html');
  const row = (id) => page.locator(`#apps tr[data-id="${id}"]`);
  // (With its year once that is another one.)
  const year = new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' };
  const day = new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...year });
  const asks = `You pressed Submit on ${day}, but JobToFill didn’t see it go through. Did it?`;
  assert.equal(await row('acme').locator('.latest').textContent(), asks);
  assert.equal(await row('acme').locator('.pill').textContent(), 'Not confirmed');
  assert.deepEqual(await row('acme').locator('.more button').allTextContents(), ['I sent it', 'No', 'More']);
  assert.deepEqual(await row('initech').locator('.more button').allTextContents(), ['I sent it', 'More']);
  // Nor is it asked about anywhere else on the page.
  assert.equal(await page.isHidden('#earlier'), true);

  await row('acme').locator('button:has-text("I sent it")').click();
  await page.waitForSelector('#apps tr[data-id="acme"] .pill.sent');
  assert.match(await row('acme').locator('.when').textContent(), /^Applied/);
  assert.equal(await h.bg((a) => globalThis.JTF.tracker.sentAt(a), await stored('acme')), at);
  assert.equal((await stored('acme')).pressed, undefined);
  await row('globex').locator('button:has-text("No")').click();
  await page.waitForFunction(() => /marked as not sent/.test(document.querySelector('#note').textContent));
  // (The list is drawn again as the log changes, a moment after the note.)
  await page.waitForSelector('#apps tr[data-id="globex"] .pill:has-text("Not sent yet")');
  assert.equal((await stored('globex')).pressed, undefined);
  assert.deepEqual((await stored('globex')).passed, ['filled'], 'nor asked again on its form (lib/before.js)');
  await page.click('#note button');
  await page.waitForFunction((t) => document.querySelector('#apps').textContent.includes(t), asks);
  assert.equal((await stored('globex')).pressed.at, at);
  await page.close();
  assert.deepEqual(errors, []);
});

test('applications from before are asked about once, in the popup and on the page, before any is deleted', async () => {
  const before = () =>
    seed(
      [
        entry('acme', 40),
        entry('globex', 50, { old: { at: Date.now() - 2 * DAY } }),
        entry('kept', 60, { old: { at: Date.now() - 2 * DAY, into: 'acme' } }),
        entry('initech', 1),
      ],
      { tidy: { since: Date.now() - 20 * DAY, ranAt: Date.now() } },
    );
  await before();
  const later = (days) =>
    h.bg((ms) => globalThis.JTFBackground.tidyUp({ now: Date.now() + ms, force: true }), days * DAY);
  assert.equal((await later(300)).removed, 0, 'nobody has been asked');
  await before();

  const web = await h.open('sent/apply.html');
  const popup = await openExt(`popup/popup.html?tab=${await h.tabId(web)}`);
  await popup.waitForSelector('#earlier:not([hidden])');
  assert.match(await popup.textContent('#earlier'), /Did you send these 2 applications\?/);
  const opened = h.context.waitForEvent('page');
  await popup.click('#earlier-open');
  const page = await opened;
  await page.waitForSelector('#earlier:not([hidden])');
  assert.match(await page.textContent('#earlier-text'), /can’t tell whether the 2 applications you filled before/);
  // The copy of a merged one is said to be that, and isn’t yours to have sent.
  await page.click('#old-title');
  assert.match(await page.textContent('#old-list li[data-id="kept"]'), /the same application as Acme/);
  assert.equal(await page.locator('#old-list li[data-id="kept"] button').count(), 2);
  // Asked now, so the clock runs; and the popup doesn’t ask again.
  await until(h.bg, async () => (await globalThis.JTF.store.getTidy()).asked > 0);
  if (!popup.isClosed()) await popup.close();
  const again = await openExt(`popup/popup.html?tab=${await h.tabId(web)}`);
  await again.waitForFunction(() => document.querySelector('#version').textContent);
  await again.waitForTimeout(300);
  assert.ok(await again.isHidden('#earlier'));
  await again.close();

  await page.click('#earlier-none');
  await page.waitForFunction(() => document.querySelector('#earlier').hidden);
  await page.click('#note button');
  await page.waitForSelector('#earlier:not([hidden])');
  await page.click('#earlier-sent');
  await page.waitForFunction(() => document.querySelector('#earlier').hidden);
  assert.equal((await stored('globex')).stage, 'applied');
  await page.close();
  await web.close();
  assert.deepEqual(errors, []);
});

test('a deadline is the day it says, west of Greenwich too', async () => {
  const closes = new Date(Date.now() + 12 * DAY).toISOString().slice(0, 10);
  await h.bg(async (closingDate) => {
    const { store, api, jobs } = globalThis.JTF;
    const { profile } = await store.getActive();
    const [board] = globalThis.JTF.discover.trackrBoards();
    const role = { name: 'Analyst', company: { name: 'Acme' }, url: 'https://acme.example.com/apply', closingDate };
    await api.storage.local.set({ ['shortlist:' + profile.id]: jobs.trackr([role], board) });
  }, closes);
  await seed([entry('acme', 2)]);
  const page = await openExt('tracker/tracker.html');
  const cdp = await h.context.newCDPSession(page);
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Los_Angeles' });
  await page.reload();
  await page.waitForSelector('#apps tr[data-id="acme"] .latest .need, #apps tr[data-id="acme"] .latest div');
  const day = new Date(closes).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  assert.match(await page.textContent('#apps tr[data-id="acme"] .latest'), new RegExp(`^Send it by ${day}\\b`));
  // The export's days are the reader's as well.
  const file = page.waitForEvent('download');
  await page.click('#export');
  const csv = readFileSync(await (await file).path(), 'utf8');
  const local = await page.evaluate((ms) => new Date(ms).toLocaleDateString('en-CA'), (await stored('acme')).date);
  assert.ok(csv.split('\n')[1].startsWith(`"${local}","","Acme"`), csv);
  await page.close();
});

test('what needs doing comes first; unsent ones are said to be, and old attempts restored, deleted and put back', async () => {
  const invited = { kind: 'interview', at: Date.now() - DAY, messageId: 'm', subject: 'Interview', from: 'x' };
  const received = { kind: 'received', at: Date.now() - 40 * DAY, messageId: 'r', subject: 'Thank you', from: 'x' };
  await h.setProfile({});
  await h.bg(
    async ({ history, closes, since }) => {
      const { store, api, jobs } = globalThis.JTF;
      const { profile } = await store.getActive();
      const [board] = globalThis.JTF.discover.trackrBoards();
      const role = {
        name: 'Analyst',
        company: { name: 'Borealis' },
        url: 'https://borealis.example.com/apply',
        closingDate: closes,
      };
      await api.storage.local.set({
        history,
        tidy: { since, ranAt: Date.now() },
        ['shortlist:' + profile.id]: jobs.trackr([role], board),
      });
    },
    {
      history: [
        entry('waiting', 1, { events: [{ ...received, at: Date.now() - DAY }] }),
        entry('plain', 2),
        entry('borealis', 5),
        entry('quiet', 41, { events: [received] }),
        entry('meeting', 20, { events: [invited] }),
        entry('older', 60, { old: { at: Date.now() - DAY } }),
        entry('oldest', 70, { old: { at: Date.now() - DAY } }),
      ],
      closes: new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10),
      since: Date.now() - 3 * DAY,
    },
  );
  const page = await openExt('tracker/tracker.html');
  const order = () => page.$$eval('#apps tr.app', (rows) => rows.map((r) => r.dataset.id));
  await page.waitForSelector('#apps tr.app');
  assert.deepEqual(await order(), ['meeting', 'borealis', 'plain', 'quiet', 'waiting']);
  const next = (id) => page.textContent(`#apps tr[data-id="${id}"] .latest`);
  assert.match(await next('borealis'), /^Send it: closes in 2 days|^Send it: closes tomorrow/);
  assert.match(await next('quiet'), /^No reply for 40 days: worth a follow-up/);
  assert.equal(await page.textContent('#funnel .stage-filled .count'), '2');
  assert.equal(await page.textContent('#old-title'), 'Old attempts (2)');
  assert.equal(await page.isVisible('#old-list'), false);

  // One from before JobToFill looked for the confirmation: only you know, and you say so with the keyboard.
  const earlier = () => page.textContent('#earlier-text');
  assert.match(await earlier(), /can’t tell whether the 3 applications you filled before/, 'two are put away already');
  await page.focus('#apps tr[data-id="borealis"] .more button');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#apps tr[data-id="borealis"] .pill.sent');
  assert.match(await earlier(), /the 2 applications you filled before .* are deleted from Old attempts, the first on/);
  assert.equal(
    await page.evaluate(() => document.activeElement.dataset.key),
    'more:borealis',
    'the keyboard keeps its row',
  );
  assert.match(await page.textContent('#note'), /Borealis is marked as applied/);
  await page.click('#note button');
  await page.waitForSelector('#apps tr[data-id="borealis"] .pill.unsent');

  // The old attempts: one restored, the rest deleted, and taken back.
  await page.click('#old-title');
  await page.click('#old-list li[data-id="older"] button:has-text("Restore")');
  await page.waitForSelector('#apps tr[data-id="older"]');
  const kept = await h.bg(() => globalThis.JTFBackground.tidyUp({ force: true, now: Date.now() + 30 * 86400000 }));
  assert.equal((await h.bg(() => globalThis.JTF.store.getHistory())).find((a) => a.id === 'older').old, undefined);
  assert.ok(kept.old >= 1, 'the others left when their time came');
  page.on('dialog', (d) => d.accept());
  await page.waitForFunction(() => /Old attempts \([3-9]\)/.test(document.querySelector('#old-title').textContent));
  const before = await h.bg(async () => (await globalThis.JTF.store.getHistory()).length);
  await page.click('#old-delete');
  await page.waitForFunction(() => document.querySelector('#old').hidden);
  await page.click('#note button');
  await page.waitForFunction(() => !document.querySelector('#old').hidden);
  assert.equal(await h.bg(async () => (await globalThis.JTF.store.getHistory()).length), before);

  // Settings › Application log: how long, and Never.
  const settings = await openExt('options/options.html#history');
  await settings.selectOption('select[name="tidyAttempts"]', '0');
  await until(h.bg, async () => (await globalThis.JTF.store.getSettings()).tidyAttempts === 0);
  await page.waitForFunction(() => /stay until you delete them/.test(document.querySelector('#old-text').textContent));
  await settings.close();
  await page.close();
  assert.deepEqual(errors, []);
});

/* --------------------------------------------------------------- dates */

const LINK = 'https://www.hackerrank.com/test/4k2j/login?b=eyJ1';
const HACKERRANK = [{ name: 'HackerRank', email: 'support@hackerrankforwork.com' }];
/** Midday `n` days from now where the browser is (the tests' machine). */
const midday = (n, h = 12, m = 0) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, m);
};
const written = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
/** "Fri 4 Dec", as the page writes a day. */
const short = (d) =>
  d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
const sent = (id, company, days, over = {}) =>
  entry(id, days, {
    company,
    role: 'Software Engineer Intern',
    stage: 'applied',
    manual: { stage: 'applied', at: Date.now() - days * DAY },
    ...over,
  });
const email = (id, subject, body, over = {}) => ({
  id,
  subject,
  from: HACKERRANK,
  date: now - 3600,
  snippet: '',
  body,
  ...over,
});
/** The inbox holds these, and is looked at; the log these. */
async function inbox(mail, history, tracker = {}) {
  MAIL.splice(0, MAIL.length, ...mail);
  await h.setSettings({ trackApplications: true });
  await seed(history, { tracker: { checkedAt: Date.now() - DAY, seen: [], unsorted: [], datesRead: 1, ...tracker } });
  requests = [];
  const run = await h.bg(() => globalThis.JTFBackground.checkApplications());
  const page = await openExt('tracker/tracker.html');
  await page.waitForSelector('#apps tr.app');
  const row = (id) => page.locator(`#apps tr[data-id="${id}"]`);
  const need = (id) => row(id).locator('.latest > div').first().textContent();
  return { run, page, row, need };
}
/** Wait for the page to say `text` in a row's What's next. */
const says = (page, id, text) =>
  page.waitForFunction(
    ([i, t]) => (document.querySelector(`#apps tr[data-id="${i}"] .latest`) || {}).textContent?.includes(t),
    [id, text],
    { timeout: 5000 },
  );

test('a test’s email puts its day, its link and a calendar file on What’s next, and Done takes it off', async () => {
  const due = midday(9, 23, 59);
  const mail = email(
    'm-imc',
    'IMC Trading: coding test invitation',
    `<p>Hi Ada,</p><p>IMC invites you to complete a coding test. You applied on 3 March 2026.</p>
     <p>The link expires on <b>${written(due)}, 23:59</b>.</p><p><a href="${LINK}&amp;c=1">Start the test</a></p>
     <p>We’ll be in touch by ${written(midday(20))}.</p>
     <p><a href="https://www.hackerrank.com/unsubscribe">Unsubscribe</a> <a href="https://support.hackerrank.com/start">Help</a></p>`,
  );
  // The same from a firm never applied to: it waits to be sorted, with neither its date nor its link kept.
  const stray = email(
    'm-stray',
    'Rocket Widgets: coding test invitation',
    `<p>Rocket Widgets invites you to complete a coding test by ${written(due)}.</p><p><a href="${LINK}2">Start the test</a></p>`,
  );
  const { run, page, row, need } = await inbox([mail, stray], [sent('imc', 'IMC', 9)]);
  assert.deepEqual([run.matched, run.unsorted], [1, 1]);
  assert.equal(await need('imc'), `Do the coding test: due ${short(due)}, 23:59`);
  const link = row('imc').locator('a.date-open');
  assert.equal(await link.textContent(), 'Open the test');
  assert.equal(await link.getAttribute('href'), `${LINK}&c=1`);
  assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
  assert.match(await row('imc').locator('.latest').textContent(), /hackerrank\.com/);
  const kept = JSON.stringify(await h.bg(() => globalThis.JTF.store.getTracker()));
  assert.ok(kept.includes('m-stray') && !kept.includes('4k2j') && !kept.includes('"at":0,"ends"'), kept);

  // The calendar file.
  let file = page.waitForEvent('download');
  await row('imc').locator('button:has-text("Add to calendar")').click();
  const download = await file;
  assert.equal(download.suggestedFilename(), 'jobtofill-imc-coding-test.ics');
  const ics = readFileSync(await download.path(), 'utf8').replace(/\r\n /g, '');
  const stamp = due.toISOString().replace(/[-:]|\.\d+/g, '');
  assert.match(ics, new RegExp(`DTEND:${stamp}\\r\\nSUMMARY:IMC: coding test due 23:59\\r\\n`));
  assert.ok(ics.includes(`URL:${LINK}&c=1\r\n`), ics);
  assert.match(ics, /TRIGGER:-P1D/);

  // In More: the sentence that said it, and who.
  await row('imc').locator('.more button').click();
  const detail = page.locator('#detail-imc .dates');
  assert.match(await detail.textContent(), /Coding test: .*, 23:59from HackerRank’s email of /);
  assert.equal(await detail.locator('blockquote').textContent(), `“The link expires on ${written(due)}, 23:59.”`);

  // The exported list has the day, never the link.
  file = page.waitForEvent('download');
  await page.click('#export');
  const csv = readFileSync(await (await file).path(), 'utf8');
  assert.ok(csv.split('\n')[0].endsWith('"Test due","Interview on","Offer to answer by","Form closes"'), csv);
  assert.ok(csv.includes(`${due.toLocaleDateString('en-CA')} 23:59`), csv);
  assert.ok(!csv.includes('hackerrank.com/test'), csv);

  // Done, taken back, and done.
  await row('imc').locator('button:has-text("Done")').click();
  await says(page, 'imc', 'Coding test done, waiting to hear');
  assert.equal((await stored('imc')).dates[0].link, '');
  await page.click('#note button:has-text("Undo")');
  await says(page, 'imc', 'Do the coding test: due');
  assert.equal((await stored('imc')).dates[0].link, `${LINK}&c=1`);
  await row('imc').locator('button:has-text("Done")').click();
  await says(page, 'imc', 'waiting to hear');
  await page.close();
  assert.deepEqual(errors, []);
});

test('two dates in one email are asked about; neither opens the date box, and yours is asked about when an email since says another', async () => {
  const [a, b, mine] = [midday(8), midday(11), midday(9)];
  const mail = email(
    'm-two',
    'Citadel: online assessment',
    `<p>Citadel invites you to complete an online assessment by ${written(a)}.</p><p>The link expires on ${written(b)}.</p>`,
  );
  const { page, row, need } = await inbox([mail], [sent('citadel', 'Citadel', 9), sent('later', 'Akuna', 9)]);
  assert.equal(await need('citadel'), 'Two dates in the email: which is it?');
  assert.deepEqual(await row('citadel').locator('.date-row button').allTextContents(), [short(a), short(b), 'Neither']);
  await row('citadel').locator('.date-row button').nth(1).click();
  await says(page, 'citadel', `Do the online test: due ${short(b)}`);
  await page.click('#note button:has-text("Undo")');
  await says(page, 'citadel', 'which is it?');

  await row('citadel').locator('button:has-text("Neither")').click();
  const day = page.locator('#detail-citadel input[type="date"]');
  await day.waitFor();
  await page.waitForFunction(() => document.activeElement.type === 'date');
  await day.fill(midday(-1).toLocaleDateString('en-CA'));
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /That day has gone/.test(document.querySelector('.date-error').textContent));
  await day.fill(mine.toLocaleDateString('en-CA'));
  await page.keyboard.press('Enter');
  await says(page, 'citadel', `Do the online test: due ${short(mine)}`);
  assert.deepEqual(
    (await stored('citadel')).dates.map((d) => [d.by, d.kind, !!d.ask]),
    [['you', 'test', false]],
  );

  // A newer email with another day.
  MAIL.push(
    email(
      'm-new',
      'Citadel: your online assessment',
      `<p>Your online assessment for Citadel is now due by ${written(b)}.</p>`,
      { date: now + 60 },
    ),
  );
  await h.bg(() => globalThis.JTFBackground.checkApplications());
  await says(page, 'citadel', `A new email says ${short(b)}. Use it?`);
  await row('citadel')
    .locator(`button:has-text("Keep ${short(mine)}")`)
    .click();
  await says(page, 'citadel', `Do the online test: due ${short(mine)}`);
  assert.match(await page.textContent('#detail-citadel .date-list'), /not used: you set the date yourself/);
  await page.click('#note button:has-text("Undo")');
  await says(page, 'citadel', 'Use it?');
  await row('citadel').locator('button:has-text("Use it")').click();
  await says(page, 'citadel', `Do the online test: due ${short(b)}`);
  await page.close();
  assert.deepEqual(errors, []);
});

test('a date set by hand with the keyboard alone, and no inbox', async () => {
  await h.setSettings({ trackApplications: false });
  await seed([sent('acme', 'Acme', 3), entry('globex', 3)]);
  const page = await openExt('tracker/tracker.html');
  await page.waitForSelector('#apps tr.app');
  const key = () => page.evaluate(() => document.activeElement.dataset.key || '');
  await page.focus('[data-key="more:acme"]');
  await page.keyboard.press('Enter');
  const tabTo = async (wanted) => {
    for (let i = 0; i < 12 && (await key()) !== wanted; i++) await page.keyboard.press('Tab');
    assert.equal(await key(), wanted);
  };
  await tabTo('date-kind:acme');
  await page.keyboard.type('Int');
  await page.keyboard.press('Tab');
  // (The browser's own box, in its own order: this one is the American.)
  const day = midday(12);
  const two = (n) => String(n).padStart(2, '0');
  await page.keyboard.type(`${two(day.getMonth() + 1)}${two(day.getDate())}${day.getFullYear()}`);
  assert.equal(await page.inputValue('#detail-acme input[type="date"]'), day.toLocaleDateString('en-CA'));
  await tabTo('date-time:acme');
  await page.keyboard.type('0230PM');
  await page.keyboard.press('Enter');
  await says(page, 'acme', `Interview ${short(day)}, 14:30`);
  assert.equal(await page.textContent('#apps tr[data-id="acme"] .pill'), 'Interview');
  assert.match(await page.textContent('#note'), new RegExp(`Acme: interview ${short(day)}, 14:30\\.`));
  assert.equal(await key(), 'date-save:acme', 'the keyboard keeps its place');
  // Another day for it, then none.
  await page.click('#detail-acme .date-list button:has-text("Change")');
  await page.waitForFunction(() => document.activeElement.type === 'date');
  assert.equal(await page.inputValue('#detail-acme input[type="time"]'), '14:30');
  await page.fill('#detail-acme input[type="date"]', midday(13).toLocaleDateString('en-CA'));
  await page.keyboard.press('Enter');
  await says(page, 'acme', `Interview ${short(midday(13))}, 14:30`);
  await page.click('#detail-acme .date-list button:has-text("Remove")');
  await says(page, 'acme', 'Waiting to hear');

  // A form not sent yet: when it closes.
  await page.click('[data-key="more:globex"]');
  assert.equal(await page.inputValue('#detail-globex .date-form select'), 'close');
  await page.fill('#detail-globex input[type="date"]', midday(1).toLocaleDateString('en-CA'));
  await page.click('#detail-globex .date-form button[type="submit"]');
  await says(page, 'globex', 'Send it: closes tomorrow');
  await page.close();
  assert.deepEqual(errors, []);
});

test('the last fortnight’s tests are read again for their dates, once', async () => {
  const due = midday(8);
  const event = (id, days, kind = 'test') => ({
    kind,
    at: Date.now() - days * DAY,
    detail: 'coding',
    messageId: id,
    subject: 'Coding test',
    from: 'HackerRank <support@hackerrankforwork.com>',
    quote: '',
  });
  const mail = email(
    'm-old',
    'IMC: coding test',
    `<p>Please complete the coding test by ${written(due)}.</p><p><a href="${LINK}">Start the test</a></p>`,
    { date: now - 3 * 86400 },
  );
  const { page, need } = await inbox(
    [mail],
    [
      sent('imc', 'IMC', 20, { events: [event('m-old', 3)] }),
      sent('gone', 'Akuna', 20, { events: [event('m-deleted', 4)] }),
      sent('long', 'Optiver', 40, { events: [event('m-long', 20)] }),
      sent('thanks', 'Acme', 20, { events: [event('m-thanks', 2, 'received')] }),
      sent('over', 'Globex', 20, { events: [event('m-over', 5), event('m-no', 1, 'rejected')] }),
    ],
    { datesRead: undefined, seen: ['m-old'] },
  );
  const read = () =>
    requests.filter((u) => /\/messages\/[^/]+$/.test(u.pathname)).map((u) => u.pathname.split('/').pop());
  assert.deepEqual(read(), ['m-deleted', 'm-old'], 'only those, and one deleted since is passed over');
  assert.equal(await need('imc'), `Do the coding test: due ${short(due)}`);
  assert.equal((await stored('imc')).dates[0].link, LINK);
  requests = [];
  await h.bg(() => globalThis.JTFBackground.checkApplications());
  assert.deepEqual(read(), []);
  await page.close();
  assert.deepEqual(errors, []);
});

test('a posting’s closing day is said for an application on no shortlist, and what the clock changes is said again', async () => {
  const day = (n) => midday(n).toLocaleDateString('en-CA');
  const at = Date.now() + 2 * 3600000 + 20000;
  const e = {
    kind: 'interview',
    at: Date.now() - DAY,
    messageId: 'm-i',
    subject: 'Interview',
    from: 'Grace <grace@initech.com>',
    detail: '',
    quote: '',
  };
  await h.setSettings({ trackApplications: false });
  await seed([
    entry('acme', 3, { closes: day(1) }),
    entry('globex', 3, { closes: day(0) }),
    sent('initech', 'Initech', 9, {
      events: [e],
      dates: [{ id: 'm-i', kind: 'interview', at, ends: 0, allDay: false, by: 'email', set: e.at, done: 0 }],
    }),
  ]);
  const page = await openExt('tracker/tracker.html');
  await page.waitForSelector('#apps tr.app');
  const text = (id) => page.textContent(`#apps tr[data-id="${id}"] .latest > div`);
  assert.deepEqual([await text('acme'), await text('globex')], ['Send it: closes tomorrow', 'Send it: closes today']);
  assert.match(await text('initech'), /^Interview at \d\d:\d\d, in 2 hours$/);
  const colour = (id) => page.$eval(`#apps tr[data-id="${id}"] .need`, (n) => getComputedStyle(n).color);
  assert.notEqual(await colour('globex'), await colour('acme'), 'amber on its last day');
  assert.equal(await colour('initech'), await colour('globex'));
  // Two minutes on, by the page's own clock.
  await page.close();
  const later = await h.context.newPage();
  await later.clock.install();
  await later.goto(h.extUrl('tracker/tracker.html'));
  await later.waitForSelector('#apps tr.app');
  await later.clock.runFor(2 * 60000);
  await says(later, 'initech', 'in 1 hour');
  await later.close();
  assert.deepEqual(errors, []);
});

test('what each date says, by the clock, and in that order; an email put on an application by hand asks for its date', async () => {
  const [Y, M] = [2026, 11];
  const t = (day, hh = 12, mm = 0) => new Date(Y, M, day, hh, mm).getTime(); // Tuesday 1 December 2026, 10:00
  const start = t(1, 10);
  const event = (kind, detail = '') => ({
    kind,
    detail,
    at: t(1, 8),
    subject: 'News',
    from: 'Grace <grace@x.com>',
    quote: '',
  });
  const app = (id, e, date, over = {}) => ({
    ...sent(id, id, 0),
    date: t(1) - 9 * DAY,
    manual: undefined,
    stage: e.kind,
    events: [{ ...e, messageId: id }],
    dates: [
      {
        id,
        kind: e.kind,
        detail: e.detail,
        at: 0,
        ends: 0,
        allDay: false,
        approx: false,
        by: 'email',
        from: e.from,
        set: e.at,
        done: 0,
        link: '',
        quote: '',
        ...date,
      },
    ],
    ...over,
  });
  const test = (detail) => event('test', detail);
  const close = (id, at, allDay) => ({
    ...entry(id, 0),
    date: t(1) - DAY,
    dates: [{ id: 'you:1', kind: 'close', at, allDay, by: 'you', set: 1, done: 0 }],
  });
  const rows = [
    ['live', app('live', event('interview'), { at: t(1, 9, 30) }), 'Interview: began at 09:30'],
    ['minutes', app('minutes', test('coding'), { at: t(1, 10, 41) }), 'Do the coding test: due in 40 minutes'],
    ['call', app('call', event('interview'), { at: t(1, 12, 1) }), 'Interview at 12:01, in 2 hours'],
    ['hours', app('hours', test('game'), { at: t(1, 12, 59) }), 'Do the game-based test: due in 2 hours'],
    ['tonight', app('tonight', test('coding'), { at: t(1, 23, 59) }), 'Do the coding test: due today 23:59'],
    ['day', app('day', test('assessment'), { at: t(1), allDay: true }), 'Do the online test: due today'],
    ['offer', app('offer', event('offer'), { at: t(2, 17) }), 'Reply to the offer: by tomorrow 17:00'],
    [
      'centre',
      app('centre', event('interview', 'assessment centre'), { at: t(2), allDay: true }),
      'Assessment centre tomorrow',
    ],
    ['soon', close('soon', t(3), true), 'Send it: closes in 2 days'],
    ['friday', app('friday', test('coding'), { at: t(4, 23, 59) }), 'Do the coding test: due Friday 23:59'],
    ['shuts', close('shuts', t(5, 17), false), 'Send it: closes Saturday 17:00'],
    [
      'about',
      app('about', test('assessment'), { at: t(6, 8), approx: true, words: 'within 5 days', mail: true }),
      'Do the online test: due about Sun 6 Dec',
    ],
    ['week', app('week', test('video'), { at: t(8, 17) }), 'Record the video interview: due Tue 8 Dec, 17:00'],
    ['new year', app('new year', event('interview'), { at: t(40, 14) }), 'Interview Sat 9 Jan, 14:00'],
    ['gone', app('gone', test('coding'), { at: t(1, 8, 30) }), 'The coding test was due today at 08:30'],
    ['lapsed', app('lapsed', test('assessment'), { at: t(-1, 17) }), 'The online test was due on 29 Nov'],
    ['done', app('done', test('coding'), { at: t(4), done: t(1, 9) }), 'Coding test done, waiting to hear'],
    ['over', app('over', event('interview'), { at: t(1, 7) }), 'Waiting to hear'],
    ['long', app('long', test('assessment'), { at: t(-9, 17) }), 'The online test was due on 21 Nov'],
  ];
  await h.setSettings({ trackApplications: false });
  await seed(rows.map(([, a]) => a).reverse(), {
    tracker: {
      checkedAt: 0,
      unsorted: [
        {
          messageId: 'm-hand',
          at: t(1, 8),
          from: 'Grace <grace@x.com>',
          subject: 'Your coding test',
          kind: 'test',
          detail: 'coding',
          quote: '',
          why: '',
          apps: ['sorted'],
        },
      ],
    },
  });
  await h.bg((a) => globalThis.JTF.store.updateHistory((list) => [...list, a]), {
    ...sent('sorted', 'Sorted', 0),
    date: t(1) - DAY,
    manual: { stage: 'applied', at: t(1) - DAY },
  });
  const page = await h.context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install({ time: start });
  await page.goto(h.extUrl('tracker/tracker.html'));
  await page.waitForSelector('#apps tr.app');
  const said = await page.$$eval('#apps tr.app', (trs) =>
    trs.map((tr) => [tr.dataset.id, tr.querySelector('.latest > div').textContent]),
  );
  const words = Object.fromEntries(said);
  assert.deepEqual(
    rows.map(([id]) => [id, words[id]]),
    rows.map(([id, , w]) => [id, w]),
  );
  assert.deepEqual(
    said.map(([id]) => id).filter((id) => !/^(?:gone|lapsed|done|over|long|sorted)$/.test(id)),
    rows.slice(0, 14).map(([id]) => id),
  );
  assert.match(
    await page.textContent('#apps tr[data-id="about"] .latest'),
    /The email says “within 5 days”\. Open it from the email\./,
  );

  // What you put on an application yourself is no surer of its date: you are asked for it.
  await page.selectOption('#unsorted-list select', 'sorted');
  await page.click('#unsorted-list button.primary');
  await says(page, 'sorted', 'Do the coding test');
  await page.click('#apps tr[data-id="sorted"] button:has-text("Set a date")');
  await page.waitForSelector('#detail-sorted input[type="date"]:focus');
  await page.fill('#detail-sorted input[type="date"]', '2099-12-04');
  await page.keyboard.press('Enter');
  await says(page, 'sorted', 'Do the coding test: due Fri 4 Dec 2099');
  await page.close();
  assert.deepEqual(errors, []);
});
