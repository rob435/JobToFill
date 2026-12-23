/*
 * JobToFill — field rules, compliance: US sanctions and export-control statements, and the conflicts of interest and
 * history banks ask about. One of the parts lib/fields.js puts together (loaded before it, in the order background.js
 * lists them).
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;
  const P = (JTF.fieldParts = JTF.fieldParts || {});
  const { LONG_TEXT, detailsIfYes, optionTexts, val, yesWithDetails } = P;

  // Places named in sanctions statements; two in one sentence make it one ("…of Cuba, Iran, North Korea, or Syria").
  const SANCTIONED_PLACE =
    '(cuban?|iran(ian)?|north korean?|syrian?|crimean?|donetsk|lu[hg]ansk|zapor[io]z?h\\w*|kherson|sevastopol)';
  const TWO_SANCTIONED_PLACES = new RegExp(`\\b${SANCTIONED_PLACE}\\b.*\\b${SANCTIONED_PLACE}\\b`);
  // "If you selected a response to the prior question other than "none of the above," please confirm…"
  const SANCTIONS_FOLLOW_UP =
    /\bother than (the )?none of (the above|these|them)\b|\b(if|where) (you|any) (selected|ticked|chose|checked|answered|picked)\b(?! (yes|no)\b).*\b(prior|previous|above|preceding|first) question\b/;
  const CLEAN_RECORD =
    /\b(clean|clear) (criminal |police )?record\b|\b(no|free (of|from)) (unspent )?(criminal )?convictions?\b/;
  const CITIZEN_WORDS = /\b(citizen\w*|nationals?|nationality|passports?)\b/;
  const PERMANENT_RESIDENT = /\bpermanent(ly)? residen\w*|\bgreen card\b/;
  const RESIDENT_WORDS = /\b(residen\w*|reside|resided|residing|live|lives|lived|living|located|based|domiciled)\b/;
  // "…a comprehensively sanctioned country", "subject to US embargo (E:1/E:2 countries)": the usual list.
  const KNOWS_ANYONE = /\b(do|did) you (personally )?know (an?|any\w*|some\w*)\b|\bfriends?\b/;
  const ANY_SANCTIONED = /\bsanction\w*|\bembargo\w*|\bofac\b|\be [12]\b|\bcountry group e\b/;
  // The US as the authority ("U.S. sanctions", "subject to US embargo"), not a place you could be from.
  const SANCTIONING =
    /\b(u ?s( a)?|united states( of america)?|american)( government| treasury| department of \w+)? (sanction\w*|embargo\w*|export\w*|laws?|regulations?|government|treasury|department|ofac|trade)\b/g;

  const or3 = (list) => (list.includes(true) ? true : list.includes(null) ? null : false);
  const and3 = (a, b) => (a === false || b === false ? false : a === true && b === true ? true : null);

  /** An employer's name without its legal end and what is in brackets: "Lidl GB" is "lidl". */
  const bareName = (company) =>
    U.normalize(String(company || '').replace(/\([^)]*\)/g, ' '))
      .replace(/\b(ltd|limited|plc|llp|llc|inc|gmbh|group|holdings|uk|gb)\b/g, ' ')
      .replace(/ +/g, ' ')
      .trim();

  /** Does a question name this employer ("Lidl GB" in "Are you currently directly employed by Lidl?")? */
  function employerNamed(company, question) {
    const name = bareName(company);
    return name.length > 2 && ` ${question} `.includes(` ${name} `);
  }

  /** What sanctions statements are judged by: your nationalities, where you live (and its region), relocation. */
  function sanctionFacts(p) {
    const nations = JTF.geo.nationalities(p.personal.nationality).map((row) => row[0]);
    const home = JTF.geo.findCountry(p.address.country);
    const area = [p.address.state, p.address.city].filter((s) => !U.isBlank(s)).join(' ');
    return {
      nations: nations.length ? nations : null,
      home: home ? home[0] : null,
      // The occupied regions of Ukraine your region or city names; null when the address doesn't say.
      regions: area ? JTF.geo.occupiedRegions(area) : null,
      relocate: JTF.matcher ? JTF.matcher.canonicalOf(p.job.relocate) : null,
    };
  }

  /** Nothing a sanctions list could ask about applies to you: "none of the above" even with its statements unseen. */
  function sanctionsClear(f) {
    const watch = JTF.geo.SANCTIONS_WATCH;
    if (!f.nations || !f.home || f.nations.some((c) => watch.has(c)) || watch.has(f.home)) return false;
    if (f.regions && f.regions.length) return false;
    return f.home !== 'UA' || f.regions != null;
  }

  /**
   * Is a sanctions statement true of you? "Citizen or permanent resident of Cuba, Iran, North Korea, or Syria" from
   * your nationalities; "Ordinarily a resident of … the Crimea, Donetsk… regions of Ukraine" from your country and
   * region; "…of Russia or Belarus and not willing to relocate" from your relocation answer too. A question that
   * names no place ("…a comprehensively sanctioned country?") means the usual ones. true / false; null when your
   * profile can't tell; undefined when it isn't such a statement ("None of the above").
   */
  function sanctionsApplies(text, f) {
    const all = U.normalize(text);
    let t = ' ' + all.replace(SANCTIONING, ' ') + ' ';
    // "…and not willing to relocate for a Databricks role" is a condition, not a denial.
    let relocation = null;
    t = t.replace(/\b(and |but )?(not |un)(willing|able|prepared|open) to relocate\b.*$/, () => {
      relocation = 'no';
      return ' ';
    });
    t = t.replace(/\b(and |but )?(willing|able|prepared|open) to relocate\b.*$/, () => {
      relocation = relocation || 'yes';
      return ' ';
    });
    // "Individual granted citizenship in a country other than Cuba, Iran…": any other one.
    const other = t.match(/\bother than\b(.*)$/);
    const head = other ? t.slice(0, other.index) : t;
    const scope = other ? other[1] : t;
    const regions = JTF.geo.occupiedRegions(scope);
    // Countries or their people ("Cuban, Iranian… nationality").
    let countries = JTF.geo.nationalitiesNamed(scope);
    // "North Korea" isn't South Korea (alias "Korea"); "the Crimea… regions of Ukraine" isn't all of Ukraine.
    if (countries.includes('KP') && !/\bsouth korea/.test(scope)) countries = countries.filter((c) => c !== 'KR');
    if (regions.length) countries = countries.filter((c) => c !== 'UA');
    if (!countries.length && !regions.length) {
      if (other || !ANY_SANCTIONED.test(all)) return undefined;
      countries = JTF.geo.SANCTIONED;
      regions.push(...JTF.geo.OCCUPIED.map(([name]) => name));
    }
    // "Have you ever lived in…?" asks about the past, which the profile doesn't know.
    const past = /\b(ever|previously|formerly|in the past|lived|resided)\b/.test(head);
    const lives = () => {
      if (other) return null;
      if (f.home && countries.includes(f.home)) return true;
      if (regions.length && f.regions && f.regions.some((r) => regions.includes(r))) return true;
      if (past || !f.home || (f.home === 'UA' && regions.length && f.regions == null)) return null;
      return false;
    };
    const citizen = () => {
      if (!f.nations) return null;
      return other ? f.nations.some((c) => !countries.includes(c)) : f.nations.some((c) => countries.includes(c));
    };
    const tests = [];
    const isCitizen = CITIZEN_WORDS.test(head);
    const isPermanent = PERMANENT_RESIDENT.test(head);
    const isResident = RESIDENT_WORDS.test(head.replace(PERMANENT_RESIDENT, ' '));
    if (isCitizen || (!isPermanent && !isResident)) tests.push(citizen());
    if (isResident || (!isCitizen && !isPermanent)) tests.push(lives());
    // A permanent residency elsewhere than you live is unlikely; where you live it can't be told.
    if (isPermanent) tests.push(citizen() || (lives() === false ? false : null));
    // "Are you, or is any member of your family, a national of…?": your family's isn't known.
    if (/\b(family|relatives?|parents?|spouse|household)\b/.test(head)) tests.push(null);
    let result = or3(tests);
    if (relocation) result = and3(result, f.relocate === relocation ? true : f.relocate ? false : null);
    if (/\b(not|never|neither|nor)\b/.test(head)) result = result == null ? null : !result;
    return result;
  }

  /* --------------------------------- this employer: what the log shows, and your work there */

  // Words for the employer that name nobody: "us", "here", "our company".
  const US =
    /\b(us|here)\b|\b(our|this) (\w+ )?(company|firm|group|organi[sz]ation|business|bank|employer|team|graduate|early careers)\b/;
  const OTHER_FIRMS =
    /\b(other|another|different|competing) (\w+ )?(compan(y|ies)|firms?|employers?|banks?|organi[sz]ations?)\b/;
  // What a job is called in a question, which is no employer's name: "a Summer Internship", "Graduate Programme 2027".
  const JOB_WORDS =
    /^(the|a|an|and|of|any|all|our|graduate|undergraduate|student|summer|spring|winter|autumn|fall|off|cycle|industrial|early|careers?|internships?|interns?|placements?|programmes?|programs?|schemes?|insight|weeks?|apprentice\w*|roles?|jobs?|positions?|vacanc\w+|opportunit\w+|applications?|employment|work|experience|uk|us|usa|emea|hr|january|february|march|april|may|june|july|august|september|october|november|december|\d+)$/;

  /**
   * Is a question about this form's own employer ("us", "Acme", or nobody named)? false for what it says is somewhere
   * else ("any other companies", "a visa"), null for a name that isn't one the employer goes by here: another firm of the
   * group, or its own under a name the log hasn't got.
   */
  function aboutHere(q, ctx) {
    const names = (ctx.employer && ctx.employer.names) || [];
    // (A recruiting system runs a name together: "dadavidson" is D.A. Davidson.)
    const whole = q.replace(/ /g, '');
    const tenant = (n) => n.length > 5 && /^[a-z\d]+$/.test(n) && whole.includes(n);
    const ours = US.test(q) || names.some((n) => employerNamed(n, q) || tenant(n));
    // ("Acme or any other company in the group" is Acme too; "any other company in our group" isn't.)
    if (OTHER_FIRMS.test(q) && !(ours && /\bor (any |an)?other\b/.test(q))) return ours ? null : false;
    if (
      /\b(elsewhere|competitors?|visas?|(pre )?settled status|citizenship|scholarships?|fellowships?|student (loan|finance))\b/.test(
        q,
      )
    )
      return false;
    if (ours || !/[a-z]{3}/.test(ctx.asked || '')) return true;
    const said = [
      ...String(ctx.asked).matchAll(
        /\b(?:to|with|at|for|by|of|join)\s+((?:[\p{Lu}\d][\p{L}\p{N}&.'’-]*(?:\s+(?:&|and|of)(?=\s+\p{Lu}))?\s*)+)/gu,
      ),
    ]
      .map((m) =>
        bareName(m[1])
          .split(' ')
          .filter((w) => w && !JOB_WORDS.test(w)),
      )
      .filter((words) => words.length);
    // "Point72" of Point72 Asset Management, "BNY" of BNY Mellon.
    const same = (words) => names.some((n) => bareName(n).split(' ')[0] === words[0]);
    return !said.length || said.some(same) ? true : null;
  }

  // What a question about applying or working here is made of, and nothing else. Every other word asks for what neither
  // the log nor a job's title says: "through an agency", "our London office", "the Haul Truck Operator position".
  const PLAIN = new Set(
    (
      'a an the this that these those any some one all no and or either both if of in at to for with by on from as within ' +
      'since during over under than more less into across is are was were be been being am will would do did does have has ' +
      'had having ve re m s t you your yours yourself i me my we us our ours here there it its please confirm indicate ' +
      'state tell say let know whether select ever before already yet now again also currently current present presently ' +
      'previous previously prior past former formerly earlier last preceding same similar comparable equivalent type kind ' +
      'sort exact specific particular advertised other another different additional else multiple several ' +
      'apply applied applying application applications applicant applicants candidate candidates reapply reapplied ' +
      'reapplying reapplication submit submitted submitting make made send sent complete completed put got first time times ' +
      'returning repeat engaged spoken anyone about role roles position positions job jobs vacancy vacancies opportunity ' +
      'opportunities post posts opening openings employment employed work worked working career careers programme programmes ' +
      'program programs scheme schemes company companies firm group organisation organization business bank employer team ' +
      'facility office offices ' +
      'recruit recruiting recruitment hiring process season cycle intake campaign round calendar academic year years month ' +
      'months week weeks day days ago half two three four five six nine twelve eighteen twenty'
    ).split(' '),
  );
  // The words of a box that asks which and when, and no more: the log has no "outcome", "reference number" or "office",
  // nor "what has changed since".
  const TELLING = new Set(
    (
      'which what when date dates detail details list name names title titles specify provide give explain elaborate ' +
      'describe share note include enter write below box space brief briefly further more relevant frame timeframe ' +
      'estimated approximate approximately if so yes internship internships intern'
    ).split(' '),
  );
  // One of two things is enough: "applied to or worked for", "interned or worked at Galaxy, or applied".
  const DONE = '(?:work(?:ed)?|employed|interned|interview(?:ed)?|hired|engaged|spoken)';
  const OR_ELSE = new RegExp(
    `\\b(?:(?:been|ever|previously|formerly) )*${DONE}(?: (?:for|with|by|at|here))* or\\b` +
      `|\\bor (?:(?:been|ever|previously|formerly) )*${DONE}\\b`,
    'g',
  );
  // What makes a question wider, never narrower: "or any of its affiliates", "across any of our offices", "in any
  // capacity", "a full time or internship position", "(e.g. contractor, intern)".
  const KIND = '(?:full time|part time|permanent|graduate|intern(?:ship)?|placement|off cycle|summer)s?';
  const WIDER = new RegExp(
    [
      '\\b(?:e g|i e|such as|for example|including)\\b.*$',
      '\\b(?:or|and) (?:(?:any|one|an?|all|other|another|of|its|our|their|the|your) )*(?:\\w+ )?(?:affiliat|subsidiar|parent|entit|brand|(?:group|sister|portfolio) compan|business unit)\\w*(?: (?:compan|firm|entit)\\w*)?',
      '\\b(?:across|in|at|to|with|within|for) any (?:one )?(?:of )?(?:(?:our|its|the|their) )?(?:offices?|locations?|teams?|divisions?|departments?|regions?|countries|capacity|time|length of time)\\b',
      `\\b${KIND}(?: \\w+)? (?:or|and) (?:an? )?${KIND}\\b`,
      '\\b(?:recruit\\w*|hiring|interview|application|selection) process\\b',
    ].join('|'),
    'g',
  );
  const EXAMPLES = /\((?=\s*(?:e\.?g|i\.?e|such as|for example|including|whether)\b)[^)]*\)/gi;
  const SEASON_OF_YEAR = /\b(last|this|previous|past) (summer|spring|autumn|fall|winter)\b/;
  const UNIT = /\b(days?|weeks?|months?|years?|seasons?|cycles?|intakes?|campaigns?|rounds?)\b/;
  // A word as titles and questions share it: "internships" is "intern", "our Spring Week" the "Spring Week 2027".
  const sameWord = (w) =>
    w
      .replace(/^intern(s|ships?)$/, 'intern')
      .replace(/^grads?$/, 'graduate')
      .replace(/(?<=\w{3})s$/, '');
  const wordsOf = (t) => t.replace(/\b(spring|insight) weeks?\b/g, 'springweek').split(' ').filter(Boolean).map(sameWord); // prettier-ignore

  /** A question (normalised) without the employer's names in it: whole, as they begin ("Bridgewater" LP) or by initials. */
  function unnamed(q, names) {
    const said = names.flatMap((n) => {
      const [whole, bare] = [U.normalize(n), bareName(n)];
      // (Not a word's own two letters: "at" is no Acme Trading.)
      const initials = (t) => t.split(' ').map((w) => w[0]).join('').replace(/^..?$/, ''); // prettier-ignore
      const starts = bare.split(' ').map((w, i, all) => all.slice(0, i + 1).join(' '));
      return [whole, ...starts, initials(whole), initials(bare)];
    });
    const known = new Set(said.filter((n) => n.length > 1).map((n) => n.replace(/ /g, '')));
    const words = q.split(' ');
    const out = [];
    let last = -1;
    for (let i = 0; i < words.length; i++) {
      let n = Math.min(7, words.length - i);
      while (n && !known.has(words.slice(i, i + n).join(''))) n--;
      if (!n) {
        out.push(words[i]);
        continue;
      }
      // ("Citadel or Citadel Securities": the first is enough.)
      const second = i > 1 && words[i - 1] === 'or' && last === i - 2;
      last = i += n - 1;
      while (second && i + 1 < words.length && !PLAIN.has(words[i + 1])) i++;
    }
    return out.join(' ');
  }

  /** The sentence of a question that asks what `re` is about, normalised: not the note after it, nor "If yes, when?". */
  function sentence(ctx, re) {
    const lines = String(ctx.asked || '')
      .replace(EXAMPLES, ' ')
      .replace(/\bU\.?S\b/g, 'USA')
      .split(/(?<=[?!])\s+|(?<=\p{Ll}{2}\.)\s+(?=\p{Lu})|\n+/u)
      .filter((line) => re.test(U.normalize(line)));
    const asks = lines.filter((line) => /\?\W*$/.test(line));
    const own = (asks.length ? asks : lines).map(U.normalize).join(' ') || ctx.question || '';
    return (ctx.part === 'details' ? ctx.about || '' : own).replace(/\bif (yes|so)\b.*$/, '').trim();
  }

  /**
   * That sentence (`said`) without the employer's names or what only makes it wider: { text, more }, `more` the words in
   * it that ask for something of their own ("agency", "london", "haul", "truck", "operator"), but for those
   * `plain(word)` knows.
   */
  function asking(said, ctx, names, plain) {
    const wide = unnamed(said, names).replace(WIDER, ' ').replace(/ +/g, ' ');
    const text = wide.replace(OR_ELSE, ' ').replace(/ +/g, ' ').trim();
    const timed = !!timeAsked(text, today(ctx));
    const more = wordsOf(text.replace(/\b(?:in|during|since) (?:[a-z]+ )?20\d\d\b/g, ' ')).filter((w) =>
      /^\d+$/.test(w)
        ? w.length === 4 || !timed
        : /^[a-z]/.test(w) && !PLAIN.has(w) && !PLAIN.has(`${w}s`) && !plain(w),
    );
    // (A time nothing here can tell: "in the last few months", "last summer".)
    if ((UNIT.test(text) && !timed && !more.includes('springweek')) || SEASON_OF_YEAR.test(text)) more.push('when');
    return { text, more };
  }

  const COUNT = {
    a: 1,
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    nine: 9,
    twelve: 12,
    eighteen: 18,
    twenty: 20,
  };
  const LONG = '(days?|weeks?|months?|years?)';
  const RECENT = new RegExp(
    `\\b(?:in|within|over|during|for) (?:the )?(?:last|past|previous|preceding) (?:calendar )?(year|month|week)\\b|\\b(?:last|past|previous|preceding|within(?: the)?|less than|under) (?:(\\w+) )?(\\d+ )?${LONG}\\b`,
  );
  const LONG_AGO = new RegExp(`\\b(?:more than|over|longer than) (?:(\\w+) )?(\\d+ )?${LONG}\\b`);
  // (A recruiting year: "this season", "the current recruitment cycle".)
  const SEASON = '(?:season|cycle|intake|campaign|round|(?:academic|recruit\\w*|application|hiring) year)';
  const THIS_SEASON = new RegExp(`\\b(?:this|current|same) (?:\\w+ )?${SEASON}\\b`);
  const SEASON_BEFORE = new RegExp(`\\b(?:last|previous|prior|earlier|past) (?:\\w+ )?${SEASON}s?\\b`);
  const seasonOf = (d) => d.getFullYear() - (d.getMonth() < 6 ? 1 : 0);

  /**
   * When a question (or an answer in its list) means, as a test of a time: true, false, or null where it could mean
   * either (last March is "this year", and last year's intake). Null for one that means any time.
   */
  function timeAsked(q, today) {
    const back = (n, unit) => {
      const d = new Date(today);
      if (/^(day|week)/.test(unit)) d.setDate(d.getDate() - n * (/^week/.test(unit) ? 7 : 1));
      else d.setMonth(d.getMonth() - n * (/^year/.test(unit) ? 12 : 1));
      return d.getTime();
    };
    const years = (at) => today.getFullYear() - new Date(at).getFullYear();
    const seasons = (at) => seasonOf(today) - seasonOf(new Date(at));
    const both = (at, is) => (is(years(at)) === is(seasons(at)) ? is(years(at)) : null);
    let m = q.match(LONG_AGO);
    const many = m && (Number(m[2]) || COUNT[m[1]] || Number(m[1]));
    if (many) return (at) => at < back(many, m[3]);
    if (THIS_SEASON.test(q)) return (at) => !seasons(at) || (at > back(4, 'months') ? null : false);
    if (SEASON_BEFORE.test(q)) return (at) => seasons(at) > 0;
    if (/\bthis calendar year\b/.test(q)) return (at) => !years(at);
    if (/\b(this|current) year\b/.test(q)) return (at) => both(at, (n) => n === 0);
    if (/(?<!\b(in|within|over|during|for)( the)? )\blast year\b/.test(q)) return (at) => both(at, (n) => n === 1);
    if (/\b(a|any|in|an) (previous|prior|earlier|past) years?\b|\b(previous|prior|earlier) years\b/.test(q))
      return (at) => both(at, (n) => n > 0);
    m = q.match(RECENT);
    const n = m && (m[1] ? 1 : Number(m[3]) || COUNT[m[2]] || Number(m[2]));
    if (n) return (at) => at >= back(n, m[1] || m[4]);
    m = q.match(/\b(?:in|during) (20\d\d)\b/);
    if (m) return (at) => new Date(at).getFullYear() === +m[1];
    m = q.match(/\bsince (?:(\w+) )?(20\d\d)\b/);
    if (m) {
      const month = m[1] ? U.parseDate(`${m[1]} ${m[2]}`)?.month || 1 : 1;
      return (at) => at >= new Date(+m[2], month - 1, 1).getTime();
    }
    return null;
  }

  const THIS_ROLE =
    /\b(this|the same|same|this same) ((exact|specific|particular|advertised) )?(role|position|job|vacancy|programme|program|opportunity|internship|scheme|post|placement)\b/;
  const LIKE_IT = /\b(similar|comparable|equivalent)\b|\bthis (type|kind|sort) of\b/;
  const OTHER_ROLES =
    /\b(other|another|different|additional|more|else) (\w+ )?(roles?|positions?|jobs?|vacanc(y|ies)|programmes?|programs?|opportunit(y|ies)|internships?|schemes?|applications?|placements?)\b/;
  const APPLYING = /\b(re ?)?appl(y|ying|ied|ications?|icants?)\b|\bengaged in the (recruit\w*|hiring)\b/;
  const TURNED_DOWN = /\b(unsuccessful\w*|not successful|reject\w*|declined|turned down)\b/;
  const met = (a) => (/^(interview|offer)$/.test(a.reached || a.state) ? true : null);
  const all3 = (tests) => tests.reduce(and3, true);
  const today = (ctx) => ctx.today || new Date();
  // "Is this your first application to Acme?", "Are you a first-time applicant?": yes is never having applied.
  const FIRST_TIME =
    /\bfirst (ever )?(application|time applicant|time applying|time (that )?(you|i)( (have|ve|are|re|m|am))? appl\w+)\b/;
  const DENIED =
    /\b(?:never|not|(?:haven|didn) t) (?:(?:ever|previously|already|yet|before|been) )*(?:appl(?:y|ied)|submitted|made|worked|employed|interviewed)\b/;

  /**
   * Which way round a question asks: 1 as "Have you applied?", -1 where yes is that you didn't ("Is this your first
   * application?", "I confirm that I have not applied before"), 0 where it can be read both ways ("Have you never applied?").
   */
  function wayRound(q) {
    if (FIRST_TIME.test(q)) return -1;
    if (!DENIED.test(q)) return 1;
    return /^(i|we)\b|\b(confirm|declare|certify)\b/.test(q) ? -1 : 0;
  }

  // "Or any of its affiliates": a firm of a like name may be one of them.
  const GROUP =
    /\b(affiliat\w*|subsidiar\w*|(group|sister|portfolio|related) (compan(y|ies)|firms?|entit(y|ies))|(its|our|their) (entities|group|brands))\b/;

  /**
   * What the application log says to a question about applying here before (ctx.appliedHere: the applications sent to
   * this employer, newest first, lib/employer.js): { said: 'yes', apps } with those the question means, 'unsure' where
   * it can't be told whether one of them is what it means, or '' where the log has nothing to say. Never a No: the log
   * doesn't know what you sent without JobToFill. Whatever the question asks besides ("through an agency", "our London
   * office") has to be in the job's title, or nobody can tell.
   */
  function fromLog(ctx) {
    const list = ctx.appliedHere || [];
    const q = `${ctx.part === 'details' && ctx.about ? `${ctx.about} ` : ''}${ctx.question || ''}`;
    const here = list.length ? aboutHere(q, ctx) : false;
    if (here === false) return { said: '' };
    const names = [...((ctx.employer && ctx.employer.names) || []), ...list.map((a) => a.firm).filter(Boolean)];
    const { text, more } = asking(
      sentence(ctx, APPLYING.test(q) ? APPLYING : /\binterview/),
      ctx,
      names,
      (w) => /^(interview\w*|first|never|not|haven|didn)$/.test(w) || (LONG_TEXT.includes(ctx.kind) && TELLING.has(w)),
    );
    const down = TURNED_DOWN.test(text);
    const besides = down
      ? more.filter((w) => !/^(unsuccessful\w*|successful|reject\w*|declined|turned|down)$/.test(w))
      : more;
    const interviewed = /\binterview/.test(text);
    const when = timeAsked(q, today(ctx));
    const [same, like, other] = [THIS_ROLE, LIKE_IT, OTHER_ROLES].map((re) => re.test(q));
    const role = (a) => {
      const its = a.same ?? null;
      if (like) return its || null;
      // ("This role or any other role with us" is any role.)
      if (same === other) return true;
      return same || its === null ? its : !its;
    };
    // (An interview, or a No, comes after its application: one of last year's may have had it this year.)
    const inTime = (a) => (!when ? true : when(a.at) || (interviewed || down ? null : when(a.at)));
    const firm = (a) => (!a.firm ? here : employerNamed(a.firm, q) ? true : GROUP.test(q) ? null : false);
    const titled = (a) => {
      const title = new Set(wordsOf(U.normalize(a.role || '')));
      return besides.every((w) => title.has(w)) || null;
    };
    const is = (a) =>
      all3([
        firm(a),
        a.own || a.state === 'pressed' ? null : true,
        inTime(a),
        role(a),
        titled(a),
        interviewed ? met(a) : true,
        down ? a.state === 'rejected' || null : true,
      ]);
    const said = list.map(is);
    const apps = list.filter((a, i) => said[i] === true);
    if (apps.length) return { said: 'yes', apps, interviewed };
    const doubt = list.find((a, i) => said[i] === null);
    return { said: doubt ? 'unsure' : '', doubt };
  }

  /** Why the log can't settle it, for LEFT_WHY: what it has is a firm's of a like name, or was never seen to go. */
  const appliedDoubt = (ctx) => {
    const { doubt } = fromLog(ctx);
    return doubt?.firm ? 'alike' : doubt?.state === 'pressed' ? 'pressed' : 'before';
  };

  /** Has the log something here that nothing answers with: maybe what is asked, or without what a box wants to know? */
  const appliedUnsure = (ctx) =>
    !!fromLog(ctx).said && !P.resolve('compliance.previouslyApplied', { compliance: {} }, ctx);

  // "If yes, please list dates and position", "Which other roles have you applied for here?": more than a yes.
  const TELL_US =
    /^if (yes|so|you)\b|\bif (yes|so)\b|\bwhen\b|\b(which|what) (\w+ )?(roles?|positions?|jobs?|programmes?|programs?|internships?|years?|dates?)\b|\b(details?|dates|list|names?|specify)\b/;
  const ROLE_ASKED =
    /\b(roles?|positions?|jobs?|programmes?|programs?|internships?|vacanc(y|ies)|titles?|details?|explain|specify|which)\b/;
  // ("If yes, which team?", "when and which company?")
  const ELSE_ASKED =
    /\b(which|what) (\w+ )?(teams?|offices?|compan(y|ies)|firms?|groups?|business|bank|employer|facility)\b/;
  const DATE_ASKED = /\b(when|dates?|month|years?|time ?frame)\b/;

  /**
   * The Yes or No the log alone gives a question about applying here before, and the application it goes by: what the
   * last look holds an answer against (lib/lastlook.js). Null where the log doesn't say, or the question wants more.
   */
  function appliedByLog(question, ctx) {
    const c = { ...ctx, asked: question, question: U.normalize(question) };
    if (/^if\b/.test(c.question)) return null;
    const { said, apps } = fromLog(c);
    const way = wayRound(sentence(c, APPLYING));
    return said === 'yes' && way ? { answer: way < 0 ? 'no' : 'yes', app: apps[0] } : null;
  }

  const monthOf = (d) => U.monthName(d.getMonth() + 1).replace(/^./, (c) => c.toUpperCase());

  /** Your applications as a box asks for them: "Operations Analyst, December 2026; Data Engineer, October 2025". '' for one the log can't answer. */
  function toldAs({ apps, interviewed }, ctx) {
    const q = ctx.question || '';
    const asked = q.replace(/^.*\bif (yes|so)\b ?/, '') || q;
    const words = unnamed(asked, (ctx.employer && ctx.employer.names) || []).split(' ');
    if (!words.every((w) => PLAIN.has(w) || TELLING.has(w)) || ELSE_ASKED.test(asked)) return '';
    const date = DATE_ASKED.test(asked);
    // (When it was sent is not when you were interviewed.)
    if (interviewed && (date || !/\b(roles?|positions?|jobs?)\b/.test(asked))) return '';
    const role = !date || ROLE_ASKED.test(asked.replace(/\b(which|what) (year|date|month)s?\b/g, ' '));
    const only = !date && /\b(which|what|list|names?)\b/.test(asked) && !/\bdetails?\b/.test(asked);
    const year = /\byears?\b/.test(asked) && !/\b(when|dates?|month)\b/.test(asked);
    const told = apps
      .filter((a) => !role || !U.isBlank(a.role))
      .map((a) => {
        const d = new Date(a.at);
        const at = year ? `${d.getFullYear()}` : `${monthOf(d)} ${d.getFullYear()}`;
        return only ? a.role : [role && a.role, at].filter(Boolean).join(', ');
      });
    const list = [...new Set(told)].slice(0, 6);
    while (ctx.maxLength > 0 && list.length && list.join('; ').length > ctx.maxLength) list.pop();
    return list.join('; ');
  }

  /**
   * Of the ways a list has of saying yes, the one that is so: matcher's `avoid`, leaving out every other option.
   * `fits(words)` judges what comes after the "Yes" ("in a previous year", "Intern"): true, false, null where nobody can
   * tell, or undefined where it says nothing of its own ("please give details"). A lone Yes stands unless its words are
   * wrong or in doubt; of several, only one that is plainly so.
   */
  function theYes(fits) {
    return (option, all) => {
      const yes = all.filter((o) => JTF.matcher.canonicalOf(o.text) === 'yes');
      if (!yes.length) return false;
      const is = yes.map((o) => fits(U.normalize(o.text).replace(/^(yes|y|true)\b ?/, '')));
      const so = yes.filter((o, i) => is[i] || (yes.length === 1 && is[i] === undefined));
      return so.length !== 1 || so[0] !== option;
    };
  }

  /** Is a list's "Yes – …" so of your last application here ("this year", "more than 12 months ago", "and interviewed")? */
  const saysOf =
    ([last], ctx) =>
    (words) => {
      const when = timeAsked(words, today(ctx));
      const its = last.same ?? null;
      const names = (ctx.employer && ctx.employer.names) || [];
      const { more } = asking(
        words,
        ctx,
        names,
        (w) => /^(interview\w*|not|no|never|without|unsuccessful\w*|successful|reject\w*)$/.test(w) || TELLING.has(w),
      );
      const tests = more.length ? [null] : [];
      if (when) tests.push(when(last.at));
      if (/\binterview/.test(words)) tests.push(/\b(not|no|never|without)\b/.test(words) ? null : met(last));
      if (/\b(unsuccessful\w*|not successful|reject\w*)\b/.test(words)) tests.push(last.state === 'rejected' || null);
      if (THIS_ROLE.test(words)) tests.push(its);
      if (OTHER_ROLES.test(words)) tests.push(its === null ? null : !its);
      if (!words) return true;
      return tests.length ? all3(tests) : undefined;
    };

  const WORKED_TOO =
    /\b(worked|employed|interned)\b.*\bor\b.*\bappl(y|ied)\b|\bappl(y|ied)\b.*\bor (\w+ )?(worked|employed|interned)\b/;
  // Work somewhere, however it is put: "worked for", "a former Northwind employee", "completed an internship at".
  const WORK_ASKED =
    /\b(worked|employed|interned)\b|\b(employee|intern|contractor|worker|colleague|staff member|member of staff)s?\b|\b(completed|done|undertaken|had) (an? |any )?(\w+ ){0,2}(internships?|placements?|work experience)\b/;
  const INTERN =
    /\b(interns?|internships?|placements?|work experience|spring (week|insight)|insight|summer (analyst|associate)|vacation|industrial trainee)\b/;
  /** Is a list's "Yes – …" so of a job you had here ("Intern", "Full Time Employee", "currently")? */
  const saysOfJob = (e) => (words) => {
    const title = U.normalize(e.title || '');
    const tests = [];
    if (INTERN.test(words)) tests.push(INTERN.test(title));
    else if (/\b(temp\w*|contract\w*|consultant|vendor|freelance\w*|agency)\b/.test(words))
      tests.push(
        /\b(temp\w*|contract\w*|consultant|freelance\w*|agency)\b/.test(title) || (INTERN.test(title) ? false : null),
      );
    else if (/\b(full time|permanent|employee)\b/.test(words)) tests.push(INTERN.test(title) ? false : null);
    if (/\b(current|currently|still|now)\b/.test(words)) tests.push(!!e.current);
    if (/\b(former|formerly|previous|previously|past)\b/.test(words)) tests.push(!e.current);
    if (!words) return true;
    return tests.length ? all3(tests) : undefined;
  };

  // Work that isn't yours here, whoever is named: "an Acme customer", "a health insurance company", "the U.S.
  // Government", "under another name".
  const OTHER_WORK =
    /\b(for|at|with|by) an? ((?!at |the |our |this )\w+ ){1,3}(company|firm|organi[sz]ation|business|agency|employer)\b|\b(for|at|with|by) an? (\w+ ){0,3}(client|customer|competitor)\b|\b(client|customer|competitor)s? of\b|\bother than\b|\bunder (a|an|any|another) (\w+ )?name\b|\b(dismissed|terminated|misconduct|government|military|department of)\b/;
  // "As a contractor", "on a full-time basis", "through an agency": one way of working here.
  const AS_WHAT =
    /(?<!\bnot )\b(?:as|on|through) an? (?:\w+ )?(contractor|consultant|freelancer|temp|temporary|vendor|agency|full time|permanent)\b/;

  /**
   * Which of your jobs here is plainly what a question asks about, or undefined: not one that ended before "the past two
   * years", nor an internship for "as a contractor", nor any for "an Acme customer".
   */
  function workMeant(jobs, said, ctx) {
    // (But "an Acme company" is Acme's.)
    const names = [...((ctx.employer && ctx.employer.names) || []), ...jobs.map((e) => e.company)];
    if (!wayRound(said) || OTHER_WORK.test(unnamed(said, names))) return undefined;
    const when = timeAsked(said, today(ctx));
    const until = (e) => {
      const d = e.current ? null : U.parseDate(e.endDate);
      return e.current ? today(ctx).getTime() : d ? new Date(d.year, (d.month || 1) - 1, d.day || 28).getTime() : NaN;
    };
    const wide = said.replace(WIDER, ' ');
    const as = !/\bor\b/.test(wide) && wide.match(AS_WHAT);
    // "Have you completed an internship at Acme?", of a job there that was none: yours to say.
    const internship = INTERN.test(said) && !/\b(worked|employed|employee|contractor)\b/.test(said);
    return jobs.find(
      (e) =>
        (!when || when(until(e)) === true) &&
        (!as || saysOfJob(e)(as[1]) === true) &&
        (!internship || INTERN.test(U.normalize(e.title || ''))),
    );
  }

  // What each type of field is filled with.
  Object.assign((P.DEFS = P.DEFS || {}), {
    // "Have you applied to us before?": what the log shows was sent to this employer (fromLog), over a "No" you gave for
    // employers in general; else what your profile says. "Have you interviewed with Jane Street before?" is No when you
    // never applied.
    'compliance.previouslyApplied': {
      label: 'Applied here before',
      path: 'compliance.previouslyApplied',
      get(p, ctx) {
        const q = ctx.question || '';
        const v = val(p.compliance.previouslyApplied);
        const way = wayRound(sentence(ctx, APPLYING));
        const log = fromLog(ctx);
        // (A visa, another bank, "Have you never applied?": what the profile says of the employer is no answer.)
        if (log.said === 'unsure' || !way || aboutHere(q, ctx) === false) return null;
        if (log.said === 'yes') {
          if (LONG_TEXT.includes(ctx.kind) && (ctx.part === 'details' || TELL_US.test(q))) {
            const told = toldAs(log, ctx);
            return told ? val(told, { canonical: 'yes' }) : null;
          }
          return way < 0 ? val('No') : val('Yes', { avoid: theYes(saysOf(log.apps, ctx)) });
        }
        if (ctx.part === 'details') return null;
        // "Have you applied to or worked for us before?" of somebody who worked here: Yes; not known, theirs to say.
        if (WORKED_TOO.test(q) && v?.canonical !== 'yes') {
          const worked = P.resolve('compliance.previouslyEmployed', p, ctx);
          if (worked?.canonical !== 'no') return worked;
        }
        // (Having applied at some time says nothing of "your first application to us this year".)
        if (way < 0 && v?.canonical === 'yes') return timeAsked(q, today(ctx)) ? null : val('No');
        if (way < 0) return v?.canonical === 'no' ? val('Yes') : null;
        if (v && /\binterview/.test(q)) return v.canonical === 'no' ? v : null;
        return v;
      },
    },
    // "Please confirm whether any of the below applies to you… U.S. sanctions and export controls": each statement
    // true of you (sanctionsApplies), else "None of the above"; its follow-up "Not applicable (I selected none of the
    // above)". Yes / No versions ("Are you a citizen or resident of Cuba, Iran…?") are answered the same way. Left for
    // you whenever your profile can't tell (no nationality, a region of Ukraine, Russia and relocating unknown).
    'compliance.sanctions': {
      label: 'Sanctions / export-control declaration',
      get(p, ctx) {
        const facts = sanctionFacts(p);
        if (!facts.nations && !facts.home) return null;
        const q = ctx.question || '';
        const followUp = SANCTIONS_FOLLOW_UP.test(q);
        const asked = followUp ? undefined : sanctionsApplies(q, facts);
        const answer = asked === true ? 'Yes' : asked === false ? 'No' : null;
        const clear = sanctionsClear(facts);
        return val(answer || (clear ? 'None of the above' : 'It depends'), {
          kind: 'sanctions',
          facts,
          followUp,
          clear,
          answer,
          many: true,
          canonical: answer ? answer.toLowerCase() : null,
        });
      },
    },

    'compliance.previouslyEmployed': {
      label: 'Worked here before',
      path: 'compliance.previouslyEmployed',
      get(p, ctx) {
        const q = ctx.question || '';
        const v = val(p.compliance.previouslyEmployed);
        const said = sentence(ctx, WORK_ASKED);
        const way = wayRound(said);
        // Your work history settles it: Lidl among your jobs is a Yes to "Have you ever worked for Lidl?", whatever you
        // said of other employers, and no job at all now a No to "Are you an internal applicant?".
        const either =
          /\b(current(ly)? (or|and) (a )?(former|previous|past|ex)|(former|previous|past) (or|and) current)\b/.test(q);
        const current =
          !either &&
          /^(do|are) you (currently |presently )?(directly )?(work|working|employed)\b|^are you (a |an )?(current|existing|internal)\b|^i am a current\b/.test(
            q,
          );
        const jobs = (p.experience || []).filter((e) => e && !U.isBlank(e.company));
        // ("Us", the employer by any of its names, or nobody named is the one this form is to.)
        const its = (ctx.employer && ctx.employer.names) || [];
        const names = its.length && aboutHere(q, ctx) ? its.map(bareName).filter(Boolean) : [];
        const here = jobs.filter((e) => employerNamed(e.company, q) || names.includes(bareName(e.company)));
        if (here.length && current) return val(here.some((e) => e.current) ? 'Yes' : 'No');
        if (here.length && WORK_ASKED.test(q)) {
          const job = workMeant(here, said, ctx);
          return job ? val(way < 0 ? 'No' : 'Yes', { avoid: theYes(saysOfJob(job)) }) : null;
        }
        // ("I have not previously worked for Acme": yes is a No.)
        if (v && way < 1) return way ? val(v.canonical === 'no' ? 'Yes' : 'No') : null;
        if (!v && current && jobs.length && !jobs.some((e) => e.current)) return val('No');
        // FDM's "Do you currently work for us?": someone who worked here before may not now, so only a No answers it.
        // Nor does a Yes say you are re-joining after a career break, were made redundant there or took part in one
        // of its programmes (Lloyds).
        const now = current || /^are you re ?joining\b|\bmade redundant by\b|\b(taken part|participated) in\b/.test(q);
        return v && now && v.canonical !== 'no' ? null : v;
      },
    },
    'compliance.relatives': {
      label: 'Relatives working here',
      path: 'compliance.relatives',
      // "Do you know anyone at First Analysis?" asks for more than relatives: someone met at an event counts. A relative
      // there is a Yes; no relatives there says nothing, so it is yours to answer.
      get(p, ctx) {
        const none = JTF.matcher.canonicalOf(p.compliance.relatives) === 'no';
        if (none && KNOWS_ANYONE.test(ctx.question || '')) return null;
        return yesWithDetails(p.compliance.relatives, p.compliance.relativesDetails, ctx);
      },
    },
    'compliance.acquaintances': {
      label: 'People you know there',
      get: () => null,
      leave: true,
      why: 'people',
      derived: true,
    },
    'compliance.relativesDetails': {
      label: 'Relatives working here: details',
      path: 'compliance.relativesDetails',
      get: (p, ctx) => detailsIfYes(p.compliance.relatives, p.compliance.relativesDetails, ctx),
    },
    // "Are you, or is any immediate family member, a current or former government official…?", "Are you a
    // politically exposed person?", "Were your parents involved in government?": you, your family, or both.
    'compliance.government': {
      label: 'Government official / PEP',
      get(p, ctx) {
        const q = ctx.question || '';
        const family =
          /\b(related to|family|relatives?|parents?|spouse|partner|siblings?|child(ren)?|household|close associates?)\b/.test(
            q,
          );
        // "You, any member of your household, or any business partner…": a statement about you and them.
        const self =
          !family ||
          (/^you\b|\b(you or|you and|yourself|are you (a|an|currently|now|ever|or)\b(?! (immediate |close )?(family|relative))|have you (ever )?(been|held|worked)|were you)\b/.test(
            q,
          ) &&
            !/\bare you related\b/.test(q));
        const canon = (t) => (JTF.matcher ? JTF.matcher.canonicalOf(t) : null);
        const answers = [
          self && canon(p.compliance.governmentOfficial),
          family && canon(p.compliance.familyGovernmentOfficial),
        ].filter((x) => x !== false);
        let answer = null;
        if (answers.includes('yes')) answer = 'Yes';
        else if (answers.length && answers.every((x) => x === 'no')) answer = 'No';
        if (!answer) return null;
        return answer === 'Yes' ? yesWithDetails('Yes', p.compliance.governmentDetails, ctx) : val('No');
      },
    },
    'compliance.governmentDetails': {
      label: 'Government official / PEP: details',
      path: 'compliance.governmentDetails',
      get(p, ctx) {
        const canon = (t) => (JTF.matcher ? JTF.matcher.canonicalOf(t) : null);
        const answers = [p.compliance.governmentOfficial, p.compliance.familyGovernmentOfficial].map(canon);
        const answer = answers.includes('yes') ? 'Yes' : answers.every((x) => x === 'no') ? 'No' : '';
        return detailsIfYes(answer, p.compliance.governmentDetails, ctx);
      },
    },

    'compliance.criminal': {
      label: 'Criminal convictions',
      path: 'compliance.criminal',
      get(p, ctx) {
        const v = val(p.compliance.criminal);
        // Volcore's "Do you have a clean criminal record (excluding spent convictions and traffic offenses)?": Yes with
        // nothing to declare. With something, the question may not count it: yours to answer.
        if (!v || !CLEAN_RECORD.test(ctx.question || '')) return v;
        return v.canonical === 'no' ? val('Yes') : null;
      },
    },
    'compliance.regulatory': {
      label: 'Regulatory or disciplinary action',
      path: 'compliance.regulatory',
      // D.A. Davidson's "If you answered "Yes" to either licensing question above, have you ever been disciplined…?"
      // [Yes | No | N/A]: which of No and N/A hangs on licences your profile doesn't name.
      get: (p, ctx) =>
        /^if you (have )?(answered|said|selected) yes\b/.test(ctx.question || '') &&
        optionTexts(ctx).some((t) => /^(n ?a|not applicable)$/.test(t))
          ? null
          : val(p.compliance.regulatory),
    },
    // "Do any of the following apply to you?" over statements ("You are currently serving as a Government Official…",
    // "…subject to post-employment restrictions…") and "None of these apply to me": each statement is answered as the
    // Yes / No question it is (matcher.declarationList), "None…" only when every one is a No. Left for you when your
    // profile can't tell one of them.
    'compliance.declarations': {
      label: 'Declarations (government, relatives, regulatory)',
      get(p, ctx) {
        const list = JTF.matcher ? JTF.matcher.declarationList(ctx.options) : null;
        if (!list) return null;
        const yes = [];
        for (const st of list.statements) {
          const v = P.resolve(st.type, p, {
            ...ctx,
            question: U.normalize(st.text),
            kind: 'radio',
            options: [{ text: 'Yes' }, { text: 'No' }],
          });
          const answer = v && v.canonical;
          if (answer === 'yes') yes.push(st.text);
          else if (answer !== 'no') return null;
        }
        const items = yes.length ? yes : [list.none.text];
        return val(items.join('; '), { kind: 'list', items, candidates: items, canonical: null });
      },
    },
  });

  Object.assign(P, {
    KNOWS_ANYONE,
    SANCTIONS_FOLLOW_UP,
    TWO_SANCTIONED_PLACES,
    appliedByLog,
    appliedDoubt,
    appliedUnsure,
    sanctionsApplies,
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
