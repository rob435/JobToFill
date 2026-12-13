// A second, fictional applicant for the expanded-profile replay. Keep this independent of the forms,
// their indexes, the available options and the expected answers. No facts are defaults for actual users.
import { SURVEY_PROFILE } from './profile.mjs';

export function preparedApplicant({ withFiles = false } = {}) {
  const p = structuredClone(SURVEY_PROFILE);
  Object.assign(p.personal, { firstName: 'Sam', preferredName: 'Sam', lastName: 'Harper' });
  p.personal.hometown = 'Bristol';
  p.contact.alternateEmail = 'sam.harper.other@example.com';
  p.contact.email = 'sam.harper@example.com';
  p.links.linkedin = 'https://www.linkedin.com/in/sam-harper-example';
  p.links.github = 'https://github.com/sam-harper-example';
  // Both results supplied separately by the applicant. No numerical equivalent calculated from a UK grade.
  Object.assign(p.education[0], { accredited: 'Yes', classification: '2:1', gpa: '3.8/4.0', endDate: '2027-06' });
  Object.assign(p.experience[0], { employerPhone: '+44 20 7946 0123', reasonForLeaving: 'Summer internship ended.' });
  p.experience[1].employerPhone = '+44 20 7946 0124';
  p.summary = 'Economics undergraduate at UCL with an equity research internship and a society treasurer role.';
  p.job.experienceNotes =
    'I have never interned at a proprietary trading firm. I have no software engineering or information security work experience.';
  p.skills = 'Python, Excel, SQL, Financial modelling, Bloomberg, PyTorch, JavaScript';
  Object.assign(p.job, {
    locations: 'London, New York, Toronto, Edinburgh, Boston',
    salary: 'Negotiable',
    startDate: '2027-07-01',
    satScore: 'Did not take',
    actScore: 'Did not take',
    furtherEducation: 'No',
    languageMonths: 'Python: 20\nJavaScript: 5\nC: 0\nC++: 0\nC#: 0\nJava: 0',
    strongestLanguage: 'Python',
    interviewLanguage: 'Python',
    departments:
      'Software Development, Economic Research, Product Engineering, Backend/Infrastructure, Full-stack, Data',
    placementType: 'Summer',
    nightsWeekends: 'Yes',
    employmentType: 'Full-time',
    achievements:
      'I built an Excel model of margins for 40 retailers and used Python to clean three years of sales data. ' +
      'As society treasurer I manage a £12,000 budget and lead sponsorship discussions with four firms.',
  });
  const docs = { 'file.resume': true };
  if (withFiles) Object.assign(docs, { 'file.coverLetter': true, 'file.transcript': true });
  return { profile: p, docs };
}
