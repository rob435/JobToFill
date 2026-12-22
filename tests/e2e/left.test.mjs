// End-to-end: what a fill leaves for you, named by the words printed over it and with the true reason, and the outline
// round the control you see. The pages are the live trial's (each fixture says whose).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE, RESUME_PDF, launch, text, until, value } from './harness.mjs';

let h;

before(async () => {
  h = await launch();
  const profile = structuredClone(PROFILE);
  Object.assign(profile.job, { otherOffers: 'No', startDate: '2027-06-28' });
  Object.assign(profile.address, { postalCode: 'WC1E 6BT', country: 'United Kingdom' });
  const id = await h.setProfile(profile);
  await h.bg(
    ([pid, dataUrl]) =>
      globalThis.JTF.store.setDoc(pid, 'resume', { name: 'ada_cv.pdf', type: 'application/pdf', size: 60, dataUrl }),
    [id, RESUME_PDF],
  );
});

after(() => h.close());

const state = async (page) => JSON.parse(await text(page, '#state'));

/** Press Fill this page as the popup does and wait for its check: { summary, run }. */
async function fill(page) {
  const summary = await h.handler('jtf:fill', page, { check: true });
  const run = await until(
    h.bg,
    async (tab) => {
      const r = await globalThis.JTFBackground.runStatus(tab);
      return r && r.state !== 'running' ? r : null;
    },
    await h.tabId(page),
    90000,
  );
  return { summary, run };
}

/** What is left for you, as the popup lists it: { question: why }. */
const left = (run) => Object.fromEntries((run.left || []).map((x) => [x.question, x.why]));

test('what is left is named and given its true reason; labels, a spelling mark and a newsletter are not on the list', async () => {
  const page = await h.open('left.html');
  await page.$eval('#teams', (el) => (el.options[0].selected = true));
  const { summary, run } = await fill(page);
  const yours = 'about somebody else, whose details your profile hasn’t got: type them in';
  assert.deepEqual(left(run), {
    'Zip Code': 'the box takes only a number, and your profile’s answer isn’t one: write it as the form asks',
    Address: 'the page says “Unable to fetch address suggestions. Please try again.”',
    // (Starred: Marshall Wace's can't be left, and there is no Master's to add.)
    'What Masters degree qualification were you (or do you expect to be) awarded?':
      'it asks about a degree your profile hasn’t got, and the page wants an answer: the choice is yours',
    'Please select the top 3 teams that you would prefer to be placed with during the…':
      'the form asks for more choices than it has: choose the rest yourself',
    'What is the earliest date you can start?': 'its list hasn’t got your answer: choose the nearest yourself',
    'Would you like to be considered for other positions now or in the future at Oppe…':
      'an opt-in (talent pool, keeping your data, marketing): always yours',
    'I have read the Privacy Notice and I agree to the recruiter being assisted by an…':
      'two boxes, one of them to tick: the choice is yours',
    'References: First Name': yours,
    'References: Email': yours,
    'Referee: Last Name': yours,
  });
  assert.equal(await value(page, '#newsletter'), '');
  assert.equal(
    await page.$eval('#cv', (el) => el.files.length),
    1,
    '“Surname_First name_CV.pdf” is no file there already',
  );
  assert.deepEqual(summary.missing, [], 'you have no other offers: nothing to add to your profile');
  assert.equal((await state(page)).submits, 0);
  await page.close();
});

test('an upload the page turned down is said in its words, wherever it says them, and never counted as put right', async () => {
  for (const [how, words] of [
    ['fails', 'Unable to upload resume. Choose another.'],
    ['tile', 'Unable to upload resume. Choose another.'],
    ['toast', 'ada_cv.pdf failed to upload'],
    ['mute', ''],
  ]) {
    const page = await h.open(`left.html?upload=${how}`);
    const { run } = await fill(page);
    const why = words
      ? `the page says “${words}”: attach it yourself`
      : 'the page couldn’t take the file: attach it yourself';
    assert.equal(left(run).Resume, why, how);
    assert.doesNotMatch(run.message, /Put right/, how);
    await page.close();
  }
});

test('an upload taken the second time is counted as put right, a transcript you haven’t got beside it or not', async () => {
  const page = await h.open('left.html?upload=once');
  const { run } = await fill(page);
  assert.equal((await state(page)).uploads, 2);
  assert.match(run.message, /Put right 1 field\b/);
  const why = left(run);
  // (Solomon Partners: "…saved in the file format (Last name, First name_School Transcript.pdf)" lists no file.)
  const asks = 'Please provide an unofficial or official transcript saved in the file format (La…';
  assert.equal(why[asks], 'your profile has no file for it: add one in Settings, or attach it here');
  assert.equal(why.Resume, undefined);
  await page.close();
});

test('Phenom: “Enter valid phone number” still under the number is said, never “Everything the page asks for is in”', async () => {
  const page = await h.open('left.html?phone=phenom');
  const { run } = await fill(page);
  const phone = run.left.find((x) => x.question === 'Mobile Number');
  assert.equal(phone && phone.message, 'Enter valid phone number', JSON.stringify(run.left));
  assert.match(phone.why, /the page (still )?says “Enter valid phone number”/);
  assert.doesNotMatch(run.message, /Put right/, 'written again, and the page says so still');
  await page.close();
});

test('one message said of the dial code and the number after it is the number’s (Squarepoint)', async () => {
  const page = await h.open('left.html?phone=pair');
  const { run } = await fill(page);
  const said = run.left.filter((x) => x.message === 'Enter a valid phone number').map((x) => x.question);
  assert.deepEqual(said, ['Phone Number']);
  await page.close();
});

test('Phenom: boxes the page draws again once it has your CV are still JobToFill’s, outline and all', async () => {
  const page = await h.open('left.html?redraw');
  await fill(page);
  assert.equal(await value(page, '#home'), 'GB');
  for (const id of ['#fn', '#ln', '#email', '#home'])
    assert.match(await page.$eval(id, (el) => el.style.outline), /124, 92, 255/, id);
  await page.close();
});

test('what the AI answered while Quick apply filled isn’t something to add to your profile (Cleveland Research)', async () => {
  const text = await h.bg(() => {
    const run = { status: 'done', asked: 1, filled: 1, items: [{ type: 'job.referrer', filled: true }] };
    const summary = { detected: 9, filled: 7, docs: {}, missing: ['Who referred you', 'Expected salary'] };
    return globalThis.quickDoneText(summary, {}, { run }).text;
  });
  assert.match(text, /^Add to your profile: Expected salary$/m);
});

test('what the page put in a box itself isn’t said to be typed by you', async () => {
  const page = await h.open('left.html?code');
  const { run } = await fill(page);
  assert.equal(await value(page, '#code'), 'SA-2027');
  assert.match(left(run)['Reference code'], /^it was on the page already/, JSON.stringify(run.left));
  await page.close();
});

test('a list blank for a moment (RBC’s “Phone Device Type”), its answer showing after all, isn’t left in red', async () => {
  const page = await h.open('left.html?blank');
  const { run } = await fill(page);
  assert.ok((await state(page)).red, 'it was outlined as one to check');
  assert.equal(await value(page, '#device-type'), 'MOBILE');
  assert.match(await page.$eval('#device-type', (el) => el.style.outline), /124, 92, 255/);
  assert.ok(!Object.keys(left(run)).includes('Phone Device Type'));
  await page.close();
});

test('a dropdown is outlined round the box you see, in every library; no sliver, no strip', async () => {
  // Greenhouse's and Pinpoint's lists had no outline at all (Five Rings, DV Trading, OCU), "AI answers" included.
  for (const [file, box, chosen] of [
    ['greenhouse-remix.html', '.select__control', '.select__single-value'],
    ['pinpoint.html', '.react-select__control', '.react-select__single-value, .react-select__multi-value'],
    ['lib-antd.html', '.ant-select', '[class*="selection-item"], [class*="content-has-value"]'],
    ['lib-mui.html', '.MuiAutocomplete-inputRoot', '.MuiAutocomplete-clearIndicator'],
    ['lib-vue.html', '.el-select__wrapper', '.el-select__selected-item:not(.is-transparent, .is-hidden)'],
    ['lib-jquery.html', '.select2-selection', '.select2-selection__clear'],
  ]) {
    const page = await h.open(file);
    await h.fill(page);
    await new Promise((resolve) => setTimeout(resolve, 400)); // (Ant Design has whatever changes on a list's box fade in.)
    const seen = await page.$eval(
      'body',
      (body, [box, chosen]) => {
        const all = [...body.querySelectorAll('[data-jtf-hl]')];
        const small = all.filter((el) => el.offsetWidth < 13 || el.offsetHeight < 13).map((el) => el.outerHTML);
        const picked = [...body.querySelectorAll(box)].filter((el) => el.querySelector(chosen) || el.matches(chosen));
        // (Drawn, not only asked for: react-select's own box says "outline: 0 !important".)
        const drawn = (el) => el.matches('[data-jtf-hl]') && getComputedStyle(el).outlineWidth === '2px';
        return { small, picked: picked.length, bare: picked.filter((el) => !drawn(el)).length };
      },
      [box, chosen],
    );
    assert.deepEqual(seen.small, [], file);
    assert.ok(seen.picked, `${file}: a choice was made`);
    assert.equal(seen.bare, 0, `${file}: a chosen list without its outline`);
    await page.close();
  }
});

test('Husco’s Vuetify lists: an option chosen and the menu closed, or nothing left in the box', async () => {
  const page = await h.open('vuetify.html');
  const { run } = await fill(page);
  const s = await state(page);
  assert.equal(s.open, 0, 'every menu closed again');
  assert.deepEqual(
    s.boxes,
    Object.values(s.model).map((v) => v || ''),
    'no loose text',
  );
  assert.ok(left(run).Country);
  await page.close();
});

test('JazzHR: the upload folded behind “Attach resume or Paste resume” shows the file it was given', async () => {
  const page = await h.open('jazzhr.html');
  const { run } = await fill(page);
  const file = '#resumator-resume-value';
  assert.equal(await page.$eval(file, (el) => el.files[0] && el.files[0].name), 'ada_cv.pdf');
  assert.ok(await page.$eval(file, (el) => el.offsetHeight > 0), 'on show');
  assert.equal(await value(page, '#resumator-resumetext-value'), '', '“Paste resume” isn’t used');
  assert.deepEqual([run.state, (await state(page)).submits], ['done', 0]);
  await page.close();
});

test('Paylocity: its first dialog, still up for want of a CV, doesn’t stop a fill of the page under it', async () => {
  const keep = await h.bg(async () => {
    const { store } = globalThis.JTF;
    const { profile } = await store.getActive();
    const doc = await store.getDoc(profile.id, 'resume');
    await store.removeDoc(profile.id, 'resume');
    return [profile.id, doc];
  });
  try {
    const page = await h.open('paylocity.html');
    await fill(page);
    assert.ok(await page.$('#force'), 'the dialog is yours to answer');
    assert.equal(await value(page, '[id="info.firstName"]'), 'Ada');
    assert.equal(await value(page, '[id="info.email"]'), 'ada@example.com');
    await page.close();
  } finally {
    await h.bg(([id, doc]) => globalThis.JTF.store.setDoc(id, 'resume', doc), keep);
  }
});

test('Breezy: “Add Position” and “Add Education”, in one box, each get your entries', async () => {
  const page = await h.open('breezy.html');
  const { run } = await fill(page);
  const s = await state(page);
  assert.deepEqual(
    s.work.map((e) => [e.title, e.company_name]),
    [
      ['Senior Engineer', 'Analytical Engines Inc'],
      ['Engineer', 'Babbage Labs'],
    ],
  );
  assert.deepEqual(
    s.education.map((e) => [e.school_name, e.field_of_study]),
    [['University of Cambridge', 'Mathematics']],
  );
  assert.deepEqual(s.adds, { work: 2, education: 1 });
  // Tidal Partners' own "School *", "Graduation Year *" and "Major *", after the entries: yours, no second school's.
  const own = await page.$$eval('.questionnaire-section input', (els) => els.map((el) => el.value));
  assert.deepEqual(own, ['University of Cambridge', '2016', 'Mathematics']);
  assert.equal(s.file, 'ada_cv.pdf');
  assert.equal(s.submits, 0);
  assert.equal(run.state, 'done', JSON.stringify(run.left));
  await page.close();
});
