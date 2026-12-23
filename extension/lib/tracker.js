/*
 * JobToFill — the application tracker: how far each application you filled got, read from the employers' emails in
 * your inbox (Settings › Application log › "Follow my applications in my inbox", off unless switched on).
 *
 *   employerOf(app)                 → { company, role, slug, forms, caps, domains }  who an application is with
 *   namedIn(text, employer)         → where a text names an employer, in its words: "Optiver", or ''
 *   sameApplication(a, b, now)      → is `b` (a new fill, or a later entry) the application `a` logged?
 *   findApplication(apps, b, now)   → which entry a new fill belongs to (its index), the surest first; -1 for none
 *   mergeApps(a, b)                 → two entries of one application as one, with the richest of each
 *   mergeDuplicates(apps, now)      → { list, moved: { [id]: id kept }, copies } the log with one entry per application
 *   keeper(apps, id)                → the entry an id stands for: its own, or the one it was merged into
 *   restore(app, now)               → an old attempt taken back out by hand, for good
 *   takeBack(apps, { was, now })    → the log with one change undone, and all that has happened since kept
 *   real(app), weak(app)            → any sign it is a real application; a fill that was hardly one
 *   next(app, { now, closes })      → what it needs from you now: a test to do, one to send, one to chase
 *   takeDate(app, event)            → the application with the date an email gave (event.date, when.read) put in
 *   setDate, doneDate, dropDate, answerDate → a date set by hand, done, removed, chosen of those an email gives
 *   dateState(app, date, now)       → what a date is now: 'due', 'past', 'done', 'ask', 'new', 'instead' or 'aside'
 *   settleDates(app, now)           → the links of tests done and calls long over removed
 *   sentAt(app)                     → when it was sent, as far as is known (0: no sign it was)
 *   knownAs(company, { group })     → the names an employer goes by ("JPMC", "J.P. Morgan"), [] when it has but one
 *   worth(message, apps, { me })    → is a message listed without its body worth reading in full?
 *   plainText(html)                 → an email's body as text, without the thread it quotes
 *   classify({ from, subject, text })  → { kind: 'received'|'test'|'interview'|'offer'|'rejected'|null, detail, quote }
 *   match(message, apps)            → { id, why } | { ambiguous: [ids], why } | null
 *   advance(app, event)             → the application with the email's event recorded and its stage worked out again
 *   setStage(app, stage, now)       → the stage set by hand (it wins over emails before it), or cleared with null
 *   settle(app)                     → stage, reached and stageAt worked out from the events and the hand-set stage
 *   funnel(apps, now)               → how many reached each stage, how many moved on, and the rejections at each
 *   diagnose(apps, now)             → [{ tone, text }] where you're being cut, once there are enough outcomes
 *
 * An application is a log entry (store.addHistory): { id, date (first filled), url, host, title, filled, profile,
 * company, role, location, jobUrl, ats, jobId, events: [{ at, kind, detail, subject, from, quote, messageId }],
 * manual: { stage, at } (set by hand), stage, reached, stageAt, pressed: { at, host } (you pressed what sends it, and
 * nothing has said since that it went or didn't: applied-tabs.js), notes, closes (the day the posting or Trackr says its
 * form closes), dates: [{ id (the email's messageId, or "you:…"), kind: 'test'|'interview'|'offer'|'close', detail, at,
 * ends, allDay, approx, by: 'you'|'email', quote, link, from, set (when it was said), done, ask (the dates it could be),
 * words (how the email put it), mail (its link is in the email), uid (what its calendar file is known by) }], old: { at } (put with the old attempts: filled,
 * and no sign it was ever sent, see housekeeping.js; `again`: the id of a later entry for the same role, `into`: this
 * is the copy of an entry merged into that one), kept (taken back out of them by hand), sentOn (the last fill before an email or you said
 * it was sent, whatever was filled since: sentAt()) }. Whether there was one for a job before is again.js. Stages go filled →
 * applied → test → interview → offer; 'rejected' and 'withdrawn' end one, keeping how far it got in `reached`. An event
 * is an employer's email, or 'sent': the page itself said so after the last button was pressed (applied.js). Pure: no storage, no
 * network; runs in the background, extension pages and Node.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  const STAGES = ['filled', 'applied', 'test', 'interview', 'offer'];
  const OUTCOMES = ['rejected', 'withdrawn'];
  const LABELS = {
    filled: 'Filled',
    applied: 'Applied',
    test: 'Test',
    interview: 'Interview',
    offer: 'Offer',
    rejected: 'Rejected',
    withdrawn: 'Withdrawn',
  };
  // What the confirmation page and each kind of email move an application to.
  const TARGET = {
    sent: 'applied',
    received: 'applied',
    test: 'test',
    interview: 'interview',
    offer: 'offer',
    rejected: 'rejected',
  };
  const HOUR = 3600 * 1000;
  const DAY = 24 * HOUR;
  // No reply this long after applying (and nothing since) is likely a silent rejection, counted apart.
  const SILENT_DAYS = 30;
  // Where you're being cut is said only once this many applications have an outcome.
  const ENOUGH = 5;
  const MAX_EVENTS = 30;
  const QUOTE = 240;

  const rank = (stage) => STAGES.indexOf(stage);
  const str = (v) => (v == null ? '' : String(v)).trim();
  const flat = (s) => str(s).replace(/\s+/g, ' ');
  /** Lower case, accents and punctuation gone, one space between words: "Lloyds Banking Group plc" → "lloyds banking group plc". */
  const fold = (s) =>
    String(s || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/['’‘`]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  const compact = (s) => fold(s).replace(/ /g, '');
  /** Where `needle` stands in `hay` (both folded) as whole words. */
  const has = (hay, needle) => !!needle && ` ${hay} `.includes(` ${needle} `);

  /* ------------------------------------------------------------- employers */

  // Endings that are no part of an employer's name as its emails write it: "Jane Street Capital LLC" is "Jane Street".
  const LEGAL =
    /\s+(ltd|limited|plc|llp|llc|lp|inc|incorporated|corp|corporation|co|company|group|holdings|gmbh|ag|sa|sas|bv|nv|se|international|global|uk|us|usa|europe|emea)$/;
  const SOFT =
    /\s+(capital|partners|management|technologies|technology|securities|investments|advisors|advisers|labs|bank|banking|financial)$/;
  // One-word names that are everyday words: they count only written with a capital, or in the sender's address.
  const COMMON = new Set(
    'man arm one block square apple amazon meta oracle shell visa ford target next three via bank capital'.split(' '),
  );
  // Recruiting and assessment systems that send employers' emails for them: the employer is named in the email.
  const RECRUITING =
    /(^|\.)(greenhouse\.io|greenhouse-mail\.io|lever\.co|ashbyhq\.com|myworkday\.com|myworkdayjobs\.com|workday\.com|smartrecruiters\.com|icims\.com|successfactors\.(com|eu)|sapsf\.(com|eu)|oraclecloud\.com|taleo\.net|jobvite\.com|workable\.com|workablemail\.com|teamtailor\.com|teamtailor-mail\.com|personio\.(de|com)|recruitee\.com|bamboohr\.com|breezy\.hr|pinpointhq\.com|beapplied\.com|eightfold\.ai|phenompeople\.com|avature\.net|tal\.net|oleeo\.com|cezanneondemand\.com|dayforcehcm\.com|ultipro\.com|ukg\.com|jazzhr\.com|rippling\.com|hibob\.com|gem\.com|goodtime\.io|calendly\.com)$/i;
  // The assessment systems among them, where a test is taken (when.js opens a link to one of these).
  const TESTS =
    /(^|\.)(hackerrank\.com|hackerrankforwork\.com|codility\.com|codesignal\.com|hirevue\.com|shl\.com|pymetrics\.(ai|com)|arcticshores\.com|cappfinity\.com|sovaassessment\.com|talogy\.com|testgorilla\.com|karat\.(com|io)|mettl\.com|harver\.com|cut-e\.com|wonderlic\.com|criteriacorp\.com|vervoe\.com|sonru\.com|modernhire\.com|tazio\.co\.uk|clevry\.com|aon\.com|amcat\.com|myamcat\.com|coderpad\.io)$/i;
  const SYSTEMS = new RegExp(`${RECRUITING.source}|${TESTS.source}`, 'i');
  // Hosts that are a recruiting system's, where the employer is the first label or the path's first part.
  const ATS_SLUG = [
    [/(^|\.)greenhouse\.io$/i, (u) => u.searchParams.get('for') || part(u, 0, /^(embed|jobs)$/)],
    [/^jobs\.(eu\.)?lever\.co$/i, (u) => part(u, 0)],
    [/^jobs\.ashbyhq\.com$/i, (u) => part(u, 0)],
    [/^(jobs|careers)\.smartrecruiters\.com$/i, (u) => part(u, 0)],
    [/^apply\.workable\.com$/i, (u) => part(u, 0)],
    [/^jobs\.jobvite\.com$/i, (u) => part(u, 0)],
    [/(^|\.)successfactors\.(com|eu)$|(^|\.)sapsf\.(com|eu)$/i, (u) => u.searchParams.get('company')],
    [/^careers-([a-z0-9-]+)\.icims\.com$/i, (u) => u.hostname.match(/^careers-([a-z0-9-]+)\./i)[1]],
    [
      /\.(myworkdayjobs\.com|myworkday\.com|teamtailor\.com|recruitee\.com|bamboohr\.com|pinpointhq\.com|breezy\.hr|tal\.net|avature\.net|icims\.com|workable\.com|personio\.(de|com))$/i,
      (u) => u.hostname.split('.')[0],
    ],
  ];

  // One employer under two names, neither of them in the other.
  const KNOWN_AS = [
    ['PwC', 'PricewaterhouseCoopers'],
    ['EY', 'Ernst & Young'],
    ['BofA', 'Bank of America', 'Merrill Lynch'],
    ['JPMorgan', 'J.P. Morgan', 'JPMorganChase', 'JPMC'],
    ['Goldman Sachs', 'Goldman'],
    ['Citi', 'Citigroup', 'Citibank'],
    ['RBC', 'Royal Bank of Canada'],
    ['BNY', 'BNY Mellon', 'Bank of New York Mellon'],
    ['Société Générale', 'SocGen'],
    ['LSEG', 'London Stock Exchange Group'],
    ['SIG', 'Susquehanna'],
    ['BCG', 'Boston Consulting Group'],
    ['GSK', 'GlaxoSmithKline'],
    ['P&G', 'Procter & Gamble'],
    ['JLR', 'Jaguar Land Rover'],
    ['JLL', 'Jones Lang LaSalle'],
    ['TfL', 'Transport for London'],
    ['Octopus Energy', 'Octoenergy'],
    ['Amazon', 'AWS'],
  ];
  // Firms of one group: either's name may stand on the other's form, but each hires for itself.
  const GROUPS = [
    ['UBS', 'Credit Suisse'],
    ['JLL', 'LaSalle'],
    ['TikTok', 'ByteDance'],
    ['Google', 'Alphabet', 'DeepMind', 'YouTube'],
    ['Meta', 'Facebook', 'Instagram', 'WhatsApp'],
    ['Microsoft', 'GitHub', 'LinkedIn'],
  ];

  /** The names an employer goes by, its own among them ("JPMC", "J.P. Morgan"); `group`: its sister firms' too. */
  function knownAs(company, { group = false } = {}) {
    // ("JP Morgan Asset Management" starts with one of them, however it is spaced.)
    const starts = fold(company)
      .split(' ')
      .map((w, i, all) => all.slice(0, i + 1).join(''));
    const rows = group ? [...KNOWN_AS, ...GROUPS] : KNOWN_AS;
    return [...new Set(rows.filter((names) => names.some((n) => starts.includes(compact(n)))).flat())];
  }

  /** The path's part at `i`, unless it is one of `skip`'s ("embed", "jobs"). */
  function part(u, i, skip) {
    const parts = u.pathname.split('/').filter(Boolean);
    const p = parts[i] || '';
    return skip && skip.test(p) ? '' : decodeURIComponent(p);
  }

  const urlOf = (s) => {
    try {
      return new URL(String(s || ''));
    } catch (err) {
      return null;
    }
  };

  /** The employer's slug in a recruiting system's address (boards.greenhouse.io/janestreet → "janestreet"), or ''. */
  function slugOf(url) {
    const u = urlOf(url);
    if (!u) return '';
    for (const [re, read] of ATS_SLUG)
      if (re.test(u.hostname)) {
        const s = str(read(u)).replace(/^(careers|jobs|www)-?/i, '');
        return /^(wd\d+|www|jobs|careers|apply|boards|job-boards)$/i.test(s) ? '' : compact(s);
      }
    return '';
  }

  /** "careers.janestreet.com" → "janestreet.com"; a recruiting system's host → ''. */
  function ownDomain(url) {
    const u = urlOf(url);
    if (!u || SYSTEMS.test(u.hostname) || ATS_SLUG.some(([re]) => re.test(u.hostname))) return '';
    const labels = u.hostname
      .toLowerCase()
      .replace(/^www\./, '')
      .split('.');
    const keep = labels.length > 2 && /^(co|com|org|ac|gov|net|ltd|plc)$/.test(labels[labels.length - 2]) ? 3 : 2;
    return labels.slice(-keep).join('.');
  }

  /**
   * An employer's name and the role from a page title, for an entry logged before either was kept, or whose page was gone
   * before it could be read: Greenhouse's "Job Application for Software Engineer Intern at Jane Street", Lever's "Jane
   * Street - Software Engineer Intern", and the other way round, "Data Engineer | Acme Capital careers". `known`: the
   * employer, where the entry has it.
   */
  function fromTitle(title, known = '') {
    const t = flat(title).replace(/^apply\s*[:–—-]\s+/i, '');
    let m = t.match(
      /^(?:job application for |apply for |application for |apply to )?(.+?) at ([^|–—]+?)(?:\s*[|–—].*)?$/i,
    );
    if (m) return { role: m[1], company: m[2] };
    m = t.match(/^(.{2,80}?)\s+[-–—|]\s+(.+)$/);
    if (!m) return { company: '', role: '' };
    const [, first, rest] = m;
    const [second] = rest.split(/\s+[-–—|]\s+/);
    const firm = second.replace(/\s+(?:careers?|jobs)$/i, '');
    const isFirm = (s) => !!known && nameForms(known).includes(nameForms(s)[0]);
    const isRole = (s) => ROLE_WORD.test(fold(s)) && !roleWords(s).every((w) => EVERY.test(w));
    const roleFirst = isFirm(firm) || (!isFirm(first) && isRole(first) && !isRole(rest));
    return roleFirst ? { role: first, company: firm } : { company: first, role: rest };
  }

  /**
   * An employer's name as its emails could write it: "Jane Street Capital LLC" → ["jane street capital", "jane street"].
   * `legal`: the legal endings alone dropped, which leaves an employer's own name ("Citadel Securities" isn't Citadel).
   */
  function nameForms(name, { legal = false } = {}) {
    let f = fold(name).replace(/^the /, '');
    const out = [f];
    // One ending at a time: "Lloyds Banking Group" is also "Lloyds Banking" and "Lloyds".
    for (let k = 0; k < 4; k++) {
      const next = legal || LEGAL.test(f) ? f.replace(LEGAL, '') : f.replace(SOFT, '');
      if (next === f || !next) break;
      out.push((f = next));
    }
    return [...new Set(out.filter((x) => x.length >= 2))];
  }

  /**
   * Who an application is with: { company, role, slug (the recruiting system's or the site's label), forms (its names,
   * folded, of more than one word or one long uncommon word), caps (one-word names that count only capitalised: "Man",
   * "Arm"), domains }.
   */
  function employerOf(app) {
    const a = app || {};
    const titled = fromTitle(a.title, a.company);
    const company = flat(a.company) || flat(titled.company);
    const role = flat(a.role) || flat(mailedRole(a)) || flat(titled.role);
    const slug = slugOf(a.url) || slugOf(a.jobUrl) || compact(str(a.atsCompany));
    const domains = [...new Set([ownDomain(a.url), ownDomain(a.jobUrl)].filter(Boolean))];
    const forms = [];
    const caps = [];
    for (const f of nameForms(company))
      if (f.includes(' ') || (f.length >= 4 && !COMMON.has(f))) forms.push(f);
      else if (f.length >= 2) caps.push(f);
    const label = domains.length ? domains[0].split('.')[0] : '';
    return { company: company || titleCase(slug || label), role, slug: slug || label, forms, caps, domains };
  }

  /** "janestreet" → "Janestreet": a slug as a name, when there is nothing better. */
  const titleCase = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');

  // What a step of an application is headed, no role: "My Information", "Education", "Step 2 of 5", "Review".
  const STEP_WORD =
    'information|experience|personal|profile|contact|details?|education|employment|work|qualifications?|skills|questions?|application|apply|review|summary|submit|documents?|uploads?|cv|resume|cover letter|additional|voluntary|self[- ]identif\\w*|equal|diversity|eeo|disclosures?|declarations?|terms|consent|account|sign ?in|log ?in|welcome|step|page|start|confirm\\w*';
  const STEP = new RegExp(`^(?:my |your |the )*(?:${STEP_WORD})\\b`, 'i');
  const ONLY_STEP = new RegExp(`^(?:(?:${STEP_WORD}|my|your|the|and|of|to|form|history|\\d+)\\b[\\s,:&/()]*)+$`, 'i');

  /**
   * Is a heading a step's? Not when it names a job ("Application Support Analyst"), also after a dash ("Information
   * Technology - 12 Month Placement Scheme"), unless all before that is a step's ("My Information - Summer Analyst");
   * nor "Work Experience 2027".
   */
  function isStep(heading) {
    if (!STEP.test(heading) || /^work experience\b.*\b20\d\d\b/i.test(heading)) return false;
    const [first] = heading.split(/[|–—]|\s-\s/);
    return !ROLE_WORD.test(fold(ONLY_STEP.test(first.trim()) ? first : heading));
  }

  /**
   * A role as two pages of one job write it: "Summer Analyst (R-10223)" → "summer analyst". '' for a step's heading.
   */
  function roleKey(role) {
    const r = flat(role);
    if (!r || isStep(r)) return '';
    return fold(
      r.replace(/[([]?\b(?:JR|REQ|R|ID|Ref)?[-_ #.:]*\d{4,}(?!\d)[)\]]?/gi, (m) =>
        /^\W*(?:19|20)\d\d\W*$/.test(m) ? m : ' ',
      ),
    );
  }

  /**
   * Who an entry is with, for telling two apart: { names ("Acme Ltd" and "Acme" share one), loose (also without the
   * "Capital" or "Bank" of a name: "Jane Street Capital"), titled (the name is only its page title's first words, which
   * may be "Application Form"), tenant (the recruiting system's name for it), site (its own site's: never enough by
   * itself, two employers' forms are both on google.com) }.
   */
  function firmOf(a) {
    const e = employerOf(a);
    const said = flat(a.company) || flat(fromTitle(a.title).company);
    const strict = nameForms(said, { legal: true });
    return {
      names: [...new Set([...strict, ...strict.map(compact)])],
      loose: nameForms(said),
      titled: !flat(a.company),
      tenant: slugOf(a.url) || slugOf(a.jobUrl) || compact(str(a.atsCompany)),
      site: e.domains.length ? e.domains[0].split('.')[0] : '',
    };
  }

  /** true, false, or null when it can't be told: one of them names no employer, or only a page's title says so. */
  function sameFirm(x, y) {
    const share = (p, q) => p.some((n) => q.includes(n));
    if (x.tenant && x.tenant === y.tenant) return true;
    const [from, to] = [x, y].map((f) => [f.tenant, f.site].filter(Boolean));
    if (share(x.names, y.names))
      return (x.titled || y.titled) && from.length && to.length && !share(from, to) ? null : true;
    if (x.names.length && y.names.length) return share(x.loose, y.loose) && share(from, to);
    return share([...x.names, ...from], [...y.names, ...to]) || null;
  }

  // Boards whose job numbers are their own across every employer: the same number is the same job, whichever address
  // (acme.com/careers?gh_jid=4412345, job-boards.greenhouse.io/acmeinc/jobs/4412345).
  const SHARED_IDS = /^(greenhouse|lever|ashby|smartrecruiters)$/;

  /**
   * The jobs an entry's addresses and recruiting system name: { own: ["greenhouse acmeinc 4412345", "acme.com r-10223"]
   * (the number where it is used), at: ["greenhouse acmeinc", "acme.com"] (where its form's or its posting's address
   * gives one), shared: ["greenhouse 4412345"] (the board's own numbers) }.
   */
  function jobKeys(a) {
    const own = new Set();
    const at = new Set();
    const shared = new Set();
    const add = (board, tenant, host, id) => {
      if (!id) return '';
      const place = `${board && tenant ? `${board} ${tenant}` : host}`.toLowerCase();
      own.add(`${place} ${id}`.toLowerCase());
      if (SHARED_IDS.test(board || '')) shared.add(`${board} ${id}`.toLowerCase());
      return place;
    };
    for (const url of [a.url, a.jobUrl]) {
      const j = JTF.application ? JTF.application.jobIdentity(url) : {};
      const place = add(j.board, j.tenant, j.host, j.id);
      if (place) at.add(place);
    }
    add(a.ats, a.atsCompany, a.host, str(a.jobId));
    if (a.jobId && a.host) own.add(`${a.host} ${a.jobId}`.toLowerCase());
    return { own: [...own], at: [...at], shared: [...shared] };
  }

  // Words of a location that are no town: "Remote", "Hybrid (3 days in the office)", "Multiple locations".
  const WIDE =
    /^(?:remote|hybrid|office|offices|onsite|site|based|city|greater|area|region|north|south|east|west|central|multiple|various|several|locations?|flexible|anywhere|worldwide|global|europe|emea|apac|united|kingdom|states|days?|week|within|from)$/;
  /** Where a location is: { towns (the metro areas it names), countries, words (what is left, for a town no map has) }. */
  function whereOf(location) {
    const known = whereCache.get(location);
    if (known) return known;
    const named = JTF.geo && str(location) ? JTF.geo.placesIn(location) : [];
    const of = (k) => [...new Set(named.map((p) => p[k]).filter(Boolean))];
    const words = fold(location).split(' ');
    const country = (w) => !!(JTF.geo && JTF.geo.findCountry(w));
    const where = {
      towns: of('metro'),
      countries: of('country'),
      words: words.filter((w) => w.length > 3 && !/\d/.test(w) && !WIDE.test(w) && !country(w)),
    };
    whereCache.set(location, where);
    return where;
  }
  const whereCache = new Map(); // a log names the same few places over and over

  /** Do two locations name different places ("London", "Hong Kong")? Not when one only says it wider ("London", "UK"). */
  function apart(x, y) {
    const differ = (k) => x[k].length > 0 && y[k].length > 0 && !x[k].some((v) => y[k].includes(v));
    if (x.towns.length && y.towns.length) return differ('towns');
    return differ('countries') || differ('words');
  }

  // What comparing two entries needs of each, read once: a log of hundreds is compared with itself every day.
  const read = new WeakMap();
  function facts(a) {
    if (!read.has(a)) {
      const e = employerOf(a);
      const state = settle({ ...a });
      read.set(a, {
        jobs: jobKeys(a),
        firm: firmOf(a),
        role: roleKey(e.role),
        where: whereOf(a.location),
        page: pageOf(a.url),
        sent: state.stage !== 'filled',
        ended: OUTCOMES.includes(state.stage) ? state.stageAt || 0 : 0,
      });
    }
    return read.get(a);
  }

  // How long after its last fill a second one at the same firm for the same role is still that application: sent, a
  // fortnight (a firm's next intake reads the same); never sent, as long as the first can still be seen in the log.
  const AGAIN_DAYS = 14;
  const AGAIN_UNSENT_DAYS = 180;

  /**
   * How `b` (a new fill, or a later entry) is known for the application `a` logged: 'job' (one posting's address, or its
   * number on the same recruiting system, whenever it was), 'name' (the same page within the hour, the same tab carrying
   * on (`sameTab`), or within a fortnight, half a year while `a` was never sent, the same employer and role), or '' when
   * it isn't. Another job's number, its form's or its posting's, another employer, role or office never is; nor is a new
   * fill after an application ended, or the copy of an entry already merged. `trail`: where the tab of the new fill has
   * been, which tells two jobs apart whose form names neither; `stored`: `b` is in the log already, kept apart from `a`
   * when it was filled.
   */
  function tie(a, b, now, { sameTab = false, trail = [], stored = false } = {}) {
    if (!a || !b || (a.old && a.old.into) || (b.old && b.old.into)) return '';
    if (a.profileId && b.profileId ? a.profileId !== b.profileId : a.profile && b.profile && a.profile !== b.profile)
      return '';
    const [x, y] = [facts(a), facts(b)];
    const last = a.updatedAt || a.date || 0;
    if (x.ended && now - Math.max(x.ended, last) > DAY) return '';
    if (a.host && a.host === b.host) {
      if (a.jobId && b.jobId && String(a.jobId) !== String(b.jobId)) return '';
      if (a.atsCompany && b.atsCompany && fold(a.atsCompany) !== fold(b.atsCompany)) return '';
      if (JTF.application?.otherJob(a.url, b.url)) return '';
    }
    const firm = sameFirm(x.firm, y.firm);
    if (y.jobs.own.some((k) => x.jobs.own.includes(k))) return 'job';
    // Two numbers in one place are two jobs ("Global Banking Summer Internship", London and Hong Kong, whose forms share
    // apply.careers.hsbc.com: the postings' addresses say it).
    if (y.jobs.at.some((k) => x.jobs.at.includes(k))) return '';
    if (y.jobs.shared.length && x.jobs.shared.length) {
      const both = y.jobs.shared.some((k) => x.jobs.shared.includes(k));
      if (both && firm !== false) return 'job';
      // Two numbers on one board are two jobs ("Software Engineer Intern", London and New York).
      const boards = new Set(x.jobs.shared.map((k) => k.split(' ')[0]));
      if (!both && y.jobs.shared.some((k) => boards.has(k.split(' ')[0]))) return '';
    }
    const named = !!x.role && !!y.role;
    if (named && (x.role !== y.role || apart(x.where, y.where))) return '';
    const here = !stored && !!a.url && a.url === b.url && now - last < 3600000 && !visitedOther(a, trail, last);
    if (firm === false && !(here && named)) return '';
    // (Once it was sent, a fill that names a job is another's, unless it is this one's by what follows.)
    if (here && !(x.sent && (y.role || y.jobs.own.length))) return 'name';
    if (sameTab) return 'name';
    if (now - last >= (real(a) ? AGAIN_DAYS : AGAIN_UNSENT_DAYS) * DAY) return '';
    // The same posting by its name ("/jobs/product-designer"), or one page with a title of its own. Never a portal's one
    // address for every job (apply.careers.hsbc.com), which doesn't say which.
    const posting = JTF.application?.matches(
      { url: a.url, pageTitle: a.title, at: last },
      { url: b.url, pageTitle: b.title },
      now,
    );
    if (posting) return 'job';
    // Each was sent: twice the same role, at two of its offices.
    return firm && named && !(x.sent && y.sent) ? 'name' : '';
  }

  /** Has a tab been on another job's posting on the site of `a`'s form since that was last filled, at `last`? */
  function visitedOther(a, trail, last) {
    if (!trail.length || !JTF.application) return false;
    const entry = { url: a.url, jobIds: a.jobId ? [a.jobId] : [], posting: { url: a.jobUrl }, tabId: 0, at: last };
    return !JTF.application.matches(entry, { url: a.url, tabId: 0, trail }, last);
  }

  /** Is `b` (a new fill, or a later entry) the application `a` logged? */
  const sameApplication = (a, b, now = Date.now(), opts) => !!tie(a, b, now, opts);

  /**
   * The entry of the log a new fill belongs to, by its index: the one its tab was filling (`sameTab`, its id) while it
   * still fits, else one tied to its job, else one of the same name, and of those one still going before an old attempt.
   */
  function findApplication(apps, b, now = Date.now(), { sameTab = '', trail = [] } = {}) {
    const tab = sameTab && keeper(apps, sameTab);
    if (tab && tie(tab, b, now, { sameTab: true })) return apps.indexOf(tab);
    const ties = apps.map((a) => {
      const t = tie(a, b, now, { trail });
      return t && (t === 'job' ? 2 : 0) + (a.old ? 1 : 2);
    });
    const best = Math.max(0, ...ties.map(Number));
    return best ? ties.indexOf(best) : -1;
  }

  /** How an application stands, for saying that there was one: 'rejected', 'withdrawn', 'sent', 'pressed' or 'filled'. */
  function standing(app) {
    const { stage } = settle({ ...app });
    if (OUTCOMES.includes(stage)) return stage;
    return sentAt(app) ? 'sent' : app.pressed ? 'pressed' : 'filled';
  }

  /**
   * Are two entries never to be made one: two goes at one job (`again`: the id of the one before, which may have been
   * deleted since), or two roles, as the person said (`unlike`: the entries and pages it is another role than)?
   */
  const twice = (a, b) =>
    (a.unlike || []).includes(b.id) ||
    (b.unlike || []).includes(a.id) ||
    a.again === b.id ||
    b.again === a.id ||
    (!!(a.again || b.again) && !!sentAt(a) && !!sentAt(b));

  /** The entry an id stands for: its own, or the one it was merged into (and that one, once, into another). */
  function keeper(apps, id) {
    const find = (x) => (apps || []).find((a) => a.id === x);
    let a = find(id);
    for (let k = 0; k < 4 && a && a.old && a.old.into; k++) a = find(a.old.into);
    return a;
  }

  /** An old attempt taken back out by hand: an application of its own from now on, never put away or merged again. */
  function restore(app, now = Date.now()) {
    const a = { ...app, kept: now };
    delete a.old;
    return a;
  }

  /** A value written the same way whatever the order of its keys (chrome.storage gives them back sorted). */
  const canon = (value) =>
    JSON.stringify(value, (k, v) =>
      v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v,
    );

  /**
   * Undo one change to the log, its entries as they `was` before it and as it left them (`now`): each field the change
   * touched goes back, unless it has changed again since; the events it added go, and any since (an email) stay. One it
   * removed comes back. An old attempt that has had a note or an email since stays out of the old attempts.
   */
  function takeBack(apps, { was = [], now = [] } = {}) {
    const same = (x, y) => canon(x) === canon(y);
    const left = new Map(now.map((a) => [a.id, a]));
    const here = new Set(apps.map((a) => a.id));
    const before = new Map(was.filter((a) => a && a.id).map((a) => [a.id, a]));
    const out = apps.map((a) => {
      const [w, n] = [before.get(a.id), left.get(a.id)];
      if (!w || !n) return a;
      const b = { ...a };
      for (const k of new Set([...Object.keys(w), ...Object.keys(n)]))
        if (k !== 'old' && k !== 'events' && k !== 'dates' && !same(w[k], n[k]) && same(a[k], n[k])) {
          if (k in w) b[k] = w[k];
          else delete b[k];
        }
      const had = new Set((w.events || []).map(canon));
      const added = new Set((n.events || []).map(canon).filter((e) => !had.has(e)));
      if (added.size) b.events = (a.events || []).filter((e) => !added.has(canon(e)));
      if (!(b.events || []).length && !w.events) delete b.events;
      if (w.dates || n.dates) putDates(b, datesBack(a.dates || [], w.dates || [], n.dates || []));
      const back = settle(b);
      if (w.old && !n.old && !a.old && (!real(back) || real(w))) back.old = w.old;
      return back;
    });
    const gone = [...before.values()].filter((a) => !left.has(a.id) && !here.has(a.id));
    return gone.length ? [...out, ...gone].sort((x, y) => (y.date || 0) - (x.date || 0)) : out;
  }

  /** An application's dates (`here`) with one change to them undone: each it touched back as it was, unless changed since. */
  function datesBack(here, was, now) {
    const of = (list, id) => list.find((d) => d.id === id);
    const alike = (x, y) => canon(x || null) === canon(y || null);
    const touched = new Set([...was, ...now].map((d) => d.id).filter((id) => !alike(of(was, id), of(now, id))));
    const back = [...touched].filter((id) => alike(of(here, id), of(now, id)));
    return [...here.filter((d) => !back.includes(d.id)), ...was.filter((d) => back.includes(d.id))];
  }

  const pageOf = (url) => (JTF.application && JTF.application.pageUrl(url)) || url;

  /** How much an entry's address says: the job's number, or the employer's posting, before a step of no name. */
  const richUrl = (a) => {
    const j = JTF.application ? JTF.application.jobIdentity(a.url) : {};
    return j.id ? 2 : a.url ? 1 : 0;
  };

  /**
   * Two entries of one application as one: the older's id and first date, every email and note, how far either got, and
   * the richest of what each knew of the job.
   */
  function mergeApps(p, q) {
    const [a, b] = (p.date || 0) <= (q.date || 0) ? [p, q] : [q, p];
    const [now, before] = (b.updatedAt || b.date || 0) >= (a.updatedAt || a.date || 0) ? [b, a] : [a, b];
    const out = { ...before, ...Object.fromEntries(Object.entries(now).filter(([, v]) => v != null && v !== '')) };
    const pick = (score) => (score(a) >= score(b) ? a : b);
    const named = pick((e) => (roleKey(e.role) ? 4 : 0) + (e.company ? 2 : 0) + (e.location ? 1 : 0));
    const other = named === a ? b : a;
    for (const k of ['company', 'role', 'location', 'title']) if (named[k] || other[k]) out[k] = named[k] || other[k];
    const known = pick((e) => (e.jobId ? 2 : 0) + (e.ats ? 1 : 0));
    for (const k of ['ats', 'jobId', 'atsCompany']) if (known[k]) out[k] = known[k];
    const at = richUrl(now) >= richUrl(before) ? now : before;
    Object.assign(out, { url: at.url || '', host: at.host || '', jobUrl: a.jobUrl || b.jobUrl || '' });
    const events = new Map();
    for (const e of [...(a.events || []), ...(b.events || [])]) {
      const k = e.messageId || `${e.at} ${e.kind}`;
      // An email put aside on one of them stays put aside.
      if (!events.has(k) || e.ignored) events.set(k, e);
    }
    const notes = [...new Set([a.notes, b.notes].map(str).filter(Boolean))];
    const manual = [a.manual, b.manual].filter(Boolean).sort((x, y) => y.at - x.at)[0];
    Object.assign(out, {
      id: a.id,
      date: a.date || b.date,
      updatedAt: Math.max(a.updatedAt || a.date || 0, b.updatedAt || b.date || 0),
      filled: Math.max(a.filled || 0, b.filled || 0),
    });
    // The day it was sent, where only an email or you say that it was: the last fill before that, whatever is filled since.
    const sent = [a, b].map(sentAt).filter(Boolean);
    if (sent.length) out.sentOn = Math.min(...sent);
    if (events.size) out.events = [...events.values()].sort((x, y) => y.at - x.at).slice(0, MAX_EVENTS);
    if (notes.length) out.notes = notes.join('\n');
    if (manual) out.manual = manual;
    putDates(out, unionDates(a.dates, b.dates));
    // The earlier of two closing dates: the posting's, or its list's. (One that had passed when it was filled again was
    // last year's.)
    const closes = [a, b].map((e) => str(e.closes)).filter(Boolean);
    const open = closes.filter((day) => day >= dayKey(b.date || 0));
    if (closes.length) out.closes = (open.length ? open : closes).sort()[0];
    for (const k of ['passed', 'unlike']) if (a[k] || b[k]) out[k] = [...new Set([...(a[k] || []), ...(b[k] || [])])];
    if (a.asked || b.asked) out.asked = Math.max(a.asked || 0, b.asked || 0);
    if ([...events.values()].some((e) => e.kind === 'sent')) delete out.pressed; // one of them is said to have gone
    if (a.kept || b.kept) out.kept = Math.max(a.kept || 0, b.kept || 0);
    if (!a.added || !b.added) delete out.added;
    if (a.old && b.old && !real(out)) out.old = { at: Math.max(a.old.at || 0, b.old.at || 0) };
    else delete out.old;
    return settle(out);
  }

  /** The goes at one job before this one, the last first: a third's `again` names the second, and that one's the first. */
  function goesBefore(apps, app) {
    const out = [];
    for (let a = app; a && a.again; a = out[out.length - 1]) {
      const before = apps.find((x) => x.id === a.again);
      if (!before || out.includes(before)) break;
      out.push(before);
    }
    return out;
  }

  /**
   * The log with one entry per application: { list (newest first), moved: { [id]: id kept }, copies }. Each entry is
   * asked of those before it as if it had just been filled. Two of one job (its number, its posting's address) become
   * one, and the later stays as it was in `copies`, for the old attempts: nothing here removes an entry. Two of one name
   * only (the same employer and role) are never made one: the earlier, an attempt, goes to the old attempts as it is.
   * What was taken back out of them by hand is left alone.
   */
  function mergeDuplicates(apps, now = Date.now()) {
    const out = [];
    const moved = {};
    const copies = [];
    let put = false;
    // Where each name, job and page was last seen, so an entry is compared only with those it could be.
    const seen = new Map();
    const marks = (a) => {
      const f = facts(a);
      return [
        ...[...f.jobs.own, ...f.jobs.shared].map((k) => `job ${k}`),
        ...[...f.firm.names, ...f.firm.loose, f.firm.tenant, f.firm.site].filter(Boolean).map((k) => `firm ${k}`),
        `page ${f.page}`,
      ];
    };
    const mark = (a, i) => marks(a).forEach((k) => seen.set(k, (seen.get(k) || new Set()).add(i)));
    for (const a of [...(apps || [])].sort((x, y) => (x.date || 0) - (y.date || 0))) {
      // (The one it is another go after may have been made one with another.)
      const next = moved[a.again] ? { ...a, again: moved[a.again] } : a;
      const before = goesBefore(out, next);
      const near = [...new Set(marks(next).flatMap((k) => [...(seen.get(k) || [])]))].sort((x, y) => x - y);
      const ties = next.kept
        ? []
        : near
            .filter((n) => !out[n].kept && !twice(out[n], next) && !before.includes(out[n]))
            .map((n) => [n, tie(out[n], next, next.date || 0, { stored: true })]);
      const [i] = ties.find(([, t]) => t === 'job') || [];
      if (i != null) {
        moved[next.id] = out[i].id;
        copies.push({ ...next, old: { at: now, into: out[i].id } });
        out[i] = mergeApps(out[i], next);
        mark(out[i], i);
        continue;
      }
      for (const [n, t] of ties)
        if (t && !real(out[n]) && !out[n].old && !next.old) {
          out[n] = { ...out[n], old: { at: now, again: next.id } };
          put = true;
        }
      mark(next, out.push(next) - 1);
    }
    if (!copies.length && !put) return { list: apps || [], moved, copies };
    return { list: out.sort((x, y) => (y.date || 0) - (x.date || 0)), moved, copies };
  }

  /* ----------------------------------------------- was it real, was it sent */

  /**
   * Any sign that an entry is an application, not an attempt: the page or an email said it was sent, you pressed what sends
   * it, a stage, a note or a date set by hand, news of any kind, put in from an email, or taken back out of the old attempts.
   */
  function real(a) {
    return !!(
      a &&
      (a.manual ||
        a.pressed ||
        str(a.notes) ||
        a.kept ||
        a.added ||
        (a.dates || []).some((d) => d.by === 'you') ||
        (a.events || []).some((e) => !e.ignored) ||
        (a.stage && a.stage !== 'filled'))
    );
  }

  /** A fill that was hardly an application: a box or two, or a page on this machine. The first to go. */
  const weak = (a) =>
    !real(a) &&
    ((a.filled || 0) <= 2 || /^(?:localhost|127\.0\.0\.1|\[::1\])$|\.(?:test|localhost|invalid)$/.test(a.host || ''));

  /**
   * When an application was sent: the page's own word for it, else (an email or you say it was) when you pressed what
   * sends it, or its last fill before the first of them, which a fill since leaves in `sentOn` (mergeApps). 0 when
   * nothing says so.
   */
  function sentAt(app) {
    const a = settle({ ...app });
    if (rank(a.reached) < 1 && a.stage !== 'rejected') return 0;
    const events = (a.events || []).filter((e) => !e.ignored && TARGET[e.kind]);
    const said = events.filter((e) => e.kind === 'sent').map((e) => e.at);
    if (said.length) return Math.min(...said);
    const first = Math.min(...events.map((e) => e.at), (a.manual && a.manual.at) || Infinity);
    if (a.pressed && a.pressed.at <= first) return a.pressed.at;
    return [a.updatedAt, a.sentOn].find((at) => at && at <= first) || a.date || 0;
  }

  /* ---------------------------------------------------------------- emails */

  const senderOf = (from) =>
    [].concat(from || []).map((f) => ({ name: flat(f && f.name), email: str(f && f.email).toLowerCase() }));
  const domainOf = (email) => String(email || '').split('@')[1] || '';
  /** Is an address a recruiting or assessment system's ("no-reply@us.greenhouse-mail.io", "…@hackerrankforwork.com")? */
  const fromSystem = (email) => SYSTEMS.test(domainOf(String(email || '').toLowerCase()));

  /** Where an employer's emails name them: the sender's name, address and the subject and text, folded. */
  function places(message) {
    const senders = senderOf(message.from);
    return {
      senders,
      name: fold(senders.map((s) => s.name).join(' ')),
      subject: fold(message.subject),
      text: fold(message.text || message.snippet || ''),
      raw: `${str(message.subject)}\n${str(message.text || message.snippet || '')}`,
    };
  }

  /**
   * How a one-word name is written where it is a name: "Man"; "PwC", as the log has it; and in capitals throughout, unless
   * it is an everyday word ("IMC invites you to a coding test", never "MAN" for Man Group).
   */
  function written(c, e) {
    const own = (e.company.match(/[\p{L}\p{N}]+/gu) || []).filter((w) => fold(w) === c && /\p{Lu}.*\p{Lu}/u.test(w));
    return [c[0].toUpperCase() + c.slice(1), ...own, ...(COMMON.has(c) ? [] : [c.toUpperCase()])].join('|');
  }

  /** How strongly a message names an employer: 3 its sender, 2 its subject, 1 its text, 0 not at all. */
  function names(p, e) {
    let best = 0;
    for (const s of p.senders) {
      const [local, domain] = [s.email.split('@')[0], domainOf(s.email)];
      const label = domain.split('.').slice(0, -1).join('');
      const own = e.domains.some((d) => domain === d || domain.endsWith('.' + d));
      // Workday sends "lloydsbankinggroup@myworkday.com"; Greenhouse "no-reply@us.greenhouse-mail.io" names no one.
      const system = fromSystem(s.email) && !!e.slug && compact(local).startsWith(e.slug);
      const named = !!e.slug && e.slug.length >= 4 && label.split(/[.-]/).some((x) => x === e.slug);
      const domainNamed = e.forms.some((f) => f.length >= 4 && compact(label) === f.replace(/ /g, ''));
      if (own || system || named || domainNamed) best = 3;
    }
    const said = (hay) => e.forms.some((f) => has(hay, f));
    const capped = (raw) =>
      e.caps.some((c) => new RegExp(`(^|[^\\p{L}\\p{N}])(?:${written(c, e)})(?![\\p{L}\\p{N}])`, 'u').test(raw));
    if (best < 3 && (said(p.name) || capped(p.senders.map((s) => s.name).join(' ')))) best = 3;
    if (best < 2 && (said(p.subject) || capped(str(p.raw.split('\n')[0])))) best = 2;
    if (best < 1 && (said(p.text) || capped(p.raw))) best = 1;
    return best;
  }

  // Firms whose whole name is an ordinary word, or a thing people use: "the Faculty of Engineering", "built with Stripe".
  // One of these in an answer needs more than its capital to be the firm (`sure`, below).
  // prettier-ignore
  const EVERYDAY = new Set([
    'adobe', 'apollo', 'atlas', 'autodesk', 'aws', 'bird', 'bloomberg', 'bolt', 'bridge', 'checkout', 'cloudflare',
    'cohere', 'compass', 'current', 'cursor', 'databricks', 'datadog', 'direct', 'discord', 'docker', 'dropbox',
    'elastic', 'excel', 'facebook', 'faculty', 'figma', 'first', 'forge', 'fortune', 'future', 'general', 'github',
    'gitlab', 'global', 'google', 'graph', 'harvest', 'headway', 'hopper', 'horizon', 'imperial', 'improbable',
    'indeed', 'index', 'insight', 'instagram', 'intel', 'jump', 'king', 'lime', 'linear', 'linkedin', 'mars',
    'mercury', 'meridian', 'meta', 'microsoft', 'modal', 'mongodb', 'monument', 'nest', 'notion', 'nvidia',
    'octopus', 'openai', 'orbital', 'partners', 'perplexity', 'pinterest', 'plaid', 'point', 'quantum', 'ramp',
    'reddit', 'salesforce', 'scale', 'signal', 'slack', 'snap', 'snowflake', 'splunk', 'spotify', 'spring',
    'standard', 'starling', 'stripe', 'summit', 'tableau', 'thrive', 'tide', 'twilio', 'twitter', 'uber', 'unity',
    'vanguard', 'vercel', 'virgin', 'wise', 'youtube', 'zoom',
  ]);

  let squashed = { raw: '', all: '' }; // the last text looked in, run together

  /** An employer's names run together, once for each: { own (its whole name and `also`), names (the shorter ones too) }. */
  const SPELT = new WeakMap();
  function spelt(e) {
    if (!SPELT.has(e)) {
      const own = new Set([...nameForms(e.company, { legal: true }), ...(e.also || [])].map(compact));
      const names = new Set([...(e.forms || []), ...(e.caps || []), ...own].map(compact).filter((n) => n.length > 1));
      SPELT.set(e, { own, names });
    }
    return SPELT.get(e);
  }

  /**
   * Where `text` names an employer (employerOf(); `also`: other names it goes by), in its own words: [{ words ("Optiver",
   * "JP Morgan"), at, sure }]. With its capital, as names are written: "man" in "manage" or "a man" never names Man
   * Group, nor "at scale" Scale. `sure`: the words are this employer's name and hardly anything else: no everyday word,
   * and not what is left of a longer name ("Oxford" of Oxford Capital).
   */
  function namings(text, employer) {
    const raw = String(text || '');
    const { own, names } = spelt(employer || {});
    // A log's two hundred employers are looked for in every sentence: most aren't in the text at all.
    if (squashed.raw !== raw) squashed = { raw, all: compact(raw) };
    if (![...names].some((n) => squashed.all.includes(n))) return [];
    // "Optiver’s" is Optiver, and "McDonald’s" is its whole name.
    const tokens = [...raw.matchAll(/[\p{L}\p{N}]+(?:['’‘`][\p{L}\p{N}]+)*|&/gu)].map((m) => {
      const bare = m[0].replace(/['’‘`]s?$/i, '');
      return { at: m.index, end: m.index + m[0].length, bare, as: compact(m[0]) };
    });
    // "J.P. Morgan", "Jane-Street", "Ernst & Young": what may stand between the words of a name.
    const together = (a, b) =>
      /^[\s\-‐-–]{0,3}$/.test(raw.slice(a.end, b.at)) || (a.as.length === 1 && /^\. ?$/.test(raw.slice(a.end, b.at)));
    const out = [];
    for (let i = 0; names.size && i < tokens.length; i++) {
      const { at, bare } = tokens[i];
      if (!/\p{Lu}/u.test(bare)) continue;
      let best = null;
      for (let j = i, joined = ''; j < tokens.length && j < i + 6; j++) {
        const t = tokens[j];
        if (j > i && !together(tokens[j - 1], t)) break;
        const whole = joined + t.as;
        const without = joined + compact(t.bare);
        if (names.has(whole)) best = { name: whole, words: raw.slice(at, t.end), j };
        else if (names.has(without)) best = { name: without, words: raw.slice(at, t.at + t.bare.length), j };
        joined = whole;
      }
      if (!best) continue;
      const { name, words, j } = best;
      const short = name.length < 4 && !/\p{Lu}.*\p{Lu}/u.test(words); // "UBS" and "PwC" are names, "Via" isn't
      out.push({ words, at, sure: own.has(name) && !(j === i && (short || COMMON.has(name) || EVERYDAY.has(name))) });
      i = j;
    }
    return out;
  }

  /** The words of `text` that name an employer, as written there ("Optiver"), or ''. */
  const namedIn = (text, employer) => (namings(text, employer)[0] || { words: '' }).words;

  /** Does the message name the role ("Software Engineer Intern", "2027 Summer Analyst")? */
  function namesRole(p, role) {
    const whole = fold(role);
    const r = whole
      .replace(/\b(19|20)\d\d\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    // (As written too: "Software Engineer - 2027 Grads" has its year in the middle.)
    return r.length >= 4 && [r, whole].some((x) => has(p.subject, x) || has(p.text, x));
  }

  // Words of an email about an application, in its subject: worth reading even from a sender no fill names.
  const NEWS_SUBJECT =
    /\b(application|applying|applied|candidate|candidacy|interview|assessment|online test|coding (test|challenge)|offer|next steps?|recruitment|your (submission|profile)|superday|assessment cent(re|er))\b/i;

  /**
   * Is a message (listed without its body) worth reading in full? Not one of yours; from a recruiting or assessment
   * system, or naming an employer you applied to, or with an application's words in its subject.
   */
  function worth(message, apps, { me = '' } = {}) {
    const p = places(message);
    const mine = str(me).toLowerCase();
    if (mine && p.senders.some((s) => s.email === mine)) return false;
    if (p.senders.some((s) => fromSystem(s.email))) return true;
    if ((apps || []).some((a) => names(p, employerOf(a)) > 0)) return true;
    return NEWS_SUBJECT.test(str(message.subject));
  }

  // Entities a mail body uses; others are rare enough to leave.
  const ENTITY = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    rsquo: '’',
    lsquo: '‘',
    ldquo: '“',
    rdquo: '”',
    ndash: '–',
    mdash: '—',
    hellip: '…',
    bull: '•',
  };
  // Where a reply's quote of the thread starts: "On Tue, 3 Nov 2026 at 09:12, Jane <…> wrote:", Outlook's "From: ".
  const QUOTED = /\n\s*(on .{6,120} wrote:|-{2,} ?original message ?-{2,}|from: .{2,120}\n\s*(sent|date): )/i;

  /** An email's HTML (or text) as plain text, without the earlier messages it quotes. */
  function plainText(html) {
    let s = String(html || '');
    if (/<[a-z!/]/i.test(s))
      s = s
        .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, ' ')
        .replace(/<blockquote\b[\s\S]*?<\/blockquote\s*>/gi, ' ')
        // A line broken in the source ("complete the test by\n4 December") is no line of the email.
        .replace(/[^\S\n]+/g, ' ')
        .replace(/ ?\n\s*/g, /<pre\b|white-space:\s*pre/i.test(s) ? '\n' : ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|tr|h[1-6]|table)\s*>/gi, '\n')
        .replace(/<[^>]+>/g, ' ');
    s = s
      .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e) => {
        if (e[0] === '#') {
          const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
          return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
        }
        return ENTITY[e.toLowerCase()] != null ? ENTITY[e.toLowerCase()] : m;
      })
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n[\s]*/g, '\n')
      .trim();
    const cut = s.search(QUOTED);
    return (cut > 0 ? s.slice(0, cut) : s).slice(0, 8000);
  }

  /* -------------------------------------------------------------- classify */

  // A job board's or the firm's mailing, not news of an application: "New jobs for you", "Jobs you may be interested
  // in", a talent community's newsletter.
  const ALERT =
    /\b(new jobs? (for you|matching|that match)|jobs? (you may|you might|we think you('|’)?ll) (be interested|like)|job alerts?|recommended (jobs|roles|for you)|similar jobs|jobs near you|weekly digest|newsletter|talent community|talent network|join our talent|webinar|event invitation|register (now|today) for)\b/i;
  const ABOUT_YOURS = /\byour (application|candidacy|interview|assessment|test|offer)\b|\bapplication (for|to)\b/i;
  // Words that only say what may happen: "If successful, you will be invited to interview", "the process may include".
  const MAYBE =
    /\b(if (you are|you're|your application is|we|successful|shortlisted|selected|you progress)|should (you|your application) (be|progress)|may (be|include|involve|ask)|might|could include|our (process|recruitment process|hiring process) (includes|consists|involves|has)|the (process|next steps?) (includes?|consists|involves|will involve)|typically|usually|in the event)\b/i;

  const OFFER = [
    /\b(pleased|delighted|happy|thrilled|excited|glad) to (extend|make|confirm) (to you )?(an?|our|the|your) ((formal|conditional|verbal|written|full[- ]time|internship|summer|graduate|job|employment)\s+)*offer\b/i,
    /\b(pleased|delighted|happy|thrilled|excited|glad) to offer you (an? |the )?((summer|internship|graduate|full[- ]time|permanent|analyst|engineering)\s+)*(position|role|place|job|internship|employment|contract|opportunity to join)\b/i,
    /\b(offer of employment|employment offer|formal offer|conditional offer|offer letter|offer pack|contract of employment|we('d| would) like to offer you (a|the|an) (position|role|place|job|internship))\b/i,
  ];
  const NOT_OFFER =
    /\b(assessment|test|interview|superday|assessment (centre|center)|webinar|event|opportunity to (complete|take|attend|apply|interview))\b/i;
  const REJECT = [
    /\bregret(fully)? to (inform|advise|tell|let you know|say)\b/i,
    /\b(not|won['’]?t|will not|unable to|cannot|can['’]?t) (be )?(moving|progressing|proceeding|taking) (forward|further|ahead|on)\b/i,
    /\b(not|won['’]?t|will not|unable to|cannot|can['’]?t) (be )?(moving|progressing|proceeding|taking) (with )?(you|your (application|candidacy))\b/i,
    /\b(decided|chosen|opted) (not to (proceed|progress|move forward|continue)|to (pursue|progress|move forward with|proceed with|continue with) (other|another|different) (candidates?|applicants?))\b/i,
    /\b(position|role|vacancy|job|opening) (has|have) (now |already )?been filled\b/i,
    /\b(you were|you have been|you('|’)?ve been|your application (was|has been|is)|we have been|been) (unsuccessful|not successful|not selected)\b/i,
    /\b(not been|was not|were not|have not been|haven['’]t been) (selected|shortlisted|successful)\b/i,
    /\b(cannot|can['’]?t|are unable to|unable to|not able to|not in a position to) (offer you|invite you|progress your|move your application|take your application)\b/i,
    /\b(other candidates|candidates|applicants) (whose|who) (skills|experience|background|qualifications|profiles?)?\s*(more closely|better|most closely) (match|align|fit)/i,
    /\bno longer (being )?(considered|under consideration)\b/i,
    /\b(not|won['’]?t) be (offering you|inviting you|able to offer|able to invite|able to progress|able to move)\b/i,
    /\bunfortunately\b[^.]{0,120}\b(not (be )?(able|progress|proceed|mov|select|success|offer|invit)|unable|unsuccessful|other candidates|on this occasion|filled)\w*/i,
    /\bon this occasion\b[^.]{0,80}\b(not|unsuccessful|unable)\b|\b(not|unsuccessful|unable)\b[^.]{0,80}\bon this occasion\b/i,
  ];
  // An automatic or recorded interview, a test of its own: HireVue's, Sonru's, "complete a video interview".
  const RECORDED =
    /\b(hirevue|sonru|modern ?hire|willo|spark hire|one[- ]way|pre[- ]recorded|recorded (video )?interview|on[- ]?demand (video )?interview|async(hronous)? (video )?interview|digital interview|video interview platform|(complete|record|submit) (a |an |your |the )?(digital |online |recorded )?video (interview|assessment|questions))\b/i;
  const TEST_NOUN =
    /\b((online|digital|coding|technical|numerical|verbal|logical|inductive|deductive|abstract|diagrammatic|situational judg(e)?ment|game[- ]based|psychometric|cognitive|aptitude|personality|behavioural|behavioral|reasoning|work style|job simulation|immersive|virtual)\s+(assessments?|tests?|challenges?|exercises?|questionnaires?|games?|tasks?|simulations?)|hackerrank|codility|codesignal|hirevue|shl|pymetrics|arctic shores|cappfinity|sova|talogy|watson[- ]glaser|test ?gorilla|criteria (corp|cognitive)|cut-e|amcat|mettl|harver|saville|kenexa|talent ?q|clevry|tazio|wonderlic|vervoe|karat|coderpad|assessments?|tests?|coding (challenge|exercise|task)|take[- ]home)\b/i;
  const TEST_ACTION =
    /\b(complete|completing|take|taking|start|begin|attempt|access|sit|play|record|invite|invited|inviting|invitation|link|deadline|reminder|remind|action required|expires?|expired|expiring|due|within \d+ (days|hours)|by (\d|(mon|tues|wednes|thurs|fri|satur|sun)day|tomorrow|midnight|the end)|before|hasn['’]t been completed|not yet (completed|started)|still (to )?complete|next step|next stage|progress(ed)? to)\b/i;
  const INTERVIEW = [
    /\b(invite|invitation|like|pleased|delighted|happy|keen) (you )?(to|for) (an? |the |your )?((first|second|third|final|next)[- ]round |phone |telephone |video |virtual |technical |in[- ]person |on[- ]?site |face[- ]to[- ]face |competency[- ]based |strengths[- ]based )*(interview|interviews|conversation with|call with|chat with)\b/i,
    /\binterview (invitation|invite|confirmation|confirmed|scheduling|scheduled|slots?|availability|details)\b/i,
    /\b(schedule|arrange|book|set up) (an? |your |the )?((first|second|final|next)[- ]round |phone |video |technical )?(interview|call|chat|conversation|time to (speak|talk|chat))\b/i,
    /\b(super ?day|assessment (centre|center|day)|final[- ]round interview|first[- ]round interview|phone screen|recruiter (call|screen)|hiring manager (interview|call))\b/i,
    /\b(availability|available) (for|to) (an? )?(interview|call|chat|speak)\b/i,
    /\bschedule a call with\b|\bcalendly\.com\b|\bgoodtime\.io\b/i,
    // "Your interview for Roblox is scheduled for Tuesday", "Your interview has been moved to 10 December".
    /\byour (?:[\w-]+ ){0,3}interview\b[^.!?\n]{0,60}(?:['’]s| is| has been| will be| will take)(?: now)? (?:confirmed|scheduled(?! to (?:close|expire))|booked|arranged|moved|rescheduled|brought forward|postponed|held|place|tomorrow|today|on (?:mon|tue|wed|thu|fri|sat|sun|\d))/i,
    /\b(speak|talk|chat) (with|to) you (about|regarding) (your application|the (role|position|opportunity))\b/i,
  ];
  // Generic progress: an interview only when no test is named ("You have progressed to the next stage").
  // A test already taken: "Thank you for completing the online assessment" invites to nothing.
  const DONE =
    /\b(thank(s| you) for (completing|taking|submitting|sitting)|having (completed|taken)|(you('ve| have)|you) (completed|taken|submitted|passed)|following (your|the) (completion|online|recent))\b/i;
  // A rejection only said might happen: "If you are not successful, we will let you know", "Unsuccessful candidates
  // will be notified".
  const MAYBE_NOT =
    /\b(if (you are |you're |your application is |you were )?(not |un)successful|if (we are|we're) (unable|not able)|(unsuccessful|all) (candidates|applicants) will|should (you|your application) (not|be unsuccessful)|may not be able to (respond|reply|contact))\b/i;
  const NEXT =
    /\b(progress(ed)?|move(d)?|invite(d)?|through) (you )?(forward |on )?to the (next|following) (stage|round|step)\b/i;
  const RECEIVED = [
    /\bthank(s| you) (so much |very much )?for (your )?(applying|application|submitting|applying to|your interest in (applying|the|our))\b/i,
    /\b(we('ve| have)|has been|have been|we) (successfully )?received (your|the) (job )?application\b/i,
    /\b(your )?application (has been|was|is) (successfully )?(received|submitted|complete)\b/i,
    /\bapplication (received|submitted|confirmation)\b/i,
    /\bconfirm(ing)? (that )?(we have |we've )?(received|receipt of) your application\b/i,
  ];

  /** The sentences of an email: the body's, each cut at its end, then the subject (the body says it more fully). */
  function sentences(subject, text) {
    return [...String(text || '').split(/(?<=[.!?])\s+|\n+/), str(subject)]
      .map((s) => flat(s))
      .filter((s) => s.length > 3);
  }

  const quoteOf = (s) => (s.length > QUOTE ? `${s.slice(0, QUOTE - 1).replace(/\s+\S*$/, '')}…` : s);

  /** The first sentence a test of `fits` passes, or ''. */
  const first = (all, fits) => all.find(fits) || '';

  /** What kind of test an email asks for: 'video', 'coding', 'game' or 'assessment'. */
  function testDetail(s) {
    if (RECORDED.test(s) || /\bvideo\b/i.test(s)) return 'video';
    if (
      /\b(coding|hackerrank|codility|codesignal|karat|coderpad|technical (test|assessment|challenge)|take[- ]home|programming)\b/i.test(
        s,
      )
    )
      return 'coding';
    if (/\b(game[- ]based|games?\b|arctic shores|pymetrics)\b/i.test(s)) return 'game';
    return 'assessment';
  }

  /**
   * What an employer's email says about an application, from its sender, subject and text: 'offer', 'rejected',
   * 'interview', 'test' (an online assessment, a coding test, a recorded video interview; a reminder or a new link
   * too), 'received' (it was submitted), or null (a job alert, a newsletter, anything else). A rejection that mentions
   * the interview it follows is a rejection; "Unfortunately the link has expired: please complete your assessment with
   * this new link" is a test. → { kind, detail, quote (the sentence that says it) }.
   */
  function classify({ from, subject = '', text = '' } = {}) {
    const all = sentences(subject, text);
    const said = all.join('\n');
    const none = { kind: null, detail: '', quote: '' };
    if (!all.length) return none;
    // A job board's alert is never news, unless it is about your own application.
    if (ALERT.test(`${subject}\n${said.slice(0, 600)}`) && !ABOUT_YOURS.test(said)) return none;
    const sure = (s) => !MAYBE.test(s);
    const offer = first(all, (s) => OFFER.some((re) => re.test(s)) && !NOT_OFFER.test(s) && sure(s));
    if (offer) return { kind: 'offer', detail: '', quote: quoteOf(offer) };
    const reject = first(all, (s) => REJECT.some((re) => re.test(s)) && !MAYBE_NOT.test(s));
    if (reject) return { kind: 'rejected', detail: '', quote: quoteOf(reject) };
    const recorded = first(all, (s) => RECORDED.test(s) && sure(s));
    const interview = first(
      all,
      (s) =>
        INTERVIEW.some((re) => re.test(s)) &&
        sure(s) &&
        !(RECORDED.test(s) || (/\b(complete|record)\b/i.test(s) && /\bvideo\b/i.test(s))),
    );
    if (interview)
      return {
        kind: 'interview',
        detail: /super ?day|assessment (centre|center|day)/i.test(interview) ? 'assessment centre' : '',
        quote: quoteOf(interview),
      };
    const senders = senderOf(from);
    const platform = senders.some((s) =>
      /hackerrank|codility|codesignal|hirevue|shl\.com|pymetrics|arcticshores|cappfinity|sova|talogy|testgorilla|karat|mettl|harver|cut-e|wonderlic|criteriacorp|vervoe|sonru|modernhire|tazio|clevry|amcat/i.test(
        s.email,
      ),
    );
    const test =
      recorded ||
      first(all, (s) => TEST_NOUN.test(s) && TEST_ACTION.test(s) && !DONE.test(s) && sure(s)) ||
      (platform ? first(all, (s) => TEST_NOUN.test(s) || /\b(invit|challenge|assessment|test)\w*/i.test(s)) : '');
    if (test) return { kind: 'test', detail: testDetail(test), quote: quoteOf(test) };
    const next = first(all, (s) => NEXT.test(s) && sure(s));
    if (next) return { kind: 'interview', detail: '', quote: quoteOf(next) };
    const received = first(all, (s) => RECEIVED.some((re) => re.test(s)));
    if (received) return { kind: 'received', detail: '', quote: quoteOf(received) };
    return none;
  }

  /* ----------------------------------------------------------------- match */

  // What an email says the application was for: "your application for the Software Engineer Intern role", "applying to
  // the 2027 Summer Analyst Programme at…".
  const APPLIED_FOR =
    /\b(?:application|applying|applied|candidacy|considered|interest)(?: \([^)]*\))? (?:for|to|in) (?:the |our |a |an )?(?:(?:position|role|post) of )?(.{3,120}?)(?= (?:role|position|vacancy|opportunity|post)\b| (?:at|with|here|in our|has|was|is|and|we|on)\b|[.,;:!?\n]|$)/gi;
  const ROLE_WORD =
    /\b(?:intern|interns|internships?|placement|analyst|engineer\w*|graduate|scheme|programme|program|trainee|apprentice\w*|associate|developer|scientist|manager|assistant|consultant|designer|trader|researcher|officer|executive|advis[eo]r|accountant|solicitor|paralegal|specialist|administrator|technician|architect|actuar\w*|off ?cycle|spring week)\b/;
  // Words a firm's every programme shares: "Summer Internship" alone doesn't say which of two.
  const EVERY =
    /^(?:intern|graduate|placement|summer|winter|spring|autumn|week|year|off|cycle|full|time|industrial|early|careers?)$/;
  /** A role as words to compare: "2027 Software Engineering Internship Programme" → ["software", "engineer", "intern"]. */
  const roleWords = (role) =>
    fold(role)
      .replace(/\b(?:19|20)\d\d\b/g, ' ')
      .split(' ')
      .filter((w) => w && !/^(?:the|a|an|of|for|and|in|role|position|programme|program|scheme)$/.test(w))
      .map((w) =>
        w.replace(/^(intern(?=s$|ships?$)|engineer|analyst|research|trad(?=er|ing)|consult(?=ant|ing)).*$/, '$1'),
      );

  /** The roles an email's words say an application was for: "Thank you for applying to our Summer Analyst Programme". */
  const rolesIn = (text) =>
    [...str(text).matchAll(APPLIED_FOR)].map((m) => m[1]).filter((r) => ROLE_WORD.test(fold(r)));

  /** The role an entry made from an email was for: its title is the subject, “Thank you for applying to Summer Analyst”. */
  function mailedRole(a) {
    if (a.role || a.url) return '';
    const words = [a.title, ...(a.events || []).flatMap((e) => [e.subject, e.quote])];
    return words.flatMap((w) => rolesIn(str(w).replace(/[“”"]/g, '')))[0] || '';
  }

  /** The roles an email says the application was for, each as words without the employer's name: [] when it names none. */
  function rolesSaid(p, employer) {
    const firm = new Set(
      employer.forms.concat(employer.caps).flatMap((f) => f.split(' ').flatMap((w) => [w, `${w}s`])),
    );
    return rolesIn(p.raw)
      .map((r) => roleWords(r).filter((w) => !firm.has(w)))
      .filter((w) => w.length);
  }

  /**
   * The applications of `best` (one employer's) for the role an email names: null when it names none, [] when it names
   * another. A role may be written shorter in one ("Summer Analyst", "Summer Analyst, Global Markets"), and of two that
   * fit the fuller is meant ("Software Engineer Intern", not "Software Engineer").
   */
  function forRole(p, best) {
    const within = (x, y) => x.every((w) => y.includes(w));
    const words = new Map(best.map((s) => [s, roleWords(s.e.role)]));
    const full = best.filter((s) => namesRole(p, s.e.role));
    if (full.length)
      return full.filter(
        (s) => !full.some((o) => words.get(o).length > words.get(s).length && within(words.get(s), words.get(o))),
      );
    const said = rolesSaid(p, best[0].e);
    if (!said.length) return null;
    const fits = best.filter(
      (s) => roleKey(s.e.role) && said.some((w) => within(w, words.get(s)) || within(words.get(s), w)),
    );
    if (fits.length) return fits;
    // "Your Summer Internship application" says no more than the firm does; else it may be the one whose page named none.
    return said.some((w) => w.some((x) => !EVERY.test(x))) ? best.filter((s) => !roleKey(s.e.role)) : null;
  }

  /**
   * Which application an email is about: the employer it names (its sender, then its subject, then its text), then,
   * when you applied to that employer more than once, the role it names; only when it names none, the one that isn't an
   * old attempt. Only applications filled before it (with a day's slack for clocks) count. Two applications at one firm
   * and no role named, or a role that is neither's, is ambiguous: it is never put on the first.
   * → { id, why } | { ambiguous: [ids], why } | null.
   */
  function match(message, apps, { slack = DAY } = {}) {
    const p = places(message);
    const at = Number(message.at) || (Number(message.date) || 0) * 1000 || Date.now();
    const scored = [];
    for (const app of apps || []) {
      if (!app || (app.old && app.old.into) || (app.date || 0) - slack > at) continue;
      const e = employerOf(app);
      const score = names(p, e);
      if (score) scored.push({ app, e, score, key: fold(e.company) || e.slug });
    }
    if (!scored.length) return null;
    const top = Math.max(...scored.map((s) => s.score));
    const best = scored.filter((s) => s.score === top);
    const firms = [...new Set(best.map((s) => s.key))];
    const where = top === 3 ? 'its sender' : top === 2 ? 'its subject' : 'its words';
    if (firms.length > 1)
      return {
        ambiguous: best.map((s) => s.app.id),
        why: `${where} could be ${firms.length} employers you applied to`,
      };
    if (best.length === 1) return { id: best[0].app.id, why: `${best[0].e.company} named in ${where}` };
    const named = forRole(p, best);
    // Between two of the role it names, or when it names none: the one that was sent, else the one that isn't an old attempt.
    // (Two goes at one job are for one role, whichever of their pages named it.)
    const goes = (s) => best.filter((o) => o === s || o.app.again === s.app.id || s.app.again === o.app.id);
    const could = named ? [...new Set(named.flatMap(goes))] : best;
    const live = could.filter((s) => !s.app.old);
    const one = could.length === 1 ? could[0] : theSent(message, could, at + slack);
    const hit = one || (live.length === 1 ? live[0] : null);
    const firm = best[0].e.company;
    const how = `${named ? ', and the role' : ''}${one && could.length > 1 ? `, and ${one.which}` : ''}`;
    if (hit) return { id: hit.app.id, why: `${hit.e.company} named in ${where}${how}` };
    const why = !named
      ? 'it doesn’t say which role'
      : named.length
        ? 'more than one is for the role it names'
        : 'none is for the role it names';
    // (One of them may only have been filled in.)
    const many = best.every((s) => sentAt(s.app))
      ? `you applied to ${firm} ${best.length} times`
      : `the log has ${best.length} applications to ${firm}`;
    return { ambiguous: best.map((s) => s.app.id), why: `${many} and ${why}` };
  }

  // News only an application that was sent can have. ("Thank you for applying" may be the first word that one was.)
  const SENT_ONLY = ['test', 'interview', 'offer', 'rejected'];

  /**
   * Which of several applications at one firm an email is for, by which were sent (before `by`): a test, an interview, an
   * offer or a rejection (`message.kind`, else classify()) is for the only one that was; of several goes at one job
   * (`again`), it is for the last. → that one of `could`, with `which` it is in words, or null.
   */
  function theSent(message, could, by) {
    // (One you pressed Submit on may well have gone, its page's word for it missed.)
    const went = ({ app }) => sentAt(app) || (app.pressed && app.pressed.at) || 0;
    const sent = could.filter((s) => went(s) && went(s) <= by);
    const first = (id) => {
      for (let k = 0; k < could.length; k++) id = (could.find((s) => s.app.id === id) || { app: {} }).app.again || id;
      return id;
    };
    if (!sent.length || new Set(sent.map((s) => first(s.app.id))).size > 1) return null;
    const kind = message.kind || (message.from ? classify(message).kind : '');
    if (sent.length < could.length && !SENT_ONLY.includes(kind)) return null;
    const last = sent.reduce((x, y) => (went(y) > went(x) ? y : x));
    const did = sentAt(last.app) ? 'sent' : 'pressed Submit on';
    return { ...last, which: `the ${sent.length > 1 ? 'last' : 'only'} one you ${did}` };
  }

  /* ----------------------------------------------------------------- stages */

  /* ----------------------------------------------------------------- dates */

  const DATE_KINDS = ['test', 'interview', 'offer', 'close'];
  const MAX_DATES = 8;
  const LINK_DAYS = 14; // how long after a date its link is kept
  const LAPSED_DAYS = 7; // how long a test whose day has gone is still said
  const ON_HOURS = 2; // an interview is over this long after it began, when its end wasn't given

  /** A moment's day where the person is: "2026-12-04". */
  const dayKey = (t) => {
    const d = new Date(t);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const dayEnd = (t) => new Date(t).setHours(23, 59, 59, 999);
  /** When a date runs out: its moment, or the end of its day. */
  const dueAt = (d) => (d.at && d.allDay ? dayEnd(d.at) : d.at || 0);
  /** When a date is behind you: an interview two hours after it began, one worked out ("within 5 days") with its day. */
  function overAt(d) {
    if (d.ask && d.ask.length) return Math.max(...d.ask.map((o) => overAt({ ...o, kind: d.kind })));
    if (!d.at) return 0;
    if (d.kind === 'interview' && !d.allDay) return Math.max(d.at + ON_HOURS * HOUR, d.ends || 0);
    return d.approx ? dayEnd(d.at) : dueAt(d);
  }

  /** Can two dates (or a date and an email) be about the same thing? "Assessment" may be any test, a video isn't a coding one. */
  const akin = (x, y) => {
    const plain = (d) => !str(d.detail) || (d.kind === 'test' && d.detail === 'assessment') || d.kind !== 'test';
    return x.kind === y.kind && (plain(x) || plain(y) || x.detail === y.detail);
  };
  /** Do two say the same day (the recruiter's "4 December", the testing system's "4 Dec, 23:59"; "within 5 days", then the day)? */
  const sameWhen = (x, y) =>
    [].concat(x.ask || x).some((p) =>
      [].concat(y.ask || y).some((q) => {
        if (!p.at || !q.at) return false;
        if (dayKey(p.at) === dayKey(q.at)) return !!(p.allDay || q.allDay || p.approx || q.approx || p.at === q.at);
        return !p.approx !== !q.approx && Math.abs(p.at - q.at) <= DAY;
      }),
    );
  const address = (from) => ((str(from).match(/[^\s<>,"]+@[^\s<>,"]+/) || [])[0] || flat(from)).toLowerCase();
  const sameSender = (x, y, moved) => {
    const [p, q] = [address(x), address(y)];
    // ("Your interview has been moved", from a colleague.)
    return p === q || (moved && p.includes('@') && p.split('@')[1] === q.split('@')[1]);
  };

  /** Put a list of dates on an application, eight at most: those done or past go first, then the oldest. */
  function putDates(a, dates) {
    const latest = Math.max(0, ...dates.map((d) => d.set || 0));
    const worth = (d) => (d.done || overAt(d) < latest ? 0 : 1);
    const keep = new Set(
      [...dates].sort((x, y) => worth(y) - worth(x) || (y.set || 0) - (x.set || 0)).slice(0, MAX_DATES),
    );
    if (dates.length) a.dates = dates.filter((d) => keep.has(d));
    else delete a.dates;
    return a;
  }

  /** The dates of two entries of one application: each once, done if it was on either. */
  function unionDates(x = [], y = []) {
    const out = new Map();
    for (const d of [...(x || []), ...(y || [])]) {
      const had = out.get(d.id);
      if (!had || (!had.done && (d.done || (d.set || 0) > (had.set || 0)))) out.set(d.id, d);
    }
    return [...out.values()];
  }

  const without = (o, ...keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
  const changeDate = (app, id, change) =>
    putDates(
      { ...app },
      ((app && app.dates) || []).flatMap((d) => (d.id === id ? change(d) : [d])),
    );

  /**
   * The application with the date an email gave put in, once per message. Another email from the same sender about the
   * same thing takes the earlier one's place (a reminder, an interview moved), never the other way round when they are
   * read out of order; one that says the same day as a date already there adds what it knows (the time, the link).
   */
  function takeDate(app, event) {
    const said = event && event.date;
    const id = str(event && event.messageId);
    const dates = (app && app.dates) || [];
    if (!said || !id || !DATE_KINDS.includes(event.kind) || dates.some((d) => d.id === id)) return app;
    const date = {
      id,
      kind: event.kind,
      detail: str(event.detail),
      at: said.at || 0,
      ends: said.ends || 0,
      allDay: !!said.allDay,
      approx: !!said.approx,
      by: 'email',
      quote: flat(said.quote).slice(0, QUOTE + 2),
      link: str(said.link),
      from: flat(event.from).slice(0, 160),
      set: Number(event.at) || Date.now(),
      done: 0,
      ...(said.words ? { words: said.words } : {}),
      ...(said.mail ? { mail: true } : {}),
      ...(said.ask ? { ask: said.ask } : {}),
    };
    const kin = dates.filter((d) => akin(d, date));
    const twin = kin.find((d) => sameWhen(d, date));
    if (twin) {
      // The one that says more: a day before one worked out, a time before a day, one day before two.
      const says = (d) => (d.ask ? 0 : d.approx ? 1 : d.allDay ? 2 : 3);
      const when = says(date) > says(twin) ? date : twin;
      const one = {
        ...without(twin, 'ask', 'words'),
        ...Object.fromEntries(['at', 'ends', 'allDay', 'approx'].map((k) => [k, when[k]])),
        ...(when.ask ? { ask: when.ask } : {}),
        ...(when.words ? { words: when.words } : {}),
        quote: when.quote || twin.quote || date.quote,
        link: twin.done ? '' : twin.link || date.link,
        set: Math.max(twin.set || 0, twin.by === 'you' ? 0 : date.set),
      };
      return changeDate(app, twin.id, () => [one]);
    }
    const told = kin.filter((d) => d.by !== 'you' && sameSender(d.from, date.from, said.moved));
    if (told.some((d) => (d.set || 0) > date.set)) return app;
    // (A first interview that is over isn't what the second one moves.)
    const gone = told.filter((d) => !d.done && !(d.kind === 'interview' && overAt(d) <= date.set));
    if (gone.length) {
      date.uid = gone[0].uid || gone[0].id;
      if (!date.link && !date.mail) date.link = (gone.find((d) => d.link) || {}).link || '';
    }
    return putDates({ ...app }, [...dates.filter((d) => !gone.includes(d)), date]);
  }

  /**
   * What a date is now: 'aside' (its email was put aside), 'done', 'ask' (one of several, yours to say), 'new' (an email
   * since says another day than the one you set), 'instead' (the one you set is used), 'past' or 'due'.
   */
  function dateState(app, d, now = Date.now()) {
    if (((app && app.events) || []).some((e) => e.ignored && e.messageId === d.id)) return 'aside';
    if (d.done) return 'done';
    const over = overAt(d) <= now;
    if (d.by !== 'you') {
      const yours = app.dates.filter((h) => h.by === 'you' && h.at && akin(h, d));
      // The day you set counts over what an email said before you did; an interview's, until that interview is over.
      const later = yours.some((h) => (h.set || 0) >= (d.set || 0) && !(h.kind === 'interview' && overAt(h) <= now));
      if (later) return 'instead';
      if (!over && !d.ask && yours.some((h) => !h.done && overAt(h) > now)) return 'new';
    }
    return over ? 'past' : d.ask ? 'ask' : 'due';
  }

  /**
   * A date set by hand: a new one, or (`id`) another day for one there is. It keeps the link of the email's date it is
   * used in place of: the test is the same test.
   */
  function setDate(app, { id = '', kind, detail = '', at, allDay = false } = {}, now = Date.now()) {
    const dates = (app && app.dates) || [];
    const had = dates.find((d) => d.id === id);
    if (!DATE_KINDS.includes(kind) || !(Number(at) > 0)) return app;
    const date = { kind, detail: str(detail) || (had && had.kind === kind ? had.detail : '') || '' };
    const other =
      had || dates.find((d) => d.by !== 'you' && akin(d, date) && ['due', 'ask'].includes(dateState(app, d, now)));
    Object.assign(date, {
      id: (had && had.id) || str(id) || `you:${now}`,
      at: Number(at),
      ends: 0,
      allDay: !!allDay,
      approx: false,
      by: 'you',
      quote: '',
      link: (other && other.kind === kind && other.link) || '',
      from: '',
      // (After every email there is, also one a mail server's clock dates a minute from now.)
      set: Math.max(now, ...dates.filter((d) => d.by !== 'you' && akin(d, date)).map((d) => d.set || 0)),
      done: 0,
      ...(other && other.mail ? { mail: true } : {}),
      ...(other ? { uid: other.uid || other.id } : {}),
    });
    // (A form closes once.)
    const rest = dates.filter((d) => d !== had && !(kind === 'close' && d.kind === 'close'));
    const next = putDates({ ...app }, [...rest, date]);
    delete next.old;
    return settle(next);
  }

  /**
   * A test done, an interview had, an offer answered (or not, after all); its link goes. `id`: the date's, or the email's
   * that gave none ("Do the coding test"), or 'you:test' for a stage set by hand.
   */
  function doneDate(app, id, on = true, now = Date.now()) {
    const dates = (app && app.dates) || [];
    const had = dates.find((d) => d.id === id);
    // (One that never had a date is only its being done.)
    if (had && !on && !had.at && !had.ask) return dropDate(app, id);
    if (had) {
      // (An email since with another day was about the same test.)
      const same = (d) => on && had.by === 'you' && akin(d, had) && dateState(app, d, now) === 'new';
      const next = dates.map((d) => (d === had || same(d) ? { ...d, done: on ? now : 0, link: on ? '' : d.link } : d));
      return settle(putDates({ ...app }, next));
    }
    const e = ((app && app.events) || []).find((x) => x.messageId && x.messageId === id);
    const kind = e ? e.kind : str(id).replace(/^you:/, '');
    if (!on || !['test', 'interview', 'offer'].includes(kind)) return app;
    const date = { id, kind, detail: (e && e.detail) || '', at: 0, ends: 0, allDay: false, approx: false };
    Object.assign(date, {
      by: e ? 'email' : 'you',
      quote: '',
      link: '',
      from: (e && e.from) || '',
      set: now,
      done: now,
    });
    return settle(putDates({ ...app }, [...dates, date]));
  }

  const dropDate = (app, id) => settle(changeDate(app, id, () => []));

  /**
   * Which it is, said by the person: of the days an email gives, `at`; of an email's and the one they set, the email's
   * (`at`), or theirs (0).
   */
  function answerDate(app, id, at, now = Date.now()) {
    const d = ((app && app.dates) || []).find((x) => x.id === id);
    if (!d) return app;
    const yours = (h) => h.by === 'you' && h.at && !h.done && akin(h, d) && h !== d;
    if (!at)
      return settle(
        putDates(
          { ...app },
          app.dates.map((h) => (yours(h) ? { ...h, set: Math.max(now, d.set || 0) } : h)),
        ),
      );
    const chosen = d.ask ? d.ask.find((o) => o.at === at) : d;
    if (!chosen) return app;
    const next = app.dates.filter((h) => !yours(h) || overAt(h) <= now);
    return settle(
      putDates(
        { ...app },
        next.map((x) => (x === d ? { ...without(d, 'ask', 'words'), ...chosen } : x)),
      ),
    );
  }

  /** An application whose links have had their day: gone once the test is done, or a fortnight after. The same when none has. */
  function settleDates(app, now = Date.now()) {
    const stale = (d) => d.link && (d.done || now > overAt(d) + LINK_DAYS * DAY);
    if (!((app && app.dates) || []).some(stale)) return app;
    return { ...app, dates: app.dates.map((d) => (stale(d) ? { ...d, link: '' } : d)) };
  }

  /**
   * The stage, how far it got, and since when, from the events and a stage set by hand: an email never moves an
   * application backwards ("Thank you for applying" after an interview invitation changes nothing), a rejection ends
   * it where it got to, an offer after a rejection stands, and what you set wins over every email before it.
   */
  function settle(app) {
    const a = app || {};
    const m = a.manual && (STAGES.includes(a.manual.stage) || OUTCOMES.includes(a.manual.stage)) ? a.manual : null;
    let reached = 'filled';
    let outcome = null;
    let since = a.date || 0;
    if (m) {
      if (OUTCOMES.includes(m.stage)) {
        outcome = m.stage;
        reached = STAGES.includes(m.reached) ? m.reached : 'filled';
      } else reached = m.stage;
      since = m.at || since;
    }
    // An interview whose date you set is an interview, whatever its email said, or if there was none.
    const yours = (a.dates || []).filter((d) => d.by === 'you' && d.at).map((d) => ({ kind: d.kind, at: d.set || 0 }));
    const events = [...(a.events || []), ...yours]
      .filter((e) => !e.ignored && (!m || e.at > m.at))
      .sort((x, y) => x.at - y.at);
    for (const e of events) {
      const t = TARGET[e.kind];
      if (t === 'rejected') {
        if (outcome !== 'withdrawn' && reached !== 'offer') {
          if (outcome !== 'rejected') since = e.at;
          outcome = 'rejected';
        }
      } else if (t && rank(t) > rank(reached)) {
        reached = t;
        if (!outcome || (t === 'offer' && outcome === 'rejected')) {
          since = e.at;
          if (t === 'offer') outcome = null;
        }
      }
    }
    return Object.assign(a, { stage: outcome || reached, reached, stageAt: since });
  }

  /** The application with an email's event recorded (once per message), the date it gave, and its stage worked out again. */
  function advance(app, event) {
    const a = { ...app, events: [...((app && app.events) || [])] };
    if (!event || !TARGET[event.kind]) return settle(a);
    if (event.messageId && a.events.some((e) => e.messageId === event.messageId)) return settle(a);
    a.events.push({
      at: Number(event.at) || Date.now(),
      kind: event.kind,
      detail: str(event.detail),
      subject: flat(event.subject).slice(0, 200),
      from: flat(event.from).slice(0, 160),
      quote: flat(event.quote).slice(0, QUOTE + 10),
      messageId: str(event.messageId),
    });
    a.events.sort((x, y) => y.at - x.at);
    a.events = a.events.slice(0, MAX_EVENTS);
    delete a.old; // it was sent after all
    if (event.kind === 'sent') delete a.pressed; // answered: said to have gone
    return settle(takeDate(a, event));
  }

  /** The stage set by hand (it wins over the emails before it; later ones still move it on), or cleared with null. */
  function setStage(app, stage, now = Date.now()) {
    const a = { ...app };
    if (stage == null || stage === '') delete a.manual;
    else if (STAGES.includes(stage) || OUTCOMES.includes(stage)) {
      const before = settle({ ...app });
      a.manual = { stage, at: now, ...(OUTCOMES.includes(stage) ? { reached: before.reached } : {}) };
      delete a.old;
      if (stage === 'filled') delete a.pressed; // you say that it didn't go
    }
    return settle(a);
  }

  /* ----------------------------------------------------------------- funnel */

  const isOpen = (a) => !OUTCOMES.includes(a.stage) && a.stage !== 'offer';
  /** The latest news of an application: its newest event's time, or when it was filled. */
  const lastNews = (a) => Math.max(a.date || 0, ...(a.events || []).filter((e) => !e.ignored).map((e) => e.at || 0));

  /** Applications sent and still open with no news for SILENT_DAYS: likely silent rejections. Never one not sent. */
  const silent = (a, now) => a.stage === 'applied' && now - lastNews(a) >= SILENT_DAYS * DAY;

  /** A stage in the words people read: "Rejected after an interview", "Not sent yet". */
  function stageWords(a) {
    if (a.old) return 'Old attempt';
    if (a.stage === 'rejected')
      return a.reached === 'interview' || a.reached === 'offer'
        ? 'Rejected after an interview'
        : a.reached === 'test'
          ? 'Rejected after a test'
          : 'Rejected at the CV screen';
    if (a.stage && a.stage !== 'filled') return LABELS[a.stage] || '';
    return a.pressed ? 'Not confirmed' : 'Not sent yet';
  }

  const NEWS_DAYS = 14; // an invitation this old was answered, or is past answering

  /**
   * What an application needs from you now: { need, group, due }. `need`: 'offer', 'interview' or 'test' (one with a
   * date, or that came in the last fortnight), 'ask' (an email's dates to choose from), 'lapsed' (a test whose day has
   * gone, for a week), 'send' (never sent; `days` to its deadline where there is one), 'late' (its deadline passed first),
   * 'pressed' (you pressed what sends it, and nothing says that it went), 'chase' (no reply for SILENT_DAYS), or ''
   * (nothing). `group` and `due` put a list in that order: what has a day to it, what was never sent, what to chase, what
   * is waiting, what is over; `due` is in days from now, by the clock. With dates of its own: `date` the one it is about,
   * `at` its moment, `also` the others still to come, and `event` the email of one that has none.
   */
  function next(app, { now = Date.now(), closes = '' } = {}) {
    const a = settle({ ...app });
    if (a.old || OUTCOMES.includes(a.stage)) return { need: '', group: 4, due: 0 };
    if (a.stage === 'filled') {
      const s = toSend(a, now, closes);
      if (!a.pressed) return s;
      return { need: 'pressed', group: s.group, due: s.group ? 0 : s.due, ...(s.days >= 0 ? { days: s.days } : {}) };
    }
    const live = liveDates(a, now);
    const all = [...live, ...undated(a, now)].sort((x, y) => x.group - y.group || x.due - y.due);
    if (all.length) {
      const also = live.filter((x) => x !== all[0] && x.group === 0 && x.need !== 'ask').map((x) => x.date);
      return also.length ? { ...all[0], also } : all[0];
    }
    if (silent(a, now)) return { need: 'chase', group: 2, due: 0 };
    // Done and waiting, or gone by: the last of them says which.
    const past = (a.dates || []).filter((d) => d.kind === a.stage && /^(?:done|past)$/.test(dateState(a, d, now)));
    const last = past.sort((x, y) => (y.done || overAt(y)) - (x.done || overAt(x)))[0];
    return { need: '', group: 3, due: 0, ...(last ? { date: last } : {}) };
  }

  /** An application never sent: by when to send it. A closing date set by hand wins over the shortlist's and the posting's. */
  function toSend(a, now, said) {
    const date = (a.dates || []).find((d) => d.kind === 'close' && d.by === 'you' && d.at);
    const closes = date ? dayKey(date.at) : said;
    const more = date ? { at: date.at, date } : {};
    if (!closes) return { need: 'send', group: 1, due: 500 };
    const days = Math.round((Date.parse(closes) - Date.parse(dayKey(now))) / DAY);
    if (days < 0 || (date && !date.allDay && date.at < now))
      return { need: 'late', group: 1, due: 1000, days, ...more };
    const due = date && !date.allDay ? (date.at - now) / DAY : days;
    return { need: 'send', group: days <= 7 ? 0 : 1, due, days, ...more };
  }

  /** What an application's dates need of you: each { need, group, due, at, date }. */
  function liveDates(a, now) {
    const states = new Map((a.dates || []).map((d) => [d, dateState(a, d, now)]));
    const days = (t) => (t - now) / DAY;
    // The one you set isn't said while an email since puts it in doubt: which it is comes first.
    const asks = (d) => /^(?:ask|new)$/.test(states.get(d));
    const inDoubt = (d) => d.by === 'you' && [...states.keys()].some((x) => asks(x) && akin(x, d));
    return [...states].flatMap(([date, state]) => {
      if (date.kind === 'close') return [];
      if (state === 'due')
        return inDoubt(date) ? [] : [{ need: date.kind, group: 0, due: days(dueAt(date)), at: date.at, date }];
      if (asks(date)) {
        const open = (date.ask || [date]).filter((o) => overAt({ ...o, kind: date.kind }) > now);
        const yours = [...states.keys()].filter((d) => d.by === 'you' && states.get(d) === 'due' && akin(d, date));
        const at = Math.min(...[...open, ...yours].map(dueAt));
        return [{ need: 'ask', group: 0, due: days(at), at, date }];
      }
      // A test whose day has gone, unless it was plainly done (an interview followed) or has another day now.
      const since = -days(overAt(date));
      const moved =
        rank(a.stage) > rank(date.kind) ||
        a.dates.some((d) => d !== date && d.at && akin(d, date) && (d.set || 0) > (date.set || 0));
      if (state !== 'past' || date.ask || date.kind === 'interview' || moved || since > LAPSED_DAYS) return [];
      return [{ need: 'lapsed', group: 1, due: since, at: date.at, date }];
    });
  }

  /**
   * The test, interview or offer an application stands at, when its email gave no date and nothing says it was done: one
   * that came in the last fortnight. An offer first, then an interview, then a test, after what is due tonight.
   */
  function undated(a, now) {
    const due = { offer: 1, interview: 1.9, test: 3 }[a.stage];
    if (!due || now - (a.stageAt || 0) >= NEWS_DAYS * DAY) return [];
    const item = { need: a.stage, group: 0, due };
    if (!(a.dates || []).length) return [item];
    // An email is answered by its own date, or by one for the same thing that was still to come, or done, after it.
    const until = (d) => Math.max(d.set || 0, d.done || 0, overAt(d));
    const events = (a.events || []).filter((e) => !e.ignored && e.kind === a.stage);
    const said = events.length ? events : [{ kind: a.stage, detail: '', at: a.stageAt || 0 }];
    const open = said.find(
      (e) => !a.dates.some((d) => d.kind === e.kind && (d.id === e.messageId || (akin(d, e) && until(d) >= e.at))),
    );
    return open ? [{ ...item, event: open }] : [];
  }

  /**
   * How far applications got: { total, stages: [{ stage, label, count, movedOn, share }], rejected: { screen, test,
   * interview, offer, total }, withdrawn, open, silent, unsent }. Old attempts are no part of it. `count` is those that reached the stage, `movedOn` those of
   * them that went further (a rejection ends one where it got to).
   */
  function funnel(apps, now = Date.now()) {
    const all = (apps || []).filter((a) => !a.old).map((a) => settle({ ...a }));
    const list = all.filter((a) => a.stage !== 'withdrawn');
    const reached = (s) => list.filter((a) => rank(a.reached) >= rank(s)).length;
    const stages = STAGES.map((stage, i) => {
      const count = reached(stage);
      const next = STAGES[i + 1];
      const movedOn = next ? reached(next) : 0;
      return { stage, label: LABELS[stage], count, movedOn, share: count && next ? movedOn / count : null };
    });
    const rej = list.filter((a) => a.stage === 'rejected');
    const at = (stages) => rej.filter((a) => stages.includes(a.reached)).length;
    return {
      total: list.length,
      stages,
      rejected: {
        screen: at(['filled', 'applied']),
        test: at(['test']),
        interview: at(['interview']),
        total: rej.length,
      },
      offers: list.filter((a) => a.stage === 'offer').length,
      withdrawn: all.length - list.length,
      unsent: list.filter((a) => a.stage === 'filled').length,
      open: list.filter((a) => isOpen(a) && a.stage !== 'filled').length,
      silent: list.filter((a) => silent(a, now)).length,
    };
  }

  const share = (n, d) => `${n} of ${d}`;

  /**
   * Where you're being cut, plainly, once ENOUGH applications have an outcome (a rejection, an offer, or a step past a
   * test or an interview): rejections before any test or interview point at the CV, after tests at the tests, after
   * interviews at the interviews. No reply after 30 days is said apart, never counted as a rejection.
   * → [{ tone: 'warn'|'ok'|'info', text }].
   */
  function diagnose(apps, now = Date.now()) {
    const f = funnel(apps, now);
    const list = (apps || [])
      .filter((a) => !a.old)
      .map((a) => settle({ ...a }))
      .filter((a) => a.stage !== 'withdrawn');
    const out = [];
    const reachedTest = list.filter((a) => rank(a.reached) >= rank('test'));
    const decided = list.filter(
      (a) => a.stage === 'rejected' || a.stage === 'offer' || rank(a.reached) >= rank('interview'),
    ).length;
    if (decided < ENOUGH) {
      out.push({
        tone: 'info',
        text: `Too few outcomes yet to say where you’re being cut: ${decided} so far. It says once ${ENOUGH} applications have a rejection, an offer or an interview.`,
      });
    } else {
      const r = f.rejected;
      if (r.total && r.screen / r.total >= 0.6 && r.screen >= 3)
        out.push({
          tone: 'warn',
          text: `${share(r.screen, r.total)} rejections came before any test or interview: your CV is the first thing to fix (Settings › Cover letters & AI › Check my CV), and a CV tailored to each job.`,
        });
      // Of those that sent a test and have decided since: how many didn't go further.
      const afterTest = reachedTest.filter((a) => a.stage === 'rejected' || rank(a.reached) > rank('test'));
      const cutAtTest = afterTest.filter((a) => a.stage === 'rejected' && a.reached === 'test');
      if (afterTest.length >= 3 && cutAtTest.length / afterTest.length >= 0.5) {
        const kinds = {};
        for (const a of cutAtTest) {
          const e = (a.events || []).find((x) => x.kind === 'test');
          const k = (e && e.detail) || 'assessment';
          kinds[k] = (kinds[k] || 0) + 1;
        }
        const named = {
          video: 'video interviews',
          coding: 'coding tests',
          game: 'game-based tests',
          assessment: 'online tests',
        };
        const which = Object.entries(kinds)
          .sort((x, y) => y[1] - x[1])
          .map(([k, n]) => `${n} after ${named[k] || 'tests'}`)
          .join(', ');
        out.push({
          tone: 'warn',
          text: `${share(cutAtTest.length, afterTest.length)} firms that sent you a test didn’t take you further (${which}): practise the tests (numerical and verbal reasoning, situational judgement, coding, recorded interviews) before the next ones.`,
        });
      }
      const interviewed = list.filter(
        (a) => rank(a.reached) >= rank('interview') && (a.stage === 'rejected' || a.stage === 'offer'),
      );
      const cutAtInterview = interviewed.filter((a) => a.stage === 'rejected');
      if (interviewed.length >= 3 && cutAtInterview.length / interviewed.length >= 0.5)
        out.push({
          tone: 'warn',
          text: `${share(cutAtInterview.length, interviewed.length)} interviews ended in a rejection: your CV and tests are getting you through, so practise interviews (your story, “Why us?”, technical questions).`,
        });
      if (!out.length)
        out.push({
          tone: 'ok',
          text: `No one stage stands out: of ${f.total - f.unsent} applications sent, ${f.stages[2].count} reached a test, ${f.stages[3].count} an interview and ${f.offers} an offer.`,
        });
    }
    if (f.silent)
      out.push({
        tone: 'info',
        text: `${f.silent} ${f.silent === 1 ? 'application has' : 'applications have'} had no reply for ${SILENT_DAYS} days or more: likely ${f.silent === 1 ? 'a silent rejection' : 'silent rejections'}, not counted above.`,
      });
    return out;
  }

  const tracker = {
    STAGES,
    OUTCOMES,
    LABELS,
    SILENT_DAYS,
    employerOf,
    knownAs,
    mailedRole,
    firmOf,
    whereOf,
    fold,
    compact,
    sameApplication,
    findApplication,
    standing,
    mergeApps,
    goesBefore,
    mergeDuplicates,
    keeper,
    restore,
    takeBack,
    real,
    weak,
    sentAt,
    next,
    takeDate,
    setDate,
    doneDate,
    dropDate,
    answerDate,
    settleDates,
    dateState,
    dueAt,
    overAt,
    dayKey,
    roleKey,
    stageWords,
    slugOf,
    TESTS,
    fromSystem,
    worth,
    plainText,
    classify,
    match,
    advance,
    setStage,
    settle,
    funnel,
    diagnose,
    silent,
    lastNews,
    namings,
    namedIn,
    jobKeys,
  };
  JTF.tracker = tracker;
  if (typeof module === 'object' && module.exports) module.exports = tracker;
})(typeof globalThis !== 'undefined' ? globalThis : this);
