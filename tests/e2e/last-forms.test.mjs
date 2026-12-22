// End-to-end: what the last of Trackr's forms got wrong, in their own markup (tests/fixtures/last-forms.html): stars that
// weren't read, a group with no question, calendars left open or rewriting the date, a year the page chose for you.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE, RESUME_PDF, launch, until, value } from './harness.mjs';

let h;
let page;
let run;

before(async () => {
  h = await launch();
  const profile = structuredClone(PROFILE);
  profile.job.startDate = '2027-06-28';
  profile.job.otherOffers = 'No';
  profile.education = [
    {
      school: 'University College London',
      degree: 'BSc',
      field: 'Economics',
      startDate: '2024-09',
      endDate: '2027-06',
    },
  ];
  const id = await h.setProfile(profile);
  await h.bg(
    ([pid, dataUrl]) =>
      globalThis.JTF.store.setDoc(pid, 'resume', { name: 'ada_cv.pdf', type: 'application/pdf', size: 60, dataUrl }),
    [id, RESUME_PDF],
  );
  page = await h.open('last-forms.html');
  await h.handler('jtf:fill', page, { check: true });
  run = await until(
    h.bg,
    async (tab) => {
      const r = await globalThis.JTFBackground.runStatus(tab);
      return r && r.state !== 'running' ? r : null;
    },
    await h.tabId(page),
    90000,
  );
});

after(() => h.close());

/** Every field as the page reader has it: { question: { required, kind } }. */
const fields = async () => {
  const [{ result }] = await h.bg(
    async (id) =>
      chrome.scripting.executeScript({
        target: { tabId: id },
        func: () => {
          const { dom, matcher, util } = globalThis.JTF;
          return dom
            .collect(document)
            .map((f) => [util.cleanLabel(matcher.questionText(f.desc), 120), !!dom.isRequired(f), f.kind]);
        },
      }),
    await h.tabId(page),
  );
  return result;
};

test('a star is read wherever the site writes it, and a question is what the page asks', async () => {
  const seen = await fields();
  const at = (start) => seen.find(([q]) => q.startsWith(start));
  assert.deepEqual(at('What languages do you code in?'), ['What languages do you code in?', true, 'combo']);
  assert.deepEqual(at('Do you have the right to work'), ['Do you have the right to work in the UK?', true, 'radio']);
  assert.deepEqual(at('How did you hear'), ['How did you hear about this role?', true, 'combobox']);
  assert.deepEqual(at('Cover letter').slice(1), [true, 'file']);
  assert.deepEqual(at('Will you be a UK resident').slice(1), [true, 'radio']);
  assert.deepEqual(at('Resume/CV'), ['Resume/CV', true, 'file']);
  assert.deepEqual(at('Pronouns'), ['Pronouns', false, 'checkboxes']);
  const consent = seen.filter(([q]) => q.includes('I consent to the collection'));
  assert.equal(consent.length, 1);
  assert.equal(consent[0][0].split('I consent').length, 2, 'said once');
  assert.equal(at('From when')[1], true);
  assert.equal(at('First Name')[1], true);
  // Moorepay: its labels are tied to nothing, a column away.
  assert.deepEqual(at('Membership reference').slice(1), [true, 'text']);
  assert.deepEqual(at('Address 2').slice(1), [true, 'text']);
  assert.deepEqual(at('CV'), ['CV', true, 'file']);
});

test('a calendar is shut behind the date, and one that reads it its own way is given a way it keeps', async () => {
  assert.equal(await page.$$eval('#when-cal, .datepicker-dropdown', (n) => n.length), 0);
  assert.match(await value(page, '#when'), /28/);
  assert.equal(await value(page, '#free'), '06/28/2027');
  // And it is still that day once the person has been in the box and out again.
  await page.click('#free');
  await page.click('#email');
  assert.equal(await value(page, '#free'), '06/28/2027');
});

test('a year the page put beside the month is no answer of yours', async () => {
  assert.deepEqual(await Promise.all(['#start-m', '#start-y', '#end-m', '#end-y'].map((s) => value(page, s))), [
    '9',
    '2024',
    '6',
    '2027',
  ]);
});

test('the outline goes round the frame a label sits in, and boxes scrolled out of a panel are still looked at', async () => {
  const lit = (sel) =>
    page.$eval(sel, (el) => {
      for (let n = el; n; n = n.parentElement) if (n.dataset.jtfHl) return n.className || n.localName;
      return '';
    });
  await page.$eval('#email', (el) => el.blur());
  assert.equal(await lit('#last_name'), 'input-wrapper');
  assert.equal(await lit('#offers'), 'input-wrapper');
  // The right to work is far down the panel: in the list of what was filled, as anything on show is.
  assert.equal(await page.$eval('[role="radio"]', (el) => el.getAttribute('aria-checked')), 'true');
  // The last two are far down the panel, out of sight without scrolling it: what they still ask for is said all the same.
  assert.deepEqual(
    (run.left || []).map((x) => x.question),
    [
      'Membership reference', // (Not “Address 2”, starred too: an address with one line has nothing to put there.)
      'What languages do you code in?',
      'Cover letter',
      'Will you be a UK resident on the first day of the programme?',
      'Data Consent',
      'Upload your resume',
    ],
  );
  assert.equal(await page.evaluate(() => !!window.sent), false);
});

test('hearing from them about jobs is an opt-in, though it is headed “Data Consent”', async () => {
  assert.equal(await page.$$eval('[name="dc"]', (n) => n.some((x) => x.checked)), false);
  assert.match(run.left.find((x) => x.question === 'Data Consent').why, /opt-in/);
});

test('an upload the page let go of is said in the page’s own words, whatever its language', () => {
  assert.match(run.left.find((x) => x.question === 'Upload your resume').why, /n'avons pas pu joindre le serveur/);
});

test('an upload that takes its time is waited for, and given its file once', async () => {
  assert.equal(await page.evaluate(() => window.given), 1);
  assert.equal(await page.$eval('#slow-list', (el) => el.textContent), 'ada_cv.pdf');
  assert.ok(!run.left.some((x) => x.question === 'CV'));
});
