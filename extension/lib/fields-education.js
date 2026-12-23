/*
 * JobToFill — field rules, education and experience: your entries (school, degree, subject, dates, grades: classes,
 * GPAs, average marks and A-levels, never converted, but for a UK or Irish mark's class) and the jobs you held. One of
 * the parts lib/fields.js puts together (loaded before it, in the order background.js lists them).
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;
  const P = (JTF.fieldParts = JTF.fieldParts || {});
  const {
    CHOICE,
    LONG_TEXT,
    ORDINALS,
    SUFFIX,
    TEXTISH,
    countryVal,
    dateVal,
    notApplicable,
    numberVal,
    optionTexts,
    otherwiseVal,
    placeCountry,
    simple,
    val,
    windowAnswer,
  } = P;

  // UK degree classes (and a master's Distinction / Merit) and the ways forms spell them.
  const DEGREE_CLASSES = {
    first: ['First', '1st', 'First Class', 'First Class Honours', '1st Class', 'First / 1st'],
    upper: [
      '2:1',
      '2.1',
      '2i',
      'Upper Second',
      'Upper Second Class',
      'Upper Second Class Honours',
      'Second Class Honours Grade 1',
      'Second Class Honours (Upper Division)',
      'Second Class Upper',
    ],
    lower: [
      '2:2',
      '2.2',
      '2ii',
      'Lower Second',
      'Lower Second Class',
      'Lower Second Class Honours',
      'Second Class Honours Grade 2',
      'Second Class Honours (Lower Division)',
      'Second Class Lower',
    ],
    third: ['Third', '3rd', 'Third Class', 'Third Class Honours', '3rd Class'],
    pass: ['Pass', 'Ordinary', 'Ordinary degree', 'Pass degree'],
    distinction: ['Distinction', 'Pass with Distinction'],
    merit: ['Merit', 'Pass with Merit'],
  };

  /**
   * The class an answer or option names: "Upper Second Class Honours (2:1)", "2(i)", "2.1" or "Second class honours:
   * Grade 1" -> 'upper'; also 'first', 'lower', 'third', 'pass', 'distinction', 'merit'. Null for anything else,
   * GPA bands ("3.00 - 3.49") included.
   */
  function degreeClassOf(text) {
    const raw = String(text || '');
    if (/\d\.\d+\s*(-|–|—|to)\s*\d/.test(raw) && !/class|honou?r|first|second|third|division/i.test(raw)) return null;
    const t = U.normalize(raw.replace(/\b2\s*\(\s*(i{1,2})\s*\)/gi, '2$1'));
    if (!t || t.length > 120) return null;
    if (
      /\b(2 ?1|2 ?i|upper second|second (class )?upper|upper (second )?division)\b|\bsecond class( honou?rs)?( grade| division)? (1|i|one|upper)\b/.test(
        t,
      )
    )
      return 'upper';
    if (
      /\b(2 ?2|2 ?ii|lower second|second (class )?lower|lower (second )?division)\b|\bsecond class( honou?rs)?( grade| division)? (2|ii|two|lower)\b/.test(
        t,
      )
    )
      return 'lower';
    if (/\bdistinction\b/.test(t)) return 'distinction';
    if (/\bmerit\b/.test(t)) return 'merit';
    if (/^(first|1st)\b(?! (name|half|year|time|choice|language|semester|term))|^1$|\b(first|1st) class\b/.test(t))
      return 'first';
    if (/^(third|3rd)\b(?! (party|year))|^3$|\b(third|3rd) class\b/.test(t)) return 'third';
    if (/^(pass|ordinary|unclassified)\b|\b(pass|ordinary) (degree|honou?rs)\b/.test(t)) return 'pass';
    return null;
  }

  // "Upper Second (2:1) – predicted", "2:1 (expected)": a class you are on course for, not one you have.
  const EXPECTED_CLASS = /\b(predicted|expected|anticipated|projected|forecast|on track|working towards)\b/;

  // The average marks each class stands for at UK and Irish universities, which award them by that mark (a master's
  // Distinction, Merit and Pass in the UK): against lists of marks ("60-69%") as much as for a mark you give.
  const CLASS_MARKS = {
    first: [70, 100],
    upper: [60, 69],
    lower: [50, 59],
    third: [40, 49],
    distinction: [70, 100],
    merit: [60, 69],
  };

  /** A degree class: "2:1" also picks "Upper Second Class Honours (2:1)", "2(i)" or "Second class honours: Grade 1". */
  function classVal(text, expected) {
    const v = val(text);
    const cls = v && degreeClassOf(v.text);
    if (!cls) return v;
    return Object.assign(v, {
      kind: 'class',
      cls,
      expected: !!expected,
      candidates: [...new Set([v.text, ...DEGREE_CLASSES[cls]])],
      marks: CLASS_MARKS[cls] || null,
    });
  }

  /**
   * An average mark written as your grade: "68%", "68.5 %", "68,5%", "68/100", "68 out of 100", "Average: 68%", "68%
   * (predicted)", "68% average so far"; a bare number from 21 to 100 too, for a degree (`bare`: never for a school
   * entry, where "38" is IB points and "95.5" an ATAR). Null for a GPA ("3.8", "3.8/4.0"), a French "14/20", a class
   * or letters.
   */
  function markOf(text, bare) {
    const m = String(text || '')
      .trim()
      .match(
        /^(?:(?:average|avg|overall|mean|aggregate|current)(?: mark)?\s*:?\s*)?(\d{1,3}(?:[.,]\d+)?)\s*(%|per ?cent\b|\/\s*100\b|out of 100\b)?\s*(?:(?:average|avg|overall|mean|aggregate)(?: mark)?)?\s*\(?(?:predicted|expected|anticipated|so far|to date|currently|current)?(?: so far| to date)?\)?$/i,
      );
    if (!m) return null;
    const n = parseFloat(m[1].replace(',', '.'));
    return n > 100 || (!m[2] && (!bare || n <= 20)) ? null : n;
  }

  /** The mark an education entry's "GPA / grade" holds, when it is one (a degree's bare "68" included). */
  const entryMark = (e) => markOf(e.gpa, !!e && JTF.matcher.degreeGroup(U.normalize(e.degree || '')) !== 'highschool');

  /** A mark as a value: "68%", the number for a box that takes one, and a list's band ("60-69%"). */
  function markVal(n) {
    const text = `${n}%`;
    return val(text, { kind: 'mark', number: n, candidates: [text, String(n)] });
  }

  /**
   * The country (ISO code) an entry's university is in: its location's, else, with none written, where you live (a
   * university's name is no guide: "Durham University" reads as North Carolina's Durham).
   */
  function universityIn(e, p) {
    const home = U.isBlank(e.location) ? JTF.geo.findCountry(p.address && p.address.country) : null;
    return home ? home[0] : (entryCountry(e, p) || {}).iso2;
  }

  /**
   * The class a UK or Irish university gives for your average mark, where those universities award classes by the
   * mark: 70% or more a First, 60–69% a 2:1, 50–59% a 2:2, 40–49% a Third; a UK master's 70% a Distinction, 60% a
   * Merit, 50% a Pass. The entry's country comes from its location, else (with none written) from where you live.
   * Null anywhere else (an Indian 65% is a First Division, an Australian 75% an H2A), below a pass, for a doctorate or
   * a school, and without a mark.
   */
  function markClass(e, p) {
    const n = e && entryMark(e);
    if (n == null || !p) return null;
    const iso2 = universityIn(e, p);
    if (iso2 !== 'GB' && iso2 !== 'IE') return null;
    const levels = entryLevels(e);
    if (levels.includes('doctorate') || levels.includes('highschool')) return null;
    // A taught master's (never an integrated one, which is a bachelor's too).
    if (levels.length === 1 && levels[0] === 'master')
      return iso2 === 'GB' ? (n >= 70 ? 'Distinction' : n >= 60 ? 'Merit' : n >= 50 ? 'Pass' : null) : null;
    return n >= 70 ? 'First' : n >= 60 ? '2:1' : n >= 50 ? '2:2' : n >= 40 ? 'Third' : null;
  }

  /**
   * "3.9" or "3.9/4.0" also matches ranges like "3.80 - 4.00" (never a band of marks: "Below 50%"); "2:1" or "First"
   * matches its spellings.
   */
  function gpaVal(text) {
    const m = String(text || '').match(/^\s*(\d(?:\.\d+)?)\s*(?:\/\s*(\d(?:\.\d+)?))?\s*$/);
    if (m) return val(text, { kind: 'number', number: +m[1], gpa: true, scale: m[2] ? +m[2] : null });
    return classVal(text);
  }

  // "GPA (out of 4.0)", "Grade point average": a number, never "2:1". "What is your cumulative undergraduate GPA?" (Xantium)
  // is the same question as "What is your undergraduate GPA?" (PDT).
  const NUMERIC_GPA = /\b(4 0|4 point|5 0|10 0|out of|scale|grade point|cgpa|numeric|decimal)\b/;
  // …and a box that says so beside it: "Please enter a number between 0 and 4", "e.g. 3.75".
  const A_NUMBER =
    /\b(numbers? (only|between|from)|numeric|digits only|decimals?|(e ?g|for example|such as) (?!2 [12]\b|\d( \d+)* or\b)[0-5] \d{1,2}|0( 0)? (and|to) (4|5|10))\b/;
  // "If your school/university uses a GPA system, enter your GPA on a 0- 4.0 scale. Otherwise, provide your overall
  // result in your school/university's grading system" (Shell's Workday): a result in your own grading system is
  // welcome too, whatever scale the GPA is on.
  const OWN_SYSTEM =
    /\bor (the |its |an? )?equi?v[ei]?\w*\b|\botherwise\b.{0,80}\b(results?|grades?|marks?|class(es|ification)?)\b|\b(own|local|national|home|equivalent|(school|university|college|institution|country)( s)?) (grading|marking|grade|assessment) (system|scale)\b|\b(does not|doesn t|do not|don t) use (a |the )?(gpa|grade point)\b|\bscale (used|of|at) (by |at |in )?(your )?(own |local |home )?(school|university|college|institution|country)\b/;

  // "Average percentage", "Overall mark (%)", "Percentage obtained in your degree": a mark, never a GPA or a class.
  const MARK_ASKED =
    /\b(percent(age)?|per cent)\b|\b(average|overall|aggregate|total|final|degree|module|cumulative) marks?\b|\bmarks? (obtained|achieved|scored|secured)\b/;

  /**
   * A GPA question: your GPA (a class written there too, unless the question wants a number). With no GPA, a "Grade"
   * or "GPA / grade" box takes your degree classification; one that only asks for a GPA, or for one on a scale, doesn't
   * (a class is never turned into a number). A box whose page also takes a result in your own grading system
   * ("Overall Result (GPA)" on Workday: "…Otherwise, provide your overall result in your school/university's grading
   * system") takes the class as written ("2:1"). An average mark ("68%") goes where a mark, a grade or your own
   * system's result is asked for, never where a GPA is; a box asking for a mark takes nothing else. `ctx.help`: what
   * the page says about the box, normalised.
   */
  function gpaFor(e, ctx, p) {
    const v = gpaAnswer(e, ctx, p);
    // A supplied denominator applies to the score. Never silently use a 5-point GPA on a 4-point form.
    if (v?.scale) {
      const asked = (ctx.asked || ctx.question || '').match(
        /\b(?:out of |on (?:an? )?)(\d+(?:\.\d+)?)\b|\b(\d+(?:\.\d+)?)[ -](?:point|scale)\b/i,
      );
      if (asked && +(asked[1] || asked[2]) !== v.scale) return null;
    }
    // A GPA list for a grade that is no GPA (a 2:1, a 68%): its "My university does not use GPA" or "N/A", never a
    // band; a list that names your grade ("…or degree class") still gets it.
    const graded = !U.isBlank(e.gpa) || !U.isBlank(e.classification);
    if (!graded || !CHOICE.includes(ctx.kind) || !(ctx.options || []).length) return v;
    if (!/\b(gpa|grade point|cgpa)\b/.test(ctx.question || '') || (v && v.kind === 'number')) return v;
    if (v && JTF.matcher.matchOption(ctx.options, v) >= 0) return v;
    const none = ctx.options.map((o) => o.text).find((t) => NO_GPA.test(U.normalize(t)));
    return (none ? val(none, { canonical: null, candidates: [none] }) : notApplicable(ctx)) || v;
  }

  // "My university does not use a GPA system", "No GPA", "Not on a GPA scale".
  const NO_GPA =
    /\b(does not|doesn t|do not|don t|did not|didn t) (use|have|give|offer|calculate|issue|report) (a |an |the )?(gpa|grade point)\b|\bno gpa\b|\bnot (on |use )?(a |the )?gpa\b|\bgpa (is )?(not (used|applicable|available)|unavailable)\b/;

  /** gpaFor's answer before a list's way out. */
  function gpaAnswer(e, ctx, p) {
    const q = ctx.question || '';
    const help = ctx.help || '';
    if (
      LONG_TEXT.includes(ctx.kind) &&
      /\bdegree classifications? (uk|united kingdom)\b/.test(q) &&
      !U.isBlank(e.classification) &&
      entryCountry(e, p)?.iso2 === 'GB'
    )
      return classFor(e, ctx, p);
    if (LONG_TEXT.includes(ctx.kind) && GRADE_AND_SCALE.test(U.normalize(ctx.asked || q)))
      return gradeOnScale(e, ctx, p);
    const ownSystem = OWN_SYSTEM.test(q) || OWN_SYSTEM.test(help);
    const scaled =
      NUMERIC_GPA.test(q) || A_NUMBER.test(help) || (/\b(gpa|grade point)\b/.test(help) && NUMERIC_GPA.test(help));
    const numeric = ctx.kind === 'number' || (scaled && !ownSystem);
    const gpaOnly = /\bgpa\b/.test(q) && !/\b(grades?|class|classification|results?)\b/.test(q) && !ownSystem;
    const markAsked = MARK_ASKED.test(q) || MARK_ASKED.test(help) || /%/.test(ctx.asked || '');
    const mark = U.isBlank(e.gpa) ? null : entryMark(e);
    if (mark != null) return markAsked || (!numeric && !gpaOnly) ? markVal(mark) : null;
    // "Average percentage" for a 3.8 or a 2:1: neither says what your mark was.
    if (markAsked && !ownSystem && !/\b(gpa|grade point|cgpa|grades?|class\w*|results?)\b/.test(q)) return null;
    if (!U.isBlank(e.gpa)) {
      const v = gpaVal(e.gpa);
      return numeric && v && v.kind === 'class' ? null : v;
    }
    // A plain box headed "GPA" takes the class as you write it, whichever of the two the profile has it under.
    return numeric || (gpaOnly && !LONG_TEXT.includes(ctx.kind)) ? null : classFor(e, ctx, p);
  }

  /**
   * "Expected/Achieved Degree Classification", "Predicted grade", "Degree result": your classification, else a class
   * written as your GPA ("2:1"), else the class a UK or Irish university gives your average mark ("68%" is a 2:1),
   * else the grade as it is (a free-text box on a UK form takes a US student's "3.8"). Predicted while the course is
   * still running, or when you wrote so ("2:1 (predicted)").
   */
  function classFor(e, ctx, p) {
    const own = !U.isBlank(e.classification) ? e.classification : degreeClassOf(e.gpa) ? e.gpa : markClass(e, p) || '';
    if (U.isBlank(own)) {
      if (U.isBlank(e.gpa)) return null;
      const mark = entryMark(e);
      return mark != null ? markVal(mark) : gpaVal(e.gpa);
    }
    const end = U.parseDate(e.endDate);
    const now = ctx.today || new Date();
    const studying = !!end && end.year * 12 + (end.month || 6) - 1 >= now.getFullYear() * 12 + now.getMonth();
    // "68% (predicted)" predicts the class it makes.
    return classVal(own, studying || EXPECTED_CLASS.test(U.normalize(own === e.classification ? own : e.gpa)));
  }

  // A list of classes' way out for a grade it hasn't got: "Other", "Non-UK degree", "Not applicable".
  const CLASS_ELSE = [
    'Other',
    'Other (please specify)',
    'Non-UK',
    'Non UK',
    'International',
    'Overseas',
    'Not applicable',
    'N/A',
  ];

  /**
   * Your grade in words, for the box after a list of classes that hadn't got it ("If you selected other, please provide
   * further details of your degree results"): "GPA 3.9/4.0", "68% average", "Distinction".
   */
  function gradeInWords(e, ctx, p) {
    const v = classFor(e, Object.assign({}, ctx, { kind: 'text' }), p);
    if (!v) return null;
    if (v.kind === 'number') return val(`GPA ${v.text}`, { canonical: null });
    if (v.kind === 'mark') return val(`${v.text} average`, { canonical: null });
    return val(v.text, { canonical: null });
  }

  // Capula's "What is your expected grade/GPA? Please provide the scale.", Squarepoint's "…your current Grade Point Average
  // (GPA), or equivalent, and the maximum GPA/equivalent on the grading scale used by your institution".
  const GRADE_AND_SCALE =
    /\b(grade|gpa|grade point average)\b.*\b(provide|include|state|specify|indicate|with|and|also) (the |its |your )?(\w+ )?(scale|grading system|(maximum|highest)( possible)? (gpa|grade|score))\b/;

  /** Your grade and what it is out of: "2:1 (predicted), UK degree classification", "3.8/4.0", "68%, out of 100%", or nothing. */
  function gradeOnScale(e, ctx, p) {
    const v = classFor(e, ctx, p);
    if (!v) return null;
    if (v.kind === 'class') return val(`${v.text}, UK degree classification`, { canonical: null });
    if (v.kind === 'mark') return val(`${v.text}, out of 100%`, { canonical: null });
    return /\d\s*\/\s*\d/.test(e.gpa) ? val(String(e.gpa).trim(), { canonical: null }) : null;
  }

  /**
   * "GPA Scale", "Please specify the grading scale used by your current school" [4.0 Scale / 5.0 Scale / UK Grading
   * System]: what your GPA is out of ("3.8/4.0"), or for a UK degree class the UK option of a list; never "2:1" itself.
   */
  function gpaScale(e, ctx, p) {
    // A mark: out of 100, as a percentage ("Percentage" before a UK university's "UK degree classification").
    if (entryMark(e) != null)
      return val('Percentage', {
        number: 100,
        candidates: ['Percentage', 'Percentage (%)', 'Percent', '%', 'Out of 100', '100'].concat(
          markClass(e, p) ? ['UK degree classification', 'UK grading system', 'UK'] : [],
        ),
      });
    const out = String(e.gpa || '').match(/\/\s*(\d+(?:\.\d+)?)\s*$/);
    if (out)
      return val(out[1], { kind: 'number', number: parseFloat(out[1]), candidates: [out[1], `${out[1]} scale`] });
    if ((U.isBlank(e.classification) && !degreeClassOf(e.gpa)) || !CHOICE.includes(ctx.kind)) return null;
    return val('UK degree classification', {
      candidates: [
        'UK degree classification',
        'UK grading system',
        'UK honours classification',
        'UK classification',
        'UK',
      ],
      // Point72's "What is the GPA scale at your institution?" [4.0 | 5.0 | Other].
      fallback: ['Other', 'Other (please specify)', 'Not applicable', 'N/A'],
    });
  }

  const CLASS_RANK = { first: 4, distinction: 4, upper: 3, merit: 3, lower: 2, third: 1, pass: 0 };
  // The classes a question names: "a First or 2:1" (never "first year" or "your first degree").
  const CLASS_NAMED = [
    ['upper', /\b2 (1|i)\b|\bupper second\b/],
    ['lower', /\b2 (2|ii)\b|\blower second\b/],
    [
      'first',
      /\bfirst class\b|\b(predicted|achieve|achieved|expect) (a )?(first|1st)\b(?! (year|degree|time))|\b(first|1st) or\b|\bor (a )?(first|1st)\b/,
    ],
    ['third', /\bthird class\b/],
  ];

  /**
   * "Do you have a 2:1 or above (or equivalent)?", "Have you achieved or are you on track for a First or 2:1?": yes when
   * your class (predicted or achieved; First > 2:1 > 2:2 > Third > Pass, a master's Distinction and Merit level with a
   * First and a 2:1) is at least the lowest one named. "Do you expect to graduate with honours?": yes for an honours
   * degree or class. Null without a class (a GPA is never converted).
   */
  function degreeAtLeast(p, ctx) {
    const q = ctx.question || '';
    const level = eduLevelOf(q);
    const list = p.education || [];
    const e = level ? entryOfLevel(list, level) : list[0];
    if (!e) return null;
    const own = classFor(e, ctx, p);
    const cls = own && own.cls;
    const named = CLASS_NAMED.filter(([, re]) => re.test(q)).map(([c]) => c);
    // Lincoln's "Is your cumulative undergraduate GPA at or above a 3.5?": from a GPA, never from a class.
    const bar = !named.length && /\bgpa\b/.test(q) && String(ctx.asked || '').match(/\b([1-4]\.\d+)\b/);
    if (bar) {
      const mine = gpaVal(e.gpa);
      return mine && mine.gpa && (!mine.scale || mine.scale === 4) ? val(mine.number >= +bar[1] ? 'Yes' : 'No') : null;
    }
    if (named.length) {
      if (!cls) return null;
      return val(CLASS_RANK[cls] >= Math.min(...named.map((c) => CLASS_RANK[c])) ? 'Yes' : 'No');
    }
    if (!/\bhonou?rs\b/.test(q)) return null;
    if (/\b(hons|honou?rs)\b/.test(U.normalize(e.degree)) || ['first', 'upper', 'lower', 'third'].includes(cls))
      return val('Yes');
    return cls === 'pass' ? val('No') : null;
  }

  // School grades, lowest first.
  const SCHOOL_GRADES = ['U', 'G', 'F', 'E', 'D', 'C', 'B', 'A', 'A*'];
  // Where Ofqual lines up England's GCSE grades 9–1 with the letters before them: the bottom of a 7 is the bottom of an A,
  // of a 4 the bottom of a C. The numbers between answer for no letter.
  const GCSE_ANCHORS = { A: 7, C: 4 };
  // The official UCAS Tariff for A-level grades (ucas.com › UCAS Tariff points).
  const UCAS_TARIFF = { 'A*': 56, A: 48, B: 40, C: 32, D: 24, E: 16 };
  const GRADE = '(a\\*|[a-g]|[1-9])(?![\\w*])';
  // The grades a question sets as the bar for several at once, as written ("A*AA" loses its stars once normalised):
  // "AAB or above", "a minimum of ABB".
  const GRADES_BAR =
    /\b((?:[a-e]\*?){2,5}) or (?:higher|above|better)\b|\b(?:at least|minimum(?: of)?) (?:grades? )?((?:[a-e]\*?){2,5})(?![\w*-]| ?-?levels?\b)/;
  // The subjects a question names among school results, and what counts for each ("at least one Science").
  const SCHOOL_SUBJECTS = [
    [/\bfurther math\w*/, /\bfurther math/],
    [/(?<!\bfurther )\bmath\w*/, /(?<!\bfurther )\bmath/],
    [/\benglish\b/, /\benglish\b/],
    [/(?<!\bcomputer )\bsciences?\b/, /\b(physics|chemistry|biology)\b|(?<!\bcomputer )\bscience\b/],
    ...['physics', 'chemistry', 'biology', 'statistics', 'economics'].map((w) => [new RegExp(`\\b${w}\\b`)]),
    [/\bcomput(er science|ing)\b/],
  ].map(([asked, counts]) => [asked, counts || asked]);
  const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  const RESULTS_COUNTED = new RegExp(
    `\\b(\\d{1,2}|${NUMBER_WORDS.join('|')}) (other |more |further |additional )?(?:\\w+ )?(i?gcses?|national 5s?|a levels?|(?:advanced )?highers)\\b`,
    'g',
  );

  /** Which school qualification a text names, GCSEs and National 5s apart, as AS levels and A-levels are. */
  const schoolQual = (text) =>
    /\bnational 5s?\b/.test(text)
      ? 'national5'
      : /\bas levels?\b/.test(text) && !/\ba ?levels?\b/.test(text)
        ? 'as'
        : qualsOf(text)[0] || '';

  /**
   * The results a school entry states, one each: { qual, subject, grade }. The grade beside its subject ("Mathematics
   * (9), English Language (7)", "Maths A*"), or the list of grades that goes with the list of subjects ("Maths, Physics"
   * and "AB"); "10 GCSEs at grades 9–6" is ten at a 6 or better, with no subject named.
   */
  function resultsOf(e) {
    const qual = schoolQual(U.normalize(e.degree));
    const parts = String(e.field || '')
      .split(/\s*[,;\n]\s*/)
      .filter(Boolean);
    const told = parts.map((t) => t.match(/^(.*\w)\)?[\s:(–—-]+(A\*|[A-GU]|[1-9])\)?$/i));
    if (told.length && told.every(Boolean))
      return told.map((m) => ({ qual, subject: m[1], grade: m[2].toUpperCase() }));
    const grades = gradeList(e.gpa);
    const subjects = U.isBlank(e.field) ? [] : subjectList(e.field);
    if (grades)
      return grades.map((grade, k) => ({ qual, subject: subjects.length === grades.length ? subjects[k] : '', grade }));
    const many = `${e.gpa || ''}`.match(
      /^(\d{1,2}) ?(?:x )?(?:i?gcses? )?(?:(?:all )?at )?(?:grades? )?(A\*|[A-G]|[1-9]) ?(?:-|–|—|to) ?(A\*|[A-G]|[1-9])$/i,
    );
    if (!many) return [];
    const [x, y] = [many[2].toUpperCase(), many[3].toUpperCase()];
    const lowest =
      SCHOOL_GRADES.includes(x) && SCHOOL_GRADES.indexOf(x) < SCHOOL_GRADES.indexOf(y) ? x : +x < +y ? x : y;
    return Array.from({ length: +many[1] }, () => ({ qual, subject: '', grade: lowest }));
  }

  /** A school entry's results as a box takes them: "Mathematics A*, Further Mathematics A*, Economics A". '' if untold. */
  function resultsText(e) {
    const rows = resultsOf(e);
    return rows.length && rows.every((r) => r.subject) ? rows.map((r) => `${r.subject} ${r.grade}`).join(', ') : '';
  }

  /**
   * The lowest grade a question takes, in each way of writing it: "grades 9-4 (A*-C)", "Grade 5 (C) or above", "a grade
   * A", "C/4 or higher" -> { number, letter }; null without one.
   */
  function gradeBar(asked) {
    const t = String(asked || '').toLowerCase();
    const bar = { number: 0, letter: '' };
    const put = (g) => {
      if (!g) return;
      const up = g.toUpperCase();
      if (/\d/.test(g)) bar.number = bar.number ? Math.min(bar.number, +g) : +g;
      else if (!bar.letter || SCHOOL_GRADES.indexOf(up) < SCHOOL_GRADES.indexOf(bar.letter)) bar.letter = up;
    };
    const ways = [
      `(?<![\\w*])(?:a\\*|[a-d]|[5-9]) ?(?:-|–|—|to) ?${GRADE}`,
      `\\bgrades? ${GRADE}(?: ?[(/] ?${GRADE})?(?! ?(?:-|–|—|to) ?[\\da-g])`,
      `(?<![\\w*])${GRADE}(?: ?[(/] ?${GRADE}\\)?)? (?:or|and) (?:above|higher|better)`,
      `\\b(?:at least|minimum(?: of)?) (?:an? )?${GRADE}(?! ?(?:gcses?|a-?levels?|national|ucas|\\(|-))`,
    ];
    for (const way of ways) for (const m of t.matchAll(new RegExp(way, 'g'))) m.slice(1).forEach(put);
    return bar.number || bar.letter ? bar : null;
  }

  /** Does a grade reach the bar? Null where numbers and letters don't settle it (a 5 against a B). */
  function reaches(grade, bar) {
    if (!bar) return true;
    const rank = (g) => SCHOOL_GRADES.indexOf(g);
    if (/\d/.test(grade)) {
      if (bar.number) return +grade >= bar.number;
      const at = GCSE_ANCHORS[bar.letter];
      if (at) return +grade >= at;
      const [above, below] = [+grade >= 7 && bar.letter !== 'A*', +grade < 4 && rank(bar.letter) > rank('C')];
      return above || (+grade >= 4 && rank(bar.letter) < rank('C')) ? true : below ? false : null;
    }
    if (bar.letter) return rank(grade) >= rank(bar.letter);
    const [enough, short] = [
      Object.entries(GCSE_ANCHORS).some(([letter, n]) => rank(grade) >= rank(letter) && n >= bar.number),
      rank(grade) < rank('C') && bar.number >= 4,
    ];
    return enough ? true : short ? false : null;
  }

  const both = (a, b) => (a === false || b === false ? false : a && b ? true : null);

  /**
   * A yes/no question about school results, from the ones your profile states: Menzies' "Have you achieved at least 5
   * GCSEs, grades 9-4 (A*-C)?" and "…at least 2 A-Levels (A*-C) and one other A-Level or equivalent?", Armstrong Watson's
   * "…a minimum of 7 GCSEs or 6 National 5s at Grade 5 (C) or above including Maths, English, and at least one Science?"
   * and "…a minimum of 96 UCAS points…", Acturis's "…a grade A at Maths A-Level (or Further Maths or Statistics)",
   * Isio's "…an Maths A-Level grade B or higher", "AAB or above at A-level". Null wherever they don't settle it: a list
   * may leave some out, so fewer than the question wants is never a No.
   */
  function schoolResultsAsked(p, ctx) {
    const answer = schoolBar(p, ctx);
    // "…on track for a 2:1 and have AAB at A-level": the degree's class as well.
    const cls = CLASS_NAMED.some(([, re]) => re.test(ctx.question || '')) ? degreeAtLeast(p, ctx) : undefined;
    const met = cls === undefined ? answer : both(answer, cls && cls.canonical === 'yes' ? true : cls ? false : null);
    return met == null ? null : val(met ? 'Yes' : 'No');
  }

  /** …true, false or null. */
  function schoolBar(p, ctx) {
    const q = ctx.question || '';
    const asked = String(ctx.asked || '');
    const now = ctx.today || new Date();
    // "Have you achieved…" is about results you have: not the ones you are still waiting for.
    const waiting = (e) => {
      const end = U.parseDate(e.endDate);
      return !!end && end.year * 12 + (end.month || 6) - 1 > now.getFullYear() * 12 + now.getMonth();
    };
    const entries = schoolEntries(p).filter((e) => /\b(predict|expect|on track)/.test(q) || !waiting(e));
    const held = entries.flatMap(resultsOf);
    const points = q.match(/\b(\d{2,3}) (?:or more )?(?:ucas )?(?:tariff )?points?\b/);
    if (points && /\bucas\b/.test(q)) {
      const most = /\b(across|from|in|best|top) (a |your )?(maximum (of )?|up to )?(3|three)\b/.test(q) ? 3 : 99;
      return ucasPoints(held, most) >= +points[1] ? true : null;
    }
    const quals = [
      ...new Set(
        (q.match(/\bi?gcses?\b|\bnational 5s?\b|\ba levels?\b|\b(advanced )?highers\b|\bbtecs?\b|\bib\b/g) || []).map(
          schoolQual,
        ),
      ),
    ];
    const mine = held.filter((r) => quals.includes(r.qual));
    if (!mine.length) return null;
    const several = asked.toLowerCase().match(GRADES_BAR);
    if (several) {
      const letters = (several[1] || several[2]).toUpperCase().match(/[A-E]\*?/g);
      const rank = (g) => SCHOOL_GRADES.indexOf(g);
      if (mine.some((r) => /\d/.test(r.grade)) || namedSubjects(q).length) return null;
      const best = mine.map((r) => rank(r.grade)).sort((a, b) => b - a);
      const bars = letters.map(rank).sort((a, b) => b - a);
      return best.length >= bars.length && bars.every((r, i) => best[i] >= r);
    }
    const bar = gradeBar(asked);
    const good = (r) => reaches(r.grade, bar);
    const subjects = namedSubjects(q).map(([, counts]) => {
      const rows = mine.filter((r) => counts.test(U.normalize(r.subject)));
      return rows.some((r) => good(r)) ? true : rows.length && rows.every((r) => good(r) === false) ? false : null;
    });
    const counts = [...q.matchAll(RESULTS_COUNTED)].map((m) => ({
      n: NUMBER_WORDS.indexOf(m[1]) + 1 || +m[1],
      other: !!m[2],
      qual: schoolQual(m[3]),
    }));
    if (counts.length) {
      // "7 GCSEs or 6 National 5s": either; "2 A-Levels (A*-C) and one other A-Level": three, two of them at the grade.
      const met = [...new Set(counts.map((c) => c.qual))].some((qual) => {
        const rows = mine.filter((r) => r.qual === qual);
        const sum = (list) => list.reduce((n, c) => n + c.n, 0);
        const wanted = counts.filter((c) => c.qual === qual);
        return rows.length >= sum(wanted) && rows.filter((r) => good(r)).length >= sum(wanted.filter((c) => !c.other));
      });
      return met && subjects.every((s) => s) ? true : null;
    }
    if (subjects.length) {
      if (subjectsEither(q)) {
        const known = subjects.filter((s) => s != null);
        return known.includes(true) ? true : known.length ? false : null;
      }
      return subjects.reduce(both, true);
    }
    // "…a subject that isn't among these at grade B": which one it is, the profile can't tell.
    if (!bar || subjectsNamed(q).length || /\bsubjects?\b/.test(q)) return null;
    return mine.some((r) => good(r)) ? true : mine.every((r) => good(r) === false) ? false : null;
  }

  const namedSubjects = (q) => SCHOOL_SUBJECTS.filter(([re]) => re.test(q));
  /** "…at Maths A-Level (or Further Maths or Statistics)": any one of the subjects will do. */
  function subjectsEither(q) {
    const at = namedSubjects(q)
      .map(([re]) => q.search(re))
      .sort((a, b) => a - b);
    return at.length > 1 && /\bor\b/.test(q.slice(at[0], at[at.length - 1]));
  }

  /** UCAS Tariff points for the A-level grades you state, your best `most` of them. */
  function ucasPoints(rows, most = 99) {
    return rows
      .filter((r) => r.qual === 'alevel')
      .map((r) => UCAS_TARIFF[r.grade] || 0)
      .sort((a, b) => b - a)
      .slice(0, most)
      .reduce((sum, n) => sum + n, 0);
  }

  // PKF Smith Cooper's GCSE bands, "5 x 5s and above" … "5 x 9s and above", and its A-levels', "2 x A and above" …
  const RESULTS_BAND =
    /^(\d{1,2}) ?(?:x|at|gcses? at)? ?(?:grades? )?([1-9]|[a-g]\*?)( ?s)? (?:and|or) (?:above|higher|better)$/i;

  /** …or the highest band of a list that yours reach. */
  function schoolResults(p, ctx) {
    const bands = (ctx.options || []).map((o) => [
      o.text,
      String(o.text || '')
        .trim()
        .match(RESULTS_BAND),
    ]);
    if (!bands.some(([, m]) => m)) return schoolResultsAsked(p, ctx);
    const quals = qualsOf(ctx.question || '');
    const held = schoolEntries(p).flatMap(resultsOf);
    const mine = held.filter((r) => quals.includes(r.qual));
    const met = bands.filter(
      ([, m]) => m && mine.filter((r) => reaches(r.grade, gradeBar(`grade ${m[2]}`))).length >= +m[1],
    );
    // The best grade among them, then the most: "2 x A and above" over "2 x C and above" for A*A*A.
    const rank = (g) => (/\d/.test(g) ? +g : SCHOOL_GRADES.indexOf(g.toUpperCase()));
    const top = met.sort(([, a], [, b]) => rank(b[2]) - rank(a[2]) || +b[1] - +a[1])[0];
    return top ? val(top[0], { canonical: null }) : null;
  }

  /**
   * Menzies' "Please list subjects and grades", which names no qualification: each school entry's ("A-levels: Mathematics
   * A*, …" and "GCSEs: Mathematics 9, …"), never the degree's class. Of the qualification it names, or the question
   * before did (`ctx.about`), only those: nothing for GCSEs your profile hasn't got. Said by name where it could be about
   * another question's (`ctx.unsure`): two such questions in a row, then two of these boxes.
   */
  function schoolGrades(p, ctx) {
    const named = qualsOf(ctx?.question || '');
    const asked = named.length ? named : qualsOf(ctx?.about || '');
    const lines = schoolEntries(p)
      .filter((e) => !asked.length || qualsOf(U.normalize(e.degree)).some((q) => asked.includes(q)))
      .map((e) => [e.degree, resultsText(e)])
      .filter(([, text]) => text);
    if (!lines.length) return null;
    if (asked.length && lines.length === 1 && !ctx?.unsure) return val(lines[0][1], { canonical: null });
    const text = lines.length > 1 ? lines.map((l) => l.join(': ')).join('\n') : lines[0].join(': ');
    return val(text, { canonical: null });
  }

  // Degree subjects and the other names lists give them ("Computing Science" is "Computer Science", "Maths"
  // "Mathematics", "LLB" "Law"): [names, STEM?]. The usual name comes first.
  // prettier-ignore
  const SUBJECTS = [
    [['Computer Science', 'Computing Science', 'Computer Sciences', 'Computing', 'Comp Sci', 'CompSci', 'CS',
      'Computer Studies', 'Informatics'], true],
    [['Software Engineering', 'Software Development'], true],
    [['Computer Engineering', 'Computer Systems Engineering', 'Electrical/Computer Engineering'], true],
    [['Electrical Engineering', 'Electrical and Electronic Engineering', 'Electronic Engineering',
      'Electronic and Electrical Engineering', 'EEE', 'Electronics'], true],
    [['Mechanical Engineering', 'MechEng'], true],
    [['Aerospace Engineering', 'Aeronautical Engineering', 'Aeronautical & Aerospace Engineering',
      'Aerospace and Aeronautical Engineering'], true],
    [['Engineering', 'General Engineering', 'Engineering (various disciplines)'], true],
    [['Mathematics', 'Maths', 'Math', 'Mathematical Sciences', 'Mathematical Science'], true],
    [['Statistics', 'Stats', 'Statistical Science'], true],
    [['Data Science', 'Data Sciences'], true],
    [['Physics', 'Physical Science'], true],
    [['Chemistry', 'Chemical Sciences'], true],
    [['Biology', 'Biological Sciences', 'Biosciences', 'Life Sciences'], true],
    [['Natural Sciences', 'Natural Science', 'NatSci', 'Nat Sci'], true],
    [['Economics', 'Econ', 'Economic Sciences', 'Economics & Econometrics'], false],
    [['Philosophy, Politics and Economics', 'PPE', 'Politics, Philosophy and Economics'], false],
    [['Business', 'Business Administration', 'Business Management', 'Business Studies', 'Management',
      'Business & Management Studies', 'Business and Management'], false],
    [['Finance', 'Banking and Finance', 'Financial Management'], false],
    [['Accounting', 'Accountancy', 'Accounting and Finance'], false],
    [['Law', 'LLB', 'Laws', 'Legal Studies', 'Jurisprudence'], false],
    [['Politics', 'Political Science', 'Government'], false],
    [['Modern Languages', 'Languages', 'Modern Foreign Languages'], false],
  ].map(([names, stem]) => ({ names, stem, keys: names.map(U.normalize) }));

  /**
   * A degree subject: its other names too ("Computing Science" also tries "Computer Science"), for each subject it
   * names, in the order it names them ("Mathematics and Computer Science").
   */
  /** The subjects a text names: "…the following disciplines: Computer Science or Computer Engineering". */
  function subjectsNamed(text) {
    const t = ' ' + U.normalize(text) + ' ';
    return SUBJECTS.filter((row) => row.keys.some((k) => t.includes(' ' + k + ' ')));
  }

  /** Does a list name subjects ("Economics", "Non-Economics degree"), two of its options or more? */
  const listsSubjects = (options) => (options || []).filter((o) => subjectsNamed(o.text || '').length).length > 1;

  /**
   * Appian's "Are you currently pursuing a Major in one of the following disciplines: Computer Science or Computer
   * Engineering": Yes when your subject is one of them, else No.
   */
  function subjectIn(p, ctx) {
    const e = (p.education || [])[0];
    const named = subjectsNamed(ctx.question || '');
    if (!e || U.isBlank(e.field) || !named.length) return null;
    // Instacart's "Are you currently enrolled in a PhD program in Computer Science, Economics…?" is No for a BSc: a level
    // above any you list. One below it (the bachelor's of someone who lists their MSc) your profile leaves out.
    const rank = (level) => ['highschool', 'bachelor', 'master', 'doctorate'].indexOf(level);
    const levels = levelsOf(ctx.question || '').map(rank);
    const held = (p.education || []).flatMap(entryLevels).map(rank);
    if (levels.length && held.length && Math.min(...levels) > Math.max(...held)) return val('No');
    const mine = subjectVal(e.field).candidates.map(U.normalize);
    if (named.some((row) => row.names.some((n) => mine.includes(U.normalize(n))))) return val('Yes');
    // Aluna's "…in Finance, Accounting or similar?": whether Economics is similar is yours to say. So is Man Group's "…a
    // quantitative subject (e.g. Mathematics, Statistics…)?" for a subject it doesn't name.
    // Winthrop's "…a degree in a relevant Engineering or Construction discipline?" names what it means.
    const q = (ctx.question || '').replace(
      /\b(a|any) relevant (?=(\w+ ){1,3}(or \w+ )?(discipline|subject|field|degree)\b)/,
      'a ',
    );
    return /\b(or )?(similar|related|equivalent|relevant)\b|\b(e g|eg|such as|for example|including)\b/.test(q)
      ? null
      : val('No');
  }

  function subjectVal(text) {
    const v = val(text);
    if (!v) return v;
    const t = ' ' + U.normalize(v.text) + ' ';
    const hits = [];
    for (const row of SUBJECTS) {
      const at = row.keys.map((k) => t.indexOf(' ' + k + ' ')).filter((i) => i >= 0);
      if (at.length) hits.push([Math.min(...at), row]);
    }
    hits.sort((a, b) => a[0] - b[0]);
    const stem = hits.some(([, row]) => row.stem);
    // A subject the list doesn't have: its "Other" (SpaceX's "Other (Non-Technical)" for Economics).
    const other = stem ? ['Other (Technical)', 'Other (STEM)'] : ['Other (Non-Technical)', 'Other (Non-STEM)'];
    return Object.assign(v, {
      kind: 'subject',
      candidates: [...new Set([v.text, ...hits.flatMap(([, row]) => row.names)])],
      stem,
      fallback: [...other, 'Other', 'Other (please specify)'],
    });
  }

  // Compare courses by month. For entries with years only, assume a September start and June finish.
  function entryPeriod(e, today, startMonth, endMonth) {
    const now = today || new Date();
    const nowM = now.getFullYear() * 12 + now.getMonth();
    const month = (d, typical) => (d ? d.year * 12 + (d.month || typical) - 1 : null);
    const start = month(U.parseDate(e.startDate), startMonth);
    const end = month(U.parseDate(e.endDate), endMonth);
    return { start, end, nowM, active: start != null && start <= nowM && end != null && end >= nowM };
  }
  const studyPeriod = (entry, today) => entryPeriod(entry, today, 9, 6);
  // Employment dates do not follow academic terms. An unspecified month cannot prove a job has ended during this year.
  const jobPeriod = (entry, today) => entryPeriod(entry, today, 12, 12);

  function degreeCourses(p, ctx) {
    return (p.education || [])
      .filter((entry) => entryLevels(entry).some((level) => ['bachelor', 'master', 'doctorate'].includes(level)))
      .map((entry) => ({ entry, ...studyPeriod(entry, ctx.today) }));
  }

  function activeCourse(p, ctx) {
    const courses = degreeCourses(p, ctx).filter((c) => c.active);
    return courses.length === 1 ? courses[0].entry : null;
  }

  // A degree name or a university's reputation cannot establish its accreditation.
  const AT_THE_TIME =
    /\b(at the time of|at the start of|during|throughout|when) (the|this|your) (internship|placement|program(me)?|scheme)\b/;

  /** The month a job's title says it starts: "Summer 2027 Internship" is June's, "August 2027 …" August's. */
  function termStart(title) {
    const t = U.normalize(title || '');
    const season = t.match(
      /\b(spring|summer|fall|autumn|winter) (20\d\d)\b|\b(20\d\d) (spring|summer|fall|autumn|winter)\b/,
    );
    if (season)
      return {
        year: +(season[2] || season[3]),
        month: { spring: 1, summer: 6, fall: 9, autumn: 9, winter: 12 }[season[1] || season[4]],
      };
    const month = t.match(new RegExp(`\\b(${P.MONTH_RE}) (20\\d\\d)\\b`));
    return month ? U.parseDate(month[0]) : null;
  }

  /**
   * Cirrus Logic's "Will you be enrolled in a university at the time of this internship?": whether a course of yours runs
   * past the month you would start. Nothing when it ends that very month, when you gave no start date, or when another
   * degree may follow it.
   */
  function enrolledThen(p, ctx) {
    const start = termStart(ctx.pageTitle) || U.parseDate(p.job?.startDate);
    if (!start?.month) return null;
    const at = start.year * 12 + start.month - 1;
    const courses = degreeCourses(p, ctx).filter((c) => c.end != null);
    if (courses.some((c) => c.end > at && (c.start == null || c.start <= at))) return val('Yes');
    return courses.length && p.job?.furtherEducation === 'No' && courses.every((c) => c.end < at) ? val('No') : null;
  }

  function degreeEnrolment(p, ctx) {
    // Catawiki's "Are you currently enrolled in a Dutch university?": yours is where it is.
    const q = ctx.question || '';
    const place =
      q.match(/\b(?:university|college) (?:based |located )?in (?:the )?((?:\w+ ?){1,3})/) ||
      q.match(/\b(?:in|at) (?:an? |the )?((?:\w+ ){1,2})(?:university|college)\b/);
    const [asked, ...more] = place ? JTF.geo.nationalitiesNamed(place[1]) : [];
    if (asked && !more.length) {
      const course = activeCourse(p, ctx);
      const mine = course && entryCountry(course, p);
      if (!mine?.iso2) return null;
      if (mine.iso2 !== asked) return val('No');
    }
    if (/^will you (still )?be (enrol|a (full ?time )?student)/.test(q) && AT_THE_TIME.test(q))
      return enrolledThen(p, ctx);
    // SpaceX's "Please select your enrollment status" [I will be enrolled in a bachelor's degree program by the start of
    // employment | …]: then, not now.
    if (
      optionTexts(ctx).some((t) =>
        /\bwill be enrol\w*\b.*\b(start|time) of (the )?(employment|internship|program\w*)\b/.test(t),
      )
    )
      return enrolledThen(p, ctx);
    if (!/\bundergraduate or graduate (degree )?program(me)?$/.test(ctx.question || ''))
      return enrolment(p, ctx.today, ctx.question);
    const course = activeCourse(p, ctx);
    if (!course) return null;
    if (!/\baccredited\b/.test(ctx.question)) return val('Yes');
    const accredited = accreditedCourse(course, p);
    return accredited ? val(accredited) : null;
  }

  /**
   * Is a course an accredited one: 'Yes' or 'No' as the profile says, 'Yes' at a university in the UK or Ireland, where
   * only a recognised body gives degrees (Hasbro's "…enrolled in an accredited undergraduate or graduate degree program?"
   * for UCL), else ''.
   */
  const accreditedCourse = (e, p) =>
    ['Yes', 'No'].includes(e.accredited) ? e.accredited : /^(GB|IE)$/.test(universityIn(e, p) || '') ? 'Yes' : '';

  // One question asks for enrolment, course, school and the expected graduation month all together.
  function enrolmentSummary(p, ctx) {
    const e = activeCourse(p, ctx);
    const end = e && U.parseDate(e.endDate);
    if (!e?.school || !end?.month || (/\baccredited\b/.test(ctx.question) && accreditedCourse(e, p) !== 'Yes'))
      return null;
    const program = [e.degree, e.field].filter(Boolean).join(' in ');
    const month = U.monthName(end.month).replace(/^./, (c) => c.toUpperCase());
    return val(`Yes. ${program} at ${e.school}, expected graduation in ${month} ${end.year}.`, { canonical: null });
  }

  // A joint location question requires the current course and home to agree. A list without your region has its "Other"
  // (Optiver's [Europe (EU) | Other] for London, which isn't in the EU).
  function studyRegion(p, ctx) {
    const e = activeCourse(p, ctx);
    const country = e && entryCountry(e, p);
    // Optiver's "Where are you currently studying? Please select a region below." asks nothing of where you live.
    if (country) country.fallback = ['Other', 'Rest of the world', 'International', 'Outside the US'];
    if (!/\b(situated|living|based) and studying\b/.test(ctx.question || '')) return country || null;
    const home = JTF.geo.findCountry(p.address?.country);
    return home && country?.iso2 === home[0] ? country : null;
  }

  /**
   * The months ([first, last], counted from year 0) an internship runs: those of the summer its title or the question
   * names ("Summer 2027"), three from the date you can start when that is the year it names or it names none, else
   * anywhere in the year it names. Null for "Internship 2026/2027", or with nothing to go by.
   */
  function internshipMonths(p, ctx) {
    const said = `${ctx.question || ''} ${U.normalize(ctx.pageTitle || '')}`;
    const years = [...new Set(said.match(/\b20\d\d\b/g))].map(Number);
    const start = U.parseDate(p.job?.startDate);
    if (years.length > 1) return null;
    if (start?.month && (!years.length || years[0] === start.year)) {
      const from = start.year * 12 + start.month - 1;
      return [from, from + 2];
    }
    return years.length ? [years[0] * 12 + (/\bsummer\b/.test(said) ? 5 : 0), years[0] * 12 + 11] : null;
  }

  /**
   * "Will you return to the programme after the internship?" (Cloudflare, Hasbro), from the dates: No when your degree ends
   * before it or during it, Yes when it ends well after (a term or more), else yours to say. A degree after this one,
   * listed or only considered, makes the No yours too.
   */
  function returnToStudy(p, ctx) {
    const e = activeCourse(p, ctx);
    const end = e && U.parseDate(e.endDate);
    const months = internshipMonths(p, ctx);
    if (!end?.month || !months) return null;
    const last = end.year * 12 + end.month - 1;
    if (last >= months[1] + 4) return val('Yes');
    const more =
      degreeCourses(p, ctx).some((c) => c.start > c.nowM) || /^(Consider|Commit)/.test(p.job?.furtherEducation);
    return last <= (months[1] - months[0] > 2 ? months[0] : months[1]) && !more ? val('No') : null;
  }

  function furtherEducation(p) {
    const plan = p.job?.furtherEducation;
    const text = {
      No: 'No',
      Considering: 'I am considering further education after my current program',
      Committed: 'I have committed to another degree after my current program',
    }[plan];
    return text
      ? val(text, { candidates: [text, plan, plan === 'No' ? 'No' : 'Yes'], canonical: null, avoid: /.*/ })
      : null;
  }

  // SAT totals can occur twice in one list, once on each scale. Never match just their shared digits,
  // or treat missing marks as evidence that the applicant did not take the exam.
  function testScore(exam) {
    return {
      label: `${exam} score`,
      get(p, ctx) {
        const raw = String(p.job?.[exam.toLowerCase() + 'Score'] || '').trim();
        if (!raw) return null;
        if (U.normalize(raw) === 'did not take') {
          if (ctx.kind === 'number') return null;
          return val('Did not take', {
            candidates: ['Did not take', 'Did not take/Do not recall', 'Not taken'],
            canonical: null,
            avoid: /.*/,
          });
        }
        const score = raw.match(/^(\d{1,4})(?:\s*(?:\/|out of)\s*(\d+))?$/i);
        if (!score) return null;
        const n = +score[1];
        const scale = +score[2] || (exam === 'SAT' ? 1600 : 36);
        const asked = (ctx.question || '').match(/out of (\d+)$/);
        if (asked && +asked[1] !== scale) return null;
        if (
          exam === 'SAT'
            ? ![1600, 2400].includes(scale) || n % 10 || n < scale / 4 || n > scale
            : scale !== 36 || n < 1 || n > 36
        )
          return null;
        // A bare total is safe as an option caption, never as the hidden value of a different scale.
        const candidates = [`${n} out of ${scale}`, `${n}/${scale}`];
        return val(String(n), { candidates, named: new RegExp(`^${n}$`), canonical: null, avoid: /.*/ });
      },
    };
  }

  function studyStatus(p, ctx) {
    const courses = degreeCourses(p, ctx);
    const status = courses.some((x) => x.active)
      ? /^i am currently undertaking higher education( i e university)?$/
      : courses.length && courses.every((x) => x.end != null && x.end < x.nowM)
        ? /^i have graduated from higher education$/
        : null;
    const option = status && (ctx.options || []).find((o) => !o.disabled && status.test(U.normalize(o.text)));
    return option ? val(option.text, { canonical: null }) : null;
  }

  /** Year of study from the active course, plus the words lists use for it ("Final year", "Junior"). */
  function studyYear(p, today) {
    const list = (p.education || []).map((e) => ({ degree: e.degree, ...studyPeriod(e, today) }));
    const e = list.find((x) => x.active) || list[0];
    if (!e || e.start == null || e.end == null || e.nowM < e.start) return null;
    if (e.nowM > e.end)
      return val('Graduated', { candidates: ['Graduated', 'I have graduated', 'Already graduated', 'Alumni'] });
    const total = Math.max(1, Math.round((e.end - e.start) / 12));
    const year = Math.min(total, Math.floor((e.nowM - e.start) / 12) + 1);
    const n = `${year}${SUFFIX(year)}`;
    const word = ORDINALS[year - 1] || n;
    const extra = [];
    const deg = JTF.matcher ? JTF.matcher.degreeGroup(U.normalize(e.degree)) : null;
    if (deg === 'master' || deg === 'doctorate') extra.push('Graduate', 'Postgraduate');
    if (year === total) extra.push('Final year', 'Final', 'Senior');
    else if (year === total - 1) extra.push('Penultimate year', 'Penultimate');
    if (year === 1) extra.push('Freshman');
    else if (year === 2 && year !== total) extra.push('Sophomore');
    else if (year === 3 && year !== total) extra.push('Junior');
    return val(`${n} year`, {
      candidates: [`${n} year`, `Year ${year}`, `${word} year`, ...extra, n, String(year)],
      year,
      total,
      degree: e.degree,
    });
  }

  // "Are you a final year student?", "Are you in your penultimate year?": yes or no from your year of study.
  const YEAR_ASKED =
    /^(are|is) you\b.*?\b(first|second|third|fourth|fifth|final|penultimate|pre ?final|1st|2nd|3rd|4th|5th) year\b|^are you (currently )?(a )?(freshman|sophomore|junior|senior)( or (a )?(freshman|sophomore|junior|senior))?( student| in an? undergraduate (program(me)?|degree))$/;

  // Plural's "Are you currently in your penultimate or last year of university, or have you already graduated?", Burford's
  // "…in at least the penultimate year of your university degree (i.e., your second-to-last year or later)?", CFC's "I
  // confirm I am a 2nd year university student eligible for a year in industry 2027–2028".
  const YEARS_ASKED =
    /^are you (currently )?in (at least )?(your |the )?(\w+ or )?\w+ year\b(?=.*\b(at least|or later|graduated|\w+ or \w+ year)\b)|^i confirm (that )?i am (currently )?(a |in my )?\w+ year\b/;
  const YEAR_WORDS = [
    ['first', '1st'],
    ['second', '2nd'],
    ['third', '3rd'],
    ['fourth', '4th'],
    ['fifth', '5th'],
  ];

  /** …Yes, No, or null for what your year alone doesn't settle ("eligible for a year in industry"). */
  function yearsAnswer(p, ctx) {
    const y = studyYear(p, ctx.today);
    if (!y) return null;
    const q = ctx.question.replace(/\b(i e|e g)\b.*?(?=\bor have\b|$)/, '');
    const later = /\bat least\b|\bor later\b/.test(ctx.question);
    if (!y.year) return val(later || /\bgraduated\b/.test(q) ? 'Yes' : 'No');
    const said = q.slice(0, q.lastIndexOf(' year'));
    const years = [
      ...YEAR_WORDS.flatMap((words, k) => (words.some((w) => said.includes(w)) ? [k + 1] : [])),
      ...(/\b(final|last)\b/.test(said) ? [y.total] : []),
      ...(/\b(penultimate|pre ?final)\b/.test(said) ? [y.total - 1] : []),
    ];
    if (!years.length) return null;
    const met = later ? y.year >= Math.min(...years) : years.includes(y.year);
    return !met ? val('No') : /\beligible\b/.test(q) ? null : val('Yes');
  }

  function yearAnswer(p, ctx) {
    const m = (ctx.question || '').match(YEAR_ASKED);
    const y = studyYear(p, ctx.today);
    if (!y) return null;
    // Base Power's “Freshman or Sophomore” refers to a current undergraduate, not a first-year master's.
    if (!m[2]) {
      if (!y.degree || !entryLevels(y).length) return null;
      const names = ctx.question.match(/\b(freshman|sophomore|junior|senior)\b/g);
      const eligible = entryLevels(y).includes('bachelor') && y.candidates.some((c) => names.includes(U.normalize(c)));
      return val(eligible ? 'Yes' : 'No');
    }
    // Maven asks two alternatives. The year of study and the course length must both match the same one.
    const alternatives = [...ctx.question.matchAll(/\b(\d)(?:st|nd|rd|th) year of (?:a |your )?(\d) year\b/g)];
    if (alternatives.length) {
      if (alternatives.length > 1 && !/\bor\b/.test(ctx.question)) return null;
      return val(alternatives.some(([, year, total]) => y.year === +year && y.total === +total) ? 'Yes' : 'No');
    }
    const want = m[2].replace(/^pre ?final$/, 'penultimate');
    return val(y.candidates.some((c) => [want, want + ' year'].includes(U.normalize(c))) ? 'Yes' : 'No');
  }

  /**
   * "Please select your enrollment status" / "Are you currently enrolled?": yes, at the level of the course you
   * are on (an education entry that hasn't ended), else no. Null without dated education.
   */
  function enrolment(p, today, question) {
    const dated = (p.education || [])
      .map((entry) => ({ entry, ...studyPeriod(entry, today) }))
      .filter((e) => e.end != null);
    if (!dated.length) return null;
    const ongoing = dated.filter((e) => e.end >= e.nowM);
    // Prefer an active course to a future offer. A future start alone cannot confirm current enrolment.
    const current = (ongoing.find((e) => e.active) || ongoing.find((e) => e.start == null))?.entry;
    if (!current && ongoing.length) return null;
    if (!current)
      return val('No', {
        candidates: ['No', 'Not currently enrolled', 'Not enrolled', 'Graduated', 'None of the above'],
      });
    // "Are you currently an undergraduate student?": yes at that level only (an MEng counts as both).
    const asked = question && /^(are|were|is) you\b/.test(question) ? levelsOf(question) : [];
    const held = asked.length && JTF.matcher ? entryLevels(current) : [];
    const wordsOf = (level) =>
      ({
        // Accenture's "Are you currently studying for an undergraduate degree or equivalent?" [Degree / Degree
        // Equivalent].
        bachelor: ['Enrolled in a bachelor', 'Bachelor', 'Undergraduate', 'Degree'],
        master: ['Enrolled in a graduate', 'Graduate', 'Master', 'Postgraduate'],
        doctorate: ['Enrolled in a graduate', 'Doctorate', 'PhD', 'Graduate'],
        highschool: ['High school'],
      })[level] || [];
    if (held.length) {
      const at = asked.find((l) => held.includes(l));
      return at ? val('Yes', { candidates: ['Yes', ...wordsOf(at)] }) : val('No');
    }
    const words = wordsOf(JTF.matcher ? JTF.matcher.degreeGroup(U.normalize(current.degree)) : null);
    // The level first: it decides between "enrolled in a bachelor's…" and "enrolled in a graduate…".
    return val('Yes', { candidates: [...words, 'Yes', 'Currently enrolled', 'Enrolled'] });
  }

  /**
   * Has one education entry finished: Yes ("Received", "Completed") once its end date has passed, No ("In Progress",
   * "Expected") while it runs, never "Not Received" (a degree that was not awarded). Null without an end date.
   */
  function entryGraduated(e, today) {
    const end = e ? U.parseDate(e.endDate) : null;
    if (!end) return null;
    const now = today || new Date();
    if (end.year * 12 + (end.month || 6) - 1 >= now.getFullYear() * 12 + now.getMonth())
      return val('In progress', {
        canonical: null,
        candidates: ['In progress', 'Pending', ...STUDYING],
      });
    return val('Yes', { candidates: ['Received', ...FINISHED] });
  }

  // "Highest Education Obtained", "…qualification you hold": what you have finished. "…currently pursuing" is not.
  const HELD = /\b(obtained|held|hold|completed|attained|achieved|awarded|earned|gained)\b/;
  const UNDER_WAY =
    /\b(pursuing|studying|current(ly)?|expected|will be|working towards|in progress|upon graduation|when you graduate)\b|\bonce you\b.*\bgraduat/;
  const SOME_COLLEGE =
    /\bsome (college|university|uni)\b|\bcurrently (studying|enrolled|pursuing)\b|\b(in progress|ongoing|working towards|studying towards)\b/;

  /**
   * Your highest education: your degree, or while it is still under way and the question asks what you hold or
   * obtained (BambooHR's "Highest Education Obtained", Menzies' "…qualification you hold"), "Some College" where the
   * list has it, else your finished school qualification (A-levels).
   */
  function highestLevel(p, ctx) {
    const list = p.education || [];
    if (!list.length) return null;
    const q = (ctx && ctx.question) || '';
    const enrolled = enrolment(p, ctx && ctx.today);
    const group = (t) => JTF.matcher.degreeGroup(U.normalize(t));
    const options = (ctx && ctx.options) || [];
    if (enrolled && enrolled.canonical === 'yes') {
      // Battery's "Highest Degree Earned" [… | Bachelor of Science Degree (Currently Pursuing) | …]: yours, on its way.
      const now = options.filter(
        (o) =>
          /\((currently |in )?(pursuing|studying|progress|enrolled)\)/i.test(o.text) &&
          group(o.text) === group(list[0].degree),
      );
      if (now.length) {
        const i = JTF.matcher.matchOption(now, degreeVal(list[0].degree));
        if (i >= 0) return val(now[i].text, { canonical: null });
      }
    }
    // Markel's "Highest level of qualification" [A-Levels / Scottish Highers | … | Bachelors Degree | …] on a form for
    // school leavers: the one you have.
    const held =
      HELD.test(q) || (/\bqualification\b/.test(q) && options.filter((o) => group(o.text) === 'highschool').length > 1);
    if (!held || UNDER_WAY.test(q) || !enrolled || enrolled.canonical !== 'yes')
      return degreeVal(list[0].degree, underWay(list[0], ctx && ctx.today));
    const school = list.find((e) => group(e.degree) === 'highschool');
    return Object.assign(degreeVal((school || list[0]).degree), { named: SOME_COLLEGE });
  }

  /** Are the studies of an entry still going on? true, false, or null without a date of their end. */
  function underWay(e, today) {
    const { end, nowM } = studyPeriod(e, today);
    return end == null ? null : end >= nowM;
  }

  /**
   * A degree or school qualification; school ones are "Other" on a list of degrees (Squarepoint's "Bachelor | … | Other").
   * `going`: whether you are still studying for it (underWay()).
   */
  function degreeVal(text, going) {
    const v = val(text, { kind: 'degree', ...(going == null ? {} : { underWay: going }) });
    if (v && JTF.matcher.degreeGroup(U.normalize(v.text)) === 'highschool') v.fallback = ['Other'];
    return v;
  }

  // A role in a student society, never a job with an employer: "Treasurer" of the "UCL Economics & Finance Society".
  const SOCIETY = /(?<!\b(building|friendly|law|royal) )\bsociet(y|ies)\b|\bclubs?\b|\bstudents? (union|association)\b/;
  const SOCIETY_ROLE =
    /\b(president|treasurer|secretary|chair\w*|captain|member|committee|officer|editor|head|director|rep(resentative)?|organi[sz]er|co ?ordinator|lead(er)?|founder)\b/;
  const inSociety = (e) => SOCIETY.test(U.normalize(e.company)) && SOCIETY_ROLE.test(U.normalize(e.title));
  // "Current or most recent employer", "Who is your current or previous employer?".
  const EMPLOYER_ASKED = /\bemployers?\b|\bemployed\b/;
  // Five Rings' "…the employer or organization of your most recent working experience." with "This can include experiences with
  // extracurricular or academic organizations." under it: a society counts.
  const SOCIETIES_COUNT =
    /\b(includ(e|es|ing)|count)\b.{0,60}\b(extra ?curricular|societ(y|ies)|clubs?|volunt\w+|student (groups?|organi[sz]ations?))\b/;

  /**
   * The job you have, else your latest. Asked for an employer (`ctx.employed`: this form does somewhere, so its box for
   * the title is that job's too), the latest job that has one: never a student society you run.
   */
  function currentJob(p, ctx = {}) {
    const all = p.experience || [];
    const work = ctx.employed || EMPLOYER_ASKED.test(ctx.question || '');
    const list = work && !P.societiesCount(ctx.help) ? all.filter((e) => !inSociety(e)) : all;
    return list.find((e) => e.current) || list[0] || null;
  }

  /**
   * Workable's "Headline" under your name: "BSc Economics student at University College London" while you study, else the
   * job you have.
   */
  function headline(p, ctx) {
    const e = (p.education || [])[0];
    if (e && !U.isBlank(e.school) && studyPeriod(e, ctx.today).active)
      return val(`${[e.degree, e.field].filter((t) => !U.isBlank(t)).join(' ')} student at ${e.school}`.trim());
    const j = (p.experience || []).find((x) => x.current && !inSociety(x));
    return j && !U.isBlank(j.title) ? val([j.title, j.company].filter((t) => !U.isBlank(t)).join(' at ')) : null;
  }

  // "Undergraduate GPA", "GPA (Graduate)", "Name of secondary school": the entry at that level of study.
  const LEVEL_WORDS = [
    [
      'highschool',
      /\b(high school|(?<!\bpost )secondary( school)?|sixth form|a levels?|gcses?|academy school|abitur|baccalaureat|matura|leaving cert\w*|school graduation|school leaving|highers|international baccalaureate|ib diploma|btecs?)\b/,
    ],
    ['bachelor', /\b(undergrad\w*|bachelor\w*|bsc)\b/],
    // "Graduate studies" / "graduate transcript" is postgraduate (US usage); "undergraduate" never matches here.
    [
      'master',
      /\b(master\w*|msc|mba|post ?grad\w*|graduate (academic )?(degree|school|program|programme|gpa|studies|study|student|level|transcripts?|records?|coursework))\b|\b(gpa|transcripts?) graduate\b/,
    ],
    ['doctorate', /\b(doctora\w*|ph ?d|dphil)\b/],
  ];

  /** Every level of study a question names: "academic transcripts (undergraduate and postgraduate)" names two. */
  function levelsOf(question) {
    // Examples don't count: "…graduate? This includes … studies e.g. a Masters".
    const q = String(question || '').replace(/\b(e g|eg|i e|such as|for example|including|includes|include)\b.*$/, '');
    return LEVEL_WORDS.filter(([, re]) => re.test(q)).map(([level]) => level);
  }

  // School qualifications that are not one another: GCSE grades are not A-level grades, nor Highers IB points.
  const SCHOOL_QUALS = [
    ['gcse', /\b(i ?)?gcses?\b|\bo levels?\b|\bnational 5s?\b|\bjunior cert\w*/],
    ['alevel', /\ba ?levels?\b|\bas levels?\b|\bpre ?u\b/],
    ['highers', /\b(advanced )?highers\b/],
    ['ib', /\bib\b|\binternational baccalaureate\b/],
    ['btec', /\bbtecs?\b/],
    ['leaving', /\bleaving cert\w*/],
    ['abitur', /\babitur\b/],
  ];
  const qualsOf = (text) => SCHOOL_QUALS.filter(([, re]) => re.test(text)).map(([q]) => q);

  /**
   * Is a school entry's qualification the one a question asks about? "Scottish Highers grades" for Advanced Highers,
   * "What A Level grades (or International Equivalent)…" for any; "Maths GCSE grade" never for A-levels.
   */
  function sameQualification(question, degree) {
    const asked = qualsOf(question);
    const held = qualsOf(U.normalize(degree));
    return !asked.length || !held.length || /\bequivalent\b/.test(question) || asked.some((q) => held.includes(q));
  }

  /** Which qualification a school entry is, its school qualifications ("A-Levels" -> ['alevel']). */
  const heldQuals = (p) => (p.education || []).flatMap((e) => qualsOf(U.normalize(e.degree)));
  const schoolEntries = (p) =>
    (p.education || []).filter((e) => JTF.matcher.degreeGroup(U.normalize(e.degree)) === 'highschool');

  /**
   * "Did you complete UK A-levels?": Yes when a school entry is that qualification, No when your school entries are
   * another one (Advanced Highers), nothing when the profile has no school entry.
   */
  function qualificationHeld(p, ctx) {
    const asked = qualsOf(ctx.question || '');
    if (!asked.length) return null;
    if (heldQuals(p).some((q) => asked.includes(q))) return val('Yes');
    return schoolEntries(p).length ? val('No') : null;
  }

  /**
   * "If you didn't complete UK A-levels, please provide your equivalent high school qualification and results":
   * nothing when you did; else your school entry as you would write it ("Advanced Highers in Mathematics, Physics –
   * AAA").
   */
  function equivalentQualification(p, ctx) {
    const asked = qualsOf(ctx.question || '');
    if (!asked.length || heldQuals(p).some((q) => asked.includes(q))) return null;
    const e = schoolEntries(p)[0];
    if (!e) return null;
    const what = [e.degree, e.field].filter((t) => !U.isBlank(t)).join(' in ');
    return val([what, e.gpa].filter((t) => !U.isBlank(t)).join(' – '));
  }

  /**
   * The position a question asks for in a list of subjects or grades: "A-Level Subject 2", "A-Level Grade 2", "2nd
   * subject", "Second A-level grade" are 1. -1 for none ("A-level grades", "GCSE Maths grade (9-1)").
   */
  function positionAsked(q) {
    const m =
      q.match(/\b(?:subject|grade|result)s? (?:no |number )?([1-9])\b(?! \d)/) ||
      q.match(/\b([1-9])(?:st|nd|rd|th)? (?:a level |gcse |higher )?(?:subject|grade|result)\b/);
    if (m) return +m[1] - 1;
    const w = q.match(
      /\b(first|second|third|fourth|fifth|sixth) (?:a level |gcse |higher )?(?:subject|grade|result)\b/,
    );
    return w ? ORDINALS.indexOf(w[1]) : -1;
  }

  /** "Mathematics, Further Mathematics and Economics" -> the three subjects; one subject stays one. */
  function subjectList(text) {
    const parts = String(text || '')
      .split(/\s*[,;]\s*/)
      .filter(Boolean);
    if (parts.length > 1 && / and /.test(parts[parts.length - 1])) parts.push(...parts.pop().split(/\s+and\s+/));
    return parts;
  }

  /** "A*A*A", "A* A* A", "AAB", "D*D*D": one grade each; null for anything else ("38/45", "2:1", "3.8"). */
  function gradeList(text) {
    const t = String(text || '').trim();
    const parts = /[\s,;/]/.test(t) ? t.split(/[\s,;/]+/).filter(Boolean) : t.match(/[A-GU]\*{0,2}/gi) || [];
    const each = parts.length > 1 && parts.every((g) => /^([A-GU]\*{0,2}|[1-9])$/i.test(g));
    return each && parts.join('').length === t.replace(/[\s,;/]+/g, '').length
      ? parts.map((g) => g.toUpperCase())
      : null;
  }

  /** The one level of study a question names, or null (none, or several). */
  function eduLevelOf(question) {
    const hits = levelsOf(question);
    return hits.length === 1 ? hits[0] : null;
  }

  /**
   * The levels of study an education entry covers: a BSc (or a Scottish MA (Hons)) is 'bachelor', an integrated
   * master's (MEng, MSci…) both 'bachelor' and 'master'.
   */
  function entryLevels(e) {
    const d = U.normalize(e.degree);
    if (JTF.matcher.isIntegratedMasters(d)) return ['bachelor', 'master'];
    const level = JTF.matcher.degreeGroup(d);
    return level ? [level] : [];
  }

  /**
   * "Country of School", "Country of Employer": from the entry's location, else the country you live in when the
   * entry is in your town ("Glasgow", or "University of Glasgow" with no location, for someone living in Glasgow).
   * Anything else is left: most students live where they study, but not all, and a wrong country is worse than none.
   */
  function entryCountry(e, p) {
    const row = placeCountry(e.location);
    if (row) return countryVal(row[2]);
    const city = U.normalize(p.address.city);
    const words = ' ' + U.normalize(U.isBlank(e.location) ? e.school || e.company : e.location) + ' ';
    const home = JTF.geo.findCountry(p.address.country);
    if (city && words.includes(' ' + city + ' ') && home) return countryVal(p.address.country);
    // A town of the country you live in, on its own ("Aberdeen" for someone in Inverness): that country. A city abroad on its
    // own ("Paris") is not worked out.
    if (home && !U.isBlank(e.location) && JTF.geo.placesIn(e.location).some((pl) => pl.country === home[0]))
      return countryVal(p.address.country);
    return null;
  }

  /**
   * "Are you currently or have you ever attended university?", Capgemini's "Are you currently studying for, or have you
   * completed, a postgraduate qualification other than a masters degree?": Yes with an entry at that level (a degree
   * for "university"), else No.
   */
  function levelAttended(p, ctx) {
    const q = ctx.question || '';
    const list = p.education || [];
    if (!list.length) return null;
    // D. E. Shaw's "Do you have any formal education experience?".
    if (/\bformal education\b/.test(q)) return val('Yes');
    // Armstrong Watson's "Are you currently part-way through a Level 7 qualification?": England's levels, a master's 7.
    const level = q.match(/\blevel ([678])\b/);
    if (level) {
      const is = { 6: 'bachelor', 7: 'master', 8: 'doctorate' }[level[1]];
      const now = list.filter((e) => studyPeriod(e, ctx.today).active);
      return val(now.some((e) => entryLevels(e).includes(is)) ? 'Yes' : 'No');
    }
    let asked = levelsOf(q);
    // "…other than a masters degree": a doctorate or another postgraduate qualification.
    if (/\bother than (a |an )?(masters?|msc|ma)\b/.test(q)) asked = ['doctorate'];
    if (!asked.length) asked = ['bachelor', 'master', 'doctorate'];
    // "…an undergraduate degree, or higher (e.g. Masters, PhD)": every degree above it counts too.
    const degrees = ['bachelor', 'master', 'doctorate'];
    const lowest = Math.min(...asked.map((l) => degrees.indexOf(l)).filter((n) => n >= 0));
    if (/\bor (higher|above)\b/.test(q) && lowest < degrees.length)
      asked = [...new Set([...asked, ...degrees.slice(lowest)])];
    // Accenture's "Do you currently have or are you working towards a postgraduate qualification?": an integrated
    // master's (MEng, MSci) is an undergraduate degree, though a master's when asked about one.
    const postgrad = /\bpost ?grad/.test(q);
    const levels = (e) =>
      postgrad && JTF.matcher.isIntegratedMasters(U.normalize(e.degree)) ? ['bachelor'] : entryLevels(e);
    const held = [...new Set(list.flatMap(levels).filter((l) => asked.includes(l)))];
    if (!held.length) return val('No');
    // A list of the qualifications instead of a Yes (Lloyds' "Post Graduate Qualification?": "Master's Degree |
    // Doctoral Degree (including PhD/DPhil) | … | No"): the highest you hold, by its name.
    const NAMES = {
      doctorate: ['Doctoral Degree', 'Doctorate', 'PhD'],
      master: ['Master’s Degree', 'Masters', 'Master'],
    };
    const named = ['doctorate', 'master'].filter((l) => held.includes(l)).flatMap((l) => NAMES[l]);
    return val('Yes', { candidates: ['Yes', ...named] });
  }

  /**
   * The postgraduate study a list words by level and state ("Masters degree - in progress"): your master's or doctorate
   * (never an integrated master's, an undergraduate degree), as its dates say; "N/A" with none.
   */
  function postgraduate(p, ctx) {
    const options = (ctx.options || []).map((o) => ({ text: o.text, n: U.normalize(o.text || '') }));
    const level = (e) => (JTF.matcher.isIntegratedMasters(U.normalize(e.degree)) ? '' : entryLevels(e)[0]);
    const e = (p.education || []).find((x) => /^(master|doctorate)$/.test(level(x)));
    if (!(p.education || []).length) return null;
    const none = options.find((o) => /^(n a|none|no|not applicable)\b/.test(o.n));
    if (!e) return none ? val(none.text, { canonical: null }) : null;
    const { active, end, nowM } = studyPeriod(e, ctx.today);
    const state = active ? /\b(in progress|current|ongoing|studying)\b/ : end != null && end < nowM && /\bcomplete/;
    const named = level(e) === 'master' ? /\bmaster|\bm ?sc\b/ : /\bph ?d\b|\bdoctora/;
    const found = state && options.find((o) => named.test(o.n) && state.test(o.n));
    return found ? val(found.text, { canonical: null }) : null;
  }

  /**
   * Aurora's "Are you currently studying or have you completed your most recent degree in the UK?": from where your
   * latest entry is. Nothing when its place isn't in the profile.
   */
  function studiedIn(p, ctx) {
    const named = [...new Set(JTF.geo.placesNamed(ctx.question || '').map((pl) => pl.country))];
    // Marshall Wace's “Are you currently studying in the USA?” specifically asks about a current course.
    const entries = /^are you (currently )?studying in\b/.test(ctx.question || '')
      ? (p.education || []).filter((e) => studyPeriod(e, ctx.today).active)
      : (p.education || []).slice(0, 1);
    const here = entries.length === 1 && entryCountry(entries[0], p);
    if (named.length !== 1 || !here || !here.iso2) return null;
    return val(here.iso2 === named[0] ? 'Yes' : 'No');
  }

  /**
   * Your education entry at a level of study: a degree of that level, else for a bachelor's an integrated master's
   * (Accenture's "Please select your bachelor's degree results…" for an MEng, an undergraduate degree in the UK).
   */
  function entryOfLevel(list, level) {
    const same = list.find((x) => JTF.matcher.degreeGroup(U.normalize(x.degree)) === level);
    return same || (level === 'bachelor' ? list.find((x) => entryLevels(x).includes(level)) : null) || null;
  }

  /** The entry a question is about: the one at the level of study it names ("Undergraduate GPA"), else entry `index`. */
  function entryAt(p, list, ctx) {
    const level = list === 'education' ? eduLevelOf(ctx.question) : null;
    // "Please provide GCSE results": the GCSEs', not the A-levels' above them.
    const quals = level === 'highschool' ? qualsOf(ctx.question || '') : [];
    const same =
      quals.length && schoolEntries(p).find((e) => qualsOf(U.normalize(e.degree)).some((q) => quals.includes(q)));
    if (level) return { e: same || entryOfLevel(p.education || [], level) || null, level };
    const items = p[list] || [];
    if (list === 'education' && !ctx.entry && /\b(current|currently|most recent|latest)\b/.test(ctx.question || '')) {
      const eligible = items.filter((ed) => {
        const { start, nowM } = studyPeriod(ed, ctx.today);
        return start == null || start <= nowM;
      });
      const universities = eligible.filter(
        (ed) => !JTF.matcher || JTF.matcher.degreeGroup(U.normalize(ed.degree || '')) !== 'highschool',
      );
      const active = universities.find((ed) => studyPeriod(ed, ctx.today).active);
      return { e: active || universities[0] || eligible[0] || null, level };
    }
    const e = items[ctx.index || 0];
    return { e: e || null, level };
  }

  // An entry's own facts, empty for a level of study you have no entry at.
  const LEVEL_ENTRY_TYPES = new Set([
    'edu.school',
    'edu.degree',
    'edu.field',
    'edu.completed',
    'edu.classification',
    'edu.gpa',
    'edu.start',
    'edu.end',
    'edu.location',
  ]);

  // What a list says of a degree you are still on: D. E. Shaw's "Now Attending/Enrolled", never its "Incomplete".
  const STUDYING = [
    ...[
      'No',
      'Predicted',
      'Expected',
      'In progress',
      'Ongoing',
      'Still studying',
      'Currently studying',
      'Now attending',
    ],
    ...['Attending', 'Enrolled', 'Currently enrolled'],
  ];
  const FINISHED = ['Yes', 'Completed', 'Achieved', 'Obtained', 'Graduated', 'Awarded', 'Actual', 'Confirmed', 'Final'];

  // Questions about your grades: answered from your profile, or left for you.
  const GRADE_TYPES = new Set(['edu.gpa', 'edu.classification', 'edu.gpaScale', 'edu.classAtLeast']);

  /**
   * Does your profile hold the grade a grade question is about (a GPA or class for that entry; for school grades, of
   * the qualification asked)? Then the rules answer it or leave it empty on purpose (a GPA box that wants a number,
   * for a UK class), and the AI never converts one grade into another.
   */
  function gradeHeld(type, p, ctx) {
    if (type === 'edu.satScore' || type === 'edu.actScore') return !U.isBlank(p?.job?.[type.slice(4)]);
    if (!GRADE_TYPES.has(type) || !p) return false;
    const { e, level } = entryAt(p, 'education', ctx || {});
    if (!e || (U.isBlank(e.gpa) && U.isBlank(e.classification))) return false;
    return level !== 'highschool' || sameQualification((ctx && ctx.question) || '', e.degree);
  }

  /**
   * Does the profile answer a box with nothing, on purpose? "A-Level Subject 4" for three A-levels, "A-Level Grade 1"
   * for Advanced Highers; "If you didn't complete UK A-levels, … your equivalent" for someone who did. Not missing
   * from the profile, nor the AI's to answer.
   */
  function leftEmpty(type, p, ctx) {
    const q = (ctx && ctx.question) || '';
    // A letter too long for its box is there, and is never cut off in a sentence to fit.
    if (type === 'coverLetter') return !U.isBlank(p.coverLetter);
    if (type === 'edu.equivalent') return qualsOf(q).some((x) => heldQuals(p).includes(x));
    // Menzies' "Please list subjects and grades" under its GCSE question, for a profile that gives none: asked on its own
    // the AI would list the A-levels.
    if (type === 'edu.resultsList') return qualsOf(ctx?.about || '').length > 0;
    // A school name cannot establish accreditation and a model cannot make plans for the applicant.
    if (type === 'edu.returnToStudy' || type === 'edu.furtherEducation') return true;
    // DV Trading's "If applicable, which US state do you reside in?" for someone in London: never the AI's to pick one.
    if (type === 'address.state' && (P.US_STATE_ASKED.test(q) || P.usStates(ctx || {}))) {
      const home = JTF.geo.findCountry(p.address && p.address.country);
      return !!home && home[0] !== 'US';
    }
    if ((type === 'edu.enrolled' || type === 'edu.enrolmentSummary') && /\baccredited\b/.test(q)) return true;
    // One nationality and a list of countries for another: nothing to pick.
    // A right to work in the US without being a citizen (FT Partners' list of visas): which one isn't in the profile.
    if (
      /^(personal\.dualNationality|job\.(statusHeld|visaConditions))$/.test(type) &&
      !U.isBlank(p.personal && p.personal.nationality)
    )
      return true;
    // None of their dates fits yours, or it isn't clear that it does: never the AI's "January intake" (Menzies).
    if (/^job\.(intake|internshipDates)$/.test(type)) return !U.isBlank(p.job && p.job.startDate);
    // Which of their jobs you want, where the page's own title doesn't say (Ensis' "Careers"): the AI said "Yes."
    if (type === 'job.applyingFor') return true;
    // Ashton Fire's "…your second choice office location" when its list has one of yours, and Cirrus Logic's job in two
    // towns, neither of them yours: the AI said London again.
    if (type === 'job.locations' && (P.rankAsked(q) > 0 || P.jobTowns(ctx).length > 1))
      return !U.isBlank(p.job && p.job.locations);
    // No notice to give, and a list or a question that has it mean you could start today.
    if (type === 'job.noticePeriod') return P.noticeMisleads(p, ctx);
    // Squarepoint's "When will you be available to start a permanent, full-time graduate role?" on an internship's form:
    // the AI wrote an essay where a date goes. (Cloudflare's list, "Immediately after the internship ends", it can read.)
    if (type === 'job.fullTimeStart')
      return !CHOICE.includes(ctx?.kind) && !U.isBlank(p.job && p.job.startDate) && !P.resolve(type, p, ctx);
    // "Do you know anybody who works for SMBC?" of someone with no relatives there.
    if (type === 'compliance.relatives') return P.KNOWS_ANYONE.test(q) && !U.isBlank(p.compliance?.relatives);
    // An application the log has here that may or may not be what is asked ("Have you interviewed with us before?").
    if (type === 'compliance.previouslyApplied') return !!ctx?.appliedHere?.length && P.appliedUnsure(ctx);
    // An office in a town nobody can place from yours, one of two (Cirrus Logic's "Edinburgh, Scotland; Newbury, England").
    if (type === 'location.commute') return !U.isBlank(p.address && p.address.city);
    // Another name you go by, for a box that asks for one; an address the box won't take (SMBC's ".edu").
    if (type === 'name.preferred' && P.NAME_OTHER_THAN.test(q)) return true;
    if (type === 'email.school' || (type === 'email' && /\b(edu|ac uk)\b/.test(q)))
      return !U.isBlank(p.contact && p.contact.schoolEmail);
    // Akuna's "If you heard about Akuna through an Akuna employee, please list their name" when you didn't.
    if (type === 'job.referrer' && /^(if\b|referred by\b|who referred you\b)/.test(q) && P.referred(p, ctx) === false)
      return true;
    if (type === 'job.over18' && /^if you (are|re) (under|below|not)\b/.test(q))
      return !U.isBlank(p.job && p.job.over18);
    // A job in London and New York, for someone who may work in one of them: no one answer, and yours to say for which.
    if (/^job\.(authorized|sponsorship)$/.test(type)) return !!P.placesDiffer(p, ctx || {});
    // "-" for where you heard of the job leaves it for you.
    if (type === 'job.referralSource') return /^\s*[-–—]+\s*$/.test(p.job.referralSource || '');
    // Akuna's "If you have upcoming deadlines, please indicate which company…" when you have none.
    if (type === 'job.otherOffers' || type === 'job.nonCompete') return P.nothingToList(p.job[type.slice(4)], ctx);
    // DRW's "…visa status and expiration if applicable." of someone with no visa; which of the visas for your nationality.
    if (type === 'job.visaDetails') return P.noVisaToGive(p, ctx || {});
    if (type === 'job.treatyVisa') return !U.isBlank(p.personal && p.personal.nationality);
    // A test you give no score for, a plan to pass your driving test: never the AI's to guess.
    if (type === 'edu.testScores' || type === 'name.legalIfDifferent') return true;
    if (type === 'job.drivingLicence' && !U.isBlank(p.job && p.job.drivingLicence)) return true;
    // Cambridge Consultants' "Would you be willing to obtain security clearance and support some of our defence & security
    // projects?": being able to get one says nothing of wanting that work.
    if (type === 'job.clearanceEligible' && P.DEFENCE_WORK.test(q)) return true;
    // Northern Ireland's community background is yours to give, wherever you are applying.
    if (type === 'eeo.community') return true;
    // Never substitute the primary email or guess facts and preferences the applicant hasn't given.
    if (
      /^(email\.alternate|job\.(languageMonths|strongestLanguage|interviewLanguage|departments|employmentType|placementType|nightsWeekends|tradingInternship|relatedExperience))$/.test(
        type,
      )
    )
      return true;
    // Delivery instructions / order notes are optional: leave blank without flagging missing when unset.
    if (type === 'address.deliveryInstructions') return true;
    // A block of the form's education or job entries past those your profile lists (the second and third that iCIMS
    // read from a CV of one degree and a school): yours to check, never filled in by the AI.
    const entries =
      ctx && ctx.entry ? (/^edu\./.test(type) ? 'education' : /^exp\./.test(type) ? 'experience' : '') : '';
    if (entries && (p[entries] || []).length && (ctx.index || 0) >= p[entries].length) return true;
    // A job you still have ends nowhere: its "To" is no gap in your profile (Workday's goes once "I currently work here"
    // is ticked, after the page was read).
    const job =
      (type === 'exp.end' || type === 'exp.reasonForLeaving') && (p.experience || [])[(ctx && ctx.index) || 0];
    if (job && job.current) return true;
    // So is a language entry past the languages you list (one Workday read from your CV).
    const languages = ctx && ctx.entry && /^lang\./.test(type) ? P.languageEntries(p) : [];
    const past = languages.length && (ctx.index || 0) >= languages.length;
    if (past && !(ctx.language && languages.some((e) => P.sameLanguage(e.name, ctx.language)))) return true;
    // Capgemini's "What is your postgraduate degree?" when you have none: nothing to give, nothing missing.
    if (/^edu\./.test(type) && LEVEL_ENTRY_TYPES.has(type)) {
      const { e, level } = entryAt(p, 'education', ctx || {});
      if (level && !e) return true;
    }
    // A grade you hold that the box can't take (a 2:1 in a number box): never converted, nor missing.
    if (gradeHeld(type, p, ctx) && !P.resolve(type, p, ctx)) return true;
    if (!['edu.field', 'edu.gpa', 'edu.classification'].includes(type)) return false;
    const { e, level } = entryAt(p, 'education', ctx || {});
    if (!e) return false;
    if (level === 'highschool' && !sameQualification(q, e.degree)) return true;
    const nth = type === 'edu.classification' ? -1 : positionAsked(q);
    const list =
      nth < 0 ? null : type === 'edu.gpa' ? gradeList(e.gpa) : U.isBlank(e.field) ? null : subjectList(e.field);
    return !!list && nth >= list.length;
  }

  /**
   * Why a box leftEmpty() leaves is yours, where there is something particular to say (background.js LEFT_WHY puts the
   * code into words): 'places' for a job in countries your answer differs between, 'edu' for an address that must end
   * so, 'legal' for another name you go by. '' for the usual reasons.
   */
  function leftWhy(type, p, ctx) {
    if (type === 'email.school' || type === 'email') return 'edu';
    if (type === 'job.intake') return 'dates';
    if (type === 'job.locations') return 'nomatch';
    if (type === 'job.noticePeriod') return 'start';
    if (type === 'job.fullTimeStart') return 'after';
    if (type === 'compliance.previouslyApplied') return P.appliedDoubt(ctx || {});
    if (type.startsWith('compliance.')) return 'people';
    if (type === 'job.clearanceEligible') return 'defence';
    if (type === 'location.commute') return 'commute';
    if (type === 'job.applyingFor') return 'role';
    if (type === 'name.preferred') return 'legal';
    if (type === 'coverLetter') return 'long';
    return /^job\.(authorized|sponsorship)$/.test(type) && P.placesDiffer(p, ctx || {}) ? 'places' : '';
  }

  /**
   * An entry's end date for a form's "To" box: a stint that starts and ends in the same month (a spring week, an
   * insight day: "03/2026" to "03/2026") ends the month after, since forms turn down a "To" that isn't after "From".
   */
  function endAfterStart(e) {
    const start = U.parseDate(e.startDate);
    const end = U.parseDate(e.endDate);
    if (!start || !end || !start.month || end.day || start.year !== end.year || start.month !== end.month)
      return e.endDate;
    const next = start.year * 12 + start.month; // the month after, counted from January of year 0
    return `${Math.floor(next / 12)}-${U.pad2((next % 12) + 1)}`;
  }

  const DEGREE_TITLE = /\b(exact|full) (degree )?(title|name)\b|\bdegree (title|name)\b|\btitle of (your )?degree\b/;

  /**
   * "Please state your higher educational qualifications, including (current) grade and starting and (expected)
   * graduating date" (DN Capital): one line per degree (school entries too when the question isn't about higher
   * education), "BSc Economics, University College London, September 2024 – June 2027 (expected), predicted 2:1".
   */
  function qualificationsSummary(p, ctx) {
    const q = ctx.question || '';
    const higher =
      /\b(higher|university|degree|tertiary|undergraduate|post ?graduate)\b/.test(q) &&
      !/\b(school|college|sixth form|a levels?|gcses?)\b/.test(q);
    const now = ctx.today || new Date();
    const when = (raw) => {
      const d = U.parseDate(raw);
      const month = d && d.month ? U.monthName(d.month) : '';
      return d ? [month.charAt(0).toUpperCase() + month.slice(1), d.year].filter(Boolean).join(' ') : '';
    };
    const lines = (p.education || [])
      .filter((e) => !U.isBlank(e.school) || !U.isBlank(e.degree))
      .filter((e) => !higher || JTF.matcher.degreeGroup(U.normalize(e.degree)) !== 'highschool')
      .map((e) => {
        const end = U.parseDate(e.endDate);
        const ongoing = !!end && end.year * 12 + (end.month || 6) - 1 >= now.getFullYear() * 12 + now.getMonth();
        // "BSc Economics"; "A-Levels (Mathematics, Further Mathematics, Economics)".
        const field = U.isBlank(e.field) ? '' : /,/.test(e.field) ? `(${e.field})` : e.field;
        const title = [e.degree, field].filter((t) => !U.isBlank(t)).join(' ');
        const dates = [when(e.startDate), when(e.endDate)].filter(Boolean).join(' – ');
        // An average mark with the class it makes, if any: "predicted 2:1 (68% average)", "68% average" (an average
        // so far predicts no mark).
        const mark = U.isBlank(e.classification) ? entryMark(e) : null;
        const made = mark != null ? markClass(e, p) : null;
        const grade = !U.isBlank(e.classification)
          ? e.classification
          : mark == null
            ? e.gpa
            : made
              ? `${made} (${mark}% average)`
              : `${mark}% average`;
        const predicts = ongoing && !/predict|expect/i.test(grade) && (mark == null || made);
        const graded = U.isBlank(grade) ? '' : predicts ? `predicted ${grade}` : grade;
        return [title, e.school, dates && (ongoing ? `${dates} (expected)` : dates), graded].filter(Boolean).join(', ');
      });
    return lines.length ? val(lines.join('\n')) : null;
  }

  const ASKS_EACH_RESULT =
    /\b(subjects?|details)\b|\b(gcses?|a levels?|as levels?|(advanced )?highers|national 5s?)( s)? (and|with) (your |the |their )?(grades?|results?)\b/;
  const SUBJECT_AND_GRADE = /\bsubjects?\b.{0,20}\b(and|with)\b.{0,20}\b(grades?|results?|marks?)\b/;

  const UNIVERSITY = ['College / University', 'University', 'College or University', 'College', '4-Year College'];
  const SCHOOL_KINDS = {
    highschool: ['High School', 'Secondary School', 'Sixth Form', 'Secondary', 'School'],
    bachelor: [...UNIVERSITY, 'Undergraduate', 'Higher Education'],
    master: ['Graduate School', 'Postgraduate', ...UNIVERSITY, 'Higher Education'],
    doctorate: ['Graduate School', 'Postgraduate', ...UNIVERSITY, 'Higher Education'],
  };

  /** What kind of school an entry's is, by its qualification: "College / University" for a BSc, "High School" for A-levels. */
  function schoolTypeOf(e) {
    const kinds = SCHOOL_KINDS[JTF.matcher.degreeGroup(U.normalize(e.degree || ''))];
    return kinds ? val(kinds[0], { candidates: kinds, canonical: null }) : null;
  }

  function entry(label, list, key, kind) {
    return {
      label,
      list,
      key,
      group: list === 'education' ? 'edu' : 'exp',
      get(p, ctx) {
        const i = ctx.index || 0;
        if (list === 'experience' && !ctx.jobContext) {
          if (i !== 0) return null;
          if (key === 'company') {
            if (ctx.sectionScope === 'billing') return val(P.billingResolve(p, 'organization'));
            if (ctx.checkoutContext || ctx.sectionScope === 'shipping') return val(p.address && p.address.organization);
            const cur = currentJob(p);
            if (ctx.accountContext) return val((p.personal && p.personal.organization) || (cur && cur.company));
            if (ctx.questionnaireContext)
              return val(
                (p.personal && p.personal.organization) ||
                  (cur && cur.company) ||
                  (p.address && p.address.organization),
              );
            // General address form ("First name", "Company (optional)", "Address", "City"): never leak employer.
            if (ctx.hasAddressFields)
              return val((p.address && p.address.organization) || (p.personal && p.personal.organization));
            return val(
              (p.personal && p.personal.organization) || (cur && cur.company) || (p.address && p.address.organization),
            );
          }
          if (
            key === 'title' &&
            !ctx.checkoutContext &&
            ctx.sectionScope !== 'shipping' &&
            ctx.sectionScope !== 'billing'
          ) {
            const cur = currentJob(p);
            return cur ? val(cur.title) : null;
          }
          return null;
        }
        const { e, level } = entryAt(p, list, ctx);
        // No studies at the level asked: "…graduate (Master) GPA? Please indicate N/A if you do not have one.", and
        // Eastdil's required "Postgraduate University (if applicable)" for someone with no postgraduate degree.
        if (!e) return level ? otherwiseVal(ctx) || notApplicable(ctx) : null;
        // Never substitute the applicant's phone for the employer's or explain leaving a current job.
        if (list === 'experience' && (key === 'employerPhone' || key === 'reasonForLeaving')) {
          if (!ctx.entry || !e.company || (key === 'reasonForLeaving' && e.current)) return null;
          return val(e[key]);
        }
        if (
          level === 'highschool' &&
          ['gpa', 'class', 'subject'].includes(kind) &&
          !sameQualification(ctx.question, e.degree)
        )
          return null;
        if (kind === 'date') {
          // D.A. Davidson's required "Employment End Date (MM/YYYY)" of a job you still have, in a text box: "Present".
          if (key === 'endDate' && e.current)
            return list === 'experience' && ctx.required && ctx.kind === 'text' && !ctx.part ? val('Present') : null;
          // D.A. Davidson asks for “Present” in place of a future end date, explicitly for an ongoing course.
          if (
            list === 'education' &&
            key === 'endDate' &&
            LONG_TEXT.includes(ctx.kind) &&
            /\bpresent if (still |currently )?(enrol+ed|studying)\b/.test(ctx.question || '') &&
            studyPeriod(e, ctx.today).active
          )
            return val('Present');
          // Capgemini's "If you selected predicted Status, which month will you complete this degree qualification?"
          // [N/A | January…]: N/A once it's finished.
          if (
            key === 'endDate' &&
            /^if you (selected|chose|answered|said) (predicted|expected)\b/.test(ctx.question || '')
          ) {
            const end = U.parseDate(e.endDate);
            const now = ctx.today || new Date();
            if (end && end.year * 12 + (end.month || 6) - 1 < now.getFullYear() * 12 + now.getMonth())
              return val('N/A', { otherwise: true, canonical: null, candidates: ['N/A', 'Not applicable'] });
          }
          const typical = key === 'endDate' ? 6 : 9;
          const raw = key === 'endDate' ? endAfterStart(e) : e[key];
          const win = windowAnswer(raw, ctx.whole || ctx.question, typical);
          if (win) return win;
          // Never offer a raw date against a binary Yes/No question when no graduation date window was asked.
          if (
            list === 'education' &&
            key === 'endDate' &&
            CHOICE.includes(ctx.kind) &&
            P.hasYesNoOptions({ options: ctx.options })
          )
            return null;
          const v = dateVal(raw, ctx.part, typical);
          // PDT's "What is your anticipated graduation date?" [Fall 2027 | Spring 2028 | … | Other]: "Other" for a term
          // the list doesn't have.
          if (v && list === 'education' && CHOICE.includes(ctx.kind)) v.fallback = ['Other', 'Other (please specify)'];
          // Graduated already: "Expected graduation date: … / I am not currently enrolled" takes the last one.
          if (v && v.date && key === 'endDate' && list === 'education') {
            const now = ctx.today || new Date();
            if (v.date.year * 12 + (v.date.month || typical) - 1 < now.getFullYear() * 12 + now.getMonth())
              v.past = true;
          }
          return v;
        }
        // AAB's "University Dates Attended" in one box: "September 2024 – June 2027 (expected)".
        if (kind === 'range') {
          const say = (d) =>
            d
              ? d.month
                ? `${U.monthName(d.month).replace(/^./, (c) => c.toUpperCase())} ${d.year}`
                : String(d.year)
              : '';
          const from = U.parseDate(e.startDate);
          const to = e.current ? null : U.parseDate(endAfterStart(e));
          if (!from && !to) return null;
          const now = ctx.today || new Date();
          const ahead = !!to && to.year * 12 + (to.month || 6) - 1 > now.getFullYear() * 12 + now.getMonth();
          const end = to ? say(to) + (ahead ? ' (expected)' : '') : 'present';
          return val(from ? `${say(from)} – ${end}` : end, { canonical: null });
        }
        if (kind === 'bool') return val(e[key] ? 'Yes' : 'No');
        if (kind === 'degree') {
          // "What degree course are you studying?" in a text box wants "BSc in Mathematics", not just "BSc".
          const q = ctx.question || '';
          if (q === 'degree or certification earned') {
            const period = studyPeriod(e, ctx.today);
            if (!e.degree || period.end == null || period.start > period.nowM) return null;
            return val(period.end >= period.nowM ? `${e.degree} (in progress)` : e.degree);
          }
          const withSubject =
            LONG_TEXT.includes(ctx.kind) &&
            !U.isBlank(e.degree) &&
            !U.isBlank(e.field) &&
            !U.normalize(e.degree).includes(U.normalize(e.field));
          // Capgemini's "Please state your exact degree title": "BSc Economics".
          if (withSubject && DEGREE_TITLE.test(q)) return degreeVal(`${e.degree} ${e.field}`);
          return degreeVal(
            withSubject && /\b(course|subject|studying|major)\b/.test(q) ? `${e.degree} in ${e.field}` : e[key],
            underWay(e, ctx.today),
          );
        }
        if (kind === 'schoolType') return schoolTypeOf(e);
        if (kind === 'number') return numberVal(e[key]);
        // "A-Level Grade 2" / "A-Level Subject 2" (Eastdil): the second of your grades or subjects, or nothing.
        const nth = kind === 'gpa' || kind === 'subject' ? positionAsked(ctx.question || '') : -1;
        if (nth >= 0 && kind === 'gpa' && gradeList(e.gpa)) {
          const grade = gradeList(e.gpa)[nth];
          return grade ? val(grade, { kind: 'grade' }) : null;
        }
        if (nth >= 0 && kind === 'subject' && !U.isBlank(e.field)) {
          const subject = subjectList(e.field)[nth];
          return subject ? subjectVal(subject) : null;
        }
        // "Please enter the details of all Higher/A Level (or equivalent) results and dates these were achieved" (AAB),
        // "…A-level, Scottish Higher, or equivalent subjects, and results" (Capgemini): each subject with its grade, and
        // the year when it asks when. Thackray Williams' "Please confirm your GCSE’s and grades", "…A levels and grades" too.
        if (kind === 'gpa' && TEXTISH.includes(ctx.kind) && ASKS_EACH_RESULT.test(ctx.question || '')) {
          const text = level === 'highschool' || schoolEntries(p).includes(e) ? resultsText(e) : '';
          if (text) {
            const end = U.parseDate(e.endDate);
            const when = end && /\b(dates?|years?|when)\b/.test(ctx.question) ? ` (${end.year})` : '';
            return val(text + when, { canonical: null });
          }
        }
        // Acturis's "Degree subject studied and grade achieved/predicted": "Economics, 2:1 (predicted)".
        if (
          ['gpa', 'class'].includes(kind) &&
          TEXTISH.includes(ctx.kind) &&
          SUBJECT_AND_GRADE.test(ctx.question || '')
        ) {
          const grade = classFor(e, ctx, p) || val(e.gpa);
          return U.isBlank(e.field) || !grade ? null : val(`${e.field}, ${grade.text}`, { canonical: null });
        }
        if (kind === 'gpa') return gpaFor(e, ctx, p);
        if (kind === 'class') {
          if (ctx.part === 'specify') return gradeInWords(e, ctx, p);
          const v = classFor(e, ctx, p);
          // A list of classes without yours: its way out (Accenture's "Other" for a GPA).
          if (v && CHOICE.includes(ctx.kind)) v.fallback = CLASS_ELSE;
          return v;
        }
        if (kind === 'school')
          return val(e[key], {
            kind: 'school',
            place: e.location || '', // which campus is yours, in a list of several
            // A static list of schools may offer a plain “Other”. A search menu could still be loading matches.
            ...(ctx.kind === 'select' || ctx.kind === 'checkboxes' || ctx.kind === 'radio'
              ? { fallback: ['Other'], genericOther: true }
              : {}),
          });
        if (kind === 'subject') return subjectVal(e[key]);
        if (kind === 'scale') return gpaScale(e, ctx, p);
        if (kind === 'country') return entryCountry(e, p);
        // Corient's "City" in an education entry, beside its own "Country": "London", not "London, UK".
        if (key === 'location' && ctx.part === 'city' && !U.isBlank(e.location))
          return val(String(e.location).split(',')[0].trim());
        // Pharus's "Previous relevant role title and company (if applicable)" in one box: "Summer Analyst Intern, Finch &
        // Partners".
        if (
          list === 'experience' &&
          TEXTISH.includes(ctx.kind) &&
          TITLE_AND_COMPANY.test(ctx.question || '') &&
          !U.isBlank(e.title) &&
          !U.isBlank(e.company)
        )
          return val(`${e.title}, ${e.company}`, { canonical: null });
        return val(e[key]);
      },
    };
  }

  // A job's title and its employer asked for together.
  const TITLE_AND_COMPANY =
    /\b(title|role|position)\b.*\b(and|&) (the )?(company|employer|organi[sz]ation|firm)\b|\b(company|employer|organi[sz]ation|firm)\b.*\b(and|&) (job |role )?(title|position)\b/;

  // Restrict factual screening answers to named roles. No matching history is not evidence for a No.
  const LEADER =
    /^(?:co |vice |deputy )?(?:president|chair(?:man|woman|person)?|treasurer|captain|team leader|team lead|committee chair)(?: of .*)?$/;
  function startedRoles(p, ctx) {
    return (p.experience || []).filter((e) => {
      const { start, nowM } = jobPeriod(e, ctx.today);
      return e.company && e.title && (start == null ? e.current : start <= nowM);
    });
  }

  function priorInternships(p, ctx) {
    const prior = startedRoles(p, ctx).filter((e) => /\b(intern|internship)\b/.test(U.normalize(e.title)));
    if (
      !prior.length ||
      prior.some((e) => {
        const { end, nowM } = jobPeriod(e, ctx.today);
        return e.current || end == null || end >= nowM;
      })
    )
      return null;
    const unique = new Set(prior.map((e) => [U.normalize(e.company), e.startDate, e.endDate].join('|')));
    return numberVal(String(unique.size));
  }

  function studentMembership(p, ctx) {
    const schools = (p.education || [])
      .filter((e) => e.school && studyPeriod(e, ctx.today).active)
      .flatMap((e) => {
        const school = U.normalize(e.school);
        const acronym = school
          .split(' ')
          .map((word) => word[0])
          .join('');
        return acronym.length >= 3 ? [school, acronym] : [school];
      });
    const mine = startedRoles(p, ctx).filter((e) => {
      const title = U.normalize(e.title);
      const organisation = U.normalize(e.company);
      const { end, nowM } = jobPeriod(e, ctx.today);
      return (
        e.current &&
        (end == null || end >= nowM) &&
        (LEADER.test(title) || /^(committee |club |society )?member$/.test(title)) &&
        /\b(club|society|student association|students union)\b/.test(organisation) &&
        schools.some((school) => (' ' + organisation + ' ').includes(' ' + school + ' '))
      );
    });
    if (!mine.length) return null;
    if (/^(any )?other\b/.test(ctx.question || '')) return val(mine.map((e) => e.company).join('; '));
    // William Blair's "Do you belong to any university student societies…? If yes, which one(s)?" in one box.
    return val(
      LONG_TEXT.includes(ctx.kind) ? `Yes: ${mine.map((e) => `${e.company} (${e.title})`).join('; ')}` : 'Yes',
    );
  }

  // What each type of field is filled with.
  Object.assign((P.DEFS = P.DEFS || {}), {
    'job.internships': { label: 'Prior internships', get: priorInternships, derived: true },
    'job.leadership': {
      label: 'Held a leadership role',
      get: (p, ctx) => (startedRoles(p, ctx).some((e) => LEADER.test(U.normalize(e.title))) ? val('Yes') : null),
      derived: true,
    },
    'job.studentMembership': { label: 'Current university club membership', get: studentMembership, derived: true },
    'job.currentCompany': {
      label: 'Current company',
      get: (p, ctx) => {
        // Headlands' "If currently a student, please list 'Student' and under Current Company, please list the school name."
        const e = ctx.asStudent && (p.education || [])[0];
        if (e && !U.isBlank(e.school) && studyPeriod(e, ctx.today).active) return val(e.school);
        const j = currentJob(p, ctx);
        return j ? val(j.company) : null;
      },
    },
    'job.currentTitle': {
      label: 'Current title',
      get: (p, ctx) => {
        const e = ctx.asStudent && (p.education || [])[0];
        if (e && studyPeriod(e, ctx.today).active) return val('Student');
        const j = currentJob(p, ctx);
        return j ? val(j.title) : null;
      },
    },
    'personal.headline': { label: 'Headline', get: headline, derived: true },
    'job.yearsExperience': simple('Years of experience', 'job.yearsExperience', numberVal),
    // A job's "Supervisor" (Dayforce's work history): someone else's name, yours to give.
    'exp.supervisor': { label: 'Supervisor', get: () => null, leave: true, derived: true },
    // "Minor" beside "Major": a UK degree has none, and your profile names none.
    'edu.minor': { label: 'Minor', get: () => null, leave: true, derived: true },

    'edu.level': { label: 'Highest education', get: highestLevel },
    // A school is matched by the words that tell institutions apart: never "Glasgow Caledonian" for "Glasgow".
    'edu.school': entry('School / university', 'education', 'school', 'school'),
    'edu.degree': entry('Degree', 'education', 'degree', 'degree'),
    // "Computing Science" picks "Computer Science", or "STEM (… Computer Science …)"; "Science" only as a last resort.
    // Paylocity's "School Type" in a school's own entry.
    'edu.schoolType': Object.assign(entry('Type of school', 'education', 'degree', 'schoolType'), { derived: true }),
    'edu.field': entry('Field of study', 'education', 'field', 'subject'),
    'edu.gpa': entry('GPA', 'education', 'gpa', 'gpa'),
    'edu.classification': entry('Degree classification', 'education', 'classification', 'class'),
    // Worked out from the GPA or class (never learnt into them).
    'edu.gpaScale': Object.assign(entry('GPA scale', 'education', 'gpa', 'scale'), { derived: true }),
    'edu.classAtLeast': { label: 'Degree class at least (yes/no)', get: degreeAtLeast },
    'edu.resultsMet': { label: 'School results (yes/no)', get: schoolResults, derived: true },
    'edu.resultsList': { label: 'School subjects and grades', get: schoolGrades, derived: true },
    'edu.ucasPoints': {
      label: 'UCAS points',
      get: (p) => numberVal(String(ucasPoints(schoolEntries(p).flatMap(resultsOf)) || '')),
      derived: true,
    },
    'edu.location': entry('School location', 'education', 'location'),
    'edu.dates': Object.assign(entry('Dates attended', 'education', 'dates', 'range'), { derived: true }),
    // Worked out from the entry's location (never learnt into it).
    'edu.country': Object.assign(entry('Country of school', 'education', 'location', 'country'), { derived: true }),
    'edu.start': entry('Education start date', 'education', 'startDate', 'date'),
    'edu.end': entry('Graduation date', 'education', 'endDate', 'date'),
    'edu.year': {
      label: 'Year of study',
      get(p, ctx) {
        const q = ctx.question || '';
        // Tony Gee's "…which academic year are you in? (Year 10, Year 11, Year 12 or Year 13)" is asked at school.
        if (/\byear 1[0-3]\b/.test(q)) return null;
        if (YEARS_ASKED.test(q)) return yearsAnswer(p, ctx);
        if (YEAR_ASKED.test(q)) return yearAnswer(p, ctx);
        // Clarity's "School Year completed by the beginning of Summer 2027": the year you are in just before then.
        const by = q.match(/\b(completed|finished) by (?:the )?(?:(beginning|start|end) of )?(.+?(?:19|20)\d{2})\b/);
        const span = by && JTF.matcher.optionSpan(by[3]);
        if (!span) return studyYear(p, ctx.today);
        const m = (by[2] === 'end' ? span[1] + 1 : span[0]) - 1;
        return studyYear(p, new Date(Math.floor(m / 12), m % 12, 15));
      },
    },
    'edu.enrolled': { label: 'Currently enrolled', get: degreeEnrolment },
    'edu.enrolmentSummary': { label: 'Current degree and expected graduation', get: enrolmentSummary, derived: true },
    'edu.studyRegion': { label: 'Region of residence and study', get: studyRegion, derived: true },
    'edu.returnToStudy': { label: 'Enrolment through the internship', get: returnToStudy, derived: true },
    'edu.furtherEducation': { label: 'Further education plans', get: furtherEducation },
    'edu.satScore': testScore('SAT'),
    'edu.actScore': testScore('ACT'),
    // "N/A" where the form says to write it (Lincoln, Weiss), and "None" of its list, for someone who went to school
    // outside the US: a score an American hasn't put in the profile may still be one he has.
    'edu.testScores': {
      label: 'SAT / ACT scores',
      derived: true,
      get(p, ctx) {
        const given = ['SAT', 'ACT'].map((exam) => [exam, String(p.job?.[exam.toLowerCase() + 'Score'] || '').trim()]);
        const taken = given.filter(([, score]) => /\d/.test(score));
        const told = given.some(([, score]) => score);
        const schools = schoolEntries(p).map((e) => entryCountry(e, p)?.iso2);
        const never = !taken.length && (told || (schools.length > 0 && schools.every((c) => c && c !== 'US')));
        if (CHOICE.includes(ctx.kind)) {
          if (taken.length) return val(taken.map(([exam]) => exam).join(', '));
          return never ? val('None', { candidates: ['None', 'None of the above', 'Not applicable', 'N/A'] }) : null;
        }
        const na = !taken.length && P.saysNa(ctx) && (never || /\bnot reporting\b/.test(ctx.help || ''));
        if (na) return val('N/A', { otherwise: true, canonical: null });
        // The parts of a test, and "a test not listed above": the profile has only the totals of these two.
        if (/^if you\b|\b(math\w*|quantitative|reading|verbal|writing)\b/.test(ctx.question || '')) return null;
        return val(taken.map((x) => x.join(': ')).join(', ') || (told ? 'Did not take' : ''));
      },
    },
    'edu.studyStatus': { label: 'Higher education status', get: studyStatus, derived: true },
    'edu.awardsAtGraduation': {
      label: 'Degrees by graduation',
      derived: true,
      get(p, ctx) {
        const courses = degreeCourses(p, ctx).filter((x) => x.active || (x.end != null && x.end < x.nowM));
        return val(
          [...new Set(courses.map(({ entry }) => [entry.degree, entry.field].filter(Boolean).join(' in ')))].join(', '),
        );
      },
    },
    // "Can you confirm you have completed your studies?", "Have you graduated?": the other way round from enrolled.
    'edu.completed': {
      label: 'Studies completed',
      get(p, ctx) {
        // "Is your postgraduate degree completed or still predicted?": that degree's, nothing without one.
        const level = eduLevelOf(ctx.question || '');
        const at = level ? (p.education || []).filter((e) => entryLevels(e).includes(level)) : null;
        if (at && !at.length) return null;
        // iCIMS's "Did You Graduate?" in each of its Education entries [In Progress | Not Received | Received]: that
        // entry's own.
        if (!level && ctx.entry && !ctx.inverted) return entryGraduated((p.education || [])[ctx.index || 0], ctx.today);
        // Dayforce's "Not Completed" beside each entry's "Degree": ticked for the one you are on.
        if (ctx.inverted) {
          const e = (p.education || [])[ctx.index || 0];
          return e && !U.isBlank(e.endDate) ? val(studyPeriod(e, ctx.today).active ? 'Yes' : 'No') : null;
        }
        const enrolled = enrolment(at ? { education: at } : p, ctx.today);
        if (!enrolled) return null;
        // Capgemini's "…degree completed or still predicted?" [Completed | Predicted].
        return enrolled.canonical === 'yes'
          ? val('No', { candidates: STUDYING })
          : val('Yes', { candidates: FINISHED });
      },
    },

    'edu.summary': { label: 'Qualifications (summary)', get: qualificationsSummary, derived: true },
    'edu.attended': { label: 'Studied at that level (yes/no)', get: levelAttended, derived: true },
    'edu.postgraduate': { label: 'Postgraduate study', get: postgraduate, derived: true },
    'edu.majorIn': { label: 'Studies one of the subjects asked (yes/no)', get: subjectIn, derived: true },
    'edu.inCountry': { label: 'Studied in the country asked (yes/no)', get: studiedIn, derived: true },
    // "Did you complete UK A-levels?", and the box for an equivalent if you didn't.
    'edu.qualification': { label: 'School qualification held (yes/no)', get: qualificationHeld },
    'edu.equivalent': { label: 'Equivalent school qualification', get: equivalentQualification, derived: true },

    'exp.company': entry('Company', 'experience', 'company'),
    'exp.employerPhone': entry('Employer phone number', 'experience', 'employerPhone'),
    'exp.reasonForLeaving': entry('Reason for leaving', 'experience', 'reasonForLeaving'),
    'exp.title': entry('Job title', 'experience', 'title'),
    'exp.location': entry('Job location', 'experience', 'location'),
    'exp.country': Object.assign(entry('Country of employer', 'experience', 'location', 'country'), { derived: true }),
    'exp.start': entry('Job start date', 'experience', 'startDate', 'date'),
    'exp.end': entry('Job end date', 'experience', 'endDate', 'date'),
    'exp.current': entry('Currently work here', 'experience', 'current', 'bool'),
    'exp.description': entry('Job description', 'experience', 'description'),
  });

  Object.assign(P, {
    GRADE_AND_SCALE,
    YEARS_ASKED,
    YEAR_ASKED,
    degreeClassOf,
    eduLevelOf,
    entryLevels,
    gradeHeld,
    jobPeriod,
    leftEmpty,
    leftWhy,
    levelsOf,
    listsSubjects,
    qualsOf,
    societiesCount: (help) => SOCIETIES_COUNT.test(help || ''),
    subjectsNamed,
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
