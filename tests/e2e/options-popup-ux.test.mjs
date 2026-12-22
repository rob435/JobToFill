// End-to-end, Chromium only: new Options controls (everyday identity, collapsible billing, saved-answers
// filter/chips/scope/mode/learned badge, card billing postcode, opt-in aiQuestionnaires) and context-aware Popup UX
// (context pill, checkout card picker, Job tools disclosure, Learn badge & grouped Learn sheet, jump-to-next-required).
import { test as base, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { isFirefox, launch, until } from './harness.mjs';

const test = (name, fn) => base(name, { skip: isFirefox && 'uses Playwright page APIs' }, fn);

let h;
const errors = [];

before(async () => {
  if (!isFirefox) h = await launch();
});

after(async () => {
  if (h) await h.close();
});

async function openExt(rel) {
  const page = await h.context.newPage();
  page.on('pageerror', (e) => errors.push(`${rel}: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${rel}: ${m.text()}`);
  });
  await page.goto(h.extUrl(rel));
  return page;
}

const activeProfile = () => h.bg(async () => (await globalThis.JTF.store.getActive()).profile);

test('options #personal: everyday identity fields, delivery instructions and collapsible billing address persist', async () => {
  const page = await openExt('options/options.html#personal');
  await page.waitForSelector('input[name="personal.username"]');

  // Billing address starts collapsed with "Billing address is the same as shipping" ticked by default.
  assert.equal(await page.isChecked('input[name="billing.sameAsShipping"]'), true);
  assert.equal(await page.isVisible('#billing-fields'), false);
  assert.equal(await page.getAttribute('input[name="billing.sameAsShipping"]', 'aria-expanded'), 'false');

  // Everyday identity & delivery fields.
  await page.fill('input[name="personal.username"]', 'ada_lovelace');
  await page.fill('input[name="personal.displayName"]', 'Ada');
  await page.fill('input[name="personal.organization"]', 'Analytical Engines Ltd');
  await page.fill('input[name="address.deliveryInstructions"]', 'Leave with reception');

  // Unticking reveals billing fields.
  await page.uncheck('input[name="billing.sameAsShipping"]');
  assert.equal(await page.isVisible('#billing-fields'), true);
  assert.equal(await page.getAttribute('input[name="billing.sameAsShipping"]', 'aria-expanded'), 'true');
  await page.fill('input[name="billing.firstName"]', 'Augusta');
  await page.fill('input[name="billing.lastName"]', 'King');
  await page.fill('input[name="billing.organization"]', 'Lovelace Estates');
  await page.fill('input[name="billing.line1"]', '12 St James’s Square');
  await page.fill('input[name="billing.line2"]', 'Flat 2');
  await page.fill('input[name="billing.city"]', 'London');
  await page.fill('input[name="billing.state"]', 'Greater London');
  await page.fill('input[name="billing.postalCode"]', 'SW1Y 4RB');
  await page.fill('input[name="billing.country"]', 'United Kingdom');
  await page.fill('input[name="billing.phone"]', '020 7946 0192');

  await page.waitForSelector('#save-state.saved');
  const p = await activeProfile();
  assert.equal(p.personal.username, 'ada_lovelace');
  assert.equal(p.personal.displayName, 'Ada');
  assert.equal(p.personal.organization, 'Analytical Engines Ltd');
  assert.equal(p.address.deliveryInstructions, 'Leave with reception');
  assert.equal(p.billing.sameAsShipping, false);
  assert.equal(p.billing.line1, '12 St James’s Square');
  assert.equal(p.billing.postalCode, 'SW1Y 4RB');
  assert.equal(p.billing.phone, '020 7946 0192');

  // Reloading keeps billing expanded and populated.
  await page.reload();
  await page.waitForSelector('input[name="billing.sameAsShipping"]');
  assert.equal(await page.isChecked('input[name="billing.sameAsShipping"]'), false);
  assert.equal(await page.isVisible('#billing-fields'), true);
  assert.equal(await page.inputValue('input[name="billing.postalCode"]'), 'SW1Y 4RB');

  // Re-ticking collapses billing without deleting what was typed.
  await page.check('input[name="billing.sameAsShipping"]');
  assert.equal(await page.isVisible('#billing-fields'), false);
  await until(h.bg, async () => (await globalThis.JTF.store.getActive()).profile.billing.sameAsShipping === true);
  assert.equal((await activeProfile()).billing.line1, '12 St James’s Square');
  assert.deepEqual(errors, []);
  await page.close();
});

test('options #work and #eeo: driving licence, preferred internship length and marital status persist', async () => {
  let page = await openExt('options/options.html#work');
  await page.selectOption('select[name="job.drivingLicence"]', 'Provisional');
  await page.fill('input[name="job.internshipLength"]', '10 weeks');
  await page.waitForSelector('#save-state.saved');
  await page.close();
  page = await openExt('options/options.html#eeo');
  assert.equal(await page.inputValue('select[name="eeo.maritalStatus"]'), '', 'never filled until you choose');
  await page.selectOption('select[name="eeo.maritalStatus"]', 'Single');
  await page.waitForSelector('#save-state.saved');
  const p = await activeProfile();
  assert.deepEqual(
    [p.job.drivingLicence, p.job.internshipLength, p.eeo.maritalStatus],
    ['Provisional', '10 weeks', 'Single'],
  );
  await page.close();
});

test('options #answers: live search filter, template chips, site scope, match mode and Learned badge', async () => {
  await h.bg(async () => {
    const { profile } = await globalThis.JTF.store.getActive();
    profile.customAnswers = [
      {
        id: 'learned-1',
        question: 'Favourite tea',
        answer: 'Earl Grey',
        scope: 'host',
        host: 'forms.office.com',
        matchMode: 'exact',
        source: 'learned',
        updatedAt: '2026-11-29T10:00:00.000Z',
      },
    ];
    await globalThis.JTF.store.saveProfile(profile);
  });

  const page = await openExt('options/options.html#answers');
  await page.waitForSelector('input[name="answers-filter"]');

  // Seeded learned row renders Learned badge, host scope input and exact mode.
  assert.equal(await page.locator('.answer-row .learned-badge').count(), 1);
  assert.equal(await page.inputValue('.answer-row select[name="scope"]'), 'host');
  assert.equal(await page.isVisible('.answer-row input[name="host"]'), true);
  assert.equal(await page.inputValue('.answer-row input[name="host"]'), 'forms.office.com');
  assert.equal(await page.inputValue('.answer-row select[name="matchMode"]'), 'exact');

  // Template chips append ready-to-fill rows and focus the answer box.
  for (const label of ['+ Time zone', '+ Dietary requirements', '+ T-shirt size', '+ Accessibility notes'])
    assert.ok(await page.locator(`.answer-chips button:text-is("${label}")`).count(), label);
  await page.click('.answer-chips button:text-is("+ Time zone")');
  await page.keyboard.type('Europe/London');
  await page.click('.answer-chips button:text-is("+ Dietary requirements")');
  await page.keyboard.type('Vegetarian');

  // Scope and match mode on the Dietary requirements row.
  const dietaryRow = page.locator('.answer-row').nth(2);
  await dietaryRow.locator('select[name="scope"]').selectOption('host');
  await dietaryRow.locator('input[name="host"]').fill('https://docs.google.com/forms/d/abc');
  await dietaryRow.locator('input[name="host"]').press('Tab');
  await dietaryRow.locator('select[name="matchMode"]').selectOption('regex');

  await page.waitForSelector('#save-state.saved');
  await page.waitForTimeout(450);
  const saved = (await activeProfile()).customAnswers;
  assert.equal(saved.length, 3);
  assert.equal(saved[1].question, 'Time zone');
  assert.equal(saved[1].answer, 'Europe/London');
  assert.equal(saved[2].question, 'Dietary requirements');
  assert.equal(saved[2].answer, 'Vegetarian');
  assert.equal(saved[2].scope, 'host');
  assert.equal(saved[2].host, 'docs.google.com');
  assert.equal(saved[2].matchMode, 'regex');

  // Live filter narrows rows without losing focus and shows an empty message when nothing matches.
  await page.fill('input[name="answers-filter"]', 'tea');
  assert.equal(await page.locator('.answer-row').count(), 1);
  assert.equal(await page.evaluate(() => document.activeElement.name), 'answers-filter');
  await page.fill('input[name="answers-filter"]', 'nonexistent-query');
  assert.equal(await page.locator('.answer-row').count(), 0);
  assert.match(await page.textContent('.answers-rows'), /No saved answers match/);
  await page.fill('input[name="answers-filter"]', '');
  assert.equal(await page.locator('.answer-row').count(), 3);

  assert.deepEqual(errors, []);
  await page.close();
});

test('options #passwords: optional billing postcode on saved cards', async () => {
  await h.bg(() => globalThis.JTF.passwords.update((d) => ((d.cards = []), (d.defaultCardId = null))));
  const page = await openExt('options/options.html#passwords');
  await page.waitForSelector('input[name="cardBillingPostalCode"]');

  await page.fill('input[name="cardLabel"]', 'Personal Visa');
  await page.fill('input[name="cardNumber"]', '4242 4242 4242 4242');
  await page.fill('input[name="cardExpMonth"]', '12');
  await page.fill('input[name="cardExpYear"]', '2030');
  await page.fill('input[name="cardBillingPostalCode"]', 'SW1A 1AA');
  await page.click('text=Add card');
  await page.waitForSelector('text=•••• 4242');

  let cards = (await h.bg(() => globalThis.JTF.passwords.read())).cards;
  assert.equal(cards.length, 1);
  assert.equal(cards[0].billingPostalCode, 'SW1A 1AA');

  // Inline edit in the saved cards table persists.
  const inlineBox = page.locator('input[aria-label="Billing postcode for card ending 4242"]');
  await inlineBox.fill('EC2R 8AH');
  await inlineBox.press('Tab');
  await until(
    h.bg,
    async () => (await globalThis.JTF.passwords.read()).cards[0].billingPostalCode === 'EC2R 8AH',
    null,
    5000,
  );

  // A card half typed, and the box you are in, stay when a saved card's change draws the section again.
  await page.fill('input[name="cardLabel"]', 'Work Mast');
  await page.evaluate(() => {
    const saved = document.querySelector('input[aria-label="Billing postcode for card ending 4242"]');
    saved.value = 'N1 9GU';
    saved.id = 'drawn-before';
    saved.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction(() => !document.querySelector('#drawn-before'));
  assert.equal(await page.inputValue('input[aria-label="Billing postcode for card ending 4242"]'), 'N1 9GU');
  assert.equal(await page.inputValue('input[name="cardLabel"]'), 'Work Mast');
  assert.equal(await page.evaluate(() => document.activeElement.name), 'cardLabel');

  // Adding a second card without a billing postcode leaves it empty.
  await page.fill('input[name="cardLabel"]', 'Work Mastercard');
  await page.fill('input[name="cardNumber"]', '5555 5555 5555 4444');
  await page.fill('input[name="cardExpMonth"]', '06');
  await page.fill('input[name="cardExpYear"]', '2029');
  await page.click('text=Add card');
  await page.waitForSelector('text=•••• 4444');
  cards = (await h.bg(() => globalThis.JTF.passwords.read())).cards;
  assert.equal(cards.length, 2);
  assert.equal(cards[1].billingPostalCode, '');
  assert.equal(cards[1].label, 'Work Mastercard');
  assert.equal(await page.inputValue('input[name="cardLabel"]'), '', 'the form is empty for the next');
  assert.deepEqual(errors, []);
  await page.close();
});

test('options #letters: aiQuestionnaires opt-in is off by default and persists when toggled', async () => {
  const page = await openExt('options/options.html#letters');
  await page.waitForSelector('input[name="ai-questionnaires"]');

  assert.equal(await page.isChecked('input[name="ai-questionnaires"]'), false, 'off by default');
  assert.notEqual((await h.bg(() => globalThis.JTF.store.getSettings())).aiQuestionnaires, true);
  assert.ok(
    await page.getByText('Also answer unfamiliar questions on general forms and questionnaires').count(),
    'opt-in label shown',
  );
  assert.ok(
    await page.getByText(/Never runs on checkouts, payment pages or sign-in pages/).count(),
    'privacy help text shown',
  );

  await page.check('input[name="ai-questionnaires"]');
  await until(h.bg, async () => (await globalThis.JTF.store.getSettings()).aiQuestionnaires === true);

  await page.reload();
  await page.waitForSelector('input[name="ai-questionnaires"]');
  assert.equal(await page.isChecked('input[name="ai-questionnaires"]'), true);

  // Turning off ai-answers disables ai-questionnaires cleanly.
  await page.uncheck('input[name="ai-answers"]');
  assert.equal(await page.isDisabled('input[name="ai-questionnaires"]'), true);
  await page.check('input[name="ai-answers"]');
  assert.equal(await page.isDisabled('input[name="ai-questionnaires"]'), false);
  await page.uncheck('input[name="ai-questionnaires"]');
  await until(h.bg, async () => (await globalThis.JTF.store.getSettings()).aiQuestionnaires === false);

  assert.deepEqual(errors, []);
  await page.close();
});

test('popup UX: checkout context pill, inline card picker, Job tools disclosure, Learn sheet and jump-to-next-required', async () => {
  const form = await h.open('greenhouse.html');
  const tabId = await h.tabId(form);
  const cards = (await h.bg(() => globalThis.JTF.passwords.read())).cards;
  assert.equal(cards.length, 2, 'two saved cards from earlier test');

  // Register temporary Contract 4 handlers on the background worker to test real popup <-> background round-trips.
  await h.bg(() => {
    const H = globalThis.JTFBackground.handlers;
    globalThis.__uxMock = {
      orig: {
        fill: H['jtf:fill'],
        learn: H['jtf:learn'],
        stepState: H['jtf:step-state'],
        jump: H['jtf:jump-next-required'],
        saveLearned: H['jtf:save-learned'],
      },
      calls: { fill: [], jump: 0, saveLearned: [] },
    };
    H['jtf:step-state'] = () => ({ formKind: 'checkout', pendingEditsCount: 3, emptyRequiredCount: 2 });
    H['jtf:fill'] = (msg) => {
      globalThis.__uxMock.calls.fill.push(msg);
      return {
        filled: 6,
        detected: 8,
        skipped: 0,
        unknown: 0,
        consents: 0,
        ticked: 0,
        missing: [],
        missingTypes: [],
        unmatched: [],
        check: [],
        notes: [],
        undoable: true,
        formKind: 'checkout',
        pendingEditsCount: 3,
        emptyRequiredCount: 2,
      };
    };
    H['jtf:jump-next-required'] = () => {
      globalThis.__uxMock.calls.jump++;
      return { ok: true, label: 'Phone', frameId: 0, remaining: 1 };
    };
    H['jtf:learn'] = () => ({
      profileFill: [{ path: 'personal.username', label: 'Username', value: 'ada_shop' }],
      profileUpdate: [{ path: 'personal.firstName', label: 'First name', oldValue: 'Grace', value: 'Ada' }],
      customAnswers: [
        {
          question: 'T-shirt size',
          answer: 'M',
          host: 'shop.example.com',
          kind: 'text',
          suggestedScope: 'any',
        },
      ],
      skippedSensitive: 2,
    });
    H['jtf:save-learned'] = (msg) => {
      globalThis.__uxMock.calls.saveLearned.push(msg);
      return {
        ok: true,
        saved: (msg.profilePatches || []).length + (msg.customAnswers || []).length,
        profileName: 'My profile',
      };
    };
  });

  try {
    const popup = await openExt(`popup/popup.html?tab=${tabId}`);
    await popup.waitForSelector('#context-pill:not([hidden])');

    // Context pill shows Checkout; Job tools are tucked under disclosure.
    assert.equal(await popup.textContent('#context-pill'), 'Checkout');
    assert.equal(await popup.isVisible('#job-tools-toggle'), true);
    assert.equal(await popup.isVisible('#letter-row'), false);
    await popup.click('#job-tools-toggle');
    assert.equal(await popup.isVisible('#letter-row'), true);
    assert.equal(await popup.getAttribute('#job-tools-toggle', 'aria-expanded'), 'true');
    await popup.click('#job-tools-toggle');
    assert.equal(await popup.isVisible('#letter-row'), false);

    // Inline card selector shows both cards; picking the second card passes its cardId on Fill.
    assert.equal(await popup.isVisible('#card-picker'), true);
    assert.equal(await popup.locator('#card-pills .card-pill').count(), 2);
    const secondPill = popup.locator('#card-pills .card-pill').nth(1);
    assert.match(await secondPill.textContent(), /Work Mastercard •••• 4444/);
    await secondPill.click();
    assert.equal(await secondPill.getAttribute('aria-checked'), 'true');

    await popup.click('#fill');
    await popup.waitForSelector('#jump-required');
    assert.equal(await popup.textContent('#jump-required'), '2 required left — jump to next');
    const fillCalls = await h.bg(() => globalThis.__uxMock.calls.fill);
    assert.equal(fillCalls[0].cardId, cards[1].id);

    // Clicking "2 required left — jump to next" calls jumpNextRequired and updates remaining count.
    await popup.click('#jump-required');
    await popup.waitForFunction(
      () => document.querySelector('#jump-required').textContent === '1 required left — jump to next',
    );
    assert.equal(await h.bg(() => globalThis.__uxMock.calls.jump), 1);

    // Learn badge shows "Learn · 3".
    assert.equal(await popup.isVisible('#learn-badge'), true);
    assert.equal(await popup.textContent('#learn-badge'), 'Learn · 3');

    // Grouped Learn sheet: Add to profile (checked), Update profile (unchecked, old → new), Save as reusable answer.
    await popup.click('#learn');
    await popup.waitForSelector('#learn-list .learn-group-head');
    assert.deepEqual(await popup.locator('#learn-list .learn-group-head').allTextContents(), [
      'Add to profile',
      'Update profile',
      'Save as reusable answer',
    ]);
    assert.equal(await popup.isChecked('#learn-list li[data-bucket="fill"] input[type="checkbox"]'), true);
    assert.equal(await popup.isChecked('#learn-list li[data-bucket="update"] input[type="checkbox"]'), false);
    assert.match(await popup.textContent('#learn-list li[data-bucket="update"] .learn-diff'), /Grace → Ada/);
    assert.equal(await popup.isChecked('#learn-list li[data-bucket="custom"] input[type="checkbox"]'), true);
    assert.match(await popup.textContent('#learn-skipped'), /Skipped 2 sensitive fields/);

    // Toggle custom answer scope to "This site only" and opt in to the profile update.
    const scopeBtn = popup.locator('#learn-list li[data-bucket="custom"] .learn-scope');
    assert.equal(await scopeBtn.textContent(), 'Any site');
    await scopeBtn.click();
    assert.equal(await scopeBtn.textContent(), 'This site only');
    assert.equal(await scopeBtn.getAttribute('aria-pressed'), 'true');
    await popup.check('#learn-list li[data-bucket="update"] input[type="checkbox"]');

    await popup.click('#learn-save');
    await popup.waitForSelector('#learn-empty:has-text("Saved 3 items")');
    assert.equal(await popup.isVisible('#learn-badge'), false, 'badge clears after saving');

    const savedReq = (await h.bg(() => globalThis.__uxMock.calls.saveLearned))[0];
    assert.deepEqual(savedReq.profilePatches, [
      { path: 'personal.username', value: 'ada_shop' },
      { path: 'personal.firstName', value: 'Ada' },
    ]);
    assert.equal(savedReq.customAnswers.length, 1);
    assert.equal(savedReq.customAnswers[0].question, 'T-shirt size');
    assert.equal(savedReq.customAnswers[0].scope, 'host');
    assert.equal(savedReq.customAnswers[0].host, 'shop.example.com');
    assert.equal(savedReq.customAnswers[0].source, 'learned');

    await popup.close();

    // Verify other formKind labels (account, questionnaire, general, job).
    for (const [kind, label, tucked] of [
      ['account', 'Sign-in', true],
      ['questionnaire', 'Questionnaire', true],
      ['general', 'Form', true],
      ['job', 'Job application', false],
    ]) {
      await h.bg((k) => {
        globalThis.JTFBackground.handlers['jtf:step-state'] = () => ({
          formKind: k,
          pendingEditsCount: 0,
          emptyRequiredCount: 0,
        });
      }, kind);
      const p2 = await openExt(`popup/popup.html?tab=${tabId}`);
      await p2.waitForSelector('#context-pill:not([hidden])');
      assert.equal(await p2.textContent('#context-pill'), label, kind);
      assert.equal(await p2.isVisible('#card-picker'), false, `${kind}: no card picker`);
      assert.equal(await p2.isVisible('#job-tools-toggle'), tucked, `${kind}: job tools toggle`);
      assert.equal(await p2.isVisible('#letter-row'), !tucked, `${kind}: letter row visibility`);
      await p2.close();
    }
  } finally {
    await h.bg(() => {
      const H = globalThis.JTFBackground.handlers;
      const orig = globalThis.__uxMock.orig;
      H['jtf:fill'] = orig.fill;
      H['jtf:learn'] = orig.learn;
      if (orig.stepState) H['jtf:step-state'] = orig.stepState;
      else delete H['jtf:step-state'];
      if (orig.jump) H['jtf:jump-next-required'] = orig.jump;
      else delete H['jtf:jump-next-required'];
      if (orig.saveLearned) H['jtf:save-learned'] = orig.saveLearned;
      else delete H['jtf:save-learned'];
      delete globalThis.__uxMock;
    });
    await form.close();
  }
  assert.deepEqual(errors, []);
});

test('popup Learn fallback saves host-scoped learned answers cleanly without saveLearned background handler', async () => {
  const form = await h.open('greenhouse.html');
  const tabId = await h.tabId(form);
  await form.fill('#q_why', 'Fast deterministic form filling.');
  // Temporarily hide jtf:save-learned (when present on the merged tree) so this genuinely exercises the local fallback.
  await h.bg(() => {
    const H = globalThis.JTFBackground.handlers;
    globalThis.__savedSaveLearned = H['jtf:save-learned'];
    delete H['jtf:save-learned'];
  });
  const popup = await openExt(`popup/popup.html?tab=${tabId}`);
  try {
    await popup.waitForSelector('#learn');
    await popup.click('#learn');
    await popup.waitForSelector('#learn-list li[data-bucket="custom"]');
    const scopeBtn = popup.locator('#learn-list li[data-bucket="custom"] .learn-scope');
    const initial = await scopeBtn.textContent();
    await scopeBtn.click();
    const toggled = await scopeBtn.textContent();
    assert.equal(toggled, initial === 'This site only' ? 'Any site' : 'This site only', 'scope button toggles cleanly');
    if (toggled !== 'This site only') {
      await scopeBtn.click();
      assert.equal(await scopeBtn.textContent(), 'This site only');
    }
    const checkbox = popup.locator('#learn-list li[data-bucket="custom"] input[type="checkbox"]');
    if (!(await checkbox.isChecked())) await checkbox.check();
    await popup.click('#learn-save');
    await popup.waitForSelector('#learn-empty:has-text("Saved")');

    const p = await activeProfile();
    const learned = p.customAnswers.find((a) => a.answer === 'Fast deterministic form filling.');
    assert.ok(learned, 'saved via fallback');
    assert.equal(learned.scope, 'host');
    assert.ok(learned.host, 'captured tab hostname');
    assert.equal(learned.matchMode, 'smart');
    assert.equal(learned.source, 'learned');
  } finally {
    await h.bg(() => {
      if (globalThis.__savedSaveLearned)
        globalThis.JTFBackground.handlers['jtf:save-learned'] = globalThis.__savedSaveLearned;
      delete globalThis.__savedSaveLearned;
    });
    await Promise.all([form.close(), popup.close()]);
  }
  assert.deepEqual(errors, []);
});
