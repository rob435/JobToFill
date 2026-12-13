// Keep the public Firefox feed and package together when AMO refuses permission on an existing add-on.
// All other signing errors need investigation before publication.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export function signingPermissionDenied(error) {
  const match = /^Submission failed \(2\): (?:Forbidden|403)\r?\n([\s\S]+)$/.exec(error?.message);
  if (!match) return false;
  try {
    const response = JSON.parse(match[1]);
    return (
      response.detail === 'You do not have permission to perform this action.' &&
      response.is_disabled_by_developer === false &&
      response.is_disabled_by_mozilla === false
    );
  } catch {
    return false;
  }
}

export function verifyAsset(release, name, data) {
  const asset = release.assets.find((a) => a.name === name);
  if (!asset || asset.digest !== 'sha256:' + createHash('sha256').update(data).digest('hex'))
    throw new Error('Missing or mismatched ' + name + ' on ' + release.tagName);
}

export function firefoxSource({ repo, addonId, feed, manifest, entries }) {
  const updates = feed.addons?.[addonId]?.updates;
  const version = manifest.version;
  const gecko = manifest.browser_specific_settings?.gecko;
  const base = 'https://github.com/' + repo + '/releases/';
  if (
    !/^\d+(?:\.\d+){3}$/.test(version) ||
    gecko?.id !== addonId ||
    gecko.update_url !== base + 'latest/download/updates.json' ||
    updates?.length !== 1 ||
    updates[0].version !== version ||
    !entries.includes('META-INF/mozilla.rsa') ||
    !entries.includes('META-INF/mozilla.sf')
  )
    throw new Error('The previous Firefox package and update feed do not match this extension.');
  const tag = ['v' + version, 'firefox-v' + version].find(
    (t) => updates[0].update_link === base + 'download/' + t + '/jobtofill.xpi',
  );
  if (!tag) throw new Error('Unexpected Firefox update link.');
  return { tag, version };
}

export async function previousFirefox({ repo, lastTag, addonId, dir }) {
  const view = (tag) =>
    JSON.parse(
      execFileSync('gh', ['release', 'view', ...(tag ? [tag] : []), '--repo', repo, '--json', 'tagName,assets'], {
        encoding: 'utf8',
      }),
    );
  const latest = view();
  if (!lastTag || latest.tagName !== lastTag)
    throw new Error('Cannot confirm the latest published release. Check the tags before retrying.');
  execFileSync('gh', [
    'release',
    'download',
    lastTag,
    '--repo',
    repo,
    '--pattern',
    'jobtofill.xpi',
    '--pattern',
    'updates.json',
    '--dir',
    dir,
  ]);
  const xpi = path.join(dir, 'jobtofill.xpi');
  const data = await readFile(xpi);
  const feed = await readFile(path.join(dir, 'updates.json'));
  verifyAsset(latest, 'jobtofill.xpi', data);
  verifyAsset(latest, 'updates.json', feed);
  const manifest = JSON.parse(execFileSync('unzip', ['-p', xpi, 'manifest.json'], { encoding: 'utf8' }));
  const entries = execFileSync('unzip', ['-Z1', xpi], { encoding: 'utf8' }).split(/\r?\n/);
  const source = firefoxSource({ repo, addonId, manifest, entries, feed: JSON.parse(feed) });
  // A previous Chromium-only release can already be carrying an older package.
  if (source.tag !== lastTag) verifyAsset(view(source.tag), 'jobtofill.xpi', data);
  return { xpi, feed, version: source.version };
}
