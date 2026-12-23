/*
 * JobToFill — what a fill does with each field, decided without the page (DOM-free). The fill (content/main.js), its
 * picks among a list's options (content/fill.js) and the detection benchmark (tests/bench) all decide here, so the
 * benchmark scores what the extension does:
 *   field(desc, r, profile, context, opts)   fill, upload, leave, skip, consent or missing, with the value
 *   picks(desc, v)                           the options a value picks in a list the page offers
 *   preview(profile, context, opts)          read-only status for each field in scan order
 *   outcome(r, d, res)                       what the rules' turn left a field as (OUTCOMES): the fill records it
 *   forAi(desc, r, profile, context, prev, before, allow, tried)  whether a field left empty goes to the AI, and the
 *                                            rules' guess
 *   asks(question), forJob(text)             a question answered in your own words; a page that is part of applying
 *   page(descs, profile, opts)               every field of a page, as a fill would leave it
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;
  const F = () => JTF.fields;
  const M = () => JTF.matcher;

  // "If you said yes above, please tell us more": only worth filling when the answer was yes.
  const FOLLOW_UP = /^if (yes|so|you (said|answered|selected|chose|checked|ticked) yes)\b/;
  // Pinterest's "If you do require employee sponsorship or assistance for work authorization, please list the type of
  // support you may require.": nothing to say for someone who needs none, unless it is starred. (A list may still have its
  // "No": "If you require sponsorship to work in the UK, please select Yes".)
  const IF_NEEDED = /^if you (do |will |would |may |might |currently |now )*(require|need)\b/;
  const notNeeded = (desc, v, q) =>
    v?.sponsor === 'no' &&
    !v.otherwise &&
    !desc.required &&
    IF_NEEDED.test(q) &&
    !(CHOICE_KINDS.has(desc.kind) && picks(desc, v)?.length);
  // Agreeing to instructions cannot establish a candidate's study plans during a placement, nor what only you can say:
  // Akuna's "I acknowledge that this role is my top preference and I will not be considered for other full-time Trading
  // roles", StepStone's "Please confirm that you understand the following and meet this criteria: …", Dedalus' "I chose this
  // role and personally reviewed this application", Brex's "…in-office work three days per week… Do you acknowledge and
  // agree to this requirement?" [Yes, I’m currently located here | Yes, I’d relocate… | No…], Marshall Wace's "I confirm
  // that this application is my preference for role and location", Optiver's "We will only consider you for one
  // role/location at a time…", Maven's "…Please only submit an application for your first preference.", AWE's "…I confirm I
  // am eligible to work at AWE".
  const YOUR_PROMISE =
    /\bi (will|shall|won t) (not )?(be (enrolled|registered) (in|on)|take|attend) (any )?(academic )?(courses?|classes)\b|(?<!\b(change|update|manage|amend|withdraw|record|exercise|respect|of|at) )\b(my|your) (top |first )?(preference|choice)\b|\bwill (only |not )(be )?consider(ed)? (you )?for (one|other|another|any other)\b|\bi (am|m) (legally )?eligible to work\b|\bi (am|m) (currently )?(available to work|located|based)\b|\bi (d|would|will) relocate\b|\bi (already )?have a (university|bachelor\w*|master\w*) degree\b|(?<!\b(we|us|our|must|shall|(?<!able )to) )\bmeet (this|these|the following|all) (\w+ )?(criteria|requirements?)\b|\bpersonally (reviewed|wrote|completed)\b/;
  // Never for the AI: what only the profile knows or the person decides (contact details, diversity answers,
  // declarations), secrets, uploads, and a cover letter (the letter writer does those).
  // Sanctions declarations, interview slots, the day an internship ends, who you know there and whether you could commute
  // too: left for you when your profile can't tell.
  const NOT_FOR_AI =
    /^(name\.|email(\.|$)|phone|address\.|billing\.|links\.|dob$|age$|pronouns$|account\.|otp$|human$|cc\.|file\.|consent$|optIn$|referee$|page$|eeo\.|coverLetter$|job\.salary(Currency)?$|job\.(placeScale|deskRegion)$|location\.commute$|compliance\.sanctions$|job\.availability$|job\.internshipEnd$|compliance\.relatives)/;
  // Advantage Capital's "Desired Salary Type" [Hourly | Salary…] beside its two empty amounts: as much yours as those.
  const PAY_BASIS =
    /^(what (is|are) )?(your )?((desired|expected|preferred|target|current) )?((salary|pay|compensation|wage|rate)( (expectations?|rate))?) (type|basis|unit|period|frequency|interval)( ((or|per|hourly|daily|weekly|monthly|yearly|annual(ly)?|annum|salar(y|ied)|hour|day|week|month|year)( |$))+)?$/;
  // Boxes the AI never writes in.
  const NO_AI_KINDS = new Set(['file', 'password', 'email', 'tel', 'url']);
  // Local work-history notes never become model input, including as the answer before another question.
  const PRIVATE_JOB_DETAIL = /^exp\.(employerPhone|reasonForLeaving)$/;
  // "If other, please specify" after a diversity or password question belongs to it.
  const FOLLOW_ON = /^(if|please (specify|explain|state|give|provide)|other\b|specify)\b/;
  const PRIVATE_BEFORE = /^(eeo\.|account\.|cc\.)/;
  // What the rules leave empty that the AI may answer when the candidate lets it answer that kind of question
  // (settings.aiSensitive): diversity answers left on "— don't fill —" or matching no option, Menzies' "Did your
  // household receive income support…?", sanctions statements the profile can't settle, a date of birth the profile
  // lacks. Declarations stay the rules' (Settings › "Tick acknowledgement boxes"), opt-ins and secrets never go.
  const MAY_ALLOW = { eeo: /^eeo\./, legal: /^compliance\.sanctions$/, identity: /^dob$/ };
  // A list on its catch-all: the box after it is for the answer the list lacks.
  const OTHER_CHOSEN = /\bother\b|\bnot listed\b|\bsomething else\b/;
  // A follow-up's condition on the choice before it: "If yes, please provide the applicable deadline", "If your answer
  // is yes to the above question…", "If no, …", "If other, please specify", "If your institution is not listed above,
  // please specify below", "If you selected 'A friend or relative', please put their full name below".
  const IF_YES =
    /^if (yes|so)\b|^if (you (have )?(answered|selected|said|chose|chosen|ticked|checked)|your answer (is|was)) yes\b/;
  const IF_NO =
    /^if (no|not)\b(?! (listed|shown|in the list))|^if (you (have )?(answered|selected|said|chose|chosen|ticked|checked)|your answer (is|was)) no\b/;
  // MS Forms' "Other answer" box (Pharus) is one too.
  const IF_OTHER =
    /^if (you (have )?(selected|chose|chosen|answered|picked|ticked) )?other\b|^other( please (specify|state|explain|describe))?$|^other (answer|response)$/;
  const UNLISTED = /^if (\w+ ){0,4}(is|are|was|were) not (listed|shown|in the list)\b/;
  // Warburg Pincus' "If 'Campus Student Group or Club', please select the organization(s) where you heard of…" too.
  // All Options' "If you selected 'Campus Event' or 'Student Organization', please specify which one." either of them.
  const IF_PICKED =
    /^if (?:you (?:have )?(?:selected|chose|chosen|answered|picked|ticked) )?((?:(?: or |, ?)?['"‘“][^'"’”]{2,80}['"’”])+)/i;
  // "If applicable, please enter employee or client name." after a list it speaks of.
  const IF_APPLIES = /^if (applicable|relevant)\b/;
  // "Not Related", "Not right now!" and "Prefer not to say" too: none of them is the yes a follow-up asks after.
  const SAID_NO =
    /^(no|none|n a|not|never|i (do|did|have|am|was|will|would) not|i (don t|didn t|haven t|m not|wasn t|won t)|(i )?prefer not|(i )?(decline|(d|would) (rather|prefer) not))\b/;
  // Lists, whose answer the page shows as the option picked.
  const CHOICE_KINDS = new Set(['select', 'radio', 'checkbox', 'checkboxes', 'combo', 'combobox']);
  const LISTS = new Set(['select', 'radio', 'combo', 'combobox']);

  /**
   * What a box or a list has you agree to, whole: the statement over a lone "Acknowledge" (desc.asks, from dom.js: Aprio's
   * "I acknowledge that Aprio internships are a full-time commitment… and I confirm that I will not be enrolled in academic
   * courses during the internship period."), else its own question.
   */
  const agreedTo = (desc) => U.normalize(desc.asks || M().wholeQuestion(desc));

  // A box to tick for its opposite: a Yes to needing sponsorship never ticks "I do not require visa sponsorship". ("I'm not
  // a robot" is what its Yes says.)
  const DENIES =
    /^(i (hereby )?(confirm|certify|declare|attest|affirm|acknowledge|state)( that)? )?i (do not|don t|am not|m not|will not|won t|have not|haven t|cannot|can t)\b(?! a (robot|bot|machine)\b)/;
  // What a statement has you say of yourself: "I confirm that I do not require visa sponsorship now or in the future."
  const OF_YOU =
    /^(by [^,]{3,60}, )?i (hereby |also )*(confirm|certify|declare|attest|affirm|acknowledge|warrant|state|have|am|do|don t|will|can)\b/;
  // "I certify that I have not used AI in this application": only you know, unlike what every declaration says of itself
  // ("I have not knowingly withheld any information") or of the process ("I am not guaranteed an interview").
  const NOT_DONE = /\bi (have|am|do|did|was|will|haven|don|didn|wasn|won) (not|never|t)\b/;
  const EVERYONES =
    /\b(knowingly|withh[eo]ld\w*|omit\w*|misrepresent\w*|falsif\w*|mislead\w*|guaranteed|(have|need|required|obliged) to|object|entitled)\b/;
  /**
   * Is something the statement over a lone "Acknowledge" (desc.asks) has you say of yourself not so, by your profile, or
   * not known? Each such sentence is judged as the box would be with those words of its own.
   */
  function notYours(desc, profile, context, opts) {
    if (desc.kind !== 'checkbox' || !desc.asks || !desc.options?.length) return false;
    return desc.asks.split(/(?<=[.!?;])\s+|\n+/).some((said) => {
      if (!OF_YOU.test(U.normalize(said))) return false;
      const own = {
        ...desc,
        asks: undefined,
        signals: { ...desc.signals, label: said, question: said, aria: '', preamble: '' },
        options: [{ ...desc.options[0], text: said }],
      };
      const r = M().plan([own], profile).results[0];
      if (!r || !F().DEFS[r.type]) return false;
      const t = U.normalize(said);
      if (F().DEFS[r.type].consent) return NOT_DONE.test(t) && !EVERYONES.test(t);
      const e = field(own, r, profile, context, opts);
      return e.action !== 'fill' || !picks(own, e.value)?.length;
    });
  }

  /** Is a notice addressed to the applicants of a place you don't live in ("MASSACHUSETTS APPLICANTS ONLY: …")? */
  function forOthers(desc, profile) {
    const m = agreedTo(desc).match(
      /^(?:(?:for|note to) )?(?:(\w+(?: \w+){0,3}) (?:applicants|candidates|residents)(?: only)?|(?:applicants|candidates|residents) (?:in|from|of) (\w+(?: \w+){0,3}) only)\b/,
    );
    const places = m ? JTF.geo.placesNamed(m[1] || m[2]) : [];
    const home = places.length ? JTF.geo.whereIs(profile.address || {}) : null;
    return !!home && places.every((pl) => JTF.geo.within(pl, home) === false);
  }

  /**
   * A field's life through a fill, spelt out: what the rules' turn can leave it as, and what each allows next.
   * The fill records one for every field it meets (content/main.js, by element) and each later stage reads it, rather
   * than working out again from the page what happened to it:
   *   reread  a closed list (a dropdown whose options exist only while it is open) left like this is opened and read
   *           once, and the rules look at it again with its options (a grade list of "1st | 2:1 | 2:2" is a class, a
   *           "Yes | No" under "…County Court Judgements…" no county)
   *   ai      it may then be the AI's (forAi() decides, with what may never be sent)
   *   yours   it is left for the person, and said so by name
   * Every field ends in exactly one of them; none ends empty without a word.
   */
  const OUTCOMES = {
    // It held something already: yours, the site's, an earlier fill's.
    kept: { reread: false, ai: false, yours: false },
    // The profile's answer went in.
    filled: { reread: false, ai: false, yours: false },
    // Yours to decide, by design: an acknowledgement with the setting off, an opt-in, a referee's details. The AI's
    // only where the candidate lets it answer that kind (forAi).
    left: { reread: false, ai: true, yours: true },
    // Not asked of you: a follow-up to an answer you didn't give, an upload for a level you haven't studied at.
    skipped: { reread: false, ai: true, yours: false },
    // Empty on purpose, as its words read ("A-Level Subject 4" for three A-levels, a GPA box for a 2:1).
    blank: { reread: true, ai: true, yours: false },
    // No rule knows the question.
    unknown: { reread: true, ai: true, yours: true },
    // Recognised, and the profile has nothing for it.
    missing: { reread: true, ai: true, yours: true },
    // A list none of whose options is the profile's answer.
    nomatch: { reread: true, ai: true, yours: true },
    // The page didn't take it.
    failed: { reread: false, ai: true, yours: true },
  };

  /**
   * What the rules' turn left a field as: one of OUTCOMES, from its plan entry `r`, what field() decided (`d`) and,
   * when a value was put, what the page made of it (`res`: fill.apply's { status, reason }).
   */
  function outcome(r, d, res) {
    if (!r || !r.type) return 'unknown';
    if (res) {
      if (res.status === 'filled') return 'filled';
      if (res.status === 'skipped') return res.reason === 'has value' ? 'kept' : 'skipped';
      return res.status === 'nomatch' ? 'nomatch' : 'failed';
    }
    if (!d) return 'unknown';
    if (d.action === 'consent') return 'left';
    if (d.action === 'skip') return 'skipped';
    if (d.action === 'leave') return d.unresolved ? 'blank' : 'left';
    return 'missing';
  }

  // A list's own prompt, with or without its "Required": what a dropdown is called when the page gives it no name
  // of its own. It asks nothing anyone can answer, and twenty of them on a page read the same.
  const PROMPT_ONLY =
    /^(please )?(select|choose|pick)( (one|an? (option|item|answer|value|response)|options?|from (the )?(list|options)))?( required| optional)?$/;
  // A question someone answers in their own words: one that opens by asking ("Do you have any hands-on experience
  // using SQL…"), says what to write ("Describe a scenario where…", "Tell us about…") or sets its length ("(Max 150
  // words)"), or ends with a question mark. Never a box's name ("Gift message", "Order notes", "Search").
  const ASKING =
    /^(why|how|what|which|when|where|who|whose|describe|tell (us|me)|explain|share|outline|summari[sz]e|walk us through|give (us )?an example|please (describe|explain|tell|share|outline|summari[sz]e|elaborate|provide|give|list|state|specify|indicate)|in (no more than |under |fewer than |less than )?\d+ words|(do|does|did|are|is|have|has|were|was|would|will|can|could) you)\b/;
  const LENGTH = /\b\d{1,4} ?(words?|characters?|chars?)\b|\bword (limit|count)\b/;

  // What a CV says something of, or an opinion the AI can put into words: its to answer in the shortest box
  // ("Clubs/Organizations", "Relevant coursework", "Subject" of a message).
  const TELLS =
    /\b(skills?|technolog\w*|tools?|software|frameworks?|languages?|course ?work|courses?|modules?|classes|subjects?|thesis|dissertation|research|projects?|portfolio|publications?|papers?|awards?|honou?rs?|prizes?|scholarships?|achiev\w*|accompl\w*|certificat\w*|qualifications?|clubs?|societ(y|ies)|groups?|organi[sz]ations?|activit(y|ies)|memberships?|volunteer\w*|leadership|sports?|hobb(y|ies)|interest\w*|passions?|strengths?|weakness\w*|goals?|aspirations?|ambitions?|motivat\w*|experience\w*|expertise|speciali[sz]\w*|background|summary|headline|bio|profile|statement|pitch|message|comments?|notes?|questions?|description|responsibilit\w*|duties|reasons?|details?|information|anything|something|career|work|roles?|positions?|titles?|industr(y|ies)|sectors?|areas?|topics?|themes?|opinions?|views?|thoughts?|ideas?|approach|vision|values|understanding|philosophy|proud\w*|expectations?|plans?|levels?|proficien\w*|answers?|response)\b/;

  // The private kinds of fact a person can let the AI answer (settings.aiSensitive): then "National Insurance number" and
  // a typed "Signature" are its.
  const PRIVATE_FACT =
    /\b(number|no|signature|passport|national insurance|status|gender|sex|race|ethnic\w*|religio\w*|belief|orientation|disabilit\w*|veteran|birth|age)\b/;

  /**
   * Is an optional one-line box asking for a fact on its own that nothing you gave holds? RBC's "Address Line 3", the
   * "Division / Dept." of a job (Corient), "What’s your Myers-Briggs (MBTI) type?" (Dedalus Labs), "Who have you spoken
   * with at Tidal?", "Other university attended, degree studied, and grade achieved (if applicable)" (Acturis, in a box
   * of several lines, which only another entry is asked in). The rules know what the profile holds of such things, so it
   * is only yours to tell, and left as it is: the AI said "Yes."
   */
  function yoursToTell(desc, r, q, profile) {
    if (!/^text(area)?$/.test(desc.kind) || desc.required || (r && (r.type || r.follows != null))) return false;
    // (Never "Previous internships (if applicable)", which a CV tells.)
    const study =
      /^(any )?(other|another|additional|second|previous) .*\b(university|school|college)\b.*\b(degree|grade)\b/.test(
        q,
      );
    if (desc.kind === 'textarea' && !(study && / if applicable$/.test(q))) return false;
    if (/^(with )?whom?\b/.test(q)) return !/\bwhy\b/.test(q);
    const bare = q
      .replace(/^(what (is|s|are|was) |please )?((enter|provide|state|give|confirm) )?(your |the |an? )?/, '')
      .replace(/ if applicable$/, '');
    const entry = /\b(university|school|college|employer|company)\b.*\b(degree|grade|job)\b/.test(bare);
    // (Two universities in the profile: the other one can be told.)
    const degreeLevel = (e) =>
      F()
        .entryLevels(e)
        .some((l) => l !== 'highschool');
    const degrees = ((profile && profile.education) || []).filter(degreeLevel);
    if (study && degrees.length > 1) return false;
    if (/^(if|or|and)\b/.test(q) || ASKING.test(bare) || (TELLS.test(bare) && !entry)) return false;
    return bare.split(' ').length <= (/ if applicable$/.test(q) ? 12 : 6);
  }

  /** Does a field's question (its words as the page shows them) ask something answered in your own words? */
  function asks(question) {
    const raw = String(question || '');
    const q = U.normalize(raw);
    if (q.split(' ').length < 4) return false;
    return /\?/.test(raw) || ASKING.test(q) || LENGTH.test(q);
  }

  // What a page says it is for when it is part of applying for a job, though none of its fields is an application's
  // (a recruiter's follow-up: "Addepar Internship Questionnaire", "Spring Week – Additional Questions",
  // "Candidate Questionnaire", "Graduate Programme: Video Interview Preferences").
  const JOB_PURPOSE =
    /\b(intern(ship)?s?|graduate (programmes?|programs?|schemes?|roles?|jobs?)|placements?|apprenticeships?|spring (weeks?|insights?)|insight (days?|weeks?|programmes?|programs?)|off ?cycle|candidates?|recruit(ment|ing)|hiring|interviews?|job applications?|vacanc(y|ies)|careers?|assessment cent(re|er)s?)\b/;

  /** Does a page's title and headings (`text`) say it is part of applying for a job? */
  const forJob = (text) => JOB_PURPOSE.test(U.normalize(text));

  // Contact details read into a question that isn't one: what a list none of whose options fits them hands back to
  // the AI as a question nobody recognised. Never a diversity question, a consent, an upload or a secret.
  const MISREAD = /^(name\.|address\.|phone|links\.)/;
  const COUNTRY_LIST = /^(phone\.countryCode|address\.country)$/;

  /**
   * Is a list one of countries, as the rules took it, though yours isn't among the options read (Sesame's dialling codes
   * open on the first 20, "Afghanistan +93" to "Bahrain +973")? Then nothing was misread, and nobody else may pick one,
   * unless the list has a choice for the rest ("Spain", "Italy", "Rest of the world").
   */
  function listsCountries(options, type) {
    if (!COUNTRY_LIST.test(type) || options.some((o) => /\b(other|rest of|elsewhere|outside|none|not)\b/i.test(o.text)))
      return false;
    const named = (t) =>
      !!JTF.geo.findCountry(t.replace(/[\s(+-]*\d[\d\s-]*\)?\s*$/, '')) || /^\W*\+?\d[\d\s-]*$/.test(t);
    return options.filter((o) => named(o.text)).length * 2 > options.length;
  }

  /** What a field's value is worked out from: the plan's entry and part, the question, the page's help, the options. */
  function contextOf(desc, r, context, extra) {
    return Object.assign(
      {},
      context,
      {
        index: r.index || 0,
        // A box of one education or job entry's block (iCIMS's "Did You Graduate?" in Education (2)), not a question of
        // its own about your studies.
        entry: !!r.entry,
        part: r.part,
        // The language a language entry's box is about (matcher's nameLanguages).
        language: r.language,
        sectionScope: r.sectionScope || 'default',
        inverted: !!r.inverted,
        employed: !!r.employed,
        asStudent: !!r.asStudent,
        // The question before, which says what this one is about ("…7 GCSEs…?", then "Please list subjects studied…").
        about: r.about || '',
        unsure: !!r.unsure,
        fieldSignup: r.signup,
        hasSeparateEmail: !!r.hasSeparateEmail,
        kind: desc.kind,
        required: !!desc.required,
        maxLength: desc.maxLength || 0,
        answer: r.answer,
        question: r.focus || U.normalize(M().questionText(desc)),
        // All of it, past the length shown: StepStone's criteria end "…graduating from December 2026 through June 2027".
        whole: r.focus || U.normalize(M().wholeQuestion(desc)),
        // As written, for what normalising loses ("AAB or A*AA").
        asked: M().questionText(desc),
        help: U.normalize(M().helpText(desc)),
        // What the page calls the box, for what its words leave out ("/candidate/socialMediaGitHub").
        names: [desc.signals && desc.signals.name, desc.signals && desc.signals.id]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
        options: desc.options?.filter((o) => !o.disabled) ?? desc.options,
        // How the page writes "03/11" (interview slots).
        dateOrder: M().dateOrder(desc),
      },
      extra,
    );
  }

  /** Does the question take several answers: a checklist, a <select multiple>, a widget standing in for one? */
  const takesSeveral = (desc) => desc.kind === 'checkboxes' || (desc.kind !== 'file' && !!desc.multiple);

  /** A custom answer as the list it names, when every item is one of the question's options (or none are known). */
  function listAnswer(v, desc) {
    const items = String(v.text || '')
      .split(/\s*[,;\n]\s*/)
      .filter(Boolean);
    if (items.length < 2) return null;
    const options = (desc.options || []).filter((o) => !o.disabled);
    if (options.length && !items.every((t) => M().matchOption(options, F().val(t)) >= 0)) return null;
    return { text: items.join(', '), kind: 'list', items, candidates: items, canonical: null };
  }

  /**
   * What the fill does with a recognised field (`r`, its entry in matcher.plan), before it touches the page:
   * { action, value }, the action one of
   *   'upload'   a document goes in (r.type names it; the fill fetches it)
   *   'skip'     not for you: an upload for a level you haven't studied at, "Please specify" while its list isn't on
   *              "Other", a follow-up after a "No"
   *   'consent'  an acknowledgement, left for you unless ctx.consents
   *   'leave'    yours to decide (an opt-in, a referee's details), empty on purpose ("A-Level Subject 4" for three
   *              A-levels) or a secret there is none of (`unresolved` when the rules came back empty)
   *   'missing'  the profile has nothing for it (`unresolved`)
   *   'fill'     `value` goes in
   * opts.ctx joins the context (secrets, consents); opts.followed is what the list a follow-up box follows holds now
   * ('' for nothing), when it follows one.
   */
  function field(desc, r, profile, context, opts = {}) {
    const def = F().DEFS[r.type];
    const extraCtx =
      r.mirrorOf != null && opts.mirrored !== undefined
        ? Object.assign({}, opts.ctx, { mirrorValue: opts.mirrored })
        : opts.ctx;
    const ctx = contextOf(desc, r, context, extraCtx);
    if (r.type === 'job.locations' && r.part === 'otherLocations') {
      if (!opts.followed) return { action: 'skip' };
      ctx.previousLocation = opts.followed;
    }
    if (r.type === 'job.departments' && r.part === 'secondDepartment') {
      if (!opts.followed) return { action: 'skip' };
      ctx.previousDepartment = opts.followed;
    }
    // Even an opted-in acknowledgement of an AI restriction belongs to the candidate.
    if (
      ((def && def.consent) || desc.kind === 'textarea' || r.type === 'coverLetter' || r.type === 'custom') &&
      humanOnly(desc)
    )
      return { action: 'leave' };
    // A target salary cannot speak for current pay. A saved paragraph should never be silently cut short.
    if (
      r.type === 'job.salary' &&
      /\b(current|present|previous|last) (annual |base |total )?(salary|pay|compensation|ctc|remuneration)\b(?! (expectations?|requirements?)\b)/.test(
        ctx.question,
      )
    )
      return { action: 'leave' };
    if (r.type === 'job.achievements' && humanOnly(desc)) return { action: 'leave' };
    if (
      r.type === 'job.languageMonths' &&
      /\b(yrs?|years?|weeks?|days?|hours?)\b/i.test(
        [ctx.help, desc.placeholderRaw, desc.signals?.placeholder].join(' '),
      )
    )
      return { action: 'leave' };
    if (def && def.file) return { action: F().uploadApplies(r.type, profile, ctx.question) ? 'upload' : 'skip' };
    // Aprio's "MARYLAND APPLICANTS ONLY: Under Maryland law…" is for people who live there.
    if (def && def.consent && forOthers(desc, profile)) return { action: 'leave', why: 'elsewhere' };
    if (def && def.consent && !ctx.consents) return { action: 'consent' };
    if (def?.consent) {
      const options = (desc.options || []).filter((o) => !o.disabled);
      const agreed = agreedTo(desc);
      if ([agreed, ...options.map((o) => U.normalize(o.text))].some((t) => YOUR_PROMISE.test(t)))
        return { action: 'leave' };
      if (JTF.sensitive.setApart(agreed, desc.required)) return { action: 'leave' };
      if (notYours(desc, profile, context, opts)) return { action: 'leave' };
      // In a mixed checklist picks() ticks only affirmative acknowledgements. Never let a fallback Yes
      // choose an opt-in, or turn a standalone "I do not agree" into a positive answer.
      if (
        desc.kind === 'checkbox' &&
        (['no', 'decline'].includes(M().canonicalOf(options[0]?.text || '')) ||
          /\bi (do not|don t|decline|refuse|object|withdraw)\b/.test(U.normalize(options[0]?.text || '')))
      )
        return { action: 'leave' };
      if (
        options.some((o) => F().isOptIn(o.text)) &&
        !(desc.kind === 'checkboxes' && options.some((o) => F().isAcknowledgement(o.text)))
      )
        return { action: 'leave' };
    }
    // An opt-in is yours to decide.
    if (def && def.leave) return { action: 'leave', ...(def.why ? { why: def.why } : {}) };
    if (r.unusedJob && r.entry && r.index >= (profile.experience || []).length)
      return { action: 'fill', value: F().val(r.unusedJob, { otherwise: true, canonical: null }) };
    // Cross-field mirror parity: if primary password was skipped/empty, skip confirm password rather than mismatching.
    if (r.mirrorOf != null && opts.mirrored !== undefined && r.type === 'account.passwordConfirm' && !opts.mirrored)
      return { action: 'skip' };
    // SMBC's number box for a "Zip Code" can't hold "WC1E 6BT".
    if (
      r.type === 'address.postalCode' &&
      (desc.inputType === 'number' || desc.kind === 'number') &&
      /[a-z]/i.test(F().resolve(r.type, profile, ctx)?.text || '')
    )
      return { action: 'leave' };
    // A follow-up to an answer you didn't give, or haven't yet, isn't asked of you. A starred list with no "N/A" asks
    // everyone all the same: Appian's "If yes, will you now or in the future require Appian to file a petition…?" after
    // your "No" to being authorised still wants its Yes.
    const moot =
      r.type !== 'na' && r.follows != null && opts.followed != null && conditionFails(desc, r, opts.followed);
    const closed = !desc.options?.length;
    // The relative you named goes in though the list above is still to be answered: "Yes" is neither William Blair's
    // "Employee" nor its "Client".
    const told = !opts.followed && /^compliance\.\w+Details$/.test(r.type) && !!F().resolve(r.type, profile, ctx);
    if (
      moot &&
      !told &&
      !(opts.followed && desc.required && LISTS.has(desc.kind) && (closed || !F().notApplicable(ctx)))
    )
      return { action: 'skip' };
    // "If yes, please specify your citizenship": plain once the list before it says Yes.
    if (r.ifYes) {
      if (!/^yes\b/.test(U.normalize(opts.followed))) return { action: 'skip' };
      ctx.question = ctx.question.replace(FOLLOW_UP, '').trim();
    }
    // "Please specify" after a list is for the answer the list didn't have: only once "Other" is its choice. "…or
    // write N/A if you selected another answer" (r.type 'na') is N/A until then, and yours to write after.
    if (r.type === 'na' && r.ifNo && U.normalize(opts.followed) !== 'no') return { action: 'skip' };
    if ((r.part === 'specify' || r.type === 'na') && opts.followed != null) {
      const other = OTHER_CHOSEN.test(U.normalize(opts.followed));
      if (r.type === 'na' ? other || !opts.followed : !other) return { action: 'skip' };
    }
    // iCIMS's "If your school is not listed, enter it here" after its School list: your school when the list took
    // nothing (it hasn't got it) or its "Other", never beside the one it took.
    if (r.unlisted && opts.followed && !OTHER_CHOSEN.test(U.normalize(opts.followed))) return { action: 'skip' };
    let v = F().resolve(r.type, profile, ctx);
    if (
      desc.maxLength > 0 &&
      v?.text?.length > desc.maxLength &&
      /^(email\.alternate|address\.hometown|job\.(achievements|languageMonths|technicalStrengths|strongestLanguage|interviewLanguage|departments)|edu\.(satScore|actScore|enrolmentSummary))$/.test(
        r.type,
      )
    )
      return { action: 'leave' };
    if (v && r.type !== 'custom' && FOLLOW_UP.test(ctx.question) && !F().followUpAnswer(v, desc.kind))
      return { action: 'skip' };
    if (notNeeded(desc, v, ctx.question)) return { action: 'skip' };
    // A custom answer naming several of the options ("Technology, Quantitative Research") picks each of them where
    // the question takes several.
    if (v && r.type === 'custom' && takesSeveral(desc)) v = listAnswer(v, desc) || v;
    // Its menu still closed: opened first, as it may offer an "N/A".
    if (moot && !told && !(v && picks(desc, v)?.length))
      return v && closed ? { action: 'leave', unresolved: true } : { action: 'skip' };
    if (!v) {
      // William Blair's "If yes, please enter your position title and dates." after "Have you worked here before?".
      if (/^exp\./.test(r.type) && FOLLOW_UP.test(ctx.question)) return { action: 'skip' };
      if (r.type === 'job.locations' && r.part === 'otherLocations') return { action: 'skip' };
      const meant = (def && def.secret) || F().leftEmpty(r.type, profile, ctx);
      // Family at the employer is never the AI's to deny, whatever it may answer: yours to put in Settings.
      const why = meant ? F().leftWhy(r.type, profile, ctx) : /^compliance\.relatives/.test(r.type) ? 'missing' : '';
      return { action: meant ? 'leave' : 'missing', unresolved: true, ...(why ? { why } : {}) };
    }
    return { action: 'fill', value: v };
  }

  /**
   * The options value `v` picks in a list the page offers (desc.options): indexes, [] for none. A <select multiple> or
   * a checklist takes every match of a list ("London, New York"), a checklist of acknowledgements each statement you
   * agree to; a lone checkbox ([0]) is ticked for a yes or for one of a list's items. Null for a box without options.
   */
  function picks(desc, v) {
    const options = desc.options || [];
    const one = (i) => (i >= 0 ? [i] : []);
    const many = v.kind === 'list' || v.many;
    switch (desc.kind) {
      case 'select':
        return desc.multiple && many ? M().matchAll(options, v) : one(M().matchOption(options, v));
      case 'radio':
        return one(M().matchOption(options, v));
      case 'checkboxes': {
        let out = many ? M().matchAll(options, v) : [];
        if (v.consent)
          out = options.map((o, i) => (!o.disabled && F().isAcknowledgement(o.text) ? i : -1)).filter((i) => i >= 0);
        if (!out.length && !v.many) {
          const i = M().matchOption(options, v);
          out = i >= 0 ? [i] : M().matchAll(options, v);
        }
        return out;
      }
      case 'checkbox':
        if (options[0]?.disabled) return [];
        if (many) return M().matchAll(options, v).length ? [0] : [];
        return v.canonical === 'yes' && !DENIES.test(U.normalize(options[0]?.text)) ? [0] : [];
      default:
        if (!options.length) return null;
        return desc.multiple && many ? M().matchAll(options, v) : one(M().matchOption(options, v));
    }
  }

  /**
   * Does a follow-up's condition fail on what the list before it holds (`before`: its answer as the page shows it, ''
   * for none, null when the field before is no list)? "If yes, please give details" after a "No" is no question for the
   * AI, nor after a question nobody has answered yet: DV Trading's "If yes, select your most recent proprietary trading
   * firm experience" under a list left for you got a job at Jane Street. Once that is answered, it is asked again.
   */
  function conditionFails(desc, r, before) {
    if (before == null) return false;
    const said = U.normalize(before);
    const asked = M().questionText(desc);
    const q = U.normalize(asked);
    if (r && r.onlyAfter) return !r.onlyAfter.includes(said);
    // The plan's box for an answer the list lacks, for which a list that took nothing hasn't got it.
    if ((r && r.unlisted) || UNLISTED.test(q)) return !!said && !OTHER_CHOSEN.test(said);
    // …and its "Please specify" box: only once the list is on "Other".
    if ((r && r.part === 'specify') || IF_OTHER.test(q)) return !OTHER_CHOSEN.test(said);
    if (IF_YES.test(q)) return !said || SAID_NO.test(said);
    if (IF_NO.test(q)) return !said || /^yes\b/.test(said);
    if (IF_APPLIES.test(q)) return !!r && r.follows != null && (!said || SAID_NO.test(said));
    const picked = String(asked).trim().match(IF_PICKED);
    const named = picked ? [...picked[1].matchAll(/['"‘“]([^'"’”]+)['"’”]/g)].map((m) => U.normalize(m[1])) : [];
    return named.length > 0 && !named.some((n) => said.includes(n));
  }

  /** What the list before a field holds, as conditionFails() takes it: null when the field before is no list. */
  const beforeOf = (desc, text) => (desc && CHOICE_KINDS.has(desc.kind) ? text || '' : null);

  /** The field a follow-up's condition is on: the list the plan says it follows, else the field before it. */
  const conditionOn = (r, i) => (r && r.follows != null ? r.follows : i - 1);

  /**
   * What a starred box about a case that isn't yours takes, as anyone would type it: "N/A". Capula's "If you have selected
   * 'Other' from the options in the question above, please enter your school below" after a list that had your school, and
   * its "If you were referred by a Capula employee, please give their name below" when you heard elsewhere; a "If yes,
   * please give details" after a No. A list's own "N/A" too (All Options' campus events). Null where it may apply, or where
   * the page neither insists nor says to write it ("Please enter N/A if not applicable"). `before`: as conditionFails()
   * takes it; a list nobody has answered yet says nothing of what applies.
   */
  function spare(desc, r, before, profile, context) {
    const ctx = contextOf(desc, r || {}, context);
    const box = ['text', 'textarea'].includes(desc.kind);
    // Qube's "Please enter N/A if not applicable.", whether or not the box is starred.
    const says = box && r?.follows != null && F().saysNa(ctx);
    if (!desc.required && !says) return null;
    if (box ? desc.inputType && !/^(text|textarea)$/.test(desc.inputType) : !LISTS.has(desc.kind)) return null;
    if (desc.maxLength > 0 && desc.maxLength < 3) return null;
    const unreferred = !!r && r.type === 'job.referrer' && F().leftEmpty(r.type, profile || {}, ctx);
    if (!unreferred && (!before || !conditionFails(desc, r, before))) return null;
    return box ? F().val('N/A', { otherwise: true, canonical: null }) : F().notApplicable(ctx);
  }

  /** Does `allow` (settings.aiSensitive) let the AI answer a field of this type the rules left empty? */
  const allows = (allow, type) =>
    !!allow && Object.keys(MAY_ALLOW).some((k) => allow[k] === true && MAY_ALLOW[k].test(type || ''));

  // Answers the AI never reads as "the question before" another (its `follows`): diversity answers, a date of birth
  // or an age, pronouns, a title, adjustments, logins and cards (as a redacted snapshot hides them).
  const PRIVATE_ANSWER = /^(eeo\.|pronouns$|name\.prefix$|dob$|age$|job\.adjustments$|account\.|cc\.)/;

  /**
   * Is what a field of this type holds kept from the AI when it is the field before a question? Every secret (a
   * password, a card, a code), the private types above; a diversity answer only while the candidate keeps those from
   * the AI (`allow`, settings.aiSensitive: then it is in the AI's own block of them anyway).
   */
  function hidesAnswer(type, allow) {
    if (!type) return false;
    if (PRIVATE_JOB_DETAIL.test(type)) return true;
    const def = F().DEFS[type];
    if (def && def.secret) return true;
    if (/^eeo\./.test(type) && allows(allow, type)) return false;
    return PRIVATE_ANSWER.test(type);
  }

  // What the profile holds of these, no question after them needs: how to reach you, links, pay, a referee's details.
  const CONTACT_ANSWER =
    /^(name\.|email(\.|$)|phone|contact\.|address\.(?!city$|country$|region$|state$)|billing\.|links\.|file\.|coverLetter$|job\.salary$|referee|page$|human$|custom$)/;
  // What an untyped question must be for its answer to go with the next one (tellable()).
  // A choice about the job, in its own words ("Which desk interests you most?", "Preferred office"), or work you have done
  // ("Have you used kdb+?"): what you said there is worth telling the AI when the next question asks about it ("Why?"),
  // though no rule knows the question. Never any other yes or no, nor why you left a job: "Would you need any changes to
  // our interview process?" and "Did you receive any warnings in your last position?" name work too.
  const A_CHOICE =
    /^(which|what|where|please|select|choose|rank|preferred|desired|(your |my )?(first|second|third|top) (choice|preference)|welche\w*|in welche\w*|wo|(dans |sur )?quel\w*|cual\w*|que|qual\w*|in quale|welke?|in welke)\b/;
  const A_VERB =
    /^(do|does|did|have|has|had|are|is|were|was|will|would|can|could|should|may|might|if|any|tell|describe|explain|give|why|how|how\w+)\b|\b(you|your)\b/;
  const WORK_DONE =
    /^(do|did) you (have|gain) .{0,40}\b(experience|knowledge)\b|^have you (ever |already |previously )?(used|built|worked (with|on|in)|written|traded|studied|coded|programmed)\b/;
  const NOT_FOR_TELLING =
    /\b(reasons?|leave|left|leaving|terms|circumstances|stop|prevent\w*|limit\w*|warnings?|gaps?|breaks?|changes?|needs?|problems?|issues?|difficult\w*|conditions?)\b/;
  const ABOUT_WORK =
    /\b(desks?|teams?|roles?|positions?|programmes?|programs?|divisions?|departments?|business(es)?|areas?|offices?|locations?|cit(y|ies)|languages?|frameworks?|courses?|subjects?|modules?|degree|majors?|events?|hear|heard|interests?|interested|prefer\w*|pathways?|streams?|tracks?|rotations?|projects?|technolog\w*|tools?|skills?|experience|internships?|placements?|products?|strateg\w*|sectors?|industr(y|ies)|markets?|compan(y|ies)|firms?|start|intake|cohort|shifts?|remote|hybrid|on ?site|travel|relocat\w*|coding|programming|software|interviews?|offers?|deadlines?)\b/;
  // A question that points at the answer before it: "Why this location?", "What drew you to the desk you selected above?".
  const POINTS_AT =
    /\b(this|these|those) (?!(role|position|job|company|firm|opportunity|internship|programme|program|application|vacancy|placement|scheme|form|question|section|organi[sz]ation|year|summer|time|is|was|are|were|who|that|with|of|will|would|can|could|may|should|must|has|have|and|or|to|for|in|at|as|excludes?|includes?|means|helps?|does)\b)\w+|\bother (locations?|offices?|cit(y|ies)|teams?|desks?|languages?|countr(y|ies))\b|\bif (not )?applicable\b|^(\w+ ){1,6}details$|\b(above|previous (question|answer)|(you|you ve|you have) (chosen|chose|selected|picked|ranked)|your (first |second |top )?(choice|answer|response|selection|preference)s?)\b/;

  /** Is an untyped question's answer about the job, one to tell the AI with the next question (above)? */
  function tellable(question) {
    const q = U.normalize(question);
    if (NOT_FOR_TELLING.test(q)) return false;
    const named = q.split(' ').length <= 5 && !A_VERB.test(q);
    return ABOUT_WORK.test(q) ? named || A_CHOICE.test(q) || WORK_DONE.test(q) : WORK_DONE.test(q);
  }

  /** Does a question need the answer to the one before it: a condition on it, "please explain", "why this office?"? */
  function needsBefore(desc, r) {
    const asked = M().questionText(desc);
    const q = U.normalize(asked);
    return (
      !!(r && (r.part === 'specify' || r.unlisted || r.ifYes || r.ifNo)) ||
      [IF_YES, IF_NO, IF_OTHER, POINTS_AT].some((re) => re.test(q)) ||
      IF_PICKED.test(String(asked).trim()) ||
      JTF.sensitive.refersBack(asked)
    );
  }

  /**
   * The question before one for the AI, as it goes with it, an item as lib/sensitive.js takes them ({ question, context,
   * type, kind, options, section, help, answer, answered, follows }), or null when only the person may answer it.
   * `context`: all of its words, which tell answers.withheld() whose it is and go in no prompt. `answer`: what the field
   * holds (`value`), and only where the next question needs it (`needed`) and it is one to pass on: the rules know the
   * question, JobToFill or the AI answered it (`by`), or it is a choice about the job; never contact details, a kind of
   * answer kept from the AI (hidesAnswer) or what looks like an ID number. Otherwise '' with `answered`: that it was
   * answered, not what with. The value is never left in the words either: a list may name itself with both (Workday's "Veteran
   * status I am a protected veteran Required"). `before`: the question before this one, when this one is only about it.
   */
  function follows(desc, type, value, allow, { needed = false, by = '', before = null } = {}) {
    if (humanOnly(desc)) return null;
    const said = U.cleanLabel(value, 600);
    const words = (text, max) => {
      const bare = U.cleanLabel(text, 1200).replace(/\s+(required|optional)$/i, '');
      return U.cleanLabel(said && ` ${bare}`.endsWith(` ${said}`) ? bare.slice(0, -said.length) : text, max);
    };
    const { help, section, options, kind } = aiItem(desc);
    const on = {
      question: words(M().questionText(desc), 200),
      context: words(M().wholeQuestion(desc), 900),
      type: type || null,
      kind,
      options,
      section,
      help,
      ...(before ? { follows: before } : {}),
    };
    const known = !!type && !!F().DEFS[type] && !CONTACT_ANSWER.test(type);
    const ours = by === 'ai' || (by === 'rules' && !CONTACT_ANSWER.test(type === 'custom' ? '' : type || ''));
    // Of an application here before (“Operations Analyst, December 2026”, from the log) only the Yes or No.
    const which = type === 'compliance.previouslyApplied' && !/^(yes|no)$/.test(U.normalize(said));
    const tell =
      needed &&
      !hidesAnswer(type, allow) &&
      !which &&
      !JTF.sensitive.idLike(value, on.question) &&
      (known || ours || ((!type || type === 'custom') && tellable(on.question)));
    return { ...on, answer: tell ? String(value || '').slice(0, 200) : '', answered: !tell && !!said };
  }

  /**
   * The question before field `i`, for the AI (follows()): the list the plan says it follows, else the field before it,
   * with the question before that where it is only about its answer, and so on back ("Do you have a disability?", "If
   * yes, please give details", "Please explain"). `at(j)`: the page's field `j` as { desc, r, value, by }, or null.
   */
  function questionBefore(at, i, allow, steps = 0) {
    const me = at(i);
    const j = me ? conditionOn(me.r, i) : -1;
    const prev = j >= 0 && j < i ? at(j) : null;
    if (!prev || steps > 20) return null;
    const detail = JTF.sensitive.refersBack(M().questionText(prev.desc));
    return follows(prev.desc, prev.r && prev.r.type, prev.value, allow, {
      needed: needsBefore(me.desc, me.r),
      by: prev.by,
      before: detail ? questionBefore(at, j, allow, steps + 1) : null,
    });
  }

  /**
   * Does a field the fill left empty go to the AI? Null when not (an upload, contact details, diversity answers, what
   * the profile leaves empty on purpose, a follow-up whose condition the list before it rules out), else { guess }: what
   * the rules would have put there (a choice none of whose options matched it), or null. `prevType`: the type of the
   * field before it; `before`: what that field holds, when it is a list (beforeOf()); `allow`: settings.aiSensitive,
   * the kinds of question the candidate lets the AI answer too (MAY_ALLOW), none when left out; `tried`: what the
   * rules' turn left it as (outcome()), when they had one.
   */
  function forAi(desc, r, profile, context, prevType, before = null, allow = null, tried = null) {
    if (NO_AI_KINDS.has(desc.kind)) return null;
    if (r && (r.unusedJob || PRIVATE_JOB_DETAIL.test(r.type))) return null;
    if (tried && OUTCOMES[tried] && !OUTCOMES[tried].ai) return null;
    // A box the plan set aside as someone else's address (iCIMS's "Address" and "Postal Code" in a job entry: the
    // employer's) is nobody's to guess.
    if (r && !r.type && r.dropped && NOT_FOR_AI.test(r.dropped)) return null;
    // Nor does it know another place you would work than your profile's (Qube's "Are you open to considering other
    // locations?" got the London of the question before it).
    if (r && r.type === 'job.locations' && r.part === 'otherLocations') return null;
    const q = U.normalize(M().questionText(desc));
    if (q.length < 3 || PROMPT_ONLY.test(q)) return null;
    if (before != null && conditionFails(desc, r, before)) return null;
    const allowedFact = !!allow && Object.values(allow).includes(true) && PRIVATE_FACT.test(q);
    if (!allowedFact && yoursToTell(desc, r, q, profile)) return null;
    if (PAY_BASIS.test(q)) return null;
    let guess = null;
    if (r && r.type === 'custom') guess = { type: 'custom', value: r.answer };
    else if (r && r.type && r.type !== 'na') {
      const def = F().DEFS[r.type];
      // A date of birth in one box: its day, month and year boxes apart are no question to ask on their own.
      const allowed = allows(allow, r.type) && !(r.type === 'dob' && r.part);
      if (!def || def.consent || def.secret || def.file) return null;
      // DV Trading's "If applicable, which US state do you reside in?" over the fifty, for someone in London: nothing to
      // pick, whatever the list offers.
      if (!allowed && r.type === 'address.state' && F().leftEmpty(r.type, profile, contextOf(desc, r, context)))
        return null;
      // A list the rules took for a contact detail, none of whose options is it (Lloyds' "Do you have four or more
      // County Court Judgements…?" read as a county, over Yes and No): they misread it, and it is the AI's as a
      // question nobody recognised, without their guess.
      if (
        tried === 'nomatch' &&
        MISREAD.test(r.type) &&
        (desc.options || []).length &&
        !listsCountries(desc.options, r.type)
      )
        return { guess: null };
      // So too a school read only from what stands around the question (MNI's "…win new institutional clients. Which
      // pathway do you feel best aligns with your skillset?"), over a list that names none.
      if (tried === 'nomatch' && r.score < 0.6 && M().listsNone(desc.options, r.type))
        return { guess: null, misread: true };
      if (!allowed && (NOT_FOR_AI.test(r.type) || def.leave)) return null;
      const ctx = contextOf(desc, r, context);
      // A grade your profile holds is the rules' to give (or to leave, as a class in a GPA box that wants a number):
      // the AI never turns a 2:1 into a GPA. Nor does it answer a box left empty on purpose.
      if (F().gradeHeld(r.type, profile, ctx) || (!allowed && F().leftEmpty(r.type, profile, ctx))) return null;
      // How well a language is spoken is never worked out from the rest: the AI's only when the profile says something of
      // it that no scale has ("Mandarin (HSK 4)"), or the list's own scale is one the rules can't read. A "Native" tick
      // box is right as it is until something says otherwise.
      if (/^lang\.(level|native)$/.test(r.type) && profile) {
        const readable = (desc.options || []).filter((o) => F().languageLevels(o.text)).length > 1;
        const said = desc.kind !== 'checkbox' && F().languageSaid(profile, ctx);
        if (!said || (tried === 'nomatch' && readable)) return null;
      }
      const v = F().resolve(r.type, profile, ctx);
      // A rejected fixed date or contradictory eligibility statement cannot be made true by rewording it.
      if (tried === 'nomatch' && (v?.earliest || v?.about === 'authorized' || v?.about === 'sponsorship')) return null;
      // Nor a source the list hasn't got (OCU Group's and Mountain Warehouse's got the AI's "LinkedIn" for Trackr), nor a
      // region of the US for a university in London (Atlas SP); an American one is in one of them. Nor which of a list's
      // ways of having applied here before is yours, which the log would have said.
      if (
        tried === 'nomatch' &&
        (r.type === 'job.referralSource' ||
          (r.type === 'compliance.previouslyApplied' && ctx.appliedHere?.length) ||
          (r.type === 'edu.studyRegion' && v?.iso2 !== 'US'))
      )
        return null;
      if (v && (desc.kind === 'checkbox' || (FOLLOW_UP.test(q) && !F().followUpAnswer(v, desc.kind)))) return null;
      if (notNeeded(desc, v, q)) return null;
      // A sanctions answer the rules couldn't settle ("It depends") is no answer to pass on. Nor is a yes or no read
      // only from what stands around the field (a fieldset's legend, a wrapper's id): the question itself may ask the
      // opposite ("…legal right to work in the UK without requiring a visa or sponsorship?" under a paragraph on
      // sponsorship).
      const around = r.source === 'rule' && r.score < 0.6 && /^(yes|no)$/.test(v ? v.canonical || '' : '');
      if (v && v.kind !== 'sanctions' && !around) guess = { type: r.type, value: v.text };
    }
    // "Please specify" after a diversity question is the AI's too when diversity questions are.
    const ownBefore = allows(allow, 'eeo.') ? /^(account\.|cc\.)/ : PRIVATE_BEFORE;
    if (prevType && ownBefore.test(prevType) && FOLLOW_ON.test(q)) return null;
    return { guess };
  }

  /** Explicit “please don’t use AI”, including in section notes and at the end of a long label. */
  function humanOnly(desc) {
    const s = desc.signals || {};
    return [
      desc.asks,
      desc.note,
      s.question,
      s.label,
      s.aria,
      s.nearby,
      s.describedby,
      s.preamble,
      s.section,
      s.sectionHelp,
      desc.placeholderRaw,
    ].some(U.noAiInstruction);
  }

  /**
   * A question for the AI as the fill sends it (an item of answers.answer): its words, help, section and options, and
   * what the rules made of it (`guess`: { type, value }, from forAi()). The fill adds the rest (id, the question
   * before it, a menu's options once opened). `language`: which one a language entry's "Reading" is about, said with its
   * section ("Languages 2: French").
   */
  function aiItem(desc, guess, language) {
    const s = desc.signals || {};
    const options =
      desc.options && desc.kind !== 'checkbox'
        ? desc.options
            .filter((o) => !o.disabled)
            .map((o) => U.cleanLabel(o.text, 200))
            .filter((t) => t && !M().isPlaceholder(U.normalize(t)))
        : null;
    return {
      question: U.cleanLabel(M().questionText(desc), 600),
      ...(humanOnly(desc) ? { humanOnly: true } : {}),
      help: U.cleanLabel(s.describedby || '', 300),
      // The rest of a long question read line by line: the paragraphs before what it asks, the notes after.
      context: U.cleanLabel(s.preamble || '', 900),
      kind: desc.kind,
      options: options && options.length ? options : null,
      multiple: desc.kind === 'checkboxes' || !!desc.multiple,
      maxLength: desc.maxLength || 0,
      section: U.cleanLabel([s.section, language].filter(Boolean).join(': '), 120),
      placeholder: U.cleanLabel(desc.placeholderRaw || '', 120),
      guess: guess || null,
    };
  }

  /**
   * The documents an upload takes, its own first: your CV's upload, when it takes several files ("Resume/CV/
   * Transcripts" on Workday), also takes your letter and transcript, those you have (`has(type)`), unless the form
   * has a separate upload for one (`uploadTypes`).
   */
  function carriedBy(desc, r, profile, uploadTypes, has) {
    if (r.type !== 'file.resume' || desc.kind !== 'file' || !desc.multiple) return [r.type];
    const s = desc.signals || {};
    const text = U.normalize([s.question, s.label, s.aria, s.nearby, s.group, s.section].filter(Boolean).join(' '));
    const also = F().uploadAlso(text, { multiple: true, profile, separate: uploadTypes });
    return [r.type, ...also.filter(has)];
  }

  /** Does your CV's upload ask for your letter in the same single file, on a form with no upload for one? */
  function lacksLetter(desc, r, uploadTypes) {
    if (r.type !== 'file.resume' || desc.kind !== 'file') return false;
    const s = desc.signals || {};
    const text = U.normalize([s.question, s.label, s.aria, s.nearby].filter(Boolean).join(' '));
    return F().uploadLacksLetter(text, { multiple: !!desc.multiple, separate: uploadTypes });
  }

  /** What a value looks like once in the field: the options it picks, or the text typed. */
  function shown(desc, v) {
    const p = picks(desc, v);
    if (p === null) return { text: M().formatForText(v, desc) || v.text || '' };
    const opts = desc.options || [];
    return { picked: p, text: p.map((i) => (opts[i] ? opts[i].text : v.text || '')).join(' | ') };
  }

  /**
   * Shared by Show detected fields and Page map. Keep projected choices local for the boxes that follow them.
   * Never open a menu to look for options, and never resolve a secret or put answers in the returned status.
   */
  function preview(profile, context, { docs, settings } = {}) {
    const choices = new Map();
    return (desc, r, i) => {
      if (!r?.type) return 'unknown';
      const def = F().DEFS[r.type];
      if (!def && r.type !== 'custom') return 'unknown';
      if (def?.secret) return 'secret';
      if (def?.file && !docs) return 'file';
      if (def?.leave || (def?.consent && !settings?.consents)) return 'consent';
      if (!profile) return 'unknown';
      if (desc.options?.length) choices.set(i, '');
      const d = field(desc, r, profile, context, {
        ctx: { consents: !!settings?.consents },
        followed: choices.get(r.follows),
      });
      if (d.action === 'upload') return docs[def.file] ? 'ok' : 'empty';
      if (d.action === 'skip' || (d.action === 'leave' && !d.unresolved)) return 'consent';
      if (d.action !== 'fill') return 'empty';
      if (desc.options?.length || ['select', 'radio', 'checkboxes'].includes(desc.kind)) {
        const choice = shown(desc, d.value);
        choices.set(i, choice.text);
        if (!choice.picked.length) return desc.kind === 'checkbox' ? 'consent' : 'nomatch';
      }
      return 'ok';
    };
  }

  /**
   * Every field of a page as a fill would leave it, without the page: what the profile puts in each (and which of a
   * list's options), what is left for you or missing, and what goes to the AI. One entry per descriptor:
   * { type, index, part, action, text, picked, ai, guess, withheld }, the action as field() says, or 'nomatch' (a list
   * none of whose options is yours) or 'none' (nothing recognised). opts: { docs: the documents you have by type
   * ('file.resume'…), consents, context (joined to the plan's), withheld: (item) => why the AI never sees an
   * aiItem() (answers.withheld), or null, allow: settings.aiSensitive (forAi(); the benchmark leaves it out, as a
   * fill with the defaults) }.
   */
  function page(descs, profile, opts = {}) {
    const { results, context } = M().plan(descs, profile, opts.planOpts);
    const ctx = Object.assign({}, context, opts.context);
    const docs = opts.docs || {};
    const uploadTypes = new Set(
      results.filter((r) => r && r.type && F().DEFS[r.type] && F().DEFS[r.type].file).map((r) => r.type),
    );
    const out = [];
    descs.forEach((desc, i) => {
      const r = results[i];
      const entry = { type: (r && r.type) || null, index: (r && r.index) || 0, part: (r && r.part) || null };
      if (!entry.type && r?.dropped) entry.dropped = r.dropped;
      let d = null;
      if (!r || !r.type) entry.action = 'none';
      else {
        // What the list a follow-up box follows came to hold; unknown for a menu whose options weren't read (its
        // pick is the page's to make), as for a fill before the menu is opened.
        const list = r.follows != null ? descs[r.follows] : null;
        const known = list && (list.options || []).length && out[r.follows];
        const followed = known ? out[r.follows].text || '' : null;
        const mirrored =
          r.mirrorOf != null && out[r.mirrorOf]
            ? out[r.mirrorOf].action === 'fill'
              ? out[r.mirrorOf].text || ''
              : ''
            : undefined;
        d = field(desc, r, profile, ctx, { ctx: { consents: !!opts.consents }, followed, mirrored });
        entry.action = d.action;
        if (d.action === 'upload') {
          const carried = carriedBy(desc, r, profile, uploadTypes, (t) => !!docs[t]);
          const have = carried.filter((t) => docs[t]);
          if (have.length) entry.text = have.join(' + ');
          else entry.action = 'missing';
        } else if (d.action === 'fill') {
          const seen = shown(desc, d.value);
          if (seen.picked && !seen.picked.length) entry.action = 'nomatch';
          else Object.assign(entry, seen);
        }
      }
      const on = conditionOn(r, i);
      const before = on >= 0 && out[on] ? beforeOf(descs[on], out[on].text) : null;
      const na = !['fill', 'upload'].includes(entry.action) && spare(desc, r, before, profile, ctx);
      if (na) Object.assign(entry, { action: 'fill' }, shown(desc, na));
      // What a fill leaves empty goes to the AI, when it may.
      if (!['fill', 'upload'].includes(entry.action)) {
        const prev = i > 0 && results[i - 1] ? results[i - 1].type : null;
        const tried = outcome(r, d, entry.action === 'nomatch' ? { status: 'nomatch' } : null);
        const ai = forAi(desc, r, profile, ctx, prev, before, opts.allow, tried);
        const at = (j) =>
          descs[j] ? { desc: descs[j], r: results[j], value: out[j] ? out[j].text || '' : '', by: 'rules' } : null;
        const follows = questionBefore(at, i, opts.allow);
        const why = ai && opts.withheld ? opts.withheld({ ...aiItem(desc, ai.guess), follows }) : null;
        if (why) entry.withheld = why;
        else if (ai) {
          entry.ai = true;
          if (ai.guess) entry.guess = ai.guess.value;
        }
      }
      out.push(entry);
    });
    return out;
  }

  const decide = {
    OUTCOMES,
    outcome,
    field,
    picks,
    preview,
    spare,
    forAi,
    aiItem,
    humanOnly,
    asks,
    forJob,
    hidesAnswer,
    follows,
    questionBefore,
    beforeOf,
    conditionOn,
    carriedBy,
    lacksLetter,
    page,
    contextOf,
    FOLLOW_UP,
  };
  JTF.decide = decide;
  if (typeof module === 'object' && module.exports) module.exports = decide;
})(typeof globalThis !== 'undefined' ? globalThis : this);
