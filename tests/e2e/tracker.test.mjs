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
