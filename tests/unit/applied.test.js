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

/* ------------------------------------------- wordings, system by system */

// Which of these were read and which recalled matters, for the next person to add to them. V: read off the system's own
// live page or its public script in December 2026. R: recalled, not checked against the live system.
const SENT = {
  'V Workday’s box': '<h3>Congratulations</h3><p>Your application has successfully been submitted.</p>',
  'V Greenhouse':
    '<h2>Thank you for applying!</h2><p>Your application has been received. If there is a fit, someone from our Recruiting team will notify you.</p>',
  'V Lever': '<h3>Application submitted!</h3><a href="#">Return to the main page</a>',
  'V Ashby':
    '<h2>Success</h2><p>Your application was successfully submitted. We’ll contact you if there are next steps.</p>',
  'V Workable': '<h2>Thank you!</h2><p>Your application has been submitted successfully.</p>',
  // (Oracle's own words, its date today's.)
  'V Oracle':
    '<h1>Thank you for your job application.</h1><p>You applied on 23/12/2026 for job Summer Analyst.</p><a href="#">Browse more jobs</a>',
  'V Oracle, more to do':
    '<h1>Thank you for your job application.</h1><p>Thank you for submitting your job application. You now need to complete the assessment to be considered for this position.</p><button>Take Assessment</button>',
  'V Oracle, confirmed from its email':
    '<h1>Thank you for confirming your job application.</h1><p>You have confirmed your job application.</p>',
  'R iCIMS, your profile': '<h1>Thank you</h1><p>You have successfully submitted your profile for this job.</p>',
  'R iCIMS': '<h1>Application complete</h1><p>Thank you for applying to the Summer Intern position.</p>',
  'R Taleo':
    '<h1>Thank You</h1><p>You have successfully completed the submission process for the following job: Summer Analyst.</p>',
  'R Taleo, acknowledged':
    '<h1>Submission complete</h1><p>We acknowledge that we have received your submission for the position Summer Analyst.</p>',
  'R Taleo, thanks':
    '<h1>Process Completed</h1><p>Thank you for completing your submission. Our recruiters look at every application.</p>',
  'R SuccessFactors':
    '<p>Your application for Summer Analyst (1234) was successfully submitted. Thank you for your interest in careers at Acme.</p>',
  'R tal.net': '<h1>Submission Confirmation</h1><p>Your application form has now been submitted.</p>',
  'R “is in”': '<h1>Your application is in!</h1>',
  'R “got it”': '<h1>We’ve got your application</h1><p>We’ll be in touch.</p>',
  'R “submission successful”':
    '<h1>Submission successful</h1><p>We have your application for Summer Analyst and will be in touch.</p>',
  'R “has been completed”': '<h1>Success!</h1><p>Your application form has been completed.</p>',
  'R “taking the time”': '<h1>Thank you for taking the time to apply</h1><p>We will be in touch.</p>',
  'R Google Forms': '<h1>Internship application</h1><p>Your response has been recorded.</p>',
  'R German, a headline': '<h1>Bewerbung erfolgreich abgeschickt</h1>',
  'R German, sent': '<h1>Herzlichen Dank</h1><p>Ihre Bewerbung wurde erfolgreich versandt.</p>',
  'R German, du': '<h1>Geschafft!</h1><p>Du hast dich erfolgreich beworben.</p>',
  'R German, Sie': '<h1>Sie haben sich erfolgreich auf diese Stelle beworben.</h1>',
  'R French': '<h1>Félicitations</h1><p>Vous avez postulé avec succès à cette offre.</p>',
  'R French, a headline': '<h1>Candidature envoyée avec succès</h1>',
  'R Italian': '<h1>Candidatura inviata con successo</h1>',
  'R Spanish': '<h1>¡Gracias! Tu candidatura se ha enviado correctamente</h1>',
  // What is still to come, or what if, is no doubt that it went.
  'R a test to come':
    '<h1>Your application has been submitted</h1><p>One more step: complete your online assessment within 5 days.</p>',
  'R what if':
    '<h1>Your application has been submitted</h1><p>Didn’t get an email? Try again in an hour, or contact us.</p>',
};
const NOW = new Date(2026, 11, 23, 15).getTime();
const on = (y, m, d) => new Date(y, m - 1, d, 12).getTime();
const main = (body) => html(`<main>${body}</main>`);

test('applied: confirmations as each recruiting system words them, once pressed', () => {
  for (const [name, body] of Object.entries(SENT))
    assert.equal(A.confirmation(main(body), { pressed: true, now: NOW })?.how, 'words', name);
  // Not without the press: an employer's page can open with any of them.
  for (const [name, body] of Object.entries(SENT)) assert.equal(A.confirmation(main(body), { now: NOW }), null, name);
});

test('applied: words a new confirmation could be mistaken for are left alone', () => {
  for (const [name, body] of Object.entries({
    'V Oracle, waiting for its email':
      '<h1>You’re almost done</h1><p>An email was sent to you. Click the link in the email to confirm your identity and complete your job application.</p>',
    'a submission of something else':
      '<h1>Your submission was successful</h1><p>We will email you new jobs at Acme.</p>',
    'a survey': '<h1>Thanks!</h1><p>Your response has been recorded.</p>',
    'a French draft': '<h1>Votre candidature est enregistrée</h1><p>Vous pourrez la terminer plus tard.</p>',
    'the last step, not a test':
      '<h1>Your application has been submitted</h1><p>There is one final step: verify your email address.</p>',
    'one half done': '<h1>Your application is in progress</h1>',
  }))
    assert.equal(A.confirmation(main(body), { pressed: true, now: NOW }), null, name);
});

/* --------------------------------------------- applied for this before */

// What a page says of a job applied for before: [its words, when it was, or 0 where it gives no day (or one that could
// be two)]. V and R as above.
const BEFORE = {
  'V Workday, its apply page': [
    '<div data-automation-id="alreadyAppliedPage"><h2>Assessed Internship Programme 2027</h2><div>You\'ve already applied for this job.</div><button>View My Applications</button></div>',
    0,
  ],
  'V Workday, the posting': [
    '<h2>Assessed Internship Programme 2027</h2><div><div>You applied for this job on December 3, 2026</div><a href="#">View Application</a></div>',
    on(2026, 12, 3),
  ],
  'V Workday, the posting, a British site': [
    '<h2>Assessed Internship</h2><p>You applied for this job on 3 December 2026</p><a href="#">View Application</a>',
    on(2026, 12, 3),
  ],
  'V Workday, a day that could be two': [
    '<h2>Assessed Internship</h2><p>You applied for this job on 12/03/2026</p><a href="#">View Application</a>',
    0,
  ],
  'V Oracle': ['<h1>You already applied for this job.</h1><p>You may also view other jobs.</p>', 0],
  'V Oracle, the posting’s button': [
    '<h1>Summer Analyst</h1><button class="apply-now-button apply-now-button--already-applied" disabled>You Already Applied</button>',
    0,
  ],
  'R Workday, the heading': ['<h2>You applied to this job</h2>', 0],
  'R Lever': ['<h3>We have already received your application.</h3>', 0],
  'R Greenhouse': ['<div role="alert">You have already submitted an application for this job.</div>', 0],
  'R Greenhouse, its limit': [
    '<div role="alert">You recently applied to this job. You can apply again in 90 days.</div>',
    0,
  ],
  'R Ashby': [
    '<div role="alert"><p>We couldn’t submit your application</p><p>You’ve already applied for this job.</p></div>',
    0,
  ],
  'R SuccessFactors': ['<p role="alert">You have already applied for this position.</p>', 0],
  'R SuccessFactors, the heading': ['<h1>You have applied for this job</h1><a href="#">View application</a>', 0],
  'R a day given beside it': [
    '<h1>You have already applied for this role</h1><p>Submitted on 3 December 2026</p>',
    on(2026, 12, 3),
  ],
  'R iCIMS': ['<p>You have previously applied to this job.</p>', 0],
  'R iCIMS, your profile': ['<h1>You have already submitted your profile for this job.</h1>', 0],
  'R Taleo': ['<p>You have already submitted your application for this position.</p>', 0],
  'R tal.net': ['<p>You have already submitted an application for this vacancy.</p>', 0],
  'R Personio': ['<p>You have already applied for this position with this email address.</p>', 0],
  'R Pinpoint': ['<p role="alert">Email has already been used to apply for this job</p>', 0],
  'R named, by the page’s own title': [
    '<h1>Summer Analyst 2027</h1><p>You have already applied for Summer Analyst 2027.</p>',
    0,
  ],
  'R days ago': ['<h1>Summer Analyst</h1><p>You applied for this job 20 days ago</p>', on(2026, 12, 3)],
  'R in a list of one error': ['<ul class="errors"><li>You have already applied for this vacancy.</li></ul>', 0],
  'R German': ['<p>Sie haben sich bereits auf diese Stelle beworben.</p>', 0],
  'R German, du': ['<p>Du hast dich schon auf diese Stelle beworben.</p>', 0],
  'R Italian': ['<p>Ti sei già candidato per questa posizione.</p>', 0],
  'R Dutch': ['<p>Je hebt al op deze vacature gesolliciteerd.</p>', 0],
  'R German, received': ['<h1>Ihre Bewerbung ist bereits eingegangen</h1>', 0],
  'R French': ['<p>Vous avez déjà postulé à cette offre.</p>', 0],
  'R French, sent': ['<h1>Votre candidature a déjà été envoyée</h1>', 0],
  'R Spanish': ['<p>Ya te has inscrito en esta oferta.</p>', 0],
};

test('applied before: the page itself says this job was applied for, and when', () => {
  for (const [name, [body, at]] of Object.entries(BEFORE)) {
    const said = A.before(main(body), { now: NOW });
    assert.ok(said && said.quote, name);
    assert.equal(said.at, at, `${name}: when`);
    assert.equal(A.confirmation(main(body), { pressed: true, now: NOW }), null, `${name}: never news of a press`);
  }
  assert.deepEqual(A.before(main(BEFORE['V Workday, the posting'][0]), { now: NOW }), {
    quote: 'You applied for this job on December 3, 2026',
    at: on(2026, 12, 3),
  });
  // The page's language says which of the two days "12/03/2026" is.
  const doc = main(BEFORE['V Workday, a day that could be two'][0]);
  doc.documentElement.setAttribute('lang', 'en-US');
  assert.equal(A.before(doc, { now: NOW }).at, on(2026, 12, 3));
  doc.documentElement.setAttribute('lang', 'en-GB');
  assert.equal(A.before(doc, { now: NOW }).at, on(2026, 3, 12));
});

test('applied before: never a list, a condition, a question, an answer to one, or another job', () => {
  const card = (title, said) => `<div class="card"><h3>${title}</h3><p>${said}</p></div>`;
  for (const [name, body] of Object.entries({
    if: '<p>If you have already applied for this job, sign in to see where it is.</p>',
    when: '<p>When you have already applied for this role we can’t change your answers.</p>',
    'only once': '<p>Please don’t apply again once you have already applied for this position.</p>',
    whether: '<p>Tell us whether you have already applied for this role.</p>',
    'a question': '<label>Have you already applied for this position?</label><input>',
    'a statement to agree to': '<label><input type="checkbox"> You have already applied for this job</label>',
    'an option': '<select><option>You have already applied for this job</option></select>',
    'an FAQ':
      '<details open><summary>What does the message mean?</summary>You have already applied for this job.</details>',
    'a message quoted': '<p>The site says “You have already applied for this job” to anyone who sent it twice.</p>',
    'another job': '<h1>Data Analyst</h1><p>You have already applied for Summer Analyst 2027.</p>',
    'another of theirs': '<h1>Data Analyst</h1><p>You have already applied for another role at Acme.</p>',
    'another, in German': '<p>Sie haben sich bereits auf eine andere Stelle beworben.</p>',
    'some, in French': '<p>Vous avez déjà postulé à 3 offres.</p>',
    'some jobs': '<h1>Data Analyst</h1><p>You have already applied to 2 jobs at Acme.</p>',
    'the employer': '<h1>Data Analyst</h1><p>You have already submitted an application to Acme this year.</p>',
    'your past applications':
      '<h1>My applications</h1><h3>Data Analyst</h3><p>You applied for this job on 3 December 2026</p>',
    'a list of jobs, some applied for':
      card('Data Analyst', 'You have already applied for this job') +
      card('Risk Analyst', 'You have already applied for this job') +
      card('Quant', 'Apply'),
    'V Oracle, one never confirmed':
      '<h1>You’re almost done</h1><p>You previously applied for job requisition Summer Analyst on 3 Dec. Do you want to confirm your job application?</p>',
    'a draft': '<h1>Summer Analyst</h1><p>You already have an application in progress for this job.</p>',
    'a reason': '<h1>Summer Analyst</h1><p>You applied for this job because you like numbers.</p>',
    'a limit': '<p>You can apply for this job once. Applications already received are read first.</p>',
    'the menu': '<nav><p>You have already applied for this job.</p></nav>',
    'out of sight': '<div style="display: none"><p>You have already applied for this job.</p></div>',
  }))
    assert.equal(A.before(main(body), { now: NOW }), null, name);
  // The employer by its name, which stands in the page's title as the job's does.
  const firm = main('<h1>Data Analyst</h1><p>You have previously applied to Northmoor Capital.</p>');
  firm.title = 'Data Analyst | Northmoor Capital';
  assert.equal(A.before(firm, { now: NOW }), null, 'the employer, in the title');
  for (const name of [
    'near-list',
    'near-posting',
    'near-privacy',
    'near-form',
    'apply',
    'workday',
    'greenhouse',
    'german',
  ])
    assert.equal(A.before(page(name), { now: NOW }), null, name);
  for (const [name, body] of Object.entries(SENT)) assert.equal(A.before(main(body), { now: NOW }), null, name);
});

test('applied: a page about the application of before is no news of a press', () => {
  for (const [name, body] of Object.entries({
    // Four that were taken for a new one.
    'R Workday': '<h2>You applied to this job</h2>',
    'R SuccessFactors': '<h1>You have applied for this job</h1><a href="#">View application</a>',
    'R tal.net': '<h1>Your application has been submitted</h1><p>Submitted on 3 December 2026</p>',
    'R said in two sentences':
      '<h1>Welcome back</h1><p>Your application has been received.</p><p>You applied on 3 December.</p>',
  }))
    assert.equal(A.confirmation(main(body), { pressed: true, now: NOW }), null, name);
  const sent = (day) => main(`<h1>Your application has been submitted</h1><p>You applied for this job on ${day}</p>`);
  assert.ok(A.confirmation(sent('December 23, 2026'), { pressed: true, now: NOW }), 'dated today');
  assert.equal(A.confirmation(sent('December 3, 2026'), { pressed: true, now: NOW }), null);
  assert.ok(
    A.confirmation(
      main(
        '<h1>Your application has been submitted</h1><p>Applications received before 1 December 2026 are read first.</p>',
      ),
      { pressed: true, now: NOW },
    ),
    'a day of something else',
  );
  // Today's date is this one's, whichever way round it is written, a day either side of midnight.
  for (const day of ['23 December 2026', '12/23/2026', '2026-12-24'])
    assert.ok(
      A.confirmation(main(`<h1>Your application has been submitted</h1><p>Submitted on ${day}</p>`), {
        pressed: true,
        now: NOW,
      }),
      day,
    );
});
