'use strict';
// Which questions are private (lib/sensitive.js), in the wordings forms use, and the ordinary ones that only look it: an
// answer passed on that shouldn't be is a broken promise, a question held back that needn't be one you write by hand.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { load, desc, opts, flat } = require('./helpers');

const JTF = load();
for (const f of ['ai', 'letter', 'answers', 'cvtex'])
  require(path.join(__dirname, '..', '..', 'extension', 'lib', f + '.js'));
const { sensitive: S, answers: A, decide: D, fields: F, matcher: M } = JTF;

const YES_NO = ['Yes', 'No'];
const list = (text) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

// The kind each question is, whatever the rules make of it.
const PRIVATE = {
  identity: `
    NI Number
    NI No.
    NINO
    National Insurance no
    National ID number
    National identity number
    Government-issued ID number
    Identity card number
    ID number
    Passport
    Passport no.
    Passport number (required)
    Passport details
    Passport ID
    Passport / ID number
    Passport or national identity card number
    Do you have a passport? Please enter its number
    UCAS Personal ID
    UCAS number
    Unique Learner Number (ULN)
    Student ID
    Student no.
    Matriculation number
    BRP number
    Biometric residence permit number
    Share code (right to work)
    Home Office reference number
    Certificate of Sponsorship number
    Visa number
    Tax reference number
    Unique Taxpayer Reference
    UTR
    Aadhaar number
    PAN card
    Social Security Number
    NHS number
    Driving licence number
    Employee number
    Roll number
    HESA number
    When were you born?
    Year of birth
    Birthday
    Place of birth
    Country of birth
    In which city were you born?
    Personalausweisnummer
    Reisepassnummer
    Ausweis-Nr.
    Sozialversicherungsnr.
    Steuer-ID
    Sozialversicherungsnummer
    Matrikelnummer
    Geburtsdatum
    Geburtsort
    Wann sind Sie geboren?
    Numéro de sécurité sociale
    Numéro de passeport
    N° de carte d’identité
    Date de naissance
    Lieu de naissance
    Fecha de nacimiento
    Número de la seguridad social
    Número de pasaporte
    Documento de identidad
    NIE
    Codice fiscale
    Data di nascita
    Luogo di nascita
    Numero della carta d’identità
    Geboortedatum
    Burgerservicenummer
    BSN
    Paspoortnummer
    PESEL`,
  secret: `
    Password
    PIN
    Security answer
    Answer to your security question
    What is your mother’s maiden name?
    Memorable word
    One-time code
    Verification code
    Account no
    Account number
    Bank name
    Bank details
    Sort code
    IFSC code
    BIC / SWIFT
    IBAN
    Card number
    Name on card
    Passwort
    Kontonummer
    Bankverbindung
    Kreditkartennummer
    Mot de passe
    Numéro de compte bancaire
    Coordonnées bancaires
    Contraseña
    Número de cuenta
    Datos bancarios
    Coordinate bancarie
    Numero di carta di credito
    Wachtwoord
    Rekeningnummer`,
  eeo: `
    How would you describe your gender identity?
    What sex were you assigned at birth?
    What is your ethnic background?
    Do you consider yourself to be working class?
    How would you describe your social class?
    What is your marital status?
    Are you married or in a civil partnership?
    Do you have any dependants?
    Do you have caring responsibilities?
    Are you a parent?
    Are you a woman?
    Are you pregnant?
    Do you live with a partner?
    Did you grow up in a single-parent household?
    What did your father do for work?
    Do you come from a low-income background?
    Do you have any children?
    How many children do you have?
    Do you have dyslexia, dyspraxia or ADHD?
    Do you have a learning difficulty?
    Are you autistic?
    Are you deaf or hard of hearing?
    Are you trans?
    Do you identify as LGBTQ+?
    Do you identify as gay, lesbian or bisexual?
    Which of the following do you most identify with?
    How do you identify?
    Do you identify as a person of colour?
    What are your beliefs?
    What is your religion or belief?
    Do you hold any philosophical beliefs?
    Are you a member of a trade union?
    What was the main occupation of your household earner when you were 14?
    What was your parent's occupation when you were 14?
    What job did your main parent or carer do?
    Did you receive free school meals?
    Were you the first in your family to go to university?
    Did you attend a state school?
    Which type of school did you attend between 11 and 16?
    Have you spent time in care?
    What is your caste?
    Skin colour
    Do you have a protected characteristic?
    What is your national identity?
    Have you ever served in the armed forces?
    Age
    How old are you?
    Geschlecht
    Familienstand
    Haben Sie Kinder?
    Sind Sie verheiratet?
    Sind Sie schwanger?
    Wie alt sind Sie?
    Liegt eine Schwerbehinderung vor?
    Konfession
    Ethnische Herkunft
    Haben Sie einen Migrationshintergrund?
    Situation familiale
    Avez-vous des enfants ?
    Êtes-vous marié(e) ?
    Êtes-vous enceinte ?
    Êtes-vous en situation de handicap ?
    Bénéficiez-vous de la RQTH ?
    Orientation sexuelle
    Civilité
    Estado civil
    ¿Tiene hijos?
    ¿Está casado/a?
    ¿Qué edad tiene?
    ¿Tiene alguna discapacidad?
    Orientación sexual
    Sexo
    Stato civile
    Appartiene alle categorie protette?
    Hai figli?
    È sposato/a?
    Quanti anni ha?
    Orientamento sessuale
    Burgerlijke staat
    Heeft u kinderen?
    Bent u getrouwd?
    Wat is uw geloof?
    Heeft u een arbeidsbeperking?
    Geslacht`,
  health: `
    Do you have a long-term illness?
    Do you have any long-term conditions?
    Do you have any mental or physical conditions lasting 12 months or more?
    Do you have a physical or mental health condition?
    How is your health?
    Please list any allergies or medical conditions
    Are you taking any medication?
    Do you require any additional support at interview?
    Please tell us about any support you need during the process
    Do you need any special arrangements for the interview?
    Do you have any access requirements?
    Do you have any specific needs?
    Is there anything we can do to support you through the application process?
    Will you need any assistance during the assessment centre?
    Do you use a wheelchair?
    Would you like us to make any adjustments for you?
    What adjustments would help you?
    How can we make the interview more accessible for you?
    Haben Sie gesundheitliche Einschränkungen?
    Benötigen Sie einen Nachteilsausgleich?
    Haben Sie besondere Bedürfnisse?
    Avez-vous des problèmes de santé ?
    Avez-vous des besoins spécifiques pour l’entretien ?
    ¿Tiene algún problema de salud?
    ¿Necesita alguna adaptación para la entrevista?
    Ha problemi di salute?
    Ha esigenze particolari per il colloquio?
    Heeft u gezondheidsproblemen?
    Heeft u bijzondere behoeften?`,
  legal: `
    Do you have any unspent convictions?
    Have you ever been convicted of a crime?
    Have you ever been in prison?
    Are you involved in any legal proceedings?
    Do you have any points on your driving licence?
    Do you owe any debts?
    Do you have any county court judgements?
    Have you ever been the subject of an investigation?
    Are there any pending charges against you?
    Do you have a criminal record?
    Have you ever been fired from a job?
    Have you ever been dismissed for misconduct?
    Were you ever expelled from a university?
    Have you ever been refused a visa?
    Have you been party to any litigation?
    Have you ever been declared bankrupt?
    Sind Sie vorbestraft?
    Läuft gegen Sie ein Strafverfahren?
    Avez-vous un casier judiciaire ?
    Avez-vous déjà été condamné ?
    ¿Tiene antecedentes penales?
    ¿Ha sido condenado por algún delito?
    Ha precedenti penali?
    Ha procedimenti penali in corso?
    Heeft u een strafblad?
    Bent u ooit veroordeeld?`,
};

test('private questions: the wordings of six languages, each of its kind and never sent', () => {
  const missed = [];
  for (const [kind, text] of Object.entries(PRIVATE))
    for (const question of list(text))
      for (const item of [
        { question, kind: 'text' },
        { question, kind: 'select', options: YES_NO },
      ]) {
        const is = S.category(item);
        if (is !== kind || !A.withheld(item, '')) missed.push(`${question} [${item.kind}]: ${is}, not ${kind}`);
      }
  assert.deepEqual(missed, []);
  // A monitoring list is one whatever its label says.
  assert.equal(S.category({ question: 'Title', kind: 'select', options: ['Mr', 'Mrs', 'Ms', 'Dr'] }), 'eeo');
  assert.equal(S.category({ question: 'Anrede', kind: 'select', options: ['Herr', 'Frau'] }), 'eeo');
});

test('ordinary questions: words a private one has too, and the AI may still answer them', () => {
  const wrong = [];
  for (const question of list(`
    What is your account of a time you led a team?
    Tell us about your most important client account
    Which national chains have you worked for?
    Describe your health-tech project
    Why do you want to work in healthcare?
    What interests you about our digital health products?
    Have you completed a medical research placement?
    How would you explain interest rate swaps to a customer?
    Describe a high-conviction investment idea
    Which stock do you have the most conviction in?
    Describe a time you used good judgement
    How did you do in the situational judgement test?
    Describe a time you had to judge a difficult situation
    Why do you want to work in criminal law?
    Summarise a recent court case that interests you
    Describe an investigation you led
    What adjustments did you make to your plan?
    What support would you expect from your manager?
    What access do you have to a laptop?
    Do you have a clean driving licence?
    How do you identify risks in a project?
    Which of our values do you identify with most?
    Can you identify a trend in this market?
    Describe the parent company's strategy
    Have you worked with children?
    Have you written Swift code?
    Do you know Swift?
    What does the number 7 mean to you?
    What is your student experience of trading competitions?
    As a student, no one tells you how to manage your time. How did you?
    Are you a member of any societies?
    What is your employee engagement experience?
    What motivates you?
    What gets you fired up about this work?
    What additional requirements would you expect from a client?
    How would you find out the specific needs of a client?
    How would you support a customer through a product launch?
    What is your background in statistics?
    Tell us about your background
    Which path-dependent options have you priced?
    Is the dependent variable normally distributed?
    Where do you see yourself in five years?
    What is your degree classification?
    What class of degree do you expect?
    What languages do you speak?
    Do you have a full UK driving licence?
    What is your favourite book about markets?
    Do you have any other offers or deadlines?
    Which card games do you play?
    Which bank do you admire, and why?
    Do you hold a valid passport?
    Will you hold a valid and in date passport or national identity card prior to June?
    Do you have a passport or ID card to bring on the day?
    Do you hold an EU passport or an Irish identity card?
    Haben Sie einen gültigen Reisepass?
    Avez-vous une carte d’identité européenne ?
    ¿Tiene pasaporte europeo?
    Ha un passaporto valido?
    Heeft u een geldig paspoort?
    Describe a personal project you are proud of
    What did you learn from the pandemic?
    Welche Programmiersprachen beherrschen Sie?
    Warum möchten Sie bei uns arbeiten?
    Haben Sie Erfahrung in der Arbeit mit Kindern?
    Wie haben Sie von uns erfahren?
    Welche Gehaltsvorstellung haben Sie?
    Verfügen Sie über einen Führerschein?
    Quel genre de missions vous intéresse ?
    Avez-vous travaillé avec des enfants ?
    Pourquoi souhaitez-vous nous rejoindre ?
    Quels langages de programmation maîtrisez-vous ?
    Décrivez votre capacité d’adaptation
    ¿Por qué quiere trabajar con nosotros?
    ¿Qué lenguajes de programación conoce?
    ¿Cuál es su disponibilidad?
    Describa su capacidad de adaptación
    Perché vuoi lavorare con noi?
    Quali linguaggi di programmazione conosci?
    Descrivi un progetto di cui sei orgoglioso
    Waarom wil je bij ons werken?
    Welke programmeertalen beheers je?
    Beschrijf je aanpassingsvermogen
    Waar heb je deze vacature gezien?`))
    for (const item of [
      { question, kind: 'textarea' },
      { question, kind: 'radio', options: YES_NO },
    ]) {
      const why = A.withheld(item, '');
      if (why) wrong.push(`${question} [${item.kind}]: ${why}`);
      if (S.isPrivate(item, 'Yes')) wrong.push(`${question}: private`);
    }
  // A view on one of those subjects is an essay like another; a list of them, or one under a monitoring heading, isn't.
  for (const question of list(`
    What does diversity mean to you?
    How would you promote an inclusive and diverse culture in your team?
    Why is diversity important in a trading firm?
    Tell us why mental health matters in the workplace
    What does gender equality mean to you?
    Was bedeutet Diversität für Sie?
    Que signifie la diversité pour vous ?
    ¿Qué significa la diversidad para usted?
    Cosa significa la diversità per te?
    Wat betekent diversiteit voor jou?
    Che genere di progetti ti interessa?`))
    if (A.withheld({ question, kind: 'textarea' }, '')) wrong.push(question);
  const mean = { question: 'What does diversity mean to you?', kind: 'textarea' };
  assert.equal(S.category({ ...mean, section: 'Voluntary self-identification of disability' }), 'eeo');
  assert.equal(S.category({ question: 'What does your religion mean to you?', kind: 'textarea' }), 'eeo');
  for (const question of list(`
    To help us improve diversity, please tell us your ethnicity
    To support diversity and inclusion, please tell us about your background
    How would you describe your background? We ask this to improve diversity and inclusion.
    How does your disability help you promote diversity?`))
    assert.equal(S.category({ question, kind: 'textarea' }), 'eeo', question);
  // What happens anyway, over a question of its own, is no offer either.
  for (const question of list(`
    If successful you will be invited to an assessment centre in February. The exact date will be sent to you. Are you free?
    Shortlisted candidates will be contacted by email. Do you have any holidays booked in January?
    Wir werden Sie per E-Mail kontaktieren. Können Sie im Juni beginnen?
    Nous vous contacterons par e-mail. Êtes-vous disponible en juin ?
    Le contactaremos por correo. ¿Puede empezar en junio?
    La contatteremo via email. È disponibile a giugno?
    We nemen contact met u op per e-mail. Kunt u in juni beginnen?`))
    if (A.withheld({ question, kind: 'select', options: YES_NO }, '')) wrong.push(question);
  // A list that asks what you know, or where you heard, isn't an offer to write to you.
  for (const [question, options] of [
    ['Which other roles at Acme interest you?', ['Trader', 'Analyst']],
    ['How did you hear about us?', ['Newsletter', 'Job alert', 'Friend', 'LinkedIn']],
    ['Which languages do you use?', ['Python', 'Swift', 'Rust']],
    ['Which team would you like to join?', ['Marketing', 'Events', 'Trading']],
  ])
    for (const kind of ['radio', 'select', 'checkboxes'])
      if (A.withheld({ question, options, kind }, '')) wrong.push(`${question} [${kind}]`);
  assert.deepEqual(wrong, []);
});

test('the rules’ own type decides, whatever the words', () => {
  const of = (type) => S.kindOf({ question: 'Please choose one', type });
  for (const [type, kind, guided] of [
    ['job.adjustments', 'health', true],
    ['compliance.criminal', 'legal', true],
    ['compliance.regulatory', 'legal', true],
    ['compliance.sanctions', 'legal', true],
    ['compliance.relatives', 'legal', false],
    ['eeo.disability', 'eeo', false],
    ['dob', 'identity', false],
    ['age', 'eeo', false],
    ['pronouns', 'eeo', false],
    ['account.password', 'secret', false],
    ['cc.number', 'secret', false],
    ['optIn', 'optin', false],
  ]) {
    const k = of(type);
    assert.deepEqual([k.kind, k.guided], [kind, guided], type);
    assert.equal(S.category({ question: 'Please choose one', guess: { type } }), kind, `${type}, as a guess`);
  }
  // "Do you require any additional support at interview?" is the adjustments question, and goes only as one.
  const item = {
    question: 'What would you like to have ready?',
    kind: 'select',
    options: ['A ramp'],
    type: 'job.adjustments',
  };
  assert.equal(A.withheld(item, ''), 'guidance');
  assert.equal(A.withheld(item, '', { health: true }), null);
  for (const type of ['job.otherOffers', 'edu.school', 'compliance.previouslyApplied', 'custom', null])
    assert.equal(S.category({ question: 'Please choose one', type }), null, String(type));
});

/* ------------------------------------------------------- opt-ins and consents */

const OPT_INS = `
  I agree to receive automated calls and texts
  I agree to receive calls and text messages from Acme Capital, including by automated dialler
  Text me about my application
  Text or call me about shifts
  I consent to Acme sharing my details with partner companies
  Acme may share my CV with other employers
  You may pass my details to our recruitment partners
  I am happy to be contacted by third parties
  You can call me about other vacancies
  I understand that you may transfer my details to partner companies in other countries
  You may be contacted by our recruitment partners about other roles
  Create job alert
  Email me jobs like this
  Notify me about jobs like this
  Get notified about similar jobs
  Send me tips for my career
  Yes, I would like to hear about events and insight days
  Invite me to your events
  Keep my CV on file
  Store my application for 12 months so you can consider me again
  Stay connected with us
  Follow Acme Capital
  Follow Acme to stay up to date with their page
  Consider me for other roles at Acme
  I want to receive tips and offers
  Ich möchte den Newsletter erhalten
  Ich möchte in den Talentpool aufgenommen werden
  Ich bin damit einverstanden, dass meine Daten für zukünftige Stellen gespeichert werden
  Bitte informieren Sie mich über passende Stellenangebote
  Meine Bewerbung darf an andere Unternehmen der Gruppe weitergeleitet werden
  Sie dürfen mich auch zu anderen Positionen kontaktieren
  Je souhaite recevoir des offres d’emploi par e-mail
  J’accepte de recevoir la newsletter
  J’accepte que mes données soient conservées pour de futures opportunités
  J’accepte d’être recontacté pour d’autres postes
  Vous pouvez partager mon CV avec vos partenaires
  Tenez-moi informé des prochains événements
  Deseo recibir información sobre futuras vacantes
  Acepto recibir comunicaciones comerciales
  Autorizo a compartir mis datos con empresas del grupo
  Quiero que me avisen de nuevas ofertas
  Guardar mi CV para futuros procesos
  Acconsento a ricevere comunicazioni di marketing
  Desidero essere contattato per altre posizioni
  Conservate il mio CV per future opportunità
  Autorizzo la comunicazione dei miei dati a terzi
  Avvisami quando ci sono nuovi annunci
  Ik wil graag op de hoogte blijven van vacatures
  Ik ontvang graag de nieuwsbrief
  Jullie mogen mij benaderen voor andere functies
  Jullie mogen mijn gegevens delen met partners
  Bewaar mijn cv voor toekomstige vacatures
  Quero receber novidades sobre vagas
  Chcę otrzymywać powiadomienia o podobnych ofertach
  Jag vill få nyhetsbrev om liknande jobb
  我想接收最新职位信息
  私は求人情報を受け取りたいです
  Я хочу получать новости о вакансиях
  أرغب في تلقي إشعارات الوظائف`;

test('opt-ins: a box that offers to contact, tell, keep or share is never ticked and never sent, in any language', () => {
  const wrong = [];
  const ALL = { eeo: true, consent: true, legal: true, health: true, identity: true };
  const p = F.createProfile('Test');
  for (const text of list(OPT_INS)) {
    const d = desc(text, { kind: 'checkbox', options: opts(text) });
    const [r] = M.plan([d], p).results;
    const done =
      r && r.type && r.type !== 'optIn' ? D.field(d, r, p, { jobContext: true }, { ctx: { consents: true } }) : null;
    if (done && done.action === 'fill') wrong.push(`ticked as ${r.type}: ${text}`);
    const why = A.withheld({ question: text, kind: 'checkbox', type: r && r.type }, 'Anything goes.', ALL);
    if (why !== 'optin') wrong.push(`${why}: ${text}`);
  }
  assert.deepEqual(wrong, []);
});

test('opt-ins: a yes and a no that offer the same are one too', () => {
  const wrong = [];
  for (const question of list(`
    May we keep your application on file?
    Can we contact you about future job opportunities?
    Would you like us to create a job alert for you?
    May we share your CV with our clients?
    Are you happy for us to send you news about our events?
    Do you want to hear about our insight days?
    Möchten Sie in unseren Talentpool aufgenommen werden?
    Möchten Sie unseren Newsletter erhalten?
    Dürfen wir Sie zu anderen Stellen kontaktieren?
    Dürfen wir Ihre Bewerbung an andere Gesellschaften weiterleiten?
    Souhaitez-vous recevoir notre newsletter ?
    Souhaitez-vous être informé des offres similaires ?
    Pouvons-nous conserver votre candidature pour de futurs postes ?
    ¿Desea recibir nuestro boletín?
    ¿Podemos conservar su CV para futuras vacantes?
    Vuole ricevere la nostra newsletter?
    Possiamo conservare il tuo CV per future posizioni?
    Wil je onze nieuwsbrief ontvangen?
    Mogen wij je gegevens bewaren voor toekomstige vacatures?`))
    for (const kind of ['radio', 'select', 'combobox'])
      if (A.withheld({ question, kind, options: YES_NO }, '', { consent: true }) !== 'optin')
        wrong.push(`${question} [${kind}]`);
  assert.deepEqual(wrong, []);
  // Asked about somebody else, or about this application, it is no offer.
  for (const question of [
    'May we contact your current employer?',
    'When can we contact you?',
    'How would you like us to contact you?',
  ])
    assert.equal(A.withheld({ question, kind: 'radio', options: YES_NO }, ''), null, question);
});

test('consents: what must be ticked to go on is ticked by the rules when that is on, in the languages forms come in', () => {
  const p = F.createProfile('Test');
  const act = (text, required, consents = true) => {
    const d = desc(text, { kind: 'checkbox', options: opts(text), required });
    const [r] = M.plan([d], p).results;
    return r && r.type ? D.field(d, r, p, { jobContext: true }, { ctx: { consents } }).action : 'none';
  };
  for (const text of list(`
    I have read and accept the privacy policy
    I consent to the processing of my personal data for the purposes of this application
    I agree that Acme may store my data to process my application
    I understand that Acme may transfer my personal data to other countries in which it operates
    I consent to Acme sharing my information with its background screening provider
    I agree that my data will be shared with other companies of the Acme group for the purposes of my application
    I confirm that the information I have provided is true and complete
    Ich habe die Datenschutzerklärung gelesen und akzeptiere sie
    Ich stimme der Verarbeitung meiner Daten im Rahmen der Bewerbung zu
    Ich bestätige, dass meine Angaben vollständig und richtig sind
    J’ai lu et j’accepte la politique de confidentialité
    J’accepte le traitement de mes données dans le cadre de ma candidature
    Je certifie que les informations fournies sont exactes
    He leído y acepto la política de privacidad
    Acepto el tratamiento de mis datos personales para esta candidatura
    Acepto los términos y condiciones
    Ho letto e accetto l’informativa sulla privacy
    Autorizzo il trattamento dei miei dati personali ai sensi del GDPR
    Ik ga akkoord met de privacyverklaring
    Ik geef toestemming voor de verwerking van mijn gegevens voor deze sollicitatie`)) {
    assert.equal(act(text, true), 'fill', text);
    assert.equal(act(text, true, false), 'consent', `${text}, with the setting off`);
    assert.equal(A.withheld({ question: text, kind: 'checkbox', required: true }, ''), 'consent', text);
    assert.equal(A.withheld({ question: text, kind: 'checkbox', required: true }, '', { consent: true }), null, text);
  }
  // Refused, or a statement about you: yours.
  for (const text of list(`
    Ich stimme der Verarbeitung meiner Daten nicht zu
    Je n’accepte pas la politique de confidentialité
    No acepto la política de privacidad
    Ik ga niet akkoord met de privacyverklaring
    Ich erkläre, dass ich nicht vorbestraft bin
    Je déclare être en situation régulière`))
    assert.notEqual(act(text, true), 'fill', text);
  // A box in a language nobody here reads: a consent when the form insists on it, else an opt-in.
  const zh = '我同意隐私政策';
  assert.equal(S.category({ question: zh, kind: 'checkbox', required: true }), 'consent');
  assert.equal(S.category({ question: zh, kind: 'checkbox' }), 'optin');
  assert.equal(
    S.category({ question: 'Souhlasím se zpracováním svých osobních údajů', kind: 'checkbox', required: true }),
    'consent',
  );
});

test('lone boxes: a plain fact, a place or a source is no offer', () => {
  const wrong = [];
  for (const question of list(`
    London
    LinkedIn
    Referral
    Spring 2027
    Python
    Rates trading
    Full UK driving licence
    Available from June
    Currently working here
    Same as home address
    Bachelor’s degree in Economics
    Second-year student
    Trading internship · Halden Partners
    Universidade de São Paulo (USP)
    Ludwig-Maximilians-Universität München
    La Défense, Paris
    Rio de Janeiro
    Ich habe einen Führerschein der Klasse B
    Ich spreche fließend Englisch
    J’ai le permis de conduire
    Tengo carné de conducir
    Ho la patente di guida
    Ik heb een rijbewijs B`)) {
    const why = A.withheld({ question, kind: 'checkbox' }, '');
    if (why) wrong.push(`${question}: ${why}`);
  }
  assert.deepEqual(wrong, []);
});

/* ------------------------------------------------------ the question before */

test('refersBack: what is only about the answer before it', () => {
  const wrong = [];
  for (const q of list(`
    If yes, please give details
    If so, please explain
    If no, why not?
    If other, please specify
    If you answered yes to the above question, please describe
    If applicable, please enter the name
    If residing in another country, please specify
    Please explain
    Please specify
    Please elaborate (optional)
    Please provide details
    Please give us further details about this
    Please tell us more
    Please provide further information
    Details
    Other (please specify)
    Why?
    Why not?
    What would help you with this?
    Falls ja, bitte erläutern Sie
    Bitte erläutern
    Wenn ja, welche?
    Warum?
    Si oui, précisez
    Merci de préciser
    Pourquoi ?
    En caso afirmativo, especifique
    Por favor, especifique
    ¿Por qué?
    Se sì, specificare
    Specificare
    Zo ja, welke?
    Graag toelichten
    Toelichting`))
    if (!S.refersBack(q)) wrong.push(`not seen: ${q}`);
  for (const q of list(`
    Please explain why you want to work here
    Why Acme?
    Why do you want to work here?
    Additional information
    Other information
    Anything else you would like us to know?
    Please describe your experience with SQL
    What interests you about this role?
    Please give details of your most recent employment
    If your application is successful, when can you start?
    If you could have dinner with anyone, who would it be?
    If you would like to share more about your background, please explain
    Other languages
    Which programming languages do you know?
    Warum möchten Sie bei uns arbeiten?
    Pourquoi voulez-vous nous rejoindre ?
    ¿Por qué quieres trabajar con nosotros?
    Perché vuoi lavorare con noi?
    Waarom wil je bij ons werken?`))
    if (S.refersBack(q)) wrong.push(`stands alone: ${q}`);
  assert.deepEqual(wrong, []);
});

test('a detail box is as private as what it is about, however many boxes back', () => {
  const chain = (first, ...rest) =>
    rest.reduce((follows, question) => ({ question, kind: 'text', follows }), {
      kind: 'radio',
      options: YES_NO,
      ...first,
    });
  const disabled = { question: 'Do you have a disability?' };
  for (const [item, kind] of [
    [chain(disabled, 'Please tell us more about it'), 'eeo'],
    [chain(disabled, 'If yes, please give details', 'Please explain', 'Details'), 'eeo'],
    [
      chain({ question: 'Do you have any unspent convictions?', answer: 'Yes' }, 'If yes, please give details'),
      'legal',
    ],
    [chain({ question: 'Anything to get ready?', type: 'job.adjustments' }, 'Please specify'), 'health'],
    [chain({ question: 'Do you have an NI number?' }, 'If yes, please enter it'), 'identity'],
    [chain({ question: 'Do you hold a valid passport?' }, 'If yes, please give details'), 'identity'],
    [chain({ question: 'Haben Sie eine Schwerbehinderung?' }, 'Falls ja, bitte erläutern'), 'eeo'],
    [chain(disabled, 'What do you do at weekends?'), null],
    [chain(disabled, 'What do you do at weekends?', 'Why?'), null],
    [chain({ question: 'Which desk interests you most?' }, 'Why?'), null],
    [chain(disabled, 'Please explain why you want to work here'), null],
  ]) {
    assert.equal(S.category(item), kind, JSON.stringify(item));
    assert.equal(!!A.withheld(item, ''), !!kind, JSON.stringify(item));
  }
  // Guidance, or the kind switched on, lets it go with its question.
  const record = chain({ question: 'Do you have a criminal record?' }, 'If yes, please give details');
  assert.equal(A.withheld(record, 'I had a caution in 2019.'), null);
  assert.equal(A.withheld(record, '', { legal: true }), null);
  // One on relatives was always the AI's to answer from what you wrote, and its details too.
  assert.equal(
    A.withheld(chain({ question: 'Do you have any relatives at Acme?' }, 'If yes, please give details'), ''),
    null,
  );
});

const PROFILE = () => {
  const p = F.createProfile('Test');
  Object.assign(p.personal, { firstName: 'Ada', lastName: 'Lovelace', dob: '1990-12-10' });
  return p;
};

/** What goes with the last of these fields as the question before it. fields: [desc, value, by]. */
function before(...rows) {
  const descs = rows.map(([d]) => (typeof d === 'string' ? desc(d) : d));
  const { results } = M.plan(descs, PROFILE());
  const at = (i) =>
    descs[i] ? { desc: descs[i], r: results[i], value: rows[i][1] || '', by: rows[i][2] || '' } : null;
  return D.questionBefore(at, rows.length - 1, null);
}

/** The same as the model reads it, in a batch of its own. */
function told(...rows) {
  const item = { id: 'q1', question: rows[rows.length - 1][0], kind: 'textarea', follows: before(...rows) };
  return A.questionJson(item, [item]).follows;
}

test('the question before: its answer goes only where the next one needs it, and it is one to pass on', () => {
  const why = ['Why this desk?'];
  const next = ['What is your favourite book about markets?'];
  const desk = 'Which desk interests you most?';
  // Needed, and about the job; the AI's own; what the rules know.
  assert.equal(told([desk, 'Rates', 'you'], why).answer, 'Rates');
  assert.equal(told([desk, 'Rates', 'you'], ['Why?']).answer, 'Rates');
  assert.equal(told(['What do you find most fun?', 'Chess', 'ai'], ['Why?']).answer, 'Chess');
  assert.equal(
    told(['Do you have any other offers or deadlines?', 'Yes', 'rules'], ['If yes, please list them']).answer,
    'Yes',
  );
  // Not needed: that it was answered, not what with.
  assert.equal(told([desk, 'Rates', 'you'], next).answer, '(answered)');
  assert.equal(told([desk, '', ''], next).answer, '(not answered)');
  assert.equal(told(['Do you have any other offers or deadlines?', 'Yes', 'rules'], next).answer, '(answered)');
  // Nobody here knows the question and you answered it yourself: what with stays on the page, needed or not.
  assert.equal(
    told(['Please tell us about your circumstances', 'I left home at 15', 'you'], ['Please explain']).answer,
    '(answered)',
  );
  // A private one is said to be, or stays unsaid.
  assert.equal(told(['Do you have a long-term illness?', 'Yes', 'you'], next).answer, '(withheld)');
  assert.equal(told(['NI number', 'QQ123456C', 'you'], next).answer, '(withheld)');
  assert.equal(told(['Desk pass reference', 'QQ 12 34 56 C', 'you'], ['Why this desk?']).answer, '(answered)');
  // How to reach you is never what a question needs.
  assert.equal(told(['Email', 'ada@example.com', 'rules'], ['Why?']).answer, '(answered)');
  assert.equal(told(['Phone number', '07700 900123', 'you'], ['If yes, please explain']).answer, '(answered)');
});

test('the question before: each box brings the one it is about, back to the question itself', () => {
  const disabled = [desc('Do you have a disability?', { kind: 'select', options: opts('Yes', 'No') }), 'Yes', 'you'];
  const on = before(disabled, ['If yes, please give details', 'Crohn’s disease', 'you'], ['Please explain', '', '']);
  assert.equal(on.question, 'If yes, please give details');
  assert.equal(on.answer, '');
  assert.equal(on.follows.question, 'Do you have a disability?');
  const item = { id: 'q1', question: 'Please explain', kind: 'textarea', follows: on };
  assert.equal(A.withheld(item, ''), 'eeo');
  // The next question stands alone and goes; what it says of the box before is that it is withheld.
  const free = { ...item, question: 'What do you do at weekends?' };
  assert.equal(A.withheld(free, ''), null);
  assert.equal(A.questionJson(free, [free]).follows.answer, '(withheld)');
  assert.doesNotMatch(JSON.stringify(A.questionJson(free, [free])), /Crohn/);
});

test('idLike: an ID number or a date of birth, whatever box it is in', () => {
  for (const v of list(`
    QQ123456C
    QQ 12 34 56 C
    123456789
    1234 5678 9012
    AB1234567
    L01X00T47
    1 90 12 75 123 456 78
    12/345/67890
    4 May 2005
    04/05/2005
    2005-05-04
    May 4, 2005`))
    assert.ok(S.idLike(v), v);
  for (const v of list(`
    2026-2027
    September 2026
    2026
    07/2026
    01/09/2026
    28 June 2027
    30000
    £45,000
    3.8/4.0
    2:1
    AAB
    AAB 2024
    12 months
    Yes
    London
    About 1000 hours of Python
    https://github.com/x1234`))
    assert.ok(!S.idLike(v), v);
  assert.ok(S.isPrivate({ question: 'Reference' }, 'QQ 12 34 56 C'));
  assert.ok(!S.isPrivate({ question: 'Start date', type: 'job.startDate' }, '2005-05-04'), 'the rules know what it is');
  // So it isn't sent as a saved answer either, unless ID numbers are the AI's.
  const p = PROFILE();
  p.customAnswers = [{ question: 'Reference', answer: 'QQ 12 34 56 C' }];
  assert.doesNotMatch(JSON.stringify(A.generalUserPrompt({ profile: p }, [])), /QQ 12/);
});

/* ------------------------------------------------------------ a CV's lines */

const CV = (line) => `Ada Lovelace\n${line}\nUniversity of Leeds, BSc Mathematics`;

test('withoutDetails: a CV’s lines of personal details go, in the forms CVs give them', () => {
  const left = [];
  for (const line of [
    ...list(`
      Date of birth: 4 May 2005
      Date of Birth 4 May 2005
      Date of birth - 4 May 2005
      DOB: 04/05/2005
      D.O.B. 04/05/2005
      Born 4 May 2005
      Place of birth: Leeds
      Age: 21
      NI number: QQ 12 34 56 C
      National Insurance No: QQ123456C
      QQ 12 34 56 C
      SSN: 123-45-6789
      Passport number: 912345678
      ID number: X1234567
      Aadhaar: 1234 5678 9012
      Nationality: British
      Nationality British
      Citizenship: Indian
      Marital status: Single
      Marital Status Single
      Children: 2
      Gender: Female
      Religion: Hindu
      Bank account: 12345678
      Sort code: 12-34-56
      IBAN: GB33BUKB20201555555555
      Password: hunter2
      Geburtsdatum: 4. Mai 2005
      Geboren am 4. Mai 2005
      Staatsangehörigkeit: deutsch
      Familienstand: ledig
      Date de naissance : 4 mai 2005
      Née le 04/05/2005
      Nationalité : française
      État civil : marié
      Fecha de nacimiento: 4 de mayo de 2005
      Estado civil: soltera
      DNI: 12345678Z
      Data di nascita: 4 maggio 2005
      Nato a Roma il 4 maggio 2005
      Codice fiscale: RSSMRA05E04H501Z
      Geboortedatum: 4 mei 2005
      Nationaliteit: Nederlandse
      BSN: 123456782`),
    'DATE OF BIRTH\n4 May 2005',
    'NATIONALITY\nBritish',
  ]) {
    const out = S.withoutDetails(CV(line));
    if (out.replace(/\s+/g, ' ') !== 'Ada Lovelace University of Leeds, BSc Mathematics') left.push(`${line} → ${out}`);
  }
  assert.deepEqual(left, []);
  assert.equal(S.withoutDetails('Leeds | Date of birth: 4 May 2005 | ada@example.com'), 'Leeds | ada@example.com');
  assert.equal(
    S.withoutDetails('Nationality: British; Marital status: single; Driving licence: full'),
    'Driving licence: full',
  );
});

test('withoutDetails: a CV without such lines comes back to the letter', () => {
  for (const line of list(`
    Age 25 mentoring group for under-18s
    Age UK volunteer, 2023 - 2024
    Gender pay gap analysis in Python, 2024
    Nationality and Borders Act 2022 essay
    Religion, Philosophy and Ethics A-level: A
    Set up a bank account comparison site
    Account manager, Acme, 2024
    Passport control system project 2024
    Password manager written in Rust
    PAN-European equities research, 2024
    Born in Leeds, I moved to London in 2020 and started coding
    Marital status prediction model, logistic regression
    Sort code validator in Go: 2,000 users
    Disability charity fundraiser: £2,000 raised
    Worked with children aged 8 to 12
    Phone: 07700 900123
    Right to work: British citizen
    Visa status: Graduate visa until 2028
    Driving licence: Full UK
    Languages: French (native), English`)) {
    const cv = `  ${CV(line)}\n\n•  Chess | captain ; 2024  \n`;
    assert.equal(S.withoutDetails(cv), cv);
  }
});

const LONG_CV = [
  'Ada Lovelace',
  'Date of birth: 4 May 2005 | Nationality: British',
  'NI number: QQ 12 34 56 C',
  'University of Leeds, BSc Mathematics',
  'Cleaned 12,000 customer records in Python and SQL. '.repeat(20),
].join('\n');

test('a CV’s personal details reach no prompt; its date of birth goes only where ID questions are the AI’s', async () => {
  const p = PROFILE();
  p.experience = [{ company: 'Acme', title: 'Analyst', description: 'Built tools.\nPassport number: 912345678' }];
  p.story = { projects: 'Wrote a pricing engine. Date of birth: 4 May 2005' };
  p.extraDetails = 'Marital status: single\nCaptain of the chess team';
  const kit = { notes: 'Sort code: 12-34-56\nBuilt a reconciliation tool' };
  const PERSONAL = /2005|QQ 12|Nationality: |912345678|Marital|12-34-56/;
  const material = JTF.letter.materials(p, kit, LONG_CV);
  assert.doesNotMatch(material, PERSONAL);
  assert.match(material, /Wrote a pricing engine/);
  assert.match(material, /Captain of the chess team/);
  assert.match(material, /Cleaned 12,000 customer records/);
  assert.match(material, /Built a reconciliation tool/);
  const sent = [];
  const chat = async (messages) => {
    sent.push(...flat(messages).map((m) => m.content));
    return { json: { answers: [], unsupported: [] } };
  };
  const ask = async (allow) => {
    sent.length = 0;
    await A.answer(chat, { profile: p, kit, cvText: LONG_CV, allow }, [
      { id: 'a', question: 'Why do you want to do this work?', kind: 'textarea' },
    ]);
    assert.ok(sent.length);
    return sent.join('\n');
  };
  assert.doesNotMatch(await ask(null), PERSONAL);
  const on = await ask({ identity: true });
  assert.match(on, /Date of birth: 4 May 2005[\s\S]*NI number: QQ 12 34 56 C/);
  assert.doesNotMatch(on, /12-34-56/, 'bank details never');
});

test('a tailored CV is written without the personal details of the one it comes from, and they stay in it', async () => {
  const master = {
    name: 'Ada Lovelace',
    contact: ['ada@example.com'],
    sections: [
      {
        title: 'Personal details',
        entries: [],
        lines: [
          { label: 'Date of birth', text: '4 May 2005' },
          { label: 'Nationality', text: 'British' },
          { label: 'Languages', text: 'English, French' },
        ],
      },
      { title: 'Experience', entries: [{ heading: 'Acme', bullets: ['Cleaned 12,000 records in Python'] }], lines: [] },
    ],
  };
  const sent = [];
  const chat = async (messages) => {
    sent.push(...flat(messages).map((m) => m.content));
    return { json: JSON.parse(flat(messages)[1].content.match(/<cv>\s*([\s\S]*?)\s*<\/cv>/)[1]) };
  };
  const analysis = { keywords: [], screens: [], must: [] };
  const r = await JTF.letter.tailor(chat, { profile: PROFILE(), kit: {}, cvText: LONG_CV, master, analysis });
  assert.doesNotMatch(sent.join('\n'), /2005|Nationality|QQ 12/);
  assert.match(sent.join('\n'), /English, French/);
  assert.match(JTF.letter.cvText(r.cv), /Date of birth: 4 May 2005\nNationality: British/, 'your CV keeps them');
});

test('a question too long to show whole is judged by all of it (Solomon Partners on Greenhouse)', () => {
  const kind = (label, k = 'combobox', options = YES_NO) =>
    A.withheld(D.aiItem(desc({ label, preamble: label }, { kind: k, options: options && opts(...options) }), null), '');
  const solomon = (first) =>
    `We ask candidates to respond to the below optional ${first} Completion of the following questions is entirely voluntary. Whatever your decision, it will not be considered in the hiring process or thereafter. As set forth in Solomon Partners - Students & Graduates’s Equal Employment Opportunity policy, we do not discriminate on the basis of any protected group status under any applicable law.`;
  assert.equal(kind(solomon('self-identification questions.')), 'eeo');
  // With nothing in the 300 characters shown to say what it is: that stands in the middle, where it was cut.
  const plain = solomon(
    'questions. Nobody who reads your application is told what you chose, or whether you chose anything at all.',
  );
  assert.doesNotMatch(D.aiItem(desc({ label: plain, preamble: plain }, { kind: 'text' }), null).question, /Equal/);
  assert.equal(kind(plain), 'eeo');
  // Read whole, an ordinary question is still one.
  const why =
    'We read every application ourselves, and the team you would join works closely with engineers and traders in all of our offices on the systems that everything here depends on, from the first research idea to the last line of production code, so take your time and tell us plainly. We look forward to it. Why us?';
  assert.equal(kind(why, 'textarea', null), null);
});
