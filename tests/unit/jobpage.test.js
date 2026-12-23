'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseHTML } = require('linkedom');

// fromHtml() needs a DOMParser; linkedom provides the parsing.
globalThis.DOMParser = class {
  parseFromString(html) {
    return parseHTML(String(html)).document;
  }
};
require('../../extension/lib/util.js');
const jp = require('../../extension/lib/jobpage.js');

const FIX = path.join(__dirname, '..', 'fixtures', 'jobs');
const html = (name) => fs.readFileSync(path.join(FIX, name), 'utf8');
const json = (name) => JSON.parse(html(name));
const doc = (name) => parseHTML(html(name)).document;
const words = (s) =>
  String(s || '')
    .split(/\s+/)
    .filter(Boolean).length;

/* ------------------------------------------------------------------ ats() */

test('ats: Greenhouse boards, embeds and company sites', () => {
  assert.deepEqual(jp.ats('https://job-boards.greenhouse.io/point72/jobs/8845395002'), {
    name: 'greenhouse',
    company: 'point72',
    jobId: '8845395002',
    stage: 'description',
  });
  assert.equal(jp.ats('https://job-boards.eu.greenhouse.io/neptunenorth/jobs/4847890101?gh_src=x').jobId, '4847890101');
  assert.equal(jp.ats('https://boards.greenhouse.io/point72/jobs/8811167002').company, 'point72');
  const embed = jp.ats('https://boards.greenhouse.io/embed/job_app?for=jumptrading&token=4982814');
  assert.equal(embed.stage, 'application');
  assert.equal(embed.company, 'jumptrading');
  assert.equal(embed.jobId, '4982814');
  assert.equal(jp.ats('https://job-boards.greenhouse.io/point72/jobs/8845395002/confirmation').stage, 'unknown');
  // The questionnaire a recruiter emails after the application ("Addepar Internship Questionnaire"): a step of it.
  const form = 'https://app2.greenhouse.io/application_form/028d57edefed5ac90b59184e0fb20dec';
  assert.deepEqual(jp.ats(`${form}?utm_medium=email&utm_source=FormMailer%23form_email`), {
    name: 'greenhouse',
    company: null,
    jobId: null,
    stage: 'application',
  });
  assert.equal(jp.ats(`${form}/confirmation`).stage, 'unknown');
  const site = jp.ats('https://www.jumptrading.com/hr/job?gh_jid=4982814');
  assert.deepEqual(
    [site.name, site.company, site.jobId, site.stage],
    ['greenhouse', 'jumptrading', '4982814', 'description'],
  );
});

test('ats: Lever, Ashby, SmartRecruiters and Workable', () => {
  const id = 'cbde47db-c60b-4339-a8f4-a8e4f30505ab';
  assert.equal(jp.ats(`https://jobs.lever.co/belvederetrading/${id}`).stage, 'description');
  assert.deepEqual(jp.ats(`https://jobs.eu.lever.co/cirrus/${id.toUpperCase()}/apply`), {
    name: 'lever',
    company: 'cirrus',
    jobId: id,
    stage: 'application',
  });
  assert.equal(jp.ats('https://jobs.lever.co/belvederetrading').stage, 'unknown');

  const ash = '1fc309c8-da20-4ff2-84c7-8b863ece2b0a';
  assert.equal(jp.ats(`https://jobs.ashbyhq.com/notion/${ash}`).stage, 'description');
  assert.equal(jp.ats(`https://jobs.ashbyhq.com/notion/${ash}/application`).stage, 'application');
  const hosted = jp.ats(`https://semgrep.dev/about/careers/?ashby_employment_type=Intern&ashby_jid=${ash}`);
  assert.deepEqual([hosted.name, hosted.company, hosted.jobId], ['ashby', 'semgrep', ash]);

  const sr = jp.ats(
    'https://jobs.smartrecruiters.com/RolandBerger/744000152107209-junior-consultant-summer-internship-2027',
  );
  assert.deepEqual(
    [sr.name, sr.company, sr.jobId, sr.stage],
    ['smartrecruiters', 'RolandBerger', '744000152107209', 'description'],
  );
  const one = jp.ats(
    'https://jobs.smartrecruiters.com/oneclick-ui/company/RolandBerger/publication/b7f97800-1987-4cf3-bd74-63372b53b511?dcr_ci=RolandBerger',
  );
  assert.deepEqual(
    [one.company, one.jobId, one.stage],
    ['RolandBerger', 'b7f97800-1987-4cf3-bd74-63372b53b511', 'application'],
  );

  assert.deepEqual(jp.ats('https://apply.workable.com/rystad-energy/j/5D9349562D/'), {
    name: 'workable',
    company: 'rystad-energy',
    jobId: '5D9349562D',
    stage: 'description',
  });
  assert.equal(jp.ats('https://apply.workable.com/rystad-energy/j/5D9349562D/apply/').stage, 'application');
});

test('ats: Workday job pages, apply steps and myworkdaysite', () => {
  const page =
    'https://gresearch.wd103.myworkdayjobs.com/en-US/G-Research/job/London-UK/Quant-Research-Internship_R3691';
  assert.deepEqual(jp.ats(page), {
    name: 'workday',
    company: 'gresearch',
    jobId: 'R3691',
    stage: 'description',
    site: 'G-Research',
    jobPath: 'London-UK/Quant-Research-Internship_R3691',
  });
  const apply = jp.ats(page + '/apply/autofillWithResume');
  assert.equal(apply.stage, 'application');
  assert.equal(apply.jobPath, 'London-UK/Quant-Research-Internship_R3691');
  assert.equal(
    jp.ats('https://rbs.wd3.myworkdayjobs.com/en-US/RBS/job/Graduate-Trainee---NatWest-Markets-Front-Office_R-00285715')
      .jobId,
    'R-00285715',
  );
  const noLocale = jp.ats(
    'https://lgtcp.wd502.myworkdayjobs.com/lgtcpcurrentvacancies/job/Pfaffikon/Analyst_R0001234-1',
  );
  assert.deepEqual([noLocale.site, noLocale.jobId], ['lgtcpcurrentvacancies', 'R0001234']);
  const mws = jp.ats('https://wd3.myworkdaysite.com/recruiting/acme/External/job/London/Analyst_JR-77001/apply');
  assert.deepEqual([mws.company, mws.site, mws.jobId, mws.stage], ['acme', 'External', 'JR-77001', 'application']);
  assert.equal(
    jp.ats('https://fticonsulting.wd108.myworkdayjobs.com/en-US/FTIConsultingCareers/jobs?q=x').stage,
    'unknown',
  );
});

test('ats: Oracle, SuccessFactors, Taleo, iCIMS', () => {
  const o = jp.ats('https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210765547');
  assert.deepEqual(
    [o.name, o.company, o.jobId, o.stage, o.site],
    ['oracle', 'jpmc', '210765547', 'description', 'CX_1001'],
  );
  assert.equal(
    jp.ats('https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210765547/apply/email')
      .stage,
    'application',
  );
  const sel = jp.ats(
    'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/requisitions?selectedItem=210765547',
  );
  assert.equal(sel.jobId, '210765547');

  const sf = jp.ats(
    'https://career012.successfactors.eu/career?career_ns=job_listing&company=banquepict&career_job_req_id=12345',
  );
  assert.deepEqual([sf.name, sf.company, sf.jobId, sf.stage], ['successfactors', 'banquepict', '12345', 'description']);
  assert.equal(
    jp.ats('https://career4.successfactors.com/career?career_ns=job_application&company=x&career_job_req_id=9').stage,
    'application',
  );
  const rmk = jp.ats(
    'https://careers.capgemini.com/job/Telford-Graduate-Software-Engineering-Programme-2027/1443168333/',
  );
  assert.deepEqual([rmk.name, rmk.jobId, rmk.stage], ['successfactors', '1443168333', 'description']);
  const tc = jp.ats('https://careers.capgemini.com/talentcommunity/apply/1443168333/?locale=en_GB');
  assert.deepEqual([tc.name, tc.jobId, tc.stage], ['successfactors', '1443168333', 'application']);

  assert.equal(jp.ats('https://acme.taleo.net/careersection/2/jobdetail.ftl?job=0012345').stage, 'description');
  assert.equal(jp.ats('https://acme.taleo.net/careersection/2/jobapply.ftl?job=0012345').stage, 'application');

  const ic = jp.ats('https://careers-lordabbett.icims.com/jobs/2396/investment-associate-internship---summer-2027/job');
  assert.deepEqual([ic.name, ic.company, ic.jobId, ic.stage], ['icims', 'lordabbett', '2396', 'description']);
  assert.equal(jp.ats('https://careers-lordabbett.icims.com/jobs/2396/login').stage, 'application');
});

test('ats: Eightfold, Avature, Phenom and the smaller boards', () => {
  const ef = jp.ats('https://aexp.eightfold.ai/careers?pid=24871234&domain=aexp.com');
  assert.deepEqual([ef.name, ef.jobId, ef.stage, ef.domain], ['eightfold', '24871234', 'description', 'aexp.com']);
  assert.equal(jp.ats('https://aexp.eightfold.ai/careers/apply?pid=24871234&domain=aexp.com').stage, 'application');
  assert.equal(jp.ats('https://careers.example.com/careers/job/24871234').name, null);

  const av = jp.ats('https://koch.avature.net/en_US/careers/JobDetail/Intern-Trading/184786');
  assert.deepEqual([av.name, av.company, av.jobId, av.stage], ['avature', 'koch', '184786', 'description']);
  const bain = jp.ats('https://careers.bain.com/jobs/FolderDetail/AI-Engineering-Intern-London-main-folder/109373');
  assert.deepEqual([bain.name, bain.company, bain.jobId, bain.stage], ['avature', 'bain', '109373', 'description']);
  const bainApply = jp.ats('https://careers.bain.com/jobs/EEOQuestions?folderId=109373');
  assert.deepEqual([bainApply.name, bainApply.jobId, bainApply.stage], ['avature', '109373', 'application']);
  assert.equal(jp.ats('https://careers.bain.com/jobs/Login?folderId=109373').stage, 'application');
  assert.equal(jp.ats('https://example.com/docs/view?folderId=12').name, null);
  // Its job page: the location from the "Location(s)" row.
  const folder = jp.fromHtml(
    html('avature-folder.html'),
    'https://careers.bain.com/jobs/FolderDetail/AI-Engineering-Intern-London-main-folder/109373',
  );
  assert.deepEqual(
    [folder.title, folder.location, folder.ats],
    ['AI Engineering, Intern (London)', 'London', 'avature'],
  );
  const avApply = jp.ats('https://koch.avature.net/en_US/careers/ApplicationMethods?jobId=184786');
  assert.deepEqual([avApply.jobId, avApply.stage], ['184786', 'application']);

  const tribe = jp.ats('https://careershub.williamgrant.com/members/modules/job/detail.php?record=4148');
  assert.deepEqual([tribe.name, tribe.jobId, tribe.stage], ['tribepad', '4148', 'description']);
  assert.equal(jp.ats('https://careershub.williamgrant.com/members/?j=4148').stage, 'application');
  assert.equal(jp.ats('https://example.com/members/?page=2').name, null);

  const ph = jp.ats('https://careers.marsh.com/global/en/job/R_364008/NERA-Summer-Internship');
  assert.deepEqual([ph.name, ph.company, ph.jobId, ph.stage], ['phenom', 'marsh', 'R_364008', 'description']);
  const phApply = jp.ats('https://careers.marsh.com/global/en/apply?jobSeqNo=MAMCGLOBALR_364008EXTERNALENGLOBAL');
  assert.deepEqual([phApply.stage, phApply.jobSeqNo], ['application', 'MAMCGLOBALR_364008EXTERNALENGLOBAL']);

  const cases = [
    ['https://ikpartners.recruitee.com/o/capital-markets-off-cycle-analyst-2027/c/new', 'recruitee', 'application'],
    ['https://antin.teamtailor.com/jobs/8072275-investment-internship-london', 'teamtailor', 'description'],
    ['https://verdane.jobs.personio.de/job/2776049?language=en#apply', 'personio', 'application'],
    ['https://eastdilsecured.bamboohr.com/careers/170', 'bamboohr', 'description'],
    ['https://jobs.jobvite.com/aarete/job/oCzEAfw9/apply', 'jobvite', 'application'],
    ['https://marex.breezy.hr/p/86dc2823d7d601-marex-uk-graduate-programme-2027', 'breezy', 'description'],
    ['https://aab.pinpointhq.com/en/postings/565726/applications/new', 'pinpoint', 'application'],
    ['https://ats.rippling.com/en-GB/acme/jobs/243e29ea-62c3-4e3f-93be-e1d2fd37c0ed/apply', 'rippling', 'application'],
    ['https://unionsquareadvisors.applytojob.com/apply/xMjdapyDh9/Investment-Banking', 'jazzhr', 'description'],
    ['https://recruiting.ultipro.com/ACM1000/JobBoard/abc/OpportunityDetail?opportunityId=8d1c', 'ukg', 'description'],
  ];
  for (const [url, name, stage] of cases) {
    const a = jp.ats(url);
    assert.deepEqual([a.name, a.stage], [name, stage], url);
    assert.ok(a.jobId, url);
  }
});

test('ats: unknown sites are guessed from the path', () => {
  assert.deepEqual(jp.ats('https://www.deshaw.com/careers/cove-private-equity-intern-summer-2027-5875'), {
    name: null,
    company: null,
    jobId: '5875',
    stage: 'description',
  });
  assert.equal(jp.ats('https://careers.fabrikam.example/apply/REQ-40921').stage, 'application');
  assert.equal(jp.ats('https://example.com/about').stage, 'unknown');
  assert.equal(jp.ats('not a url').name, null);
  assert.equal(jp.ats('mailto:jobs@example.com').stage, 'unknown');
});

test('urlJobIds and textJobIds find requisition numbers but not years or portal names', () => {
  assert.deepEqual(
    jp.urlJobIds('https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210765547'),
    ['210765547'],
  );
  assert.ok(
    jp.urlJobIds('https://careers.fabrikam.example/jobs/quant-intern-summer-2027-REQ-40921').includes('REQ-40921'),
  );
  assert.deepEqual(jp.urlJobIds('https://example.com/jobs/graduate-scheme-2027'), []);
  assert.deepEqual(jp.textJobIds('Location: London · Requisition ID: REQ-40921 · Posted 2026'), ['REQ-40921']);
  assert.deepEqual(jp.textJobIds('Job ID: R-1234 and JR101594'), ['R-1234', 'JR101594']);
});

/* --------------------------------------------------------------- htmlToText */

test('htmlToText keeps paragraphs and bullets and decodes entities', () => {
  const t = jp.htmlToText(
    '<div><h3>What you&rsquo;ll do</h3><p>Build &amp; ship.</p><ul><li><p>Write code</p></li><li>Review&nbsp;code</li></ul></div>',
  );
  assert.equal(t, 'What you’ll do\n\nBuild & ship.\n\n• Write code\n• Review code');
  assert.equal(jp.htmlToText('&lt;p&gt;Encoded &amp;amp; twice&lt;/p&gt;'), 'Encoded & twice');
  assert.equal(jp.htmlToText('<script>var x = 1;</script><p>Visible</p>'), 'Visible');
  assert.equal(jp.htmlToText(null), '');
});

/* ---------------------------------------------------------------- JSON-LD */

test('JSON-LD: HTML-encoded description, PropertyValue identifier, several locations', () => {
  const url =
    'https://careers.marsh.com/global/en/job/R_364008/NERA-Summer-Internship-Summer-2028-Grads-Multiple-Locations';
  const p = jp.fromHtml(html('jsonld-phenom.html'), url);
  assert.equal(p.source, 'json-ld');
  assert.equal(p.title, 'NERA Summer Internship - Summer 2028 Grads - Multiple Locations');
  assert.equal(p.company, 'Oliver Wyman Group');
  assert.match(p.location, /New York/);
  assert.match(p.location, /Boston/);
  assert.ok(p.jobIds.includes('R_364008'));
  assert.equal(p.employmentType, 'INTERN');
  assert.doesNotMatch(p.description, /&lt;|<p>/);
  assert.match(p.description, /\n• Analyse large data sets/);
  assert.equal(p.ats, 'phenom');
  // The hidden "job has been filled" template doesn't count against a page with structured data…
  assert.equal(jp.applicationContext(doc('jsonld-phenom.html'), url).gone, false);
  // …but a closed job's tab title does.
  const closed = html('jsonld-phenom.html').replace(/<title>[^<]*/, '<title>Job not found | Marsh McLennan Careers');
  assert.equal(jp.fromHtml(closed, url), null);
});

test('candidates: a Phenom apply page uses the job ID it shows to find the job page', () => {
  const url = 'https://careers.marsh.com/global/en/apply?jobSeqNo=MAMCGLOBALR364008EXTERNALENGLOBAL&step=1';
  const list = jp.candidates({ url, ats: jp.ats(url), jobIds: ['R_364008'], links: [] }).map((c) => c.url);
  assert.equal(list[0], 'https://careers.marsh.com/global/en/job/R_364008');
});

test('JSON-LD: a JobPosting inside @graph with raw line breaks in its strings', () => {
  const p = jp.fromHtml(html('jsonld-graph.html'), 'https://www.northwind.example/careers/graduate-software-engineer/');
  assert.equal(p.title, 'Graduate Software Engineer 2027');
  assert.equal(p.company, 'Northwind Systems Ltd');
  assert.equal(p.location, 'Leeds, West Yorkshire, GB');
  assert.deepEqual(p.jobIds, ['NW-2291']);
  assert.match(p.description, /^Join our two-year graduate scheme/);
  assert.match(p.description, /Responsibilities\n\n• Write, test and ship/);
});

test('JSON-LD: several postings on one page — the one this address is about wins', () => {
  const markets = jp.fromHtml(
    html('jsonld-list.html'),
    'https://careers.contoso.example/jobs/4412-summer-analyst-markets',
  );
  assert.equal(markets.title, 'Summer Analyst 2027 – Markets');
  assert.deepEqual(markets.jobIds, ['4412']);
  const tech = jp.fromHtml(
    html('jsonld-list.html'),
    'https://careers.contoso.example/jobs/4415-summer-analyst-technology',
  );
  assert.equal(tech.title, 'Summer Analyst 2027 – Technology');
  assert.equal(tech.location, 'Glasgow, GB');
  // No address match: the page's own heading decides.
  const byHeading = jp.fromHtml(html('jsonld-list.html'), 'https://careers.contoso.example/some/other/page');
  assert.equal(byHeading.title, 'Summer Analyst 2027 – Markets');
});

test('JSON-LD: a Workday location that starts with the company name loses it', () => {
  const ld = {
    '@type': 'JobPosting',
    title: 'Halma Catalyst Programme - Graduate Trainee',
    hiringOrganization: { name: 'Halma plc' },
    jobLocation: { address: { addressLocality: 'Halma plc Amersham', addressCountry: 'United Kingdom' } },
    identifier: { value: 'JR26_000946' },
    description: `<p>${'Join our graduate programme and rotate through businesses in the group. '.repeat(10)}</p>`,
  };
  const url =
    'https://halma.wd3.myworkdayjobs.com/Halma/job/Amersham/Halma-Catalyst-Programme-Graduate-Trainee_JR26_000946/apply';
  const page = `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body></body></html>`;
  const c = jp.applicationContext(parseHTML(page).document, url);
  assert.equal(c.company, 'Halma plc');
  assert.equal(c.location, 'Amersham, United Kingdom');
  assert.equal(c.posting.location, 'Amersham, United Kingdom');
  // Only a leading company name goes, and never the whole location.
  assert.equal(jp.fromHtml(page.replace('Halma plc Amersham', 'Halma plc'), url).location, 'United Kingdom');
  const only = JSON.stringify({ ...ld, jobLocation: { address: { addressLocality: 'Halma plc' } } });
  assert.equal(jp.fromHtml(page.replace(JSON.stringify(ld), only), url).location, 'Halma plc');
});

test('fromHtml: a page that is only a script shell has no posting; fromHtml needs a DOMParser', () => {
  const url =
    'https://osv-cci.wd1.myworkdayjobs.com/en-US/CCICareers/job/Commodities-Trading-Summer-Analyst-Internship';
  assert.equal(jp.fromHtml(html('workday-shell.html'), url), null);
  assert.equal(jp.fromHtml(html('../signup.html'), 'https://example.com/signup'), null);
  const saved = globalThis.DOMParser;
  delete globalThis.DOMParser;
  try {
    assert.throws(() => jp.fromHtml('<p>x</p>', 'https://example.com/'), /DOMParser/);
  } finally {
    globalThis.DOMParser = saved;
  }
});

test('fromHtml: removed jobs and search results are not postings', () => {
  const list = Array.from(
    { length: 12 },
    (_, i) =>
      `<li><a href="/jobs/${1000 + i}/analyst/job">Analyst ${i}</a><p>We are looking for a graduate analyst to join our team, with experience in Excel and strong communication skills.</p></li>`,
  ).join('');
  const gone = `<html><head><title>Listings</title></head><body><h1>Error: The requested job could not be found.</h1><ul>${list}</ul></body></html>`;
  assert.equal(jp.fromHtml(gone, 'https://careers-acme.icims.com/jobs/2272/analyst/job'), null);
  const search = `<html><head><title>Search jobs</title></head><body><main><h2>Responsibilities of our analysts</h2><ul>${list}</ul></main></body></html>`;
  assert.equal(jp.fromHtml(search, 'https://careers-acme.icims.com/jobs/search?ss=1'), null);
  assert.equal(jp.fromHtml(search, 'https://www.acme.example/careers/search?q=analyst'), null);
});

test('fromDocument: ATS markup when there is no structured data', () => {
  const p = jp.fromDocument(doc('greenhouse-apply.html'), 'https://job-boards.greenhouse.io/point72/jobs/8811167002');
  assert.equal(p.source, 'page');
  assert.equal(p.title, '2027 Investment Services Internship');
  assert.equal(p.company, 'Point72');
  assert.match(p.location, /^New York/);
  assert.match(p.description, /^About the Investment Services internship/);
  assert.doesNotMatch(p.description, /First Name|Apply for this job/);
  assert.ok(p.jobIds.includes('8811167002'));
});

test('fromDocument: generic main text, without menus or cookie banners', () => {
  const page = `<html><head><title>Graduate Analyst | Tailspin Toys</title></head><body>
    <nav><a href="/">Home</a> <a href="/jobs">Jobs</a></nav>
    <div class="cookie-banner"><p>We use cookies on this website to give you a better experience, measure traffic and show you relevant adverts, as explained in our cookie policy.</p></div>
    <article class="job-body"><h1>Graduate Analyst</h1>
      <h2>About the role</h2><p>You will join the commercial finance team, preparing monthly forecasts, analysing the profitability of our product ranges and presenting your findings to category managers across the business.</p>
      <h2>Responsibilities</h2><ul><li>Build and maintain forecasting models in Excel</li><li>Investigate variances against budget and explain them to the team</li><li>Support the annual planning cycle with scenario analysis</li></ul>
      <h2>Requirements</h2><ul><li>A 2:1 degree in any discipline, finishing in 2027</li><li>Strong numerical skills, curiosity and attention to detail</li><li>Clear communication with people at every level</li></ul>
    </article>
    <footer><p>Copyright Tailspin Toys. All rights reserved. Registered in England and Wales, company number 0000000, registered office in Leeds.</p></footer>
  </body></html>`;
  const p = jp.fromHtml(page, 'https://tailspin.example/careers/graduate-analyst');
  assert.equal(p.source, 'page-text');
  assert.match(p.description, /About the role/);
  assert.match(p.description, /• Build and maintain forecasting models/);
  assert.doesNotMatch(p.description, /cookies|Copyright/);
  assert.equal(p.title, 'Graduate Analyst');
  assert.equal(p.company, 'Tailspin Toys');
});

test('fromDocument: a description split into section blocks (Personio-style markup) is read whole', () => {
  const item = (title, body) =>
    `<div class="page_jobDescriptionItem__x"><h2 class="detail-block-title">${title}</h2><div class="page_richTextContent__y">${body}</div></div>`;
  const page = `<html><head><title>visiting analyst (f/m/d) | Jobs at </title></head><body><main><div class="page_jobContainer__z">
    <h1>visiting analyst (f/m/d)</h1><p>Zug, Berlin, London · Full-time</p>
    <div class="page_jobDescription__w">
      ${item('Your mission', '<p>As part of the investment team you will source and assess early-stage companies, meet founders and help prepare investment memos for the partners.</p>')}
      ${item('Your profile', '<ul><li>Excellent academic track record</li><li>Background in STEM or business</li><li>Prior internships in venture capital, start-ups, consulting or banking are a plus</li><li>Fluent English; German is helpful</li></ul>')}
      ${item('Why us?', '<p>You will work closely with experienced investors on real deals and get feedback every week, in a small team that values initiative.</p>')}
    </div></div></main></body></html>`;
  const p = jp.fromHtml(page, 'https://redalpine.jobs.personio.com/job/2028216');
  assert.match(p.description, /Your mission[\s\S]*Your profile[\s\S]*Why us\?/);
  assert.equal(p.title, 'visiting analyst (f/m/d)');
  assert.notEqual(p.company, 'at');
});

/* ---------------------------------------------------------------- fromApi */

test('apiRequests: the public JSON endpoint for each board', () => {
  const kinds = (url) => jp.apiRequests(url).map((r) => [r.kind, r.url]);
  assert.deepEqual(kinds('https://job-boards.greenhouse.io/point72/jobs/8811167002'), [
    ['greenhouse', 'https://boards-api.greenhouse.io/v1/boards/point72/jobs/8811167002'],
  ]);
  assert.deepEqual(kinds('https://jobs.eu.lever.co/cirrus/2564ad0c-23de-415d-9849-0c9514755b3c/apply'), [
    ['lever', 'https://api.eu.lever.co/v0/postings/cirrus/2564ad0c-23de-415d-9849-0c9514755b3c'],
  ]);
  assert.match(
    kinds('https://jobs.ashbyhq.com/kastle/6f32db51-de45-472f-a9c8-d9419d3634ee/application')[0][1],
    /\/job-board\/kastle\?/,
  );
  assert.deepEqual(
    kinds(
      'https://gresearch.wd103.myworkdayjobs.com/en-US/G-Research/job/London-UK/Quant-Research-Internship_R3691/apply',
    ),
    [
      [
        'workday',
        'https://gresearch.wd103.myworkdayjobs.com/wday/cxs/gresearch/G-Research/job/London-UK/Quant-Research-Internship_R3691',
      ],
    ],
  );
  assert.match(
    kinds('https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210765547/apply/email')[0][1],
    /recruitingCEJobRequisitionDetails\?.*Id=%22210765547%22,siteNumber=CX_1001/,
  );
  assert.equal(
    kinds('https://aexp.eightfold.ai/careers?pid=24871234&domain=aexp.com')[0][1].includes('domain=aexp.com'),
    true,
  );
  assert.deepEqual(kinds('https://example.com/jobs/123456'), []);
  const r = jp.apiRequests('https://apply.workable.com/rystad-energy/j/5D9349562D/')[0];
  assert.deepEqual(
    [r.method, r.headers.Accept, r.page],
    ['GET', 'application/json', 'https://apply.workable.com/rystad-energy/j/5D9349562D/'],
  );
});

const API_CASES = [
  {
    kind: 'greenhouse',
    page: 'https://job-boards.greenhouse.io/point72/jobs/8845395002',
    title: '2027 Point72 Academy Spring Insight Programme – UK',
    company: 'Point72',
    location: 'London, UK',
    id: '8845395002',
    text: /^The Spring Insight Programme is a short, paid introduction/,
  },
  {
    kind: 'lever',
    page: 'https://jobs.eu.lever.co/coretechsecurity/1e68e7e1-b61e-40a4-96bf-31d85cda9335/apply',
    title: 'Junior Cyber Security Researcher - September 2027',
    company: 'CoreTech Security',
    location: 'Cheltenham',
    id: '1e68e7e1-b61e-40a4-96bf-31d85cda9335',
    text: /Skills you may have\n\n• An interest in how software vulnerabilities/,
  },
  {
    kind: 'ashby',
    page: 'https://jobs.ashbyhq.com/kastle/6f32db51-de45-472f-a9c8-d9419d3634ee/application',
    title: 'Software Engineer - Intern',
    company: 'Kastle',
    location: 'San Francisco',
    id: '6f32db51-de45-472f-a9c8-d9419d3634ee',
    text: /^Kastle builds AI agents/,
  },
  {
    kind: 'workday',
    page: 'https://gresearch.wd103.myworkdayjobs.com/en-US/G-Research/job/London-UK/Quant-Research-Internship_R3691/apply',
    title: 'Quant Research Internship',
    company: 'Braunford LLP',
    location: 'London, UK',
    id: 'R3691',
    text: /^Our quant research interns spend the summer/,
  },
  {
    kind: 'smartrecruiters',
    page: 'https://jobs.smartrecruiters.com/RolandBerger/744000152107209-junior-consultant-summer-internship-2027',
    title: 'Junior Consultant Summer Internship 2027',
    company: 'Roland Berger',
    location: 'London, England, United Kingdom',
    id: 'REF4557P',
    text: /^Job Description\n\nAs a summer intern/,
  },
  {
    kind: 'workable',
    page: 'https://apply.workable.com/rystad-energy/j/5D9349562D/',
    title: 'Graduate Management Consultant - Summer 2027',
    company: 'Rystad Energy',
    location: 'London, England, United Kingdom',
    id: '5D9349562D',
    text: /graduate consultants work on research and advisory projects/,
  },
  {
    kind: 'oracle',
    page: 'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210765547',
    title: '2027 Internal Audit Analyst Program - Summer Intern Opportunity',
    // (Oracle's tenants are codes as often as names: Goldman Sachs is "hdpc" there. The page itself names it.)
    company: '',
    location: 'Jersey City, NJ, United States',
    id: '210765547',
    text: /^The Internal Audit summer analyst programme[\s\S]*JPMorganChase is one of the oldest/,
  },
  {
    kind: 'recruitee',
    page: 'https://ikpartners.recruitee.com/o/capital-markets-off-cycle-analyst-2027/c/new',
    title: 'Capital Markets Off-Cycle Analyst 2027',
    company: 'IK Partners',
    location: 'London, Greater London, United Kingdom',
    id: 'capital-markets-off-cycle-analyst-2027',
    text: /Requirements\n\nOur expectation\n\n• Relevant internship experience/,
  },
  {
    kind: 'bamboohr',
    page: 'https://eastdilsecured.bamboohr.com/careers/170',
    title: '2027 Analyst (London)',
    company: 'Eastdil Secured',
    location: 'London, United Kingdom',
    id: '170',
    text: /^Eastdil Secured advises clients/,
  },
];

for (const c of API_CASES) {
  test(`fromApi: ${c.kind}`, () => {
    const p = jp.fromApi(c.kind, json(`api-${c.kind}.json`), c.page);
    assert.ok(p, 'a posting');
    assert.equal(p.source, 'api');
    assert.equal(p.title, c.title);
    assert.equal(p.company, c.company);
    assert.ok(p.location.startsWith(c.location), p.location);
    assert.ok(p.jobIds.includes(c.id), `${p.jobIds} has ${c.id}`);
    assert.match(p.description, c.text);
    assert.doesNotMatch(p.description, /<\/?(p|li|div|ul)>|&lt;|&amp;/);
    assert.ok(words(p.description) >= 60, `${words(p.description)} words`);
  });
}

test('fromApi: Ashby picks the requested job from the whole board; empty and unknown data', () => {
  const board = json('api-ashby.json');
  const other = board.jobs.find((j) => j.id !== '6f32db51-de45-472f-a9c8-d9419d3634ee');
  const p = jp.fromApi('ashby', board, `https://jobs.ashbyhq.com/kastle/${other.id}/application`);
  assert.equal(p.title, other.title);
  assert.deepEqual(p.jobIds, [other.id]);
  assert.equal(
    jp.fromApi('ashby', board, 'https://jobs.ashbyhq.com/kastle/00000000-0000-0000-0000-000000000000'),
    null,
  );
  assert.equal(jp.fromApi('greenhouse', { error: 'Job not found' }, 'https://job-boards.greenhouse.io/x/jobs/1'), null);
  assert.equal(jp.fromApi('lever', null, ''), null);
  // An unknown API: the most posting-like object wins.
  const generic = jp.fromApi(
    null,
    {
      data: {
        job: {
          jobTitle: 'Data Analyst Intern',
          id: 'DA-1001',
          descriptionHtml: `<p>${'Analyse data, build dashboards and present insights to the product team. '.repeat(8)}</p>`,
        },
      },
    },
    'https://careers.example.com/jobs/data-analyst',
  );
  assert.equal(generic.title, 'Data Analyst Intern');
  assert.ok(generic.jobIds.includes('DA-1001'));
});

/* ----------------------------------------------------- applicationContext */

test('applicationContext: Greenhouse page with the description above the form', () => {
  const url = 'https://job-boards.greenhouse.io/point72/jobs/8811167002';
  const c = jp.applicationContext(doc('greenhouse-apply.html'), url);
  assert.equal(c.title, '2027 Investment Services Internship');
  assert.equal(c.company, 'Point72');
  assert.match(c.location, /New York/);
  assert.deepEqual(c.jobIds, ['8811167002']);
  assert.equal(c.ats.name, 'greenhouse');
  assert.ok(c.posting && words(c.posting.description) > 80);
  assert.doesNotThrow(() => JSON.stringify(c));
  assert.deepEqual(JSON.parse(JSON.stringify(c)).jobIds, c.jobIds);
});

test('applicationContext: a recruiter’s follow-up names its employer only in its heading and words', () => {
  const form = parseHTML(fs.readFileSync(path.join(FIX, '..', 'greenhouse-questionnaire.html'), 'utf8')).document;
  const c = jp.applicationContext(form, 'https://app2.greenhouse.io/application_form/028d57edefed5ac90b59184e0fb20dec');
  // Not the tab's "Greenhouse | Form": the heading, and the firm its intro names ("your interest in Addepar").
  assert.equal(c.title, 'Addepar Internship Questionnaire- Edi Data');
  assert.equal(c.company, 'Addepar');
  assert.equal(c.ats.stage, 'application');
  assert.equal(c.posting, null);
  // A heading's season or field of work is no firm, nor one the page's words don't name as one.
  const page = (title, h2, text) =>
    parseHTML(`<html><head><title>${title}</title></head><body><h2>${h2}</h2><p>${text}</p></body></html>`).document;
  const url = 'https://docs.google.com/forms/d/e/1FAIpQLSf/viewform';
  const named = (h2, text) => jp.applicationContext(page('Form', h2, text), url).company;
  assert.equal(named('Summer Analyst Questions', 'Thank you for your interest in Summer roles.'), '');
  assert.equal(named('Software Engineering Internship Form', 'Experience in Software matters.'), '');
  assert.equal(named('Belvedere Internship Questions', 'Belvedere is a trading firm.'), '');
  assert.equal(named('Belvedere Internship Questions', 'Thanks for applying to Belvedere.'), 'Belvedere');
});

test('applicationContext: Lever /apply page', () => {
  const c = jp.applicationContext(
    doc('lever-apply.html'),
    'https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply',
  );
  assert.equal(c.title, 'Administrative Business Partner');
  assert.equal(c.company, 'Palantir Technologies');
  assert.equal(c.location, 'Singapore, Singapore');
  assert.deepEqual(c.jobIds, ['6ed76ce8-4156-4b60-b120-403538bd66cd']);
  assert.equal(c.posting, null, 'a form is not a description');
});

test('applicationContext: Ashby /application page keeps its JSON-LD posting and the Overview link', () => {
  const c = jp.applicationContext(
    doc('ashby-application.html'),
    'https://jobs.ashbyhq.com/notion/1fc309c8-da20-4ff2-84c7-8b863ece2b0a/application',
  );
  assert.equal(c.title, 'Software Engineer, Developer Platform');
  assert.equal(c.company, 'Notion');
  assert.match(c.location, /San Francisco/);
  assert.equal(c.posting.source, 'json-ld');
  assert.deepEqual(
    c.links.map((l) => l.url),
    ['https://jobs.ashbyhq.com/notion/1fc309c8-da20-4ff2-84c7-8b863ece2b0a'],
    'the board’s job list is not a candidate',
  );
});

test('applicationContext: Workday "Start Your Application" and Oracle e-mail step', () => {
  const wd = jp.applicationContext(
    doc('workday-apply.html'),
    'https://gresearch.wd103.myworkdayjobs.com/en-US/G-Research/job/London-UK/Quant-Research-Internship_R3691/apply',
  );
  assert.equal(wd.title, 'Quant Research Internship');
  assert.ok(wd.jobIds.includes('R3691'));
  assert.equal(wd.location, 'London, United Kingdom');
  const or = jp.applicationContext(
    doc('oracle-apply.html'),
    'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210765547/apply/email',
  );
  assert.equal(or.title, '2027 Internal Audit Analyst Program - Summer Intern Opportunity');
  assert.equal(or.company, 'JPMC');
  assert.equal(or.location, 'Jersey City, NJ, United States');
  assert.deepEqual(or.jobIds, ['210765547']);
});

test('applicationContext: a company’s own form with a requisition ID and a job link', () => {
  const c = jp.applicationContext(doc('company-apply.html'), 'https://careers.fabrikam.example/apply/REQ-40921');
  assert.equal(c.title, 'Quantitative Researcher Intern (Summer 2027)');
  assert.equal(c.company, 'Fabrikam Capital');
  assert.ok(c.jobIds.includes('REQ-40921'));
  assert.deepEqual(c.links, [
    {
      url: 'https://careers.fabrikam.example/jobs/quantitative-researcher-intern-summer-2027-REQ-40921',
      text: 'View job description',
    },
  ]);
  assert.equal(c.posting, null);
});

test('applicationContext: a candidate portal’s home page (where a sign-in redirect lands) has no posting', () => {
  const page = `<html><head><title>HSBC Candidate Portal</title></head><body><main>
    <h1>HSBC Candidate Portal</h1><h2>What we look for</h2>
    <p>We are looking for people who bring curiosity, integrity and resilience to everything they do, and who want to grow a career with a global bank. Our programmes offer training, mentoring and real responsibility from the start.</p>
    <h2>Benefits</h2><ul><li>Competitive pay and pension</li><li>Hybrid working and flexible hours</li><li>Volunteering days and wellbeing support for you and your family</li></ul>
    <p>Sign in to see your applications, track your progress and update your details at any time during the process.</p>
  </main></body></html>`;
  const c = jp.applicationContext(parseHTML(page).document, 'https://apply.careers.hsbc.com/');
  assert.equal(c.posting, null);
  assert.equal(c.title, '', 'a portal name is not a job title');
});

test('applicationContext: no document, or a page with nothing about a job', () => {
  const empty = jp.applicationContext(null, 'https://example.com/apply');
  assert.deepEqual([empty.title, empty.posting, empty.links], ['', null, []]);
  const c = jp.applicationContext(doc('../signup.html'), 'https://example.com/signup');
  assert.equal(c.posting, null);
  assert.deepEqual(c.jobIds, []);
});

test('applicationContext: an iCIMS job inside #icims_content_iframe (no JSON-LD)', () => {
  const frame =
    'https://careers-sargentlundy.icims.com/jobs/27617/instrumentation-&-controls-engineering-intern---nuclear-%28summer-2027%29/job?in_iframe=1';
  const c = jp.applicationContext(doc('icims-frame.html'), frame);
  assert.equal(c.ats.name, 'icims');
  assert.equal(c.title, 'Instrumentation & Controls Engineering Intern - Nuclear (Summer 2027)');
  assert.equal(c.company, 'Sargent & Lundy');
  assert.equal(c.location, 'Phoenix, AZ, United States');
  assert.ok(c.jobIds.includes('27617'));
  assert.equal(c.gone, false);
  const p = c.posting;
  assert.equal(p.source, 'page');
  assert.match(p.description, /^Responsibilities\n\nThis internship starts in summer 2027/);
  assert.match(p.description, /Qualifications\n\n• Studying electrical/);
  assert.doesNotMatch(p.description, /Apply for this job online|Email this job/);
});

test('applicationContext: a closed iCIMS job (redirected to the search page) is reported as gone', () => {
  const url = 'https://careers-gtsx.icims.com/jobs/search?ss=1&notFound=1&in_iframe=1';
  const c = jp.applicationContext(doc('icims-gone.html'), url);
  assert.equal(c.posting, null, 'the list of other jobs is not a posting');
  assert.equal(c.gone, true);
  assert.deepEqual(c.jobIds, []);
});

/* ------------------------------------------------------------- candidates */

test('candidates: board data first, then the job page behind the application step', () => {
  const c = jp.applicationContext(
    doc('lever-apply.html'),
    'https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply',
  );
  const list = jp.candidates({ ...c, referrer: 'https://www.google.com/' });
  assert.deepEqual(
    list.map((x) => x.url),
    [
      'https://api.lever.co/v0/postings/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd',
      'https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd',
    ],
  );
  assert.equal(list[0].request.kind, 'lever');
  assert.ok(list.every((x) => x.structural));
});

test('candidates: page links, canonical, referrer and the page itself', () => {
  const ctx = {
    url: 'https://careers.fabrikam.example/apply/REQ-40921',
    ats: jp.ats('https://careers.fabrikam.example/apply/REQ-40921'),
    jobIds: ['REQ-40921'],
    links: [
      { url: 'https://careers.fabrikam.example/jobs/quant-researcher-intern-REQ-40921', text: 'View job description' },
      { url: 'https://careers.fabrikam.example/jobs/quant-trader-intern-REQ-40933', text: 'Quant Trader Intern' },
    ],
    canonical: 'https://careers.fabrikam.example/apply?req=REQ-40921',
    referrer: 'https://careers.fabrikam.example/jobs/quant-researcher-intern-REQ-40921?src=list',
  };
  const list = jp.candidates(ctx);
  assert.equal(list[0].url, 'https://careers.fabrikam.example/jobs/quant-researcher-intern-REQ-40921');
  assert.equal(list[0].weight, 0.88);
  const ref = list.find((x) => /src=list/.test(x.url));
  assert.ok(ref && ref.weight < list[0].weight);
  assert.ok(list.find((x) => x.reason === 'the page’s canonical address'));
  // Referrers that are searches, job boards' lists or sign-in pages are ignored.
  for (const referrer of [
    'https://www.google.com/search?q=quant',
    'https://www.linkedin.com/jobs/search?keywords=quant',
    'https://careers.fabrikam.example/login',
    'https://careers.fabrikam.example/jobs?q=quant',
  ])
    assert.ok(!jp.candidates({ ...ctx, referrer }).some((x) => x.url === referrer), referrer);
  // A job page whose description never rendered: try its server HTML.
  const self = jp.candidates({ url: 'https://www.deshaw.com/careers/cove-private-equity-intern-summer-2027-5875' });
  assert.deepEqual(
    self.map((x) => x.reason),
    ['this page as the server sends it'],
  );
});

test('candidates: a pasted address and its board data come first', () => {
  const pasted = 'https://job-boards.greenhouse.io/point72/jobs/8845395002';
  const ctx = {
    url: 'https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply',
    links: [{ url: pasted, text: 'pasted' }],
    pasted,
  };
  const list = jp.candidates(ctx);
  assert.equal(list[0].url, 'https://boards-api.greenhouse.io/v1/boards/point72/jobs/8845395002');
  assert.equal(list[0].weight, 1);
  assert.equal(list[1].url, pasted);
  assert.ok(list.slice(2).every((x) => x.weight < 0.99));
});

test('descriptionUrls: the job page behind each kind of application step', () => {
  const first = (url) => (jp.descriptionUrls(url)[0] || {}).url;
  assert.equal(
    first('https://boards.greenhouse.io/embed/job_app?for=jumptrading&token=4982814'),
    'https://job-boards.greenhouse.io/jumptrading/jobs/4982814',
  );
  assert.equal(
    first('https://jobs.ashbyhq.com/notion/1fc309c8-da20-4ff2-84c7-8b863ece2b0a/application'),
    'https://jobs.ashbyhq.com/notion/1fc309c8-da20-4ff2-84c7-8b863ece2b0a',
  );
  assert.equal(
    first('https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210765547/apply/email'),
    'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210765547',
  );
  assert.equal(
    first('https://koch.avature.net/en_US/careers/ApplicationMethods?jobId=184786'),
    'https://koch.avature.net/en_US/careers/JobDetail/184786',
  );
  // Tribepad (William Grant & Sons) and Moorepay (Aquaterra Energy): a form that names no job, only its number.
  assert.equal(
    first('https://careershub.williamgrant.com/members/?j=4148'),
    'https://careershub.williamgrant.com/members/modules/job/detail.php?record=4148',
  );
  assert.equal(
    first('https://hr.moorepay.co.uk/hr/recruitment/job-apply/777a195f0178b299a962f3ff13c0e87c/49010'),
    'https://hr.moorepay.co.uk/hr/recruitment/job/777a195f0178b299a962f3ff13c0e87c/49010',
  );
  // Paylocity (CCK Strategies, Advantage Capital): the form is a page of its own beside the job's.
  assert.equal(
    first('https://recruiting.paylocity.com/Recruiting/Jobs/Apply/4479180?source=Trackr'),
    'https://recruiting.paylocity.com/Recruiting/Jobs/Details/4479180?source=Trackr',
  );
  // Jobvite, on its own site and drawn into an employer's page (HNI).
  assert.equal(
    first('https://jobs.jobvite.com/hnicareers/job/oCSAAfwo/apply?__jvsd=Trackr'),
    'https://jobs.jobvite.com/hnicareers/job/oCSAAfwo?__jvsd=Trackr',
  );
  assert.equal(
    first('https://www.hnicareers.com/jobsearch/Jobvite.aspx?p=job%2FoCSAAfwo%2Fapply&nl=1'),
    'https://www.hnicareers.com/jobsearch/Jobvite.aspx?p=job%2FoCSAAfwo&nl=1',
  );
  assert.deepEqual(jp.descriptionUrls('https://www.hnicareers.com/jobsearch/Jobvite.aspx?p=job%2FoCSAAfwo&nl=1'), []);
  // …whose page is an empty shell: the form's own frame leads to the page with the words.
  const shell = 'https://www.hnicareers.com/jobsearch/Jobvite.aspx?p=job%2FoCSAAfwo%2Fapply&nl=1';
  const frames = [shell, 'https://jobs.jobvite.com/hnicareers/job/oCSAAfwo/apply?nl=1', 'https://x.test/ad'];
  const framed = (ctx) => jp.candidates({ url: shell, links: [], frames, ...ctx }).map((c) => c.url);
  assert.ok(framed().includes('https://jobs.jobvite.com/hnicareers/job/oCSAAfwo?nl=1'), framed().join('\n'));
  // (Never another job's.)
  const other = [shell, 'https://jobs.jobvite.com/hnicareers/job/oOTHERxx/apply?nl=1'];
  assert.ok(!framed({ frames: other }).some((u) => /oOTHERxx/.test(u)));
  // Live Vacancies (Husco): both are one page's, by what follows the #, whatever Trackr adds before it.
  for (const query of ['', '?utm_source=Trackr'])
    assert.equal(
      first(`https://husco.livevacancies.co.uk/${query}#/applicant/194`),
      'https://husco.livevacancies.co.uk/#/job/details/194',
    );
  const husco = jp.ats('https://husco.livevacancies.co.uk/#/job/details/194');
  assert.deepEqual([husco.name, husco.jobId, husco.stage], ['livevacancies', '194', 'description']);
  // Avature on Bain's own domain, by job folder.
  assert.equal(
    first('https://careers.bain.com/jobs/EEOQuestions?folderId=109373'),
    'https://careers.bain.com/jobs/FolderDetail/109373',
  );
  assert.equal(
    first('https://aexp.eightfold.ai/careers/apply?pid=24871234&domain=aexp.com'),
    'https://aexp.eightfold.ai/careers?pid=24871234&domain=aexp.com',
  );
  assert.equal(
    first('https://careers.marsh.com/global/en/apply?jobSeqNo=MAMCGLOBALR_364008EXTERNALENGLOBAL'),
    'https://careers.marsh.com/global/en/job/R_364008',
  );
  assert.equal(
    first('https://career4.successfactors.com/career?career_ns=job_application&company=x&career_job_req_id=9'),
    'https://career4.successfactors.com/career?career_ns=job_listing&company=x&career_job_req_id=9',
  );
  assert.equal(
    first('https://www.example.com/careers/analyst-1234/apply'),
    'https://www.example.com/careers/analyst-1234',
  );
  assert.equal(first('https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd'), undefined);
});

/* ---------------------------------------------------------------- history */

test('historyQuery and rankHistory: past visits to the job page rank first', () => {
  const now = Date.parse('2026-10-01T12:00:00Z');
  const ctx = {
    url: 'https://careers.fabrikam.example/apply/REQ-40921',
    ats: jp.ats('https://careers.fabrikam.example/apply/REQ-40921'),
    title: 'Quantitative Researcher Intern (Summer 2027)',
    company: 'Fabrikam Capital',
    jobIds: ['REQ-40921'],
  };
  const qs = jp.historyQuery(ctx, now);
  assert.deepEqual(
    qs.map((x) => x.text),
    ['REQ-40921', 'Quantitative Researcher Intern Summer 2027', 'Fabrikam Capital', ''],
  );
  assert.ok(qs.slice(0, 3).every((x) => x.startTime === now - 60 * 864e5));
  // Everything from the last three hours: the job page opened just before a sign-in wall.
  assert.deepEqual(qs[3], { text: '', startTime: now - 3 * 36e5, maxResults: 200 });

  const day = 864e5;
  const items = [
    {
      url: 'https://www.google.com/search?q=fabrikam+quant',
      title: 'fabrikam quant - Google Search',
      lastVisitTime: now,
    },
    {
      url: 'https://careers.fabrikam.example/jobs?q=quant',
      title: 'Search jobs | Fabrikam Capital',
      lastVisitTime: now,
    },
    { url: 'https://careers.fabrikam.example/login', title: 'Sign in | Fabrikam Capital', lastVisitTime: now },
    {
      url: 'https://careers.fabrikam.example/jobs/quant-trader-intern-REQ-40933',
      title: 'Quantitative Trader Intern | Fabrikam Capital',
      lastVisitTime: now - day,
    },
    {
      url: 'https://careers.fabrikam.example/jobs/quant-researcher-intern-REQ-40921',
      title: 'Quantitative Researcher Intern (Summer 2027) | Fabrikam Capital',
      lastVisitTime: now - 2 * day,
    },
    {
      url: 'https://www.linkedin.com/jobs/view/4012345678/',
      title: 'Fabrikam Capital hiring Quantitative Researcher Intern (Summer 2027) in London | LinkedIn',
      lastVisitTime: now - 3 * day,
    },
    { url: 'https://news.example.com/markets', title: 'Markets today', lastVisitTime: now },
    { url: ctx.url, title: 'Apply', lastVisitTime: now },
  ];
  const ranked = jp.rankHistory(ctx, items, now);
  assert.equal(ranked[0].url, 'https://careers.fabrikam.example/jobs/quant-researcher-intern-REQ-40921');
  assert.match(ranked[0].reason, /job ID/);
  assert.equal(ranked[1].url, 'https://www.linkedin.com/jobs/view/4012345678/');
  const urls = ranked.map((r) => r.url);
  for (const bad of ['google.com', 'jobs?q=', '/login', 'news.example.com', '/apply/']) {
    assert.ok(!urls.some((u) => u.includes(bad)), bad);
  }
  assert.ok(ranked.every((r) => r.weight <= 0.85));
});

/* ---------------------------------------------------------------- compare */

const posting = (fields) => ({
  url: '',
  title: '',
  company: '',
  location: '',
  jobIds: [],
  description: '',
  ...fields,
});

test('compare: same job by ID, or by title + company + location', () => {
  const ctx = {
    url: 'https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply',
    ats: jp.ats('https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply'),
    title: 'Administrative Business Partner',
    company: 'Palantir Technologies',
    location: 'Singapore, Singapore',
    jobIds: ['6ed76ce8-4156-4b60-b120-403538bd66cd'],
  };
  const byId = jp.compare(
    ctx,
    jp.fromApi(
      'lever',
      { ...json('api-lever.json'), id: '6ed76ce8-4156-4b60-b120-403538bd66cd', hostedUrl: '' },
      'https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd',
    ),
  );
  assert.equal(byId.verdict, 'same', byId.reasons.join('; '));

  const company = {
    url: 'https://careers.fabrikam.example/apply',
    title: 'Quantitative Researcher Intern – Summer 2027',
    company: 'Fabrikam',
    location: 'London',
    jobIds: [],
  };
  const v = jp.compare(
    company,
    posting({
      url: 'https://fabrikam.example/careers/quant',
      title: 'Quant Researcher Internship 2027',
      company: 'Fabrikam Capital LLP',
      location: 'London, United Kingdom',
    }),
  );
  assert.equal(v.verdict, 'same', v.reasons.join('; '));
  assert.ok(v.score >= 0.9);
  assert.ok(v.reasons.includes('title matches') && v.reasons.includes('company matches'));
});

test('compare: different jobs at the same company, place or board', () => {
  // Same board and company, another job ID.
  const gh = {
    url: 'https://job-boards.greenhouse.io/point72/jobs/8811167002',
    ats: jp.ats('https://job-boards.greenhouse.io/point72/jobs/8811167002'),
    title: '2027 Investment Services Internship',
    company: 'Point72',
    location: 'New York',
    jobIds: ['8811167002'],
  };
  const other = jp.fromApi(
    'greenhouse',
    json('api-greenhouse.json'),
    'https://job-boards.greenhouse.io/point72/jobs/8845395002',
  );
  const a = jp.compare(gh, other);
  assert.equal(a.verdict, 'different', a.reasons.join('; '));
  assert.match(a.reasons[0], /different job ID/);

  // Same company, different job, no IDs to go on.
  const ctx = {
    url: 'https://careers.contoso.example/apply',
    title: 'Summer Analyst 2027 – Markets',
    company: 'Contoso Bank',
    location: 'London',
  };
  const ib = jp.compare(
    ctx,
    posting({ title: 'Summer Analyst 2027 – Investment Banking', company: 'Contoso Bank', location: 'London' }),
  );
  assert.notEqual(ib.verdict, 'same', ib.reasons.join('; '));
  const tech = jp.compare(
    { ...ctx, title: 'Software Engineer Intern' },
    posting({ title: 'Quantitative Trader Intern', company: 'Contoso Bank', location: 'London' }),
  );
  assert.equal(tech.verdict, 'different', tech.reasons.join('; '));

  // Same title, another city.
  const city = jp.compare(
    { ...ctx, title: 'Graduate Software Engineer', company: 'Northwind Systems', location: 'Leeds' },
    posting({ title: 'Graduate Software Engineer', company: 'Northwind Systems', location: 'Bristol, United Kingdom' }),
  );
  assert.notEqual(city.verdict, 'same', city.reasons.join('; '));
  assert.ok(city.reasons.includes('location differs'));

  // Same title, another employer.
  const employer = jp.compare(
    { ...ctx, title: 'Investment Banking Summer Analyst', company: 'Contoso Bank' },
    posting({ title: 'Software Engineer', company: 'Tailspin Toys' }),
  );
  assert.equal(employer.verdict, 'different');

  // Two Oracle requisitions on the same site share nothing but the site number.
  const or = {
    url: 'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210765547/apply/email',
    title: '2027 Internal Audit Analyst Program - Summer Intern Opportunity',
    company: 'JPMC',
    jobIds: ['210765547'],
  };
  const orOther = jp.compare(
    or,
    jp.fromApi(
      'oracle',
      { items: [{ ...json('api-oracle.json').items[0], Id: '210700001', Title: '2027 Software Engineer Program' }] },
      'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210700001',
    ),
  );
  assert.equal(orOther.verdict, 'different', orOther.reasons.join('; '));
});

test('compare: the job ID in the address beats IDs from a "similar jobs" list on the page', () => {
  const url = 'https://jobs.pwc.co.uk/earlycareers/uk/en/job/EC202660/Summer-Internship-Technology-and-AI-London';
  const ctx = {
    url,
    ats: jp.ats(url),
    title: 'Summer Internship - Technology and AI - London',
    company: 'PwC',
    jobIds: ['EC202660', 'EC202632', 'EC202629'],
  };
  const other = posting({
    url: 'https://jobs.pwc.co.uk/earlycareers/uk/en/job/EC202632/Graduate-Technology-and-AI-London',
    title: 'Graduate - Technology and AI - London',
    company: 'PwC',
    jobIds: ['EC202632'],
  });
  const v = jp.compare(ctx, other);
  assert.equal(v.verdict, 'different', v.reasons.join('; '));
  const same = jp.compare(ctx, { ...other, url, title: ctx.title, jobIds: ['EC202660'] });
  assert.equal(same.verdict, 'same');
});

test('compare: unsure when there is too little to go on', () => {
  const v = jp.compare(
    { url: 'https://example.com/apply', company: 'Contoso Bank' },
    posting({ title: 'Analyst', company: 'Contoso Bank' }),
  );
  assert.equal(v.verdict, 'unsure');
  assert.ok(v.reasons.includes('not enough on the application page to compare'));
  const similar = jp.compare(
    { url: 'https://example.com/apply', title: 'Analyst', company: 'Contoso Bank' },
    posting({ title: 'Analyst Programme', company: 'Contoso Bank' }),
  );
  assert.equal(similar.verdict, 'unsure', 'a one-word title is not enough for "same"');
  assert.equal(jp.compare({}, null).verdict, 'different');
});

test('titleSimilarity and companyMatch', () => {
  assert.equal(jp.titleSimilarity('Summer 2027', 'Summer 2026'), null);
  assert.equal(jp.titleSimilarity('Summer Analyst 2027', 'Summer Internship 2026'), 0);
  assert.ok(jp.titleSimilarity('SWE Intern - Summer 2027', 'Software Engineering Internship') >= 0.9);
  assert.ok(
    jp.titleSimilarity('Quant Research Intern', 'Quantitative Research Internship – Equities (London)') >= 0.85,
  );
  assert.ok(jp.titleSimilarity('Graduate Software Engineer', 'Investment Banking Analyst') < 0.2);
  assert.equal(jp.companyMatch('JPMC', 'JP Morgan Chase & Co.'), true);
  assert.equal(jp.companyMatch('Goldman Sachs', 'Goldman Sachs International'), true);
  assert.equal(jp.companyMatch('Point72', 'Citadel'), false);
  assert.equal(jp.companyMatch('', 'Citadel'), null);
});

/* ------------------------------------------------------------------- find */

/** A fetch that serves fixed bodies by URL, and records what was asked for. */
function mockFetch(routes, log = []) {
  return async (url, init = {}) => {
    log.push({ url, method: init.method || 'GET', accept: (init.headers || {}).Accept });
    const route = routes[url];
    if (route === undefined) return { ok: false, status: 404, url, headers: new Map(), text: async () => 'Not found' };
    if (typeof route === 'function') return route(url, init);
    const type = typeof route === 'string' ? 'text/html; charset=utf-8' : 'application/json';
    const body = typeof route === 'string' ? route : JSON.stringify(route);
    return {
      ok: true,
      status: 200,
      url,
      headers: { get: (k) => (/content-type/i.test(k) ? type : null) },
      text: async () => body,
    };
  };
}

const LEVER_APPLY = 'https://jobs.eu.lever.co/coretechsecurity/1e68e7e1-b61e-40a4-96bf-31d85cda9335/apply';
const leverCtx = () => ({
  url: LEVER_APPLY,
  host: 'jobs.eu.lever.co',
  ats: jp.ats(LEVER_APPLY),
  title: 'Junior Cyber Security Researcher - September 2027',
  company: 'CoreTech Security',
  location: 'Cheltenham',
  jobIds: ['1e68e7e1-b61e-40a4-96bf-31d85cda9335'],
  links: [],
  posting: null,
});

test('find: the board API answers with the same job', async () => {
  const log = [];
  const fetch = mockFetch(
    {
      'https://api.eu.lever.co/v0/postings/coretechsecurity/1e68e7e1-b61e-40a4-96bf-31d85cda9335':
        json('api-lever.json'),
    },
    log,
  );
  const r = await jp.find(leverCtx(), { fetch });
  assert.equal(r.verdict, 'same');
  assert.equal(r.posting.title, 'Junior Cyber Security Researcher - September 2027');
  assert.equal(r.source, 'https://api.eu.lever.co/v0/postings/coretechsecurity/1e68e7e1-b61e-40a4-96bf-31d85cda9335');
  assert.equal(log[0].accept, 'application/json');
  assert.match(r.tried.find((t) => t.url === r.source).outcome, /^same \(0\.9\d\)/);
});

test('find: 404s, timeouts and script shells are reported in tried', async () => {
  const ctx = {
    url: 'https://osv-cci.wd1.myworkdayjobs.com/en-US/CCICareers/job/Commodities-Trading-Summer-Analyst_R123/apply',
    title: 'Commodities Trading Summer Analyst',
    company: 'CCI',
    jobIds: ['R123'],
  };
  ctx.ats = jp.ats(ctx.url);
  const fetch = mockFetch({
    'https://osv-cci.wd1.myworkdayjobs.com/wday/cxs/osv-cci/CCICareers/job/Commodities-Trading-Summer-Analyst_R123':
      () => new Promise(() => {}),
    'https://osv-cci.wd1.myworkdayjobs.com/en-US/CCICareers/job/Commodities-Trading-Summer-Analyst_R123':
      html('workday-shell.html'),
  });
  const r = await jp.find(ctx, { fetch, timeout: 50 });
  assert.equal(r.posting, null);
  assert.equal(r.verdict, null);
  const outcomes = Object.fromEntries(r.tried.map((t) => [t.url.replace(/^https:\/\/[^/]+/, ''), t.outcome]));
  assert.equal(outcomes['/wday/cxs/osv-cci/CCICareers/job/Commodities-Trading-Summer-Analyst_R123'], 'timed out');
  assert.equal(
    outcomes['/en-US/CCICareers/job/Commodities-Trading-Summer-Analyst_R123'],
    'empty shell (needs scripts)',
  );
  // The studio reads these in a background tab.
  assert.ok(r.tried.some((t) => /empty|no posting|shell|script/i.test(t.outcome)));

  const errors = await jp.find(leverCtx(), {
    fetch: async (url) => {
      if (/api/.test(url)) throw new TypeError('Failed to fetch');
      return { ok: false, status: 404 };
    },
  });
  assert.deepEqual(
    errors.tried.map((t) => t.outcome),
    ['failed: Failed to fetch', 'HTTP 404'],
  );
});

test('find: iCIMS from the address alone reads the ?in_iframe=1 page', async () => {
  const url =
    'https://careers-sargentlundy.icims.com/jobs/27617/instrumentation-%26-controls-engineering-intern/job?mode=job&iis=Trackr';
  const ctx = {
    url,
    ats: jp.ats(url),
    title: 'Instrumentation & Controls Engineering Intern',
    jobIds: ['27617'],
    links: [],
  };
  const frame =
    'https://careers-sargentlundy.icims.com/jobs/27617/instrumentation-%26-controls-engineering-intern/job?in_iframe=1';
  assert.equal(jp.candidates(ctx)[0].url, frame);
  const wrapper =
    '<html><head><title>Careers</title></head><body><iframe id="icims_content_iframe"></iframe></body></html>';
  const r = await jp.find(ctx, { fetch: mockFetch({ [frame]: html('icims-frame.html'), [url]: wrapper }) });
  assert.equal(r.verdict, 'same', r.reasons.join('; '));
  assert.equal(r.source, frame);
  assert.equal(r.posting.company, 'Sargent & Lundy');
});

test('find: never an empty "tried" — closed jobs and pages with nothing to look up say so', async () => {
  const gone = jp.applicationContext(
    doc('icims-gone.html'),
    'https://careers-gtsx.icims.com/jobs/search?ss=1&notFound=1',
  );
  const r = await jp.find(gone, { fetch: mockFetch({}) });
  assert.equal(r.posting, null);
  assert.equal(r.tried.length, 1);
  assert.match(r.tried[0].outcome, /closed or no longer available/);
  assert.doesNotMatch(
    r.tried[0].outcome,
    /empty|no posting|shell|script/i,
    'not something to open in a background tab',
  );
  const bare = await jp.find({ url: 'https://example.com/apply', links: [] }, { fetch: mockFetch({}) });
  assert.match(bare.tried[0].outcome, /nothing to look up/);
  const dead = await jp.find(
    {
      url: 'https://careers-gtsx.icims.com/jobs/1588/quant-intern/job',
      ats: jp.ats('https://careers-gtsx.icims.com/jobs/1588/quant-intern/job'),
      links: [],
    },
    { fetch: async () => ({ ok: false, status: 410 }) },
  );
  assert.deepEqual(
    dead.tried.map((t) => t.outcome),
    ['HTTP 410', 'HTTP 410'],
  );
});

test('find: the description on the application page itself', async () => {
  const url = 'https://job-boards.greenhouse.io/point72/jobs/8811167002';
  const ctx = jp.applicationContext(doc('greenhouse-apply.html'), url);
  let calls = 0;
  const r = await jp.find(ctx, {
    fetch: async () => {
      calls++;
      return { ok: false, status: 500 };
    },
  });
  assert.equal(r.verdict, 'same');
  assert.equal(r.source, url);
  assert.equal(calls, 0);
});

test('find: rejects a different job and keeps looking', async () => {
  const ctx = jp.applicationContext(doc('company-apply.html'), 'https://careers.fabrikam.example/apply/REQ-40921');
  const page = (title, id) =>
    `<html><head><title>${title} | Fabrikam Capital</title><script type="application/ld+json">${JSON.stringify({
      '@type': 'JobPosting',
      title,
      identifier: id,
      hiringOrganization: { name: 'Fabrikam Capital' },
      description: `<p>${title}: ${'Research systematic strategies with our quantitative teams, test ideas on large data sets and present results. '.repeat(5)}</p>`,
    })}</script></head><body><h1>${title}</h1></body></html>`;
  const right = 'https://careers.fabrikam.example/jobs/quantitative-researcher-intern-summer-2027-REQ-40921';
  const r = await jp.find(
    {
      ...ctx,
      links: [...ctx.links, { url: 'https://careers.fabrikam.example/jobs/trader-REQ-40933', text: 'Job details' }],
    },
    {
      fetch: mockFetch({
        [right]: page('Quantitative Researcher Intern (Summer 2027)', 'REQ-40921'),
        'https://careers.fabrikam.example/jobs/trader-REQ-40933': page(
          'Quantitative Trader Intern (Summer 2027)',
          'REQ-40933',
        ),
      }),
    },
  );
  assert.equal(r.verdict, 'same');
  assert.equal(r.source, right);
  assert.match(r.reasons[0], /same job ID REQ-40921/);

  const wrong = await jp.find(
    { ...ctx, links: [{ url: 'https://careers.fabrikam.example/jobs/trader-REQ-40933', text: 'Job details' }] },
    {
      fetch: mockFetch({
        'https://careers.fabrikam.example/jobs/trader-REQ-40933': page('Quantitative Trader Intern', 'REQ-40933'),
      }),
    },
  );
  assert.equal(wrong.posting, null);
  assert.equal(wrong.verdict, 'different');
});

test('find: a pasted address is tried first and accepted unless clearly different', async () => {
  const pasted = 'https://job-boards.greenhouse.io/point72/jobs/8845395002';
  const log = [];
  const base = leverCtx();
  const fetch = mockFetch(
    { 'https://boards-api.greenhouse.io/v1/boards/point72/jobs/8845395002': json('api-greenhouse.json') },
    log,
  );
  // A different-looking job: accepted (the user chose it), but only as "unsure".
  const r = await jp.find({ ...base, links: [{ url: pasted, text: 'pasted' }], pasted }, { fetch });
  assert.equal(log[0].url, 'https://boards-api.greenhouse.io/v1/boards/point72/jobs/8845395002');
  assert.equal(log.length, 1);
  assert.equal(r.source, pasted);
  assert.equal(r.posting.title, '2027 Point72 Academy Spring Insight Programme – UK');
  assert.equal(r.verdict, 'unsure');
  assert.ok(r.reasons.includes('you chose this page'));

  // Matching context: 'same'.
  const same = await jp.find(
    {
      url: 'https://example.com/apply',
      title: '2027 Point72 Academy Spring Insight Programme',
      company: 'Point72',
      links: [{ url: pasted, text: 'pasted' }],
      pasted,
    },
    { fetch },
  );
  assert.equal(same.verdict, 'same');

  // Nothing at the pasted address: fall back to the usual candidates.
  const fallback = await jp.find(
    { ...base, links: [{ url: 'https://example.com/nothing', text: 'pasted' }], pasted: 'https://example.com/nothing' },
    {
      fetch: mockFetch({
        'https://api.eu.lever.co/v0/postings/coretechsecurity/1e68e7e1-b61e-40a4-96bf-31d85cda9335':
          json('api-lever.json'),
      }),
    },
  );
  assert.equal(fallback.tried[0].url, 'https://example.com/nothing');
  assert.equal(fallback.verdict, 'same');
});

test('find: history candidates, and no fetch at all', async () => {
  const ctx = {
    url: 'https://careers.fabrikam.example/apply/REQ-40921',
    title: 'Quantitative Researcher Intern (Summer 2027)',
    company: 'Fabrikam Capital',
    jobIds: ['REQ-40921'],
    links: [],
  };
  ctx.ats = jp.ats(ctx.url);
  const seen = [];
  const jobUrl = 'https://careers.fabrikam.example/jobs/quant-researcher-intern-REQ-40921';
  const r = await jp.find(ctx, {
    now: Date.now(),
    historySearch: async (q) => {
      seen.push(q.text);
      return q.text === 'REQ-40921'
        ? [{ url: jobUrl, title: 'Quantitative Researcher Intern (Summer 2027) | Fabrikam', lastVisitTime: Date.now() }]
        : [];
    },
    fetch: mockFetch({
      [jobUrl]: `<script type="application/ld+json">${JSON.stringify({
        '@type': 'JobPosting',
        title: 'Quantitative Researcher Intern (Summer 2027)',
        identifier: 'REQ-40921',
        description: 'Research systematic trading strategies with our quantitative teams over ten weeks. '.repeat(8),
      })}</script>`,
    }),
  });
  assert.ok(seen.includes('REQ-40921'));
  assert.equal(r.verdict, 'same');
  assert.equal(r.source, jobUrl);

  const broken = await jp.find(ctx, {
    historySearch: async () => {
      throw new Error('no permission');
    },
    fetch: mockFetch({}),
  });
  assert.match(broken.tried[0].outcome, /history search failed: no permission/);

  const saved = globalThis.fetch;
  globalThis.fetch = undefined;
  try {
    const none = await jp.find(ctx, {});
    assert.deepEqual([none.posting, none.reasons], [null, ['no way to fetch pages']]);
  } finally {
    globalThis.fetch = saved;
  }
});

/* ------------------------------------------------------- round 2: hardening */

const ENTITY = /&(#\d+|#x[\da-f]+|[a-z][a-z\d]{1,8});/i;
const noEntities = (o, what) => {
  for (const k of ['title', 'company', 'location']) assert.ok(!ENTITY.test(o[k] || ''), `${what}.${k}: ${o[k]}`);
};

test('entities: titles, companies and places come out decoded from every source, even twice-encoded', () => {
  const GS = 'https://higher.gs.com/roles/174813';
  const title = '2027 | EMEA | London | FICC & Equities, Sales & Trading | Apprentice Programme';
  // DOM text, <title> and meta tags.
  const p = jp.fromHtml(html('entities-dom.html'), GS);
  assert.deepEqual([p.title, p.location], [title, 'London & South East, United Kingdom']);
  noEntities(p, 'dom posting');
  const ctx = jp.applicationContext(doc('entities-dom.html'), GS);
  assert.equal(ctx.title, title);
  assert.equal(ctx.company, 'Goldman Sachs');
  noEntities(ctx, 'context');
  noEntities(ctx.posting, 'context.posting');

  // JSON-LD (entity-encoded HTML inside JSON) and a page's embedded state.
  const ld = jp.fromHtml(html('entities-data.html'), 'https://careers.rothwell.example/jobs/MA-2027-14');
  assert.equal(ld.source, 'json-ld');
  assert.deepEqual(
    [ld.title, ld.company, ld.location],
    ['Mergers & Acquisitions Analyst – Summer 2027 ("M&A")', 'Rothwell & Partners', 'São Paulo, BR'],
  );
  assert.match(ld.description, /Join our M&A team/);
  const state = jp.fromHtml(
    html('entities-data.html').replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, ''),
    'https://careers.rothwell.example/jobs/ST-27',
  );
  assert.equal(state.source, 'page-data');
  assert.deepEqual(
    [state.title, state.company, state.location],
    ["Sales & Trading Intern '27", 'Rothwell & Partners', 'New York City'],
  );

  // Board APIs.
  const gh = jp.fromApi(
    'greenhouse',
    {
      id: 77,
      title: 'Risk &amp;amp; Quant Analyst &#x2013; Z&uuml;rich',
      company_name: 'Smith &amp; Wesson Capital',
      location: { name: 'Z&uuml;rich &amp; Geneva' },
      content:
        '&lt;p&gt;' +
        'Model market and credit risk with the quantitative team and our traders. '.repeat(6) +
        '&lt;/p&gt;',
    },
    'https://job-boards.greenhouse.io/smithcap/jobs/77',
  );
  assert.deepEqual(
    [gh.title, gh.company, gh.location],
    ['Risk & Quant Analyst – Zürich', 'Smith & Wesson Capital', 'Zürich & Geneva'],
  );
  const oracle = jp.fromApi(
    'oracle',
    {
      items: [
        {
          Id: '174813',
          Title: '2027 | EMEA | London | FICC &amp; Equities, Sales &amp;amp; Trading | Apprentice Programme',
          PrimaryLocation: 'London,&nbsp;United Kingdom',
          ExternalDescriptionStr: '<p>' + 'Rotate across trading desks and learn how markets work. '.repeat(8) + '</p>',
        },
      ],
    },
    'https://hdpc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/LateralHiring/job/174813',
  );
  assert.deepEqual([oracle.title, oracle.location], [title, 'London, United Kingdom']);
  // "R&D", "AT&T" and "M&A" are not entities and stay as they are.
  const plain = jp.fromApi(
    'greenhouse',
    { id: 5, title: 'R&D Engineer, AT&T M&A', content: '<p>' + 'Build test rigs for our labs. '.repeat(12) + '</p>' },
    'https://job-boards.greenhouse.io/acme/jobs/5',
  );
  assert.equal(plain.title, 'R&D Engineer, AT&T M&A');
});

test('cookie banners and legal pop-ups are never the posting; an embedded Greenhouse board answers for gh_jid', async () => {
  const URL0 = 'https://www.verition.com/open-positions?gh_jid=5239291007';
  const ctx = jp.applicationContext(doc('gh-embed-cookies.html'), URL0);
  assert.equal(ctx.posting, null);
  assert.ok(!/privacy|cookie/i.test(ctx.title), ctx.title);
  assert.deepEqual(ctx.embeds, [
    'https://job-boards.greenhouse.io/embed/job_app?for=veritiongroupllc&token=5239291007',
    'https://boards.greenhouse.io/embed/job_board/js?for=veritiongroupllc',
  ]);
  assert.equal(jp.fromHtml(html('gh-embed-cookies.html'), 'https://www.verition.com/disclosures'), null);
  const api = 'https://boards-api.greenhouse.io/v1/boards/veritiongroupllc/jobs/5239291007';
  assert.equal(jp.candidates(ctx)[0].url, api);
  const found = await jp.find(ctx, { fetch: mockFetch({ [api]: json('api-greenhouse-verition.json') }) });
  assert.deepEqual(
    [found.verdict, found.source, found.posting.title, found.posting.company],
    ['same', api, '2027 Investment Internship (London)', 'Verition Group LLC'],
  );
  assert.match(found.reasons[0], /same job ID 5239291007/);

  // Text that only the page vouches for: a privacy notice is never 'same', even when it is long.
  const notice = html('gh-embed-cookies.html')
    .match(/<div class="noOrphanP">([\s\S]*?)<\/div>/)[1]
    .replace(/<[^>]+>/g, ' ');
  const privacy = {
    ...ctx,
    embeds: [],
    posting: { title: 'Your Privacy', description: notice + notice, source: 'page-text', confidence: 0.65, jobIds: [] },
  };
  const r1 = await jp.find(privacy, { fetch: mockFetch({}) });
  assert.notEqual(r1.verdict, 'same');
  assert.equal(r1.posting, null);
  // A real advert in the page text, while the board can't be reached: 'likely', not 'same'.
  const advert = jp.htmlToText(json('api-greenhouse-verition.json').content);
  const onPage = { ...privacy, posting: { ...privacy.posting, title: '', description: advert + '\n\n' + advert } };
  const r2 = await jp.find(onPage, { fetch: mockFetch({}) });
  assert.deepEqual([r2.verdict, r2.reasons[1]], ['likely', 'the job board didn’t confirm it']);
});

/* ------------------------------------------- sign-in walls: this tab's trail and history */

const HSBC_JOB =
  'https://apply.careers.hsbc.com/emergingtalent/job/London-Markets-Sales-and-Trading-Off-Cycle-Internship-E14-5HQ/1373576757/';
const HSBC_OTHER =
  'https://apply.careers.hsbc.com/emergingtalent/job/London-Relationship-Management-Private-Bank-Graduate-E14-5HQ/1373565757/';
const HSBC_TITLE = 'Markets - Sales and Trading - Off-Cycle Internship Job Details | HSBC Global Services Limited';
const OTHER_TITLE = 'Relationship Management - Private Bank - Graduate Job Details | HSBC Global Services Limited';
const rmkPage = (title, id) =>
  html('rmk-job.html')
    .replace(/Markets - Sales and Trading - Off-Cycle Internship/g, title)
    .replace(/1373576757/g, id);
// Where SuccessFactors' Apply lands without a session: the site's home page, without the job.
const hsbcRoot = () =>
  jp.applicationContext(
    parseHTML(
      '<html><head><title>HSBC Careers</title></head><body><header><img class="logo" alt="HSBC"></header>' +
        '<h1>SEARCH FOR JOBS THAT ARE MATCHED TO YOUR SKILL SET!</h1><div class="jobTitle"><a href="/emergingtalent/job/x/1373599999/">' +
        'Featured: Global Banking Analyst</a></div></body></html>',
    ).document,
    'https://apply.careers.hsbc.com/',
  );

test('trail: the job page this tab showed before a sign-in wall is found; lists and searches are ignored', async () => {
  const now = Date.parse('2026-10-02T10:00:00Z');
  const ctx = hsbcRoot();
  assert.deepEqual([ctx.title, ctx.company, ctx.jobIds], ['', 'HSBC', []]);
  ctx.trail = [
    { url: HSBC_JOB, title: HSBC_TITLE, at: now - 2 * 6e4 },
    {
      url: 'https://apply.careers.hsbc.com/emergingtalent/search/?q=trading',
      title: 'Search results | HSBC',
      at: now - 4 * 6e4,
    },
    {
      url: 'https://www.google.com/search?q=hsbc+off+cycle',
      title: 'hsbc off cycle - Google Search',
      at: now - 6 * 6e4,
    },
    { url: HSBC_OTHER, title: OTHER_TITLE, at: now - 9 * 6e4 },
    { url: 'https://apply.careers.hsbc.com/', title: 'HSBC Careers', at: now - 12 * 6e4 },
    {
      url: 'https://app.the-trackr.com/uk-finance/off-cycle-internships',
      title: 'UK Finance - Trackr',
      at: now - 14 * 6e4,
    },
  ];
  const list = jp.candidates(ctx, now);
  assert.equal(list[0].url, HSBC_JOB);
  assert.equal(list[0].reason, 'the job page you opened before this one in this tab');
  assert.ok(list[0].weight >= 0.6 && list[0].weight < 0.88, String(list[0].weight));
  assert.ok(list[1].url === HSBC_OTHER && list[1].weight < list[0].weight);
  assert.equal(list.length, 2, list.map((c) => c.url).join(' '));

  const found = await jp.find(ctx, {
    now,
    fetch: mockFetch({
      [HSBC_JOB]: html('rmk-job.html'),
      [HSBC_OTHER]: rmkPage('Relationship Management - Private Bank - Graduate', '1373565757'),
    }),
  });
  assert.deepEqual(
    [found.verdict, found.source, found.posting.title, found.posting.location],
    ['likely', HSBC_JOB, 'Markets - Sales and Trading - Off-Cycle Internship', 'London, GB, E14 5HQ'],
  );
  assert.ok(found.reasons.includes('you opened this page before this one in this tab'), found.reasons.join('; '));
  assert.ok(found.reasons.includes('the job page you opened before this one in this tab'));
});

test('trail: pages of other jobs lose to the context’s own job, and are rejected when it names a different one', async () => {
  const now = Date.parse('2026-10-02T10:00:00Z');
  const CAP = 'https://careers.capgemini.com/job/Telford-Graduate-Software-Engineering-Programme-2027/1443168333/';
  const SUBSEA = 'https://careers.subsea7.com/job/London-%28Sutton%29-Graduate-Engineers-2027-Sutton/1366219555/';
  const LYB = 'https://careers.lyondellbasell.com/job/Houston-2027-Trading-&-Supply-Intern-TX-77056/1428780300/';
  const ctx = {
    url: 'https://careers.capgemini.com/talentcommunity/login/',
    ats: jp.ats('https://careers.capgemini.com/talentcommunity/login/'),
    title: 'Graduate Software Engineering Programme 2027',
    company: 'Capgemini',
    location: 'Telford',
    jobIds: [],
    links: [],
    trail: [
      { url: SUBSEA, title: 'Graduate Engineers 2027 - Sutton Job Details | Subsea7', at: now - 3 * 6e4 },
      { url: CAP, title: 'Graduate Software Engineering Programme 2027 Job Details | Capgemini', at: now - 8 * 6e4 },
      {
        url: LYB,
        title: '2027 Trading & Supply Intern Job Details | LyondellBasell North America',
        at: now - 20 * 6e4,
      },
    ],
  };
  const list = jp.candidates(ctx, now);
  assert.deepEqual(
    list.map((c) => c.url),
    [CAP, SUBSEA, LYB],
  );
  const page = (title, company, place) =>
    `<script type="application/ld+json">${JSON.stringify({
      '@type': 'JobPosting',
      title,
      hiringOrganization: { name: company },
      jobLocation: { address: { addressLocality: place } },
      description: 'Join our graduate programme and work on real projects with experienced engineers. '.repeat(10),
    })}</script>`;
  const routes = {
    [CAP]: page('Graduate Software Engineering Programme 2027', 'Capgemini', 'Telford'),
    [SUBSEA]: page('Graduate Engineers 2027 - Sutton', 'Subsea7', 'Sutton'),
    [LYB]: page('2027 Trading & Supply Intern', 'LyondellBasell', 'Houston'),
  };
  const found = await jp.find(ctx, { now, fetch: mockFetch(routes) });
  assert.deepEqual([found.verdict, found.source], ['same', CAP]);
  // Without the right page in the trail, the other jobs are rejected, not offered.
  const none = await jp.find(
    { ...ctx, trail: ctx.trail.filter((e) => e.url !== CAP) },
    { now, fetch: mockFetch(routes) },
  );
  assert.equal(none.posting, null);
  assert.equal(none.verdict, 'different');
});

/** chrome.history.search over a list of visits: every word of the text in the address or title, newest first. */
const historyOf = (visits) => async (q) =>
  visits
    .filter((v) => v.lastVisitTime >= (q.startTime || 0))
    .filter((v) =>
      String(q.text || '')
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
        .every((w) => `${v.url} ${v.title}`.toLowerCase().includes(w)),
    )
    .sort((a, b) => b.lastVisitTime - a.lastVisitTime)
    .slice(0, q.maxResults || 100);

test('history: behind a sign-in wall, the job page opened minutes before wins over searches, lists and other jobs', async () => {
  const now = Date.parse('2026-10-02T10:00:00Z');
  const min = 6e4;
  const visits = [
    {
      url: 'https://www.google.com/search?q=hsbc+markets+off+cycle',
      title: 'hsbc markets off cycle - Google Search',
      lastVisitTime: now - 31 * min,
      visitCount: 1,
    },
    {
      url: 'https://app.the-trackr.com/uk-finance/off-cycle-internships',
      title: 'UK Finance - Trackr',
      lastVisitTime: now - 30 * min,
      visitCount: 6,
    },
    {
      url: 'https://www.linkedin.com/jobs/search/?keywords=hsbc%20trading',
      title: '(3) hsbc trading Jobs | LinkedIn',
      lastVisitTime: now - 26 * min,
      visitCount: 1,
    },
    {
      url: 'https://apply.careers.hsbc.com/emergingtalent/',
      title: 'Careers | HSBC',
      lastVisitTime: now - 25 * min,
      visitCount: 3,
    },
    {
      url: 'https://apply.careers.hsbc.com/emergingtalent/search/?q=trading',
      title: 'Search results | HSBC',
      lastVisitTime: now - 24 * min,
      visitCount: 1,
    },
    { url: HSBC_OTHER, title: OTHER_TITLE, lastVisitTime: now - 3 * 864e5, visitCount: 2 },
    {
      url: 'https://job-boards.greenhouse.io/point72/jobs/8811167002',
      title: 'Job Application for Investment Analyst at Point72',
      lastVisitTime: now - 8 * min,
      visitCount: 1,
    },
    {
      url: HSBC_JOB + '?utm_source=Trackr&utm_medium=tracker&utm_campaign=UK_Finance_2027',
      title: HSBC_TITLE,
      lastVisitTime: now - 6 * min,
      visitCount: 1,
    },
  ];
  const ctx = hsbcRoot();
  assert.deepEqual(
    jp.historyQuery(ctx, now).map((q) => q.text),
    ['HSBC', ''],
  );
  const items = [];
  for (const q of jp.historyQuery(ctx, now)) items.push(...(await historyOf(visits)(q)));
  const ranked = jp.rankHistory(ctx, items, now);
  assert.match(ranked[0].url, /1373576757/);
  assert.deepEqual(ranked[0].history, { ageMin: 6, latest: true, rivals: 0 });
  assert.match(ranked[0].reason, /same site, opened 6 min ago/);
  assert.deepEqual(
    ranked.map((r) => r.url.replace(/\?.*$/, '')),
    [HSBC_JOB, HSBC_OTHER],
  );
  const routes = {
    [HSBC_JOB + '?utm_source=Trackr&utm_medium=tracker&utm_campaign=UK_Finance_2027']: html('rmk-job.html'),
    [HSBC_OTHER]: rmkPage('Relationship Management - Private Bank - Graduate', '1373565757'),
  };
  // History alone picks the right job but can't prove it (the page has nothing to compare): 'unsure', for the
  // AI check and the user to confirm.
  const found = await jp.find(ctx, { now, historySearch: historyOf(visits), fetch: mockFetch(routes) });
  assert.deepEqual(
    [found.verdict, found.posting && found.posting.title],
    ['unsure', 'Markets - Sales and Trading - Off-Cycle Internship'],
  );
  assert.ok(found.reasons.some((r) => /opened 6 min ago/.test(r)) || /opened 6 min ago/.test(ranked[0].reason));

  // Two HSBC jobs opened within the same few minutes (tabs): the newer one is offered, but only as 'unsure'.
  const tabs = visits.map((v) => (v.url === HSBC_OTHER ? { ...v, lastVisitTime: now - 4 * min } : v));
  const both = await jp.find(ctx, { now, historySearch: historyOf(tabs), fetch: mockFetch(routes) });
  assert.equal(both.verdict, 'unsure');
  assert.match(both.posting.title, /Relationship Management/);
});

test('history: Amazon passport sign-in, and an application page whose title rejects the newest job page', async () => {
  const now = Date.parse('2026-10-02T10:00:00Z');
  const min = 6e4;
  const AMZ =
    'https://www.amazon.jobs/en/jobs/10435672/2027-amazon-finance-rotation-program-business-unit-finance-intern';
  const AMZ2 = 'https://www.amazon.jobs/en/jobs/10554390/financial-analyst-intern-2027';
  const ld = (title, id, place) =>
    `<script type="application/ld+json">${JSON.stringify({
      '@type': 'JobPosting',
      title,
      identifier: id,
      hiringOrganization: { name: 'Amazon' },
      jobLocation: { address: { addressLocality: place } },
      description:
        'Rotate through finance teams, build forecasts and analyse business performance with your team. '.repeat(9),
    })}</script>`;
  const passport = jp.applicationContext(
    parseHTML(
      '<html><head><title>Amazon.jobs</title></head><body><h1>Sign in</h1><form><input name="email"></form></body></html>',
    ).document,
    'https://passport.amazon.jobs/',
  );
  assert.deepEqual([passport.title, passport.jobIds], ['', []]);
  const visits = [
    {
      url: 'https://www.amazon.jobs/en/search?base_query=finance+intern',
      title: 'Search Jobs | Amazon.jobs',
      lastVisitTime: now - 20 * min,
    },
    {
      url: AMZ2,
      title: 'Financial Analyst Intern 2027 - Job ID: 10554390 | Amazon.jobs',
      lastVisitTime: now - 2 * 864e5,
    },
    {
      url: AMZ,
      title: '2027 Amazon Finance Rotation Program - Business Unit Finance Intern - Job ID: 10435672 | Amazon.jobs',
      lastVisitTime: now - 4 * min,
    },
  ];
  const routes = {
    [AMZ]: ld('2027 Amazon Finance Rotation Program - Business Unit Finance Intern', '10435672', 'Seattle'),
    [AMZ2]: ld('Financial Analyst Intern 2027', '10554390', 'Seattle'),
  };
  const r = await jp.find(passport, { now, historySearch: historyOf(visits), fetch: mockFetch(routes) });
  assert.deepEqual([r.verdict, r.source], ['unsure', AMZ]);
  // Only another Amazon job in history: offered at most as 'unsure', never 'same' or 'likely'.
  const onlyOther = visits
    .filter((v) => v.url !== AMZ)
    .map((v) => (v.url === AMZ2 ? { ...v, lastVisitTime: now - 3 * min } : v));
  const r0 = await jp.find(passport, { now, historySearch: historyOf(onlyOther), fetch: mockFetch(routes) });
  assert.ok(!['same', 'likely'].includes(r0.verdict), r0.verdict);

  // The application page names its job: the newest job page in history is a different one and is rejected.
  const named = {
    url: 'https://www.amazon.jobs/en/applicant/jobs/10554390/apply',
    ats: jp.ats('https://www.amazon.jobs/en/applicant/jobs/10554390/apply'),
    title: 'Financial Analyst Intern 2027',
    company: 'Amazon',
    location: 'Seattle',
    jobIds: ['10554390'],
    links: [],
  };
  const r2 = await jp.find(named, { now, historySearch: historyOf(visits), fetch: mockFetch(routes) });
  assert.deepEqual([r2.verdict, r2.posting.title], ['same', 'Financial Analyst Intern 2027']);
  const amz = r2.tried.find((t) => t.url === AMZ);
  assert.ok(!amz || /^different/.test(amz.outcome), amz && amz.outcome);
});

test('Trackr: where the user came from names the programme — a hint that breaks ties, never the description', async () => {
  const now = Date.parse('2026-10-02T10:00:00Z');
  const min = 6e4;
  const TAGGED = HSBC_JOB + '?utm_source=Trackr&utm_medium=tracker&utm_campaign=UK_Finance_2027';
  assert.deepEqual(jp.trackrHint({ url: 'https://apply.careers.hsbc.com/', referrer: 'https://app.the-trackr.com/' }), {
    region: null,
    industry: null,
    season: null,
    type: null,
    links: [],
  });
  const visits = [
    {
      url: 'https://app.the-trackr.com/uk-finance/off-cycle-internships',
      title: 'UK Finance - Trackr',
      lastVisitTime: now - 9 * min,
    },
    { url: TAGGED, title: HSBC_TITLE, lastVisitTime: now - 6 * min },
    { url: HSBC_OTHER, title: OTHER_TITLE, lastVisitTime: now - 3 * min },
  ];
  const ctx = hsbcRoot();
  const hint = jp.trackrHint(ctx, visits);
  assert.deepEqual(hint, {
    region: 'UK',
    industry: 'Finance',
    season: '2027',
    type: 'off-cycle-internships',
    links: [TAGGED],
  });
  const API = 'https://api.the-trackr.com/programmes?region=UK&industry=Finance&season=2027&type=off-cycle-internships';
  assert.deepEqual(
    jp.trackrRequests(hint).map((r) => r.url),
    [API],
  );
  const routes = {
    [API]: json('trackr-uk-finance-off-cycle.json'),
    [TAGGED]: html('rmk-job.html'),
    [HSBC_OTHER]: rmkPage('Relationship Management - Private Bank - Graduate', '1373565757'),
  };
  // Two HSBC jobs opened minutes apart: history alone can't tell them apart (see above); Trackr's programme can.
  const found = await jp.find(ctx, { now, historySearch: historyOf(visits), fetch: mockFetch(routes) });
  assert.deepEqual(
    [found.verdict, found.posting.title],
    ['likely', 'Markets - Sales and Trading - Off-Cycle Internship'],
  );
  assert.match(found.posting.description, /rotate across sales and trading desks/);
  assert.ok(found.reasons.includes('the programme you opened on Trackr'), found.reasons.join('; '));
  assert.deepEqual(
    [found.hint.source, found.hint.company, found.hint.programme, found.hint.deadline],
    ['Trackr', 'HSBC', 'Markets - Sales and Trading - Off-Cycle Internship', '2026-10-15'],
  );
  assert.match(found.tried.find((t) => t.url === API).outcome, /^Trackr: Markets - Sales and Trading/);

  // A page that names its own job keeps its own verdicts: the hint doesn't turn a different job into a match.
  const other = await jp.find(
    {
      ...ctx,
      url: HSBC_OTHER + 'apply',
      title: 'Relationship Management - Private Bank - Graduate',
      jobIds: ['1373565757'],
    },
    { now, historySearch: historyOf(visits), fetch: mockFetch(routes) },
  );
  assert.notEqual(other.posting && other.posting.title, 'Markets - Sales and Trading - Off-Cycle Internship');

  // Trackr's answer stalls after its headers: the lookup gives up in time (and ends the request), and the job is
  // still found without its hint.
  let signal = null;
  const stalled = {
    ...routes,
    [API]: (url, init) => {
      signal = init.signal;
      const body = new Promise((resolve, reject) =>
        init.signal.addEventListener('abort', () => reject(new Error('The operation was aborted.'))),
      );
      return { ok: true, status: 200, url, headers: new Map(), text: () => body };
    },
  };
  const opts = { now, historySearch: historyOf(visits), fetch: mockFetch(stalled), timeout: 300, trackrTimeout: 300 };
  const late = await Promise.race([
    jp.find(ctx, opts),
    new Promise((resolve) => setTimeout(() => resolve('still waiting'), 5000)),
  ]);
  assert.notEqual(late, 'still waiting');
  assert.equal(signal.aborted, true);
  assert.equal(late.tried.find((t) => t.url === API).outcome, 'Trackr: failed: timed out');
});

test('closed jobs: a job address that redirects to a list of open positions is reported as closed, not as a posting', async () => {
  const LIST = 'https://www.bluerivertechnology.com/careers/open-positions/';
  const JOB = 'https://www.bluerivertechnology.com/job/?gh_jid=7947246';
  // The list itself is no posting, here or at an address that doesn't look like a list.
  assert.equal(jp.fromHtml(html('closed-redirect-list.html'), LIST), null);
  assert.equal(
    jp.fromHtml(html('closed-redirect-list.html'), 'https://www.bluerivertechnology.com/team/join-us/'),
    null,
  );
  const listCtx = jp.applicationContext(doc('closed-redirect-list.html'), LIST);
  assert.equal(listCtx.posting, null);
  assert.equal(listCtx.company, 'Blue River Technology');
  // Opened from the trail, the job's page lands on the list.
  const ctx = {
    url: 'https://www.bluerivertechnology.com/apply',
    ats: jp.ats('https://www.bluerivertechnology.com/apply'),
    title: '2026 Machine Learning Intern, Autonomy',
    company: 'Blue River Technology',
    jobIds: [],
    links: [],
    trail: [
      { url: JOB, title: '2026 Machine Learning Intern, Autonomy | Blue River Technology', at: Date.now() - 6e4 },
    ],
  };
  const redirected = () => ({
    ok: true,
    status: 200,
    url: LIST,
    headers: { get: () => 'text/html' },
    text: async () => html('closed-redirect-list.html'),
  });
  const r = await jp.find(ctx, { now: Date.now(), fetch: mockFetch({ [JOB]: redirected }) });
  assert.equal(r.posting, null);
  const t = r.tried.find((x) => x.url === JOB);
  assert.match(
    t.outcome,
    /^closed: the job page now redirects to https:\/\/www\.bluerivertechnology\.com\/careers\/open-positions/,
  );
  assert.ok(!/empty|no posting|shell|script/i.test(t.outcome), 'the studio must not re-read it in a tab');
  assert.ok(
    r.reasons.some((x) => /probably closed/.test(x)),
    r.reasons.join('; '),
  );
  // A redirect to a sign-in page is not a closed job; the studio may read it in a tab with the user's session.
  const login = () => ({ ...redirected(), url: 'https://www.bluerivertechnology.com/candidate/login?next=%2Fjob%2F' });
  const r2 = await jp.find(ctx, { now: Date.now(), fetch: mockFetch({ [JOB]: login }) });
  const t2 = r2.tried.find((x) => x.url === JOB);
  assert.match(t2.outcome, /no posting without signing in/);
  assert.ok(!r2.reasons.some((x) => /closed/.test(x)));
});

test('Oleeo (tal.net): opportunity pages, the apply step, and the advert inside a read-only form', () => {
  const DESC =
    'https://blackrock.tal.net/vx/lang-en-GB/mobile-0/brand-3/user-2489896/xf-9b8e2dccf17f/candidate/so/pm/1/pl/1/opp/11984-2027-Summer-Internship-Program-APAC/en-GB';
  const APPLY =
    'https://blackrock.tal.net/vx/lang-en-GB/mobile-0/brand-3/user-2489896/xf-4c3e8ca7b9cc/candidate/so/pm/1/pl/1/opp/11984/apply/en-GB';
  assert.deepEqual(jp.ats(DESC), { name: 'tal.net', company: 'blackrock', jobId: '11984', stage: 'description' });
  assert.deepEqual(
    [
      jp.ats(APPLY).stage,
      jp.ats(APPLY).jobId,
      jp.ats('https://nomuracampus.tal.net/vx/candidate/so/pm/1/pl/1/opp/1518-x').company,
    ],
    ['application', '11984', 'nomura'],
  );
  // The session's user number is not a job ID.
  assert.ok(!jp.urlJobIds(DESC).includes('2489896'), jp.urlJobIds(DESC).join());
  assert.equal(
    jp.ats(
      'https://jefferies.tal.net/vx/lang-en-GB/mobile-0/appcentre-ext/brand-4/user-415213/xf-5ac368c85a0a/candidate/jobboard/vacancy/2/adv/',
    ).stage,
    'unknown',
  );
  assert.deepEqual(
    jp.descriptionUrls(APPLY).map((d) => d.url),
    [
      'https://blackrock.tal.net/vx/lang-en-GB/mobile-0/brand-3/user-2489896/xf-4c3e8ca7b9cc/candidate/so/pm/1/pl/1/opp/11984',
    ],
  );
  const p = jp.fromHtml(html('oleeo-vacancy.html'), DESC);
  assert.equal(p.title, '2027 Summer Internship Program - APAC');
  assert.equal(p.company, 'BlackRock');
  assert.deepEqual(p.jobIds, ['11984']);
  assert.match(p.description, /one year away from finishing/);
  assert.ok(words(p.description) > 150);
});

test('sign-in and easy-apply pages: the job they name in their address is a candidate', () => {
  const bcg =
    'https://studenttalent.bcg.com/candidate/login?domain=bcg.com&hl=en&utm_source=Phenom&next=https%3A%2F%2Fstudenttalent.bcg.com%2Fcareerhub%2Fexplore%2Fjobs%2F790315435619%3Fpost_onboarding_pid%3D790315435619%26amp%3Bshow_apply%3D1';
  const ctx = jp.applicationContext(
    parseHTML(
      '<html><head><title>Login</title><meta property="og:site_name" content="Company"></head><body><h1>Sign in</h1></body></html>',
    ).document,
    bcg,
  );
  assert.equal(ctx.company, ''); // not "Company"
  const c = jp.candidates(ctx)[0];
  assert.deepEqual(
    [c.url, c.reason],
    [
      'https://studenttalent.bcg.com/careerhub/explore/jobs/790315435619?post_onboarding_pid=790315435619&show_apply=1',
      'the job this sign-in page will return to',
    ],
  );
  // SAP easy-apply carries the requisition as ReqId=; Yello's /new_candidate step sits under the requisition.
  assert.deepEqual(
    jp.urlJobIds('https://ea-lidl.cfapps.eu20.hana.ondemand.com/easyapply/index.html?ReqId=751069&sap-language=en_GB'),
    ['751069'],
  );
  assert.deepEqual(
    jp
      .descriptionUrls('https://db.recsolu.com/external/requisitions/KjA5VnH2SAzsZbIs-ZFeMg/new_candidate')
      .map((d) => d.url),
    ['https://db.recsolu.com/external/requisitions/KjA5VnH2SAzsZbIs-ZFeMg'],
  );
  // A portal's own sign-in page is not the job.
  assert.deepEqual(jp.descriptionUrls('https://careers.example.com/talentcommunity/login/'), []);
});

test('German and French adverts: their own section headings, references and places; no cookie text, no similar jobs', () => {
  const DE = 'https://www.hellweg-partner.example/karriere/stellen/hp-2027-031';
  const de = jp.fromHtml(html('de-stellenanzeige.html'), DE);
  assert.deepEqual(
    [de.title, de.company, de.location],
    ['Praktikum Corporate Finance / M&A (m/w/d)', 'Hellweg & Partner', 'Frankfurt am Main'],
  );
  assert.match(de.description, /Ihre Aufgaben[\s\S]*Ihr Profil[\s\S]*Wir bieten/);
  assert.ok(!/Cookies|Debt Advisory|Restructuring/.test(de.description), de.description);
  const deCtx = jp.applicationContext(doc('de-stellenanzeige.html'), DE);
  assert.ok(deCtx.posting, 'a German advert counts as a real description');
  assert.deepEqual([deCtx.jobIds, deCtx.company], [['HP-2027-031'], 'Hellweg & Partner']);

  // French: the sections are a collapsed accordion, and the JSON-LD is a featured job in Lyon (another reference).
  const FR = 'https://carrieres.banque-lumiere.example/offres/2026-118-stage-analyste-ma-paris';
  const fr = jp.fromHtml(html('fr-offre-accordeon.html'), FR);
  assert.equal(fr.source, 'page-text');
  assert.equal(fr.title, 'Stage Analyste M&A – Paris (H/F)');
  assert.match(fr.description, /Vos missions[\s\S]*valorisations[\s\S]*Profil recherché/);
  assert.ok(!/Lyon|cookies/i.test(fr.description), fr.description);
  const frCtx = jp.applicationContext(doc('fr-offre-accordeon.html'), FR);
  assert.deepEqual([frCtx.title, frCtx.jobIds], ['Stage Analyste M&A – Paris (H/F)', ['2026-118']]);
  // The featured job is 'different' from the page's own.
  const lyon = {
    url: 'https://carrieres.banque-lumiere.example/offres/2026-097-analyste-credit-lyon',
    title: 'Analyste Crédit – Lyon (H/F)',
    company: 'Banque Lumière',
    location: 'Lyon, FR',
    jobIds: ['2026-097'],
  };
  assert.equal(jp.compare(frCtx, lyon).verdict, 'different');
});

test('several JobPosting blocks with nothing to say which, requisition codes in titles, one programme in several cities', () => {
  // A page listing three JobPostings whose heading names none of them: no posting from its JSON-LD.
  const list = html('jsonld-list.html')
    .replace(/<h1>[^<]*<\/h1>/, '<h1>Summer programmes</h1>')
    .replace(/<title>[^<]*/, '<title>Summer programmes | Contoso Bank Careers');
  const p = jp.fromHtml(list, 'https://careers.contoso.example/students/summer');
  assert.ok(!p || p.source !== 'json-ld', p && p.title);

  assert.equal(jp.titleSimilarity('Quantitative Analyst (Req #12345)', 'Quantitative Analyst'), 1);
  assert.equal(jp.titleSimilarity('Software Engineer [JR-1234]', 'Software Engineer - R0012345'), 1);
  assert.deepEqual(jp.textJobIds('Quantitative Analyst (Req #12345)'), ['12345']);

  // The same programme in London and New York is not the same job, whether the city is in the title or the place.
  const base = { company: 'Morgan Stanley', jobIds: [], url: 'https://ms.tal.net/vx/candidate/apply' };
  const london = { ...base, title: '2027 Technology Summer Analyst Program – London', location: '' };
  const nyPosting = posting({
    title: '2027 Technology Summer Analyst Program – New York',
    company: 'Morgan Stanley',
    location: 'New York, NY, United States',
    url: 'https://morganstanley.tal.net/vx/candidate/so/pm/1/pl/1/opp/17060-2027-Technology-Summer-Analyst-Program-New-York',
  });
  assert.equal(jp.compare(london, nyPosting).verdict, 'different');
  assert.equal(
    jp.compare({ ...london, title: '2027 Technology Summer Analyst Program', location: 'London' }, nyPosting).verdict,
    'different',
  );
  const ldnPosting = {
    ...nyPosting,
    title: '2027 Technology Summer Analyst Program – London',
    location: 'London, United Kingdom',
  };
  assert.equal(jp.compare(london, ldnPosting).verdict, 'same');
  // "London, New York or remote" is not a clash.
  assert.notEqual(jp.compare(london, { ...nyPosting, location: 'London / New York' }).verdict, 'different');
});

test('lists and logos: RMK category pages are lists, and an image file name is not a company', () => {
  const list =
    '<html><head><title>Early careers Jobs</title></head><body><header><img class="logo" alt="Marsh_48px"></header><main>' +
    Array.from(
      { length: 8 },
      (_, i) =>
        `<div class="job"><a href="/job/Markets-Intern-US-2027/6104${i}-en_GB">Markets Intern US 2027 ${i}</a><p>New York, United States. Apply to join our markets team for the summer programme and work with experienced traders.</p></div>`,
    ).join('') +
    '</main></body></html>';
  assert.equal(jp.fromHtml(list, 'https://jobs.standardchartered.com/go/Early-careers-Jobs/9783557/'), null);
  const ctx = jp.applicationContext(parseHTML(list).document, 'https://careers.marsh.com/global/en/apply?jobSeqNo=X');
  assert.equal(ctx.company, 'Marsh');
  // A template's placeholder ("Company Name" on careers.phillips66.com) is no company either.
  const placeholder = jp.applicationContext(
    parseHTML(
      '<html><head><title>Careers</title><meta property="og:site_name" content="Company Name"></head><body></body></html>',
    ).document,
    'https://careers.phillips66.com/',
  );
  assert.equal(placeholder.company, '');
  // SuccessFactors' classic apply page: "Career Opportunities: {title} - {company} ({requisition})".
  const sf = jp.applicationContext(
    parseHTML(
      '<html><head><title>Career Opportunities: Student Internship Programme 1H2027 - Hang Seng Bank (HK) (55392)</title></head><body><h1>Apply</h1></body></html>',
    ).document,
    'https://career2.successfactors.eu/careers?company=hsbcholdin&career_ns=job_application&career_job_req_id=55392',
  );
  assert.deepEqual(
    [sf.title, sf.company, sf.jobIds],
    ['Student Internship Programme 1H2027', 'Hang Seng Bank (HK)', ['55392']],
  );
  // Page text whose only heading is the equal-opportunity statement: the advert's first title-like line instead.
  const eeo = jp.fromHtml(
    '<html><head><title>Careers | WWT</title></head><body><main><div class="job"><p>Back</p><p>Technology &amp; Analytics Intern- 2027</p><p>#26-2239</p><p>Multiple Locations</p>' +
      '<h3>Responsibilities</h3><p>' +
      'Work with analytics teams on dashboards, data pipelines and reporting for our customers across many industries. '.repeat(
        4,
      ) +
      '</p><h3>Qualifications</h3><p>Pursuing a degree in data science, statistics, computer science or a related field, with strong communication skills.</p>' +
      '<h2>WWT is an Equal Opportunity Employer</h2><p>We consider all qualified applicants without regard to protected characteristics, in line with applicable law.</p></div></main></body></html>',
    'https://myjobs.adp.com/wwtexternalcareersite/cx/job-details?reqId=5001213867100',
  );
  assert.equal(eeo.title, 'Technology & Analytics Intern- 2027');
  // A language picker's heading is no job title.
  const lang = jp.applicationContext(
    parseHTML(
      '<html><head><title>Law vacation scheme - England Vacation placement</title></head><body><div class="language-selector"><h2>View this site in your language</h2></div></body></html>',
    ).document,
    'https://www.pinsentmasons.com/careers/early-talent/england/vacation-placement',
  );
  assert.ok(!/language/i.test(lang.title), lang.title);
  // A portal page that shows only the firm's name: no job title (it would make the firm's programme 'different').
  const firm = jp.applicationContext(
    parseHTML(
      '<html><head><title>Trowers &amp; Hamlins</title></head><body><h1>Trowers &amp; Hamlins</h1></body></html>',
    ).document,
    'https://trowers.hr.candidats.io/roles',
  );
  assert.deepEqual([firm.title, firm.company], ['', 'Trowers']);
  // A video player inside the application page (its frame's title once became the job's title).
  const video = jp.applicationContext(
    parseHTML('<html><head><title>Vimeo</title></head><body><h1>Our people</h1></body></html>').document,
    'https://player.vimeo.com/video/1079445251?background=1',
  );
  assert.deepEqual([video.title, video.company, video.jobIds], ['', '', []]);
  // A law firm's graduate portal on a recruiting platform: the subdomain is the firm, not the platform.
  const portal = jp.applicationContext(
    parseHTML(
      '<html><head><title>DWF</title><meta property="og:site_name" content="AllHires"></head><body></body></html>',
    ).document,
    'https://dwf.grad.allhires.com/app/',
  );
  assert.equal(portal.company, 'DWF');
  // An iCIMS sign-in page for careers.sig.com: the tab names the site, and "SIG" is Susquehanna International Group;
  // another job on the company's own site is a different job.
  const ICIMS = 'https://careers-sig.icims.com/jobs/10837/login?_sp=ec357c4d';
  const sig = jp.applicationContext(
    parseHTML('<html><head><title>Susquehanna International Group, LLP Careers</title></head><body></body></html>')
      .document,
    ICIMS,
  );
  assert.equal(sig.title, '');
  assert.equal(jp.companyMatch('SIG', 'Susquehanna International Group, LLP'), true);
  const other = posting({
    url: 'https://careers.sig.com/intern-co-op/jobs/10838?lang=en-us',
    title: 'Quantitative Trader Internship: Summer 2027',
    company: 'Susquehanna International Group, LLP',
    jobIds: ['10838'],
  });
  assert.equal(jp.compare(sig, other).verdict, 'different');
  assert.equal(
    jp.compare(sig, { ...other, url: 'https://careers.sig.com/intern-co-op/jobs/10837', jobIds: ['10837'] }).verdict,
    'same',
  );
});

test('one Workable programme in three cities (Clipperton, jobs.workable.com data): only the same city is the same job', () => {
  const APPLY = 'https://apply.workable.com/clipperton/j/E398F06FC2/apply/';
  const ctx = {
    url: APPLY,
    ats: jp.ats(APPLY),
    title: 'Technology M&A Analyst - Paris - January or March 2027 (Internship)',
    company: 'Clipperton',
    location: 'Paris, Île-de-France, France',
    jobIds: ['E398F06FC2'],
  };
  const job = (title, location) =>
    posting({ title, company: 'Clipperton', location, url: 'https://jobs.workable.com/view/x/technology-m%26a' });
  const munich = job('Technology M&A Analyst - Munich - Q4 2026 (Internship)', 'Munich, Bavaria, Germany');
  const berlin = job('Technology M&A Analyst - Berlin - Q4 2026 (Internship)', 'Berlin, Berlin, Germany');
  const paris = job(
    'Technology M&A Analyst - Paris - January or March 2027 (Internship)',
    'Paris, Île-de-France, France',
  );
  assert.equal(jp.compare(ctx, munich).verdict, 'different');
  assert.equal(jp.compare(ctx, berlin).verdict, 'different');
  assert.equal(jp.compare(ctx, paris).verdict, 'same');
  // Without a location on the application page, the cities in the titles still tell them apart.
  assert.equal(jp.compare({ ...ctx, location: '' }, munich).verdict, 'different');
});

test('50skills: the apply step, the job page behind it and its public JSON', async () => {
  const APPLY = 'https://jobs.50skills.com/stifel/en/23155/apply';
  assert.deepEqual(jp.ats(APPLY), { name: '50skills', company: 'stifel', jobId: '23155', stage: 'application' });
  assert.deepEqual(
    jp.descriptionUrls(APPLY).map((d) => d.url),
    ['https://jobs.50skills.com/stifel/en/23155'],
  );
  const API = 'https://static-jobs-api.50skills.app/public/stifel/jobs/23155.json';
  assert.equal(jp.apiRequests(APPLY)[0].url, API);
  const p = jp.fromApi('50skills', json('api-50skills.json'), APPLY);
  assert.deepEqual(
    [p.title, p.company, p.location, p.jobIds],
    ['Investment Banking - Analyst Intern - Business and Tech-Enabled Services', 'Stifel', 'Paris', ['23155']],
  );
  assert.match(p.description, /Duties & Responsibilities[\s\S]*Requirements/);
  const ctx = { url: APPLY, ats: jp.ats(APPLY), title: '', company: 'Stifel', jobIds: ['23155'], links: [] };
  const found = await jp.find(ctx, { fetch: mockFetch({ [API]: json('api-50skills.json') }) });
  assert.deepEqual([found.verdict, found.source], ['same', API]);
});

test('Sainoo: a French board whose job page needs scripts; its JSON answers, and Lyon is not Paris', async () => {
  const JOB = 'https://www.sainoo.com/jobs/10665';
  assert.deepEqual(jp.ats(JOB), { name: 'sainoo', company: null, jobId: '10665', stage: 'description' });
  const API = 'https://www.sainoo.com/api/v1/jobs/10665';
  assert.equal(jp.apiRequests(JOB)[0].url, API);
  const p = jp.fromApi('sainoo', json('api-sainoo.json'), JOB);
  assert.deepEqual(
    [p.title, p.company, p.location, p.jobIds],
    ['Lyon - Stage Private Equity - Février 2027', 'Ciclad', 'Lyon, France', ['10665']],
  );
  assert.match(p.description, /Mission[\s\S]*Profil recherché/);
  // The job page itself (a script shell) is the application page: the board's data confirms it by ID.
  const ctx = { url: JOB, ats: jp.ats(JOB), title: '', company: '', jobIds: ['10665'], links: [] };
  const found = await jp.find(ctx, { fetch: mockFetch({ [API]: json('api-sainoo.json') }) });
  assert.deepEqual([found.verdict, found.source], ['same', API]);
  // The same internship in Paris (the board's "similar job") is another vacancy.
  const paris = posting({
    url: 'https://www.sainoo.com/jobs/10666',
    title: 'Paris - Stage Private Equity - Mars 2027',
    company: 'Ciclad',
    location: 'Paris, France',
    jobIds: ['10666'],
  });
  assert.equal(
    jp.compare({ ...ctx, title: p.title, company: 'Ciclad', location: 'Lyon, France' }, paris).verdict,
    'different',
  );
});

test('a law firm’s programme page (no job ID, no board) is its own description, as likely', async () => {
  const URL0 = 'https://www.stephensonharwood.example/careers/early-careers/london-training-contracts/';
  const page =
    '<html><head><title>London training contracts | Stephenson Harwood</title></head><body><nav><a href="/">Home</a></nav><main>' +
    '<h1>London training contracts</h1><h2>About the training contract</h2><p>' +
    'Trainees spend two years rotating through four seats across our practice groups, working on real matters for clients from day one. '.repeat(
      3,
    ) +
    '</p><h2>What we look for</h2><p>' +
    'We want curious, commercially minded people with strong academics, clear communication and a genuine interest in a career in law. '.repeat(
      2,
    ) +
    '</p><h2>How to apply</h2><p>Applications for September 2029 open in October and close on 31 December; apply online through our graduate portal.</p></main></body></html>';
  const ctx = jp.applicationContext(parseHTML(page).document, URL0);
  assert.equal(ctx.posting.source, 'page-text');
  const found = await jp.find(ctx, { fetch: mockFetch({}) });
  assert.deepEqual(
    [found.verdict, found.reasons],
    ['likely', ['the description is on this page', 'no job ID or job board to confirm it']],
  );
  // The same text on the firm's home page is not offered.
  const home = jp.applicationContext(parseHTML(page).document, 'https://www.stephensonharwood.example/');
  assert.equal(home.posting, null);
});

test('a reposted job: the page’s canonical address names its new ID, which is the same job, not a clash', async () => {
  const OLD = 'https://jobs.smartrecruiters.com/Wiser/744000146674569-resa-analyst-2027-evercore';
  const NEW = 'https://jobs.smartrecruiters.com/Wiser/744000146681959-resa-analyst-2027-evercore';
  const page =
    `<html><head><title>RESA Analyst (2027) | Evercore</title><link rel="canonical" href="${NEW}"></head><body>` +
    '<main itemscope itemtype="http://schema.org/JobPosting"><h1 itemprop="title">RESA Analyst (2027) | Evercore</h1>' +
    '<span itemprop="jobLocation" itemscope itemtype="http://schema.org/Place"><span itemprop="address" itemscope><span itemprop="addressLocality">London</span></span></span>' +
    '<div itemprop="description"><h2>Job Description</h2><p>' +
    'Join the restructuring and special situations advisory team in London for analyst training and live mandates. '.repeat(
      6,
    ) +
    '</p><h2>Qualifications</h2><p>Strong academic record, financial modelling skills and clear writing.</p></div></main></body></html>';
  const ctx = jp.applicationContext(parseHTML(page).document, OLD);
  assert.deepEqual(ctx.jobIds, ['744000146674569', '744000146681959']);
  assert.equal(jp.compare(ctx, ctx.posting).verdict, 'same');
  const found = await jp.find(ctx, { fetch: mockFetch({}) });
  assert.equal(found.verdict, 'same');
  // The board's own data under the new ID is the same job; a third ID on the board is another one.
  assert.equal(jp.compare(ctx, { ...ctx.posting, url: NEW, jobIds: ['744000146681959'] }).verdict, 'same');
  const other = {
    ...ctx.posting,
    title: 'M&A Analyst (2027)',
    url: NEW.replace('681959', '699999'),
    jobIds: ['744000146699999'],
  };
  assert.equal(jp.compare(ctx, other).verdict, 'different');
});

test('trail: a law firm’s programme page before its graduate portal’s sign-in is likely the job', async () => {
  const now = Date.parse('2026-10-02T10:00:00Z');
  const PROGRAMME = 'https://www.pinsentmasons.com/careers/early-talent/england/vacation-placement';
  const PORTAL = 'https://pinsentmasons.ambertrack.co.uk/graduates2027/CandidateLogin.aspx';
  const ctx = jp.applicationContext(
    parseHTML('<html><head><title></title></head><body></body></html>').document,
    PORTAL,
  );
  assert.equal(ctx.company, 'Pinsentmasons');
  ctx.trail = [{ url: PROGRAMME, title: 'Vacation placements in England | Pinsent Masons', at: now - 2 * 6e4 }];
  const page =
    '<html><head><title>Vacation placements in England | Pinsent Masons</title></head><body><main><h1>Vacation placements</h1>' +
    '<h2>About the scheme</h2><p>' +
    'Spend two weeks with our lawyers in one of our English offices, working on live matters and meeting partners and trainees. '.repeat(
      3,
    ) +
    '</p><h2>What we look for</h2><p>' +
    'Curious, commercially aware students with strong academics who communicate clearly and enjoy solving problems in a team. '.repeat(
      2,
    ) +
    '</p><h2>How to apply</h2><p>Applications open in October and close in January; apply online through our graduate portal.</p></main></body></html>';
  const found = await jp.find(ctx, { now, fetch: mockFetch({ [PROGRAMME]: page }) });
  assert.deepEqual([found.verdict, found.source], ['likely', PROGRAMME]);
  assert.ok(found.reasons.includes('the job page you opened before this one in this tab'));
});

/* ------------------------------------------- SuccessFactors classic career sites (portalcareer) */

// Moody's on career8.successfactors.com: the job as Trackr links to it (tracking tags and a session's _s.crb), the
// application after Apply and signing in (the session token alone), the job page built from the form's requisition and
// tenant, and Trackr's own link.
const SF_CRB = '_s.crb=Ivkrj5Brox8p4iWEFY0bBxDJ%252bUPoD%252bRKBcR8mh%252bgkdE%253d';
const SF_JOB = `https://career8.successfactors.com/portalcareer?jobId=14588&company=MoodysProd&utm_source=Trackr&utm_medium=tracker&utm_campaign=UK_Tech_2027&career_ns=job_listing&career_os=job_listing&navBarLevel=JOB_SEARCH&career_job_req_id=14588&${SF_CRB}`;
const SF_APPLY = `https://career8.successfactors.com/portalcareer?${SF_CRB}`;
const SF_PAGE =
  'https://career8.successfactors.com/portalcareer?career_ns=job_listing&company=MoodysProd&career_job_req_id=14588';
const SF_TRACKR =
  'https://career8.successfactors.com/sfcareer/jobreqcareer?jobId=14588&company=MoodysProd&utm_source=Trackr&utm_medium=tracker&utm_campaign=UK_Tech_2027';
const SF_TAB = 'Career Opportunities: Software Engineering Summer Intern (14588)';
/** The Moody's job page as another job: another requisition, title or employer. */
const sfJobAs = ({ id = '14588', title = 'Software Engineering Summer Intern', tenant = 'MoodysProd', name } = {}) => {
  const page = html('successfactors-portalcareer-job.html')
    .replace(/14588/g, id)
    .replace(/Software Engineering Summer Intern/g, title)
    .replace(/MoodysProd/g, tenant);
  return name ? page.replace(/Moody['’]s/g, name) : page;
};
/** An application step at the session address: the sign-in page with some of its HTML replaced. */
const sfStep = (...edits) =>
  jp.applicationContext(
    parseHTML(edits.reduce((s, [re, to]) => s.replace(re, to), html('successfactors-portalcareer-signin.html')))
      .document,
    SF_APPLY,
  );
const NO_FIELDS = [/<input type="hidden" id="(career_job_req_id|career_company|company)"[^>]*>/g, ''];

test('SuccessFactors classic: job pages, sign-in steps and the session-only application address', () => {
  const at = (url) => {
    const a = jp.ats(url);
    return [a.name, a.company, a.jobId, a.stage];
  };
  assert.deepEqual(at(SF_JOB), ['successfactors', 'MoodysProd', '14588', 'description']);
  assert.deepEqual(at(SF_TRACKR), ['successfactors', 'MoodysProd', '14588', 'description']);
  assert.deepEqual(at(SF_PAGE), ['successfactors', 'MoodysProd', '14588', 'description']);
  assert.deepEqual(at('https://career41.sapsf.com/career?career_ns=job_listing&company=acmeP&career_job_req_id=4321'), [
    'successfactors',
    'acmeP',
    '4321',
    'description',
  ]);
  // After Apply: the session token alone (tracking tags or the tenant may come along) — an application whose job
  // only the page names.
  assert.deepEqual(at(SF_APPLY), ['successfactors', null, null, 'application']);
  assert.deepEqual(at(`https://career8.successfactors.com/career?company=MoodysProd&${SF_CRB}&utm_source=Trackr`), [
    'successfactors',
    'MoodysProd',
    null,
    'application',
  ]);
  // Signing in for a job (the sign-in page's own links).
  const register = `https://career8.successfactors.com/portalcareer?company=MoodysProd&site=&lang=en_US&requestParams=6xLh&login_ns=register&career_ns=job%5fsave&career_os=job%5flisting&career_job_req_id=14588&navBarLevel=JOB%5fSEARCH&${SF_CRB}`;
  assert.deepEqual(at(register), ['successfactors', 'MoodysProd', '14588', 'application']);
  // The site's search page (a requisition without career_ns shows it), job list and sign-in: no job.
  const search = 'https://career8.successfactors.com/career?company=MoodysProd&career_job_req_id=14588';
  assert.equal(jp.ats(search).stage, 'unknown');
  assert.deepEqual(
    at(
      'https://career8.successfactors.com/career?company=MoodysProd&career_ns=job_listing_summary&navBarLevel=JOB_SEARCH',
    ),
    ['successfactors', 'MoodysProd', null, 'unknown'],
  );
  assert.equal(
    jp.ats(
      'https://career8.successfactors.com/career?career_company=MoodysProd&lang=en_US&company=MoodysProd&site=&loginFlowRequired=true',
    ).stage,
    'unknown',
  );
  assert.equal(
    jp.ats(`https://career8.successfactors.com/portalcareer?company=MoodysProd&navBarLevel=JOB%5fSEARCH&${SF_CRB}`)
      .stage,
    'unknown',
  );
  // Tracking tags and the session token are no job IDs; the job page behind each step.
  assert.deepEqual(jp.urlJobIds(SF_JOB), ['14588']);
  assert.deepEqual(jp.urlJobIds(SF_APPLY), []);
  const first = (url) => (jp.descriptionUrls(url)[0] || {}).url;
  assert.equal(first(register), SF_PAGE);
  assert.equal(
    first(search),
    'https://career8.successfactors.com/career?career_ns=job_listing&company=MoodysProd&career_job_req_id=14588',
  );
  assert.equal(first(SF_APPLY), undefined);
  assert.equal(first(SF_JOB), undefined);
});

test('SuccessFactors classic: the job page’s description, title, company, place and requisition', () => {
  const p = jp.fromHtml(html('successfactors-portalcareer-job.html'), SF_JOB);
  assert.deepEqual(
    [p.title, p.company, p.location, p.jobIds, p.datePosted, p.ats, p.source],
    [
      'Software Engineering Summer Intern',
      "Moody's",
      'Edinburgh - 7 Exchange Crescent',
      ['14588'],
      '2026-10-02',
      'successfactors',
      'page',
    ],
  );
  assert.match(p.description, /^At Moody's, we unite/);
  assert.match(p.description, /Responsibilities\n\nDevelop and enhance fund finance API solutions/);
  assert.match(p.description, /• Currently pursuing a degree in Computer Science or related field/);
  assert.ok(!/\bApply\b|Save Job|Requisition ID|Email this job|Loading|careerPageInfo/.test(p.description));
  assert.ok(words(p.description) > 300, String(words(p.description)));
  assert.equal(jp.fromHtml(html('successfactors-portalcareer-job.html'), SF_TRACKR).title, p.title);
  const ctx = jp.applicationContext(doc('successfactors-portalcareer-job.html'), SF_JOB);
  assert.deepEqual(
    [ctx.title, ctx.company, ctx.location, ctx.jobIds],
    ['Software Engineering Summer Intern', "Moody's", 'Edinburgh - 7 Exchange Crescent', ['14588']],
  );
  assert.equal(ctx.posting.description, p.description);

  // ExxonMobil's heading keeps the default label; without the print button, the heading less its label is the title.
  // HSBC's print button lists more fields: the place is the one in brackets.
  const plain = html('successfactors-portalcareer-job.html')
    .replace("<h1>Let's begin! ", '<h1>Career Opportunities: ')
    .replace(/<div class="print_button_div[\s\S]*?<\/div>/, '');
  assert.equal(jp.fromHtml(plain, SF_JOB).title, 'Software Engineering Summer Intern');
  const hsbc = html('successfactors-portalcareer-job.html').replace(
    /%28Edinburgh%20%2d%207%20Exchange%20Crescent%29/,
    '%3cb%3eHang%20Seng%20Bank%20Limited%3c%2fb%3e%26nbsp%3b%2d%26nbsp%3b%3cb%3eOther%20ASP%20Hang%20Sang%20Index%20%28Retained%29%3c%2fb%3e%26nbsp%3b%2d%26nbsp%3b%28KLN,%20113%20Argyle%20Street%29%26nbsp%3b%2d%26nbsp%3b%3cb%3eAsset%20and%20Wealth%20Management%3c%2fb%3e',
  );
  assert.equal(jp.fromHtml(hsbc, SF_JOB).location, 'KLN, 113 Argyle Street');
  // An employer named only by its tenant ID ("exxonmobilP") in the page's own spelling.
  const exxon = sfJobAs({ id: '108225', title: 'Engineering Graduate', tenant: 'exxonmobilP', name: 'ExxonMobil' });
  const EXXON =
    'https://career4.successfactors.com/career?career_ns=job_listing&company=exxonmobilP&career_job_req_id=108225';
  assert.deepEqual([jp.fromHtml(exxon, EXXON).company, jp.fromHtml(exxon, EXXON).jobIds], ['ExxonMobil', ['108225']]);

  // A closed job (Pictet's tenant): "This job cannot be viewed at the moment…" is no posting, and the page is gone.
  const PICTET =
    'https://career012.successfactors.eu/career?career_ns=job_listing&company=banquepict&navBarLevel=JOB_SEARCH&rcm_site_locale=en_GB&career_job_req_id=123676&utm_source=Trackr&utm_medium=tracker&utm_campaign=UK_Finance_2027';
  const closed =
    '<html><head><title> </title></head><body class="careerSite"><form id="careerform" name="careerform" action="/career?_s.crb=UbQU5MCd" method="POST">' +
    '<input type="hidden" id="career_company" name="career_company" value="banquepict"><input type="hidden" id="career_job_req_id" name="career_job_req_id" value="123676">' +
    '<div id="page"><div id="page_content"><div id="jobAppPageTitle" tabindex="0" role="region" aria-label=""><h1 id="candidateProfileTitle"></h1><table><tr><td>' +
    'This job cannot be viewed at the moment. It has either been deleted or is no longer available for application. For more job opportunities, please click ' +
    '<a href="/portalcareer?company=banquepict&navBarLevel=JOB%5fSEARCH&_s.crb=UbQU5MCd" title="Job Search Page">here</a>.</td></tr></table></div></div></div>' +
    '<input type="hidden" id="company" name="company" value="banquepict"></form></body></html>';
  assert.equal(jp.fromHtml(closed, PICTET), null);
  const gone = jp.applicationContext(parseHTML(closed).document, PICTET);
  assert.deepEqual([gone.gone, gone.posting, gone.links], [true, null, []]);
});

test('SuccessFactors classic: the session-only application step names its job in the form, and that job is found', async () => {
  const now = Date.parse('2026-10-03T18:00:00Z');
  const ctx = jp.applicationContext(doc('successfactors-portalcareer-signin.html'), SF_APPLY);
  assert.deepEqual(
    [ctx.ats.name, ctx.ats.company, ctx.ats.jobId, ctx.ats.stage],
    ['successfactors', 'MoodysProd', '14588', 'application'],
  );
  // "Let's begin! Sign in to apply at Moody's" is the step's heading, not the job's title; it does name the employer.
  assert.deepEqual([ctx.title, ctx.company, ctx.jobIds, ctx.posting], ['', "Moody's", ['14588'], null]);
  const list = jp.candidates(ctx, now);
  assert.deepEqual([list[0].url, list[0].reason, list[0].structural], [SF_PAGE, 'the SuccessFactors job page', true]);
  // ("Forgot your password?" and "Create your account" are sign-in steps for the same job, not its page.)
  assert.ok(!list.some((c) => /login_ns/.test(c.url)), list.map((c) => c.url).join(' '));
  const found = await jp.find(ctx, {
    now,
    fetch: mockFetch({ [SF_PAGE]: html('successfactors-portalcareer-job.html') }),
  });
  assert.deepEqual(
    [found.verdict, found.source, found.posting.title, found.posting.company, found.posting.location],
    ['same', SF_PAGE, 'Software Engineering Summer Intern', "Moody's", 'Edinburgh - 7 Exchange Crescent'],
  );
  assert.match(found.reasons[0], /same job ID 14588/);

  // The application itself (after signing in or creating an account), at the same address: its heading names the job.
  const form = sfStep(
    [/<title>[^<]*<\/title>/, `<title>${SF_TAB}</title>`],
    [/<h1>[^<]*<\/h1>/, "<h1>Let's begin! Software Engineering Summer Intern (14588)</h1>"],
  );
  assert.deepEqual(
    [form.title, form.ats.jobId, form.jobIds],
    ['Software Engineering Summer Intern', '14588', ['14588']],
  );
  assert.equal(jp.compare(form, found.posting).verdict, 'same');
  // Another requisition is another job, even with the same title.
  const other = jp.fromHtml(sfJobAs({ id: '15437' }), SF_PAGE.replace('14588', '15437'));
  assert.equal(jp.compare(form, other).verdict, 'different');
  assert.equal(jp.compare(ctx, other).verdict, 'different');
  // Each employer numbers its own requisitions: the same number at another tenant is another employer's job.
  const exxon = jp.fromHtml(
    sfJobAs({ title: 'Engineering Graduate', tenant: 'exxonmobilP', name: 'ExxonMobil' }),
    'https://career4.successfactors.com/career?career_ns=job_listing&company=exxonmobilP&career_job_req_id=14588',
  );
  const cmp = jp.compare(ctx, exxon);
  assert.deepEqual(
    [cmp.verdict, cmp.reasons[0]],
    ['different', 'another employer’s requisition 14588 (exxonmobilP, not MoodysProd)'],
  );
});

test('SuccessFactors classic: without the form’s fields, this tab’s job page (Trackr’s link) is the job; other jobs and employers never are', async () => {
  const now = Date.parse('2026-10-03T18:00:00Z');
  const job = html('successfactors-portalcareer-job.html');
  const trail = [{ url: SF_JOB, title: SF_TAB, at: now - 3 * 6e4 }];
  // The requisition in the tab's title, the job page in the trail: the same requisition.
  const titled = sfStep(NO_FIELDS, [/<title>[^<]*<\/title>/, `<title>${SF_TAB}</title>`]);
  assert.deepEqual(
    [titled.ats.company, titled.ats.jobId, titled.title],
    [null, '14588', 'Software Engineering Summer Intern'],
  );
  titled.trail = trail;
  const viaTrail = await jp.find(titled, { now, fetch: mockFetch({ [SF_JOB]: job }) });
  assert.deepEqual([viaTrail.verdict, viaTrail.source], ['same', SF_JOB]);
  assert.ok(viaTrail.reasons.includes('you opened this page before this one in this tab'), viaTrail.reasons.join('; '));

  // Nothing on the page but the employer: the job page this tab showed just before is likely the job.
  const bare = sfStep(NO_FIELDS);
  assert.deepEqual([bare.ats.jobId, bare.title, bare.company], [null, '', "Moody's"]);
  const likely = await jp.find({ ...bare, trail }, { now, fetch: mockFetch({ [SF_JOB]: job }) });
  assert.deepEqual([likely.verdict, likely.source], ['likely', SF_JOB]);
  // …but not another employer's job on the same servers.
  const EXXON = `https://career4.successfactors.com/portalcareer?jobId=108225&company=exxonmobilP&career_ns=job_listing&career_job_req_id=108225&${SF_CRB}`;
  const exxon = sfJobAs({ id: '108225', title: 'Engineering Graduate', tenant: 'exxonmobilP', name: 'ExxonMobil' });
  const elsewhere = await jp.find(
    {
      ...bare,
      trail: [{ url: EXXON, title: 'Career Opportunities: Engineering Graduate (108225)', at: now - 2 * 6e4 }],
    },
    { now, fetch: mockFetch({ [EXXON]: exxon }) },
  );
  assert.ok(!['same', 'likely'].includes(elsewhere.verdict), elsewhere.verdict);

  // The form names this job; the tab's last job page is another requisition, and this job's own page doesn't answer:
  // nothing is accepted.
  const OTHER = SF_JOB.replace(/14588/g, '15437');
  const ctx = jp.applicationContext(doc('successfactors-portalcareer-signin.html'), SF_APPLY);
  ctx.trail = [{ url: OTHER, title: 'Career Opportunities: AVP-Business Analysis (15437)', at: now - 2 * 6e4 }];
  const wrong = await jp.find(ctx, {
    now,
    fetch: mockFetch({ [OTHER]: sfJobAs({ id: '15437', title: 'AVP-Business Analysis' }) }),
  });
  assert.deepEqual([wrong.posting, wrong.verdict], [null, 'different']);
  assert.match(wrong.reasons[0], /different job ID \(14588 vs 15437\)/);
});

test('SuccessFactors classic: Trackr’s tags and the session token don’t hide the job, and Trackr’s list names it', () => {
  const ctx = jp.applicationContext(doc('successfactors-portalcareer-signin.html'), SF_APPLY);
  ctx.trail = [
    { url: SF_JOB, title: SF_TAB, at: 1 },
    { url: 'https://app.the-trackr.com/uk-tech/summer-internships', title: 'UK Tech - Trackr', at: 0 },
  ];
  const hint = jp.trackrHint(ctx);
  assert.deepEqual([hint.region, hint.industry, hint.season, hint.type], ['UK', 'Tech', '2027', 'summer-internships']);
  const programme = (url, name) => ({
    url,
    name,
    company: { name: "Moody's", description: 'Credit ratings, research and risk analysis.' },
    region: 'UK',
    industry: 'Tech',
    type: 'summer-internships',
    season: '2027',
    closingDate: '2026-10-16T00:00:00.000Z',
    locations: ['Edinburgh'],
  });
  const list = {
    programmes: [
      programme(SF_TRACKR.replace('14588', '15000'), '2027 Ratings Technology Summer Intern'),
      programme(SF_TRACKR, '2027 Software Engineering Summer Intern'),
    ],
  };
  const found = jp.trackrProgramme(ctx, list, hint);
  assert.deepEqual(
    [found.company, found.programme, found.deadline, found.url],
    ["Moody's", '2027 Software Engineering Summer Intern', '2026-10-16', SF_TRACKR],
  );
  // (The session address alone names no job on Trackr's list.)
  assert.equal(jp.trackrProgramme({ url: SF_APPLY, trail: [] }, list, { ...hint, links: [] }), null);
  // The user's address (tags, a session token, jobId= and career_job_req_id=) and the clean job page are one job.
  const page = jp.fromHtml(html('successfactors-portalcareer-job.html'), SF_PAGE);
  const onJob = jp.applicationContext(doc('successfactors-portalcareer-job.html'), SF_JOB);
  assert.equal(jp.compare(onJob, page).verdict, 'same');
});

test('Meta Careers: the application names its job only in its address, and its self-ID notice is not the advert', async () => {
  const APPLY = 'https://www.metacareers.com/profile/create_application/2288012098648243/';
  const JOB = 'https://www.metacareers.com/profile/job_details/2288012098648243/';
  const TITLE = 'Research Scientist Intern, Audio, Machine Learning and Computer Vision (PhD)';
  assert.deepEqual(jp.ats(APPLY), { name: 'meta', company: 'meta', jobId: '2288012098648243', stage: 'application' });
  for (const url of [
    JOB,
    'https://www.metacareers.com/jobs/2288012098648243/',
    'https://www.metacareers.com/v2/jobs/2288012098648243/',
    'https://www.facebook.com/careers/v2/jobs/2288012098648243/',
  ])
    assert.deepEqual([jp.ats(url).stage, jp.ats(url).jobId], ['description', '2288012098648243'], url);
  const resume = jp.ats('https://www.metacareers.com/resume/?req=a1KiE0000003dxhUAA');
  assert.deepEqual([resume.stage, resume.jobId], ['application', 'a1KiE0000003dxhUAA']);
  assert.deepEqual([jp.ats('https://www.metacareers.com/jobsearch/?q=intern').stage], ['unknown']);
  assert.deepEqual(
    jp.descriptionUrls(APPLY).map((t) => t.url),
    [JOB],
  );

  // "View job details" is a button, and the longest text on the form is the gender self-identification notice.
  const form = parseHTML(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'metacareers.html'), 'utf8')).document;
  const ctx = jp.applicationContext(form, APPLY);
  assert.deepEqual([ctx.title, ctx.company, ctx.jobIds, ctx.posting], [TITLE, 'Meta', ['2288012098648243'], null]);
  assert.deepEqual(
    jp.candidates(ctx).map((c) => c.url),
    [JOB],
  );
  const found = await jp.find(ctx, { fetch: mockFetch({ [JOB]: html('metacareers-job.html') }) });
  assert.deepEqual(
    [found.verdict, found.source, found.posting.title, found.posting.company, found.posting.location],
    ['same', JOB, TITLE, 'Meta', 'Cambridge, GB'],
  );
  assert.match(found.reasons[0], /same job ID 2288012098648243/);
  assert.ok(found.posting.description.startsWith('The Meta Reality Labs Research Team'), found.posting.description);
});

test('trail: a tab title that only names the site ("Acme Careers") costs a job page nothing', () => {
  const now = Date.parse('2026-10-23T10:00:00Z');
  const url = 'https://careers.acme.com/application';
  const ctx = { url, ats: jp.ats(url), title: 'Quantitative Research Intern', company: '', jobIds: [], links: [] };
  const JOB = 'https://careers.acme.com/job/12345678';
  const weight = (title) => jp.candidates({ ...ctx, trail: [{ url: JOB, title, at: now - 2 * 6e4 }] }, now)[0].weight;
  assert.equal(weight('Acme Careers'), weight(''));
  assert.ok(
    weight('Acme Careers') > weight('Facilities Coordinator'),
    'a title naming another job still counts against it',
  );
});

/* ---------------------------- company-run career sites (the live survey of Trackr's programmes, October 2026) */

test('Talentsoft (Crédit Agricole CIB): a page inside ASP.NET’s form, a title with dashes, its ID before .aspx', () => {
  const URL0 = 'https://jobs.ca-cib.com/job/job-2027-summer-internship-distribution-asset-rotation-_116695.aspx';
  const TITLE = '2027 Summer Internship - Distribution & Asset Rotation';
  const ctx = jp.applicationContext(doc('talentsoft-offer.html'), URL0);
  assert.deepEqual([ctx.title, ctx.company, ctx.jobIds], [TITLE, 'Crédit Agricole CIB', ['116695']]);
  const p = jp.fromHtml(html('talentsoft-offer.html'), URL0);
  assert.deepEqual([p.title, p.company, p.jobIds], [TITLE, 'Crédit Agricole CIB', ['116695']]);
  assert.match(p.description, /Our Summer 2027 Internship offers a unique opportunity/);
});

test('Google Careers: /jobs/results/{id} is one job, not search results, and its apply step is an application', () => {
  const JOB =
    'https://www.google.com/about/careers/applications/jobs/results/99770582270124742-strategy-and-operations-mba-intern-2027';
  assert.deepEqual(jp.ats(JOB), {
    name: 'google',
    company: 'google',
    jobId: '99770582270124742',
    stage: 'description',
  });
  const apply =
    'https://www.google.com/about/careers/applications/jobs/results/apply?jobId=CiUAL2Fck&loc=GB&title=Strategy';
  assert.equal(jp.ats(apply).stage, 'application');
  const p = jp.fromHtml(html('google-careers.html'), JOB);
  assert.deepEqual(
    [p.title, p.company, p.jobIds],
    ['Strategy and Operations MBA Intern, 2027', 'Google', ['99770582270124742']],
  );
  assert.match(p.description, /Minimum qualifications/);
  // Apply goes through a Google sign-in: the job page this tab showed is no search engine's page.
  const now = Date.parse('2026-10-23T10:00:00Z');
  const signin = `https://accounts.google.com/v3/signin/identifier?continue=${encodeURIComponent(apply)}`;
  const ctx = { url: signin, ats: jp.ats(signin), title: '', company: '', jobIds: [], links: [] };
  const trail = [{ url: JOB, title: 'Strategy and Operations MBA Intern, 2027 — Google Careers', at: now - 6e4 }];
  assert.deepEqual(
    jp.candidates({ ...ctx, trail }, now).map((c) => c.url),
    [JOB],
  );
});

test('one job shown from a search is a job page (TikTok, Brassring); a sign-in’s redirect_path names the job', () => {
  const now = Date.parse('2026-10-23T10:00:00Z');
  const tiktok = 'https://lifeattiktok.com/search/7674944387893791029?spread=Trackr';
  const ubs =
    'https://jobs.ubs.com/TGnewUI/Search/home/HomeWithPreLoad?partnerid=25008&siteid=5131&PageType=JobDetails&jobid=349384';
  const list = 'https://jobs.ubs.com/TGnewUI/Search/home/HomeWithPreLoad?partnerid=25008&siteid=5131';
  const url = 'https://careers.example.com/apply';
  const trail = [tiktok, ubs, list].map((u, i) => ({ url: u, title: '', at: now - (i + 1) * 6e4 }));
  const ctx = { url, ats: jp.ats(url), title: '', company: '', jobIds: [], links: [], trail };
  assert.deepEqual(
    jp.candidates(ctx, now).map((c) => c.url),
    [tiktok, ubs],
  );
  const signin = 'https://jobs.bytedance.com/en/login?redirect_path=%2Fposition%2F7686394581777631541%2Fdetail';
  assert.deepEqual(
    jp.candidates({ url: signin, ats: jp.ats(signin), jobIds: [], links: [] }).map((c) => c.url),
    ['https://jobs.bytedance.com/position/7686394581777631541/detail'],
  );
});

test('adverts read whole: Word-pasted paragraphs (GTI), bracketed headings (Factorial), the tab’s title (Avature)', () => {
  const gti = jp.fromHtml(
    html('gti-vacancy.html'),
    'https://rbccmgraduates.gtisolutions.co.uk/2027-summer-analyst---quantitative-analyst/407/viewdetails',
  );
  assert.equal(gti.title, '2027 Summer Analyst - Quantitative Analyst');
  assert.ok(words(gti.description) > 500, String(words(gti.description)));
  const fide = jp.fromHtml(
    html('factorial-posting.html'),
    'https://fidepartners.factorial.com/job_posting/associate-consultant-intern-london-office-off-cycle-internship-full-time-6-months-25734',
  );
  assert.equal(fide.title, 'Associate Consultant Intern (London Office) Off-cycle internship (Full-time 6 months)');
  assert.match(fide.description, /^\[Brief intro to Fide Partners\]/);
  assert.ok(words(fide.description) > 600, String(words(fide.description)));
  const bbg = jp.fromHtml(
    html('avature-bloomberg.html'),
    'https://bloomberg.avature.net/careers/JobDetail/Accounting-Analyst-International-Controllers-Group/45808',
  );
  assert.deepEqual([bbg.title, bbg.company], ['Accounting Analyst - International Controllers Group', 'Bloomberg']);
  // Jibe's placeholder region (AMD) and Workday's legal-entity code (Accenture) are no part of a place or a firm.
  const ld = (o) =>
    `<html><head><title>x</title><script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', description: 'Build compilers and tools for our GPUs, with a team of engineers. '.repeat(8), ...o })}</script></head><body></body></html>`;
  const amd = jp.fromHtml(
    ld({
      title: 'Summer 2027 Software Engineer Intern',
      jobLocation: {
        address: { addressLocality: 'Penicuik', addressRegion: 'UNAVAILABLE', addressCountry: 'United Kingdom' },
      },
    }),
    'https://careers.amd.com/careers-home/jobs/93127',
  );
  assert.equal(amd.location, 'Penicuik, United Kingdom');
  const acn = jp.fromHtml(
    ld({ title: 'AI Engineer', hiringOrganization: { name: '3003 Accenture (UK) Limited Company' } }),
    'https://accenture.wd103.myworkdayjobs.com/AccentureCareers/job/London/AI-Engineer_R00317213',
  );
  assert.equal(acn.company, 'Accenture (UK) Limited Company');
});

test('a tab title’s date or duration is no firm: "INTERNSHIP – CAPITAL – LONDON – JANUARY 2027", "… – 2027 Start"', () => {
  const page = (title) =>
    parseHTML(`<html><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`).document;
  for (const title of [
    'INTERNSHIP – CAPITAL – LONDON – JANUARY 2027',
    'Data Analyst Intern (TikTok-LIVE) - 2027 Start',
  ])
    assert.equal(jp.applicationContext(page(title), 'https://careers.example.com/jobs/1234567').company, '', title);
});

test('an application step’s own text is no job: Dayforce’s privacy notice; the job page before it is asked first', async () => {
  const APPLY = 'https://jobs.dayforcehcm.com/en-US/stonefleming/CANDIDATEPORTAL/jobs/911/apply?flowSelection=true';
  const JOB = 'https://jobs.dayforcehcm.com/en-US/stonefleming/CANDIDATEPORTAL/jobs/911';
  const TITLE = '2027 Corient UK Wealth Management Summer Intern Programme';
  const ctx = jp.applicationContext(doc('dayforce-apply.html'), APPLY);
  assert.equal(ctx.posting, null);
  assert.equal(jp.fromHtml(html('dayforce-apply.html'), APPLY), null);
  const now = Date.now();
  const routes = { [JOB]: html('dayforce-job.html'), [`${JOB}?flowSelection=true`]: html('dayforce-job.html') };
  const found = await jp.find(
    { ...ctx, trail: [{ url: JOB, title: TITLE, at: now - 6e4 }] },
    { fetch: mockFetch(routes), now },
  );
  assert.equal(found.posting.title, TITLE);
  assert.ok(['same', 'likely'].includes(found.verdict), found.verdict);
  // Advert-like text on a step ("The selection process (all roles)" at Bending Spoons) waits for the job's own
  // page, and is only 'likely' when that page doesn't answer.
  const advert = jp.fromHtml(html('talentsoft-offer.html'), 'https://jobs.ca-cib.com/job/x_116695.aspx').description;
  const step = {
    ...ctx,
    posting: { source: 'page-data', title: 'The selection process', description: advert, confidence: 0.7, jobIds: [] },
  };
  const log = [];
  const r = await jp.find(step, { fetch: mockFetch({}, log), now });
  assert.ok(log.length > 0, 'the job’s page was asked first');
  assert.deepEqual([r.verdict, r.reasons[1]], ['likely', 'the job’s own page didn’t confirm it']);
});

test('Dayforce’s application step on its own: the job’s page is asked, and its advert read from the page’s data', async () => {
  const JOB = 'https://jobs.dayforcehcm.com/en-US/stonefleming/CANDIDATEPORTAL/jobs/911';
  const APPLY = `${JOB}/apply/manualApplication?applicationSource=Manual`;
  assert.deepEqual(jp.ats(APPLY), { name: 'dayforce', company: 'stonefleming', jobId: '911', stage: 'application' });
  // Opened straight from Trackr: no job page in the tab before it, and a step that calls itself "Manual Application".
  const step = '<title>Manual Application | Dayforce Jobs</title><h1>Manual Application</h1><form><input></form>';
  const ctx = jp.applicationContext(parseHTML(`<!doctype html><html><body>${step}</body></html>`).document, APPLY);
  assert.deepEqual([ctx.title, ctx.company], ['', '']);
  const routes = { [`${JOB}?applicationSource=Manual`]: html('dayforce-data.html') };
  const found = await jp.find(ctx, { fetch: mockFetch(routes) });
  assert.deepEqual(
    [found.verdict, found.posting.title, found.posting.location],
    ['same', '2027 Corient UK Wealth Management Summer Intern Programme', 'London, UK'],
  );
  assert.match(found.posting.description, /Support Wealth Advisors/);
  assert.doesNotMatch(found.posting.description, /privacy notice/i);
  assert.notEqual(found.posting.company, 'Stonefleming');
});

test('an insight week told and applied for in one form (G-Research on HubSpot): the page’s own words, no question', async () => {
  const URL_ = 'https://share-eu1.hsforms.com/1zMPdeUlqRmmsRkIiUE4NjA2b8apt';
  const ctx = jp.applicationContext(doc('hubspot-event.html'), URL_);
  assert.equal(ctx.title, 'Spring into Quant Finance 2027');
  assert.match(ctx.posting.description, /interactive workshops[\s\S]+Eligibility[\s\S]+graduate in 2028/);
  assert.doesNotMatch(ctx.posting.description, /First Name|Expected Graduation Date/);
  const found = await jp.find(ctx, { fetch: mockFetch({}) });
  assert.deepEqual([found.verdict, found.source], ['likely', URL_]);
  assert.equal(jp.completeness(found.posting.description), 'thin');
});

test('an employer’s own form for a Lever job: Lever is asked for the job (Veeva)', () => {
  const FORM = 'https://careers.veeva.com/gv-form/?id=ae310551-4c21-4c6e-aec5-05da7e29c0e0&lever-source=Trackr';
  assert.deepEqual(jp.ats(FORM), {
    name: 'lever',
    company: 'veeva',
    jobId: 'ae310551-4c21-4c6e-aec5-05da7e29c0e0',
    stage: 'application',
  });
  assert.equal(
    jp.apiRequests(FORM)[0].url,
    'https://api.lever.co/v0/postings/veeva/ae310551-4c21-4c6e-aec5-05da7e29c0e0',
  );
});

test('Cornerstone OnDemand (Eurazeo): the tenant names the firm, the requisition the job, and its application step', () => {
  const JOB = 'https://eurazeo.csod.com/ux/ats/careersite/1/home/requisition/202?c=eurazeo';
  const APPLY =
    'https://eurazeo.csod.com/ux/ats/careersite/1/requisition/202/application?c=eurazeo&source=Trackr&jobboardid=0#1';
  assert.deepEqual(jp.ats(APPLY), { name: 'cornerstone', company: 'eurazeo', jobId: '202', stage: 'application' });
  assert.deepEqual(
    jp.descriptionUrls(APPLY).map((t) => t.url),
    [JOB],
  );
  const ctx = jp.applicationContext(doc('cornerstone-requisition.html'), JOB);
  assert.deepEqual(
    [ctx.title, ctx.company, ctx.jobIds],
    ['INTERNSHIP – CAPITAL – LONDON – JANUARY 2027', 'Eurazeo', ['202']],
  );
});

test('an application page’s own “Back to job description” link wins over the text on the page (Bending Spoons)', async () => {
  const JOB = 'https://jobs.bendingspoons.com/positions/6a7c11c253e80da9f6c76ffc';
  const APPLY = `${JOB}/apply?source=Trackr`;
  const advert = jp.fromHtml(html('talentsoft-offer.html'), 'https://jobs.ca-cib.com/job/x_116695.aspx').description;
  const ctx = {
    url: APPLY,
    ats: jp.ats(APPLY),
    title: 'The selection process (all roles)',
    company: '',
    jobIds: [],
    links: [{ url: JOB, text: 'Back to job description' }],
    posting: {
      source: 'page-data',
      title: 'The selection process (all roles)',
      description: advert,
      confidence: 0.7,
      jobIds: [],
    },
  };
  const found = await jp.find(ctx, { fetch: mockFetch({ [JOB]: html('dayforce-job.html') }) });
  assert.deepEqual(
    [found.verdict, found.source, found.posting.title],
    ['likely', JOB, '2027 Corient UK Wealth Management Summer Intern Programme'],
  );
});

test('Atlassian: the job’s h1 under twenty-two menu headings; on iCIMS the job is in the frame, not the pitch around it', async () => {
  const details = jp.fromHtml(
    html('atlassian-details.html'),
    'https://www.atlassian.com/company/careers/details/26266',
  );
  assert.equal(details.title, 'Software Engineer Intern, 2027 Summer U.S.');
  const B = 'https://careers-americas.icims.com/jobs/26266/software-engineer-intern%2c-2027-summer-u.s.';
  const ctx = jp.applicationContext(doc('icims-atlassian-login.html'), `${B}/login`);
  assert.deepEqual(
    [ctx.title, ctx.company, ctx.posting],
    ['Software Engineer Intern, 2027 Summer U.s.', 'Atlassian', null],
  );
  assert.equal(jp.fromHtml(html('icims-atlassian-job.html'), `${B}/job`), null);
  const routes = {
    [`${B}/job`]: html('icims-atlassian-job.html'),
    [`${B}/job?in_iframe=1`]: html('icims-atlassian-frame.html'),
  };
  const found = await jp.find(ctx, { fetch: mockFetch(routes) });
  assert.deepEqual(
    [found.verdict, found.source, found.posting.title],
    ['same', `${B}/job?in_iframe=1`, 'Software Engineer Intern, 2027 Summer U.S.'],
  );
});

test('TikTok’s pre-wrapped sections; no bot check, closed job or stray "|" read as a job (Gradcracker, Yello, Bending Spoons)', () => {
  const tiktok = jp.fromHtml(
    html('tiktok-search-job.html'),
    'https://lifeattiktok.com/search/7674944387893791029?spread=Trackr',
  );
  assert.equal(tiktok.title, 'Data Analyst Intern (TikTok-LIVE) - 2027 Start');
  assert.match(tiktok.description, /Key Responsibilities/);
  const page = (title, body) => `<html><head><title>${title}</title></head><body><main>${body}</main></body></html>`;
  const blocked = page(
    'Attention Required! | Cloudflare',
    `<h1>Sorry, you have been blocked</h1><h2>You are unable to access gradcracker.com</h2><p>${'This website is using a security service to protect itself from online attacks. The action you just performed triggered the security solution. '.repeat(4)}</p>`,
  );
  const job = 'https://www.gradcracker.com/hub/1210/rendel/graduate-job/86284/graduate-civil-engineer';
  assert.equal(jp.fromHtml(blocked, job), null);
  assert.equal(jp.applicationContext(parseHTML(blocked).document, job).company, '');
  const yello = 'https://smbc.recsolu.com/jobs/OA7gYDTR5Q2cIoCF-4A2Wg';
  assert.equal(
    jp.applicationContext(
      parseHTML(page('Job Unavailable Yello Enterprise', '<h1>Job Unavailable</h1>')).document,
      yello,
    ).gone,
    true,
  );
  const bs = 'https://jobs.bendingspoons.com/positions/6a7c11c253e80da9f6c76ffc/apply';
  assert.equal(
    jp.applicationContext(parseHTML(page('| Graduate product manager', '<p>Apply</p>')).document, bs).title,
    'Graduate product manager',
  );
});

/* ------------------------------------------------- a posting that says little */

const THREE_I = 'https://3i.wd103.myworkdayjobs.com/en-US/Intern_Career/job/London-United-Kingdom/Intern--London_';
const THREE_I_API = 'https://3i.wd103.myworkdayjobs.com/wday/cxs/3i/Intern_Career';
const threeI = () => ({
  url: THREE_I,
  host: '3i.wd103.myworkdayjobs.com',
  ats: jp.ats(THREE_I),
  title: 'Intern, London',
  company: '3i',
  location: 'London, United Kingdom',
  jobIds: [],
  links: [],
  posting: null,
});
/** 3i's board: the London posting (three sentences about the firm), its list, and Frankfurt's (the duties). */
const threeIBoard = (extra = {}, log = []) =>
  mockFetch(
    {
      [`${THREE_I_API}/job/London-United-Kingdom/Intern--London_`]: json('api-workday-3i-london.json'),
      [`${THREE_I_API}/jobs`]: (url, init) => {
        assert.equal(init.method, 'POST');
        assert.equal(JSON.parse(init.body).searchText, 'Intern');
        return {
          ok: true,
          status: 200,
          url,
          headers: { get: () => 'application/json' },
          text: async () => html('api-workday-3i-list.json'),
        };
      },
      [`${THREE_I_API}/job/Frankfurt-Germany/Intern--Frankfurt_`]: json('api-workday-3i-frankfurt.json'),
      ...extra,
    },
    log,
  );

test('thin: a posting that only says who the firm is, not what the work is', () => {
  const london = jp.fromApi('workday', json('api-workday-3i-london.json'), THREE_I);
  const frankfurt = jp.fromApi('workday', json('api-workday-3i-frankfurt.json'), THREE_I);
  assert.match(london.description, /Please register your interest in an internship by clicking/);
  assert.equal(jp.thin(london.description), true);
  assert.equal(jp.thin(frankfurt.description), false);
  assert.equal(jp.thin(jp.fromApi('workday', json('api-workday.json'), THREE_I).description), false);
  assert.equal(jp.thin(jp.fromApi('lever', json('api-lever.json'), LEVER_APPLY).description), false);
});

test('related: the same programme for another office, without the boilerplate both repeat', () => {
  assert.equal(jp.sameProgramme({ title: 'Intern, London', url: 'a' }, { title: 'Intern, Frankfurt', url: 'b' }), true);
  assert.equal(
    jp.sameProgramme(
      { title: '2027 Summer Analyst – London', url: 'a' },
      { title: '2027 Summer Analyst – New York', url: 'b' },
    ),
    true,
  );
  assert.equal(
    jp.sameProgramme(
      { title: 'Summer Analyst - Investment Banking', url: 'a' },
      { title: 'Summer Analyst - Sales & Trading', url: 'b' },
    ),
    false,
  );
  assert.equal(
    jp.sameProgramme({ title: 'Quant Researcher Intern', url: 'a' }, { title: 'Quant Trader Intern', url: 'b' }),
    false,
  );
  // (A city is set aside before plurals are: "Paris" is no "pari".)
  assert.equal(jp.titleSimilarity('Intern, Paris', 'Intern, Frankfurt', { location: 'Paris Frankfurt' }), 1);
});

test('find: 3i’s “Intern, London” comes with the duties its Frankfurt posting lists', async () => {
  const r = await jp.find(threeI(), { fetch: threeIBoard() });
  assert.equal(r.verdict, 'same');
  assert.equal(r.posting.title, 'Intern, London');
  assert.equal(r.posting.thin, true);
  assert.equal(r.extra.length, 1);
  const [sib] = r.extra;
  assert.equal(sib.kind, 'sibling');
  assert.match(sib.title, /^Intern, Frankfurt/);
  assert.match(sib.text, /Support in preparing investment proposals/);
  assert.doesNotMatch(sib.text, /3i is an investment company|Please register your interest/);
  assert.ok(r.tried.some((t) => /the board’s other postings: \d+ for the same programme/.test(t.outcome)));
  // Asked not to (the studio does it itself, once the posting is settled).
  const plain = await jp.find(threeI(), { fetch: threeIBoard(), related: false });
  assert.equal(plain.extra, undefined);
  assert.equal(plain.posting.thin, undefined);
});

test('related: the employer’s own pages, from the job page’s links, history and its website', async () => {
  const posting = jp.fromApi('workday', json('api-workday-3i-london.json'), THREE_I);
  const page = (title, body) =>
    `<html><head><title>${title}</title></head><body><nav><a href="/">Home</a></nav><main>${body}</main></body></html>`;
  const early = page(
    'Early careers | 3i',
    `<h1>Early careers</h1><p>${'Our internships give students a real role in a deal team for ten weeks, working on live investment proposals, sector research and portfolio reviews. '.repeat(3)}</p><p>Interns join our London, Paris, Frankfurt and New York offices each summer. Applications open in the autumn and we recruit on a rolling basis, so apply early.</p>`,
  );
  const home = page(
    '3i',
    '<p><a href="/careers/">Careers</a> <a href="/about-us/">About us</a> <a href="/news/">News</a></p>',
  );
  const careers = page(
    'Careers | 3i',
    '<h1>Careers</h1><p><a href="/careers/early-careers/">Early careers</a> <a href="/careers/our-people/">Our people</a></p>',
  );
  // The website: its home page, its careers page, then the early-careers page it links to.
  const log = [];
  const crawl = await jp.related(threeI(), posting, {
    fetch: threeIBoard(
      {
        'https://www.3i.com/': home,
        'https://www.3i.com/careers/': careers,
        'https://www.3i.com/careers/early-careers/': early,
      },
      log,
    ),
    site: 'https://www.3i.com',
  });
  const mine = crawl.extra.find((x) => x.kind === 'employer');
  assert.ok(mine, JSON.stringify(crawl.tried));
  assert.equal(mine.url, 'https://www.3i.com/careers/early-careers/');
  assert.match(mine.text, /Our internships give students a real role/);
  assert.equal(crawl.extra[0].kind, 'sibling', 'the same programme’s posting first');
  // In history, a page on the employer's site about early careers; a news story there isn't.
  const visited = await jp.related(threeI(), posting, {
    fetch: threeIBoard({ 'https://www.3i.com/careers/early-careers/': early }),
    items: [
      { url: 'https://www.3i.com/careers/early-careers/', title: 'Early careers | 3i', lastVisitTime: Date.now() },
      { url: 'https://www.3i.com/news/results-2026/', title: '3i results', lastVisitTime: Date.now() },
    ],
  });
  assert.deepEqual(
    visited.extra.filter((x) => x.kind === 'employer').map((x) => x.url),
    ['https://www.3i.com/careers/early-careers/'],
  );
  // A page that says nothing about the firm's programmes is left out.
  const none = await jp.related(
    { ...threeI(), siteLinks: [{ url: 'https://www.3i.com/about-us/', text: 'About us' }] },
    posting,
    {
      fetch: threeIBoard({
        'https://www.3i.com/about-us/': page(
          'About us',
          `<p>${'We invest in mid-market companies across Europe and North America. '.repeat(8)}</p>`,
        ),
      }),
    },
  );
  assert.equal(none.extra.filter((x) => x.kind === 'employer').length, 0);
});

test('Live Vacancies: a job page with no heading, one step back from its form behind the #', async () => {
  // Husco's form names no job ("Pre application form"), and nothing led to the page before it.
  const page = 'https://husco.livevacancies.co.uk/#/job/details/194';
  const p = jp.fromHtml(html('livevacancies-job.html'), page);
  assert.equal(p.title, '12 Month Industrial Placement - Engineering (2027-28)');
  assert.deepEqual([p.company, p.location], ['Husco', 'Runcorn, England']);
  assert.match(p.description, /^Role overview\n\nHusco designs[\s\S]*placement year in September 2027/);
  const form = 'https://husco.livevacancies.co.uk/?utm_source=Trackr#/applicant/194';
  const ctx = {
    url: form,
    ats: jp.ats(form),
    title: 'Pre application form',
    company: 'Husco',
    jobIds: ['194'],
    links: [],
  };
  assert.equal(jp.candidates(ctx)[0].url, page);
  assert.equal(jp.compare(ctx, p).verdict, 'same');
});

test('PageUp: the advert inside the site’s search form, and the apply page’s way back to it', () => {
  const url = 'https://careersmanager.pageuppeople.com/920/cw/en/job/498332/quality-engineering-graduate';
  const p = jp.fromHtml(html('pageup-job.html'), url);
  assert.equal(p.title, 'Quality Engineering Graduate');
  assert.match(p.description, /Key Deliverables/);
  assert.match(p.description, /What do we need from you\?/);
  assert.ok(words(p.description) > 600);
  assert.notEqual(p.company, 'Pageuppeople');
  const apply =
    'https://secure.dc3.pageuppeople.com/apply/920/gateway/default.aspx?c=apply&lJobID=498332&lJobSourceTypeID=796&sLanguage=en';
  assert.deepEqual(jp.urlJobIds(apply), ['498332']);
  const a = jp.ats(apply);
  assert.deepEqual([a.name, a.jobId, a.stage, a.company], ['pageup', '498332', 'application', null]);
  assert.deepEqual(
    jp.descriptionUrls(apply).map((d) => d.url),
    ['https://careersmanager.pageuppeople.com/920/cw/en/job/498332'],
  );
});

test('a programme page inside a div.nav-wrapper, its screen-reader anchors left out (Sullivan & Cromwell)', () => {
  const url = 'https://www.sullcrom.com/Careers/Offices/United-Kingdom/U.K.-Trainee-Solicitors-Programme';
  const p = jp.fromHtml(html('programme-nav-wrapper.html'), url);
  assert.equal(p.title, 'UK Trainee Solicitor Programme');
  assert.match(p.description, /^About the Programme\n/);
  assert.match(p.description, /four six-month seats/);
  assert.doesNotMatch(p.description, /About-the-Programme/);
  const ctx = jp.applicationContext(doc('programme-nav-wrapper.html'), url);
  assert.equal(ctx.company, 'Sullivan & Cromwell LLP');
  assert.ok(ctx.posting && words(ctx.posting.description) > 300);
});

test('a job page under a section named “apply” is no application step, and the trail leads back to it (Standard Bank)', () => {
  const job =
    'https://www.standardbank.com/sbg/standard-bank-group/careers/apply/jobs/view-all-jobs/job-detail?jobID=744000152994500';
  assert.equal(jp.ats(job).stage, 'description');
  assert.equal(jp.ats('https://www.greencore.com/early-careers/early-careers-apply/').stage, 'application');
  const ctx = {
    url: 'https://www.standardbank.com/sbg/standard-bank-group/careers/apply',
    title: '',
    company: 'Standard Bank',
    jobIds: [],
    trail: [{ url: job, title: 'detail', at: Date.now() - 60e3 }],
  };
  assert.deepEqual(
    jp.candidates(ctx, Date.now()).map((c) => c.url),
    [job],
  );
});

test('a list of jobs: the one its address, its search or Trackr’s programme names (Access Capital’s “?annonce=”)', async () => {
  const url =
    'https://www.access-capital-partners.com/en/careers?annonce=internship-offer-buy-out-fund-of-funds-primaries-secondaries&utm_source=Trackr';
  const job = 'https://www.access-capital-partners.com/en/news/internship-buy-out-fund-of-funds-primaries-secondaries';
  const ctx = jp.applicationContext(doc('list-annonce.html'), url);
  assert.equal(ctx.posting, null);
  assert.ok(ctx.listed.some((l) => l.url === job));
  const r = await jp.find(ctx, { fetch: mockFetch({ [job]: html('list-annonce-job.html') }), related: false });
  assert.equal(r.verdict, 'likely');
  assert.equal(r.source, job);
  assert.equal(r.posting.title, 'Internship - Buy-out Fund of Funds (Paris or London)');
  assert.notEqual(r.posting.company, 'Buy-out Fund of Funds (Paris or London)');
  // Two jobs alike are no answer; a search that names one is.
  const listed = [
    { url: 'https://x.com/jobs/1-summer-analyst-london', text: '2027 Summer Analyst – London' },
    { url: 'https://x.com/jobs/2-summer-analyst-new-york', text: '2027 Summer Analyst – New York' },
    { url: 'https://x.com/jobs/3-data-intern', text: 'Data Intern - Summer 2027' },
  ];
  const named = (names) => jp.namedLink(listed, names);
  assert.equal(named(['Summer Analyst 2027']), null);
  assert.equal(named(['Data Intern - Summer 2027']).url, 'https://x.com/jobs/3-data-intern');
  assert.deepEqual(
    jp.listNames(
      'https://www.kpmgcareers.co.uk/search/vacancies/?searchText=%22graduate+technology+-+software+engineering%22&intakeType=Student',
    ),
    ['graduate technology - software engineering'],
  );
});

test('a page is a list of jobs by the jobs it links to and its address, never one job with others under it, or a shop', () => {
  const page = (links, head = '') =>
    parseHTML(
      `<html><head>${head}</head><body><main>${links.map(([href, text]) => `<a href="${href}">${text}</a>`).join('')}</main></body></html>`,
    ).document;
  const pkf = page([
    ['/jobs/8571164-work-experience-2027', 'Work Experience 2027'],
    ['/jobs/8832269-audit-derby-graduate-2027', 'Audit Graduate 2027'],
    ['/jobs/8832270-technology-internship-2027', 'Technology Internship 2027'],
  ]);
  assert.equal(jp.listsJobs(pkf, 'https://pkfsmithcooper.teamtailor.com/jobs?department=&query='), true);
  assert.equal(jp.listsJobs(pkf, 'https://pkfsmithcooper.teamtailor.com/'), true, 'by where its links go');
  // Natixis: no number in a job's address, and a list's name in the page's own.
  const natixis = page([
    ['/en/internship-risk-analyst-london', 'Internship - Risk Analyst'],
    ['/en/vie-equity-derivatives-paris', 'VIE - Equity Derivatives'],
    ['/en/graduate-programme-markets', 'Graduate Programme - Markets'],
  ]);
  assert.equal(jp.listsJobs(natixis, 'https://recrutement.natixis.com/en/our-job-offers'), true);
  // Oracle draws its jobs late and PwC's search shows none yet: a list by its address, on a board or a careers site.
  for (const url of [
    'https://eofe.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/BNY-Careers/jobs?utm_source=x',
    'https://jobs.pwc.co.uk/earlycareers/uk/en/search-results?keywords=audit',
    'https://morganstanley.tal.net/vx/lang-en-GB/mobile-0/brand-2/candidate/jobboard/vacancy/1/adv/',
  ])
    assert.equal(jp.listsJobs(page([]), url), true, url);
  assert.equal(jp.listsJobs(page([]), 'https://shop.example.com/search?q=chairs'), false);
  assert.equal(
    jp.listsJobs(page([]), 'https://pkfsmithcooper.teamtailor.com/jobs/8832270-technology-internship'),
    false,
  );
  // The same links under a programme's page, a news story or a shop's: nobody can tell, so it isn't said.
  for (const url of [
    'https://zeuscapital.co.uk/news/zeus-2027-internship/',
    'https://shop.example.com/baskets/delivery',
    'https://www.withersworldwide.com/en-gb/careers/students-and-graduates/united-kingdom/london-vacation-scheme',
  ])
    assert.equal(jp.listsJobs(natixis, url), false, url);
  // Standard Chartered: one job by its own data, with similar jobs under it.
  const text =
    'You will test controls across the bank, write up what you find and present it to the audit team. '.repeat(8);
  const data = {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: 'Audit Internship',
    description: text,
  };
  const one = page(
    [1, 2, 3, 4].map((n) => [`/jobs/88322${n}0-audit-internship-uk`, `Audit Internship ${n}`]),
    `<script type="application/ld+json">${JSON.stringify(data)}</script>`,
  );
  const own = 'https://jobs.example.com/audit-internship-programme-uk';
  assert.equal(jp.listsJobs(one, own), false);
  assert.equal(jp.ownPosting(one, own), true);
  assert.equal(jp.ownPosting(pkf, 'https://pkfsmithcooper.teamtailor.com/jobs'), false);
});

test('a careers site’s front page is a list of jobs too, and an employer’s own search for one', () => {
  const page = (body) => parseHTML(`<html><head></head><body>${body}</body></html>`).document;
  const lists = (body, url) => jp.listsJobs(page(body), url);
  // AQR's careers site: a search, places with a number of jobs each, and a sign-up. It was told that "this job's
  // description" couldn't be found.
  const aqr =
    '<h1>Explore Opportunities with AQR</h1><input aria-label="Search all openings &amp; job descriptions" />';
  assert.equal(lists(aqr, 'https://careers.aqr.com/'), true);
  // Cargill's: "Search Jobs", a word on its button.
  assert.equal(
    lists('<form><label>Keyword</label><input /><button>Search Jobs</button></form>', 'https://careers.cargill.com/en'),
    true,
  );
  // Johnson Lambert's: its search found nothing, so it links to no job.
  const none = '<p>Sorry! No data found.</p>';
  const at = 'https://www.johnsonlambert.com/open-positions/?search=%22summer+2028%22&utm_source=Trackr';
  assert.equal(lists(none, at), true);
  // CCK Strategies' jobs on Paylocity, under the board's own long id: it was taken for one job's page, and a letter was
  // written for it.
  const cck =
    'https://recruiting.paylocity.com/recruiting/jobs/All/15392739-e8a7-4858-a8bb-07f4efbce077/CCK-Internship-Opportunities';
  assert.deepEqual([jp.ats(cck).stage, jp.looksLikeJobPage(cck)], ['unknown', false]);
  const row = (id, job) => `<a href="/Recruiting/Jobs/Details/${id}">${job} Intern - Summer 2028</a>`;
  assert.equal(lists(`<h2>2 of 2 Job Opportunities</h2>${row(4530592, 'Tax')}${row(4530600, 'Audit')}`, cck), true);
  // One job, by its address; a careers site's front page that shows no way to its jobs; a firm's own front page.
  assert.equal(lists(aqr, 'https://careers.aqr.com/?gh_jid=7012345'), false);
  assert.equal(lists(aqr, 'https://careers.aqr.com/#/job/4521'), false);
  assert.equal(lists(aqr, 'https://careers.aqr.com/early-careers/quant-research-internship'), false);
  assert.equal(lists(none, 'https://careers.example.com/'), false);
  assert.equal(lists('<a href="/careers">View jobs</a>', 'https://www.example.com/'), false);
});

test('a page’s own way to its application is named, and given where there is only one', () => {
  const link = (html, url = 'https://www.cripps.co.uk/join-us/trainee-solicitor-programme/') =>
    jp.applyLink(parseHTML(`<html><body>${html}</body></html>`).document, url);
  const to = 'https://jobs.dayforcehcm.com/en-GB/crippspeople/CRIPPSEMERGINGTALENT/jobs/1164';
  // Cripps: the same "Apply now" twice, and questions about applying.
  const twice = `<a href="${to}">Apply now</a><a href="#">When can I apply?</a><a href="${to}"> Apply now » </a><a href="/faq">Can I use AI to help me write my application?</a>`;
  assert.deepEqual(link(twice), { text: 'Apply now', url: to });
  // Leathes Prior: three days, each its own application. Which is yours is for you to say.
  const days = ['VLRNyE', 'ODpEgp', 'NpEqZb'].map((id) => `<a href="https://tally.so/r/${id}">Apply Here</a>`).join('');
  assert.deepEqual(link(days), { text: 'Apply Here' });
  assert.deepEqual(link('<button>Filter</button>'.repeat(6000) + days), { text: 'Apply Here' }, 'on a long page');
  assert.equal(link('<a href="mailto:jobs@x.com">Apply</a><a href="/how-to-apply">How to apply</a>'), null);
  // What a script opens is named, without an address to give: a button, a link to "#".
  assert.deepEqual(link('<button type="button">Apply now</button>'), { text: 'Apply now' });
  assert.deepEqual(link('<a href="#">Apply now</a>'), { text: 'Apply now' });
  assert.deepEqual(link('<a href="javascript:void(0)">Apply here</a>'), { text: 'Apply here' });
  // The form at the page's own foot, or that form's own button, is no other place.
  assert.equal(link('<a href="#join">Apply now</a><section id="join"><form><input></form></section>'), null);
  assert.equal(link('<form><input><button>Apply now</button></form>'), null);
  assert.deepEqual(link('<a href="/apply/22">Apply for this role</a>').url, 'https://www.cripps.co.uk/apply/22');
  const within = link('<a href="/apply/22"><button>Apply now</button></a>');
  assert.deepEqual(within, { text: 'Apply now', url: 'https://www.cripps.co.uk/apply/22' });
});

test('prose under a widget’s class name is still the page’s text; a real filter, or a place, is not (Willkie)', () => {
  const para = (n) =>
    `<p>${'Trainees join our London team for four six-month seats, and you will work with partners on contentious and transactional matters. We look for candidates with strong academic results and the skills to explain hard problems simply. '.repeat(n)}</p>`;
  const page = `<html><head><title>Willkie | United Kingdom</title></head><body><main>
    <div class="filters"><label><input type="checkbox"> London</label><label><input type="checkbox"> Paris</label><p>Filter by office</p></div>
    <div class="filter-tabbing"><div class="filter-data current"><h2>London Overview</h2>${para(4)}<h3>How to apply</h3>${para(3)}</div></div>
  </main></body></html>`;
  const url = 'https://www.willkie.com/careers/legal-professional/early-careers/discover-more-and-apply/united-kingdom';
  const p = jp.fromHtml(page, url);
  assert.ok(p && words(p.description) > 150);
  assert.match(p.description, /four six-month seats/);
  assert.doesNotMatch(p.description, /Filter by office|London\s+Paris/);
  assert.equal(p.company, 'Willkie');
});

/* ------------------------------------------------ how whole a description is */

const WORK =
  'Responsibilities: you will reconcile trades across three desks, investigate breaks, write Python that checks the data, and explain what you found to traders each morning. ';
const WANTS = 'Requirements: a degree in a numerate subject, experience of SQL or Python, and careful, clear writing. ';
const TEASER =
  'Acme Capital is a global investment firm with offices in London, New York and Hong Kong. We were founded in 1999 and manage money for pension funds and charities. Join us and make your mark. Our people are curious, kind and driven, and our culture is one of a kind. Click Apply to register your interest and we will be in touch. ';

test('completeness: a whole description has what you’d do and what they ask, however it is worded', () => {
  assert.equal(jp.completeness((WORK + WANTS).repeat(4)), 'full');
  assert.equal(jp.completeness(WORK.repeat(6)), 'partial', 'duties alone');
  assert.equal(jp.completeness(TEASER.repeat(2)), 'thin');
  assert.equal(jp.completeness('Operations Analyst, London. Apply now.'), 'none');
  assert.equal(jp.completeness(''), 'none');
  const notice =
    'We collect and process your personal data in line with our privacy policy and data protection law. You may withdraw your consent, and ask us to correct or erase your personal data. Cookies are used under our cookie policy. ';
  assert.equal(jp.completeness(notice.repeat(6)), 'none', 'a privacy notice is no description');
  // Real pages: an employer's own vacancy, one that lists duties and wants in 92 words, and a list's three lines.
  const of = (name) => jp.completeness(jp.fromHtml(html(name), 'https://example.com/jobs/1').description);
  assert.equal(of('pageup-job.html'), 'full');
  assert.equal(of('ashby-application.html'), 'partial');
  assert.equal(of('list-annonce.html'), 'thin');
});

test('openTabCandidates: the job’s own page among the browser’s tabs, never an email about it, a search or another job', () => {
  const context = {
    url: 'https://job-boards.greenhouse.io/acme/jobs/123456/apply',
    title: 'Operations Analyst',
    company: 'Acme',
    jobIds: ['123456'],
  };
  const tabs = [
    { id: 1, url: context.url, title: 'Apply' },
    { id: 2, url: 'https://www.acme.com/careers/jobs/operations-analyst-123456', title: 'Operations Analyst | Acme' },
    { id: 3, url: 'https://www.google.com/search?q=acme+operations+analyst', title: 'acme operations analyst' },
    { id: 4, url: 'https://www.globex.com/careers/jobs/plumber-998877', title: 'Plumber | Globex' },
    { id: 5, url: 'https://news.example/politics', title: 'News' },
    {
      id: 6,
      url: 'https://mail.google.com/mail/u/0/#inbox/FMfc',
      title: 'Operations Analyst (123456) at Acme - Gmail',
    },
  ];
  assert.deepEqual(
    jp.openTabCandidates(context, tabs).map((c) => c.id),
    [2],
  );
  assert.deepEqual(jp.openTabCandidates(context, null), []);
});

test('openTabCandidates: the same employer’s other jobs are never read, by their number on one board or their title', () => {
  const context = {
    url: 'https://job-boards.greenhouse.io/acme/jobs/7012001',
    title: 'Trading Intern',
    company: 'Acme',
    location: 'London',
    jobIds: ['7012001'],
  };
  const board = 'https://job-boards.greenhouse.io/acme/jobs/';
  const workday = 'https://acme.wd3.myworkdayjobs.com/en-US/Careers/job/London/';
  const read = (url, title, more) =>
    jp.openTabCandidates({ ...context, ...more }, [{ id: 1, url, title }]).length === 1;
  assert.equal(read(`${board}7099999`, 'Job Application for Senior Counsel at Acme'), false);
  assert.equal(read(`${board}7099999`, 'Job Application for Trading Intern at Acme'), false, 'another number');
  assert.equal(read(`${workday}Payroll-Manager_R-55`, 'Payroll Manager'), false);
  // The same job on the employer's other board, under its number there; one whose title doesn't say; one with the number.
  assert.equal(read(`${workday}Trading-Internship_R-77`, 'Trading Internship 2027'), true);
  assert.equal(read(`${workday}Trading-Internship_R-77`, 'Acme Careers'), true);
  assert.equal(read(`${workday}Trading-Internship_R-77`, 'Job details'), true);
  assert.equal(read(`${board}7012001?gh_src=x`, 'Markets Analyst'), true);
  // An application that says neither its job nor its number: any of the employer's may be the one.
  const unnamed = { url: 'https://boards.acme.com/apply/step-2', title: 'Your documents', jobIds: [] };
  assert.equal(read(`${board}7099999`, 'Job Application for Senior Counsel at Acme', unnamed), true);
});

test('find: a teaser that is surely the job gives way to the whole description elsewhere', async () => {
  const ctx = {
    url: 'https://careers.acme.example/apply/77',
    title: 'Operations Analyst',
    company: 'Acme',
    location: 'London',
    jobIds: ['R-1234'],
    links: [
      { url: 'https://careers.acme.example/jobs/r-1234', text: 'View job' },
      { url: 'https://www.acme.example/careers/jobs/operations-analyst', text: 'Full job description' },
    ],
  };
  const page = (text) =>
    `<html><head><title>Operations Analyst | Acme</title></head><body><h1>Operations Analyst</h1><p>Acme · London · R-1234</p><div class="job-description"><p>${text}</p></div></body></html>`;
  const routes = {
    'https://careers.acme.example/jobs/r-1234': page(TEASER.repeat(2)),
    'https://www.acme.example/careers/jobs/operations-analyst': page((WORK + WANTS).repeat(4)),
  };
  const parse = (html) => parseHTML(html).document;
  const r = await jp.find(ctx, { fetch: mockFetch(routes), parse, related: false });
  assert.equal(r.source, 'https://www.acme.example/careers/jobs/operations-analyst');
  assert.equal(jp.completeness(r.posting.description), 'full');
});

test('find: what other tabs and the browser’s history hold is compared like any other page', async () => {
  const ctx = { url: 'https://acme.example/apply', title: 'Operations Analyst', company: 'Acme', links: [] };
  const posting = { title: 'Operations Analyst', company: 'Acme', description: (WORK + WANTS).repeat(4) };
  const read = [{ url: 'https://acme.example/jobs/7', reason: 'open in another tab', weight: 0.9, posting }];
  const parse = (html) => parseHTML(html).document;
  const none = mockFetch({});
  const r = await jp.find(ctx, { fetch: none, parse, read, related: false });
  assert.equal(r.source, 'https://acme.example/jobs/7');
  assert.match(r.tried[0].outcome, /open in another tab/);
  const other = [{ ...read[0], posting: { ...posting, title: 'Plumber', company: 'Globex' } }];
  const s = await jp.find(ctx, { fetch: none, parse, read: other, related: false });
  assert.ok(!s.posting || s.verdict === 'different');
});

/* --------------------------------------------------------- closing dates */

test('posting: the day its form closes, never a default, one gone by or one that can’t be read', () => {
  const now = new Date(2026, 11, 1, 10).getTime();
  const day = (closes, posted) => jp.closingDay(closes, posted, now);
  assert.equal(day('2027-01-15'), '2027-01-15');
  assert.equal(day('2027-01-15T00:00:00Z', '2026-11-20'), '2027-01-15', 'midnight is the day as written');
  assert.equal(day('2027-01-15 17:00'), '2027-01-15');
  assert.equal(day('2026-12-01', '2026-11-20'), '2026-12-01', 'today');
  const small = new Date(2027, 0, 1, 4, 59, 59).toISOString();
  assert.equal(day(small), '2026-12-31', 'the end of the 31st, further west');
  // So many days after it was posted is the site's own guess.
  for (const guess of ['2026-12-20', '2027-01-19T09:00:00Z', '2027-02-18', '2027-11-20'])
    assert.equal(day(guess, '2026-11-20T09:00:00Z'), '', guess);
  // Also to the last minute of that day, and posted in what are the small hours somewhere.
  assert.equal(day('2026-12-20T23:59:59Z', '2026-11-20T05:00:00Z'), '');
  assert.equal(day('2026-12-21', '2026-11-20'), '2026-12-21');
  for (const bad of ['2026-11-30', '2028-02-01', '2027-02-31', '15/01/2027', 'soon', '', null, '2027'])
    assert.equal(day(bad), '', String(bad));
  assert.equal(day('2026-12-04', '2026-12-05'), '', 'before it was posted');
});

test('posting: validThrough is kept from JSON-LD and microdata, and nothing is said without one', () => {
  const soon = new Date(Date.now() + 25 * 86400000).toISOString().slice(0, 10);
  const work = 'You will build tools for traders, with a team of engineers who will teach you how. '.repeat(8);
  const ld = (o) =>
    jp.fromHtml(
      `<html><head><script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Software Engineer Intern', description: work, hiringOrganization: { name: 'Acme' }, ...o })}</script></head><body></body></html>`,
      'https://acme.example/jobs/1',
    );
  assert.equal(ld({ validThrough: `${soon}T12:00:00` }).closes, soon);
  assert.equal('closes' in ld({}), false);
  assert.equal('closes' in ld({ validThrough: '2020-01-01' }), false);
  const micro = jp.fromHtml(
    `<html><body><main itemscope itemtype="http://schema.org/JobPosting"><h1 itemprop="title">Analyst Intern</h1><meta itemprop="validThrough" content="${soon}"><div itemprop="description">${work}</div></main></body></html>`,
    'https://acme.example/jobs/2',
  );
  assert.equal(micro.closes, soon);
});

/* ------------------------------------------------ whose job it is */

const PARAGRAPH =
  '<p>You will work with the team on live deals, build the models they rest on and write up what you find for partners. We look for strong analytical skills, a good degree and clear writing.</p>'.repeat(
    4,
  );
const named = (title, url, body = '', head = '') => {
  const page = `<html><head><title>${title}</title>${head}</head><body>${body}</body></html>`;
  return jp.applicationContext(parseHTML(page).document, url).company;
};

test('whose job: the employer from the tab, the board or the address, without what a site puts round it', () => {
  // The software's maker, or a graduates' board, where the employer's name goes: the Institute for Fiscal Studies on
  // Applied, Eurazeo's form on Tally, Teneo's on Bright Network's AmberTrack.
  const ifs = 'Summer Interns - Institute for Fiscal Studies - Applied';
  const board = 'https://app.beapplied.com/apply/modykqbj4m';
  assert.equal(named(ifs, board, '<h1>Summer Interns</h1>'), 'Institute for Fiscal Studies');
  const tally = '<meta property="og:site_name" content="Tally Forms">';
  assert.equal(named('Eurazeo - Internship - January 2027', 'https://tally.so/r/QKypW8', '', tally), '');
  assert.equal(named('Login', 'https://brightnetwork.ambertrack.co.uk/teneo2027/createaccount.aspx'), '');
  // Lloyds' job once Workday has taken it down: the page's foot is all it says.
  const lloyds = 'https://lbg.wd3.myworkdayjobs.com/en-US/Undergraduate_careers/details/Consumer-Internship_164876';
  const foot =
    '<p>The page you are looking for doesn’t exist.</p><footer>© 2026 Workday, Inc. All rights reserved.</footer>';
  assert.equal(named('Workday', lloyds, foot), '');
  // The name on Brevan Howard's own postings (Phenom's JSON-LD).
  const posting = { '@type': 'JobPosting', title: '2027 Summer Internship Program', description: PARAGRAPH };
  posting.hiringOrganization = { name: 'Graduate Group at Brevan Howard' };
  const data = `<html><head><script type="application/ld+json">${JSON.stringify(posting)}</script></head></html>`;
  assert.equal(jp.fromHtml(data, 'https://careers.brevanhoward.com/gb/en/job/JR101594').company, 'Brevan Howard');
  for (const [said, name] of [
    ['JAA-Jones Lang LaSalle Limited', 'Jones Lang LaSalle Limited'],
    ['Amazon EU SARL (UK Branch) - D67', 'Amazon EU SARL'],
    ['Rolls-Royce', 'Rolls-Royce'],
    ['BNP-Paribas Ltd', 'BNP-Paribas Ltd'],
  ]) {
    posting.hiringOrganization = { name: said };
    const page = `<html><head><script type="application/ld+json">${JSON.stringify(posting)}</script></head></html>`;
    assert.equal(jp.fromHtml(page, 'https://jobs.example.com/job/1').company, name);
  }
  // Each a live form of the trial, with the name its letter and its files' names were given beside it.
  const cases = [
    // "offers, offices and team"
    [
      'Fide Partners - Job offers, offices and team',
      'https://fidepartners.factorial.com/job_posting/associate-consultant-intern-1234',
      '<h1>Associate Consultant Intern (London Office)</h1><img class="logo" alt="Fide Partners logo">',
      'Fide Partners',
    ],
    // "Coverage Banking: Energy (Houston) Yello Enterprise"
    [
      'SMBC | 2028 Summer Intern Program – Coverage Banking: Energy (Houston) Yello Enterprise',
      'https://smbc.recsolu.com/external/requisitions/abc',
      '<h1>2028 Summer Intern Program – Coverage Banking: Energy (Houston)</h1>',
      'SMBC',
    ],
    // "Insight Partners - Internal Recruiting"
    [
      '2028 Diligence &amp; Growth Strategy Analyst @ Insight Partners - Internal Recruiting',
      'https://jobs.ashbyhq.com/insight-partners/d95e4366-2551-4b20-8500-e2da56ab8124/application',
      '<h1>2028 Diligence &amp; Growth Strategy Analyst</h1><img class="_navLogo_1" alt="Insight Partners - Internal Recruiting">',
      'Insight Partners',
    ],
    // "Investment Analyst (Summer 2027 Start Date) Application", and "Summer 2028 Application" at CCK Strategies
    [
      'Advantage Capital Management - Investment Analyst (Summer 2027 Start Date) Application',
      'https://recruiting.paylocity.com/Recruiting/Jobs/Apply/4479180',
      '<h2>Apply with resume</h2><h2 id="LayoutLogoName" style="display: none;">Advantage Capital Management</h2>',
      'Advantage Capital Management',
    ],
    [
      'CCK Internship Opportunities - Tax Intern - Summer 2028 Application',
      'https://recruiting.paylocity.com/Recruiting/Jobs/Apply/4530592',
      '<h2>Apply with resume</h2><h2 id="LayoutLogoName" style="display: none;">CCK Internship Opportunities</h2>',
      'CCK',
    ],
    // "Working at Cargill"
    ['Search Jobs and Careers at Cargill | Working at Cargill', 'https://careers.cargill.com/en', '', 'Cargill'],
    // "CT / NYC at Graham Capital Management, L.P", "Marshall Wace - Graduate & Associate roles"
    [
      'Job Application for 2027 Graham Capital Summer Internship – CT / NYC at Graham Capital Management, L.P.',
      'https://job-boards.greenhouse.io/grahamcapitalmanagement/jobs/4721074005',
      '<h1>2027 Graham Capital Summer Internship – CT / NYC</h1>',
      'Graham Capital Management, L.P.',
    ],
    [
      'Job Application for Quant Research - Quant Associate Programme - 2027 at Marshall Wace - Graduate &amp; Associate roles',
      'https://job-boards.greenhouse.io/mw-tech-grad/jobs/8636830002',
      '<h1>Quant Research - Quant Associate Programme - 2027</h1>',
      'Marshall Wace',
    ],
    [
      'Job Application for Software Engineering Internship - Summer 2027 at CTC Campus - External, Not Advertised',
      'https://job-boards.greenhouse.io/ctccampusboard/jobs/4708230005',
      '<h1>Software Engineering Internship - Summer 2027</h1>',
      'CTC',
    ],
    // The firm's heading over every job of its own on JazzHR
    [
      'Summer Analyst (Undergraduate) - Waterfall Asset Management - Career Page',
      'https://waterfallam.applytojob.com/apply/SNRUY6aiKO/Summer-Analyst-Undergraduate',
      '<h1>Waterfall Asset Management</h1><h2>Summer Analyst (Undergraduate)</h2><p>See waterfallam.com</p><img class="logo" alt="JazzHr">',
      'Waterfall Asset Management',
    ],
    // TestGorilla's own page: "poweredby", its logo's name
    [
      'TestGorilla',
      'https://app.testgorilla.com/testtaker/welcome/dc461cdc',
      '<header><img alt="poweredby"></header><h1>Bluesmith Information Systems</h1><h2>Technical Specialist at Bluesmith Information Systems</h2>',
      'Bluesmith Information Systems',
    ],
    // A recruiter's site for one client, which two places on the page name
    [
      'Apply: International Portfolio Analytics - Markel',
      'https://clientsites.sanctuarygraduates.co.uk/markel2027/role-applications/619822',
      '<h2>International Portfolio Analytics</h2><p>A microsite operated by Sanctuary Graduates</p><img class="brand-logo" alt="Markel">',
      'Markel',
    ],
    // The small print under a page whose tab says "Apply"
    [
      'Apply',
      'https://careers.brevanhoward.com/gb/en/apply?jobSeqNo=BHABHAGBJR101594',
      '<h2>2027 Summer Internship Program – Venture Capital, New York</h2><footer>© 2026 Brevan Howard. All rights reserved.</footer>',
      'Brevan Howard',
    ],
  ];
  for (const [title, url, body, firm] of cases) assert.equal(named(title, url, body), firm, title);
  // The firm's own name over its form is not the job.
  const doc = (title, body) =>
    parseHTML(`<html><head><title>${title}</title></head><body>${body}</body></html>`).document;
  const [, url, body] = cases[4];
  assert.equal(jp.applicationContext(doc(cases[4][0], body), url).title, 'Tax Intern - Summer 2028');
});

test('whose job: an id, a test system, the board’s own maker or a phrase of the page’s is nobody', () => {
  // METECS on JazzHR: the canonical address is a tenant's number, the logo JazzHR's own.
  const id = '20200213143415_he7amntgwtkaj9s4';
  const own = `<link rel="canonical" href="https://${id}.applytojob.com/apply/abc/Summer-Software-Internship">`;
  const at = 'https://metecs.applytojob.com/apply/abc/Summer-Software-Internship';
  const body = `<h1>Available Position (Company name withheld)</h1><div class="logo"><img alt="JazzHr"></div>${PARAGRAPH}`;
  assert.equal(
    named('Summer Software Internship - Career Page', at, `${body}<p>METECS is an engineering firm.</p>`, own),
    'METECS',
  );
  assert.equal(named('Summer Software Internship - Career Page', `https://${id}.applytojob.com/apply/abc/x`, body), '');
  // Eurazeo's internship on tally.so, which signs its forms "Tally Forms".
  const tally = '<meta property="og:site_name" content="Tally Forms">';
  assert.doesNotMatch(named('Private Debt Internship', 'https://tally.so/r/abc123', PARAGRAPH, tally), /tally/i);
  // Hypersonica's board on Lever is "hypersonica-prod"; the letter was addressed to "Hypersonica Prod".
  const lever = (slug) => `https://jobs.lever.co/${slug}/cbde47db-c60b-4339-a8f4-a8e4f30505ab`;
  for (const slug of ['hypersonica-prod', 'hypersonica-uat', 'hypersonica_staging', 'hypersonica'])
    assert.equal(named('Apply', lever(slug)), 'Hypersonica', slug);
  // (The board is still asked for its job by its own name.)
  assert.equal(jp.ats(lever('hypersonica-prod')).company, 'hypersonica-prod');
  for (const no of [
    'offers, offices and team',
    id,
    'Yello Enterprise',
    'JazzHR',
    'poweredby',
    'Dayforce HCM',
    'Internal Recruiting',
    'Summer 2028 Application',
    'Private Equity Analyst Application',
    'Join Our Team',
    'Investing in private assets across Europe',
    'Company name withheld',
    'Americas (External)',
    'Global Careers',
    'London',
  ])
    assert.equal(jp.cleanCompany(no), '', no);
  // Real firms, some of whose names look like none of those.
  for (const yes of [
    'Bain & Company',
    'Royal Bank of Canada',
    'Banque de France',
    'The Open University',
    'Home Group',
    'Engineer’s Gate',
    'Science Applications International Corporation',
    '3i',
    'Point72',
    'mthree',
    'kos.ai',
    'Laing O’Rourke',
    'Sullivan & Cromwell LLP',
    'Agentis Capital Advisors',
    'Dedalus Labs, Inc.',
  ])
    assert.equal(jp.cleanCompany(yes), yes, yes);
  // A place or a system's maker hires too, where the job's own data or its address says so.
  assert.equal(jp.cleanCompany('Aberdeen', true), 'Aberdeen');
  assert.equal(
    named('Job Application for Software Engineer, Intern at Stripe', 'https://job-boards.greenhouse.io/stripe/jobs/1'),
    'Stripe',
  );
});

test('whose job: a form anybody can make names nobody, whatever its address and small print say', () => {
  // Google's, Microsoft's and HubSpot's forms, and the sites that hold other firms' jobs: "Google", "Office", "Share",
  // "Workforce Now" and "Account" were given as the employer.
  const form = (title, small = '') => `<h1>${title}</h1><p>${small}</p><form><input name="q1"></form>`;
  const google = 'https://docs.google.com/forms/d/e/1FAIpQLSc/viewform';
  const small = 'This content is neither created nor endorsed by Google. Report Abuse · Google Forms';
  assert.equal(named('Internship 2027 Application Form', google, form('Internship 2027 Application Form', small)), '');
  const walled = 'https://accounts.google.com/v3/signin/identifier?continue=https://docs.google.com/forms/d/e/1FAI';
  assert.equal(named('Google Forms', walled, '<h1>Sign in</h1><p>to continue to Google Forms</p>'), '');
  const office = 'Which Office would you like to work in? This content is created by the owner of the form.';
  for (const host of ['forms.office.com', 'forms.cloud.microsoft'])
    assert.equal(named('Vacation Scheme', `https://${host}/e/abc123`, form('Vacation Scheme', office)), '', host);
  const share = 'https://share.hsforms.com/1abcDEF';
  assert.equal(named('Form', share, form('Internship', 'Share this form. Powered by HubSpot')), '');
  const adp = 'https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=1';
  assert.equal(named('Recruitment', adp, form('Current Openings', 'Workforce Now')), '');
  const yc = 'https://account.ycombinator.com/?continue=https%3A%2F%2Fwww.workatastartup.com';
  assert.equal(
    named('Account | Y Combinator', yc, '<img class="logo" alt="Y Combinator"><p>Log in to Y Combinator</p>'),
    '',
  );
  const trackr = 'https://app.the-trackr.com/account/login?r=%2Fjob%2F1a984cd8';
  assert.equal(named('Login | Trackr', trackr, '<h1>Log in to Trackr</h1><img class="logo" alt="Trackr">'), '');
  // Where the form itself says whose it is, twice over, that is the employer.
  const acme = form('Acme Capital Summer Internship', 'Thank you for your interest in joining Acme Capital.');
  assert.equal(named('Summer Internship - Acme Capital', google, acme), 'Acme Capital');
});

test('whose job: names that were right stay right, though their words look like a site’s', () => {
  // Firms called by a word that a site uses of itself, where the address or the job's data bears it out.
  assert.equal(named('Step - Software Engineer Intern', 'https://jobs.lever.co/step/0a1b2c3d/apply'), 'Step');
  const ld = (name, url = 'https://jobs.example.com/job/1') => {
    const job = { '@type': 'JobPosting', title: 'Analyst', description: PARAGRAPH, hiringOrganization: { name } };
    const page = `<html><head><script type="application/ld+json">${JSON.stringify(job)}</script></head></html>`;
    return jp.fromHtml(page, url).company;
  };
  for (const firm of [
    'PageGroup',
    'ApplyBoard',
    'Insight Global',
    'World Food Programme',
    'innocent drinks',
    'we are social',
    'Developer Express',
    'Bright HR',
    '1789 Capital Management',
    '365 Retail Markets',
  ])
    assert.equal(ld(firm), firm);
  assert.equal(ld('3003 Accenture (UK) Limited Company'), 'Accenture (UK) Limited Company');
  assert.equal(ld('Hiscox External Careers'), 'Hiscox');
  assert.equal(ld('Unite Students'), 'Unite Students');
  // Bank of America's own words, with its capital "At".
  const ghr = 'https://ghr.wd1.myworkdayjobs.com/en-US/lateral/job/London/Analyst_1/apply';
  const at = '<img class="logo" alt="Bank of America"><p>At Bank of America, we are guided by a common purpose.</p>';
  assert.equal(named('Analyst', ghr, at), 'Bank of America');
  // Balyasny's page on Salesforce: its logo, and the link round it.
  const home = '<header><a href="/"><span>Balyasny Asset Management Homepage</span>';
  const logo = '<img alt="Balyasny Asset Management Logo"></a></header>';
  assert.equal(
    named('Job Detail', 'https://bambusdev.my.site.com/s/details?jobReq=x', home + logo),
    'Balyasny Asset Management',
  );
});

test('whose job: Oracle’s tab says whose careers site it is, and is all that its form says', () => {
  const at = 'https://egup.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/20284865/apply/email';
  const body = '<h1>Are You Still With Us?</h1><h2>Job application form</h2>';
  for (const [tab, firm] of [
    ['Placement Student - Software Engineering - Vertiv Careers', 'Vertiv'],
    ['Technology Summer Internship 2027 - Nationwide Careers', 'Nationwide'],
    ['2027 London Financial Advisory Industrial Placement - Lazard Student Careers', 'Lazard'],
    ['2027 Graduate Programme - Technology (London) - Bank of England Future Talent - Careers', 'Bank of England'],
    ['Finance Intern - Travelport Candidate Experience site Careers', 'Travelport'],
    ['Audit Intern - BDO USA Campus Careers', 'BDO USA'],
    // Goldman Sachs', GHD's: a site named by nobody.
    ['2027 Summer Analyst - Campus Careers', ''],
    ['Graduate Engineer - Candidate Experience site Careers', ''],
    ['Summer Analyst - Global Markets Careers', ''],
    ['Software Engineer - London - Careers', ''],
  ])
    assert.equal(named(tab, at, body), firm, tab);
  const site = '<meta property="og:site_name" content="Lazard Student">';
  assert.equal(named('Financial Advisory Placement', at, '<h1>Financial Advisory Placement</h1>', site), 'Lazard');
  // A Workday board whose own name says what its tenant does is that firm's; a code alone is nobody's.
  const step = (path) => named('Create Account', `https://${path}/job/London/Intern_R1/apply/applyManually`);
  assert.equal(step('vanguard.wd5.myworkdayjobs.com/en-US/vanguard_external'), 'Vanguard');
  assert.equal(
    step('clearwateranalytics.wd1.myworkdayjobs.com/en-US/Clearwater_Analytics_Careers'),
    'Clearwater Analytics',
  );
  for (const path of ['osv-cci.wd1.myworkdayjobs.com/en-US/CCICareers', 'cat.wd5.myworkdayjobs.com/en-GB/External'])
    assert.equal(step(path), '', path);
});

test('whose job: the name in use before the one in the small print, and the whole of it', () => {
  // Koch: its tab's "Login | Koch", its © "Koch IP Holdings, LLC". Molson Coors and Allianz likewise.
  const foot = (name) => `<h1>Home Page</h1><footer>© 2026 ${name}. All rights reserved.</footer>`;
  const koch = 'https://koch.avature.net/en_US/careers/Login?jobId=193422';
  assert.equal(named('Login | Koch', koch, foot('Koch IP Holdings, LLC')), 'Koch');
  const allianz = 'https://careers.allianz.com/global/en/job/111201/Allianz-UK-Placement-Student-2027';
  assert.equal(
    named('Placement Student 2027 in Guildford | Underwriting at Allianz', allianz, '<h1>Placement Student 2027</h1>'),
    'Allianz',
  );
  // Greenhouse's boards of GSA Capital ("GSA") and Battery Ventures ("Battery").
  const gh = (slug, firm, says) =>
    named(
      `Job Application for Intern at ${firm}`,
      `https://job-boards.greenhouse.io/${slug}/jobs/1`,
      `<h1>Intern</h1><p>${says}</p>`,
    );
  assert.equal(
    gh('gsacapital', 'GSA', 'Research at GSA Capital means combining creativity and rigour.'),
    'GSA Capital',
  );
  assert.equal(
    gh('batteryventures', 'Battery', 'Who is Battery: Battery Ventures is a global firm.'),
    'Battery Ventures',
  );
  // RPC's logo is "rpc-logo", its tab "RPC - Careers".
  const rpc = '<div class="logo"><img alt="rpc-logo"></div>' + foot('Reynolds Porter Chamberlain LLP');
  assert.equal(named('RPC - Careers', 'https://fsr.cvmailuk.com/rpc/main.cfm?page=login', rpc), 'RPC');
  // CFC's programme is no firm: "New Application | CFC Cyber Security Industrial Placement - 2027 | Solis Careers".
  const cfc = 'https://cfc.pinpointhq.com/en/postings/496db543-36c7-4fc8-bc7d-a4ca5b32334a/applications/new';
  const tab = 'New Application | CFC Cyber Security Industrial Placement - 2027 | Solis Careers';
  assert.equal(named(tab, cfc, '<div class="logo"><img alt="CFC - Home"></div><h2>Apply</h2>'), 'CFC');
  // A department is no firm, nor a part of the site.
  for (const no of [
    'Quantitative Research',
    'Global Markets',
    'Corporate Finance',
    'Investment Banking',
    'Work Experience',
  ])
    assert.equal(jp.cleanCompany(no), '', no);
  assert.equal(named('Internship', 'https://studio.brand.example/jobs/1', '<p>Join our Studio in London.</p>'), '');
});

test('whose job: a name somebody wrote goes before one worked out from an address', () => {
  const guess = { company: 'Mwtechgrad', companyGuessed: true };
  assert.equal(jp.employerOf(guess, { company: 'Marshall Wace' }, null), 'Marshall Wace');
  assert.equal(jp.employerOf(guess, { company: '' }, { company: 'Marshall Wace' }), 'Marshall Wace');
  assert.equal(jp.employerOf(guess, { company: '' }, null), 'Mwtechgrad');
  assert.equal(jp.employerOf({ company: 'Oliver Wyman' }, { company: 'Marsh McLennan' }, null), 'Oliver Wyman');
  assert.equal(jp.employerOf(null, {}, null), '');
});

/* ------------------------------------------------------ is it closed? */

const shows = (body, { title = '', lang = 'en-GB', head = '' } = {}) =>
  parseHTML(
    `<!doctype html><html lang="${lang}"><head><title>${title}</title>${head}</head><body>${body}</body></html>`,
  ).document;
const ADVERT = `<h2>What you’ll do</h2>${'<p>You will build models with the team, present what you find and be taught how the desk works each week.</p>'.repeat(6)}`;

// What closed jobs' pages showed in December 2026 (Trackr's open links, trimmed), and what is read of it.
const CLOSED = {
  'Teamtailor (Dare), over the whole advert and its data': [
    'https://careers.dare.global/jobs/8360237-graduate-trading-analyst?utm_source=Trackr',
    `<main><h1>Graduate Trading Analyst</h1><h2 class="font-company-header text-2xl">This position is no longer active</h2><p>Either the position was filled, or the ad has expired.</p><h3>Trading Summer Internship 2027</h3>${ADVERT}</main>`,
    'This position is no longer active',
  ],
  'EY, in small print under the role': [
    'https://ukstudents.ey.com/?jobs=%26program%5B%5D%3D41&paged=0',
    `<main><h1>EY UK Early Careers</h1><div role="tab"><h3>Audit Summer Internship – July 2027 intake</h3><p><em>Applications for this role are closed.</em> Explore this role and join our talent community</p></div>${ADVERT}</main>`,
    'Applications for this role are closed.',
  ],
  'tal.net (Morgan Stanley), at the foot of a long page': [
    'https://morganstanley.tal.net/vx/lang-en-GB/candidate/so/pm/1/pl/1/opp/22345-2027-Off-cycle-Internship/en-GB',
    `<h1>2027 Investment Management Off-cycle Internship</h1>${ADVERT}<span>Job Level Intern Program <strong>This program is no longer active.</strong></span>`,
    'This program is no longer active.',
  ],
  'GIC, by the programme’s name': [
    'https://gic.careers/programmes/gic-internship-programme/?utm_source=Trackr',
    `<h1>GIC Internship Programme</h1><div><p class="has-text-inverted-color">Applications for 2027 GIC Internship Programme are now closed.</p></div>${ADVERT}<a href="/apply-tips">How to apply</a>`,
    'Applications for 2027 GIC Internship Programme are now closed.',
  ],
  'Legal & General, over a list of other roles': [
    'https://careers.legalandgeneral.com/job/graduate-investment-programme-london-2027-in-london-jid-9448',
    '<h2>This vacancy has now expired. Please see similar roles below...</h2><ul><li><h3><a href="/job/data-analyst-in-hove-jid-9501">Data Analyst</a></h3><a href="/job/data-analyst-in-hove-jid-9501/apply">Apply</a></li><li><h3><a href="/job/actuary-in-hove-jid-9502">Actuary</a></h3></li><li><h3><a href="/job/underwriter-in-hove-jid-9503">Underwriter</a></h3></li></ul>',
    'This vacancy has now expired.',
  ],
  'SuccessFactors (HSBC, TfL, National Grid), with its search boxes': [
    'https://apply.careers.hsbc.com/emergingtalent/job/Sheffield-Tech-Insight-Programme-S1-4NB/1376923057/',
    '<div role="main"><p><strong>Sorry, this position has been filled.</strong></p><form><input name="q" placeholder="Search by Keyword"><input name="locationsearch" placeholder="Search by Location"><select name="optionsFacetsDD_country"></select><select name="optionsFacetsDD_department"></select></form></div>',
    'Sorry, this position has been filled.',
  ],
  'Salesforce (Xeinadin), a message in a table': [
    'https://xeinadin.my.salesforce-sites.com/recruit/fRecruit__ApplyJob?vacancyNo=VN2565',
    '<h2>Job Details:</h2><table role="presentation"><tr><td>Error:</td><td><div class="messageText">That job is no longer open for applications.</div></td></tr></table>',
    'That job is no longer open for applications.',
  ],
  'current-vacancies (Energia), in a label over a sign-in': [
    'https://energiagroup.current-vacancies.com/Jobs/Advert/4377746?cid=1964&t=Trading-Placement',
    `<h1>Trading Placement</h1><div><label>Sorry - this vacancy is no longer available.</label><p>Your email address (required) <input type="email"></p><button>Apply Now</button></div>${ADVERT}`,
    'Sorry - this vacancy is no longer available.',
  ],
  'ATS (Arbuthnot Latham), with a condition after it': [
    'https://careers.arbuthnotlatham.co.uk/vacancies/2907/lending-apprenticeship-2027.html',
    "<h3><span>Sorry, we couldn't find the vacancy you are looking for. If you bookmarked this page, this vacancy may have expired. Please remove it.</span></h3>",
    "Sorry, we couldn't find the vacancy you are looking for.",
  ],
  Oracle: [
    'https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210775295',
    '<h1>This job is no longer available.</h1><p>Browse other jobs.</p>',
    'This job is no longer available.',
  ],
  Apple: [
    'https://jobs.apple.com/en-gb/details/200696753-2114/software-engineer-internship',
    '<h1>Page not found.</h1><p>Sorry, this role does not exist or is no longer available.</p>',
    'Sorry, this role does not exist or is no longer available.',
  ],
  'an employer in the first person': [
    'https://careers.example.com/jobs/4521-summer-analyst',
    `<h1>Summer Analyst</h1><p>We are no longer accepting applications for this role.</p>${ADVERT}`,
    'We are no longer accepting applications for this role.',
  ],
  'a job that takes none': [
    'https://careers.example.com/jobs/4521-summer-analyst',
    `<h1>Summer Analyst</h1><div role="alert">This job isn’t accepting applications any more.</div>${ADVERT}`,
    'This job isn’t accepting applications any more.',
  ],
  'the day it closed': [
    'https://careers.example.com/jobs/4521-summer-analyst',
    `<h1>Summer Analyst</h1><p>This vacancy closed on 29 November 2026.</p>${ADVERT}`,
    'This vacancy closed on 29 November 2026.',
  ],
  'said bare, on a job’s own page with no way to apply': [
    'https://careers.example.com/jobs/4521-summer-analyst',
    `<h1>Summer Analyst</h1><p>Applications are now closed.</p>${ADVERT}`,
    'Applications are now closed.',
  ],
  'a badge': [
    'https://careers.example.com/jobs/4521-summer-analyst',
    `<h1>Summer Analyst</h1><span>Job closed</span>${ADVERT}`,
    'Job closed',
  ],
  German: [
    'https://karriere.example.de/stellen/4521-praktikum',
    '<h1>Praktikum Data Science</h1><p>Diese Stelle ist leider nicht mehr verfügbar.</p>',
    'Diese Stelle ist leider nicht mehr verfügbar.',
  ],
  French: [
    'https://carrieres.example.fr/offres/4521-stage-analyste',
    '<h1>Stage Analyste</h1><p>Cette offre n’est plus disponible.</p>',
    'Cette offre n’est plus disponible.',
  ],
};

test('closed: a job’s page says so in its own words, wherever on it they are', () => {
  for (const [name, [url, body, quote]] of Object.entries(CLOSED))
    assert.deepEqual(jp.closedHere(shows(body), url), { quote, how: 'words' }, name);
});

const FORM =
  '<form><label>First name <input name="first_name"></label><label>Last name <input name="last_name"></label><label>Email <input type="email" name="email"></label><label>CV <input type="file" name="cv"></label><button>Submit application</button></form>';
test('closed: never by what is hidden, may be, was another’s, or stands over an application form', () => {
  const url = 'https://careers.example.com/jobs/4521-vacation-scheme';
  const h1 = '<h1>Vacation Scheme</h1>';
  for (const [name, body, at = url] of [
    [
      'Phenom’s hidden template (NERA, PwC, Thales), an open job',
      `${h1}<a href="/apply">Apply Now</a><div style="display:none"><h2>We're sorry… the job you are trying to apply for has been filled.</h2><p>Maybe you would like to consider the Categories below :</p></div>${ADVERT}`,
      'https://careers.marsh.com/global/en/job/R_363208/NERA-Summer-Intern-2027-London',
    ],
    [
      'UBS’s hidden template',
      `${h1}<button>Easy Apply</button><div hidden>The job posting you are looking for has expired or the position has already been filled.</div>${ADVERT}`,
    ],
    [
      'Lidl’s “once”',
      `${h1}<p>Once a vacancy has closed, we are unable to consider further applications, so please submit yours soon.</p>${ADVERT}`,
    ],
    [
      'Nomura’s “when”',
      `${h1}<p>We recruit on a rolling basis and therefore reserve the right to close the vacancy when all the roles have been filled.</p>${ADVERT}`,
    ],
    [
      'Trowers’ “once the deadline has passed”',
      `${h1}<p>You will hear whether you have been successful after this initial stage once the vacancy deadline has passed, as we do not recruit on a rolling basis.</p>${ADVERT}`,
    ],
    [
      'AllHires’ table of deadlines',
      '<h3>Deadlines</h3><table><tr><th>Scheme</th><th>Deadline</th></tr><tr><td>Open Day 2026</td><td>Deadline passed</td></tr><tr><td>Training Contract</td><td>02/04/2027</td></tr></table>',
      'https://hfw.grad.allhires.com/app/',
    ],
    [
      'Squire Patton Boggs’ open days',
      `<h1>Trainee solicitor programme</h1><p>Applications for our 2026 open days are now closed.</p>${ADVERT}`,
    ],
    [
      'last year’s, and when this year’s open',
      `<h1>Vacation Scheme 2028</h1><p>Applications for our 2027 vacation scheme are now closed.</p>${ADVERT}`,
    ],
    ['said bare beside a way to apply', `${h1}<p>Applications are now closed.</p><a href="/apply/22">Apply now</a>`],
    [
      'said bare on no job’s page',
      '<h1>Early careers</h1><p>Applications are now closed.</p>',
      'https://example.com/early-careers',
    ],
    [
      'of each of several jobs',
      `<h1>Our roles</h1><ul><li><h3>Analyst</h3>This job is closed.</li><li><h3>Trader</h3>Open</li></ul>`,
    ],
    ['agencies’', `${h1}<p>This vacancy is closed to recruitment agencies.</p>${ADVERT}`],
    ['by post', `${h1}<p>We are no longer accepting paper applications.</p>${ADVERT}`],
    ['by email', `${h1}<p>We are no longer accepting applications by email.</p>${ADVERT}`],
    ['part of it', `${h1}<p>The role is no longer available on a part-time basis.</p>${ADVERT}`],
    [
      'what may be',
      `${h1}<p>This advert may be closed early.</p><p>The vacancy will be closed when it is filled.</p>${ADVERT}`,
    ],
    [
      'a question',
      `${h1}<details open><summary>Can I apply once this job is closed?</summary>This job is closed.</details>${ADVERT}`,
    ],
    ['a job in the menu', `<nav><p>This job is closed.</p></nav>${h1}${ADVERT}`],
    ['over its own form', `${h1}<p>This position is no longer active.</p>${FORM}`],
    ['a page that is no job’s', '<h1>Page not found</h1>', 'https://example.com/training-contracts'],
    ['a glitch', '<h1>Something went wrong</h1><p>Please refresh the page.</p>'],
    ['a posting still open', `${h1}<a href="/apply/22">Apply now</a>${ADVERT}`],
  ])
    assert.equal(jp.closedHere(shows(body), at), null, name);
});

test('closed: the board’s own redirect, and a job’s page that isn’t there', () => {
  const drw = 'https://job-boards.greenhouse.io/drweng?error=true';
  const list = '<h1>Current openings at DRW</h1><a href="/drweng/jobs/7012001">Trader</a>';
  assert.deepEqual(jp.closedHere(shows(list), drw), { quote: '', how: 'address' });
  assert.deepEqual(jp.closedHere(shows(`<div>The job you are looking for is no longer open.</div>${list}`), drw), {
    quote: 'The job you are looking for is no longer open.',
    how: 'address',
  });
  for (const url of [
    'https://apply.workable.com/grayce/?not_found=true',
    'https://careers-gtsx.icims.com/jobs/search?ss=1&notFound=1&in_iframe=1',
  ])
    assert.equal(jp.closedHere(shows(list), url)?.how, 'address', url);
  // The same words in any other site's address say nothing of a job.
  assert.equal(jp.closedHere(shows(list), 'https://careers.example.com/jobs?error=true'), null);
  // Workday, whose posting is a page that "doesn’t exist".
  const bp = 'https://bpinternational.wd3.myworkdayjobs.com/en-US/bpCareers/job/London/Trading-Intern_RQ116634';
  const message = '<div data-automation-id="errorMessage">The page you are looking for doesn’t exist.</div>';
  const said = { quote: 'The page you are looking for doesn’t exist.', how: 'page' };
  assert.deepEqual(jp.closedHere(shows(message), bp), said);
  assert.deepEqual(jp.closedHere(shows(message), `${bp}/apply/applyManually`), said);
  assert.equal(jp.closedHere(shows(message), 'https://bpinternational.wd3.myworkdayjobs.com/en-US/bpCareers'), null);
  // Lever, by its tab's title.
  const lever = 'https://jobs.lever.co/cirrus/6ed76ce8-4156-4b60-b120-403538bd66cd';
  const page404 =
    '<h2>Sorry, we couldn’t find anything here</h2><p>The job posting you’re looking for might have closed, or it has been removed. (404 error)</p>';
  assert.deepEqual(jp.closedHere(shows(page404, { title: 'Not found – 404 error' }), lever), {
    quote: 'Not found – 404 error',
    how: 'page',
  });
});

test('closed: a day gone by is only a doubt, said apart', () => {
  const now = new Date(2026, 11, 23, 15).getTime();
  const past = (body, head = '') => jp.pastClose(shows(body, { head }), 'https://acme.example/jobs/1', now);
  assert.equal(past('<p>Applications close on 29 November 2026.</p>'), '2026-11-29');
  assert.equal(past('<p>The closing date is 30th October 2026</p>'), '2026-10-30');
  assert.equal(past('<p>Deadline: 1 December 2026</p>'), '2026-12-01');
  assert.equal(past('<p>Please apply by November 30, 2026.</p>'), '2026-11-30');
  const ld = (o) =>
    `<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Intern', description: 'x', ...o })}</script>`;
  assert.equal(past('', ld({ validThrough: '2026-11-29T23:59:00' })), '2026-11-29');
  // The site's own guess, so many days after it was posted; one still ahead; today; another of the page's dates ahead.
  assert.equal(past('', ld({ validThrough: '2026-11-29', datePosted: '2026-10-30' })), '');
  assert.equal(past('', ld({ validThrough: '2027-01-29' })), '');
  assert.equal(past('<p>Applications close on 23 December 2026.</p>'), '');
  assert.equal(past('<p>Applications close on 29 November 2026.</p><p>Applications close on 9 January 2027.</p>'), '');
  // Not a day of the programme, a day that could be two, one without its year, or of something else.
  for (const s of [
    'The internship ends on 29 November 2026.',
    'Applications close on 11/12/2026.',
    'Applications close on 29 November.',
    'Applications for our open days close on 29 November 2026.',
    'Applications opened on 1 September 2026.',
  ])
    assert.equal(past(`<p>${s}</p>`), s.includes('11/12') ? '2026-12-11' : '', s);
});

test('Workday’s own data: its last day is the one before its endDate, and one that takes no more is closed', () => {
  const url = 'https://gresearch.wd103.myworkdayjobs.com/G-Research/job/London-UK/Quant-Research-Internship_R3691';
  const day = (n) => {
    const d = new Date(Date.now() + n * 86400000);
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, '0')).join('-');
  };
  const posting = (o) => {
    const data = json('api-workday.json');
    Object.assign(data.jobPostingInfo, o);
    return jp.fromApi('workday', data, url);
  };
  assert.equal(posting({ endDate: day(20) }).closes, day(19));
  assert.equal(posting({ endDate: day(31), startDate: day(0) }).closes, day(30), 'the employer’s own, never a guess');
  assert.equal('closes' in posting({}), false);
  assert.equal('closes' in posting({ endDate: day(0) }), false, 'gone by');
  assert.equal('closes' in posting({ endDate: 'soon' }), false);
  assert.equal(posting({ canApply: false }).closed, true);
  assert.equal('closed' in posting({}), false);
  // What it answers for a job it no longer shows, and for one there never was.
  const not = (code, status) => jp.closedInApi('workday', { errorCode: code, httpStatus: status }, status);
  assert.equal(not('S22', 403), true);
  assert.equal(not('S21', 404), false);
  assert.equal(jp.closedInApi('workday', null, 403), false, 'a refusal of its own');
  assert.equal(jp.closedInApi('greenhouse', { errorCode: 'S22' }, 403), false);
  assert.equal(jp.closedInApi('workday', { jobPostingInfo: { canApply: false } }, 200), true);
  assert.equal(jp.closedInApi('workday', { jobPostingInfo: { canApply: true } }, 200), false);
});

test('find: a job Workday still has but shows no more is said to be closed, not lost', async () => {
  const url =
    'https://gresearch.wd103.myworkdayjobs.com/en-US/G-Research/job/London-UK/Quant-Research-Internship_R3691/apply';
  const ctx = { url, host: new URL(url).hostname, ats: jp.ats(url), title: '', company: '', jobIds: [], links: [] };
  const answer = (status, body) => async (to) => ({
    ok: false,
    status,
    url: to,
    headers: { get: () => 'application/json' },
    text: async () => JSON.stringify(body),
  });
  const S22 = { errorCode: 'S22', httpStatus: 403, message: 'permission denied', messageParams: {} };
  const closed = await jp.find(ctx, { fetch: answer(403, S22) });
  assert.equal(closed.posting, null);
  assert.match(closed.reasons.join('; '), /says this job is closed or no longer available/);
  const lost = await jp.find(ctx, { fetch: answer(404, { errorCode: 'S21', httpStatus: 404 }) });
  assert.doesNotMatch(lost.reasons.join('; '), /closed/);
});

test('closed: what the person is told, in the page’s own words', () => {
  assert.equal(
    jp.closedText({ quote: 'Sorry, this position has been filled.', how: 'words' }),
    'This job is closed: the page says “Sorry, this position has been filled”.',
  );
  assert.equal(
    jp.closedText({ quote: 'The page you are looking for doesn’t exist.', how: 'page' }),
    'This job’s page isn’t there any more: it says “The page you are looking for doesn’t exist”.',
  );
  assert.equal(
    jp.closedText({ quote: '', how: 'address' }),
    'This job is closed: its job board sent you on to the jobs it has now.',
  );
});

test('a page’s own way to its application: to one begun before too, never a word about applying', () => {
  const link = (text) =>
    jp.applyLink(shows(`<main><a href="/apply/22">${text}</a></main>`), 'https://acme.example/jobs/22');
  for (const text of [
    'Apply now',
    'Continue Application', // (a Workday posting you left half done)
    'Continue your application',
    'Resume your application',
    'Finish your application',
    'Finish application',
    'Start my application',
  ])
    assert.equal(link(text)?.url, 'https://acme.example/apply/22', text);
  for (const text of [
    'Continue',
    'View application',
    'Withdraw your application',
    'How to apply',
    'Track your application',
  ])
    assert.equal(link(text), null, text);
});

test('the sentences a page shows: each paragraph’s own, never what is hidden or in its scripts', () => {
  const { sentencesWith } = globalThis.JTF.util;
  const said = (body) => sentencesWith(shows(body), /closed/i).map((s) => s.text);
  assert.deepEqual(said('<p>Hello. This job is <b>closed</b>. Bye.</p>'), ['Hello.', 'This job is closed.', 'Bye.']);
  assert.deepEqual(said('<div>Role <span>Job closed</span><p>About us</p></div>'), ['Job closed']);
  assert.deepEqual(said('<div>Job closed<p>About us</p></div>'), ['Job closed']);
  assert.deepEqual(said('<script>"Job closed"</script><p hidden>Job closed</p><template>Job closed</template>'), []);
});

test('the day a text writes: one, none, or two it could be', () => {
  const now = new Date(2026, 11, 23, 15).getTime();
  const days = (text, o) =>
    globalThis.JTF.util.daysIn(text, { now, ...o }).map((t) => new Date(t).toLocaleDateString('en-CA'));
  assert.deepEqual(days('on December 3, 2026'), ['2026-12-03']);
  assert.deepEqual(days('3rd of December 2026'), ['2026-12-03']);
  assert.deepEqual(days('3 Sept 2026'), ['2026-09-03']);
  assert.deepEqual(days('2026-12-03T10:00'), ['2026-12-03']);
  assert.deepEqual(days('03/12/2026'), ['2026-12-03', '2026-03-12']);
  assert.deepEqual(days('03/12/2026', { lang: 'en-GB' }), ['2026-12-03']);
  assert.deepEqual(days('12/03/2026', { lang: 'en-US' }), ['2026-12-03']);
  assert.deepEqual(days('23.12.2026', { lang: 'de' }), ['2026-12-23']);
  assert.deepEqual(days('12/25/2026'), ['2026-12-25']);
  assert.deepEqual(days('25/12/2026', { past: true }), [], 'still ahead');
  // Without its year: the last one gone by, for what is past; nothing for what may be ahead.
  assert.deepEqual(days('on 3 December', { past: true }), ['2026-12-03']);
  assert.deepEqual(days('on 30 December', { past: true }), ['2025-12-30']);
  assert.deepEqual(days('on 3 December'), []);
  for (const none of ['31 February 2026', 'in December 2026', 'you may 3 times', '1.5.2'])
    assert.deepEqual(days(none), [], none);
});
