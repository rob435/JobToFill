// End-to-end: nothing on a page goes unseen. scripts/coverage.mjs counts every control of every fixture from outside
// the extension (Chromium's own DOM, closed shadow roots and frames included, and its accessibility tree) and looks
// each up in the page map. Chromium only: it reads the page through the DevTools protocol.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROFILE, isFirefox, launch } from './harness.mjs';
import { coverage, report } from '../../scripts/coverage.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
// Controls in sight that are no field, by fixture, each with why that is right. Anything else in sight and not a field
// (or a part of one) fails.
const NOT_FIELDS = {
  'checkout-widgets.html': {
    'nav-tools': 'the site’s menu, folded by a checkbox',
    'site-search': 'the shop’s own search',
    display_theme: 'the footer’s light and dark switch',
  },
  'smart-checkout.html': { q: 'the shop’s own search' },
  'jobs-list.html': { query: 'the job list’s own search' },
  'janestreet.html': { 'timeline-details': 'greyed out until the recruiting timelines question is a Yes' },
  'kept-answers.html': {
    ethnicity: 'greyed out: answered in an earlier application, and kept by the site',
    disability: 'greyed out, as the ethnicity above',
    veteran: 'greyed out, as the ethnicity above',
  },
  'review-layouts.html': { ul: 'what was picked, as Workday lists it on its review page: there is nothing to open' },
  'icims-password.html': { loginName: 'the email given on the step before, shown and not to be changed' },
  'pagemap.html': { trap: 'a honeypot, kept from screen readers: “Leave this empty”' },
};
// controls.html is made of such controls: tests/e2e/controls.test.mjs says what each one is.
const OWN_TEST = new Set(['controls.html']);
// Where the browser's name for a field isn't on its line of the map, and why the map's is the better one.
const EDITOR = 'an editor calls itself “Rich Text Area”, whatever it is asked; the label beside it says what it asks';
const NAMED = {
  'editor-frames.html': { tinymce: EDITOR, div: EDITOR },
  'dayforce-upload.html': {
    jobPostingApplication_files_resume: '“Attachment:” doesn’t say what of; “Import Resume” above it does',
  },
  'outlines.html': { resume: 'its drop zone is a label too: “Choose a file or drag and drop…” isn’t what it asks' },
};

let h;
before(async () => {
  if (isFirefox) return;
  h = await launch();
  await h.setProfile(PROFILE);
});
after(() => h && h.close());

const idOf = (c) => c.attrs.id || c.attrs.name || c.tag;

test('every control of every fixture is on the page map', { skip: isFirefox }, async () => {
  const files = (await readdir(FIXTURES)).filter((f) => f.endsWith('.html')).sort();
  const problems = [];
  const one = async (file) => {
    const page = await h.open(file);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const r = await coverage(h, page, { clickable: false });
    const allowed = NOT_FIELDS[file] || {};
    const wrong = {
      missed: r.missed,
      buttons: r.buttons,
      apart: OWN_TEST.has(file) ? [] : r.apart.filter((c) => !(idOf(c) in allowed) && !(c.attrs.name in allowed)),
      // An upload's own box is often hidden behind its button; any other field shows.
      unseen: r.unseen.filter((c) => c.kind !== 'input:file'),
      names: r.names.filter((c) => !(idOf(c) in (NAMED[file] || {}))),
      options: r.options,
      required: r.required,
    };
    if (Object.values(wrong).some((list) => list.length)) problems.push(report({ ...r, ...wrong }).join('\n'));
    await page.close();
  };
  // A few pages at a time.
  const queue = files.slice();
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (queue.length) await one(queue.shift());
    }),
  );
  assert.equal(problems.join('\n\n'), '');
});
