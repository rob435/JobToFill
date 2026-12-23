'use strict';
// Was the application sent? The pages recruiting systems show once it went (tests/fixtures/sent, from the live sites where
// a confirmation can be opened by its address), and pages that use the same words of something else.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseHTML } = require('linkedom');
const { load } = require('./helpers');
load();
const A = require('../../extension/lib/applied.js');

const page = (name) =>
  parseHTML(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'sent', `${name}.html`), 'utf8')).document;
const html = (body) => parseHTML(`<!doctype html><html><body>${body}</body></html>`).document;
const UUID = '0f4a1a5e-7f3e-4d55-9d2e-1f8c6c1f2a11';

test('applied: a recruiting system’s own confirmation address says it by itself', () => {
  for (const url of [
    'https://job-boards.greenhouse.io/acme/jobs/7012001/confirmation',
    'https://boards.eu.greenhouse.io/acme/jobs/7012001/confirmation?gh_src=x',
    'https://job-boards.greenhouse.io/embed/job_app/confirmation?for=acme&token=7012001',
    `https://jobs.lever.co/acme/${UUID}/thanks`,
    `https://jobs.eu.lever.co/acme/${UUID}/thanks`,
    'https://acme.wd3.myworkdayjobs.com/en-GB/Careers/jobTasks/completed/application',
    'https://acme.wd3.myworkdayjobs.com/Careers/login?Job_Application_ID=abc123',
  ])
    assert.equal(A.byAddress(url), true, url);
  for (const url of [
    'https://job-boards.greenhouse.io/acme/jobs/7012001',
    'https://job-boards.greenhouse.io/confirmation/jobs/7012001',
    `https://jobs.lever.co/acme/${UUID}/apply`,
    'https://jobs.lever.co/thanks',
    'https://acme.wd3.myworkdayjobs.com/Careers/jobTasks/completed',
    'https://acme.com/careers/7012001/confirmation', // an employer's own address says nothing by itself
    'https://greenhouse.io.evil.example/acme/jobs/7012001/confirmation',
    'not an address',
  ])
    assert.equal(A.byAddress(url), false, url);
  assert.deepEqual(
    A.confirmation(page('greenhouse'), { url: 'https://job-boards.greenhouse.io/acme/jobs/7012001/confirmation' }),
    { how: 'address', quote: 'Thank you for applying.' },
  );
});

test('applied: the recruiting system’s own box says it by itself, its words need the person’s press', () => {
  assert.deepEqual(A.confirmation(page('lever'), { url: 'https://careers.acme.com/x' }), {
    how: 'element',
    quote: 'Application submitted!',
  });
  assert.equal(A.confirmation(page('ashby'), {}).how, 'element');
  for (const name of ['workday', 'workable', 'successfactors', 'teamtailor', 'german', 'greenhouse']) {
    assert.equal(A.confirmation(page(name), {}), null, `${name}, nothing pressed`);
    const hit = A.confirmation(page(name), { pressed: true });
    assert.equal(hit && hit.how, 'words', `${name}, once pressed`);
  }
  assert.equal(
    A.confirmation(page('workday'), { pressed: true }).quote,
    'Your application has successfully been submitted.',
  );
  assert.match(A.confirmation(page('german'), { pressed: true }).quote, /^Ihre Bewerbung als Werkstudent/);
});

test('applied: the same words in a posting, a privacy notice, a list of applications or an open form never count', () => {
  for (const name of ['near-posting', 'near-privacy', 'near-list', 'near-form', 'ashby-failure'])
    assert.equal(A.confirmation(page(name), { pressed: true }), null, name);
});

test('applied: what the page already said before the press is no news of it', () => {
  const doc = page('workable');
  const before = A.statements(doc).map((s) => A.keyOf(s.quote));
  assert.ok(before.length);
  assert.equal(A.confirmation(doc, { pressed: true, before }), null);
});

test('applied: sentences, as employers write them', () => {
  const yes = [
    'You applied for Software Engineer.', // Workday's "Congratulations! You applied …"
    'Congratulations, you’ve successfully applied to the 2027 Summer Internship!',
    'You have applied for this job.',
    'You applied successfully!',
    'We received your application.',
    'Your application is on its way!',
    'Your application has been received.',
    'Your application has now been submitted!',
    'Your online application form was successfully submitted.',
    'Your application for Software Engineer Intern, 2027 has been sent.',
    'We’ve received your application and will be in touch.',
    'We can confirm that your application has been received.',
    'We are pleased to confirm your application has been submitted.',
    'You’ve successfully submitted your job application.',
    'You have successfully applied.',
    'Thank you for submitting your application.',
    'Thank you very much for applying to Acme.',
    'Thank you for your application',
    'Thanks for applying!',
    'Application received',
    'Votre candidature a bien été envoyée.',
    'Merci d’avoir postulé chez Acme.',
    'Tu solicitud ha sido enviada.',
    'La tua candidatura è stata inviata con successo.',
    'Je sollicitatie is succesvol verzonden.',
    'Vielen Dank für Ihre Bewerbung!',
  ];
  for (const s of yes) assert.ok(A.claim(s), s);
  const no = [
    'You applied for this job on 2 Nov',
    'You applied to 3 jobs this week.',
    'Jobs you applied for',
    'If you applied before, sign in.',
    'You applied skills from your degree to a project.',
    'This is when we received your application.',
    'Once your application has been submitted, you can’t change it.',
    'You will receive an email when your application has been received.',
    'You’ll get an email confirming your application has been received.',
    'If your application was submitted before noon, we read it the same day.',
    'Your application has not been submitted.',
    'Your application could not be submitted.',
    'We cannot confirm your application has been received by phone.',
    'Has your application been received?',
    'How do I know my application has been received?',
    'A copy of your application has been sent to your email address.',
    'A link to your application has been sent to ada@example.com.',
    'Your application has been saved.',
    'Your account has been created.',
    'Your EEO form has been submitted successfully.',
    'You have already applied for this job.',
    'You applied for this job on 3 December 2026.',
    'Applications received after the deadline are not read.',
    'Thank you for your interest in applying.',
    'Thank you for your interest in our application process.',
    'Your payment has been received.',
    'Sobald Ihre Bewerbung eingegangen ist, melden wir uns.',
    'Une fois que votre candidature a été envoyée, vous recevrez un e-mail.',
  ];
  for (const s of no) assert.equal(A.claim(s), null, s);
});

test('applied: the press that sends an application, never a step’s, a payment’s or an account’s', () => {
  for (const t of [
    'Submit',
    'Submit application',
    'Send my application',
    'Finish',
    'Apply now',
    'Confirm and submit',
    'Jetzt bewerben',
    'Bewerbung absenden',
    'Envoyer ma candidature',
    'Postuler',
    'Enviar solicitud',
    'Invia candidatura',
    'Solliciteer nu',
  ])
    assert.equal(A.sends(t), true, t);
  for (const t of [
    'Next',
    'Save and Continue',
    'Submit later',
    'Send code',
    'Send feedback',
    'Send message',
    'Submit payment',
    'Place order',
    'Sign in',
    'Create account',
    'Search',
    '',
  ])
    assert.equal(A.sends(t), false, t);
  for (const t of ['Next', 'Save and Continue', 'Create account', 'Sign in', 'Search jobs', 'Go back'])
    assert.equal(A.carriesOn(t), true, t);
});

test('applied: thanks alone count once the form is gone, a finished sentence beside a survey as well', () => {
  const survey = '<form><input name="a"><input name="b"><select name="c"></select><textarea></textarea></form>';
  assert.equal(A.confirmation(html(`<h1>Thank you for applying to Acme</h1>${survey}`), { pressed: true }), null);
  assert.ok(A.confirmation(html('<h1>Thank you for applying to Acme</h1>'), { pressed: true }));
  assert.ok(
    A.confirmation(html(`<h1>Your application has been submitted</h1><p>A voluntary survey:</p>${survey}`), {
      pressed: true,
    }),
  );
  // Hidden until it is true.
  assert.equal(
    A.confirmation(html(`<div hidden><h1>Your application has been submitted</h1></div>`), { pressed: true }),
    null,
  );
});

test('applied: a page that says it isn’t finished, or couldn’t be saved, never counts', () => {
  const says = (body) => A.confirmation(html(body), { pressed: true });
  for (const [name, body] of Object.entries({
    'a code first':
      '<h1>Thank you for your application</h1><p>It is not finished yet: we sent a code to ada@example.com. Enter it to send your application to Acme.</p><label>Code <input name="code"></label><button>Verify and send</button>',
    'an email first':
      '<h1>Thank you for your application</h1><p>Please verify your email address to complete it.</p><input name="code"><button>Verify</button>',
    'the last look':
      '<h1>Your application is complete</h1><p>Check your answers below.</p><dl><dt>Name</dt><dd>Ada</dd></dl><button>Back</button><button>Submit application</button>',
    'filled in, not sent': '<h2>You have completed your application</h2><p>One more step.</p><button>Submit</button>',
    'questions first':
      '<h2>Thank you for applying to Acme</h2><p>Before we can receive your application, please answer the next questions.</p><button>Start</button>',
    'not saved':
      '<h1>Something went wrong</h1><p>Thank you for your application, but we could not save it. Please try again.</p>',
    'said by an alert':
      '<main><h1>Thank you for your application</h1></main><div role="alert">An error occurred. Your changes were not saved.</div>',
    'sent back': '<div role="alert">Your application was sent back because the CV could not be read.</div>',
    'when it will be': '<div role="alert">Your application is submitted only when every required box is filled.</div>',
    'a draft': '<h1>Your application has been received as a draft</h1><p>You have 24 hours to finish it.</p>',
    'a closed job': '<h1>Thank you for your application</h1><p>Unfortunately this vacancy has closed.</p>',
    'a job alert': '<h1>Thank you for your submission</h1><p>We will email you new jobs at Acme.</p>',
    'in German':
      '<h1>Vielen Dank für Ihre Bewerbung</h1><p>Ihre Bewerbung ist noch nicht abgeschlossen: bitte bestätigen Sie Ihre E-Mail-Adresse.</p>',
  }))
    assert.equal(says(body), null, name);
  // What confirmations go on to say, and what else is on their pages, is no doubt of them.
  for (const [name, body] of Object.entries({
    'the wait':
      '<h1>Thank you for your application</h1><p>We have received it. If you have not heard from us in two weeks, unfortunately you have not been successful. We cannot reply to everyone.</p>',
    'kind words': '<h1>Thank you for applying!</h1><p>Thank you for taking the time to complete your application.</p>',
    'what if':
      '<h1>Your application has been submitted</h1><p>If something went wrong or you could not upload your CV, email us and try again.</p>',
    'one long sentence':
      '<p>Thank you for your application, but please note that we cannot answer each one in person.</p>',
    'the next job':
      '<h1>Thank you for applying</h1><button>Submit another application</button><button>Apply now</button><button>Done</button>',
    'the menu':
      '<header><button>Submit your application</button></header><h1>Thank you for applying</h1><footer><button>Submit</button></footer>',
    'a test to come':
      '<h1>Thank you for applying</h1><p>Next steps: complete the online assessment we emailed you within five days.</p>',
    'a survey after':
      '<h1>Your application has been submitted</h1><p>How was it?</p><textarea></textarea><button>Submit</button>',
    'a hidden error': '<h1>Thank you for applying</h1><p hidden>Something went wrong. Please try again.</p>',
    'a submission': '<h1>Thank you for your submission</h1><p>We review every application within ten days.</p>',
  }))
    assert.equal(says(body)?.how, 'words', name);
});

test('applied: a button that sends something else, or a step on, sends no application', () => {
  for (const t of [
    'Submit alert',
    'Create job alert',
    'Submit Profile',
    'Send me jobs',
    'Submit your review',
    'Submit survey',
    'Send link',
    'Submit and continue',
    'Submit & Next',
  ])
    assert.equal(A.sends(t), false, t);
  for (const t of ['Submit and continue', 'Submit & Continue', 'Save & next']) assert.equal(A.carriesOn(t), true, t);
  for (const t of ['Submit alert', 'Submit payment', 'Submit profile']) assert.equal(A.sendsElse(t), true, t);
  for (const t of ['Done', 'Submit', 'Review and submit', 'Submit for review', 'Submit CV', 'Finish and submit'])
    assert.equal(A.sendsElse(t), false, t);
  for (const t of ['Review and submit', 'Submit for review', 'Submit CV', 'Save and submit'])
    assert.equal(A.sends(t), true, t);
});

test('applied: a press the page turned down: its form is still there, with an error it didn’t have', () => {
  const form = (more = '', attrs = '') =>
    `<main><h1>Trader</h1><form ${attrs}><label>First name <input name="first"></label><label>Last name <input name="last"></label>
      <label>Email <input name="email" type="email"></label><p class="hint">Fields marked * are required.</p>${more}<button>Submit application</button></form></main>`;
  const before = A.errors(html(form()));
  assert.deepEqual(before, []);
  assert.equal(A.refused(html(form()), { before }), false, 'still on its way');
  for (const [said, body] of Object.entries({
    'a box marked wrong': form().replace('name="email"', 'name="email" aria-invalid="true"'),
    'a message': form('<p role="alert">Please enter a valid email address.</p>'),
    'a banner by its class': form('<div class="form-errorBanner">Errors found: Email is required</div>'),
    Workday: form('<div data-automation-id="errorBanner"><button>Error - Phone Number</button></div>'),
    'not sent': form('<div>We couldn’t submit your application. Please try again.</div>'),
    'in German': form('<span class="field-error">Dieses Feld ist ein Pflichtfeld</span>'),
    'in French': form('<div role="alert">Veuillez renseigner ce champ obligatoire.</div>'),
  }))
    assert.equal(A.refused(html(body), { before }), true, said);
  assert.equal(A.refused(page('ashby-failure')), true);
  // What was wrong before the press isn't news of it, nor is what a page keeps hidden, its menu's, or good news.
  const wrong = form('<p role="alert">Please enter a valid email address.</p>');
  assert.equal(A.refused(html(wrong), { before: A.errors(html(wrong)) }), false);
  for (const calm of [
    '<div class="error" style="display:none">This field is required</div>',
    '<div class="error"></div>',
    '<div role="alert">Sending your application…</div>',
    '<div role="alert" class="alert-success">Thanks! Any problem, write to us.</div>',
    '<div class="show-errors"><label>City <input name="city"> required</label></div>',
  ])
    assert.equal(A.refused(html(form(calm)), { before }), false, calm);
  assert.equal(
    A.refused(html(`<footer><p class="error">A problem with this page?</p></footer>${form()}`), { before }),
    false,
  );
});

test('applied: a step still to do, or a page that says it failed, sent nothing; thanks no rule knows may have', () => {
  const said = {
    'a code to enter': `<h1>Thank you</h1><p>It is not finished yet. Enter the code to send your application.</p><input name="code"><button>Verify and send</button>`,
    'the next step': `<h1>Step 3 of 5</h1><input name="a"><input name="b"><input name="c"><button>Save and Continue</button>`,
    'it failed': '<h1>Something went wrong</h1><p>We could not save it.</p>',
  };
  for (const [name, body] of Object.entries(said)) assert.equal(A.refused(html(body)), true, name);
  const calm = {
    'words no rule knows': '<h1>All done!</h1><p>We’ve got everything we need, Ada.</p><a href="/">Home</a>',
    'finished from an email':
      '<h1>You’re almost done</h1><p>Click the link in the email to complete your application.</p>',
    'a survey after it': `<h1>How did we do?</h1><input name="a"><input name="b"><input name="c"><button>Send feedback</button>`,
    'an account to follow it with': `<h1>Follow it</h1><input name="a"><input name="b"><input type="password"><button>Create account</button>`,
  };
  for (const [name, body] of Object.entries(calm)) assert.equal(A.refused(html(body)), false, name);
  for (const name of ['workday', 'workable', 'successfactors', 'teamtailor', 'german', 'greenhouse', 'lever', 'ashby'])
    assert.equal(A.refused(page(name)), false, name);
});
