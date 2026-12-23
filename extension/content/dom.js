/*
 * JobToFill — page scanner. Finds fillable controls (including inside shadow
 * roots, closed ones too), groups radio buttons / checkbox lists, and builds the
 * plain descriptor objects that lib/matcher.js classifies.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  // Defensive accessors: sandboxed/about:blank frames may run without util fully ready or on a torn-down realm.
  const normalize = (s) =>
    JTF.util && typeof JTF.util.normalize === 'function'
      ? JTF.util.normalize(s)
      : String(s || '')
          .toLowerCase()
          .trim();
  const cleanLabel = (s, max) =>
    JTF.util && typeof JTF.util.cleanLabel === 'function'
      ? JTF.util.cleanLabel(s, max)
      : String(s || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, max || 300);

  // Toggle buttons: Ashby's Yes/No, and Oracle Recruiting Cloud's multiple-choice pills, a <ul role="list"> of
  // <li><button aria-pressed> that carry no aria-pressed at all until one is picked.
  const TOGGLE = 'button[aria-pressed], .cx-select-pills-container[role="list"] > li > button';
  // Tick boxes drawn with plain divs, their row's class saying which are on: Jane Street's Pronouns ("she/her/hers",
  // "he/him/his", "they/them/theirs"), whose page hears a click on their words.
  const DRAWN = '.pronouns-option > .label-text';
  // Choices built from ARIA widgets instead of <input>s: Radix/Headless UI radios, toggle-button
  // groups, custom checkboxes and switches.
  const ARIA_CHOICE = `[role="radio"], [role="checkbox"], [role="switch"], ${TOGGLE}, ${DRAWN}`;
  // Rich-text editors (Quill, ProseMirror/TipTap, Lexical, CKEditor): the element that holds the contenteditable.
  const EDITOR = '[contenteditable]:not([contenteditable="false"])';
  // A date typed in parts that aren't inputs: MUI X's and React Aria's date fields show "MM" "DD" "YYYY" as
  // role="spinbutton" spans (contenteditable) in a role="group" that carries the question.
  const SEGMENT = '[role="spinbutton"]:not(input)';
  // Google Forms' focusable dropdown triggers (role="listbox" tabindex="0"), never tabindex="-1" open menus;
  // intl-tel-input's phone country picker buttons (Workable, Teamtailor).
  const EXTRA_COMBO =
    '[start-opened][arrow-class] > div > div.form-select, [role="listbox"][tabindex="0"], button.iti__selected-country, .iti__selected-country[role="combobox"], .iti__selected-flag[role="combobox"]';
  const CONTROL_SELECTOR = `input, select, textarea, [role="combobox"], [aria-haspopup="listbox"], ${EXTRA_COMBO}, ${ARIA_CHOICE}, ${SEGMENT}, ${EDITOR}`;
  const COUNTED_SELECTOR = `input:not([type="hidden"]), select, textarea, [role="combobox"], [aria-haspopup="listbox"], ${EXTRA_COMBO}, ${ARIA_CHOICE}, ${SEGMENT}, ${EDITOR}`;
  const INTERACTIVE_SELECTOR =
    'input:not([type="hidden"]), select, textarea, [contenteditable]:not([contenteditable="false"]), [role="combobox"], [role="listbox"], [role="textbox"], [role="radio"], [role="checkbox"], [role="switch"], [aria-haspopup="listbox"], button.iti__selected-country';
  const SKIP_INPUT_TYPES = new Set([
    'hidden',
    'submit',
    'button',
    'reset',
    'image',
    'range',
    'color',
    'search',
    'time',
    'week',
    'datetime-local',
  ]);
  const BUTTON_TYPES = /^(submit|button|reset|image)$/;
  const PASS_THROUGH_TYPES = new Set([
    'email',
    'tel',
    'url',
    'number',
    'date',
    'month',
    'password',
    'file',
    'checkbox',
    'radio',
  ]);
  const SKIP_TEXT_TAGS = new Set([
    'script',
    'style',
    'noscript',
    'template',
    'select',
    'option',
    'textarea',
    'input',
    'button',
    'svg',
  ]);
  const ATTR_HINTS = [
    'data-automation-id',
    'data-testid',
    'data-test',
    'data-qa',
    'data-field',
    'data-name',
    'formcontrolname',
    'ng-model',
    'data-cy',
  ];
  const PLACEHOLDERISH = /^(select|choose|please select|search|type to search|start typing|-+)\b/i;
  // What a dropdown shows before a choice ("Select an option", "Choose one…"), never a question that starts the same
  // way ("Select your college/university/school * Please search via full name or acronym…").
  const placeholderish = (t) => PLACEHOLDERISH.test(t) && t.split(/\s+/).length <= 4;
  // Generic placeholder aria-labels (Rippling's "Select", "Select...", "Search", "textbox") that name no question.
  const GENERIC_ARIA =
    /^(please )?(select|choose|pick|search|type to search|start typing|filter|textbox|combobox|listbox|dropdown|input|menu)( (one|an? (option|item|answer|value|response|choice)|options?|from (the )?(list|options)|here))?$/;
  // Survey builders reuse the same accessible prompt for every text box, under the actual question.
  const TEXT_PROMPT =
    /^(required|optional|text (box|field|input)|(your )?(answer|response)|(please )?(enter|type|write) (here|(your )?(answer|response|text)( here)?))$/;
  const isGenericAria = (t) => {
    const n = normalize(t).replace(/ (required|optional)$/, '');
    return !!n && (GENERIC_ARIA.test(n) || TEXT_PROMPT.test(n));
  };
  // A drop zone's instructions ("Click to upload or drag and drop here", "PDF, max 5MB") say nothing about
  // what the upload is for: the label is further out. (Nor do "Datei hierher ziehen oder auswählen", "Cliquez pour télécharger".)
  const UPLOAD_WORDS = new Set(
    (
      'click tap here to or and upload uploads attach browse choose select add drag drop your a an the files file document documents max maximum size mb kb limit up of pdf doc docx txt rtf odt html htm jpg jpeg png accepted allowed permitted format formats type types extension extensions supported only either less than under input no selected chosen from device computer desktop untitled field options option input this is required ' +
      'datei dateien dokument dokumente hier hierher ziehen ablegen hochladen auswahlen wahlen klicken durchsuchen zum per oder und max ' +
      'fichier fichiers cliquez cliquer glissez deposez deposer telecharger televerser choisir choisissez selectionner parcourir importer pour ou et ici un le les votre vos'
    ).split(' '),
  );
  // What files an upload takes, said after its name and nothing after that: Pinpoint's "Résumé / CV Accepted file formats
  // are .pdf and .docx", "Resume (MAX SIZE: 10MB)".
  const FORMAT_NOTE =
    /[\s*(,:;–-]*(?:\b(?:accepted|allowed|permitted|supported|max(?:imum)?|file) (?:file )?(?:formats?|types?|extensions?|size)\b|\(\.?(?:pdf|docx?)\b)(?:[\s().,:;/&+–-]|\b(?:are|is|and|or|only|file|formats?|types?|max(?:imum)?|size|up to|pdf|docx?|txt|rtf|odt|html?|jpe?g|png|\d+ ?[km]b)\b)*$/i;

  // The name of a file, in one word: what an upload shows once it holds one ("alex_morgan_cover_letter.pdf Upload file").
  const FILE_NAME = /\S+\.(?:pdf|docx?|rtf|odt|txt|pages)(?![\w.])/gi;

  // "Upload either DOC, DOCX, RTF, PDF, or TXT file types (1MB max)" (Phenom), "Choose File* No file selected" and
  // "file-input" (BambooHR), "from Device" (CharlieHR's source menu) are boilerplate too, and so is the file it took:
  // Lever's "Feel free to upload a cover letter here" was asked by the file's name after the fill (Hypersonica).
  const isUploadBoilerplate = (t) =>
    normalize(String(t || '').replace(FILE_NAME, ' '))
      .split(' ')
      .every((w) => !w || UPLOAD_WORDS.has(w) || /^\d+(mb|kb|gb)?$/.test(w));

  // Its tile's own words after what it is for: Workable's "Resume Choose file", then "Resume Replace file" once it holds
  // one, FilePond's "…support your application. Drag & drop a file or press Enter to browse" (Volcore).
  const TILE_VERB =
    /(?:^|\s)(?=(?:Browse|Change|Choose|Click|Delete|Drag|Drop|Remove|Replace|Select|Upload|Attach|Datei(?:en)?|Klicken|Choisir|Cliquez|Glissez)\b)/g;
  const TILE_WORDS = /\b(press|enter|replace|change|remove|delete|another|in total)\b/gi;
  const tileSays = (t) => isUploadBoilerplate(t.replace(TILE_WORDS, ' '));
  const isTile = (t) =>
    /\b(files?|documents?|browse|here|drop|datei(en)?|fichiers?|ici|pour)\b/i.test(t) && tileSays(t);
  // Not what it is for: "1. Upload Documents", "(Optional) Upload File", "Other Upload Documents".
  const NO_NAME = /\b(optional|section|step|part|question|application|form|other|additional|further|more|new)\b/gi;
  const PART_OF_SENTENCE =
    /(,|\b(please|and|or|to|then|the|an?|your|you|not|also|can|may|must|should|will|bitte|und|oder|zum|die|ihre?|veuillez|et|ou|pour|votre))$/i;

  /** An upload's name without its tile's own words after it; whole when they are all there is, or part of a sentence. */
  function uploadName(t) {
    for (const { index } of String(t || '').matchAll(TILE_VERB)) {
      const name = t.slice(0, index).trim();
      // (Fillout's "Upload a file" is one, over "Drag & drop a file or press Enter to browse".)
      const says = isTile(name) ? !/^no\b/i.test(name) : !tileSays(name.replace(NO_NAME, ' '));
      if (says && isTile(t.slice(index)) && !PART_OF_SENTENCE.test(name))
        return cleanLabel(name.replace(/\s+[|–—-]+$/, ''), WHOLE);
    }
    return t;
  }

  // What an upload is for, in its own label.
  const DOCUMENT =
    /\b(resume|cv|curriculum vitae|lebenslauf|cover letter|anschreiben|motivation letter|transcripts?|portfolio|writing sample|references?)\b/;

  /** The kinds of document a text names: "Resume / CV" is one. */
  const documentsIn = (t) =>
    (normalize(t).match(new RegExp(DOCUMENT.source, 'g')) || []).map((d) =>
      /^(resume|cv|curriculum vitae|lebenslauf)$/.test(d)
        ? 'cv'
        : /^(cover letter|anschreiben|motivation letter)$/.test(d)
          ? 'letter'
          : d.replace(/s$/, ''),
    );

  /* --------------------------------------------------- shadow DOM & cache */

  // Per-scan memoization context (created in collect(), discarded in finally): eliminates O(N²) layout queries and
  // repeated ancestor/label sweeps without retaining stale DOM state across scans.
  let scanCache = null;
  // Last shadow roots observed per document, so queryAllDeep outside collect() stays fast on shadowless pages.
  const docShadowRoots = new WeakMap();

  // The browser's own way for an extension to read a closed shadow root: chrome.dom in Chromium, a method of every
  // element in Firefox. Asked only of elements that can host one and show nothing of their own (it costs more than
  // reading a property): custom elements, and empty boxes.
  const HOSTS = /^(article|aside|blockquote|body|div|footer|h[1-6]|header|main|nav|p|section|span)$/;
  const chromeDom = root.chrome && root.chrome.dom && root.chrome.dom.openOrClosedShadowRoot ? root.chrome.dom : null;
  // Plain boxes with words of their own, asked once: a component that draws itself has none.
  const rootless = new WeakSet();

  /** An element's shadow root, open or closed (a web component made with `mode: 'closed'`); null for none, or for JobToFill's own. */
  function shadowOf(el) {
    if (el.shadowRoot) return el.shadowRoot;
    const custom = el.localName.includes('-');
    if (!custom && (!HOSTS.test(el.localName) || el.firstElementChild || rootless.has(el))) return null;
    let found = null;
    try {
      if (chromeDom) found = chromeDom.openOrClosedShadowRoot(el);
      else if ('openOrClosedShadowRoot' in el) found = el.openOrClosedShadowRoot;
    } catch (err) {
      /* no HTMLElement, or one torn down */
    }
    if (!found && !custom && el.firstChild) rootless.add(el);
    return found && !el.hasAttribute('data-jtf-ui') ? found : null;
  }

  /** `work(el)`, worked out once per element in a scan (nothing on the page changes during one). */
  function once(name, el, work) {
    if (!scanCache) return work(el);
    const known = scanCache.once[name] || (scanCache.once[name] = new WeakMap());
    if (!known.has(el)) known.set(el, work(el));
    return known.get(el);
  }

  /** querySelectorAll as an array, kept for the scan: the boxes of one row all look through the same containers. */
  const within = (node, selector) => once(selector, node, () => Array.from(node.querySelectorAll(selector)));

  /** Is there anything on the page this selector finds (yes, outside a scan): what spares every box a look around it. */
  const onPage = (doc, selector) =>
    !scanCache ||
    once(`any ${selector}`, doc, () => [doc, ...scanCache.shadowRoots].some((r) => !!r.querySelector(selector)));

  /** One step up the tree, crossing shadow root boundaries back to the host element. */
  function parentOf(n) {
    if (!n) return null;
    if (n.parentElement) return n.parentElement;
    const p = n.parentNode;
    return p && p.host ? p.host : null;
  }

  /** Like Element#closest, but keeps climbing out through shadow roots to light-DOM ancestors. */
  function closestAcross(el, selector) {
    let n = el;
    while (n && n.nodeType === 1) {
      if (typeof n.closest === 'function') {
        const hit = n.closest(selector);
        if (hit) return hit;
        const r = n.getRootNode && n.getRootNode();
        n = r && r.host ? r.host : null;
      } else {
        if (n.matches && n.matches(selector)) return n;
        n = parentOf(n);
      }
    }
    return null;
  }

  /** Does `anc` contain `node`, even when `node` sits inside one or more shadow roots under `anc`? */
  function containsAcross(anc, node) {
    if (!anc || !anc.contains) return false;
    // contains() answers for a whole tree at once: only the hosts of the shadow roots around `node` are left to ask.
    for (let n = node; n;) {
      if (anc.contains(n)) return true;
      const rootNode = n.getRootNode && n.getRootNode();
      n = (rootNode && rootNode.host) || null;
    }
    return false;
  }

  /** querySelectorAll across `rootNode` and any shadow roots beneath it. */
  function queryAllDeep(rootNode, selector) {
    if (!rootNode || !rootNode.querySelectorAll) return [];
    const out = Array.from(rootNode.querySelectorAll(selector));
    const doc = rootNode.ownerDocument || rootNode;
    // Fast path during a scan when the document has no shadow roots at all.
    if (scanCache && !scanCache.hasShadow) return out;
    if (rootNode === doc && !scanCache) {
      const known = docShadowRoots.get(doc);
      if (known && !known.size) return out;
    }
    if (!doc || typeof doc.createTreeWalker !== 'function') return out;
    try {
      const walker = doc.createTreeWalker(rootNode, NodeFilter.SHOW_ELEMENT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const shadow = shadowOf(n);
        if (shadow) out.push(...queryAllDeep(shadow, selector));
      }
    } catch (err) {
      /* detached or non-traversable root */
    }
    return out;
  }

  const bodyOf = (node) => {
    const doc = node && (node.ownerDocument || (node.nodeType === 9 ? node : null));
    return (doc && (doc.body || doc.documentElement)) || null;
  };

  function getStyle(el) {
    if (!el || el.nodeType !== 1) return null;
    if (scanCache && scanCache.style.has(el)) return scanCache.style.get(el);
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    const style = win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle(el) : null;
    if (scanCache) scanCache.style.set(el, style);
    return style;
  }

  function getRect(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return null;
    if (scanCache && scanCache.rect.has(el)) return scanCache.rect.get(el);
    const rect = el.getBoundingClientRect();
    if (scanCache) scanCache.rect.set(el, rect);
    return rect;
  }

  /** Every shadow root the last scan of this document met, closed ones too. */
  const shadowRootsOf = (doc) => [...(docShadowRoots.get(doc) || [])];

  /** Fast single-selector check for whether a frame has any interactive form controls (used by background frame filter). */
  function hasInteractiveControls(doc) {
    const d = doc || (typeof document !== 'undefined' ? document : null);
    if (!d || !d.documentElement || typeof d.querySelector !== 'function') return false;
    try {
      if (d.designMode === 'on' || d.querySelector(INTERACTIVE_SELECTOR)) return true;
      const rootEl = d.body || d.documentElement;
      if (rootEl && typeof d.createTreeWalker === 'function') {
        const walker = d.createTreeWalker(rootEl, NodeFilter.SHOW_ELEMENT);
        let seen = 0;
        for (let n = walker.nextNode(); n && seen < 500; n = walker.nextNode(), seen++) {
          const shadow = shadowOf(n);
          if (shadow && shadow.querySelector(INTERACTIVE_SELECTOR)) return true;
        }
      }
    } catch (err) {
      return false;
    }
    return false;
  }

  /**
   * The <iframe> a document shows in, when the page around it is the same site's. TinyMCE and CKEditor 4 keep what is
   * typed in a frame of their own, its whole <body> editable, and the question outside it.
   */
  function frameAround(el) {
    try {
      return el.ownerDocument.defaultView.frameElement;
    } catch (err) {
      return null;
    }
  }

  /** The root of a rich-text editor: editable itself, inside nothing editable (its paragraphs are not fields). */
  function isEditor(el) {
    if (!el.isContentEditable || el.getAttribute('contenteditable') === 'false') return false;
    if (el.localName === 'body') return !!frameAround(el);
    if (!el.hasAttribute('contenteditable') || el.localName === 'html') return false;
    // The parts of a date typed in parts (MUI X's "MM" "DD" "YYYY") are editable too, but not editors.
    if (el.getAttribute('role') === 'spinbutton') return false;
    return !el.parentElement || !el.parentElement.isContentEditable;
  }

  // What an editor calls itself, whatever it is asked: TinyMCE's "Rich Text Area. Press ALT-0 for help.", CKEditor's
  // "Rich Text Editor, main" and "Editor editing area: main. Press Alt+0 for help."
  const EDITOR_NAME = /^(rich text (area|editor)|(editor )?editing area)\b/;

  /**
   * The hidden <textarea> an editor copies its text to for the form, right before or after its widget (TinyMCE,
   * CKEditor, Summernote): the question's <label> is for that one, and so is its required mark. Null when there is none.
   */
  function editorSource(el) {
    const start = el.localName === 'body' ? frameAround(el) : el;
    for (let a = start, i = 0; a && i < 8 && !/^(body|form|fieldset)$/.test(a.localName); a = a.parentElement, i++) {
      const beside = [a.previousElementSibling, a.nextElementSibling].filter(
        (n) => n && n.localName === 'textarea' && !isVisible(n),
      );
      if (beside.length) return beside.find((n) => n.id && `${a.id} ${start.id}`.includes(n.id)) || beside[0];
    }
    return null;
  }

  /** The editor that shows in a hidden <textarea>'s place (see editorSource), or null. */
  function editorFor(textarea) {
    for (const box of [textarea.nextElementSibling, textarea.previousElementSibling].filter(Boolean)) {
      const all = [box, ...box.querySelectorAll(`${EDITOR}, iframe`)].map((n) => {
        try {
          return n.localName === 'iframe' ? n.contentDocument && n.contentDocument.body : n;
        } catch (err) {
          return null;
        }
      });
      const editor = all.find((n) => n && isEditor(n) && editorSource(n) === textarea);
      if (editor) return editor;
    }
    return null;
  }

  /**
   * The class names that say what an element is now. Tailwind's variants say what it would be: "group-data-[invalid]:
   * text-red" stands on every label of a form (Squarepoint's), whose "Please select the region…" is no complaint.
   */
  const marksOf = (n) => (n.getAttribute('class') || '').replace(/\S*:\S*/g, '');

  /* ------------------------------------------------------------ visibility */

  function isVisible(el, opts) {
    if (!el || !el.isConnected) return false;
    const checkOpacity = !(opts && opts.ignoreOpacity);
    const bucket = scanCache ? (checkOpacity ? scanCache.visible : scanCache.visibleIgnoreOpacity) : null;
    if (bucket && bucket.has(el)) return bucket.get(el);
    let vis = true;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkOpacity, checkVisibilityCSS: true }))
      vis = false;
    if (vis) {
      const rect = getRect(el);
      if (!rect || rect.width < 1 || rect.height < 1) vis = false;
      else if (offPage(el, rect)) vis = false;
    }
    if (vis) {
      const style = getStyle(el);
      if (style) {
        if (style.visibility === 'hidden' || style.display === 'none') vis = false;
        else if (checkOpacity && parseFloat(style.opacity) === 0) vis = false;
        // Clipped down to nothing: the "visually hidden" 1px <select> a dropdown widget keeps for the form (Tom Select).
        else if (clipsAll(style)) vis = false;
      }
    }
    if (bucket) bucket.set(el, vis);
    return vis;
  }

  /**
   * Parked off the page's top or left: a honeypot or a hidden harvesting field. Not one scrolled out of the top of a
   * panel (Teamtailor's form, whose first questions are above the window by its last).
   */
  function offPage(el, rect) {
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    let right = rect.right + ((win && win.scrollX) || 0);
    let bottom = rect.bottom + ((win && win.scrollY) || 0);
    if (right >= 0 && bottom >= 0) return false;
    const page = el.ownerDocument && el.ownerDocument.scrollingElement;
    for (let n = parentOf(el); n; n = parentOf(n))
      if (n.nodeType === 1 && n !== page) {
        right += n.scrollLeft || 0;
        bottom += n.scrollTop || 0;
      }
    return right < 0 || bottom < 0;
  }

  // Clipped down to nothing: a box "for screen readers only", or one kept out of sight.
  const clipsAll = (style) => style.clip === 'rect(0px, 0px, 0px, 0px)' || /^inset\((50|100)%/.test(style.clipPath);

  /** The nearest ancestor drawn too small to show what is in it, with what doesn't fit cut off. */
  function cutBox(el) {
    const parent = parentOf(el);
    if (!parent || parent.nodeType !== 1 || /^(html|body)$/.test(parent.localName)) return null;
    if (scanCache && scanCache.clipped.has(parent)) return scanCache.clipped.get(parent);
    let found = null;
    // A box with room inside cuts nothing, and asking for that is quicker than for where it is.
    const roomy = parent.clientWidth >= 2 && parent.clientHeight >= 2;
    const rect = roomy ? null : getRect(parent);
    if (rect && (rect.width < 2 || rect.height < 2)) {
      const style = getStyle(parent);
      const cuts = style && (clipsAll(style) || (style.overflow && !/visible/.test(style.overflow)));
      if (cuts && style.display !== 'contents') found = parent;
    }
    if (!found) found = cutBox(parent);
    if (scanCache) scanCache.clipped.set(parent, found);
    return found;
  }

  /**
   * The box around an element that shows nothing of what is in it, though the element itself has its full size: a
   * folded section (`max-height: 0; overflow: hidden`), the 1px "visually hidden" wrapper a honeypot hides in. Null
   * when there is none; a menu placed outside such a box (position: absolute) isn't cut by it.
   */
  function clippedBy(el) {
    let box = cutBox(el);
    while (box && escapes(el, box)) box = cutBox(box);
    return box;
  }

  /** Is an element placed (absolute, fixed) by something outside the box around it: then that box doesn't cut it. */
  function escapes(el, box) {
    const placedBy = (n) => (getStyle(n) || {}).position || 'static';
    for (let n = el; n && n !== box;) {
      const position = placedBy(n);
      if (position === 'fixed') return true;
      n = parentOf(n);
      if (position !== 'absolute') continue;
      while (n && n !== box && placedBy(n) === 'static') n = parentOf(n);
      if (n === box) return placedBy(box) === 'static' && !clipsAll(getStyle(box));
    }
    return false;
  }

  /** Moved off the page by where it is placed (`position: absolute; left: 9999px`), not by scrolling: a honeypot's way. */
  function parked(el) {
    const rect = getRect(el);
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    if (!rect || !win || (rect.left < win.innerWidth + 900 && rect.top < 1e4)) return false;
    for (let n = el, i = 0; n && i < 4; n = parentOf(n), i++) {
      const style = getStyle(n);
      if (style && /^(absolute|fixed)$/.test(style.position))
        if ([style.left, style.right, style.top, style.bottom].some((v) => Math.abs(parseFloat(v)) >= 2000))
          return true;
    }
    return false;
  }

  /** Can a person see this control: visible, and neither cut away by a box around it nor parked off the page. */
  const inSight = (el, opts) => !!el && isVisible(el, opts) && !once('away', el, (e) => !!clippedBy(e) || parked(e));

  /** Is a control nobody can see still drawn (moved off the page, see-through, 1px): put there for a robot to find. */
  function lurks(el) {
    if (el.checkVisibility && !el.checkVisibility({ checkVisibilityCSS: true })) return false;
    // Not a section folded to nothing, which keeps its width and its place in the page: that one opens.
    const box = clippedBy(el);
    const placed = box && box.ownerDocument.defaultView.getComputedStyle(box).position;
    return !box || box.getBoundingClientRect().width < 2 || placed === 'absolute' || placed === 'fixed';
  }

  // A box put there to catch robots: its whole label is an order to leave it ("Leave this field blank", Gravity Forms'
  // "This field is for validation purposes and should be left unchanged."), it tells people apart from robots ("If you
  // are human, leave this field blank"), or it is named one (Netlify's "bot-field"). Filling it marks the applicant as a
  // robot, however it is shown. "Middle name (leave blank if you have none)" is a question like any other.
  const TRAP_WORDS = [
    /^(please )?(leave|keep) ((this|the|it)( \w+)? )?((field|box|input) )?(blank|empty|unfilled|unchanged)( please)?$/,
    /^(please )?(do not|don t|never) (fill|complete|enter|type|write)( (in|out|anything|something))?( (in|into))?( (this|the))?( (field|box|input|form))?( (in|out))?$/,
    /\bif you (are|re) (a )?(human|real( person)?|person)\b.*\b(leave|don t|do not|ignore|skip)\b|\b(leave|don t|do not|ignore|skip)\b.*\bif you (are|re) (a )?(human|real( person)?|person)\b/,
    /\b(must|should) be left (blank|empty|unchanged)$|\bhoney ?pot\b|\bfor (ro)?bots? only\b/,
  ];
  // A word every one of them has, to look for first.
  const TRAP_HINT = /blank|empty|unfilled|unchanged|do ?n.t|do not|never|human|\breal\b|person|honey ?pot|bots? only/i;
  const TRAP_NAME = /honey[-_ ]?pot|(^|[-_[])(bot|spam|robot)[-_]?(field|trap|catcher)\b/i;

  /** A box put there to catch robots, never one to fill (see TRAP_WORDS). */
  function isTrap(el) {
    if (!/^(input|textarea)$/.test(el.localName) || /^(file|radio|password)$/.test(el.type)) return false;
    if (TRAP_NAME.test(el.name || '') || TRAP_NAME.test(el.id || '')) return true;
    const said = [...labelsOf(el).map((l) => textOf(l)), el.getAttribute('aria-label'), el.getAttribute('placeholder')];
    return said.some(
      (t) => t && t.length <= 160 && TRAP_HINT.test(t) && TRAP_WORDS.some((re) => re.test(normalize(t))),
    );
  }

  /**
   * What a person sees of an input a widget keeps out of sight: Workday's "YYYY" year box is a 1px spin button scaled
   * to nothing behind the aria-hidden "…-display" beside it, which shows the year and passes clicks on ("…-input").
   */
  function faceOf(el) {
    const id = el.id || '';
    if (!id.endsWith('-input') || !el.parentElement) return null;
    const face = el.parentElement.querySelector(`[id="${CSS.escape(id.slice(0, -'input'.length) + 'display')}"]`);
    return face && face.getAttribute('aria-hidden') === 'true' ? face : null;
  }

  // What an open dialog or menu shows over the page, which Radix and MUI leave aria-hidden behind it.
  const OVERLAY =
    'dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]';

  function visibleOverlays(doc) {
    if (!doc || !doc.querySelectorAll) return [];
    if (scanCache && scanCache.overlays.has(doc)) return scanCache.overlays.get(doc);
    const list = Array.from(doc.querySelectorAll(OVERLAY)).filter((o) => isVisible(o));
    if (scanCache) scanCache.overlays.set(doc, list);
    return list;
  }

  /**
   * aria-hidden="true" around a form while nothing is open over it says nothing about the fields: Meta Careers keeps
   * its whole site, div#scrollview, aria-hidden as its form shows (and opens its menus inside it). One that holds a
   * field or two (a honeypot's wrapper, a widget's shim), or the page behind a dialog or menu open outside it, hides.
   */
  function idleWrapper(a) {
    if (scanCache && scanCache.idle.has(a)) return scanCache.idle.get(a);
    const overlays = visibleOverlays(a.ownerDocument);
    const idle =
      a.querySelectorAll(COUNTED_SELECTOR).length >= 3 &&
      !overlays.some((o) => !containsAcross(a, o) && !containsAcross(o, a));
    if (scanCache) scanCache.idle.set(a, idle);
    return idle;
  }

  /** Hidden from assistive technology by aria-hidden="true" on it or around it, other than by an idle wrapper. */
  function ariaHidden(el) {
    const HIDDEN = '[aria-hidden="true"]';
    for (let a = closestAcross(el, HIDDEN); a; a = closestAcross(parentOf(a), HIDDEN)) if (!idleWrapper(a)) return true;
    return false;
  }

  // The least a box handed a password or card must show: a chat widget's 2×2 px password box at 2% opacity is
  // "visible" to isVisible, but no person could see what goes into it.
  const SECRET_MIN_PX = 8;
  const SECRET_MIN_OPACITY = 0.1;

  /**
   * Can a person see this box well enough to be handing it a password or card number: visible, at least 8×8 px in a
   * frame at least that big, and not faded below 10% by itself or anything around it (shadow hosts included).
   */
  function showsSecret(el) {
    if (!isVisible(el)) return false;
    const rect = getRect(el);
    if (!rect || rect.width < SECRET_MIN_PX || rect.height < SECRET_MIN_PX) return false;
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    if (!win || win.innerWidth < SECRET_MIN_PX || win.innerHeight < SECRET_MIN_PX) return false;
    let opacity = 1;
    for (let n = el; n && n.nodeType === 1; n = parentOf(n)) {
      const style = getStyle(n);
      const own = style ? parseFloat(style.opacity) : 1;
      if (Number.isFinite(own)) opacity *= own;
    }
    return opacity >= SECRET_MIN_OPACITY;
  }

  // The rows of a dropdown built from plain elements, each carrying the value it puts in the form (Jane Street's
  // `li data-dropdown-selection="LinkedIn"`).
  const VALUE_ROW = 'li[data-dropdown-selection], li[data-value], li[data-option-value]';
  const rowValue = (row) =>
    row.getAttribute('data-dropdown-selection') ||
    row.getAttribute('data-value') ||
    row.getAttribute('data-option-value') ||
    '';
  const valueLists = new WeakMap();
  let metValueList = false; // …on this page so far: one stays known while its rows are filtered away

  /**
   * A dropdown with no <select> and no ARIA, only a hidden input the form submits (Jane Street's "standard-dropdown"):
   * the box that shows the choice holds the hidden input, and beside it a list of rows that carry their values, shown
   * once the box is clicked. { root, face, hidden, list, rows, multiple } for the hidden input, the box (`face`) or
   * anything inside the widget; null for anything else.
   */
  function valueList(el) {
    if (!el || el.nodeType !== 1) return null;
    if (valueLists.has(el)) return valueLists.get(el);
    let found = null;
    const hidden =
      el.localName === 'input' && el.type === 'hidden'
        ? el
        : el.querySelector && el.querySelector(':scope > input[type="hidden"]');
    const face = hidden && hidden.parentElement;
    if (face && face.localName !== 'form' && !face.matches('label, li, td')) {
      let root = face.parentElement;
      for (let i = 0; root && i < 3 && root.querySelectorAll(VALUE_ROW).length < 2; i++) root = root.parentElement;
      const rows = root
        ? Array.from(root.querySelectorAll(VALUE_ROW)).filter((r) => rowValue(r) && !face.contains(r))
        : [];
      if (
        rows.length >= 2 &&
        root.querySelectorAll('input[type="hidden"]').length === 1 &&
        !root.querySelector('select, [role="combobox"], [role="listbox"], [aria-haspopup]') &&
        !root.closest('[role="combobox"], [role="listbox"]')
      ) {
        // The part of the widget that holds every row: what opens when the box is clicked.
        let list = rows[0].parentElement;
        while (list && !rows.every((r) => list.contains(r))) list = list.parentElement;
        while (list && list.parentElement !== root) list = list.parentElement;
        if (list && !list.contains(face)) {
          const multiple = /multi/i.test(root.className) || root.getAttribute('aria-multiselectable') === 'true';
          found = { root, face, hidden, list, rows, multiple };
        }
      }
    }
    if (found) {
      metValueList = true;
      [found.hidden, found.face].forEach((n) => valueLists.set(n, found));
    } else if (el.localName === 'input' && el.type === 'hidden') valueLists.set(el, null);
    return found;
  }

  /** The value-list widget (see valueList) `el` sits inside: its search or "please specify" box. */
  function insideValueList(el) {
    if (!metValueList && !onPage(el.ownerDocument, VALUE_ROW)) return null;
    for (let a = el.parentElement, i = 0; a && i < 5; a = a.parentElement, i++) {
      const hidden = a.querySelector('input[type="hidden"]');
      const vl = hidden ? valueList(hidden) : null;
      if (vl && vl.root === a) return vl;
    }
    return null;
  }

  // The box a dropdown widget shows its choice in when it is no native control: iCIMS's <a class="dropdown-select"
  // role="combobox">, a listbox button.
  const WIDGET_FACE =
    '[role="combobox"]:not(input, select, textarea), [aria-haspopup="listbox"]:not(input, select, textarea)';

  /**
   * The native <select> a custom dropdown keeps for the form while showing itself in its place (select2, chosen,
   * Choices, Tom Select; iCIMS's, whose box comes right after it): hidden, right before the widget or inside it. It
   * holds what the widget's value really is.
   */
  const isStandIn = (c) =>
    c.localName === 'select' &&
    once('standIn', c, () => {
      if (c.getAttribute('aria-hidden') !== 'true' && isVisible(c)) return false;
      const next = c.nextElementSibling;
      return (
        !!(c.parentElement && c.parentElement.closest('[role="combobox"]')) ||
        (!!next && !next.matches(CONTROL_SELECTOR) && !!next.querySelector(CONTROL_SELECTOR)) ||
        (!!next && next.matches(WIDGET_FACE))
      );
    });

  /**
   * Does the <select> a widget stands in for list the widget's choices? One that searches its server (iCIMS's
   * School and Country lists, select2 with remote data) keeps only its placeholder and the one option picked: its
   * choices are the widget's to show.
   */
  function listsChoices(native) {
    const real = Array.from(native.options).filter(
      (o) => o.value !== '' && !JTF.matcher.isPlaceholder(normalize(o.text)),
    );
    return real.length > 1;
  }

  /**
   * The search box in a dropdown's open menu (iCIMS's "— Type to Search —", a role="combobox" of its own): typed into
   * when that dropdown is filled, never a question by itself. The menu follows the box that shows the choice, or that
   * box names the menu's list. Returns that box, else null.
   */
  function menuSearchOf(el) {
    if (el.localName !== 'input') return null;
    const lists = onPage(el.ownerDocument, '[role="listbox"]');
    for (let menu = el.parentElement, i = 0; lists && menu && i < 4; menu = menu.parentElement, i++) {
      if (!menu.querySelector('[role="listbox"]')) continue;
      const face = menu.previousElementSibling;
      if (face && face.matches(WIDGET_FACE) && !face.contains(el)) return face;
    }
    const doc = el.getRootNode();
    for (const id of (el.getAttribute('aria-controls') || '').split(/\s+/).filter(Boolean)) {
      const owners = doc.querySelectorAll(`[aria-controls~="${CSS.escape(id)}"], [aria-owns~="${CSS.escape(id)}"]`);
      const face = Array.from(owners).find((o) => o !== el && o.matches(WIDGET_FACE) && !o.contains(el));
      if (face) return face;
    }
    return null;
  }

  /**
   * A backing <input type="text"> a dropdown button keeps directly beside itself in the same wrapper to hold the
   * selected value for the form (Workday Canvas Kit Select on LBG f24/f25: <button aria-haspopup="listbox"> +
   * <input type="text">): unlabelled, no ARIA role of its own, never a separate field.
   */
  function isCompanionInput(c) {
    if (!c || c.localName !== 'input') return false;
    // The box behind Jane Street's drawn pronouns: the page writes the ticked ones into it, and typing there ticks
    // "self-describe, please specify:".
    if (c.matches('.pronouns-input') && c.parentElement.querySelector(DRAWN)) return true;
    if ((c.getAttribute('type') || 'text').toLowerCase() !== 'text') return false;
    if (c.getAttribute('role') || c.hasAttribute('aria-haspopup') || c.hasAttribute('aria-autocomplete')) return false;
    const p = c.parentElement;
    if (!p || p.localName === 'form' || p.localName === 'fieldset') return false;
    const face = Array.from(p.children).find((sib) => sib !== c && sib.matches && sib.matches(WIDGET_FACE));
    if (!face) return false;
    if (c.getAttribute('placeholder') || c.getAttribute('aria-label') || c.getAttribute('aria-labelledby'))
      return false;
    if (labelsOf(c).length) return false;
    const hasOwnName = !!c.name && c.name !== face.getAttribute('name');
    const hasOwnId = !!c.id && c.id !== face.id && !c.id.startsWith(face.id + '-');
    if (hasOwnName && hasOwnId) return false;
    return true;
  }

  /**
   * An empty decorative icon shim rendered beside a real native radio/checkbox (Jobvite AngularJS's
   * <i class="icon" role="radio"> right before <input type="radio">): no label or text of its own, never a real
   * <button> ARIA widget (Radix RadioGroup / Ashby Checkbox) whose hidden native input has aria-hidden/tabindex=-1.
   */
  function isAriaIconShim(c) {
    if (!c || (c.localName !== 'i' && c.localName !== 'span') || !c.matches || !c.matches(ARIA_CHOICE)) return false;
    const role = c.getAttribute('role');
    if (role !== 'radio' && role !== 'checkbox') return false;
    if (c.getAttribute('aria-label') || c.getAttribute('aria-labelledby') || textOf(c)) return false;
    const r = c.id && c.getRootNode && c.getRootNode();
    if (r && labelsForId(r, c.id).length) return false;
    const sel = `input[type="${role}"]:not([aria-hidden="true"])`;
    for (let p = c.parentElement, i = 0; p && i < 2; p = p.parentElement, i++) {
      const real = p.querySelector(sel);
      if (real && real.getAttribute('tabindex') !== '-1') return true;
    }
    return false;
  }

  /** The hidden native <select> the widget `el` belongs to stands in for (see isStandIn), if any. */
  function standsFor(el) {
    if (!el || el.localName === 'select') return null;
    if (scanCache && scanCache.standsFor.has(el)) return scanCache.standsFor.get(el);
    let found = null;
    const body = bodyOf(el);
    for (let node = el, depth = 0; node && node !== body && depth < 6; node = parentOf(node), depth++) {
      // Climbed out of the widget: its container holds other fields.
      if (depth > 0) {
        const others = within(node, COUNTED_SELECTOR).some(
          (c) =>
            c !== el &&
            !containsAcross(el, c) &&
            !containsAcross(c, el) &&
            !isStandIn(c) &&
            !isCompanionInput(c) &&
            isVisible(c),
        );
        if (others) break;
      }
      const inner = within(node, 'select').find(isStandIn);
      if (inner) {
        found = inner;
        break;
      }
      // The widget comes right after the <select> it replaces (a bare box after one is just the next field).
      const prev = node.previousElementSibling;
      if (prev && (depth > 0 || el.getAttribute('role') === 'combobox') && isStandIn(prev)) {
        found = prev;
        break;
      }
    }
    if (scanCache) scanCache.standsFor.set(el, found);
    return found;
  }

  /** Pre-indexed <label for="id"> lookup (O(1) during collect(), fallback querySelectorAll outside). */
  function labelsForId(rootNode, id) {
    if (!rootNode || !id) return [];
    if (scanCache) {
      const byRoot = scanCache.labelMap.get(rootNode);
      return (byRoot && byRoot.get(id)) || [];
    }
    return rootNode.querySelectorAll ? Array.from(rootNode.querySelectorAll(`label[for="${CSS.escape(id)}"]`)) : [];
  }

  function idCountIn(rootNode, id) {
    if (!rootNode || !id) return 0;
    if (scanCache) {
      const byRoot = scanCache.idCounts.get(rootNode);
      return (byRoot && byRoot.get(id)) || 0;
    }
    return rootNode.querySelectorAll ? rootNode.querySelectorAll(`[id="${CSS.escape(id)}"]`).length : 0;
  }

  const labelsOf = (el) => once('labels', el, findLabels);

  function findLabels(el) {
    let list;
    try {
      list = el.labels ? Array.from(el.labels) : [];
    } catch (err) {
      list = [];
    }
    // Two boxes sharing an id (Dayforce's "Import Resume" box and its "Resume Upload" box below): a <label for> names
    // the one it sits beside, not whichever comes first in the page.
    const rootNode = el.id && el.getRootNode && el.getRootNode();
    if (rootNode && idCountIn(rootNode, el.id) >= 2) {
      const named = labelsForId(rootNode, el.id);
      list = [...new Set([...list, ...named])].filter((l) => containsAcross(l, el) || beside(l, el));
    } else if (!list.length && el.id && rootNode) {
      // Non-labelable elements (div[role="combobox"], custom elements) can still be targeted by <label for="id">.
      const named = labelsForId(rootNode, el.id);
      if (named.length) list = named;
    }
    if (!list.length && el.closest) {
      const wrap = el.closest('label');
      if (wrap && (!wrap.getAttribute('for') || (el.id && wrap.getAttribute('for') === el.id))) {
        const first = wrap.querySelector('input:not([type="hidden"]), select, textarea');
        if (!first || first === el) list = [wrap];
      }
    }
    // Web component wrapper (<label for="wc"> + <my-input id="wc">#shadow<input>): inherit host's <label for>.
    if (!list.length && el.getRootNode) {
      const r = el.getRootNode();
      if (r && r.host && countedIn(r).length <= 1) return labelsOf(r.host);
    }
    // A label inside a label says it once (Workable's "I consent to the collection…" was read twice over).
    return list.length > 1 ? list.filter((l) => !list.some((x) => x !== l && l.contains(x))) : list;
  }

  /** Does `a` sit beside `b`: within a few levels of a container that holds both? */
  function beside(a, b) {
    for (let x = parentOf(a), i = 0; x && i < 5; x = parentOf(x), i++) if (containsAcross(x, b)) return true;
    return false;
  }

  /* --------------------------------------------------------------- text */

  // A screen-reader-only "Required" after a label ("University:*Required" on Teamtailor) is not part of the question.
  const SR_ONLY = /\b(sr-only|visually-hidden|visuallyhidden|screen-reader-text|a11y-hidden)\b/;
  const isRequiredMarker = (n) =>
    SR_ONLY.test(n.getAttribute('class') || '') &&
    !n.firstElementChild &&
    /^\(?\s*(required|optional)\s*\)?[.:]?$/i.test(n.textContent.trim());

  /**
   * Written into the page but kept back by its style sheet until it applies: Lever's "No location found. Try entering a
   * different location" in the label of its location box, Breezy's "A response is required" beside each of its own.
   */
  function heldBack(n) {
    if (!scanCache) return false;
    const style = getStyle(n);
    return !!style && style.display === 'none';
  }

  /** The id a screen reader is given in a label for the field's own (Mercedes AMG HPP's "Email (required) 453f2c0e"). */
  const machineId = (n) => {
    if (n.firstElementChild || n.localName === 'input') return false;
    const t = n.textContent.trim();
    return (
      /^[0-9a-f]{8}$/.test(t) && ((/\d/.test(t) && /[a-f]/.test(t)) || /\bunique\b/.test(n.getAttribute('class') || ''))
    );
  };

  /** An icon drawn by its font from its name: Husco's "check_box_outline_blank" beside its "I agree". */
  const isIcon = (n) => n.matches('.material-icons, [class*="material-symbols"]');

  /** An element whose text is no part of a label: a control, a script, something hidden, a required mark. */
  const unread = (n, skip) =>
    SKIP_TEXT_TAGS.has(n.localName) ||
    isIcon(n) ||
    // What is written in an editor is an answer, not part of anyone's label.
    isEditor(n) ||
    n.hidden ||
    n.getAttribute('aria-hidden') === 'true' ||
    (n.style && n.style.display === 'none') ||
    isRequiredMarker(n) ||
    machineId(n) ||
    heldBack(n) ||
    !!(skip && skip(n));

  function textOf(node, skip) {
    if (!node) return '';
    if (node.nodeType === 3) return (node.nodeValue || '').replace(/\s+/g, ' ').trim();
    if (!skip && scanCache && node.nodeType === 1 && scanCache.text.has(node)) return scanCache.text.get(node);
    let out = '';
    const walk = (n) => {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) out += (c.nodeValue || '') + ' ';
        else if (c.nodeType === 1 && !unread(c, skip)) walk(c);
      }
    };
    walk(node);
    const result = out.replace(/\s+/g, ' ').trim();
    if (!skip && scanCache && node.nodeType === 1) scanCache.text.set(node, result);
    return result;
  }

  // What starts a line of its own in a rich-text label.
  const LINE_BREAKS = new Set('p div li ul ol br h1 h2 h3 h4 h5 h6 tr blockquote section article dt dd'.split(' '));

  /**
   * A label's text line by line, as a person reads it: a new line at each paragraph, list item and <br> (Workday's
   * rich-text legends: "Your University", "Please note: You may be asked to prove…", "Country of Study"), each
   * without its required mark.
   */
  function linesOf(node) {
    const lines = [''];
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) lines[lines.length - 1] += c.nodeValue;
        else if (c.nodeType === 1 && !unread(c)) {
          const breaks = LINE_BREAKS.has(c.localName);
          if (breaks) lines.push('');
          walk(c);
          if (breaks) lines.push('');
        }
      }
    };
    walk(node);
    return lines.map((t) => cleanLabel(t, 2000)).filter(Boolean);
  }

  /** Not display: none nor visibility: hidden (whatever its size). */
  function shown(node) {
    const style = getStyle(node);
    return !style || (style.display !== 'none' && style.visibility !== 'hidden');
  }

  /**
   * Is a box about to be seen: laid out in the page, at its full size, and kept out of sight with "visibility: hidden"
   * (Phenom has the whole form so until its settings are in)? Not what waits in a dialog, a menu or a panel laid over
   * the page for a press.
   */
  function veiled(el) {
    const style = getStyle(el);
    const rect = getRect(el);
    if (!style || style.visibility !== 'hidden' || !rect || rect.width < 1 || rect.height < 1) return false;
    if (closestAcross(el, 'dialog, [role="dialog"], [role="alertdialog"], [role="menu"], nav, [aria-hidden="true"]'))
      return false;
    for (let n = parentOf(el); n && n.nodeType === 1; n = parentOf(n))
      if (/^(fixed|absolute)$/.test(getStyle(n)?.position)) return false;
    return true;
  }

  /**
   * The text a person sees: not what CSS hides ("Select an option" once a dropdown shows its choice) or keeps for
   * screen readers only (a 1px clipped "Select an option").
   */
  function visibleText(node) {
    if (!node) return '';
    if (scanCache && node.nodeType === 1 && scanCache.visibleText.has(node)) return scanCache.visibleText.get(node);
    const out = textOf(node, (n) => {
      const style = getStyle(n);
      if (!style) return false;
      if (style.display === 'none' || style.visibility === 'hidden') return true;
      const rect = getRect(n);
      return !!rect && rect.width <= 1 && rect.height <= 1 && style.overflow === 'hidden';
    });
    if (scanCache && node.nodeType === 1) scanCache.visibleText.set(node, out);
    return out;
  }

  function byId(el, id) {
    if (!el || !id) return null;
    // An id the page repeats (Workable's "start_date_label" in its education and its experience editor, "summary_label"
    // in the experience editor and over the profile's own "Summary"): the one inside the box's own <label> first.
    const own = el.closest && el.closest('label');
    const mine = own && Array.prototype.find.call(own.querySelectorAll('[id]'), (n) => n.id === id);
    if (mine) return mine;
    for (let r = el.getRootNode && el.getRootNode(); r; r = r.host && r.host.getRootNode && r.host.getRootNode()) {
      const hit = r.getElementById && r.getElementById(id);
      if (hit) return hit;
    }
    return (el.ownerDocument && el.ownerDocument.getElementById && el.ownerDocument.getElementById(id)) || null;
  }

  /**
   * A status message a box points to, not its name: Phenom's date boxes are "labelled" by an aria-live region that
   * says "Date picker closed. No date currently selected." (or nothing yet), beside a `<label for>` saying "From".
   */
  const isStatus = (ref) =>
    ref.hasAttribute('aria-live') || /^(status|alert|log)$/.test(ref.getAttribute('role') || '') || isReadout(ref);

  /**
   * A widget reading out its own value: Workday's date box is a role="group" labelled only by the aria-hidden
   * "hiddenDateValueId-…" beside it, which says "current value is YYYY". That is the value, never the question.
   */
  const isReadout = (ref) =>
    /^hiddenDateValueId\b/.test(ref.id || '') || /^\s*current value is\b/i.test(ref.textContent || '');

  /** A group named by nothing but its own readout (Workday's date box): it asks nothing, the fieldset around it does. */
  function namedByReadout(group) {
    if (group.getAttribute('aria-label')) return false;
    const refs = (group.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
    return (
      refs.length > 0 &&
      refs.every((id) => {
        const ref = byId(group, id);
        return !ref || isReadout(ref);
      })
    );
  }

  /**
   * The words a style sheet writes before or after an element: the star of Bootstrap's `.required label::after`, a table
   * cell's heading on a phone (`td::before { content: attr(data-label) }`). An icon font's letters and a picture are none.
   */
  function drawn(el, where) {
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    const style = win && win.getComputedStyle ? win.getComputedStyle(el, where) : null;
    const content = (style && style.content) || '';
    if (!/["(]/.test(content) || style.display === 'none') return '';
    const parts = content.match(/"(?:[^"\\]|\\.)*"|attr\([\w-]+\)/g) || [];
    const text = parts.map((p) =>
      p[0] === '"' ? p.slice(1, -1).replace(/\\(.)/g, '$1') : el.getAttribute(p.slice(5, -1)) || '',
    );
    return text
      .join('')
      .replace(/\p{Co}/gu, '')
      .trim();
  }

  /** …before it, when they are words. */
  function drawnWords(el) {
    const text = drawn(el, '::before');
    return /\p{L}{2}/u.test(text) ? text : '';
  }

  /** What a style sheet writes at the top of the cell or row that holds this control and no other. */
  function drawnOver(el) {
    for (let a = parentOf(el), i = 0; a && i < 3 && countedIn(a).length < 2; a = parentOf(a), i++) {
      const text = drawnWords(a);
      if (text) return cleanLabel(text);
    }
    return '';
  }

  // A label read whole, however long: what it asks may come after four sentences of notice (CoreTech's "This role requires
  // a UK security clearance… Are you a British Citizen?"). What is shown and sent is cut later (matcher.questionText).
  const WHOLE = 900;
  const wholeLabel = (t) => cleanLabel(t, WHOLE);
  const CHOICES = new Set(['checkbox', 'checkboxes', 'radio', 'select', 'combo', 'combobox']);

  // Markup written out as words: Fillout names an upload by "<p>Please upload your CV / resume…</p><p><br></p>…"
  // (Volcore). Not a question on HTML: "What does <div> do?"
  const WRITTEN_OUT = /^\s*<(p|div|span|h[1-6]|ul|ol|strong|b|em)\b[^<>]*>[\s\S]*<\/\1>/i;
  const unwritten = (t) =>
    WRITTEN_OUT.test(t)
      ? t
          .replace(/<\/?(b|strong|i|em|u|span|a)\b[^<>]*>/gi, '')
          .replace(/<\/?[a-z][^<>]*>|&nbsp;/gi, ' ')
          .replace(/&amp;/gi, '&')
      : t;

  // What a second label says that is no name: "(optional)", "This field is required." (jQuery's), "Max 100 characters".
  const NO_LABEL = /^((this (field|question) is )?(required|optional)|(max(imum)?|min(imum)?|up to) \d+( \w+){0,2})$/;

  /**
   * The <label>s that name a control, of all tied to it. Not one round a question's round buttons, when it has one of its
   * own: Paylocity's "Please Specify" and the choices over it are both `for` that box, and every source on the list was in
   * its question (Advantage Capital). One round a box beside it is still its name ("Phone number", its code in it). Nor the
   * one round an upload's tile, when what is over the tile says what it is for: Squarepoint's "Cover Letter", then "Choose
   * a file… PDF, DOC or DOCX, up to 10MB in total".
   */
  function namingLabels(el) {
    const all = labelsOf(el).filter((l) => !machineLabel(l, el));
    if (all.length < 2) return all;
    if (el.type !== 'file') {
      const own = all.filter(
        (l) => l.contains(el) || l.querySelectorAll('input[type="radio"], [role="radio"]').length < 2,
      );
      const says = (l) => !!textOf(l) && !NO_LABEL.test(normalize(textOf(l)));
      return own.some(says) ? own : all;
    }
    const over = all.filter((l) => !l.contains(el) && textOf(l) && !isUploadBoilerplate(textOf(l)));
    const says = documentsIn(over.map((l) => textOf(l)).join(' '));
    const adds = (l) =>
      !over.includes(l) &&
      !tileSays(textOf(l)) &&
      !(says.length && documentsIn(textOf(l)).every((d) => says.includes(d)));
    return over.length && !all.some(adds) ? over : all;
  }

  /** `outside`: only what lies outside the control: select2's combobox is "labelled" by its own selection ("Italy"). */
  function explicitLabel(el, outside) {
    const parts = [];
    const notes = [];
    for (const id of (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)) {
      const ref = byId(el, id);
      if (!ref || ref === el || (outside && containsAcross(el, ref)) || isStatus(ref)) continue;
      // A note hidden from view that the label points at too (Microsoft Forms' "Single line text." after each
      // question) only counts when nothing else names the field.
      // SurveyMonkey names the box of an "Other (please specify)" by its radio button: by what that one is called.
      const button = ref.localName === 'input' && /^(radio|checkbox)$/.test(ref.type) && el.type !== ref.type;
      const said = button ? explicitLabel(ref) : textOf(ref);
      (ref.getAttribute('aria-hidden') === 'true' ? notes : parts).push(said);
    }
    if (!parts.some(Boolean)) parts.push(...notes);
    const fromAria = wholeLabel(unwritten(parts.filter(Boolean).join(' ')));
    // Weak aria-labelledby ("Select One", "Select") must not shadow a real <label for>.
    if (!fromAria || isGenericAria(fromAria)) {
      const fromLabels = namingLabels(el).map((l) => labelText(l, el));
      const joined = wholeLabel(unwritten(fromLabels.filter(Boolean).join(' ')));
      if (joined && (!fromAria || !isGenericAria(joined))) return joined;
    }
    if (fromAria) return fromAria;
    // Single control inside an open shadow root: inherit host's aria-labelledby if present.
    const r = el.getRootNode && el.getRootNode();
    if (r && r.host && countedIn(r).length <= 1) return explicitLabel(r.host, outside);
    return '';
  }

  /**
   * What a label says of its box. An upload's label that wraps its whole tile: only the document it names first (Lever's
   * "Resume/CV ✱", then "ATTACH RESUME/CV", the file's name and “Couldn't auto-read resume.”). One round a whole dropdown
   * says more than its question: Paylocity's "Country United Kingdom" once it holds that.
   */
  function labelText(l, el) {
    const first = el.type === 'file' && l.contains(el) ? l.firstElementChild : null;
    const said = first && !first.contains(el) && l.children.length > 1 ? textOf(first) : '';
    if (said && documentsIn(said).length) return said;
    const round = l.contains(el) && !/^(checkbox|radio|select-one|select-multiple)$/.test(el.type);
    return (round && textOf(l, heldBy(el))) || textOf(l) || drawnWords(l);
  }

  /**
   * A hidden <label for> that only repeats the field's name (Jane Street's chosen selects: "education_level" over
   * "What degree are you currently pursuing?"): kept for the page's validation messages, not a question.
   */
  function machineLabel(l, el) {
    const hidden = l.hidden || (l.style && l.style.display === 'none');
    const text = normalize(l.textContent);
    return hidden && !!text && [el.name, el.id].some((n) => n && normalize(n) === text);
  }

  /**
   * The question over boxes labelled just "Month" and "Year" side by side ("Approximately when do you expect to
   * begin full time employment?" over two chosen selects): the text before the group they make.
   */
  function datePartsQuestion(el) {
    const body = bodyOf(el);
    // (Jane Street's dropdowns hold a search box and a "please specify" box each: one field all the same.)
    const count = (node) => new Set(countedIn(node).map((c) => (insideValueList(c) || { root: c }).root)).size;
    let group = parentOf(el);
    for (let i = 0; group && i < 6 && count(group) < 2; i++) group = parentOf(group);
    const own = group ? count(group) : 0;
    if (!group || group === body || own > 3) return '';
    // HubSpot names the group: "Expected Graduation Date (Select)" over "If exact date is unknown, please select 1st…".
    const named = group.getAttribute('role') === 'group' ? explicitLabel(group) : '';
    if (named) return named;
    for (let node = group, i = 0; node && i < 3; node = parentOf(node), i++) {
      const t = previousText(node);
      if (t) return t;
      const p = parentOf(node);
      if (!p || count(p) > own) break;
    }
    return '';
  }

  // The only choice under a question of its own: what is agreed to is over it (Belvedere's "Your application will be
  // reviewed for one position at a time…", "I Understand"). Its name for you (`desc.asks`) and what decides whose it is
  // to agree to (decide.agreedTo: Aprio's "…I confirm that I will not be enrolled in academic courses during the
  // internship period", "Acknowledgement"), never what it is taken for.
  const AN_ACK =
    '(acknowledg(ed?|e?ments?)|understood|understand|agree(d|ment)?|accept(ed|ance)?|confirm(ed|ation)?|consent)';
  const BARE_ACK = new RegExp(
    `^(yes )?(i )?(have read (this )?and )?${AN_ACK}( (and |or )?${AN_ACK})?( (to |with )?(this|(the )?(above|following))( statements?)?)?$`,
  );

  // Beside a box and no words of the page's: Broadfield's form opens with its own <style>.
  const NEVER_READ = /^(style|script|noscript|template)$/;

  function nextText(el) {
    let sib = el.nextSibling;
    for (let i = 0; sib && i < 3; i++, sib = sib.nextSibling) {
      if (sib.nodeType === 3 && sib.nodeValue.trim()) return cleanLabel(sib.nodeValue);
      if (sib.nodeType === 1 && !NEVER_READ.test(sib.localName) && !isIcon(sib)) {
        if (sib.matches(CONTROL_SELECTOR)) return '';
        const t = textOf(sib);
        if (t) return cleanLabel(t);
      }
    }
    return '';
  }

  function previousText(node, max = 200) {
    let sib = node.previousSibling;
    for (let i = 0; sib && i < 4; i++, sib = sib.previousSibling) {
      if (sib.nodeType === 3) {
        const t = sib.nodeValue.trim();
        if (t) return cleanLabel(t, max);
      } else if (sib.nodeType === 1 && !NEVER_READ.test(sib.localName)) {
        if (sib.matches(CONTROL_SELECTOR) || sib.querySelector(CONTROL_SELECTOR)) return '';
        const t = textOf(sib);
        if (t) return cleanLabel(t, max);
      }
    }
    return '';
  }

  // How a label marks its field required: a "*" or Lever's "✱" at either end, "(required)" (Personio's "* (required)"),
  // a closing "Required" (Teamtailor's screen-reader text), a star before the file it takes ("Cover letter * (PDF)").
  const REQUIRED_TEXT = /^\s*[*✱]|[*✱]\s*(\([^()]{1,20}\)\s*)?$|\s[*✱](\s|$)|\(\s*required\s*\)|\brequired\.?\s*$/i;
  const STAR = /^\(?[*✱]\)?$/;
  // What a star means, not a star: "* Required fields", "Fields marked with * are required", "* indicates a required field".
  const ON_STARS =
    /[*✱]\W*(indicates?|denotes?)\b|^\W*(required|mandatory) (fields?|questions?)\b|\b(fields?|questions?)\b.{0,60}[*✱].{0,60}\b(are|is) (required|mandatory)\b/i;
  const REQUIRED_MARK =
    '.required, [class*="required" i], [aria-label^="required" i], [data-automation-id="requiredStar"], [data-asterisk]';

  /** A label that says it itself, the star drawn by the style sheet: Pinpoint's "external-form__label--required". */
  const REQUIRED_LABEL = 'label.required, label[class*="--required" i]';

  /** A star of its own beside what asks: after Tally's <h3>, before the <span> that holds Workable's question. */
  function starBeside(label) {
    const star = (n) =>
      !!n && (STAR.test(n.textContent.trim()) || (n.matches(REQUIRED_MARK) && /^\s*[*✱]/.test(n.textContent)));
    for (let n = label, i = 0; n && i < 3; n = n.parentElement, i++) {
      if (star(n.previousElementSibling) || star(n.nextElementSibling)) return true;
      if (n.parentElement && n.parentElement.children.length > 1) return false;
    }
    return false;
  }

  /**
   * Is a field required: the attribute or aria-required (on it or around it), or a mark on its label, its group's
   * legend or what labels it (Microsoft Forms' "Required to answer" star)? `written`: only what the page itself says, not
   * a star its style sheet draws (a style to work out for every label, too slow for a whole scan).
   */
  function isRequired(field, written = false) {
    const el = field.el;
    const members = field.members || [el];
    const box = isEditor(el) ? editorSource(el) || (el.localName === 'body' && frameAround(el)) : null;
    if (box && isRequired({ el: box, kind: field.kind }, written)) return true;
    // (What is written on the hidden control a drawn one stands for counts: Lever's select2, whose <select> is
    // `required`, and the round buttons inside Workable's role="radio" boxes.)
    const says = (m) => m.required || m.getAttribute('aria-required') === 'true';
    if (members.some((m) => says(m) || (isAriaChoice(m) && [...m.querySelectorAll('input')].some(says)))) return true;
    // BambooHR's too: the button has no star of its own, and the <label for> with one points at the <select> behind it.
    const hidden = field.kind === 'combo' || field.kind === 'combobox' ? standsFor(el) || menuSelectOf(el) : null;
    if (hidden && says(hidden)) return true;
    if (closestAcross(el, '[aria-required="true"], .input-validation.required')) return true;
    const caption = widgetLabel(el);
    if (caption && REQUIRED_TEXT.test(caption.textContent)) return true;
    const group = closestAcross(el, 'fieldset, [role="radiogroup"], [role="group"], [role="list"]');
    // A radio's or checkbox's own label is an option ("A*"), not its question.
    const choice = field.kind === 'radio' || field.kind === 'checkboxes';
    const labels = choice ? [] : [...labelsOf(el), ...(hidden ? labelsOf(hidden) : [])];
    // (Nor is what it alone is labelled by: Fillout's "Yes", of Volcore's five starred questions.)
    const options = choice ? memberLabelSet(members) : new Set();
    // Words over several uploads that name another one: Squarepoint's "Cover Letter" in its "Resume / CV *".
    const its = field.kind === 'file' ? documentsIn(labels.map((l) => textOf(l)).join(' ')) : [];
    const anothers = (l) => {
      const named = its.length ? documentsIn(textOf(l)) : [];
      return named.length > 0 && !named.some((d) => its.includes(d));
    };
    for (const owner of [el, group].filter(Boolean)) {
      for (const id of (owner.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)) {
        const l = byId(owner, id);
        if (l && !options.has(l) && !anothers(l)) labels.push(l);
      }
    }
    const legend = group && group.localName === 'fieldset' && group.querySelector(':scope > legend');
    if (legend && !anothers(legend)) labels.push(legend);
    const set = new Set(members);
    const alone = group && foreignControls(group, set) === 0;
    // What names the box itself, and not only the section it is in: Pinpoint's sections are each a fieldset with a legend.
    const named = () => labels.some((l) => l !== legend && l.textContent.trim());
    // (A legend over this box alone asks for it: no label further out has a say.)
    const near = (a) => !(alone && legend) || group.contains(a);
    // Ashby's lists and choices: a <fieldset> or box of their own, asked by a plain <label> tied to no box of it (its
    // `for` names an id that isn't there).
    const asks = (c) =>
      c.localName === 'label' && !c.control && !members.some((m) => c.contains(m)) && !labels.includes(c);
    if (alone && group.localName === 'fieldset' && !legend) labels.push(...[...group.children].filter(asks));
    else if (field.kind === 'combobox' && !named()) {
      // (Five boxes deep in react-select: Pinpoint's "Country *", its own <select> for small screens beside it, out of
      // sight.)
      const own = new Set(set);
      for (let a = el.parentElement, i = 0; a && i < 6 && near(a); a = a.parentElement, i++) {
        for (const c of a.children) if (c.localName === 'select' && !isVisible(c)) own.add(c);
        if (foreignControls(a, own)) break;
        labels.push(...[...a.children].filter(asks));
      }
    }
    const tied = named();
    // A group asked by a label or heading in the box around it, not a legend of its own (Pinpoint's <label
    // class="external-form__label"><span class="external-form__label--required">Have you been dismissed…</span>), in a
    // fieldset that is the whole section ("3. Questions"). Only what is shown: Breezy's hidden "A response is
    // required" is the message it shows once the form is sent, not a mark. An upload too (Husco's "Please upload your CV *"
    // over a button and its file box; Fillout's, five boxes out).
    // And Ashby's Yes and No in a role="group" that nothing names.
    if ((choice || field.kind === 'file') && !(alone && labels.length)) {
      const start = members.length > 1 ? commonAncestor(members) : el.parentElement;
      const own = members.flatMap(labelsOf);
      let said = 0;
      // (That far out only where nothing else was said nearer: a star over the question may be the section's.)
      for (let a = start, i = 0; a && i < (said ? 4 : 5) && foreignControls(a, set) === 0; a = a.parentElement, i++)
        for (const c of a.children) {
          if (!/^(label|legend|h[1-6]|p|span|div)$/.test(c.localName) || members.some((m) => c.contains(m))) continue;
          if (own.includes(c) || c.querySelector(CONTROL_SELECTOR) || !isVisible(c)) continue;
          if (!c.textContent.trim() || ON_STARS.test(c.textContent)) continue;
          labels.push(c);
          if (!own.some((l) => c.contains(l))) said++;
        }
    }
    // What asks for it in a <label> tied to nothing, a column or a few boxes away: Moorepay's "Address 2 *" beside its
    // box, Access Capital's "Resume / CV * (PDF)" over an upload whose own label holds only the file box.
    if (!choice && !tied)
      for (
        let a = el.parentElement, i = 0;
        a && i < 6 && near(a) && !foreignControls(a, set);
        a = a.parentElement, i++
      ) {
        const own = [...a.children].filter((c) => asks(c) && isVisible(c));
        if (!own.length) continue;
        labels.push(...own);
        break;
      }
    return labels.some(
      (l) =>
        REQUIRED_TEXT.test(l.textContent || '') ||
        /^required$/i.test(l.getAttribute('title') || '') ||
        !!l.querySelector(REQUIRED_MARK) ||
        l.matches(REQUIRED_LABEL) ||
        starBeside(l) ||
        (!written &&
          (STAR.test(drawn(l, '::before')) ||
            [l, ...Array.from(l.children).slice(0, 3)].some((n) => STAR.test(drawn(n, '::after'))))),
    );
  }

  const hasRealAriaChoice = (parent) =>
    !!parent && Array.from(parent.querySelectorAll(ARIA_CHOICE)).some((a) => !isAriaIconShim(a));

  /** Hidden helper inputs (react-select's required shim, Workday's backing input, Jobvite icon shims) aren't fields. */
  function isShim(c) {
    // The hidden <select> behind a dropdown widget is the widget's, not a field beside it.
    if (c.localName === 'select') return isStandIn(c);
    if (c.localName !== 'input') return isAriaIconShim(c);
    if (c.getAttribute('aria-hidden') === 'true') return true;
    if ((c.type === 'checkbox' || c.type === 'radio') && !shown(c) && !visibleChoice(c)) return true;
    if (isCompanionInput(c)) return true;
    const ti = c.getAttribute('tabindex');
    const negTab = ti != null ? parseInt(ti, 10) < 0 : c.tabIndex < 0;
    return negTab && hasRealAriaChoice(c.parentElement);
  }

  function foreignControls(container, members) {
    let n = 0;
    const list = countedIn(container);
    const memberArr = [...members];
    for (const c of list) {
      if (members.has(c)) continue;
      if (memberArr.some((m) => containsAcross(m, c) || containsAcross(c, m))) continue;
      n++;
    }
    return n;
  }

  /**
   * The choice a single-choice box shows as bare text beside its search input: { box, text }, or null. In the box that
   * names it in its title (Ant Design: `<div title="Italy">Italy<input role="combobox"></div>`), or one of its own just
   * before the input's (react-select's "single-value": Pinpoint's "Country" asked “United Kingdom” once it held that)
   * or just after it (Ant Design v5).
   */
  function shownValue(el) {
    const box = el.parentElement;
    if (!box || box.localName === 'label') return null;
    const own = box.previousElementSibling;
    if (own && own.matches('[class*="single-value" i], [class*="singleValue" i]'))
      return { box: own, text: textOf(own) };
    // Ant Design v5 keeps it in a span after the search box's own, with no title when the site draws it its own way
    // (Dayforce's "🇬🇧 +44" for "🇬🇧 +44 United Kingdom").
    const next = box.nextElementSibling;
    if (next && next.matches('[class*="selection-item" i]')) return { box: next, text: textOf(next) };
    const text = Array.from(box.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => n.nodeValue)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    return text && box.getAttribute('title') === text ? { box, text } : null;
  }

  // What a box shows of what it holds, a chip to each: Paylocity's Skills ("Python", "Excel": CCK Strategies), react-select
  // and Ant Design with several chosen, Workday's.
  const HELD_CHIP =
    '.react-tagsinput-tag, [class*="tagsinput-tag" i], [class*="tag-chip" i], [class*="chip-item" i], [class*="MuiChip-root"], [class*="multi-value" i], [class*="multiValue"], .ant-select-selection-item, [data-automation-id="selectedItem"]';

  // The file an upload took, as a line of its own: "Ada Lovelace - Cover Letter.pdf", "portfolio.pdf (120 KB)", its size.
  const FILE_SIZE = '[([]?\\s*\\d+(?:[.,]\\d+)?\\s?(?:bytes|[kmg]i?b)\\s*[)\\]]?';
  const A_FILE = new RegExp(
    `^(?:\\S(?:.{0,150}\\S)?\\.(?:pdf|docx?|rtf|odt|txt|pages|png|jpe?g|pptx?|xlsx?|zip)(?:\\s*${FILE_SIZE})?|${FILE_SIZE})$`,
    'i',
  );
  // …and what a tile says of it, on a line of its own: "Ready" (Arctic Lake).
  const TOOK_IT =
    /^(ready|done|success|attached|complete|(successfully )?uploaded|upload (complete|successful|finished)|uploaded successfully|hochgeladen|téléchargé|téléversé)[.!]?$/i;
  // …never what a page says to call one: "Please name it Lastname_Firstname_CV.pdf".
  const TO_CALL_IT =
    /https?:|\b(please|must|should|format|example|such as|(first|last|full|your) ?name|(named?|called|titled|labell?ed|saved?) (as|it|in|the|your|like))\b|\be\.g\b/i;

  /**
   * What stands in the words around a control and is its answer, not its question: a dropdown's choice, chips, the file an
   * upload took and what it says of it. A question read after the fill is the one read before it.
   */
  function heldBy(el) {
    const shown = shownValue(el);
    const aFile = (n) => {
      if (Array.from(n.children).some((c) => textOf(c))) return false;
      const t = textOf(n);
      return (A_FILE.test(t) && !TO_CALL_IT.test(t)) || TOOK_IT.test(t);
    };
    return (n) =>
      (!!shown && n === shown.box) || (n.matches(HELD_CHIP) && !n.contains(el)) || (el.type === 'file' && aFile(n));
  }

  /** Column and/or row <th> headers for a control sitting inside a table cell (matrix grids, tabular HR forms). */
  function tableHeaders(el) {
    const td = closestAcross(el, 'td, th');
    const tr = td && td.parentElement && td.parentElement.localName === 'tr' ? td.parentElement : null;
    const table = tr && tr.closest && tr.closest('table');
    if (!td || !tr || !table) return { col: '', row: '' };
    const cellsOf = (r) =>
      Array.from(r.cells || r.children || []).filter((c) => c.localName === 'td' || c.localName === 'th');
    const rowCells = cellsOf(tr);
    let colIdx = 0;
    for (const cell of rowCells) {
      if (cell === td) break;
      colIdx += Number(cell.colSpan || cell.getAttribute('colspan')) || 1;
    }
    let col = '';
    const theadRows = table.querySelectorAll('thead tr');
    const firstRow = table.querySelector('tr');
    const headRow = (theadRows.length && theadRows[theadRows.length - 1]) || (firstRow !== tr ? firstRow : null);
    if (headRow) {
      let at = 0;
      const inThead = !!theadRows.length;
      for (const cell of cellsOf(headRow)) {
        const span = Number(cell.colSpan || cell.getAttribute('colspan')) || 1;
        if (at <= colIdx && colIdx < at + span) {
          if (cell.localName === 'th' || inThead) col = cleanLabel(textOf(cell), 160);
          break;
        }
        at += span;
      }
    }
    let row = '';
    const first = rowCells[0];
    if (
      first &&
      first !== td &&
      (first.localName === 'th' || (!first.querySelector(CONTROL_SELECTOR) && colIdx > 0)) &&
      !first.querySelector(CONTROL_SELECTOR)
    ) {
      row = cleanLabel(textOf(first), 200);
    }
    return { col, row };
  }

  // Shortcut key badges rendered beside radio options (Tally's "A", "B", "C" / "1 2 3 4"): never a question.
  const isKeyBadges = (t) => {
    const s = String(t || '').trim();
    if (!s) return false;
    const parts = s.split(/\s+/);
    return parts.length >= 2 && parts.length <= 20 && parts.every((p) => /^[a-z0-9][.)]?$/i.test(p));
  };

  /**
   * What names each option of a group: its <label>, and what it alone is labelled by (Pinpoint's radios point at a hidden
   * "Are you a care leaver? yes" each, beside the question).
   */
  function memberLabelSet(members) {
    const out = new Set();
    const named = new Map();
    const several = [...members].length > 1;
    for (const m of members) {
      for (const l of labelsOf(m)) out.add(l);
      const ids = several ? (m.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean) : [];
      for (const ref of ids.map((id) => byId(m, id)).filter(Boolean)) named.set(ref, (named.get(ref) || 0) + 1);
    }
    for (const [ref, times] of named) if (times === 1) out.add(ref);
    return out;
  }

  /**
   * `skip` for the text of `box` around `node`, and what stands before the last of several headings over it besides:
   * Breezy's "Experience Summary" box under "Experience", "Work History" and "Education", none of which holds a field yet.
   */
  function pastHeadings(box, node, skip) {
    const before = Array.from(box.querySelectorAll(HEADING)).filter(
      (h) => h.compareDocumentPosition(node) & 4 && !h.contains(node) && !skip(h) && textOf(h),
    );
    const last = before.length > 1 ? before[before.length - 1] : null;
    return last ? (n) => skip(n) || (!n.contains(last) && !!(n.compareDocumentPosition(last) & 4)) : skip;
  }

  // The money a box is in, written beside it: Breezy's "US Dollar ($)" between "Desired Salary" and its box.
  const CURRENCY = /^[\p{L} ]*\(?\p{Sc}\)?$/u;

  // Paylocity marks the row, not its note: <div class="form-group form-error">… <div class="type-footnote show">Invalid
  // phone number format</div>.
  const ERROR_ROW = /(^|\s)([\w-]+-)?(error|invalid)(\s|$)/i;
  const COMPLAINS =
    /\b(must|invalid|not (a )?valid|required|please|incorrect|only|at least|no more than|too (short|long))\b/i;
  /**
   * Is this what a row in error says is wrong with the box before it ("GPA [2:1] Must be a numeric value")? No part of its
   * name: a question read after the fill is the one read before it.
   */
  const complains = (n, box) =>
    !n.children.length &&
    n.localName !== 'label' &&
    !!n.parentElement &&
    ERROR_ROW.test(marksOf(n.parentElement)) &&
    !!(box.compareDocumentPosition(n) & 4) &&
    COMPLAINS.test(n.textContent);

  /**
   * Label for a control without a proper <label>: walk up to the largest
   * ancestor that contains no other control and use its text, else the text
   * just before it. Labels belonging to `members` (radio options) are ignored. `max`: how much of it.
   */
  function contextLabel(start, members, skipNode, max = 200) {
    // What a dropdown shows as its choice ("Italy") is its value, not its label.
    const shown = members.size === 1 ? shownValue(start) : null;
    const held = members.size === 1 ? heldBy(start) : null;
    const memberLabels = memberLabelSet(members);
    const skip = (n) =>
      n === skipNode ||
      members.has(n) ||
      memberLabels.has(n) ||
      (n.localName === 'label' && n.control && members.has(n.control)) ||
      // TikTok's "Forgot password?" under the password box is a way out of it, not its name.
      (n.localName === 'a' && /^\s*forg[eo]t\b/i.test(n.textContent)) ||
      complains(n, start) ||
      (held && held(n));
    const body = bodyOf(start);
    let node = start;
    let boilerplate = '';
    for (let depth = 0; depth < 6; depth++) {
      const parent = parentOf(node);
      if (!parent || parent === body) break;
      if (foreignControls(parent, members) > 0) {
        const prev = previousText(node, max);
        if (prev && !isKeyBadges(prev) && !CURRENCY.test(prev)) return prev;
        if (members.size === 1) {
          const th = tableHeaders(start);
          if (th.col) return th.col;
          if (th.row) return th.row;
        }
        return boilerplate;
      }
      const t = shown && parent === shown.box ? '' : textOf(parent, pastHeadings(parent, node, skip));
      // "Optional" alone under a box (Oppenheimer's "Mobile Phone") is no name either.
      if (t && !placeholderish(t) && !isKeyBadges(t) && !TEXT_PROMPT.test(normalize(t))) {
        if (!isUploadBoilerplate(t)) return cleanLabel(t, max);
        boilerplate = boilerplate || cleanLabel(t, 200);
      }
      node = parent;
    }
    const prev = previousText(node, max);
    if (prev && !isKeyBadges(prev)) return prev;
    if (members.size === 1) {
      const th = tableHeaders(start);
      if (th.col) return th.col;
      if (th.row) return th.row;
    }
    return boilerplate;
  }

  function commonAncestor(nodes) {
    let a = parentOf(nodes[0]);
    while (a && !nodes.every((n) => containsAcross(a, n))) a = parentOf(a);
    return a;
  }

  /** True when `own` contains nothing beyond the group's option texts or single-character key badges (Tally, Rippling). */
  function onlyOptionNoise(own, members) {
    if (!own) return true;
    if (isKeyBadges(own)) return true;
    const normOwn = normalize(own);
    if (!normOwn) return true;
    const optTexts = members.map((m) => normalize(optionLabel(m))).filter(Boolean);
    if (normOwn === normalize(optTexts.join(' '))) return true;
    let rem = ` ${normOwn} `;
    for (const opt of optTexts.slice().sort((a, b) => b.length - a.length)) {
      if (opt) rem = rem.replace(` ${opt} `, ' ');
    }
    rem = rem.trim();
    return !rem || isKeyBadges(rem);
  }

  /** aria-labelledby="question yes" and "question no": read the common label once, the others as options. */
  function sharedQuestion(members) {
    if (members.length < 2 || !/\S\s+\S/.test(members[0].getAttribute('aria-labelledby'))) return null;
    const refs = members.map((m) =>
      (m.getAttribute('aria-labelledby') || '')
        .split(/\s+/)
        .map((id) => byId(m, id))
        .filter((n) => n && n !== m && !isStatus(n) && textOf(n)),
    );
    const common = refs[0].filter((n) => refs.every((row) => row.includes(n)));
    if (common.length !== 1 || common[0].querySelector(CONTROL_SELECTOR)) return null;
    const question = cleanLabel(textOf(common[0]));
    if (!question || isGenericAria(question)) return null;
    const options = refs.map((row) =>
      cleanLabel(
        row
          .filter((n) => n !== common[0])
          .map((n) => textOf(n))
          .join(' '),
      ),
    );
    if (options.some((t) => !t) || new Set(options).size !== members.length) return null;
    return { question, options };
  }

  function groupQuestion(members, shared) {
    const q = questionOver(members, shared);
    return TICK_ALL.test(normalize(q)) ? '' : q;
  }

  /**
   * What a group says between its question and its first option: Ashby's "Data Consent", then "Do you agree to allow
   * BlockTech to contact you about job opportunities for up to 1 year?". '' for nothing.
   */
  function groupNote(members, question) {
    const set = new Set(members);
    const labels = memberLabelSet(members);
    const past = (n) => set.has(n) || labels.has(n) || !!(members[0].compareDocumentPosition(n) & 4);
    let a = members.length > 1 && question ? commonAncestor(members) : null;
    for (let i = 0; a && i < 3 && foreignControls(a, set) === 0; a = parentOf(a), i++) {
      const said = cleanLabel(textOf(a, past), 900);
      const at = said.indexOf(question);
      if (at >= 0) return cleanLabel(said.slice(at + question.length));
    }
    return '';
  }

  // William Grant's "Check all & Check all recommended" over its consents: buttons, not what they ask.
  const TICK_ALL = /^((un)?(check|select|tick) all( recommended)?( and)? ?)+$/;

  function questionOver(members, shared) {
    const first = members[0];
    // A list of toggles or Google Forms' role="list" checkboxes names its question via aria-labelledby / aria-label.
    const group = closestAcross(first, '[role="radiogroup"], [role="group"], [role="list"]');
    if (group && members.every((m) => containsAcross(group, m))) {
      const l = explicitLabel(group) || group.getAttribute('aria-label');
      if (l && !isGenericAria(l)) return wholeLabel(l);
      if (group.getAttribute('role') === 'list') {
        const item = closestAcross(group, '[role="listitem"]');
        const itemLbl = item ? explicitLabel(item) || item.getAttribute('aria-label') : '';
        if (itemLbl && !isGenericAria(itemLbl)) return cleanLabel(itemLbl);
        const head = headingBefore(group);
        if (head && head.question) return head.question;
        const prev = previousText(group);
        if (prev && !isKeyBadges(prev)) return prev;
      }
    }
    // A box to say it in that shows only once "Custom" is ticked (Lever's Pronouns) is the list's own, not another field.
    const all = members.length > 1 ? commonAncestor(members) : null;
    const unseen = all
      ? countedIn(all).filter((c) => c.localName === 'input' && !members.includes(c) && !shown(c))
      : [];
    const set = new Set([...members, ...unseen]);
    // A <label for> naming the group's own container (Ant Design's Form.Item over a Radio.Group or Checkbox.Group).
    for (let a = members.length > 1 ? commonAncestor(members) : null, i = 0; a && i < 3; a = parentOf(a), i++) {
      const t = containerLabel(a);
      if (t && foreignControls(a, set) === 0) return t;
    }
    // A fieldset around just this group; one around a whole page section ("3. Questions") is not the question.
    const fieldset = closestAcross(first, 'fieldset');
    // (The box its "Other (please specify)" is said in is the group's too.)
    const others = fieldset
      ? countedIn(fieldset).filter((c) => !set.has(c) && !members.some((m) => containsAcross(c, m)))
      : [];
    const sayIt = others.length === 1 && members.length > 2 && isSayIt(others[0], members[members.length - 1]);
    if (
      fieldset &&
      members.every((m) => containsAcross(fieldset, m)) &&
      (sayIt || foreignControls(fieldset, set) === 0)
    ) {
      const t = fieldsetTitle(fieldset) || explicitLabel(fieldset) || fieldset.getAttribute('aria-label');
      if (t) return wholeLabel(t);
    }
    // Matrix table row: all radios/checkboxes sit in cells of one <tr> whose leading <th> is the question.
    const tr = closestAcross(first, 'tr');
    if (tr && members.length > 1 && members.every((m) => containsAcross(tr, m)) && foreignControls(tr, set) === 0) {
      const th = tableHeaders(first);
      if (th.row) return th.row;
    }
    if (shared) return shared.question;
    // (A lone radio's own words are its option: Lever's "I have read this" under "Please provide your employment history
    // below. If you have not had 5 employers… write "N/A"…", D.A. Davidson.)
    const start =
      members.length > 1 ? commonAncestor(members) : labelsOf(first).find((l) => l.contains(first)) || first;
    if (!start) return '';
    const memberLabels = memberLabelSet(members);
    const skip = (n) =>
      set.has(n) || memberLabels.has(n) || (n.localName === 'label' && n.control && set.has(n.control));
    // A container that starts with its question (see questionFirst): that, without the options after it.
    if (members.length > 1 && questionFirst(start)) return cleanLabel(textOf(start.firstElementChild), 300);
    let skipOptionsBox = null;
    if (members.length > 1 && foreignControls(start, set) === 0) {
      // Text inside the group container that is not an option label, e.g. a heading (skip Tally key badges "A B C"
      // and Rippling option spans that aren't wrapped in <label for>).
      const own = textOf(start, skip);
      // (Said after the options, it is a note, where something over them asks: Lever's "Pronouns", then "Let us know what
      // pronouns you use so that we can address you correctly." under the last.)
      const last = members[members.length - 1];
      const after = (n) => skip(n) || !!(last.compareDocumentPosition(n) & 4);
      const note = own && !onlyOptionNoise(own, members) && !textOf(start, after);
      const over = note ? contextLabel(start, set, start) : '';
      if (own && !onlyOptionNoise(own, members)) return cleanLabel(over || own, 200);
      skipOptionsBox = start;
    }
    // Tally / Rippling: when `start` held only options/key badges, climb while skipping `start` so option spans
    // and "A B C" badges never shadow the real question above (without skipping a <label> to steal a section <legend>).
    return contextLabel(start, set, skipOptionsBox);
  }

  /** A fieldset's question: its <legend>, or a leading label or heading that is not an option's label. */
  function fieldsetTitle(fieldset) {
    const legend = Array.from(fieldset.children).find((c) => c.localName === 'legend');
    if (legend) return textOf(legend);
    for (const c of fieldset.children) {
      if (c.matches(CONTROL_SELECTOR) || c.querySelector(CONTROL_SELECTOR)) break;
      if (/^(label|h[1-6]|p|div|span)$/.test(c.localName) && !(c.control && fieldset.contains(c.control))) {
        const t = textOf(c);
        if (t) return t;
      }
    }
    return '';
  }

  function optionLabel(el, ariaOption) {
    const own = el.localName === 'input' ? '' : textOf(el);
    // The visible <label for> ("Yes") over an aria-labelledby that repeats the question ("Do you have… yes").
    const visible = cleanLabel(
      labelsOf(el)
        .map((l) => textOf(l))
        .join(' '),
    );
    const base =
      visible ||
      ariaOption ||
      explicitLabel(el) ||
      el.getAttribute('aria-label') ||
      own ||
      nextText(el) ||
      wrapperText(el);
    if (base) return base;
    // Matrix table cell: the column <th> header names the option ("Never", "Sometimes", "Often").
    const th = tableHeaders(el);
    return th.col || el.value || '';
  }

  /**
   * The text of the smallest wrapper around a box with no label, holding nothing else to fill: an MUI checkbox's
   * "<span><span class="MuiCheckbox-root"><input></span>3.51 to 3.99</span>" (Aluna's GPA bands).
   */
  function wrapperText(el) {
    for (let a = parentOf(el), i = 0; a && i < 3; a = parentOf(a), i++) {
      if (countedIn(a).some((c) => c !== el)) return '';
      const t = cleanLabel(textOf(a), 200);
      if (t) return t.length <= 120 ? t : '';
    }
    return '';
  }

  const optionValue = (el) =>
    el.localName === 'input'
      ? el.value
      : el.getAttribute('data-option') || el.getAttribute('data-value') || el.getAttribute('value') || '';

  /**
   * The note written for a control by its id, whether or not it points there: Greenhouse's "question_123-description"
   * under a dropdown, whose aria-describedby names only its "Select..." and its error.
   */
  function ownNote(el) {
    const ref = el.id ? byId(el, `${el.id}-description`) : null;
    return ref && !containsAcross(ref, el) ? textOf(ref) : '';
  }

  /**
   * The help a control points to (aria-describedby) or that is written for it, else what is set between its label and it:
   * the first `max` of it.
   */
  function describedBy(el, max = 200) {
    const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    const own = ids.includes(`${el.id}-description`) ? '' : ownNote(el);
    if (!ids.length && !own) return hintAfterLabel(el, max);
    return ids
      .map((id) => {
        const ref = byId(el, id);
        return ref ? textOf(ref) : '';
      })
      .concat(own)
      .join(' ')
      .trim()
      .slice(0, max);
  }

  /**
   * The text between a control's own <label> and the control, pointed to by nothing: Teamtailor's "Start Date", then
   * "Please indicate the earliest date you would be available to start with us.", then the date box. Empty when a
   * field comes between them, or the label comes after the control (a checkbox's) or wraps it.
   */
  function hintAfterLabel(el, max = 200) {
    const label = el.labels && el.labels[0];
    if (!label || label.contains(el)) return '';
    const parts = [];
    for (let node = el, depth = 0; node && depth < 3; node = node.parentElement, depth++) {
      if (node !== el && node.contains(label)) return '';
      for (let c = node.previousElementSibling; c; c = c.previousElementSibling) {
        if (c === label || c.contains(label)) return cleanLabel(parts.reverse().join(' '), max);
        if (c.matches(CONTROL_SELECTOR) || c.querySelector(CONTROL_SELECTOR)) return '';
        if (!SKIP_TEXT_TAGS.has(c.localName) && shown(c)) parts.push(visibleText(c));
      }
    }
    return '';
  }

  /**
   * The legend of the small fieldset or ARIA group a control sits in: "Phone" around a
   * country picker and a number box, "Cover Letter" around an "Attach" button, or the
   * question above a lone "Acknowledge/Confirm" checkbox. Big sections don't count. `max`: how much of it.
   */
  function groupLabel(el, max = 200) {
    const GROUP = 'fieldset, [role="group"], [role="radiogroup"]';
    let group = closestAcross(el, GROUP);
    // Workday's "YYYY" box sits in a group named "current value is YYYY", inside the fieldset whose legend says "From".
    while (group && namedByReadout(group)) {
      const parent = parentOf(group);
      group = parent ? closestAcross(parent, GROUP) : null;
    }
    if (!group || countedIn(group).length > 4) return '';
    let t = '';
    if (group.localName === 'fieldset') t = fieldsetTitle(group);
    if (!t) t = explicitLabel(group) || group.getAttribute('aria-label') || '';
    return cleanLabel(t, max);
  }

  function countedIn(node) {
    if (!node || !node.querySelectorAll) return [];
    if (scanCache && scanCache.controlCount.has(node)) return scanCache.controlCount.get(node);
    const raw =
      scanCache && !scanCache.hasShadow
        ? Array.from(node.querySelectorAll(COUNTED_SELECTOR))
        : queryAllDeep(node, COUNTED_SELECTOR);
    const list = raw.filter((c) => !isShim(c));
    if (scanCache) scanCache.controlCount.set(node, list);
    return list;
  }

  const isPicker = (c) =>
    c.localName === 'select' ||
    c.getAttribute('role') === 'combobox' ||
    c.hasAttribute('aria-haspopup') ||
    (c.matches && c.matches(EXTRA_COMBO));

  // A picker's label that names no answer on its own: Meta Careers' "Code" beside its "Phone number" box, or
  // Rippling's phone country picker labelled "Search".
  const BARE_LABEL = /^(code|prefix|search|select|country code)$/;
  const bareLabel = (c) =>
    isPicker(c) && BARE_LABEL.test(normalize(explicitLabel(c) || c.getAttribute('aria-label') || ''));

  /**
   * The label over a picker and a box side by side, neither of them labelled (or the picker only "Code"), that
   * together make one answer: a dial code and the number under "Phone number" (Ant Design's Space.Compact, whose label
   * points at neither; Meta Careers'), a currency and an amount. The text just before the pair, looking out until
   * other fields start.
   */
  function clusterInfo(el) {
    const body = bodyOf(el);
    let cluster = parentOf(el);
    for (let i = 0; cluster && i < 6 && countedIn(cluster).length < 2; i++) cluster = parentOf(cluster);
    if (!cluster || cluster === body) return null;
    const members = countedIn(cluster);
    if (members.length !== 2 || members.filter(isPicker).length !== 1) return null;
    const realLabel = (c) => {
      const t = explicitLabel(c) || c.getAttribute('aria-label') || '';
      return t && !isGenericAria(t) ? t : '';
    };
    if (!bareLabel(el) && members.some(realLabel)) return null;
    let node = cluster;
    for (let i = 0; i < 5; i++) {
      const t = previousText(node);
      if (t) return { label: t, partner: members.find((m) => m !== el) || null };
      const parent = parentOf(node);
      if (!parent || parent === body || countedIn(parent).length > members.length) break;
      node = parent;
    }
    return null;
  }

  /** True when `el` is an unlabelled picker paired right beside a phone box under a "Phone" label (Rippling). */
  function isPhoneCodePartner(partner, group) {
    if (!partner || partner.localName !== 'input') return false;
    const type = (partner.getAttribute('type') || 'text').toLowerCase();
    const hints = `${partner.getAttribute('placeholder') || ''} ${partner.getAttribute('name') || ''} ${group || ''}`;
    return type === 'tel' || /\b(phone|mobile|telephone|tel)\b/i.test(hints);
  }

  // What a dropdown says before a choice that names no question: "Select one", "Please select", "Choose an option".
  const BARE_CHOICE =
    /^(please )?(select|choose|pick)( (one|an? (option|item|answer|value|response)|options?|from (the )?(list|options)))?$/;

  /**
   * The question over a dropdown labelled only "Select one" (Revolut's): the heading just before it, looking out from
   * it until another field comes first ("1. Select your graduation year"), without its number; the note under that
   * heading ("If not listed, select “Other – not listed”") is its help. { question, help, block } with `block` what
   * holds the heading, or null when no heading comes before it.
   */
  function headingBefore(el) {
    const me = new Set([el]);
    const body = bodyOf(el);
    for (let node = el, i = 0; node && node !== body && i < 8; node = parentOf(node), i++) {
      const notes = [];
      for (let block = node.previousElementSibling, k = 0; block && k < 3; block = block.previousElementSibling, k++) {
        if (block.matches(CONTROL_SELECTOR) || block.querySelector(CONTROL_SELECTOR)) return null;
        // A title line in plain text before its notes (Rippling's <p>Right to Work in the UK</p>, then "Why are we
        // asking this?" and its paragraphs): the first short line of the block.
        const lead = block.firstElementChild && block.firstElementChild.firstElementChild;
        const title =
          !block.matches(HEADING) && !block.querySelector(HEADING) && lead && block.children.length > 1
            ? textOf(block.firstElementChild)
            : '';
        const heading = block.matches(HEADING)
          ? block
          : block.querySelector(HEADING) || (title && title.length <= 120 ? block.firstElementChild : null);
        if (!heading) {
          notes.unshift(textOf(block));
          continue;
        }
        const head = textOf(heading);
        const all = textOf(block);
        const question = cleanLabel(head.replace(/^\d{1,3}\s*[.)]\s+/, ''), 300);
        const help = cleanLabel([all.slice(all.indexOf(head) + head.length), ...notes].join(' '), 300);
        return question ? { question, help, block } : null;
      }
      const p = parentOf(node);
      if (p && foreignControls(p, me) > 0) return null;
    }
    return null;
  }

  /**
   * The question a fieldset's legend (or an ARIA group's label) asks of the one control it holds, read line by line:
   * { question, preamble, block, legend: true }, the line that asks and the rest of the legend (matcher.asks: the
   * paragraphs before it, the notes after), or the whole legend when no line stands out. Workday's questionnaire: a
   * rich-text <legend> over a Select whose button says only " Select One Required". Null when the group holds other
   * fields too, or has no legend.
   */
  function legendAsked(el) {
    const block = closestAcross(el, 'fieldset, [role="group"], [role="radiogroup"]');
    if (!block) return null;
    // The hidden box Workday keeps the choice's id in (and its companion backing input) is nothing a person fills.
    const others = countedIn(block).filter(
      (c) => c !== el && !containsAcross(el, c) && isVisible(c, { ignoreOpacity: true }),
    );
    if (others.length) return null;
    let legend =
      block.localName === 'fieldset' ? Array.from(block.children).find((c) => c.localName === 'legend') : null;
    if (!legend) {
      const refs = (block.getAttribute('aria-labelledby') || '')
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => byId(block, id))
        .filter((ref) => ref && !containsAcross(ref, el));
      legend = refs.length === 1 ? refs[0] : null;
    }
    const lines = legend ? linesOf(legend) : [];
    if (!lines.length) return null;
    const asked = JTF.matcher && JTF.matcher.asks ? JTF.matcher.asks(lines) : null;
    const whole = lines.join(' ');
    return {
      // No line stands out (Lloyds' neurodiversity paragraphs, which end "…There is no obligation to disclose this in
      // order to request adjustments for the recruitment process."): all of it, for the matcher to find what it asks
      // in (its last sentence, past the first 300 characters), and for the AI to read whole.
      question: asked ? cleanLabel(asked.question, 300) : cleanLabel(whole, 900),
      help: '',
      preamble: asked ? cleanLabel(asked.help, 900) : whole.length > 300 ? cleanLabel(whole, 900) : '',
      block,
      legend: true,
    };
  }

  /**
   * Jobvite only: each upload's "Select" button opens a popup (#attachmentDropdown) that is appended to
   * <body> in button order, with the file input inside. That button, or null.
   */
  function uploadOpener(el) {
    const pop = el.closest('#attachmentDropdown');
    if (!pop || pop.parentElement !== el.ownerDocument.body) return null;
    const pops = Array.from(el.ownerDocument.querySelectorAll('body > #attachmentDropdown'));
    const buttons = Array.from(el.ownerDocument.querySelectorAll('button[jv-add-attachment]'));
    return pops.length === buttons.length ? buttons[pops.indexOf(pop)] : null;
  }

  /** Jobvite labels the input just "File"; the button says what the upload is for ("Resume", "Cover Letter"). */
  function jobviteUploadLabel(el) {
    const button = uploadOpener(el);
    return button ? cleanLabel(button.getAttribute('attachment-label') || explicitLabel(button)) : '';
  }

  /**
   * The way to upload it, of a row of ways to apply and nothing else: Breezy's "Upload Resume *", "Use My Indeed Resume" and
   * "Apply Using LinkedIn" (Voltility, VetsEZ). '' for any other text.
   */
  function wayToUpload(node, said) {
    const ways = Array.from(node.querySelectorAll('a, button, [role="button"]'), (w) => textOf(w)).filter(Boolean);
    if (ways.length < 2 || normalize(ways.join(' ')) !== normalize(said)) return '';
    return ways.find((w) => /^(upload|attach|add)\b/i.test(w) && documentsIn(w).length) || '';
  }

  /**
   * What an upload that only says how to upload ("Select file", "Upload either DOC, DOCX… (1MB max)") is for: the text
   * just before it, looking out from the upload through the blocks around it that hold no other field, back to the
   * field before it. Phenom puts it in a label beside the widget's column ("Please upload a copy of your cover
   * letter.") or in paragraphs above the whole widget ("Additional attachments : An optional cover letter (or any other
   * documents relevant to your application) can be uploaded here."); Workday under a heading and a note
   * ("Resume/CV/Transcripts (transcripts are required for all US applications)").
   */
  function uploadContext(el) {
    const me = new Set([el]);
    const held = heldBy(el);
    const body = bodyOf(el);
    for (let node = el, i = 0; node && i < 12; i++) {
      const said = [];
      for (let sib = node.previousElementSibling, k = 0; sib && k < 4; sib = sib.previousElementSibling, k++) {
        if (sib.matches(CONTROL_SELECTOR) || sib.querySelector(CONTROL_SELECTOR)) break;
        // A button says what it does ("Upload your CV" opening CharlieHR's CV reader), not what the upload is for.
        if (sib.matches('button, [role="button"]')) continue;
        const all = held(sib) ? '' : textOf(sib, held);
        const t = cleanLabel(wayToUpload(sib, all) || all, 200);
        if (t) said.unshift(t);
        // Its label, saying what of: the heading over that is the section's (Arctic Lake's "Documents", then "Upload CV
        // (PDF) *").
        if (sib.localName === 'label' && documentsIn(t).length) break;
      }
      const t = said.join(' ');
      if (t && !isUploadBoilerplate(t)) return cleanLabel(t, 300);
      const parent = parentOf(node);
      if (!parent || parent === body || foreignControls(parent, me) > 0) break;
      node = parent;
    }
    return '';
  }

  const HEADING = 'h2, h3, h4, h5, h6, legend, [role="heading"]';

  /**
   * A dropdown's own outside: the box that holds nothing but it, short of the one that names it. react-select's input is
   * ten boxes deep where a text box is four, so a look for the heading over the two of them ("Apply for this job" on every
   * Greenhouse board) found it for the box alone, and they read as two sections.
   */
  function outsideWidget(el) {
    if (!isPicker(el)) return el;
    const me = new Set([el]);
    const body = bodyOf(el);
    let node = el;
    for (let p = parentOf(el), i = 0; p && p !== body && i < 12; p = parentOf(p), i++) {
      if (p.matches('form, fieldset, label, section') || p.querySelector(`label, ${HEADING}`)) break;
      if (foreignControls(p, me) > 0) break;
      node = p;
    }
    return node;
  }

  /**
   * The heading of the section a control sits in ("Secondary education", "A-levels"): the last heading before it
   * among the children of one of its ancestors. A box labelled just "Subject" or "Grade" under "A-levels" asks
   * about A-levels, not your degree.
   */
  // A legend that is the form's own key, not words: Phenom's "QUESTIONNAIRE-3-2288" and "secondaryJsqData".
  const machineName = (t) => !/\s/.test(t) && /\d|[a-z][A-Z]|_/.test(t);

  /** How high a heading ranks: h2 is 2; a legend or a role="heading" without aria-level ranks below every <hN>. */
  const headingLevel = (h) =>
    /^h[1-6]$/.test(h.localName) ? Number(h.localName[1]) : Number(h.getAttribute('aria-level')) || 7;

  // A tab's panel or a dialog holds its own sections: what is outside is another part of the page (Ashby's job
  // details "Location", "Employment Type", "Department" beside the Application tab).
  const SECTION_END = '[role="tabpanel"], [role="dialog"], [role="alertdialog"], dialog';

  // A form's step bar or navigation, never instructions: Phenom's "My information My experience Application…".
  const STEP_BAR = 'nav, [role="navigation"], [role="toolbar"], [role="tablist"], [role="menubar"]';

  /**
   * Precompute, in one O(children) sweep per parent container, the nearest heading and section instructions preceding
   * each child element (memoized in scanCache.sectionInfo so 60 sibling fields never pay O(N²)).
   */
  function parentSectionMaps(parent) {
    if (scanCache && scanCache.sectionInfo.has(parent)) return scanCache.sectionInfo.get(parent);
    const headings = new Map();
    const helps = new Map();
    let found = null;
    let parts = null; // the text after the last heading before `c`
    let level = 0; // that heading's level
    let open = false; // until a field or a field's label comes
    for (const c of parent.children) {
      headings.set(c, found);
      helps.set(c, parts ? cleanLabel(parts.join(' '), 400) : '');
      const field = c.matches(CONTROL_SELECTOR) || !!c.querySelector(CONTROL_SELECTOR);
      if (c.matches(HEADING)) found = c;
      else if (!field) found = c.querySelector(HEADING) || found;
      const heading = c.matches(HEADING) ? c : field ? null : Array.from(c.querySelectorAll(HEADING)).pop();
      // Fields under a heading as high as that one are a section of their own (Revolut's Education note is not for
      // questions after the diversity survey). An entry's own heading under them is lower.
      const own = field && !heading ? c.querySelector(HEADING) : null;
      if (heading) {
        // A header block can hold the instructions after its heading.
        const all = textOf(c);
        const head = textOf(heading);
        parts = [head && all.includes(head) ? all.slice(all.lastIndexOf(head) + head.length) : ''];
        level = headingLevel(heading);
        open = true;
      } else if (own && parts && headingLevel(own) <= level) {
        parts = null;
        open = false;
      } else if (field || c.matches('label') || c.querySelector('label')) open = false;
      // What a person reads: never a script's source (Trakstar's reCAPTCHA set-up) or a hidden error template
      // (Eploy's "Sorry, the email address you have supplied is already registered…").
      else if (
        open &&
        !SKIP_TEXT_TAGS.has(c.localName) &&
        shown(c) &&
        !c.matches(STEP_BAR) &&
        !c.querySelector(STEP_BAR)
      )
        parts.push(visibleText(c));
    }
    const info = { headings, helps };
    if (scanCache) scanCache.sectionInfo.set(parent, info);
    return info;
  }

  function sectionHeading(from) {
    const el = from && outsideWidget(from);
    if (!el) return '';
    if (scanCache && scanCache.sectionHeadCache.has(el)) return scanCache.sectionHeadCache.get(el);
    const body = bodyOf(el);
    let node = el;
    let result = '';
    for (let i = 0; i < 8; i++) {
      const parent = parentOf(node);
      if (!parent || parent === body) break;
      if (node.parentElement === parent) {
        const found = parentSectionMaps(parent).headings.get(node);
        const t = found ? cleanLabel(textOf(found), 120) : '';
        if (t && !machineName(t)) {
          result = t;
          break;
        }
      }
      if (parent.matches && parent.matches(SECTION_END)) break;
      node = parent;
    }
    if (scanCache) scanCache.sectionHeadCache.set(el, result);
    return result;
  }

  /**
   * The instructions right under the heading of a section a control sits in: the text between that heading and the
   * section's first field ("If your school/university uses a GPA system, enter your GPA on a 0- 4.0 scale. Otherwise,
   * provide your overall result…" under Workday's "Education", above every entry). The nearest section that has any.
   */
  function sectionHelp(from) {
    const el = from && outsideWidget(from);
    if (!el) return '';
    if (scanCache && scanCache.sectionHelpCache.has(el)) return scanCache.sectionHelpCache.get(el);
    const body = bodyOf(el);
    let node = el;
    let result = '';
    for (let i = 0; i < 8; i++) {
      const parent = parentOf(node);
      if (!parent || parent === body) break;
      if (node.parentElement === parent) {
        const t = parentSectionMaps(parent).helps.get(node) || '';
        if (t) {
          result = t;
          break;
        }
      }
      if (parent.matches && parent.matches(SECTION_END)) break;
      node = parent;
    }
    if (scanCache) scanCache.sectionHelpCache.set(el, result);
    return result;
  }

  function ancestorHints(el) {
    const out = [];
    let a = parentOf(el);
    for (let i = 0; a && i < 4; i++, a = parentOf(a)) {
      for (const attr of ['data-automation-id', 'data-testid', 'data-qa', 'id']) {
        const v = a.getAttribute(attr);
        if (v && v.length < 80) out.push(v);
      }
    }
    return out.join(' ');
  }

  /* --------------------------------------------------------------- scan */

  /** What a control says it opens (aria-haspopup): "listbox", "dialog" (a date picker's calendar), "menu"… */
  const popupOf = (el) => (el.getAttribute('aria-haspopup') || '').toLowerCase();

  // Roleless location autocomplete inputs (Shopify's _systemfield_location_label, Lever's location-input) whose
  // validation demands picking a suggestion from the dropdown.
  const LOCATION_COMBO_ATTR =
    /(_systemfield_location_label|location[-_]?input|location[-_]?autocomplete|places[-_]?autocomplete)/i;

  function isRolelessLocationCombo(el) {
    if (!el || el.localName !== 'input') return false;
    const hints = [
      el.getAttribute('name'),
      el.id,
      el.getAttribute('class'),
      el.getAttribute('data-qa'),
      el.getAttribute('data-testid'),
    ]
      .filter(Boolean)
      .join(' ');
    if (LOCATION_COMBO_ATTR.test(hints)) return true;
    const desc = [
      explicitLabel(el, true),
      describedBy(el),
      el.getAttribute('aria-label') || '',
      el.getAttribute('placeholder') || '',
    ].join(' ');
    return /\bselect (a )?(location|city|address) from (the )?(dropdown|list|suggestions)\b/i.test(desc);
  }

  function isComboInput(el) {
    const role = el.getAttribute('role');
    const ac = (el.getAttribute('aria-autocomplete') || '').toLowerCase();
    // A combobox whose popup is a dialog is a date picker's box (WAI-ARIA's date picker combobox; Element Plus's
    // el-date-picker): the date is typed into it, the calendar beside it is no list of options.
    if (popupOf(el) === 'dialog' && ac !== 'list' && ac !== 'both') return false;
    return (
      role === 'combobox' ||
      ac === 'list' ||
      ac === 'both' ||
      el.getAttribute('aria-haspopup') === 'listbox' ||
      // Workday's search prompts ("School or University", "Country / Territory Phone Code"): a bare input whose
      // text is wiped unless a suggestion is picked.
      el.getAttribute('data-uxi-widget-type') === 'selectinput' ||
      suggestsBeside(el) ||
      isRolelessLocationCombo(el)
    );
  }

  /**
   * A box with no ARIA whose suggestions open in a dropdown beside it and whose pick goes into a hidden input there
   * (Lever's "Current location": typed text is wiped unless a suggestion is picked).
   */
  function suggestsBeside(el) {
    const parent = el.parentElement;
    return (
      !!parent &&
      el.localName === 'input' &&
      !!parent.querySelector(':scope > input[type="hidden"]') &&
      !!parent.querySelector(
        ':scope > [class*="dropdown" i]:not(select), :scope > [class*="autocomplete" i]:not(input), :scope > [class*="suggest" i]:not(input), :scope > [role="listbox"]',
      )
    );
  }

  const isAriaChoice = (el) => el.localName !== 'input' && el.matches(ARIA_CHOICE);
  /** Is a choice that is no <input> on: by its ARIA state, or its drawn row's class? */
  const isChosen = (el) =>
    el.matches(DRAWN)
      ? el.parentElement.classList.contains('checked')
      : el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true';

  // A date part's accessible name: "Month" (MUI X), "month" (React Aria), and a few languages' words for them.
  const PART_NAMES = [
    ['day', /\b(day|jour|tag|dia|giorno|dag|dzien)\b/],
    ['month', /\b(month|mois|monat|mes|mese|maand|miesiac)\b/],
    ['year', /\b(year|annee|jahr|ano|anno|jaar|rok)\b/],
  ];
  const NOT_A_DATE_PART = /\b(hours?|minutes?|seconds?|meridiem|am pm|week ?day|weekday)\b/;

  /** Which part of a date a role="spinbutton" holds: what it is called ("Month"), else its range (1–31, 1–12, 0–9999). */
  function dateUnit(el) {
    const name = normalize(el.getAttribute('aria-label') || '');
    const named = PART_NAMES.find(([, re]) => re.test(name));
    if (named) return named[0];
    if (NOT_A_DATE_PART.test(name)) return null;
    const max = parseInt(el.getAttribute('aria-valuemax'), 10);
    if (max >= 28 && max <= 31) return 'day';
    if (max === 12) return 'month';
    return max >= 1000 || max === 99 ? 'year' : null;
  }

  /** How a date in parts is written, in the order the parts come: "dd/mm/yyyy" for a DD/MM/YYYY field. */
  function partsFormat({ parts, units }) {
    const two = (el) => parseInt(el.getAttribute('aria-valuemax'), 10) === 99;
    return units.map((u, i) => (u === 'year' ? (two(parts[i]) ? 'yy' : 'yyyy') : u === 'day' ? 'dd' : 'mm')).join('/');
  }

  /**
   * A date typed in parts that aren't inputs (see SEGMENT): { box, parts, units } for one of its parts or the element
   * around them, `box` being its role="group" (which the question labels) or else the smallest element holding the
   * parts. Null for a time, a counter, or a range of two dates.
   */
  function dateSegments(el) {
    const first = el.matches(SEGMENT) ? el : el.querySelector(SEGMENT);
    if (!first) return null;
    let box = first.parentElement;
    for (let i = 0; box && i < 4 && box.querySelectorAll(SEGMENT).length < 2; i++) box = box.parentElement;
    if (!box) return null;
    const parts = Array.from(box.querySelectorAll(SEGMENT));
    const units = parts.map(dateUnit);
    if (parts.length < 2 || parts.length > 3 || units.some((u) => !u) || new Set(units).size < units.length)
      return null;
    // The group around just this date (its "Choose date" button and hidden value input aside) is what is labelled.
    const group = box.closest('[role="group"]');
    if (
      group &&
      group.querySelectorAll(SEGMENT).length === parts.length &&
      foreignControls(group, new Set(parts)) === 0
    )
      box = group;
    return { box, parts, units };
  }

  /** A toggle button alone in a list item: one of a list of them, each picked on its own (Oracle's pills). */
  const inListItem = (el) =>
    !!el.parentElement && el.parentElement.localName === 'li' && !!el.parentElement.parentElement;

  /**
   * Toggle buttons only count as a choice when they come in a group: "Yes" "No" side by side, or a list of them
   * one per item ("None of these apply to me" among statements).
   */
  function pressedGroup(el) {
    const parent = el.parentElement;
    // Bold / Italic in an editor toolbar are not an answer, nor a site's filters in its navigation.
    if (
      !parent ||
      closestAcross(
        el,
        '[role="toolbar"], [role="menubar"], [role="tablist"], [contenteditable], nav, [role="navigation"]',
      )
    )
      return [];
    const list = inListItem(el)
      ? Array.from(parent.parentElement.children).flatMap((li) =>
          li.localName === 'li' ? Array.from(li.children).filter((c) => c.matches(TOGGLE)) : [],
        )
      : Array.from(parent.children).filter((c) => c.matches(TOGGLE));
    return list.length >= 2 && list.length <= 12 ? list : [];
  }

  /** Is this [role="listbox"] a standalone Google Forms-style dropdown trigger (not an open popup menu or chip list)? */
  function isListboxTrigger(el) {
    if (el.getAttribute('role') !== 'listbox') return false;
    if (el.localName === 'ul' || el.localName === 'ol') return false;
    const ti = el.getAttribute('tabindex');
    if (ti != null ? parseInt(ti, 10) < 0 : el.tabIndex < 0) return false;
    if (el.matches('[data-automation-id="selectedItemList"]')) return false;
    const rootNode = el.getRootNode && el.getRootNode();
    if (el.id && rootNode && rootNode.querySelector) {
      const esc = CSS.escape(el.id);
      if (rootNode.querySelector(`[aria-controls~="${esc}"], [aria-owns~="${esc}"]`)) return false;
    }
    return true;
  }

  /** Is this button an intl-tel-input country picker (Workable, Teamtailor)? */
  const isItiCountryButton = (el) =>
    !!el && el.matches && el.matches('button.iti__selected-country, .iti__selected-country, .iti__selected-flag');

  // Sesame's search-select has no ARIA. The prefix looks like a text box but search happens inside its menu.
  const searchSelect = (el) => el.classList.contains('form-select') && el.closest('[start-opened][arrow-class]');
  const vCalendar = (el) => el.closest('[data-popover]')?.querySelector('.vc-popover-content-wrapper');

  /** The control's own caption, outside its nested wrappers, never the character counter or a validation message. */
  function widgetLabel(el) {
    const parent = searchSelect(el) || (el.readOnly && vCalendar(el) && el.closest('[data-popover]'));
    if (parent) return parent.previousElementSibling;
    if (el.matches('.hr-input, .hr-textarea'))
      return el.parentElement?.previousElementSibling?.matches('.hr-input-label, .hr-textarea-label')
        ? el.parentElement.previousElementSibling
        : null;
    if (el.matches('input[type="file"][data-testid="renderless-input-file"]'))
      return el.parentElement.querySelector('span:last-child');
    return null;
  }

  function kindOf(el) {
    const tag = el.localName;
    // One date in parts: the scan makes one field of all its parts (collect).
    if (el.matches(SEGMENT)) return dateSegments(el) ? 'date' : null;
    if (isItiCountryButton(el) || searchSelect(el)) return 'combo';
    if (el.getAttribute('role') === 'listbox') return isListboxTrigger(el) ? 'combo' : null;
    if (isAriaChoice(el)) {
      // A wrapper around a real input is handled through the input, and empty icon shims beside radios (Jobvite) are skipped.
      if (el.querySelector('input[type="radio"], input[type="checkbox"]') || isAriaIconShim(el)) return null;
      if (el.matches(TOGGLE)) return pressedGroup(el).length ? (inListItem(el) ? 'checkbox' : 'radio') : null;
      if (el.matches(DRAWN)) return 'checkbox';
      return el.getAttribute('role') === 'radio' ? 'radio' : 'checkbox';
    }
    if (tag === 'select') return 'select';
    if (tag === 'textarea') return 'textarea';
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      // A search box inside a combobox (ARIA 1.1's pattern: select2's and Choices' multi-selects), or one that is a
      // form's combobox itself (Ant Design 5's Select on Dayforce), is the box that dropdown is typed into, not a site
      // search: that one sits in the header or a search landmark.
      if (type === 'search' && el.parentElement && el.parentElement.closest('[role="combobox"]')) return 'combobox';
      if (type === 'search' && el.getAttribute('role') === 'combobox') {
        // A list popup is implicit on ARIA comboboxes. Require evidence of suggestions for a search input.
        const popup = popupOf(el);
        const list = byId(el, el.getAttribute('aria-controls'));
        if (
          popup === 'listbox' ||
          (!popup &&
            (/^(list|both)$/i.test(el.getAttribute('aria-autocomplete')) || list?.getAttribute('role') === 'listbox'))
        )
          return 'combobox'; // isUiChrome excludes site searches and navigation.
      }
      // A button that opens a list is a dropdown that shows its choice as its value: Revolut's "Select one", whose
      // <input type="button" aria-haspopup="listbox"> opens a list of options on a click.
      if (type === 'button' && popupOf(el) === 'listbox') return 'combo';
      if (SKIP_INPUT_TYPES.has(type)) return null;
      if (PASS_THROUGH_TYPES.has(type)) return type;
      // A text box that is a spin button takes a number (Ant Design's InputNumber, Dayforce's "G.P.A."): typing "2:1"
      // there leaves "21".
      if (type === 'text' && el.getAttribute('role') === 'spinbutton') return 'number';
      // chosen's box, which only searches the options of the <select> it stands in for, is a dropdown too.
      return isComboInput(el) || standsFor(el) ? 'combobox' : 'text';
    }
    // A rich-text editor is a text area (a cover letter, "Why do you want to join us?").
    if (el.isContentEditable) return isEditor(el) ? 'textarea' : null;
    // A custom dropdown (button / div). Wrappers around a real input are handled via the input; not the hidden
    // <select> a widget keeps for the form, nor the search box of its closed menu (Choices).
    const inner = el.querySelectorAll('input:not([type="hidden"]), select, textarea');
    if (Array.from(inner).some((c) => !isStandIn(c) && !isCompanionInput(c) && isVisible(c, { ignoreOpacity: true })))
      return null;
    return 'combo';
  }

  // Non-form navigation, utility, search and header/footer UI chrome (Workday gear #settingsSelectorButton, Wikipedia
  // "Tools"/"Main menu"/"Appearance", Vercel footer theme switcher, PyPI/Mailchimp "Show password", header searches).
  const NAV_CHROME =
    'nav, [role="navigation"], search, [role="search"], [data-automation-id="navigationContainer"], [data-automation-id="utilityButtonBar"], [data-automation-id="utilityButtonBarSettingsMenu"], [data-automation-id="utilityMenuButton"], #settingsSelectorButton';
  const THEME_CHROME =
    /\b(display|color|colour|site|page|ui)?\s*(theme|appearance|dark\s*mode|light\s*mode|color\s*scheme|colour\s*scheme)\b/i;

  // A cookie banner's own switches ("Analytics", "Marketing cookies") and what it searches its partners with.
  const COOKIE_BOX =
    '[id*="cookie" i], [class*="cookie" i], [id*="onetrust" i], [id*="usercentrics" i], [class*="consent-banner" i], dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';
  const FORM_BOX =
    'input[type="email"], input[type="tel"], input[type="file"], input[type="date"], textarea, input[type="text"]:not([name*="search" i], [id*="search" i], [placeholder*="search" i])';

  /** The cookie banner or preferences panel a control is in: it talks of cookies and holds none of a form's boxes. */
  function cookieBox(el) {
    for (let box = closestAcross(el, COOKIE_BOX); box; box = closestAcross(parentOf(box), COOKIE_BOX)) {
      if (/^(html|body|form|main)$/.test(box.localName) || box.querySelector(FORM_BOX)) return null;
      if (/\bcookies?\b/i.test((box.textContent || '').slice(0, 3000))) return box;
    }
    return null;
  }

  function isUiChrome(el, kind) {
    if (closestAcross(el, NAV_CHROME)) return true;
    // Teamtailor's and OneTrust's cookie preferences: ticking one is an answer to the site, not to the application.
    if ((kind === 'checkbox' || kind === 'radio') && cookieBox(el)) return true;
    const inHeader = closestAcross(el, 'header, [role="banner"]');
    if (inHeader) {
      if (kind === 'combo' || kind === 'combobox' || kind === 'checkbox' || kind === 'radio') return true;
      if (el.localName === 'input') {
        const name = (el.getAttribute('name') || '').toLowerCase();
        const hint = `${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-label') || ''}`.trim();
        if (/^(search|q|s|query|keyword)$/.test(name) || /^search\b/i.test(hint)) return true;
      }
    }
    if (closestAcross(el, 'footer, [role="contentinfo"], aside, [role="complementary"]')) {
      if (kind === 'radio' || kind === 'checkbox' || kind === 'combo') {
        const group = closestAcross(el, 'fieldset, [role="radiogroup"], [role="group"], form');
        const info = [
          el.getAttribute('name'),
          el.getAttribute('aria-label'),
          group ? group.getAttribute('aria-label') : '',
          group && group.localName === 'fieldset' ? fieldsetTitle(group) : '',
        ].join(' ');
        if (THEME_CHROME.test(info)) return true;
      }
    }
    if (kind === 'checkbox') {
      const lbl = normalize(
        explicitLabel(el) ||
          el.getAttribute('aria-label') ||
          nextText(el) ||
          (el.localName !== 'input' ? textOf(el) : ''),
      );
      if (/^(show|hide|reveal)( my)? passwords?$/.test(lbl)) return true;
      if (/^(show|hide)$/.test(lbl)) {
        const scope = el.form || closestAcross(el, 'fieldset, section, form') || parentOf(parentOf(el));
        if (scope && scope.querySelector && scope.querySelector('input[type="password"]')) return true;
      }
    }
    return false;
  }

  // Interactive readonly inputs: Flatpickr, Air/Bootstrap/MUI/Ant/Element datepickers and dropdown triggers.
  const READONLY_WIDGET_ANCESTOR =
    '.flatpickr-wrapper, .react-datepicker-wrapper, .react-datepicker__input-container, .ant-picker, .el-date-editor, .datepicker, .air-datepicker, [class*="datepicker" i], [class*="date-picker" i], [class*="calendar" i]';
  const READONLY_WIDGET_CLASS = /\b(flatpickr-input|hasDatepicker|datepicker|date-picker|air-datepicker)\b/i;

  function isReadonlyWidget(el, kind) {
    if (kind === 'date' || kind === 'month' || vCalendar(el)) return true;
    if (el.hasAttribute('aria-haspopup') || el.hasAttribute('data-datepicker') || el.hasAttribute('data-flatpickr'))
      return true;
    if (READONLY_WIDGET_CLASS.test(String(el.className || ''))) return true;
    return !!closestAcross(el, READONLY_WIDGET_ANCESTOR);
  }

  let givenLists = new Map(); // what the page's own data says its lists offer: id → { options, multiple }

  /**
   * What the page keeps about its questions (a Greenhouse board's `jobPost`, which the background reads from it before
   * a fill): the lists it asks with, by the id of the box that opens each. DRW asks seventeen that way ("Please rate
   * your skill level in C++."), and opening every one only to read it is a page that flickers.
   */
  function takeLists(post) {
    const lists = new Map();
    const add = (id, options, multiple) => {
      const texts = (options || []).map((o) => cleanLabel(String(o.label || o.name || ''), 200)).filter(Boolean);
      // A long list (countries, universities) is searched by typing the answer, never read through.
      if (id && texts.length && texts.length <= 150)
        lists.set(bareId(id), { options: texts.map((text) => ({ text, value: text })), multiple });
    };
    const asked = ((post && post.eeoc_sections) || []).flatMap((part) => part.questions || []);
    for (const f of ((post && post.questions) || []).concat(asked).flatMap((q) => q.fields || []))
      add(f.name, f.values, /multi_select/.test(f.type));
    const survey = post && post.demographic_questions;
    for (const q of (survey && survey.questions) || [])
      add(q.id, q.answer_options, !!q.answer_type && q.answer_type.key === 'MULTI_SELECT');
    givenLists = lists;
  }

  /** "question_68391212[]", a list that takes several, by its number alone. */
  const bareId = (id) => String(id).replace(/\[\]$/, '');

  /** Also read the group. A disabled optgroup disables its options even when option.disabled is false. */
  function selectOptions(list) {
    // What a list that must be answered shows before it is ("Job Applying For" at Ensis Partners) is no answer to it.
    const must = !list.multiple && (list.required || list.getAttribute('aria-required') === 'true');
    const unset = (o, i) => i === 0 && must && o.getAttribute('value') === '';
    return Array.from(list.options, (o, i) => ({
      text: o.text,
      value: o.value,
      disabled:
        o.matches(':disabled, [aria-disabled="true"]') || !!o.closest('optgroup[aria-disabled="true"]') || unset(o, i),
      group: o.parentElement?.localName === 'optgroup' ? o.parentElement.label : '',
    }));
  }

  const disabledChoice = (el) => !!el.disabled || !!closestAcross(el, '[disabled], [aria-disabled="true"]');

  function visibleChoice(el) {
    return (
      inSight(el, { ignoreOpacity: true }) ||
      labelsOf(el).some((l) => inSight(l)) ||
      ((shown(el) || (el.getAttribute('aria-label') && el.parentElement?.matches('[onclick], [role="button"]'))) &&
        inSight(el.parentElement))
    );
  }

  /** What a control is part of that isn't the form: the page behind a dialog, a CAPTCHA, the site's own (see whyNot). */
  function placeOf(el, kind) {
    const off = closestAcross(el, 'fieldset[disabled], [inert]');
    if (off) return off.hasAttribute('inert') ? 'inert' : 'disabled';
    if (closestAcross(el, '[data-jtf-ui]')) return 'ours';
    // A CAPTCHA (its "I'm not a robot" box, an image CAPTCHA's answer) is never filled.
    if (JTF.flow && JTF.flow.inCaptcha(el)) return 'captcha';
    return isUiChrome(el, kind) ? 'chrome' : null;
  }

  /**
   * Why a control isn't one to fill now, or null when it is: 'disabled', 'inert' (the page behind an open dialog),
   * 'ours' (JobToFill's own card), 'captcha', 'chrome' (the site's search, navigation or theme switch), 'part' (a
   * widget's own: its hidden <select>, the native box behind a styled one), 'readonly', 'trap' (a honeypot) or
   * 'hidden'. The page map says it of every control the fill leaves alone (content/census.js).
   */
  function whyNot(el, kind, includeDisabled = false) {
    if (!includeDisabled && (el.disabled || el.getAttribute('aria-disabled') === 'true')) return 'disabled';
    const why = once(`why ${kind}`, el, () => reasonNot(el, kind));
    // A choice can be greyed out with the box around it.
    const choice =
      !includeDisabled && (kind === 'radio' || kind === 'checkbox') && (!why || /^(part|hidden)$/.test(why));
    return choice && disabledChoice(el) ? 'disabled' : why;
  }

  /** whyNot for a control that isn't greyed out. */
  function reasonNot(el, kind) {
    const place = placeOf(el, kind);
    if (place) return place;
    if (kind === 'file') return null;
    if (kind === 'text' && isCompanionInput(el)) return 'part';
    if (isTrap(el)) return 'trap';
    if (kind === 'radio' || kind === 'checkbox') {
      // The hidden input behind an ARIA widget (Radix, Ashby's Yes/No) is a shim: use the widget.
      if (!isAriaChoice(el) && isShim(el) && hasRealAriaChoice(el.parentElement)) return 'part';
      // A visible form alone doesn't make its hidden routing flags (Jane Street's position and city) choices.
      return visibleChoice(el) ? null : 'hidden';
    }
    if (kind === 'combobox') return inSight(el, { ignoreOpacity: true }) || inSight(el.parentElement) ? null : 'hidden';
    // An empty MUI X date keeps its "MM/DD/YYYY" see-through under the label until the field has focus.
    if (el.matches(SEGMENT)) return !ariaHidden(el) && inSight(el, { ignoreOpacity: true }) ? null : 'hidden';
    const isReadOnly =
      el.readOnly || ((el.localName === 'input' || el.localName === 'textarea') && el.hasAttribute('readonly'));
    if (isReadOnly && !isReadonlyWidget(el, kind)) return 'readonly';
    if (ariaHidden(el)) return 'hidden';
    // The <select> a widget stands in for (choices.js, select2…) is filled through the widget.
    if (kind === 'select' && isStandIn(el)) return 'part';
    // A <select> made transparent and laid over what shows its choice (react-phone-number-input's country, over the
    // flag) is what a person clicks.
    if (kind === 'select') return inSight(el, { ignoreOpacity: true }) && inSight(el.parentElement) ? null : 'hidden';
    return inSight(el) || inSight(faceOf(el)) ? null : 'hidden';
  }

  const isUsable = (el, kind, includeDisabled) => !whyNot(el, kind, includeDisabled);

  /**
   * A form's dropdown built as a menu button: "Select an option" opening role="menuitemradio" / "menuitemcheckbox"
   * choices (Teamtailor's University and Degree Classification questions, whose real radios are hidden). A site's
   * navigation or account menu is not one.
   */
  function isChoiceMenu(el) {
    if (el.getAttribute('aria-haspopup') !== 'menu' || !closestAcross(el, 'form, fieldset')) return false;
    const ids = (el.getAttribute('aria-controls') || '').split(/\s+/).filter(Boolean);
    const menu = ids.map((id) => byId(el, id)).find(Boolean) || el.nextElementSibling;
    return (
      !!menu &&
      menu.matches('[role="menu"]') &&
      !!menu.querySelector('[role="menuitemradio"], [role="menuitemcheckbox"]')
    );
  }

  /**
   * The hidden <select> a form's menu button sets (BambooHR's "Country United States" button, aria-haspopup="true" and
   * since then "listbox", whose menu of role="menuitem" rows is only made when it opens): the button's widget holds it and nothing else
   * a person fills. It carries the <label for> and the chosen id, but no option text. Null for any other button.
   */
  function menuSelectOf(el) {
    if (
      !/^(true|menu|listbox)$/.test(popupOf(el)) ||
      !el.matches('button, [role="button"]') ||
      !closestAcross(el, 'form')
    )
      return null;
    for (let a = parentOf(el), i = 0; a && i < 4; a = parentOf(a), i++) {
      const others = within(a, `${COUNTED_SELECTOR}, [aria-haspopup]`).some(
        (c) => c !== el && c.localName !== 'select' && isVisible(c),
      );
      if (others) return null;
      const select = within(a, 'select').find((s) => !isVisible(s));
      if (select) return select;
    }
    return null;
  }

  /* -------------------------------------------------- hidden, and what shows it */

  /** The outermost box that keeps a hidden element out of sight: the closed section, the folded panel, or itself. */
  function hiddenBox(el) {
    const gone = (n) =>
      typeof n.checkVisibility === 'function'
        ? !n.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        : !shown(n);
    let box = el;
    if (gone(el)) {
      const body = bodyOf(el);
      for (let p = parentOf(el); p && p !== body && gone(p); p = parentOf(p)) box = p;
      return box;
    }
    return clippedBy(el) || closestAcross(el, '[aria-hidden="true"]') || el;
  }

  // What points at the section it opens: ARIA's own way, GOV.UK's radios (data-aria-controls), Bootstrap's collapse.
  const OPENS =
    '[aria-controls], [data-aria-controls], [data-target^="#"], [data-bs-target^="#"], [href^="#"][data-toggle], [href^="#"][data-bs-toggle], [href^="#"][role="tab"]';
  const FOLDS =
    ':is(button, a, summary, [role="button"], h1, h2, h3, h4, h5, h6)[aria-expanded="false"]:not([role="combobox"], [aria-haspopup], [aria-owns])';
  const OPENS_ATTRS = ['aria-controls', 'data-aria-controls', 'data-target', 'data-bs-target', 'href'];
  // An attribute that says when its element shows (data-show-if="visa=Yes", data-depends-on="visa", x-show="visa ==
  // 'yes'"), and what goes with it (data-depends-value="Yes").
  const CONDITION =
    /(show|visible|display|depend|condition|reveal|trigger|when|logic|controlled|parent-?(field|question)|-if$|^(ng|x|v)-(show|if|hide)$)/i;

  /** Per scan: the elements that open a section, by its id; and the page's named controls, by name and id. */
  function openers(doc, controls) {
    if (scanCache.openers) return scanCache.openers;
    const byTarget = new Map();
    const roots = [doc, ...scanCache.shadowRoots];
    for (const r of roots)
      for (const el of r.querySelectorAll(OPENS))
        for (const attr of OPENS_ATTRS)
          for (const id of (el.getAttribute(attr) || '').split(/\s+/)) {
            const key = id.replace(/^#/, '');
            if (key && !byTarget.has(key)) byTarget.set(key, el);
          }
    const byName = new Map();
    for (const c of controls) for (const n of [c.name, c.id]) if (n && typeof n === 'string') byName.set(n, c);
    return (scanCache.openers = { byTarget, byName });
  }

  const saysYesNo = (t) => /^(yes|no|other)\b/.exec(t);

  /**
   * What the page itself says will show a hidden box: { el, answer } (a control, and which answer when the page says
   * it), { el } (a tab, a "Show more" button, a closed <details>'s summary), or null. `before` is the field just above
   * the box, for a follow-up that names its answer ("If yes, please give details").
   */
  function revealerOf(box, doc, controls, before) {
    const folded = box.closest('details:not([open])');
    if (folded && folded !== box) return { el: folded.querySelector('summary') || folded };
    const { byTarget, byName } = openers(doc, controls);
    const opener = box.id && byTarget.get(box.id);
    if (opener && !containsAcross(box, opener)) return { el: opener, answer: answerOf(opener) };
    const tab = box.getAttribute('role') === 'tabpanel' && byId(box, box.getAttribute('aria-labelledby'));
    if (tab) return { el: tab };
    // A button or heading that folds what comes after it, with nothing that says so (an accordion's header).
    const head = box.previousElementSibling;
    const fold = head && (head.matches(FOLDS) ? head : head.querySelector(FOLDS));
    if (fold && !controls.includes(fold)) return { el: fold };
    const said = Array.from(box.attributes).filter((a) => CONDITION.test(a.name) && !/^(aria-|on)/.test(a.name));
    if (said.length) {
      const words = said.flatMap((a) => a.value.match(/[\w\-[\]]+/g) || []);
      const name = words.find((w) => byName.has(w) && !containsAcross(box, byName.get(w)));
      if (name) {
        const others = new Set(words.filter((w) => w !== name).map(normalize));
        return { el: byName.get(name), answer: answerAmong(byName.get(name), controls, others) };
      }
    }
    // "If yes, please give details" straight after a Yes/No question.
    const follow = before && normalize(visibleLess(box)).match(/^if (yes|no|other|so)\b/);
    if (follow && before.desc.options) {
      const wanted = follow[1] === 'so' ? 'yes' : follow[1];
      const option = before.desc.options.find((o) => (saysYesNo(normalize(o.text)) || [])[0] === wanted);
      if (option) return { el: before.el, answer: option.text };
    }
    return null;
  }

  /** A hidden box's first words, whatever hides it. */
  const visibleLess = (box) => (box.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);

  /** The answer a radio or checkbox stands for, when that is what opens a section. */
  const answerOf = (el) => (/^(radio|checkbox)$/.test(el.type || el.getAttribute('role') || '') ? optionLabel(el) : '');

  /** Which of a control's answers the words name: its option's value or text. */
  function answerAmong(el, controls, words) {
    if (el.localName === 'select') {
      const o = Array.from(el.options).find((x) => words.has(normalize(x.value)) || words.has(normalize(x.text)));
      return o ? o.text : '';
    }
    const group = el.type === 'radio' ? controls.filter((c) => c.type === 'radio' && c.name === el.name) : [el];
    const hit = group.find((c) => words.has(normalize(c.value)) || words.has(normalize(optionLabel(c))));
    return hit ? optionLabel(hit) : '';
  }

  /**
   * What answering a field shows that is in the page already, on its descriptor: `reveals: [{ answer, count }]`, the
   * answer ('' when the page doesn't say which) and how many hidden controls wait on it. Only what the page itself says
   * (see revealerOf); nothing is filled for it, and a field without `reveals` can still draw new ones.
   */
  function noteReveals(fields, hidden, doc, controls) {
    const boxes = new Map();
    for (const h of hidden) {
      h.box = hiddenBox(h.el);
      if (!boxes.has(h.box)) boxes.set(h.box, { by: revealerOf(h.box, doc, controls, fields[h.after - 1]), held: [] });
      const b = boxes.get(h.box);
      h.by = b.by;
      b.held.push(h.el);
    }
    for (const { by, held } of boxes.values()) {
      const field = by && fields.find((f) => f.el === by.el || f.members.includes(by.el));
      if (!field) continue;
      by.field = field;
      const units = new Set(held.map((el) => (el.type === 'radio' && el.name) || el));
      (field.desc.reveals = field.desc.reveals || []).push({ answer: by.answer || '', count: units.size });
    }
  }

  // What isControl() can say yes to, for the browser to sort through first.
  const MAYBE_CONTROL = `${CONTROL_SELECTOR}, [aria-haspopup]`;

  /** Is this one of the controls the fill works on. */
  const isControl = (el) =>
    el.matches(CONTROL_SELECTOR) || isChoiceMenu(el) || !!menuSelectOf(el) || (el.localName === 'body' && isEditor(el));

  function collectControls(rootNode, out, selector) {
    const doc = rootNode.ownerDocument || rootNode;
    const start = rootNode.nodeType === 9 ? rootNode.documentElement : rootNode;
    if (!start || !doc || typeof doc.createTreeWalker !== 'function') return out;
    const labelMap = scanCache ? new Map() : null;
    const idCounts = scanCache ? new Map() : null;
    if (scanCache) {
      scanCache.labelMap.set(rootNode, labelMap);
      scanCache.idCounts.set(rootNode, idCounts);
    }
    const walker = doc.createTreeWalker(start, NodeFilter.SHOW_ELEMENT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (scanCache) {
        if (n.id) idCounts.set(n.id, (idCounts.get(n.id) || 0) + 1);
        if (n.localName === 'label') {
          const f = n.getAttribute('for');
          if (f) {
            let list = labelMap.get(f);
            if (!list) labelMap.set(f, (list = []));
            list.push(n);
          }
        }
      }
      if (n.matches && ((n.matches(MAYBE_CONTROL) && isControl(n)) || (selector && n.matches(selector)))) out.push(n);
      const shadow = shadowOf(n);
      if (shadow) {
        if (scanCache) {
          scanCache.hasShadow = true;
          scanCache.shadowRoots.add(shadow);
        }
        collectControls(shadow, out, selector);
      }
    }
    // An old editor's frame, editable as a whole without a word in its markup.
    if (rootNode === doc && doc.designMode === 'on' && doc.body && isEditor(doc.body) && !out.includes(doc.body))
      out.unshift(doc.body);
    return out;
  }

  // Wrapped ARIA radios without a radiogroup. Stop at the first set of siblings so that a section
  // with two separate Yes/No questions does not become a single four-option group.
  function radioScope(el) {
    const explicit = closestAcross(el, '[role="radiogroup"]');
    if (explicit) return explicit;
    const owner = closestAcross(el, 'fieldset, [role="group"]');
    if (!owner) return parentOf(el);
    for (let a = parentOf(el); a; a = parentOf(a)) {
      const controls = countedIn(a);
      if (controls.some((c) => c.getAttribute('role') !== 'radio')) break;
      if (controls.length > 1) return a;
      if (a === owner) break;
    }
    return parentOf(el);
  }

  function ariaMembers(el, kind) {
    let list;
    if (el.matches(TOGGLE)) list = pressedGroup(el);
    else if (el.matches(DRAWN)) list = Array.from(el.parentElement.parentElement.querySelectorAll(DRAWN));
    else {
      const role = el.getAttribute('role');
      // Google Forms groups multi-select [role="checkbox"] options under [role="list"] (never an outer page-wide list
      // that also holds other question controls).
      let group = role === 'radio' ? radioScope(el) : closestAcross(el, '[role="group"], [role="list"], fieldset');
      if (group && group.getAttribute('role') === 'list') {
        const all = countedIn(group);
        const same = all.filter((c) => c.getAttribute('role') === role);
        const others = all.filter((c) => c.getAttribute('role') !== role);
        // Google Forms places the "Other" checkbox's inline text input inside the same [role="list"].
        const onlyOtherText =
          others.length <= 1 &&
          others.every((c) => c.localName === 'input' && (c.getAttribute('type') || 'text').toLowerCase() === 'text');
        if (same.length < 2 || same.length > 30 || !onlyOtherText) group = null;
      }
      const scope = group || parentOf(el);
      list = scope ? Array.from(scope.querySelectorAll(`[role="${role}"]`)) : [el];
      if (role === 'radio') list = list.filter((m) => radioScope(m) === scope);
      if (!group && list.length > 12) list = [el];
    }
    return list.filter((m) => isUsable(m, kind, true));
  }

  /** Radios with no name (Gem's React forms): the group is the smallest wrapper holding several of them. */
  function namelessRadios(el) {
    let a = parentOf(el);
    for (let i = 0; a && i < 5; i++, a = parentOf(a)) {
      const list = Array.from(a.querySelectorAll('input[type="radio"]')).filter((m) => !m.name && m.form === el.form);
      if (list.length > 1) return list.filter((m) => isUsable(m, 'radio', true));
      if (a.matches('fieldset, form, [role="radiogroup"]')) break;
    }
    return [el];
  }

  /**
   * Checkboxes whose labels read as separate statements ("I agree…") rather than one question's options: one over
   * 120 characters, or half of them over 60. One longish option ("Job Board (e.g., Indeed, Built In, AngelList, …)")
   * doesn't make a list statements, nor does a Yes beside a No however long it runs (Redgate's "Yes (If yes, please
   * specify the type of visa or work authorisation you would require in the box below)" and "No").
   */
  function statements(controls) {
    const labels = controls.map((c) => optionLabel(c).trim());
    if (labels.some((t) => /^yes\b/i.test(t)) && labels.some((t) => /^no\b/i.test(t))) return false;
    if (
      labels.some((t) =>
        /^(i (agree|confirm|consent|accept|acknowledge)|keep me|send me|subscribe|join our)\b/i.test(t),
      )
    )
      return true;
    const lengths = labels.map((t) => t.length);
    return lengths.some((n) => n > 120) || lengths.filter((n) => n > 60).length * 2 >= lengths.length;
  }

  // A name shared by two checklists ("answers[]") belongs to each question separately. Native radios, in
  // contrast, are mutually exclusive by name across their entire form, including controls linked by form="…".
  const checkboxScope = (el) =>
    closestAcross(el, 'fieldset, [role="group"][aria-label], [role="group"][aria-labelledby]');

  /** The native box inside an ARIA one that wraps it (Workable's <div role="checkbox"><input aria-hidden="true">): the field. */
  const nativeIn = (c) =>
    (c.localName !== 'input' && isAriaChoice(c) && c.querySelector('input[type="checkbox"]')) || c;

  /** Only boxes from this question and form can be other options of the same checklist. */
  function sameChecklist(controls, el) {
    const scope = checkboxScope(el);
    return controls.every(
      (c) => c.localName === 'input' && c.type === 'checkbox' && c.form === el.form && checkboxScope(c) === scope,
    );
  }

  /**
   * Ungrouped Yes/No checkbox pairs inside a non-fieldset question wrapper (JazzHR's screening questions: two
   * <input type="checkbox"> with distinct names labelled "Yes" and "No" under one question div).
   */
  function yesNoCheckboxes(el) {
    if (!/^(yes|no)\b/i.test(optionLabel(el).trim())) return null;
    const body = bodyOf(el);
    for (let a = parentOf(el), i = 0; a && a !== body && a.localName !== 'form' && i < 4; a = parentOf(a), i++) {
      const controls = countedIn(a).map(nativeIn);
      if (controls.length < 2) continue;
      if (controls.length > 2) return null;
      if (!sameChecklist(controls, el)) return null;
      const labels = controls.map((c) => optionLabel(c).trim());
      if (labels.some((t) => /^yes\b/i.test(t)) && labels.some((t) => /^no\b/i.test(t)))
        return controls.filter((m) => isUsable(m, 'checkbox', true));
      return null;
    }
    return null;
  }

  /** The text of a <label for> that names a container rather than a control (Ant Design's Form.Item over a group). */
  function containerLabel(node) {
    if (!node || !node.id) return '';
    const rootNode = node.getRootNode && node.getRootNode();
    const label = labelsForId(rootNode, node.id)[0];
    return label ? cleanLabel(textOf(label)) : '';
  }

  /**
   * A container that starts with its question, then holds nothing but nameless checkboxes (Aluna's "What's your
   * cumulative GPA?" over MUI checkboxes "4", "3.51 to 3.99"…).
   */
  function questionFirst(a) {
    const first = a.firstElementChild;
    if (!first || first.matches(COUNTED_SELECTOR) || first.querySelector(COUNTED_SELECTOR)) return false;
    const q = cleanLabel(textOf(first), 300);
    const controls = countedIn(a);
    return (
      !!q &&
      q.length <= 300 &&
      controls.length >= 2 &&
      controls.every((c) => c.localName === 'input' && c.type === 'checkbox' && !c.name)
    );
  }

  /**
   * A titled fieldset or ARIA group may name each option individually (Ashby). Nameless checkboxes can also
   * share a heading or a label pointing to their wrapper (Ant Design).
   */
  function labelledCheckboxes(el) {
    const scope = checkboxScope(el);
    let a = parentOf(el);
    // Gem's sit four wrappers below their question ("If you have held a U.S. security clearance in the past, what
    // clearance level have you held?" over "Confidential", "Secret"…); a wrapper holding other fields ends the search.
    for (let i = 0; a && i < 6; i++, a = parentOf(a)) {
      const titled = a === scope && (fieldsetTitle(a) || explicitLabel(a) || a.getAttribute('aria-label'));
      const all = countedIn(a).map(nativeIn);
      // The last choice of a titled list may come with a box to say it in (SurveyMonkey's "Other (please specify)").
      const last = all[all.length - 1];
      const controls = titled && all.length > 3 && isSayIt(last, all[all.length - 2]) ? all.slice(0, -1) : all;
      if (!sameChecklist(controls, el)) return null;
      if (!titled && (el.name || (a.getAttribute('role') !== 'group' && !containerLabel(a) && !questionFirst(a)))) {
        if (a === scope || a.localName === 'form') break;
        continue;
      }
      if (controls.length < 2 || statements(controls)) return null;
      // A repeated name already defines a checklist. A neighbouring single box cannot claim its members again.
      const names = controls.map((c) => c.name).filter(Boolean);
      if (new Set(names).size !== names.length) return null;
      return controls.filter((m) => isUsable(m, 'checkbox', true));
    }
    return null;
  }

  /** Is `box` the text box a list's "Other (please specify)" (`choice`) is said in? */
  const isSayIt = (box, choice) =>
    box.localName === 'input' &&
    /^(text)?$/.test(box.getAttribute('type') || '') &&
    choice.type === 'checkbox' &&
    /\bother\b/i.test(optionLabel(choice));

  /**
   * The nameless boxes among a list's named ones: Lever's pronouns, ten name="pronouns" boxes and a "Custom" without
   * one. Only where the list's own wrapper holds nothing else.
   */
  function withNameless(named, el) {
    if (named.length < 3) return named;
    // …but for the box "Custom" is said in, which is only shown once it is ticked.
    const within = countedIn(commonAncestor(named)).map(nativeIn);
    const all = within.filter((c) => c.type !== 'text');
    if (within.length - all.length > 1) return named;
    const extra = all.filter((c) => !named.includes(c));
    return extra.length === 1 && sameChecklist(all, el) && !extra[0].name && isUsable(extra[0], 'checkbox', true)
      ? all.filter((c) => named.includes(c) || c === extra[0])
      : named;
  }

  function groupMembers(el) {
    if (isAriaChoice(el)) return ariaMembers(el, kindOf(el));
    if (el.type === 'radio' && !el.name) return namelessRadios(el);
    if (el.type === 'checkbox' && !el.name) return labelledCheckboxes(el) || yesNoCheckboxes(el) || [el];
    const scope = (el.getRootNode && el.getRootNode()) || el.ownerDocument;
    const type = el.type;
    const selector = `input[type="${type}"][name="${CSS.escape(el.name)}"]`;
    const fs = type === 'checkbox' && checkboxScope(el);
    const named = Array.from(scope.querySelectorAll(selector)).filter(
      (m) => m.form === el.form && (type !== 'checkbox' || checkboxScope(m) === fs) && isUsable(m, type, true),
    );
    if (type === 'checkbox' && named.length <= 1) {
      // Ashby names each box after its option, so the same option under two questions shares a name (Redgate's
      // "Ethnicity" in its equality form and again in its diversity survey, "Prefer not to say" under every question):
      // a name held by one box in its fieldset names an option, and the other boxes are other questions'.
      return (fs && labelledCheckboxes(el)) || yesNoCheckboxes(el) || named;
    }
    return type === 'checkbox' ? withNameless(named, el) : named;
  }

  function safeHostname(el) {
    try {
      const win = (el && el.ownerDocument && el.ownerDocument.defaultView) || root;
      return (win && win.location && win.location.hostname) || '';
    } catch (err) {
      return '';
    }
  }

  function formIndexOf(el) {
    const form = (el && el.form) || closestAcross(el, 'form');
    if (!form) return null;
    if (scanCache && scanCache.formIndex && scanCache.formIndex.has(form)) return scanCache.formIndex.get(form);
    const doc = form.ownerDocument || (el && el.ownerDocument);
    if (!doc) return null;
    const forms = doc.forms && doc.forms.length ? Array.from(doc.forms) : Array.from(doc.querySelectorAll('form'));
    const idx = forms.indexOf(form);
    return idx >= 0 ? idx : null;
  }

  function describe(el, kind, members) {
    const editor = isEditor(el);
    const source = editor ? editorSource(el) : null;
    if (editor && el.localName === 'body') {
      // Asked from outside its frame: by its textarea's label, or by what is written around the frame.
      const box = source || frameAround(el);
      return Object.assign(describe(box, kind, [box]), { inputType: 'textarea' });
    }
    const s = {};
    // The question and note over a dropdown that only says "Select one" (see headingBefore).
    let asked = null;
    const acRaw = (el.getAttribute('autocomplete') || '').toLowerCase();
    const docEl = (el.ownerDocument && el.ownerDocument.documentElement) || null;
    const langHolder = closestAcross(el, '[lang]') || docEl;
    const desc = {
      kind,
      inputType:
        el.localName === 'input'
          ? (el.getAttribute('type') || 'text').toLowerCase()
          : editor
            ? 'textarea'
            : el.localName,
      formIndex: formIndexOf(el),
      autocomplete: acRaw,
      autocompleteTokens: acRaw.trim() ? acRaw.trim().split(/\s+/).filter(Boolean) : [],
      maxLength: el.maxLength > 0 ? el.maxLength : 0,
      // Some forms put their only prompt in aria-placeholder or data-placeholder, even on native text boxes.
      placeholderRaw:
        el.getAttribute('placeholder') ||
        (editor || /^(text|textarea|email|url|tel|number|combobox)$/.test(kind)
          ? el.getAttribute('aria-placeholder') || el.getAttribute('data-placeholder') || ''
          : ''),
      // The page's language and site, for formats it doesn't spell out (day or month first).
      lang: (langHolder && langHolder.getAttribute && langHolder.getAttribute('lang')) || '',
      host: safeHostname(el),
      // A box that opens a calendar (aria-haspopup="dialog") takes a whole date.
      popup: popupOf(el),
      // Marked required (Lever's "✱"): Woven by Toyota's "I have read this" is then a notice to acknowledge.
      required: isRequired({ el, kind, members }, true),
      options: null,
      signals: s,
    };
    // A date in parts takes them in its own order, whatever the page's language: its format stands in for a placeholder.
    const parts = kind === 'date' && el.localName !== 'input' ? dateSegments(el) : null;
    if (parts) desc.placeholderRaw = partsFormat(parts);
    if (kind === 'radio' || kind === 'checkboxes') {
      const shared = sharedQuestion(members);
      s.question = groupQuestion(members, shared);
      s.name = el.getAttribute('name') || '';
      desc.options = members.map((m, i) => ({
        text: cleanLabel(optionLabel(m, shared?.options[i]), 200),
        value: optionValue(m),
        disabled: disabledChoice(m),
      }));
    } else {
      const combo = kind === 'combo' || kind === 'combobox';
      const native = combo ? standsFor(el) : null;
      const held = kind === 'combo' ? menuSelectOf(el) : null;
      // A dropdown widget is labelled by the <label> of the <select> it stands in for (select2, chosen, Choices), or
      // of the one it sets (BambooHR).
      s.label =
        (source && explicitLabel(source)) ||
        explicitLabel(el, combo) ||
        cleanLabel(widgetLabel(el)?.textContent) ||
        (native || held ? explicitLabel(native || held) : '');
      s.aria = el.getAttribute('aria-label') || '';
      if (kind === 'file') for (const key of ['label', 'aria']) s[key] = uploadName(s[key]);
      // Web component host aria-label when this control is the sole control inside an open shadow root.
      if (!s.aria && !s.label && el.getRootNode) {
        const r = el.getRootNode();
        if (r && r.host && countedIn(r).length <= 1) s.aria = r.host.getAttribute('aria-label') || '';
      }
      // intl-tel-input names its button "Change country for phone number, currently selected United States (+1)":
      // strip the current selection so the classifier sees the phone country picker label cleanly. Newer ones say only
      // "Change country" (SMBC's), which is still the number's code, not where you live.
      if (isItiCountryButton(el) && s.aria)
        s.aria = s.aria
          .replace(/,\s*(currently\s+)?selected\b.*$/i, '')
          .trim()
          .replace(/^change country$/i, '$& for phone number');
      // BambooHR names its button after the label and the choice ("Country United States"): the choice is no question.
      const shown = held ? cleanLabel(visibleText(el)) : '';
      if (shown && s.aria.length > shown.length && s.aria.endsWith(shown))
        s.aria = s.aria.slice(0, -shown.length).trim();
      s.placeholder = desc.placeholderRaw;
      s.name = el.getAttribute('name') || '';
      s.id = el.id || '';
      s.title = el.getAttribute('title') || '';
      if (kind === 'textarea')
        for (const key of ['label', 'aria', 'title']) if (EDITOR_NAME.test(normalize(s[key]))) s[key] = '';
      if (TEXT_PROMPT.test(normalize(s.label).replace(/ (required|optional)$/, ''))) s.label = '';
      // A dropdown labelled only "Select one" (Revolut's), or empty inside a <fieldset><legend> (Workday LBG f24),
      // or named after what it shows (Workday's " Select One Required" / " No Required"), gets its question from its
      // fieldset legend or the heading before it.
      const rawOwn = s.label || s.aria;
      const own = normalize(rawOwn).replace(/ (required|optional)$/, '');
      const bare = combo && (BARE_CHOICE.test(own) || GENERIC_ARIA.test(own));
      const showsOnly = combo && !!own && !held && own === normalize(visibleText(el));
      asked =
        bare || showsOnly || (combo && !own)
          ? legendAsked(el) || (bare || (combo && !own) ? headingBefore(el) : null)
          : null;
      if (asked) {
        // "Select One" is the list's prompt; a choice it shows ("Bachelor Degree") is an answer, never a hint.
        s.placeholder = bare ? rawOwn : '';
        s.label = '';
        s.aria = '';
        s.question = asked.question;
      } else if (s.aria && isGenericAria(s.aria)) {
        // Rippling's aria-label="Select" / "Search" / "textbox" must not block contextLabel / clusterLabel.
        if (!s.placeholder) s.placeholder = s.aria;
        s.aria = '';
      }
      if (kind === 'checkbox' && !s.label) s.label = nextText(el);
      // A lone box that only says "Yes" answers the words over it (Lever: "Are you in your penultimate or final year of
      // university?" over one box).
      const bareYes = kind === 'checkbox' && /^(yes|no|true|n ?a)$/.test(normalize(s.label || s.aria));
      const vl = combo ? valueList(el) : null;
      // A box inside a value list ("Please specify *" after "Other..."): what the list asks, for an answer it lacked.
      const owner = !vl && !s.label && !s.aria ? insideValueList(el) : null;
      if (owner) {
        s.question = contextLabel(owner.root, new Set([owner.root]));
        s.label = 'If other, please specify';
      }
      // A widget standing in for a <select> (chosen) is read from outside: never its menu's options.
      let around = vl ? vl.root : el;
      if (native) while (around.parentElement && !around.parentElement.contains(native)) around = around.parentElement;
      if (!s.label && !s.aria && !asked) s.nearby = contextLabel(around, new Set([around])) || drawnOver(el);
      const unit = normalize(s.label || s.nearby || '');
      if (/^(day|month|year)\b/.test(unit) && unit.split(' ').length <= 4) {
        const q = datePartsQuestion(el);
        if (q) s.question = q;
      }
      const cluster = ((!s.label && !s.aria) || bareLabel(el)) && kind !== 'checkbox' ? clusterInfo(el) : null;
      const group = groupLabel(el) || (kind === 'file' ? jobviteUploadLabel(el) : '') || (cluster ? cluster.label : '');
      // A legend already read as the question (legendAsked) is no context besides.
      if (group && normalize(group) !== normalize(s.label || s.aria) && !(asked && asked.legend)) {
        // For an upload or a lone checkbox the group's legend is the question; elsewhere it is context. Not when the
        // upload's own label names the document and the legend doesn't: Pinpoint's "Attach Résumé / CV" in "2. Profile".
        // Nor when the legend names another one: Squarepoint's "Cover Letter" under "Resume / CV".
        const said = kind === 'file' ? documentsIn(s.label || s.aria) : [];
        const names = said.length > 0 && !said.some((d) => documentsIn(group).includes(d));
        if ((kind === 'file' || kind === 'checkbox') && !names)
          s.question = kind === 'file' ? uploadName(group) : group;
        else s.group = group;
      }
      if (bareYes && !s.question) {
        const box = labelsOf(el).find((l) => l.contains(el)) || el;
        s.question = contextLabel(box, new Set([el]), box);
      }
      // Rippling phone country picker: unlabelled (or generic "Search") picker beside <input type="tel"> under "Phone".
      if (
        combo &&
        cluster &&
        !s.label &&
        !s.aria &&
        !s.nearby &&
        isPhoneCodePartner(cluster.partner, group) &&
        /\b(phone|mobile|telephone|tel)\b/i.test(group)
      )
        s.nearby = 'Phone country code';
      if (kind === 'file' && [s.label, s.aria, s.question].every((t) => !t || isUploadBoilerplate(t))) {
        s.nearby = uploadName(uploadContext(el) || s.nearby);
        // What it is for is its question: Lidl's "CV" and "Cover letter", over two "Browse or drop a file" boxes.
        if (s.nearby && !isUploadBoilerplate(s.nearby))
          s.question = uploadName(s.nearby.replace(FORMAT_NOTE, '')) || s.nearby;
      }
      if (kind === 'checkbox') {
        if (!s.label && isAriaChoice(el)) s.label = cleanLabel(textOf(el));
        // All of the statement over it, where that is its question too (the start of it): a promise may come at its end.
        const box = labelsOf(el).find((l) => l.contains(el)) || el;
        const bare = bareYes || BARE_ACK.test(normalize(s.label || s.aria));
        const short = (s.question || '').length;
        let over = group && s.question ? groupLabel(el, WHOLE) : '';
        // Its legend no more than a heading ("Acknowledgement") over the statement: that then, with all else in the box.
        if (bare && over.length <= short) over = contextLabel(box, new Set([el]), box, WHOLE);
        if (over.length > short) desc.asks = over;
        desc.options = [{ text: s.label || s.aria || '', value: optionValue(el) }];
      }
      // A dropdown widget offers the options of the <select> it stands in for (read without opening it), and takes
      // several when that one does; one that searches its server shows them only once open.
      const list = kind === 'select' ? el : native && listsChoices(native) ? native : null;
      if (kind === 'select' || native) desc.multiple = !!(native || el).multiple;
      if (vl) {
        desc.multiple = vl.multiple;
        desc.options = vl.rows.map((r) => ({ text: cleanLabel(textOf(r), 200) || rowValue(r), value: rowValue(r) }));
      }
      if (list) desc.options = selectOptions(list);
      const given = !desc.options && (kind === 'combo' || kind === 'combobox') ? givenLists.get(bareId(el.id)) : null;
      if (given) Object.assign(desc, { options: given.options, multiple: given.multiple, given: true });
      // A <select> without a label asks in its first option (WordPress's "Job Applying For" over the programmes).
      const prompt = kind === 'select' && list.options && list.options[0];
      if (prompt && !prompt.value && !s.label && !s.aria && !s.nearby && !s.question) {
        const t = cleanLabel(prompt.textContent);
        // (Menzies' "Date of Birth" over lists that start "Day", "Month" and "Year".)
        const date = /^(day|month|year)$/i.test(t) ? datePartsQuestion(el) : '';
        if (date) s.question = date;
        if (/\p{L}{3}/u.test(t) && !placeholderish(t)) {
          s.nearby = t;
          desc.options[0].disabled = true;
        }
      }
    }
    // The heading over a "Select one" is its question, not its section: that is the one over the list of questions.
    const inSection = asked ? parentOf(asked.block) : el;
    s.section = sectionHeading(inSection);
    // Nor is a group's own legend its section ("Reading" over the radio buttons A1 to C2): that is what is over its
    // fieldset ("Languages 2", "French").
    const group = s.section && s.section === s.question ? closestAcross(el, 'fieldset') : null;
    if (group) s.section = sectionHeading(group) || s.section;
    s.sectionHelp = sectionHelp(inSection);
    // An upload that takes several files ("Resume/CV/Transcripts" on Workday) can take the letter and transcript too.
    if (kind === 'file') desc.multiple = !!el.multiple;
    s.attrs = ATTR_HINTS.map((a) => el.getAttribute(a))
      .filter(Boolean)
      .join(' ');
    s.ancestors = ancestorHints(el);
    s.describedby = describedBy(el) || (asked ? asked.help : '');
    // …and all of a list's or a tick box's: Point72's "Privacy" says what you agree to past the cut ("…to deliver
    // advertisements or direct messages…"). For what a "Yes" lets them do (matcher.consentTo), never what it is taken for.
    const note = CHOICES.has(kind) ? describedBy(el, WHOLE) : '';
    if (note.length > s.describedby.length) desc.note = note;
    // The rest of a long question read line by line: what surrounds the ask, never what the field is taken for.
    if (asked && asked.preamble) s.preamble = asked.preamble;
    if (kind === 'radio' || kind === 'checkboxes') s.preamble = s.preamble || groupNote(members, s.question);
    // A heading over a list whose note asks the question (Warburg Pincus' "Work Authorization", then "Will you now, or in
    // the future, require sponsorship to legally work in the US?"): the note's question, the heading beside it.
    const its = /^(select|combo|combobox)$/.test(kind) && s.label && !s.question ? ownNote(el) : '';
    const inNote = its && JTF.matcher && JTF.matcher.asksInNote ? JTF.matcher.asksInNote(s.label, its) : '';
    if (inNote) {
      s.question = cleanLabel(inNote, 300);
      if (s.label.length > 60) s.preamble = s.preamble || cleanLabel(s.label, WHOLE);
      else s.group = s.group || s.label;
      s.label = '';
    }
    // …and all of one too long to show whole, for the AI and for you to read beside it.
    const long = [s.question, s.label].find((t) => t && t.length > 300);
    if (long && !s.preamble) s.preamble = long;
    return desc;
  }

  /**
   * Scan a document: [{ el, kind, members, desc }] in document order. opts.rest: a list to fill with every control that
   * is no field, and why: { el, kind, why (see whyNot, or 'none': no kind the fill knows), box and by for a hidden one
   * (what hides it, what shows it: see revealerOf) }; opts.selector: what counts as a control, for more than the fill's.
   */
  function collect(doc, opts) {
    const target = doc || (typeof document !== 'undefined' ? document : null);
    if (!target || !target.documentElement) return [];
    const forms =
      target.forms && target.forms.length ? Array.from(target.forms) : Array.from(target.querySelectorAll('form'));
    const formIndex = new WeakMap();
    forms.forEach((f, i) => formIndex.set(f, i));
    scanCache = {
      visible: new WeakMap(),
      clipped: new WeakMap(),
      visibleIgnoreOpacity: new WeakMap(),
      style: new WeakMap(),
      rect: new WeakMap(),
      text: new WeakMap(),
      visibleText: new WeakMap(),
      controlCount: new WeakMap(),
      sectionInfo: new WeakMap(),
      sectionHeadCache: new WeakMap(),
      sectionHelpCache: new WeakMap(),
      idle: new WeakMap(),
      overlays: new Map(),
      standsFor: new WeakMap(),
      formIndex,
      openers: null,
      once: {},
      labelMap: new Map(),
      idCounts: new Map(),
      hasShadow: false,
      shadowRoots: new Set(),
    };
    try {
      const fields = collectFields(target, opts || {});
      docShadowRoots.set(target, new Set(scanCache.shadowRoots));
      return fields;
    } finally {
      scanCache = null;
    }
  }

  const PAY = /\b(salary|pay|wages?|compensation|remuneration|rate|earnings?|package)\b/;
  const PAID =
    /^((per|an?|every|each) )?((half )?hour|day|week|fortnight|month|year|annum)(ly)?$|^(dai|bi ?week|semi ?month)ly$|^annual(ly)?$/;

  /**
   * How often a pay is paid: a list with no words of its own right after the box for the amount, named by that one for you to
   * read (`desc.asks`), as the rules have no answer for it (Breezy's "Hourly / Weekly / Monthly / Yearly" after "Desired
   * Salary *": VetsEZ, Voltility).
   */
  function nameThePeriod(field, before) {
    const { desc, el, kind } = field;
    const s = desc.signals;
    if (kind !== 'select' || s.label || s.aria || s.nearby || s.question || s.title || !before) return;
    const listed = desc.options.filter((o) => o.value && o.text);
    if (listed.length < 2 || !listed.every((o) => PAID.test(normalize(o.text)))) return;
    if (el.previousElementSibling !== before.el || !/^(text|number)$/.test(before.kind)) return;
    const amount = JTF.matcher ? JTF.matcher.questionText(before.desc) : '';
    if (PAY.test(normalize(amount))) desc.asks = `${amount}: how often`;
  }

  function collectFields(doc, { rest, selector }) {
    const fields = [];
    const seen = new Set();
    const hidden = [];
    const controls = collectControls(doc, [], selector);
    // What isn't a field, and why; of a hidden one, also which field came before it.
    const leave = (el, kind, why) => {
      const entry = { el, kind, why, after: fields.length };
      // A closed section's boxes are often switched off as well, so the form doesn't send them.
      if (why === 'hidden' || (/^(disabled|none)$/.test(why) && !BUTTON_TYPES.test(el.type || '') && !inSight(el)))
        hidden.push(entry);
      if (rest) rest.push(entry);
    };
    for (const el of controls) {
      if (seen.has(el)) continue;
      if (el.localName === 'input' && el.type === 'hidden') {
        const vl = valueList(el);
        if (vl && !seen.has(vl.face) && isUsable(vl.face, 'combo')) {
          seen.add(vl.face);
          fields.push({ el: vl.face, kind: 'combo', members: [vl.face], desc: describe(vl.face, 'combo', [vl.face]) });
        }
        continue;
      }
      // A value list's search box is how it is filled; its "Please specify" box is a follow-up (describe).
      const owner = el.localName === 'input' ? insideValueList(el) : null;
      const search = owner && el.closest('[class*="search" i]');
      if (
        (search && owner.root.contains(search)) ||
        // So is the search box of a dropdown's open menu (iCIMS's).
        menuSearchOf(el) ||
        el.matches('[data-testid="dropdown-content"] .search-select-input') ||
        // The tick drawn in a row of a list of options (Workday's Skills results, left open after a pick: each
        // role="option" a checkbox and "Bash (Scripting Language)") is that option's own, never a question to answer.
        (el.localName === 'input' &&
          /^(checkbox|radio)$/.test(el.type) &&
          el.closest('[role="listbox"] [role="option"]'))
      ) {
        leave(el, null, 'part');
        continue;
      }
      const kind = selector && !isControl(el) ? null : kindOf(el);
      const why = kind ? whyNot(el, kind) : 'none';
      if (why) {
        leave(el, kind, why);
        continue;
      }
      if (el.matches(SEGMENT)) {
        // A date in parts is one field: the element around them, labelled by the question ("Graduation date").
        const { box, parts } = dateSegments(el);
        parts.forEach((m) => seen.add(m));
        if (parts.every((m) => m.getAttribute('aria-readonly') !== 'true'))
          fields.push({ el: box, kind, members: parts, desc: describe(box, kind, parts) });
        else leave(box, kind, 'readonly');
        continue;
      }
      if (kind === 'radio' || kind === 'checkbox') {
        const members = groupMembers(el);
        members.forEach((m) => seen.add(m));
        if (kind === 'radio' || members.length > 1) {
          const groupKind = kind === 'radio' ? 'radio' : 'checkboxes';
          const list = members.length ? members : [el];
          // Disabled choices still name part of a question. Anchor to the first usable control in the group.
          fields.push({ el, kind: groupKind, members: list, desc: describe(el, groupKind, list) });
          continue;
        }
      }
      seen.add(el);
      fields.push({ el, kind, members: [el], desc: describe(el, kind, [el]) });
      nameThePeriod(fields[fields.length - 1], fields[fields.length - 2]);
    }
    if (hidden.length) noteReveals(fields, hidden, doc, controls);
    return fields;
  }

  /** The element that really has focus, looking through shadow roots. */
  function deepActiveElement(doc) {
    let a = (doc || document).activeElement;
    for (let r = a && shadowOf(a); r && r.activeElement; r = shadowOf(a)) a = r.activeElement;
    return a;
  }

  JTF.dom = {
    CONTROL_SELECTOR,
    collect,
    describe,
    selectOptions,
    takeLists,
    isUsable,
    kindOf,
    isVisible,
    ERROR_ROW,
    marksOf,
    inSight,
    offPage,
    clippedBy,
    escapes,
    lurks,
    veiled,
    parked,
    cookieBox,
    frameAround,
    editorFor,
    menuSelectOf,
    labelsOf,
    shadowOf,
    shadowRootsOf,
    ariaHidden,
    idleWrapper,
    showsSecret,
    textOf,
    visibleText,
    uploadOpener,
    deepActiveElement,
    standsFor,
    searchSelect,
    vCalendar,
    menuSearchOf,
    suggestsBeside,
    isComboInput,
    isChosen,
    isRequired,
    dateSegments,
    shownValue,
    valueList,
    rowValue,
    hasInteractiveControls,
    parentOf,
    closestAcross,
    containsAcross,
    queryAllDeep,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
