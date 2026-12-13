'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');
const { decide, fields } = load();

function applicant() {
  const p = fields.createProfile();
  Object.assign(p.address, { city: 'London', country: 'United Kingdom' });
  Object.assign(p.job, { onsite: 'Yes', relocate: 'Yes', startDate: '2027-06-28' });
  return p;
}

function ask(p, question, jobLocation = '', options = opts('No', 'Yes')) {
  const box = desc(question, { kind: 'select', options });
  const context = { jobContext: true, today: new Date(2026, 9, 2), jobLocation };
  return decide.page([box], p, { context })[0];
}

test('a local office hub needs both local residence and willingness to work there', () => {
  const p = applicant();
  const question = 'Are you able to work full-time on-site (London)?';
  const hub = 'I am located near an office hub';
  const list = opts(hub, 'I am looking for remote only', 'I am open to relocation with assistance');
  const answer = () => ask(p, question, 'Edinburgh', list);
  assert.equal(answer().text, hub);
  list.reverse();
  assert.equal(answer().text, hub);
  list[2].disabled = true;
  assert.equal(answer().text, undefined);
  list[2].disabled = false;
  p.job.onsite = 'No';
  assert.equal(answer().text, undefined);
  p.job.onsite = 'Yes';
  p.address.city = 'Edinburgh';
  assert.equal(answer().text, undefined);
});

test('named office and anchor days check the commute or willingness to move and the on-site preference', () => {
  const p = applicant();
  const houston =
    'This position requires to be onsite at Houston, TX office, are you able to work 5 days per week at the office location?';
  const anchor =
    'We work from our offices on Mondays, Tuesdays and Thursdays. Are you able to commit to working from one of our offices on Anchor Days each week?';
  const offices = 'San Francisco, California / New York, New York';
  assert.equal(ask(p, houston).text, 'Yes');
  assert.equal(ask(p, anchor, offices).text, 'Yes');
  assert.equal(ask(p, anchor).text, undefined);
  p.job.onsite = '';
  assert.equal(ask(p, houston).text, undefined);
  assert.equal(ask(p, anchor, offices).text, undefined);
  p.job.onsite = 'No';
  assert.equal(ask(p, houston).text, 'No');
  assert.equal(ask(p, anchor, offices).text, 'No');
  p.job.onsite = 'Yes';
  p.job.relocate = 'No';
  assert.equal(ask(p, houston).text, 'No');
  assert.equal(ask(p, anchor, offices).text, 'No');
  assert.equal(ask(p, anchor, 'London / New York').text, 'Yes');
});

test('working on site does not establish a move deadline, funding, availability or a commute time', () => {
  const p = applicant();
  for (const condition of [
    'within 30 days',
    'without relocation assistance',
    'at your own expense',
    'on weekends',
    'without accommodation',
  ]) {
    const q = 'Are you able to work full-time on-site in London ' + condition + '?';
    assert.notEqual(ask(p, q).text, 'Yes', condition);
  }
  assert.equal(ask(p, 'Are you able to work full-time on-site in London starting 1 May 2027?').text, 'No');
  assert.equal(ask(p, 'Are you able to commute into the London office within 30 minutes?').text, undefined);
});

test('a state qualifies a named office but a second unrecognised destination can leave a commute unresolved', () => {
  const p = applicant();
  const q = 'Are you based within commutable distance of the work location listed in the job posting?';
  assert.equal(ask(p, q, 'Edinburgh, Scotland / Newbury, England').text, undefined);
  assert.equal(ask(p, q, 'London, England / Edinburgh, Scotland').text, 'Yes');
  Object.assign(p.address, { city: 'Dallas', country: 'United States', state: 'Texas' });
  assert.equal(ask(p, q, 'Houston, Texas').text, 'No');
  assert.equal(ask(p, q, 'Texas').text, undefined);
});
