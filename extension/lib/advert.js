/*
 * JobToFill — what an advert says about applying at all: how many applications the employer takes, and who may apply.
 * Rules only, no AI. Every answer is the advert's own sentence (`quote`), never a reading of it, and a line that could
 * mean two things says nothing: a false alarm costs an application that would have been fine.
 *
 *   limitIn(text, { country })          → { max, scope, wait, quote } | null: “you can only apply to one vacancy per intake year”
 *   limitsIn(text, { country })         → every such line, the one that binds first
 *   fitIn(text, profile, { now, country }) → [{ kind, quote, yours }]: what the advert asks that the profile hasn't
 *   waitFor(company, { country })       → { months, words, source, read, … } | null: an employer's own page on applying again
 *   waitEnds(wait, { state, at, ended }) → when that wait is over for an application there has been (0: it says nothing of it)
 *
 * `max`: how many (0: the line gives only a wait). `scope`: 'firm' (all its roles together), 'programme' (one of each
 * programme or office) or 'role' (this role again). `wait`: the months it gives, 0 when it goes by a season or a year.
 * `region` is there when the line is for a part of the world only, `atOnce` when it is about applications still open.
 * `country`: where the job is (an ISO code, or the posting's location line): a line about another region is left out, and
 * sponsorship is told by it.
 * `kind`: 'graduation', 'sponsorship', 'nationality', 'phd' or 'grade'. Pure: no storage, no network.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;

  /* ----------------------------------------------------------- sentences */

  // A full stop that ends no sentence: "e.g. finance", "a U.S. citizen", "a Ph.D. programme".
  const ABBREVIATED = /(?:\b(?:e\.g|i\.e|u\.s|u\.k|ph\.d|[bm]\.(?:sc|a|s|eng)|incl|approx|no|vs|dr|st)\.)$/i;
  const LONGEST = 600;

  // A line broken in the page's source and not on the page (htmlToText keeps it), inside a sentence: “graduating in ⏎ 2027
  // or 2028”, “apply to one ⏎ vacancy per year”. A paragraph starts after an empty line, a list's line with its bullet.
  const BROKEN =
    /(?<=[^\s.!?:;])[ \t]*\n[ \t]*(?=[a-z(])|(?<=\b(?:a|an|and|at|by|for|from|in|of|or|the|to|with))[ \t]*\n[ \t]*(?=\w)/g;

  /** An advert's sentences, a line or a bullet being one of its own, without the bullet. */
  function sentences(text) {
    const out = [];
    for (const line of String(text || '')
      .replace(BROKEN, ' ')
      .split(/\n+|\s[•●▪]\s|&#(?:xa|10);/i)) {
      const parts = line.split(/(?<=[.!?][)"”’*]?)\s+(?=[“"'‘(*]?[A-Z0-9])/);
      for (let i = 0; i < parts.length; i++) {
        if (i + 1 < parts.length && ABBREVIATED.test(parts[i])) parts[i + 1] = `${parts[i]} ${parts[i + 1]}`;
        else out.push(parts[i]);
      }
    }
    return [...new Set(out.map((s) => s.replace(/\s+/g, ' ').replace(/^[\s•●▪◦·*–—-]+|[\s*]+$/g, '')))].filter(
      (s) => s.length > 11 && s.length <= LONGEST,
    );
  }

  /** The advert's own words for a card: the sentence, or, of a long one, the part round what was read, “…” where it is cut. */
  function quoteOf(sentence, at = 0, length = 0) {
    if (sentence.length <= 220) return sentence;
    let from = sentence.lastIndexOf(' ', Math.max(0, at - 40)) + 1;
    if (at < 80) from = 0;
    let to = Math.min(sentence.length, Math.max(at + length + 40, from + 180));
    if (to < sentence.length) to = sentence.indexOf(' ', to) < 0 ? sentence.length : sentence.indexOf(' ', to);
    return `${from ? '…' : ''}${sentence.slice(from, to)}${to < sentence.length ? '…' : ''}`;
  }

  const plain = (s) => s.replace(/[’‘`]/g, "'").replace(/[–—]/g, '-');

  /* ------------------------------------------------------- where it holds */

  const APAC = new Set('AU NZ CN HK MO TW JP KR SG MY ID PH TH VN IN BD PK LK KH MM MN'.split(' '));
  const AMERICAS = new Set('US CA MX BR AR CL CO PE UY EC BO PY VE CR PA'.split(' '));
  // Parts of the world a line can be for: "EMEA applicants are limited to 1 application per recruitment season".
  const WORLD = [
    [/\bEMEA\b|\bEurope(?:an)?\b|\bMiddle East\b/, (c) => !APAC.has(c) && !AMERICAS.has(c)],
    [/\bAPAC\b|\bAsia\b|\bAsia[- ]Pacific\b/, (c) => APAC.has(c)],
    [/\b(?:North |Latin |South |the )?Americas?\b(?! Merrill)(?<!Bank of America)|\bLATAM\b/, (c) => AMERICAS.has(c)],
  ];

  /**
   * The one country a job is in, as its ISO code: 'GB' of "GB", "United Kingdom" or a posting's "London, UK"; '' when it
   * isn't known, or the job is in more than one ("London; New York").
   */
  function codeOf(country) {
    if (!country || !JTF.geo) return '';
    const codes = [].concat(country).flatMap((c) => {
      const row = JTF.geo.findCountry(c);
      return row ? [row[0]] : JTF.geo.countriesIn(c);
    });
    return new Set(codes).size === 1 ? codes[0] : '';
  }

  /** Where a line holds: { words, covers(code) }, or null for one that names no part of the world. */
  function regionOf(sentence) {
    const s = sentence.replace(/\((?:excluding|except|not)\b[^)]*\)/gi, ' ');
    const world = WORLD.filter(([re]) => re.test(s));
    const named = JTF.geo ? JTF.geo.countriesNamed(s) : [];
    if (!world.length && !named.length) return null;
    const words = [...world.map(([re]) => s.match(re)[0]), ...named].join(', ');
    return { words, covers: (c) => named.includes(c) || world.some(([, has]) => has(c)) };
  }

  /* ------------------------------------------- how many times you may apply */

  const WORDS = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';
  const VALUE = Object.fromEntries(WORDS.split('|').map((w, i) => [w, i + 1]));
  const N = `(${WORDS}|a single|[1-9]|10)`;
  const numberOf = (s) => (/^a single$/i.test(s) ? 1 : VALUE[s.toLowerCase()] || Number(s));
  const APPLICATION = 'applications?';
  const THING = `(?:${APPLICATION}|roles?|program(?:me)?s?|positions?|vacanc(?:y|ies)|opportunit(?:y|ies)|schemes?|internships?|apprenticeships?|placements?|jobs?|requisitions?|postings?|openings?|streams?|pathways?|tracks?|combinations?)(?! (?:students?|candidates?|interns?|offers?|forms?|deadline))`;
  // Plain words between the number and the thing: "one Early Careers programme", "4 separate business / location combinations".
  const GAP = "(?:[\\w.&'/-]+ ){0,5}?";
  const AT_MOST = '(?:only|just|a maximum of|a max of|a total of|up to|no more than|not more than|at most)';
  const PERIOD = '(?:year|cycle|season|intake|period|round|campaign|semester|days|weeks|months?|summer|recruitment)\\b';
  const PER = `(?:per|each|every|in (?:a|an|any|each|the|the same|any given)|within (?:a|an|any|each|the|the same|any given)|during (?:a|an|any|each|the|the same))\\s*(?:[\\w-]+ ){0,3}?${PERIOD}`;
  const re = (...parts) => new RegExp(parts.join(''), 'i');

  // Each gives the number, or none for "more than one": then it is one.
  const LIMITS = [
    // RBC's "you can only apply to one vacancy per intake year", G-Research's "Please only apply for one internship
    // position", "you may only make ONE application per recruitment season".
    re(
      `\\b(?:only|just) (?:be able to |able to |permitted to |allowed to |eligible to )?apply (?:to|for|to and|once to)(?: a maximum of| up to| the)? ${N} `,
      GAP,
      THING,
      '\\b',
    ),
    re(
      `\\b(?:only|just) (?:be able to |able to |permitted to |allowed to )?(?:submit|make|accept|consider|progress|process|review|allow|send|complete|receive|take)(?: a maximum of| up to)? ${N} `,
      GAP,
      APPLICATION,
      '\\b',
    ),
    re(`\\bonly (?:allow|permit)s? (?:[\\w-]+ ){1,3}?to (?:apply (?:to|for)|submit|make) ${N} `, GAP, THING, '\\b'),
    // Cooley's "We can consider only one application", TikTok's "may apply to a maximum of two positions", Millennium's
    // "may submit a maximum of 2 applications".
    re(`\\bapply (?:to |for )?${AT_MOST} (?:to |for )?${N} `, GAP, THING, '\\b'),
    re(`\\b(?:submit|make|accept|consider|process|review|allow|send) ${AT_MOST} ${N} `, GAP, APPLICATION, '\\b'),
    re(`\\b(?:limited|restricted) to (?:only |just |a maximum of )?${N} `, GAP, APPLICATION, '\\b'),
    // The FCA's "Only one application is accepted across our early careers programmes within any six-month period", bp's
    // "only one early career application per candidate".
    re(
      `\\bonly ${N} `,
      GAP,
      APPLICATION,
      ' (?:(?:is|are|will be|can be) (?:accepted|considered|permitted|allowed|processed|progressed)|per (?:person|candidate|applicant|student|individual))\\b',
    ),
    // Brown Brothers Harriman's "Candidates should submit applications for a maximum of two positions."
    re(`\\bapplications (?:to|for) ${AT_MOST} ${N} `, GAP, THING, '\\b'),
    // Babcock's "Please apply to one programme only".
    re(`\\bapply (?:to|for) ${N} (?:[\\w-]+ ){0,3}?`, THING, ' only\\b'),
    re(`\\bsubmit ${N} (?:[\\w-]+ ){0,3}?`, APPLICATION, ' only\\b'),
    // PwC's "As a reminder we accept one application per recruitment season", IMC's "You may submit one application per
    // role each year", Marshall Wace's "One application per cycle".
    re(
      `(?:\\b(?:accept|submit|consider|allow|make|permit)\\b |^\\W*|\\b(?:strict|policy of) )${N} `,
      APPLICATION,
      `(?: per (?:person|candidate|applicant|student|individual|role|position|programme|program))?,? ${PER}`,
    ),
    re(`\\bmaximum number of ${APPLICATION}\\b[^.]{0,70}? is ${N}\\b`),
    // Newton's "You cannot apply for multiple roles within the same recruiting season".
    re(
      "\\b(?:cannot|can't|can not|may not|must not|do not|don't|should not|are not able to|unable to) (?:apply (?:for|to)|submit|make|accept|consider) (?:multiple|more than one|several|more than 1) ",
      '(?:[\\w-]+ ){0,2}?',
      THING,
      '\\b',
    ),
    /\bmultiple applications (?:are not|aren't|will not|won't|cannot|can't)\b/i,
    // Newton's "either…": only where the sentence says what becomes of the second.
    /\bif you (?:apply (?:for|to)|submit|make) (?:more than one|multiple|more than 1|several)\b[^.]{0,80}\b(?:rejected|first|withdrawn|disregarded|disqualified|not be (?:considered|accepted|reviewed))\b/i,
    /\bonly (?:accept|consider|process|review|progress)\w*(?: the| your)? first application\b|\bonly (?:the|your) first application (?:will|is|can)\b/i,
    // Babcock's "If we receive more than one application from you, we’ll assess the first one submitted."
    /\bmore than one application\b[^.]{0,60}\b(?:only|assess|consider|process|review)\w*(?: only)? (?:the|your) first\b/i,
    // Bank of America's "Once your application has been submitted, you will be unable to apply to any additional EMEA
    // programs", Jefferies' "withdrawing an application will not permit you to apply to another role during the same
    // recruiting cycle".
    /\b(?:unable|not (?:be able|permit(?:ted)?|allow(?:ed)?)(?: you)?) to apply (?:to|for) (?:any )?(?:other|another|additional|further|a second)\b/i,
    // InstaLILY's "we kindly ask candidates to limit their applications to 3 open requisitions at any given time".
    re(`\\blimit (?:your|their) applications to ${N}\\b`),
    // Optiver's "If you have previously applied to this position during this season… you can re-apply when the next
    // recruitment season begins in 2027."
    /\b(?:can|may|able to|eligible to) (?:only )?(?:re-?apply|apply again) (?:when|once|in|from|during|for)(?: the)? (?:next|following) (?:\w+ ){0,2}?(?:season|cycle|year|intake|round|campaign)\b/i,
    // "Applicants may only apply once per season".
    re(`\\b(?:only|just) (?:be able to )?apply once\\b[^.]{0,40}?${PER}`),
    re(`\\bapply (?:only|just) once\\b[^.]{0,40}?${PER}`),
  ];
  const AT_ONCE =
    /\bat (?:a|any one|any given|the same|one) time\b|\bat once\b|\bsimultaneous\w*|\bconcurrent\w*|\b(?:active|live|open) applications?\b/i;
  // Advice, what is enough, and a page's own template ("you have already applied to:") are no limit.
  const NO_LIMIT =
    /\bonly (?:need|have|required|necessary)\b|\b(?:recommend|encourag|advis|suggest|ideal)\w*|\bprefer(?!red \w|ence)\w*|\balready applied\b|\bfilters? applied\b|\bno (?:limit|maximum)\b|\bno need to\b/i;
  const PER_ROLE =
    /\b(?:per|for (?:this|the same|each|any one|any given)|to (?:this|the same|each)) (?:[\w-]+ )?(?:role|position|job|vacancy|posting|requisition|opening)\b/i;
  // (Point72's "one application to the Academy internship program globally", Akuna's "rather than applying to both": of
  // the two its advert names.)
  const PER_PROGRAMME =
    /\b(?:per|for (?:the same|each)|to (?:the same|each)|in (?:the same|each)|within (?:the same|each)) (?:[\w-]+ )?(?:program(?:me)?|scheme|division|business(?: area| unit)?|team|location|office|region|country|department|function|track|stream|category)\b|\bapplications? to (?:the|this) (?:[\w-]+ ){1,4}?(?:program(?:me)?|scheme)\b|\bto both\b/i;

  // "90 days", "six months", "an 8-month", "12-month": a number and its unit.
  const SPAN = `(\\d{1,2}|\\d{2,3}(?= ?-?days)|${WORDS})[- ](day|week|month|year)s?`;
  const MONTHS = { day: 1 / 30, week: 1 / 4.345, month: 1, year: 12 };
  const monthsOf = (m) => Math.max(1, Math.round(numberOf(m[1]) * MONTHS[m[2].toLowerCase()]));
  const AGAIN =
    '(?:re-?apply(?:ing)?|apply(?:ing)? again|another application|(?:a )?new application|re-?application|submit again)';
  // How long after the last one: Figma's "may not reapply… within 90 days of receiving a rejection", Optiver's "in the
  // past 8 months, please note that you are not yet eligible to reapply" and "after the 8-month cool off period".
  const WAITS = [
    re(`\\b${AGAIN}\\b[^.]{0,80}?\\b(?:after|within|for|until|in|unless|before)\\b[^.]{0,40}?\\b${SPAN}\\b`),
    re(`\\b(?:wait|waiting period)\\b[^.]{0,40}?\\b${SPAN}\\b[^.]{0,80}?\\b(?:apply|${AGAIN})`),
    re(`\\b${SPAN}\\b[- ]?(?:cool(?:ing)?[- ]?(?:off|down)|waiting period)`),
    re(`\\bcool(?:ing)?[- ]?(?:off|down)\\b[^.]{0,40}?\\b${SPAN}\\b`),
    re(
      `\\b(?:past|last|previous) ${SPAN}\\b[^.]{0,120}?\\b(?:not|ineligible|unable|cannot|can't)\\b[^.]{0,40}?\\b(?:${AGAIN}|eligible)`,
    ),
    re(`\\bmultiple applications\\b[^.]{0,40}?\\bwithin (?:an? )?${SPAN}\\b`),
  ];
  // Months that are how long something is kept, or how soon you hear: "we keep your CV for 12 months".
  const OTHER_MONTHS =
    /\b(?:keep|kept|retain|store[ds]?|hold|held|on file|hear(?:d)? (?:back|from)|contract|experience|notice|probation)\b/i;

  /** What one sentence says of how often you may apply: { max, scope, wait, atOnce, at, length }, or null. */
  function limitOf(sentence) {
    // "(globally)" and "(which usually runs from September - August)" stand between the words that count.
    const s = plain(sentence)
      .replace(/\s*\([^)]{0,90}\)/g, (m) => (/\bapplications?\b/i.test(m) ? m : ''))
      .replace(/\s+/g, ' ');
    if (/\?\W*$/.test(s) || NO_LIMIT.test(s)) return null;
    const scope = PER_ROLE.test(s) ? 'role' : PER_PROGRAMME.test(s) ? 'programme' : 'firm';
    const wait = OTHER_MONTHS.test(s) ? null : WAITS.map((r) => s.match(r)).find(Boolean);
    for (const r of LIMITS) {
      const m = s.match(r);
      if (!m) continue;
      const said = s
        .slice(m.index)
        .match(
          re(`^.{0,${m[0].length + 60}}?\\b(?:within|in|every|per|during)\\b (?:an?y? |the |rolling )*${SPAN}\\b`),
        );
      return {
        max: m[1] ? numberOf(m[1]) : 1,
        scope,
        wait: said ? monthsOf(said) : wait ? monthsOf(wait) : 0,
        atOnce: AT_ONCE.test(s),
        at: m.index,
        length: m[0].length,
      };
    }
    return wait ? { max: 0, scope, wait: monthsOf(wait), atOnce: false, at: wait.index, length: wait[0].length } : null;
  }

  const SCOPES = ['firm', 'programme', 'role'];

  /** Every line of an advert that limits how often you may apply, the one that binds first at its head. */
  function limitsIn(text, { country = '' } = {}) {
    const code = codeOf(country);
    const out = [];
    for (const sentence of sentences(text)) {
      if (!/appl/i.test(sentence)) continue;
      const found = limitOf(sentence);
      if (!found) continue;
      const region = regionOf(sentence);
      if (region && code && !region.covers(code)) continue;
      const { max, scope, wait, atOnce, at, length } = found;
      out.push({
        max,
        scope,
        wait,
        quote: quoteOf(sentence, at, length),
        ...(region ? { region: region.words } : {}),
        ...(atOnce ? { atOnce: true } : {}),
      });
    }
    // A line for the job's own part of the world before the firm's general one (Bank of America: 8 in all, 1 in EMEA);
    // with the country unknown, the general one, or the most any part of the world allows.
    const mine = (l) => (l.region ? (code ? 0 : 2) : 1);
    const many = (l) => (l.max ? (l.region && !code ? 50 - l.max : l.max) : 40);
    return out.sort(
      (a, b) =>
        mine(a) - mine(b) || SCOPES.indexOf(a.scope) - SCOPES.indexOf(b.scope) || many(a) - many(b) || b.wait - a.wait,
    );
  }

  /** How many times an advert says you may apply, in its own words: { max, scope, wait, quote } or null. */
  const limitIn = (text, opts) => limitsIn(text, opts)[0] || null;

  /* ------------------------------------------------------------ who may apply */

  // A line that leaves the door open: "ideally graduating in 2028", "typically a 2:1".
  const SOFT =
    /\b(?:prefer\w*|ideal\w*|desir\w*|typically|usually|normally|generally|prioriti\w*|advantage\w*|bonus|nice to have|encourag\w*|welcome\w*|any (?:year|degree year)|all years|regardless|in (?:certain|some|exceptional) cases|may also|exceptions?|for example|e\.g\.|such as|flexib\w*|consider(?:ed)? on|at our discretion|target(?:ing|ed)?|aim(?:ed)?|priority|plus)\b/i;

  // The heading of a part that only wishes: "Preferred qualifications", "Nice to have", "Bonus points".
  const WISHES =
    /^\W*(?:[\w'/&-]+ ){0,4}?(?:prefer\w*|nice[- ]to[- ]haves?|desir\w*|bonus\w*|ideal\w*|pluses|advantage\w*|extra credit|stand out)\b[^.]{0,50}\W*$/i;
  const HEADING =
    /^(?:(?:basic|minimum|required?|key|essential|about|what|who|why|how|our|the|your|responsib\w*|benefits?|compensation|pay|salary|location|eligib\w*|additional|important|equal|application|next|when|where)\b\D*|[^.\d]*:)$/i;
  const BULLET = /^\s*[•●▪◦·*–—-]/;

  /** The sentences of an advert that stand under a heading that only wishes, up to the next heading. */
  function wishedFor(text) {
    const out = new Set();
    let wishing = false;
    for (const line of String(text || '').split(/\n+/)) {
      const said = plain(line).trim();
      if (!said) continue;
      const heading = !BULLET.test(line) && said.length < 70 && said.split(/\s+/).length < 8;
      if (heading && WISHES.test(said)) wishing = true;
      else if (heading && HEADING.test(said)) wishing = false;
      if (wishing) for (const s of sentences(line)) out.add(s);
    }
    return out;
  }

  const MONTH_NAMES =
    'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
  // The months a season or a part of a year can mean, the widest reading: "Winter 2027" is December or the January before.
  const SEASON = {
    spring: [1, 6],
    summer: [5, 9],
    autumn: [8, 12],
    fall: [8, 12],
    winter: [1, 15],
    early: [1, 5],
    mid: [4, 9],
    late: [8, 12],
  };
  const WHEN = `(?:${MONTH_NAMES}|${Object.keys(SEASON).join('|')})`;
  const YEAR = '20(?:2[3-9]|3[0-4])';
  // "2027", "June 2027", "spring or summer 2029", "May/June 2027", "between May and August 2028" (one year for both), "December 1st, 2027".
  const DATE = `(?:(${WHEN})\\.?(?:,|,? (?:or|and|to|through|-) |\\s*[/&-]\\s*| ))?(?:(${WHEN})\\.?(?: \\d{1,2}(?:st|nd|rd|th)?)?,? (?:of )?)?(${YEAR})(?!\\d)`;

  const GRADS_ONLY = re(
    `^\\W*(?:${DATE}(?:,| and| or| to|-|/|&|\\s)*)+(?:(?:grads?|graduates?) only|graduation(?: (?:year|date))?(?: only)?)\\W*$`,
  );

  /** The months ([first, last], counted from year 0) a word before a year can mean: "June", "summer", none. */
  function spanOf(word, year) {
    const w = (word || '').toLowerCase();
    const n = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(w.slice(0, 3)) + 1;
    const [from, to] = SEASON[w] || (n && w ? [n, n] : [1, 12]);
    return [year * 12 + from - 1, year * 12 + to - 1];
  }

  // What says when someone graduates. Never the noun: "2027 graduates", "Graduate Analyst 2027", "graduates in 2027".
  const GRADUATES =
    /\b(?:graduating|graduation|graduated|(?:to|will|you|who|must|should|and|or) graduate(?= (?:in|by|between|before|after|no|from|with|on|during|prior|spring|summer|fall|autumn|winter|20)\b)|class of|(?:complet|finish)(?:e|ing) (?:(?:your|their|an?|the) )?(?:[\w'-]+ ){0,3}(?:degree|studies|course|(?:degree|academic|undergraduate|graduate|bachelor'?s|master'?s|phd|doctoral) program(?:me)?)|degree (?:completion|conferral)|conferred)\b/gi;
  // More than one way in: Shell's "graduating in 2027 or within the last three years", "(Class of 2026 or 2027) or rising
  // senior", "Students… of December 2027 will also be considered".
  const OR_ELSE =
    /\bor (?:an? |are |you )?(?:fresh|recent\w*|rising|current\w*|new|already|have|has|within|final[- ]year|penultimate)\b|\b(?:recent|fresh|already|new)(?:ly)? grad\w*|\balso\b|\bequivalent (?:\w+ ){0,2}experience\b|\b(?:last|past) (?:\w+ )?(?:years?|months)\b|\bintend\w* to\b/i;
  const STUDENT =
    /\b(?:students?|graduat\w*|undergraduat\w*|pursu\w*|degree|candidates?|applicants?|juniors?|seniors?)\b/i;
  const NOT_A_YEAR_GROUP = /\bfame\b|\binducted\b|\bjoin(?:ing)?\b|\bas part of\b|\bour\b[^.]{0,40}\bclass of\b/i;
  const OTHERS =
    /\bhigh school\b|\bsecondary school\b|\bschool leavers?\b|\bA[- ]levels?\b|\bGCSEs?\b|\bsalary\b|\bacademy\b|\balumni\b/i;
  const REFUSES = /\b(?:not|unable|aren't|isn't|cannot|can't|won't|unfortunately)\b/i;
  const REDIRECTS =
    /\bif you\b|\bif (?:graduating|your)\b|\b(?:should|please|can|must|may|will need to) (?:instead |also )?(?:apply|see|refer|look|consider|check|visit)\b|\binstead\b|\bfull[- ]time (?:role|position|programme|program|opportunit)/i;
  // The dates of a job, not of a degree: "graduating in 2027 and able to start in September 2027".
  const JOB_DATES =
    /\b(?:start\w*|join\w*|commenc\w*|begin\w*|availab\w*|intake|cohort|onboard\w*|internships?|placement|programme? (?:in|runs)|our|to work|hiring)\b/i;
  const EARLIEST =
    /\b(?:no earlier than|not before|not earlier than|later than|after|since|on or after)\b[^,;]*$|\bfrom(?: the (?:start|end) of)?\s*$/i;
  const LATEST = /\b(?:no later than|not later than|by|before|on or before|until|prior to|up to|latest)\b[^,;]*$/i;
  const OR_LATER = /^\W*(?:\(?(?:or|and) (?:later|after|beyond|onwards?|thereafter)|onwards?|and onwards?|\+)/i;
  const OR_EARLIER = /^\W*(?:or|and) (?:earlier|before|sooner|prior)\b/i;

  /**
   * The window a sentence sets for graduating, in months counted from year 0: { from, to, at, length } (0 and Infinity
   * where it is open), null when it sets none, or { doubt } when it speaks of one that can't be told: advice, two
   * readings, another job's line (“if you are graduating in 2027 please apply to the full time role”).
   */
  function windowOf(sentence) {
    const s = plain(sentence);
    if (/\?\W*$/.test(s)) return null;
    // Trackr's "2027 and 2028 grads only", ION's "Winter 2026 or Spring 2027 graduation".
    const [whole] = s.match(GRADS_ONLY) || [];
    if (whole) {
      const spans = [...whole.matchAll(new RegExp(DATE, 'gi'))].map((d) => [
        spanOf(d[1] || d[2], +d[3]),
        spanOf(d[2] || d[1], +d[3]),
      ]);
      return {
        from: Math.min(...spans.flat().map((x) => x[0])),
        to: Math.max(...spans.flat().map((x) => x[1])),
        at: 0,
        length: s.length,
      };
    }
    let best = null;
    for (const m of s.matchAll(GRADUATES)) {
      const start = m.index + m[0].length;
      // "inducted into the Broadcasting+Cable Hall of Fame, Class of 2026", HP's "Internship Opportunity - Class of 2026"
      // or Houlihan Lokey's "to join our Zurich team as part of the Houlihan Lokey Graduate Class of 2027".
      if (/^class/i.test(m[0]) && m.index && (!STUDENT.test(s.replace(m[0], ' ')) || NOT_A_YEAR_GROUP.test(s)))
        continue;
      let tail = s.slice(start).split(/[;.](?= |$)/)[0];
      const job = tail.search(JOB_DATES);
      if (job >= 0) tail = tail.slice(0, job);
      const dates = [...tail.matchAll(new RegExp(DATE, 'gi'))];
      if (!dates.length || dates[0].index > 60) continue;
      // Dates that go on from one another ("2027, 2028 or 2029"), not one a clause later.
      const run = [dates[0]];
      for (const d of dates.slice(1)) {
        const last = run[run.length - 1];
        if (
          /^[\s,/&()-]*(?:(?:and|or|to|through|thru|until|early|the end of|end of)[\s,]*)*$/i.test(
            tail.slice(last.index + last[0].length, d.index),
          )
        )
          run.push(d);
        else return { doubt: true };
      }
      if (SOFT.test(s) || OTHERS.test(s) || REFUSES.test(s) || REDIRECTS.test(s)) return { doubt: true };
      const spans = run.map((d) => {
        const year = Number(d[3]);
        const [a, b] = [spanOf(d[1] || d[2], year), spanOf(d[2] || d[1], year)];
        return [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
      });
      let from = Math.min(...spans.map((x) => x[0]));
      let to = Math.max(...spans.map((x) => x[1]));
      const lead = tail.slice(0, run[0].index);
      const end = run[run.length - 1];
      const after = tail.slice(end.index + end[0].length);
      const between = /\bbetween\b[^,;]*$/i.test(lead);
      if (between && run.length < 2 && !run[0][1]) return { doubt: true };
      if (OR_LATER.test(after)) to = Infinity;
      else if (OR_EARLIER.test(after)) from = 0;
      else if (!between && LATEST.test(lead)) from = 0;
      else if (!between && EARLIEST.test(lead)) {
        if (run.length > 1) return { doubt: true };
        to = Infinity;
      }
      if (from > 0 && OR_ELSE.test(s)) return { doubt: true };
      const found = { from, to, at: m.index, length: m[0].length + end.index + end[0].length };
      if (best && (best.from !== from || best.to !== to)) return { doubt: true };
      best = best || found;
    }
    return best;
  }

  const NEAR = 3; // months: a course's last exam, its results and its ceremony are that far apart

  /** The degrees of a profile: [{ entry, levels, end, from, to }], the last two its end in months, a year's when that is all. */
  function degreesOf(profile) {
    return (profile.education || [])
      .map((entry) => ({ entry, levels: JTF.fields.entryLevels(entry), end: U.parseDate(entry.endDate) }))
      .filter((d) => d.levels.some((l) => /^(?:bachelor|master|doctorate)$/.test(l)))
      .map(({ entry, levels, end }) => {
        const [from, to] = end ? spanOf('', end.year) : [];
        const at = end && end.month ? end.year * 12 + end.month - 1 : 0;
        return { entry, levels, end, from: at || from, to: at || to };
      });
  }

  // “Class of 2029; graduate and masters students will be considered.”
  const MASTERS_TOO =
    /\b(?:master'?s|postgraduate) students (?:will (?:also )?be considered|are (?:also )?(?:welcome|eligible)|(?:may|can) (?:also )?apply)\b/i;

  /** The advert's window for graduating against the degrees of the profile. */
  function graduation(lines, profile, now, wished) {
    const read = lines.map((s) => [s, windowOf(s)]).filter(([, w]) => w);
    if (read.some(([s]) => wished.has(s))) return null;
    // Three years on offer are a form's list of answers, not three things asked.
    if (new Set(read.map(([, w]) => `${w.from} ${w.to}`)).size > 2) return null;
    if (!read.length || read.some(([, w]) => w.doubt)) return null;
    const degrees = degreesOf(profile);
    // A course with no end, one of no known level, or another degree to follow: when you graduate isn't known.
    if (!degrees.length || degrees.some((d) => !d.end) || profile.job?.furtherEducation === 'Committed') return null;
    if ((profile.education || []).some((e) => !JTF.fields.entryLevels(e).length && !U.isBlank(e.school))) return null;
    // Lines for two kinds of student: any of them will do.
    const outside = (d) => read.every(([, w]) => d.to < w.from - NEAR + 1 || d.from > w.to + NEAR - 1);
    if (!degrees.every(outside)) return null;
    const { end, to } = degrees.sort((a, b) => b.to - a.to)[0];
    const gone = to < new Date(now).getFullYear() * 12 + new Date(now).getMonth();
    if (gone && lines.some((l) => /\brecent(?:ly)? grad/i.test(l))) return null;
    if (degrees.some((d) => d.levels.includes('master')) && lines.some((l) => MASTERS_TOO.test(plain(l)))) return null;
    const [quote, w] = read[0];
    const when = `${end.month ? `${U.monthName(end.month).replace(/^./, (c) => c.toUpperCase())} ` : ''}${end.year}`;
    return {
      kind: 'graduation',
      quote: quoteOf(quote, w.at, w.length),
      yours: `your profile says you ${gone ? 'graduated' : 'graduate'} in ${when}`,
    };
  }

  // “We are unable to provide visa sponsorship for this role”, “Sponsorship is not available for this position”.
  const NO_SPONSOR = [
    /\b(?:(?:un|not )able to|(?:do|does|will|can|could)(?: not|n't)|cannot|won't|not (?:currently |presently )?(?:in a position to|able to|going to))\b(?:(?! but | however )[^.;]){0,50}?\b(?:sponsor(?!ed by)|visas?\b|work permits?\b)/i,
    /\b(?:visa |work permit |immigration |employment )?sponsorship\b[^.;]{0,60}?\b(?:is|are|will|can)(?: not|n't)(?: be| currently| currently be)? (?:available|offered|provided|possible|supported|considered)\b/i,
    /\b(?:no|not (?:offer|provide|sponsor)\w*) (?:visa |work |immigration )*sponsorship\b(?! (?:is |will be )?(?:required|needed|necessary))/i,
    /\b(?:not eligible|ineligible) for (?:visa |work |immigration |employment )*sponsorship\b/i,
    /\bwithout (?:the need for |requiring |needing |any )?(?:current or future |now or in the future |employer |visa |company )*sponsorship\b/i,
  ];
  const SPONSOR_DOUBT =
    /\bexport\b|\bcase[- ]by[- ]case\b|\bmay (?:not )?be (?:able|possible|available)\b|\b(?:some|certain|most|many|all) (?:roles|positions|locations|cases)\b|\bguarantee\w*|\bcitizenship status\b|\bfinancial(?:ly)? sponsor|\bunless\b|\bhowever\b|\bexcept\b|\bstudent visas?\b|\bj-?1\b|\bgraduate (?:visa|route)\b|\bdepend\w*|\brelocat\w*|\banticipat\w*|\bfor (?:\w+ )?(?:individuals|candidates|applicants|students|those|people|anyone) (?:who|that|not)\b|\bif you\b|\bonly (?:able|available)\b|\bcheck\b|\bskilled worker\b.*\bsalary\b|\bsponsor(?:ing|ed|s)? (?:events?|clubs?|societ)/i;

  // A line that opens the door shuts none: “we can sponsor visas for this role”, “visa support is offered”.
  const SPONSORS =
    /\b(?:we|will|can|able to|happy to|do) (?:\w+ ){0,2}?(?:sponsor|provide|offer|support)\b|\bsponsorship (?:is |may be )?(?:available|offered|provided|possible)\b/i;

  const ABOUT_VISAS = /\bsponsor|\bvisas?\b|\bwork permit/i;
  const EMPLOYER =
    /\b(?:we|our|company|employer|firm|this (?:role|position|job|vacancy|programme|program|internship))\b/i;

  /** No sponsorship, flatly, and a profile without the right to work where the job is, as the fill itself would answer. */
  function sponsorship(lines, profile, code, wished, asked) {
    if (!code) return null;
    const { nations, needs, need, later } = rightsOf(profile, code);
    if (!needs && !later) return null;
    // Where the page asks about it, only the employer's own words count: “No, will not require sponsorship” is an answer.
    const form = ABOUT_VISAS.test(asked);
    const about = lines
      .filter((s) => ABOUT_VISAS.test(s))
      .map((s) => {
        const said = plain(s);
        const doubt = (form && !EMPLOYER.test(said)) || SPONSOR_DOUBT.test(said) || SOFT.test(said) || wished.has(s);
        return { s, said, no: doubt ? null : NO_SPONSOR.map((r) => said.match(r)).find(Boolean) };
      });
    if (about.some(({ said, no }) => !no && SPONSORS.test(said))) return null;
    // Only a line about the future is for someone who may work there now: “without sponsorship now or in the future”.
    const hit = about.find(({ said, no }) => no && (needs || /\bfuture\b/i.test(said)));
    if (!hit) return null;
    const place = regionOf(hit.s);
    if (place && !place.covers(code)) return null;
    return {
      kind: 'sponsorship',
      quote: quoteOf(hit.s, hit.no.index, hit.no[0].length),
      yours: nations
        ? `your profile gives you no right to work in ${countryName(code)}`
        : need
          ? 'your profile says you need visa sponsorship'
          : `your profile says you aren’t authorised to work in ${countryName(code)}`,
    };
  }

  const countryName = (code) => {
    const row = JTF.geo.COUNTRIES.find((r) => r[0] === code);
    return (code === 'GB' || code === 'US' ? 'the ' : '') + (row ? row[2] : 'that country');
  };

  /**
   * Has the person no right to work in a country? By the reader the fill answers “Will you require sponsorship?” with: the
   * countries listed or their nationality; where they live, only when they said they're not authorised there. `nations`: is
   * it known by those countries? `later`: they may work there now and will need sponsoring (a student visa), which only a
   * line about the future rules out: an internship may not mind.
   */
  function rightsOf(profile, code) {
    const canon = (t) => (JTF.matcher ? JTF.matcher.canonicalOf(t) : null);
    const home = (JTF.geo.findCountry(profile.address?.country) || [])[0] === code;
    const need = canon(profile.job?.sponsorship) === 'yes';
    const authorized = canon(profile.job?.authorized);
    // A British or Irish citizen needs no visa in Jersey, Guernsey or the Isle of Man either.
    const may = (codes) => {
      const rights = JTF.geo.workRights(codes);
      return rights.has(code) || (/^(?:JE|GG|IM)$/.test(code) && rights.has('GB'));
    };
    const mine = JTF.fields.workCountries(profile);
    const citizen = may(JTF.geo.nationalities(profile.personal?.nationality).map((row) => row[0]));
    const later = home && need && authorized === 'yes' && !citizen;
    if (home) return { needs: authorized === 'no' && (mine.length ? !may(mine) : need), nations: false, need, later };
    return { needs: mine.length > 0 && !may(mine), nations: true, need, later: false };
  }

  // “Successful applicants must be British Citizens”, “sole UK nationals only”. Never the equal-opportunities line.
  const CITIZENS = [
    ['GB', '(?:british|uk|u\\.k\\.|united kingdom)'],
    ['US', '(?:us|u\\.s\\.|united states|american)'],
  ].map(([code, of]) => [
    code,
    [
      re(
        `\\b(?:must (?:be|hold|have)|required to (?:be|hold|have)|need to (?:be|hold|have)|only (?:open|available) to|restricted to|limited to) (?:an? |the )?(?:sole |current |full )*${of}[- ](?:citizen|national)`,
      ),
      re(`\\b(?:sole |only )?${of} (?:citizens?|nationals?) only\\b`),
      re(
        `\\b${of} (?:citizenship|nationality) (?:is |status is )?(?:required|mandatory|essential|a (?:must|requirement))\\b`,
      ),
      re(`\\b(?:requires?|only) (?:sole )?${of} (?:citizenship|nationality|citizens|nationals)\\b`),
    ],
  ]);
  const CITIZEN_DOUBT =
    /\bequal\b|\bdiscriminat\w*|\bregardless\b|\bpermanent resident|(?<!\b(?:who|and) (?:has|have) been )\bresiden(?:t|cy|ce)\b|\bgreen card\b|\b(?:asylum|refugee)\b|\bsettled\b|\bindefinite\b|\bright to work\b|\bor (?:have|hold|be|an?|other|commonwealth|irish|eu|nato|five eyes|lawful|national)\b|\band\/or\b|\bpersons?\b|\b(?:all|some|certain|other|many|most) (?:\w+ )?(?:roles|projects|positions|jobs)\b|\brequired to obtain\b|\bmay (?:be|need|require)\b|\bif\b|\bpreferr?ed\b|\beither\b|\beu\b|\birish\b|\bnato\b|\bfive eyes\b|\bcommonwealth\b|\bauthori[sz]ed to work\b|\bvisa\b/i;

  const WIDER =
    /\bpermanent residen|\bgreen card\b|\b(?:refugee|asylee)s?\b|\bindefinite leave\b|\bU\.?S\.? persons?\b/i;

  /** A job for one country's citizens, and a profile whose nationalities leave that one out. */
  function nationality(lines, profile, wished) {
    const mine = JTF.geo.nationalities(profile.personal?.nationality).map((row) => row[0]);
    if (!mine.length) return null;
    for (const [code, rules] of CITIZENS) {
      if (mine.includes(code)) continue;
      const about = lines.filter((s) => re(CITIZEN_WORD[code]).test(s));
      const hits = about.map((s) =>
        CITIZEN_DOUBT.test(plain(s)) || SOFT.test(s) || wished.has(s)
          ? null
          : rules.map((r) => plain(s).match(r)).find(Boolean),
      );
      const i = hits.findIndex(Boolean);
      // Another line that lets more people in (“or a dual national”, “permanent residents”) makes it a doubt.
      if (i < 0 || lines.some((s) => WIDER.test(s))) continue;
      return {
        kind: 'nationality',
        quote: quoteOf(about[i], hits[i].index, hits[i][0].length),
        yours: `your profile gives your nationality as ${String(profile.personal.nationality).trim()}`,
      };
    }
    return null;
  }
  const CITIZEN_WORD = {
    GB: '\\b(?:british|uk|u\\.k\\.|united kingdom)[- ](?:citizen|national)|\\bcitizen',
    US: '\\b(?:us|u\\.s\\.|united states|american)[- ](?:citizen|national)|\\bcitizen',
  };

  // “Currently pursuing a PhD in Computer Science”, and no other degree named in all the advert.
  const PHD = /\bph\.?\s?d\.?s?\b|\bdoctora(?:l|te)s?\b|\bdphil\b/i;
  const PHD_STUDENT = re(
    '\\b(?:pursuing|enrol\\w* (?:in|on)|studying (?:for|towards)?|working towards|completing|current(?= [^.;]*\\b(?:student|candidate))|must be|you are|open to|student in)\\b[^.;]{0,60}?(?:\\bph\\.?\\s?d\\b|\\bdoctora)',
  );
  const OTHER_LEVEL =
    /\b(?:bachelor\w*|undergrad\w*|master'?s?|msc|m\.sc|meng|mphil|bsc|b\.sc|beng|b\.?a\.?|m\.?s\.?|b\.?s\.?|mba|postgrad\w*|penultimate|sophomores?|juniors?|seniors?|all (?:levels|degrees)|any degree|graduate (?:students?|degree|program(?:me)?|level|school)|advanced degree|or equivalent|higher degree|ms|bs)\b/i;

  // Goaly's "completing or recently completing a PhD, as well as candidates with an equivalent record".
  const BESIDES = /\bequivalent\b|\bas well as candidates\b|\bor (?:professional|industry|research) experience\b/i;

  /** A place for doctoral students, and a profile with no doctorate in it, finished or under way. */
  function phd(lines, profile, wished, text) {
    const degrees = degreesOf(profile);
    if (!degrees.length || degrees.some((d) => d.levels.includes('doctorate'))) return null;
    if (OTHER_LEVEL.test(text)) return null;
    const hit = lines
      .map((s) => [s, plain(s).match(PHD_STUDENT)])
      .find(([s, m]) => m && !wished.has(s) && ![SOFT, REFUSES, OR_ELSE, BESIDES].some((r) => r.test(plain(s))));
    if (!hit || !lines.some((s) => PHD.test(s))) return null;
    const { entry } = degrees.sort((a, b) => (b.to || 0) - (a.to || 0))[0];
    return {
      kind: 'phd',
      quote: quoteOf(hit[0], hit[1].index, hit[1][0].length),
      yours: `the degree in your profile is ${/^[aeiou]|^m(?:sc|a|eng|phil|ba)\b/i.test(entry.degree) ? 'an' : 'a'} ${entry.degree.trim()}`,
    };
  }

  // A 2:1 asked for outright: “Minimum 2:1 or equivalent”, “on track to achieve a 2.1 or higher”, “at least a 2:1”.
  const TWO_ONE = '(?:2[:.;]1|2:i|upper[- ]second(?:[- ]class)?)';
  const GRADE = [
    re(`\\b(?:min(?:imum)?(?: of)?|at least|must (?:have|hold)|required)\\b(?: \\w+){0,4}? (?:an? )?${TWO_ONE}`),
    re(
      `\\b${TWO_ONE}\\b(?: \\w+){0,4}? (?:or (?:above|higher|better)|minimum|or equivalent or (?:above|higher)|\\(or (?:above|higher))`,
    ),
  ];
  const LOWER =
    /(?<![\d:.])2[:.]2(?![\d:.])|\b2:ii\b|\blower[- ]second\b|\bthird[- ]class\b|\bany (?:grade|class|classification)\b/i;
  const GRADE_DOUBT =
    /\bor (?:relevant|equivalent|significant|other) (?:work |industry |practical |professional )?experience\b|\bcontextual\w*|\bmitigating\b|\bextenuating\b|\bmaster'?s?\b|\bmsc\b|\bmodule\b/i;

  /** A 2:1 asked for flatly, and a profile whose degree is plainly under it: a 2:2 or a Third, never a GPA turned into one. */
  function grade(lines, profile, now, wished, text) {
    const degrees = degreesOf(profile);
    // A master's may count instead, and one with no class yet isn't known.
    if (!degrees.length || degrees.some((d) => d.levels.includes('doctorate') || !d.levels.includes('bachelor')))
      return null;
    const classes = degrees.map((d) => {
      const held = JTF.fields.resolve(
        'edu.classification',
        { ...profile, education: [d.entry] },
        { today: new Date(now) },
      );
      return held ? [JTF.fields.degreeClassOf(held.text), held.text] : [null];
    });
    if (!classes.every(([c]) => /^(?:lower|third|pass)$/.test(c || ''))) return null;
    if (LOWER.test(text) || /\b(?:contextual|mitigating|extenuating)\b/i.test(text)) return null;
    const hit = lines
      .map((s) => [
        s,
        GRADE_DOUBT.test(plain(s)) || SOFT.test(s) || wished.has(s) || /\?\W*$/.test(s)
          ? null
          : GRADE.map((r) => plain(s).match(r)).find(Boolean),
      ])
      .find(([, m]) => m);
    if (!hit) return null;
    const { index } = hit[1];
    return {
      kind: 'grade',
      quote: quoteOf(hit[0], index, hit[1][0].length),
      yours: `your profile gives your degree as ${classes[0][1]}`,
    };
  }

  // A form's own questions and answers read like an advert's lines: "Can you work in the UK without visa sponsorship?",
  // "No, I do not require visa sponsorship".
  const FIRST_PERSON =
    /\bI[’'](?:m|ll|ve|d)\b|\bI (?:am|will|do|have|can|would|need|require|hold|agree|confirm|understand|currently|already|graduat\w*)\b|\bmy\b/;
  const QUESTION = /\?[\s*)”"]*(?:\(?(?:required|optional)\)?)?$/i;

  /**
   * What an advert asks for that the profile plainly hasn't: [{ kind, quote, yours }], in its own words beside the
   * profile's fact. Only what a rule can be sure of: a year to graduate in, no sponsorship where you have no right to
   * work, one country's citizens, doctoral students, a 2:1 against a 2:2. Never “penultimate year” (a placement year or
   * a fourth one changes it), start dates, A-levels or anything “ideal”.
   */
  function fitIn(text, profile, { now = Date.now(), country = '' } = {}) {
    if (!profile || !JTF.fields) return [];
    const all = sentences(text);
    const lines = all.filter((s) => !QUESTION.test(s) && !FIRST_PERSON.test(s));
    const asked = all.filter((s) => QUESTION.test(s)).join(' ');
    const wished = wishedFor(text);
    return [
      graduation(lines, profile, now, wished),
      sponsorship(lines, profile, codeOf(country), wished, asked),
      nationality(lines, profile, wished),
      phd(lines, profile, wished, plain(String(text || ''))),
      grade(lines, profile, now, wished, plain(String(text || ''))),
    ].filter(Boolean);
  }

  /* --------------------------------------------- employers' own rules on applying again */

  /**
   * Employers whose own careers pages say when they take another application, which their adverts leave out. Each row's
   * words were read on that page on the day in `read`: change one only by reading the page again. `when`: whom it is
   * for, someone turned down ('rejected') or anyone who has applied ('sent'). `season`: it goes by the recruiting year,
   * so it ends with the August after, however few months that is; else `months` from the day in `from`. `country`: only
   * for jobs there. All are for students' and graduates' jobs.
   */
  const EMPLOYERS = [
    {
      name: /^(?:royal dutch )?shell(?: (?:plc|uk|group|limited|ltd|international|global|nederland|careers))*$/,
      months: 10,
      when: 'rejected',
      from: 'sent',
      words:
        'If you were unsuccessful in your previous application, any applications in the 10-months following will be regretted from subsequent positions.',
      source: 'https://www.shell.com/careers/contact-careers-and-faqs/faqs-students-graduates.html',
      read: '2026-12-23',
    },
    {
      name: /^(?:ey|ernst (?:and )?young)(?: (?:parthenon|uk|llp|global|limited|ltd|careers))*$/,
      months: 6,
      when: 'rejected',
      from: 'rejected',
      country: 'GB',
      words:
        'If you are rejected at any stage in the application process, you must wait a minimum of six months before re-applying for an EY early career vacancy.',
      source: 'https://www.ey.com/en_uk/careers/students/faqs',
      read: '2026-12-23',
    },
    {
      name: /^deloitte(?: (?:uk|llp|touche tohmatsu|limited|ltd|careers))*$/,
      months: 12,
      season: true,
      when: 'sent',
      country: 'GB',
      words:
        'Due to the high volume of interest, we operate a strict one application per year policy across our Early Careers opportunities.',
      source: 'https://www.deloitte.com/uk/en/careers/early-careers/early-careers-application-timelines.html',
      read: '2026-12-23',
    },
    {
      name: /^barclays(?: (?:plc|uk|bank|capital|investment bank|corporate(?: and)?(?: investment)? bank|execution services|careers|group))*$/,
      months: 12,
      season: true,
      when: 'sent',
      words: 'We accept one application per candidate per year for our graduate and internship programmes.',
      source: 'https://search.jobs.barclays/faqs',
      read: '2026-12-23',
    },
    {
      name: /^(?:bp|b p|british petroleum)(?: (?:plc|p l c|uk|international|global|careers))*$/,
      months: 12,
      season: true,
      when: 'sent',
      words: 'You can apply to one bp early careers opportunity globally per academic year.',
      source: 'https://careers.bp.com/early-careers-faq',
      read: '2026-12-23',
    },
    {
      name: /^ubs(?: (?:group|ag|uk|investment bank|asset management))*$/,
      months: 12,
      season: true,
      when: 'sent',
      country: 'GB',
      words:
        'For the UK and EMEA, you may only apply for one program within the UK and one in the rest of EMEA (excluding Switzerland) during the same academic year.',
      source: 'https://www.ubs.com/global/en/careers/early-careers/faq.html',
      read: '2026-12-23',
    },
  ];

  /**
   * What an employer's own careers page says about applying to it again: { months, words (its sentence), source (the
   * page), read (the day it was read), when, from, season } or null. By its whole name only: “Shell” and “Shell plc”,
   * never “Shell Cove Capital”.
   */
  function waitFor(company, { country = '' } = {}) {
    const name = U.normalize(String(company || '')).replace(/^the /, '');
    const row = EMPLOYERS.find((e) => e.name.test(name));
    const code = codeOf(country);
    if (!row || (row.country && code && row.country !== code)) return null;
    const { months, words, source, read, when, from = 'sent', season = false } = row;
    return { months, words, source, read, when, from, season, ...(row.country ? { country: row.country } : {}) };
  }

  /**
   * When an employer's wait is over for an application there has been: `state` (tracker.standing()), `at` (when it was
   * sent) and `ended` (when it was turned down). A year's rule ends with August, when the next recruiting year opens. 0
   * when the rule says nothing of it: Shell's wait is for those turned down, and one withdrawn or never sent has none.
   */
  function waitEnds(wait, { state, at = 0, ended = 0 } = {}) {
    const applies =
      wait && (wait.when === 'rejected' ? state === 'rejected' : state === 'rejected' || state === 'sent');
    const since = applies ? (wait.from === 'rejected' && ended) || at : 0;
    if (!since) return 0;
    const d = new Date(since);
    if (wait.season) return new Date(d.getFullYear() + (d.getMonth() >= 8 ? 1 : 0), 8, 1).getTime();
    return new Date(d.getFullYear(), d.getMonth() + wait.months, d.getDate()).getTime();
  }

  const advert = { sentences, limitIn, limitsIn, fitIn, windowOf, waitFor, waitEnds };
  JTF.advert = advert;
  if (typeof module === 'object' && module.exports) module.exports = advert;
})(typeof globalThis !== 'undefined' ? globalThis : this);
