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
  ];
  const LANGUAGE_RE = new RegExp(`\\b(${LANGUAGE_NAMES.join('|')})\\b`, 'g');
  const YES_NO_LANGUAGE =
    /^(are|do|can|could|would|is|have) (you|your)\b|^(fluent|fluency|proficient|proficiency) in\b|^(please )?confirm (that )?you (speak|are fluent|can speak)\b/;

  /** The languages a question names: "Are you fluent in French or German?" -> ["french", "german"]. */
  function languagesNamed(question) {
    return [...new Set(String(question || '').match(LANGUAGE_RE) || [])];
  }

  // How well a language is spoken, by the words used for it: 1 beginner … 5 native. Longer phrases first: "limited
  // working proficiency" is less than "professional working", "upper intermediate" more than "intermediate".
  const LANGUAGE_LEVELS = [
    [5, /\b(native|mother tongue|first language|bilingual)\b/],
    [4, /\bfull professional\b|\b(fluent|fluency|c2|expert|mastery)\b/],
    [2, /\blimited working\b|\b(conversational|b1)\b/],
    [3, /\bupper intermediate\b|\b(professional|working|advanced|proficient|business|c1|b2)\b/],
    [2, /\b(intermediate|good)\b/],
    [1, /\b(basic|elementary|beginner|novice|a1|a2)\b/],
  ];
  const LEVEL_WORDS =
    /\b(native|mother tongue|first language|bilingual|full|fluent|fluency|limited|working|professional|proficiency|proficient|advanced|upper|intermediate|conversational|business|basic|elementary|beginner|novice|expert|mastery|good|level|speaker|[abc][12])\b/gi;

  /**
   * How well a language is spoken, from what your profile says beside it ("English (native)", "Spanish – B2") or a
   * form's option ("4 - Fluent", "Native or bilingual proficiency"): 1 beginner … 5 native; 0 when nothing says.
   */
  function languageLevel(text) {
    const t = U.normalize(text);
    const hit = LANGUAGE_LEVELS.find(([, re]) => re.test(t));
    return hit ? hit[0] : 0;
  }

  /**
   * Your languages one by one, for a form's language entries: "English (native), Spanish – B2, basic German" ->
   * [{ name: 'English', level: 5 }, { name: 'Spanish', level: 3 }, { name: 'German', level: 1 }]. A comma inside
   * brackets stays with its language ("English (native, written and spoken)").
   */
  function languageEntries(p) {
    if (!p || U.isBlank(p.languages)) return [];
    return String(p.languages)
      .split(/[,;\n](?![^(]*\))/)
      .map((item) => {
        const name = item
          .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
          .split(/\s[-–—]\s|:/)[0]
          .replace(LEVEL_WORDS, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        return { name, level: languageLevel(item) };
      })
      .filter((e) => e.name);
  }

  /** Your language at a form's language entry `ctx.index` (Workday's "Languages 2" is the second you list). */
  const languageAt = (p, ctx) => languageEntries(p)[(ctx && ctx.index) || 0] || null;
  const LEVEL_NAMES = ['', 'Beginner', 'Intermediate', 'Advanced', 'Fluent', 'Native'];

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
    // Nickname-style boxes ("Preferred name", "Known as") always get the LEGAL name: the first name when the label
    // says first / given / short / nick, otherwise the full legal name. The profile's preferredName is never filled
    // into job forms.
    'name.preferred': {
      label: 'Preferred name',
      get(p, ctx) {
        const q = U.normalize((ctx && ctx.question) || '');
        const full =
          /\b(full|legal|complete|whole|entire|surname|last|passport|official|nom complet|nombre completo)\b/.test(q);
        // OC&C's "Known As": the name you go by, so your first name.
        // Isio's "Do you have a name you would prefer to use?" too.
        const first =
          /\b(first|given|short|nick ?name|forename|known as|goes by|go by|would prefer|prefer to (use|be called)|prenom|vorname|nombre|nome)\b/.test(
            q,
          );
        return val(first && !full ? p.personal.firstName : fullName(p));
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
        const q = U.normalize((ctx && ctx.question) || '');
        const email = String(p.contact.email || '').trim();
        // "Email (university address preferred)" still takes yours.
        if (
          /\b(university|college|school|student|academic|institutional|edu) e ?mail\b/.test(q) &&
          !/\bprefer/.test(q) &&
          !ACADEMIC_EMAIL.test(email)
        )
          return val(p.contact.schoolEmail);
        return val(email);
      },
    },
    'address.hometown': {
      label: 'Hometown',
      path: 'personal.hometown',
      get: (p) => val(p.personal.hometown),
    },
    'email.alternate': {
      label: 'Alternate email',
      path: 'contact.alternateEmail',
      get(p) {
        const email = p.contact.alternateEmail?.trim();
        if (
          !email ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
          email.toLowerCase() === p.contact.email?.trim().toLowerCase()
        )
          return null;
        return val(email);
      },
    },
    // "Your primary college/university/school email": the one you gave for it, or your email when it is a school's
    // (".ac.uk", ".edu"); never your personal address.
    'email.school': {
      label: 'University / school email',
      path: 'contact.schoolEmail',
      get(p) {
        const school = val(p.contact.schoolEmail);
        if (school) return school;
        return ACADEMIC_EMAIL.test(String(p.contact.email || '').trim()) ? val(p.contact.email) : null;
      },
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
        // The only address box on the form (see matcher.plan): all of it on one line, or up to the postcode when the
        // form asks for the region and country apart.
        if (ctx.part === 'oneLine') {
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
        return val([a.line1, a.line2, cityLine, a.country].filter((s) => !U.isBlank(s)).join('\n'));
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
        const nation = home && home[0] === 'GB' ? JTF.geo.whereIs(a).region : '';
        if (nation && v) v.candidates = [...new Set([...(v.candidates || [v.text]), nation])];
        else if (nation && CHOICE.includes(ctx.kind)) v = val(nation);
        // DV Trading's "If applicable, which US state do you reside in?" for someone in London: nothing to say.
        if (
          home &&
          home[0] !== 'US' &&
          /\b(us|u s|united states|american) states?\b/.test(ctx.question || '') &&
          !usStates(ctx)
        )
          return null;
        if (!home || home[0] === 'US' || !usStates(ctx)) return v;
        const other = ['Other', 'N/A', 'Not applicable', 'Outside the US', 'Non-US', 'International'];
        if (v) return Object.assign(v, { fallback: other });
        return /\bn ?a\b|\bnot applicable\b|\bother\b/.test(ctx.question || '')
          ? val('Other', { candidates: other })
          : null;
      },
    },
    'address.postalCode': {
      label: 'Postal code',
      path: 'address.postalCode',
      get: (p, ctx) => val(addressOf(p, ctx).postalCode),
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
        const parts = [a.city, a.state || a.country].filter((s) => !U.isBlank(s));
        if (!parts.length) return null;
        // Location autocompletes list "San Francisco, California, United States" next to
        // "San Francisco, Cebu, Philippines": spell the state and country out so the right one wins.
        const region = JTF.geo.findRegion(a.state, a.country || JTF.geo.regionCountry(a.state, a.city));
        const country = JTF.geo.findCountry(a.country);
        const state = region ? region[1] : a.state;
        const countryName = country ? country[2] : a.country;
        const spelled = [
          [a.city, state, countryName],
          [a.city, state],
          [a.city, countryName],
        ].map((list) => list.filter((s) => !U.isBlank(s)).join(', '));
        const candidates = [parts.join(', '), ...spelled].concat(a.city && parts.length > 1 ? [a.city] : []);
        // "Current city", "Which city are you based in?": the city alone.
        const q = (ctx && ctx.question) || '';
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
      get: (p) => linkVal(p.links.website || p.links.portfolio),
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

    'job.languageMonths': { label: 'Programming experience', get: languageDuration },
    'job.strongestLanguage': simple('Strongest coding language', 'job.strongestLanguage', exactChoice),
    'job.interviewLanguage': simple('Interview language', 'job.interviewLanguage', exactChoice),
    'job.achievements': simple('Two accomplishments', 'job.achievements'),
    'job.employmentType': simple('Desired employment', 'job.employmentType', exactChoice),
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
        if (v && CHOICE.includes(ctx.kind)) v.skillList = true;
        if (!v || !PROGRAMMING_QUESTION.test(ctx.question || '') || !LONG_TEXT.includes(ctx.kind)) return v;
        let items = v.items.filter((i) => PROGRAMMING.test(U.normalize(i).replace(/\s*\(.*\)$/, '')));
        const top = (ctx.question || '').match(/\btop (\d|two|three|four|five)\b/);
        if (top) items = items.slice(0, { two: 2, three: 3, four: 4, five: 5 }[top[1]] || +top[1]);
        return items.length ? listVal(items.join(', ')) : null;
      },
    },
    languages: {
      label: 'Languages',
      path: 'languages',
      get(p, ctx) {
        // "Which languages are you fluent in other than English?": leave English out.
        const q = ctx.question || '';
        const other = q.match(/\b(?:other than|besides|apart from|except|in addition to) ([a-z ]+)/);
        let text = p.languages;
        if (other && !U.isBlank(text)) {
          const kept = listVal(text).items.filter((l) => !other[1].split(' ').includes(U.normalize(l)));
          if (!kept.length) return null;
          text = kept.join(', ');
        }
        // Cambridge Consultants' "Is English your primary language?", "What is your first language?": the first you list.
        if (/\b(first|primary|native|main|mother) (language|tongue)\b/.test(q)) {
          const items = listVal(p.languages) ? listVal(p.languages).items : [];
          if (!items.length) return null;
          const named = languagesNamed(q);
          return named.length ? val(named.includes(U.normalize(items[0])) ? 'Yes' : 'No') : val(items[0]);
        }
        // "Are you fluent in French?": yes when you listed it (left for you when you didn't).
        const asked = !other && YES_NO_LANGUAGE.test(q) ? languagesNamed(q) : [];
        if (asked.length) {
          const mine = listVal(text) ? listVal(text).items.map(U.normalize) : [];
          return asked.some((l) => mine.some((m) => m === l || m.split(' ').includes(l))) ? val('Yes') : null;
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
      label: 'Fluent in this language',
      group: 'lang',
      // Ticked for a language you speak fluently or as a native; left as it is when your profile doesn't say how well.
      get: (p, ctx) => {
        const e = languageAt(p, ctx);
        return e && e.level ? val(e.level >= 4 ? 'Yes' : 'No') : null;
      },
    },
    'lang.level': {
      label: 'Language proficiency',
      group: 'lang',
      // How well, for each of Reading, Speaking, Writing…: never more than your profile says (matcher's "level").
      get: (p, ctx) => {
        const e = languageAt(p, ctx);
        return e && e.level ? val(LEVEL_NAMES[e.level], { kind: 'level', level: e.level }) : null;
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

  Object.assign(P, {
    billingResolve,
    cardBrand,
    hasHonorificOptions,
    hasSeparateBilling,
    languageEntries,
    languageLevel,
    languagesNamed,
    linkKey,
    nextLink,
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
