// What content/dom.js reads as each field's question on real application pages (on linkedom): the words that ask, never
// a heading, a neighbour's label or what the page keeps out of sight. The markup is the pages' own, cut down.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseHTML } = require('linkedom');
const { load } = require('./helpers');

const JTF = load();
require('../../extension/content/dom.js');

/** Every field of a page: { q, help, kind, options, desc }. A class "held" stands for a style sheet's display: none. */
function read(html, host = 'example.com') {
  const win = parseHTML(`<!doctype html><html lang="en"><body>${html}</body></html>`);
  if (!globalThis.NodeFilter)
    globalThis.NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };
  if (!globalThis.CSS) globalThis.CSS = { escape: (s) => String(s).replace(/([^\w-])/g, '\\$1') };
  Object.assign(win, { CSS: globalThis.CSS, scrollX: 0, scrollY: 0, innerWidth: 1280, innerHeight: 900 });
  win.location = { hostname: host };
  win.getComputedStyle = (el) => ({
    display: el.hidden || el.classList.contains('held') ? 'none' : 'block',
    visibility: 'visible',
    opacity: '1',
    clip: 'auto',
    clipPath: 'none',
    overflow: 'visible',
  });
  const proto = win.Element.prototype;
  const rect = proto.getBoundingClientRect;
  proto.getBoundingClientRect = () => ({ left: 10, top: 10, right: 210, bottom: 40, width: 200, height: 30 });
  try {
    return JTF.dom.collect(win.document).map(({ desc }) => ({
      desc,
      kind: desc.kind,
      q: JTF.matcher.questionText(desc),
      help: desc.signals.describedby || '',
      options: (desc.options || []).map((o) => o.text),
    }));
  } finally {
    proto.getBoundingClientRect = rect;
  }
}
const questions = (html) => read(html).map((f) => f.q);
/** What a fill makes of a page: [type, what goes in or why nothing does]. */
const filled = (html, profile = {}) => {
  const p = JTF.fields.upgradeProfile(Object.assign(JTF.fields.createProfile(), profile));
  const docs = { 'file.resume': true, 'file.coverLetter': true };
  return JTF.decide
    .page(
      read(html).map((f) => f.desc),
      p,
      { docs, context: { today: new Date('2026-12-21'), jobContext: true } },
    )
    .map((e) => [e.type, e.action === 'fill' || e.action === 'upload' ? e.text : e.action]);
};

test('Greenhouse: the question in the note under a heading (Warburg Pincus, Aquatic) is the question', () => {
  const field = (label, note) => `<div class="field-wrapper"><div class="select__container">
    <label id="question_1-label" for="question_1" class="label select__label">${label}<span aria-hidden="true">*</span></label>
    <div class="select-shell"><div class="select__control"><div class="select__placeholder" id="react-select-question_1-placeholder">Select...</div>
    <input id="question_1" type="text" role="combobox" aria-haspopup="true" aria-labelledby="question_1-label"
      aria-describedby="react-select-question_1-placeholder question_1-error"></div></div></div>
    <div class="body body__secondary"><div id="question_1-description" class="question-description"><p>${note}</p></div></div></div>`;
  const [warburg] = read(
    field(
      'Work Authorization',
      'Will you now, or in the future, require sponsorship to legally work in the US? Note, Warburg has the ability to sponsor work authorization.',
    ),
  );
  assert.equal(warburg.q, 'Will you now, or in the future, require sponsorship to legally work in the US?');
  assert.match(warburg.help, /Warburg has the ability to sponsor/);
  assert.equal(warburg.desc.signals.group, 'Work Authorization');
  // A label that asks for itself keeps its note as help.
  const [own] = read(field('What is your GPA?', 'Do you have a transcript? Please convert your GPA to a 4.0 scale.'));
  assert.equal(own.q, 'What is your GPA?');
  assert.match(own.help, /convert your GPA to a 4\.0 scale/);
});

test('A label four sentences long is read to its end, where it asks (CoreTech)', () => {
  const [f] =
    read(`<label for="c">This role requires a UK security clearance and background checks. These include holding
    British Citizenship and 5 years continuous UK residency. Please review the following link carefully to ensure you meet
    the criteria for UK residency and nationality before answering this question
    https://www.gov.uk/check-british-citizenship. Are you a British Citizen?</label>
    <select id="c"><option value="">Select...</option><option value="1">Yes</option><option value="2">No</option></select>`);
  assert.match(f.q, /Are you a British Citizen\?$/);
  assert.ok(f.q.length <= 300);
  assert.match(f.desc.signals.preamble, /5 years continuous UK residency/);
});

test('What the page keeps out of sight is no part of a label (Lever, Breezy, Mercedes AMG HPP)', () => {
  assert.deepEqual(
    questions(`<label for="l">Current location <span class="held">No location found. Try entering a different
      location</span></label><input id="l" type="text">
      <label for="g">Graduation Year * <span class="held">A response is required</span></label><input id="g" type="text">
      <label for="e">Email <span>(required)</span> <span class="unique">453f2c0e</span></label><input id="e" type="email">`),
    ['Current location', 'Graduation Year', 'Email'],
  );
});

test('Breezy: a box is named by the last heading over it, not by the empty sections before', () => {
  const [f] = questions(`<form><div><h3>Experience</h3><h3>Work History</h3><h3>Education</h3>
    <h3>Experience Summary</h3><div><textarea name="cSummary"></textarea></div></div>
    <label for="z">Name</label><input id="z" type="text"></form>`);
  assert.equal(f, 'Experience Summary');
});

test('A lone “Yes” box answers the words over it (Harrison Street on Lever)', () => {
  const [f] =
    read(`<form><div class="application-question"><div class="application-label">Are you in your penultimate or
    final year of university?</div><div class="application-field"><ul><li><label><input type="checkbox" name="cards[1]"
    value="Yes"><span>Yes</span></label></li></ul></div></div></form>`);
  assert.equal(f.q, 'Are you in your penultimate or final year of university?');
  assert.deepEqual(f.options, ['Yes']);
});

test('Workable: boxes drawn as ARIA checkboxes over native ones are one question', () => {
  const box = (id, t) => `<label for="cb_${id}"><div role="checkbox" aria-checked="false" aria-labelledby="t_${id}">
    <input id="cb_${id}" type="checkbox" name="CA_1" aria-hidden="true" value="${id}"></div><span id="t_${id}">${t}</span></label>`;
  const fields = read(`<form><fieldset><legend>Which offices would you consider?</legend>
    ${box(1, 'London')}${box(2, 'Paris')}${box(3, 'Milan')}</fieldset></form>`);
  assert.equal(fields.length, 1);
  assert.equal(fields[0].kind, 'checkboxes');
  assert.equal(fields[0].q, 'Which offices would you consider?');
  assert.deepEqual(fields[0].options, ['London', 'Paris', 'Milan']);
});

test('SurveyMonkey: a list with its “Other (please specify)” box is one question, and the box is that one’s', () => {
  const box = (id, t) => `<div><label for="${id}"><input type="checkbox" id="${id}" aria-labelledby="${id}-label"
    name="question-field-1" value="${id}"><span id="${id}-label">${t}</span></label></div>`;
  const page = `<fieldset><legend><div>12. How did you hear about this event?</div></legend>
    ${box(11, 'Internet')}${box(12, 'LinkedIn')}${box(13, 'Employer Website')}
    <div><label for="other_1"><input type="checkbox" id="other_1" aria-labelledby="other_1-label" value="1"><span
      id="other_1-label">Other (please specify)</span></label>
    <input type="text" id="other_1-field" aria-labelledby="other_1" tabindex="-1"></div></fieldset>`;
  const fields = read(page);
  assert.deepEqual(
    fields.map((f) => [f.kind, f.q]),
    [
      ['checkboxes', 'How did you hear about this event?'],
      ['text', 'Other (please specify)'],
    ],
  );
  assert.deepEqual(filled(page, { job: { referralSource: 'Trackr' } }), [
    ['job.referralSource', 'Other (please specify)'],
    ['job.referralSource', 'Trackr'],
  ]);
});

test('Pinpoint: a hidden “… yes” and “… no” per radio is no part of the question', () => {
  const radio = (
    v,
    t,
  ) => `<div><div id="a-${v}">Do you require any special requirements that we may need to be aware of?
    ${v}</div><input type="radio" id="r-${v}" name="q" aria-labelledby="a-${v}" value="${v}"><label for="r-${v}">${t}</label></div>`;
  const [f] =
    read(`<div><label for="none">Do you require any special requirements that we may need to be aware of?</label>
    <div>${radio('yes', 'Yes')}${radio('no', 'No')}</div></div>`);
  assert.equal(f.q, 'Do you require any special requirements that we may need to be aware of?');
});

test('Uploads: a legend about another document, and a drop zone’s own words, are not what one is for', () => {
  // Squarepoint: "Cover Letter" inside the fieldset of "Resume / CV".
  assert.deepEqual(
    filled(`<fieldset><legend>Resume / CV</legend><label for="r">Resume / CV</label><input type="file" id="r">
      <div><label for="c">Cover Letter</label><input type="file" id="c"></div></fieldset>`),
    [
      ['file.resume', 'file.resume'],
      ['file.coverLetter', 'file.coverLetter'],
    ],
  );
  // Lidl's "CV" and "Cover letter", each over a "Browse or drop a file".
  const zone = (title, id) => `<section><h3>${title}</h3><div><label for="${id}">Browse or drop a file</label>
    <input type="file" id="${id}"></div></section>`;
  assert.deepEqual(filled(zone('CV', 'f1') + zone('Cover letter', 'f2')), [
    ['file.resume', 'file.resume'],
    ['file.coverLetter', 'file.coverLetter'],
  ]);
  // Eurazeo on Tally: one heading over two uploads, the second with no name of its own.
  assert.deepEqual(
    filled(`<h3 id="h1">Upload your resume and cover letter</h3><div><input type="file" aria-labelledby="h1"></div>
      <div><input type="file" aria-label="Untitled file upload field"></div>`),
    [
      ['file.resume', 'file.resume'],
      ['file.coverLetter', 'file.coverLetter'],
    ],
  );
});

test('Husco: the only CV upload, over a button and marked “*”, is required; the form wants the CV there', () => {
  const upload = (mark) => `<div><div class="flex">To save you time when applying for this role, we will pre-fill your
    application form with information from your CV. </div><div class="flex"><div class="cvBlock">Please upload your CV
    <span class="asterisk">${mark}</span></div></div><div class="flex"><div><button>upload</button><input type="file"
    accept=".pdf" class="d-none"></div></div></div>`;
  assert.deepEqual(filled(upload('*')), [['file.resume', 'file.resume']]);
  assert.deepEqual(filled(upload('')), [[null, 'none']], 'offered only to fill the form in, it stays empty');
  // William Grant & Sons' first box, the same.
  const reader = (mark) => `<label for="cv_file_upload">Upload a Resume to create your profile automatically
    <span class="error">${mark}</span></label><input type="file" id="cv_file_upload">`;
  assert.deepEqual(filled(reader('*')), [['file.resume', 'file.resume']]);
  assert.deepEqual(filled(reader('')), [[null, 'none']]);
});

test('Tally: a heading over “First Name” and “Last Name” boxes never puts a summary in the first', () => {
  const p = { personal: { firstName: 'Ada', lastName: 'Lovelace' }, summary: 'Mathematics student.' };
  const page = `<h3 id="h2">Tell us a bit more about yourself</h3><div><input type="text" aria-labelledby="h2"
    placeholder="First Name"></div><div><input type="text" aria-label="Last Name" placeholder="Last Name"></div>`;
  assert.deepEqual(filled(page, p), [
    ['name.first', 'Ada'],
    ['name.last', 'Lovelace'],
  ]);
  // Without that, it is the summary's.
  const [plain] = filled(`<label for="t">Tell us a bit about yourself</label><textarea id="t"></textarea>`, p);
  assert.deepEqual(plain, ['summary', 'Mathematics student.']);
});

test('Buttons, links and prompts beside a box are not its name', () => {
  // William Grant's "Check all", TikTok's "Forgot password?", Oppenheimer's "Optional", a page's own <style>.
  assert.deepEqual(
    questions(`<div><div>Check all &amp; Check all recommended</div>
      <label><input type="checkbox" name="t[]" value="1">I have read and agree to the Terms and Conditions</label>
      <label><input type="checkbox" name="t[]" value="2">I have read and agree to the Privacy Policy</label></div>`),
    [''],
  );
  assert.deepEqual(
    questions(
      `<form><div><div><input type="password" placeholder="Password"></div><div><a href="#">Forgot password?</a></div></div></form>`,
    ),
    ['Password'],
  );
  assert.deepEqual(questions(`<div><input type="tel" placeholder="Mobile Phone"><span>Optional</span></div>`), [
    'Mobile Phone',
  ]);
  // WordPress's unlabelled list, its question the first choice.
  const [list] = read(`<div><select name="job"><option value="">Job Applying For</option><option>2028 Summer Analyst -
    Restructuring</option><option>2027 Full Time Associate</option></select></div>`);
  assert.equal(list.q, 'Job Applying For');
  assert.deepEqual(
    list.desc.options.map((o) => !!o.disabled),
    [true, false, false],
    'its own name is no answer to it (Ensis Partners: once chosen, and outlined as the AI’s)',
  );
});

test('A field goes by the words printed over it, not what it holds, its icon or its unit', () => {
  // Pinpoint (Dains, Oxford Economics, OCU): react-select shows its choice before its input, under a <label> tied to
  // nothing.
  const pinpoint = (
    shown,
  ) => `<div id="address-country"><label class="external-form__label"><span>Country *</span></label>
    <div class="react-select"><span class="a11yText"></span><div class="react-select__control"><div
    class="react-select__value-container">${shown}<div class="react-select__input-container"><input id="app[country]"
    role="combobox" aria-autocomplete="list" type="text" value=""></div></div><div class="react-select__indicators"></div>
    </div></div></div><div><label for="a1">Address Line 1</label><input id="a1"></div>`;
  const chosen = '<div class="react-select__single-value css-qc6sy-singleValue">United Kingdom</div>';
  for (const shown of ['', chosen]) {
    const [country] = read(pinpoint(shown));
    assert.deepEqual([country.q, country.desc.required], ['Country', true]);
  }
  // Pinpoint's Menzies: "Date of Birth" over three lists that start "Day", "Month" and "Year".
  const part = (name) => `<select name="dob(${name})"><option value="">${name}</option><option>1</option></select>`;
  assert.deepEqual(
    questions(`<div><label for="dob"><span>Date of Birth</span></label><div><div class="date-select">${part('Day')}
      ${part('Month')} ${part('Year')}</div></div></div>`),
    ['Date of Birth', 'Date of Birth', 'Date of Birth'],
  );
  // HubSpot (G-Research): the note between the question and its three boxes is no question.
  const box = (id, name) =>
    `<label id="${id}-l"><span>${name}</span><input id="${id}" aria-labelledby="${id}-l"></label>`;
  assert.deepEqual(
    questions(`<div><div id="g-l"><span>Expected Graduation Date (Select)</span><span>*</span></div><div>If exact date is
      unknown, please select 1st of the relevant month</div><div role="group" aria-labelledby="g-l">${box('d', 'Day')}
      <span>-</span>${box('m', 'Month')}<span>-</span>${box('y', 'Year')}</div></div>`),
    Array(3).fill('Expected Graduation Date (Select)'),
  );
  // Breezy (VetsEZ): the currency beside a pay box.
  assert.equal(
    questions(`<div><h3><span>Desired Salary</span></h3><span>US Dollar ($)</span><input placeholder="Desired Salary"
      name="cSalary"><select name=""><option value="hourly">Hourly</option><option>Yearly</option></select></div>`)[0],
    'Desired Salary',
  );
  // Husco: a tick box drawn by an icon font, whose glyph is a word.
  const [agree] =
    read(`<div><input tabindex="0" aria-label="I agree" role="checkbox" type="checkbox"><div></div><i aria-hidden="true"
    class="v-icon material-icons">check_box_outline_blank</i></div>`);
  assert.deepEqual([agree.q, agree.options], ['I agree', ['I agree']]);
});

test('A lone “I Understand” is said by what is agreed to over it', () => {
  const lever = (asks, option) => `<ul><li class="application-question"><div><div class="application-label"><div
    class="text">${asks}<span class="required">✱</span></div></div><div class="application-field"><ul><li><label><input
    type="checkbox" name="cards[1]" required><span>${option}</span></label></li></ul></div></div></li></ul>`;
  const names = (html) => read(html).map((f) => [f.q, f.desc.asks]);
  const belvedere = 'Your application will be reviewed for one position at a time.';
  assert.deepEqual(names(lever(belvedere, 'I Understand')), [['I Understand', belvedere]]);
  // One that says itself what it is keeps its own words.
  const own = 'I agree to the processing of my personal data for this application';
  assert.deepEqual(names(lever('Privacy', own)), [[own, undefined]]);
});
