// Your school in a form's list of schools: the right one or none, and what is typed to find it (lib/matcher.js).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, opts } = require('./helpers');

const { matcher, fields } = load();

/** The option picked for a school of the profile, written "School @ where its entry says it is", or null. */
function pick(entry, options, extra = {}) {
  const [text, place = ''] = entry.split(' @ ');
  const i = matcher.matchOption(opts(...options), fields.val(text, { kind: 'school', place, ...extra }));
  return i < 0 ? null : options[i];
}

test('schools: the same school however a list spells it, with or without where it is', () => {
  for (const mine of ['University of Glasgow', 'University of Glasgow @ Glasgow, Scotland', 'Glasgow University'])
    for (const theirs of [
      'University of Glasgow',
      'The University of Glasgow',
      'University of Glasgow (The)',
      'Glasgow, University of (UK)',
      'University of Glasgow, Glasgow, United Kingdom',
      'University of Glasgow - Glasgow',
      'University of Glasgow (Scotland)',
      'United Kingdom - University of Glasgow',
      'UNIVERSITY OF GLASGOW, UK',
      'Univ of Glasgow',
    ])
      assert.equal(pick(mine, ['Glasgow Caledonian University', 'Glasgow School of Art', theirs]), theirs, theirs);
  assert.equal(pick('Queen Mary University of London', ['University of London', 'Queen Mary']), 'Queen Mary');
  assert.equal(pick('UCL', ['University of London', 'University College London']), 'University College London');
  const ic = 'Imperial College of Science, Technology and Medicine';
  assert.equal(pick('Imperial College London', ['University of London', ic]), ic);
});

test('schools: another school that shares its name, or only its town, is never taken for yours', () => {
  const none = (mine, ...options) => assert.equal(pick(mine, options), null, `${mine} from ${options.join(' / ')}`);
  none('University of Glasgow', 'Glasgow Caledonian University', 'Glasgow School of Art', 'City of Glasgow College');
  none('University of Oxford', 'Oxford Brookes University');
  none('University of Bath', 'Bath Spa University');
  none('Bath', 'Bath Spa University');
  none('University of Birmingham', 'Birmingham City University', 'University of Alabama at Birmingham');
  none('University of London', 'Queen Mary University of London');
  none('North Carolina State University', 'South Carolina State University');
  none(
    'University of California, San Diego',
    'University of California, Los Angeles',
    'University of California, Davis',
  );
  // The same words the other way round: one in England, one in Toronto.
  none('University of York', 'York University', 'York St John University');
  none('York University @ Toronto, Canada', 'University of York, UK');
  none('Newcastle University @ Newcastle upon Tyne, UK', 'University of Newcastle');
});

test('schools: of several campuses the one in the town or the country of its entry, else none', () => {
  const uk = 'University of Birmingham @ Birmingham, UK';
  assert.equal(pick(uk, ['University of Birmingham Dubai', 'University of Birmingham (Dubai)']), null);
  assert.equal(pick('University of Birmingham', ['University of Birmingham - Dubai']), null, 'a campus abroad');
  assert.equal(
    pick('University of Birmingham @ Dubai, UAE', ['Birmingham City University', 'University of Birmingham Dubai']),
    'University of Birmingham Dubai',
  );
  assert.equal(
    pick('University of Glasgow', ['University of Glasgow - Singapore', 'University of Glasgow - United Kingdom']),
    'University of Glasgow - United Kingdom',
  );
  const michigan = ['University of Michigan - Dearborn', 'University of Michigan - Flint'];
  assert.equal(pick('University of Michigan @ Ann Arbor, MI', michigan), null);
  assert.equal(
    pick('University of Michigan @ Ann Arbor, MI', [...michigan, 'University of Michigan - Ann Arbor']),
    'University of Michigan - Ann Arbor',
  );
  // One of them is yours: "Other" is no answer, it is left for you.
  const other = { fallback: ['Other'], genericOther: true };
  assert.equal(pick('University of Michigan @ Ann Arbor, MI', [...michigan, 'Other'], other), null);
});

test('schools: the list’s own way of saying yours isn’t in it, when it isn’t', () => {
  const other = { fallback: ['Other'], genericOther: true };
  for (const words of [
    'Other',
    'Others',
    'Other University',
    'School Not Listed',
    'My university is not listed',
    'Unlisted',
  ])
    assert.equal(pick('University of Glasgow', ['Glasgow Caledonian University', words], other), words);
  assert.equal(pick('University of Glasgow', ['Other', 'University of Glasgow'], other), 'University of Glasgow');
  assert.equal(pick('University of Glasgow', ['Glasgow Caledonian University', 'Other (non-UK)'], other), null);
});

test('schools: searched by the full name, then by one shorter one', () => {
  const q = (text) => matcher.schoolQueries(text);
  assert.deepEqual(q('University of Glasgow'), ['University of Glasgow', 'Glasgow']);
  assert.deepEqual(q('UCL'), ['University College London', 'UCL']);
  assert.deepEqual(q('University of the West of England'), ['University of the West of England', 'West of England']);
  assert.deepEqual(q('University of Birmingham (Dubai)'), ['University of Birmingham', 'Birmingham']);
  for (const s of ['MIT', 'Eton College', 'ETH Zurich', 'University of California, Berkeley', 'Bath'])
    assert.ok(q(s).length <= 2 && q(s)[0].length >= s.length, `${s}: ${q(s)}`);
});
