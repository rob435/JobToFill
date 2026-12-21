/*
 * JobToFill — the census of a page's controls, for the page map (content/pagemap.js): every box, list, tick and widget
 * a person or a robot could answer, the fields the fill works on (JTF.dom.collect) and all the others, each with what
 * it is and why the fill leaves it alone. Nothing on the page is dropped without a word: a control that is neither a
 * field nor explained here is one JobToFill missed (scripts/coverage.mjs counts those from outside). Only reads the
 * page; injected with the page map, never with a fill.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  if (JTF.census) return;
  const U = JTF.util;
  const dom = () => JTF.dom;

  // More than the fill's own controls: the roles a page can also ask with, which the fill has no way to answer.
  const MORE =
    '[role="textbox"], [role="searchbox"], [role="listbox"], [role="slider"], [role="spinbutton"], [role="tree"], [aria-pressed], [aria-haspopup="tree"], [aria-haspopup="grid"]';
  // What such a control is, in the map's words.
  const TYPES = { range: 'slider', color: 'colour', 'datetime-local': 'date and time' };
  const ROLES = { spinbutton: 'number', listbox: 'list', textbox: 'text', searchbox: 'search' };
  const TYPED = /^(text|textarea|email|tel|url|number|combobox)$/;
  // Names job boards give the box that catches robots, which mean nothing on a box in sight ("hp" is a home phone):
  // Breezy's "hp_7f2b", BambooHR's "nickname_hpcsaf".
  const TRAP_NAME = /(^|[-_])hp([-_]|[a-z0-9]{3,8}$)/i;
  // Where a CAPTCHA leaves its answer for the form.
  const TOKEN = /^(g-recaptcha|h-captcha|cf-turnstile|frc-captcha)-(response|solution)/;
  const CHAT = '[id*="chat" i], [class*="chat-" i], [class*="intercom" i], [id*="zendesk" i], [id*="drift" i]';
  // A step of a form that shows one at a time.
  const STEP = /(^|[\s_-])(step|wizard|page|slide|pane)([\s_-]?\d|[\s_-]|$)/i;

  const typeOf = (el) => (el.localName === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '');
  const roleOf = (el) => (el.getAttribute('role') || '').toLowerCase();
  const nameOf = (el) => [el.getAttribute('aria-label'), el.getAttribute('placeholder'), el.getAttribute('title')];

  /** The kind shown for a control the fill has none for: its type, its role or its tag. */
  const kindOf = (el) => TYPES[typeOf(el)] || typeOf(el) || ROLES[roleOf(el)] || roleOf(el) || el.localName;

  /** Does it have a name of its own: a label, an accessible name, a placeholder. */
  const named = (el) =>
    dom().labelsOf(el).length > 0 || el.hasAttribute('aria-labelledby') || nameOf(el).some((t) => (t || '').trim());

  /** Custom elements that hold a value in their form themselves (ElementInternals): only the form knows them. */
  function customControls(doc) {
    const forms = [doc, ...dom().shadowRootsOf(doc)].flatMap((r) => Array.from(r.querySelectorAll('form')));
    return forms.flatMap((form) => Array.from(form.elements).filter((el) => el.localName.includes('-')));
  }

  /** Who a control can be a part of: these fields' (or hidden widgets') own elements, lists and surroundings. */
  function owners(fields) {
    const by = new Map();
    const around = new Map();
    const idOf = (el, id) => {
      const scope = el.getRootNode();
      return scope.getElementById ? scope.getElementById(id) : null;
    };
    for (const f of fields)
      for (const el of new Set([f.el, ...f.members])) {
        by.set(el, f);
        for (const attr of ['aria-controls', 'aria-owns'])
          for (const id of (el.getAttribute(attr) || '').split(/\s+/).filter(Boolean)) {
            const list = idOf(el, id);
            if (list && !by.has(list)) by.set(list, f);
          }
        const native = isCombo(f) ? dom().standsFor(el) || dom().menuSelectOf(el) : null;
        if (native) by.set(native, f);
        for (let a = dom().parentOf(el), n = 0; a && n < 8; a = dom().parentOf(a), n++) {
          if (!around.has(a)) around.set(a, new Set());
          around.get(a).add(f);
        }
      }
    return { fields, by, around };
  }

  const isCombo = (f) => f.kind === 'combo' || f.kind === 'combobox';

  /** The only field within a few steps out of an element, or null. */
  function near(around, el) {
    for (let a = dom().parentOf(el), n = 0; a && n < 6; a = dom().parentOf(a), n++) {
      const held = around.get(a);
      if (held) return held.size === 1 ? [...held][0] : null;
      if (/^(form|fieldset|body)$/.test(a.localName)) return null;
    }
    return null;
  }

  /**
   * The field a control is only a part of, or null: one it is inside of or around, one whose list it is
   * (aria-controls), the widget it stands behind (a hidden <select>), or the only one within a few steps out, for a
   * box out of sight with no name of its own, one the fill knows for a widget's own, and the native choices a widget
   * draws its own over (Teamtailor's menus, Pinpoint's list for phones behind its radios).
   */
  function part({ fields, by, around }, { el, kind, why }, visible) {
    const own = by.get(el);
    if (own && own.el !== el) return own;
    for (let a = dom().parentOf(el); a; a = dom().parentOf(a)) if (by.has(a)) return by.get(a);
    const inside = fields.filter((f) => f.el !== el && f.members.some((m) => dom().containsAcross(el, m)));
    if (inside.length === 1) return inside[0];
    if (why === 'part') return near(around, el);
    // Workday's list of what is picked, beside the box it was picked in.
    if (roleOf(el) === 'listbox' && !named(el)) return near(around, el);
    if (visible) return null;
    if (!named(el) || typeOf(el) === 'search') return near(around, el);
    if (!/^(radio|checkbox|select)$/.test(kind || '')) return null;
    const f = near(around, el);
    const said = f && (f.desc ? f.desc.options || [] : []).map((o) => U.normalize(o.text));
    if (!f || (!said.length && !isCombo(f))) return null;
    const mine =
      kind === 'select'
        ? Array.from(el.options, (o) => o.text)
        : dom()
            .labelsOf(el)
            .map((l) => dom().textOf(l));
    return !said.length || mine.map(U.normalize).filter((t) => said.includes(t)).length * 2 > mine.length - 1
      ? f
      : null;
  }

  /** Is a control nobody can see still drawn (moved off the page, see-through, 1px): put there for a robot to find. */
  function lurks(el) {
    if (el.checkVisibility && !el.checkVisibility({ checkVisibilityCSS: true })) return false;
    // Not a section folded to nothing, which keeps its width and its place in the page: that one opens.
    const box = dom().clippedBy(el);
    const placed = box && box.ownerDocument.defaultView.getComputedStyle(box).position;
    return !box || box.getBoundingClientRect().width < 2 || placed === 'absolute' || placed === 'fixed';
  }

  /** What the site's own controls are for: its cookies, its search, "Show password", its theme, its menu. */
  function siteOwn(el, kind) {
    if (dom().cookieBox(el)) return 'cookies';
    if (dom().closestAcross(el, CHAT)) return 'chat';
    const said = U.normalize([...nameOf(el), el.getAttribute('name'), typeOf(el)].filter(Boolean).join(' '));
    if (/\bsearch\b|\bfind\b|^q\b|keyword/.test(said) || dom().closestAcross(el, 'search, [role="search"]'))
      return 'search';
    const label = U.normalize(
      dom()
        .labelsOf(el)
        .map((l) => dom().textOf(l))
        .join(' '),
    );
    if (/password/.test(`${said} ${label}`)) return 'password';
    if (/\b(theme|dark|light|appearance)\b/.test(`${said} ${label}`)) return 'theme';
    return kind === 'combo' || kind === 'select' ? 'menu' : 'navigation';
  }

  /** What a control that is no field is: { as, why, of }, or null for one the map says otherwise or not at all. */
  function sort(entry, own, hidden) {
    const { el, kind, why } = entry;
    if (why === 'ours' || (why === 'none' && /^(submit|button|reset|image)$/.test(typeOf(el)))) return null;
    if (why === 'captcha' || TOKEN.test(el.name || '') || (JTF.flow && JTF.flow.inCaptcha(el)))
      return { as: 'captcha' };
    if (why === 'trap') return { as: 'decoy' };
    const visible = dom().inSight(el);
    if (why === 'chrome' || dom().cookieBox(el)) return { as: 'own', why: siteOwn(el, kind) };
    // The <textarea> an editor in its place copies its text to; one in a frame is that frame's own field.
    const editor = el.localName === 'textarea' && !visible && dom().editorFor(el);
    if (editor) return { as: 'part', of: own.by.get(editor) || null };
    const of = part(own, entry, visible) || (!visible && part(hidden, entry, visible));
    if (of) return { as: 'part', of };
    if (dom().closestAcross(el, CHAT)) return { as: 'own', why: 'chat' };
    if (!visible && kind !== 'file') {
      if (TRAP_NAME.test(el.name || el.id || '')) return { as: 'decoy' };
      // A tick nobody can see is a trap when the keyboard skips it too; a box to type in, whenever it is drawn.
      if (lurks(el) && (TYPED.test(kind || '') || el.getAttribute('tabindex') === '-1')) return { as: 'decoy' };
      // A closed menu whose widget nothing names.
      return /^(listbox|tree)$/.test(roleOf(el)) ? { as: 'own', why: 'menu' } : { as: 'hidden' };
    }
    if (why === 'disabled' || why === 'inert' || why === 'readonly') return { as: 'locked', why };
    // Shown, and still nothing to fill: kept from screen readers, a box behind another.
    if (why === 'hidden') return { as: 'hidden' };
    if (/^search/.test(typeOf(el) || roleOf(el))) return { as: 'own', why: 'search' };
    // A button that stays pressed (Bold, a filter) acts on the page: the map has it as a button.
    if (el.hasAttribute('aria-pressed')) return null;
    return { as: 'left' };
  }

  /** How a hidden control is kept back: 'answer', 'tab', 'section', 'dialog', 'step', 'again' (see take()), or '' when nothing says. */
  function how({ el, box, by }) {
    if (by && by.field) return 'answer';
    if (by) return roleOf(by.el) === 'tab' ? 'tab' : 'section';
    if (!box) return '';
    if (dom().closestAcross(el, 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]')) return 'dialog';
    const marks = [box.id, box.getAttribute('class'), ...Array.from(box.attributes).map((a) => a.name)].join(' ');
    return STEP.test(marks) || roleOf(box) === 'tabpanel' ? 'step' : '';
  }

  /** A control's question and options, as a field's are read; null when they can't be. */
  function describe({ el, kind, members }) {
    const as = kind === 'checkbox' && members.length > 1 ? 'checkboxes' : kind;
    const known =
      /^(text|textarea|email|tel|url|number|date|month|password|file|select|radio|checkbox(es)?|combo(box)?)$/;
    try {
      return dom().describe(el, known.test(as) ? as : 'text', members);
    } catch (err) {
      return null;
    }
  }

  /**
   * Every control of a document: { fields (as JTF.dom.collect gives them), others, kept }. others: [{ el, members,
   * kind, as, why, how, of, by, desc }]: `as` is 'part' (of `of`, a field or a hidden widget: its own box or list), 'hidden' (with
   * `how`, and what shows it, `by`: { el, answer, field }), 'decoy' (a trap for robots, or a box nobody can see), 'own'
   * (the site's search, cookie settings…, by `why`), 'captcha', 'locked' (disabled, read-only, behind a dialog) or
   * 'left' (a kind only a person can answer: a slider, a time). `kept` are the values the page keeps for itself
   * (type="hidden", a tick set and never shown); what they hold is never read.
   */
  function take(doc) {
    const rest = [];
    const fields = dom().collect(doc, { rest, selector: `${dom().CONTROL_SELECTOR}, ${MORE}` });
    const known = new Set([...rest.map((r) => r.el), ...fields.flatMap((f) => [f.el, ...f.members])]);
    const custom = customControls(doc).filter((el) => !known.has(el));
    if (custom.length) {
      rest.push(...custom.map((el) => ({ el, kind: null, why: 'none' })));
      const follows = (a, b) => a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING;
      rest.sort((a, b) => (a.el === b.el ? 0 : follows(a, b) ? -1 : 1));
    }
    const own = owners(fields);
    const waiting = rest.filter((r) => r.why === 'hidden' && isCombo(r)).map((r) => ({ ...r, members: [r.el] }));
    const hidden = owners(waiting);
    const others = [];
    const kept = [];
    const groups = new Map();
    for (const entry of rest) {
      const { el } = entry;
      const what = sort(entry, own, hidden);
      if (!what) continue;
      // Set by the page and never shown: Jane Street's <input type="checkbox" name="city" value="LDN" checked hidden>.
      if (what.as === 'hidden' && /^(radio|checkbox)$/.test(typeOf(el)) && !dom().labelsOf(el).length && el.checked) {
        kept.push(el);
        continue;
      }
      // Radios of one question, a CAPTCHA's boxes, and what is inside another control (an editor's paragraphs): one.
      const key =
        what.as === 'captcha' ? 'captcha' : typeOf(el) === 'radio' && el.name ? `${what.as}|${el.name}` : null;
      const within =
        what.as !== 'part' &&
        others.find((o) => o.as === what.as && o.members.some((m) => dom().containsAcross(m, el)));
      const same = within || (key && groups.get(key));
      if (same) {
        same.members.push(el);
        continue;
      }
      const other = { el, members: [el], kind: entry.kind || kindOf(el), ...what };
      if (what.as === 'hidden') Object.assign(other, { how: how(entry), by: entry.by || null });
      others.push(other);
      if (key) groups.set(key, other);
    }
    const asked = new Map(fields.map((f) => [U.normalize(JTF.matcher.questionText(f.desc)), f]));
    for (const o of others) {
      if (o.as === 'part' || o.as === 'captcha') continue;
      o.desc = describe(o);
      // What a field asks already, hidden: the boxes iCIMS keeps for one more school, a dialog's second sign-up form.
      const same = o.as === 'hidden' && !o.how && o.desc && asked.get(U.normalize(JTF.matcher.questionText(o.desc)));
      if (same) Object.assign(o, { how: 'again', by: { el: same.el, field: same } });
    }
    for (const r of [doc, ...dom().shadowRootsOf(doc)]) kept.push(...r.querySelectorAll('input[type="hidden"]'));
    return { fields, others, kept };
  }

  JTF.census = { take };
})(typeof globalThis !== 'undefined' ? globalThis : this);
