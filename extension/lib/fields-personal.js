/*
 * JobToFill — field rules, personal details: your name, contact details, address, links, languages, cards and
 * accounts. One of the parts lib/fields.js puts together (loaded before it, in the order background.js lists them).
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;
  const P = (JTF.fieldParts = JTF.fieldParts || {});
  const {
    CHOICE,
    LONG_TEXT,
    countryVal,
    dateVal,
    linkVal,
    listVal,
    optionTexts,
    regionVal,
    simple,
    val,
    withSpellings,
  } = P;

  // A university's or school's address: name@ucl.ac.uk, name@mit.edu, name@student.unimelb.edu.au.
  const ACADEMIC_EMAIL =
    /@([a-z0-9-]+\.)*[a-z0-9-]+\.(ac|edu)(\.[a-z]{2})?$|@([a-z0-9-]+\.)*(student|students|stud|alumni)\./i;

  // Asked of people in the US alone: DV Trading's "If applicable, which US state do you reside in?".
  const US_STATE_ASKED = /\b(us|u s|united states|american) states?\b/;

  /** A list of US states ("AL / AK / … / WY / Other"). */
  function usStates(ctx) {
    const texts = optionTexts(ctx).filter((t) => t && !JTF.matcher.isPlaceholder(t));
    const states = texts.filter((t) => JTF.geo.findRegion(t, 'US'));
    return texts.length >= 5 && states.length / texts.length >= 0.6;
  }

  function fullName(p, ctx) {
    if (ctx && ctx.sectionScope === 'billing') {
      return [billingResolve(p, 'firstName'), billingResolve(p, 'lastName')].filter((s) => !U.isBlank(s)).join(' ');
    }
    return [p.personal.firstName, p.personal.lastName].filter((s) => !U.isBlank(s)).join(' ');
  }

  /** Does the profile define a separate billing address (sameAsShipping explicitly false with billing fields)? */
  function hasSeparateBilling(p) {
    const b = p && p.billing;
    return !!(
      b &&
      b.sameAsShipping === false &&
      (!U.isBlank(b.line1) || !U.isBlank(b.postalCode) || !U.isBlank(b.city))
    );
  }

  /**
   * Resolve a billing-scoped field (`firstName`, `lastName`, `organization`, `line1`, `line2`, `city`, `state`,
   * `postalCode`, `country`, `phone`) respecting `billing.sameAsShipping`. When `sameAsShipping === false` and
   * `billing.line1` is set, `line2` and `organization` never bleed from shipping's `address.*`.
   */
  function billingResolve(p, fieldKey) {
    const b = (p && p.billing) || {};
    const a = (p && p.address) || {};
    const per = (p && p.personal) || {};
    const con = (p && p.contact) || {};
    const same = b.sameAsShipping !== false;
    if (same) {
      if (fieldKey === 'firstName') return per.firstName || '';
      if (fieldKey === 'lastName') return per.lastName || '';
      if (fieldKey === 'phone') return con.phone || '';
      return a[fieldKey] || '';
    }
    if (!U.isBlank(b[fieldKey])) return b[fieldKey];
    if (fieldKey === 'firstName') return per.firstName || '';
    if (fieldKey === 'lastName') return per.lastName || '';
    if (fieldKey === 'phone') return con.phone || '';
    if (fieldKey === 'country') return a.country || '';
    if ((fieldKey === 'line2' || fieldKey === 'organization') && !U.isBlank(b.line1)) return '';
    return '';
  }

  /** The address object to fill from: billing when in a billing section, else shipping/home. */
  function addressOf(p, ctx) {
    if (!ctx || ctx.sectionScope !== 'billing') return (p && p.address) || {};
    return {
      line1: billingResolve(p, 'line1'),
      line2: billingResolve(p, 'line2'),
      city: billingResolve(p, 'city'),
      state: billingResolve(p, 'state'),
      postalCode: billingResolve(p, 'postalCode'),
      country: billingResolve(p, 'country'),
      organization: billingResolve(p, 'organization'),
    };
  }

  function phoneCode(p) {
    const digits = String(p.contact.phoneCountryCode || '').replace(/[^\d]/g, '');
    return digits ? '+' + digits : '';
  }

  /**
   * The number without its dialling code, for a form that asks for the code in a box of its own:
   * "+44 7700 900123" -> "7700 900123". A number written without a code stays as it is.
   */
  function nationalNumber(num, cc) {
    const split = JTF.geo.splitPhone(num);
    if (!split) return num;
    const want = String(cc || '').replace(/\D/g, '');
    return !want || split.code === want ? split.national || num : num;
  }

  /**
   * Split a national phone number into area code and local subscriber number for forms with separate
   * `tel-area-code` and `tel-local` boxes (JotForm's `[area]` + `[phone]`).
   */
  function splitAreaLocal(national, cc) {
    const raw = String(national || '').trim();
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 7) return null;
    if ((cc === '+1' || (!cc && !digits.startsWith('0'))) && digits.length === 10) {
      return {
        area: digits.slice(0, 3),
        local: `${digits.slice(3, 6)}-${digits.slice(6)}`,
        localPrefix: digits.slice(3, 6),
        localSuffix: digits.slice(6),
      };
    }
    const groups = raw
      .replace(/[()]/g, ' ')
      .split(/[\s.-]+/)
      .filter((g) => /^\d+$/.test(g));
    if (groups.length >= 2 && groups[0].length >= 2 && groups[0].length <= 5) {
      const rest = groups.slice(1);
      const localDigits = rest.join('');
      return {
        area: groups[0],
        local: rest.join(' '),
        localPrefix: rest.length >= 2 ? rest[0] : localDigits.slice(0, Math.ceil(localDigits.length / 2)),
        localSuffix: rest.length >= 2 ? rest.slice(1).join('') : localDigits.slice(Math.ceil(localDigits.length / 2)),
      };
    }
    return {
      area: digits.slice(0, 3),
      local: digits.slice(3),
      localPrefix: digits.slice(3, 6),
      localSuffix: digits.slice(6),
    };
  }

  function cardExp(card) {
    if (!card || !card.expMonth || !card.expYear) return null;
    const year = String(card.expYear).length === 2 ? '20' + card.expYear : String(card.expYear);
    return `${year}-${U.pad2(card.expMonth)}`;
  }

  // prettier-ignore
  const LANGUAGE_NAMES = [
    'english', 'french', 'german', 'spanish', 'italian', 'portuguese', 'dutch', 'mandarin', 'cantonese', 'chinese',
    'japanese', 'korean', 'arabic', 'russian', 'polish', 'hindi', 'urdu', 'bengali', 'turkish', 'swedish', 'norwegian',
    'danish', 'finnish', 'greek', 'hebrew', 'czech', 'hungarian', 'romanian', 'vietnamese', 'thai', 'indonesian',
    'malay', 'tagalog', 'swahili', 'punjabi', 'tamil', 'gujarati', 'persian', 'farsi', 'ukrainian', 'flemish', 'welsh',
    'irish', 'gaelic', 'catalan', 'basque', 'galician', 'icelandic', 'estonian', 'latvian', 'lithuanian', 'slovak',
    'slovenian', 'croatian', 'serbian', 'bosnian', 'macedonian', 'bulgarian', 'albanian', 'maltese', 'luxembourgish',
    'armenian', 'azerbaijani', 'kazakh', 'uzbek', 'mongolian', 'pashto', 'dari', 'kurdish', 'nepali', 'sinhala', 'marathi',
    'telugu', 'malayalam', 'kannada', 'burmese', 'khmer', 'afrikaans', 'zulu', 'xhosa', 'yoruba', 'igbo', 'hausa', 'amharic',
    'somali',
  ];
  const LANGUAGE_RE = new RegExp(`\\b(${LANGUAGE_NAMES.join('|')})\\b`, 'g');
  // The three regions a global firm splits the world into; none for a country none of these lists names.
  const WORLD = {
    emea: 'GB IE FR DE ES IT PT NL BE LU CH AT SE NO DK FI IS PL CZ SK HU RO BG GR HR SI EE LV LT MT CY UA RS TR IL AE SA QA KW BH OM JO LB EG MA TN DZ ZA NG KE GH',
    amer: 'US CA MX BR AR CL CO PE UY EC VE BO PY CR PA GT DO PR JM TT BS',
    apac: 'CN HK MO TW JP KR IN SG MY TH VN ID PH AU NZ PK BD LK KH MM NP MN',
  };
  const WORLD_NAMES = {
    emea: /^(emea|europe(an)?( union)?( the)? middle east( and)? africa)$/,
    amer: /^(amer|americas|the americas|north america|north and south america)$/,
    apac: /^(apac|asia( and)? pacific|asia)$/,
  };

  /** The option of a list of world regions that a country is in: "EMEA" for the UK; '' when it is no such list. */
  function worldRegion(iso2, texts) {
    const named = Object.keys(WORLD_NAMES).filter((k) => texts.some((t) => WORLD_NAMES[k].test(t)));
    const mine = Object.keys(WORLD).find((k) => WORLD[k].split(' ').includes(iso2));
    return named.length > 1 && named.includes(mine) ? texts.find((t) => WORLD_NAMES[mine].test(t)) : '';
  }

  const DESKS = {
    emea: ['Europe', 'EMEA', 'UK', 'London', 'Europe, Middle East and Africa'],
    amer: ['Americas', 'The Americas', 'AMER', 'North America', 'US', 'New York'],
    apac: ['APAC', 'Asia', 'Asia Pacific', 'Asia-Pacific'],
  };
  /** Which of a firm's regional desks ("APAC (e.g. 6am-3pm)"): the one your first preferred location is in. */
  function deskRegion(p) {
    const place = JTF.geo.placesIn(String(p.job.locations || '').split(/[,;\n]/)[0])[0];
    const mine = place && Object.keys(WORLD).find((k) => WORLD[k].split(' ').includes(place.country));
    return mine ? val(DESKS[mine][0], { candidates: DESKS[mine] }) : null;
  }

  // The words before “username” that ask for the one you use here, not on another site.
  const OWN_USERNAME =
    /^(your|a|new|desired|preferred|portal|login|account|candidate|applicant|application|email|my|personal|profile|user|unique|choose|create|enter)$/;
  const YES_NO_LANGUAGE =
    /^(are|do|can|could|would|is|have) (you|your)\b|^(fluent|fluency|proficient|proficiency) in\b|^(please )?confirm (that )?you (speak|are fluent|can speak)\b/;

  /** The languages a question names: "Are you fluent in French or German?" -> ["french", "german"]. */
  function languagesNamed(question) {
    return [...new Set(String(question || '').match(LANGUAGE_RE) || [])];
  }

  // How well a language is spoken, on the one scale every list is read on: the CEFR's levels, ten apart (A1 10 … C2 60),
  // with a native speaker's above them and the words of the other scales between them (LinkedIn's and the ILR's "Limited
  // working", "Professional working", "Full professional"; "Beginner" to "Fluent"; "Poor" to "Excellent"; some German,
  // French, Spanish and Italian). In order: "limited working" is less than "working", "near native" no native.
  const CEFR = { a1: 10, a2: 20, b1: 30, b2: 40, c1: 51, c2: 60 };
  const NATIVE = 70;
  const LANGUAGE_LEVELS = [
    [60, /\b(near(ly)? native( like)?|native like|expert|mastery|mastered)\b/],
    [
      NATIVE,
      /\b(native(ly)?|mother tongue|first language|bilingual|muttersprach\w*|langue maternelle|bilingue|lengua materna|nativ[oa]|madrelingua|moedertaal)\b/,
    ],
    [55, /\b(full|advanced) professional( working)?\b|\bfull (working )?(proficiency|fluency)\b/],
    [52, /\bbusiness (level )?(fluen\w+|proficien\w+)\b/],
    [30, /\blimited (professional )?(working|professional)\b|\bconversational(ly)? (fluen\w+|proficien\w+)\b/],
    [40, /\b(upper|high|higher) intermediate\b|\bintermediate high\b/],
    [25, /\b(lower|low|pre) intermediate\b|\bintermediate low\b|\b(fair|limited)\b/],
    [
      45,
      /\b(minimum |general )?professional(ly)?( working)?\b|\bbusiness\b|\b(very|sehr|muy|tres|molto) (good|gut\w*|buen\w*|bon\w*)\b/,
    ],
    [
      55,
      /\b(fluen(t|tly|cy)|excellent|highly proficient|flie(ß|ss?)end\w*|courant|couramment|fluid[oa]|fluente|vloeiend)\b/,
    ],
    [
      50,
      /\b(advanced|strong|high|verhandlungssicher\w*|fortgeschritten\w*|avancee?|avanzad[oa]|avanzat[oa]|gevorderd)\b/,
    ],
    [48, /\b(proficient|proficiently)\b/],
    [38, /\b(competent|independent user)\b/],
    [35, /\b(good|working|gute?|buen[oa]?|bon|bonne)\b/],
    [33, /\b(intermediate|medium|moderate|average|mittelstufe|intermediaire|intermedi[oa])\b/],
    [30, /\b(conversational(ly)?|conversant|conversation)\b/],
    [15, /\b(basics?|elementary|low|minimal|rudimentary|survival|grundkenntnisse|notions|basic[oa])\b/],
    [12, /\b(beginners?|novice|debutante?|principiante|anfanger\w*)\b/],
    [10, /\bpoor\b/],
  ];
  // "None", "No practical proficiency", "Not fluent", "N/A": no level at all.
  const NO_LEVEL =
    /^(none|nil|n a|keine?|aucune?|ningun[oa]?)\b|\b(no|not|non) (\w+ )?(knowledge|proficien\w+|fluen\w+|skills?|applicable|spoken)\b/;
  // What is said about a language besides its name: how well, which skill, and the words between.
  const LEVEL_WORDS =
    /\b(near|native|like|natively|mother tongue|first language|bilingual|full|fluent|fluently|fluency|limited|working|professional|proficiency|proficient|very|good|advanced|upper|lower|pre|intermediate|conversational|conversationally|conversation|conversant|business|basics?|elementary|beginners?|novice|expert|mastery|strong|excellent|competent|independent|fair|poor|moderate|levels?|speaker|user|knowledge|skills?|[abc][12]|read|reading|written|writing|write|spoken|speaking|speak|oral|verbal|listening|comprehension|understanding|understand|overall|and|in|of|at|to|with|both|language|i|am|a|an|my)\b\+?/gi;

  /** The levels words name, least and most ("B1/B2", "Fluent or native"), as [low, high]; null when none is said. */
  function levelsIn(text) {
    let t = U.normalize(text);
    if (!t || NO_LEVEL.test(t)) return null;
    const codes = (t.match(/\b[abc][12]\b/g) || []).map((c) => CEFR[c]);
    const found = codes.slice();
    for (const [level, re] of codes.length ? [] : LANGUAGE_LEVELS)
      if (re.test(t)) {
        found.push(level);
        t = t.replace(re, ' | ');
      }
    return found.length ? [Math.min(...found), Math.max(...found)] : null;
  }

  /**
   * How well a form's option ("4 - Fluent", "Native or bilingual proficiency", "C1 Advanced", "Beginner (I know a few
   * basic phrases)") says a language is spoken: [low, high] on the scale above, by its code (C1) wherever that stands,
   * else by the first part of it that says a level; null when nothing does.
   */
  function languageLevels(text) {
    const raw = String(text == null ? '' : text);
    if (/\b[ABC][12]\b/i.test(raw)) return levelsIn(raw);
    if (NO_LEVEL.test(U.normalize(raw))) return null;
    for (const part of raw.split(/[:(–—]|\s-\s/)) {
      const levels = levelsIn(part);
      if (levels) return levels;
    }
    return null;
  }

  /**
   * What a question says the numbers of its scale mean, for a list of nothing but numbers: "from 1 (basic) to 5
   * (native)", "5 being the highest" -> [[1, [15, 15]], [5, [70, 70]]].
   */
  function levelScale(text) {
    const out = [];
    for (const [, n, words] of U.normalize(text).matchAll(/\b(\d{1,2}) ((?:(?!\d|to |and )[a-z]+ ?){1,5})/g)) {
      const end = /\b(lowest|least|worst)\b/.test(words) ? 10 : /\b(highest|best|most|top)\b/.test(words) ? NATIVE : 0;
      const levels = end ? [end, end] : levelsIn(words);
      if (levels) out.push([+n, levels]);
    }
    return out;
  }

  // The skills a form asks about one by one. "Comprehension" and "Understanding" are what you take in; "Overall", and a
  // level with no skill named, all of them.
  const SKILLS = {
    reading: /\bread(ing)?\b/,
    writing: /\b(writ(e|ing|ten))\b/,
    speaking: /\b(speak(ing)?|spoken|oral(ly)?|verbal(ly)?|conversation)\b/,
    listening: /\b(listen(ing)?|understand(ing)?|comprehension|aural)\b/,
  };
  const skillsIn = (text) => Object.keys(SKILLS).filter((k) => SKILLS[k].test(U.normalize(text)));

  /**
   * What is said beside a language, read: { level, skills, note }. One level is for everything ("native, written and
   * spoken"), one beside a skill for that skill ("reading C1, speaking and writing B2"), and of two the lower ("B1/B2").
   * `note` is what is left, that no scale has ("HSK 4", "GCSE").
   */
  function levelsSaid(said) {
    const out = { level: 0, skills: {}, note: '' };
    for (const bit of said.split(/[,;]/)) {
      const levels = levelsIn(bit);
      if (!levels) continue;
      const skills = skillsIn(bit);
      for (const k of skills) out.skills[k] = levels[0];
      if (!skills.length && !out.level) out.level = levels[0];
    }
    out.note = said
      .replace(LEVEL_WORDS, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
    return out;
  }

  /** The languages a text lists with what it says beside each: "basic German, Spanish – B2" -> [{ name, said }]. */
  function languagesListed(text) {
    const out = [];
    for (const item of String(text || '').split(/[,;|•\n](?![^(]*\))/)) {
      const inside = Array.from(item.matchAll(/\(([^)]*)\)|\[([^\]]*)\]/g), (m) => m[1] || m[2] || '');
      const [head, ...rest] = item.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').split(/\s[-–—]\s|:/);
      const name = head
        .replace(LEVEL_WORDS, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[^\p{L}]+|[^\p{L}\p{N}+#]+$/gu, '');
      const said = [head.replace(name, ' ').trim(), ...rest, ...inside].filter((t) => t.trim()).join(', ');
      // "French – reading C1, speaking B2": more about the language before.
      if (name) out.push({ name, said });
      else if (out.length && said) out[out.length - 1].said += `, ${said}`;
    }
    return out;
  }

  /** Two names of one language: "Spanish" and "Spanish (Spain)", "Mandarin Chinese" and "Chinese". */
  function sameLanguage(a, b) {
    const [x, y] = [U.normalize(a), U.normalize(b)];
    return !!x && (x === y || languagesNamed(x).some((l) => languagesNamed(y).includes(l)));
  }

  /**
   * Your languages one by one, for a form's language entries: "English (native), Spanish – B2, basic German" ->
   * [{ name: 'English', level: 70, skills: {} }, { name: 'Spanish', level: 40… }, { name: 'German', level: 15… }]. A
   * comma inside brackets stays with its language ("English (native, written and spoken)"). One your profile only names
   * takes what your CV says of it in as many words (`p.cvLanguages`, from cvLanguages()).
   */
  function languageEntries(p) {
    if (!p || U.isBlank(p.languages)) return [];
    const fromCv = languagesListed(p.cvLanguages);
    return languagesListed(p.languages).map((e) => {
      const mine = levelsSaid(e.said);
      const known = mine.level || mine.note || Object.keys(mine.skills).length;
      const cv = known ? null : fromCv.find((c) => sameLanguage(c.name, e.name));
      return cv ? { ...e, said: cv.said, ...levelsSaid(cv.said) } : { ...e, ...mine };
    });
  }

  /**
   * How well a list of languages is asked for, 0 when it doesn't say: "List all the languages you speak fluently (C1 or
   * better)" (Battery), "In which language(s), if any, are you fluent (written) other than English?" (Point72), "Please
   * indicate below any languages with which you have business-level fluency" (CRA), "…in which you have native
   * proficiency" (Weiss).
   */
  function fluencyAsked(question, help) {
    const text = [question, help].find((t) =>
      /\blanguages?( s)?\b.*\b(fluen\w+|native|business|[bc][12])\b|\bfluen\w+\b.*\blanguages?( s)?\b/.test(t || ''),
    );
    if (!text || YES_NO_LANGUAGE.test(text) || languagesNamed(text.replace(/\benglish\b/g, ' ')).length) return 0;
    if (/\b(programming|coding|computer|query|scripting)\b|\b(first|native|mother) (language|tongue)\b/.test(text))
      return 0;
    if (/\bnative (level )?(proficien\w+|fluen\w+|speakers?)\b/.test(text)) return NATIVE;
    const code = text.match(/\b([bc][12])\b/);
    if (code) return Math.min(CEFR[code[1]], CEFR.c1);
    return /\bbusiness\b/.test(text) ? 45 : CEFR.c1;
  }

  /**
   * The languages you speak at least that well, from what your profile or CV says beside each. The first you list, when
   * none is called native, is your own. One with nothing said of how well is never claimed: the question is then yours,
   * unless its list has none of your languages at all ("None of the above").
   */
  function spokenAt(p, need, ctx) {
    const besides = languagesNamed(((ctx.question || '').match(/\b(?:other than|besides|beyond) ([a-z ]+)/) || [])[1]);
    const all = languageEntries(p);
    const own = all.some((e) => e.level >= NATIVE) ? null : all[0];
    const rated = all
      .map((e) => ({ name: e.name, level: e.level || (e === own ? NATIVE : 0) }))
      .filter((e) => !besides.some((l) => sameLanguage(l, e.name)));
    const options = optionTexts(ctx).filter((t) => languagesNamed(t).length);
    const none = { fallback: ['None of the above', 'None', 'N/A', 'Not applicable'] };
    if (all.length && options.length && !all.some((e) => options.some((t) => sameLanguage(t, e.name))))
      return Object.assign(val('None'), none);
    if (rated.some((e) => !e.level && (!options.length || options.some((t) => sameLanguage(t, e.name))))) return null;
    const kept = rated.filter((e) => e.level >= need).map((e) => e.name);
    if (kept.length) return listVal(kept.join(', '));
    return all.length && CHOICE.includes(ctx.kind) ? Object.assign(val('None'), none) : null;
  }

  /**
   * What a CV's text says of how well its languages are spoken, as a profile would list them: "Languages: English
   * (native), French (B2)" -> "English (native), French (B2)". Only its languages line (or the few after that heading)
   * and a level in brackets right after a language's name; never read out of a sentence.
   */
  function cvLanguages(text) {
    const lines = String(text || '').split(/\n+/);
    const near = [];
    lines.forEach((line, i) => {
      if (/^\W*(\w+ (and|&) )?languages?\b(?!.{0,12}\b(models?|processing)\b)/i.test(line.trim()))
        near.push(line.replace(/^.*?\blanguages?\b\s*(skills?)?\s*[:–—-]?/i, ''), ...lines.slice(i + 1, i + 6));
      else if (/\(/.test(line)) near.push(...(line.match(/\b[A-Z][a-z]+ \([^)]{2,60}\)/g) || []));
    });
    const out = new Map();
    for (const e of languagesListed(near.join('\n'))) {
      const said = levelsSaid(e.said);
      const [name, more] = languagesNamed(U.normalize(e.name));
      if (!name || more || out.has(name) || U.tokens(e.name).length > 2) continue;
      if (said.level || Object.keys(said.skills).length)
        out.set(name, `${e.name} (${e.said.replace(/[()]/g, ' ').trim()})`);
    }
    return [...out.values()].join(', ');
  }

  /**
   * The language a form's box is about: the one its entry shows (`ctx.language`: one Workday read from your CV, in its
   * order and not yours), else the one you list at that place (Workday's "Languages 2" is the second). Null past your
   * last; one you don't list has a name and nothing else.
   */
  function languageAt(p, ctx) {
    const all = languageEntries(p);
    if (!ctx || ctx.language == null) return all[(ctx && ctx.index) || 0] || null;
    if (!ctx.language) return null;
    const cv = languagesListed(p && p.cvLanguages).map((e) => ({ ...e, ...levelsSaid(e.said) }));
    const nothing = { name: ctx.language, said: '', level: 0, skills: {}, note: '' };
    return [...all, ...cv].find((e) => sameLanguage(e.name, ctx.language)) || nothing;
  }

  /**
   * How well you know the language a box is about, for the skill it asks (`ctx.part`: "reading", "overall"): the level
   * you give that skill, else the one you give the language; for a language you only give skills for, the lowest of them
   * as a whole. 0 when nothing says.
   */
  function levelAt(p, ctx) {
    const e = languageAt(p, ctx);
    if (!e) return 0;
    const given = Object.values(e.skills);
    const asked = skillsIn(ctx.part || ctx.question || '');
    const whole = e.level || (given.length > 1 ? Math.min(...given) : 0);
    if (!asked.length || asked.length === 4) return whole;
    // "Comprehension" is reading too, for someone who gives a level for that and none for listening.
    const own = (k) => e.skills[k] || (k === 'listening' && !e.level && e.skills.reading) || e.level;
    return Math.min(...asked.map(own));
  }

  /** Has the profile (or the CV) said anything about how well the language of a box is spoken? Then the AI may read it. */
  function languageSaid(p, ctx) {
    const e = languageAt(p, ctx);
    return !!e && !!(e.level || e.note || Object.keys(e.skills).length);
  }

  /** What is missing for a language's fluency box and each of its levels alike: one thing to add to your profile. */
  const howWell = (language) => `How well you know ${language}`;

  /** A level in the words most forms use, for a box to type it in and for the AI. */
  const levelName = (level) =>
    level >= NATIVE
      ? 'Native'
      : level >= 52
        ? 'Fluent'
        : level >= 48
          ? 'Advanced'
          : level >= 43
            ? 'Professional working proficiency'
            : level >= 36
              ? 'Upper intermediate'
              : level >= 26
                ? 'Intermediate'
                : level >= 14
                  ? 'Basic'
                  : 'Beginner';

  // Programming languages, for "Which programming languages…?" when the skills list mixes them with other tools.
  const PROGRAMMING =
    /^(python|java|javascript|js|typescript|ts|c|c\+\+|cpp|c#|c sharp|go|golang|rust|scala|kotlin|swift|objective c|ruby|php|perl|r|matlab|julia|haskell|ocaml|f#|sql|t sql|pl sql|bash|shell|powershell|vba|sas|stata|lua|dart|elixir|erlang|clojure|fortran|cobol|assembly|solidity|q|kdb\+?|q kdb|verilog|vhdl|html|css|lisp|scheme|prolog|groovy|zig|nim|crystal)$/;
  const PROGRAMMING_QUESTION = /\b(programming|coding|scripting|computer|software) languages?\b/;

  // Use the original punctuation. Normalising C#, C++ and C yields the same token.
  function languageKey(text) {
    return text
      .toLowerCase()
      .replace(/\s*\(js\)$/i, '')
      .replace(/\s+/g, '')
      .replace(/^js$/, 'javascript');
  }

  function languageDuration(p, ctx) {
    const asked = (ctx.asked || '').trim().replace(/[?* ]+$/, '');
    const m =
      asked.match(
        /^(?:how much|how many months(?: of)?)\s*experience (?:in|with|using) (.+?)(?: (?:programming|coding) language)? (?:do you have|have you had)$/i,
      ) ||
      asked.match(
        /^how many months(?: of)? experience (?:do you have|have you had) (?:in|with|using) (.+?)(?: (?:programming|coding) language)?$/i,
      );
    if (!m) return null;
    const key = languageKey(m[1]);
    const months = [];
    for (const line of (p.job.languageMonths || '').split(/\n/)) {
      const entry = line.match(/^\s*([^:]+):\s*(\d{1,3})(?:\s*months?)?\s*$/i);
      if (entry && languageKey(entry[1]) === key) months.push(Number(entry[2]));
    }
    if (!months.length || new Set(months).size !== 1) return null;
    if (ctx.kind === 'number' && !/\bmonths\b/.test(ctx.question)) return null;
    const text = ctx.kind === 'number' ? String(months[0]) : months[0] + (months[0] === 1 ? ' month' : ' months');
    return val(text, { kind: 'languageMonths', months: months[0] });
  }

  // In particular C++ is never a substitute for C# and JavaScript is never Java.
  const exactChoice = (text) => val(text, { skillList: true, items: [text] });

  // The ways forms spell a contact method ("E-mail", "Text message (SMS)").
  const CONTACT_METHODS = {
    Email: ['Email', 'E-mail', 'Email address', 'By email'],
    Phone: ['Phone', 'Phone call', 'Telephone', 'Call', 'Mobile', 'Mobile phone', 'By phone'],
    'Text message': ['Text message', 'Text', 'SMS', 'Text (SMS)', 'SMS / text message'],
    WhatsApp: ['WhatsApp'],
  };

  /**
   * An address for a suggestions list: searched as line 1 and the city (no flat number: "Apt 5" is in no suggestion),
   * matched on line 1, and preferring options that name your city, postcode, region or country (matcher.bestText).
   */
  function nearHome(v, p, ctx) {
    if (!v) return v;
    const a = addressOf(p, ctx);
    v.near = [a.city, a.postalCode, a.state, a.country].filter((t) => !U.isBlank(t));
    if (!U.isBlank(a.line1)) {
      v.candidates = [...new Set([v.text, a.line1])];
      v.search = [a.line1, a.city].filter((t) => !U.isBlank(t)).join(', ');
    }
    return v;
  }

  function cardBrand(number) {
    const n = String(number || '').replace(/\D/g, '');
    if (/^4/.test(n)) return 'Visa';
    if (/^(5[1-5]|2[2-7])/.test(n)) return 'Mastercard';
    if (/^3[47]/.test(n)) return 'American Express';
    if (/^6(011|5)/.test(n)) return 'Discover';
    if (/^35/.test(n)) return 'JCB';
    if (/^3(0[0-5]|[68])/.test(n)) return 'Diners Club';
    return '';
  }

  const HONORIFIC = /^(mr|mrs|ms|miss|mx|dr|prof|sir|madam|herr|frau|mme|mlle)\b/;
  function hasHonorificOptions(desc) {
    return (desc.options || []).filter((o) => HONORIFIC.test(U.normalize(o.text))).length >= 2;
  }

  /** A link as a key, however it is written: "https://www.github.com/ada/" and "github.com/ada" are one. */
  const linkKey = (url) =>
    String(url || '')
      .trim()
      .toLowerCase()
      .replace(/^[a-z][a-z\d+.-]*:\/\//, '')
      .replace(/^www\./, '')
      .replace(/[/?#]+$/, '');

  // A box that asks for links in general, one at a time: Revolut's "Links to your Github, portfolio, etc.", "Other
  // links", "Additional URLs".
  const LINKS_ASKED =
    /\b(links|urls|profiles|websites|etc)\b|\b(other|additional|further|more) (link|url|profile|website)\b/;

  /**
   * Your next link for a box asking for links in general whose own link is in another box already (`taken`, by
   * linkKey): the first of yours not on the page yet, else null. A box asking for one thing gets nothing more.
   */
  function nextLink(p, taken, question) {
    if (!LINKS_ASKED.test(question || '')) return null;
    for (const key of ['github', 'portfolio', 'website', 'linkedin', 'twitter']) {
      const v = linkVal(p.links[key]);
      if (v && !taken.has(linkKey(v.text))) return v;
    }
    return null;
  }

  /** Your university's address, unless the box says how it must end and yours doesn't. */
  function schoolEmail(p, ctx) {
    const own = String(p.contact.email || '').trim();
    const school = String(p.contact.schoolEmail || '').trim() || (ACADEMIC_EMAIL.test(own) ? own : '');
    // SMBC's "College Email Address (must end in .edu)": nothing when yours ends in ".ac.uk".
    // "University email (.ac.uk only)" and "Must be a .ac.uk address" too, never "…e.g. jo@uni.ac.uk".
    const ends =
      /\b(?:must|only|end(?:s|ing)?|needs? to|has to|valid)\b(?:(?!\b(?:e g|such as|for example|like)\b).){0,30}\b(edu|ac uk)\b|\b(edu|ac uk)\b(?: \w+){0,3} (?:only|required)\b/.exec(
        U.normalize(`${ctx?.question || ''} ${ctx?.help || ''}`),
      );
    return ends && !U.normalize(school).endsWith(` ${ends[1] || ends[2]}`) ? null : val(school);
  }

  // What each type of field is filled with.
  Object.assign((P.DEFS = P.DEFS || {}), {
    'name.full': { label: 'Full name', get: (p, ctx) => val(fullName(p, ctx)) },
    'name.first': {
      label: 'First name',
      path: 'personal.firstName',
      get: (p, ctx) =>
        val(ctx && ctx.sectionScope === 'billing' ? billingResolve(p, 'firstName') : p.personal.firstName),
    },
    'name.middle': simple('Middle name', 'personal.middleName'),
    'name.last': {
      label: 'Last name',
      path: 'personal.lastName',
      get: (p, ctx) => val(ctx && ctx.sectionScope === 'billing' ? billingResolve(p, 'lastName') : p.personal.lastName),
    },
    // Nickname-style boxes ("Preferred name", "Known as") always get the LEGAL name: the first name, or the whole of it
    // where the label says full / legal / surname. The profile's preferredName is never filled into job forms.
    'name.pronunciation': { label: 'How your name is said', get: () => null, leave: true, derived: true },
    // Yours is in the form's own name boxes, so nothing, unless the page insists (DRW stars its "Legal First Name (if
    // different from preferred name)").
    'name.legalIfDifferent': {
      label: 'Legal name, if different',
      get(p, ctx) {
        if (!ctx?.required) return null;
        const part = (ctx.question || '').match(/\b(first|given|last|family)\b|\bsurname\b/);
        if (!part) return val(fullName(p));
        return val(/first|given/.test(part[0]) ? p.personal.firstName : p.personal.lastName);
      },
      derived: true,
    },
    'name.suffix': { label: 'Name suffix (Jr, III)', get: () => null, leave: true, derived: true },
    'name.preferred': {
      label: 'Preferred name',
      get(p, ctx) {
        const q = U.normalize((ctx && ctx.question) || '');
        // Akuna's "Do you have a preferred name, other than the name indicated above? If yes, please indicate that name
        // below.": No when you go by the first name above. Another one of yours is left: forms get your legal name.
        if (NAME_OTHER_THAN.test(q)) {
          const own = U.normalize(p.personal.preferredName);
          const same = !own || [p.personal.firstName, fullName(p)].map(U.normalize).includes(own);
          return same && !U.isBlank(p.personal.firstName) ? val('No') : null;
        }
        // SMBC's "Preferred Name" beside First Name and Last Name, OC&C's "Known As": the name you go by, so the first.
        // "Preferred first name and last name" wants both.
        const full =
          /\b(full|legal|complete|whole|entire|surname|last|passport|official|display|nom complet|nom d usage|nombre completo)\b/;
        // "Preferred name, if different from legal name" isn't asking for the legal one.
        const asked = q.replace(/\b(other than|differ\w* (from|to|than))\b.*$/, '');
        return val(full.test(asked) ? fullName(p) : p.personal.firstName);
      },
    },
    // General-form public display name ("Display name", "Screen name", "Public name"); job apps & checkouts still use
    // the legal name.
    'name.display': {
      label: 'Display name',
      path: 'personal.displayName',
      get(p, ctx) {
        if (ctx && (ctx.jobContext || ctx.checkoutContext || ctx.formKind === 'job' || ctx.formKind === 'checkout'))
          return val(fullName(p));
        return val(
          (p.personal && (p.personal.displayName || p.personal.preferredName || p.personal.firstName)) || fullName(p),
        );
      },
    },
    // LBG Workday's "I have a preferred name" checkbox toggle: stays unticked on job apps (legal name invariant).
    'name.hasPreferred': {
      label: 'Has a preferred name',
      derived: true,
      get(p, ctx) {
        if (ctx && ctx.jobContext) return val('No');
        const pref = String((p.personal && p.personal.preferredName) || '').trim();
        const first = String((p.personal && p.personal.firstName) || '').trim();
        const full = fullName(p);
        return val(
          pref && pref.toLowerCase() !== first.toLowerCase() && pref.toLowerCase() !== full.toLowerCase()
            ? 'Yes'
            : 'No',
        );
      },
    },
    'name.prefix': simple('Title (Mr/Ms)', 'personal.prefix'),
    pronouns: simple('Pronouns', 'personal.pronouns'),
    dob: { label: 'Date of birth', path: 'personal.dob', get: (p, ctx) => dateVal(p.personal.dob, ctx.part) },
    // "Age: 18 - 21 / 22 - 30": worked out from the date of birth.
    age: {
      label: 'Age',
      get(p, ctx) {
        const d = U.parseDate(p.personal.dob);
        if (!d || !d.month) return null;
        const now = ctx.today || new Date();
        const had = now.getMonth() + 1 > d.month || (now.getMonth() + 1 === d.month && now.getDate() >= (d.day || 1));
        const years = now.getFullYear() - d.year - (had ? 0 : 1);
        // "…aimed at age 13-16 year olds - please confirm you are in this age range": outside it, No; inside it, whatever
        // else the page asks you to confirm in the same breath is yours to say.
        const range = CHOICE.includes(ctx.kind) && /\b(\d{1,2}) (?:to |and )?(\d{1,2})\b/.exec(ctx.question || '');
        if (range) return years < +range[1] || years > +range[2] ? val('No') : null;
        return years > 0 && years < 120 ? val(String(years), { kind: 'number', number: years }) : null;
      },
    },
    nationality: {
      label: 'Nationality',
      path: 'personal.nationality',
      get(p) {
        // Two nationalities ("British, Irish"): a text box gets both, a list the first.
        const rows = JTF.geo.nationalities(p.personal.nationality);
        const v =
          rows.length > 1
            ? Object.assign(countryVal(rows[0][2]), { text: String(p.personal.nationality).trim() })
            : countryVal(p.personal.nationality);
        // Lists of nationalities ("American", "British") as well as of countries.
        if (v && v.iso2) v.candidates = [...new Set([...v.candidates, ...JTF.geo.demonyms(v.iso2)])];
        // A US citizenship-status list ("U.S. citizen / green card holder / … / Other (please explain)"): your
        // citizenship when it is listed (never a green card "of the United States" for an American), else Other.
        if (v) v.fallback = ['Other', 'Other (please explain)', 'Other (please specify)', 'None of the above'];
        if (v) v.citizen = JTF.geo.citizenWords(p.personal.nationality);
        return v;
      },
    },

    // "Please provide your university email address": yours only when it is a university's.
    email: {
      label: 'Email',
      path: 'contact.email',
      get(p, ctx) {
        // A sign-in's email goes with its password: the saved login's, not always the one you apply with.
        const cred = ctx && ctx.signin && ctx.secrets && ctx.secrets.credential;
        if (cred && /@/.test(cred.username || '')) return val(cred.username);
        const q = U.normalize((ctx && ctx.question) || '');
        const email = String(p.contact.email || '').trim();
        // "Email (university address preferred)" still takes yours.
        if (
          /\b(university|college|school|student|academic|institutional|edu) e ?mail\b/.test(q) &&
          !/\bprefer|^(your )?personal\b/.test(q) &&
          (!ACADEMIC_EMAIL.test(email) || /\bmust end\b/.test(q))
        )
          return schoolEmail(p, ctx);
        return val(email);
      },
    },
    'address.hometown': {
      label: 'Hometown',
      path: 'personal.hometown',
      // TransMarket's "State/Province/Region" and "Country" after it (matcher's `part`): that town's, as far as it says.
      get(p, ctx) {
        if (!ctx?.part) return val(p.personal.hometown);
        const town = JTF.geo.placesIn(p.personal.hometown || '').find((pl) => pl.country);
        const [iso2] = town ? [town.country] : JTF.geo.countriesIn(p.personal.hometown || '');
        const row = iso2 && JTF.geo.findCountry(iso2);
        if (ctx.part === 'country') return row ? countryVal(row[2]) : null;
        const region = town?.region && JTF.geo.findRegion(town.region, row?.[2]);
        return region ? val(region[1]) : val(town?.region);
      },
    },
    // Yours, else your school's (Insight Partners, Chicago Trading Co): never the one the form's own email box gets.
    'email.alternate': {
      label: 'Alternate email',
      path: 'contact.alternateEmail',
      get(p) {
        const main = String(p.contact.email || '')
          .trim()
          .toLowerCase();
        const other = [p.contact.alternateEmail, p.contact.schoolEmail]
          .map((x) => String(x || '').trim())
          .find((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x) && x.toLowerCase() !== main);
        return other ? val(other) : null;
      },
    },
    // "Your primary college/university/school email": the one you gave for it, or your email when it is a school's
    // (".ac.uk", ".edu"); never your personal address.
    'email.school': {
      label: 'University / school email',
      path: 'contact.schoolEmail',
      get: (p, ctx) => schoolEmail(p, ctx),
    },
    'email.confirm': {
      label: 'Confirm email',
      derived: true,
      get(p, ctx) {
        if (ctx && ctx.mirrorValue !== undefined) return ctx.mirrorValue ? val(ctx.mirrorValue) : null;
        return P.DEFS.email.get(p, ctx);
      },
    },
    phone: {
      label: 'Phone',
      path: 'contact.phone',
      get(p, ctx) {
        const raw =
          ctx && ctx.sectionScope === 'billing' ? billingResolve(p, 'phone') : String(p.contact.phone || '').trim();
        const num = String(raw || '').trim();
        if (!num) return null;
        const cc = phoneCode(p);
        // "07386 526574" with +44 is "+44 7386 526574": the trunk 0 is not dialled after the code.
        const international = cc && !num.startsWith('+') ? `${cc} ${JTF.geo.afterCode(num, cc)}` : num;
        // "Country/Region Code" in a box of its own: the number goes in without it. The plan says which phone box
        // that box is beside (part "national"; "whole" for another one), else any such box on the page counts.
        const national = nationalNumber(num, cc);
        if (ctx && ['area', 'local', 'localPrefix', 'localSuffix'].includes(ctx.part)) {
          const split = splitAreaLocal(national, cc);
          if (!split || !split[ctx.part]) return null;
          if (ctx.part === 'local')
            return val(split.local, { kind: 'phone', national: split.local, international: split.local });
          return val(split[ctx.part]);
        }
        const own = ctx.part === 'national' || ctx.part === 'whole' ? ctx.part === 'national' : ctx.hasCountryCodeField;
        const full = own ? national : international;
        return val(full, { kind: 'phone', national, international });
      },
    },
    'phone.confirm': {
      label: 'Confirm phone',
      derived: true,
      get(p, ctx) {
        if (ctx && ctx.mirrorValue !== undefined) return ctx.mirrorValue ? val(ctx.mirrorValue) : null;
        return P.DEFS.phone.get(p, ctx);
      },
    },
    'phone.national': {
      label: 'Phone (national)',
      path: 'contact.phone',
      get(p, ctx) {
        const raw =
          ctx && ctx.sectionScope === 'billing' ? billingResolve(p, 'phone') : String(p.contact.phone || '').trim();
        return val(nationalNumber(String(raw || '').trim(), phoneCode(p)));
      },
    },
    'phone.countryCode': {
      label: 'Phone country code',
      path: 'contact.phoneCountryCode',
      get(p) {
        // The code you gave, else the one your number starts with, else your country's.
        const split = JTF.geo.splitPhone(p.contact.phone);
        const code = phoneCode(p).slice(1) || (split && split.code) || JTF.geo.dialCode(p.address.country);
        if (!code) return null;
        // The country the code is for: where you live when its code is this one ("+1" in Canada is Canada),
        // else the country the code usually means ("+44" is the United Kingdom, not Jersey).
        const home = JTF.geo.findCountry(p.address.country);
        const iso2 = home && JTF.geo.dialCode(home[0]) === code ? home[0] : JTF.geo.countryOfDial(code);
        const row = iso2 ? JTF.geo.findCountry(iso2) : null;
        return val('+' + code, {
          kind: 'phoneCode',
          code,
          iso2,
          countries: row ? JTF.geo.countryCandidates(row[2]) : [],
          search: row ? row[2] : '+' + code,
        });
      },
    },
    'phone.type': simple('Phone type', 'contact.phoneType'),

    'billing.sameAsShipping': {
      label: 'Billing address same as shipping',
      derived: true,
      get(p, ctx) {
        const separate = hasSeparateBilling(p);
        const yes = ctx && ctx.inverted ? separate : !separate;
        return val(yes ? 'Yes' : 'No');
      },
    },

    'address.line1': {
      label: 'Address line 1',
      path: 'address.line1',
      get(p, ctx) {
        if (ctx.kind === 'textarea') return P.DEFS['address.full'].get(p, ctx);
        const a = addressOf(p, ctx);
        // Lidl's "House Number" over a "First Address Line" of its own: the number alone, or nothing.
        if (/^(your )?(house|building) (number|no)$/.test(ctx.question || ''))
          return val(
            (String(a.line1 || '').match(/^\s*(?:(?:flat|unit|apartment) \w+,\s*)?(\d+\s?[a-z]?)\b/i) || [])[1],
          );
        // The only address box on the form (see matcher.plan): all of it on one line, or up to the postcode when the
        // form asks for the region and country apart.
        // Control Risks' "Address" says "Include your city, region, and country", whatever else the form asks.
        if (ctx.part === 'oneLine' || /^include (your )?(city|town|full address)\b/.test(ctx.help || '')) {
          const v = P.DEFS['address.full'].get(p, ctx);
          return v && val(v.text.split('\n').join(', '));
        }
        if (ctx.part === 'withCity') {
          return val(
            [a.line1, a.line2, [a.city, a.postalCode].filter(Boolean).join(' ')]
              .filter((t) => !U.isBlank(t))
              .join(', '),
          );
        }
        return nearHome(val(a.line1), p, ctx);
      },
    },
    'address.line2': {
      label: 'Address line 2',
      path: 'address.line2',
      get: (p, ctx) => val(addressOf(p, ctx).line2),
    },
    // The address in your profile is your home's: "Home" (or "Permanent", "Residential") over "Mailing" or "Work".
    'address.type': {
      label: 'Address type',
      derived: true,
      get: (p, ctx) => {
        const a = addressOf(p, ctx);
        return [a.line1, a.city, a.postalCode].some((s) => !U.isBlank(s))
          ? val('Home', { canonical: null, candidates: ['Home', 'Permanent', 'Residential', 'Primary', 'Current'] })
          : null;
      },
    },
    'address.street': {
      label: 'Street address',
      // An address search (Teamtailor's) lists every "12 Gower Street": the one in your city, postcode or country.
      get: (p, ctx) => {
        const a = addressOf(p, ctx);
        return nearHome(val([a.line1, a.line2].filter((s) => !U.isBlank(s)).join(', ')), p, ctx);
      },
    },
    'address.full': {
      label: 'Full address',
      get(p, ctx) {
        const a = addressOf(p, ctx);
        const cityLine = [a.city, [a.state, a.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
        const lines = [a.line1, a.line2, cityLine, a.country].filter((s) => !U.isBlank(s));
        return val(lines.join(ctx.kind === 'text' ? ', ' : '\n'));
      },
    },
    'address.city': {
      label: 'City',
      path: 'address.city',
      get: (p, ctx) => val(addressOf(p, ctx).city),
    },
    // "State (If N/A, Select Other)" on a US list, for someone who lives elsewhere: "Other".
    'address.state': {
      label: 'State / province',
      path: 'address.state',
      get(p, ctx) {
        const a = addressOf(p, ctx);
        let v = regionVal(a.state, a.country || JTF.geo.regionCountry(a.state, a.city));
        const home = JTF.geo.findCountry(a.country);
        // A UK address's nation (from its town or postcode: "PA34" is in Scotland), for a list of England, Scotland,
        // Wales and Northern Ireland: after your county ("Highland"), which a list of counties takes.
        // A list of England's regions too (Balfour Beatty's "Region" [East Anglia | … | England | Home Counties | London],
        // Markel's): your city where it is one, and "England" only where the list has it, never "East of England".
        const uk = home && home[0] === 'GB' ? JTF.geo.whereIs(a) : {};
        const texts = optionTexts(ctx);
        // "Please select the region you are currently located in" [AMER | APAC | EMEA].
        const area = home && worldRegion(home[0], texts);
        if (area) return val(area, { canonical: null });
        const offered = (t) => !texts.length || texts.some((o) => o === t || o.startsWith(t + ' '));
        const own =
          uk.metro && texts.length
            ? [uk.metro, `Greater ${uk.metro}`].filter((t) => texts.includes(U.normalize(t)))
            : [];
        const wider = own.concat(uk.region && offered(U.normalize(uk.region)) ? [uk.region] : []);
        if (wider.length && v) v.candidates = [...new Set([...(v.candidates || [v.text]), ...wider])];
        else if (wider.length && CHOICE.includes(ctx.kind)) v = val(wider[0], { candidates: wider });
        // DV Trading's "If applicable, which US state do you reside in?" for someone in London: nothing to say.
        if (home && home[0] !== 'US' && US_STATE_ASKED.test(ctx.question || '') && !usStates(ctx)) return null;
        if (!home || home[0] === 'US' || !usStates(ctx)) return v;
        const other = ['Other', 'N/A', 'Not applicable', 'Outside the US', 'Non-US', 'International'];
        // Fifty states and nothing else (DV Trading again): none is yours.
        if (JTF.matcher.matchOption(ctx.options, val('Other', { candidates: other })) < 0) return null;
        if (v) return Object.assign(v, { fallback: other });
        return /\bn ?a\b|\bnot applicable\b|\bother\b/.test(ctx.question || '')
          ? val('Other', { candidates: other })
          : null;
      },
    },
    'address.postalCode': {
      label: 'Postal code',
      path: 'address.postalCode',
      get(p, ctx) {
        const a = addressOf(p, ctx);
        // SoFi's "Home Address CEP (Brazil Only)".
        const only = (ctx?.question || '').match(/\b(\w+(?: \w+)?) only\b/);
        const [there] = only ? JTF.geo.countriesNamed(only[1]) : [];
        const home = JTF.geo.findCountry(a.country);
        return there && home && home[0] !== there ? null : val(a.postalCode);
      },
    },
    'address.country': {
      label: 'Country',
      path: 'address.country',
      get: (p, ctx) => countryVal(addressOf(p, ctx).country),
    },
    'address.deliveryInstructions': {
      label: 'Delivery instructions',
      path: 'address.deliveryInstructions',
      get(p, ctx) {
        if (
          ctx &&
          (ctx.jobContext ||
            ctx.accountContext ||
            ctx.questionnaireContext ||
            ['job', 'account', 'questionnaire'].includes(ctx.formKind))
        )
          return null;
        return val(p.address && p.address.deliveryInstructions);
      },
    },
    location: {
      label: 'Location (city, state)',
      get(p, ctx) {
        const a = addressOf(p, ctx);
        const q = (ctx && ctx.question) || '';
        const country = JTF.geo.findCountry(a.country);
        // "San Francisco, CA" says where that is; "London, Greater London" says it twice and no country (Tower, Dedalus
        // Labs, Aquatic), so elsewhere the country, unless the box asks for the state.
        const byState = !country || /^(US|CA|AU)$/.test(country[0]) || /\b(state|province|county|region)\b/.test(q);
        const parts = [a.city, byState ? a.state || a.country : a.country].filter((s) => !U.isBlank(s));
        if (!parts.length) return null;
        // Location autocompletes list "San Francisco, California, United States" next to
        // "San Francisco, Cebu, Philippines": spell the state and country out so the right one wins.
        const region = JTF.geo.findRegion(a.state, a.country || JTF.geo.regionCountry(a.state, a.city));
        const state = region ? region[1] : a.state;
        const countryName = country ? country[2] : a.country;
        const spelled = [
          [a.city, state, countryName],
          [a.city, state],
          [a.city, countryName],
        ].map((list) => list.filter((s) => !U.isBlank(s)).join(', '));
        const candidates = [parts.join(', '), ...spelled].concat(a.city && parts.length > 1 ? [a.city] : []);
        // "Current city", "Which city are you based in?": the city alone.
        const cityOnly = /\bcity\b/.test(q) && !/\b(state|country|region|province|county|location|address)\b/.test(q);
        let text = cityOnly && a.city ? a.city : parts.join(', ');
        const withCountry =
          LONG_TEXT.includes(ctx?.kind) &&
          q.match(
            /\bcity (?:(state|province|region) )?(?:and )?country\b(?! of (birth|origin|citizenship|nationality))/,
          );
        if (withCountry && !U.isBlank(a.country)) {
          // Marshall Wace's “City / State and Country” gives two-part examples, “London, England / Boston, USA”.
          // “City, State and Country” asks for all three. Keep the original punctuation to distinguish them.
          const either = /\bcity\s*\/\s*(state|province|region)\s*(and|&)\s*country\b/i.test(ctx.asked || '');
          let name = a.country;
          if (country?.[0] === 'GB' && /\b(england|scotland|wales|northern ireland)\b/.test(q))
            name = JTF.geo.whereIs(a).region || name;
          if (country?.[0] === 'US' && /\busa\b/.test(q)) name = 'USA';
          const place = either ? [a.city || a.state] : withCountry[1] ? [a.city, a.state] : [a.city];
          text = [...place, name].filter((s) => !U.isBlank(s)).join(', ');
        }
        // Words that tell two same-named cities apart.
        const near = [
          ...(region || [a.state]),
          ...(country ? JTF.geo.countryCandidates(a.country) : [a.country]),
        ].filter((s) => !U.isBlank(s));
        // Form3's "Where are you currently located?" [UK | Other], Intercom's list with "England": your country as it is
        // written there, never "UK - Leeds" for it.
        const called = [...JTF.geo.countryCandidates(a.country), JTF.geo.whereIs(a)?.region].map(U.normalize);
        const listed = optionTexts(ctx || {}).find((n) => n && called.includes(n));
        if (listed) candidates.push(listed);
        return val(text, {
          kind: 'location',
          candidates: [...new Set(candidates)],
          near,
          search: a.city || parts[0],
        });
      },
    },

    'links.linkedin': simple('LinkedIn', 'links.linkedin', linkVal),
    'links.github': {
      label: 'GitHub',
      path: 'links.github',
      get(p, ctx) {
        const v = linkVal(p.links.github);
        // "What is your GitHub username?" wants "ada", not the link.
        const user = v && /\b(user ?name|handle)\b/.test(ctx.question || '') && v.text.match(/github\.com\/([\w.-]+)/i);
        return user ? val(user[1]) : v;
      },
    },
    'links.portfolio': {
      label: 'Portfolio',
      path: 'links.portfolio',
      get(p, ctx) {
        const own = linkVal(p.links.portfolio || p.links.website);
        if (own) return own;
        // XY Capital's "Link to Portfolio" ("Portfolio link on linkedin/ Github etc"): the profile it names instead.
        // So does what the box is called ("/candidate/socialMediaGitHub" there).
        const said = `${ctx.question || ''} ${ctx.help || ''} ${ctx.names || ''}`;
        if (/git ?hub/.test(said)) return linkVal(p.links.github);
        if (/linked ?in/.test(said)) return linkVal(p.links.linkedin);
        return null;
      },
    },
    'links.website': {
      label: 'Website',
      path: 'links.website',
      // "Please share links to your most relevant technical work." (Dedalus Labs, whose help asks for GitHub first).
      get: (p, ctx) =>
        linkVal(
          p.links.website ||
            p.links.portfolio ||
            (/\blinks?\b.*\b(work|projects?|code|repositor\w*)\b/.test(ctx?.question || '') ? p.links.github : ''),
        ),
    },
    'links.twitter': {
      label: 'Twitter / X',
      path: 'links.twitter',
      get(p, ctx) {
        const v = linkVal(p.links.twitter);
        const user =
          v &&
          /\b(user ?name|handle)\b/.test((ctx && ctx.question) || '') &&
          v.text.match(/(?:twitter\.com|x\.com)\/@?([\w.-]+)/i);
        return user ? val('@' + user[1]) : v;
      },
    },
    // Dayforce's "Fax" and "Pager", Chicago Trading Co's "Alternate Email": contact details beyond your own, yours to add.
    'contact.other': { label: 'Other contact details', get: () => null, leave: true, derived: true },
    // "What is your communication preference?", "Preferred method of contact".
    'contact.preference': {
      label: 'Preferred contact method',
      path: 'contact.preferredContact',
      get(p) {
        const v = withSpellings(p.contact.preferredContact, CONTACT_METHODS);
        // Never a marketing opt-in offered in the same list ("Email me job alerts").
        if (v) v.avoid = /\b(marketing|newsletters?|promotions?|alerts?|updates|offers|news|subscribe)\b/;
        return v;
      },
    },

    'job.deskRegion': { label: 'Regional desk', path: 'job.locations', get: deskRegion },
    'job.languageMonths': { label: 'Programming experience', get: languageDuration },
    'job.strongestLanguage': simple('Strongest coding language', 'job.strongestLanguage', exactChoice),
    'job.interviewLanguage': simple('Interview language', 'job.interviewLanguage', exactChoice),
    'job.achievements': simple('Two accomplishments', 'job.achievements'),
    // Headlands' "Desired Employment" [Full-time | Internship]: yours, else what the job's own title says it is.
    'job.employmentType': {
      ...simple('Desired employment', 'job.employmentType', exactChoice),
      get(p, ctx) {
        if (!U.isBlank(p.job?.employmentType)) return exactChoice(p.job.employmentType);
        const title = U.normalize(ctx?.pageTitle || '');
        if (/\b(intern|internships?|placement|co op)\b/.test(title)) return exactChoice('Internship');
        return /\b(new grads?|graduates?|full time|permanent)\b/.test(title) ? exactChoice('Full-time') : null;
      },
    },
    'job.technicalStrengths': {
      label: 'Technical strengths',
      get(p) {
        const language = p.job.strongestLanguage?.trim();
        const items = listVal(p.skills)?.items.filter((s) => languageKey(s) !== languageKey(language || ''));
        if (!language || !items?.length) return null;
        return val(`My strongest programming language is ${language}. My other skills include ${items.join(', ')}.`);
      },
    },
    'job.departments': {
      label: 'Preferred department',
      get(p, ctx) {
        const list = listVal(p.job.departments);
        if (!list) return null;
        // Use the first available choice in profile order. Never match "Research" to "Research Operations".
        if (LONG_TEXT.includes(ctx.kind)) return val(list.items[0]);
        if (/\bsecond choice$/.test(ctx.question) && !ctx.previousDepartment) return null;
        return val(list.items[0], {
          items: list.items,
          skillList: true,
          exclude: ctx.previousDepartment,
          kind: /\b(select|choose|tick|check) all (that )?apply\b/.test(ctx.question) ? 'list' : 'text',
        });
      },
    },
    'job.placementType': simple('Placement type', 'job.placementType', exactChoice),
    'job.nightsWeekends': simple('Night and weekend work', 'job.nightsWeekends', exactChoice),

    skills: {
      label: 'Skills',
      path: 'skills',
      // A list, so a checklist or multi-select ("Which of these do you know?") takes the skills one by one.
      // "Top 3 programming languages" in a text box gets three programming languages, not Excel and Bloomberg.
      get(p, ctx) {
        const v = listVal(p.skills);
        // Headlands' "Top 3 programming languages" with "Please rate each language: 0 = No Experience…": no ratings here.
        if (/\brate (each|your)\b/.test(`${ctx.question || ''} ${ctx.help || ''}`)) return null;
        if (v && CHOICE.includes(ctx.kind)) v.skillList = true;
        if (!v || !PROGRAMMING_QUESTION.test(ctx.question || '') || !LONG_TEXT.includes(ctx.kind)) return v;
        let items = v.items.filter((i) => PROGRAMMING.test(U.normalize(i).replace(/\s*\(.*\)$/, '')));
        const top = (ctx.question || '').match(/\btop (\d|two|three|four|five)\b/);
        if (top) items = items.slice(0, { two: 2, three: 3, four: 4, five: 5 }[top[1]] || +top[1]);
        return items.length ? listVal(items.join(', ')) : null;
      },
    },
    // Molson Coors' "Preferred Language" [Bulgarian | … | English | …]: the language the question is in when you speak it,
    // else your first.
    'languages.preferred': {
      label: 'Preferred language',
      derived: true,
      get(p) {
        const names = languageEntries(p).map((e) => e.name);
        return names.length ? val(names.find((n) => /^english$/i.test(n)) || names[0]) : null;
      },
    },
    languages: {
      label: 'Languages',
      path: 'languages',
      get(p, ctx) {
        // "Which languages are you fluent in other than English?": leave English out.
        const q = ctx.question || '';
        // Burford Capital's "What languages do you speak, and what is your level of proficiency in each?": both, or nothing.
        if (/\b(proficien\w+|fluency|level)\b.*\b(in|for|of) each\b/.test(q)) {
          const all = languageEntries(p);
          return all.length && all.every((e) => e.said.trim())
            ? val(all.map((e) => `${e.name} (${e.said.trim()})`).join(', '))
            : null;
        }
        const need = fluencyAsked(q, ctx.help);
        if (need) return spokenAt(p, need, ctx);
        const other = q.match(/\b(?:other than|besides|apart from|except|in addition to) ([a-z ]+)/);
        let text = p.languages;
        if (other && !U.isBlank(text)) {
          const kept = listVal(text).items.filter((l) => !other[1].split(' ').includes(U.normalize(l)));
          if (!kept.length) return null;
          text = kept.join(', ');
        }
        // William Blair's "Additional languages" on an English form: the ones besides English.
        else if (/^(additional|foreign) languages?$/.test(q) && !U.isBlank(text)) {
          const kept = listVal(text).items.filter((l) => !/^english\b/i.test(l));
          if (kept.length) text = kept.join(', ');
        }
        // Cambridge Consultants' "Is English your primary language?", "What is your first language?": the first you list.
        if (/\b(first|primary|native|main|mother) (language|tongue)\b/.test(q)) {
          // …or the ones you say you speak as a native ("Spanish (native), English (C1)").
          const all = languageEntries(p);
          const own = all.some((e) => e.level >= NATIVE) ? all.filter((e) => e.level >= NATIVE) : all.slice(0, 1);
          if (!own.length) return null;
          const named = languagesNamed(q);
          return named.length
            ? val(own.some((e) => named.includes(U.normalize(e.name))) ? 'Yes' : 'No')
            : val(own[0].name);
        }
        // "Are you fluent in French?": yes when you listed it (left for you when you didn't).
        // Adyen's "For this position, fluency in Dutch is required. Are you fluent in Dutch?" too; Coinbase's "…in both
        // English AND Mandarin" wants every one.
        const yesNo = YES_NO_LANGUAGE.test(q) || /\b(are you (\w+ )?fluent in|do you speak)\b/.test(q);
        const asked = !other && yesNo ? languagesNamed(q) : [];
        if (asked.length) {
          // …and as well as the question says, where you say how well: no "Yes" to fluent for "German (basic)".
          const least = /\bfluen(t|cy|tly)\b/.test(q) ? CEFR.c1 : 0;
          const known = languageEntries(p).filter((e) => e.level && asked.some((l) => sameLanguage(e.name, l)));
          if (least && known.some((e) => e.level < least)) return val('No');
          const mine = listVal(text) ? listVal(text).items.map(U.normalize) : [];
          const speak = (l) => mine.some((m) => m === l || m.split(' ').includes(l));
          const all = /\b(both|and)\b/.test(q) && !/\bor\b/.test(q);
          return (all ? asked.every(speak) : asked.some(speak)) ? val('Yes') : null;
        }
        // Aurora's "Do you speak any non-European languages…? Please select 'None' if you do not.": "None" when the
        // list has none of yours.
        const v = listVal(text);
        if (v && /\bnone\b/.test(q)) v.fallback = ['None', 'None of the above', 'N/A'];
        return v;
      },
    },
    // A form's language entries (Workday's "Languages 1": Language, "I am fluent in this language.", then Reading,
    // Speaking, Writing…), one per language you list, in order.
    'lang.name': {
      label: 'Language',
      group: 'lang',
      get: (p, ctx) => {
        const e = languageAt(p, ctx);
        return e ? val(e.name) : null;
      },
    },
    'lang.native': {
      label: 'How well you know a language',
      about: howWell,
      group: 'lang',
      // Ticked for a language you speak fluently or as a native ("Native", "My mother tongue": only as a native); left as
      // it is when your profile doesn't say how well.
      get: (p, ctx) => {
        const level = levelAt(p, { ...ctx, part: '', question: '' });
        const native =
          /\b(native|mother|first|primary|bilingual)\b/.test(ctx.question || '') && !/\bfluen/.test(ctx.question);
        return level ? val(level >= (native ? NATIVE : CEFR.c1) ? 'Yes' : 'No') : null;
      },
    },
    'lang.level': {
      label: 'How well you know a language',
      about: howWell,
      group: 'lang',
      // How well, for each of Reading, Speaking, Writing…: never more than your profile says (matcher's "level").
      get: (p, ctx) => {
        const level = levelAt(p, ctx);
        const scale = levelScale(`${ctx.question || ''} ${ctx.help || ''}`);
        return level ? val(levelName(level), { kind: 'level', level, scale }) : null;
      },
    },
    summary: simple('Summary', 'summary'),

    'account.username': {
      label: 'Username',
      path: 'personal.username',
      secret: 'password',
      get(p, ctx) {
        const cred = ctx && ctx.secrets && ctx.secrets.credential;
        // Only a site-specific saved login username overrides personal.username / signup guard; generated & default
        // credentials carry the profile's email as username.
        if (cred && cred.source === 'saved' && !U.isBlank(cred.username)) return val(cred.username);
        const q = U.normalize((ctx && ctx.question) || '');
        const asksEmailToo = /\be ?mail\b/.test(q);
        // GitLab's "What is your GitLab username?", Roblox's "Roblox Username": your name on their site, never your email.
        const site = q.match(/^(what (?:is|s) your )?(?:your )?((?:\w+ ){1,2})user ?name$/);
        if (site && (site[1] || ctx?.jobContext) && !site[2].split(' ').some((w) => OWN_USERNAME.test(w))) return null;
        if (ctx && (ctx.jobContext || ctx.checkoutContext))
          return val((cred && !U.isBlank(cred.username) && cred.username) || p.contact.email);
        if (asksEmailToo) return val((cred && !U.isBlank(cred.username) && cred.username) || p.contact.email);
        if (p.personal && !U.isBlank(p.personal.username)) return val(p.personal.username);
        // Never stuff an "@domain" email into a pure username box on signup (Codeberg, PyPI, Wikipedia, Mailchimp, HN).
        if (ctx && (ctx.hasSeparateEmail || ctx.fieldSignup || ctx.signup)) return null;
        return val((cred && !U.isBlank(cred.username) && cred.username) || p.contact.email);
      },
    },
    'account.password': {
      label: 'Password',
      secret: 'password',
      get(p, ctx) {
        const cred = ctx && ctx.secrets && ctx.secrets.credential;
        if (!cred || !cred.password) return null;
        // Never put a freshly generated signup password into a login or current-password box.
        if (cred.source === 'generated' && ctx && ctx.fieldSignup === false) return null;
        return val(cred.password, { sensitive: true });
      },
    },
    'account.passwordConfirm': {
      label: 'Confirm password',
      secret: 'password',
      get(p, ctx) {
        if (ctx && ctx.mirrorValue !== undefined)
          return ctx.mirrorValue ? val(ctx.mirrorValue, { sensitive: true }) : null;
        const cred = ctx && ctx.secrets && ctx.secrets.credential;
        if (!cred || !cred.password) return null;
        if (cred.source === 'generated' && ctx && ctx.fieldSignup === false) return null;
        return val(cred.password, { sensitive: true });
      },
    },
    // "Passcode", "Verification code": the code a site emails you. The code watcher (content/otp.js) types it in.
    otp: { label: 'Verification code', secret: 'otp', get: () => null },
    // A plain "I'm not a robot" checkbox (no CAPTCHA behind it): ticked like a person would.
    human: { label: 'I’m not a robot', get: () => val('Yes') },

    'cc.name': {
      label: 'Name on card',
      secret: 'card',
      get(p, ctx) {
        const c = ctx.secrets && ctx.secrets.card;
        if (!c) return null;
        const full = String(c.name || fullName(p, ctx) || '').trim();
        if (!full) return null;
        const parts = full.split(/\s+/);
        if (ctx.part === 'first') return val(parts[0] || p.personal.firstName, { sensitive: true });
        if (ctx.part === 'last')
          return val(parts.length > 1 ? parts[parts.length - 1] : p.personal.lastName, { sensitive: true });
        if (ctx.part === 'middle')
          return val(parts.length > 2 ? parts.slice(1, -1).join(' ') : p.personal.middleName, { sensitive: true });
        return val(full, { sensitive: true });
      },
    },
    'cc.number': {
      label: 'Card number',
      secret: 'card',
      get: (p, ctx) => {
        const c = ctx.secrets && ctx.secrets.card;
        return c ? val(String(c.number || '').replace(/\s+/g, ''), { sensitive: true }) : null;
      },
    },
    'cc.exp': {
      label: 'Card expiry',
      secret: 'card',
      get(p, ctx) {
        const exp = cardExp(ctx.secrets && ctx.secrets.card);
        const v = exp ? dateVal(exp, ctx.part) : null;
        if (v) Object.assign(v, { sensitive: true, defaultFormat: 'MM/YY' });
        return v;
      },
    },
    'cc.cvc': {
      label: 'Card security code',
      secret: 'card',
      get: (p, ctx) => {
        const c = ctx.secrets && ctx.secrets.card;
        return c ? val(c.cvc, { sensitive: true }) : null;
      },
    },
    'cc.type': {
      label: 'Card type',
      secret: 'card',
      get: (p, ctx) => {
        const c = ctx.secrets && ctx.secrets.card;
        return c ? val(cardBrand(c.number), { kind: 'cardBrand' }) : null;
      },
    },
    'cc.postalCode': {
      label: 'Card billing postcode',
      secret: 'card',
      get(p, ctx) {
        const c = ctx && ctx.secrets && ctx.secrets.card;
        const zip =
          (c && !U.isBlank(c.billingPostalCode) ? c.billingPostalCode : '') ||
          (hasSeparateBilling(p) ? p.billing.postalCode : '') ||
          (p.address && p.address.postalCode) ||
          '';
        return val(zip);
      },
    },
  });

  const NAME_OTHER_THAN = /\bpreferred name\b.*\b(other than|different (from|to|than)) (the|your) (name|legal|one)\b/;

  Object.assign(P, {
    NAME_OTHER_THAN,
    US_STATE_ASKED,
    usStates,
    billingResolve,
    cardBrand,
    hasHonorificOptions,
    hasSeparateBilling,
    cvLanguages,
    languageEntries,
    languageLevels,
    languageSaid,
    languagesNamed,
    sameLanguage,
    linkKey,
    nextLink,
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
