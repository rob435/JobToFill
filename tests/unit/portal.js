// A made-up job portal and the browser it is open in, for the account flow without a browser: the extension's real
// background.js, loaded whole, with the browser's API in memory, a clock of its own (half an hour goes by at once), and
// one tab, whose pages answer as content/account.js and content/main.js answer for a real one.
//
//   const w = await browser();             the background; w.pass(ms) lets time go by
//   const p = await visit(w, { … });       a visit to the portal: see SITE and the options of visit()
//   await p.fill();                        a press of Fill, until all is quiet: what was said ({ text, kind })
//   p.log                                  each press, sign-in ({ do: 'login', email, password, ok }) and new account
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const EXTENSION = process.env.EXTENSION || path.join(__dirname, '..', '..', 'extension');
const DAY = 864e5;
const EMAIL = 'ada@example.com';
const UNI = 'ada@uni.example.ac.uk';
const USUAL = 'Usual-Pass-1!'; // the default password
const WRONG = 'Wrong email or password.';
const VAGUE = 'Something went wrong (E-1043).';

/* ----------------------------------------------------------- a browser */

/** An event of the browser's API; what its listeners throw goes to `errors`. */
function event(errors) {
  const list = new Set();
  const fire = (...args) => {
    for (const f of [...list]) Promise.resolve().then(() => f(...args)).catch((err) => errors.push(err)); // prettier-ignore
  };
  return { addListener: (f) => list.add(f), removeListener: (f) => list.delete(f), hasListener: (f) => list.has(f), fire }; // prettier-ignore
}

/** One storage area in memory. */
function area(changed, name) {
  let data = {};
  const keysOf = (keys) => (typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys));
  return {
    dump: () => data,
    fill: (d) => (data = structuredClone(d)),
    get: async (keys) =>
      structuredClone(
        keys == null
          ? data
          : Object.fromEntries(
              keysOf(keys)
                .filter((k) => k in data)
                .map((k) => [k, data[k]]),
            ),
      ),
    async set(items) {
      const was = data;
      data = { ...data, ...structuredClone(items) };
      const changes = Object.keys(items).map((k) => [k, { oldValue: was[k], newValue: items[k] }]);
      changed.fire(Object.fromEntries(changes), name);
    },
    async remove(keys) {
      for (const k of keysOf(keys)) delete data[k];
    },
    setAccessLevel: async () => {},
  };
}

/** An API nobody asks anything of here: any method answers nothing, any event never happens. */
const mute = (errors) =>
  new Proxy(function () {}, {
    get: (t, k) => (k === 'then' ? undefined : (t[k] ??= /^on[A-Z]/.test(String(k)) ? event(errors) : mute(errors))),
    apply: async () => undefined,
  });

/** The background, awake in a browser with one tab (`w.page`, a portal()), with Ada's profile in it. */
async function browser() {
  const errors = [];
  let now = Date.UTC(2026, 11, 20, 12);
  let timers = [];
  let ids = 0;
  const later = (fn, ms, every, args) => {
    timers.push({ id: ++ids, at: now + Math.max(0, +ms || 0), every, fn: () => fn(...args) });
    return ids;
  };
  const clear = (id) => void (timers = timers.filter((t) => t.id !== id));
  const changed = event(errors);
  const local = area(changed, 'local');
  const session = area(changed, 'session');
  const w = { errors, local, session, page: null, now: () => now };
  const tabs = { ...Object.fromEntries(['onUpdated', 'onRemoved', 'onActivated', 'onCreated', 'onReplaced'].map((k) => [k, event(errors)])), query: async () => [] }; // prettier-ignore
  tabs.get = async (id) => {
    if (!w.page || w.page.tab !== id) throw new Error(`No tab with id: ${id}.`);
    return { id, url: w.page.url(), title: '', status: w.page.loading ? 'loading' : 'complete', incognito: false };
  };
  tabs.create = tabs.update = tabs.remove = tabs.sendMessage = async () => {};
  const onMessage = event(errors);
  const chrome = {
    runtime: { id: 'jtf', getURL: (p) => `chrome-extension://jtf/${p}`, getManifest: () => ({ version: '1' }), sendMessage: async () => {}, getPlatformInfo: async () => ({ os: 'linux' }), onMessage }, // prettier-ignore
    storage: { local, session, onChanged: changed },
    tabs,
    scripting: {
      // Into the page: the extension's files (nothing to do), which document it is, or a call of __jtf's.
      async executeScript({ target, func, args = [], files }) {
        const { page } = w;
        if (!page || page.tab !== target.tabId) throw new Error('No tab');
        if (files) return [{ frameId: 0 }];
        const { origin } = page;
        if (/performance\.timeOrigin/.test(func) && !args.length) return [{ frameId: 0, result: origin }];
        if (!/__jtf\[name\]/.test(func)) return [{ frameId: 0, result: null }];
        const value = await page.call(args[0], args[1] || []);
        // (A page left behind never answers.)
        if (page.origin !== origin && args[0] !== 'accountClick') return new Promise(() => {});
        return [{ frameId: 0, result: { ready: true, value: structuredClone(value) } }];
      },
    },
  };
  for (const k of ['onConnect', 'onInstalled', 'onStartup']) chrome.runtime[k] = event(errors);
  for (const k of ['alarms', 'action', 'contextMenus', 'commands', 'windows', 'webNavigation', 'downloads', 'permissions', 'offscreen', 'sidePanel', 'notifications']) chrome[k] = mute(errors); // prettier-ignore
  // (Worked out at once: a digest from another thread would come back after the made-up time had gone by.)
  const digest = async (_, bytes) => new Uint8Array(crypto.createHash('sha256').update(bytes).digest()).buffer;
  const RealDate = Date;
  const context = vm.createContext({
    ...{ console, chrome, URL, URLSearchParams, TextEncoder, TextDecoder, Blob, AbortController, AbortSignal },
    ...{ structuredClone, atob, btoa, queueMicrotask, Headers, Request, Response, FormData, DOMException, Event, EventTarget }, // prettier-ignore
    crypto: { subtle: { digest }, randomUUID: () => crypto.randomUUID(), getRandomValues: (b) => crypto.randomFillSync(b) }, // prettier-ignore
    navigator: { userAgent: '', language: 'en-GB' },
    performance: { now: () => now, timeOrigin: 1 },
    fetch: async () => Promise.reject(new Error('no network')),
    setTimeout: (fn, ms, ...args) => later(fn, ms, 0, args),
    setInterval: (fn, ms, ...args) => later(fn, ms, ms, args),
    clearTimeout: clear,
    clearInterval: clear,
    Date: class extends RealDate {
      constructor(...a) {
        super(...(a.length ? a : [now]));
      }
      static now() {
        return now;
      }
    },
  });
  context.globalThis = context.self = context;
  context.importScripts = (...files) => {
    for (const f of files) {
      const filename = path.join(EXTENSION, f);
      vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    }
  };
  context.importScripts('background.js');

  const settle = async () => {
    for (let i = 0; i < 2; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  /** Let this much of the made-up time go by. */
  w.pass = async (ms) => {
    const end = now + ms;
    for (await settle(); ; await settle()) {
      const [t] = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.id - b.id);
      if (!t) break;
      now = Math.max(now, t.at);
      if (t.every) t.at = now + t.every;
      else clear(t.id);
      Promise.resolve()
        .then(t.fn)
        .catch((err) => errors.push(err));
    }
    now = end;
  };
  w.after = (ms, fn) => later(fn, ms, 0, []);
  /** The tab moves on ('loading', then 'complete'), or changes its address in place. */
  w.moved = (info) => tabs.onUpdated.fire(w.page.tab, info, { id: w.page.tab, url: w.page.url(), status: info.status || 'complete' }); // prettier-ignore
  /** A message from the page's content script. */
  w.send = (msg) =>
    new Promise((resolve) => {
      const url = w.page.url();
      const sender = { id: 'jtf', url, frameId: 0, tab: { id: w.page.tab, url, incognito: false } };
      onMessage.fire(structuredClone(msg), sender, (r) => resolve(structuredClone(r)));
    });
  w.JTF = context.JTF;
  w.press = (tab) => context.fillTab(tab, { toast: true, flow: true });
  const { store } = w.JTF;
  const { profile } = await store.getActive();
  Object.assign(profile.contact, { email: EMAIL, schoolEmail: UNI });
  await store.saveProfile(profile);
  w.profileId = profile.id;
  w.start = structuredClone(local.dump());
  w.reset = () => {
    timers = [];
    errors.length = 0;
    local.fill(w.start);
    session.fill({});
  };
  return w;
}

/* ------------------------------------------------------------ a portal */

// What a portal does, unless a test says otherwise.
const SITE = {
  host: 'acme.wd3.myworkdayjobs.com',
  portal: '', // the employer, on a host many share
  opens: 'login', // or 'signup'
  chooser: false, // its “Sign In” leads to a choice of ways in first
  emailFirst: false, // …or asks for the email alone first
  toSignup: true, // does its sign-in page link to its sign-up page?
  toSignin: true, // …and back?
  account: null, // [email, password] of the one there is
  refuses: 'says', // a wrong password: 'says' so, 'vague', 'silent', 'bounce' (back where it opened), 'stays' (nothing at all)
  absent: false, // does it say that there's no such account?
  known: 'says', // “Create Account” for a known email: 'says' so, 'vague', or 'silent' (its sign-in page, and no word)
  made: 'in', // a new account: 'in' at once, 'code' (by email), 'link' (by email), 'signin', 'code-signin' (then sign in)
  code: false, // does each sign-in want an emailed code?
  lock: 0, // wrong passwords until the account is locked
  after: 'application', // or 'home'
  reload: true, // a page load for each answer, or a page redrawn in place
  delay: 400, // how long an answer takes
  keeps: false, // is the refused password still in the box?
  manager: null, // [email, password] the browser's own password manager puts in the box, on every page
};

const PATHS = { login: 'login', signup: 'register', chooser: 'ways-in', email: 'login', code: 'verify', application: 'job/9/apply', home: 'home' }; // prettier-ignore

/** The portal in a tab: its server, its pages, and what the content script says of them. */
function portal(w, tab, options) {
  const site = { ...SITE, ...options };
  const { accounts } = w.JTF;
  const db = new Map(site.account ? [[site.account[0], { password: site.account[1], wrong: 0 }]] : []);
  const log = [];
  const said = [];
  let page = {};
  let given, went;
  const note = (what) => log.push({ at: w.now(), ...what });
  const load = () => {
    p.origin++;
    [given, went] = [{ password: '', mark: '', names: new Set() }, {}];
  };
  const p = { tab, site, db, log, said, origin: 1, loading: false, kind: () => page.kind };
  p.url = () => `https://${site.host}/en-US/careers/${PATHS[page.kind]}${site.portal ? '?company=AcmeProd' : ''}`;

  const show = (kind, more) => {
    page = { kind, email: '', password: '', again: '', errors: [], ...more };
    if (kind === 'login' && site.manager) [page.email, page.password] = site.manager;
    if (!site.reload) return w.moved({ url: p.url() });
    load();
    p.loading = true;
    w.moved({ status: 'loading', url: p.url() });
    w.after(300, () => {
      p.loading = false;
      w.moved({ status: 'complete' });
    });
  };
  p.open = () => {
    load();
    show(site.opens);
  };
  /** The server's answer, a while after. */
  const answer = (fn) => {
    const from = p.origin;
    p.loading = site.reload;
    w.after(site.delay, () => {
      if (from !== p.origin) return;
      p.loading = false;
      fn();
      if (site.reload && from === p.origin) w.moved({ status: 'complete' }); // (no page came of it)
    });
  };
  const toSignin = () => show(site.chooser ? 'chooser' : site.emailFirst ? 'email' : 'login');
  const enter = () => show(site.after);
  const asksCode = (then) => show('code', { then });

  function signin(email, password) {
    const a = db.get(email);
    const ok = !!a && a.password === password && !a.locked;
    note({ do: 'login', email, password, ok });
    if (a && !ok && ++a.wrong === site.lock) a.locked = true;
    answer(() => {
      if (a && a.locked) return show('login', { errors: ['Your account has been locked.'] });
      if (ok && a.unverified) return show('login', { errors: ['Verify your account before you sign in or request a verification email.'] }); // prettier-ignore
      if (ok) return site.code ? asksCode(enter) : enter();
      if (!a && site.absent) return show('login', { errors: ['We couldn’t find an account with that email address.'] });
      const kept = site.keeps ? { email, password } : {};
      if (site.refuses === 'silent') return show('login');
      if (site.refuses === 'bounce') return show(site.opens);
      if (site.refuses !== 'stays') show('login', { ...kept, errors: [site.refuses === 'vague' ? VAGUE : WRONG] });
    });
  }

  function create(email, password) {
    const had = db.has(email);
    note({ do: 'create', email, password, had });
    if (!had) db.set(email, { password, wrong: 0, unverified: site.made === 'link' });
    answer(() => {
      if (had && site.known === 'silent') return toSignin();
      if (had) return show('signup', { errors: [site.known === 'vague' ? VAGUE : 'An account with this email already exists.'] }); // prettier-ignore
      if (site.made === 'in') return enter();
      if (site.made === 'code') return asksCode(enter);
      if (site.made === 'code-signin') return asksCode(toSignin);
      if (site.made === 'signin') return toSignin();
      show('login', { errors: ['An email has been sent to you. Please verify your account.'] });
    });
  }

  function click(which) {
    if (which === 'to-email') answer(() => show(site.emailFirst ? 'email' : 'login'));
    else if (which === 'to-signup') answer(() => show('signup'));
    else if (which === 'to-signin') answer(toSignin);
    else if (page.kind === 'login') signin(page.email, page.password);
    else if (page.kind === 'signup') create(page.email, page.password);
    else if (page.kind === 'email')
      answer(
        (
          (email) => () =>
            show('login', { email })
        )(page.email),
      );
    else answer(page.then);
  }

  /** What content/account.js analyze() says of the page. */
  function state({ ignore = [] } = {}) {
    const { kind, email, password } = page;
    const inside = kind === 'application' || kind === 'home';
    const notices = page.errors.filter((t) => !ignore.includes(t));
    const words = notices.join('\n');
    const told = { ...accounts.readMessages(words), locked: accounts.lockedOut(words), absent: accounts.unknownAccount(words) }; // prettier-ignore
    const errors = notices.filter((t) => !accounts.isVerifyNotice(t));
    const out = {
      ...{ kind, formKind: 'account', jobPortal: true, pure: true, url: p.url(), host: site.host, portal: site.portal },
      ...{ system: /workday/.test(site.host) ? 'workday' : '', blockers: [], notices, session: '', emailFirst: '' },
      ...{ exists: false, badLogin: false, verifyEmail: false, locked: '', absent: false },
      ...{ submit: '', toSignup: '', toSignin: '', toEmail: '', passwords: 0, typed: '', typedAt: 0, sent: false },
      errors,
      username: email,
      kept: !!email && !given.names.has(email),
      passwordFilled: !!password,
      ready: !errors.length && !!email && !!password,
    };
    if (inside) return { ...out, kind: kind === 'home' ? 'none' : kind, pure: false, session: 'in' };
    if (kind === 'email') return { ...out, kind: 'none', pure: false, emailFirst: 'Next' };
    if (kind === 'chooser') return { ...out, toEmail: 'Sign in with email' };
    if (kind === 'code') return { ...out, kind: 'verify', submit: 'Continue' };
    const typed = !password ? '' : given.mark && password === given.password ? given.mark : password === went.login ? 'sent' : 'yours'; // prettier-ignore
    const box = { passwords: 1, typed, sent: !!typed && password === went[kind], exists: told.exists };
    if (kind === 'signup')
      return { ...out, ...box, submit: 'Create Account', toSignin: site.toSignin ? 'Sign In' : '' };
    return { ...out, ...told, ...box, submit: 'Sign In', toSignup: site.toSignup ? 'Create Account' : '' };
  }

  /** What content/main.js fill() does on the page, and says of it. */
  async function fill(payload) {
    const from = p.origin;
    const st = state();
    const form = page.kind === 'login' || page.kind === 'signup';
    const report = { url: p.url(), host: site.host, top: true, formKind: st.formKind, detected: page.kind === 'home' || page.kind === 'chooser' ? 0 : 2, filled: 0, missing: [], missingTypes: [], unmatched: [], notes: [], standing: {}, docs: {} }; // prettier-ignore
    if (form || (payload.accountFlow && st.emailFirst)) {
      const ask = { type: 'jtf:secrets', password: form ? page.kind : null, email: !form, rules: { text: '' }, portal: st.portal }; // prettier-ignore
      const got = await w.send({ ...ask, page: { ...st, username: st.kept ? st.username : '' } });
      if (from !== p.origin) return report;
      if (got && got.signinFirst) return { ...report, detected: 0, account: st };
      const c = (got && got.credential) || {};
      if (got && got.credential) Object.assign(given, { password: c.password || '', mark: c.mark || '' });
      const own = payload.profile.contact.email;
      if (!page.email || (c.username && !st.kept)) page.email = (page.kind !== 'signup' && c.username) || own;
      for (const name of [c.username, own]) if (name === page.email) given.names.add(name);
      const over = (payload.replace || []).includes('account.password');
      if (c.password && (!page.password || over)) page.password = c.password;
    }
    await new Promise((resolve) => w.after(30, resolve));
    return from === p.origin ? { ...report, account: state({ ignore: payload.accountIgnore }) } : report;
  }

  /** The background hears of a sign-in the person typed, or sent themselves (content/account.js noteSignin). */
  function noted(st) {
    const typed = st.typed === 'yours' || st.typed === 'sent';
    const said = { username: page.email, password: typed ? page.password : '', mark: typed ? '' : st.typed };
    w.send({ type: 'jtf:signin-noted', ...said, portal: st.portal, again: st.badLogin || st.absent });
  }

  const calls = {
    fill,
    accountState: state,
    accountTyped: () => ({ username: page.email, password: page.password }),
    accountClick(which, payload) {
      const st = state(payload);
      if (which === 'submit' && !st.ready) return { refused: 'not ready' };
      if (st.kind === 'login' && which === 'submit' && st.typed === 'yours') noted(st);
      if (which === 'submit') went[page.kind] = page.password;
      note({ do: 'press', which, on: page.kind });
      click(which);
      return { clicked: which };
    },
    toast: (text) => said.push({ text, on: page.kind, at: w.now() }),
  };
  p.call = async (name, args) => (calls[name] ? calls[name](...args) : null);

  /** What is left to the person: “Next” after the email, the emailed code. Is there more to come? */
  p.byHand = async () => {
    if (page.kind !== 'email' && page.kind !== 'code') return false;
    note({ do: 'hand', on: page.kind });
    click('submit');
    await w.pass(120e3);
    return true;
  };
  /** They sign in themselves, with this email; the password too, unless they leave the one in the box. */
  p.signIn = async (email, password = page.password, wait = 60e3) => {
    Object.assign(page, { email, password });
    noted(state());
    went.login = password;
    click('submit');
    await w.pass(wait);
  };
  /** The link in the email that verifies a new account is opened. */
  p.verify = () => db.forEach((a) => delete a.unverified);
  /** Fill is pressed, and all is quiet again after `wait`: what was said. */
  p.fill = async (wait = 120e3) => {
    const from = said.length;
    let done = false;
    w.press(tab).then(
      () => (done = true),
      (err) => w.errors.push(err),
    );
    await w.pass(wait);
    while (wait >= 120e3 && (await p.byHand()));
    p.stuck = !done;
    return said.slice(from).map((t) => t.text).join('\n'); // prettier-ignore
  };
  p.inside = () => page.kind === 'application' || page.kind === 'home';
  p.sent = (what = 'login') => log.filter((l) => l.do === what).map((l) => l.password);
  p.logins = () => w.local.dump().passwords.credentials;
  p.flow = () => w.session.dump()[`flow:${tab}`] || null;
  return p;
}

let tabs = 0;
/**
 * A visit to a portal, its first page drawn. `site`: what it does (SITE); `keeps`: what JobToFill has: { usual (the default
 * password), strategy, saved: [{ username, password, … }], sent (an application sent there), said (it said there is an
 * account) }.
 */
async function visit(
  w,
  site = {},
  { usual = USUAL, strategy = 'default', saved = [], sent = false, said = false } = {},
) {
  w.reset();
  const p = portal(w, ++tabs, site);
  const { host } = p.site;
  const place = `${host}|${p.site.portal}`;
  const { local } = w;
  const data = structuredClone(local.dump());
  const credentials = saved.map((c, i) => ({ id: `saved${i}`, host, ...(p.site.portal ? { portal: p.site.portal } : {}), note: '', createdAt: 1, updatedAt: 1, ...c })); // prettier-ignore
  data.passwords = { version: 1, defaultPassword: usual, credentials, cards: [], defaultCardId: null };
  data.settings = { ...data.settings, passwordStrategy: strategy };
  if (said) data.portalAccounts = { [place]: { exists: w.now() - 9 * DAY } };
  const at = w.now() - 60 * DAY;
  if (sent)
    data.history = [
      {
        ...{
          id: 'before',
          host,
          company: 'Acme',
          role: 'Spring Insight',
          profileId: w.profileId,
          date: at,
          updatedAt: at,
        },
        url: `https://${host}/career?company=AcmeProd&jobId=9`,
        ats: p.site.portal ? 'successfactors' : 'workday',
        manual: { stage: 'applied', at },
      },
    ];
  local.fill(data);
  w.page = p;
  p.open();
  await w.pass(1200);
  return p;
}

module.exports = { browser, visit, EMAIL, UNI, USUAL };
