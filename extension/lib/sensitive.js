/*
 * JobToFill — which questions are private, in one place: what may be sent to the AI, shown on a sheet, kept in a
 * snapshot or learned all ask here.
 *   kindOf(item)              { kind, legal, health, guided }: 'secret' (passwords, card and bank details), 'optin'
 *                             (marketing and talent pools), 'identity', 'eeo', 'consent', 'legal', 'health', or null
 *   category(item)            its kind alone
 *   isPrivate(item, answer)   is the answer to it the person's own business? The kinds above that say something of them
 *                             (a consent says nothing), and an answer that looks like an ID number whatever it is under
 *   refersBack(question)      is it about the answer to the question before it ("If yes, please give details", "Why?")?
 *   idLike(text)              does it look like an ID number, or a date of birth?
 *   withoutDetails(text, …)   a CV's words without its lines of personal details
 *
 * An item is a question as the page asks it: { question, help, section, context, kind, options, required, type (or
 * guess: { type }), follows }. Only `question` is needed. `type` is what the rules made of it (lib/fields-rules.js): it
 * decides before any wording. `follows` is the question before it, an item too, with its own `follows`: a detail box
 * ("Please explain") is as private as the question it is about, however many steps back.
 *
 * The lists are of words, so they miss some; what is built on them doesn't lean on a word being there: an answer whose
 * question no rule knows isn't passed on with the next one (decide.follows), and a lone tick box in a language nobody
 * here reads is never the AI's.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;
  const norm = (s) => U.normalize(s);

  /** One pattern of whole words out of several lists, over normalised text (no accents, no punctuation). */
  const words = (...lists) => new RegExp(`\\b(?:${lists.join('|')})(?![\\p{L}\\p{N}])`, 'u');

  // "Number", as it follows the name of an ID: never the "no" of "Yes: require a visitor visa. No: may enter without".
  const NO = '(?:numbers?|num|nr|no(?=$| (?:required|optional|if|as|on|for|from|and|or|\\d)\\b))';

  // Passwords, card and bank details, and the answers that reset them.
  const SECRET = words(
    'password|passcode|passphrase|sort code|routing number|iban|cvv2?|cvc2?|name on card|cardholder|ifsc|memorable (?:word|name|place|date|information|answer|phrase)',
    `account ${NO}|bank (?:account|details|name|sort code|(?:branch )?(?:code|address))`,
    '(?<!(?:identity|identification|id|student|membership|library|national|residence|green|loyalty|cscs) )card number|(?:credit|debit|payment) card|card (?:security code|verification (?:code|number|value)|expiry|expiration)|security code',
    '(?:bic|iban) (?:code|number|(?:and |or )?swift)|swift (?:bic|number)|pin number|\\d digit pin',
    'security (?:answer|word|phrase)|secret (?:question|answer|word)|(?:answer to|your) (?:your |the |a )?security questions?|mother s maiden name|first pet|one time (?:pass ?)?(?:code|word)|verification code|otp',
    // The same in German, French, Spanish, Italian, Dutch, Portuguese, Polish and the Nordic languages.
    'passwort\\w*|kennwort|bankverbindung|bankleitzahl|kontonummer|bankkonto|kreditkarte\\w*',
    'mot de passe|carte (?:bancaire|de credit)|coordonnees bancaires|compte bancaire|numero de compte|code (?:secret|confidentiel)|rib',
    'contrasena|cuenta bancaria|numero de cuenta|datos bancarios|tarjeta (?:de (?:credito|debito)|bancaria)',
    'conto (?:corrente|bancario)|coordinate bancarie|carta di credito|wachtwoord|rekeningnummer|bankrekening\\w*|bankgegevens|creditcard\\w*',
    'palavra passe|conta bancaria|dados bancarios|cartao de credito|haslo|numer (?:konta|rachunku)|losenord|adgangskode|bankkonto',
  );
  const SECRET_ALONE =
    /^((your|enter|enter your|new|confirm|confirm your|choose a) )?(pin|bic|bank|security questions?( \d)?|swift code|(authentication|activation|access|login|confirmation) code)( required)?$/;

  // ID numbers, and what else identity is checked by: the date and place of birth.
  const ID_NUMBER = `(?:(?:national|personal|government|citizen|civil|tax) )?(?:identity|identification|id)(?: card| document)? ${NO}`;
  const IDENTITY = words(
    `(?:national insurance|ni|social security|social insurance|sin|nhs|medicare|national health) ${NO}|national insurance|social security|ssn|nino`,
    `passport (?:(?:and |or )?(?:national )?(?:id|identity)(?: card)? ${NO}|id(?! card)|${NO}|details|expiry|expiration|issue)|passport (?:book|card) ${NO}|(?:passport|identity card|id card|visa|permit) .{0,40}(?:its|the|your) ${NO}`,
    `(?:national|government|government issued|citizen|state issued) id|(?<!(?:job|requisition|req|vacancy|posting|position|role|project|order|reference|application) )${ID_NUMBER}`,
    `tax (?:id|identification|reference|payer|file|${NO})|taxpayer (?:id|identification|reference|${NO})|utr|(?:tin|ein|itin|tfn|pan|aadha+r|voter id|uan|epic|bsn|nif|nie|dni|cpf|rfc|rut|cuit|cuil|curp|nric|cpr|hkid|ahv|avs|ppsn?|brp|cas|cos|sevis|i 94|alien(?: registration)?|uscis|green card|home office(?: reference)?) ${NO}|aadha+r|nric|pan card|emirates id`,
    `ucas (?:personal )?(?:id|identifier|${NO})|uln|husid|(?:hesa|roll|gateway) (?:id|${NO})|unique (?:learner|pupil|taxpayer) (?:id|identification|reference|${NO})`,
    `(?:student|matriculation|matric|enrol+ment|registration|membership|member|candidate|applicant|employee|staff|personnel|payroll|licen[cs]e|visa|immigration|residence permit|work permit|home office|biometric residence permit|certificate of sponsorship) (?:id|reference|${NO})|share code|biometric residen(?:ce|t) (?:permit|card)`,
    'date of birth|birth ?date|dob|d o b|(?:year|month|day|place|country|city|town) of birth|birth ?(?:place|day|year)|(?:were|was) you born|you were born',
    // The same in the other languages.
    'personalausweis\\w*|(?:pass|ausweis|aufenthaltstitel|sozialversicherungs|rentenversicherungs) ?(?:nummer|nr)|reisepass(?:nummer)?|steuer ?(?:id|nummer|identifikationsnummer|identnummer)|fuhrerscheinnummer|matrikelnummer|geburts(?:datum|tag|jahr|ort|land|name)|wann (?:sind sie|bist du|wurden sie) geboren',
    '(?:numero|n|no) (?:de |d )?(?:securite sociale|passeport|identite|identification|fiscal|etudiant|carte d identite|titre de sejour|permis)|carte d identite|titre de sejour|securite sociale|(?:date|lieu|pays|annee|ville) de naissance|quand etes vous ne',
    'numero (?:de )?(?:la )?(?:seguridad social|pasaporte|identificacion|identidad|afiliacion|documento|matricula|dni|nie|nif|cedula)|numero fiscal|documento (?:nacional )?de identidad|cedula|(?:fecha|lugar|pais|ano) de nacimiento|cuando naciste',
    'codice fiscale|numero (?:di )?(?:passaporto|carta d identita|documento|previdenza|matricola|patente)|carta d identita|(?:data|luogo|anno|paese) di nascita|nato a|nata a',
    'burgerservicenummer|bsn nummer|paspoort(?:nummer)?|identiteits(?:bewijs|kaart|nummer)\\w*|rijbewijsnummer|studentnummer|personeelsnummer|geboorte(?:datum|plaats|jaar|land)',
    'data de nascimento|local de nascimento|bilhete de identidade|pesel|numer (?:pesel|paszportu|dowodu)|data urodzenia|miejsce urodzenia|personnummer|fodselsnummer|fodelsedatum|fodselsdato|cpr nummer|passnummer',
  );
  // Whether you hold one is a fact about you like a right to work, not what is on it: Lloyds' "Will you hold a valid and in
  // date passport or national identity card prior to June?".
  const HOLDS =
    /^(?!.*\b(numbers?|no|details|reference|nummer|nr|numero|n|enter|provide|upload)\b)((do|will|would|have|can|are) you\b.{0,50}\b(hold|have|got|possess|bring|own|show)\b.{0,60}\b(passports?|(identity|id) (cards?|documents?))\b|(haben sie|hast du|besitzen sie|besitzt du)\b.*(reisepass|personalausweis)\b|(avez vous|possedez vous|as tu)\b.*\b(passeport|carte d identite)\b|(tiene|tienes|posee)\b.*\b(pasaporte|documento de identidad)\b|(ha|hai|possiede|e in possesso di)\b.*\b(passaporto|carta d identita)\b|(heeft u|heb je|bezit u)\b.*\b(paspoort|identiteits(kaart|bewijs))\b)/;
  const IDENTITY_ALONE =
    /^((your|enter your|enter|what is your|please enter your) )?(passport|(national |personal )?(id|identification)( card| document)?|identity (card|document)|brp|biometric residence permit|birthday|tin|ein|pan|bsn|nif|nie|dni|cpf|rg|rfc|rut|curp|tax code|pasaporte|passeport|passaporto|ausweis|(card )?expir(y|ation)( date)?)( required| optional)?$/;

  // Diversity monitoring (the profile's to answer, in Voluntary disclosures).
  const EEO = words(
    'gender(?! (?:lens|pay gap|equality))|sex|ethnic\\w*|race|racial|sexual orientation|sexuality|religio\\w*|faith|disabilit\\w*|disabled|veteran|military service|transgender|lgbt\\w*|pronouns?|marital|pregnan\\w*|caring responsibilit\\w*|carer|free school meals|socio ?economic|social mobility|household earner|first generation|parents? (?:or guardians? )?(?:have|has|went|attended|completed|education|degree|occupation)|(?:either|both|one|any) of (?:your )?parents|parents? or guardians?|type of school|school did you (?:mainly )?attend|diversity|equal (?:employment )?opportunit\\w*|eeo|demographic|hispanic|latin[aox]|age range|age group|neurodiver\\w*|refugee|asylum|care leaver|been in care|bursary|(?:employee resource|affinity) groups?|(?:interested in|apply(?:ing)? (?:for|to)|eligible for) (?:our |the |a )?women(?: s)?',
    'social (?:class|background|grade)|working class|civil partner\\w*|(?:are|is|were) (?:you|your partner) (?:\\w+ )?(?:married|single|divorced|widowed)|married|marriage|relationship status|dependants?(?! visa)|(?:any|your|have|of) dependents|dependent (?:child\\w*|relatives?|adults?|parents?)',
    '(?:do you have|have you (?:got|any)|how many|number of|your|any) (?:\\w+ )?(?:children|kids)|are you (?:an? |the )?(?:\\w+ )?(?:parent|guardian|caregiver|mother|father)|(?:maternity|paternity)|childcare (?:responsibilit\\w*|commitments|needs)',
    '(?:your |main |primary )(?:parents?|guardians?|mother|father|household|carers?)(?: s)? .{0,40}(?:occupation|job|profession|earn\\w*|qualification|income|degree|education|university)|parents?(?: s)? (?:\\w+ )?(?:occupations?|jobs?|profession|income)|parental (?:occupation|education)|household income|(?:main|highest|primary) (?:household )?(?:income )?earner|occupation of (?:your|the) (?:main|parents?|mother|father|household)\\b.*|first in (?:your|my) (?:immediate )?family|widening participation|pupil premium|care experienced?|looked after child|time in care',
    '(?:state|private|independent|fee paying|grammar|comprehensive) (?:funded |run )?(?:secondary )?schools?',
    'caste|skin (?:colou?r|tone)|colou?r of your skin|(?:person|people|woman|women) of colou?r|protected (?:characteristics?|groups?|class\\w*)|(?:cultural|ethnic|mixed|racial|national|family|your) (?:heritage|origins?)|(?:cultural|racial|migration|community) background|national identity(?! (?:cards?|documents?|numbers?|no)\\b)|country of origin|ancestry|indigenous|aboriginal|torres strait|first nations|tribal',
    '(?:identify|belong|part|member|from) .{0,40}under ?represented',
    '(?:religious|philosophical|political|spiritual) (?:beliefs?|opinions?|views?|affiliations?)|beliefs? systems?|(?:and|or) beliefs?|trade union|union member\\w*',
    'gay|lesbian|bisexual|heterosexual|queer|intersex|non binary|cisgender|(?:gender|sexual) (?:identity|preference)|trans(?! (?:atlantic|pacific|national|continental)\\b)',
    'armed forces|military (?:status|spouse|background|family|reserv\\w*|connection)|reservist|ex (?:forces|military)|served in the (?:military|army|navy|forces)',
    'learning (?:difficult\\w*|differences?)|dyslexi\\w*|dyspraxi\\w*|dyscalculi\\w*|autis\\w*|adhd|asperger\\w*|neuro ?(?:divergen\\w*|typical\\w*|developmental)|deaf|are you (?:\\w+ )?blind|blind (?:or|and) (?:partially|visually)|(?:hearing|visual|visually|mobility|sight) impair\\w*',
    'how old are you|(?:what is )?your age|age (?:bracket|band|category)',
    'are you (?:an? )?(?:woman|man|female|male)|live with (?:a|your) partner|single parent|estranged|low income (?:background|family|household)|(?:parents?|guardians?|mother|father|carer) .{0,30}(?:for work|for a living)',
  );
  // "Which of the following do you most identify with?", but not "Which of our values do you identify with most?".
  const IDENTIFY =
    /^(?!.*\b(values?|principles?|leaders?|brands?|quotes?|mission|culture|characters?|purpose)\b)(.*\b(do|would|did) you (\w+ ){0,3}identify( (as|with|yourself)\b|$)|.*\bi (\w+ ){0,2}identify as\b|.*\bself identif\w*|.*\bhow you identify\b|.*\bwhich of the following\b.{0,40}\bidentify\b)/;
  const EEO_ALONE =
    /^((your|current|my) )?(age|(what are your )?beliefs?|orientation|heritage|children|dependents|partner status)( \d+)?( required| optional)?$/;
  // The same in the other languages (normalised: no accents). (French "quel genre de missions" is "what kind of".)
  const EEO_INTL = words(
    'geschlecht\\w*|ethnisch\\w*|herkunft|schwerbehinder\\w*|behinderung\\w*|behindert\\w*|gleichgestellt|schwanger\\w*|religion\\w*|konfession|sexuelle orientierung|familienstand|verheiratet|(?:haben sie|hast du|anzahl|ihrer?|wie viele) (?:\\w+ )?kinder|unterhaltspflicht\\w*|weltanschauung|hautfarbe|migrationshintergrund|anrede|wie alt',
    'sexe|genre(?! (?:de|d|of)\\b)|origines? (?:ethnique|sociale)s?|ethnique|handicap\\w*|orientation sexuelle|rqth|civilite|situation (?:familiale|maritale|matrimoniale)|etat civil|celibataire|(?:etes vous|es tu) marie|enceinte|(?:avez vous|as tu|nombre d|combien d) (?:des )?enfants|enfants a charge|croyances?|couleur de peau|appartenance (?:ethnique|religieuse|syndicale)|tranche d age|quel age',
    'genero|sexo|etnia|raza|origen (?:etnico|social)|discapacidad|minusvali\\w*|orientacion sexual|estado civil|esta casad[oa]|embarazad[ao]|(?:tiene|tienes|cuantos|numero de) (?:\\w+ )?hijos|cargas familiares|creencias|color de (?:la )?piel|que edad|rango de edad|cuantos anos tiene\\w*|diversidad',
    'genere(?! di\\b)|sesso|disabilita|disabile|invalidita|categori[ae] protett[ae]|legge 68\\w*|orientamento sessuale|stato civile|coniugat\\w*|sposat[oa]|incinta|(?:ha|hai|quanti|numero di) (?:dei )?figli|credo religioso|convinzioni (?:religiose|personali|politiche)|razza|colore della pelle|quanti anni ha\\w*',
    'geslacht|etniciteit|etnische\\w*|afkomst|(?:arbeids)?beperking|seksuele (?:orientatie|geaardheid|voorkeur)|burgerlijke staat|gehuwd|getrouwd|zwanger|(?:uw|je|jouw) geloof|(?:heeft u|heb je|hoeveel|aantal) kinderen|geloofsovertuiging|levensovertuiging|huidskleur|genderidentiteit|leeftijd|migratieachtergrond|afstand tot de arbeidsmarkt|aanhef',
    'diversit[ae]t?|diversiteit|deficiencia|pcd|filhos|raca|cor da pele|identidade de genero|orientacao sexual|plec|niepelnosprawn\\w*|stan cywilny|wyznanie|orientacja seksualna|kjonn|funktionsnedsattning|funktionsvariation|etnicitet|sexuell laggning|seksuell legning|sivilstand|civilstand',
  );
  // A view on one of those subjects, not where you stand yourself: "What does diversity mean to you?", "How would you
  // promote inclusion in your team?", "Tell us why mental health matters in the workplace".
  const A_VIEW = new RegExp(
    [
      '\\bwhat (?:does|do) (?!your\\b).{2,60} mean to you\\b|\\bwas bedeute[nt]? .{2,60} fur (?:sie|dich)\\b|\\bque signifie .{2,60} pour (?:vous|toi)\\b|\\bque (?:significa|representa) .{2,60} para (?:usted|ti|voce)\\b|\\bcosa significa .{2,60} per (?:lei|te)\\b|\\bwat betekent .{2,60} voor (?:u|jou|je)\\b',
      '\\b(?:promot|champion|foster|contribut|advanc|improv|encourag|build|embrac|support)\\w* (?:\\w+ ){0,4}(?:diversity|diverse|inclusion|inclusive|equality|equity|social mobility)\\b',
      '\\bwhy (?:\\w+ ){0,4}(?:diversity|inclusion|equality|social mobility|mental health) .{0,40}\\b(?:matters?|important|valuable)\\b',
      '\\bwhy (?:is|are) (?:\\w+ ){0,4}(?:diversity|inclusion|equality|social mobility|mental health)\\b',
    ].join('|'),
  );
  const THE_SUBJECT = /\b((gender|racial) (equality|equity)|diversit\w*|diverse|diversidad|mental health)\b/g;
  const EEO_INTL_ALONE = /^((ihr|dein|su|tu|uw|je|votre) )?(alter|age|edad|eta|geloof|kon|idade|wiek)$/;
  // "Male / Female / Non-binary", "White / Black / Asian", "Mr / Mrs / Ms": monitoring questions whatever the label says.
  const EEO_OPTIONS =
    /\b(male|female|non binary)\b.*\b(male|female|non binary)\b|\bwhite\b.*\b(black|asian)\b|\bmr\b.*\b(mrs|ms|miss)\b|\bherr\b.*\bfrau\b|\bfrau\b.*\bherr\b|\b(monsieur|madame)\b.*\b(monsieur|madame)\b|\b(mannlich|weiblich)\b.*\b(mannlich|weiblich)\b|\b(homme|femme)\b.*\b(homme|femme)\b|\b(hombre|mujer)\b.*\b(hombre|mujer)\b|\b(uomo|donna|maschio|femmina)\b.*\b(uomo|donna|maschio|femmina)\b|\b(man|vrouw)\b.*\b(man|vrouw)\b.*/;

  // Declarations, consents, typed signatures and AI-use disclosures ("Please disclose below whether AI tools were used").
  const CONSENT =
    /^(i |by (ticking|checking|clicking|submitting|signing)|please (confirm|acknowledge|tick|check) (that )?(you (have )?(read|understand|agree|consent|accept|acknowledge))|acknowledg|agree|consent)|\b(i (hereby )?(confirm|agree|consent|acknowledge|accept|certify|declare|understand|authori[sz]e|attest)|declaration|signature|e ?signature|sign (here|below)|privacy (notice|policy|statement)|terms (and|&) conditions|terms of use|data protection|gdpr|i have read|ai (usage )?policy|true (and|&) (accurate|complete|correct)|accurate (and|&) complete|information (that )?i (have )?(provided|given|supplied|submitted|entered) (is|are|was) (true|accurate|correct|complete)|(disclose|declare|confirm|state|tell us) (below )?(whether|if|how) (any )?(ai|artificial intelligence|generative ai|chatgpt|llms?)( tools?)? (was|were|has been|have been)? ?used)\b/;

  // Bare retail, SMS, WhatsApp, newsletter and checkout-wallet opt-ins (never sent to AI under any setting, even
  // without "I agree" or checkbox kind): Shopify's "Email me with news and offers" / "Text me with news and offers" /
  // "Save my info for faster checkout", Ashby's bare "WhatsApp" / "SMS" radios, Mailchimp's opt-out.
  const RETAIL_OPT_IN =
    /\b(e ?mail|text|sms|whats ?app|notify|contact|message|send) me\b.{0,45}\b(news|offers|updates|deals|promotions?|discounts?|releases?|events?|products?|marketing|alerts?)\b|\b(news|offers|deals|promotions?|discounts?) (and|&) (news|offers|updates|deals|promotions?|discounts?|events?)\b|\b(save (my|this|your) (info|information|card|details|payment)|remember me|create an account)\b.{0,35}\b(faster checkout|next time|future (orders?|purchases?|checkouts?))\b|\b(keep me (up to date|updated|informed)|sign me up|stay in touch|subscribe|unsubscribe)\b|\b(don t|do not) want to receive (e ?mails?|messages?|updates?|offers?|marketing|newsletters?)\b|\b(receive|send me|opt in|contact me|notify me|message me|text me|updates?|alerts?|notifications?|messages?)\b.{0,25}\b(sms|whats ?app|text messages?)\b|\b(sms|whats ?app)\b.{0,25}\b(opt in|consent|updates?|alerts?|notifications?|messages?|marketing|offers|promotions?)\b|\btext offers\b/;
  const CHANNEL_OPT_IN =
    /^(sms|text messages?|whats ?app|newsletter|marketing|promotions?|offers|job alerts?)( (opt in|consent|updates|notifications|messages))?$/;
  // What asks for it, where the question is a list or a pair of radios.
  const OPT_IN_ASK =
    /\b(agree|consent|allow|permit|can we|may we|would you like|do you want|happy to|receive|opt in|sign (me |you )?up|subscribe|add me|contact(ed)? (me|you)|retain|keep me|stay in touch|send me|(ich )?mocht(e|en sie|est du)|souhaite[rz]?|voulez vous|desea|quier(o|es?)|vuo(i|le)|desider[oai]|wil(t u| je| graag)|deseja)\b/;

  // Legal and regulatory history. (Conviction is what a trader has in an idea, judgement what a test measures.)
  const LEGAL = words(
    'convict(?:ed|s)?|convictions|(?:criminal|unspent|spent|prior|previous|past|any|no|ever|a) conviction(?! (?:in|about|that|trade|idea|on|behind))|criminal(?! (?:law|justice|litigation|defen[cs]e|psychology|court))|offen[cs]es?|felon\\w*|misdemeanou?rs?|arrest\\w*|caution(?:s|ed)?|plead\\w*|pled|nolo|bankrupt\\w*|insolven\\w*|(?:court|civil|unsatisfied|unpaid|outstanding|money|default|any) judge?ments?|judge?ments? (?:against|entered|or liens?|and liens?|liens?|or debts?)|ccjs?|liens?|bond(?:ing)? company|disciplinary|disciplined|sanction\\w*|suspend\\w*|revok\\w*|regulat(?:or|ory) (?:authority|body|action)|finra|controlled functions?|functions? held|political (?:contributions?|donations?)|broker or dealer|form u ?4|registered representative|securities licen[cs]es?|lie detector|polygraph|drug (?:test|screen)\\w*|background (?:check|screen)\\w*|credit (?:check|history)|debarred|dismissed|discharged from|(?:discharged )?(?:or )?asked to resign|export (?:control\\w*|(?:administration )?regulations?|administration controlled)|itar',
    '(?:under|subject (?:of|to)|pending|ongoing|been) (?:\\w+ ){0,4}investigat\\w*|investigated (?:by|for)|(?:pending|criminal|outstanding) charges?|(?:been|were|was) (?:\\w+ )?charged|charged with|prosecut\\w*|court (?:orders?|proceedings?)|legal proceedings?|county court|prison|custodial|points on your (?:driving )?licen[cs]e|(?:owe|unpaid|outstanding) (?:any )?debts?|lawsuits?|party to (?:\\w+ ){0,2}(?:litigation|lawsuit|legal)|been sued|(?:pending|current|any) litigation',
    '(?:been|were|was|got|get) (?:\\w+ ){0,3}(?:fired(?! up)|sacked|let go|expelled|struck off|disqualified)|expelled|terminated (?:for|from|by)|(?:been|were|was) (?:\\w+ ){0,2}terminated|(?:gross )?misconduct|accused of|(?:illegal|illicit) (?:drugs?|substances?)|drug use|controlled substances?|debt relief|voluntary arrangement',
    '(?:refused|denied) (?:an? )?(?:\\w+ )?(?:visa|entry|leave to)|visa (?:\\w+ ){0,3}(?:refused|denied|rejected)|deport\\w*|overstay\\w*|immigration (?:offen\\w*|breach\\w*|violation\\w*)',
    'vorstraf\\w*|vorbestraft|strafverfahren|strafrechtlich\\w*|straftat\\w*|fuhrungszeugnis|ermittlungsverfahren|verurteil\\w*|insolvenz\\w*',
    'casier judiciaire|condamn\\w*|infractions?|poursuites (?:penales|judiciaires)|sanctions? disciplinaires?|faillite personnelle',
    'antecedentes (?:penales|policiales|criminais)|condenad\\w*|delitos?|procesos? (?:penal|judicial)\\w*',
    'precedenti penali|condann\\w*|casellario|carichi pendenti|procediment\\w* (?:penal|disciplinar|giudiziar)\\w*|reat[oi]',
    'strafblad|veroordeel\\w*|strafbaar\\w*|strafrechtelijk\\w*|vog|verklaring omtrent (?:het )?gedrag|faillissement',
    'processo criminal|niekaralnos\\w*|karan[aey]|straffattest|brottsregister|belastningsregister|straffeattest',
  );
  // Security vetting: where you've lived, other citizenships. Inferring these from a CV is a guess.
  const VETTING =
    /\b(continuous(ly)? (uk |us )?(resident|residency|residence)|resident in (the )?[a-z ]+ for (the )?(last|past)|lived (outside|abroad)|outside (of )?the (uk|us|united kingdom|united states) (for|in the past)|lived continuously|consecutive (days|months) outside|(any |a )?country (besides|other than)|held an? non (uk|british|us|eu) (passport|citizenship)|(other|another|dual|second|previous|former) (citizenships?|nationalit(y|ies))|held citizenship|citizenship (of|for) any other|address(es)? history|previous addresses|address(es)? (for|in|over) the (last|past))\b/;
  // Legal matters too when the candidate lets the AI answer them, though sent as before without that (and skipped
  // there unless the material settles them): government officials and politically exposed persons, relatives in
  // government or at the employer, clearance and vetting.
  const GOVERNMENT =
    /\b(government|public|civil|foreign) (officials?|officers?|servants?|office|employees?|positions?|roles?|appointments?)\b|\bpolitically exposed\b|\bpeps?\b|\bstate ?owned\b|\bpolitical (office|positions?|party|appointments?)\b|\bpublic (functions?|trust|posts?)\b|\bsenior political figures?\b/;
  const CONFLICT =
    /\b(relatives?|related to|family members?|immediate family|spouse|domestic partner|close (personal )?relationships?|acquainted|know anyone|connected (to|with) any)\b/;
  const CLEARANCE = /\b(security )?clearances?\b|\bvett(ing|ed)\b|\bdbs\b|\bbpss\b/;

  // Health: the person's own, not the sector's ("Describe your health-tech project", "a public health placement",
  // "medical devices").
  const HEALTH = words(
    'reasonable adjustments?|adjustments? (?:to|during|in) (?:the |our )?(?:recruitment|application|interview|assessment)|(?:require|need) .{0,40}\\badjustments?|(?<!\\btake (?:the |some |any )?)(?:extra|additional) time|accommodations?|impairments?|essential functions',
    'medical(?! (?:(?:and )?healthcare|technolog\\w*|devices?|research|schools?|imaging|images?|sciences?|sector|industry|field|physics|students?|degree|data|products?|writ\\w*|affairs|statistics|ai|profession|robotics|start ?ups?)\\b)',
    '(?<!\\b(?:public|global|digital|animal|financial|population|women s|e|m|data|project|code|system|systems|account|client|customer|portfolio|pipeline|team|economic|market|organi[sz]ational|business|service|consumer|one) )health(?! ?(?:tech\\w*|care|and safety|safety|data|sector|industry|systems?|services?|economics|econ|policy|equity|outcomes?|research|sciences?|analytics|projects?|start ?ups?|company|companies|products?|apps?|informatics|information|records?|space|team|teams|metrics|score|clubs?|society|ai|platforms?|software|programmes?|programs?|inequalit\\w*)\\b)',
    'long ?(?:term|standing) (?:\\w+ ){0,3}(?:illness\\w*|conditions?|disease|sickness)|(?:mental|physical|medical|chronic|underlying|pre existing) (?:\\w+ ){0,3}(?:conditions?|illness\\w*|difficult\\w*)|illness\\w*|allerg(?:y|ies|ic)|medication|wheelchair|hearing loop|sign language interpreter|step free|blood (?:group|type)|vaccinat(?:ed|ion status)|sick(?:ness)? (?:leave|absences?|days)',
    'gesundheitlich\\w*|gesundheitszustand|krankheit\\w*|erkrankung\\w*|nachteilsausgleich\\w*|allergien?|etat de sante|(?:problemes?|probleme|conditions?) de sante|sante (?:mentale|physique)|maladies?|amenagements? (?:raisonnables?|specifiques?|particuliers?|necessaires?)',
    '(?:problemas?|estado|condicion\\w*) de salud|salud (?:mental|fisica)|enfermedad\\w*|ajustes razonables|adaptaciones|stato di salute|problemi di salute|malatti[ae]|accomodament\\w*|gezondheid(?:sklacht\\w*|sproble\\w*|stoestand)?|ziektes?|aandoening\\w*|redelijke aanpassing\\w*',
  );
  // What help the person needs with the application itself, by the question alone (never the "If you need support during
  // the process, contact us" a form puts under every box). `job.adjustments` in the rules, in the words they miss.
  const SUPPORT =
    /\badjustments? (for you|would|you (need|require|might|may))\b|\b(interviews?|assessments?|process|application)\b.{0,20}\baccessible\b|\baccessible for you\b|\baccess(ibility)? (requirements?|needs|arrangements?|adjustments?|support)\b|\b(special|additional|individual|particular|extra|learning|support|specific) (needs(?! (of|and wants)\b)|arrangements?|assistance)\b|\b(support|assistance|arrangements?|requirements?|adaptations?) (you )?(\w+ ){0,5}(during|with|through|throughout|in|at|for) (the |our |your |this |an? )?(\w+ )?(recruitment|application|interviews?|assessments?|selection|hiring)\b|\b(support|assistance|help) you (\w+ )?(need|require|would)\b|\b(need|require|like|want|have) (any |some )?(\w+ ){0,3}(support|assistance|requirements?|arrangements?|adaptations?)\b.{0,50}\b(interviews?|assessments?|recruitment|selection|hiring|application process)\b|\banything (else )?(that )?(we|you) (can|could|should|need|would).{0,60}\b(support you|comfortable|accessible|your best)\b|\b(besondere|spezielle) (bedurfnisse|unterstutzung|vorkehrungen|anforderungen)\b|\bbarrierefrei\w*|\bbesoins? (specifiques?|particuliers?)\b|\bbesoin d (un )?amenagement|\bnecesidades (especiales|especificas)\b|\bnecesit\w+ (\w+ ){0,2}(adaptacion|ajuste)|\besigenze (particolari|specifiche|speciali)\b|\b(bijzondere|speciale) (behoeften|wensen|voorzieningen)\b|\baanpassing(en)? nodig\b|\btoegankelijkheid\w*/;

  // What the rules' own type says of a question, whatever its words: it decides first.
  const BY_TYPE = [
    [/^(account\.|cc\.|otp$)/, 'secret'],
    [/^optIn$/, 'optin'],
    [/^(dob$|id\.)/, 'identity'],
    [/^(eeo\.|age$|pronouns$|name\.prefix$)/, 'eeo'],
    [/^(job\.adjustments$|health)/, 'health', true],
    [/^(compliance\.(criminal|regulatory|sanctions)|personal\.dualNationality)$/, 'legal', true],
    [/^compliance\.(government|relatives)/, 'legal'],
  ];

  /** A shop's opt-in in so many words ("Email me with news and offers"), as a list's option says it. */
  const isRetailOptIn = (text) => RETAIL_OPT_IN.test(norm(text));

  /** Is a question about somebody close to you: a relative at the employer, a spouse in office? */
  const conflictOf = (question) => CONFLICT.test(norm(question));

  /** What the rules made of a question: its type, or what they would have put there. */
  const typeOf = (item) => item.type || (item.guess && item.guess.type) || '';

  /**
   * What a question asks: its last sentence that ends in a question mark, past any preamble ("We work from our
   * offices on Anchor Days. If you need an accommodation, we'll partner with you… Are you able to commit to…?").
   */
  function asked(question) {
    const asks = String(question || '')
      .split(/(?<=[.?!])\s+/)
      .filter((s) => /\?\s*$/.test(s));
    return asks.length ? asks[asks.length - 1] : String(question || '');
  }

  const CHOICE = ['checkbox', 'checkboxes', 'radio', 'select', 'combo', 'combobox'];

  /** Is it an opt-in: marketing, a talent pool, a wallet, or another offer to contact, tell, keep or share? */
  function optsIn(item, raw, text) {
    const question = norm(raw);
    const box = item.kind === 'checkbox';
    const opts = item.options || [];
    const accepts = (o) => {
      const n = norm(o);
      return (
        (box || CONSENT.test(n) || OPT_IN_ASK.test(n) || /^(yes|ja|oui|si|sim|tak)\b/.test(n)) &&
        (JTF.fields.isOptIn(o) || RETAIL_OPT_IN.test(n))
      );
    };
    const choice = CHOICE.includes(item.kind);
    const asks = CONSENT.test(question) || box || (choice && OPT_IN_ASK.test(question));
    return (
      RETAIL_OPT_IN.test(question) ||
      CHANNEL_OPT_IN.test(question) ||
      (asks && JTF.fields.isOptIn(raw)) ||
      (choice && JTF.fields.offers(raw)) ||
      (opts.length > 0 &&
        (box || item.kind === 'radio' ? opts.some(accepts) : item.kind === 'checkboxes' && opts.every(accepts))) ||
      (item.kind === 'tel' &&
        /\b(text offers|sms offers|marketing|exclusive discounts|save my info|remember me)\b/.test(text))
    );
  }

  // Words a sentence in English can hardly do without, and small ones of other languages; a statement of what you are or
  // have ("Ich habe einen Führerschein Klasse B", "Je suis titulaire du permis B").
  const ENGLISH =
    /\b(the|and|you|your|have|has|with|this|that|from|not|our|are|would|been|any|which|be|my|of|i m|i am)\b/;
  const ELSEWHERE =
    /\b(der|das|den|und|ich|sie|mich|mir|nicht|fur|von|zu|mit|auf|ein|eine|le|la|les|des|du|et|je|vous|que|pour|avec|el|los|las|por|para|con|su|il|lo|gli|di|che|per|un|una|het|een|ik|van|voor|met|os|da|do|na|nie|sie|w|z|jag|jeg|att|og|och|til|bir|icin|ve|hogy|az|sa|ja|se|si|ze|pro|ze|cu|ile)\b/;
  const A_FACT =
    /^(ja |oui |si )?(ich (habe|bin|besitze|spreche|kann|studiere)|j ai|je (suis|possede|dispose|parle|peux)|(yo )?(tengo|soy|estoy|poseo|hablo|puedo)|(io )?(ho|sono|possiedo|parlo|posso)|ik (heb|ben|bezit|spreek|kan|studeer))\b/;

  /**
   * Is a lone tick box's statement one nobody here can read: in another script, or a sentence of a language or a kind
   * the lists above don't tell? What you agree to there is yours to read.
   */
  function unread(raw) {
    const letters = String(raw).match(/\p{L}/gu) || [];
    if (letters.filter((c) => !/\p{Script=Latin}/u.test(c)).length > letters.length / 2) return true;
    const t = norm(raw);
    if (t.split(' ').length < 4 || ENGLISH.test(t) || A_FACT.test(t)) return false;
    // (A name is no sentence: "Universidade de São Paulo", "Technische Hochschule Aachen".)
    const words = String(raw).match(/\p{L}[\p{L}\p{M}’'-]*/gu) || [];
    if (words.filter((w) => /^\p{Ll}/u.test(w)).length < words.length * 0.4) return false;
    return ELSEWHERE.test(t) || /(?![A-Za-zé])\p{L}/u.test(raw);
  }

  /**
   * Does it ask what you think of diversity, inclusion or mental health, as of anybody, in what it asks and nowhere else?
   * Not "To help us improve diversity, please tell us your ethnicity", nor one with another monitoring word in it.
   */
  function asksAView(raw) {
    const asks = norm(asked(raw));
    const rest = norm(raw).replace(THE_SUBJECT, ' ');
    const open =
      /^(what|how|why|tell us (why|how|about a time)|describe (how|why|a time)|explain (how|why)|give (us )?an? example|in what ways?|was|que|cosa|wat)\b/;
    return open.test(asks) && A_VIEW.test(asks) && !EEO.test(rest) && !EEO_INTL.test(rest);
  }

  /** What a question is by its own words and type, whatever it follows (see kindOf). */
  function ownKind(item) {
    // Numbered as on Microsoft Forms ("18. I have uploaded my CV…"): the question is what follows the number.
    const raw = String(item.question || '').replace(/^\s*\d{1,3}\s*[.)]\s+/, '');
    const question = norm(raw);
    // With the rest of a long question (`context`): "Criminal convictions" over a paragraph and "Do you have any to
    // declare?" is still a legal question.
    const text = norm([raw, item.section, item.help, item.context].filter(Boolean).join(' '));
    const options = norm((item.options || []).join(' '));
    const out = (kind, more) => Object.assign({ kind, legal: false, health: false, guided: false }, more);
    const type = typeOf(item);
    const typed = BY_TYPE.find(([re]) => re.test(type));
    if (typed) {
      const [, kind, guided] = typed;
      return out(kind, { legal: kind === 'legal', health: kind === 'health', guided: !!guided });
    }
    const view = !(item.options || []).length && !CHOICE.includes(item.kind) && asksAView(raw);
    if (SECRET.test(question) || SECRET_ALONE.test(question)) return out('secret');
    if ((IDENTITY.test(question) && !HOLDS.test(question)) || IDENTITY_ALONE.test(question)) return out('identity');
    if (
      (!view && (EEO.test(question) || EEO_INTL.test(question))) ||
      EEO_ALONE.test(question) ||
      IDENTIFY.test(question) ||
      EEO_INTL_ALONE.test(question) ||
      (EEO.test(norm(item.section)) && !/\b(education|experience)\b/.test(text)) ||
      EEO_OPTIONS.test(options)
    )
      return out('eeo');
    if (optsIn(item, raw, text)) return out('optin');
    const box = item.kind === 'checkbox';
    if (CONSENT.test(question) || (box && CONSENT.test(options)) || JTF.fields.consentsAbroad(raw))
      return out('consent');
    if (box && unread(raw)) return out(item.required ? 'consent' : 'optin');
    // Health by what the question asks, not by the accommodation boilerplate US forms put in front of other questions.
    const asks = norm(asked(raw));
    const health =
      HEALTH.test(norm([view ? '' : asked(raw), item.section, item.help].filter(Boolean).join(' '))) ||
      (SUPPORT.test(asks) && !/\b(visas?|sponsor\w*|work authori[sz]ation|relocat\w*|financial|funding)\b/.test(asks));
    const guided = LEGAL.test(text) || VETTING.test(text);
    // "Do you have relatives working here?" is a conflict of interest; "Who referred you (a friend, a family
    // member…)?" isn't.
    const conflict = CONFLICT.test(question) && !/\breferr/.test(question);
    const legal = guided || GOVERNMENT.test(text) || conflict || CLEARANCE.test(question);
    if (!legal && !health) return out(null);
    return out(legal ? 'legal' : 'health', { legal, health, guided: guided || health });
  }

  /* ------------------------------------------------------- the question before */

  // What makes a question about the answer before it: a condition on it, or nothing but "please explain".
  const ON_CONDITION =
    /^(if|where|when) (yes|so|no|not(?! (listed|shown|in the list))|other|applicable|you (have )?(said|answered|selected|chose|chosen|checked|ticked|picked|responded|indicated)|(the |your )(answer|response)( to .{0,60})? (is|was|above))\b|^(falls|wenn|bei) (ja|nein|zutreffend|sie .{0,30}\b(ja|nein))\b|^si (oui|non|vous avez (repondu|coche|selectionne)|la reponse|tel est le cas|autre)\b|^en caso (afirmativo|negativo|de que (si|no)|de respuesta)\b|^si (la respuesta|respondio|contesto|ha (respondido|contestado)|has respondido|es asi|su respuesta|tu respuesta|procede|aplica)\b|^se (si|no|affermativo|la risposta|hai risposto|ha risposto)\b|^in caso (affermativo|negativo|di risposta)\b|^(zo|indien|als) (ja|nee|van toepassing|u .{0,30}\b(ja|nee))\b|^(se sim|em caso afirmativo|jesli tak|om ja|hvis ja)\b/;
  const EXPLAINS = new RegExp(
    `^(?:${[
      // Nothing in it but asking for more: "Please give us further details about this", "Other (please specify)".
      '(?!(?:any )?other (?:relevant )?(?:information|info)$)(?=.*\\b(?:specify|explain|explanation|elaborate|expand|clarify|describe|details?|reasons?|why|other|how|which one|tell us more)\\b)(?:(?:please|kindly|can|could|you|your|the|a|an|any|more|further|additional|full|brief|briefly|short|some|us|tell|let|know|give|provide|state|specify|explain|explanation|elaborate|expand|clarify|describe|details?|include|enter|add|about|of|on|for|with|this|it|that|these|those|them|here|below|above|answer|response|previous|question|information|info|relevant|specific|as|needed|necessary|required|optional|if|other|others|selected|to|in|and|or|not|reasons?|why|how|which|one|box|space|provided|where|applicable|appropriate|possible|much|is)(?: |$))+',
      '(?:please )?(?:provide|give|add|share|enter) (?:us )?(?:with )?(?:some |any )?(?:further|more|additional) (?:information|info|comments)',
      // "If Asian, please specify", "If residing in another country, please specify".
      'if (?!you (?:would|want|wish|are interested))(?:\\w+ ){1,9}(?:please )?(?:specify|elaborate|explain|clarify|(?:give|provide|enter) (?:the |more |further |any )?(?:details?|information))(?: \\w+){0,3}',
      // The same in the other languages, in a few words: "Bitte erläutern Sie Ihre Antwort", "Merci de préciser".
      '(?:\\w+ ){0,3}(?:erlauter\\w*|begrund\\w*|spezifizier\\w*|naher\\w*|einzelheiten|welche[rs]?|precise[rz]?|expliquez?|expliquer|detaille[rz]?|especifi\\w+|expli(?:que|car)|detall\\w+|specific\\w+|spieg\\w+|dettagli\\w*|toelicht\\w*|licht toe|specificeer|namelijk)(?: \\w+){0,3}',
      'warum(?: nicht)?|wieso|pourquoi(?: pas)?|por que(?: no)?|perche(?: no)?|waarom(?: niet)?|(?:sonstiges?|andere\\w*|autres?|otr[ao]s?|altr[aio]|anders)(?: .{0,30})?|details',
    ].join('|')})$`,
  );
  // One that ends by pointing at it: "What would help you with this?", "How do you manage that?".
  const POINTS_BACK =
    /\b(about|with|of|for|to|on|manage|describe|explain|doing|did) (this|that|it|them|these|those)$|\b(your|the) (answer|response|selection|choice)( to the (above|previous|last) question)?( above)?$/;

  /**
   * Is a question about the answer to the one before it, so nothing on its own? "If yes, please give details", "Please
   * specify", "Why?", "Falls ja, bitte erläutern". Not "Please explain why you want to work here", which stands alone.
   */
  function refersBack(question) {
    const q = norm(String(question || '').replace(/\((optional|required|max[^)]*|\d[^)]*)\)/gi, ' '));
    return !!q && (ON_CONDITION.test(q) || EXPLAINS.test(q) || POINTS_BACK.test(q));
  }

  /**
   * What kind of question it is, as far as the model's limits go: { kind, legal, health, guided }. kind is 'secret'
   * (passwords, card and bank details) or 'optin' (marketing and talent-pool opt-ins), never sent; 'identity', 'eeo',
   * 'consent', 'legal' or 'health', sent as the candidate allows; or null. legal and health say which of the two a
   * question is (it can be both: "…any medical condition or criminal conviction?"), guided whether it was one of those
   * that only ever went with answer guidance (criminal and regulatory history, vetting, health). A box that only asks for
   * more of the question before it ("If yes, please give details", "Please explain") is of that question's kind.
   */
  function kindOf(item, depth = 0) {
    const own = ownKind(item);
    const before = item.follows;
    if (own.kind || !before || !before.question || depth > 20 || !refersBack(item.question)) return own;
    const on = kindOf(before, depth + 1);
    // "Do you hold a valid passport?" may go; "If yes, please give details" asks for what is on it.
    return !on.kind && HOLDS.test(norm(before.question)) ? { ...own, kind: 'identity' } : on;
  }

  /** The kind of question it is, as kindOf() says: 'secret', 'optin', 'identity', 'eeo', 'consent', 'legal', 'health' or null. */
  const category = (item) => kindOf(item).kind;

  const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\b/i;
  // A whole date, day, month and year in any order, and nothing else.
  const FULL_DATE =
    /^(?:\d{1,2}(?:st|nd|rd|th)?[\s./-]+(?:\d{1,2}|[\p{L}]{3,10}\.?)[\s./,-]+((?:19|20)\d\d)|((?:19|20)\d\d)[\s./-]\d{1,2}[\s./-]\d{1,2}|[\p{L}]{3,10}\.? \d{1,2}(?:st|nd|rd|th)?,? ((?:19|20)\d\d))$/u;

  /**
   * Does an answer look like an ID number ("QQ 12 34 56 C", "123456789", "AB1234567"), or a date of birth (a whole date
   * at least fourteen years ago)? Never a year, a range of them, an amount or words with a number among them.
   */
  function idLike(text) {
    const t = String(text == null ? '' : text).trim();
    const date = t.match(FULL_DATE);
    if (date) return +(date[1] || date[2] || date[3]) <= new Date().getFullYear() - 14;
    const parts = t.split(/[\s/-]+/).filter(Boolean);
    const all = parts.join('');
    if (!/^[a-z\d]{6,34}$/i.test(all) || (all.match(/\d/g) || []).length < 4) return false;
    if (parts.some((w) => /^[a-z]{4,}$/i.test(w)) || MONTH.test(t)) return false;
    return !(parts.some((w) => /^(19|20)\d\d$/.test(w)) && (all.match(/\d/g) || []).length <= 8);
  }

  // The kinds whose answer says something of the person that is theirs to give out: what you agreed to says nothing.
  const PRIVATE = ['secret', 'identity', 'eeo', 'legal', 'health'];

  /**
   * Is the answer to a question (an item, as at the top) the person's own business, whatever its wording? One of the
   * private kinds, or an answer that looks like an ID number or a date of birth under a question the rules have no type
   * for ("Reference" over "QQ 12 34 56 C").
   */
  function isPrivate(item, answer) {
    return PRIVATE.includes(category(item)) || (!/^(?!custom$)./.test(typeOf(item)) && idLike(answer));
  }

  /* ---------------------------------------------------------------- a CV's lines */

  // The labels of a CV's personal details, as they are typed (accents and all).
  const LABELS = {
    // Passwords, card and bank details: never sent.
    secret:
      'password|card number|sort code|iban|bic|swift code|(?:bank )?account (?:number|no)|bank (?:details|account)|routing number|cvv|kontonummer|bankverbindung|coordonnées bancaires|número de cuenta|cuenta bancaria|coordinate bancarie|rekeningnummer|bankrekening(?:nummer)?',
    // ID numbers, birth, age, nationality and marital status.
    identity:
      'date of birth|birth ?date|d\\.? ?o\\.? ?b|(?:place|country|year) of birth|birth ?place|born(?: (?:on|in))?|age|(?:national|personal)?\\s?(?:id|identity|identification)(?: card)? (?:number|no)|passport(?: (?:number|no|details))?|national insurance(?: (?:number|no))?|n\\.?i\\.? (?:number|no)|nino|social security(?: (?:number|no))?|ssn|tax (?:id|number|reference)|utr|aadhaa?r(?: (?:card|number|no))*|pan(?: (?:card|number|no))+|(?:brp|visa|share code|student|ucas|driving licen[cs]e)(?: id)? (?:number|no)|share code|nationality|citizenship|marital status|civil status|(?:number of )?(?:children|dependants|dependents)' +
      '|geburtsdatum|geburtsort|geburtstag|geboren(?: am| in)?|alter|staatsangehörigkeit|staatsbürgerschaft|nationalität|familienstand|(?:personal)?ausweis(?:nummer)?|reisepass(?:nummer)?|steuer-?(?:id|nummer)|sozialversicherungsnummer|matrikelnummer' +
      '|date de naissance|lieu de naissance|né(?:e|\\(e\\))? (?:le|à)|âge|nationalité|situation (?:familiale|matrimoniale)|état civil|n(?:uméro|°|o) (?:de )?(?:sécurité sociale|passeport)' +
      '|fecha de nacimiento|lugar de nacimiento|edad|nacionalidad|estado civil|dni|nie|nif|pasaporte|número de (?:pasaporte|la seguridad social)' +
      '|data di nascita|luogo di nascita|nat(?:o|a|o/a) (?:il|a(?: \\p{L}+ il)?)|età|nazionalità|cittadinanza|stato civile|codice fiscale' +
      '|geboortedatum|geboorteplaats|leeftijd|nationaliteit|burgerlijke staat|bsn|burgerservicenummer' +
      '|data de nascimento|nacionalidade|data urodzenia|pesel|narodowość|födelsedatum|fødselsdato|personnummer',
    // What a diversity form asks.
    eeo: 'gender|sex|ethnicity|ethnic (?:origin|group)|religion|disability|sexual orientation|pronouns|geschlecht|konfession|sexe|sexo|sesso|religión|religione|geslacht|religie',
  };
  // What such a line holds when no colon says it is one: "Date of birth 4 May 2005", "Nationality British".
  const TELLING =
    /^(?:\d|\p{Lu}{2} ?\d|(?:single|married|divorced|widowed|separated|unmarried|male|female|non-binary|man|woman|ledig|verheiratet|geschieden|männlich|weiblich|célibataire|mariée?|divorcée?|homme|femme|solter[oa]|casad[oa]|hombre|mujer|celibe|nubile|coniugat[oa]|uomo|donna|ongehuwd|gehuwd|vrouw)(?!\p{L}))/iu;
  // Numbers that are IDs whatever stands beside them: a UK National Insurance number, a US Social Security number.
  const NUMBERS = /(?<![\p{L}\p{N}])(?:[A-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D]|\d{3}-\d{2}-\d{4})(?![\p{L}\p{N}])/gu;

  const labelled = (keys) =>
    new RegExp(
      `(?<![\\p{L}\\p{N}])(${keys.map((k) => LABELS[k]).join('|')})(?![\\p{L}\\p{N}])\\.?([ \\t]*(?:[:#=]|[–—-](?=[ \\t]))[ \\t]*|[ \\t]+|[ \\t]*:?[ \\t]*\\n[ \\t]*)(\\S[^\\n|;•]{0,59})`,
      'giu',
    );
  const DETAILS = {
    all: labelled(['secret', 'identity', 'eeo']),
    identity: labelled(['secret', 'eeo']),
    eeo: labelled(['secret', 'identity']),
    'eeo identity': labelled(['secret']),
  };

  /**
   * A CV's words, notes or a story without the lines giving personal details an application's writing has no use for:
   * "Date of birth: 4 May 2005", "NI number: QQ 12 34 56 C", "Nationality: British | Marital status: single", bank
   * details. `may` ({ identity, eeo }): the kinds the person lets the AI answer, whose lines stay; passwords, card and
   * bank details never do. A text without such lines comes back as it was, to the letter.
   */
  function withoutDetails(text, may) {
    const from = String(text == null ? '' : text);
    const key = ['eeo', 'identity'].filter((k) => may && may[k] === true).join(' ') || 'all';
    let out = from.replace(DETAILS[key], (all, label, between, value) => {
      const said = /[:#=–—-]/.test(between);
      const known = TELLING.test(value) || (value.trim().length < 40 && JTF.geo.nationalities(value.trim()).length > 0);
      if (between.includes('\n') ? !known : !said && !known) return all;
      // "Age 25 mentoring group", "born 3 minutes from…": a number in a sentence, not a line of details.
      if (!said && /^\d/.test(value) && value.trim().split(/\s+/).length > 4) return all;
      return '';
    });
    if (!(may && may.identity === true)) out = out.replace(NUMBERS, '');
    if (out === from) return from;
    // What is left of a line of them: nothing, or what else it said without the bars that stood between.
    const was = new Set(from.split('\n'));
    const tidy = (line) => line.replace(/([|;•])(?:\s*[|;•])+/g, '$1').replace(/^\s*[|;]\s*|\s*[|;•]\s*$/g, '');
    return out
      .split('\n')
      .map((line) => (was.has(line) ? line : /[\p{L}\p{N}]/u.test(line) ? tidy(line) : ''))
      .join('\n');
  }

  const sensitive = { kindOf, category, isPrivate, refersBack, idLike, withoutDetails, isRetailOptIn, conflictOf };
  JTF.sensitive = sensitive;
  if (typeof module === 'object' && module.exports) module.exports = sensitive;
})(typeof globalThis !== 'undefined' ? globalThis : this);
