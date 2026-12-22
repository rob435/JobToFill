'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, desc, opts } = require('./helpers');

const { util, fields, matcher, decide } = load();

function richProfile() {
  const p = fields.createProfile('Everyday');
  Object.assign(p.personal, {
    prefix: 'Ms',
    firstName: 'Ada',
    middleName: 'Augusta',
    lastName: 'Lovelace',
    preferredName: 'Ada',
    username: 'ada_lovelace',
    displayName: 'Ada L.',
    organization: 'Babbage Institute',
    dob: '1995-12-10',
    nationality: 'United Kingdom',
  });
  Object.assign(p.contact, {
    email: 'ada@example.com',
    schoolEmail: 'ada@cam.ac.uk',
    phoneCountryCode: '+1',
    phone: '415 555 0198',
  });
  Object.assign(p.address, {
    line1: '185 Berry Street',
    line2: 'Apt 4B',
    city: 'San Francisco',
    state: 'California',
    postalCode: '94107',
    country: 'United States',
    organization: 'ShipCo LLC',
    deliveryInstructions: 'Leave with reception desk',
  });
  Object.assign(p.billing, {
    sameAsShipping: false,
    firstName: 'Augusta',
    lastName: 'King',
    organization: 'Billing Corp',
    line1: '12 St James Square',
    line2: '',
    city: 'London',
    state: 'Greater London',
    postalCode: 'SW1Y 4JH',
    country: 'United Kingdom',
    phone: '+44 20 7946 0958',
  });
  Object.assign(p.links, {
    linkedin: 'https://linkedin.com/in/adalovelace',
    github: 'https://github.com/adalovelace',
    twitter: 'https://x.com/adalovelace',
  });
  p.education = [
    {
      school: 'University of Cambridge',
      degree: 'BSc',
      field: 'Computer Science',
      gpa: '3.9',
      startDate: '2023-09',
      endDate: '2027-06',
    },
    {
      school: 'Camden Sixth Form',
      degree: 'A-levels',
      field: 'Mathematics',
      gpa: 'A*AA',
      startDate: '2021-09',
      endDate: '2023-06',
    },
  ];
  p.experience = [
    {
      company: 'Analytical Engines Ltd',
      title: 'Software Engineer',
      location: 'London, UK',
      startDate: '2024-06',
      endDate: '',
      current: true,
    },
  ];
  Object.assign(p.job, {
    authorized: 'Yes',
    sponsorship: 'No',
    relocate: 'Yes',
    onsite: 'Yes',
    locations: 'Toronto, New York, London',
    startDate: '2027-07-01',
    yearsExperience: '3',
  });
  Object.assign(p.eeo, {
    race: 'Prefer not to say',
    religion: 'No religion or belief',
  });
  Object.assign(p.compliance, {
    previouslyEmployed: 'No',
  });
  return p;
}

const typeOf = (d) => {
  const r = matcher.classify(d);
  return r ? (r.part ? `${r.type}:${r.part}` : r.type) : null;
};

/* ----------------------------------------------------- 1. 4-way formKind & JOB_TYPES */

test('4-way formKind classifies job, checkout, account, questionnaire, and general in strict priority', () => {
  const p = richProfile();

  // 1) job (ATS fields)
  const job = matcher.plan(
    [desc('First name'), desc('Email', { kind: 'email' }), desc({ label: 'Resume / CV' }, { kind: 'file' })],
    p,
  );
  assert.equal(job.context.formKind, 'job');
  assert.equal(job.context.jobContext, true);
  assert.equal(job.context.checkoutContext, false);
  assert.equal(job.context.accountContext, false);
  assert.equal(job.context.questionnaireContext, false);

  // 2) checkout (card fields or shipping + billing)
  const checkout = matcher.plan(
    [
      desc('Email', { kind: 'email' }),
      desc('Street address', { autocomplete: 'shipping street-address' }),
      desc('Card number'),
      desc('Expiration date'),
      desc('Security code'),
    ],
    p,
  );
  assert.equal(checkout.context.formKind, 'checkout');
  assert.equal(checkout.context.checkoutContext, true);
  assert.equal(checkout.context.jobContext, false);

  // 3) account (login / signup)
  const account = matcher.plan(
    [
      desc('Username'),
      desc('Password', { kind: 'password', autocomplete: 'new-password' }),
      desc('Confirm password', { kind: 'password' }),
    ],
    p,
  );
  assert.equal(account.context.formKind, 'account');
  assert.equal(account.context.accountContext, true);
  assert.equal(account.context.signup, true);
  assert.equal(account.context.jobContext, false);

  // 4) questionnaire (form builder host OR >=2 unclassified substantive fields)
  const msForms = matcher.plan(
    [
      desc('Full Name'),
      desc('LinkedIn URL'),
      desc('What topics would you like covered?'),
      desc('Dietary requirements'),
    ],
    p,
    { host: 'forms.office.com' },
  );
  assert.equal(msForms.context.formKind, 'questionnaire');
  assert.equal(msForms.context.questionnaireContext, true);
  assert.equal(msForms.context.jobContext, false);

  // 5) general (simple contact form)
  const contact = matcher.plan(
    [desc('Full name'), desc('Email', { kind: 'email' }), desc('Subject'), desc('Message', { kind: 'textarea' })],
    p,
  );
  assert.equal(contact.context.formKind, 'questionnaire'); // Subject + Message are 2 unknown fields
  const simpleContact = matcher.plan([desc('First name'), desc('Last name'), desc('Email', { kind: 'email' })], p);
  assert.equal(simpleContact.context.formKind, 'general');
  assert.equal(simpleContact.context.jobContext, false);
});

test('tightened JOB_TYPES: LinkedIn, Summary, or Job Title alone do not false-trigger jobContext', () => {
  const p = richProfile();
  // Wikipedia signup with Tools chrome checkbox + Username + Password
  const wiki = matcher.plan(
    [
      desc({ label: 'Tools' }, { kind: 'checkbox' }),
      desc('Username'),
      desc('Password', { kind: 'password' }),
      desc('Confirm password', { kind: 'password' }),
      desc('Email', { kind: 'email' }),
    ],
    p,
    { host: 'en.wikipedia.org' },
  );
  assert.equal(wiki.results[0].type, 'page');
  assert.equal(wiki.context.jobContext, false);
  assert.equal(wiki.context.formKind, 'account');

  // Speaker registration JotForm with LinkedIn, Title, Company, Summary
  const jotform = matcher.plan(
    [
      desc('First name'),
      desc('Email', { kind: 'email' }),
      desc('Company'),
      desc('Job title'),
      desc('LinkedIn URL'),
      desc('Bio / Summary', { kind: 'textarea' }),
    ],
    p,
    { host: 'form.jotform.com' },
  );
  assert.equal(jotform.context.jobContext, false);
  assert.equal(jotform.context.formKind, 'questionnaire');

  // Event questionnaire with "How did you hear about this workshop?" stays questionnaire (never job),
  // and does not fall back to "Other" on a non-job workshop dropdown.
  const workshopDescs = [
    desc('Full name'),
    desc('Email', { kind: 'email' }),
    desc('Subject'),
    desc('How did you hear about this workshop?', {
      kind: 'select',
      options: opts('A friend', 'Instagram', 'Poster', 'Other'),
    }),
    desc('T-shirt size', { kind: 'select', options: opts('S', 'M', 'L') }),
    desc('Additional notes', { kind: 'textarea' }),
  ];
  const workshop = matcher.plan(workshopDescs, p);
  assert.equal(workshop.context.formKind, 'questionnaire');
  assert.equal(workshop.context.jobContext, false);
  assert.equal(workshop.context.questionnaireContext, true);
  assert.equal(
    matcher.matchOption(
      workshopDescs[3].options,
      fields.resolve('job.referralSource', p, { ...workshop.context, options: workshopDescs[3].options }),
    ),
    -1,
  );

  // On an actual job application, "How did you hear about us?" still resolves normally.
  const jobWithHear = matcher.plan(
    [
      desc('First name'),
      desc({ label: 'Resume / CV' }, { kind: 'file' }),
      desc('How did you hear about us?', { kind: 'select', options: opts('LinkedIn', 'Other') }),
    ],
    p,
  );
  assert.equal(jobWithHear.context.formKind, 'job');
  assert.equal(jobWithHear.context.jobContext, true);
  assert.equal(fields.resolve('job.referralSource', p, jobWithHear.context).text, 'LinkedIn');

  // Minimal job application (ai-reveal.html: "Quant Research Intern - Acme Capital", Full name, LinkedIn, internship Q)
  // IS recognised as formKind: 'job' (both via title and via role heading/internship question + LinkedIn).
  const aiRevealDescs = [
    desc({ label: 'Full name', section: 'Quant Research Intern' }),
    desc({ label: 'LinkedIn profile', section: 'Quant Research Intern' }),
    desc(
      { label: 'Have you completed an internship at a financial firm?', section: 'Quant Research Intern' },
      { kind: 'select', options: opts('Select...', 'Yes', 'No') },
    ),
  ];
  const aiReveal = matcher.plan(aiRevealDescs, p, { title: 'Quant Research Intern - Acme Capital' });
  assert.equal(aiReveal.context.formKind, 'job');
  assert.equal(aiReveal.context.jobContext, true);
  const aiRevealNoTitle = matcher.plan(aiRevealDescs, p);
  assert.equal(aiRevealNoTitle.context.formKind, 'job');

  // add-dialog.html: First Name, Last Name, LinkedIn, "Why do you want to work here?" under Work Experience
  // counts as jobContext even without opts.title so addEntries() clicks the Education/Work Experience Add buttons.
  const addDialogDescs = [
    desc({ label: 'First Name', section: 'My Information', ancestors: 'application' }),
    desc({ label: 'Last Name', section: 'My Information', ancestors: 'application' }),
    desc({ label: 'LinkedIn profile', section: 'My Information', ancestors: 'application' }),
    desc(
      { label: 'Why do you want to work here?', section: 'Work Experience', ancestors: 'application' },
      { kind: 'textarea' },
    ),
  ];
  assert.equal(matcher.plan(addDialogDescs, p).context.jobContext, true);
  assert.equal(matcher.plan(addDialogDescs, p, { title: 'Apply: Graduate Analyst – Careers' }).context.formKind, 'job');

  // Workday My Information Step 1 ("How Did You Hear About Us?" with job-board options [LinkedIn, Job Board, ...])
  // IS recognised as jobContext even without opts.title, while workshop [A friend, Instagram, Poster] stays questionnaire.
  const wdStep1 = matcher.plan(
    [
      desc('First Name'),
      desc('Last Name'),
      desc('Email Address', { kind: 'email' }),
      desc('Phone Number', { kind: 'tel' }),
      desc('How Did You Hear About Us?', {
        kind: 'select',
        options: opts('LinkedIn', 'Job Board', 'Referral', 'Other'),
      }),
    ],
    p,
  );
  assert.equal(wdStep1.context.formKind, 'job');
  assert.equal(wdStep1.context.jobContext, true);
});

/* ----------------------------------------------------- 2. sectionScope, billing & otherPerson */

test('sectionScope: shipping, billing, sticky propagation, heading reset, and billingResolve without bleed', () => {
  const p = richProfile();
  const descs = [
    desc({ label: 'First name', section: 'Shipping Address' }, { autocomplete: 'shipping given-name' }),
    desc({ label: 'Address Line 1', section: 'Shipping Address' }),
    desc({ label: 'Address Line 2', section: 'Shipping Address' }),
    desc({ label: 'Company', section: 'Shipping Address' }),
    desc({ label: 'Billing address is the same as shipping' }, { kind: 'checkbox', options: opts('Same') }),
    desc({ label: 'First name', section: 'Billing Address' }),
    desc({ label: 'Address Line 1' }), // inherits sticky 'billing'
    desc({ label: 'Address Line 2' }), // inherits sticky 'billing'
    desc({ label: 'Company' }), // inherits sticky 'billing'
    desc({ label: 'Country' }), // inherits sticky 'billing'
    desc({ label: 'Card number', section: 'Payment' }), // resets sticky scope
  ];
  const { results, context } = matcher.plan(descs, p);
  assert.equal(context.formKind, 'checkout');
  assert.equal(context.hasShippingSection, true);
  assert.equal(context.hasBillingSection, true);
  assert.equal(results[0].sectionScope, 'shipping');
  assert.equal(results[1].sectionScope, 'shipping');
  assert.equal(results[4].type, 'billing.sameAsShipping');
  assert.equal(results[5].sectionScope, 'billing');
  assert.equal(results[6].sectionScope, 'billing');
  assert.equal(results[7].sectionScope, 'billing');
  assert.equal(results[8].sectionScope, 'billing');
  assert.equal(results[9].sectionScope, 'billing');
  assert.equal(results[9].type, 'address.country', 'billing company must not hijack billing country to exp.country');
  assert.equal(results[10].sectionScope, 'default');

  // With billing.sameAsShipping === false: separate billing resolves billing.* without bleeding shipping line2.
  assert.equal(fields.resolve('billing.sameAsShipping', p, { inverted: false }).canonical, 'no');
  assert.equal(fields.resolve('billing.sameAsShipping', p, { inverted: true }).canonical, 'yes');
  assert.equal(fields.resolve('name.first', p, { sectionScope: 'billing' }).text, 'Augusta');
  assert.equal(fields.resolve('address.line1', p, { sectionScope: 'billing' }).text, '12 St James Square');
  assert.equal(
    fields.resolve('address.line2', p, { sectionScope: 'billing' }),
    null,
    'never bleed shipping Apt 4B into separate billing address',
  );
  assert.equal(
    fields.resolve('exp.company', p, { sectionScope: 'billing', formKind: 'checkout' }).text,
    'Billing Corp',
  );
  assert.equal(fields.resolve('exp.company', p, { sectionScope: 'shipping', formKind: 'checkout' }).text, 'ShipCo LLC');
  assert.equal(fields.resolve('phone', p, { sectionScope: 'billing' }).text, '+44 20 7946 0958');

  // With billing.sameAsShipping === true (default): falls back to shipping/personal.
  p.billing.sameAsShipping = true;
  assert.equal(fields.resolve('billing.sameAsShipping', p, { inverted: false }).canonical, 'yes');
  assert.equal(fields.resolve('billing.sameAsShipping', p, { inverted: true }).canonical, 'no');
  assert.equal(fields.resolve('name.first', p, { sectionScope: 'billing' }).text, 'Ada');
  assert.equal(fields.resolve('address.line1', p, { sectionScope: 'billing' }).text, '185 Berry Street');
  assert.equal(fields.resolve('address.line2', p, { sectionScope: 'billing' }).text, 'Apt 4B');

  // autocompleteTokens array (Contract 3) takes highest precedence.
  const tokenPlan = matcher.plan(
    [
      desc('Street', { autocompleteTokens: ['section-bill', 'billing', 'street-address'] }),
      desc('Street', { autocompleteTokens: ['shipping', 'street-address'] }),
    ],
    p,
  );
  assert.equal(tokenPlan.results[0].sectionScope, 'billing');
  assert.equal(tokenPlan.results[1].sectionScope, 'shipping');
});

test('billing.sameAsShipping beats consent and optIn, supports inverted wording', () => {
  assert.equal(
    typeOf(desc({ label: 'Billing address is the same as shipping address' }, { kind: 'checkbox' })),
    'billing.sameAsShipping',
  );
  const inv = matcher.classify(desc({ label: 'Use a different billing address' }, { kind: 'checkbox' }));
  assert.equal(inv.type, 'billing.sameAsShipping');
  assert.equal(inv.inverted, true);
});

test('sectionScope otherPerson maps emergency contacts, guardian, child school, spouse to referee (leave: true)', () => {
  const p = richProfile();
  const descs = [
    desc('Your First Name'),
    desc('Emergency contact phone', { kind: 'tel' }),
    desc("Child's School"),
    desc('Parent / Guardian Email', { kind: 'email' }),
    desc({ label: 'Full name', section: 'Emergency Contact' }),
    desc({ label: 'Phone number', section: 'Emergency Contact' }, { kind: 'tel' }),
    desc(
      { question: 'What is the highest level of education completed by either of your parents or guardians?' },
      { kind: 'radio', options: opts('Degree', 'Secondary school') },
    ),
  ];
  const { results } = matcher.plan(descs, p);
  assert.equal(results[0].type, 'name.first');
  assert.equal(results[0].sectionScope, 'default');
  for (const idx of [1, 2, 3, 4, 5]) {
    assert.equal(results[idx].type, 'referee', `field ${idx} should be referee`);
    assert.equal(results[idx].sectionScope, 'otherPerson', `field ${idx} should be otherPerson`);
    assert.equal(decide.field(descs[idx], results[idx], p, {}).action, 'leave');
  }
  // EEO parent degree question is preserved (never hijacked into otherPerson).
  assert.equal(results[6].type, 'eeo.parentsDegree');
  assert.notEqual(results[6].sectionScope, 'otherPerson');
});

/* ----------------------------------------------------- 3. New profile fields & mirrorOf parity */

test('new general-form defs: name.display, address.deliveryInstructions, cc.postalCode, account.username', () => {
  const p = richProfile();
  // name.display uses legal name on job/checkout, displayName on account/general/questionnaire.
  assert.equal(fields.resolve('name.display', p, { formKind: 'account' }).text, 'Ada L.');
  assert.equal(fields.resolve('name.display', p, { formKind: 'general' }).text, 'Ada L.');
  assert.equal(fields.resolve('name.display', p, { formKind: 'job', jobContext: true }).text, 'Ada Lovelace');
  assert.equal(fields.resolve('name.display', p, { formKind: 'checkout' }).text, 'Ada Lovelace');

  // address.deliveryInstructions fills on checkout/general, never on job/account/questionnaire.
  assert.equal(typeOf(desc('Delivery instructions')), 'address.deliveryInstructions');
  assert.equal(
    fields.resolve('address.deliveryInstructions', p, { formKind: 'checkout' }).text,
    'Leave with reception desk',
  );
  assert.equal(fields.resolve('address.deliveryInstructions', p, { formKind: 'job', jobContext: true }), null);
  assert.equal(fields.resolve('address.deliveryInstructions', p, { formKind: 'account' }), null);

  // cc.postalCode prefers card.billingPostalCode, then billing.postalCode, then address.postalCode.
  assert.equal(
    fields.resolve('cc.postalCode', p, { secrets: { card: { billingPostalCode: 'EC1A 1BB' } } }).text,
    'EC1A 1BB',
  );
  assert.equal(fields.resolve('cc.postalCode', p, {}).text, 'SW1Y 4JH');
  p.billing.sameAsShipping = true;
  assert.equal(fields.resolve('cc.postalCode', p, {}).text, '94107');

  // account.username prefers saved login username, then personal.username on pure username boxes (never generated/default
  // credential email on signup); email on "Username or email".
  const genCred = { secrets: { credential: { username: 'ada@example.com', password: 'Gen!1', source: 'generated' } } };
  const defCred = { secrets: { credential: { username: 'ada@example.com', password: 'Def!1', source: 'default' } } };
  const savedCred = { secrets: { credential: { username: 'ada_saved', password: 'Sav!1', source: 'saved' } } };
  assert.equal(fields.resolve('account.username', p, { question: 'username' }).text, 'ada_lovelace');
  assert.equal(fields.resolve('account.username', p, { question: 'username', ...genCred }).text, 'ada_lovelace');
  assert.equal(fields.resolve('account.username', p, { question: 'username', ...defCred }).text, 'ada_lovelace');
  assert.equal(fields.resolve('account.username', p, { question: 'username', ...savedCred }).text, 'ada_saved');
  assert.equal(fields.resolve('account.username', p, { question: 'username or email' }).text, 'ada@example.com');
  // Without personal.username, never dump @ email (even from generated/default credential) into a pure username box on signup.
  p.personal.username = '';
  assert.equal(
    fields.resolve('account.username', p, { question: 'username', hasSeparateEmail: true, ...genCred }),
    null,
  );
  assert.equal(fields.resolve('account.username', p, { question: 'username', fieldSignup: true, ...defCred }), null);
  assert.equal(
    fields.resolve('account.username', p, { question: 'username', fieldSignup: true, ...savedCred }).text,
    'ada_saved',
  );
  assert.equal(
    fields.resolve('account.username', p, { question: 'username or email', fieldSignup: false }).text,
    'ada@example.com',
  );

  // Company resolution matrix across formKinds.
  assert.equal(
    fields.resolve('exp.company', p, { formKind: 'job', jobContext: true, index: 0 }).text,
    'Analytical Engines Ltd',
  );
  assert.equal(fields.resolve('exp.company', p, { formKind: 'account', index: 0 }).text, 'Babbage Institute');
  assert.equal(fields.resolve('exp.company', p, { formKind: 'questionnaire', index: 0 }).text, 'Babbage Institute');
});

test('cross-field mirrorOf parity in matcher.plan() and decide.page()', () => {
  const p = richProfile();
  // 1) University email followed by Confirm email mirrors schoolEmail (not personal email).
  const schoolForm = [
    desc('University email address', { kind: 'email' }),
    desc('Confirm email address', { kind: 'email' }),
    desc('Phone number', { kind: 'tel' }),
    desc('Confirm phone number', { kind: 'tel' }),
  ];
  const planned = matcher.plan(schoolForm, p);
  assert.equal(planned.results[0].type, 'email.school');
  assert.equal(planned.results[1].type, 'email.confirm');
  assert.equal(planned.results[1].mirrorOf, 0);
  assert.equal(planned.results[3].type, 'phone.confirm');
  assert.equal(planned.results[3].mirrorOf, 2);

  const out = decide.page(schoolForm, p);
  assert.equal(out[0].text, 'ada@cam.ac.uk');
  assert.equal(out[1].text, 'ada@cam.ac.uk', 'email.confirm must mirror primary email.school');
  assert.equal(out[3].text, out[2].text, 'phone.confirm must mirror primary phone');

  // 2) Confirm password is skipped if primary password was skipped/empty (no secret provided).
  const pwForm = [
    desc('Password', { kind: 'password', autocomplete: 'new-password' }),
    desc('Confirm password', { kind: 'password' }),
  ];
  const pwOut = decide.page(pwForm, p);
  assert.equal(pwOut[0].action, 'leave');
  assert.equal(pwOut[1].action, 'skip', 'passwordConfirm skips when primary password was not filled');

  // When primary password IS filled, passwordConfirm mirrors it exactly.
  const pwFilled = decide.page(pwForm, p, {
    context: { secrets: { credential: { password: 'S3cur3!Password', source: 'generated' } } },
  });
  assert.equal(pwFilled[0].action, 'fill');
  assert.equal(pwFilled[1].action, 'fill');
  assert.equal(pwFilled[1].text, 'S3cur3!Password');
});

/* ----------------------------------------------------- 4. Semantic fuzzy option matching */

test('semantic fuzzy option matching: fold(), opt.value codes, domain synonyms, stemming, and NONE_OPTION guard', () => {
  // Unicode accent & ligature & abbreviation folding
  assert.equal(matcher.fold('São Paulo'), 'sao paulo');
  assert.equal(matcher.fold('Montréal'), 'montreal');
  assert.equal(matcher.fold('Zürich'), 'zurich');
  assert.equal(matcher.fold('Straße'), 'strasse');
  assert.equal(matcher.fold('U.S.A.'), 'usa');
  assert.equal(matcher.matchOption(opts('London', 'Montréal', 'Paris'), fields.val('Montreal')), 1);
  assert.equal(matcher.matchOption(opts('Berlin', 'Zürich', 'Vienna'), fields.val('Zurich')), 1);

  // Structured opt.value code matching (country, region, month, year, cardBrand)
  assert.equal(
    matcher.matchOption(
      opts(['Royaume-Uni', 'GB'], ['États-Unis', 'US']),
      fields.resolve('address.country', richProfile()),
    ),
    1,
  );
  assert.equal(
    matcher.matchOption(
      opts(['NY - New York', 'NY'], ['CA - California', 'CA']),
      fields.resolve('address.state', richProfile()),
    ),
    1,
  );
  assert.equal(
    matcher.matchOption(
      opts(['04 - Avril', '04'], ['05 - Mai', '05']),
      fields.val('May', { kind: 'month', date: { year: 2029, month: 5, day: null } }),
    ),
    1,
  );
  assert.equal(
    matcher.matchOption(
      opts(['2028', '28'], ['2029', '29']),
      fields.val('2029', { kind: 'year', date: { year: 2029, month: 5, day: null } }),
    ),
    1,
  );
  assert.equal(
    matcher.matchOption(
      opts(['Visa', 'visa'], ['MC', 'mc'], ['Amex', 'amex']),
      fields.val('Mastercard', { kind: 'cardBrand' }),
    ),
    1,
  );
  assert.equal(
    matcher.matchOption(
      opts(['Visa', 'visa'], ['Mastercard', 'mc'], ['Amex', 'amex']),
      fields.val('American Express', { kind: 'cardBrand' }),
    ),
    2,
  );

  // Curated domain synonyms
  assert.equal(matcher.matchOption(opts('Home', 'Cell', 'Office'), fields.val('Mobile')), 1);
  assert.equal(matcher.matchOption(opts('Individual', 'Corporate'), fields.val('Business')), 1);
  assert.equal(matcher.matchOption(opts('Personal', 'Organization'), fields.val('Consumer')), 0);
  assert.equal(matcher.matchOption(opts('Doctor', 'Professor', 'Mr.'), fields.val('Dr')), 0);

  // Stemming + ordered token overlap
  assert.equal(
    matcher.matchOption(
      opts('Civil Engineering', 'Engineering / Software', 'Product Management'),
      fields.val('Software Engineer'),
    ),
    1,
  );
  // NONE_OPTION guardrail: never fuzzy-match "None of the above" for an unrelated value.
  assert.equal(matcher.matchOption(opts('None of the above', 'Other'), fields.val('Above average')), -1);

  // Expanded agreement / declination canonicals
  assert.equal(matcher.canonicalOf('Yes, I agree'), 'yes');
  assert.equal(matcher.canonicalOf('I accept'), 'yes');
  assert.equal(matcher.canonicalOf('No, thanks'), 'no');
  assert.equal(matcher.canonicalOf('Disagree'), 'no');
  assert.equal(matcher.canonicalOf('Decline to answer'), 'decline');
  assert.equal(matcher.canonicalOf('No answer'), 'decline');
  assert.equal(matcher.canonicalOf('No, I prefer not to say'), 'decline');
});

/* ----------------------------------------------------- 5. Smart matchCustom() */

test('smart matchCustom: scope filtering, Tier-2 semantic match, subject/kind guards, priority ordering', () => {
  const answers = [
    {
      id: 'a1',
      question: 'T-shirt size',
      answer: 'M',
      scope: 'any',
      matchMode: 'smart',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'a2',
      question: 'Dietary restrictions',
      answer: 'Vegetarian',
      scope: 'any',
      matchMode: 'smart',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'a3',
      question: 'T-shirt size',
      answer: 'L',
      scope: 'host',
      host: 'conf.example.org',
      matchMode: 'smart',
      updatedAt: '2026-02-01T00:00:00Z',
    },
    {
      id: 'a4',
      question: 'Personal notes',
      answer: 'A very long multi-sentence note that definitely exceeds sixty characters in length for testing.',
      scope: 'any',
      matchMode: 'smart',
    },
    {
      id: 'a5',
      question: 'Exact only phrase',
      answer: 'EXACT',
      scope: 'any',
      matchMode: 'exact',
    },
  ];

  // Tier 2 compound folding + synonym match ("What is your shirt size?" -> "T-shirt size")
  assert.equal(matcher.matchCustom(desc('What is your shirt size?'), answers, { host: 'other.com' }).answer, 'M');
  assert.equal(
    matcher.matchCustom(desc('Do you have any dietary requirements?'), answers, { host: 'other.com' }).answer,
    'Vegetarian',
  );

  // Host scope beats global scope on matching host (and subdomain), ignored on other hosts.
  assert.equal(matcher.matchCustom(desc('Shirt size'), answers, { host: 'reg.conf.example.org' }).answer, 'L');
  assert.equal(matcher.matchCustom(desc('Shirt size'), answers, { host: 'unrelated.org' }).answer, 'M');

  // Subject conflict guard: "Billing notes" must not match "Personal notes", "Child's shirt size" must not match "T-shirt size".
  assert.equal(matcher.matchCustom(desc("Child's shirt size"), answers, { host: 'other.com' }), null);
  assert.equal(matcher.matchCustom(desc('Company notes'), answers, { host: 'other.com' }), null);

  // Kind compatibility guard: >60 char answer never enters select/number, and choice options must actually match.
  assert.equal(
    matcher.matchCustom(desc('Personal notes', { kind: 'select', options: opts('Short', 'Other') }), answers),
    null,
  );
  assert.equal(
    matcher.matchCustom(
      desc('What is your shirt size?', { kind: 'select', options: opts('XS', 'S', 'M', 'L') }),
      answers,
    ).answer,
    'M',
  );
  assert.equal(
    matcher.matchCustom(desc('What is your shirt size?', { kind: 'select', options: opts('Red', 'Blue') }), answers),
    null,
  );

  // matchMode: 'exact' skips Tier 2 fuzzy matching.
  assert.equal(matcher.matchCustom(desc('Only phrase exact'), answers), null);
});

/* ----------------------------------------------------- 6. Card / payment safety (#6, #18) */

test('card safety: cc.cvc/cc.exp/cc.name gating, Verification code in card context, cc-given-name, MM / YY', () => {
  const p = richProfile();
  // Bare "Security code" without card context is NOT cc.cvc; inside card form/frame it IS cc.cvc.
  assert.equal(typeOf(desc('Security code')), null);
  assert.equal(typeOf(desc('Enter the security code')), 'otp');
  const twoFa = matcher.plan([desc('Email', { kind: 'email' }), desc('Security code'), desc('Verification code')], p);
  assert.notEqual(twoFa.results[1] && twoFa.results[1].type, 'cc.cvc');
  assert.equal(twoFa.results[2].type, 'otp');

  // Inside card form: both "Security code" and "Verification code" become cc.cvc (beating otp), and compact ZIP -> cc.postalCode.
  const cardForm = matcher.plan(
    [desc('Card number'), desc('Expiration date'), desc('Verification code'), desc('ZIP code')],
    p,
  );
  assert.equal(cardForm.results[0].type, 'cc.number');
  assert.equal(cardForm.results[1].type, 'cc.exp');
  assert.equal(cardForm.results[2].type, 'cc.cvc');
  assert.equal(cardForm.results[3].type, 'cc.postalCode');

  // Hosted payment iframe host enables card context even for single-field iframes.
  const stripeCvc = matcher.plan([desc('Security code')], p, { host: 'js.stripe.com' });
  assert.equal(stripeCvc.results[0].type, 'cc.cvc');

  // cc.exp gated against coupon/cert/ID expiry and outside card context.
  assert.notEqual(typeOf(desc('Coupon expiration date')), 'cc.exp');
  assert.equal(typeOf(desc('Certificate expiry date')), null);
  assert.equal(typeOf(desc('ID expiration date')), null);
  const nonCardExpiry = matcher.plan([desc('First name'), desc('Expiration date')], p);
  assert.equal(nonCardExpiry.results[1].type, null);

  // cc.name gated against gift / loyalty cards; cc-given-name / cc-family-name supported.
  assert.notEqual(typeOf(desc('Name on gift card')), 'cc.name');
  assert.equal(typeOf(desc('Loyalty card holder')), null);
  assert.equal(typeOf(desc('First name', { autocomplete: 'cc-given-name' })), 'cc.name:first');
  assert.equal(typeOf(desc('Last name', { autocomplete: 'cc-family-name' })), 'cc.name:last');
  const card = { secrets: { card: { name: 'Ada Lovelace', expMonth: 4, expYear: 2029 } } };
  assert.equal(fields.resolve('cc.name', p, { ...card, part: 'first' }).text, 'Ada');
  assert.equal(fields.resolve('cc.name', p, { ...card, part: 'last' }).text, 'Lovelace');

  // formatDate MM / YY: compact 04/29 when no maxLength (checkout.html fixture), spaced 04 / 29 at maxLength: 7.
  const expVal = fields.resolve('cc.exp', p, card);
  assert.equal(matcher.formatForText(expVal, { placeholderRaw: 'MM / YY', signals: {} }), '04/29');
  assert.equal(matcher.formatForText(expVal, { maxLength: 7, signals: {} }), '04 / 29');
  assert.equal(matcher.formatForText(expVal, { placeholderRaw: 'MM / YY', maxLength: 7, signals: {} }), '04 / 29');
  assert.equal(matcher.formatForText(expVal, { placeholderRaw: 'MM / YYYY', maxLength: 9, signals: {} }), '04/2029');
});

/* ----------------------------------------------------- 7. Everyday pollution traps (#6, #18) */

test('everyday traps: Subject, newsletter email, search bars, per-form signup, Stripe Suite placeholder, Tally upload, marketing opt-ins, split phone', () => {
  const p = richProfile();

  // Contact-form "Subject" never becomes edu.field; education "Subject" still does.
  assert.equal(typeOf(desc('Subject')), null);
  assert.equal(typeOf(desc({ label: 'Subject', section: 'Education' })), 'edu.field');
  const flatEdu = matcher.plan([desc('University'), desc('Degree'), desc('Subject')], p);
  assert.equal(flatEdu.results[2].type, 'edu.field');

  // Footer/section newsletter <input type="email"> stays optIn (never overridden by fallback).
  assert.equal(
    typeOf(desc({ label: 'Email', section: 'Subscribe to our newsletter' }, { kind: 'email', autocomplete: 'email' })),
    'optIn',
  );
  assert.equal(
    typeOf(desc({ placeholder: 'Enter your email', ancestors: 'footer subscribe-form' }, { kind: 'email' })),
    'optIn',
  );

  // Search bars even with label/aria/question set (OpenCart "Search For Products", PyPI "Search PyPI").
  assert.equal(typeOf(desc({ label: 'Search For Products', name: 'search' })), 'page');
  assert.equal(typeOf(desc({ aria: 'Search PyPI', name: 'q' })), 'page');
  assert.equal(typeOf(desc({ label: 'Search by city or zip' })), 'page');

  // Per-form signup scoping: HN dual Login + Signup, Change Password, Single-password Mailchimp/OpenCart.
  const hn = matcher.plan(
    [
      desc({ label: 'username', section: 'Login' }, { formIndex: 0 }),
      desc(
        { label: 'password', section: 'Login' },
        { kind: 'password', autocomplete: 'current-password', formIndex: 0 },
      ),
      desc({ label: 'username', section: 'Create Account' }, { formIndex: 1 }),
      desc({ label: 'password', section: 'Create Account' }, { kind: 'password', formIndex: 1 }),
    ],
    p,
  );
  assert.equal(hn.results[1].signup, false, 'HN Login password must NOT be signup');
  assert.equal(hn.results[3].signup, true, 'HN Create Account password IS signup');
  // Login password refuses generated credentials.
  const genCred = { secrets: { credential: { password: 'GenPassword!1', source: 'generated' } } };
  assert.equal(
    decide.field(desc('password', { kind: 'password' }), hn.results[1], p, hn.context, { ctx: genCred }).action,
    'leave',
  );
  assert.equal(
    decide.field(desc('password', { kind: 'password' }), hn.results[3], p, hn.context, { ctx: genCred }).action,
    'fill',
  );

  // Change password form never sets signup=true.
  const changePw = matcher.plan(
    [
      desc('Current password', { kind: 'password', autocomplete: 'current-password' }),
      desc('New password', { kind: 'password', autocomplete: 'new-password' }),
      desc('Confirm new password', { kind: 'password' }),
    ],
    p,
  );
  assert.equal(changePw.context.signup, false);

  // Single-password Mailchimp signup: both [Email, Username, Password] AND 2-field [Email, Password] on
  // https://login.mailchimp.com/signup/ (subdomain "login." must not cancel "/signup/").
  const mailchimp = matcher.plan(
    [desc('Email', { kind: 'email' }), desc('Username'), desc('Password', { kind: 'password' })],
    p,
  );
  assert.equal(mailchimp.context.signup, true);
  assert.equal(mailchimp.results[1].hasSeparateEmail, true);
  const mailchimp2 = matcher.plan([desc('Email', { kind: 'email' }), desc('Password', { kind: 'password' })], p, {
    host: 'login.mailchimp.com',
    url: 'https://login.mailchimp.com/signup/',
    title: 'Signup | Mailchimp',
  });
  assert.equal(mailchimp2.context.signup, true, 'login. subdomain must not cancel /signup/ URL path');
  assert.equal(mailchimp2.results[1].signup, true);

  // Stripe Demo address input with "Suite 550" in placeholder stays address.line1 (never yields to address.line2).
  assert.equal(
    typeOf(desc({ label: 'Address', name: 'address', placeholder: '185 Berry Street Suite 550' })),
    'address.line1',
  );

  // Non-job file upload (Tally graphic elements & generic upload without jobContext) never gets file.resume.
  const tally = matcher.plan(
    [
      desc('Your Name'),
      desc('Email', { kind: 'email' }),
      desc({ label: 'Upload any graphic elements you would like to include' }, { kind: 'file' }),
      desc({ label: 'Attach file' }, { kind: 'file' }),
    ],
    p,
    { host: 'tally.so' },
  );
  assert.equal(tally.results[2] && tally.results[2].type, null);
  assert.equal(tally.results[3] && tally.results[3].type, null);

  // Bare retail/Shopify marketing opt-ins + SMS/Remember-me phone + Ashby SMS/WhatsApp radios.
  for (const label of [
    'Email me with news and offers',
    'Text me with news and offers',
    'Save my info for a faster checkout',
    'Remember me',
    'Create an account for faster checkout',
    "I don't want to receive emails about Mailchimp",
  ]) {
    assert.equal(typeOf(desc(label, { kind: 'checkbox' })), 'optIn', label);
  }
  assert.equal(
    typeOf(
      desc(
        { label: 'Phone number', section: 'Remember me — Save my info for faster checkout' },
        { kind: 'tel', autocomplete: 'tel' },
      ),
    ),
    'optIn',
  );
  assert.equal(
    typeOf(
      desc(
        { question: 'SMS Updates' },
        {
          kind: 'radio',
          options: opts('Yes, I consent to receiving SMS text messages about my application', 'No, I do not consent'),
        },
      ),
    ),
    'optIn',
  );

  // Commerce/chrome traps -> page (leave: true).
  for (const label of [
    'Coupon code',
    'Discount code',
    'Quantity',
    'Tip amount',
    'Order number',
    'Sort by',
    'Currency',
  ]) {
    assert.equal(typeOf(desc(label)), 'page', label);
  }

  // Bare "Title" guard: ticket form -> null; next to Address -> name.prefix; next to Company -> exp.title.
  const ticket = matcher.plan([desc('Title'), desc('Description', { kind: 'textarea' })], p);
  assert.equal(ticket.results[0].type, null);

  // LBG Phone Extension & I have a preferred name.
  assert.equal(typeOf(desc('Phone Extension')), 'contact.other');
  assert.equal(typeOf(desc('I have a preferred name', { kind: 'checkbox' })), 'name.hasPreferred');
  assert.equal(fields.resolve('name.hasPreferred', p, { jobContext: true }).canonical, 'no');

  // Non-job date exclusions.
  for (const label of ['Delivery date', 'Appointment date', 'Check-in date', 'Event date', 'Return date']) {
    assert.equal(typeOf(desc(label)), null, label);
  }

  // JotForm split phone (tel-area-code + tel-local): never puts full number in both!
  const jotPhone = matcher.plan(
    [
      desc('Area Code', { kind: 'tel', autocomplete: 'section-input_31 tel-area-code' }),
      desc('Phone Number', { kind: 'tel', autocomplete: 'section-input_31 tel-local' }),
    ],
    p,
  );
  assert.equal(jotPhone.results[0].type, 'phone');
  assert.equal(jotPhone.results[0].part, 'area');
  assert.equal(jotPhone.results[1].type, 'phone');
  assert.equal(jotPhone.results[1].part, 'local');
  assert.equal(fields.resolve('phone', p, { part: 'area' }).text, '415');
  assert.equal(fields.resolve('phone', p, { part: 'local' }).text, '555-0198');
});

/* ----------------------------------------------------- 8. Non-Workday/Greenhouse ATS bugs (#19) */

test('non-Workday/Greenhouse ATS fixes: Paylocity, Shopify, Ashby, Lever, Pinpoint, JazzHR, Rippling, Teamtailor', () => {
  const p = richProfile();
  const yn = opts('Yes', 'No');

  // Paylocity "Certifications & Awards" must NOT classify as edu.degree.
  assert.notEqual(typeOf(desc('Certifications & Awards')), 'edu.degree');
  assert.equal(typeOf(desc('Degree')), 'edu.degree');

  // Scalar/date rules must NOT match binary Yes/No questions without a date/window.
  assert.equal(
    typeOf(desc('Will you be returning to school after your internship?', { kind: 'select', options: yn })),
    'edu.returnToStudy',
  );
  assert.equal(
    typeOf(
      desc(
        'Internships at Shopify are a potential pathway to full time, permanent employment. Would you be able to begin working full-time at Shopify in 2027/2028?',
        { kind: 'select', options: opts('', 'Yes', 'No') },
      ),
    ),
    null,
  );
  assert.equal(typeOf(desc('Are you available for full-time start?', { kind: 'select', options: yn })), null);
  assert.equal(typeOf(desc('Do you have 3+ years of experience?', { kind: 'select', options: yn })), null);
  assert.notEqual(typeOf(desc('Do you have a graduation date yet?', { kind: 'select', options: yn })), 'edu.end');

  // Shopify preamble/clause hijacking fixes.
  assert.equal(
    typeOf(
      desc(
        "If you're currently enrolled in an educational institution, which educational institution are you attending?",
        { kind: 'select', options: opts('University of Waterloo', 'University of Cambridge', 'Other') },
      ),
    ),
    'edu.school',
  );
  assert.equal(
    typeOf(
      desc(
        'Which Shopify Port are you applying to work from? * Please note that Shopify does not provide immigration support or visa sponsorship for internships.',
        { kind: 'select', options: opts('Toronto', 'Ottawa', 'New York') },
      ),
    ),
    'job.locations',
  );
  assert.equal(
    typeOf(desc('Have you previously been an employee at Shopify?', { kind: 'select', options: yn })),
    'compliance.previouslyEmployed',
  );
  assert.equal(typeOf(desc('I confirm I have read and agree to the Candidate NDA', { kind: 'checkbox' })), 'consent');

  // Teamtailor Savills prior employment vs current employee.
  assert.equal(
    typeOf(desc('I am a previous employee of the Savills group', { kind: 'radio', options: yn })),
    'compliance.previouslyEmployed',
  );
  assert.equal(
    fields.resolve('compliance.previouslyEmployed', p, {
      question: util.normalize('I am a current employee of the Savills group'),
    }).canonical,
    'no',
  );

  // Ashby Shield "Office(s) to Relocate To" -> job.locations (not job.relocate).
  assert.equal(
    typeOf(desc('Office(s) to Relocate To', { kind: 'select', options: opts('San Diego', 'Washington DC', 'London') })),
    'job.locations',
  );

  // Lever tech stack not edu.school; grade level not edu.gpa; Lever Match Group "once you've graduated" -> current BSc.
  assert.notEqual(typeOf(desc('Describe your work/school experience tech stack', { kind: 'textarea' })), 'edu.school');
  assert.equal(
    typeOf(
      desc('What is your current grade level?', {
        kind: 'select',
        options: opts('Freshman', 'Sophomore', 'Junior', 'Senior'),
      }),
    ),
    'edu.year',
  );
  assert.equal(
    fields.resolve('edu.level', p, {
      jobContext: true,
      index: 0,
      question: util.normalize("Level of education completed once you've graduated?"),
    }).text,
    'BSc',
  );
  // Lever Saviynt: "What is your current degree program?" after an earlier degree question stays entry 0 (BSc), never A-levels.
  const saviyntPlan = matcher.plan(
    [
      desc('Degree', { kind: 'select', options: opts("Bachelor's Degree", "Master's Degree") }),
      desc('What is your current degree program?', {
        kind: 'radio',
        options: opts("Bachelor's Degree", "Master's Degree", 'Ph.D. / Doctorate', 'Other / Post-Doctoral'),
      }),
    ],
    p,
  );
  assert.equal(saviyntPlan.results[1].type, 'edu.degree');
  assert.equal(saviyntPlan.results[1].index, 0);
  assert.equal(
    fields.resolve('edu.degree', p, {
      jobContext: true,
      index: saviyntPlan.results[1].index,
      question: util.normalize('What is your current degree program?'),
    }).text,
    'BSc',
  );

  // Lever Veeva & Ashby Notion skills exclusions.
  assert.equal(
    typeOf(desc('Please rank your proficiency in Swift from 1 - 10', { kind: 'number', inputType: 'number' })),
    null,
  );
  assert.equal(
    typeOf(
      desc('Which part of the tech stack are you most interested in working in?', {
        kind: 'select',
        options: opts('Front-end', 'Back-end', 'Full-stack'),
      }),
    ),
    null,
  );

  // Pinpoint 2nd/3rd preference job-alert "Job Title" not exp.title.
  assert.equal(typeOf(desc({ label: 'Job Title', section: '2nd preference' }, { kind: 'combobox' })), null);
  assert.equal(typeOf(desc({ label: 'Job Title', section: '3rd preference' }, { kind: 'combobox' })), null);

  // Pinpoint / Rippling eeo.race "Decline to answer" & Ashby Instil eeo.religion "I do not belong to any religious community".
  assert.equal(
    matcher.matchOption(
      opts('White', 'Asian', 'Black or African American', 'Decline to answer'),
      fields.resolve('eeo.race', p),
    ),
    3,
  );
  // "Prefer not to say" must NEVER match "No" or "Yes" on a binary [Yes, No] EEO question (e.g. Workday DCS disability).
  p.eeo.disability = 'Prefer not to say';
  assert.equal(matcher.matchOption(opts('Select One', 'Yes', 'No'), fields.resolve('eeo.disability', p)), -1);
  assert.equal(matcher.matchOption(opts('Yes', 'No', 'No answer'), fields.resolve('eeo.disability', p)), 2);
  assert.equal(
    matcher.matchOption(
      opts('Christian', 'Muslim', 'I do not belong to any religious community', 'Prefer not to say'),
      fields.resolve('eeo.religion', p),
    ),
    2,
  );

  // Ashby Benchling job.authorized status options.
  assert.equal(
    matcher.matchOption(
      opts('Can work for any employer', 'Can work for current employer', 'Seeking work authorization'),
      fields.resolve('job.authorized', p, { jobContext: true }),
    ),
    0,
  );

  // JazzHR & Lever/Ashby job.onsite & job.referrer & ITAR/EAR US Person & X handle & Lever Zoox preferred full name.
  assert.equal(typeOf(desc('Are you able to work on-site?', { kind: 'radio', options: yn })), 'job.onsite');
  assert.equal(
    typeOf(desc('Are you able to meet our 3 days in office per week policy?', { kind: 'radio', options: yn })),
    'job.onsite',
  );
  assert.equal(typeOf(desc('Referred by')), 'job.referrer');
  assert.equal(
    typeOf(
      desc('Are you a U.S. Person as defined under ITAR/EAR export control regulations?', {
        kind: 'radio',
        options: yn,
      }),
    ),
    'citizen',
  );
  assert.equal(typeOf(desc({ label: 'X', placeholder: '@handle' })), 'links.twitter');
  assert.equal(fields.resolve('links.twitter', p, { question: 'x handle' }).text, '@adalovelace');
  assert.equal(
    typeOf(
      desc(
        'What is your preferred first name and last name? If your legal name matches your preferred name, you do not need to respond.',
        { kind: 'textarea' },
      ),
    ),
    'name.preferred',
  );
  assert.equal(
    fields.resolve('name.preferred', p, { question: 'what is your preferred first name and last name' }).text,
    'Ada Lovelace',
  );
});
