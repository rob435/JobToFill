// Launches a browser with the unpacked extension and serves tests/fixtures.
//   BROWSER=chromium (default)  Playwright + Chromium; the background is the service worker.
//   BROWSER=firefox             Puppeteer (WebDriver BiDi) + Firefox; the background is reached
//                               through Firefox's remote debugging protocol. Needs Firefox 142+
//                               on PATH or in FIREFOX_BIN.
// Tests only use what both drivers share: page.goto/$eval/$$eval/focus/frames/reload/close.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../fixtures/serve.mjs';
import { RemoteDebugger, within } from './firefox-rdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const EXTENSION = path.join(root, 'extension');
export const BROWSER = process.env.BROWSER || 'chromium';
export const isFirefox = BROWSER === 'firefox';

export const PROFILE = {
  personal: { firstName: 'Ada', lastName: 'Lovelace', pronouns: 'she/her', dob: '1990-12-10' },
  contact: { email: 'ada@example.com', phoneCountryCode: '+1', phone: '415 555 0100', phoneType: 'Mobile' },
  address: {
    line1: '1 Market St',
    line2: 'Apt 5',
    city: 'San Francisco',
    state: 'CA',
    postalCode: '94105',
    country: 'United States',
    organization: '',
  },
  links: {
    linkedin: 'https://www.linkedin.com/in/ada',
    github: 'https://github.com/ada',
    portfolio: 'https://ada.dev',
    website: 'https://ada.dev',
    twitter: '',
  },
  job: {
    yearsExperience: '6',
    authorized: 'Yes',
    sponsorship: 'No',
    relocate: 'Yes',
    over18: 'Yes',
    salary: '130000',
    noticePeriod: '2 weeks',
    startDate: '2026-11-02',
    referralSource: 'LinkedIn',
  },
  eeo: { gender: 'Female', race: 'Decline to answer', hispanic: 'No', veteran: 'No', disability: 'Decline to answer' },
  education: [
    {
      school: 'University of Cambridge',
      degree: 'Bachelor of Science',
      field: 'Mathematics',
      gpa: '3.9',
      location: 'Cambridge, UK',
      startDate: '2012-09',
      endDate: '2016-06',
    },
  ],
  experience: [
    {
      company: 'Analytical Engines Inc',
      title: 'Senior Engineer',
      location: 'San Francisco, CA',
      startDate: '2020-03',
      endDate: '',
      current: true,
      description: 'Leading the engine team.',
    },
    {
      company: 'Babbage Labs',
      title: 'Engineer',
      location: 'London',
      startDate: '2016-08',
      endDate: '2020-02',
      current: false,
      description: 'Built difference engines.',
    },
  ],
  skills: 'Python, SQL, Mathematics',
  languages: 'English, French',
  summary: 'Engineer and mathematician.',
  coverLetter: 'Dear hiring team, I would love to join.',
  customAnswers: [
    { id: 'c1', question: 'why do you want to work', answer: 'I love engines.' },
    { id: 'c2', question: 'previously worked for', answer: 'No' },
    { id: 'c3', question: 'nyc office', answer: 'Yes' },
  ],
};

// An iCIMS portal's own address, served by the fixture server (both browsers resolve it to this machine), so that its
// pages are an application by their address as globalcampus-amd.icims.com's are (jobpage.ats).
export const ICIMS_HOST = 'globalcampus-acme.icims.com';
export const ICIMS_JOB = 'jobs/93127/summer-2027-software-engineer-intern';
// A SuccessFactors classic site's, the same way: after Apply its steps stay at /portalcareer?_s.crb=….
export const SF_HOST = 'career2.successfactors.eu';
// Greenhouse's host for the forms recruiters email after an application (/application_form/{token}).
export const GREENHOUSE_FORM_HOST = 'app2.greenhouse.io';
const LOCAL_HOSTS = [ICIMS_HOST, SF_HOST, GREENHOUSE_FORM_HOST];

// A tiny but valid PDF.
export const RESUME_PDF =
  'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const headless = !process.env.HEADED;

/* ---------------------------------------------------------------- drivers */

// Playwright's switches that keep a hidden tab, or a covered window, as quick as the one in front.
const NEVER_SLOW = [
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
];

async function chromiumDriver({ keepsPages = !!process.env.KEEPS_PAGES, slowsHidden = false } = {}) {
  const { chromium } = await import('playwright');
  const profileDir = await mkdtemp(path.join(os.tmpdir(), 'jtf-e2e-'));
  const context = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless,
    ignoreDefaultArgs: [...(keepsPages ? ['--disable-back-forward-cache'] : []), ...(slowsHidden ? NEVER_SLOW : [])],
    args: [
      `--disable-extensions-except=${EXTENSION}`,
      `--load-extension=${EXTENSION}`,
      `--host-resolver-rules=${LOCAL_HOSTS.map((host) => `MAP ${host} 127.0.0.1`).join(', ')}`,
    ],
  });
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const origin = `chrome-extension://${new URL(worker.url()).host}`; // URL#origin is "null" for this scheme
  return {
    context,
    extUrl: (file) => `${origin}/${file}`,
    bg: (fn, arg) => worker.evaluate(fn, arg),
    newPage: () => context.newPage(),
    async extPage(file) {
      const page = await context.newPage();
      await page.goto(`${origin}/${file}`);
      return {
        page,
        call: (fn, arg) => page.evaluate(fn, arg),
        close: () => page.close(),
      };
    },
    async close() {
      await context.close();
      await rm(profileDir, { recursive: true, force: true });
    },
  };
}

function findFirefox() {
  if (process.env.FIREFOX_BIN) return process.env.FIREFOX_BIN;
  try {
    return execFileSync('which', ['firefox']).toString().trim();
  } catch {
    throw new Error('Firefox not found: install Firefox 142+ or set FIREFOX_BIN=/path/to/firefox');
  }
}

function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer().listen(0, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function firefoxDriver() {
  const { default: puppeteer } = await import('puppeteer-core');
  const manifest = JSON.parse(await readFile(path.join(EXTENSION, 'manifest.json'), 'utf8'));
  const debuggerPort = await freePort();
  const browser = await puppeteer.launch({
    browser: 'firefox',
    executablePath: findFirefox(),
    headless,
    args: ['-start-debugger-server', String(debuggerPort)],
    extraPrefsFirefox: {
      'devtools.debugger.remote-enabled': true,
      'devtools.chrome.enabled': true,
      'devtools.debugger.prompt-connection': false,
      // As in a Firefox without data-collection consent: the cover letter writer then doesn't stop
      // to ask (tests can't click a browser permission prompt).
      'extensions.dataCollectionPermissions.enabled': false,
      // The portals' addresses are this machine's, over plain HTTP (icims.com is on Firefox's HSTS preload list).
      'network.dns.localDomains': LOCAL_HOSTS.join(','),
      'network.stricttransportsecurity.preloadlist': false,
    },
  });
  let rdp = null;
  /** Firefox is gone after this, whatever it says: one left open keeps the test's own process from ending. */
  const close = async () => {
    if (rdp) rdp.close();
    const own = browser.process();
    await within(20000, 'close', browser.close()).catch(() => own && own.kill('SIGKILL'));
  };
  let consoleFor;
  let background;
  try {
    await browser.installExtension(EXTENSION);
    rdp = await RemoteDebugger.connect(debuggerPort);
    consoleFor = await rdp.watchExtension(manifest.browser_specific_settings.gecko.id);
    background = await consoleFor('_generated_background_page');
  } catch (err) {
    await close();
    throw err;
  }
  const bg = (fn, arg) => rdp.call(background, fn, arg);
  return {
    browser,
    bg,
    newPage: () => browser.newPage(),
    async extPage(file) {
      const url = await bg((f) => globalThis.JTF.api.runtime.getURL(f), file);
      const tab = await bg((u) => globalThis.JTF.api.tabs.create({ url: u }).then((t) => t.id), url);
      const target = await consoleFor(file);
      // The document is listed before its scripts have run ("globalThis.JTF is undefined" in a call made at once):
      // wait for it to load, as page.goto does in Chromium.
      for (const deadline = Date.now() + 10000; ; await sleep(100)) {
        if ((await rdp.call(target, () => document.readyState).catch(() => '')) === 'complete') break;
        if (Date.now() > deadline) throw new Error(`${file} never finished loading`);
      }
      return {
        call: (fn, arg) => rdp.call(target, fn, arg),
        close: () => bg((id) => globalThis.JTF.api.tabs.remove(id), tab),
      };
    },
    close,
  };
}

/* ---------------------------------------------------------------- harness */

let open = 0; // browsers in use
let leaving = null;
/** The last browser was closed a while ago and the process still runs: it says what keeps it, and ends. */
function leave() {
  console.error(`Still here with no browser open, for ${process.getActiveResourcesInfo().join(', ')}`);
  process.exit();
}

/** The service worker is announced before its scripts have run: wait until background.js has (its last line). */
async function backgroundReady(driver) {
  const ready = () => !!(globalThis.JTF && globalThis.JTF.store && globalThis.JTFBackground);
  for (let i = 0; i < 100; i++) {
    if (await driver.bg(ready).catch(() => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('The extension’s background never finished starting.');
}

/**
 * `keepsPages` (KEEPS_PAGES=1 for a whole run): Chromium keeps the page you leave, frozen, for its Back button, as the
 * browser people use does (Playwright switches that off). Firefox always does. `slowsHidden`: it slows hidden tabs too
 * (scripts/hidden-tabs.mjs).
 */
export async function launch(options) {
  clearTimeout(leaving);
  const server = await serve(0);
  const port = server.address().port;
  let driver = null;
  try {
    driver = isFirefox ? await firefoxDriver() : await chromiumDriver(options);
    await backgroundReady(driver);
    // A fresh Chromium profile opens Settings after the install-time backup check.
    // Chrome can reuse the first blank tab we create and interrupt its navigation.
    // Watch Playwright's pages because Chromium can reuse an existing tab or create one.
    if (!isFirefox) {
      const settings = driver.extUrl('options/options.html');
      const deadline = Date.now() + 15000;
      while (!driver.context.pages().some((page) => page.url().split('#')[0] === settings)) {
        if (Date.now() > deadline) throw new Error('Settings did not open on first install');
        await sleep(50);
      }
    }
    // (Firefox opens it too, and Puppeteer doesn't list an extension's pages: the background is asked.)
    if (isFirefox) {
      const opened = async () => {
        const { tabs, runtime } = globalThis.JTF.api;
        const settings = runtime.getURL('options/options.html');
        return (await tabs.query({})).some((t) => (t.url || '').split('#')[0] === settings);
      };
      for (const deadline = Date.now() + 15000; !(await driver.bg(opened)); await sleep(50))
        if (Date.now() > deadline) throw new Error('Settings did not open on first install');
    }
    await driver.bg(() => globalThis.JTF.store.loadAll());
    // Tests that want the automatic backup file, or acknowledgement boxes ticked, switch them on themselves.
    await driver.bg(() => globalThis.JTF.store.saveSettings({ autoBackup: false, consents: false }));
  } catch (err) {
    if (driver) await driver.close().catch(() => {});
    server.close();
    throw err;
  }

  open += 1;
  const h = {
    ...driver,
    port,
    url: (file, host = 'localhost') => `http://${host}:${port}/${file}`,

    async open(file, host) {
      const page = await driver.newPage();
      await page.goto(h.url(file, host));
      return page;
    },

    tabId(page) {
      return driver.bg(async (url) => {
        const tabs = await globalThis.JTF.api.tabs.query({});
        const hit = tabs.filter((t) => t.url === url).pop();
        return hit ? hit.id : null;
      }, page.url());
    },

    async fill(page) {
      return driver.bg((id) => globalThis.JTFBackground.fillTab(id), await h.tabId(page));
    },

    /** Call a background message handler the way the popup does. */
    async handler(type, page, extra) {
      const tabId = page ? await h.tabId(page) : null;
      return driver.bg(([t, msg]) => globalThis.JTFBackground.handlers[t](msg, {}), [type, { tabId, ...extra }]);
    },

    /** Simulate a context-menu click on the focused element. */
    async menu(page, menuItemId) {
      const tabId = await h.tabId(page);
      return driver.bg(
        async ([id, item]) => {
          const tab = await globalThis.JTF.api.tabs.get(id);
          await globalThis.JTFBackground.handleMenuClick({ menuItemId: item, frameId: 0, pageUrl: tab.url }, tab);
          return null;
        },
        [tabId, menuItemId],
      );
    },

    /** Merge `patch` into the active profile (objects merge, arrays replace). Returns the profile id. */
    setProfile(patch) {
      return driver.bg(async (p) => {
        const { profile } = await globalThis.JTF.store.getActive();
        for (const [key, value] of Object.entries(p)) {
          if (value && typeof value === 'object' && !Array.isArray(value)) Object.assign(profile[key], value);
          else profile[key] = value;
        }
        await globalThis.JTF.store.saveProfile(profile);
        return profile.id;
      }, patch);
    },

    profile: () => driver.bg(async () => (await globalThis.JTF.store.getActive()).profile),
    settings: () => driver.bg(() => globalThis.JTF.store.getSettings()),
    setSettings: (patch) => driver.bg((p) => globalThis.JTF.store.saveSettings(p), patch),

    async close() {
      await driver.close();
      server.close();
      open -= 1;
      if (!open) leaving = setTimeout(leave, 30000).unref();
    },
  };
  return h;
}

/* ------------------------------------------------------ page helpers (both) */

export const value = (page, selector) => page.$eval(selector, (el) => el.value);
export const checked = (page, selector) => page.$eval(selector, (el) => el.checked);
export const text = (page, selector) => page.$eval(selector, (el) => el.textContent.trim());
export const selectedText = (page, selector) => page.$eval(selector, (el) => el.options[el.selectedIndex].text);

/** Set a field's value the way typing does (input + change events). */
export const typeInto = (page, selector, v) =>
  page.$eval(
    selector,
    (el, next) => {
      el.focus();
      el.value = next;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    v,
  );

/** Wait for a (possibly cross-origin) frame whose URL contains `urlPart` and that has `selector`. */
export async function frameWith(page, urlPart, selector) {
  for (let i = 0; i < 100; i++) {
    const frame = page.frames().find((f) => f.url().includes(urlPart));
    if (frame && (await frame.$(selector).catch(() => null))) return frame;
    await sleep(100);
  }
  throw new Error(`No frame ${urlPart} with ${selector}`);
}

/** The groups the panel puts a page's rows in (panel/groups.js, a module without a page): groups(view, run, options). */
export async function panelGroups(...args) {
  createRequire(import.meta.url)('../../extension/lib/util.js');
  const { groups } = await import('../../extension/panel/groups.js');
  return groups(...args);
}

/** Poll `fn` (run in an extension page or the background) until it returns something truthy. */
export async function until(call, fn, arg, timeout = 10000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const result = await call(fn, arg);
    if (result) return result;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${fn}`);
    await sleep(100);
  }
}

/* ------------------------------------------------- what a page's toasts say */

/** Keep what a page's toasts say, on its <html>, and their (closed) shadow root for a button to be pressed. */
export async function listen(h, page) {
  await h.bg(
    async (id) => {
      await globalThis.JTFBackground.ensureInjected(id);
      await globalThis.JTF.api.scripting.executeScript({
        target: { tabId: id, frameIds: [0] },
        func: () => {
          const attach = Element.prototype.attachShadow;
          Element.prototype.attachShadow = function (init) {
            return (globalThis.__toastRoot = attach.call(this, init));
          };
          const show = globalThis.__jtf.toast;
          globalThis.__jtf.toast = (message, opts) => {
            const root = document.documentElement;
            const said = JSON.parse(root.dataset.toasts || '[]');
            const actions = ((opts && opts.actions) || []).map((a) => a.label);
            root.dataset.toasts = JSON.stringify([...said, { message, actions }]);
            return show(message, opts);
          };
        },
      });
    },
    await h.tabId(page),
  );
}

/** What a page that is listened to has said: [{ message, actions: ['Undo', …] }]. */
export const toasts = (page) => page.$eval('html', (el) => JSON.parse(el.dataset.toasts || '[]'));

/** Press a button of the toast a page that is listened to shows. */
export const pressToast = async (h, page, label) =>
  h.bg(
    async ([id, words]) => {
      const [r] = await globalThis.JTF.api.scripting.executeScript({
        target: { tabId: id, frameIds: [0] },
        func: (what) => {
          const button = [...globalThis.__toastRoot.querySelectorAll('button')].find((b) => b.textContent === what);
          if (button) button.click();
          return !!button;
        },
        args: [words],
      });
      return r.result;
    },
    [await h.tabId(page), label],
  );
