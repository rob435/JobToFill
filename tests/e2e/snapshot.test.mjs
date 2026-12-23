// End-to-end: "Save a snapshot for a bug report" — the redacted copy of a filled form, with the trace of what the
// extension saw and did, as the developer would open it.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PROFILE, RESUME_PDF, frameWith, isFirefox, launch, typeInto } from './harness.mjs';

let h;
let dir;

before(async () => {
  h = await launch();
  dir = await mkdtemp(path.join(os.tmpdir(), 'jtf-snapshot-'));
  const profileId = await h.setProfile(PROFILE);
  await h.bg(
    ([id, dataUrl]) =>
      globalThis.JTF.store.setDoc(id, 'resume', {
        name: 'Ada_Lovelace_CV.pdf',
        type: 'application/pdf',
        size: 60,
        dataUrl,
      }),
    [profileId, RESUME_PDF],
  );
});

after(() => h.close());

async function snapshot(page) {
  const r = await h.handler('jtf:snapshot', page, { returnHtml: true });
  assert.equal(r.error, undefined, r.error);
  return r.html;
}

/** What must never be in a snapshot: the profile's identifying details, in any case or format. */
function assertNoPersonalData(html) {
  assert.doesNotMatch(html, /\bAda\b/i, 'first name');
  assert.doesNotMatch(html, /\bLovelace\b/i, 'last name');
  assert.ok(!/ada@example\.com|ada%40example/i.test(html), 'email');
  assert.ok(!html.replace(/[\s().\-+/]/g, '').includes('4155550100'), 'phone digits');
  assert.doesNotMatch(html, /1\s+Market\s+St/i, 'address line 1');
  assert.doesNotMatch(html, /Apt\s+5/i, 'address line 2');
  assert.ok(!html.includes('94105'), 'postcode');
  assert.ok(!/linkedin\.com\/in\/ada|github\.com\/ada|ada\.dev/i.test(html), 'links');
  assert.ok(!/Lovelace_CV/i.test(html), 'file name');
  assert.ok(!html.includes('I love engines'), 'typed answers');
}

/** Open the snapshot as the developer would: the file, from disk. */
async function open(html, name) {
  const file = path.join(dir, name);
  await writeFile(file, html);
  const page = await h.newPage();
  await page.goto(pathToFileURL(file).href);
  return page;
}

const trace = (page) => page.$eval('#jtf-trace', (s) => JSON.parse(s.textContent));

test('Greenhouse-style form: the copy keeps the form and what was picked, without the person', async () => {
  // A login saved for the site: its username and password are taken out too.
  await h.bg(() =>
    globalThis.JTF.passwords.update((d) =>
      d.credentials.push({ id: 'snap', host: 'localhost', username: 'adal_1815', password: 'Engine&1843!' }),
    ),
  );
  const page = await h.open('greenhouse.html');
  await h.fill(page);
  // Personal details the page shows by itself, a script, a handler and an image, as real pages have.
  await page.$eval('form', (form) => {
    const box = document.createElement('div');
    box.id = 'review';
    box.innerHTML = `<p id="hello" title="Signed in as ADA@EXAMPLE.COM">Welcome back, ADA LOVELACE</p>
      <p id="call" aria-label="Phone +1 (415) 555-0100">Call me on (415) 555-0100</p>
      <a id="li" href="https://www.linkedin.com/in/ada?trk=profile" onclick="steal()">My LinkedIn</a>
      <a id="bad" href="javascript:alert(1)">Bad</a>
      <img id="photo" src="https://example.com/avatar.png" alt="Profile photo">
      <address id="home">1 Market St, Apt 5, San Francisco 94105</address>
      <div id="editor" contenteditable="true">Dear hiring team, I am Ada.</div>
      <input type="hidden" name="csrf" value="secret-token-123">
      <p id="account" data-login="adal_1815">Account adal_1815, password Engine&amp;1843!</p>`;
    form.before(box);
    const s = document.createElement('script');
    s.textContent = 'window.pageScript = 1';
    document.body.append(s);
  });
  const html = await snapshot(page);
  assertNoPersonalData(html);
  assert.equal(html.match(/<script/gi).length, 1, 'one <script>: the trace');
  assert.match(html, /<script type="application\/json" id="jtf-trace">/);
  assert.doesNotMatch(html, /javascript:|secret-token-123|onclick|adal_1815|Engine&(amp;)?1843/i);
  assert.match(
    html,
    /^<!doctype html>\n<!--\n {2}Redacted snapshot made by JobToFill \d+\.\d+\.\d+ on \d{4}-\d\d-\d\d \d\d:\d\d: form values/,
  );

  const view = await open(html, 'greenhouse.html');
  const $ = (selector, fn) => view.$eval(selector, fn);
  // The form as it was: labels, options and what the fill picked.
  assert.equal(await $('label[for=first_name]', (l) => l.textContent.trim()), 'First Name *');
  assert.equal(
    await $('label[for=q_auth]', (l) => l.textContent),
    'Are you legally authorized to work in the United States?',
  );
  assert.equal(await $('#q_auth', (s) => s.options[s.selectedIndex].text), 'Yes');
  assert.equal(await $('#q_sponsor', (s) => s.options[s.selectedIndex].text), 'No');
  assert.equal(await $('#degree', (s) => s.options[s.selectedIndex].text), "Bachelor's Degree");
  assert.equal(await $('#q_source', (s) => s.options[s.selectedIndex].text), 'LinkedIn');
  // …but not equal-opportunity answers, and no typed value.
  assert.equal(await $('#gender', (s) => s.querySelectorAll('option[selected]').length), 0);
  assert.equal(await $('#gender', (s) => s.options.length), 4);
  for (const id of ['first_name', 'email', 'phone', 'q_linkedin', 'school'])
    assert.deepEqual(await $(`#${id}`, (i) => [i.value, i.hasAttribute('data-jtf-had-value')]), ['', true], id);
  assert.equal(await $('#q_why', (t) => t.value), '');
  assert.equal(await $('input[name=csrf]', (i) => i.value), '');
  // What the page showed, redacted; scripts, handlers and images gone.
  assert.equal(await $('#hello', (p) => p.textContent), 'Welcome back, [first name] [last name]');
  assert.equal(await $('#hello', (p) => p.title), 'Signed in as [email]');
  assert.equal(
    await $('#call', (p) => [p.getAttribute('aria-label'), p.textContent].join(' | ')),
    'Phone [phone] | Call me on [phone]',
  );
  assert.equal(await $('#home', (a) => a.textContent), '[address], [address line 2], San Francisco [postcode]');
  assert.equal(await $('#li', (a) => [a.getAttribute('href'), a.hasAttribute('onclick')].join()), '[linkedin],false');
  assert.equal(await $('#bad', (a) => a.hasAttribute('href')), false);
  assert.deepEqual(await $('#photo', (i) => [i.hasAttribute('src'), i.alt]), [false, 'Profile photo']);
  assert.equal(await $('#editor', (d) => d.textContent), '');
  assert.deepEqual(await $('#account', (p) => [p.textContent, p.dataset.login]), [
    'Account [username], password [password]',
    '[username]',
  ]);
  assert.equal(
    await view.$$eval('script', (list) => list.map((s) => `${s.type}#${s.id}`).join()),
    'application/json#jtf-trace',
  );
  assert.equal(
    await view.$$eval('*', (all) => all.filter((el) => [...el.attributes].some((a) => /^on/i.test(a.name))).length),
    0,
  );
  assert.equal(await $('base', (b) => b.getAttribute('href')), h.url('greenhouse.html'));
  assert.match(await $('meta[http-equiv="Content-Security-Policy"]', (m) => m.content), /script-src 'none'/);

  // The trace: what the extension saw and what the fill did, never a value.
  const t = await trace(view);
  assert.equal(t.url, h.url('greenhouse.html'));
  assert.equal(t.title, 'Senior Engineer at Acme - Greenhouse-style application');
  assert.match(t.version, /^\d+\.\d+\.\d+$/);
  assert.equal(t.frames.length, 1);
  const fields = t.frames[0].fields;
  const field = (q) => fields.find((f) => f.question === q);
  assert.deepEqual(
    (({ kind, type, hasValue, required, path: p }) => ({ kind, type, hasValue, required, path: p }))(
      field('First Name'),
    ),
    { kind: 'text', type: 'name.first', hasValue: true, required: true, path: 'input#first_name' },
  );
  assert.equal(field('Email').type, 'email');
  assert.equal(field('Gender').type, 'eeo.gender');
  assert.deepEqual(field('Are you legally authorized to work in the United States?').options, ['--', 'Yes', 'No']);
  assert.equal(field('Cover Letter').hasValue, false);
  assert.equal(field('School').section, 'Education');
  const fills = t.frames[0].fillTrace;
  assert.ok(fills.filter((f) => f.status === 'filled').length >= 15, JSON.stringify(fills));
  const first = fills.find((f) => f.question === 'First Name');
  assert.deepEqual(
    [first.kind, first.type, first.valueKind, first.step, first.status, first.path],
    ['text', 'name.first', 'text', 'fill', 'filled', 'input#first_name'],
  );
  assert.ok(fills.every((f) => !('value' in f) && !('text' in f)));
  assert.ok(
    fills.some((f) => f.question === 'Resume/CV' && f.type === 'file.resume' && f.status === 'filled'),
    'the upload is in the trace',
  );
  // The page map, redacted like the rest: what was picked, never what was typed or an equal-opportunity answer.
  assert.match(t.pageMap, /^PAGE "Senior Engineer at Acme - Greenhouse-style application" http:\/\/localhost:\d+\//);
  assert.match(t.pageMap, /\n"Welcome back, \[first name\] \[last name\]"\n/);
  assert.match(t.pageMap, /\n {2}f\d+ text\* "First Name" filled → name\.first ✓ fill=filled\n/);
  assert.match(t.pageMap, /"Are you legally authorized to work in the United States\?" \[Yes \| No\] chosen "Yes"/);
  assert.match(t.pageMap, /"Gender" \[Male \| Female \| Decline To Self Identify\] filled \(answer withheld\)/);
  // A redacted page map's structure too (scripts/pagemap.mjs --json saves it): no one in it, saved logins included.
  const mapped = await h.handler('jtf:pagemap', page, { values: 'redacted' });
  assert.equal(mapped.error, undefined, mapped.error);
  const map = JSON.stringify(mapped.map);
  assertNoPersonalData(map);
  assert.doesNotMatch(map, /adal_1815|Engine&(amp;)?1843/);
  assert.match(map, /Account \[username\], password \[password\]/);
  assert.equal(mapped.map.fields[0].ref, 'f1', 'refs kept');
  await Promise.all([view.close(), page.close()]);
  await h.bg(() =>
    globalThis.JTF.passwords.update((d) => (d.credentials = d.credentials.filter((c) => c.id !== 'snap'))),
  );
});

test('a sign-in page: neither the password nor whose it is gets into the copy or the map', async () => {
  await h.bg(() => globalThis.JTF.passwords.update((d) => (d.defaultPassword = 'Usual-Pass-1843!')));
  const page = await h.open('workday-account.html?fresh=1&view=login&existing=x');
  await page.waitForSelector('[data-automation-id="password"]');
  await h.setSettings({ passwordStrategy: 'default' });
  await h.fill(page);
  assert.equal(await page.$eval('[data-automation-id="password"]', (el) => el.value), 'Usual-Pass-1843!');
  // One the person typed themselves, under an address no profile or login has.
  for (const [email, password] of [
    [null, null],
    ['countess@lovelace.example', 'Typed-By-Hand-9!'],
  ]) {
    if (email) await typeInto(page, '[data-automation-id="email"]', email);
    if (email) await typeInto(page, '[data-automation-id="password"]', password);
    const html = await snapshot(page);
    assertNoPersonalData(html);
    assert.doesNotMatch(html, /Usual-Pass|Typed-By-Hand|countess@/);
    assert.match(html, /account\.password/, 'what the box is stays');
  }
  await h.bg(() => globalThis.JTF.passwords.update((d) => (d.defaultPassword = '')));
  await h.setSettings({ passwordStrategy: 'generate' });
  await page.close();
});

test('web components: open shadow roots are kept as declarative shadow DOM, values out', async () => {
  const page = await h.open('shadow.html');
  await h.fill(page);
  const html = await snapshot(page);
  assertNoPersonalData(html);
  assert.equal(html.match(/<script/gi).length, 1);
  assert.match(html, /<apply-form><template shadowrootmode="open"><form>/);

  const view = await open(html, 'shadow.html');
  // Opened from disk, the shadow roots come back: the same inputs, labels and structure the extension scanned.
  const inside = await view.$eval('apply-form', (form) =>
    [...form.shadowRoot.querySelectorAll('apply-field')].map((f) => {
      const input = f.shadowRoot.querySelector('input');
      return [
        f.shadowRoot.querySelector('label').textContent,
        input.name,
        input.value,
        input.hasAttribute('data-jtf-had-value'),
      ];
    }),
  );
  assert.deepEqual(inside, [
    ['First name', 'firstName', '', true],
    ['Last name', 'lastName', '', true],
    ['Email', 'email', '', true],
    ['LinkedIn profile', 'linkedin', '', true],
  ]);
  const t = await trace(view);
  assert.deepEqual(
    t.frames[0].fields.map((f) => [f.question, f.type, f.path]),
    [
      [
        'First name',
        'name.first',
        'html > body > apply-form >>> form > apply-field:nth-of-type(1) >>> input#f-firstName',
      ],
      ['Last name', 'name.last', 'html > body > apply-form >>> form > apply-field:nth-of-type(2) >>> input#f-lastName'],
      ['Email', 'email', 'html > body > apply-form >>> form > apply-field:nth-of-type(3) >>> input#f-email'],
      [
        'LinkedIn profile',
        'links.linkedin',
        'html > body > apply-form >>> form > apply-field:nth-of-type(4) >>> input#f-linkedin',
      ],
    ],
  );
  assert.deepEqual(
    t.frames[0].fillTrace.map((f) => f.status),
    ['filled', 'filled', 'filled', 'filled'],
  );
  await Promise.all([view.close(), page.close()]);
});

test('sealed components and what a page hides: in the copy and on the map, without the person', async () => {
  const page = await h.open('controls.html?snapshot');
  await h.fill(page);
  // What a page keeps out of sight can name the person too: a follow-up, its options, a value it sends by itself.
  await page.evaluate(() => {
    document.querySelector('label[for=visa-type]').textContent = 'Which visa does Ada Lovelace hold?';
    document.querySelector('label[for=notice-other]').textContent = 'Your notice (we have ada@example.com)';
    document.querySelector('label[for=hp1]').textContent = 'Call (415) 555-0100';
    document.querySelector('#hp1').value = 'typed 94105';
    document.querySelector('#visa-type').value = 'I love engines';
    document.querySelector('label[for=visa-yes]').textContent = 'Yes, Ada';
    document.querySelector('#refs-head').textContent = 'Referees of Ada Lovelace';
    document.querySelector('input[name=job_id]').name = 'applicant[ada@example.com]';
    const list = document.createElement('div');
    list.hidden = true;
    list.innerHTML =
      '<label for="who">Apply as</label><select id="who"><option>Ada Lovelace</option><option>A guest</option></select>';
    document.querySelector('#application').append(list);
  });
  const html = await snapshot(page);
  assertNoPersonalData(html);
  assert.equal(html.match(/<!--closed on the page-->/g).length, 2, 'both sealed boxes, one inside another component');
  const view = await open(html, 'controls.html');
  assert.deepEqual(
    await view.$eval('sealed-input', (el) => {
      const input = el.shadowRoot.querySelector('input');
      return [el.shadowRoot.querySelector('label').textContent, input.value, input.hasAttribute('data-jtf-had-value')];
    }),
    ['LinkedIn profile', '', true],
  );
  const t = await trace(view);
  assert.match(t.pageMap, /\nCONTROLS 39: 8 fields, 4 hidden until you answer something, /);
  assert.match(
    t.pageMap,
    / {2}x\d+ text "Which visa does \[first name\] \[last name\] hold\?" \(hidden until f5 is "Yes, \[first name\]"\)\n/,
  );
  assert.match(t.pageMap, /"Your notice \(we have \[email\]\)"/);
  assert.match(t.pageMap, /in the closed section "Referees of \[first name\] \[last name\]"/);
  assert.match(t.pageMap, /"Apply as" \[\[first name\] \[last name\] \| A guest\] \(hidden\)/);
  assert.match(t.pageMap, /"Call \[phone\]" \(decoy/);
  // The structure as well as the text, in the map this browser shows too: what they hold is on neither.
  for (const values of ['redacted', 'state']) {
    const { map, text } = await h.handler('jtf:pagemap', page, { values });
    assert.ok(!/typed 94105|I love engines|secret-token/.test(JSON.stringify(map) + text), values);
    if (values === 'redacted') assertNoPersonalData(JSON.stringify(map) + text);
  }
  await Promise.all([view.close(), page.close()]);
});

test('equal-opportunity answers a page hides or greys out are in neither the copy nor the map', async () => {
  const page = await h.open('kept-answers.html');
  await h.fill(page);
  const html = await snapshot(page);
  const view = await open(html, 'kept-answers.html');
  const picked = (selector) =>
    view.$$eval(selector, (all) => all.map((el) => el.outerHTML).filter((x) => / (selected|checked)=/.test(x)));
  assert.deepEqual(await picked('#gender option, #ethnicity option, [name=hispanic]'), [], 'which one is picked');
  assert.equal(await view.$$eval('#gender option, #ethnicity option', (all) => all.length), 6, 'the choices stay');
  // What a hidden list holds is there for the bug report, when it says nothing about who the person is.
  assert.equal((await picked('#source option')).length, 1);
  const SAYS = /protected veteran|have a disability|Bisexual/i;
  assert.doesNotMatch(html, SAYS);
  assert.match(html, /Disability status/);
  const t = await trace(view);
  assert.match(t.pageMap, /"Veteran status(?: Required)?"/, 'the question stays');
  for (const values of ['redacted', 'state']) {
    const { map, text } = await h.handler('jtf:pagemap', page, { values });
    const said = JSON.stringify(map) + text;
    assert.doesNotMatch(said, SAYS, values);
    assert.doesNotMatch(text, /chosen "(Female|Yes|Black or African American)"/, values);
  }
  await Promise.all([view.close(), page.close()]);
});

test('a page whose questions can’t be read still gives none of its choices away', async () => {
  const page = await h.open('kept-answers.html');
  await h.fill(page);
  await h.bg(
    (tabId) =>
      globalThis.JTF.api.scripting.executeScript({
        target: { tabId },
        func: () => {
          globalThis.JTF.matcher.plan = () => {
            throw new Error('unreadable');
          };
        },
      }),
    await h.tabId(page),
  );
  const html = await snapshot(page);
  const view = await open(html, 'kept-answers.html');
  assert.equal((await trace(view)).frames[0].problem, 'unreadable');
  assert.equal(await view.$$eval('[selected], [checked]', (all) => all.length), 0);
  assert.doesNotMatch(html, /protected veteran|have a disability|Bisexual/i);
  await Promise.all([view.close(), page.close()]);
});

test('what is typed in an editor’s own frame stays out', async () => {
  const page = await h.open('editor-frames.html?snapshot');
  await h.fill(page);
  await page.evaluate(() => {
    document.querySelector('#hobbies_ifr').contentDocument.body.innerHTML = '<p>I love engines</p>';
    document.querySelector('#old_rte').contentDocument.body.innerHTML = '<div>Ada Lovelace, I love engines</div>';
    document.querySelector('.ck-content').innerHTML = '<p>I love engines</p>';
  });
  const html = await snapshot(page);
  assertNoPersonalData(html);
  assert.doesNotMatch(html, /I would love to join/);
  assert.match(html, /What do you do outside work\?/);
  // The editor's page is the field: what is typed in it is no text of the page, in the map this browser shows either.
  for (const values of ['redacted', 'state']) {
    const { map, text } = await h.handler('jtf:pagemap', page, { values });
    assert.doesNotMatch(JSON.stringify(map) + text, /I would love to join|I love engines/, values);
    if (values === 'redacted') assertNoPersonalData(JSON.stringify(map) + text);
  }
  await page.close();
});

test('a form in a cross-origin frame comes after the page, in a template named after the frame', async () => {
  const page = await h.open('embed.html');
  await frameWith(page, '127.0.0.1', '#first_name');
  await h.fill(page);
  const html = await snapshot(page);
  assertNoPersonalData(html);
  assert.equal(html.match(/<script/gi).length, 1);
  const frameUrl = h.url('greenhouse.html', '127.0.0.1');
  assert.ok(html.includes(`<iframe id="gh" data-frame-url="${frameUrl}">`), 'the frame, without its src');
  assert.ok(html.includes(`<template data-frame-url="${frameUrl}">`));

  const view = await open(html, 'embed.html');
  const inFrame = await view.$eval(`template[data-frame-url="${frameUrl}"]`, (t) => {
    const c = t.content;
    return [
      c.querySelector('label[for=first_name]').textContent.trim(),
      c.querySelector('#q_auth option[selected]').textContent,
    ];
  });
  assert.deepEqual(inFrame, ['First Name *', 'Yes']);
  const t = await trace(view);
  assert.deepEqual(
    t.frames.map((f) => f.url),
    [h.url('embed.html'), frameUrl],
  );
  assert.equal(t.frames[0].fields[0].question, 'Get job alerts by email');
  assert.ok(t.frames[1].fields.some((f) => f.question === 'First Name' && f.type === 'name.first' && f.hasValue));
  assert.ok(t.frames[1].fillTrace.some((f) => f.question === 'First Name' && f.status === 'filled'));
  assert.ok(t.pageMap.includes(`\nFRAME 1 ${frameUrl} (under i1) "Senior Engineer at Acme`), t.pageMap);
  await Promise.all([view.close(), page.close()]);
});

test('before any fill, and saved to Downloads as jobtofill-snapshot-<host>-<date>.html', async () => {
  const page = await h.open('greenhouse.html');
  const html = await snapshot(page);
  const view = await open(html, 'unfilled.html');
  const t = await trace(view);
  assert.ok(t.frames[0].fields.length >= 20);
  assert.ok(t.frames[0].fields.every((f) => f.hasValue === false));
  assert.deepEqual(t.frames[0].fillTrace, []);
  await view.close();

  const r = await h.handler('jtf:snapshot', page, { saveAs: false });
  assert.equal(r.error, undefined, r.error);
  assert.match(r.filename, /^jobtofill-snapshot-localhost-\d{8}-\d{4}\.html$/);
  const item = await h.bg(async (id) => {
    for (let i = 0; i < 50; i++) {
      const [d] = await globalThis.JTF.api.downloads.search({ id });
      if (d && d.state !== 'in_progress') return d;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return null;
  }, r.id);
  assert.equal(item && item.state, 'complete', JSON.stringify(item));
  // (Playwright keeps downloads under names of its own: the name asked for is checked above.)
  const saved = await readFile(item.filename, 'utf8');
  assert.ok(saved.startsWith('\ufeff<!doctype html>'), 'UTF-8 with a byte order mark');
  assert.match(saved, /<label for="q_auth">Are you legally authorized/);
  assertNoPersonalData(saved);
  await page.close();
});

test(
  'popup: "Save a snapshot for a bug report" saves the page it points at',
  { skip: isFirefox && 'Chromium popup' },
  async () => {
    const page = await h.open('greenhouse.html');
    const tabId = await h.tabId(page);
    const popup = await h.newPage();
    await popup.goto(h.extUrl(`popup/popup.html?tab=${tabId}`));
    await popup.click('#snapshot');
    await popup.waitForSelector('#snapshot-status:not([hidden])');
    await popup.waitForFunction(() => document.querySelector('#snapshot-status').textContent !== 'Saving…');
    assert.equal(await popup.textContent('#snapshot-status'), 'Snapshot saved');
    await Promise.all([popup.close(), page.close()]);
  },
);

test('card PANs, CVCs, billing address and extended profile fields are redacted from snapshots and page maps', async () => {
  const original = await h.profile();
  await h.bg(async () => {
    const { profile } = await globalThis.JTF.store.getActive();
    profile.personal = {
      ...profile.personal,
      username: 'ada_engine_handle',
      displayName: 'Countess Lovelace',
      organization: 'Analytical Foundry Ltd',
    };
    profile.billing = {
      sameAsShipping: false,
      line1: '77 Billing Terrace',
      line2: 'Suite 4B',
      city: 'Oakland',
      state: 'California',
      postalCode: '94607',
      country: 'United States',
    };
    await globalThis.JTF.store.saveProfile(profile);
    await globalThis.JTF.passwords.update((d) => {
      d.cards = [
        {
          id: 'snap-visa',
          label: 'Visa',
          name: 'Ada Lovelace',
          number: '4532015112830366',
          expMonth: '09',
          expYear: '2029',
          cvc: '739',
          billingPostalCode: '10019',
        },
        {
          id: 'snap-amex',
          label: 'Amex',
          name: 'Ada Lovelace',
          number: '378282246310005',
          expMonth: '04',
          expYear: '2030',
          cvc: '8431',
          billingPostalCode: '10020',
        },
      ];
    });
  });

  const page = await h.open('convergence.html?mode=checkout');
  try {
    await h.fill(page);
    await page.$eval('#checkout-form', (form) => {
      const box = document.createElement('div');
      box.id = 'payment-summary';
      box.innerHTML = `<p>Card: 4532 0151 1283 0366 / 4532-0151-1283-0366 / 4532015112830366 (CVC: 739)</p>
        <p>Amex: 3782 822463 10005 (Security code: 8431) Billing ZIP: 10019</p>
        <p>Billing: 77 Billing Terrace, Suite 4B, Oakland 94607</p>
        <p>Handle: ada_engine_handle — Countess Lovelace — Analytical Foundry Ltd</p>`;
      form.before(box);
    });
    const html = await snapshot(page);
    assertNoPersonalData(html);
    assert.doesNotMatch(
      html,
      /4532[\s-]?0151[\s-]?1283[\s-]?0366|3782[\s-]?822463[\s-]?10005|(?<!\d)8431(?!\d)|CVC:\s*739/i,
      'card numbers and CVCs redacted from snapshot',
    );
    assert.doesNotMatch(
      html,
      /77 Billing Terrace|Suite 4B|94607|10019|ada_engine_handle|Countess Lovelace|Analytical Foundry/i,
      'billing address and extended profile fields redacted from snapshot',
    );

    const mapped = await h.handler('jtf:pagemap', page, { values: 'redacted' });
    assert.equal(mapped.error, undefined, mapped.error);
    assert.equal(mapped.map.formKind, 'checkout', 'formKind surfaced on page map');
    const serialized = JSON.stringify(mapped.map) + '\n' + mapped.text;
    assertNoPersonalData(serialized);
    assert.doesNotMatch(
      serialized,
      /4532[\s-]?0151[\s-]?1283[\s-]?0366|3782[\s-]?822463[\s-]?10005|(?<!\d)8431(?!\d)|CVC:\s*739/i,
      'card numbers and CVCs redacted from page map',
    );
    assert.doesNotMatch(
      serialized,
      /77 Billing Terrace|Suite 4B|94607|10019|ada_engine_handle|Countess Lovelace|Analytical Foundry/i,
      'billing address and extended profile fields redacted from page map',
    );
  } finally {
    await h.bg(async (orig) => {
      await globalThis.JTF.store.saveProfile(orig);
      await globalThis.JTF.passwords.update((d) => (d.cards = []));
    }, original);
    await page.close();
  }
});

// What each page shows of its applicant besides what the profile has of her, and what a bug is reproduced with.
const REVIEW = {
  // prettier-ignore
  gone: [
    '7946', '3 March 1991', '14 March', '1991-03', 'QQ', '912345678', '812345679', '712345670', 'Female', 'female', 'Epilepsy', 'Bisexual',
    '078-05', 'caution', '52,250', 'Quaker', 'dyslexi', 'Civil partner', 'Mixed', 'mixed', 'Shoplifting', 'Bertram',
    'Somerville', 'protected veteran', 'grace%40', 's3cr3t', 'eyJ', 'Grace-Passport',
  ],
  // prettier-ignore
  stays: [
    'Location: London', 'Salary: £45,000 pro rata', 'gender, race and disability play no part in who we hire',
    'Health insurance', '25 days of holiday', 'Sexual orientation', 'Do you have a criminal record?',
    'Bachelor of Science', 'City: San Francisco', 'Why do you want to work at Acme Capital?', 'Anything to add?',
    'Edit veteran status: [private answer]', 'Marital status: [private answer]', 'https://jobs.acme.example/continue',
  ],
};
const TURNED_DOWN = {
  // prettier-ignore
  gone: [
    '31/12/1990', 'QQ123456', 'grace.at', '97 is', 'Bertram', 'protected veteran', '“Yes”', 'chosen "Yes"', 'pill--on',
    'aria-valuenow', 'December',
  ],
  // prettier-ignore
  stays: [
    'is not valid for Date of birth', '[ID number] is not a valid National Insurance number',
    '[value] is too long. Please enter at most 26.', 'How did you hear about us?', 'Veteran status',
    'Do you have any unspent convictions?', 'LinkedIn',
  ],
};

/** The copy and the redacted map of a page, each without what `gone` names and with what `stays`. */
async function assertCopies(page, { gone, stays }) {
  const html = await snapshot(page);
  const mapped = await h.handler('jtf:pagemap', page, { values: 'redacted' });
  assert.equal(mapped.error, undefined, mapped.error);
  const map = `${JSON.stringify(mapped.map)}\n${mapped.text}`;
  for (const [what, text] of Object.entries({ snapshot: html, map })) {
    assertNoPersonalData(text);
    for (const s of gone) assert.ok(!text.includes(s), `${s} is in the ${what}`);
  }
  for (const s of stays) for (const text of [html, mapped.text]) assert.ok(text.includes(s), `${s} is kept`);
  return { html, map: mapped.text };
}

test('a review page: what it shows of your answers as text is in neither the copy nor the map', async () => {
  const page = await h.open('review-answers.html');
  const { html } = await assertCopies(page, REVIEW);
  await page.close();
  // The copy is laid out as the page was: each answer's own element, with a word for what was in it.
  const copy = await open(html, 'review.html');
  const rows = await copy.$$eval('dt, #rows tr > :first-child, #columns tbody td', (els) =>
    els.map((n) => (n.closest('#columns') ? n.textContent : `${n.textContent}: ${n.nextElementSibling.textContent}`)),
  );
  assert.deepEqual(rows, [
    'Name: [name]',
    'Phone: [phone]',
    'Date of birth: [date of birth]',
    'National Insurance number: [ID number]',
    'Passport number: [ID number]',
    'Gender: [private answer]',
    'Do you have any health conditions?: [private answer]',
    'Degree: Bachelor of Science',
    'Sexual orientation: [private answer]',
    'Social security number: [ID number]',
    'Do you have a criminal record?: [private answer]',
    'Expected salary: [value]',
    '[value]',
    '[ID number]',
    '[value]',
    '[value]',
    '[ID number]',
    '[value]',
  ]);
  assert.deepEqual(await copy.$$eval('#asked td', (els) => els.map((n) => n.textContent)), [
    'Do you have any unspent convictions?',
    '[private answer]',
    'What is your religion?',
    '[private answer]',
  ]);
  assert.equal(await copy.$$eval('#cards .card', (cards) => cards.length), 5);
  await copy.close();
});

test('a step sent back: a message, a name or a mirror that repeats an answer says only that there was one', async () => {
  const page = await h.open('turned-down.html');
  const { html, map } = await assertCopies(page, TURNED_DOWN);
  await page.close();
  assert.match(map, /unspent convictions\?".*\[Yes \| No\]/, 'the choices stay, not which was made');
  assert.doesNotMatch(map, /medical condition.*chosen "/);
  assert.match(map, /How did you hear about us\?".*chosen "LinkedIn"/, 'any other pick stays');
  const copy = await open(html, 'turned-down.html');
  assert.equal(await copy.$eval('#nin', (n) => n.getAttribute('aria-label')), 'National Insurance number [ID number]');
  assert.equal(await copy.$eval('#veteran', (n) => n.getAttribute('aria-label')), 'Veteran status Required');
  assert.equal(await copy.$eval('.grow', (n) => n.getAttribute('data-replicated-value')), '[value]');
  assert.equal(await copy.$eval('#start-day', (n) => n.getAttribute('aria-valuemax')), '31');
  assert.equal(await copy.$eval('#conv', (n) => n.selectedOptions[0].text), 'Select');
  assert.equal(await copy.$$eval('[name=med]:checked', (n) => n.length), 0);
  assert.equal(await copy.$eval('#source', (n) => n.selectedOptions[0].text), 'LinkedIn');
  await copy.close();
});

const LAYOUTS = {
  // prettier-ignore
  gone: [
    'affray', 'hypo kit', 'Demigirl', 'Type 1 diabetes', 'Rastafarian', 'have had one in the past', 'QQ', 'Black Caribbean',
    '533014227', 'Separated', 'Pansexual', 'Seven weeks', 'Fibromyalgia', 'Bertram', 'Leeds', 'Dalit', 'xe/xem', 'quiet room',
    'Narcolepsy', 'Tourette', 'Transmasculine', 'Barbadian', 'registered blind', 'GP letter', 'epilepsy', 'BRP', 'eyJldGhu',
    '1991-03-14',
  ],
  // prettier-ignore
  stays: [
    'Graduate Risk Analyst', 'Acme Capital', 'Do you have any unspent criminal convictions?', 'We will treat this in confidence.',
    'What is your gender?', 'Religion or belief', 'Please check one of the boxes below:', 'National Insurance number',
    'Passport no.', 'Marital status', 'Response', 'Caste', 'easonable adjustments', 'Gender identity', 'Nationality',
  ],
};

test('a review whose markup says nowhere which words are answers: none is in the copy or on the map', async () => {
  const page = await h.open('review-layouts.html');
  const { html } = await assertCopies(page, LAYOUTS);
  await page.close();
  const copy = await open(html, 'review-layouts.html');
  const cells = (id) => copy.$$eval(`#${id} tr`, (rows) => rows.map((r) => [...r.cells].map((c) => c.textContent)));
  assert.deepEqual(await cells('taleo'), [
    ['National Insurance number', '[ID number]', 'Edit'],
    ['Ethnic group', '[private answer]', 'Edit'],
    ['Passport no.', '[ID number]', 'Edit'],
  ]);
  assert.deepEqual(await cells('pairs'), [
    ['City', 'San Francisco', 'Marital status', '[private answer]'],
    ['Sexual orientation', '[private answer]', 'Notice period', '[value]'],
  ]);
  assert.deepEqual(await cells('numbered'), [
    ['#', 'Question', 'Response'],
    ['1', 'Do you have a disability?', '[private answer]'],
    ['2', 'Why do you want to work here?', '[value]'],
  ]);
  assert.equal(await copy.$eval('#taleo a[title]', (a) => a.title), 'Edit ethnic group ([private answer])');
  assert.equal(await copy.$$eval('#cards .MuiChip-root', (chips) => chips.length), 2, 'the chips themselves stay');
  await copy.close();
});

test('a review in a language no rule knows, and one of screening questions alone, keep every question and no answer', async () => {
  const finnish = await h.open('review-finnish.html');
  await assertCopies(finnish, {
    gone: ['14.3.1991', 'Nainen', '140391', 'Epilepsia', '2016'],
    stays: ['Tarkista hakemuksesi', 'Syntymäaika', 'Sukupuoli', 'Henkilötunnus', 'Vamma tai pitkäaikaissairaus'],
  });
  await finnish.close();
  const screening = await h.open('review-screening.html');
  await assertCopies(screening, {
    gone: ['61,300', 'Okafor', 'Leeds', 'do the same', 'fell out'],
    stays: ['What is your current salary?', 'Who told you about this role?', 'Why are you leaving your current job?'],
  });
  await screening.close();
});

test('an employer’s own words about everything private stay as they were, and so does a long private question', async () => {
  const page = await h.open('own-words.html');
  const text = (p) => p.$eval('body', (b) => b.innerText.replace(/\s+/g, ' ').trim());
  const was = await text(page);
  const html = await snapshot(page);
  const { map } = await h.handler('jtf:pagemap', page, { values: 'redacted' });
  assert.doesNotMatch(JSON.stringify(map), /\[(private answer|value|ID number|name)\]/);
  await page.close();
  const copy = await open(html, 'own-words.html');
  assert.equal(await text(copy), was);
  assert.equal(await copy.title(), 'Quantitative Research Internship - Acme Capital');
  await copy.close();
});

test('real dropdown libraries: a snapshot has the options of a private question, and no sign of the one picked', async () => {
  const page = await h.open('private-lists.html');
  await page.waitForSelector('body[data-ready]');
  const html = await snapshot(page);
  const mapped = await h.handler('jtf:pagemap', page, { values: 'redacted' });
  await page.close();
  const copy = await open(html, 'private-lists.html');
  // Each option once, in its list; the chip, the shown choice and what they are called are gone.
  const said = await copy.$$eval('body *', (all) =>
    all
      .filter((el) => !el.closest('script, option'))
      .flatMap((el) => [
        ...[...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data),
        ...[...el.attributes].map((a) => a.value),
      ])
      .filter((t) => /Rastafarian|Quaker|Widowed|Caribbean|Chinese|Pansexual/.test(t)),
  );
  assert.deepEqual(said, []);
  assert.deepEqual(await copy.$$eval('#belief option', (all) => all.map((o) => o.outerHTML)), [
    '<option>Rastafarian</option>',
    '<option>Quaker</option>',
    '<option>Hindu</option>',
  ]);
  assert.equal(await copy.$$eval('#marital option[selected], #belief option[selected]', (all) => all.length), 0);
  assert.equal(await copy.$$eval('[aria-activedescendant], [aria-selected=true]', (all) => all.length), 0);
  await copy.close();
  assert.doesNotMatch(mapped.text, /chosen "(Rasta|Quaker|Widowed|Pansexual|Black|Chinese)|Remove item: [RQ]/);
});

test('a review made of a real library’s parts gives none of its answers', async () => {
  const page = await h.open('private-lists.html?review');
  await page.waitForSelector('body[data-ready]');
  await assertCopies(page, {
    gone: ['Transmasculine', 'Kurdish', 'Fibromyalgia', 'Tourette', 'Agender', '533014227', 'Zoroastrian'],
    stays: ['Gender', 'Ethnic group', 'Disabilities', 'Gender identity', 'Passport number', 'Religion', 'Leeds'],
  });
  await page.close();
});
