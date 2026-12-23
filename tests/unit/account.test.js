'use strict';
// Job-portal accounts: which controls may ever be clicked, what pages say after a submit, the employer behind a
// shared portal host, password rules read from sign-up pages, and passwords made to fit them.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

const { accounts, passwords, geo } = load();

test('the click allow-list: sign in, create account, the links between them, a code step', () => {
  const cases = {
    'Sign In': 'signin',
    'Log in': 'signin',
    Login: 'signin',
    'Sign in to apply at Moody’s': 'signin', // SuccessFactors' sign-in button
    'Continue to sign in': 'signin',
    'Create Account': 'signup',
    'Create an account': 'signup',
    'Register now': 'signup',
    'Sign up': 'signup',
    'Create your account ': 'signup', // SuccessFactors' link from sign-in to sign-up
    'Create a candidate profile': 'signup',
    'Submit Registration': 'signup', // tal.net's (Oleeo's) sign-up button
    'New user?': 'to-signup',
    'Don’t have an account? Sign up': 'to-signup',
    'Not registered yet? Register': 'to-signup',
    'Already have an account? Sign in': 'to-signin',
    'Back to sign in': 'to-signin',
    Continue: 'verify',
    Verify: 'verify',
    'Verify email': 'verify',
    Next: 'verify',
    Submit: 'only',
  };
  for (const [text, want] of Object.entries(cases)) assert.equal(accounts.intent(text), want, text);
});

test('the deny-list: applications, money, deleting, other sign-in services, resets, uploads', () => {
  for (const text of [
    'Apply',
    'Apply now',
    'Submit application',
    'Send application',
    'Review and submit',
    'Create account and submit application',
    'Withdraw application',
    'Delete account',
    'Pay now',
    'Checkout',
    'Sign in with Google',
    'Sign in with LinkedIn',
    'Continue with Microsoft',
    'Apply with Indeed',
    'Forgot your password?',
    'Reset password',
    'Upload from Dropbox',
    'Upload a Resume',
    'Sign out',
    'Cancel',
    'Continue as guest',
    'Sign in to apply with LinkedIn',
    'Finish',
    'Save Draft',
    'I agree',
    'Read and acknowledge the data privacy statement',
  ]) {
    const intent = accounts.intent(text);
    assert.ok(intent === null || intent === 'only', `${text} -> ${intent}`);
  }
  for (const text of ['Apply', 'Sign in with Google', 'Withdraw', 'Upload from Dropbox', 'Forgot password'])
    assert.equal(accounts.denied(text), true, text);
  assert.equal(accounts.denied('Sign in to apply at Moody’s'), false);
  assert.equal(accounts.denied('Create Account'), false);
});

test('on an application: a step’s own "Next" and a section’s "Add", never anything that sends it', () => {
  const step = (t) => accounts.stepIntent(t);
  for (const t of ['Next', 'Next >', 'Next Step', 'Save and Continue', 'Save & Continue', 'Continue to next step'])
    assert.equal(step(t), 'next', t);
  // A bare "Continue": only on a page that shows its steps (content/account.js decides).
  assert.equal(step('Continue'), 'continue');
  assert.equal(step('Proceed'), 'continue');
  for (const t of [
    'Add',
    'Add Another',
    '+ Add another education',
    'Add work experience',
    'Add More (Education)',
    'Add More (Professional Experience)',
  ])
    assert.equal(step(t), 'add', t);
  // iCIMS's "Finish Later" keeps the application to carry on with: no step's way on, and not the one that sends it.
  assert.equal(step('Finish Later'), null);
  assert.equal(accounts.submits('Finish Later'), false);
  for (const t of [
    'Submit',
    'Submit Application',
    'Review and Submit',
    'Continue to review',
    'Save and continue application',
    'Send application',
    'Finish',
    'Complete',
    'I agree',
    'Apply',
    'Upload',
    'Add Website',
    'Next: Review',
  ])
    assert.equal(step(t), null, t);
  for (const t of ['Submit', 'Submit Application', 'Send application', 'Finish', 'Apply now'])
    assert.equal(accounts.submits(t), true, t);
  for (const t of ['Save and Continue', 'Next', 'Back', 'Apply with LinkedIn'])
    assert.equal(accounts.submits(t), false, t);
});

test('an entry editor’s own "Update" or "Save" keeps the entry, never anything that ends the step or sends it', () => {
  const step = (t) => accounts.stepIntent(t);
  // Workable's Education and Experience editors are kept with "Update".
  for (const t of [
    'Update',
    'Save',
    'Save entry',
    'Save education',
    'Save Experience',
    'Save work experience',
    'Save and close',
  ])
    assert.equal(step(t), 'save-entry', t);
  for (const t of [
    'Submit application',
    'Update and submit',
    'Save and submit',
    'Save & Submit',
    'Done',
    'Save and Continue',
    'Save Draft',
    'Save for later',
    'Update profile and apply',
    'Send',
    'Continue',
    'Next',
    'Apply',
    'Cancel',
    'Edit University of Cambridge',
    'Delete University of Cambridge',
  ])
    assert.notEqual(step(t), 'save-entry', t);
  assert.equal(step('Save and Continue'), 'next', 'still a step’s own way on');
  for (const t of ['Submit application', 'Update and submit', 'Save and submit', 'Done', 'Apply'])
    assert.equal(step(t), null, t);
  assert.equal(accounts.submits('Update'), false);
});

test('checkout, payment and donation submit buttons are always blocked by submits() and denied()', () => {
  const blocked = [
    'Pay now',
    'Pay $49.99',
    'Pay £12.50',
    'Pay €99.00',
    'Pay USD 49.99',
    'Pay with card',
    'Place order',
    'Place your order',
    'Place my order',
    'Complete order',
    'Complete purchase',
    'Buy now',
    'Confirm and pay',
    'Confirm & pay',
    'Submit order',
    'Authorize payment',
    'Authorise payment',
    'Checkout',
    'Check out',
    'Checkout now',
    'Proceed to checkout',
    'Complete checkout',
    'Express checkout',
    'Donate now',
    'Donate $25',
    'Donate £10',
    'Complete donation',
    'Finish and pay',
    'Finish & pay',
  ];
  for (const text of blocked) {
    assert.equal(accounts.submits(text), true, `submits(${text})`);
    assert.equal(accounts.denied(text), true, `denied(${text})`);
    assert.equal(accounts.intent(text), null, `intent(${text})`);
    assert.equal(accounts.stepIntent(text), null, `stepIntent(${text})`);
  }
  // Existing sign-in, sign-up and step controls stay unaffected.
  assert.equal(accounts.submits('Sign In'), false);
  assert.equal(accounts.submits('Create Account'), false);
  assert.equal(accounts.submits('Sign in to apply at Moody’s'), false);
  assert.equal(accounts.submits('Finish Later'), false);
  assert.equal(accounts.denied('Create Account'), false);
  assert.equal(accounts.denied('Save and Continue'), false);
});

test('what a page says after a submit', () => {
  const exists = [
    'An account with this email address already exists. Sign in',
    'This email is already registered.',
    'The email address you entered is already in use.',
    'User already exists',
    'A user with this email already exists',
    'Duplicate username',
  ];
  for (const t of exists) assert.equal(accounts.readMessages(t).exists, true, t);
  const bad = [
    'Invalid username or password. Please try again.',
    'The email or password you entered is incorrect.',
    'Incorrect password',
    'We could not sign you in.',
    'Login failed',
    'E-Mail-Adresse oder Kennwort ungültig',
    // iCIMS's own, and others that name the two boxes in every other way.
    'The password you entered is incorrect.',
    'Password is not correct',
    'Your login details are incorrect',
    'The details you entered are not recognised.',
    'We don’t recognise those details',
    'Email and password do not match',
    'The password you entered does not match our records.',
    'That email and password combination didn’t work.',
    'Username/password combination is not valid',
    'Your sign in attempt was not successful.',
    'Identifiant ou mot de passe incorrect.',
    'Benutzername oder Passwort ist falsch',
    'Ungültiger Benutzername oder Kennwort',
    'El usuario o la contraseña no son correctos',
    'Nome utente o password non validi',
    'Ongeldige gebruikersnaam of wachtwoord',
  ];
  for (const t of bad) assert.equal(accounts.readMessages(t).badLogin, true, t);
  // A wrong password, never a link to open: read as one, it was sent again on each Fill without being counted.
  for (const t of [
    'Please check your email and password and try again.',
    'Check your email address and password, then try again.',
    'Please verify your email and password and try again.',
  ]) {
    const said = accounts.readMessages(t);
    assert.deepEqual(said, { exists: false, badLogin: true, verifyEmail: false }, t);
    assert.equal(accounts.isVerifyNotice(t), false, t);
  }
  for (const t of [
    'If you already have an account, sign in.',
    'Email address registered with us will receive updates.',
    'Enter your email address and password (Credentials are case sensitive).',
    '*indicates a required field.',
  ]) {
    const said = accounts.readMessages(t);
    assert.deepEqual(said, { exists: false, badLogin: false, verifyEmail: false }, t);
  }
  // Workday's own words (live pages, October 2026).
  const wrong = 'You may have entered the wrong email address or password or your account might be locked.';
  assert.deepEqual(accounts.readMessages(wrong), { exists: false, badLogin: true, verifyEmail: false });
  for (const t of [
    'An email has been sent to you. Please verify your account.',
    'Verify your account before you sign in or request a verification email.',
    'We’ve sent you a verification email.',
    'Check your inbox to activate your account.',
  ]) {
    assert.equal(accounts.readMessages(t).verifyEmail, true, t);
    assert.equal(accounts.readMessages(t).badLogin, false, t);
    assert.equal(accounts.isVerifyNotice(t), true, t);
  }
  assert.equal(accounts.isVerifyNotice(wrong), false);
  assert.equal(
    accounts.isVerifyNotice('Please create an account with us to keep up to date with your application.'),
    false,
  );
});

test('of the buttons that say “Submit”, a registration’s alone is an account’s', () => {
  const page = { kind: 'signup', passwords: 2 };
  for (const text of ['Submit Registration', 'Submit my registration', 'Submit your registration'])
    assert.equal(accounts.intent(text, page), 'signup', text);
  for (const text of [
    'Submit Registration Form and Apply',
    'Submit Application',
    'Submit my application',
    'Submit Registration of Interest',
    'Submit and register for events',
  ])
    assert.equal(accounts.intent(text, page), null, text);
});

test('your everyday accounts’ own sign-ins are no job portal’s, wherever they send you on to', () => {
  for (const host of ['accounts.google.com', 'www.linkedin.com', 'login.microsoftonline.com', 'appleid.apple.com'])
    assert.equal(accounts.everyday(host), true, host);
  for (const host of ['acme.wd3.myworkdayjobs.com', 'careers.google.com', 'www.metacareers.com', 'jobs.apple.com', ''])
    assert.equal(accounts.everyday(host), false, host);
});

test('a sign-in that says the account is locked, or that there is no such account', () => {
  const locked = [
    ['Your account has been locked. Please try again in 30 minutes.', 'yes'],
    ['Your account is locked due to too many failed login attempts.', 'yes'],
    ['Too many failed sign-in attempts. Try again later.', 'yes'],
    ['Account locked', 'yes'],
    ['You have exceeded the number of allowed sign-in attempts.', 'yes'],
    ['Votre compte est verrouillé.', 'yes'],
    ['Ihr Konto wurde gesperrt.', 'yes'],
    // Workday says this of any wrong password: it settles nothing.
    ['You may have entered the wrong email address or password or your account might be locked.', 'maybe'],
    ['Your account may have been locked.', 'maybe'],
    ['Invalid username or password. Please try again.', ''],
    ['We store your data on locked servers.', ''],
  ];
  for (const [text, want] of locked) assert.equal(accounts.lockedOut(text), want, text);
  for (const text of [
    'We couldn’t find an account with that email address.',
    'No account found for this email.',
    'User does not exist.',
    'This email address is not registered.',
    'You are not yet registered with us.',
  ])
    assert.equal(accounts.unknownAccount(text), true, text);
  for (const text of [
    'We couldn’t find an account with that email and password.',
    'Wrong email address or password.',
    'Don’t have an account yet? Create one.',
    'An account with this email address already exists.',
    '',
  ])
    assert.equal(accounts.unknownAccount(text), false, text);
});

test('Workday’s “Sign in with email” beside other services’ buttons', () => {
  for (const t of [
    'Sign in with email',
    'Sign In with Email',
    'Continue with email',
    'Sign in with your email address',
  ])
    assert.equal(accounts.intent(t), 'to-email', t);
  for (const t of ['Sign in with Google', 'Sign in with Apple', 'Sign in with LinkedIn', 'Apply with email'])
    assert.equal(accounts.intent(t), null, t);
});

test('the employer behind a shared portal host, and CAPTCHA frames', () => {
  assert.equal(
    accounts.portal('https://career8.successfactors.com/career?company=MoodysProd&career_ns=job_listing'),
    'company:moodysprod',
  );
  // After a POST the address has no company: the page's hidden career_company says it.
  assert.equal(
    accounts.portal('https://career8.successfactors.com/career?_s.crb=abc', {
      company: 'MoodysProd',
      careerCompany: true,
    }),
    'company:moodysprod',
  );
  assert.equal(accounts.portal('https://career5.sapsf.eu/portalcareer?company=AZGROUPPROD'), 'company:azgroupprod');
  assert.equal(accounts.portal('https://wd3.myworkdaysite.com/en-US/recruiting/acme/External'), 'tenant:acme');
  for (const [url, tenant] of [
    ['https://jobs.dayforcehcm.com/en-GB/crippspeople/CRIPPSEMERGINGTALENT/jobs/1164', 'crippspeople'],
    ['https://careersmanager.pageuppeople.com/920/cw/en/job/498332/quality-engineering-graduate', '920'],
    ['https://secure.dc3.pageuppeople.com/apply/920/gateway/default.aspx?c=apply&lJobID=498332', '920'],
    ['https://recruiting.ultipro.com/ACM1000/JobBoard/abc/OpportunityDetail?opportunityId=8d1c', 'acm1000'],
    ['https://sjobs.brassring.com/TGnewUI/Search/Home/Home?partnerid=25678&siteid=5275', '25678'],
  ]) {
    assert.equal(accounts.portal(url), `tenant:${tenant}`, url);
    assert.equal(accounts.sharedHost(new URL(url).hostname), true, url);
  }
  assert.equal(accounts.portal('https://acme.wd5.myworkdayjobs.com/en-US/careers/login'), '');
  assert.equal(accounts.portal('https://careers.example.com/login?company=Other'), '', 'not a shared portal');
  assert.equal(accounts.isCaptchaFrame('https://www.google.com/recaptcha/api2/anchor?ar=1&k=6Lc'), true);
  assert.equal(accounts.isCaptchaFrame('https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html'), true);
  assert.equal(
    accounts.isCaptchaFrame('https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile'),
    true,
  );
  assert.equal(accounts.isCaptchaFrame('https://client-api.arkoselabs.com/fc/gc/'), true);
  // Recruitee's own copy of hCaptcha.
  assert.equal(
    accounts.isCaptchaFrame('https://captcha-assets.recruiteecdn.com/captcha/v1/abc/static/hcaptcha-enclave.html'),
    true,
  );
  assert.equal(accounts.isCaptchaFrame('https://boards.greenhouse.io/embed/job_app'), false);
});

const SF_POLICY =
  'Password must be at least 8 characters long. Password must not be longer than 18 characters. Password must contain at least one upper case and one lower case letter. Password must contain at least one number or punctuation character. Password must not contain space or unicode characters.';

test('password rules read from sign-up pages', () => {
  const pick = (r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v && v !== 'any'));
  assert.deepEqual(pick(passwords.parseRules({ text: SF_POLICY, maxLength: 99 })), {
    minLength: 8,
    maxLength: 18,
    upper: true,
    lower: true,
    digitOrSymbol: true,
    noSpaces: true,
    ascii: true,
  });
  // Workday-style requirement list.
  assert.deepEqual(
    pick(
      passwords.parseRules({
        text: 'Password Requirements:\n• A minimum of 8 characters\n• One uppercase alphabetic character\n• One lowercase alphabetic character\n• One numeric character\n• One special character',
      }),
    ),
    { minLength: 8, upper: true, lower: true, digit: true, symbol: true },
  );
  const r = (text, extra) => passwords.parseRules(Object.assign({ text }, extra));
  assert.deepEqual(
    [r('Your password must be 8-20 characters long.').minLength, r('8-20 characters').maxLength],
    [8, 20],
  );
  assert.equal(r('Use 12 or more characters with a mix of letters, numbers & symbols').minLength, 12);
  assert.equal(r('Must be at least eight characters').minLength, 8);
  assert.equal(r('Must be no less than 8 and less than 21 characters.').maxLength, 20);
  assert.equal(r('Letters and numbers only.').symbols, 'none');
  assert.equal(r('Special characters are not allowed.').symbols, 'none');
  assert.equal(r('Must contain at least 1 special character (!@#$%^&*)').symbols, '!@#$%^&*');
  assert.equal(r('Allowed special characters: ! @ # $ %').symbols, '!@#$%');
  assert.equal(r('Password cannot contain the following characters: < > & " \'').forbidden, '<>&"\'');
  assert.equal(r('The characters < and > are not allowed.').forbidden, '<>');
  assert.equal(r('No more than 2 identical characters in a row.').maxRepeat, 2);
  assert.equal(r('Cannot contain 3 consecutive identical characters').maxRepeat, 2);
  assert.equal(r('Must begin with a letter').startLetter, true);
  assert.equal(r('Must not contain your name or email address').noPersonal, true);
  // A phone number's digits are not a password length.
  assert.equal(r('Phone number must be at least 10 digits').minLength, 0);
  assert.deepEqual(pick(r('', { minLength: 10, maxLength: 12, pattern: '[A-Za-z0-9]+' })), {
    minLength: 10,
    maxLength: 12,
    pattern: '[A-Za-z0-9]+',
  });
});

test('passwords made to fit, and passwords checked against, a page’s rules', () => {
  const pages = [
    passwords.parseRules({ text: SF_POLICY, maxLength: 99 }),
    passwords.parseRules({ minLength: 10, maxLength: 12, pattern: '[A-Za-z0-9]+' }),
    passwords.parseRules({ text: 'One special character (! @ # $ %). 10 to 16 characters. One uppercase letter.' }),
    passwords.parseRules({ text: 'Password cannot contain the following characters: ! @ # $ % ^ & * - _ = + ?' }),
    passwords.parseRules({ text: 'No repeated characters. Must start with a letter.', maxLength: 10 }),
  ];
  for (const rules of pages)
    for (let i = 0; i < 150; i++) {
      const pw = passwords.generatePassword({ rules });
      assert.deepEqual(passwords.checkPassword(pw, rules), [], `${pw} for ${JSON.stringify(rules)}`);
    }
  assert.equal(passwords.generatePassword({ rules: pages[0] }).length, 18, 'as long as the page allows, up to 20');
  assert.equal(passwords.generatePassword().length, 20, 'no rules: as before');
  const sf = pages[0];
  assert.deepEqual(passwords.checkPassword('Default-Password-Far-Too-Long', sf), ['longer than 18 characters']);
  assert.deepEqual(passwords.checkPassword('Pass word1', sf), ['contains a space']);
  assert.deepEqual(passwords.checkPassword('alllowercase1', sf), ['no capital letter']);
  assert.deepEqual(passwords.checkPassword('NoDigitsHere', sf), ['no number or special character']);
  assert.deepEqual(passwords.checkPassword('Moodys-Pass-24', sf), []);
  const personal = passwords.parseRules({ text: 'Must not contain your name or email address' });
  assert.deepEqual(passwords.checkPassword('Ada-Rocks-2024', personal, { email: 'ada@example.com', names: ['Ada'] }), [
    'contains your name or email',
  ]);
});

test('logins on shared portal hosts: one employer’s is not another’s', () => {
  const data = {
    credentials: [
      { host: 'career8.successfactors.com', portal: 'company:moodysprod', password: 'moodys' },
      { host: 'career8.successfactors.com', password: 'legacy' },
      { host: 'acme.wd5.myworkdayjobs.com', password: 'acme' },
    ],
  };
  const host = 'career8.successfactors.com';
  assert.equal(passwords.findCredential(data, host, 'company:moodysprod').password, 'moodys');
  assert.equal(passwords.findCredential(data, host, 'company:other').password, 'legacy', 'filled as a guess');
  assert.equal(passwords.findCredential(data, host, 'company:other', true), null, 'but no account is known there');
  assert.equal(passwords.findCredential(data, host, 'company:moodysprod', true).password, 'moodys');
  assert.equal(passwords.findCredential(data, 'acme.wd5.myworkdayjobs.com', '', true).password, 'acme');
  // A page that doesn't say which employer: the host's own login, never Moody's (saved first or last).
  assert.equal(passwords.findCredential(data, host, '').password, 'legacy');
  assert.equal(passwords.findCredential({ credentials: [...data.credentials].reverse() }, host, '').password, 'legacy');
  assert.equal(passwords.findCredential(data, host, '', true).password, 'legacy');
  // Only Moody's saved there: offered as a guess, but no account is known for the host itself.
  const moodys = { credentials: [data.credentials[0]] };
  assert.equal(passwords.findCredential(moodys, host, '').password, 'moodys');
  assert.equal(passwords.findCredential(moodys, host, '', true), null);
});

test('dialling codes', () => {
  assert.equal(geo.dialCode('United Kingdom'), '44');
  assert.equal(geo.dialCode('USA'), '1');
  assert.equal(geo.countryOfDial('+1'), 'US');
  assert.equal(geo.countryOfDial('44'), 'GB');
  assert.equal(geo.countryOfDial('7'), 'RU');
  assert.equal(geo.countryOfDial('33'), 'FR');
  assert.deepEqual(geo.splitPhone('+44 7700 900123'), { code: '44', national: '7700 900123' });
  assert.deepEqual(geo.splitPhone('0044 (0)20 7946 0958'), { code: '44', national: '20 7946 0958' });
  assert.deepEqual(geo.splitPhone('+1-415-555-0100'), { code: '1', national: '415-555-0100' });
  assert.deepEqual(geo.splitPhone('+353 87 123 4567'), { code: '353', national: '87 123 4567' });
  assert.equal(geo.splitPhone('07700 900123'), null);
  assert.ok(
    geo.COUNTRIES.every((row) => geo.dialCode(row[0])),
    'every country has a code',
  );
});

test('declinesCookies: only a cookie banner\u2019s own way to turn the cookies down', () => {
  for (const t of [
    'Decline all',
    'Reject all',
    'Reject All Cookies',
    'Decline optional cookies',
    'Reject non-essential cookies',
    'Necessary cookies only',
    'Only essential cookies',
    'Use only necessary cookies',
    'Allow only necessary',
    'Refuse all',
  ])
    assert.ok(accounts.declinesCookies(t), t);
  for (const t of [
    'Accept all',
    'Allow all',
    'Accept',
    'Cookies settings',
    'Necessary',
    'Decline and submit',
    'Reject application',
    'Submit application',
    'Decline offer',
    'Continue',
    'Decline',
    'Reject',
    'Refuse',
    'Deny',
  ])
    assert.ok(!accounts.declinesCookies(t), t);
});

test('a form to write to the firm with is told from an application by what it asks', () => {
  const row = (label, type = '', kind = 'text', options = []) => ({ label, type, kind, options });
  const who = [row('Name', 'name.full'), row('Email', 'email'), row('Phone', 'phone')];
  const message = row('Message', '', 'textarea');
  const is = (rows, text) => accounts.contactForm(rows, text);
  // Cripps, on its trainee programme's page, under "Apply now".
  const about = [
    'About you*',
    "I'm an individual",
    "I'm a company representative",
    "I'm interested in working at Cripps",
  ];
  const cripps = [
    row('Title', 'name.prefix'),
    ...who,
    row('Company', 'exp.company'),
    row('About you', '', 'select', about),
  ];
  assert.ok(is([...cripps, message], 'Contact us Title* First name* Message* Submit'));
  // Broadfield's frame, and Leathes Prior's "get in touch with our recruitment team".
  const heard = row('HOW DID YOU HEAR ABOUT US?', 'job.referralSource', 'radio', ['REFERRAL', 'OTHER']);
  assert.ok(
    is([
      ...who,
      row('JOB TITLE', 'exp.title'),
      row('COMPANY', 'exp.company'),
      message,
      heard,
      row('I acknowledge', 'optIn', 'checkbox'),
    ]),
  );
  assert.ok(
    is(
      [...who, message],
      'get in touch with our recruitment team Name* By clicking submit, you agree to our Privacy Policy',
    ),
  );
  for (const label of [
    'Your message',
    'Your enquiry',
    'Questions or comments',
    'How can we help you?',
    'Nature of your enquiry',
  ])
    assert.ok(is([...who, row(label, '', 'textarea')]), label);
  // Applications with a "Message" of their own: Roxel's (and a CV), EPS's ("Enquiry type": "Job Application"), Dedalus
  // Labs' questions, one that says it is one, and one that asks anything of the job.
  assert.ok(!is([...who, message, row('Your resume', 'file.resume', 'file')]));
  assert.ok(!is([...who, message, row('Enquiry Type', '', 'select', ['General Enquiry', 'Job Application'])]));
  assert.ok(!is([...who, message, row('LinkedIn', 'links.linkedin')]));
  assert.ok(!is([...who, message, row('Which role are you interested in?')]));
  assert.ok(!is([...who, message, row('Which team are you interested in?', '', 'select', ['Trading', 'Research'])]));
  assert.ok(!is([...who, message], 'Apply for this role Name Email Message Send application'));
  assert.ok(!is([...who, message], 'Register your interest'));
  assert.ok(
    !is([
      ...who,
      row('Why this role at Dedalus?', '', 'textarea'),
      row('Comments or additional info?', '', 'textarea'),
    ]),
  );
  // Nothing to write in, or nowhere to answer it to: a sign-up, a chat.
  assert.ok(!is(who));
  assert.ok(!is([message]));
});
