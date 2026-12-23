/*
 * JobToFill — was there an application for this job before? Asked of the log (lib/tracker.js) before anything is filled
 * in, so that nobody applies twice without being told.
 *
 *   tracker.earlier(apps, here, now, { skip })  → the application there was for the job a page is about, or null
 *   tracker.atFirm(apps, here, { skip })        → what was sent to its employer, newest first
 *
 * Not tracker.tie(), which asks whether a fill belongs to an entry and says no on purpose where the person still needs
 * telling: turned down, a fortnight old, put away. Two things are compared, the address (a job's number, or its
 * posting's own page) and the names (employer, role, office and intake), and every rule here was measured on real
 * postings (tests/unit/earlier.test.js): one that would stop somebody applying for another job is worse than a repeat
 * missed. Pure: no storage, no network.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const { firmOf, whereOf, roleKey, fold, compact, sentAt, standing, employerOf, knownAs, rolesIn, settle } =
    JTF.tracker;

  const DAY = 86400000;
  // A name says the same job for this long, and may for this long: a firm's next intake reads the same.
  const SEASON_DAYS = 200;
  const YEAR_DAYS = 330;

  const str = (v) => (v == null ? '' : String(v)).trim();
  const share = (x, y) => [...x].some((v) => new Set(y).has(v));

  /** `fn` of a text, worked out once: a log names the same few employers, places and addresses over and over. */
  function once(fn) {
    const known = new Map();
    return (key) => {
      if (!known.has(key)) {
        if (known.size > 5000) known.clear();
        known.set(key, fn(key));
      }
      return known.get(key);
    };
  }

  /* ------------------------------------------------------------ addresses */

  // Boards whose job numbers are their own across every employer (as in tracker.js).
  const SHARED_IDS = /^(greenhouse|lever|ashby|smartrecruiters)$/;
  // The steps of a form after its page's own address: "/vacation-scheme/apply", "/applications/new".
  const STEPS =
    /(?:\/(?:apply|apply-?now|apply-?online|applications?|application-?form|form|new|start|login|sign-?in|register|confirmation|thank-?you|thanks|step[-_]?\d+|\d))+$/;
  // Addresses all of a site's jobs share: no job's own page.
  const SHARED_PAGE =
    /^$|\/(?:home|main|app|portal|candidates?|users?|my-?(?:applications?|account|profile|jobs)|index|dashboard|profile|account|createaccount|candidatelogin|careers?|jobs?|vacancies|positions?|openings?|roles?|search|job-search|open-roles|search-results|results|opportunities|early-careers|early-talent|students?|graduates?|students-and-graduates|campus|details?|join(?:-us)?|work-with-us|recruitment|adv)$|^\/[a-z]{2}(?:[-_][a-z]{2})?$/;
  // One page for several of a firm's programmes: Withers' "/london-vacation-schemes", Farrer's "/training-contracts".
  const LISTS =
    /(?:^|[-_/])(?:internships|placements|apprenticeships|programmes|programs|schemes|contracts|weeks|opportunities|roles|jobs)$/;
  // What says where a visitor came from, or how the page is shown, never which job it is.
  const TAGS =
    /^(?:utm_\w+|gh_src|gclid|fbclid|msclkid|source|src|ref|referrer|trid|iisn?|lever-source|lang(?:uage)?|locale|step|page|tab)$/;

  /** An address without its tags, its steps and its capitals; '' for one all of a site's jobs share. */
  function pageOf(url) {
    const u = new URL(url.toLowerCase());
    // ("?ref=linkedin" is a tag, "?ref=GR1043" the job's.)
    const tag = (k) => TAGS.test(k) && !(k === 'ref' && /\d/.test(u.searchParams.get(k)));
    for (const k of [...u.searchParams.keys()]) if (tag(k)) u.searchParams.delete(k);
    const route = /^#!?(\/[^?]*)/.exec(u.hash);
    const path = (route ? route[1] : u.pathname).replace(/\.(?:aspx?|html?|php|jsp)$/, '');
    const own = path.replace(/\/+$/, '').replace(STEPS, '');
    return SHARED_PAGE.test(own) ? '' : u.hostname.replace(/^www\./, '') + own + u.search;
  }

  /**
   * What an address says of its job: { url, host, board, at (where its number is used: a board and its tenant, else the
   * host), shared (a board whose numbers are the same whoever the employer), id, ids (every number it has: a site's own
   * is told from the job's by what differs), form, slug, page (its own page, when it has no number) }, or null.
   */
  const placeOf = once((said) => {
    const url = JTF.application.behind(said);
    const j = JTF.application.jobIdentity(url);
    if (!j.host) return null;
    const host = j.host.toLowerCase().replace(/^www\./, '');
    const board = j.board || '';
    const other = str(JTF.jobpage && JTF.jobpage.ats(url).jobId).toLowerCase();
    return {
      url,
      host,
      board,
      at: board && j.tenant ? `${board} ${compact(j.tenant)}` : host,
      shared: SHARED_IDS.test(board) ? board : '',
      id: j.id,
      ids: [...new Set([...(j.ids || []), j.id, other].filter(Boolean))],
      form: !!j.form,
      slug: j.id ? '' : j.slug,
      page: j.id || board ? '' : pageOf(url),
    };
  });
  const placesOf = (a) => [...new Set([a.url, a.jobUrl].filter(Boolean))].map(placeOf).filter(Boolean);

  /** A job's number as its address writes it: "R57170". */
  function written({ url, id }) {
    const at = url.toLowerCase().lastIndexOf(id);
    return at < 0 ? id : url.slice(at, at + id.length);
  }

  // A posting and its form may be numbered apart on one board (SmartRecruiters: 744000152107209, then a uuid).
  const series = (id) => (/^[\da-f]{8}-/.test(id) ? 'uuid' : /^\d+$/.test(id) ? Math.round(id.length / 3) : 'code');

  /** Two addresses: 'number' (one job's), 'posting' (one page), 'other' (two jobs), 'long' (one long number on two sites) or ''. */
  function byAddress(p, q) {
    const here = p.at === q.at || (!!p.shared && p.shared === q.shared) || (p.host === q.host && p.id === q.id);
    if (p.id && q.id) {
      if (!here) return p.id === q.id && p.id.replace(/\D/g, '').length >= 6 ? 'long' : '';
      // (Every job of Mace's ends in one number: each has another of its own.)
      const more = (x, y) => x.ids.some((n) => !y.ids.includes(n));
      if (p.id === q.id && !(more(p, q) && more(q, p))) return 'number';
      return p.id === q.id || series(p.id) === series(q.id) ? 'other' : '';
    }
    if (p.host !== q.host || p.id || q.id) return '';
    if (p.page && p.page === q.page) return 'posting';
    return p.slug && q.slug ? (p.slug === q.slug ? 'posting' : 'other') : '';
  }

  /* -------------------------------------------------------------- the role */

  // prettier-ignore
  const MONTHS = ['jan(?:uary)?', 'feb(?:ruary)?', 'mar(?:ch)?', 'apr(?:il)?', 'may', 'june?', 'july?', 'aug(?:ust)?', 'sept?(?:ember)?', 'oct(?:ober)?', 'nov(?:ember)?', 'dec(?:ember)?'].map((m) => new RegExp(`^${m}$`));
  // One word written two ways: "Software Engineering Internship" is the "Software Engineer Intern".
  const SAME_WORD = [
    [/^intern(?:s|ships?)?$/, 'intern'],
    [/^(?:grad(?:s|uates?)?|ncg)$/, 'graduate'],
    [/^placements?$/, 'placement'],
    [/^apprentice(?:s|ships?)?$/, 'apprentice'],
    [/^engineer(?:s|ing)?$/, 'engineer'],
    [/^(?:dev|developers?|development)$/, 'developer'],
    [/^(?:traders?|trading)$/, 'trader'],
    [/^research(?:ers?)?$/, 'research'],
    [/^(?:scientists?|sciences?)$/, 'science'],
    [/^consult(?:ants?|ing|ancy)$/, 'consult'],
    [/^account(?:ants?|ing|ancy)$/, 'account'],
    [/^quant(?:itative)?$/, 'quantitative'],
    [/^(?:tech|technology|technologies)$/, 'technology'],
    [/^(?:ops|operations?)$/, 'operations'],
    [/^survey(?:ors?|ing)$/, 'survey'],
    [/^design(?:ers?)?$/, 'design'],
  ];
  // Words that tell no two of a firm's roles apart.
  const FILLER = new Set(
    'the a an of for and in at to with on our your i m f d w x h div programme programmes program programs scheme schemes opportunity opportunities role roles position job jobs vacancy details new application applications open now apply start starts starting date office offices only university campus early careers career emea europe eu all genders gender uk us usa gb hybrid remote based full time hours'.split(
      ' ',
    ),
  );
  // (An "Applications Engineer" is no "Engineer"; "Applications now open" is nothing.)
  const WITH_APPS = /^(?:engineer|develop|support|security|consult|specialist|scien|architect|analyst|test)/;
  // Words of a firm's name that are work too: DV Trading's "Trading Intern", Bank of America's "Banking Analyst".
  const WORK =
    /^(?:capital|partners|management|technolog\w*|securities|investments?|bank(?:ing)?|financial|finance|trading|research|consult\w*|engineering|energy|systems?|data|design|law|legal|insurance|asset|wealth|markets?|consumer|digital|risk|associates)$/;
  const SEASON = /^(?:summer|winter|spring|autumn|fall)$/;
  // The kinds of contract: "Quantitative Researcher" is no "Quantitative Researcher Intern".
  const KIND = /^(?:intern|graduate|placement|apprentice|insight|off|vacation|contract)$/;
  // …and what else many of one firm's programmes are called.
  const PLAIN =
    /^(?:intern|graduate|placement|apprentice|analyst|associate|insight|week|work|experience|year|off|cycle|month|\d+)$/;
  // A title that names a job. Without one of these it may be any heading of a page's.
  const JOB =
    /\b(?:intern(?:s|ships?)?|graduates?|grads?|placements?|apprentic\w+|analysts?|associates?|engineers?|engineering|developers?|traders?|trading|research\w*|scientists?|consult\w+|solicitors?|paralegals?|lawyers?|surveyors?|accountants?|architects?|designers?|managers?|supervisors?|specialists?|assistants?|executives?|coordinators?|administrators?|advis[eo]rs?|officers?|technicians?|receptionists?|teachers?|tutors?|nurses?|drivers?|chefs?|baristas?|cashiers?|(?:team|crew) members?|trainees?|co-?ops?|quants?|actuar\w+|insight|discovery|discover|academy|fellowships?|vacation|training contracts?|schemes?|programmes?|programs?|work experience|weeks?|off[- ]cycle|year in industry|summer|spring)\b/i;
  const HEADING =
    /^(?:open|our|all|current|search|browse|early|find|view|explore|student|vacanc|jobs?\b|careers?\b|detail|applications? form|thank|error|bad gateway|404|page|unavailable|join|welcome|home$|sign (?:in|up)|log ?in)\b[^0-9]*$/i;
  const A_ROLE = /\b(?:intern\w*|graduate \w+|placement|analyst|engineer|week)\b/i;

  // Looking a place up is the slowest thing here: a whole title is asked first (most name none), then its rarer words.
  const namesPlace = once((words) => whereOf(words).towns.length + whereOf(words).countries.length > 0);
  const everyday = (w) => /\d/.test(w) || FILLER.has(w) || SEASON.test(w) || WORK.test(w) || JOB.test(w);
  const isPlace = (words) => !words.some(everyday) && namesPlace(words.join(' '));

  /** A title's words, its firm's left out, those that say where apart: "Trading Intern, London" → [trading, intern], [london]. */
  function wordsOf(title, company, placed) {
    const firm = new Set(
      fold(company)
        .split(' ')
        .filter((w) => w.length > 1 && !WORK.test(w)),
    );
    const words = fold(title)
      .split(' ')
      .filter((w) => w && !firm.has(w));
    if (!placed) return [words, []];
    const place = words.map((w) => isPlace([w]));
    // ("Hong Kong": a place only together.)
    words.forEach((w, i) => {
      if (i && !place[i - 1] && !place[i] && isPlace([words[i - 1], w])) place[i - 1] = place[i] = true;
    });
    return [words.filter((w, i) => !place[i]), words.filter((w, i) => place[i])];
  }

  const oneWay = (w) =>
    (SAME_WORD.find(([re]) => re.test(w)) || [0, w.length > 4 ? w.replace(/([^s])s$/, '$1') : w])[1];

  /**
   * A role read for comparing: { words (what the job is), years, until (the second of "2026/27"), terms ("H1"; "M3" for
   * March), seasons, places (the words of its title that say where), towns and countries (those they are), plain (names no
   * kind of job) }, or null for none, a step's heading or a list's.
   */
  function roleOf(role, company) {
    const title = str(role)
      .replace(/\((?:[a-z]\s*\/\s*)+[a-z*]+\)|\(all genders?\)/gi, ' ')
      .replace(/[([]?\b(?:JR|REQ|R|ID|Ref)[-_ #.:]*\d{3,}(?!\d)[)\]]?/gi, ' ')
      .replace(/\bC(\+\+|#)/gi, (m, sign) => (sign === '#' ? 'csharp' : 'cpp'));
    const plain = !JOB.test(title);
    if (!roleKey(title) || (HEADING.test(title) && !A_ROLE.test(title))) return null;
    const out = { words: new Set(), years: new Set(), until: '', terms: new Set(), seasons: new Set(), plain };
    const text = title
      .replace(/\b20([2-3]\d)\s*[-/–]\s*(?:20)?([2-3]\d)\b/g, (m, from, to) => {
        if (+to !== +from + 1) return m;
        out.until = `20${to}`;
        return `20${from}`;
      })
      .replace(/(^|\s)['’](2\d)\b/g, ' 20$2 ')
      .replace(/\b([SHQ])\s?([1-4])\b|\b([1-4])([SHQ])(?=\b|\d{4})/gi, (m, a, n, n2, a2) => {
        out.terms.add(`${(a || a2).toUpperCase().replace('S', 'H')}${n || n2}`);
        return ' ';
      });
    const { towns, countries } = whereOf(company ? text.replace(company, ' ') : text);
    const [words, places] = wordsOf(text, company, towns.length + countries.length > 0);
    words.forEach((w, i, all) => {
      const month = MONTHS.findIndex((m) => m.test(w)) + 1;
      if (/^20[2-3]\d$/.test(w)) out.years.add(+w);
      else if (month && (w !== 'may' || /^20/.test(all[i + 1]))) out.terms.add(`M${month}`);
      else if (w === 'industrial' || (w === 'industry' && all[i - 1] === 'in')) out.seasons.add('year');
      else if (SEASON.test(w)) out.seasons.add(w === 'fall' ? 'autumn' : w);
      else if (!FILLER.has(w) || (/^application/.test(w) && WITH_APPS.test(all[i + 1]))) out.words.add(oneWay(w));
    });
    // (A heading of one word, "Benefits", says nothing.)
    if (plain && out.words.size < 2) return null;
    return { ...out, places, towns, countries };
  }

  // (Not "Intern, Software Engineer", which is the "Software Engineer Intern".)
  const inOrder = ({ words }) => [...words].filter((w) => !PLAIN.test(w)).join(' ');

  /** Two roles: 'same', 'part' (one says a word or two more than the other), 'other', or '' when one isn't said. */
  function byRole(x, y, towns) {
    if (!x || !y) return '';
    const only = (p, q) => [...p].filter((w) => !q.has(w) && !towns.has(w));
    const [a, b] = [only(x.words, y.words), only(y.words, x.words)];
    const [s, t] = [only(x.seasons, y.seasons), only(y.seasons, x.seasons)];
    if (!x.words.size && !y.words.size) return share(x.seasons, y.seasons) ? 'same' : 'part';
    if ((s.length && t.length) || (a.length && b.length)) return 'other';
    // "Internship 2027" is the summer's: a spring one says so. (A placement is the year's, beside a "Summer Placement".)
    const usual = x.words.has('placement') ? 'year' : 'summer';
    const more = [...a, ...b];
    // ("Systems Engineer Intern" is another job than "Engineering Systems Intern".)
    if (!more.length) return [...s, ...t].some((v) => v !== usual) || inOrder(x) !== inOrder(y) ? 'part' : 'same';
    if (more.length > 2 || more.some((w) => KIND.test(w)) || x.plain || y.plain) return 'other';
    // "Summer Internship" alone is in every programme's name.
    return [...(a.length ? y : x).words].some((w) => !PLAIN.test(w)) ? 'part' : 'other';
  }

  // Words of a location that name no place: "Office - USA - CA - Headquarters".
  const BUILDING =
    /^(?:offices?|headquarters?|campus|sites?|onsite|building|floor|street|road|avenue|house|tower|plaza|centre|center)$/;

  /**
   * Two offices: 'apart', 'unsure' (a town no map has beside another place, a title that names a town beside a wider place)
   * or '' when they fit.
   */
  function byPlace(a, b, x, y) {
    // (What a title names beats the page's location, which may be the firm's.)
    const at = (location, role) => {
      const w = whereOf(location);
      const titled = !!(role && role.towns.length);
      const towns = titled ? role.towns : w.towns;
      const countries = role && role.countries.length ? role.countries : w.countries;
      return { towns, countries, words: towns.length ? [] : w.words.filter((v) => !BUILDING.test(v)) };
    };
    const [p, q] = [at(a.location, x), at(b.location, y)];
    // ("… - San Jose, US" beside "… - San Francisco, US", one place to the map.)
    const [here, there] = [x, y].map((role) => (role ? role.places : []));
    const lacks = (z, w) => w.some((v) => !z.includes(v));
    const differ = lacks(here, there) && lacks(there, here);
    if (p.towns.length && q.towns.length) return !share(p.towns, q.towns) ? 'apart' : differ ? 'unsure' : '';
    if (p.countries.length && q.countries.length && !share(p.countries, q.countries)) return 'apart';
    // ("Medicine Hat, Alberta" beside "Red Deer, Alberta".)
    if (p.words.length && q.words.length)
      return !share(p.words, q.words) ? 'apart' : lacks(p.words, q.words) && lacks(q.words, p.words) ? 'unsure' : '';
    // ("… - Belfast, UK" beside "… - UK", both of them "Remote".)
    const wider = (role, z, location) =>
      role && role.towns.length && !z.towns.length && (z.countries.length || location);
    if (differ || wider(x, q, str(b.location)) || wider(y, p, str(a.location))) return 'unsure';
    const known = (z) => z.towns.length || z.countries.length;
    return (p.words.length && known(q)) || (q.words.length && known(p)) ? 'unsure' : '';
  }

  /** The year an application made at `at` is for, when nothing says: from July, the next. */
  const yearFor = (at) => new Date(at).getUTCFullYear() + (new Date(at).getUTCMonth() >= 6 ? 1 : 0);

  /** Two intakes, the first applied to at `at`: 'same', 'unsure', 'past' (the page's is a later one) or 'other'. */
  function byIntake(x, y, at, now) {
    const days = (now - at) / DAY;
    const old = days <= SEASON_DAYS ? 'same' : days <= YEAR_DAYS ? 'unsure' : 'past';
    if (!x || !y) return old;
    const [p, q] = [x.years, y.years];
    if (x.terms.size && y.terms.size && !share(x.terms, y.terms) && (!p.size || !q.size || share(p, q))) return 'other';
    if (p.size && q.size) {
      if (!share(p, q)) {
        // ("2026/27 Placement" may be another page's "2027 Placement".)
        if (!x.until !== !y.until && (q.has(+x.until) || p.has(+y.until))) return 'unsure';
        return Math.max(...p) < Math.min(...q) ? 'past' : 'other';
      }
      // ("Off-Cycle Internship, July 2027" beside "…2027", which may be January's. A summer's says no more.)
      const terms = [...x.terms, ...y.terms];
      return x.terms.size !== y.terms.size && terms.some((t) => !/^M[5-7]$/.test(t)) ? 'unsure' : 'same';
    }
    if (!p.size && !q.size) return old;
    const said = Math.max(...p, ...q);
    const guess = yearFor(p.size ? now : at);
    if (said === guess) return old;
    return q.size && said > guess && days > SEASON_DAYS ? 'past' : 'unsure';
  }

  /* ---------------------------------------------------------- the employer */

  // What a page's title leaves stuck to a name: "Marshall Wace Internship Programmes", "Astera Labs Early Career - North
  // America 2027".
  const BOARD =
    /\s+early (?:careers?|talent)\b.*$|(?:\s+(?:and|&|careers?|jobs?|recruitment|early|talent|campus|student|graduate|internships?|programmes?|programs?))+$/i;
  const aliases = once((company) => knownAs(company).flatMap((n) => [fold(n), compact(n)]));

  const FIRM = ['company', 'title', 'url', 'jobUrl', 'atsCompany']; // (all that firmOf() reads)
  const firmSaid = once((said) => {
    const a = Object.fromEntries(said.split('\n').map((v, i) => [FIRM[i], v]));
    const company = a.company.replace(BOARD, '');
    const f = firmOf({ ...a, company });
    return { ...f, company, names: [...f.names, ...aliases(company)], from: [f.tenant, f.site].filter(Boolean) };
  });
  /** Who an entry is with (tracker.firmOf), its other names among them: "JPMC" is J.P. Morgan. */
  const firmFacts = (a) => firmSaid(FIRM.map((k) => str(a[k]).replace(/\s+/g, ' ')).join('\n'));

  /**
   * Could an entry's employer be this one? A quick look for any of its names in what the entry says, before both are read:
   * most of a log is with others. (Of a short name, "LSEG", only the first letter need be the other's.)
   */
  function hinted(firm) {
    const own = compact(firm.company || firm.names[0]);
    // (A form at rbc.wd3.myworkdayjobs.com is the Royal Bank of Canada's.)
    const words = [...firm.names, ...firm.from, ...firm.from.flatMap(aliases)].flatMap((n) => [
      compact(n),
      ...fold(n).split(' '),
    ]);
    const tells = (w) => w.length > 2 && !WORK.test(w) && !/^(?:the|and|group|global)$/.test(w);
    const hints = [...new Set([own, ...firm.from.map(compact), ...words.filter(tells)])].filter(Boolean);
    const plain = (said) => said.toLowerCase().replace(/[^a-z\d]+/g, '');
    return (a) => {
      if (!hints.length) return false;
      const company = a.company || '';
      const name = plain(company);
      if (own && company && (name.length <= 6 || /[^ -~]/.test(company))) return true;
      if (own && own.length <= 6 && name[0] === own[0]) return true;
      const said = `${a.url || ''} ${a.jobUrl || ''} ${a.atsCompany || ''} ${company ? '' : a.title || ''}`;
      const text = name + plain(said);
      return hints.some((w) => text.includes(w));
    };
  }

  /** Does one name start with the other ("Mako", "Mako Trading")? */
  function leads(a, b) {
    const [p, q] = [fold(a), fold(b)].sort((m, n) => m.length - n.length);
    return compact(p).length > 3 && q.startsWith(`${p} `);
  }

  /** Two employers: 'same', 'alike' (a name that may be the other's: "Citadel", "Citadel Securities"), 'other' or '' (not said). */
  function byFirm(x, y) {
    const [named, too] = [x, y].map((f) => f.names.length > 0 && !f.titled);
    const system = !!x.tenant && x.tenant === y.tenant;
    // (A site shared by many, docs.google.com, says nothing by itself.)
    if (!named && !too) return system ? 'same' : '';
    if (share(x.names, y.names)) return 'same';
    const both = named && too;
    const near = share(x.from, y.from);
    const alike =
      share(x.loose, y.loose) ||
      leads(x.company, y.company) ||
      (!!JTF.jobpage &&
        Math.min(compact(x.company).length, compact(y.company).length) > 2 &&
        JTF.application.sameFirm(x.company, y.company) === true);
    if (share(x.names, y.from) || share(y.names, x.from)) return both && !alike && !near ? 'alike' : 'same';
    // (Two firms on one platform no list knows: "Training Contract" at Bristows and at HFW.)
    if (near) return !both || alike ? 'same' : system ? 'alike' : 'other';
    if (alike) return 'alike';
    return both || (x.from.length && y.from.length) ? 'other' : '';
  }

  /* ----------------------------------------------------------- one of the log */

  /** The role of an entry; of one made from an email, the one its words name ("Thank you for applying to Summer Analyst"). */
  function roleSaid(a) {
    if (a.role || a.url) return a.role || '';
    const words = [a.title, ...(a.events || []).flatMap((e) => [e.subject, e.quote])];
    return words.flatMap((w) => rolesIn(str(w).replace(/[“”"]/g, '')))[0] || '';
  }

  /** A page, or an entry, as the comparing needs it. */
  const read = (a, at = placesOf(a)) => ({
    a,
    at,
    role: roleOf(roleSaid(a), a.company),
    towns: whereOf(a.location).towns.length ? [] : whereOf(a.location).words,
    // A number its page or an email said, that no address of its has.
    number: at.some((p) => p.ids.includes(str(a.jobId).toLowerCase())) ? '' : str(a.jobId).toLowerCase(),
  });

  /**
   * A number one of them has only from its page or an email, beside the other's: 'number' (that one: "R205154"), 'other'
   * (another of its kind) or ''.
   */
  function byNumber(x, y) {
    if (!x.number && !y.number) return '';
    const has = (z, n) => z.number === n || z.at.some((p) => p.ids.includes(n));
    if ((x.number && has(y, x.number)) || (y.number && has(x, y.number))) return 'number';
    const [n, m] = [x, y].map((z) => z.number || (z.at.find((p) => p.id) || {}).id);
    return n && m && series(n) === series(m) ? 'other' : '';
  }

  /** Could an entry's addresses be this page's: its number in them, or its site? A quick look, before they are read. */
  function near(a, places) {
    const text = `${a.url || ''} ${a.jobUrl || ''}`.toLowerCase();
    return places.some((p) => text.includes(p.id || p.host));
  }

  /** The surest of what two sets of addresses say: [what (byAddress), the entry's, the page's] or null. */
  function byAddresses(from, to) {
    const ties = from.flatMap((p) => to.map((q) => [byAddress(p, q), p, q]));
    for (const kind of ['number', 'posting', 'long', 'other']) {
      const tie = ties.find(([k]) => k === kind);
      if (tie) return tie;
    }
    return null;
  }

  /** What an address that is this job's says of an entry, last sent or filled `days` ago: { sure, why, intake } or null. */
  function sameAddress([kind, p, q], { firm, role, intake, dated, days }) {
    const by = (sure, when = intake) => ({ sure, why: kind === 'posting' ? 'posting' : 'number', intake: when });
    if (kind === 'posting') {
      if (role === 'other' || intake === 'other' || firm === 'other') return null;
      // (Its address must name one, "/careers/insight-programme": else it may be all of a site's jobs'.)
      const list = LISTS.test(p.page.split('?')[0]);
      const names = !list && (p.slug || JOB.test(p.page.replace(/[-_/]/g, ' ')));
      return by(intake !== 'same' || !(names || (list ? role === 'same' : role)) ? 'maybe' : names ? 'sure' : 'likely');
    }
    // A posting kept open for the next intake, its title changed or a year gone by.
    const when =
      dated && intake !== 'other' ? intake : days > YEAR_DAYS ? 'past' : days > SEASON_DAYS ? 'unsure' : 'same';
    if (dated && when === 'past') return by('maybe', when);
    // One long number on two sites: the employer's own page, and its board's.
    if (kind === 'long')
      return firm === 'other' ? null : by(firm === 'same' && role !== 'other' ? 'sure' : 'maybe', when);
    // (Not the job's own: a campaign's number, a small firm's one form for all its roles.)
    const doubt = role === 'other' && !p.board && (p.form || pageOf(p.url) !== pageOf(q.url));
    return by(doubt ? 'maybe' : 'sure', when);
  }

  /** When an application was sent, else its button was pressed, else it was last filled. */
  const whenOf = (a) => sentAt(a) || (a.pressed && a.pressed.at) || a.updatedAt || a.date || 0;

  /**
   * An entry, sent or last filled at `at`, against the page: { sure, why, intake, other } or null. `sure`: 'sure' the
   * job's number or its posting's page; 'likely' the employer, role, office and intake by name; 'maybe' one of those half
   * known, or the same name under another number.
   */
  function compare(app, here, now) {
    let places = near(app, here.at) ? placesOf(app) : null;
    let tie = places && byAddresses(places, here.at);
    const known = !!tie && tie[0] !== 'other';
    const firm = known || here.hinted(app) ? byFirm(firmFacts(app), here.firm) : 'other';
    if (!known && firm !== 'same' && firm !== 'alike') return null;
    places = places || placesOf(app);
    tie = tie || byAddresses(places, here.at);
    const x = read(app, places);
    const at = whenOf(app);
    const role = byRole(x.role, here.role, new Set([...x.towns, ...here.towns]));
    const intake = byIntake(x.role, here.role, at, now);
    const days = (now - at) / DAY;
    const dated = !!x.role && !!here.role && x.role.years.size > 0 && here.role.years.size > 0;
    // (A page's "Tell us about yourself" is no other job's name.)
    if (known) return sameAddress(tie, { firm, role: here.role && here.role.plain ? '' : role, intake, dated, days });

    const where = byPlace(app, here.a, x.role, here.role);
    if (role === 'other' || where === 'apart' || intake === 'other') return null;
    const by = (sure, why = app.url ? 'name' : 'email') => ({ sure, why, intake });
    const said = byNumber(x, here);
    const number = said === 'number' && firm === 'same' && intake === 'same';
    if (!role) {
      if (number) return by(app.url ? 'maybe' : 'likely', 'number');
      // (An email that names the firm and no role.)
      return !app.url && !x.role && firm === 'same' && intake === 'same' ? by('maybe') : null;
    }
    const whole = role === 'same' && firm === 'same' && where !== 'unsure';
    if (intake === 'past') return whole ? by('maybe') : null;
    // A second opening of one name, or the first one posted again: nothing tells which.
    if ((tie && !number) || said === 'other')
      return whole && intake === 'same'
        ? { ...by('maybe', 'twin'), other: tie ? written(tie[1]) : app.jobId || '' }
        : null;
    if (number) return by('likely', 'number');
    // ("Benefits and pay" may be two pages of a firm's: no kind of job is in it.)
    if (whole && intake === 'same') return by(x.role.plain || here.role.plain ? 'maybe' : 'likely');
    const doubts = [role === 'part', firm === 'alike', where === 'unsure', intake === 'unsure'].filter(Boolean);
    return doubts.length === 1 ? by('maybe') : null;
  }

  /** Is an entry one to ask about: none of `skip`'s, no copy of another, nor another profile's? */
  const asked = (a, here, skip) =>
    a &&
    ![].concat(skip).includes(a.id) &&
    !(a.old && a.old.into) &&
    (!a.profileId || !here.profileId || a.profileId === here.profileId);

  // What is told, when several were for this job: this intake's before a past one's, one that was sent before one only
  // filled in, the surest, one known to have gone before one whose button was only pressed, the latest.
  const RANK = [
    (f) => f.state !== 'past',
    (f) => f.state !== 'filled',
    (f) => ['maybe', 'likely', 'sure'].indexOf(f.sure),
    (f) => f.state !== 'pressed',
    (f) => f.at,
  ];
  const first = (x, y) => RANK.map((of) => of(y) - of(x)).find(Boolean) || 0;

  /**
   * The application there has been before for the job a page is about, for telling the person before they do it again:
   * { app, sure, why, state, stood, intake, other, at, days } or null. `here`: an entry as background.js logApplication()
   * makes one (url, jobUrl, company, role, location, ats, jobId, atsCompany, profileId), or as much of it as is known: an
   * address alone finds a job by its number. The entries may be slim ones, kept of applications since deleted.
   *
   *   sure    'sure' (its number, or its posting's own page), 'likely' (employer, role, office and intake by name) or
   *           'maybe' (one of those half known): never enough to stop anyone
   *   why     'number', 'posting', 'name', 'twin' (its name under another number at the same place, `other`: a second
   *           opening, or the first posted again) or 'email' (an entry made from one)
   *   state   tracker.standing(), or 'past': an earlier intake's (another year in the title, or the same number over
   *           eleven months ago). `stood`: how that one stood. One only filled in for a past intake is never said.
   *   intake  'same', 'unsure' or 'past'
   *   at      when it was sent, else the button pressed, else last filled; `days` ago
   *
   * `skip`: the ids of entries that are this very fill's.
   */
  function earlier(apps, here, now = Date.now(), { skip = [] } = {}) {
    const firm = firmFacts(here);
    const page = { ...read(here), firm, hinted: hinted(firm) };
    const found = [];
    for (const app of apps || []) {
      if (!asked(app, here, skip)) continue;
      const hit = compare(app, page, now);
      const stood = hit && standing(app);
      if (!hit || (hit.intake === 'past' && stood === 'filled')) continue;
      const state = hit.intake === 'past' ? 'past' : stood;
      const at = whenOf(app);
      found.push({ app, other: '', ...hit, state, stood, at, days: Math.floor((now - at) / DAY) });
    }
    return found.sort(first)[0] || null;
  }

  /**
   * The applications sent to the employer a page is about, newest first: [{ app, at, role, state, reached }]. Only those
   * that were sent, and only where the employer is the same for certain ("JPMC" is J.P. Morgan; Citadel Securities isn't
   * Citadel). `skip`: ids left out (this very application's); `pressed`: also those whose Submit was pressed and nobody
   * knows whether they went.
   */
  function atFirm(apps, here, { skip = [], pressed = false } = {}) {
    const firm = firmFacts(here);
    const maybe = hinted(firm);
    const went = (a) => sentAt(a) || (pressed && a.pressed);
    return (apps || [])
      .filter((a) => asked(a, here, skip) && maybe(a) && went(a) && byFirm(firmFacts(a), firm) === 'same')
      .map((app) => ({
        app,
        at: whenOf(app),
        role: employerOf(app).role,
        state: standing(app),
        reached: settle({ ...app }).reached,
      }))
      .sort((p, q) => q.at - p.at);
  }

  Object.assign(JTF.tracker, { earlier, atFirm });
  if (typeof module === 'object' && module.exports) module.exports = { earlier, atFirm };
})(typeof globalThis !== 'undefined' ? globalThis : this);
