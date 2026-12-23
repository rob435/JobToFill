'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { of } = require('../../extension/lib/form-address.js');

test('form address: the boards that keep the form on a page of its own are opened there', () => {
  const lever = 'https://jobs.lever.co/acme/1b2c3d4e-0000-4000-8000-1234567890ab';
  assert.equal(of(lever), `${lever}/apply`);
  assert.equal(of(`${lever}/?utm_source=trackr`), `${lever}/apply?utm_source=trackr`, 'its query stays');
  assert.equal(of('https://jobs.eu.lever.co/acme/9f'), 'https://jobs.eu.lever.co/acme/9f/apply');
  assert.equal(of('https://jobs.ashbyhq.com/acme/77aa'), 'https://jobs.ashbyhq.com/acme/77aa/application');
  assert.equal(of('https://apply.workable.com/acme/j/AB12CD34/'), 'https://apply.workable.com/acme/j/AB12CD34/apply/');
  assert.equal(of('https://acme.breezy.hr/p/0a1b-analyst'), 'https://acme.breezy.hr/p/0a1b-analyst/apply');
});

test('form address: a form already there, a company’s list of jobs and every other site stay as they are', () => {
  for (const url of [
    'https://jobs.lever.co/acme/1b2c3d4e/apply',
    'https://jobs.lever.co/acme/1b2c3d4e/thanks',
    'https://jobs.lever.co/acme',
    'https://jobs.ashbyhq.com/acme/77aa/application',
    'https://jobs.ashbyhq.com/acme',
    'https://apply.workable.com/acme/',
    'https://apply.workable.com/acme/j/AB12CD34/apply/',
    'https://acme.breezy.hr/',
    'https://job-boards.greenhouse.io/acme/jobs/123456',
    'https://acme.wd3.myworkdayjobs.com/en-GB/Careers/job/London/Analyst_JR1234',
    'https://notjobs.lever.co.example.com/acme/1',
    'not an address',
    '',
  ])
    assert.equal(of(url), url);
});
