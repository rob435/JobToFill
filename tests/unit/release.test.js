'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const helpers = import('../../scripts/previous-firefox.mjs');

test('only the AMO submission permission error permits keeping an earlier Firefox release', async () => {
  const { signingPermissionDenied } = await helpers;
  const body = {
    detail: 'You do not have permission to perform this action.',
    is_disabled_by_mozilla: false,
    is_disabled_by_developer: false,
  };
  const err = (message, changes = {}) => new Error(message + '\n' + JSON.stringify({ ...body, ...changes }, null, 2));
  const denied = 'Submission failed (2): Forbidden';
  assert.ok(signingPermissionDenied(err(denied)));
  assert.ok(signingPermissionDenied(err('Submission failed (2): 403')));
  for (const e of [
    err('Upload failed: Forbidden'),
    err('Submission failed (1): Forbidden'),
    new Error(denied),
    err(denied, { is_disabled_by_mozilla: true }),
    err(denied, { is_disabled_by_developer: true }),
    err(denied, { is_disabled_by_developer: undefined }),
    err(denied, { detail: 'Please accept the agreement.' }),
    err('Validation failed'),
    new Error('Version already exists'),
  ])
    assert.equal(signingPermissionDenied(e), false, e.message);
});

test('a previous signed Firefox version keeps its original feed even across several Chromium releases', async () => {
  const { firefoxSource } = await helpers;
  const addonId = 'test@example.org',
    version = '1.2.0.38',
    repo = 'example/addon';
  const base = 'https://github.com/' + repo + '/releases/';
  const update_link = base + 'download/v' + version + '/jobtofill.xpi';
  const pair = {
    repo,
    addonId,
    entries: ['manifest.json', 'META-INF/mozilla.sf', 'META-INF/mozilla.rsa'],
    manifest: {
      version,
      browser_specific_settings: { gecko: { id: addonId, update_url: base + 'latest/download/updates.json' } },
    },
    feed: { addons: { [addonId]: { updates: [{ version, update_link }] } } },
  };
  assert.deepEqual(firefoxSource(pair), { tag: 'v' + version, version });
  for (const change of [
    (x) => (x.manifest.version = '1.2.0.39'),
    (x) => (x.manifest.browser_specific_settings.gecko.id = 'unrelated@example.org'),
    (x) => (x.manifest.browser_specific_settings.gecko.update_url = 'https://example.org/updates.json'),
    (x) => x.entries.pop(),
    (x) => x.feed.addons[addonId].updates.push({ version, update_link }),
    (x) => (x.feed.addons[addonId].updates[0].update_link = update_link.replace(repo, 'other/repo')),
    (x) => (x.feed.addons[addonId].updates[0].update_link = update_link.replace(version, '1.2.0.39')),
  ]) {
    const bad = structuredClone(pair);
    change(bad);
    assert.throws(() => firefoxSource(bad), /Firefox/);
  }
});

test('release asset names and GitHub digests must match the downloaded bytes', async () => {
  const { verifyAsset } = await helpers;
  const name = 'jobtofill.xpi';
  const data = Buffer.from('previous package');
  const digest = 'sha256:' + createHash('sha256').update(data).digest('hex');
  const release = { tagName: 'v1.2.0.38', assets: [{ name, digest }] };
  verifyAsset(release, name, data);
  assert.throws(() => verifyAsset(release, name, Buffer.from('changed package')), /mismatched/);
  assert.throws(() => verifyAsset(release, 'updates.json', data), /Missing/);
  assert.throws(() => verifyAsset({ assets: [{ name }] }, name, data), /mismatched/);
});
