// End-to-end: signing in before ever creating an account (lib/signin.js), on real-looking addresses of the systems that
// share or name their hosts (Workday's acme.wd3.myworkdayjobs.com, SuccessFactors' career8.successfactors.com, iCIMS),
// served here from the fixtures: with the password saved for the employer or the default one, on pages that open on a
// choice of ways in or on “Create Account” too; what is remembered of it; what is said when a site refuses it; and a
// sign-in typed by hand. No account may be asked for where one exists: the fixtures keep every press.
// Chromium for most: the made-up addresses are Playwright's to answer. (“In either browser”: on this machine's own.)
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PROFILE, isFirefox, launch, listen, pressToast as pressIn, toasts, typeInto, value } from './harness.mjs';

process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';

const DEFAULT_PASSWORD = 'Moodys-Pass-24'; // fits Workday's rules and SuccessFactors'
const EMAIL = 'ada@example.com';
const skip = isFirefox && 'needs Playwright to answer for the made-up addresses';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const WD_HOST = 'acme.wd3.myworkdayjobs.com';
const SF_HOST = 'career8.successfactors.com';
const IC_HOST = 'careers-acme.icims.com';
const WD = `https://${WD_HOST}/en-US/AcmeCareers/job/London/Summer-Intern_R1234/apply/workday-account.html`;
const SF = `https://${SF_HOST}/portal/successfactors-login.html?company=MoodysProd&captcha=0`;
const IC = `https://${IC_HOST}/jobs/93127/summer-intern/login`;

let h;

async function eventually(fn, timeout = 20000, what = String(fn)) {
  for (const deadline = Date.now() + timeout; ; await sleep(150)) {
    const result = await fn().catch(() => null);
    if (result) return result;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
  }
}

const stored = (page, key) => page.evaluate((k) => sessionStorage.getItem(k), key).catch(() => null);
const credentials = () => h.bg(async () => (await globalThis.JTF.passwords.read()).credentials);
const flowOf = (id) => h.bg((t) => globalThis.JTFBackground.getFlow(t), id);
const press = (id) => h.bg((t) => globalThis.JTFBackground.fillTab(t, { toast: true, flow: true }), id);
const over = (id) => eventually(async () => !(await flowOf(id)), 40000, 'the flow to end');
const lines = (r) => ((r.account && r.account.lines) || []).join('\n');

/** The fixtures at the systems' own addresses, by the last part of the path. */
async function serveSites(context) {
  await context.route(
    /^https:\/\/(acme\.wd3\.myworkdayjobs|career8\.successfactors|careers-acme\.icims)\.com\//,
    (r) => {
      const url = new URL(r.request().url());
      let file = url.pathname.split('/').pop();
      if (url.hostname === IC_HOST) {
        const framed = url.searchParams.get('in_iframe') === '1';
        if (/^(login|candidate)$/.test(file) && !framed) file = 'icims.html';
        if (file === 'login') file = r.request().method() === 'POST' ? 'icims-password.html' : 'icims-login.html';
        if (file === 'candidate') file = 'icims-candidate.html';
      }
      return readFile(new URL(`../fixtures/${file}`, import.meta.url)).then(
        (body) =>
          r.fulfill({
            status: 200,
            contentType: file.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8',
            body,
          }),
        () => r.fulfill({ status: 404, body: '' }),
      );
    },
  );
}

/** Open an address and press Fill once: { page, id, r } with what that first fill came to. */
async function start(url) {
  const page = await h.newPage();
  await page.goto(url);
  await sleep(400);
  const id = await h.tabId(page);
  return { page, id, r: await press(id) };
}

/** What a page of JobToFill's says now, in its closed shadow root (CDP sees through it), and its buttons' words. */
async function toast(page) {
  const cdp = await h.context.newCDPSession(page);
  try {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const texts = [];
    const walk = (node, inUi) => {
      const ui = inUi || /^jobtofill/i.test(node.nodeName);
      if (ui && node.nodeType === 3) texts.push(node.nodeValue);
      for (const child of [...(node.children || []), ...(node.shadowRoots || [])]) walk(child, ui);
    };
    walk(root, false);
    return texts.join(' ').replace(/\s+/g, ' ');
  } finally {
    await cdp.detach();
  }
}

/** The page says so: a flow's last words come a moment after it has ended. → all it says */
const says = (page, words) =>
  eventually(
    async () => {
      const said = await toast(page);
      return words.test(said) && said;
    },
    10000,
    String(words),
  );

/** Keep what pages are told from now on, and for how long (ms): [[words, duration]] in `globalThis.told`. */
const listenIn = () =>
  h.bg(() => {
    const { scripting } = globalThis.JTF.api;
    const run = scripting.executeScript.bind(scripting);
    globalThis.told = [];
    scripting.executeScript = (what, ...rest) => {
      const [method, args] = what.args || [];
      if (method === 'toast') globalThis.told.push([args[0], args[1].duration]);
      return run(what, ...rest);
    };
  });

/** A button of the toast, as its press reaches the background from the page. */
const pressToast = (id, action) => h.bg(([t, a]) => globalThis.JTFBackground.cardAction(t, a), [id, action]);

const secrets = (credentials, defaultPassword = DEFAULT_PASSWORD, passwordStrategy = 'default') =>
  h.bg(
    async ([creds, pw, strategy]) => {
      const { passwords, store } = globalThis.JTF;
      await passwords.update((d) => Object.assign(d, { credentials: creds, defaultPassword: pw }));
      await store.saveSettings({ passwordStrategy: strategy, accountFlow: true });
    },
    [credentials, defaultPassword, passwordStrategy],
  );

before(async () => {
  h = await launch();
  if (h.context) await serveSites(h.context);
  await h.setProfile(PROFILE);
});

after(() => h && h.close());

beforeEach(async () => {
  await h.bg(async () => {
    const { api, store } = globalThis.JTF;
    await api.storage.session.clear();
    await api.storage.local.remove(['portalAccounts', 'history']);
    await store.setNylas(null);
  });
  await secrets([]);
});

/* ------------------------------------------- an account exists already */

const OPENS = [
  ['on a choice of ways in', `${WD}?fresh=1&sso=1&view=chooser&existing=${DEFAULT_PASSWORD}`],
  ['on “Create Account”', `${WD}?fresh=1&existing=${DEFAULT_PASSWORD}`],
  ['on “Create Account”, whose “Sign In” leads to the choice', `${WD}?fresh=1&sso=1&existing=${DEFAULT_PASSWORD}`],
];
for (const [where, url] of OPENS)
  test(
    `Workday opening ${where}, nothing saved: the default password signs in, and no account is asked for`,
    { skip },
    async () => {
      const { page } = await start(url);
      await page.waitForURL(/workday\.html/, { timeout: 40000 });
      assert.deepEqual(JSON.parse(await stored(page, 'signedIn')), { username: EMAIL, password: DEFAULT_PASSWORD });
      assert.equal(await stored(page, 'creates'), null, '“Create Account” is never pressed');
      assert.equal(await stored(page, 'tries'), '1');
      assert.equal(await stored(page, 'otherService'), null);
      // Remembered with its host, so the next visit knows there is an account.
      const saved = await eventually(
        async () => (await credentials()).length && credentials(),
        10000,
        'the login kept',
      );
      assert.deepEqual(
        saved.map((c) => [c.host, c.username, c.password, !!c.pending]),
        [[WD_HOST, EMAIL, DEFAULT_PASSWORD, false]],
      );
      await page.close();
    },
  );

test(
  'SuccessFactors, nothing saved: signed in with the default password at once, kept for that employer',
  { skip },
  async () => {
    // Another employer's login on the shared host is never tried, nor changed.
    await secrets([
      { id: 'other', host: SF_HOST, portal: 'company:other', username: EMAIL, password: 'Other-Employers-1' },
    ]);
    const { page, r } = await start(`${SF}&account=${DEFAULT_PASSWORD}`);
    assert.match(lines(r), /with your default password/);
    await page.waitForURL(/successfactors-apply\.html/, { timeout: 30000 });
    assert.equal(await stored(page, 'createClicked'), null);
    assert.equal(await stored(page, 'tries'), '1');
    const saved = await eventually(async () => (await credentials()).length > 1 && credentials(), 10000);
    assert.deepEqual(
      saved.map((c) => [c.portal, c.password]),
      [
        ['company:other', 'Other-Employers-1'],
        ['company:moodysprod', DEFAULT_PASSWORD],
      ],
    );
    await page.close();
  },
);

test(
  '“Generate” with a default password set: the default one is still tried on a job portal’s sign-in',
  { skip },
  async () => {
    await secrets([], DEFAULT_PASSWORD, 'generate');
    const { page } = await start(`${SF}&account=${DEFAULT_PASSWORD}`);
    await page.waitForURL(/successfactors-apply\.html/, { timeout: 30000 });
    assert.equal(await stored(page, 'createClicked'), null);
    assert.equal(await stored(page, 'tries'), '1');
    await page.close();
  },
);

test(
  'a login typed in Settings names no employer: tried first, and stamped once the site takes it',
  { skip },
  async () => {
    await secrets([{ id: 'typed', host: SF_HOST, username: EMAIL, password: 'Typed-In-Settings-1' }]);
    const { page } = await start(`${SF}&account=Typed-In-Settings-1`);
    await page.waitForURL(/successfactors-apply\.html/, { timeout: 30000 });
    assert.equal(await stored(page, 'createClicked'), null);
    assert.equal(await stored(page, 'tries'), '1');
    await eventually(
      async () => (await credentials())[0].portal === 'company:moodysprod',
      10000,
      'the employer stamped',
    );
    assert.equal((await credentials()).length, 1);
    await page.close();
  },
);

test('a login saved under another email signs in as that email, on Workday’s email box too', { skip }, async () => {
  await secrets([{ id: 'uni', host: WD_HOST, username: 'al123@cam.ac.uk', password: 'University-Pass-1!' }]);
  const { page } = await start(`${WD}?fresh=1&existing=University-Pass-1!&as=al123@cam.ac.uk`);
  await page.waitForURL(/workday\.html/, { timeout: 30000 });
  assert.equal(await stored(page, 'triedAs'), 'al123@cam.ac.uk');
  assert.equal(await stored(page, 'creates'), null);
  await page.close();
});

for (const landing of ['home', 'already'])
  test(
    `a sign-in that lands on ${landing === 'home' ? 'Candidate Home' : '“You already applied for this job”'} is remembered too`,
    { skip },
    async () => {
      const { page, id } = await start(`${WD}?fresh=1&view=login&landing=${landing}&existing=${DEFAULT_PASSWORD}`);
      await page.waitForURL(new RegExp(`view=${landing}`), { timeout: 30000 });
      await eventually(async () => (await credentials()).length === 1, 15000, 'the login to be kept');
      assert.equal((await credentials())[0].host, WD_HOST);
      await over(id);
      await page.close();
    },
  );

/* --------------------------------------------- no account, or refused */

test(
  'no account on a tenant with a choice of ways in: one try, refused, then the account is created',
  { skip },
  async () => {
    await listenIn();
    const { page, id } = await start(`${WD}?fresh=1&sso=1&view=chooser`);
    const created = JSON.parse(await eventually(() => stored(page, 'created'), 40000, 'the account to be created'));
    assert.deepEqual(created, { email: EMAIL, password: DEFAULT_PASSWORD, existed: false });
    await over(id);
    assert.equal(await stored(page, 'tries'), '1', 'the default password was tried once first');
    assert.equal(await stored(page, 'creates'), '1');
    await says(page, /Account created with Acme\. Open the link it emailed you/);
    // Told by the employer's name, never by its address on the recruiting system.
    const told = (await h.bg(() => globalThis.told)).map(([words]) => words).join('\n');
    assert.doesNotMatch(told, /acme\.wd3/);
    assert.match(told, /Signing you in to Acme with your default password/);
    assert.match(told, /Acme didn’t take your default password, and nothing says you have an account there/);
    assert.match(told, /Creating your account with Acme here/);
    await page.close();
  },
);

test(
  'you applied there before, but the password is another: no account is created, and it says what to do',
  { skip },
  async () => {
    await h.setProfile({ contact: { schoolEmail: 'al123@cam.ac.uk' } });
    await h.bg(
      ([host, url]) =>
        globalThis.JTF.api.storage.local.set({
          history: [
            {
              id: 'before',
              date: Date.UTC(2026, 9, 3, 12),
              updatedAt: Date.UTC(2026, 9, 3, 12),
              host,
              url,
              ats: 'workday',
              company: 'Acme',
              role: 'Spring Insight',
              manual: { stage: 'applied', at: Date.UTC(2026, 9, 3, 12) },
            },
          ],
        }),
      [WD_HOST, `https://${WD_HOST}/en-US/AcmeCareers/job/London/Spring-Insight_R99/apply/applyManually`],
    );
    await listenIn();
    const { page, id } = await start(`${WD}?fresh=1&sso=1&existing=Another-Pass-99`);
    await eventually(async () => (await stored(page, 'tries')) === '1', 30000, 'the sign-in');
    await over(id);
    const said = await says(page, /didn’t take your default/);
    const [, stays] = (await h.bg(() => globalThis.told)).findLast(([words]) => /didn’t take your default/.test(words));
    assert.equal(stays, 60000, 'time to read it, and to find the button it names');
    assert.match(
      said,
      /You applied to Acme here on 3 October(?: 2026)?, so you have an account, but it didn’t take your default/,
    );
    assert.match(said, /Use “Forgot your password\?”/);
    assert.match(said, /JobToFill tried ada@example\.com/, 'the email that was used, which got nobody signed in');
    assert.match(said, /al123@cam\.ac\.uk/, 'and the other one you may have used: named, not tried');
    // Pressed again and again, nothing more is sent: Workday locks an account after a few wrong tries.
    for (let i = 0; i < 3; i++) await press(id);
    await sleep(2500);
    assert.equal(await stored(page, 'tries'), '1');
    assert.equal(await stored(page, 'creates'), null, 'never “Create Account”');
    assert.equal(await stored(page, 'forgot'), null, '“Forgot your password?” is yours to press');
    assert.deepEqual(await credentials(), []);
    // …until you set a new one: pressing the page's own “Forgot your password?” lets the default be tried once more.
    await page.click('[data-automation-id="forgotPasswordLink"]');
    await sleep(500);
    await press(id);
    await eventually(async () => (await stored(page, 'tries')) === '2', 20000, 'one more try after a reset');
    await over(id);
    await h.setProfile({ contact: { schoolEmail: '' } });
    await page.close();
  },
);

test(
  'the portal’s own emails in your inbox say there is an account: none is created, whatever goes to a password',
  { skip },
  async () => {
    const asked = [];
    let subject = 'Verify your candidate account';
    await h.context.route('https://api.us.nylas.com/**', (r) => {
      asked.push(new URL(r.request().url()).searchParams.get('from'));
      const from = [{ name: 'Acme', email: 'acme@myworkday.com' }];
      const mail = { id: 'm1', subject, from, date: Date.UTC(2026, 9, 3, 12) / 1000, body: '', snippet: '' };
      return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ request_id: 'r', data: [mail] }) });
    });
    const inbox = () =>
      h.bg(() => {
        const config = { apiKey: 'nyk_test_key', region: 'us', grantId: 'g1', email: 'ada@example.com' };
        return globalThis.JTF.store.setNylas(config);
      });
    // Your default password is refused, and with none to try: neither time is “Create Account” pressed.
    for (const [password, strategy, words, tries] of [
      [DEFAULT_PASSWORD, 'default', /Acme emailed you from this portal on 3 October.* didn’t take your default/, '1'],
      ['', 'generate', /Acme emailed you from this portal on 3 October.* doesn’t have its password/, null],
    ]) {
      await h.bg(() => globalThis.JTF.api.storage.local.remove('portalAccounts'));
      await h.bg(() => globalThis.JTF.api.storage.session.clear());
      await secrets([], password, strategy);
      await inbox();
      asked.length = 0;
      const { page, id } = await start(`${WD}?fresh=1&existing=Another-Pass-99`);
      await over(id);
      await says(page, words);
      assert.deepEqual([await stored(page, 'creates'), await stored(page, 'tries')], [null, tries]);
      assert.deepEqual(await credentials(), [], 'and no password is made up for one');
      assert.deepEqual([...new Set(asked)], ['acme@myworkday.com'], 'only that portal’s emails are asked for');
      await page.close();
    }
    // A recruiter's invitation from the same address is no account: one is made.
    subject = 'Acme invites you to apply: Summer Intern';
    await h.bg(() => globalThis.JTF.api.storage.local.remove('portalAccounts'));
    await h.bg(() => globalThis.JTF.api.storage.session.clear());
    await secrets([]);
    await inbox();
    const { page } = await start(`${WD}?fresh=1`);
    await eventually(() => stored(page, 'created'), 40000, 'the account to be created');
    await page.close();
    await h.context.unroute('https://api.us.nylas.com/**');
  },
);

test(
  'nothing to try and an account there after all: it stops and says so, and next time goes to sign in',
  { skip },
  async () => {
    await secrets([], '', 'generate');
    const { page, id } = await start(`${WD}?fresh=1&existing=Another-Pass-99`);
    await eventually(() => stored(page, 'created'), 20000, 'the account to be asked for');
    await over(id);
    await says(page, /You have an account with Acme here, but JobToFill doesn’t have its password/);
    assert.doesNotMatch(await toast(page), /your default password, if you like/);
    assert.deepEqual(await credentials(), [], 'the made-up password is no login');
    assert.equal(await value(page, '[data-automation-id="password"]'), '', 'nor left in the box to press “Sign In” on');
    assert.equal(await stored(page, 'tries'), null);
    await page.close();
    // The next visit, opening on “Create Account” again.
    const next = await start(`${WD}?existing=Another-Pass-99`);
    await eventually(async () => /Forgot|sign in yourself/i.test(await toast(next.page)), 20000, 'the sign-in page');
    await over(next.id);
    assert.equal(await stored(next.page, 'creates'), null, 'not asked for a second time');
    assert.equal(await value(next.page, '[data-automation-id="password"]'), '');
    assert.deepEqual(await credentials(), [], 'and no password made up on the way');
    await next.page.close();
  },
);

/* ------------------------------------------- answers that say little */

test(
  'the first sign-in answered with “Create Account” again, and no word why: no account is asked for, and Fill signs in',
  { skip },
  async () => {
    const { page, id } = await start(`${WD}?fresh=1&glitch=1&existing=${DEFAULT_PASSWORD}`);
    await eventually(async () => (await stored(page, 'tries')) === '1', 30000, 'the sign-in');
    await over(id);
    await says(page, /came back without saying whether it took the sign-in/);
    assert.equal(await stored(page, 'creates'), null, 'the page opening on it is no reason to create one');
    await press(id);
    await page.waitForURL(/workday\.html/, { timeout: 30000 });
    assert.equal(await stored(page, 'creates'), null);
    assert.equal(await stored(page, 'tries'), '2');
    await page.close();
  },
);

test('a site slow to answer: nothing else is sent meanwhile, and its refusal is heard', { skip }, async () => {
  // Your own password, typed in and sent by Fill: the default one never takes its place while the site thinks.
  const page = await h.newPage();
  await page.goto(`${WD}?fresh=1&view=login&slow=6000&existing=My-Own-Pass-1`);
  await sleep(400);
  const id = await h.tabId(page);
  await page.fill('[data-automation-id="email"]', EMAIL);
  await page.fill('[data-automation-id="password"]', 'My-Own-Pass-1');
  await press(id);
  await page.waitForURL(/workday\.html/, { timeout: 30000 });
  assert.deepEqual(JSON.parse(await stored(page, 'signedIn')), { username: EMAIL, password: 'My-Own-Pass-1' });
  assert.equal(await stored(page, 'tries'), '1');
  await page.close();
  // The default one, refused six seconds later.
  await h.bg((host) => globalThis.JTF.passwords.notePlace(`${host}|`, { exists: Date.now() }), WD_HOST);
  const next = await start(`${WD}?fresh=1&view=login&slow=6000&existing=Another-Pass-99`);
  await eventually(async () => /didn’t take your default/.test(await toast(next.page)), 30000, 'why it stopped');
  assert.equal(await stored(next.page, 'tries'), '1');
  await next.page.close();
});

test('a site slow to make the account is waited for, and its word heard', { skip }, async () => {
  const { page, id } = await start(`${WD}?fresh=1&making=7000`);
  await eventually(() => stored(page, 'created'), 40000, 'the account to be created');
  await over(id);
  await says(page, /Account created with Acme\. Open the link it emailed you/);
  assert.equal(await stored(page, 'creates'), '1');
  await page.close();
});

test(
  'a wrong password your browser puts in the box of every page is sent once, then the one saved',
  { skip },
  async () => {
    await secrets([{ id: 'right', host: WD_HOST, username: EMAIL, password: 'Saved-Pass-24!' }]);
    const { page } = await start(`${WD}?fresh=1&view=login&manager=Browsers-Own-1&existing=Saved-Pass-24!`);
    await page.waitForURL(/workday\.html/, { timeout: 40000 });
    assert.deepEqual(JSON.parse(await stored(page, 'signedIn')), { username: EMAIL, password: 'Saved-Pass-24!' });
    assert.equal(await stored(page, 'tries'), '2');
    await page.close();
  },
);

test('a password you are half way through typing is yours to send', { skip }, async () => {
  await h.bg((host) => globalThis.JTF.passwords.notePlace(`${host}|`, { exists: Date.now() }), WD_HOST);
  const { page, id } = await start(`${WD}?fresh=1&view=login&existing=My-Own-Pass-1`);
  await eventually(async () => (await stored(page, 'tries')) === '1', 20000, 'the default password to be refused');
  // At once: JobToFill's own look at the page, three seconds after its press, falls in the middle of it.
  await page.waitForSelector('[data-automation-id="errorMessage"], [role="alert"]', { timeout: 10000 });
  await page.focus('[data-automation-id="password"]');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('My-Own-Pass-1', { delay: 400 });
  await sleep(1500);
  assert.equal(await stored(page, 'tries'), '1');
  assert.equal(await value(page, '[data-automation-id="password"]'), 'My-Own-Pass-1');
  await page.click('[data-automation-id="click_filter"]');
  await page.waitForURL(/workday\.html/, { timeout: 20000 });
  await eventually(async () => /Remember this sign-in/.test(await toast(page)), 20000, 'the question');
  await over(id);
  await page.close();
});

test(
  'a new account whose emailed code you type yourself is known to be one once it lets you in',
  { skip },
  async () => {
    const { page, id } = await start(`${SF}&account=none`);
    await page.waitForURL(/successfactors-signup\.html/, { timeout: 30000 });
    await eventually(async () => (await flowOf(id)).waiting, 20000, 'the terms to be waited for');
    await page.click('#dataPrivacyId');
    await page.click('#dpcsAccept');
    await page.waitForSelector('#passcode', { timeout: 20000 });
    await eventually(
      async () => /Enter the code emailed to you/.test(await toast(page)),
      20000,
      'the code to be asked for',
    );
    assert.deepEqual(
      (await credentials()).map((c) => !!c.pending),
      [true],
    );
    await sleep(2000);
    await page.fill('#passcode', '482913');
    await page.click('#continueBtn');
    await page.waitForURL(/successfactors-apply\.html/, { timeout: 20000 });
    await eventually(async () => (await credentials()).every((c) => !c.pending), 20000, 'the account to be a sure one');
    await over(id);
    await page.close();
  },
);

test('a locked account is left alone, on the page opened anew too, and no other is created', { skip }, async () => {
  const { page, id } = await start(`${WD}?fresh=1&lock=1&existing=Another-Pass-99`);
  await eventually(async () => /says the account is locked/.test(await toast(page)), 30000, 'the lock to be said');
  await over(id);
  for (const url of [`${WD}?existing=Another-Pass-99`, `${WD}?view=login`]) {
    await page.goto(url);
    await sleep(600);
    await press(id);
    await eventually(async () => /says the account is locked/.test(await toast(page)), 20000, 'said again');
    await over(id);
  }
  assert.equal(await stored(page, 'tries'), '1', 'each wrong sign-in would lock it for longer');
  assert.equal(await stored(page, 'creates'), null);
  await page.close();
});

test(
  'Google’s own sign-in, on the way to a job there, is yours alone: nothing tried, held or asked',
  { skip },
  async () => {
    const sent = [];
    await h.context.route('https://accounts.google.com/**', (r) => {
      if (r.request().method() === 'POST') sent.push(r.request().postData());
      return r.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<title>Sign in - Google Accounts</title><h1>Welcome</h1><p>to continue to Google Careers</p><form method="post"><label for="e">Email</label><input id="e" name="e" type="email" autocomplete="username"><label for="p">Enter your password</label><input id="p" name="p" type="password" autocomplete="current-password"><button>Sign in</button></form>',
      });
    });
    await secrets([], DEFAULT_PASSWORD, 'generate');
    const { page, id } = await start(
      'https://accounts.google.com/signin?continue=https://careers.google.com/jobs/apply',
    );
    await sleep(1500);
    assert.equal(await flowOf(id), null);
    assert.deepEqual(sent, [], 'your default password is not your Google account’s');
    assert.equal(await value(page, '#p'), '');
    await page.fill('#p', 'My-Google-Pass-1');
    await page.click('button');
    await eventually(async () => sent.length === 1, 10000, 'the page’s own sign-in');
    await sleep(500);
    assert.ok(!(await held(id)), 'nor is what you type there held');
    await page.close();
  },
);

/* ---------------------------------------------------- signed in by hand */

/** Workday's sign-in, an account known there and no password for it: Fill leaves it to you. */
async function yours(password) {
  await secrets([], '', 'generate');
  await h.bg((host) => globalThis.JTF.passwords.notePlace(`${host}|`, { exists: Date.now() }), WD_HOST);
  const started = await start(`${WD}?fresh=1&view=login&existing=${password}`);
  assert.match(lines(started.r), /You have an account with Acme here, but JobToFill doesn’t have its password/);
  assert.match(lines(started.r), /Sign in yourself/);
  return started;
}

/**
 * Type a password over what is there and press the page's own “Sign In” (its click filter, as a person would: a press
 * within half a second of the form being drawn is a bot's to it, and nothing happens).
 */
async function signInByHand(page, password) {
  await page.fill('[data-automation-id="email"]', EMAIL);
  await page.fill('[data-automation-id="password"]', password);
  await sleep(500);
  await page.click('[data-automation-id="click_filter"]');
}

const held = (id) => h.bg(async (t) => (await globalThis.JTF.api.storage.session.get(`hand:${t}`))[`hand:${t}`], id);

test(
  'a sign-in typed by hand: asked about once the site has let you in, and kept if you say so',
  { skip },
  async () => {
    const { page, id } = await yours('My-Own-Pass-1');
    // A wrong one is nothing to remember, or ask about.
    await signInByHand(page, 'My-Own-Pass-0');
    await eventually(() => held(id), 5000, 'the sign-in to be noticed');
    assert.equal(await stored(page, 'tries'), '1');
    await eventually(async () => !(await held(id)), 20000, 'the wrong password to be let go');
    assert.doesNotMatch(await toast(page), /Remember this sign-in/);
    await signInByHand(page, 'My-Own-Pass-1');
    await page.waitForURL(/workday\.html/, { timeout: 20000 });
    await eventually(async () => /Remember this sign-in for Acme\?/.test(await toast(page)), 20000, 'the question');
    assert.match(await toast(page), /Remember\b.*Not here/);
    assert.deepEqual(await credentials(), [], 'nothing is saved before you say so');
    await pressToast(id, 'signin-remember');
    const [saved] = await credentials();
    assert.deepEqual([saved.host, saved.username, saved.password], [WD_HOST, EMAIL, 'My-Own-Pass-1']);
    assert.ok(!(await held(id)), 'and nothing is held any more');
    const kept = await h.bg(async () => JSON.stringify(await globalThis.JTF.api.storage.session.get(null)));
    // (The test's own address carries it: `existing=`.)
    assert.doesNotMatch(kept.replace(/existing=[\w-]+/g, ''), /My-Own-Pass/);
    await page.close();
  },
);

test(
  'what the site refused is let go at once: sent by Fill, or left for “Create Account” or a new password',
  { skip },
  async () => {
    const { page, id } = await yours('My-Own-Pass-1');
    const type = (password) => page.fill('[data-automation-id="password"]', password);
    // Refused with words nobody can read, it would be asked about once any other way in has worked.
    await page.evaluate(() => sessionStorage.setItem('says', 'Something went wrong on our side.'));
    for (const other of ['createAccountLink', 'forgotPasswordLink']) {
      await page.goto(`${WD}?view=login`);
      await sleep(600);
      await h.bg((t) => globalThis.JTFBackground.fillTab(t, { toast: true }), id);
      await signInByHand(page, 'My-Own-Pass-0');
      await eventually(() => held(id), 5000, 'the sign-in to be noticed');
      await page.click(`[data-automation-id="${other}"]`);
      await eventually(async () => !(await held(id)), 3000, `${other}: the password to be let go`);
    }
    await page.evaluate(() => sessionStorage.removeItem('says'));
    await page.goto(`${WD}?view=login`);
    await sleep(600);
    await page.fill('[data-automation-id="email"]', EMAIL);
    await type('My-Own-Pass-0');
    await press(id);
    await over(id);
    assert.ok(!(await held(id)), 'typed by you, sent by Fill, and refused');
    assert.deepEqual(await credentials(), []);
    await page.close();
  },
);

test('an old refusal still showing is no answer to the password you type next, on a slow site', { skip }, async () => {
  await h.bg((host) => globalThis.JTF.passwords.notePlace(`${host}|`, { exists: Date.now() }), WD_HOST);
  const { page, id } = await start(`${WD}?fresh=1&view=login&existing=My-Own-Pass-1`);
  await eventually(async () => /didn’t take your default/.test(await toast(page)), 30000, 'the refusal to be told');
  await over(id);
  await page.evaluate(() => sessionStorage.setItem('slow', '5000'));
  await signInByHand(page, 'My-Own-Pass-1');
  await page.waitForURL(/workday\.html/, { timeout: 20000 });
  await eventually(async () => /Remember this sign-in for Acme\?/.test(await toast(page)), 20000, 'the question');
  await page.close();
});

test('sign-ins typed in two tabs are each let go within their two minutes', { skip }, async () => {
  const typedIn = async () => {
    const { page, id } = await yours('My-Own-Pass-1');
    await page.evaluate(() => sessionStorage.setItem('says', 'Something went wrong on our side.'));
    await h.bg((t) => globalThis.JTFBackground.fillTab(t, { toast: true }), id);
    await signInByHand(page, 'My-Own-Pass-0');
    await eventually(() => held(id), 5000, 'the sign-in to be noticed');
    return { page, id };
  };
  const first = await typedIn();
  await sleep(1500);
  const second = await typedIn();
  const { expires } = await held(first.id);
  const alarms = await h.bg(async () =>
    (await globalThis.JTF.api.alarms.getAll()).map((a) => [a.name, a.scheduledTime]),
  );
  assert.ok(
    alarms.some(([name, at]) => /^jtf-hand/.test(name) && at <= expires + 1000),
    `the second’s alarm put off the first’s: ${JSON.stringify([expires, alarms])}`,
  );
  await first.page.close();
  await second.page.close();
});

test('“Not here” is remembered, and the question asked once', { skip }, async () => {
  for (const asked of [true, false]) {
    const { page, id } = await yours('My-Own-Pass-1');
    await signInByHand(page, 'My-Own-Pass-1');
    await page.waitForURL(/workday\.html/, { timeout: 20000 });
    if (asked) {
      await eventually(async () => /Remember this sign-in for Acme\?/.test(await toast(page)), 20000, 'the question');
      await pressToast(id, 'signin-not-here');
    } else {
      await eventually(async () => !(await held(id)), 20000, 'the sign-in to be let go');
      assert.doesNotMatch(await toast(page), /Remember this sign-in/);
    }
    assert.deepEqual(await credentials(), []);
    await page.close();
  }
});

test('your default password typed by hand is kept without a question', { skip }, async () => {
  await secrets([], DEFAULT_PASSWORD, 'generate');
  const page = await h.newPage();
  await page.goto(`${WD}?fresh=1&view=login&existing=${DEFAULT_PASSWORD}`);
  await sleep(400);
  const id = await h.tabId(page);
  // A fill that signs nobody in.
  await h.bg((t) => globalThis.JTFBackground.fillTab(t, { toast: true }), id);
  await signInByHand(page, DEFAULT_PASSWORD);
  await eventually(async () => (await credentials()).length === 1, 20000, 'the login');
  assert.deepEqual([(await credentials())[0].host, (await credentials())[0].username], [WD_HOST, EMAIL]);
  assert.doesNotMatch(await toast(page), /Remember this sign-in/);
  await page.close();
});

test('with signing in for you off, a sign-in by hand is not looked at', { skip }, async () => {
  await secrets([], '', 'generate');
  await h.setSettings({ accountFlow: false });
  const page = await h.newPage();
  await page.goto(`${WD}?fresh=1&view=login&existing=My-Own-Pass-1`);
  await sleep(400);
  const id = await h.tabId(page);
  await press(id);
  await signInByHand(page, 'My-Own-Pass-1');
  await page.waitForURL(/workday\.html/, { timeout: 20000 });
  assert.ok(!(await held(id)));
  await sleep(3500);
  assert.doesNotMatch(await toast(page), /Remember this sign-in/);
  await page.close();
});

/* ------------------------------------------------------ the email first */

test('iCIMS asks for the email first: “Next” is yours, then the password goes in and signs in', { skip }, async () => {
  // The login saved there is under another address than the profile's: that is the email to give.
  await secrets([{ id: 'uni', host: IC_HOST, username: 'al123@cam.ac.uk', password: DEFAULT_PASSWORD }]);
  const { page, id, r } = await start(IC);
  const step = () => page.frames().find((f) => /in_iframe=1/.test(f.url()));
  assert.match(lines(r), /Press “Next”: if Acme then asks for your password, JobToFill signs you in/);
  assert.equal(await step().$eval('#email', (el) => el.value), 'al123@cam.ac.uk');
  await sleep(1500);
  assert.match(step().url(), /\/login/, '“Next” is never pressed for you');
  assert.equal(await step().$('#password'), null);
  await step().click('#enterEmailSubmitButton');
  await eventually(async () => /candidate/.test(step().url()), 30000, 'the application’s next step');
  await over(id);
  assert.equal(await step().evaluate(() => sessionStorage.getItem('tries')), '1');
  await page.close();
});

test('a password box that opens under the email on the same page is filled, and signed in with', { skip }, async () => {
  const { page, id, r } = await start(IC.replace('/login', '/signin-in-place.html'));
  assert.match(lines(r), /Press “Continue”/);
  assert.equal(await value(page, '#email'), EMAIL);
  await sleep(1500);
  assert.equal(await stored(page, 'continued'), null, '“Continue” is never pressed for you');
  await page.click('#continue');
  await eventually(async () => (await stored(page, 'signedIn')) === EMAIL, 30000, 'the sign-in');
  assert.equal(await stored(page, 'tries'), '1');
  await over(id);
  await eventually(async () => (await credentials()).length === 1, 10000, 'the login to be kept');
  await page.close();
});

/* ------------------------------------------------------ never too often */

test('three refused passwords are the most: then it says so, whatever is pressed', { skip }, async () => {
  const at = (id, password) => ({ id, host: WD_HOST, username: EMAIL, password });
  await secrets([at('one', 'First-Pass-001!'), at('two', 'Second-Pass-02!'), at('three', 'Third-Pass-003!')]);
  const { page, id } = await start(`${WD}?fresh=1&view=login&existing=Another-Pass-99`);
  await eventually(async () => (await stored(page, 'tries')) === '3', 40000, 'the third');
  await over(id);
  await says(page, /Acme has refused 3 sign-ins, and sites lock an account after a few more/);
  await press(id);
  await page.reload();
  await sleep(600);
  await press(id);
  await sleep(1500);
  assert.equal(await stored(page, 'tries'), '3', 'your default password would have been the fourth');
  assert.equal(await stored(page, 'creates'), null);
  const kept = await h.bg(async () =>
    JSON.stringify((await globalThis.JTF.api.storage.session.get('signins')).signins),
  );
  assert.doesNotMatch(kept, /Pass|ada@/, 'digests alone are kept');
  await page.close();
});

test('“Generate password” on one employer’s form leaves another’s login on the same host alone', { skip }, async () => {
  await secrets([
    { id: 'acme', host: SF_HOST, portal: 'company:acme', username: EMAIL, password: 'Acme-Pass-001!' },
    { id: 'any', host: SF_HOST, username: EMAIL, password: 'Any-Pass-002!' },
  ]);
  const page = await h.newPage();
  await page.goto(SF);
  await page.click('#password');
  await h.menu(page, 'jtf-genpass');
  await eventually(async () => (await credentials()).length === 3, 10000, 'the new login');
  const list = await credentials();
  assert.deepEqual(
    list.map((c) => [c.portal || '', c.password === 'Acme-Pass-001!' || c.password === 'Any-Pass-002!']),
    [
      ['company:acme', true],
      ['', true],
      ['company:moodysprod', false],
    ],
  );
  assert.equal(await value(page, '#password'), list[2].password);
  await page.close();
});

/* ---------------------------------------------------- in either browser */

const LOCAL = 'workday-account.html?fresh=1&';
const landed = (page) => eventually(async () => /workday\.html/.test(page.url()), 40000, 'the application');
const noted = (msg, sender) =>
  h.bg(([m, s]) => globalThis.JTFBackground.handlers['jtf:signin-noted'](m, s), [msg, sender]);

test('in either browser: a page that opens on “Create Account” is signed in on, with the default password', async () => {
  const page = await h.open(`${LOCAL}existing=${DEFAULT_PASSWORD}`);
  await sleep(400);
  await press(await h.tabId(page));
  await landed(page);
  assert.deepEqual(JSON.parse(await stored(page, 'signedIn')), { username: EMAIL, password: DEFAULT_PASSWORD });
  assert.deepEqual([await stored(page, 'creates'), await stored(page, 'tries')], [null, '1']);
  const [saved] = await eventually(async () => (await credentials()).length && credentials(), 10000, 'the login kept');
  assert.deepEqual([saved.host, saved.username, !!saved.pending], ['localhost', EMAIL, false]);
  await page.close();
});

test('in either browser: a sign-in of your own is asked about on the page, and kept on your press alone', async () => {
  await secrets([], '', 'generate');
  await h.bg(() => globalThis.JTF.passwords.notePlace('localhost|', { exists: Date.now() }));
  const page = await h.open(`${LOCAL}view=login&existing=My-Own-Pass-1`);
  await sleep(400);
  const id = await h.tabId(page);
  await press(id);
  await typeInto(page, '[data-automation-id="email"]', EMAIL);
  await typeInto(page, '[data-automation-id="password"]', 'My-Own-Pass-1');
  await sleep(500);
  // The page's own script pressing its button is nobody's sign-in; nor can it press what JobToFill shows.
  await page.evaluate(() => {
    const at = document.querySelector('[data-automation-id="signInSubmitButton"]');
    const press = () => at.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    press();
    at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
  });
  await sleep(800);
  assert.ok(!(await held(id)), 'a made-up press is not listened to');
  // The question waits until the page is listened to: on a fast machine it is there before that, and said once only.
  await h.bg(() => {
    const { passwords } = globalThis.JTF;
    const { placeKnown } = passwords;
    const heard = new Promise((resolve) => (globalThis.heard = resolve));
    passwords.placeKnown = (place) => heard.then(() => placeKnown(place));
  });
  try {
    await page.click('[data-automation-id="click_filter"]');
    await landed(page);
    await listen(h, page);
  } finally {
    await h.bg(() => globalThis.heard());
  }
  const asked = async () => (await toasts(page)).find((t) => /Remember this sign-in for localhost\?/.test(t.message));
  assert.deepEqual((await eventually(asked, 20000, 'the question')).actions, ['Remember', 'Not here']);
  await page.evaluate(() => {
    const ui = document.querySelector('jobtofill-ui');
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click'])
      ui.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true }));
    ui.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
  });
  await sleep(300);
  assert.deepEqual(await credentials(), [], 'the page can’t say it for you');
  await pressIn(h, page, 'Remember');
  const [saved] = await eventually(async () => (await credentials()).length && credentials(), 10000, 'the login');
  assert.deepEqual([saved.host, saved.username, saved.password], ['localhost', EMAIL, 'My-Own-Pass-1']);
  await page.close();
});

test('two looks at once at whether a sign-in worked: asked once, and “Remember” still has it to keep', async () => {
  await secrets([], '', 'generate');
  const page = await h.open('workday.html');
  await listen(h, page);
  const id = await h.tabId(page);
  // As the page says it has loaded and one of the timed looks falls due, the first still working out what to ask.
  await h.bg(
    async ([tab, url, username]) => {
      const { api, passwords } = globalThis.JTF;
      const at = Date.now();
      const held = { host: 'localhost', portal: '', url, username, password: 'My-Own-Pass-1', mark: 'm', hand: true };
      await api.storage.session.set({ [`hand:${tab}`]: { ...held, at, wait: 0, expires: at + 60e3 } });
      const { placeKnown } = passwords;
      passwords.placeKnown = (place) => new Promise((r) => setTimeout(r, 400)).then(() => placeKnown(place));
      const { handLook } = globalThis.JTFBackground;
      const looks = [handLook(tab), new Promise((r) => setTimeout(r, 200)).then(() => handLook(tab))];
      await Promise.all(looks).finally(() => (passwords.placeKnown = placeKnown));
    },
    [id, `${page.url().split('/workday')[0]}/workday-account.html?view=login`, EMAIL],
  );
  const asked = (await toasts(page)).filter((t) => /Remember this sign-in for localhost\?/.test(t.message));
  assert.equal(asked.length, 1);
  await pressIn(h, page, 'Remember');
  const [saved] = await eventually(async () => (await credentials()).length && credentials(), 10000, 'the login');
  assert.deepEqual([saved.host, saved.username, saved.password], ['localhost', EMAIL, 'My-Own-Pass-1']);
  await page.close();
});

test('in a private window a password typed by hand isn’t held, so nothing offers to remember it', async () => {
  await secrets([], '', 'generate');
  const page = await h.open('workday.html');
  await listen(h, page);
  const id = await h.tabId(page);
  const url = page.url();
  // On the way of a sign-in JobToFill was making, and of none.
  for (const flow of [true, false]) {
    if (flow)
      await h.bg(
        ([t, at]) => {
          const on = { id: 'f', tabId: t, site: at, family: '', portal: '', clicks: [], stage: 'start' };
          return globalThis.JTF.api.storage.session.set({ [`flow:${t}`]: { ...on, expires: Date.now() + 60e3 } });
        },
        [id, await h.bg((u) => globalThis.JTFBackground.siteOf(new URL(u).hostname), url)],
      );
    await noted({ username: EMAIL, password: 'My-Own-Pass-1' }, { url, tab: { id, incognito: true } });
    assert.equal((await held(id)).password, '');
    await eventually(async () => !(await held(id)) && !(await flowOf(id)), 25000, 'it to be let go');
  }
  assert.deepEqual(
    (await toasts(page)).filter((t) => /Remember this/.test(t.message)),
    [],
  );
  assert.deepEqual(await credentials(), []);
  await page.close();
});

/* --------------------------------------------------- the worker stopped */

test(
  'the worker stopped while a CAPTCHA is waited for: solved, it still signs in, and remembers it',
  { skip },
  async () => {
    const { page, id } = await start(`${SF.replace('captcha=0', 'captcha=1')}&account=${DEFAULT_PASSWORD}`);
    assert.ok((await flowOf(id)).waiting, 'it waits for the CAPTCHA');
    const other = await h.newPage();
    await other.goto(await h.bg(() => globalThis.JTF.api.runtime.getURL('popup/popup.html')));
    const cdp = await h.context.newCDPSession(other);
    const went = [];
    cdp.on('ServiceWorker.workerVersionUpdated', (e) => went.push(...e.versions.map((v) => v.runningStatus)));
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopAllWorkers');
    await eventually(async () => went.includes('stopped'), 10000, 'the worker to stop');
    await page.bringToFront();
    await page.click('.recaptcha-checkbox');
    await page.waitForURL(/successfactors-apply\.html/, { timeout: 40000 });
    assert.equal(await stored(page, 'tries'), '1');
    assert.equal(await stored(page, 'createClicked'), null);
    const saved = () =>
      other.evaluate(async () =>
        (await globalThis.JTF.passwords.read()).credentials.map((c) => [c.portal, c.password]),
      );
    await eventually(async () => (await saved()).length === 1, 20000, 'the login to be kept');
    assert.deepEqual(await saved(), [['company:moodysprod', DEFAULT_PASSWORD]]);
    await other.close();
    await page.close();
  },
);
