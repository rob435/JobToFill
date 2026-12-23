/*
 * JobToFill — takes a person's details out of text, for the page snapshots a bug report carries
 * (content/snapshot.js, and the background's last pass over the saved file). Built from the profile: names,
 * email, phone, address, postcode, date of birth, ID numbers, links, document file names, employers and longer written
 * answers, each replaced by a placeholder ("[first name]", "[email]"). Matching ignores case, accents, spacing
 * and the punctuation pages put into phone numbers ("+1 (415) 555-0100"); when in doubt it redacts, so a first
 * name that is also a word ("Will") goes wherever the word is. City, country, school and degree names stay: they
 * are the option lists a form is made of.
 *
 * It also says which answers are private (privateAs()), the one rule for a snapshot, a page map and the panel beside
 * the page: by what the rules know a question as, and for one they don't know, by the kinds the AI is never sent.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  // Where a word-like detail (a name, a handle) starts and ends. In text a name is a whole word ("Ada", never the
  // "ada" in "Canada"); in class names, ids and CSS a whole token, so the name Max leaves "max-width" alone.
  const EDGES = {
    text: ['(?<![\\p{L}\\p{N}])', '(?![\\p{L}\\p{N}])'],
    ident: ['(?<![\\p{L}\\p{N}_-])', '(?![\\p{L}\\p{N}_-])'],
  };
  const BEFORE = EDGES.text[0];
  const AFTER = EDGES.text[1];
  // Parts of a name too common to blank out on their own ("van der Berg": only "Berg").
  // prettier-ignore
  const PARTICLES = new Set([
    'van', 'von', 'der', 'den', 'del', 'della', 'des', 'dos', 'das', 'bin', 'ibn', 'ter', 'ten', 'mac', 'san',
  ]);
  // A written answer is found sentence by sentence (a review page shows it split into paragraphs).
  const MIN_SENTENCE = 25;
  const MAX_SENTENCES = 200;
  const LABELS = {
    resume: '[resume file]',
    coverLetter: '[cover letter file]',
    transcript: '[transcript file]',
  };

  const clean = (s) =>
    String(s == null ? '' : s)
      .replace(/\s+/g, ' ')
      .trim();
  const escapeChar = (c) => (/[.*+?^${}()|[\]\\/]/.test(c) ? '\\' + c : c);
  const exact = (s) => Array.from(String(s), escapeChar).join('');

  /* ---------------------------------------------------- which answers are private */

  // Answers that say who you are, how your health is or what the law holds of you, by the rules' own types.
  const PRIVATE_TYPE =
    /^(eeo\.|pronouns$|name\.prefix$|dob$|age$|job\.adjustments$|compliance\.(?!previously|declarations)|referee$)/;
  // The same by its words, for a question no rule knows (answers.category()).
  const PRIVATE_KIND = new Set(['identity', 'eeo', 'legal', 'health']);
  // What no kind of question covers yet: a code or a key that opens something ("Enter the token from your authenticator
  // app", "API secret", "SWIFT")…
  const CODE = new RegExp(
    [
      '\\b(pin( (code|number))?|otp|passcode|2 ?fa|mfa|csc|cvv|cvc|iban|sort code|routing number)\\b',
      '\\bone time (pass ?)?(code|word|token|pin)\\b',
      '\\b(verification|confirmation|authenticat\\w+|authori[sz]ation|log ?in|sign ?in|access|security|secret|two factor|activation|sms) (code|token|key|pin|question|answer|word)\\b',
      '\\b(api|private|client|secret|access) (key|token|secret)\\b|\\b(secret|memorable|safe) (word|phrase|answer)\\b',
      '\\b(code|token) (we |you |that |which |was |were )*(just )?(sent|emailed|texted|received)\\b|\\b(token|code) (from|in|on|shown (in|by)) (your|the|an?) (\\w+ )?(authenticator|app|phone|device|e ?mail|text|sms)\\b',
      '^((please|enter|type|your|the|a) )*(token|secret|swift( bic)?|bic( swift)?)( (here|below|code|number))*$|\\bswift (code|bic)\\b|\\bbic swift\\b',
    ].join('|'),
  );
  // …numbers known by their initials (a tax number, a National Insurance number), the driving licence that says who you
  // are, not that you may drive, and when the card or passport you hold runs out.
  const NUMBER = new RegExp(
    [
      '^((your|the|us|uk) )*((ni|nat(ional)? ins(urance)?|tin|ein)( (number|no|nr))*|nino)( (if|where) applicable)?$|\\b(your|tax id|us) tin\\b',
      '^(your )?driv(er|ers|er s|ing) licen[cs]e( (number|no|details?|state|and|id|country|class))*$|\\bdriv(er|ers|er s|ing) licen[cs]e (number|no|details?)\\b',
      '\\b(passport|visa|licen[cs]e|permit|brp|(identity|id|residence) (card|document))s?\\b.{0,60}\\bexpir\\w+|\\bexpir\\w+ (date )?of (your |the )?(passport|visa|licen[cs]e|permit|brp|id)\\b',
    ].join('|'),
  );
  const RUNS_OUT =
    /^((expiry|expiration|issue)( date)?|(date of )?(expiry|expiration|issue)|valid (until|from)|expires( on)?)$/;
  // A box for more on the answer before it: "If yes, please specify", "Please give details", "Nature of condition", "Other
  // (please state)", "Falls ja, bitte näher erläutern", never a question of its own ("Describe a project you led").
  const MORE =
    '(give|provide|add|share|enter|state|specify|describe|explain|elaborate|expand|clarify|detail|list|outline)';
  const FOLLOW_UP = new RegExp(
    [
      '^(yes )?(if|where|when) (yes|no|so|not|other|applicable|relevant|any|you (have )?(answered|selected|said|ticked|chose|chosen|prefer|feel|are|do|would|wish|use))\\b',
      `^(yes )?(please )?${MORE}( (us|me|it|this|that|these|them|below|here|further|briefly|why|which|what|how|more|any|the|full|further|brief|additional|some|on|about|your|answer|above|in|box|space|provided|including|dates?|outcomes?|and|a|bit|little|details?|information|response|reason|reasons|nature|max|characters|words|\\d+))*$`,
      '\\b(please|to) (specify|state|self describe|explain|elaborate|describe|clarify|detail)( (here|below|it|this|why|which|your own|more|further))*$',
      '^(any )?other\\b.{0,60}\\b(specify|state|describe|details?|name|enter)\\b|^other$|\\bself describe\\b|\\b(own|another|different) (term|words?|description)\\b',
      '^((further|more|additional|any|full|other|brief|relevant) )*(details?|information|explanation|comments?|notes?|description|specification)( (of|about|on|for) (your|the|this|that|any) .{0,60}|\\d+| max.*)?$',
      '^((date|dates|nature|type|kind|cause|extent|severity|degree)( and | or )?)+ of\\b',
      '^which( (one|ones|one s|of (these|them|the above)))?$|^what (is|are|was|were) (it|they|that|this)\\b|^what (kind|type|sort|would help|do you need|helps)\\b',
      '\\b(a )?(little|bit|few) more( (detail|information|about))?\\b|\\btell us (a )?(little |bit )?(more|about (it|this|that))\\b|\\b(answer|answered|selected|response|question|ticked) (is |was |to the )?(yes|above|previous|before)\\b|\\b(above|previous) (question|answer|selection)\\b',
      // The same in other languages.
      '^(falls|wenn|sofern) (ja|zutreffend|andere\\w*|sie)\\b|^(bitte )?(naher |genauer |kurz |hier )*(erlauter\\w*|ausfuhren|fuhren sie|angeben|beschreib\\w*|spezifizier\\w*|benennen|begrund\\w*|geben sie .{0,30}an)\\b|^(naheres|nahere\\w* (angaben|erlauterung\\w*)|sonstige\\w*|andere\\w*|welche\\w*)$',
      '^si (oui|autre|applicable|c est le cas|vous avez)\\b|^(veuillez |merci de |pouvez vous )?(nous )?(precis\\w*|detaill\\w*|expliqu\\w*|indiqu\\w*|decri\\w*)\\b|^(autres?|laquelle|lequel|lesquel\\w*)$',
      '^(si es asi|en caso (afirmativo|de|que)|en su caso|de ser asi|si (la|su) respuesta|si respondio|en caso positivo)\\b|^(por favor )?(especifi\\w*|expli\\w*|detall\\w*|indique (cual|el|la)|describa)\\b|^(otr[oa]s?|cual(es)?)$',
      '^(se si|in caso (affermativo|di)|se (la|hai|ha) risp\\w*)\\b|^(si prega di |per favore )?(specific\\w*|precis\\w*|spieg\\w*|dettagli\\w*|descriv\\w*|indicare quale)\\b|^(altr[oaie]|quale|quali)$',
      '^(zo|indien|als|wanneer) (ja|anders|u|je|van toepassing)\\b|^(licht (dit |het )?toe|toelichting|specificeer|geef (een )?toelichting|omschrijf|namelijk|anders|welke)\\b',
      '^(se sim|em caso (afirmativo|positivo)|caso (positivo|afirmativo|sim)|se (a|sua) resposta)\\b|^(por favor )?(detalh\\w*|descreva|informe qual)\\b|^(outr[oa]s?|qual|quais)$',
      '^(jesli|jezeli) (tak|inn\\w*)\\b|^(prosze )?(o )?(opis\\w*|poda[cj]\\w*|wyjasni\\w*|sprecyz\\w*|doprecyz\\w*|okresl\\w*)\\b|^inn[aey]$',
      '^(om|hvis) (ja|sa|du|annat|andet|annet)\\b|^(vanligen |venligst |vennligst )?(specific\\w*|spesifiser\\w*|uddyb\\w*|utdyp\\w*|beskriv\\w*|forklar\\w*|forklara\\w*|ange)\\b|^jos (kylla|vastasit|muu)\\b|^(tarkenna|tarkennus|kerro tarkemmin|lisatieto\\w*)\\b',
      '^pokud (ano|jste|jiny)\\b|^(prosim )?(upresn\\w*|specifik\\w*|popi[sš]\\w*)\\b|^(ha igen|amennyiben)\\b|^(daca da|va rugam sa specifi\\w*)\\b|^(evet ise|cevabiniz evet|varsa)\\b|\\b(aciklayiniz|aciklayin|belirtiniz|belirtin)$',
      '^(если (да|другое)|уточните|поясните|опишите|укажите какое)|^(如果?(是|有|选)|若(是|有)|请(具体)?(说明|注明|描述))|はいの場合|「はい」|詳細|具体的に|^(예|있음)인? 경우|자세히|^(اذا|إذا) (كان|كانت|نعم|اخترت|أجبت)|يرجى (التحديد|التوضيح|ذكر)',
    ].join('|'),
    'u',
  );
  // What a question after a private one is about when it is no more on that answer.
  const OWN_TOPIC =
    /\b(roles?|positions?|jobs?|work\w*|compan\w+|firms?|teams?|desks?|careers?|experience\w*|projects?|skills?|degree|universit\w+|schools?|college|courses?|modules?|grades?|salary|compensation|notice|start(ing)? date|availab\w+|cover letter|cv|resume|hear|heard|referr\w+|motivat\w*|interest\w*|locations?|offices?|cit(y|ies)|address|phone|mobile|e ?mail|names?|languages?|links?|linkedin|github|portfolio|website|hobb\w+|achiev\w+|proud|challenges?|strengths?|weakness\w*|sponsor\w*|programme|program|application|apply\w*|internship|placement|bewerb\w*|stelle|entreprise|poste|empresa|puesto|azienda|bedrijf|functie|vaga)\b/;
  const TEXT_BOX = /^(text|textarea|combobox)?$/;

  /**
   * Is the answer to a question private: 'secret' (a password, a card or bank detail, a code: never shown at all),
   * 'private' (shown and kept only as answered), or ''. The one rule for the panel, a snapshot and a page map. `ask`:
   * { type (the rules'), question, help, section, kind, options (their texts), follows (the question before, the same) };
   * `before`: what this says of the question it follows, which a box for more on that answer shares ("Do you have a
   * disability?", then "If yes, please specify").
   */
  function privateAs(ask, before = '') {
    const { type = '', question = '', help = '', section = '', kind = '', options = [], follows = null } = ask;
    const def = JTF.fields.DEFS[type];
    const guess = type ? { type } : null;
    const sort = JTF.answers.category({ question, help, section, kind, options, follows, guess });
    const said = JTF.util.normalize(question);
    if ((def && def.secret) || sort === 'secret' || CODE.test(said)) return 'secret';
    if (PRIVATE_TYPE.test(type || '') || PRIVATE_KIND.has(sort)) return 'private';
    if (NUMBER.test(said) && TEXT_BOX.test(kind)) return 'private';
    return before && (RUNS_OUT.test(said) || refersBack(question)) ? before : '';
  }

  /** Is a box only for more on the answer before it ("If yes, please specify", "Nature of condition")? */
  function refersBack(question) {
    const theirs = JTF.sensitive && JTF.sensitive.refersBack; // the AI's own list of the same (lib/sensitive.js)
    return FOLLOW_UP.test(JTF.util.normalize(question)) || (!!theirs && theirs(question));
  }

  /**
   * privateAs() for every field of a scan, in its order: their descriptors, and what the rules take each for. One that is
   * more on an answer goes by the field that asked for it; so does a box to write in that stands right after a private
   * question and that nothing here knows: what it asks may be put in words no list has.
   */
  function privateFields(descs, results) {
    const out = [];
    const asks = [];
    descs.forEach((desc, i) => {
      const s = desc.signals || {};
      const r = results[i];
      const type = (r && r.type) || '';
      const question = JTF.matcher.questionText(desc);
      const on = JTF.decide.conditionOn(r, i);
      const ask = {
        type,
        question,
        help: [s.describedby, s.preamble].filter(Boolean).join(' '),
        section: s.section || '',
        kind: desc.kind,
        options: (desc.options || []).slice(0, 24).map((o) => o.text),
        follows: asks[on] || null,
      };
      asks.push(ask);
      const said = JTF.util.normalize(question);
      const near = out[i - 1] === 'private' && /^text(area)?$/.test(desc.kind) && (!type || type === 'custom');
      out.push(privateAs(ask, out[on]) || (near && said && !OWN_TOPIC.test(said) ? 'private' : ''));
    });
    return out;
  }

  /* ------------------------------------------------------------------- patterns */

  /**
   * A pattern for `s` that also matches it as pages write it: any case (the regex flag), any run of spaces, curly
   * or no apostrophes (O'Brien, O’Brien), a hyphen as a space or nothing (Smith-Jones, Smith Jones), underscores
   * for spaces (Ada_Lovelace_CV.pdf), and letters with or without their accents (José, Jose).
   */
  function literal(s, space) {
    let out = '';
    for (const c of clean(s)) {
      if (/['’‘`´]/.test(c)) out += "['’‘`´]?";
      else if (/[-‐‑–—]/.test(c)) out += '[-‐‑–—\\s]?';
      else if (c === ' ') out += space || '[\\s_]+';
      else if (c === '_') out += '[_\\s]+';
      else {
        const base = c.normalize('NFD').replace(/\p{M}/gu, '');
        out += base && base !== c ? `(?:${escapeChar(c)}|${escapeChar(base)}\\p{M}*)` : escapeChar(c);
      }
    }
    return out;
  }

  /** A name and, when it has several parts, each distinctive part on its own ("Mary Ann", "Smith-Jones"). */
  function nameParts(value) {
    const v = clean(value);
    if (v.length < 2) return [];
    const words = v.split(/[\s\-‐‑–—]+/);
    const parts = words.filter((p) => p.length >= 3 && !PARTICLES.has(p.toLowerCase()));
    return words.length > 1 ? [v, ...parts] : [v];
  }

  /**
   * A phone number however the page writes it: its digits in order with spaces, dots, dashes, slashes or
   * brackets between them, with or without a country code ("+44", "0044", "1") and the trunk 0 ("(0)7700").
   */
  function phonePattern(phone, code) {
    const raw = String(phone || '');
    const digits = raw.replace(/\D/g, '');
    const cc = String(code || '').replace(/\D/g, '');
    const cores = new Set();
    const add = (d) => {
      const core = d.replace(/^0+/, '');
      if (core.length >= 6) cores.add(core);
    };
    add(digits);
    if (cc && digits.startsWith(cc)) add(digits.slice(cc.length));
    // "+44 7700 900123" kept with its country code but no separate code: the code is one to three digits.
    if (/^\s*(\+|00)/.test(raw)) for (let k = 1; k <= 3; k++) add(digits.replace(/^00/, '').slice(k));
    if (!cores.size) return null;
    const sep = '[\\s().\\-/\\u00a0]{0,3}';
    const body = [...cores]
      .sort((a, b) => b.length - a.length)
      .map((core) => core.split('').join(sep))
      .join('|');
    return `(?<!\\d)(?:(?:(?:\\+|00)${sep})?(?:\\d${sep}){1,3})?(?:\\(?0\\)?${sep})?\\(?(?:${body})(?!\\d)`;
  }

  // The languages forms come in: a page says a date back in its own ("31. August 1997", "31 août 1997", "31 sierpnia 1997").
  // prettier-ignore
  const LOCALES = [
    'en', 'de', 'fr', 'es', 'it', 'nl', 'pt', 'pl', 'sv', 'da', 'nb', 'fi', 'cs', 'sk', 'hu', 'ro', 'bg', 'hr', 'sr', 'sl',
    'et', 'lv', 'lt', 'el', 'tr', 'ru', 'uk', 'ca', 'cy', 'ga', 'ar', 'he', 'fa', 'hi', 'bn', 'ur', 'th', 'vi', 'id', 'ms',
  ];
  const months = []; // number -> its names
  /** What a month is called, in full and cut short, in each language and in the form a date has it ("marca", "9 mar."). */
  function monthNames(month) {
    if (months[month]) return months[month];
    const names = new Set(month === 9 ? ['sept'] : []);
    const day = new Date(Date.UTC(2001, month - 1, 9));
    for (const locale of LOCALES)
      for (const how of [{ month: 'long' }, { month: 'long', day: 'numeric' }, { month: 'short', day: 'numeric' }]) {
        const parts = new Intl.DateTimeFormat(locale, { ...how, timeZone: 'UTC' }).formatToParts(day);
        const name = clean((parts.find((x) => x.type === 'month') || {}).value).replace(/\.$/, '');
        if (/^\p{L}/u.test(name) && name.length > 1) names.add(name.toLowerCase());
      }
    months[month] = [...names].sort((x, y) => y.length - x.length);
    return months[month];
  }

  // A digit in the numerals other scripts write dates in ("٩ فبراير ١٩٩٨").
  const digit = (d) => `[${d}${[0x660, 0x6f0, 0x966].map((zero) => String.fromCodePoint(zero + Number(d))).join('')}]`;
  const digits = (n) => [...String(n)].map(digit).join('');

  /** A date in any way pages write it: numbers in any order (1990-12-10, 10/12/90, 19901210), or its month by name. */
  function dayPattern({ day, month, year }) {
    const sep = '[\\s/.\\-]{1,2}';
    const two = (n) => String(n).padStart(2, '0');
    const [D, M] = [day, month].map((n) => (n < 10 ? `${digit(0)}?` : '') + digits(n));
    // (A Thai page counts its years from another beginning.)
    const Y = `(?:${digits(year)}|${digits(year + 543)})`;
    const short = `(?:${Y}|['’]?${two(year % 100)})`;
    const name = `(?:${monthNames(month)
      .map((n) => literal(n))
      .join('|')})(?!\\p{L})\\.?`;
    const nth = '(?:st|nd|rd|th|er|º|ª|\\.)?';
    const of = '(?:[\\s\\-/.]|(?:of|de|del|di|den|the)(?=\\s))*';
    const forms = [
      `${Y}${sep}${M}${sep}${D}`,
      `${D}${sep}${M}${sep}${short}`,
      `${M}${sep}${D}${sep}${short}`,
      `${year}${two(month)}${two(day)}`,
      `${two(day)}${two(month)}${year}`,
      `${two(month)}${two(day)}${year}`,
      `${D}${nth}${of}${name}${of},?\\s*${short}`,
      `${name}\\s*${D}${nth},?\\s*${short}`,
      `${Y}\\.?\\s*${name}\\s*${D}\\.?`,
      `${Y}\\s*[年년]\\s*${M}\\s*[月월]\\s*${D}\\s*[日일]`,
    ];
    // (Never a run of a drawing's numbers: "13.797 9.69686 14.2 8.2998".)
    return `(?<![\\p{L}\\d])(?<!\\d[.,/-])(?:${forms.join('|')})(?!\\d|[.,/-]\\d)`;
  }

  /** The day a value says, as it may be meant: 5/6/1998 is two. */
  function daysIn(value) {
    const s = clean(value);
    const out = [];
    const add = (year, month, day) => {
      if (year > 1900 && year < 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31)
        out.push({ year, month, day });
    };
    let m = s.match(/^(\d{4})(?:[\s/.-]{1,2}|\s*[年년]\s*)(\d{1,2})(?:[\s/.-]{1,2}|\s*[月월]\s*)(\d{1,2})(?!\d)/);
    if (m) add(+m[1], +m[2], +m[3]);
    m = s.match(/^(\d{1,2})[\s/.-]{1,2}(\d{1,2})[\s/.-]{1,2}(\d{4})$/);
    if (m) for (const [a, b] of [[2, 1], [1, 2]]) if (m[1] !== m[2] || a > b) add(+m[3], +m[a], +m[b]); // prettier-ignore
    if (!out.length && /\p{L}/u.test(s) && s.length < 40 && /\b\d{4}\b/.test(s)) {
      const year = +s.match(/\b(\d{4})\b/)[1];
      const day = s.replace(/\b\d{4}\b/, ' ').match(/(?<!\d)\d{1,2}(?!\d)/);
      const said = JTF.util.normalize(s).split(' ');
      for (let n = 1; day && n <= 12; n++)
        if (monthNames(n).some((name) => said.includes(JTF.util.normalize(name)))) add(year, n, +day[0]);
    }
    return out;
  }

  /** daysIn(), as patterns; null for what is no date. */
  const datePattern = (value) => daysIn(value).map(dayPattern).join('|') || null;

  let anyDate = null;
  /** Any date with its month by name, whose ever it is: what a message may say of a box that was changed since. */
  const datesInWords = (s) => {
    if (!/\d/.test(s) || !/\p{L}{3}/u.test(s)) return s;
    const names = () => [...new Set(Array.from({ length: 12 }, (x, n) => monthNames(n + 1)).flat())];
    anyDate =
      anyDate ||
      new RegExp(
        `(?<![\\p{L}\\d])\\d{1,2}(?:st|nd|rd|th|er|º|\\.)?[\\s-](?:(?:of|de)\\s)?(?:${names()
          .map((n) => literal(n))
          .join('|')})\\.?,?[\\s-](?:de\\s)?\\d{4}(?!\\d)`,
        'giu',
      );
    return s.replace(anyDate, '[value]');
  };

  /** A link with or without its scheme and www., slashes plain or URL-encoded; and its handle (the last path part). */
  function linkPatterns(url) {
    const core = clean(url)
      .replace(/^[a-z][\w+.-]*:\/\//i, '')
      .replace(/^www\./i, '')
      .replace(/[/?#]+$/, '');
    if (core.length < 4) return null;
    const slash = '(?:/|%2F)';
    const pattern =
      `(?:https?(?::|%3A)${slash}{2})?(?:www\\.)?` +
      core
        .split('/')
        .map((p) => literal(p))
        .join(slash) +
      `${slash}?`;
    const path = core.split(/[?#]/)[0].split('/').filter(Boolean);
    const handle = path.length > 1 ? path[path.length - 1].replace(/^@/, '') : '';
    return { url: `${BEFORE}${pattern}(?![\\p{L}\\p{N}_-])`, handle: handle.length >= 3 ? handle : null };
  }

  /** "Analytical Engines Inc" and "Analytical Engines". */
  function employerNames(company) {
    const c = clean(company);
    if (c.length < 3) return [];
    const core = c.replace(
      /[\s,]+(inc|incorporated|ltd|limited|llc|llp|plc|gmbh|corp|corporation|co|company|sa|ag|bv|pty)\.?$/i,
      '',
    );
    return core !== c && core.length >= 4 ? [c, core] : [c];
  }

  /** The sentences of the longer things a person writes (summary, cover letter, answers), long ones first. */
  function sentences(texts) {
    const out = new Set();
    for (const t of texts)
      for (const s of String(t || '').split(/(?<=[.!?;])\s+|\s*\n\s*/))
        if (clean(s).length >= MIN_SENTENCE) out.add(clean(s));
    return [...out].sort((a, b) => b.length - a.length).slice(0, MAX_SENTENCES);
  }

  /** An ID number however it is parted ("QQ 12 34 56 C", "123.456.789-09"); null for what isn't shaped like one. */
  function idPattern(value) {
    const bare = String(value || '').replace(/[\s./-]+/g, '');
    if (!/^[a-z\d]{6,24}$/i.test(bare) || (bare.match(/\d/g) || []).length < 4) return null;
    return [...bare].join('[\\s./-]?');
  }

  /** The numbers among the saved answers that say who you are: what an ID question was answered with. */
  const savedIds = (profile) =>
    (profile.customAnswers || [])
      .filter((a) => a && JTF.answers && JTF.answers.category({ question: a.question }) === 'identity')
      .map((a) => idPattern(a.answer))
      .filter(Boolean);

  /** A number as a page may write it: "52,250", "52 250" or "52.25k" for 52250. */
  function sumPattern(text) {
    const bare = text.replace(/^[£$€¥\s]+|[\s£$€¥]+$/g, '').replace(/[,\s](?=\d{3}\b)/g, '');
    if (!/^\d{4,9}$/.test(bare)) return null;
    const sum = bare.replace(/\B(?=(\d{3})+$)/g, "[,.\\s'’]?");
    const inK = /00?$/.test(bare) ? `|${String(Number(bare) / 1000).replace('.', '[.,]')}\\s?k` : '';
    return `(?:${sum}${inK})`;
  }

  /** The parts of what was typed that a page says alone: a first name, the part of an address before its @. */
  function partsOf(text, type) {
    if (/^name\./.test(type)) return nameParts(text).slice(1);
    const local = text.includes('@') && !/\s/.test(text) ? text.split('@')[0] : '';
    return local.length >= 4 && (local.length >= 6 || /[._\d-]/.test(local)) ? [local] : [];
  }

  /**
   * An answer typed or shown on the page, however it says it back: as it is, and as a sum, a date, a phone or an ID
   * number. `type`: what the rules take its question for.
   */
  const givenPatterns = (text, type = '') =>
    [
      sumPattern(text) || literal(text),
      datePattern(text),
      (text.match(/\d/g) || []).length >= 8 && !/\p{L}/u.test(text) ? phonePattern(text) : null,
      idPattern(text),
      // A postcode, with its space or without ("bs67qt", "BS6 7QT").
      /postal/.test(type) && /\d/.test(text) ? [...text.replace(/[\s-]/g, '')].map(escapeChar).join('[\\s-]?') : null,
      ...partsOf(text, type).map((s) => literal(s)),
    ].filter(Boolean);

  const escapeHtml = (s) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /**
   * The redactor for one person. `extra`: { files: [{ which, name }] (the documents a fill uploads), usernames,
   * secrets (passwords: matched exactly, also as HTML writes them), given: [{ text, label, type }] (answers the page holds
   * or shows, and what each becomes), keep (what the page's own questions and options say: no answer is taken out of those,
   * as the one option missing from a list would be the one picked) }. Returns:
   *   text(s)    page text and attribute values
   *   ident(s)   class names, ids and CSS: names only as whole tokens, placeholders without spaces
   *   strict(s)  serialized HTML: only the details that can't be mistaken for markup (no names: "Mark" is a tag)
   *   page(s)    a page's words the AI is to read: only the details no job advert has (`own`: email, phone, date of
   *              birth, address), never a word it may use (the name "Will", an employer, the year-like postcode "2000")
   */
  function redactor(profile, extra) {
    const p = profile || {};
    const personal = p.personal || {};
    const contact = p.contact || {};
    const address = p.address || {};
    const billing = p.billing || {};
    const more = extra || {};
    // { source, label, word (needs EDGES), strict (also in serialized HTML), long (written answers), own (see page) }
    const terms = [];
    const add = (source, label, flags) => source && terms.push(Object.assign({ source, label }, flags));
    const kept = more.keep ? ` ${JTF.util.normalize([].concat(more.keep).join(' | '))} ` : '';
    const onPage = (s) => kept.includes(` ${JTF.util.normalize(s)} `);
    /** Written answers, sentence by sentence: not one the page itself says, as one of a list's options. */
    const written = (list) => {
      for (const s of list) if (!kept || !onPage(s)) add(literal(s), '[your text]', { long: true });
    };

    const delivery = clean(address.deliveryInstructions);
    if (delivery.length >= MIN_SENTENCE) {
      for (const s of sentences([delivery])) add(literal(s), '[delivery instructions]', { long: true, strict: true });
      add(literal(delivery), '[delivery instructions]', { word: true, strict: true, long: true });
    } else if (delivery.length >= 6) {
      add(literal(delivery), '[delivery instructions]', { word: true, strict: true });
    }

    written(
      sentences([
        p.summary,
        p.coverLetter,
        ...(p.experience || []).map((e) => e && e.description),
        ...(p.customAnswers || []).map((a) => a && a.answer),
        p.compliance && p.compliance.relativesDetails,
        p.compliance && p.compliance.governmentDetails,
        p.job && p.job.adjustments,
        p.job && p.job.experienceNotes,
        p.job && p.job.achievements,
        p.job && p.job.otherOffers,
      ]),
    );
    // Your story's sentences on top (a page that shows back an answer written from it), never in place of those above.
    written(sentences(Object.values(p.story || {})).slice(0, 100));

    // Your email and your university's.
    for (const email of [clean(contact.email), clean(contact.schoolEmail), clean(contact.alternateEmail)]) {
      if (!email.includes('@')) continue;
      add(`(?<![\\p{L}\\p{N}._%+-])${exact(email).replace('@', '(?:@|%40)')}${AFTER}`, '[email]', {
        strict: true,
        own: true,
      });
      // "Signed in as ada.lovelace90": the part before the @ when it is distinctive enough.
      const local = email.split('@')[0];
      if (local.length >= 4 && (local.length >= 6 || /[._\d-]/.test(local)))
        add(literal(local), '[email]', { word: true });
    }
    const links = Object.entries(p.links || {}).filter(([, v]) => clean(v));
    const handles = [];
    for (const [key, value] of links) {
      const l = linkPatterns(value);
      if (!l) continue;
      add(l.url, `[${key}]`, { strict: true });
      if (l.handle) handles.push([l.handle, `[${key}]`]);
    }
    for (const f of more.files || []) {
      const name = clean(f && f.name);
      if (name.length < 3) continue;
      const label = LABELS[f.which] || '[file]';
      add(`${BEFORE}${literal(name)}${AFTER}`, label, { strict: true });
      const base = name.replace(/\.[a-z0-9]{1,5}$/i, '');
      if (base !== name && base.length >= 4 && /[\s_.\-\d]/.test(base)) add(literal(base), label, { word: true });
    }
    const usernames = [...(more.usernames || [])];
    if (clean(personal.username).length >= 3) usernames.push(personal.username);
    for (const u of usernames) {
      const name = clean(u);
      if (name.length >= 3) add(literal(name), '[username]', { word: true, strict: true });
    }
    const addCardPan = (raw) => {
      const digits = String(raw || '').replace(/\D/g, '');
      if (digits.length >= 13 && digits.length <= 19)
        add(`(?<!\\d)${digits.split('').join('[\\s-]?')}(?!\\d)`, '[card]', { strict: true });
    };
    const addCardCvc = (raw) => {
      const digits = String(raw || '').trim();
      if (/^\d{3,4}$/.test(digits))
        // (Not the trace's own counts, which would leave it no JSON: "optionCount": 249.)
        add(`(?<![\\p{L}\\p{N}_-]|"(?:ms|index|optionCount)": )${exact(digits)}(?![\\p{L}\\p{N}_-])`, '[card]', {
          strict: true,
        });
    };
    for (const c of more.cards || []) {
      if (!c) continue;
      addCardPan(c.number);
      addCardCvc(c.cvc);
      if (clean(c.billingPostalCode).length >= 3) {
        const bp = clean(c.billingPostalCode).replace(/[\s-]+/g, '');
        if (bp.length >= 3) add(Array.from(bp, escapeChar).join('[\\s-]?'), '[postcode]', { word: true, strict: true });
      }
    }
    for (const s of more.secrets || []) {
      const secret = String(s || '');
      const trimmed = secret.trim();
      const digits = trimmed.replace(/[\s-]+/g, '');
      if (/^\d{13,19}$/.test(digits) && /^[\d\s-]+$/.test(trimmed)) {
        addCardPan(trimmed);
      } else if (/^\d{3,4}$/.test(trimmed)) {
        addCardCvc(trimmed);
      } else if (secret.length >= 4) {
        add([...new Set([secret, escapeHtml(secret)])].map(exact).join('|'), '[password]', { strict: true });
      }
    }
    if (clean(personal.hometown).length >= 3) add(literal(clean(personal.hometown)), '[hometown]', { word: true });
    add(phonePattern(contact.phone, contact.phoneCountryCode), '[phone]', { strict: true, own: true });
    add(phonePattern(billing.phone, contact.phoneCountryCode), '[phone]', { strict: true, own: true });
    add(datePattern(personal.dob), '[date of birth]', { strict: true, own: true });
    const house = (line) => ({ word: true, strict: true, own: /\d/.test(line) });
    if (clean(address.line1).length >= 3)
      add(`${literal(address.line1, '[\\s,]+')}\\.?`, '[address]', house(address.line1));
    if (clean(address.line2).length >= 3)
      add(`${literal(address.line2, '[\\s,]+')}\\.?`, '[address line 2]', { word: true, strict: true });
    if (clean(billing.line1).length >= 3)
      add(`${literal(billing.line1, '[\\s,]+')}\\.?`, '[billing address]', house(billing.line1));
    if (clean(billing.line2).length >= 3)
      add(`${literal(billing.line2, '[\\s,]+')}\\.?`, '[billing address]', { word: true, strict: true });
    for (const rawPc of [address.postalCode, billing.postalCode]) {
      const postcode = clean(rawPc).replace(/[\s-]+/g, '');
      const own = postcode.length > 4 && /\d/.test(postcode);
      if (postcode.length >= 3)
        add(Array.from(postcode, escapeChar).join('[\\s-]?'), '[postcode]', { word: true, strict: true, own });
    }
    for (const e of [...(p.experience || []).map((x) => x && x.company), p.job && p.job.currentCompany])
      for (const name of employerNames(e)) add(literal(name), '[employer]', { word: true });
    for (const org of [personal.organization, address.organization, billing.organization])
      for (const name of employerNames(org)) add(literal(name), '[organisation]', { word: true });
    const names = [
      [personal.firstName, '[first name]'],
      [personal.lastName, '[last name]'],
      [personal.middleName, '[middle name]'],
      [personal.preferredName, '[preferred name]'],
      [personal.displayName, '[display name]'],
      [billing.firstName, '[first name]'],
      [billing.lastName, '[last name]'],
    ];
    for (const [value, label] of names) for (const part of nameParts(value)) add(literal(part), label, { word: true });
    for (const [handle, label] of handles) add(literal(handle), label, { word: true });
    for (const id of savedIds(p)) add(id, '[ID number]', { word: true, strict: true });
    for (const { text, label, type } of more.given || [])
      if (!onPage(text))
        for (const source of givenPatterns(clean(text), type)) add(source, label, { word: true, long: true });

    return {
      text: build(terms, 'text'),
      ident: build(
        terms.filter((t) => !t.long),
        'ident',
      ),
      strict: build(
        terms.filter((t) => t.strict),
        'text',
      ),
      page: build(
        terms.filter((t) => t.own),
        'text',
      ),
      size: terms.length,
    };
  }

  // What a page puts into words without showing it: soft hyphens, zero-width spaces and joiners ("Fair&shy;weather").
  const UNSEEN = /[\u00ad\u200b-\u200d\u2060\ufeff]/g;

  /**
   * One pass over a string: the first term (in the order added) that matches at a place wins. Its `find(s)`: the places
   * themselves, [{ from, to, label }], for text that stands in several nodes.
   */
  function build(terms, mode) {
    if (!terms.length) return Object.assign((s) => s, { find: () => [] });
    const [before, after] = EDGES[mode];
    const re = new RegExp(
      terms.map((t) => `(${t.word ? `${before}(?:${t.source})${after}` : t.source})`).join('|'),
      'giu',
    );
    const labels = terms.map((t) =>
      mode === 'ident' ? 'redacted-' + t.label.slice(1, -1).replace(/\s+/g, '-') : t.label,
    );
    const labelOf = (m) => labels[m.findIndex((x, i) => i && x !== undefined) - 1];
    const once = (s) => s.replace(re, (...m) => labelOf(m.slice(0, labels.length + 1)) || m[0]);
    const out = (s) => {
      if (typeof s !== 'string' || !/[\p{L}\p{N}]/u.test(s)) return s;
      const seen = s.replace(UNSEEN, '');
      const bare = once(seen);
      return bare === seen ? s : bare;
    };
    out.find = (s) => [...s.matchAll(re)].map((m) => ({ from: m.index, to: m.index + m[0].length, label: labelOf(m) }));
    return out;
  }

  /* ------------------------------------------------------------ addresses in text */

  // (Every length has a bound: an attribute can hold a hundred thousand characters without a space.)
  const ANY_EMAIL = /[\p{L}\p{N}._%+-]{1,64}(?:@|%40)[\p{L}\p{N}-]{1,64}(?:\.[\p{L}\p{N}-]{1,64})+/giu;
  // A web address with a query ("https://…/continue?email=…&token=…"), or a path with one ("/continue?token=…").
  const QUERY = /((?:https?:\/\/|\/)[^\s"'<>?#]{0,300})\?[^\s"'<>)]+/gi;

  /** Text without anyone's email address, or what an address in it carries after its path (a magic link's token). */
  const noAddresses = (s) =>
    [
      ['?', QUERY, '$1?[query]'],
      ['@', ANY_EMAIL, '[email]'],
      ['%40', ANY_EMAIL, '[email]'],
    ].reduce((out, [has, re, to]) => (out.includes(has) ? out.replace(re, to) : out), s);

  // Numbers no two people share, told by their shape whatever stands beside them: a UK National Insurance number, a US
  // Social Security number, an Indian PAN, a Singapore NRIC, an Italian codice fiscale, a Spanish DNI or NIE, a Brazilian
  // CPF, a French social security number, a payment card, an IBAN.
  const ID_SHAPES =
    /(?<![\p{L}\p{N}/.-])(?:[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z] ?\d{2} ?\d{2} ?\d{2} ?[A-D]|\d{3}-\d{2}-\d{4}|[A-Z]{5}\d{4}[A-Z]|[STFGM]\d{7}[A-Z]|[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]|\d{8}-?[A-HJ-NP-TV-Z]|[XYZ]-?\d{7}-?[A-Z]|\d{3}\.\d{3}\.\d{3}-\d{2}|[12] \d{2} (?:0[1-9]|1[0-2]) \d{2} \d{3} \d{3} \d{2}|\d{4}([ -])\d{4}\1\d{4}\1\d{4}|[A-Z]{2}\d{2}(?: ?[A-Z\d]{4}){3,7}(?: ?[A-Z\d]{1,3})?)(?![\p{L}\p{N}])/gu;
  // …unless the page gives one as an example.
  const EXAMPLE =
    /\b(e\.?g|for example|example|such as|like|format|looks|z\.?b|par exemple|ejemplo|esempio)\b[^\d]{0,24}$/i;
  // What is left of one a page masks ("***-**-1120", "•••• 4242").
  const MASKED =
    /(?<![\p{L}\p{N}])[*•●xX]{3,}(?:[\s-]?[*•●xX]{2,})*[\s-]?(?!(?:19|20)\d\d(?!\d))\d{2,4}(?![\p{L}\p{N}])/gu;

  /** Where in a line such a number or an email address is, as a redactor's find() says it. */
  const findShapes = (s) =>
    [
      [ID_SHAPES, '[ID number]'],
      [ANY_EMAIL, '[email]'],
    ].flatMap(([re, label]) =>
      [...s.matchAll(re)]
        .filter((m) => !EXAMPLE.test(s.slice(0, m.index)))
        .map((m) => ({ from: m.index, to: m.index + m[0].length, label })),
    );

  // …and one of no known shape right after the document's name ("Passport of Ada Lovelace, 533014227").
  const NAMED_ID =
    /\b((?:passport|identity card|id card|driving licen[cs]e|visa|residence permit|national id)\b[^\d\n.?!:;]{0,60}(?:no\.? |number |#)?[ ,:(])(?=[A-Z\d]*\d{6})[A-Z\d]{7,14}(?![\p{L}\p{N}])/giu;

  /** Text without the ID numbers in it that are nobody else's, and what is left of masked ones. */
  const noIds = (s) =>
    /\d{2}/.test(s)
      ? s
          .replace(NAMED_ID, (m, before) => (EXAMPLE.test(before) ? m : `${before}[ID number]`))
          .replace(ID_SHAPES, (m, sep, at) => (EXAMPLE.test(s.slice(0, at)) ? m : '[ID number]'))
          .replace(MASKED, '[value]')
      : s;

  // A document's name ("Ada_Lovelace_CV.pdf Successfully Uploaded!", "GP letter epilepsy.png (240 KB)"): with its spaces
  // and brackets where it starts a line or follows a colon or a quotation mark, unless those words say what to upload.
  const FILE =
    '\\.(?:pdf|docx?|dotx?|rtf|odt|txt|pages|tex|png|jpe?g|jfif|gif|bmp|tiff?|webp|hei[cf]|zip|rar|7z|csv|tsv|xlsx?|ods|pptx?|odp|mp[34]|mov|m4a|wav|avi|msg|eml)(?![\\p{L}\\p{N}])';
  const A_FILE = new RegExp(`[\\p{L}\\p{N}_)\\]-]${FILE}`, 'iu');
  const FILE_LINE = new RegExp(
    `(^\\s*(?:(?:remove|delete|replace|view|open|preview|download|show|attached|uploaded)( the| your)?( (?:file|attachment|document))?:?\\s+)?|:\\s+|["“„«]\\s*)((?:[^"“”„«»<>|:\\n]|:(?=\\d\\d)){1,140}?[\\p{L}\\p{N}_)\\]-]${FILE})`,
    'giu',
  );
  const FILE_NAME = new RegExp(`[^\\s"'<>“”]{0,200}[\\p{L}\\p{N}_)\\]-]${FILE}`, 'giu');
  const FOR_FILES =
    /\b(upload|attach|accept\w*|formats?|types?|such as|name(d)? (it|your)|save (it|as|your)|please|maximum|max|must|only|allowed|supported|e\.g|example|we)\b/i;

  /** Text without the names of the documents in it. */
  const noFiles = (s) =>
    A_FILE.test(s)
      ? s
          .replace(FILE_LINE, (m, before, x, y, name) => (FOR_FILES.test(name) ? m : `${before}[file]`))
          .replace(FILE_NAME, '[file]')
      : s;

  /* --------------------------------------------------- what is said of an answer */

  // Words that give nobody away, whatever box they were typed in.
  const SMALL = new Set(
    'about above after all also and any are because been before being both but can could did does doing each else even ever every for from had has have having here his how into its just more most much need needs not now off one only other our out over own please same she should since some such than that the their them then there these they this those through too under until very was were what when where which while who whom why will with within without would yes you your since years year months month weeks days'.split(
      ' ',
    ),
  );

  /**
   * Could this text have the answer in it, in some form? Quick, for the many lines that say nothing of it: a pattern for
   * each answer takes far longer to make than a page of lines takes to look through.
   */
  function maySay(text, value) {
    if (text.search(UNSEEN) >= 0) return true;
    const all = String(value)
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
    // (A date, a phone number or an ID can be written another way; "9" or "Studio 54" can't.)
    if (!all.length || ((String(value).match(/\p{N}/gu) || []).length > 3 && /\p{N}/u.test(text))) return true;
    const named = all.filter((w) => /\p{L}{2}/u.test(w));
    const said = text.toLowerCase();
    return (named.length ? named : all).some((w) => said.includes(w));
  }

  /**
   * What a page says of an answer (its complaint, a counter, the chips beside a box) without that answer, however it puts
   * it: the answer as it is, a date in words, and each of its own words, whole or cut short ("Hidradenitis and narcol…").
   * `held`: what the box holds, each pick on its own; `keep`: the question and its choices, whose words stay. A plain
   * "yes" is no more than a word of the page's ("Answer yes if…").
   */
  function withoutAnswers(text, held, instead, keep = '') {
    if (!/…|\.\.\./.test(text) && !held.some((h) => maySay(text, h))) return text;
    const kept = ` ${JTF.util.normalize(keep)} `;
    const words = [
      ...new Set(
        held
          .flatMap((h) => String(h).split(/[^\p{L}\p{N}'’-]+/u))
          .filter((w) => w.length >= 4 && !SMALL.has(w.toLowerCase()) && !kept.includes(` ${JTF.util.normalize(w)} `)),
      ),
    ].slice(0, 200);
    const sources = held.map(clean).filter((h) => h && !SMALL.has(h.toLowerCase())).flatMap((h) => givenPatterns(h.slice(0, 4000))); // prettier-ignore
    let out = text;
    if (sources.length) out = out.replace(new RegExp(`${BEFORE}(?:${sources.join('|')})${AFTER}`, 'giu'), instead);
    if (words.length) {
      out = out.replace(new RegExp(`${BEFORE}(?:${words.map((w) => literal(w)).join('|')})(?:s|['’]s)?${AFTER}`, 'giu'), instead); // prettier-ignore
      // A word cut short.
      out = out.replace(/([\p{L}\p{N}]{3,})(?=…|\.\.\.)/gu, (m) =>
        words.some((w) => w.toLowerCase().startsWith(m.toLowerCase())) ? instead : m,
      );
    }
    return out;
  }

  JTF.redact = {
    redactor,
    literal,
    privateAs,
    privateFields,
    givenPatterns,
    maySay,
    daysIn,
    datesInWords,
    noAddresses,
    noIds,
    findShapes,
    noFiles,
    withoutAnswers,
    UNSEEN,
  };
  if (typeof module === 'object' && module.exports) module.exports = JTF.redact;
})(typeof globalThis !== 'undefined' ? globalThis : this);
