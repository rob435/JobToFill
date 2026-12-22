/*
 * JobToFill — which of a page's words are somebody's answers: a review ("Gender" over "Woman"), a table, a card, a
 * line that says both ("Disability: Yes"), a sentence that repeats it ("You told us that you have…"). Reviews are laid
 * out in more ways than any list of shapes holds, so this asks two things. Is a line right after a private question
 * its answer, however the two stand on the page? And does the page show somebody's answers at all (a review, a
 * summary, a panel of what was saved)? There every line is an answer unless it is plainly the page's own: a question or a
 * label, a heading, a button, the employer speaking. On a form it is the other way round: the page's words stay unless
 * they are plainly an answer. It reads lines as content/given.js finds them, and changes nothing.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  if (JTF.review) return;
  const U = JTF.util;
  const dom = () => JTF.dom;

  const alnum = (s) => /[\p{L}\p{N}]/u.test(s);
  const count = (s) => s.split(/\s+/).filter(Boolean).length;
  const tidy = (s) => s.replace(JTF.redact.UNSEEN, '').replace(/\s+/g, ' ').trim();
  const classOf = (el) => el.getAttribute('class') || '';
  /** Its names, one by one: "MuiChip-label" is a chip's. */
  const marks = (el) => classOf(el).replace(/([a-z])([A-Z])/g, '$1-$2');

  /* ------------------------------------------------------------- how words read */

  // The employer's own voice, which no answer has: "Diversity" over "We welcome everyone".
  const PROSE = /\b(we|us|our|ours)\b/i;
  // …or what the page tells the person: "Applicants should also be aware that…", "You can change this", and the same in
  // other languages.
  const TELLS =
    /\b(we|us|our|ours|applicants?|candidates?|employees|please)\b|(^|[.!?]\s+)(you|your|this|these|every|all|any|if you)\b|\b(ihre?n?|wir|uns(er\w*)?|bewerber\w*|vous|votre|nous|notre|nos|candidats?|usted|nuestr\w+|candidatos?|nostr\w+|candidati|onze|sollicitant\w*|jouw)\b/i;
  // The person speaking, or a bare answer.
  const SPEAKS =
    /(?<![(.])\b(i(?![.)])|i[’'](m|ve|d|ll)|my|me|myself|mine|ich|mein\w*|je|j[’']ai|mon|soy|tengo|sono|ho|ik|mijn|eu|jestem|mam)\b/i;
  const ANSWERS =
    /^(yes|no|none|n\/a|ja|nein|oui|non|s[ií]|sim|não|nao|tak|nie|nej|kyllä|ei|ano|igen|nem|evet|hayır|да|нет|はい|いいえ|是|否)(?![\p{L}\p{N}])|\b(prefer not|rather not|decline|choose not)\b/iu;
  // …or agreeing to what they are asked: "I consent to Harbourline storing my responses".
  const AGREES = /\bi (\w+ )?(consent|agree|acknowledge|certify|confirm|authori[sz]e|understand|declare|accept)\b/i;
  // What a private kind of question is answered with, however like a question's words it is.
  const A_CHOICE =
    /^((not |an? |i am )*((other )?protected|disabled|recently separated|active duty\b.*|armed forces\b.*) veteran\b|(not )?hispanic\b|latin[oax]\b|trans(gender|sexual)?( (man|woman|male|female))?$|lgbt\w*\+?$|(non-?|not )?disabled$|heterosexual|non-?binary)/i;
  // What somebody has or is, which would be a question only beside a tick box ("Type 1 diabetes", "Wheelchair user")…
  const HAS =
    /\b(asthma\w*|asthme|diab[eè]t\w*|epilep\w*|[eé]pilep\w*|dyslexi\w*|dysprax\w*|dyscalcul\w*|adh[ds]|tdah|autis\w*|asperger\S*|depressi\w*|anxiety|bipolar|schizo\w*|hiv|cancer|krebs|deaf\w*|blind\w*|sighted|(hearing|visual(ly)?|sight|physical(ly)?|speech|mobility) (impair\w*|loss|disabled)|wheelchair\w*|rollstuhl\w*|allerg(y|ic|ie|ia)|migraines?|\w*arthritis|sclerosis|scl[eé]rose|crohn\S*|colitis|ptsd|ocd|fibromyalgia|lupus|c?o?eliac|stammer\w*|stutter\w*|eczema|tourette\S*|sickle cell|(heart|skin|lung|back|eye|kidney|liver) (condition|disease|injury|problems?)|narcolepsy|endometriosis|learning difficult(y|ies)|married|divorced|separated|widowed|civil partnership|verheiratet|geschieden|verwitwet|ledig|mari[eé]e?|divorc[eé]e?|casad[oa]|solter[oa]|divorciad[oa]|bisexual|pansexual|lesbian|refugee|asylum seeker|pregnant|maternity leave|carer|extra time|step.free( access)?|interpreter|large print|(union|party) member|halal|kosher|rqth|schwerbehindert\w*|behindertenausweis|alcoholic)\b/i;
  // …unless it names the subject ("Diabetes status", "Cancer history"), or something the employer has ("Autism network").
  // What is numbered: a paper of yours, with its number after it or, as often, what to upload of it.
  const PAPERS =
    /^(your |my )?((uk |us |eu |national |valid )*(passport|visa|identity card|id card|national id|driv(ing|er[’']?s) licen[cs]e|residence permit|brp)|(personal)?ausweis|reisepass|passeport|pasaporte|passaporto|paspoort)( (or|and) .{2,30})?$/i;
  const BARE = /^(yes|no|ja|nein|oui|non|s[ií]|sim|n[aã]o|tak|nie)\.?$/i;
  const ABOUT =
    /\b(details?|information|history|status|needs|requirements?|adjustments?|support|number|types?(?! [12]\b)|dates?|do|does|did|are|have|has|had|any|which|what|if|your|you|of|name)\b/i;
  // What somebody says they are, on its own under a heading that only names the subject ("Diversity monitoring").
  const WHO =
    /^((i am|an?|cis\w*|trans\w*) )*((non-?)?disabled|woman|man|female|male|non-?binary|agender|gender ?(fluid|queer)|heterosexual|straight|gay( or lesbian)?|lesbian|bi(sexual)?|pansexual|asexual|queer|christian|catholic|muslim|hindu|sikh|jewish|buddhist|atheist|agnostic|no religion|(white|black|asian|mixed|arab|chinese|indian|pakistani|bangladeshi|african|caribbean|hispanic|latin[oax])\b.{0,40}|prefer not to (say|answer)|yes|no)( (woman|man|person|female|male))?$/i;
  const SUBJECT = /\b(diversity|equality|equal opportunit\w*|demographics?|eeo|monitoring|about you|inclusion)\b/i;
  const saysWho = (s) => s.split(/\s*[,;|·/]\s*/).every((x) => WHO.test(x));
  // …by what it is said of: two of these side by side are one person's ("Woman", "Black African", "Disabled").
  const WHAT = [
    /^((cis|trans)\w* )?(woman|man|female|male|non-?binary|agender|gender ?(fluid|queer))$/i,
    /^(white|black|asian|mixed|arab|chinese|indian|pakistani|bangladeshi|african|hispanic|latin[oax])\b/i,
    /^(christian|catholic|muslim|hindu|sikh|jewish|buddhist|atheist|agnostic|no religion)$/i,
    /^(heterosexual|straight|gay|lesbian|bi(sexual)?|pansexual|asexual|queer)$/i,
    /^(non-?)?disabled( person)?$/i,
  ];
  const whatOf = (s) => (saysWho(s) ? WHAT.findIndex((re) => re.test(s)) : -1);
  // A line that says how to answer, under a question: "Please choose one", "(optional)", "Answered on 3 May".
  const NOTE =
    /^(please|select|choose|enter|tick|pick|type (?!\d|i\b|a\b|b\b|one\b|two\b)|note|for example|e\.?g|answered (on|at|by)|last (saved|updated|changed)|saved|dd|mm|yyyy)\b|^this (question|information|field|helps|is)\b|^(optional|required|voluntary|today|yesterday|just now)$|^\([^)]*\)$|^\((i\.?e|e\.?g|for example|please|select|tick|if|optional|completion|voluntary)\b|^\d{1,2}[:.]\d{2}( ?[ap]\.?m\.?)?$|^\d+ \w+ ago$/i;
  // A page's message, a definition, a list of what counts: "Email is required", "A person having origins in…".
  const EXPLAINS =
    /\b(is|are) (a )?(required|mandatory|invalid|missing|not valid)\b|\brequired field\b|\b(is|are) (entirely |completely |strictly )?(voluntary|optional|confidential|anonymous)\b|\bmust be\b|\bcan(not|[’']t) be (blank|empty)\b|^(an?|any|the) (person|individual|veteran|disability|condition|employee)s?\b|\bmeans\b|^(an?|the) [\w* -]{1,40} (is|means|includes) (an?|any|the)\b|\b(includ(es?|ing)|limited to|such as|defined (as|by)|as follows|refers to|entitled to)\b|^(only )?(used|collected|needed|shown|shared|stored|kept|asked|processed|required|held)\b.*\b(for|by|to|with|only|if)\b/i;
  // The head over an employer's own words, as often as over yours, when nothing (a colon, a question mark) says it asks.
  const TOPIC =
    /^(diversity|equality|inclusion|equal (opportunit\w*|employment)|health|wellbeing|legal|compliance|log ?in|sign ?in)([/ ]+(or |and )?(register|sign ?up))?( (and|&) \S+)*( (insurance|cover|care|plan|benefits?|statement|policy|monitoring))?$/i;
  // What an employer has and says, named after the same things: a gender pay gap, a disability network, medical insurance.
  const EMPLOYERS =
    /\b(pay gap|networks?|insurance|cover(age)?|leave|benefits?|polic(y|ies)|statements?|act|acts|inclusion|commitment|committed|awareness|confident|scheme|programmes?|programs?|communit(y|ies)|champions?|training|support (line|team)|notice|rights|definitions?|reports?|employer|posters?|checks?|branch|university|college|school|hospital|includes?|limited to|classification|categories|accommodations?|days|holiday|self-?identification|forms?|disclosures?|surveys?|questionnaire|facts?|figures?|(diversity|equality|monitoring|personal) data|guide|guidance|help|faqs?|requirements?|strength|rules|health (support|care|cover|plans?|services?)|pre-?employment (medicals?|screening))\b|^(build|join|shape|discover|explore|meet)\b/i;
  const A_LIST = /^\p{Ll}[^,]*(,[^,]+){3}/u; // the middle of a sentence: "colour, religion, origin, age, sexual orientation, physical/"
  // A job named after one: "Nurse, Mental Health", "Disability Adviser", on a list of them.
  const A_JOB =
    /\b(advis[eo]r|nurse|writer|assistant|officer|manager|analyst|engineer|consultant|director|specialist|coordinator|associate|intern(ship)?|trainee|graduate|technician|therapist|doctor|counsel|paralegal|scientist|researcher|developer|administrator|executive|head of|lead|vice president|partner|buyer|worker|teacher|lecturer)\b/i;
  // A question to the employer ("Can I apply if…?", "Do you hire people with…?"), on a page of them.
  const FAQ =
    /^(how |what |when |where |if |why |which )*(can|could|do|does|will|would|may|might|should|must|am|is|are) (i|my|there|it|the|an?|applicants?|candidates?)\b|^(what|how|when) (happens|if)\b|^(how do (you|i|we) know|what (counts|qualifies|is (considered|meant|classed)))\b/i;
  const OFFER =
    /^(do|does|will|can) (\S+ ){1,3}?(offer|provide|hire|recruit|accept|pay|consider(?! your)|welcome|employ|sponsor (visas|candidates|applicants))\b/i;
  const toThem = (q) =>
    OFFER.test(q) ||
    /^(are you sure|interested in|how do you know|need (help|an?|more|any|support)|want (to|help)|(have|got) (a |any )?questions?|any questions|forgot(ten)?|lost|already (have|registered)|new (here|to)|not (a|you|registered)|what .* looks? like|what .* (could|can|may|might) (be|include|look like))\b/i.test(
      q,
    ) ||
    (FAQ.test(q) && !TO_YOU.test(q));
  // …and one to the applicant.
  const TO_YOU = /\b(you|your|yourself)\b/i;
  // An instruction that asks: "Please select the ethnicity which…", "Tell us about any support you need".
  const ASKS_FOR =
    /^(please |kindly |bitte |veuillez |merci d[e’'] ?|por favor,? |prego )*(tell|give|select|choose|indicate|describe|state|provide|specify|confirm|list|enter|tick|check|explain|share|outline|which|what|do|does|did|are|is|were|have|has|will|would|can|how|when|where|who|why|to what|geben|wählen|nennen|haben|sind|indi[qc]\w*|souhaite\w*|êtes|avez|seleccion\w*|tiene|heb|ben|bent|você|czy|possui|any|details)\b/i;
  // …and one that comes to it: "Military service – please list any prior or active service".
  const ASKS_INSIDE =
    /^if\b(?=(\S+\s+){0,28}\S+$).*\b(specify|describe|details?|state|explain|which|what|list|provide|enter|put|give|let us know|write|indicate)\b|\bplease (confirm|list|state|select|indicate|tell|describe|specify|give|provide)\b|\bwhich of the following\b|[,.–-] (do|are|have|were|did) you\b/i;
  // A page's sentence that says what you gave, from its start: "You told us that you have…", "You answered “…”".
  const TOLD =
    /^(?:[^.?!:;]{0,40},\s*)?(?:(?:as|because|since|and|that) )?(?:you(?:[’']ve| have)?(?: also)? (?:told|said|answered|selected|chose|chosen|declared|stated|indicated|gave|given|disclosed|reported|identified|described|let us know)|sie haben\b.{0,40}\b(?:angegeben|geantwortet|ausgewählt)|vous avez (?:indiqué|déclaré|répondu|sélectionné)|(?:usted )?ha (?:indicado|declarado|seleccionado|indicato|dichiarato))\b(?: (?:us|that|as|yes to|no to|a|an))*[:,]?/i;
  const toldIn = (s) => (/[?？]$/.test(s) || /^if\b/i.test(s) || WRONG.test(s) ? null : TOLD.exec(s));
  const WRONG =
    /\b(does not (meet|match)|is (not|already) \w+|invalid|incorrect|wrong|too (many|few|long|short)|not (valid|allowed|supported))\b/i;
  // "Your answer: Black Caribbean".
  const YOUR_ANSWER =
    /^\s*(?:(?:your|my|ihre|votre|tu|su|la tua) )?(?:answers?|responses?|antwort|réponse|respuesta|risposta|antwoord|resposta|odpowiedź|回答|答案)\s*[:：]?\s*/i;
  // A review's own buttons, which stand beside an answer.
  const ACT =
    /^(edit|change|update|remove|delete|view|show|hide|more|back|add|expand|collapse|bearbeiten|ändern|modifier|editar|modificar|modifica|wijzig(en)?|bewerken)( \S+){0,3}$/i;
  // …and what a page has you press beside a question, when it is pressed.
  const PRESSED =
    /^(attach|upload|browse|choose|drag|dropbox|google drive|onedrive|enter manually|paste|clear|cancel|close|save|log ?in|sign (in|up|out)|register|search|apply|skip|start|open|download|print|copy|share|get started)\b/i;
  const CHANGES = /^\s*(edit|change|update|remove|view|clear|delete)\s+((your|my|the)\s+)?/i;
  // Names of what is beside them, by tag or by class ("card__label", "question-title").
  const LABEL_TAG = /^(label|legend|dt|th)$/;
  const HEADING = /^h[1-6]$/;
  const NAMED = /(^|[\s_-])(label|question|title|key|term|heading|caption|q)s?([\s_-]|$)/i;
  const NOT_NAMED =
    /(^|[\s_-])(chips?|tags?|pills?|badges?|options?|answers?|values?|selected|choices?|content)([\s_-]|$)/i;
  // A list of the pages or the steps of the site, not of answers.
  const STEPS =
    /(^|[\s_-])(steps?|stepper|progress|progressbar|progress-bar|breadcrumbs?|wizard-(nav|steps)|pagination|nav|navbar|navigation|toc)([\s_-]|$)/i;

  // City, country, school, degree and job titles stay, on a review too: they are what the form's lists are made of.
  const STAYS =
    /^(address\.(city|state|country)|location|edu\.(school|degree|field|level|qualification|country|location)|exp\.(title|country|location)|job\.(currentTitle|locations|departments))$/;
  /** …unless it is something you were asked of a job ("Who told you about this role?"). */
  const stays = (it) => STAYS.test(it.type) && !(it.asks && /^(exp|job)\./.test(it.type));
  // Whose details they are, when a list has several: an application's, not the job's.
  const YOURS =
    /^(name\.|email|phone|dob$|address\.(line|street|full|postal)|links\.|account\.username$|personal\.|nationality$)/;
  // What such a detail looks like: the rules take a label for one of yours by its words alone ("Jane Street event").
  const FITS = [
    [/^email/, /^(?!(careers?|jobs?|recruit\w*|talent|hr|info|contact|support|help|hello|privacy|early\W?careers|graduates?|admin|enquir\w+|team)\b)\S+@\S/i], // prettier-ignore
    [/^(phone|personal\.phone)/, /(\d[^\p{L}]*){7}/u],
    [/^dob$/, /\d/],
    [/^address\.postal/, /\d/],
    [/^address\./, /\d.*\p{L}|\p{L}.*\d/u],
    [/^links\./, /[\p{L}\d]\.\p{L}{2,}|^@\S+$/u],
    [/^account\./, /^\S+$/],
    [
      /^name\./,
      /^\p{Lu}[\p{L}\p{M}.'’-]*(\s+[\p{L}\p{M}.'’-]+){0,4}$|^[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]{2,6}$/u,
    ],
  ];
  const fits = (type, value) => {
    const [, re] = FITS.find(([t]) => t.test(type)) || [];
    return alnum(value) && (re ? re.test(value) : count(value) <= 5) && !voice(value);
  };
  // What an advert says beside its labels, and never an application.
  const ADVERT =
    /^(reports to|(working |weekly )?hours|contract( type)?|job (type|title|id|ref\w*|family|level|function|category|number)|department|team|business (unit|area)|closing (date|time)|deadline|apply by|posted( on| date)?|posting date|(job |vacancy |req\w* )?(ref|reference|requisition)( (number|no|id|code))?|(contact|hiring) (name|person|manager|email|phone)|recruiter|vacanc(y|ies)|openings|salary( range)?|pay( range)?|compensation|benefits|location|duration|length|employment type|start date|work(ing)? pattern|grade|band)$/;
  // What a job asks for as it gives its facts ("Security clearance: SC level").
  const JOBS =
    /\b(clearance|vetting|drug (test|screen)\w*|background (checks?|screening)|visas?|sponsorship|right to work|dbs|driving licen[cs]e|adjustments|health)\b/i;
  const FAMILY = /^(cookies?|provider|expiry|expiration|domain|description|duration|type|party|host)$/i; // a cookie table's heads
  const ANSWER_HEAD =
    /^((your|the) )?(answers?|responses?|antwort(en)?|réponses?|respuestas?|rispost[ae]|antwoord(en)?|respostas?|odpowied\S+|回答|答案)( (given|provided))?$/i;
  const DEFINES =
    /^(definitions?|description|meaning|explanation|examples?|purposes?|legal basis|retention( period)?|why .*|(what|how) (we|it) .*)$/i;

  // A page that is over what was given: "Review", "Check your answers", "Zusammenfassung", "確認".
  const REVIEW = new RegExp(
    [
      '^(final )?(review|summary|preview|overview|confirmation|application (summary|review|details|preview|overview)|review (and|&) (submit|sign|send|confirm)|check (and|&) (send|submit))\\b',
      '\\b(review|check|confirm|verify|summary of|preview|edit) (your|my|the|all|these|this)? ?(application|answers|details|information|responses|submission|profile|entries)\\b',
      '\\b(your|my|submitted) (application|answers|responses|submission)\\b(?! (to|will|for|has|is|process)\\b)',
      '(über)?prüfen|zusammenfassung|übersicht|vorschau|ihre angaben|vérifi|récapitulati|résumé de|aperçu|revis(ar|e|ión|a)\\b|resumen|comprueb|riepilogo|verifica|controll|revisione|overzicht|samenvatting|rever\\b|resumo|podsumowani|sprawdź|przegląd|granska|sammanfattning|gennemse|oversikt|oversigt|opsummering|sammendrag|tarkista|yhteenveto|kontrola|zkontroluj|souhrn|přehled|összefoglal|ellenőr|revizui|rezumat|gözden geçir|özet|kontrol|провер|обзор|сводка|перевір|επισκόπηση|έλεγχο|σύνοψη',
      '確認|确认|確定|检查|預覽|预览|核对|概要|확인|검토|요약|مراجعة|ملخص|تأكيد|סקיר|סיכום|בדיקה|ตรวจสอบ|สรุป|xem lại|kiểm tra|tóm tắt|tinjau|ringkasan|periksa|समीक्षा',
    ].join('|'),
    'i',
  );

  const TITLED =
    /^(review|check|confirm|verify|preview|summary of)( and \w+)? (your|my|the) (application|answers|details|information|responses)\b.{0,60}$|^(your|my) (application|answers|responses)( (summary|details|preview|review|overview))?$|^application (summary|review|preview|details)$/i;
  // …said so plainly that whatever it lists is an application, in a language no rule knows ("Granska din ansökan").
  const REVIEWS =
    /\b(review|check|confirm|verify) (your|my|the|all|these)? ?(application|answers|details|information|responses|submission)\b|\b(your|my|submitted) (application|answers|responses)\b(?! (to|will|for|has|is|process)\b)|prüfen|vérifi|récapitulati|revis(ar|e|a)\b|comprueb|riepilogo|verifica|controleer|rever\b|podsumowani|sprawdź|granska|gennemse|tarkista|zkontroluj|ellenőr|összefoglal|revizui|gözden geçir|провер|перевір|έλεγχο|確認|确认|核对|확인|검토|مراجعة|סקיר|סיכום|ตรวจสอบ|xem lại|kiểm tra|periksa/i;

  const LONG = 1200; // characters of one question
  const TYPES = 1500; // labels the rules are asked about, on one page

  /**
   * What a page's lines ask: labels are shaped alike and come back often, so each is read once. `ask(line, sure)`:
   * { question, asks (it ends "?"), colon, type, privacy, pure (no answer reads so), has (it names what somebody may
   * have: "Asthma") } or null for a line that isn't shaped like a question or a label; `sure`: the page's own markup
   * says it is one, whatever its shape.
   */
  function reader() {
    const known = new Map();
    let asked = 0;

    /** What the rules take a line for; '' when they don't know, or the page has too many lines to ask about them all. */
    function typeFor(question) {
      if (++asked > TYPES) return '';
      try {
        const desc = {
          kind: 'text',
          inputType: 'text',
          autocomplete: '',
          maxLength: 0,
          placeholderRaw: '',
          options: null,
        };
        const [r] = JTF.matcher.plan([{ ...desc, signals: { label: question } }], null).results;
        return (r && r.type) || '';
      } catch (err) {
        return ''; // the page the rules couldn't read: its words still say what is private
      }
    }

    function read(text, sure) {
      const asks = /[?？]$/.test(text);
      const question = text.replace(/\s*[:：]$/, '');
      if (!/\p{L}/u.test(question) || question.length > LONG) return null;
      const within = !asks && /[?？](\s|$)/.test(question); // "Heb je een arbeidsbeperking? Vul dit alleen in als je wilt."
      const n = count(question);
      const short = n <= 8 && !/([.!…;,]|\d{4})$|@/.test(question.replace(/\b(no|nr|num|ref|ins|nat)\.$/i, '')) && !PROSE.test(question); // prettier-ignore
      const asksFor = within || ASKS_FOR.test(question) || ASKS_INSIDE.test(question) || AGREES.test(question);
      if (!sure && !asks && !short && !asksFor) return null;
      if (!sure && !asks && ANSWERS.test(question)) return null;
      // ("Your answer: Trans woman": by its own words no question, however private what it says.)
      const [lead] = YOUR_ANSWER.exec(text) || [''];
      if (!asks && /[:：]/.test(lead) && alnum(text.slice(lead.length))) return null;
      const type = typeFor(question);
      const theirs = /^(edu|exp|job)\./.test(type) && STAYS.test(type) && !asks; // "Medical school"
      const privacy = theirs ? '' : JTF.redact.privateAs({ type, question });
      // A long line that only tells is a question where it asks about something private.
      if (!sure && !asks && !within && !short && !privacy) return null;
      const colon = question !== text;
      const choice = A_CHOICE.test(question) || (!asks && !within && !AGREES.test(question) && SPEAKS.test(question));
      const has = !sure && !asks && !within && !colon && n <= 8 && HAS.test(question) && !ABOUT.test(question) && !EMPLOYERS.test(question); // prettier-ignore
      const pure = !choice && (asks || within || colon || ((!!type || !!privacy) && n <= 8 && !/^\d/.test(question)));
      return { question, asks: asks || within, colon, type, privacy, pure, choice, has, words: n };
    }

    return (line, sure = false) => {
      const text = tidy(line)
        .replace(/^(?:(?:question|q)\s*)?\d{1,3}\s*[.:)|–-]\s*(?=\S*\p{L})/iu, '')
        .replace(/\s*\((optional|required|if applicable)\)$/i, '')
        .replace(/^[*✱]\s*/, '')
        .replace(/[\s*✱]+$/, '');
      const key = `${sure ? 1 : 0}${text}`;
      if (!known.has(key)) known.set(key, text ? read(text, sure) : null);
      return known.get(key);
    };
  }

  /** Is a question private, and yours to answer: not the employer's pay gap, or what somebody asks them? */
  const asksYou = (it) =>
    !!it &&
    !!it.privacy &&
    !toThem(it.question) &&
    !(A_LIST.test(it.question) && !it.asks) &&
    (it.asks ||
      ASKS_FOR.test(it.question) ||
      AGREES.test(it.question) ||
      (!EMPLOYERS.test(it.question) && !A_JOB.test(it.question) && (it.colon || !TOPIC.test(it.question))));

  /** Does a line only say how to answer, or that an answer comes ("Your answer:")? */
  const isNote = (said, s = said.replace(/^[\s–—:*-]+/, '')) =>
    NOTE.test(s) || (YOUR_ANSWER.test(s) && !alnum(s.replace(YOUR_ANSWER, '')));

  // The employer, whatever question the words stand after: "We ask so that we can support you."
  const SPEAKS_TO_YOU =
    /\b(we|us|please|you|your|yourself|applicants?|candidates?|employees)\b|\b(wir|vous|votre|nous|usted|onze|uns)\b|\bour (team|recruit\w*|polic\w*|process\w*|website|people|compan\w*|firm|commitment|offices?|careers?|clients?)\b/i;

  /** Is this the employer speaking, rather than somebody answering? `after`: a question that was asked of you. */
  const SENDS = /^(contact|get in touch|speak to|click|read|visit|learn|find out|let us|tell us|see) \S+/i;
  const voice = (said, after, s = said.replace(YOUR_ANSWER, '')) =>
    !SPEAKS.test(s) &&
    !ANSWERS.test(s) &&
    ((after ? SPEAKS_TO_YOU : TELLS).test(s) || EXPLAINS.test(s) || SENDS.test(s) || WRONG.test(s));

  // What parts one line's several answers: "Role: Analyst | Gender: Woman", "Name: Ada, gender: woman".
  const PARTS = /\n\s*(?=[^\n:：]{1,80}[:：])|\s*[|•·;]\s*|\t+|\s{3,}|,\s+(?=(?:[^\s,:|]+\s){0,3}[^\s,:|]+\s*[:：])/g;

  /**
   * Where the answers are in a line that holds its questions too: [{ ask, from, to }] of "Gender: Female", "Do you have a
   * disability? Yes", "Q14 | Marital status | Separated". `all`: also those that aren't private; `label`: the page's
   * markup makes the whole line one ("Grad der Behinderung (GdB)").
   */
  function inLine(text, ask, all, label) {
    const out = [];
    const wanted = (it) =>
      !!it && !it.choice && (asksYou(it) || (all && (it.colon || it.asks || !!it.type || !!it.privacy)));
    const put = (it, from, to) => {
      const s = text.slice(from, to);
      if (alnum(s)) out.push({ ask: it, from: from + s.match(/^\s*/)[0].length, to: to - s.match(/\s*$/)[0].length });
    };
    const pieces = [];
    let at = 0;
    for (const m of text.matchAll(PARTS)) {
      pieces.push([at, m.index]);
      at = m.index + m[0].length;
    }
    pieces.push([at, text.length]);
    let open = null; // the label a piece of its own is, whose answer is the next
    for (const [from, to] of pieces) {
      const piece = text.slice(from, to);
      if (!alnum(piece)) continue;
      const found = both(piece, ask, wanted, { all, label, several: pieces.length > 1 });
      if (found) {
        put(found.ask, from + found.at, from + (found.to || piece.length));
        open = null;
        continue;
      }
      const it = pieces.length > 1 ? ask(piece) : null;
      if (wanted(it) && it.words <= 8 && it.pure && !/;/.test(text)) open = it;
      else if (open) {
        if (!isNote(tidy(piece)) && !voice(tidy(piece), open.asks)) put(open, from, to);
        open = null;
      }
    }
    return out;
  }

  /** The question a piece starts with and where its answer starts: { ask, at }, or null. */
  function both(text, ask, wanted, { all, label, several }) {
    const at = [];
    const last = Math.max(text.lastIndexOf('?'), text.lastIndexOf('？'));
    if (last > 0) at.push([last + 1, last + 1, '?']);
    for (const m of text.matchAll(/(?<=[\p{L}\p{N})*"”'’.])\s*[:：](?!\/\/)(?!\d\d)/gu))
      at.push([m.index, m.index + m[0].length, ':']);
    const arrow = /\s(?:→|⇒|=>?|»|[✓✔☑])\s/.exec(text);
    if (arrow) at.push([arrow.index, arrow.index + arrow[0].length, ':']);
    const dash = !label && /\s[–—-]\s/.exec(text);
    if (dash) at.push([dash.index, dash.index + dash[0].length, '-']);
    // "Change gender, currently woman", "Edit religion (Rastafarian)": a button that says what it changes.
    const now = /(?:,\s+currently|,?\s+(?:is set to|set to|now set to|current (?:value|answer)))\s*:?\s+/i.exec(text);
    if (now) at.push([now.index, now.index + now[0].length, '=']);
    const bracket = !label && /\s\((?=[^)]{2,80}\)$)/.exec(text);
    if (bracket) at.push([bracket.index, bracket.index + bracket[0].length, '(']);
    let from = 0;
    for (const [to, next, by] of at) {
      const rest = text.slice(next, by === '(' ? -1 : undefined);
      if (!alnum(rest)) continue;
      const before = text.slice(from, to);
      const it = ask(/[=(]/.test(by) ? before.replace(CHANGES, '') : before);
      if (!it && by === ':') from = next; // "Question 7: Ethnic group: …"
      if (!wanted(it)) continue;
      const s = tidy(rest);
      if (/^\(?[a1]\) /i.test(s)) continue; // "…of your household: (a) currently employed by, (b)…"
      // After a question mark or a colon, unless the page goes on speaking.
      if (
        isNote(s) ||
        (/[?？]$/.test(s) && ASKS_FOR.test(s)) ||
        (by === '?' && (ASKS_FOR.test(s) || /^if\b/i.test(s)) && !SPEAKS.test(s))
      )
        continue;
      if (voice(s, it.asks || by === ':') && !(all && !TELLS.test(s))) continue;
      if (by === ':' && !all && !(several && /[|•·]/.test(text)) && count(s) > (it.asks ? 60 : 30) && !SPEAKS.test(s))
        continue;
      if (by === '-' && (!it.privacy || !it.pure || it.words > 5 || (count(s) > 10 && !SPEAKS.test(s)))) continue;
      if (by === '(' && (!it.privacy || !it.pure || it.words > 5 || /^(e\.?g|if|for|optional|required|act|us|uk|please|self|as|or|and|dd|mm|m\/f|f\/m|max)\b|\bonly\b|\d/iu.test(s) || /^\p{Lu}\p{L}{0,4}\p{Lu}$/u.test(s))) continue; // prettier-ignore
      return { ask: it, at: next, to: by === '(' ? text.length - 1 : 0 };
    }
    return null;
  }

  /**
   * The answers on a page: [{ line, from, to, ask, choice }], `choice` for a drawn list's options, which stay. `page`:
   * { doc, lines, tables } of given.js's linesOf(); `asks`: how many of its boxes ask something; `near(line)` is it
   * among a box's own words; `mine(text)`: does it say one of your details, and which kind; `questionsOf(box)`;
   * `known(box)`: a box the rules know, for no private answer.
   */
  function answersOn({ doc, lines, tables }, { ask, asks, near, mine, questionsOf, known }) {
    const found = new Map(); // line -> { line, from, to, ask, choice }
    const put = (line, it, from = 0, to = line.text.length, more = {}) => {
      const lead = from ? null : YOUR_ANSWER.exec(line.text);
      if (lead && /[:：]\s*$/.test(lead[0]) && alnum(line.text.slice(lead[0].length))) from = lead[0].length;
      if (!found.has(line)) found.set(line, []);
      found.get(line).push({ line, ask: it || NOBODYS, from, to, ...more });
    };
    const over = (p, l) => p.node.parentElement || l.el; // (right in a shadow root or a template: none)
    const by = (l) => over(l.parts[0], l);
    const look = (l) => `${l.el.localName}.${classOf(l.el)}|${by(l).localName}.${classOf(by(l))}`;
    const tagged = (l) =>
      [l.el, by(l)].some((el) => LABEL_TAG.test(el.localName)) || !!(l.cell && l.cell.matches('[role="term"]'));
    const named = (l) => [l.el, by(l)].some((el) => NAMED.test(marks(el)) && !NOT_NAMED.test(marks(el)));
    const headed = (l) =>
      !l.box && (HEADING.test(l.el.localName) || HEADING.test(by(l).localName) || !!l.el.closest('[role="heading"]'));
    const askOf = (l) => (l.box ? null : ask(l.text, tagged(l) || headed(l)));
    const linked = (l) => !!l.press || !!by(l).closest('a[href]');
    const acts = (l) =>
      !l.box &&
      (ACT.test(tidy(l.text)) || (linked(l) && (PRESSED.test(tidy(l.text)) || (!!l.press && goesOn(l.text)))));
    const holds = (el, l) => dom().containsAcross(el, l.box || l.el);
    // How many lines each element holds, how many of them are boxes, and which is the first: a page has thousands.
    const holding = new Map();
    lines.forEach((l, i) => {
      for (let el = l.box || l.el; el; el = dom().parentOf(el)) {
        const h = holding.get(el) || { all: 0, boxes: 0, first: i, last: i };
        h.all++;
        if (l.box) h.boxes++;
        h.last = i;
        holding.set(el, h);
      }
    });
    const held = (el) => holding.get(el) || { all: 0, boxes: 0, first: 0, last: -1 };
    /** The smallest element that holds two lines. */
    const around = (a, b) => {
      let el = a.box || a.el;
      while (el && !holds(el, b)) el = dom().parentOf(el);
      return el;
    };
    const sectionOf = (l) =>
      dom().closestAcross(l.el, 'section, article, main, form, dialog, [role="dialog"], [role="region"], body');

    /* What answers a label. */

    /** Is line `i` what somebody has ("Asthma"), and no question about it, as it is over a bare "Yes" or "No"? */
    const isHad = (i, it) =>
      !!it && it.has && !(lines[i + 1] && !lines[i + 1].box && BARE.test(tidy(lines[i + 1].text)));

    /** Is this line, met right after question `l`, another question rather than its answer? */
    function anotherQuestion(j, l, first) {
      const n = lines[j];
      const it = askOf(n);
      if (!it || it.choice) return false;
      if (isNote(tidy(n.text)) || isHad(j, it)) return false;
      if ((it.asks && !(first && it.words > 25)) || it.colon) return true;
      const s = tidy(n.text);
      if (ANSWERS.test(s) || SPEAKS.test(s) || (n.cell && n.cell.matches('dd, [role="definition"]'))) return false;
      const isLabel = tagged(n) || it.pure || (named(n) && look(n) !== look(l)) || (named(n) && !first);
      if (!first) return isLabel || (look(n) === look(l) && named(n));
      if (!isLabel) return false;
      // Two labels one after the other are two questions when the second has something after it that is none.
      const next = lines[j + 1];
      if (!next || next.box || !holds(sectionOf(l) || doc.body, next))
        return tagged(n) && !(tagged(l) && it.words <= 6);
      const then = askOf(next);
      return !(then && !then.choice && then.pure && !isHad(j + 1, then)) || next.bound === n.bound;
    }

    /** Is a box's question this one, with its note or without ("What is your gender? This information will not be…")? */
    const same = (a, b) => a === b || (a.length > 5 && b.length > 5 && (a.includes(b) || b.includes(a)));

    /** The lines after question `i` up to the next question, box or section; `help` when a box asks the same. */
    function after(i) {
      const l = lines[i];
      const section = sectionOf(l) || doc.body;
      const asked = U.normalize((askOf(l) || {}).question || '');
      const out = [];
      let within = null;
      for (let j = i + 1; j < lines.length; j++) {
        const n = lines[j];
        if (!holds(section, n) || (within && !holds(within, n)) || !!n.aside !== !!l.aside) break;
        if (n.box) {
          const theirs = questionsOf(n.box);
          const own = out.some((o) => o.el.contains(n.box)); // Ant's "+44" around its search box: the widget's words
          // (A line the box is known by is its label, however close: Sesame's "Location" after its "Gender" list.)
          const its = known(n.box) ? out.filter((o) => theirs.includes(U.normalize(U.cleanLabel(o.text)))) : [];
          return {
            lines: out.filter((o) => !its.includes(o)),
            help: own || !theirs.length || theirs.some((t) => same(t, asked)),
          };
        }
        if (n.bound) break;
        if (acts(n)) {
          if (out.length) break;
          continue;
        }
        if (headed(n) && !(within ? out.length < 1 : small(around(l, n)))) break;
        if (anotherQuestion(j, l, !out.length)) break;
        if (n.press && out.length && !out[0].press && !l.press) break;
        if (!within && !isNote(tidy(n.text))) within = around(l, n);
        out.push(n);
      }
      return { lines: out, help: false };
    }

    /** Does an element hold no more than a question and an answer or two? */
    const small = (el) => held(el).all <= 4;

    /** Several of these together are a list to pick from, drawn by the page: they stay, but never which one is picked. */
    function choices(list) {
      if (list.length < 2) return false;
      const said = list.map((s) => tidy(typeof s === 'string' ? s : s.text));
      const has = (re) => said.some((s) => re.test(s));
      return (
        (has(/^(yes|ja|oui|s[ií]|sim|tak)\b/i) && has(/^(no|nein|nee|non|não|nie)\b/i)) ||
        (has(/^(man|male|m|männlich|homme|hombre)$/i) && has(/^(woman|female|f|w|weiblich|femme|mujer)$/i)) ||
        (list.length > 2 && has(/\b(prefer not|rather not|decline|choose not|don[’']t wish)\b/i))
      );
    }

    /** Is a line plainly an answer to a private question, on a page that may be no review? */
    function plainly(l, it, n) {
      const s = tidy(n.text);
      const size = count(s);
      // ("Passport", over "A colour copy of the photo page".)
      if (PAPERS.test(it.question) && !it.asks && !/\d\D*\d\D*\d/.test(s) && !ANSWERS.test(s)) return false;
      // (Under "I understand that…", another: "I authorise investigation of all statements…".)
      if (AGREES.test(it.question) && AGREES.test(s) && size > 12) return false;
      if (SPEAKS.test(s) || ANSWERS.test(s)) return !TO_YOU.test(s) || SPEAKS.test(s);
      if (voice(s, it.asks || it.colon)) return false;
      if (n.parts.every((p) => over(p, n).closest('a[href]')) && size > 1) return false;
      const heading = headed(l) && !it.asks && !it.colon;
      if (heading && size > 6 && /[.!]$/.test(s)) return false;
      return size <= (it.asks ? 60 : 14);
    }

    /** The answers to the private question on line `i`, laid out in whatever way; [] when what follows is the page's. */
    function answersTo(i, sure) {
      const l = lines[i];
      const it = askOf(l);
      const { lines: run, help } = after(i);
      if (help && !sure) return [];
      const notes = run.filter((n) => isNote(tidy(n.text)));
      const said = run.filter((n) => !notes.includes(n));
      if (!said.length) return notes.length || help ? [] : overCaption(i);
      const parts = said.length > 1 ? said : said[0].parts.map((p) => p.node.data).filter(alnum);
      if (choices(parts) || (said.length > 1 && said.every((n) => pressed(n, l)))) {
        for (const n of said) put(n, it, 0, n.text.length, { choice: true });
        return [];
      }
      if (sure) return said;
      // (The employer's reason for asking may stand between a question and its answer.)
      const from = it.asks && said.length > 1 ? said.findIndex((x) => !voice(tidy(x.text), true)) : 0;
      const n = said.findIndex((x, at) => at >= from && !plainly(l, it, x));
      return from < 0 ? [] : said.slice(from, n < 0 ? said.length : n);
    }

    /** A value above its caption ("Pansexual" over "Sexual orientation"): the line before a label with nothing after it. */
    function overCaption(i) {
      const [l, before] = [lines[i], lines[i - 1]];
      if (!before || before.box || before.bound || acts(before) || !!before.aside !== !!l.aside) return [];
      const it = askOf(before);
      if ((it && it.pure && !it.has) || headed(l) || tagged(l)) return [];
      const box = around(before, l);
      if (!box || box.localName === 'body' || held(box).all > 2) return [];
      return voice(tidy(before.text)) ? [] : [before];
    }

    const pressed = (n, l) => {
      const el = by(n);
      if (n.press && n.press !== l.press) return true;
      if (n.press) return false;
      if (el.closest('[tabindex]:not([tabindex="-1"]), [onclick]')) return !l.el.closest('[tabindex]:not([tabindex="-1"]), [onclick]'); // prettier-ignore
      const view = el.ownerDocument.defaultView;
      const pointer = (e) => !!(view && view.getComputedStyle) && (view.getComputedStyle(e) || {}).cursor === 'pointer';
      return pointer(el) && !pointer(l.el);
    };

    /** The answers in a line that holds its question: by a colon or a question mark, or by its own markup. */
    function within(l, all) {
      const list = inLine(l.text, ask, all, tagged(l)).map((x) => ({ ...x }));
      if (list.length) return list;
      // "<b>Gender</b> Female", "Gender <b>Female</b>", "4. <span>Ethnic group</span> <span>Kurdish</span>".
      const parts = l.parts.filter((p) => alnum(p.node.data) && !over(p, l).closest('i, [class*="icon" i]'));
      const out = [];
      for (let n = 0; n + 1 < parts.length; n++) {
        const [one, two] = [over(parts[n], l), over(parts[n + 1], l)];
        if (one === two || two.closest('a')) continue;
        const it = ask(parts[n].node.data);
        if (!it || it.choice || !(asksYou(it) || (all && it.pure))) continue;
        // Up to the next label, when it has something after it too ("Marital status", "Widowed", "Disability", "Deaf…").
        let end = n + 2;
        while (end < parts.length && !(end + 1 < parts.length && isPure(parts[end]) && !isPure(parts[end + 1]))) end++;
        const [from, to] = [parts[n + 1].from, end < parts.length ? parts[end].from : l.text.length];
        const s = tidy(l.text.slice(from, to));
        if (isNote(s) || voice(s, it.asks || it.colon) || TOPIC.test(it.question)) continue;
        if (!all && /^\p{Ll}/u.test(s) && (count(s) > 4 || /^(is|are|and|or|of|to|in|for|with|at|by|as|has|status|details|information|questions?)\b/.test(s))) continue; // prettier-ignore
        if (!all && count(s) > 14 && !SPEAKS.test(s)) continue;
        const choice = choices(parts.slice(n + 1, end).map((p) => p.node.data));
        out.push({ ask: it, from, to, ...(choice ? { choice } : {}) });
        n = end - 1;
      }
      if (out.length || parts.length !== 2 || over(parts[0], l) === over(parts[1], l)) return out;
      // The value over its caption, in one line: "<strong>Woman</strong><small>Gender</small>".
      const [it, first] = [ask(parts[1].node.data), tidy(parts[0].node.data)];
      const caption = !!it && it.pure && !it.choice && (asksYou(it) || all);
      if (!caption || SECTION.test(first) || isPure(parts[0]) || isNote(first) || voice(first) || ACT.test(first) || over(parts[0], l).closest('a, button')) return out; // prettier-ignore
      return [{ ask: it, from: 0, to: parts[1].from }];
    }
    const isPure = (p) => {
      const it = ask(p.node.data);
      return !!it && it.pure && !it.choice && !it.has;
    };

    /* Tables whose heads name what is under them. */

    const headOf = new Map(); // cell -> what its column asks
    const answerCells = new Set();
    const topCells = new Set(); // the heads themselves
    const plain = new Set(); // tables of the page's own: a cookie list, definitions
    for (const table of tables) {
      const rows = Array.from(table.querySelectorAll('tr, [role="row"]'));
      const cells = (r) => Array.from(r.children).filter((c) => c.matches('th, td, [role="cell"], [role="gridcell"], [role="columnheader"], [role="rowheader"]')); // prettier-ignore
      const heads = rows[0] ? cells(rows[0]) : [];
      if (heads.length < 2 || !heads.every((c) => c.matches('th, [role="columnheader"]'))) continue;
      const names = heads.map((c) => tidy(c.textContent || ''));
      if (names.some((n) => DEFINES.test(n)) || names.filter((n) => FAMILY.test(n)).length > 1) {
        plain.add(table);
        continue;
      }
      const column = names.findIndex((n) => ANSWER_HEAD.test(n));
      if (column > 0) {
        for (const c of heads) topCells.add(c);
        // "Question", "Your answer": each row asks its own.
        for (const r of rows.slice(1)) {
          const own = cells(r);
          const asked = own.slice(0, column).map((c) => tidy(c.textContent || '')).filter((t) => /\p{L}/u.test(t)); // prettier-ignore
          const it = asked.length ? ask(asked[asked.length - 1], true) : null;
          if (own[column] && it && !toThem(it.question)) {
            headOf.set(own[column], it);
            answerCells.add(own[column]);
          }
        }
        continue;
      }
      const its = names.map((n) => ask(n, true));
      if (!its.some((it) => it && (it.type || asksYou(it)))) continue;
      // ("Women | 43%": an employer's own figures.)
      if (rows.some((r) => cells(r).some((c) => /^\d{1,3}([.,]\d+)?\s?%$/.test(tidy(c.textContent || ''))))) {
        plain.add(table);
        continue;
      }
      for (const c of heads) topCells.add(c);
      const whose = its.some(asksYou); // one private column: each row is somebody's
      for (const r of rows.slice(1)) {
        const own = cells(r);
        const first = own[0] ? ask(own[0].textContent || '') : null;
        if (own.length !== heads.length || (first && (first.asks || first.colon))) continue;
        own.forEach((c, n) => {
          if (c.matches('th, [role="rowheader"]')) return;
          headOf.set(c, its[n] || NOBODYS);
          if (whose) answerCells.add(c);
        });
      }
    }
    const inPlain = (l) => plain.size > 0 && [...plain].some((t) => holds(t, l));

    const facts = new Map(); // a list, a table, a card -> whose facts it gives
    /** Is a line one of the facts of a job ("Reports to", "Working hours")? 'job', or 'both' where yours are among them. */
    function advert(l) {
      const box = l.cell ? l.cell.closest('dl, table, [role="list"]') : l.li ? l.li.parentElement : dom().parentOf(dom().parentOf(l.el) || l.el); // prettier-ignore
      if (!box) return '';
      if (!facts.has(box)) {
        const names = lines.slice(held(box).first, held(box).last + 1).filter((n) => !n.box && holds(box, n)).slice(0, 80).map((n) => tidy(n.text.split(/[:：]/)[0] || '').slice(0, 60)); // prettier-ignore
        const theirs = names.some((n) => ADVERT.test(U.normalize(n)));
        const yours =
          theirs && names.some((n) => !ADVERT.test(U.normalize(n)) && YOURS.test((ask(n) || {}).type || ''));
        facts.set(box, theirs ? (yours ? 'both' : 'job') : '');
      }
      return facts.get(box);
    }

    /* On any page: what is plainly the answer to a private question. */

    lines.forEach((l, i) => {
      if (l.box || l.bound || l.aside || found.has(l) || inPlain(l) || topCells.has(l.cell)) return;
      const head = l.cell && headOf.get(l.cell);
      if (head && (asksYou(head) || answerCells.has(l.cell))) return stays(head) ? undefined : put(l, head);
      const both = within(l, false).filter((x) => !(JOBS.test(x.ask.question) && advert(l) === 'job'));
      if (both.length) {
        for (const x of both) put(l, x.ask, x.from, x.to, x.choice ? { choice: true } : {});
        return;
      }
      const told = l.el.closest('[role="alert"]') ? null : toldIn(l.text.trim());
      if (told) {
        const from = l.text.search(/\S/) + told[0].length;
        if (alnum(l.text.slice(from))) put(l, { ...NOBODYS, privacy: lineIsPrivate(l) ? 'private' : '' }, from);
        return;
      }
      const it = askOf(l);
      if ((headed(l) || l.el.localName === 'summary') && SUBJECT.test(l.text) && !(it && it.asks)) {
        const { lines: run, help } = after(i);
        if (!help && run.length && run.every((n) => saysWho(tidy(n.text))) && !choices(run))
          for (const n of run) put(n, { ...NOBODYS, privacy: 'private' });
        return;
      }
      if (!it || it.choice || !asksYou(it) || isHad(i, it)) return;
      if (/^h1$/.test(l.el.localName) && !it.asks && !it.colon) return; // "Harbour Health"
      if ((l.li && !paired(l)) || (!it.asks && JOBS.test(it.question) && advert(l) === 'job')) return;
      for (const n of answersTo(i, false)) if (!found.has(n)) put(n, it);
    });

    // Said with no question: "Woman", "Black African", "Disabled" on a card. Two of a kind are a list, not a person.
    const saidOf = (l) =>
      (l.parts.length > 1 ? l.parts.map((p) => p.node.data) : l.text.split(/\s*[,;|·/]\s*/))
        .map(tidy)
        .filter(alnum)
        .map(whatOf);
    for (let i = 0; i < lines.length; i++) {
      const kinds = [];
      let j = i;
      for (; j < lines.length && !lines[j].box && !lines[j].bound && !found.has(lines[j]); j++) {
        const its = saidOf(lines[j]);
        if (!its.length || its.includes(-1)) break;
        kinds.push(...its);
      }
      if (kinds.length > 1 && new Set(kinds).size === kinds.length)
        for (const l of lines.slice(i, j)) put(l, { ...NOBODYS, privacy: 'private' });
      i = Math.max(i, j - 1);
    }

    /** Does a sentence say something of a private kind? */
    function lineIsPrivate(l) {
      return !!JTF.redact.privateAs({ question: tidy(l.text).slice(0, LONG) });
    }

    /** Is a list of items questions and answers in turn, not the names of things ("gender, race, colour, religion")? */
    function paired(l) {
      const items = Array.from((l.li.parentElement && l.li.parentElement.children) || []);
      const own = lines.filter((n) => n.li === l.li);
      if (own.length > 1) return true;
      const its = items.map((li) => {
        const it = ask(li.textContent || '');
        return !!it && !it.choice && ((it.pure && !it.has) || it.asks);
      });
      return items.length % 2 === 0 && its.every((yes, n) => yes === (n % 2 === 0));
    }

    /* Does the page, or a part of it, show what somebody gave? */

    const seen = []; // [{ line, kind, sure }]: signs that it does
    lines.forEach((l, i) => {
      if (l.box || l.bound || l.aside || inPlain(l)) return;
      const said = found.get(l);
      if (said && said.some((x) => !x.choice)) {
        const kinds = said.filter((x) => !x.choice).map((x) => x.ask.type || x.ask.question);
        for (const kind of kinds) seen.push({ line: l, kind, sure: !advert(l) });
        return;
      }
      const s = tidy(l.text);
      const kind = mine(s, l);
      if (kind) return void seen.push({ line: l, kind, sure: true, strong: true });
      const yours = (it, value) => YOURS.test(it.type) && !it.choice && fits(it.type, tidy(value));
      const own = within(l, true).find((x) => yours(x.ask, l.text.slice(x.from, x.to)));
      if (own) return void seen.push({ line: l, kind: own.ask.type, sure: !advert(l), strong: true });
      const it = askOf(l);
      if (!it || it.words > 6 || !YOURS.test(it.type) || (l.li && !paired(l))) return;
      const { lines: run, help } = after(i);
      const next = !help && run.find((n) => !isNote(tidy(n.text)));
      if (next && yours(it, next.text)) seen.push({ line: l, kind: it.type, sure: !advert(l), strong: true });
    });
    const kindsOf = (list) => new Set(list.map((x) => x.kind)).size;
    const sure = seen.filter((x) => x.sure);
    const titles = [
      doc.title || '',
      ...lines.filter((l) => !l.box && /^h[1-3]$/.test(l.el.localName)).map((l) => l.text),
    ];
    // (Where a site's menu says you are, "Overview", is no step of a form.)
    const review =
      titles.some((t) => REVIEW.test(tidy(t))) ||
      lines.some((l) => !l.box && l.current && REVIEW.test(tidy(l.text)) && !/^overview$/i.test(tidy(l.text)));
    const answered = lines.filter((l, i) => {
      const it = l.box || l.bound || l.aside ? null : askOf(l);
      if (!it || !it.asks || toThem(it.question) || !TO_YOU.test(it.question)) return false;
      const { lines: run, help } = after(i);
      return (!help && run.length > 0) || within(l, true).length > 0;
    }).length;
    const kinds = kindsOf(sure);
    // ("Overview", "Summary" head an advert's own as well.)
    // (A page called "Your application" with nothing on it to answer shows one.)
    const titled = !asks && !lines.some((l) => l.box) && titles.some((t) => TITLED.test(tidy(t)));
    const byTitle =
      review && titles.some((t) => REVIEW.test(tidy(t)) && !/^(overview|summary|preview)$/i.test(tidy(t)));
    const listed = asks <= 3 && titles.some((t) => REVIEWS.test(tidy(t))) && pairsIn() >= 3;
    const whole =
      asks <= 3
        ? kinds >= 3 ||
          (review && kinds >= 1) ||
          (byTitle && answered >= 2) ||
          listed ||
          titled ||
          (kinds >= 2 && answered >= 1)
        : review && kinds >= 3 && asks <= 12;

    /** How many rows of two (a term and what is given for it) the page has, but for a job's own facts. */
    function pairsIn() {
      let n = 0;
      lines.forEach((l, i) => {
        const next = lines[i + 1];
        if (l.box || l.aside || !next || next.box || inPlain(l) || !l.cell || !next.cell || l.cell === next.cell)
          return;
        const row =
          l.cell.localName === 'dt'
            ? next.cell.localName === 'dd'
            : !l.cell.previousElementSibling && l.cell.nextElementSibling === next.cell;
        if (row && !advert(l)) n++;
      });
      return n;
    }

    /** The largest part around a sign that no box is in: on a form, a panel of what was saved. */
    const partAround = (l) => {
      let el = l.cell ? l.cell.closest('dl, table, [role="table"], [role="list"]') || l.el : l.el;
      for (let up = dom().parentOf(el); up && !/^(body|main|form)$/.test(up.localName); up = dom().parentOf(up)) {
        if (held(up).boxes) break;
        el = up;
      }
      return el;
    };
    const parts = new Map();
    if (!whole) for (const x of sure) parts.set(partAround(x.line), [...(parts.get(partAround(x.line)) || []), x]);
    const shown = whole
      ? [doc.body || doc.documentElement]
      : [...parts]
          .filter(([el, list]) => kindsOf(list) >= 2 && list.some((x) => x.strong) && el.localName !== 'body')
          .map(([el]) => el);

    // What stands above a review is no answer: the job ("Location: London"), what it offers ("25 days of holiday").
    const signs = (l) => found.has(l) || sure.some((x) => x.line === l);
    const heads = (l) => !l.box && /^h[1-3]$/.test(l.el.localName) && REVIEW.test(tidy(l.text));
    const [first, heading] = [lines.findIndex(signs), lines.findIndex(heads)];
    const until = first < 0 ? lines.length : first;
    const above = new Set(lines.filter((l, i) => !l.box && i < until && (i < heading || advert(l) === 'job')));

    for (const box of shown) allBut(box);

    /* Where it does: everything but the page's own words. */

    function allBut(box) {
      const here = lines.map((l, i) => [l, i]).filter(([l]) => holds(box, l));
      let prev = null; // { line, it, box }: the question whose answer comes next
      const rows = rowsIn(here.map(([l]) => l));
      for (const [l, i] of here) {
        if (l.box || l.bound || l.aside || (whole && near(l)) || inPlain(l) || above.has(l)) {
          prev = null;
          continue;
        }
        const s = tidy(l.text);
        if (found.has(l)) {
          const said = found.get(l);
          if (said.some((x) => x.choice)) {
            prev = null;
            continue;
          }
          const starts = said[0].from > 0;
          if (starts) {
            // Its other answers, which are no private ones.
            const rest = within(l, true).filter((x) => !x.choice && !said.some((y) => x.from < y.to && y.from < x.to));
            for (const x of rest) put(l, x.ask, x.from, x.to);
            prev = { line: l, it: said[said.length - 1].ask, box: l.el };
          } else if (prev) Object.assign(prev, { said: true, box: prev.box || around(prev.line, l) });
          continue;
        }
        if (acts(l) || isNote(s)) continue;
        if (topCells.has(l.cell)) {
          prev = null;
          continue;
        }
        const head = l.cell && headOf.get(l.cell);
        if (head) {
          if (!stays(head)) put(l, head);
          continue;
        }
        const top = /^h[12]$/.test(l.el.localName);
        if (top && !within(l, true).length) {
          prev = null;
          continue;
        }
        const both = within(l, true).filter((x) => !x.choice);
        if (both.length) {
          for (const x of both) if (!stays(x.ask)) put(l, x.ask, x.from, x.to);
          prev = { line: l, it: both[both.length - 1].ask, box: l.el };
          continue;
        }
        const follows = prev && !(prev.box && !holds(prev.box, l)) && holds(sectionOf(prev.line) || box, l);
        const it = askOf(l);
        const first = follows && !prev.said;
        if (it && !it.choice && !(follows && !anotherQuestion(i, prev.line, first)) && isLabel(l, it, i, rows)) {
          prev = { line: l, it, box: null, said: false };
          continue;
        }
        if (follows && !(headed(l) && !small(around(prev.line, l)))) {
          if (!prev.box) prev.box = around(prev.line, l);
          const kept = stays(prev.it) && !prev.said && count(s) <= 12;
          prev.said = true;
          if (!kept && !EMPTY.test(s)) put(l, prev.it);
          continue;
        }
        if (headed(l) && !valueOver(i)) {
          prev = { line: l, it: it || NOBODYS, box: null, said: false };
          continue;
        }
        if ((voice(s) && count(s) >= 4) || EMPTY.test(s) || STEP.test(s) || COUNTS.test(s)) continue;
        if (rows.has(l) && !mine(s, l)) {
          prev = { line: l, it: it || NOBODYS, box: null, said: false };
          continue;
        }
        const caption = valueOver(i);
        put(l, caption || NOBODYS);
      }
    }

    /** The question a line stands over, when it is the value above its caption. */
    function valueOver(i) {
      const next = lines[i + 1];
      const it = next && !next.box && !next.bound ? askOf(next) : null;
      return it && !it.choice && overCaption(i + 1).includes(lines[i]) ? it : null;
    }

    /** On such a page: is a line a label? By its markup, its own words, or its place in rows that are alike. */
    function isLabel(l, it, i, rows) {
      if (valueOver(i)) return false;
      if (it.asks || it.colon || tagged(l) || rows.has(l)) return true;
      const s = tidy(l.text);
      if (ANSWERS.test(s) || SPEAKS.test(s) || mine(s, l)) return false;
      return (it.pure && !isHad(i, it)) || named(l) || (!!it.privacy && ASKS_FOR.test(it.question));
    }

    /** The first line of each row alike others whose first line is a label: "Preferred squad" among "Gender", "Email". */
    function rowsIn(list) {
      const looks = new Map(); // element -> how many of its children look like which
      const alike = (up, el) => {
        if (!looks.has(up)) {
          const n = {};
          for (const c of up.children || []) n[`${c.localName}.${classOf(c)}`] = (n[`${c.localName}.${classOf(c)}`] || 0) + 1; // prettier-ignore
          looks.set(up, n);
        }
        return looks.get(up)[`${el.localName}.${classOf(el)}`] || 0;
      };
      const groups = new Map(); // what a row looks like, and in what -> its rows
      for (const l of list) {
        if (l.box || l.bound || l.aside) continue;
        let row = l.cell && l.cell.localName !== 'dt' ? l.cell.parentElement : null;
        for (let el = l.el, n = 0; !row && el && n < 8; el = dom().parentOf(el), n++) {
          const up = dom().parentOf(el);
          if (!up || el.localName === 'body') break;
          if (held(el).all > 1 && alike(up, el) > 1) row = el;
        }
        if (!row) continue;
        const key = `${row.localName}.${classOf(row)}`;
        if (!groups.has(key)) groups.set(key, new Map());
        const its = groups.get(key);
        its.set(row, [...(its.get(row) || []), l]);
      }
      const out = new Set();
      for (const its of groups.values()) {
        const all = [...its.values()].filter((r) => r.length > 1);
        const starts = all.filter(([a, b]) => {
          const it = askOf(a);
          return (
            (it && !it.choice && it.pure && !mine(tidy(a.text), a)) || (!mine(tidy(a.text), a) && mine(tidy(b.text), b))
          );
        });
        if (!starts.length || starts.length * 4 < all.length) continue;
        for (const [a] of all)
          if (count(a.text) <= 25 && !ANSWERS.test(tidy(a.text)) && !SPEAKS.test(tidy(a.text)) && !/\d{5}/.test(a.text))
            out.add(a);
      }
      return out;
    }

    return { answers: [...found.values()].flat(), whole, parts: shown };
  }

  // An answer to a question nobody knows.
  const NOBODYS = {
    question: '',
    type: '',
    privacy: '',
    asks: false,
    colon: false,
    pure: false,
    choice: false,
    words: 0,
  };
  // What a review says of a question with no answer; and where in the form this is.
  const EMPTY =
    /^(not (provided|answered|specified|given|entered|completed|applicable)|no (answer|response|information|data)( (provided|given))?|(none|nothing) (provided|entered|given)|nicht angegeben|non (renseigné|communiqué|indicato)|no (indicado|especificado)|niet ingevuld|completed?|optional|required|[-–—]+)\.?$/i;
  const SECTION = /^\d{1,2}((\.\d{1,2}){1,3}[.)]?|[.)])$/; // "6.3 Processing data relating to criminal convictions"
  const COUNTS = /^(#|q|no\.?|question)?\s*\d{1,2}[.)]?$/i; // the number of a row
  const STEP = /^(step|page|section|part|schritt|étape|paso|passo|stap) \d+\b.{0,30}$/i;

  const goesOn = (words) => JTF.accounts.submits(words) || !!JTF.accounts.stepIntent(words);

  JTF.review = { reader, answersOn, inLine, asksYou, STAYS, YOURS, STEPS, ACT, REVIEW, tidy, alnum };
  if (typeof module === 'object' && module.exports) module.exports = JTF.review;
})(typeof globalThis !== 'undefined' ? globalThis : this);
