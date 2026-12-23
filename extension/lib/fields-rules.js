/*
 * JobToFill — field rules: how each control is recognised. RULES is one ordered list, and its order matters (the first
 * of equal scores wins); AUTOCOMPLETE maps autocomplete tokens to types. One of the parts lib/fields.js puts together
 * (loaded before it, in the order background.js lists them).
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;
  const P = (JTF.fieldParts = JTF.fieldParts || {});
  const {
    AUTOFILL_UPLOAD,
    CHOICE,
    CV_NAMED,
    DAY_MONTH,
    INTERVIEW_SLOTS,
    LETTER_NAMED,
    LONG_TEXT,
    MONTH_RE,
    TEXTISH,
    TRANSCRIPT_NAMED,
    TWO_SANCTIONED_PLACES,
    YEARS_ASKED,
    YEAR_ASKED,
    availableAnswer,
    hasHonorificOptions,
    hasYesNoOptions,
    qualsOf,
    subjectsNamed,
  } = P;

  // prettier-ignore
  const NAME_NOT = new RegExp([
    'first', 'last', 'middle', 'sur ?name', 'family', 'given', 'company', 'school', 'employer', 'business', 'organi',
    'user ?name', 'file', 'card', 'account', 'domain', 'reference', 'referr', 'referee', 'manager', 'supervisor',
    'emergency', '\\bpet\\b', 'street', 'city', 'place', 'country', 'state', 'recruiter', 'event', 'project', 'team',
    'nick', 'preferred', 'universit', 'college', 'institution', '\\bjob\\b', 'position', '\\brole\\b', 'product', 'course',
    'degree', 'program', 'display', 'screen', 'host', 'server', 'maiden', 'father', 'mother', 'parent', 'spouse',
    'guardian', '\\bkin\\b', 'contact person', 'signature', 'holder', 'bank', 'club', 'award', 'certif', 'hiring',
    'interviewer', 'employee', 'department', 'title', 'legal entity', 'brand', 'campaign', 'store', 'pronounc',
    'pronunciation', 'phonetic', 'module', 'chinese', 'native', 'local language', 'characters', 'script', 'kanji',
    'katakana', 'cyrillic',
  ].join('|'));

  // Normalisation turns "First & Last Name" into "first last name" and "Forename(s)" into "forename s".
  // Match a whole caption so "First and last day worked" and "Partner’s first and last name" stay out.
  const COMBINED_NAME =
    /^(what (is|s) |(please )?(enter|provide|type) )?(your |applicant |candidate )?((full )?(legal )?name )?((first|given)( names?)?|forenames?) (s )?(and )?((last|family)( names?)?|sur ?names?)( s)?( as (it appears |shown |written )?on (your )?(passport|id))?( required| optional)?$/;
  // A generic "name" id or "First & Last Name" placeholder doesn't override whose name the label asks for.
  const OTHER_NAME =
    /\b(referr\w*|referees?|references?|managers?|supervisors?|emergency|recruiters?|colleagues?|friends?|parents?|mother|father|guardians?|spouse|partner|relatives?|recommenders?|signature|company|employer|e ?mails?)\b/;

  // An explanation of a code sample can mention languages and frameworks without asking which you know.
  const CODE_EXERCISE =
    /\b(code samples?|samples? of (your )?code|coding (exercise|assignment)|write a (program|function|script))\b/;

  // Five Rings' "If so, please specify the type of degree you plan to pursue.": the one after this, which nothing you
  // have saved says. ("The degree you are pursuing or plan to pursue" is this one.)
  const NEXT_DEGREE =
    /^(?!.*\b(pursuing|studying|completing|enrol+ed)\b).*\b(plan|intend|hope|wish|aim|like|want|considering|planning|intending|hoping|expect) (to |on )?(pursu|study|undertak|start|enrol|tak)/;

  const R = (type, re, opts) => Object.assign({ type, re }, opts || {});

  // Lloyds' "…By submitting this application form, you declare that the information in this form is… true and correct…
  // Are you happy to submit your application?" [Yes | No] is a declaration too (answering it sends nothing). So are the bare
  // titles of what a dropdown asks you to accept (IMC's "Interview Conduct Policy", DV Trading's "Candidate Personal Data
  // Disclosure"), Optiver's "Please check & confirm all of the above information, including the spelling of personal details,
  // is correct." and Marshall Wace's "Please confirm that your name is your legal name as per your identification documents".
  const CONSENT =
    /acknowledg|^privacy$|\bpersonal data disclosure\b|\binterview (code of conduct|conduct policy)\b|^(\w+ ){0,3}code of conduct$|\bconfirm (that )?all of the above information\b|\bconfirm (that )?(all )?(of )?(the )?(above )?(information|details)\b.{0,80}\b(is|are) (true|correct|accurate)\b|\bconfirm (that )?your name is your legal name\b|\bwe (will only|are only able to|can only) consider (you|your application) for one\b|\bi am aware\b|\bi (have )?(personally )?(reviewed|completed) this application\b|\bi chose this role\b|\bconfirm receipt of\b|\bare you happy to (submit|proceed with|continue with) (your|this|the) application\b|\b(answer|applicant|candidate|application) certification\b|\b(allow|permit|authori[sz]e) (us|[a-z]+) to (process|store|hold|use|retain) (your|my) (personal )?(data|information|details)\b|\bcertification of (answers|application|accuracy)\b|\bi (have )?(read|reviewed|understood)\b|\bi (hereby )?(confirm|agree|accept|consent|certify|attest|declare|understand)\b|\bconfirm (if |that |whether )?you( ve| have)? (read|reviewed|understand|understood|accept|agree)\b|\bconsent\b|privacy (notice|policy|statement)|notice at collection|data (protection|privacy|processing) (notice|policy|statement)|terms (and |& )?conditions|terms of (use|service)|\bgdpr\b|candidate (privacy|data) (notice|policy)|confidentiality (agreement|undertaking|notice|statement)|non ?disclosure (agreement|undertaking)|\b(candidate |applicant |mutual )?nda\b|maintain (the )?(strict )?confidentiality|\b(the )?information (that )?i (have )?(provided|given|supplied|submitted|entered) (is|are|was) (true|accurate|correct|complete)\b/;
  const OPT_IN =
    /marketing|newsletter|promotion|\b(mailing|e ?mail) lists?\b|\b(future|other|new|upcoming|additional|similar|relevant) (employment |career |job |work )?(opportunit(y|ies)|openings?|vacanc(y|ies)|roles?|positions?|hiring|recruitment)\b|\b(be |being )?contacted (by (e ?mail|phone) )?(about|for|regarding|with) (other|future|new|relevant|similar)\b|(applicant|candidate|talent|cv|resume) (database|pool|library)|\bsms\b|text messages?|whats ?app|job alerts?|talent (community|network|pool)|future (opportunit|roles?|jobs?|vacanc|positions?|openings?|consideration)|other (roles|positions|opportunities|openings)|\b(be included in|add me to|keep me in) (the |your )?(company s |candidate |applicant |recruitment )?database\b|keep (me|my)|contact me|contacting me (about|regarding) (?!(this|my|the) (application|role|job))|contact (me|you) (about|regarding|for|with) (other |new |future |relevant |suitable )?(job |career |employment )?(opportunit|roles?|jobs?|vacanc|positions?|openings?)|subscribe|\bupdates\b|share my (data|information|details) with|\bnews (and |& )?(events|updates)\b|\bupdate messages\b|\bfurther communications?\b|\b(tracking pixels|tracked through)\b|\bconsidered for an? (opportunity|role|position) in (another|a different)\b|\bassisted by (an? )?ai\b|\b(job|vacancy|posting) (posting )?notifications?\b|\b(receive|get) (e ?mails?|messages|communications|information) (regarding|about|on|of) (\w+ ){0,2}(opportunit|openings?|vacanc|roles|jobs)|\bshare (your|my) (candidate |personal |applicant )?(data|information|details) with\b|\b(agree|consent|permission|happy|allow)\b.{0,30}\bto contact (you|me)\b/;

  // What a lone box, or a yes and a no, may offer that isn't this application: to contact you, tell you things, keep
  // what you sent or pass it on ("May we keep your application on file?", "I agree to receive automated calls and
  // texts", "Acme may share my CV with other employers", LinkedIn's "Follow Acme to stay up to date with their page").
  // As the kinds of thing offered, so that a new wording of one is still one.
  const TO_YOU = '(contact|call|e ?mail|messag|phon|ring|notify|inform|tell|alert|remind|send|updat|invit)(e|ing)?';
  const YOUR_DATA =
    '(cv|resume|details|data|information|profile|application|results?|answers|scores?|name|number|photo\\w*|submission)';
  const YOURS = `(my|your) ((?!and\\b)\\w+ ){0,2}${YOUR_DATA}`;
  const HOLD = '(keep|hold|hang|stor|sav|retain)(e|ing)?( on)?( to)?';
  const OFFER = new RegExp(
    [
      `\\b${TO_YOU} me\\b|\\btext(ing)? (me|you)\\b|\\b(automated )?(calls?|texts?) (and|or) (calls?|texts?)\\b|\\bautodial\\w*|\\brecurring (messages|texts|calls)\\b|\\b(called|texted|phoned|messaged) (and|or) (called|texted|phoned|messaged)\\b`,
      `^(may|can|could|shall|should) (?!(you|i)\\b)\\w+ (\\w+ )?(${TO_YOU}|share|pass|forward|add|${HOLD}) (you|your)\\b`,
      `\\b(happy|like|want|willing|agree|consent|ok|okay|permission|allow) (for )?(?!(you|i|me|to)\\b)\\w+( \\w+)? to (${TO_YOU}|share|pass|forward|add|see|view|${HOLD}) (you|your|me|my)\\b`,
      `\\b(shar(e|ing|ed)|pass(ing|ed)?( on)?|forward(ing|ed)?|disclos(e|ing|ed)|sell(ing)?|transfer(ring|red)?) ${YOURS}\\b`,
      `\\b${HOLD} ${YOURS}\\b(?! (for|and|to) (the )?(next|form|below|continue))|\\b(kept|held|stored|retained) (on file|on record|for (up to )?(\\d+|future|longer))\\b|\\bon file\\b`,
      // Eurazeo's "Subject to your consent, your CV will be retained for a period of two years" (never "stored", as every
      // privacy notice says).
      '\\b(subject to|with|on|given|only (if|with)) (your|my) (\\w+ )?(consent|permission|agreement)\\b.{0,60}\\b(retain\\w*|kept|keep)\\b|\\b(retain\\w*|kept)\\b.{0,60}\\b(subject to|with) (your|my) (\\w+ )?(consent|permission|agreement)\\b',
      '\\b(contacted|called|messaged) by (?!e ?mail|phone|telephone|post)|(?<!\\b(?:you|candidates?|applicants?) (?:will|may|might) )\\b(be|get|being|getting) (notified|alerted|informed|contacted|invited|updated)\\b|\\b(stay|keep|remain) (connected|in touch|in contact|up to date)\\b|\\b(get(ting)?|be) in (touch|contact)\\b|\\breach(ing)? out\\b',
      '\\b(jobs?|roles?|positions?|vacanc(y|ies)|openings?|opportunit(y|ies)) like this\\b|\\b(future|similar|relevant|suitable|matching) jobs?\\b',
      '\\b(hear(ing)?|know|informed|notified|e ?mails?|invited|invitations?) (more )?(about|from|of|to) (\\w+ ){0,4}(events?|insight (days?|weeks?)|webinars?|workshops?|partners?|third part(y|ies)|jobs?|roles?|openings?|vacanc(y|ies)|opportunit(y|ies))\\b|\\b(like|love|want|interested in|open to) (to )?hear(ing)? (more )?(from|about)\\b(?! (the|this|my|our) (role|team|position|programme|application))',
      '\\b(create|set up|get|receive|sign up for|want) (\\w+ ){0,3}alerts?\\b|\\breceiv(e|ing) (\\w+ ){0,3}(news\\w*|e ?mails?|messages|calls|texts|updates|communications?|invitations?|bulletins?|offers|adverts?)\\b',
      '^follow (?!(up|the|this|these|those|instructions?|our|on)\\b)\\w+|\\b(tips|news|deals|discounts|promotions) (and|or) \\w+|\\b(special|exclusive) offers\\b|\\bconsider (me|my application) for (any|all|other|another|similar|future|alternative|different)\\b',
      // What only an offer says, in the imperative: "Opt me in", "Let recruiters find me", "Make my profile visible to…",
      // "Add my details to your database", "Drop me a line".
      '\\bopt (me )?(in|out)\\b|\\b(sign|put|add|register|enrol+|enter|include|recommend|introduce|refer|connect) me\\b|\\b(pass|forward) me\\b|\\blet (\\w+ ){1,2}(find|see|view|contact|know)\\b|\\b(let me know|drop me)\\b',
      `\\b(add|submit|enter|upload|make|allow|show|publish|display) (\\w+ ){0,5}${YOURS} (\\w+ ){0,2}(to|in|on|into|visible|available|public|searchable) (\\w+ ){0,3}(database|pool|recruiters?|employers?|partners?|companies|network|directory|website|social media|public)\\b|\\bmake ${YOURS} (visible|available|public|searchable)\\b`,
      `\\b(join|part of|member of|added to|registered (with|on|in)) (?!(the |our |your |this )?(team|company|firm|programme|program|call|interview|meeting|scheme)\\b)(\\w+ ){0,3}(community|network|pool|club|mailing list|database|group|forum)\\b|\\b(sign(ing)?|signed) up( for (our|the|a|careers?|job|news\\w*|e ?mails?|updates|alerts?)\\b|$)`,
      '\\balumni (network|community|list)\\b|\\b(careers?|jobs?|talent|recruitment) (bulletins?|news\\w*|mailings?)\\b|\\bnews (from|about)\\b|\\breceive news\\b',
      // To advertise with, to profile, to train a model on.
      '\\b(personali[sz]ed?|targeted|tailored) (\\w+ )?(ads?|adverts?|advertising|advertisements?)\\b|\\b(analytics|behaviou?ral|cross site|usage) (tracking|profiling|cookies)\\b|\\b(recruitment|advertising|promotional|publicity) (campaigns?|purposes|materials?)\\b|\\b(used|appear|feature) (in|for|on) (\\w+ ){0,3}(publicity|social media|website|promotion\\w*)\\b|\\btrain(ing)? (\\w+ ){0,4}(ai|models?|algorithms?)\\b',
      `\\b(${YOURS}|me) (\\w+ ){0,2}(to|with) (\\w+ ){0,3}(group companies|sister companies|affiliates|subsidiaries|(other|partner|portfolio|third party) (firms?|companies|employers?|organi[sz]ations?|recruiters?)|partners?)\\b|\\b(partners?|affiliates|other (firms|companies|employers)) (may|can|to) (use|see|view|access|contact)\\b`,
    ].join('|'),
  );
  // …unless it is about this application: processing it, or saying how it goes ("I agree that Acme may contact me about
  // my application"), which is what a consent you can't go on without is for.
  // (Sent to the firm's other countries, or to whoever checks backgrounds, it is still this application.)
  const THIS_APPLICATION =
    /\b(about|regarding|for|of|concerning|relat(ed|ing|ion) to|connection with|on|to|with|assess|consider|process(ing)?|support|review) (the |this |my |your |a |any )?((status|progress|purposes?|processing|handling|assessment|consideration|outcome) )?(of )?(the |this |my |your |our )?(job |current )?(application|candidacy|candidature|recruitment(?! campaigns?)|hiring|selection|role|position|interviews?)( process| purposes?)?\b|\bprocess(ing|ed)? (of )?(my|your|this)\b|\bprivacy (policy|notice|statement)\b|\bterms (and |of )|\b(countries|jurisdictions?|outside (of )?the (uk|eu|eea|us|european|united))\b|\b(background|reference|pre employment|employment) (checks?|screening|verification)\b|\b(arrang|schedul|book|organi[sz]|set up|confirm|discuss)\w* (\w+ ){0,3}(interviews?|assessments?|application|(phone |video )?calls?|meetings?)\b/;
  // (What a statement of the privacy notice adds to it, and "receive emails" about anything but this application.)
  const BEYOND_IT = new RegExp(
    [
      '\\b(future|other(?! (countries|jurisdictions?))|similar|partners?|third part(y|ies)(?! (background|screening))|talent|marketing|news\\w*|events?|text(s|ing|ed)?|sms|whats ?app|on file|alumni|publicity|(alternative|different) (roles?|positions?|vacanc(y|ies)|jobs?|openings?)|campaigns?|promotion\\w*|autodial\\w*|recurring|advert\\w*|ads)\\b',
      '\\breceiv(e|ing) (\\w+ ){0,3}(e ?mails?|messages|calls|updates|communications?|invitations?|offers)\\b(?!.{0,60}\\b(my|this|your|the) (\\w+ )?(application|candidacy|interview|recruitment|hiring|selection))',
      '\\btrain(ing)? (\\w+ ){0,4}(ai|models?|algorithms?)\\b|\\b(analytics|behaviou?ral) (tracking|profiling)\\b',
    ].join('|'),
  );
  // What asks about you or somebody else: "How did you hear about this event?", "May we contact your current employer?",
  // "Have you applied for similar jobs?", "Avez-vous déjà occupé un poste similaire ?", "Heb je ervaring in…?"; a fact
  // you state ("Ich habe Erfahrung in ähnlichen Positionen").
  const NO_OFFER = new RegExp(
    [
      '^(how|where|when|what|which|who|why|wie|wo|woher|wann|welche\\w*|comment|ou|quand|quel\\w*|como|donde|cuando|cual\\w*|come|dove|quando|quale|hoe|waar|wanneer|welke?|onde|jak|skad|hur|hvor\\w*|var)\\b',
      '\\bcontact (your|my) (\\w+ ){0,3}(employers?|managers?|supervisors?|refer\\w+|school|university)\\b|\\b(arbeitgeber|vorgesetzte\\w*|referenz\\w*|employeur|referent\\w*|references|empleador|empresa (actual|anterior)|referencias|datore di lavoro|referenze|werkgever|referenties?)\\b',
      '^(have|has|had|did|were|was) (you|your|any)\\b|^do you (already |currently |also |ever )?(have|know|speak|hold|own|keep|use|work|live|need|require|possess|enjoy|follow|read|manage|understand|consider|identify|belong)\\b|^are you (currently|employed|applying|available|able|aware|a|an|the|in|on|based|working|studying|eligible|authori[sz]ed|familiar|comfortable)\\b|^(can|could|will) you (be|send|keep|share|provide|upload|attend|start|work|join)\\b',
      '^(haben|hast|besitzen|besitzt|verfugen|verfugst|kennen|kennst|arbeiten|arbeitest|sprechen|sprichst|nutzen|nutzt|waren|warst|konnen|kannst) (sie|du)\\b(?!.{0,20}\\b(interesse|lust)\\b)|^(sind|bist) (sie|du) (?!(\\w+ ){0,4}(einverstanden|interessiert|offen)\\b)|^(ja )?ich (habe|bin|besitze|spreche|kann|studiere|arbeite|kenne)\\b(?!.*\\b(einverstanden|interessiert|interesse|offen|gelesen|kenntnis)\\b)',
      '^(avez|etes|travaillez|connaissez|postulez|possedez|parlez|utilisez|exercez|disposez|savez|pouvez|recherchez) vous\\b(?!.{0,20}\\b(d accord|interesse\\w*|souhait\\w*)\\b)|^(as|es|travailles|connais) tu\\b(?!.{0,20}\\b(d accord|interesse\\w*)\\b)|^(oui )?(j ai|je (suis|possede|dispose|parle|peux|maitrise|connais))\\b(?!.*\\b(d accord|interesse\\w*|lu|pris connaissance)\\b)',
      '^(se |te )?(tiene|tienes|ha|has|esta|estas|es|eres|trabaja|trabajas|conoce|conoces|posee|habla|hablas|puede|puedes|cuenta|utiliza|sabe)\\b(?!.{0,20}\\b(de acuerdo|interesad\\w*)\\b)|^(si )?(yo )?(tengo|soy|estoy|poseo|hablo|puedo|conozco|cuento)\\b(?!.*\\b(de acuerdo|interesad\\w*)\\b)',
      '^(si |ti )?(ha|hai|avete|e|sei|lavora|lavori|conosce|conosci|possiede|possiedi|parla|parli|puo|puoi|utilizza)\\b(?!.{0,20}\\b(d accordo|interessat\\w*)\\b)|^(si )?(io )?(ho|sono|possiedo|parlo|posso|conosco)\\b(?!.*\\b(d accordo|interessat\\w*|letto)\\b)',
      '^(heb|heeft|hebt|ben|bent|werk|werkt|ken|kent|bezit|beschik|beschikt|spreek|spreekt|kan|kun|kunt|gebruik|gebruikt) (je|u|jij)\\b(?!.{0,20}\\b(akkoord|geinteresseerd|interesse)\\b)|^(ja )?ik (heb|ben|bezit|spreek|kan|studeer|werk|ken)\\b(?!.*\\b(akkoord|geinteresseerd|interesse|gelezen)\\b)',
      '^(har|er|arbetar|arbejder|jobber|kan|talar|snakker|taler) (du|ni|de)\\b|^(tem|ja|trabalha|conhece|possui|fala|czy (ma|masz|jest|jestes|zna|znasz|pracuje|posiada)) ',
    ].join('|'),
  );

  // The same offers in German, French, Spanish, Italian, Dutch, and by their roots in Portuguese, Polish and the Nordic
  // languages (normalised: no accents).
  const OFFER_ABROAD = new RegExp(
    `\\b(?:${[
      'talentpool|bewerberpool|kandidatenpool|(?:newsletter|informationen|infos|nachrichten|mitteilungen|neuigkeiten|news|e ?mails?|updates|angebote|werbung) .{0,60}(?:erhalten|bekommen|empfangen|zugesandt|abonnieren)|abonnier\\w*|stellenalarm|jobabo|ahnliche\\w* (?:stellen\\w*|jobs?|positionen)|(?:weitere|andere|(?:zu)?kunftige|passende|neue|interessante)[nr]? (?:stellen\\w*|jobs?|positionen|vakanzen|karriere\\w*|moglichkeiten|angebote\\w*)|auf dem laufenden|in kontakt (?:zu )?bleiben|(?:kontaktiert|informiert|benachrichtigt|angerufen|eingeladen|angeschrieben) (?:zu )?werden|(?:mich|mir|sie|ihnen|dich|dir) .{0,80}(?:kontaktier\\w*|anschreib\\w*|informier\\w*|benachrichtig\\w*|zusend\\w*|schick\\w*|anruf\\w*|halten|melden)|werbe(?:zweck|mail|e ?mail|anruf|nachricht|info|material|mitteilung|mass?nahme|botschaft)\\w*|(?:fur|zu) (?:marketing|werbung|recruiting)\\w*|weitergegeben|weitergeben|weitergabe|weitergeleitet|weiterleit\\w*|(?:daten|bewerbung|unterlagen|profil|lebenslauf) .{0,60}(?:gespeichert|speicher\\w*|aufbewahr\\w*|aufzubewahr\\w*|teilen|geteilt|geben|behalten)|(?:aufbewahrung|speicherung|weitergabe|ubermittlung) (?:meiner|ihrer|der) (?:daten|unterlagen|bewerbung\\w*)|(?:verbundene\\w*|andere|dritte) unternehmen|konzern(?:unternehmen|gesellschaften)|(?:teil|mitglied) (?:unser\\w*|der|des|vo[nm]) (?:\\w+ )?(?:community|netzwerk\\w*|gemeinschaft|clubs?|pools?)',
      's abonner|abonnez vous|je m abonne|lettre d information|infolettre|vivier|cvtheque|alertes? (?:e ?mails?|emplois?)|(?:offres?|postes?|opportunites?|emplois?) (?:similaires?|futur\\w*|a venir)|(?:autres|futur\\w*|prochain\\w*|nouvelles) (?:offres?|postes?|opportunites?|emplois?)|(?:me|m|vous) (?:contacter|recontacter|informer|tenir|envoyer|appeler|notifier|contacte|informe|envoie|ecrire)|(?:etre|sois|soyez) (?:re)?(?:contact|inform|appel|averti|tenu)\\w*|recevoir|rest(?:er|ons) en contact|tenez moi|(?:conserv|gard|partag|transm|communiqu)\\w* (?:mon|ma|mes|votre|vos) \\w+|(?:conservation|transmission|partage|communication|cession) de (?:mon|ma|mes|votre|vos) \\w+|publicitaires?|prospection|(?:fins?|usages?) (?:commercia\\w+|marketing)|(?:rejoindre|integrer|faire partie de) (?:notre|la|le|nos|une?) (?:\\w+ )?(?:communaute|reseau|club|vivier|base)|soit conserv\\w*',
      'suscrib\\w*|boletin\\w*|bolsa de (?:trabajo|empleo|talento)|alertas? de empleo|(?:ofertas?|puestos?|vacantes?|oportunidades?|empleos?) (?:similares|futur\\w*)|(?:otr|futur|nuev|proxim)[ao]s (?:ofertas|vacantes|oportunidades|posiciones|puestos|empleos|procesos)|recibir|(?:contact|inform|envi|avis|llam|manten|notific)\\w*(?:rme|rte|rle|dme|nme|gannme)|(?:me|te|le) (?:contact|inform|envi|avis|llam|manten|notifi)\\w*|(?:ser|estar) (?:contactad|informad)\\w*|(?:conserv|guard|compart|ced)\\w* (?:mi|mis|su|sus|tu|tus) \\w+|(?:cesion|conservacion|transmision) de (?:mi|mis|sus?|tus?|los) \\w+|publicitari\\w*|fines (?:comerciales|publicitarios|de marketing)|(?:unirse|unirte|unirme|formar parte|pertenecer) (?:a|de) (?:nuestr\\w+ |la |una )?(?:\\w+ )?(?:comunidad|red|bolsa|club|base)|novedades',
      'iscriv\\w* (?:\\w+ ){0,3}(?:newsletter|mailing)|banca dati|(?:offerte|posizioni|opportunita|ruoli|annunci) (?:simili|futur\\w*)|(?:altr|futur|nuov)[aei] (?:offerte|posizioni|opportunita|ruoli|annunci)|ricevere|(?:contattar|ricontattar|informar|inviar|avvisar|chiamar|tener|scriver)(?:mi|ti|la|vi|le)|(?:mi|ti) (?:contatt|inform|invi|avvis|chiam|teng)\\w*|essere (?:ri)?(?:contattat|informat|aggiornat|avvisat)\\w*|(?:conserv|condivi|inoltr|comunic|trasmett|cede)\\w* (?:\\w+ ){0,3}(?:dati|cv|curriculum|profilo|candidatura)|(?:cessione|comunicazione|conservazione|trasferimento) (?:dei|del|della) (?:miei |suoi |tuoi |mio |mia )?(?:dati|cv|curriculum|profilo|candidatura) (?:a|per)|profilazione|(?:fini|finalita|scopi|attivita) (?:di )?marketing|marketing diretto|promozional\\w*|pubblicitari\\w*|(?:fini|finalita) commerciali|(?:rimanere|restare) in contatto|(?:entrare|far parte|unirsi|unirti) (?:nella|della|alla|nel|del|al) (?:nostr\\w+ )?(?:\\w+ )?(?:community|comunita|rete|banca|club|network)|novita',
      'nieuwsbrief|(?:informatie|berichten|e ?mails?|updates|nieuws|reclame|aanbiedingen) .{0,60}(?:ontvangen|krijgen)|kandidaten(?:pool|bestand)|talentenpool|vacature ?alerts?|(?:vergelijkbare|soortgelijke|andere|toekomstige|nieuwe|passende|interessante) (?:vacatures?|functies?|banen|jobs?|kansen|mogelijkheden|rollen|posities)|op de hoogte (?:te )?(?:houden|blijven|gehouden|worden)|in contact (?:te )?blijven|contact .{0,30}op (?:te )?nemen|(?:mij|me|u|je|jou) .{0,40}(?:benader\\w*|contacteren|bellen|mailen|informeren|sturen|gebeld|geinformeerd|appen)|(?:gegevens|cv|sollicitatie|profiel) .{0,50}(?:bewaren|bewaard|delen|gedeeld|doorsturen|doorgestuurd|verstrekken|doorgeven)|(?:bewaren|delen|doorgeven) .{0,30}(?:gegevens|cv|sollicitatie)|(?:reclame|marketing)(?:doeleinden|berichten|mails?)|(?:lid|deel|onderdeel) (?:te )?(?:worden|uitmaken) van (?:onze|de|ons|het) \\w+|aansluiten bij (?:onze|de|ons|het) (?:community|netwerk|pool)',
      'novidades|vagas (?:semelhantes|futuras)|futuras (?:vagas|oportunidades)|receber|banco de (?:talentos|dados de candidatos)|me (?:contat|envi|avis)\\w*|(?:compartilh|partilh|guard|conserv|mant)\\w* (?:o |a |os |as )?(?:meus?|minhas?|seus?|suas?|teu) \\w+|(?:manutencao|conservacao|partilha) (?:do|da|dos|das) (?:meus?|minhas?) \\w+|powiadomieni\\w*|przysz\\S+ (?:rekrutac\\w*|proces\\w*|ofert\\w*)|na przysz\\S+|podobn\\w+ ofert\\w*|(?:innych|nowych) ofert\\w*|kontakt\\w* ze mna|(?:zachow|udostepni)\\w* (?:\\w+ )?(?:moj\\w*|cv|dane|profil)|dostavat|novinky|zasilat',
      'nyhe[td]sbrev|nyhe[dt]er|liknande (?:jobb|tjanster|roller)|framtida \\w+|jobbevakning|kontakta (?:mig|dig)|(?:dela|spara) (?:min|din)\\w*|(?:mina|dina) uppgifter (?:sparas|delas)|lignende (?:jobb?|stillinger)|fremtidige \\w+|jobagent|(?:nye|nya) (?:stillinger|jobb?|tjanster)|kontakte? (?:mig|meg|dig|deg)|(?:gemme?|dele?|lagre|behold\\w*) (?:min|din|dit|mit)\\w*|databasen',
    ].join('|')})(?![\\p{L}\\p{N}])`,
    'u',
  );
  // "Dürfen wir Ihre Daten an unsere Partner geben?", "Pouvons-nous conserver votre candidature ?", "Får vi spara dina
  // uppgifter?": what somebody asks to do with you or yours is an offer, whatever the verb.
  const MAY_WE_ABROAD =
    /^(?:(?:durfen|konnen|sollen|durften|konnten|darf|kann) (?!sie\b|ich\b|du\b|man\b)(?:\w+ ){1,3}(?:sie|ihnen|ihr\w*|dich|dir|dein\w*)|(?:pouvons|pourrions|peut|peuvent|puis)(?: nous| on| \w+)(?: \w+){0,2} (?:vous|votre|vos|te|ta|ton|tes)|(?:podemos|podriamos|nos (?:permite|autoriza)|puede \w+ (?:conservar|compartir))\b.{0,40}\b(?:su|sus|tu|tus|le|te|\w+(?:rle|rte|rlo))|(?:possiamo|potremmo|ci autorizza)\b.{0,40}\b(?:\w+(?:rla|rti|rvi)|su[oaie]i?|tu[oaie]i?)|(?:mogen|kunnen|mag|kan) (?!u\b|je\b|ik\b|jij\b|jullie\b|men\b)(?:\w+ ){1,3}(?:u|uw|je|jou|jouw)|podemos (?:\w+ ){1,2}(?:seu|sua|seus|suas)|czy mozemy|(?:far|kan) vi (?:\w+ ){1,3}(?:dig|din|dina|ditt)|(?:ma|kan|far) vi (?:\w+ ){1,3}(?:dig|dit|din|dine|deg|ditt)|muzeme)\b/;
  const THIS_ABROAD =
    /\b(fur|zu|zur|uber|im rahmen) (meine\w*|diese\w*|ihre\w*|die|der|des)? ?bewerbung\w*|\bbewerbungs(verfahren|prozess|zweck)\w*|\bverarbeit\w*|\bdatenschutz\w*|\btraitement\b|\b(ma|votre|cette|presente) candidature\b|\bpolitique de confidentialite\b|\btratamiento\b|\b(mi|esta|su|tu) (candidatura|solicitud)\b|\bpolitica de privacidad\b|\btrattamento\b|\b(mia|presente|questa|tua|sua) candidatura\b|\binformativa\b|\bverwerk\w*|\b(mijn|deze|uw|je) sollicitatie\b|\bprivacy ?(verklaring|beleid|statement|policy|reglement)\b/;
  // To arrange an interview is this application too: "Können wir Sie für ein Vorstellungsgespräch anrufen?".
  const INTERVIEW_ABROAD =
    /\b(vorstellungsgesprach\w*|bewerbungsgesprach\w*|interview\w*|entretien\w*|entrevista\w*|colloquio|colloqui|sollicitatiegesprek\w*|rozmow\w*|intervju\w*|samtale\w*)\b/;
  const BEYOND_ABROAD =
    /\b(newsletter\w*|talent ?pools?|bewerberpool|kandidatenpool|marketing\w*|weitere\w*|andere\w*|(zu)?kunftige\w*|ahnliche\w*|dritte\w*|partner\w*|verbundene\w*|konzern\w*|weiter(gabe|geben|gegeben|geleitet|leit\w*)|werb(ung|e\w*)|news|autres|futur\w*|similaires?|partenaires|tiers|vivier|prospection|publicit\w*|commercia\w+|actualites|recevoir|conserver|otr[ao]s|similares|terceros|socios|comerciales|publicidad|recibir|altr[ei]|simili|terzi|ricevere|commerciali|novita|promozional\w*|nieuwsbrief|nieuws|reclame|ontvangen|toekomstige|soortgelijke|vergelijkbare|derden|nyhe[td]sbrev|framtida|fremtidige|przysz\S*)\b/;

  // What happens anyway, over a question of its own: "Wir werden Sie per E-Mail kontaktieren. Wann können Sie beginnen?".
  const WE_WILL =
    /\b(wir (werden|melden|kontaktieren|informieren)|sie werden|nous vous \w+rons|(le|te|les) (contactaremos|informaremos|avisaremos|enviaremos)|(ti|la|vi) (contatteremo|ricontatteremo|informeremo|invieremo)|(wij|we) (nemen|zullen))\b/;

  /** Does a text offer to contact, tell, keep or pass on what isn't this application's, in whatever words? */
  function offers(t) {
    if (NO_OFFER.test(t)) return false;
    if (OFFER.test(t) && (!THIS_APPLICATION.test(t) || BEYOND_IT.test(t))) return true;
    if (MAY_WE_ABROAD.test(t) && !INTERVIEW_ABROAD.test(t)) return true;
    return (
      OFFER_ABROAD.test(t) &&
      ((!THIS_ABROAD.test(t) && !WE_WILL.test(t) && !INTERVIEW_ABROAD.test(t)) || BEYOND_ABROAD.test(t))
    );
  }

  /** Does it ask what you did, have or can do, or about somebody else, or state it, so that it offers nothing? */
  const noOffer = (text) => NO_OFFER.test(U.normalize(text));

  // A consent, a declaration or terms in another language, by its verb or by what it is about.
  const CONSENT_ABROAD = new RegExp(
    `\\b(?:${[
      'ich (?:bestatige|stimme|willige|erklare|akzeptiere|versichere)|ich habe .{0,80}(?:gelesen|zur kenntnis)|hiermit|einverstanden\\w*|einwillig\\w*|zustimm\\w*|datenschutz(?:erklarung|hinweis\\w*|bestimmung\\w*|richtlinie\\w*|information\\w*)|nutzungsbedingungen|stimmen sie .{0,80} zu',
      'j (?:accepte|atteste|autorise|approuve|ai lu|ai pris connaissance)|je (?:confirme|certifie|consens|declare|reconnais|soussigne|donne mon)|consentement|politique de confidentialite|conditions (?:generales|d utilisation)|protection des donnees|rgpd|acceptez vous|consentez vous|autorisez vous',
      '(?:acepto|confirmo|declaro|autorizo|consiento|certifico|he leido|doy mi consentimiento|estoy de acuerdo)|consentimiento|(?:politica|aviso) de privacidad|proteccion de datos|terminos y condiciones|acepta (?:usted )?(?:la|los|las|el)|autoriza (?:usted )?(?:el|la|a)',
      '(?:accetto|confermo|dichiaro|autorizzo|acconsento|presto il|ho letto|do il) .*|consenso|informativa|trattamento dei (?:miei |suoi |tuoi )?dati|termini e (?:le )?condizioni',
      'ik (?:ga (?:hiermee |ermee )?akkoord|bevestig|verklaar|accepteer|stem in|geef (?:hierbij )?toestemming|machtig|heb .{0,80}gelezen)|akkoord|toestemming|privacy(?:verklaring|beleid|reglement|voorwaarden)|algemene voorwaarden|gaat u akkoord|ga je akkoord',
      'aceito|concordo|consentimento|politica de privacidade|protecao de dados|lgpd|wyrazam zgode|akceptuje|oswiadczam|potwierdzam|zgod[aey]|polityk\\w+ prywatnosci|rodo|jag (?:godkanner|samtycker|bekraftar|har last)|samtycke|integritetspolicy|personuppgift\\w*|jeg (?:accepterer|godkender|godtar|samtykker|bekrafter|har laest|har lest)|samtykke\\w*|persondata\\w*|personvern\\w*',
    ].join('|')})(?![\\p{L}\\p{N}])`,
    'u',
  );
  // One the rules may tick as they do an English one: you have read the privacy notice or the terms, what you gave is
  // true, or your details may be processed for this application. What else a form has you state is yours to.
  const ROUTINE_ABROAD =
    /\bdatenschutz\w*|\b(nutzungs|teilnahme)bedingungen\b|\bdaten\b.{0,100}\bverarbeit\w*|\bverarbeit\w*.{0,100}\bdaten\b|\bangaben\b.{0,80}\b(vollstandig|wahr\w*|richtig|korrekt)\b|\bpolitique de (confidentialite|protection)\b|\bconditions (generales|d utilisation)\b|\btrait\w* (de )?(mes|vos|ces|des) (donnees|informations)\b|\bexactitude des informations\b|\binformations\b.{0,80}\b(exactes|veridiques|completes|correctes)\b|\b(politica|aviso) de privacidad\b|\b(tratamiento de|tratar|trate) (mis|sus|los|tus) datos\b|\bterminos y condiciones\b|\binformacion\b.{0,80}\b(veraz|verdadera|correcta|exacta|completa)\b|\binformativa\b|\b(trattamento dei|tratti i|trattare i) (miei |suoi )?dati\b|\btermini e (le )?condizioni\b|\binformazioni\b.{0,80}\b(vere|veritiere|corrette|complete|esatte)\b|\bprivacy ?(verklaring|beleid|reglement|voorwaarden|statement|policy)\b|\balgemene voorwaarden\b|\b(verwerk\w*)\b.{0,80}\bgegevens\b|\bgegevens\b.{0,80}\b(verwerk\w*|juist|correct|volledig|waarheid)\b/;
  // …and in no word but these: a box that says more ("…und möchte Karriere-News erhalten", "…à des fins de prospection",
  // "…mis datos de salud") asks for more, and is yours to read.
  const ROUTINE_WORDS = new RegExp(
    `^(?:\\d+|${[
      'ja|bitte|alle|ich|wir|sie|ihn|es|habe|haben|bin|ist|sind|sei|werden|wird|wurden|der|die|das|den|dem|des|ein\\w{0,2}|diese\\w*|zum|zur|zu|von|vom|in|im|mit|auf|an|am|fur|um|und|oder|durch|gemass?|entsprechend|nach|dass|damit|hiermit|hierzu|hierbei|unser\\w*|ihr\\w*|mein\\w*|oben|obig\\w*|stehend\\w*|folgende\\w*|datenschutz\\w*|dsgvo|bdsg|hinweis\\w*|information(?:en)?|bestimmungen|richtlinie\\w*|erklarung|gelesen|verstanden|kenntnis|genommen|akzeptiere|stimme|willige|einverstanden|bestatige|erklare|versichere|einwilligung|zustimmung|personenbezogen\\w*|personlich\\w*|daten|angaben|gemacht\\w*|angegeben\\w*|bereitgestellt\\w*|ubermittelt\\w*|verarbeit\\w*|bearbeit\\w*|speicherung|gespeichert|erhebung|erhoben|nutzung|genutzt|verwendung|verwendet|bewerbung\\w*|bewerbungs\\w*|rahmen|zweck\\w*|nutzungsbedingungen|teilnahmebedingungen|geschaftsbedingungen|agb|allgemeine\\w*|vollstandig|wahr\\w*|richtig|korrekt|bestem|wissen|gewissen|stelle|unternehmen|gesellschaft',
      'oui|je|j|ai|suis|lu|pris|connaissance|compris|accepte|approuve|confirme|certifie|atteste|declare|consens|reconnais|autorise|donne|avoir|et|ou|la|le|les|l|de|du|des|d|a|au|aux|en|par|pour|que|qu|qui|dans|sur|avec|politique|confidentialite|protection|donnees|informations?|renseignements|traitements?|trait\\w*|collecte\\w*|mes|mon|ma|vos|votre|nos|notre|ces|cette|ce|personnel\\w*|caractere|cadre|candidature|recrutement|conditions|generales|utilisation|fourni\\w*|transmises|communiquees|saisies|ci|dessus|dessous|formulaire|sont|est|soient|tout\\w*|exact\\w*|veridiques?|complet\\w*|correct\\w*|sinceres?|honneur|consentement|conformement|rgpd|presente?s?|finalites?|fins|gestion|processus|mentions|legales|notice|charte|avis|relati\\w+|societe|entreprise',
      'si|he|leido|y|e|o|acepto|el|los|las|lo|del|al|por|para|con|politica|aviso|privacidad|proteccion|datos|personal(?:es)?|tratamiento|trat\\w*|mis|mi|sus|su|esta|este|candidatura|solicitud|proceso|seleccion|terminos|condiciones|uso|legal|declaro|confirmo|certifico|autorizo|consiento|doy|consentimiento|estoy|acuerdo|informacion|facilitad\\w*|proporcionad\\w*|aportad\\w*|es|son|sea|veraz|verdadera|entend\\w*|entiendo|comprend\\w*|haber|lopd|conforme|finalidad|gestionar|empleo|empresa|marco',
      'ho|letto|ed|accett\\w*|gli|i|il|di|dei|della|delle|ai|per|che|sulla|sul|informativa|privacy|trattamento|trattati|miei|mio|mia|suoi|dati|personali|sensi|gdpr|regolamento|ue|art|lgs|decreto|legislativo|n|selezione|processo|autorizzo|acconsento|presto|do|consenso|dichiaro|confermo|aver|preso|visione|compreso|termini|condizioni|generali|informazioni|fornit\\w*|inserit\\w*|sono|vere|veritiere|corrette|complete|esatte|questa|finalita|gestione|cui|all|dell|nell|nel|ambito|contenuti|cv|curriculum|utilizzo',
      'ik|heb|het|een|of|gelezen|begrepen|ga|akkoord|met|accepteer|geef|toestemming|hierbij|hiermee|ermee|voor|van|op|aan|dat|mijn|uw|jullie|onze|deze|dit|persoonlijke|persoonsgegevens|gegevens|verwerk\\w*|sollicitatie\\w*|procedure|privacy\\w*|algemene|voorwaarden|verklaar|bevestig|verklaring|beleid|statement|policy|zijn|is|worden|wordt|juist|volledig|naar|waarheid|ingevuld\\w*|verstrekte|informatie|avg|door|om|te|kennis|genomen|zoals|beschreven|kader|doel\\w*|behandel\\w*|reglement|link|website|pdf',
    ].join('|')})$`,
  );
  const COMPANY_FORM =
    /^(gmbh|ag|se|kg|kgaa|sa|sas|sarl|srl|spa|bv|nv|sl|slu|plc|ltd|limited|inc|llc|llp|lp|group|gruppe|groupe|grupo|gruppo|groep|holding)$/;
  const BEFORE_COMPANY =
    /^(a|geef|que|qu|dass|che|dat|par|por|da|door|durch|von|chez|societe|entreprise|empresa|societa|bedrijf|firma|der|die|de|di|van|la|bei|bij|aan|an)$/;
  const AFTER_COMPANY = /^(a|toestemming|traite|verarbeitet|trate|tratti|verwerkt|meine\w*|mes|mis|i|mijn)$/;

  /** Does a statement abroad say nothing but the routine: only those words, and at most the employer's name among them? */
  function onlyRoutine(t) {
    const words = t.split(' ');
    for (let i = 0; i < words.length; i++) {
      if (ROUTINE_WORDS.test(words[i])) continue;
      let j = i;
      while (j < words.length && !ROUTINE_WORDS.test(words[j])) j++;
      const policy =
        /\b(datenschutz\w*|politique de (confidentialite|protection des donnees)|privacidad|privacy\w*|informativa) (der|de|du|d|von|di|van)$/;
      const named =
        COMPANY_FORM.test(words[j - 1]) ||
        (BEFORE_COMPANY.test(words[i - 1] || '') && AFTER_COMPANY.test(words[j] || '')) ||
        policy.test(words.slice(0, i).join(' '));
      if (!named || j - i > 4) return false;
      i = j;
    }
    return true;
  }
  const NEGATED_ABROAD =
    /\b(nicht|kein\w*|widersprech\w*|widerruf\w*|ablehn\w*|lehne|ne|pas|refuse\w*|oppose\w*|no|non|rechaz\w*|rifiut\w*|nego|niet|geen|weiger\w*|bezwaar)\b/;

  const NEGATED = /\b(not|don t|do not|does not|decline|disagree|refuse|withdraw|object)\b/;

  /** One statement of an acknowledgement checklist: "I consent to…", never "I do not consent" or an opt-in. */
  function isAcknowledgement(text) {
    const t = U.normalize(text);
    return ((CONSENT.test(t) && !NEGATED.test(t)) || routineAbroad(t)) && !optsIn(t);
  }

  /** The same in another language, for the few statements the rules tick there (normalised text). */
  const routineAbroad = (t) =>
    CONSENT_ABROAD.test(t) && ROUTINE_ABROAD.test(t) && !NEGATED_ABROAD.test(t) && !offers(t) && onlyRoutine(t);

  /** A declaration or a consent in another language, whatever it is to. */
  const consentsAbroad = (text) => CONSENT_ABROAD.test(U.normalize(text));

  const optsIn = (t) => OPT_IN.test(t) || offers(t);

  /**
   * A marketing, talent-pool, job-alert, SMS or WhatsApp opt-in ("Keep me updated about future opportunities"), or any
   * other offer to contact you, tell you things, keep what you sent or pass it on that isn't this application's, in
   * whatever language the lists above read.
   */
  const isOptIn = (text) => optsIn(U.normalize(text));
  // The same as a pattern the rules' `not` can be.
  const AN_OPT_IN = { test: optsIn };

  /**
   * Under one entry of a section of languages: Workday's "Languages 1" (its section's name, then the entry's number),
   * "Foreign language skills", or a section that is a language's own ("German", "French language").
   */
  const inLanguageEntry = (desc) => {
    const section = U.normalize((desc.signals && desc.signals.section) || '');
    if (
      /^((foreign|other|additional|spoken|your) )?languages?( (skills?|proficienc(y|ies)|abilit(y|ies)|knowledge))?( \d+)?$/.test(
        section,
      )
    )
      return true;
    return P.languagesNamed(section).length === 1 && /^\w+( \w+)?( (language|skills?|proficiency))?$/.test(section);
  };

  // What a language entry's box for how well asks, in nothing but these words: "Reading Proficiency", "Comprehension",
  // "Overall", "Listening / Understanding", "Level of proficiency in reading", "How well do you speak it?".
  const LEVEL_ASKED =
    /^(?=.*\b(read|writ|speak|listen|understand|comprehen|overall|oral|written|spoken|verbal|proficien|fluency|level|competen|abilit|how well|rating))((reading|read|writing|write|written|speaking|speak|spoken|listening|listen|understanding|understand|comprehension|oral|orally|verbal|conversation|communication|overall|general|skills?|proficiency|proficient|fluency|fluent|abilit(y|ies)|levels?|competenc(e|y)|knowledge|rating|rate|language|how|well|are|do|can|you|your|please|select|choose|indicate|the|this|it|in|of|and|or|to|a|for)( |$))+$/;
  /** Does a list offer levels of a language ("Beginner … Fluent", "A1 … C2", "1" to "5"), not a yes and a no? */
  const offersLevels = (desc) =>
    (desc.options || []).filter((o) => P.languageLevels(o.text) || /^\d{1,2}$/.test(o.text.trim())).length >=
    Math.max(2, (desc.options || []).length / 2);

  /** "US Dollar ($) / Euro (€)" or "Hourly / Monthly / Yearly": the units next to a salary, not the amount. */
  function looksLikeMoneyUnits(options) {
    const opts = (options || []).filter((o) => !JTF.matcher.isPlaceholder(U.normalize(o.text)));
    if (opts.length < 2) return false;
    const unit = (t) =>
      (!/\d/.test(t) &&
        /[$€£¥₹]|\b(dollars?|euros?|pounds?|yen|rupees?|francs?|usd|eur|gbp|chf|currency)\b/i.test(t)) ||
      /^(per )?(hour|hourly|day|daily|week|weekly|month|monthly|year|yearly|annual|annually|annum)$/i.test(t.trim());
    return opts.filter((o) => unit(o.text)).length / opts.length >= 0.6;
  }

  // The tests an American university admits by, as a list names them.
  const ADMISSION = /\b(SAT|ACT|GRE|GMAT)\b/;

  // Expiry dates of passports, visas, licences, coupons, certificates and subscriptions are not card expiry dates.
  const NOT_ID_DOCUMENT =
    /passport|visa|permit|licen[cs]e|certif|document|\bid\b|coupon|voucher|promo|discount|gift|offer|subscription|membership|warranty|insurance|badge|contract|policy|domain|token|session|trial|authori[sz]ation|clearance/;

  // Non-job everyday dates that must never match dob or job.startDate.
  const NON_JOB_DATE =
    /\b(expir(y|ation) date|valid (thru|through|until)|delivery date|ship(ping)? date|check ?in|check ?out|departure( date)?|return date|appointment( date)?|event date|reservation date|booking date|preferred (delivery|appointment|visit|pickup|pick up|collection|service) date|pickup date|due date)\b/;

  // Hosted payment iframe hosts where bare "Security code" / "Expiration date" is unambiguously a card field.
  const CARD_HOST_RE =
    /(^|\.)(stripe\.com|stripe\.network|pci\.shopifyinc\.com|shopifycs\.com|adyen\.com|braintreegateway\.com|braintree-api\.com|paypal\.com|squareup\.com|squareupsandbox\.com|checkout\.com|worldpay\.com|mollie\.com|globalpayments\.com|cybersource\.com|authorize\.net|klarna\.com|razorpay\.com|paystack\.com|vgs\.io|verygoodvault\.com|bluesnap\.com|spreedly\.com|airwallex\.com|worldline\.com|mercadopago\.com|elavon\.com|fiserv\.com|shift4\.com|zuora\.com|fastspring\.com|lemonsqueezy\.com|nmi\.com|payrix\.com|finix\.com|cardinalcommerce\.com|recurly\.com|chargebee\.com|paddle\.com|pay\.google\.com)$/i;

  function hasCardHint(desc) {
    if (desc && desc.host && CARD_HOST_RE.test(desc.host)) return true;
    const s = (desc && desc.signals) || {};
    const hay = [
      s.label,
      s.question,
      s.aria,
      s.placeholder,
      s.section,
      s.group,
      s.ancestors,
      s.name,
      s.id,
      s.attrs,
      s.describedby,
    ]
      .filter(Boolean)
      .join(' ');
    return /\b(card|credit|debit|payment|billing|checkout|cvv|cvc|csc|amex|visa|mastercard|3[- ]?digit|4[- ]?digit|back of)\b/i.test(
      hay,
    );
  }

  function hasEduContext(desc) {
    const s = (desc && desc.signals) || {};
    const hay = [s.section, s.group, s.ancestors, s.id, s.name, s.describedby].filter(Boolean).join(' ');
    if (
      /\b(education|academic|school|universit\w*|college|degree|qualif\w*|a[- ]?levels?|gcses?|highers|studies|major|course|faculty)\b/i.test(
        hay,
      )
    )
      return true;
    return (desc.options || []).some((o) => subjectsNamed(U.normalize(o && o.text)).length > 0);
  }

  // "…a national of any country subject to US embargo?" asks about sanctions, not a second passport.
  const SANCTIONED_NATIONS = /\bsanction|\bembargo|\bcomprehensively\b|\bfollowing\b|\blisted\b/;

  /** A list of GPA bands: "A | 3.6 to 4.0 GPA", "3.5+ GPA". */
  const gpaBands = (options) => {
    const said = (options || []).filter((o) => /\d/.test(o.text || ''));
    return said.length > 1 && said.every((o) => /\bgpa\b/i.test(o.text) && /\d\.\d/.test(o.text));
  };

  /** A list of the statuses people hold in a country: a citizen, and visas or a green card by name. */
  const statusList = (options) => {
    const said = (options || []).map((o) => U.normalize(o.text));
    return (
      said.some((n) => /\b(citizen(ship)?|national)\b/.test(n)) &&
      said.filter((n) =>
        /\bvisa\b|\bh ?1 ?b\b|\bgreen card\b|\bpermanent resident\b|\b(opt|cpt|ead)\b|\bleave to remain\b|\bsettled status\b|\b(asylee|refugee)\b/.test(
          n,
        ),
      ).length > 1
    );
  };
  /** Does a question ask whether you need sponsoring, whatever the heading and the note around it say? */
  const needsSponsor = (desc) => P.NEEDS_SPONSOR.test(U.normalize(JTF.matcher.questionText(desc)));

  // The whole number, its code included: "Mobile number (inc. country code)", "Telephone number (with international
  // dialling code)", "Phone number, including country and area code", "Mobile (incl. dialling code)", "Mobile phone
  // number (country code + number)", "Phone number (country code first)", "Mobile Number (+CountryCode)" (the matcher
  // reads that plus as a word), "…start with a + and then the country code".
  const WHOLE_NUMBER =
    /\b(start|begin)s? with\b|\b(inc|incl|including|include|with|plus|then|followed by) (the |your |a |an )?((country|international|dial(l)?ing|calling|area|and) )*code\b|\bcountry code (first|(and|plus|then|followed by) (your |the )?((phone|mobile|telephone) )?number)\b/;
  // Not the number: a code box ("Phone country", "Phone area code", "Enter the code sent to your mobile") unless the
  // code goes in with the number, an extension, fax, someone else's phone or a texting opt-in.
  const PHONE_NOT = new RegExp(
    `^(?!.*(${WHOLE_NUMBER.source})).*((?<!\\b(inc|incl|including|include|with|plus|then|the|your|a|by) )\\bcountry\\b|(?<!\\bcountry )\\bcode\\b)|` +
      /type|\bext\b|extension|fax|device|prefix|emergency|referr|reference|manager|supervisor|employer|company|business|organi[sz]ation|\bsms\b|text messag|consent/
        .source,
  );
  // "Alternative phone number", "Secondary phone", "WhatsApp number (if different)", "Landline": another number than
  // your mobile, which already goes in the form's main phone box. Left empty ("Phone (mobile or landline)" isn't).
  const OTHER_PHONE =
    /\b(alternat(e|ive)|alt|secondary|second|additional|other|another|backup|2nd) (phone|mobile|telephone|tel|cell|contact|number)\b|\bif (it is |its )?different\b|(?<!\b(mobile|cell|cellular) or )\bland ?line\b(?! or (mobile|cell))/;

  // Someone else's address ("Referrer's email", "Emergency contact email", Teamtailor's "Email address without domain":
  // a colleague's work address) or a second one of yours: never yours, even in a type="email" box.
  const OTHERS_EMAIL =
    /\b(referr\w*|referee|recruiter|manager|supervisor|emergency|friend|colleague|parent|guardian)\b.{0,40}\be ?mail\b|\be ?mail\b.{0,30}\bof (your |the |a )?(referr\w*|referee|recruiter|manager|supervisor|emergency contact|friend|colleague|parent|guardian)\b|\b(alternate|alternative|secondary|additional|backup|second) e ?mail\b|\bwithout (the |a |your )?domain\b/;

  // Order matters only for ties: put specific rules (and long questions that
  // mention other keywords, like "authorized to work in the country…") first.
  const RULES = [
    // One entry of a form's languages (Workday's "Languages 1", one per "Add"): its "Language", its "I am fluent in this
    // language." and how well each of Reading, Speaking, Writing… goes. First, as "Reading Proficiency" is no list of
    // skills there and "Language Name" not yours. A lone "Languages" question is the 'languages' rule's.
    R('lang.native', /\b(fluent|native|first|mother)\b.* this language\b|\bthis language is my\b/, {
      kinds: ['checkbox'],
    }),
    // Its bare "Native", "Fluent" or "Mother tongue" tick box, or the same as a yes or no.
    R(
      'lang.native',
      /^(((is )?this (is )?(your|my)|are you|i am|i m) )?(an? )?(native|fluent|bilingual|mother tongue|(first|native|primary) language)( (speaker|language|tongue|level))?( (in|of) (this|the) language)?$/,
      { kinds: ['checkbox', 'radio', 'select', 'combo'], test: (desc) => inLanguageEntry(desc) && !offersLevels(desc) },
    ),
    R('lang.name', /^((select|choose) )?(an? |the )?language( name| spoken)?$/, { test: inLanguageEntry }),
    R('lang.level', LEVEL_ASKED, { kinds: CHOICE, test: inLanguageEntry }),
    // One language's level asked on its own: "What is your level of French?", "German proficiency", "How fluent are you in
    // Spanish?".
    R(
      'lang.level',
      /\b(levels?|proficien\w+|fluen\w+|how (well|good)|command|knowledge|speak|skills?|abilit(y|ies))\b/,
      {
        kinds: CHOICE,
        test: (desc, hit) => P.languagesNamed(hit).length === 1 && offersLevels(desc),
      },
    ),
    // Documents
    // "Please attach your cover letter and resume in a single combined document" takes the CV, and so does an upload
    // that names the CV with other documents ("Resume/CV/Transcripts", "CV and cover letter"): see uploadAlso.
    R('file.coverLetter', LETTER_NAMED, { kinds: ['file'], not: CV_NAMED }),
    R('file.transcript', TRANSCRIPT_NAMED, {
      kinds: ['file'],
      not: /\bcover ?letter\b/,
      // "Resume/CV/Transcripts" over Workday's "(transcripts are required for all US applications)" is the CV's.
      notAny: CV_NAMED,
    }),
    R('file.resume', /resume|\bcv\b|curriculum|lebenslauf|attach|upload|document|\bfile\b/, {
      kinds: ['file'],
      // "Autofill from resume" / "Apply with resume" read the file and rewrite the form: not the resume upload.
      // Volcore's "Please upload your CV / resume, and any other files (max 4)…" is.
      // Nor Personio's "Other ( Optional )" or "Employment reference ( Optional )", nor brand/graphic/receipt uploads.
      not: /photo|picture|image|avatar|headshot|^(?!.*\b(resume|cv)\b).*(\b(portfolio|cover)\b|transcript|graphic|logo|design|artwork|brand|asset|media|video|audio|screen ?shot|receipt|invoice|bill|statement|proof of|tax|bank|pay ?slip|pay ?stub|slides?|deck|presentation|spreadsheet)|certificat|passport|\bid\b|writing sample|^(upload )?(other|others|misc\w*|any other)( optional)?$|\b(employment |character |job )?references?\b|(?<!\b(resume|cv) and (any )?)\b(other|additional|supporting|further) (\w+ )?(documents?|files?|attachments?|materials?)\b|auto ?fill|automatically fill|apply with (your )?(resume|cv)|pre ?fill|parse/,
      // An "Attach" button whose id or group says "cover letter" is not the resume upload.
      // So is a "Portfolio" upload, unless it also asks for the CV ("Resume / portfolio").
      // So is a code sample or a programming exercise ("If you would like to share a file of your code sample…",
      // "Write a program in C++ … Attach the file"), or graphic/logo/receipt assets on everyday forms.
      notAny:
        /^(?!.*\b(resume|cv|curriculum)\b).*(cover ?letter|motivation(al)? letter|letter of motivation|anschreiben|lettre de motivation|\b(portfolio|work samples?)\b|\b(other|additional|supporting|further) (\w+ )?(documents?|files?|attachments?|materials?)\b|\bcode samples?\b|\bsamples? of (your )?code\b|\bwrite a (program|function|script)\b|\b(coding|programming) (exercise|task|assignment|challenge|test|question)\b|\bsource code\b|transcript|\b(graphic|logo|artwork|screen ?shot|receipt|invoice)s?\b)|writing sample|headshot|photo|passport/,
      // …unless what it says names the CV too: "Resume/CV/Transcripts" above a "(transcripts are required…)" note.
      unlessAny: CV_NAMED,
      // A CV reader that fills the form in ("AUTOFILL FOR SPEED, save time by uploading your cv" on CharlieHR, whose
      // file box is named "user_cv") is never the upload, whatever its name says.
      // One that says what it is for is never the CV's unless something about it names your CV: Oxford Economics' "Belfast
      // applicants – Fair Employment Monitoring Form … please upload your completed…", Actica's "External Recruiters only
      // - additional info", Stripe's "Attach" under "Please upload your academic record document".
      test: (desc) => {
        const s = desc.signals || {};
        const said = ['label', 'question', 'aria', 'nearby'].map((k) => s[k] || '');
        if (said.some((t) => AUTOFILL_UPLOAD.test(U.normalize(t)))) return false;
        const own = [...said, s.name, s.id, s.title, s.placeholder, s.attrs, s.describedby];
        return own.some((t) => CV_NAMED.test(U.normalize(t))) || !P.otherUpload(said);
      },
    }),

    // Passwords. "Passcode" and "One-time password" are the emailed code, not your password.
    R(
      'otp',
      /\b(one ?time|verification|confirmation|access|auth\w*|e ?mail(ed)?|sms|login|sign ?in|2fa|mfa) (pass ?|security )?(code|pin|passcode|password)\b|\bpass ?code\b|\botp\b|\b\d digit (code|pin)\b|\benter (the |your )?(security )?(code|pin)\b/,
      {
        kinds: ['text', 'tel', 'number', 'password'],
        not: /promo|coupon|discount|voucher|gift|referral|invit|postal|zip|area code|country|card|cvv|cvc|tax/,
      },
    ),
    R(
      'account.passwordConfirm',
      /confirm|re ?enter|re ?type|repeat|again|verify|verification|password ?(2|two)|pass ?2|wiederholen|confirmation/,
      { kinds: ['password'] },
    ),
    R('account.password', /pass|pwd|kennwort|contrase|mot de passe|\bpin\b|secret/, { kinds: ['password'] }),

    // Payment cards
    R(
      'cc.name',
      /card ?holder|name on (the |your )?card|(card|cc) ?(owner|name)|name (as it )?(appears )?on (your )?card|karteninhaber|titular de la tarjeta|nom du titulaire/,
      {
        not: /green card|permanent resident|gift ?card|loyalty|reward|member(ship)?|library|student|id card|identity|business card|insurance|health|medical|transit|metro|oyster|e ?gift|voucher|prepaid/,
      },
    ),
    R(
      'cc.exp',
      /(exp|expir\w*|valid|card|cc)\b.*\b(month|mm)\b|\b(month|mm)\b.*\b(exp|expir\w*)\b|\b(cc|card)month\b/,
      { part: 'month', not: NOT_ID_DOCUMENT, notAny: NOT_ID_DOCUMENT, unlessAny: /\b(card|cc|credit|debit)\b/ },
    ),
    R(
      'cc.exp',
      /(exp|expir\w*|valid|card|cc)\b.*\b(year|yy|yyyy)\b|\b(year|yy|yyyy)\b.*\b(exp|expir\w*)\b|\b(cc|card)year\b/,
      { part: 'year', not: NOT_ID_DOCUMENT, notAny: NOT_ID_DOCUMENT, unlessAny: /\b(card|cc|credit|debit)\b/ },
    ),
    R(
      'cc.exp',
      /expir|\bexp ?date|\bexp\b|valid (thru|through|until)|\bmm ?yy\b|gueltig|gultig|ablaufdatum|vencimiento|date d expiration|scadenza/,
      { not: NOT_ID_DOCUMENT, notAny: NOT_ID_DOCUMENT, unlessAny: /\b(card|cc|credit|debit)\b/ },
    ),
    // Unambiguous CVC/CVV terms always match; bare "Security code" / "Verification number" requires card context
    // (hosted payment iframe, card wording, or another cc.* field in matcher.plan) so 2FA/CAPTCHA boxes never leak CVC.
    R('cc.cvc', /\b(cvv2?|cvc2?|csc|cvn|cvd|ccv)\b|card ?(security|verification) ?(code|number|value)?|card code/, {
      not: /postal|zip|promo|coupon|gift|discount|otp|sms|2fa|mfa|captcha/,
    }),
    R('cc.cvc', /security ?code|verification (number|value)|\bcid\b/, {
      not: /postal|zip|promo|coupon|gift|discount|otp|sms|e ?mail|sent|login|sign ?in|2fa|mfa|captcha|robot|human|image/,
      test: (desc) => hasCardHint(desc),
    }),
    R(
      'cc.postalCode',
      /\b(card|credit card|debit card|payment)\b.{0,20}\b(zip|zip ?code|postal|post ?code|postcode)\b/,
      { kinds: TEXTISH },
    ),
    R(
      'cc.number',
      /(card|cc|kreditkarten|tarjeta|carte) ?(number|no|num|nummer|numero)|credit ?card|debit ?card|card ?#|\bccnum|\bcard$/,
      // An identity card (HKID), student, gift, loyalty or membership card is not a payment card.
      {
        not: /type|name|holder|expir|exp date|cvv|cvc|security|zip|postal|brand|phone|gift|e ?gift|identity|\bid\b|hkid|national|passport|student|membership|loyalty|reward|voucher|promo|coupon|library|insurance|health/,
      },
    ),
    R('cc.type', /card ?(type|brand|network)|type of card/, { kinds: CHOICE }),

    // Screening questions (long sentences that mention other keywords)
    // US sanctions and export controls: "Are you a citizen or resident of Cuba, Iran, North Korea, Syria, or the Crimea
    // region…?", "…ordinarily resident in a comprehensively sanctioned country or region?", "…a national of any country
    // subject to US embargo (E:1/E:2 countries)?". Never your nationality, a citizenship or a refugee question.
    R(
      'compliance.sanctions',
      new RegExp(
        `\\b(sanction(s|ed)?|embargo(ed|es)?)\\b.*\\b(countr(y|ies)|regions?|territor(y|ies)|jurisdictions?|citizen\\w*|nationals?|nationality|residen\\w*|located|live|living|lived|based|ordinarily)\\b|\\b(countr(y|ies)|regions?|territor(y|ies)|jurisdictions?|citizen\\w*|nationals?|nationality|residen\\w*|located|ordinarily)\\b.*\\b(sanction(s|ed)?|embargo(ed|es)?)\\b|\\bsanctions (and|&) export controls?\\b|\\bexport controls? (and|&) sanctions\\b|\\bofac\\b|\\bcountry group e ?[12]\\b|\\be 1 (and |or )?e 2\\b|${TWO_SANCTIONED_PLACES.source}`,
      ),
      {
        kinds: CHOICE,
        // Not where you'd work or have been ("Are you willing to travel to Cuba or Iran?"), nor an ethnicity, nor a
        // list of US visas ("…sponsorship would include F-1 OPT, H-1B, … E-1/E-2, and E-3": treaty visas, not E:1/E:2).
        not: /\b(disciplinary|regulatory|professional|criminal)\b|\bsponsor\w*|\bvisas?\b|\bh ?1 ?b\b|\bimmigration\b|\bconsent\b|\b(willing|happy|open|prepared) to\b|\btravel\w*|\bvisit\w*|\bdo(ing)? business\b|\bethnic\w*|\brace\b|\bheritage\b|\bancestr\w*|\bdescent\b|\blanguages?\b|\badditional (citizenship|nationality)\b/,
        // A lone box is a statement about you ("I am not a citizen or resident of…") or its "None of the above",
        // never an acknowledgement that mentions sanctions.
        test: (desc, hit) =>
          desc.kind !== 'checkbox' ||
          /\b(citizen\w*|nationals?|nationality|residen\w*|located|live|living)\b/.test(hit) ||
          TWO_SANCTIONED_PLACES.test(hit) ||
          /^(none|not applicable)\b|\bnone of\b/.test(U.normalize(((desc.options || [])[0] || {}).text)),
      },
    ),
    // "This role requires SC clearance…", "Are you eligible to obtain / willing to undergo a security clearance?"
    R(
      'job.clearanceEligible',
      /\b(eligib\w*|able|willing|prepared|happy|agree)\b.*\b(obtain|hold|undergo|apply for|get|gain|be granted|achieve|pass|go through|complete)\b.*\b(clearance|vetting)\b|\b(clearance|vetting)\b.*\b(eligib\w*|willing|able to obtain)\b|\b(requires?|required|subject to|need to (obtain|pass|hold))\b.*\b(security )?(clearance|vetting)\b/,
      // "…impacted if you are intending to travel… Are you intending to travel outside of the UK for 6 months or
      // more?" asks about your plans.
      { kinds: CHOICE.concat(['text']), not: /\b(intend\w*|plan\w*|going) to (travel|live|move|spend|stay)\b/ },
    ),
    // "Do you currently hold an active security clearance?", "Clearance level".
    R(
      'job.clearance',
      /\b(do|does|have|are) you (currently )?(hold|have|possess|been granted)\b.*\bclearance\b|\bclearance (level|status|held)\b|\b(current|active|existing) (security )?clearance\b|\bwhat (level of |type of )?(security )?clearance\b|^(security )?clearance$|\bnational security vetting\b/,
      { not: /\b(eligib|willing|prepared|obtain|undergo)/ },
    ),
    // FT Partners' "Do you hold one of the following:" [US Citizen | H-1B | Green Card | … | Other], General Matter's "This
    // job requires access to export-controlled information… Please confirm whether you are a (1) US Citizen, (2) Lawful
    // Permanent Resident, or (3) Qualifying Asylee." [those three]: a statement about you, where none may be true.
    R(
      'job.statusHeld',
      /\b(whether|if|which) you are\b.{0,40}\bcitizen\b.{0,60}\b(permanent resident|green card|asylee|refugee|visa)\b|\b(hold|have|are|is) (any |either )?(one |any )?of (the following|these)( (statuses|visas|options|status))?$|^which (one )?of (the following|these)( (best|options|statuses))? (applies to|describes) you( .*)?$|^(current )?(work|visa|immigration|residency|legal) status$/,
      { kinds: CHOICE, test: (desc) => statusList(desc.options) },
    ),
    // Crédit Agricole's "If your eligibility for employment in the United States is based on a visa, state the type of
    // visa and expiration date…", Osborne Clarke's "Visa / Permit details": the visa itself, never "Yes".
    R(
      'job.visaDetails',
      // DRW's "Please provide visa status and expiration if applicable." (never ATLAS SP's "If yes, please provide your
      // current visa type and expiration date", which has its sponsorship question above it, nor one that first asks
      // whether you may work there or need a visa).
      /^(?!if (?:yes|so)\b|.*\b(?:right to work|sponsor|authori[sz]ed|eligible|require|need|nationality|citizenship))(?=.*\bvisa type\b|.*\bif (?:applicable|any|relevant)\b).*\bvisa (?:status|type)(?: and| or)? (?:its |the )?expir\w*\b|\bbased on (a |an |your )?(\w+ )?visa\b.*\b(type|expir\w*|details?)\b|^(your |current )?(visa|work permit|permit)( (or |and )?(work )?(permit|visa))? (details|information|type)$|\b(provide|give|state|enter)\b.{0,30}\bdetails of your (current )?(visa|work permit)\b|^if you have an? (current )?(work (authori[sz]ation|permit)|visa)\b.*\bexpir\w*\b|\bextension options for your (current )?(work authori[sz]ation|work permit|visa)\b/,
      { kinds: LONG_TEXT },
    ),
    // Armstrong Watson's "Do you have Permanent Residency in the United Kingdom?", Volcore's "By the time this role
    // commences, will you have the right to live and work permanently in the UK?".
    R(
      'job.permanentRight',
      /^(do|will|are) you (currently )?(have|hold|be)?( an?)? ?permanent resid\w+\b|\bright to (live|stay|remain|work)( and work)? (permanently|indefinitely)\b|\bpermanent right to (live|work)\b|\bindefinite leave to remain\b/,
      { kinds: CHOICE, not: /\bcitizens?\b|\bnationals?\b|\bgreen card\b|\bsponsor|\bvisa\b/ },
    ),
    R('job.authorized', P.WITHOUT_SPONSOR),
    // Bridgewater's "If you need Bridgewater to sponsor you for a visa now or in the future, are you in F-1 status?".
    R('job.visa', /\bare you (currently )?(in|on) (valid )?(an? )?([fj] ?1|h ?1 ?b) (visa|student|status)\b/, {
      kinds: CHOICE,
      test: (desc) => hasYesNoOptions(desc) || !(desc.options || []).length,
    }),
    // Bridgewater's "Are you eligible for any visa classification based on an agreement between your home country and the
    // United States (i.e., E-3 (Australia), TN (Canada and Mexico) or H-1B1 (Chile and Singapore) visas)": by your
    // nationality. Never whether you need one: "Do you require work authorization such as an H-1B, TN (Canada and Mexico)
    // or E-3 (Australia) visa?" is the sponsorship question.
    R(
      'job.treatyVisa',
      /\b(eligible|eligibility|qualify|qualified|entitled)\b.{0,60}\bvisas?\b.{0,60}\b(agreement|treaty) between your (home |own )?country\b|\b(eligible|eligibility|qualify|qualified|entitled)\b.{0,80}\b(e ?3|tn|h ?1 ?b ?1)\b.{0,20}\b(australia\w*|canad\w*|mexic\w*|chile\w*|singapore\w*)\b.{0,80}\b(e ?3|tn|h ?1 ?b ?1)\b/,
      { kinds: CHOICE.concat(LONG_TEXT), not: /\bsponsor|\b(require|need)\b/ },
    ),
    // Bridgewater's "Are you subject to any conditions, whether or not tied to your current visa status, that would require
    // you to depart the United States for a certain period of time in the future (e.g., J visa foreign residency…)?":
    // never a contract that has you return to an employer.
    R(
      'job.visaConditions',
      /\b(conditions?|requirements?|obligations?|restrictions?)\b.{0,100}\brequir\w* you to (leave|depart|return to)\b.{0,20}\b(country|united (states|kingdom)|usa?|uk|eu)\b|\b(foreign|home( country)?|two year) (residen\w*|physical presence) requirement\b/,
      { kinds: CHOICE.concat(LONG_TEXT) },
    ),
    R(
      'job.sponsorship',
      /sponsor|\bfile an? (\w+ )?petition\b|visa (status|support|required|transfer|requirement)|\bh ?1 ?b\b|immigration (support|sponsorship|assistance)|require (a )?(work )?visa|\b(require|need)\b.{0,30}\b(work )?(authori[sz]ation|permit)\b/,
      {
        // StepStone's "…the Sponsors for Educational Opportunity (SEO) program?" is a programme's name.
        // Bridgewater's "Are you subject to any conditions… that would require you to depart the United States…?" asks of a
        // visa's own terms.
        // Amazon's "Have you held H-1B status, or had an H-1B petition approved…?" asks what you have had, and Duolingo's
        // "What Duolingo sponsored conferences have you attended…?" where you have been.
        not: /adjustments?\b|accommodat|\bvisitor visa\b|\bvisa to (enter|visit|travel)\b|\bsponsors(hip)? for educational\b|^have you (ever )?(held|had)\b|\bsponsored (conferences?|events?)\b|\brequire you to (depart|leave)\b/,
        // "Do you have the right to work in the region? … Sponsorship is not available" and "This position does not
        // support visa sponsorship. Do you currently have the right to work in the UK?" ask for your right to work, and so
        // does Optiver's "…you must have the right to work in the UK for the full duration of the… Internship. Optiver is
        // unable to provide visa sponsorship… Please confirm that you meet this requirement?".
        test: (desc, hit) =>
          !/(^|\b(sponsor\w*|capacity|basis|available|offered|provided|possible) )(do|are) you (currently )?(have|hold|legally|lawfully)? ?(the )?(legal |permanent |full )?(right to work|authori[sz]ed|eligible|permitted|entitled)\b/.test(
            hit,
          ) &&
          !P.MUST_HAVE_RIGHT.test(hit) &&
          // Plural's "Do you have the legal right to complete a paid internship in the US without needing employer
          // sponsorship of a visa?" over "(We are unfortunately unable to offer visa sponsorship…)" asks for the right.
          !P.WITHOUT_SPONSOR.test(U.normalize(JTF.matcher.questionText(desc))),
      },
    ),
    // The same said another way: "Will you need our support to legally work in Canada?".
    R('job.sponsorship', P.NEEDS_SPONSOR),
    R(
      'job.authorized',
      // AWE's box "Yes, I have read and accept the terms and conditions. I confirm I am eligible to work at AWE." agrees to
      // more than your right to work.
      /\b(authori[sz]ed|eligible|entitled|permitted|allowed) to (lawfully |legally )?work|work (authori[sz]ation|permit|eligibility)|employment (authori[sz]ation|eligibility)|eligib(le|ility) (for|to) (employment|work)|authori[sz]ation to work|rights? to (live (and|or) )?work|legal rights? to|legally (work|employed)|\bimmigration status\b/,
      // "Will you in the future require authorization to work in the US?" asks whether you need sponsoring; "Will you
      // rely on a UK Graduate Route visa for your right to work…?" whether you hold a visa.
      {
        not: /\b(require|need)\b.{0,30}\b(work )?(authori[sz]ation|permit)\b|\brely on (a |an |the |any )?(\w+ ){0,3}visa\b|\b(type|kind|basis|form|category|source) of (your )?(right to work|work authori[sz]ation|immigration status)\b|\bdescribe (the |your )right to work\b|\bfile an? (\w+ )?petition\b|\b(which|what) countries\b.{0,30}\b(right|authori[sz]ed|eligible|entitled|permitted) to work\b/,
        test: (desc, hit) =>
          !needsSponsor(desc) &&
          (desc.kind !== 'checkbox' ||
            !/\b(accept|agree to|have read)\b.*\b(terms|polic(y|ies)|notice|conditions)\b/.test(hit)),
      },
    ),
    // Cloudflare's "Are you able to work in our London office 3–5 days a week?" needs both a place you can
    // work in and your willingness to work on site. A named office alone says nothing about work permits.
    // CFC's "I can commit to being based in our London office for the duration of the scheme" too, asked with a Yes and a No.
    R(
      'job.workIn',
      /\b((able|available) to work (full ?time )?(in|at)|can commit to (being based|working|work) (in|at|from)) (our |the )?([a-z]+ ){1,4}office\b/,
      {
        kinds: CHOICE,
        not: /\b(commut\w*|relocat\w*|remotely|legally|shifts?|weekends?|overtime)\b/,
        test: (desc, text) => JTF.geo.placesNamed(text).some((place) => place.type === 'metro'),
      },
    ),
    // "Are you able to work in the UK?" is about permission; "able to work on-site 5 days a week" is not.
    // Nor "…you will be able to work as of 22 February 2027 on a full-time basis…", which asks when you can start.
    R('job.authorized', /\bable to (lawfully |legally )?work\b/, {
      test: (desc) => !needsSponsor(desc),
      not: /\bon ?site\b|in (the |our )?office|\boffices?\b|in person|days (a|per) week|^(?!.*\b(legally|lawfully)\b).*\bhours (a|per) week|\bcommute|\bhybrid\b|\bshifts?\b|weekends?|overtime|consecutive|full ?time for|\bable to work (as of|from|starting|by|on) /,
    }),
    // "Do you hold a valid UK visa?" (never "a visa that allows you to work…", which asks for your right to work).
    // IK Partners' "What type of right to work in the UK do you hold?" [Citizenship/Nationality/… | … Visa | …].
    // Elastic's "In what countries do you have the unrestricted right to work?".
    R(
      'job.workCountries',
      /\b(which|what) countries\b.{0,30}\b(right|authori[sz]ed|eligible|entitled|permitted) to work\b/,
    ),
    R(
      'job.rightType',
      // Mountain Warehouse's "Please describe the Right to Work you hold to work in this country."
      /\b(type|kind|basis|form|category|source) of (your )?(right to work|work authori[sz]ation|immigration status)\b|\bdescribe (the |your )right to work\b/,
      {
        kinds: CHOICE.concat(LONG_TEXT),
      },
    ),
    // Capgemini's "Do you hold dual nationality?", Cambridge Consultants' "…any other (dual) nationality or citizenships?",
    // G-Research's "…please indicate if you hold any additional passports", Jump's "Have you ever held a non-UK passport?".
    R(
      'personal.dualNationality',
      /\b(any |an )?(other|another|second|additional|multiple) passports?\b|\bdual (nationality|nationalities|citizenship)\b|\b(any |an )?(other|another|second|additional|multiple) (\(dual\) |dual )?(nationalit(y|ies)|citizenships?)\b|\bcitizenship (of|for|in) (any )?other countr|\bnon (uk|british|us|american) passport\b|\b(citizen|national)( or (citizen|national))? of (any|another)( other)? countr(y|ies)\b/,
      { kinds: CHOICE.concat(LONG_TEXT), not: SANCTIONED_NATIONS },
    ),
    // Squarepoint's "Do you currently hold a student visa which will allow you to work in the country you are applying
    // for?" [Yes | No | N/A].
    R(
      'job.visa',
      /^(do|are) you (currently )?(hold|have|on|in possession of) an? (valid |current )?(student|tier 4) visa\b/,
      {
        kinds: CHOICE,
      },
    ),
    R(
      'job.visa',
      /^(do|does) you (currently )?(hold|have|possess)( a| an| any)?( valid| current| active)? (\w+ ){0,2}visas?\b|^(will|would|do) you (need to )?rely on (a |an |any )?(\w+ ){0,3}visas?\b/,
      {
        kinds: CHOICE,
        not: /\bsponsor|\bor\b.*\b(citizen|right to work|settled|indefinite|permanent|passport|residen)|\bif (yes|so)\b|\b(type|expir\w*|number)\b|\b(allows?|permits?|entitles?|lets) you to\b|(?<!\bright to )\bwork (in|for)\b/,
      },
    ),
    // Trackr's forms in a text box: "Are you on a Graduate Visa, if yes please state when the visa ends".
    R('job.visa', /^are you (currently )?on an? (\w+ ){0,2}visa\b/, {
      kinds: CHOICE.concat(LONG_TEXT),
      not: /\bsponsor|\bcitizen|\bsettled\b/,
    }),
    // "Are you able to commute into our London office?", "Do you live within commuting distance of our London office?"
    R(
      'location.commute',
      // Winthrop's "This role is fully site based. Are you comfortable with commuting to the specified location?".
      /\b(able|willing|happy|prepared) to commute\b|\bcomfortable (with )?(commuting|(the|this|a) commute)\b|\bcommut\w* distance\b|\bcommutable\b|\b(can|could) you commute\b|\bcommute (in ?to|to) (our|the)\b/,
      { kinds: CHOICE.concat(['text']), not: /relocat/ },
    ),
    // "Are you located in London?", "Are you based in the UK?", "Are you currently living in the UK?"
    // Brex's "This role requires in-office work three days per week… Do you acknowledge and agree to this requirement?"
    // [Yes, I’m currently located here | Yes, I’d relocate… | No, I’m not located nearby]: its answers say where you are.
    R('job.relocate', /\b(office|on ?site|hybrid|in person|located|based)\b/, {
      kinds: CHOICE,
      test: (desc) => {
        const said = (desc.options || []).map((o) => U.normalize(o.text));
        return (
          said.some((t) => /\bi (d|would|will|can) relocate\b/.test(t)) &&
          said.some((t) => /\b(located|based|live|living|reside)\b/.test(t) && !/\brelocat/.test(t))
        );
      },
    }),
    // Fivetran's "Candidates must reside in the Greater New York City, NY area to be considered, do you meet these
    // requirements?", Celonis' "I confirm that I'm based in Madrid and am able to work from the Madrid office 3 days per week".
    R(
      'location.in',
      /\b(must|required to) (reside|live|be (based|located)) (in|within|near)\b.*\bdo you (currently )?(meet|live|reside)\b|^(i confirm (that )?)?i (m|am) (currently )?(based|located|living) (in|within|near)\b/,
      {
        kinds: CHOICE,
        not: /relocat|\bcommut|\bwilling\b/,
        test: (desc, hit) => JTF.geo.placesNamed(hit).length > 0,
      },
    ),
    R(
      'location.in',
      /^(are|is) you (currently |presently |now )?(located|based|living|residing|resident|situated) (in|within|near|around|close to) |^are you (currently |presently )?based out of |^do you (currently |presently )?(live|reside) (in|within|near|close to) /,
      {
        kinds: CHOICE.concat(['text']),
        not: /relocat|commut|willing/,
        test: (desc, hit) => JTF.geo.placesNamed(hit).length > 0,
      },
    ),
    // "Willing to work in London?", "Would you be willing to be based in our London office?", and "…onsite at our
    // Chicago office 5 days a week?" (job.onsite leaves offices somewhere in particular to this).
    // Civic's "This role is based in our Manchester studio, can you confirm you are happy with this and
    // attending the studio regularly?" in a text box, "Employees are required to work in the Chicago office a minimum of 4
    // days per week. Are you able to meet this requirement?", Astranis' "Are you comfortable with working onsite at our San
    // Francisco HQ 5 days a week?". Never with hours to commit to as well.
    R(
      'job.workIn',
      /\bbased (in|at|out of) (our|the) ([a-z]+ ){1,3}(studio|office)\b.*\b(happy|comfortable|ok|okay|fine) with (this|that)\b|\brequired to (work|be) (in|at|from) (our|the) ([a-z]+ ){1,3}(studio|office)\b.*\b(are|will) you (be )?able to\b|\bcomfortable (with )?working (on ?site |in person )?(in|at|from) (our|the) ([a-z]+ ){1,3}(studio|office|hq|headquarters)\b/,
      {
        kinds: CHOICE.concat(LONG_TEXT),
        not: /\bcommut|relocat|\bremote(ly)?\b|\b\d+ (\+ )?hours\b|\bshifts?\b|\bweekends?\b|\bovertime\b/,
        test: (desc, hit) => JTF.geo.placesNamed(hit).some((place) => place.type === 'metro'),
      },
    ),
    R(
      'job.workIn',
      // Armstrong Watson's "This role requires regular attendance at the office location you have applied to. Are you able
      // to meet this requirement from the start date?".
      /^are you able to work at the (designated|specified|listed) office location and follow the required (hybrid |in office |hybrid in office )schedule$|\battendance at the office( location)? (that )?you (have |ve )?(applied|are applying) (to|for)\b.*\bare you able to\b/,
      { kinds: CHOICE },
    ),
    R(
      'job.workIn',
      /\b(willing|happy|open|prepared)( and able)? to (work|working|be based|be located|live|be)\b.*\b(in|at|from|out of|near)\b/,
      {
        kinds: CHOICE.concat(['text']),
        not: /relocat|commut|\bremote(ly)?\b/,
        test: (desc, hit) => JTF.geo.placesNamed(hit).length > 0,
      },
    ),
    R(
      'job.locations',
      // Point72's "We have several offices that are open for US Interns. Please select the office(s) you are interested in
      // being considered for".
      /\blocations? of interest\b|\b(select|choose|indicate|tick|check|mark) (the |which |all )?offices?( s)? (that )?you (are|re|would be|d be) (interested in|open to|willing)\b|\b(first|second|third|fourth|top|1st|2nd|3rd|4th) (choice|preference) (of )?(office|location|city)|\b(first|top) choice (office )?locations?\b|\blocations?\b.*\b(interested|prefer|willing|open to|relocat|consider|like to (work|apply)|want to (work|apply)|wish to (work|apply))|\b(preferred|desired|target|ideal) (\w+ )?(work |office |job |internship |role )?(locations?|offices?|cities)|^preferred (work |office |job )?regions?$|\bopen to considering other locations\b|\boffice(?: ?s)? to relocat\w*|\bwhich (of (our|the|these) )?(other )?(office(?: ?s)?|location(?: ?s)?|cities|ports?|hubs?|sites?)\b|\bwhich\b.{0,30}\b(applying to work (from|at|in)|work (from|out of)|relocat\w* to)\b|\b(which|what) (office |job )?(locations?|cities|city|offices?) are you applying (for|to)\b|\b(office|location|city) preferences?\b|where would you (like|prefer|want) to (work|be based)|\brelocat\w* (where|which (cities|locations|offices))\b|^where\b.*\brelocat/,
      // "…willing to relocate to one of the following locations New York… Please confirm" [Yes / No] is about relocating;
      // Netcraft's "Please confirm the length of role you're looking for and your preferred location" asks more, and CTC's
      // "On a scale from 0 to 100, how strongly do you prefer one location over the other?" for a number.
      {
        not: /^if your (current )?location\b|\brelocation plans?\b|\bon a scale\b|\bhow strongly\b|\b(home|hybrid|remote(ly)?)\b.*\bor\b|\bor\b.*\b(home|hybrid|remote(ly)?)\b|\bonly (be |able to )?consider(ed)? (you |your application )?for one\b|\b(length|duration) of (the )?(role|internship|placement|contract)\b/,
        test: (desc) => !hasYesNoOptions(desc),
      },
    ),
    // Weiss' "Where would you be interested in working long-term?".
    R(
      'job.locations',
      /^where (would|do) you (be |like |want |prefer |hope )(most )?(interested in |to |open to )?(be )?(work(ing)?|based)\b/,
      {
        not: /\b(home|hybrid|remote(ly)?|years?)\b/,
      },
    ),
    // Chicago Trading's "On a scale from 0 to 100, how strongly do you prefer one location over the other?" [0: I am only
    // interested in Chicago | 25: I prefer Chicago, but am willing to work in New York | … ].
    R('job.placeScale', /\bprefer one (location|office|city) (over|to) (the other|another)\b/, {
      kinds: CHOICE,
      test: (desc) => !hasYesNoOptions(desc),
    }),
    // MNI's "Regional Desk Preference" over three desks, "Asia, Europe, & the Americas".
    R(
      'job.deskRegion',
      /^(region(al)?( desk)?|desk( region)?) preferences?\b|^preferred (desk|region(al)? desk|desk region)\b/,
      {
        kinds: CHOICE,
        test: (desc) =>
          !desc.options?.length ||
          desc.options.some((o) => /^(the )?(emea|apac|amer(icas?)?|asia|europe|north america)\b/i.test(o.text)),
      },
    ),
    // Teamtailor's "Locations" [Ashbourne | Birmingham | Derby] boxes in the application: which of the offices.
    R('job.locations', /^locations?$/, { kinds: ['checkboxes'] }),
    // Anthropic's "What is the address from which you plan on working? If you would need to relocate, please type
    // “relocating”." is an address, Reddit's "…tell us a bit more about your location or relocation plans" yours to tell.
    R('job.relocate', /relocat/, {
      not: /^what is the address\b|\brelocation plans?\b|adjustments?\b|accommodat|\boffice(?: ?s)? to relocat|\bwhich (of (our|the|these) )?(other )?(office(?: ?s)?|location(?: ?s)?|cities|ports?)\b/,
      test: (desc) =>
        hasYesNoOptions(desc) ||
        (desc.options || []).every((o) => /^(yes|no)\b/.test(U.normalize(o.text))) ||
        !(
          desc.options &&
          desc.options.length >= 2 &&
          desc.options.filter((o) => JTF.geo.placesNamed(U.normalize(o.text)).length > 0).length >= 2
        ),
    }),
    // Never its number or its points, nor an upload of it.
    R('job.drivingLicence', /\bdriv(ing|er s?|ers) licen[cs]e\b/, {
      kinds: CHOICE.concat(LONG_TEXT),
      not: /\b(number|no|expir\w*|issued?|issuing|categor(y|ies)|class|points|endorsements?|suspended|revoked|disqualified|convict\w*|upload|own a (vehicle|car)|legal name|identification documents?)\b/,
    }),
    // Molson Coors' "Are you of required legal drinking age?": 18 in the UK, 21 in the US (DEFS).
    R('job.over18', /\blegal drinking age\b/, { kinds: CHOICE }),
    R(
      'job.over18',
      /\b(18|eighteen)\b.*\b(years|older|age)\b|\b(18|eighteen) (or|and) (over|above)\b|\bunder (the age of )?(18|eighteen)\b|\b(at least|over|above|older than) (the age of )?(18|eighteen)\b|legal (working )?age|age of majority/,
    ),
    // A list of events where the applicant heard of the job is distinct from events attended.
    R(
      'job.referralEvent',
      /^did you (first )?hear about (us|this (job|role|position)) (from|at) (one|any) of (the following|these) (events|fairs)$/,
      { kinds: CHOICE },
    ),
    R(
      'job.referralSource',
      /how did you (first )?(hear|find|learn|come across|discover|get to know|connect with)|where did you (first )?(hear|find|learn|discover|come across)|where did you (first )?see ((this|the|our|this job) )?(job|role|opportunity|posting|position|advert|vacancy|listing|opening|us advertised)|hear(d)? about (us|this|the)|learn(ed)? about (us|this|the)|source of (application|referral|hire|candidate)|referral source|^((recruitment|application|candidate|hiring|recruiting) )?source$|how were you referred|found (us|this|the job)|\b(become|became) aware of (us|this|the)\b/,
      // Brex's "If you heard about us through a referral, please state the Brex employee's name." is the referrer's.
      { not: /^if you (heard|found|learned)\b.*\breferr(al|ed)\b.*\bname\b/ },
    ),
    R(
      'job.referralEvent',
      /\b(university|campus|careers?|recruitment|graduate) (events?|fairs?|societ(y|ies)|presentations?)\b/,
      // Maven's "Please select which event you attended or select 'N/A' if you did not attend" asks what you went to,
      // which your profile doesn't say.
      { kinds: CHOICE, not: /\battend(ed)?\b|\b(member of|part of|belong to)\b/ },
    ),
    R(
      'job.referred',
      /^(were|have) you (been )?referred\b|^did (someone|somebody|anyone|anybody)( \w+){0,4} refer you\b|^did (a |an |any )?(current |existing )?(\w+ ){0,3}(employee|member of staff|staff member|colleague) refer you\b/,
      { kinds: CHOICE },
    ),
    R(
      'job.referrer',
      /^referred by\b|\bwho referred you\b|^have you been referred by\b|^if you were referred( \w+){0,6} by\b|^were you referred\b.*\bif (yes|so)\b|\breferr(ed|er) (you )?to this (role|job|position|vacancy)\b.*\bif (yes|so)\b.*\bname\b|^did .{0,60}\brefer you\b.*\bif (yes|so)\b.*\bname\b|^if you heard (about|of) .{0,60}\bemployee\b.*\bname\b|\b(name|names|details|team)\b.{0,40}\breferr(er|al)s?\b|\breferr(ed|al)\b.{0,80}\b(name|names)\b|\breferr(er|al) s? (name|full name)\b|\b(name|names) of (the )?(person|people|employee|colleague|team member|individual)s? who referred you\b/,
      { kinds: LONG_TEXT, not: /\bhow did you\b|\bsource\b|\breferred to as\b/ },
    ),
    // The list that follows "How did you first hear about BNY?" (Job Board → "Please select the specific source").
    R(
      'job.referralSource',
      /\b(specific|exact|detailed) source\b|\bsource (details?|name|specifics)\b|\bspecify (the |your )?source\b|\bwhich (job board|job site|jobs? website|social (media|network)( platform| site)?)\b/,
      { kinds: CHOICE },
    ),
    // The Financial Times' "Please select the currency of your salary expectations." [AUD ($) | … | GBP (£) | …].
    R(
      'job.salaryCurrency',
      /\b(salary|pay|paid|compensation|remuneration)\b.*\bcurrency\b|\bcurrency\b.*\b(salary|pay|paid|compensation|remuneration)\b/,
      {
        kinds: CHOICE,
        test: (desc, text) =>
          (desc.options || []).length
            ? looksLikeMoneyUnits(desc.options)
            : !/\bin (the |your )?(local )?currency\b/.test(text),
      },
    ),
    R(
      'job.salary',
      /salary|salari(al|ale|ales|o)\b|\bgehalt|\bpretentions?\b|\bstipendio\b|\bretribuzione\b|compensation|pay (expectation|range|requirement)|desired (pay|rate|wage)|expected (pay|wage|rate|ctc)|\b(current|present|desired) ctc\b|^ctc$|remuneration|\bwage\b|rate expectation|hourly rate|base pay/,
      {
        // The currency and pay-period pickers next to the amount ("salaryCurrency", "Desired Salary Type"), not "What is your
        // base pay expectation? (Please provide in currency where this role is based in…)".
        not: /(?<!\bin (the |your )?(local )?)currenc|\bperiod\b|frequency|\b(salary|pay) (type|basis|unit)\b/,
        // BNY's "Salary Expectation in Local Currency" over a list of currencies: until it is opened, nothing says which.
        test: (desc, text) =>
          !looksLikeMoneyUnits(desc.options) &&
          !(CHOICE.includes(desc.kind) && !(desc.options || []).length && /currenc/.test(text)),
      },
    ),
    R(
      'job.nonCompete',
      /non ?compete|non ?solicit|restrictive (covenant|agreement|clause)|garden leave|\bagreements? with (any )?(prior|previous|former|current|past) employers?\b|\b(may |might |could |that )?restrict (your|my) ability to (work|join)\b|^(do|are|have) you (currently )?(a )?(party|subject|bound)( to| by) (any|an|a) (\w+ ){0,3}(agreements?|covenants?)\b|\b(subject to|party to|bound by|have( any)?)\b.{0,90}\b(agreements?|contractual (obligations?|restrictions?|commitments?))\b.{0,120}\b(restrict|prevent|limit|impact|impede|interfere|hinder|affect)\w*\b.{0,60}\byour?\b/,
      // Solomon Partners' "Are you currently subject to a confidentiality agreement or any other restrictions that would
      // potentially prevent or limit you from performing your duties…?", Norwest's "Are you party to any agreement (e.g.,
      // non-compete or non-solicitation), that restricts your ability…", Axon's "Do you have any contractual obligations,
      // agreements… that would impact, impede or interfere with your ability to join Axon?" too: never a consent.
      // Squarepoint's "…what is the length of your notice period or non compete (weeks and months)?" wants the length.
      {
        not: /\b(length|duration) of (your |the |any )?(current )?notice ?period\b|\bhow long is your (current )?notice\b/,
      },
    ),
    R(
      'job.noticePeriod',
      /notice ?period|notice (required|do you need)|how much notice|weeks notice|kundigungsfrist|\bpreavis\b|\bpreavviso\b/,
    ),
    R(
      'job.otherOffers',
      /\b(other|competing|outstanding|existing|pending) (job |internship |employment )?offers?\b|\boffers? (from|at|with) (other|another|any other) (firms?|compan|employers?|organi)|\boffers? (and|or|&) deadlines?|\bdeadlines? (we|that we) should\b|\bany (other )?(offers|deadlines)\b|\bexploding offer|\b(upcoming|pending|current|any) (offer )?deadlines?\b|\boffer deadlines?\b|\bdecision (deadlines?|timelines?)\b|\brecruiting timelines?\b|\btimelines? (we|that we) should\b|\baccepted an? (\w+ ){0,3}offer\b|^have you (already )?(received|got|been given) (an?|any) offers? for (a|an|any|the|your) ([a-z0-9]+ ){0,3}(internship|placement|role|job|position)\b|\b(holding|hold) any (\w+ )?offers?\b|^do you (currently )?have an? (\w+ )?offer\b|^do you (currently |already )?(have|hold) any ((confirmed|accepted|signed|current|existing|other|internship|placement|graduate|full ?time|part ?time|employment|job|or|and) )+offers?\b|\b(other )?(processes|interviews) (and |or )?(offers|timelines)\b/,
      // Nominal's "Do you have any pending offers or deadlines we should know about? If so, what companies and dates?"
      // in one box takes your answer; a box of its own that starts "If so…" is the follow-up.
      { not: /^if (yes|so)\b|^(which|what) (firm|company)\b/ },
    ),
    // "Have you applied to Marshall Wace before?"; what the log shows was sent there answers it (DEFS).
    R(
      'compliance.previouslyApplied',
      /\b(previously|ever|already) applied\b(?! (?!(to|for|with|at|in|within|on|here|before|previously|and|or|through|via|directly|during|since|over|this|last|if|please|online|again)\b)[a-z])|\bapplied (to|for|with|at)\b.{0,60}\b(before|previously|in the past|last year|this year)\b|\bhave you applied (to|for|with|here|before|previously|and|or|directly)\b|^have you\b.*\b(worked|employed|interned|interviewed)\b.*\bor (ever |previously )*appl(y|ied)\b|\bapplied here (before|previously|in the past)\b|^did you (ever |previously )?apply (to|for|with|here)\b.{0,60}\b(before|previously|in the past|last (year|season|cycle)|this year)\b|\bengaged in the (recruit(ing|ment)|hiring|interview) process\b|\b(have|did) you (ever |previously ){0,2}(been )?interview(ed)? (with|at|for|by)\b(?!.*\b(affiliates?|portfolio|subsidiar\w*|group compan\w*)\b)/,
      // "If yes, when?" after it is its follow-up; "Have you ever applied… before? If yes, please list dates and
      // position." in one box is the question.
      // (Nor "What position have you applied for?", which is this one, "Have you applied to any other employer?", or what
      // is no job: IMC's "Have you applied for or received any fellowships so far?", "Have you ever applied machine learning…?".)
      {
        kinds: CHOICE.concat(LONG_TEXT),
        not: /^if (yes|so)\b|\bwhen and\b|^(which|what) (role|position|job|vacancy|programme|program|internship) (have|did) you\b(?!.*\b(previously|before|in the past)\b)|^(which|what) (\w+ )?(firms?|compan(y|ies)|employers?|banks?|organi[sz]ations?) (have|did) you\b|\b(to|with|at|for|by) (any |an)?(other|different|competing) (\w+ )?(firms?|compan(y|ies)|employers?|banks?|organi[sz]ations?)\b|\bapplied (to|for) (or \w+ )?((an?|any|your|the) )?(\w+ ){0,3}(visas?|settled status|citizenship|scholarships?|fellowships?|bursar(y|ies)|grants?|funding|loans?|licen[cs]es?|patents?|clearance|permits?|ucas)\b(?! \w+ (role|position|job|internship|programme|program)\b)|\bapplied to university\b|\bskills?\b.{0,40}\bapplied\b/,
      },
    ),
    // The same asked without "applied … before": "Have you previously submitted an application to Acme?", "Do you have a
    // previous application with us?", "Are you a returning applicant?", "Are you re-applying?".
    R(
      'compliance.previouslyApplied',
      /^(have|did) you ((ever|previously|already|before) )*(submit|submitted|make|made|send|sent|complete|completed|put in) (an?|any|another) ((previous|prior|earlier|separate) )?(job )?applications? (to|with|at|for|before|here|previously|in the past)\b|^(do|have) you (have |had |got )?(an?|any) (previous|prior|earlier|past) (job )?applications?\b|^are you (an? )?(returning|repeat|previous|former|past) (applicant|candidate)s?\b|^(are|have) you (currently |previously )?re ?appl(ying|ied)\b|^is this (application )?an? re ?application\b/,
      {
        kinds: CHOICE.concat(LONG_TEXT),
        not: /\b(visas?|settled status|citizenship|universit\w*|college|course|degree|ucas|scholarships?|bursar\w*|funding|loan|licen[cs]e)\b|\bto (any )?other\b/,
      },
    ),
    // Its opposite: "Is this your first application to Acme?", "Are you a first-time applicant?" (DEFS turns the answer
    // round). Never "Is this your first application for an internship?", which is not about this employer.
    R(
      'compliance.previouslyApplied',
      /^(is|will|would) (this|it) (be )?(your|the) (very )?first (ever )?(application|time (that )?((you|i) )?((have|ve|are|re) )?appl\w+)\b|^are you a first time applicant\b/,
      { kinds: CHOICE.concat(LONG_TEXT), not: /\bfor (an?|any) (?!.*\b(at|with|to|within)\b)/ },
    ),
    // "Please list any other positions you have applied for at our firm": never the firms you have worked at.
    R(
      'compliance.previouslyApplied',
      /^(please )?(list|state|name|give|specify|provide|detail|tell us|which|what)\b(?=.*\b(roles?|positions?|jobs?|vacanc(y|ies)|programmes?|programs?|internships?|schemes?)\b).{0,40}\b(other|another|previous(ly)?|past|prior|additional)\b.{0,60}\b(you (have |ve )?((previously|already|ever) )?applied|applications? (to|with) (us|our))\b/,
      { kinds: LONG_TEXT, not: /\bother (firms?|compan(y|ies)|employers?|banks?|organi[sz]ations?)\b/ },
    ),
    // "Do you require any reasonable adjustments to participate in the recruitment process?", Lloyds' "For the Job
    // Insight Assessment do you require an industry standard adjustment of 25%?" (extra time).
    R(
      'job.adjustments',
      /\breasonable adjustments?\b|\b(do|will|would) you (require|need)\b.{0,40}\b(adjustments?|(extra|additional) time)\b|^(do|will|would) you (require|need|have) any (special|additional|access) (requirements?|arrangements?|needs)\b|\b(require|need|request)\b.{0,40}\b(adjustments?|accommodations?|support|(special|additional|access) (requirements?|arrangements?|needs|assistance))\b.{0,60}\b(recruitment|application|interview|assessment|selection|hiring)\b|\badjustments? (to|during|in|for) (the |our )?(recruitment|application|interview|assessment|selection)|\b(additional|special|access) (requirements?|needs)\b.{0,80}\b(interview|assessment|recruitment)\b/,
      {
        // A text box asking it as a yes/no question ("Do you require any special requirements if you are invited to
        // attend an interview?" on Phenom) takes the answer too; one asking what they are is left for you.
        kinds: CHOICE.concat(LONG_TEXT),
        test: (desc, text) =>
          CHOICE.includes(desc.kind) ||
          // Thackray Williams' "If you have a disability, a medical condition or individual need that you require any support
          // or adjustments with during the hiring process, please…": nothing needed is an answer to it too (DEFS).
          /^(do|does|will|would|are|is|have|has) (you|there)\b|\b(are|is) there\b|\b(do|will|would) you (require|need)\b|\bif you (have|require|need)\b.*\bplease\b/.test(
            text,
          ),
        not: /essential functions|housing|^if (yes|so)\b|^please (provide|give|tell|state|describe|list)/,
      },
    ),
    // Some companies put the city after "on-site" or in the explanation before the office-days question.
    R(
      'job.workIn',
      /\b(able|available) to work (full time )?on ?site\b|\bon ?site at\b.*\bable to work (\d|two|three|four|five) days (a|per|each) week at (the|our) office( location)?$/,
      {
        kinds: CHOICE,
        not: /\b(commut\w*|relocat\w*|remote\w*|legally|shifts?|nights?|weekends?|overtime|travel|without assistance|\d+ (consecutive )?(weeks?|months?|years?))\b/,
        test: (desc, text) => JTF.geo.placesNamed(text).some((place) => place.type === 'metro'),
      },
    ),
    // "Anchor Days" is a requirement to attend one of the listed offices.
    R('job.workIn', /\bable to commit to working from (one of )?(our|the) offices? on anchor days (each|every) week$/, {
      kinds: CHOICE,
      not: /\b(nights?|weekends?|saturdays?|sundays?|relocat\w*|overtime|travel)\b/,
    }),
    // "Are you willing to work in the office 5 days a week?" (where it is is the AI's to weigh up)
    R(
      'job.onsite',
      /\b(\d(\s*(?:to|-)\s*\d)?|two|three|four|five) (days|times) (a|per|each)? ?(week )?(in (the |our )?office|on ?site|in person)?\b(?<!\b\d days\b)|\b(\d|two|three|four|five) days (a|per|each) week\b|\b(\d|two|three|four|five) days in (the |our )?office\b|\b(in ?office|on ?site) (requirement|schedule|policy|days|expectation)\b|\bgo into (the |our )?office\b|\bfully in ?person\b|\bin (the )?office (full ?time|every day|daily)\b|\b(willing|able|happy|comfortable|open)( and (able|willing))? to (work|be) (on ?site|onsite|in (the |our )?office|in person)\b|\bwork(ing)? on ?site\b|\bhybrid (work(ing)? )?(model|policy|arrangement)\b/,
      // An office somewhere in particular ("at our Jupiter, FL office", "onsite in San Francisco") depends on where
      // you live: left for the AI, which weighs it against your location and relocation answer.
      {
        kinds: CHOICE,
        // …and Optiver's "Are you available to attend all five days of the program in Amsterdam?" about your diary.
        not: /\bcommut|\battend\b.*\b(program(me)?|events?|course|training|insight|assessment|workshops?)\b|\bremote(ly)? only\b|\b(at|in) (our|the) (?!office\b|offices\b)[a-z]+( [a-z]+){0,2} (office|offices|headquarters|hq|campus|location)\b|\bon ?site (in|at) (?!(the|our) office\b)[a-z]/,
      },
    ),
    // Interview slots (see INTERVIEW_SLOTS), never an essay box or a working pattern ("Which days are you available to
    // work?").
    R('job.availability', INTERVIEW_SLOTS, {
      kinds: CHOICE.concat(LONG_TEXT),
      not: /\b(available|availability|dates?|start)\b.{0,20}\b(to|for) (the |this |our )?(work|start|begin|commence|join|intern(ship)?|placement|programme|program|employment|role|position)\b|\bshifts?\b|\bper week\b|\bhours per\b/,
    }),
    // "Approximately when do you expect to begin full time employment?" (Jane Street, of a student).
    R(
      'job.fullTimeStart',
      /\b(?:completed|finished|done) with (?:your )?(?:schooling|studies|degree) and (?:wanting|ready|available) to (?:begin|start) (?:an? )?(ft|full ?time) (position|job|role)\b/,
      { kinds: LONG_TEXT },
    ),
    // Asked on an internship's form of the job after it: Squarepoint's "When will you be available to start a permanent,
    // full-time graduate role?", Anthelion's "If offered a full-time position upon graduation, what is your earliest
    // available start date?", Cloudflare's "If you were to receive a full-time offer, when would you be available to start?",
    // Optiver's "If you were to receive a return offer for a full-time position at Optiver following the program, when…".
    R(
      'job.fullTimeStart',
      /\b(start|begin|commence|join)\w* (in )?(an? )?((permanent|full ?time|graduate) ){1,3}(role|position|job)\b|\b(offered|receive|given|lead(ing|s)? to|result in) (an? )?((return )?offer (for|of) (an? )?)?((permanent|full ?time|graduate) ){1,3}(role|position|job|offer)\b.*\b(start|begin|join)\b/,
      {
        kinds: CHOICE.concat(TEXTISH),
        not: /^(are|will|would|can|could) you (currently |be )?(able|available|free|ready|willing|open) to\b/,
        test: (desc, text) => !hasYesNoOptions(desc) && /\bwhen\b|\bdate\b/.test(text),
      },
    ),
    R(
      'job.fullTimeStart',
      /\b(expect|plan|intend|anticipate|hope|looking|likely) to (begin|start|commence|enter|seek)\b.{0,30}\b(full ?time|permanent|graduate) (employment|work|job|role|position)s?\b|\b(begin|start|commence)\w* (full ?time|permanent) (employment|work)\b/,
      // Optiver's "Are you available to start full-time work at this time? (Based on plans for further study)" wants a Yes or
      // a No, whether or not its list has been read.
      {
        kinds: CHOICE.concat(TEXTISH),
        not: /^are you (currently )?(able|available|free|ready) to (begin|start|commence)\b/,
        test: (desc) => !hasYesNoOptions(desc),
      },
    ),
    // "Do you require a visitor visa to enter the UK for your interviews?": a visit, not work sponsorship.
    R(
      'job.visitorVisa',
      /\bvisitor visa\b|\b(visa|eta|electronic travel authori[sz]ation) to (enter|visit|travel to)\b/,
      { kinds: CHOICE },
    ),
    // Lumsden McCormick's "Position You Are Applying For", Ensis' "Job Applying For", Beltways' "Select the job you want to
    // apply for": the page's own.
    R(
      'job.applyingFor',
      /^(please )?((select|choose|state|enter|specify|indicate|name|which|what|the|your|is|s) ){0,3}(job|position|role|vacancy|post)( title)?( (that|which))? (you (are|re) (applying|interested in)|you (want|wish|would like) to apply|(are|do|would) you (applying|want to apply|wish to apply|like to apply)|(being )?(applying|applied)|have you applied)( (for|to))?( (at|with) .+)?$/,
      { kinds: CHOICE.concat(TEXTISH) },
    ),
    // Menzies' "Which intake would you be looking to join?", Onyx's "Which cohort are you applying for?", Beltways'
    // "INTERNSHIP COHORT": the one your dates allow.
    R(
      'job.intake',
      // And Astranis' "Please confirm the season you are applying for." [Summer 2027].
      /^(please )?((select|choose|indicate|state|confirm|which|what|your|the|is|an?) ){0,4}((preferred|desired|internship|programme|program|training|graduate|start) ){0,2}(intake|cohort|(work|internship|placement) term|season (are )?you (are |re )?(applying|interested))\b(?! availability)/,
      { kinds: CHOICE, not: /\b(did|were|was|previous\w*|graduat(ed|ing) (with|in)|joined|attended)\b/ },
    ),
    // Astranis' "When do you plan on ending your internship?", Ashton Fire's "What dates are you looking to complete your
    // internship?".
    R(
      'job.internshipEnd',
      /\bwhen (do|will|would|can) you (\w+ ){0,2}(to |on )?(end|ending|finish|finishing|complete|completing) (your|the|this) (internship|placement)\b|^(preferred |desired |expected )?(internship|placement) end (date|month)\b/,
    ),
    R(
      'job.internshipDates',
      /^(what|which) dates (are|would|do|will|can) you\b.*\b(internship|placement)\b|^(preferred|desired|proposed|expected) (internship|placement) dates\b/,
      { kinds: LONG_TEXT, not: /\binterview|\bstart\b/ },
    ),
    // Dedalus Labs' "When can you work onsite in San Francisco?".
    R(
      'job.startDate',
      /^when (can|could|would|will) you (be able to )?(start )?work(ing)? (on ?site|in ([a-z]+ )?(the |our |an? )?([a-z]+ )?(office|person))\b/,
      { kinds: TEXTISH },
    ),
    R(
      'job.startDate',
      /\bwhich terms?( s)? are you available to intern\b|when (can|could|would) you (like to |be able to )?(start|begin|join)|when (are|will) you (be )?(able|available) to (start|begin|join)|available (start|to start|to begin|from|since)|\bavailability\b|earliest (possible )?(start|date)|date (you are )?available|(desired|preferred|target|anticipated) start|expected start|join(ing)? date|how soon|start (date|dates) (for|of) (the|this|your) (internship|placement|programme|program|role|position|job)|\bdate (that )?you (could|can|would|will) (start|begin|join)\b|\b(ready|available) for (full ?time )?(employment|work)\b|\beintritt\w*|\bdisponibilit[ea]\b|\bdate de debut\b|\b(will|would|could|can) (you )?be (able|available) to (start|begin|commence|join)\b|\b(what|which) date\b.*\bavailab|\bwhen (are|will|would) you (be )?available\b|\b(best|ideal|preferred|desired|earliest|possible|likely|proposed|target|anticipated) start (date|time)\b|\b(free|ready|able) to (start|begin|commence|join)\b|\bwhen (are|do|would|will) you (aiming|planning|hoping|looking|intending|expecting|want|like) to (start|begin|join)\b|\bable to work (as of|from|starting( on| from)?|by) |\bable to work on (the )?\d/,
      {
        // StepStone's "Please confirm that you understand the following and meet this criteria: … The anticipated start
        // date for this position is August 2027" is an acknowledgement, William Blair's "If yes, please provide full details
        // including function held, firm name, start date and end date." about a job someone else held.
        not: new RegExp(
          `${INTERVIEW_SLOTS.source}|${NON_JOB_DATE.source}|^(please )?confirm (that )?you understand\\b|\\bavailability and or preference for\\b|\\bstart date and end date\\b|\\bfull ?time work at this time\\b`,
        ),
        // Binary Yes/No questions only match when availableAnswer() can actually evaluate a concrete start date
        // (excluding modal full-time conversion questions like Shopify #13).
        test: (desc, text) =>
          !hasYesNoOptions(desc) ||
          (!!availableAnswer('2027-01-01', text) &&
            !/\b(begin|start) working full ?time\b|\bpathway to full ?time\b|\bpermanent employment\b|\bwithin \d+ months\b/.test(
              text,
            )),
      },
    ),
    // "The internship runs from 1 July to 30 September 2027. Can you confirm that you are available…?"
    R(
      'job.startDate',
      new RegExp(`\\bfrom (\\d{1,2}(st|nd|rd|th)? )?(${MONTH_RE})\\b.*\\b(to|until|till|through)\\b.*\\bavailab`),
      { not: new RegExp(`${INTERVIEW_SLOTS.source}|${NON_JOB_DATE.source}`) },
    ),
    // Control Risks' "Are you available for the full duration of the internship programme, from Monday 28 June to Friday 20
    // August 2027?", William Blair's "The internship is a 9 week placement running from 21 June to 20 August 2027. Can you
    // confirm that you are available to work on a full-time basis for the duration of the internship…?", CFC's "Are you
    // able to commit to 9 weeks over June - August 2027?", Oxford Economics' "Will you be available to work full-time from
    // 1 July 2027 to 1 July 2028?": your start date against theirs.
    R(
      'job.startDate',
      /\bavailable (to work )?(on a full ?time basis )?for the (full |whole |entire )?(duration|length|period)\b|\b(able|available) to commit to (the |a )?\d{1,2} (weeks?|months?)\b|\bavailable to work full ?time from\b/,
      { kinds: CHOICE, test: (desc) => !!availableAnswer('2027-01-01', U.normalize(JTF.matcher.questionText(desc))) },
    ),
    // Qube RT's "Internship Start Date (MM/YYYY)": the one you can start on.
    R('job.startDate', /^(preferred |desired )?(internship|placement) start (date|month)\b/),
    // Its "Internship Duration", Squarepoint's "Please indicate your preferred internship duration" [3 months | …], DN
    // Capital's "For how many months could you join?", Cambridge Associates' "Can you commit to a 6 or 12 month
    // internship within your course?".
    R(
      'job.internshipLength',
      /^((please (indicate|select|state) |what (is|s) )?(your |the )?)?(preferred |desired )?(internship|placement) (duration|length)\b|\bpreferred (duration|length) of (your |the )?(internship|placement)\b|^(for )?how many (months|weeks) (could|can|would) you (like to )?(join|intern|work)\b|^can you commit to an? \d+ or \d+ (month|week) (internship|placement)\b/,
    ),
    // Qube RT's "Will you be available for a full-time role immediately post-internship?".
    R(
      'job.afterInternship',
      /\bfull ?time (role|position|job|employment|work)\b.{0,40}\b(post|after|following|at the end of|upon (completing|completion of)) (the |your |this )?(summer )?internship\b/,
      { kinds: CHOICE, not: /\b(interested|consider|convert|conversion|return offer|offered)\b/ },
    ),
    // "I confirm that the listed dates are suitable for me; 14th June – 22nd August": dates to check your start date
    // against (availableAnswer), not an acknowledgement. Without dates it stays one.
    R('job.startDate', /\bdates?\b.*\b(suits?|suitable|convenient|work for (me|you))\b/, {
      kinds: CHOICE,
      not: new RegExp(`${INTERVIEW_SLOTS.source}|${NON_JOB_DATE.source}`),
      test: (desc, text) => DAY_MONTH.test(text) || /\b(19|20)\d{2}\b/.test(text),
    }),
    R(
      'job.internships',
      /^how many (prior |previous )?internships have you (had|completed|done)$|^(please )?(select|enter|state|indicate) the number of internships (that )?you have (had|completed|done)$/,
      {
        kinds: CHOICE.concat(['text', 'number']),
      },
    ),
    R(
      'job.leadership',
      /^have you (ever )?held (or do you currently hold )?(any )?leadership (roles?|positions?)( through employment volunteer work or university organi[sz]ations( such as clubs or societies)?)?$/,
      { kinds: CHOICE },
    ),
    R(
      'job.studentMembership',
      /^(are you (currently )?(a member of|part of|involved (in|with))|do you (currently )?belong to) (any )?((university|college|student) )+(organi[sz]ations?|clubs?|societies|associations?)( (such as|or|and)( (student|university))? (clubs|societies|associations|organi[sz]ations)( (or|and) (clubs|societies))?)*( (if (yes|so) )?(please )?(which|list|name|specify|state)( (them|ones?( s)?|which( ones?)?))?)?$/,
      { kinds: CHOICE.concat(LONG_TEXT) },
    ),
    // Freeform's "Other Student Group(s)" after its own list of them.
    R(
      'job.studentMembership',
      /^(any )?other (student|university|college|campus) (groups?|societ(y|ies)|clubs?|organi[sz]ations?)( s)?( names?)?( (that )?you (belong to|are (in|part of|a member of)))?( if (applicable|any))?$/,
      { kinds: LONG_TEXT },
    ),
    // "How many years have you lived here?" and "…with Python?" cannot use your total years of work.
    R(
      'job.yearsExperience',
      /\b(years?|yrs) (of )?((relevant|professional|total|work|industry|full time) )*experience\b|\bexperience in (years|yrs)\b|^total experience$|^how many years have you (been working|worked) (in total|professionally)$/,
      {
        notAny:
          /\bexperience (in (?!years?\b|total\b|(a |an |the |this )?(related|relevant|similar) (fields?|industry|areas?|sectors?|roles?)\b)|with |using |as |at |working )|\b(do you have|have you had|have you worked) (in (?!total\b)|with |using |as |at |on |working )/,
        not: /^(do|have|are) you (have|possess)\b/,
        test: (desc) => !hasYesNoOptions(desc),
      },
    ),
    R(
      'job.currentCompany',
      /\b(current|present|most recent|latest) (job |role |position )(company|employer|organi[sz]ation)\b|current (company|employer|organi[sz]ation|workplace)|\b(which|what) (company|firm|organi[sz]ation|employer)\b.*\b(do you|you) (currently )?work (for|at)\b|present (company|employer)|most recent (company|employer)|^org$|latest employer|\b(employer|company|organi[sz]ation) (or (employer|company|organi[sz]ation) )?of your (most recent|current|latest)\b|\b(current|present) or ((most |more )?recent|previous|last|former) (employer|company)\b/,
      // Robinhood's "…would anything of concern be reported by your former/current employer?".
      { not: /\breported by\b/ },
    ),
    R('personal.headline', /^headline$|\bprofessional headline\b/, { kinds: LONG_TEXT }),
    R(
      'job.currentTitle',
      /current (job )?(title|position|role|designation|occupation)|present (title|position|role)|most recent (job )?(title|position|role)|\b(title|position) of your (most recent|current|latest)\b|\bwhat is your (current )?(job )?(role|title|position|occupation)( or (role|title|position))?\b|\b(current|present) or ((most |more )?recent|previous|last|former) (job )?(title|role|position)\b/,
      // Pharus' "Most Recent Role Company" asks for the company.
      { not: /\b(role|position|job) (company|employer|organi[sz]ation)\b/ },
    ),

    // Checkout billing-same-as-shipping toggle (evaluated BEFORE consent and optIn).
    R(
      'billing.sameAsShipping',
      /\b(billing|invoice|payment)( address)? (is )?(the )?same as (my |the )?(shipping|delivery|mailing|home|contact)\b|\bsame as (my |the )?(shipping|delivery|mailing)( address)?\b|\buse (my |the )?(shipping|delivery)( address)? (as|for) (my |the )?(billing|invoice)( address)?\b|\b(my )?billing and (shipping|delivery) address(es)? are (the )?same\b|\bbilling same as shipping\b|\bcopy (shipping|delivery) address\b/,
      { kinds: ['checkbox', 'radio', 'select', 'combo', 'combobox'] },
    ),
    R(
      'billing.sameAsShipping',
      /\b(use|enter|bill to|ship to) a different (billing |shipping |delivery )?address\b|\bdifferent (billing|shipping|delivery) address\b|\bbilling address is different\b/,
      { kinds: ['checkbox', 'radio', 'select', 'combo', 'combobox'], inverted: true },
    ),

    // Acknowledgements ("I have read the privacy notice", "Acknowledge/Confirm"), never marketing opt-ins
    // A dropdown or Yes/No question can be an acknowledgement too ("…take a look at our privacy notice and confirm").
    // "I confirm that I will graduate in 2027" is a question about your date, answered from it, and so is "I confirm
    // that the listed dates are suitable for me; 14th June – 22nd August" (your start date).
    // A group of statements to tick ("you consent to our Applicant Privacy Statement" + "…to background checks")
    // too. Never an opt-in, even when only the name says "consent" (Ashby's SMS "communicationConsent").
    R('consent', CONSENT, {
      kinds: ['checkbox', 'checkboxes', 'select', 'combo', 'combobox', 'radio'],
      not: AN_OPT_IN,
      notAny: AN_OPT_IN,
      // "Have you ever breached a confidentiality agreement?" asks what you did, never for your agreement.
      test: (desc, hit) => !/^have you (ever|previously)\b/.test(hit),
      yieldsTo: ['edu.end', 'edu.year', 'job.startDate'],
    }),
    // Squarepoint's "Please specifically be advised that interviews … may be subject to audio or video recording" [Opt in |
    // Opt out], Stripe's "…we use BrightHire to record and transcribe interviews."
    R(
      'consent',
      /\binterviews?\b.{0,120}\b(audio|video|be) (or (audio|video) )?record(ed|ing)\b|\brecord (and transcribe )?(the |your |our |all )?(interviews?|calls?|conversations?)\b/,
      { kinds: ['checkbox', 'checkboxes', 'select', 'combo', 'combobox', 'radio'], not: AN_OPT_IN },
    ),
    // Dedalus' "Please confirm before submitting" ("I chose this role and personally reviewed this application…"), Plural's
    // "Please note that submitting your CV in a format other than a PDF…" with a box to tick.
    R('consent', /^please confirm before (submitting|you submit)\b|^please note that\b/, {
      kinds: ['checkbox', 'checkboxes'],
      not: AN_OPT_IN,
    }),
    // "Ich habe die Datenschutzerklärung gelesen", "J’accepte la politique de confidentialité", "Akkoord met de
    // privacyverklaring?": the statements the rules tick in English, in the languages applications here come in.
    R(
      'consent',
      { test: routineAbroad },
      {
        kinds: ['checkbox', 'checkboxes', 'select', 'combo', 'combobox', 'radio'],
        notAny: AN_OPT_IN,
      },
    ),
    R('address.hometown', /^(your )?home ?town$|\bwhere is your home ?town$/, { kinds: LONG_TEXT }),
    R(
      'email.alternate',
      /^(your )?(alternate|alternative|secondary|additional|backup|second|other) e ?mail( address)?$/,
      {
        kinds: ['text', 'email'],
        notAny:
          /\b(reference|referee|recruiter|manager|supervisor|emergency|friend|colleague|parent|guardian|marketing|newsletter|subscribe)\b/,
      },
    ),
    // Lloyds asks for them in a sentence, over a text area: "Secondary email address It’s important we are able to
    // contact you… so please include a secondary email address (personal…) if you have one.", "…please include a
    // secondary Phone Number if you have one.", plus LBG's "Phone Extension".
    R(
      'contact.other',
      /^(fax|pager|telex)( (number|no))?$|^(phone|telephone|tel|work|office)? ?ext(ension)?( (number|no))?$|^(phone|telephone|tel) (number )?ext(ension)?\b|^((mobile|cell|home) )?(alternate|alternative|secondary|additional|backup|second|other) (e ?mail|email address|phone|phone number|telephone|mobile)( number)?$|^secondary e ?mail address\b|\b(include|provide|add|enter|give us) an? (alternate|alternative|secondary|additional|backup|second) (e ?mail( address)?|phone( number)?|telephone( number)?|mobile( number)?)\b/,
      // Insight Partners' "Alternative Email" over "Please provide an alternative email address": one box for one.
      { kinds: TEXTISH, yieldsTo: ['email.alternate'] },
    ),
    R('exp.supervisor', /^(supervisor|line manager|manager|reporting manager)( s)?( name| full name)?$/, {
      kinds: TEXTISH,
    }),
    // Some forms put the actual question in the help below a two-word heading.
    R('job.employmentObligations', /^employment obligations$/, {
      kinds: LONG_TEXT,
      test: (d) =>
        /^do you have (an? )?notice period (and or|or|and) (an? )?non ?compete( agreement)?$/.test(
          U.normalize(d.signals?.describedby),
        ),
    }),
    R(
      'job.tradingInternship',
      /^do you have (any )?(relevant |prior )?internship experience (at|with) a (prop|proprietary) trading firm$/,
      {
        kinds: CHOICE,
      },
    ),
    R(
      'job.relatedExperience',
      /^have you completed (at least one|an?) internship( apprenticeship)?( or comparable work experience)? in the field you are applying for$/,
      {
        kinds: CHOICE,
      },
    ),
    // Total scores only. A subject test or a maths subscore is a different question.
    R(
      'edu.satScore',
      /^(what (is|was) your |your )?sat (total |composite )?score( out of (1600|2400))?$|^(provide |enter |what (is|was) )?your best (result|score) (on|in) (the )?sat$/,
    ),
    // Lincoln's "Please provide your standardized test score information (ACT and/or SAT).", Stripe's "…we invite you to
    // share your SAT or ACT score if you feel comfortable."
    // Weiss's "Which test scores will you submit?" [SAT | ACT | GRE | GMAT | None | Other], then "Math/Quantitative Reasoning
    // Score", "Reading/Verbal Reasoning Score" and "If you are only able to provide scores from a test not listed above…".
    R(
      'edu.testScores',
      /\bstandardi[sz]ed test scores?\b|\b(sat|act) (and |or |and or )?(sat|act) (test )?scores?\b|\b(provide|submit|report|share)\b.{0,20}\btest scores?\b|\btest scores?\b.{0,20}\b(provide|submit|report|share)\b|\bscores? from an?( \w+)? test\b|^(math\w*|quantitative|reading|verbal|writing)( \w+){0,3} (reasoning|section|ability|sat|act|gre|gmat) score$/,
      {
        kinds: LONG_TEXT.concat(CHOICE, 'number'),
        not: /\b(ielts|toefl|pte|english|language|coding|hackerrank|numerical|(do|did|have|will|can) you (take|taken|have))\b/,
      },
    ),
    // Bridgewater's "Please select one standardized test you have taken and would like to report." [SAT | ACT | GMAT | GRE |
    // None of the above], then "What was your Composite Score?" and "Math/Quant Score" by percentile, or "Did not take any
    // of these tests": a test's own only where the list says so, and never another exam's ("I did not take IELTS").
    R(
      'edu.testScores',
      /\bselect (one |the |a |an |any )?standardi[sz]ed tests? (that )?you( ve| have)? (taken|took|sat)\b/,
      {
        kinds: CHOICE,
        test: (desc) => !(desc.options || []).length || desc.options.some((o) => ADMISSION.test(o.text)),
      },
    ),
    R(
      'edu.testScores',
      /^(what (is|was) )?(your )?((composite|total|overall|math\w*|quant\w*|verbal|reading|writing|critical reasoning)( |$)){1,4}scores?$/,
      {
        kinds: CHOICE,
        test: (desc) =>
          (desc.options || []).some((o) =>
            /\b(did not|didn t|have not|haven t|never) (take|taken|took|sit|sat) (any |one |either )?(of )?(these |the above |a |an |the )?(standardi[sz]ed )?(tests?|exams?|sat|act|gre)\b/.test(
              U.normalize(o.text),
            ),
          ),
      },
    ),
    R(
      'edu.actScore',
      /^(what (is|was) your |your )?act (total |composite )?score( out of 36)?$|^(provide |enter |what (is|was) )?your best (result|score) (on|in) (the )?act$/,
    ),
    R(
      'edu.furtherEducation',
      /^are you considering or committed to pursuing further education immediately after completing your current (academic )?studies$/,
      { kinds: CHOICE },
    ),
    R(
      'edu.studyRegion',
      // Optiver's "Where are you currently studying? Please select a region below.", Atlas SP's "Please select the region your
      // college / university is located in.".
      // "Select your university region" too.
      /^(please confirm the |which |what )?region (are )?you (are )?(currently )?(situated|living|based) and studying in$|^where are you (currently )?studying\b.*\bregion\b|^((please )?(select|choose|confirm|indicate) )?(the |which |what |in which |in what )?region (is )?(that )?(your|the) (\w+ ){0,3}(college|university|school|institution)( (university|college|school))?( is)?( (located|based|situated))?( in)?$|^((please )?(select|choose|confirm|indicate) )?(the |your )?(region (of|for) (your |the )?(college|university|school|institution)|(college|university|school|institution)( s)? region)$/,
      { kinds: CHOICE },
    ),
    R('edu.degree', /^degree or certification earned$/, { kinds: LONG_TEXT }),
    R(
      'edu.enrolled',
      /^are you (currently )?enrol+ed in an (accredited )?undergraduate or graduate (degree )?program(me)?$/,
      { kinds: CHOICE },
    ),
    R(
      'edu.enrolmentSummary',
      /^are you (currently )?enrol+ed in an (accredited )?undergraduate or graduate (degree )?program(me)? what (s|is) the name of (the|your) school (or )?program(me)? what is your expected graduation month and year( for your current degree program(me)?)?$/,
      { kinds: LONG_TEXT },
    ),
    // …and "Will you be returning to university after the internship?" in whatever words.
    R(
      'edu.returnToStudy',
      /\b(return(ing)?|go(ing)? back) to (\w+ ){0,3}(school|university|college|study(ing)?|studies|education|degree|course)\b( \w+){0,4} (after|following|at the end of|upon|once|when) (\w+ ){0,4}(internship|placement)( \w+){0,3}$|^(after|following|upon|at the end of) (\w+ ){0,4}(internship|placement)( \w+){0,3} (will|do) you (\w+ ){0,3}(return|go(ing)? back) to (\w+ ){0,3}(school|university|college|study|studies|education|degree|course)\b( \w+){0,3}$|^(will you remain enrol+ed in your (academic )?program(me)? for the (full )?duration of (the |this )?internship( or co op)?|will you (be returning|return) to (school|university|college) at the end of (the |this )?internship( to continue academic studies for at least one quarter semester)?|are you (currently )?enrol+ed in a university or program(me)? and will return to the program(me)? upon completion of (the |this )?internship)$/,
      { kinds: CHOICE },
    ),
    R(
      'edu.minor',
      /^(school |college |university )?minor( subject| field| area| concentration)?( of study)?$|^(your )?minor (subject|field|area)\b/,
    ),
    // Opt-ins ("Yes, Arma Partners can add me to the talent pool…", "Would you like to receive job alerts from us?",
    // "Sms Consent", "Do you agree to be contacted via WhatsApp?", Ashby SMS/WhatsApp radios): recognised, and left for you.
    R('optIn', OPT_IN, {
      kinds: ['checkbox', 'checkboxes', 'select', 'combo', 'combobox', 'radio'],
      test: (desc, text) =>
        /^(please )?(job alerts?$|join (our |the |a )?talent (pool|community|network)\b|(keep me (updated|informed|up to date)|notify me|send me|e ?mail me)\b)/.test(
          text,
        ) ||
        /\b(agree|consent|allow(ing)?|permit|can|may|happy|receive|opt in|future consideration|be contacted for|be included in|sign (me )?up|subscribe|add me|contact(ed)? me|retain|like to (be|join|hear)|be(ing)? considered)\b/.test(
          text,
        ) ||
        (desc.options || []).some((o) =>
          /\b(consent|agree|opt in|receive|receiving)\b.*\b(sms|text message|whats ?app|marketing|emails?|updates|offers|news)\b/i.test(
            (o && o.text) || '',
          ),
        ),
    }),
    // The offers no such word gives away: "May we keep your application on file?", "Text me about my application",
    // "Get notified about similar jobs", "Ich möchte über ähnliche Stellen informiert werden".
    R('optIn', { test: offers }, { kinds: ['checkbox', 'checkboxes', 'select', 'combo', 'combobox', 'radio'] }),
    // Markel's required "Permission" [Yes, I give permission | No, I do not give permission], under a notice that covers
    // "similar opportunities" and "trusted recruitment partners": what for is yours to read.
    R('optIn', /^permission$/, { kinds: CHOICE }),
    // Softwire's "Applying to multiple positions… Please only select roles which you have a genuine interest in", over
    // its other vacancies: which else you want is yours to say.
    R(
      'optIn',
      /^applying (to|for) (multiple|several|other) (positions|roles|jobs|vacancies)\b|\bonly select (the )?(positions|roles|jobs|vacancies) (which |that )?you (have|are)\b/,
      { kinds: CHOICE },
    ),
    // Bare retail/Shopify/checkout marketing & wallet opt-ins without the word "agree" ("Email me with news and
    // offers", "Text me with news and offers", "Save my info for faster checkout", "Remember me", "Newsletter",
    // Mailchimp's inverted "I don't want to receive emails about...").
    R(
      'optIn',
      /\b(e ?mail|text|sms|whats ?app|notify|contact|send) me (with|about|exclusive)? ?(news|offers|updates|deals|promotions|discounts|special offers)\b|\b(keep me (up to date|updated|informed)|sign me up|subscribe)\b.{0,40}\b(newsletter|offers|deals|news|updates|promotions|marketing|events|new products)\b|\b(don t|do not) want to receive (e ?mails?|messages?|marketing|offers|updates|news)\b|^newsletter$|\bsubscribe to (our |the )?newsletter\b|\bcan we stay in touch\b|\bsave (my|this) (info|information|card|details|payment) (for|to|next time)\b|^remember me$|\bcreate an account( for faster checkout| with this information)?$/,
      { kinds: ['checkbox', 'select', 'combo', 'combobox', 'radio'] },
    ),
    // "I'm not a robot" as a plain <input type="checkbox">. A CAPTCHA widget's own box (role="checkbox" inside
    // reCAPTCHA's frame) is never one: those are left for you.
    R(
      'human',
      /\b(i m |i am )?not a (ro ?bot|bot)\b|\bi am (a )?human\b|\b(confirm|verify|prove) (that )?(you are|you re|i am|i m) (a )?human\b|\bhuman verification\b/,
      { kinds: ['checkbox'], test: (desc) => desc.inputType === 'checkbox' },
    ),

    // Conflicts of interest: government officials / PEPs (you, your family), relatives here, worked here before.
    // EEO notices ("Government officials engaged in enforcing laws…") are not questions.
    R(
      'compliance.government',
      /\bgovernment (official|employee|position|role|connection|body|agency|department|entity|minister)s?\b|\bgovernment (or regulatory )?authorit(y|ies)\b|\bpublic (official|office|servant)s?\b|\bpolitically exposed|\bpeps?\b|\bstate ?owned (entit|enterprise|compan|business)|\bforeign (government )?official|\bcivil servant|\binvolved (in|with) (the )?(government|politics)\b|\b(public|political|government) (office|position|appointment)s?\b|\bpublic (function|trust|role|post)s?\b|\bprominent public\b|\bsenior political figure|\b(position|function|role)s? in (any |a |the )?(foreign )?government\b|\bfamily member of (someone|anyone|a person|somebody) (holding|who holds) such an? (position|function|role)\b/,
      {
        kinds: CHOICE.concat(LONG_TEXT),
        not: /\bengaged in enforcing\b|\benforcing (the )?laws?\b|\bequal (employment|opportunity)\b|\bfederal contractor|\bgovernment (contracts?|contractors?|funding|grants?)\b|\bvisa\b|\bsponsor/,
      },
    ),
    // Graham Capital's "Do you have an immediate family member or domestic partner employed by Ernst & Young, that… engages in
    // business activities with Graham?", D.A. Davidson's "Please list all employees of D.A. Davidson Companies with whom you
    // are acquainted, and indicate whether you are related", William Blair's "Please indicate if you have networked with
    // anyone at William Blair.", Bridgewater's "Are you, a relative, partner, or member of your household: (a) currently
    // employed by… an: asset management firm…?": what Settings doesn't say, and nobody can guess.
    R(
      'compliance.acquaintances',
      /\b(relatives?|members? of your household)\b.*\bemployed by\b.*\b(asset management|broker or dealer|institutional investors?)\b|\bnetworked with (any|some) ?(one|body)\b|^(please )?((give|list|provide|enter|state|the) )*names? of (any |all |your )?(friends?|relatives?|family members?)\b|\b(family members?|relatives?|spouse|domestic partner)\b.*\b(ernst|ey|deloitte|pwc|pricewaterhouse\w*|kpmg|auditors?)\b|\b(employees?|staff|colleagues?|people|persons?|anyone|anybody)\b.{0,60}\b(whom )?you (are|re) (\w+ )?acquainted\b|\bacquainted with (any|an?) (current |former )?(employees?|staff|members? of staff)\b/,
      { kinds: CHOICE.concat(LONG_TEXT), not: /^if (yes|so)\b|refer|emergency/ },
    ),
    // Not about the company's auditors ("…employed by Ernst & Young, that engages in audit work?"). Point72's "Do you know any
    // current or former employee or consultant of Point72…?" too: whom you know, never your having worked there. "Do you have
    // any relatives at Acme?" too, never "Do you have any family in the UK?".
    R(
      'compliance.relatives',
      /\b(related to|relatives?|family members?|immediate family|spouse|domestic partner|close (personal )?relationship)\b.*\b(work|works|working|worked|employ|employed|employee|employees|staff)\b|\b(know|related to) any ?(one|body) (who )?(currently )?(works?|working|employed|at)\b|\b(personal|family|romantic|intimate|close) relationships? with\b.*\b(employees?|employed|staff|work\w*|current|affiliates?|subsidiar\w*|colleagues?)\b|\b(employees?|staff)\b.*\b(with whom )?you have (a |an |any )?(personal|family|romantic|close) relationship\b|\b(connected|connections?) (to|with) (any )?(current |existing )?(employees?|staff)\b|^(do|did) you (personally )?know (any|a|an) (current|former|existing|present)\b.{0,40}\b(employees?|consultants?|staff|colleagues?|members? of staff)\b|^(do|did) you (personally )?know (any|some)( ?(one|body))? of (our|the) (\w+ )?(employees?|staff|people|team)\b|^do you have (a |any )?(close )?(friends?|relatives?|family( members?)?)( (or|and) (friends?|relatives?|family( members?)?))? (at|here(?! in)|within (?!the (uk|us|eu|united|country)\b)|(who |that )?(is |are )?(currently )?(work(s|ing)?|employed))\b/,
      {
        kinds: CHOICE.concat(LONG_TEXT),
        // Bridgewater's "Are you, a relative, partner, or member of your household: (a) currently employed by, having prior
        // employment history with… an: asset management firm… broker or dealer… or (b) a senior political leader…?" is more
        // than relatives at the employer.
        not: /\bprior employment history\b|\bbroker or dealer\b|government|public official|politically|referr|refer you|emergency|\b(ernst|ey|deloitte|pwc|pricewaterhouse\w*|kpmg|auditors?|audit)\b/,
      },
    ),
    // SpaceX's "SpaceX & SpaceXAI Employment History" [I have never worked for SpaceX… | I am a former … employee…].
    R('compliance.previouslyEmployed', /\bemployment history\b/, {
      kinds: CHOICE,
      test: (desc) =>
        (desc.options || []).some((o) =>
          /\b(never|formerly) worked\b|\b(former|current) \w* ?employee\b/i.test(o.text),
        ),
    }),
    // What only someone who has worked there can say yes to (Lloyds): "Are you re-joining LBG after arranging a career
    // break?", "Have you been made redundant by Lloyds Banking Group within the past two years…?", "Have you previously
    // taken part in a Lloyds Banking Group Next Gen Talent Programme within the last 12 months?". Never having worked
    // there answers them No; having worked there says nothing (DEFS). Not a redundancy or a programme anywhere else.
    R(
      'compliance.previouslyEmployed',
      /^are you re ?joining\b|\bmade redundant by (?!(an?|any|another|other|your|previous|former|current|the)\b)|^have you (previously|ever|already) (taken part|participated) in (a|an|one of our|our)\b.{0,80}\b(programmes?|programs?|internships?|placements?|schemes?)\b/,
      {
        kinds: CHOICE,
        // The FT's "…taken part in an FT Early careers programme? e.g. FT Talent Challenge, FT News School, work
        // experience etc." is open to students who never worked there.
        not: /\b(another|other|any other) (\w+ )?(employers?|compan(y|ies)|organi[sz]ations?|firms?|banks?)\b|\bsimilar\b|\belsewhere\b|\bearly careers?\b|\binsight\b|\boutreach\b|\bchallenge\b/,
      },
    ),
    R(
      'compliance.previouslyEmployed',
      /^have you ((previously|ever|already) )*worked here\b|^are you (an? )?(current or former|former|ex|previous|past) (?!(government|civil|public|federal|state|military|regulat\w*|agency|big|bank|fund|auditor)\b)(\w+ ){1,3}(employee|staff member|intern|contractor|worker|colleague)$|^have you worked for (?!(an?|any|another|other|more|less|over|under|at least|the|years?|\d|clients?|charit|startups?|start ups?)\b)[a-z][a-z ]{1,30}$|^(do|are) you (currently |presently )?(directly )?(work|working|employed) (for|by|at|with) (us|our (company|firm|group|organi[sz]ation|business))\b|^are you (a |an )?(current|existing|internal) (\w+ ){0,4}(employee|applicant|candidate|colleague|staff member)$|^(do|are) you (currently |presently )?(directly )?(work|working|employed) (for|by|at|with) (?!(an?|any|another|other|the moment|present|home|this time)\b)[a-z][a-z ]{1,40}$|\b(i am a |are you a )?(current|previous|former|past|ex) (employee|staff member|intern|contractor|worker) (of|at|with|for)\b|\b(previously|ever|before) (completed|done|undertaken|had) (an? )?(internship|placement|work placement|work experience)\b.*\b(at|with|for)\b|\b(previously|ever|formerly|before|in the past) (been )?(worked|employed|work|been employed|interned|an? (employee|intern|contractor|staff member|worker))\b.*\b(for|at|by|with|of)\b|\b(current or former|former|ex) (employee|staff member|intern)\b|\bhave you (ever )?worked (for|at|with) (us|our)\b|\bworked (for|at) [a-z ]+ (before|previously|in the past)\b|\bbeen employed (by|at|with) [a-z ]+ (before|previously|in the past)\b/,
      {
        kinds: CHOICE.concat(LONG_TEXT),
        // Capital One's "If you … have previously worked, at Capital One…, please provide your Employee ID" wants the ID.
        not: /\bapplied\b|\binterview|^if you\b.*\bemployee (id|number)\b|\bwhat was your\b|\brelated|famil|relative|\bdo you (personally )?know\b|\bin (finance|banking|consulting|the industry|a similar)|\b(ernst|ey|deloitte|pwc|pricewaterhouse\w*|kpmg|auditors?|audit)\b/,
      },
    ),
    // "Have you ever been convicted of a criminal offence?", "Do you have any unspent convictions?". Never a check you'd
    // agree to or undergo.
    R(
      'compliance.criminal',
      /\b(convicted|convictions?|criminal (record|offen[cs]es?|history|charges?|proceedings?|cases?)|unspent|(pleaded|pled) (guilty|no contest)|nolo contendere|felon(y|ies)|misdemeanou?rs?)\b/,
      {
        kinds: CHOICE,
        // N26's "Are you able to provide professional references and criminal record checks?" asks what you can get.
        not: /\b(consent|willing|agree|authori[sz]e|undergo|happy to|prepared to|able to (pass|provide)|background (check|screen)\w*|dbs check)\b/,
      },
    ),
    // Solomon Partners' "Are you aware of any convictions or charges that may surface during the background check?".
    R('compliance.criminal', /\baware of any (criminal )?(convictions?|charges)\b/, { kinds: CHOICE }),
    // "…any administrative or regulatory charges pending against you; been fined, or had a license revoked…", "Have you
    // ever been suspended or barred … by the Public Company Accounting Oversight Board?"
    // HNI's "Prior HNI Experience?" [No | I am a Current Member/Employee | Yes - previously a Temp or a Contractor | …]: at
    // that company, which its answers say.
    R('compliance.previouslyEmployed', /^(any )?(prior|previous) [a-z]+ experience$/, {
      kinds: CHOICE,
      test: (desc) =>
        (desc.options || []).some((o) =>
          /\b(current|former|previously|ex)\b.*\b(employee|temp|contractor)\b/i.test(o.text),
        ),
    }),
    R(
      'compliance.regulatory',
      /\b(regulatory|disciplinary|administrative|enforcement) (actions?|charges?|proceedings?|investigations?|sanctions?|history|matters?|complaints?|orders?|measures?)\b|\b(suspended|barred|expelled|censured|debarred|disqualified|struck off)\b.*\b(regulat\w*|oversight|authorit(y|ies)|exchanges?|finra|sec|fca|pra|pcaob|nfa|cftc|licen[cs]es?|registrations?|membership|professional body|association|issuer|entity)\b|\blicen[cs]es?\b.{0,40}\b(revoked|suspended|denied|withdrawn)\b|\b(revoked|suspended|denied|withdrawn|refused)\b.{0,40}\blicen[cs]es?\b|\bsubject to (an? |any )?(order|judge?ment|decree|sanction)s?\b.*\b(banking|securities|investment|financial|insurance|commodit\w*)\b|\bfined\b.*\b(regulat\w*|authorit\w*|exchange|finra|fca)\b/,
      { kinds: CHOICE, not: /\b(willing|happy to|prepared to|able to|consent|agree)\b|\bdriv(ing|er s?)\b/ },
    ),

    // Voluntary self-identification
    // Sexual orientation, gender identity vs sex at birth, LGBTQ+, religion, neurodiversity.
    R('eeo.sexualOrientation', /\bsexual orientation\b|\bsexuality\b|\borientation\b/, { kinds: CHOICE }),
    // mthree's "What is the gender you were assigned at birth?" [Male | Female], William Blair's "Sex Assigned at Birth":
    // the sex itself, never whether your gender is still the same.
    R(
      'eeo.gender',
      /^((what|which) )?((is|was) )?(your |the )?(legal |biological )?(sex|gender)( identity)?( (that )?(you were|were you|was))? (originally )?(registered|assigned|recorded) at birth\b/,
      {
        kinds: CHOICE,
        test: (desc) => !(desc.options || []).some((o) => /^(yes|no)$/.test(JTF.matcher.canonicalOf(o.text) || '')),
      },
    ),
    R(
      'eeo.genderIdentitySame',
      /\b(same as|match(es)?|differ\w* from)\b.*\b(sex|gender)\b.*\b(registered|assigned|recorded) at birth\b|\b(registered|assigned) at birth\b|\bidentify as trans(gender)?\b|\bare you trans(gender)?\b|\btrans (history|experience)\b/,
      { kinds: CHOICE },
    ),
    R('eeo.lgbt', /\blgbt|\blgbq|\bidentify as (part of the )?(queer|lgb)/, { kinds: CHOICE }),
    R(
      'eeo.maritalStatus',
      /\bmarital (or civil partnership )?status\b|\bcivil partnership status\b|^relationship status$/,
      {
        kinds: CHOICE,
      },
    ),
    // Northern Ireland's equality monitoring ("…we are legally obliged to gather community data and gender…").
    R('eeo.community', /\bcommunity background\b|\b(roman catholic|protestant) community\b/, { kinds: CHOICE }),
    R('eeo.religion', /\breligio|\bfaith\b|\bbelief\b/, { kinds: CHOICE }),
    R(
      'eeo.neurodivergent',
      /\bneuro ?(divergen|diverse|diversity|atypical)|\bneurodivergent\b|\bdyslexi|\badhd\b|\bautis|\bdyspraxi/,
      // "Do you have a disability or long-term health condition including … neurodiversity?" is the disability one.
      { kinds: CHOICE, not: /\bdisabilit|long ?term (health )?condition|\bimpairment/ },
    ),
    R('eeo.hispanic', /hispanic|latin[oax]\b/, { kinds: CHOICE }),
    // Insight Partners' "Ethnicity" [Not Specified | Hispanic or Latino | Not Hispanic or Latino | Prefer not to answer].
    R('eeo.hispanic', /\bethnic/, {
      kinds: CHOICE,
      test: (desc) => {
        const said = (desc.options || []).map((o) => U.normalize(o.text)).filter((t) => !JTF.matcher.isPlaceholder(t));
        const about = said.filter((t) => /\b(hispanic|latin[oax])\b/.test(t));
        return (
          about.length >= 2 &&
          said.every(
            (t) =>
              about.includes(t) ||
              /\b(not|wish|want|prefer|choose) (not )?(to )?(specified|say|answer|disclose)\b|\bdecline\b/.test(t),
          ) &&
          about.some((t) => /^(not|non)\b/.test(t))
        );
      },
    }),
    R('eeo.race', /\brace\b|ethnic/, { kinds: CHOICE }),
    // IK Partners' "How would you describe your ethnic origin?" in a text box: your answer, as you gave it.
    R('eeo.race', /\bethnic(ity| origin| background| group)\b/, {
      kinds: LONG_TEXT,
      test: (desc, text) => /^(how would you describe|what is|please (state|describe|tell us))\b|^ethnic/.test(text),
    }),
    // Not a date a veteran gives (Oracle's "Veteran First Civilian Start Date" in Day / Month / Year lists, where "No"
    // would pick November).
    R('eeo.veteran', /veteran|military (service|status)|armed forces|served in the/, {
      kinds: CHOICE,
      not: /\bdates?\b|\bwhen\b/,
    }),
    R('eeo.disability', /disabilit|disabled|handicap|impairment/, { kinds: CHOICE, not: /adjustments?\b|accommodat/ }),
    // "Would you consider yourself having any type of impairment? If yes, please describe." in a text box: Yes or No
    // (what it is, you describe).
    R('eeo.disability', /disabilit|disabled|impairment/, {
      kinds: LONG_TEXT,
      not: /adjustments?\b|accommodat/,
      test: (desc, text) => /^(do|would|are|have|is)\b/.test(text),
    }),
    // (French "Quel genre de poste recherchez-vous ?" is "what kind of".)
    R('eeo.gender', /\bgender\b|\bsex\b|geschlecht|\bgenre\b(?! (de|d|of)\b)|\bsexo\b/, {
      not: /orientation|transgender|same as|(registered|assigned) at birth|\bpronouns?\b/,
    }),
    // UK social-mobility monitoring
    // "Were you eligible for free school meals?", "…receive FSM", pupil premium, the US free or reduced-price lunch.
    R(
      'eeo.freeSchoolMeals',
      /free school (meals?|lunch(es)?)|\bfsm\b|pupil premium|free (or|and|\/) reduced( price| cost)? (school )?(lunch|meals?)|reduced (price )?(school )?lunch/,
      { kinds: CHOICE },
    ),
    R(
      'eeo.incomeSupport',
      /\bincome support\b|\bmeans tested (benefits?|support)\b|\b(household|family|parents?) (received?|claimed?|on) (state )?benefits\b/,
      { kinds: CHOICE },
    ),
    R('eeo.postcodeAt14', /\bpost ?code\b.*\b(14|fourteen)\b|\b(14|fourteen)\b.*\bpost ?code\b/, { kinds: TEXTISH }),
    R(
      'eeo.careLeaver',
      /\bcare leaver\b|\bin the care of (a |the )?(local authority|council|social services|state)\b|\b(been|grew up|lived|were you|spent time|time) in (local authority |foster |residential |social )?care\b|\blooked after (child|young person|by (a|the) local authority)|\bfoster(ed)? care\b|\blocal authority care\b|\bin the care system\b/,
      { kinds: CHOICE },
    ),
    R(
      'eeo.carer',
      /\b(young |unpaid |primary |family )?carer\b|\bcaring responsibilit|\bcare for (a|an|someone) (family member|relative|friend|disabled|ill|elderly)|\blook after (a|an|someone) (family member|relative|disabled|ill|elderly)/,
      { kinds: CHOICE },
    ),
    // Accenture's "Do you have any special circumstances you would like us to consider in your application?": your
    // caring, care and refugee answers (before each of them, whose words its options use).
    R('eeo.circumstances', /\b(special|mitigating|extenuating|personal) circumstances\b/, { kinds: CHOICE }),
    // A refugee diversity question, never the refugee / asylee lines of a work-authorisation list.
    R(
      'eeo.refugee',
      /\b(are|were) you (a |an )?(refugee|asylum seeker)|\brefugee (or|and|\/) asylum|\basylum seeker\b|\brefugee (status|background|experience)\b|\bcame to the uk as a refugee\b/,
      {
        kinds: CHOICE,
        not: /\bu ?s ?c\b|\b115[78]\b|\basylee\b|work authori|employment eligib|eligib\w* to work|lawful(ly)? permanent|green card|export|\bvisa\b|citizen/,
      },
    ),
    R(
      'eeo.bursary',
      /\bbursar(y|ies)\b|\bmaintenance (grant|loan)s?\b|\bmeans ?tested (grant|support|bursary|funding|financial)|\bfinancial (support|aid) (from|at) (your )?universit/,
      { kinds: CHOICE, not: /independent|fee paying|private school|school type|type of school|\bschool you\b/ },
    ),
    R(
      'eeo.schoolType',
      /\b(type|kind) of school\b|\bschool type\b|\bschool did you (mainly )?attend\b|\bstate (school|run|funded)\b.*\b(independent|private|fee)|\bfee paying\b/,
      { kinds: CHOICE },
    ),
    R(
      'eeo.parentsDegree',
      /\bparents?\b.*\b(universit|degree|higher education|college|qualification)|\bguardians?\b.*\b(universit|degree|higher education|qualification)|\bfirst (person |member |one )?(in|of) (your|my) (immediate )?family\b.*\b(universit|college|higher education|degree)|\b(universit|college|higher education)\w*\b.*\bfirst (person |member |one )?(in|of) (your|my) (immediate )?family\b|\bfirst generation (student|university|college)|\b(qualifications?|degree|universit\w*|education)\b.*\b(parents?|guardians?)\b/,
      { kinds: CHOICE },
    ),
    R(
      'eeo.parentOccupation',
      /\b(main|highest) (household )?(income )?earner\b|\bhousehold earner\b|\boccupation of your (main )?(parent|household)|\bparents?\b.*\b(occupation|job)\b|\b(aged?|when you were) (about )?14\b/,
      { kinds: CHOICE },
    ),
    R('eeo.socioEconomic', /\bsocio ?economic\b|\bsocial (class|background)\b|\bworking class\b/, { kinds: CHOICE }),
    R(
      'eeo.organisations',
      /\b(participated|taken part|took part|been (involved|a member|part)|member of|involved (in|with)|affiliated)\b.*\b(following|these|any of the)\b.*\b(organi[sz]ations?|associations?|networks?)\b|\b(which|any) of (the following|these) (organi[sz]ations?|associations?|networks?)\b.*\b(participated|taken part|took part|involved|member|affiliated)\b/,
      { kinds: CHOICE },
    ),
    R('pronouns', /\bpronouns?\b/), // not "how your name is pronounced"
    R(
      'dob',
      /birth ?(date|day)|date of birth|\bdob\b|\bbday\b|birthday|geburtsdatum|fecha de nacimiento|date de naissance|data di nascita/,
      {
        not: /place|city|country|town|delivery|ship|appointment|event|reservation|check ?in|check ?out|departure|return|expir|valid thru/,
      },
    ),
    // Vitesse's "The age group for this programme is aimed at age 13-16 year olds - please confirm you are in this age
    // range…": No for anyone outside it.
    R(
      'age',
      /\b(?:age[sd]?|between)(?: (?:of|between|from|the ages of))* \d{1,2} (?:to |and )?\d{1,2}\b.{0,60}\b(?:confirm|are) (?:that )?you\b/,
      {
        kinds: CHOICE,
        test: (desc) => hasYesNoOptions(desc),
      },
    ),
    R(
      'age',
      /^(your |current )?age\b(?! of)|\bwhat is your (current )?age\b|\bhow old are you\b|\bage (range|group|bracket|band|category)\b/,
      {
        not: /\b(18|eighteen|16|21)\b|\bover\b|at least|older|minimum|legal/,
      },
    ),

    // Links (before names and websites)
    R('links.linkedin', /linked ?in/),
    R('links.github', /git ?hub/),
    R('links.twitter', /twitter|\bx com\b|\bx (handle|profile|username|url|link)\b|^x$/, {
      test: (desc, hit) =>
        hit !== 'x' ||
        desc.kind === 'url' ||
        /\b(x (profile|handle|account|url|link)|twitter|social|links?|handle)\b|@[a-z0-9_]|x\.com|https?:\/\//i.test(
          [
            desc.signals && desc.signals.describedby,
            desc.signals && desc.signals.section,
            desc.signals && desc.signals.placeholder,
            desc.signals && desc.signals.name,
            desc.signals && desc.signals.id,
            desc.signals && desc.signals.ancestors,
          ]
            .filter(Boolean)
            .join(' '),
        ),
    }),
    R('links.portfolio', /portfolio|dribbble|behance|work samples?/, {
      not: /portfolio (compan|firms?|businesses|manag|construct|optimi|investment)/,
    }),
    R(
      'links.website',
      /web ?site|web ?page|personal (site|page|url|link|blog)|home ?page|\bblog\b|\burls?\b|\blinks?\b|online (profile|presence)|other (website|link|url|profile)/,
      {
        // Woven by Toyota's "X URL" (Lever's "urls[X]") is the other's.
        not: /linked ?in|git ?hub|twitter|^x$|\bx (url|link)\b|\burls x\b|company|employer|referr|\blink (below|above|provided|here)\b|\bprivacy\b/,
      },
    ),

    // Education
    R(
      'edu.awardsAtGraduation',
      /^(what|which) degrees?( s)? (have you or will you|will you|do you expect to) (obtain|earn|receive) (by|upon|at) (your )?graduation( date)?$/,
      { kinds: LONG_TEXT },
    ),
    // iCIMS's "Highest Degree (Completed or Not Completed)" in each of its Education entries: that entry's degree,
    // finished or not (never "Some College" for a degree under way).
    R(
      'edu.degree',
      /\bhighest (degree|qualification)\b.*\b(completed or not|or not (yet )?completed|(completed|finished) or (in progress|ongoing|pursuing|expected))\b/,
      { test: (desc) => !hasYesNoOptions(desc) },
    ),
    R(
      'edu.level',
      /highest (level of )?(completed |finished |attained )?(education|degree|qualification|academic)|education(al)? (level|attainment|background|qualification)|level of (education|study|degree)/,
      {
        // Airbnb's "Why are you interested…? How does your educational background and work experience align with the role?".
        not: /^why\b|\bhow (does|do|has|have) your\b|fields? of study|\bsubjects?\b|\bmajors?\b|\bdisciplines?\b|\bparents?\b|guardian|mother|father|\bqualifications\b.*\b(including|with)\b.*\b(grades?|results?|dates?)\b|\bcompleted or not\b|\bor not (yet )?completed\b/,
      },
    ),
    // Cambridge Consultants and Aprio ask which university you graduated from. “Graduated” alone otherwise
    // wins the tie with edu.school, sending a date to the list of universities.
    R('edu.school', /\b(what|which) (college|university|school|institution)\b.*\bgraduat(e|ed|ing) from\b/, {
      not: /\b(course|major|field|subject|year|month|date|country|city|gpa|grade|class|location)\b/,
    }),
    R(
      'edu.end',
      /\bgraduat(ion|ed|e|ing)\b|expected graduation|completion (date|year)|year of (graduation|completion|passing)|class of|passing year|(?<!\b(school|academic|study|class) )year (graduated|completed)|\b(course|degree|studies|programme|program) (finish|end|complete)s?\b|\b(finish|finishing|complete|completing|end|ending) (your |my |the |this )?(most recent |latest |current )?(university |college |undergraduate |current |academic )?(course|degree|studies|programme|program|qualification)\b|\bend (date |year )?of (your |the )?(course|degree|studies)\b|\bleav(e|ing) (academia|university|full time education)\b|\b(finish|finished|complete|completed|leave|left) (high school|secondary school|secondary education|sixth form|(your )?a levels?)\b|^date (received|awarded|conferred|obtained|earned)\b|\bdate expected to (receive|be awarded|graduate)\b|\bwhen (do|will|did) you (complete|finish) (your |a )?(ph ?d|doctorate|masters?|bachelors?)\b/,
      {
        // iCIMS's "Date Received / Date Expected to Receive (Month / Day / Year)": the degree's.
        // Canonical's "…since you graduated your first undergraduate degree, how many companies have you worked for?" is
        // a count, and its "What was your bachelor's university degree result, or expected result if you have not yet
        // graduated?" a grade.
        // "undergraduate" no longer matches (\b), so "graduation year (undergraduate degrees…)" is still a date.
        // "Graduate Engineer / Summer Internship" is a job for graduates, not a date. "What year did you graduate from
        // high school?" is your school's date (eduLevelOf), "Do you expect to graduate with honours?" about the class,
        // Winthrop's "Will you have completed a Level 7, Level 8, or Level 9 qualification… before September 2027?" about
        // Ireland's levels, Plural's "Are you currently in your penultimate or last year of university, or have you already graduated?" about
        // the year, Akuna's "If you are an undergraduate considering a master's degree…, when is your potential master's
        // graduation date?" about a degree you haven't begun.
        not: /\bhow many (companies|employers|firms|jobs|roles)\b|\bdegree results?\b|\blevel \d\b.{0,30}\bqualification\b|^are you (currently )?in .{0,60}\byear\b.*\bor have you (already )?graduated\b|^(did|have) you|^are you (a |an )?(recent |new |high school |college |university )?(graduate|grad|undergrad)s?\b|\b(university|school|college|institution) (that |which |where )?you( ve| have| will| are)? (\w+ ){0,2}graduat|\b(after|before|once) (completing|finishing)\b|\bconsidering (a |an )?(master|m ?sc|post ?grad|ph ?d|doctora|further)|\binterested in\b|\bopportunit|post ?grad|\bgraduate (degree|school|program|student)|\bgraduate (engineer|analyst|scheme|role|position|job|programme|trainee|consultant|developer|intake|associate|internship)s?\b|\bgpa\b|\bgrades?\b|\bwith (first class )?(honou?rs|distinction|merit|a (first|2 ?1|2 ?2))\b/,
        // Binary Yes/No questions only match when they name a concrete graduation year for windowAnswer().
        test: (desc, text) => !hasYesNoOptions(desc) || /\b(19|20)\d{2}\b/.test(text),
      },
    ),
    // "What year did you begin your undergraduate (e.g. Bachelor's) degree?", "When did you start your studies?".
    R(
      'edu.start',
      /\b(year|date|when)\b.*\b(did|do|will) you (begin|start|commence|enrol+|enter)\b.*\b(degree|studies|course|program(me)?|universit\w*|college|undergrad\w*|bachelor\w*|master\w*|ph ?d|doctora\w*)\b|\b(began|started|commenced) (your )?(\w+ )?(degree|studies|course|program(me)?)\b|\bstart (date|month|year) (at|of|for) (your )?(current |most recent )?(school|college|university|degree|studies)\b/,
      { not: /\b(job|employment|work|internship|placement|role|position)\b/ },
    ),
    // DN Capital's "Please state your higher educational qualifications, including (current) grade and starting and
    // (expected) graduating date": every degree with its grade and dates.
    R(
      'edu.summary',
      /\b(state|list|give|provide|detail|enter|summari[sz]e)\b.{0,30}\b(qualifications|degrees)\b.*\b(grades?|results?|classifications?|dates?|graduat\w*)\b/,
      { kinds: LONG_TEXT },
    ),
    // Control Risks' "Qualifications", a large box beside "Highest level of education".
    R('edu.summary', /^(your )?(academic |educational )?(and professional )?qualifications$/, {
      kinds: ['textarea', 'editor'],
    }),
    // Thackray Williams' "Please confirm your degree, university, date of completion and grade or predicted grade".
    R(
      'edu.summary',
      /\b(confirm|state|list|give|provide|detail|enter)\b.{0,20}\bdegree\b.{0,20}\b(university|institution)\b.*\bgrades?\b/,
      { kinds: LONG_TEXT },
    ),
    // Dains' "What are your achieved/predicted grades at College and University?": every grade, school's and degree's.
    R(
      'edu.summary',
      /\b(grades?|results?)\b.{0,20}\b(at|from|in|for) (your )?(school|college|sixth form|a levels?) (and|or) (your )?(university|degree|higher education)\b/,
      { kinds: LONG_TEXT },
    ),
    // "Did you complete UK A-levels? Yes or No. If yes, please provide your A-Level subjects…" (Eastdil).
    R(
      'edu.qualification',
      /^(did|do|have) you (\w+ )?(complete|completed|take|taken|sit|sat|study|studied|have|hold|achieve|achieved|do|done) (any |the |your )?(uk |english |scottish |irish )?(a levels?|as levels?|(advanced )?highers|ib|international baccalaureate|gcses?|btecs?|leaving cert\w*|abitur)\b/,
      { kinds: CHOICE },
    ),
    // "If you didn't complete UK A-levels, please provide your equivalent high school qualification and results".
    R(
      'edu.equivalent',
      /\bif you (did not|didn t|have not|haven t|do not|don t) (\w+ )?(complete|completed|take|taken|sit|sat|study|studied|have|hold|achieve|achieved|do|done) (any |the |your )?(uk |english |scottish |irish )?(a levels?|as levels?|(advanced )?highers|ib|international baccalaureate|gcses?|btecs?|leaving cert\w*|abitur)\b.*\bequivalent\b/,
      { kinds: LONG_TEXT },
    ),
    R(
      'edu.majorIn',
      /^(are|were|is|do|did) (you|your)\b.*\b(majors?|majoring|degree|studying|pursuing|disciplines?|subjects?|fields?)\b/,
      {
        kinds: CHOICE,
        // Man Group's "…a quantitative subject (e.g. Mathematics, Statistics, Physics…)?": its examples name them.
        test: (desc, text) =>
          subjectsNamed(text).length > 0 || subjectsNamed(U.normalize(JTF.matcher.questionText(desc))).length > 0,
      },
    ),
    R(
      'edu.attended',
      /\b(currently|ever) (or have you (ever )?)?attended (a )?(university|college|higher education)\b|\b(studying|studied) for,? or (have you )?(completed|obtained|achieved)\b/,
      { kinds: CHOICE },
    ),
    // Lloyds' "Are you on track to achieve, or have already achieved, an undergraduate degree, or higher (e.g. Masters,
    // PhD), or international equivalent?", and its bare "Post Graduate Qualification?" over Yes and No (a closed list
    // whose options aren't read yet is taken for one: a list of qualifications has no "No" to pick).
    R(
      'edu.attended',
      /^are you on (track|course) (to|for)\b.{0,60}\b(degree|qualification|bachelor\w*|master\w*|graduat\w*)\b|\b(achieve|obtain|complete|gain|graduate with),? or (have )?(you )?already (achieved|obtained|completed|gained|graduated)\b|^post ?graduate (qualification|degree)s?$|^do you have (any )?formal education\b|\bpart ?way through (a |an )?level [678] qualification\b/,
      {
        kinds: CHOICE,
        // Harrison Street's "…on track to achieve an upper second class or first-class honors degree?" asks for a class.
        not: /\b2 (1|2|i|ii)\b|\b(upper|lower) second\b|\bfirst class\b/,
        // …or one that lists the qualifications and a "No" of its own ("Master's Degree | Doctoral Degree… | No").
        test: (desc) =>
          hasYesNoOptions(desc) ||
          !(desc.options || []).length ||
          desc.options.some((o) => /^(no|none|n ?a|not applicable)$/.test(U.normalize(o.text))),
      },
    ),
    // KBRA's "What is you current or planned level of postgraduate study (e.g Masters degree completed, in progress or
    // planned)" [Masters degree - completed | … - in progress | … - planned | N/A].
    R('edu.postgraduate', /\blevel of post ?grad(uate)? (study|studies|education|qualification)\b/, { kinds: CHOICE }),
    // Accenture's "Do you currently have or are you working towards a postgraduate qualification?".
    R(
      'edu.attended',
      /^(do|did) you (currently |already )?(have|hold|possess),? or (are|were) you (currently )?(working|studying) (towards|for)\b|^(have|do) you (completed|obtained|got|have|hold),? or (are|were) you (currently )?(pursuing|studying|completing|undertaking|working towards)\b/,
      {
        kinds: CHOICE,
        test: (desc, text) =>
          /\b(post ?grad\w*|master\w*|msc|mba|ph ?d|doctora\w*|bachelor\w*|undergrad\w*|degree)\b/.test(text),
      },
    ),
    R(
      'edu.inCountry',
      /^(are|were|did|have) you\b.*\b(studying|studied|study|completed|complete|obtained|obtaining)\b.{0,50}\b(degree|studies|course|qualification)\b.{0,15}\bin (the )?[a-z]/,
      { kinds: CHOICE, test: (desc, text) => JTF.geo.placesNamed(text).some((pl) => pl.type !== 'metro') },
    ),
    R('edu.inCountry', /^are you (currently )?studying in /, {
      kinds: CHOICE,
      test: (desc, text) => !!JTF.geo.findCountry(text.replace(/^are you (currently )?studying in (the )?/, '')),
    }),
    // AAB's "Secondary/Academy School Dates Attended", "University Dates Attended": the entry's dates in one box. Not
    // the two boxes of a range picker under the same label (Ant Design's "Start date" and "End date").
    R(
      'edu.dates',
      /\bdates? (attended|of (attendance|study|studies))\b|\b(period|dates) of study\b|\battendance dates\b|^start (month|date|year)( year)?( of| at)? (your )?(university|college|school|degree|course|studies) (and|to) end (month|date|year)\b/,
      {
        kinds: TEXTISH,
        test: (desc) =>
          !/^(start|end|from|to|begin|finish)( date)?$/.test(
            U.normalize((desc.signals || {}).placeholder || desc.placeholderRaw || ''),
          ),
      },
    ),
    // Lloyds' "Is your undergraduate grade Expected or Obtained?" [Expected | Obtained] too, asked as a question:
    // Charles River's "Bachelor's Degree Class (expected or achieved)" over a list of grades wants the class.
    R(
      'edu.completed',
      /^(have|did) you (already |now )?graduated?\b|\b(have|has) you (already |now )?(completed|finished|graduated from) (your |all your )(\w+ )?(studies|degree|course|university|education|programme|program)\b|\bconfirm (that )?you have (already )?(completed|finished|graduated)\b|\b(degree|qualification|studies|course)\b.{0,20}\b(completed|complete|achieved|awarded|finished) or (still )?(predicted|expected|ongoing|in progress|pending)\b|^(is|are|was|were) (your|the|this|that)\b.{0,40}\b(grades?|results?|class(ification)?|degree|qualification)\b.{0,20}\b((expected|predicted|anticipated|pending) or (obtained|achieved|actual|awarded|final|confirmed|completed)|(obtained|achieved|actual|awarded|final|confirmed) or (expected|predicted|anticipated|pending))\b/,
      // SmartestEnergy's "Is your Degree Grade actual or predicted?", never "Degree classification (achieved or
      // predicted)" over a list of classes. Armstrong Watson's "Do you possess either a 2:1 degree or above (achieved or predicted)…?" asks for a class.
      {
        kinds: CHOICE,
        not: /\bor (above|higher|better)\b/,
        test: (desc, text) =>
          !/\bclassification\b/.test(text) ||
          (desc.options || []).some((o) => /^(achieved|obtained|actual|awarded|predicted|expected)/i.test(o.text)),
      },
    ),
    // D. E. Shaw's "Degree Status * ? Please indicate whether degree completed or in progress." [Graduated | Incomplete |
    // Now Attending/Enrolled | On Hold]. A list of years ("Final Year") is edu.year's.
    // Dayforce's "Not Completed" beside each entry's "Degree".
    R('edu.completed', /^(degree )?not completed$/, { kinds: ['checkbox'], inverted: true }),
    R('edu.completed', /\bdegree status\b/, {
      kinds: CHOICE,
      test: (desc, text) =>
        /\b(completed?|graduated) or (still )?in progress\b/.test(text) ||
        (desc.options || []).some((o) => /\b(attending|enrolled|in progress|incomplete|ongoing)\b/i.test(o.text)),
    }),
    R(
      'edu.enrolled',
      /\benrol+(ment|ed) status\b|\b(are|were|will) you (be )?(currently )?(enrol+ed|a (current )?student)\b|\bcurrent(ly)? (enrol+ed|study status|student status)\b|\b(study|student) status\b|^(are|were) you (currently |presently |now )?(a |an )?(current |full ?time )?(undergrad\w*|post ?grad\w*|graduate|masters?|phd|doctoral) student\b|^(are|were) you (currently |presently |now )?(studying|pursuing|undertaking|doing|completing|enrol+ed (in|on))( or (studying|completing|undertaking|pursuing))? (for )?(a |an |towards a )?(course of study at )?(\w+ ){0,3}(degree|m ?sc|m ?a|mba|ph ?d|masters?|bachelor\w*|post ?grad\w*|undergrad\w*|qualification|degree level)\b/,
      {
        kinds: CHOICE.concat(['textarea']),
        // "Are you currently an undergraduate student?" is about your level; "…expected graduation" is a date.
        // Shopify's "If you're currently enrolled in an educational program, which educational institution..." asks the school.
        // METECS's "Undergraduate degree GPA (or current GPA if currently enrolled in undergrad)." asks for the GPA.
        not: /\bgpa\b|\b(return(ing)? to|will return|remain enrolled)\b|(?<!\bpost )\bgraduat(?!e students?\b)|\byear\b|\bdegree subject\b|\bmajor\b|\b(which|what|name of (the|your))\b.{0,25}\b(university|school|college|institution)\b/,
      },
    ),
    // BlockTech's tick box "Still Student?" in its Education section.
    R('edu.enrolled', /^(i am |i m )?(still|currently|current)( an?)?( current| full ?time)? student$/, {
      kinds: ['checkbox'],
    }),
    R('edu.year', YEARS_ASKED, { kinds: CHOICE.concat(['checkbox']) }),
    R('edu.year', YEAR_ASKED, { kinds: CHOICE, not: /\bgraduat|\b(19|20)\d{2}\b|\bnext\b|\bwill be\b/ }),
    R(
      'edu.year',
      /\bdegree status\b|\bstatus of (your )?degree\b|\b(school|academic|study|class) year (you will have )?(completed|finished) by\b|\b(current |academic )?year of (study|studies|education|university|uni|college|degree|course|your (degree|course|studies|programme|program))\b|\b(what|which) year (of (your )?(study|studies|university|uni|degree|course|programme|program) )?are you (currently )?in\b|\bwhat year of study\b|\bstudy year\b|\bcurrent (school|academic) year\b|\bcurrent year\b.*\b(study|studies|university|degree|course)\b|\byear in (school|university|college)\b|\bgrade level\b|\b(what|which) (is your )?(current )?(academic|school|class) (year|standing|level)\b|\bclass standing\b|\bacademic standing\b/,
      {
        // "If you are in your first year of studies and yet to receive your results, please type 'N/A'" asks for results.
        not: /graduat|\bstart(?!s? of (summer|spring|autumn|fall|winter))|\bbegan|\bbegin(?!ning of (summer|spring|autumn|fall|winter))|\b(?<!year )complet|\b(?<!year )finish|\bentry|\bentered|high school|secondary|a levels?\b|gcse|\bresults?\b|\bgrades?\b(?! level\b)|\bmarks\b/,
      },
    ),
    // "Which university are you enrolled in, or from which institution did you receive your most recent degree?",
    // Shopify's "If you're currently enrolled in an educational program, which educational institution are you attending?",
    // Revolut's "Select the university you've graduated (or are about to graduate) from".
    R(
      'edu.school',
      /\b(which|what) (educational |academic )?(university|school|college|institution)\b|\b(confirm|tell us|select|choose|state|indicate) (which|what) (educational |academic )?(university|school|college|institution)\b|^(select|choose|pick|enter|name) (the|your) (university|school|college|institution) (that |which |where )?you\b|^name of (the |your )?(university|college)\b|^educator$|^educational (establishment|institution|provider)$/,
      {
        not: /\b(university|college) degree\b|\b(university|college|school) (course|programme|program|subject)s?\b|\bschool (type|diploma|grades?|did you attend)\b|type of school|\bgraduat\w* (year|date)|\byear\b|\bgpa\b|\bcity\b|\bcountry\b|\blocation\b/,
      },
    ),
    // Vitesse's "Please give your school reference contact details", a "References: Please enter names and contact information"
    // box: other people's, yours to give.
    R(
      'referee',
      /\b(references?|referees?)\b( s)? (contact )?(details|information|names?)\b|^references?\b.{0,30}\b(names?|contact)\b|\b(names?|(contact )?details) (of|for) (your |a |an |any |one |two |three |\d )*(\w+ )?(references?|referees?)\b/,
      { kinds: LONG_TEXT, not: /\breferr(ed|al)\b|\breference (number|no|code|id)\b/ },
    ),
    // "University Course" is what you study there, not the university.
    R(
      'edu.school',
      // MNI's "win new institutional clients" names no institution of yours.
      /\bschool\b|universit|college|institut(e|ion(?!al (?!affiliation)))|alma mater|academy|hochschule|\becole\b|universidad/,
      {
        // "What grade did you achieve at University?" and "…the university modules you are currently taking" (Acturis,
        // Oxford Economics) are about what you did there.
        not: /high school (diploma|graduate|completion)|degree|major|minor|gpa|\byear\b|^(what|which)\b.{0,40}\bgrades?\b|\bmodules?\b|\bdates?\b|\bstart|\bend\b|(?<!\b(under|post ?))graduat|\blocation\b|\bcity\b|(?<!\b(please|kindly) )\bstate\b|country|^(did|have|has|are|do|does|were|was|will|would|can|is) you\b|e ?mail|address|transcript|meals|type of school|school type|kind of school|fee paying|state school|grammar school|grading|\bscale\b|\bcourses?\b|\bevents?\b|\bfairs?\b|\bsociet(y|ies)\b|\bnotes\b|\breferences?\b|\breferees?\b|tech(nical|nology)? stack|work school|programming|frameworks?|child s|son s|daughter s|dependent|emergency/,
      },
    ),
    // D.A. Davidson's "Location of Institution (City, State, Country)" wants the location as written.
    R(
      'edu.location',
      /\b(school|university|college|institution|campus)\b.*\b(city|town) (state |province |region )?(and )?country\b/,
      {
        kinds: LONG_TEXT,
      },
    ),
    // "State/City/Region of School", "School Location", "City of university": where that school is.
    R(
      'edu.location',
      /\b(city|town|state|region|location|province|county|place)\b.*\b(school|universit\w*|college|institution|campus)\b|\b(school|universit\w*|college|institution|campus) (city|town|state|region|location|province|county)\b/,
      {
        kinds: TEXTISH.concat(CHOICE),
        not: /\bcountry\b|\b(program(me)?|event|interview|start|test) dates?\b|type of school|\bschool type\b|state (school|run|funded)|grammar|fee paying|independent|private|\b(14|fourteen|aged?)\b|post ?code|\bzip\b|^(are|do|did|have|were|was) you\b/,
      },
    ),
    // "Country of School", "Institution country", "Country where you obtained your degree", "Country of Study" (Lloyds);
    // "Country of Employer".
    R(
      'edu.country',
      /\bcountr(y|ies)\b.*\b(school|universit\w*|college|institution|campus|study|studies|studied|degree)\b|\b(school|universit\w*|college|institution|campus)\b.*\bcountr(y|ies)\b/,
      {
        not: /\b(want|wish|like|prefer\w*|plan|intend|interested)\b|citizen|nationalit|\bbirth\b|residen|\blive\b|\bwork\b|\bvisa\b|authori|\bphone\b|\bcode\b|which countries/,
      },
    ),
    R(
      'exp.country',
      /\bcountr(y|ies)\b.*\b(employer|company|organi[sz]ation|employment|workplace)\b|\b(employer|company|organi[sz]ation|employment|workplace)\b.*\bcountr(y|ies)\b/,
      {
        not: /\b(want|wish|like|prefer\w*|plan|intend|interested|seek\w*|looking|desired|apply\w*)\b|citizen|nationalit|\bbirth\b|residen|\blive\b|\bvisa\b|authori|\bphone\b|\bcode\b|which countries|headquarter|\bhq\b|\bthis (role|position|job)\b/,
      },
    ),
    // "Expected/Achieved Degree Classification", "Predicted degree class", "Degree result", "Final degree grade (or
    // predicted)": your class, never the degree. A-level grades, UCAS points and "role classification" are not, and
    // "Overall Result (GPA)" (Workday) asks for the GPA.
    R(
      'edu.classification',
      /\bclassification\b|\bclass of (your |the )?degree\b|\bdegree class\b|\bhonou?rs (class|classification|level|grade)\b|\bclass of honou?rs\b|\b(predicted|expected|achieved|anticipated|projected|final|actual|overall)( or (predicted|expected|achieved))? (degree )?(class(es)?|grades?|results?|outcomes?|honou?rs)\b|\bdegree (grade|result|outcome)s?\b|^honou?rs$/,
      {
        not: /\b(role|job|position|security|visa|employment|worker|tax|data|risk|occupation\w*|industry|product)\b classification|a levels?|\bas levels?\b|gcses?|ucas|highers|\bib\b|baccalaureat|btec|leaving cert|school|sixth form|\bmodules?\b|\bgpa\b|\bcgpa\b|grade point|^(do|are|have|will|did|would|can) you\b/,
      },
    ),
    // "What degree are you currently pursuing?" asks for a degree; "Are you pursuing a degree?" is yes/no.
    R(
      'edu.degree',
      /\b(what|which) (type of |kind of )?degree\b|\b(what|which) (\w+ ){1,5}degree (qualification|type|have you|did you|will you|are you)\b|\b(type|kind|name) of (the |your )?degree\b|\bdegree (type|name|title|program(me)?)\b|\bdegree (are you|you are|you re|will you be) (currently )?(pursuing|studying|completing|enrolled|working|seeking|undertaking|earning|obtaining)/,
      {
        not: /major|field|subject|discipline|categor|\bstatus\b|\byear\b|\bmonth\b|\bdate\b|minimum|equivalent|\bclass\b|classification|\bgrades?\b|\bresults?\b|\bpercentage\b|\bmarks?\b/,
        test: (desc, said) => !hasYesNoOptions(desc) && !NEXT_DEGREE.test(said),
      },
    ),
    R('edu.degree', /\bdegree\b|qualification|diploma|\baward\b/, {
      not: /\b(accounting|accountancy|actuarial|professional) qualifications?\b|\bstatus\b|major|field|subject|discipline|categor|\byear\b|\bdate\b|level of|highest|degree of|\bdid you|have you|do you|are you|minimum|equivalent|\bclass\b|classification|\bgpa\b|\bgrades?\b|\bscore\b|\bresults?\b|\boutcome\b|\bpercentage\b|\bmarks?\b|certif|\bawards?\b|type an award/,
      // Paylocity's "Certifications & Awards Earned" (placeholder "Type an award...") is not a degree.
      notAny: /\bcertifications?\b|\bawards?\b/,
      unlessAny: /\bdegree\b/,
      test: (desc, said) => !hasYesNoOptions(desc) && !NEXT_DEGREE.test(said),
    }),
    // Revolut's "Select your faculty" [Business / Computer Science / Engineering…]: what you study, not a faculty member.
    R(
      'edu.field',
      /\bcategor(y|ies)\b.*\b(degree|course|studies|subject)\b|fields? of study|\bmajors?\b|\bdisciplines?\b|concentration|area of study|speciali[sz]ation|course of study|program(me)? of study|\b(degree|course|academic|main|study|school|university|college|a ?level|gcse|higher|undergrad\w*|post ?grad\w*) subjects?\b|\bsubjects? (area|studied|of study|taken)\b|\b(what|which) (\w+ )?subjects? (are you|you are|you re|do you|will you be) (currently )?(study|studying|reading|read|taking|take)\b|study (field|area)|^(your |main |academic )?field$|\bfield (studied|of expertise)\b|course name|\b(your|which|what) (academic )?faculty\b(?! (members?|staff|advis\w*|supervisors?|sponsors?|contacts?|referees?))|^faculty$/,
      {
        // "Undergraduate subject grade" (Lloyds) asks for the grade, D. E. Shaw's "GPA/Grade (Major) Achieved" for the
        // GPA, Acturis's "Degree subject studied and grade achieved/predicted" for both, and Curtins' "Which engineering discipline are you most interested in…" for what you would like to do.
        // "Field of Study (Max 2) … Please indicate Major/Minor or Thesis topic, if applicable." is the field.
        not: /\bsubjects?\b.{0,20}\b(and|with)\b.{0,20}\b(grades?|results?|marks?)\b|(?<!\bmajor )minor|\bgpa\b|\b(most )?interested in\b|\b(preferred|desired) (department or )?discipline\b|\b(secondary|second|additional|double|joint|other) (major|field|subject|discipline)|\bdid\b|field (sales|service|work|engineer|marketing|operations)|form ?field|field ?(set|label|wrapper|group|container|row|section|input)|\bsubjects? to\b|export control|\b(subject|course|degree|major|discipline) (grades?|results?|marks?|classification|outcome)\b/,
      },
    ),
    // Bare "Subject" / "Subjects": only in education context (section/heading/options) so contact-form "Subject" never
    // receives your university major.
    R('edu.field', /\bsubjects?\b/, {
      not: /minor|\b(secondary|second|additional|double|joint|other) subject|\bdid\b|\bsubjects? to\b|export control|\bsubject (grades?|results?|marks?|classification|outcome|line)\b|\b(message|inquiry|enquiry|contact|support|ticket|e ?mail|topic|feedback|complaint|request|reason|regarding)\b/,
      test: (desc) => hasEduContext(desc),
    }),
    // "University Course", "Course", "Course title", "Course studied", "Name of course", "Programme name": what you
    // study. Not its dates, code, grade or provider, a list of courses or modules, or "the course of the internship".
    R(
      'edu.field',
      /\bcourse\b|\b(programme|program) (name|title)\b|\bname of (the |your )?(degree )?(programme|program)\b/,
      {
        not: /^if you answered\b|\band (the )?company\b|\bcourses\b|(?<!\b(name|title) )\bof course\b|\bthe course of\b|relevant|\bmodules?\b|\b(code|provider|leader|tutor|director|fees?|dates?|start\w*|end|ends|ending|finish\w*|complet\w*|graduat\w*|years?|months?|duration|length|type|mode|level|load|credits?|grades?|results?|marks?|score|classification|gpa|location|city|country|work)\b|full ?time|part ?time|\bappl(y|ying|ied)\b|\binterested\b|preference|\bjob\b|\brole\b|internship|placement|scheme|training|\bonline\b|certif/,
      },
    ),
    // "Do you have a 2:1 or above (or equivalent)?", "Minimum 2:1 required — do you meet this?", "Do you expect to
    // graduate with honours?" [Yes / No]: about your class, never the class itself.
    R(
      'edu.classAtLeast',
      /\b2 (1|i|2|ii)\b|\b(upper|lower) second\b|\bfirst class\b|\b(predicted|achieve|achieved|expect) (a )?(first|1st)\b(?! (year|degree|time))|\bwith (first class )?honou?rs\b|\bgpa\b.{0,30}\b(at or above|above|over|at least|higher than|minimum)\b.{0,12}\b[1-4] \d/,
      { kinds: CHOICE, test: (desc, text) => !qualsOf(text).length && P.asksYesNo(desc, text) },
    ),
    // Isio's "…achieved an Maths A-Level grade B or higher… Please confirm if you have obtained this.", "Do you have
    // AAB or above at A-level?", Menzies' "Have you achieved at least 5 GCSEs, grades 9-4 (A*-C)?" [Yes / No]: a bar on
    // your school results. PKF's "Please provide GCSE results or predicted" [5 x 5s and above | …] is a list of them.
    R(
      'edu.resultsMet',
      /\b(\d{1,2}|two|three|four|five|six|seven) (good |full )?(i?gcses?|national 5s?|a levels?|(advanced )?highers)\b|\bucas\b.*\bpoints?\b|\bpoints?\b.*\bucas\b|\bgrades? ([a-e]|[1-9])\b|\b[a-e]( ?[a-e]){0,4} or (higher|above|better)\b|\b(at least|minimum( of)?) (an? |grades? )?[a-e]( ?[a-e]){0,4}\b(?! ?levels?\b)/,
      {
        kinds: CHOICE,
        test: (desc, text) => (qualsOf(text).length > 0 || /\bucas\b/.test(text)) && P.asksYesNo(desc, text),
      },
    ),
    R('edu.resultsMet', /\b(gcses?|national 5s?|a levels?|highers)\b/, {
      kinds: CHOICE,
      test: (desc) => (desc.options || []).some((o) => /^\d{1,2} ?x ?[1-9a-g]/i.test(o.text)),
    }),
    R('edu.ucasPoints', /\bucas (tariff )?(points?|score|tariff)\b/, {
      kinds: TEXTISH.concat(['number'], CHOICE),
      test: (desc, text) => !P.asksYesNo(desc, text),
    }),
    // Menzies' "Please list subjects and grades" under its GCSE and A-level questions.
    R(
      'edu.resultsList',
      // Armstrong Watson's "Please list subjects studied and grades achieved at A Level, Scottish Highers or BTEC Level 3
      // and above.", then the same words alone under a question on GCSEs (matcher's `about`).
      /^(please )?(list|provide|give|state|enter) (your |the |all )?subjects( studied| taken)? (and|with) (the |your )?(grades|results)( (achieved|obtained|received|gained))?( (at|for|in) .*)?$/,
      {
        kinds: LONG_TEXT,
      },
    ),
    // Your grade and what it is out of, in one box: Capula's "Please indicate your Grade Point Average (GPA) obtained. Also,
    // indicate the highest possible GPA (i.e. the scale)".
    R('edu.gpa', P.GRADE_AND_SCALE, { kinds: LONG_TEXT }),
    // Marshall Wace's "What are you on track to receive/ did you receive in your Undergraduate degree?".
    R(
      'edu.classification',
      /^what (are you on track|do you expect|did you)\b.{0,20}\b(receive|achieve|get|obtain)\b.*\b(undergraduate|bachelor\w*|master\w*) degree$/,
    ),
    // "GPA Scale", "Please specify the grading scale used by your current school", "the maximum possible score/GPA".
    R(
      'edu.gpaScale',
      /\b(gpa|grading|grade|marking) (scale|system)\b|\bscale (used|of your gpa)\b|\b(which|what) scale\b|\b(maximum|max|highest) possible (score|gpa|grade)\b|^((major|minor|cumulative|overall) )?gpa( grade)?( (major|minor|cumulative|overall))? (total|out of|maximum)( \d)?$/,
      // "What is your cumulative GPA on the scale used by your local school/university?" asks for the GPA.
      { not: /\bon an? \d|\bout of\b|\bnormali[sz]ed\b|\bon (the|a|your) (\w+ )?scale\b/ },
    ),
    // Optiver's "Undergraduate Academic Performance Rating (US)" [A | 3.6 to 4.0 GPA, B | 3.0 to 3.5 GPA…]: bands of GPAs are
    // a grade, whatever the list is called.
    R('edu.gpa', /\w/, { kinds: CHOICE, test: (desc) => gpaBands(desc.options) }),
    R(
      'edu.gpa',
      /\bgpa\b|grade point|\bcgpa\b|cumulative (grade|average)|grade average|\bgrades?\b/,
      // "Number of GCSEs at grade 9-7" is a count, not your grade; "grade level" is academic year/standing.
      {
        // D. E. Shaw's "GPA/Grade (Major) Total" is what it is out of.
        not: /\bgpa\b.{0,24}\btotal\b|test score|credit score|maximum|max possible|highest possible|grading scale|(?<!\bon (the|a|your) )scale used|\bgpa scale\b|\bnumber of\b|\bhow many\b|\bgrade level\b/,
      },
    ),
    // "What is your average percentage?", "Average mark (%)", "Percentage obtained in your degree": your average mark.
    // Never a share of something else ("What percentage of your time…", "Travel percentage").
    R(
      'edu.gpa',
      /\b(average|overall|aggregate|cumulative|final|current|degree|graduation|university|academic|module) (percentage|marks?)\b|\bpercentage (marks?|scored?|grade|average|obtained|achieved|secured)\b|\bpercentage (in|at|for|of) (your )?(degree|graduation|bachelor\w*|undergrad\w*|university|college|master\w*|post ?grad\w*)\b|\bmarks? (obtained|achieved|scored|secured)\b/,
      {
        not: /\bpercentage of (your |the )?(time|travel|work|week|role|job|salary|base|equity|ownership|shares?|revenue|sales|commission|bonus)\b|\b(travel|commission|equity|ownership|bonus|remote|discount|tax|time)\b|\bhow many\b|\bnumber of\b/,
      },
    ),
    // "A-level results", "Highers / Advanced Highers results": a school entry's grades.
    R(
      'edu.gpa',
      /\b(a ?levels?|as levels?|(advanced )?highers|international baccalaureate|ib diploma|i?gcses?|btecs?|leaving cert\w*|abitur)\b.*\bresults?\b/,
      { not: /\bnumber of\b|\bhow many\b|\bucas\b|\bpoints\b/ },
    ),

    // Names
    R('name.prefix', /salutation|honorific|\bprefix\b|anrede|civilit|\btitle\b/, {
      // "Title (e.g. Mr, Mrs, Ms)" in a text box too.
      test: (desc, text) =>
        hasHonorificOptions(desc) || /salutation|honorific|prefix|anrede|civilit|\b(mr|mrs|ms|miss|mx)\b/.test(text),
    }),
    // D. E. Shaw's "Name Pronunciation", "…please let us know how your name is pronounced phonetically": yours to spell
    // out, never your phone number ("phone" is in "phonetically").
    R(
      'name.pronunciation',
      /\bpronunciation\b|\bphonetic(s|ally)?\b|\bname\b.{0,30}\bpronounced\b|\bpronounce\b.{0,30}\bname\b/,
      {
        kinds: LONG_TEXT,
      },
    ),
    // Cloudflare's "Legal Name (if different than above)", DRW's "Legal First Name (if different from preferred name)": the
    // form's own name boxes hold your legal name already.
    R(
      'name.legalIfDifferent',
      /\b(legal|official|passport|birth)\b.{0,30}\bname\b.{0,30}\bif (it is |it s |its |this is )?(different|not the same)\b/,
      {
        kinds: LONG_TEXT,
      },
    ),
    // Workday's "Suffix" [Jr | Sr | III]: one few people have and the profile doesn't hold.
    R('name.suffix', /^(name |legal )?suffix$/, { kinds: CHOICE.concat(TEXTISH) }),
    // LBG Workday's "I have a preferred name" toggle checkbox.
    R(
      'name.hasPreferred',
      /\bi have a preferred (first |full )?name\b|\bdo you (have|use) a preferred (first |full )?name\b|\bpreferred name (is )?different from (my |your )?legal name\b|\buse a different (preferred )?name\b/,
      { kinds: ['checkbox', 'radio', 'select', 'combo', 'combobox'] },
    ),
    // General-form display / screen / public name (distinct from job-application legal preferred name).
    R('name.display', /\b(display|screen|public|profile) ?name\b/, {
      not: /user ?name|company|employer|school|business|card|organi|contact|\breferences?\b|\breferr|emergency|manager|screen ?name ?(on|in)/,
    }),
    R(
      'name.preferred',
      /\bpreferred (first |given |full |legal |short )?(name|forename)|\bpreferred first (name )?(and|&) last name\b|\bpref(erred)? name|nick ?name|\bgoes by\b|\bgo by\b|\bknown as\b|\bchosen (first |full )?name|\bname you (go by|prefer|are known by|use|would (like|prefer)|like to (be called|go by))|\b(what|how) (should|do|can|may) (we|i) call you|\bcall you\b|\b(short|common|informal|alias) name\b|\balias\b|\benglish (first |given |full )?name\b|\bspitzname|\brufname|\bbevorzugter (vor)?name|\bnom (d usage|usuel)|\bprenom usuel|\bsurnom\b|\bapodo\b|\bnombre (preferido|social)|\bsoprannome\b|\bnome (preferito|social)/,
      {
        // "Legal First Name (if different from preferred name)" asks for the legal one.
        not: /user ?name|company|employer|school|business|card|organi|contact|\breferences?\b|\breferr(?!ed to as\b)|emergency|manager|screen ?name ?(on|in)|\bdifferent (from|to|than) (your |the )?pref(erred)? name\b/,
      },
    ),
    R(
      'name.first',
      /\bfirst ?name|\bgiven ?names?\b|\bforenames?\b|\bfname\b|\bfirst$|^first\b(?! (time|choice|language|line|address|day|week|month|year|job))|\bvorname|\bprenom|\bnombre\b|\bnome\b/,
      {
        // "Prénom et nom" / "Vor- und Nachname" / "Nombre y apellidos" is the whole name; "Phone number (country code
        // first)" is a phone number.
        not: /last|sur ?name|family|middle|company|school|business|card|preferred|nick|employer|organi|user|father|mother|spouse|emergency|reference|referr|manager|contact person|\bnom\b|nachname|apellido|cognome|\b(phone|mobile|telephone|number|code)\b/,
      },
    ),
    R('name.middle', /\bmiddle ?(name|initial)s?\b|\bmname\b|^mi$|\bmiddle$|second (given )?name|segundo nombre/, {
      not: /last|family/,
    }),
    // One "First & Last Name" caption can also sit above two boxes with separate placeholders.
    R('name.full', COMBINED_NAME, { notAny: OTHER_NAME, yieldsTo: ['name.first', 'name.last'] }),
    // Teza's single "Name / Surname" box. A separate "Last name / Surname" still takes the surname.
    R('name.full', /^(your )?name (and )?sur ?name$/, { notAny: OTHER_NAME }),
    R(
      'name.last',
      /\blast ?name|\bsur ?names?\b|\bfamily ?names?\b|\blname\b|\blast$|^last\b(?! (time|day|week|month|year|job|employer|position|company))|\bnachname|\bapellidos?\b|\bnom de famille|\bcognome\b|^nom$/,
      {
        not: /first|\b(given|forenames?)\b.*\b(last|family|sur ?name)|company|school|card|preferred|employer|father|mother|spouse|emergency|reference|referr|manager|maiden|previous|former|other|\bvor(name)? (und|&) nachname|\bnombre y apellido|\bprenom (et|&) nom\b|\bnom (et|&) prenom|\bnome (e|&) cognome/,
      },
    ),
    R(
      'name.full',
      /\bfull ?name|\byour name\b|\blegal name\b|\bname\b|\bnom complet|\bnombre completo|\bvoller name|\bvor(name)? (und|&) nachname|\bnombre y apellido|\bprenom (et|&) nom\b|\bnom (et|&) prenom|\bnome (e|&) cognome/,
      {
        not: NAME_NOT,
        // Teamtailor's "Email address without domain" (placeholder "name") is an address, not a name.
        notAny: OTHER_NAME,
        yieldsTo: ['name.first', 'name.last', 'name.middle', 'name.preferred', 'name.display'],
      },
    ),

    // Contact
    // "What is your communication preference?", "Preferred method of contact", "How would you like us to contact you?"
    // (a choice of Email / Phone / Text message, never an SMS opt-in).
    R(
      'contact.preference',
      /\bcommunication preferences?\b|\bpreferred (method|means|mode|way|form|channel) of (contact|communication|correspondence)\b|\bpreferred (contact|communication) (method|channel|preference|type)?\b|\b(contact|communication) (preference|method|channel)s?\b|\bhow (would|do|should|can|may) (you like|you prefer|we) (us |to be )?(to )?(best )?(contact|reach|communicate with|get in touch with) you\b|\bbest way to (contact|reach) you\b/,
      {
        kinds: CHOICE,
        not: /marketing|newsletter|promotion|job alerts?|talent (community|network|pool)|subscribe|opt ?in|consent|emergency|\breferee|\breferences?\b|\bnumber\b|\baddress\b/,
      },
    ),
    // "Your primary college/university/school email", "Student email address": not your personal one.
    R(
      'email.school',
      /\b(school|universit\w*|college|student|academic|institution(al)?|\.edu)\b.{0,30}\be ?mail\b|\be ?mail\b.{0,20}\b(at|from|of|with) (your )?(school|universit\w*|college|institution)\b/,
      {
        kinds: ['email', 'text'],
        // "Personal email address - not a university or school email" asks for the other one.
        not: /referr|reference|recruiter|career(s)? (service|office|advis)|advis[eo]r|tutor|professor|lecturer|supervisor|\bcontact\b|\bpersonal e ?mail\b|\bnot (a |an |your )?(\w+ (or|and) )?(school|universit\w*|college|student|academic)\b/,
      },
    ),
    // Confirm / re-enter email (mirrored from primary email field in matcher.plan / decide.js; never OTP codes).
    R(
      'email.confirm',
      /\b(confirm|re ?enter|re ?type|verify|repeat|validate) (your )?(e ?mail|email address)\b|\b(e ?mail|email address) (confirmation|verification)\b|\bconfirm e ?mail\b|\be ?mail (confirm|2|two)\b/,
      {
        kinds: ['email', 'text'],
        not: /\b(code|pin|otp|token|link|number|passcode|password)\b|referr|reference|recruiter|manager|supervisor|emergency|newsletter|marketing|subscribe/,
        notAny: new RegExp(`${OTHERS_EMAIL.source}|\\b(newsletter|marketing|subscribe|mailing list)\\b`),
      },
    ),
    // Not someone else's, nor a second address of yours ("Alternate Email": the same one again says nothing).
    R('email', /e ?mail|courriel|correo|\bmail\b/, {
      // The Trade Desk's "What was your TTD work email?" is one you had there.
      not: /\bwhat was your\b|referr|reference|recruiter|manager|supervisor|emergency|friend|hiring|newsletter|marketing|subscribe|\b(alternate|alternative|secondary|additional|backup|second) e ?mail\b|\bwithout (the |a |your )?domain\b/,
      notAny: new RegExp(`${OTHERS_EMAIL.source}|\\b(newsletter|marketing|subscribe|mailing list)\\b`),
    }),
    R(
      'account.username',
      /user ?(name|id)|\blogin\b|log in (id|name)|sign in (id|name)|(?<!\b(option|field|template) )\buid\b|account (name|id)|member (id|name)|benutzername/,
      {
        not: /e ?mail|twitter|git ?hub|linked ?in|instagram|telegram|skype|discord|slack|handle/,
      },
    ),
    R('phone.type', /phone ?(device )?type|type of (phone|number)|device type|phone ?kind|number type/, {
      kinds: CHOICE,
    }),
    R(
      'phone.countryCode',
      // SuccessFactors: "Country/Region Code:" next to "Phone Number:".
      /country ?(phone )?(calling )?code|\bcountr(y|ies) (or |and )?(region|territory) (phone |calling |dial(l)?(ing)? )?code\b|dial(l)?(ing)? ?code|calling ?code|phone.*country|country.*phone|\bisd\b|(phone|tel|mobile) ?prefix|country ?prefix|international code|\bindicatif\b|\b(lander)?vorwahl\b|\bprefijo\b|\bprefisso\b/,
      // "Mobile number (inc. country code)" is the whole number (WHOLE_NUMBER).
      { not: WHOLE_NUMBER },
    ),
    // Meta Careers: a dropdown labelled only "Code" beside the number, under "Phone number".
    R('phone.countryCode', /^(code|prefix)$/, {
      kinds: CHOICE,
      test: (desc) => /\b(phone|mobile|telephone)\b/.test(U.normalize((desc.signals && desc.signals.group) || '')),
    }),
    R(
      'phone.confirm',
      /\b(confirm|re ?enter|re ?type|verify|repeat) (your )?(phone|mobile|telephone)( number)?\b|\b(phone|mobile)( number)? (confirmation|verification)\b/,
      {
        kinds: TEXTISH,
        not: new RegExp(`\\b(code|pin|otp|sms|token)\\b|${PHONE_NOT.source}`),
        notAny: OTHER_PHONE,
      },
    ),
    R(
      'phone',
      /phone(?!tic)|mobile|\bmobil(nummer|telefon)?\b|\bcell\b|cellular|telephone|\btel\b|contact (number|no)|\b(best|preferred) number (to|for) (contact|reach|call|get)\w*\b|telefon|telefono|\bportable\b|\bhandy\b|whats ?app|\bmob\b/,
      { not: PHONE_NOT, notAny: OTHER_PHONE, yieldsTo: ['phone.countryCode', 'phone.type'] },
    ),

    // Address
    // William Blair's "Address (Street Address, City, State/Province, ZIP/Postal Code, Country if outside of USA)": all of
    // it in one box.
    R(
      'address.full',
      /^(your |home |current |full )*address (including |incl )?(street|address line|house).*\bcity\b.*\b(zip|postal|post ?code)\b/,
      {
        kinds: LONG_TEXT,
      },
    ),
    R(
      'address.deliveryInstructions',
      /\b(delivery|shipping|courier|driver) (instructions?|notes?|directions?|comments?|details?)\b|\b(order|checkout) (notes?|comments?|instructions?)\b|\bspecial (delivery|shipping) (instructions?|notes?|requests?)\b|\badd comments? about your order\b|\bnotes? about your order\b/,
      { kinds: LONG_TEXT },
    ),
    // iCIMS's "Type" [Mailing | Work | Home | Other] in "Addresses (1)" (its id …AddressType), "Address type".
    R('address.type', /\baddress ?type\b|\btype of (your )?address\b/, { kinds: CHOICE }),
    R(
      'address.line2',
      /address ?(line)? ?(2|two|ii)\b|\baddr(ess)? ?2\b|street ?(address)? ?2|\bapt\b|apartment|\bsuite\b|\bunit\b|\bbuilding\b|\bfloor\b|\bflat\b|address ?(complement|additional|cont)|complemento|adresszusatz/,
      {
        not: /line ?(1|one)|business unit/,
        kinds: TEXTISH,
        // "Which Building Services modules have you completed?" is not a flat number; "a full suite of services" is
        // not a suite; Stripe Demo's placeholder "185 Berry Street Suite 550" is a street-address example, not line 2.
        test: (desc, hit) => {
          if (
            /\b(street|st|ave(nue)?|road|rd|blvd|boulevard|drive|dr|lane|ln|way|court|ct|place|pl|parkway|pkwy)\b/.test(
              hit,
            ) &&
            !/\b(line ?2|addr(ess)? ?2)\b/.test(hit)
          )
            return false;
          if (/^\d+\s+[a-z]/.test(hit) && !/\b(line ?2|addr(ess)? ?2)\b/.test(hit)) return false;
          const words = hit.split(' ').length;
          return (
            /\baddress\b|\baddr\b/.test(hit) ||
            words <= 5 ||
            (words <= 8 && /\bapt\b|apartment|suite|complement/.test(hit))
          );
        },
      },
    ),
    R(
      'address.line1',
      /address ?(line)? ?(1|one|i)\b|\bfirst (address line|line of (your |the )?address)\b|\baddr(ess)? ?1\b|\bstreet\b|\baddress\b|\baddr\b|strasse|straße|hausnummer|direccion|\badresse\b|indirizzo|\bmorada\b|house ?(number|name|no)/,
      {
        not: /\bplan (on|to) work|e ?mail|\bip\b|\bweb\b|\burl\b|line ?(2|two|3|three)|\bcity\b|\bstate\b|zip|postal|country|same as|wallet|mac address|crypto/,
        kinds: TEXTISH,
        yieldsTo: ['address.line2', 'address.city', 'address.postalCode', 'exp.location'],
      },
    ),
    // Holiday Extras' "Where are you based? This role is office-based at our Kent campus…".
    R('location', /^where are you (currently |presently )?(based|located|living)\b/, {
      kinds: CHOICE.concat(['text']),
      not: /\brelocat|\b(and|or) (are|would|do|can|could|how|which|what)\b|\bcommut/,
    }),
    R(
      'location',
      /\blocation\b|city ?(and|&)? ?(state|country)|where are you (currently )?(based|located|living)|current (city|location|residence)|based in|place of residence|city of residence|where do you live|^residence$/,
      {
        // TPP's "Test Location" is where you would sit it. iCIMS's "Country/Region/Location" is a country; "Please explain your interest in New York." is an answer to write.
        not: /\b(role|position|job) (is )?based in\b(?!.*\bwhere\b)|\bcomfortable\b|preferred|desired|willing|relocat|office|prefer|which location|work location|job location|interested|position location|hope|want|open to|employer|company|organi[sz]ation|^countr(y|ies)\b|\b(test|interview|assessment|exam|event|venue|training|program(me)?) (centre |center )?location\b/,
      },
    ),
    R(
      'address.city',
      /\bcity\b|\btown\b|\bsuburb\b|\blocality\b|\bort\b|\bstadt\b|\bciudad\b|\bville\b|\bcitta\b|municipality|\bwohnort\b|address level 2/,
      // Fivetran's "Candidates must reside in the Greater New York City, NY area to be considered, do you meet these
      // requirements?".
      { not: /\bstate\b|zip|postal|birth|employer|company|organi[sz]ation|\bmust (reside|live|be based)\b/ },
    ),
    R(
      'address.state',
      // Paylocity's "Administrative Area", outside America: a county or a region.
      /\bstate\b|\bprovince\b|\bregion\b|\bcounty\b|\bterritory\b|\badministrative area\b|\badmin area\b|prefecture|bundesland|\bestado\b|\bprovincia\b|address level 1/,
      {
        // "State (If N/A, Select Other)" is the box; "State if you have…" asks you to say something. "Country/Region of
        // Residence" and "Country / Territory" are countries (Workday's "countryRegion" id is not).
        not: /united states|marital|\bpreferred region|\b(please|you|to) state\b|\bstate (your|which|whether|if(?! (n ?a|not applicable|applicable)\b)|why|how|what|the|any)\b|(?<!\bsection )\bcountr(y|ies) (or |and )?(region|territory|area)\b|\b(region|territory) (or |and )?countr(y|ies)\b/,
        // "Employer Location (City, State, Zip)"; Optiver's "Where are you currently studying? Please select a region
        // below."
        yieldsTo: ['exp.location', 'edu.studyRegion'],
      },
    ),
    R(
      'address.postalCode',
      /\bzip\b|zip ?code|\bzipcode|postal|post ?code|postcode|\bpin ?code\b|\bplz\b|postleitzahl|codigo postal|code postal|\bcap\b|\bcep\b/,
      // Not where you work: Oracle's "Northern Ireland Workplace Postcode for SPBP due to miscarriage".
      {
        yieldsTo: ['exp.location'],
        not: /\bworkplace\b|\b(work|employer s?|company|office|branch) (post ?code|postcode|zip|postal)\b/,
      },
    ),
    R('citizen', /^(are|is) you (a |an )?(\w+ ){0,3}(citizen|national)s?\b/, {
      kinds: ['select', 'radio', 'combo', 'combobox'],
      not: /\b(dual|other|another|any other|former|previous)\b/,
    }),
    // "Do you hold British citizenship?", "Do you have a UK passport?" (never a list of sanctioned countries).
    R(
      'citizen',
      /^(do|does) you (currently )?(hold|have|possess)( a| an)?( valid| current)? (\w+ ){0,3}(citizenship|nationality|passport)\b/,
      {
        kinds: ['select', 'radio', 'combo', 'combobox'],
        not: /\b(dual|other|another|any other|former|previous|second)\b|\b(any|one) of the following\b|\bcuba\b|\biran\b|\bnorth korea\b|\bsyria\b|\bcrimea\b|\bsanction/,
      },
    ),
    // ITAR / EAR US Person yes/no question ("Are you a U.S. Person under ITAR / EAR...").
    R(
      'citizen',
      /\b(are|is) you (a |an )?(u ?s|us|united states) person\b|\bu ?s person\b.*\b(itar|ear|export control)|\b(itar|ear|export control)\b.*\b(u ?s|us|united states) person\b/,
      {
        kinds: ['select', 'radio', 'combo', 'combobox'],
        test: (desc) => hasYesNoOptions(desc),
      },
    ),
    R(
      'nationality',
      /nationality|citizenship|citizen of|country of (citizenship|nationality)|staatsangehorigkeit|nacionalidad|\bnationalite\b|\bnazionalita\b/,
      { not: /other (countr|nationalit|citizenship)|\bdual\b|previous|\bformer|second (nationality|citizenship)/ },
    ),
    // "This position requires access to… U.S. export controls…" over "A United States citizen or national / Green Card
    // holder / refugee / asylee / None of the above": which kind of US person you are, from your nationality.
    // Astranis' "…complies with U.S. Government space technology export regulations, therefore will you state which…".
    R(
      'nationality',
      /\bexport (controls?|regulations?|laws?)\b|\bus persons?\b|\bitar\b|\bear\b|\bexport administration regulations?\b/,
      {
        kinds: CHOICE,
        test: (desc) =>
          (desc.options || []).some((o) => /\b(citizen|national|green card|permanent resid\w*)\b/i.test(o.text || '')),
      },
    ),
    R('address.country', /\bcountr(y|ies)\b|\bnation\b|\bland\b|\bpais\b|\bpays\b/, {
      not: /code|phone|dial|calling|(?<!\bcountr(y|ies) (or |and )?)\bregion\b|citizen|nationality|birth|issu|passport|origin|visa|other than|which countries|\btax\b/,
    }),

    // Work experience (gen.* become edu.* / exp.* from the surrounding section)
    R(
      'exp.reasonForLeaving',
      /^(\d+ )?(reason (for leaving|for departure|for termination|you left)|why did you leave (this|that|your previous) (job|role|position|employer|company))$/,
      {
        kinds: LONG_TEXT,
      },
    ),
    R(
      'exp.current',
      /currently (work|employed|working)|current(ly)? (job|role|position|employer)|i (currently )?work here|\bpresent\b|still (work|employed)|\bongoing\b|current$/,
      { kinds: ['checkbox'] },
    ),
    // "Is this your current employer?" (Yes/No) inside a work-history entry.
    R(
      'exp.current',
      /\b(is|was) this (your|my) current (employer|job|position|role|company)\b|\bdo you (still|currently) work here\b/,
      {
        kinds: CHOICE,
      },
    ),
    R(
      'exp.start',
      /\b(employment|job|work|position|role) (start|from|begin)(ning)? (date|month|year)\b|\bdate (of )?(employment|hire) (start|began)/,
      { not: /preferred|desired|earliest|availab|expected|when (can|could|would)/ },
    ),
    R('exp.end', /\b(employment|job|work|position|role) (end|to|finish|leaving) (date|month|year)\b/),
    R(
      'exp.location',
      /\b(employer|company|organi[sz]ation)( s)? (location|city|address)\b|\blocation of (the )?(employer|company)\b/,
    ),
    R(
      'gen.start',
      /^(start|from|begin|started|since)( date| month| year)?( (or )?(actual|expected|anticipated)( or (actual|expected|anticipated))?)?$|\bstart ?date\b|\bstart (month|year)\b|\bdate (from|started|joined|of joining)\b|\bfrom (date|month|year)\b|\bstarted\b|\bbegin date\b|\bdate from\b/,
      {
        // "From (Actual)" (Workday) is an entry's date; "Expected start date" is when you could start the job. Oracle's
        // "Veteran First Civilian Start Date" is a veteran's own.
        not: new RegExp(
          `when (can|could|would) you|availab|earliest|desired|preferred|^expected|\\bexpected (start|to start|from)\\b|can you start|internship|placement|programme|program\\b|\\bveteran|\\bmilitary\\b|\\bcivilian\\b|\\barmed forces\\b|\\bdischarge|\\bfrom the start date\\b|${NON_JOB_DATE.source}`,
        ),
      },
    ),
    R(
      'gen.end',
      /^(end|to|until|finish|till)( date| month| year)?( (or )?(actual|expected|anticipated)( or (actual|expected|anticipated))?)?$|\bend ?date\b|\bend (month|year)\b|\bdate (to|left|ended|of leaving)\b|\bto (date|month|year)\b|\bended\b|\bfinish date\b|\bdate to\b|\bleaving date\b/,
      {
        not: new RegExp(
          `open ended|\\b(percentage|average|marks?|grades?|score|results?|gpa|total|overall)\\b|\\bveteran|\\bmilitary\\b|\\bcivilian\\b|\\barmed forces\\b|\\bdischarge|${NON_JOB_DATE.source}`,
        ),
      },
    ),
    R(
      'exp.company',
      /\bcompany\b|employer|organi[sz]ation|\bfirm\b|business name|workplace|unternehmen|\bempresa\b|entreprise/,
      {
        not: /current|present|most recent|size|industry|website|\btype\b|e ?mail|phone|address|why|how|referr|recruit|agency|\burl\d*\b|linked ?in|do you|have you|are you|did you|related|know anyone|anyone at|family|relative|this company|our company|the company|interest|^if (yes|so|you)\b|^if\b.*\bselect\b|\bclubs?\b|\bsociet(y|ies)\b|deadlines?|\boffers?\b|post ?code|postal|\bzip\b/,
        // Paylocity's "Company Website" is a box beside the name, with an id ("workHistoryCompanyUrl0") that has the word too.
        notAny: /\b(company|employer|organi[sz]ation|firm)( s)? (web ?site|web ?page|url)\b/,
        // Insight Partners' checklist "External Organizations" [Out 4 Undergrad | WayUp | …] is never your employer.
        test: (desc) => desc.kind !== 'checkboxes',
      },
    ),
    R(
      'exp.title',
      /job ?title|\btitle\b|\bposition\b|\brole\b|designation|occupation|job name|berufsbezeichnung|\bpuesto\b|\bposte\b|job ?function/,
      {
        not: /^if you answered\b|\boffers?\b|appl(y|ied|ying)|current|present|most recent|interest|desired|preferred|preference|seeking|looking|recherch|souhait|\bgenre de\b|\blevel\b|\btype\b|salary|why|how|which|what|referr|for this|\bopen\b|vacancy|\bdo you\b|have you|are you|did you|\bcourse\b|book|song|thesis|project|paper|publication|prefix|salutation|honorific|description|summary|responsibilit|duties|\b(this|the) (position|role) (requires|involves|is|will|may)\b|\bthis is a (position|role)\b|export control|\bmodules?\b|\b(mr|mrs|ms|miss|mx)\b/,
        // "Module title" (id "mod_title_1"), "Dissertation title": not a job.
        notAny: /\bmodules?\b|\bdissertation\b|\bthesis\b/,
        // Pinpoint's "2nd preference" / "3rd preference" job-alert comboboxes are not your job history.
        test: (desc) =>
          !hasHonorificOptions(desc) &&
          !/\b(1st|2nd|3rd|first|second|third|other|additional) (choice|preference)\b|\bjob alerts?\b|\bother roles?\b/i.test(
            (desc.signals && (desc.signals.section || desc.signals.group)) || '',
          ),
      },
    ),
    R(
      'job.achievements',
      /\b(top (two|2)|two most (notable|important)) (exceptional )?(academic (and or |or |and )?)?(professional )?(accomplishments|achievements)\b/,
      {
        kinds: LONG_TEXT,
        not: /\b(not on|outside|beyond|without|excluding|only|words|characters|employer|company|last role|current role|previous role)\b/,
      },
    ),
    R(
      'gen.description',
      /description|responsibilit|\bduties\b|achievement|accomplishment|what did you do|role summary|key (tasks|work)/,
      { kinds: LONG_TEXT, yieldsTo: ['job.achievements'] },
    ),

    // Long-form text
    R('coverLetter', /cover ?letter|motivation(al)? letter|letter of motivation|anschreiben|lettre de motivation/, {
      kinds: LONG_TEXT,
    }),
    R(
      'summary',
      /\bsummary\b|about (you|yourself|me)\b|tell (us|me) (a (little|bit) )?about yourself|introduce yourself|\bbio\b|biography|personal statement|professional (profile|summary)|career (objective|summary)|\bobjective\b/,
      {
        // "Tell us something about yourself that we can't find on your resume" wants something new, Balfour Beatty's "Tell us
        // about yourself and what makes you a great fit for this position?" more than your summary.
        not: /\band (why|how|what) \b|linked ?in|url|link|git|photo|picture|image|\bname\b|role summary|job summary|(not|can t|cannot|won t|isn t|wouldn t) (\w+ ){0,3}(on|in|from) (your |the )?(cv|resume)|\bbeyond (your |the )?(cv|resume)/,
        kinds: LONG_TEXT,
      },
    ),
    R(
      'job.languageMonths',
      /^how (much|many months( of)?) experience (in|with|using) .+ (do you have|have you had)$|^how many months( of)? experience (do you have|have you had) (in|with|using) .+$/,
      {
        kinds: ['select', 'radio', 'combo', 'combobox', 'text', 'number'],
        test: (desc, text) => /\b(programming language|coding language)\b/.test(text) || /\bmonths\b/.test(text),
        not: /\b(and|or|total|paid|commercial|professional|full time|years)\b/,
      },
    ),
    R('job.strongestLanguage', /^(what is your |your )?strongest (coding|programming) language$/, {
      kinds: [...CHOICE, 'text'],
    }),
    R(
      'job.interviewLanguage',
      /^(what is your |your )?preferred (coding|programming) language (to use )?for (technical )?interviews?( questions)?$/,
      { kinds: [...CHOICE, 'text'] },
    ),
    R('job.technicalStrengths', /^what are your strongest (programming|coding) languages and technical areas\b/, {
      kinds: LONG_TEXT,
      not: /\b(why|explain|describe|rate|rank|project|years|example of)\b/,
    }),
    R(
      'job.departments',
      /^area of interest in (software )?engineering$|^what type of engineering role are you interested in$|^which type of engineering work are you most excited to do( at .+)? select your (first|second) choice$/,
      { kinds: CHOICE },
    ),
    R(
      'job.departments',
      /^(which|what|in which) departments?( s)? (are you|would you be) (most )?interested in( at | interning|$)|^(preferred departments?|department preference|if you have a preferred department or discipline please state it here)$/,
      {
        kinds: [...CHOICE, ...LONG_TEXT],
        not: /\b(why|rank|second|third|explain|describe|previous|prior|worked|other|not|besides|excluding)\b/,
      },
    ),
    R('job.placementType', /^what type of placement are you looking for$|^(preferred )?placement type$/, {
      kinds: CHOICE,
    }),
    R(
      'job.employmentType',
      /^(desired employment|preferred employment type|what type of employment are you (seeking|looking for))$/,
      { kinds: CHOICE },
    ),
    R(
      'job.nightsWeekends',
      /^(are you|would you be) (willing and able|able and willing|available) to work nights and weekends$/,
      { kinds: CHOICE },
    ),
    // IMC offers a checklist of libraries. Only match options named in the applicant's own skills.
    R('skills', /\bwhich (of the following )?(machine learning |software |programming )?libraries\b/, {
      kinds: CHOICE,
      not: /\b(favou?rite|preferred|most|best|strongest|primary|interested|learn|rate|rank)\b/,
    }),
    R(
      'skills',
      /\b(programming|coding|scripting|computer|software) languages?\b|\b(languages?|technologies|tools|frameworks) (and|or|&) (frameworks|tools|technologies|libraries)\b|\bwhich (of the following )?(technologies|tools|frameworks|programming)|\b(programming|coding) (experience|skills|knowledge) (with|in) (any of )?the following\b/,
      // "Which languages do you use?" wants the list; "your favourite language" wants one answer.
      {
        kinds: ['text', 'textarea', 'select', 'radio', 'checkboxes', 'combo', 'combobox'],
        // Ellipsis Labs asks for a code sample in any programming language, Acturis for the details of one you know in
        // depth, and which one you would like to work with.
        notAny: CODE_EXERCISE,
        not: /\bin depth\b|\bplease (provide|give) (further |more )?details\b|\bwould you (like|prefer|want)\b|\brate your|\brank your\b|years|favou?rite|\bbest\b|primary|\bmain\b|strongest|\bmost\b|\bprefer\w*|\blevel\b|how (proficient|experienced|comfortable|much|long)/,
      },
    ),
    // Not "Please disclose whether AI tools were used…" or "…which teams may be the best fit based on your skill set
    // … anything else you'd like to note".
    // Nor an essay that mentions them ("Describe a product you built… the tech stack used", "What unique skills would
    // you bring?") or a kind of them the list doesn't say ("What are some AI specific technologies…?"): the AI's.
    // Nor Ashby Notion's numeric rating "rank your proficiency in Swift from 1 - 10", Lever Veeva's "Which part of the
    // tech stack are you most interested in", or Wikipedia's nav checkbox "Tools".
    // Nor Squarepoint's "Please select the track that you feel best aligns with your skills and interests".
    // ("Skills and experience" over a list to tick is still a list of skills.)
    R(
      'skills',
      /^((your|key|relevant|technical|professional) ){0,2}(skills and experiences?|experiences? and skills)$/,
      {
        kinds: CHOICE,
      },
    ),
    R('skills', /\bskills?\b|technologies|tech(nical|nology)? stack|competenc|expertise|\btools\b|proficienc(y|ies)/, {
      kinds: ['text', 'textarea', 'select', 'radio', 'checkboxes', 'combo', 'combobox'],
      notAny: CODE_EXERCISE,
      // Weiss' "Programming skills: Python" asks how well, Beltways' "List relevant experience and skills" for more.
      not: /\bexperiences? and skills\b|\bskills and experiences?\b|^(programming|coding|technical|software|computer) skills? (?!(list|summary)$)\S+$|\bwhy\b|\bhow your\b|\bgood fit\b|\b(aligns?|suits?|fits?|match(es)?) (best )?(with |to )?your\b|\bhope to (develop|gain|learn|build)\b|\bwords? (minimum|maximum|limit|max)\b|language|\bdo you\b|have you|rate your|\brank your\b|\bfrom 1\b|\bscale of\b|\bmost interested\b|\bwhich part\b|years|\blevel\b|how (proficient|experienced|comfortable|much|long)|\bwhether\b|\bdisclose\b|\bai tools\b|\banything else\b|\bfeel free\b|\bbest fit\b|^(please )?(describe|tell (us|me)|explain|share|walk us through|give (us )?an example)\b|\bwould you bring\b|\bunique\b|\byou (built|developed|created|designed|made)\b|\b(ai|ml|machine learning|cloud|web|mobile|front ?end|back ?end|devops|security)( specific)? (technologies|tools|skills)\b/,
    }),
    R('languages.preferred', /^preferred language$|^(preferred )?language (of|for) (correspondence|communication)s?$/, {
      kinds: CHOICE.concat(LONG_TEXT),
    }),
    R(
      'languages',
      /languages? (spoken|you speak|proficienc|known|fluency)|which languages?\b|spoken languages|^languages?$|language skill|languages do you speak|\blanguages?\b.*\b(fluent|fluency|speak|proficient)\b|\bfluent in\b|\b(additional|other|foreign) languages?\b|\b(do|can) you speak\b|\bspeak (\w+ )?(at a |to a )?(fluent|native|business|professional)\b|\b(able to|can you) (fluently )?speak\b|\b(able to|can you) (read|write|communicate)( (and|or) \w+)?( in)? fluent(ly)?\b|\bfluently speak\b|\b(first|primary|native|main|mother) (language|tongue)\b/,
      { not: /programming|coding|scripting|computer|software/ },
    ),
  ];

  // Standard HTML autocomplete tokens -> [type, part].
  // prettier-ignore
  const AUTOCOMPLETE = {
    name: ['name.full'], 'honorific-prefix': ['name.prefix'], 'given-name': ['name.first'],
    'additional-name': ['name.middle'], 'family-name': ['name.last'], nickname: ['name.preferred'],
    email: ['email'], username: ['account.username'],
    'new-password': ['account.password'], 'current-password': ['account.password'],
    'organization-title': ['job.currentTitle'], organization: ['exp.company'],
    'street-address': ['address.street'], 'address-line1': ['address.line1'], 'address-line2': ['address.line2'],
    'address-level2': ['address.city'], 'address-level1': ['address.state'],
    country: ['address.country'], 'country-name': ['address.country'], 'postal-code': ['address.postalCode'],
    'cc-name': ['cc.name'], 'cc-given-name': ['cc.name', 'first'], 'cc-additional-name': ['cc.name', 'middle'],
    'cc-family-name': ['cc.name', 'last'], 'cc-number': ['cc.number'], 'cc-exp': ['cc.exp'],
    'cc-exp-month': ['cc.exp', 'month'], 'cc-exp-year': ['cc.exp', 'year'], 'cc-csc': ['cc.cvc'], 'cc-type': ['cc.type'],
    bday: ['dob'], 'bday-day': ['dob', 'day'], 'bday-month': ['dob', 'month'], 'bday-year': ['dob', 'year'],
    sex: ['eeo.gender'], url: ['links.website'],
    tel: ['phone'], 'tel-national': ['phone.national'], 'tel-country-code': ['phone.countryCode'],
    'tel-area-code': ['phone', 'area'], 'tel-local': ['phone', 'local'],
    'tel-local-prefix': ['phone', 'localPrefix'], 'tel-local-suffix': ['phone', 'localSuffix'],
    'tel-extension': ['contact.other'],
  };

  Object.assign(P, {
    AUTOCOMPLETE,
    CARD_HOST_RE,
    RULES,
    hasCardHint,
    isAcknowledgement,
    isOptIn,
    offers: (text) => offers(U.normalize(text)),
    noOffer,
    consentsAbroad,
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
