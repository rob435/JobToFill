// Which of a page's words are somebody's answers (content/review.js), on pages parsed by linkedom: reviews laid out in
// every way seen, in languages the rules don't know, and beside them the employer's own words, which stay.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseHTML } = require('linkedom');
const { said } = require('./said');

/** Each page's answers gone and its own words kept: { name: [html, what was answered, what stays] }. */
function gone(cases) {
  for (const [name, [html, answers, stays]] of Object.entries(cases)) {
    const { text } = said(html);
    assert.doesNotMatch(text, answers, name);
    if (stays) assert.match(text, stays, name);
  }
}

/** Every word of each page stays. */
function kept(cases) {
  for (const [name, html] of Object.entries(cases)) {
    const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
    assert.equal(said(html).text.replace(/[|\s]/g, ''), document.body.textContent.replace(/\s/g, ''), name);
  }
}

test('an answer to a private question goes however the two stand on the page', () => {
  gone({
    'question and answer alike (Tailwind)': [
      '<div><p class="text-sm">Sexual orientation</p><p class="text-sm">Pansexual</p></div>',
      /Pansexual/,
      /^Sexual orientation\|/,
    ],
    'a row with its Edit': [
      '<table><tr><td>Ethnic group</td><td>Black Caribbean</td><td><a href="#">Edit</a></td></tr></table>',
      /Caribbean/,
      /^Ethnic group\|.*\|Edit$/,
    ],
    'a row that starts with its number': [
      '<table><tr><td>12</td><td>Ethnic group</td><td>Black Caribbean</td></tr></table>',
      /Caribbean/,
      /^12\|Ethnic group/,
    ],
    'two pairs a row': [
      '<table><tr><td>Gender</td><td>Woman</td><td>Marital status</td><td>Separated</td></tr></table>',
      /Woman|Separated/,
      /^Gender\|.*\|Marital status\|/,
    ],
    '“#”, “Question”, “Response”': [
      '<table><tr><th>#</th><th>Question</th><th>Response</th></tr><tr><td>1</td><td>Do you have any health conditions?</td><td>Insulin pump</td></tr><tr><td>2</td><td>What is your notice period?</td><td>Seven weeks</td></tr></table>',
      /Insulin|Seven/,
      /Question\|Response\|1\|Do you have any health conditions\?/,
    ],
    'the labels over the values': [
      '<table><tr><td>Ethnic group</td></tr><tr><td>Black Caribbean</td></tr></table>',
      /Caribbean/,
      /^Ethnic group/,
    ],
    'a chip': [
      '<div><p>Ethnic group</p><div class="MuiChip-root"><span class="MuiChip-label">Black Caribbean</span></div></div>',
      /Caribbean/,
      /^Ethnic group/,
    ],
    'a card that is a button': [
      '<button type="button"><span>Do you have a disability?</span><div>Yes, type 1 diabetic</div></button>',
      /diabetic/,
      /disability\?/,
    ],
    'a card with role="button"': [
      '<div role="button" tabindex="0"><div>Religion or belief</div><div>Rastafarian</div></div>',
      /Rastafarian/,
      /^Religion or belief/,
    ],
    'the value over its caption': [
      '<div class="stat"><strong>Black Caribbean</strong><br><small>Ethnic group</small></div>',
      /Caribbean/,
      /Ethnic group$/,
    ],
    'a question six levels down': [
      '<div class="row"><div><div><div><div><span>Ethnic group</span></div></div></div></div><div><div><span>Black Caribbean</span></div></div></div>',
      /Caribbean/,
      /^Ethnic group/,
    ],
    'ten lines': [
      `<div><h4>Please describe your disability</h4><p>${'Tired in the evenings.<br>'.repeat(9)}Walking stick.</p></div>`,
      /Tired|Walking/,
      /^Please describe your disability/,
    ],
    'bars, brackets, dashes, arrows': [
      '<p>Q14 | Marital status | Separated</p><p>Ethnic group (Black Caribbean)</p><p>Disability – partially sighted</p><p>Gender → Demigirl</p>',
      /Separated|Caribbean|sighted|Demigirl/,
      /Marital status \|.*\|Ethnic group \(.*\)\|Disability – .*\|Gender → /,
    ],
    'several in one line': [
      '<p>Role: Analyst | Gender: Woman | Disability: Deaf in one ear</p><p>Name: R. Okonkwo, gender: woman</p>',
      /Woman|Deaf/i,
      /Role: .*Gender: .*Disability: /,
    ],
    '“Your answer:”': [
      '<div><p>What is your ethnic group?</p><p>Your answer: Black Caribbean</p></div><div><p>What is your religion?</p><p>Your answer:</p><p>Sikh</p></div>',
      /Caribbean|Sikh/,
      /Your answer: \[.*Your answer:\|/,
    ],
    'when it was answered, in between': [
      '<div class="log"><div><div>What is your ethnic group?</div><span>10:42</span></div><div><div>Black Caribbean</div></div></div>',
      /Caribbean/,
      /ethnic group\?\|10:42\|/,
    ],
    'a sentence': [
      '<p>You told us that you are registered blind.</p><p>As you told us you have epilepsy, we will arrange a break.</p>',
      /blind|epilepsy/,
      /^You told us that/,
    ],
    'an icon’s name in front': [
      '<div><i class="material-icons">person</i> <span>Gender</span> <span>Woman</span></div>',
      /Woman/,
      /Gender/,
    ],
    'cells drawn by CSS, all in one line': [
      '<div class="grid"><span>Marital status</span><span>Widowed</span><span>Disability</span><span>Deaf in one ear</span><span>City</span><span>Hull</span></div>',
      /Widowed|Deaf/,
      /Marital status\|.*\|Disability\|.*\|City/,
    ],
    'lined up with spaces, and by a tick': [
      '<pre>Gender:      Woman\nDisability:  Lupus\nReligion:    Sikh</pre><p>Religion ✔ Sikh</p>',
      /Woman|Lupus|Sikh/,
      /Gender: .*Disability: .*Religion: .*Religion ✔ /s,
    ],
    'no question at all': [
      '<div><span class="chip">Woman</span><span class="chip">Black African</span><span class="chip">Disabled</span></div>',
      /Woman|African|Disabled/,
    ],
    'under a heading that only names the subject': [
      '<section><h3>Diversity monitoring</h3><ul><li>Woman</li><li>Black Caribbean</li><li>Buddhist</li></ul></section>',
      /Woman|Caribbean|Buddhist/,
      /^Diversity monitoring/,
    ],
  });
});

test('a label is one however it is worded: cut short, long, with a full stop, with the employer in it', () => {
  gone({
    abbreviations: ['<dl><dt>Passport no.</dt><dd>533014227</dd></dl>', /533/, /^Passport no\.\|\[ID number\]/],
    'a full stop': ['<dl><dt>Please select your gender.</dt><dd>Woman</dd></dl>', /Woman/, /select your gender/],
    'a sentence after the question': [
      '<dl><dt>Do you consider yourself to have a disability? We ask so that we can support you.</dt><dd>Lupus</dd></dl>',
      /Lupus/,
      /We ask so that we can support you/,
    ],
    'long, with no question mark': [
      '<div><h4>Please indicate which of the following best describes your sexual orientation</h4><p>Pansexual</p></div>',
      /Pansexual/,
    ],
    'the employer in it': ['<dl><dt>Tell us about any disability</dt><dd>Lupus</dd></dl>', /Lupus/, /^Tell us about/],
    'a heading and its question': [
      '<dl><dt>RELIGION: What is your religion?</dt><dd>Sikh</dd></dl>',
      /Sikh/,
      /RELIGION: What/,
    ],
    'its abbreviation in brackets': ['<dl><dt>Religion or belief (RoB)</dt><dd>Sikh</dd></dl>', /Sikh/, /\(RoB\)/],
    'an answer like an instruction': [
      '<dl><dt>Do you have any health conditions?</dt><dd>Type 1 diabetes</dd></dl>',
      /diabetes/,
    ],
    'an answer that explains': [
      '<div><h4>Do you have any health conditions?</h4><p>Crohn’s disease. This flares up twice a year.</p></div><p>Health conditions: gout, our GP can confirm</p>',
      /Crohn|flares|gout/,
    ],
  });
});

test('what somebody has is the answer, though a tick box could ask it: only over a bare yes or no is it a question', () => {
  for (const asked of ['Do you have a disability?', 'Disability'])
    for (const has of [
      'Hearing impairment',
      'Type 1 diabetes',
      'Epilepsy',
      'Wheelchair user',
      'Sickle cell',
      'Deaf in one ear',
    ])
      for (const [name, html] of Object.entries({
        alike: `<div><p>${asked}</p><p>${has}</p></div><div><p>Gender</p><p>Woman</p></div>`,
        'a row': `<table><tr><td>${asked}</td><td>${has}</td><td>Edit</td></tr><tr><td>City</td><td>Hull</td><td>Edit</td></tr></table>`,
        'a heading': `<div><h4>${asked}</h4><span>${has}</span></div><div><h4>City</h4><span>Hull</span></div>`,
        chips: `<div><p>${asked}</p><div><span class="chip">${has}</span><span class="chip">Asthma</span></div></div>`,
        'over its caption': `<div><strong>${has}</strong><br><small>${asked}</small></div>`,
        'on a review': `<h1>Review your application</h1><h3>${asked}</h3><ul><li>${has}</li><li>Asthma</li></ul>`,
      })) {
        const { text } = said(html);
        assert.ok(
          !text.includes(has) && !text.includes('Asthma') && text.includes(asked),
          `${asked} ${has}, ${name}: ${text}`,
        );
      }
  assert.equal(said('<div><p>Hearing impairment</p><p>Yes</p></div>').text, 'Hearing impairment|[private answer]');
  assert.match(
    said('<p>Do you have a disability?</p><p>Your answer: Hearing impairment</p><p>since school</p>').text,
    /^Do you have a disability\?\|Your answer: \[private answer\]\|/,
  );
});

test('a page that shows somebody’s answers keeps none of them, whatever it asked', () => {
  gone({
    'screening questions alone': [
      '<h1>Review your application</h1><div><h4>What is your current salary?</h4><p>£61,300 plus bonus</p></div><div><h4>Who told you about this role?</h4><p>Bertram Okafor</p></div><div><h4>Why do you want to work here?</h4><p>Because he trained me at the Leeds desk.</p></div>',
      /61,300|Okafor|Leeds/,
      /^Review your application\|What is your current salary\?\|.*\|Who told you about this role\?\|.*\|Why do you want to work here\?/,
    ],
    'a summary by the GOV.UK kit': [
      '<h1>Check your answers before sending your application</h1><dl><div><dt>Name</dt><dd>Oyelaran Bright</dd><dd><a href="#">Change<span> name</span></a></dd></div><div><dt>Contact information</dt><dd>72 Guild Street<br>London<br>SE23 6FH</dd></div><div><dt>Allergies we should know of</dt><dd>Latex</dd></div></dl>',
      /Oyelaran|Guild|6FH|Latex/,
      /Name\|.*Change\|.*Contact information\|.*Allergies we should know of/,
    ],
    'its sections with no question in them': [
      '<h1>Your application</h1><div><h3>Employment</h3><p>Northwind Traders</p><p>Left because of bullying by my manager.</p></div><h3>References</h3><p>Dr Amara Obi, Leeds General, 0113 496 0123</p>',
      /bullying|Amara|0113/,
      /^Your application\|Employment\|.*\|References\|/,
    ],
    'sections and what is left empty': [
      '<h1>Application preview</h1><section><h2>About you</h2><div><b>Preferred pronouns</b><div>xe/xem</div></div><div><b>Expected salary</b><div>£58,000</div></div><div><b>Portfolio</b><div>Not provided</div></div></section>',
      /xem|58,000/,
      /About you\|Preferred pronouns\|.*\|Expected salary\|.*\|Portfolio\|Not provided/,
    ],
    Czech: [
      '<h1>Zkontrolujte svou žádost</h1><dl><dt>Jméno</dt><dd>Jana Veselá</dd><dt>Pohlaví</dt><dd>Žena</dd><dt>Rodné číslo</dt><dd>995714/1234</dd></dl>',
      /Jana|Žena|995714/,
      /Jméno\|.*\|Pohlaví\|.*\|Rodné číslo/,
    ],
    Finnish: [
      '<h1>Tarkista hakemuksesi</h1><dl><dt>Syntymäaika</dt><dd>14.7.1999</dd><dt>Sukupuoli</dt><dd>Nainen</dd><dt>Vamma tai sairaus</dt><dd>Epilepsia</dd></dl>',
      /1999|Nainen|Epilepsia/,
      /Syntymäaika\|.*\|Sukupuoli\|.*\|Vamma tai sairaus/,
    ],
    Japanese: [
      '<h1>入力内容の確認</h1><table><tr><td>生年月日</td><td>1999年7月14日</td></tr><tr><td>性別</td><td>女性</td></tr><tr><td>障害の有無</td><td>てんかん</td></tr></table>',
      /1999|女性|てんかん/,
      /生年月日\|.*\|性別\|.*\|障害の有無/,
    ],
    Arabic: [
      '<h1>مراجعة الطلب</h1><dl><dt>الجنس</dt><dd>أنثى</dd><dt>رقم الهوية</dt><dd>1098765432</dd><dt>الإعاقة</dt><dd>صرع</dd></dl>',
      /أنثى|1098765432|صرع/,
      /الجنس\|.*\|رقم الهوية\|.*\|الإعاقة/,
    ],
    'a language with no word for a review here': [
      '<dl><dt>Emri</dt><dd>Arta Hoxha</dd><dt>Email</dt><dd>arta@posthaus.example</dd><dt>Datëlindja</dt><dd>09.02.1998</dd><dt>Gjinia</dt><dd>Femër</dd></dl>',
      /Arta|1998|Femër/,
      /Emri\|.*\|Datëlindja\|.*\|Gjinia/,
    ],
  });
});

test('the employer’s own words stay, whatever they are about', () => {
  kept({
    'what veterans are':
      '<p>A “disabled veteran” is a veteran of the U.S. military who is entitled to compensation.</p>',
    'the race categories':
      '<ul><li>Asian (Not Hispanic or Latino) - A person having origins in any of the original peoples of the Far East.</li><li>Two or More Races - All persons who identify with more than one of the above.</li></ul>',
    'Form CC-305':
      '<h3>Voluntary Self-Identification of Disability</h3><p>Form CC-305</p><p>Page 1 of 1</p><h4>How do you know if you have a disability?</h4><p>A disability is a condition that substantially limits one or more of your “major life activities.” Disabilities include, but are not limited to:</p><ul><li>Blind or low vision</li><li>Diabetes</li><li>Epilepsy or other seizure disorder</li></ul>',
    benefits:
      '<h4>Medical insurance</h4><p>Private cover with Bupa</p><h4>Gender pay gap</h4><p>11.2% median</p><h4>Disability network</h4><p>A speaker series every spring</p>',
    'health as what they do':
      '<h1>Harbour Health</h1><p>Insurance for sailors</p><h3>Pre-employment medical</h3><p>A nurse will call you.</p><h5>Mental health support</h5><p>Free counselling</p>',
    'a paper to upload': '<div><h4>Passport</h4><p>A colour copy of the photo page</p><button>Upload</button></div>',
    'the sections of a policy':
      '<p><strong>6.3 &nbsp; </strong><strong>Criminal convictions and offences</strong></p><p>Kept only where the law says so.</p>',
    'questions people ask them':
      '<h4>Can I apply if I have a disability?</h4><p>Yes. Ask for adjustments early.</p><h4>Do you hire people with criminal convictions?</h4><p>Yes, each case is looked at on its merits.</p>',
    'the facts of a job':
      '<dl><dt>Reports to</dt><dd>Head of Desk</dd><dt>Security clearance</dt><dd>SC level</dd><dt>Working hours</dt><dd>37.5 a week</dd><dt>Drug test</dt><dd>Before the start date</dd></dl>',
    'its overview':
      '<h2>Overview</h2><table><tr><td>Location</td><td>Manchester</td></tr><tr><td>Salary</td><td>£32,000</td></tr><tr><td>Contact</td><td>Ruth Adler</td></tr></table>',
    'a list of jobs':
      '<div><div class="job"><h3>Nurse, Mental Health</h3><p>Leeds</p></div><div class="job"><h3>Disability Adviser</h3><p>York</p></div></div>',
    'the steps of the form':
      '<div class="steps"><div class="step">My information</div><div class="step">Criminal record</div><div class="step active">Documents</div><div class="step">Review</div></div><ol><li>Online form</li><li>Interview</li><li>Criminal record check</li><li>Offer</li></ol>',
    'choices drawn by the page':
      '<div><div>Do you have a disability?</div><div class="pill">Yes, I do</div><div class="pill">No, I don’t</div></div><div><p>What is your ethnic group?</p><ul><li>White</li><li>Black</li><li>Asian</li><li>Prefer not to say</li></ul></div>',
    'figures and cookies':
      '<table><tr><th>Gender</th><th>2025</th></tr><tr><td>Women</td><td>45%</td></tr></table><table><tr><th>Name</th><th>Provider</th><th>Expiration</th></tr><tr><td>_ga</td><td>Google</td><td>2 years</td></tr></table>',
    'what an answer is for':
      '<p>Gender: used only for reporting to the government and never shown to the hiring team.</p><p><b>Disability accommodation:</b> If you need help with this form, contact the recruiting team.</p>',
    'a review with nothing on it yet':
      '<h1>Review and submit</h1><p>Check each section before you send it.</p><p>You can’t change your answers afterwards.</p><button>Submit application</button>',
  });
});
