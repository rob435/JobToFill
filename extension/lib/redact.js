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
  // What no kind of question covers yet: a code that opens something, and numbers known by their initials (a tax number,
  // a National Insurance number), or the date on the card or passport asked for above.
  const CODE =
    /\b(pin( (code|number))?|otp|one time (pass)?(code|word)|verification code|2 ?fa|mfa|csc|swift (code|bic)|(access|security|secret) (token|question|answer|word))\b/;
  const NUMBER = /^((ni|tin|ein)( (number|no))?|nino|(expiry|expiration)( date)?)$/;
  // A box for more on the answer before it: "If yes, please specify", "Please give details", "Please tell us more about
  // it", never a question of its own ("Describe a project you led").
  const FOLLOW_UP = new RegExp(
    [
      '^(if|where) (yes|so|applicable|relevant|you (have )?(answered|selected|said|ticked|chose|chosen))\\b',
      '^(please )?(specify|describe|explain|elaborate|expand|tell us more)( (briefly|below|here|further|why|about (it|this|that)|(it|this|that|in the (box|space)( (below|provided))?)))*$',
      '^(please )?(give|provide|add|share|enter) (us )?((further|more|any|the|full|brief|additional|some) )*(details?|information)\\b',
      '^((further|more|additional) )?(details?|information)$',
    ].join('|'),
  );

  /**
   * Is the answer to a question private: 'secret' (a password, a card or bank detail, a code: never shown at all),
   * 'private' (shown and kept only as answered), or ''. The one rule for the panel, a snapshot and a page map. `ask`:
   * { type (the rules'), question, help, section, kind, options (their texts) }; `before`: what this says of the question
   * it follows, which a box for more on that answer shares ("Do you have a disability?", then "If yes, please specify").
   */
  function privateAs(ask, before = '') {
    const { type = '', question = '', help = '', section = '', kind = '', options = [] } = ask;
    const def = JTF.fields.DEFS[type];
    const sort = JTF.answers.category({ question, help, section, kind, options, guess: type ? { type } : null });
    const said = JTF.util.normalize(question);
    if ((def && def.secret) || sort === 'secret' || CODE.test(said)) return 'secret';
    if (PRIVATE_TYPE.test(type || '') || PRIVATE_KIND.has(sort) || NUMBER.test(said)) return 'private';
    return FOLLOW_UP.test(said) ? before : '';
  }

  /**
   * privateAs() for every field of a scan, in its order: their descriptors, and what the rules take each for. One that is
   * more on an answer goes by the field that asked for it.
   */
  function privateFields(descs, results) {
    const out = [];
    descs.forEach((desc, i) => {
      const s = desc.signals || {};
      const r = results[i];
      const ask = {
        type: (r && r.type) || '',
        question: JTF.matcher.questionText(desc),
        help: [s.describedby, s.preamble].filter(Boolean).join(' '),
        section: s.section || '',
        kind: desc.kind,
        options: (desc.options || []).slice(0, 24).map((o) => o.text),
      };
      out.push(privateAs(ask, out[JTF.decide.conditionOn(r, i)]));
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

  /** A date of birth as numbers in any order pages use (1990-12-10, 10/12/1990, 12.10.1990) or with its month's name. */
  function datePattern(value) {
    const U = JTF.util;
    const d = U && U.parseDate ? U.parseDate(value) : null;
    if (!d || !d.day || !d.month) return null;
    const sep = '[\\s/.\\-]{1,2}';
    const D = `0?${d.day}`;
    const M = `0?${d.month}`;
    const Y = String(d.year);
    const name = U.monthName(d.month);
    const month = `(?:${name}|${name.slice(0, 3)}${name === 'september' ? 't?' : ''}\\.?)`;
    const nth = '(?:st|nd|rd|th)?';
    const forms = [
      `${Y}${sep}${M}${sep}${D}`,
      `${D}${sep}${M}${sep}${Y}`,
      `${M}${sep}${D}${sep}${Y}`,
      `${D}${nth}\\s*(?:of\\s+)?${month},?\\s*${Y}`,
      `${month}\\s*${D}${nth},?\\s*${Y}`,
    ];
    return `(?<!\\d)(?:${forms.join('|')})(?!\\d)`;
  }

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

  /** An ID number however it is spaced ("QQ 12 34 56 C", "QQ123456C"); null for what isn't shaped like one. */
  function idPattern(value) {
    const bare = String(value || '').replace(/[\s-]+/g, '');
    if (!/^[a-z\d]{6,20}$/i.test(bare) || (bare.match(/\d/g) || []).length < 4) return null;
    return [...bare].join('[\\s-]?');
  }

  /** The numbers among the saved answers that say who you are: what an ID question was answered with. */
  const savedIds = (profile) =>
    (profile.customAnswers || [])
      .filter((a) => a && JTF.answers && JTF.answers.category({ question: a.question }) === 'identity')
      .map((a) => idPattern(a.answer))
      .filter(Boolean);

  /** A number as a page may write it: "52,250" for 52250. */
  const sumPattern = (text) => (/^\d{4,9}$/.test(text) ? text.replace(/\B(?=(\d{3})+$)/g, "[,.\\s'’]?") : null);

  /**
   * An answer typed or shown on the page, however it says it back: as it is, and as a sum, a date, a phone or an ID
   * number.
   */
  const givenPatterns = (text) =>
    [
      sumPattern(text) || literal(text),
      datePattern(text),
      (text.match(/\d/g) || []).length >= 8 && !/\p{L}/u.test(text) ? phonePattern(text) : null,
      idPattern(text),
    ].filter(Boolean);

  const escapeHtml = (s) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /**
   * The redactor for one person. `extra`: { files: [{ which, name }] (the documents a fill uploads), usernames,
   * secrets (passwords: matched exactly, also as HTML writes them), given: [{ text, label }] (answers the page holds or
   * shows, and what each becomes), keep (what the page's own questions and options say: no answer is taken out of those,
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
        add(`(?<![\\p{L}\\p{N}_-])${exact(digits)}(?![\\p{L}\\p{N}_-])`, '[card]', { strict: true });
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
    for (const { text, label } of more.given || [])
      if (!onPage(text))
        for (const source of givenPatterns(clean(text))) add(source, label, { word: true, long: true });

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

  /** One pass over a string: the first term (in the order added) that matches at a place wins. */
  function build(terms, mode) {
    if (!terms.length) return (s) => s;
    const [before, after] = EDGES[mode];
    const re = new RegExp(
      terms.map((t) => `(${t.word ? `${before}(?:${t.source})${after}` : t.source})`).join('|'),
      'giu',
    );
    const labels = terms.map((t) =>
      mode === 'ident' ? 'redacted-' + t.label.slice(1, -1).replace(/\s+/g, '-') : t.label,
    );
    return (s) => {
      if (typeof s !== 'string' || !/[\p{L}\p{N}]/u.test(s)) return s;
      return s.replace(re, (...m) => {
        for (let i = 1; i <= labels.length; i++) if (m[i] !== undefined) return labels[i - 1];
        return m[0];
      });
    };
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

  // A document's name ("Ada_Lovelace_CV.pdf Successfully Uploaded!"): with its spaces where it is all a line says, or
  // all after a colon.
  const FILE = '\\.(?:pdf|docx?|rtf|odt|txt|pages)\\b';
  const A_FILE = new RegExp(FILE, 'i');
  const FILE_LINE = new RegExp(`(^\\s*|:\\s+)[^"'<>:?\\[\\]]{1,100}[\\w)-]${FILE}(?=\\s*$)`, 'i');
  const FILE_NAME = new RegExp(`[^\\s"'<>]{0,200}[\\w)\\]-]${FILE}`, 'gi');

  /** Text without the names of the documents in it. */
  const noFiles = (s) => (A_FILE.test(s) ? s.replace(FILE_LINE, '$1[file]').replace(FILE_NAME, '[file]') : s);

  JTF.redact = { redactor, literal, privateAs, privateFields, givenPatterns, noAddresses, noFiles };
  if (typeof module === 'object' && module.exports) module.exports = JTF.redact;
})(typeof globalThis !== 'undefined' ? globalThis : this);
