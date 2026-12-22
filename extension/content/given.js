/*
 * JobToFill — the answers a page says back, for the two copies of it that are made to be passed on: a bug report's
 * snapshot (content/snapshot.js) and a redacted page map (content/pagemap.js). What a box holds is easy to leave out;
 * the page also shows it as text: on a review ("Gender" over "Female", a table, "Disability: Yes", a card), in a message
 * ("QQ123456 is not a valid National Insurance number."), in a button's name ("Edit veteran status: I am a protected
 * veteran"), in a counter's mirror. read() finds those places, and each becomes a placeholder that says what was there
 * ("[ID number]", "[private answer]", "[value]"). The questions, the lists to choose from and the page's own prose stay:
 * they are what a bug is reproduced with. It only reads the page.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  if (JTF.given) return;
  const U = JTF.util;
  const dom = () => JTF.dom;

  // Never text: what runs or styles, drawings, and the lists to choose from.
  // prettier-ignore
  const NEVER = new Set([
    'script', 'style', 'noscript', 'svg', 'math', 'head', 'option', 'optgroup', 'datalist', 'object',
    'embed', 'iframe', 'frame', 'video', 'audio', 'canvas',
  ]);
  // What runs on in a line of text; anything else starts a line of its own.
  // prettier-ignore
  const INLINE = new Set([
    'a', 'abbr', 'b', 'bdi', 'bdo', 'big', 'cite', 'code', 'data', 'dfn', 'em', 'font', 'i', 'ins', 'kbd', 'mark', 'q', 's',
    'samp', 'slot', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'tt', 'u', 'var', 'wbr',
  ]);
  const BOX =
    'input, select, textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="combobox"], [role="listbox"], [role="radio"], [role="checkbox"], [role="switch"], [role="slider"], [role="spinbutton"], [aria-haspopup="listbox"]';
  // Boxes that hold what is typed; what a list, a button or a tick is worth is the page's own word for it.
  const TYPED =
    'input, textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="spinbutton"]';
  const BUTTONS = /^(submit|button|reset|image)$/;
  const CHOICES = /^(checkbox|radio)$/;
  const CELL =
    'dt, dd, th, td, [role="cell"], [role="gridcell"], [role="rowheader"], [role="columnheader"], [role="term"], [role="definition"]';
  const HEAD = 'th, [role="columnheader"], [role="rowheader"]';
  // An element that names what is beside it, by its tag or its class ("card__label", "question-title").
  const NAMES = /^(label|legend|h[1-6]|dt|th)$/;
  const NAMED = /(^|[\s_-])(label|question|title|key|term|heading|caption|name)s?([\s_-]|$)/i;
  const ERROR =
    '[role="alert"], [aria-live], [class*="error" i], [class*="invalid" i], [data-automation-id="errorMessage"]';

  // The employer's own voice, which no answer has: "Diversity" over "We welcome everyone".
  const PROSE = /\b(we|us|our|ours)\b/i;
  // …or what the page tells the person, after a question: "Applicants should also be aware that…", "You can change this".
  const TELLS = /\b(we|us|our|ours|applicants|candidates)\b|(^|[.!?]\s+)(you|your|this|these)\b/i;
  // A line that says how to answer, under a question: "Please choose one", "(optional)".
  const NOTE =
    /^(please|select|choose|enter|tick|pick|type|note|for example|e\.?g)\b|^this (question|information|field|helps|is)\b|^(optional|required)$|^\([^)]*\)$/i;
  // The head over an employer's own words, as often as over yours, when nothing (a colon, a question mark) says it asks.
  const TOPIC =
    /^(diversity|equality|inclusion|equal (opportunit\w*|employment)|health|wellbeing|legal|compliance|log ?in|sign ?in)( (and|&) \S+)*( (insurance|cover|care|plan|benefits?|statement|policy|monitoring))?$/i;
  // The person speaking, or a bare answer: a value, however like a question's words it is ("I am a protected veteran").
  const ANSWERS = /^(yes|no|none|n\/a)\b|\b(i|my|me|prefer|decline)\b/i;
  // What is pressed: a button, a pill, a choice in a menu a page draws itself.
  const PRESS =
    'button, [role="button"], [role="tab"], [role="option"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';
  // A review's own buttons, which stand beside an answer.
  const ACT = /^(edit|change|update|remove|delete|view|show|hide|more|back)( \S+){0,3}$/i;

  // City, country, school, degree and job titles stay, on a review too: they are what the form's lists are made of.
  const STAYS =
    /^(address\.(city|state|country)|location|edu\.(school|degree|field|level|qualification|country|location)|exp\.(title|country|location)|job\.(currentTitle|locations|departments))$/;
  // Whose details they are, when a list has several: an application's, not the job's.
  const YOURS =
    /^(name\.|email|phone|dob$|address\.(line|street|full|postal)|links\.|account\.username$|personal\.|nationality$)/;
  // What an advert also says beside its labels ("Salary: £45,000"): no sign that a list is your answers.
  const ADVERTS = /^(job\.(salary|startDate|employmentType)|exp\.company)$/;

  // A hidden box named after a detail of yours ("candidate[dob]"), as a form that sends each step along keeps them.
  const DETAIL = /(name|e-?mail|phone|mobile|dob|birth|nino|ssn|passport|address|post_?code|zip)\b/i;

  const REVIEW_LINES = 8; // lines one answer runs to under its question
  const TYPES = 1500; // labels the rules are asked about, on one page

  const alnum = (s) => /[\p{L}\p{N}]/u.test(s);
  const words = (s) => s.split(/\s+/).filter(Boolean).length;
  const tidy = (s) => s.replace(/\s+/g, ' ').trim();
  const typeOf = (el) => (el.localName === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '');

  /** A pattern that finds an answer in text, as whole words, however the page writes it. */
  const finder = (value) =>
    new RegExp(`(?<![\\p{L}\\p{N}])(?:${JTF.redact.givenPatterns(value).join('|')})(?![\\p{L}\\p{N}])`, 'giu');

  /** What stands in an answer's place: by the kind of question, else by what the rules take the question for. */
  function placeholder(privacy, type, question) {
    if (privacy === 'secret') return '[secret]';
    if (type === 'dob' || (privacy && /\b(birth|dob|geburtsdatum)\b/i.test(question || ''))) return '[date of birth]';
    if (privacy) {
      const kind = JTF.answers.category({ question: question || '', guess: type ? { type } : null });
      return kind === 'identity' ? '[ID number]' : '[private answer]';
    }
    const known = [
      [/^name\./, '[name]'],
      [/^email/, '[email]'],
      [/^phone/, '[phone]'],
      [/^address\./, '[address]'],
      [/^links\./, '[link]'],
      [/^account\.username$/, '[username]'],
    ].find(([re]) => re.test(type || ''));
    return known ? known[1] : '[value]';
  }

  /** The questions a page's lines ask: labels are shaped alike and come back often, so each is read once. */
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

    /** { question, asks (it ends "?"), colon, type, privacy } of a line shaped like a question or a label; else null. */
    return (line) => {
      const text = tidy(line)
        .replace(/\s*\((optional|required)\)$/i, '')
        .replace(/[\s*✱]+$/, '');
      if (known.has(text)) return known.get(text);
      const asks = /\?$/.test(text);
      const question = text.replace(/\s*[:：]$/, '');
      const label = asks
        ? question.length <= 400
        : words(question) <= 8 && !/[.!…;,]$|@|\d{4}/.test(question) && !PROSE.test(question);
      let out = null;
      if (label && /\p{L}/u.test(question)) {
        const type = typeFor(question);
        out = { question, asks, colon: question !== text, type, privacy: JTF.redact.privateAs({ type, question }) };
      }
      known.set(text, out);
      return out;
    };
  }

  /** Could these words be somebody's answer, rather than the page's own (a note on how to answer, the employer speaking)? */
  const answers = (words) => {
    const s = tidy(words).replace(/^[*✱\s]+/, '');
    return alnum(s) && !NOTE.test(s) && (!TELLS.test(s) || ANSWERS.test(s));
  };

  /**
   * Where the answer starts in a line that holds both ("Gender: Female", "Do you have a disability? Yes", "Gender –
   * Female"): { ask, from }, or null. `ask` reads the question.
   */
  function cut(text, ask) {
    const at = [];
    const last = text.lastIndexOf('?');
    if (last > 0) at.push([last + 1, last + 1]);
    const colon = /(?<=[\p{L}\p{N})*"”'’])\s*[:：](?!\/\/)/u.exec(text);
    if (colon) at.push([colon.index + colon[0].length, colon.index]);
    const dash = /\s[–—-]\s/.exec(text);
    if (dash) at.push([dash.index + dash[0].length, dash.index]);
    for (const [from, to] of at) {
      const rest = text.slice(from);
      if (!alnum(rest)) continue;
      const it = ask(text.slice(0, to));
      if (!it || !answers(rest)) continue;
      if (dash && to === dash.index && (!it.privacy || TOPIC.test(it.question))) continue;
      return { ask: it, from };
    }
    return null;
  }

  /** The page's lines of text in order, through shadow roots, with the boxes between them: see read(). */
  function linesOf(doc, { boxes, bound }) {
    const lines = [];
    const tables = [];
    let line = null;
    const end = () => (line = null);
    const isBox = (el) => boxes.has(el) || el.matches(BOX);

    function text(node, ctx) {
      if (!line) {
        if (!alnum(node.data)) return;
        lines.push((line = { parts: [], text: '', ...ctx }));
      }
      line.parts.push({ node, from: line.text.length });
      line.text += node.data;
    }

    function walk(nodes, ctx) {
      for (const n of nodes) {
        if (n.nodeType === 3) text(n, ctx);
        else if (n.nodeType === 1) element(n, ctx);
      }
    }

    function element(el, ctx) {
      const tag = el.localName;
      if (tag === 'br' || tag === 'hr') return end();
      if (NEVER.has(tag) || el.hasAttribute('data-jtf-ui')) return;
      if (tag === 'template') {
        // What a page keeps in one is in the copy too.
        end();
        walk(el.content ? el.content.childNodes : [], { el, cell: null, li: null, bound: null, press: false });
        return end();
      }
      if (isBox(el)) {
        end();
        const type = typeOf(el);
        if (!BUTTONS.test(type) && type !== 'hidden') lines.push({ box: el, ...ctx });
        return;
      }
      // A review's "Edit" in the answer's own line is no part of it.
      if (tag === 'a' && ACT.test(tidy(el.textContent))) return end();
      const inline = INLINE.has(tag);
      if (!inline) end();
      const within = { ...ctx };
      if (!inline) within.el = el;
      if (bound.has(el)) within.bound = el;
      if (el.matches(PRESS)) within.press = true;
      if (tag === 'li') within.li = el;
      if (el.matches(CELL)) within.cell = el;
      if (tag === 'table' || /^(table|grid)$/.test(el.getAttribute('role') || '')) tables.push(el);
      const shadow = dom().shadowOf(el);
      if (shadow) walk(shadow.childNodes, within);
      const assigned = tag === 'slot' && el.assignedNodes ? el.assignedNodes() : [];
      if (assigned.length) walk(assigned, within);
      // (A slotted node was read in its slot's place.)
      else walk(shadow ? Array.from(el.childNodes).filter((n) => !n.assignedSlot) : el.childNodes, within);
      if (!inline) end();
    }

    const top = doc.body || doc.documentElement;
    if (top) element(top, { el: top, cell: null, li: null, bound: null, press: false });
    return { lines: lines.filter((l) => l.box || !ACT.test(tidy(l.text))), tables };
  }

  /**
   * What each line of the page answers: [{ ask, group, values: [{ line, from }], look }], `group` the list or cards it is
   * in, `look` what its question looks like where only its place says it is one (a card's).
   */
  function pairsIn({ lines, tables }, ask, questionsOf) {
    const pairs = [];
    const taken = new Set(); // lines that are a private answer, so no question: "Yes" over "Shoplifting, in 2019"
    const add = (it, group, values, look = '') => {
      if (!it || !values.length) return;
      pairs.push({ ask: it, group, values, look });
      if (it.privacy) for (const v of values) taken.add(v.line);
    };
    const whole = (line) => ({ line, from: 0 });

    /** Does a line name what comes after it, by its tag, its class or its look beside another that does? */
    const names = (l, like) => {
      const by = l.parts[0].node.parentElement || l.el;
      const cls = (el) => el.getAttribute('class') || '';
      return (
        [l.el, by].some((el) => NAMES.test(el.localName) || NAMED.test(cls(el))) ||
        (!!like && l.el.localName === like.el.localName && !!cls(l.el) && cls(l.el) === cls(like.el))
      );
    };
    /** Is a line a question of its own, rather than an answer to the one before it? `sure`: only by how it is written. */
    const isLabel = (l, like, sure) => {
      const it = l.box || l.bound || l.press ? null : ask(l.text);
      if (!it || ANSWERS.test(tidy(l.text))) return false;
      return it.asks || it.colon || names(l, like) || (!sure && !!(it.privacy || it.type));
    };

    const goesOn = (words) => JTF.accounts.submits(words) || !!JTF.accounts.stepIntent(words);

    /** The lines that answer the question on line `i`: those after it that `within` holds, up to the next question or box. */
    function after(i, within) {
      const from = lines[i];
      const asked = U.normalize(ask(from.text).question);
      const out = [];
      for (let j = i + 1; j < lines.length && within(lines[j]); j++) {
        const l = lines[j];
        const before = out[out.length - 1];
        if (l.bound) break;
        // A box that asks this very question: what stands between them is its help, not its answer. One inside what
        // shows an answer is that widget's own (Ant's "+44" around its search box).
        if (l.box) {
          if (questionsOf(l.box).includes(asked) || (before && before.el.contains(l.box))) return [];
          break;
        }
        // A button after the answer is the page's ("Next"); one in its place shows it, and several are its choices.
        if (l.press && ((before && !before.press) || goesOn(l.text))) break;
        const next = lines[j + 1];
        const last = !next || !within(next) || isLabel(next, from) || next.box;
        if (isLabel(l, from, !out.length && last)) break;
        out.push(l);
        if (out.length > REVIEW_LINES) return [];
      }
      return out;
    }

    lines.forEach((l, i) => {
      if (l.box || l.bound || taken.has(l)) return;
      const both = cut(l.text, ask);
      if (both) return add(both.ask, l.cell || l.el.parentElement || l.el, [{ line: l, from: both.from }]);
      // "<b>Gender</b> Female", "Gender <b>Female</b>": the question or its answer set apart in the line, without a colon.
      const [first, ...more] = l.parts.filter((p) => alnum(p.node.data));
      const [one, two] = [first, more[0]].map((p) => p && p.node.parentElement);
      if (two && one !== two && !two.closest('a') && !/^\s*\p{Ll}/u.test(more[0].node.data)) {
        const it = ask(first.node.data);
        const rest = l.text.slice(more[0].from);
        if (it && it.privacy && !TOPIC.test(it.question) && answers(rest))
          return add(it, l.el.parentElement || l.el, [{ line: l, from: more[0].from }]);
      }
      if (l.cell && l.cell.matches('dt, [role="term"]')) {
        const list = l.cell.closest('dl, [role="list"]') || l.cell.parentElement;
        const within = (n) => !!n.cell && n.cell.matches('dd, [role="definition"]') && list.contains(n.cell);
        if (ask(l.text)) add(ask(l.text), list, after(i, within).map(whole));
        return;
      }
      const next = lines[i + 1];
      if (l.press || !next || next.cell !== l.cell || next.li !== l.li || !ask(l.text)) return;
      // What holds the two of them: a card, a row, a section.
      let box = l.el;
      for (let n = 0; box && n < 3 && !dom().containsAcross(box, next.box || next.el); n++) box = dom().parentOf(box);
      if (!box || !dom().containsAcross(box, next.box || next.el)) return;
      const within = (n) => n.cell === l.cell && n.li === l.li && dom().containsAcross(box, n.box || n.el);
      const values = after(i, within);
      const it = ask(l.text);
      if (!it.asks && !it.colon && TOPIC.test(it.question)) return;
      if (values.some((v) => TELLS.test(tidy(v.text)) && !ANSWERS.test(tidy(v.text)))) return;
      const look = `${l.el.localName}.${l.el.getAttribute('class') || ''}`;
      add(it, dom().parentOf(box) || box, values.filter((v) => answers(v.text)).map(whole), look);
    });

    // Tables: by a row's first cell, or by the heads of its columns.
    const cells = new Map();
    const asking = new Set();
    for (const l of lines) {
      if (!l.cell) continue;
      if (l.box) asking.add(l.cell);
      else if (!l.bound) cells.set(l.cell, [...(cells.get(l.cell) || []), l]);
    }
    const labelIn = (cell) => {
      const list = cells.get(cell) || [];
      return list.length === 1 && !asking.has(cell) ? ask(list[0].text) : null;
    };
    const valuesIn = (cell) => (asking.has(cell) ? [] : (cells.get(cell) || []).map(whole));
    for (const table of tables) {
      const rows = Array.from(table.querySelectorAll('tr, [role="row"]')).map((r) => Array.from(r.children));
      const heads = rows[0] && rows[0].length > 1 && rows[0].every((c) => c.matches(HEAD)) ? rows[0] : null;
      // Heads that name no detail ("Question", "Your answer") leave it to each row's first cell to ask.
      const known = (it) => !!it && (!!it.type || !!it.privacy);
      const named = !!heads && heads.some((c) => known(labelIn(c)));
      const byRow = (row) => {
        const it = named ? null : labelIn(row[0]);
        return !!it && (it.asks || it.colon || known(it));
      };
      for (const row of heads ? rows.slice(1) : rows) {
        if (heads && row.length === heads.length && !byRow(row))
          row.forEach((c, n) => !c.matches(HEAD) && add(labelIn(heads[n]), table, valuesIn(c)));
        else if (row.length === 2 || (row.length > 2 && (heads || row[0].matches(HEAD))))
          add(labelIn(row[0]), table, row.slice(1).flatMap(valuesIn));
      }
    }
    return pairs;
  }

  /** The pairs whose answer goes: every private one, and on a review everything given but what stays. */
  function answersIn(pairs) {
    const groups = new Map();
    for (const p of pairs) groups.set(p.group, [...(groups.get(p.group) || []), p]);
    const kinds = (list, test) => new Set(list.filter(test).map((p) => p.ask.type || p.ask.question)).size;
    const mine = (p) => !!p.ask.privacy || YOURS.test(p.ask.type);
    const review = new Set();
    for (const [group, list] of groups)
      if (list.some((p) => p.ask.privacy) || kinds(list, mine) >= 2) review.add(group);
    // Once the page shows several of your details, its other lists of what was given count too ("Work experience"), but
    // not the job's own ("Salary: £45,000").
    if (kinds(pairs, mine) >= 3)
      for (const [group, list] of groups)
        if (list.some(({ ask }) => ask.asks || (ask.type && !ADVERTS.test(ask.type) && !STAYS.test(ask.type))))
          review.add(group);
    // In cards, only what looks like the questions among them: not the posting's title over its team.
    const looks = new Set(pairs.filter(mine).map((p) => p.look));
    const asks = (p) => !p.look || p.ask.asks || p.ask.colon || !!p.ask.type || looks.has(p.look);
    return pairs.filter((p) => p.ask.privacy || (review.has(p.group) && !STAYS.test(p.ask.type) && asks(p)));
  }

  /**
   * Is an answer so much its own that it can be looked for in the whole page: a number, a name, an address, several words.
   * One plain word isn't ("Female", "Python"): taken out of "Female founders’ network", it would say what the answer was.
   */
  function distinct(text, type, privacy) {
    const digits = (text.match(/\d/g) || []).length;
    if (digits >= 5 || text.includes('@')) return true;
    if (/^(name\.|exp\.company|personal\.organization|account\.)/.test(type) && text.length >= 3) return true;
    if (privacy === 'secret' && text.length >= 4) return true;
    return words(text) >= 3 ? text.length >= 12 : text.length >= 16;
  }

  /**
   * What of this page would say who filled it in. `scan`: { fields, results, others, otherResults } as dom.collect() and
   * matcher.plan() give them, others being the choices that are no field; `profile`, `files` for the redactor. Returns
   *   text     text node -> what it says instead
   *   inside   element -> 'private' | 'value': what it and all in it say is an answer
   *   textIn(el, s) the words `s` of an element, the answers in it replaced
   *   near     element -> the answers its attributes may repeat: [{ re, label, short }]
   *   say(s)   any text of the page's as it may be passed on
   *   shows(s) say() for what a control is called, and `redact`: the redactor behind both
   */
  function read(doc, scan) {
    const { fields = [], results = [], others = [], otherResults = [], profile, files } = scan;
    const known = [...fields.map((f, i) => [f, results[i]]), ...others.map((f, i) => [f, otherResults[i]])];
    const secrecy = privacyOf(scan);
    const privacy = [...secrecy.fields, ...secrecy.others];
    const boxes = new Map(); // element -> { field, type, privacy }
    known.forEach(([field, r], i) => {
      for (const m of [field.el, ...(field.members || [])])
        if (!boxes.has(m)) boxes.set(m, { field, type: (r && r.type) || '', privacy: privacy[i] });
    });
    const all = dom().queryAllDeep(doc, BOX);
    const bound = new Set(); // what names or describes a box
    const saysOf = new Map(); // box -> what describes it
    const labels = new Map(); // id -> the labels for it
    for (const l of dom().queryAllDeep(doc, 'label[for]')) labels.set(l.htmlFor, [...(labels.get(l.htmlFor) || []), l]);
    for (const el of new Set([...boxes.keys(), ...all])) {
      const by = (attr) =>
        (el.getAttribute(attr) || '')
          .split(/\s+/)
          .filter(Boolean)
          .map((id) => el.getRootNode().getElementById && el.getRootNode().getElementById(id))
          .filter((n) => n && !n.contains(el));
      const said = [...by('aria-describedby'), ...by('aria-errormessage')];
      saysOf.set(el, said);
      for (const n of [...(labels.get(el.id) || []), ...by('aria-labelledby'), ...said]) bound.add(n);
      if (el.closest('label')) bound.add(el.closest('label'));
    }

    const ask = reader();
    const page = linesOf(doc, { boxes, bound });
    const { lines } = page;
    const questionsOf = (el) => {
      const s = (boxes.get(el) && boxes.get(el).field.desc.signals) || {};
      return [s.question, s.label, s.aria, s.group, s.section, s.nearby, s.title]
        .filter(Boolean)
        .map((t) => U.normalize(U.cleanLabel(t)));
    };

    const text = new Map();
    const inside = new Map();
    const near = new Map();
    const given = [];

    /** Put `label` in the place of a line's answer, from `from` on; what stands before it stays. */
    function replace({ line, from }, label, how) {
      let first = true;
      for (const { node, from: at } of line.parts) {
        const start = Math.max(0, from - at);
        if (start >= node.data.length || !alnum(node.data.slice(start))) continue;
        const raw = node.data.slice(start);
        const [lead, tail] = [raw.match(/^\s*/)[0], raw.match(/\s*$/)[0]];
        text.set(node, node.data.slice(0, start) + lead + (first ? label : '') + tail);
        first = false;
        // The outermost element that holds the answer and nothing of the question.
        let el = from ? null : line.el;
        for (let a = node.parentElement; a && a !== line.el && !start; a = a.parentElement) {
          const next = line.parts.find((p) => a.contains(p.node));
          if (next.from < from) break;
          el = a;
        }
        if (el) inside.set(el, how);
      }
    }

    for (const p of answersIn(pairsIn(page, ask, questionsOf))) {
      const { type, privacy: kind, question } = p.ask;
      const label = placeholder(kind, type, question);
      // Several things to press under a question are its choices, in a widget no scan knows: they stay, unmarked.
      if (p.values.length > 1 && p.values.every((v) => (kind ? pressed(v.line) : v.line.press))) {
        if (kind) for (const v of p.values) inside.set(v.line.el, 'choice');
        continue;
      }
      for (const v of p.values) {
        const said = tidy(v.line.text.slice(v.from));
        given.push({ text: said, label, type, privacy: kind });
        replace(v, kind ? label : JTF.redact.noFiles(said) === '[file]' ? '[file]' : label, kind ? 'private' : 'value');
      }
    }

    // What each box holds, wherever the page says it back beside the box.
    const keep = [];
    const at = new Map();
    lines.forEach((l, i) => l.box && at.set(l.box, i));
    const done = new Set();
    for (const el of new Set([...all, ...boxes.keys()])) {
      const { field, type = '', privacy: kind = '' } = boxes.get(el) || {};
      if (done.has(field || el)) continue;
      done.add(field || el);
      const held = holds(el, field, kind);
      if (field) {
        const s = field.desc.signals || {};
        keep.push(...[s.question, s.label, s.aria, s.group].filter(Boolean).map((t) => JTF.snapshot.asked(field, t)));
        keep.push(...(field.desc.options || []).map((o) => o.text));
      }
      if (!held) continue;
      const label = placeholder(kind, type, field ? JTF.matcher.questionText(field.desc) : '');
      if (kind || !STAYS.test(type)) given.push({ text: held, label, type, privacy: kind });
      const found = { re: finder(held), label, short: held.length < 4 };
      const members = field ? field.members || [el] : [el];
      const box = around(el, members, boxes);
      near.set(box, [...(near.get(box) || []), found]);
      const i = at.has(el) ? at.get(el) : at.get(members[0]);
      const beside =
        i == null ? [] : lines.slice(Math.max(0, i - 6), i + 7).filter((l) => !l.box && box.contains(l.el));
      const described = new Set(members.flatMap((m) => saysOf.get(m) || []));
      const wrong = members.some((m) => m.getAttribute('aria-invalid') === 'true');
      const about = described.size ? lines.filter((l) => l.bound && described.has(l.bound)) : [];
      for (const l of new Set([...beside, ...about])) {
        if (NAMES.test(l.bound ? l.bound.localName : l.el.localName)) continue;
        // A short answer ("97") only where the page complains of it: elsewhere it is as likely part of what it says.
        if (
          found.short &&
          !(described.has(l.bound) && wrong) &&
          !l.el.closest(ERROR) &&
          !(l.bound && l.bound.closest(ERROR))
        )
          continue;
        for (const { node } of l.parts) {
          const now = text.has(node) ? text.get(node) : node.data;
          const then = now.replace(found.re, label);
          if (then !== now) text.set(node, then);
        }
      }
    }

    const said = new Map();
    for (const g of given) if (alnum(g.text) && distinct(g.text, g.type, g.privacy)) said.set(U.normalize(g.text), g);
    const redact = JTF.redact.redactor(profile, { files, keep, given: [...said.values()].slice(0, 300) });
    const say = (s) => JTF.redact.noFiles(redact.text(JTF.redact.noAddresses(s)));
    /** …for a name or a line on its own, which may hold its question and the answer both. */
    const shows = (s) => {
      const both = s ? cut(s, ask) : null;
      if (!both || !both.ask.privacy) return say(s);
      const { type, privacy: kind, question } = both.ask;
      return say(`${s.slice(0, both.from).trimEnd()} ${placeholder(kind, type, question)}`);
    };
    // The elements with an answer somewhere in them.
    const holding = new Set();
    for (const node of text.keys())
      for (let a = node.parentElement; a && !holding.has(a); a = a.parentElement) holding.add(a);
    const names = new Map();
    known.forEach(([field, r], i) => {
      if (privacy[i])
        names.set(field, placeholder(privacy[i], (r && r.type) || '', JTF.matcher.questionText(field.desc)));
    });
    /** The text of an element, as the page has it, with the answers in it replaced. */
    const textIn = (el, words) => {
      if (!holding.has(el)) return words;
      let out = words;
      for (const [node, to] of text) if (el.contains(node)) out = out.replace(tidy(node.data), () => tidy(to));
      return out;
    };
    return {
      text,
      textIn,
      inside,
      near,
      say,
      shows,
      redact,
      privacy: secrecy,
      labelOf: (field) => names.get(field) || '',
    };
  }

  /** Whose answers are private, of a scan's fields and of its other choices: { fields, others }, see redact.privateAs(). */
  function privacyOf({ fields = [], results = [], others = [], otherResults = [] }) {
    const of = (list, known) =>
      JTF.redact.privateFields(
        list.map((f) => f.desc),
        known,
      );
    return { fields: of(fields, results), others: of(others, otherResults) };
  }

  /** Is a line something to press (a pill, a tile), rather than an answer the page shows? */
  function pressed(line) {
    const el = line.parts[0].node.parentElement || line.el;
    if (line.press || el.closest('[tabindex]:not([tabindex="-1"]), [onclick]')) return true;
    const view = el.ownerDocument.defaultView;
    return !!(view && view.getComputedStyle) && (view.getComputedStyle(el) || {}).cursor === 'pointer';
  }

  /** What a box holds, as the page could say it back: what is typed in it, or the answer picked to a private question. */
  function holds(el, field, privacy) {
    const type = typeOf(el);
    try {
      if (field && (privacy || !/^(select|radio|checkbox|checkboxes|combo|combobox)$/.test(field.kind))) {
        const shown = tidy(String(JTF.fill.currentValue(field) || ''));
        if (shown) return alnum(shown) ? shown : '';
      }
    } catch (err) {
      /* a widget that went away */
    }
    // (One the page picked itself, on a step sent back, is no value of the fill's: it is your answer all the same.)
    if (el.localName === 'select' && privacy)
      return tidy(Array.from(el.options).find((o) => o.selected && o.value !== '')?.text || '');
    if (!el.matches(TYPED) || CHOICES.test(type) || BUTTONS.test(type) || type === 'file') return '';
    const own = 'value' in el ? el.value : el.isContentEditable ? el.textContent : '';
    const value = tidy(String(own || ''));
    // What a page keeps for itself is mostly tokens and names of things: only what is called after one of your details.
    if (type === 'hidden' && !DETAIL.test(`${el.name} ${el.id}`)) return '';
    // (A widget's own search box holds its prompt: "Select Some Options".)
    if (JTF.matcher.isPlaceholder(U.normalize(value))) return '';
    return alnum(value) && value.length < 4000 ? value : '';
  }

  /** The element around one question's boxes, with its label and messages: up to where other boxes start. */
  function around(el, members, boxes) {
    const own = new Set([el, ...members]);
    let box = el;
    for (let n = 0; n < 4; n++) {
      const a = dom().parentOf(box);
      if (!a || /^(body|html|form|main|table|tr)$/.test(a.localName)) break;
      const more = Array.from(a.querySelectorAll('input:not([type="hidden"]), select, textarea, [role]'));
      if (more.some((m) => !own.has(m) && !own.has(m.closest('[role]')) && (boxes.has(m) || m.matches(BOX)))) break;
      box = a;
    }
    return box;
  }

  JTF.given = { read, privacyOf, placeholder };
  if (typeof module === 'object' && module.exports) module.exports = JTF.given;
})(typeof globalThis !== 'undefined' ? globalThis : this);
