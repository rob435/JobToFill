// End-to-end: multi-pass autonomous convergence, cross-frame payment reveal, passive edit detection,
// upgraded Learn + Save Learned, Jump to next required, Amex 4-6-5 split card boxes, non-job accountFlow
// non-submit safety, and checkout autoAdvance hard block.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE, RESUME_PDF, checked, frameWith, launch, selectedText, typeInto, value } from './harness.mjs';

let h;

before(async () => {
  h = await launch();
  await h.setProfile(PROFILE);
});

after(() => h.close());

async function setBilling(billing) {
  await h.bg(async (b) => {
    const { profile } = await globalThis.JTF.store.getActive();
    if (b === null) delete profile.billing;
    else profile.billing = b;
    await globalThis.JTF.store.saveProfile(profile);
  }, billing);
}

test('multi-pass cascade: country -> AJAX state -> cascading city combobox + same-as-shipping reveal', async () => {
  await setBilling({
    sameAsShipping: false,
    line1: '99 Billing Ave',
    city: 'Oakland',
    state: 'California',
    postalCode: '94607',
    country: 'United States',
  });
  const page = await h.open('convergence.html?mode=cascade');
  try {
    const r = await h.fill(page);
    assert.equal(r.error, undefined, r.error);
    assert.equal(await selectedText(page, '#country'), 'United States', 'Pass 0 filled country');
    assert.equal(await selectedText(page, '#state'), 'California', 'Round 1 filled AJAX-populated state');
    assert.equal(await value(page, '#city'), 'San Francisco', 'Round 2 filled cascading city combobox');
    assert.equal(await checked(page, '#same-as-shipping'), false, 'same-as-shipping unticked for separate billing');
    assert.equal(await page.$eval('#billing-section', (el) => el.hidden), false, 'separate billing section revealed');
    assert.ok((await value(page, '#billing-line1')).length > 0, 'revealed billing street filled');
    assert.ok((await value(page, '#billing-city')).length > 0, 'revealed billing city filled');
    assert.ok((await value(page, '#billing-postal')).length > 0, 'revealed billing postal filled');
  } finally {
    await setBilling(null);
    await page.close();
  }
});

test('cross-frame payment reveal fills hidden card iframe in one click, uses cardId & billingPostalCode, blocks checkout autoAdvance and history', async () => {
  await h.bg(async () => {
    await globalThis.JTF.passwords.update((d) => {
      d.cards = [
        {
          id: 'visa-1',
          label: 'Primary Visa',
          name: 'Ada Lovelace',
          number: '4242424242424242',
          expMonth: '08',
          expYear: '2029',
          cvc: '321',
          billingPostalCode: '10001',
        },
        {
          id: 'mc-2',
          label: 'Backup MC',
          name: 'Ada Byron',
          number: '5555555555554444',
          expMonth: '11',
          expYear: '2030',
          cvc: '987',
          billingPostalCode: '94607',
        },
      ];
    });
    await globalThis.JTF.store.clearHistory();
  });
  await h.setSettings({ autoAdvance: true });
  const page = await h.open('convergence.html?mode=checkout');
  try {
    const cardFrame = await frameWith(page, 'mode=card-frame', '#cc-num');
    // Card iframe starts hidden before Country triggers reveal; fill with explicit cardId = 'mc-2'.
    const r = await h.handler('jtf:fill', page, { cardId: 'mc-2' });
    assert.equal(r.error, undefined, r.error);
    assert.equal(r.formKind, 'checkout');
    assert.equal(await value(page, '#co-email'), 'ada@example.com');
    assert.equal(await selectedText(page, '#co-country'), 'United States');
    assert.equal(await page.$eval('#card-wrap', (el) => el.style.display), 'block', 'cascade revealed payment wrapper');
    assert.equal(await value(cardFrame, '#cc-name'), 'Ada Byron', 'selected cardId cardholder');
    assert.equal((await value(cardFrame, '#cc-num')).replace(/\s+/g, ''), '5555555555554444', 'selected cardId PAN');
    assert.equal(await value(cardFrame, '#cc-cvc'), '987', 'selected cardId CVC');
    assert.equal(await value(cardFrame, '#cc-zip'), '94607', 'card billingPostalCode applied inside payment iframe');
    // Checkout safety invariants: autoAdvance NEVER clicks continue/pay, and checkout is NOT logged to job history.
    assert.deepEqual(
      await page.evaluate(() => window.__clicked),
      [],
      'checkout buttons never clicked even with autoAdvance enabled',
    );
    assert.equal(await page.evaluate(() => window.__submitted), false, 'checkout never submitted');
    const history = await h.bg(() => globalThis.JTF.store.getHistory());
    assert.equal(history.length, 0, 'checkout fill not logged to Application History');
  } finally {
    await h.setSettings({ autoAdvance: false });
    await h.bg(() => globalThis.JTF.passwords.update((d) => (d.cards = [])));
    await page.close();
  }
});

test('Amex 4-6-5 split card boxes fill across maxlength 4, 6 and 5 inputs', async () => {
  await h.bg(() =>
    globalThis.JTF.passwords.update((d) => {
      d.cards = [
        {
          id: 'amex-1',
          label: 'Amex',
          name: 'Ada Lovelace',
          number: '378282246310005',
          expMonth: '05',
          expYear: '2029',
          cvc: '8431',
        },
      ];
    }),
  );
  const page = await h.open('convergence.html?mode=amex-split');
  try {
    const r = await h.fill(page);
    assert.equal(r.error, undefined, r.error);
    assert.equal(await value(page, '#cc-p1'), '3782');
    assert.equal(await value(page, '#cc-p2'), '822463');
    assert.equal(await value(page, '#cc-p3'), '10005');
    assert.equal(await value(page, '#amex-cvc'), '8431');
    assert.equal(await page.evaluate(() => window.__submitted), false);
  } finally {
    await h.bg(() => globalThis.JTF.passwords.update((d) => (d.cards = [])));
    await page.close();
  }
});

test('passive edit detection, upgraded Learn buckets, saveLearned persistence, and jumpNextRequired cycling', async () => {
  const original = await h.profile();
  const page = await h.open('convergence.html?mode=learn-required');
  try {
    const r = await h.fill(page);
    assert.equal(r.error, undefined, r.error);
    assert.equal(r.emptyRequiredCount, 2, 'reports 2 unfilled required fields');
    assert.equal(r.pendingEditsCount, 0, 'programmatic fill does not count as manual edit');

    // Manual user edits after fill: update city, fill blank twitter, add short custom answer, add long essay,
    // plus type into sensitive fields (password, OTP, card number) which Learn MUST exclude.
    await typeInto(page, '#city', 'Oakland');
    await typeInto(page, '#twitter', 'https://x.com/ada');
    await typeInto(page, '#fav-editor', 'Neovim');
    await typeInto(
      page,
      '#why-acme',
      'I have followed Acme’s engineering blog for years and want to contribute to the distributed storage team because reliability and clarity matter deeply to me across every layer of the stack.',
    );
    await typeInto(page, '#secret-pw', 'SuperSecret#999');
    await typeInto(page, '#secret-otp', '482910');
    await typeInto(page, '#secret-cc', '4242424242424242');

    // Passive edit count surfaced via step-state (sensitive inputs never counted).
    const st = await h.handler('jtf:step-state', page);
    assert.equal(st.emptyRequiredCount, 2);
    assert.equal(st.pendingEditsCount, 4, 'only non-sensitive manual edits counted');

    // Upgraded Learn separates profileFill, profileUpdate, customAnswers, and skips sensitive inputs.
    const learned = await h.handler('jtf:learn', page);
    assert.ok(learned.skippedSensitive >= 2, `skippedSensitive=${learned.skippedSensitive}`);
    const fillTwitter = learned.profileFill.find((x) => x.path === 'links.twitter');
    assert.ok(fillTwitter, JSON.stringify(learned.profileFill));
    assert.equal(fillTwitter.value, 'https://x.com/ada');
    assert.equal(fillTwitter.checked, true);

    const updCity = learned.profileUpdate.find((x) => x.path === 'address.city');
    assert.ok(updCity, JSON.stringify(learned.profileUpdate));
    assert.equal(updCity.currentValue, 'San Francisco');
    assert.equal(updCity.value, 'Oakland');
    assert.equal(updCity.checked, false, 'profile updates default unchecked');
    assert.equal(updCity.edited, true);

    const shortCustom = learned.customAnswers.find((x) => /favourite code editor/i.test(x.question));
    assert.ok(shortCustom, JSON.stringify(learned.customAnswers));
    assert.equal(shortCustom.suggestedScope, 'any');
    assert.equal(shortCustom.checked, true);

    const longEssay = learned.customAnswers.find((x) => /why do you want to join acme/i.test(x.question));
    assert.ok(longEssay, JSON.stringify(learned.customAnswers));
    assert.equal(longEssay.suggestedScope, 'host', 'long essay defaults to host scope');
    assert.equal(longEssay.checked, false, 'long essay defaults unchecked');

    // Verify ZERO sensitive fields leaked into any Learn bucket.
    const serialized = JSON.stringify(learned.items);
    assert.doesNotMatch(serialized, /SuperSecret#999|(?<!\d)482910(?!\d)|4242424242424242/);

    // Persist selected items via jtf:save-learned.
    const saved = await h.handler('jtf:save-learned', page, {
      profilePatches: { 'links.twitter': 'https://x.com/ada' },
      customAnswers: [{ question: shortCustom.question, answer: shortCustom.value, scope: 'any' }],
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.saved, 2);
    const updatedProfile = await h.profile();
    assert.equal(updatedProfile.links.twitter, 'https://x.com/ada');
    assert.ok(
      updatedProfile.customAnswers.some((a) => /favourite code editor/i.test(a.question) && a.answer === 'Neovim'),
      'saved custom answer persisted to profile',
    );

    // Jump to next required scrolls and focuses #req-1, then cycles to #req-2.
    const j1 = await h.handler('jtf:jump-next-required', page);
    assert.equal(j1.ok, true);
    assert.equal(j1.remaining, 2);
    assert.match(j1.label, /Emergency contact/i);
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'req-1');

    const j2 = await h.handler('jtf:jump-next-required', page);
    assert.equal(j2.ok, true);
    assert.equal(j2.remaining, 2);
    assert.match(j2.label, /Dietary requirements/i);
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'req-2');
  } finally {
    await h.setProfile({ links: original.links, customAnswers: original.customAnswers });
    await page.close();
  }
});

test('P0 non-job accountFlow safety: fills everyday non-job signup and login without clicking submit', async () => {
  await h.bg(() =>
    globalThis.JTF.passwords.update((d) => {
      d.defaultPassword = 'DefaultPass!2026#';
      d.credentials = [{ id: 'wc', host: 'localhost', username: 'ada@example.com', password: 'SavedPassword!99' }];
    }),
  );
  await h.setSettings({ accountFlow: true, passwordStrategy: 'default' });

  for (const mode of ['nonjob-signup', 'nonjob-login']) {
    const page = await h.open(`convergence.html?mode=${mode}`);
    try {
      const r = await h.handler('jtf:fill', page);
      assert.equal(r.error, undefined, r.error);
      assert.equal(r.formKind, 'account');
      assert.equal(await value(page, '#acct-email'), 'ada@example.com');
      const pw = await value(page, '#acct-pw');
      assert.ok(pw.length >= 8, `${mode}: password filled`);
      if (mode === 'nonjob-signup') {
        assert.equal(await value(page, '#acct-pw2'), pw, 'confirm password mirrors primary password verbatim');
      }
      assert.equal(r.account, null, `${mode}: accountFlow stays dormant on non-job site`);
      assert.deepEqual(
        await page.evaluate(() => window.__clicked),
        [],
        `${mode}: submit button never clicked on non-job site`,
      );
      assert.equal(await page.evaluate(() => window.__submitted), false, `${mode}: non-job form never submitted`);
    } finally {
      await page.close();
    }
  }
  await h.bg(() =>
    globalThis.JTF.passwords.update((d) => {
      d.defaultPassword = '';
      d.credentials = [];
    }),
  );
});

test('unchanged nomatch combobox is not retried across convergence rounds when no parent cascade fired', async () => {
  const page = await h.open('convergence.html?mode=nomatch-combo');
  try {
    const r = await h.fill(page);
    assert.equal(r.error, undefined, r.error);
    assert.equal(await value(page, '#first'), 'Ada');
    assert.equal(await selectedText(page, '#source'), 'LinkedIn');
    const opens = await page.evaluate(() => window.__comboOpens);
    assert.ok(opens <= 2, `expected unchanged nomatch combobox to open at most 1-2 times, got ${opens}`);
  } finally {
    await page.close();
  }
});

test('native file inputs run before uploadTriggers so decoy upload buttons are skipped when native upload succeeds', async () => {
  const profileId = await h.bg(async () => (await globalThis.JTF.store.getActive()).profile.id);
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
  const page = await h.open('convergence.html?mode=upload-order');
  try {
    const r = await h.fill(page);
    assert.equal(r.error, undefined, r.error);
    assert.equal(
      await page.$eval('#resume-file', (el) => (el.files && el.files[0] && el.files[0].name) || ''),
      'Ada_Lovelace_CV.pdf',
      'native file input attached the resume',
    );
    assert.equal(
      await page.evaluate(() => window.__decoyClicked),
      false,
      'decoy upload trigger never clicked once native file input succeeded',
    );
    assert.equal(r.failed, 0, JSON.stringify(r));
    assert.ok(
      !(r.notes || []).some((n) => /Couldn’t put your/i.test(n)),
      `unexpected upload failure toast: ${JSON.stringify(r.notes)}`,
    );
  } finally {
    await h.bg((id) => globalThis.JTF.store.removeDoc(id, 'resume'), profileId);
    await page.close();
  }
});

test('OpenCart slow XHR Region/State cascade: pre-populated UK select replaced after 550ms XHR gets US state filled', async () => {
  const page = await h.open('convergence.html?mode=opencart-xhr');
  try {
    const r = await h.fill(page);
    assert.equal(r.error, undefined, r.error);
    assert.equal(await selectedText(page, '#shipping_country_id'), 'United States');
    assert.equal(
      await selectedText(page, '#shipping_zone_id'),
      'California',
      'state select retried after 550ms XHR replaced UK counties with US states',
    );
    assert.equal(await value(page, '#shipping_city'), 'San Francisco');
    assert.deepEqual(r.unmatched, [], JSON.stringify(r));
    assert.equal(r.failed, 0, JSON.stringify(r));
  } finally {
    await page.close();
  }
});

test('respects user-unticked billing.sameAsShipping checkbox without re-ticking it or collapsing billing fields', async () => {
  await setBilling(null);
  const page = await h.open('convergence.html?mode=shopify-billing-untick');
  try {
    // User explicitly unticks "Use shipping address as billing address" to open separate billing fields.
    await page.click('#same-as-shipping');
    assert.equal(await checked(page, '#same-as-shipping'), false);
    assert.equal(await page.$eval('#billing-section', (el) => el.hidden), false);

    const r = await h.fill(page);
    assert.equal(r.error, undefined, r.error);
    assert.equal(await value(page, '#ship-email'), 'ada@example.com');
    assert.equal(
      await checked(page, '#same-as-shipping'),
      false,
      'user-unticked same-as-shipping checkbox stays unticked',
    );
    assert.equal(
      await page.$eval('#billing-section', (el) => el.hidden),
      false,
      'billing section opened by user stays visible',
    );
  } finally {
    await page.close();
  }
});
