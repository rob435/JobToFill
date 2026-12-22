// End-to-end tests for real-world DOM & widget fixes (Shopify, Recruitee, Rippling, Workable, Paylocity,
// Google Forms, Tally, LBG, JazzHR, Jobvite, intl-tel-input, Shadow DOM, Flatpickr) plus Contracts 2 & 3 and speed.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE, RESUME_PDF, checked, launch, selectedText, text, value } from './harness.mjs';

let h;

const TEST_PROFILE = {
  ...PROFILE,
  customAnswers: [
    ...PROFILE.customAnswers,
    { id: 'c4', question: 'which topics interest you', answer: 'ML' },
    { id: 'c5', question: 'do you know the company goal', answer: 'Yes' },
  ],
};

before(async () => {
  h = await launch();
  const profileId = await h.setProfile(TEST_PROFILE);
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

const openMenusCount = (page) =>
  page.evaluate(() => {
    const expanded = document.querySelectorAll('[aria-expanded="true"]').length;
    const visibleLists = Array.from(document.querySelectorAll('[role="listbox"]')).filter((lb) => {
      if (lb.tabIndex >= 0 && lb.localName !== 'ul' && lb.localName !== 'ol') return false;
      const r = lb.getBoundingClientRect();
      return !lb.hidden && r.width > 0 && r.height > 0;
    }).length;
    return { expanded, visibleLists };
  });

test('Checkout widgets: Shopify State index-shift, PCI pattern="", lazy <select>, street autocomplete, Contract 3, speed', async () => {
  const page = await h.open('checkout-widgets.html');
  const tabId = await h.tabId(page);

  // Contract 3 checks before fill (ensure content scripts are injected first).
  const c3 = await h.bg(async (id) => {
    await globalThis.JTFBackground.ensureInjected(id);
    const [res] = await globalThis.JTF.api.scripting.executeScript({
      target: { tabId: id },
      func: () => {
        const has = globalThis.JTF.dom.hasInteractiveControls(document);
        const fields = globalThis.JTF.dom.collect(document);
        const first = fields.find((f) => f.el.id === 'co-first');
        const addr = fields.find((f) => f.el.id === 'billing-address1');
        const ids = fields.map((f) => f.el.id || f.el.name);
        return {
          has,
          firstTokens: first ? first.desc.autocompleteTokens : null,
          firstFormIndex: first ? first.desc.formIndex : undefined,
          addrTokens: addr ? addr.desc.autocompleteTokens : null,
          hasSearch: ids.includes('site-search'),
          hasNavTools: ids.includes('nav-tools'),
          hasTheme: ids.includes('display_theme'),
        };
      },
    });
    return res.result;
  }, tabId);
  assert.equal(c3.has, true);
  assert.deepEqual(c3.firstTokens, ['shipping', 'given-name']);
  assert.equal(c3.firstFormIndex, 1, 'checkout form is document.forms[1] (after header search form[0])');
  assert.deepEqual(c3.addrTokens, ['shipping', 'address-line1']);
  assert.equal(c3.hasSearch, false, 'header product search excluded');
  assert.equal(c3.hasNavTools, false, 'nav Tools checkbox excluded');
  assert.equal(c3.hasTheme, false, 'footer display theme radio excluded');

  const t0 = Date.now();
  const r = await h.fill(page);
  const elapsed = Date.now() - t0;

  assert.equal(r.error, undefined);
  assert.equal(await value(page, '#co-email'), 'ada@example.com');
  assert.equal(await value(page, '#co-country'), 'US');
  assert.equal(await value(page, '#co-first'), 'Ada');
  assert.equal(await value(page, '#co-last'), 'Lovelace');
  assert.equal(await value(page, '#co-apt'), 'Apt 5');
  assert.equal(await value(page, '#co-city'), 'San Francisco');
  assert.equal(await value(page, '#co-zip'), '94105');

  // P0 Shopify State index-shift: placeholder removed on change, MUST stay CA (California), never CO (Colorado)!
  assert.equal(await value(page, '#zone'), 'CA', 'zone stays CA after index-0 placeholder removal');
  assert.equal(await selectedText(page, '#zone'), 'California');

  // Verify explicit fill.repair() also matches by value/text (not stale index) when zone snaps back.
  const repairRes = await h.bg(async (id) => {
    const [res] = await globalThis.JTF.api.scripting.executeScript({
      target: { tabId: id },
      func: async () => {
        const sel = document.getElementById('zone');
        const fields = globalThis.JTF.dom.collect(document);
        const zoneField = fields.find((f) => f.el === sel);
        // Simulate a stale check captured before index-0 placeholder removal (idx: 5 used to be CA, now idx 5 is CO!).
        const staleCheck = { idx: 5, value: 'CA', text: 'California', said: '' };
        sel.selectedIndex = 0; // snap back to Alabama
        const v = globalThis.JTF.fill.verify(zoneField, staleCheck);
        await globalThis.JTF.fill.repair(zoneField, { kind: 'text', text: 'CA' }, staleCheck);
        return {
          initiallyOk: !!v.ok,
          initiallyLost: !!v.lost,
          afterVal: sel.value,
          afterText: sel.options[sel.selectedIndex].text,
        };
      },
    });
    return res.result;
  }, tabId);
  assert.equal(repairRes.initiallyOk, false);
  assert.equal(repairRes.initiallyLost, true);
  assert.equal(repairRes.afterVal, 'CA', 'repair restores CA by value/text, NOT stale idx 5 (CO)');
  assert.equal(repairRes.afterText, 'California');

  // P0 Shopify PCI pattern="" must NOT trigger red check outline or complaints.
  assert.deepEqual(r.check || [], [], 'pattern="" inputs must not be flagged as check/validation failures');

  // P0 Shopify lazy <select>: 0 options initially, populated on focus/mousedown and selected US.
  assert.equal(await value(page, '#phone-country'), 'US');
  assert.equal(await selectedText(page, '#phone-country'), 'United States (+1)');

  // P0 Shopify billing-address1 street autocomplete: exact street preserved, never mutated to "1 Market St Rd".
  assert.equal(await value(page, '#billing-address1'), '1 Market St');

  const st = await page.evaluate(() => window.__checkoutState);
  assert.equal(st.submitted, false, 'Place order submit button must NEVER be clicked');
  assert.equal(st.zonePlaceholderRemoved, true);
  assert.equal(st.lazySelectPopulated, true);
  assert.equal(st.addrSuggestionClicked, false, 'street autocomplete did not click mutating "Rd" suggestion');
  assert.deepEqual(await openMenusCount(page), { expanded: 0, visibleLists: 0 });
  assert.ok(elapsed < 2500, `checkout fill stayed fast (${elapsed}ms)`);

  await page.close();
});

test('Recruitee modal wipe: filling & peeking unknown combobox inside [role="dialog"] never sends Escape', async () => {
  const page = await h.open('widgets-non-ats.html?case=recruitee-modal');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);

  // Also explicitly invoke peekOptions on the unknown combobox inside the modal.
  const peeked = await h.bg(
    async (id) => {
      const [res] = await globalThis.JTF.api.scripting.executeScript({
        target: { tabId: id },
        func: async () => {
          const fields = globalThis.JTF.dom.collect(document);
          const unk = fields.find((f) => f.el.id === 'rec-unknown');
          return globalThis.JTF.fill.peekOptions(unk);
        },
      });
      return res.result;
    },
    await h.tabId(page),
  );
  assert.deepEqual(peeked.options, ['Jezero', 'Gale', 'Hellas']);

  const st = await page.evaluate(() => window.__widgetState);
  assert.equal(st.modalClosedByEscape, false, 'Escape was NEVER sent inside modal');
  assert.equal(await value(page, '#rec-first'), 'Ada');
  assert.equal(await value(page, '#rec-last'), 'Lovelace');
  assert.equal(await value(page, '#rec-email'), 'ada@example.com');
  assert.equal(await text(page, '#rec-country'), 'United States');
  assert.deepEqual(await openMenusCount(page), { expanded: 0, visibleLists: 0 }, 'modal comboboxes closed cleanly');
  await page.close();
});

test('Workable & Rippling: stuck-open menus closed, React #185 prevented, generic aria-label & phone picker fixed', async () => {
  const page = await h.open('widgets-non-ats.html?case=menus-react');
  const r1 = await h.fill(page);
  assert.equal(r1.error, undefined);

  assert.equal(await value(page, '#wk-source'), 'LinkedIn');
  assert.equal(await text(page, '#rip-spon'), 'No');
  assert.equal(await checked(page, '#rip-auth-yes'), true);
  assert.equal(await text(page, '#rip-phone-cc'), 'United States (+1)');
  assert.match(await value(page, '#rip-phone'), /415.*555.*0100/);
  assert.equal(
    await value(page, '#rip-race'),
    'Prefer not to say',
    'searchable EEO combobox matches "Prefer not to say" for "Decline to answer" without filtering it out',
  );

  // Menus that ignore Escape (including unknown combobox opened by secondLook) must be closed!
  assert.deepEqual(await openMenusCount(page), { expanded: 0, visibleLists: 0 }, 'zero stuck-open menus');

  const st1 = await page.evaluate(() => window.__widgetState);
  assert.equal(st1.reactError185, false, 'no synchronous click/event burst on React radio');
  assert.equal(st1.bubbledEnter, false, 'pointerenter/mouseenter never bubble');
  assert.equal(st1.ripAuthClicks, 1, 'radio clicked exactly once');

  // Re-filling must not re-click already-selected controlled React radio.
  await h.fill(page);
  const st2 = await page.evaluate(() => window.__widgetState);
  assert.equal(st2.ripAuthClicks, 1, 'second fill does not re-click already-selected radio');
  assert.deepEqual(await openMenusCount(page), { expanded: 0, visibleLists: 0 });
  await page.close();
});

test('Paylocity: react-tagsinput no duplicate chips, placeholder combobox filled, controlled defaultChecked radio', async () => {
  const page = await h.open('widgets-non-ats.html?case=paylocity');
  const tabId = await h.tabId(page);

  // Before fill: placeholder text "Select a state" MUST NOT fool hasValue() into returning true.
  const preHas = await h.bg(async (id) => {
    await globalThis.JTFBackground.ensureInjected(id);
    const [res] = await globalThis.JTF.api.scripting.executeScript({
      target: { tabId: id },
      func: () => {
        const fields = globalThis.JTF.dom.collect(document);
        const stateField = fields.find((f) => f.el.id === 'pay-state');
        const tagsField = fields.find((f) => f.el.id === 'skills-tag');
        return {
          stateHasValue: globalThis.JTF.fill.hasValue(stateField),
          tagsHasValue: globalThis.JTF.fill.hasValue(tagsField),
        };
      },
    });
    return res.result;
  }, tabId);
  assert.equal(preHas.stateHasValue, false, 'placeholder sibling "Select a state" is not treated as filled');
  assert.equal(preHas.tagsHasValue, false);

  await h.fill(page);

  const st1 = await page.evaluate(() => window.__widgetState);
  assert.deepEqual(st1.tagsAdded, ['Python', 'SQL', 'Mathematics']);
  assert.equal(await text(page, '#pay-state-ph'), 'California');
  assert.equal(await checked(page, '#pay-over18-yes'), true);
  assert.equal(st1.payOver18Clicks, 1);

  // After fill: hasValue() is true for tagsinput (chips present), state combobox, AND defaultChecked React radio.
  const postHas = await h.bg(async (id) => {
    const [res] = await globalThis.JTF.api.scripting.executeScript({
      target: { tabId: id },
      func: () => {
        const fields = globalThis.JTF.dom.collect(document);
        const tagsField = fields.find((f) => f.el.id === 'skills-tag');
        const stateField = fields.find((f) => f.el.id === 'pay-state');
        const radioField = fields.find((f) => f.kind === 'radio');
        return {
          tags: globalThis.JTF.fill.hasValue(tagsField),
          state: globalThis.JTF.fill.hasValue(stateField),
          radio: globalThis.JTF.fill.hasValue(radioField),
          radioDefaultChecked: document.getElementById('pay-over18-yes').defaultChecked,
        };
      },
    });
    return res.result;
  }, tabId);
  assert.equal(postHas.tags, true, 'react-tagsinput with chips reports hasValue() === true');
  assert.equal(postHas.state, true);
  assert.equal(postHas.radioDefaultChecked, true);
  assert.equal(postHas.radio, true, 'controlled React radio with defaultChecked === true reports hasValue() === true');

  // Second fill must NOT duplicate chips or re-click the controlled radio!
  await h.fill(page);
  const st2 = await page.evaluate(() => window.__widgetState);
  assert.deepEqual(st2.tagsAdded, ['Python', 'SQL', 'Mathematics'], 'second fill produces zero duplicate tags');
  assert.equal(st2.payOver18Clicks, 1, 'second fill does not re-click controlled defaultChecked radio');
  await page.close();
});

test('Google Forms, Tally, LBG f24/f25, JazzHR upload trap & Yes/No, Jobvite shims, intl-tel-input, table matrix', async () => {
  const page = await h.open('widgets-non-ats.html?case=forms-ats');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);

  // Google Forms [role="listbox"][tabindex="0"] & [role="list"] checkboxes
  assert.equal(await text(page, '#gf-listbox .gf-current'), 'Yes');
  assert.equal(await page.$eval('#gf-listbox', (el) => el.getAttribute('aria-expanded')), 'false');
  assert.equal(await page.$eval('#gf-cb-ml', (el) => el.getAttribute('aria-checked')), 'true');
  assert.equal(await page.$eval('#gf-cb-sys', (el) => el.getAttribute('aria-checked')), 'false');

  // Tally radio with A/B key badges
  assert.equal(await checked(page, '#t-yes'), true);

  // LBG f24/f25 button + companion input + excluded Workday navigationContainer gear
  assert.equal(await text(page, '#lbg-btn'), 'Yes');
  assert.equal(await value(page, '#lbg-companion'), 'Yes');

  // JazzHR/Breezy file upload succeeded WITHOUT clicking paste/Indeed/LinkedIn traps
  const fileName = await page.$eval('#resume-file', (el) => (el.files[0] ? el.files[0].name : ''));
  assert.equal(fileName, 'Ada_Lovelace_CV.pdf');

  // Jobvite ghost <i role="radio"> shims ignored; real radio selected
  assert.equal(await checked(page, '#jv-yes'), true);

  // JazzHR ungrouped Yes/No checkboxes
  assert.equal(await checked(page, '#jazz-yes'), true);
  assert.equal(await checked(page, '#jazz-no'), false);

  // intl-tel-input country button & phone input
  assert.equal(await text(page, '#iti-btn'), '+1');
  assert.match(await value(page, '#iti-phone'), /415.*555.*0100/);

  // Matrix table <th> question & column options
  assert.equal(await checked(page, '#mat-no'), true);

  // "Show passwords" UI chrome excluded
  assert.equal(await checked(page, '#show-pw'), false);

  const st = await page.evaluate(() => window.__widgetState);
  assert.equal(st.settingsClicks, 0, 'Workday navigationContainer gear button never clicked');
  assert.deepEqual(
    st.trapClicks,
    { attach: 0, paste: 0, indeed: 0, linkedin: 0, import: 0 },
    'secondary attach/paste/Indeed/LinkedIn/import upload traps never clicked when native file input exists',
  );
  assert.equal(st.shimClicks, 0, 'Jobvite ghost <i role="radio"> shims never clicked');
  assert.deepEqual(await openMenusCount(page), { expanded: 0, visibleLists: 0 });
  await page.close();
});

test('Shadow DOM, readonly Flatpickr datepicker, genuinely readonly text, and roleless location autocomplete', async () => {
  const page = await h.open('widgets-non-ats.html?case=shadow-calendar');
  const r = await h.fill(page);
  assert.equal(r.error, undefined);

  const shadowVals = await page.evaluate(() => {
    const emailHost = document.getElementById('sh-email');
    const comboHost = document.getElementById('sh-gender');
    const emailVal = emailHost.shadowRoot.querySelector('input').value;
    const comboBtn = comboHost.shadowRoot.querySelector('.btn');
    const comboList = comboHost.shadowRoot.querySelector('ul');
    return {
      emailVal,
      genderText: comboBtn.textContent.trim(),
      genderOpen: !comboList.hidden,
    };
  });
  assert.equal(shadowVals.emailVal, 'ada@example.com', 'shadow-DOM email filled via light-DOM <label for>');
  assert.equal(shadowVals.genderText, 'Female', 'shadow-DOM combobox filled via light-DOM <label for>');
  assert.equal(shadowVals.genderOpen, false, 'shadow-DOM combobox closed after pick');

  // Readonly Flatpickr datepicker picked startDate (2026-11-02) via calendar
  assert.equal(await value(page, '#fp-start'), '2026-11-02');
  assert.equal(
    await page.$eval('#fp-cal', (el) => el.classList.contains('open')),
    false,
    'Flatpickr calendar closed after pick',
  );

  // Genuinely readonly text untouched
  assert.equal(await value(page, '#ro-url'), 'https://example.com/job/123');

  // Roleless async Places location autocomplete (450ms, no spinner) picked San Francisco, CA, USA (not Cebu)
  assert.equal(await value(page, '#ashby-loc'), 'San Francisco, CA, USA');
  assert.equal(await page.$eval('#ashby-loc', (el) => el.dataset.picked), '1');

  // Paylocity ATS Address Line 1 combobox (autocomplete="off", 400ms async) picked suggestion cleanly
  assert.equal(await value(page, '#public-site-address-address-1'), '1 Market St');
  assert.equal(await page.$eval('#public-site-address-address-1', (el) => el.dataset.picked), '1');
  await page.close();
});

test('Widget speed upgrades & Contract 2 APIs (openAndRead, highlightBatch, scrollAndFlash, snapshot/restore)', async () => {
  const page = await h.open('widgets-non-ats.html?case=speed-contracts');
  const tabId = await h.tabId(page);

  const t0 = Date.now();
  const r = await h.fill(page);
  const elapsed = Date.now() - t0;

  assert.equal(r.error, undefined);
  assert.equal(await text(page, '#sp-country'), 'United States');
  assert.equal(await text(page, '#sp-gender'), 'Female');
  assert.equal(await text(page, '#sp-source'), 'LinkedIn');
  assert.equal(await text(page, '#sp-auth'), 'Yes');
  assert.equal(await text(page, '#sp-degree'), 'Bachelor of Science');
  assert.equal(await text(page, '#sp-async'), 'LinkedIn', 'spinner-aware waitForOptions waited 450ms and picked');
  assert.deepEqual(await openMenusCount(page), { expanded: 0, visibleLists: 0 });
  // 5 click-only comboboxes (adaptive pageOpenerHint + MutationObserver) + 1 450ms async spinner: well under 3.5s.
  assert.ok(elapsed < 3500, `6 comboboxes incl. 450ms spinner completed within budget (${elapsed}ms)`);

  // Contract 2: openAndRead opens ONCE, reads options, picks while open, and closes cleanly.
  const opensBefore = await page.evaluate(() => window.__widgetState.openReadOpens);
  const openReadRes = await h.bg(async (id) => {
    const [res] = await globalThis.JTF.api.scripting.executeScript({
      target: { tabId: id },
      func: async () => {
        const fields = globalThis.JTF.dom.collect(document);
        const probe = fields.find((f) => f.el.id === 'sp-openread');
        const handle = await globalThis.JTF.fill.openAndRead(probe);
        const open = handle.open;
        const opts = handle.options.map((o) => ({ text: o.text, hasEl: !!o.el }));
        const multi = handle.multi;
        const picked = await handle.pick(handle.options[1]);
        await handle.close();
        const expandedAfter = probe.el.getAttribute('aria-expanded');
        return { open, opts, multi, picked, expandedAfter };
      },
    });
    return res.result;
  }, tabId);
  assert.equal(openReadRes.open, true);
  assert.deepEqual(openReadRes.opts, [
    { text: 'Alpha', hasEl: true },
    { text: 'Beta', hasEl: true },
    { text: 'Gamma', hasEl: true },
  ]);
  assert.equal(openReadRes.multi, false);
  assert.equal(openReadRes.picked, true);
  assert.equal(openReadRes.expandedAfter, 'false');

  const st = await page.evaluate(() => window.__widgetState);
  assert.equal(st.openReadValue, 'Beta');
  assert.equal(st.openReadOpens - opensBefore, 1, 'openAndRead + pick opened the menu ONLY ONCE');

  // Contract 2: highlightBatch sets and clears data-jtf-hl="1" in a single rAF.
  const hlRes = await h.bg(async (id) => {
    const [res] = await globalThis.JTF.api.scripting.executeScript({
      target: { tabId: id },
      func: async () => {
        const els = [document.getElementById('sp-country'), document.getElementById('sp-gender')];
        globalThis.JTF.fill.highlightBatch(els, true);
        await new Promise((res2) => requestAnimationFrame(() => requestAnimationFrame(res2)));
        const onAttrs = els.map((e) => e.getAttribute('data-jtf-hl'));
        globalThis.JTF.fill.highlightBatch(els, false);
        await new Promise((res2) => requestAnimationFrame(() => requestAnimationFrame(res2)));
        const offAttrs = els.map((e) => e.getAttribute('data-jtf-hl'));
        return { onAttrs, offAttrs };
      },
    });
    return res.result;
  }, tabId);
  assert.deepEqual(hlRes.onAttrs, ['1', '1']);
  assert.deepEqual(hlRes.offAttrs, [null, null]);

  // Contract 2: scrollAndFlash scrolls off-screen required field into view, and snapshot/restore round-trip.
  const scrollRes = await h.bg(async (id) => {
    const [res] = await globalThis.JTF.api.scripting.executeScript({
      target: { tabId: id },
      func: async () => {
        const bottom = document.getElementById('sp-bottom');
        const beforeY = window.scrollY;
        globalThis.JTF.fill.scrollAndFlash(bottom);
        await new Promise((res2) => setTimeout(res2, 250));
        const afterY = window.scrollY;
        const snap = globalThis.JTF.fill.snapshot({ el: bottom, kind: 'text' });
        bottom.value = 'changed';
        globalThis.JTF.fill.restore(snap);
        return { beforeY, afterY, restoredVal: bottom.value };
      },
    });
    return res.result;
  }, tabId);
  assert.equal(scrollRes.beforeY, 0);
  assert.ok(scrollRes.afterY > 400, `scrollAndFlash scrolled down (${scrollRes.afterY}px)`);
  assert.equal(scrollRes.restoredVal, '');

  await page.close();
});

test('intl-tel-input’s “Change country” (SMBC) is the number’s code, chosen once, and the number goes in once without it', async () => {
  const page = await h.open('iti-dialog.html');
  await h.setProfile({
    ...TEST_PROFILE,
    contact: { ...TEST_PROFILE.contact, phoneCountryCode: '+44', phone: '07386 526574' },
    address: { ...TEST_PROFILE.address, country: 'United Kingdom' },
  });
  const r = await h.fill(page);
  assert.equal(r.error, undefined);
  const s = JSON.parse(await text(page, '#state'));
  assert.equal(s.country, 'gb');
  assert.equal(s.opened, 1, 'its list opened once');
  assert.equal(s.took.length, 1, `the number written once, not ${s.took.join(' then ')}`);
  assert.doesNotMatch(s.took[0], /^\+/);
  assert.equal(s.submitted, 0);
  await page.close();
});
