// Unit tests for content/dom.js per-scan WeakMap memoization, O(L) label indexing, Contract 3 exports,
// shadow-DOM traversal helpers, and P0/P1 DOM discovery & label extraction fixes (on linkedom).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseHTML } = require('linkedom');
const { load } = require('./helpers');

const JTF = load();
require('../../extension/content/dom.js');
const dom = JTF.dom;

/** Parse HTML into a linkedom window with layout shims so isVisible() works like a browser. */
function makeDoc(html, opts = {}) {
  const win = parseHTML(`<!doctype html><html lang="en"><body>${html}</body></html>`);
  const { document, Element } = win;
  if (!globalThis.NodeFilter)
    globalThis.NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };
  if (!globalThis.CSS) globalThis.CSS = { escape: (s) => String(s).replace(/([^\w-])/g, '\\$1') };
  if (!win.CSS) win.CSS = globalThis.CSS;
  win.scrollX = 0;
  win.scrollY = 0;
  win.innerWidth = 1280;
  win.innerHeight = 900;
  win.location = { hostname: opts.host || 'example.com' };
  const styleCalls = new Map();
  const rectCalls = new Map();
  win.getComputedStyle = (el) => {
    styleCalls.set(el, (styleCalls.get(el) || 0) + 1);
    const hidden = el.hidden || (el.getAttribute && /display:\s*none/i.test(el.getAttribute('style') || ''));
    return {
      display: hidden ? 'none' : 'block',
      visibility:
        el.getAttribute && /visibility:\s*hidden/i.test(el.getAttribute('style') || '') ? 'hidden' : 'visible',
      opacity: el.getAttribute && /opacity:\s*0\b/i.test(el.getAttribute('style') || '') ? '0' : '1',
      clip: 'auto',
      clipPath: 'none',
      overflow: 'visible',
    };
  };
  const origRect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () {
    rectCalls.set(this, (rectCalls.get(this) || 0) + 1);
    if (this.hidden || (this.getAttribute && /display:\s*none/i.test(this.getAttribute('style') || '')))
      return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    return { left: 10, top: 10, right: 210, bottom: 40, width: 200, height: 30 };
  };
  return {
    win,
    document,
    styleCalls,
    rectCalls,
    restore() {
      Element.prototype.getBoundingClientRect = origRect;
    },
  };
}

test('dom.collect: per-scan memoization avoids repeated style/rect/label queries and discards cache after return', () => {
  const rows = [];
  for (let i = 0; i < 40; i++) {
    if (i % 10 === 0) rows.push(`<h2>Section ${i / 10 + 1}</h2><p>Instructions for section ${i / 10 + 1}.</p>`);
    rows.push(
      `<div class="row"><label for="f-${i}">Field ${i}</label><input id="f-${i}" name="field_${i}" type="text"></div>`,
    );
  }
  const { document, styleCalls, rectCalls, restore } = makeDoc(`<form>${rows.join('')}</form>`);
  try {
    let labelQueries = 0;
    const origQsa = document.querySelectorAll.bind(document);
    document.querySelectorAll = (sel) => {
      if (String(sel).includes('label[for=')) labelQueries++;
      return origQsa(sel);
    };
    const fields = dom.collect(document);
    assert.equal(fields.length, 40);
    assert.equal(labelQueries, 0, 'pre-indexed <label for> avoids per-control label[for=] queries');
    // Every element should have getComputedStyle and getBoundingClientRect called at most once during the scan.
    const maxStyle = Math.max(0, ...styleCalls.values());
    const maxRect = Math.max(0, ...rectCalls.values());
    assert.equal(maxStyle, 1, `expected <= 1 getComputedStyle per element, got ${maxStyle}`);
    assert.equal(maxRect, 1, `expected <= 1 getBoundingClientRect per element, got ${maxRect}`);

    // Cache is discarded after collect(): DOM mutations show up immediately on the next collect().
    const added = document.createElement('div');
    added.innerHTML = '<label for="f-new">Extra</label><input id="f-new" type="text">';
    document.querySelector('form').appendChild(added);
    const second = dom.collect(document);
    assert.equal(second.length, 41);
  } finally {
    restore();
  }
});

test('Contract 3: autocompleteTokens parsing and hasInteractiveControls()', () => {
  const { document, restore } = makeDoc(`
    <form>
      <label for="a1">Billing street</label>
      <input id="a1" type="text" autocomplete="billing address-line1">
      <label for="plain">Plain</label>
      <input id="plain" type="text">
    </form>
  `);
  try {
    assert.equal(dom.hasInteractiveControls(document), true);
    const fields = dom.collect(document);
    assert.equal(fields.length, 2);
    assert.equal(fields[0].desc.autocomplete, 'billing address-line1');
    assert.deepEqual(fields[0].desc.autocompleteTokens, ['billing', 'address-line1']);
    assert.deepEqual(fields[1].desc.autocompleteTokens, []);

    const empty = parseHTML('<!doctype html><html><body><div>No controls here</div></body></html>');
    assert.equal(dom.hasInteractiveControls(empty.document), false);
    assert.equal(dom.hasInteractiveControls(null), false);
    assert.equal(dom.hasInteractiveControls({}), false);
  } finally {
    restore();
  }
});

test('Mailchimp about:blank / torn-down frame hardening: never throws on missing documentElement, body, or util', () => {
  assert.deepEqual(dom.collect(null), []);
  assert.deepEqual(dom.collect({}), []);
  assert.deepEqual(dom.collect({ documentElement: null }), []);
  const { document, restore } = makeDoc('<form><label for="x">Email</label><input id="x" type="email"></form>');
  const savedUtil = JTF.util;
  try {
    JTF.util = undefined;
    const fields = dom.collect(document);
    assert.equal(fields.length, 1);
    assert.equal(fields[0].desc.signals.label, 'Email');
  } finally {
    JTF.util = savedUtil;
    restore();
  }
});

test('LBG f24/f25 companion input collapse and navigationContainer gear exclusion', () => {
  const { document, restore } = makeDoc(`
    <header>
      <div data-automation-id="navigationContainer">
        <div data-automation-id="utilityButtonBar">
          <button aria-haspopup="listbox" id="settingsSelectorButton" data-automation-id="utilityMenuButton">Settings</button>
        </div>
      </div>
    </header>
    <main>
      <fieldset>
        <legend>
          <div>
            <p>Lloyds Banking Group is committed to valuing diversity around your ethnicity/disability/sexuality.</p>
            <p>What is your age (in years) as at today?*</p>
          </div>
        </legend>
        <div>
          <div>
            <button aria-haspopup="listbox" type="button" name="q_age" id="primaryQuestionnaire--age"></button>
            <input type="text" class="css-77hcv">
          </div>
        </div>
      </fieldset>
    </main>
  `);
  try {
    const fields = dom.collect(document);
    assert.equal(fields.length, 1, 'companion backing input and header gear button are excluded');
    assert.equal(fields[0].kind, 'combo');
    assert.equal(fields[0].desc.signals.question, 'What is your age (in years) as at today?');
  } finally {
    restore();
  }
});

test('Google Forms listbox & role=list checkboxes, Tally key badges, Rippling generic aria-label & weak aria-labelledby', () => {
  const { document, restore } = makeDoc(`
    <form>
      <div class="gf-dd">
        <span id="gf-q1">Preferred office</span>
        <div role="listbox" tabindex="0" aria-labelledby="gf-q1" aria-expanded="false">
          <div role="option" aria-selected="true">Choose</div>
        </div>
      </div>
      <div class="gf-cb">
        <div id="gf-q2" role="heading">Which topics interest you?</div>
        <div role="list" aria-labelledby="gf-q2">
          <div role="checkbox" tabindex="0" aria-checked="false" aria-label="ML">ML</div>
          <div role="checkbox" tabindex="0" aria-checked="false" aria-label="Systems">Systems</div>
        </div>
      </div>
      <div class="tally-block">
        <h3>Do you know the company goal?</h3>
        <div class="tally-radios">
          <div><span>A</span><input type="radio" name="t1" id="t1a" value="yes"><label for="t1a">Yes</label></div>
          <div><span>B</span><input type="radio" name="t1" id="t1b" value="no"><label for="t1b">No</label></div>
        </div>
      </div>
      <div class="rippling-q">
        <div class="q-label">Do you require sponsorship?</div>
        <div id="field-67" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-label="Select" tabindex="0"></div>
      </div>
      <div class="weak-labelledby">
        <span id="weak-lbl">Select One</span>
        <label for="real-sel">Country of residence</label>
        <select id="real-sel" aria-labelledby="weak-lbl"><option value="">Select One</option><option>UK</option></select>
      </div>
    </form>
  `);
  try {
    const fields = dom.collect(document);
    const byKind = (k) => fields.filter((f) => f.kind === k);
    const gfCombo = byKind('combo').find((f) => f.el.getAttribute('role') === 'listbox');
    assert.ok(gfCombo, 'Google Forms [role="listbox"][tabindex="0"] collected as combo');
    assert.equal(gfCombo.desc.signals.label, 'Preferred office');

    const gfChecks = byKind('checkboxes')[0];
    assert.ok(gfChecks, 'Google Forms [role="list"] checkboxes grouped');
    assert.equal(gfChecks.members.length, 2);
    assert.equal(gfChecks.desc.signals.question, 'Which topics interest you?');

    const tallyRadio = byKind('radio')[0];
    assert.equal(tallyRadio.desc.signals.question, 'Do you know the company goal?');

    const ripCombo = byKind('combo').find((f) => f.el.id === 'field-67');
    assert.ok(ripCombo);
    assert.equal(ripCombo.desc.signals.aria, '');
    assert.equal(ripCombo.desc.signals.nearby, 'Do you require sponsorship?');

    const weakSel = byKind('select')[0];
    assert.equal(weakSel.desc.signals.label, 'Country of residence');
  } finally {
    restore();
  }
});

test('UI chrome exclusion, readonly datepicker vs readonly display text, Jobvite shims, JazzHR Yes/No, table headers, and intl-tel-input', () => {
  const { document, restore } = makeDoc(`
    <header>
      <nav aria-label="Page tools"><input type="checkbox" id="nav-tools"><label for="nav-tools">Tools</label></nav>
      <form><input type="text" name="search" placeholder="Search For Products"></form>
    </header>
    <main>
      <form>
        <div><label for="pw">Password</label><input id="pw" type="password"><input type="checkbox" id="sp"><label for="sp">Show passwords</label></div>
        <div class="flatpickr-wrapper"><label for="dp">Start date</label><input id="dp" class="flatpickr-input" type="text" readonly></div>
        <div><label for="ro-link">Link to This Job</label><input id="ro-link" type="text" readonly value="https://example.com/job"></div>
        <div class="jv-group">
          <div>Do you need visa sponsorship?</div>
          <i role="radio" aria-selected="false" tabindex="0"></i><input type="radio" name="visa" id="v1" value="Yes"><label for="v1">Yes</label>
          <i role="radio" aria-selected="false" tabindex="0"></i><input type="radio" name="visa" id="v2" value="No"><label for="v2">No</label>
        </div>
        <div class="jazz-yn">
          <div>Are you willing to work on-site?</div>
          <label><input type="checkbox" name="q_yes"> Yes</label>
          <label><input type="checkbox" name="q_no"> No</label>
        </div>
        <div class="iti">
          <button type="button" class="iti__selected-country" aria-expanded="false" aria-label="Change country for phone number, currently selected United States (+1)">+1</button>
          <input type="tel" name="phone" aria-label="Phone number">
        </div>
        <table>
          <thead><tr><th></th><th>Never</th><th>Often</th></tr></thead>
          <tbody>
            <tr><th>How often do you travel?</th><td><input type="radio" name="travel" value="never"></td><td><input type="radio" name="travel" value="often"></td></tr>
          </tbody>
        </table>
      </form>
    </main>
    <footer>
      <fieldset><legend>Select a display theme</legend><label><input type="radio" name="theme" value="dark">Dark</label></fieldset>
    </footer>
  `);
  try {
    const fields = dom.collect(document);
    const ids = fields.map((f) => f.el.id || f.el.name || f.el.className);
    assert.ok(!ids.includes('nav-tools'), 'nav checkbox excluded');
    assert.ok(!ids.includes('search'), 'header search excluded');
    assert.ok(!ids.includes('sp'), 'Show passwords toggle excluded');
    assert.ok(!ids.includes('ro-link'), 'genuinely readonly text box excluded');
    assert.ok(!ids.includes('theme'), 'footer theme switcher excluded');

    assert.ok(
      fields.some((f) => f.el.id === 'dp'),
      'readonly flatpickr datepicker kept',
    );
    const radios = fields.filter((f) => f.kind === 'radio');
    assert.equal(radios.length, 2, 'Jobvite ghost <i role="radio"> shims filtered; only visa + travel remain');
    const visa = radios.find((f) => f.el.name === 'visa');
    assert.equal(visa.desc.signals.question, 'Do you need visa sponsorship?');
    const travel = radios.find((f) => f.el.name === 'travel');
    assert.equal(travel.desc.signals.question, 'How often do you travel?');
    assert.deepEqual(
      travel.desc.options.map((o) => o.text),
      ['Never', 'Often'],
    );

    const jazzYn = fields.find((f) => f.kind === 'checkboxes');
    assert.ok(jazzYn, 'JazzHR Yes/No checkbox pair grouped');
    assert.equal(jazzYn.desc.signals.question, 'Are you willing to work on-site?');

    const itiBtn = fields.find((f) => f.el.className === 'iti__selected-country');
    assert.ok(itiBtn, 'intl-tel-input country button collected');
    assert.equal(itiBtn.kind, 'combo');
    assert.equal(itiBtn.desc.signals.aria, 'Change country for phone number');
  } finally {
    restore();
  }
});

test('Shadow DOM traversal helpers, roleless location autocomplete, and Rippling radio stem extraction', () => {
  const { document, restore } = makeDoc(`
    <form>
      <section>
        <h2>Contact details</h2>
        <div>
          <label for="wc-email">Email address</label>
          <my-input id="wc-email"></my-input>
        </div>
      </section>
      <div>
        <label for="loc-input">Location</label>
        <input id="loc-input" name="_systemfield_location_label" type="text" autocomplete="off">
      </div>
      <div class="rip-block">
        <div class="rip-stem">Are you legally authorized to work in the United States?</div>
        <div class="rip-opts">
          <div class="rip-row"><input type="radio" name="rip_auth" value="yes"><span>Yes</span></div>
          <div class="rip-row"><input type="radio" name="rip_auth" value="no"><span>No</span></div>
        </div>
      </div>
    </form>
  `);
  try {
    // Attach a mock open shadowRoot (linkedom lacks native attachShadow, so simulate host/getRootNode/shadowRoot).
    const host = document.getElementById('wc-email');
    const shadowDoc = parseHTML(
      '<!doctype html><html><body><div class="inner"><input type="email" name="email"></div></body></html>',
    ).document;
    const shadowRoot = shadowDoc.body;
    const innerInput = shadowRoot.querySelector('input');
    innerInput.getBoundingClientRect = () => ({ left: 10, top: 10, right: 200, bottom: 40, width: 190, height: 30 });
    Object.defineProperty(innerInput, 'isConnected', { value: true, configurable: true });
    Object.defineProperty(innerInput, 'ownerDocument', { value: document, configurable: true });
    innerInput.getRootNode = () => shadowRoot;
    const innerDiv = shadowRoot.querySelector('.inner');
    Object.defineProperty(innerDiv, 'ownerDocument', { value: document, configurable: true });
    innerDiv.getRootNode = () => shadowRoot;
    Object.defineProperty(innerDiv, 'parentElement', { value: null, configurable: true });
    Object.defineProperty(innerDiv, 'parentNode', { value: shadowRoot, configurable: true });
    Object.defineProperty(shadowRoot, 'host', { value: host, configurable: true });
    Object.defineProperty(shadowRoot, 'ownerDocument', { value: document, configurable: true });
    Object.defineProperty(host, 'shadowRoot', { value: shadowRoot, configurable: true });

    assert.equal(dom.parentOf(innerDiv), host);
    assert.equal(dom.closestAcross(innerInput, 'form'), document.querySelector('form'));
    assert.equal(dom.containsAcross(document.querySelector('section'), innerInput), true);
    assert.ok(dom.queryAllDeep(document, 'input').includes(innerInput));

    const fields = dom.collect(document);
    const shadowField = fields.find((f) => f.el === innerInput);
    assert.ok(shadowField, 'shadow-DOM input collected');
    assert.equal(shadowField.desc.signals.label, 'Email address', 'inherits light-DOM <label for> on shadow host');
    assert.equal(shadowField.desc.signals.section, 'Contact details', 'inherits light-DOM section heading');

    const locField = fields.find((f) => f.el.id === 'loc-input');
    assert.ok(locField);
    assert.equal(locField.kind, 'combobox', 'roleless _systemfield_location_label classified as combobox');

    const ripRadio = fields.find((f) => f.kind === 'radio' && f.el.name === 'rip_auth');
    assert.ok(ripRadio);
    assert.equal(
      ripRadio.desc.signals.question,
      'Are you legally authorized to work in the United States?',
      'Rippling non-label option spans do not shadow the question stem',
    );
  } finally {
    restore();
  }
});

test('Phase 3 regression: desc.formIndex across multiple forms and Google Forms role=list with inline Other text input', () => {
  const { document, restore } = makeDoc(`
    <form id="login">
      <label for="u0">Username</label><input id="u0" name="acct" type="text">
      <label for="p0">Password</label><input id="p0" name="pw" type="password" autocomplete="current-password">
    </form>
    <form id="signup">
      <label for="u1">Username</label><input id="u1" name="acct" type="text">
      <label for="p1">Password</label><input id="p1" name="pw" type="password" autocomplete="new-password">
    </form>
    <div class="orphan"><label for="out">Notes</label><input id="out" type="text"></div>
    <form id="gforms">
      <div role="listitem">
        <div role="heading" id="gf-h1">What has been your experience with Fairlearn? *</div>
        <div role="list">
          <div><div role="checkbox" id="i22" tabindex="0" aria-checked="false" aria-label="Nothing yet, just interested!"></div><span>Nothing yet, just interested!</span></div>
          <div><div role="checkbox" id="i25" tabindex="0" aria-checked="false" aria-label="Used it in my work"></div><span>Used it in my work</span></div>
          <div><div role="checkbox" id="i49" tabindex="0" aria-checked="false" aria-label="Other"></div><span>Other:</span><input id="gf-other" type="text" aria-label="Other response"></div>
        </div>
      </div>
    </form>
  `);
  try {
    const fields = dom.collect(document);
    const byId = (id) => fields.find((f) => f.el.id === id);
    assert.equal(byId('u0').desc.formIndex, 0);
    assert.equal(byId('p0').desc.formIndex, 0);
    assert.equal(byId('u1').desc.formIndex, 1);
    assert.equal(byId('p1').desc.formIndex, 1);
    assert.equal(byId('out').desc.formIndex, null, 'control outside any <form> gets formIndex: null');
    assert.equal(byId('gf-other').desc.formIndex, 2);

    const gfGroup = fields.find((f) => f.kind === 'checkboxes');
    assert.ok(gfGroup, 'Google Forms [role="list"] checkboxes stay grouped even with inline Other text input');
    assert.equal(gfGroup.members.length, 3);
    assert.equal(gfGroup.desc.signals.question, 'What has been your experience with Fairlearn?');
    assert.equal(gfGroup.desc.formIndex, 2);
    assert.ok(byId('gf-other'), 'inline Other response text input still collected separately');
  } finally {
    restore();
  }
});

test('dry run: generic prompts give way to captions, and ordinary search boxes stay out', () => {
  const { document, restore } = makeDoc(`
    <header><input type="search" role="combobox" aria-autocomplete="list" aria-label="City"></header>
    <div role="search"><input type="search" role="combobox" aria-controls="places"></div>
    <input type="search" aria-label="Name"><input type="search" role="combobox" aria-label="City">
    <form>
      <div><strong>First name</strong><input aria-label="Your answer"></div>
      <div><strong>Surname</strong><input aria-label="Type here"></div>
      <div><label for="a">Email</label><input id="a" aria-labelledby="prompt"><span id="prompt">Enter text</span></div>
      <div><input data-placeholder="LinkedIn URL"></div>
      <div><span>Phone</span><input aria-label="Preferred first name"></div>
      <div><label for="b">City</label><input id="b" type="search" role="combobox" aria-controls="places"></div>
      <ul id="places" role="listbox"></ul>
    </form>`);
  try {
    const ds = dom.collect(document).map((f) => f.desc);
    assert.deepEqual(ds.map(JTF.matcher.questionText), [
      'First name',
      'Surname',
      'Email',
      'LinkedIn URL',
      'Preferred first name',
      'City',
    ]);
    assert.equal(ds.at(-1).kind, 'combobox');
  } finally {
    restore();
  }
});

test('dry run: shared ARIA questions are separate from option names, including wrapped role radios', () => {
  const { document, restore } = makeDoc(`
    <form>
      <span id="q">Will you require sponsorship? *</span>
      <div>
        <input type="radio" name="q1" aria-labelledby="q yes"><span id="yes">Yes</span>
        <input type="radio" name="q1" aria-labelledby="no q"><span id="no">No</span>
      </div>
      <fieldset aria-label="Are you willing to relocate?">
        <div><button type="button" role="radio" aria-checked="false">No</button></div>
        <div><button type="button" role="radio" aria-checked="false">Yes</button></div>
      </fieldset>
    </form>`);
  try {
    const fields = dom.collect(document);
    assert.deepEqual(
      fields.map(({ desc }) => [desc.signals.question, ...desc.options.map((o) => o.text)]),
      [
        ['Will you require sponsorship?', 'Yes', 'No'],
        ['Are you willing to relocate?', 'No', 'Yes'],
      ],
    );
    assert.ok(dom.isRequired(fields[0]));
    const p = JTF.fields.createProfile();
    Object.assign(p.job, { sponsorship: 'No', relocate: 'Yes' });
    const plan = JTF.decide.page(
      fields.map((f) => f.desc),
      p,
    );
    assert.deepEqual(
      plan.map((row) => row.picked),
      [[1], [1]],
    );
  } finally {
    restore();
  }
});

test('dry run: blank and reused checkbox names stay within their question, including nested groups', () => {
  const { document, restore } = makeDoc(`
    <form>
      <input type="checkbox" name="flags" style="display:none" checked>
      <fieldset><legend>Screening</legend>
        <div role="group" aria-label="Work authorisation">
          <label><input type="checkbox" name="flags">Yes</label>
          <label><input type="checkbox" name="flags">No</label>
        </div>
        <div role="group" aria-label="Sponsorship">
          <label><input type="checkbox" name="flags">No</label>
          <label><input type="checkbox" name="flags">Yes</label>
        </div>
      </fieldset>
      <fieldset><legend>Offices</legend>
        <label><input type="checkbox" name="">London</label>
        <label><input type="checkbox">Paris</label>
      </fieldset>
      <div role="group" aria-label="Preferences">
        <label><input type="checkbox" name="privacy">I agree to the privacy policy</label>
        <label><input type="checkbox" name="alerts">Send me job alerts</label>
      </div>
      <input type="checkbox" id="custom" style="display:none"><label for="custom">I currently work here</label>
    </form>`);
  try {
    const fields = dom.collect(document);
    assert.deepEqual(
      fields.map((f) => f.kind),
      ['checkboxes', 'checkboxes', 'checkboxes', 'checkbox', 'checkbox', 'checkbox'],
    );
    assert.deepEqual(
      fields.slice(0, 3).map(({ desc }) => [desc.signals.question, ...desc.options.map((o) => o.text)]),
      [
        ['Work authorisation', 'Yes', 'No'],
        ['Sponsorship', 'No', 'Yes'],
        ['Offices', 'London', 'Paris'],
      ],
    );
    assert.equal(fields.at(-1).el.id, 'custom');
    const members = fields.flatMap((f) => f.members);
    assert.equal(members.length, new Set(members).size, 'every control belongs to one field');
  } finally {
    restore();
  }
});

test('disabled answers stay in their groups without becoming fill targets', () => {
  const { document, restore } = makeDoc(`
    <form>
      <fieldset><legend>Are you authorized to work in the US?</legend>
        <label><input type="checkbox" disabled>Yes</label>
        <label><input type="checkbox">No</label>
      </fieldset>
      <fieldset aria-label="Will you require sponsorship?">
        <button role="radio" aria-checked="false" aria-disabled="true">No</button>
        <button role="radio" aria-checked="false">Yes</button>
      </fieldset>
      <label><input type="checkbox" disabled>Inactive</label>
    </form>`);
  try {
    const fields = dom.collect(document);
    assert.deepEqual(
      fields.map((f) => f.kind),
      ['checkboxes', 'radio'],
    );
    for (const f of fields) {
      assert.deepEqual(
        f.desc.options.map((o) => o.disabled),
        [true, false],
      );
      assert.equal(f.el, f.members[1]);
    }
    const p = JTF.fields.createProfile();
    const run = () =>
      JTF.decide.page(
        fields.map((f) => f.desc),
        p,
      );
    Object.assign(p.job, { authorized: 'Yes', sponsorship: 'No' });
    assert.deepEqual(
      run().map((r) => r.action),
      ['nomatch', 'nomatch'],
    );
    Object.assign(p.job, { authorized: 'No', sponsorship: 'Yes' });
    assert.deepEqual(
      run().map((r) => r.picked),
      [[1], [1]],
    );
  } finally {
    restore();
  }
});

test('separate radio pairs inside a section and a checklist next to a single checkbox stay distinct', () => {
  const { document, restore } = makeDoc(`
    <form>
      <fieldset><legend>Screening</legend>
        <div><b>Do you require sponsorship?</b><button role="radio" aria-checked="false">No</button><button role="radio" aria-checked="false">Yes</button></div>
        <div><b>Are you willing to relocate?</b><button role="radio" aria-checked="false">No</button><button role="radio" aria-checked="false">Yes</button></div>
      </fieldset>
      <div role="group" aria-label="Office preferences">
        <label><input type="checkbox" name="offices[]">London</label>
        <label><input type="checkbox" name="offices[]">Paris</label>
        <label><input type="checkbox" name="other">Something else</label>
      </div>
      <fieldset><legend>Do you own a car?</legend>
        <input type="checkbox" style="display:none" name="route">
        <label aria-disabled="true"><input type="checkbox" name="car">No</label>
        <label><input type="checkbox" name="car">Yes</label>
      </fieldset>
    </form>`);
  try {
    const fields = dom.collect(document);
    assert.deepEqual(
      fields.map((f) => f.members.length),
      [2, 2, 2, 1, 2],
    );
    const members = fields.flatMap((f) => f.members);
    assert.equal(members.length, new Set(members).size);
    assert.equal(fields[0].desc.signals.question, 'Do you require sponsorship?');
    assert.equal(fields[1].desc.signals.question, 'Are you willing to relocate?');
    assert.equal(fields[4].desc.signals.question, 'Do you own a car?');
    assert.equal(fields[4].desc.options[0].disabled, true);
    const p = JTF.fields.createProfile();
    Object.assign(p.job, { sponsorship: 'No', relocate: 'Yes' });
    const rows = JTF.decide.page(
      fields.map((f) => f.desc),
      p,
      { consents: true },
    );
    assert.deepEqual(
      rows.slice(0, 2).map((r) => r.picked),
      [[0], [1]],
    );
    assert.notEqual(rows[4].action, 'fill');
  } finally {
    restore();
  }
});

/** What collect() makes of a page: its fields' questions, and every other control's id with why it is none. */
function scan(html) {
  const { win, document, restore } = makeDoc(html);
  // What is inside a hidden box is hidden with it, as in a browser.
  win.Element.prototype.checkVisibility = function () {
    return !this.closest('[hidden]');
  };
  try {
    const rest = [];
    const fields = dom.collect(document, { rest });
    return { fields, rest, why: Object.fromEntries(rest.map((r) => [r.el.id, r.why])) };
  } finally {
    delete win.Element.prototype.checkVisibility;
    restore();
  }
}

test('honeypots: a box whose label is an order to leave it, or named a trap, is never a field, however it shows', () => {
  const box = (label, name = 'x') => scan(`<form><label for="b">${label}</label><input id="b" name="${name}"></form>`);
  for (const label of [
    'Leave this field blank',
    'Please leave this field blank',
    'Leave this empty',
    'If you are human, leave this field blank.',
    'If you are a real person, please don’t fill this in',
    'This field is for validation purposes and should be left unchanged.',
    'Do not fill this in',
    'Don’t fill this out if you’re human:',
    'Enter website. This input is for robots only, do not enter if you’re human.',
    'Please do not fill in this field',
  ])
    assert.equal(box(label).why.b, 'trap', label);
  for (const name of ['honeypot', 'honey-pot', 'bot-field', 'form[bot_trap]', 'spam-field'])
    assert.equal(box('Website', name).why.b, 'trap', name);
  // Questions that only sound like one.
  for (const [label, name] of [
    ['Middle name (leave blank if you have none)', 'middle'],
    ['Dates of any leave you have booked', 'leave'],
    ['Home phone', 'hp_phone'],
    ['Have you built robots only for fun, or for work too?', 'robots'],
    ['What would you do if a field were left blank in the data?', 'q1'],
    ['Are you a human being who loves markets?', 'q2'],
    ['How many bots have you deployed?', 'bots_built'],
  ])
    assert.equal(box(label, name).fields.length, 1, label);
});

test('hidden follow-ups: the field that shows them says which answer does, as `reveals`', () => {
  const radios = (extra = '') =>
    `<fieldset><legend>Do you need a visa?</legend>
      <input type="radio" id="y" name="visa" value="y" ${extra}><label for="y">Yes</label>
      <input type="radio" id="n" name="visa" value="n"><label for="n">No</label></fieldset>`;
  const more = '<label for="m">Which visa?</label><input id="m"><label for="d">Until when?</label><input id="d">';
  const reveals = (html) => scan(`<form>${html}</form>`).fields[0].desc.reveals;
  assert.deepEqual(reveals(`${radios('aria-controls="more"')}<div id="more" hidden>${more}</div>`), [
    { answer: 'Yes', count: 2 },
  ]);
  assert.deepEqual(reveals(`${radios('data-target="#more"')}<div id="more" hidden>${more}</div>`), [
    { answer: 'Yes', count: 2 },
  ]);
  assert.deepEqual(
    reveals(`${radios()}<div hidden data-depends-on="visa" data-depends-value="n">${more}</div>`),
    [{ answer: 'No', count: 2 }],
    'by the value the page waits for',
  );
  assert.deepEqual(
    reveals(
      `${radios()}<div hidden><label for="m">If yes, please give details</label><textarea id="m"></textarea></div>`,
    ),
    [{ answer: 'Yes', count: 1 }],
    'by its own words, straight after the question',
  );
  assert.equal(reveals(`${radios()}<div hidden>${more}</div>`), undefined, 'nothing says so: nothing is claimed');
  // Switched off as well, so the form doesn't send it: it waits on the same answer.
  assert.deepEqual(
    reveals(
      `${radios('aria-controls="more"')}<div id="more" hidden><label for="m">Which?</label><input id="m" disabled></div>`,
    ),
    [{ answer: 'Yes', count: 1 }],
  );
});

test('a control that is no field says why', () => {
  const { why, fields } = scan(`
    <nav><input id="find" name="q" placeholder="Search"></nav>
    <form>
      <label for="a">Name</label><input id="a">
      <label for="off">Staff number</label><input id="off" disabled>
      <label for="ro">Job reference</label><input id="ro" readonly value="1">
      <label for="gone">Later</label><input id="gone" hidden>
      <label for="t">Best time to call</label><input id="t" type="time">
      <div inert><label for="i">Behind</label><input id="i"></div>
    </form>`);
  assert.equal(fields.length, 1);
  assert.deepEqual(why, { find: 'chrome', off: 'disabled', ro: 'readonly', gone: 'hidden', t: 'none', i: 'inert' });
});

test('an upload whose own label names the document keeps it, over a numbered section’s legend (Pinpoint)', () => {
  const upload = (legend, label) =>
    scan(
      `<form><fieldset><legend>${legend}</legend><label for="cv">${label}</label><input id="cv" type="file"></fieldset></form>`,
    ).fields[0].desc;
  const question = (d) => JTF.matcher.questionText(d);
  assert.equal(question(upload('2. Profile', 'Attach Résumé / CV')), 'Attach Résumé / CV');
  assert.equal(question(upload('Cover letter', 'Attach')), 'Cover letter');
  assert.equal(question(upload('Résumé', 'Attach CV or cover letter')), 'Résumé', 'a legend that names it too');
});
