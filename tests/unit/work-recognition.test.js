'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');
const { fields, decide } = load();
const context = { today: new Date(2026, 9, 2), jobContext: true };
const run = (p, d, title = '', consents = false) => decide.page([d], p, { context, planOpts: { title }, consents })[0];
const choice = (question) => desc(question, { kind: 'select', options: opts('No', 'Yes') });
const job = (title) => ({ company: 'Example', title, startDate: '2025-06', endDate: '2025-08', current: false });

test('a trading-firm question needs direct evidence and rejects contradictory work records', () => {
  const d = choice('Do you have relevant internship experience at a proprietary trading firm?');
  const p = fields.createProfile();
  p.experience = [job('Equity research intern')];
  p.summary = 'My only internship was in equity research. Interested in proprietary trading.';
  assert.equal(run(p, d).text, undefined);
  p.summary = 'I have never interned at a proprietary trading firm.';
  assert.equal(run(p, d).text, 'No');
  p.experience.push(job('Proprietary trading internship'));
  assert.equal(run(p, d).text, undefined);
  p.summary = '';
  assert.equal(run(p, d).text, 'Yes');
  for (const patch of [
    { company: '' },
    { current: true },
    { endDate: '' },
    { endDate: '2026-10' },
    { startDate: '2025-09' },
  ]) {
    p.experience = [{ ...job('Prop trading summer intern'), ...patch }];
    assert.equal(run(p, d).text, undefined);
  }
  p.experience = [];
  p.summary = 'I interned at a proprietary trading firm.';
  assert.equal(run(p, d).text, 'Yes');
  p.job.experienceNotes = 'I have never interned at a proprietary trading firm.';
  assert.equal(run(p, d).text, undefined);
  p.summary = '';
  assert.equal(run(p, d).text, 'No');
  d.options = opts('No, I have no work experience at all', 'Yes');
  assert.equal(run(p, d).text, undefined);
  d.options = [{ text: 'No', disabled: true }, ...opts('Yes', 'No, I have no qualifications')];
  assert.equal(run(p, d).text, undefined);
  assert.equal(run(p, choice('Do you have relevant internship experience at a hedge fund?')).text, undefined);
});

test('a completed placement must be in the discipline of the role being applied for', () => {
  const p = fields.createProfile();
  const d = choice(
    'Have you completed at least one internship, apprenticeship, or comparable work experience in the field you are applying for?',
  );
  const answer = (title) => run(p, d, title).text;
  p.experience = [job('Software engineer intern')];
  assert.equal(answer('Software Engineering Intern'), 'Yes');
  assert.equal(answer('Information Security Engineer Intern'), undefined);
  assert.equal(answer('Software Engineer and Data Scientist'), undefined);
  assert.equal(answer('Summer Analyst Intern'), undefined);
  assert.equal(answer(''), undefined);
  p.summary = 'I have no software engineering or information security work experience.';
  assert.equal(answer('Software Engineer Intern'), undefined);
  assert.equal(answer('Information Security Engineer Intern'), 'No');
  p.experience = [job('Equity Research Intern')];
  assert.equal(answer('Software Engineer Intern'), 'No');
  assert.equal(answer('Equity Research Summer Analyst'), 'Yes');
  assert.equal(answer('Data Science Intern'), undefined);
  p.summary = '';
  p.experience = [job('Software engineering recruiter intern')];
  assert.equal(answer('Software Engineering Intern'), undefined);
  p.job.experienceNotes = 'I completed a software engineering internship.\nI have no data science work experience.';
  assert.equal(answer('Software Engineer Intern'), 'Yes');
  assert.equal(answer('Data Science Intern'), 'No');
  assert.equal(answer('Information Security Intern'), undefined);
});

test('employment obligations in the help text require both facts and cannot imply broader restrictions', () => {
  const p = fields.createProfile();
  const box = (describedby) => desc({ label: 'Employment Obligations', describedby });
  const d = box('Do you have a Notice Period and/or Non-Compete?');
  p.job.nonCompete = 'No';
  assert.equal(run(p, d).text, undefined);
  p.job.noticePeriod = 'None';
  assert.equal(run(p, d).text, 'I have no notice period or non-compete agreement.');
  p.job.noticePeriod = 'Two weeks';
  assert.match(run(p, d).text, /Two weeks.*No/);
  assert.equal(run(p, box('Do you have any conflicts of interest?')).text, undefined);
  assert.equal(run(p, box('')).text, undefined);
  p.job.nonCompete = '';
  assert.equal(run(p, d).text, undefined);
});

test('reference instruction receipts follow the acknowledgement setting and never disclose names', () => {
  const p = fields.createProfile();
  p.personal.firstName = 'Alex';
  const prompt = (question, options) => desc({ question, section: 'References' }, { kind: 'radio', options });
  const q = 'Please provide professional references below';
  const d = prompt(q, opts('I have read this'));
  assert.equal(run(p, d).action, 'consent');
  assert.equal(run(p, d, '', true).text, 'I have read this');
  assert.equal(run(p, prompt(q, opts('Yes', 'No')), '', true).action, 'leave');
  assert.equal(run(p, prompt('Name', opts('I have read this')), '', true).action, 'leave');
  assert.equal(run(p, desc({ label: 'First name', section: 'References' }), '', true).text, undefined);
});
