'use strict';
// The second round of wordings: the ones a list of private words missed, and the ordinary ones it caught. What is private
// is private however it is put; a question about a customer's needs, a CV's "Save the Children: …" or a box that says you
// can work nights is not.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { load, desc, opts } = require('./helpers');

const JTF = load();
for (const f of ['ai', 'letter', 'answers', 'cvtex'])
  require(path.join(__dirname, '..', '..', 'extension', 'lib', f + '.js'));
const { sensitive: S, answers: A, decide: D, fields: F, matcher: M } = JTF;

const list = (text) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
const wrong = (lines, why) => lines.map((l) => [l, why(l)]).filter(([, w]) => w);

/** Every kind of question switched on. */
const ALL = { eeo: true, consent: true, legal: true, health: true, identity: true };

/** A question as the fill puts it to the AI: why it doesn't go, or null. */
const kept = (question, extra = {}, allow = null) =>
  A.withheld({ question, kind: 'text', ...extra }, '', allow) || null;

/* ---------------------------------------------------------- the questions */

test('private in other words: work words, a slang word or another language make no difference', () => {
  const questions = list(`
    Have you ever had a breakdown?
    Do you take antidepressants?
    Have you been sectioned?
    Are you seeing a therapist?
    Do you fancy men, women or both?
    Who did you vote for at the last election?
    È in stato di gravidanza?
    Ben je in behandeling bij een psycholoog?
    Sind Sie in Behandlung bei einem Psychologen?
    Would you need any changes to our interview process?
    Are you physically able to perform the duties of this role?
    Do you have any condition that may affect your work in this role?
    Do you suffer from epilepsy, diabetes or asthma?
    Do you take any regular medication?
    How many days off sick have you taken this year?
    Have you ever been signed off work?
    Did you receive any warnings in your last position?
    Do you have a police record?
    Have you ever been in trouble with the police while in a paid role?
    Have you ever been let go or asked to resign?
    Have you ever left a position on bad terms?
    Are you straight?
    Who are you attracted to?
    Are you in a union?
    Do you have a partner?
    Are you expecting a baby?
    Do you observe any holy days we should plan interviews around?
    Do you follow a faith that affects your working days?
    Were you eligible for FSM?
    Were you in local authority care?
    Do you have SEN or an EHCP?
    Do you use a hearing aid?
    Which pronouns do you use?
    What do your parents do for a living?
    Haben Sie Schulden?
    Nehmen Sie regelmäßig Medikamente ein?
    Sind Sie ledig?
    Haben Ihre Eltern studiert?
    Waren Sie schon einmal im Gefängnis?
    Welche Religion haben Sie?
    Êtes-vous homosexuel ?
    Êtes-vous enceinte ?
    Êtes-vous boursier ?
    Quels sont vos pronoms ?
    Avez-vous déjà fait de la prison ?
    Suivez-vous un traitement médical ?
    ¿Ha estado en prisión?
    ¿Ha estado de baja médica en el último año?
    ¿Está embarazada?
    ¿Cuál es su religión?
    ¿Sus padres fueron a la universidad?
    ¿Tiene deudas?
    È mai stato in carcere?
    È incinta?
    Qual è la sua religione?
    I suoi genitori sono laureati?
    Soffre di malattie croniche?
    Wat is je religie?
    Ben je zwanger?
    Heb je ooit in de gevangenis gezeten?
    Gebruikt u medicijnen?
    Hebben je ouders gestudeerd?
    Which of these conditions affect you? Tick all that apply.
    Do you have any condition that limits you day to day?
    Har du ett brottsregister?
    Czy jest Pani w ciąży?`);
  assert.deepEqual(
    wrong(questions, (q) => !kept(q)),
    [],
  );
});

test('secrets and numbers in other words never go; a secret not even with every kind switched on', () => {
  const secret = list(`
    Your online banking login
    The three digits on the back
    First school you attended (security question)
    PIN code
    Create a PIN
    Pincode
    Pass word
    Recovery code
    Your mothers maiden name
    What was the name of your first school?
    Account holder name
    A/C No
    Building society roll number
    PayPal email
    Geheimzahl
    Kennwort
    Mädchenname der Mutter
    Kontoinhaber
    Mot de passe
    Titulaire du compte
    Clave
    Contraseña
    Senha
    Parola d’ordine
    Intestatario del conto
    Wachtwoord
    Meisjesnaam van je moeder
    Hasło`);
  assert.deepEqual(
    wrong(secret, (q) => kept(q, {}, ALL) !== 'secret'),
    [],
  );
  const identity = list(`
    Sharecode
    CoS reference
    Service number
    SSN (last 4 digits)
    Birth month and day
    In what year were you born?
    Geboren am
    Geb.-Datum
    Steuernummer
    Né(e) le
    N° de sécu
    DNI/NIE
    Lugar y fecha de nacimiento
    Nato il
    Codice Fiscale / Tax ID
    Geboren op
    Paspoortnr.
    CPF
    Nr PESEL
    Personnummer
    Дата рождения
    身份证号码`);
  assert.deepEqual(
    wrong(identity, (q) => kept(q) !== 'identity'),
    [],
  );
});

test('a list is as private as its options, whatever it is called', () => {
  for (const [question, options, kind = 'radio'] of [
    ['Which best describes you?', ['Heterosexual', 'Gay man', 'Gay woman / lesbian', 'Bisexual']],
    ['Tick one', ['I am a protected veteran', 'I am not a protected veteran', 'I don’t wish to answer']],
    ['Please check one of the boxes below', ['Yes, I have a disability, or have had one in the past', 'No']],
    ['Select all that apply', ['Blind or low vision', 'Autism', 'ADHD', 'None'], 'checkboxes'],
    ['About you', ['16-24', '25-34', '35-44', '45-54', '55+'], 'select'],
    ['Please choose', ['Christian', 'Muslim', 'Hindu', 'No religion'], 'select'],
    ['I am', ['Single', 'Married', 'Divorced', 'Widowed']],
    ['Bitte auswählen', ['männlich', 'weiblich', 'divers']],
    ['Which of these do you have?', ['Children under 5', 'Children 5-17', 'None'], 'checkboxes'],
  ])
    assert.equal(kept(question, { options, kind }), 'eeo', question);
  for (const [question, options, kind = 'select'] of [
    ['Which best describes you?', ['Student', 'Graduate', 'Career changer']],
    ['How many people have you managed?', ['0', '1-5', '6-15', '16+']],
    ['Which team would you like to join?', ['White-collar crime', 'Asian equities', 'Veterans’ charity', 'Rates']],
    ['Which client groups have you worked with?', ['Children', 'Older people', 'Small firms'], 'checkboxes'],
    ['Years of experience', ['0-1', '2-4', '5-9', '10+']],
    ['Are you a member of any of these?', ['Trading society', 'Debating union', 'Neither'], 'checkboxes'],
  ])
    assert.equal(kept(question, { options, kind }), null, question);
});

test('ordinary questions that only share a word with a private one are the AI’s to answer', () => {
  const open = list(`
    Tell us about a breakdown in communication you fixed
    Country phone code
    Which market conditions affect your trading most?
    Quel genre de poste recherchez-vous ?
    What is your current immigration status in the United Kingdom?
    Please select your immigration status (Singapore and Hong Kong applicants only)
    What is your view on interest rates after the election?
    Tell us about a security flaw you found
    What attracted you to people analytics?
    What would you do if a client lost faith in the project?
    Tell us about your experience with patient records
    What is your account of a time you changed your mind?
    Which national chains do you admire, and why?
    Describe your health-tech project
    Do you have experience with Elixir/OTP?
    Describe your experience writing verification code
    How many children have you tutored?
    Describe your experience of working with deaf customers
    Why are you interested in cultural heritage?
    Are you the single point of contact for any clients?
    How does household income affect consumer spending?
    How do you tailor your approach to a customer’s specific needs?
    How do you adapt your teaching to pupils’ individual needs?
    Describe the support you would give to a struggling colleague
    How would you make a web application accessible?
    Do you have any litigation experience?
    How do you think about outstanding debts on a balance sheet?
    What does equality, diversity and inclusion mean to you?
    What would you change about criminal justice policy?
    Do you have experience or coursework related to machine learning?
    How do sanctions affect commodity markets?
    Wie gehen Sie auf die besonderen Bedürfnisse eines Kunden ein?
    Welche Erfahrung haben Sie mit Gesundheitsdaten?
    Warum interessieren Sie sich für das Strafrecht?
    Comment adaptez-vous votre approche aux besoins spécifiques d’un client ?
    Quelle est votre expérience des données de santé ?
    Que pensez-vous de la politique familiale européenne ?
    ¿Cómo adapta su enfoque a las necesidades específicas de un cliente?
    ¿Qué experiencia tiene en el sector de la salud?
    Come adatta il suo approccio alle esigenze specifiche di un cliente?
    Quale esperienza ha con i dati sanitari?
    Hoe stem je je aanpak af op de specifieke behoeften van een klant?
    Welke ervaring heb je in de zorgsector?`);
  assert.deepEqual(
    wrong(open, (q) => kept(q, { kind: 'textarea' })),
    [],
  );
});

/* ------------------------------------------------------------- the offers */

/** What the rules do with a lone box when consents are on: 'fill' ticks it. */
function acts(question, { required = false, options } = {}) {
  const p = F.createProfile('Test');
  const kind = options ? 'radio' : 'checkbox';
  const d = desc(question, { kind, options: opts(...(options || [question])), required });
  const [r] = M.plan([d], p).results;
  return r && r.type ? D.field(d, r, p, { jobContext: true }, { ctx: { consents: true } }).action : 'none';
}

test('a box that joins the privacy notice to an offer is an offer: never ticked, never sent', () => {
  const boxes = list(`
    I accept the privacy policy and would like to receive news
    I agree to the terms and to receive occasional emails from Acme
    I consent to receiving autodialled calls
    By providing my number I agree to receive recurring messages
    I have read the privacy notice and agree to be contacted about future roles
    Save my profile for 24 months
    Make my profile visible to recruiters
    Opt me in
    Share my results with other firms
    Add my details to your database
    Email me about new jobs
    Use my application to train your AI models
    Ich akzeptiere die Datenschutzerklärung und möchte Karriere-News erhalten
    Ich bin mit der Datenschutzerklärung und der Aufnahme in den Bewerberpool einverstanden
    Meine Unterlagen dürfen an verbundene Unternehmen weitergegeben werden
    J’accepte la politique de confidentialité et souhaite recevoir des actualités
    J’accepte le traitement de mes données à des fins de prospection
    Gardez mon CV pour vos prochaines offres
    He leído la política de privacidad y acepto recibir publicidad
    Acepto el tratamiento de mis datos con fines comerciales
    Quiero formar parte de su bolsa de empleo
    Ho letto l’informativa e desidero ricevere novità
    Autorizzo la cessione dei miei dati a terzi
    Ik ga akkoord met de privacyverklaring en wil graag nieuws ontvangen
    Bewaar mijn cv voor toekomstige vacatures
    Jag vill få nyhetsbrevet`);
  const ON = { consent: true };
  assert.deepEqual(
    wrong(boxes, (q) =>
      [acts(q), acts(q, { required: true })].includes('fill')
        ? 'ticked'
        : kept(q, { kind: 'checkbox' }, ON) !== 'optin' && 'sent',
    ),
    [],
  );
  const asked = list(`
    Can we hold on to your details?
    May our partners get in touch with you?
    Would you like to join our talent community?
    Dürfen wir Ihre Daten an unsere Partner geben?
    Dürfen wir Sie in unsere Datenbank aufnehmen?
    Pouvons-nous conserver votre candidature ?
    Souhaitez-vous rejoindre notre vivier ?
    ¿Desea unirse a nuestra comunidad?
    ¿Podemos compartir su perfil con otras empresas?
    Possiamo conservare il suo profilo?
    Vuole entrare nella nostra community?
    Mogen we je gegevens delen met partners?
    Må vi gemme dit CV?`);
  assert.deepEqual(
    wrong(asked, (q) => kept(q, { kind: 'radio', options: ['Yes', 'No'] }, ON) !== 'optin'),
    [],
  );
});

test('yes or no about what you did, have or can do is no offer, whatever words it shares with one', () => {
  const asked = list(`
    Can we contact you by phone to arrange an interview?
    Are you currently employed in a relevant job?
    Have you applied for similar jobs?
    Do you keep up to date with financial news?
    Do you have other offers?
    Haben Sie Erfahrung in der Werbung?
    Haben Sie weitere Angebote?
    Haben Sie bereits eine ähnliche Position ausgeübt?
    Können wir Sie für ein Vorstellungsgespräch anrufen?
    Sind Sie mit Schichtarbeit einverstanden?
    Avez-vous déjà occupé un poste similaire ?
    Avez-vous d’autres candidatures en cours ?
    Avez-vous de l’expérience en publicité ?
    Acceptez-vous un contrat de six mois ?
    ¿Tiene experiencia en puestos similares?
    ¿Tiene otras ofertas?
    ¿Acepta trabajar en turnos de noche?
    Ha altre offerte in corso?
    Ha già ricoperto ruoli simili?
    Accetta di lavorare su turni?
    Heb je ervaring in een vergelijkbare functie?
    Heb je andere aanbiedingen?
    Ga je akkoord met een stage van zes maanden?
    Har du erfarenhet av liknande roller?`);
  assert.deepEqual(
    wrong(asked, (q) => kept(q, { kind: 'radio', options: ['Yes', 'No'] })),
    [],
  );
  const boxes = list(`
    Willing to do night shifts
    Available 5 days per week
    Comfortable to do overtime
    Full driving licence and own car
    Führerschein der Klasse B vorhanden
    Verfügbar ab sofort oder nach Absprache
    Disponible pour un stage de six mois
    Permis B et véhicule personnel
    Disponible para viajar
    Disponibilità a lavorare nel fine settimana
    Patente B e automunito
    Beschikbaar voor 40 uur per week
    In bezit van rijbewijs B`);
  assert.deepEqual(
    wrong(boxes, (q) => kept(q, { kind: 'checkbox' })),
    [],
  );
});

test('a consent to use health or religious data is yours to give; the routine ones are ticked as before', () => {
  const special = list(`
    I consent to the processing of my health data
    I consent to the processing of my sensitive personal data (religion, health)
    Ich willige in die Verarbeitung meiner besonderen Kategorien personenbezogener Daten (Religion, Gesundheit) ein
    Je consens au traitement de mes données de santé
    Doy mi consentimiento para el tratamiento de mis datos de salud
    Autorizzo il trattamento dei miei dati sensibili (salute, religione)
    Ik geef toestemming voor het verwerken van mijn medische gegevens`);
  assert.deepEqual(
    wrong(special, (q) => acts(q) === 'fill'),
    [],
  );
  // Nor is it the AI's to give, consents switched on or not, unless the form won't take the application without it.
  const box = (q, required) => ({ kind: 'checkbox', options: opts(q), required });
  assert.deepEqual(
    wrong(special, (q) => !kept(q, box(q, false), ALL)),
    [],
  );
  const needed = list(`
    I consent to the processing of my personal data, including special category data, for recruitment purposes
    Ich willige in die Verarbeitung meiner Gesundheitsdaten für meine Bewerbung ein
    Je consens au traitement de mes données, y compris mes données de santé, dans le cadre de ma candidature
    Ik geef toestemming voor het verwerken van mijn medische gegevens voor mijn sollicitatie`);
  assert.deepEqual(
    wrong(needed, (q) => kept(q, box(q, true), ALL) || (kept(q, box(q, true)) !== 'consent' && 'goes unasked')),
    [],
  );
  const other = list(`
    Souhlasím se zpracováním svých osobních údajů
    I confirm the information I have provided is accurate
    J’accepte la politique de confidentialité`);
  assert.deepEqual(
    wrong(other, (q) => kept(q, box(q, true), ALL)),
    [],
  );
  const routine = list(`
    I have read the privacy policy of Acme Ltd and accept it
    Ich habe die Hinweise zum Datenschutz der Acme GmbH gelesen und zur Kenntnis genommen
    Ich willige ein, dass die Muster AG meine personenbezogenen Daten zum Zweck der Bewerbung verarbeitet
    J’ai pris connaissance de la politique de protection des données de Acme
    J’accepte que Acme traite mes données personnelles dans le cadre de ma candidature
    He leído y acepto la política de privacidad de Acme
    Autorizo a Acme a tratar mis datos personales para gestionar mi candidatura
    Autorizzo il trattamento dei dati personali contenuti nel mio CV ai sensi del Regolamento UE 2016/679
    Ik geef Acme B.V. toestemming om mijn gegevens te verwerken voor deze sollicitatie`);
  assert.deepEqual(
    wrong(routine, (q) => acts(q, { required: true }) !== 'fill'),
    [],
  );
});

/* --------------------------------------------------- the box that asks for more */

test('after a private question, a box that only asks for more is as private; any other goes', () => {
  const after = (question, before, extra) => kept(question, { kind: 'textarea', follows: before, ...extra });
  const convicted = { question: 'Do you have any unspent convictions?', answered: true };
  const disabled = { question: 'Do you have a disability?', answered: true };
  const more = list(`
    What happened?
    When was this?
    Date and nature
    Use this space to tell us the circumstances
    Nature of condition
    How does this affect you day to day?
    How can we help?
    Why?
    If so, which?
    Art der Einschränkung
    Wann war das?
    Quelle est la nature de ce handicap ?
    ¿Cuándo y por qué?
    Quando e perché?
    Waarvoor?`);
  for (const before of [convicted, disabled])
    assert.deepEqual(
      wrong(more, (q) => !after(q, before)),
      [],
    );
  assert.equal(
    after('Prefer to self-describe', { question: 'What is your sexual orientation?', answered: true }),
    'eeo',
  );
  // The same words after an ordinary question, and a question of its own after a private one.
  const desk = { question: 'Which desk interests you most?', answer: 'Rates' };
  assert.deepEqual(
    wrong(['Why?', 'What happened?', 'When was this?'], (q) => after(q, desk)),
    [],
  );
  assert.deepEqual(
    wrong(
      list(`
        Why us?
        Why do you want to work here?
        What are you best at?
        How did you find us?
        Is there anything else we should know?
        What do you do in your spare time?`),
      (q) => after(q, disabled),
    ),
    [],
  );
});

test('the answer before goes along only where a rule knows the question, it is JobToFill’s, or it is a choice about the job', () => {
  const p = F.createProfile('Test');
  const answer = (question, value, next = 'Please explain', by = 'you') => {
    const rows = [desc(question), desc(next, { kind: 'textarea' })];
    const { results } = M.plan(rows, p);
    const at = (j) => rows[j] && { desc: rows[j], r: results[j], value: j ? '' : value, by: j ? '' : by };
    return D.questionBefore(at, 1, null).answer;
  };
  assert.deepEqual(
    wrong(
      list(`
        Is there anything that may stop you from travelling to our offices?
        What was the reason for the gap in your work history?
        Why did you leave your last role?
        Would your circumstances affect your start at this office?`),
      (q) => answer(q, 'ZED'),
    ),
    [],
  );
  for (const [question, value, next] of [
    ['Which desk interests you most?', 'Rates', 'Why?'],
    ['Preferred office', 'Leeds', 'Why this office?'],
    ['Which programming language do you prefer?', 'OCaml', 'Why?'],
    ['Have you used kdb+?', 'Yes, for a year', 'If yes, please give details'],
    ['Welcher Standort interessiert Sie am meisten?', 'Berlin office', 'Why?'],
  ])
    if (/office|desk|language|kdb/i.test(question)) assert.equal(answer(question, value, next), value, question);
  assert.equal(answer('What do you find most fun?', 'Chess', 'Why?', 'ai'), 'Chess');
});

/* ------------------------------------------------- saved answers and learning */

test('idLike: written with dots, brackets or words it is still one; pay, a score and a phone number are not', () => {
  const ids = list(`
    GB29 NWBK 6016 1331 9268 19
    123.456.789-09
    12.345.678-9
    12.345.678-Z
    No. 912345678
    912345678 (UK)
    943 476 5919
    10.12.90
    10 de diciembre de 1990
    10. Dezember des Jahres 1990
    le 10 décembre de l’an 1990
    10 dicembre del 1990
    10 december ’90
    sort code 12-34-56, account 55779911`);
  assert.deepEqual(
    wrong(ids, (v) => !S.idLike(v.replace(/’/g, "'"))),
    [],
  );
  for (const [question, value] of [
    ['Expected salary (GBP)', '120000'],
    ['Salary range', '45000-50000'],
    ['Desired compensation', '100000 - 150000'],
    ['Phone', '07700 900123'],
    ['TMUA / SAT score', '1520/1600'],
    ['Admissions test mark', '720/800'],
    ['Dates of my last internship', '01/06/2027 - 31/08/2027'],
    ['Date you passed your driving test', '12 May 2012'],
    ['Course code', 'G1034567'],
    ['Largest budget managed', '3 000 000'],
    ['', '45000-50000'],
    ['', '1520/1600'],
    ['', '3 000 000'],
    ['', '1234.50'],
    ['', '12.06.27'],
    ['', 'I led 12 people and 300 customers'],
  ])
    assert.equal(S.idLike(value, question), false, `${question}: ${value}`);
  assert.ok(S.idLike('10/12/1990', 'Date of birth, first'), 'a birth is one whatever else is said');
});

test('sameTopic: a saved answer is for a question about the same thing', () => {
  for (const [a, b] of [
    ['T-shirt size', 'What size top do you take?'],
    ['Dietary requirements', 'Which meal would you like?'],
    ['Favourite code editor', 'Which IDE do you use?'],
    ['Hobbies', 'What do you do at weekends?'],
    ['How will you travel to the venue?', 'Will you need parking?'],
    ['Größe', 'Welche Größe trägst du?'],
  ])
    assert.ok(S.sameTopic(a, b), `${a} | ${b}`);
  for (const [a, b] of [
    ['PIN code', 'What is your team code?'],
    ['Are you in a union?', 'Are you in a team?'],
    ['Haben Sie Schulden?', 'Haben Sie Hobbys?'],
    ['Quel est votre groupe sanguin ?', 'Quel est votre film préféré ?'],
    ['¿Tiene deudas?', '¿Tiene alguna pregunta?'],
    ['What is your blood type?', 'What type of ticket would you like?'],
  ])
    assert.ok(!S.sameTopic(a, b), `${a} | ${b}`);
});

test('ofYourLife: a yes or no no list knows that names nothing of the job; the AI’s answer needs your own words', async () => {
  const life = list(`
    Do you sleep well?
    Have you been a victim of domestic abuse?
    Do you celebrate Christmas?
    Do you gamble?
    Glauben Sie an Gott?
    Haben Sie Schlafprobleme?
    Croyez-vous en Dieu ?
    ¿Cree en Dios?
    Gelooft u in God?`);
  assert.deepEqual(
    wrong(life, (q) => !S.ofYourLife({ question: q }) && !kept(q)),
    [],
  );
  const job = list(`
    Do you have a driving licence?
    Do you know anyone at First Analysis?
    Do you use AI?
    Have you ever used Sentry before?
    Do you own your own business?
    Are you open to considering other locations?
    Do you play competitive chess, poker, or computer games?
    Can you commit to a 6 or 12-month internship within your course?
    Do you have reliable transportation for client visits?
    What gets you up in the morning?
    Haben Sie Erfahrung mit SAP?
    Können Sie im September beginnen, oder brauchen Sie mehr Wochen?
    Avez-vous le permis B ?
    Parlez-vous anglais ?
    ¿Está dispuesto a viajar?
    ¿Habla inglés?
    È disponibile a lavorare su turni?
    Heb je ervaring met Python?`);
  assert.deepEqual(
    wrong(job, (q) => S.ofYourLife({ question: q })),
    [],
  );
  // One the rules know is theirs.
  assert.ok(!S.ofYourLife({ question: 'Do you smoke indoors?', type: 'job.other' }));

  const cv = 'Ada Lovelace. I sleep well on trains and read Dickens. Built a reconciliation tool in Python for a bank.';
  const says = async (question, evidence, allow) => {
    const json = { answers: [{ id: 'q1', evidence, posting: [], answer: 'Yes', basis: 'material', skip: null }] };
    const input = { profile: F.createProfile('Test'), kit: {}, cvText: cv, job: {}, today: Date.now(), allow };
    const item = { id: 'a', question, kind: 'select', options: ['Yes', 'No'] };
    return (await A.answer(async () => ({ json }), input, [item])).answers.map((a) => a.value);
  };
  assert.deepEqual(await says('Do you sleep well?', []), []);
  assert.deepEqual(await says('Do you sleep well?', ['I never sleep']), []);
  assert.deepEqual(await says('Do you sleep well?', ['I sleep well on trains']), ['Yes']);
  assert.deepEqual(await says('Do you have a driving licence?', []), ['Yes']);
  assert.deepEqual(await says('Do you sleep well?', [], ALL), ['Yes']);
});

test('asksYesNo: a yes or no about you that no rule knows is not to be saved unasked', () => {
  for (const q of ['Do you have a police record?', 'Haben Sie Schulden?', '¿Ha estado en prisión?', 'Ben je zwanger?'])
    assert.ok(S.asksYesNo(q), q);
  for (const q of ['Favourite code editor', 'What size do you take?', 'Which desk interests you most?'])
    assert.ok(!S.asksYesNo(q), q);
});

/* ------------------------------------------------------------ a CV's lines */

test('withoutDetails: every way a CV puts a personal detail goes, and nothing of the line stays', () => {
  const CV = (line) => `Ada Lovelace\n${line}\nUniversity of Leeds, BSc Mathematics`;
  const lines = list(`
    Geburtsdatum/-ort: 10.12.1990 in Berlin
    Geburtsdatum und -ort: 10.12.1990, Berlin
    geb. am 10.12.1990 in München
    geb. 10.12.1990
    *10.12.1990 in Köln
    Geb.-Datum: 10.12.1990
    Familienstand: ledig, keine Kinder
    Ledig, ortsunabhängig, Führerschein Klasse B
    Staatsangehörigkeit: deutsch
    Date of Birth (DD/MM/YYYY): 10/12/1990
    Date of birth / age: 10/12/1990 (36)
    Date & place of birth: 10/12/1990, Lagos
    Birthdate: 10-Dec-1990
    Birth: 10 December 1990, Lagos
    Born 10 December 1990
    Born in Lagos, Nigeria on 10 December 1990
    (b. 10 December 1990)
    b. 1990, London
    D.O.B. 10/12/1990
    DOB- 10/12/1990
    DOB : 10/12/1990
    DoB. 10th December 1990
    36 years old
    Age: 36
    Aged 36
    24 ans, célibataire, permis B
    Célibataire, sans enfant
    Né le 10/12/1990 à Lyon
    Née le 10 décembre 1990 (36 ans)
    Né(e) le : 10/12/1990
    Date et lieu de naissance : 10/12/1990 à Lyon
    Nationalité française
    De nationalité française
    Situation : célibataire
    Situation familiale : marié, 2 enfants
    N° sécu : 1 90 12 75 123 456 78
    Numéro de sécurité sociale : 1 90 12 75 123 456 78
    D.N.I.: 12345678Z
    DNI 12345678Z
    NIE X1234567L
    DNI/NIE: X1234567L
    Fecha y lugar de nacimiento: 10/12/1990, Madrid
    Nacido el 10 de diciembre de 1990 en Madrid
    Nacida en Sevilla el 10/12/1990
    Estado civil: soltera
    Nacionalidad española
    Nato a Roma il 10/12/1990
    Nato a Reggio Emilia il 10/12/1990
    Nata il 10/12/1990 a Milano
    Data e luogo di nascita: 10/12/1990, Milano
    C.F.: RSSMRA85T10A562S
    CF RSSMRA85T10A562S
    Codice Fiscale RSSMRA85T10A562S
    Stato civile: nubile
    Geboren op 10-12-1990 te Utrecht
    Geb. datum: 10-12-1990
    Burgerlijke staat: ongehuwd
    Nationaliteit: Nederlandse
    Data urodzenia: 10.12.1990 r.
    Stan cywilny: panna
    Födelsedatum: 1990-12-10
    Född 1990-12-10
    Født 10.12.1990
    Personnummer 19901210-1234
    Doğum tarihi: 10.12.1990
    Nationality / Visa: Ruritanian / none needed
    Nationality/Right to work: Ruritanian
    Nationality and visa status: Ruritanian
    Nationalities: British, Ruritanian
    Nationality: British and Ruritanian (dual)
    Dual British/Irish citizen
    British citizen
    Citizen of Ruritania
    Citizenship status: Ruritanian
    Passport Number N1234567
    Passport No N1234567
    Passport: N1234567
    Passport (Indian): N1234567
    Indian passport holder (N1234567)
    Passport number (UK) 912345678
    PAN: ABCPE1234F
    PAN No. ABCPE1234F
    Aadhaar: 1234 5678 9012
    BRP: ZX1234567
    BRP ZX1234567
    Share code: W12 345 678
    Student ID: 20231234
    Student ID 20231234
    Student no. S1234567
    Student number S1234567
    Matriculation number: 2012345
    Matric No: U2012345A
    Registration number: 12345678
    Roll No: 2019CS1045
    ID: 20231234
    ID Number X1234567
    ID card: X1234567
    NRIC: S1234567D
    HKID: A123456(7)
    UCAS ID: 1234567890
    Personal ID (UCAS) 1234567890
    ULN: 1234567890
    NHS number: 943 476 5919
    Driving licence: MORGA657054SM9IJ
    Driver’s license no. D1234567
    National Insurance: qq123456c
    NI Number qq 12 34 56 c
    SSN: 123 45 6789
    Tax file number: 123 456 782
    Marital status single
    Marital Status : Unmarried
    Marital: single
    Status: Married, two children
    Family status: married
    Married with two children
    Relationship status: engaged
    Civil partnership
    Religion: Hindu
    Faith: Muslim
    Religious affiliation: Quaker
    Caste: OBC
    Race: Black African
    Ethnicity (optional): Black African
    Gender: Female
    Gender F
    Sex/Gender: Female
    Pronouns: she/they
    Pronouns (she/they)
    Ada Lovelace (she/her)
    Disability: dyslexia
    Disabilities: dyslexia
    Registered disabled
    Health: Type 1 diabetes, controlled
    Sexual orientation: bisexual
    Father’s name: Lord Byron
    Place of birth: Lagos
    Birthplace: Lagos
    Hometown: Lagos
    Bank details: Barclays 12-34-56 55779911
    Account no. 55779911 Sort code 12-34-56
    IBAN GB29 NWBK 6016 1331 9268 19
    Bank: Barclays, 12-34-56, 55779911
    Bankverbindung: DE89 3704 0044 0532 0130 00
    Konto: 12345678
    Kontonr. 12345678
    RIB: FR76 3000 6000 0112 3456 7890 189
    Password: hunter22
    Login: ada / hunter22
    Portal password is hunter22
    Date of birth 4th May 2005
    born: 4/5/05
    Birthplace – Leeds
    Marital status – divorced
    Passport no: 912345678 (expires 2030)
    Geburtsort: Köln
    Konfession: evangelisch
    Personalausweis: L01X00T47
    Lieu de naissance : Lyon
    Situation matrimoniale : pacsée
    Lugar de nacimiento: Sevilla
    Nacionalidad: italiana
    Luogo di nascita: Bari
    Cittadinanza: italiana
    Geboorteplaats: Utrecht
    Burgerservicenummer: 123456782
    Rekeningnummer: NL91 ABNA 0417 1643 00`);
  assert.deepEqual(
    wrong(lines, (line) => {
      const out = S.withoutDetails(CV(line)).split('\n').slice(1, -1).join(' ').trim();
      // (Whose name a pronoun stands beside, and what isn't a detail of the same line, may stay.)
      return (
        /\d{4}|\b(british|irish|fran|espa|ruritan|married|single|ledig|muslim|hindu|quaker|dyslexia|diabetes|bisexual|female|lagos|hunter)/i.test(
          out,
        ) && out
      );
    }),
    [],
  );
});

test('withoutDetails: an achievement that opens with a private word stays whole', () => {
  const lines = list(`
    Save the Children – Fundraising Lead, raised £12,000
    Volunteer, Save the Children: ran a team of 12 fundraisers
    Taught children: 30 pupils aged 8 to 11 every week
    Worked with children – planned maths clubs for 30 pupils
    Number of children: 30 per class
    Disability – support worker at Mencap, 2 years
    Disability: led the access campaign at the union
    Dissertation on gender: a quantitative study of the pay gap
    Gender – President, Women in Economics Society
    Religion: A-level, grade A*
    A-levels: Maths (A*), Religion: Philosophy and Ethics (A)
    Digital Passport – travel app in React with 3,000 users
    Project Passport: a travel app with 3,000 users
    Password – command-line manager written in Rust
    Password: a command-line manager written in Rust
    Citizenship: taught Year 9 classes for a term
    Citizenship – Duke of Edinburgh Gold volunteer
    Nationality – research into the 1981 Act
    BIC – Business Innovation Centre intern, built a CRM
    Age UK – volunteer, visited 6 residents a week
    Age: Old World Card Game – sold 200 copies
    Coming of Age – short film, 12,000 views
    Golden Age: history podcast with 4,000 listeners
    Alter: a game made in Unity, 2nd at GameJam
    Bank account – churn model for a retail bank, AUC 0.87
    Bank Account: OOP project in Java with 100 unit tests
    Sex: education workshops for 200 pupils
    IBAN: validator library with 1,000 downloads
    Visa – Software Engineering Intern, Summer 2026
    Visa Number Plate Recogniser
    Student number one in class of 400
    Student No. 1 in national olympiad
    ID number recognition with OCR
    Pronouns – linguistics dissertation, 72%
    Marital Status – sociology essay prize
    Born: a start-up for new parents, 500 sign-ups
    UTR: genomics project on 5’ untranslated regions
    NIE: research assistant, Singapore
    DNI: signal processing library
    NIF: file parser in C++
    Eta: ETA predictor for buses, RMSE 40 s
    Card number – digit recogniser, 99.1% accuracy
    Ethnicity and pay: dissertation, 74%
    Swift Code: iOS app with 2,000 users
    Swift code – style linter with 300 stars
    Children – 3 years as a Scout leader
    Passport Office – policy intern, cut a backlog by 40%
    Married data from two systems into one ledger
    Single sign-on: rolled out to 3,000 staff
    Health: built a triage app for 20 clinics
    Race strategy simulator in Python, 2nd of 40 teams
    Sex discrimination law essay, 74%
    Faith schools: a study of 40 admissions policies
    Bank of England – Summer Intern, 2026
    Citizenship tutor, 2024 - 2025
    Religion correspondent, student newspaper
    Personal details page redesign: 20% fewer drop-offs
    Kinder: Betreuung von 30 Schülern pro Woche
    Nationalité : exposé sur le droit du sol, 16/20
    Religión: profesora voluntaria de 25 alumnos
    Bambini: animatrice per 40 bambini
    Kinderen: bijles aan 12 leerlingen
    Languages: English, Italian, French
    Interests: Christian Union treasurer, football
    Right to work: British citizen since 2010`);
  assert.deepEqual(
    wrong(lines, (line) => {
      const cv = `Ada Lovelace\n${line}\nUniversity of Leeds, BSc Mathematics`;
      return S.withoutDetails(cv) !== cv && S.withoutDetails(cv);
    }),
    [],
  );
});
