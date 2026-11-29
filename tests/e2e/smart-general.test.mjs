// End-to-end across the whole extension (rules, page scanning, the fill loop, the background and its safety gates):
// everyday forms that aren't job applications.
//   - A checkout with a separate billing address behind "Billing address is the same as shipping", a card whose
//     security code is labelled only "Security code", and the traps around it (site search, footer newsletter,
//     "Email/Text me with news and offers", quantity, discount code, order notes): filled where it should be, left
//     alone everywhere else, and "Place order" never clicked.
//   - A sign-in "Security code" page: never your card's CVC.
//   - A questionnaire: the rules fill what the profile answers ("Subject" is not your degree subject), and leftover
//     questions go to the AI only when "Also answer unfamiliar questions on general forms" is switched on, with the
//     general-forms prompt, never the job-application one.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PROFILE, checked, launch, selectedText, value } from './harness.mjs';

const CARD = {
  id: 'visa-1',
  label: 'Visa',
  name: 'Ada Lovelace',
  number: '4242424242424242',
  expMonth: '08',
  expYear: '2029',
  cvc: '321',
  billingPostalCode: '',
};

/** An OpenAI-compatible stand-in that records every call and answers the questionnaire's leftovers. */
function mockAi() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const json = JSON.parse(body || '{}');
      const system = (json.messages && json.messages[0] && json.messages[0].content) || '';
      const last = (json.messages.at(-1) || {}).content || '';
      calls.push({ system, last });
      let reply = { ok: true };
      if (/fact-checker/i.test(system)) reply = { unsupported: [] };
      else if (last.includes('QUESTIONS:')) {
        const questions = JSON.parse(last.slice(last.indexOf('QUESTIONS:') + 'QUESTIONS:'.length));
        reply = {
          answers: questions.map((q) => {
            if (/t-shirt/i.test(q.question)) return { id: q.id, answer: 'M', basis: 'guidance' };
            if (/enjoy/i.test(q.question))
              return { id: q.id, answer: 'Learning to centre clay on the wheel.', basis: 'inferred' };
            return { id: q.id, skip: true, reason: 'not in the material' };
          }),
        };
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'mock',
          choices: [{ message: { content: JSON.stringify(reply) }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 10, cost: 0.0001 },
        }),
      );
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, calls })));
}

let h;
let ai;

before(async () => {
  h = await launch();
  ai = await mockAi();
  await h.setProfile(PROFILE);
  await h.bg(async (base) => {
    const { store } = globalThis.JTF;
    await store.saveSettings({ ai: { provider: 'custom', baseUrl: base, model: 'mock' } });
    await store.setAiKey('test-key');
  }, `http://127.0.0.1:${ai.server.address().port}/v1`);
});

after(async () => {
  await h.close();
  ai.server.close();
});

const setCards = (cards) => h.bg((c) => globalThis.JTF.passwords.update((d) => (d.cards = c)), cards);
const setBilling = (billing) =>
  h.bg(async (b) => {
    const { profile } = await globalThis.JTF.store.getActive();
    profile.billing = Object.assign(profile.billing || {}, b);
    await globalThis.JTF.store.saveProfile(profile);
  }, billing);

test('checkout: shipping and separate billing, the saved card, traps left alone, Place order never clicked', async () => {
  await setCards([CARD]);
  await setBilling({
    sameAsShipping: false,
    line1: '99 Billing Ave',
    city: 'Oakland',
    postalCode: '94607',
    country: 'United States',
  });
  await h.bg(() => globalThis.JTF.store.clearHistory());
  const page = await h.open('smart-checkout.html');
  try {
    // As the popup's Fill does (a fill the person started, so the account flow may act on it).
    const r = await h.handler('jtf:fill', page);
    assert.equal(r.error, undefined, r.error);
    assert.equal(r.formKind, 'checkout');

    assert.equal(await value(page, '#email'), 'ada@example.com');
    assert.equal(await value(page, '#ship-first'), 'Ada');
    assert.equal(await value(page, '#ship-last'), 'Lovelace');
    assert.equal(await value(page, '#ship-company'), '', 'a checkout’s company is not your employer');
    assert.equal(await value(page, '#ship-line1'), '1 Market St');
    assert.equal(await value(page, '#ship-city'), 'San Francisco');
    assert.equal(await selectedText(page, '#ship-state'), 'California');
    assert.equal(await value(page, '#ship-zip'), '94105');
    assert.equal(await selectedText(page, '#ship-country'), 'United States');
    assert.ok((await value(page, '#ship-phone')).replace(/\D/g, '').endsWith('4155550100'), 'shipping phone');

    // A separate billing address: the box is unticked and the billing section gets the billing address.
    assert.equal(await checked(page, '#same-as-shipping'), false, 'same-as-shipping unticked for separate billing');
    assert.equal(await page.$eval('#billing-fields', (el) => el.hidden), false, 'billing section revealed');
    assert.equal(await value(page, '#bill-line1'), '99 Billing Ave');
    assert.equal(await value(page, '#bill-city'), 'Oakland');
    assert.equal(await value(page, '#bill-zip'), '94607');

    // The card, including a CVC labelled only "Security code" and a "MM / YY" box.
    assert.equal((await value(page, '#cc-number')).replace(/\D/g, ''), '4242424242424242');
    assert.match(await value(page, '#cc-exp'), /^08\s*\/\s*29$/);
    assert.equal(await value(page, '#cc-cvc'), '321');
    assert.equal(await value(page, '#cc-name'), 'Ada Lovelace');

    // Never touched: marketing, site chrome, and the order's own boxes.
    assert.equal(await checked(page, '#email-offers'), false, '“Email me with news and offers” stays unticked');
    assert.equal(await checked(page, '#sms-offers'), false, '“Text me with news and offers” stays unticked');
    assert.equal(await value(page, '#q'), '', 'site search left empty');
    assert.equal(await value(page, '#newsletter'), '', 'footer newsletter left empty');
    assert.equal(await value(page, '#qty'), '1', 'quantity left as it was');
    assert.equal(await value(page, '#promo'), '', 'discount code left empty');
    assert.equal(await value(page, '#notes'), '', 'order notes left empty');

    // Never submits, and a checkout is no job application.
    assert.deepEqual(await page.evaluate(() => window.__clicked), [], 'no button clicked');
    assert.equal(await page.evaluate(() => window.__submitted), false, 'order never placed');
    assert.equal((await h.bg(() => globalThis.JTF.store.getHistory())).length, 0, 'not in the application log');
    assert.equal(ai.calls.length, 0, 'the AI is never asked on a checkout');
  } finally {
    await setBilling({ sameAsShipping: true, line1: '', city: '', postalCode: '', country: '' });
    await setCards([]);
    await page.close();
  }
});

test('a sign-in “Security code” page never gets the saved card’s CVC', async () => {
  await setCards([CARD]);
  const page = await h.open('smart-verify.html');
  try {
    const r = await h.fill(page);
    assert.equal(r.error, undefined, r.error);
    assert.notEqual(await value(page, '#code'), CARD.cvc, 'card CVC typed into a verification box');
    assert.equal(await page.evaluate(() => window.__submitted), false);
  } finally {
    await setCards([]);
    await page.close();
  }
});

test('questionnaire: rules first; leftovers go to the AI only when switched on, with the general-forms prompt', async () => {
  const fillAndWait = async (page) =>
    h.bg((id) => globalThis.JTFBackground.fillTab(id, { waitAi: true }), await h.tabId(page));
  const isJobPrompt = (c) => /answer job application form questions/.test(c.system);
  const isGeneralPrompt = (c) => /general web form and questionnaire questions/.test(c.system);

  // Off by default: no AI at all.
  assert.equal((await h.settings()).aiQuestionnaires, false);
  let page = await h.open('smart-questionnaire.html');
  try {
    const r = await fillAndWait(page);
    assert.equal(r.error, undefined, r.error);
    assert.ok(['questionnaire', 'general'].includes(r.formKind), `formKind ${r.formKind}`);
    assert.equal(await value(page, '#name'), 'Ada Lovelace');
    assert.equal(await value(page, '#email'), 'ada@example.com');
    assert.equal(await value(page, '#subject'), '', '“Subject” is not your degree subject');
    assert.equal(await selectedText(page, '#tshirt'), 'Please select');
    assert.equal(await value(page, '#enjoy'), '');
    assert.equal(ai.calls.length, 0, 'no AI call without the opt-in');
    assert.equal((await h.bg(() => globalThis.JTF.store.getHistory())).length, 0, 'not in the application log');
  } finally {
    await page.close();
  }

  // Switched on: the leftovers go to the general-forms prompt.
  await h.setSettings({ aiQuestionnaires: true });
  page = await h.open('smart-questionnaire.html');
  try {
    const r = await fillAndWait(page);
    assert.equal(r.error, undefined, r.error);
    assert.ok(ai.calls.some(isGeneralPrompt), 'the general-forms prompt was used');
    assert.ok(!ai.calls.some(isJobPrompt), 'never the job-application prompt');
    assert.equal(await selectedText(page, '#tshirt'), 'M');
    assert.equal(await value(page, '#enjoy'), 'Learning to centre clay on the wheel.');
    assert.equal(await page.evaluate(() => window.__submitted), false);
  } finally {
    await h.setSettings({ aiQuestionnaires: false });
    await page.close();
  }
});
