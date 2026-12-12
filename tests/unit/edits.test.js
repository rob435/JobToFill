'use strict';
// The settings page saves only its own edits, onto the profile as stored now (extension/lib/profile-edits.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');
const { fields } = load();
const { mergeEdits, same } = require('../../extension/lib/profile-edits.js');

/** A profile with two education entries and two custom answers, as the settings page read it. */
function stored() {
  const p = fields.createProfile('Me');
  p.personal.firstName = 'Ada';
  p.skills = 'Python';
  p.education = [
    { ...fields.blankEducation(), school: 'University of Cambridge', degree: 'BSc' },
    { ...fields.blankEducation(), school: 'Imperial College London', degree: 'MSc' },
  ];
  p.customAnswers = [
    { id: 'a1', question: 'clearance', answer: 'No' },
    { id: 'a2', question: 'weekends', answer: 'Yes' },
  ];
  return fields.upgradeProfile(p);
}

test('a value edited here goes onto what was saved elsewhere meanwhile, which stays', () => {
  const base = stored();
  // Settings: a middle name. Popup › Learn from this page, meanwhile: skills and a new custom answer.
  const mine = structuredClone(base);
  mine.personal.middleName = 'Augusta';
  const theirs = structuredClone(base);
  theirs.skills = 'Python, Haskell';
  theirs.customAnswers.push({ id: 'learned', question: 'favourite engine', answer: 'Analytical' });
  const out = mergeEdits(base, mine, theirs);
  assert.equal(out.personal.middleName, 'Augusta');
  assert.equal(out.personal.firstName, 'Ada');
  assert.equal(out.skills, 'Python, Haskell');
  assert.deepEqual(
    out.customAnswers.map((a) => a.id),
    ['a1', 'a2', 'learned'],
  );
  // Nothing edited here: exactly what is stored. Nothing changed there: exactly the page's copy.
  assert.equal(mergeEdits(base, structuredClone(base), theirs), theirs);
  assert.equal(mergeEdits(base, mine, structuredClone(base)), mine);
});

test('a value both changed is this page’s, the one the person sees', () => {
  const base = stored();
  const mine = structuredClone(base);
  mine.skills = 'Python, SQL';
  const theirs = structuredClone(base);
  theirs.skills = 'Python, Haskell';
  theirs.personal.lastName = 'Lovelace';
  const out = mergeEdits(base, mine, theirs);
  assert.equal(out.skills, 'Python, SQL');
  assert.equal(out.personal.lastName, 'Lovelace');
});

test('custom answers go by id: removed, edited and added on either side', () => {
  const base = stored();
  // Here: "clearance" removed, "weekends" reworded, one added.
  const mine = structuredClone(base);
  mine.customAnswers.splice(0, 1);
  mine.customAnswers[0].answer = 'Yes, most weekends';
  mine.customAnswers.push({ id: 'mine', question: 'notice', answer: 'Two weeks' });
  // Elsewhere: "clearance" answered anew (Learn's "replaces"), "weekends"' question changed, one added.
  const theirs = structuredClone(base);
  theirs.customAnswers[0].answer = 'SC';
  theirs.customAnswers[1].question = 'weekends | saturdays';
  theirs.customAnswers.push({ id: 'theirs', question: 'relocate', answer: 'Yes' });
  const out = mergeEdits(base, mine, theirs);
  assert.deepEqual(out.customAnswers, [
    { ...base.customAnswers[1], question: 'weekends | saturdays', answer: 'Yes, most weekends' },
    { id: 'mine', question: 'notice', answer: 'Two weeks' },
    { id: 'theirs', question: 'relocate', answer: 'Yes' },
  ]);
  // An answer removed elsewhere stays removed unless this page changed it.
  const gone = structuredClone(base);
  gone.customAnswers.splice(1, 1);
  const edited = structuredClone(base);
  edited.personal.firstName = 'Augusta Ada';
  assert.deepEqual(
    mergeEdits(base, edited, gone).customAnswers.map((a) => a.id),
    ['a1'],
  );
});

test('education entries moved here keep what was filled in elsewhere, by where each one came from', () => {
  const base = stored();
  // Here: the two entries swapped (↑ on the second). The page knows where each entry object came from.
  const mine = structuredClone(base);
  mine.education.reverse();
  // Elsewhere (Learn from this page): Cambridge's empty location filled in.
  const theirs = structuredClone(base);
  theirs.education[0].location = 'Cambridge, UK';
  const out = mergeEdits(base, mine, theirs);
  assert.deepEqual(
    out.education.map((e) => [e.school, e.location]),
    [
      ['Imperial College London', ''],
      ['University of Cambridge', 'Cambridge, UK'],
    ],
  );
  // An entry added here is kept as it is, beside an edit made elsewhere to one already there.
  const added = structuredClone(base);
  added.education.push({ ...fields.blankEducation(), id: 'new-row', school: 'Open University' });
  const out2 = mergeEdits(base, added, theirs);
  assert.deepEqual(
    out2.education.map((e) => e.school),
    ['University of Cambridge', 'Imperial College London', 'Open University'],
  );
  assert.equal(out2.education[0].location, 'Cambridge, UK', 'a new school keeps a simultaneous edit to the original');
  // Edited in place here, both edits land.
  const inPlace = structuredClone(base);
  inPlace.education[1].gpa = 'Distinction';
  const out3 = mergeEdits(base, inPlace, theirs);
  assert.deepEqual(
    out3.education.map((e) => [e.location, e.gpa]),
    [
      ['Cambridge, UK', ''],
      ['', 'Distinction'],
    ],
  );
});

test('same() compares stored values, not object identity or key order', () => {
  assert.ok(same({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 }));
  assert.ok(same({ a: 1, gone: undefined }, { a: 1 }));
  assert.ok(!same({ a: 1 }, { a: '1' }));
  assert.ok(!same([1, 2], [2, 1]));
  assert.ok(!same(null, {}));
});

test('everyday identity, delivery instructions and billing fields merge cleanly across concurrent edits', () => {
  // Legacy profile where `billing` was absent in `base`: concurrent additions on both sides combine cleanly.
  const base = stored();
  delete base.billing;
  const mine = structuredClone(base);
  mine.personal.username = 'ada_l';
  mine.personal.displayName = 'Ada';
  mine.address.deliveryInstructions = 'Leave with concierge';
  mine.billing = { sameAsShipping: false, line1: '10 Fleet Street' };

  const theirs = structuredClone(base);
  theirs.personal.organization = 'Analytical Engines Ltd';
  theirs.billing = { sameAsShipping: false, postalCode: 'EC4Y 1AA' };

  const out = mergeEdits(base, mine, theirs);
  assert.equal(out.personal.username, 'ada_l');
  assert.equal(out.personal.displayName, 'Ada');
  assert.equal(out.personal.organization, 'Analytical Engines Ltd');
  assert.equal(out.address.deliveryInstructions, 'Leave with concierge');
  assert.deepEqual(out.billing, { sameAsShipping: false, line1: '10 Fleet Street', postalCode: 'EC4Y 1AA' });

  // Current profile with `billing` already present: key-by-key concurrent edits and re-ticking "same as shipping".
  const base2 = structuredClone(out);
  const mine2 = structuredClone(base2);
  Object.assign(mine2.billing, { sameAsShipping: true, line2: 'Suite 4' });
  const theirs2 = structuredClone(base2);
  Object.assign(theirs2.billing, { city: 'London' });
  const out2 = mergeEdits(base2, mine2, theirs2);
  assert.deepEqual(out2.billing, {
    sameAsShipping: true,
    line1: '10 Fleet Street',
    line2: 'Suite 4',
    postalCode: 'EC4Y 1AA',
    city: 'London',
  });
});

test('saved answers metadata (scope, host, matchMode, source, updatedAt) merges by id without clobbering', () => {
  const base = stored();
  base.customAnswers[0] = {
    id: 'a1',
    question: 'T-shirt size',
    answer: 'M',
    scope: 'any',
    host: '',
    matchMode: 'smart',
    source: 'manual',
    updatedAt: '2026-11-01T00:00:00.000Z',
  };
  const mine = structuredClone(base);
  mine.customAnswers[0].scope = 'host';
  mine.customAnswers[0].host = 'events.example.com';
  mine.customAnswers[0].matchMode = 'exact';

  const theirs = structuredClone(base);
  theirs.customAnswers[0].answer = 'L';
  theirs.customAnswers[0].updatedAt = '2026-11-29T10:00:00.000Z';
  theirs.customAnswers.push({
    id: 'learned-tz',
    question: 'Time zone',
    answer: 'Europe/London',
    scope: 'any',
    host: '',
    matchMode: 'smart',
    source: 'learned',
    updatedAt: '2026-11-29T10:01:00.000Z',
  });

  const out = mergeEdits(base, mine, theirs);
  assert.deepEqual(out.customAnswers[0], {
    id: 'a1',
    question: 'T-shirt size',
    answer: 'L',
    scope: 'host',
    host: 'events.example.com',
    matchMode: 'exact',
    source: 'manual',
    updatedAt: '2026-11-29T10:00:00.000Z',
  });
  assert.equal(out.customAnswers.at(-1).id, 'learned-tz');
  assert.equal(out.customAnswers.at(-1).source, 'learned');
});

test('two settings tabs upgrade the same rows identically, even with missing or duplicate identifiers', () => {
  const raw = {
    id: 'old',
    name: 'Old',
    education: [{ school: 'Alpha' }, { school: 'Beta', id: 'legacy-education-0' }],
    experience: [
      { id: 'same', company: 'First' },
      { id: 'same', company: 'Second' },
    ],
    customAnswers: [
      { question: 'Where?', answer: 'London' },
      { question: 'When?', answer: 'Tomorrow' },
    ],
  };
  const first = fields.upgradeProfile(structuredClone(raw));
  const second = fields.upgradeProfile(structuredClone(raw));
  assert.deepEqual(first, second);
  for (const key of ['education', 'experience', 'customAnswers']) {
    assert.equal(new Set(first[key].map((row) => row.id)).size, 2);
    assert.ok(first[key].every((row) => row.id));
  }
  assert.deepEqual(fields.upgradeProfile(structuredClone(first)), first);
});
test('a simultaneous insertion and removal cannot redirect a pending employer phone number', () => {
  const base = fields.upgradeProfile({
    id: 'p',
    experience: [{ company: 'Alpha' }, { company: 'Beta' }, { company: 'Gamma' }],
  });
  const here = structuredClone(base),
    elsewhere = structuredClone(base);
  here.experience[1].employerPhone = '020 7946 0123';
  elsewhere.experience.shift();
  elsewhere.experience.reverse();
  elsewhere.experience.push({ ...fields.blankExperience(), id: 'new', company: 'Delta' });
  const saved = mergeEdits(base, here, elsewhere);
  assert.deepEqual(
    saved.experience.map((e) => [e.company, e.employerPhone]),
    [
      ['Gamma', ''],
      ['Beta', '020 7946 0123'],
      ['Delta', ''],
    ],
  );
});
