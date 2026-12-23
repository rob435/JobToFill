/*
 * JobToFill — the last look: what is wrong with this application, before you send it. A form can take everything that
 * is in it and still be wrong: another firm's name in "Why us?", a school a list guessed, 142 words under "in 100
 * words", last night's CV. This reads the sheet (lib/sheets.js: the page as it stands, and the steps before it) and sets
 * it against your profile, your log, your letters and the question's own words. By rules alone: it asks no AI, sends
 * nothing and changes nothing, and it never says a form is ready.
 *
 *   findings(view, ctx)  → [Finding], what to put right first before what is only worth a look
 *   covered(view, ctx)   → what was checked and what wasn't, counted and in words
 *   whose(view, posting) → the employer this application is to, or '' where nothing bears out the name read off the page
 *   create({ … })        → { look(tabId), line(tabId), handlers }, for the background
 *
 * A Finding: { id (its kind, its question and its value: another value is looked at again), level: 'first' | 'check',
 * kind, title, saw, should (both sides, in words), where: { step, section, label }, row: { frameId, id } | null (null: on
 * a step left behind), by, fix: { label, was (what it holds) } | null, right (the words that dismiss it), say (both sides for a toast) }.
 *
 * A finding that isn't so costs more than one missed: where the two sides can't be told apart for certain, it is silent.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;

  const flat = (s) =>
    String(s == null ? '' : s)
      .replace(/\s+/g, ' ')
      .trim();
  const norm = (s) => U.normalize(s);
  const count = (n, one, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
  const quote = (s) => `“${s}”`;
  const joined = (list) =>
    list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0] || '';
  /** A short name for a text, the same every time: a finding's id carries its answer without holding it. */
  function hash(s) {
    let n = 5381;
    for (const ch of String(s)) n = ((n * 33) ^ ch.codePointAt(0)) >>> 0;
    return n.toString(36);
  }

  // A box that says nothing of what it asks: Workday's "Select One", a search box's "Search", a bare "text".
  const NO_WORDS = /^(?:select(?: one| an option)?|search|choose(?: one)?|type here|please select|answer|value|text)?$/;

  /** What a question is called in a sentence: “Why do you want to work here?”, cut at a word. */
  function called(row, max = 70) {
    const q = [row.question, row.label].map(flat).find((t) => !NO_WORDS.test(norm(t))) || 'a box with no question';
    return q.length <= max ? q : `${q.slice(0, max).replace(/\s+\S*$/, '')}…`;
  }

  /** What a fact is called: the page's own word for it (“School”), JobToFill's where the page has none, or a question. */
  function factOf(row) {
    const q = flat(row.question);
    if (q && q.length <= 40 && !/\?$/.test(q) && !NO_WORDS.test(norm(q))) return q;
    return row.label && !/^job\./.test(row.type) ? row.label : quote(called(row));
  }

  /** The words around a piece of an answer, no further than its sentence: “…excited to join Optiver’s trading floor…”. */
  function around(text, at, length, room = 34) {
    const own = sentencesOf(text).findLast((s) => s.at <= at) || { text, at: 0 };
    const [start, end] = [own.at, Math.max(own.at + own.text.length, at + length)];
    let [a, b] = [Math.max(start, at - room), Math.min(end, at + length + room)];
    while (a > start && a < at && !/\s/.test(text[a - 1])) a++;
    while (b < end && b > at + length && !/\s/.test(text[b])) b--;
    // (A word or two at either end is as short said as left out.)
    if (a - start < 12) a = start;
    if (end - b < 12) b = end;
    return `${a > start ? '…' : ''}${flat(text.slice(a, b)).replace(/[,;:]$/, '')}${b < end ? '…' : ''}`;
  }

  /** The sentences of an answer, where each stands: “J.P. Morgan” ends none. */
  function sentencesOf(text) {
    const out = [];
    let at = 0;
    for (const part of text.split(/((?<=[.!?…])(?<!\b\p{Lu}\.)\s+|\n+)/u)) {
      if (part.trim()) out.push({ text: part, at });
      at += part.length;
    }
    return out;
  }

  const filled = (row) => row.state === 'filled';
  /** What was written, not chosen: a box of its own for writing, or one with a sentence in it. */
  const written = (row) =>
    filled(row) &&
    !row.hidden &&
    !/^(select|radio|combo|combobox|checkbox|checkboxes|file|password)$/.test(row.kind) &&
    (row.kind === 'textarea' || row.value.length >= 40);

  const BY = {
    ai: 'filled by the AI',
    rules: 'filled by JobToFill',
    page: 'put there by the page',
    you: 'typed by you',
  };
  const WROTE = { ...BY, ai: 'written by the AI', rules: 'from your saved answers' };
  const ATTACHED = { ...BY, rules: 'attached by JobToFill', you: 'chosen by you' };

  /* ------------------------------------------------------ other employers */

  // Not a firm, whatever a page's title made of it: "Careers", "Summer Internship 2027", "London".
  const NO_FIRM =
    /^(?:the|and|of|at|for|in|to|a|my|your|our|us|uk|usa|eu|join|internal|external|global|candidate|survey|questionnaire|careers?|jobs?|job board|internships?|interns?|placements?|summer|winter|spring|autumn|fall|off|cycle|graduates?|programmes?|programs?|schemes?|insight|weeks?|days?|years?|students?|early|talent|opportunit\w+|vacanc\w+|positions?|roles?|applications?|apply|forms?|online|portal|login|sign|information|details|home|page|step|software|engineer\w*|analysts?|developers?|data|scien\w+|quant\w*|trad\w+|research\w*|finance|financial|banking|investment|technology|business|management|consult\w+|delivery|operations|risk|compliance|audit|tax|legal|marketing|sales|strategy|product|digital|people|division|department|university|college|school|company|group|team|recruit\w*|candidature|candidatura|bewerbung|karriere|solicitud|stage|stagiaire|praktikum|london|manchester|edinburgh|new|york|hong|kong|singapore|dublin|amsterdam|paris|europe|emea|limited|ltd|plc|\d+)$/;

  // What is left of a longer name when it is a place: "Oxford" of Oxford Capital, "Boston" of Boston Consulting.
  const A_PLACE =
    /^(?:oxford|cambridge|london|boston|chicago|edinburgh|glasgow|manchester|birmingham|leeds|bristol|bath|durham|york|new york|dublin|paris|zurich|geneva|frankfurt|amsterdam|singapore|hong kong|tokyo|sydney|toronto|europe|america|britain|england|scotland|wales|ireland)$/;
  // The end of a name people leave off that tracker.employerOf() keeps: "IMC Trading", "Point72 Asset Management".
  const TAIL =
    / (?:trading|markets|(?:asset|investment|wealth|fund) management|(?:corporate|investment) bank(?:ing)?)(?: (?:group|llc|llp|lp|ltd|limited|inc|plc|bv)\.?)?$/i;

  // What a page's title can leave stuck to a name: "Marshall Wace Internship Programmes", "Acme Early Careers".
  const BOARD =
    /(?: (?:and|&|careers?|jobs?|recruitment|early talent|talent|campus|internships?(?: programm?e?s?)?|(?:internship|graduate|placement|student|insight|apprentice(?:ship)?)s? (?:programmes?|programs?|schemes?|roles?)))+$/i;
  // A role or a page taken for a firm: "Private Equity Analyst Application", "Global Markets Americas Yello Enterprise",
  // "London or Glasgow at mthree".
  const A_ROLE =
    /\b(?:applications?|analysts?|interns?|internships?|engineer|developer|roles?|vacanc\w+|start date|advertised|yello enterprise|talent (?:community|pool|network)|at)\b/i;
  // Whose form it is on, not whose application it is.
  const VENDOR =
    /^(?:dayforce|ceridian|workday|greenhouse|lever|ashby|smart ?recruiters|icims|taleo|oracle|sap|success ?factors|workable|bamboo ?hr|pinpoint|teamtailor|eploy|oleeo|tal\.?net|phenom|avature|yello|job ?vite|paylocity|ukg|ultipro|adp|rippling|breezy|recruitee|personio|jazz ?hr|tally|typeform|survey ?monkey|google forms?|microsoft forms?|hirevue|handshake|linkedin|indeed|trackr)\b/i;

  /** A company's name without what a page put round it, or '' for what is no firm's: "down", "Join Our", "2026 Survey". */
  function firmName(company) {
    const [first, ...rest] = flat(company).split(/ (?:[-–—|]|::?) /);
    // "Marshall Wace - Graduate & Associate roles", "Insight Partners - Internal Recruiting", "CTC Campus - External, …".
    const plain = (p) => p.split(' ').every((w) => NO_FIRM.test(w));
    const cut = rest.length && rest.every((p) => A_ROLE.test(p) || BOARD.test(` ${p}`) || plain(norm(p)));
    // "Delivery (Manchester)", BNY's title for one of its teams, is no firm; "Acme (embedded application)" is Acme.
    const name = (cut ? first : flat(company))
      .replace(/ \([^()]*\)$/, '')
      .replace(/^([^(]*)\)$/, '$1')
      .replace(BOARD, '');
    if (!/[\p{Lu}\p{Lo}\d]/u.test(name) || A_ROLE.test(name) || VENDOR.test(name)) return '';
    return plain(norm(name)) ? '' : name;
  }

  const squash = (s) => norm(s).replace(/ /g, '');
  /** What a name shortens to: "RBC" of Royal Bank of Canada, "KBRA" of Kroll Bond Rating Agency. '' for one too short. */
  function initials(name) {
    const letters = norm(name)
      .split(' ')
      .filter((w) => !/^(?:of|the|and|for)$/.test(w))
      .map((w) => w[0]);
    return letters.length > 2 ? letters.join('') : '';
  }

  /**
   * Whose application this is, or '' when nothing else bears the name out. What is read off a page that says little is
   * wrong now and then (“down”, a bank's department, the recruiting system itself), and everything said of another
   * employer rests on it: so the page's address, its title or the posting must have the name too.
   */
  function whose(view, posting = '') {
    const [, host = '', path = ''] = String(view.url || '').match(/^https?:\/\/([^/?#]+)([^?#]*)/i) || [];
    // (With what a recruiting system calls it: greenhouse.io/embed/job_app?for=addepar.)
    const { slug } = JTF.tracker.employerOf({ company: '', url: view.url });
    const parts = norm(`${host} ${path} ${slug}`).split(' ');
    const address = parts.join('');
    // Written without a capital it is a name only where the address has it whole: “kos.ai”, “adidas”, not “down”.
    const small = flat(view.company);
    const name = firmName(small) || (/^[\p{Ll}.]{4,}$/u.test(small) && slug === squash(small) ? small : '');
    if (!name) return '';
    const said = ` ${norm(`${view.title} . ${posting}`)} `;
    if (said.includes(` ${norm(name)} `)) return name;
    const words = norm(name)
      .split(' ')
      .filter((w) => w !== 'the');
    const [one, two] = [words[0], words.slice(0, 2).join('')];
    const short = initials(name);
    const borne =
      address.includes(squash(name)) ||
      (words.length > 1 && two.length > 5 && address.includes(two)) ||
      (!NO_FIRM.test(one) && (parts.includes(one) || (one.length > 3 && address.includes(one)))) ||
      (!!short && (parts.includes(short) || said.includes(` ${short} `)));
    return borne ? name : '';
  }

  const NAMED = new Map(); // a log's employers, each worked out once: a panel that is watching asks every second
  /** An employer to look for: tracker.employerOf(), with the other names it goes by. */
  function employer(company) {
    if (NAMED.size > 1000) NAMED.clear();
    if (!NAMED.has(company)) NAMED.set(company, named(company));
    return NAMED.get(company);
  }

  function named(company, more = {}) {
    const { employerOf, knownAs } = JTF.tracker;
    const name = flat(company);
    const e = { ...employerOf({ company: name, ...more }), company: name };
    // (No other firm's name, whichever the form uses: "PricewaterhouseCoopers" on PwC's.)
    const also = knownAs(name, { group: true });
    const short = name.replace(TAIL, '');
    if (short === name) return { ...e, also };
    const s = employerOf({ company: short });
    // "IMC", "Point72": written so, hardly anything else. "Tower" is, and counts only where it is plainly the firm.
    if (/^\p{Lu}{3,}$|\d|\p{Ll}\p{Lu}/u.test(short)) also.push(short);
    return { ...e, forms: [...e.forms, ...s.forms], caps: [...e.caps, ...s.caps], also };
  }

  /** Are two employers one, whatever each is called ("Citadel" and "Citadel Securities", "PwC" and its full name)? */
  function isSame(a, b) {
    if (JTF.application.sameFirm(a.company, b.company) === true) return true;
    if (a.also.some((n) => b.also.includes(n))) return true;
    const [x, y] = [a, b].map((e) => [squash(e.company), e.slug, ...e.domains.map((d) => d.split('.')[0])]);
    if (x.some((n) => n && n.length > 2 && y.includes(n))) return true;
    // "CTC Campus" and Chicago Trading Company, "FT Partners" and Financial Technology Partners.
    const cut = (e) => {
      const w = norm(e.company)
        .split(' ')
        .filter((t) => !/^(?:of|the|and|for)$/.test(t));
      return w.slice(1).map(
        (_, i) =>
          w
            .slice(0, i + 2)
            .map((t) => t[0])
            .join('') + w.slice(i + 2).join(''),
      );
    };
    const starts = (e) => [squash(e.company), norm(e.company).split(' ')[0]];
    const by = (p, q) => cut(p).some((n) => n.length > 2 && starts(q).includes(n));
    return by(a, b) || by(b, a);
  }

  // Wanting to work somewhere: what a sentence about another employer mustn't say on this one's form.
  const WANTING =
    /\b(?:join\w*|work(?:ing)? (?:at|for|with)|appl(?:y|ying|ied|ication)|roles?|intern(?:s|ships?|ing)?|placements?|teams?|cultures?|drawn|draws|excit\w+|interest\w*|opportunit\w+|contribut\w+|why|attract\w*|appeal\w*|keen|eager|motivat\w+)\b/i;
  // Said of the name itself: wanting to be there ("join Optiver", "applying to Google", "why Citadel?"), a job there ("an
  // internship at Google": one you want, or one you had), or something of theirs ("Optiver’s culture").
  const WISH =
    /\b(?:join(?:ing)?|why|(?:want(?:ed)?|like|love|hop(?:e|ing)|keen|eager|excited) to (?:be|work|start|intern) (?:at|for|in)|appl(?:y|ying) (?:to|for|at)|application (?:to|for|at)|drawn to|attracted to|attracts me (?:to|about)|excite[sd]? me about) (?:the )?$/i;
  const JOB_AT =
    /\b(?:work(?:ing)?|intern(?:ing|ship)?|careers?|roles?|positions?|placements?|programmes?|programs?|schemes?|teams?|jobs?|opportunit(?:y|ies)|futures?|analyst|engineer|developer|trader|researcher) (?:at|for|within) (?:the )?$/i;
  const ITS =
    /^['’]s? (?:\w+ )?(?:teams?|cultures?|mission|values|people|offices?|internships?|programmes?|programs?|trading floor|traders|engineers|commitment|reputation|approach|graduates?)\b/i;
  // What you did there, or at something of theirs: worth a look, no slip by itself.
  const EVENT =
    'competitions?|hackathon|datathon|challenge|insight|spring week|open day|events?|talk|webinar|workshop|course|certificat\\w+|simulation|virtual|forage|mentor\\w*|scholar\\w*|poker|game';
  const ITS_EVENT = new RegExp(`^(?:['’]s)? (?:[\\w-]+ ){0,2}(?:${EVENT})\\b`, 'i');
  const DONE = new RegExp(
    `\\b(?:${EVENT}|interned|worked|attended|took part|participat\\w+|completed|won|met|spoke|speaking|visited|previous\\w*|last (?:summer|year)|first job|part-time|volunteer\\w*|was at|taught|learn(?:ed|t)|gave|showed|used|using|built|sponsor\\w*|negotiated|clients?|deals?|acqui\\w+|advis\\w+|compet\\w+|such as)\\b`,
    'i',
  );
  // A firm's name in a thing of its own: "Google Cloud", "Microsoft Excel", "a Bloomberg terminal", "Meta’s Llama".
  const THING =
    /^(?:['’]s)? ?(?:excel|word|powerpoint|office|outlook|access|azure|365|copilot|visual|windows|sql|cloud|sheets?|docs?|slides|forms?|drive|maps|scholar|analytics|colab\w*|classroom|calendar|meet|search|ads|trends|translate|play|pixel|chrome|gemini|summer of code|code jam|hash code|web services|s3|ec2|lambda|alexa|prime|terminals?|markets? concepts|bmc|apis?|sdks?|databases?|apex|java|watch|store|music|pay|silicon|quest|llama|apps?|certifi\w+|developer|platform|integration|webhooks?|checkout|atlas|workspaces?|notebooks?|actions|repo\w*|pages|premium|learning|profile|bootstrap|boot|scripts?|scripting)\b/i;
  const VISA = /\b(?:student|graduate|work(?:er)?|tier \d|dependant|uk|us|a|my|no|this|your|the) $/i;

  // A question whose answer is about other firms, or about what you did elsewhere: any name may stand there.
  const OF_OTHERS =
    /\b(?:other|another|elsewhere|previous\w*|prior|former|past|current) (?:\w+ ){0,3}(?:compan\w+|employers?|firms?|organi[sz]ations?|offers?|applications?|process\w*|roles?|jobs?|experience|internships?|opportunit\w+)\b|\b(?:offers?|deadlines?|competitors?|referr\w+|references?|work experience|employment|hear about|heard about|find out about)\b/i;
  const OF_THE_WORLD =
    /\b(?:clients?|admire|worked|insight|events?|news|current affairs|deals?|stock|pitch|merger|acquisition|markets?|industry|trends?|a (?:company|business|brand|product|firm|startup))\b/i;
  const EXPERIENCE =
    /\b(?:experience|employment|work history|career history|internships?|positions?|publications?|projects?)\b/i;
  // A question about wanting this place, or one you write what you like under.
  const ABOUT_US =
    /\b(?:why|motivat\w*|interest\w*|attract\w*|appeal\w*|excit\w*|dr[ae]w\w*|cover(?:ing)? letter|statement|contribut\w*|bring|suit\w*|fit|join\w*|work (?:for|at|with)|additional|anything else|message|hiring (?:team|manager)|values|goals?|hope to|gain)\b/i;

  /**
   * What a naming of another employer in a sentence amounts to: 'first' (wanting to be there), 'check' (named), or ''
   * (hardly the firm: a tool of theirs, an everyday word). `sure`: the words are its name and nothing else's.
   */
  function meant(sentence, naming, row) {
    const { words, at, sure } = naming;
    const [before, after] = [sentence.slice(0, at), sentence.slice(at + words.length)];
    const wish = WISH.test(before);
    const there = wish || JOB_AT.test(before) || ITS.test(after);
    if (/stock exchange$/i.test(words) && /\b(?:on|of) the $/i.test(before)) return ''; // "listed on the London Stock Exchange"
    if (!sure) {
      if (THING.test(after) || A_PLACE.test(norm(words)) || (/^visa$/i.test(words) && VISA.test(before))) return '';
      // "at Imperial College", "join Capital Markets": the first word of another name.
      if (/^ \p{Lu}/u.test(after) || !there) return '';
    }
    if (wish && !ITS_EVENT.test(after)) return 'first';
    if (DONE.test(sentence)) return 'check';
    if (there) return 'first';
    // "I was drawn to trading by Optiver’s…" is about you; "…competing with Jane Street, it attracts top talent" about a
    // firm; and "how Goldman Sachs and your firm advised" speaks to this one.
    const about = /\b(?:I|me|my|myself)\b/.test(sentence) && !/\byour?\b/i.test(sentence);
    return about && WANTING.test(sentence) && ABOUT_US.test(`${row.question} ${row.section}`) ? 'first' : 'check';
  }

  // “Why do you want to join us?”, “What attracts you to this role?”.
  const WHY_US =
    /\bwhy\b.*\b(?:us|join|work|apply\w*|interested|compan\w+|firm|role|position|programme|program|internship|here)\b|\b(?:interests?|motivates?|attracts?|excites?|appeals?|draws?) (?:you|to you)\b/i;

  /** Another employer named in what was written for this one, or null. */
  function otherEmployer(row, { others, ours, about }) {
    if (!others.length || !written(row) || /^(job|exp|edu|file)\./.test(row.type)) return null;
    const asked = [row.question, row.help, row.placeholder].join(' ');
    if (OF_OTHERS.test(row.question) || EXPERIENCE.test(row.section)) return null;
    // "Tell us about a recent deal" may name anyone; "Why this Spring Insight programme?" may not.
    if (OF_THE_WORLD.test(row.question) && !WHY_US.test(row.question)) return null;
    const T = JTF.tracker;
    let best = null;
    for (const e of others) {
      if (T.namedIn(asked, e) || T.namedIn(about, e)) continue;
      for (const s of sentencesOf(row.value)) {
        for (const naming of T.namings(s.text, e)) {
          let level = meant(s.text, naming, row);
          // "Unlike Optiver, IMC…": both are named, and it may be meant.
          if (level === 'first' && T.namedIn(s.text, ours)) level = 'check';
          if (!level || (best && (best.level === 'first' || level === 'check'))) continue;
          best = { level, name: naming.words, at: s.at + naming.at, length: naming.words.length };
        }
      }
    }
    return best;
  }

  /* --------------------------------------------------- this employer, before */

  /**
   * An answer to “Have you applied to us before?” the log says otherwise of, whoever put it there: { answer, app }, or
   * null. (Yes where the log has nothing is yours to know.)
   */
  function saysOtherwise(row, { appliedHere, employer: firm, today }) {
    if (!appliedHere || !filled(row) || row.type !== 'compliance.previouslyApplied') return null;
    const said = JTF.matcher.canonicalOf(flat(row.value));
    if (!/^(?:yes|no)$/.test(said) || (written(row) && row.value.length > 20)) return null;
    const log = JTF.fields.appliedByLog(row.question, { appliedHere, employer: firm, today, kind: row.kind });
    return log && log.answer !== said ? log : null;
  }

  /** “13 December”, with its year where that isn't this one. */
  function dayOf(at, today = new Date()) {
    const d = new Date(at);
    const year = d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' };
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...year });
  }

  // What a letter says it is for: 'first' after these words, only worth a look after the others.
  const APPLYING_FOR = /\b(?:apply(?:ing)? (?:for|to)|application (?:for|to)|applicant for|considered for) /i;
  // (One job of theirs: "the …", not "interested in software engineering roles".)
  const KEEN_ON =
    /\b(?:interest(?:ed)? in|excited (?:about|by)|drawn to|attracted to|suited (?:to|for)|(?:role|position) of) (?=(?:the|your|this) )/i;
  // Where the name of a job ends: "…the Quant Analyst internship | at IMC", "… | because".
  const ENDS =
    /[.,;:!?()\n–—]|\s-\s| (?:at|with|within|because|and (?:I|to|am|would|believe)|which|that|as|since|to|on|for|starting|beginning|where|so)\b/i;
  const A_JOB = /^.*\b(?:role|position|job|internship|programme|program|scheme|placement|vacancy)\b/i;
  // More than one job in a breath, or one of before.
  const NOT_THIS_ONE =
    /\b(?:applied|previous\w*|last (?:year|summer|season)|earlier|before|also|both|either|as well|alongside|another|other|second|instead|rather than|unlike|not|follows|while|although)\b/i;
  const OF_ROLES =
    /\b(?:which|what) (?:\w+ ){0,2}(?:roles?|teams?|positions?|programmes?|programs?|divisions?|desks?)\b|\b(?:preferences?|choices?|rank)\b/i;

  // "Trading" and "Trader", "Quantitative" and "Quantitative’s": near enough to be one word of a job's name.
  const near = (a, b) => a === b || (Math.min(a.length, b.length) > 3 && a.slice(0, 4) === b.slice(0, 4));

  /**
   * Another job at this employer, named where a text says what it is for (“I am applying for the Quant Analyst
   * internship”, in the Data Engineer form): { level, name, at, length }, or null. Only one you had to do with there,
   * by a word this job has nowhere: not in its title, on its page or in its advert.
   */
  function otherRole(row, { called: names, roles, about }) {
    if (!roles.length || !written(row) || /^(job|exp|edu|file|compliance)\./.test(row.type)) return null;
    if (OF_OTHERS.test(row.question) || OF_ROLES.test(row.question) || EXPERIENCE.test(row.section)) return null;
    const { titleWords } = JTF.jobpage;
    const own = titleWords(names, null, { own: true });
    if (!own.length) return null;
    let advert = null;
    for (const s of sentencesOf(row.value)) {
      if (NOT_THIS_ONE.test(s.text)) continue;
      for (const [re, level] of [
        [APPLYING_FOR, 'first'],
        [KEEN_ON, 'check'],
      ]) {
        const m = s.text.match(re);
        if (!m) continue;
        const at = m.index + m[0].length;
        const [name] = s.text.slice(at).split(ENDS)[0].match(A_JOB) || [''];
        if (!name || name.split(' ').length > 9) continue;
        const [all, words] = [false, true].map((only) => titleWords(name, null, { own: only }));
        const has = (list, w) => list.some((x) => near(x, w));
        const theirs = roles.find((r) => {
          const its = titleWords(r, null, { own: true });
          const apart = words.filter((w) => has(its, w) && !has(own, w));
          return apart.length && words.every((w) => has(its, w)) && words.length * 2 >= its.length;
        });
        if (!theirs) continue;
        // (Its own advert speaks of that job too: “You sit with our Quantitative Researchers”.)
        advert = advert || titleWords(about);
        const kind = all.filter((w) => !/^(?:intern|graduate|program)$/.test(w));
        if (advert.some((_, i) => kind.every((w, j) => advert[i + j] && near(advert[i + j], w)))) continue;
        return { level, name, at: s.at + m.index, length: at - m.index + name.length };
      }
    }
    return null;
  }

  /** A file's name as words with a capital each, which is how a name is told from the rest of a sentence. */
  const asTitle = (name) =>
    name
      .replace(/\.[a-z]{2,5}$/i, '')
      .replace(/([a-z\d])([A-Z])/g, '$1 $2')
      .split(/[^\p{L}\p{N}&]+/u)
      .filter(Boolean)
      .map((w) => w[0].toUpperCase() + w.slice(1))
      .join(' ');

  /** The employer a file is named for, when it is another's ("ada_lovelace_cv_optiver.pdf"), or the letter it is. */
  function otherFile(name, { others, ours, own, letters, docs }) {
    const title = asTitle(name);
    const T = JTF.tracker;
    if (T.namedIn(title, ours)) return null;
    for (const e of others) {
      const hit = T.namings(title, e).find(({ words: w, at, sure }) => {
        if (
          norm(w)
            .split(' ')
            .every((x) => own.has(x))
        )
          return false; // "harrison_ford_cv.pdf" is yours
        const [before, after] = [title.slice(0, at), title.slice(at + w.length)];
        return sure || (/\b(?:cv|resume|letter|cl) $/i.test(before) && !after.trim());
      });
      if (hit) return { name: e.company, how: 'named' };
    }
    const wrote = letters.filter((l) => l.files.includes(name));
    if (!wrote.length || docs.has(name)) return null;
    const theirs = wrote.map((l) => firmName(l.company)).map((name) => name && employer(name));
    return theirs.every((e) => e && !isSame(e, ours)) ? { name: theirs[0].company, how: 'written' } : null;
  }

  /* --------------------------------------------------------- your profile */

  const YOURS =
    /^(?:name\.(?:first|last|full)|email|phone|edu\.(?:school|degree|start|end)|job\.(?:authorized|sponsorship))$/;
  // The one value there is for it: a button may put it in a text box.
  const CERTAIN = /^(?:name\.(?:first|last|full)|email|phone|edu\.school)$/;
  const NOT_LISTED =
    /\b(?:not (?:listed|found|on the list|in the list|shown|available)|isn t listed|unlisted|other|none|n a)\b/;

  /** The years a text gives, and whether it means one of them or all after or before it: "2028 or later". */
  function yearsIn(text) {
    const years = (String(text).match(/\b(?:19|20)\d\d\b/g) || []).map(Number);
    if (!years.length) return null;
    const after = /\b(?:later|after|onwards?|beyond|from|since)\b|\+/i.test(text);
    const before = /\b(?:earlier|before|prior|by|until)\b/i.test(text);
    return { from: before ? 0 : Math.min(...years), to: after ? 9999 : Math.max(...years) };
  }

  /**
   * Is what a box holds really not what your profile says? The page's own comparison (`agrees`) is of how it is written;
   * this one is of what it means: "07700 900123", "ADA", "BSc (Hons)" and "June 2027" say the same another way.
   */
  function differs(row, profile) {
    const [has, want] = [flat(row.value), flat(row.expected)];
    const [h, w] = [norm(has), norm(want)];
    if (!h || !w || h === w) return false;
    if (row.type === 'email') {
      const c = (profile && profile.contact) || {};
      return ![want, c.email, c.alternateEmail, c.schoolEmail].some(
        (m) => m && flat(m).toLowerCase() === has.toLowerCase(),
      );
    }
    if (row.type === 'phone') {
      const [a, b] = [has, want].map((t) => t.replace(/\D/g, ''));
      return a.length >= 7 && !a.endsWith(b.slice(-8)) && !b.endsWith(a.slice(-8));
    }
    if (/^name\./.test(row.type)) {
      const [a, b] = [h.split(' '), w.split(' ')];
      // "Ada Augusta" for Ada, "Alexander" for Alex: more of the same name.
      const within = (p, q) =>
        p.every((x) =>
          q.some((y) => x === y || (Math.min(x.length, y.length) > 2 && (y.startsWith(x) || x.startsWith(y)))),
        );
      return !within(a, b) && !within(b, a);
    }
    if (row.type === 'edu.school')
      return !NOT_LISTED.test(h) && !` ${h} `.includes(` ${w} `) && !` ${w} `.includes(` ${h} `);
    if (row.type === 'edu.degree') {
      const { degreeGroup } = JTF.matcher;
      const [a, b] = [degreeGroup(h), degreeGroup(w)];
      return !!a && !!b && a !== b;
    }
    if (/^edu\.(start|end)$/.test(row.type)) {
      const [a, b] = [yearsIn(has), yearsIn(want)];
      return !!a && !!b && (b.from < a.from || b.to > a.to);
    }
    // Yes or no, and only where the page's answer is plainly the other one.
    const { canonicalOf } = JTF.matcher;
    const [a, b] = [canonicalOf(has), canonicalOf(want)];
    const plain = h.split(' ').length <= 3 || !!row.could;
    return plain && /^(yes|no)$/.test(a) && /^(yes|no)$/.test(b) && a !== b;
  }

  /** What your profile has for a kind of fact, every entry's: both schools, both years you finish. */
  function facts(type, profile) {
    const p = profile || {};
    const me = p.personal || {};
    const c = p.contact || {};
    const of = (key) => (p.education || []).map((e) => e[key]);
    const all = {
      'name.first': [me.firstName, me.preferredName],
      'name.last': [me.lastName],
      'name.full': [me.firstName && me.lastName ? `${me.firstName} ${me.lastName}` : ''],
      email: [c.email],
      phone: [c.phone],
      'edu.school': of('school'),
      'edu.degree': of('degree'),
      'edu.start': of('startDate'),
      'edu.end': of('endDate'),
    };
    return (all[type] || []).map(flat).filter(Boolean);
  }

  // Somebody else's name or number, asked for in the same words as yours.
  const ANOTHERS =
    /\b(?:emergency|next of kin|refer\w+|manager|supervisor|parents?|guardians?|carer|mother|father|spouse|partner|relatives?|friend|colleague|recruiter|tutor|teacher|lecturer|professor|contact (?:person|name))\b/i;

  /**
   * A fact of yours put in otherwise than your profile has it (never one you typed yourself), or null. A page's own
   * comparison goes by the entry a box is for; a step left behind is only read as it was, so there a fact is wrong when
   * it is none of yours.
   */
  function notYours(row, { profile, step, rows }) {
    if (!filled(row) || !/^(rules|ai|page)$/.test(row.by) || !YOURS.test(row.type)) return null;
    const all = facts(row.type, profile);
    const yours = all.filter((expected) => !differs({ ...row, expected }, profile));
    if (step) {
      if (!all.length || yours.length || ANOTHERS.test(`${row.section} ${row.question}`)) return null;
      return differs({ ...row, expected: all[0] }, profile) ? { should: joined(all), fix: '' } : null;
    }
    if (row.agrees !== false || !differs(row, profile)) return null;
    // Your two schools in another order than your profile has them are both yours; one of them twice isn't.
    const twice = rows.some((r) => r !== row && r.type === row.type && norm(r.value) === norm(row.value));
    if (/^edu\./.test(row.type) && yours.length && !(row.type === 'edu.school' && twice)) return null;
    const list = /^(select|radio|combo|combobox)$/.test(row.kind);
    return {
      should: row.could || row.expected,
      fix: row.could || (CERTAIN.test(row.type) && !list ? row.expected : ''),
    };
  }

  /* --------------------------------------------------------------- length */

  // A length a question sets, as it is said: "(max 150 words)", "in 250 words or less", "255 char limit".
  const UNIT = '(?:words?|characters?|chars?)';
  const LIMIT_BEFORE = new RegExp(
    `\\b(?:max(?:imum)?(?: (?:of|length))?|up to|no more than|not (?:more than|exceed(?:ing)?|over)|at most|under|less than|fewer than|within|in|limit(?:ed)?(?: (?:of|to|is|your \\w+ to))?|at least|minimum(?: of)?|min|no (?:less|fewer) than|between)[ .:]*(?:about |around |approximately |approx\\.? |roughly )?(?:[\\d,]+ ?(?:-|–|—|to|and) ?)?[\\d,]+[ -]?${UNIT}\\b`,
    'i',
  );
  const LIMIT_AFTER = new RegExp(
    `\\b[\\d,]+[ -]?${UNIT}[ ,]*(?:max(?:imum)?|limit|min(?:imum)?|or (?:less|fewer|under)|at most|allowed)\\b`,
    'i',
  );
  const LIMIT_ALONE = new RegExp(
    `\\((?:[\\d,]+ ?(?:-|–|—|to) ?)?[\\d,]+[ -]?${UNIT}\\)|\\b[\\d,]+ ?(?:-|–|—|to) ?[\\d,]+[ -]?${UNIT}\\b`,
    'i',
  );
  // By the number itself: “Tell us about a project (100 words)” states its limit all the same.
  const LOOSE =
    /(?:\b(?:about|around|approximately|approx|roughly|circa)\b\.?|~) ?\d|\b(?:typically|usually|ideally|suggested|recommended|aim for)\b.{0,30}\d|\d.{0,30}\b(?:typically|usually|ideally|suggested|recommended)\b/i;
  // A count of what is written so far ("23 / 500 characters", "477 characters left"), or a limit on several answers.
  const COUNTER = new RegExp(
    `\\b[\\d,]+ ?(?:\\/|of|out of) ?[\\d,]+(?: ?${UNIT})?\\b|\\b[\\d,]+ ${UNIT} (?:left|remaining|used|entered|typed|so far|written)\\b|\\b(?:left|remaining|used|count): ?[\\d,]+|${UNIT}(?: (?:left|remaining|used|count))?: ?[\\d,]+`,
    'gi',
  );
  const EACH = /\b(?:each|per|both|respectively|every|all (?:of )?the)\b|\b1[.)]\s.*\b2[.)]\s/is;

  /** The length a question states, as answers.limits() reads it: never a guess from the box. Null for none. */
  function stated(row) {
    const parts = [row.question, row.help, row.placeholder].map((t) => flat(t).replace(COUNTER, ' '));
    const said = parts.flatMap((t, i) =>
      t.split(/(?<=[.!?])(?<!\b(?:max|min|approx)\.)\s+/i).filter((s) => {
        if (LIMIT_BEFORE.test(s) || LIMIT_AFTER.test(s) || LIMIT_ALONE.test(s)) return true;
        // "Why us? 100 words": in the question itself nothing else could be meant.
        return i === 0 && new RegExp(`(?:^|[?:.–—-] ?)[\\d,]+ ${UNIT}[.)]*$`, 'i').test(s);
      }),
    );
    if (!said.length || EACH.test(row.question)) return null;
    const l = JTF.answers.limits({ question: said.join(' '), maxLength: 0 });
    const loose = said.some((s) => LOOSE.test(s));
    const words = l.sentences && !new RegExp(`\\d[ -]?words?\\b`, 'i').test(said.join(' ')) ? 0 : l.maxWords;
    return words || l.maxChars || l.minWords || l.minChars ? { ...l, maxWords: words, loose } : null;
  }

  /** How many words are in a text, counted the way it is kindest: people's counters differ on dashes and figures. */
  function wordsIn(text, kindest) {
    const spaced = text.split(/\s+/).filter(Boolean).length;
    return kindest(spaced, JTF.letter.words(text));
  }

  /** More than the question's own limit, or less than it asks for at least, or null: { over (its limit), saw, should }. */
  function wrongLength(row) {
    if (!written(row) && !(filled(row) && !row.hidden && row.kind === 'text')) return null;
    const l = stated(row);
    if (!l) return null;
    const text = row.value.trim();
    // "Answers are typically 100-300 words" is no rule: well over it is worth a look, and said as what it is.
    const slack = l.loose ? 1.2 : 1;
    const asks = `the question ${l.loose ? 'suggests' : 'asks for'}`;
    const most = wordsIn(text, Math.min);
    if (l.maxWords && most > l.maxWords * slack + 3)
      return {
        over: !l.loose,
        saw: count(most, 'word'),
        should: `${asks} ${l.minWords ? `${l.minWords} to ` : ''}${l.maxWords}`,
      };
    // A line break is one character here and two to some sites.
    if (l.maxChars && text.length > l.maxChars * slack)
      return {
        over: !l.loose,
        saw: count(text.length, 'character'),
        should: `${asks} at most ${l.maxChars.toLocaleString('en-GB')}`,
      };
    if (row.kind !== 'textarea') return null;
    const least = wordsIn(text, Math.max);
    if (l.minWords && least < l.minWords / slack - 3)
      return { over: false, saw: count(least, 'word'), should: `${asks} at least ${l.minWords}` };
    if (l.minChars && text.length < l.minChars / slack)
      return {
        over: false,
        saw: count(text.length, 'character'),
        should: `${asks} at least ${l.minChars.toLocaleString('en-GB')}`,
      };
    return null;
  }

  /* ------------------------------------------------- gaps and complaints */

  // letter.PLACEHOLDER also takes what a person may well write ("a TODO app", "the company name", "[1]", "x[i]"): in a
  // form only a gap that says what belongs in it is one.
  const GAP =
    /^[[{<(]+ ?(?:x+|\.{2,}|…|_+|(?:insert|add|your|the|this|specific|relevant|company|employer|firm|organi[sz]ation|name|role|job|position|team|department|project|skill|example|date|number|value|location|city|university|degree|year|reason|product)\b[^\])}>]{0,60}) ?[\])}>]+$/i;

  /** A gap left in a written answer, “[company]”: { at, words }, or null. */
  function gapIn(text) {
    const all = new RegExp(JTF.letter.PLACEHOLDER.source, 'gi');
    for (const m of text.matchAll(all)) {
      const words = m[0];
      if (GAP.test(words) || /^(?:lorem ipsum|insert (?:company|name|role)|x{3,}|tbd)$/i.test(words))
        return { at: m.index, words };
    }
    return null;
  }

  // A message that only says a box must hold something: old news once it does.
  const ONLY_REQUIRED =
    /^(error:?\s*)?(this (field|question) is )?(required|mandatory)\b.{0,20}$|^please (fill in|complete|answer) this (field|question)\.?$/i;
  // Its own question isn't a complaint (Greenhouse's "Please provide your target start date." describes its own box).
  const echoes = (row) => !!norm(row.said) && norm(`${row.question} ${row.help}`).includes(norm(row.said));
  const complained = (row) =>
    !!row.said && !echoes(row) && !(ONLY_REQUIRED.test(row.said) && (filled(row) || row.required));
  const IF_SO = /^(?:if\b|other\b.*\b(?:type|specify|state|enter|give|details)\b)/i;
  const ONE_WAY = /\b(?:do|don t|not|no|yes|dis(?=agree))\b|\bdis(?=agree)/g;
  const choice = (row) => `${norm(row.section)}|${norm(row.question).replace(ONE_WAY, ' ').replace(/ +/g, ' ').trim()}`;
  /**
   * Is a required box empty? Not the other half of a choice you have made: Thales marks both “…I agree to the recruiter
   * being assisted by an AI-enabled tool” and “…I do not agree…” required, and only one of them can be ticked.
   */
  function lacking(row, rows) {
    if (!row.required || filled(row)) return false;
    const ticks = (r) => r !== row && r.kind === 'checkbox' && filled(r) && choice(r) === choice(row);
    return row.kind !== 'checkbox' || !rows.some(ticks);
  }

  /** The rows of a form beside this one, to be told of other jobs: “Sign up for job alerts”, its name and email starred. */
  function signUps(rows) {
    const asks = (r) => r.type === 'optIn' && /^(?:text|email|tel|number|textarea)$/.test(r.kind);
    const boxes = new Set(rows.filter(asks).map((r) => `${r.frameId}|${r.section}`));
    return new Set(
      rows.filter((r) => asks(r) || (r.type === 'optIn' && r.section && boxes.has(`${r.frameId}|${r.section}`))),
    );
  }

  /** The end date of a job you said is your present one: starred for all of them (Phenom, D.A. Davidson), asked of the others. */
  function stillThere(row, rows) {
    if (row.type !== 'exp.end') return false;
    const at = rows.indexOf(row);
    const entry = (list, stop) => {
      const end = list.findIndex((r) => stop.test(r.type));
      return end < 0 ? list : list.slice(0, end);
    };
    const near = [
      ...entry(rows.slice(at + 1), /^exp\.(?:end|title|company)$/),
      ...entry(rows.slice(0, at).reverse(), /^exp\.(?:end|description)$/),
    ];
    return near.some((r) => r.type === 'exp.current' && filled(r) && !/^no$/i.test(flat(r.value)));
  }

  /* ---------------------------------------------------- the AI's own doubt */

  /** A run's item for a row's answer: the question matches, and no other row asks it. */
  function itemFor(row, run, rows) {
    const same = (a, b) => norm(a) === norm(b);
    const asks = (q, r) => same(q, r.question) || (!!r.section && same(q, `${r.section}: ${r.question}`));
    const items = [...((run && run.items) || []), ...((run && run.earlier) || [])];
    const hits = items.filter((i) => i.filled !== false && typeof i.value === 'string' && asks(i.question, row));
    if (hits.length > 1) return hits.find((i) => same(i.value, row.value)) || null;
    return hits.length && rows.filter((r) => asks(hits[0].question, r)).length === 1 ? hits[0] : null;
  }

  /** What the AI wasn't sure of and is still in the text: { saw, should }, or null (you changed that part). */
  function doubtful(row, run, rows) {
    if (!written(row) || !/^(ai|you)$/.test(row.by)) return null;
    const item = itemFor(row, run, rows);
    const text = row.value;
    for (const w of (item && item.warnings) || []) {
      const said = (String(w).match(/^check this is true:? ?([\s\S]*)$/i) || [])[1];
      if (said == null) continue;
      const quoted = said.match(/^“([\s\S]+)”$/);
      if (quoted) {
        const words = flat(quoted[1]);
        if (!flat(text).includes(words.slice(0, 60))) continue;
        return {
          saw: quote(words.length > 110 ? `${words.slice(0, 110).replace(/\s+\S*$/, '')}…` : words),
          should: 'The AI’s fact check couldn’t back this up. Is it true?',
        };
      }
      const numbers = (said.match(/^(.+) (?:isn’t|aren’t) in your material$/) || [])[1];
      const claims = (said.match(/^your material doesn’t mention (.+)$/) || [])[1];
      if (numbers || claims) {
        const written = (n) => {
          const bare = (t) => t.replace(/,(?=\d{3}\b)/g, '').replace(/^0+(?=\d)/, '');
          if (numbers) return [...text.matchAll(/\d+(?:[.,:]\d+)*/g)].find((m) => bare(m[0]) === n);
          const at = text.toLowerCase().indexOf(n.toLowerCase());
          return at < 0 ? null : { 0: text.slice(at, at + n.length), index: at };
        };
        const still = (numbers || claims).split(', ').map(written).filter(Boolean);
        if (!still.length) continue;
        const names = joined([...new Set(still.map((m) => m[0]))]);
        return {
          saw: quote(around(text, still[0].index, still[0][0].length)),
          should: numbers
            ? `${names} ${still.length > 1 ? 'aren’t' : 'isn’t'} in your CV or profile. Is it right?`
            : `Your CV and profile don’t mention ${names}. Is it true?`,
        };
      }
      // Words of its own that name nothing in the text: they hold for the text as the AI wrote it, and no longer.
      if (norm(text) !== norm(item.value)) continue;
      const about = (said.match(/^the fact check doubts another part of it \((.+)\)$/) || [])[1];
      return {
        saw: quote(around(text, 0, 1, 80)),
        should: about
          ? `The AI’s fact check doubts a part of this answer: ${flat(about).replace(/\.$/, '')}.`
          : 'The AI’s fact check couldn’t run on this answer. Is all of it true?',
      };
    }
    return null;
  }

  /* --------------------------------------------------------- worth a line */

  /** An optional box that would help you, left empty: { saw, should }, or null. */
  function worthIt(row, { ours, ready }) {
    if (filled(row) || row.required || row.hidden || row.said || row.fills) return null;
    if (row.type === 'file.coverLetter' && ready)
      return { saw: `${called(row)} is empty.`, should: 'The letter written for this application isn’t attached.' };
    if (row.kind !== 'textarea' || row.why === 'emptied') return null;
    const us = ours && JTF.tracker.namedIn(row.question, ours) && /\b(?:why|what|how)\b/i.test(row.question);
    return us || WHY_US.test(row.question)
      ? { saw: `${quote(called(row))} is empty.`, should: 'It’s optional, but worth answering.' }
      : null;
  }

  // One fact asked on two steps and answered two ways, with how each is told apart.
  const TWICE = {
    email: (v) => v.toLowerCase(),
    phone: (v) => (v.replace(/\D/g, '').length >= 7 ? v.replace(/\D/g, '').slice(-8) : ''),
    'job.startDate': (v) => {
      const d = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/) || v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
      // Day or month first can't be told from one alone: the same three numbers are the same day.
      return d
        ? d
            .slice(1)
            .map(Number)
            .sort((a, b) => a - b)
            .join('-')
        : '';
    },
  };

  /** One fact given two ways: [{ row, step, saw, should }], once each. */
  function twoWays(all, done) {
    const out = [];
    for (const [type, as] of Object.entries(TWICE)) {
      const rows = all.filter(({ row }) => row.type === type && filled(row) && !row.hidden && as(flat(row.value)));
      const first = rows[0];
      const other = first && rows.find(({ row }) => as(flat(row.value)) !== as(flat(first.row.value)));
      if (!other || rows.some(({ row }) => done.has(row.id))) continue;
      const [a, b] = [first, other].map(
        ({ row, step }) => `${quote(flat(row.value))}${step ? ` on ${stepName(step)}` : ''}`,
      );
      const last = other.step ? first : other;
      out.push({
        ...last,
        other: flat(first.row.value),
        saw: `${factOf(last.row)} is ${a}`,
        should: `and ${b}`,
      });
    }
    return out;
  }

  /* ------------------------------------------------------------ all of it */

  const stepNo = (step) => Number(step && step.progress && step.progress.step) || 0;
  /** A step left behind, by its number or what it is headed. */
  const stepName = (step) =>
    stepNo(step) ? `step ${stepNo(step)}` : step.label ? quote(step.label) : 'a step before this';

  /** What you say of yourself: a firm named there is yours to name (where you worked, whose hackathon you won). */
  function aboutYou(profile, mine) {
    const p = profile || {};
    const list = (rows, keys) => (rows || []).flatMap((r) => keys.map((k) => r[k]));
    return [
      ...list(p.experience, ['company', 'title', 'description']),
      ...list(p.education, ['school', 'location', 'field']),
      ...Object.values(p.story || {}),
      ...['achievements', 'experienceNotes', 'tradingInternship'].map((k) => (p.job || {})[k]),
      p.summary,
      p.skills,
      mine,
    ]
      .filter(Boolean)
      .join('\n');
  }

  /** Does the page's title call it by its first word alone? “… at Harris | Oakmark” is Harris Associates' own form. */
  function inShort(e, title) {
    const [one] = norm(e.company).split(' ');
    if (one.length < 4 || NO_FIRM.test(one) || A_PLACE.test(one)) return false;
    return flat(title)
      .split(/ [|–—·-] | (?:at|@) |, /)
      .some((piece) => norm(piece) === one);
  }

  /** Does your own account of yourself name an employer: worked there, or its name and nothing else's stands in it? */
  function isYours(e, profile, text) {
    if (((profile && profile.experience) || []).some((x) => x.company && isSame(employer(x.company), e))) return true;
    return JTF.tracker.namings(text, e).some((n) => n.sure);
  }

  /**
   * What the checks go by: this form's employer (null: not known), the others you applied to that its answers and files
   * (`rows`) name and it couldn't be mistaken for, and the rest as given. `names`: employers' names from the log and the
   * letters.
   */
  function settle(
    view,
    rows,
    {
      profile,
      names = [],
      roles = [],
      letters = [],
      docs = [],
      mine = '',
      posting = '',
      run = null,
      ...before // what the log has of this employer (lib/employer.js)
    } = {},
  ) {
    const firm = whose(view, posting);
    const ours = firm ? named(firm, { url: view.url, role: view.role }) : null;
    const texts = rows
      .filter(filled)
      .flatMap((r) => (r.kind === 'file' ? r.files.map(asTitle) : written(r) ? [r.value] : []));
    const pool = texts.join('\n');
    const text = aboutYou(profile, mine);
    const others = (ours && pool ? [...new Set(names.map(firmName))] : [])
      .filter(Boolean)
      .map((name) => employer(name))
      .filter((e) => JTF.tracker.namedIn(pool, e) && !isSame(e, ours) && !isYours(e, profile, text))
      .filter((e) => !inShort(e, view.title));
    const person = (profile && profile.personal) || {};
    const own = new Set(
      norm([person.firstName, person.middleName, person.lastName, person.preferredName].join(' ')).split(' '),
    );
    // (The other jobs you had to do with here: read only where something was written.)
    const there = ours && pool && view.role ? roles.filter((r) => r.role && isSame(employer(r.company), ours)) : [];
    return {
      profile,
      run,
      ours,
      others,
      role: view.role,
      roles: [...new Set(there.filter((r) => !r.own).map((r) => r.role))],
      called: [view.role, ...there.filter((r) => r.own).map((r) => r.role)].join(' '),
      employer: before.employer,
      appliedHere: before.appliedHere,
      today: before.today,
      own,
      letters: letters.map((l) => ({ company: l.company || '', files: l.files || [], ready: !!l.ready })),
      ready: letters.some((l) => l.ready),
      docs: new Set(docs),
      // What the page and the posting say themselves may be said back to them.
      about: [view.title, view.role, posting].join(' '),
    };
  }

  /**
   * Everything found, on this page and the steps before it: what to put right first, then what is worth a look, each in
   * the page's order. `ctx`: { profile, names, roles: [{ company, role, own }] (of the log and the letters; `own`: it
   * is this one), letters: [{ company, files, ready }], docs (your own files' names), mine (your CV's text and notes),
   * posting, run (the tab's AI run), employer, appliedHere (lib/employer.js) }.
   */
  function findings(view, ctx) {
    const steps = [...(view.earlier || []), null];
    const all = steps.flatMap((step) => ((step ? step.rows : view.rows) || []).map((row) => ({ row, step })));
    const rows = all.map(({ row }) => row);
    const with_ = settle(view, rows, ctx);
    const nth = new Map();
    const out = [];
    const keys = new Map();
    for (const { row } of all) {
      const key = norm(`${row.section} ${row.question}`);
      nth.set(key, (nth.get(key) || 0) + 1);
      keys.set(row, hash(`${key} ${nth.get(key)}`));
    }
    const add = (
      kind,
      level,
      { row, step },
      { saw, should, say, fix = '', value = row.value, by = '', label = '', right },
    ) =>
      out.push({
        id: `${kind}:${keys.get(row)}:${hash(flat(value))}`,
        level,
        kind,
        title: called(row),
        saw,
        should,
        where: { step: step ? stepName(step) : '', section: kind === 'blank' ? '' : row.section, label },
        row: step ? null : { frameId: row.frameId, id: row.id },
        by,
        fix: fix ? { label: `Change it to ${fix}`, was: row.value } : null,
        right: right || 'It’s right',
        say: say || `${saw} ${should}`,
      });

    for (const at of all) {
      const { row, step } = at;
      if (row.hidden) continue;
      const theirs =
        with_.ours &&
        filled(row) &&
        row.kind === 'file' &&
        row.files.map((name) => ({ name, of: otherFile(name, with_) })).find((f) => f.of);
      if (theirs) {
        const saw =
          theirs.of.how === 'named'
            ? `${quote(theirs.name)} is named for ${theirs.of.name}.`
            : `${quote(theirs.name)} was written for ${theirs.of.name}.`;
        add('file', 'first', at, {
          saw,
          should: `This application is to ${with_.ours.company}.`,
          value: row.files.join('|'),
          by: ATTACHED[row.by],
          label: called(row),
        });
      }
      const mine = notYours(row, { profile: with_.profile, step, rows });
      if (mine) {
        const name = factOf(row);
        add('profile', 'first', at, {
          saw: `${name} says ${quote(flat(row.value))}.`,
          should: `Your profile says ${mine.should}.`,
          say: `${name} says ${quote(flat(row.value))}, your profile says ${mine.should}`,
          fix: mine.fix,
          by: BY[row.by],
        });
      }
      const before = saysOtherwise(row, with_);
      if (before) {
        const yes = before.answer === 'yes';
        const list = /^(select|radio|combo|combobox|checkbox|checkboxes)$/.test(row.kind);
        const role = JTF.employer.roleOf(before.app.role);
        add('before', 'first', at, {
          saw: `${yes ? 'Previously applied' : quote(called(row))} says ${quote(flat(row.value))}.`,
          should: `You applied to ${before.app.firm || with_.employer.name} on ${dayOf(before.app.at, with_.today)}${role ? ` (${role})` : ''}.`,
          fix: step ? '' : row.could || (list ? '' : yes ? 'Yes' : 'No'),
          by: BY[row.by],
        });
      }
      const other = with_.ours && otherEmployer(row, with_);
      if (other)
        add('employer', other.level, at, {
          saw: quote(around(row.value, other.at, other.length)),
          should: `This application is to ${with_.ours.company}.`,
          say: `${quote(called(row))} names ${other.name}, and this application is to ${with_.ours.company}`,
          value: `${other.name} ${row.value}`,
          by: WROTE[row.by],
          label: called(row),
        });
      const job = with_.ours && !other && otherRole(row, with_);
      if (job)
        add('role', job.level, at, {
          saw: quote(around(row.value, job.at, job.length)),
          should: `This application is for ${JTF.employer.roleOf(with_.role)}.`,
          say: `${quote(called(row))} speaks of ${job.name}, and this application is for ${JTF.employer.roleOf(with_.role)}`,
          value: `${job.name} ${row.value}`,
          by: WROTE[row.by],
          label: called(row),
        });
      const long = wrongLength(row);
      if (long)
        add('limit', long.over ? 'first' : 'check', at, {
          saw: `${long.saw}, and ${long.should}.`,
          should: '',
          say: `${quote(called(row))} is ${long.saw}, and ${long.should}`,
          by: WROTE[row.by],
          label: called(row),
        });
      const gap = written(row) && gapIn(row.value);
      if (gap)
        add('placeholder', 'first', at, {
          saw: quote(around(row.value, gap.at, gap.words.length)),
          should: `${quote(gap.words)} is still to be filled in.`,
          say: `${quote(called(row))} still says ${quote(gap.words)}`,
          by: WROTE[row.by],
          label: called(row),
        });
      const doubt = doubtful(row, with_.run, rows);
      if (doubt) add('doubt', 'check', at, { ...doubt, by: WROTE[row.by], label: called(row) });
      const worth = !step && worthIt(row, with_);
      if (worth) add('worth', 'check', at, { ...worth, right: 'Leave it empty' });
    }

    const done = new Set(
      rows.filter((r) => out.some((f) => f.kind === 'profile' && f.row && f.row.id === r.id)).map((r) => r.id),
    );
    for (const { row, step, other, saw, should } of twoWays(all, done))
      add(
        'twice',
        'check',
        { row, step },
        { saw, should: `${should}.`, value: `${other} ${row.value}`, right: 'Both are right' },
      );

    // Empty or turned down: one line for all of them, for the list under it has each. (A step you could leave was taken.)
    const asked = view.rows || [];
    const apart = signUps(asked);
    const wanted = asked.filter((r) => complained(r) || (lacking(r, asked) && !apart.has(r)));
    // “I want to be considered for other Job Opportunities. *”: starred or not, whether to is yours to say. And a box
    // that hangs on another answer (“If you selected “No”, please…”, Oleeo's “other: type in your answer”) may not be wanted.
    const optin = (r) => r.about === 'optin' && r.kind === 'checkbox' && !complained(r);
    const hangs = (r) => (IF_SO.test(flat(r.question)) || stillThere(r, asked)) && !complained(r);
    const here = wanted.filter((r) => !optin(r) && !hangs(r));
    // (Two boxes of one name, a phone's "Country" and an address's, are said once.)
    const words = (list) => [...new Set(list.map((r) => quote(called(r, 48))))];
    const three = (list) => {
      const all = words(list);
      return joined([...all.slice(0, 3), ...(all.length > 3 ? [`${all.length - 3} more`] : [])]);
    };
    if (here.length) {
      const empty = here.filter((r) => !filled(r));
      const refused = here.filter(filled);
      const said =
        refused.length === 1 && !refused[0].hidden && refused[0].said !== 'marked invalid' && refused[0].said;
      const saw = [
        empty.length ? `${three(empty)} ${words(empty).length > 1 ? 'are' : 'is'} required and empty.` : '',
        refused.length
          ? `The page turns down ${three(refused)}${said ? `: ${quote(flat(said).replace(/\.$/, ''))}` : ''}.`
          : '',
      ].filter(Boolean);
      add(
        'blank',
        'first',
        { row: here[0], step: null },
        {
          saw: saw[0],
          should: saw[1] || '',
          value: here.map((r) => `${keys.get(r)} ${r.said} ${r.value}`).join('|'),
          right: 'Leave as it is',
        },
      );
    }
    const maybe = (list, not, should) =>
      list.length &&
      add(
        'blank',
        'check',
        { row: list[0], step: null },
        {
          saw: `${three(list)} ${words(list).length > 1 ? `are marked required and aren’t ${not}` : `is marked required and isn’t ${not}`}.`,
          should,
          value: list.map((r) => keys.get(r)).join('|'),
          right: 'Leave as it is',
        },
      );
    maybe(wanted.filter(optin), 'ticked', 'Whether to tick is up to you.');
    maybe(
      wanted.filter((r) => hangs(r) && !optin(r)),
      'answered',
      'Answer it if it applies to you.',
    );
    // The page's own order; the boxes still empty are last of what to put right (the list under it has them too).
    const rank = (f) => (f.level === 'first' ? (f.kind === 'blank' ? 1 : 0) : 2);
    return out.sort((a, b) => rank(a) - rank(b));
  }

  /** “2 to 5”, “2, 4 and 5”: steps by their numbers. */
  function span(list) {
    const s = [...new Set(list)].sort((a, b) => a - b);
    const run = s.length > 2 && s[s.length - 1] - s[0] === s.length - 1;
    return run ? `${s[0]} to ${s[s.length - 1]}` : joined(s.map(String));
  }

  /**
   * What was looked at: { answers, steps: [first, last] | null, said ("Checked 34 answers on steps 2 to 5."), unseen (what
   * wasn't, each a sentence) }. Private answers aren't looked into, so they aren't counted.
   */
  function covered(view, { names = [], posting = '' } = {}) {
    const earlier = view.earlier || [];
    const looked = (rows) => (rows || []).filter((r) => filled(r) && !r.hidden).length;
    const here = looked(view.rows);
    const answers = here + earlier.reduce((n, s) => n + looked(s.rows), 0);
    const now = stepNo(view);
    const seen = [...earlier.map(stepNo), ...((view.rows || []).length ? [now] : [])].filter(Boolean);
    const missed = now ? Array.from({ length: now - 1 }, (_, i) => i + 1).filter((n) => !seen.includes(n)) : [];
    const numbered = now && seen.length && earlier.every(stepNo);
    const on = numbered
      ? `on step${new Set(seen).size > 1 ? 's' : ''} ${span(seen)}`
      : !here && earlier.length
        ? 'on the steps before this page'
        : `on this page${earlier.length ? ` and ${count(earlier.length, 'step')} before it` : ''}`;
    const unseen = [];
    if (!(view.rows || []).length && earlier.length) unseen.push('Read from the steps before this page.');
    if (missed.length)
      unseen.push(
        `Step${missed.length > 1 ? 's' : ''} ${span(missed)} ${missed.length > 1 ? 'weren’t' : 'wasn’t'} seen.`,
      );
    if (view.unread) unseen.push(`${view.unread > 1 ? 'Parts' : 'Part'} of this page couldn’t be read.`);
    if (view.more) unseen.push('This page has more boxes than JobToFill reads.');
    if (!whose(view, posting) && names.length)
      unseen.push('JobToFill doesn’t know whose application this is, so it didn’t look for other employers’ names.');
    return {
      answers,
      steps: numbered ? [Math.min(...seen), Math.max(...seen)] : null,
      said: answers ? `Checked ${count(answers, 'answer')} ${on}.` : '',
      unseen,
    };
  }

  /* ----------------------------------------------------------- background */

  const LOG = 200; // entries of the log whose employers are looked for
  const KEPT = 10e3; // ms the log and the letters are held: a panel that is watching asks every second
  const APPLIED = 1500; // and while this application's own entry isn't in it

  /**
   * `aiRun(tabId)`: the tab's last AI run, { run }. `trailOf(tabId)`: where the tab has been. `aboutHere(tab, profile)`:
   * the employer it is to and what was sent there before (lib/employer.js about()).
   */
  function create({ store, sheets, aiRun = async () => null, trailOf = async () => [], aboutHere = async () => ({}) }) {
    const { application, tracker } = JTF;
    let held = null;

    /** The employers you applied to, the letters written and your own words: what a look goes by, beside the page. */
    async function known(profile, appId) {
      // (A fill's own entry, which says whose application this is, may be in the log only since.)
      const wants = held && appId && !tracker.keeper(held.all, appId);
      if (held && held.id === profile.id && Date.now() - held.at < (wants ? APPLIED : KEPT)) return held;
      const [history, letters, kit, docs] = await Promise.all([
        store.getHistory(),
        store.getLetters(),
        store.getKit(profile.id),
        store.docInfo(profile.id),
      ]);
      const cv = kit.cv && kit.cv.text;
      held = {
        id: profile.id,
        at: Date.now(),
        all: history,
        log: history.filter((a) => !(a.old && a.old.into)).slice(0, LOG),
        letters: letters
          .filter((l) => l.profileId === profile.id)
          .map(({ pdf, cv: tailored, ...l }) => ({
            ...l,
            company: (l.posting && l.posting.company) || '',
            files: [pdf && pdf.name, tailored && tailored.name].filter(Boolean),
          })),
        mine: [cv, kit.cvTex, kit.notes].filter(Boolean).join('\n'),
        docs: Object.values(docs)
          .filter(Boolean)
          .map((d) => d.name),
      };
      return held;
    }

    /**
     * What is wrong with the application in a tab: { tabId, appId, company, final, shown, busy, findings, first, aside (how many you said are right), seen,
     * unseen, said }, or { error }. `shown`: 'last' at the step that sends (or a form of one page), 'step' on one before
     * it, where only what is wrong on its face is said, '' where there is nothing to look at yet.
     */
    async function look(tabId) {
      const view = await sheets.read(tabId);
      if (!view || view.error) return { error: (view && view.error) || 'The page gave no answer.' };
      const { profile } = await store.getActive();
      const [k, ai, job, trail, before] = await Promise.all([
        known(profile, view.appId),
        Promise.resolve(aiRun(tabId)).catch(() => null),
        store.getTabJob(tabId).catch(() => null),
        trailOf(tabId).catch(() => []),
        aboutHere({ id: tabId, url: view.url, title: view.title }, profile).catch(() => ({})),
      ]);
      const run = ai && ai.run;
      const entry = view.appId ? tracker.keeper(k.all, view.appId) : null;
      const page = {
        ...view,
        company: view.company || (entry && entry.company) || '',
        role: view.role || (entry && tracker.employerOf(entry).role) || '',
      };
      const names = [...k.log.map((a) => flat(a.company)), ...k.letters.map((l) => flat(l.company))].filter(Boolean);
      const mine = application.chooseLetter(k.letters, { url: view.url, tabId, trail, profileId: profile.id });
      // Every job you had to do with, and which of them is this one under any name (its entry, its letter, its number).
      const { id } = application.jobIdentity(view.url);
      const here = (x, url) => x === entry || x === mine || (!!id && application.jobIdentity(url).id === id);
      const roles = [
        ...k.log.map((a) => ({ company: flat(a.company), role: tracker.employerOf(a).role, own: here(a, a.url) })),
        ...k.letters.map((l) => ({
          company: flat(l.company),
          role: flat(l.posting && l.posting.title),
          own: here(l, l.posting && l.posting.url),
        })),
      ].filter((r) => r.company && r.role);
      const letters = k.letters.map((l) => ({ company: l.company, files: l.files, ready: l === mine }));
      // Something of yours, the AI's or a fill's is in: an untouched form is no application to look over.
      const begun = view.earlier.length > 0 || view.rows.some((r) => filled(r) && /^(rules|ai|you)$/.test(r.by));
      const on = begun && (view.application || (view.final && view.earlier.length > 0));
      const shown = !on ? '' : view.final ? 'last' : 'step';
      const posting = (job && job.job && [job.job.description, job.job.companyNotes].filter(Boolean).join(' ')) || '';
      const all = on
        ? findings(page, { profile, names, roles, letters, docs: k.docs, mine: k.mine, posting, run, ...before })
        : [];
      const fine = new Set(view.fine);
      const said = all.filter(
        (f) => !fine.has(f.id) && (shown === 'last' || (f.level === 'first' && f.kind !== 'blank')),
      );
      const seen = covered(page, { names, posting });
      return {
        tabId,
        appId: view.appId,
        company: whose(page, posting),
        final: view.final,
        shown,
        busy: view.busy || !!(run && run.status === 'running'),
        findings: said,
        first: said.filter((f) => f.level === 'first').length,
        aside: all.filter((f) => fine.has(f.id)).length,
        seen: { answers: seen.answers, steps: seen.steps },
        unseen: on ? seen.unseen : [],
        said: seen.said,
      };
    }

    /**
     * What to put right first, as one sentence for a toast, or ''. Not the boxes still empty: whoever shows it has said
     * those (checkAfter()'s “Left for you”).
     */
    async function line(tabId) {
      held = null; // the fill it follows has just written its own entry in the log
      const r = await look(tabId);
      const wrong = (r.findings || []).filter((f) => f.level === 'first' && f.kind !== 'blank');
      if (r.error || r.busy || !wrong.length) return '';
      const say = wrong[0].say.replace(/[.\s]+$/, '');
      const more = wrong.length - 1;
      const rest = more ? ` ${count(more, 'more thing')} ${more === 1 ? 'looks' : 'look'} wrong.` : '';
      return `Last look: ${say}.${rest} Open JobToFill beside the page to put ${more ? 'them' : 'it'} right.`;
    }

    return { look, line, handlers: { 'jtf:look': (msg) => look(msg.tabId) } };
  }

  JTF.lastlook = { create, findings, covered, whose };
  if (typeof module === 'object' && module.exports) module.exports = JTF.lastlook;
})(typeof globalThis !== 'undefined' ? globalThis : this);
