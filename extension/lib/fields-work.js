/*
 * JobToFill — field rules, work and screening: right to work country by country, visas and clearance, where you live
 * and would work, start dates, notice, and where you heard of the job. One of the parts lib/fields.js puts together
 * (loaded before it, in the order background.js lists them).
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;
  const P = (JTF.fieldParts = JTF.fieldParts || {});
  const {
    CHOICE,
    LONG_TEXT,
    availableAnswer,
    countryVal,
    dateVal,
    listVal,
    listedOr,
    notApplicable,
    nothingToList,
    numberVal,
    optionTexts,
    otherwiseVal,
    val,
    wantsSentence,
    withSpellings,
  } = P;

  // Clearance levels and their long names (UK NSV, US).
  const CLEARANCES = {
    None: [
      ...[
        'None',
        'No clearance',
        'I do not hold a clearance',
        'Never held a clearance',
        'I have never held a clearance',
      ],
      ...['No active clearance', 'Not applicable'],
    ],
    BPSS: ['BPSS', 'Baseline Personnel Security Standard', 'Baseline'],
    CTC: ['CTC', 'Counter-Terrorist Check', 'Counter Terrorist Check'],
    SC: ['SC', 'Security Check', 'Security Check (SC)'],
    eDV: ['eDV', 'Enhanced Developed Vetting'],
    DV: ['DV', 'Developed Vetting', 'Developed Vetting (DV)'],
    'Public Trust': ['Public Trust'],
    Confidential: ['Confidential'],
    Secret: ['Secret'],
    'Top Secret': ['Top Secret', 'TS'],
    'TS/SCI': ['TS/SCI', 'Top Secret/SCI', 'Top Secret / SCI', 'TS SCI'],
  };

  const WITHOUT_SPONSOR =
    /without (the )?(need (for|of) |requiring |needing |requirement (of|for) |any )?(an? |any )?((current|future|ongoing)( or (current|future|ongoing))? )?(form of |kind of |type of )?((employer|visa|company|immigration|work) (or |and )?)*sponsor|^(please )?(confirm|is it (true|correct|the case)) (that )?you (do not|don t|will not|won t|never) (\w+ ){0,2}(require|need)\w* (\w+ ){0,3}sponsor|^(do|will) you not (\w+ ){0,2}(require|need)\w* (\w+ ){0,3}sponsor/;

  // "To be eligible for this role, you must have the right to work in the UK for the full duration… Optiver is unable to
  // provide visa sponsorship… Please confirm that you meet this requirement?": a Yes needs a right that lasts.
  const MUST_HAVE_RIGHT =
    /\b(must|need to|required to) (already )?(have|hold|possess) (the |a )?(\w+ )?right to work\b.*\bconfirm\b.*\b(meet|requirement|this|have)\b/;

  // Warburg Pincus' "Will you now, or in the future, require sponsorship to legally work in the US?" asks what you need,
  // never whether you may work, however often the words around it say "Work Authorization".
  const NEEDS_SPONSOR =
    /^(?:do|will|would) you(?!.{0,30}\b(?:not|never)\b).{0,60}\b(?:require|need)\b.{0,60}(?:\b(?:sponsor\w*|visas?|permits?)\b.{0,60}\b(?:work|employ\w*)\b|\b(?:permission|support|assistance|help)\b.{0,40}\b(?:legally|lawfully) (?:be )?(?:work|employ\w*)\b)/;

  // Work some people won't do, asked with the clearance it needs.
  const DEFENCE_WORK =
    /\b(support|work on|contribute to|join)\b.{0,30}\b(defen[cs]e|military)\b.{0,30}\b(projects?|work|programmes?)\b/;

  // The status you hold, not whether you may work.
  const STATUS_HELD = /\bimmigration status\b|\bbasis of your (current )?(work )?authori[sz]ation\b/;
  const RIGHT_STATUS = /\b(right to work|work (authori[sz]ation|eligibility)|employment eligibility) status\b/;

  function sponsorAware(v, p, about) {
    const canon = (t) => (JTF.matcher ? JTF.matcher.canonicalOf(t) : null);
    const need = canon(p.job.sponsorship);
    // Which question this answers: a "Yes, but I will need sponsorship" is a Yes to being authorized, not to needing one.
    if (v) v.about = about;
    if (v && (need === 'yes' || need === 'no')) v.sponsor = need;
    // Options that describe your status ("German citizen", "I am not currently authorized…") need these too.
    const authorized = canon(p.job.authorized);
    if (v && (authorized === 'yes' || authorized === 'no')) v.authorized = authorized;
    if (v && JTF.geo && JTF.geo.citizenWords) v.citizen = JTF.geo.citizenWords(p.personal.nationality);
    return v;
  }

  // A right to work today cannot establish that you will never need sponsorship.
  // An explicit question about today alone needs more detail when sponsorship may be needed later.
  function authorized(p, ctx) {
    // Capula's "Do you hold the right to work in the UK? Please state what passport and/or visa do you hold?" in a box.
    // …and in a list of the same.
    if (/\b(state|which|what) (what |which )?(passport|visa)\b/.test(ctx.question || '')) {
      const held = rightType(p, ctx);
      if (LONG_TEXT.includes(ctx.kind)) return held;
      if (held) return Object.assign(held, { candidates: [...held.candidates, 'Yes'] });
    }
    // Akuna's "What is your current immigration status/basis of your current work authorization?" [F-1 CPT | … | Family
    // Sponsorship | No Current Work Authorization] of someone who needs a visa: never one they'd be sponsored by.
    if (CHOICE.includes(ctx.kind) && STATUS_HELD.test(ctx.question || '') && noRightIn(p, ctx))
      return val('No current work authorization', {
        named:
          /^(i have )?no (current |existing |valid )?(us |uk )?(work |employment )?(authori[sz]ation|permit|visa|status)\b/,
        candidates: [
          'No current work authorization',
          'No current work authorisation',
          'Not authorized to work',
          'None',
        ],
      });
    const stated = rightsStatements(p, ctx);
    const differ = !stated && placesDiffer(p, ctx);
    if (differ) return differsSentence(p, ctx, differ);
    const specific = stated || elsewhere(p, ctx, 'authorized') || workStatus(p, ctx);
    if (specific) return specific;
    const v = sponsorAware(val(p.job.authorized), p, 'authorized');
    const q = ctx.question || '';
    // Winthrop's "Please indicate your current right-to-work status" [EU Citizen | Permanent Resident | Existing Work Visa
    // / Permit | Student / Graduate Permission | Other (please specify)] of a British citizen in the UK: "Other".
    if (v && CHOICE.includes(ctx.kind) && RIGHT_STATUS.test(q) && rightType(p, ctx))
      v.fallback = ['Other', 'Other (please specify)', 'None of the above'];
    if (v && MUST_HAVE_RIGHT.test(q) && v.canonical !== 'no' && v.sponsor !== 'no') return null;
    if (!v || !WITHOUT_SPONSOR.test(q) || v.canonical === 'no') return v;
    if (!v.sponsor) return null;
    if (v.sponsor === 'no') return v;
    if (/\b(currently|today|right now)\b/.test(q) && !/\b(future|ever|permanent|indefinite)\b/.test(q)) return null;
    return sponsorAware(val('No'), p, 'authorized');
  }

  /**
   * A notice period, also in weeks, for options like "< 1 Month" / "1-2 Months": "2 weeks", "1 month",
   * "None" or "Immediately" (0).
   */
  function noticeVal(text) {
    if (U.isBlank(text)) return null;
    const t = U.normalize(text);
    const m = t.match(/(\d+(?:\.\d+)?|one|two|three|four|six)\s*(day|week|month)s?/);
    const words = { one: 1, two: 2, three: 3, four: 4, six: 6 };
    const none = /^(none|no notice|nil|immediate(ly)?( available)?|0|zero|n a)$/.test(t);
    const weeks = none ? 0 : m ? (words[m[1]] || parseFloat(m[1])) * { day: 1 / 7, week: 1, month: 4.345 }[m[2]] : null;
    const extra = none
      ? [
          ...['None', 'Immediately', 'Immediate', 'Immediately available', 'No notice period', 'ASAP', '0'],
          ...['Keine', 'Keine Kündigungsfrist', 'Sofort', 'Sofort verfügbar', 'Ab sofort'],
          ...[
            'Aucun',
            'Aucun préavis',
            'Sans préavis',
            'Immédiat',
            'Immédiatement disponible',
            'Disponible immédiatement',
          ],
        ]
      : [];
    return val(text, { kind: 'notice', weeks, candidates: [String(text).trim(), ...extra] });
  }

  /**
   * The Financial Times' "What is your current notice period in weeks?" and "Notice period (months)" in a box: the number of
   * them, 0 for "None".
   */
  function noticeIn(v, ctx) {
    const q = ctx.question || '';
    const [unit, ...more] = new Set((q.match(/\b(day|week|month)s\b/g) || []).map((u) => u.slice(0, -1)));
    const asked = unit && !more.length && new RegExp(`\\b(in|number of|how many|notice( period)?) ${unit}s\\b`).test(q);
    if (!asked || v?.weeks == null || CHOICE.includes(ctx.kind)) return v;
    const n =
      unit === 'month' ? Math.round((v.weeks / 4.345) * 10) / 10 : Math.round(v.weeks * (unit === 'day' ? 7 : 1));
    return val(String(n), { kind: 'number', number: n });
  }

  // What says you could start today, where only your notice was asked for: the Financial Times' "Immediately available".
  const START_NOW =
    /\b(immediate(ly)?|now|asap|soon as possible)\b.*\b(availab\w*|start\w*|join\w*)\b|\b(availab\w*|start\w*|join\w*)\b.*\b(immediate(ly)?|now|asap|soon as possible|(straight|right) away)\b|^(asap|as soon as possible)$|\bab sofort\b|\bsofort\b.*\b(verfugbar|einsetzbar|start\w*)\b|\bimmediatement\b.*\bdisponible\b|\bdisponible\b.*\b(immediatement|de suite)\b/;
  // William Blair's "Do you have a notice period with your current employer or other restrictions on your availability to
  // start?".
  const START_RESTRICTED =
    /\b(restrictions?|constraints?|limitations?|commitments?|obligations?)\b.{0,40}\b(availab\w*|start\w*|join\w*)\b/;

  /** Have you no notice to give, though the day you can start is more than a month away? */
  function freeLater(p, ctx) {
    const v = noticeVal(p.job && p.job.noticePeriod);
    const start = U.parseDate(p.job && p.job.startDate);
    if (!v || v.weeks !== 0 || /\bimmediate/.test(U.normalize(v.text)) || !start?.month) return false;
    const day = new Date(start.year, start.month - 1, start.day || 1);
    return day - ((ctx && ctx.today) || new Date()) > 31 * 864e5;
  }

  const startNow = (o) => START_NOW.test(U.normalize(o.text));

  /** Would no notice, said in this list or to this question, say you could start before you can? */
  const noticeMisleads = (p, ctx) =>
    (START_RESTRICTED.test(ctx?.question || '') ||
      (CHOICE.includes(ctx?.kind) && (ctx.options || []).some(startNow))) &&
    freeLater(p, ctx);

  /**
   * Your notice: none is never a list's "Immediately available" while you can only start in June (a closed list's too,
   * once it is opened: `avoid`). Null where that is all the list has for it, or the question is about when you can start
   * too: yours to say.
   */
  function noticeChoice(v, p, ctx) {
    if (!v || !freeLater(p, ctx)) return v;
    if (START_RESTRICTED.test(ctx.question || '')) return null;
    if (!CHOICE.includes(ctx.kind)) return v;
    const candidates = v.candidates.filter((text) => !startNow({ text }));
    const other = Object.assign({}, v, { candidates, avoid: startNow });
    return noticeMisleads(p, ctx) && JTF.matcher.matchOption(ctx.options, other) < 0 ? null : other;
  }

  /**
   * The countries you have the right to work in (ISO codes): as listed, else your nationality and, when you said
   * you're authorised, the country you live in. Without a nationality it isn't known: then nothing (your answers
   * stand for wherever you apply, as before).
   */
  function workCountries(p) {
    const listed = String(p.job.workCountries || '')
      .split(/\s*[,;\n]\s*|\s+(?:and|&)\s+/)
      .map((c) => JTF.geo.findCountry(c.trim()))
      .filter(Boolean)
      .map((row) => row[0]);
    if (listed.length) return listed;
    // Dual nationals ("British, Irish") have both.
    const out = JTF.geo.nationalities(p.personal.nationality).map((row) => row[0]);
    if (!out.length) return [];
    const home = JTF.geo.findCountry(p.address.country);
    if (home && JTF.matcher && JTF.matcher.canonicalOf(p.job.authorized) === 'yes') out.push(home[0]);
    return [...new Set(out)];
  }

  // "…in the country of any office you selected?", "…in the country where this role is based?": the job's country.
  const JOB_COUNTRY =
    /\bcountr(y|ies) (of|for|where|in which) (any|the|each|every|this|that|your|all)( of the)? (selected |chosen )?(offices?|locations?|roles?|jobs?|positions?|vacanc(y|ies)|opportunit(y|ies))\b|\b(offices?|locations?|countr(y|ies)) (that )?you (have )?(selected|chosen|chose|picked|applied)\b/;

  /**
   * The countries a work-authorisation question is about: the places it names ("…in London" is the UK) and whether
   * it needs all of them ("…in the UK and the US?") or one ("…in the UK or the US?"); else the country its visa words
   * name ("(e.g., H-1B visa status)"), or its options ("…eligible to work in the United States with no restrictions").
   * Visa words are only examples in a question about the job's own country (Bain: "…in the country of any office you
   * selected? (For example: H-1B, TN, O-1…)").
   */
  const EXAMPLE_VISA = /\b(e g|i e|eg|ie|such as|for example|for instance|including|like)\b/;
  function countriesAsked(question, options, jobLocation) {
    const q = question || '';
    // Countries and states first: "…in the UK? Our offices are in London and New York" is about the UK.
    const places = JTF.geo.placesNamed(q);
    const wide = places.filter((pl) => pl.type !== 'metro');
    const named = [...new Set((wide.length ? wide : places).map((pl) => pl.country))];
    if (named.length) return { codes: named, all: !/\bor\b/.test(q) };
    let codes = JOB_COUNTRY.test(q) ? [] : JTF.geo.visaCountries(q);
    // "Will you require sponsorship for employment visa status (e.g. H-1B visa status)?" on a job in London: the US visa
    // is the form's stock example.
    const there = EXAMPLE_VISA.test(q) ? JTF.geo.countriesIn(jobLocation || '') : [];
    if (codes.length && there.length && !codes.some((c) => there.includes(c))) return { codes: there, all: false };
    if (!codes.length) {
      // A citizenship among the statuses to pick ("EU Citizen" on a form for a job in London) isn't where you'd work.
      const known = JTF.geo.countriesIn(jobLocation || '').length > 0;
      const texts = optionTexts({ options }).filter((t) => !known || !/\b(citizen|national)s?\b/.test(t));
      codes = [...new Set(texts.flatMap((t) => [...JTF.geo.countriesNamed(t), ...JTF.geo.visaCountries(t)]))];
    }
    return { codes, all: false };
  }

  // Words of the right to work, for a country only the help under a question names.
  const ABOUT_RIGHT = /\b(sponsor\w*|authori[sz]\w*|right to work|visas?|work permits?)\b/;

  const THIS_JOB =
    /\b(this|the|our) (\w+ )?(role|position|job|vacancy|internship|placement|programme|program)( \w+){0,3} (based|located|situated)\b/;

  /**
   * A question that names no country ("…in the country where this role is based?", "Will you require sponsorship?")
   * is about where the job is: the offices you chose from this form's lists (matcher's officesChosen: Headlands' "Location
   * Preference" on London and NYC), all of them; those you wrote in a box of your own, or any for "…in the country where
   * this role is based?", only where the job is among them; else its location, else the one country the form's other work
   * questions name. Headlands' "Sponsorship" names its own in the help: "If you selected a US
   * location: Will you now… require sponsorship…". Never for "the country you live in".
   */
  function jobCountries(ctx) {
    if (
      /\b(you|your) (live|reside|currently live|home country|country of (residence|citizenship))\b/.test(
        ctx.question || '',
      )
    )
      return [];
    // A follow-up is about the country the question it hangs on names.
    const over = ctx.about ? countriesAsked(ctx.about, null, ctx.jobLocation).codes : [];
    if (over.length) return over;
    const job = JTF.geo.countriesIn(ctx.jobLocation || '');
    const offices = ctx.officesChosen ? ctx.officesChosen() : [];
    const countries = (rows) => [...new Set(rows.flatMap((o) => JTF.geo.countriesIn(o.text)))];
    const chosen = countries(offices);
    const own = THIS_JOB.test(ctx.question || '') ? [] : countries(offices.filter((o) => o.listed));
    const both = chosen.filter((c) => job.includes(c));
    const there = own.length ? own : both.length ? both : chosen.length ? chosen : job;
    const help = ABOUT_RIGHT.test(ctx.help || '') ? countriesAsked(ctx.help, null).codes : [];
    const meant = there.length ? there.filter((c) => help.includes(c)) : help;
    if (meant.length) return meant;
    const form = ctx.formCountries || [];
    if (!there.length && !form.length) return titleCountry(ctx.pageTitle, ctx.pageUrl);
    // A job in "Dallas, TX / London" whose form asks "…the right to work in the United States?": the US.
    return !there.length || (there.length > 1 && !chosen.length && form.length && there.includes(form[0]))
      ? form
      : there;
  }

  /**
   * The one country a job's title is in, by a part of it that is a place and nothing else (Eurazeo's "INTERNSHIP –
   * INFRASTRUCTURE – LONDON – S2 2026"), as a list. Never by a code ("Internship – HR" is not in Croatia, nor "– IT" in
   * Italy), nor the firm's own name: "Boston Consulting Group", or "Internship | Zurich" at zurich.example.
   */
  function titleCountry(title, url) {
    const [, host = '', path = ''] =
      String(url || '')
        .toLowerCase()
        .match(/^\w+:\/\/([^/]*)(.*)/) || [];
    const tenant = [path.split(/[/?#]/)[1], path.match(/[?&](?:for|company)=([^&#]+)/)?.[1]].map((x) =>
      String(x || '').replace(/[^a-z]|^the\b/g, ''),
    );
    const firm = (name) => {
      const run = name.replace(/ /g, '');
      return host.includes(run) || tenant.some((x) => x.startsWith(run));
    };
    const rows = String(title || '')
      .split(/[,;/|()[\]]|\s[-–—]\s/)
      .flatMap((part) => {
        const name = U.normalize(part);
        if (!name || (name.length > 3 && firm(name))) return [];
        const row = (name.length > 3 || /^(uk|usa?|uae)$/.test(name)) && JTF.geo.findCountry(name);
        return row ? [row[0]] : JTF.geo.placesIn(part).flatMap((pl) => (pl.metro === name ? [pl.country] : []));
      });
    const codes = [...new Set(rows)];
    return codes.length === 1 ? codes : [];
  }

  /**
   * A job in several countries, where you may work in some and not in others ("London; New York" for a British student):
   * those lists, { yes, no }, when the question names none of them. "Will you require sponsorship?" has no one answer
   * there, and a No would be untrue of New York. Null when the answer is the same everywhere.
   */
  function placesDiffer(p, ctx) {
    if (countriesAsked(ctx.question, ctx.options, ctx.jobLocation).codes.length) return null;
    const mine = workCountries(p);
    const asked = mine.length ? jobCountries(ctx) : [];
    const rights = JTF.geo.workRights(mine);
    const yes = asked.filter((c) => rights.has(c));
    return yes.length && yes.length < asked.length ? { yes, no: asked.filter((c) => !rights.has(c)) } : null;
  }

  /** A country as a sentence names it: "the United Kingdom", "Germany". */
  const countryName = (code) => {
    const row = code === 'EU' ? null : JTF.geo.COUNTRIES.find((r) => r[0] === code);
    return code === 'EU' ? 'the EU' : row ? (code === 'US' || code === 'GB' ? 'the ' : '') + row[2] : 'that country';
  };

  /** What such a job's box for your right to work gets: which places you may work in and which not. */
  function differsSentence(p, ctx, { yes, no }) {
    const names = (codes) => codes.map(countryName).join(' and ');
    return LONG_TEXT.includes(ctx.kind)
      ? val(`I have the right to work in ${names(yes)}, and would need visa sponsorship to work in ${names(no)}.`, {
          canonical: null,
        })
      : null;
  }

  /**
   * A work-authorisation question about a country you have no right to work in ("Are you authorized to work in
   * the United States?" for a British student): the country it names, else null.
   */
  function noRightIn(p, ctx) {
    const { codes, all } = countriesAsked(ctx.question, ctx.options, ctx.jobLocation);
    const asked = codes.length ? codes : jobCountries(ctx);
    if (!asked.length) return null;
    const mine = workCountries(p);
    if (!mine.length) return null;
    const rights = JTF.geo.workRights(mine);
    const ok = all ? asked.every((c) => rights.has(c)) : asked.some((c) => rights.has(c));
    if (ok) return null;
    const code = asked.find((c) => !rights.has(c));
    return { code, name: countryName(code) };
  }

  /** Not authorised there, so sponsorship needed: for options like "No, I will require sponsorship" too. */
  function elsewhere(p, ctx, which) {
    const where = noRightIn(p, ctx);
    if (!where) return null;
    // It says "don't", and means Yes to sponsorship: never the N/A of Optiver's "If you do not require sponsorship, please
    // type 'N/A'".
    if (wantsSentence(ctx))
      return val(`I don’t have the right to work in ${where.name} and would need visa sponsorship.`, {
        canonical: which === 'authorized' ? 'no' : 'yes',
      });
    const v = val(which === 'authorized' ? 'No' : 'Yes');
    return Object.assign(v, { sponsor: 'yes', authorized: 'no', citizen: [], about: which });
  }

  /**
   * "Where do you have the right to work? (Select all that apply)" over statements that each name a country ("I have
   * the right to work in the UK (post-Brexit does not apply automatically for EU-citizens)", "…in Germany", "Neither…"):
   * every statement about a country you have the right to work in (matcher.rightsPicks), never another's.
   */
  const US_CLEARANCE = /\b(u s|us|united states|american)( government)? (security )?clearances?\b/;
  // The levels of a US clearance, as a list names them.
  const US_LEVELS = /\b(public trust|top secret|ts sci)\b/;
  const RIGHT_IN = /\b(right|rights|authori[sz]ed|eligible|entitled|permitted|allowed) to work in\b/;

  function rightsStatements(p, ctx) {
    const named = (ctx.options || [])
      .map((o) => U.normalize(String(o && typeof o === 'object' ? o.text : o).replace(/\([^)]*\)/g, ' ')))
      .filter((t) => RIGHT_IN.test(t) && !/^(no|not|neither|none)\b|^i (do not|don t|am not|have no)\b/.test(t))
      .map((t) => JTF.geo.countriesNamed(t))
      .filter((codes) => codes.length === 1);
    if (named.length < 2 || new Set(named.map((c) => c[0])).size < 2) return null;
    const mine = workCountries(p);
    if (!mine.length) return null;
    return val('Yes', { kind: 'rights', rights: [...JTF.geo.workRights(mine)], many: ctx.kind === 'checkboxes' });
  }

  /**
   * "Right to work / Visa status" in a text box wants a sentence, not "No": written from your two answers.
   * Null for yes/no questions ("Do you require sponsorship?") and choice controls.
   */
  function workStatus(p, ctx) {
    if (!wantsSentence(ctx)) return null;
    const canon = (t) => (JTF.matcher ? JTF.matcher.canonicalOf(t) : null);
    const ok = canon(p.job.authorized);
    const sponsor = canon(p.job.sponsorship);
    // "If no, type N/A" when you need no visa; but Peel Hunt's "If you do require a visa or are currently on a visa,
    // please provide details… If you do not require a visa, please type N/A" wants a visa's details from anyone on one:
    // N/A only for a citizen. Arma's "…please confirm what visa type you have…": "British citizen (no visa needed)".
    const q = ctx.question || '';
    const citizen = rightType(p, ctx);
    const instead = sponsor === 'no' && otherwiseVal(ctx);
    if (instead && (citizen || !/\b(currently )?on a visa\b|\b(hold|have) a visa\b/.test(q))) return instead;
    if (citizen && /\bvisa type\b|\btype of visa\b/.test(q)) return citizen;
    // Sentences, not a "No": a box's "If you do not require a visa, please type N/A" is for citizens only (above).
    const say = (text) => val(text, { canonical: null, ...(sponsor === 'no' ? { sponsor: 'no' } : {}) });
    if (ok === 'yes' && sponsor === 'no') return say('I have the right to work and do not need visa sponsorship.');
    if (ok === 'yes' && sponsor === 'yes') return say('I have the right to work now but will need visa sponsorship.');
    if (ok === 'no' || sponsor === 'yes') return say('I will need visa sponsorship to work in this role.');
    return null;
  }

  /**
   * "What type of right to work in the UK do you hold?" [Citizenship/Nationality/Permanent Residency | … Visa | …]:
   * the citizenship one for a citizen of the country asked (or the job's); a text box gets "British citizen (no visa
   * needed)". Nothing for anyone else: which visa or status you hold isn't in the profile.
   */
  function rightType(p, ctx) {
    if (/^if (yes|so)\b/.test(ctx.question || '')) return null;
    let { codes } = countriesAsked(ctx.question, null);
    if (!codes.length) codes = jobCountries(ctx);
    // Peel Hunt's visa box names no country, nor does the page: the country you live in.
    if (!codes.length) codes = JTF.geo.countriesIn(p.address.country || '');
    const rows = JTF.geo.nationalities(p.personal.nationality).filter(Boolean);
    if (codes.length !== 1 || !rows.some((row) => row[0] === codes[0])) return null;
    const row = rows.find((r) => r[0] === codes[0]);
    const demonym = (JTF.geo.demonyms(row[0])[0] || row[1]).replace(/^./, (c) => c.toUpperCase());
    const named = /\bcitizen(ship)?s?\b|\bnationality\b|\bnational\b|\bpassport\b/;
    if (CHOICE.includes(ctx.kind))
      return val(`${demonym} citizen`, { named, candidates: [`${demonym} citizen`, 'Citizen'] });
    return val(`${demonym} citizen (no visa needed)`);
  }

  /**
   * "Do you hold dual nationality?", "Do you currently hold any other (dual) nationality or citizenships?": Yes with
   * two in your profile ("British, Irish"), else No. A text box gets the others. Citizenships held before aren't in it.
   */
  function dualNationality(p, ctx) {
    const q = ctx.question || '';
    let rows = JTF.geo.nationalities(p.personal.nationality).filter(Boolean);
    if (!rows.length) return null;
    // Actica's "Are you, or have you ever been, a Citizen or National of any country besides the UK?", Jump's "Have you
    // ever held a non-UK passport?": Yes for anyone of another nationality; one held before isn't in your profile.
    const but = q.match(
      /\b(?:besides|other than|except|apart from|outside) (?:the )?(.+)$|\bnon (uk|british|us|american)\b/,
    );
    const home = but && JTF.geo.nationalities(but[1] || but[2])[0];
    if (home && rows.some((r) => r[0] !== home[0])) return val('Yes');
    if (/\b(previously|formerly|ever|in the past)\b/.test(q)) return null;
    if (home) rows = rows.slice(0, 1);
    // G-Research's list of countries for "any additional passports": the others you hold, nothing without one.
    if (CHOICE.includes(ctx.kind) && optionTexts(ctx).filter((n) => JTF.geo.findCountry(n)).length > 1)
      return rows.length < 2 ? null : Object.assign(countryVal(rows[1][2]), { many: ctx.kind === 'checkboxes' });
    if (rows.length < 2) return val('No');
    return LONG_TEXT.includes(ctx.kind) && !/^(do|does|are|is|have)\b/.test(q)
      ? val(rows.map((r) => r[1]).join(', '))
      : val('Yes');
  }

  /**
   * "Do you hold a valid UK visa?": a citizen there (or an Irish or EU citizen with free movement) needs none, so
   * "Not applicable – British/Irish citizen" when offered, else No; No too where you have no right to work. Left
   * alone where you have the right to work some other way (a visa, settled status).
   */
  function visaHeld(p, ctx) {
    let { codes } = countriesAsked(ctx.question, null);
    if (!codes.length) codes = jobCountries(ctx);
    if (codes.length !== 1) return null;
    const nations = JTF.geo.nationalities(p.personal.nationality).map((row) => row[0]);
    if (nations.length && JTF.geo.workRights(nations).has(codes[0])) {
      const mine = JTF.geo.citizenWords(p.personal.nationality);
      const ours = (n) => mine.some((w) => (' ' + n + ' ').includes(' ' + w + ' '));
      const i = optionTexts(ctx).findIndex(
        (n) =>
          (/\bnot applicable\b|^n ?a\b|\bno visa (is )?(needed|required)\b|\b(do not|don t) (need|require) a visa\b/.test(
            n,
          ) &&
            (!/\b(citizen|national)s?\b/.test(n) || ours(n))) ||
          (/\b(citizen|national)s?\b/.test(n) && !/\b(not|non)\b/.test(n) && ours(n)),
      );
      return i >= 0 ? val(ctx.options[i].text || String(ctx.options[i])) : val('No');
    }
    const rights = workCountries(p);
    return rights.length && !JTF.geo.workRights(rights).has(codes[0]) ? val('No') : null;
  }

  /**
   * "Do you have Permanent Residency in the United Kingdom?", "…the right to live and work permanently in the UK?": Yes
   * for a citizen there (an Irish citizen in the UK too), No with no right to work there. Settled status, a green card
   * and a visa that runs out aren't told apart in the profile: those stay with you.
   */
  function permanentRight(p, ctx) {
    let { codes } = countriesAsked(ctx.question, null);
    if (!codes.length) codes = jobCountries(ctx);
    if (codes.length !== 1) return null;
    const nations = JTF.geo.nationalities(p.personal.nationality).map((row) => row[0]);
    if (nations.length && JTF.geo.workRights(nations).has(codes[0])) return val('Yes');
    return noRightIn(p, ctx) ? val('No') : null;
  }

  /**
   * "Visa / Permit details", "If your eligibility … is based on a visa, state the type of visa and expiration date":
   * "British citizen (no visa needed)" for a citizen there, "N/A" for a question that only wants a visa's, and "N/A" too
   * for someone with no right to work there yet. A visa you hold isn't in the profile: its details are yours.
   */
  function visaDetails(p, ctx) {
    const citizen = rightType(p, ctx);
    if (noVisaToGive(p, ctx) || (!citizen && !visaHeld(p, { ...ctx, options: null }))) return null;
    return (!/\bif\b/.test(ctx.question || '') && citizen) || otherwiseVal(ctx) || val('N/A');
  }

  /** An optional box for a visa "if applicable" (DRW's "…visa status and expiration if applicable."), of someone without. */
  function noVisaToGive(p, ctx) {
    if (ctx.required || P.saysNa(ctx) || !/\bif (applicable|any|relevant)\b/.test(ctx.question || '')) return false;
    return !!rightType(p, ctx) || visaHeld(p, { ...ctx, options: null })?.canonical === 'no';
  }

  // Who the US gives a visa of their own by an agreement with their country: E-3, TN and H-1B1.
  const TREATY = { e3: ['AU'], tn: ['CA', 'MX'], h1b1: ['CL', 'SG'] };

  /**
   * "Are you eligible for any visa classification based on an agreement between your home country and the United States
   * (i.e., E-3 (Australia), TN (Canada and Mexico) or H-1B1…)": No for a nationality none of those named is for ("N/A" where
   * the box says to write it). Null where one may be, or where the question names none, or only some as examples ("e.g. TN"):
   * other countries have treaties too (a British or German one the E-1 and E-2).
   */
  function treatyVisa(p, ctx) {
    const q = (ctx.whole || ctx.question || '').replace(/\be 3\b/g, 'e3').replace(/\bh ?1 ?b ?1\b/g, 'h1b1');
    const named = Object.keys(TREATY).filter((visa) => new RegExp(`\\b${visa}\\b`).test(q));
    const own = JTF.geo.nationalities(p.personal.nationality).map((row) => row && row[0]);
    if (/\be g\b|\bsuch as\b|\bfor example\b|\blike\b|\be ?[12]\b/.test(q)) return null;
    if (!named.length || !own.length || own.some((c) => !c || named.some((visa) => TREATY[visa].includes(c))))
      return null;
    return otherwiseVal(ctx) || val('No');
  }

  /** Is your address in any of `places`? true, false, or null when it can't tell (a town that isn't listed). */
  function livesIn(p, places, metroOnly) {
    const home = JTF.geo.whereIs(p.address);
    // "Commute to our New Jersey office": only a city says how far it is, though another country is too far.
    const hits = places.map((pl) => {
      const there = JTF.geo.within(pl, home);
      return metroOnly && pl.type !== 'metro' && there !== false ? null : there;
    });
    if (hits.includes(true)) return true;
    return hits.length && hits.every((h) => h === false) ? false : null;
  }

  /** The places a question names, else (for "our office") where the job is. */
  function placesAsked(ctx) {
    const named = JTF.geo.placesNamed(ctx.question || '');
    return named.length ? named : JTF.geo.placesIn(ctx.jobLocation || '');
  }

  // An on-site preference says nothing about a dated placement or a promise to go back to school.
  // Read the start separately from counts such as "5 days a week" in the same question.
  function workPattern(p, ctx, answer) {
    const v = val(answer);
    if (v?.canonical !== 'yes') return v;
    const q = ctx.question || '';
    if (
      JTF.matcher.relocationCommitment(q) ||
      /\b(nights?|weekends?|saturdays?|sundays?|overtime|shifts?|without (an? )?accommodations?)\b/.test(q) ||
      /\b(return(ing)? to (school|college|university|studies|the program)|remain enrolled|go back to school)\b/.test(q)
    )
      return null;
    const first = q.match(P.DAY_MONTH);
    if (first && /\b(from|starting|start|between|beginning|as of|commencing|by)\b/.test(q.slice(0, first.index))) {
      return availableAnswer(p.job.startDate, 'are you available from ' + q.slice(first.index), ctx.today);
    }
    return v;
  }

  const ONSITE_DAYS =
    /\b(\d|two|three|four|five) days (a|per|each) week\b|\banchor days\b|\bon ?site\b|\bin person\b|\bfull ?time in\b|\b(able|available) to work (in|at)\b.*\boffice\b/;

  /**
   * "Would you be willing to be based in our London office?": yes where you live, else your relocation answer; with
   * "…onsite… 5 days a week" your on-site answer too.
   */
  function workThere(p, ctx) {
    const canon = (t) => (JTF.matcher ? JTF.matcher.canonicalOf(t) : null);
    const places = placesAsked(ctx);
    const cities = places.filter((place) => place.type === 'metro');
    if (
      /\b(designated|specified|listed) office location\b|\battendance at the office\b/.test(ctx.question || '') &&
      cities.length !== 1
    )
      return null;
    if (/\banchor days\b/.test(ctx.question || '') && !cities.length) return null;
    const here = livesIn(p, cities.length ? cities : places);
    const move = canon(p.job.relocate);
    let ok = here === true || move === 'yes' ? 'yes' : here === false && move === 'no' ? 'no' : null;
    if (ok && ONSITE_DAYS.test(ctx.question || '')) {
      const onsite = canon(p.job.onsite);
      if (onsite === 'no') ok = 'no';
      else if (onsite !== 'yes' && ok === 'yes') ok = null;
    }
    const answer = ok ? workPattern(p, ctx, ok === 'yes' ? 'Yes' : 'No') : null;
    // A nearby office, assisted relocation and remote work are different commitments. Only the first is
    // established by a matching metro area and willingness to work on site.
    const options = optionTexts(ctx);
    const hub = options.findIndex((t) => /^i am located near (an?|the) office hub$/.test(t));
    if (hub >= 0 || options.some((t) => /\b(relocation with assistance|remote only)\b/.test(t))) {
      if (hub < 0 || answer?.canonical !== 'yes' || canon(p.job.onsite) !== 'yes' || !cities.length || !here)
        return null;
      return val(ctx.options[hub].text || String(ctx.options[hub]), { canonical: null });
    }
    return answer;
  }

  // A local applicant can meet “based here or willing to relocate?” without moving. Keep that fact separate
  // for lists offering multiple Yes statements, even when a dropdown only reveals them after it opens.
  function relocation(p, ctx) {
    const q = ctx.question || '';
    const cities = placesAsked(ctx).filter((place) => place.type === 'metro');
    const local = cities.length ? livesIn(p, cities) : null;
    // Graphcore's "Would you need to relocate to work regularly from this office?" goes by where you live.
    if (/^(would|will|do) you (need|have) to relocate\b/.test(q))
      return local == null ? null : val(local ? 'No' : 'Yes');
    const combined =
      /\b(based|located|living|live|reside)\b.*\bor\b.*\brelocat|\brelocat\w* or commute\b|\brelocation assistance\b.*\bable to work\b/.test(
        q,
      );
    const onsite = JTF.matcher.canonicalOf(p.job.onsite);
    const atOffice = /\b(on ?site|in person|in office|days (a|per|each) week)\b/.test(q);
    const answer = combined && local === true ? 'Yes' : p.job.relocate;
    if (
      JTF.matcher.canonicalOf(answer) === 'yes' &&
      ((atOffice && onsite !== 'yes') || JTF.matcher.relocationCommitment(q))
    )
      return null;
    return val(answer, { kind: 'relocation', local, onsite });
  }

  // Where people hear about jobs, and the broader options forms offer for each.
  const JOB_SITE = [
    'Job board',
    'Online job board',
    'Job site',
    'Jobs board',
    'Job website',
    'Job boards',
    'Online job site',
    'Graduate job website',
    'Job posting',
    'Job advert',
  ];
  // A job site is never the university's or the employer's own board ("School job board", "Acme Website"), nor one for
  // another trade (Binance's "Blockchain specialised job board (Including Discord)").
  const NOT_A_JOB_SITE =
    /\b(school|(?<!\bnon )campus|universit\w*|college|careers? (service|centre|center|office|fair)|society|club|forum|alumni|diversity|reddit|employee|website|careers? (site|page)|handshake|12 ?twenty|target ?connect|global|speciali[sz]ed)\b/;
  const SOURCE_KINDS = [
    [
      /\b(trackr|bright ?network|gradcracker|rate ?my ?(placement|apprenticeship)|targetjobs|target ?connect|prospects|milkround|handshake|indeed|glassdoor|monster|reed|totaljobs|efinancialcareers|otta|welcome to the jungle|wellfound|angel ?list|simply ?hired|zip ?recruiter|built ?in|the student room|gradireland|jobteaser|unitemps|careerjet|job ?board|job ?site)\b/,
      JOB_SITE,
    ],
    [
      /\blinked ?in\b/,
      [
        'Linkedin',
        'LinkedIn Jobs',
        'LinkedIn job posting',
        'LinkedIn job post',
        'LinkedIn advert',
        'Social media',
        'Social network',
        'Social networking',
        ...JOB_SITE,
      ],
    ],
    [/\b(instagram|facebook|tiktok|twitter|x|youtube|reddit)\b/, ['Social media', 'Social network', 'Online']],
    [
      /\b(google|bing|search)\b/,
      ['Search engine', 'Internet search', 'Web search', 'Online search', 'Internet', 'Online'],
    ],
    [
      /\b(careers? fair|job fair|campus|university|society|event)\b/,
      [
        'Careers fair',
        'Career fair',
        'Campus event',
        'University event',
        'University careers service',
        'University',
        'Event',
      ],
    ],
    [
      /\b(friend|referr|colleague|employee|word of mouth|family)\b/,
      ['Referral', 'Employee referral', 'Friend', 'Word of mouth', 'Personal network'],
    ],
    [/\b(company|careers?) (website|site|page)\b/, ['Company website', 'Careers website', 'Careers page', 'Website']],
  ];

  const monthsOf = (d) => d.year * 12 + (d.month || 6) - 1;

  /** The month (as a count) a full-time spell of five months or more starts in ("from 1 July 2027 to 1 July 2028"). */
  function longPlacement(question) {
    const m = (question || '').match(/\bfrom (.+?) (?:to|until|till|through) (.+?(?:19|20)\d{2})\b/);
    const from = m && JTF.matcher.optionSpan(/\b(19|20)\d{2}\b/.test(m[1]) ? m[1] : `${m[1]} ${m[2].slice(-4)}`);
    const to = m && JTF.matcher.optionSpan(m[2]);
    return from && to && to[1] - from[0] >= 5 ? from[0] : 0;
  }

  /** Do all your studies end by a month (counted as above)? False when one says no end. */
  function studiesOver(p, by) {
    const ends = (p.education || []).filter((e) => !U.isBlank(e.school)).map((e) => U.parseDate(e.endDate));
    return ends.length > 0 && ends.every((d) => d && monthsOf(d) <= by);
  }

  /**
   * "Will you be available for a full-time role immediately post-internship?": Yes once your studies are over by the
   * date you can start, No when they go on for six months after it; else, or with further study in mind, yours.
   */
  function afterInternship(p) {
    const start = U.parseDate(p.job.startDate);
    if (!start || !start.month || /^(considering|committed)/i.test(p.job.furtherEducation || '')) return null;
    if (studiesOver(p, monthsOf(start) + 1)) return val('Yes');
    const ends = (p.education || []).map((e) => U.parseDate(e.endDate)).filter(Boolean);
    return ends.some((d) => monthsOf(d) >= monthsOf(start) + 6) ? val('No') : null;
  }

  /** "3 months" for a list of lengths, 3 for "For how many months could you join?", Yes for "a 6 or 12 month internship". */
  function internshipLength(p, ctx) {
    const said = String(p.job.internshipLength || '').trim();
    const m = U.normalize(said).match(/\b(\d+(?: \d)?) ?(weeks?|months?|years?)\b/);
    if (!m) return val(said);
    const unit = m[2].replace(/s$/, '');
    const months = unit === 'year' ? +m[1] * 12 : unit === 'month' ? +m[1] : +m[1] / 4.35;
    const q = ctx.question || '';
    const either = q.match(/\b(\d+) or (\d+) month\b/);
    if (either) return [either[1], either[2]].some((n) => Math.abs(+n - months) < 0.5) ? val('Yes') : null;
    if (/^(for )?how many months\b/.test(q)) return val(String(Math.round(months)), { kind: 'number', number: months });
    if (/^(for )?how many weeks\b/.test(q)) {
      const weeks = Math.round(unit === 'week' ? +m[1] : months * 4.35);
      return val(String(weeks), { kind: 'number', number: weeks });
    }
    return val(said, { candidates: [said, `${m[1]} ${unit}${+m[1] === 1 ? '' : 's'}`, `${m[1]}-${unit}`] });
  }

  // What a job is called, in the singular: "Cambridge Associates" and "Cambridge Consultants" are employers.
  const ROLE_WORD =
    /\b(intern|internship|analyst|engineer|developer|programmer|associate|trainee|graduate|apprentice|apprenticeship|placement|scientist|researcher|trader|consultant|manager|assistant|programme|scheme|officer|specialist|designer|accountant|auditor|solicitor|paralegal|administrator|advis[eo]r|coordinator|technician|clerk|executive|representative|fellow)\b/;

  // "Analyst Solutions Ltd", "Executive Search Associates" and "Graduate Recruitment" have a job's word in them, no more.
  const A_FIRM =
    /\b(llp|llc|ltd|limited|inc|plc|gmbh)\b|\b(associates|partners|consultants|solutions|search|recruitment|recruiting|holdings|group)$/i;

  /** The job a page's title names: "Audit Intern Summer 2027 | Lumsden McCormick CPA", "Job Application for X at Y". */
  function roleOf(title) {
    const parts = String(title || '')
      .replace(/^\s*((job )?application( form)? (for|to)|apply (for|to|now for))( the)?\b/i, '')
      .split(/\s+[|–—·-]\s+|\s+(?:at|@)\s+/)
      .map((t) => t.trim());
    const is = (t) =>
      ROLE_WORD.test(U.normalize(t)) && !/\b(careers|jobs|vacancies|opportunities|apply)\b/i.test(t) && !A_FIRM.test(t);
    const at = parts.map((t, i) => (is(t) ? i : -1)).filter((i) => i >= 0);
    const role = at.length ? parts.slice(at[0], at.at(-1) + 1).join(' - ') : '';
    return role.length <= 120 ? role : '';
  }

  /**
   * The towns of a list that the job's location line names, one option each: Cirrus Logic's "Edinburgh, Scotland; Newbury,
   * England" names both of its [Edinburgh | Newbury | Either of the above], known to the map of cities or not.
   */
  function jobTowns(ctx) {
    let line = ` ${U.normalize((ctx && ctx.jobLocation) || '')} `;
    const towns = new Map();
    const read = ((ctx && ctx.options) || []).map((o) => [U.normalize(String(o.text || '').split(/[,(]/)[0]), o]);
    // The longest first, each read once: a job in New York is not in York.
    for (const [town, o] of read.sort((a, b) => b[0].length - a[0].length)) {
      if (town.length < 3 || /\b(remote|hybrid|office|on ?site|home|other|any)\b/.test(town)) continue;
      const known = JTF.geo.placesNamed(town);
      const city = known.find((pl) => pl.type === 'metro');
      const key = city ? `${city.country} ${city.metro}` : town;
      if (towns.has(key) || !line.includes(` ${town} `)) continue;
      line = line.split(` ${town} `).join(' | ');
      if (!known.length || city) towns.set(key, o);
    }
    return [...towns.values()];
  }

  // "Your second choice office" (Ashton Fire): which of the ranks a question is about.
  const RANKS = ['first', 'second', 'third', 'fourth'].map(
    (w, i) => new RegExp(`\\b(${w}|${i + 1}(st|nd|rd|th)) (choice|preference|preferred)\\b`),
  );
  const rankAsked = (q) => RANKS.findIndex((re) => re.test(q || ''));

  const JOB_LEVEL =
    /\b(intern(ship)?s?|placement|apprentice(ship)?|trainee|graduate|junior|senior|sr|jr|lead|principal|staff|head|director|manager|associate|i{2,3}|iv|v|part time)\b/;

  /**
   * "Position You Are Applying For": the page's own job, or the option of a list that its title names, else its address
   * (Beltways' "Software Engineer" at /careers/software-engineer-intern); else yours.
   */
  function applyingFor(p, ctx) {
    const list = (ctx.options || []).filter((o) => !JTF.matcher.isPlaceholder(U.normalize(o.text)));
    if (!list.length) return val(roleOf(ctx.pageTitle));
    const namedIn = (text) => {
      const words = ` ${U.normalize(text)} `;
      return list
        .filter((o) => / /.test(U.normalize(o.text)) && words.includes(` ${U.normalize(o.text)} `))
        .sort((a, b) => b.text.length - a.text.length);
    };
    const [titled] = namedIn(ctx.pageTitle || '');
    if (titled) return val(titled.text);
    const path = String(ctx.pageUrl || '')
      .replace(/^\w+:\/\/[^/]*|[?#].*$/g, '')
      .split('/')
      .filter(Boolean);
    const slug = path.slice(-2).join(' / ');
    const placed = namedIn(slug);
    if (!placed.length) return null;
    // "/senior-software-engineer" is not their "Software Engineer", nor is "/software-engineer-intern".
    const name = U.normalize(placed[0].text);
    const more = JOB_LEVEL.test(` ${U.normalize(slug)} `.replace(` ${name} `, ' '));
    return !more && placed.every((o) => name.includes(U.normalize(o.text))) ? val(placed[0].text) : null;
  }

  // What a list calls each currency, by the countries that use it.
  const CURRENCIES = [
    ['GB', 'GBP', '£', 'British Pound', 'Pound Sterling', 'Pounds'],
    ['US', 'USD', '$', 'US Dollar', 'US Dollars', 'American Dollar'],
    ['IE DE FR NL BE ES IT PT AT FI LU GR CY MT SK SI EE LV LT HR', 'EUR', '€', 'Euro', 'Euros'],
    ['CH LI', 'CHF', 'CHF', 'Swiss Franc'],
    ['CA', 'CAD', 'C$', 'Canadian Dollar'],
    ['AU', 'AUD', 'A$', 'Australian Dollar'],
    ['NZ', 'NZD', 'NZ$', 'New Zealand Dollar'],
    ['HK', 'HKD', 'HK$', 'Hong Kong Dollar'],
    ['SG', 'SGD', 'S$', 'Singapore Dollar'],
    ['JP', 'JPY', '¥', 'Japanese Yen', 'Yen'],
    ['CN', 'CNY', 'RMB', 'Chinese Yuan', 'Renminbi'],
    ['IN', 'INR', '₹', 'Indian Rupee'],
    ['AE', 'AED', 'AED', 'UAE Dirham'],
    ['SE', 'SEK', 'SEK', 'Swedish Krona'],
    ['NO', 'NOK', 'NOK', 'Norwegian Krone'],
    ['DK', 'DKK', 'DKK', 'Danish Krone'],
    ['PL', 'PLN', 'zł', 'Polish Zloty'],
  ];

  /** The currency your salary is in ("£30,000"), else the job's country's, else, with no place given, your own country's. */
  function salaryCurrency(p, ctx) {
    const said = String(p.job.salary || '');
    const own = CURRENCIES.filter(
      ([, code, sign]) => new RegExp(`\\b${code}\\b`, 'i').test(said) || said.trim().startsWith(sign),
    );
    const home = JTF.geo.findCountry(p.address.country);
    const codes = jobCountries(ctx).length ? jobCountries(ctx) : home ? [home[0]] : [];
    const rows = own.length ? own : CURRENCIES.filter(([where]) => codes.some((c) => where.split(' ').includes(c)));
    if (rows.length !== 1) return null;
    const [, code, ...names] = rows[0];
    return val(code, {
      candidates: [code, ...names.filter((n) => n !== '$')],
      named: new RegExp(`\\b${code.toLowerCase()}\\b`),
      fallback: ['Other Currency', 'Other'],
    });
  }

  /**
   * The step of a scale between two offices ("25: I prefer Chicago, but am willing to work in New York"): the one your
   * preferred locations put first, and only that one when you wouldn't move for the other. Yours when they name neither.
   */
  function placeScale(p, ctx) {
    const mine = (listVal(p.job.locations)?.items || []).map(
      (t) => JTF.geo.placesIn(t).find((pl) => pl.type === 'metro')?.metro,
    );
    const cities = (t) => [
      ...new Set(
        JTF.geo
          .placesNamed(t)
          .filter((pl) => pl.type === 'metro')
          .map((pl) => pl.metro),
      ),
    ];
    const steps = (ctx.options || []).map((o) => {
      const t = U.normalize(o.text);
      const [liked] = /\bno preference\b/.test(t) ? [] : cities(t.split(/ (?:but|and|although) /)[0]);
      return { o, cities: cities(t), liked, only: /\bonly\b/.test(t) };
    });
    const both = [...new Set(steps.flatMap((s) => s.cities))];
    const rank = (city) => (mine.indexOf(city) + mine.length + 1) % (mine.length + 1);
    const [first, second] = both.sort((a, b) => rank(a) - rank(b));
    if (both.length !== 2 || rank(first) === mine.length) return null;
    const move = rank(second) < mine.length || JTF.matcher.canonicalOf(p.job.relocate) === 'yes';
    if (!move && JTF.matcher.canonicalOf(p.job.relocate) !== 'no') return null;
    const step = steps.filter((s) => s.liked === first && s.only === !move);
    return step.length === 1 ? val(step[0].o.text) : null;
  }

  /** The page is an internship's: its own title, or the question, says so. */
  const internship = (ctx) =>
    /\b(intern(ship)?|placement|summer (analyst|associate)|spring week|off cycle)s?\b/.test(
      `${ctx.question || ''} ${U.normalize(ctx.pageTitle || '')}`,
    );

  /**
   * "Which intake would you be looking to join?" [January intake | September intake] (Menzies), "Which cohort are you
   * applying for?" [Spring 2027 | Summer 2027 | …] (Onyx): the first one from the date you can start, within half a year of it.
   * A job that isn't an internship also waits for your degree. Yours where the job's own title is of another year, or the list
   * says "Not applicable" and nothing says what you applied for (Beltways' "INTERNSHIP COHORT").
   */
  function intake(p, ctx) {
    const start = U.parseDate(p.job.startDate);
    if (!start?.month || !CHOICE.includes(ctx.kind)) return null;
    const list = (ctx.options || []).filter((o) => !JTF.matcher.isPlaceholder(U.normalize(o.text)));
    if (!list.length) return Object.assign(dateVal(p.job.startDate, null, 9), { earliest: true });
    const month = (d) => d.year * 12 + (d.month || 6) - 1;
    const intern = internship(ctx);
    if (!intern && list.some((o) => /^(not applicable|n a|none)$/.test(U.normalize(o.text)))) return null;
    const ends = (p.education || []).map((e) => U.parseDate(e.endDate)).filter(Boolean);
    const from = Math.max(month(start), ...(intern ? [] : ends.map(month)));
    const spans = list.map((o) => {
      const t = U.normalize(o.text);
      const span = JTF.matcher.optionSpan(o.text);
      if (span || /\d/.test(t)) return { o, span };
      // A month and no year: the next one there is.
      const named = JTF.matcher.optionSpan(`${t.replace(/\b(intake|cohort|start|starters?|term)\b/g, '').trim()} 2000`);
      if (!named) return { o };
      const late = Math.ceil((from - named[1]) / 12) * 12;
      return { o, span: [named[0] + late, named[1] + late] };
    });
    const said = (U.normalize(ctx.pageTitle || '').match(/\b20\d\d\b/g) || []).map(Number);
    if (said.length && !said.includes(Math.floor(from / 12))) return null;
    const open = spans
      .filter(({ span }) => span && span[1] >= from && span[0] <= from + 6)
      // One that has begun by a day it names ("Summer 2027 (May 10th - August 20th, 2027)") is too early.
      .filter(({ span }) => !span.day || span[0] > from || (span[0] === from && span.day >= (start.day || 1)))
      .sort((a, b) => Math.max(a.span[0], from) - Math.max(b.span[0], from) || a.span[1] - b.span[1]);
    return open.length ? val(open[0].o.text) : null;
  }

  /** "12 weeks" from the day you can start, as a date; null without both. */
  function internshipEnd(p, ctx) {
    const start = U.parseDate(p.job.startDate);
    const m = U.normalize(p.job.internshipLength).match(/^(\d+) ?(week|month|year)s?$/);
    if (!start?.day || !m) return null;
    const last = new Date(Date.UTC(start.year, start.month - 1, start.day - (m[2] === 'week' ? 3 : 1)));
    if (m[2] === 'week') last.setUTCDate(last.getUTCDate() + 7 * m[1]);
    else last.setUTCMonth(last.getUTCMonth() + m[1] * (m[2] === 'year' ? 12 : 1));
    return dateVal(last.toISOString().slice(0, 10), ctx.part);
  }

  // OCU's "Do you have a valid UK driving licence or do you plan on obtaining one before you start?", Curtins' "…or are
  // you working towards obtaining one?" [Yes | Currently learning | No].
  const LEARNER = /\b(learning|learner|provisional|working towards|taking lessons)\b/;
  const LICENCE_PLAN = /\bor\b.{0,20}\b(plan|planning|intend|willing|expect|able)\b/;

  /** From "Full", "Provisional" or "No": a plan to get one, or a car to go with it, is yours to say. */
  function drivingLicence(p, ctx) {
    const have = U.normalize(p.job.drivingLicence);
    if (!have) return null;
    const q = ctx.question || '';
    const learner = optionTexts(ctx).some((n) => LEARNER.test(n));
    if (have === 'full') return /\b(vehicle|car|transport)\b/.test(q) ? null : val('Yes');
    if (have !== 'provisional') return LICENCE_PLAN.test(q) ? null : val('No');
    if (learner) return val('Provisional', { named: LEARNER, canonical: null });
    return val(LICENCE_PLAN.test(q) || LEARNER.test(q) ? 'Yes' : 'No');
  }

  // One test for both the referral question and its follow-up. A blank source proves neither.
  const REFERRED = /\b(referr\w*|refer|employee|friend|colleague|relative|family)\b/;
  const EVENT_SOURCE =
    /\b(events?|fairs?|societ(y|ies)|campus|universit(y|ies)|careers? (service|office)|presentations?)\b/;
  /**
   * Where you heard of the job: what you wrote, else where it was opened from (`heardFrom`, lib/employer.js), else the
   * LinkedIn a new profile starts with.
   */
  function heardAt(p, ctx) {
    const own = String(p.job.referralSource || '').trim();
    return (own && !(p.job.referralDefault && own === 'LinkedIn') ? own : ctx?.heardFrom) || own;
  }
  function referred(p, ctx) {
    const source = U.normalize(heardAt(p, ctx));
    return source ? REFERRED.test(source) : null;
  }

  // A total internship count cannot answer a question restricted to a type of firm or the field of this opening.
  // Negative answers require an explicit statement. Leave contradictory or incomplete evidence for review.
  function roleEvidence(p, ctx, matches, positive, negative) {
    for (const e of p.experience || []) {
      if (!matches(U.normalize(e.title))) continue;
      if (negative) return null;
      const { start, end, nowM } = P.jobPeriod(e, ctx.today);
      if (e.company?.trim() && !e.current && start != null && end != null && start <= end && end < nowM)
        positive = true;
    }
    if (positive === negative) return null;
    // "No, I have never worked" goes beyond "No" to an internship in a particular field.
    const answer = positive ? 'Yes' : 'No';
    return optionTexts(ctx).includes(U.normalize(answer)) ? val(answer, { canonical: null }) : null;
  }

  // Use whole statements only. "I have no experience ... yet, but ..." needs a person to interpret it.
  const statements = (p) =>
    [p.job?.experienceNotes, p.summary]
      .join('\n')
      .split(/[.!?;\n]/)
      .map((s) => U.normalize(s));

  function tradingInternship(p, ctx) {
    const facts = statements(p);
    const positive = facts.some((s) => /^i ((have|ve) )?interned at a (prop|proprietary) trading firm$/.test(s));
    const negative = facts.some((s) =>
      /^i ((have|ve) )?never interned at a (prop|proprietary) trading firm$|^(i have )?no (prop|proprietary) trading internship experience$/.test(
        s,
      ),
    );
    return roleEvidence(
      p,
      ctx,
      (t) => /^(summer |winter )?(prop|proprietary) trading (summer |winter )?intern(ship)?$/.test(t),
      positive,
      negative,
    );
  }

  // Only compare an unambiguous role in the posting with the same discipline in a completed role.
  const DISCIPLINES =
    /\b(software engineer(?:ing)?|information security|cyber ?security|data scien(?:ce|tist)|quantitative research|equity research|investment banking)\b/g;
  function discipline(title) {
    const names = U.normalize(title).match(DISCIPLINES);
    if (names?.length !== 1) return null;
    return names[0]
      .replace(/^software engineer$/, 'software engineering')
      .replace(/^data scientist$/, 'data science')
      .replace(/^cyber security$/, 'cybersecurity');
  }

  function relatedExperience(p, ctx) {
    const target = discipline(ctx.pageTitle);
    if (!target || /\b(recruiter|recruitment|sales|marketing)\b/.test(U.normalize(ctx.pageTitle))) return null;
    const facts = statements(p);
    const positive = facts.some((s) => {
      const completed = s.match(/^i ((have|ve) )?completed an? (.+) (internship|apprenticeship)$/);
      return completed && completed[3] === target && ctx.question.includes(completed[4]);
    });
    const negative = facts.some((s) => {
      const stated = s.match(/^(?:i have )?no (.+?) (?:work |professional )?experience$/);
      return stated && stated[1].split(/ (?:and|or) /).includes(target);
    });
    const comparable = /\bcomparable work experience\b/.test(ctx.question);
    return roleEvidence(
      p,
      ctx,
      (title) => {
        if (discipline(title) !== target) return false;
        const rest = title.replace(DISCIPLINES, '').trim().replace(/\s+/g, ' ');
        if (/^(summer |winter )?((analyst|engineer|researcher) )?(summer |winter )?intern(ship)?$/.test(rest))
          return true;
        if (/\bapprenticeship\b/.test(ctx.question) && /^(\w+ )?apprentice(ship)?$/.test(rest)) return true;
        return comparable && /^(engineer|analyst|researcher)?$/.test(rest);
      },
      positive,
      negative,
    );
  }

  const OVER_18 =
    /\b(at least|over|above|reached|older than) (the age of )?(18|eighteen)\b|\b(18|eighteen) (years )?(old |of age )?(or|and) (over|above|older)\b/;

  /**
   * "Are you over 18?", and "Are you under 18?" the other way round. Atlas SP's "If you are under the age of 18, please
   * state your age" asks nothing of anyone older; "Will you be 18 or over by April 2027?" of someone who isn't yet is
   * their birthday's to say. Accenture's "For individuals under the age of 18, we have to confirm that they are legally
   * entitled to work. Are you at least 18 years of age?" asks the second.
   */
  function over18(p, ctx) {
    const v = val(p.job.over18);
    const q = ctx.question || '';
    if (!v || (v.canonical !== 'yes' && v.canonical !== 'no')) return v;
    if (/^if you (are|re) (under|below|not)\b/.test(q)) return null;
    // "Are you of required legal drinking age?": 21 in the US, by your date of birth; 18 here.
    if (/\bdrinking age\b/.test(q)) {
      const there = jobCountries(ctx);
      if (there.length !== 1) return null;
      if (there[0] !== 'US' || v.canonical === 'no') return v;
      const born = U.parseDate(p.personal.dob);
      const now = ctx.today || new Date();
      if (!born || !born.month) return null;
      const months = (now.getFullYear() - born.year) * 12 + now.getMonth() + 1 - born.month;
      return months === 252 ? null : val(months > 252 ? 'Yes' : 'No');
    }
    if (!OVER_18.test(q) && /\b(under|below|younger than|less than) (the age of )?(18|eighteen)\b/.test(q))
      return val(v.canonical === 'yes' ? 'No' : 'Yes');
    return v.canonical === 'no' && /\bwill you\b/.test(q) ? null : v;
  }

  // What each type of field is filled with.
  Object.assign((P.DEFS = P.DEFS || {}), {
    // "Are you a US citizen (or lawful permanent resident)?": yes from your nationality; no when the
    // question names another country and nothing else; left for you when residency could still make it yes.
    citizen: {
      label: 'Citizenship (yes/no)',
      // No path: a "Yes" here must never be learnt as your nationality.
      get(p, ctx) {
        const mine = JTF.geo.citizenWords(p.personal.nationality);
        if (!mine.length) return null;
        const q = ' ' + (ctx.question || '') + ' ';
        if (mine.some((w) => q.includes(' ' + w + ' '))) return val('Yes');
        // "Are you a citizen of the country where this job is based?" asks about the job's country; a question that
        // names none and has no job country to go by stays unanswered.
        if (!JTF.geo.nationalitiesNamed(q).length) {
          const there = jobCountries(ctx);
          if (!there.length) return null;
          const mineCodes = JTF.geo.nationalities(p.personal.nationality).map((row) => row[0]);
          if (there.some((c) => mineCodes.includes(c))) return val('Yes');
        }
        if (!/permanent resident|green card|asylee|refugee|resident/.test(q)) return val('No');
        // Solomon Partners' "Are you a US citizen or primary resident?": No too for someone who lives elsewhere and has no
        // right to work there.
        const where = noRightIn(p, ctx);
        const home = JTF.geo.findCountry(p.address.country);
        return where && home && home[0] !== where.code ? val('No') : null;
      },
    },
    // FT Partners' "Do you hold one of the following:" [US Citizen | H-1B | Green Card | TN Visa | … | Other]: your
    // citizenship where it is listed, else the "Other", never a visa you don't have. Which one someone with the right to
    // work there holds isn't in the profile. The box after its "Other" explains.
    'job.statusHeld': {
      label: 'Citizenship or visa held',
      get(p, ctx) {
        const v = P.DEFS.nationality.get(p);
        if (!v) return null;
        if (LONG_TEXT.includes(ctx.kind)) {
          const demonym = (JTF.geo.demonyms(v.iso2 || '')[0] || '').replace(/^./, (c) => c.toUpperCase());
          const why = elsewhere(p, { ...ctx, question: 'please explain', options: null }, 'authorized');
          return demonym ? val([`${demonym} citizen.`, why && why.text].filter(Boolean).join(' ')) : null;
        }
        const there = [...new Set(optionTexts(ctx).flatMap((t) => JTF.geo.nationalitiesNamed(t)))].map((x) =>
          Array.isArray(x) ? x[0] : x,
        );
        const mine = JTF.geo.workRights(workCountries(p));
        const own = JTF.geo.nationalities(p.personal.nationality).map((row) => row[0]);
        if (there.some((c) => mine.has(c) && !own.includes(c))) return null;
        // A plain "Citizen" beside "Permanent resident" and "Visa holder" is the job's country's.
        const asked = countriesAsked(ctx.question, null).codes;
        const at = asked.length ? asked : jobCountries(ctx);
        const plain = optionTexts(ctx).find((t) => /^(i am |yes i am )?(a |an )?citizen$/.test(t));
        if (plain && at.length === 1 && own.includes(at[0])) return val(plain);
        // "Visa status" over [US Citizen | Green Card | F-1 OPT | H-1B | Not authorized], for someone with no right there.
        const none = ['Not authorized', 'Not authorised', 'No work authorization', 'None of these', 'None'];
        // (…or over statuses of a country you have no right in, wherever the job is.)
        const notThere = mine.size > 0 && there.length > 0 && !there.some((c) => mine.has(c));
        return notThere || noRightIn(p, ctx) ? { ...v, fallback: [...none, ...v.fallback] } : v;
      },
    },
    // Both carry whether you need sponsorship, for options like "Yes, will require sponsorship".
    // A question naming a country you can't work in gets "No" / "Yes, I'd need sponsorship", whatever you said for home.
    // A question naming no country is about the job's ("…in the country where this role is based?").
    'job.authorized': {
      label: 'Authorized to work',
      path: 'job.authorized',
      get: authorized,
    },
    'job.sponsorship': {
      label: 'Requires sponsorship',
      path: 'job.sponsorship',
      get(p, ctx) {
        const differ = placesDiffer(p, ctx);
        if (differ) return differsSentence(p, ctx, differ);
        return (
          elsewhere(p, ctx, 'sponsorship') ||
          workStatus(p, ctx) ||
          sponsorAware(val(p.job.sponsorship), p, 'sponsorship')
        );
      },
    },
    'job.visa': { label: 'Holds a visa (yes/no)', get: visaHeld },
    'job.permanentRight': { label: 'Can stay permanently', get: permanentRight, derived: true },
    // "If yes, please explain" after "Will you require sponsorship?": the sentence, for a job where you have no right to
    // work. What else a Yes could mean (a visa that runs out) your profile's other answers say, not this.
    'job.sponsorshipDetails': {
      label: 'Why you need sponsorship',
      get: (p, ctx) => elsewhere(p, { ...ctx, question: 'please explain' }, 'sponsorship'),
      derived: true,
    },
    // Bridgewater's "…would require you to depart the United States…? If no, write N/A": bound by nothing where you hold
    // no visa. One you do hold is yours to speak for.
    'job.visaConditions': {
      label: 'Visa conditions',
      get(p, ctx) {
        const held = visaHeld(p, { ...ctx, options: null });
        return held && held.canonical === 'no' ? otherwiseVal(ctx) || held : null;
      },
    },
    'job.visaDetails': { label: 'Visa details', get: visaDetails, derived: true },
    'job.treatyVisa': { label: 'Visas open to your nationality', get: treatyVisa, derived: true },
    'job.workCountries': {
      label: 'Countries with the right to work',
      path: 'job.workCountries',
      get: (p) =>
        listVal(
          workCountries(p)
            .map((code) => JTF.geo.findCountry(code)[2])
            .join(', '),
        ),
    },
    'job.rightType': { label: 'Type of right to work', get: rightType, derived: true },
    'personal.dualNationality': { label: 'Dual nationality (yes/no)', get: dualNationality, derived: true },
    // "Are you located in London?" / "Are you based in the UK?": from your address (Glasgow is in the UK, not London).
    'location.in': {
      label: 'Lives in the place asked about',
      get(p, ctx) {
        const here = livesIn(p, JTF.geo.placesNamed(ctx.question || ''));
        return here == null ? null : val(here ? 'Yes' : 'No');
      },
    },
    // "Are you able to commute into our London office?": yes from the same city or the towns around it.
    'location.commute': {
      label: 'Can commute to the office',
      get(p, ctx) {
        // A metro area alone cannot establish an exact travel time or distance.
        if (/\b(minutes?|mins?|hours?|hrs?|miles?|kilomet(er|re)s?|km)\b/.test(ctx.question || '')) return null;
        const places = placesAsked(ctx);
        // In "Houston, Texas" the state qualifies the city. A separate region without a known
        // city (possibly another office) still leaves the journey uncertain.
        const cities = places.filter((place) => place.type === 'metro');
        const destinations = places.filter(
          (place) =>
            place.type === 'metro' ||
            !cities.some((city) => city.country === place.country && (!place.region || city.region === place.region)),
        );
        const near = livesIn(p, destinations, true);
        // "Are you able to commute into our Rowayton, CT and/or New York, NY offices?" of someone who would move there:
        // Yes. "Do you live within commuting distance…?" goes by where you live now.
        // Nor "Are you located in the tri-state area and able to commute into the NYC office 2x a week?" (Ro), which asks both.
        const moving =
          near !== true &&
          !/\b(are|do) you (currently |already )?(located|living|live|based|reside|residing)\b/.test(
            ctx.question || '',
          ) &&
          JTF.matcher.canonicalOf(p.job.relocate) === 'yes' &&
          (destinations.length || /\b(our|the) (office|hq|headquarters|site)\b/.test(ctx.question || '')) &&
          /\b(able|willing|happy|prepared) to commute\b|\bcomfortable (with )?(commuting|(the|this|a) commute)\b/.test(
            ctx.question || '',
          );
        if (moving) return val('Yes');
        return near == null ? null : val(near ? 'Yes' : 'No');
      },
    },
    'job.workIn': { label: 'Willing to work in the place asked about', get: workThere },
    'job.onsite': {
      label: 'Happy to work in the office / on site',
      path: 'job.onsite',
      get: (p, ctx) => workPattern(p, ctx, p.job.onsite),
    },
    'job.afterInternship': {
      label: 'Free for full-time work after the internship',
      get: afterInternship,
      derived: true,
    },
    'job.internshipLength': {
      label: 'Preferred internship length',
      path: 'job.internshipLength',
      get: internshipLength,
    },
    'job.salaryCurrency': { label: 'Currency of your salary', path: 'job.salary', get: salaryCurrency },
    'job.placeScale': { label: 'One office over another', path: 'job.locations', get: placeScale },
    'job.applyingFor': { label: 'Job applied for', get: applyingFor, derived: true },
    // A contact form's "Enquiry Type" where your CV goes in too: an application, whatever the list calls it.
    'job.enquiry': {
      label: 'Type of enquiry',
      derived: true,
      get(p, ctx) {
        const words =
          /\b(job|careers?|recruitment|employment|vacanc(y|ies)|appl(y|ication|ications)|internships?|join us|work with us)\b/;
        const found = (ctx.options || []).find((o) => words.test(U.normalize(o.text)));
        return found ? val(found.text) : null;
      },
    },
    'job.intake': { label: 'Intake or cohort', path: 'job.startDate', get: intake },
    'job.internshipEnd': { label: 'Internship end date', path: 'job.internshipLength', get: internshipEnd },
    // Ashton Fire's "What dates are you looking to complete your internship?": from the day you can start, to the end of
    // your length of one when you gave it.
    'job.internshipDates': {
      label: 'Internship dates',
      path: 'job.startDate',
      get(p, ctx) {
        const month = (d) => U.monthName(d.month).replace(/^./, (c) => c.toUpperCase());
        const words = (v) => v?.date?.month && `${v.date.day || ''} ${month(v.date)} ${v.date.year}`.trim();
        const [from, to] = [dateVal(p.job.startDate), internshipEnd(p, {})].map(words);
        return from ? val(to ? `${from} to ${to}` : `From ${from}`) : null;
      },
    },
    'job.drivingLicence': { label: 'Driving licence', path: 'job.drivingLicence', get: drivingLicence },
    'job.adjustments': {
      label: 'Adjustments needed in the recruitment process',
      path: 'job.adjustments',
      get(p, ctx) {
        const v = val(p.job.adjustments);
        // "If you have a disability… please let us know" wants to hear what they are, which a bare Yes doesn't say.
        const what = LONG_TEXT.includes(ctx?.kind) && /\bif you (have|require|need)\b/.test(ctx.question || '');
        return what && /^(yes|y|true)$/i.test(v?.text || '') ? null : v;
      },
    },
    'job.relocate': { label: 'Willing to relocate', path: 'job.relocate', get: relocation },
    'job.over18': { label: 'Over 18', path: 'job.over18', get: over18 },
    'job.salary': {
      label: 'Salary expectation',
      path: 'job.salary',
      // The second box of a range, "to": the top of yours ("£30,000 – £35,000").
      get: (p, ctx) =>
        numberVal((ctx.part === 'to' && String(p.job.salary || '').split(/\s*(?:[-–—]|\bto\b)\s*/)[1]) || p.job.salary),
    },
    'job.tradingInternship': {
      label: 'Internship at a proprietary trading firm',
      get: tradingInternship,
      derived: true,
    },
    'job.relatedExperience': { label: 'Completed experience in the field', get: relatedExperience, derived: true },
    'job.employmentObligations': {
      label: 'Notice period and non-compete',
      derived: true,
      get(p) {
        const period = String(p.job.noticePeriod || '').trim();
        const restriction = String(p.job.nonCompete || '').trim();
        if (!period || !restriction) return null;
        if (noticeVal(period)?.weeks === 0 && /^(no|none)$/.test(U.normalize(restriction)))
          return val('I have no notice period or non-compete agreement.');
        return val(`Notice period: ${period}. Non-compete: ${restriction}`);
      },
    },
    'job.noticePeriod': {
      label: 'Notice period',
      path: 'job.noticePeriod',
      // Octopus' "When would you be available to start in this position? Or what's the length of your notice period?": the
      // date answers both, when you gave one.
      get: (p, ctx) =>
        // …and Actica's "What is your Availability and/or Notice Period?".
        (/^when (would|will|are|can|could) you\b.{0,25}\b(start|begin|join)\b|^(what is )?(your )?availability\b/.test(
          ctx.question || '',
        ) &&
          dateVal(p.job.startDate, ctx.part)) ||
        noticeChoice(noticeIn(noticeVal(p.job.noticePeriod), ctx), p, ctx),
    },
    'job.nonCompete': {
      label: 'Non-compete / notice period',
      path: 'job.nonCompete',
      get(p, ctx) {
        // "Non-compete/Notice period comments" asks for both in one box.
        const nonCompete = String(p.job.nonCompete || '').trim();
        const notice = /\bnotice\b/.test(ctx.question || '') ? String(p.job.noticePeriod || '').trim() : '';
        // Xantium's "If applicable, please share any Notice Period, Garden Leave, and/or Non-Compete lengths…".
        const some = [nonCompete, notice].filter((a) => a && !nothingToList(a, ctx));
        if (!some.length && nonCompete) return listedOr(nonCompete, ctx);
        if (nonCompete && notice && LONG_TEXT.includes(ctx.kind))
          return val(`${nonCompete.replace(/[.\s]+$/, '')}. Notice period: ${notice}`);
        return val(nonCompete || notice);
      },
    },
    // "Please rank your location preference: Austin, Chicago, Greenwich, Houston, New York" in a text box names its own
    // list: only the places you prefer that it names, else nothing.
    'job.locations': {
      label: 'Preferred locations',
      path: 'job.locations',
      get(p, ctx) {
        let v = listVal(p.job.locations);
        const at = (item) => JTF.geo.placesIn(item).filter((pl) => pl.type === 'metro');
        const same = (a, b) => a.some((x) => b.some((y) => x.country === y.country && x.metro === y.metro));
        // Squarepoint's "Preferred Squarepoint Office Location (London only)" over every office: London, where you'd take it.
        const only = /\bonly$/.test(ctx.question || '') ? at(ctx.question) : [];
        // OCU's "In addition to the location of this role are there any other locations you would consider working in?".
        // …and Jump's "Other than the location posted for this role, please indicate which other locations…".
        // IMC's "What is your preferred work location?" on its job in Amsterdam: there, where you would move, and yours
        // for its "…any other IMC locations you'd consider?".
        const jobAt = at(ctx.jobLocation || '');
        // Cirrus Logic's job is in Edinburgh and in Newbury, which the map doesn't have: which of them is yours to say, or
        // its "Either of the above" of someone who would move to one.
        const several = jobTowns(ctx).length > 1;
        const oneCity = jobAt.length > 0 && !several && jobAt.every((pl) => same([pl], [jobAt[0]]));
        const there =
          v && oneCity && CHOICE.includes(ctx.kind) && !only.length && U.normalize(p.job.relocate) !== 'no'
            ? v.items.find((item) => same(at(item), jobAt)) ||
              ((ctx.options || []).find((o) => same(at(o.text || ''), jobAt)) || {}).text
            : null;
        const besides =
          /\b(in addition to|other than) the location (of|posted for|listed for) (this|the) (role|job|position)\b/.test(
            ctx.question || '',
          )
            ? at(ctx.jobLocation || '')
            : [];
        if (there && !besides.length && ctx.part !== 'otherLocations') {
          const items = [there, ...v.items.filter((item) => item !== there)];
          v = Object.assign({}, v, { text: items.join(', '), items });
        }
        if (v && (only.length || besides.length))
          v = listVal(
            v.items.filter((item) => (only.length ? same(at(item), only) : !same(at(item), besides))).join(', '),
          );
        // Ashton Fire's "Please indicate your first / second choice office location": that one of yours, or nothing. A
        // "Primary Location of Interest" or "your top location preference" is your first.
        const top = /\b(primary|top) (location|office|choice|preference)\b/.test(ctx.question || '');
        const ranked = rankAsked(ctx.question);
        const nth = ranked < 0 && top ? 0 : ranked;
        // Counted among those the list has: Point72 has no London, so New York is your first there, and its second is
        // "N/A - Only interested in 1st choice", never New York again.
        const has = (item) => JTF.matcher.matchOption(ctx.options, val(item)) >= 0;
        const offered = v && nth >= 0 && (ctx.options || []).length ? v.items.filter(has) : [];
        if (offered.length && !offered[nth]) {
          const none = ctx.options.find((o) =>
            /^(n a|none|no)\b.*\bonly interested in\b/.test(U.normalize(o.text || '')),
          );
          return none ? val(none.text, { canonical: null }) : null;
        }
        if (v && nth >= 0) v = offered[nth] || v.items[nth] ? listVal(offered[nth] || v.items[nth]) : null;
        // Qube's "Are you open to considering other locations?" after your first and second: not your first again.
        else if (
          v &&
          v.items.length > 1 &&
          ctx.part !== 'otherLocations' &&
          /\bopen to considering other locations\b/.test(ctx.question || '')
        )
          v = listVal(v.items.slice(1).join(', '));
        if (v && ctx.part === 'otherLocations') {
          if (!ctx.previousLocation) return null;
          const selected = [{ text: ctx.previousLocation }];
          const other = v.items.filter((item) => JTF.matcher.matchOption(selected, val(item)) < 0);
          // Qube's list has neither New York nor any other of yours but the one above: its "None of above", never that
          // one again.
          if ((ctx.options || []).length && !other.some(has)) {
            const none = ctx.options.find((o) =>
              /^(none|no other|n a|not applicable)\b/.test(U.normalize(o.text || '')),
            );
            return none ? val(none.text, { canonical: null }) : null;
          }
          v = listVal(other.join(', '));
        }
        // FDM's "Which FDM Location…?" [Canada | Ireland | UK | USA | None]: London's country when the list has no
        // city of yours (its own nation only: never "Scotland" for London).
        if (v && CHOICE.includes(ctx.kind)) {
          // …and Tudor's "Choose one of our office locations." under a list that would take several.
          const limit = `${ctx.question || ''} ${ctx.help || ''}`.match(
            /\b(?:(?:up to|at most|maximum of|no more than) (\d+|one|two|three|four|five)|(?:choose|select|pick|tick)(?: only| just)? (one|two|three))\b(?! (?:(?:and )?or (?:more|multiple|several|many|all|both|two|three)|(?:of )?more)\b)/,
          );
          v.places = true;
          const most = limit && (limit[1] || limit[2]);
          if (most) v.maxChoices = { one: 1, two: 2, three: 3, four: 4, five: 5 }[most] || +most;
          const places = v.items.flatMap((item) => JTF.geo.placesIn(item)).filter((pl) => pl.type === 'metro');
          const nations = /^(England|Scotland|Wales|Northern Ireland)$/;
          v.fallback = [
            ...new Set(
              places.flatMap((pl) => [
                ...(pl.region && !/^[A-Z]{2}$/.test(pl.region) ? [pl.region] : []),
                ...JTF.geo.countryCandidates(pl.country).filter((c) => !nations.test(c) && c !== pl.country),
              ]),
            ),
            ...(several && /^y/i.test(p.job.relocate) ? ['Either of the above', 'Either', 'No preference'] : []),
          ];
        }
        const named = JTF.geo.placesNamed(ctx.question || '').filter((pl) => pl.type === 'metro');
        if (!v || !LONG_TEXT.includes(ctx.kind) || named.length < 2) return v;
        const q = ' ' + (ctx.question || '') + ' ';
        const listed = v.items.filter(
          (item) =>
            q.includes(' ' + U.normalize(item) + ' ') ||
            JTF.geo.placesIn(item).some((pl) => pl.type === 'metro' && named.some((n) => n.metro === pl.metro)),
        );
        return listed.length ? listVal(listed.join(', ')) : null;
      },
    },
    'job.clearance': {
      label: 'Security clearance held',
      path: 'job.clearance',
      get(p, ctx) {
        const held = String(p.job.clearance || '').trim();
        if (!held) return null;
        const none = /^(none|no|n\/?a|not applicable|nil)$/i.test(held);
        // "Do you currently hold an active security clearance?" is yes / no.
        if (/^(do|are|have|is|does) (you|your)\b/.test(ctx.question || '')) return val(none ? 'No' : 'Yes');
        // Clarity's "Current clearance level" [Non-clearable / Clearable / Public Trust / Secret / Top Secret / TS/SCI]:
        // US levels, which take US citizenship, so "Non-clearable" for anyone else who holds none.
        const options = ctx.options || [];
        const levels = options.map((o) => U.normalize(o.text)).join(' | ');
        const nations = JTF.geo.nationalities(p.personal.nationality).map((row) => row[0]);
        const unclearable = options.find((o) => /^(non|not) ?clearable\b/.test(U.normalize(o.text)));
        if (none && unclearable && US_LEVELS.test(levels) && nations.length && !nations.includes('US'))
          return val(unclearable.text);
        return withSpellings(none ? 'None' : held, CLEARANCES);
      },
    },
    'job.clearanceEligible': {
      label: 'Eligible for security clearance',
      path: 'job.clearanceEligible',
      get(p, ctx) {
        const q = (ctx && ctx.question) || '';
        if (DEFENCE_WORK.test(q)) return null;
        // A US clearance takes US citizenship: "Do you presently hold an active U.S. security clearance, or are you
        // eligible to obtain one?" is No for a British student.
        const nations = JTF.geo.nationalities(p.personal.nationality).map((row) => row[0]);
        // General Matter's bare "Clearance Eligibility" on a job in the United States: theirs too.
        const there = jobCountries(ctx);
        const theirs =
          US_CLEARANCE.test(q) ||
          (there.length === 1 &&
            there[0] === 'US' &&
            !/\b(sc|dv|ctc|bpss|developed vetting)\b/.test(q) &&
            countriesAsked(q, null).codes.every((c) => c === 'US'));
        if (theirs && nations.length && !nations.includes('US')) return val('No');
        // Holding one already answers "Do you hold, or are you willing to obtain, SC clearance?".
        const held = String(p.job.clearance || '').trim();
        const holds = !!held && !/^(none|no|n\/?a|not applicable|nil)$/i.test(held);
        const v = holds ? val('Yes') : val(p.job.clearanceEligible);
        if (!v) return v;
        // Eligible, not holding one: "Yes, I'm eligible…", never "Yes, I hold an active … clearance".
        if (!holds)
          v.avoid = (o) =>
            /\b(hold|holds|have|has) (an? )?(active|current|valid)\b|\b(currently|already) hold/.test(o.n);
        // "To meet the eligibility requirements, you must have lived in the UK for the last 5 years and not have spent
        // more than 6 months… outside of the UK": the statement that says it back (matcher.agreeing).
        if (/\b(must|required to|requirements?|eligib\w*)\b/.test(q)) v.requirement = q;
        return v;
      },
    },
    'job.otherOffers': {
      label: 'Other offers / deadlines',
      path: 'job.otherOffers',
      get: (p, ctx) => listedOr(p.job.otherOffers, ctx),
    },
    // "Approximately when do you expect to begin full time employment?": once the degree you are on ends, or from the
    // start date you gave when that is later.
    // Whether you are in process for another of their roles, and which of their other dates suit you: nothing the profile
    // holds. Said so by name (decide.field's `why`), not as a declaration to confirm.
    'job.otherApplications': {
      label: 'Another application with this employer',
      get: () => null,
      leave: true,
      why: 'applications',
      derived: true,
    },
    'job.alternativeDates': {
      label: 'Which of their dates suit you',
      get: () => null,
      leave: true,
      why: 'dates',
      derived: true,
    },
    'job.fullTimeStart': {
      label: 'Full-time employment start',
      get(p, ctx) {
        const now = ctx.today || new Date();
        const months = (d) => d.year * 12 + (d.month || 6) - 1;
        const nowM = now.getFullYear() * 12 + now.getMonth();
        const ends = (p.education || [])
          .map((e) => ({ raw: e.endDate, d: U.parseDate(e.endDate) }))
          .filter((x) => x.d && months(x.d) >= nowM)
          .sort((a, b) => months(b.d) - months(a.d));
        const start = U.parseDate(p.job.startDate);
        const later = ends.length && !(start && months(start) >= months(ends[0].d));
        // Every start of a list that is past both your studies and the date you can start (Optiver's "…Please select all
        // options that apply." [September 2027 | February 2028 | …]).
        if (ctx.kind === 'checkboxes' && (later || start))
          return Object.assign(dateVal(later ? ends[0].raw : p.job.startDate, null, 9), { onwards: true });
        // On an internship's form (Squarepoint, Cloudflare) the date you gave is the internship's: the job after it starts
        // later, when is yours to say. Unless it asks for the time you graduate ("…upon graduation, what is your earliest
        // available start date?").
        const done = /\b(upon|after|following|once you) graduat|\bcompleted with your (schooling|studies)\b/.test(
          ctx.question || '',
        );
        if (
          !later &&
          !done &&
          /\bintern(ship)?s?\b|\breturn offer\b/.test(`${ctx.question || ''} ${U.normalize(ctx.pageTitle || '')}`)
        )
          return null;
        const raw = later ? ends[0].raw : p.job.startDate;
        return dateVal(raw, ctx.part, 9);
      },
    },
    // "Do you require a visitor visa to enter the UK for your interviews?": No for a citizen of a country with the
    // right to work there (the UK, Ireland, the EU's free movement); otherwise left for you.
    'job.visitorVisa': {
      label: 'Visitor visa for interviews',
      get(p, ctx) {
        let { codes } = countriesAsked(ctx.question, null);
        if (!codes.length) codes = jobCountries(ctx);
        const nations = JTF.geo.nationalities(p.personal.nationality).map((row) => row[0]);
        if (codes.length !== 1 || !nations.length) return null;
        return JTF.geo.workRights(nations).has(codes[0]) ? val('No') : null;
      },
    },
    'job.startDate': {
      label: 'Available start date',
      path: 'job.startDate',
      get(p, ctx) {
        const answer = availableAnswer(p.job.startDate, ctx.question, ctx.today);
        // A year of full-time work from July 2027 is open to someone whose studies end by then; for anyone else it depends
        // on whether their course has a placement year.
        if (answer?.canonical === 'yes' && longPlacement(ctx.question) && !studiesOver(p, longPlacement(ctx.question)))
          return null;
        if (answer) return answer;
        // Never offer a raw date against a binary Yes/No question when no specific date was asked about.
        if (CHOICE.includes(ctx.kind) && P.hasYesNoOptions({ options: ctx.options })) return null;
        // The earliest you can start: never an option that starts before it (matcher.bestDate).
        const v = dateVal(p.job.startDate, ctx.part, 9);
        return v && v.date ? Object.assign(v, { earliest: true }) : v;
      },
    },
    // A job site the form doesn't list ("Trackr") still picks its kind ("Online job board"), else "Other". Left
    // blank it is LinkedIn; "-" leaves the question for you.
    'job.referralSource': {
      label: 'How you heard about the job',
      path: 'job.referralSource',
      get(p, ctx) {
        const raw = heardAt(p, ctx);
        if (/^[-–—]+$/.test(raw)) return null;
        // The "Please specify" box after its list: where you heard, as you wrote it.
        if (ctx && ctx.part === 'specify') return val(raw || 'LinkedIn');
        const v = val(raw || 'LinkedIn');
        const words = U.normalize(v.text).split(' ');
        const kind = SOURCE_KINDS.find(([re]) => re.test(words.join(' ')));
        v.candidates = [v.text, ...(kind ? kind[1] : [])];
        // Another job site's own option ("LinkedIn Job Posting", "Handshake Job Posting") is never yours; examples in
        // brackets name no site ("Other Job Board (e.g. University Job Board, etc.)", "Job Board (Indeed, LinkedIn…)").
        if (kind && kind[1] === JOB_SITE) {
          const mine = SOURCE_KINDS[0][0].exec(words.join(' '));
          v.avoid = (o) => {
            // Freeform gives each board its own row, e.g. "Searching a job board (Indeed)".
            // Only a single named site is specific. A list of examples is still generic.
            const qualifier = String(o.text).match(/\(([^()]*)\)\s*$/)?.[1];
            if (qualifier) {
              const label = U.normalize(qualifier);
              const board = /\b(job|jobs) board\s*\(/i.test(o.text);
              if (
                board &&
                !/[,/;&]|\b(and|or|such as|e g|etc|other|others|including|incl|please specify)\b/.test(
                  qualifier.toLowerCase(),
                ) &&
                !/^e g\b/.test(label) &&
                label.replace(/ /g, '') !== words.join('')
              )
                return true;
              const named = (SOURCE_KINDS[0][0].exec(label) || /\blinked ?in\b/.exec(label))?.[0];
              if (named === label && !/^job ?(board|site)$/.test(label) && named !== mine?.[0]) return true;
            }
            const bare = U.normalize(String(o.text).replace(/\([^)]*\)|\b(e\.?g\.?|such as|i\.?e\.?)\b.*$/gi, ' '));
            // "Job Board - LinkedIn" beside DRW's "Job Board - Other" is another site's.
            const name = bare.replace(/\bjob ?(board|site)s?\b/g, ' ');
            const site = SOURCE_KINDS[0][0].exec(name) || /\blinked ?in\b/.exec(name);
            return NOT_A_JOB_SITE.test(bare) || (!!site && (!mine || site[0] !== mine[0]));
          };
        }
        // An option that names it wins over broader ones: "Job Board / LinkedIn", "Social Media (LinkedIn, …)".
        if (words.length <= 3) v.named = new RegExp(`\\b${words.join(' ?')}\\b`);
        const hasJobSiteOption = ((ctx && ctx.options) || []).some((o) =>
          /\b(job board|linked ?in|indeed|glassdoor|handshake|google for jobs|milkround|careers|recruiter|bright network)\b/i.test(
            (o && o.text) || '',
          ),
        );
        if (!ctx || ctx.jobContext !== false || hasJobSiteOption) {
          v.fallback = ['Other', 'Other (please specify)', 'Others', 'Something else'];
          v.genericOther = true;
        }
        return v;
      },
    },
    // Cambridge Consultants' "University event / society details" [NA / University of Bath, Careers and Placements Fair
    // 2026 / … / University Society]: the event you heard about the job at, so its N/A when you heard elsewhere.
    'job.referralEvent': {
      label: 'Event where you heard about the job',
      derived: true,
      get(p, ctx) {
        const source = U.normalize(heardAt(p, ctx));
        if (!source || EVENT_SOURCE.test(source)) return null;
        if (/^did you (first )?hear about\b/.test(ctx.question || '')) {
          const none = (ctx.options || []).find(
            (o) => !o.disabled && /^(none|none of (these|the above|the following))$/.test(U.normalize(o.text)),
          );
          if (none) return val(none.text);
        }
        return notApplicable(ctx);
      },
    },
    // "Were you referred by a current Cirrus Logic employee?": from where you heard of the job.
    'job.referred': {
      label: 'Referred by an employee (yes/no)',
      get(p, ctx) {
        const answer = referred(p, ctx);
        return answer == null ? null : val(answer ? 'Yes' : 'No');
      },
      derived: true,
    },
    // "Please provide the name and team of your referrer. If you haven't been referred please state n/a", "If you were
    // referred by a Graham Capital employee, please enter their name. If not, write N/A.": the word it asks for, when
    // where you heard about the job is no referral. A referral's name is yours to give.
    'job.referrer': {
      label: 'Who referred you',
      get(p, ctx) {
        if (referred(p, ctx) !== false) return null;
        return (
          otherwiseVal(ctx) ||
          (/^((were|have) you (been )?referred|did .{0,60} refer you)\b.*\bif (yes|so)\b/.test(ctx.question || '')
            ? val('No')
            : null)
        );
      },
    },
  });

  Object.assign(P, {
    DEFENCE_WORK,
    MUST_HAVE_RIGHT,
    NEEDS_SPONSOR,
    WITHOUT_SPONSOR,
    countriesAsked,
    jobTowns,
    noVisaToGive,
    noticeMisleads,
    placesDiffer,
    rankAsked,
    referred,
    workCountries,
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
