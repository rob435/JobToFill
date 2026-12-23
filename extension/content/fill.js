/*
 * JobToFill — writes values into the page in a way frameworks notice:
 * native value setters + input/change events (React, Vue, Angular), real
 * clicks for radios/checkboxes, DataTransfer for file inputs, and a
 * type-then-pick routine for custom dropdowns (react-select, Workday, …).
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const M = () => JTF.matcher;
  const dom = () => JTF.dom;

  const HIGHLIGHT = 'rgba(124, 92, 255, 0.95)';
  // Answers the AI wrote: a different colour, so they stand out for review.
  const AI_HIGHLIGHT = 'rgba(234, 145, 12, 0.95)';
  // What the page didn't keep or turned down, for you to look at.
  const CHECK_HIGHLIGHT = 'rgba(220, 38, 38, 0.95)';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* --------------------------------------------------------------- events */

  function fire(el, type) {
    el.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
  }

  const KEY_CODES = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, Backspace: 8, Tab: 9 };

  /** What a key press says about itself, legacy keyCode included (widgets that still read e.keyCode === 13). */
  function keyInit(k) {
    const code = KEY_CODES[k] ? k : /^\d$/.test(k) ? 'Digit' + k : /^[a-z]$/i.test(k) ? 'Key' + k.toUpperCase() : '';
    const keyCode = KEY_CODES[k] || (/^[a-z\d]$/i.test(k) ? k.toUpperCase().charCodeAt(0) : 0);
    return { key: k, code, keyCode, which: keyCode, bubbles: true, cancelable: true, composed: true };
  }

  function key(el, k) {
    for (const type of ['keydown', 'keyup']) el.dispatchEvent(new KeyboardEvent(type, keyInit(k)));
  }

  // A button that is part of a field's own widget: a list, its rows, a tick box. A press on it is an answer.
  const ANSWERS = ['combobox', 'listbox', 'option', 'checkbox', 'radio', 'switch'].map((r) => `[role="${r}"]`).join();

  /**
   * Would a click here send the form: on, or inside, a <button> of no type (or type="submit") in a form, or a submit or
   * image input? An upload dialog's bare <button>Cancel</button> or its "Upload File" submits the whole application
   * around it. A widget's own row or box (<button role="option"><span>Yes</span></button>) is pressed all the same, as
   * nothing is sent while the fill presses (see unsent).
   */
  function submits(el) {
    const b = el && el.closest && el.closest('button, input');
    return !!b && !!b.form && (b.type === 'submit' || b.type === 'image') && !b.matches(ANSWERS);
  }

  /** Make a press, and let no form go by it, whatever the button's type or the page's own handlers say. */
  function unsent(el, press) {
    const stop = (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    // (A form in a shadow root keeps its submit event to itself.)
    const roots = new Set([el.ownerDocument.defaultView, el.getRootNode()]);
    for (const root of roots) root.addEventListener('submit', stop, true);
    try {
      press();
    } finally {
      for (const root of roots) root.removeEventListener('submit', stop, true);
    }
  }

  /**
   * Click like a mouse. Every click the fill makes goes through here, and none ever lands on a control that sends its
   * form (see submits): false then, and nothing is clicked.
   */
  function pointerClick(el) {
    if (submits(el)) return false;
    const view = el.ownerDocument.defaultView;
    const rect = el.getBoundingClientRect();
    const init = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view,
      button: 0,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    };
    // With a click count, as a mouse's: a click with none (detail 0) is what Enter on a button makes, and BambooHR's
    // menu buttons leave those to their keyboard handling. No pointerType: Radix Select takes a "mouse" pointerdown
    // as a press-and-drag that picks on release, and a click from anything else as a plain click.
    const mouse = { ...init, detail: 1 };
    el.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }));
    el.dispatchEvent(new MouseEvent('mousedown', { ...mouse, buttons: 1 }));
    el.dispatchEvent(new PointerEvent('pointerup', init));
    el.dispatchEvent(new MouseEvent('mouseup', mouse));
    unsent(el, () => el.dispatchEvent(new MouseEvent('click', mouse)));
    return true;
  }

  function nativeSetter(el) {
    const view = el.ownerDocument.defaultView;
    const proto =
      el.localName === 'textarea'
        ? view.HTMLTextAreaElement.prototype
        : el.localName === 'select'
          ? view.HTMLSelectElement.prototype
          : view.HTMLInputElement.prototype;
    return Object.getOwnPropertyDescriptor(proto, 'value').set;
  }

  function setNativeValue(el, value) {
    nativeSetter(el).call(el, value);
  }

  function typeValue(el, value) {
    el.dispatchEvent(new FocusEvent('focus'));
    el.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    setNativeValue(el, value);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value }));
    enterDate(el, value);
    fire(el, 'change');
    el.dispatchEvent(new FocusEvent('blur'));
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
    fitMask(el, value);
  }

  /**
   * Press Enter on a date typed into a combobox over a calendar: Fillout's takes it only then, as a person's keyboard
   * gives it. Left without, it shows the date and says "Field is required". (No form goes by it: see unsent.)
   */
  function enterDate(el, value) {
    if (el.getAttribute('role') !== 'combobox' || el.getAttribute('aria-haspopup') !== 'dialog') return;
    if (/^\d[\d\s./-]*\d$/.test(value)) unsent(el, () => key(el, 'Enter'));
  }

  /**
   * A box with a fixed pattern (an input mask such as "(999) 999-9999") that kept only the first digits of an
   * international number ("(141) 555-5010" from "+1 415 555 0100") has room for the national number alone: it gets
   * the number's last digits, as many as it holds.
   */
  function fitMask(el, value) {
    if (el.localName !== 'input' || !/^\+\d[\d\s().-]*$/.test(value)) return;
    const typed = value.replace(/\D/g, '');
    const kept = String(el.value || '').replace(/\D/g, '');
    if (!kept || kept.length >= typed.length || !typed.startsWith(kept)) return;
    // Emptied first: a mask reads a new value as an edit of the one it shows.
    typeValue(el, '');
    typeValue(el, typed.slice(-kept.length));
  }

  /** Focus and leave a control the way a person's pick does: forms that check a field on blur check it then. */
  function focusIn(el) {
    el.dispatchEvent(new FocusEvent('focus'));
    el.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
  }
  function focusOut(el) {
    el.dispatchEvent(new FocusEvent('blur'));
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
  }

  /**
   * A box that only takes keys: Workday's date spin buttons ("YYYY") put back a value set from script, and a date in
   * parts that aren't inputs (MUI X's and React Aria's "MM/DD/YYYY" spans) has no value to set at all.
   */
  const takesKeys = (el) =>
    el.getAttribute('role') === 'spinbutton' ||
    /^dateSection/.test(el.getAttribute('data-automation-id') || '') ||
    !!datePartsOf(el);

  const datePartsOf = (el) => (el.localName === 'input' || el.localName === 'textarea' ? null : dom().dateSegments(el));

  // A date being typed into its parts, by field: closePopups waits for it (typeKeys can't be awaited by its callers).
  const typing = new WeakMap();

  /** One key into a contenteditable part: the widget takes it itself (React Aria, on beforeinput), else it is typed in. */
  function typeChar(target, ch) {
    const doc = target.ownerDocument;
    const init = keyInit(ch);
    const down = new KeyboardEvent('keydown', init);
    target.dispatchEvent(down);
    if (!down.defaultPrevented) {
      target.dispatchEvent(new KeyboardEvent('keypress', Object.assign({}, init, { charCode: ch.charCodeAt(0) })));
      const before = new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        composed: true,
        inputType: 'insertText',
        data: ch,
      });
      if (target.dispatchEvent(before)) {
        // Over what the part shows ("MM"), which the widget selects when the part gets focus.
        const range = doc.createRange();
        range.selectNodeContents(target);
        doc.getSelection().removeAllRanges();
        doc.getSelection().addRange(range);
        if (!doc.execCommand('insertText', false, ch)) {
          target.textContent = ch;
          target.dispatchEvent(
            new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: ch }),
          );
        }
      }
    }
    target.dispatchEvent(new KeyboardEvent('keyup', init));
  }

  /**
   * Type a date into its parts like a person: focus each part ("MM", "DD", "YYYY") and type its digits, giving the
   * widget time to re-render between keys: an MUI X field keeps which part is being typed, and the keys typed so far,
   * in React state, so keys sent back to back would all be read against the state before the first. `text` is the
   * date written in the parts' order ("06/14/2027", dom.js gives the field that format). Resolves to whether every part
   * shows what was typed.
   */
  async function typeParts({ box, parts }, text) {
    const runs = String(text)
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
    if (runs.length !== parts.length) return false;
    const doc = box.ownerDocument;
    for (let i = 0; i < parts.length; i++) {
      parts[i].focus({ preventScroll: true });
      await sleep(20);
      for (const ch of runs[i]) {
        // Keys go where the focus is: a widget that moves on to the next part by itself has it there.
        const active = dom().deepActiveElement(doc);
        typeChar(active && parts.includes(active) ? active : parts[i], ch);
        await sleep(20);
      }
    }
    const active = dom().deepActiveElement(doc);
    if (active && box.contains(active)) active.blur();
    await sleep(20);
    return parts.every((p, i) => p.textContent.trim() === runs[i]);
  }

  /** What a date in parts shows ("06/14/2027"), '' while each part shows its placeholder ("MM"), null for other boxes. */
  function partsValue(el) {
    const found = datePartsOf(el);
    if (!found) return null;
    const filled = (p) =>
      /\d/.test(p.textContent) ||
      (p.hasAttribute('aria-valuenow') && !/^empty$/i.test(p.getAttribute('aria-valuetext') || ''));
    return found.parts.some(filled) ? found.parts.map((p) => p.textContent.trim()).join('/') : '';
  }

  /**
   * Type `text` key by key: each key goes to the widget first, and only when it doesn't take the key itself is the
   * character inserted the way the browser does. Falls back to typeValue when the box still disagrees. A date in parts
   * is typed part by part (typeParts), which takes a while: that returns a promise.
   */
  function typeKeys(el, text) {
    const found = datePartsOf(el);
    if (found) {
      const done = typeParts(found, text);
      typing.set(el, done);
      return done;
    }
    const doc = el.ownerDocument;
    el.focus({ preventScroll: true });
    el.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    if (el.select) el.select();
    // The browser types into whatever has the focus, and a widget may move it: Workday's date box gives it to the year
    // once a month is typed in full, and back to the year whenever it redraws while the year is the part selected.
    const focused = () => dom().deepActiveElement(doc) === el;
    for (const ch of text) {
      const init = keyInit(ch);
      const down = new KeyboardEvent('keydown', init);
      el.dispatchEvent(down);
      if (!down.defaultPrevented) {
        // A mask that takes the key on keypress puts the character in itself (and says so by cancelling it).
        const press = new KeyboardEvent('keypress', Object.assign({}, init, { charCode: ch.charCodeAt(0) }));
        el.dispatchEvent(press);
        if (!press.defaultPrevented && !(focused() && doc.execCommand('insertText', false, ch))) {
          setNativeValue(el, el.value + ch);
          el.dispatchEvent(
            new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: ch }),
          );
        }
      }
      el.dispatchEvent(new KeyboardEvent('keyup', init));
    }
    if (el.value !== text && !textTook(el, text)) return typeValue(el, text);
    enterDate(el, text);
    fire(el, 'change');
    el.blur();
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
  }

  /**
   * A paste event carrying `data` ({ 'text/plain': …, 'text/html': … }). Firefox ignores the standard
   * `clipboardData` and takes its own `dataType` and `data` instead (one type only): it gets the plain text that way.
   */
  function pasteEvent(data) {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(data)) transfer.setData(type, value);
    const init = { clipboardData: transfer, bubbles: true, cancelable: true, composed: true };
    const event = new ClipboardEvent('paste', init);
    if (event.clipboardData && event.clipboardData.getData('text/plain') === data['text/plain']) return event;
    return new ClipboardEvent('paste', Object.assign(init, { dataType: 'text/plain', data: data['text/plain'] }));
  }

  /** Paste `text` over what the box holds: masks and editors that ignore a set value often take a paste. */
  function pasteText(el, text) {
    const doc = el.ownerDocument;
    el.focus({ preventScroll: true });
    el.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    if (el.select) el.select();
    const paste = pasteEvent({ 'text/plain': text });
    el.dispatchEvent(paste);
    // Nobody took the paste: the browser would insert it.
    if (!paste.defaultPrevented && !doc.execCommand('insertText', false, text)) {
      setNativeValue(el, text);
      el.dispatchEvent(
        new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertFromPaste', data: text }),
      );
    }
    fire(el, 'change');
    el.blur();
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
  }

  /* ------------------------------------------------------ rich-text editors */

  const isEditable = (el) => el.isContentEditable && el.localName !== 'input' && el.localName !== 'textarea';
  /** What a box holds: an input's value, an editor's text. */
  const textIn = (el) => {
    const parts = partsValue(el);
    if (parts != null) return parts;
    return isEditable(el) ? el.innerText || el.textContent || '' : el.value || '';
  };

  function selectAllIn(el) {
    el.focus({ preventScroll: true });
    const doc = el.ownerDocument;
    const range = doc.createRange();
    range.selectNodeContents(el);
    const selection = doc.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    // Editors follow the selection on selectionchange, which the browser only sends later: send it now, so what
    // comes next replaces everything rather than going in where the cursor was.
    doc.dispatchEvent(new Event('selectionchange'));
  }

  const escapeHtml = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  /** Paste into an editor, paragraphs as paragraphs: Quill, ProseMirror, Lexical and CKEditor all read a paste. */
  function pasteRich(el, text) {
    selectAllIn(el);
    const html = text
      .split(/\n/)
      .map((line) => `<p>${escapeHtml(line) || '<br>'}</p>`)
      .join('');
    const paste = pasteEvent({ 'text/plain': text, 'text/html': html });
    el.dispatchEvent(paste);
    // A plain contenteditable ignores a paste from script: type it in instead.
    if (!paste.defaultPrevented) insertRich(el, text);
    else el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
  }

  /** Type into an editor the way the browser does, a paragraph at a time (each one an input the editor sees). */
  function insertRich(el, text) {
    const doc = el.ownerDocument;
    selectAllIn(el);
    if (textIn(el).trim()) {
      // Editors clear a selection on Backspace (Lexical ignores the delete command); a bare box on delete.
      const back = new KeyboardEvent('keydown', keyInit('Backspace'));
      el.dispatchEvent(back);
      if (!back.defaultPrevented) doc.execCommand('delete');
    }
    text.split(/\n/).forEach((line, i) => {
      if (i) doc.execCommand('insertParagraph');
      if (line) doc.execCommand('insertText', false, line);
    });
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
  }

  const contactAddress = (s) => /^(?:[^\s@]+@[^\s@]+|https?:\/\/\S+)$/i.test(String(s || '').trim());

  // Letters and digits only: what a mask's spaces, brackets and dashes don't change.
  const bare = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '');

  /**
   * Did the box take `want`? Exactly, or reshaped by a mask ("+1 415 555 0100" shown as "(415) 555-0100"), or cut
   * to the box's length. A box left empty, put back as it was, or holding only the first key or two did not.
   */
  function textTook(el, want, strict) {
    const have = textIn(el);
    if (have === want) return true;
    // Punctuation, a missing suffix and a duplicated paste change a contact address. The loose mask
    // comparison below would accept both ada@example.c and adaexample.com as ada@example.com.
    if (contactAddress(want)) return have.trim().toLowerCase() === want.trim().toLowerCase();
    if (strict) {
      // Every digit, or all but a dialling code the widget moved into its own country picker; never just the first.
      const a = have.replace(/\D/g, '');
      const b = want.replace(/\D/g, '');
      return a === b || (a.length >= 7 && b.endsWith(a));
    }
    const a = bare(have);
    const b = bare(want);
    if (!a || !b) return !a && !b;
    if (a === b) return true;
    // A spin button holds the number, not how it was typed: Workday's month box holds "3" for "03" (its display
    // draws "03").
    if (el.getAttribute('role') === 'spinbutton' && /^\d+$/.test(a) && /^\d+$/.test(b)) return Number(a) === Number(b);
    // An editor may tidy what it took (quotes, spaces): the same start and about the same length, never twice over.
    if (isEditable(el)) return Math.abs(a.length - b.length) <= 0.1 * b.length && a.slice(0, 40) === b.slice(0, 40);
    return a.length >= 0.6 * b.length && (b.includes(a) || a.includes(b));
  }

  /**
   * The ways to write text into a box, the cheapest first: the value set from script (React, Vue, Angular all see
   * it), then real key presses (spin buttons, masks that build the value key by key), then a paste.
   */
  function writeWays(el) {
    // A date in parts only takes keys, one part after the other.
    if (datePartsOf(el)) return [typeKeys];
    if (isEditable(el)) return [pasteRich, insertRich];
    return takesKeys(el) ? [typeKeys, typeValue, pasteText] : [typeValue, typeKeys, pasteText];
  }

  // The way that boxes marked "MM/YYYY" (or whatever their placeholder is) kept their text, by document: Workable's
  // masked dates take keys alone, so each after the first is typed at once, and gone into once.
  const waysKept = new WeakMap();

  // el -> every text written into it, and what the page made of each: JobToFill's own, whatever the box holds now.
  const triedIn = new WeakMap();

  /**
   * Write `text` the first way the box keeps it; resolves to that way's index, or -1 when none did. An editor that
   * applies a paste a moment later (Lexical) is given that moment before the next way is tried on top of it.
   */
  async function writeText(el, text, strict) {
    const ways = writeWays(el);
    const kept = waysKept.get(el.ownerDocument) || new Map();
    waysKept.set(el.ownerDocument, kept);
    const like = el.placeholder ? `${el.placeholder}|${el.className}` : '';
    const first = Math.min(kept.get(like) || 0, ways.length - 1);
    const mine = triedIn.get(el) || new Set();
    triedIn.set(el, mine.add(text));
    for (const i of [first, ...ways.keys()].filter((n, k) => !k || n !== first)) {
      await ways[i](el, text);
      mine.add(valueIn(el));
      if (isEditable(el)) for (let waited = 0; waited < 200 && !textTook(el, text); waited += 25) await sleep(25);
      if (!textTook(el, text, strict)) continue;
      if (like) kept.set(like, i);
      return i;
    }
    return -1;
  }

  // el -> the answer a box kept nothing of, however it was written ("Yes." in a box that takes figures only).
  const refusedIn = new WeakMap();
  const digits = (t) => String(t).replace(/\D/g, '');

  /** Is what the box holds only the figures of an answer in words: "." of "Yes.", "20162020" of "2016 to 2020"? */
  function onlyFigures(el, text) {
    const left = textIn(el);
    if (!left.trim() || isEditable(el)) return false;
    return !bare(left) || (/\p{L}/u.test(text) && !/\p{L}/u.test(left) && digits(left) === digits(text));
  }

  /** The one number an answer in words gives ("3" of "3rd year", "30000" of "£30,000 a year"), or ''. */
  function itsNumber(text) {
    const all = /[\p{L}\p{Sc}]/u.test(text) ? text.match(/\d[\d,]*(?:\.\d+)?/g) || [] : [];
    return all.length === 1 ? all[0].replace(/,/g, '') : '';
  }

  // "1st" is no GPA of 1, nor "2:1" one of 2.1.
  const isGrade = (v) => !!v && /^(class|grade)$/.test(v.kind);

  /** Note whether the box kept its answer; the figures it made of one in words say something else, so they go. */
  function noteKept(el, text, kept) {
    if (kept) return void refusedIn.delete(el);
    const left = textIn(el);
    if (!bare(text) || (left.trim() && !onlyFigures(el, text))) return;
    refusedIn.set(el, text);
    if (left) typeValue(el, '');
  }

  // Boxes that turned an answer down for not being a number: Paylocity's "Must be a numeric value" of a GPA of "2:1".
  const figuresOnly = new WeakSet();
  const NUMERIC = /\bnumeric\b|\bmust be a (valid )?number\b|\bonly (numbers|digits)\b|\b(numbers|digits) only\b/;
  const isNumber = (text) => /^\s*[-+]?[\d., ]*\d[\d., ]*%?\s*$/.test(text);

  /**
   * An answer the page says must be a number, and that isn't one: the number in it ("3" of "3 years"), else taken out, as
   * it would only stop the form being sent. True when nothing is left of it.
   */
  async function clearUnfit(el, text, said, v) {
    if (!NUMERIC.test(JTF.util.normalize(said)) || isNumber(text)) return false;
    if (!isGrade(v) && itsNumber(text) && (await writeText(el, itsNumber(text))) >= 0) {
      await sleep(150);
      if (!complaint(el)) return false;
    }
    figuresOnly.add(el);
    refusedIn.set(el, text);
    await writeText(el, '');
    return true;
  }

  /* ------------------------------------------------------- will it pass? */

  const PATTERN_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password']);

  /**
   * Would the box's own rules accept `s`: its pattern, length limits and type? (The browser compiles a pattern with
   * the v flag and ignores one that doesn't compile; so does this.)
   */
  function fits(el, s) {
    if (el.localName !== 'input' && el.localName !== 'textarea') return true;
    if (el.maxLength > 0 && s.length > el.maxLength) return false;
    if (el.minLength > 0 && s.length < el.minLength) return false;
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (type === 'email' && !/^[^\s@]+@[^\s@]+$/.test(s)) return false;
    if (type === 'url' && !/^[a-z][a-z\d+.-]*:\S+$/i.test(s)) return false;
    if (type === 'number' && !Number.isFinite(Number(s))) return false;
    const pattern = el.getAttribute('pattern');
    if (pattern && PATTERN_TYPES.has(type)) {
      try {
        if (!new RegExp(`^(?:${pattern})$`, 'v').test(s)) return false;
      } catch (err) {
        /* not a pattern the browser would use either */
      }
    }
    return true;
  }

  const ERROR_TEXT =
    /\b(invalid|not valid|valid (\w+ )*(number|email|date|address|url|link|format|value|phone|postcode|zip)|format|must|should|required|please (enter|provide|use|select|choose|fill)|incorrect|not allowed|too (short|long)|at least|no more than|only (digits|numbers|letters)|enter a|doesn t match|does not match)\b/;
  // More of what an error-styled message says: "can't be blank", "Please answer this question", "Error: …".
  const PROBLEM_TEXT =
    /\b(error|can t be (blank|empty)|cannot be (blank|empty)|please (complete|answer)|is missing|not (a )?valid|try again)\b/;
  // "Field is required" over a box that shows its text: the page never heard it typed, however it is written.
  const UNHEARD = /\b(required|can t be (blank|empty)|cannot be (blank|empty)|is missing)\b/;
  const ERROR_CLASS =
    /\b(error|invalid|danger|is-invalid|has-error|feedback|validation|warning)\b|--error|__error|-error\b/i;

  // Workday marks a field's message by its automation id ("errorMessage", "inputAlert"), not a class.
  const ERROR_ID = /error|alert|invalid/i;
  const errorNode = (n) =>
    ERROR_CLASS.test(dom().marksOf(n)) || ERROR_ID.test(n.getAttribute('data-automation-id') || '');
  // Workable's classes are hashes: its message is named by its id alone (<span id="phone_error">The phone number is invalid.</span>).
  const NAMED_ERROR = /(^|[_-])(error|invalid)([_-]|$)|[a-z]Error$/;

  /** The notes in a box's row that is itself marked as in error. */
  function notesIn(row, el) {
    if (!dom().ERROR_ROW.test(dom().marksOf(row))) return [];
    return Array.from(row.querySelectorAll('div, p, span, small, li'))
      .filter((n) => !n.children.length && !n.contains(el) && !n.closest('label, button') && dom().isVisible(n))
      .map((n) => dom().textOf(n));
  }

  /**
   * True when Constraint Validation reports a genuine mismatch: ignores patternMismatch caused by an empty
   * pattern="" attribute (Shopify PCI's "Name on card" iframe, where empty pattern fails every non-empty string).
   */
  function hasRealValidityError(el) {
    const v = el && el.validity;
    if (!v || v.valid || v.valueMissing) return false;
    if (v.patternMismatch && el.getAttribute('pattern') === '') {
      return !!(
        v.typeMismatch ||
        v.tooLong ||
        v.tooShort ||
        v.rangeUnderflow ||
        v.rangeOverflow ||
        v.stepMismatch ||
        v.badInput ||
        v.customError
      );
    }
    return true;
  }

  /**
   * What the page says is wrong with a box, if anything: its own validity (pattern, type, length), else the error
   * message it points to (aria-errormessage, aria-describedby) or shows beside it ("Please enter a valid phone
   * number"). A form that only says "Required" before it is filled has nothing to say about what was written.
   */
  function complaint(el) {
    if (!el || !el.isConnected) return '';
    if (hasRealValidityError(el)) return el.validationMessage || 'not accepted';
    const said = [];
    for (const attr of ['aria-errormessage', 'aria-describedby']) {
      for (const id of (el.getAttribute(attr) || '').split(/\s+/).filter(Boolean)) {
        const rootNode = el.getRootNode && el.getRootNode();
        const ref =
          (rootNode && rootNode.getElementById && rootNode.getElementById(id)) ||
          (el.ownerDocument && el.ownerDocument.getElementById && el.ownerDocument.getElementById(id)) ||
          null;
        if (ref && dom().isVisible(ref)) said.push(dom().textOf(ref));
      }
    }
    // Error text in the box's own row: up to where other fields start (crossing shadow roots).
    for (let a = dom().parentOf(el), i = 0; a && i < 4; a = dom().parentOf(a), i++) {
      if (
        Array.from(a.querySelectorAll('input:not([type="hidden"]), select, textarea')).some(
          (c) => c !== el && !dom().containsAcross(c, el),
        )
      )
        break;
      for (const n of a.querySelectorAll('[role="alert"], [aria-live="assertive"], [class], [data-automation-id]')) {
        if (dom().containsAcross(n, el) || (n.getAttribute('role') !== 'alert' && !errorNode(n))) continue;
        if (n.querySelector('input, select, textarea') || !dom().isVisible(n)) continue;
        said.push(dom().textOf(n));
      }
      said.push(...notesIn(a, el));
    }
    const text = said.map((t) => JTF.util.cleanLabel(t, 160)).find((t) => ERROR_TEXT.test(JTF.util.normalize(t)));
    if (text) return text;
    return el.getAttribute('aria-invalid') === 'true' ? 'marked invalid' : '';
  }

  /**
   * What the page says is wrong with a box, read strictly (for "Apply for me" and the check after a fill): only what a
   * page shows as an error counts, never a box's help ("Please enter your phone number" under it). Its own validity
   * (a pattern, a type, a length; not "required", which the check reads itself), else a message it is marked by:
   * aria-invalid, aria-errormessage, an error-styled or alert node it points to or that stands in its row (Workday's
   * data-automation-id="errorMessage"). '' when nothing says so.
   */
  function problemOf(el) {
    if (!el || !el.isConnected) return '';
    const v = el.validity;
    if (v && !v.valid && !v.valueMissing && !v.customError) return el.validationMessage || 'not accepted';
    const marked = el.getAttribute('aria-invalid') === 'true';
    const root = el.getRootNode();
    const byId = (id) => (root.getElementById ? root.getElementById(id) : null);
    const said = [];
    for (const id of (el.getAttribute('aria-errormessage') || '').split(/\s+/).filter(Boolean)) {
      const ref = byId(id);
      if (ref && dom().isVisible(ref)) said.push(dom().textOf(ref));
    }
    for (const id of (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean)) {
      const ref = byId(id);
      if (!ref || !dom().isVisible(ref)) continue;
      const errorish =
        NAMED_ERROR.test(id) ||
        [ref, ...ref.querySelectorAll('[class], [role], [data-automation-id]')].some(
          (n) => n.getAttribute('role') === 'alert' || errorNode(n),
        );
      if (errorish || marked) said.push(dom().textOf(ref));
    }
    for (let a = el.parentElement, i = 0; a && i < 4; a = a.parentElement, i++) {
      if (Array.from(a.querySelectorAll('input:not([type="hidden"]), select, textarea')).some((c) => c !== el)) break;
      for (const n of a.querySelectorAll('[role="alert"], [aria-live="assertive"], [class], [data-automation-id]')) {
        if (n.contains(el) || (n.getAttribute('role') !== 'alert' && !errorNode(n))) continue;
        if (n.querySelector('input, select, textarea') || !dom().isVisible(n)) continue;
        said.push(dom().textOf(n));
      }
      said.push(...notesIn(a, el));
    }
    if (v && v.customError && el.validationMessage) said.push(el.validationMessage);
    const text = said
      .map((t) => JTF.util.cleanLabel(t, 160))
      .find((t) => ERROR_TEXT.test(JTF.util.normalize(t)) || PROBLEM_TEXT.test(JTF.util.normalize(t)));
    if (text) return text;
    return marked ? 'marked invalid' : '';
  }

  /** Has the person changed this box, before JobToFill was in the page too? The browser remembers that much. */
  function editedByHand(el) {
    try {
      return el.matches(':user-valid, :user-invalid');
    } catch (err) {
      return false; // Chrome before 119
    }
  }

  /** Checked state of a native radio/checkbox or an ARIA one (role="radio", aria-pressed buttons). */
  function isChecked(el) {
    if (el.localName === 'input') return el.checked;
    return dom().isChosen(el);
  }

  /**
   * Toggle a native or ARIA radio/checkbox without firing contradictory event storms (Rippling React #185):
   * yield one microtask after the primary click so React 18/19 controlled state commits before any fallback runs.
   */
  async function setChecked(el, checked) {
    if (!enabledRow(el) || isChecked(el) === checked) return;
    if (el.localName !== 'input') {
      pointerClick(el);
      await Promise.resolve();
      if (enabledRow(el) && isChecked(el) !== checked) key(el, ' ');
      return;
    }
    unsent(el, () => el.click());
    await Promise.resolve();
    if (enabledRow(el) && el.checked !== checked) {
      el.checked = checked;
      fire(el, 'input');
      fire(el, 'change');
    }
  }

  /* ---------------------------------------------------------- has a value? */

  const isRealText = (t) => {
    const s = String(t || '').trim();
    return !!s && !M().isPlaceholder(JTF.util.normalize(s));
  };

  // What the page had chosen already and a fill found to be your answer: a list's option, a radio button. It looks like
  // the page's default still, and a check would ask for it again (Pinpoint's required "Country code", on "United
  // Kingdom (+44)" from the start).
  const settled = new WeakMap();
  const optionSays = (opt) => (opt ? `${opt.value}\n${JTF.util.normalize(opt.text)}` : '');

  function isUntouchedSelect(el) {
    // A list that takes several starts with none chosen, its first option included.
    if (el.multiple) return Array.from(el.options).every((o) => !o.selected || o.defaultSelected);
    const opt = el.options[el.selectedIndex];
    if (!opt) return true;
    if (M().isPlaceholder(JTF.util.normalize(opt.text)) || opt.value === '') return true;
    if (settled.get(el) === optionSays(opt)) return false;
    const defaults = Array.from(el.options).filter((o) => o.defaultSelected);
    return defaults.length ? defaults.includes(opt) : el.selectedIndex === 0;
  }

  function comboText(el) {
    if (el.localName === 'input') return el.value.trim();
    // A value list's choice is what its hidden input holds ("United States (+1)" behind "+1").
    const vl = dom().valueList(el);
    if (vl && vl.hidden.value.trim()) return vl.hidden.value.trim();
    // intl-tel-input country button: visible dial code ("+1") or selected country from aria-label / title.
    if (el.matches && el.matches('.iti__selected-country, .iti__selected-flag')) {
      const aria = el.getAttribute('aria-label') || '';
      const m = aria.match(/(?:currently\s+)?selected\s+(.+)$/i);
      if (m && m[1].trim()) return m[1].trim();
      const title = (el.getAttribute('title') || '').trim();
      if (title) return title;
    }
    // What the button shows: the choice, not a placeholder kept for screen readers or hidden once chosen.
    return dom().visibleText(el) || '';
  }

  const CHIP =
    '[class*="singleValue"], [class*="single-value"], [class*="selected-value"], [class*="multiValue"], [class*="multi-value"], [class*="MuiChip-root"], [data-automation-id="selectedItem"]';
  // The tags of a dropdown that takes several (Ant Design's "selection-item") carry no role or ARIA state: their class
  // is the only sign of them. Its one-choice dropdowns (antd v4/v5) use the class for the choice, which another
  // pick replaces: not a chip to clear first.
  const TAG = '[class*="selection-item"]';
  // Tag/chip text inputs (Paylocity's react-tagsinput: typing + Enter turns text into sibling tag pills and clears input).
  const TAG_INPUT_WRAP =
    '.react-tagsinput, [class*="tagsinput" i]:not(input), [class*="tag-input" i]:not(input), [class*="chip-input" i]:not(input), [class*="tokenfield" i]';
  const TAG_CHIP =
    '.react-tagsinput-tag, [class*="tagsinput-tag" i], [class*="tag-chip" i], [class*="chip-item" i], [class*="MuiChip-root"], [class*="ant-tag"], [data-automation-id="selectedItem"]';

  function isTagInput(el) {
    if (!el || el.localName !== 'input') return false;
    if (/\b(react-tagsinput-input|tagsinput-input)\b/i.test(String(el.className || ''))) return true;
    return !!dom().closestAcross(el, TAG_INPUT_WRAP);
  }

  /** Rendered tag/chip pills beside a text/tag input (Paylocity's react-tagsinput, MUI/Ant chip boxes). */
  function tagChipsOf(el) {
    if (!el || el.localName !== 'input') return [];
    const wrap = dom().closestAcross(el, TAG_INPUT_WRAP);
    if (wrap) {
      const chips = Array.from(wrap.querySelectorAll(TAG_CHIP)).filter(
        (c) => !dom().containsAcross(c, el) && dom().isVisible(c, { ignoreOpacity: true }) && !!dom().textOf(c),
      );
      if (chips.length) return chips.filter((c) => !chips.some((o) => o !== c && o.contains(c)));
    }
    const body = el.ownerDocument && (el.ownerDocument.body || el.ownerDocument.documentElement);
    for (let a = dom().parentOf(el), i = 0; a && i < 3 && a !== body; a = dom().parentOf(a), i++) {
      const others = Array.from(a.querySelectorAll('input:not([type="hidden"]), select, textarea')).filter(
        (c) => c !== el && !dom().containsAcross(c, el) && dom().isVisible(c, { ignoreOpacity: true }),
      );
      if (others.length) break;
      const chips = Array.from(a.querySelectorAll(TAG_CHIP)).filter(
        (c) => !dom().containsAcross(c, el) && dom().isVisible(c, { ignoreOpacity: true }) && !!dom().textOf(c),
      );
      if (chips.length) return chips.filter((c) => !chips.some((o) => o !== c && o.contains(c)));
    }
    return [];
  }

  /**
   * Does a wrapper of a dropdown hold another field too? Hidden helper inputs don't count: react-select's required-field
   * shim, nor a box a widget keeps its value in out of sight by its class alone (Workday's form kit puts `<input
   * type="text" class="css-77hcv">`, display: none, with no aria-hidden and no tabindex, beside its Selects).
   */
  const holdsOthers = (wrapper, el) =>
    Array.from(wrapper.querySelectorAll('input:not([type="hidden"]), select, textarea, [role="combobox"]')).some(
      (c) =>
        c !== el &&
        !dom().containsAcross(c, el) &&
        c.getAttribute('aria-hidden') !== 'true' &&
        c.tabIndex >= 0 &&
        dom().isVisible(c, { ignoreOpacity: true }),
    );

  /** The selected values ("chips") of a react-select style widget, looking only inside its own container. */
  function chipsOf(el) {
    const selector = isMulti(el) ? `${CHIP}, ${TAG}` : CHIP;
    let a = dom().parentOf(el);
    for (let i = 0; a && i < 5; i++, a = dom().parentOf(a)) {
      if (holdsOthers(a, el)) return [];
      const all = Array.from(a.querySelectorAll(selector));
      if (all.length) return all.filter((c) => !all.some((o) => o !== c && o.contains(c)));
    }
    return unnamedChips(el);
  }

  /**
   * react-select without readable class names: its input sits in a wrapper carrying data-value, and
   * the value container holds either the placeholder (id …-placeholder, or placeholder text like "Select a state")
   * or the chosen value(s).
   */
  function unnamedChips(el) {
    const wrapper = el.parentElement;
    const container = wrapper && wrapper.hasAttribute('data-value') ? wrapper.parentElement : null;
    if (!container) return [];
    return Array.from(container.children).filter(
      (c) =>
        c !== wrapper &&
        !/-placeholder$/.test(c.id) &&
        !/placeholder/i.test(String(c.className || '')) &&
        isRealText(dom().textOf(c)),
    );
  }

  // Picks a fill made that show only as chips without any class or role to know them by (Downshift's multiple
  // selection): remembered per box, so a later look (the questions left for the AI, a second fill) still sees them.
  const keptPicks = new WeakMap();

  /** The remembered picks that still show beside `el`. */
  function keptChips(el) {
    const picks = keptPicks.get(el);
    if (!picks || !picks.length) return [];
    const box = boxText(el);
    return picks.filter((t) => box.includes(' ' + JTF.util.normalize(t) + ' '));
  }

  // What a widget draws in its box beside the choice: the mark that empties it (select2's "×").
  const CLEAR_MARK = /^[×✕✖⨯]$/;

  /** What the box of a widget over a hidden <select> shows as chosen, in words: one, or one per tag of a list of several. */
  function wordsShown(el, native) {
    const aside = (n) =>
      CLEAR_MARK.test((n.textContent || '').trim()) || /placeholder/i.test(String(n.getAttribute('class') || ''));
    if (!native.multiple)
      return [el.localName === 'input' ? el.value.trim() : dom().textOf(el, aside)].filter(isRealText);
    const tags = Array.from(boxOf(el).querySelectorAll('[class*="selection__choice"]'));
    return tags
      .filter((t) => !tags.some((o) => o !== t && o.contains(t)))
      .map((t) => dom().textOf(t, aside))
      .filter(isRealText);
  }

  /**
   * What the hidden <select> behind the dropdown widget `el` holds (see dom.standsFor), as option texts: the widget's
   * true value. Its placeholder ("Select an Option", shown in chosen's box as the box's own value) is no value. An option
   * it chose without words of its own is what the box shows: SMBC's select2 is fed `{ id, label }` by its server, reads
   * `text`, and so keeps a blank option behind its "No".
   */
  function nativePicks(native, el) {
    const chosen = Array.from(native.selectedOptions).filter((o) => o.value !== '');
    if (chosen.length && !chosen.some((o) => o.text.trim())) return wordsShown(el, native);
    return chosen.filter((o) => !M().isPlaceholder(JTF.util.normalize(o.text))).map((o) => o.text);
  }

  /**
   * What a dropdown whose input stays empty has chosen: the options its own list (aria-controls) marks
   * aria-selected and its box shows. Element Plus keeps that list in the page while closed, and shows the choice
   * (or a tag per choice) beside the input. Both must agree: a list can mark a row it merely highlights.
   */
  function shownChoices(el) {
    const ids = (el.getAttribute('aria-controls') || '').split(/\s+/).filter(Boolean);
    const rootNode = el.getRootNode();
    const out = [];
    let box = null;
    for (const id of ids) {
      const lb = (rootNode.getElementById && rootNode.getElementById(id)) || el.ownerDocument.getElementById(id);
      if (!lb || lb.contains(el)) continue;
      for (const o of lb.querySelectorAll('[role="option"][aria-selected="true"]')) {
        const t = dom().textOf(o);
        if (box == null) box = boxText(el);
        if (isRealText(t) && box.includes(JTF.util.normalize(t))) out.push(t);
      }
    }
    return out;
  }

  /**
   * An input mask showing nothing but its empty slots and fixed characters: "__/__/____" (an IMask or Inputmask date
   * that shows its shape before anything is typed), "(___) ___-____", "+44 ____ ______".
   */
  const isEmptyMask = (v) => v.includes('_') && /^[\s_()/.:-]*$/.test(v.replace(/^\+\d{1,4}/, ''));

  /**
   * The choice a dropdown shows as bare text beside its search input (Ant Design's "Italy"). Not a chip: picking
   * another option replaces it, no clear button needed.
   */
  function besideText(el) {
    const shown = dom().shownValue(el);
    return shown && isRealText(shown.text) ? shown.text : '';
  }

  // The checked state each radio and box had when JobToFill first looked: the page's own default. A page that writes the
  // checked attribute as you choose (Pinpoint's Yes / No cards), or draws the box anew with it (Phenom's "Please
  // indicate if you have worked at Brevan Howard before?"), makes every later choice look like its default too: a
  // named box is known by its name and value, so the one drawn anew keeps the first one's default.
  const firstDefault = new WeakMap();
  const firstDefaultByName = new Map();
  function pageDefault(m) {
    // By the page it is on too: the next step of a one-page application may ask another "q1" with a "yes".
    const key = m.name ? `${location.pathname}|${m.type}|${m.name}|${m.value}` : null;
    if (key && firstDefaultByName.has(key)) return firstDefaultByName.get(key);
    if (!firstDefault.has(m)) firstDefault.set(m, !!m.defaultChecked);
    if (key) firstDefaultByName.set(key, firstDefault.get(m));
    return firstDefault.get(m);
  }

  /** Does this control already hold something the user (or site) put there? */
  function hasValue(field) {
    const { el, kind, members } = field;
    const native = (kind === 'combo' || kind === 'combobox') && dom().standsFor(el);
    if (native) return nativePicks(native, el).length > 0;
    switch (kind) {
      case 'select':
        return !isUntouchedSelect(el);
      case 'radio':
        // Every member's default is noted at the first look, not only those checked then.
        members.forEach(pageDefault);
        return members.some((m) => isChecked(m) && (!pageDefault(m) || settled.has(m)));
      case 'checkboxes':
        members.forEach(pageDefault);
        return members.some((m) => isChecked(m) !== pageDefault(m));
      case 'checkbox':
        return isChecked(el);
      case 'file':
        return el.files && el.files.length > 0;
      case 'combo':
        return isRealText(comboText(el));
      case 'combobox':
        return (
          isRealText(el.value) ||
          chipsOf(el).some((c) => isRealText(dom().textOf(c))) ||
          keptChips(el).some(isRealText) ||
          shownChoices(el).some(isRealText) ||
          isRealText(besideText(el))
        );
      default: {
        const shown = partsValue(el);
        if (shown != null) return !!shown;
        if (tagChipsOf(el).length > 0) return true;
        // A bare scheme or a dial code the widget put there ("+33" in react-phone-number-input) is still empty, and
        // so is a mask's row of empty slots.
        const v = textIn(el).trim();
        return !!v && !/^https?:\/\/$/.test(v) && !/^\+\d{1,4}$/.test(v) && !isEmptyMask(v);
      }
    }
  }

  /** What a list's box shows as chosen: its chips, else the words it keeps beside its input. */
  function chosenIn(el) {
    const chips = chipsOf(el)
      .map((c) => dom().textOf(c))
      .filter(isRealText);
    if (chips.length) return chips;
    return [...new Set([...keptChips(el), ...shownChoices(el), besideText(el)].filter(isRealText))];
  }

  /** How many of its choices a field that takes several holds. */
  function choicesHeld({ el, kind, members }) {
    if (kind === 'checkboxes') return members.filter(isChecked).length;
    if (kind === 'select') return Array.from(el.selectedOptions).filter((o) => o.value !== '').length;
    return kind === 'combobox' ? chosenIn(el).length : 1;
  }

  /**
   * Does what the control already shows say the same as `v`? A country the site picked from where your connection
   * seems to be ("Italy" on Workday, a chip "Italy (+39)") doesn't, for a profile in the United Kingdom.
   */
  function agrees(field, v) {
    const { el, kind } = field;
    if (kind === 'select') return M().matchOption(field.desc.options, v) === el.selectedIndex;
    if (kind !== 'combo' && kind !== 'combobox') return true;
    const native = dom().standsFor(el);
    const chips = kind === 'combobox' && !isRealText(el.value) ? chipsOf(el).map((c) => dom().textOf(c)) : [];
    const shown = native
      ? nativePicks(native, el)
      : kind === 'combo'
        ? [comboText(el)]
        : isRealText(el.value)
          ? [el.value]
          : [...chips, ...shownChoices(el), besideText(el)].filter(isRealText);
    return shown.some((text) => text && M().matchOption([{ text, value: '' }], v) === 0);
  }

  /** Current value as text (for "learn from this page"). */
  function currentValue(field) {
    const { el, kind, members } = field;
    const native = (kind === 'combo' || kind === 'combobox') && dom().standsFor(el);
    if (native) return nativePicks(native, el).join(', ');
    switch (kind) {
      case 'select':
        return isUntouchedSelect(el) ? '' : (el.options[el.selectedIndex] || {}).text || '';
      case 'radio': {
        const m = members.find(isChecked);
        return m ? field.desc.options[members.indexOf(m)].text : '';
      }
      case 'checkboxes':
        return members
          .filter(isChecked)
          .map((m) => field.desc.options[members.indexOf(m)].text)
          .join(', ');
      case 'checkbox':
        return isChecked(el) ? 'Yes' : '';
      case 'file':
      case 'password':
        return '';
      case 'combo': {
        const t = comboText(el);
        return isRealText(t) ? t : '';
      }
      case 'combobox': {
        const val = el.value.trim();
        return isRealText(val) ? val : chosenIn(el).join(', ');
      }
      default: {
        const shown = partsValue(el);
        if (shown != null) return shown;
        const v = textIn(el).trim();
        if (v && !isEmptyMask(v)) return v;
        const tags = tagChipsOf(el)
          .map((c) => dom().textOf(c))
          .filter(Boolean);
        return tags.length ? tags.join(', ') : '';
      }
    }
  }

  /* ---------------------------------------------------- custom dropdowns */

  const OPEN_FIRST_WAIT = 220;
  const OPEN_FALLBACK_WAIT = 450;
  const SEARCH_WAIT = 2500;
  // How many times longer a page too busy to answer is waited for, by the clock.
  const BUSY_PAGE = 5;
  // A Workday prompt always answers a search: with a list, with "No Items.", or by picking the only match. How long it is
  // given with nothing on the page saying that it is at work, and with its popup saying so.
  const PROMPT_WAIT = 5000;
  const PROMPT_BUSY_WAIT = 15000;
  // How long a pick is given to register, once the click is made, before it is made another way: a prompt's goes to the
  // server first; a list that closed at once may show the choice on the widget's next render.
  const PICK_WAIT = 250;
  const CLOSED_PICK_WAIT = 600;
  const PROMPT_PICK_WAIT = 2000;
  // Escalating microtask-first check schedule: 0ms microtask check for synchronous/React updates, then 15->30->50ms.
  const FAST_WAIT = [0, 15, 30, 50, 50, 50, 50];
  // Animation frames stop in background tabs. A menu that opened before the user switched tabs
  // must still reach its timeout and release the fill queue.
  const nextFrame = () => {
    if (typeof requestAnimationFrame !== 'function') return sleep(16);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        cancelAnimationFrame(frame);
        resolve();
      }, 120);
      const frame = requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  };

  const LISTBOX_LIKE =
    '[role="listbox"], ul[class*="listbox" i], ul[class*="result" i], ul[class*="option" i], ul[class*="dropdown" i], ul[class*="suggest" i], ul[class*="autocomplete" i], ul.iti__country-list, [class*="listbox-results" i], [class*="listbox-drop" i], [class*="dropdown-menu" i], [class*="dropdown-results" i], [class*="select-menu" i], [class*="cx-select" i][class*="list" i], [class*="select__menu" i], .v-menu__content';

  /**
   * The row of chips a Workday prompt shows for what was picked ("Italy (+39)"), or any list of nothing but picked
   * rows (Choices shows its value as a listbox holding one selected option): a listbox, but nobody's menu. Not
   * Workday's search results, whose rows say aria-selected while highlighted (one result, just clicked: "Stata").
   */
  function isChipList(lb) {
    if (lb.matches('[data-automation-id="activeListContainer"]')) return false;
    if (
      lb.matches('[data-automation-id="selectedItemList"]') ||
      lb.querySelector('[data-automation-id="selectedItem"]')
    )
      return true;
    const rows = lb.querySelectorAll('[role="option"]');
    return rows.length > 0 && Array.from(rows).every((o) => o.getAttribute('aria-selected') === 'true');
  }

  /** A closed menu kept in place but clipped to nothing (chosen's "chosen-drop": clip-path inset(100%)). */
  function clippedAway(lb) {
    for (let a = lb.parentElement, i = 0; a && i < 4; a = a.parentElement, i++) {
      const style = a.ownerDocument.defaultView.getComputedStyle(a);
      if (style.clip === 'rect(0px, 0px, 0px, 0px)' || /^inset\((50|100)%/.test(style.clipPath)) return true;
    }
    return false;
  }

  /** A Workday search prompt ("School or University", "Skills"): what is picked shows as a chip, never as its text. */
  const isPrompt = (el) =>
    el.getAttribute('data-uxi-widget-type') === 'selectinput' ||
    (el.localName === 'input' && !!dom().closestAcross(el, '[data-automation-id="multiSelectContainer"]'));

  /** Search prompts that submit their query on Enter (a Workday prompt, or comboboxes whose hint asks for Enter). */
  function searchesOnEnter(el) {
    if (isPrompt(el)) return true;
    if (el.localName !== 'input') return false;
    const isCombo = el.getAttribute('role') === 'combobox' || el.hasAttribute('aria-autocomplete');
    if (!isCombo) return false;
    const hint = `${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-label') || ''}`;
    return /\b(press|hit)\s+enter\b/i.test(hint);
  }

  /**
   * Are `a` and `b` parts of one widget (a box and its toggle button, iCIMS's box and the menu after it): nothing else
   * to fill around them? The <select> a widget keeps hidden for the form is no other field.
   */
  function sameWidget(a, b) {
    if (a === b || a.contains(b) || b.contains(a)) return true;
    let common = a.parentElement;
    while (common && !common.contains(b)) common = common.parentElement;
    if (!common) return false;
    const others = common.querySelectorAll('input:not([type="hidden"]), select, textarea, [role="combobox"]');
    return !Array.from(others).some(
      (c) =>
        c.getAttribute('aria-hidden') !== 'true' &&
        dom().isVisible(c, { ignoreOpacity: true }) &&
        ![a, b].some((x) => x.contains(c) || c.contains(x)),
    );
  }

  /**
   * Is this list another dropdown's (another field's control names it in aria-controls / aria-owns)? The menu of a
   * Select left open is not the one this field opens: reading it as ours would choose in the wrong field.
   */
  function ownedElsewhere(lb, el) {
    if (!lb.id) return false;
    const id = lb.id.replace(/["\\]/g, '\\$&');
    const owners = lb.ownerDocument.querySelectorAll(`[aria-controls~="${id}"], [aria-owns~="${id}"]`);
    // The search box of the menu the list is in names it too (Revolut's): no other field's.
    const inMenu = (o) => {
      for (let a = lb.parentElement, i = 0; a && i < 3 && !a.contains(el); a = a.parentElement, i++)
        if (a.contains(o)) return true;
      return false;
    };
    return owners.length > 0 && !Array.from(owners).some((o) => sameWidget(o, el) || inMenu(o));
  }

  /**
   * An open combobox whose listbox is a 0×0 box kept for screen readers (Ant Design's virtual lists name only the
   * highlighted row and its neighbours there): the rows people see are in the popup around it. A listbox that is
   * hidden (display: none) belongs to a closed menu.
   */
  function popupAround(lb, el) {
    if (!lb.checkVisibility || !lb.checkVisibility({ checkVisibilityCSS: true })) return null;
    for (let a = lb.parentElement, i = 0; a && i < 3 && a !== a.ownerDocument.body; a = a.parentElement, i++) {
      if (a.contains(el)) return null;
      if (dom().isVisible(a)) return a;
    }
    return null;
  }

  /** A Google Forms closed dropdown trigger ([role="listbox"][tabindex="0"] with only its closed placeholder visible). */
  function isClosedListboxTrigger(lb, el) {
    if (lb === el || lb.getAttribute('role') !== 'listbox' || lb.tabIndex < 0) return false;
    if (lb.localName === 'ul' || lb.localName === 'ol') return false;
    return lb.getAttribute('aria-expanded') !== 'true';
  }

  function listboxFor(el) {
    const select = dom().searchSelect(el);
    if (select) {
      const menu = select.querySelector('[data-testid="dropdown-content"]');
      return menu && dom().isVisible(menu) ? menu : null;
    }
    // A value list's rows show once its box is clicked (see dom.valueList).
    const vl = dom().valueList(el);
    if (vl) return dom().isVisible(vl.list) ? vl.list : null;
    const rootNode = el.getRootNode();
    const doc = el.ownerDocument;
    const ids = [el.getAttribute('aria-controls'), el.getAttribute('aria-owns')]
      .filter(Boolean)
      .join(' ')
      .split(/\s+/)
      .filter(Boolean);
    for (const id of ids) {
      const lb = (rootNode.getElementById && rootNode.getElementById(id)) || doc.getElementById(id);
      if (lb && dom().isVisible(lb) && !isChipList(lb)) return lb;
      const around = lb && el.getAttribute('aria-expanded') === 'true' ? popupAround(lb, el) : null;
      if (around) return around;
    }
    // intl-tel-input button: its country list sits inside the .iti container or an appended .iti__country-selector.
    if (el.matches && el.matches('.iti__selected-country, .iti__selected-flag')) {
      const iti = dom().closestAcross(el, '.iti');
      const nearList = iti && iti.querySelector('ul.iti__country-list');
      if (nearList && dom().isVisible(nearList)) return nearList;
      const portalList = Array.from(doc.querySelectorAll('ul.iti__country-list')).find((u) => dom().isVisible(u));
      if (portalList) return portalList;
    }
    const comboLike =
      el.getAttribute('role') === 'combobox' ||
      el.getAttribute('role') === 'listbox' ||
      el.hasAttribute('aria-haspopup') ||
      el.hasAttribute('aria-autocomplete') ||
      el.getAttribute('aria-expanded') === 'true' ||
      !!dom().closestAcross(
        el,
        '[role="combobox"], [class*="select" i], [class*="combobox" i], [class*="dropdown" i], [class*="listbox" i]',
      ) ||
      !!dom().standsFor(el) ||
      dom().suggestsBeside(el);
    // A menu button's menu (BambooHR's role="menu" of role="menuitem" rows, appended to <body> when it opens).
    const selector = comboLike
      ? /^(true|menu)$/.test(el.getAttribute('aria-haspopup') || '')
        ? `${LISTBOX_LIKE}, [role="menu"]`
        : LISTBOX_LIKE
      : '[role="listbox"]';
    const all = Array.from(rootNode.querySelectorAll(selector));
    if (rootNode !== doc) all.push(...dom().queryAllDeep(doc, selector));
    // A list inside another combobox is that one's (Choices keeps its value and its menu inside its own).
    const theirs = (lb) => {
      const owner = dom().closestAcross(lb, '[role="combobox"]');
      return !!owner && !dom().containsAcross(owner, el) && !dom().containsAcross(el, owner);
    };
    const cands = all.filter(
      (lb) =>
        lb !== el &&
        dom().isVisible(lb) &&
        !dom().closestAcross(lb, '[data-jtf-ui]') &&
        !dom().containsAcross(lb, el) &&
        !isChipList(lb) &&
        !isClosedListboxTrigger(lb, el) &&
        !clippedAway(lb) &&
        !theirs(lb) &&
        !ownedElsewhere(lb, el),
    );
    // Nested matches (ul inside div.oj-listbox-drop): keep the outermost.
    const visible = cands.filter((lb) => !cands.some((o) => o !== lb && dom().containsAcross(o, lb)));
    if (!visible.length) {
      // Google Forms' standalone [role="listbox"][tabindex="0"] expands its options inside itself when clicked.
      if (
        el.getAttribute('role') === 'listbox' &&
        (el.getAttribute('aria-expanded') === 'true' || optionsIn(el).filter((o) => dom().isVisible(o)).length >= 2)
      )
        return el;
      return null;
    }
    for (let a = dom().parentOf(el), i = 0; a && i < 6; a = dom().parentOf(a), i++) {
      const near = visible.find((lb) => dom().containsAcross(a, lb));
      if (near) return near;
    }
    // Prefer a floating/portal listbox (fixed/absolute or body-level portal) over an unrelated static inline list.
    const win = doc.defaultView;
    const floating = visible.filter((lb) => {
      if (!win || !win.getComputedStyle) return true;
      for (let n = lb, i = 0; n && i < 4 && n !== doc.body; n = dom().parentOf(n), i++) {
        const pos = win.getComputedStyle(n).position;
        if (pos === 'fixed' || pos === 'absolute') return true;
      }
      return lb.parentElement === doc.body;
    });
    const pool = floating.length ? floating : visible;
    return pool[pool.length - 1]; // portals are usually appended last
  }

  const OPTION_ROLES = '[role="option"]';
  const MENUITEM_ROLES = '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="treeitem"]';
  const OPTION_CLASSES =
    '[class*="option" i], [class*="result" i], [class*="item" i], [class*="suggest" i], [class*="cx-select" i]';
  const NO_RESULTS =
    /^(no (results?|matches|options|items|data)( found)?|nothing found|loading|searching|type to search)/i;

  /** Does an open list say it has nothing for what was typed ("No options" in react-select's menu)? */
  function saysNone(el) {
    const lb = listboxFor(el);
    const said = lb ? (dom().textOf(lb) || '').trim() : '';
    return /^no|^nothing/i.test(said) && NO_RESULTS.test(said);
  }

  /** The rows of a list, however the widget marks them up (ARIA roles first, then <li>, then class names). */
  function optionsIn(lb) {
    // A row announced to screen readers is a message ("Please enter 2 or more characters" in select2), not a choice.
    const usable = (nodes) =>
      nodes.filter((o) => {
        const t = (dom().textOf(o) || o.getAttribute('aria-label') || '').trim();
        return t && !NO_RESULTS.test(t) && !o.matches('[role="alert"], [role="status"], [aria-live]');
      });
    // (Vuetify 1's rows are links in a role="list": Husco's "Yes" and "No".)
    for (const sel of [OPTION_ROLES, MENUITEM_ROLES, '[data-testid^="searchSelect-option-"]', '.v-list__tile']) {
      const found = Array.from(lb.querySelectorAll(sel));
      // Rows kept for screen readers only, none of them on screen (Ant Design's 0×0 role="listbox" naming the
      // highlighted row and its neighbours): the rows people see and click are the other ones, whatever they carry.
      if (found.length && !found.some((o) => dom().isVisible(o))) continue;
      if (found.length) return usable(found);
    }
    const lis = usable(Array.from(lb.querySelectorAll('li')));
    if (lis.length) return lis;
    const classed = Array.from(lb.querySelectorAll(OPTION_CLASSES)).filter(
      (o) => !/group|header|title|label-text/i.test(o.className),
    );
    // Innermost rows only: "oj-listbox-result" wraps "oj-listbox-result-label".
    const leaves = usable(classed.filter((o) => !classed.some((x) => x !== o && o.contains(x))));
    if (leaves.length) return leaves;
    return usable(Array.from(lb.children).filter((c) => !c.querySelector('input, textarea')));
  }

  /**
   * The rows of an open value list, every one: those in collapsed groups too ("How did you hear about us?" keeps
   * "LinkedIn" under "Social media"), as the list takes a click on any row. Shown rows first, one per value.
   */
  function valueRows(lb) {
    const rows = Array.from(lb.querySelectorAll('li')).filter((r) => dom().rowValue(r));
    const shown = rows.filter((r) => dom().isVisible(r));
    const values = new Set(shown.map((r) => dom().rowValue(r)));
    return [...shown, ...rows.filter((r) => !values.has(dom().rowValue(r)) && !r.classList.contains('hidden'))];
  }

  const enabledRow = (o) => !!o?.isConnected && !o.closest('[disabled], [aria-disabled="true"], [inert]');

  function currentOptions(el) {
    const lb = listboxFor(el);
    if (lb && dom().valueList(el)) return valueRows(lb).filter(enabledRow);
    let opts = lb ? optionsIn(lb) : [];
    if (!opts.length) {
      // react-select without ARIA roles: its ids share a prefix ("react-select-3-input", "-listbox",
      // "-placeholder") even when the site gives the input its own id -> #react-select-3-option-0…
      const ids = ['aria-controls', 'aria-owns', 'aria-describedby'].map((a) => el.getAttribute(a) || '');
      const m =
        ids.join(' ').match(/\b(react-select-[\w-]+?)-(listbox|placeholder|value)\b/) ||
        (el.id || '').match(/^(.*)-input$/);
      if (m) opts = Array.from(el.ownerDocument.querySelectorAll(`[id^="${CSS.escape(m[1])}-option-"]`));
    }
    return opts.filter((o) => enabledRow(o) && dom().isVisible(o));
  }

  const LOADING_SEL = '[aria-busy="true"], [role="progressbar"], [class*="loading" i], [class*="spinner" i], .ant-spin';

  const isShownLoader = (n) => {
    if (!n || !n.isConnected) return false;
    if (dom().isVisible(n)) return true;
    // Some loaders (iCIMS's empty <div class="dropdown-loading">) have 0px height while shown and use display:none /
    // .hide when idle: treat them as active unless hidden by display:none, visibility:hidden, or [hidden].
    const win = n.ownerDocument && n.ownerDocument.defaultView;
    if (!win) return false;
    for (let cur = n; cur && cur.nodeType === 1; cur = dom().parentOf(cur)) {
      if (cur.hidden) return false;
      const s = win.getComputedStyle(cur);
      if (s.display === 'none' || s.visibility === 'hidden') return false;
    }
    return true;
  };
  const hasVisibleLoading = (root) => !!root && Array.from(root.querySelectorAll(LOADING_SEL)).some(isShownLoader);

  /** Is the dropdown still fetching results ("Loading…", "Searching…", aria-busy, progressbar)? */
  function isLoading(el) {
    const doc = el.ownerDocument;
    if (el.getAttribute('aria-busy') === 'true' || dom().closestAcross(el, '[aria-busy="true"]')) return true;
    // A Workday prompt's search goes to the server (0.7 to 2.2 s for a skill on Lloyds' form): until the results
    // come there is no list at all, only a popup at the end of <body> that says it is busy.
    if (searchesOnEnter(el)) {
      const busy = doc.querySelector('[data-automation-id="responsiveMonikerPrompt"][aria-busy="true"]');
      if (busy && dom().isVisible(busy)) return true;
    }
    const lb = listboxFor(el);
    if (!lb) {
      // Async autocompletes (MUI Autocomplete, Element Plus remote el-select, Ant/Headless) often render a loading
      // popper before [role="listbox"] becomes non-empty/visible.
      const pop = Array.from(
        doc.querySelectorAll(
          '.MuiAutocomplete-loading, .MuiAutocomplete-popper, .el-select__popper, .el-select-dropdown__empty, .el-popper, [role="presentation"]',
        ),
      ).find((p) => {
        if (!dom().isVisible(p)) return false;
        if (p.matches('.MuiAutocomplete-loading') || hasVisibleLoading(p)) return true;
        return /^(loading|searching)/i.test((dom().textOf(p) || '').trim());
      });
      return !!pop;
    }
    if (lb.getAttribute('aria-busy') === 'true') return true;
    // Never widen the search to <body> / <html> when a portal listbox sits directly under document.body.
    const parent = lb.parentElement;
    const menu = parent && parent !== doc.body && parent !== doc.documentElement ? parent : lb;
    if (hasVisibleLoading(menu)) return true;
    const txt = (dom().textOf(lb) || '').trim();
    return /^(loading|searching)/i.test(txt);
  }

  /**
   * Bring a box into view whose open list is hidden for want of it: Squarepoint's menus (Floating UI's `hide`) are
   * display: none while their box is off screen, whatever they found. The page goes back to its place once the fill is
   * over (main.js inPlace). Returns whether it did.
   */
  function bringOut(el) {
    if (el.getAttribute('aria-expanded') !== 'true') return false;
    const ids = `${el.getAttribute('aria-controls') || ''} ${el.getAttribute('aria-owns') || ''}`.trim();
    const root = el.getRootNode();
    const lb = ids && ids.split(/\s+/).reduce((n, id) => n || root.getElementById?.(id), null);
    if (!lb || dom().isVisible(lb)) return false;
    const { top, bottom } = el.getBoundingClientRect();
    const high = el.ownerDocument.defaultView.innerHeight;
    if (top >= 0 && bottom <= high) return false;
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    return true;
  }

  const optionsKey = (opts) =>
    opts.length +
    '|' +
    opts
      .slice(0, 3)
      .map((o) => o.textContent)
      .join('|');

  // A list whose rows outlive a search by this much asks its site for the answer, whatever it says meanwhile: Sesame's
  // dialling codes keep "Afghanistan +93" for half a second, say "No results", then list "United Kingdom +44" 0.5 s later.
  const ASKS_SITE = 200;
  // How long such lists are given in all, each, for searches that come to nothing. Rows give the time back.
  const PATIENCE = 4000;
  const patience = new WeakMap();

  /**
   * MutationObserver-backed option waiter: confirms immediately after 1 rAF (~16ms) once options are present with no
   * spinner, wakes immediately when async nodes mount, bails at 350ms with no spinner or 900ms+ when loading. A search
   * just made in a prompt (`staleList`: the list it showed before) waits for the prompt's own answer instead, however
   * long the server takes: a fast one costs nothing, and a slow one isn't given up on as its results arrive. What is
   * counted is the time the page had to answer in, not the clock: on a slow laptop a page still busy with what was typed
   * (Element Plus's university search, its "Loading" a second away) got no chance to say it is looking.
   */
  async function waitForOptions(el, timeout, previous, staleList, done, minNoSpinnerWait) {
    const start = Date.now();
    const doc = el.ownerDocument;
    const rootNode = el.getRootNode && el.getRootNode();
    const targets = [];
    if (doc && doc.body) targets.push(doc.body);
    if (rootNode && rootNode !== doc && rootNode.nodeType === 11) targets.push(rootNode);

    let wake = null;
    let dirty = false;
    let obs = null;
    const ping = () => {
      dirty = true;
      if (wake) {
        const fn = wake;
        wake = null;
        fn();
      }
    };
    if (typeof MutationObserver === 'function' && targets.length) {
      obs = new MutationObserver(ping);
      for (const t of targets) {
        obs.observe(t, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['hidden', 'style', 'class', 'aria-expanded', 'aria-busy', 'aria-hidden'],
        });
      }
    }
    const waitSignal = (ms) =>
      new Promise((resolve) => {
        if (dirty) {
          dirty = false;
          resolve();
          return;
        }
        const onWake = () => {
          clearTimeout(timer);
          dirty = false;
          resolve();
        };
        const timer = setTimeout(() => {
          if (wake === onWake) wake = null;
          resolve();
        }, ms);
        wake = onWake;
      });

    let sawLoading = false;
    let empty = 0;
    let elapsed = 0;
    let broughtOut = false;
    const answers = staleList !== undefined && isPrompt(el);
    let emptied = -1; // when the rows from before the search went, or -1
    const staleRow = answers ? currentOptions(el)[0] : null;
    try {
      while (true) {
        if (done && done()) return [];
        const loading = isLoading(el);
        if (loading) sawLoading = true;
        const opts = currentOptions(el);
        const key = optionsKey(opts);
        // The same names drawn anew are this search's answer too.
        const fresh = previous == null || key !== previous || (!!staleRow && opts.length > 0 && opts[0] !== staleRow);
        // If an open menu still holds its pre-query options, give debounced remote searches (e.g. iCIMS 500ms keyup)
        // up to 900ms before bailing, while keeping 350ms fast-bail for empty/unopened lists.
        const awaitingDebounce = previous != null && opts.length > 0 && !fresh;
        if (emptied < 0 && previous && !opts.length) emptied = elapsed;
        const asks = !answers && previous != null && !opts.length && (emptied >= ASKS_SITE || patience.has(el));
        if (asks && !patience.has(el)) patience.set(el, PATIENCE);
        const slow = asks && listboxFor(el) ? Math.max(0, emptied) + patience.get(el) : 0;
        const most = timeout >= SEARCH_WAIT ? Math.max(timeout, slow) : timeout;
        const noSpinnerBail = answers
          ? PROMPT_WAIT
          : Math.min(most, Math.max(awaitingDebounce ? 900 : 350, minNoSpinnerWait || 0, slow));
        const loadingBail = answers ? PROMPT_WAIT : Math.max(most, 900);
        const loadingCap = answers ? PROMPT_BUSY_WAIT : Math.max(timeout * 2, 1400);

        // Options present, fresh, and no spinner: confirm after 1 rAF (~16ms).
        if (opts.length && fresh && !loading) {
          await nextFrame();
          if (done && done()) return [];
          const again = currentOptions(el);
          if (again.length && optionsKey(again) === key && !isLoading(el)) {
            if (patience.has(el)) patience.set(el, PATIENCE);
            return again;
          }
          if (Date.now() - start >= loadingCap * BUSY_PAGE) return [];
          continue;
        }

        // Open, and still nothing to see: hidden until its box is in view? Then it has its time from there.
        if (!opts.length && !broughtOut && elapsed >= 60 && (broughtOut = bringOut(el))) {
          elapsed = 0;
          continue;
        }

        // An empty menu that replaced staleList and stopped loading ("No Items.") won't fill up later.
        if (!opts.length && !loading && staleList !== undefined) {
          const list = listboxFor(el);
          if (list && (list !== staleList || (answers && sawLoading)) && ++empty >= 2) return opts;
        } else if (!opts.length && !loading && sawLoading && saysNone(el) && ++empty >= 2)
          // "No options" once "Loading…" is gone: the server's answer (Greenhouse's schools). No use waiting for more.
          return opts;

        if (!loading && elapsed >= (sawLoading ? loadingBail : noSpinnerBail)) {
          if (asks) patience.set(el, Math.max(0, patience.get(el) - elapsed));
          return opts;
        }
        if (elapsed >= (loading ? loadingCap : loadingBail)) return opts;

        const targetWait = loading ? loadingCap : sawLoading ? loadingBail : noSpinnerBail;
        const step = Math.min(40, Math.max(10, targetWait - elapsed));
        const from = Date.now();
        await waitSignal(step);
        // A wait of 40 ms that took 300 is 40: the page was at work for the rest. The clock still ends it, later.
        elapsed += Math.min(step, Date.now() - from);
        if (Date.now() - start >= targetWait * BUSY_PAGE) elapsed = Math.max(elapsed, targetWait);
      }
    } finally {
      if (obs) obs.disconnect();
    }
  }

  function describeOptions(opts) {
    return opts.map((o) => ({
      text: dom().textOf(o) || o.getAttribute('aria-label') || '',
      value: o.getAttribute('data-value') || o.getAttribute('value') || '',
    }));
  }

  /** The answers a list of options offers, as text: no prompt ("Select One"), no "No options", each once. */
  function offeredTexts(options) {
    const texts = options
      .map((o) => JTF.util.cleanLabel(o.text, 200))
      .filter((t) => t && !M().isPlaceholder(JTF.util.normalize(t)) && !/^no (options|results)/i.test(t));
    return [...new Set(texts)];
  }

  // How many rows a list that asks its site for more shows at a time.
  const PAGEFULS = new Set([
    10, 12, 15, 16, 20, 24, 25, 30, 32, 40, 48, 50, 60, 64, 75, 80, 100, 120, 128, 150, 200, 250, 500,
  ]);

  /** Type like a person: key events around the input event, so widgets that open on keyup notice. */
  function typeQuery(el, query) {
    if (el.value === query) return;
    const last = query.slice(-1) || 'a';
    const code = /[a-z]/i.test(last) ? 'Key' + last.toUpperCase() : /\d/.test(last) ? 'Digit' + last : 'Space';
    const init = { key: last, code, bubbles: true, cancelable: true, composed: true };
    el.dispatchEvent(new KeyboardEvent('keydown', init));
    setNativeValue(el, query);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: query }));
    el.dispatchEvent(new KeyboardEvent('keyup', init));
  }

  function clearQuery(el) {
    if (!el.value) return;
    setNativeValue(el, '');
    el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'deleteContentBackward' }));
  }

  /** An <input> that is a button (Revolut's "Select one"): clicked to open, never typed into. */
  const buttonInput = (el) => el.localName === 'input' && el.type === 'button';

  /**
   * Can a dropdown's own box be typed into? Not react-select's isSearchable={false}, whose dummy input ignores typing,
   * nor a button.
   */
  const typeable = (el) =>
    el.localName === 'input' &&
    !buttonInput(el) &&
    !dom().searchSelect(el) &&
    !el.readOnly &&
    el.getAttribute('aria-readonly') !== 'true' &&
    el.getAttribute('inputmode') !== 'none';

  // Adaptive per-page opener memory: remembers whether 'click' or 'arrow' opened this page's comboboxes so
  // comboboxes 2..N try the working opener immediately instead of paying a fallback wait on every single widget.
  const pageOpenerHint = new WeakMap();

  function getOpenerHint(doc, kindKey) {
    const map = doc && pageOpenerHint.get(doc);
    return map ? map.get(kindKey) : null;
  }

  function setOpenerHint(doc, kindKey, how) {
    if (!doc) return;
    let map = pageOpenerHint.get(doc);
    if (!map) pageOpenerHint.set(doc, (map = new Map()));
    map.set(kindKey, how);
  }

  async function tryOpen(el, how, waitMs) {
    if (how === 'arrow') {
      el.focus({ preventScroll: true });
      key(el, 'ArrowDown');
    } else {
      pointerClick(el);
    }
    return waitForOptions(el, waitMs);
  }

  async function openMenu(el, searchable, preferOpen, suggests) {
    let opts = currentOptions(el);
    if (opts.length) return opts;
    // Already marked open with a visible listbox: wait briefly instead of double-triggering (avoids React #185 loops).
    if (el.getAttribute('aria-expanded') === 'true' && listboxFor(el))
      return waitForOptions(el, searchable ? OPEN_FIRST_WAIT : 900, undefined, undefined, undefined, 900);
    const isInput = el.localName === 'input' && !buttonInput(el) && !dom().searchSelect(el);
    const kindKey = isInput ? (searchable ? 'input-search' : 'input-ro') : 'button';
    const doc = el.ownerDocument;
    const hint = getOpenerHint(doc, kindKey);
    const defaultOrder = isInput ? ['arrow', 'click'] : ['click', 'arrow'];
    const order = hint ? [hint, ...defaultOrder.filter((x) => x !== hint)] : defaultOrder;
    // First attempt: fast 220ms budget.
    opts = await tryOpen(el, order[0], OPEN_FIRST_WAIT);
    if (opts.length) {
      setOpenerHint(doc, kindKey, order[0]);
      return opts;
    }
    // A non-searchable control can expose an empty list before it draws the first row.
    // A second click at this point would close it. Give the existing menu time to render.
    if (!searchable && el.getAttribute('aria-expanded') === 'true') {
      opts = await waitForOptions(el, 750, undefined, undefined, undefined, 750);
      if (opts.length) setOpenerHint(doc, kindKey, order[0]);
      return opts;
    }
    // Search-only inputs only list matches after typing: skip second click wait unless we specifically want unfiltered
    // options first (e.g. EEO "Decline to answer" whose site wording is often "Prefer not to say").
    if (isInput && searchable && !preferOpen && (suggests || (order[1] === 'click' && !hint))) return opts;
    if (!opts.length && !listboxFor(el)) {
      opts = await tryOpen(el, order[1], OPEN_FALLBACK_WAIT);
      if (opts.length) setOpenerHint(doc, kindKey, order[1]);
    }
    return opts;
  }

  /**
   * Words to type into a searchable dropdown, best first: "University of Glasgow", then "Glasgow". Countries
   * also try their short spellings ("UK"). `narrow` is a last-resort single word, only worth typing when the
   * full queries showed no options at all.
   */
  function searchQueries(v) {
    const out = [];
    const add = (q) => {
      q = String(q || '').trim();
      if (q && !out.some((x) => x.toLowerCase() === q.toLowerCase())) out.push(q);
    };
    // A school: its full name, then what tells it apart. Every search asks the server, and more of them find no more.
    if (v.kind === 'school') return { full: M().schoolQueries(v.text), narrow: null };
    if (v.kind === 'list') (v.items || []).slice(0, 3).forEach(add);
    add(v.search);
    add(v.text.length <= 60 ? v.text : '');
    // "Computing Science" is listed as "Computer Science" more often than not.
    if (v.kind === 'subject') (v.candidates || []).slice(1, 3).forEach(add);
    if (v.kind === 'country') {
      for (const c of v.candidates || [])
        if (c.length >= 2 && c.length <= 24 && !/[.,]/.test(c) && !/^[A-Z]{3}$/.test(c)) add(c);
      return { full: out.slice(0, 4), narrow: null };
    }
    // Location autocompletes (Lever, Shopify, Paylocity): "San Francisco, California" often misses while
    // "San Francisco, CA" or "San Francisco" matches cleanly.
    if (v.text && v.text.includes(',')) {
      for (const c of v.candidates || []) if (c.length <= 40) add(c);
      const city = v.text.split(',')[0].trim();
      if (city.length >= 3) add(city);
    }
    const words = JTF.util
      .tokens(v.search || v.text)
      .filter((w) => w.length > 3 && !/^(university|college|school|institute|of|the)$/.test(w));
    return { full: out.slice(0, 4), narrow: words.length > 1 ? words.sort((a, b) => b.length - a.length)[0] : null };
  }

  /** Did picking `text` register: a chip, the input's own value, or a closed menu showing it? */
  function selectionShows(el, text, typed) {
    const want = JTF.util.normalize(text);
    if (!want) return true;
    const have = JTF.util.normalize(el.value);
    // What was typed is no pick, even when it reads the same as the option (SuccessFactors' "United Kingdom" pick-list
    // shows the typed text and still says "Country of Residence is required").
    if (have === want && have !== JTF.util.normalize(typed || '')) return true;
    // Widgets that show a shorter form of the option ("United Kingdom" for "United Kingdom (GB)").
    if (have.length >= 3 && have !== JTF.util.normalize(typed || '') && (want.includes(have) || have.includes(want)))
      return true;
    if (chipsOf(el).some((c) => JTF.util.normalize(dom().textOf(c)).includes(want))) return true;
    // A listbox that is its own button (Google Forms) holds every option's text: the one it marks is the pick.
    const rows = el.getAttribute('role') === 'listbox' ? Array.from(el.querySelectorAll(OPTION_ROLES)) : [];
    if (rows.some((o) => o.getAttribute('aria-selected') === 'true'))
      return rows.some(
        (o) => o.getAttribute('aria-selected') === 'true' && JTF.util.normalize(dom().textOf(o)).includes(want),
      );
    const own = el.localName === 'input' ? JTF.util.normalize(besideText(el)) : JTF.util.normalize(dom().textOf(el));
    return !!own && own.includes(want);
  }

  const ACTIVE_ROW =
    /\b(active|highlight(ed)?|focus(ed)?|hover(ed)?|selected|current)\b|--(active|focused|highlighted)/i;
  /** Is `option` the row the keyboard is on: the one the widget names (aria-activedescendant), else the one marked so? */
  function isActiveRow(el, option) {
    const id = el.getAttribute('aria-activedescendant');
    if (id) return option.id === id;
    for (let n = option, i = 0; n && i < 3; n = n.parentElement, i++) {
      if (n.getAttribute('aria-selected') === 'true' || ACTIVE_ROW.test(String(n.className || ''))) return true;
    }
    return false;
  }

  /**
   * Walk the highlight down with ArrowDown until `option` is the active row, then press Enter: false, and no Enter, when
   * the list never shows that row as the active one (Enter would take whichever it is on).
   */
  async function chooseByKeyboard(el, option) {
    if (submits(el)) return false;
    const list = currentOptions(el);
    if (!list.includes(option)) return false;
    const doc = el.ownerDocument;
    const lb = listboxFor(el);
    // For non-<input> comboboxes/listboxes (buttons, divs), keys may need to go to whichever of el or lb holds focus.
    const active = dom().deepActiveElement(doc);
    const target = el.localName !== 'input' && lb && active === lb ? lb : el;
    if (typeof target.focus === 'function') target.focus({ preventScroll: true });
    key(target, 'ArrowDown');
    await sleep(25);
    const on = () => isActiveRow(target, option) || isActiveRow(el, option);
    for (let i = 0; i < list.length && !on(); i++) {
      key(target, 'ArrowDown');
      await sleep(15);
    }
    await sleep(15);
    if (!on()) return false;
    key(target, 'Enter');
    return true;
  }

  /**
   * A role="menuitemcheckbox" / "menuitemradio" that is ticked, or an option a multi-select listbox has selected
   * (Headless UI's Listbox `multiple`: aria-selected there is the choice; clicking it again would take it away). A
   * row only styled as the highlight is not, whatever its aria-selected says.
   */
  const HIGHLIGHT_ROW = /\b(highlight(ed)?|focus(ed)?|hover(ed)?|active)\b|--(active|focused|highlighted)/i;
  function isTicked(option, el) {
    if (!option.isConnected) return false;
    if (option.getAttribute('aria-checked') === 'true') return true;
    // A row with a tick box of its own is ticked when that is: Workday's Skills, where aria-selected only marks the row
    // under the keyboard and a click on a ticked row unticks it.
    const tick = option.querySelector('input[type="checkbox"]');
    if (tick) return tick.checked;
    // A value list that takes several marks what it took ("selected").
    const vl = el && dom().valueList(el);
    if (vl) return vl.multiple && /\bselected\b/.test(String(option.className || ''));
    // The <select> a widget stands in for knows what is picked (choices.js marks its highlighted row aria-selected).
    const native = el && dom().standsFor(el);
    if (native) {
      const text = JTF.util.normalize(dom().textOf(option));
      return nativePicks(native, el).some((t) => JTF.util.normalize(t) === text);
    }
    return (
      option.getAttribute('aria-selected') === 'true' &&
      !!option.closest('[role="listbox"][aria-multiselectable="true"]') &&
      !HIGHLIGHT_ROW.test(String(option.className || ''))
    );
  }

  /**
   * The text of a dropdown's own box (the largest wrapper holding no other field), its menu left out, padded with
   * spaces: where a pick shows as a chip or tag. Downshift's multiple-selection recipe draws plain <span>s before its
   * input; Element Plus shows the choice (or a tag per choice) beside an input that stays empty.
   */
  function boxOf(el) {
    let box = el;
    const body = el.ownerDocument && (el.ownerDocument.body || el.ownerDocument.documentElement);
    for (let a = dom().parentOf(el), i = 0; a && i < 5 && a !== body; a = dom().parentOf(a), i++) {
      const others = Array.from(a.querySelectorAll('input:not([type="hidden"]), select, textarea, [role="combobox"]'));
      const own = (c) =>
        c === el || dom().containsAcross(c, el) || c.getAttribute('aria-hidden') === 'true' || c.tabIndex < 0;
      if (others.some((c) => !own(c))) break;
      box = a;
    }
    return box;
  }
  function boxText(el) {
    const lb = listboxFor(el);
    const menu = (n) => n === lb || n.matches('[role="listbox"], [role="option"]');
    return ' ' + JTF.util.normalize(dom().textOf(boxOf(el), menu)) + ' ';
  }

  /**
   * All a dropdown says of what it holds: its box's text and chips, its own value (what was typed to search it, once
   * cleared, is no news), the name or title of a button that shows a flag, and the hidden inputs it keeps for the form.
   */
  function shownState(el, typed) {
    const kept = boxOf(el).querySelectorAll('input[type="hidden"], input[aria-hidden="true"]');
    const own = el.localName === 'input' ? el.value || typed : '';
    const chips = chipsOf(el).map((c) => dom().textOf(c));
    const named = [el.getAttribute('aria-label'), el.title];
    return [boxText(el), own, ...named, ...chips, ...Array.from(kept, (i) => i.value)].join('|');
  }

  /** Does `text` show in the box (`after`) more often than it did (`before`): a new chip for it? */
  function chipAdded(before, after, text) {
    const want = ' ' + JTF.util.normalize(text) + ' ';
    const count = (s) => s.split(want).length - 1;
    return want.trim() !== '' && count(after) > count(before);
  }

  /**
   * Did the <select> behind a widget take the row `text`: that option, or, for a row that makes a new one ("Add
   * Machine Learning…" in Tom Select), a new option it names? `before`: what it held before the click.
   */
  function nativeTook(native, el, text, before) {
    const want = JTF.util.normalize(text);
    return nativePicks(native, el)
      .map((t) => JTF.util.normalize(t))
      .some((t) => t === want || (!!t && !before.includes(t) && want.includes(t)));
  }

  // Dropdowns seen keeping their menu open after a pick registered: they take several.
  const takesSeveral = new WeakSet();

  /**
   * The row that says what `option` said when the list was read (`was`): itself, or the one drawn in its place. A list
   * is drawn anew as the mouse goes over it, as it scrolls, or a moment after it shows (Workday's), and a click on the
   * row read before reaches nothing.
   */
  function rowFor(el, option, was) {
    const same = (o) => {
      const now = describeOptions([o])[0];
      return now.text === was.text && now.value === was.value;
    };
    if (enabledRow(option) && same(option)) return option;
    const rows = currentOptions(el).filter(same);
    return rows.length === 1 ? rows[0] : null;
  }

  /**
   * The radio or tick box a row has of its own, when it has just one: "the button to the left" of a school in Workday's
   * search results. It is what a person presses, and on some lists the only thing in the row that takes a click.
   */
  function rowControl(row) {
    const own = Array.from(
      row.querySelectorAll('input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"]'),
    ).filter((c) => !c.disabled && c.getAttribute('aria-disabled') !== 'true');
    return own.length === 1 ? own[0] : null;
  }

  /**
   * The innermost element holding all a row says. A click only travels up: Workday's search results (role="option",
   * menuItem) only hear the mouse go over them, and take the click in the promptLeafNode inside, which a click on the row
   * itself never reaches. Not whatever lies on top at the row's middle, which can be a cookie bar or nothing at all.
   */
  function rowHeart(row) {
    const text = dom().textOf(row);
    for (let at = row; ;) {
      const next = text && Array.from(at.children).find((c) => dom().textOf(c) === text);
      if (!next) return at;
      at = next;
    }
  }

  /** A row that opens rows of its own: a Workday category ("United Kingdom ›" over its schools), a submenu. */
  const isBranch = (row) =>
    row.matches('[aria-haspopup]:not([aria-haspopup="false"]), [aria-expanded="false"]') ||
    !!row.querySelector('[data-uxi-multiselectlistitem-hassubitems="true"]');

  /** Would a dropdown that took a pick say so: a prompt (its chip), a button with text on it, a box typed into? */
  const saysPick = (el, typed, want) =>
    isPrompt(el) ||
    (el.localName === 'input'
      ? !!typed && !want.includes(JTF.util.normalize(typed))
      : !!JTF.util.normalize(dom().textOf(el)) && !want.includes(JTF.util.normalize(dom().textOf(el))));

  /**
   * Choose `option` in `el`'s open list, and say it is chosen only once the widget has taken it. The row's own radio or
   * tick box is pressed when it has one, else the innermost element with its text; the next way only when that registered
   * nothing; then the keyboard, for widgets that take nothing else. The row is found again by its text before each if
   * the list was drawn anew, and one chosen already is left as it is. Returns the option's text, { text, kept } for one
   * that joined others with nothing to know it by, { drilled } for a category that opened its own rows, or null.
   */
  async function choose(el, option) {
    if (!option || !enabledRow(option)) return null;
    const was = describeOptions([option])[0];
    const text = dom().textOf(option);
    const want = JTF.util.normalize(text);
    const held = (c) => want && JTF.util.normalize(dom().textOf(c)) === want;
    if (isTicked(option, el) || chipsOf(el).some(held)) return text;
    const typed = el.localName === 'input' ? el.value : '';
    const native = dom().standsFor(el);
    const seen = {
      typed,
      rows: optionsKey(currentOptions(el)),
      box: boxText(el),
      state: shownState(el, typed),
      open: el.getAttribute('aria-expanded') === 'true',
      native,
      picks: native ? nativePicks(native, el).map((t) => JTF.util.normalize(t)) : [],
    };
    if (option.scrollIntoView) option.scrollIntoView({ block: 'nearest' });
    for (const type of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'mousemove']) {
      const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      const isEnter = type.endsWith('enter');
      // pointerenter/mouseenter never bubble per DOM spec (bubbling enter causes React/Floating-UI error #185 loops).
      const at = isEnter ? option : rowHeart(option);
      at.dispatchEvent(new Ctor(type, { bubbles: !isEnter, composed: !isEnter }));
    }
    let row = null;
    let pressed = null;
    for (const way of [rowControl, rowHeart]) {
      // Between two drawings of a list there may be no row at all.
      for (let i = 0; i < 6 && !(row = rowFor(el, option, was)); i++) await sleep(30);
      if (!row) return null;
      const spot = way(row);
      if (!spot || spot === pressed || !pointerClick(spot)) continue;
      pressed = spot;
      const took = await registered(el, { option: row, was, text, want, spot, ...seen });
      if (took || !listboxFor(el)) return took;
    }
    // Some widgets (including non-<input> comboboxes) only take the keyboard: highlight the option, then press Enter.
    // Never a prompt, whose Enter searches again.
    row = isPrompt(el) ? null : rowFor(el, option, was);
    if (!row || !(await chooseByKeyboard(el, row))) return null;
    return registered(el, { option: row, was, text, want, spot: null, ...seen });
  }

  /**
   * Wait for the widget to say it took a row just pressed: its chip, tick, text or hidden value, or the <select> it
   * stands in for; a list that closed is no proof on its own. `seen` is what choose() knew before the press.
   */
  async function registered(el, seen) {
    const { option, was, text, want, spot, typed, native } = seen;
    const start = Date.now();
    let ticked = false;
    for (let i = 0; ; i++) {
      await sleep(FAST_WAIT[i] ?? 50);
      const list = listboxFor(el);
      // Closed by its own word, though its menu is still sliding out of sight (Ant Design's takes 300 ms and more).
      const shut = !list || (seen.open && el.getAttribute('aria-expanded') === 'false');
      const row = rowFor(el, option, was);
      // The <select> a widget stands in for has the option: registered, whatever the widget shows (chosen's menu
      // stays in place, clipped, once closed).
      if (native && nativeTook(native, el, text, seen.picks)) return text;
      const news = shownState(el, typed) !== seen.state;
      if (list && row && isTicked(row, el)) {
        // A row that ticks its own box while the menu stays open for the next pick: a list that takes several, though
        // its chip shows at once (Workday's Skills; its single-choice prompts have radios and close). The box just
        // pressed ticks itself, so something else has to show it too, or nothing else ever will.
        const box = !!row.querySelector('input[type="checkbox"]');
        ticked = true;
        if (news || spot !== rowControl(row)) {
          if (box) takesSeveral.add(el);
          return text;
        }
      }
      // A menu that stays open ticks the item itself (Teamtailor shows "a, b, c, +2" once there are more than three).
      if (selectionShows(el, text, typed)) return text;
      if (shut && (news || (!list && !saysPick(el, typed, want)))) return text;
      // A chip beside the box while the menu stays open for the next pick, the row gone from it: a multi-select
      // (`kept`), though its list never said so.
      if (chipAdded(seen.box, boxText(el), text)) {
        keptPicks.set(el, [...(keptPicks.get(el) || []), text]);
        return { text, kept: true };
      }
      // Or the box shows the pick (a tag) while the menu stays open: Element Plus's multiple el-select, whose menu
      // doesn't say aria-multiselectable. A single choice's menu is closing by now; one still open takes several.
      if (want && !seen.box.includes(want) && boxText(el).includes(want)) {
        for (const w of FAST_WAIT) {
          if (!listboxFor(el)) break;
          await sleep(w);
        }
        if (listboxFor(el)) takesSeveral.add(el);
        return text;
      }
      // A category opening sub-options (Workday's "Social Media"): its own rows in the list's place, or below it.
      const now = currentOptions(el);
      if (now.length && optionsKey(now) !== seen.rows && (row ? isBranch(row) : !option.isConnected))
        return { drilled: true };
      const wait = isPrompt(el) ? PROMPT_PICK_WAIT : list ? PICK_WAIT : CLOSED_PICK_WAIT;
      if (Date.now() - start >= wait) break;
    }
    if (!ticked) return null;
    if (isTicked(rowFor(el, option, was) || option, el)) takesSeveral.add(el);
    return text;
  }

  /**
   * The search box an open dropdown's menu has (select2's, Choices'): where opening it put the cursor, inside the
   * widget or in the menu beside its list (select2's is appended to <body> with it).
   */
  function menuSearchBox(el) {
    const box = dom().deepActiveElement(el.ownerDocument);
    if (!box || box === el || box.localName !== 'input' || !/^(text|search)$/.test(box.type)) return null;
    if (box.readOnly || !dom().isVisible(box)) return null;
    if (dom().containsAcross(el, box)) return box;
    const vl = dom().valueList(el);
    if (vl) return dom().containsAcross(vl.root, box) ? box : null;
    const lb = listboxFor(el);
    if (!lb) return null;
    if (lb.contains(box)) return box;
    if (lb.id && (box.getAttribute('aria-controls') || '').split(/\s+/).includes(lb.id)) return box;
    for (let a = dom().parentOf(lb), i = 0; a && i < 4; a = dom().parentOf(a), i++)
      if (dom().containsAcross(a, box)) return dom().containsAcross(a, el) ? null : box;
    return null;
  }

  // Modal/drawer containers where dispatching Escape would dismiss the entire application dialog (Recruitee/Framer).
  const MODAL_ANCESTOR =
    '[role="dialog"], [aria-modal="true"], dialog, .modal, [class*="modal" i], [class*="drawer" i]';

  /** Is this dropdown still visibly open (has a visible listbox or remains aria-expanded="true")? */
  function isMenuOpen(el) {
    return !!listboxFor(el) || el.getAttribute('aria-expanded') === 'true';
  }

  /** Wait with 0ms microtask check then escalating 15->30->50ms backoff until the menu closes. */
  async function waitClosed(el, schedule = [0, 15, 30, 50, 50, 50]) {
    for (const delay of schedule) {
      if (delay === 0) await Promise.resolve();
      else await sleep(delay);
      if (!isMenuOpen(el)) return true;
    }
    return !isMenuOpen(el);
  }

  /**
   * Wait while a menu the widget already calls closed (aria-expanded="false") is still on screen: an MUI Select's menu
   * fades out for ~200 ms after a pick or Escape. Clicking the widget then would open it again, and the next dropdown
   * would find it still open.
   */
  async function menuGone(el) {
    if (!isMenuOpen(el)) return true;
    if (el.getAttribute('aria-expanded') === 'false' && listboxFor(el)) {
      for (const delay of [0, 15, 30, 50, 50, 50, 50, 50, 50]) {
        if (delay === 0) await Promise.resolve();
        else await sleep(delay);
        if (!listboxFor(el)) return true;
      }
    }
    return !isMenuOpen(el);
  }

  /** Something a click does something to: a control, or a heading that folds its section ("Education ▾"). */
  const PRESSABLE =
    'a, button, input, select, textarea, label, summary, [onclick], [tabindex]:not([tabindex="-1"]), [aria-expanded], [aria-controls], [role="button"], [role="tab"], [role="option"], [role="menuitem"], [role="link"], [role="combobox"]';

  /**
   * The headings and paragraphs of the page (`scope`) an outside click could land on without pressing anything: none that
   * is a control, is in one, or looks like one to the mouse (cursor: pointer).
   */
  function quietSpots(el, scope) {
    const lb = listboxFor(el);
    const apart = (a, b) => !dom().containsAcross(a, b) && !dom().containsAcross(b, a);
    return Array.from(scope.querySelectorAll('h1, h2, h3, h4, h5, p, legend')).filter(
      (n) =>
        apart(n, el) &&
        (!lb || apart(n, lb)) &&
        dom().isVisible(n) &&
        !dom().closestAcross(n, PRESSABLE) &&
        n.ownerDocument.defaultView.getComputedStyle(n).cursor !== 'pointer',
    );
  }

  /**
   * Click outside a menu that nothing else closes (Workable, Rippling, value lists, Workday's Skills), on nothing in
   * particular: the page's body, which is all the widgets listen for, and its first quiet spot if that isn't enough. A
   * form in a modal is clicked inside it, as its backdrop would close it all.
   */
  async function clickAway(el, inModal) {
    const doc = el.ownerDocument;
    if (!inModal) {
      pointerClick(doc.body);
      if (await waitClosed(el)) return;
    }
    const spot = quietSpots(el, inModal || el.form || doc.body)[0] || inModal;
    if (spot) pointerClick(spot);
    await waitClosed(el);
  }

  async function closeMenuOnce(el) {
    if (await menuGone(el)) return;
    const doc = el.ownerDocument;
    const typed = el.localName === 'input' && !buttonInput(el);
    const inModal = dom().closestAcross(el, MODAL_ANCESTOR);

    if (inModal) {
      // Inside a modal/drawer (Recruitee): NEVER dispatch Escape, which bubbles and wipes the whole application modal.
      // Try trigger-toggle first for buttons/divs, then a safe neutral click inside the modal container.
      if (!typed && isMenuOpen(el)) {
        pointerClick(el);
        if (await waitClosed(el)) return;
      }
      if (isMenuOpen(el)) {
        if (typed) {
          el.blur();
          focusOut(el);
        }
        await clickAway(el, inModal);
      }
      return;
    }

    key(typed ? el : dom().deepActiveElement(doc) || el, 'Escape');
    // The menu goes on the widget's next render (Radix Select) or fades out (MUI; Workday's Canvas Kit Select for 200 ms
    // after a pick, aria-expanded="true" all the while).
    if (await waitClosed(el, [0, 15, 30, 50, 50, 50, 50, 50])) return;

    // A button/div trigger that ignores Escape (Rippling's div[role="combobox"]): toggle it closed first.
    if (!typed && isMenuOpen(el)) {
      pointerClick(el);
      if (await waitClosed(el)) return;
    }

    // Still open (Workable's <input role="combobox">, Rippling's menuList, value lists, Workday Skills):
    // blur typed inputs and click outside the menu, so the listeners for that close it.
    if (isMenuOpen(el)) {
      if (typed) {
        el.blur();
        focusOut(el);
      }
      await clickAway(el, null);
    }
    await menuGone(el);
  }

  async function closeMenu(el) {
    await closeMenuOnce(el);
    // Chosen multi-select schedules a 50ms setTimeout(container_mousedown) on focus: let it settle so it neither
    // pops back open nor steals focus from the next widget filled 20ms later.
    if (el.closest && el.closest('.chosen-container-multi')) {
      await sleep(60);
      if (isMenuOpen(el)) await closeMenuOnce(el);
    }
  }

  /**
   * A list that only has the rows in view in the page (Ant Design's virtual lists show ~10 of 60 countries): the
   * element that scrolls it, when the rows it holds span much less than it scrolls through.
   */
  function virtualScroller(lb, opts, el) {
    if (!lb || opts.length < 2) return null;
    const doc = lb.ownerDocument;
    const own = [];
    for (let n = opts[0].parentElement; n && n !== lb.parentElement; n = n.parentElement) own.push(n);
    // Or the menu around the list scrolls it, search box and all (Revolut's): never the page, nor a dialog that holds
    // the dropdown too.
    const menu = [lb.parentElement, lb.parentElement && lb.parentElement.parentElement].filter(
      (n) =>
        n &&
        n !== doc.body &&
        n !== doc.documentElement &&
        !n.contains(el) &&
        /^(auto|scroll|overlay)$/.test(doc.defaultView.getComputedStyle(n).overflowY),
    );
    for (const n of [...own, ...menu]) {
      if (n.scrollHeight <= n.clientHeight + 4) continue;
      const span = opts[opts.length - 1].getBoundingClientRect().bottom - opts[0].getBoundingClientRect().top;
      return span < n.scrollHeight * 0.7 ? n : null;
    }
    return null;
  }

  /** Scroll a virtual list down from the top a screenful at a time, until `visit(rows in view)` says stop. */
  async function scrollThrough(el, box, visit) {
    for (let i = 0, top = 0; i < 100; i++) {
      const before = optionsKey(currentOptions(el));
      const from = box.scrollTop;
      box.scrollTop = top;
      // The list draws the rows now in view once it hears the scroll.
      for (let waited = 0; waited < 200 && box.scrollTop !== from; waited += 20) {
        await sleep(20);
        if (optionsKey(currentOptions(el)) !== before) break;
      }
      if (visit(currentOptions(el))) return true;
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) return false;
      top = box.scrollTop + Math.max(20, Math.floor(box.clientHeight * 0.8));
    }
    return false;
  }

  /** Every row of a virtual list, top to bottom, as describeOptions gives them. */
  async function readVirtualList(el, box) {
    const seen = [];
    await scrollThrough(el, box, (rows) => {
      for (const d of describeOptions(rows)) if (!seen.some((s) => s.text === d.text)) seen.push(d);
      return false;
    });
    return seen;
  }

  /**
   * In a virtual list nothing can be typed into, the row for `v`: every row is read by scrolling through the list,
   * the best one judged among them all (never the best of the ten in view), then scrolled back into view.
   * Returns { opts, idx } with idx -1 when none fits.
   */
  async function findInVirtualList(el, box, v, already) {
    const pool = (await readVirtualList(el, box)).filter((s) => !already.includes(s.text));
    const want = M().matchOption(pool, v);
    let opts = [];
    let idx = -1;
    if (want >= 0)
      await scrollThrough(el, box, (rows) => {
        opts = rows;
        idx = describeOptions(rows).findIndex((d) => d.text === pool[want].text);
        return idx >= 0;
      });
    return { opts, idx };
  }

  /**
   * Take back what a prompt picked that isn't yours, chip by chip with its own ×: a search for "Glasgow" whose only match
   * is Glasgow Caledonian picks it unasked. Other chips stay.
   */
  async function dropChips(el, chips) {
    for (const chip of chips) {
      const text = dom().textOf(chip);
      const off = chip.querySelector(
        '[data-automation-id="DELETE_charm"], [aria-label^="Remove" i], [title^="Remove" i]',
      );
      if (off) pointerClick(off);
      for (let i = 0; i < 20 && chipsOf(el).some((c) => dom().textOf(c) === text); i++) await sleep(25);
    }
  }

  /**
   * The category to open for `v` in a list of nothing but categories (isBranch): the country your school is in, or the
   * only one there is. Its index in `opts`, or -1.
   */
  function branchFor(opts, v) {
    if (!opts.length || !opts.every(isBranch)) return -1;
    const row = opts.length > 1 && v.place ? JTF.fields.placeCountry(v.place) : null;
    if (!row) return opts.length > 1 ? -1 : 0;
    return M().matchOption(describeOptions(opts), JTF.fields.countryVal(row[2]));
  }

  /**
   * Pick one option for `v` in an open (or openable) dropdown, skipping options already chosen.
   * Returns { chosen: text | null, opts, multi } — `multi` is read while the menu is open. `adds`: one of several to
   * add, which a list of tags may take though it doesn't offer it.
   */
  async function pickOne(el, v, searchable, already, asyncSuggest, adds) {
    const isDecline = v && (v.canonical === 'decline' || (M().canonicalOf && M().canonicalOf(v.text) === 'decline'));
    // A Workday prompt lists nothing before typing: go straight to it. So does a Places autocomplete, but it is opened
    // first: "Where are you currently based?" may be a closed list of countries, to be read and not searched by city.
    const straight = searchable && searchesOnEnter(el) && !v.many && !isDecline;
    if (straight) el.focus({ preventScroll: true });
    let opts = straight ? [] : await openMenu(el, searchable, isDecline, asyncSuggest);
    // The menu offered options when it opened, though a search may find none later.
    const offered = opts.length > 0;
    // What it listed then, before anything was typed, with every row in the page (see `listed` below).
    const whole = !virtualScroller(listboxFor(el), opts, el) ? offeredTexts(describeOptions(opts)) : [];
    const multi = isMulti(el);
    // A dropdown button whose menu has a search box of its own (select2, Choices): typing goes there.
    const box = searchable ? el : menuSearchBox(el);
    // Is that all it has? A list that opens on a page of a longer one isn't: Greenhouse's 2,466 schools and Tudor's 360
    // subjects show the first hundred, iCIMS's countries the first 25 under "— Make a Selection —".
    const pageful = [opts.length, whole.length].some((n) => PAGEFULS.has(n));
    let complete = whole.length > 0 && !(box && pageful);
    const pick = (value = v) => {
      const listed = describeOptions(opts);
      // A multi-select takes every slot or statement that fits, one per call, judged with the ones it took already
      // (react-select hides those): "None of these dates work" is never added to them. One ticked already stays.
      const list =
        value.many && multi
          ? M().matchAll([...listed, ...already.map((t) => ({ text: t, value: '' }))], value)
          : [M().matchOption(listed, value)];
      const idx = list.find(
        (i) =>
          i >= 0 && i < opts.length && !already.includes(dom().textOf(opts[i])) && !(multi && isTicked(opts[i], el)),
      );
      return idx == null ? -1 : idx;
    };
    // A virtual list (only the rows in view are in the page) with a search box is searched rather than read through
    // (Revolut's universities), and the option it offers for anything it lacks ("Other – not listed") waits until no
    // search found yours. So does a prompt's.
    const prompt = isPrompt(el);
    const virtual = !searchable && !v.many ? virtualScroller(listboxFor(el), opts, el) : null;
    const yours = (virtual || prompt) && box && v.fallback ? Object.assign({}, v, { fallback: null }) : v;
    // What stands in for yours where the list hasn't got it: the value's own fallback, or a school's "Other", as in a
    // <select> (fields-education leaves that one out of a search box, whose matches may still be on their way): each
    // name for it is searched for, as Pinterest's list has only "School Not Listed". Not in a prompt, whose page says when
    // "Others" is the one to pick.
    const instead =
      yours !== v
        ? v
        : v.kind === 'school' && !v.fallback && !prompt
          ? Object.assign({}, v, { fallback: ['Other', 'Not listed'], genericOther: true })
          : null;
    let idx = pick(yours);
    if (idx < 0 && virtual && !box) ({ opts, idx } = await findInVirtualList(el, virtual, v, already));
    // On the first page of a longer list, one only like yours is kept until yours was searched for: "Applied Economics"
    // is in Tudor's first hundred, "Economics" isn't.
    const same = (text) => (v.candidates || []).some((c) => JTF.util.normalize(c) === JTF.util.normalize(text));
    let spare = '';
    if (idx >= 0 && box && whole.length && !complete && /^(school|subject)$/.test(v.kind)) {
      spare = dom().textOf(opts[idx]);
      if (same(spare)) spare = '';
      else idx = -1;
    }
    let picksItself = false;
    /**
     * Type `query` and wait for its results, leaving them in `opts` and yours in `idx`. Returns the choice a prompt made
     * itself: Workday picks a search's only match ("United Kingdom" among its phone codes: the chip is there 0.4 s later
     * and no list is ever shown), so a chip that wasn't there before the search, and is your answer. One that isn't is
     * taken off again.
     */
    const search = async (query, value, minWait) => {
      const enters = searchesOnEnter(el);
      // Not yet this search's answer: the results an earlier one left open (Workday's Skills keeps its list open
      // after each pick, until the next search replaces it).
      const before = optionsKey(opts.length ? opts : currentOptions(el));
      const shown = enters ? listboxFor(el) : undefined;
      const held = chipsOf(el).map((c) => dom().textOf(c));
      const added = () => (enters ? chipsOf(el).filter((c) => !held.includes(dom().textOf(c))) : []);
      const isYours = (c) => M().matchOption([{ text: dom().textOf(c), value: '' }], value) === 0;
      const ask = async () => {
        if (dom().deepActiveElement(box.ownerDocument) !== box) box.focus({ preventScroll: true });
        typeQuery(box, query);
        if (enters) key(el, 'Enter');
        opts = await waitForOptions(el, SEARCH_WAIT, before, shown, enters ? () => added().length > 0 : null, minWait);
        idx = pick(value);
        const chips = added();
        picksItself = chips.length > 0;
        const mine = chips.find(isYours);
        const text = mine ? dom().textOf(mine) : null;
        await dropChips(el, mine ? [] : chips);
        return text;
      };
      let took = await ask();
      // If another widget's delayed timer stole focus and cleared our query mid-search, reclaim focus and retry once.
      const lost = !box.value && dom().deepActiveElement(box.ownerDocument) !== box;
      if (!took && !picksItself && idx < 0 && !listboxFor(el) && lost) took = await ask();
      // Results that only have the rows in view in the page: yours may be further down, or a better one than the first.
      const long = !took && (prompt || v.kind === 'school') ? virtualScroller(listboxFor(el), opts, el) : null;
      if (long && !(idx >= 0 && JTF.util.normalize(dom().textOf(opts[idx])) === JTF.util.normalize(v.text)))
        ({ opts, idx } = await findInVirtualList(el, long, value, already));
      // Results under categories of their own: the one your school's country is in, or the only one there is.
      if (!took && idx < 0) idx = branchFor(opts, value);
      return took;
    };
    const itsOwn = (took) => ({ chosen: took, opts: [], multi, offered: true, listed: [] });
    // The list as it opened, once what was typed is taken out again.
    const unfilter = async () => {
      if (!box || !box.value) return;
      const before = optionsKey(opts);
      clearQuery(box);
      opts = await waitForOptions(el, 900, before);
    };
    // Has the list had its say on yours: what it has, or that it has nothing? Not while it is still loading.
    let answered = complete;
    let heard = offered; // …and has it shown anything at all, opened or searched?
    // Statements and slots are judged against the whole list as it opened: typing would only hide some. So it would of
    // any list that shows all it has (Maven's countries, searched for "London", "London, Greater London"…); one of
    // schools or of things to add, or with a search box of its own (Sesame's dialling codes, "Afghanistan +93" and
    // "Albania +355" first), may show only a few to start with, so it gets one search.
    const readWhole = complete && box === el && !adds && v.kind !== 'school';
    if (idx < 0 && box && !v.many && !readWhole) {
      const { full, narrow } = searchQueries(v);
      let sawAny = false;
      let unheard = 0;
      for (const query of complete ? full.slice(0, 1) : narrow ? [...full, narrow] : full) {
        // A single word is a last resort: when the full spelling already listed options, they were all
        // judged above, and a vaguer query would only invite the wrong pick.
        if (query === narrow && sawAny) break;
        // (A list of schools is nearly always a server's: asked 0.3 to 0.5 s after the last key, then on its way.)
        const took = await search(query, yours, asyncSuggest ? 900 : v.kind === 'school' ? 700 : 0);
        if (took) return itsOwn(took);
        if (opts.length) sawAny = heard = true;
        if (idx >= 0) break;
        answered = !isLoading(el) && (opts.length > 0 || saysNone(el));
        // Typing only hid some of what it showed: that was all it has, and none of it is yours.
        complete = complete || (opts.length > 0 && offeredTexts(describeOptions(opts)).every((t) => whole.includes(t)));
        if (complete) break;
        // No suggestions at all: not a dropdown (one that asks a server for them gets a second search to show some).
        if (!opts.length && !listboxFor(el) && !picksItself && (!asyncSuggest || ++unheard > 1)) break;
      }
      // Searchable EEO comboboxes (Rippling, Pinpoint): typing "Decline to answer" filters out "Prefer not to say" /
      // "I do not wish to disclose". Clear the filter and match against unfiltered options (or decline stems).
      if (idx < 0 && isDecline && box.isConnected) {
        if (box.value) {
          const before = optionsKey(opts);
          clearQuery(box);
          opts = await waitForOptions(el, 350, before);
          idx = pick(yours);
        }
        if (idx < 0) {
          for (const stem of ['prefer not', 'not to', 'decline', 'disclose']) {
            const before = optionsKey(opts);
            typeQuery(box, stem);
            opts = await waitForOptions(el, 350, before);
            idx = pick(yours);
            if (idx >= 0) break;
          }
        }
      }
    }
    if (idx < 0 && spare) {
      await unfilter();
      idx = opts.findIndex((o) => dom().textOf(o) === spare);
    }
    // Yours isn't in it: the option for that, among all it has, or searched for by its name ("Other").
    if (idx < 0 && instead && complete) {
      await unfilter();
      idx = pick(instead);
    } else if (idx < 0 && instead && box && (answered || yours !== v))
      for (const query of instead.fallback.slice(0, prompt ? 1 : 2)) {
        if (!box.isConnected) break;
        const took = await search(query, instead);
        if (took) return itsOwn(took);
        if (opts.length) heard = true;
        if (idx >= 0) break;
      }
    // `listed`: the options read when none was yours, for whoever answers the question next (see fillCombo).
    // (A Workday prompt always answers, with "No Items." when it has none: never silent.)
    const silent = !!box && !heard && !prompt;
    if (idx < 0) return { chosen: null, opts, multi, offered, listed: whole, silent };
    let chosen = await choose(el, opts[idx]);
    // A two-level list (Workday's "Social Media" > "LinkedIn"): the category opened its own options; pick from those.
    for (let depth = 0; chosen && chosen.drilled && depth < 2; depth++) {
      opts = currentOptions(el);
      idx = pick();
      chosen = idx >= 0 ? await choose(el, opts[idx]) : null;
    }
    // A multi-select that only showed itself by keeping its menu open beside the new chip, or after a pick.
    const kept = !!(chosen && chosen.kept);
    if (kept) chosen = chosen.text;
    return { chosen: chosen && chosen.drilled ? null : chosen, opts, multi: multi || kept || isMulti(el), offered };
  }

  /**
   * Free-text checkout street address autocomplete (Shopify Checkout's billing-address1 with
   * autocomplete="shipping|billing address-line1"): accepts exact typed street text directly; blindly clicking a
   * Google Places suggestion mutates "742 Evergreen Terrace" into "... Rd". ATS role="combobox" address pickers with
   * autocomplete="off" (Paylocity's public-site-address-address-1) do require selecting a suggestion.
   */
  function isFreeTextAddressCombo(field) {
    const { el, desc } = field;
    if (!el || el.localName !== 'input' || !typeable(el)) return false;
    if (searchesOnEnter(el) || dom().standsFor(el) || dom().suggestsBeside(el)) return false;
    const acTokens =
      (desc && desc.autocompleteTokens) || (desc && desc.autocomplete ? desc.autocomplete.split(/\s+/) : []);
    const isStreetAc = acTokens.some((t) => t === 'address-line1' || t === 'street-address');
    if (!isStreetAc) return false;
    const s = (desc && desc.signals) || {};
    const text = `${s.label || ''} ${s.describedby || ''} ${s.nearby || ''}`;
    if (/\bselect (a |an )?(location|address) from (the )?(dropdown|list)\b/i.test(text)) return false;
    return true;
  }

  /**
   * Remote async location/address autocomplete (Shopify's _systemfield_location_label, Paylocity's Address Line 1):
   * queries Places/Mapbox after typing without always showing a spinner, so wait past the 350ms local-filter bail.
   */
  function isAsyncSuggestCombo(field, v) {
    const { el, desc } = field;
    if (!el || el.localName !== 'input' || !typeable(el)) return false;
    if (searchesOnEnter(el) || dom().standsFor(el) || isFreeTextAddressCombo(field)) return false;
    const s = (desc && desc.signals) || {};
    const hints = `${s.name || ''} ${s.id || ''} ${s.label || ''} ${s.placeholder || ''} ${s.describedby || ''} ${s.nearby || ''}`;
    if (/\bselect (a |an )?(location|address) from (the )?(dropdown|list)\b/i.test(hints)) return true;
    if (/\b(location|address[-_]?1|address[-_]?line[-_]?1|street[-_]?address)\b/i.test(`${s.name || ''} ${s.id || ''}`))
      return true;
    return !!(v && v.kind === 'location');
  }

  /**
   * Pick `v` in a custom dropdown. { status: 'filled', value } or { status: 'nomatch', options }: the options the
   * list offered when none of them was yours (a button's menu, read whole as it opened; none for a box that searches
   * as you type), so the question can be looked at again with them and never needs opening a second time to ask.
   * `silent`: it showed nothing at all, whatever was typed: its server may only have been slow or down for a moment.
   */
  async function fillCombo(field, v) {
    const el = field.el;
    const isInput = el.localName === 'input';
    const searchable = typeable(el);

    // Street-address autocomplete (Shopify billing-address1): keep exact user street text unless the widget clears
    // it on blur or demands picking a dropdown suggestion.
    if (searchable && !v.many && isFreeTextAddressCombo(field)) {
      const full = M().formatForText(v, field.desc) || v.text;
      if (full) {
        typeValue(el, full);
        await closeMenu(el);
        await sleep(50);
        if (textTook(el, full) && !complaint(el)) return { status: 'filled', value: full, typed: true };
      }
    }

    const items = v.kind === 'list' ? v.items.map((item) => JTF.fields.val(item)) : null;
    const chosen = [];
    let sawOptions = false;
    let listed = [];
    let silent = false;
    let multi = isMulti(el);
    const queue = multi && items ? items.slice() : [v];

    const asyncSuggest = searchable && !v.many && isAsyncSuggestCombo(field, v);
    while (queue.length) {
      const value = queue.shift();
      const r = await pickOne(el, value, searchable, chosen, asyncSuggest, !!items);
      if (r.listed && r.listed.length) listed = r.listed;
      silent = !!r.silent;
      if (r.opts.length || r.offered || listboxFor(el)) sawOptions = true;
      if (r.chosen) chosen.push(r.chosen);
      else if (isInput && !buttonInput(el) && (sawOptions || !searchable || v.many || searchesOnEnter(el))) {
        clearQuery(el);
        // Emptied, a filtering menu lists every option again on its next render, the first one highlighted (Downshift
        // picks that one when the box loses focus): let it render, so it is closed below rather than blurred.
        await sleep(30);
      }
      // A multi-select only shows itself once open: then take every listed item, not just the first.
      if (!multi && r.multi && items) {
        multi = true;
        queue.push(...items.filter((it) => !chosen.some((c) => M().matchOption([{ text: c }], it) === 0)));
      }
      if (!multi && r.multi && v.many) multi = true;
      // As many as the page asks for: Tudor's "Choose one of our office locations." under a list that takes several.
      if (v.maxChoices && chosen.length >= v.maxChoices) break;
      // Every slot or statement that fits: ask again until none is left.
      if (multi && v.many && r.chosen && chosen.length < 40) queue.push(v);
      if (!multi) break;
      // Let multi-select widgets (Tom Select, select2) flush post-pick setTimeout/rAF input resets before next query.
      if (r.chosen && queue.length) await nextFrame();
    }

    // A prompt only keeps a picked suggestion: typed text would be wiped as soon as the box loses focus.
    if (!chosen.length && searchable && !sawOptions && !v.many && !searchesOnEnter(el)) {
      // A plain text box whose suggestions never appeared: type the full value and see if it sticks.
      const full = M().formatForText(v, field.desc) || v.text;
      typeQuery(el, full);
      fire(el, 'change');
      el.blur();
      await sleep(60);
      if (el.value === full) return { status: 'filled', value: full, typed: true };
      return { status: 'nomatch', silent };
    }

    await closeMenu(el);
    if (isInput) el.blur();
    return chosen.length
      ? { status: 'filled', value: chosen.join(', ') }
      : { status: 'nomatch', options: listed, multi, silent };
  }

  /**
   * Open a closed combobox ONCE, read its options, and let the caller either pick an option while still open or
   * close cleanly (Contract 2: enables single-open secondLook / peekAndPick without double-opening menus).
   */
  async function openAndRead(field) {
    const empty = { open: false, options: [], multi: false, close: async () => {}, pick: async () => false };
    if (!field || (field.kind !== 'combo' && field.kind !== 'combobox')) return empty;
    const el = field.el;
    const isInput = el.localName === 'input';
    const searchable = typeable(el);
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      await closeMenu(el);
      if (isInput) el.blur();
    };
    const opts = await openMenu(el, searchable);
    const lb = listboxFor(el);
    const open = opts.length > 0 || !!lb;
    const multi = isMulti(el);
    const box = virtualScroller(lb, opts, el);
    let options;
    if (box) {
      const read = await readVirtualList(el, box);
      options = read.map((o) => ({ text: o.text, value: o.value, el: null }));
    } else {
      const described = describeOptions(opts);
      options = described.map((o, i) => ({ text: o.text, value: o.value, el: opts[i] }));
    }
    const pick = async (opt) => {
      if (closed || !opt) return false;
      const descriptor = opt.nodeType === 1 ? options.find((o) => o.el === opt) : opt;
      if (!descriptor) return false;
      const want = typeof descriptor === 'string' ? { text: descriptor } : descriptor;
      const same = (row) => {
        const item = describeOptions([row])[0];
        return enabledRow(row) && item.text === want.text && (want.value == null || item.value === want.value);
      };
      const matches = currentOptions(el).filter(same);
      let target = matches.length === 1 ? matches[0] : matches.find((row) => row === want.el) || null;
      if (!matches.length && box) {
        const r = await findInVirtualList(el, box, { text: want.text, candidates: [] }, []);
        target = r.idx >= 0 && same(r.opts[r.idx]) ? r.opts[r.idx] : null;
      }
      if (!target) return false;
      const picked = await choose(el, target);
      if (picked) {
        await close();
        return true;
      }
      return false;
    };
    return { open, options, multi, close, pick };
  }

  /**
   * The options a custom dropdown offers, read by opening it and closing it again without choosing anything:
   * { options: [text], multi }. A searchable box that only lists matches for what's typed gives no options.
   */
  async function peekOptions(field) {
    if (!field || (field.kind !== 'combo' && field.kind !== 'combobox')) return null;
    const handle = await openAndRead(field);
    try {
      return { options: offeredTexts(handle.options), multi: handle.multi };
    } finally {
      await handle.close();
    }
  }

  // A list that takes several, by its box's class: react-select's "react-select__value-container--is-multi", Ant Design's
  // mode="multiple" ("ant-select-multiple"), with no aria-multiselectable.
  const SEVERAL = '[class*="is-multi" i], [class*="isMulti" i], [class*="--multi" i], [class*="select-multiple" i]';
  const saysSeveral = (el) => !!dom().closestAcross(el, SEVERAL);

  function isMulti(el) {
    if (takesSeveral.has(el)) return true;
    const vl = dom().valueList(el);
    if (vl) return vl.multiple;
    // The <select> a widget stands in for says so itself (chosen's and Tom Select's lists don't).
    const native = dom().standsFor(el);
    if (native) return native.multiple;
    const lb = listboxFor(el);
    if (lb && lb.getAttribute('aria-multiselectable') === 'true') return true;
    // A menu of ticks ("How did you hear about us?" on Teamtailor) takes several.
    if (lb && lb.querySelector('[role="menuitemcheckbox"]')) return true;
    if (el.getAttribute('aria-multiselectable') === 'true') return true;
    return saysSeveral(el);
  }

  /* ------------------------------------------------------------ popups */

  const POPUP =
    '[role="listbox"], [role="dialog"], [role="grid"], .react-datepicker-popper, .vc-date-picker-content, .flatpickr-calendar.open, .ant-picker-dropdown, .ui-datepicker, .air-datepicker, .datepicker-dropdown, [class*="datepicker" i][class*="popper" i], [class*="DayPicker" i]';

  /**
   * The popups on the page: `shown` (visible), and `present` (laid out, however transparent). A picker fading in
   * starts at opacity 0 (jQuery UI's datepicker), so one that has just appeared counts as open; one that sits there
   * transparent while closed was already present before.
   */
  function openPopups(doc) {
    const all = dom()
      .queryAllDeep(doc, POPUP)
      .filter((p) => !dom().closestAcross(p, '[data-jtf-ui]'));
    return {
      shown: all.filter((p) => dom().isVisible(p)),
      present: all.filter((p) => dom().isVisible(p, { ignoreOpacity: true })),
    };
  }

  /**
   * A date picker or suggestion list that typing opened (react-datepicker's calendar on Ashby) is closed again:
   * Escape, then a click outside. Popups that were open before (an application in a modal) are left alone.
   */
  async function closePopups(el, before) {
    // A date still being typed in parts (typeKeys) is finished first.
    const pending = typing.get(el);
    if (pending) {
      typing.delete(el);
      await pending;
    }
    if (!before) return;
    const doc = el.ownerDocument;
    const fresh = () => {
      const now = openPopups(doc);
      const opened = [
        ...now.present.filter((p) => !before.present.includes(p)),
        ...now.shown.filter((p) => !before.shown.includes(p)),
      ];
      return opened.filter((p) => !dom().containsAcross(p, el));
    };
    // Widgets open on focus synchronously: nothing new now means nothing to close (and no time lost per box). Tally's
    // calendar is drawn a moment after, and stood open over the next question.
    if (!fresh().length && isCalendarBox(el)) await sleep(60);
    if (!fresh().length) return;
    if (fresh().some((p) => p.matches(CALENDAR) || p.querySelector(CALENDAR))) calendars.add(el);
    // Escape or a click outside would also close a modal the form itself sits in, or cancel an Ant Design RangePicker
    // after only its first box is typed: leave those alone.
    const modal = '[role="dialog"], [aria-modal="true"]';
    if (dom().closestAcross(el, modal) || before.present.some((p) => p.matches(modal))) return;
    const range = dom().closestAcross(el, '.ant-picker-range');
    if (range && Array.from(range.querySelectorAll('input')).some((i) => !i.value)) return;
    const active = dom().deepActiveElement(doc);
    if (active && active !== el && active !== doc.body) key(active, 'Escape');
    key(el, 'Escape');
    await Promise.resolve();
    if (!fresh().length) return;
    await sleep(30);
    if (!fresh().length) return;
    for (const type of ['mousedown', 'mouseup', 'click'])
      doc.body.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: doc.defaultView }));
    await sleep(30);
  }

  /* ---------------------------------------------------------- calendars */

  // Calendar widgets: react-datepicker (Phenom, Ashby), Flatpickr, Ant Design (.ant-picker), MUI X DateCalendar,
  // Bootstrap/jQuery/Air datepickers, and ARIA datepicker dialogs (aria-haspopup="dialog|grid").
  const CALENDAR_INPUT =
    '.react-datepicker__input-container, .react-datepicker-wrapper, .flatpickr-wrapper, .ant-picker, .el-date-editor, .datepicker, .air-datepicker, [class*="datepicker" i], [class*="date-picker" i]';
  const CALENDAR_INPUT_CLASS = /\b(flatpickr-input|hasDatepicker|datepicker|date-picker|air-datepicker)\b/i;
  const CALENDAR =
    '.react-datepicker, .flatpickr-calendar.open, .ant-picker-dropdown, .MuiDateCalendar-root, .air-datepicker, .datepicker-dropdown, .ui-datepicker';
  const calendars = new WeakSet(); // plain boxes seen to open one (bootstrap-datepicker marks nothing on its box)
  const isCalendarBox = (el) =>
    !!el &&
    el.localName === 'input' &&
    (calendars.has(el) ||
      !!dom().vCalendar(el) ||
      !!dom().closestAcross(el, CALENDAR_INPUT) ||
      CALENDAR_INPUT_CLASS.test(String(el.className || '')) ||
      el.hasAttribute('data-datepicker') ||
      el.hasAttribute('data-flatpickr') ||
      /^(dialog|grid)$/.test((el.getAttribute('aria-haspopup') || '').toLowerCase()));
  const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

  /** The calendar a box opened: the one beside it (react-datepicker / flatpickr), else a newly opened popup. */
  function calendarOf(el, before) {
    const vc = dom().vCalendar(el);
    if (vc) return vc.querySelector('.vc-container.vc-monthly');
    const wrapper = dom().closestAcross(el, CALENDAR_INPUT);
    const parent = wrapper && dom().parentOf(wrapper);
    const beside = parent && parent.querySelector(CALENDAR);
    if (beside && dom().isVisible(beside, { ignoreOpacity: true })) return beside;
    const fresh = openPopups(el.ownerDocument).present.filter((p) => !before.present.includes(p));
    const matched = fresh.map((p) => (p.matches(CALENDAR) ? p : p.querySelector(CALENDAR))).find(Boolean);
    if (matched) return matched;
    // Generic ARIA grid/dialog calendar popup opened by this input.
    return (
      fresh.find(
        (p) =>
          p.matches('[role="grid"], [role="dialog"]') &&
          !!p.querySelector('button[role="gridcell"], [role="gridcell"] button, .flatpickr-day, .ant-picker-cell'),
      ) || null
    );
  }

  /** The year and month a calendar shows: supports react-datepicker, Flatpickr, Ant Design, MUI X, Air/Bootstrap. */
  function shownPeriod(cal) {
    // VCalendar gives each day its ISO date. Works even when the month heading isn't in English.
    const vc = cal.querySelector('.vc-day.in-month');
    const iso = vc && /\bid-(\d{4})-(\d{2})-/.exec(vc.className);
    if (iso) return { year: +iso[1], month: +iso[2] };
    const month = cal.querySelector('.react-datepicker__month');
    const m = month && /(\d{4})-(\d{2})/.exec(month.getAttribute('aria-label') || '');
    if (m) return { year: +m[1], month: +m[2] };
    // Flatpickr: month <select> + numeric year <input class="cur-year">.
    const fpMonth = cal.querySelector('.flatpickr-monthDropdown-months');
    const fpYear = cal.querySelector('input.cur-year');
    if (fpYear && /^\d{4}$/.test(fpYear.value)) {
      const mIdx = fpMonth ? +fpMonth.value + 1 : 1;
      return { year: +fpYear.value, month: mIdx };
    }
    // Ant Design: separate year and month header buttons.
    const antYear = cal.querySelector('.ant-picker-year-btn');
    const antMonth = cal.querySelector('.ant-picker-month-btn');
    if (antYear) {
      const y = /\b(\d{4})\b/.exec(antYear.textContent || '');
      if (y) {
        const mt = JTF.util.normalize(antMonth ? antMonth.textContent : '');
        const mi = MONTH_NAMES.findIndex((n) => new RegExp(`\\b${n}`).test(mt));
        return { year: +y[1], month: mi >= 0 ? mi + 1 : 1 };
      }
    }
    const title = cal.querySelector(
      '.react-datepicker__current-month, .react-datepicker-year-header, .MuiPickersCalendarHeader-label, .flatpickr-current-month, .datepicker-switch, .air-datepicker-nav--title, .ui-datepicker-title',
    );
    const t = JTF.util.normalize(title ? title.textContent : '');
    const y = /\b(\d{4})\b/.exec(t);
    if (!y) return null;
    const name = MONTH_NAMES.findIndex((n) => new RegExp(`\\b${n}`).test(t));
    return { year: +y[1], month: name >= 0 ? name + 1 : 1 };
  }

  /** Set a calendar's own year or month <select> (Phenom's header, dropdownMode="select", Flatpickr) the way a pick does. */
  function chooseIn(select, index) {
    if (index < 0 || select.selectedIndex === index) return;
    setNativeValue(select, select.options[index].value);
    fire(select, 'change');
  }

  /**
   * Bring `want` ({ year, month }) into view: through the header's year/month lists or Flatpickr year input when
   * present, else its arrows, a month (a year, for a month picker) at a time, until the calendar shows it or stops.
   */
  async function showPeriod(el, before, want, step) {
    const cal = () => calendarOf(el, before);
    if (!cal()) return;
    const fpYear = cal().querySelector('input.cur-year');
    if (fpYear && String(want.year) !== fpYear.value) {
      setNativeValue(fpYear, String(want.year));
      fire(fpYear, 'input');
      fire(fpYear, 'change');
    }
    for (const select of cal().querySelectorAll('select')) {
      const opts = Array.from(select.options, (o) => JTF.util.normalize(o.text));
      if (opts.length && opts.every((t) => /^\d{4}$/.test(t))) chooseIn(select, opts.indexOf(String(want.year)));
      else if (opts.length === 12 && opts.every((t, i) => t.startsWith(MONTH_NAMES[i])))
        chooseIn(select, want.month - 1);
    }
    await sleep(30);
    const target = step === 'year' ? want.year : want.year * 12 + want.month;
    for (let i = 0; i < 400; i++) {
      const shown = cal() && shownPeriod(cal());
      if (!shown) return;
      const at = step === 'year' ? shown.year : shown.year * 12 + shown.month;
      if (at === target) return;
      const back = at > target;
      const arrow = Array.from(cal().querySelectorAll('button, span[class*="prev" i], span[class*="next" i]')).find(
        (b) => {
          const cls = String(b.className || '');
          const lbl = b.getAttribute('aria-label') || b.getAttribute('title') || '';
          return back
            ? /navigation--previous|vc-prev|prev-month|header-prev-btn|ui-datepicker-prev|nav--action.*prev/i.test(
                cls,
              ) || /^previous\b|^prev\b/i.test(lbl)
            : /navigation--next|vc-next|next-month|header-next-btn|ui-datepicker-next|nav--action.*next/i.test(cls) ||
                /^next\b/i.test(lbl);
        },
      );
      if (!arrow || arrow.disabled || !pointerClick(arrow)) return;
      // VCalendar slides the month out and replaces the grid after the animation.
      if (arrow.classList.contains('vc-arrow')) {
        for (let n = 0; n < 20; n++) {
          await sleep(25);
          const p = cal() && shownPeriod(cal());
          if (p && p.year * 12 + p.month !== at) break;
        }
      } else await sleep(i % 12 === 11 ? 20 : 0);
      const now = cal() && shownPeriod(cal());
      if (!now || (step === 'year' ? now.year : now.year * 12 + now.month) === at) return;
    }
  }

  const cellOff = (c) =>
    c.getAttribute('aria-disabled') === 'true' ||
    c.disabled ||
    /--disabled\b|flatpickr-disabled|ant-picker-cell-disabled|\bdisabled\b/.test(String(c.className || ''));

  /**
   * Pick a date in its calendar as a person does, for a box that takes no typing or is readonly: react-datepicker,
   * Flatpickr, Ant Design, MUI X, Air/Bootstrap/jQuery UI. True when the box then holds a date; false otherwise.
   */
  async function pickInCalendar(el, v) {
    const d = v.date;
    if (!d || !d.year || !isCalendarBox(el)) return false;
    const before = openPopups(el.ownerDocument);
    // Already open from the writes before? Most calendars open on focus + click.
    el.focus({ preventScroll: true });
    pointerClick(el);
    await sleep(60);
    const cal = calendarOf(el, before);
    if (!cal) return false;
    const mode = cal.querySelector('.react-datepicker__month-text')
      ? 'month'
      : cal.querySelector('.react-datepicker__year-text')
        ? 'year'
        : 'day';
    const want = { year: d.year, month: d.month || v.typicalMonth || 1, day: d.day || 1 };
    await showPeriod(el, before, want, mode === 'day' ? 'month' : 'year');
    const now = calendarOf(el, before);
    let cell = null;
    if (now && mode === 'month') {
      const cells = Array.from(now.querySelectorAll('.react-datepicker__month-text'));
      cell =
        cells.find((c) => c.classList.contains(`react-datepicker__month-${want.month - 1}`)) ||
        (cells.length === 12 ? cells[want.month - 1] : null);
    } else if (now && mode === 'year') {
      cell = Array.from(now.querySelectorAll('.react-datepicker__year-text')).find(
        (c) => c.textContent.trim() === String(want.year),
      );
    } else if (now) {
      const iso = `${want.year}-${String(want.month).padStart(2, '0')}-${String(want.day).padStart(2, '0')}`;
      cell =
        now.querySelector(`.vc-day.in-month.id-${iso} .vc-day-content`) ||
        now.querySelector(`td.ant-picker-cell-in-view[title="${iso}"]`) ||
        Array.from(now.querySelectorAll('.react-datepicker__day')).find(
          (c) => !/--outside-month/.test(c.className) && +c.textContent.trim() === want.day,
        ) ||
        Array.from(now.querySelectorAll('.flatpickr-day:not(.prevMonthDay):not(.nextMonthDay)')).find(
          (c) => +c.textContent.trim() === want.day,
        ) ||
        Array.from(
          now.querySelectorAll(
            '.MuiPickersDay-root, button[role="gridcell"], [role="gridcell"] button, td.day:not(.old):not(.new), .air-datepicker-cell.-day-:not(.-other-month-)',
          ),
        ).find((c) => !c.matches('.MuiPickersDay-dayOutsideMonth') && +c.textContent.trim() === want.day);
    }
    if (cell && !cellOff(cell)) {
      pointerClick(cell);
      await sleep(60);
    }
    await closePopups(el, before);
    return !!(cell && !cellOff(cell) && textIn(el));
  }

  /* ------------------------------------------------------------- files */

  function dataUrlToFile(doc) {
    const [, meta, data] = doc.dataUrl.match(/^data:([^,]*),(.*)$/s) || [];
    if (data == null) throw new Error('Bad document');
    const isB64 = /;base64$/.test(meta);
    const raw = isB64 ? atob(data) : decodeURIComponent(data);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new File([bytes], doc.name, { type: doc.type || 'application/octet-stream', lastModified: Date.now() });
  }

  // upload -> how often the same documents were put into it: a page that couldn't take them twice is left alone.
  const sent = new WeakMap();
  /** How often this upload was given the documents it was given last. */
  const timesSent = (el) => (sent.get(el) || { times: 0 }).times;

  /**
   * Put one document or several (in that order) into a file box. `keep`: after the files it already holds, but for
   * those named in `keep.except` and those of the same name as a new one, which give way to the new ones.
   */
  function setFile(el, docs, keep) {
    const files = [].concat(docs).map(dataUrlToFile);
    const names = files.map((f) => f.name).join('\n');
    const before = sent.get(el);
    sent.set(el, { names, times: before && before.names === names ? before.times + 1 : 1 });
    const gone = new Set([...files.map((f) => f.name), ...((keep && keep.except) || [])]);
    const dt = new DataTransfer();
    if (keep) for (const f of Array.from(el.files || [])) if (!gone.has(f.name)) dt.items.add(f);
    for (const f of files) dt.items.add(f);
    el.files = dt.files;
    fire(el, 'input');
    fire(el, 'change');
  }

  /**
   * Show an upload kept folded away until you say how you'll give your CV, once the file is in it: JazzHR's "Attach
   * resume or Paste resume" stood there as before, with nothing to say your CV was attached. Only where pasting it is
   * the other way: an "Upload resume" alone beside a hidden box opens the file picker, or a menu of its own.
   */
  function unfold(el) {
    let fold = null;
    for (let a = el.parentElement, i = 0; a && i < 4 && !fold; a = a.parentElement, i++)
      if (getComputedStyle(a).display === 'none') fold = a;
    if (!fold || !fold.parentElement || getComputedStyle(el).display === 'none') return;
    const opens = Array.from(
      fold.parentElement.querySelectorAll('button, a[href="#"], a:not([href]), [role="button"]'),
    );
    const ways = opens.filter((b) => dom().isVisible(b) && !fold.contains(b)).map((b) => ({ b, text: triggerText(b) }));
    const attach = ways.find(({ text }) => UPLOAD_TRIGGER.test(text) && !CLOUD_OPTION.test(text));
    if (!attach || !ways.some(({ text }) => /\bpaste\b/.test(text))) return;
    // (The page's own click on the box that is now showing would open the picker: caught, as attachVia's is.)
    const shut = (e) => e.target.type === 'file' && e.preventDefault();
    el.addEventListener('click', shut, true);
    pointerClick(attach.b);
    setTimeout(() => el.removeEventListener('click', shut, true), 300);
  }

  /* ------------------------------------------------------ upload menus */

  // Upload tiles whose file box only exists once you choose where the file comes from: SuccessFactors' "Upload a
  // Resume" (its N:_attachIcon) opens "Upload from Device / Upload from Dropbox / Sign in with Google", and only
  // the box that "Upload from Device" makes uploads anything (a file put straight into an earlier one stays
  // "Uploading…" for ever). Phenom, iCIMS and others have the same kind of menu.
  const UPLOAD_TRIGGER =
    /^(upload|attach|add|choose|select|browse)( a| an| your| my| new)? (resume|cv|curriculum vitae|cover letter|letter|document|file|attachment|transcript)s?\b/;
  const DROPZONE_TRIGGER =
    /\b(drop|drag\s*(and|&)\s*drop)\s+(a\s+|an\s+|your\s+)?(resume|cv|cover letter|document|file)s?\b/i;
  const DEVICE_OPTION =
    /^(upload|select|choose|browse|pick|attach|add)?( a)?( file)?( from)?( my| this| your| the| local)? ?(device|computer|desktop|pc|mac|local (drive|disk|files?)|files?|hard drive)$|^(choose|select|browse for) (a )?files?$|\bvon (meinem |diesem )?gerat\b|\bdepuis (l |mon |votre )?(appareil|ordinateur)\b|\bdesde (el |mi |su )?(dispositivo|equipo|ordenador)\b/;
  // Never chosen or clicked: third-party imports (Indeed, LinkedIn, Dropbox, Google Drive), manual entry, or "or Paste resume".
  const CLOUD_OPTION =
    /dropbox|google|drive|one ?drive|\bbox\b|icloud|linked ?in|indeed|seek|\burl\b|\blink\b|\bpaste\b|\bimport\b|\bmanual\b|sign ?in|log ?in|cloud|camera|photo|scan|apply (with|using)\b|use my\b/;
  // Avature's "Upload Resume: From Device" (Bain): its hidden file box only counts once the button has opened it.
  const RESUME_METHOD = '.uploadResumeTriggerFile, a[data-registermethod="file"]';
  const TRIGGERS = 'button, a, [role="button"], [role="link"], [id$=":_attachIcon"], [tabindex]:not([tabindex="-1"])';
  const MENU_ITEMS = '[role="menuitem"], [role="option"], [role="button"], button, a, li, label';

  const triggerText = (el) =>
    JTF.util.normalize(dom().textOf(el) || el.getAttribute('aria-label') || el.getAttribute('title') || '');

  /** Rough upload role ('cover' vs 'transcript' vs 'resume') to tell whether a native file input already handled it. */
  const uploadRole = (text) => {
    const t = JTF.util.normalize(text);
    if (/\bcover letter\b/.test(t)) return 'cover';
    if (/\btranscript\b/.test(t)) return 'transcript';
    return 'resume';
  };

  /**
   * The upload tiles on a page that have no file box yet: [{ el, box, desc }], `desc` being what to classify it
   * by (its own wording and the label of its row: "* Resume", "Additional Documents (References…)").
   */
  function uploadTriggers(doc) {
    const found = dom()
      .queryAllDeep(doc, TRIGGERS)
      .filter((el) => {
        if (!dom().isVisible(el) || dom().closestAcross(el, '[data-jtf-ui]') || el.disabled) return false;
        // Never a link that leaves the page or a button that submits its form.
        if (el.localName === 'a' && !/^(#|javascript:|$)/i.test((el.getAttribute('href') || '').trim())) return false;
        if (submits(el)) return false;
        const text = triggerText(el);
        // Never click "or Paste resume" (JazzHR), "Use My Indeed Resume" / "Apply Using LinkedIn" (Breezy), or cloud imports.
        if (!el.matches(RESUME_METHOD) && !/:_attachIcon$/.test(el.id) && CLOUD_OPTION.test(text)) return false;
        return (
          /:_attachIcon$/.test(el.id) ||
          UPLOAD_TRIGGER.test(text) ||
          DROPZONE_TRIGGER.test(text) ||
          el.matches(RESUME_METHOD)
        );
      });
    // The innermost of nested candidates (a link inside a focusable tile).
    const list = found.filter((el) => !found.some((o) => o !== el && dom().containsAcross(el, o)));
    const nativeFiles = dom()
      .queryAllDeep(doc, 'input[type="file"]')
      .filter((inp) => {
        if (/:_file$/.test(inp.id) || inp.id === 'resumeFile' || inp.disabled) return false;
        const lbl = `${inp.name || ''} ${inp.id || ''} ${inp.getAttribute('aria-label') || ''} ${
          inp.labels && inp.labels[0] ? dom().textOf(inp.labels[0]) : ''
        }`;
        // Skip "Autofill from resume" / "Import resume" parse boxes — only count real application file inputs.
        return !/\b(autofill|auto[- ]?fill|parse|import)\b/i.test(lbl);
      });
    const out = [];
    for (const el of list) {
      let box = el;
      const body = doc.body || doc.documentElement;
      for (let a = dom().parentOf(el); a && a !== body; a = dom().parentOf(a)) {
        if (list.some((o) => o !== el && dom().containsAcross(a, o))) break;
        if (a.querySelector('input:not([type="hidden"]):not([type="file"]), select, textarea')) break;
        box = a;
      }
      // A box that already has its file input is filled like any other, unless it is SuccessFactors' own, which
      // only uploads once "Upload from Device" has made it.
      const input = box.querySelector('input[type="file"]');
      if (input && !/:_file$/.test(input.id)) continue;
      // Avature's file box, apart from its button, that has your CV already (an earlier fill's).
      const made = el.matches(RESUME_METHOD) && doc.getElementById('resumeFile');
      if (made && made.files && made.files.length) continue;
      const own = JTF.util.cleanLabel(dom().textOf(el) || el.getAttribute('aria-label') || '', 120);
      let row = JTF.util.cleanLabel(dom().textOf(box), 300);
      if (own && row.startsWith(own)) row = row.slice(own.length).trim();
      else if (own) row = row.replace(own, ' ').trim();
      if (el.matches(RESUME_METHOD)) row = `Resume ${row}`.trim();
      // If a real native <input type="file"> for this upload role ALREADY exists in the same form (JazzHR's resume box
      // beside "Attach resume / or Paste resume", Breezy's resume input beside "Use My Indeed Resume"), skip the
      // menu trigger so we never stall 2-4s or show a false error toast.
      if (!/:_attachIcon$/.test(el.id) && !el.matches(RESUME_METHOD) && nativeFiles.length) {
        const wantRole = uploadRole(`${own} ${row}`);
        const form = el.form || dom().closestAcross(el, 'form');
        const hasNative = nativeFiles.some((f) => {
          const fForm = f.form || dom().closestAcross(f, 'form');
          if (form && fForm && fForm !== form) return false;
          const fText = `${f.name || ''} ${f.id || ''} ${f.getAttribute('aria-label') || ''} ${
            f.labels && f.labels[0] ? dom().textOf(f.labels[0]) : ''
          }`;
          return uploadRole(fText) === wantRole;
        });
        if (hasNative) continue;
      }
      const desc = {
        kind: 'file',
        inputType: 'file',
        autocomplete: '',
        maxLength: 0,
        placeholderRaw: '',
        options: null,
        signals: { label: own, question: row, id: el.id || '', title: el.getAttribute('title') || '' },
      };
      out.push({ el, box, desc });
    }
    return out;
  }

  /**
   * The "Upload from Device" choice a tile's menu or dialog just showed (never Dropbox, Google…, nor a dialog's own
   * "Upload File" that submits the form around it).
   */
  function deviceOption(doc, trigger, before) {
    return (
      dom()
        .queryAllDeep(doc, MENU_ITEMS)
        .find((el) => {
          if (
            before.has(el) ||
            dom().containsAcross(trigger, el) ||
            dom().closestAcross(el, '[data-jtf-ui]') ||
            !dom().isVisible(el)
          )
            return false;
          if (submits(el)) return false;
          const t = triggerText(el);
          return t.length <= 60 && DEVICE_OPTION.test(t) && !CLOUD_OPTION.test(t);
        }) || null
    );
  }

  /**
   * Put `doc` into an upload tile: click the tile, choose "Upload from Device" if it asks where the file comes
   * from, and give the file box that makes the file. The page's own click on that box (which would open the file
   * picker) is caught and cancelled, so no dialog opens. Returns { status: 'filled', confirmed } once the file is
   * in (confirmed: the tile shows its name), or { status: 'nomatch' } when no file box turned up.
   */
  const DIALOG = '[role="dialog"], [aria-modal="true"], dialog[open]';
  const shownDialogs = (page) => Array.from(page.querySelectorAll(DIALOG)).filter((d) => dom().isVisible(d));
  const CLOSE_TEXT = /^(close|cancel|dismiss|x|×|✕)$/i;

  /**
   * Close the dialogs a click opened (`opened`: those elements, showing now and not before): Escape, then each one's
   * own Close or Cancel button, never one that submits (an upload dialog's bare <button>Cancel</button> in the form).
   */
  async function closeDialogs(page, opened) {
    key(page.activeElement || page.body, 'Escape');
    await sleep(200);
    for (const d of opened) {
      if (!d.isConnected || !dom().isVisible(d)) continue;
      const close = Array.from(d.querySelectorAll('button, [role="button"], a')).find(
        (b) =>
          b.localName !== 'input' &&
          !submits(b) &&
          [b.getAttribute('aria-label'), b.getAttribute('title'), dom().textOf(b)].some((t) =>
            CLOSE_TEXT.test((t || '').trim()),
          ),
      );
      if (close) pointerClick(close);
    }
    await sleep(200);
  }

  async function attachVia(trigger, doc, opts) {
    const page = trigger.el.ownerDocument;
    const visibleItems = new Set(
      dom()
        .queryAllDeep(page, MENU_ITEMS)
        .filter((el) => dom().isVisible(el)),
    );
    const dialogsBefore = new Set(shownDialogs(page));
    const earlier = new Set(dom().queryAllDeep(page, 'input[type="file"]'));
    let input = null;
    const catchPicker = (e) => {
      const t = e.composedPath ? e.composedPath()[0] : e.target;
      if (t && t.localName === 'input' && t.type === 'file') {
        input = t;
        e.preventDefault(); // the file picker stays shut
      }
    };
    page.addEventListener('click', catchPicker, true);
    let chose = null;
    try {
      pointerClick(trigger.el);
      for (let waited = 0; waited < 2500 && !input; waited += 50) {
        await sleep(50);
        if (chose) continue;
        chose = deviceOption(page, trigger.el, visibleItems);
        if (chose) pointerClick(chose);
      }
      // A file box made but never clicked.
      if (!input && chose) {
        const fresh = dom()
          .queryAllDeep(page, 'input[type="file"]')
          .filter((el) => !earlier.has(el));
        input = fresh[fresh.length - 1] || null;
      }
    } finally {
      page.removeEventListener('click', catchPicker, true);
    }
    if (!input) {
      // A dialog that opened instead is closed again, and that upload is yours: Eploy's "Upload CV", a page in a frame
      // whose file only goes in with its own "Upload File" submit button (a frame's buttons are never looked at, and a
      // button that submits is never pressed, see submits).
      const opened = shownDialogs(page).filter((d) => !dialogsBefore.has(d));
      if (opened.length) await closeDialogs(page, opened);
      // Close a menu that offered nothing usable.
      else if (
        dom()
          .queryAllDeep(page, MENU_ITEMS)
          .some((el) => !visibleItems.has(el) && dom().isVisible(el))
      )
        key(page.activeElement || page.body, 'Escape');
      return { status: 'nomatch' };
    }
    opts.history.push({ el: input, kind: 'file', prev: input.files });
    setFile(input, doc);
    // The tile shows the file's name (or says it uploaded) once it has.
    const name = JTF.util.normalize(doc.name.replace(/\.[a-z0-9]+$/i, ''));
    // Avature names it beside the file box, away from its button.
    const near = trigger.el.matches(RESUME_METHOD) ? input.closest('fieldset') : null;
    const boxTextNow = () =>
      JTF.util.normalize(
        trigger.box.isConnected ? `${trigger.box.textContent} ${near ? near.textContent : ''}` : page.body.textContent,
      );
    const shows = () => {
      const text = boxTextNow();
      return (
        (!!name && text.includes(name)) ||
        /\b(uploaded|upload (complete|successful)|erfolgreich hochgeladen|[1-9]\d*\s+files?\s+(attached|selected|uploaded)|file\s+(attached|added))\b/.test(
          text,
        )
      );
    };
    const uploading = () => {
      if (/\buploading\b/.test(boxTextNow())) return true;
      const scope = trigger.box.isConnected ? trigger.box : page.body;
      const busy = scope && scope.querySelector(LOADING_SEL);
      return !!(busy && dom().isVisible(busy));
    };
    // Trim the 8s poll when input.files already succeeded and no uploading/spinner indicator is active.
    for (let waited = 0; waited < 8000 && !shows(); waited += 80) {
      await sleep(80);
      if (waited >= 560 && input.files && input.files.length > 0 && !uploading() && !complaint(input)) break;
    }
    return { status: 'filled', confirmed: shows() || !!(input.files && input.files.length > 0), target: trigger.box };
  }

  /* ------------------------------------------------- a file already taken */

  // An upload's own way to take back a file it lists: Greenhouse's "Remove file", Workday's "Delete ada_cv.pdf", a bare
  // "×". Those words alone, never a "Delete my application" that happens to stand near.
  const TAKE_OUT =
    /^(remove|delete|clear|discard|entfernen|loschen|supprimer|retirer|eliminar|quitar|borrar|rimuovi|elimina|verwijderen)( (this|the|your|my))?( (uploaded|attached|selected))?( (file|files|attachment|resume|cv|curriculum vitae|cover letter|letter|document|upload|item|icon|button))*$/;
  const FILE_EXT = /\.(pdf|docx?|rtf|odt|txt|pages)\b/i;

  /** Does a text name this file ("ada_cv.pdf · 92 KB"), and not one that only ends alike ("my_ada_cv.pdf")? */
  function namesFile(text, name) {
    const [t, n] = [text.toLowerCase(), name.toLowerCase()];
    const at = t.indexOf(n);
    return at >= 0 && !/[\w-]/.test(t[at - 1] || '') && !/\w/.test(t[at + n.length] || '');
  }

  /** The texts under an element that name a file, one for each place on the page. */
  function fileTexts(root) {
    const out = [];
    const walker = root.ownerDocument.createTreeWalker(root, 4);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (FILE_EXT.test(n.data)) out.push(n.data.trim());
    return out;
  }

  // What an upload's own label says as well: a CV called "CV.pdf" isn't in a box for being asked for by "Resume/CV".
  const DOC_WORDS =
    /^(?:(?:my|the|new|final|cv|resume|curriculum|vitae|vita|lebenslauf|cover|letter|motivation|anschreiben|lettre|transcripts?|documents?|application|portfolio|file|upload|\d{1,2})(?: |$))+$/;

  /**
   * Does part of a page show this document: by its name without the ending, as some list it, or, where the name is one
   * any label has in it (or `whole`), as a file ("CV.pdf", "cv_1.pdf")?
   */
  function showsFile(root, name, whole = false) {
    const [, stem, ext] = /^(.*?)(\.[a-z0-9]+)?$/is.exec(String(name || ''));
    const plain = JTF.util.normalize(stem);
    if (!plain) return false;
    if (!whole && !DOC_WORDS.test(plain)) return JTF.util.normalize(root.textContent || '').includes(plain);
    const words = plain.replace(/ /g, '[^a-z0-9]+');
    const own = new RegExp(`(?<![\\w-])${words}\\)?(?:[ _(-]*\\d+\\)?)*\\${ext || '.'}(?!\\w)`, 'i');
    return fileTexts(root).some((t) => own.test(t.normalize('NFKD').replace(/\p{M}/gu, '')));
  }

  /**
   * The files an upload on the page lists as taken, of those `names`: [{ name, button, root }], `button` the file's own
   * Remove. The nearest file to it is its own: with two about ("ada_cv.pdf, transcript.pdf · Clear") it is neither's.
   */
  function takenFiles(doc, names) {
    const out = [];
    for (const button of dom().queryAllDeep(doc, TRIGGERS)) {
      if (button.disabled || submits(button) || !dom().isVisible(button)) continue;
      if (button.localName === 'a' && !/^(#|javascript:|$)/i.test((button.getAttribute('href') || '').trim())) continue;
      const words = [button.getAttribute('aria-label'), button.getAttribute('title'), dom().textOf(button)].filter(
        Boolean,
      );
      const own = names.find((n) => words.some((w) => namesFile(w, n)));
      const plain = (w) => JTF.util.normalize(own ? w.toLowerCase().replace(own.toLowerCase(), ' ') : w);
      if (
        !button.matches('[data-automation-id="delete-file"]') &&
        !words.some((w) => /^[x×✕✖]$/i.test(w.trim()) || TAKE_OUT.test(plain(w)))
      )
        continue;
      let name = own;
      for (let row = button, n = 0; !name && row && n < 6; row = dom().parentOf(row), n++) {
        if (row.querySelector && row.querySelector('input:not([type="hidden"]):not([type="file"]), select, textarea'))
          break;
        const texts = row.ownerDocument && row.nodeType === 1 ? new Set(fileTexts(row)) : new Set();
        if (!texts.size) continue;
        if (texts.size === 1) name = names.find((n) => namesFile([...texts][0], n));
        break;
      }
      if (name) out.push({ name, button, root: button.getRootNode() });
    }
    return out;
  }

  /**
   * Take a file back out of its upload with its own Remove (see takenFiles), and wait for the page to have let it go. A
   * question first ("Remove this file?") is answered with the same words. False when it is still listed.
   */
  async function takeOut({ name, button, root }) {
    const page = button.ownerDocument;
    const from = root.nodeType === 9 ? root.body : root;
    const count = () => fileTexts(from).filter((t) => namesFile(t, name)).length;
    const [listed, shown] = [count(), new Set(shownDialogs(page))];
    const asks = () => shownDialogs(page).filter((d) => !shown.has(d));
    if (!pointerClick(button)) return false;
    let answered = false;
    for (let waited = 0; waited < 5000; waited += 100) {
      await sleep(100);
      if (count() < listed) return true;
      const sure =
        !answered &&
        asks()
          .flatMap((d) => Array.from(d.querySelectorAll('button, [role="button"]')))
          .find((b) => TAKE_OUT.test(triggerText(b)));
      if (sure) answered = pointerClick(sure);
    }
    if (asks().length) await closeDialogs(page, asks());
    return false;
  }

  /* ------------------------------------------------------------- dates */

  /** Go into a date box, to see whether a calendar comes with it. */
  function opensCalendar(el, before) {
    if (isCalendarBox(el)) return;
    focusIn(el);
    if (calendarOf(el, before)) calendars.add(el);
  }

  /** Does a box say this day, however it writes it ("28 Jun 2027", "06/28/27")? */
  function saysDay(text, d) {
    const said = JTF.util.normalize(text);
    const nums = (said.match(/\d+/g) || []).map(Number);
    const take = (...any) => {
      const i = nums.findIndex((n) => any.includes(n));
      return i >= 0 && nums.splice(i, 1).length > 0;
    };
    const named = MONTH_NAMES.findIndex((n) => new RegExp(`(^|[^a-z])${n}`).test(said));
    if (named >= 0 ? named + 1 !== d.month : !take(d.month)) return false;
    return take(d.year) ? !d.day || take(d.day) : (!d.day || take(d.day)) && take(d.year % 100);
  }

  /** A calendar that reads its box as keys come up (bootstrap-datepicker) is told of a date put in from script. */
  const keyUp = (el) =>
    el.dispatchEvent(new KeyboardEvent('keyup', { key: '7', code: 'Digit7', keyCode: 55, which: 55, bubbles: true }));

  /**
   * A date just written, once the calendar it opened is closed: `wrote`, or the next way of writing it, for one that reads
   * the box its own way as it closes (bootstrap-datepicker made "04/22/2027" of DN Capital's "28 June 2027"). '' when none
   * leaves that day in the box: a wrong date is never left behind.
   */
  async function keepDate(el, d, ways, wrote, before) {
    for (const text of [wrote, ...ways.filter((w) => w !== wrote)]) {
      if (text !== wrote && (await writeText(el, text)) < 0) continue;
      keyUp(el);
      await closePopups(el, before);
      if (textTook(el, text) || saysDay(textIn(el), d)) return text;
      if (!calendars.has(el)) return wrote;
    }
    typeValue(el, '');
    await closePopups(el, before);
    return '';
  }

  /**
   * The day and month order of a date box that shows no format, on a page whose language doesn't settle it ("en",
   * no region): "06/01/2027" reads either way, so the box is asked. The same date on the 13th, which reads only one
   * way, goes in the page's order; turned down (a message, aria-invalid, the box emptied) and taken the other way
   * round, the other order it is. A box that takes either keeps the page's order.
   */
  async function dateOrderAsked(el, v, desc, text) {
    const m = /^(\d{1,2})([/.-])(\d{1,2})\2\d{4}$/.exec(text);
    if (el.localName !== 'input' || !m || +m[1] > 12 || +m[3] > 12 || m[1] === m[3]) return text;
    const lang = String(desc.lang || '').toLowerCase();
    // (The page's region says how a person there writes it; a calendar put on the box has an order of its own.)
    const settled = /[-_]/.test(lang) || (!!lang && !/^en\b/.test(lang));
    if (settled && !isCalendarBox(el)) return text;
    const s = desc.signals || {};
    if (/\b(dd|mm)\b/i.test([desc.placeholderRaw, s.label, s.describedby].join(' '))) return text;
    const inOrder = (value, order) => M().formatForText(value, Object.assign({}, desc, { lang: order }));
    const us = inOrder(v, 'en-US');
    const gb = inOrder(v, 'en-GB');
    if (us === gb || (text !== us && text !== gb)) return text;
    const [mine, other] = text === us ? ['en-US', 'en-GB'] : ['en-GB', 'en-US'];
    // A box whose calendar opens with it shows how it reads a date: the real one, typed once, settles it ("11/02/2026"
    // brings Ashby's to November 2026), with no other date shown on the way.
    if (isCalendarBox(el)) {
      const before = openPopups(el.ownerDocument);
      const shows = () => {
        const calendar = calendarOf(el, before);
        return calendar && shownPeriod(calendar);
      };
      el.focus({ preventScroll: true });
      for (let waited = 0; waited < 60 && !shows(); waited += 20) await sleep(20);
      if (shows()) {
        typeValue(el, text);
        keyUp(el);
        await sleep(60);
        const at = shows();
        if (at && at.year === v.date.year && at.month === v.date.month) return text;
        if (at && at.year === v.date.year && at.month === v.date.day) return inOrder(v, other);
      }
    }
    if (settled) return text;
    const thirteenth = Object.assign({}, v, { date: Object.assign({}, v.date, { day: 13 }) });
    const said = complaint(el);
    const refused = async (order) => {
      const probe = inOrder(thirteenth, order);
      typeValue(el, probe);
      await sleep(80);
      const now = complaint(el);
      return (!!now && now !== said) || !textTook(el, probe);
    };
    const answer = !(await refused(mine)) || (await refused(other)) ? text : inOrder(v, other);
    typeValue(el, '');
    return answer;
  }

  /* ------------------------------------------------------------- apply */

  /**
   * Gate openPopups(doc) in apply() strictly to inputs that can open a popup (combobox-like, calendar, or date boxes):
   * plain text/email/tel/url/number/password/textarea inputs skip both popup DOM sweeps completely.
   */
  function mayOpenPopup(el, kind, v) {
    if (kind === 'combobox' || kind === 'date' || kind === 'month') return true;
    if (v && (v.date || v.kind === 'date')) return true;
    if (isCalendarBox(el)) return true;
    return (
      el.getAttribute('role') === 'combobox' ||
      el.hasAttribute('aria-autocomplete') ||
      el.hasAttribute('aria-haspopup') ||
      el.hasAttribute('aria-controls') ||
      el.hasAttribute('aria-owns') ||
      el.hasAttribute('list') ||
      (el.classList && el.classList.contains('ui-autocomplete-input'))
    );
  }

  // An index is only valid for one version of the list. A cascade can reuse that index or value for
  // a different answer. Retain the label and group too, including groups whose labels repeat "Other".
  function optionKey(o) {
    return {
      value: o.value,
      text: JTF.util.normalize(o.text),
      group: o.parentElement?.localName === 'optgroup' ? o.parentElement.label : '',
    };
  }
  function selectBefore(el) {
    return { el, kind: 'select', prev: el.selectedIndex, selected: Array.from(el.selectedOptions, optionKey) };
  }

  function findOptionIndex(el, want, restoring = false) {
    const opts = dom().selectOptions(el);
    const candidates = [];
    const text = JTF.util.normalize(want.text);
    for (let i = 0; i < opts.length; i++) {
      const o = opts[i];
      if (!restoring && o.disabled) continue;
      if (want.group != null && want.group !== o.group) continue;
      if (text && JTF.util.normalize(o.text) !== text) continue;
      if (want.value != null && o.value === want.value) return i;
      if (want.text) candidates.push(i);
    }
    // Only a unique label may recover a changed internal code. Never choose the old position if a named
    // option has gone. The legacy index-only check is valid only when no identity was supplied at all.
    if (want.text) return candidates.length === 1 ? candidates[0] : -1;
    return want.value == null && opts[want.idx] && !opts[want.idx].disabled ? want.idx : -1;
  }

  /** Fill a tag/chip input (Paylocity's react-tagsinput) once per item without duplicating existing chips. */
  async function fillTagInput(el, v, text) {
    const items =
      v.kind === 'list' && v.items && v.items.length
        ? v.items
        : text
            .split(/,\s*/)
            .map((s) => s.trim())
            .filter(Boolean);
    const existing = () => tagChipsOf(el).map((c) => JTF.util.normalize(dom().textOf(c)));
    const added = [];
    for (const item of items.slice(0, 12)) {
      const norm = JTF.util.normalize(item);
      if (!norm || existing().some((t) => t === norm || t.includes(norm))) continue;
      const beforeCount = tagChipsOf(el).length;
      el.focus({ preventScroll: true });
      typeQuery(el, item);
      key(el, 'Enter');
      await Promise.resolve();
      await sleep(30);
      if (tagChipsOf(el).length > beforeCount) {
        added.push(item);
      } else if (el.value.trim()) {
        // Widget did not consume Enter into a chip: leave the typed value cleanly instead of looping.
        fire(el, 'change');
        added.push(item);
        break;
      }
    }
    el.blur();
    focusOut(el);
    return added;
  }

  let phenomAt = 0;
  /**
   * Phenom's form (RBC, Molson Coors, Brevan Howard) saves itself a fifth of a second after the last box was changed, as
   * it was at that change, and its email box doesn't start that wait again: an email typed within it was gone a moment
   * later. The email waits for it, and every other box for the one before it to be drawn.
   */
  async function phenomTurn(el) {
    if (!el.closest('.phenom-form-container')) return;
    const wait = phenomAt + (/email/i.test(`${el.type} ${el.id} ${el.name}`) ? 400 : 60) - Date.now();
    if (wait > 0) await sleep(wait);
  }

  /**
   * Fill one scanned field with resolved value `v`.
   * Returns { status: 'filled' | 'skipped' | 'nomatch' | 'error', reason? }.
   */
  async function apply(field, v, opts) {
    await phenomTurn(field.el);
    const done = await put(field, v, opts);
    if (done.status === 'filled') phenomAt = Date.now();
    return done;
  }

  /** What apply() does, once the page is ready for it. */
  async function put(field, v, opts) {
    const { el, kind, members, desc } = field;
    const history = opts.history;
    // A password or card number is only typed into a box a person can see (a widget's 2 px box at 2% opacity is
    // not one). A list's choice is one of the page's own options, so it isn't held to that.
    if (v && v.sensitive && !/^(select|combo|combobox)$/.test(kind) && !dom().showsSecret(el))
      return { status: 'skipped', reason: 'too small or faint to see' };
    // `correct`: what the site chose for you is replaced when it isn't yours (a country taken from your IP address).
    const had = hasValue(field);
    // Written over, a list that takes several is only added to: one that holds as many as the page asks for (Tudor's
    // "Choose one of our office locations.") keeps yours, and any other makes way.
    const full = had && opts.overwrite && kind === 'combobox' && choicesHeld(field) >= (v.maxChoices || Infinity);
    const yours = (text) => (v.items || [v.text]).some((x) => M().matchOption([{ text }], JTF.fields.val(x)) === 0);
    if (full && chosenIn(el).some(yours)) return { status: 'skipped', reason: 'has value' };
    const correcting = full || (had && !opts.overwrite && !!opts.correct && !agrees(field, v));
    if (had && !opts.overwrite && !correcting) return { status: 'skipped', reason: 'has value' };
    try {
      switch (kind) {
        case 'select': {
          // A list that takes several (<select multiple>) gets every one of your answers it offers.
          // A previous answer may already have replaced or reordered this menu since the scan.
          desc.options = dom().selectOptions(el);
          let picked = JTF.decide.picks(desc, v);
          // Lazy <select> (Shopify phone_country_select): 0 options in DOM until focus/mousedown populates them.
          if (!picked.length && el.options.length <= 1) {
            focusIn(el);
            el.focus({ preventScroll: true });
            el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true }));
            el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true }));
            for (let waited = 0; waited < 250 && el.options.length <= 1; waited += 25) await sleep(25);
            if (el.options.length > 1) {
              desc.options = dom().selectOptions(el);
              picked = JTF.decide.picks(desc, v);
            }
          }
          if (!picked.length || picked.some((i) => !el.options[i] || desc.options[i].disabled))
            return { status: 'nomatch' };
          const many = el.multiple && (v.kind === 'list' || v.many);
          const targets = (many ? picked : picked.slice(0, 1)).map((i) => optionKey(el.options[i]));
          const previous = selectBefore(el);
          focusIn(el);
          const indices = targets.map((o) => findOptionIndex(el, o));
          if (indices.includes(-1)) {
            focusOut(el);
            return { status: 'nomatch' };
          }
          history.push(previous);
          if (many) indices.forEach((i) => (el.options[i].selected = true));
          else el.selectedIndex = indices[0];
          settled.set(el, optionSays(el.options[indices[0]]));
          fire(el, 'input');
          fire(el, 'change');
          focusOut(el);
          return { status: 'filled', check: many ? { pickValues: targets } : targets[0] };
        }
        case 'radio': {
          const [idx] = JTF.decide.picks(desc, v);
          if (idx == null || !enabledRow(members[idx])) return { status: 'nomatch' };
          // Already your answer (a page that writes the checked attribute makes every choice look like its default).
          if (isChecked(members[idx])) {
            settled.set(members[idx], true);
            return { status: 'skipped', reason: 'has value' };
          }
          members.forEach(pageDefault);
          history.push({ el, kind, members, prev: members.map(isChecked) });
          await setChecked(members[idx], true);
          return { status: 'filled', target: members[idx], check: { targets: [members[idx]] } };
        }
        case 'checkboxes': {
          // A list ("London, New York") ticks every match; a single answer ticks its one option; an
          // acknowledgement ticks each statement you agree to ("…you consent to our privacy statement").
          // Sanctions statements and interview slots tick each one that is true of you (or "None of the above").
          const picks = JTF.decide.picks(desc, v);
          if (!picks.length || picks.some((i) => !enabledRow(members[i]))) return { status: 'nomatch' };
          history.push({ el, kind, members, prev: members.map(isChecked) });
          for (const i of picks) await setChecked(members[i], true);
          const targets = picks.map((i) => members[i]);
          return { status: 'filled', target: targets[0], targets, check: { targets } };
        }
        case 'checkbox': {
          // One option of a checklist ("London" under "Which offices…?"), or a yes/no box.
          if (!enabledRow(el)) return { status: 'nomatch' };
          if (!JTF.decide.picks(desc, v).length) return { status: 'skipped', reason: 'not one of your answers' };
          history.push({ el, kind, prev: isChecked(el) });
          await setChecked(el, true);
          return { status: 'filled', check: { targets: [el] } };
        }
        case 'file': {
          // A box that takes several files gets them in one go ("Resume/CV/Transcripts": CV, letter, transcript).
          const docs = v.documents || (v.document ? [v.document] : []);
          if (!docs.length) return { status: 'nomatch' };
          history.push({ el, kind, prev: el.files });
          setFile(el, docs, v.keep);
          unfold(el);
          const hadFiles = !!(el.files && el.files.length > 0);
          return { status: 'filled', check: { count: docs.length, names: docs.map((d) => d.name), hadFiles } };
        }
        case 'combo':
        case 'combobox': {
          if (opts.comboboxes) {
            const prev = el.value;
            // What a dropdown button showed before the pick ("Select One", or the choice it replaces), for Undo.
            const shown = kind === 'combo' ? comboText(el) : '';
            // The site's chip ("Italy (+39)") goes first, or the right one would only join it.
            if (correcting && kind === 'combobox' && chipsOf(el).length) {
              // A single choice is replaced by the next pick: only a list that takes several must be emptied first.
              if (!clearPicked(el) && isMulti(el)) return { status: 'skipped', reason: 'has value' };
              await sleep(150);
              if (!dom().closestAcross(el, MODAL_ANCESTOR)) key(el, 'Escape'); // clearing can pop the menu open again
            }
            let res = await fillCombo(field, v);
            // Nothing picked, yet it holds your answer now: the site chose it meanwhile (Workday sets the phone code
            // from the country a moment after that is picked, or took a search's only match as it was typed).
            if (res.status === 'nomatch' && hasValue(field) && agrees(field, v))
              res = { status: 'skipped', reason: 'has value' };
            // A picked option is undone with the widget's clear button; typed text by typing back.
            if (res.status === 'filled' && kind === 'combobox')
              history.push(res.typed ? { el, kind, prev } : { el, kind, prev: '', picked: true });
            // A button's pick is taken back by picking what it showed before, where its list still offers that.
            if (res.status === 'filled' && kind === 'combo') history.push({ el, kind, prev: shown, menu: true });
            // Read back later only when it can be read now: record whether it agreed so snap-backs are caught.
            if (res.status === 'filled') res.check = { had: hasValue(field), v, agreed: agrees(field, v) };
            return res;
          }
          // Custom dropdown handling switched off: type into searchable ones, leave buttons alone.
          if (kind === 'combo') return { status: 'skipped', reason: 'custom dropdowns are switched off' };
          history.push({ el, kind, prev: el.value });
          typeValue(el, M().formatForText(v, desc));
          return { status: 'filled' };
        }
        default: {
          let text = M().formatForText(v, desc);
          if (desc.maxLength > 0 && v.text?.length > desc.maxLength && contactAddress(v.text)) {
            // formatForText clips prose to a limit. For a link only a complete alternative can be used.
            const variants = M().textVariants(v, { ...desc, maxLength: 0 });
            text = variants.find((t) => t.length <= desc.maxLength && fits(el, t));
            if (!text) return { status: 'nomatch', reason: 'the complete address does not fit' };
          }
          // The box already shows a dial code: type the whole international number, so the widget's own
          // country picker follows it ("+33" -> "+44 7700 900123").
          if (v.kind === 'phone' && v.international && /^\+\d{1,4}$/.test((el.value || '').trim()))
            text = M().formatForText(Object.assign({}, v, { text: v.international }), desc);
          if (!text || (figuresOnly.has(el) && !isNumber(text) && (isGrade(v) || !itsNumber(text))))
            return { status: 'nomatch' };
          history.push({ el, kind, prev: textIn(el) });
          // Readonly datepicker (Flatpickr, Bootstrap/Air/MUI/Ant): pick via calendar first so JS state updates.
          if (el.readOnly && v.date && isCalendarBox(el)) {
            const said = complaint(el);
            if (await pickInCalendar(el, v))
              return {
                status: 'filled',
                check: { text: textIn(el), ways: [textIn(el)], way: -1, said, calendar: true },
              };
            // A disabled date cannot be typed past this widget. Leave the real value untouched.
            if (dom().vCalendar(el)) return { status: 'nomatch' };
          }
          // Tag/chip input (Paylocity's react-tagsinput): commit each tag cleanly once so recheck never duplicates chips.
          if (isTagInput(el)) {
            const said = complaint(el);
            const added = await fillTagInput(el, v, text);
            if (added.length || tagChipsOf(el).length)
              return { status: 'filled', check: { text, ways: [text], way: 0, said, tagInput: true } };
          }
          const trackPopups = mayOpenPopup(el, kind, v);
          const before = trackPopups ? openPopups(el.ownerDocument) : null;
          const said = complaint(el);
          if (v.date && v.kind === 'date') {
            if (before && el.localName === 'input') opensCalendar(el, before);
            text = await dateOrderAsked(el, v, desc, text);
          }
          // The other ways to write it, for a box that turns this one down: those its own rules (pattern, length,
          // type) accept go first, so "+44 7700 900123" never meets a box that only takes digits.
          const variants = [
            text,
            ...M()
              .textVariants(v, contactAddress(v.text) ? { ...desc, maxLength: 0 } : desc)
              .filter((s) => s !== text && (!(desc.maxLength > 0) || s.length <= desc.maxLength)),
          ].slice(0, 12);
          const ways = [...variants.filter((s) => fits(el, s)), ...variants.filter((s) => !fits(el, s))];
          // A phone number must keep every digit: a mask that cut "+1 415 555 0100" to "(141) 555-5010" didn't take it.
          const strict = v.kind === 'phone';
          let wrote = ways[0];
          let way = await writeText(el, wrote, strict);
          // Not kept, or rejected at once by its rules (a pattern or type the attributes didn't show): the next way of
          // writing it ("415 555 0100" for a US mask), and the first back when none does.
          const rejected = () => hasRealValidityError(el);
          for (let i = 1; i < Math.min(ways.length, 8) && (way < 0 || rejected()); i++)
            way = await writeText(el, (wrote = ways[i]), strict);
          if ((way < 0 || rejected()) && wrote !== ways[0]) way = await writeText(el, (wrote = ways[0]), strict);
          // A box that takes figures only, given an answer in words with one number in it: that number.
          if (way < 0 && !isGrade(v) && itsNumber(wrote) && onlyFigures(el, wrote))
            way = await writeText(el, (wrote = itsNumber(wrote)), strict);
          if (way >= 0 && before && v.kind === 'date' && v.date && v.date.day) {
            wrote = await keepDate(el, v.date, ways, wrote, before);
            if (!wrote) [way, wrote] = [-1, ways[0]];
          } else if (before) await closePopups(el, before);
          // A date box that takes no typing at all (Phenom's month boxes) gets its date from its calendar.
          if (way < 0 && v.date && isCalendarBox(el) && (await pickInCalendar(el, v)))
            return { status: 'filled', check: { text: textIn(el), ways: [textIn(el)], way, said, calendar: true } };
          noteKept(el, wrote, way >= 0);
          return { status: 'filled', check: { text: wrote, ways, way, said, strict } };
        }
      }
    } catch (err) {
      return { status: 'error', reason: String((err && err.message) || err) };
    }
  }

  /* ------------------------------------------------------ check and repair */

  /**
   * Does an upload's box show one of these files, or say that it has one or is still taking it? (“Uploading…” stands
   * four boxes up on Access Capital's form, which has made a new file box by then.)
   */
  function fileShowsUploaded(el, names) {
    const body = el.ownerDocument && (el.ownerDocument.body || el.ownerDocument.documentElement);
    let box = dom().parentOf(el);
    const others = (a) =>
      Array.from(a.querySelectorAll('input:not([type="hidden"]), select, textarea')).some((c) => c !== el);
    for (let i = 0; box && i < 5 && box !== body && !(i > 2 && others(box)); i++) {
      const at = box;
      const text = JTF.util.normalize(box.textContent || '');
      if ((names || []).some((n) => showsFile(at, n)) || /\b(uploaded|uploading|attached|file selected)\b/.test(text))
        return true;
      box = dom().parentOf(box);
    }
    return false;
  }

  /**
   * Is what `apply` wrote (its result's `check`) still there, and does the page take it? { ok }, or { gone } (the
   * box was re-made: find it again), { lost } (empty again, or put back as it was), { refused: what the page says }.
   */
  function verify(field, check) {
    const { el, kind } = field;
    if (!el.isConnected) return { gone: true };
    switch (kind) {
      case 'select': {
        if (check.pickValues) {
          return check.pickValues.every((p) => {
            const idx = findOptionIndex(el, p);
            return idx >= 0 && el.options[idx].selected;
          })
            ? { ok: true }
            : { lost: true };
        }
        if (check.picks)
          return check.picks.every((i) => el.options[i] && el.options[i].selected) ? { ok: true } : { lost: true };
        const idx = findOptionIndex(el, check);
        return idx >= 0 && el.selectedIndex === idx ? { ok: true } : { lost: true };
      }
      case 'radio':
      case 'checkbox':
      case 'checkboxes':
        if (check.targets.some((t) => !t.isConnected)) return { gone: true };
        return check.targets.every(isChecked) ? { ok: true } : { lost: true };
      case 'combo':
      case 'combobox':
        if (!check.had) return { ok: true };
        if (!hasValue(field)) return { lost: true };
        if (check.agreed && check.v && !agrees(field, check.v)) return { lost: true };
        return { ok: true };
      case 'file': {
        if (!check || !check.hadFiles) return { ok: true };
        if (el.files && el.files.length > 0) return { ok: true };
        // Frameworks like Teamtailor ingest e.target.files and reset input.value = '' while rendering the filename.
        return fileShowsUploaded(el, check.names) ? { ok: true } : { lost: true };
      }
      default: {
        if (check.tagInput && tagChipsOf(el).length > 0) {
          const said = complaint(el);
          return said && said !== check.said ? { refused: said } : { ok: true };
        }
        if (!textTook(el, check.text, check.strict)) {
          // A text field that converted its value into rendered tag/chip pills (react-tagsinput) still succeeded.
          if (tagChipsOf(el).length > 0) {
            const said = complaint(el);
            return said && said !== check.said ? { refused: said } : { ok: true };
          }
          return { lost: true };
        }
        const said = complaint(el);
        return said && said !== check.said ? { refused: said } : { ok: true };
      }
    }
  }

  /** Tick a box that a click didn't tick: its label, the space bar, then its checked state with events. */
  async function tickHarder(el) {
    const label = el.localName === 'input' && el.labels && el.labels[0];
    const tries = [
      () => label && pointerClick(label),
      () => key(el, ' '),
      () => {
        if (el.localName !== 'input') return;
        el.checked = true;
        fire(el, 'input');
        fire(el, 'change');
      },
    ];
    for (const attempt of tries) {
      if (!enabledRow(el) || isChecked(el)) return;
      attempt();
      await sleep(60);
    }
  }

  /**
   * Put right what `verify` finds wrong, once the page has had its say. A box emptied or put back gets the text
   * again, the other ways first (key by key, a paste: the page undid what was set from script), and so does one the page
   * calls empty while it shows it ("Field is required"), a date from its calendar if need be; one whose rules or
   * messages turn it down gets the other ways of writing it ("07700 900123", "30/06/2027", "linkedin.com/in/ada")
   * until one is taken, else the first back. Returns verify's verdict afterwards, `fixed` when it took a repair.
   */
  async function repair(field, v, check, opts) {
    const { el, kind } = field;
    const first = verify(field, check);
    if (first.ok || first.gone) return first;
    if (kind === 'select') {
      if (check.pickValues) {
        const indices = check.pickValues.map((p) => findOptionIndex(el, p));
        if (indices.includes(-1)) return first;
        for (const idx of indices) el.options[idx].selected = true;
      } else if (check.picks) {
        check.picks.forEach((i) => el.options[i] && (el.options[i].selected = true));
      } else {
        const idx = findOptionIndex(el, check);
        if (idx < 0) return first;
        el.selectedIndex = idx;
      }
      fire(el, 'input');
      fire(el, 'change');
    } else if (kind === 'radio' || kind === 'checkbox' || kind === 'checkboxes') {
      for (const t of check.targets) if (!isChecked(t)) await tickHarder(t);
    } else if (kind === 'combo' || kind === 'combobox') {
      if (opts && opts.comboboxes) await fillCombo(field, v);
    } else if (kind === 'file') {
      const docs = (v && (v.documents || (v.document ? [v.document] : []))) || [];
      if (docs.length) setFile(el, docs, v && v.keep);
    } else if (check.calendar) {
      // Picked from its calendar, and the calendar is still the only way in.
      if (await pickInCalendar(el, v)) check.text = textIn(el);
    } else if (first.lost || UNHEARD.test(JTF.util.normalize(first.refused))) {
      const before = mayOpenPopup(el, kind, v) ? openPopups(el.ownerDocument) : null;
      const ways = writeWays(el);
      const order = ways.map((w, i) => i).filter((i) => i !== check.way);
      if (check.way >= 0) order.push(check.way);
      for (const i of order) {
        await ways[i](el, check.text);
        await sleep(120);
        if (verify(field, check).ok) break;
      }
      // A calendar or suggestion list the writing opened is closed again, as after the first fill.
      if (before) await closePopups(el, before);
      if (first.refused && v && v.date && isCalendarBox(el) && !verify(field, check).ok) await pickInCalendar(el, v);
    } else {
      const before = mayOpenPopup(el, kind, v) ? openPopups(el.ownerDocument) : null;
      let fixed = false;
      let same = 0;
      const shown = textIn(el);
      for (const text of check.ways.slice(0, 8)) {
        if (text === check.text) continue;
        if ((await writeText(el, text, check.strict)) < 0) continue;
        // A box that writes each of them its own way ("7700 900123" in Workable's phone box) has the same number still.
        if (textIn(el) === shown && ++same > 1) break;
        await sleep(150);
        const said = complaint(el);
        if (!said || said === check.said) {
          check.text = text;
          fixed = true;
          break;
        }
      }
      const unfit = !fixed && (await clearUnfit(el, check.ways[0], first.refused, v));
      if (!fixed && !unfit && !complaint(el)) check.text = textIn(el);
      else if (!fixed && !unfit && textIn(el) !== shown) await writeText(el, check.ways[0], check.strict);
      if (before) await closePopups(el, before);
      if (unfit) return { ok: false, unfit, refused: first.refused };
    }
    const now = verify(field, check);
    if (check.text && !now.gone) noteKept(el, check.text, !now.lost);
    return now.ok ? { ok: true, fixed: true } : now;
  }

  /**
   * Undo a dropdown pick with the widget's own clear (×) button, or each chip's remove button; never the one of the
   * dropdown beside it. Returns false when the widget offers no way to clear it.
   */
  function clearPicked(el) {
    let a = dom().parentOf(el);
    for (let i = 0; a && i < 5 && !holdsOthers(a, el); i++, a = dom().parentOf(a)) {
      const clear = a.querySelector(
        '[class*="clear-indicator"], [class*="clearIndicator"], [aria-label="Clear" i], [aria-label*="clear selection" i], [title="Clear" i], [title^="Remove all" i], [title*="clear selection" i]',
      );
      if (clear) return pointerClick(clear);
      const removes = Array.from(
        a.querySelectorAll(
          '[class*="multi-value__remove"], [class*="multiValueRemove"], [aria-label^="Remove" i], [title^="Remove" i], [data-automation-id="DELETE_charm"]',
        ),
      ).filter((r) => !submits(r));
      if (removes.length && chipsOf(el).length) {
        removes.forEach((r) => pointerClick(r));
        return true;
      }
    }
    return false;
  }

  /** Which of an undo entry's boxes or choices are ticked now; null for any other field. */
  const ticks = (h) =>
    h.kind === 'radio' || h.kind === 'checkboxes'
      ? h.members.map(isChecked)
      : h.kind === 'checkbox'
        ? [isChecked(h.el)]
        : null;

  /** What an undo entry's field holds now, to tell whether undoing it changed anything. */
  function heldNow(h) {
    const ticked = ticks(h);
    if (ticked) return ticked.join();
    if (h.kind === 'select') return JSON.stringify(Array.from(h.el.selectedOptions, optionKey));
    if (h.kind === 'file') return Array.from(h.el.files || [], (f) => f.name).join('\n');
    if (h.picked) return boxText(h.el) + h.el.value;
    if (h.menu) return comboText(h.el);
    return isEditable(h.el) ? h.el.innerHTML : textIn(h.el);
  }

  /**
   * Did a click in undoing `h` change it, though the widget may only show it once it redraws (React draws after the
   * click): a dropdown's clear, a box ticked or unticked, a choice ticked again. Never a radio choice taken away, which
   * no click does (Ashby's Yes/No, Radix): a group that had no answer before keeps the fill's.
   */
  function clickedBack(h, before) {
    if (h.picked) return true;
    if (!before) return false;
    const members = h.members || [h.el];
    const prev = h.members ? h.prev : [h.prev];
    return members.some((m, i) => m.localName !== 'input' && before[i] !== prev[i] && (prev[i] || h.kind !== 'radio'));
  }

  /**
   * Take back a dropdown button's pick: open its menu and pick what it showed before the fill, its own prompt
   * ("Select One") or the choice the fill replaced. False when the list no longer offers that: Workday greys its
   * prompt out in a required list, so a pick there stays.
   */
  async function unpick(el, prev) {
    const U = JTF.util;
    const want = U.normalize(prev);
    try {
      const opts = await openMenu(el, false);
      const off = (o) => o.getAttribute('aria-disabled') === 'true' || o.hasAttribute('disabled');
      const texts = opts.map((o) => U.normalize(dom().textOf(o) || o.getAttribute('aria-label') || ''));
      // The same words, else (it showed a prompt) the list's own prompt, however worded.
      let idx = texts.findIndex((t, i) => !!want && t === want && !off(opts[i]));
      if (idx < 0 && M().isPlaceholder(want)) idx = texts.findIndex((t, i) => M().isPlaceholder(t) && !off(opts[i]));
      if (idx < 0) return false;
      return !!(await choose(el, opts[idx]));
    } finally {
      await closeMenu(el);
    }
  }

  /** Put back what each entry's field held before the fill. Returns how many fields that changed. */
  async function undo(history) {
    let n = 0;
    for (const h of history.slice().reverse()) {
      try {
        if (!h.el.isConnected) continue;
        const was = heldNow(h);
        if (h.after !== undefined && h.after !== was) continue;
        const before = ticks(h);
        settled.delete(h.el);
        if (h.menu) {
          if (!(await unpick(h.el, h.prev))) continue;
        } else if (h.kind === 'select') {
          if (h.selected) {
            const indices = h.selected.map((p) => findOptionIndex(h.el, p, true));
            if (
              indices.includes(-1) &&
              h.selected.some((p, i) => indices[i] < 0 && p.value && !M().isPlaceholder(p.text))
            )
              continue;
            h.el.selectedIndex = -1;
            for (const i of indices) if (i >= 0) h.el.options[i].selected = true;
            fire(h.el, 'input');
          } else if (h.prevMany) h.prevMany.forEach((on, i) => h.el.options[i] && (h.el.options[i].selected = on));
          else {
            const idx = h.prevVal ? findOptionIndex(h.el, { value: h.prevVal, idx: h.prev }) : h.prev;
            if (idx >= 0) h.el.selectedIndex = idx;
          }
          fire(h.el, 'change');
        } else if (h.kind === 'radio' || h.kind === 'checkboxes') {
          for (let i = 0; i < h.members.length; i++) await setChecked(h.members[i], h.prev[i]);
        } else if (h.kind === 'checkbox') {
          await setChecked(h.el, h.prev);
        } else if (h.kind === 'file') {
          const dt = new DataTransfer();
          for (const f of h.prev || []) dt.items.add(f);
          h.el.files = dt.files;
          fire(h.el, 'change');
        } else if (h.picked) {
          if (!clearPicked(h.el)) continue;
          if (!dom().closestAcross(h.el, MODAL_ANCESTOR)) key(h.el, 'Escape');
          h.el.blur();
        } else if (isEditable(h.el)) {
          insertRich(h.el, h.prev || '');
        } else {
          typeValue(h.el, h.prev || '');
        }
        if (heldNow(h) !== was || clickedBack(h, before)) n++;
      } catch (err) {
        /* element went away or refused; keep going */
      }
    }
    history.length = 0;
    return n;
  }

  /** Capture a field's current state so `restore()` can revert it (Contract 2). */
  function snapshot(field) {
    const { el, kind, members } = field;
    if (kind === 'select') return selectBefore(el);
    if (kind === 'radio' || kind === 'checkboxes') return { el, kind, members, prev: members.map(isChecked) };
    if (kind === 'checkbox') return { el, kind, prev: isChecked(el) };
    if (kind === 'file') return { el, kind, prev: el.files };
    if (kind === 'combo') return { el, kind, prev: comboText(el), menu: true };
    if (kind === 'combobox') return { el, kind, prev: el.value || '', picked: !el.value };
    return { el, kind, prev: textIn(el) };
  }

  /** Revert a snapshot entry (or array of entries) produced by `snapshot()` (Contract 2). */
  function restore(snap) {
    return undo(Array.isArray(snap) ? snap.slice() : snap ? [snap] : []);
  }

  /* --------------------------------------------------------- highlight */

  const highlighted = [];
  const unlit = new WeakSet(); // boxes whose outline was taken off this very moment

  /** Is what just changed on this box its outline, not the page's doing? Known until its watchers have heard of it. */
  const outlined = (el) => el.hasAttribute('data-jtf-hl') || unlit.has(el);

  function unmark(target) {
    target.removeAttribute('data-jtf-hl');
    unlit.add(target);
    setTimeout(() => unlit.delete(target), 0);
  }

  // How many of the frame's turns (a fill, the AI's answers, a check) are driving the page's fields right now.
  let driving = 0;

  /** Run `fn`, which goes from field to field: what it focuses on the way keeps its outline (see applyHighlightNow). */
  async function whileDriving(fn) {
    driving++;
    try {
      return await fn();
    } finally {
      driving--;
    }
  }

  // What holds more than one control and its words: an outline round it would say nothing of which box is meant.
  const NOT_A_BOX = 'html, body, form, fieldset, label, main, section, table, tr, td';
  // (Not the <legend> MUI's outline keeps its gap open with.)
  const NAMES_BOX = ':is(label, legend, h1, h2, h3, h4, h5, h6, [role="heading"]):not([aria-hidden="true"] *)';
  const LEAST = { width: 24, height: 14 };

  /** Is there enough of it on show for an outline to go round: not react-select's 2px input, nor a hidden upload's empty wrapper? */
  function hasSize(el) {
    const r = el.getBoundingClientRect();
    return r.width >= LEAST.width && r.height >= LEAST.height && dom().inSight(el) && !clippedAway(el);
  }

  /** Does an element draw the box its control sits in: a border, a ring of shadow (Element Plus), MUI's notched outline? */
  function drawsBox(el) {
    const s = getComputedStyle(el);
    const clear = /^transparent$|, 0\)$/;
    if (parseFloat(s.borderBottomWidth) > 0 && s.borderBottomStyle !== 'none' && !clear.test(s.borderBottomColor))
      return true;
    if (s.boxShadow !== 'none' && !/^(rgba\([^)]*, 0\)[^,]*,?\s*)+$/.test(s.boxShadow)) return true;
    // (Greenhouse draws its boxes as an outline. "auto" is the browser's own ring, round what has the focus.)
    if (parseFloat(s.outlineWidth) > 0 && !/^(none|auto)$/.test(s.outlineStyle) && !clear.test(s.outlineColor))
      return true;
    return !!el.querySelector(':scope > fieldset[aria-hidden="true"]');
  }

  /** What is around a control and nothing else of the form, nearest first: up to its label, its row or another field. */
  function wrappersOf(el) {
    const out = [];
    const file = el.type === 'file';
    const own = Array.from(el.labels || []);
    const others = (a) =>
      file
        ? Array.from(a.querySelectorAll('input:not([type="hidden"]), select, textarea')).some((c) => c !== el)
        : holdsOthers(a, el);
    for (let a = dom().parentOf(el), i = 0; a && i < 7; a = dom().parentOf(a), i++) {
      if (a.matches(NOT_A_BOX) || others(a)) break;
      // (A hidden upload's own label is its button.)
      if (Array.from(a.querySelectorAll(NAMES_BOX)).some((n) => !(file && own.includes(n)))) break;
      out.push(a);
    }
    return out;
  }

  /** The button that opens a hidden upload kept elsewhere on the page (Breezy's "Upload Resume *"), when only one can be it. */
  function uploadButton(el) {
    const role = uploadRole([el.name, el.id, ...Array.from(el.labels || [], (l) => dom().textOf(l))].join(' '));
    const found = dom()
      .queryAllDeep(el.form || el.ownerDocument, TRIGGERS)
      .filter((b) => {
        const text = triggerText(b);
        if (!UPLOAD_TRIGGER.test(text) || CLOUD_OPTION.test(text) || uploadRole(text) !== role) return false;
        return hasSize(b) && !(b.parentElement || b).querySelector('input[type="file"]');
      });
    return found.length === 1 ? found[0] : null;
  }

  /**
   * The box drawn round a control and its label together (Greenhouse's: "First Name" inside the frame, over a bare input,
   * whose own outline would cut through the label's letters): nearest first, holding no other field and little else. A
   * list is as tall as the chips in it: Harris Associates' "White (Not Hispanic or Latino): A person having origins in any…"
   * puts its input on a second line, and only a line under the chip was outlined.
   */
  function frameOf(el) {
    const tall = (...nodes) => {
      const at = nodes.map((n) => n.getBoundingClientRect()).filter((r) => r.height > 0);
      return at.length ? Math.max(...at.map((r) => r.bottom)) - Math.min(...at.map((r) => r.top)) : 0;
    };
    const chips = dom().isComboInput(el) ? chipsOf(el) : [];
    for (let a = dom().parentOf(el), i = 0; a && i < 7; a = dom().parentOf(a), i++) {
      if (a.matches(NOT_A_BOX) || holdsOthers(a, el)) return null;
      if (!drawsBox(a)) continue;
      const label = Array.from(el.labels || []).find((l) => a.contains(l) && dom().isVisible(l));
      return label && hasSize(a) && tall(a) <= tall(el, ...chips) + tall(label) + 40 ? a : null;
    }
    return null;
  }

  /**
   * A tick box as it is drawn: itself, or the box a see-through one lies over (Ant Design's). Null when all there is to
   * see of it is its words.
   */
  function tickOf(el) {
    const at = el.getBoundingClientRect();
    if (at.width < 10 || at.height < 10 || !dom().inSight(el, { ignoreOpacity: true })) return null;
    if (dom().isVisible(el)) return el;
    const box = dom().parentOf(el);
    const r = box.getBoundingClientRect();
    return dom().isVisible(box) && r.width < at.width + 8 && r.height < at.height + 8 ? box : null;
  }

  /** Are a tick box's words round it or on a line with it, not over it in a row of their own (Dayforce's "Not Completed")? */
  function besideTick(words, tick) {
    if (words.contains(tick)) return true;
    const [w, t] = [words, tick].map((n) => n.getBoundingClientRect());
    return Math.min(w.bottom, t.bottom) - Math.max(w.top, t.top) > 2;
  }

  /**
   * What a person sees of a field, for its outline: a dropdown's own box, not the bare input in it, which react-select
   * hides once an option is chosen (Greenhouse, Pinpoint) or leaves a few pixels wide beside the chips; a tick box's
   * words; the button or drop zone of a hidden upload. Null when nothing of it shows (a wrapper with no height would be
   * a line across the page: Breezy's "Upload Resume").
   */
  function highlightTarget(el) {
    if (!el) return null;
    const labels = Array.from(el.labels || []);
    if (el.type === 'radio' || el.type === 'checkbox') {
      const words = labels.find((l) => dom().textOf(l) && hasSize(l));
      const tick = words ? tickOf(el) : null;
      if (tick && !besideTick(words, tick)) return tick;
      return words || (dom().isVisible(el) ? el : wrappersOf(el).find(hasSize)) || labels[0] || el;
    }
    if (el.type === 'file') {
      if (hasSize(el)) return el;
      const around = wrappersOf(el);
      // (Its tile before the words over it: Squarepoint's "Resume*", then the drop zone, a label too.)
      const drawn = [...labels.filter((l) => l.contains(el)), ...labels.filter((l) => !l.contains(el))];
      return around.find(hasSize) || drawn.find((l) => hasSize(l) && !holdsOthers(l, el)) || uploadButton(el) || null;
    }
    // (chosen's search box draws one of its own, in a menu that is closed; select2's is a bare <textarea>.)
    const typed = el.localName === 'input' || el.localName === 'textarea';
    const inside = typed && (dom().isComboInput(el) || !!dom().standsFor(el));
    const framed = typed && !drawsBox(el) ? frameOf(el) : null;
    if (framed) return framed;
    if (hasSize(el) && !(inside && !drawsBox(el))) return el;
    const around = wrappersOf(el).filter(hasSize);
    return around.find(drawsBox) || (hasSize(el) ? el : around[0]) || el;
  }

  /** Is a field on show though its own box is hidden: a round button by its words (Workable), an upload by its button? */
  function onShow({ el, kind, members }) {
    const drawn = kind === 'file' ? [el.parentElement, ...(el.labels || [])] : [];
    if (/^(radio|checkbox|checkboxes|file)$/.test(kind)) drawn.push(...(members || [el]).map(highlightTarget));
    return drawn.some((n) => n && dom().isVisible(n));
  }

  /**
   * How far off a box its outline is drawn: `gap`, or less, down to inside it, where a box around it would cut the line off,
   * or the edge of the page (a form in a frame with no margin). Squarepoint's sections hide what stands out of them, with
   * 1px to spare: a ticked option had a line over it and one under.
   */
  function offsetOf(target, width, gap) {
    const at = target.getBoundingClientRect();
    const { body, documentElement, defaultView } = target.ownerDocument;
    const from = at.left + defaultView.scrollX;
    let room = Math.min(width + gap, from, documentElement.scrollWidth - from - at.width);
    for (let a = dom().parentOf(target); a && a !== body && a !== documentElement; a = dom().parentOf(a)) {
      const { overflowX, overflowY } = getComputedStyle(a);
      if ((overflowX === 'visible' && overflowY === 'visible') || dom().escapes(target, a)) continue;
      const box = a.getBoundingClientRect();
      // (What it scrolls to is on show too.)
      const across = /^(auto|scroll)$/.test(overflowX);
      const down = /^(auto|scroll)$/.test(overflowY);
      const left = box.left + a.clientLeft - (across ? a.scrollLeft : 0);
      const top = box.top + a.clientTop - (down ? a.scrollTop : 0);
      if (overflowX !== 'visible')
        room = Math.min(room, at.left - left, left + (across ? a.scrollWidth : a.clientWidth) - at.right);
      if (overflowY !== 'visible')
        room = Math.min(room, at.top - top, top + (down ? a.scrollHeight : a.clientHeight) - at.bottom);
    }
    return `${Math.max(-width, Math.floor(room + 0.1) - width)}px`;
  }

  /** Draw an outline whatever the page says of its own: react-select's box has "outline: 0 !important" (Pinpoint's lists). */
  function outline(target, line, offset, priority = 'important') {
    target.style.setProperty('outline', line, priority);
    target.style.setProperty('outline-offset', offset, priority);
  }

  const COLOURS = { fill: HIGHLIGHT, ai: AI_HIGHLIGHT, check: CHECK_HIGHLIGHT };
  const hueOf = (how) => (how === 'check' ? 'check' : how === true || how === 'ai' ? 'ai' : 'fill');

  function applyHighlightNow(el, how, target = highlightTarget(el), offset = target && offsetOf(target, 2, 1)) {
    if (!target || !target.style) return;
    const hue = hueOf(how);
    if (hue === 'check' && switchedOff(el)) return clearOff();
    // A field to check takes the place of its fill outline, and one put right (or answered again by someone else) of that.
    const lit = highlighted.find((h) => h.target === target || h.el === el);
    if (lit && lit.target === target && lit.hue === hue) return;
    if (lit) clearOne(lit.target);
    highlighted.push({ target, el, hue, outline: target.style.outline, offset: target.style.outlineOffset });
    target.setAttribute('data-jtf-hl', '1');
    outline(target, `2px ${hue === 'ai' ? 'dashed' : 'solid'} ${COLOURS[hue]}`, offset);
    // Gone once the person goes into the box: never for a fill going back to it, which would only draw it again.
    const clear = (e) => {
      if (!e.isTrusted || (e.type === 'focus' && driving)) return;
      for (const type of ['focus', 'mousedown']) target.removeEventListener(type, clear, true);
      clearOne(target);
    };
    // (Caught on the way in: the focus goes to the input inside a dropdown's box.)
    for (const type of ['focus', 'mousedown']) target.addEventListener(type, clear, true);
  }

  /** Outline a filled field: solid purple, dashed orange for the AI's answers (`how`: true or 'ai'), red to check. */
  function highlight(el, how) {
    applyHighlightNow(el, how);
  }

  /**
   * Apply or clear highlights on a batch of elements in a single requestAnimationFrame (Contract 2):
   * tags targets with data-jtf-hl="1" so structural MutationObservers ignore JTF's own highlight mutations.
   */
  function highlightBatch(els, on = true) {
    const list = Array.isArray(els) ? els : [];
    const run = () => {
      if (on === false) {
        for (const item of list) {
          const el = item && item.nodeType === 1 ? item : item && item.el;
          const target = highlightTarget(el);
          if (target) clearOne(target);
        }
        return;
      }
      // Read targets first, then mutate styles together to avoid read/write layout thrashing.
      const resolved = list
        .map((item) => {
          const el = item && item.nodeType === 1 ? item : item && item.el;
          const how = item && item.nodeType !== 1 && item.how !== undefined ? item.how : on === true ? false : on;
          const target = el && highlightTarget(el);
          return target ? { el, how, target, offset: offsetOf(target, 2, 1) } : null;
        })
        .filter(Boolean);
      for (const { el, how, target, offset } of resolved) applyHighlightNow(el, how, target, offset);
    };
    if (typeof requestAnimationFrame === 'function') {
      return new Promise((resolve) => {
        requestAnimationFrame(() => {
          run();
          resolve();
        });
      });
    }
    run();
    return Promise.resolve();
  }

  const flashing = new WeakMap(); // a box being shown -> how it looked before, and the timer that puts that back

  /** Smoothly scroll `el` into view and briefly flash a purple reveal ring (Contract 2: "Jump to next required"). */
  function scrollAndFlash(el) {
    const target = highlightTarget(el) || (el && el.parentElement);
    if (!target || !target.isConnected) return false;
    const win = target.ownerDocument && target.ownerDocument.defaultView;
    const still = win && win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof target.scrollIntoView === 'function')
      target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: still ? 'auto' : 'smooth' });
    if (target.style) {
      // Shown again before the last flash was over: what comes back is how it looked before that one.
      const was = flashing.get(target) || {
        outline: target.style.outline,
        offset: target.style.outlineOffset,
        shadow: target.style.boxShadow,
        hl: target.hasAttribute('data-jtf-hl'),
      };
      clearTimeout(was.over);
      flashing.set(target, was);
      target.setAttribute('data-jtf-hl', '1');
      outline(target, `3px solid ${HIGHLIGHT}`, offsetOf(target, 3, 2));
      target.style.boxShadow = '0 0 0 6px rgba(124, 92, 255, 0.25)';
      was.over = setTimeout(() => {
        flashing.delete(target);
        if (!target.isConnected) return;
        outline(target, was.outline, was.offset, was.outline && was.hl ? 'important' : '');
        target.style.boxShadow = was.shadow;
        if (!was.hl && !highlighted.some((h) => h.target === target)) unmark(target);
      }, 1600);
    }
    return true;
  }

  function clearOne(target) {
    const i = highlighted.findIndex((h) => h.target === target);
    if (i < 0) return;
    const h = highlighted[i];
    outline(h.target, h.outline, h.offset, '');
    unmark(h.target);
    highlighted.splice(i, 1);
  }

  /** A box switched off since it was outlined asks for nothing: Ashby's "End Date", once "Still Student?" is ticked. */
  const switchedOff = (el) => !!el && (el.disabled || el.getAttribute('aria-disabled') === 'true');
  function clearOff() {
    for (const h of highlighted.filter((x) => switchedOff(x.el))) clearOne(h.target);
  }

  /** Is this field outlined as one to check? */
  const inRed = (el) => highlighted.some((h) => h.hue === 'check' && (h.el === el || h.target === highlightTarget(el)));

  function clearHighlights() {
    while (highlighted.length) clearOne(highlighted[0].target);
  }

  const NOT_TEXT = new Set(['select', 'radio', 'checkbox', 'checkboxes', 'combo', 'combobox', 'file', 'password']);

  /**
   * Write `text` into a text box in place of what it holds: a value the page turned down, written the way its message
   * asks ("4155550100" for "must contain only numbers"). Undoable with the fill. { status: 'filled' | 'failed' |
   * 'skipped' }, and what the page says about it now.
   */
  async function rewrite(field, text, { history } = {}) {
    const { el, kind } = field;
    if (!el || !el.isConnected || NOT_TEXT.has(kind)) return { status: 'skipped', reason: 'not a text box' };
    const prev = textIn(el);
    if (prev === text) return { status: 'skipped', reason: 'same' };
    if (history) history.push({ el, kind, prev });
    const before = openPopups(el.ownerDocument);
    const way = await writeText(el, text, false);
    await closePopups(el, before);
    return way < 0 ? { status: 'failed', reason: 'not kept' } : { status: 'filled', said: complaint(el) };
  }

  // el -> what JobToFill last left in it. Its own typing fires events the browser marks as trusted, as a person's
  // typing is (execCommand's input, the change on blur): main.js tells the two apart by the value they left.
  const wrote = new WeakMap();
  /** Did JobToFill leave `value` in this box, or try to on the way (the page writes it its own way a moment later)? */
  const wroteIt = (el, value) => wrote.get(el) === value || !!(triedIn.get(el) || new Set()).has(value);
  /** The value a box holds, as an input or change event leaves it. */
  const valueIn = (el) =>
    el.isContentEditable
      ? el.textContent
      : el.localName === 'input' && /^(radio|checkbox)$/i.test(el.type)
        ? `${el.checked}|${el.value}` // a box's value is whether it is ticked
        : 'value' in el
          ? String(el.value)
          : '';
  /** A write that notes what it left in the boxes it changed (one it left alone is not its). */
  const noting =
    (fn) =>
    async (field, ...args) => {
      const els = field && field.el ? [field.el, ...(field.members || [])] : [];
      const before = els.map(valueIn);
      try {
        return await fn(field, ...args);
      } finally {
        els.forEach((el, i) => {
          const now = valueIn(el);
          if (now !== before[i]) wrote.set(el, now);
        });
      }
    };

  JTF.fill = {
    apply: noting(apply),
    verify,
    heldNow,
    repair: noting(repair),
    rewrite: noting(rewrite),
    wroteIt,
    refusedIn: (el) => refusedIn.get(el) || '',
    figuresOnly: (el) => figuresOnly.has(el),
    valueIn,
    complaint,
    problemOf,
    editedByHand,
    undo,
    hasValue,
    currentValue,
    highlight,
    highlightBatch,
    whileDriving,
    clearHighlights,
    scrollAndFlash,
    outlined,
    inRed,
    clearOff,
    agrees,
    choicesHeld,
    saysSeveral,
    onShow,
    typeValue,
    peekOptions,
    openAndRead,
    uploadTriggers,
    timesSent,
    attachVia,
    takenFiles,
    fileTexts,
    showsFile,
    takeOut,
    fileShowsUploaded,
    closeDialogs,
    pointerClick,
    submits,
    unsent,
    snapshot,
    restore,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
