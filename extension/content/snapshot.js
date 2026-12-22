/*
 * JobToFill — "Save a snapshot for a bug report": a copy of the form in this frame that a developer can open and
 * turn into a test fixture, without the person in it. Typed values are left out, personal details anywhere in the
 * page become placeholders (lib/redact.js), as do the answers a page shows as text (content/given.js: a review, a message
 * that repeats what was typed), and scripts and anything else that could run or load the page's content are taken out.
 * What is ticked and picked stays (it shows what a fill chose), except where the answer is private (redact.privateAs():
 * diversity, health, legal and ID questions). Also keeps a trace of what the last fills here did, never the values.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  if (JTF.snapshot) return;
  const U = JTF.util;

  /* ------------------------------------------------------------ fill trace */

  // What the fills in this frame did, field by field, newest last (content/main.js notes each step): the question,
  // the field's kind, what it was taken for and how, the kind of value, the outcome and how long it took. Never the
  // value.
  const TRACE_MAX = 300;
  const trace = [];

  /** Note one step of a fill for `field` (`entry`: step, type, source, valueKind, status, reason, ms). */
  function note(field, entry) {
    try {
      trace.push(
        Object.assign(
          {
            at: Date.now(),
            question: U.cleanLabel(asked(field), 200),
            kind: field.kind,
            path: pathOf(field.el),
          },
          entry,
        ),
      );
      if (trace.length > TRACE_MAX) trace.splice(0, trace.length - TRACE_MAX);
    } catch (err) {
      /* never in the way of a fill */
    }
  }

  /* ------------------------------------------------------------- the copy */

  const HTML_NS = 'http://www.w3.org/1999/xhtml';
  const isHtml = (el) => !el.namespaceURI || el.namespaceURI === HTML_NS;
  // prettier-ignore
  const VOID = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr',
    'basefont', 'bgsound', 'frame', 'keygen', 'param',
  ]);
  // Never copied: what runs or loads content (plugins, the page's own <base>), and the obsolete elements whose
  // text would swallow the rest of the file (<plaintext>).
  // prettier-ignore
  const SKIP = new Set([
    'script', 'noscript', 'object', 'embed', 'applet', 'portal', 'fencedframe', 'base', 'xmp', 'plaintext',
    'noembed', 'noframes',
  ]);
  // Inputs whose value attribute is part of the page (an option's value, a button's text), not something typed.
  const KEEP_VALUE = new Set(['checkbox', 'radio', 'submit', 'button', 'reset', 'image']);
  // prettier-ignore
  const URL_ATTRS = new Set([
    'href', 'xlink:href', 'src', 'action', 'formaction', 'cite', 'background', 'poster', 'srcset', 'imagesrcset',
    'ping', 'manifest', 'longdesc', 'codebase', 'data',
  ]);
  const NO_URL = new Set(['srcset', 'imagesrcset', 'ping', 'poster', 'manifest', 'longdesc', 'codebase', 'data']);
  // Images, media and frames load nothing from the copy (frames are copied on their own).
  // prettier-ignore
  const MEDIA = new Set(['img', 'image', 'source', 'video', 'audio', 'track', 'iframe', 'frame', 'picture']);
  // Attributes that name things rather than say them: a name in them is only a whole token, and placeholders have no
  // spaces (aria-labelledby lists stay lists).
  // prettier-ignore
  const IDENT_ATTRS = new Set([
    'class', 'id', 'for', 'name', 'slot', 'part', 'form', 'list', 'headers', 'role', 'type', 'autocomplete',
    'inputmode', 'lang', 'dir', 'itemprop', 'itemtype', 'aria-labelledby', 'aria-describedby', 'aria-controls',
    'aria-owns', 'aria-activedescendant', 'aria-details', 'aria-errormessage', 'aria-flowto',
  ]);
  const DROP_ATTRS = new Set(['srcdoc', 'nonce']);
  const ATTR_NAME = /^[^\s"'>/=<\p{Cc}]+$/u;
  const TAG_NAME = /^[a-z][^\s/>"'=<]*$/i;
  // The copy runs nothing and sends nothing even if something slipped through, and its forms can't be submitted to
  // the real site. The extension's own content scripts are not bound by it, so it can still fill the copy.
  const CSP =
    "script-src 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; connect-src 'none'; form-action 'none'";

  // Which option is picked is left out where the answer is private (redact.privateAs()). Inside such a question only text,
  // controls and their roles stay: ARIA states read "false", and the classes, inline styles, data-* markers and textless
  // ornaments widgets show the picked option with go (a hashed CSS-in-JS class that differs on the checked radio,
  // Radix's indicator rendered only inside it, MUI's scaled dot).
  const STATE_ARIA = new Set(['aria-checked', 'aria-pressed', 'aria-selected']);
  const CONTROLISH = 'input, select, textarea, button, option, label, [role]';
  const KEEP_DATA = new Set([
    'data-automation-id',
    'data-testid',
    'data-test',
    'data-qa',
    'data-cy',
    'data-field',
    'data-name',
  ]);
  // …and where a custom dropdown shows the answer itself, its text and the attributes that repeat it (but not the
  // options' own text).
  const SHOWN_VALUE_ATTRS = new Set(['aria-label', 'title', 'aria-valuetext', 'aria-description', 'value', 'datetime']);
  const OWN_BOX = 'input:not([type="radio"]):not([type="checkbox"]), textarea';
  const ROVING = '[role="radio"], [role="option"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="tab"]';
  const OPTION = 'option, optgroup, [role="option"]';
  const OPTION_TEXT = `${OPTION}, [role="listbox"]`;
  // What a box typed into says it holds: Workday's date boxes are role="spinbutton" with aria-valuetext="December".
  const TYPED_ARIA = new Set(['aria-valuenow', 'aria-valuetext']);
  const TYPED_INTO = 'input, textarea, [role="spinbutton"], [role="slider"], [role="textbox"], [role="combobox"]';
  // Elements whose `value` is the page's own (an option's, a list item's number); on any other, as on a web component's
  // <sl-input value="Ada">, it is what was typed.
  const OWN_VALUE =
    /^(option|button|li|data|param|progress|meter|output)$|option|radio|checkbox|switch|item|button|tab/;
  // App state a server or a framework wrote into an attribute ('{"candidate":…}', the same encoded, Livewire's
  // wire:snapshot): it can hold a whole application.
  const STATE = /^\s*(?:[{[]|%7B|%5B)/i;
  // Attributes that say what a box holds, rather than how it works ("min", "step").
  const SAYS = /^(title|alt|aria-(?!value(min|max)$).+|data-.+)$/;
  // A key to somebody's application: a signed token, or one kept under such a name (data-session, data-candidate-id; also
  // Cloudflare's data-cfemail, an address anyone can read back).
  const JWT = /^eyJ[\w-]{8,}\.[\w-]+/;
  const KEY_NAME =
    /^data-.*(token|session|auth|secret|csrf|jwt|signature|candidate|applicant|user|person|profile|email)/;

  const escText = (s) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/\u00a0/g, '&nbsp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  const escAttr = (s) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/\u00a0/g, '&nbsp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  /** A path segment that looks like a token or an id (a magic link's "8f3a9c…", a UUID), not a word. */
  const isToken = (seg) => seg.length >= 20 && /\d/.test(seg) && /[a-z]/i.test(seg) && !/\.[a-z0-9]{2,5}$/i.test(seg);
  const tokenless = (path) =>
    path
      .split('/')
      .map((seg) => (isToken(seg) ? '[id]' : seg))
      .join('/');

  /** A page or frame address as origin and path only: query strings and fragments carry tokens and emails. */
  function cleanUrl(href) {
    try {
      const u = new URL(href);
      if (/^(https?|file|ftp):$/.test(u.protocol)) return `${u.protocol}//${u.host}${tokenless(u.pathname)}`;
      return u.protocol;
    } catch (err) {
      return '';
    }
  }

  /** A URL attribute without its query (and fragment, except SVG's "icons.svg#check"). */
  function cleanHref(value, keepFragment) {
    const v = value.trim();
    const cut = v.search(/[?#]/);
    const path = tokenless(cut < 0 ? v : v.slice(0, cut));
    const fragment = keepFragment ? (v.match(/#[^?]*$/) || [''])[0] : '';
    return path + fragment;
  }

  /**
   * CSS without data:, blob: and script URLs (fonts and icons inlined into it, or anything worse), redacted. Names
   * only where CSS holds text (strings, url()): elsewhere "white" and "grid" are keywords, not Ms White.
   */
  function cleanCss(css, ctx) {
    const out = css.replace(
      /url\(\s*(?:"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)'|([^)'"]*))\s*\)/gi,
      (m, a, b, c) => {
        const u = String(a != null ? a : b != null ? b : c || '')
          .replace(/[\s\\]/g, '')
          .toLowerCase();
        return /^(data|blob|javascript|vbscript|filesystem):/.test(u) ? 'url("")' : m;
      },
    );
    return ctx.r
      .strict(out)
      .replace(/"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|url\([^)]*\)/g, (m) =>
        ctx.r.ident(m.includes('?') ? m : JTF.redact.noAddresses(m)),
      );
  }

  /** The rules of a style sheet the page built through the CSSOM (CSS-in-JS libraries leave the <style> empty). */
  function rulesOf(sheet) {
    try {
      return sheet && sheet.cssRules ? Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n') : '';
    } catch (err) {
      return ''; // another origin's sheet
    }
  }

  // In a <style>'s raw text a "<" could end it early ("</style><img onerror=…>"): CSS spells it "\3c ".
  const rawCss = (css) => css.replace(/</g, '\\3c ');

  /** Style sheets adopted by a document or shadow root (web components keep their styles there). */
  function adoptedStyles(rootNode, ctx) {
    let sheets;
    try {
      sheets = rootNode.adoptedStyleSheets;
    } catch (err) {
      return '';
    }
    const css = sheets && sheets.length ? Array.from(sheets, rulesOf).join('\n') : '';
    return css.trim() ? `<style data-jtf-adopted="">${rawCss(cleanCss(css, ctx))}</style>` : '';
  }

  const isStylesheet = (el) => /(^|\s)stylesheet(\s|$)/i.test(el.getAttribute('rel') || '');

  /** The element where typing in a rich-text editor happens (its whole content is what the person wrote). */
  function editingHost(el) {
    if (el.isContentEditable) return !(el.parentElement && el.parentElement.isContentEditable);
    return el.getAttribute('role') === 'textbox' && !/^(input|textarea)$/.test(el.localName);
  }

  function setAttr(attrs, name, value) {
    const i = attrs.findIndex(([n]) => n.toLowerCase() === name);
    if (i >= 0) attrs.splice(i, 1);
    if (value != null) attrs.push([name, value]);
  }

  // What a framework binds an element to, scripts' business: Alpine's x-data="form({ gender: 'Woman' })", Vue's :value.
  const BINDS = /^(x-|v-|:|@|ng-|wire:|hx-(vals|headers)$|data-(props|state|json|model|bind|react|vue|alpine)\b)/;
  // A marker that holds an answer by its own name: data-answer, data-selected-value, data-review-gender-value.
  const HELD =
    /^data-(.*-)?(answers?|responses?|selected|picked|chosen|(current|initial|default|original|old|previous|saved|selected|review)(-\w+)*|(\w+-)+value)$/;

  /** Is an attribute the page's own record of an answer: app state in any dress ('state'), a marker named for one ('value')? */
  function tellsState(el, lower, value, ctx) {
    if (!/[\p{L}\p{N}]/u.test(value)) return '';
    if (BINDS.test(lower) && /["'{[]/.test(value)) return 'state';
    if (!lower.startsWith('data-') || KEEP_DATA.has(lower)) return '';
    if (/^[A-Za-z\d+/]{24,}={0,2}$/.test(value.trim()) && isEncoded(value.trim())) return 'state';
    // (An option's own value is the list's: one of several alike.)
    const listed = el.matches(OPTION) || (el.parentElement && Array.from(el.parentElement.children).filter((c) => c.hasAttribute(lower)).length > 2); // prettier-ignore
    if (listed || /^(true|false|\d{1,3})$/.test(value.trim())) return '';
    // (A bare data-id is the element's own, by which the page's scripts find it: no ID number.)
    const named = lower === 'data-id' ? '' : lower.slice(5).replace(/-/g, ' ');
    const holds =
      HELD.test(lower) ||
      (lower === 'data-value' ? ctx.g.whole : !!named && !!JTF.redact.privateAs({ question: named }));
    return holds ? 'value' : '';
  }

  /** Is it base64 of app state ("eyJnZW5kZXIi…", {"gender"…)? */
  function isEncoded(value) {
    try {
      return /^\s*[[{]/.test(atob(value));
    } catch (err) {
      return false;
    }
  }

  // A drawing's numbers, which no detail of yours is in (d, points, transform).
  const DRAWN = /^[MZLHVCSQTA\d\s.,e+-]*$|^((translate|rotate|scale|matrix|skew[XY])\([\d\s.,e-]*\)\s*)+$/i;

  /** A drawn signature's lines: "<svg class='signature-pad'><path d='M12 40…'>". */
  const isSigned = (el) =>
    !!el.closest(
      '[class*="signature" i], [id*="signature" i], [aria-label*="signature" i], [data-testid*="signature" i]',
    );

  /** Is it in the list to choose from, not in what was picked of it (Choices.js lists that alike, each with its ×)? */
  function inList(el) {
    const option = el && el.closest(OPTION_TEXT);
    if (!option) return false;
    const picked = el.closest('[role="option"]') || (option.matches('[role="listbox"]') ? option : null);
    return !(picked && picked.querySelector('button, [role="button"]'));
  }

  /** An element's attributes for the copy: [[name, value]], cleaned and redacted. */
  function attributes(el, ctx) {
    const out = [];
    const html = isHtml(el);
    for (const a of Array.from(el.attributes)) {
      const key = a.name;
      const lower = key.toLowerCase();
      if (!ATTR_NAME.test(key) || lower.startsWith('on') || DROP_ATTRS.has(lower)) continue;
      let value = a.value;
      // Browsers skip spaces and control characters in a URL's scheme ("java&#9;script:").
      const squashed = value.replace(/[\s\p{Cc}]+/gu, '').toLowerCase();
      if (/(?:java|vb)script:/.test(squashed) || /^(?:data|blob|filesystem):/.test(squashed)) continue;
      const names = IDENT_ATTRS.has(lower) || lower === 'style' || URL_ATTRS.has(lower);
      if (!names && STATE.test(value) && (value.length > 40 || /["']?\s*:\s*["']|%22/.test(value))) continue;
      if (TYPED_ARIA.has(lower) && el.matches(TYPED_INTO)) continue;
      const told = tellsState(el, lower, value, ctx);
      if (told === 'value' && !ctx.hide && !ctx.inside && !ctx.mute) out.push([key, '[value]']);
      if (told) continue;
      if (
        lower === 'value' &&
        html &&
        !/^(input|textarea|select)$/.test(el.localName) &&
        !OWN_VALUE.test(el.localName)
      ) {
        if (/\S/.test(value)) out.push(['data-jtf-had-value', '']);
        continue;
      }
      if ((lower === 'd' || lower === 'points') && !html && value.length > 40 && isSigned(el)) continue;
      if (ctx.worded && lower === 'class') {
        value = sharedClasses(el, value);
        if (!value) continue;
      }
      if (ctx.hide) {
        if (lower === 'aria-activedescendant') continue;
        // (Tom Select says it only of the one that is picked; a roving tabindex is 0 on that one.)
        if (STATE_ARIA.has(lower)) {
          if (Array.from((el.parentElement || el).children).some((c) => c.localName === el.localName && !c.hasAttribute(key))) continue; // prettier-ignore
          value = 'false';
        } else if (lower === 'tabindex' && el.matches(ROVING)) value = '0';
        // (Workday's dropdowns have a box of their own nobody sees, whatever is picked: in sight, it is one more question.)
        else if (lower === 'style' && ctx.blank && el.matches(OWN_BOX) && /(^|;)\s*display:\s*none/i.test(value))
          value = 'display: none';
        else if (
          (lower === 'class' && !ctx.worded) ||
          ['style', 'aria-current'].includes(lower) ||
          (lower.startsWith('data-') && !KEEP_DATA.has(lower))
        )
          continue;
      }
      if (
        ctx.inside &&
        (lower === 'value' || SHOWN_VALUE_ATTRS.has(lower) || (lower.startsWith('data-') && !KEEP_DATA.has(lower)))
      )
        continue;
      if (ctx.mute && SHOWN_VALUE_ATTRS.has(lower)) continue;
      if (ctx.blank && SHOWN_VALUE_ATTRS.has(lower) && !inList(el)) {
        // (The control's own name is its question again, as it was before there was an answer: a replay reads it so.)
        const own = el === ctx.blank.el && lower === 'aria-label';
        const asks = withPlaceholder(value, own ? { ...ctx.blank, label: '' } : ctx.blank).replace(/\s{2,}/g, ' ');
        if (!asks) continue;
        value = asks;
      }
      if (SAYS.test(lower)) value = takenOut(value, ctx.near);
      // A placeholder is the site's own example, unless it is the very answer; an answer's id may be the answer itself.
      if (lower === 'placeholder' && /^\[[^\]]*\]$/.test(takenOut(value, ctx.near).trim())) value = '[value]';
      if (lower === 'id' && ctx.inside && isSaidIn(value, el.textContent)) continue;
      if (!html && DRAWN.test(value)) {
        out.push([key, value]);
        continue;
      }
      if (URL_ATTRS.has(lower)) {
        if (NO_URL.has(lower) || MEDIA.has(el.localName) || (el.localName === 'input' && lower === 'src')) continue;
        const v = value.trim();
        // (An address of an app's own, "#/verify/<token>?email=…", is read as one; "#icon-check" names an element.)
        if (v.startsWith('#')) value = ctx.r.ident(/[/?=]/.test(v) ? tokenless(v.replace(/[?=].*/s, '')) : v);
        // Style sheets keep their query (usually a version), so they still load.
        else if (el.localName === 'link') value = ctx.g.redact.text(v);
        else value = ctx.r.text(cleanHref(v, !html));
      } else if (lower === 'style') value = cleanCss(JTF.redact.noAddresses(value), ctx);
      else if (IDENT_ATTRS.has(lower)) value = ctx.r.ident(JTF.redact.noAddresses(value));
      else if (lower === 'placeholder')
        value = ctx.g.redact.text(value); // the site's own example ("name@example.com")
      else if (JWT.test(value) || (KEY_NAME.test(lower) && isToken(value.trim()))) value = '[id]';
      else if (lower === 'value' || el.matches(OPTION)) value = ctx.r.text(value);
      else value = ctx.g.isBox(el) ? ctx.g.shows(value) : ctx.g.says(value);
      out.push([key, value]);
    }
    return out;
  }

  /**
   * What names a dropdown with its question and its answer ("Veteran status I am a protected veteran Required"), with a
   * placeholder for the answer; '' when it says no more than the answer, or something else of it. What `asks` knows for
   * the question alone stays (a select's own "Ethnicity").
   */
  function withPlaceholder(value, { shown, label, asks }) {
    if (asks && asks(value)) return value;
    const each = [...new Set(shown.flatMap((t) => [t, ...t.split(', ')]))].filter((t) => t.length > 1 || t === value);
    const out = each.reduce((v, s) => without(v, s, label), value);
    // (" Required" is all that is left of Workday's " 29 years and above Required": no name, and read as one.)
    const rest = (label ? out.split(label).join('') : out).replace(/\b(required|optional)\b/gi, '');
    return out !== value && /[\p{L}\p{N}]/u.test(rest) ? out : '';
  }

  // What a class says of a "Yes" or a "No", or of the one that is picked.
  const TELLING =
    /^(yes|no|true|false|on|off|ok|success|danger|warning|error|info|positive|negative|good|bad|green|red|amber|selected|active|checked|current|picked|chosen|highlight(ed)?|muted|disabled|empty|filled|declined?|male|female)$/i;

  /**
   * The classes of an element that shows an answer which say nothing of it: those that others, with something else
   * in them, have too ("MuiChip-root"), not "flag-sk" or "badge--yes".
   */
  function sharedClasses(el, value) {
    const text = U.normalize(el.textContent);
    const other = (c) => {
      const all = el.ownerDocument.getElementsByClassName(c);
      for (let i = 0; i < all.length && i < 40; i++)
        if (!all[i].contains(el) && !el.contains(all[i]) && U.normalize(all[i].textContent) !== text) return true;
      return false;
    };
    const says = (c) => {
      const words = c.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean); // prettier-ignore
      return words.some((w) => TELLING.test(w) || (w.length > 2 && ` ${text} `.includes(` ${U.normalize(w)} `)));
    };
    return value.split(/\s+/).filter((c) => c && !says(c) && other(c)).join(' '); // prettier-ignore
  }

  /** Is an element's id ("kurdish") what the element says? */
  const isSaidIn = (id, text) => id.length > 2 && ` ${U.normalize(text)} `.includes(` ${U.normalize(id.replace(/[-_]+/g, ' '))} `); // prettier-ignore

  /** An attribute without what the box beside it holds (a counter's data-replicated-value); a short answer only whole. */
  function takenOut(value, near) {
    for (const { out, label, short } of near || []) {
      const then = out(value);
      if (!short || then.trim() === label) value = then;
    }
    return value;
  }

  function serializeNode(node, ctx, out) {
    if (node.nodeType === 1) serializeElement(node, ctx, out);
    else if (node.nodeType === 3 || node.nodeType === 4) {
      const parent = node.parentElement;
      // A custom dropdown's shown answer goes; its options (native or in a listbox) are the list itself and stay.
      if (ctx.mute || (ctx.blank && !inList(parent))) return;
      // (A drawing's words are no line of the page: each is read as a name is.)
      const said = parent && !isHtml(parent) ? ctx.g.shows(node.data || '') : node.data || '';
      const data = ctx.g.text.has(node) ? ctx.g.text.get(node) : said;
      out.push(escText(/\S/.test(data) ? ctx.r.text(data) : data));
    }
    // Comments (server templates leave all sorts in them), processing instructions: left out.
  }

  function serializeChildren(list, ctx, out) {
    for (const child of Array.from(list || [])) serializeNode(child, ctx, out);
  }

  function serializeElement(el, ctx, out) {
    const name = el.localName;
    if (!name || !TAG_NAME.test(name) || SKIP.has(name) || el.hasAttribute('data-jtf-ui')) return;
    const html = isHtml(el);
    if (html && name === 'meta' && !/^viewport$/i.test(el.getAttribute('name') || '')) return;
    if (html && name === 'link' && !isStylesheet(el)) return;
    const root = ctx.withheld.state.has(el) || ctx.withheld.blank.has(el);
    if (ctx.hide && !root && !el.matches(CONTROLISH) && !el.querySelector(CONTROLISH) && !/\S/.test(el.textContent))
      return;
    const saved = [ctx.hide, ctx.blank, ctx.inside, ctx.near, ctx.mute, ctx.worded];
    if (ctx.withheld.mute.has(el)) ctx.mute = true;
    if (ctx.withheld.state.has(el) || (ctx.unread && el.matches(A_CHOICE))) ctx.hide = true;
    const blank =
      ctx.withheld.blank.get(el) || (ctx.unread && el.matches(A_DROPDOWN) ? { shown: [], label: '' } : null);
    if (blank) [ctx.hide, ctx.blank] = [true, blank];
    const answer = ctx.g.inside.get(el);
    // (Its classes stay where it is only words: a mark on a choice says which one was picked.)
    if (root || blank || answer === 'choice' || (ctx.hide && !saved[0])) ctx.worded = false;
    else if (answer && !ctx.hide) ctx.worded = true;
    if (answer) [ctx.inside, ctx.hide] = [answer !== 'choice', ctx.hide || answer !== 'value'];
    if (ctx.g.near.has(el)) ctx.near = [...(ctx.near || []), ...ctx.g.near.get(el)];
    try {
      const attrs = attributes(el, ctx);
      let children = name === 'template' && el.content ? el.content.childNodes : el.childNodes;
      if (html && name === 'input') {
        const type = (el.getAttribute('type') || 'text').toLowerCase();
        setAttr(attrs, 'checked', null);
        if (type === 'checkbox' || type === 'radio') {
          if (!ctx.hide && el.checked) setAttr(attrs, 'checked', '');
        } else if (!KEEP_VALUE.has(type)) {
          setAttr(attrs, 'value', null);
          if (String(el.value || '').trim()) setAttr(attrs, 'data-jtf-had-value', '');
        }
      } else if (html && name === 'option') {
        setAttr(attrs, 'selected', null);
        if (!ctx.hide && el.selected) setAttr(attrs, 'selected', '');
      } else if (html && name === 'textarea') {
        if (String(el.value || '').trim()) setAttr(attrs, 'data-jtf-had-value', '');
        children = null;
      } else if (html && (name === 'iframe' || name === 'frame')) {
        // Its own copy follows the page's, in a <template data-frame-url> with this address.
        const src = cleanUrl(el.src || el.getAttribute('src') || '');
        if (src) setAttr(attrs, 'data-frame-url', ctx.r.text(src));
        children = null;
      } else if (html && editingHost(el)) {
        if ((el.textContent || '').trim()) setAttr(attrs, 'data-jtf-had-value', '');
        children = null;
      }
      out.push(`<${name}${attrs.map(([n, v]) => ` ${n}="${escAttr(v)}"`).join('')}>`);
      if (!ctx.headDone && (el === ctx.doc.head || (el === ctx.doc.documentElement && !ctx.doc.head))) {
        ctx.headDone = true;
        out.push(ctx.headStart);
      }
      if (html && VOID.has(name)) return;
      // A shadow root, as declarative shadow DOM: the copy shows it when opened, as getHTML() writes it. A closed one is
      // written open, so the copy can be read, and says so.
      const shadow = JTF.dom ? JTF.dom.shadowOf(el) : el.shadowRoot;
      if (shadow) {
        out.push('<template shadowrootmode="open">', shadow.mode === 'closed' ? '<!--closed on the page-->' : '');
        out.push(adoptedStyles(shadow, ctx));
        serializeChildren(shadow.childNodes, ctx, out);
        out.push('</template>');
      }
      if (name === 'style') {
        // CSS-in-JS libraries (emotion, styled-components) insert their rules through the CSSOM, leaving it empty.
        let css = el.textContent || '';
        if (!css.trim()) css = rulesOf(el.sheet);
        css = cleanCss(css, ctx);
        out.push(html ? rawCss(css) : escText(css));
      } else if (children) serializeChildren(children, ctx, out);
      out.push(`</${name}>`);
    } finally {
      [ctx.hide, ctx.blank, ctx.inside, ctx.near, ctx.mute, ctx.worded] = saved;
    }
  }

  /** The smallest element holding all of a question's options. */
  function commonAncestor(nodes) {
    let a = nodes[0] && nodes[0].parentElement;
    while (a && !nodes.every((n) => a.contains(n))) a = a.parentElement;
    return a;
  }

  // On a page whose questions couldn't be read, any of these may hold a private answer.
  const A_CHOICE =
    'select, input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"], [role="switch"]';
  const A_DROPDOWN = '[role="combobox"], [aria-haspopup]';

  const LABELISH = 'label, legend, h1, h2, h3, h4, h5, h6, [role="heading"]';

  /**
   * Where a dropdown shows its answer: its own box (the control and react-select's single value beside its input),
   * grown up to where its question, a heading or another field starts; and, inside the wrapper that holds its
   * label, the box's other siblings (select2's rendered choice after a hidden <select>), never the label itself.
   */
  function shownAnswer(field, others) {
    // (A long question is kept with its middle cut out: "This role requires a UK security clearance … Are you a British…?")
    const parts = withoutAnswer(field)
      .split('…')
      .map(U.normalize)
      .filter((t) => t.length > 1);
    const foreign = (node) => others.some((o) => o !== field.el && node.contains(o));
    const names = namesOf(field.el);
    const asks = (node) => {
      if (names.some((n) => node.contains(n))) return true;
      const said = U.normalize(node.textContent);
      return parts.length > 0 && parts.every((t) => said.includes(t));
    };
    const shown = answersShown(field).flatMap((t) => [t, ...t.split(', ')]).map(U.normalize).filter(Boolean); // prettier-ignore
    // What stands beside the box is its answer when it says so ("Afghan ×"), or when nobody knows what it holds.
    const says = (node) => {
      const said = U.normalize(node.textContent);
      return !said || !shown.length || shown.some((t) => said.includes(t) || t.includes(said));
    };
    let box = field.el;
    let a = field.el.parentElement;
    for (let n = 0; a && n < 5; a = a.parentElement, n++) {
      if (a === a.ownerDocument.body || a.matches('form, fieldset, label, [role="group"], [role="radiogroup"]'))
        return [box];
      if (foreign(a)) return [box];
      if (a.querySelector(LABELISH) || asks(a)) break;
      box = a;
    }
    if (!a) return [box];
    const beside = Array.from(a.children).filter(
      (c) => c !== box && !c.matches(LABELISH) && !c.querySelector(LABELISH) && !foreign(c) && !asks(c) && says(c),
    );
    return [box, ...beside];
  }

  /** What the page's own markup calls a control by: its labels, what aria-labelledby names (not what shows its answer). */
  function namesOf(el) {
    const rootNode = el.getRootNode ? el.getRootNode() : el.ownerDocument;
    const by = (el.getAttribute('aria-labelledby') || '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => rootNode.getElementById && rootNode.getElementById(id));
    const own = el.labels ? Array.from(el.labels) : [];
    // (Of several, the first is the question; the next may be what is shown of its answer, or "Day".)
    const part = (n) => DATE_PART.test(U.normalize(n.textContent));
    return [...own, ...by.filter(Boolean).filter((n, i) => !i || part(n))].filter(
      (n) => !n.contains(el) && !el.contains(n),
    );
  }

  /** Text without an answer that the page repeats in it, as whole words. */
  function without(text, answer, instead) {
    if (!JTF.redact.maySay(text, answer)) return text;
    const words = answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${words}(?![\\p{L}\\p{N}])`, 'giu'), instead);
  }

  const isAnswer = (text) => /[\p{L}\p{N}]/u.test(text) && !JTF.matcher.isPlaceholder(U.normalize(text));

  /**
   * What a control shows of its answer: its value, a list's pick even where the page made it, a dropdown's own text (not
   * its prompt: Workday's "Select One").
   */
  function answersShown(field) {
    const { el, kind } = field;
    const shown = [];
    if (kind === 'select')
      for (const o of el.options || []) if (o.selected && o.value !== '') shown.push(o.text || o.textContent);
    if (/^combo/.test(kind)) shown.push(JTF.dom.textOf(el));
    try {
      shown.unshift(JTF.fill.currentValue(field));
    } catch (err) {
      /* a widget that went away */
    }
    return shown.map((t) => U.cleanLabel(t || '', 300)).filter(isAnswer);
  }

  /**
   * What the page says of a control, without the answer it shows: `text`, by default its accessible name, which can repeat
   * it (Workday's "Veteran Status I am a protected veteran Required"). `least`: how long an answer is that is looked for
   * there ("5" is as likely part of what a note says).
   */
  const withoutAnswer = (field, text = JTF.matcher.questionText(field.desc), instead = ' ', least = 1) =>
    answersShown(field)
      .filter((t) => t.length >= least)
      .reduce((rest, t) => without(rest, t, instead), text)
      .replace(/\s+/g, ' ')
      .trim();

  const CHOICE = /^(select|radio|checkbox(es)?|combo(box)?)$/;

  /**
   * What a field asks (or `text`, another of its names), without an answer its name repeats: an aria-label "National
   * Insurance number QQ123456", a dropdown's button. What its own label says is the question, whatever was typed ("civil
   * partnership", in "Are you married or in a civil partnership?").
   */
  function asked(field, text = JTF.matcher.questionText(field.desc)) {
    const { label, group } = field.desc.signals || {};
    const own = /^combo/.test(field.kind) ? '' : ` ${U.normalize(`${label || ''} ${group || ''}`)} `;
    return answersShown(field)
      .filter((t) => !own.includes(` ${U.normalize(t)} `))
      .reduce((rest, t) => without(rest, t, ' '), text)
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * The choices on the page that are no fields to fill, a group's as one: a step gone by, a list greyed out, a widget's
   * own hidden <select>. Each still holds what was picked. `rest`: as JTF.dom.collect gives them.
   */
  function otherChoices(rest) {
    const groups = [];
    for (const { el, kind } of rest) {
      if (!/^(select|radio|checkbox|combo|combobox)$/.test(kind || '')) continue;
      const by =
        /^(radio|checkbox)$/.test(kind) &&
        (el.name || JTF.dom.closestAcross(el, 'fieldset, [role="radiogroup"], [role="group"]'));
      const group = by && groups.find((g) => g.kind === kind && g.by === by);
      if (group) group.members.push(el);
      else groups.push({ el, kind, by, members: [el] });
    }
    return groups.map(({ el, kind, members }) => {
      const as = kind === 'checkbox' && members.length > 1 ? 'checkboxes' : kind;
      return { el, kind: as, members, desc: JTF.dom.describe(el, as, members) };
    });
  }

  /** What the rules make of these controls by themselves, to tell the private ones: [{ type… } or null]. */
  const typesOf = (list, profile) => {
    const descs = list.map((f) => f.desc);
    return descs.length ? JTF.matcher.plan(descs, profile || null).results : [];
  };

  /**
   * Which elements' picked state the copy leaves out (`state`), and for custom dropdowns their shown text too (`blank`:
   * element -> { shown, label }, the answer and what stands for it). `privacy`: redact.privateFields() of these fields;
   * `els`: other fields' own.
   */
  function privateChoices(doc, fields, privacy, g, els = fields.flatMap((f) => f.members)) {
    const state = new Set();
    const blank = new Map();
    fields.forEach((f, i) => {
      if (!privacy[i] || !CHOICE.test(f.kind)) return;
      for (const m of f.members) state.add(m);
      if (f.kind === 'radio' || f.kind === 'checkboxes') {
        const group = commonAncestor(f.members);
        if (group && !els.some((o) => !f.members.includes(o) && group.contains(o))) state.add(group);
      } else if (f.kind !== 'checkbox') {
        // A dropdown shows its answer: as its own text, or (select2, react-select) in an element beside it. One still on
        // its prompt has none to leave out, and "Select One" is what a bug is reproduced with.
        const answer = { el: f.el, shown: answersShown(f), label: g.labelOf(f), asks: asksOnly(f) };
        const text = f.kind === 'combo' ? JTF.dom.textOf(f.el) : '';
        const prompt = !answer.shown.length && /\p{L}/u.test(text) && !isAnswer(text);
        for (const box of prompt ? [] : shownAnswer(f, els)) blank.set(box, answer);
        // An open menu marks the picked option.
        const ids = `${f.el.getAttribute('aria-controls') || ''} ${f.el.getAttribute('aria-owns') || ''}`;
        for (const id of ids.split(/\s+/).filter(Boolean)) {
          const scope = f.el.getRootNode ? f.el.getRootNode() : doc;
          const list = (scope.getElementById && scope.getElementById(id)) || doc.getElementById(id);
          if (list) state.add(list);
        }
      }
    });
    for (const list of openLists(doc, blank)) state.add(list);
    const lists = fields.map((f, i) => (privacy[i] && f.desc.options ? f.desc.options.map((o) => U.normalize(o.text)) : [])); // prettier-ignore
    return { state, blank, lists };
  }

  const DATE_PART = /^(day|month|year|hours?|minutes?|dd|mm|yy(yy)?|tag|monat|jahr|jour|mois|année)$/;
  /** Does a control's own name say its question and nothing of an answer: its label's words, or none of its choices? */
  function asksOnly({ desc: d, kind }) {
    const { label, group } = d.signals || {};
    const named = [label, group].map((t) => U.normalize(U.cleanLabel(t || ''))).filter(Boolean);
    const options = kind === 'select' ? (d.options || []).map((o) => U.normalize(o.text)).filter(Boolean) : [];
    return (value) => {
      const said = U.normalize(U.cleanLabel(value));
      return (
        named.includes(said) ||
        DATE_PART.test(said) ||
        (options.length > 1 && !options.some((o) => ` ${said} `.includes(` ${o} `)))
      );
    };
  }

  /**
   * The lists that show only a part of a private question's choices: what is left to pick in Choices.js, the three around
   * the picked one that Ant keeps for a screen reader. Which part it is says what was picked. `lists`: each question's.
   */
  function partsOfLists(state, blank, lists) {
    const out = new Set();
    const texts = (list) => Array.from(list.querySelectorAll('[role="option"]')).map((o) => U.normalize(o.textContent)).filter(Boolean); // prettier-ignore
    for (const box of new Set([...state, ...blank.keys()])) {
      const inside = Array.from(box.querySelectorAll('[role="listbox"]'));
      for (const list of box.matches('[role="listbox"]') ? [box, ...inside] : inside) {
        const own = texts(list);
        if (!own.length) continue;
        const beside = U.normalize(Array.from((list.parentElement || list).children).filter((c) => c !== list).map((c) => c.textContent).join(' ')); // prettier-ignore
        const partly = (all) => all.length > own.length && own.every((t) => all.includes(t));
        if (lists.some(partly) || (own.every((t) => beside.includes(t)) && beside.length > own.join(' ').length + 1)) out.add(list); // prettier-ignore
      }
    }
    return out;
  }

  // How a widget marks what is picked in its open list, wherever on the page it draws that.
  const MARKED =
    '[aria-selected="true"], [aria-checked="true"], [data-selected], [data-state="checked"], [class*="selected" i], [class*="highlight" i]';

  /** The lists that mark one of these answers as picked (Ant's, at the end of the page, tied to its box by nothing). */
  function openLists(doc, blank) {
    const answers = new Set([...blank.values()].flatMap((b) => b.shown.flatMap((t) => [t, ...t.split(', ')])).map(U.normalize)); // prettier-ignore
    if (!answers.size) return [];
    const out = [];
    for (const el of JTF.dom.queryAllDeep(doc, MARKED)) {
      const said = U.normalize(el.textContent || el.getAttribute('aria-label') || '');
      if (!answers.has(said)) continue;
      let list = el.closest('[role="listbox"], ul, ol, [role="menu"]') || el.parentElement;
      if (list && list.children.length < 2 && list.parentElement) list = list.parentElement;
      if (list && !/^(body|main|form)$/.test(list.localName)) out.push(list);
    }
    return out;
  }

  /**
   * Where an element is, as a CSS-ish path from the nearest ancestor with an id ("form#apply > div:nth-of-type(3) >
   * input"); " >>> " steps into a shadow root.
   */
  function pathOf(el) {
    const scopes = [];
    for (let node = el; node && node.nodeType === 1;) {
      const segs = [];
      for (let n = node; n; n = n.parentElement) {
        const id = n.getAttribute('id');
        if (id && /^[A-Za-z][\w-]*$/.test(id)) {
          segs.unshift(`${n.localName}#${id}`);
          break;
        }
        const parent = n.parentElement || n.parentNode;
        const same =
          parent && parent.children ? Array.from(parent.children).filter((c) => c.localName === n.localName) : [];
        segs.unshift(same.length > 1 ? `${n.localName}:nth-of-type(${same.indexOf(n) + 1})` : n.localName);
      }
      scopes.unshift(segs.join(' > '));
      const scope = node.getRootNode ? node.getRootNode() : null;
      node = scope && scope.host ? scope.host : null;
    }
    return scopes.join(' >>> ');
  }

  // Validation messages can quote what was typed ("'adaexample.com' is missing an '@'").
  const unquote = (s, instead = '[value]') => String(s || '').replace(/(["'“‘«])[^"'”’»]*(["'”’»])/g, `$1${instead}$2`);
  // A number of five digits or more, however it is parted ("31/12/1990", "QQ 12 34 56 C"), with the letters around it.
  const LONG_NUMBER =
    /(?:(?<![\p{L}\d])\p{Lu}{1,3}\s)?[\p{L}\d]*(?:\d[\s/.-]?){4,}\d[\p{L}\d]*(?:\s\p{Lu}(?![\p{L}\d]))?/gu;

  /**
   * A page's words about a private answer, without it: for the panel and the page map, which keep them. `complaint`: they
   * are a message, which quotes what was typed ("The value '31/12/1990' is not valid for Date of birth."), now or before
   * it was changed, as whatever describes a box marked invalid may be; `instead`: what stands for it.
   */
  function unsaid(field, text, { complaint = isInvalid(field), instead = '…' } = {}) {
    const options = (field.desc.options || []).map((o) => U.cleanLabel(o.text || '', 300)).filter(isAnswer);
    const same = (x, y) => U.normalize(x) === U.normalize(y);
    const picks = [...new Set(answersShown(field).flatMap((t) => [t, ...(CHOICE.test(field.kind) ? t.split(', ') : [])]))]; // prettier-ignore
    const said = ` ${U.normalize(text)} `;
    // ("Such as asthma, dyslexia or epilepsy": naming what you didn't pick too, it is the page's own.)
    const own = !complaint && options.some((o) => !picks.some((t) => same(o, t)) && !/^(yes|no)$/i.test(o.trim()) && said.includes(` ${U.normalize(o)} `)); // prettier-ignore
    let out = complaint ? unquote(text, instead) : text;
    if (!own) out = JTF.redact.withoutAnswers(out, picks, instead, JTF.matcher.questionText(field.desc));
    if (complaint) out = JTF.redact.datesInWords(out).replace(/\[value\]/g, instead);
    out = out.replace(LONG_NUMBER, instead);
    const marks = out.split(instead).join('');
    return /[\p{L}\p{N}]/u.test(marks) ? out : '';
  }

  // prettier-ignore
  const VALIDITY = [
    'valueMissing', 'typeMismatch', 'patternMismatch', 'tooLong', 'tooShort', 'rangeUnderflow', 'rangeOverflow',
    'stepMismatch', 'badInput', 'customError',
  ];

  const attr = (m, a) => (m.getAttribute && m.getAttribute(a)) || '';

  /** required, aria-required, or a mark on its label ("First Name *"): see dom.isRequired. */
  const isRequired = (field) => JTF.dom.isRequired(field);

  /** Does the page mark any of the field's controls invalid (aria-invalid)? */
  const isInvalid = (field) => (field.members || []).some((m) => !/^(|false)$/.test(attr(m, 'aria-invalid')));

  /** The browser's own checks the control fails ("valueMissing", "typeMismatch"…). */
  const validityOf = (el) => (el.validity ? VALIDITY.filter((k) => el.validity[k]) : []);

  /** What the developer needs to know about one field: never its value, only whether it has one. `r`: what redacts. */
  function fieldInfo(field, res, r) {
    const { el, desc } = field;
    const s = desc.signals || {};
    let hasValue = null;
    try {
      hasValue = !!JTF.fill.hasValue(field);
    } catch (err) {
      /* a widget that went away */
    }
    const options = desc.options ? desc.options.map((o) => r.text(U.cleanLabel(o.text, 200))) : null;
    return {
      kind: field.kind,
      question: r.text(U.cleanLabel(asked(field), 300)),
      section: r.text(U.cleanLabel(s.section || '', 120)),
      type: (res && res.type) || null,
      index: (res && res.index) || 0,
      part: (res && res.part) || null,
      inputType: desc.inputType,
      autocomplete: desc.autocomplete || '',
      options: options ? options.slice(0, 50) : null,
      optionCount: options ? options.length : null,
      hasValue,
      // What the last fill's rules left it as ("filled", "nomatch", "missing", "left"…): never a value.
      outcome: root.__jtf && root.__jtf.outcome ? root.__jtf.outcome(field) : null,
      required: isRequired(field),
      invalid: isInvalid(field),
      validity: validityOf(el),
      validationMessage: r.text(withoutAnswer(field, unquote(el.validationMessage), '[value]')),
      path: r.ident(pathOf(el)),
    };
  }

  /** What the copy leaves out of the page's fields, and of its other choices, hidden and greyed-out ones. */
  function withheldBy(doc, { fields = [], others = [] }, g) {
    const shown = privateChoices(doc, fields, g.privacy.fields, g);
    const els = [...fields, ...others].flatMap((f) => f.members);
    const kept = privateChoices(doc, others, g.privacy.others, g, els);
    const state = new Set([...shown.state, ...kept.state]);
    const blank = new Map([...shown.blank, ...kept.blank]);
    return { state, blank, mute: partsOfLists(state, blank, [...shown.lists, ...kept.lists]) };
  }

  /**
   * The redacted copy of `doc`, as HTML from <html> to </html>, with a <meta charset>, the CSP above and a <base>
   * pointing at the page (so its style sheets load when the file is opened) at the top of its <head>.
   * opts: { profile, files: [{ which, name }] } — what to redact; fields/results from a scan (else none withheld), and
   * others/otherResults: the choices it keeps that are no fields; `given`: what given.read() made of them. `unread`: the
   * scan failed, so no choice says what is picked.
   */
  function serialize(doc, opts) {
    const g = opts.given || JTF.given.read(doc, opts);
    const r = { text: g.say, ident: g.redact.ident, strict: g.redact.strict };
    const href = opts.url || doc.baseURI || doc.URL || '';
    const base = /^(https?|file|ftp):/.test(href) ? r.text(cleanUrl(href)) : '';
    const ctx = {
      doc,
      g,
      r,
      hide: false,
      blank: null,
      inside: false,
      near: null,
      mute: false,
      headDone: false,
      withheld: withheldBy(doc, opts, g),
      unread: !!opts.unread,
      headStart: '',
    };
    ctx.headStart =
      '<meta charset="utf-8">' +
      `<meta http-equiv="Content-Security-Policy" content="${escAttr(CSP)}">` +
      (base ? `<base href="${escAttr(base)}">` : '') +
      adoptedStyles(doc, ctx);
    const out = [];
    if (doc.documentElement) serializeElement(doc.documentElement, ctx, out);
    return out.join('');
  }

  /**
   * Everything a bug report needs from this frame: { url, host, title, html, fields, fillTrace }. `host` is for
   * the background to find saved logins to redact; it isn't written to the file.
   * payload: { profile, files: [{ which, name }] }.
   */
  function capture(doc, payload) {
    const { profile, files } = payload || {};
    let fields = [];
    let results = [];
    let others = [];
    let otherResults = [];
    let scanError = null;
    try {
      const rest = [];
      fields = JTF.dom.collect(doc, { rest });
      results = JTF.matcher.plan(
        fields.map((f) => f.desc),
        profile,
      ).results;
      others = otherChoices(rest);
      otherResults = typesOf(others, profile);
    } catch (err) {
      scanError = String((err && err.message) || err);
    }
    const g = JTF.given.read(doc, { fields, results, others, otherResults, profile, files });
    const r = { text: g.say, ident: g.redact.ident };
    const view = doc.defaultView || root;
    const href = (view.location && view.location.href) || doc.URL || '';
    const out = {
      url: r.text(cleanUrl(href)),
      host: (view.location && view.location.hostname) || '',
      title: r.text(U.cleanLabel(doc.title || '', 300)),
      html: serialize(doc, { given: g, fields, others, unread: !!scanError }),
      fields: fields.map((f, i) => fieldInfo(f, results[i], r)),
      fillTrace: trace.map((t) =>
        Object.assign({}, t, {
          at: new Date(t.at).toISOString(),
          question: r.text(t.question),
          reason: t.reason ? r.text(unquote(t.reason)) : null,
          path: r.ident(t.path),
        }),
      ),
    };
    if (scanError) out.scanError = scanError;
    return out;
  }

  // The page map (content/pagemap.js) shares how a field's required, invalid and private state is read.
  JTF.snapshot = {
    capture,
    serialize,
    cleanUrl,
    pathOf,
    note,
    trace,
    unquote,
    shownAnswer,
    withoutAnswer,
    unsaid,
    LONG_NUMBER,
    asked,
    typesOf,
    isRequired,
    isInvalid,
    validityOf,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
