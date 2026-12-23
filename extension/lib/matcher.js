/*
 * JobToFill — the pure (DOM-free) half of the engine:
 *   classify(desc)          which field type is this control?
 *   plan(descs, profile)    classify a whole page, apply custom answers and
 *                           work out which education / job entry each box is for
 *   matchOption(opts, val)  pick the right <option>, radio or list item
 *   formatForText(val, d)   turn a value into the string a text box expects
 *
 * A "descriptor" is a plain object built by content/dom.js (or by a unit test):
 *   { kind, inputType, autocomplete, maxLength, placeholderRaw,
 *     options: [{ text, value }], signals: { label, question, aria, nearby,
 *     placeholder, attrs, name, id, title, group, ancestors, describedby },
 *     asks, note }   what a lone "Acknowledge" is over, and a list's help where describedby is cut short: whole
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;
  const norm = U.normalize;
  const F = () => JTF.fields;

  // How much each piece of evidence counts. An explicit <label> beats a name attribute.
  const WEIGHTS = {
    label: 1,
    question: 1,
    aria: 0.95,
    nearby: 0.8,
    placeholder: 0.75,
    attrs: 0.7,
    name: 0.7,
    id: 0.65,
    title: 0.6,
    group: 0.45, // legend of a small fieldset around the control, e.g. "Phone" around a country picker
    ancestors: 0.35,
    describedby: 0.3,
  };

  const MIN_SCORE = 0.35;
  // An ancestor's id alone ("formField-startDate") only names a date box; "…_mobile_modal" is not a phone.
  const ANCESTOR_ONLY = 0.4;
  // Types whose value is a short phrase, never the answer to an essay question.
  const SHORT_VALUE =
    /^(name\.|edu\.(school|degree|field|gpa|classification|location|country|start|end)|exp\.(company|title|location|country)|address\.|location$|email$|phone|links\.|nationality$|pronouns$|job\.(currentCompany|currentTitle|salary|yearsExperience|startDate|referralSource)$)/;
  // Types a Yes/No question never asks for ("Has a bonding company ever denied you?" is not your employer).
  // A box about a referee or another person: its id ("jobPostingApplication_reference_0_email") or section ("References",
  // "Emergency Contact", "Parent / Guardian").
  const REFEREE_ID =
    /\breferences?\b|\breferees?\b|\bemergency[_ -]?contact\b|\bnext[_ -]?of[_ -]?kin\b|\bguardian\b|\bbeneficiary\b|\bco[_ -]?applicant\b|\bguarantor\b/;
  const REFEREE_SECTION =
    /^(\w+ )?(references?|referees?|emergency contact|next of kin|parent(?: or)? guardian|guardian s?|spouse|beneficiary|co ?applicant|guarantor|child s?(?: information| details)?)( (details|information|contact|\d+))?$/;
  const EEO_OR_COMPLIANCE_GUARD =
    /\b(degree|universit\w*|higher education|occupation|earner|aged? 14|government|official|politically|employed|work(s|ing)? (at|for)|carer|caring|free school meals)\b/;
  const TEXT_KINDS = new Set(['text', 'textarea']);
  const NEVER_YES_NO =
    /^(name\.(?!hasPreferred)|edu\.(school|degree|field|gpa|classification|location|country)|exp\.(company|title|location|country)|address\.|location$|email$|phone|links\.|nationality$|pronouns$|account\.|job\.current(Company|Title)$)/;
  // "Are you related to anyone working here? If yes, list their name": a yes/no question, whatever the box.
  // "Could you please provide your degree classification?" is a request, not a yes/no question.
  const YES_NO_QUESTION =
    /^(are|do|does|did|have|has|had|is|was|were|will|would|can|could|should|may) (you|your|any|there|we|anyone|this|it)\b(?! (kindly |please )?(provide|tell|share|list|give|describe|explain|specify|enter|state|indicate|select|choose|upload|outline|advise|let us know|write|detail|name|identify|confirm (your|the|which|what|whether))\b)/;
  // "Do you have a GitHub? Please share the link" in a text box still wants the link.
  const LINK_TYPE = /^links\./;
  // A link to your profile asked for in so many words: "a URL to your website or GitHub profile", "link to your portfolio".
  const LINK_ASKED =
    /\b(url|link) (to|of|for) (your|a|the) (\w+ ){0,3}(git ?hub|website|portfolio|profile|linked ?in)\b/;
  const YES_NO_TYPES = /^job\.(authorized|sponsorship|relocate|over18)$/;
  const EXPLAIN =
    /\b(outline|describe|explain|provide (details|information|more)|give (details|more)|tell us (about|more)|elaborate)\b/;
  const LINK_KINDS = ['text', 'url', 'textarea'];
  // "Please specify if you selected Other", "University (Other)", "School name (if not listed)", "If your year of
  // graduation is not listed, please specify.", "If latest field of study is not listed…" (IMC), "If residing in
  // another country, please specify.": the box for an answer the list didn't have.
  const OTHER_FOLLOW_UP =
    /^(if|when) (you )?(selected|chose|answered|picked|ticked|checked) other\b|^(if|when) you (have )?(selected|chose|picked|ticked|checked) (?!yes\b|predicted\b|expected\b|more than one\b)|\bif (you (selected|chose|answered|picked|ticked|checked) )?other\b.*\b(specify|state|tell|describe|provide|enter|give)|\b(specify|state|describe)\b.*\bif (you )?(selected|chose|answered|picked) other\b|^other please specify$|^if other\b|\bif (it|yours|your \w+( \w+)?) (is|was) not (listed|shown|in the list|found|available)\b|\bif (\w+ ){1,6}?(is|are|was|were) not (listed|shown|in (the|this|our) (list|options|dropdown))\b|\bif (\w+ ){1,6}?(isn t|aren t|wasn t|weren t) (listed|shown|in (the|this) list)\b|\bif (\w+ ){1,6}?(does not|doesn t|do not|don t) (appear|show up)\b|\bif (\w+ ){1,6}?not in (the|this) list\b|\bif (residing|living|based|located|studying) (in |at )?(another|a different) \w+\b|\bnot listed (above|below)\b.*\b(specify|enter|type|provide|state)\b|\bif not (listed|shown|in the list|found|available)\b|^(any )?other (university|school|college|institution|degree|subject|major|course)\b|\b(university|school|college|institution|degree|subject|major|course) (name )?other$/;
  // "…please specify here or write N/A if you selected another answer": N/A unless the list above is on "Other".
  const NA_UNLESS_OTHER =
    /\b(write|enter|type|put|input) (n a|na|none|not applicable)\b.*\bif (you (have )?(selected|chose|picked|answered|gave) )?(another|a different|any other) (answer|option|response)\b|\bif (you (have )?(selected|chose|picked|answered|gave) )?(another|a different) (answer|option|response)\b.*\b(write|enter|type|put|input) (n a|na|none|not applicable)\b/;
  // A bare "Please specify" / "If other, please tell us where": the box for the answer a list above didn't have. "Please
  // explain your interest in New York." and "Please state which subject you are currently studying" ask on their own.
  const SPECIFY =
    /^(please )?(specify|explain|state)( \w+){0,3}$|^(please )?(specify|explain|state)\b.*\b(other|above|below|here|not listed|selected|answer)\b|^(if )?other\b|\bselected other\b|^(please )?(tell us|let us know) (where|which|more)\b/;
  const EMAIL_TYPES = new Set(['email', 'email.school', 'email.alternate', 'email.confirm', 'account.username']);
  // Field types a lone checkbox can answer: "I am authorized to work in the US", "I have read the
  // privacy notice", or one option of a checklist ("London" under "Which offices…?").
  const CHECKBOX_TYPES = new Set([
    'job.authorized',
    'job.sponsorship',
    'job.relocate',
    'job.over18',
    'exp.current',
    'edu.enrolled', // BlockTech's "Still Student?"
    'consent',
    'optIn',
    'billing.sameAsShipping',
    'name.hasPreferred',
    'edu.completed', // Dayforce's "Not Completed", of one degree
    'edu.end', // "I confirm that I will graduate in 2027": ticked only when your date says so
    'job.locations',
    'skills',
    'languages',
    'lang.native', // Workday's "I am fluent in this language." in a language entry
    'human', // a plain "I'm not a robot" box
    'compliance.sanctions', // one statement of a sanctions list, or its "None of the above"
    'job.availability', // one interview slot
  ]);

  // "…outside of the classroom? For example: student clubs, partner organisations…": the examples don't say
  // what the question asks for.
  const EXAMPLES = /\b(for example|for instance|e g|such as)\b.*$/;

  // A paragraph's sentences: "…of any individual. We recognise that… If you are invited for an interview, are…".
  // A long label cut short ("…confirm that they are… Are you at least 18 years of age?") ends a sentence where it was cut.
  // "(e.g. Masters, PhD)" and "D.A. Davidson" end none (util.ENDS_ONE); optional "*" after "?" (Shopify's "Which Shopify
  // Port…? * Please note…") still splits.
  const SENTENCE_END = new RegExp(`(?<=[.?!…])${U.ENDS_ONE}(?:\\s*\\*+)?\\s+(?=["'“(]?[A-Z0-9])`);
  // A radio group's question too: Accenture's "…we have to confirm that they are legally entitled to work. Are you at
  // least 18 years of age?" over its Yes and No asks your age.
  const FOCUS_KEYS = new Set(['label', 'question', 'aria', 'nearby', 'group']);

  /**
   * The sentence a long, several-sentence question asks (its last question, else its last sentence), or ''. The rest
   * is preamble: "We are committed to ensuring that the firm removes any unnecessary barriers…" says nothing about
   * your employer.
   */
  function focusOf(raw) {
    const all = raw.split(SENTENCE_END).filter((t) => t.trim());
    const hasAskAndNote =
      all.some((t) => /\?\s*\*?$/.test(t.trim())) &&
      all.some((t) => NOTE_LINE.test(norm(t)) || INSTRUCTION.test(norm(t)));
    if (all.length < 2 || (raw.split(/\s+/).length < 20 && !hasAskAndNote)) return '';
    // An instruction or "Please note…" disclaimer after the question is not what it asks.
    // Nor Squarepoint's "(Optional Question)" at its end.
    const said = all.filter((t) => !INSTRUCTION.test(norm(t)) && !NOTE_LINE.test(norm(t)) && !bracketed(t.trim()));
    const sentences = said.length ? said : all;
    // A statement to agree to that ends it is what it asks ("…What do we mean by disability? The Equality Act 2010
    // describes… I have read and understood").
    const end = norm(sentences[sentences.length - 1]);
    if (ACK_LINE.test(end)) return end;
    const asks = sentences.filter((t) => /\?\s*\*?$/.test(t.trim()));
    // Pinterest's "Please select your country of residence from the list below. Pinterest typically requires…": with no
    // question mark, the sentence that asks for something, not the last one explaining it.
    const told = asks.length ? asks : sentences.filter((t) => ASKED_FOR.test(norm(t)));
    return norm((told.length ? told : sentences).at(-1));
  }

  // What to do with a list, not what it asks: "If yours is not listed, select other", "Select all that apply", "Please
  // select at least 3 up to a maximum of 3" (Oxford Economics). Nor what follows from a No (Accenture's "If you do not
  // agree with this requirement, we will be unable to progress your application.").
  const INSTRUCTION =
    /^(if|where)\b.*\b(not listed|not shown|not (in|on) (the|this) list|other|n ?a|not applicable)\b|^(please )?(select|choose|tick|pick|check) (all|one|any|only one|as many)\b|^(please )?(select|choose|tick|pick|check) (at least|up to|a (maximum|minimum) of|no more than|exactly) (\d|two|three|four|five)( (options?|choices?|answers?))?( (and |up )*(to )?a maximum of (\d|three|four|five))?$|^(this|the) (field|question) is (optional|required)\b|^if you (do not|don t|cannot|can t|are unable to|choose not to) (agree|accept|confirm|meet|consent)\b.*\b(unable|not be able|cannot|can t|will not)\b/;

  // A line of a rich-text question that asks nothing: "Please note: You may be asked to prove any of your
  // qualifications…", "Important – eligibility requirement" (Lloyds on Workday).
  const NOTE_LINE = /^(please note|note|nb|n b|important|disclaimer|tip|hint|for example|for instance|e g)\b/;
  // Who to talk to instead: "If you wish to speak to us prior to submitting your application please contact us by
  // emailing … or calling on 0345…", "…please do reach out to have a discussion before taking the tests".
  const CONTACT_LINE = /\b(contact (us|the|our)|get in touch|reach out|emailing|calling on|speak to (us|the|a|our))\b/;
  // What a sentence asks without a question mark: "We also need to know if you have any County Court Judgements",
  // "Please confirm whether…", "Tell us about a time…".
  const INDIRECT_ASK =
    /\b(need|like|want|wish) to know (if|whether|your|the|what|which|how)\b|^(please )?(confirm|indicate|tell us|let us know|state|specify|select|choose|provide|enter|describe|explain|outline|list|give|answer)\b/;
  // Lloyds' "Please select yes if that is the case and we will get in touch." says how to answer; it asks nothing.
  const ASKED_FOR =
    /^(please )?(indicate|tell us|let us know|state|specify|select|choose|provide|enter)\b(?! (yes|no|y|n)\b)/;
  const WH_ASK = /^(what|which|when|where|who|whom|whose|how|why)\b/;
  // A follow-up on the answer, after the question on its line: "If yes, please give details."
  const CONDITIONAL =
    /^if (yes|no|not|so|applicable|you (have )?(answered|selected|said|chose|chosen|ticked|checked))\b/;
  const ENDS_SENTENCE = /[.!?…]["'”’)\]]*$/;
  // What you are asked to agree to, said in the first person: "I have read and understood", "I confirm that…".
  const ACK_LINE =
    /^i (have (read|reviewed|understood)|read|understand|confirm|agree|accept|acknowledge|consent|declare|certify)\b/;
  const bracketed = (t) => /^[([].*[)\]][.:]?$/.test(t);

  /** A line that is a note, a bullet of instructions, a heading ending in a colon or who to contact: never the ask. */
  function noteLine(t) {
    const n = norm(t);
    return (
      bracketed(t) ||
      /^[•·▪◦‣*–-]\s/.test(t) ||
      /:$/.test(t) ||
      NOTE_LINE.test(n) ||
      INSTRUCTION.test(n) ||
      (CONTACT_LINE.test(n) && !/\?["'”’)\]]*$/.test(t))
    );
  }

  /** Does a line ask something: its last sentence, before any follow-up on the answer ("If yes, …"), a question? */
  function lineAsks(t) {
    const sentences = t
      .split(SENTENCE_END)
      .map((x) => x.trim())
      .filter(Boolean);
    const aside = (x) => bracketed(x) || CONDITIONAL.test(norm(x)) || INSTRUCTION.test(norm(x));
    while (sentences.length > 1 && aside(sentences[sentences.length - 1])) sentences.pop();
    const last = sentences[sentences.length - 1] || '';
    const n = norm(last);
    if (CONDITIONAL.test(n)) return false;
    return /\?["'”’)\]]*$/.test(last) || YES_NO_QUESTION.test(n) || WH_ASK.test(n) || INDIRECT_ASK.test(n);
  }

  /**
   * What a rich-text question asks, from its lines (a paragraph, a list item, the text between two <br>):
   * { question, help }, the line that asks and the rest (the preamble before it, the notes after), or null when no
   * line stands out (one line, or prose throughout). The asking line is the last that puts a question ("Do you
   * require an industry standard adjustment of 25%?" between three paragraphs on the assessment and "(Please note if
   * you select yes…)"), else the last short line that is no sentence: "Country of Study" under "Your University" and
   * "Please note: You may be asked to prove…", "I have read and understood" under four paragraphs on adjustments
   * (Lloyds on Workday). A statement to agree to that ends it is the ask, even after a question. Notes, bullets and
   * who to contact never ask.
   */
  function asks(lines) {
    const all = (lines || []).map((t) => String(t).replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (all.length < 2) return null;
    const open = all.map((t, i) => (noteLine(t) ? -1 : i)).filter((i) => i >= 0);
    let at = -1;
    // A statement to agree to at the very end is the ask, whatever came before it: Lloyds' Disability Confident
    // paragraphs hold "What do we mean by disability?" (a heading over its answer) and end "I have read and understood".
    const last = open[open.length - 1];
    if (last != null && ACK_LINE.test(norm(all[last]))) at = last;
    if (at < 0) for (const i of open) if (lineAsks(all[i])) at = i;
    if (at < 0) for (const i of open) if (!ENDS_SENTENCE.test(all[i]) && all[i].split(' ').length <= 14) at = i;
    if (at < 0) return null;
    return { question: all[at], help: all.filter((t, i) => i !== at).join(' ') };
  }

  /**
   * The Yes/No question a field's note puts when its label puts none ("Employment eligibility status", then "Will you
   * require the firm's sponsorship to obtain, maintain, or extend your employment authorization…?"), else ''.
   */
  function asksInNote(label, note) {
    const own = String(label || '').trim();
    if (/\?/.test(own) || lineAsks(own) || ACK_LINE.test(norm(own))) return '';
    return (
      String(note || '')
        .split(SENTENCE_END)
        .map((t) => t.trim())
        .find((t) => /\?["'”’)\]]*$/.test(t) && YES_NO_QUESTION.test(norm(t))) || ''
    );
  }

  // Thackray Williams' "4. What is your name (first and last name)", "Q12: Do you…": the number says nothing. Never the
  // number of an entry ("2. Employer").
  const QUESTION_NUMBER =
    /^\s*(?:q(?:uestion)?\.?\s*)?\d{1,2}\s*[.):]\s+(?=(?:what|which|who|when|where|why|how|please|do|does|did|are|is|have|has|will|would|can|could|if)\b)/i;

  function signalTexts(desc) {
    const out = [];
    const s = desc.signals || {};
    for (const key of Object.keys(WEIGHTS)) {
      if (!s[key]) continue;
      // "Mobile Number (+CountryCode)", "(country code + number)": that plus is a word.
      const full = String(s[key])
        .replace(QUESTION_NUMBER, '')
        .replace(/\+\s*(?=country|((phone|mobile) )?number)/gi, ' plus ');
      const raw = full.slice(0, 300);
      let text = norm(raw);
      const m = text.match(EXAMPLES);
      if (m && text.slice(0, m.index).split(' ').length > 6) text = text.slice(0, m.index).trim();
      // What it asks is read from all of it: a paragraph on sponsorship, then "Do you have the legal right to work in
      // the UK without requiring a visa or sponsorship?" past the cut, still asks about your right to work.
      const focus = FOCUS_KEYS.has(key) ? focusOf(full) : '';
      if (focus && full.length > 300 && !text.includes(focus)) text = (text + ' ' + focus).trim();
      if (text) out.push({ key, text, weight: WEIGHTS[key], focus });
    }
    return out;
  }

  // Answers never asked in the preamble of a paragraph: a name, an employer, a school, a list of skills.
  const PREAMBLE_NEVER = (type) => SHORT_VALUE.test(type) || type === 'skills' || type === 'languages';

  // Harrison Street's "Are you in your penultimate or final year of university?" over one box, "Yes": a choice of one.
  const asksYes = (desc) =>
    desc.kind === 'checkbox' &&
    (desc.options || []).length === 1 &&
    /^yes$/i.test(String(desc.options[0].text).trim()) &&
    /^(are|is|do|does|did|have|has|will|would|can|could) /.test(norm(questionText(desc)));

  function kindAllowed(rule, desc) {
    const kinds = rule.kinds || F().KINDS.DEFAULT_KINDS;
    if (desc.kind === 'checkbox')
      return CHECKBOX_TYPES.has(rule.type) || (asksYes(desc) && !!rule.kinds && kinds.includes('radio'));
    if (!kinds.includes(desc.kind)) return false;
    if (desc.kind === 'email' && !EMAIL_TYPES.has(rule.type)) return false;
    return true;
  }

  function fromAutocomplete(desc) {
    if (!desc.autocomplete || ['radio', 'checkbox', 'checkboxes', 'file'].includes(desc.kind)) return null;
    const tokens = desc.autocomplete.toLowerCase().split(/\s+/);
    for (const token of tokens) {
      const hit = F().AUTOCOMPLETE[token];
      if (!hit) continue;
      const [type, part] = hit;
      // Sites stick autocomplete="new-password" on random boxes to stop browser autofill.
      if (type.startsWith('account.pass') && desc.kind !== 'password') return null;
      if (desc.kind === 'password' && !type.startsWith('account.pass')) return null;
      return { type, part: part || null, score: 2, source: 'autocomplete' };
    }
    return null;
  }

  function fallback(desc) {
    switch (desc.kind) {
      case 'email':
        return { type: 'email', part: null, score: 0.4, source: 'type' };
      case 'tel':
        return { type: 'phone', part: null, score: 0.4, source: 'type' };
      case 'password':
        return { type: 'account.password', part: null, score: 0.4, source: 'type' };
      case 'url':
        return { type: 'links.website', part: null, score: 0.3, source: 'type' };
      default:
        return null;
    }
  }

  /** Options that are all yes/no answers ("Yes", "No", "Prefer not to say"). */
  function yesNoOptions(desc) {
    const opts = (desc.options || []).filter((o) => !isPlaceholder(norm(o.text)));
    return opts.length > 0 && opts.length <= 3 && opts.every((o) => canonicalOf(o.text));
  }

  /** "are you a us citizen" when a list's two options say that you are one and that you are not, else null. */
  function citizenSaid(desc) {
    const said = (desc.options || []).map((o) => norm(o.text)).filter((n) => !isPlaceholder(n));
    if (said.length !== 2 || !said.every((n) => /\b(citizen|national)\b/.test(n))) return null;
    const yes = said.map((n) =>
      n.match(/^(?:yes )?i (?:am|m) (?:currently |presently )?(an? .{2,40} (?:citizen|national))$/),
    );
    const no = said.some((n) => /^(?:no )?i (?:am|m) not (?:currently |presently )?an? /.test(n));
    const own = yes.find(Boolean);
    return no && own && JTF.geo.nationalitiesNamed(own[1]).length ? `are you ${own[1]}` : null;
  }

  // (WSP's job search filters, OpenCart's "Search For Products", PyPI's "Search PyPI", store finders.)
  const SITE_SEARCH =
    /^search\b.*\b(jobs?|job titles?|roles?|vacancies|openings|positions|keywords?|careers?|skills|products?|items?|catalog(ue)?|store|shop|site|orders?|projects?|packages?|articles?|docs?|documentation|wiki\w*|pypi|help|faq|support|recipes?|courses?|events?|people|users?|posts?)\b|^search (in|by|within|across|for) (the )?(city|country|region|location|area|zip|post ?code|keywords?|jobs?|job titles?|titles?|departments?|category|categories|teams?|functions?|business|products?|items?|name|e ?mail|store|sku)\b|^(find|search) a (store|shop|branch|dealer|location)\b|^search (pypi|wikipedia|site|store|catalog|products|here)\b|^search$/;
  const LANGUAGE_NAME =
    '(?:english|french|german|deutsch|spanish|espanol|italian|italiano|portuguese|dutch|nederlands|polish|swedish|norwegian|danish|finnish|chinese|japanese|korean|arabic|russian)';
  const LANGUAGE_PICKER = new RegExp(
    `^(?:select|choose|change|switch) (?:the |your )?(?:display |site |page )?language\\b|^${LANGUAGE_NAME} (?:uk|us|gb|united kingdom|united states|international)(?: ${LANGUAGE_NAME}(?: (?:uk|us|gb|united kingdom|united states|international))?)?$`,
  );

  // A site's own country picker, named by the country it stands on: Stripe's footer "United States. Choose your country".
  const COUNTRY_PICKER = /^(.{2,40}) (choose|select|change) your (country|region)( or (country|region))?$/;
  // Teamtailor's "Already working at Isio? Let’s recruit together and find your next colleague." under the form: the
  // colleagues' own sign-in ("Email address without domain").
  const EMPLOYEE_CORNER = /^already (working|work) (at|for|with)\b/;
  // A box in the site's search bar that asks nothing itself: Goldman Sachs' job search, OpenCart header search.
  const SEARCH_BAR = /(^|[^a-z])search(box|bar|input|field|form)?([^a-z]|$)/i;
  const SEARCH_NAME = /^(search|q|s|query|search[_-]?(query|term|text|input)|keywords?)$/i;
  const ASKS_ABOUT_YOU =
    /\b(your|school|universit\w*|college|institution|employer|company|degree|major|subject|city|address)\b/;
  function searchBar(desc, s) {
    if (!TEXT_KINDS.has(desc.kind) && desc.inputType !== 'search') return false;
    const ph = norm(s.placeholder || '');
    const own = norm([s.label, s.aria, s.question, s.placeholder].filter(Boolean).join(' '));
    if (SEARCH_NAME.test(s.name || '') && !ASKS_ABOUT_YOU.test(norm([s.placeholder, s.aria, s.question].join(' '))))
      return true;
    if (/^search\b/.test(ph) && !ASKS_ABOUT_YOU.test(ph)) return true;
    return SEARCH_BAR.test([s.ancestors, s.id, s.attrs, s.name].join(' ')) && !ASKS_ABOUT_YOU.test(own);
  }

  // Footer/section newsletter subscribe inputs (Supabase footer) and Shopify SMS marketing / Shop Pay phone boxes:
  // checked BEFORE fromAutocomplete so autocomplete="email"/"tel" and fallback() never pollute them.
  const NEWSLETTER_EMAIL =
    /\b(newsletter|mailing list)\b|\bsubscribe\b.{0,35}\b(newsletter|e ?mail|updates|news|offers|deals|blog|list)\b|\b(sign up|join)\b.{0,25}\b(our )?(newsletter|mailing list)\b/;
  const SMS_MARKETING_PHONE =
    /\b(text offers|sms offers|text me (with|about)|sms updates|exclusive discounts|stay up to date on new releases|save (my|this) (info|information) for a? ?faster checkout)\b|^remember me$/;
  // Everyday transactional & UI chrome traps -> classified as 'page' (leave: true, never filled or sent to AI).
  const PROMO_CODE =
    /\b(promo(tional)?|coupon|voucher|discount|gift ?card|redemption|offer|reward|referral) (code|number|no|id|pin)\b|\b(coupon|voucher|promo ?code|gift ?card)\b/;
  const COMMERCE_TRAP =
    /\b(qty|quantity|item count|number of (items|tickets|guests)|tip amount|gratuity|donation (amount|frequency)|custom amount)\b|^other amount$|\b(order|tracking|invoice|receipt|booking|reservation|confirmation|ticket|case|claim|membership|loyalty|sku|serial|part) (number|no|id|code)\b/;
  // (IntoUniversity's "Save my progress and resume later" is the form's own.)
  const CHROME_TRAP =
    /^(save my (progress|application|answers)( and (resume|continue|finish|return))?( later)?$|(dropdown to )?sort (jobs |results )?by|filter by|filter results|items per page|per page|results per page|(select |choose |change )?currency|(select a |choose a |change )?(display )?theme|appearance|color mode|dark mode|show passwords?|hide passwords?|main menu|page tools|navigation)\b/;

  // What the sign-up under a job advert sends you ("Sign up for job alerts" over Categories, Employment Type, Locations),
  // Exxon's "Select how often (in days) to receive an alert": yours to choose, and no part of the application.
  const JOB_ALERTS = /^((sign ?up|subscribe|register) (for|to) )?((receive|get|create|set up) )?(an? )?job alerts?$/;
  // The heading of a form beside the application that signs you up for something else, or sends a friend: Laing
  // O'Rourke's "Job Alerts" and "Refer a Friend", Dornan's "Join Our Talent Network!", Brevan Howard's "Get notified for
  // similar jobs", AQR's "Get Notified of Open Positions!", Binnies' "Sign up to our newsletter".
  const SIGN_UP_HEADING =
    /\b(job|vacancy|career) alerts?\b|^get notified\b|^(join|sign up (to|for)|register (for|with)) .{0,30}\btalent (network|community|pool)\b|^(our )?talent (network|community|pool)$|^refer a friend\b|\b(newsletters?|mailing list)\b/;
  // …or what it says under it: Clearsight's "Industry insights to your inbox — Subscribe to our newsletters for…",
  // Semgrep's "Stay up to date — Subscribe to our newsletter", "…we will send you a referral link for this job".
  const SIGN_UP_HELP =
    /^(sign up|subscribe|join our)\b.{0,60}\b(alerts?|newsletters?|mailing list|e ?mails? when|talent (network|community|pool))\b|\bsend you a referral link\b/;
  // An address asked for on its own, for a firm's marketing (Engineering Power Solutions' "Enter Your Work Email" over
  // "Subscribe >"): an application's e-mail box never comes alone, nor wants your work address.
  const LONE_WORK_EMAIL = /^(enter )?(your )?(work|business|company|corporate) e ?mail( address)?$/;
  // What stands beside the keywords in a job search: Leonardo's "Enter Location", Slaughter and May's "Postcode" and
  // "Distance", Balfour Beatty's "Choose a career area" and "Enter your town/city", RSM's "Job level" and "Country".
  const SEARCH_BESIDE =
    /^(select |choose |enter |any |all )?(an? |your |the )?(job |career |employment |work |contract |experience |business )?(areas?|categor(y|ies)|levels?|types?|locations?|countr(y|ies)|regions?|town|city|town city|town or city|post ?code|zip( code)?|distance|radius|teams?|departments?|disciplines?|sectors?|functions?|divisions?|offices?|salary|experience|programmes?)$/;
  // Arctic Lake's "Security Check * 2 × 4 =": a sum that keeps robots out, yours to do.
  const SUM_CHECK =
    /^(security|anti ?spam|spam|captcha) (check|question|sum)( \d+)*$|^what (is|s) \d+ (plus |minus |times |x )?\d+$/;
  // Languages as they call themselves, for a language picker's list ("English | 日本語", "Afrikaans | azərbaycan | …").
  const ENDONYM =
    /^(english|afrikaans|bahasa .+|bosanski|catala|cestina|cymraeg|dansk|deutsch|eesti|espanol|euskara|filipino|francais|gaeilge|galego|hrvatski|islenska|italiano|latviesu|lietuviu|magyar|melayu|nederlands|norsk( .+)?|polski|portugues( .+)?|romana|shqip|slovencina|slovenscina|suomi|svenska|tieng viet|turkce|azerbaycan|kiswahili|ozbek.*)\b/;

  const LIST_MENU =
    /^(departments?|locations?|offices?|teams?|categor(y|ies)|remote|(job|work|employment|contract) (types?|categor(y|ies)|levels?)|levels?|term|region|country)$/;

  const ALL_OF_THEM =
    /^\W*(any|all) (disciplines|locations|departments|offices|teams|categories|regions|countries|levels)\W*$/i;

  /** A list of languages in their own words, under nothing that asks about you: the page's own language. */
  function languagePicker(options, said) {
    const names = (options || []).map((o) => String(o.text || '').trim()).filter(Boolean);
    const native = names.filter((t) => ENDONYM.test(norm(t)) || (/\p{L}/u.test(t) && !/[a-z]/i.test(t)));
    if (native.length < 2 || native.length / names.length < 0.7) return false;
    return (
      names.length > 9 ||
      !said ||
      new RegExp(`^((select|choose|change) )?((a|your|the) )?((site|page|display) )?language$|^${LANGUAGE_NAME}$`).test(
        said,
      )
    );
  }

  /**
   * A control of the page itself, around or instead of the form: a chatbot's box ("Chatbot User Input box with Send
   * button"), a job list's filters ("Placement (16 Results)", Veeva's "Show remote jobs only"), a language picker, a
   * cookie banner's "Reject". A box the form requires is never one.
   */
  function pageOwn(desc, s, said) {
    if (desc.kind === 'file' || desc.required) return false;
    if (/^chat ?bot (user )?input\b/.test(said) || /chatbot.*input/i.test(s.id || '')) return true;
    if (TEXT_KINDS.has(desc.kind)) return /^keywords?$/.test(said);
    const texts = (desc.options || []).map((o) => String(o.text || '').trim()).filter(Boolean);
    if (languagePicker(desc.options, said)) return true;
    // Paylocity's "Fill out application with my resume", a job board's "Create profile from CV".
    if (
      desc.kind === 'checkbox' &&
      (F().AUTOFILL_UPLOAD.test(said) || /^create (a |my )?profile from (your |my )?(cv|resume)\b/.test(said))
    )
      return true;
    // A job list's own menus: "Departments" [Any Department | …], "Locations" [All | Boston, US | …].
    if (desc.kind !== 'checkbox' && /^(any|all)\b/i.test(texts[0] || '') && LIST_MENU.test(said)) return true;
    // One with no label but its first options: "Discipline | ---All disciplines--- | …" (Binnies), and Teamtailor's map
    // of its offices ("Select location").
    if (!said && texts.slice(0, 2).some((t) => ALL_OF_THEM.test(t))) return true;
    if (/^locations map select\b/.test(norm(s.id))) return true;
    if (desc.kind === 'checkbox' && /^(reject( all)?( cookies)?|high contrast\b.*)$/.test(said)) return true;
    // Tick boxes with bare numbers too (WSP's "Australia (17)"), never a year ("Yes (2027)") or a dial code.
    const bare =
      desc.kind.startsWith('checkbox') &&
      !/\b(phone|dial\w*|codes?|prefix)\b/.test(norm([said, s.name, s.id].join(' ')));
    const counted = texts.filter(
      (t) =>
        (bare && /\((?!(19|20)\d\d\))\d+\)$/.test(t)) ||
        /\(\s*\d+\s*(results?|jobs?|vacanc(y|ies)|roles?)\s*\)$/i.test(t),
    ).length;
    if (counted && counted >= texts.length * 0.6) return true;
    return /\bfacets\b|\b(jobs?|search|results?|vacanc(y|ies))\b.{0,20}\bfilters?\b/.test(
      norm([s.section, s.ancestors, s.id].join(' ; ')),
    );
  }

  function isMarketingContactInput(desc, s) {
    if (!['email', 'tel', 'text'].includes(desc.kind)) return false;
    const own = norm([s.label, s.aria, s.question, s.placeholder, s.name, s.id, s.describedby, s.nearby].join(' '));
    const surround = norm([s.section, s.group, s.ancestors].join(' '));
    if (desc.kind !== 'tel') {
      if (NEWSLETTER_EMAIL.test(own) || /\b(newsletter|mailing list)\b/.test(surround)) return true;
      if (/\bfooter\b/.test(surround) && /\bsubscribe\b/.test(own + ' ' + surround)) return true;
    }
    if (SMS_MARKETING_PHONE.test(own) || SMS_MARKETING_PHONE.test(norm([s.section, s.group].join(' ')))) return true;
    return false;
  }

  /** Does this control sit under the heading of a sign-up beside the application (job alerts, a newsletter…)? */
  function underSignUp(desc) {
    const s = desc.signals || {};
    return (
      [s.section, s.group].some((t) => SIGN_UP_HEADING.test(norm(t).slice(0, 80))) ||
      SIGN_UP_HELP.test(norm(s.sectionHelp))
    );
  }

  /**
   * The fields of the forms beside the application, left empty as a whole: a sign-up for job alerts, a newsletter or a
   * talent network, "Refer a Friend" (your e-mail in it signs you up), and the rest of a job search's bar. `forms`: the
   * indexes of each form's fields. Marks `results` in place, `beside` where the whole form is one: what it
   * asks for is no part of what is left of yours.
   */
  function setAsideForms(descs, results, forms) {
    for (const [form, idxs] of forms) {
      const left = (list, type) =>
        list.forEach((i) => {
          if (descs[i].kind !== 'password' && (!results[i] || results[i].type !== 'page'))
            results[i] = { type, part: null, score: 1, source: 'section', beside: list.length === idxs.length };
        });
      const signUp = idxs.filter((i) => underSignUp(descs[i]));
      const mail = (i) => descs[i].kind === 'email' || (results[i] && results[i].type === 'email');
      // A page that is all one form (ASP.NET's) keeps the application its other e-mail box belongs to; a long form
      // under such a heading is an application of its own.
      if (signUp.length && signUp.length <= 14) {
        const whole = form !== '__single__' && idxs.length <= 14 && !idxs.some((i) => mail(i) && !signUp.includes(i));
        left(whole ? idxs : signUp, 'optIn');
      } else if (
        idxs.length === 1 &&
        mail(idxs[0]) &&
        // (Beltways' footer: "Join the ride" over one "Email address", its form named "Newsletter".)
        (results[idxs[0]]?.type === 'optIn' || LONE_WORK_EMAIL.test(norm(questionText(descs[idxs[0]]))))
      )
        left(idxs, 'optIn');
      const isPage = (i) => !!results[i] && results[i].type === 'page';
      const search = idxs.filter((i) => {
        const said = norm(questionText(descs[i]));
        return (
          isPage(i) &&
          (SITE_SEARCH.test(said) || /^keywords?\b/.test(said) || searchBar(descs[i], descs[i].signals || {}))
        );
      });
      if (!search.length) continue;
      const others = idxs.filter((i) => !isPage(i));
      const filters = idxs.length - others.length - search.length > 0;
      const beside = (i) =>
        !descs[i].required &&
        !['file', 'textarea', 'email', 'tel', 'password'].includes(descs[i].kind) &&
        (SEARCH_BESIDE.test(norm(questionText(descs[i]))) || (filters && descs[i].kind === 'checkbox' && !results[i]));
      if (others.length && others.every(beside)) left(others, 'page');
    }
  }

  const READER = /\bplease upload your (cv|resume)$|^upload (a|your) (cv|resume) to create your profile automatically$/;
  const ABOUT_YOU_HEADING =
    /^(please )?((tell|give) us (a (little )?(bit )?(more )?|more |something )?about (yourself|you)|about you|your details|(personal|contact) (details|information))$/;
  const NAME_INSIDE = [
    [/^(your )?(first|given) name$|^forename$/, 'name.first'],
    [/^(your )?(last|family) name$|^surname$/, 'name.last'],
    [/^(your )?(full )?name$/, 'name.full'],
  ];

  // What a written question says it doesn't want, or doesn't go by: "Tell us about yourself. Please do not include your date
  // of birth", "(do not mention your age or gender)", "We do not discriminate on grounds of gender, race or age."
  const PRIVATE_THING =
    'gender|sex|birth|age|marital|nationality|ethnic\\w*|race|religio\\w*|disabilit\\w*|sexual|photo\\w*|names?|address|phone|e-?mail';
  const NOT_WANTED = new RegExp(
    `(?<!\\b(?:you|we|i|they)\\s)\\b(?:please\\s+)?(?:do not|don[’']t|avoid|refrain from)\\s+(?:includ|mention|stat|shar|disclos|provid|giv|add|writ)\\w*\\b[^.?!()]*\\b(?:${PRIVATE_THING})\\b[^.?!()]*[.!]?`,
    'gi',
  );
  const NOT_GONE_BY =
    /[^.?!()]*\b(?:(?:do(?:es)? not|don[’']t|doesn[’']t|never|without) discriminat|equal[- ]opportunit(?:y|ies) employer|regardless of|irrespective of|without regard to)[^.?!()]*(?:[.!]|(?=\))|$)/gi;
  /** A written question without what it says it doesn't want: whole when nothing else is left of it. */
  function withoutAsides(text) {
    const rest = String(text)
      .replace(NOT_WANTED, ' ')
      .replace(NOT_GONE_BY, ' ')
      .replace(/\(\s*\)/g, ' ');
    return /[a-z]{3}/i.test(rest) ? rest.trim() : text;
  }

  /** Classify one control. Returns { type, part, score, source } or null. A written question is read without its asides. */
  function classify(desc) {
    if (!TEXT_KINDS.has(desc.kind) && desc.kind !== 'editor') return byWords(desc);
    const short = Object.entries(desc.signals || {})
      .filter(([, v]) => typeof v === 'string' && v.length > 25)
      .map(([k, v]) => [k, withoutAsides(v)])
      .filter(([k, v]) => v !== desc.signals[k]);
    return byWords(short.length ? { ...desc, signals: { ...desc.signals, ...Object.fromEntries(short) } } : desc);
  }

  /** What a control is for, by its words and its options. */
  function byWords(desc) {
    const s = desc.signals || {};
    // Marketing newsletter email boxes & Shopify SMS-offers / Remember-me phone boxes stay untouched even with
    // autocomplete="email" or autocomplete="tel".
    if (isMarketingContactInput(desc, s)) return { type: 'optIn', part: null, score: 1, source: 'page' };
    // Header / toolbar product search bars must never get filled even if adjacent labels mention "Phones".
    const asked = String(s.question || s.label || s.aria || s.nearby || '');
    const said = norm(asked || s.placeholder || '');
    if (
      SITE_SEARCH.test(said) ||
      LANGUAGE_PICKER.test(said) ||
      JTF.geo.findCountry((said.match(COUNTRY_PICKER) || [])[1] || '') ||
      EMPLOYEE_CORNER.test(norm(s.section || '')) ||
      searchBar(desc, s)
    )
      return { type: 'page', part: null, score: 1, source: 'page' };

    // An explicit employer phone label outranks an inherited autocomplete="tel". References remain private.
    if (
      ['text', 'tel'].includes(desc.kind) &&
      /^(\d+ )?(employer|company)( s)? (contact )?(phone|telephone|tel)( number| no)?$/.test(said)
    ) {
      const section = norm([s.section, s.group].join(' '));
      if (REFEREE_SECTION.test(section)) return { type: 'referee', part: null, score: 1, source: 'section' };
      if (!/\bemployer\b/.test(said) && !SECTION_HEADINGS.exp.test(section)) return null;
      return { type: 'exp.employerPhone', part: null, score: 1, source: 'rule' };
    }
    if (
      !/\b(name|e ?mail|phone)\b/.test(said) &&
      (JOB_ALERTS.test(norm(s.section)) || JOB_ALERTS.test(norm(s.group)) || /\bsave ?search\b/.test(norm(s.ancestors)))
    )
      return { type: 'optIn', part: null, score: 1, source: 'section' };
    if (pageOwn(desc, s, said)) return { type: 'page', part: null, score: 1, source: 'page' };
    if (SUM_CHECK.test(said)) return { type: 'securityCheck', part: null, score: 1, source: 'rule' };
    const ac = fromAutocomplete(desc);
    // Generic browser hints do not distinguish an alternate email or hometown from current contact details.
    const specificContact =
      /\b((alternate|alternative|secondary|additional|backup|second|other) e ?mail|home ?town)\b/.test(said);
    if (
      specificContact &&
      /\b(references?|referees?|emergency|guardian|parent|friend|colleague|supervisor|manager|employer|recruiter|spouse|partner|child|beneficiary)\b/.test(
        norm([s.section, s.group, s.label, s.aria, s.name, s.id].join(' ')),
      )
    )
      return { type: 'referee', part: null, score: 1, source: 'section' };
    if (ac && !specificContact) return refine(ac, desc);

    // Tally names the first box after a heading by that heading: "Tell us a bit more about yourself" over boxes that say
    // "First Name", "Last Name", "Email" inside. In a box of one line, what it says inside is what goes in it.
    if (desc.kind === 'text' && ABOUT_YOU_HEADING.test(said)) {
      const inside = NAME_INSIDE.find(([re]) => re.test(norm(desc.placeholderRaw || s.placeholder || '')));
      if (inside) return { type: inside[1], part: null, score: 1, source: 'rule' };
    }

    const signals = signalTexts(desc);
    // "Citizen or permanent resident of Cuba, Iran, North Korea, or Syria" among the options: a sanctions question,
    // whatever it says ("If you selected a response other than none of the above…" too).
    if (sanctionsOptions(desc)) return { type: 'compliance.sanctions', part: null, score: 1, source: 'options' };
    // "Do any of the following apply to you?" over declarations and a "None of these apply to me".
    if (DECLARATION_KINDS.includes(desc.kind) && declarationList(desc.options))
      return { type: 'compliance.declarations', part: null, score: 1, source: 'options' };
    // Commerce & UI chrome traps: promo/coupon/gift-card codes, cart quantity, tips/donations, order/tracking/SKU
    // numbers, sort/filter/currency/theme/show-password/tools controls -> page (leave: true).
    if (
      desc.kind !== 'file' &&
      (((TEXT_KINDS.has(desc.kind) || desc.kind === 'number') &&
        PROMO_CODE.test(said) &&
        !/\b(employee referral|referral name|who referred)\b/.test(said)) ||
        (COMMERCE_TRAP.test(said) &&
          !/\b(salary|compensation|wage|pay expectation|account name|username)\b/.test(said)) ||
        CHROME_TRAP.test(said) ||
        (desc.kind === 'checkbox' && /^(tools|show|hide|menu|main menu|dark mode|light mode)$/.test(said)))
    )
      return { type: 'page', part: null, score: 1, source: 'page' };
    // The question's first sentence: Isio's "…confirm which university you are currently studying… If your university
    // if not listed, select other." asks for the university; the instruction after it is no follow-up.
    const head = asked.split(/\?|\.\s/)[0];
    if (OTHER_FOLLOW_UP.test(norm(head.split(' ').length >= 4 ? head : asked))) return null;
    // A Yes/No question is never answered with a name, a school or a link.
    const lead = String(s.question || s.label || s.aria || '');
    const yesNoAsked = YES_NO_QUESTION.test(norm(lead)) || YES_NO_QUESTION.test(focusOf(lead));
    const yesNo = yesNoOptions(desc) || yesNoAsked;
    const byType = new Map();
    const ruledOut = new Set();
    let best = null;
    // A receipt for the reference instructions sits immediately before the referee's own details: D.A. Davidson's lone "I have
    // read this" under "Please provide professional references below", which its radio may or may not carry as its question.
    // Only the explicit reading caption qualifies, and it still follows the acknowledgement setting.
    if (
      ['radio', 'select', 'checkbox', 'checkboxes'].includes(desc.kind) &&
      /^((please )?(provide|list|enter) (your )?(professional |personal )?references below|i have read this)$/.test(
        said,
      ) &&
      desc.options?.length === 1 &&
      norm(desc.options[0].text) === 'i have read this'
    )
      return { type: 'consent', part: null, score: 1, source: 'options' };
    // A referee's or another person's details from id/section (Dayforce's "References", "Emergency Contact"):
    // recognised, and left for you (never your own, nor the AI's guess). Field-level other-person scoping runs in plan().
    if (
      desc.kind !== 'file' &&
      !EEO_OR_COMPLIANCE_GUARD.test(said) &&
      (REFEREE_ID.test(norm([s.id, s.name].filter(Boolean).join(' '))) ||
        [s.section, s.group].some((t) => REFEREE_SECTION.test(norm(t))))
    )
      return { type: 'referee', part: null, score: 1, source: 'section' };
    // A clearance or residency preamble can name a different country. A direct final citizenship question
    // with Yes/No options stands on its own, including when the page uses a checklist for those two answers.
    if (
      (yesNoOptions(desc) || !(desc.options || []).length) &&
      LIST_KINDS.includes(desc.kind) &&
      /\b(citizen(ship)?|national)\b/i.test(asked)
    ) {
      const last = norm(U.cleanLabel(asked, 2000).split(SENTENCE_END).at(-1));
      // General Matter's "Clearance Eligibility: … To help us assess your clearance eligibility, are you a US citizen?" and
      // "Can you confirm that you are currently a US Citizen?" ask it at the end of a sentence.
      const direct =
        last.match(/^are you an? (.{2,40}) (citizen|national)$/) ||
        last.match(
          /\b(?:are you|(?:confirm|state) (?:that |if |whether )?you are) (?:currently |presently )?an? ((?:\w+ ){0,3}\w+) (citizen|national)$/,
        );
      // Hypersonica's "…Do you currently hold EU or Nato Citizenship?".
      const held = last.match(/^do you (?:currently )?(?:hold|have|possess) (?:an? )?((?:\w+ ){1,3})citizenship$/);
      if (
        (direct && JTF.geo.findCountry(direct[1])) ||
        (held && (JTF.geo.findCountry(held[1].trim()) || /^((eu|eea|nato|or) )+$/.test(held[1])))
      )
        return { type: 'citizen', part: null, score: 1, source: 'rule', focus: last };
    }
    // General Matter's "Citizenship Status" [Yes, I am currently a US Citizen | No, I am not a US Citizen]: what the
    // options say is the question.
    const stated =
      LIST_KINDS.includes(desc.kind) && /\b(citizen(ship)?|national(ity)?)\b/.test(said) && citizenSaid(desc);
    if (stated) return { type: 'citizen', part: null, score: 1, source: 'options', focus: stated };
    for (const rule of F().RULES) {
      if (!kindAllowed(rule, desc)) continue;
      // A strong signal naming something else ("cover letter" on an "Attach" button) rules this type out, unless what
      // the control visibly says names this type too ("Resume/CV/Transcripts" over a note about transcripts).
      if (
        rule.notAny &&
        signals.some((s) => s.weight >= 0.6 && rule.notAny.test(s.text)) &&
        !(rule.unlessAny && signals.some((s) => s.weight >= 0.75 && rule.unlessAny.test(s.text)))
      ) {
        ruledOut.add(rule.type);
        continue;
      }
      let score = 0;
      let hits = 0;
      let hitText = '';
      let hitFocus = '';
      let hitKey = '';
      for (const s of signals) {
        if (!rule.re.test(s.text) || (rule.not && rule.not.test(s.text))) continue;
        // Only in a long question's preamble, not in what it asks: half as telling, and never a short answer.
        const preamble = !!s.focus && !rule.re.test(s.focus);
        // A list's options settle it ("…U.S. export controls… A United States citizen or national / None…"); a box
        // has only the words, unless they ask for a link to your profile (Netcraft's "…share either a URL to your
        // website or GitHub profile…").
        const asksLink = LINK_TYPE.test(rule.type) && LINK_ASKED.test(s.text);
        if (preamble && PREAMBLE_NEVER(rule.type) && !desc.options && !asksLink) continue;
        const weight = preamble ? s.weight / 2 : s.weight;
        hits++;
        if (weight > score) {
          score = weight;
          hitText = s.text;
          hitFocus = !preamble ? s.focus : '';
          hitKey = s.key;
        }
      }
      if (!hits) continue;
      if (rule.test && !rule.test(desc, hitText)) continue;
      // An essay box ("Do you have coding experience? … GitHub links welcomed", "Think of something in
      // your academic life…") wants an answer, not a name, school or URL.
      // A grade asked in full in a text area is still a grade ("What is your cumulative undergraduate (Bachelor) GPA on
      // the scale used by your local school/university?", Phenom's text questions).
      const gradeAsked =
        rule.type === 'edu.gpa' && /^(what (is|was) your|please (state|provide|enter)( your)?)\b/.test(hitText);
      // So is a link to your profile it asks for in so many words (Netcraft's "Please provide a sample of your code. You
      // may share either a URL to your website or GitHub profile…"), not PDT's "Are you especially proud of any GitHub
      // repositories or personal projects? We'd welcome links.", which wants the projects.
      const linkAsked = LINK_TYPE.test(rule.type) && LINK_ASKED.test(hitText);
      // And the place you studied (Capgemini's "Which university did you attend or are currently attending for your
      // undergraduate degree?").
      const nameAsked = /^(which|what) (university|school|college|institution)\b/.test(hitText);
      // And where you heard (Mountain Warehouse's "How did you hear about our Year in Industry placement opportunity? If
      // you saw the vacancy advertised through your university, please specify…"), when that is all it asks.
      const sourceAsked =
        rule.type === 'job.referralSource' &&
        /^(how|where) did you (first )?(hear|find|learn)\b/.test(hitText) &&
        !/\b(why|what (interests?|attract\w*|makes?|motivat\w*|do you))\b/.test(hitText);
      // And Lever Zoox's "What is your preferred first name and last name? If your legal ... you do not need to respond."
      // Akuna's "What is your legal first name? (Please also ensure that you input…)", and its "Do you have a preferred
      // name, other than the name indicated above? If yes, please indicate that name below.".
      const askWords = (/^name\./.test(rule.type) && hitFocus ? hitFocus : hitText)
        .replace(rule.type === 'name.preferred' ? / if (yes|so) .*$/ : '', '')
        .split(' ').length;
      if (
        desc.kind === 'textarea' &&
        SHORT_VALUE.test(rule.type) &&
        askWords > 12 &&
        !gradeAsked &&
        !linkAsked &&
        !nameAsked &&
        !sourceAsked
      )
        continue;
      // "Inizio offers a full suite of services… have you interviewed with another agency? If so, provide agency
      // name" is never your name, whatever the box.
      if (/^name\.(?!pronunciation)/.test(rule.type) && askWords > 14) continue;
      // "…please outline your current right to work status, visa type and expiry date" wants more than "No".
      if (desc.kind === 'textarea' && YES_NO_TYPES.test(rule.type) && EXPLAIN.test(hitText)) continue;
      const linkBox = LINK_TYPE.test(rule.type) && !desc.options && LINK_KINDS.includes(desc.kind);
      // Isio's "Do you have a name you would prefer to use?" in a text box wants the name, not a yes or no.
      const nameBox = rule.type === 'name.preferred' && TEXT_KINDS.has(desc.kind) && !yesNoOptions(desc);
      if (yesNo && NEVER_YES_NO.test(rule.type) && !linkBox && !nameBox) continue;
      // "AI policy … our tools" with Yes / No options is not a list of skills; "Are you fluent in French?" is.
      if (rule.type === 'skills' && yesNoOptions(desc)) continue;
      // "Are you available for an interview next week? Yes / No" names no slot to tick; "Is email OK?" no method.
      if ((rule.type === 'job.availability' || rule.type === 'contact.preference') && yesNoOptions(desc)) continue;
      if (rule.type === 'languages' && yesNoOptions(desc) && !F().languagesNamed(hitText).length) continue;
      score += 0.05 * (hits - 1);
      const candidate = {
        type: rule.type,
        part: rule.part || null,
        score,
        source: 'rule',
        rule,
        key: hitKey,
        inverted: !!rule.inverted,
      };
      const prev = byType.get(rule.type);
      if (!prev || score > prev.score) byType.set(rule.type, candidate);
      if (!best || score > best.score + 1e-9) best = candidate;
    }
    // A word in the help text or a wrapper's id alone ("…your university's policy…") is not enough.
    // Nor is the box's own type when a strong signal ruled it out ("Alternative phone number" in a tel box).
    if (!best || best.score < MIN_SCORE || (best.score < ANCESTOR_ONLY && !F().DATE_TYPES.has(best.type))) {
      const fb = fallback(desc);
      return refine(fromOptions(desc) || (fb && !ruledOut.has(fb.type) ? fb : null), desc);
    }
    // "What did you receive in your undergraduate degree? First / Upper second / …" asks for the class.
    if (['edu.degree', 'edu.level', 'edu.gpa'].includes(best.type) && looksLikeDegreeClasses(desc.options))
      return refine({ type: 'edu.classification', part: null, score: best.score, source: 'options' }, desc);

    // Oxford Economics' "What degree are you currently studying?" [Economics | Other Economics-related degree | Non-Economics
    // degree]: what it is in, where no option says a level.
    if (
      best.type === 'edu.degree' &&
      F().listsSubjects(desc.options) &&
      !desc.options.some((o) => degreeGroup(norm(o.text)))
    )
      return refine({ type: 'edu.field', part: null, score: best.score, source: 'options' }, desc);

    // A generic date whose own help says whose it is (Teamtailor's "Start Date", then "Please indicate the earliest
    // date you would be available to start with us."): that one.
    if (best.type.startsWith('gen.')) {
      const own = [...byType.values()].find(
        (c) => c.key === 'describedby' && F().DATE_TYPES.has(c.type) && !c.type.startsWith('gen.'),
      );
      if (own) best = { ...own, score: best.score };
    }
    // "Name" labels a first/last pair more often than a full-name box: let specifics win.
    // Never let a street-address example placeholder ("185 Berry Street Suite 550") steal address.line1 to line2.
    if (best.rule.yieldsTo) {
      for (const type of best.rule.yieldsTo) {
        const alt = byType.get(type);
        if (
          alt &&
          alt.score >= 0.5 &&
          !(
            best.type === 'address.line1' &&
            type === 'address.line2' &&
            alt.key === 'placeholder' &&
            ['label', 'question', 'aria', 'name'].includes(best.key)
          )
        ) {
          best = alt;
          break;
        }
      }
    }
    const res = { type: best.type, part: best.part, score: best.score, source: best.source };
    if (best.inverted) res.inverted = true;
    return refine(res, desc);
  }

  // A statement about you ("Citizen or permanent resident of…"), never an ethnicity's "Middle Eastern (e.g. Iranian,
  // Syrian…)".
  const ABOUT_YOU_STATEMENT = /\b(citizen\w*|nationals?|nationality|residen\w*|located|live|living|passports?)\b/;

  // What a statement in a list of declarations can be ("You are currently serving as a Government Official…"): a Yes /
  // No question the profile answers.
  const DECLARATIONS = new Set([
    'compliance.government',
    'compliance.relatives',
    'compliance.previouslyEmployed',
    'compliance.previouslyApplied',
    'compliance.criminal',
    'compliance.regulatory',
  ]);
  const DECLARATION_KINDS = ['checkboxes', 'radio', 'select', 'combo', 'combobox'];
  const YES_NO = [
    { text: 'Yes', value: 'Yes' },
    { text: 'No', value: 'No' },
  ];

  /**
   * A list of declarations with its "None of these apply to me" (Oracle's "Do any of the following apply to you?"):
   * { statements: [{ i, text, type }], none: { i, text } }, every other option reading as one of DECLARATIONS when
   * asked as a Yes / No question. Null otherwise.
   */
  function declarationList(options) {
    const opts = (options || [])
      .map((o, i) => ({ i, text: String((o && o.text) || ''), n: norm(o && o.text) }))
      .filter((o) => o.n && !isPlaceholder(o.n));
    if (opts.length < 2 || opts.length > 12) return null;
    const nones = opts.filter((o) => NONE_OPTION.test(o.n));
    if (nones.length !== 1) return null;
    const statements = [];
    for (const o of opts) {
      if (o === nones[0]) continue;
      // "Yes", "Other", "Prefer not to say": answers, not statements.
      if (o.n.split(' ').length < 5) return null;
      const r = classify({
        kind: 'radio',
        inputType: 'radio',
        autocomplete: '',
        maxLength: 0,
        placeholderRaw: '',
        options: YES_NO,
        signals: { question: o.text },
      });
      if (!r || !DECLARATIONS.has(r.type)) return null;
      statements.push({ i: o.i, text: o.text, type: r.type });
    }
    return statements.length ? { statements, none: { i: nones[0].i, text: nones[0].text } } : null;
  }

  /** A choice whose options are sanctions statements (each names two sanctioned places, and who you are there). */
  function sanctionsOptions(desc) {
    if (!F().KINDS.CHOICE.includes(desc.kind) && desc.kind !== 'checkbox') return false;
    return (desc.options || []).some((o) => {
      const n = norm(o.text);
      return F().TWO_SANCTIONED_PLACES.test(n) && ABOUT_YOU_STATEMENT.test(n);
    });
  }

  // UK degree classes and their usual spellings.
  const DEGREE_CLASS =
    /^(first|1st|upper second|lower second|second|2 ?[1i]|2 ?2|2 ?ii|third|3rd|distinction|merit|pass)\b|\b(first|second|third) class\b|\bclass honours\b|\b(upper|lower) second$/;

  // Ordinals of something else: "1st June 2027", "First choice", "2nd preference", "Second year", "Third round".
  const OTHER_ORDINAL =
    /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?|choice|preference|priority|option|round|stage|week|half|quarter|term|semester|year|time|place|rank(ed|ing)?)\b/;

  function looksLikeDegreeClasses(options) {
    const opts = (options || []).filter((o) => !isPlaceholder(norm(o.text)));
    const isClass = (t) => DEGREE_CLASS.test(t) && !OTHER_ORDINAL.test(t);
    return opts.length >= 2 && opts.filter((o) => isClass(norm(o.text))).length / opts.length >= 0.5;
  }

  // Required application instructions, legal notices and visa process notices with a separate receipt caption.
  const APPLICATION_NOTICE =
    /\b(applications? (will be|are) reviewed|important please read|it is unlawful|under (\w+ ){1,3}law|may be a need to (apply for and )?obtain a work visa)\b/;

  /**
   * A control no wording identified, recognised by what it offers: a single "I acknowledge"
   * (an acknowledgement), "Male / Female / …" (gender), "First / 2:1 / 2:2" (degree class).
   */
  function fromOptions(desc) {
    const opts = (desc.options || []).filter((o) => !isPlaceholder(norm(o.text)));
    if (!opts.length) return null;
    const make = (type) => ({ type, part: null, score: 0.5, source: 'options' });
    // Lever supplies the notice as the question and "I have read this" as a separate checkbox caption.
    // A bare Yes, an optional choice or a declaration about the applicant is not a receipt of a notice.
    if (desc.kind === 'checkbox') {
      if (
        !desc.required ||
        opts.length !== 1 ||
        !/^(acknowledged|i (understand|have read this|acknowledge))$/.test(norm(opts[0].text))
      )
        return null;
      const prompt = questionText(desc);
      const notice = norm(prompt);
      if (
        prompt.includes('?') ||
        !APPLICATION_NOTICE.test(notice) ||
        /\b(i|my|applicants? only|residents? only|you (must|agree|confirm|certify|attest|have|will))\b/.test(notice) ||
        Object.values(desc.signals || {}).some((s) => F().isOptIn(s))
      )
        return null;
      return make('consent');
    }
    // After filtering out a disabled No, a bare Yes is still an answer to a question.
    if (opts.length === 1 && canonicalOf(opts[0].text) === 'yes') {
      const text = norm(opts[0].text);
      if (F().isOptIn(text)) return make('optIn');
      if (F().isAcknowledgement(text) || /^(agreed?|accept(ed)?|confirm(ed)?|understood)$/.test(text))
        return make('consent');
    }
    const canon = opts.map((o) => canonicalOf(o.text));
    if (canon.includes('male') && canon.includes('female')) return make('eeo.gender');
    // RBC's "Which of the following best describes you?" [Asian or Pacific Islander | Black or African American | Hispanic
    // or Latino | …]: monitoring, whatever it calls itself, so never the AI's.
    if (
      opts.length >= 3 &&
      opts.filter((o) => F().parseEthnicity(o.text)?.group).length >= Math.max(3, opts.length / 2)
    )
      return make('eeo.race');
    // "United Kingdom (+44)", "United States (+1)"…: a dial code (Jane Street's picker beside the number has no label).
    if (looksLikePhoneCodes(opts)) return make('phone.countryCode');
    if (looksLikeDegreeClasses(opts)) return make('edu.classification');
    // Maven asks which statement applies without naming the subject in the question.
    if (
      opts.some((o) => /^i am currently undertaking higher education\b/.test(norm(o.text))) &&
      opts.some((o) => /^i have graduated from higher education$/.test(norm(o.text)))
    )
      return make('edu.studyStatus');
    return null;
  }

  const MONTH_WORD = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/;

  /** For date-ish fields, is this box only the month, the year or the day? */
  function detectPart(desc) {
    const opts = (desc.options || []).filter((o) => !isPlaceholder(norm(o.text)));
    if (opts.length >= 3) {
      const texts = opts.map((o) => norm(o.text));
      const share = (re) => texts.filter((t) => re.test(t)).length / texts.length;
      if (share(/^(19|20)\d{2}$/) >= 0.8) return 'year';
      if (
        opts.length <= 13 &&
        texts.filter((t) => (MONTH_WORD.test(t) && !/\b(19|20)\d{2}\b/.test(t)) || /^(0?[1-9]|1[0-2])$/.test(t))
          .length /
          texts.length >=
          0.8
      )
        return 'month';
      if (opts.length >= 28 && share(/^(0?[1-9]|[12]\d|3[01])$/) >= 0.8) return 'day';
    }
    const s = desc.signals || {};
    // A month picker's box ("Start month", its prompt "Select month") takes the month of a year, not just the month.
    if (desc.kind === 'text' && MONTH_PROMPT.test(norm(desc.placeholderRaw || s.placeholder))) return null;
    // "A 3 month placement" or "2 years" is a duration, not a month or year box.
    const text = [s.label, s.aria, s.placeholder, s.name, s.id, s.attrs, s.nearby, s.title]
      .map((t) => norm(t).replace(/\b\d+ (months?|years?|days?)\b/g, ''))
      .join(' | ');
    // A date picker's box ("Pick date..." under Ashby's "Expected Graduation Year") takes a whole date: June 2027,
    // not 1 January.
    if (/\b(pick|select|choose) (a )?date\b/.test(norm(desc.placeholderRaw || s.placeholder))) return null;
    // A whole date's format: Microsoft Forms' "Please input date (M/d/yyyy)", "d.m.yyyy", "yyyy-m-d", "m/yyyy".
    if (/\b(m{1,2} d{1,2}|d{1,2} m{1,2}) y{2,4}\b|\by{4} m{1,2} d{1,2}\b|\bm{1,2} y{4}\b/.test(text)) return null;
    const hasMonth = /\bmonth\b|\bmm\b|\bmonat\b|\bmes\b|\bmois\b/.test(text);
    const hasYear = /\byear\b|\byyyy\b|\byy\b|\bjahr\b|\bano\b|\bannee\b/.test(text);
    const hasDay = /\bday\b|\bdd\b/.test(text);
    if (hasMonth && !hasYear) return 'month';
    if (hasYear && !hasMonth) return 'year';
    if (hasDay && !hasMonth && !hasYear) return 'day';
    return null;
  }

  function looksLikePhoneCodes(options) {
    const opts = (options || []).filter((o) => !isPlaceholder(norm(o.text)));
    if (opts.length < 3) return false;
    return opts.filter((o) => /\+\s?\d{1,4}\b/.test(o.text)).length / opts.length >= 0.6;
  }

  // Lists that can hold one acknowledgement to pick (a lone checkbox is the acknowledgement rule's own).
  const CHOICE_ACK_KINDS = new Set(['select', 'radio', 'combo', 'combobox']);

  function refine(r, desc) {
    if (!r) return null;
    if (F().DATE_TYPES.has(r.type) && !r.part) r.part = detectPart(desc);
    // Each of a language entry's Reading, Speaking, Writing… is a box of its own: another one is no next entry.
    if (r.type === 'lang.level' && !r.part) r.part = norm(questionText(desc));
    // A question or a section that names its language ("How well do you speak French?", "German" over Reading and
    // Writing) is about that one, wherever it comes in your list.
    if (/^lang\./.test(r.type)) {
      const s = desc.signals || {};
      const named = [questionText(desc), s.section].map((t) => F().languagesNamed(norm(t))).find((l) => l.length);
      if (named && named.length === 1) r.language = named[0][0].toUpperCase() + named[0].slice(1);
    }
    // A "prefix" picker beside the number under "Phone number" (Ant Design's docs name it "prefix") is the dial code,
    // not a title like "Mr".
    // A picker of dial codes beside the number box, under "Phone": the code, not the number.
    if (r.type === 'phone' && /^(select|combo|combobox)$/.test(desc.kind) && looksLikePhoneCodes(desc.options))
      r.type = 'phone.countryCode';
    if (
      (r.type === 'address.country' || r.type === 'nationality' || r.type === 'name.prefix') &&
      (looksLikePhoneCodes(desc.options) ||
        /\b(phone|mobile|tel|telephone|cell)\b/.test(norm((desc.signals || {}).group)))
    )
      r.type = 'phone.countryCode';
    // "Employment eligibility status" offering "Yes, will require firm sponsorship" / "No. already has permanent work
    // authorization" (Aquatic): its options answer whether you need sponsoring, whatever the label says. Not "Yes, but I
    // will need visa sponsorship in the future" beside a plain "No, I can't legally work in the US" (circleback).
    const said = (desc.options || []).map((o) => norm(o.text));
    if (
      r.type === 'job.authorized' &&
      said.some((t) => /^yes\b.*\b(require|need)\w*\b.*\bsponsor/.test(t) && !DOES_NOT_NEED.test(t)) &&
      said.some(
        (t) =>
          /^no\b.*\b(already|have|has|hold|holds)\b.*\b(authori[sz]ation|authori[sz]ed|right to work|permit)\b/.test(
            t,
          ) && !/\b(not|don t|cannot|can t)\b/.test(t),
      )
    )
      r.type = 'job.sponsorship';
    // A requirement whose one answer acknowledges it (Accenture's "…You must live within commutable distance of your
    // assigned office…" [Yes, I understand]) is an acknowledgement; "I confirm that I will graduate in 2027" is still
    // your date, and a legal or diversity question still yours to answer from your profile.
    const offered = said.filter((t) => t && !isPlaceholder(t));
    if (
      CHOICE_ACK_KINDS.has(desc.kind) &&
      offered.length === 1 &&
      F().isAcknowledgement(offered[0]) &&
      !['edu.end', 'job.startDate', 'optIn'].includes(r.type) &&
      !/^(compliance\.|eeo\.)/.test(r.type)
    )
      Object.assign(r, { type: 'consent', part: null });
    if (
      desc.kind === 'email' &&
      !EMAIL_TYPES.has(r.type) &&
      !['optIn', 'referee', 'page', 'contact.other'].includes(r.type)
    )
      r.type = 'email';
    // A "Passcode" box is often type="password" (SuccessFactors): the emailed code, not your password.
    if (desc.kind === 'password' && !r.type.startsWith('account.pass') && r.type !== 'otp') r.type = 'account.password';
    return r;
  }

  /* ----------------------------------------------------------- custom answers */

  // On the normalised heading; "A-level" only when written with a capital A ("Select a level" is not one).
  const SCHOOL_SECTION =
    /\b(high school|secondary (school|education|qualifications?)|sixth form|i?gcses?|highers|international baccalaureate|ib diploma|pre u)\b/;
  const A_LEVELS = /\bA[- ]?[Ll]evels?\b|\bA-?LEVELS?\b/;

  /**
   * The human question a control asks, for custom answers and the learn feature. A box under a school-level
   * heading asks about that level: "Subject" under "A-levels" is "A-levels: Subject".
   */
  function questionText(desc) {
    const s = desc.signals || {};
    const q = U.cleanLabel(wholeQuestion(desc)).replace(QUESTION_NUMBER, '');
    if (s.section && (SCHOOL_SECTION.test(norm(s.section)) || A_LEVELS.test(s.section)) && !F().eduLevelOf(norm(q)))
      return U.cleanLabel(`${s.section}: ${q}`);
    return q;
  }

  /** …with nothing cut from a long one. */
  function wholeQuestion(desc) {
    const s = desc.signals || {};
    return s.question || s.label || s.aria || s.nearby || s.placeholder || s.title || '';
  }

  const ENQUIRY_KIND =
    /^(what is |select |choose )?(the |your )?((type|nature|subject|reason) (of|for) (your |the )?(e|i)nquiry|(e|i)nquiry (type|subject|reason|category)|reason for (contact|contacting us|getting in touch))$/;
  const A_MESSAGE = /^(your |a )?(message|comments?)( to us)?$/;
  // Hearing from them again, by post or by advert: Pinpoint's "In order to contact you with future jobs that you may be
  // interested in…", Point72's "…to deliver advertisements or direct messages…", Mountain Warehouse's "…keep your data so
  // that we can contact you with any future roles", Ashby's "Do you agree to allow BlockTech to contact you about job
  // opportunities for up to 1 year?" under "Data Consent".
  const HEAR_AGAIN =
    /\b(contact(ing)?|e ?mail(ing)?|messag(e|ing)|notify(ing)?|inform(ing)?|tell(ing)?|approach(ing)?) you (\w+ ){0,2}(with|about|regarding|for|of) (\w+ ){0,3}((future|other|new|similar|upcoming|suitable) (\w+ ){0,2}(jobs?|roles?|vacanc(y|ies)|opportunit(y|ies)|positions?|openings?|careers?|program(me)?s?|events?)|(job|career|employment|work) (opportunities|openings|vacancies))\b|\b(deliver|send|receive|show)\b.{0,40}\b(advert\w*|direct messages?|marketing|newsletters?)\b/;
  // …but not where they say they won't, nor of a box of its own ("…if you opt in below").
  const WONT = /\b(not|never|won t|without)( \w+){0,6} $/;
  const OTHER_BOX = /\bif you (opt in|(choose|decide) to|(also )?(tick|check|select) (the|that|another))\b/;
  // A notice that says it doesn't, or that it would ask you apart, asks nothing of the kind: "We will never use your data for
  // marketing", "…with your separate consent, keep your details in our talent pool".
  const NOT_THIS =
    /\b(we|they|it|data|details|information|cv|resume) ((will|do|does|shall|are|is|would|can) (not|never)|won t|don t|never|cannot)\b|\bnot be (used|shared|passed|sold)\b|\bseparate(ly)? (\w+ )?(consent|permission|ask\w*|opt in)\b|\b(ask|seek|asked for|obtain) (you |for )?(your )?(\w+ )?(separate(ly)?|again)\b/;
  const I_WANT = /\b(i|je|ich) (\w+ )?(agree|consent|accept|want|wish|would like|opt in|authori[sz]e|give)\b/;
  /** Does a statement you are to agree to say, in one of its sentences, that you want to hear from them, or be kept? */
  const agreesToHear = (text) =>
    String(text || '')
      .split(/[.!?;]\s|\n|\s(?:but|however)\s/i)
      .some((t) => F().isOptIn(t) && (I_WANT.test(norm(t)) || !NOT_THIS.test(norm(t))));
  const hearAgain = (text) => {
    const m = HEAR_AGAIN.exec(text);
    return !!m && !WONT.test(text.slice(0, m.index)) && !OTHER_BOX.test(text);
  };
  const ASKS_LEAVE =
    /\bif you (are|re) happy\b|\bhappy for us\b|\bby (selecting|clicking|ticking|checking|choosing)\b|\byou (consent|agree) to\b|\b(click|tick|check) (here|the|this)\b/;
  // Optiver's and Maven's "I am NOT currently in process for another … role", beside the one that says you are.
  const IN_PROCESS =
    /\bi (am|m) (not )?(currently |already )?(in (the |a )?(process|consideration)|being considered|interviewing|under consideration)\b/;
  const DATES_OFFERED = /\b(my schedule|works? for me|suits? me|week of|weeks? commencing)\b/;

  /**
   * What a question read as a declaration really asks: 'optIn' where the words beside it say it is for hearing from them
   * again (Pinpoint's "(Required) Allow us to process your personal information."); whether you have another application
   * with them, or which of their dates suit you (Akuna's "…In the event that the August sessions fill… please select"),
   * where its options say that and agree to nothing; else 'consent'. The words beside it are read whole (desc.note, where
   * the help was cut short: Point72's comes to adverts after 240 characters), and so is the statement over a lone
   * "Acknowledge" (desc.asks).
   */
  function consentTo(desc, own) {
    const s = desc.signals || {};
    if (agreesToHear(desc.asks)) return 'optIn';
    const beside = [desc.note || s.describedby, s.preamble, own && s.sectionHelp].filter(Boolean).join('\n');
    if (ASKS_LEAVE.test(norm(beside)) && beside.split(/[.!?;]\s|\n/).some((t) => hearAgain(norm(t)))) return 'optIn';
    const said = (desc.options || []).map((o) => norm(o.text)).filter((n) => !isPlaceholder(n));
    if (said.length < 2) return 'consent';
    if (said.every((n) => IN_PROCESS.test(n))) return 'job.otherApplications';
    return said.filter((n) => DATES_OFFERED.test(n)).length > 1 ? 'job.alternativeDates' : 'consent';
  }

  /**
   * What the page says about a control besides its question: the help text it points to (aria-describedby) and the
   * instructions under its section's heading ("If your school/university uses a GPA system… Otherwise, provide your
   * overall result in your school/university's grading system" under Workday's "Education"), and the rest of a long
   * question read line by line (`preamble`: the paragraphs around what it asks).
   */
  function helpText(desc) {
    const s = desc.signals || {};
    return U.cleanLabel([s.describedby, s.preamble, s.sectionHelp].filter(Boolean).join(' '), 600);
  }

  // Stopwords stripped when comparing saved Q&A questions semantically (Tier 2).
  // prettier-ignore
  const CUSTOM_STOPWORDS = new Set([
    'a', 'an', 'the', 'of', 'and', 'or', 'in', 'on', 'for', 'to', 'with', 'at', 'by', 'from', 'into', 'as',
    'is', 'are', 'am', 'be', 'was', 'were', 'been', 'do', 'does', 'did', 'have', 'has', 'had',
    'will', 'would', 'could', 'should', 'can', 'may', 'might', 'must',
    'you', 'your', 'yours', 'yourself', 'i', 'my', 'me', 'we', 'us', 'our', 'it', 'its', 'they', 'their',
    'what', 'which', 'where', 'when', 'who', 'whom', 'how', 'why', 'if', 'any', 'some', 'all', 'this', 'that',
    'these', 'those', 'here', 'there', 'about', 'please', 'select', 'choose', 'pick', 'enter', 'provide',
    'specify', 'state', 'indicate', 'tell', 'give', 'share', 'list', 'write', 'describe', 'explain', 'know',
    'let', 'like', 'prefer', 'preferred', 'applicable', 'optional', 'required', 'more', 'details', 'info',
    'information', 'answer', 'response', 'question', 'field', 'value', 'also', 'just', 'only', 'very',
  ]);
  // Broad tokens that cannot carry a 1-token semantic match on their own.
  // prettier-ignore
  const GENERIC_CUSTOM_TOKEN = new Set([
    'address', 'number', 'email', 'phone', 'name', 'date', 'code', 'type', 'level', 'status', 'comment',
    'notes', 'message', 'subject', 'title', 'country', 'state', 'city', 'company', 'school', 'office',
    'location', 'requirement', 'size', 'option', 'choice', 'contact', 'person', 'account', 'profile',
    'website', 'link', 'order', 'payment', 'delivery', 'shipping', 'billing', 'emergency', 'other',
  ]);
  // Subject / polarity words: if one side names one and the other does not, Tier 2 refuses the match.
  const CUSTOM_SUBJECT_RE =
    /\b(billing|shipping|delivery|emergency|guardian|parent|spouse|partner|child|son|daughter|manager|supervisor|referee|reference|company|personal|work|home|secondary|alternate)\b/g;
  const CUSTOM_STRUCTURED_KINDS = new Set([
    'select',
    'radio',
    'checkbox',
    'checkboxes',
    'combo',
    'combobox',
    'number',
    'tel',
  ]);
  const CUSTOM_CHOICE_KINDS = new Set(['select', 'radio', 'checkboxes', 'combo', 'combobox']);

  function stemCustomToken(w) {
    if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
    if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
    if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
    if (w.length > 4 && /(?:ch|sh|x|z|s)es$/.test(w)) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
    return w;
  }

  function customTokens(text) {
    const folded = norm(text)
      .replace(/\b(?:t|tee) shirts?\b|\bshirts?\b/g, 'tshirt')
      .replace(/\be mails?\b/g, 'email')
      .replace(/\btime zones?\b/g, 'timezone')
      .replace(/\bco workers?\b/g, 'coworker')
      .replace(/\bsub ?contractors?\b/g, 'subcontractor')
      .replace(/\bdiet(?:ary)?\b/g, 'dietary')
      .replace(/\ballerg(?:y|ies|ens?)\b/g, 'allergy')
      .replace(/\b(?:hoodies?|sweatshirts?)\b/g, 'hoodie')
      .replace(/\b(?:requirements?|restrictions?|preferences?|needs?)\b/g, 'requirement')
      .replace(/\bsiz(?:e|es|ing)\b/g, 'size')
      .replace(/\bpronounc\w*\b|\bpronunciation\b/g, 'pronunciation');
    const out = [];
    for (const raw of folded.split(' ')) {
      if (!raw || CUSTOM_STOPWORDS.has(raw)) continue;
      const t = stemCustomToken(raw);
      if (t && !CUSTOM_STOPWORDS.has(t) && !out.includes(t)) out.push(t);
    }
    return out;
  }

  function customSubjects(text) {
    const out = new Set();
    for (const m of norm(text).matchAll(CUSTOM_SUBJECT_RE)) out.add(m[1]);
    return out;
  }

  function subjectsConflict(a, b) {
    if (!a.size && !b.size) return false;
    for (const x of a) if (!b.has(x)) return true;
    for (const x of b) if (!a.has(x)) return true;
    return false;
  }

  /** "how did you hear|referral" -> phrases; "/^why .* us\??$/i" -> RegExp. */
  function compilePattern(question) {
    const s = String(question || '').trim();
    if (!s) return null;
    const m = s.match(/^\/(.+)\/([a-z]*)$/i);
    if (m) {
      try {
        return { re: new RegExp(m[1], m[2].includes('i') ? m[2] : m[2] + 'i') };
      } catch (err) {
        return null;
      }
    }
    const rawParts = s
      .split('|')
      .map((p) => p.trim())
      .filter(Boolean);
    const phrases = rawParts.map(norm).filter(Boolean);
    if (!phrases.length) return null;
    const branches = rawParts.map((p) => ({ tokens: customTokens(p), subjects: customSubjects(p) }));
    return { phrases, branches };
  }

  function compileCustom(list) {
    return (list || [])
      .map((item) => {
        if (!item) return null;
        if (item.answer && item.pattern) return item;
        if (U.isBlank(item.answer)) return null;
        const pattern = compilePattern(item.question);
        return pattern ? { answer: item, pattern } : null;
      })
      .filter(Boolean);
  }

  function customKindCompatible(desc, ans) {
    const text = String(ans || '').trim();
    if (!text) return false;
    if (CUSTOM_STRUCTURED_KINDS.has(desc.kind) && text.length > 60) return false;
    if (CUSTOM_CHOICE_KINDS.has(desc.kind)) {
      const opts = optionList(desc.options);
      if (opts.length) {
        const v = F().val(text);
        if (desc.kind === 'checkboxes') return matchAll(desc.options, v).length > 0;
        return matchOption(desc.options, v) >= 0;
      }
    }
    return true;
  }

  function matchCustom(desc, compiledOrList, ctx) {
    const raw = questionText(desc);
    if (!raw) return null;
    const compiled = compileCustom(compiledOrList);
    if (!compiled.length) return null;
    const host = (ctx && ctx.host) || desc.host || '';
    const padded = ' ' + norm(raw) + ' ';
    const fieldTokens = customTokens(raw);
    const fieldSet = new Set(fieldTokens);
    const fieldSubjects = customSubjects(raw);
    let best = null;
    for (let idx = 0; idx < compiled.length; idx++) {
      const { answer: entry, pattern } = compiled[idx];
      const hostScoped = entry.scope === 'host';
      if (hostScoped) {
        if (!host || !entry.host || !U.hostMatches(host, entry.host)) continue;
      }
      const mode = entry.matchMode || 'smart';
      const ansText = String(entry.answer || '').trim();
      if (CUSTOM_STRUCTURED_KINDS.has(desc.kind) && ansText.length > 60) continue;
      let tier = 0;
      let score = 0;
      // Tier 1: exact / regex phrase match (existing semantics, score 100).
      if (pattern.re) {
        if (pattern.re.test(raw)) {
          tier = hostScoped ? 4 : 2;
          score = 100;
        }
      } else if (mode !== 'regex') {
        if (pattern.phrases.some((p) => padded.includes(' ' + p + ' '))) {
          tier = hostScoped ? 4 : 2;
          score = 100;
        } else if (mode !== 'exact' && fieldTokens.length && customKindCompatible(desc, entry.answer)) {
          // Tier 2: semantic token match with subject/polarity & kind compatibility guards.
          let bestDice = 0;
          for (const br of pattern.branches || []) {
            if (!br.tokens.length || subjectsConflict(br.subjects, fieldSubjects)) continue;
            const shared = br.tokens.filter((t) => fieldSet.has(t));
            const distinctive = shared.length === 1 && shared[0].length >= 5 && !GENERIC_CUSTOM_TOKEN.has(shared[0]);
            if (shared.length < 2 && !distinctive) continue;
            const dice = (2 * shared.length) / (br.tokens.length + fieldTokens.length);
            if (dice >= 0.72 && dice > bestDice) bestDice = dice;
          }
          if (bestDice >= 0.72) {
            tier = hostScoped ? 3 : 1;
            score = bestDice * 100;
          }
        }
      }
      if (!tier) continue;
      const updated = String(entry.updatedAt || '');
      if (
        !best ||
        tier > best.tier ||
        (tier === best.tier && score > best.score + 1e-9) ||
        (tier === best.tier && Math.abs(score - best.score) <= 1e-9 && updated > best.updated)
      )
        best = { entry, tier, score, updated, idx };
    }
    return best ? best.entry : null;
  }

  /* --------------------------------------------------------------------- plan */

  // Questions about your studies as a whole, never one entry's own boxes: a second one opens no second entry
  // (Lloyds' "Are you on track to achieve… an undergraduate degree?" then "Post Graduate Qualification?").
  const NO_ENTRY = new Set([
    'edu.level',
    'edu.year',
    'edu.classAtLeast',
    'edu.attended',
    'edu.majorIn',
    'edu.inCountry',
    'edu.qualification',
    'edu.equivalent',
    'edu.enrolled',
    'edu.studyStatus',
    'edu.awardsAtGraduation',
    'edu.resultsMet',
    'edu.resultsList',
    'edu.ucasPoints',
  ]);

  // What every entry of an education section asks for or none does (a current degree's lacks its end date).
  const ONCE = /^edu\.(gpa|gpaScale|field|minor)$/;

  /** Whether an entry has had this date already, in whatever boxes it came ("End date month" and "End date year"). */
  const hadDate = (seen, type, part) =>
    seen.has(`${type}:${part || ''}`) || (part ? part === 'year' && seen.has(type + ':') : seen.has(type + ':year'));

  /**
   * Whether a graduation date after an education section is about your degree, never one more box of the last entry:
   * Battery's "When is your expected graduation?" and Optiver's "Please re-confirm your expected university graduation
   * time frame…" once that entry has had its end, Insight Partners' "Graduation Date" and Da Vinci's "What is your
   * graduation year?" after entries that ask for no dates. An entry with a start and no end is one still going, whose
   * end the form hides: the next one's "End date" is its own.
   */
  function graduationAsked(st, r, key, asks) {
    if (r.type !== 'edu.end' || st.index < 0 || key === st.lead || st.labels.has(asks)) return false;
    if (hadDate(st.seen, r.type, r.part)) return true;
    if (st.index === 0 || ![...st.first].every((k) => st.seen.has(k))) return false;
    return (
      /\byour?\b/.test(asks) || (/\bgraduat/.test(asks) && ![...st.first].some((k) => /^edu\.(start|current)/.test(k)))
    );
  }

  function groupOf(type) {
    if (!type) return null;
    if (type.startsWith('edu.') && !NO_ENTRY.has(type)) return 'edu';
    if (type.startsWith('exp.')) return 'exp';
    if (type.startsWith('lang.')) return 'lang';
    return null;
  }

  // D.A. Davidson asks for five numbered jobs and explicitly requests N/A in the rest.
  // Check the complete block before marking anything. A CV-imported extra row on its own is never evidence.
  const UNUSED_JOBS =
    /\b(?:if you (?:have not had|have had fewer than|have fewer than|have less than)) (\d+|two|three|four|five) (?:employers|jobs)\b.{0,90}\b(?:write|enter|type|put) n a (?:for|in) (?:the )?(?:rest|remainder|remaining|unused)\b/;

  // Only after the numbered block is verified. An unused slot cannot be the current employer.
  // Prefer an explicit N/A to No, and never answer a different question or a qualified choice.
  function unusedCurrentAnswer(box) {
    if (
      !['radio', 'select'].includes(box.kind) ||
      !/^is this your current (employer|company|job|role|position)$/.test(norm(questionText(box)))
    )
      return null;
    const choices = (box.options || []).filter((o) => !isPlaceholder(norm(o.text)));
    const na = choices.find((o) => /^(n a|not applicable)$/.test(norm(o.text)));
    if (na) return na.text;
    const labels = choices.map((o) => norm(o.text));
    return labels.length === 2 && labels.includes('yes') && labels.includes('no') ? 'No' : null;
  }

  /**
   * Which language each of a form's language entries is about (`r.language`), so that its Reading, Speaking… are that
   * one's: the language its "Language" box holds already (`holds(i)`: Workday reads some from your CV, in its order),
   * else the next of yours that no entry holds; '' for an entry past your last.
   */
  function nameLanguages(results, profile, holds) {
    const entries = results.filter((r) => r && /^lang\./.test(r.type || '') && r.language == null);
    if (!entries.length) return;
    const held = new Map();
    results.forEach((r, i) => {
      const name = holds && entries.includes(r) && r.type === 'lang.name' ? holds(i) : '';
      if (name) held.set(r.index || 0, name);
    });
    const taken = [...held.values()];
    const free = F()
      .languageEntries(profile)
      .map((e) => e.name)
      .filter((name) => !taken.some((t) => F().sameLanguage(t, name)));
    for (const index of [...new Set(entries.map((r) => r.index || 0))].sort((a, b) => a - b))
      if (!held.has(index)) held.set(index, free.shift() || '');
    for (const r of entries) r.language = held.get(r.index || 0);
  }

  function markUnusedJobs(descs, results, profile, workFieldState) {
    const jobs = profile?.experience || [];
    if (!jobs.length || jobs.some((job) => !String(job?.company || '').trim())) return;
    descs.forEach((d, i) => {
      if (results[i]?.type !== 'exp.company' || results[i].index !== 0 || !results[i].entry) return;
      const prev = descs[i - 1];
      const section = norm(d.signals?.section);
      if (!SECTION_HEADINGS.exp.test(section)) return;
      const heading =
        prev && prev.formIndex === d.formIndex && norm(prev.signals?.section) === section ? questionText(prev) : '';
      const note = norm([heading, section, helpText(d)].join(' ')).match(UNUSED_JOBS);
      if (!note || /\b(not|never|don t|avoid|instead of) (?:\w+ ){0,2}(write|enter|type|put) n a\b/.test(note[0]))
        return;
      const count = { two: 2, three: 3, four: 4, five: 5 }[note[1]] || +note[1];
      if (count <= jobs.length) return;
      let row = -1;
      const unused = [];
      const occupied = new Set();
      for (let j = i; j < results.length; j++) {
        const r = results[j];
        const box = descs[j];
        // A radio fieldset may repeat its own legend in place of the surrounding employment heading.
        const heading = norm(box.signals?.section);
        const ownLegend =
          r?.type === 'exp.current' && box.kind === 'radio' && (!heading || heading === norm(questionText(box)));
        if (
          box.formIndex !== d.formIndex ||
          (heading !== section && !ownLegend) ||
          !r?.entry ||
          !r.type?.startsWith('exp.')
        )
          break;
        if (r.type === 'exp.company') {
          const label = norm(questionText(box)).match(/^(\d+) (?:employer|company)(?: name)?$/);
          row++;
          if (!label || +label[1] !== row + 1 || row >= count) return;
        }
        if (r.index !== row) return;
        if (row < jobs.length) continue;
        const state = workFieldState ? workFieldState(j) : { writable: box.required };
        if (state.occupied) occupied.add(row);
        if (!state.writable) continue;
        if (r.type === 'exp.current') {
          const answer = unusedCurrentAnswer(box);
          if (answer) unused.push([r, answer]);
        } else if (
          ['text', 'textarea'].includes(box.kind) &&
          (!box.inputType || /^(text|textarea)$/.test(box.inputType)) &&
          (!box.maxLength || box.maxLength >= 3)
        )
          unused.push([r, 'N/A']);
      }
      if (row + 1 === count) for (const [r, answer] of unused) if (!occupied.has(r.index)) r.unusedJob = answer;
    });
  }

  const DETAILS_OF = {
    'compliance.government': 'compliance.governmentDetails',
    'compliance.relatives': 'compliance.relativesDetails',
    // (Which role and when, from the log: no box of the profile's.)
    'compliance.previouslyApplied': 'compliance.previouslyApplied',
  };
  // A question that hangs on the answer before it: "If yes, please explain", "If so, please specify the type of degree…",
  // "If you answered no the above question, are you willing to relocate…", "If other, please specify".
  const HANGS =
    /^if (yes|so|no|not|other|applicable|relevant|you (have )?(selected|chose|chosen|answered|picked|ticked|checked|said)|(your|the) answer)\b/;
  /** Is this the question of which office the application is for, not of others or of later? */
  const OFFICE_CHOSEN = (q) =>
    !/\b(other than|other|others|additional|alternative|in addition|besides|relocat\w*|long ?term|future|second|third|fourth|2nd|3rd|4th)\b/.test(
      q,
    );
  const DETAILS_OF_ITS_OWN =
    /\b(details? (of|about|on|regarding|for)|specify|explain|elaborate on) (your|any|the)\b(?! (above|answer|same|other)\b)/;
  // What a word of a question says of what it is about, next to an "If applicable" or a source it names.
  const ABOUT_WORD =
    /^(?!(?:please|which|where|what|when|that|this|with|from|your|have|about|name|there|their|them|applicable|relevant|currently?|provide|share|enter|indicate|select|list|state|tell|describe|include|willing|able|would|could|will|does|been|other|any|time|work|role|position|company|following)$)[a-z]{4,}$/;
  const aboutWords = (text) =>
    norm(text)
      .split(' ')
      .filter((w) => ABOUT_WORD.test(w));

  /** Does a list ask something answered yes or no? By its options, or by how it asks when its menu is still closed. */
  const yesOrNo = (d) =>
    yesNoOptions(d) ||
    (!(d.options || []).length &&
      /^(if (yes|so) )?(do|does|did|are|is|were|was|have|has|will|would|can|could|should)\b/.test(
        norm(questionText(d)),
      ));

  /** What a list asks, with what it offers: "Sponsorship Requirements", "I currently require sponsorship to work in the US". */
  const askedWithOptions = (desc) =>
    norm(
      [questionText(desc), ...(desc.options || []).map((o) => o.text)].filter((t) => !isPlaceholder(norm(t))).join(' '),
    );

  /**
   * Do two fields stand under different headings? Not where one's heading isn't known: Norwest's, DV Trading's and
   * Optiver's lists had none, and the box under each ("If yes, please explain") had the form's "Apply for this job". Nor
   * where it is the question itself, on a form that asks in headings.
   */
  function otherSection(a, b) {
    const [one, two] = [a, b].map((d) => {
      const heading = norm(d.signals?.section);
      const asked = norm(wholeQuestion(d));
      return asked === heading || (heading.length > 40 && asked.startsWith(heading)) ? '' : heading;
    });
    return !!one && !!two && one !== two;
  }

  /**
   * The list a follow-up hangs on: the nearest before it, past the other follow-ups to the same one (Solomon Partners'
   * "If yes, please give the details", DV Trading's "If yes, select your most recent proprietary trading firm experience"
   * then "If yes, …") and past a statement you only agree to; -1 when what is before it is no list. "If other" is the
   * nearest list's, a follow-up itself or not. "If applicable" says less: only where it speaks of what that list asked, or
   * of its details, never what has a subject of its own: Xantium's "If applicable, please share any Notice Period, Garden
   * Leave, and/or Non-Compete lengths…" after "If applicable, are you willing to relocate?".
   */
  function hangsOn(descs, results, i) {
    const q = norm(questionText(descs[i]));
    const loose =
      /^if (applicable|relevant)\b/.test(q) &&
      (!/\b(details?|specify|explain|elaborate)\b/.test(q) || DETAILS_OF_ITS_OWN.test(q));
    const beside = (d) => d.formIndex === descs[i].formIndex && !otherSection(d, descs[i]);
    for (let j = i - 1; j >= Math.max(0, i - 7) && beside(descs[j]); j--) {
      const asked = norm(questionText(descs[j]));
      const follows = HANGS.test(asked) || SPECIFY.test(asked);
      if (results[j]?.type === 'consent') continue;
      if (LIST_KINDS.includes(descs[j].kind) && (!follows || /^if other\b/.test(q) || yesOrNo(descs[j])))
        return !loose || aboutWords(asked).some((w) => aboutWords(q).includes(w)) ? j : -1;
      if (!follows) return -1;
    }
    return -1;
  }

  // "Phone (without country code)", "Mobile number (excluding +44)".
  const NO_DIAL_CODE =
    /\b(without|excluding|exclude|omit|not including|no) (the |your )?(country|dial\w*|international) (code|prefix)\b|\b(without|excluding|exclude|omit) \d{1,3}$|\bohne (lander|landes)\w*|\bsans (l )?indicatif\b/;

  /**
   * The options of the source list just before a question that it asks after, when it names them: Qube's "Which QRT
   * campus event did you attend?" for "I attended a QRT campus event", Hypersonica's "Where did you see our branded
   * vehicle?" for "Company branded vehicle". Null when it names none. Two words an option has ("attended" is "attend"),
   * and no option has those and more: not Qube's "Word of mouth on campus" or "Previous QRT event or programme". Never
   * for a question about you, whatever you picked: "Which company events have you attended in the last year?".
   */
  function sourceNamed(desc, list) {
    if (/\b(are|do|have|would|will|can) you\b/.test(norm(questionText(desc)))) return null;
    const about = (text) => [...new Set(aboutWords(text).map((w) => w.replace(/(ed|ing|e?s)$/, '')))];
    const q = about(questionText(desc));
    const shared = (list.options || []).map((o) => about(o.text).filter((w) => q.includes(w)));
    const more = (a, b) => b.length > a.length && a.every((w) => b.includes(w));
    const named = shared.map((words) => words.length > 1 && !shared.some((x) => more(words, x)));
    const picked = (list.options || []).filter((o, k) => named[k]).map((o) => norm(o.text));
    return picked.length ? picked : null;
  }
  const PLACE_TYPES = ['location', 'address.city'];
  // Controls that offer a list (a react-select search box too).
  const LIST_KINDS = ['select', 'radio', 'combo', 'combobox', 'checkboxes'];
  // prettier-ignore
  const ABOUT_YOU_TYPES = [
    'location', 'address.city', 'address.state', 'address.country', 'address.postalCode', 'address.line1',
    'address.line2',
  ];
  // A box for the answer a list lacks: iCIMS's "If your school is not listed, enter it here", "If your year of
  // graduation is not listed, please specify".
  const UNLISTED =
    /^if (your |the |my )?(\w+ ){0,5}(is|are|was|were) not (listed|shown|found|available|in (the|this) list)\b/;
  const OTHER_OF =
    /\b(?:(?:selected|chose|picked|ticked|answered) other (?:as|for|in|under) (?:your |the )?|(?:did not|didn t|do not|don t|cannot|can t|could not) (?:see|find) (?:your |the )?)(school|university|college|institution|degree|major|discipline|subject|course|field of study)\b/;
  const OTHER_OF_TYPES = [
    [/school|university|college|institution/, 'edu.school'],
    [/degree/, 'edu.degree'],
    [/./, 'edu.field'],
  ];
  const ABOUT_YOU = /\b(you|your|yourself|reside|resident|residence|live|living|home|currently|current)\b/;
  const SECTION_ONLY = ['address.state', 'address.country', 'address.postalCode'];

  /** How many fields in a row, from results[i], belong to section `g` (generic boxes included). */
  function runLength(results, i, g) {
    let n = 0;
    for (let j = i; j < results.length; j++) {
      const r = results[j];
      if (!r || !r.type || SECTION_ONLY.includes(r.type)) continue;
      if (!(r.type.startsWith('gen.') || PLACE_TYPES.includes(r.type) || groupOf(r.type) === g)) break;
      n++;
    }
    return n;
  }

  const SECTION_HEADINGS = {
    edu: /\b(education|academic|school|universit\w*|college|qualifications?|degrees?|studies)\b/,
    exp: /\b(work|employment|experience|career|jobs?|professional|employers?)\b/,
    lang: /\blanguages?\b/,
  };
  // The history a box says it is part of by its id, under a title that is no heading: Paylocity's "Address Line 1" of an
  // employer is "public-candidate-work-history-address-0-address-1".
  const ENTRY_IDS = {
    edu: /\b(education|academic|school) ?(history|background)\b/,
    exp: /\b(work|employment|job) ?(history|experience)\b/,
  };
  /** Does the page itself put this box in that history, by the heading over it or its own id? */
  const inHistory = (group, desc) => {
    const { id, name, section } = desc.signals || {};
    return SECTION_HEADINGS[group].test(norm(section)) || ENTRY_IDS[group].test(norm(`${id || ''} ${name || ''}`));
  };
  // A section about the job applied for, not a history.
  const ROLE_SECTION =
    /\b(the|this|your) (role|position|job|vacancy|opportunity|internship|placement|programme|program)\b|\bavailability\b/;

  /**
   * A generic date that starts a block ("From Date / Expected or Completed Graduation / School…" after the work
   * history, SuccessFactors) belongs to the block it starts: the section of the next field that has one, when there
   * is no section yet, when the section before already has this box (it would start another entry of it), when it
   * pairs with that field ("From" then "Graduation") or when its heading names that section. Null: the section before.
   */
  function leadsInto(results, descs, i, prev, state) {
    const r = results[i];
    if (r.type !== 'gen.start' && r.type !== 'gen.end') return null;
    let next = null;
    let at = -1;
    for (let j = i + 1; j < Math.min(results.length, i + 4); j++) {
      const t = results[j] && results[j].type;
      if (!t || t.startsWith('gen.') || PLACE_TYPES.includes(t) || SECTION_ONLY.includes(t)) continue;
      // Languages hold no dates.
      next = groupOf(t) === 'lang' ? null : groupOf(t);
      at = j;
      break;
    }
    if (!next || next === prev) return null;
    if (!prev) return next;
    if (state[prev].seen.has(prev + r.type.slice(3) + ':' + (r.part || ''))) return next;
    if (r.type === 'gen.start' && at === i + 1 && results[at].type === next + '.end') return next;
    const heading = norm((descs[i].signals || {}).section);
    return SECTION_HEADINGS[next].test(heading) && !SECTION_HEADINGS[prev].test(heading) ? next : null;
  }

  const BILLING_SCOPE_RE = /\b(billing|invoice|invoicing|payment address|bill to)\b/;
  const BILLING_ATTR_RE = /(?:^|[_-])(billing|billto|bill[_-])/;
  const SHIPPING_SCOPE_RE = /\b(shipping|delivery|deliver to|ship to|dispatch|consignee)\b/;
  const SHIPPING_ATTR_RE = /(?:^|[_-])(shipping|shipto|ship[_-]|delivery)/;
  const MAILING_SCOPE_RE = /\bmailing address\b/;
  const OTHER_PERSON_FIELD_RE =
    /\b(emergency contact|next of kin|parent(?:\/|\s+or\s+|\s+)guardian|guardian s?\b|child s (school|name|first|last|age|dob|birth|e ?mail|phone|grade)|son s (school|name)|daughter s (school|name)|spouse s? (name|e ?mail|phone|number|first|last)|partner s? (name|e ?mail|phone|contact|number|first|last)|beneficiary (name|e ?mail|phone|address)|co ?applicant (name|e ?mail|phone|address)|guarantor (name|e ?mail|phone|address)|recommender s? (name|e ?mail|phone)|advisor s? (name|e ?mail|phone)|referee s? (name|e ?mail|phone)|reference \d|recipient (name|e ?mail|phone|address)? ?(if different|other than you))\b/;
  const SCOPE_INHERITABLE = /^(name\.|address\.|location$|phone|email|exp\.company$|job\.currentCompany$)/;
  const OTHER_PERSON_PROTECTED = /^(file\.|consent$|optIn$|page$|eeo\.|compliance\.|job\.|exp\.supervisor$|custom$)/;

  const JOB_HOST_RE =
    /(?:^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|myworkdayjobs\.com|myworkdaysite\.com|smartrecruiters\.com|icims\.com|taleo\.net|successfactors\.(?:com|eu)|bamboohr\.com|workable\.com|breezy\.hr|jazz\.co|applytojob\.com|recruitee\.com|teamtailor\.com|pinpointhq\.com|rippling\.com|paylocity\.com|dayforcehcm\.com|ultipro\.com|ukg\.com|avature\.net|brassring\.com|jobvite\.com|personio\.(?:de|com)|eightfold\.ai|phenom\.com)$/i;
  const JOB_PAGE_RE =
    /\b(job application|apply for (?:this |the )?(?:job|role|position|vacancy|internship)|career application|submit your application|candidate application|job opening|open (?:position|role))\b|\bapply\s*[-–—:]|\/(careers?|jobs?|apply|applications?|postings?)\b|\b(intern|internship|graduate (?:scheme|programme|program|role|engineer|analyst)|summer analyst|software engineer|research intern|quantitative|data scientist|product manager|associate|developer)\b(?:\s+\w+){0,3}\s*[-–—|@]\s*\S/i;
  const JOB_ROLE_SECTION_RE =
    /\b(job application|application for|intern(ship)?|graduate (?:scheme|programme|program)|summer analyst|research intern|software engineer|position|vacancy|work experience|employment history|education)\b/i;
  const JOB_SOURCE_OPTION_RE =
    /\b(job board|linked ?in|indeed|glassdoor|handshake|google for jobs|milkround|careers|recruiter|bright network|campus recruiting)\b/i;
  const CHECKOUT_HINT_RE =
    /\b(checkout|shipping address|billing address|payment (?:method|details|information)|delivery address|order summary|place order|pay now)\b/i;
  const ACCOUNT_HINT_RE =
    /\b(sign ?in|log ?in|sign ?up|create (?:an |your )?account|register|registration|forgot password|reset password|two[- ]?factor|2fa|verify your email|account settings)\b/i;
  const SIGNUP_HEADING_RE =
    /\b(sign ?up|create(?: an| your| new)? account|register|registration|get started|join now|new account|open an account)\b/;
  const LOGIN_HEADING_RE =
    /\b(sign ?in|log ?in|existing (?:user|customer|account)|returning customer|already have an account)\b/;
  const FORM_BUILDER_RE =
    /(?:docs\.google\.com\/forms|forms\.gle|typeform\.com|tally\.so|forms\.office\.com|forms\.cloud\.microsoft|jotform\.com|surveymonkey\.com|airtable\.com\/.*shr|formstack\.com|wufoo\.com|paperform\.co|cognitoforms\.com|qualtrics\.com|lu\.ma|eventbrite\.)/i;
  const PERSONAL_TITLE_NEAR = /^(name\.|address\.|dob$|phone|nationality$|email$)/;
  const PERSONAL_SECTION_RE =
    /\b(personal|contact|applicant|candidate|your details|about you|profile|passenger|guest)\b/;
  const CARD_SECURITY_RE = /\b(security code|verification (?:code|number)|card code|cid|cvn)\b/;
  const NOT_CARD_SECURITY_RE =
    /\b(2fa|two factor|sms|text message|e ?mail|authenticator|one time|otp|captcha|promo|coupon|discount|postal|zip)\b/;
  const CARD_WORD_RE = /\b(card|credit|debit|visa|mastercard|amex|cc)\b/;
  const MIRROR_FAMILY = {
    'email.confirm': /^email(?:\.school)?$/,
    'account.passwordConfirm': /^account\.password$/,
    'phone.confirm': /^phone$/,
  };
  const SUBSTANTIVE_KINDS = new Set(['text', 'textarea', 'radio', 'checkboxes', 'select', 'combo', 'combobox']);

  function autocompleteTokensOf(desc) {
    if (Array.isArray(desc.autocompleteTokens)) return desc.autocompleteTokens.map((t) => String(t).toLowerCase());
    return String(desc.autocomplete || '')
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  }

  /**
   * Tag every control with sectionScope ('shipping' | 'billing' | 'otherPerson' | 'default') from HTML autocomplete
   * section tokens, explicit container/field lexical signals, and sticky same-form section propagation.
   */
  function computeSectionScopes(descs, results) {
    const scopes = new Array(descs.length).fill('default');
    const pageHasBilling = descs.some((d, i) => {
      const ac = autocompleteTokensOf(d);
      if (ac.includes('billing')) return true;
      const s = d.signals || {};
      const r = results[i];
      if (r && r.type === 'billing.sameAsShipping') return true;
      const sec = norm([s.section, s.group].filter(Boolean).join(' '));
      const attrs = String([s.name, s.id].filter(Boolean).join(' ')).toLowerCase();
      return BILLING_SCOPE_RE.test(sec) || BILLING_ATTR_RE.test(attrs);
    });

    const stickyByForm = new Map();
    for (let i = 0; i < descs.length; i++) {
      const d = descs[i];
      const r = results[i];
      const s = d.signals || {};
      const fKey = d.formIndex != null ? d.formIndex : '__single__';
      if (!stickyByForm.has(fKey)) stickyByForm.set(fKey, { scope: 'default', section: '' });
      const sticky = stickyByForm.get(fKey);
      const normSection = norm(s.section || '');
      const normGroup = norm(s.group || '');
      const secAndGroup = [normSection, normGroup].filter(Boolean).join(' ');
      const ownText = norm([s.label, s.aria, s.question, s.nearby].filter(Boolean).join(' '));
      const rawAttrs = String([s.name, s.id].filter(Boolean).join(' ')).toLowerCase();
      const normAttrs = norm([s.name, s.id].filter(Boolean).join(' '));
      const ac = autocompleteTokensOf(d);

      // Heading change resets sticky scope cleanly.
      if (normSection && normSection !== sticky.section) {
        sticky.section = normSection;
        sticky.scope = 'default';
        if (REFEREE_SECTION.test(normSection) && !EEO_OR_COMPLIANCE_GUARD.test(normSection))
          sticky.scope = 'otherPerson';
        else if (BILLING_SCOPE_RE.test(normSection) && !SHIPPING_SCOPE_RE.test(normSection)) sticky.scope = 'billing';
        else if (
          (SHIPPING_SCOPE_RE.test(normSection) || (pageHasBilling && MAILING_SCOPE_RE.test(normSection))) &&
          !BILLING_SCOPE_RE.test(normSection)
        )
          sticky.scope = 'shipping';
      }

      const protectedType = r && r.type && OTHER_PERSON_PROTECTED.test(r.type);
      const isCardField = r && r.type && r.type.startsWith('cc.');
      const isSameAs = r && r.type === 'billing.sameAsShipping';

      // 1. HTML autocomplete shipping / billing token (highest precedence).
      let explicit = null;
      if (ac.includes('billing')) explicit = 'billing';
      else if (ac.includes('shipping')) explicit = 'shipping';

      // 2. Explicit lexical signals on container or field.
      if (!explicit && !protectedType && !isSameAs) {
        const isOtherContainer =
          (REFEREE_SECTION.test(normSection) || REFEREE_SECTION.test(normGroup)) &&
          !EEO_OR_COMPLIANCE_GUARD.test(secAndGroup + ' ' + ownText);
        const isOtherField =
          d.kind !== 'file' &&
          !EEO_OR_COMPLIANCE_GUARD.test(ownText) &&
          (REFEREE_ID.test(normAttrs) || OTHER_PERSON_FIELD_RE.test(ownText));
        if (isOtherContainer || isOtherField) {
          explicit = 'otherPerson';
        } else if (!isCardField) {
          const hasBill =
            BILLING_SCOPE_RE.test(secAndGroup) ||
            BILLING_ATTR_RE.test(rawAttrs) ||
            (BILLING_SCOPE_RE.test(ownText) && !SHIPPING_SCOPE_RE.test(ownText));
          const hasShip =
            SHIPPING_SCOPE_RE.test(secAndGroup) ||
            SHIPPING_ATTR_RE.test(rawAttrs) ||
            (SHIPPING_SCOPE_RE.test(ownText) && !BILLING_SCOPE_RE.test(ownText)) ||
            (pageHasBilling && MAILING_SCOPE_RE.test(secAndGroup + ' ' + ownText));
          if (hasBill && !hasShip) explicit = 'billing';
          else if (hasShip && !hasBill) explicit = 'shipping';
        }
      }

      if (explicit) {
        scopes[i] = explicit;
        // Propagate billing/shipping to contiguous address/person fields; otherPerson only from its section heading.
        if ((explicit === 'billing' || explicit === 'shipping') && !isCardField && !isSameAs) {
          sticky.scope = explicit;
        }
      } else if (sticky.scope === 'otherPerson') {
        if (!protectedType && normSection === sticky.section && d.kind !== 'file') scopes[i] = 'otherPerson';
      } else if (sticky.scope === 'billing' || sticky.scope === 'shipping') {
        if (isSameAs || isCardField || (r && r.type && !SCOPE_INHERITABLE.test(r.type))) {
          if (!normSection && !isSameAs) sticky.scope = 'default';
        } else if (!normSection || normSection === sticky.section) {
          scopes[i] = sticky.scope;
        }
      }
    }
    return scopes;
  }

  const NAMELESS_UPLOAD = /^$|^(untitled )?(file )?(upload|attachment)( (field|file))?$/;
  const WORK_PERMIT = /^do you (currently )?(have|hold) an? (valid |current )?(\w+ )?work permit$/;

  /**
   * Classify every control on a page, then use document order to decide which
   * education / work-history entry each box belongs to: a repeated type
   * ("School" again) starts the next entry, and generic boxes ("From", "To",
   * "Location") take the section of the field just before them. A question asked
   * again away from its section ("Which term matches your graduation date?" among
   * the screening questions) is about your first entry, not a new one.
   */
  function plan(descs, profile, opts) {
    // A disabled placeholder or a retired copy of each row is not another answer to
    // the question. Keep original indexes on the caller's descriptors for the actual pick.
    descs = descs.map((d) =>
      d.options?.some((o) => o.disabled) ? { ...d, options: d.options.filter((o) => !o.disabled) } : d,
    );
    const pageOpts = opts || {};
    const pageHost = pageOpts.host || (descs.find((d) => d && d.host) || {}).host || '';
    const pageUrl = pageOpts.url || '';
    const pageTitle = pageOpts.title || '';
    const pagePlatform = pageOpts.platform || '';
    const compiled = compileCustom((profile && profile.customAnswers) || []);

    const results = descs.map((desc) => {
      if (desc.kind !== 'file' && desc.kind !== 'password' && compiled.length) {
        const a = matchCustom(desc, compiled, { host: pageHost });
        if (a) return { type: 'custom', part: null, score: 3, source: 'custom', answer: a.answer, answerId: a.id };
      }
      return classify(desc);
    });

    // Group indices by formIndex so card context, signup detection, and mirror bindings stay scoped per <form>.
    const formGroups = new Map();
    for (let i = 0; i < descs.length; i++) {
      const fKey = descs[i].formIndex != null ? descs[i].formIndex : '__single__';
      if (!formGroups.has(fKey)) formGroups.set(fKey, []);
      formGroups.get(fKey).push(i);
    }
    setAsideForms(descs, results, formGroups);

    // Section scope pass ('shipping' | 'billing' | 'otherPerson' | 'default').
    const scopes = computeSectionScopes(descs, results);
    for (let i = 0; i < results.length; i++) {
      if (scopes[i] === 'otherPerson') {
        const cur = results[i];
        if (!cur || !cur.type || !OTHER_PERSON_PROTECTED.test(cur.type)) {
          results[i] = { type: 'referee', part: null, score: 1, source: 'section', sectionScope: 'otherPerson' };
          continue;
        }
      }
      if (results[i]) results[i].sectionScope = scopes[i];
    }

    // Card-context gating & promotion per form (and hosted payment iframe host).
    const hostIsCard = F().CARD_HOST_RE.test(pageHost);
    for (const idxs of formGroups.values()) {
      const formHasCard =
        hostIsCard ||
        idxs.some((i) => {
          const r = results[i];
          const ac = autocompleteTokensOf(descs[i]);
          if (ac.some((t) => t.startsWith('cc-'))) return true;
          if (!r || !r.type) return false;
          if (['cc.number', 'cc.name', 'cc.type', 'cc.cvc'].includes(r.type)) return true;
          if (r.type === 'cc.exp') {
            const all = signalTexts(descs[i])
              .map((t) => t.text)
              .join(' ');
            return r.source === 'autocomplete' || CARD_WORD_RE.test(all);
          }
          return false;
        });

      const hasAddressLine = idxs.some((i) => results[i] && results[i].type === 'address.line1');
      const hasCompactCard = idxs.some(
        (i) => results[i] && ['cc.number', 'cc.exp', 'cc.cvc'].includes(results[i].type),
      );

      for (const i of idxs) {
        const r = results[i];
        const d = descs[i];
        if (formHasCard) {
          // Inside payment/card context: bare "Security code" / "Verification code" -> cc.cvc (beating otp).
          if ((!r || !r.type || r.type === 'otp') && ['text', 'tel', 'number', 'password'].includes(d.kind)) {
            const all = signalTexts(d)
              .map((t) => t.text)
              .join(' ');
            if (CARD_SECURITY_RE.test(all) && !NOT_CARD_SECURITY_RE.test(all)) {
              results[i] = { type: 'cc.cvc', part: null, score: 0.9, source: 'card-context', sectionScope: scopes[i] };
              continue;
            }
          }
          // Compact card iframe/widget ZIP (no street address line in that form) -> cc.postalCode.
          if (r && r.type === 'address.postalCode' && hasCompactCard && !hasAddressLine) {
            r.type = 'cc.postalCode';
          }
        } else {
          // Outside card context: drop bare cc.exp unless autocomplete or explicitly mentioning card.
          if (r && r.type === 'cc.exp' && r.source !== 'autocomplete') {
            const all = signalTexts(d)
              .map((t) => t.text)
              .join(' ');
            if (!CARD_WORD_RE.test(all)) Object.assign(r, { type: null, dropped: 'cc.exp' });
          }
        }
      }
    }

    // Sesame labels the pair "Name / Surname(s)" as two separate boxes, and its phone picker just "Prefix".
    // Look at immediate neighbours in the same form, keeping explicit titles intact.
    results.forEach((r, i) => {
      const next = results[i + 1];
      if (!r || !next || descs[i].formIndex !== descs[i + 1].formIndex || scopes[i] !== scopes[i + 1]) return;
      if (r.type === 'name.full' && next.type === 'name.last' && /^(your )?name$/.test(norm(questionText(descs[i]))))
        r.type = 'name.first';
      if (
        r.type === 'name.prefix' &&
        r.source !== 'autocomplete' &&
        LIST_KINDS.includes(descs[i].kind) &&
        next.type === 'phone' &&
        norm(questionText(descs[i])) === 'prefix' &&
        (descs[i].options || []).every((o) => isPlaceholder(norm(o.text)) || /\+?\d{1,4}\b/.test(o.text))
      )
        r.type = 'phone.countryCode';
    });

    // Johnson Lambert's "Name" (id "first_name") with no box for a surname: all of it.
    if (!results.some((r) => r?.type === 'name.last'))
      results.forEach((r, i) => {
        if (r?.type !== 'name.first' || !/^(your )?(full )?name$/.test(norm(questionText(descs[i])))) return;
        if (!/\b(first|given|forename)\b/.test(norm(descs[i].placeholderRaw || descs[i].signals?.placeholder || '')))
          r.type = 'name.full';
      });

    // The profile has one phone number. Corient's "Home Phone Number" beside its "Mobile Phone Number" is for another
    // (and the "Country dialing code" before it, where the mobile has its own); a required "Mobile/Alternate Phone"
    // (Corient again) takes it a second time.
    const isPhone = (r) => /^phone(\.national)?$/.test(r?.type || '');
    results.forEach((r, i) => {
      const q = norm(questionText(descs[i]));
      if (isPhone(r) && /\bhome\b/.test(q) && !/\b(mobile|cell)\b/.test(q)) {
        const main = results.some((x, j) => isPhone(x) && j !== i && !/\bhome\b/.test(norm(questionText(descs[j]))));
        if (!main) return;
        const codes = results.filter((x) => x?.type === 'phone.countryCode');
        const own = codes.length > 1 && codes.includes(results[i - 1]) && !isPhone(results[i - 2]);
        for (const x of own ? [results[i - 1], r] : [r]) Object.assign(x, { type: 'contact.other', part: null });
      } else if (r?.type === 'contact.other' && descs[i].required && /\b(mobile|cell)\b.*\bphone\b/.test(q))
        r.type = 'phone';
    });

    // A form that asks for your employer means the same job by its title.
    const employed = results.some(
      (r, i) =>
        r?.type === 'job.currentCompany' &&
        /\bemployer\b/.test(norm(questionText(descs[i]))) &&
        !F().societiesCount(norm(helpText(descs[i]))),
    );
    // Headlands' "Current job title", under it "If currently a student, please list 'Student' and under Current Company,
    // please list the school name.": so do the two of them.
    if (
      descs.some((d) =>
        /\bif (you (are|re) )?(currently )?a student please (list|put|enter|write|state) student\b/.test(
          norm(helpText(d)),
        ),
      )
    )
      results.forEach((r) => /^job\.current(Company|Title)$/.test(r?.type) && (r.asStudent = true));
    if (employed) results.forEach((r) => /^job\.current(Company|Title)$/.test(r?.type) && (r.employed = true));

    // Advantage Capital's "Salary Range" and its second box, "to".
    results.forEach((r, i) => {
      const before = results[i - 1];
      if ((!r?.type || r.type === 'gen.end') && before?.type === 'job.salary' && descs[i].kind !== 'file')
        if (/^(to|and|max(imum)?)$/.test(norm(questionText(descs[i]))))
          results[i] = { ...before, part: 'to', source: 'follow-up' };
    });

    // Husco's one CV upload, "Upload CV and pre-fill your application form… Please upload your CV", marked required: the
    // form wants it there. So does William Grant & Sons' "Upload a Resume to create your profile automatically *".
    if (!results.some((r) => r?.type === 'file.resume')) {
      const readers = descs
        .map((d, i) => (d.kind === 'file' && d.required && !results[i]?.type ? i : -1))
        .filter((i) => i >= 0 && READER.test(norm(questionText(descs[i]))));
      if (readers.length === 1)
        results[readers[0]] = {
          type: 'file.resume',
          part: null,
          score: 1,
          source: 'rule',
          sectionScope: scopes[readers[0]],
        };
    }

    // Link preferences to what the first field actually holds, including a manual choice.
    results.forEach((r, i) => {
      if (!['job.locations', 'job.departments'].includes(r?.type)) return;
      const chosenAt = (j) =>
        results[j]?.type === r.type &&
        descs[i].formIndex === descs[j].formIndex &&
        scopes[i] === scopes[j] &&
        LIST_KINDS.includes(descs[j].kind) &&
        !descs[j].multiple &&
        descs[j].kind !== 'checkboxes';
      if (r.type === 'job.departments') {
        if (!chosenAt(i - 1)) return;
        const second = norm(questionText(descs[i]));
        if (
          /\bsecond choice$/.test(second) &&
          norm(questionText(descs[i - 1])) === second.replace(/second choice$/, 'first choice') &&
          norm(descs[i].signals?.section) === norm(descs[i - 1].signals?.section)
        )
          Object.assign(r, { follows: i - 1, part: 'secondDepartment' });
        return;
      }
      if (
        /\b(other|additional|alternative) (\w+ ){0,2}(locations?|cities|offices?)\b/.test(norm(questionText(descs[i])))
      ) {
        // Qube asks where you heard of it in between, and for a second choice: the first is the one never said again.
        const at = descs.findLastIndex((d, j) => j < i && chosenAt(j) && F().rankAsked(norm(questionText(d))) < 1);
        if (at >= 0) Object.assign(r, { follows: at, part: 'otherLocations' });
      }
    });

    // "Please list subjects studied and grades achieved." under "Do you hold a minimum of 7 GCSEs…?": those. Menzies asks
    // it three times over before its A-level question, each of them about the GCSEs.
    results.forEach((r, i) => {
      if (r?.type !== 'edu.resultsList') return;
      const list = results.slice(0, i).findLastIndex((x) => x?.type !== 'edu.resultsList');
      if (list < 0 || results[list]?.type !== 'edu.resultsMet') return;
      r.about = norm(questionText(descs[list]));
      r.unsure = i > list + 1 || results[list - 1]?.type === 'edu.resultsMet';
    });

    results.forEach((r, i) => {
      if (r?.type !== 'consent') return;
      // The words over a section are about the box that says so itself, where it has one ("Contact me about future roles").
      const help = descs[i].signals?.sectionHelp;
      const taken = results.some((x, k) => x?.type === 'optIn' && descs[k].signals?.sectionHelp === help);
      r.type = consentTo(descs[i], !taken);
    });

    // "Name" beside another name box is the rest of it: the surname next to Roxel's "First name" ("Nom"), and all of it
    // for Leathes Prior's only box, which says "First Name" inside.
    results.forEach((r, i) => {
      if (!/^name\.(full|first)$/.test(r?.type) || r.part || norm(questionText(descs[i])) !== 'name') return;
      const mine = results.filter((x, k) => x && k !== i && descs[k].formIndex === descs[i].formIndex);
      if (mine.some((x) => x.type === 'name.last' || (x.type === 'name.full' && r.type === 'name.full'))) return;
      const first = [i - 1, i + 1].some((k) => results[k]?.type === 'name.first' && scopes[k] === scopes[i]);
      if (r.type === 'name.first') r.type = mine.some((x) => x.type === 'name.first') ? r.type : 'name.full';
      else if (first) r.type = 'name.last';
    });

    // "Where is your hometown?" then "State/Province/Region" and "Country" (TransMarket): the town's, not your address's.
    results.forEach((r, i) => {
      if (r?.type !== 'address.hometown' || r.part) return;
      for (let k = i + 1; k < i + 3 && /^address\.(state|country)$/.test(results[k]?.type); k++)
        results[k] = { ...results[k], type: 'address.hometown', part: results[k].type.slice(8), index: 0 };
    });

    // "Title" just before the name boxes is Mr / Ms, not a job title.
    results.forEach((r, i) => {
      if (!r || r.type !== 'exp.title' || norm(questionText(descs[i])) !== 'title') return;
      const next = results.slice(i + 1, i + 4).find((x) => x && x.type);
      if (next && /^name\.(first|last|full|middle)$/.test(next.type)) Object.assign(r, { type: 'name.prefix' });
    });

    // DRW's "Do you have a current UK work permit?" right after "Are you legally permitted to work in the UK?": the permit
    // itself, which a citizen has no need of. On its own it asks for your right to work.
    results.forEach((r, i) => {
      if (r?.type !== 'job.authorized' || !WORK_PERMIT.test(norm(questionText(descs[i])))) return;
      if (results.slice(Math.max(0, i - 3), i).some((x) => x?.type === 'job.authorized')) r.type = 'job.visa';
    });

    // Da Vinci's "If yes, please specify your citizenship (leave blank if not applicable)." after "Do you require visa
    // sponsorship…?": your nationality once that is a Yes.
    results.forEach((r, i) => {
      if (r?.type !== 'nationality' || !LIST_KINDS.includes(descs[i - 1]?.kind) || !results[i - 1]?.type) return;
      if (/^if (yes|so)\b/.test(norm(questionText(descs[i])))) Object.assign(r, { follows: i - 1, ifYes: true });
    });

    // "If yes, please give details" right after a conflict-of-interest question: that question's details box.
    results.forEach((r, i) => {
      if (!['text', 'textarea'].includes(descs[i].kind)) return;
      const q = norm(questionText(descs[i]));
      if (
        !/^(if (yes|so|applicable|you (answered|selected|chose|said|ticked|checked) yes)|please (give|provide|list) (details|more|their|the))\b/.test(
          q,
        )
      )
        return;
      for (let j = i - 1; j >= Math.max(0, i - 2); j--) {
        const prev = results[j] && DETAILS_OF[results[j].type];
        // ("If yes, please specify" after "How did you hear about us?" isn't the one before that's.)
        if (prev === results[j]?.type && j < i - 1 && !/^if\b/.test(norm(questionText(descs[i - 1])))) continue;
        if (prev) {
          results[i] = { type: prev, part: null, score: 1, source: 'follow-up', sectionScope: scopes[i] };
          if (prev === results[j].type)
            Object.assign(results[i], { part: 'details', about: norm(questionText(descs[j])) });
          // Not asked after a "No": nothing for the popup to say your profile lacks.
          if (LIST_KINDS.includes(descs[j].kind)) results[i].follows = j;
          return;
        }
      }
    });

    // "Please specify" / "If you have selected other, please tell us where" right after "How did you hear about us?":
    // where you heard, once that list's choice is "Other" (content/main.js checks it); "Which One?" right after it
    // (Eploy's "Job Board" → "Google for Jobs / Indeed / … / Other") is the same question.
    results.forEach((r, i) => {
      const prev = results.slice(Math.max(0, i - 2), i).findIndex((x) => x && x.type === 'job.referralSource');
      const q = norm(questionText(descs[i]));
      // Carlsquare's "Additional Details (e.g., Referrer's Name/Event)" after "How did you hear…?" is that list's box
      // for the answer it lacks, whatever its example names.
      // DRW's "Please provide additional detail if appropriate." too, and GP Bullhound's "Enter the name" of the "other".
      const details =
        /^(please )?((provide|give|add|share) )?(any )?(additional|more|further|other) (details?|information)\b/.test(
          q,
        ) ||
        /^(please )?(enter|give|provide|specify|state) (the|its) name( of (the )?(source|site|website|platform|job board|publication|other))?$/.test(
          q,
        );
      if (prev < 0 || (r && r.type && !details)) return;
      const at = Math.max(0, i - 2) + prev;
      // Never the box for one named answer ("If you selected 'A friend or relative', please put their full name").
      const named =
        /\b(name|friend|relative|employee|referr\w*|colleague|event|which (event|university|school))\b/.test(q);
      if (
        ['text', 'textarea'].includes(descs[i].kind) &&
        (!named || details) &&
        (details || SPECIFY.test(q) || /^if (you (have )?(selected|chose|picked|ticked) )?other\b|^other\b/.test(q))
      )
        results[i] = {
          type: 'job.referralSource',
          part: 'specify',
          score: 1,
          source: 'follow-up',
          follows: at,
          sectionScope: scopes[i],
        };
      else if (
        LIST_KINDS.includes(descs[i].kind) &&
        /^(which one|which|please (select|specify)|specify|source)$/.test(q)
      )
        results[i] = { type: 'job.referralSource', part: null, score: 1, source: 'follow-up', sectionScope: scopes[i] };
    });

    // Qube's "Which QRT campus event did you attend?… Please enter N/A if not applicable." and Hypersonica's "Where did you
    // see our branded vehicle?" after "How did you hear about us?": asked of those who picked that one of its answers, and
    // never your own university for the one it "…Please specify which university…" of the event.
    // ("Which university did you attend?" is still yours, though one of the answers is "I attended a university event".)
    results.forEach((r, i) => {
      const list = [i - 1, i - 2].find(
        (j) => results[j]?.type === 'job.referralSource' && LIST_KINDS.includes(descs[j].kind),
      );
      if (list == null || /^job\.referr/.test(r?.type) || descs[i].formIndex !== descs[list].formIndex) return;
      if (
        /^edu\./.test(r?.type) &&
        !/\b(events?|fairs?|talks?|presentations?|society)\b/.test(norm(questionText(descs[i])))
      )
        return;
      const only =
        /^(which|where|what|when|who)\b/.test(norm(questionText(descs[i]))) && sourceNamed(descs[i], descs[list]);
      if (only) results[i] = { ...r, type: null, follows: list, onlyAfter: only };
    });

    // "If yes, please explain" and "If yes, please provide your visa type and expiration date." after a list about
    // sponsorship (Norwest, ATLAS SP, DV Trading): why you need it, once that is a Yes.
    results.forEach((r, i) => {
      if ((r && r.type) || !TEXT_KINDS.has(descs[i].kind)) return;
      const q = norm(questionText(descs[i]));
      if (
        !/^if (yes|so)\b/.test(q) ||
        !/^if (yes|so) (please )?(explain|elaborate|specify|(give|provide|share|enter|add) (any |more |further |additional )?(details?|information)|clarify)\b|\b(visa|sponsorship|work (permit|authori[sz]ation)|immigration)\b/.test(
          q,
        )
      )
        return;
      const on = hangsOn(descs, results, i);
      if (on >= 0 && results[on]?.type === 'job.sponsorship')
        results[i] = {
          type: 'job.sponsorshipDetails',
          part: null,
          about: askedWithOptions(descs[on]),
          score: 1,
          source: 'follow-up',
          follows: on,
          sectionScope: scopes[i],
        };
    });

    // "If Other, Please Specify" right after any other list the profile answers (CTC's "State (If N/A, Select Other)",
    // SpaceX's "Citizenship Status" before "If (f) Other, please explain"): what the profile says, once that list is on
    // "Other". Never after a diversity question (that "please specify" is the person's own words) or a password.
    results.forEach((r, i) => {
      if (i === 0 || !['text', 'textarea'].includes(descs[i].kind)) return;
      // Microsoft Forms' "Other answer" box inside a choice question is that list's, whatever its question says.
      const other = /^other\b/.test(norm(descs[i].signals.label || descs[i].signals.aria || ''));
      if (r && r.type && !other) return;
      const q = norm(questionText(descs[i]));
      // "…or write N/A if you selected another answer" is the N/A pass's (below).
      if (NA_UNLESS_OTHER.test(q)) return;
      if (
        !other &&
        !SPECIFY.test(q) &&
        !/^if (you (have )?(selected|chose|picked|ticked|answered) )?(\w )?other\b|^other\b/.test(q)
      )
        return;
      const prev = results[i - 1];
      if (!prev || !prev.type || prev.part || !LIST_KINDS.includes(descs[i - 1].kind)) return;
      if (/^(eeo\.|account\.|cc\.|consent$|optIn$|referee$|page$|custom$|na$|billing\.)/.test(prev.type)) return;
      results[i] = {
        type: prev.type,
        index: prev.index,
        part: 'specify',
        score: 1,
        source: 'follow-up',
        follows: i - 1,
        sectionScope: scopes[i],
      };
    });

    // The same box a few lists further down, saying which list it is for: mthree's "If you selected "Other" as your school
    // above, please enter the name of your school…" after its Discipline, Stripe's "…If you did not see your University
    // listed in the previous question, please let us know your school name here."
    results.forEach((r, i) => {
      const named = TEXT_KINDS.has(descs[i].kind) && norm(questionText(descs[i])).match(OTHER_OF);
      if (!named) return;
      const type = OTHER_OF_TYPES.find(([re]) => re.test(named[1]))[1];
      const before = results.slice(0, i).flatMap((x, j) => (x?.type === type && i - j <= 14 ? [j] : []));
      // ("…your University…" under two education entries: the university's list, not your school's below it.)
      const studied = (profile && profile.education) || [];
      const atUni = (e) =>
        !!e &&
        F()
          .entryLevels(e)
          .some((l) => /^(bachelor|master|doctorate)$/.test(l));
      const uni =
        type === 'edu.school' && /university|college/.test(named[1]) && before.filter((j, k) => atUni(studied[k]));
      const at = (uni && uni.length ? uni : before.filter((j) => i - j <= 6)).at(-1);
      if (at == null) return;
      results[i] = {
        ...{ type, index: results[at].index, unlisted: true, score: 1, source: 'follow-up', sectionScope: scopes[i] },
        follows: LIST_KINDS.includes(descs[at].kind) ? at : null,
      };
    });

    // iCIMS's "If your school is not listed, enter it here" right after its School list: the box for an answer the
    // list lacks, the same entry's (decide.field fills it only when the list took nothing).
    results.forEach((r, i) => {
      if (
        (r && r.type) ||
        !['text', 'textarea'].includes(descs[i].kind) ||
        !UNLISTED.test(norm(questionText(descs[i])))
      )
        return;
      const at = [i - 1, i - 2].find(
        (j) => j >= 0 && results[j] && results[j].type && LIST_KINDS.includes(descs[j].kind),
      );
      const list = at != null ? results[at] : null;
      if (
        !list ||
        list.follows != null ||
        /^(eeo\.|account\.|cc\.|consent$|optIn$|referee$|page$|custom$|na$|billing\.)/.test(list.type)
      )
        return;
      results[i] = {
        type: list.type,
        part: list.part,
        unlisted: true,
        score: 1,
        source: 'follow-up',
        follows: at,
        sectionScope: scopes[i],
      };
    });

    // Maven's "If you selected 'Other' for the above question, please specify here or write N/A if you selected another
    // answer" after a list: "N/A" unless that list is on "Other" (content/main.js checks), when it is left for you.
    results.forEach((r, i) => {
      if ((r && r.type) || !['text', 'textarea'].includes(descs[i].kind)) return;
      const q = norm(questionText(descs[i]));
      // "If yes, what was your last year of employment? Type N/A if not applicable" needs an actual No.
      const ifNo =
        (!descs[i].maxLength || descs[i].maxLength >= 3) &&
        /^if (yes|so)\b.*\b(type|enter|write|put) n a if not applicable$/.test(q);
      if (!ifNo && !NA_UNLESS_OTHER.test(q)) return;
      const before = (ifNo ? [i - 1] : [i - 1, i - 2]).find(
        (j) =>
          j >= 0 &&
          LIST_KINDS.includes(descs[j].kind) &&
          descs[j].formIndex === descs[i].formIndex &&
          (!ifNo || (yesNoOptions(descs[j]) && norm(descs[j].signals?.section) === norm(descs[i].signals?.section))),
      );
      if (before != null)
        results[i] = {
          type: 'na',
          part: null,
          score: 1,
          source: 'follow-up',
          follows: before,
          ifNo,
          sectionScope: scopes[i],
        };
    });

    // Every other follow-up: the list it hangs on, whose answer says whether it is asked of you (decide.conditionFails).
    results.forEach((r, i) => {
      if ((r && r.follows != null) || !HANGS.test(norm(questionText(descs[i])))) return;
      const on = hangsOn(descs, results, i);
      if (on < 0) return;
      results[i] = Object.assign(r || { type: null }, { follows: on });
      // Optiver's "If so, please explain (visa status and expiration)…": of the country its list is about, "I currently
      // require sponsorship to work in the US", wherever else the form would take you.
      // Solomon Partners' too, after "Are you legally authorized to work for any employer in the United States?".
      if (r?.type === 'job.sponsorship' && /^job\.(sponsorship|authorized)$/.test(results[on]?.type))
        r.about = askedWithOptions(descs[on]);
    });

    // "If you selected a response to the prior question other than "none of the above"…" right after a sanctions
    // question (its options unseen in a closed dropdown): that question's follow-up.
    results.forEach((r, i) => {
      if ((r && r.type) || !(F().KINDS.CHOICE.includes(descs[i].kind) || descs[i].kind === 'checkbox')) return;
      if (!F().isSanctionsFollowUp(norm(questionText(descs[i])))) return;
      if (results.slice(Math.max(0, i - 2), i).some((x) => x && x.type === 'compliance.sanctions'))
        results[i] = {
          type: 'compliance.sanctions',
          part: null,
          score: 1,
          source: 'follow-up',
          sectionScope: scopes[i],
        };
    });

    // Eurazeo's two uploads under "Upload your resume and cover letter", the second "Untitled file upload field": one each.
    results.forEach((r, i) => {
      const before = results[i - 1];
      if (
        descs[i].kind !== 'file' ||
        (r?.type && r.type !== 'file.resume') ||
        before?.type !== 'file.resume' ||
        descs[i - 1].multiple
      )
        return;
      const over = norm(questionText(descs[i - 1]));
      if (!NAMELESS_UPLOAD.test(norm(questionText(descs[i]))) || !/\bcover letter\b/.test(over)) return;
      if (
        descs[i].signals?.section === descs[i - 1].signals?.section &&
        !results.some((x) => x?.type === 'file.coverLetter')
      )
        results[i] = { type: 'file.coverLetter', part: null, score: 1, source: 'follow-up', sectionScope: scopes[i] };
    });

    // An upload that says it is for your CV ("Resume*", "Upload CV") is where it goes: one that names it nowhere, not
    // even in its id ("file-input", "Other", "Additional Files"), never gets it a second time. Dayforce's "Attachment"
    // (id …_files_resume) is still the CV's.
    const namesCv = (d, weight) =>
      signalTexts(d).some((t) => t.weight >= weight && /\b(resumes?|cvs?|curriculum|lebenslauf)\b/.test(t.text));
    const prelimTypes = results.filter((r) => r && r.type).map((r) => r.type);
    const hasEduPaired =
      prelimTypes.includes('edu.school') && prelimTypes.some((t) => /^(exp\.|links\.linkedin$|summary$)/.test(t));
    const hasJobRoleSignal =
      prelimTypes.includes('links.linkedin') &&
      descs.some((d) => {
        const s = d.signals || {};
        return (
          JOB_ROLE_SECTION_RE.test(String(s.section || '')) ||
          /\b(internship|job application|this (?:role|position|internship|vacancy)|work (?:here|for us|with us))\b/i.test(
            questionText(d),
          )
        );
      });
    const hasJobSourceSignal = results.some(
      (r, i) =>
        r &&
        r.type === 'job.referralSource' &&
        (/\b(job|role|position|vacancy|opening|career|internship|application)\b/i.test(questionText(descs[i])) ||
          (descs[i].options || []).some((o) => JOB_SOURCE_OPTION_RE.test((o && o.text) || ''))),
    );
    const prelimJobContext =
      Boolean(pagePlatform && pagePlatform !== 'general') ||
      JOB_HOST_RE.test(pageHost) ||
      JOB_PAGE_RE.test(pageTitle + ' ' + pageUrl) ||
      hasEduPaired ||
      hasJobRoleSignal ||
      hasJobSourceSignal ||
      results.some(
        (r, i) => r && r.type && F().JOB_TYPES.test(r.type) && (r.type !== 'file.resume' || namesCv(descs[i], 0)),
      );

    // On a form that takes your CV: EPS's "Enquiry Type" [General Enquiry | Job Application], and a "Message" where the
    // page asks for a letter and has nowhere else for one (Roxel's "…send us your CV and motivation letter").
    const takesCv = results.some((r) => r?.type === 'file.resume');
    const takesLetter = results.some((r) => /^(file\.)?coverLetter$/.test(r?.type || ''));
    results.forEach((r, i) => {
      if (!takesCv || (r && r.type)) return;
      const q = norm(questionText(descs[i]));
      const set = (type) => (results[i] = { type, part: null, score: 1, source: 'page', sectionScope: scopes[i] });
      if (LIST_KINDS.includes(descs[i].kind) && ENQUIRY_KIND.test(q)) set('job.enquiry');
      else if (!takesLetter && descs[i].kind === 'textarea' && A_MESSAGE.test(q) && pageOpts.asksLetter)
        set('coverLetter');
    });

    if (results.some((r, i) => r && r.type === 'file.resume' && namesCv(descs[i], 0.75)))
      results.forEach((r, i) => {
        if (r && r.type === 'file.resume' && !namesCv(descs[i], 0))
          Object.assign(r, { type: null, dropped: 'file.resume' });
      });
    // Non-job file uploads (Tally "Upload any graphic elements...") must never get a CV attached.
    if (!prelimJobContext)
      results.forEach((r, i) => {
        if (r && r.type === 'file.resume' && !namesCv(descs[i], 0))
          Object.assign(r, { type: null, dropped: 'file.resume' });
      });

    // A bare "Title" near work-history fields stays exp.title; near personal/address fields or in a Personal Details
    // section it is Mr / Ms (name.prefix); on a ticket/post/event form with neither nearby it is left alone.
    results.forEach((r, i) => {
      // …as is Arctic Lake's "Position" under "Personal Details", which holds the one you are applying for.
      const q = norm(questionText(descs[i]));
      if (!r || r.type !== 'exp.title' || !/^(title|position|role)$/.test(q)) return;
      const window = results.slice(Math.max(0, i - 2), i + 3).filter((x) => x && x !== r && x.type);
      const nearJob = window.some(
        (x) => /^exp\./.test(x.type) || /^(job\.currentCompany|gen\.(start|end))$/.test(x.type),
      );
      if (nearJob) return;
      if (q !== 'title') {
        const { section, group } = descs[i].signals || {};
        const own = [section, group].some((t) => PERSONAL_SECTION_RE.test(norm(t)));
        const jobs =
          SECTION_HEADINGS.exp.test(norm(section)) ||
          results.some((x) => x && x !== r && /^(exp\.|job\.currentCompany)/.test(x.type));
        if (own || !jobs) Object.assign(r, { type: 'job.applyingFor', index: 0, entry: false });
        return;
      }
      const nearPersonal =
        window.some((x) => PERSONAL_TITLE_NEAR.test(x.type)) ||
        PERSONAL_SECTION_RE.test(norm((descs[i].signals || {}).section));
      if (nearPersonal) Object.assign(r, { type: 'name.prefix', dropped: 'exp.title' });
      else Object.assign(r, { type: null, dropped: 'exp.title' });
    });

    // Appian's "Primary Mailing Address": one box for the whole address when the form has no city or postcode box; not
    // its region and country when it asks for those apart (Cambridge Associates' "Country", "District / Region").
    if (!results.some((r) => r && ['address.city', 'address.postalCode', 'address.full'].includes(r.type))) {
      const apart = results.some((r) => r && ['address.country', 'address.state'].includes(r.type));
      results.forEach((r, i) => {
        const q = norm(questionText(descs[i]));
        if (
          r &&
          r.type === 'address.line1' &&
          descs[i].kind === 'text' &&
          !/\b(line|street|house|building|flat|1)\b/.test(q)
        )
          r.part = apart ? 'withCity' : 'oneLine';
      });
    }

    const state = {
      edu: { index: -1, seen: new Set(), run: new Set(), labels: new Set() },
      exp: { index: -1, seen: new Set(), run: new Set(), labels: new Set() },
      lang: { index: -1, seen: new Set(), run: new Set(), labels: new Set() },
    };
    let prev = null;
    let detached = null; // the section of a run of one-off questions, all about the first entry
    for (let i = 0; i < results.length; i++) {
      let r = results[i];
      if (!r || !r.type) {
        // Bare "Subject" inside a flat education block (no heading on the field) is still edu.field.
        const q = questionText(descs[i]);
        if (prev === 'edu' && norm(q) === 'subject') {
          r = results[i] = { type: 'edu.field', part: null, score: 0.8, source: 'section', sectionScope: scopes[i] };
        } else {
          // A question none of the rules knew ("Is this your first application to us this year?") ends the stretch: the
          // "Degree title" after it is no second entry's.
          if (/\?\s*$/.test(q) || norm(q).split(' ').length >= 6) prev = null;
          continue;
        }
      }
      // A list's "please specify" box answers for the list: the same entry, never the next one.
      if ((r.part === 'specify' || r.unlisted) && r.follows != null) {
        const list = results[r.follows];
        if (list && list.type === r.type && list.index != null)
          Object.assign(r, { index: list.index, entry: list.entry });
        continue;
      }
      if (r.type === 'custom') {
        prev = null;
        continue;
      }
      // "How well do you speak French?" is a question of its own, not one of a language entry's boxes.
      if (r.language && /^lang\./.test(r.type)) {
        r.index = 0;
        prev = null;
        detached = null;
        continue;
      }
      // Billing / shipping checkout fields never join an experience/education history block (prevents WooCommerce's
      // billing_company from hijacking billing_country into exp.country).
      if (scopes[i] === 'billing' || scopes[i] === 'shipping') {
        if (groupOf(r.type)) r.index = 0;
        prev = null;
        detached = null;
        continue;
      }
      // A standalone Company/Organization box on a non-job form (checkout/contact/registration without adjacent work
      // history fields) never hijacks subsequent Country / City / State / Postcode boxes.
      if (
        !prelimJobContext &&
        r.type === 'exp.company' &&
        !results
          .slice(i + 1, i + 4)
          .some((x) => x && x.type && /^(exp\.(title|start|end|current|description|supervisor)|gen\.)/.test(x.type))
      ) {
        r.index = 0;
        prev = null;
        detached = null;
        continue;
      }
      // Under "Secondary education" / "A-levels": dates are that school's, places and addresses not yours.
      if (F().eduLevelOf(norm(questionText(descs[i]))) === 'highschool') {
        if (r.type === 'gen.start' || r.type === 'gen.end') {
          Object.assign(r, { type: 'edu' + r.type.slice(3), index: 0 });
          prev = null;
          continue;
        }
        if (r.type.startsWith('gen.') || r.type.startsWith('address.') || r.type === 'location') {
          r.dropped = r.type;
          r.type = null;
          continue;
        }
      }
      // The entry a box of no section of its own ("From", "Location", "Country") belongs to: the one just before, but
      // never a language's, which holds no dates, places or descriptions.
      const host = prev === 'lang' ? null : prev;
      // Paylocity's "School Type" [High School | College / University | …] after a school's name: what that school is, not
      // the kind you went to at 11.
      if (r.type === 'eeo.schoolType' && host === 'edu' && state.edu.run.has('edu.school:')) r.type = 'edu.schoolType';
      // "Summary" between a job's dates and title describes that job (Breezy's work history); in an education block it
      // is not your personal summary unless the heading explicitly left education.
      if (host && r.type === 'summary' && /^(summary|description)$/.test(norm(questionText(descs[i])))) {
        const sec = norm((descs[i].signals || {}).section);
        const leftEdu = host === 'edu' && sec && !SECTION_HEADINGS.edu.test(sec);
        if (host === 'exp') r.type = 'exp.description';
        else if (!leftEdu) {
          r.dropped = r.type;
          r.type = null;
          continue;
        }
      }
      if (r.type.startsWith('gen.')) {
        const lead = leadsInto(results, descs, i, host, state);
        const into = lead || host;
        let target = into && (r.type !== 'gen.description' || into === 'exp') ? into + r.type.slice(3) : null;
        // "Start Date" right after an entry's graduation date ("Year of Graduation, Degree Classification, Start Date"
        // on Teamtailor) is not that entry's start: entries give their start first.
        const run = into && !lead ? [...state[into].run] : [];
        if (
          r.type === 'gen.start' &&
          run.some((k) => k.startsWith(into + '.end:')) &&
          !run.some((k) => k.startsWith(into + '.start:'))
        )
          target = null;
        // "Start month" in no education or job entry, under a heading about the job ("The role", "Availability"):
        // when you could start.
        if (!into && r.type === 'gen.start' && ROLE_SECTION.test(norm((descs[i].signals || {}).section))) {
          r.type = 'job.startDate';
          prev = null;
          detached = null;
          continue;
        }
        if (!target) {
          r.dropped = r.type;
          r.type = null;
          continue;
        }
        r.type = target;
      } else if (prev && ABOUT_YOU_TYPES.includes(r.type) && ABOUT_YOU.test(norm(questionText(descs[i])))) {
        // "Which country do you live in?" right after the education section is still about you.
        prev = null;
        detached = null;
        continue;
      } else if (host && (r.type === 'location' || r.type === 'address.city')) {
        // A "City" box of its own takes the entry's city alone: its "Country" is asked apart.
        if (r.type === 'address.city') r.part = 'city';
        r.type = host + '.location';
      } else if (host && r.type === 'address.country') {
        // "Country" in an education or job entry: the school's or employer's, from that entry's location.
        r.type = host + '.country';
      } else if (
        host &&
        (/^address\.(state|postalCode)$/.test(r.type) ||
          (/^address\.line[12]$/.test(r.type) && inHistory(host, descs[i])))
      ) {
        // The school's or employer's state, not yours; and its street, where the page says that it is: iCIMS's "Address" in
        // "Professional Experience (1)", under "Work Experience" (an address after the section, under a heading of its own,
        // is still yours). `of` says whose, by the same proof.
        const of = inHistory(host, descs[i]) ? { of: { kind: host, index: Math.max(0, state[host].index) } } : null;
        Object.assign(r, { dropped: r.type, type: null }, of);
        continue;
      }
      // Capgemini's "Is your postgraduate degree completed or still predicted?", then "If you selected Predicted Status,
      // which month will you complete this qualification?": that degree's month, nothing without one.
      if (
        r.type === 'edu.end' &&
        /^if you (selected|chose) (predicted|expected)\b/.test(norm(questionText(descs[i])))
      ) {
        const k = [1, 2, 3].map((n) => i - n).find((j) => j >= 0 && results[j] && results[j].type === 'edu.completed');
        const level = k != null ? F().eduLevelOf(norm(questionText(descs[k]))) : null;
        if (level) {
          const at = ((profile && profile.education) || []).findIndex((e) => F().entryLevels(e).includes(level));
          if (at < 0) Object.assign(r, { type: null, dropped: 'edu.end' });
          else r.index = at;
          prev = null;
          detached = null;
          continue;
        }
      }
      const g = groupOf(r.type);
      // "Name of secondary school" or "Undergraduate GPA" is answered from the entry at that level, wherever it is.
      if (!g || (g === 'edu' && F().eduLevelOf(norm(questionText(descs[i]))))) {
        if (g) r.index = 0;
        prev = null;
        detached = null;
        continue;
      }
      const st = state[g];
      // D. E. Shaw's "GPA/Grade (Major) Achieved" and "(Cumulative) Achieved" are two grades of one degree.
      const gpaOf = /^edu\.gpa/.test(r.type) && norm(questionText(descs[i])).match(/\b(major|cumulative)\b/);
      const key = r.type + ':' + (r.part || '') + (gpaOf ? ':' + gpaOf[1] : '');
      // "When is your expected year of graduation? [2023 … 2032]" then a box asking the same thing: the box is for an
      // answer the list didn't have, never the next entry. Capgemini's "Please state your exact degree title" after its
      // list of degrees asks for more than the list did, of the same degree.
      const before = results[i - 1];
      const qNorm = norm(questionText(descs[i]));
      if (
        st.seen.has(key) &&
        before &&
        before.type === r.type &&
        LIST_KINDS.includes(descs[i - 1].kind) &&
        ['text', 'textarea'].includes(descs[i].kind)
      ) {
        // Capula's "Please enter the specific name of your degree course/ major" after its list of broad ones too.
        if (/\b(exact|full|complete|official|specific)\b/.test(norm(questionText(descs[i])))) {
          Object.assign(r, { index: before.index || 0, entry: before.entry });
          prev = g;
          continue;
        }
        // "If your year of graduation is not listed, please specify.": your answer when the list hasn't got it.
        if (UNLISTED.test(norm(questionText(descs[i])))) {
          Object.assign(r, { index: before.index || 0, entry: before.entry, unlisted: true, follows: i - 1 });
          prev = g;
          continue;
        }
        r.dropped = r.type;
        r.type = null;
        continue;
      }
      if (detached !== g && graduationAsked(st, r, key, qNorm)) {
        if (st.index === 0) st.labels.add(qNorm);
        r.index = 0;
        prev = g;
        continue;
      }
      // "Full degree title" in a box a few fields after the degree's list (Lloyds: type, subject area, then the
      // title) is more of the same degree, wherever it comes in the entry: never the next entry.
      if (
        st.seen.has(key) &&
        st.index >= 0 &&
        TEXT_KINDS.has(descs[i].kind) &&
        /\b(exact|full|complete|official)\b/.test(norm(questionText(descs[i])))
      ) {
        Object.assign(r, { index: detached === g ? 0 : st.index, entry: true });
        prev = g;
        continue;
      }
      if (prev !== g) {
        detached = null;
        st.run = new Set(); // what this stretch of the section has had
      }
      st.run.add(key);
      // Back after other questions with something this section already had: a new entry only when
      // it starts the way the first one did and goes on for more than one field.
      // "Please re-confirm the university you currently attend" among the screening questions is about the same
      // entry; a second "School" box starts the next one.
      const sameLabel = qNorm === st.leadLabel || qNorm.split(' ').length <= 3;
      // So is a question of its own after the entries, even one the last entry hasn't had: "What year will you / did
      // you graduate from your most recent study?" among Phenom's screening questions is your degree's, not the school
      // entry's above them.
      // Chicago Trading Co's "What is your expected graduation month?" after Greenhouse's education block (an
      // unrecognised "Alternate Email" between them) asks again what the entry had: still your degree, not a new entry.
      // Lever's "What is your current degree program?" after an earlier degree question also asks about entry 0.
      const qLen = qNorm.split(' ').length;
      // Tower's "Current University", "Expected Graduation Date" and "Major(s)" after Greenhouse's education block: a
      // "current" the block's own boxes don't say, about what it had.
      const current = /\b(current|currently|most recent|latest|highest)\b/.test(qNorm);
      const ownQuestion =
        st.index >= 0 &&
        ((key !== st.lead && qLen >= 6) ||
          (current && (qLen >= 5 || (qLen > 1 && st.seen.has(key) && qNorm !== st.leadLabel))));
      if (
        !detached &&
        ((prev !== g &&
          ((st.seen.has(key) && (key !== st.lead || runLength(results, i, g) < 2 || !sameLabel)) || ownQuestion)) ||
          (ownQuestion && st.seen.has(key)))
      )
        detached = g;
      if (detached === g) {
        r.index = 0;
        prev = g;
        continue;
      }
      // "What is your GPA?" right under Greenhouse's education block, whose entries ask for no grade: the block is
      // complete, so it is a question of its own about your degree, never the last entry's (your A-levels').
      if (
        st.index > 0 &&
        ONCE.test(r.type) &&
        !st.first.has(key) &&
        !st.seen.has(key) &&
        [...st.first].every((k) => st.seen.has(k))
      ) {
        r.index = 0;
        prev = g;
        continue;
      }
      if (st.index < 0 || st.seen.has(key)) {
        if (st.index === 0) st.first = st.seen;
        st.index++;
        st.seen = new Set();
        st.run = new Set([key]);
        if (st.index === 0) {
          st.lead = key;
          st.leadLabel = qNorm;
        }
      }
      st.seen.add(key);
      if (st.index === 0) st.labels.add(qNorm);
      r.index = st.index;
      // One of an entry's boxes (iCIMS's "Did You Graduate?" after its School, Degree and Major), not a question of its
      // own about the section.
      r.entry = st.seen.size > 1 || runLength(results, i, g) > 1;
      prev = g;
    }

    markUnusedJobs(descs, results, profile, pageOpts.workFieldState);
    nameLanguages(results, profile, pageOpts.holds);

    // Split phone pair: either tel-area-code + phone, or an unclassified "Area code" right before a phone box.
    for (let i = 0; i < results.length - 1; i++) {
      const a = results[i];
      const b = results[i + 1];
      if (descs[i].formIndex !== descs[i + 1].formIndex || scopes[i] !== scopes[i + 1]) continue;
      if (
        (!a || !a.type) &&
        ['text', 'tel', 'number'].includes(descs[i].kind) &&
        /^(phone |tel(ephone)? )?area ?code$/.test(norm(questionText(descs[i]))) &&
        b &&
        b.type === 'phone' &&
        !b.part
      ) {
        results[i] = { type: 'phone', part: 'area', score: 0.9, source: 'section', sectionScope: scopes[i] };
        b.part = 'local';
        continue;
      }
      if (a && a.type === 'phone' && a.part === 'area' && b && b.type === 'phone' && !b.part) b.part = 'local';
    }

    // A country-code box speaks for the number box beside it (Workday's "Country Phone Code" then "Phone Number",
    // react-phone-number-input's country menu then its number box): that one takes the number without its code. A
    // phone box elsewhere on the page takes the whole number (a "+{44} 0000 000000" mask makes "07386…" a wrong one).
    // So does one marked "tel-national" with no such box before or after it (Molson Coors' "Phone": "7700 900123" is
    // nobody's number), unless it asks for the number "without country code".
    const codeBoxes = results.map((r, i) => (r && r.type === 'phone.countryCode' ? i : -1)).filter((i) => i >= 0);
    results.forEach((r, i) => {
      if (!isPhone(r) || r.part) return;
      const national = r.type === 'phone.national';
      const near = (c) =>
        national ? !results.slice(Math.min(c, i) + 1, Math.max(c, i)).some(isPhone) : Math.abs(c - i) <= 2;
      const beside =
        codeBoxes.some((c) => near(c) && descs[c].formIndex === descs[i].formIndex) ||
        NO_DIAL_CODE.test(norm(questionText(descs[i])));
      if (national ? !beside : beside || codeBoxes.length)
        Object.assign(r, { type: 'phone', part: beside ? 'national' : 'whole' });
    });

    // Per-form signup detection (so dual Login+Signup pages like Hacker News never mark Login as signup, and
    // change-password forms with "Current password" never generate a new password), plus hasSeparateEmail and mirrorOf.
    let anySignup = false;
    const singleForm = formGroups.size === 1;
    for (const idxs of formGroups.values()) {
      const pwIdxs = idxs.filter(
        (i) => descs[i].kind === 'password' || (results[i] && results[i].type === 'account.password'),
      );
      const confirmIdxs = idxs.filter((i) => results[i] && results[i].type === 'account.passwordConfirm');
      const hasNewPwAC = idxs.some((i) => autocompleteTokensOf(descs[i]).includes('new-password'));
      const hasCurrentPwAC = idxs.some((i) => autocompleteTokensOf(descs[i]).includes('current-password'));
      const hasCurrentPwLabel = pwIdxs.some((i) =>
        /\b(current|old|existing) pass(word|phrase)?\b/.test(
          signalTexts(descs[i])
            .map((t) => t.text)
            .join(' '),
        ),
      );
      const isChangePassword = hasCurrentPwLabel || (hasCurrentPwAC && (hasNewPwAC || pwIdxs.length >= 2));

      let formSignup = false;
      if (!isChangePassword) {
        if (pwIdxs.length >= 2 || confirmIdxs.length > 0 || hasNewPwAC) {
          formSignup = true;
        } else if (pwIdxs.length === 1 && !hasCurrentPwAC) {
          // Strip scheme + host + query so "login.mailchimp.com/signup/" matches "/signup/", never the "login." subdomain.
          const pagePath = String(pageUrl || '')
            .trim()
            .replace(/^[a-z][a-z\d+.-]*:\/\/[^/?#]*/i, '')
            .replace(/[?#].*$/, '');
          const fieldHeadings = norm(
            idxs
              .map((i) => {
                const s = descs[i].signals || {};
                return [s.section, s.group, s.ancestors].filter(Boolean).join(' ');
              })
              .join(' '),
          );
          const headings = norm([fieldHeadings].concat(singleForm ? [pageTitle, pagePath] : []).join(' '));
          const signupUrl =
            singleForm && /(?:^|\/)(sign[-_]?up|register|registration|create[-_]?account)(?:\/|$)/i.test(pagePath);
          const formTypes = idxs.map((i) => results[i] && results[i].type).filter(Boolean);
          const hasEmail = formTypes.some((t) => t === 'email' || t === 'email.school');
          const hasUser = formTypes.includes('account.username');
          const hasName = formTypes.some((t) => /^name\.(first|last|full|display)$/.test(t));
          const hasPhone = formTypes.includes('phone');
          const idFamilies = (hasEmail ? 1 : 0) + (hasUser ? 1 : 0) + (hasName ? 1 : 0) + (hasPhone ? 1 : 0);
          if (
            (signupUrl && !LOGIN_HEADING_RE.test(fieldHeadings)) ||
            (SIGNUP_HEADING_RE.test(headings) && !LOGIN_HEADING_RE.test(headings)) ||
            idFamilies >= 2
          )
            formSignup = true;
        }
      }
      if (formSignup) anySignup = true;

      const formHasEmail = idxs.some(
        (i) => results[i] && (results[i].type === 'email' || results[i].type === 'email.school'),
      );
      for (const i of idxs) {
        const r = results[i];
        if (!r || !r.type) continue;
        if (r.type === 'account.password' || r.type === 'account.passwordConfirm' || r.type === 'account.username') {
          const isExplicitCurrent =
            r.type === 'account.password' && autocompleteTokensOf(descs[i]).includes('current-password');
          r.signup = isExplicitCurrent ? false : formSignup;
          if (r.type === 'account.username' && formHasEmail) r.hasSeparateEmail = true;
        }
        const family = MIRROR_FAMILY[r.type];
        if (family) {
          let primary = null;
          const pos = idxs.indexOf(i);
          for (let pass = 0; pass < 2 && primary == null; pass++) {
            for (let k = pos - 1; k >= 0; k--) {
              const j = idxs[k];
              const prevR = results[j];
              if (!prevR || !prevR.type || !family.test(prevR.type)) continue;
              if (prevR.type === 'phone' && prevR.part && !['national', 'whole'].includes(prevR.part)) continue;
              if (pass === 0 && scopes[j] !== scopes[i]) continue;
              primary = j;
              break;
            }
          }
          r.mirrorOf = primary;
        }
      }
    }

    const types = results.filter((r) => r && r.type).map((r) => r.type);
    const passwordFields = descs.filter((d) => d.kind === 'password').length;
    // "Are you legally authorized to work in the United States?" then "Will you require sponsorship for employment
    // visa status?": a work question that names no country is about the one the form's other work questions name.
    const asked = new Set();
    results.forEach((r, i) => {
      if (r && /^job\.(authorized|sponsorship|visa)$/.test(r.type))
        F()
          .countriesAsked(norm(questionText(descs[i])), descs[i].options)
          .codes.forEach((c) => asked.add(c));
    });
    let formCountries = [...asked];
    const members = formCountries.filter((c) => c !== 'EU');
    if (members.length && members.every((c) => JTF.geo.workRights([c]).has('EU'))) formCountries = members;

    // 4-way formKind classification in strict priority order: job -> checkout -> account -> questionnaire -> general.
    const hasBillingSection =
      results.some((r) => r && r.sectionScope === 'billing') || types.includes('billing.sameAsShipping');
    const hasShippingSection = results.some((r) => r && r.sectionScope === 'shipping');
    const hasAddressFields = types.some((t) => /^address\.(line1|city|state|postalCode|country|full)$/.test(t));

    const jobContext = prelimJobContext || types.some((t) => F().JOB_TYPES.test(t));
    const allHeadings = [
      pageTitle,
      pageUrl,
      ...descs.map((d) => [(d.signals || {}).section, (d.signals || {}).group].filter(Boolean).join(' ')),
    ].join(' ');
    const contactAddressCount = types.filter((t) =>
      /^(address\.|name\.|email|phone|exp\.company$|location$)/.test(t),
    ).length;
    const checkoutContext =
      !jobContext &&
      (types.some((t) => /^cc\./.test(t)) ||
        (hasShippingSection && hasBillingSection) ||
        types.includes('billing.sameAsShipping') ||
        (CHECKOUT_HINT_RE.test(allHeadings) && contactAddressCount >= 2));

    const hasAccountAuth = types.some((t) => /^(account\.|otp$)/.test(t)) || passwordFields > 0;
    const nonAccountCount = types.filter(
      (t) => !/^(account\.|otp$|email(\.confirm)?$|name\.|consent$|optIn$|page$|human$)/.test(t),
    ).length;
    const accountContext =
      !jobContext &&
      !checkoutContext &&
      (anySignup || (hasAccountAuth && (nonAccountCount <= 3 || ACCOUNT_HINT_RE.test(allHeadings))));

    const unknownOrCustomCount = descs.filter((d, i) => {
      if (!SUBSTANTIVE_KINDS.has(d.kind)) return false;
      const r = results[i];
      return !r || !r.type || r.type === 'custom';
    }).length;
    const hasNonSearch = descs.some((d, i) => !(results[i] && results[i].type === 'page'));
    const questionnaireContext =
      !jobContext &&
      !checkoutContext &&
      !accountContext &&
      (FORM_BUILDER_RE.test(pageHost + ' ' + pageUrl) || (hasNonSearch && unknownOrCustomCount >= 2));

    const formKind = jobContext
      ? 'job'
      : checkoutContext
        ? 'checkout'
        : accountContext
          ? 'account'
          : questionnaireContext
            ? 'questionnaire'
            : 'general';

    // The offices chosen on this form, as its lists hold them now or as your preferred places will fill them: where you
    // would work, for the questions about your right to (fields-work.js jobCountries).
    const offices = results
      .map((r, i) => (r?.type === 'job.locations' && !r.part && OFFICE_CHOSEN(norm(questionText(descs[i]))) ? i : -1))
      .filter((i) => i >= 0);
    const officesChosen = () =>
      offices.flatMap((i) => {
        const listed = !TEXT_KINDS.has(descs[i].kind);
        const held = pageOpts.holds ? pageOpts.holds(i) : '';
        if (held) return [{ text: held, listed }];
        const v =
          profile && F().resolve('job.locations', profile, JTF.decide.contextOf(descs[i], results[i], { jobContext }));
        const picked = v ? JTF.decide.picks(descs[i], v) : [];
        if (picked) return picked.map((k) => ({ text: descs[i].options[k].text, listed }));
        // A list nobody has opened yet holds one office, and nothing says which of yours (Oxford Economics' "What is your
        // preferred office location?" beside "Do you currently have the right to work in the UK?").
        return v && !/^(select|combo|combobox)$/.test(descs[i].kind) ? [{ text: v.text, listed }] : [];
      });

    const context = {
      formKind,
      pageTitle,
      pageUrl,
      officesChosen,
      jobContext,
      checkoutContext,
      accountContext,
      questionnaireContext,
      signup: anySignup,
      hasBillingSection,
      hasShippingSection,
      hasAddressFields,
      formCountries: formCountries.length === 1 ? formCountries : [],
      hasCountryCodeField: types.includes('phone.countryCode'),
      passwordFields,
    };
    return { results, context };
  }

  /* ---------------------------------------------------------- option matching */

  // "No Selection" is SuccessFactors' empty choice (never the answer "No"), "— Make a Selection —" iCIMS's.
  function isPlaceholder(n) {
    // Isio's "Please select if you are not applying for a role based in Northern Ireland" is an answer.
    return (
      !n ||
      /^(select|choose|please (select|choose|specify|make (a|your) (selection|choice))|make (a|your) (selection|choice)|pick (one|an option)|none selected|no selection|nothing selected|click to select)\b(?! (if|this|when|only)\b)/.test(
        n,
      )
    );
  }

  const DECLINE =
    /\bdecline|prefer not|\bnot (specified|disclosed|stated|declared|provided)\b|not (wish|want) to|(don t|do not|does not) wish|(don t|do not) want to|rather not|not to (say|answer|disclose|self identify|specify|provide|state|respond)|choose not|not disclose|undisclosed|wish not to|\bno (answer|response|comment)\b|\bopt out\b|\bwithhold\b/;

  /** Map an answer or option to yes / no / decline / male / female / nonbinary, if it is one. */
  function canonicalOf(text) {
    const t = norm(text);
    if (!t || t.length > 160) return null;
    if (DECLINE.test(t)) return 'decline';
    if (/^(yes|y|true|yep|yeah)\b/.test(t)) return 'yes';
    if (
      /^(no|n|false|nope)\b|^(no thanks|no thank you|disagree|i disagree|do not agree|don t agree|i do not agree)\b/.test(
        t,
      )
    )
      return 'no';
    if (/\bnon ?binary\b|genderqueer|gender ?(non|queer|fluid|nonconforming)|\bnon conforming\b/.test(t))
      return 'nonbinary';
    // "Trans Woman" is its own option, not the Female answer: Redgate's survey lists it, alphabetically, before "Woman".
    if (/^trans(gender)? (wom[ae]n|female|m[ae]n|male)$/.test(t)) return null;
    if (/^(f|female|woman|women)$|\bfemale\b|\bwoman\b/.test(t)) return 'female';
    if (/^(m|male|man|men)$|\bmale\b|^man\b|\bcis ?man\b/.test(t)) return 'male';
    if (
      /\bnot\b|\bdo not\b|\bdon t\b|\bdoes not\b|\bnone\b|\bnever\b|\bhaven t\b|\bwon t\b|\bcannot\b|\bcan t\b/.test(t)
    )
      return 'no';
    if (/\bi am\b|\bi have\b|\bi identify\b|\bi do\b|\bi will\b|\bi can\b|\bi m\b|\bi agree\b/.test(t)) return 'yes';
    // Acknowledgement answers: "I confirm", "Acknowledged", "I accept", "Accept", "Agree".
    // "Acknowledge/Confirm", "Acknowledge & agree", "Understood", Bridgewater's one "Ok" under "Privacy Policy".
    if (
      /^(ok|okay)$|^i (confirm|acknowledge|accept|consent|understand|certify|agree)\b|^(confirm(ed)?|acknowledged?|accept(ed)?|agreed?|agree|understood|consent)( (and )?(confirm(ed)?|acknowledged?|accept(ed)?|agreed?|agree|understood|consent))*$/.test(
        t,
      )
    )
      return 'yes';
    return null;
  }

  // An integrated master's (MEng, MSci, MPhys…) is a first degree as well as a master's.
  const INTEGRATED_MASTERS = /\bintegrated master|\bm ?(eng|sci|phys|math|maths|chem|comp|bio|biol|pharm|geol)\b/;
  const isIntegratedMasters = (n) => INTEGRATED_MASTERS.test(n);

  const DEGREE_GROUPS = [
    ['doctorate', /\bdoctor|\bph ?d\b|\bd ?phil\b|\bjd\b|\bmd\b|\bed ?d\b/],
    [
      'master',
      /\bmaster|\bm ?sc?\b|\bm ?a\b|\bm ?eng\b|\bmba\b|\bm ?tech\b|\bm ?phil\b|\bllm\b|\bmfa\b|post ?graduate|\bgraduate degree/,
    ],
    [
      'bachelor',
      /\bbachelor|\bb ?sc?\b|\bb ?a\b|\bb ?eng\b|\bb ?tech\b|\bbba\b|\bb ?com\b|\bllb\b|\bbfa\b|undergraduate|\bab\b/,
    ],
    ['associate', /\bassociate|\baas\b/],
    // "Advanced Highers", "IB Diploma", "BTEC", "Leaving Certificate", "Abitur": school-leaving qualifications.
    [
      'highschool',
      /high school|(?<!\bpost )secondary|\bged\b|\ba ?levels?\b|\bas levels?\b|\b(i ?)?gcses?\b|\b(advanced )?highers\b|\bib( diploma)?\b|\b(international|european) baccalaureate\b|\bbaccalaureat\b|\bbtecs?\b|\bleaving cert\w*|\babitur\b|\bmatura\b|\bpre ?u\b/,
    ],
  ];

  // School-leaving qualifications that are not one another: Advanced Highers are never "Baccalaureat" (the French
  // one) nor A-levels "GED"; a plain "High School Graduate" or "Secondary School" fits any of them.
  const SCHOOL_QUALIFICATIONS = [
    ['alevel', /\ba ?levels?\b|\bas levels?\b|\bpre ?u\b/],
    ['highers', /\b(advanced )?highers\b/],
    ['ib', /\bib( diploma)?\b|\binternational baccalaureate\b/],
    ['eb', /\beuropean baccalaureate\b/],
    ['bac', /\bbaccalaureat\b|\bbac\b/],
    ['gcse', /\b(i ?)?gcses?\b/],
    ['btec', /\bbtecs?\b/],
    ['leaving', /\bleaving cert\w*/],
    ['abitur', /\babitur\b/],
    ['matura', /\bmatura\b/],
    ['ged', /\bged\b/],
  ];
  const schoolQualifications = (n) => SCHOOL_QUALIFICATIONS.filter(([, re]) => re.test(n)).map(([q]) => q);

  // What a bachelor's or master's is in: "BSc" and "Bachelor of Science", "BA" and "Bachelor of Arts".
  const DISCIPLINES = [
    ['science', /\b[bm] ?sc?\b|\bm ?sci\b|\bof science\b/],
    ['arts', /\b[bm] ?a\b|\bab\b|\bof arts\b/],
    ['fine arts', /\b[bm] ?fa\b|\bof fine arts\b/],
    ['engineering', /\b[bm] ?eng\b|\bof engineering\b/],
    ['business', /\b[bm] ?ba\b|\bbusiness administration\b/],
    ['law', /\bll ?[bm]\b|\bof laws?\b/],
    ['commerce', /\b[bm] ?com\b|\bof commerce\b/],
    ['technology', /\b[bm] ?tech\b|\bof technology\b/],
    ['education', /\b[bm] ?ed\b|\bof education\b/],
  ];
  const disciplines = (n) => DISCIPLINES.filter(([, re]) => re.test(n)).map(([d]) => d);

  function degreeGroup(n) {
    // A Scottish "MA (Hons)" is a first degree.
    if (/\bm ?a\b/.test(n) && /\bhons\b|\bhonours\b/.test(n) && !/\bmaster/.test(n)) return 'bachelor';
    for (const [name, re] of DEGREE_GROUPS) if (re.test(n)) return name;
    return null;
  }

  function jaccard(a, b) {
    if (!a.length || !b.length) return 0;
    const sa = new Set(a);
    const sb = new Set(b);
    let inter = 0;
    for (const t of sa) if (sb.has(t)) inter++;
    return inter / (sa.size + sb.size - inter);
  }

  // "m b a" -> "mba", "ph d" -> "phd": acronyms survive punctuation stripping.
  const squash = (s) => s.replace(/\b([a-z]) (?=[a-z]\b)/g, '$1');

  const FOLD_CHARS = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th' };
  /** Unicode accent + ligature + abbreviation folding ("São Paulo" -> "sao paulo", "U.S.A." -> "usa", "Ms." -> "ms"). */
  function fold(s) {
    const mapped = String(s || '')
      .toLowerCase()
      .replace(/[ßæœøłđðþ]/g, (ch) => FOLD_CHARS[ch] || ch)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    return squash(norm(mapped));
  }

  // Curated domain synonym groups for everyday & checkout option lists.
  const SYNONYM_GROUPS = [
    ['mr', 'mister'],
    ['mrs', 'missus'],
    ['ms'],
    ['miss'],
    ['dr', 'doctor'],
    ['prof', 'professor'],
    ['mx'],
    ['mobile', 'cell', 'cellular', 'mobile phone', 'cell phone', 'cellphone'],
    ['home', 'landline', 'residential', 'home phone'],
    ['work', 'office', 'business phone', 'work phone'],
    ['apartment', 'apt', 'flat', 'unit', 'suite', 'ste'],
    ['personal', 'individual', 'consumer', 'private'],
    ['business', 'company', 'organisation', 'organization', 'corporate', 'commercial', 'enterprise'],
    ['visa'],
    ['mastercard', 'master card', 'mc'],
    ['american express', 'amex'],
    ['discover'],
    ['jcb'],
    ['diners club', 'diners'],
    ['email', 'e mail'],
    ['phone', 'telephone', 'call', 'phone call'],
    ['sms', 'text', 'text message'],
  ];
  const SYNONYM_MAP = new Map();
  for (const grp of SYNONYM_GROUPS) {
    const folded = grp.map(fold);
    const set = new Set(folded);
    for (const term of folded) SYNONYM_MAP.set(term, set);
  }
  const FUZZY_LOW_WEIGHT = new Set(['other', 'general', 'level', 'type', 'status', 'option', 'non', 'all', 'any']);

  function stemOptionToken(t) {
    if (t.length < 5) return t;
    if (t.endsWith('ing') && t.length > 5) return t.slice(0, -3);
    if (t.endsWith('ed') && t.length > 5) return t.slice(0, -2);
    if (/(?:ch|sh|x|z|s)es$/.test(t) && t.length > 5) return t.slice(0, -2);
    if (t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
    return t;
  }

  function fuzzyTokenScore(s, c) {
    const st = U.tokens(s).map(stemOptionToken);
    const ct = U.tokens(c).map(stemOptionToken);
    if (!st.length || !ct.length) return 0;
    const weightOf = (t) => (FUZZY_LOW_WEIGHT.has(t) || t.length <= 3 ? 0.5 : t.length >= 6 ? 1.5 : 1);
    const sIdx = new Map();
    st.forEach((t, i) => {
      if (!sIdx.has(t)) sIdx.set(t, i);
    });
    const matchedPos = [];
    let matchedW = 0;
    let cTotal = 0;
    let sTotal = 0;
    for (const t of st) sTotal += weightOf(t);
    for (const t of ct) {
      const w = weightOf(t);
      cTotal += w;
      let pos = sIdx.get(t);
      if (pos == null) {
        const syns = SYNONYM_MAP.get(t);
        if (syns) {
          for (const syn of syns) {
            if (sIdx.has(syn)) {
              pos = sIdx.get(syn);
              break;
            }
          }
        }
      }
      if (pos != null) {
        matchedW += w;
        matchedPos.push(pos);
      }
    }
    if (!matchedPos.length) return 0;
    if (st.length >= 2 && ct.length >= 2 && matchedPos.length < 2) {
      const dice = (2 * matchedW) / (sTotal + cTotal);
      if (dice < 0.65) return 0;
    }
    const dice = (2 * matchedW) / (sTotal + cTotal);
    let inOrder = 0;
    for (let k = 1; k < matchedPos.length; k++) if (matchedPos[k] > matchedPos[k - 1]) inOrder++;
    const orderBonus = matchedPos.length >= 2 && inOrder === matchedPos.length - 1 ? 4 : 0;
    const sc = Math.min(65, dice * 58 + orderBonus);
    return sc >= 50 ? sc : 0;
  }

  function textScore(o, raw) {
    let best = 0;
    const c = fold(raw);
    const cSyns = SYNONYM_MAP.get(c);
    const guarded = !o.signed && !NONE_OPTION.test(o.n) && !/^other\b/.test(o.n);
    for (const field of [o.n, o.nv]) {
      if (!field) continue;
      const s = fold(field);
      let sc;
      if (s === c || s.replace(/ /g, '') === c.replace(/ /g, '')) sc = 100;
      else if (cSyns && cSyns.has(s) && !o.signed) sc = 90;
      else if (s.startsWith(c + ' ') || c.startsWith(s + ' ')) sc = 80;
      else if ((' ' + s + ' ').includes(' ' + c + ' ')) sc = 70;
      else if (s.length >= 3 && (' ' + c + ' ').includes(' ' + s + ' ')) sc = 60;
      else {
        sc = jaccard(U.tokens(s), U.tokens(c)) * 60;
        if (sc < 50 && guarded && !NONE_OPTION.test(c)) sc = Math.max(sc, fuzzyTokenScore(s, c));
      }
      if (field === o.nv && field !== o.n) sc *= 0.9; // prefer the visible text
      if (sc > best) best = sc;
    }
    return best;
  }

  // An option that is a degree of any kind ("Degree level or above", "University-Degree/Undergrad or equivalent", "Degree
  // (Level 6)", an Irish form's "Primary degree"): nothing in it says which. Never one that names a subject or another
  // qualification, or says there is none: Oxford Economics' "Other Economics-related degree" beside its "Economics", "Law
  // degree", "College-Apprenticeship or Technical degree", "Below degree level".
  const ANY_DEGREE =
    /^(?:(?:yes|i|have|hold|holding|am|with|a|an|any (?:subject|discipline|field)|any|the|my|your|of|in|to|or|and|at|for|over|above|higher|more|minimum|least|full|time|part|first|primary|third|tertiary|[34]|three|four|years?|universit(?:y|ies)|college|uni|undergrad(?:uate)?|academic|accredited|recogni[sz]ed|honou?rs|hons|degrees?|level|[nre]qf|6|standard|education|educated|qualified|qualifications?|programmes?|programs?|courses?|students?|holder|equivalents?|similar|current(?:ly)?|enrolled|studying|pursuing|working|towards|ongoing|progress|final|completed?|completing|achieved|obtained|awarded|expected|predicted)(?: |$))+$/;
  // …or one of the two things it is for: "Degree / Professional qualification", "HND or degree".
  const PLAIN_DEGREE =
    /^(?:(?:an?|any|full|first|honou?rs|hons|universit(?:y|ies)|undergrad(?:uate)?|academic|level|6) )*degrees?(?: (?:level|qualifications?|educated|qualified|holder))*$/;
  const NO_DEGREE = /\b(no|not|non|none|neither|without|below|under|less|lower|never|some|partial|parents?)\b/;
  const DEGREE_DONE = /\b(completed?|achieved|obtained|awarded)\b/;
  const DEGREE_UNDER_WAY =
    /\b(completing|studying|pursuing|working|towards|current(ly)?|ongoing|progress|enrolled|expected|predicted|final|students?)\b/;
  // "First degree" and "Higher degree" are a bachelor's and what comes after it.
  const FIRST_DEGREE = /\b(first|primary|undergrad(uate)?)\b(?!.*\b(above|higher|more)\b)/;
  const HIGHER_DEGREE = /(?<!\b(or|and|to) )\bhigher degrees?\b/;

  /** Is option `o` a degree of any kind, for one of the group `wanted`? */
  function anyDegree(o, wanted) {
    if (!/\bdegrees?\b/.test(o.n) || NO_DEGREE.test(o.n)) return false;
    if ((wanted === 'bachelor' ? HIGHER_DEGREE : FIRST_DEGREE).test(o.n)) return false;
    return (
      ANY_DEGREE.test(o.n) ||
      String(o.text || '')
        .split(/[/|,;]|\bor\b/i)
        .some((part) => PLAIN_DEGREE.test(norm(part)))
    );
  }

  function bestText(opts, cands, v) {
    const wantDegree = v.kind === 'degree' ? degreeGroup(cands[0] || '') : null;
    const mine = wantDegree === 'highschool' ? schoolQualifications(cands[0] || '') : [];
    const field = wantDegree === 'bachelor' || wantDegree === 'master' ? disciplines(cands[0] || '') : [];
    const primary = U.tokens(cands[0] || '');
    const near = (v.near || []).map(norm).filter(Boolean);
    let general = ['bachelor', 'master', 'doctorate'].includes(wantDegree)
      ? opts.filter((o) => !degreeGroup(o.n) && anyDegree(o, wantDegree))
      : [];
    // "Working towards a degree" and "Completed a degree": by whether you have finished yours, and neither when that isn't
    // known.
    const done = general.filter((o) => DEGREE_DONE.test(o.n) && !DEGREE_UNDER_WAY.test(o.n));
    const going = general.filter((o) => DEGREE_UNDER_WAY.test(o.n) && !DEGREE_DONE.test(o.n));
    if (done.length && going.length) general = v.underWay === true ? going : v.underWay === false ? done : [];
    let best = null;
    for (const o of opts) {
      let score = 0;
      for (const c of cands) score = Math.max(score, textScore(o, c));
      const theirs = mine.length ? schoolQualifications(o.n) : [];
      const otherQualification = theirs.length && !theirs.some((q) => mine.includes(q));
      if (wantDegree && degreeGroup(o.n) === wantDegree && !otherQualification) {
        score = Math.max(score, 75 + score * 0.2);
        // BambooHR's "College - Bachelor of Science" for a BSc, never "College - Bachelor of Arts" listed first; a
        // "Bachelor's (BA, BSc)" that names yours among others is as good.
        const theirs = field.length ? disciplines(o.n) : [];
        if (theirs.length) score += theirs.some((d) => field.includes(d)) ? 6 : -6;
      }
      // A degree of any kind for one you hold, below a closer match.
      else if (general.includes(o)) score = Math.max(score, 70);
      // "Integrated Masters Degree" for an MEng, "Masters Degree" for an MSc.
      if (wantDegree === 'master' && /\bintegrated\b/.test(o.n) !== isIntegratedMasters(cands[0] || '')) score -= 10;
      // Break ties toward the option that shares the most words with the main spelling.
      if (score > 0) score += jaccard(U.tokens(o.n), primary) * 5;
      // "San Francisco, California" rather than "San Francisco, Cebu": the option names your state or country; the
      // more telling the place it names, the better ("12 Gower Street, London…" over "…, Walsall, … United Kingdom").
      const k = near.findIndex((n) => (' ' + o.n + ' ').includes(' ' + n + ' '));
      if (score > 0 && k >= 0) score += 8 + (near.length - k) * 0.5;
      if (!best || score > best.score) best = { i: o.i, score };
    }
    return best;
  }

  function parseRange(raw) {
    const t = String(raw)
      .toLowerCase()
      .replace(/[,$€£]/g, '')
      .replace(/(\d+(?:\.\d+)?)\s*k\b/g, (m, x) => String(parseFloat(x) * 1000));
    let m = t.match(/(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)/);
    if (m) return [+m[1], +m[2]];
    m =
      // "29 years and above" (Lloyds' age bands) too.
      t.match(
        /(\d+(?:\.\d+)?)\s*(?:years?|yrs?)?\s*(?:\+|or (?:more|over|older|higher|above)|and (?:above|over|up|older)|plus)/,
      ) || t.match(/(?:more than|over|above|at least|greater than)\s*(\d+(?:\.\d+)?)/);
    if (m) return [+m[1], Infinity];
    m = t.match(/(?:>=|≥|=>)\s*(\d+(?:\.\d+)?)/);
    if (m) return [+m[1], Infinity];
    m = t.match(/>\s*(\d+(?:\.\d+)?)/);
    if (m) return [+m[1] + 1e-9, Infinity];
    m = t.match(/(?:<=|≤|=<)\s*(\d+(?:\.\d+)?)/);
    if (m) return [0, +m[1]];
    m = t.match(/(\d+(?:\.\d+)?)\s+or (?:below|lower|less)\b/);
    if (m) return [0, +m[1]];
    m = t.match(/(?:less than|under|below|fewer than|<)\s*(\d+(?:\.\d+)?)/);
    if (m) return [0, +m[1] - 1e-9];
    m = t.match(/^\s*(\d+(?:\.\d+)?)\s*(?:years?|yrs?)?\s*$/);
    if (m) return [+m[1], +m[1]];
    return null;
  }

  function bestRange(opts, n) {
    let best = null;
    for (const o of opts) {
      const r = parseRange(o.text);
      if (!r || n < r[0] || n > r[1]) continue;
      const width = r[1] - r[0];
      if (!best || width < best.width) best = { i: o.i, width };
    }
    return best ? best.i : -1;
  }

  /**
   * A dialling code from a list: "UNITED KINGDOM (+44)", "+44 United Kingdom", "GB +44", "44", or a country list
   * whose values are codes. Many countries share a code (+1: the US, Canada, Jamaica…; +44: the UK, Jersey, the
   * Isle of Man), so the option must also be the country the code is for (v.iso2): "UNITED STATES (+1)", never
   * "CANADA (+1)" or "VIRGIN ISLANDS, U.S. (+1)".
   */
  function bestPhoneCode(opts, v) {
    const re = new RegExp('(^|[^\\d])\\+?\\s?' + v.code + '(?!\\d)');
    const countries = (v.countries || []).map(norm).filter(Boolean);
    let best = null;
    for (const o of opts) {
      let s = 0;
      if (re.test(o.text) || re.test(o.value)) s += 60;
      const row = countryOfOption(o.text) || (/^[A-Za-z]{2,3}$/.test(o.value) ? countryOfOption(o.value) : null);
      if (row && v.iso2) {
        if (row[0] === v.iso2) s += 45;
      } else {
        const hay = ' ' + o.n + ' ' + o.nv + ' ';
        if (countries.some((c) => hay.includes(' ' + c + ' '))) s += 40;
      }
      if (!best || s > best.s) best = { i: o.i, s };
    }
    return best && best.s >= 40 ? best.i : -1;
  }

  /* ------------------------------------------------------- dates against terms */

  // Months of the year each academic term covers. December graduations count as "Fall".
  const TERMS = { winter: [1, 2], spring: [3, 5], summer: [6, 8], fall: [9, 12], autumn: [9, 12] };
  const PERIODS = { early: [1, 4], mid: [5, 8], late: [9, 12] };
  const MONTH_NUMBER = {
    jan: 1,
    feb: 2,
    mar: 3,
    apr: 4,
    may: 5,
    jun: 6,
    jul: 7,
    aug: 8,
    sep: 9,
    oct: 10,
    nov: 11,
    dec: 12,
  };
  const MONTH_TOKEN = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*$/;

  /**
   * The months an option stands for, as [first, last] counted in months from year 0:
   * "Spring/Summer 2027" -> March–August 2027, "Q4 2026", "May 2027", "2027", "Class of 2027",
   * "2026-27", "2029 or later". The day it starts on, when it names one ("Start 30th June, finish 17th
   * September 2027"), is the span's `day`. Null when the option isn't a date.
   */
  function optionSpan(text) {
    const raw = String(text || '')
      // "2026-27" is an academic year; "2027-05" is a month.
      .replace(/\b((?:19|20)\d{2})\s*[-–/]\s*(\d{2})\b(?![/.-]?\d)/g, (m, y, yy) =>
        +yy === (+y + 1) % 100 ? `sep ${y} to aug 20${yy}` : m,
      )
      .replace(/['’](\d{2})\b/g, ' 20$1');
    const t = norm(raw);
    if (!t || t.length > 60) return null;
    const words = t.split(' ');
    const isMonth = (k) => MONTH_TOKEN.test(words[k] || '');
    // "1st", "30th", or a number next to a month ("28 June", "June 28"): a day of the month.
    const isDay = (k) =>
      /^(0?[1-9]|[12]\d|3[01])(st|nd|rd|th)?$/.test(words[k]) &&
      (/\D$/.test(words[k]) || isMonth(k - 1) || isMonth(k + 1));
    if (words.some((w, k) => /^\d+$/.test(w) && w.length !== 4 && !(+w >= 1 && +w <= 12) && !isDay(k))) return null;
    const units = [];
    let year = null;
    let token = 0; // which written year a unit takes: "Spring 2027 (January 11th - April 30th, 2027)" has two
    let numericMonth = null;
    let day = null;
    for (const [k, w] of words.entries()) {
      let range = null;
      if (/^(19|20)\d{2}$/.test(w)) {
        const y = +w;
        token++;
        const open = units.filter((u) => u.year == null);
        open.forEach((u) => Object.assign(u, { year: y, token }));
        if (numericMonth && !open.length) units.push({ from: numericMonth, to: numericMonth, year: y, token });
        if (!open.length && !numericMonth) units.push({ from: 1, to: 12, year: y, token, wholeYear: true });
        year = y;
        numericMonth = null;
        continue;
      }
      if (isDay(k)) {
        // "June 1st" (the month before it) or "1st June" (the month after it).
        const last = units[units.length - 1];
        if (isMonth(k - 1) && last && last.month && last.day == null) last.day = parseInt(w, 10);
        else if (isMonth(k + 1)) day = parseInt(w, 10);
        continue;
      }
      if (/^\d{1,2}$/.test(w)) {
        if (year != null && units.length && units[units.length - 1].wholeYear) {
          const u = units[units.length - 1];
          Object.assign(u, { from: +w, to: +w, wholeYear: false });
        } else numericMonth = +w;
        continue;
      }
      if (w === 'winter') {
        units.push({ from: 1, to: 2, year: null, winter: true, term: true });
        continue;
      }
      if (MONTH_TOKEN.test(w)) {
        const m = MONTH_NUMBER[w.slice(0, 3)];
        units.push({ from: m, to: m, year: null, month: true, day });
        day = null;
        continue;
      }
      if (TERMS[w]) range = TERMS[w];
      else if (PERIODS[w]) range = PERIODS[w];
      else if (/^q[1-4]$/.test(w)) range = [+w[1] * 3 - 2, +w[1] * 3];
      else if (/^h[12]$/.test(w)) range = w === 'h1' ? [1, 6] : [7, 12];
      if (range) units.push({ from: range[0], to: range[1], year: null, term: !!TERMS[w] });
    }
    if (/\b(first|1st) half\b/.test(t)) units.push({ from: 1, to: 6, year: null });
    if (/\b(second|2nd) half\b/.test(t)) units.push({ from: 7, to: 12, year: null });
    if (!units.length || year == null) return null;
    // "Winter 2026/ Spring 2027": a winter graduation before the next spring is December's.
    units.forEach((u, k) => {
      const next = units[k + 1];
      if (u.winter && next && u.year != null && next.year === u.year + 1) Object.assign(u, { from: 12, to: 14 });
    });
    let start = Infinity;
    let end = -Infinity;
    let startDay = null;
    let prev = null;
    for (const u of units) {
      const y = u.year != null ? u.year : year;
      let from = u.from;
      let to = u.to;
      // "Fall/Winter 2026": the winter after that fall. Never past a year written for it ("Spring 2027 (January 11th -
      // April 30th, 2027)"), nor when months spell out the season before them ("Spring (January - April) 2027").
      const rolls = prev && prev.token === u.token && from < prev.from && !prev.wholeYear && !(prev.term && u.month);
      if (rolls && u.year != null) {
        from += 12;
        to += 12;
      }
      const first = y * 12 + from - 1;
      if (first < start || (first === start && startDay == null)) startDay = u.day || null;
      start = Math.min(start, first);
      end = Math.max(end, y * 12 + to - 1);
      prev = u;
    }
    const first = start;
    if (/\b(or|and) (later|after|beyond|above)\b|\bonwards?\b|\bbeyond\b|\+/.test(t + (/\+/.test(raw) ? ' +' : '')))
      end = Infinity;
    else if (/\bafter\b/.test(t)) [start, end] = [end + 1, Infinity];
    if (/\b(or|and) (earlier|before|prior)\b|\bearlier\b/.test(t)) start = -Infinity;
    else if (/\b(before|prior to)\b/.test(t)) [start, end] = [-Infinity, start - 1];
    const span = [start, end];
    if (startDay && start === first) span.day = startDay;
    return span;
  }

  const DOES_NOT_NEED =
    /\b(not|never|no longer|won t|don t|doesn t|dont|wont|without) (\w+ )?(require|need|requiring|needing)\b|\bwithout (\w+ )?sponsor|\bno (\w+ )?sponsor\w* (is |will be )?(required|needed)|\bsponsor\w* (is |will be )?not (required|needed)/;
  const NOT_AUTHORIZED =
    /\b(not|no longer|un) ?(currently |yet |legally )*(authori[sz]ed|eligible|permitted|entitled|allowed)\b|\bno (current )?(work|employment) authori[sz]ation\b|\b(do not|don t) (currently )?have (the |a )?(\w+ )?(right|authori[sz]ation|permission) to work\b|\b(seeking|need(s|ing)?|requir(e|es|ing)) (\w+ )?(work|employment) authori[sz]ation\b/;
  const GRADUATED =
    /\b(not|no longer) (currently )?(enrolled|a (current )?student|in (school|education|university|college)|studying)\b|\b(already )?graduated\b|\balumn/;

  // In a fixed numeric date range, the second date may establish the order for the first.
  // "01/05/2027 – 30/08/2027" starts on 1 May. Leave an ambiguous "01/05/2027" alone.
  function numericStart(text) {
    const iso = text.match(/\b((?:19|20)\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
    const dates = [...text.matchAll(/\b(\d{1,2})[./-](\d{1,2})[./-]((?:19|20)\d{2})\b/g)];
    if (!iso && !dates.length) return null;
    const dmy = dates.some((m) => +m[1] > 12);
    const mdy = dates.some((m) => +m[2] > 12);
    const [, a, b, c] = iso || dates[0];
    if (!iso && dmy === mdy && +a !== +b) return [];
    const [year, month, day] = iso ? [+a, +b, +c] : [+c, +(dmy ? b : a), +(dmy ? a : b)];
    if (month < 1 || month > 12 || day < 1 || day > new Date(year, month, 0).getDate()) return [];
    const at = year * 12 + month - 1;
    return Object.assign([at, at], { day });
  }

  /**
   * The option whose term or period best covers date value `v`, or -1. Null when no option is a date. For the
   * earliest date you can start (`v.earliest`), an option that starts before it can't be made, to the day when both
   * name one ("Start 1st June" for 28 June): the first one you can make is picked ("Start 30th June").
   */
  function bestDate(opts, v) {
    const d = v.date;
    const month = d.month || v.typicalMonth;
    const target = month ? [d.year * 12 + month - 1, d.year * 12 + month - 1] : [d.year * 12, d.year * 12 + 11];
    let best = null;
    let dated = 0;
    for (const o of opts) {
      const span = (v.earliest && numericStart(o.text)) || optionSpan(o.text);
      if (!span) continue;
      dated++;
      if (!span.length) continue;
      // A dated placement has a fixed first day. An undated term can still contain the start date.
      const tooEarly =
        (span.day ? span[0] : span[1]) < target[0] || (span[0] === target[0] && span.day && d.day && span.day < d.day);
      if (v.earliest && d.month && tooEarly) continue;
      const width = Math.min(span[1] - span[0] + 1, 240);
      const overlap = Math.min(target[1], span[1]) - Math.max(target[0], span[0]) + 1;
      let score;
      if (overlap > 0) score = 100 + (50 * overlap) / (target[1] - target[0] + 1) - width / 4;
      else {
        const gap = span[0] > target[1] ? span[0] - target[1] : target[0] - span[1];
        if (gap > 2) continue;
        score = 50 - 15 * gap - width / 10;
      }
      // Of two that start the same month, the earlier day.
      if (v.earliest && span.day) score -= span.day / 1000;
      if (!best || score > best.score) best = { i: o.i, score };
    }
    if (!dated) return null;
    return best ? best.i : -1;
  }

  /**
   * The best option for ethnicity answer `v` (v.eth: fields.parseEthnicity): its exact subgroup (or your own words)
   * anywhere in the list ("Chinese - Chinese" beats "Asian or Asian British - Other Asian background"), then its Asian
   * region ("East Asian"), then its group ("Asian or Asian British", US "Asian"), then "Any other <group> background".
   * A broad answer ("Asian") only takes a group option, and one that names other people ("White - North American") is
   * nobody else's. -1 when nothing fits.
   */
  function bestEthnicity(opts, options, v) {
    const want = v.eth;
    const said = norm(v.text);
    let best = null;
    const read = opts.map((o) => {
      // An <optgroup> names the group of a bare "Other" or "Chinese".
      const group = options[o.i] && options[o.i].group;
      return F().parseEthnicity(group && !/[:–—]|\s-\s/.test(o.text) ? `${group}: ${o.text}` : o.text);
    });
    const alone = read.filter((e) => e && e.group === want.group).length === 1;
    opts.forEach((o, k) => {
      const score = Math.max(read[k] ? ethnicityScore(read[k], want, o.n, alone) : 0, o.n === said ? 100 : 0);
      if (score > 0 && (!best || score > best.score)) best = { i: o.i, score };
    });
    return best ? best.i : -1;
  }

  /** How well option `o` says ethnicity `w`; `n` its text, `alone` when the list has no other option for the group. */
  function ethnicityScore(o, w, n, alone) {
    if (w.group === 'other') return o.group === 'other' && !o.sub && !o.region ? 100 : 0;
    if (!o.groups.includes(w.group)) return 0;
    // "White - British/Irish" is a Briton's above "White", and nobody else's: "White - Roma/Gypsy/Traveller".
    if (w.sub && o.subs.includes(w.sub)) return 90;
    if (o.only) return 0;
    if (o.not.includes(w.sub)) return 0;
    // (Of the option's own group: "White Hispanic" is a Hispanic's as it was.)
    const people = o.group === w.group ? o.people : null;
    if (people === 'elsewhere') return 0;
    // A Briton is European where the list has no "British"; whether anybody else is isn't known.
    if (people === 'europe') return alone || (w.sub && !w.other) ? 55 : 0;
    // "Asian - British": you may not be, so after "Asian - Other".
    if (people === 'british') return 30;
    // "Asian American", where the list has nothing else for you (never a Briton's "White American").
    if (people === 'american')
      return w.sub === 'africanamerican' ? 100 : alone && !(w.group === 'white' && w.sub) ? 30 : 0;
    if (o.sub === 'whiteblack') return /^whiteblack/.test(w.sub || '') ? 85 : 0; // Maven's "White and Black "
    if (o.sub) {
      if (o.sub !== w.sub) return 0;
      // "Asian or Asian British – Chinese", then "Asian - Chinese", then "Chinese"; "British" before "English".
      // mthree's "Asian Chinese- British" after its "Asian-Chinese": whether you are British it doesn't know.
      const full = /\b(asian|black) british\b/.test(n) ? 1 : w.group !== 'white' && /\bbritish\b/.test(n) ? -1 : 0;
      return 100 + full + (o.named ? 0.5 : 0) + (w.sub === 'british' && /\b(british|united kingdom)\b/.test(n) ? 2 : 0);
    }
    if (o.region) {
      if (o.region !== w.region) return 0;
      if (o.other) return w.other && !w.sub ? 100 : 50;
      return w.other ? 70 : 80;
    }
    const broad = !w.sub && !w.region && !w.other;
    if (o.other) return w.other ? (w.region ? 70 : 100) : broad ? 0 : 40;
    return (broad ? 100 : 60) - (/\bpacific islander\b/.test(n) ? 5 : 0);
  }

  /**
   * The option naming your degree class ("Upper Second Class Honours (2:1)", "2(i)", "60-69% - Second class honours:
   * Grade 1"), predicted or achieved as yours is when the list has both. -1 when the list doesn't name your class,
   * whatever else it offers (GPA bands, "Other").
   */
  function bestClass(opts, v, cands) {
    const same = opts.filter((o) => F().degreeClassOf(o.text) === v.cls);
    if (!same.length) return v.marks ? classBand(opts, v.marks) : -1;
    const expected = (o) => /\b(predicted|expected|anticipated|projected|forecast|on track)\b/.test(o.n);
    const achieved = (o) => /\b(achieved|awarded|obtained|actual|final|graduated)\b/.test(o.n);
    const kept = same.filter((o) => (v.expected ? !achieved(o) : !expected(o)));
    return bestText(kept.length ? kept : same, cands, v).i;
  }

  /** The options of marks ("60-69%", "70% and above"): bands of percentages, never of GPAs, read without the "%". */
  const marksOf = (opts) =>
    opts
      .filter((o) => /%|\bper ?cent\b|\bpercentage\b|\bmarks?\b/i.test(o.text))
      .map((o) => Object.assign({}, o, { text: o.text.replace(/%/g, '') }));

  /**
   * A list of marks for a class (`marks`, the marks it stands for: [60, 69] for a 2:1): the narrowest band of marks
   * that holds them all ("60-69%", "60% or more"). -1 for none.
   */
  function classBand(opts, marks) {
    let best = null;
    for (const o of marksOf(opts)) {
      const r = parseRange(o.text);
      if (!r || r[0] > marks[0] || r[1] < marks[1]) continue;
      if (!best || r[1] - r[0] < best.width) best = { i: o.i, width: r[1] - r[0] };
    }
    return best ? best.i : -1;
  }

  // Words most institution names share: they tell no two apart.
  const SCHOOL_WORDS = new Set(['the', 'of', 'and', 'at', 'in', 'for', 'university', 'univ', 'uni']);
  const INSTITUTION = /\b(universit|college|institut|school|academy|polytechnic|conservatoire)/i;

  /** What tells an institution apart: "University of Glasgow", "Glasgow, University of" and "Glasgow University" -> "glasgow". */
  function schoolKey(text) {
    const words = norm(text)
      .replace(/\b([a-z]+) s\b/g, '$1s') // "King's College" is "Kings College"
      .replace(/\bsaint\b/g, 'st')
      .split(' ')
      .filter((w) => w && !SCHOOL_WORDS.has(w));
    return [...new Set(words)].sort().join(' ');
  }

  const wordPrefix = (a, b) => (' ' + b + ' ').startsWith(' ' + a + ' ');

  // Short names of one institution ("UCL" is University College London, "UofG" the University of Glasgow). A short name
  // two of them share ("GU") is taken from a list for the school you wrote, never from your profile.
  // prettier-ignore
  const SCHOOL_ALIASES = [
    ['University College London', 'UCL'],
    ['London School of Economics and Political Science', 'London School of Economics', 'LSE'],
    ["King's College London", 'KCL'],
    ['Imperial College London', 'Imperial College', 'Imperial', 'ICL', 'Imperial College of Science, Technology and Medicine'],
    ['London Business School', 'LBS'],
    ['University of Oxford', 'Oxford University', 'Oxford'],
    ['University of Cambridge', 'Cambridge University', 'Cambridge'],
    ['University of Glasgow', 'Glasgow University', 'UofG', 'GU'],
    ['Georgetown University', 'GU'],
    ['University of California, Berkeley', 'UC Berkeley', 'Berkeley'],
    ['University of California, Los Angeles', 'UCLA'],
    ['Massachusetts Institute of Technology', 'MIT'],
    ['New York University', 'NYU'],
    ['Carnegie Mellon University', 'CMU'],
    ['California Institute of Technology', 'Caltech'],
  ];
  let aliasKeys = null;

  /** The row of SCHOOL_ALIASES a school's key (schoolKey) is in, when only one row has it. */
  function aliasRow(key) {
    if (!aliasKeys) aliasKeys = SCHOOL_ALIASES.map((row) => row.map(schoolKey));
    const rows = SCHOOL_ALIASES.filter((_, i) => aliasKeys[i].includes(key));
    return rows.length === 1 ? rows[0] : null;
  }
  const schoolAliases = (key) => (aliasRow(key) || []).map(schoolKey).concat(key);

  // Two schools whose names differ in nothing but the order: the "University of York" is in England, "York University" in
  // Toronto. Where each one is ("of" for the first form), so that one is never taken for the other.
  const TWO_SCHOOLS = {
    york: { of: 'GB', plain: 'CA' },
    newcastle: { of: 'AU', plain: 'GB' },
    miami: { of: 'US-FL', plain: 'US-OH' },
  };
  const nameOrder = (n) => (/^(the )?(university|univ|uni) of /.test(n) ? 'of' : 'plain');

  // Where universities of other countries keep a campus ("University of Nottingham Malaysia", "Heriot-Watt University
  // Dubai"): with nothing in the profile saying you were there, not yours.
  const BRANCH_COUNTRIES = new Set('AE AZ CN EG HK ID IN KZ MO MU MY QA SG UZ VN'.split(' '));
  // Cities with such a campus that the map of metro areas doesn't have.
  const BRANCH_TOWNS = /\b(ningbo|suzhou|doha|cyberjaya|iskandar|johor|putrajaya|sharjah|ras al khaimah|tashkent)\b/;

  /** The countries (ISO alpha-2) words beside a school's name put it in: "Dubai" -> AE, "Scotland" -> GB. */
  function placeCountries(text) {
    const row = JTF.geo.findCountry(text);
    if (row) return [row[0]];
    return [...new Set(JTF.geo.placesNamed(text).map((p) => p.country))];
  }

  /** Is `text` nothing but the name of a place: a country, a nation, a state or a city ("Glasgow", "NY", "UK")? */
  function isPlace(text) {
    const { findCountry, findRegion, placesNamed } = JTF.geo;
    if (findCountry(text) || findRegion(text)) return true;
    return placesNamed(text).length > 0 && !INSTITUTION.test(text) && U.tokens(text).length <= 3;
  }

  /**
   * A school's name in parts: { name, places }, the places said beside it apart ("University of Glasgow, Glasgow, United
   * Kingdom", "United Kingdom - University of Glasgow", "University of Warwick (Coventry)", "…, Dumfries Campus"), and
   * the federal university it belongs to left out ("Queen Mary, University of London"; `whole` has it). `wide`: only
   * countries, nations and states count as places, as in the name you wrote: "University of California, Berkeley" is no
   * other.
   */
  function schoolParts(text, wide) {
    const name = [];
    const places = [];
    const parts = String(text || '')
      .split(/\s*[,;|()[\]]\s*|\s+[-–—/]\s+|\s*:\s+/)
      .filter((t) => norm(t));
    const { findCountry, findRegion } = JTF.geo;
    const broad = (t) => findCountry(t) || (findRegion(t) && !/^new york$/i.test(t));
    for (const t of parts) {
      const campus = wide ? null : /^(.+?) campus$/i.exec(t);
      // A name of one part is the school's ("Oxford", "GU"), whatever place it spells too.
      const place = parts.length > 1 && (campus || (wide ? broad(t) : isPlace(t)));
      (place ? places : name).push((campus ? campus[1] : t).trim());
    }
    const whole = name.join(', ');
    return { name: whole.replace(/(?<=\w)[\s,]+(the )?university of london$/i, ''), whole, places };
  }

  /**
   * A school as Ashby's search lists it, with its country and its web address after its name, those set apart:
   * "University College London United Kingdom ucl.ac.uk" -> "University College London, United Kingdom".
   */
  function resultName(text) {
    const said = /^(.+?)\s+(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.exec(text);
    if (!said) return text;
    const words = said[1].split(/\s+/);
    for (let n = Math.min(5, words.length - 1); n > 0; n--) {
      const place = words.slice(-n).join(' ');
      if (JTF.geo.findCountry(place)) return `${words.slice(0, -n).join(' ')}, ${place}`;
    }
    return said[1];
  }

  /**
   * Where your school is: as its name says ("University of Birmingham (Dubai)"), else its entry in the profile ("Glasgow,
   * Scotland"). { country, town }, '' for unknown.
   */
  function schoolHome(v) {
    const place = schoolParts(v.text).places.join(', ') || v.place || '';
    const row = F().placeCountry(place);
    const known = row ? [row[0]] : placeCountries(place);
    return { country: known.length === 1 ? known[0] : '', town: norm(place.split(/[,;(]/)[0]) };
  }

  /**
   * Is a place said beside your school's name where yours is? 1 yes ("Glasgow" beside the University of Glasgow, the
   * town or the country of its entry), 0 can't be told, -1 no: another country's campus.
   */
  function placeFits(text, mine, home) {
    const t = norm(text);
    const has = (a, b) => !!b && (' ' + a + ' ').includes(' ' + b + ' ');
    if (!t || t === 'main' || has(t, home.town) || has(mine, t)) return 1;
    const there = BRANCH_TOWNS.test(t) ? ['branch'] : placeCountries(text);
    if (!there.length) return 0;
    if (home.country) return there.includes(home.country) ? (JTF.geo.findCountry(text) ? 1 : 0) : -1;
    return there.every((c) => c === 'branch' || BRANCH_COUNTRIES.has(c)) ? -1 : 0;
  }

  /**
   * A school from a list of schools, the right one or none. Names that differ only in the words every name shares ("The
   * University of Glasgow", "Glasgow, University of", "University of Glasgow (UofG)", "Glasgow University") are the same
   * school, and so is one with where it is said beside it ("University of Glasgow, Glasgow, United Kingdom"), unless
   * that is somewhere else ("University of Birmingham Dubai"). A name with more telling words, or fewer, is another
   * school ("Glasgow Caledonian University", "Glasgow School of Art"; "University of London" for Queen Mary), unless it
   * only adds to the end ("Trinity College" for "Trinity College Dublin"). A bracket that names an institution is
   * another name for it ("UWE Bristol (University of the West of England)"), as are the initials you wrote ("UCL") and
   * the short names it is known by ("LSE", "UC Berkeley", "UofG": SCHOOL_ALIASES). Of several campuses none of which is
   * known to be yours ("University of Michigan - Dearborn", "… - Flint"), none: UNSETTLED, as "Other" is no answer
   * either. Returns an index, -1, or null when your school has no telling words (generic matching).
   */
  const UNSETTLED = -2;
  function bestSchool(opts, v, cands) {
    const mine = norm(v.text.replace(/\([^)]*\)/g, ' '));
    const want = schoolKey(mine);
    if (!want) return null;
    const wanted = want.split(' ');
    const names = new Set([want, schoolKey(schoolParts(v.text, true).name) || want].flatMap(schoolAliases));
    const known = names.size > 2 || !!aliasRow(want);
    const home = schoolHome(v);
    const initials = /^[A-Z][A-Za-z&]*[A-Z][A-Za-z]*$/.test(v.text.trim()) ? norm(v.text) : null;
    const rated = [];
    for (const o of opts) {
      const text = resultName(o.text);
      const main = norm(text.replace(/\([^)]*\)/g, ' '));
      const parts = schoolParts(text);
      const bare = norm(parts.name.replace(/\([^)]*\)/g, ' '));
      const keys = [schoolKey(main), schoolKey(bare)];
      for (const m of text.matchAll(/\(([^)]+)\)/g)) {
        if (INSTITUTION.test(m[1])) keys.push(schoolKey(m[1]));
        else if (initials && norm(m[1]) === initials) keys.push(want);
      }
      const add = (rank) => rated.push({ o: Object.assign({}, o, { n: main, nv: '' }), rank, key: schoolKey(main) });
      const fits = parts.places.map((p) => placeFits(p, mine, home));
      if (keys.some((k) => names.has(k))) {
        if (fits.includes(-1)) continue;
        const two = TWO_SCHOOLS[want];
        if (two && nameOrder(bare) !== nameOrder(mine) && two[nameOrder(bare)] !== home.country) continue;
        add(!fits.length || names.has(keys[0]) ? 3 : fits.includes(0) ? 1 : 2);
        continue;
      }
      // One name inside the other. A school with known short names is only ever one of them: "Oxford" is never Oxford
      // Brookes; nor is a name with no "University" or "College" in it ("Bath") the start of another's.
      const words = keys[0].split(' ').filter(Boolean);
      const shared = words.filter((w) => wanted.includes(w)).length;
      if (!shared || known || !INSTITUTION.test(v.text)) continue;
      const more = wordPrefix(mine, main) ? main.slice(mine.length).trim() : '';
      if (more ? placeFits(more, mine, home) < 0 : !wordPrefix(main, mine)) continue;
      add(more && placeFits(more, mine, home) > 0 ? 2 : 0);
    }
    if (!rated.length) return -1;
    const top = Math.max(...rated.map((r) => r.rank));
    const best = rated.filter((r) => r.rank === top);
    if (top < 2 && new Set(best.map((r) => r.key)).size > 1) return UNSETTLED;
    const pick = bestText(
      best.map((r) => (top ? opts.find((o) => o.i === r.o.i) : r.o)),
      cands,
      v,
    );
    return top || pick.score >= 45 ? pick.i : -1;
  }

  /**
   * What to type to find a school in a list that is searched: its full name ("University College London" for "UCL"), then
   * one shorter search for a list that spells it otherwise: what tells it apart ("Glasgow", "Queen Mary", "West of
   * England"), or the short name it is known by ("UCL").
   */
  function schoolQueries(text) {
    const plain = String(text)
      .replace(/\([^)]*\)/g, ' ')
      .trim();
    const row = aliasRow(schoolKey(plain));
    const name = row ? row[0] : schoolParts(plain, true).whole || plain;
    const short = row && (row.slice(1).find((n) => name.startsWith(n)) || row.find((n) => /^[A-Z]{3,5}$/.test(n)));
    const told = schoolParts(name, true)
      .name.split(
        /[,()]|\b(?:the )?(?:university|univ|uni|college|school|institute|academy|polytechnic|conservatoire)\b/i,
      )
      .map((t) => t.trim().replace(/^((of|the|and|at|for|in)\s+)+|(\s+(of|the|and|at|for|in))+$/gi, ''))
      .filter((t) => t.length >= 3 && !/^(technical|national|state|city|royal|catholic|federal)$/i.test(t));
    // "University of California, San Diego": the campus says more than the rest.
    const best = name.includes(',') ? told.pop() : told.sort((a, b) => b.length - a.length)[0];
    return [...new Set([name, short || best].filter(Boolean))];
  }

  // One-word catch-alls in subject lists ("Science", "Engineering", "Other"): only when nothing more telling fits.
  const GENERIC_SUBJECT =
    /^(science|sciences|engineering|arts|humanities|studies|general studies|other|others|discipline unknown)$/;

  /**
   * A degree subject from a list (its other names were tried exactly already): an option holding it ("Mathematics &
   * Statistics" for Mathematics), a category listing it or, for a STEM subject, a STEM category ("STEM (Science,
   * Technology/Computer Science, Engineering, Mathematics)"); a catch-all such as "Science" only when nothing more
   * telling fits, so "Computing Science" is never "Science" next to "Computer Science". -1 when nothing fits.
   */
  function bestSubject(opts, v, cands) {
    const primary = U.tokens(cands[0] || '');
    const spellings = cands.map((c) => U.tokens(c)).filter((t) => t.length >= 2);
    let best = null;
    let generic = null;
    // "Non-Economics degree" is for every other subject, and never the nearest to Economics.
    const outside = opts.find((o) => /^non \w/.test(o.n));
    const its =
      outside && U.tokens(outside.n.replace(/^non /, '').replace(/ (related |based )?(degree|subject|major)s?$/, ''));
    if (outside && !cands.some((c) => its.every((w) => U.tokens(c).includes(w)))) return outside.i;
    for (const o of opts) {
      if (o === outside) continue;
      let score = 0;
      for (const c of cands) score = Math.max(score, textScore(o, c));
      // Every word of a spelling, with others between: "Computer and Information Science" for Computer Science
      // (Workday's list has no "Computer Science"), never the catch-all "Science" beside it.
      const words = new Set(U.tokens(o.n));
      if (spellings.some((t) => t.every((w) => words.has(w)))) score = Math.max(score, 55);
      for (const m of o.text.matchAll(/\(([^)]+)\)/g))
        if (m[1].split(/\s*[,;/&]\s*|\s+and\s+/).some((part) => cands.includes(norm(part))))
          score = Math.max(score, 75);
      if (v.stem && /^stem\b/.test(o.n)) score = Math.max(score, 65);
      if (score < 45) continue;
      score += jaccard(U.tokens(o.n), primary) * 5;
      const pick = { i: o.i, score };
      if (GENERIC_SUBJECT.test(o.n)) {
        if (!generic || score > generic.score) generic = pick;
      } else if (!best || score > best.score) best = pick;
    }
    return (best || generic || { i: -1 }).i;
  }

  // Words that turn the next few around: "have not spent", "never lived".
  const NEGATOR = /^(not|never|no|without|neither|nor)$/;

  /**
   * The statement among several that agrees with a requirement: "you must have lived in the UK for the last 5 years
   * and not have spent more than 6 months… outside of the UK" is "I have lived in the UK for the last 5 years and have
   * not spent more than 6 months…", never "…but have spent…" or "I have not lived…". Each word both say counts for
   * when it is said the same way (negated or not) and against when it isn't. -1 unless one statement agrees best.
   */
  function agreeing(opts, requirement) {
    if (opts.length < 3 || !opts.every((o) => o.n.split(' ').length >= 8)) return -1;
    const polarity = (text) => {
      const words = norm(text).split(' ');
      const out = new Map();
      words.forEach((w, k) => {
        if (w.length < 4 || NEGATOR.test(w)) return;
        const negated = words.slice(Math.max(0, k - 3), k).some((x) => NEGATOR.test(x));
        if (!out.has(w)) out.set(w, negated);
      });
      return out;
    };
    const want = polarity(requirement);
    const scored = opts
      .map((o) => {
        let s = 0;
        for (const [w, negated] of polarity(o.text)) if (want.has(w)) s += want.get(w) === negated ? 1 : -1;
        return { i: o.i, s };
      })
      .sort((a, b) => b.s - a.s);
    return scored[0].s > scored[1].s ? scored[0].i : -1;
  }

  // How far above yours a level may be and still be yours in other words: "Fluent" for a C1 on a list with no C1.
  const SAME_LEVEL = 5;

  /**
   * How well a language goes, against any scale a list has ("Beginner / Intermediate / Advanced / Fluent", "1 - Basic …
   * 5 - Native or bilingual", "A1" to "C2"): the option at that level, else the nearest to it, of two as near the
   * lower, and never one that says more than your profile. A native speaker is at the top of whatever scale it is. The
   * numbers between two that are explained, in the list ("1 - Basic", "2", "3 - Fluent") or by the question (`scale`),
   * are worth what lies between.
   */
  function bestLevel(opts, level, scale = []) {
    const known = opts.map((o) => {
      const n = /^(?:level )?(\d{1,2})\b/.exec(o.n);
      const told = n && scale.find((s) => s[0] === +n[1]);
      return { i: o.i, n: n ? +n[1] : null, levels: F().languageLevels(o.text) || (told ? told[1] : null) };
    });
    const said = known.filter((k) => k.levels && k.n != null).sort((a, b) => a.n - b.n);
    for (const k of known.filter((x) => !x.levels && x.n != null)) {
      const [lo, hi] = [said.filter((s) => s.n < k.n).pop(), said.find((s) => s.n > k.n)];
      if (!lo || !hi) continue;
      const at = lo.levels[1] + ((hi.levels[0] - lo.levels[1]) * (k.n - lo.n)) / (hi.n - lo.n);
      k.levels = [at, at];
    }
    let best = null;
    for (const { i, levels } of known) {
      if (!levels || levels[0] - level > SAME_LEVEL) continue;
      const [low, high] = levels;
      const off = level < low ? low - level : level > high ? level - high : 0;
      const better = !best || off < best.off || (off === best.off && (low < best.low || high - low < best.wide));
      if (better) best = { i, off, low, wide: high - low };
    }
    return best ? best.i : -1;
  }

  /** Which country an option spells: "United Kingdom (GB)", "UK - United Kingdom", "United Kingdom +44", "GB". */
  function countryOfOption(text) {
    const geo = JTF.geo;
    const t = String(text || '').trim();
    if (!t || !geo) return null;
    const tries = [t, t.replace(/\([^)]*\)/g, ' '), t.replace(/\+\s*\d[\d\s-]*/g, ' ')];
    for (const m of t.matchAll(/\(([^)]+)\)/g)) tries.push(m[1]);
    tries.push(t.replace(/\([^)]*\)/g, ' ').replace(/\+\s*\d[\d\s-]*/g, ' '));
    tries.push(...t.split(/\s+[-–—|:/]\s+|\s*[|/]\s*/));
    const lead = t.match(/^([A-Za-z]{2,3})\s*[-–—:(]/);
    if (lead) tries.push(lead[1]);
    for (const x of tries) {
      const row = geo.findCountry(x.replace(/\s+/g, ' ').trim());
      if (row) return row;
    }
    return null;
  }

  /**
   * A country from a list of countries: the option that spells the same country (any alias or code), never a
   * different one. Returns an index, -1 (nothing safe) or null (not a country list: use generic matching).
   */
  function bestCountry(opts, v, cands) {
    // One country and everywhere else (Lloyds' "Country of Study": "Within UK | Outside of the UK"): the side yours
    // is on.
    const sides = opts
      .map((o) => {
        const m = o.n.match(/^(within|inside|in|outside(?: of)?|not in|out of) (?:the )?(.+)$/);
        const row = m && JTF.geo.findCountry(m[2]);
        return row ? { o, iso2: row[0], out: /^(outside|not in|out of)/.test(m[1]) } : null;
      })
      .filter(Boolean);
    if (v.iso2 && sides.some((s) => s.out) && sides.some((s) => !s.out)) {
      const side = sides.find((s) => (s.iso2 === v.iso2) !== s.out);
      return side ? side.o.i : -1;
    }
    const known = opts.map((o) => ({ o, row: countryOfOption(o.text) || countryOfOption(o.value) }));
    if (!known.some((k) => k.row)) return null;
    const same = known.filter((k) => k.row && k.row[0] === v.iso2);
    if (same.length) {
      // The plain spelling over decorated ones: "United Kingdom" before "United Kingdom of Great Britain (GB)".
      same.sort((a, b) => a.o.n.length - b.o.n.length);
      for (const want of [norm(v.text), norm(v.search), norm(JTF.geo.COUNTRIES.find((r) => r[0] === v.iso2)[2])]) {
        const hit = same.find((k) => k.o.n === want);
        if (hit) return hit.o.i;
      }
      const exact = same.find((k) => cands.includes(k.o.n));
      return (exact || same[0]).o.i;
    }
    const open = known.filter((k) => !k.row).map((k) => k.o);
    if (!open.length) return -1;
    const best = bestText(open, cands, v);
    return best && best.score >= 60 ? best.i : -1;
  }

  // "C", "C++" and "C#" all become "c" under ordinary label normalisation. A partial match can
  // also turn JavaScript into Java. Require the whole skill, preserving meaningful punctuation.
  function skillPicks(options, v) {
    const key = (s) => norm(s.replace(/\+\+/g, ' plus plus ').replace(/#/g, ' sharp ')).replace(/ /g, '');
    const offered = new Map();
    for (const o of optionList(options)) {
      const k = key(o.text);
      if (v.exclude && key(v.exclude) === k) continue;
      if (k && !offered.has(k)) offered.set(k, o.i);
    }
    return [...new Set(v.items.map((item) => offered.get(key(item))).filter((i) => i != null))];
  }

  // How a list of offices shortens a city: Headlands' "Chicago | Amsterdam | NYC | London".
  const CITY_SHORT = { nyc: 'New York', sf: 'San Francisco', hk: 'Hong Kong', ldn: 'London', dc: 'Washington' };

  /** A list of places with its short city names written out. */
  function spelledCities(options) {
    return options.map((o) => {
      const city = CITY_SHORT[norm(o.text)];
      return city ? Object.assign({}, o, { text: city }) : o;
    });
  }

  function matchAll(options, v) {
    if (!v) return [];
    if (v.skillList) return skillPicks(options, v);
    if (JUDGED.has(v.kind)) return judgedPicks(optionList(options), v, true);
    // Optiver's "…when would you be available to start? Please select all options that apply.": every one from then on.
    if (v.onwards && v.date) {
      const from = v.date.year * 12 + (v.date.month || 1) - 1;
      return optionList(options)
        .filter((o) => (optionSpan(o.text) || [])[0] >= from)
        .map((o) => o.i);
    }
    // These are single answers even on a checklist. Splitting on commas loses the guards on the value.
    if (v.kind === 'relocation' || v.kind === 'school' || v.genericOther || v.about || v.earliest) {
      const i = matchOption(options, v);
      return i >= 0 ? [i] : [];
    }
    const items =
      v.items ||
      String(v.text)
        .split(/\s*[,;\n]\s*/)
        .filter(Boolean);
    const picks = [];
    const offered = v.places ? spelledCities(options) : options;
    for (const item of items) {
      const idx = matchOptionAs(offered, typeof item === 'string' ? F().val(item) : item);
      if (idx >= 0 && !picks.includes(idx)) picks.push(idx);
      if (v.maxChoices && picks.length >= v.maxChoices) break;
    }
    // None of them listed: the value's fallback ("None" for languages the list doesn't have).
    const none = !picks.length && v.fallback && v.fallback.length ? fallbackOption(options, v) : -1;
    return none >= 0 ? [none] : picks;
  }

  /* ------------------------------------------- statements and slots, one by one */

  // Values whose options are each judged against your profile: sanctions statements, interview slots.
  const JUDGED = new Set(['sanctions', 'availability', 'rights']);
  // "None of the above", "None of these apply to me", "Not applicable".
  const NONE_OPTION =
    /^(none|neither|n a|not applicable)\b|\bnone of (the above|these|the following|them)\b|\b(do(es)?|did) not apply\b|\bnot applicable\b/;
  // The follow-up's "Not applicable (i.e., I selected "none of the above" for the prior question)".
  const PRIOR_NONE =
    /\b(selected|chose|ticked|checked|answered|picked) none of the above\b|\bnone of the above (for|in|to|on) the (prior|previous|first|above|preceding) question\b/;

  /**
   * The options a sanctions answer takes: each statement true of you (fields.sanctionsApplies), else "None of the
   * above"; in the follow-up just "Not applicable (I selected none of the above)", when nothing could apply to you.
   * Yes / No options take the question's own answer. Empty when your profile can't tell.
   */
  function sanctionPicks(opts, v) {
    if (v.followUp || opts.some((o) => PRIOR_NONE.test(o.n))) {
      const na = opts.find((o) => PRIOR_NONE.test(o.n)) || opts.find((o) => /^(not applicable|n a)\b/.test(o.n));
      return v.clear && na ? [na.i] : [];
    }
    const judged = opts.map((o) => ({ o, applies: F().sanctionsApplies(o.text, v.facts) }));
    const statements = judged.filter((x) => x.applies !== undefined);
    if (statements.length) {
      if (statements.some((x) => x.applies === null)) return [];
      const yes = statements.filter((x) => x.applies).map((x) => x.o.i);
      if (yes.length) return yes;
      const rest = judged.filter((x) => x.applies === undefined).map((x) => x.o);
      const none = rest.find((o) => NONE_OPTION.test(o.n)) || rest.find((o) => canonicalOf(o.text) === 'no');
      return none ? [none.i] : [];
    }
    if (opts.some((o) => canonicalOf(o.text) === 'yes') && opts.some((o) => canonicalOf(o.text) === 'no')) {
      const hit = v.canonical ? opts.find((o) => canonicalOf(o.text) === v.canonical) : null;
      return hit ? [hit.i] : [];
    }
    // A lone "None of the above" box (its statements are separate boxes): only when nothing could apply.
    const none = opts.find((o) => NONE_OPTION.test(o.n));
    return none && v.clear ? [none.i] : [];
  }

  /**
   * The options interview availability takes: every slot that suits you (fields.slotFits), "Any time" when every
   * slot offered does, "None of these dates work for me" only when none does. One choice takes the earliest.
   */
  function slotPicks(opts, v, all) {
    const texts = opts.map((o) => o.text);
    const slots = F().parseSlots(texts, v);
    const judged = opts.map((o, k) => ({ o, slot: slots[k], fits: F().slotFits(slots[k], v.avail) }));
    const real = judged.filter((x) => x.fits !== undefined);
    const fitting = real.filter((x) => x.fits);
    const any = judged.find((x) => x.slot.any);
    const anyFits = any && real.length && real.every((x) => x.fits) ? any : null;
    const none = real.length && !fitting.length ? judged.find((x) => x.slot.none) : null;
    if (all) {
      const picks = (anyFits ? [...fitting, anyFits] : fitting).map((x) => x.o.i).sort((a, b) => a - b);
      return picks.length ? picks : none ? [none.o.i] : [];
    }
    const start = (x) =>
      Math.min(...x.slot.ranges.map(([from]) => Math.max(from, v.avail.today))) * 1440 +
      (x.slot.time ? x.slot.time[0] : 0);
    const dated = fitting.filter((x) => x.slot.ranges.length).sort((a, b) => start(a) - start(b));
    const pick = dated[0] || anyFits || fitting[0] || none;
    return pick ? [pick.o.i] : [];
  }

  /**
   * The statements of a right-to-work list each about a country ("I have the right to work in the UK (post-Brexit does
   * not apply…)", "…in Germany", "Neither…"): those about countries you have the right to work in, whatever words in
   * brackets say; else the one that says you have none.
   */
  function rightsPicks(opts, v, all) {
    const judged = opts.map((o) => ({
      o,
      codes: JTF.geo.countriesNamed(norm(o.text.replace(/\([^)]*\)/g, ' '))),
      negative: /^(no|not|neither|none)\b|^i (do not|don t|am not|have no|cannot|can t)\b/.test(o.n),
    }));
    const yes = judged.filter((x) => x.codes.length && !x.negative && x.codes.every((c) => v.rights.includes(c)));
    if (yes.length) return (all ? yes : yes.slice(0, 1)).map((x) => x.o.i);
    const none = judged.find((x) => x.negative && !x.codes.length) || judged.find((x) => NONE_OPTION.test(x.o.n));
    return none ? [none.o.i] : [];
  }

  function judgedPicks(opts, v, all) {
    if (!opts.length) return [];
    if (v.kind === 'availability') return slotPicks(opts, v, all);
    if (v.kind === 'rights') return rightsPicks(opts, v, all);
    const picks = sanctionPicks(opts, v);
    return all ? picks : picks.slice(0, 1);
  }

  /** The options worth matching: enabled, not a placeholder, with their normalised text and value. */
  function optionList(options) {
    const opts = [];
    (options || []).forEach((o, i) => {
      if (!o || o.disabled) return;
      const text = String(o.text || '').trim();
      const value = String(o.value == null ? '' : o.value).trim();
      const n = norm(text);
      if (isPlaceholder(n)) return;
      // "<3.7" and "> 3 Months" lose their sign when normalised: never an exact spelling of "3.7".
      opts.push({ i, text, value, n, nv: norm(value), signed: /[<>≤≥]/.test(text) });
    });
    return opts;
  }

  /**
   * Pick the option that best represents value `v`.
   * options: [{ text, value, disabled }]. Returns the index into `options`, or -1.
   */
  function matchOption(options, v) {
    const i = matchOptionAs(options, v);
    if (i === UNSETTLED) return -1;
    return i < 0 && v && v.fallback && v.fallback.length ? fallbackOption(options, v) : i;
  }

  /**
   * Nothing fits: the value's own fallback ("Other" for a job site the list doesn't name, "Other (Non-Technical)" for
   * Economics among engineering subjects, "None" for languages the list doesn't have), an option that is just that:
   * "Other (please specify)", never one that has it among other things ("Referral- Client/Vendor/Other").
   */
  function fallbackOption(options, v) {
    const asIs = v.fallback.map(norm);
    // Numbered or lettered lists count: "6) Other (please explain)".
    const just = (o) => norm(o.text).replace(/^(\d{1,2}|[a-h]) /, '');
    // Cloudflare lists “Other conferences or events” before “Other (none of the above)”. A school may
    // have “Other (non-UK university)”. Neither is the catch-all for an unlisted UK school or a job board.
    if (v.genericOther) {
      const generic = optionList(options).filter(
        (o) =>
          /^(other(s)?|something else)( (please )?(specify|state|explain|describe|provide details|enter|indicate)( .*)?| none of the above| (school |university |institution )?not listed)?$/.test(
            just(o),
          ) ||
          // "Other University", "School Not Listed", "My university is not listed", "Unlisted".
          (v.kind === 'school' &&
            /^(other (schools?|universit(y|ies)|colleges?|institutions?)( (please )?specify)?|((my |your )?(school|university|college|institution|name) )?((is )?not (listed|found|in (the )?list)|unlisted))$/.test(
              just(o),
            )),
      );
      const exact = generic.find((o) => asIs.includes(just(o)));
      return exact ? exact.i : generic.length === 1 ? generic[0].i : -1;
    }
    const plain = options.map((o) => (asIs.some((f) => just(o).startsWith(f)) ? o : { text: '', value: '' }));
    return matchOptionAs(
      plain,
      Object.assign({}, v, { candidates: v.fallback, fallback: null, kind: 'text', canonical: null }),
    );
  }

  // The facts a choice must keep to, by the type a question was read as: how the profile holds each.
  const NAMED = {
    'edu.school': ['education', 'school', 'edu.school'],
    'edu.field': ['education', 'field', 'edu.field'],
    'edu.degree': ['education', 'degree', 'edu.degree'],
    'exp.company': ['experience', 'company', 'exp.company'],
    'job.currentCompany': ['experience', 'company', 'exp.company'],
  };
  const NOT_LISTED =
    /^(others?|another|something else|none of the above)\b|\b(not|isn t) (listed|found|(in|on) (the |this )?list)\b|\bunlisted\b/;

  /** Is an option a list's "Other / not listed": "Other", "7) Other (please specify)", "School Not Listed"? */
  const isOther = (text) => NOT_LISTED.test(norm(text).replace(/^(\d{1,2}|[a-h]) /, ''));

  // What tells a list of schools, or of degrees, from any other: words in its options.
  const LISTS = {
    'edu.school': (text) => INSTITUTION.test(text.replace(/\binstitutional\b/gi, '')), // not "Institutional Sales"
    'edu.degree': (text) => !!degreeGroup(norm(text)),
  };

  /** Is a list, once read, not one of what its question was taken to ask for: a list of schools that names none? */
  function listsNone(options, type) {
    const lists = LISTS[type];
    return !!lists && !!options && options.length > 0 && !options.some((o) => lists(o.text) || isOther(o.text));
  }

  /** The value of a fact the profile names, as the fill matches it against a list, or null for any other question. */
  function namedValue(guess) {
    const [list, key, type] = NAMED[(guess && guess.type) || ''] || [];
    return list ? F().resolve(type, { [list]: [{ [key]: guess.value }] }, { index: 0, kind: 'select' }) : null;
  }

  /**
   * Can a list take an answer to what the profile names: yours, or its "Other"? Always for any other question. Without
   * its `options` (one searched by typing), whether `searched` for yours already.
   */
  function canTake(options, guess, searched) {
    if (!namedValue(guess)) return true;
    return options && options.length ? options.some((o, i) => keepTo(options, i, guess) === i) : !searched;
  }

  /**
   * The option to take where the AI picked `picked` for something the profile names (`guess`: { type, value }, a school,
   * an employer, a subject or a degree): that option when it is yours in any spelling, or the list's "Other" when it
   * hasn't got yours; yours, when the list has it; else -1, never another's ("Concordia University" for University
   * College London). Anything else the AI picked stands.
   */
  function keepTo(options, picked, guess) {
    const v = namedValue(guess);
    if (!v || !options[picked]) return picked;
    const nearest = matchOptionAs(options, v);
    const o = options[picked];
    if (picked === nearest || v.candidates.some((c) => norm(c) === norm(o.text))) return picked;
    if (nearest >= 0) return nearest;
    return isOther(o.text) || matchOptionAs([o], v) === 0 ? picked : -1;
  }

  // A move at your own cost or by a deadline requires more than willingness to relocate. Called
  // for both questions and individual choices, including menus revealed only after a click.
  function relocationCommitment(text) {
    const t = norm(text);
    return (
      /\b(within|in (the )?next) (\w+ ){1,4}(days?|weeks?|months?)\b|\b(immediately|asap)\b/.test(t) ||
      /\b(relocat\w*|move)\b.{0,60}\b(by|before|prior to|no later than)\b/.test(t) ||
      /\b(own (costs?|expense|relocation|move)|self fund\w*|out of pocket|pay for (my |your )?(own )?(relocation|move)|cover (my |your )?(own )?(relocation|moving) costs?|without (\w+ ){0,4}(assistance|support|reimbursement))\b/.test(
        t,
      )
    );
  }

  // Month ranges have their own units and strict endpoints. An absent or overlapping band needs review.
  function experienceBand(opts, months) {
    const hits = opts.filter((o) => {
      const t = o.text.toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ');
      if (/^(no experience|none)$/.test(t)) return months === 0;
      let m = t.match(/^(?:less than |under |<\s*)(\d+) months?$/);
      if (m) return months < +m[1];
      m = t.match(/^(\d+)\s*(?:-|to)\s*(\d+) months?$/);
      if (m) return months >= +m[1] && months <= +m[2];
      m = t.match(/^(\d+)(?:\s*\+ months?| months?\s*(?:\+|or more))$/);
      if (m) return months >= +m[1];
      m = t.match(/^(\d+) months?$/);
      return m && months === +m[1];
    });
    return hits.length === 1 ? hits[0].i : -1;
  }

  function matchOptionAs(options, v) {
    if (!v || !options || !options.length) return -1;
    if (v.skillList) return skillPicks(options, v)[0] ?? -1;
    // A list ("London, New York") answers a single choice with its first item that is offered.
    if (v.kind === 'list') {
      const offered = v.places ? spelledCities(options) : options;
      for (const item of v.items) {
        const idx = matchOption(offered, F().val(item));
        if (idx >= 0) return idx;
      }
      return -1;
    }
    const opts = optionList(options);
    if (!opts.length) return -1;
    // Akuna's GPAs, "<2.0 | 2.0 | 2.1 | 2.2 | … | 3.9 | 4.0 | >4.0": none of them is a class, their "2.1" no 2:1.
    const decimal = (o) => /^[<>]?=?\s*\d\.\d{1,2}\+?$/.test(String(o.text).trim());
    if (v.cls && opts.some((o) => decimal(o) && !/^2\.[12]$/.test(String(o.text).trim()))) {
      for (let k = opts.length - 1; k >= 0; k--) if (decimal(opts[k])) opts.splice(k, 1);
      if (!opts.length) return -1;
    }

    if (v.kind === 'languageMonths') return experienceBand(opts, v.months);
    if (v.kind === 'phoneCode') return bestPhoneCode(opts, v);
    // Addepar: “Yes, I already live in or near Edinburgh” alongside a promise to arrange your own move.
    // A willingness to relocate says nothing about paying for a move or doing it within a fixed time.
    if (v.kind === 'relocation' && v.canonical === 'yes') {
      const positive = opts.filter((o) => canonicalOf(o.text) === 'yes');
      const plain = positive.find((o) => o.n === 'yes');
      if (plain) return plain.i;
      const local = positive.filter((o) =>
        /\bi (already |currently )?(live|reside|am (located|based)|m|am) (in|near|within)\b|\bi (m|am) (currently |already )(located|based|living) (here|nearby|in|near|within)\b/.test(
          o.n,
        ),
      );
      if (positive.length > 1 || local.length)
        return v.local === true && v.onsite === 'yes' && local.length === 1 && !relocationCommitment(local[0].text)
          ? local[0].i
          : -1;
      if (positive.some((o) => relocationCommitment(o.text))) return -1;
    }
    // Brex's "No, I’m not located nearby" is not the answer of someone who lives there and just won't move.
    if (v.kind === 'relocation' && v.canonical === 'no' && v.local !== false)
      if (opts.some((o) => canonicalOf(o.text) === 'no' && /\bnot (currently )?(located|based|living)\b/.test(o.n)))
        return -1;
    // Sanctions statements and interview slots: each option judged on its own; one choice takes the first (earliest).
    if (JUDGED.has(v.kind)) {
      const picks = judgedPicks(opts, v, false);
      return picks.length ? picks[0] : -1;
    }

    // One school grade: "A*" is not "A", though both read "a" once punctuation is stripped. "A* (Distinction)" is A*.
    if (v.kind === 'grade') {
      const want = v.text.toUpperCase();
      const hit = opts.find((o) => (o.text.toUpperCase().match(/^([A-GU]\*{0,2}|[1-9])(?![\w*])/) || [])[1] === want);
      return hit ? hit.i : -1;
    }

    if (v.kind === 'level' && v.level) return bestLevel(opts, v.level, v.scale);

    // Notice periods against "< 1 Month" / "1-2 Months" / "4 weeks": compared in weeks (before spellings:
    // "> 3 Months" reads "3 months" once its sign is stripped).
    if (v.kind === 'notice' && v.weeks != null) {
      const unit = (text) => {
        const u = (norm(text).match(/\b(day|week|month)s?\b/) || [])[1];
        return u ? { day: 1 / 7, week: 1, month: 4.345 }[u] : null;
      };
      const scaled = opts
        .map((o) => {
          const r = parseRange(o.text);
          const k = unit(o.text);
          return r && k ? { i: o.i, text: `${r[0] * k}-${r[1] * k}`, r: [r[0] * k, r[1] * k] } : null;
        })
        .filter(Boolean);
      let best = null;
      for (const o of scaled)
        if (v.weeks >= o.r[0] - 1e-6 && v.weeks <= o.r[1] + 1e-6 && (!best || o.r[1] - o.r[0] < best.w))
          best = { i: o.i, w: o.r[1] - o.r[0] };
      if (best) return best.i;
    }

    // Ethnicity lists: the most specific option offered, never a fuzzy guess between subgroups.
    if (v.kind === 'ethnicity' && v.eth) return bestEthnicity(opts, options, v);

    // Structured option value / code matching for region, month, year, day, and cardBrand.
    if (v.kind === 'region' && v.code) {
      const code = fold(v.code);
      const hit =
        opts.find((o) => !o.signed && (fold(o.value) === code || fold(o.text) === code)) ||
        opts.find(
          (o) =>
            !o.signed &&
            new RegExp(`(?:^|\\s|\\()${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s*[-–—:]|\\)|$)`).test(
              fold(o.text),
            ),
        );
      if (hit) return hit.i;
    }
    if (v.kind === 'month' && v.date && v.date.month) {
      const m = v.date.month;
      const m2 = U.pad2(m);
      const hit =
        opts.find((o) => /^0?\d{1,2}$/.test(o.value) && +o.value === m) ||
        opts.find((o) => o.n === m2 || o.n === String(m) || new RegExp(`^0?${m}\\b`).test(o.n));
      if (hit) return hit.i;
    }
    if (v.kind === 'year' && v.date && v.date.year) {
      const y4 = String(v.date.year);
      const y2 = y4.slice(2);
      const hit =
        opts.find((o) => o.value === y4 || o.value === y2) || opts.find((o) => !o.signed && (o.n === y4 || o.n === y2));
      if (hit) return hit.i;
    }
    if (v.kind === 'day' && v.date && v.date.day) {
      const d = v.date.day;
      const hit =
        opts.find((o) => /^0?\d{1,2}$/.test(o.value) && +o.value === d) ||
        opts.find((o) => /^0?\d{1,2}$/.test(o.n) && +o.n === d);
      if (hit) return hit.i;
    }
    if (v.kind === 'cardBrand') {
      const syns = SYNONYM_MAP.get(fold(v.text));
      if (syns) {
        const hit = opts.find((o) => syns.has(fold(o.text)) || (o.value && syns.has(fold(o.value))));
        if (hit) return hit.i;
      }
    }

    const cands = [...new Set((v.candidates || [v.text]).map(norm).filter(Boolean))];
    // An option that names the value ("Job Board / LinkedIn", "Social Media (LinkedIn, Instagram…)") over broader ones.
    const named = v.named ? opts.filter((o) => v.named.test(o.n)) : [];
    for (const c of named.length ? cands.slice(0, 1) : cands) {
      const fc = fold(c);
      const hit =
        opts.find((o) => (o.n === c || fold(o.text) === fc) && !o.signed) ||
        opts.find((o) => (o.nv === c || (o.value && fold(o.value) === fc)) && !o.signed);
      if (hit) return hit.i;
    }
    if (named.length === 1) return named[0].i;
    if (named.length > 1) return bestText(named, cands, v).i;
    // Options this value only takes when they name it exactly ("Campus job board" for another job site; a test of
    // the option itself for a parent's degree).
    if (v.avoid) {
      const avoid = typeof v.avoid === 'function' ? v.avoid : (o) => v.avoid.test(o.n);
      const all = opts.slice();
      for (let k = opts.length - 1; k >= 0; k--) if (avoid(opts[k], all)) opts.splice(k, 1);
      if (!opts.length) return -1;
    }

    // A degree class against its spellings; a school never against a similarly named one.
    if (v.kind === 'class' && v.cls) return bestClass(opts, v, cands);
    // An average mark against bands of marks ("60-69%", "70% and above"), never a GPA's ("3.5 and above"), or as it is.
    if (v.kind === 'mark') {
      const r = bestRange(marksOf(opts), Math.floor(v.number));
      return r >= 0 ? r : (opts.find((o) => cands.includes(o.n)) || { i: -1 }).i;
    }
    if (v.kind === 'school') {
      const r = bestSchool(opts, v, cands);
      if (r !== null) return r;
    }
    if (v.kind === 'subject') return bestSubject(opts, v, cands);

    if (v.kind === 'country' && v.iso2) {
      const r = bestCountry(opts, v, cands);
      if (r !== null) return r;
    }

    if ((v.kind === 'date' || v.kind === 'year') && v.date) {
      // Terms and periods ("Spring/Summer 2027", "Q2 2027"): when the options are dates, never guess by text.
      const r = bestDate(opts, v);
      if (r !== null) {
        // Graduated already: "I am not currently enrolled" / "Already graduated".
        const done = r < 0 && v.past ? opts.find((o) => GRADUATED.test(o.n)) : null;
        return done ? done.i : r;
      }
    }

    if (v.kind === 'number' && v.number != null) {
      // Match GPA bands numerically. Fuzzy matching "3.8/4.0" against "3.0 - 3.4" shares digits but no grade.
      if (v.gpa) {
        const bands = [];
        for (const o of opts) {
          if (marksOf([o]).length) continue;
          const scale = o.text.match(/\s*(?:out of|\/)\s*(\d+(?:\.\d+)?)\s*$/i);
          if (scale && v.scale && +scale[1] !== v.scale) continue;
          const text = scale ? o.text.slice(0, scale.index) : o.text;
          bands.push({ i: o.i, text: text.replace(/^(above|over|more than|greater than)\s*/i, '>') });
        }
        return bestRange(bands, v.number);
      }
      const r = bestRange(opts, v.number);
      if (r >= 0) return r;
    }

    // "Yes, will require sponsorship" / "No, already authorized": the options say whether you need a sponsor.
    let pool = opts;
    if ((v.sponsor || v.about === 'authorized') && opts.some((o) => /\bsponsor/.test(o.n))) {
      const needs = (n) => {
        if (!/\bsponsor/.test(n)) return false;
        // "No - I do not have the permanent right to work and will require sponsorship" needs it; "No, I will
        // not require sponsorship" and "No sponsorship required" don't.
        if (DOES_NOT_NEED.test(n)) return false;
        return (
          /\b(require[sd]?|requiring|need(s|ed|ing)?)\b/.test(n) ||
          !/\b(not|no|without|never|won t|don t|doesn t|dont)\b/.test(n)
        );
      };
      // "Are you authorized to work in the United States? Yes, but I will need visa sponsorship in the future" is a
      // Yes to being authorized: never the answer when you aren't.
      const aligned = opts.filter((o) => {
        const n = o.n;
        const describesStatus =
          /^no ((i )?already (has|have) (permanent )?work authori[sz]ation|(visa |employer )?sponsorship\b)/.test(n);
        if (v.about === 'authorized' && !describesStatus && /^(yes|no|y|n)\b/.test(n) && canonicalOf(n) !== v.canonical)
          return false;
        if (v.authorized === 'yes' && NOT_AUTHORIZED.test(n)) return false;
        // A plain Yes or No answers the question. It says nothing extra about sponsorship.
        if (!/\bsponsor/.test(n)) return true;
        return !!v.sponsor && needs(n) === (v.sponsor === 'yes');
      });
      // Falling back to the original list here can assert the opposite of the applicant's answer.
      if (!aligned.length) return -1;
      let kept = aligned.filter((o) => needs(o.n) === (v.sponsor === 'yes'));
      // Optiver's "I currently require sponsorship to work in the US" / "I will require sponsorship in the future…": the
      // second is for someone who may work there today.
      if (v.sponsor === 'yes' && v.about === 'sponsorship' && kept.length > 1) {
        const later = kept.filter(
          (o) => /\b(future|later)\b/.test(o.n) && !/\b(now|current(ly)?|immediate(ly)?)\b/.test(o.n),
        );
        const when =
          v.authorized === 'no' ? kept.filter((o) => !later.includes(o)) : v.authorized === 'yes' ? later : [];
        if (when.length === 1) return when[0].i;
        if (when.length) kept = when;
      }
      if (kept.length === 1 && (/\bsponsor/.test(kept[0].n) || /^(yes|no)\b/.test(kept[0].n))) return kept[0].i;
      // Base Power's list has a line for each visa ("I currently hold OPT and will require H-1B sponsorship…"), and "I am
      // not currently authorized to work in the U.S.": which visa it would take isn't known, that one is.
      const denied = v.authorized === 'no' && aligned.find((o) => NOT_AUTHORIZED.test(o.n));
      if (denied) return denied.i;
      pool = kept.length ? kept : aligned;
    }

    // Status lists ("I am not currently authorized to work in the U.S." / "German Citizen" / "European Citizen" /
    // Ashby Benchling's "Can work for any employer" / "Can work for current employer" / "Seeking work authorization"):
    // never the status you don't have; your citizenship or unrestricted status when listed.
    if (v.authorized === 'yes' && pool.some((o) => NOT_AUTHORIZED.test(o.n))) {
      const kept = pool.filter((o) => !NOT_AUTHORIZED.test(o.n));
      if (kept.length) pool = kept;
    }
    if (v.authorized === 'no' && pool.some((o) => NOT_AUTHORIZED.test(o.n))) {
      const denied = pool.find((o) => NOT_AUTHORIZED.test(o.n));
      if (denied) return denied.i;
    }
    if (v.authorized === 'yes' && v.sponsor === 'no' && pool.length >= 2) {
      const unrestricted = pool.find(
        (o) =>
          /\b(any employer|all employers|unrestricted|without restriction)\b/.test(o.n) &&
          !/\b(current employer|specific employer|not)\b/.test(o.n),
      );
      if (unrestricted) return unrestricted.i;
    }
    if (v.citizen && v.citizen.length && v.authorized !== 'no') {
      const mine = pool.filter(
        (o) =>
          /\b(citizen|citizenship|national|passport)\b/.test(o.n) &&
          !/\b(not|non|neither|nor|other than|without)\b/.test(o.n) &&
          v.citizen.some((c) => (' ' + o.n + ' ').includes(' ' + c + ' ')),
      );
      if (mine.length) return mine[0].i;
    }

    // A Yes to a requirement the question spells out, over statements of what you have done: the one that says it back.
    if (v.requirement && v.canonical === 'yes') {
      const r = agreeing(pool, v.requirement);
      if (r >= 0) return r;
    }

    if (v.canonical) {
      const hits = pool.filter((o) => canonicalOf(o.text) === v.canonical);
      if (hits.length === 1) return hits[0].i;
      if (hits.length > 1) return bestText(hits, cands, v).i;
      // Two options, one of them clearly the opposite answer: take the other one.
      if (pool === opts && opts.length === 2 && (v.canonical === 'yes' || v.canonical === 'no')) {
        const opposite = v.canonical === 'yes' ? 'no' : 'yes';
        const other = opts.filter((o) => canonicalOf(o.text) !== opposite);
        if (other.length === 1 && canonicalOf(opts.find((o) => o !== other[0]).text) === opposite) return other[0].i;
      }
    }

    // A "Prefer not to say" / decline answer must never fall through to a Yes or No option via text similarity.
    const textPool =
      v.canonical === 'decline' ? opts.filter((o) => !['yes', 'no'].includes(canonicalOf(o.text))) : opts;
    const best = textPool.length ? bestText(textPool, cands, v) : null;
    return best && best.score >= 45 ? best.i : -1;
  }

  /* --------------------------------------------------------------- formatting */

  // A format spelled out in the label: "Start date (MM/YYYY)", "Date of birth, dd-mm-yyyy".
  const DATE_PATTERN = /\b(dd|mm|yyyy|yy)(\s*[/.-]\s*(dd|mm|yyyy|yy)){1,2}\b/i;
  // A date picker's own prompt in its box (Ant Design's "Select date" / "Select month", "Start date" / "End date").
  const DAY_PROMPT = /^(select|choose|pick|enter)( a)? (date|day)\b|^(start|end) date$/;
  const MONTH_PROMPT = /^(select|choose|pick|enter)( a)? month\b/;

  /**
   * How the page writes a date it doesn't describe: 'mdy' (US), 'ymd' (East Asia, Sweden), 'dmy.' (German and
   * other day.month.year countries) or 'dmy'. From the page's language, else the site's country domain; an
   * English page on a .com stays month first, as most US-built job sites expect.
   */
  function dateOrder(desc) {
    return pageDateOrder(desc) || 'mdy';
  }

  /** The order the page's language or site says dates go in, or null when neither says (lang="en" on a .com). */
  function pageDateOrder(desc) {
    const lang = String(desc.lang || '').toLowerCase();
    const [code, region = ''] = lang.split(/[-_]/);
    if (region === 'us' || region === 'ph') return 'mdy';
    if (/^(ja|ko|sv|lt|hu)$/.test(code) || (code === 'zh' && region !== 'hk' && region !== 'sg')) return 'ymd';
    if (/^(de|ru|pl|cs|sk|fi|no|nb|nn|da|tr|uk|ro|hr|sl|sr|et|lv|bg|is)$/.test(code)) return 'dmy.';
    if (code && (code !== 'en' || region)) return 'dmy';
    const host = String(desc.host || '').toLowerCase();
    if (/\.(de|at|ch|pl|cz|sk|fi|no|dk|ru|tr)$/.test(host)) return 'dmy.';
    if (/\.(uk|ie|eu|fr|es|it|nl|be|pt|lu|au|nz|in|hk|sg|za|ae)$|\.eu\./.test(host)) return 'dmy';
    return null;
  }

  function formatDate(v, desc) {
    const d = v.date;
    const y = String(d.year);
    const mm = U.pad2(d.month || 1);
    const dd = U.pad2(d.day || 1);
    const type = desc.inputType || 'text';
    const s = desc.signals || {};
    let hint = String(desc.placeholderRaw || s.placeholder || '').toLowerCase();
    const asked = s.label || s.question || s.aria ? [s.label, s.question, s.aria] : [s.nearby];
    const label = [...asked, s.describedby].filter(Boolean).join(' ');
    if (!DATE_PATTERN.test(hint) && DATE_PATTERN.test(label)) hint = label.match(DATE_PATTERN)[0].toLowerCase();
    const prompt = norm(desc.placeholderRaw || s.placeholder || '');
    // A month picker ("Select month") takes the year and month, written as <input type="month"> takes them: Ant
    // Design's and Element Plus's month pickers read "2027-06" and nothing else unless the site says otherwise.
    if (v.kind === 'date' && d.month && type === 'text' && MONTH_PROMPT.test(prompt) && !DATE_PATTERN.test(hint))
      return `${y}-${mm}`;
    // A day picker ("Select date") wants a whole date: a month-only date ("June 2027") goes in as its 1st, never as
    // "06/2027", which it turns down.
    const day = d.day || (v.kind === 'date' && d.month && DAY_PROMPT.test(prompt) ? 1 : 0);
    // "What date are you available (Month and Year)?" wants "November 2026", not a day.
    if (
      v.kind === 'date' &&
      d.month &&
      (type === 'text' || type === 'textarea') &&
      /\bmonth\s*(and|&|\/)\s*year\b/i.test(label) &&
      !DATE_PATTERN.test(hint)
    )
      return `${U.monthName(d.month).replace(/^./, (c) => c.toUpperCase())} ${y}`;

    // A date picker's box (it opens a calendar: Element Plus's "Pick a date") takes a whole date, in the page's
    // order: a month goes in as its first day ("01/06/2027"); "06/2027" is thrown away.
    const calendar = v.kind === 'date' && desc.popup === 'dialog';

    // A question in a plain text box with no format hint ("Earliest availability to start at CRA (not binding)")
    // reads best spelled out: "28 June 2027", which nobody takes for 6 February. Date pickers have a placeholder. So
    // does a short one's day when the page doesn't say how it writes dates (Personio's "Available from" on a .com):
    // "06/2027" can't be misread, "06/07/2027" can.
    const question = U.cleanLabel(s.label || s.question || s.aria || s.nearby || '');
    // A placeholder that only repeats the question (Personio's "Available from") says nothing of the format.
    const saysFormat =
      DATE_PATTERN.test(hint) ||
      /\d|yy|\bmm\b|\bdd\b|\b[md]\/[md]\b/i.test(hint) ||
      DAY_PROMPT.test(prompt) ||
      MONTH_PROMPT.test(prompt);
    if (
      v.kind === 'date' &&
      d.month &&
      (type === 'text' || type === 'textarea') &&
      !calendar &&
      !saysFormat &&
      !DATE_PATTERN.test(label) &&
      (question.split(/\s+/).length >= 4 || (d.day && !pageDateOrder(desc)))
    ) {
      const month = U.monthName(d.month).replace(/^./, (c) => c.toUpperCase());
      return d.day ? `${d.day} ${month} ${y}` : `${month} ${y}`;
    }

    if (v.kind === 'month') return type === 'number' ? String(d.month) : mm;
    if (v.kind === 'year') return desc.maxLength === 2 || /^\s*yy\s*$/.test(hint) ? y.slice(2) : y;
    if (v.kind === 'day') return type === 'number' ? String(d.day) : dd;
    if (type === 'month') return `${y}-${mm}`;
    if (type === 'date') return `${y}-${mm}-${dd}`;

    const sep = (hint.match(/[/.-]/) || ['/'])[0];
    const S = '\\s*[/.\\-]\\s*';
    const yy4 = /y{4}/.test(hint);
    if (new RegExp('y{4}' + S + 'm{1,2}' + S + 'd{1,2}').test(hint)) return [y, mm, dd].join(sep);
    if (new RegExp('d{1,2}' + S + 'm{1,2}' + S + 'y{2,4}').test(hint)) return [dd, mm, yy4 ? y : y.slice(2)].join(sep);
    if (new RegExp('m{1,2}' + S + 'd{1,2}' + S + 'y{2,4}').test(hint)) return [mm, dd, yy4 ? y : y.slice(2)].join(sep);
    if (new RegExp('m{1,2}' + S + 'y{4}').test(hint)) return [mm, y].join(sep);
    if (new RegExp('m{1,2}' + S + 'y{2}').test(hint)) {
      if (desc.maxLength === 7 && /\bm{1,2}\s+\/\s+y{2}\b/.test(hint)) return `${mm} / ${y.slice(2)}`;
      return [mm, y.slice(2)].join(sep);
    }
    if (new RegExp('y{4}' + S + 'm{1,2}').test(hint)) return [y, mm].join(sep);
    if (/^\s*y{4}\s*$/.test(hint)) return y;
    if (v.defaultFormat === 'MM/YY') return desc.maxLength === 7 ? `${mm} / ${y.slice(2)}` : `${mm}/${y.slice(2)}`;
    const order = dateOrder(desc);
    if (day || (calendar && d.month)) {
      if (order === 'ymd') return [y, mm, dd].join('-');
      if (order === 'dmy.') return [dd, mm, y].join('.');
      return order === 'dmy' ? [dd, mm, y].join('/') : [mm, dd, y].join('/');
    }
    if (d.month) return order === 'ymd' ? [y, mm].join('-') : [mm, y].join(order === 'dmy.' ? '.' : '/');
    return y;
  }

  // An example number in the box or its label: "+447700900000", "e.g. +44 7700 900000".
  const PHONE_EXAMPLE = /\+?\d[\d ().-]{5,}\d/;

  /** A phone number written the way the box shows one ("+447…" or E.164: no spaces), and short enough for it. */
  function formatPhone(v, desc, max) {
    const s = desc.signals || {};
    const hints = [desc.placeholderRaw, s.placeholder, s.label, s.question, s.aria, s.describedby].map((h) =>
      String(h || ''),
    );
    const example = hints.map((h) => h.match(PHONE_EXAMPLE)).find(Boolean);
    const compact = (n) => String(n).replace(/(?!^\+)\D/g, '');
    let out = v.text;
    if ((example && !/[ ().-]/.test(example[0])) || hints.some((h) => /\bE\.?\s?164\b/i.test(h))) out = compact(out);
    if (max && out.length > max && v.national) out = v.national;
    if (max && out.length > max) out = compact(out);
    return out;
  }

  /** The string to type into a text-like control for value `v`. */
  function formatForText(v, desc) {
    if (!v) return '';
    const max = desc.maxLength > 0 ? desc.maxLength : 0;
    let out = v.text;
    if (v.date && ['date', 'month', 'year', 'day'].includes(v.kind)) out = formatDate(v, desc);
    else if (v.kind === 'country' && max && out.length > max)
      out = (max === 2 && v.iso2) || (max === 3 && v.iso3) || out;
    else if (v.kind === 'region' && max && out.length > max && v.code) out = v.code;
    else if (v.kind === 'phone') out = formatPhone(v, desc, max);
    if (desc.inputType === 'number') {
      // One number ("£45,000", "3.8", "3.8/4.0"), never digits run together from "2:1" or "06/2027".
      // A phone number in a number box is its digits.
      const plain = String(out).replace(/(\d),(\d{3})\b/g, '$1$2');
      const m = plain.match(/^[^\d-]*(-?\d+(?:\.\d+)?)(?:\s*\/\s*\d+(?:\.\d+)?)?[^\d:/]*$/);
      const n = v.number != null ? v.number : m ? parseFloat(m[1]) : NaN;
      if (v.kind === 'phone') out = String(out).replace(/\D/g, '');
      else out = Number.isFinite(n) ? String(n) : '';
    }
    if (max && out.length > max) out = out.slice(0, max);
    return out;
  }

  // A UK postcode, a Canadian one, or any short code with a space in the middle ("SW1A 1AA", "K1A 0B1").
  const POSTCODE = /^[a-z0-9]{2,4} ?[a-z0-9]{3}$/i;

  /**
   * Every way worth trying to write `v` in a text box, formatForText's first: what to try next when the box turns
   * one down (a pattern, a mask, "Please enter a valid phone number"). A phone number with and without its code,
   * spaces and leading 0; a date in each order and spelled out; a link with and without "https://"; a postcode
   * with and without its space; a number without its commas. Nothing longer than the box takes.
   */
  function textVariants(v, desc) {
    const out = [];
    const max = desc.maxLength > 0 ? desc.maxLength : 0;
    const add = (s) => {
      s = String(s == null ? '' : s).trim();
      if (s && (!max || s.length <= max) && !out.includes(s)) out.push(s);
    };
    const first = formatForText(v, desc);
    if (first) out.push(first);
    if (!v || !v.text) return out;
    const text = String(v.text).trim();
    if (v.kind === 'phone') {
      const compact = (n) => String(n || '').replace(/(?!^\+)\D/g, '');
      const intl = v.international || text;
      const nat = v.national || '';
      [intl, compact(intl), nat, compact(nat), compact(nat).replace(/^0/, '')].forEach(add);
      // Written at home with its trunk 0 ("020 7946 0958"), but for North American numbers, which have none.
      const code = (compact(intl).match(/^\+(\d{1,3})/) || [])[1];
      if (nat && code && code !== '1' && !/^0/.test(compact(nat))) ['0' + nat, '0' + compact(nat)].forEach(add);
      if (/^\+/.test(compact(intl))) [compact(intl).slice(1), '00' + compact(intl).slice(1)].forEach(add);
    } else if (v.date && v.kind === 'date' && v.date.month) {
      const d = v.date;
      const y = String(d.year);
      const mm = U.pad2(d.month);
      const month = U.monthName(d.month).replace(/^./, (c) => c.toUpperCase());
      if (d.day) {
        const dd = U.pad2(d.day);
        // The page's own order first, then ISO (which every parser takes), then the other order, then words.
        const us = dateOrder(desc) === 'mdy';
        const mine = us ? [mm, dd, y] : [dd, mm, y];
        const other = us ? [dd, mm, y] : [mm, dd, y];
        [mine.join('/'), mine.join('-'), mine.join('.'), `${y}-${mm}-${dd}`].forEach(add);
        [other.join('/'), other.join('-'), other.join('.'), `${y}/${mm}/${dd}`].forEach(add);
        [`${d.day} ${month} ${y}`, `${month} ${d.day}, ${y}`].forEach(add);
        add(`${d.day} ${month.slice(0, 3)} ${y}`);
      } else if (v.defaultFormat === 'MM/YY') {
        [`${mm}/${y.slice(2)}`, `${mm} / ${y.slice(2)}`, `${mm}/${y}`].forEach(add);
      } else [`${mm}/${y}`, `${y}-${mm}`, `${month} ${y}`, `${mm}/${y.slice(2)}`, `${mm}-${y}`].forEach(add);
    } else if (/^https?:\/\//i.test(text)) {
      const host = text.replace(/^https?:\/\//i, '');
      [
        text,
        host,
        host.replace(/^www\./i, ''),
        'https://' + host.replace(/^www\./i, ''),
        text.replace(/\/+$/, ''),
      ].forEach(add);
    } else if (POSTCODE.test(text) && /\d/.test(text) && /[a-z]/i.test(text)) {
      const plain = text.replace(/\s+/g, '').toUpperCase();
      [plain.slice(0, -3) + ' ' + plain.slice(-3), plain].forEach(add);
    } else if (/^[£$€]?\s?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) add(text.replace(/[^\d.]/g, ''));
    add(text);
    return out;
  }

  /** A date written to a template a page spells out ("MM/YYYY", "DD/MM/YYYY", "yyyy-mm-dd"). */
  function fromTemplate(date, template) {
    const day = date.day || 1;
    return template.replace(/Y{2,4}|M{1,2}|D{1,2}/gi, (t) => {
      const u = t.toUpperCase();
      if (u === 'YYYY' || u === 'YYY') return String(date.year);
      if (u === 'YY') return String(date.year).slice(2);
      if (u === 'MM') return U.pad2(date.month);
      if (u === 'M') return String(date.month);
      if (u === 'DD') return U.pad2(day);
      return String(day);
    });
  }

  // A format a page's message spells out: "Enter a date in the format MM/YYYY", "Use DD/MM/YYYY".
  const TEMPLATE = /\b(?:[DM]{1,2}|Y{2,4})(?:\s?[/.-]\s?(?:[DM]{1,2}|Y{2,4})){1,2}\b/i;

  /**
   * The ways of writing `v` that what a page says about its box asks for, best first, `rejected` (what it turned down)
   * left out: "Phone Number must contain only numbers" (the digits alone), "Enter a date in the format MM/YYYY" (that
   * date so), "Enter a LinkedIn profile address (https://www.linkedin.com/in/…)" (the full address), "Remove https://
   * from the link" (without it), "no more than 20 characters" (one that fits). Then the box's other ways of writing it,
   * in their order, so a message that names nothing still gets the next one tried. Never a value other than `v`.
   */
  function messageVariants(v, desc, message, rejected) {
    const said = String(message || '');
    const m = U.normalize(said);
    const all = textVariants(v, desc || {});
    const turned = String(rejected == null ? '' : rejected).trim();
    const out = [];
    const add = (s) => {
      s = String(s == null ? '' : s).trim();
      if (s && s !== turned && !out.includes(s)) out.push(s);
    };
    const template = (said.match(TEMPLATE) || [])[0];
    if (template && /y/i.test(template) && v && v.date && v.date.year && v.date.month)
      add(fromTemplate(v.date, template));
    const digitsOnly =
      /\b(only (numbers|digits|numeric)|(numbers|digits|numeric) only|numeric characters|no (spaces|letters|symbols)|without (spaces|symbols|dashes))\b/;
    if (digitsOnly.test(m)) {
      all.filter((s) => /^\d+$/.test(s)).forEach(add);
      all.map((s) => s.replace(/\D/g, '')).forEach(add);
    }
    if (v && v.kind === 'phone' && /\b(international|country code|dialling code|dialing code|starting with)\b/.test(m))
      all.filter((s) => /^\+/.test(s)).forEach(add);
    if (/\b(remove|without|no) (the )?https?\b/.test(m)) all.filter((s) => !/^https?:/i.test(s)).forEach(add);
    else if (/\b(https?|full (url|address|link)|web address|url)\b/.test(m))
      all.filter((s) => /^https?:\/\//i.test(s)).forEach(add);
    const host = (said.match(/\b((?:[a-z0-9-]+\.)+(?:com|org|net|io|dev|co\.uk|me))\b/i) || [])[1];
    if (host) all.filter((s) => s.toLowerCase().includes(host.toLowerCase().replace(/^www\./, ''))).forEach(add);
    const most = /\b(no more than|at most|maximum( of)?|up to|max) (\d+) (characters|chars|digits)\b/.exec(m);
    if (most) all.filter((s) => s.length <= +most[3]).forEach(add);
    const least = /\bat least (\d+) (characters|chars|digits)\b/.exec(m);
    if (least) all.filter((s) => s.length >= +least[1]).forEach(add);
    // Nothing the message names: the box's other ways of writing it, after the one turned down.
    const at = all.indexOf(turned);
    [...all.slice(at + 1), ...all.slice(0, Math.max(0, at))].forEach(add);
    return out;
  }

  const matcher = {
    textVariants,
    messageVariants,
    fromTemplate,
    classify,
    plan,
    matchCustom,
    asks,
    asksInNote,
    questionText,
    wholeQuestion,
    helpText,
    canonicalOf,
    relocationCommitment,
    fold,
    matchOption,
    matchAll,
    keepTo,
    canTake,
    listsNone,
    isOther,
    schoolQueries,
    optionSpan,
    degreeGroup,
    isIntegratedMasters,
    formatForText,
    isPlaceholder,
    NONE_OPTION,
    dateOrder,
    declarationList,
  };
  JTF.matcher = matcher;
  if (typeof module === 'object' && module.exports) module.exports = matcher;
})(typeof globalThis !== 'undefined' ? globalThis : this);
