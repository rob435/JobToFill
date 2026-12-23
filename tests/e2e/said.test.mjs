// End-to-end: the notice on the page, the popup and the panel say the same of a page, and what is so. The uploads four
// sites take away, or fail, once they have your CV (uploads-after.html, each as captured), your own words for what is left,
// and what a fill says it ticked. The live trial's cases, by employer. Nothing is ever submitted.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE, RESUME_PDF, launch, panelGroups, text, until } from './harness.mjs';

let h;
const SENDING = 'still being uploaded: wait until the page has it before you send';

before(async () => {
  h = await launch();
  const id = await h.setProfile(PROFILE);
  await h.bg(
    async ([pid, dataUrl]) => {
      const { store } = globalThis.JTF;
      const file = (name) => ({ name, type: 'application/pdf', size: 60, dataUrl });
      await store.setDoc(pid, 'resume', file('ada_cv.pdf'));
      await store.setDoc(pid, 'coverLetter', file('ada_letter.pdf'));
    },
    [id, RESUME_PDF],
  );
});

after(() => h.close());

const state = async (page) => JSON.parse(await text(page, '#state'));

/** Press Fill this page as the popup does and wait for its check: how the check's run ended. */
async function fill(page) {
  await h.handler('jtf:fill', page, { check: true });
  return until(
    h.bg,
    async (tab) => {
      const r = await globalThis.JTFBackground.runStatus(tab);
      return r && r.state !== 'running' ? r : null;
    },
    await h.tabId(page),
    90000,
  );
}

/** What is left for you, as the popup lists it: { question: why }. */
const left = (run) => Object.fromEntries((run.left || []).map((x) => [x.question, x.why]));

/** The page's rows as the panel reads them, and the group it puts each in: { rows, groups: { question: group } }. */
async function panel(page, run) {
  const { rows } = await h.bg((tab) => globalThis.JTFBackground.sheets.read(tab, { asked: true }), await h.tabId(page));
  const g = await panelGroups({ rows }, null, { check: run });
  const of = Object.entries(g).flatMap(([name, list]) => list.map((e) => [e.row.question, [name, e.why]]));
  return { rows, groups: Object.fromEntries(of) };
}

/** The outline round the first of `sel`, or round what it is in, up to `upTo`. */
const outlined = (page, sel, upTo) =>
  page.$eval(
    sel,
    (el, end) => {
      for (let n = el; n && !n.matches(end); n = n.parentElement) if (/124, 92, 255/.test(n.style.outline)) return true;
      return false;
    },
    upTo,
  );

test('Greenhouse: a CV whose box went for a bar is said to be still going in, on every surface (Hasbro, Optiver)', async () => {
  const page = await h.open('uploads-after.html?site=greenhouse');
  const run = await fill(page);
  assert.deepEqual(left(run), { 'Resume/CV': SENDING });
  assert.doesNotMatch(run.message, /Everything the page asks for is in/);
  const { rows, groups } = await panel(page, run);
  assert.deepEqual(groups['Resume/CV'], ['needs', `S${SENDING.slice(1)}.`]);
  // In its own place on the page, not after the rest.
  const order = rows.map((r) => r.question);
  assert.equal(order.indexOf('Resume/CV') + 1, order.indexOf('Phone'), order.join(', '));
  assert.deepEqual([(await state(page)).uploads, (await state(page)).submits], [['ada_cv.pdf'], 0]);
  await page.close();

  const slow = await h.open('uploads-after.html?site=greenhouse&in');
  const done = await fill(slow);
  assert.deepEqual(left(done), {}, 'waited for, and in');
  assert.deepEqual((await panel(slow, done)).groups['Resume/CV'], ['filled', '']);
  await slow.close();
});

test('Pinpoint: a CV the page shows as a chip, its box gone, has its row, its outline and its place in the copy (MNI, CFC)', async () => {
  const page = await h.open('uploads-after.html?site=pinpoint');
  const run = await fill(page);
  assert.deepEqual(left(run), {});
  const { rows, groups } = await panel(page, run);
  const row = rows.find((r) => r.type === 'file.resume');
  assert.deepEqual([row && row.state, row && row.files, row && row.by], ['filled', ['ada_cv.pdf'], 'rules']);
  assert.deepEqual(groups[row.question], ['filled', '']);
  assert.ok(await outlined(page, '.bp3-tag a', '#upload'), 'outlined as what a fill put in');
  // The copy of what you sent is made of the same rows.
  const kept = await h.bg(
    (list) => globalThis.JTF.record.build([{ key: 'k', at: 1, rows: list }]).steps[0].files,
    rows,
  );
  assert.deepEqual(kept, [{ name: 'ada_cv.pdf', what: 'cv' }]);
  // Shown on the page from the panel: where it is.
  const tab = await h.tabId(page);
  const went = await h.bg(([t, r]) => globalThis.JTFBackground.sheets.go(t, r.frameId, r.id), [tab, row]);
  assert.equal(went.ok, true);
  await page.close();
});

/** The upload's row in the panel: [state, files, why its box is empty, what the page says]. */
const uploadRow = ({ rows }, type = 'file.resume') => {
  const { state: is, files, why, said } = rows.find((r) => r.type === type) || {};
  return [is, files, why, said];
};

test('a file’s name beside what the page says of it: it failed, it is part of the way, it is another’s', async () => {
  // Greenhouse's place for the file, as it takes the box away (Hasbro), with what other sites put in theirs.
  const shows = async (html) => {
    const page = await h.open('uploads-after.html?site=greenhouse');
    await page.$eval(
      '#resume',
      (el, words) => {
        const wrapper = el.closest('.file-upload__wrapper');
        el.addEventListener('change', () => setTimeout(() => (wrapper.innerHTML = words), 300));
      },
      html,
    );
    const run = await fill(page);
    const seen = { page, run, row: uploadRow(await panel(page, run)) };
    return seen;
  };
  const chip = (rest) =>
    `<div><span>ada_cv.pdf</span>${rest}<button type="button" aria-label="Remove">×</button></div>`;
  const failed = await shows(chip('<span>Upload failed. Please try again.</span>'));
  assert.deepEqual(left(failed.run), {
    'Resume/CV': 'the page says “Upload failed. Please try again.”: attach it yourself',
  });
  assert.deepEqual(failed.row, ['empty', [], '', 'Upload failed. Please try again.']);
  assert.equal(await outlined(failed.page, '#upload button', '#upload'), false, 'no outline round what didn’t go');
  await failed.page.close();
  for (const words of ['Upload fehlgeschlagen.', 'Échec du téléchargement']) {
    const { page, run } = await shows(chip(`<span>${words}</span>`));
    assert.deepEqual(left(run), { 'Resume/CV': `the page says “${words}”: attach it yourself` });
    await page.close();
  }

  const bar = (now) =>
    chip(
      `<div role="progressbar" aria-valuenow="${now}" aria-valuemax="100" style="height: 8px; background: #ddd"></div>`,
    );
  const going = await shows(bar(40));
  assert.deepEqual(left(going.run), { 'Resume/CV': SENDING });
  await going.page.close();
  const full = await shows(bar(100));
  assert.deepEqual([left(full.run), full.row[0]], [{}, 'filled'], 'a bar the page leaves there, full');

  // Another file stands there since, whose name begins as the usual one's: a tailored one, or one of yours.
  await full.page.$eval('#upload .file-upload__wrapper', (el) => {
    el.innerHTML = el.innerHTML.replace('ada_cv.pdf', 'ada_cv_acme_capital.pdf');
  });
  const { rows } = await panel(full.page, null);
  assert.ok(!rows.some((r) => (r.files || []).includes('ada_cv.pdf')), JSON.stringify(rows.map((r) => r.files)));
  await full.page.close();
});

test('Pinpoint: with the CV’s box gone for its chip, the letter’s beside it is empty still (MNI)', async () => {
  const page = await h.open('uploads-after.html?site=pinpoint');
  await page.$eval('#upload .col-md-1-1', (el) => {
    const other = el.cloneNode(true);
    other.innerHTML = other.innerHTML
      .replaceAll('Résumé / CV', 'References')
      .replaceAll('application_form[application][cv]', 'application_form[application][references]');
    el.after(other);
  });
  const run = await fill(page);
  const { rows } = await panel(page, run);
  assert.deepEqual(
    rows.filter((r) => r.kind === 'file').map((r) => [r.question.replace(/^Attach /, ''), r.state, r.files]),
    [
      ['Résumé / CV', 'filled', ['ada_cv.pdf']],
      ['References', 'empty', []],
    ],
  );
  await page.close();
});

test('a form that stars nothing is never said to have optional questions (Crédit Agricole)', async () => {
  const asked = async (page) => {
    const settings = { aiAnswers: true };
    const [frame] = await h.bg(
      ([tab, args]) => globalThis.callFrames(tab, 'pending', [args]),
      [await h.tabId(page), { profile: PROFILE, settings, ai: true }],
    );
    return Object.fromEntries(frame.items.map((it) => [it.question, it.optional]));
  };
  const page = await h.open('uploads-after.html?site=greenhouse');
  await page.$eval('#upload', (el) => {
    const ask = (id, words) =>
      `<div class="row"><label for="${id}">${words}</label><textarea id="${id}"></textarea></div>`;
    el.innerHTML = ask('four', 'Which of the four sessions can you attend?') + ask('else', 'What else should we know?');
  });
  const questions = (optional) => ({
    'Which of the four sessions can you attend?': optional,
    'What else should we know?': optional,
  });
  assert.deepEqual(await asked(page), questions(true), 'the name is starred, and they are not');
  await page.$$eval('[required]', (els) => els.forEach((el) => el.removeAttribute('required')));
  await page.$$eval('label span', (els) => els.forEach((el) => el.remove()));
  assert.deepEqual(await asked(page), questions(false));
  await page.close();
});

test('what the AI left as it stands isn’t left for you, and what the page doesn’t ask for is said to be optional', async () => {
  const says = (...skipped) =>
    h.bg((list) => {
      const run = { status: 'done', asked: list.length + 1, answered: 1, filled: 1, items: [], skipped: list };
      return globalThis.aiSummaryText(run);
    }, skipped);
  // Jane Street: “2 questions left for you.” over “I don't have a school email.” and “I have a secondary major.”, with
  // “Everything the page asks for is in.” in the popup.
  const tick = (question) => ({ question, reason: 'left unticked', optional: true, asIs: true });
  const jane = await says(tick('I don’t have a school email.'), tick('I have a secondary major.'));
  assert.equal(jane, 'AI answered 1 question (dashed orange outline). Read it before you submit.');
  // Another of Jane Street's forms, with those two boxes alone for the AI: the notice had no words in it.
  const alone = await h.bg(
    (skipped) => globalThis.aiSummaryText({ status: 'done', asked: 2, answered: 0, filled: 0, items: [], skipped }),
    [tick('I don’t have a school email.'), tick('I have a secondary major.')],
  );
  assert.equal(alone, 'No questions left to answer.');
  const open = { question: 'What else should we know?', reason: 'not in your material' };
  assert.match(await says({ ...open, optional: true }), /\n1 optional question left for you\.$/);
  assert.match(await says({ ...open, optional: true }, open), /\n2 questions left for you\.$/, 'one of them asked for');
  assert.match(await says(tick('I have a secondary major.'), open), /\n1 question left for you\.$/);
});

test('a letter’s doubt is to be put right before you send it only where one goes (Waterfall), the CV’s wherever', async () => {
  const letterNote = 'The letter gives 40,000, which isn’t in your material: put that right before you send it.';
  const cvNote = 'Read the tailored CV before you send it.';
  const says = (summary) =>
    h.bg(
      ([s, note, about]) => {
        const all = { withCv: true, withLetter: true, note, letterNote: about };
        return globalThis.quickDoneText({ detected: 9, filled: 7, missing: [], ...s }, {}, all).text;
      },
      [summary, `${letterNote}\n${cvNote}`, letterNote],
    );
  const none = await says({ docs: { 'file.resume': 'filled' } });
  assert.ok(!none.includes(letterNote) && none.includes(cvNote), none);
  assert.match(
    none,
    /This page doesn’t ask for a cover letter; it’s under Last quick apply .*, with what its checks doubt\.$/m,
  );
  const both = await says({ docs: { 'file.resume': 'filled', 'file.coverLetter': 'filled' }, wantsLetter: true });
  assert.ok(both.includes(letterNote) && both.includes(cvNote), both);
  const byHand = await says({ docs: { 'file.resume': 'filled' }, wantsLetter: true });
  assert.ok(byHand.includes(letterNote), 'one to attach by hand is to be put right as well');
});

test('two boxes ticked for you are two, one question or not (William Grant & Sons)', async () => {
  const page = await h.open('consent-groups.html');
  await page.$$eval('[name="question_2[]"]', ([el]) => el.closest('fieldset').remove());
  await page.$$eval('[name="question_68277061[]"] + label', (labels) =>
    ['Terms and Conditions', 'Privacy Policy'].forEach(
      (what, i) => (labels[i].textContent = `I have read and agree to the ${what}`),
    ),
  );
  assert.equal((await h.fill(page)).consents, 2, 'and two while they are left for you');
  await h.setSettings({ consents: true });
  try {
    const r = await h.fill(page);
    assert.deepEqual(await page.$$eval('#pp0, #pp1', (els) => els.map((el) => el.checked)), [true, true]);
    assert.equal(r.ticked, 2);
    assert.match(await h.bg((n) => globalThis.tickedText(n), r.ticked), /^Ticked 2 acknowledgement boxes/);
  } finally {
    await h.setSettings({ consents: false });
    await page.close();
  }
});

test('an answer of yours a list doesn’t settle is said to be that, a diversity question’s too (Markel, Talos)', async () => {
  const page = await h.open('left.html');
  await page.$eval('#offers', (el) => {
    el.closest('.row').insertAdjacentHTML(
      'afterend',
      '<div class="row"><label for="parents">Parent or guardian qualification <span>*</span></label><select id="parents" required><option value="">Select</option><option>Above degree level (e.g. MA)</option><option>Degree or equivalent</option><option>Below degree level</option><option>I don\'t know</option><option>Prefer not to say</option></select></div>',
    );
  });
  const eeo = { ...PROFILE.eeo, parentsDegree: 'Yes' };
  await h.setProfile({ eeo });
  try {
    const why = left(await fill(page))['Parent or guardian qualification'];
    assert.equal(await page.$eval('#parents', (el) => el.value), '', 'which of the two degrees, nobody can tell');
    assert.equal(why, 'its list hasn’t got your answer: choose the nearest yourself');
  } finally {
    await h.setProfile({ eeo: PROFILE.eeo });
    await page.close();
  }
  const none = await h.open('left.html');
  await none.$eval('#offers', (el) => {
    el.closest('.row').insertAdjacentHTML(
      'afterend',
      '<div class="row"><label for="gender">Gender <span>*</span></label><select id="gender" required><option value="">Select</option><option>Female</option><option>Male</option></select></div>',
    );
  });
  await h.setProfile({ eeo: { ...PROFILE.eeo, gender: '' } });
  try {
    assert.match(
      left(await fill(none)).Gender,
      /^a question JobToFill leaves to you \(Settings/,
      'with no answer of yours',
    );
  } finally {
    await h.setProfile({ eeo: PROFILE.eeo });
    await none.close();
  }
});

test('Teamtailor: “TypeError: Failed to fetch” under the box is the page’s word that the CV didn’t go (Nordic Semiconductor)', async () => {
  const page = await h.open('uploads-after.html?site=teamtailor');
  const run = await fill(page);
  const why = 'the page says “TypeError: Failed to fetch”: attach it yourself';
  assert.deepEqual(left(run), { 'Upload resume': why });
  const { rows } = await panel(page, run);
  const row = rows.find((r) => r.type === 'file.resume');
  assert.deepEqual([row.state, row.said], ['empty', 'TypeError: Failed to fetch']);
  assert.equal((await state(page)).uploads.length, 2, 'offered once more, and no oftener');
  await page.close();

  // Whatever else its script puts there.
  for (const says of ['File is too big (12MB). Max filesize: 10MB.', 'Server responded with 500 code.']) {
    const other = await h.open(`uploads-after.html?site=teamtailor&says=${encodeURIComponent(says)}`);
    assert.deepEqual(left(await fill(other)), { 'Upload resume': `the page says “${says}”: attach it yourself` });
    await other.close();
  }

  // “Can’t be blank” from before the CV went in, still showing under it: not the page turning the file down.
  const stale = await h.open('uploads-after.html?site=teamtailor');
  await stale.$eval('#upload', (el) => {
    const input = el.querySelector('input');
    input.replaceWith(input.cloneNode()); // (one that keeps its file)
    el.querySelector('[data-forms--inputs--upload-target="errorMsg"]').textContent = 'Can’t be blank';
    el.querySelector('[data-forms--inputs--upload-target="errorContainer"]').classList.remove('hidden');
  });
  const once = await fill(stale);
  assert.match(left(once)['Upload resume'], /^the file is in, but the page still says “Can’t be blank”: check it$/);
  assert.equal((await panel(stale, once)).groups['Upload resume'][0], 'filled');
  await stale.close();
});

test('Jobvite: “Could not upload file.” under each “Select” is said of the file it is about (HNI)', async () => {
  const page = await h.open('uploads-after.html?site=jobvite');
  const run = await fill(page);
  const why = 'the page says “Could not upload file.”: attach it yourself';
  assert.deepEqual(left(run), { Resume: why, 'Cover Letter': why });
  assert.doesNotMatch(run.message, /Everything the page asks for is in/);
  const { rows, groups } = await panel(page, run);
  const files = rows.filter((r) => r.kind === 'file');
  assert.deepEqual(
    files.map((r) => [r.said, groups[r.question][0]]),
    [
      ['Could not upload file.', 'needs'],
      ['Could not upload file.', 'needs'],
    ],
  );
  await page.close();
});
