'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, installChrome } = require('./helpers');

const JTF = load();
const { passwords, store } = JTF;

test.beforeEach(() => installChrome());

// Encrypted legacy vault helper matching the AES-256-GCM / PBKDF2-SHA256 format of older versions.
async function legacyVault(master, data) {
  const { subtle } = globalThis.crypto;
  const b64 = (bytes) => Buffer.from(bytes).toString('base64');
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const base = await subtle.importKey('raw', new TextEncoder().encode(master), 'PBKDF2', false, ['deriveKey']);
  const key = await subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 1000, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(data)));
  return {
    blob: {
      version: 1,
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: 1000, salt: b64(salt) },
      data: { iv: b64(iv), ct: b64(new Uint8Array(ct)) },
      createdAt: 1,
      updatedAt: 1,
    },
    rawKey: b64(new Uint8Array(await subtle.exportKey('raw', key))),
  };
}

test('passwords: saved cards normalise optional billingPostalCode cleanly on read, write and defaultCard', async () => {
  // Older saved card stored without billingPostalCode gets '' cleanly on read.
  await chrome.storage.local.set({
    passwords: {
      version: 1,
      defaultPassword: '',
      credentials: [],
      cards: [
        {
          id: 'old-1',
          label: 'Legacy Visa',
          name: 'Ada Lovelace',
          number: '4242424242424242',
          expMonth: 4,
          expYear: 2029,
          cvc: '123',
        },
      ],
      defaultCardId: 'old-1',
    },
  });
  const first = await passwords.read();
  assert.equal(first.cards[0].billingPostalCode, '');
  assert.equal(passwords.defaultCard(first).billingPostalCode, '');

  // Unnormalised raw objects passed directly to defaultCard / normalizeCard also default to ''.
  assert.equal(passwords.defaultCard({ cards: [{ id: 'raw', number: '4111111111111111' }] }).billingPostalCode, '');
  assert.equal(passwords.normalizeCard({ id: 'x', billingPostalCode: null }).billingPostalCode, '');
  assert.equal(passwords.normalizeCard({ id: 'x', billingPostalCode: 94107 }).billingPostalCode, '94107');

  // Saving a new card with billingPostalCode trims and persists it; defaultCard(data, cardId) selects by id.
  const updated = await passwords.update((d) => {
    d.cards.push({
      id: 'new-2',
      label: 'Work Card',
      name: 'Ada Lovelace',
      number: '5555555555554444',
      expMonth: 11,
      expYear: 2028,
      cvc: '456',
      billingPostalCode: '  SW1A 1AA  ',
    });
  });
  assert.equal(updated.cards[1].billingPostalCode, 'SW1A 1AA');
  const reread = await passwords.read();
  assert.equal(reread.cards[0].billingPostalCode, '');
  assert.equal(reread.cards[1].billingPostalCode, 'SW1A 1AA');
  assert.equal(passwords.defaultCard(reread).id, 'old-1');
  assert.equal(passwords.defaultCard(reread, 'new-2').billingPostalCode, 'SW1A 1AA');
  assert.equal(passwords.defaultCard(reread, 'missing').id, 'old-1');
});

test('passwords: billingPostalCode survives backups and legacy encrypted vault migration', async () => {
  const { blob } = await legacyVault('correct horse battery staple', {
    version: 1,
    defaultPassword: 'Old-Password-1',
    credentials: [],
    cards: [
      {
        id: 'v1',
        label: 'Old Vault Card',
        name: 'Ada',
        number: '4242424242424242',
        expMonth: 5,
        expYear: 2029,
        cvc: '111',
      },
      {
        id: 'v2',
        label: 'Vault Zip Card',
        name: 'Ada',
        number: '4000000000000002',
        expMonth: 6,
        expYear: 2030,
        cvc: '222',
        billingPostalCode: ' 94107 ',
      },
    ],
    defaultCardId: 'v1',
  });
  await chrome.storage.local.set({ vault: blob });
  assert.deepEqual(await passwords.importLegacy('correct horse battery staple'), { credentials: 0, cards: 2 });
  const data = await passwords.read();
  assert.equal(data.cards.find((c) => c.id === 'v1').billingPostalCode, '');
  assert.equal(data.cards.find((c) => c.id === 'v2').billingPostalCode, '94107');

  // Backup export & import preserves billingPostalCode and normalises older backups without it.
  const backup = JSON.parse(JSON.stringify(await store.exportData()));
  assert.equal(backup.passwords.cards.find((c) => c.id === 'v2').billingPostalCode, '94107');
  delete backup.passwords.cards[0].billingPostalCode;
  installChrome();
  await store.importData(backup);
  const restored = await passwords.read();
  assert.equal(restored.cards[0].billingPostalCode, '');
  assert.equal(restored.cards[1].billingPostalCode, '94107');
});
