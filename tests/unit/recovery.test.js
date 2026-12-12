'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, installChrome } = require('./helpers');
const { store } = load();

test.beforeEach(() => installChrome());

for (const [label, patch] of Object.entries({
  'no profiles': { profiles: {} },
  'an array of profiles': { profiles: [{ id: '0', name: 'Damaged' }] },
  'a missing profile': { profiles: { default: null } },
  'a blank record': { profiles: { default: {} } },
  'a mismatched identity': { profiles: { default: { id: 'other', name: 'A' } } },
  'a damaged education entry': { profiles: { default: { id: 'default', education: [null] } } },
  'a damaged contact section': { profiles: { default: { id: 'default', contact: 'broken' } } },
  'a missing ordered entry': { profileOrder: ['default', 'lost'] },
  'damaged settings': { settings: [] },
  'damaged history': { history: 'bad' },
  'damaged answers': { answers: [null] },
  'a future format': { format: 999 },
}))
  test('restore rejects ' + label + ' without replacing working data', async () => {
    const { profile } = await store.getActive();
    profile.personal.firstName = 'Ada';
    await store.saveProfile(profile);
    const backup = await store.exportData();
    backup.profiles.default.personal.firstName = 'Different';
    const before = await chrome.storage.local.get(null);
    await assert.rejects(store.importData({ ...backup, ...patch }), /backup/i);
    assert.deepEqual(await chrome.storage.local.get(null), before);
    await store.saveSettings({ consents: false });
    assert.equal((await store.getSettings()).consents, false);
  });

test('a stale profile order retains all profiles exactly once on load and restore, including legacy IDs', async () => {
  const backup = {
    app: 'JobToFill',
    profiles: { old: { name: 'Old' }, next: { id: 'next', name: 'Next' } },
    profileOrder: ['next', 'next'],
    settings: { activeProfileId: 'old' },
  };
  for (const restore of [false, true]) {
    installChrome();
    if (restore) await store.importData(backup);
    else await chrome.storage.local.set(backup);
    const { all, profile } = await store.getActive();
    assert.deepEqual(all.order, ['next', 'old']);
    assert.equal(profile.id, 'old');
    assert.equal(profile.name, 'Old');
  }
});
test('voice preferences save independently when the two changes come from different screens', async () => {
  const { profile } = await store.getActive();
  await store.saveKit(profile.id, { voice: { sample: 'My sample' } });
  await store.saveKit(profile.id, { voice: { tone: 'warm' } });
  const { voice } = await store.getKit(profile.id);
  assert.equal(voice.tone, 'warm');
  assert.equal(voice.sample, 'My sample');
});
test('a pending autosave cannot bring back a profile deleted in another tab', async () => {
  const { profile } = await store.getActive();
  await store.createProfile('New');
  await store.deleteProfile(profile.id);
  await store.saveProfile(profile, () => profile);
  assert.equal((await store.loadAll()).profiles[profile.id], undefined);
});
