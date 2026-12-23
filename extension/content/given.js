/*
 * JobToFill — the answers a page says back, for the two copies of it that are made to be passed on: a bug report's
 * snapshot (content/snapshot.js) and a redacted page map (content/pagemap.js). What a box holds is easy to leave out;
 * the page also shows it as text: on a review (content/review.js finds those), in a message ("QQ123456 is not a valid
 * National Insurance number."), in a button's name ("Edit veteran status: I am a protected veteran"), in a counter's
 * mirror, in a draft's card. read() finds those places, and each becomes a placeholder that says what was there ("[ID
 * number]", "[private answer]", "[value]"). The questions, the lists to choose from and the page's own prose stay: they
 * are what a bug is reproduced with. It only reads the page.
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
  // (A list with only a name shows what was picked: Workday's "items selected". It is a box when it can be opened.)
  const SHOWN_LIST = '[role="listbox"]:not([tabindex="0"])';
  // Boxes that hold what is typed; what a list, a button or a tick is worth is the page's own word for it.
  const TYPED =
    'input, textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="spinbutton"]';
  const BUTTONS = /^(submit|button|reset|image)$/;
  const CHOICES = /^(checkbox|radio)$/;
  const PICKED = /^(select|radio|checkbox|checkboxes|combo|combobox)$/;
  const CELL =
    'dt, dd, th, td, [role="cell"], [role="gridcell"], [role="rowheader"], [role="columnheader"], [role="term"], [role="definition"]';
  const NAMES = /^(label|legend|h[1-6]|dt|th)$/;
  const ERROR =
    '[role="alert"], [aria-live], [class*="error" i], [class*="invalid" i], [data-automation-id="errorMessage"]';
  // What is pressed: a button, a pill, a choice in a menu a page draws itself.
  const PRESS =
    'button, [role="button"], [role="tab"], [role="option"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';
  // Around the page, not in it: its menus, the list of its steps, its footer, a cookie banner.
  const ASIDE =
    'nav, footer, [role="navigation"], [role="tablist"], [role="contentinfo"], [role="banner"], [role="progressbar"], [role="menubar"], [data-automation-id="progressBar"], [id*="cookie" i], [class*="cookie" i], [id^="onetrust"]';
  const NOW = /(^|[\s_-])(active|current|now)([\s_-]|$)/i;

  // A hidden box named after a detail of yours ("candidate[dob]"), as a form that sends each step along keeps them…
  const DETAIL =
    /\b(e ?mails?|phone|mobile|dob|birth\w*|nino|ssn|passport|address|post ?code|zip|surname|forename|username)\b|\b(first|last|full|given|family|middle|preferred|maiden|applicant|candidate|user|your|legal|display)( \w+)? name\b|^name$/;
  // …and never one of the job's ("job_name", "companyName").
  const THEIRS =
    /\b(job|company|employer|firm|form|field|file|org\w*|position|posting|vacancy|role|brand|site|page|event|school|university|product|tenant|client|template|hiring|recruiter|manager|support|from|sender|host)\b/;

  const LINES = 4000; // lines of one page that are read
  const alnum = (s) => /[\p{L}\p{N}]/u.test(s);
  const words = (s) => s.split(/\s+/).filter(Boolean).length;
  const tidy = (s) => s.replace(/\s+/g, ' ').trim();
  const typeOf = (el) => (el.localName === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '');
  const quotedRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

  /** What takes an answer out of text, as whole words, however the page writes it: text => text, `label` in its place. */
  function remover(value, type, label) {
    let re = null;
    return (s) => {
      if (!JTF.redact.maySay(s, value)) return s;
      re = re || new RegExp(`(?<![\\p{L}\\p{N}])(?:${JTF.redact.givenPatterns(value, type).join('|')})(?![\\p{L}\\p{N}])`, 'giu'); // prettier-ignore
      return s.replace(re, label);
    };
  }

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

  /** Is an element the page's list of its steps, by its class: a few short names, not a step's own content? */
  function isSteps(el) {
    const cls = el.getAttribute('class') || '';
    if (!cls || !JTF.review.STEPS.test(cls) || el.children.length < 2) return false;
    const text = el.textContent || '';
    return (
      text.length < 800 &&
      Array.from(el.children).every((c) => (c.textContent || '').trim().length <= 70) &&
      !el.querySelector('input:not([type="hidden"]), select, textarea')
    );
  }

  /** The page's lines of text in order, through shadow roots, with the boxes between them: see read(). */
  function linesOf(doc, { boxes, bound }) {
    const lines = [];
    const tables = [];
    let line = null;
    const end = () => (line = null);
    const isBox = (el) => boxes.has(el) || (el.matches(BOX) && !el.matches(SHOWN_LIST));

    function text(node, ctx) {
      if (!line) {
        if (!alnum(node.data) || lines.length > LINES) return;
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
        walk(el.content ? el.content.childNodes : [], { ...ctx, el, cell: null, li: null, bound: null, press: null });
        return end();
      }
      if (isBox(el)) {
        end();
        const type = typeOf(el);
        if (!BUTTONS.test(type) && type !== 'hidden') lines.push({ box: el, ...ctx });
        return;
      }
      // A review's "Edit" in the answer's own line is no part of it.
      if (tag === 'a' && JTF.review.ACT.test(tidy(el.textContent))) end();
      const inline = INLINE.has(tag);
      if (!inline) end();
      const within = { ...ctx };
      if (!inline) within.el = el;
      if (bound.has(el)) within.bound = el;
      if (el.matches(PRESS)) within.press = el;
      if (tag === 'li') within.li = el;
      if (el.matches(CELL)) within.cell = el;
      if (el.matches(ASIDE) || isSteps(el) || (tag === 'header' && !el.closest('main, article, section, form')))
        within.aside = el;
      if (el.hasAttribute('aria-current') || (within.aside && NOW.test(el.getAttribute('class') || '')) || el.getAttribute('data-automation-id') === 'progressBarActiveStep') within.current = true; // prettier-ignore
      if (tag === 'table' || /^(table|grid)$/.test(el.getAttribute('role') || '')) tables.push(el);
      const shadow = dom().shadowOf(el);
      if (shadow) walk(shadow.childNodes, within);
      const assigned = tag === 'slot' && el.assignedNodes ? el.assignedNodes() : [];
      if (assigned.length) walk(assigned, within);
      // (A slotted node was read in its slot's place.)
      else walk(shadow ? Array.from(el.childNodes).filter((n) => !n.assignedSlot) : el.childNodes, within);
      if (!inline || (tag === 'a' && JTF.review.ACT.test(tidy(el.textContent)))) end();
    }

    const top = doc.body || doc.documentElement;
    if (top) element(top, { el: top, cell: null, li: null, bound: null, press: null, aside: null, current: false });
    return { lines, tables };
  }

  /**
   * Is an answer so much its own that it can be looked for in the whole page: a number, a name, an address, several words.
   * One plain word isn't ("Female", "Python"): taken out of "Female founders’ network", it would say what the answer was.
   */
  function distinct(text, type, privacy) {
    const digits = (text.match(/\d/g) || []).length;
    if (digits >= 5 || text.includes('@')) return true;
    if (/^(name\.|exp\.company|personal\.organization|account\.)/.test(type) && text.length >= 3) return true;
    if (/postal/.test(type) && digits && text.length >= 4) return true;
    if (privacy === 'secret' && text.length >= 4) return true;
    return words(text) >= 3 ? text.length >= 12 : text.length >= 16;
  }

  const KIND_OF = {
    '[first name]': 'name.first',
    '[last name]': 'name.last',
    '[middle name]': 'name.middle',
    '[preferred name]': 'name.preferred',
    '[display name]': 'name.display',
    '[email]': 'email',
    '[phone]': 'phone',
    '[date of birth]': 'dob',
    '[address]': 'address.line1',
    '[postcode]': 'address.postal',
    '[username]': 'account.username',
    '[ID number]': 'id',
  };

  /**
   * mine(text, line): which of your details a line is, however the page asks for it (in Finnish, or with a heading no rule
   * knows): one of the profile's, or shaped like somebody's email, phone, date of birth or ID number; else ''.
   */
  function detailsOf(doc, profile, files) {
    const person = JTF.redact.redactor(profile, { files }).text;
    const host = ((doc.defaultView && doc.defaultView.location && doc.defaultView.location.hostname) || '').split('.').slice(-2).join('.'); // prettier-ignore
    const size = (s) => (s.match(/[\p{L}\p{N}]/gu) || []).length;
    const now = new Date().getFullYear();
    return (text, line) => {
      if (text.length > 200) return '';
      const hits = person.find(text).filter((h) => KIND_OF[h.label]);
      if (hits.length && hits.reduce((n, h) => n + size(text.slice(h.from, h.to)), 0) >= 0.6 * size(text))
        return KIND_OF[hits[0].label];
      if (line.el.closest('a[href^="mailto:"], a[href^="tel:"]') || (line.parts[0].node.parentElement || line.el).closest('a')) return ''; // prettier-ignore
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return host && text.endsWith(host) ? '' : 'email';
      if (JTF.redact.noIds(text) === '[ID number]') return 'id';
      const [day] = JTF.redact.daysIn(text);
      if (day) return day.year > now - 80 && day.year < now - 14 ? 'dob' : '';
      if (/^\+?[\d\s().-]{9,20}$/.test(text) && /^(\+|0|\(0)/.test(text) && size(text) >= 9) return 'phone';
      return '';
    };
  }

  /** The runs of words in a line that also stand in something typed: a draft's card, a preview, one cut short. */
  function echoes(text, grams) {
    const list = [...text.matchAll(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)];
    if (list.length < GRAM) return [];
    const said = list.map((m) => m[0].toLowerCase());
    const out = [];
    for (let i = 0; i + GRAM <= said.length; i++) {
      const g = grams.get(said.slice(i, i + GRAM).join(' '));
      if (!g) continue;
      const [from, to] = [list[i].index, list[i + GRAM - 1].index + list[i + GRAM - 1][0].length];
      const last = out[out.length - 1];
      if (last && from <= last.to + 1) last.to = to;
      else out.push({ from, to, label: g.label });
    }
    // Up to the end of what was cut off: "…and narcol…".
    for (const x of out) {
      const rest = text.slice(x.to).match(/^\s*[\p{L}\p{N}'’-]*(?:…|\.\.\.)/u);
      if (rest) x.to += rest[0].length;
      const lead = text.slice(0, x.from).match(/(?:^|[.!?]\s+)(?:[\p{L}\p{N}'’-]+\s+){0,2}$/u);
      if (lead && lead[0].trim()) x.from -= lead[0].replace(/^[.!?]\s+/, '').length;
    }
    return out;
  }
  const GRAM = 4;

  /**
   * What of this page would say who filled it in. `scan`: { fields, results, others, otherResults } as dom.collect() and
   * matcher.plan() give them, others being the choices that are no field; `profile`, `files` for the redactor. Returns
   *   text     text node -> what it says instead
   *   inside   element -> 'private' | 'value': what it and all in it say is an answer; 'choice': one of a drawn list's
   *   textIn(el, s) the words `s` of an element, the answers in it replaced
   *   near     element -> the answers its attributes may repeat: [{ re, label, short }]
   *   say(s)   any text of the page's as it may be passed on
   *   shows(s) say() for what a control is called, and `redact`: the redactor behind both
   *   says(s)  shows() for an attribute, which no answer found on the page stays in, however short
   *   complaint(s) a message about a box without what it quotes, now or from before; isBox(el) is it a field's own box?
   *   whole    the page is a review: somebody's answers from top to bottom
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
      // (A hidden box beside the answer it sends: its label is the answer's.)
      if (typeOf(el) === 'hidden' || (el.matches(SHOWN_LIST) && !boxes.has(el))) continue;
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

    const ask = JTF.review.reader();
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
    const nodeText = (node) => (text.has(node) ? text.get(node) : node.data);

    /** Put `label` in the place of what a line says from `from` to `to`; what stands around it stays. */
    function replace(line, from, to, label, how) {
      let first = true;
      for (const { node, from: at } of line.parts) {
        const [start, stop] = [Math.max(0, from - at), Math.min(node.data.length, to - at)];
        if (start >= stop || !alnum(node.data.slice(start, stop))) continue;
        const raw = node.data.slice(start, stop);
        const [lead, tail] = [raw.match(/^\s*/)[0], raw.match(/\s*$/)[0]];
        // (A line with more than one answer is written from its end.)
        const now = nodeText(node);
        text.set(node, now.slice(0, start) + lead + (first ? label : '') + tail + now.slice(stop));
        first = false;
        if (!how) continue;
        // The outermost element that holds the answer and nothing of the question.
        const whole = !from && to >= line.text.length;
        let el = whole ? line.el : null;
        const only = whole && tidy(line.el.textContent).length <= tidy(line.text).length; // "<dd class="no"><b>No</b></dd>"
        for (let a = node.parentElement; a && a !== line.el && !start && !only; a = a.parentElement) {
          const others = line.parts.some((p) => a.contains(p.node) && (p.from < from || p.from >= to) && alnum(p.node.data)); // prettier-ignore
          if (others) break;
          el = a;
        }
        if (el) inside.set(el, how);
      }
    }

    /* What a review shows. */

    const asking = fields.length
      ? fields.filter((f) => !/^(checkbox|file)$/.test(f.kind)).length
      : all.filter((el) => el.matches('input, select, textarea') && !/^(hidden|checkbox|radio|submit|button|reset|image)$/.test(typeOf(el))).length; // prettier-ignore
    const mine = detailsOf(doc, profile, files);
    const holders = new Set(); // what holds a box and its own words
    let last = null; // the line of words before a box; the first one after it is the next in `after`
    const after = lines.map(() => null);
    for (let i = lines.length - 2; i >= 0; i--) after[i] = lines[i + 1].box ? after[i + 1] : lines[i + 1];
    lines.forEach((l, i) => {
      if (!l.box) return void (last = l);
      const beside = [last, after[i]].filter(Boolean);
      let el = l.box;
      while (el && !beside.some((x) => dom().containsAcross(el, x.el))) el = dom().parentOf(el);
      if (el && !/^(body|main|form|section|article)$/.test(el.localName)) holders.add(el);
    });
    const nearBox = (l) => {
      for (let el = l.el; el; el = dom().parentOf(el)) if (holders.has(el)) return true;
      return false;
    };
    const knows = (el) => !!boxes.get(el) && !!boxes.get(el).type && !boxes.get(el).privacy;
    const review = JTF.review.answersOn(
      { doc, ...page },
      { ask, asks: asking, near: nearBox, mine, questionsOf, known: knows },
    );
    const shownHere = []; // answers a page shows, however short: for its attributes
    // (From a line's end, so what is written first moves nothing that is still to be.)
    for (const a of [...review.answers].sort((x, y) => (x.line === y.line ? y.from - x.from : 0))) {
      const { type, privacy: kind, question } = a.ask;
      if (a.choice) {
        // Several things to pick from under a question, in a widget no scan knows: they stay, unmarked.
        for (const p of a.line.parts) if (p.from >= a.from) inside.set(p.node.parentElement || a.line.el, 'choice');
        if (!a.from) inside.set(a.line.el, 'choice');
        continue;
      }
      const label = placeholder(kind, type, question);
      const said = tidy(a.line.text.slice(a.from, a.to));
      if (!alnum(said)) continue;
      given.push({ text: said, label, type, privacy: kind });
      shownHere.push({ text: said, label, kind });
      const file = !kind && JTF.redact.noFiles(said) !== said;
      replace(a.line, a.from, a.to, file ? JTF.redact.noFiles(said).replace(/[^[\]]*(\[file\]).*/, '$1') : label, kind ? 'private' : 'value'); // prettier-ignore
    }

    /* What each box holds, wherever the page says it back beside the box. */

    const keep = [];
    const at = new Map();
    lines.forEach((l, i) => l.box && at.set(l.box, i));
    const done = new Set();
    const grams = new Map(); // four words in a row of something typed -> { label }
    const titles = lines.filter((l) => !l.box && /^h[1-3]$/.test(l.el.localName)).map((l) => U.normalize(l.text));
    titles.push(U.normalize(doc.title || ''));
    const held = [];
    for (const el of new Set([...all, ...boxes.keys()])) {
      const { field, type = '', privacy: kind = '' } = boxes.get(el) || {};
      if (done.has(field || el)) continue;
      done.add(field || el);
      if (field) {
        const s = field.desc.signals || {};
        keep.push(...[s.question, s.label, s.aria, s.group].filter(Boolean).map((t) => JTF.snapshot.asked(field, t)));
        keep.push(...(field.desc.options || []).map((o) => o.text));
      }
      const value = holds(el, field, kind);
      if (!value) continue;
      const question = field ? JTF.matcher.questionText(field.desc) : '';
      const mineAlone = kind || JTF.review.YOURS.test(type) || typeOf(el) === 'hidden';
      // (A box that starts with the job's title says no more than the page does.)
      const theirs = !mineAlone && titles.some((t) => ` ${t} `.includes(` ${U.normalize(value)} `));
      if (!theirs) held.push({ el, field, type, kind, value, label: placeholder(kind, type, question), question });
    }
    for (const day of datesInParts(fields, results))
      held.push({ ...day, kind: 'private', label: '[date of birth]', question: '' });

    for (const { el, field, type, kind, value, label, question } of held) {
      if (kind || !JTF.review.STAYS.test(type)) given.push({ text: value, label, type, privacy: kind });
      if (words(value) >= 5) {
        const said = [...value.toLowerCase().matchAll(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)].map((m) => m[0]);
        for (let i = 0; i + GRAM <= said.length && grams.size < 20000; i++)
          grams.set(said.slice(i, i + GRAM).join(' '), { label });
      }
      const picks = field && PICKED.test(field.kind) ? [value, ...value.split(', ')] : [value];
      const found = { out: remover(value, type, label), label, short: value.length < 4, picks, kind };
      const members = field ? field.members || [el] : [el];
      const box = around(el, members, boxes);
      near.set(box, [...(near.get(box) || []), found]);
      const options = new Set(((field && field.desc.options) || []).map((o) => U.normalize(o.text)));
      const i = at.has(el) ? at.get(el) : at.get(members[0]);
      const beside =
        i == null ? [] : lines.slice(Math.max(0, i - 6), i + 7).filter((l) => !l.box && box.contains(l.el));
      const described = new Set(members.flatMap((m) => saysOf.get(m) || []));
      const wrong = members.some((m) => m.getAttribute('aria-invalid') === 'true');
      const about = described.size ? lines.filter((l) => l.bound && described.has(l.bound)) : [];
      const asks = `${question} | ${((field && field.desc.options) || []).map((o) => o.text).join(' | ')}`;
      for (const l of new Set([...beside, ...about])) {
        if (NAMES.test(l.bound ? l.bound.localName : l.el.localName) || options.has(U.normalize(l.text))) continue;
        const complains = (described.has(l.bound) && wrong) || !!l.el.closest(ERROR) || !!(l.bound && l.bound.closest(ERROR)); // prettier-ignore
        // A short answer ("97") only where the page complains of it: elsewhere it is as likely part of what it says.
        if (found.short && !complains) continue;
        for (const { node } of l.parts) {
          const now = nodeText(node);
          const then = kind ? JTF.redact.withoutAnswers(now, picks, label, asks) : found.out(now);
          if (then !== now) text.set(node, then);
        }
      }
    }

    const said = new Map();
    for (const g of given) if (alnum(g.text) && distinct(g.text, g.type, g.privacy)) said.set(U.normalize(g.text), g);
    const redact = JTF.redact.redactor(profile, { files, keep, given: [...said.values()].slice(0, 300) });
    const kept = ` ${U.normalize(keep.join(' | '))} `;

    for (const l of lines) {
      if (l.box) continue;
      // What was typed and is said again elsewhere: in a preview, a saved draft, cut short.
      if (grams.size && !(l.bound && !l.el.closest(ERROR)) && l.parts.every((p) => !text.has(p.node)))
        for (const x of echoes(l.text, grams).reverse()) replace(l, x.from, x.to, x.label, '');
      // A complaint may be about what a box held before you changed it.
      if (fields.length && l.text.length < 400 && (l.el.closest(ERROR) || (l.bound && l.bound.closest(ERROR))))
        for (const { node } of l.parts) {
          const now = nodeText(node);
          const then = complaint(now, kept);
          if (then !== now) text.set(node, then);
        }
      // A detail of yours that runs over several elements, or has what nobody sees in it: "nke&shy;chi", "SN <b>48</b>…".
      const now = l.parts.map((p) => nodeText(p.node));
      if (now.length < 2 && now[0].search(JTF.redact.UNSEEN) < 0) continue;
      acrossNodes(l, now, redact);
    }

    /** Take a detail out of a line whose nodes each hold only a part of it. */
    function acrossNodes(l, now, redact) {
      const marks = []; // of each character that is seen: its node and its place in it
      let line = '';
      now.forEach((t, n) => {
        for (let i = 0; i < t.length; i++)
          if (t[i].search(JTF.redact.UNSEEN) < 0) {
            marks.push([n, i]);
            line += t[i];
          }
      });
      const hits = [...redact.text.find(line), ...JTF.redact.findShapes(line)].sort((a, b) => b.from - a.from);
      const out = [...now];
      let before = Infinity;
      for (const { from, to, label } of hits) {
        if (to > before) continue;
        before = from;
        const [[n, start], [m, end]] = [marks[from], marks[to - 1]];
        if (n === m && end - start === to - from - 1) continue; // one node says it plainly: say() finds it there
        out[m] = (n === m ? out[m].slice(0, start) + label : '') + out[m].slice(end + 1);
        for (let k = n + 1; k < m; k++) out[k] = '';
        if (n !== m) out[n] = out[n].slice(0, start) + label;
      }
      l.parts.forEach((p, n) => out[n] !== now[n] && text.set(p.node, out[n]));
    }

    const say = (s) => JTF.redact.noFiles(redact.text(JTF.redact.noIds(JTF.redact.noAddresses(s))));
    /** …for a name or a line on its own, which may hold its question and the answer both. */
    const shows = (s) => {
      if (!s) return say(s);
      let out = s;
      for (const { ask: it, from, to } of JTF.review.inLine(s, ask, false).reverse())
        out = out.slice(0, from) + placeholder(it.privacy, it.type, it.question) + out.slice(to);
      return say(out);
    };
    // Every answer the page shows, as an attribute of its own may repeat it (a pill's title, data-answer).
    const short = shownHere.filter((a) => a.kind || review.whole).filter((a) => a.text.length > 1 && a.text.length < 200 && !kept.includes(` ${U.normalize(a.text)} `)); // prettier-ignore
    const every = short.length
      ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...new Set(short.map((a) => a.text))].sort((a, b) => b.length - a.length).slice(0, 300).map((t) => quotedRe(t).replace(/[\s_-]+/g, '[\\s_-]+')).join('|')})(?![\\p{L}\\p{N}])`, 'giu') // prettier-ignore
      : null;
    const labelFor = new Map(short.map((a) => [U.normalize(a.text), a.label]));
    const says = (s) => shows(every ? s.replace(every, (m) => labelFor.get(U.normalize(m)) || '[value]') : s);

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
    const textIn = (el, s) => {
      if (!holding.has(el)) return s;
      let out = s;
      for (const [node, to] of text)
        if (alnum(node.data) && el.contains(node)) out = out.replace(tidy(node.data), () => tidy(to));
      return tidy(out);
    };
    return {
      text,
      textIn,
      inside,
      near,
      say,
      shows,
      says,
      redact,
      whole: review.whole,
      complaint: (s) => complaint(s, kept),
      isBox: (el) => boxes.has(el),
      privacy: secrecy,
      labelOf: (field) => names.get(field) || '',
    };
  }

  const FORMATS = /^[\sdmyhntjagşgu/.:,-]+$/i; // "DD/MM/YYYY", "TT.MM.JJJJ"
  const WRONG =
    /\b(not|in)[ -]?(a |an )?valid\b|\bwrong\b|\b(already|not|un)[ -]?(recogni[sz]ed|found|allowed|accepted|exists?|known|in use|used|registered|available)\b|\btoo (long|short|many|few)\b|\bcharacters?\b|\bexceeds?\b|\b(un)?gültig|\bexistiert\b|\bn[’']est pas\b|\bno es v[aá]lid|\bnon (è )?valid|\bongeldig|\binv[aá]lid|\bnieprawidłow|\bogiltig|\bugyldig/i;

  /** A page's complaint without what it quotes, or a number, a date in it: of what a box held, now or before. */
  function complaint(s, kept) {
    const out = s.replace(/(["“„«‘']|&quot;)([^"“”„«»‘’']{1,200})(["”“»’'])/gu, (m, open, said, close) => {
      if (!alnum(said) || FORMATS.test(said) || kept.includes(` ${U.normalize(said)} `)) return m;
      return /\d|@/.test(said) || WRONG.test(s) ? `${open}[value]${close}` : m;
    });
    return JTF.redact.datesInWords(out).replace(JTF.snapshot.LONG_NUMBER, (m) => (/^\d{1,2}$/.test(m) ? m : '[value]'));
  }

  /** A date of birth asked in three boxes, as one: [{ el, value, type }]. */
  function datesInParts(fields, results) {
    const out = [];
    const part = (i) => {
      const r = results[i];
      if (!r || !fields[i] || !/^(dob|date)/.test(r.type || '')) return '';
      const q = U.normalize(JTF.matcher.questionText(fields[i].desc));
      return r.part || (q.match(/\b(day|month|year|dd|mm|yyyy)\b/) || [''])[0];
    };
    for (let i = 0; i + 2 < fields.length; i++) {
      const parts = [i, i + 1, i + 2].map((n) => (part(n)[0] || '').toLowerCase());
      if ([...parts].sort().join('') !== 'dmy') continue;
      const value = (p) => {
        try {
          return tidy(String(JTF.fill.currentValue(fields[i + parts.indexOf(p)]) || ''));
        } catch (err) {
          return '';
        }
      };
      const said = [value('d'), value('m'), value('y')];
      if (said.some((s) => !s)) continue;
      const joined = /^\d+$/.test(said[1]) ? `${said[2]}-${said[1]}-${said[0]}` : said.join(' ');
      if (JTF.redact.daysIn(joined).length) out.push({ el: fields[i].el, field: null, type: 'dob', value: joined });
    }
    return out;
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

  /** What a box holds, as the page could say it back: what is typed in it, or the answer picked to a private question. */
  function holds(el, field, privacy) {
    const type = typeOf(el);
    try {
      if (field && (privacy || !PICKED.test(field.kind))) {
        const shown = tidy(String(JTF.fill.currentValue(field) || ''));
        if (shown && !(el.localName === 'select' && el.multiple)) return alnum(shown) ? shown : '';
      }
    } catch (err) {
      /* a widget that went away */
    }
    // (One the page picked itself, on a step sent back, is no value of the fill's: it is your answer all the same.)
    if (el.localName === 'select' && privacy) {
      const picked = Array.from(el.options).filter((o) => o.selected && o.value !== '');
      return tidy((el.multiple ? picked : picked.slice(0, 1)).map((o) => tidy(o.text || '')).join(', '));
    }
    if (!el.matches(TYPED) || CHOICES.test(type) || BUTTONS.test(type) || type === 'file') return '';
    const own = 'value' in el ? el.value : el.isContentEditable ? el.textContent : '';
    const value = tidy(String(own || ''));
    // What a page keeps for itself is mostly tokens and names of things: only what is called after one of your details.
    if (type === 'hidden') {
      const called = U.normalize(`${el.name || ''} ${el.id || ''}`.replace(/([a-z])([A-Z])/g, '$1 $2'));
      if (!(DETAIL.test(called) || DETAIL.test(U.normalize(el.name || ''))) || THEIRS.test(called)) return '';
    }
    // (A widget's own search box holds its prompt: "Select Some Options".)
    if (JTF.matcher.isPlaceholder(U.normalize(value))) return '';
    return alnum(value) && value.length < 8000 ? value : '';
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
