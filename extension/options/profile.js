/* JobToFill settings — the profile sections. Each renderer returns the nodes for #sections. */
import { el } from '../ui/common.js';
import { control, formatBytes, grid, group, sectionHead } from './controls.js';

const { store, util, fields } = globalThis.JTF;

const NONE = ['', '— don’t fill —'];
const YES_NO = [NONE, ['Yes', 'Yes'], ['No', 'No']];
const DECLINE = ['Decline to answer', 'Prefer not to say'];
const same = (values) => values.map((v) => [v, v]);

// prettier-ignore
const US_BROAD_RACES = [
  'American Indian or Alaska Native', 'Asian', 'Black or African American', 'Hispanic or Latino',
  'Native Hawaiian or Other Pacific Islander', 'White', 'Two or More Races',
];
const RACE_GROUPS = [...fields.ETHNICITY_CHOICES, { label: 'Broad categories (US forms)', items: US_BROAD_RACES }];
const YES_NO_DECLINE = [...YES_NO, DECLINE];

const CHOICES = {
  prefix: [['', '—'], ...same(['Mr', 'Ms', 'Mrs', 'Miss', 'Mx', 'Dr'])],
  phoneType: same(['Mobile', 'Home', 'Work']),
  contactMethod: [NONE, ...same(['Email', 'Phone', 'Text message', 'WhatsApp'])],
  gender: [NONE, ...same(['Male', 'Female', 'Non-binary']), DECLINE],
  // Detailed answers in optgroups (see RACE_GROUPS); the broad US categories stay for existing profiles.
  race: [NONE, ...RACE_GROUPS.flatMap((g) => g.items.map((v) => [v, v.replace(/^[^–]+ – /, '')])), DECLINE],
  hispanic: [...YES_NO, DECLINE],
  veteran: [NONE, ['No', 'I am not a protected veteran'], ['Yes', 'I identify as a protected veteran'], DECLINE],
  disability: [NONE, ['No', 'No, I don’t have a disability'], ['Yes', 'Yes, I have a disability'], DECLINE],
  // UK social-mobility monitoring (the Social Mobility Commission's standard questions)
  schoolType: [
    NONE,
    ...same([
      'State school (non-selective)',
      'State school (selective)',
      'Independent / fee-paying school',
      'Independent school with a 90%+ bursary',
      'School outside the UK',
    ]),
    DECLINE,
  ],
  freeSchoolMeals: [...YES_NO, ['I don’t know', 'I don’t know'], ['Not applicable', 'Not applicable'], DECLINE],
  sexualOrientation: [
    NONE,
    ...same(['Heterosexual / straight', 'Gay', 'Lesbian', 'Bisexual', 'Pansexual', 'Asexual', 'Queer']),
    ['Other sexual orientation', 'Other'],
    DECLINE,
  ],
  // prettier-ignore
  religion: [
    NONE,
    ...same([
      'No religion or belief', 'Agnostic', 'Buddhist', 'Christian', 'Hindu', 'Jewish', 'Muslim', 'Sikh',
      'Any other religion or belief',
    ]),
    DECLINE,
  ],
  // As UK monitoring forms list it; "Married / Civil Partnership" and the like are matched from these.
  maritalStatus: [
    NONE,
    ...same([
      'Single',
      'Married',
      'In a civil partnership',
      'Living with a partner',
      'Separated',
      'Divorced',
      'Widowed',
    ]),
    DECLINE,
  ],
  drivingLicence: [NONE, ['Full', 'Full'], ['Provisional', 'Provisional (still learning)'], ['No', 'No']],
  parentsDegree: [NONE, ['Yes', 'Yes, at least one has a degree'], ['No', 'No'], DECLINE],
  parentOccupation: [
    NONE,
    ...same([
      'Professional',
      'Manager / administrator',
      'Clerical / intermediate',
      'Technical / craft',
      'Routine / semi-routine',
      'Long-term unemployed',
      'Small business owner',
      'Other / not applicable',
    ]),
    DECLINE,
  ],
};

// prettier-ignore
export const DEGREES = [
  'High School Diploma', 'Associate’s Degree', 'Bachelor’s Degree', 'Bachelor of Science', 'Bachelor of Arts',
  'Bachelor of Engineering', 'Master’s Degree', 'Master of Science', 'Master of Arts', 'MBA', 'PhD', 'JD', 'MD',
];

// UK degree classes (and a master's Distinction / Merit), offered on the classification box: [value, description].
export const CLASSIFICATIONS = [
  ['First', 'First class (1st)'],
  ['2:1', 'Upper second (2.1, 2(i))'],
  ['2:2', 'Lower second (2.2, 2(ii))'],
  ['Third', 'Third class (3rd)'],
  ['Pass', 'Pass / ordinary degree'],
  ['Distinction', 'Master’s: distinction'],
  ['Merit', 'Master’s: merit'],
];

const f = (path, label, extra) => ({ path, label, ...extra });

const FORMS = {
  personal: {
    title: 'Personal & contact',
    intro: 'The basics every form asks for. Everything stays in this browser.',
    groups: [
      {
        title: 'Name',
        fields: [
          f('personal.prefix', 'Title', { type: 'select', options: CHOICES.prefix }),
          f('personal.firstName', 'First name', { autocomplete: 'given-name' }),
          f('personal.middleName', 'Middle name', { autocomplete: 'additional-name' }),
          f('personal.lastName', 'Last name', { autocomplete: 'family-name' }),
          f('personal.preferredName', 'Preferred name', {
            hint: 'Signs your cover letters. Forms always get your legal name, so “Known as” boxes get your first name.',
          }),
          f('personal.pronouns', 'Pronouns', { placeholder: 'e.g. she/her' }),
        ],
      },
      {
        title: 'Accounts & everyday forms',
        hint: 'Optional details for sign-ups, accounts, events and questionnaires.',
        fields: [
          f('personal.username', 'Username', {
            autocomplete: 'username',
            placeholder: 'ada_lovelace',
            hint: 'Used for sign-ups and account forms; sites that ask for “Username or email” still get your email.',
          }),
          f('personal.displayName', 'Display name', {
            autocomplete: 'nickname',
            placeholder: 'Ada',
            hint: 'Used on everyday forms and accounts; job applications still use your legal name.',
          }),
          f('personal.hometown', 'Hometown', { hint: 'The town you are from, which can differ from where you live.' }),
          f('personal.organization', 'Organisation', {
            autocomplete: 'organization',
            placeholder: 'e.g. Acme Ltd or University of Leeds',
            hint: 'Company, university or group for registrations and questionnaires.',
          }),
        ],
      },
      {
        title: 'Contact',
        fields: [
          f('contact.email', 'Email', { type: 'email', autocomplete: 'email' }),
          f('contact.alternateEmail', 'Alternate email', {
            type: 'email',
            hint: 'Only for a separate, second email address.',
          }),
          f('contact.schoolEmail', 'University / school email', {
            type: 'email',
            placeholder: 'e.g. name@ucl.ac.uk',
            hint: 'For “Your primary college/university/school email”. Leave blank if your email above is your university’s.',
          }),
          f('contact.phoneCountryCode', 'Phone country code', { placeholder: '+1', autocomplete: 'tel-country-code' }),
          f('contact.phone', 'Phone number', {
            type: 'tel',
            placeholder: '555 123 4567',
            autocomplete: 'tel-national',
          }),
          f('contact.phoneType', 'Phone type', { type: 'select', options: CHOICES.phoneType }),
          f('contact.preferredContact', 'Preferred contact method', {
            type: 'select',
            options: CHOICES.contactMethod,
            hint: '“What is your communication preference?”',
          }),
        ],
      },
      {
        title: 'Address',
        fields: [
          f('address.line1', 'Street address', { wide: true, autocomplete: 'address-line1' }),
          f('address.line2', 'Apartment, suite, unit', { wide: true, autocomplete: 'address-line2' }),
          f('address.city', 'City', { autocomplete: 'address-level2' }),
          f('address.state', 'State / province / region', {
            autocomplete: 'address-level1',
            hint: 'Either “CA” or “California” works.',
          }),
          f('address.postalCode', 'ZIP / postal code', { autocomplete: 'postal-code' }),
          f('address.country', 'Country', { list: 'countries', autocomplete: 'country-name' }),
          f('address.organization', 'Company (shipping forms)', {
            hint: 'Only used for the “Company” line on checkout forms.',
          }),
          f('address.deliveryInstructions', 'Delivery instructions', {
            wide: true,
            placeholder: 'Leave with reception',
            hint: 'Used for delivery notes on checkout forms; left blank on job applications.',
          }),
        ],
      },
      { render: renderBilling },
      {
        title: 'Other',
        fields: [
          f('personal.dob', 'Date of birth', { type: 'date' }),
          f('personal.nationality', 'Nationality / citizenship', {
            list: 'countries',
            hint: 'Two? Write both: “British, Irish”. With your country, this answers US sanctions questions (“…a citizen or resident of Cuba, Iran…?”).',
          }),
        ],
      },
    ],
  },
  links: {
    title: 'Links',
    intro: 'Profile links most applications ask for.',
    groups: [
      {
        title: 'Online profiles',
        fields: [
          f('links.linkedin', 'LinkedIn', { type: 'url', placeholder: 'https://www.linkedin.com/in/…', wide: true }),
          f('links.github', 'GitHub', { type: 'url', placeholder: 'https://github.com/…', wide: true }),
          f('links.portfolio', 'Portfolio', { type: 'url', wide: true }),
          f('links.website', 'Personal website', { type: 'url', wide: true }),
          f('links.twitter', 'Twitter / X', { type: 'url', wide: true }),
        ],
      },
    ],
  },
  work: {
    title: 'Work eligibility & preferences',
    intro: 'Standard screening questions. “— don’t fill —” leaves a question for you to answer.',
    groups: [
      {
        title: 'Screening questions',
        fields: [
          f('job.authorized', 'Legally authorized to work?', {
            type: 'select',
            options: YES_NO,
            hint: 'In the country you live in.',
          }),
          f('job.sponsorship', 'Need visa sponsorship (now or later)?', { type: 'select', options: YES_NO }),
          f('job.workCountries', 'Countries you can work in', {
            wide: true,
            placeholder: 'e.g. United Kingdom, Ireland',
            hint: 'A question about another country (“…authorized to work in the United States?”) is answered No, with sponsorship needed. Leave empty to use your nationality and, if authorized, where you live. EU citizens count for the whole EU / EEA, British and Irish citizens for both countries.',
          }),
          f('job.onsite', 'Happy to work in the office full time?', {
            type: 'select',
            options: YES_NO,
            hint: '“Are you willing to work in the office 5 days a week?”',
          }),
          f('job.adjustments', 'Need adjustments for the recruitment process?', {
            type: 'select',
            options: YES_NO,
            hint: '“Do you require any reasonable adjustments to take part in interviews or assessments?”',
          }),
          f('job.relocate', 'Willing to relocate?', { type: 'select', options: YES_NO }),
          f('job.over18', 'At least 18 years old?', { type: 'select', options: YES_NO }),
          f('job.clearance', 'Security clearance held', {
            placeholder: 'None, SC, DV, Secret, Top Secret…',
            hint: 'Defence and engineering forms ask “Do you hold an active security clearance?”.',
          }),
          f('job.clearanceEligible', 'Eligible for / willing to get clearance?', { type: 'select', options: YES_NO }),
          f('job.drivingLicence', 'Driving licence', {
            type: 'select',
            options: CHOICES.drivingLicence,
            hint: '“Do you hold a full UK driving licence, or are you working towards one?” Whether you have a car stays with you.',
          }),
          f('job.otherOffers', 'Other offers or deadlines?', {
            placeholder: 'No — or: Yes, Acme, deadline 1 Nov',
            hint: 'Start with Yes or No; the rest goes into the “please tell us more” box.',
          }),
          f('job.nonCompete', 'Non-compete or restrictions', {
            placeholder: 'e.g. None',
            hint: 'Questions about non-competes and garden leave.',
          }),
        ],
      },
      {
        title: 'Conflicts of interest',
        hint: 'Banks and law firms ask these. Answer for most employers; add a custom answer for the exceptions.',
        fields: [
          f('compliance.previouslyEmployed', 'Worked for the employer before?', { type: 'select', options: YES_NO }),
          f('compliance.previouslyApplied', 'Applied to the employer before?', {
            type: 'select',
            options: YES_NO,
            hint: 'An employer your log shows you applied to gets Yes, whatever you choose here.',
          }),
          f('compliance.relatives', 'Relatives working for the employer?', { type: 'select', options: YES_NO }),
          f('compliance.relativesDetails', 'Relatives: details', {
            wide: true,
            placeholder: 'Name, relationship, team',
            hint: 'Goes into “If yes, please give details” boxes only when you answered Yes.',
          }),
          f('compliance.governmentOfficial', 'Are you a government / public official or a PEP?', {
            type: 'select',
            options: YES_NO,
            hint: 'Includes state-owned companies and “politically exposed person” questions.',
          }),
          f('compliance.familyGovernmentOfficial', 'Is a close family member a government / public official?', {
            type: 'select',
            options: YES_NO,
          }),
          f('compliance.governmentDetails', 'Government connection: details', { wide: true }),
          f('compliance.criminal', 'Any criminal convictions?', {
            type: 'select',
            options: YES_NO,
            hint: '“Have you ever been convicted of a criminal offence?”, “Do you have any unspent convictions?”',
          }),
          f('compliance.regulatory', 'Any regulatory or disciplinary action against you?', {
            type: 'select',
            options: YES_NO,
            hint: 'Fined, suspended or barred by a regulator (FCA, SEC, FINRA, PCAOB), a professional licence revoked, charges pending, or disciplinary action by an employer, university or professional body. With No, a list of these and government statements gets its “None of these apply to me”.',
          }),
        ],
      },
      {
        title: 'Preferences',
        fields: [
          f('job.yearsExperience', 'Years of experience', { placeholder: 'e.g. 5' }),
          f('job.salary', 'Salary expectation', {
            placeholder: 'e.g. 120000',
            hint: 'Range dropdowns like “$100k–$150k” are matched automatically.',
          }),
          f('job.noticePeriod', 'Notice period', { placeholder: 'e.g. 2 weeks' }),
          f('job.startDate', 'Available from', { placeholder: 'Immediately, or 2026-11-01' }),
          f('job.referralSource', 'How did you hear about us?', {
            unset: 'job.referralDefault',
            placeholder: 'LinkedIn',
            hint: 'Left blank, forms get LinkedIn, or Trackr for a job you opened from there. Write “-” to answer it yourself.',
          }),
          f('job.locations', 'Preferred locations', {
            wide: true,
            placeholder: 'London, New York, Remote',
            hint: 'Best first. Ticks matching office checkboxes, and a dropdown gets the first one it offers.',
          }),
        ],
      },
      {
        title: 'Study and work plans',
        hint: 'Leave any of these blank to answer the question yourself.',
        fields: [
          f('job.satScore', 'SAT total', { placeholder: '1460/1600 or Did not take' }),
          f('job.actScore', 'ACT composite', { placeholder: '32 or Did not take' }),
          f('job.furtherEducation', 'Further study immediately after graduation?', {
            type: 'select',
            options: [NONE, ...same(['No', 'Considering', 'Committed'])],
          }),
          f('job.departments', 'Preferred departments and areas of work', {
            wide: true,
            placeholder: 'Software Development, Research, Operations',
            hint: 'List departments and areas of interest in order, separated by commas. A list gets the first matching choice unless it asks for several. A department text box gets your first preference.',
          }),
          f('job.placementType', 'Preferred placement type', { placeholder: 'Summer' }),
          f('job.internshipLength', 'Preferred internship length', {
            placeholder: 'e.g. 10 weeks, 3 months or 12 months',
            hint: '“Please indicate your preferred internship duration”, “For how many months could you join?”',
          }),
          f('job.employmentType', 'Desired employment', { placeholder: 'Full-time or Internship' }),
          f('job.nightsWeekends', 'Willing and able to work nights and weekends?', { type: 'select', options: YES_NO }),
        ],
      },
      {
        title: 'Interview availability',
        hint: '“Please select ALL dates/times you are available” ticks every interview or assessment slot that fits, and a single choice gets the earliest. A box that asks in words gets “Weekdays, 8am–8pm”. Untick every day to answer these yourself.',
        fields: [
          f('availability.days', 'Days you can do', { type: 'days', wide: true }),
          f('availability.from', 'From', { type: 'time' }),
          f('availability.to', 'Until', { type: 'time' }),
          f('availability.unavailable', 'Dates you can’t do', {
            type: 'textarea',
            rows: 3,
            wide: true,
            placeholder: '12–23 January 2027 (exams)\n14 February 2027',
            hint: 'One date or range per line, like “12–23 January 2027”. Slots on those days are left unticked.',
          }),
        ],
      },
    ],
  },
  story: {
    title: 'Your story',
    intro:
      'Your CV is one page; this is the rest. Cover letters, tailored CVs, emails from the Discover page and the AI’s answers all draw on it, and pick what fits each firm. Plain notes are fine. Give real numbers and names: the AI only uses what you write here and in your CV, and never adds to it.',
    groups: [
      {
        title: 'What the AI can write about',
        fields: [
          f('story.projects', 'Projects', {
            type: 'textarea',
            rows: 6,
            wide: true,
            placeholder:
              'PriceWatch (2025): a price tracker in Python that checks 2,000 listings a day and emails a price drop within 5 minutes. 120 automated tests; 300 users after one Reddit post.\nSociety website: rebuilt over a weekend; sign-ups went from 40 to 150 a term.',
            hint: 'What you built, made or ran outside your job and course: what it does, how it works, and the numbers (users, speed, money saved). Add a link if there is one.',
          }),
          f('story.achievements', 'Achievements', {
            type: 'textarea',
            rows: 4,
            wide: true,
            placeholder:
              'Top 5% in the Senior Maths Challenge (2022).\nWon £500 at the university trading competition, against 60 teams.\nSaturday job: online orders went from 10 to 35 a week after I set up the shop’s listings.',
            hint: 'Awards, prizes, rankings, scholarships and competitions, and the results with numbers you’re proud of.',
          }),
          f('story.motivation', 'Why this kind of work', {
            type: 'textarea',
            rows: 4,
            wide: true,
            placeholder:
              'I got into markets running a £200 paper portfolio at 16. What kept me there was working out why I was wrong. I like work where the answer can be checked.',
            hint: 'What draws you to the jobs and sectors you apply for, and how you got into them. Letters and emails use this to say why you’re writing.',
          }),
          f('story.moments', 'Moments that show how you work', {
            type: 'textarea',
            rows: 5,
            wide: true,
            placeholder:
              'A week before the deadline our group project’s data turned out to be wrong. I found the bug in the import and rewrote it, and we handed in on time and got a first.\nRan the chess club’s first tournament: 48 players, and £300 from two sponsors.',
            hint: 'Two or three short stories: a problem you solved, something you led, a mistake and what you changed afterwards. Answers to “Tell us about a time when…” use them too.',
          }),
          f('story.interests', 'Outside work', {
            type: 'textarea',
            rows: 4,
            wide: true,
            placeholder:
              'Rowing (college second eight), chess (club captain), cooking Sunday dinner for 10. Grew up in Leeds; I speak Cantonese at home.',
            hint: 'Interests, sports, clubs, volunteering, where you grew up: things the person you write to might have in common with you. Only what you’d be happy to see in a letter.',
          }),
        ],
      },
    ],
  },
  writing: {
    title: 'Skills & writing',
    intro: 'Longer answers for summary, skills and cover letter boxes.',
    groups: [
      {
        title: 'Extra details for the AI',
        fields: [
          f('extraDetails', 'Extra details', {
            type: 'textarea',
            rows: 5,
            wide: true,
            placeholder:
              'I have no involvement with any government or political office, and no relatives who do. No criminal convictions. Happy to relocate. Notice period: none.',
            hint: 'Anything an application might ask that isn’t in the boxes above, in your own words. The AI reads it when it answers the questions a fill leaves empty (if you’ve added a key under Cover letters) and when it writes your cover letter. Projects, achievements and what you’d like it to write about go under Your story. Passwords and cards are never sent.',
          }),
        ],
      },
      {
        title: 'Technical experience',
        fields: [
          f('job.strongestLanguage', 'Strongest coding language', { placeholder: 'Python' }),
          f('job.interviewLanguage', 'Preferred coding language for interviews', { placeholder: 'Java' }),
          f('job.experienceNotes', 'Internship and work experience notes', {
            type: 'textarea',
            rows: 3,
            wide: true,
            hint: 'Use separate sentences for facts about past work. For example, “I have never interned at a proprietary trading firm.” These notes stay separate from your professional summary.',
          }),
          f('job.languageMonths', 'Experience by programming language', {
            type: 'textarea',
            rows: 4,
            wide: true,
            placeholder: 'Python: 18\nC++: 6\nJava: 0',
            hint: 'Enter one language and its months of experience per line. Enter 0 only for no experience. Missing languages stay unanswered.',
          }),
        ],
      },
      {
        title: 'Text',
        fields: [
          f('skills', 'Skills', {
            type: 'textarea',
            rows: 3,
            wide: true,
            placeholder: 'Python, SQL, React, project management…',
          }),
          f('languages', 'Languages', {
            wide: true,
            placeholder: 'English (native), Spanish (B2), French (reading C1, speaking B1)',
            hint: 'Say how well you speak each one, in your own words or as a level (A1 to C2). Boxes that ask how well you read, speak or write a language are left for you when neither this nor your CV says.',
          }),
          f('summary', 'Professional summary', { type: 'textarea', rows: 5, wide: true }),
          f('job.achievements', 'Two academic or professional accomplishments', {
            type: 'textarea',
            rows: 5,
            wide: true,
            hint: 'Your own answer for forms asking for your top two achievements. JobToFill copies it as written.',
          }),
          f('coverLetter', 'Cover letter', {
            type: 'textarea',
            rows: 12,
            wide: true,
            hint: 'Pasted into “Cover letter” text boxes. Upload a file under Resume & files for upload buttons.',
          }),
        ],
      },
    ],
  },
  eeo: {
    title: 'Voluntary disclosures',
    intro:
      'Employers ask these for equal-opportunity and social-mobility reporting. Answering is voluntary and never affects your application. ' +
      'Leave a question on “— don’t fill —” to answer it yourself each time.',
    groups: [
      {
        title: 'Self-identification',
        fields: [
          f('eeo.gender', 'Gender', { type: 'select', options: CHOICES.gender }),
          f('eeo.race', 'Race / ethnicity', {
            type: 'select',
            options: CHOICES.race,
            optgroups: RACE_GROUPS,
            hint: 'Forms get the closest option they offer: “Chinese”, then “East Asian”, then “Asian”.',
          }),
          f('eeo.hispanic', 'Hispanic or Latino?', { type: 'select', options: CHOICES.hispanic }),
          f('eeo.veteran', 'Veteran status', { type: 'select', options: CHOICES.veteran }),
          f('eeo.disability', 'Disability status', { type: 'select', options: CHOICES.disability }),
          f('eeo.sexualOrientation', 'Sexual orientation', { type: 'select', options: CHOICES.sexualOrientation }),
          f('eeo.genderIdentitySame', 'Is your gender identity the same as the sex registered at birth?', {
            type: 'select',
            options: YES_NO_DECLINE,
          }),
          f('eeo.religion', 'Religion or belief', { type: 'select', options: CHOICES.religion }),
          f('eeo.maritalStatus', 'Marital status', { type: 'select', options: CHOICES.maritalStatus }),
          f('eeo.neurodivergent', 'Neurodivergent (e.g. dyslexia, ADHD, autism)?', {
            type: 'select',
            options: YES_NO_DECLINE,
          }),
        ],
      },
      {
        title: 'UK social mobility',
        hint: 'UK employers ask these to see how open their hiring is. They are about your background, not your merit.',
        fields: [
          f('eeo.schoolType', 'School you mainly attended, age 11–16', {
            type: 'select',
            options: CHOICES.schoolType,
          }),
          f('eeo.freeSchoolMeals', 'Eligible for free school meals?', {
            type: 'select',
            options: CHOICES.freeSchoolMeals,
          }),
          f('eeo.parentsDegree', 'Does a parent or guardian have a university degree?', {
            type: 'select',
            options: CHOICES.parentsDegree,
            hint: '“First in your family to go to university?” is answered from this too.',
          }),
          f('eeo.parentOccupation', 'Main household earner’s job when you were about 14', {
            type: 'select',
            options: CHOICES.parentOccupation,
          }),
          f('eeo.postcodeAt14', 'Home postcode when you were 14', { placeholder: 'e.g. SW1A 1AA' }),
          f('eeo.careLeaver', 'Have you been in local authority care?', { type: 'select', options: YES_NO_DECLINE }),
          f('eeo.carer', 'Are you, or were you, a (young) carer?', { type: 'select', options: YES_NO_DECLINE }),
          f('eeo.refugee', 'Refugee or asylum seeker?', {
            type: 'select',
            options: YES_NO_DECLINE,
            hint: 'Only diversity questions; work-authorisation questions use your work eligibility answers.',
          }),
          f('eeo.bursary', 'Means-tested bursary or grant at university?', {
            type: 'select',
            options: YES_NO_DECLINE,
          }),
        ],
      },
    ],
  },
};

const LISTS = {
  education: {
    title: 'Education',
    intro: 'Most recent first. Forms with several education sections get one entry each.',
    add: 'Add education',
    blank: fields.blankEducation,
    name: (e, i) => e.school || `Education ${i + 1}`,
    fields: [
      f('school', 'School / university', { wide: true }),
      f('degree', 'Degree', { list: 'degrees' }),
      f('field', 'Field of study / major'),
      f('gpa', 'GPA / grade', {
        placeholder: 'e.g. 3.8/4.0, or 68% for an average mark',
        hint: 'A GPA (“3.8/4.0”), or your average mark as a percentage (“68%”). With the classification box empty, a UK or Irish degree’s mark answers class questions: 70% or more is a First, 60–69% a 2:1, 50–59% a 2:2 and 40–49% a Third (a UK master’s: Distinction, Merit, Pass). A GPA never becomes a class, nor a mark a GPA.',
      }),
      f('accredited', 'Accredited programme?', { type: 'select', options: YES_NO }),
      f('classification', 'Degree classification', {
        list: 'classifications',
        placeholder: 'e.g. 2:1',
        hint: 'Expected or achieved: First, 2:1, 2:2, Third, Pass; Distinction or Merit for a master’s. For “Expected/Achieved Degree Classification” and “Predicted grade”; matches “Upper Second Class Honours (2:1)”, “2(i)” and the like.',
      }),
      f('location', 'Location', {
        placeholder: 'City, Country or State',
        hint: '“Glasgow, UK” also answers “Country of School”.',
      }),
      f('startDate', 'Start', { type: 'month' }),
      f('endDate', 'End / expected graduation', { type: 'month' }),
    ],
  },
  experience: {
    title: 'Work experience',
    intro: 'Most recent first. The first entry (or the one marked current) is your “current company”.',
    add: 'Add job',
    blank: fields.blankExperience,
    name: (e, i) => [e.title, e.company].filter(Boolean).join(' · ') || `Job ${i + 1}`,
    fields: [
      f('title', 'Job title'),
      f('company', 'Company'),
      f('location', 'Location', { placeholder: 'City, State' }),
      f('employerPhone', 'Employer phone number', {
        type: 'tel',
        hint: 'Optional. Only for this employer’s phone field in work history.',
      }),
      f('startDate', 'Start', { type: 'month' }),
      f('endDate', 'End', { type: 'month' }),
      f('current', 'I currently work here', { type: 'checkbox' }),
      f('description', 'Description', { type: 'textarea', rows: 4, wide: true }),
      f('reasonForLeaving', 'Reason for leaving', {
        wide: true,
        hint: 'Optional. Used only for this job after you have left.',
      }),
    ],
  },
};

/* ------------------------------------------------------------------ forms */

/** Put a select's options into <optgroup>s: [{ label, items: [value…] }]. Options not listed stay outside. */
function groupOptions(node, groups) {
  const select = node.querySelector('select');
  if (!select) return node;
  const value = select.value;
  const after = Array.from(select.options).find((o) => !groups.some((g) => g.items.includes(o.value)) && o.value);
  for (const g of groups) {
    const og = document.createElement('optgroup');
    og.label = g.label;
    for (const v of g.items) {
      const o = Array.from(select.options).find((x) => x.value === v);
      if (o) og.append(o);
    }
    select.insertBefore(og, after || null);
  }
  select.value = value;
  return node;
}

const BILLING_FIELDS = [
  f('billing.firstName', 'First name', { autocomplete: 'billing given-name' }),
  f('billing.lastName', 'Last name', { autocomplete: 'billing family-name' }),
  f('billing.organization', 'Organisation', { autocomplete: 'billing organization' }),
  f('billing.line1', 'Street address', { wide: true, autocomplete: 'billing address-line1' }),
  f('billing.line2', 'Apartment, suite, unit', { wide: true, autocomplete: 'billing address-line2' }),
  f('billing.city', 'City', { autocomplete: 'billing address-level2' }),
  f('billing.state', 'State / county / region', {
    autocomplete: 'billing address-level1',
    hint: 'Either “CA” or “California” works.',
  }),
  f('billing.postalCode', 'ZIP / postal code', { autocomplete: 'billing postal-code' }),
  f('billing.country', 'Country', { list: 'countries', autocomplete: 'billing country-name' }),
  f('billing.phone', 'Phone number', { type: 'tel', autocomplete: 'billing tel' }),
];

/** Collapsible billing address: stays hidden until "Billing address is the same as shipping" is unticked. */
function renderBilling({ state, scheduleSave }) {
  const sameAsShipping = util.getPath(state.profile, 'billing.sameAsShipping') !== false;
  const box = el('input', {
    type: 'checkbox',
    name: 'billing.sameAsShipping',
    checked: sameAsShipping,
    attrs: { 'aria-expanded': String(!sameAsShipping), 'aria-controls': 'billing-fields' },
  });
  const fieldsWrap = el(
    'div',
    { id: 'billing-fields', className: 'billing-fields', hidden: sameAsShipping },
    grid(
      BILLING_FIELDS.map((fs) =>
        control(fs, util.getPath(state.profile, fs.path), (v) => {
          util.setPath(state.profile, fs.path, v);
          scheduleSave();
        }),
      ),
    ),
  );
  box.addEventListener('change', () => {
    util.setPath(state.profile, 'billing.sameAsShipping', box.checked);
    fieldsWrap.hidden = box.checked;
    box.setAttribute('aria-expanded', String(!box.checked));
    scheduleSave();
  });
  return group(
    'Billing address',
    'Used for billing sections on checkout forms when they differ from your delivery address.',
    el('label', { className: 'check' }, box, el('span', { textContent: 'Billing address is the same as shipping' })),
    fieldsWrap,
  );
}

function renderForm(key, ctx) {
  const { state, scheduleSave } = ctx;
  const spec = FORMS[key];
  const bind = (fs) => {
    // `unset`: what says that the value is only a new profile's default. It is shown as the blank it is for you, and
    // whatever you type is your own.
    const node = control(
      fs,
      util.getPath(state.profile, fs.unset || '') ? '' : util.getPath(state.profile, fs.path),
      (v) => {
        util.setPath(state.profile, fs.path, v);
        if (fs.unset) util.setPath(state.profile, fs.unset, false);
        scheduleSave();
      },
    );
    return fs.optgroups ? groupOptions(node, fs.optgroups) : node;
  };
  return [
    sectionHead(spec.title, spec.intro),
    ...spec.groups.map((g) => (g.render ? g.render(ctx) : group(g.title, g.hint, grid(g.fields.map(bind))))),
  ];
}

/* ------------------------------------------------------- repeated entries */

function renderList(key, { state, scheduleSave }) {
  const spec = LISTS[key];
  const wrap = el('div');

  const draw = () => {
    const list = state.profile[key];
    const changed = () => {
      scheduleSave();
      draw();
    };
    const move = (i, d) => {
      [list[i], list[i + d]] = [list[i + d], list[i]];
      changed();
    };

    const entries = list.map((item, i) => {
      const title = el('strong', { textContent: spec.name(item, i) });
      const tools = el(
        'div',
        { className: 'entry-tools' },
        el('button', {
          type: 'button',
          textContent: '↑',
          title: 'Move up',
          disabled: i === 0,
          onclick: () => move(i, -1),
        }),
        el('button', {
          type: 'button',
          textContent: '↓',
          title: 'Move down',
          disabled: i === list.length - 1,
          onclick: () => move(i, 1),
        }),
        el('button', {
          type: 'button',
          className: 'danger',
          textContent: 'Remove',
          onclick: () => (list.splice(i, 1), changed()),
        }),
      );
      const inputs = spec.fields.map((fs) =>
        control(fs, item[fs.path], (v) => {
          item[fs.path] = v;
          title.textContent = spec.name(item, i);
          scheduleSave();
        }),
      );
      return el(
        'div',
        { className: 'entry', dataset: { rowId: item.id } },
        el('div', { className: 'entry-head' }, title, tools),
        grid(inputs),
      );
    });

    const add = el('button', {
      type: 'button',
      textContent: '+ ' + spec.add,
      onclick: () => (list.push({ ...spec.blank(), id: util.uid() }), changed()),
    });
    wrap.replaceChildren(...entries, add);
  };

  draw();
  return [sectionHead(spec.title, spec.intro), group(null, null, wrap)];
}

/* ---------------------------------------------------------- saved answers */

const ANSWER_TEMPLATES = [
  { label: '+ Time zone', question: 'Time zone', placeholder: 'e.g. Europe/London' },
  { label: '+ Dietary requirements', question: 'Dietary requirements', placeholder: 'e.g. Vegetarian' },
  { label: '+ T-shirt size', question: 'T-shirt size', placeholder: 'e.g. M' },
  { label: '+ Accessibility notes', question: 'Accessibility notes', placeholder: 'e.g. None' },
];

const SCOPE_OPTIONS = [
  ['any', 'Any site'],
  ['host', 'Only on:'],
];

const MATCH_MODES = [
  ['smart', 'Smart'],
  ['exact', 'Exact'],
  ['regex', 'Regex'],
];

/** Clean a pasted URL or hostname down to its bare host ("https://docs.google.com/forms" -> "docs.google.com"). */
const cleanHost = (raw) =>
  String(raw || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .toLowerCase();

/** New saved answer with backwards-compatible metadata defaults. */
function makeCustomAnswer(extra) {
  return {
    scope: 'any',
    host: '',
    matchMode: 'smart',
    source: 'manual',
    updatedAt: new Date().toISOString(),
    ...fields.blankCustomAnswer(),
    ...extra,
  };
}

function renderAnswers({ state, scheduleSave }) {
  const rowsWrap = el('div', { className: 'answers-rows' });
  const filterInput = el('input', {
    type: 'search',
    name: 'answers-filter',
    className: 'answers-filter',
    placeholder: 'Filter saved answers…',
    autocomplete: 'off',
    attrs: { 'aria-label': 'Filter saved answers' },
  });

  const touch = (a) => {
    a.updatedAt = new Date().toISOString();
    scheduleSave();
  };

  const renderRow = (a, list, placeholder) => {
    const scopeSelect = el(
      'select',
      { name: 'scope', className: 'answer-select', attrs: { 'aria-label': 'Site scope' } },
      SCOPE_OPTIONS.map(([v, label]) => el('option', { value: v, textContent: label })),
    );
    scopeSelect.value = a.scope === 'host' ? 'host' : 'any';

    const hostInput = el('input', {
      type: 'text',
      name: 'host',
      className: 'answer-host',
      value: a.host || '',
      placeholder: 'docs.google.com',
      autocomplete: 'off',
      hidden: scopeSelect.value !== 'host',
      attrs: { 'aria-label': 'Site hostname' },
    });
    hostInput.addEventListener('input', () => {
      a.host = cleanHost(hostInput.value);
      touch(a);
    });
    hostInput.addEventListener('change', () => {
      const cleaned = cleanHost(hostInput.value);
      hostInput.value = cleaned;
      a.host = cleaned;
      touch(a);
    });
    scopeSelect.addEventListener('change', () => {
      a.scope = scopeSelect.value;
      hostInput.hidden = a.scope !== 'host';
      if (a.scope === 'host') hostInput.focus();
      touch(a);
    });

    const modeSelect = el(
      'select',
      { name: 'matchMode', className: 'answer-select', attrs: { 'aria-label': 'Match mode' } },
      MATCH_MODES.map(([v, label]) => el('option', { value: v, textContent: label })),
    );
    modeSelect.value = MATCH_MODES.some(([v]) => v === a.matchMode) ? a.matchMode : 'smart';
    modeSelect.addEventListener('change', () => {
      a.matchMode = modeSelect.value;
      touch(a);
    });

    const meta = el(
      'div',
      { className: 'answer-meta' },
      el('span', { className: 'answer-scope-pair' }, scopeSelect, hostInput),
      modeSelect,
      a.source === 'learned' ? el('span', { className: 'pill learned-badge', textContent: 'Learned' }) : null,
    );

    return el(
      'div',
      { className: 'answer-row', dataset: { id: a.id || '' } },
      control(
        { path: 'question', label: 'When the question contains…', placeholder: 'how did you hear | referral' },
        a.question,
        (v) => {
          a.question = v;
          touch(a);
        },
      ),
      control(
        { path: 'answer', label: 'Answer with', type: 'textarea', rows: 2, placeholder: placeholder || '' },
        a.answer,
        (v) => {
          a.answer = v;
          touch(a);
        },
      ),
      el('button', {
        type: 'button',
        className: 'small danger remove',
        textContent: 'Remove',
        onclick: () => {
          const idx = list.indexOf(a);
          if (idx >= 0) list.splice(idx, 1);
          scheduleSave();
          draw();
        },
      }),
      meta,
    );
  };

  const lastPlaceholder = new WeakMap();

  const draw = () => {
    const list = state.profile.customAnswers;
    const q = filterInput.value.trim().toLowerCase();
    const visible = q
      ? list.filter((a) =>
          [a.question, a.answer, a.host].some((s) =>
            String(s || '')
              .toLowerCase()
              .includes(q),
          ),
        )
      : list;
    const rows = visible.map((a) => renderRow(a, list, lastPlaceholder.get(a)));
    if (rows.length) {
      rowsWrap.replaceChildren(...rows);
    } else if (list.length) {
      rowsWrap.replaceChildren(
        el('p', { className: 'empty', textContent: `No saved answers match “${filterInput.value.trim()}”.` }),
      );
    } else {
      rowsWrap.replaceChildren(
        el('p', {
          className: 'empty',
          textContent:
            'No saved answers yet. Add one below, pick a template above, or use “Learn from this page” in the toolbar popup after typing answers into a form.',
        }),
      );
    }
  };

  filterInput.addEventListener('input', draw);

  const addEntry = (extra, focusField, placeholder) => {
    const list = state.profile.customAnswers;
    const entry = makeCustomAnswer(extra);
    if (placeholder) lastPlaceholder.set(entry, placeholder);
    list.push(entry);
    const q = filterInput.value.trim().toLowerCase();
    if (
      q &&
      !String(entry.question || '')
        .toLowerCase()
        .includes(q)
    )
      filterInput.value = '';
    if (extra && extra.question) scheduleSave();
    draw();
    const last = rowsWrap.lastElementChild;
    const target = last && last.querySelector(focusField);
    if (target) target.focus();
  };

  const chips = el(
    'div',
    { className: 'answer-chips', attrs: { role: 'group', 'aria-label': 'Quick answer templates' } },
    ANSWER_TEMPLATES.map((tpl) =>
      el('button', {
        type: 'button',
        className: 'small chip',
        textContent: tpl.label,
        onclick: () => addEntry({ question: tpl.question }, 'textarea[name="answer"]', tpl.placeholder),
      }),
    ),
  );

  const add = el('button', {
    type: 'button',
    textContent: '+ Add answer',
    onclick: () => addEntry({}, 'input[name="question"]'),
  });

  draw();
  return [
    sectionHead(
      'Saved answers',
      'Reusable answers for questions that differ from site to site: “Why do you want to work here?”, “T-shirt size”, “Dietary requirements”, “Time zone”.',
    ),
    group(
      'Your answers',
      'Smart mode matches natural wording variations automatically; Exact matches plain phrases or a | b alternatives; Regex matches patterns like /^why .* (us|here)/. Scope an answer to one site when it only applies there. Saved answers win over built-in fields, and Yes/No answers pick the right radio button or dropdown option.',
      el('div', { className: 'answers-toolbar' }, filterInput, chips),
      rowsWrap,
      add,
    ),
  ];
}

/* -------------------------------------------------------------- documents */

const DOC_LABELS = { resume: 'Resume / CV', coverLetter: 'Cover letter', transcript: 'Academic transcript' };
const MAX_DOC_BYTES = 10 * 1048576;

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function renderDocuments({ state }) {
  const wrap = el('div');

  const card = (which, doc) => {
    const message = el('small', { className: 'error' });
    const picker = el('input', {
      type: 'file',
      hidden: true,
      accept: '.pdf,.doc,.docx,.txt,.rtf,.odt,.pages',
      name: 'doc-' + which,
    });
    picker.addEventListener('change', async () => {
      const file = picker.files[0];
      if (!file) return;
      if (file.size > MAX_DOC_BYTES) {
        message.textContent = 'That file is over 10 MB. Most application forms reject files that large.';
        return;
      }
      await store.setDoc(state.profile.id, which, {
        name: file.name,
        type: file.type,
        size: file.size,
        dataUrl: await readAsDataUrl(file),
      });
      draw();
    });
    const remove = async () => {
      await store.removeDoc(state.profile.id, which);
      draw();
    };
    const extension = doc ? (doc.name.split('.').pop() || 'file').slice(0, 4).toUpperCase() : '—';
    return el(
      'div',
      { className: 'doc-card' },
      el('div', { className: 'doc-icon', textContent: extension }),
      el(
        'div',
        { className: 'doc-info' },
        el('strong', { textContent: DOC_LABELS[which] }),
        el('span', { className: 'muted', textContent: doc ? `${doc.name} · ${formatBytes(doc.size)}` : 'No file yet' }),
        message,
      ),
      el(
        'div',
        { className: 'doc-actions' },
        el('button', {
          type: 'button',
          className: doc ? '' : 'primary',
          textContent: doc ? 'Replace' : 'Upload',
          onclick: () => picker.click(),
        }),
        doc ? el('button', { type: 'button', className: 'danger', textContent: 'Remove', onclick: remove }) : null,
      ),
      picker,
    );
  };

  const draw = async () => {
    const info = await store.docInfo(state.profile.id);
    wrap.replaceChildren(...store.DOC_TYPES.map((which) => card(which, info[which])));
  };

  draw();
  return [
    sectionHead(
      'Resume & files',
      'Attached automatically to resume / CV, cover-letter and transcript upload buttons. Stored per profile, so a “Data analyst” profile can carry a different resume.',
    ),
    group(null, null, wrap),
  ];
}

/* ------------------------------------------------------------- your story */

/** Your story: the profile's boxes, then the notes kept with this profile's letter material (kit.notes). */
async function renderStory(ctx) {
  const id = ctx.state.profile.id;
  const kit = await store.getKit(id);
  const notes = control(
    {
      path: 'kit.notes',
      type: 'textarea',
      rows: 5,
      wide: true,
      label: 'Notes about you',
      placeholder: 'Anything that doesn’t fit above: a gap year and what you did in it, a course you’re taking now…',
      hint: 'Anything else the AI may use, in your own words.',
    },
    kit.notes,
    (v) => store.saveKit(id, { notes: v }),
  );
  return [...renderForm('story', ctx), group('Anything else', null, grid([notes]))];
}

/* ----------------------------------------------------------------- export */

export const PROFILE_SECTIONS = {
  personal: (ctx) => renderForm('personal', ctx),
  links: (ctx) => renderForm('links', ctx),
  work: (ctx) => renderForm('work', ctx),
  education: (ctx) => renderList('education', ctx),
  experience: (ctx) => renderList('experience', ctx),
  story: renderStory,
  writing: (ctx) => renderForm('writing', ctx),
  documents: renderDocuments,
  answers: renderAnswers,
  eeo: (ctx) => renderForm('eeo', ctx),
};
