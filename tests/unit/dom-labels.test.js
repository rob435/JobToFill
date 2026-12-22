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
  // (linkedom makes a text of its own of every &lt;, and has no option.text.)
  win.document.body.normalize();
  if (!('text' in win.HTMLOptionElement.prototype))
    Object.defineProperty(win.HTMLOptionElement.prototype, 'text', {
      get() {
        return this.textContent.trim();
      },
    });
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
const filled = (html, profile = {}, context = {}) => {
  const p = JTF.fields.upgradeProfile(Object.assign(JTF.fields.createProfile(), profile));
  const docs = { 'file.resume': true, 'file.coverLetter': true };
  return JTF.decide
    .page(
      read(html).map((f) => f.desc),
      p,
      { docs, consents: !!context.consents, context: { today: new Date('2026-12-21'), jobContext: true, ...context } },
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

test('What a lone “Acknowledge” agrees to decides whether it is yours to tick (Aprio on Lever)', () => {
  const lever = (asks, option, star = '') => `<li class="application-question custom-question"><div><div
    class="application-label full-width multiple-select"><div class="text">${asks}${star}</div></div><div
    class="application-field full-width"><ul data-qa="checkboxes"><li><label><input type="checkbox"
    name="cards[${option}]" value="${option}"${star && ' required'}><span
    class="application-answer-alternative">${option}</span></label></li></ul></div></div></li>`;
  const required = '<span class="required">✱</span>';
  const home = { address: { city: 'London', country: 'United Kingdom' } };
  const said = (html, person = home) => filled(html, person, { consents: true })[0].slice(0, 2);
  const maryland =
    'MARYLAND APPLICANTS ONLY: Under Maryland law, an employer may not require or demand, as a condition of employment, prospective employment, or continued employment, that an individual submit to or take, a lie detector or similar test. An employer who violates this law is guilty of misdemeanor and subject to a fine not exceeding $100.';
  const massachusetts =
    'MASSACHUSETTS APPLICANTS ONLY: It is unlawful in Massachusetts to require or administer a lie detector test as a condition of employment or continued employment.';
  assert.deepEqual(said(lever(maryland, 'Acknowledge')), ['consent', 'leave']);
  assert.deepEqual(said(lever(massachusetts, 'Acknowledge')), ['consent', 'leave']);
  const there = { address: { city: 'Baltimore', state: 'MD', country: 'United States' } };
  assert.deepEqual(said(lever(maryland, 'Acknowledge'), there), ['consent', 'Acknowledge']);
  // The promise comes last, and one longer than a label is shown is still read to its end.
  const aprio =
    'I acknowledge that Aprio internships are a full‑time commitment, standard business hours, and I confirm that I will not be enrolled in academic courses during the internship period.';
  assert.deepEqual(said(lever(aprio, 'Acknowledgement', required)), ['consent', 'leave']);
  assert.equal(read(lever(aprio, 'Acknowledgement', required))[0].desc.asks, aprio);
  const long = aprio.replace('standard', 'which begin on the first Monday of June and end on the first Friday of August, standard'); // prettier-ignore
  assert.ok(long.length > 230);
  for (const caption of ['Acknowledgement', 'I understand and agree', 'Acknowledge/Confirm', 'I agree to the above'])
    assert.deepEqual(said(lever(long, caption, required)), ['consent', 'leave'], caption);
  // Over a legend the same (Greenhouse's checkboxes), and an offer to write to you, or no AI, is yours to agree to too.
  const legend = (asks) => `<fieldset><legend>${asks}</legend><input type="checkbox" id="q" required><label
    for="q">Acknowledge/Confirm</label></fieldset>`;
  assert.deepEqual(said(legend(long)), ['consent', 'leave']);
  const ads = 'We may keep your details on file and contact you about future opportunities at Aprio.';
  assert.deepEqual(said(lever(ads, 'I agree')), ['optIn', 'leave']);
  assert.deepEqual(said(lever('Please do not use AI to write this application.', 'Acknowledged', required)), [
    'consent',
    'leave',
  ]);
  // What everyone accepts is still ticked.
  for (const everyone of [
    'Your application will be reviewed for one position at a time.', // Belvedere
    'I certify that the information in this application is true and complete.',
  ])
    assert.deepEqual(said(lever(everyone, 'I Understand', required)), ['consent', 'I Understand'], everyone);
});

test('A privacy notice over a lone “I agree” is still ticked, whatever it says it won’t do; a promise under a heading isn’t', () => {
  const over = (...statement) =>
    `<form><div>${statement.map((t) => `<p>${t}</p>`).join('')}<label><input type="checkbox" required> I agree</label></div></form>`;
  const said = (html) => filled(html, {}, { consents: true })[0].slice(0, 2);
  const notice =
    'We take the protection of your personal data seriously. The information you give us in this form is used by our recruitment team to assess your application and is stored securely in the European Economic Area for twelve months.';
  for (const more of [
    'We will never use it for marketing or share it with third parties for advertising.',
    'If you are unsuccessful we may, with your separate consent, keep your details in our talent pool.',
    'We keep records for as long as we must to meet all legal requirements.',
    'You can change your preference at any time by writing to us.',
  ])
    assert.deepEqual(said(over(`${notice} ${more}`)), ['consent', 'I agree'], more);
  // What it does ask for is yours to give, whatever else it promises.
  for (const more of [
    'We will also keep your details in our talent pool and contact you about future opportunities.',
    'We will not sell your details but may contact you about future roles.',
    'We will never sell your data, and I agree to receive marketing emails.',
  ])
    assert.deepEqual(said(over(`${notice} ${more}`)), ['optIn', 'leave'], more);
  for (const mine of [
    'I am able to meet these requirements: weekend work and travel.',
    'I acknowledge that this role is my top preference.',
  ])
    assert.deepEqual(said(over(mine)), ['consent', 'leave'], mine);
  // Aprio's promise in a paragraph under a legend that is only a heading.
  const headed = `<form><fieldset><legend>Acknowledgement</legend><p>I acknowledge that internships are full time and I
    confirm that I will not be enrolled in academic courses during the internship period.</p><label><input
    type="checkbox" required> I acknowledge</label></fieldset></form>`;
  assert.deepEqual(said(headed), ['consent', 'leave']);
});

test('What a statement has you say of yourself over a lone “Acknowledge” is ticked only where it is so', () => {
  const over = (statement) =>
    `<form><div><p>${statement}</p><label><input type="checkbox" required> Acknowledge</label></div></form>`;
  const p = { job: { authorized: 'Yes', sponsorship: 'No', over18: 'Yes', relocate: 'Yes' }, personal: { nationality: 'British' } }; // prettier-ignore
  Object.assign(p, { address: { city: 'London', country: 'United Kingdom' } });
  const said = (statement) =>
    filled(over(statement), p, { consents: true, jobLocation: 'New York, NY' })[0].slice(0, 2);
  // The very words a box of its own is left with.
  for (const no of [
    'I confirm that I do not require visa sponsorship now or in the future.',
    'I confirm that I have the right to work in the United States.',
    'I certify that I have not used AI in this application.',
    'I confirm that I have not worked for Aprio before.',
  ])
    assert.deepEqual(said(no), ['consent', 'leave'], no);
  for (const yes of [
    'I confirm I am over 18 years of age.',
    'I certify that I have not knowingly withheld any information that might affect my application.',
    'I acknowledge that I am not guaranteed an interview.',
    'I certify that the information I have given is true. I have not omitted any material fact.',
    'We may help some candidates obtain a work visa.', // Cirrus Logic
  ])
    assert.deepEqual(said(yes), ['consent', 'Acknowledge'], yes);
});

test('A dropdown and the box under it stand under one heading, however deep the widget goes (Norwest on Greenhouse)', () => {
  const list = (id, label) => `<div class="field-wrapper"><div class="select"><div class="select__container"><label
    id="${id}-label" for="${id}" class="label select__label">${label}<span aria-hidden="true">*</span></label><div
    class="select-shell"><span class="a11yText"></span><div><div class="select__control"><div
    class="select__value-container"><div class="select__placeholder" id="react-select-${id}-placeholder">Select...</div>
    <div class="select__input-container"><input id="${id}" type="text" role="combobox" aria-haspopup="true"
    aria-expanded="false" aria-labelledby="${id}-label"></div></div></div></div></div></div></div></div>`;
  const box = (
    id,
    label,
  ) => `<div class="field-wrapper"><div class="text-input-wrapper"><div class="input-wrapper"><label
    id="${id}-label" for="${id}">${label}</label><input id="${id}" type="text"></div></div></div>`;
  const form = (...fields) => `<div class="application--container"><div class="application--header"><div><h2
    class="section-header">Apply for this job</h2></div></div><form id="application-form"><div
    class="application--questions">${fields.slice(0, 1).join('')}</div><div class="application--questions">${fields.slice(1).join('')}</div></form></div>`;
  const page = form(
    box('first_name', 'First Name'),
    list('question_1', 'Will you now, or in the future, require Norwest to sponsor an employment visa?'),
    box('question_2', 'If yes, please explain'),
  );
  assert.deepEqual(
    read(page).map((f) => f.desc.signals.section),
    Array(3).fill('Apply for this job'),
  );
  const abroad = { job: { authorized: 'Yes', sponsorship: 'No' }, personal: { nationality: 'British' } };
  Object.assign(abroad, { address: { city: 'London', country: 'United Kingdom' } });
  const got = filled(page, abroad, { jobLocation: 'New York, NY' });
  assert.deepEqual(got[2], [
    'job.sponsorshipDetails',
    'I don’t have the right to work in the United States and would need visa sponsorship.',
  ]);
  // A heading of its own over the list and the box together is still theirs.
  const [own, under] = read(`<div><h2>Apply for this job</h2><form>${box('a', 'City')}<div><h3>Your visa</h3>
    ${list('b', 'Do you need sponsorship?')}${box('c', 'If yes, please explain')}</div></form></div>`)
    .slice(1)
    .map((f) => f.desc.signals.section);
  assert.deepEqual([own, under], ['Your visa', 'Your visa']);
});

test('A list’s help is read whole for what a “Yes” lets them do (Point72 on Greenhouse)', () => {
  const point72 = (
    note,
  ) => `<form><div class="field-wrapper"><div class="select__container"><label id="question_1-label"
    for="question_1" class="label select__label">Privacy<span aria-hidden="true">*</span></label><div><div
    class="select__control"><div class="select__placeholder" id="react-select-question_1-placeholder">Select...</div>
    <div class="select__input-container"><input id="question_1" type="text" role="combobox" aria-haspopup="true"
    aria-labelledby="question_1-label" aria-required="true"
    aria-describedby="react-select-question_1-placeholder question_1-error"></div></div></div></div><div
    class="body body__secondary"><div id="question_1-description" class="question-description"><p>${note}</p>
    <p><br>I accept:</p></div></div></div></form>`;
  const ads =
    'By selecting “Yes” below, you consent to Point72 collecting contact information from your candidate application in accordance with our Privacy Policy. As stated in the Privacy Policy, Point72 may use and share this contact information to deliver advertisements or direct messages either directly or indirectly through third party services, including social media. Please review our Privacy Policy <a href="https://point72.com/global-privacy-policy/">here</a> for additional information.';
  assert.deepEqual(filled(point72(ads), {}, { consents: true }), [['optIn', 'leave']]);
  const [privacy] = read(point72(ads));
  assert.ok(privacy.help.length <= 200, 'what the field is taken for hears no more than before');
  assert.match(privacy.desc.note, /to deliver advertisements or direct messages/);
  const plain =
    'By selecting “Yes” below, you confirm that you have read our Privacy Policy, which says how the information in your application is collected, used and kept while your application is being considered, and whom to ask about it.';
  assert.deepEqual(filled(point72(plain), {}, { consents: true }), [['consent', 'Yes']]);
});

test('A field asks the same once it is filled: what it holds is no part of its question', () => {
  const same = (what, html) => {
    const [before] = read(html(''));
    const [after] = read(html('filled'));
    assert.equal(after.q, before.q, what);
    return [before.q, after.desc.required];
  };
  // All Options on BambooHR: the button is named after its label and its choice, over the <select> the label is for.
  const bamboo = (chosen) => `<form><div class="MuiFormControl-root"><div><label for="fab-select111">Country<span
    aria-hidden="true"> *</span></label></div><div class="MuiBox-root"><div class="fab-Select"><div><div><button
    type="button" aria-haspopup="listbox" aria-expanded="false" aria-label="Country ${chosen ? 'United Kingdom' : '–Select–'}"><div
    class="fab-SelectToggle__guts"><div>${chosen ? 'United Kingdom' : '–Select–'}</div></div></button></div></div><select
    class="held" aria-hidden="true" id="fab-select111" name="countryId.value" required><option value=""></option></select>
    </div></div></div></form>`;
  assert.deepEqual(same('All Options', bamboo), ['Country', true]);
  // Advantage Capital on Paylocity: the <label> goes round the whole dropdown.
  const paylocity = (chosen) => `<form><label for="address-country"><span>Country</span><div><div
    class="pcty-input-select-full-container" aria-haspopup="listbox"><div class="pcty-input-select-input-container"><div
    class="css-n6sh4p"><div class="input-select-input-single-value css-rve0pv">${chosen ? 'United Kingdom' : 'United States'}</div><div
    class="pcty-input-select__input"><input aria-autocomplete="list" id="address-country" type="text"></div></div></div></div>
    </div></label></form>`;
  assert.equal(same('Advantage Capital', paylocity)[0], 'Country');
  // CCK Strategies on Paylocity: a label tied to nothing over a box of chips.
  const chip = (t) => `<span class="react-tagsinput-tag">${t}<a class="react-tagsinput-remove"></a></span>`;
  const skills = (chosen) =>
    `<form><div class="form-group"><label>Skills</label><div class="react-tagsinput"><span>${
      chosen ? ['Python', 'Excel', 'SQL', 'Financial modelling'].map(chip).join('') : ''
    }<input type="text" class="react-tagsinput-input" placeholder="Type a skill and press enter" id="info.skills"></span></div></div></form>`;
  assert.equal(same('CCK Strategies', skills)[0], 'Skills');
  // Hypersonica on Lever: the upload's button says the file's name.
  for (const file of ['alex_morgan_cover_letter_hypersonica.pdf', 'Alex Morgan – Letter.docx']) {
    const upload = (
      chosen,
    ) => `<ul><li><div><div class="application-label file-upload"><div class="text">Feel free to upload a
      cover letter here</div></div><div class="application-field"><a href="#" class="upload-file-overlay"><span
      class="filename">${chosen ? file : ''}</span><span class="default-label">Upload file</span><input type="file"
      class="application-file-input" name="cards[39af2c45][field4]"></a></div></div></li></ul>`;
    assert.equal(same('Hypersonica', upload)[0], 'Feel free to upload a cover letter here', file);
  }
  // With its size, or a picture; what a page says to call a file is its question before and after.
  const drop = (words) => (chosen) => `<form><div class="field"><div class="q">${words}</div><div class="drop"><span
    class="name">${chosen ? 'alex_morgan_portfolio.png' : ''}</span><small>${chosen ? '120 KB' : ''}</small><input
    type="file"></div></div></form>`;
  assert.equal(same('a portfolio', drop('Anything else to share?'))[0], 'Anything else to share?');
  const named = 'Please name it Lastname_Firstname_CV.pdf';
  assert.match(same('a file’s name to be', drop(named))[0], /name it Lastname_Firstname_CV\.pdf/);
});

test('A list keeps its star with a second one for small screens beside it (Oxford Economics on Pinpoint)', () => {
  const country = (star) => `<form><div id="address-country"><label class="external-form__label${star}">Country</label>
    <div class="react-select css-b62m3t-container"><div class="react-select__control"><div class="react-select__value-container">
    <div class="react-select__placeholder" id="react-select-2-placeholder">Country</div><div class="react-select__input-container">
    <input class="react-select__input" id="application_form[application][country]" type="text" role="combobox"
    aria-haspopup="true" aria-autocomplete="list" aria-describedby="react-select-2-placeholder"></div></div></div></div>
    <select class="hide-at-sm-block held"><option>Select...</option><option>France</option></select></div>
    <div><label for="city">City</label><input id="city"></div></form>`;
  // On the real pages (Dains, Mountain Warehouse, Menzies) each section is a fieldset with a legend of its own.
  const section = (html) => html.replace('<form>', '<form><fieldset><legend>1. Personal Information</legend>');
  for (const page of [(html) => html, section]) {
    assert.equal(read(page(country(' external-form__label--required')))[0].desc.required, true);
    assert.equal(read(page(country('')))[0].desc.required, false);
  }
});

test('An upload goes by what it is for, never its tile’s own words, tags or ways to apply', () => {
  // Workable (Holiday Extras): the button is one of the upload's labels, and says another thing once the file is in.
  const workable = (
    says,
  ) => `<form><div><span><strong>*</strong></span><span><span id="r_label"><strong>Resume</strong></span>
    </span><div data-role="dropzone"><div><label tabindex="0" role="button" for="input_files_r" id="description_r"
    aria-describedby="r_label">${says}</label> <span>or drag and drop here</span></div><input data-ui="resume"
    id="input_files_r" type="file" aria-labelledby="r_label description_r" required></div></div></form>`;
  for (const says of ['Choose file', 'Replace file']) assert.deepEqual(questions(workable(says)), ['Resume'], says);
  // FilePond on Fillout (Volcore): the question's markup written out as words, then the drop zone's.
  const asks = 'Please upload your CV / resume, and any other files (max 4) you wish to support your application.';
  const note = 'Note that we may require further verification of anything you submit as part of your application';
  const pond = (
    html,
  ) => `<input class="filepond--browser" type="file" id="p1" aria-labelledby="p1-drop" multiple><div><label
    for="p1" id="p1-drop" aria-hidden="true"><div><div class="sr-only">${html}</div><div>Drag &amp; drop a file or <span
    class="sr-only">press <kbd>Enter</kbd> to</span><span>browse</span></div></div></label></div>`;
  const written = `&lt;p&gt;${asks}&lt;/p&gt;&lt;p&gt;&lt;br&gt;&lt;/p&gt;&lt;p&gt;${note}&lt;/p&gt;`;
  assert.deepEqual(questions(pond(written)), [`${asks} ${note}`]);
  // (A question on HTML keeps its tag.)
  assert.deepEqual(questions('<label for="q">What does &lt;div&gt; do?</label><input id="q">'), [
    'What does <div> do?',
  ]);
  // MUI (Arctic Lake): the file it took and "Ready", under a label tied to nothing and the section's heading.
  const arctic = (
    tile,
  ) => `<form><div><h3>Documents</h3><label>Upload CV (PDF) <span>*</span></label><div class="css-o4vy2o">
    <div>${tile}</div><input id="cv-upload" accept=".pdf" type="file"></div></div></form>`;
  const took = '<div><p>alex_morgan_cv_arctic_lake.pdf</p><p>Ready</p></div>';
  for (const tile of ['<p>Click to upload or drag and drop</p>', took])
    assert.deepEqual(questions(arctic(tile)), ['Upload CV'], tile);
  // Breezy (VetsEZ, Voltility): three ways to apply in a row, one of which is this upload.
  const way = (words, star = '') =>
    `<li class="apply-button"><a class="button" href="#"><span>${words}</span>${star}</a></li>`;
  assert.deepEqual(
    questions(`<form><div class="apply-container"><ul class="apply-buttons">${way('Upload Resume', '<span>*</span>')}
      ${way('Use My Indeed Resume')}${way('Apply Using LinkedIn')}</ul></div><div class="section-header"><div
      class="file-input-container"><input id="main-attachment" name="cResume" type="file" required></div></div></form>`),
    ['Upload Resume'],
  );
  // Squarepoint: a label over each tile, which is one too (with a `for`, as linkedom ties no other). The star over the two
  // of them is the CV's.
  const zone = (
    id,
    label,
    star,
    says,
  ) => `<div class="group"><label id="${id}-label" for="${id}">${label}${star}</label><label
    for="${id}" class="zone"><input id="${id}" type="file" class="sr-only" name="${id}"><span>Choose a file<span aria-hidden="true"> or
    drag and drop</span></span>${says}</label></div>`;
  const held = '<span><span>alex_morgan_cover_letter_squarepoint.pdf</span><span>(48.9 KB)</span></span>';
  for (const says of ['<span>PDF, DOC or DOCX, up to 10MB in total</span>', held]) {
    const [cv, letter] =
      read(`<div role="group" aria-labelledby="g"><h3><button type="button"><span id="g">Resume / CV<span
      aria-hidden="true">*</span></span></button></h3>${zone('resume', 'Resume', '<span aria-hidden="true">*</span>', says)}
      ${zone('cover_letter', 'Cover Letter', '', says)}</div>`);
    assert.deepEqual([cv.q, cv.desc.required], ['Resume / CV', true]);
    assert.deepEqual([letter.q, letter.desc.required], ['Cover Letter', false]);
  }
  // What is part of a sentence stays.
  const label = (words) => questions(`<label for="f">${words}</label><input type="file" id="f">`)[0];
  for (const words of ['Please Attach Your File Here', 'Upload Your Supporting Documents', 'Cover Letter Upload'])
    assert.equal(label(words), words);
  assert.equal(label('Curriculum vitae * Upload file (max. 20MB)'), 'Curriculum vitae');
  assert.equal(label('Resume/CV - Remove file Replace file'), 'Resume/CV');
  // …and what would be left with a number, or no name at all.
  for (const words of [
    '1. Upload Documents',
    'Step 3 Upload Documents',
    'Optional Upload File',
    'Other Upload Documents',
  ])
    assert.equal(label(words), words);
});

test('A second label is the name only when it is one, and a tile’s own words stay where nothing else says it', () => {
  const box = (labels) => read(`<div>${labels}<input id="p"></div>`).slice(-1)[0].q;
  // The code beside a phone number, a "None" beside an employer: the label round them is still the box's.
  const code = '<label for="p">Phone number <select><option>+44</option><option>+1</option></select></label>';
  assert.match(box(`${code}<label class="error" for="p">This field is required.</label>`), /^Phone number/);
  assert.match(
    box(
      '<label for="p">Current employer <input type="checkbox" name="n"></label><label for="p">Max 100 characters</label>',
    ),
    /^Current employer/,
  );
  // Its choices are dropped only for a question of the box's own.
  const heard = (own) =>
    box(`<label for="p">How did you hear about us? <input type="radio" name="r" value="a"> Fair <input type="radio"
      name="r" value="b"> Other</label><label for="p">${own}</label>`);
  assert.equal(heard('Please specify'), 'Please specify');
  assert.match(heard('(optional)'), /^How did you hear about us\?/);
  // An upload: the heading over a label that names no document, and a tile that names what the words over it don't.
  const over = (html) => read(`<form><div>${html}</div></form>`)[0].q;
  assert.equal(
    over(
      '<h3>Cover letter</h3><label>Tell us why you want to join us</label><div><p>Drop a file</p><input type="file"></div>',
    ),
    'Cover letter Tell us why you want to join us',
  );
  assert.equal(
    over(
      '<label for="f">Files must be in English</label><label for="f">Passport scan <input id="f" type="file"></label>',
    ),
    'Files must be in English Passport scan',
  );
  // In German and French too: the CV goes in the box under "Lebenslauf", not under "Cliquez pour télécharger".
  const both =
    read(`<form><fieldset><legend>Dokumente *</legend><div><h4>Lebenslauf</h4><div><button type="button">Datei
    hochladen</button><input type="file"></div></div><div><h4>Zeugnisse</h4><div><button type="button">Datei hochladen</button>
    <input type="file"></div></div></fieldset></form>`);
  assert.deepEqual(
    both.map((f) => f.q),
    ['Lebenslauf', 'Zeugnisse'],
  );
  const french = over('<label>CV (PDF) *</label><div><p>Cliquez pour télécharger</p><input type="file"></div>');
  assert.equal(french, 'CV');
  const tile = (words) => questions(`<label for="f">${words}</label><input type="file" id="f">`)[0];
  assert.equal(tile('Anschreiben Datei hierher ziehen oder auswählen'), 'Anschreiben');
  assert.equal(tile('Bitte Dateien hochladen'), 'Bitte Dateien hochladen');
  // Markup written out: a word in bold keeps the sentence whole, and so do its spaces and ampersands.
  assert.deepEqual(
    questions(`<label for="q">&lt;p&gt;Is your &lt;strong&gt;current pay&lt;/strong&gt;, bonus &amp;amp;&amp;nbsp;benefits
      included?&lt;/p&gt;</label><input id="q">`),
    ['Is your current pay, bonus & benefits included?'],
  );
});

test('A star counts for the question it is on: not one that says what stars mean, nor a section’s far over it', () => {
  const upload = '<div><div><label>Portfolio</label><div><input type="file"></div></div></div>';
  const required = (html) => read(html)[0].desc.required;
  assert.equal(required(`<main><p>* Required fields</p><div>${upload}</div></main>`), false);
  assert.equal(required(`<main><p>Fields marked with * are required</p>${upload}</main>`), false);
  assert.equal(
    required(`<main><h3>Documents *</h3><div>${upload}</div></main>`),
    false,
    'five boxes out, past its name',
  );
  // A list that is alone in its fieldset is asked by the legend: no label further out has a say.
  const country = (legend) => `<form><section><label>Fields with a star are required *</label><fieldset>
    <legend>${legend}</legend><div><div><input id="c" type="text" role="combobox" aria-expanded="false"
    aria-haspopup="true" aria-autocomplete="list"></div></div></fieldset></section></form>`;
  assert.equal(required(country('Country')), false);
  assert.equal(required(country('Country *')), true);
  // Unless it is the section's, and the list has a label of its own in it.
  const own = country('1. Where you live').replace('<div><div><input', '<div><label>Country *</label><div><input');
  assert.equal(required(own), true);
});

test('A box asked by a label of its own isn’t asked by the one round the choices over it too (Advantage Capital)', () => {
  // Paylocity: "How did you hear about us?" and its nine radio buttons are in a <label for> the box that follows "Other".
  const option = (
    words,
  ) => `<label aria-labelledby="${words}-l"><div><input name="hear" type="radio" value="${words}"></div>
    <div id="${words}-l">${words}</div></label>`;
  const page = read(`<div><label for="info.how"><span>How did you hear about us?<em>(optional)</em></span><div>
    ${['Company Website', 'LinkedIn', 'Other'].map(option).join('')}</div></label></div><div><label for="info.how"><span>Please
    Specify<em>(optional)</em></span><div><input id="info.how" maxlength="100" type="text"></div></label></div>`);
  const [box] = page.filter((f) => f.kind === 'text');
  assert.equal(box.q, 'Please Specify');
  // …and it is still where you heard of them that goes in.
  const [r] = JTF.matcher.plan(page.map((f) => f.desc)).results.slice(-1);
  assert.equal(r.type, 'job.referralSource');
});

test('How often a salary is paid is named by the salary (Breezy: VetsEZ, Voltility)', () => {
  const page = (options) => `<div class="desired-salary"><h3><span>Desired Salary</span><span class="required"
    title="Required">*</span></h3><input required placeholder="Desired Salary" type="text" name="cSalary"><select name=""
    required>${options.map((o) => `<option value="${o.toLowerCase()}">${o}</option>`).join('')}</select></div>`;
  const [, often] = read(page(['Hourly', 'Weekly', 'Monthly', 'Yearly']));
  assert.deepEqual(
    [often.q, often.desc.asks],
    ['', 'Desired Salary: how often'],
    'only its name for you: no rule reads it',
  );
  assert.equal(read(page(['Manager', 'Yearly']))[1].desc.asks, undefined);
  // Not of a time: a notice period in weeks isn't paid.
  const notice = page(['Day', 'Week', 'Month']).replaceAll('Desired Salary', 'Notice period');
  assert.equal(read(notice)[1].desc.asks, undefined);
});

test('What Fillout stars is required: its uploads and its Yes and No, five boxes in (Volcore)', () => {
  const widget = (
    question,
    star,
    control,
  ) => `<div class="widget-with-label"><div class="fillout-field-label"><div><div><div
    class="ql-editor"><p>${question}${star ? '<span class="fillout-required-asterisk" aria-label="Required question"> *</span>' : ''}</p>
    </div></div></div></div>${control}</div>`;
  const upload = (
    id,
    name,
  ) => `<div><div><div class="filepond--wrapper"><div class="filepond--root"><input type="file" id="${id}"
    aria-labelledby="${id}-drop"><div><label for="${id}" id="${id}-drop" aria-hidden="true"><div><div class="sr-only">${name}</div>
    <div>Drag &amp; drop a file</div></div></label></div></div></div></div></div>`;
  const yesNo = (
    id,
    name,
  ) => `<div data-cy="multiple-choice-component"><div><div aria-label="${name}" role="radiogroup"><div
    role="none">${['Yes', 'No']
      .map(
        (o) => `<div role="none"><div role="none"><div role="radio" aria-checked="false" tabindex="0"
      aria-labelledby="${id}-${o}"><span id="${id}-${o}"><div>${o}</div></span></div></div></div>`,
      )
      .join('')}</div></div></div></div>`;
  const record = 'Do you have a clean criminal record (excluding spent convictions and traffic offenses)?';
  const fields = read(
    `<form>${widget('Please upload your CV / resume', true, upload('a', 'Please upload your CV / resume'))}
    ${widget(record, true, yesNo('b', record))}${widget('Upload a file', false, upload('c', 'Upload a file'))}
    ${widget('Do you drive?', false, yesNo('d', 'Do you drive?'))}</form>`,
  );
  assert.deepEqual(
    fields.map((f) => [f.q, f.desc.required]),
    [
      ['Please upload your CV / resume', true],
      [record, true],
      ['Upload a file', false],
      ['Do you drive?', false],
    ],
  );
});
