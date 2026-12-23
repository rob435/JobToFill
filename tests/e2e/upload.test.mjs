// Sites that read an uploaded CV and rewrite the form afterwards (Breezy, Lever): the fill uploads
// first, waits for the page to settle, and fills back anything the parse cleared.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE, RESUME_PDF, launch, value } from './harness.mjs';

let h;

before(async () => {
  h = await launch();
  const id = await h.setProfile(PROFILE);
  await h.bg(
    ([pid, dataUrl]) =>
      globalThis.JTF.store.setDoc(pid, 'resume', { name: 'ada_cv.pdf', type: 'application/pdf', size: 60, dataUrl }),
    [id, RESUME_PDF],
  );
});

after(() => h.close());

test('a CV parse that wipes the form afterwards does not lose the answers', async () => {
  const page = await h.open('cv-parse.html');
  const summary = await h.fill(page);
  assert.equal(await page.$eval('#status', (el) => el.textContent), 'Done', 'the parse ran');
  assert.equal(await page.$eval('#resume', (el) => el.files[0] && el.files[0].name), 'ada_cv.pdf');
  assert.equal(await value(page, '#first'), 'Ada');
  assert.equal(await value(page, '#last'), 'Lovelace');
  assert.equal(await value(page, '#email'), 'ada@example.com', 'the re-rendered box is filled too');
  assert.equal(await value(page, '#city'), 'San Francisco');
  assert.ok(summary.filled >= 5);
  await page.close();
});

test('a CV called “Resume.pdf” or “CV.pdf” goes in, though the box’s own label says “Resume/CV”, and goes in once', async () => {
  // Every box that asks for a “Resume” was taken to show it already: nothing went in at Greenhouse, Lever, Breezy, JazzHR…
  const id = await h.bg(async () => (await globalThis.JTF.store.getActive()).profile.id);
  const save = (name) =>
    h.bg(
      ([pid, dataUrl, cv]) =>
        globalThis.JTF.store.setDoc(pid, 'resume', { name: cv, type: 'application/pdf', size: 60, dataUrl }),
      [id, RESUME_PDF, name],
    );
  const held = (page) =>
    page.$$eval('input[type="file"]', (els) => els.flatMap((el) => Array.from(el.files, (f) => f.name)));
  try {
    for (const [name, file] of [
      ['Resume.pdf', 'greenhouse.html'],
      ['Résumé.pdf', 'lever.html'],
      ['CV.pdf', 'greenhouse.html'],
      ['CV.pdf', 'recruitee.html'],
    ]) {
      await save(name);
      const page = await h.open(file);
      assert.equal((await h.fill(page)).docs['file.resume'], 'filled', `${name} on ${file}`);
      assert.deepEqual(await held(page), [name], `${name} on ${file}`);
      await page.close();
    }
    // Teamtailor lists what it took and empties the box: that is this file, and is not sent again.
    const page = await h.open('teamtailor.html');
    await h.fill(page);
    await page.$eval('input[type="file"]', (el) => {
      el.insertAdjacentHTML('afterend', '<ul><li>CV.pdf</li></ul>');
      el.value = '';
    });
    assert.equal((await h.fill(page)).docs['file.resume'], 'skipped');
    assert.deepEqual(await held(page), []);
    await page.close();
  } finally {
    await save('ada_cv.pdf');
  }
});

test('a CV read seconds after the fill is over empties the boxes, and they are filled again', async () => {
  const page = await h.open('late-parser.html?late=3000');
  await h.fill(page);
  assert.equal(await value(page, '#first'), 'Ada');
  assert.equal(await page.evaluate(() => globalThis.parsed), 0, 'the CV was read after the fill');
  await page.waitForFunction(() => globalThis.parsed > 0);
  await page.waitForFunction(() => document.getElementById('first').value && document.getElementById('city').value);
  assert.equal(await value(page, '#first'), 'Ada');
  assert.equal(await value(page, '#city'), 'San Francisco');
  await page.close();
});

test('Eploy: an "Upload CV" that opens a dialog with its own Upload File button is closed again, the form filled', async () => {
  const page = await h.open('eploy.html');
  const summary = await h.fill(page);
  assert.equal(summary.error, undefined);
  const s = JSON.parse(await page.$eval('#state', (el) => el.textContent));
  assert.deepEqual(s, {
    forenames: 'Ada',
    surname: 'Lovelace',
    email: 'ada@example.com',
    cv: 'No file uploaded', // never sent for you: its "Upload File" button is yours to press
    dialog: false, // and the dialog isn't left over the form
  });
  await page.close();
});

test('an upload dialog inside the form: its bare "Upload File" and "Cancel" (submit buttons) are never pressed', async () => {
  const page = await h.open('upload-dialog.html');
  const summary = await h.fill(page);
  assert.equal(summary.error, undefined);
  assert.equal(await value(page, '#first'), 'Ada');
  const s = JSON.parse(await page.$eval('#state', (el) => el.textContent));
  assert.deepEqual(s, { submittedBy: null, dialog: false, closed: true }, 'closed with its ✕, the form never sent');
  // A dialog whose only way out is a bare Cancel is left open rather than pressed.
  await page.goto(h.url('upload-dialog.html?cancel-only'));
  await h.fill(page);
  assert.equal(await value(page, '#last'), 'Lovelace');
  const left = JSON.parse(await page.$eval('#state', (el) => el.textContent));
  assert.deepEqual(left, { submittedBy: null, dialog: true, closed: false });
  await page.close();
});

test('Dayforce: two uploads sharing an id, the CV in the one its label sits beside, never the box that imports it', async () => {
  const page = await h.open('dayforce-upload.html');
  const summary = await h.fill(page);
  assert.equal(summary.error, undefined);
  const file = (box) => page.$eval(`[data-box="${box}"]`, (el) => (el.files[0] ? el.files[0].name : ''));
  assert.equal(await file('resume'), 'ada_cv.pdf', '"Attachment:" under Resume Upload');
  assert.equal(await file('import'), '', '"Import Resume" would rewrite the form from the CV');
  assert.equal(await value(page, '#first'), 'Ada');
  await page.close();
});

test('One upload for the CV and the letter together: the CV goes in, and the fill says the letter is missing', async () => {
  const page = await h.open('combined-upload.html');
  const summary = await h.fill(page);
  assert.equal(await page.$eval('#docs', (el) => el.files[0]?.name), 'ada_cv.pdf');
  assert.match(summary.notes.join(' '), /asks for your CV and cover letter in one file: only your CV is in it/);
  // With an upload of its own for the letter there is nothing to say.
  await page.goto(h.url('combined-upload.html?letter'));
  const both = await h.fill(page);
  assert.doesNotMatch(both.notes.join(' '), /in one file/);
  await page.close();
});
