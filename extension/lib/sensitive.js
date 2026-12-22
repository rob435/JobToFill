/*
 * JobToFill — which questions are private, in one place: what may be sent to the AI, shown on a sheet, kept in a
 * snapshot or learned all ask here.
 *   kindOf(item)              { kind, legal, health, guided }: 'secret' (passwords, card and bank details), 'optin'
 *                             (marketing and talent pools), 'identity', 'eeo', 'consent', 'legal', 'health', or null
 *   category(item)            its kind alone
 *   isPrivate(item, answer)   is the answer to it the person's own business? The kinds above that say something of them
 *                             (a consent says nothing), and an answer that looks like an ID number whatever it is under
 *   asksYesNo(question)       does it ask something of the person to say yes or no to? (not to be saved unasked)
 *   ofYourLife(item)          is it a yes or no about you that neither the rules nor the lists know, naming nothing of the
 *                             job? The AI's answer to it is a guess unless your own words settle it
 *   setApart(question, required)  is it about health, religion or other data the law sets apart, so that a consent to it
 *                             is the person's to give? consentsApart() asks it of a statement on its own
 *   refersBack(question)      is it about the answer to the question before it ("If yes, please give details", "Why?")?
 *   idLike(text, question)    does it look like an ID number, a bank account or a date of birth?
 *   sameTopic(a, b)           are two questions about the same thing? (which saved answers a form needs)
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
    '(?:card|payment) details|(?:unlock|alarm|door) code',
    'online banking (?:log ?in|details|username|id|access)|(?:digits|code|number) on the back|security questions?$|(?:answer to|your) (?:\\w+ )?security question',
    'password|passcode|passphrase|sort code|routing number|iban|cvv2?|cvc2?|name on card|cardholder|ifsc|memorable (?:word|name|place|date|information|answer|phrase)',
    `account ${NO}|bank (?:account|details|name|sort code|(?:branch )?(?:code|address))`,
    '(?<!(?:identity|identification|id|student|membership|library|national|residence|green|loyalty|cscs) )card number|(?:credit|debit|payment) card|card (?:security code|verification (?:code|number|value)|expiry|expiration)|security code',
    '(?:bic|iban) (?:code|number|(?:and |or )?swift)|swift (?:bic|number)|pin number|\\d digit pin',
    'security (?:answer|word|phrase)|secret (?:question|answer|word)|(?:answer to|your) (?:your |the |a )?security questions?|mother s maiden name|first pet|one time (?:pass ?)?(?:code|word)|(?:enter|your|the|this|e ?mail|sms|phone|digit|received) (?:\\w+ )?(?:verification code|otp)|(?:verification code|otp) (?:sent|received|from|we)|otp (?:code|number)',
    // The same in German, French, Spanish, Italian, Dutch, Portuguese, Polish and the Nordic languages.
    'passwort\\w*|kennwort|bankverbindung|bankleitzahl|kontonummer|bankkonto|kreditkarte\\w*',
    'mot de passe|carte (?:bancaire|de credit)|coordonnees bancaires|compte bancaire|numero de compte|code (?:secret|confidentiel)|rib',
    'contrasena|cuenta bancaria|numero de cuenta|datos bancarios|tarjeta (?:de (?:credito|debito)|bancaria)',
    'conto (?:corrente|bancario)|coordinate bancarie|carta di credito|wachtwoord|rekeningnummer|bankrekening\\w*|bankgegevens|creditcard\\w*',
    'palavra passe|conta bancaria|dados bancarios|cartao de credito|haslo|numer (?:konta|rachunku)|losenord|adgangskode|bankkonto',
    // Said otherwise: "PIN code", "Recovery code", "Name of account holder", "What street did you grow up on?".
    'pin ?codes?|(?:create|choose|set|enter|your|new|confirm) (?:an? |your )?pin|pass word|(?:recovery|backup|authenticator|2 ?fa|sms|one time|\\d digit) codes?|api key|(?:favou?rite teacher|first (?:pet|car|school|teacher)|childhood (?:friend|nickname)) (?:s )?(?:name|security)|name of your first (?:\\w+ )?(?:school|pet|teacher|car|boss)|street .{0,12}grow up|mothers? (?:s )?maiden name|maiden name of your mother',
    'account (?:holder|owner)|bank building society|building society (?:\\w+ )?(?:number|no|account)|acc (?:number|no)|a c (?:number|no)$|routing|aba number|card no$|(?:number|digits|code) on (?:the )?back of (?:the |your )?card|expiry mm yy|pay ?pal|payment details',
    'geheim(?:zahl|nummer)|zugangscode|kontoinhaber\\w*|konto (?:nr|nummer)|name (?:der|ihrer) bank|kartennummer|prufziffer|madchenname|titulaire d[ue] compte|releve d identite bancaire|numero de carte(?! d identite)|code de securite|nom de jeune fille|titular de la (?:cuenta|tarjeta)|no? de cuenta|numero de tarjeta|codigo de seguridad|clave (?:de acceso|secreta|pin)|apellido de soltera|intestatario|numero (?:di |del )?(?:conto|carta)(?! d identita)|parola d ordine|cognome da nubile|rekeninghouder|kaartnummer|pasnummer|meisjesnaam|senha|numero d[ao] (?:conta|cartao(?! de cidadao))|nome de solteira|has[lł]o|clearingnummer',
  );
  const SECRET_ALONE =
    /^((your|enter|enter your|new|confirm|confirm your|choose a) )?(pin|clave|bic|bank|security questions?( \d)?|swift code|otp|(authentication|activation|access|login|confirmation|verification|recovery|backup) codes?)( required)?$/;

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
    `(?:ni|n i|nat(?:ional)? ins(?:urance)?) (?:contribution )?${NO}|insurance number|(?<!any )document ${NO}|travel document|visa (?:brp )?ref\\w*|brp|sharecode|(?:ukvi|cos|home office) ref\\w*|(?:driver s|driving) licen[cs]e ${NO}|licen[cs]e plate|(?:gmc|nmc|sra|fca|crd|irn|hcpc) (?:reference |registration )?(?:${NO}|pin)|individual reference number|ucas application code|university id|cnic|qid|(?:citizenship )?certificate ${NO}|military id|(?:service|worker) number|birth month|(?:next of kin|emergency contacts?)(?! (?:app|system|data)\\b)`,
    '\\w*(?:identifikations|versicherungs)nummer|immatrikulationsnummer|geb datum|geboren (?:am|op|in)|in deutschland geboren|(?:numero|no?) (?:ine|caf|de secu\\w*)|nee? (?:e )?le|departement de naissance|no? de afiliacion|nuss|dni nie|(?:numero de )?carnet de conducir n\\w*|numero de carnet de conducir|fecha (?:de )?nacimiento|(?:provincia|municipio) de nacimiento|nat[oa] il|(?:comune|provincia) di nascita|tessera sanitaria|burgerservicen\\w*|sofinummer|paspoortn\\w*|studentn\\w*|document nummer|identificacao fiscal|cartao de cidadao|numero de passaporte|rok urodzenia|samordningsnummer|f[oø]de?lsear|f[oø]dselsar|f[oø]dselsnummer|rodne cislo|datum narozeni|tc kimlik\\w*|dogum tarihi|data nasterii|szuletesi datum|adoazonosito\\w*',
  );
  // Whether you hold one is a fact about you like a right to work, not what is on it: Lloyds' "Will you hold a valid and in
  // date passport or national identity card prior to June?".
  const HOLDS =
    /^(?!.*\b(numbers?|no|details|reference|nummer|nr|numero|n|enter|provide|upload)\b)((do|will|would|have|can|are) you\b.{0,50}\b(hold|have|got|possess|bring|own|show)\b.{0,60}\b(passports?|(identity|id) (cards?|documents?))\b|(haben sie|hast du|besitzen sie|besitzt du)\b.*(reisepass|personalausweis)\b|(avez vous|possedez vous|as tu)\b.*\b(passeport|carte d identite)\b|(tiene|tienes|posee)\b.*\b(pasaporte|documento de identidad)\b|(ha|hai|possiede|e in possesso di)\b.*\b(passaporto|carta d identita)\b|(heeft u|heb je|bezit u)\b.*\b(paspoort|identiteits(kaart|bewijs))\b)/;
  const IDENTITY_ALONE =
    /^((your|enter your|enter|what is your|please enter your) )?(passport|(national |personal )?(id|identification)( card| document)?|identity (card|document)|brp|biometric residence permit|birthday|tin|ein|pan|bsn|nif|nie|dni|cpf|rg|rfc|rut|curp|tax code|pasaporte|passeport|passaporto|ausweis|nin|nir|ss|naf|c f|cnp|a number|nif contribuinte|co s ref\w*|(card )?expir(y|ation)( date)?)( required| optional)?$/;

  // Diversity monitoring (the profile's to answer, in Voluntary disclosures).
  const EEO = words(
    '(?:living|live) with (?:a |your )?(?:\\w+ )?(?:partner|girlfriend|boyfriend|husband|wife)|were you adopted|practi[sc]ing (?:muslim|christian|catholic|jew|hindu|sikh|buddhist)|spoken (?:in|at) (?:your )?(?:family )?home|(?:vive|vives|vivez vous|vit) en (?:pareja|couple)|in einer partnerschaft|(?:woont|woon) (?:u|je) samen|samenwonend|convive[a-z]* con',
    // Faith, politics and home, as a question to a person puts them: "Which mosque, church or temple do you attend?".
    '(?:which|what) (?:mosques?|church(?:es)?|synagogues?|temples?|gurdwaras?|place of worship)(?: (?:or )?(?:mosques?|church(?:es)?|synagogues?|temples?|gurdwaras?|place of worship)){0,3} do you|(?:attend|go to|belong to|member of) (?:a |an |any |your )?(?:\\w+ )?(?:mosques?|church(?:es)?|synagogues?|temples?|gurdwaras?|place of worship)|do you (?:\\w+ )?(?:pray|worship|fast|believe in god|keep (?:kosher|halal|the sabbath)|observe (?:ramadan|lent|the sabbath|shabbat))|times? (?:of|for) prayers?|kosher|halal(?! (?:market|sector|products?|brands?))',
    '(?:political|which|a) party (?:do|did|are) you (?:belong|support|a member|vote)|(?:member|supporter) of (?:a|any|which) (?:political )?party|party member(?:ship)?|(?:gehoren sie|sind sie (?:mitglied )?in) (?:einer |welcher )?(?:partei|gewerkschaft|kirche)|(?:membre|adherent) d un (?:parti|syndicat)|(?:afiliad[oa]|militante?) (?:a |de |en )?(?:un |algun )?(?:partido|sindicato)|iscritt[oa] a (?:un |qualche )?(?:partito|sindacato)|lid van (?:een )?(?:politieke )?(?:partij|vakbond|kerk)',
    'your (?:partner|spouse|husband|wife|boyfriend|girlfriend)(?: s)? (?:male|female|a (?:man|woman)|gender|sex|name|religion|nationality|job|occupation)|(?:have|got) a (?:boyfriend|girlfriend|husband|wife|partner)|(?:same|opposite) sex|(?:parents?|family|household|mother|father|you) (?:(?:ever|currently|been) )?(?:on|receiving|receive|claiming|claim) (?:\\w+ )?(?:benefits?|welfare|universal credit|food ?banks?)|food ?banks?(?! (?:volunteer\\w*|project))',
    '(?:who|which party|how) (?:did|do|will|would) you vote|(?:did|do|will) you vote|fancy (?:men|women|boys|girls|guys)|attracted to (?:men|women|the same|people)',
    'gender(?! (?:lens|pay gap|equality))|sex|ethnic\\w*|race|racial|sexual orientation|sexuality|religio\\w*|faith|disabilit\\w*|disabled|veteran|military service|transgender|lgbt\\w*|pronouns?|marital|pregnan\\w*|caring responsibilit\\w*|carer|free school meals|socio ?economic|social mobility|household earner|first generation|parents? (?:or guardians? )?(?:have|has|went|attended|completed|education|degree|occupation)|(?:either|both|one|any) of (?:your )?parents|parents? or guardians?|type of school|school did you (?:mainly )?attend|diversity|equal (?:employment )?opportunit\\w*|eeo|demographic|hispanic|latin[aox]|age range|age group|neurodiver\\w*|refugee|asylum|care leaver|been in care|bursary|(?:employee resource|affinity) groups?|(?:interested in|apply(?:ing)? (?:for|to)|eligible for) (?:our |the |a )?women(?: s)?',
    'social (?:class|background|grade)|working class|civil partner\\w*|(?:are|is|were) (?:you|your partner) (?:\\w+ )?(?:married|single(?! (?:point|handed\\w*|minded\\w*))|divorced|widowed)|married|marriage|relationship status|dependants?(?! visa)|(?:any|your|have|of) dependents|dependent (?:child\\w*|relatives?|adults?|parents?)',
    '(?:do you have|have you (?:got|any)|how many|number of|your|any) (?:\\w+ )?(?:children|kids)|are you (?:an? |the )?(?:\\w+ )?(?:parent(?! (?:company|governor|firm|organi[sz]ation))|guardian|caregiver|mother|father)|(?:maternity|paternity)|childcare (?:responsibilit\\w*|commitments|needs)',
    '(?:your |main |primary )(?:parents?|guardians?|mother|father|household|carers?)(?: s)? .{0,40}(?:occupation|job|profession|earn\\w*|qualification|income|degree|education|university)|parents?(?: s)? (?:\\w+ )?(?:occupations?|jobs?|profession|income)|parental (?:occupation|education)|household income|(?:main|highest|primary) (?:household )?(?:income )?earner|occupation of (?:your|the) (?:main|parents?|mother|father|household)\\b.*|first in (?:your|my) (?:immediate )?family|widening participation|pupil premium|care experienced?|looked after child|time in care',
    '(?:state|private|independent|fee paying|grammar|comprehensive) (?:funded |run )?(?:secondary )?schools?',
    'caste|skin (?:colou?r|tone)|colou?r of your skin|(?:person|people|woman|women) of colou?r|protected (?:characteristics?|groups?|class\\w*)|(?:cultural|ethnic|mixed|racial|national|family|your) (?:heritage|origins?)|(?:cultural|racial|migration|community) background|national identity(?! (?:cards?|documents?|numbers?|no)\\b)|country of origin|ancestry|indigenous|aboriginal|torres strait|first nations|tribal',
    '(?:identify|belong|part|member|from) .{0,40}under ?represented',
    '(?:religious|philosophical|political|spiritual) (?:beliefs?|opinions?|views?|affiliations?)|beliefs? systems?|trade union|union member\\w*',
    'gay|lesbian|bisexual|heterosexual|queer|intersex|non binary|cisgender|(?:gender|sexual) (?:identity|preference)|trans(?! (?:atlantic|pacific|national|continental)\\b)',
    'armed forces|military (?:status|spouse|background|family|reserv\\w*|connection)|reservist|ex (?:forces|military)|served in the (?:military|army|navy|forces)',
    'learning (?:difficult\\w*|differences?)|dyslexi\\w*|dyspraxi\\w*|dyscalculi\\w*|autis\\w*|adhd|asperger\\w*|neuro ?(?:divergen\\w*|typical\\w*|developmental)|deaf|are you (?:\\w+ )?blind|blind (?:or|and) (?:partially|visually)|(?:hearing|visual|visually|mobility|sight) impair\\w*',
    'how old are you|(?:what is )?your age|age (?:bracket|band|category)',
    'are you (?:an? )?(?:woman|man|female|male)|live with (?:a|your) partner|single parent|estranged|low income (?:background|family|household)|(?:parents?|guardians?|mother|father|carer) .{0,30}(?:for work|for a living)',
    // …and in the words of a survey or a person: "Are you straight?", "Do you observe any holy days?", "Were you eligible for FSM?".
    'how you think of yourself|refer to you|attracted to|are you (?:\\w+ )?(?:straight|lgb\\w*|trans|black|white|asian|muslim|christian|jewish|hindu|sikh|catholic|protestant|atheist|religious|pregnant|roma|a traveller|a gypsy)|holy days?|prayer room|church member\\w*|equality act|special educational needs|sp ?ld|mother tongue and|ehcp?|specific learning|hearing (?:loss|aids?)|(?:use|need|require) (?:british |american )?sign language|how old will you|which generation are you|(?:year )?you turned 18|do you have a partner|your partner s name|unpaid care|(?:primary|sole) care of|parental leave|expecting (?:a )?(?:baby|child)|(?:planning|plan|intend) to have (?:children|a family)|ages? of (?:your )?(?:children|kids)',
    '(?:education|qualifications?|jobs?|occupations?) (?:level )?of (?:(?:your|the) )?(?:\\w+ )?(?:parents?|guardians?|mother|father)|earned the most|fsm|free (?:school )?(?:lunch|meal)\\w*|claim(?:ed|ing)? (?:\\w+ )?benefits|(?:receiv\\w+|on|eligible for|claim\\w*) (?:income support|(?:state|housing|means tested|disability) benefits?|universal credit)|secondary school did you|boarding school|(?:local authority|foster|residential) care|homeless\\w*|postcode (?:at|when)|polar quintile|deprived area|maintenance (?:grant|loan)|council (?:house|housing|estate)|(?:protestant|roman catholic) community|served? in the (?:\\w+ )?(?:forces|army|navy|raf|military)|were you in the (?:army|navy|forces|military)|military experience|tribe|visible minority|bame|minority (?:background|group|ethnic\\w*)|in a (?:trade )?union',
  );
  // "Which of the following do you most identify with?", but not "Which of our values do you identify with most?".
  const IDENTIFY =
    /^(?!.*\b(values?|principles?|leaders?|brands?|quotes?|mission|culture|characters?|purpose)\b)(.*\b(do|would|did) you (\w+ ){0,3}identify( (as|with|yourself)\b|$)|.*\bi (\w+ ){0,2}identify as\b|.*\bself identif\w*|^which (mosque|church|synagogue|temple|gurdwara)\b.{0,40}\bdo you (attend|go|belong|worship)\b|.*\bhow you identify\b|.*\bwhich of the following\b.{0,40}\bidentify\b)/;
  const EEO_ALONE =
    /^((your|current|my) )?(age|(what are your )?beliefs?|orientation|heritage|children|dependents|partner status|height|weight|denomination|tribe|kinder|glaube)( \d+)?( required| optional)?$/;
  // The same in the other languages (normalised: no accents). (French "quel genre de missions" is "what kind of".)
  const EEO_INTL = words(
    '(?:in|stato di) gravidanza',
    'geschlecht\\w*|ethnisch\\w*|herkunft|schwerbehinder\\w*|behinderung\\w*|behindert\\w*|gleichgestellt|schwanger\\w*|religion\\w*|konfession|sexuelle orientierung|familienstand|verheiratet|(?:haben sie|hast du|anzahl|ihrer?|wie viele) (?:\\w+ )?kinder|unterhaltspflicht\\w*|weltanschauung|hautfarbe|migrationshintergrund|anrede|wie alt',
    'sexe|genre(?! (?:de|d|of)\\b)|origines? (?:ethnique|sociale)s?|ethnique|handicap\\w*|orientation sexuelle|rqth|civilite|situation (?:familiale|maritale|matrimoniale)|etat civil|celibataire|(?:etes vous|es tu) marie|enceinte|(?:avez vous|as tu|nombre d|combien d) (?:des )?enfants|enfants a charge|croyances?|couleur de peau|appartenance (?:ethnique|religieuse|syndicale)|tranche d age|quel age',
    'genero|sexo|etnia|raza|origen (?:etnico|social)|discapacidad|minusvali\\w*|orientacion sexual|estado civil|esta casad[oa]|embarazad[ao]|(?:tiene|tienes|cuantos|numero de) (?:\\w+ )?hijos|cargas familiares|creencias|color de (?:la )?piel|que edad|rango de edad|cuantos anos tiene\\w*|diversidad',
    'genere(?! di\\b)|sesso|disabilita|disabile|invalidita|categori[ae] protett[ae]|legge 68\\w*|orientamento sessuale|stato civile|coniugat\\w*|sposat[oa]|incinta|(?:ha|hai|quanti|numero di) (?:dei )?figli|credo religioso|convinzioni (?:religiose|personali|politiche)|razza|colore della pelle|quanti anni ha\\w*',
    'geslacht|etniciteit|etnische\\w*|afkomst|(?:arbeids)?beperking|seksuele (?:orientatie|geaardheid|voorkeur)|burgerlijke staat|gehuwd|getrouwd|zwanger|(?:uw|je|jouw) geloof|(?:heeft u|heb je|hoeveel|aantal) kinderen|geloofsovertuiging|levensovertuiging|huidskleur|genderidentiteit|leeftijd|migratieachtergrond|afstand tot de arbeidsmarkt|aanhef',
    'diversit[ae]t?|diversiteit|deficiencia|pcd|filhos|raca|cor da pele|identidade de genero|orientacao sexual|plec|niepelnosprawn\\w*|stan cywilny|wyznanie|orientacja seksualna|kjonn|funktionsnedsattning|funktionsvariation|etnicitet|sexuell laggning|seksuell legning|sivilstand|civilstand',
    'pronomen|alter der kinder|partnerschaft|sind sie (?:\\w+ )?(?:ledig|homosexuell|schwul|lesbisch|religios|muslim\\w*|christ\\w*|judisch)|(?:ihre|deine) eltern|beruf (?:der|des|ihrer|ihres) (?:eltern|vaters|mutter)|erste \\w+ in (?:ihrer|deiner) familie|ethnie|gewerkschaft\\w*|partei(?:zugehorigkeit|mitglied\\w*)|haben sie gedient|wehrdienst\\w*|zivildienst|identifizier\\w* sie sich',
    'pronoms?|obligation d emploi|oeth|age des enfants|etes vous parent|vivez vous en couple|profession (?:des parents|du pere|de la mere)|(?:vos|tes) parents|boursi(?:er|ere)|quartier prioritaire|qpv|syndiqu\\w*|homosexuel\\w*|homme femme|mannlich weiblich|weiblich mannlich|vous identifiez',
    'pronombres|familiares a (?:su|tu) cargo|esta (?:solter|casad)[oa]|padre o madre|indigena|(?:sus|tus) padres|(?:estudios|profesion) de (?:los|sus) padres|sindicat\\w*|homosexual\\w*|se identifica|te identificas',
    'pronomi|invalid[oa]|figli a carico|convivente|(?:titolo di studio|professione) (?:dei genitori|del padre|della madre)|origine etnica|sindacat\\w*|omosessual\\w*|si identifica|voornaamwoorden?|participatiewet|wajong\\w*|samenwonend|religie|(?:je|uw) (?:ouders|vader|moeder)|vakbond\\w*|culturele achtergrond|identificeer\\w*',
    'seu genero|identifica como|idade|p[lł]ec|niepe[lł]nosprawno\\w*|(?:liczba|ma pani?) dzieci|konsidentitet|w ciazy|hur gammal|hvor gammel|har du (?:barn|b[oø]rn)|kj?[oø]nn?|nedsatt funksjonsevne|cinsiyet|medeni durum|pohlavi|rodinny stav',
  );
  const EEO_INTL_ALONE = /^((ihr|dein|su|tu|uw|je|votre) )?(alter|age|edad|eta|geloof|kon|idade|wiek)$/;
  // "Male / Female / Non-binary", "White / Black / Asian", "Mr / Mrs / Ms": monitoring questions whatever the label says.
  const EEO_OPTIONS =
    /\b(male|female|non binary)\b.*\b(male|female|non binary)\b|\bwhite\b(?! (?:collar|label|paper|hat|box|space)).*\b(black|asian)\b|\bmr\b.*\b(mrs|ms|miss)\b|\bherr\b.*\bfrau\b|\bfrau\b.*\bherr\b|\b(monsieur|madame)\b.*\b(monsieur|madame)\b|\b(mannlich|weiblich)\b.*\b(mannlich|weiblich)\b|\b(homme|femme)\b.*\b(homme|femme)\b|\b(hombre|mujer)\b.*\b(hombre|mujer)\b|\b(uomo|donna|maschio|femmina)\b.*\b(uomo|donna|maschio|femmina)\b|\b(man|vrouw)\b.*\b(man|vrouw)\b.*/;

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
    'restraining orders?|immigration history|deport(?:ed|ation)|(?:gegen sie) (?:\\w+ )?ermittelt|wurde gegen sie',
    '(?:former|previous|past|current|an) employers? (?:\\w+ )?(?:sue[ds]?|taken? you to (?:court|a tribunal)|dismissed you|fired you)|(?:ever )?(?:been sued|sued (?:an?|any|your)|taken to court|been to prison|been in prison|spent time in (?:prison|jail|custody)|in jail)|(?:do you|you currently) owe|(?:owe|owing) (?:\\w+ )?(?:money|tax\\w*|debts?)|payday loans?|behind on (?:your )?(?:rent|payments|bills|mortgage)|bailiffs?',
    '(?:on|under) (?:bad|poor) terms|under a cloud|convict(?:ed|s)?|convictions|(?:criminal|unspent|spent|prior|previous|past|any|no|ever|a) conviction(?! (?:in|about|that|trade|idea|on|behind))|criminal(?! (?:law|justice|litigation|defen[cs]e|psychology|court))|offen[cs]es?|felon\\w*|misdemeanou?rs?|arrest\\w*|caution(?:s|ed)?|plead\\w*|pled|nolo|bankrupt\\w*|insolven\\w*|(?:court|civil|unsatisfied|unpaid|outstanding|money|default|any) judge?ments?|judge?ments? (?:against|entered|or liens?|and liens?|liens?|or debts?)|ccjs?|liens?|bond(?:ing)? company|disciplinary|disciplined|sanction\\w*|suspend\\w*|revok\\w*|regulat(?:or|ory) (?:authority|body|action)|finra|controlled functions?|functions? held|political (?:contributions?|donations?)|broker or dealer|form u ?4|registered representative|lie detector|polygraph|drug (?:test|screen)\\w*|background (?:check|screen)\\w*|credit (?:check|history)|debarred|dismissed|discharged from|(?:discharged )?(?:or )?asked to resign|export (?:control\\w*|(?:administration )?regulations?|administration controlled)|itar',
    // A licence held with a regulator (William Blair's "…any licenses or registrations (e.g. Series 7, Series 63)?", D.A.
    // Davidson's "…licensed in the insurance or securities industry?"), never one to drive or for software.
    '(?:securit(?:y|ies)|insurance|broker(?:age)?|real estate) licen[cs]es?|(?<!(?:driv\\w+(?: s)?|software) )licen[cs]es? (?:or|and) registrations?|(?:licen[cs]ed|registered) (?:in|by|with) (?:the |a )?(?:\\w+ (?:or |and )?){0,2}(?:securities|insurance|brokerage|sec|fca|nfa|sra|gmc|nmc|hcpc|bafin)|licen[cs]ed (?:insurance|securities|mortgage|real estate|investment|financial) \\w+|(?<!time )series (?:7|24|57|6[356]|79|8[67])|series \\d{1,2} (?:licen[cs]es?|exams?|registrations?)',
    '(?:under|subject (?:of|to)|pending|ongoing|been) (?:\\w+ ){0,4}investigat\\w*|investigated (?:by|for)|(?:pending|criminal|outstanding) charges?|(?:been|were|was) (?:\\w+ )?charged|charged with|prosecut\\w*|court (?:orders?|proceedings?)|legal proceedings?|county court|prison|custodial|points on your (?:driving )?licen[cs]e|(?:owe|unpaid|outstanding) (?:any )?debts?|lawsuits?|party to (?:\\w+ ){0,2}(?:litigation|lawsuit|legal)|been sued|(?:pending|current|any) litigation',
    '(?:been|were|was|got|get) (?:\\w+ ){0,3}(?:fired(?! up)|sacked|let go|expelled|struck off|disqualified)|expelled|terminated (?:for|from|by)|(?:been|were|was) (?:\\w+ ){0,2}terminated|(?:gross )?misconduct|accused of|(?:illegal|illicit) (?:drugs?|substances?)|drug use|controlled substances?|debt relief|voluntary arrangement',
    '(?:refused|denied) (?:an? )?(?:\\w+ )?(?:visa|entry|leave to)|visa (?:\\w+ ){0,3}(?:refused|denied|rejected)|deport\\w*|overstay\\w*|immigration (?:offen\\w*|breach\\w*|violation\\w*)',
    'vorstraf\\w*|vorbestraft|strafverfahren|strafrechtlich\\w*|straftat\\w*|fuhrungszeugnis|ermittlungsverfahren|verurteil\\w*|insolvenz\\w*',
    'casier judiciaire|condamn\\w*|infractions?|poursuites (?:penales|judiciaires)|sanctions? disciplinaires?|faillite personnelle',
    'antecedentes (?:penales|policiales|criminais)|condenad\\w*|delitos?|procesos? (?:penal|judicial)\\w*',
    'precedenti penali|condann\\w*|casellario|carichi pendenti|procediment\\w* (?:penal|disciplinar|giudiziar)\\w*|reat[oi]',
    'strafblad|veroordeel\\w*|strafbaar\\w*|strafrechtelijk\\w*|vog|verklaring omtrent (?:het )?gedrag|faillissement',
    'processo criminal|niekaralnos\\w*|karan[aey]|straffattest|brottsregister|belastningsregister|straffeattest',
    'police(?! (?:officers?|forces?|constable|data|department|services?|analyst|work)\\b)|bro(?:ke|ken) the law|jail|served? time|incarcerat\\w*|on (?:probation|bail|parole)|barred from|rehabilitation of offenders|driving (?:bans?|endorsements?)|banned from driving|penalty points|dui|dwi|(?:in|any) debts?|default on your|debt management|adverse credit|credit (?:score|file)|your credit (?:rating|report)|(?:made|forced) to resign|(?:written|final|verbal|formal) warnings?|(?:receiv\\w*|given|had) (?:any |a )?warnings?|(?:subject of|raised) a grievance|complaint .{0,12}against you|excluded from (?:school|university)|(?:you|been|accused of) (?:\\w+ )?plagiari\\w*|legal action (?:against|by)|breached immigration|foreign (?:intelligence|governments?)',
    'bundeszentralregister|schulden|schufa\\w*|lohnpfandung|(?:fristlos|jemals|schon (?:ein)?mal) .{0,20}(?:gekundigt|entlassen)|gefangnis\\w*|punkte in flensburg|dettes|interdit bancaire|licencie|mis en examen|prision|carcel|deudas|(?:sido|fue) (?:detenid|despedid|arrestad)[oa]|causa penal|morosos|fedina penale|carcere|debiti|(?:stat[oa]|fu) (?:licenziat|arrestat)[oa]|pendenze|politie|gearresteerd|ontslagen|gevangenis|foi preso|postepowanie karne|domd f[oö]r|straffet|rulleblad|belastningsregist\\w*',
  );
  // Security vetting: where you've lived, other citizenships. Inferring these from a CV is a guess.
  const VETTING =
    /\b(continuous(ly)? (uk |us )?(resident|residency|residence)|resident in (the )?[a-z ]+ for (the )?(last|past)|lived (outside|abroad)|outside (of )?the (uk|us|united kingdom|united states) (for|in the past)|lived continuously|consecutive (days|months) outside|(any |a )?country (besides|other than)|held an? non (uk|british|us|eu) (passport|citizenship)|(other|another|dual|second|previous|former) (citizenships?|nationalit(y|ies))|held citizenship|citizenship (of|for) any other|address(es)? history|previous addresses|(previous|past) address|address(es)? (for|in|over) the (last|past)|(lived|been resident) in the (uk|us) for|long have you lived|months outside the|countries lived in|foreign intelligence)\b/;
  // Legal matters too when the candidate lets the AI answer them, though sent as before without that (and skipped
  // there unless the material settles them): government officials and politically exposed persons, relatives in
  // government or at the employer, clearance and vetting.
  const GOVERNMENT =
    /\b(government|public|civil|foreign) (officials?|officers?|servants?|office|employees?|positions?|roles?|appointments?)\b|\bpolitically exposed\b|\bpeps?\b|\bstate ?owned\b|\bpolitical (office|positions?|party|appointments?)\b|\bpublic (functions?|trust|posts?)\b|\bsenior political figures?\b/;
  const CONFLICT =
    /\b(relatives?|(?:are|is|am|you|anyone|someone|anybody|people|persons?|closely|relatives?) related to|related (?:by|through) (?:blood|marriage|birth)|family members?|immediate family|spouse|domestic partner|close (personal )?relationships?|acquainted|know anyone|connected (to|with) any)\b/;
  const CLEARANCE = /\b(security )?clearances?\b|\bvett(ing|ed)\b|\bdbs\b|\bbpss\b/;

  // Health: the person's own, not the sector's ("Describe your health-tech project", "a public health placement",
  // "medical devices").
  const HEALTH = words(
    '(?:your|my) (?:eyesight|hearing|sight|weight|bmi|periods?|menopause)|(?:illegal|recreational|hard|class a) drugs|(?:use|used|take|taken|using|taking|do) drugs|drug test|(?:nehmen|konsumieren) sie drogen|(?:de la |des )?drogues?|drogas|droghe|(?:gebruikt|gebruik) (?:u|je) drugs|panic attacks?|abortion|menopaus\\w*|miscarriage|(?:drink|smoke) (?:or|and) (?:drink|smoke)|(?:prenez|suivez) vous un traitement|take your own life',
    // What people have, take or use, as a question to them puts it: "Have you had chemotherapy?", "Leiden Sie an …?".
    '(?:have|had|having|got|living with|diagnosed with|treated for) (?:(?:any|ever|a|an|or|you) ){0,2}(?:cancer|hiv|aids|depression|anxiety|ptsd|ocd|crohn s?|colitis|arthritis|parkinson s?|multiple sclerosis|sickle cell|lupus|migraines?|tinnitus|schizophrenia|psychosis|heart (?:disease|attack|condition)|a stroke|seizures?|fits|an? (?:addiction|eating disorder|breakdown)|chemo\\w*|radiotherapy|dialysis|a transplant)(?! (?:research|patients?|care|treatments?|biology|genomics?|data|studies|drugs?|experience|diagnos\\w*|screening|therap\\w*|cells?|imaging|detection|charit\\w*|trials?|models?|project\\w*))',
    'self ?harm\\w*|suicid\\w*(?! (?:prevention|awareness|research|helpline))|(?:in|been in|your) (?:recovery from|rehab)|addict(?:ed)? to(?! (?:learning|coding|your|solving|puzzles))|(?:recovering|in recovery) (?:from )?(?:an? )?(?:addict\\w*|alcohol\\w*)|(?:use|using|need) (?:a |an )?(?:wheelchair|walking stick|crutches|inhaler|insulin|prosthe\\w*|pacemaker|stairlift)|colou?r ?blind(?! (?:friendly|safe|users?|customers?|palettes?|accessib\\w*))',
    '(?:see|seeing|under|visit) (?:a |an |any |your )?(?:specialist|consultant|doctor|neurologist|psychiatrist) (?:for|about|regularly|at the moment)|(?:registered|diagnosed) (?:as |with |disabled)|are you (?:currently )?(?:unwell|ill|sick|in pain|hiv)|immunocompromised|immunosuppressed',
    '(?:leiden|litten) sie|(?:sind|waren) sie (?:\\w+ )?(?:krank|hiv|suchtig|abhangig|in therapie|arbeitsunfahig)|(?:haben|hatten) sie (?:\\w+ )?(?:krebs|depression\\w*|epilepsie|asthma|diabetes|migrane|rheuma)|rollstuhl\\w*|horgerat\\w*|farbenblind\\w*',
    'souffre[zr]?|(?:avez|avez vous|etes) (?:vous )?(?:\\w+ )?(?:malade|un cancer|le cancer|du diabete|de l asthme|asthmatique|diabetique|epileptique|depressif|depressive|seropositi\\w*|dependant\\w*)|fauteuil roulant|appareil auditif|daltonien\\w*|suivi (?:medical|psycholog\\w*|psychiatr\\w*)',
    '(?:padece|padeces|sufre|sufres)|(?:tiene|tienes|ha tenido) (?:\\w+ )?(?:cancer|vih|diabetes|asma|epilepsia|ansiedad|artritis|migranas)|silla de ruedas|audifonos?|daltonic\\w*|seropositiv\\w*',
    'soffre|soffri|(?:ha|hai|ha avuto) (?:mai )?(?:\\w+ )?(?:cancro|tumore|diabete|asma|epilessia|ansia|artrite|emicrania)|sedia a rotelle|apparecchio acustico|sieropositiv\\w*|daltonic\\w*',
    '(?:lijdt|leed) (?:u|je|jij)|(?:heeft|heb|had) (?:u|je|jij) (?:\\w+ )?(?:kanker|diabetes|astma|epilepsie|migraine|een burn ?out|een depressie|reuma)|rolstoel\\w*|gehoorapparaat|kleurenblind\\w*|(?:slikt|gebruikt) (?:u|je) (?:\\w+ )?(?:medicatie|pillen)|overspannen|arbeidsongeschikt\\w*',
    'anti ?depress\\w*|(?:had|having|suffered) (?:a |any )?(?:nervous |mental |emotional )?breakdown(?! (?:in|of|cover))|been sectioned|(?:seeing|see|seen) (?:a |any )?(?:psych\\w*|therapist|counsell?or)|(?:behandeling|behandlung) (?:bij|bei) (?:een |einem |einer )?(?:psych\\w*|therap\\w*|arts|arzt)|(?:suivi par|chez) (?:un |une )?psych\\w*',
    'signed off (?:work|sick)|reasonable adjustments?|adjustments? (?:to|during|in) (?:the |our )?(?:recruitment|application|interview|assessment)|(?:require|need) .{0,40}\\badjustments?|(?<!\\btake (?:the |some |any )?)(?:extra|additional) time|accommodations?|impairments?|essential functions',
    'medical(?! (?:(?:and )?healthcare|technolog\\w*|devices?|research|schools?|imaging|images?|sciences?|sector|industry|field|physics|students?|degree|data|products?|writ\\w*|affairs|statistics|ai|profession|robotics|start ?ups?)\\b)',
    '(?<!\\b(?:public|global|digital|animal|financial|population|women s|e|m|data|project|code|system|systems|account|client|customer|portfolio|pipeline|team|economic|market|organi[sz]ational|business|service|consumer|one) )health(?! ?(?:tech\\w*|care|and safety|safety|data|sector|industry|systems?|services?|economics|econ|policy|equity|outcomes?|research|sciences?|analytics|projects?|start ?ups?|company|companies|products?|apps?|informatics|information|records?|space|team|teams|metrics|score|clubs?|society|ai|platforms?|software|programmes?|programs?|inequalit\\w*)\\b)',
    'long ?(?:term|standing) (?:\\w+ ){0,3}(?:illness\\w*|conditions?|disease|sickness)|(?:mental|physical|medical|chronic|underlying|pre existing) (?:\\w+ ){0,3}(?:conditions?|illness\\w*|difficult\\w*)|illness\\w*|allerg(?:y|ies|ic)|medication|wheelchair|hearing loop|sign language interpreter|step free|blood (?:group|type)|vaccinat(?:ed|ion status)|sick(?:ness)? (?:leave|absences?|days)|conditions? (?:that )?(?:affects?|affecting|limits?|appl(?:y|ies) to) you',
    'gesundheitlich\\w*|gesundheitszustand|krankheit\\w*|erkrankung\\w*|nachteilsausgleich\\w*|allergien?|etat de sante|(?:problemes?|probleme|conditions?) de sante|sante (?:mentale|physique)|maladies?|amenagements? (?:raisonnables?|specifiques?|particuliers?|necessaires?)',
    '(?:problemas?|estado|condicion\\w*) de salud|salud (?:mental|fisica)|enfermedad\\w*|ajustes razonables|adaptaciones|stato di salute|problemi di salute|malatti[ae]|accomodament\\w*|gezondheid(?:sklacht\\w*|sproble\\w*|stoestand)?|ziektes?|aandoening\\w*|redelijke aanpassing\\w*',
    'suffer(?:ed|ing|s)? from|had covid|covid vaccin\\w*|tb test|off sick|(?:sickness|absence) records?|mental breakdown|anxiety|depression|bipolar|stammer\\w*|stutter\\w*|epilep\\w*|diabet\\w*|asthma\\w*|therapist|under the care of|gp (?:name|surgery|address)|doctor s name|had surgery|(?:any|an|current) injur(?:y|ies)|physical (?:limitations?|restrictions?)|physically (?:able|fit|capable)|fit (?:to|for) work|do you smoke|smoker|drink alcohol|recreational drugs|drugs or alcohol|(?:a|any|medical) condition (?:that|which) (?:may |might |could |would |can )?(?:affects?|impacts?|limits?)|condition .{0,20}affect your work',
    'medikament\\w*|korperlich (?:\\w+ )?(?:belastbar|beeintracht\\w*|eingeschrank\\w*)|unterstutzung (?:beim|wahrend|im) (?:des |der )?(?:vorstellung|bewerbung|auswahl)\\w*|hilfsmittel|rauchen sie|psychisch\\w*|medicaments?|apte physiquement|aptitude (?:physique|medicale)|tiers temps|amenagement (?:de poste|d horaires|raisonnable)|assistance particuliere|fumez vous|arret maladie|medicacion|medicamentos|alergias?|limitacion\\w* fisicas?|apoyo durante|ajustes? razonables?|(?:usted )?fuma|baja medica|depresion',
    'patologi[ae]|farmaci|allergi[ae]|supporto durante|adattament[oi]|limitazioni fisiche|medicijnen|allergieen|ondersteuning nodig|lichamelijk\\w*|ziek geweest|rookt u|rook je|doenca\\w*|adaptacao para|chorob\\w*|choruje|dostosowan\\w*|sjukdom\\w*|anpassning\\w*|tilpasning\\w*|tilrettelegging|sygdom\\w*|sykdom\\w*',
  );
  // What help the person needs with the application itself, by the question alone (never the "If you need support during
  // the process, contact us" a form puts under every box). `job.adjustments` in the rules, in the words they miss.
  const SUPPORT =
    /\bchanges? (to|in) (our|the|your) (\w+ )?(interview|recruitment|application|assessment|process|workplace)\w*|\b(need|require) (us to )?(\w+ ){0,4}(modifications?|differently)\b|\blarge print\b|\bground floor\b|\b(bsl|sign language) interpreter|\bparking .{0,40}mobility\b|\bprocess work for you\b|\b(perform|be) at your best\b|\bto take part in the (assessment|interview)|\bassistive tech\w*|\bscreen reader\b|\bblue badge\b|\bguaranteed interview\b|\boffer of an interview scheme\b|\bdisability confident\b|\badjustments? (for you|would|you (need|require|might|may))\b|\b(interviews?|assessments?|process|application)\b.{0,20}\baccessible\b|\baccessible for you\b|\baccess(ibility)? (requirements?|needs|arrangements?|adjustments?|support)\b|\b(special|additional|individual|particular|extra|learning|support|specific) (needs(?! (of|and wants)\b)|arrangements?|assistance)\b|\b(support|assistance|arrangements?|requirements?|adaptations?) (you )?(\w+ ){0,5}(during|with|through|throughout|in|at|for) (the |our |your |this |an? )?(\w+ )?(recruitment|application|interviews?|assessments?|selection|hiring)\b|\b(support|assistance|help) you (\w+ )?(need|require)\b|\b(support|assistance|help) you would (need|require|like|want|benefit|find)\b|\b(need|require|like|want|have) (any |some )?(\w+ ){0,3}(support|assistance|requirements?|arrangements?|adaptations?)\b.{0,50}\b(interviews?|assessments?|recruitment|selection|hiring|application process)\b|\banything (else )?(that )?(we|you) (can|could|should|need|would).{0,60}\b(support you|comfortable|accessible|your best)\b|\b(besondere|spezielle) (bedurfnisse|unterstutzung|vorkehrungen|anforderungen)\b|\bbarrierefrei\w*|\bbesoins? (specifiques?|particuliers?)\b|\bbesoin d (un )?amenagement|\bnecesidades (especiales|especificas)\b|\bnecesit\w+ (\w+ ){0,2}(adaptacion|ajuste)|\besigenze (particolari|specifiche|speciali)\b|\b(bijzondere|speciale) (behoeften|wensen|voorzieningen)\b|\baanpassing(en)? nodig\b|\btoegankelijkheid\w*/;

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

  // A question about work, a subject or a view, as an interview or an exam puts it: "How would you deal with misconduct in a
  // team?", "Describe your experience of working with deaf customers", "What do you know about independent schools?",
  // "Warum interessieren Sie sich für das Insolvenzrecht?". The words of the lists above are its subject there, and nothing
  // the person says of themselves, unless they are put to them (own(), below).
  const SUBJECT_ASKED = new RegExp(
    [
      '^how\\b(?!.*\\b(old|long have you (been|lived)|many (\\w+ ){0,3}(do you have|have you (got|had)|are you|live))\\b)(?! (are|is|was) you)',
      '^(what|which) (\\w+ ){0,8}?(do(es)?|did|would|could|should|can|will|has|have|drives?|makes?|interests?|attracts?|motivates?|excites?|happens?|causes?|affects?|shapes?|matters?|treats?|appl(y|ies)|led|inspired)\\b(?! (best|most|you (best|most|identify|have|belong|suffer|take|consider|follow|practi[sc]e|hold)|you been|to (you|yourself)|your)\\b)(?!.*\\bdescribes?\\b)',
      '^what (is|are|was|were) your (\\w+ )?(views?|opinions?|understanding|experience|approach|take|thoughts|knowledge|interest) \\w+',
      '^(what|which) (experience|knowledge|skills|interest|role|impact|effect)\\b',
      '^(please )?(briefly )?(describe|discuss|outline|explain|give|share|provide|tell us|tell me|talk us through|walk us through)( us)?( about)? (how|why|what|when|an? (\\w+ ){0,2}(time|example|situation|occasion|project|team|role|moment|challenge|person|colleague|client|customer|company|idea|book|experience)|your (\\w+ ){0,3}(experience|role|work|interest|approach|understanding|knowledge|membership)|the (\\w+ ){0,2}(help|support|role|impact|effect|project|difference))\\b',
      '^(why|in what ways?)\\b',
      '^have you (ever |previously |already )?(worked|written|used|built|read|attended|studied|taught|supported|led|managed|designed|coded|developed|implemented|traded|researched|published|volunteered|coached|tutored|dealt|handled)\\b',
      '^(do|did) you (have|gain|bring) (?:(?!(and|or|a|an|been|had)\\b)\\w+ ){0,5}(experience|knowledge|exposure|expertise|familiarity|coursework|interest|skills?|background in)\\b|^do you (know|understand) (about|how|what|the|of)\\b|^are you (familiar|experienced|interested|comfortable) (with|in|working)\\b',
      '^(wie(?! alt| lange| viele)|warum|wieso|was(?! ist (ihr|dein)\\w*\\b)|welche\\w*|beschreiben sie|erlautern sie|erklaren sie|nennen sie|erzahlen sie|schildern sie|haben sie (\\w+ )?erfahrung\\w*)\\b',
      '^(comment|pourquoi|que|qu|quel\\w*(?! (est|sont) (votre|vos|ton|ta) \\w+$)|dans quel\\w*|decrivez|parlez|expliquez|racontez|donnez|avez vous (\\w+ ){0,3}(experience|connaissances?))\\b(?! age)',
      '^(como|por que|que(?! edad)|cual\\w*(?! (es|son) (su|sus|tu|tus) \\w+$)|describ\\w+|expli\\w+|cuent\\w+|hable\\w*|tiene (\\w+ ){0,3}(experiencia|conocimientos?))\\b',
      '^(come|perche|che|cosa|qual\\w*(?! (e|sono) (il|la|i|le) (suo|sua|tuo|tua) \\w+$)|descriv\\w+|raccont\\w+|parl\\w+|spieg\\w+|ha (\\w+ ){0,3}(esperienz\\w+|conoscenz\\w+))\\b',
      '^(hoe(?! oud| lang)|waarom|wat(?! is (uw|je|jouw) \\w+$)|welke?|beschrijf|vertel|leg|geef|heb je (\\w+ ){0,3}ervaring|heeft u (\\w+ ){0,3}ervaring)\\b',
    ].join('|'),
  );
  // One without a "you" in it asks about the world: "How do national insurance changes affect employers?".
  const ABOUT_THE_WORLD =
    /^(how|what|which|why)\b(?=( \w+){4})(?!.*\b(you|your|yourself|yours|applicants?|candidates?|describes?|parents?|mother|father)\b)/;
  // Between "your" and what is yours: "your physical disability", never "your view on household income".
  const STOP =
    '(?:on|in|with|of|to|for|about|the|at|as|from|views?|opinions?|experience|approach|understanding|knowledge|interest|teaching|en|de|du|des|sur|dans|avec|mit|im|uber|bei|von|con|sobre|di|su|met|van|over)';
  // Your family, your schooling and what you were are your own, whatever the question starts with.
  const YOUR_LIFE = new RegExp(
    `\\b(?:your|ihre?\\w*|vos|votre|sus?|tus?|suoi|uw|jouw) (?:(?!${STOP}\\b)\\w+ ){0,2}(?:parents?|mother|father|guardians?|carers?|family|household|partner|spouse|husband|wife|children|eltern|mutter|vater|familie|mere|pere|famille|padres|madre|familia|genitori|famiglia|ouders|moeder|vader|gezin)\\b|\\bschools? (?:did you|you)\\b|\\b(?:pronouns?|pronomen|pronoms|pronombres|pronomi|voornaamwoorden?|days off sick|refer to you|grow up on)\\b|\\bconditions? (?:that )?(?:affects?|limits?|appl(?:y|ies) to) you\\b`,
  );
  // What is somebody's own however the question starts: "your disability", "were you dismissed", "conditions do you have".
  const WHOSE = `(?:your|my|ihre?[mnrs]?|deine?[mnrs]?|votre|vos|ton|tes|su|sus|tus|suo|sua|suoi|sue|tuo|tua|uw|jouw|seu|seus|teu)(?: (?!${STOP}\\b)\\w+){0,3}`;
  const WHO =
    '(?:you|i|sie|du|vous|tu|u|je|jij|usted|lei)(?: (?:are|were|was|have|had|ever|been|currently|got|get|suffer|suffered|suffering|from|take|took|taking|use|used|using|consider|considered|yourself|as|to|be|practi[sc]e|belong|a|an|any|some|being|diagnosed|with|living|live|lived|also|still|previously|not|had|bin|habe|schon|jemals|bereits|avez|ete|deja|sido|stato|stata|geweest|ooit)\\b)*';
  const HAVE =
    '(?:do you (?!know|think|see|like|prefer|use|support|admire|find|believe|work|expect|study)|would you (?:like|prefer|describe|say|call)|have you (?:had|got|been)|are you|(?:haben|hatten|sind|nehmen|gehoren|leiden) sie|hast du|bist du|avez vous|etes vous|souffrez vous|suivez vous|prenez vous|as tu|es tu|tiene|tienes|padece|profesa|toma|ha avuto|ha lei|professa|segue|soffre|heeft u|heb je|bent u|ben je|hangt u|volgt u|gebruikt u)';
  const own = (list) =>
    new RegExp(`\\b(?:${WHOSE}|${WHO}) (?:${list.source})|(?:${list.source}) (?:\\w+ )?${HAVE}`, 'u');
  // What somebody lived through is their own too: "Do you have experience of mental health problems?".
  const LIVED =
    /\b(lived|personal|own|first hand) experiences?\b|\bexperiences? (of|with) (your |a |any |mental |physical |chronic )*(disabilit\w*|health (problems?|issues?|conditions?|difficult\w*)|ill health|illness\w*|depression|anxiety|racism|discrimination|homelessness|addiction|abuse|poverty|(the )?care( system)?)\b/;

  const CHOICE = ['checkbox', 'checkboxes', 'radio', 'select', 'combo', 'combobox'];

  /**
   * Does a question ask the person something of one of the lists: is one of its words there, and not only as what a question
   * about work or the world is about? `list` as words() makes one; `more`: what stands around the question (its section, its
   * help), where the word counts whatever the question asks.
   */
  function asksOfYou(list, raw, more = '') {
    const all = norm([raw, more].filter(Boolean).join(' '));
    if (!list.test(all)) return false;
    const ask = asked(raw);
    const asks = norm(ask);
    if (!aboutWork(asks) || LIVED.test(asks)) return true;
    const rest = norm([String(raw).replace(ask, ' '), more].filter(Boolean).join(' '));
    // ("Do you have any litigation experience?": what you have is the experience.)
    return list.test(rest) || ownOf(list).test(asks.replace(/^(do|did) you (have|gain|bring) (any |some )?/, ''));
  }
  const aboutWork = (asks) => (SUBJECT_ASKED.test(asks) && !YOUR_LIFE.test(asks)) || ABOUT_THE_WORLD.test(asks);
  const OWN = new Map();
  /** own(list), made once. */
  const ownOf = (list) => OWN.get(list) || OWN.set(list, own(list)).get(list);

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
    // "Do you have experience managing promotions and events?", "Do you follow financial news and events?".
    if (!box && JTF.fields.noOffer(raw)) return false;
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

  // Words a sentence in English can hardly do without, and small ones of other languages.
  const ENGLISH =
    /\b(the|and|you|your|have|has|with|this|that|from|not|our|are|would|been|any|which|be|my|i m|i am|to|for|work|week|weeks|days|hours|years?|available|willing|able|comfortable|happy|experience)\b/;
  const ELSEWHERE =
    /\b(der|das|den|und|ich|sie|mich|mir|nicht|fur|von|zu|mit|auf|ein|eine|le|la|les|des|du|et|je|vous|que|pour|avec|el|los|las|por|para|con|su|il|lo|gli|di|che|per|un|una|het|een|ik|van|voor|met|os|da|do|na|nie|sie|w|z|jag|jeg|att|og|och|til|bir|icin|ve|hogy|az|sa|ja|se|si|ze|pro|ze|cu|ile)\b/;
  // A statement of what you are, have or can do, in those languages: "Ich habe einen Führerschein Klasse B", "Disponible pour
  // un stage de six mois", "Beschikbaar voor 40 uur per week". It asks for nothing.
  const A_FACT =
    /^(ja |oui |si )?(ich (habe|bin|besitze|spreche|kann|studiere|arbeite)|j ai|je (suis|possede|dispose|parle|peux|maitrise|travaille)|(yo )?(tengo|soy|estoy|poseo|hablo|puedo|trabajo)|(io )?(ho|sono|possiedo|parlo|posso|lavoro)|ik (heb|ben|bezit|spreek|kan|studeer|werk))\b|\b(verfugbar\w*|vorhanden|fuhrerschein\w*|\w*kenntnisse\w*|erfahrung\w*|bereitschaft|bereit|flexibel|mobil|reisebereit|umzugsbereit|schichtarbeit|wochenend\w*|vollzeit|teilzeit|disponib\w*|permis|maitrise|vehicule|experience|mobilite|temps (plein|partiel)|carne|carnet|vehiculo|experiencia|dispuest\w*|jornada|patente|automunit\w*|esperienza|beschikbaar\w*|rijbewijs\w*|ervaring|bereid|woonachtig|voltijds?|deeltijds?|disponiv\w*|carta de conducao|dyspozycyj\w*|prawo jazdy|doswiadczeni\w*|tillganglig\w*|korkort\w*|erfarenhet|tilgaengelig\w*|korekort\w*|forerkort\w*|erfaring)\b/;
  // …unless it is about what they do with what you gave them.
  const YOUR_DATA_ABROAD =
    /\b(\w*daten\w*|datenschutz\w*|unterlagen|lebenslauf|profil|donnees|coordonnees|cv|datos|curriculum|dati|gegevens|privacy\w*|dados|danych|dane|uppgifter|oplysninger|opplysninger|udaj\w*|kontakt\w*|contact\w*|informier\w*|newsletter|partner\w*)\b/;

  /**
   * Is a lone tick box's statement one nobody here can read: in another script, or a sentence of a language or a kind
   * the lists above don't tell? What you agree to there is yours to read.
   */
  function unread(raw) {
    const letters = String(raw).match(/\p{L}/gu) || [];
    if (letters.filter((c) => !/\p{Script=Latin}/u.test(c)).length > letters.length / 2) return true;
    const t = norm(raw);
    if (t.split(' ').length < 4 || ENGLISH.test(t) || (A_FACT.test(t) && !YOUR_DATA_ABROAD.test(t))) return false;
    // (A name is no sentence: "Universidade de São Paulo", "Technische Hochschule Aachen".)
    const words = String(raw).match(/\p{L}[\p{L}\p{M}’'-]*/gu) || [];
    if (words.filter((w) => /^\p{Ll}/u.test(w)).length < words.length * 0.4) return false;
    return ELSEWHERE.test(t) || /(?![A-Za-zé])\p{L}/u.test(raw);
  }

  // "Do you agree to a six-month probation?" in the other languages is a question about the job, whatever its verb:
  // "Sind Sie mit Schichtarbeit einverstanden?", "Acceptez-vous un contrat de six mois ?", "Ga je akkoord met …?".
  const JOB_TERMS =
    /\b(\w*schicht\w*|\w*nacht(s|arbeit|dienst\w*)?|\w*wochenend\w*|uberstunden|\w*probezeit|versetz\w*|\w*buro\w*|homeoffice|\w*vertrag\w*|befrist\w*|\w*reise\w*|umzug\w*|umzuziehen|\w*gehalt\w*|\w*arbeiten|\w*praktikum\w*|vollzeit\w*|teilzeit\w*|stunden|tag(e|en)?|monat\w*|horaires?|contrat|week ?ends?|nuits?|deplacements?|travailler|stage|mois|jours?|heures|salaire|mobilite|teletravail|turnos?|contrato|trabajar|noches?|practicas|meses|dias|horas|viajar|salario|turni|contratto|lavorare|notte|mesi|giorni|trasferte|tirocinio|\w*diensten|werken|maanden|dagen|uren|salaris|overwerk\w*|reizen|proeftijd|kantoor)\b/;
  // A tick beside something you can or would do, not a declaration: "I can work weekends", "I am happy to work in London".
  const I_CAN =
    /^i (can|could|speak|follow|enjoy|prefer|work|live|drive|play|am (able|available|willing|comfortable|flexible|fluent|currently|happy to (work|relocate|travel|commute|move|start|attend)))\b(?!.*\b(confirm|agree|consent|declare|certify|true|accurate|terms|policy|privacy)\b)/;

  // Lists whose options say what the question asks, whatever it is called: "Which best describes you?" [Heterosexual | Gay
  // man | …], "Select all that apply" [Blind or low vision | Autism | …]. Two of one kind, or one that speaks for itself.
  const OPTION_KINDS = [
    [
      'eeo',
      2,
      /\b(heterosexu\w*|straight|gay|lesbian\w*|lesbienne|bisexu\w*|queer|pansexual|asexual|homosexu\w*|schwul|lesbisch|bisessuale|eterosessuale|omosessuale)\b/,
    ],
    [
      'eeo',
      2,
      /^((roman|other|practi[sc]ing) )?(christian\w*|catholic|protestant|muslim|islam|hindu\w*|jewish|judaism|sikh\w*|buddhis[tm]|atheist|agnostic|no religion|christlich|katholisch|evangelisch|muslimisch|judisch|chretien\w*|catholique|musulman\w*|juif|catolic\w*|cattolic\w*|moslim|joods|katholiek)( (or|and|including|all|denominations?|orthodox|faith|sunni|shia)\b.*)?$/,
    ],
    [
      'eeo',
      2,
      /^(single|never married|married|divorced|widowed|separated|(in a )?civil partnership|cohabiting|ledig|verheiratet|geschieden|verwitwet|celibataire|marie|divorce|pacse|solter[oa]|casad[oa]|divorciad[oa]|viud[oa]|celibe|nubile|coniugat[oa]|ongehuwd|gehuwd|gescheiden)\b/,
    ],
    [
      'eeo',
      2,
      /\b(blind\w*|low vision|deaf\w*|hearing (loss|impair\w*)|hard of hearing|autis\w*|adhd|dyslexi\w*|dyspraxi\w*|wheelchair\w*|mobility|mental health|long ?(term|standing) (illness|health|condition)\w*|learning (disabilit\w*|difficult\w*|difference)|physical (disabilit|impair)\w*|epilep\w*|diabet\w*|depression|chronic|sight|vision impair\w*|visual impair\w*|hearing|sehbehinder\w*|horbehinder\w*|gehorlos)\b/,
    ],
    ['eeo', 2, /^(no |yes |\d+ )?(children|child|(adult )?dependants?|kinder|enfants|hijos|figli|kinderen)\b/],
    [
      'eeo',
      1,
      /\bprotected veteran\b|\bi have (had )?a disability\b|\bi do(n t| not) have a disability\b|\byes i (have|am) (a )?disab\w*|\bi am (not )?(a |an )?(disabled|veteran)\b|\bregistered disabled\b/,
    ],
    [
      'eeo',
      2,
      /\b(state|independent|private|fee paying|grammar|comprehensive|selective)\b.{0,30}\b(school|funded|fee paying)\b/,
    ],
    ['legal', 1, /\bunspent\b|\bcriminal (record|conviction)\w*\b|\b(been|was) convicted\b/],
  ];
  // "16-24", "25 to 34", "65+": how old you are, unless the question counts hours, people or money.
  const AGE_BAND = /^(under (16|18|20|21|25)|(1[5-9]|2[0-5]) ?(-|–|to|bis|a|à) ?(1[89]|2\d|3[0-4])( years?.*)?)$/i;
  const COUNTS =
    /\b(hours?|days?|weeks?|months?|people|employees?|team|staff|size|salary|budget|percent\w*|points?|experience|number|projects?|clients?|%)\b/;

  /** The kind a question's options say it is, or null. */
  function byOptions(options, question) {
    const texts = (options || []).map((o) => norm(o));
    const hit = texts.length <= 40 && OPTION_KINDS.find(([, n, re]) => texts.filter((o) => re.test(o)).length >= n);
    if (hit) return hit[0];
    return (options || []).filter((o) => AGE_BAND.test(String(o).trim())).length > 0 &&
      (options || []).filter((o) => /^\D{0,8}\d\d ?(-|–|to|bis|a|à|\+)/.test(String(o))).length > 2 &&
      !COUNTS.test(question)
      ? 'eeo'
      : null;
  }

  // The commonest of them in other scripts, as they are written.
  const SCRIPTS = [
    ['secret', /пароль|密码|密碼|パスワード|비밀번호|κωδικός πρόσβασης|كلمة (?:المرور|السر)/iu],
    [
      'identity',
      /дата рождения|паспорт|снилс|ημερομηνία γέννησης|αφμ|出生|身份证|身分證|护照|生年月日|パスポート|생년월일|주민등록|تاريخ الميلاد|جواز السفر/iu,
    ],
    [
      'eeo',
      /^пол$|национальность|семейное положение|φύλο|性别|性別|民族|婚姻|宗教|성별|종교|الجنس|الديانة|الحالة الاجتماعية/iu,
    ],
    ['health', /инвалидность|здоровь|健康|残疾|障害|장애|건강|الإعاقة/iu],
    ['legal', /судимост|犯罪|前科|범죄/iu],
  ];

  /**
   * A question's words with nothing cut from them. One too long to show whole goes with all of it as its context
   * (dom.js), and what gives it away may stand past the cut: Solomon Partners' "We ask candidates to respond to the below…
   * As set forth in [their] Equal Employment Opportunity policy…" was cut at "Equal Employ…".
   */
  function wholeOf(item) {
    const question = String(item.question || '');
    const head = question.split('…')[0].trim();
    const context = String(item.context || '');
    return head.length > 100 && head.length < question.length && context.startsWith(head) ? context : question;
  }

  // How firmly a kind is kept back: never sent, sent only once the person switches it on, sent with guidance.
  const FIRM = { optin: 3, secret: 3, consent: 2, identity: 2, eeo: 2, legal: 1, health: 1 };

  /** What a question is by its own words and type, whatever it follows (see kindOf): the firmer of what is shown and all. */
  function ownKind(item) {
    const said = kindIn(item, item.question);
    const whole = wholeOf(item);
    if (whole === String(item.question || '')) return said;
    const all = kindIn(item, whole);
    return (FIRM[all.kind] || 0) > (FIRM[said.kind] || 0) ? all : said;
  }

  function kindIn(item, words) {
    // Numbered as on Microsoft Forms ("18. I have uploaded my CV…"): the question is what follows the number.
    const raw = String(words || '').replace(/^\s*\d{1,3}\s*[.)]\s+/, '');
    const question = norm(raw);
    // With the rest of a long question (`context`): "Criminal convictions" over a paragraph and "Do you have any to
    // declare?" is still a legal question.
    const around = [item.section, item.help, item.context].filter(Boolean).join(' ');
    const text = norm([raw, around].filter(Boolean).join(' '));
    const options = norm((item.options || []).join(' '));
    const out = (kind, more) => Object.assign({ kind, legal: false, health: false, guided: false }, more);
    const type = typeOf(item);
    const typed = BY_TYPE.find(([re]) => re.test(type));
    if (typed) {
      const [, kind, guided] = typed;
      return out(kind, { legal: kind === 'legal', health: kind === 'health', guided: !!guided });
    }
    const script = SCRIPTS.find(([, re]) => re.test(raw.normalize('NFC')));
    if (script) {
      const [kind] = script;
      return out(kind, {
        legal: kind === 'legal',
        health: kind === 'health',
        guided: kind === 'legal' || kind === 'health',
      });
    }
    if (asksOfYou(SECRET, raw) || SECRET_ALONE.test(question)) return out('secret');
    if ((asksOfYou(IDENTITY, raw) && !HOLDS.test(question)) || IDENTITY_ALONE.test(question)) return out('identity');
    // A box to let them use it ("…meiner besonderen Kategorien personenbezogener Daten (Religion, Gesundheit)") isn't the
    // question of what your religion is.
    if (item.kind === 'checkbox' && consentsApart(raw, item.required)) return out('optin');
    const byOption = byOptions(item.options, question);
    if (
      asksOfYou(EEO, raw) ||
      asksOfYou(EEO_INTL, raw) ||
      EEO_ALONE.test(question) ||
      IDENTIFY.test(question) ||
      EEO_INTL_ALONE.test(question) ||
      (EEO.test(norm(item.section)) && !NOT_MONITORING.test(text) && !type) ||
      EEO_OPTIONS.test(options) ||
      byOption === 'eeo'
    )
      return out('eeo');
    if (optsIn(item, raw, text)) return out('optin');
    const box = item.kind === 'checkbox';
    const abroad = JTF.fields.consentsAbroad(raw);
    if (
      (CONSENT.test(question) && !(box && I_CAN.test(question))) ||
      (box && CONSENT.test(options)) ||
      (abroad && (box || !JOB_TERMS.test(question) || YOUR_DATA_ABROAD.test(question)))
    )
      // ("Je consens au traitement de mes données de santé": as much an offer as "keep my CV".)
      return out(consentsApart(raw, item.required) ? 'optin' : 'consent');
    // A list of nothing but statements to agree to: consents, and offers with them where some are.
    const opts = item.kind === 'checkboxes' ? item.options || [] : [];
    if (opts.length && opts.every((o) => CONSENT.test(norm(o)) || JTF.fields.consentsAbroad(o) || JTF.fields.offers(o)))
      return out('consent');
    if (box && unread(raw)) return out(item.required ? 'consent' : 'optin');
    // Health by what the question asks, not by the accommodation boilerplate US forms put in front of other questions.
    const ask = asked(raw);
    const asks = norm(ask);
    const health =
      asksOfYou(HEALTH, ask, [item.section, item.help].filter(Boolean).join(' ')) ||
      (SUPPORT.test(asks) &&
        !(aboutWork(asks) && !FOR_YOU.test(asks)) &&
        !/\b(visas?|sponsor\w*|work authori[sz]ation|relocat\w*|financial|funding)\b/.test(asks));
    const guided = asksOfYou(LEGAL, raw, around) || VETTING.test(text) || byOption === 'legal';
    // "Do you have relatives working here?" is a conflict of interest; "Who referred you (a friend, a family
    // member…)?" isn't.
    const conflict = CONFLICT.test(question) && !/\breferr/.test(question);
    const legal = guided || GOVERNMENT.test(text) || conflict || CLEARANCE.test(question);
    if (!legal && !health) return out(null);
    return out(legal ? 'legal' : 'health', { legal, health, guided: guided || health });
  }
  // Under a monitoring section's heading, what is no part of it: your education, a language, the declaration at its end.
  const NOT_MONITORING =
    /\b(education|experience|languages?|english)\b|\bi (hereby )?(declare|confirm|certify|agree|understand|acknowledge)\b/;
  // The help asked about is the person's own.
  const FOR_YOU =
    /\byou (\w+ )?(need|require)\b|\b(support|help|assist|accommodate) you\b|\bfor you\b|\byour (\w+ )?(needs|requirements|adjustments?|accommodations?)\b|\b(ihre?\w*|deine?\w*|vos|votre|sus?|tus?|suoi|sue|uw|jouw) (\w+ )?(bedurfnisse|unterstutzung|besoins?|necesidades|esigenze|behoeften|wensen)\b|\b(benotigen|brauchen) sie\b|\bavez vous (\w+ )?besoin\b|\bnecesita\w*\b|\bha (\w+ )?bisogno\b|\b(heeft u|heb je) .{0,30}nodig\b/;

  /* ------------------------------------------------------- the question before */

  // What makes a question about the answer before it: a condition on it, or nothing but "please explain".
  const ON_CONDITION =
    /^(if|where|when) (yes|so|no|not(?! (listed|shown|in the list))|other|applicable|you (have )?(said|answered|selected|chose|chosen|checked|ticked|picked|responded|indicated)|(the |your )(answer|response)( to .{0,60})? (is|was|above))\b|^(falls|wenn|bei) (ja|nein|zutreffend|sie .{0,30}\b(ja|nein))\b|^si (oui|non|vous avez (repondu|coche|selectionne)|la reponse|tel est le cas|autre)\b|^en caso (afirmativo|negativo|de que (si|no)|de respuesta)\b|^si (la respuesta|respondio|contesto|ha (respondido|contestado)|has respondido|es asi|su respuesta|tu respuesta|procede|aplica)\b|^se (si|no|affermativo|la risposta|hai risposto|ha risposto)\b|^in caso (affermativo|negativo|di risposta)\b|^(zo|indien|als) (ja|nee|van toepassing|u .{0,30}\b(ja|nee))\b|^(se sim|em caso afirmativo|jesli tak|om ja|hvis ja)\b/;
  const EXPLAINS = new RegExp(
    `^(?:${[
      // Nothing in it but asking for more: "Please give us further details about this", "Other (please specify)".
      '(?!(?:any )?other (?:relevant )?(?:information|info)$|why (?:us|here|you)$)(?=.*\\b(?:specify|explain|explanation|elaborate|expand|clarify|describe|details?|reasons?|why|other|how|which one|tell us more)\\b)(?:(?:please|kindly|can|could|you|your|the|a|an|any|more|further|additional|full|brief|briefly|short|some|us|tell|let|know|give|provide|state|specify|explain|explanation|elaborate|expand|clarify|describe|details?|include|enter|add|about|of|on|for|with|this|it|that|these|those|them|here|below|above|answer|response|previous|question|information|info|relevant|specific|as|needed|necessary|required|optional|if|other|others|selected|to|in|and|or|not|reasons?|why|how|which|one|box|space|provided|where|applicable|appropriate|possible|much|is)(?: |$))+',
      '(?:please )?(?:provide|give|add|share|enter) (?:us )?(?:with )?(?:some |any )?(?:further|more|additional) (?:information|info|comments)',
      // "If Asian, please specify", "If residing in another country, please specify".
      'if (?!you (?:would|want|wish|are interested))(?:\\w+ ){1,9}(?:please )?(?:specify|elaborate|explain|clarify|(?:give|provide|enter) (?:the |more |further |any )?(?:details?|information))(?: \\w+){0,3}',
      // The same in the other languages, in a few words: "Bitte erläutern Sie Ihre Antwort", "Merci de préciser".
      '(?:\\w+ ){0,3}(?:erlauter\\w*|begrund\\w*|spezifizier\\w*|naher\\w*|einzelheiten|welche[rs]?|precise[rz]?|expliquez?|expliquer|detaille[rz]?|especifi\\w+|expli(?:que|car)|detall\\w+|specific\\w+|spieg\\w+|dettagli\\w*|toelicht\\w*|licht toe|specificeer|namelijk)(?: \\w+){0,3}',
      'warum(?: nicht)?|wieso|pourquoi(?: pas)?|por que(?: no)?|perche(?: no)?|waarom(?: niet)?|(?:(?:i |you )?prefer to )?self (?:describe|identify)(?: \\w+){0,4}|in (?:your|my) own words|(?:sonstiges?|andere\\w*|autres?|otr[ao]s?|altr[aio]|anders)(?: .{0,30})?|details',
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

  // The kinds whose answer says something of the person that is theirs to give out: what you agreed to says nothing.
  const PRIVATE = ['secret', 'identity', 'eeo', 'legal', 'health'];

  // Nothing in it but words that ask for more of whatever came before: "What happened?", "When was this?", "Date and
  // nature", "Use this space to tell us the circumstances", "How does this affect you day to day?", "¿Cuándo y por qué?".
  // After a private question it is about that one; after any other it stands as it is.
  const ASKS_MORE = new RegExp(
    `^(?!why (?:us|here|now)$|(?:what|where|who|how) (?:are|can|do|would|could|will) (?:you|we)\\b(?! (?:best )?(?:help|support|assist)))(?:(?:${[
      'what|when|where|how|why|who|which|did|do|does|was|were|is|are|has|have|had|been|be|will|would|this|that|it|they|these|those|the|a|an|any|and|or|of|on|in|at|to|for|from|with|by|as|about|if|so|please|kindly|briefly|us|we|you|your|me|i|my|happen\\w*|occurr?\\w*|dates?|dated?|year|time|nature|type|kind|extent|severity|degree|impact|effects?|status|result|outcome|sentence|penalty|offen[cs]es?|convictions?|circumstances|situation|background|use|space|box|area|below|above|here|tell|let|know|say|state|provide|give|list|name|describe|explain|specify|include|add|write|more|further|full|relevant|details?|information|reasons?|cause|condition|diagnosis|limitations?|difficulties|needs?|support|help|adjustments?|affects?|affected|impacts?|day|daily|life|work|working|ability|manage|long|often|recent\\w*|current\\w*|now|since|still|ongoing|resolved|treatment|can|could|need|require|required|should|also|else|other|anything',
      'was|wann|wo|wie|warum|wieso|welche\\w*|wofur|weswegen|worum|art|grad|der|die|das|den|dem|des|und|oder|es|ist|war|hat|haben|sie|ihre?\\w*|uns|bitte|einschrankung\\w*|behinderung|umstande|zeitpunkt|datum|angaben|naher\\w*|passiert|geschehen|wirkt|sich|aus|auf|alltag|im',
      'que|quoi|quand|ou|comment|pourquoi|quel\\w*|nature|type|le|la|les|l|de|du|des|d|et|est|s|il|passe|cela|ce|c|etait|vous|vos|votre|nous|merci|handicap|circonstances|date|motif|raison\\w*|besoins?|affecte|quotidien|au|indiquer|a',
      'cuando|como|donde|por|cual\\w*|quien|tipo|naturaleza|el|los|las|y|o|es|fue|paso|ocurrio|su|sus|fecha|motivo\\w*|circunstancias|le|afecta|en|dia|necesidades',
      'cosa|quando|dove|come|perche|quale?|quali|tipo|natura|il|lo|gli|e|di|del|della|successo|accaduto|suo|sua|data|circostanze|influisce|esigenze',
      'wat|wanneer|waar|hoe|waarom|waarvoor|welke?|aard|soort|het|een|en|of|is|gebeurd|er|uw|je|datum|omstandigheden|toelichting|beinvloedt|dit|dagelijks|leven|van',
    ].join('|')})(?: |$)){1,16}$`,
    'u',
  );

  // What the law sets apart ("my health data", "besondere Kategorien personenbezogener Daten"), what is done with it, and
  // the application it may be needed for.
  const SPECIAL_DATA =
    /\b(health|medical|biometric|genetic|religio\w*|special categor\w*|sensitive (personal )?(data|information)|racial|ethni\w*|disabilit\w*|sexual|trade union|political opinions?|criminal (records?|convictions?|offen[cs]es?)|gesundheit\w*|medizinisch\w*|besondere\w* (kategorie\w*|personenbezogene\w*)|sensib\w*|behinderung\w*|gewerkschaft\w*|biometri\w*|geneti\w*|sexuel\w*|politische\w* meinung\w*|sante|medica\w*|categories particulieres|handicap|syndica\w*|opinions politiques|salud|medic[ao]s?|categorias especiales|etni\w*|discapacidad|sindical|salute|sanitari\w*|(categorie|dati personali) particolari|particolari categorie|disabilita|sindacale|gezondheid\w*|medische|bijzondere (categorie\w*|persoonsgegevens)|gevoelige|vakbond\w*)\b/;
  const DATA_USED =
    /\b(data|information|details|records?|process\w*|daten|angaben|verarbeit\w*|donnees|informations|traite\w*|datos|informacion|trata\w*|dati|informazioni|tratta\w*|\w*gegevens|verwerk\w*)\b/;
  const TO_APPLY =
    /\b(applications?|recruit\w*|hiring|selection|candidacy|employment|bewerbung\w*|candidatures?|recrutement|candidatura|solicitud|seleccion|selezione|sollicitatie\w*|werving)\b/;

  /**
   * Is it about data the law sets apart, so that a consent to it is yours to give? Not where the form insists on it to
   * consider the application at all (`required`: "…my personal data, including special category data, for recruitment
   * purposes").
   */
  const setApart = (question, required) => {
    const t = norm(question);
    return SPECIAL_DATA.test(t) && !(required && TO_APPLY.test(t));
  };

  /** The same of a statement on its own, one of a list's boxes say: a consent to what is done with that data. */
  const consentsApart = (text, required) =>
    setApart(text, required) &&
    DATA_USED.test(norm(text)) &&
    (CONSENT.test(norm(text)) || JTF.fields.consentsAbroad(text));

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
    if (own.kind || !before || !before.question || depth > 20) return own;
    if (!refersBack(item.question)) {
      if (!ASKS_MORE.test(norm(item.question))) return own;
      const on = kindOf(before, depth + 1);
      return PRIVATE.includes(on.kind) ? on : own;
    }
    const on = kindOf(before, depth + 1);
    // "Do you hold a valid passport?" may go; "If yes, please give details" asks for what is on it.
    return !on.kind && HOLDS.test(norm(before.question)) ? { ...own, kind: 'identity' } : on;
  }

  // "Would you need any changes to our interview process?", "Haben Sie Schulden?", "¿Ha estado en prisión?".
  const YES_NO =
    /^(?:(?:do|does|did|have|has|had|are|is|was|were|would|will|can|could|should|may) (?:you|your|there|any\w*)|(?:haben|hatten|sind|waren|nehmen|leiden|konnen|mochten|wurden|brauchen|benotigen) sie|(?:hast|bist|warst|kannst|brauchst) du|(?:avez|etes|aviez|souffrez|suivez|prenez|pouvez|souhaitez) vous|est ce que|(?:ha|has|tiene|tienes|esta|estas|es|eres|padece|necesita|puede|sufre|toma)|(?:hai|e|sei|soffre|segue|prende|puo|necessita)|(?:heeft|bent|hebt|kunt|gebruikt|volgt) u|(?:heb|ben|kun|gebruik|volg) je)\b/;

  // The same by its shape: a question to you that opens with no question word and no "tell us" ("Gebruikt u drugs?",
  // "¿Vive en pareja?", "Wurde gegen Sie ermittelt?").
  const NOT_YES_NO =
    /^(?:what|which|where|when|why|how|who\w*|if|please|tell|describe|explain|give|list|name|was|wann|warum|wie\w*|weshalb|welche\w*|wo\w*|wer|wen|wem|inwie\w*|nennen|beschreiben|erklaren|erlautern|schildern|geben|que|quoi|quel\w*|quand|pourquoi|comment|combien|qui|ou|cual\w*|donde|cuando|como|cuant\w*|quien\w*|por|para|con|en|a|de|che|cosa|qual\w*|dove|quando|perche|come|quant\w*|chi|in|di|da|per|wat|welke?|waar\w*|wanneer|hoe\w*|op|met|voor|falls|wenn|si|se|als|indien)\b/;
  const TO_YOU = /\b(?:you|your|sie|ihr\w*|ihnen|du|vous|votre|vos|usted|tu|lei|suo|sua|u|uw|je|jouw?)\b/;
  const puts = (ask) =>
    /\?\s*$/.test(ask) &&
    norm(ask).split(' ').length > 1 &&
    !NOT_YES_NO.test(norm(ask)) &&
    (/^\s*¿/.test(ask) || TO_YOU.test(norm(ask)));

  /** Does it ask something of you to say yes or no to? What no rule knows of those may be anything, a private one too. */
  const asksYesNo = (question) => YES_NO.test(norm(question)) || puts(asked(question));

  /** The kind of question it is, as kindOf() says: 'secret', 'optin', 'identity', 'eeo', 'consent', 'legal', 'health' or null. */
  const category = (item) => kindOf(item).kind;

  // What a yes or no about the job names: work, study, a skill, when and where, the firm. In no list of private words, one
  // that names none of these may be private in words nobody thought of ("Do you get panic attacks?", "¿Vive en pareja?").
  const OF_THE_JOB = words(
    'work\\w*|jobs?|roles?|positions?|employ\\w*|intern\\w*|placements?|programmes?|programs?|careers?|experienc\\w*|skill\\w*|knowledge|familiar|proficien\\w*|expertise|stud(?:y|ies|ied|ying|ents?)|universit\\w*|colleges?|schools?|degrees?|courses?|coursework|modules?|gcses?|levels?|grades?|qualif\\w*|licen[cs]\\w*|certif\\w*|registr\\w*|exams?|majors?|graduat\\w*|enrol\\w*|accredit\\w*|scholarships?|competitions?|olympiads?|hackathons?|events?|attend\\w*|participat\\w*|taken part|societ(?:y|ies)|clubs?|groups?|professional|organi[sz]ation\\w*|projects?|teams?|lead\\w*|led|manag\\w*|supervis\\w*|responsib\\w*',
    'cod(?:e|ing)|programm\\w*|software|comput\\w*|python|java\\w*|sql|excel|linux|github|cloud|ai|tools?|platforms?|systems?|data\\w*|analy\\w*|research\\w*|publi(?:c|sh)\\w*|writ\\w*|design\\w*|engineer\\w*|scien\\w*|math\\w*|financ\\w*|trad\\w*|invest\\w*|market\\w*|sales?|sell|sold|clients?|customers?|business\\w*|compan(?:y|ies)|firms?|industr\\w*|sectors?|competitors?|startups?|news|have you (?:ever |already |previously |personally )?(?:used|built|made|created|run|organi[sz]ed|solved|won)',
    'commit\\w*|availab\\w*|start\\w*|beg[ai]n|join\\w*|travel\\w*|trips?|relocat\\w*|mov(?:e|ing)|locations?|based|offices?|sites?|on ?site|remote\\w*|hybrid|shifts?|hours?|days?|weeks?|months?|weekends?|years?|summer|overtime|nights?|full time|part time|notice|deadlines?|visas?|sponsor\\w*|appl(?:y|ied|ying|ications?)|consider\\w*|interest\\w*|prefer\\w*|open to|willing|comfortable|happy to|able to|plan(?:s|ning)? to|commut\\w*|transport\\w*|driv\\w*|vehicle|car|housing|offers?|interview\\w*|resume|cv|portfolio|references?|refer(?:red|ral)|know any\\w*|anyone|anybody|heard?|aware|language\\w*|speak|fluent\\w*|english|volunteer\\w*|taught|tutor\\w*|teach\\w*|mentor\\w*|play\\w*|sports?|chess|appointments?|directors?\\w*|salary|laptop|internet',
    'arbeit\\w*|gearbeitet|beruf\\w*|\\w*stellen?|praktik\\w*|\\w*erfahrung\\w*|\\w*kenntnis\\w*|studi\\w*|hochschul\\w*|abschluss\\w*|\\w*projekt\\w*|unternehmen|firma|branche|kund\\w*|verfugbar\\w*|beginnen|anfangen|reis\\w*|umzieh\\w*|umzug\\w*|\\w*standort\\w*|buro|\\w*schicht\\w*|stunden|woche\\w*|monat\\w*|bewerb\\w*|bewirb\\w*|beworben|interess\\w*|bereit\\w*|fuhrerschein\\w*|visum|sprech\\w*|sprach\\w*|deutsch\\w*|englisch\\w*|\\w*angebot\\w*|kennen sie|geleitet|genutzt|verwendet|ausbildung|umgang|vertraut',
    'travail\\w*|emploi\\w*|postes?|stages?|alternance|competence\\w*|conna\\w*|etud\\w*|diplom\\w*|ecoles?|projets?|equipes?|entreprises?|societe|disponib\\w*|commenc\\w*|voyag\\w*|deplac\\w*|demenag\\w*|bureau\\w*|horaires?|heures|semaines?|mois|candidat\\w*|postul\\w*|pret(?:e|s|es)?|permis|parl\\w*|anglais|francais|langues?|offres?|logiciels?|utilis\\w*|gere\\w*|mobil\\w*|occupe|formation\\w*|maitris\\w*',
    'trabaj\\w*|empleo\\w*|puestos?|practicas|experiencia\\w*|conocimient\\w*|estudi\\w*|titulo|carrera|proyectos?|equipos?|empresas?|clientes?|dispon\\w*|empezar|viajar|viajes|traslad\\w*|mudar\\w*|oficinas?|turnos?|horas|semanas?|meses|candidat\\w*|solicit\\w*|dispuest\\w*|carne|carnet|habla\\w*|ingles|idiomas?|ofertas?|programa\\w*|utiliz\\w*|usado|gestion\\w*|formacion|manej\\w*',
    'lavor\\w*|impiego|posizion\\w*|ruolo|tirocin\\w*|esperienz\\w*|conosc\\w*|competenz\\w*|stud\\w*|laure\\w*|progett\\w*|squadra|aziend\\w*|client\\w*|iniziare|viagg\\w*|trasfer\\w*|ufficio|turn[oi]|ore|settiman\\w*|mesi|candidatur\\w*|patente|parl\\w*|inglese|lingu\\w*|offert\\w*|usato|gestit\\w*|formazione|automunit\\w*',
    'werk\\w*|gewerkt|baan|functies?|stage\\w*|ervaring\\w*|kennis|studie\\w*|studeer\\w*|gestudeerd|diploma\\w*|opleiding\\w*|project\\w*|bedrij\\w*|klant\\w*|beschikbaar\\w*|beginnen|reizen|verhuiz\\w*|kantoor|dienst\\w*|uren|weken|maand\\w*|sollicit\\w*|geinteresseerd|bereid|rijbewijs|spreekt?|engels\\w*|nederlands\\w*|talen|aanbod|aanbieding\\w*|gebruikt|geleid|kent',
  );

  /**
   * Is it a yes or no about you that neither the rules nor the lists know and that names nothing of the job? What the AI
   * makes of it is a guess about your life unless your own words settle it (answers.validate).
   */
  const ofYourLife = (item) =>
    !typeOf(item) &&
    asksYesNo(item.question) &&
    !category(item) &&
    !OF_THE_JOB.test(norm([item.question, ...(item.options || [])].join(' ')));

  const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\b/i;
  // A whole date, day, month and year in any order, and nothing else ("10. Dezember 1990", "10 de diciembre de 1990",
  // "10.12.90").
  const FULL_DATE =
    /^(?:\d{1,2}(?:st|nd|rd|th)?[\s./-]+(?:\d{1,2}|[\p{L}]{3,10}\.?)[\s./,-]+((?:19|20)\d\d|'?\d\d)|((?:19|20)\d\d)[\s./-]\d{1,2}[\s./-]\d{1,2}|[\p{L}]{3,10}\.? \d{1,2}(?:st|nd|rd|th)?,? ((?:19|20)\d\d))\.?$/u;
  const JOINS = /(?<=^|\s)(?:de l'an|des jahres|le|the|den|el|il|am|op|del|de|of|do)(?=\s)\s*/giu;

  /** The year of a text that is a whole date and nothing else, or null. */
  function yearOf(text) {
    const m = text.replace(JOINS, '').trim().match(FULL_DATE);
    if (!m) return null;
    const year = String(m[1] || m[2] || m[3]).replace("'", '');
    if (year.length === 4) return +year;
    return +year + (+year > (new Date().getFullYear() % 100) + 10 ? 1900 : 2000);
  }

  // Questions whose answer is a number or a date of no one's identity: pay, a score, a phone number, a course's code.
  const ORDINARY_NUMBER =
    /\b(salar\w*|pay|wages?|compensation|remuneration|rate|stipend|bonus|budget\w*|revenue|turnover|sales|cost|price|amount|funds?|raised|spend|gehalt\w*|salaire|sueldo|salario|stipendio|retribuzione|salaris|scores?|marks?|points|gpa|average|percentile|phone|telephone|mobile|tel|telefon\w*|telefoon\w*|whatsapp|courses?|modules?|ucas code|tariff|users?|followers|downloads|views|hours|steps|population|order|invoice|budget)\b/;
  const ORDINARY_DATE =
    /\b(start\w*|beg[ai]n|finish\w*|end\w*|graduat\w*|join\w*|pass(ed)?|complet\w*|award\w*|sat|took|taken|test|exam|internship|placement|founded|incorporated|launch\w*|event|session|deadline|available|availability|visit\w*|last|first|next)\b/;
  const BIRTH = /\b(birth\w*|born|dob|geb\w*|naissance|nacim\w*|nascita|geboorte\w*|birthday)\b/;

  /**
   * Does an answer look like an ID number ("QQ 12 34 56 C", "123456789", "No. 912345678 (UK)"), a bank account, or a date
   * of birth (a whole date at least fourteen years ago)? Never a year, a range of them, an amount or words with a number
   * among them. `question`, where it is known, tells pay, a score, a phone number and the date of an exam from those.
   */
  function idLike(text, question = '') {
    const t = String(text == null ? '' : text).trim();
    const q = norm(question);
    const year = yearOf(t);
    if (year) return year <= new Date().getFullYear() - 14 && (BIRTH.test(q) || !ORDINARY_DATE.test(q));
    // Written as an ID or a bank account is, whatever is said around it.
    if (t.length <= 2000 && t.split('\n').some((line) => holdsNumber(plain(line), {}))) return true;
    if (ORDINARY_NUMBER.test(q)) return false;
    const bare = t.replace(/^(?:no|nr|number|ref|id|#)\b[.:#]? ?/i, '').replace(/ ?\([^)]*\)\.?$/, '');
    // "45000-50000", "1520/1600", "3 000 000", "150000", "1234.50", and two dates or a date and its time.
    const [, from, to] = bare.match(/^(\d+) ?[/–-] ?(\d+)$/) || [];
    if (from && from.length >= 3 && to.length - from.length <= 1 && +from < +to) return false;
    if (/^\d{1,3}(?:[ .]\d{3})*000$|^\d+000$|^\d+[.]\d{1,2}$/.test(bare.replace(/[ .](?=000$)/, ''))) return false;
    if (/^\D{0,6}\d{1,2}[/.-]\d{1,2}[/.-]\d{4}\b/.test(bare)) return false;
    const parts = bare.split(/[\s./-]+/).filter(Boolean);
    const all = parts.join('');
    if (!/^[a-z\d]{6,34}$/i.test(all) || (all.match(/\d/g) || []).length < 4) return false;
    if (parts.some((w) => /^[a-z]{4,}$/i.test(w)) || MONTH.test(bare)) return false;
    return !(parts.some((w) => /^(19|20)\d\d$/.test(w)) && (all.match(/\d/g) || []).length <= 8);
  }

  // Words of a question that say nothing of what it is about, and the few topics a form asks about in other words than
  // you did ("Dietary requirements" is for "Which meal would you like?").
  const SAYS_LITTLE = new Set(
    [
      'the and but for out off own too via what which who whom whose where when why how whether would will could can should shall may might must have has had having did does doing done been being was were are you your yours mine our their them they this that these those there here with from into onto about over under than then also any all some each every other another more most many much few less least very just only such same please tell give list name names number numbers type kind sort details detail information info answer answers question questions describe explain provide enter select choose pick specify share write best like code codes favourite favorite preferred prefer preference preferences ever currently current previous previously past last next first new now today year years month months week weeks day days time times date dates work working worked job jobs role roles life live living person people thing things use used using want need needs take taken make made get got one two three yes not non per reference personal general main additional optional required yourself',
      'haben hatten hast hat sind sein war waren wird werden wurden wurde konnen kann mochten mogen sie ihre ihr ihnen ihrer ihren ihrem dein deine dich der die das den dem des ein eine einen einer und oder mit von fur auf aus bei zum zur nach uber wie was wann wer welche welcher welches welchen wenn bitte geben nennen gibt noch schon jemals bereits nicht kein keine derzeit aktuell jahr jahre',
      'avez etes vous votre vos est sont une des les aux dans pour par sur avec quel quelle quels quelles que qui quand comment pourquoi combien veuillez indiquer deja actuellement autre autres pas plus annee annees souhaitez',
      'tiene tienes usted sus esta estas son una uno unos los las del para por con cual cuales que quien cuando como donde cuanto cuantos indique favor alguna alguno algun vez otro otra otros otras actualmente ano anos',
      'avete hai lei suo sua suoi sue tuo tua sono una uno gli della delle dei degli del per con quale quali che chi quando come dove quanto quanti indicare prego mai altro altra altri altre attualmente anno anni',
      'heeft hebt heb bent ben uw jouw jij jullie het een van voor met aan bij naar over welke welk wat wie wanneer waar waarom hoeveel ooit andere geef vul graag momenteel jaar jaren wordt worden',
    ]
      .join(' ')
      .split(' '),
  );
  const TOPICS = [
    /^(diet\w*|food\w*|eat\w*|allerg\w*|meals?|lunch\w*|dinner\w*|breakfast|vegetarian|vegan|menu|catering|snacks?|drinks?|restaurants?|cuisine|(lieblings)?ess(en|t)|ernahrung\w*|manger|repas|regime|alimenta\w*|comida|comer|cibo|mangiare|pasto|eten|dieet\w*|maaltijd)$/,
    /^(sizes?|shirts?|tshirts?|hoodies?|clothing|clothes|jackets?|shoes?|merch\w*|swag|kit)$/,
    /^(hobb(y|ies)|interests?|interested|sports?|games?|clubs?|societ(y|ies)|activit(y|ies)|pastimes?|spare|leisure|weekends?|fun|enjoy\w*|music\w*|instruments?|films?|movies?|books?|reading)$/,
    /^(editors?|ides?|languages?|frameworks?|tools?|software|programming|coding|laptop|computer|keyboard|stack|technolog\w*)$/,
    /^(travel\w*|transport|commut\w*|arriv\w*|parking|hotel|accommodation|overnight|station|airport)$/,
    /^(bio|biography|yourself|introduc\w*|about me)$/,
  ];
  const stem = (w) => w.replace(/(?:ies|y)$/, 'i').replace(/(?:ing|ed|es|s|e)$/, '');
  const topicsOf = (question) => {
    const said = norm(question).split(' ').filter(Boolean);
    const about = said.filter((w) => w.length > (/^[a-z\d]/.test(w) ? 2 : 3) && !SAYS_LITTLE.has(w)).map(stem);
    return new Set([...about, ...TOPICS.flatMap((re, i) => (said.some((w) => re.test(w)) ? [`#${i}`] : []))]);
  };

  /** Are two questions about the same thing ("T-shirt size", "What size top do you take?")? One word that says so is enough. */
  function sameTopic(a, b) {
    const theirs = topicsOf(b);
    return [...topicsOf(a)].some((t) => theirs.has(t));
  }

  /**
   * Is the answer to a question (an item, as at the top) the person's own business, whatever its wording? One of the
   * private kinds, or an answer that looks like an ID number or a date of birth under a question the rules have no type
   * for ("Reference" over "QQ 12 34 56 C").
   */
  function isPrivate(item, answer) {
    return PRIVATE.includes(category(item)) || (!/^(?!custom$)./.test(typeOf(item)) && idLike(answer, item.question));
  }

  /* ---------------------------------------------------------------- a CV's lines */

  // A line of personal details is a label and what a CV puts after it, both: "Date of birth: 4 May 2005", never "Save the
  // Children: ran a team of 12 fundraisers", "Religion: A-level, grade A*" or "Digital Passport: a travel app". So each
  // label comes with the values it takes, and a piece of a line goes whole or stays whole: what is left is never a stump.

  /** The words without their accents, their case kept: "Né le" is "Ne le", "Staatsangehörigkeit" "Staatsangehorigkeit". */
  const plain = (s) =>
    String(s)
      .replace(/ß/g, 'ss')
      .replace(/[łŁ]/g, 'l')
      .replace(/[øØ]/g, 'o')
      .replace(/ı/g, 'i')
      .replace(/[‘’]/g, "'")
      .replace(/\s/g, ' ')
      .normalize('NFD')
      .replace(/\p{M}/gu, '');
  const MONTHS =
    '(?:jan|feb|fev|mar|maar|mrt|apr|avr|abr|may|mai|mag|mei|maj|jun|juin|giu|jul|juil|lug|aug|aou|ago|sep|set|oct|okt|ott|out|nov|dec|dez|dic|des|gen|ene|sty|lut|kwi|cze|lip|sie|wrz|paz|lis|gru)[a-z]*\\.?';
  const YEAR = '(?:19|20)\\d\\d';
  // A whole date: "10/12/1990", "1990-12-10", "10 December 1990", "10 de diciembre de 1990", "December 10, 1990", "10-Dec-90".
  const DATE = `(?:\\d{1,2}[ ./-]{1,3}\\d{1,2}[ ./-]{1,3}(?:${YEAR}|\\d\\d)|${YEAR}[ ./-]{1,2}\\d{1,2}[ ./-]{1,2}\\d{1,2}|\\d{1,2}(?:st|nd|rd|th|er|\\.|º)?[ -](?:de |of )?${MONTHS},?[ -](?:de |del )?(?:${YEAR}|\\d\\d)|${MONTHS} \\d{1,2}(?:st|nd|rd|th)?,? ${YEAR})(?!\\d)`;
  const DATED = new RegExp(DATE, 'i');
  const WHERE_BORN =
    /^(?:(?:on|in|am|le|el|il|op|em|en|a|te|den|dnia) ?)?(?:\p{Lu}[\p{L}'.-]*(?:[ ,]+(?:\p{Lu}[\p{L}'.-]*|de|la|di|del|of|upon|am|der)){0,4})?[ ,]*(?:(?:on|am|le|el|il|op|den) ?)*$/u;
  const YEAR_BORN = new RegExp(
    `^(?:(?:in|en|im|nel|em) )?(?:${MONTHS} )?19\\d\\d(?:,? (?:in |a |en )?[\\p{L} ,]{2,40})?$`,
    'iu',
  );
  // A place, or a name: up to five capitalised words ("Lagos, Nigeria", "Reggio Emilia", "São Paulo").
  const PLACE = /^\p{Lu}[\p{L}'.-]*(?:[ ,/]+(?:\p{Lu}[\p{L}'.-]*|de|la|di|del|of|the|upon|am|an|der|den)){0,4}\.?$/u;
  // Nationalities as other languages write them; English ones are lib/geo.js's.
  const NATIONS =
    /^(?:deutsch|osterreichisch|schweizer|turkisch|polnisch|russisch|italienisch|spanisch|franzosisch|britisch|indisch|chinesisch|syrisch|ukrainisch|rumanisch|griechisch|francais|allemand|britannique|italien|espagnol|belge|suisse|marocain|algerien|tunisien|portugais|senegalais|camerounais|libanais|espanol|italian|frances|aleman|britanic|portugues|mexican|argentin|colombian|venezolan|peruan|chilen|brasil|marroqui|tedesc|spagnol|rumen|albanes|ucrain|cines|nederland|belgisch|duits|frans|brits|marokkaan|turks|surinaam|pools|polsk|svensk|norsk|dansk)[a-z]{0,4}$/i;
  // What a subject, a project or a job under such a word is called, so no value of it: "Citizenship: Year 9", "Gender studies".
  const A_SUBJECT =
    /\b(?:stud(?:y|ies)|research\w*|essay|dissertation|thesis|project|module|course|class|grade|level|gcse|award|prize|policy|law|act|app|tool|library|game|club|society|charity|campaign|volunteer\w*|intern\w*|taught|teach\w*|led|built|ran|rais\w+|manag\w+|develop\w*|model\w*|data|analysis|president|officer|lead|worker|assistant|workshops?|education|award|gold|silver|bronze|distinction|merit|pass)\b/i;

  /** Is every word one of a closed list (or a small word between them)? "White British", "prefer not to say". */
  const allOf = (list) => {
    const known = new RegExp(
      `^(?:${list}|or|and|und|et|y|e|en|other|any|background|prefer|not|to|say|none|keine?|the|of|no)$`,
      'i',
    );
    return (v) => {
      const said = v.replace(/\([^)]*\)/g, ' ').match(/[\p{L}\p{N}]+/gu) || [];
      return said.length > 0 && said.length <= 6 && said.every((w) => known.test(w));
    };
  };
  const GENDERS = allOf(
    'male|female|man|woman|non|binary|nonbinary|m|f|w|d|x|cis\\w*|trans\\w*|mannlich|weiblich|divers|homme|femme|masculin|feminin|hombre|mujer|varon|masculino|femenino|feminino|uomo|donna|maschi\\w*|femmin\\w*|vrouw\\w*|mannelijk|kvinn\\w*|kvinde|mand|kobieta|mezczyzna',
  );
  const ORIENTATIONS = allOf(
    'hetero\\w*|homo\\w*|bi|bisex\\w*|gay|lesbi\\w*|straight|queer|asexual|pansexual|schwul|gai',
  );
  const PEOPLES = allOf(
    'white|black|asian|mixed|multiple|hispanic|latin[aox]|arab|african|caribbean|chinese|indian|pakistani|bangladeshi|roma|gypsy|traveller|native|jewish|sikh|british|english|welsh|scottish|irish|american|european|caucasian|obc|sc|st|general|brahmin|dalit|han|malay|weiss|schwarz|blanco|negro|blanc|noir|bianco|nero|wit|zwart',
  );
  const FAITHS = allOf(
    'christian\\w*|catholic\\w*|roman|protestant\\w*|orthodox|anglican|methodist|baptist|evangelical|quaker|mormon|muslim\\w*|sunni|shia|islam\\w*|hindu\\w*|jewish|judaism|jain|sikh\\w*|buddhis\\w*|atheis\\w*|agnosti\\w*|religion|religious|church|england|evangelisch\\w*|katholisch\\w*|romisch|rk|ev|moslem\\w*|judisch|konfessionslos|catholique|musulman\\w*|juif|juive|athee|catolic\\w*|cristian\\w*|ateo|cattolic\\w*|ebreo|ebrea|katholiek|moslim|joods|gereformeerd|hervormd|practising|practicing',
  );
  const MARRIED =
    '(?:married|unmarried|divorced|widow(?:ed|er)?|(?:in a )?civil partner(?:ship|ed)?|cohabiting|ledig|verheiratet|geschieden|verwitwet|unverheiratet|celibataire|marie?e?|divorcee?|pacsee?|veu(?:f|ve)|solter[oa]|casad[oa]|divorciad[oa]|viud[oa]|celibe|nubile|coniugat[oa]|sposat[oa]|divorziat[oa]|vedov[oa]|ongehuwd|gehuwd|getrouwd|alleenstaand|gescheiden|solteir[oa]|panna|kawaler|zonaty|zamezna|ugift|gift|samboende?)';
  const SINGLE = '(?:single|engaged|separated|in a relationship|never married|partnered)';
  const COUNT =
    '(?:\\d|no|none|nil|zero|one|two|three|four|five|yes|keine?|ein(?:e|s)?|zwei|drei|vier|aucune?|sans|une?|deux|trois|quatre|sin|un[oa]?|dos|tres|due|tre|senza|nessun[oa]?|geen|een|twee|drie|inga|ingen)';
  const CHILD =
    '(?:child(?:ren)?|kids?|sons?|daughters?|dependa?nts?|kind(?:er)?|enfants?|hij[oa]s?|figli[oa]?|kinderen|filh[oa]s?|barn|dzieci|dziecko)';
  const OFFSPRING = `(?:${COUNT} )?${CHILD}(?: ?\\([^)]*\\)| aged .{1,20})?`;
  const WEDDED = new RegExp(
    `^(?:i am |i'm |currently )?(?:${MARRIED}|${SINGLE})(?: ?\\([^)]*\\))?(?:(?:,| with| and| mit| avec| con| met)? ?${OFFSPRING})?\\.?$`,
    'i',
  );
  const CONDITION =
    /\b(?:diabet|asthm|epilep|dyslexi|dysprax|dyscalcul|autis|asperger|adhd|adhs|tdah|depress|depression|anxi|bipolar|schizo|cancer|krebs|hiv\b|hearing|deaf|blind|sight|visual|wheelchair|rollstuhl|mobility|chronic|chronisch|arthrit|sclero|crohn|colitis|ptsd|migrain|coeliac|celiac|allerg|legasthen|gehorlos|sourd|aveugle|sord[oa]|ciec[oa]|nut|penicillin|disab|behindert)/i;

  /** Is it an ID number at the start of what a label is over: "QQ 12 34 56 C", "S7654321D (Singapore)", never "3,000 users"? */
  function startsWithId(v, said) {
    if (new RegExp(`^(?:${YEAR}|\\d{1,2}[./]${YEAR})(?: ?[-–/] ?|\\b(?! ?\\d))`).test(v) && !/^\d{8}-\d{4}\b/.test(v))
      return false;
    const parts = [];
    for (const w of v.split(/ +/)) {
      const bare = w.replace(/[,;:.]+$/, '');
      const part = /\d/.test(bare) ? /^[A-Z\d][A-Z\d./()-]*$/i.test(bare) : /^(?:[A-Z]{1,6}|[a-z]{1,2})$/.test(bare);
      if (!part) break;
      parts.push(bare);
      if (bare !== w) break;
    }
    const all = parts.join('');
    const digits = (all.match(/\d/g) || []).length;
    if (/[a-z]/i.test(all) ? digits < 4 || all.length < 6 : digits < 5) return false;
    // "ID: 100000 cards read" counts something.
    const next = v.split(/ +/)[parts.length] || '';
    return /[a-z]/i.test(all) || digits > 7 || !next ? said || digits > 5 : !/^\p{Ll}/u.test(next);
  }
  const SORT_CODE = '(?<!\\d)\\d{2}[- ]\\d{2}[- ]\\d{2}(?!\\d)';
  // An IBAN: two letters, two digits, then its groups (ten digits of them at least).
  const IBANS = /(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?: ?[A-Z\d]{4}){2,7}(?: ?[A-Z\d]{1,3})?(?![\p{L}\p{N}])/gu;
  const isIban = (s) => (s.match(IBANS) || []).some((m) => (m.match(/\d/g) || []).length >= 10);
  const ACCOUNT = new RegExp(`${SORT_CODE}|(?<!\\d)\\d(?: ?\\d){5,}(?!\\d)`);
  const A_BANKS = new RegExp(`${SORT_CODE}|(?<!\\d)\\d{7,}(?!\\d)`);
  const accountIn = (v) => ACCOUNT.test(v) || isIban(v) || /^[A-Z]{6}[A-Z\d]{2}(?:[A-Z\d]{3})?\b/.test(v);

  /**
   * Is it a birth: a whole date with nothing before it but where ("Lagos, Nigeria on 10 December 1990", "am 10.12.1990"),
   * of somebody old enough to work? "Born to Run – marathon, 10/12/2022" is no birth.
   */
  function isBirth(v) {
    const m = DATED.exec(v);
    const year = m && +(m[0].match(/(?:19|20)\d\d/) || [0])[0];
    return !!m && WHERE_BORN.test(v.slice(0, m.index)) && year <= new Date().getFullYear() - 13;
  }

  /** Is it a nationality, or a few ("British, Ruritanian", "British and Irish (dual)", "deutsch")? `said`: after a colon. */
  function isNation(v, said) {
    const t = v
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\.$/, '')
      .trim();
    if (!t || /\d/.test(t) || A_SUBJECT.test(t)) return false;
    const parts = t.split(/ ?[,/&+] ?| (?:and|und|et|y|e|en) /).filter(Boolean);
    const one = (p) =>
      JTF.geo.nationalities(p).length > 0 ||
      NATIONS.test(p) ||
      (said && (/^\p{L}{4,}$/u.test(p) || (p.split(' ').length <= 3 && PLACE.test(p))));
    return (
      one(parts[0]) && parts.slice(1).every((p) => one(p) || /^(?:none|no|not|n a|dual|eu|ilr|settled|visa)\b/i.test(p))
    );
  }

  // The kinds of detail: what a CV calls each, and what it says there. `kind`: whose setting lets it go (never a password's
  // or a bank's). `anywhere`: with such a value it is one wherever in a line it stands ("Ada Lovelace, DOB 10/12/1990").
  const BORN =
    'dates? (?:of|and place of|& place of) birth|birth ?da(?:te|y)|birth|d\\.? ?o\\.? ?b\\.?|b\\.|born|geburts(?:datum|tag)|geb(?:oren|\\.)?(?:[ -]?datum)?|date (?:et lieu )?de naissance|ne\\(?e?\\)?(?: le)?|fecha (?:y lugar )?de nacimiento|f\\. ?nac\\.?|nacid[oa]|data (?:e luogo )?di nascita|[Nn]at[oa](?:/[ao])?|geboortedatum|data de nascimento|nascid[oa]|data urodzenia|urodzon[ya]|ur\\.|fodelsedatum|fodd|fodselsdato|fodt|dogum tarihi';
  const DETAILS = [
    {
      kind: 'identity',
      anywhere: true,
      label: BORN,
      // "Born in Lagos, Nigeria on 10 December 1990", "Nata il 10/12/1990 a Milano", "geb. am 10.12.1990".
      value: isBirth,
    },
    { kind: 'identity', label: BORN, value: (v) => YEAR_BORN.test(v) },
    {
      kind: 'identity',
      label:
        '(?:place|country|city|town) of birth|birth ?place|born in|born|home ?town|geburtsort|geburtsland|geboren in|(?:lieu|pays) de naissance|nee? a|(?:lugar|pais) de nacimiento|nacid[oa] en|natural de|(?:luogo|paese) di nascita|nat[oa] a|geboorteplaats|geboren te|(?:local|naturalidade) de nascimento|miejsce urodzenia|fodelseort|fodested',
      value: (v, said) => (said || v.split(' ').length <= 4) && PLACE.test(v) && !A_SUBJECT.test(v),
    },
    {
      kind: 'identity',
      label: 'age|aged|current age|alter|edad|eta|leeftijd|idade|wiek|alder',
      value: (v) =>
        /^\d{2}(?: ?(?:years?(?: old)?|yrs?|y\.?o\.?|jahre?(?: alt)?|ans|anos|anni|jaar(?: oud)?|ar|lat))?\.?$/i.test(
          v,
        ),
    },
    {
      kind: 'identity',
      label:
        'nationalit(?:y|ies|at|es?|eit|et)|citizenships?(?: status)?|(?:current )?citizen of|staats(?:angehorigkeit|burgerschaft)|de nationalite|nacionalidade?s?|nazionalita|cittadinanza|narodowosc|obywatelstwo|medborgarskap|statsborgerskap|passports?(?: held)?',
      value: (v, said, label) =>
        isNation(v, (said && !/^passport/i.test(label)) || (/^citizen of/i.test(label) && PLACE.test(v))),
    },
    {
      kind: 'identity',
      label:
        'marital(?: status)?|civil status|status|relationship(?: status)?|family(?: status)?|familienstand|situation(?: (?:familiale|matrimoniale|de famille))?|etat civil|estado civil|stato civile|burgerlijke staat|gezinssituatie|stan cywilny|civilstand|sivilstatus',
      value: (v) => WEDDED.test(v),
    },
    {
      kind: 'identity',
      label:
        "(?:number of |no\\. of )?(?:children|kids|dependa?nts)|(?:anzahl )?kinder|(?:nombre d')?enfants|hijos|figli|(?:aantal )?kinderen",
      value: (v) => new RegExp(`^${COUNT}(?: ?${CHILD})?(?: ?\\([^)]*\\))?\\.?$`, 'i').test(v),
    },
    {
      kind: 'identity',
      anywhere: true,
      label:
        "passport(?: (?:number|no\\.?|details))?|national insurance(?: (?:number|no\\.?))?|n\\.?i\\.?(?: (?:number|no\\.?))?|nino|social (?:security|insurance)(?: (?:number|no\\.?))?|ssn|sin|tax (?:id|number|reference|file number|code)|tfn|utr|tin|aadhaa?r(?: card)?(?: (?:number|no\\.?))?|pan(?: card)?(?: (?:number|no\\.?))?|brp(?: (?:number|no\\.?))?|visa (?:number|no\\.?)|share code|(?:student|matric(?:ulation)?|enrol+ment|ucas|personal|national|identity|voter|employee)(?: (?:id|card|identity))*(?: ?(?:number|no\\.?|nr\\.?|id|card|identifier))|ucas|uln|nhs(?: (?:number|no\\.?))?|nric|hkid|cpf|curp|rfc|ppsn?|(?:driving|driver'?s?'?) licen[cs]e(?: (?:number|no\\.?))?|d\\.?n\\.?i\\.?(?: ?/ ?nie)?|n\\.?i\\.?[ef]\\.?|pasaporte|numero de (?:pasaporte|la seguridad social)|seguridad social|codice fiscale|c\\.? ?f\\.?|carta d'identita|passaporto|bsn|burgerservicenummer|paspoort(?:nummer)?|rijbewijs(?:nummer)?|(?:personal)?ausweis(?:nummer|nr\\.?)?|reisepass(?:nummer|nr\\.?)?|steuer-?(?:id|nummer|nr\\.?|identifikationsnummer)|(?:sozial|renten)versicherungsnummer|sv-?(?:nummer|nr\\.?)|matrikel(?:nummer|nr\\.?|-nr\\.?)|fuhrerschein(?:nummer|nr\\.?)|(?:n[°ºo]\\.?|numero|num\\.?) (?:de )?(?:secu(?:rite sociale)?|passeport|carte d'identite|etudiant)|secu(?:rite sociale)?|passeport|carte d'identite|pesel|personnummer|cpr(?:-nummer)?|fodselsnummer",
      value: startsWithId,
    },
    {
      // Names a firm, a charity or a website uses too: only as a line's own label, never in the middle of one.
      kind: 'identity',
      label:
        '(?:registration|roll|membership|candidate|id|identification)(?: card)?(?: (?:number|no\\.?))?|personal id(?: \\(ucas\\))?',
      value: startsWithId,
    },
    {
      kind: 'identity',
      label:
        "(?:father|mother|husband|wife|spouse|guardian)'?s? (?:name|occupation)|name des vaters|next of kin|emergency contact",
      value: (v, said) => said && v.split(' ').length <= 9 && /^\p{Lu}/u.test(v),
    },
    {
      kind: 'secret',
      anywhere: true,
      label:
        '(?:bank )?account (?:number|no\\.?)|a/c(?: no\\.?)?|sort code|iban|bic|swift(?: ?/ ?bic)?(?: code)?|routing(?: number)?|card (?:number|no\\.?)|(?:credit|debit) card|kontonummer|kontonr\\.?|bankverbindung|blz|rib|coordonnees bancaires|compte bancaire|numero de cuenta|cuenta bancaria|coordinate bancarie|conto corrente|(?:bank)?rekening(?:nummer)?',
      value: accountIn,
    },
    {
      kind: 'secret',
      anywhere: true,
      label: '(?:bank )?account|konto|compte|cuenta',
      value: (v) => /^\d(?:[ -]?\d){5,}(?!\d)/.test(v),
    },
    { kind: 'secret', label: 'bank(?: (?:account|details))?', value: (v) => A_BANKS.test(v) || isIban(v) },
    {
      kind: 'secret',
      anywhere: true,
      label:
        '(?:\\w+ )?(?:password|passcode|passwort|kennwort|wachtwoord|mot de passe|contrasena|senha|haslo|losenord|adgangskode)',
      value: (v, said, label, start) =>
        (/^\S{4,}$/.test(v) && start && said) || /^(?=\S*\d)(?=\S*[a-z])[^\s,]{6,}[.,]?(?:$| )/i.test(v),
    },
    { kind: 'secret', label: 'pin(?: (?:code|number))?|cvv|cvc|security code', value: (v) => /^\d{3,8}$/.test(v) },
    { kind: 'secret', label: 'log-?in(?: details)?', value: (v) => /^\S+ ?[/|,] ?(?=\S*\d)\S{6,}$/.test(v) },
    {
      kind: 'secret',
      label: "(?:mother'?s )?maiden name|memorable word|security answer",
      value: (v) => v.split(' ').length <= 3,
    },
    // What a diversity form asks.
    {
      kind: 'eeo',
      label: 'gender(?: identity)?|sex|geschlecht|sexe|sexo|genero|sesso|geslacht|kon|kjonn|plec',
      value: GENDERS,
    },
    {
      kind: 'eeo',
      label: 'pronouns?|pronomen|pronoms|pronombres|pronomi|voornaamwoorden',
      value: (v) => /^\(?(?:she|he|they|ze|xe|sie|er|elle|il|iel|ella|el|lei|lui|zij|hij)\b.{0,20}$/i.test(v),
    },
    {
      kind: 'eeo',
      label:
        'ethnicit(?:y|e)|ethnic (?:origin|group|background)|race|etnia|origine ethnique|ethnie|ethnische herkunft|etniciteit|caste|skin colou?r',
      value: PEOPLES,
    },
    {
      kind: 'eeo',
      label:
        '(?:my )?(?:religion|faith|belief|denomination|konfession|confession|religione|fede|religie|geloof|wyznanie)|religious (?:belief|affiliation|views)s?',
      value: (v, said) => FAITHS(v) || (said && /^\p{Lu}[\p{Ll}-]{4,}$/u.test(v) && !A_SUBJECT.test(v)),
    },
    {
      kind: 'eeo',
      label:
        '(?:sexual )?orientation|sexuality|sexuelle orientierung|orientation sexuelle|orientacion sexual|orientamento sessuale|seksuele (?:orientatie|geaardheid)',
      value: ORIENTATIONS,
    },
    {
      kind: 'eeo',
      label:
        'disabilit(?:y|ies)|disabled|health(?: (?:conditions?|status))?|medical(?: (?:conditions?|history))?|allerg(?:y|ies)|blood (?:group|type)|(?:schwer)?behinderung|gdb|gesundheit(?:szustand)?|blutgruppe|handicap|sante|groupe sanguin|discapacidad|salud|disabilita|salute|gruppo sanguigno|beperking|gezondheid',
      value: (v) =>
        /^(?:none|no|nil|n\/a|yes|good|excellent|registered|keine?|ja|aucune?|bonne?|ninguna|buena|nessuna|buona|geen|goed|\d{2,3} ?%?|(?:a|b|ab|o)(?: ?[+-]| ?(?:rh|pos|neg).*)?)\.?$/i.test(
          v,
        ) ||
        (v.split(' ').length <= 7 && CONDITION.test(v) && !A_SUBJECT.test(v)),
    },
  ].map((d) => ({
    ...d,
    // The label, what may stand with it ("Nationality / Visa", "Ethnicity (optional)"), and what comes between.
    at: new RegExp(
      `^(?:my |i am |i was |i'm )?(${d.label})(?: ?(?:/|&|and|und|et|y|e) ?-?[a-z][a-z ]{1,24}(?=:))?(?: ?\\([^)]{0,40}\\))?( ?[:#=] ?-? ?| ?[–—-] | (?:is|was|ist|est|es|e) | |(?=\\d))(\\S.*)$`,
      'iu',
    ),
    in: d.anywhere
      ? new RegExp(
          `(?<![\\p{L}\\p{N}])(${d.label})(?: ?\\([^)]{0,40}\\))?( ?[:#=] ?-? ?| ?[–—-] ?| (?:is|was|ist|est|es|e) | )(\\S[^|;]*)`,
          'giu',
        )
      : null,
  }));

  // IDs whatever stands beside them: a UK National Insurance number, a US Social Security number, an Indian PAN, a
  // Singapore NRIC, an Italian codice fiscale, a Spanish DNI or NIE, a UK driving licence, a Hong Kong ID, a Brazilian CPF,
  // a French social security number, a payment card.
  const NUMBERS =
    /(?<![\p{L}\p{N}/.-])(?:[A-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D]|\d{3}-\d{2}-\d{4}|[A-Z]{5}\d{4}[A-Z]|[STFGM]\d{7}[A-Z]|[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]|\d{8}-?[A-Z]|[XYZ]-?\d{7}-?[A-Z]|[A-Z9]{5}\d{6}[A-Z9]{2}\d[A-Z]{2}|[A-Z]{1,2}\d{6}\([\dA]\)|\d{3}\.\d{3}\.\d{3}-\d{2}|[12] \d{2} (?:0[1-9]|1[0-2]) \d{2} \d{3} \d{3} \d{2}|\d{4}([ -])\d{4}\1\d{4}\1\d{4})(?![\p{L}\p{N}])/u;

  // What says it without a label.
  const CITIZEN =
    /^(?:i am )?(?:a |an |dual |full )*(.{2,40}?) (?:citizen(?:ship)?|national(?:ity)?|passport(?: holder)?|staats(?:burger|angehorig)\w*)(?: ?\([^)]*\))?\.?$/i;
  const SAYS = [
    ['identity', /^(?:aged? \d{2}|(?:i am |i'm )?\d{2}[ -]years?[ -]old|\d{2} jahre alt|\d{2} jaar oud)\.?$/i],
    ['identity', new RegExp(`^${MARRIED}(?:(?:,| with| and| mit| avec| con| met)? ?${OFFSPRING})?\\.?$`, 'i')],
    ['identity', new RegExp(`^${SINGLE}(?:,| with| and)? ${OFFSPRING}\\.?$`, 'i')],
    // "*10.12.1990 in Köln".
    ['identity', /^\* ?\d{1,2}[./]\d{1,2}[./]19\d\d(?:,? (?:in )?\p{Lu}.{0,30})?$/u],
    ['eeo', /^\(?(?:she|he|they|ze|xe)(?: ?\/ ?(?:her|him|them|they|she|he|hers|his|theirs|zir|xem))+\)?\.?$/i],
    ['eeo', /^(?:registered |severely |schwer)(?:disabled|blind|behindert)\b.{0,30}$/i],
  ];
  // …and what only does beside another detail: "Leeds | 24 ans | single", never a CV's lone "British" or "Single".
  const HINTS = [
    ['identity', new RegExp(`^(?:${SINGLE}|${OFFSPRING}|\\d{2} (?:ans|anos|anni|jaar|jahre|years))\\.?$`, 'i')],
    ['eeo', /^(?:male|female|m|f|w|mannlich|weiblich|homme|femme|hombre|mujer|uomo|donna|man|vrouw)\.?$/i],
  ];

  /**
   * Is a piece of a line one of personal details? 'yes', 'hint' or 'nation' (only beside another), or null. `may`: the kinds that stay.
   */
  function detailOf(piece, may) {
    const s = plain(piece)
      .replace(/^[\s*•·▪◦‣●○–—-]+(?=\S)/, (m, at, all) => (/\*$/.test(m) && /^\* ?\d/.test(all.trim()) ? '*' : ''))
      .replace(
        /^(?:personal (?:details|information|data)|personliche daten|donnees personnelles|datos personales|dati personali|persoonlijke gegevens) ?[:–-] ?/i,
        '',
      )
      .replace(/^\((.*)\)$/, '$1')
      .trim();
    if (!s) return null;
    const stays = (kind) => kind !== 'secret' && !!may && may[kind] === true;
    for (const d of DETAILS) {
      if (stays(d.kind)) continue;
      const m = d.at.exec(s);
      if (m && d.value(m[3].trim(), /[:#=–—-]/.test(m[2]), m[1], true)) return 'yes';
    }
    if (SAYS.some(([kind, re]) => !stays(kind) && re.test(s))) return 'yes';
    const c = !stays('identity') && CITIZEN.exec(s);
    if (c && (isNation(c[1]) || /^(?:eu|eea|european)$/i.test(c[1]))) return 'yes';
    if (HINTS.some(([kind, re]) => !stays(kind) && re.test(s))) return 'hint';
    // ("Languages: English, French" are no nationalities: one is a detail only beside another.)
    return !stays('identity') && isNation(s) ? 'nation' : null;
  }

  /** Does a line hold an ID, a whole date of birth, an account or a password, wherever in it they stand? */
  function holdsNumber(line, may) {
    const s = plain(line);
    const identity = !(may && may.identity === true);
    if ((identity && NUMBERS.test(s)) || isIban(s)) return true;
    return DETAILS.some(
      (d) =>
        d.in &&
        (d.kind === 'secret' || identity) &&
        [...s.matchAll(d.in)].some((m) => d.value(m[3].trim(), /[:#=–—-]/.test(m[2]), m[1], !m.index)),
    );
  }

  // Where one line holds several: bars, bullets, semicolons, tabs and columns, a sentence's end, the next label.
  const BETWEEN =
    /( *[|;•·] *|\t+| {3,}|(?<=[\p{L}\p{N})]{3}[.!?]) +(?=\p{Lu})| +(?=(?:Date of [Bb]irth|DOB|D\.O\.B|Place of [Bb]irth|Nationality|Citizenship|Marital [Ss]tatus|Gender|Sex|Religion|Passport|National Insurance|Geburtsdatum|Geburtsort|Staatsangehörigkeit|Familienstand|Nationalité|Fecha de nacimiento|Nacionalidad|Estado civil|Data di nascita|Nazionalità|Nationaliteit|Geboortedatum)\b[^:|]{0,16}:))/u;
  const shortPiece = (p) =>
    p.trim().split(/\s+/).length <= 6 && !/^\s*(?:which|who|and|but|so|as|that|where)\b/i.test(p);

  // One about somebody else, or a bank's name and then its numbers: nothing after its commas is anything else.
  const ALL_ITS_OWN = /^\W*(?:next of kin|emergency contact|bank)\b/i;

  /** One piece of a line, between its bars, without its details: as it was, some of its comma parts, or nothing. */
  function without(piece, may) {
    if (!/[\p{L}\p{N}]/u.test(piece)) return piece;
    const whole = detailOf(piece, may) === 'yes';
    if (whole && ALL_ITS_OWN.test(piece)) return '';
    const parts = piece.split(/(, +| [–—-] )/);
    if (parts.length > 2) {
      const kinds = parts.map((p, i) => (i % 2 ? null : detailOf(p, may) || (holdsNumber(p, may) ? 'yes' : null)));
      const sure = kinds.includes('yes') || kinds.filter((k) => k === 'hint').length > 1;
      if (sure && parts.every((p, i) => i % 2 || kinds[i] || shortPiece(p))) {
        // What goes on from one is its own: the place after a date of birth, a passport's "expires 2030".
        const goesOn = (p, i) =>
          /^\s*\p{Ll}[^\s@/.]*(?: [^\s@]+){0,2}$/u.test(p) ||
          (i === 2 && (PLACE.test(plain(p).trim()) || DATED.test(plain(p))));
        let out = '';
        for (let i = 0; i < parts.length; i += 2) {
          if (i && !kinds[i] && kinds[i - 2] === 'yes' && goesOn(parts[i], i)) kinds[i] = 'yes';
          if (!kinds[i] || (kinds[i] === 'nation' && !kinds.includes('yes')))
            out += (out ? parts[i - 1] : '') + parts[i];
        }
        return out;
      }
    }
    if (whole) {
      // "Date of birth: 10/12/1990 Languages: French": what the next label says is judged on its own.
      const next = piece.match(/^(.*?\S) +(\p{Lu}\p{L}+(?: \p{L}+){0,2} ?: ?\S.*)$/u);
      return next && detailOf(next[1], may) === 'yes' ? without(next[2], may) : '';
    }
    if (holdsNumber(piece, may)) {
      // "Ada Lovelace (b. 10 December 1990)": what stands in brackets alone.
      const out = piece.replace(/\s*\([^()]*\)/g, (b) => (detailOf(b, may) === 'yes' || holdsNumber(b, may) ? '' : b));
      return out !== piece && !holdsNumber(out, may) ? out : '';
    }
    return may && may.eeo === true ? piece : piece.replace(/\s*\((?:she|he|they)(?: ?\/ ?\p{L}+)+\)/giu, '');
  }

  /**
   * A CV's words, notes or a story without the lines giving personal details an application's writing has no use for:
   * "Date of birth: 4 May 2005", "NI number: QQ 12 34 56 C", "Nationality: British | Marital status: single", bank
   * details. `may` ({ identity, eeo }): the kinds the person lets the AI answer, whose lines stay; passwords, card and
   * bank details never do. A line goes piece by piece, each whole; a text without such lines comes back as it was, to
   * the letter.
   */
  function withoutDetails(text, may) {
    const from = String(text == null ? '' : text);
    const lines = from.split('\n');
    const out = lines.map((line) => {
      if (!/[\p{L}\p{N}]/u.test(line)) return line;
      const pieces = line.split(BETWEEN);
      const kept = pieces.map((p, i) => (i % 2 ? p : without(p, may)));
      // "Leeds | 24 ans | single": two such words, or one beside a detail that went, are details too.
      const hints = pieces.map((p, i) => (i % 2 === 0 && kept[i] === p ? detailOf(p, may) : null));
      if (kept.some((p, i) => p !== pieces[i]) || hints.filter((h) => h === 'hint').length > 1)
        hints.forEach((h, i) => h && (kept[i] = ''));
      if (kept.every((p, i) => p === pieces[i])) return line;
      let left = '';
      for (let i = 0; i < kept.length; i += 2)
        if (/[\p{L}\p{N}]/u.test(kept[i])) left += (left ? kept[i - 1] || ' ' : '') + kept[i];
      return left.trim();
    });
    // A label on a line of its own, what it says on the next ("Date of birth", then "4 May 2005").
    for (let i = 0; i + 1 < lines.length; i++) {
      const [label, value] = [lines[i].trim(), lines[i + 1].trim()];
      if (!label || !value || label.length > 40 || value.length > 60 || out[i] !== lines[i] || detailOf(label, may))
        continue;
      if (detailOf(`${label.replace(/\s*:$/, '')}: ${value}`, may) !== 'yes') continue;
      // …the label's own, never one its value would be read under without it.
      if (DETAILS.some((d) => new RegExp(`^(?:${d.label})$`, 'i').test(plain(label).replace(/\s*:$/, ''))))
        out[i] = out[i + 1] = '';
    }
    return out.join('\n');
  }

  const sensitive = {
    kindOf,
    category,
    isPrivate,
    asksYesNo,
    ofYourLife,
    setApart,
    consentsApart,
    refersBack,
    idLike,
    sameTopic,
    withoutDetails,
    isRetailOptIn,
    conflictOf,
  };
  JTF.sensitive = sensitive;
  if (typeof module === 'object' && module.exports) module.exports = sensitive;
})(typeof globalThis !== 'undefined' ? globalThis : this);
