/*
 * JobToFill — sign-in, sign-up and emailed-code pages, and the steps of an application, in the page. Reads what kind
 * of page this is, what still stands between it and its submit or its next step (an empty required box, an "I'm not
 * a robot" check, the terms), and clicks the page's own controls when the background says so: sign-in and
 * create-account controls whose wording passes JTF.accounts.intent(), only on pages with no job-application
 * questions; on an application, only a section's "Add" for another entry, the "Update" of the entry editor that
 * "Add" opened, and a step's own "Next", whose wording passes JTF.accounts.stepIntent(), never anything that sends
 * it. Never inside a CAPTCHA. Nothing else in the extension clicks a page's buttons.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  if (JTF.flow) return;
  const U = JTF.util;
  const dom = () => JTF.dom;
  const A = () => JTF.accounts;

  /* ----------------------------------------------------------- shadow DOM */

  /** One step up the tree across open shadow roots and slots. */
  const parentAcrossShadow = (n) =>
    n ? n.assignedSlot || n.parentElement || (n.parentNode && n.parentNode.host) || null : null;

  /** Like Element#closest(), crossing open shadow-root boundaries. */
  function closestAcrossShadow(el, selector) {
    for (let n = el; n; n = parentAcrossShadow(n)) if (n.nodeType === 1 && n.matches && n.matches(selector)) return n;
    return null;
  }

  /** Like Node#contains(), crossing open shadow-root boundaries. */
  function containsAcrossShadow(container, target) {
    if (!container || !target) return false;
    if (container.contains && container.contains(target)) return true;
    for (let n = parentAcrossShadow(target); n; n = parentAcrossShadow(n)) if (n === container) return true;
    return false;
  }

  /** Document order comparison that falls back to shadow hosts when nodes live in different roots. */
  function isAfter(anchor, el) {
    if (!anchor || !el) return false;
    if (anchor.getRootNode() === el.getRootNode())
      return !!(anchor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    const hostOf = (n) => {
      let cur = n;
      while (cur && cur.getRootNode() !== document) {
        const r = cur.getRootNode();
        if (!r || !r.host) break;
        cur = r.host;
      }
      return cur;
    };
    const a = hostOf(anchor);
    const b = hostOf(el);
    return !!(
      a &&
      b &&
      a !== b &&
      a.getRootNode() === b.getRootNode() &&
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
    );
  }

  /** Every open shadow root reachable from `rootNode` (skipping JobToFill's own UI). */
  function allRoots(rootNode) {
    const start = rootNode || document;
    const roots = [start];
    const scanRoot = (r) => {
      if (r.shadowRoot) {
        roots.push(r.shadowRoot);
        scanRoot(r.shadowRoot);
      }
      const doc = r.ownerDocument || r;
      if (!doc || !doc.createTreeWalker) return;
      const walker = doc.createTreeWalker(r, NodeFilter.SHOW_ELEMENT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.hasAttribute && n.hasAttribute('data-jtf-ui')) continue;
        if (n.shadowRoot) {
          roots.push(n.shadowRoot);
          scanRoot(n.shadowRoot);
        }
      }
    };
    scanRoot(start);
    return roots;
  }

  /** querySelectorAll across `rootNode` and any open shadow roots inside it. */
  function queryAllDeep(rootNode, selector) {
    const out = [];
    for (const r of allRoots(rootNode)) {
      if (!r.querySelectorAll) continue;
      for (const el of r.querySelectorAll(selector)) out.push(el);
    }
    return out;
  }

  /* -------------------------------------------------------------- CAPTCHAs */

  // CAPTCHA widgets, and the hidden field each fills in once the person has solved it. SuccessFactors renders
  // reCAPTCHA into #captchaImg and copies the answer to #recaptcha_response_field.
  const CAPTCHAS = [
    {
      kind: 'hCaptcha',
      box: '.h-captcha',
      frame: /hcaptcha\.com/,
      token: 'textarea[name="h-captcha-response"], input[name="h-captcha-response"]',
    },
    {
      kind: 'Turnstile',
      box: '.cf-turnstile',
      frame: /challenges\.cloudflare\.com/,
      token: 'input[name="cf-turnstile-response"]',
    },
    {
      kind: 'Arkose',
      box: '#arkose, [id^="arkose" i], [data-arkose], .funcaptcha',
      frame: /arkoselabs\.com|funcaptcha\.com/,
      token: null,
    },
    {
      kind: 'reCAPTCHA',
      box: '.g-recaptcha, [data-sitekey], #captchaImg',
      frame: /\/recaptcha\/(api2|enterprise)\/anchor|recaptcha\.net\/recaptcha/,
      token:
        'textarea[name="g-recaptcha-response"], textarea[id^="g-recaptcha-response"], input[name="g-recaptcha-response"], input[name="recaptcha_response_field"]',
    },
  ];
  /** Containers nothing is filled or clicked inside. */
  const CAPTCHA_BOX =
    '.g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey], #captchaImg, .grecaptcha-badge, .funcaptcha, [id^="arkose" i]';
  // An image CAPTCHA's answer box ("Enter the characters you see").
  const IMAGE_CAPTCHA =
    /captcha|security check|(characters|text|letters|code|word)s? (you see|shown|displayed|in the (image|picture|box))|enter the (characters|text|letters|word)s?( above| below| shown)?$|type the (characters|text|letters|word)/i;

  const shown = (el) => !!el && dom().isVisible(el, { ignoreOpacity: true });

  function captchaAnswerBox(el) {
    if (!el || el.localName !== 'input' || /^(hidden|checkbox|radio|submit|button|file|password)$/.test(el.type))
      return false;
    const label = [
      el.name,
      el.id,
      el.placeholder,
      el.getAttribute('aria-label'),
      ...Array.from(el.labels || [], (l) => l.textContent),
    ]
      .filter(Boolean)
      .join(' ');
    return IMAGE_CAPTCHA.test(label);
  }

  /** Is this control part of a CAPTCHA (never filled or clicked)? */
  function inCaptcha(el) {
    return !!el && (!!closestAcrossShadow(el, CAPTCHA_BOX) || captchaAnswerBox(el));
  }

  /**
   * The CAPTCHA on this page that waits for a person: { kind, solved, detectable } or null. Invisible reCAPTCHA
   * and v3 badges ask nothing of anyone, so they don't count.
   */
  function captcha(doc) {
    doc = doc || document;
    const frames = queryAllDeep(doc, 'iframe');
    for (const c of CAPTCHAS) {
      const widget =
        frames.some((f) => c.frame.test(f.src || '') && !/[?&]size=invisible\b/.test(f.src) && shown(f)) ||
        queryAllDeep(doc, c.box).some(
          (b) => b.getAttribute('data-size') !== 'invisible' && !b.classList.contains('grecaptcha-badge') && shown(b),
        );
      if (!widget) continue;
      const tokens = c.token ? queryAllDeep(doc, c.token) : [];
      return { kind: c.kind, solved: tokens.some((t) => String(t.value || '').trim()), detectable: tokens.length > 0 };
    }
    const box = queryAllDeep(doc, 'input').find((el) => captchaAnswerBox(el) && shown(el));
    if (box) return { kind: 'image', solved: box.value.trim().length >= 3, detectable: true };
    return null;
  }

  /* -------------------------------------------------------- page analysis */

  const CLICKABLE =
    'button, input[type="submit"], input[type="button"], input[type="image"], a[href], [role="button"], [role="link"]';
  const SUBMIT_TYPE = 'button:not([type="button"]):not([type="reset"]), input[type="submit"], input[type="image"]';
  const ERRORS =
    '[role="alert"], [aria-live="assertive"], .error, .errors, .alert-danger, .alert-error, .invalid-feedback, .field-error, .form-error, .error-message, .errorMessage, .sysmsg.error, [class*="error" i]:not(input):not(select):not(textarea):not(form):not(body)';
  const NOTICES = `${ERRORS}, .alert, .message, .notice, [class*="message" i], [class*="notice" i], [role="status"]`;

  function controlText(el) {
    const own = el.localName === 'input' ? el.value : dom().textOf(el);
    return U.cleanLabel(own || el.getAttribute('aria-label') || el.getAttribute('title') || '', 120);
  }

  function usableControl(el) {
    return (
      shown(el) &&
      !el.disabled &&
      el.getAttribute('aria-disabled') !== 'true' &&
      !closestAcrossShadow(el, '[data-jtf-ui]') &&
      !inCaptcha(el) &&
      // A link that only runs script is fine; one that leaves for another site is not a sign-in control.
      !(
        el.localName === 'a' &&
        /^https?:/i.test(el.href) &&
        new URL(el.href).hostname !== location.hostname &&
        !sameSite(new URL(el.href).hostname)
      )
    );
  }

  function sameSite(host) {
    const site = (h) => h.split('.').slice(-2).join('.');
    return site(host) === site(location.hostname);
  }

  /** Every visible control a person could click (including inside open shadow roots), with what it would do. */
  function controls(doc) {
    return queryAllDeep(doc || document, CLICKABLE)
      .filter(usableControl)
      .map((el) => ({ el, text: controlText(el), intent: A().intent(controlText(el)) }))
      .filter((c) => c.text);
  }

  /** Is a field required: the attribute, aria-required, or a "*" / "Required" on its label (dom.isRequired)? */
  const isRequired = (field) => JTF.dom.isRequired(field);

  /**
   * Rows marked required that hold no box to fill: SuccessFactors' "Terms of Use: Read and acknowledge the data
   * privacy statement" link and its "Confirm you are not a robot" row. Each keeps its answer in a hidden input,
   * which tells when the person has done it.
   */
  function requiredRows(doc) {
    const out = [];
    for (const label of queryAllDeep(doc || document, 'label')) {
      if (!shown(label) || closestAcrossShadow(label, '[data-jtf-ui]')) continue;
      const marked =
        /\*/.test(label.textContent) ||
        /^required$/i.test(label.getAttribute('title') || '') ||
        !!label.querySelector('.required');
      if (!marked) continue;
      const rootNode = label.getRootNode();
      const target = label.htmlFor
        ? (rootNode.getElementById && rootNode.getElementById(label.htmlFor)) ||
          label.ownerDocument.getElementById(label.htmlFor)
        : null;
      if (target && /^(input|select|textarea)$/.test(target.localName) && target.type !== 'hidden') continue;
      const row =
        closestAcrossShadow(label, 'tr, li, .form-group, fieldset') ||
        (label.parentElement && label.parentElement.parentElement);
      const hidden = row ? queryAllDeep(row, 'input[type="hidden"]') : [];
      if (!hidden.length) continue;
      const text = U.cleanLabel(dom().textOf(label), 80);
      out.push({
        label: text,
        done: hidden.some((h) => String(h.value || '').trim()),
        robot: /robot|captcha|human/i.test(text),
      });
    }
    return out;
  }

  // Word's own marks, pasted with an advert: "mmWave" in <span class="SpellingErrorV2Themed"> (Cambridge Consultants).
  const SPELLING = '[class*="SpellingError"], [class*="GrammarError"], [class*="GrammarAndSpellingError"]';

  /** Visible error and notice texts (a validation message, "An account with this email already exists"). */
  function messages(doc, selector) {
    // hCaptcha keeps its own "Please try again." in its frame, transparent until it needs it (PAI Partners, Cirrus Logic).
    if (A().isCaptchaFrame(location.href)) return [];
    const els = queryAllDeep(doc || document, selector).filter(
      (el) =>
        // (Fillout's role="alert" under each question is transparent too, its question's words in it.)
        dom().isVisible(el) &&
        !el.matches(SPELLING) &&
        !closestAcrossShadow(el, '[data-jtf-ui]') &&
        !el.querySelector('input:not([type="hidden"]), select, textarea'),
    );
    const texts = [];
    for (const el of els) {
      if (els.some((o) => o !== el && containsAcrossShadow(el, o))) continue;
      const t = U.cleanLabel(dom().textOf(el), 300);
      if (t.length >= 3 && !texts.includes(t)) texts.push(t);
    }
    return texts;
  }

  const ACCOUNT_TYPES =
    /^(account\.|email$|human$|otp$|consent$|name\.|phone|address\.|location$|nationality$|pronouns$)/;

  // The controls analyze() chose to switch pages ('to-signup', 'to-signin'), by the state it returned: click() presses
  // that very one, never the first of the same wording (Workday's header "Sign In", which only opens a menu).
  const switches = new WeakMap();

  // A site's own chrome around its forms: a language list in its header, a search box in its menu.
  const PAGE_CHROME =
    'header, nav, footer, [role="banner"], [role="navigation"], [role="contentinfo"], [role="search"]';

  // Defensive checkout-submission verbs (mirrors Contract 6 in lib/account.js even before W4 merges).
  const CHECKOUT_SUBMIT =
    /\b(pay now|pay \$?\d|place (your )?order|complete (purchase|order)|buy now|confirm (and|&) pay|submit order|authori[sz]e payment|proceed to checkout)\b|^checkout$/;
  const isCheckoutSubmit = (text) => CHECKOUT_SUBMIT.test(U.normalize(text).slice(0, 80));

  // Clues that a sign-in or sign-up page belongs to a job portal (never everyday e-commerce or SaaS sites).
  const JOB_PORTAL_URL =
    /\b(careers?|jobs?|recruit\w*|talent|hiring|apply|application|candidate|applicant|workday|myworkday|successfactors|sapsf|icims|taleo|oraclecloud|greenhouse|lever\.co|ashby|smartrecruiters|workable|teamtailor|recruitee|jobvite|bamboohr|breezy|pinpoint|eightfold|avature|phenom|paylocity|dayforce|ultipro|rippling)\b/i;
  const JOB_PORTAL_TEXT =
    /\b(careers?|career opportunities|candidate(?: account| portal| profile)?|applicant(?: account| portal| profile)?|job ?seeker|recruitment|recruiting|talent (?:network|community|portal)|(?:sign|log) ?in to apply|apply (?:for|at|to)\b|job application|workday|hiring portal)\b/i;
  const ATS_DOM =
    '[data-automation-id="signInContent"], [data-automation-id="signInFormo"], [data-automation-id="applyFlowPage"], [data-automation-id^="formField-"], [data-careersite-propertyid], input[name="career_company"], #grnhse_app, [class*="ashby-"], [class*="iCIMS_"], .rcmFieldLabel, .jv-page-body, [data-ui="application-form"]';
  const CHECKOUT_TEXT =
    /\b(checkout|shipping address|billing address|payment (?:method|details|information)|delivery address|order summary|place (?:your )?order|pay now)\b/i;
  const QUESTIONNAIRE_HOST =
    /(^|\.)(docs\.google\.com|typeform\.com|tally\.so|forms\.office\.com|forms\.cloud\.microsoft|jotform\.com|surveymonkey\.com|airtable\.com|formstack\.com|wufoo\.com|paperform\.co|cognitoforms\.com|qualtrics\.com)$/i;

  /**
   * Five-way form classification: 'job' | 'checkout' | 'account' | 'questionnaire' | 'general'.
   * Uses matcher.plan()'s context.formKind (Contract 1) when present, with a deterministic fallback.
   */
  function formKindOf(scan, opts) {
    const { fields = [], results = [], context = {} } = scan || {};
    if (context && context.formKind) return context.formKind;
    const F = JTF.fields;
    const types = results.map((r) => (r && r.type) || null);
    if (
      (context && context.jobContext) ||
      types.some((t) => t && F.JOB_TYPES.test(t)) ||
      byAddress(fields, types, opts) ||
      JTF.fill.uploadTriggers(document).length > 0
    )
      return 'job';
    const hasCard = types.some((t) => t && (/^cc\./.test(t) || t === 'billing.sameAsShipping'));
    const addrCount = types.filter((t) => t && /^(address\.|billing\.|name\.|email$|phone)/.test(t)).length;
    if (
      (context && context.checkoutContext) ||
      hasCard ||
      (addrCount >= 2 && CHECKOUT_TEXT.test(`${document.title} ${headings()}`))
    )
      return 'checkout';
    const acctCount = types.filter((t) => t && /^(account\.|otp$)/.test(t)).length;
    const nonAcct = fields.length - acctCount;
    if ((context && (context.accountContext || context.signup)) || (acctCount > 0 && nonAcct <= 3)) return 'account';
    const host = location.hostname || '';
    const isFormBuilder =
      QUESTIONNAIRE_HOST.test(host) && (!/docs\.google\.com$/i.test(host) || /\/forms\//i.test(location.pathname));
    const unknownFields = fields.filter(
      (f, i) =>
        (!types[i] || types[i] === 'custom') &&
        /^(text|textarea|radio|checkboxes|select|combo|combobox)$/.test(f.kind) &&
        !closestAcrossShadow(f.el, PAGE_CHROME),
    );
    if ((context && context.questionnaireContext) || isFormBuilder || unknownFields.length >= 2) return 'questionnaire';
    return 'general';
  }

  /** Does this sign-in / sign-up page belong to a job portal (eligible for automatic accountFlow clicks)? */
  function isJobPortal(out, opts) {
    if (out.formKind === 'checkout' || A().everyday(location.hostname)) return false;
    if (out.portal || out.system) return true;
    const hosts = (opts && opts.applicationHosts) || [];
    if (hosts.includes(location.hostname)) return true;
    if (JTF.jobpage && JTF.jobpage.ats && JTF.jobpage.ats(location.href).name) return true;
    if (JOB_PORTAL_URL.test(location.href)) return true;
    if (document.querySelector(ATS_DOM)) return true;
    return JOB_PORTAL_TEXT.test(
      [document.title, headings(), out.submit, out.toSignup, out.toSignin].filter(Boolean).join(' '),
    );
  }

  /**
   * A step of an application whose address says so (`opts.applicationHosts`, from the frames' addresses: iCIMS's
   * …/questions) but none of whose questions the rules know: "Please select your level of experience or exposure to
   * the following: FPGA". Never a sign-in or sign-up step there (iCIMS's email-first sign-in; a sign-up form's
   * "Answer to your security question" is no question for the AI), nor one whose only unknown boxes sit in the site's
   * header or menus, or say too little to be a question ("Keywords").
   */
  function byAddress(fields, types, opts) {
    const hosts = (opts && opts.applicationHosts) || [];
    const ownStage =
      (JTF.jobpage && JTF.jobpage.ats && JTF.jobpage.ats(location.href).stage === 'application') ||
      /\b(?:icims|myworkday|successfactors|oraclecloud)\b.*\/(?:questions|apply|application)\b/i.test(location.href);
    if ((!hosts.includes(location.hostname) && !ownStage) || types.some((t) => t && /^(account\.|email$|otp$)/.test(t)))
      return false;
    return fields.some(
      (f, i) =>
        !types[i] &&
        /^(select|radio|checkboxes|combo|combobox|text|textarea)$/.test(f.kind) &&
        !closestAcrossShadow(f.el, PAGE_CHROME) &&
        U.normalize(JTF.matcher.questionText(f.desc)).split(' ').length >= 4,
    );
  }

  // A site's search box asks too ("What job are you looking for?"), and is no question for anyone to answer.
  const SEARCH_NAME = /^(q|query|keywords?|search\w*)$/i;
  const sameOriginTop = () => {
    try {
      return window.top === window || !!window.top.location.hostname;
    } catch (err) {
      return false; // (a frame from another site: a chat widget's, an ad's)
    }
  };

  /**
   * Does a field the rules don't know (`type` none) ask an open question (decide.asks: "Describe a scenario where…",
   * "…? (Max 150 words)"), outside the site's header, menus and search? On a form that isn't a job's, these alone go
   * to the AI (never its "Gift message" or "What are you looking for?").
   */
  const asksOpenly = (f, type) =>
    !type &&
    /^(select|radio|checkboxes|combo|combobox|text|textarea|editor)$/.test(f.kind) &&
    f.el.type !== 'search' &&
    !SEARCH_NAME.test(f.el.name || f.el.id || '') &&
    !closestAcrossShadow(f.el, PAGE_CHROME) &&
    shown(f.el) &&
    JTF.decide.asks(JTF.matcher.questionText(f.desc));

  // Boxes about you, your documents or your account, by type: what an application has and a list of jobs hasn't (its
  // own "Location", "Team" and "Employment type" are filters).
  const ABOUT_YOU =
    /^(name|email|phone|file|account|otp|cc|billing|links|lang|eeo|compliance|contact)\b|^(address\.(line|street|full)|dob|pronouns|coverLetter|summary|skills|languages|citizen|referee)|^edu\.(?!field|location|level|country)|^job\.(authorized|sponsorship|visa|rightType|adjustments|relocate|over18|noticePeriod|startDate|availability|referr|other|criminal|current)/;
  // A sign-up for alerts, news or a talent pool, a staff log-in, a chat, a CV read to suggest jobs (Oracle's "Upload your
  // resume here to get recommended jobs"): a page beside the jobs has those too.
  const BESIDE =
    /\b(recommend(ed)?|match(ing|ed)?|suitable|relevant|suggest(ed)?) (\w+ )?(jobs|roles|opportunities)\b|\bjob (recommendations|suggestions|matches)\b|\balerts?\b|\bnewsletter\b|\bmailing list\b|\bsubscribe\b|\btalent (community|network|pool)\b|\bnotif(y|ied|ications?)\b|\balready (work|employ)|\b(current|existing) (employees?|colleagues?|staff)\b|\bchat ?bot\b|\blive chat\b|\b(type|write|send) (a|your) message\b/;
  // An application's own address, iCIMS's "…/jobs/93127/…/candidate" too: not a board's "/CandidateExperience/…/jobs"
  // (Oracle) or "/candidate/jobboard/" (Oleeo).
  const APPLYING = /\/(apply|application|bewerb\w*|postuler|candidature|questionnaire)\b|\/candidate\/?$/i;
  /** Is a box part of one of those, by its own words or those of the small form or part of the page around it? */
  function besideJobs(f) {
    const s = f.desc.signals || {};
    const own = [s.label, s.aria, s.placeholder, s.section, s.group, s.question].filter(Boolean).join(' ');
    if (BESIDE.test(U.normalize(own))) return true;
    const part = closestAcrossShadow(f.el, 'form, [role="form"], section, aside, dialog, [role="dialog"]');
    const text = part && part !== document.body ? U.normalize(U.cleanLabel(part.textContent, 700)) : '';
    // (Johnson Lambert's says only "Name", "Email Address" and "Submit": it goes to "/subscribe/".)
    const goes = String((part && part.getAttribute('action')) || '').replace(/^\w+:\/\/[^/]+/, '');
    return (
      !!text &&
      text.length < 600 &&
      (!part.querySelector('input[type="file"]') || f.kind === 'file') &&
      (BESIDE.test(text) || /\b(subscribe|subscription|newsletter|mailing list)\b/.test(U.normalize(goes)))
    );
  }

  // "To apply, complete the form below", "Please use the following form to apply", "Interested? Fill in your details to
  // apply": the form is the application then, whatever it asks.
  const BY_FORM =
    /\b(apply|applying|application|cv)\b.{0,80}\b(form below|below form|this form|following form|details below)\b|\b(form|details)\b.{0,60}\bto apply\b|\bapply below\b/;
  const HOW_TO_APPLY =
    /\b(to apply|apply (now|here|by|using|via|online|today|for)|your application|your (cv|resume)|(send|submit) (us )?(a|an) (cv|resume|application))\b/;
  /**
   * Is the form on this page how it takes applications: it is a job's posting, or speaks of applying, and has no "Apply"
   * to press anywhere else? (Broadfield's never does; Cripps's has its "Apply now".)
   */
  function appliesHere() {
    const posting =
      document.querySelector('[itemtype*="schema.org/JobPosting"]') ||
      queryAllDeep(document, 'script[type="application/ld+json"]').some((s) => /"JobPosting"/.test(s.textContent));
    return (
      (!!posting || HOW_TO_APPLY.test(U.normalize(document.body.innerText))) &&
      !U.applyWays(document, location.href).length
    );
  }

  /** Is this frame's only form one to write to the firm with, never the application (accounts.contactForm)? */
  function contact({ fields, results, context = {} }, opts) {
    const hosts = (opts && opts.applicationHosts) || [];
    if (hosts.includes(location.hostname) || APPLYING.test(location.pathname) || context.checkoutContext) return false;
    if (JTF.fill.uploadTriggers(document).some((t) => !besideJobs(t))) return false;
    const mine = fields.map((f, i) => ({ f, type: (results[i] && results[i].type) || '' }));
    const inPage = mine.filter(({ f }) => !closestAcrossShadow(f.el, PAGE_CHROME));
    const rows = inPage.map(({ f, type }) => ({
      type,
      kind: f.kind,
      label: JTF.matcher.questionText(f.desc),
      options: (f.desc.options || []).map((o) => o.text),
    }));
    const forms = new Set(inPage.filter(({ type }) => /^(email|name)/.test(type)).map(({ f }) => f.el.closest('form')));
    // (A button's own words too, which an <input type="submit" value="Apply"> keeps in its value.)
    const says = (form) => [
      dom().textOf(form).slice(0, 4000),
      ...Array.from(form.querySelectorAll('input[type="submit"], input[type="button"]'), (b) => b.value),
    ];
    const words = [...forms].flatMap((form) => (form ? says(form) : []));
    const heads = inPage.map(({ f }) => (f.desc.signals || {}).section);
    const named = [...words, ...heads, document.title.split(/\s[|–—-]\s/)[0]].join(' ');
    return A().contactForm(rows, named) && !BY_FORM.test(U.normalize(document.body.innerText)) && !appliesHere();
  }

  /** Is it a box to write in at length? Alone in a frame of its own, it is a chat's. */
  const writes = (f) => /^(textarea|editor)$/.test(f.kind);

  /**
   * Does this frame have a form for you to fill in? No, when none of its boxes is about you, an upload, a question put to
   * you or marked required, but only a search, filters, a sign-up for alerts or a staff log-in ("Already working
   * here?"): a list of jobs, or the job's own page, by what is there and never by whose site it is. A frame without
   * boxes says no either; one whose address is an application's always yes.
   */
  function hasForm({ fields, results, context = {} }, opts) {
    const hosts = (opts && opts.applicationHosts) || [];
    if (A().isCaptchaFrame(location.href)) return false;
    if (hosts.includes(location.hostname) || APPLYING.test(location.pathname)) return true;
    if (context.formKind === 'checkout' || context.checkoutContext) return true;
    if (JTF.fill.uploadTriggers(document).some((t) => !besideJobs(t))) return true;
    const framed = window.top !== window;
    const asksYou = (f) => {
      const text = JTF.matcher.questionText(f.desc);
      const q = U.normalize(text);
      return q.split(' ').length >= 5 && (/\byou(r|rs)?\b/.test(q) || /\?\s*$/.test(text));
    };
    const asked = fields.some((f, i) => {
      const type = (results[i] && results[i].type) || '';
      if (/^(page|optIn)$/.test(type) || closestAcrossShadow(f.el, PAGE_CHROME) || besideJobs(f)) return false;
      // (A list's "Type" of "Graduate" and "Internship" reads as a job title.)
      const about =
        ABOUT_YOU.test(type) || (/^exp\./.test(type) && !/^(select|combo|checkbox(es)?|radio)$/.test(f.kind));
      return about || (writes(f) && !framed) || /^(file|password)$/.test(f.kind) || isRequired(f) || asksYou(f);
    });
    // (A sign-in page that only offers ways in, Workday's, has no boxes yet.)
    return asked || /^(login|signup|verify|chooser)$/.test(analyze({ fields, results, context }, opts).kind);
  }

  /**
   * Does this frame ask open questions though none of its fields is a job application's by its type? 'job' when the
   * page says it is part of applying (a recruiter's follow-up form on Greenhouse or Google Forms: "Addepar Internship
   * Questionnaire", decide.forJob), 'any' on another page's form when the person lets the AI answer those (Settings ›
   * Cover letters & AI › "Answer open questions on any form", `opts.anyForm`; only the page's own frames, never a chat
   * widget's), else ''. Only when one of its boxes asks openly (asksOpenly); never on a page with a password, a card
   * or a code (signing in, a checkout).
   */
  function questionnaire(scan, opts) {
    const { fields, results } = scan;
    const types = results.map((r) => (r && r.type) || null);
    if (fields.some((f, i) => f.kind === 'password' || /^(account\.|cc\.|otp$)/.test(types[i] || ''))) return '';
    if (!fields.some((f, i) => asksOpenly(f, types[i]))) return '';
    if (!(opts && opts.contact) && JTF.decide.forJob(`${document.title} ${headings()}`)) return 'job';
    return opts && opts.anyForm && sameOriginTop() ? 'any' : '';
  }

  /**
   * What kind of page this frame is, from a scan ({ fields, results } as main.js makes them):
   *   kind     'login' | 'signup' | 'verify' | 'chooser' | 'application' | 'none'
   *            ('chooser': a sign-in page that only offers ways in, Workday's "Sign in with email" among them)
   *   pure     no job-application questions or uploads (the only pages anything is ever clicked on)
   * plus what it would take to submit it: blockers, errors, the submit and switch links it offers.
   * `opts.ignore`: messages still showing from an earlier try (an old "wrong password" once the password has been
   * replaced), left out of errors and of what the page says. `opts.applicationHosts`: see byAddress().
   */
  function analyze(scan, opts) {
    const { fields, results } = scan;
    const F = JTF.fields;
    const ignore = new Set((opts && opts.ignore) || []);
    const out = {
      kind: 'none',
      formKind: 'general',
      jobPortal: false,
      url: location.href,
      host: location.hostname,
      portal: A().portal(location.href, hints()),
      pure: false,
      ready: false,
      passwordFilled: false,
      blockers: [],
      errors: [],
      exists: false,
      badLogin: false,
      verifyEmail: false,
      notices: [],
      // The tracking system behind the page, when its sign-in says so (Workday's, also on employers' own domains).
      system: document.querySelector('[data-automation-id="signInContent"], [data-automation-id="signInFormo"]')
        ? 'workday'
        : '',
      captcha: null,
      submit: '',
      toSignup: '',
      toSignin: '',
      toEmail: '',
      // Its sign-in (lib/signin.js): how many boxes ask for a password, and what the box holds: the mark of the one
      // JobToFill put in, 'yours' (typed by the person or their browser), 'sent' (theirs, and it went already) or ''; `sent`:
      // did that very one go from here already? Never the password. `username`: what the email box holds; `kept`: is that the person's own (or the site's) doing?
      passwords: 0,
      typed: '',
      typedAt: 0, // when a key was last pressed in a password box here
      sent: false,
      username: '',
      kept: false,
      locked: '',
      absent: false,
      // 'in' once the page offers to sign out, 'out' while it offers to sign in (read where there is no such form).
      session: '',
      // The "Next" of a sign-in that asks for the email first (iCIMS, Eightfold, Oracle).
      emailFirst: '',
    };
    if (A().isCaptchaFrame(location.href)) return out;
    out.formKind = formKindOf(scan, opts);
    const types = results.map((r) => (r && r.type) || null);
    const pick = (pred) => fields.map((f, i) => i).filter((i) => pred(types[i], fields[i]));
    const passwords = pick((t) => t === 'account.password');
    const confirms = pick((t) => t === 'account.passwordConfirm');
    const codes = pick((t) => t === 'otp');
    out.passwords = passwords.length + confirms.length;
    const jobby = pick(
      (t, f) =>
        (t &&
          !ACCOUNT_TYPES.test(t) &&
          (F.JOB_TYPES.test(t) || t === 'custom' || /^(job|edu|exp|eeo|compliance)\./.test(t))) ||
        f.kind === 'file' ||
        (!t && f.kind === 'textarea'),
    );
    // Changing or resetting a password (a "Current password" box, a "Reset your password" page) is not signing up.
    const changing =
      [...passwords, ...confirms].some((i) =>
        /\b(current|old|existing|temporary|previous)\b/.test(U.normalize(JTF.matcher.questionText(fields[i].desc))),
      ) || /\b(reset|change|update|forgot(ten)?|recover)\b.{0,20}\bpassword\b/i.test(`${document.title} ${headings()}`);
    // Checkout forms (even with an optional "Create an account?" password box) are never auto-submitted as signups.
    if (out.formKind === 'checkout') {
      out.kind = 'none';
      return out;
    }
    // An upload tile without its file box yet (SuccessFactors' "Upload a Resume") is an application too.
    if (jobby.length || JTF.fill.uploadTriggers(document).length) out.kind = 'application';
    else if (changing) out.kind = 'none';
    else if (passwords.length + confirms.length >= 2 || confirms.length) out.kind = 'signup';
    else if (passwords.length === 1)
      out.kind = /\bnew-password\b/.test(fields[passwords[0]].desc.autocomplete) ? 'signup' : 'login';
    else if (codes.length) out.kind = 'verify';
    else if (byAddress(fields, types, opts)) {
      out.kind = 'application';
      out.byAddress = true;
    } else {
      // No boxes yet, only ways in: "Sign in with Google", "Sign in with Apple", "Sign in with email" (Workday). The
      // wording is read first: only a page with such a button is looked at closer.
      const candidates = queryAllDeep(document, CLICKABLE);
      const email = candidates
        .filter((el) => A().intent(controlText(el)) === 'to-email' && usableControl(el))
        .map((el) => ({ el, text: controlText(el) }))[0];
      const others = () => candidates.some((el) => OTHER_SERVICE.test(controlText(el)) && shown(el));
      if (email && (others() || /\b(sign|log) ?in\b/i.test(headings()))) {
        out.kind = 'chooser';
        out.pure = true;
        out.toEmail = email.text;
        out.jobPortal = isJobPortal(out, opts);
        out.ready = true;
        return out;
      }
      out.jobPortal = isJobPortal(out, opts);
      if (out.jobPortal) out.emailFirst = emailStep(fields, types);
      if (out.emailFirst) nameOf(out, fields, types);
      out.session = sessionNow();
      return out;
    }
    if (out.kind === 'none' || out.kind === 'application') {
      out.session = sessionNow();
      return out;
    }
    out.pure = true;

    const hasValue = (i) => JTF.fill.hasValue(fields[i]);
    out.typed = whose(passwords.length ? fields[passwords[0]].el.value : '');
    out.typedAt = typedAt;
    out.sent = !!out.typed && fields[passwords[0]].el.value === went[out.kind];
    nameOf(out, fields, types);
    out.passwordFilled = passwords.length > 0 && passwords.every(hasValue) && confirms.every(hasValue);
    const label = (i) => U.cleanLabel(JTF.matcher.questionText(fields[i].desc), 60) || fields[i].kind;
    fields.forEach((f, i) => {
      if (hasValue(i) || !isRequired(f) || inCaptcha(f.el)) return;
      const t = types[i];
      if (t === 'otp' && out.kind !== 'verify') return;
      if (t === 'consent') out.blockers.push({ kind: 'terms', label: label(i), wait: true });
      else if (t === 'human') out.blockers.push({ kind: 'robot', label: label(i), wait: true });
      else out.blockers.push({ kind: 'missing', label: label(i) });
    });
    if (passwords.length && confirms.length && out.passwordFilled) {
      const pw = fields[passwords[0]].el.value;
      if (confirms.some((i) => fields[i].el.value !== pw)) out.blockers.push({ kind: 'mismatch', label: 'Passwords' });
    }
    const c = captcha(document);
    out.captcha = c;
    if (c && !c.solved) out.blockers.push({ kind: 'captcha', label: c.kind, wait: c.detectable });
    for (const row of requiredRows(document)) {
      if (row.done || (row.robot && c)) continue;
      out.blockers.push({ kind: row.robot ? 'captcha' : 'terms', label: row.label, wait: true });
    }
    // "An email has been sent to you. Please verify your account." is news, not an error to fix.
    out.errors = messages(document, ERRORS).filter(
      (t) => !/^\*?\s*(indicates|denotes) a required/i.test(t) && !ignore.has(t) && !A().isVerifyNotice(t),
    );
    out.notices = messages(document, NOTICES).filter((t) => !ignore.has(t));
    const said = A().readMessages(out.notices.join(' \n '));
    out.exists = said.exists;
    out.badLogin = said.badLogin;
    out.verifyEmail = said.verifyEmail;
    if (out.kind === 'login') {
      out.locked = A().lockedOut(out.notices.join(' \n '));
      out.absent = A().unknownAccount(out.notices.join(' \n '));
    }
    if (!out.errors.length) {
      const invalid = fields.filter((f) => f.el.getAttribute('aria-invalid') === 'true' && shown(f.el));
      if (invalid.length) out.errors.push(`Check ${U.cleanLabel(JTF.matcher.questionText(invalid[0].desc), 60)}`);
    }

    const anchor = fields[passwords[0] != null ? passwords[0] : confirms[0] != null ? confirms[0] : codes[0]];
    const submit = submitFor(out.kind, anchor && anchor.el);
    out.submit = submit ? submit.text : '';
    const all = controls(document);
    const form = anchor && anchor.el.form;
    // On a sign-in page "Create your account" leads to sign-up; on a sign-up page a "Sign in" link (not the
    // submit of a sign-in form beside it) leads back. Workday's is a <button> outside any form, after the form; the
    // header's "Sign In" before it opens a menu, so the ones after the form come first.
    const up = out.kind === 'login' ? all.find((x) => x.intent === 'to-signup' || x.intent === 'signup') : null;
    const following = (x) => !!anchor && isAfter(anchor.el, x.el);
    const back =
      out.kind === 'signup'
        ? all
            .filter(
              (x) =>
                x.intent === 'to-signin' ||
                (x.intent === 'signin' &&
                  (x.el.localName === 'a' || !form || !containsAcrossShadow(form, x.el)) &&
                  !(x.el.matches(SUBMIT_TYPE) && x.el.form)),
            )
            .sort((a, b) => following(b) - following(a))[0]
        : null;
    out.toSignup = up ? up.text : '';
    out.toSignin = back ? back.text : '';
    out.jobPortal = isJobPortal(out, opts);
    switches.set(out, { 'to-signup': up || null, 'to-signin': back || null });
    const codeFilled = out.kind !== 'verify' || codes.every(hasValue);
    out.ready =
      !!submit &&
      !out.errors.length &&
      !out.blockers.length &&
      codeFilled &&
      (out.kind === 'verify' || out.passwordFilled);
    return out;
  }

  /* ------------------------------------------------- whose sign-in it is */

  // What JobToFill last put in a password box here, with the mark the background knows it by, and the emails it typed;
  // and the password a sign-in, and a sign-up, last went with. All of it stood in the page's own boxes: nothing is sent or
  // kept.
  const given = { password: '', mark: '', names: new Set() };
  const went = { login: null, signup: null };
  let typedAt = 0;

  /** A fill has these for a sign-in or sign-up form ({ password, mark, username }): told from what the person types. */
  function gave(cred) {
    Object.assign(given, { password: cred.password || '', mark: cred.mark || '' });
    if (cred.username) given.names.add(String(cred.username).toLowerCase());
  }

  /** Whose the password in the box is: analyze()'s `typed`. */
  const whose = (value) =>
    !value ? '' : given.mark && value === given.password ? given.mark : value === went.login ? 'sent' : 'yours';

  /** The email or username of a sign-in form: its box's, or one the page only shows (iCIMS's second step, read-only). */
  function nameIn(fields, types) {
    const i = fields.findIndex((f, n) => /^(account\.username|email)$/.test(types[n] || '') && JTF.fill.hasValue(f));
    if (i >= 0) return String(fields[i].el.value || '').trim();
    if (types.some((t) => /^(account\.username|email)$/.test(t || ''))) return '';
    const shownOnly = queryAllDeep(document, 'input[readonly], input[disabled]').find(
      (el) => /^(text|email)$/.test(el.type) && /^\S+@\S+\.\S+$/.test(el.value) && shown(el),
    );
    return shownOnly ? shownOnly.value.trim() : '';
  }

  /** What a sign-in's boxes hold, for the background to tell a password refused here before from: it goes nowhere else. */
  function typed(scan) {
    const types = scan.results.map((r) => (r && r.type) || null);
    const box = passwordBox(scan);
    return { username: nameIn(scan.fields, types), password: box ? box.el.value : '' };
  }

  /** The email a sign-in's box holds, and whether JobToFill put it there. */
  function nameOf(out, fields, types) {
    out.username = nameIn(fields, types);
    out.kept = !!out.username && !given.names.has(out.username.toLowerCase());
  }

  const SIGN_OUT = /^(?:sign|log) ?(?:out|off)$/;
  /**
   * Does the page say you are signed in? 'in': it offers to sign out (Workday's account menu; a "Sign Out" in a closed
   * menu, where nothing offers to sign in); 'out': it offers to sign in; '' when it says neither.
   */
  function sessionNow() {
    if (queryAllDeep(document, '[data-automation-id="utilityButtonSignIn"]').some(shown)) return 'out';
    if (queryAllDeep(document, '[data-automation-id="utilityButtonAccountTasksMenu"]').some(shown)) return 'in';
    let hidden = '';
    for (const el of queryAllDeep(document, 'a, button, [role="button"], [role="menuitem"], input[type="submit"]')) {
      const text = U.normalize(controlText(el));
      if (!text || text.length > 40) continue;
      const says = SIGN_OUT.test(text) ? 'in' : A().intent(text) === 'signin' ? 'out' : '';
      if (says && shown(el)) return says;
      hidden = says === 'out' ? 'out' : hidden || says;
    }
    return hidden === 'in' ? 'in' : '';
  }

  /** The control that goes on from a sign-in's email, the one box it has, to its password ("Next"): its text, or ''. */
  function emailStep(fields, types) {
    const own = fields.filter((f) => !closestAcrossShadow(f.el, PAGE_CHROME));
    const box = own.find((f) => /^(email|account\.username)$/.test(types[fields.indexOf(f)] || ''));
    // (iCIMS lists the site's languages above its form, and has the privacy policy to accept in it.)
    const others = (f) => f !== box && f.el.form === box.el.form && !/^check/.test(f.kind);
    if (!box || own.some(others)) return '';
    if (!/\/(?:log-?in|sign-?in|apply\/(?:section\/)?email)\b/i.test(location.pathname))
      if (!/\b(?:sign|log) ?in\b/i.test(`${document.title} ${headings()}`)) return '';
    const on = controls(document).filter(
      (c) => ['verify', 'only', 'to-email'].includes(c.intent) && isAfter(box.el, c.el),
    );
    return on.length ? on[0].text : '';
  }

  // Other services' sign-in buttons (never clicked) that tell a page of ways in from any page with an email button.
  const OTHER_SERVICE =
    /\b(?:(?:sign|log) ?(?:in|on|up)|continue|connect)\b.*\b(?:google|apple|linked ?in|microsoft|facebook|indeed|git ?hub|twitter|yahoo|amazon)\b/i;

  const headings = () =>
    queryAllDeep(document, 'h1, h2, h3, [role="heading"]')
      .filter(shown)
      .slice(0, 6)
      .map((h) => h.textContent)
      .join(' ');

  /** Clues a page holds about the employer behind a shared portal host (SuccessFactors' hidden company field). */
  function hints() {
    const own = document.querySelector('input[name="career_company"], input#career_company');
    const el = own || document.querySelector('input[name="company"][type="hidden"]');
    return { company: el ? el.value : '', careerCompany: !!own };
  }

  /**
   * The submit of the form the password (or code) box sits in: a control whose wording says it signs in, creates
   * the account or confirms the code, nearest after that box. Failing that, the form's only submit button when it
   * says no more than "Submit" / "Continue" (a pure account form's own submit).
   */
  function submitFor(kind, anchor) {
    if (!anchor) return null;
    const want = kind === 'login' ? ['signin'] : kind === 'signup' ? ['signup'] : ['verify'];
    let scope = anchor.form || null;
    for (let a = parentAcrossShadow(anchor); !scope && a && a !== document.body; a = parentAcrossShadow(a))
      if (controls(a).some((c) => want.includes(c.intent))) scope = a;
    const list = controls(scope || document);
    const after = (c) => isAfter(anchor, c.el);
    const rank = (c) => (after(c) ? 0 : 2) + (c.el.matches('a[href]') ? 1 : 0);
    const named = list.filter((c) => want.includes(c.intent)).sort((a, b) => rank(a) - rank(b));
    if (named.length) return named[0];
    if (!scope) return null;
    const submits = list.filter((c) => c.el.matches(SUBMIT_TYPE));
    if (submits.length === 1 && ['only', 'verify'].includes(submits[0].intent)) return submits[0];
    return null;
  }

  /* --------------------------------------------------------------- clicks */

  /** The middle of `el`, once it is in view, and what stands over it there: null for nothing but its own parts. */
  function underAt(el) {
    if (el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const rootNode = el.getRootNode();
    const finder = rootNode.elementFromPoint ? rootNode : el.ownerDocument;
    let top = finder.elementFromPoint(cx, cy);
    while (top && top !== el && top.shadowRoot && top.shadowRoot.elementFromPoint) {
      const deeper = top.shadowRoot.elementFromPoint(cx, cy);
      if (!deeper || deeper === top) break;
      top = deeper;
    }
    return { cx, cy, top: top && top !== el && !containsAcrossShadow(el, top) ? top : null };
  }

  /**
   * Click like a person: on whatever is on top at the control's centre, when that is the control itself (or an
   * overlay that says the same, like Workday's click filter, whose label is a bare "Submit" over the "Sign In" of
   * its email sign-in form). Anything else covering it (a cookie banner, a dialog) means no click. `same(over)`: does
   * a control laid over this one say the same (the account flow's own test by default)?
   */
  function press(el, same) {
    const { cx, cy, top } = underAt(el);
    let target = el;
    if (top) {
      const over = closestAcrossShadow(top, CLICKABLE) || top;
      if (!(same || sameAccountControl)(over, el)) return { ok: false, reason: 'covered' };
      target = over;
    }
    const view = el.ownerDocument.defaultView;
    const init = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view,
      button: 0,
      clientX: cx,
      clientY: cy,
    };
    target.dispatchEvent(new view.PointerEvent('pointerdown', init));
    target.dispatchEvent(new view.MouseEvent('mousedown', init));
    target.dispatchEvent(new view.PointerEvent('pointerup', init));
    target.dispatchEvent(new view.MouseEvent('mouseup', init));
    target.click();
    return { ok: true };
  }

  // What a cookie banner says about itself: cookies, never "consent" alone (an application's own data-privacy consent,
  // SuccessFactors' "Data Privacy Consent Statement", is the person's to answer).
  const COOKIE_WORDS = /\bcookies?\b/i;
  // What a cookie banner also offers: a way to take the cookies.
  const TAKES_COOKIES = /^(accept|allow|agree)\b/;
  // Boxes a cookie banner never holds: the application's own.
  const FORM_BOXES = 'textarea, select, input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"])';

  /**
   * The "Decline all" ("Reject all", "Necessary cookies only") of a cookie banner showing over the page, a dialog or
   * a fixed box that talks of cookies, offers to take them too and holds none of the form's boxes: { el, text } or
   * null. Never its "Accept", and never a button that would send a form (a banner drawn inside the application's
   * form, whose "Reject all" has no type) or runs a postback link.
   */
  function cookieDecline() {
    const fixed = queryAllDeep(document, 'div, section, aside, footer, form').filter((el) => {
      const pos = getComputedStyle(el).position;
      return (pos === 'fixed' || pos === 'sticky') && shown(el);
    });
    for (const box of [...shownDialogs(), ...fixed]) {
      if (!COOKIE_WORDS.test(dom().textOf(box).slice(0, 1500)) || queryAllDeep(box, FORM_BOXES).some(shown)) continue;
      const own = controls(box);
      if (!own.some((c) => TAKES_COOKIES.test(U.normalize(c.text)))) continue;
      const decline = own.find(
        (c) =>
          A().declinesCookies(c.text) &&
          !c.el.matches('a[href^="javascript:" i]') &&
          (c.el.matches(PLAIN_BUTTON) || !closestAcrossShadow(c.el, 'form')),
      );
      if (decline) return decline;
    }
    return null;
  }

  /**
   * press(), and once more after a cookie banner that covered it is turned down with its own "Decline all"
   * (Workable's consent stands over the whole form on a backdrop until it is answered): { ok, declined } or press()'s
   * refusal. The banner's button is pressed only when nothing covers it in turn. `held`: no form goes by the press.
   */
  async function pressPast(el, same, held = false) {
    const go = () => {
      let res = null;
      JTF.fill.unsent(el, () => (res = press(el, same)));
      return res;
    };
    const once = held ? go : () => press(el, same);
    const res = once();
    if (res.ok || res.reason !== 'covered') return res;
    const decline = cookieDecline();
    if (!decline || !press(decline.el, () => false).ok) return res;
    let again = res;
    for (let waited = 0; waited < 3000 && again.reason === 'covered'; waited += 250) {
      await sleep(250);
      again = once();
    }
    return again.ok ? { ok: true, declined: decline.text } : again;
  }

  /** Does a control laid over an account control say the same (or a plain "Submit" over it, sharing its wrapper)? */
  function sameAccountControl(over, el) {
    const said = A().intent(controlText(over));
    const own = A().intent(controlText(el));
    const filter =
      said === 'only' &&
      ['signin', 'signup', 'verify'].includes(own) &&
      !!over.parentElement &&
      containsAcrossShadow(over.parentElement, el);
    return !!said && (said === own || filter);
  }

  /** Does a control laid over a step's control say the same (Workday's click filter over "Save and Continue")? */
  function sameStepControl(over, el) {
    const said = A().stepIntent(controlText(over));
    return !!said && said === A().stepIntent(controlText(el));
  }

  /**
   * Click one of the page's account controls: 'submit' (sign in / create account / confirm the code, only when
   * the page is ready), 'to-signup' or 'to-signin'. Checks everything again first. Returns { clicked } or
   * { refused }.
   */
  function click(which, scan, opts) {
    const st = analyze(scan, opts);
    if (!st.pure || st.kind === 'application' || st.kind === 'none')
      return { refused: 'not a sign-in or sign-up page', state: st };
    if (!st.jobPortal && !(opts && opts.allowNonJob)) return { refused: 'not a job portal', state: st };
    if (location.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname))
      return { refused: 'not a secure page', state: st };
    let target = null;
    if (which === 'submit') {
      if (!st.ready) return { refused: 'not ready', state: st };
      const { fields, results } = scan;
      const anchor = fields.find(
        (f, i) => results[i] && /^(account\.password|account\.passwordConfirm|otp)$/.test(results[i].type),
      );
      target = submitFor(st.kind, anchor && anchor.el);
    } else if (which === 'to-signup' || which === 'to-signin') {
      target = (switches.get(st) || {})[which] || null;
    } else if (which === 'to-email' && st.kind === 'chooser') {
      target = controls(document).find((c) => c.intent === 'to-email' && c.text === st.toEmail) || null;
    }
    if (!target) return { refused: 'no such control', state: st };
    // The last word: the wording must still pass, and never a denied or checkout-submit one.
    if (A().denied(target.text) || isCheckoutSubmit(target.text) || !A().intent(target.text))
      return { refused: 'not an allowed control', state: st };
    // A password the person typed: what becomes of it is seen to as when they press the button themselves.
    if (which === 'submit' && st.kind === 'login' && st.typed === 'yours') noteSignin(st, scan);
    if (which === 'submit') sentFrom(st, scan);
    const res = press(target.el);
    return res.ok ? { clicked: target.text, kind: st.kind, state: st } : { refused: res.reason, state: st };
  }

  /* --------------------------------------------- a sign-in sent by hand */

  let tellSignin = null;
  const passwordBox = (scan) =>
    scan.fields.find((f, i) => scan.results[i] && scan.results[i].type === 'account.password');
  /** This page's sign-in (or sign-up) went with the password its box holds. */
  const sentFrom = (st, scan) => {
    const box = passwordBox(scan);
    if (box && st.kind in went) went[st.kind] = box.el.value;
  };

  /**
   * Tell the background a sign-in is on its way, so that it can be remembered once the site has taken it, and isn't sent
   * again if it hasn't. The password goes along only when the person typed it; JobToFill's own goes by its mark.
   */
  function noteSignin(st, scan) {
    if (!tellSignin) return;
    const typed = st.typed === 'yours' || st.typed === 'sent';
    const password = typed ? passwordBox(scan).el.value : '';
    sentFrom(st, scan);
    const again = st.badLogin || st.absent; // an earlier refusal still showing
    tellSignin({ username: st.username, password, mark: typed ? '' : st.typed, portal: st.portal, again });
  }

  const FORGOT = /\b(?:forgot(?:ten)?|reset)\b/;

  /**
   * Follow the person's own presses on a job portal's sign-in page: its "Sign In" (or Enter in one of its boxes), its
   * "Forgot your password?", after which a refused password may be right, and its "Create Account" or "Sign in with
   * Google", after which what they typed before is not what let them in. `tell(msg)` takes what the background hears.
   * Only their own (trusted) presses, never on a page that changes or resets a password.
   */
  function followSignins(scanner, tell) {
    tellSignin = (msg) => tell({ type: 'jtf:signin-noted', ...msg });
    const typedIn = () => queryAllDeep(document, 'input[type="password"]').some((el) => el.value);
    const look = () => {
      const scan = scanner();
      const st = analyze(scan);
      if (st.kind === 'login' && st.pure && st.jobPortal && st.passwordFilled) noteSignin(st, scan);
    };
    document.addEventListener(
      'click',
      (e) => {
        const at = e.isTrusted && e.composedPath()[0];
        const control = at && at.nodeType === 1 ? closestAcrossShadow(at, CLICKABLE) : null;
        if (!control || closestAcrossShadow(control, '[data-jtf-ui]')) return;
        const text = controlText(control);
        const form = queryAllDeep(document, 'input[type="password"]').length > 0;
        const noted = (what) => tell({ type: 'jtf:signin-noted', ...what, portal: A().portal(location.href, hints()) });
        if (form && FORGOT.test(U.normalize(text))) return void noted({ reset: true });
        const create = form && ['signup', 'to-signup'].includes(A().intent(text));
        // (The sign-up form's own "Create Account" makes an account: only the way there from a sign-in asks for one.)
        const signup = create && analyze(scanner()).kind === 'login';
        if (create || OTHER_SERVICE.test(text)) return void noted({ other: true, signup });
        if (['signin', 'verify', 'only'].includes(A().intent(text)) && typedIn()) look();
      },
      true,
    );
    document.addEventListener(
      'keydown',
      (e) => {
        const at = e.isTrusted && e.composedPath()[0];
        if (!at || at.localName !== 'input') return;
        if (e.key === 'Enter' && !e.isComposing) return void (typedIn() && look());
        if (at.type === 'password') typedAt = Date.now();
      },
      true,
    );
  }

  /* ---------------------------------------------------- application steps */

  // "Step 2 of 6", Workday's "current step 2 of 6 My Experience".
  const STEP_OF = /\b(?:step|page|stage|part)\s+(\d{1,2})\s*(?:of|\/|out of)\s*(\d{1,2})\b/i;
  const CURRENT_STEP = '[aria-current="step"], [data-automation-id="progressBarActiveStep"]';
  const STEP_TEXT =
    'h1, h2, h3, h4, [role="heading"], [role="progressbar"], [class*="step" i], [class*="progress" i], [class*="wizard" i]';

  /** Where a multi-step application is: { step, total, label } (as far as the page says), or null when it shows no steps. */
  function progress(doc) {
    const current = queryAllDeep(doc, CURRENT_STEP).find(shown);
    if (current) {
      const label = U.cleanLabel(dom().textOf(current), 80);
      const m = label.match(STEP_OF);
      if (m) return { step: +m[1], total: +m[2], label };
      const list = closestAcrossShadow(current, 'ol, ul, [role="list"], [role="tablist"]');
      const items = list ? Array.from(list.children).filter(shown) : [];
      const i = items.findIndex((c) => c === current || containsAcrossShadow(c, current));
      return i >= 0 ? { step: i + 1, total: items.length, label } : { label };
    }
    for (const el of queryAllDeep(doc, STEP_TEXT)) {
      if (!shown(el) || closestAcrossShadow(el, '[data-jtf-ui]')) continue;
      const text = [el.getAttribute('aria-valuetext'), dom().textOf(el)].filter(Boolean).join(' ').slice(0, 300);
      const m = text.match(STEP_OF);
      if (!m || +m[1] < 1 || +m[1] > +m[2]) continue;
      // A bar that gives each step's marker its own "Step n of m" (iCIMS): the first is not the one you're on.
      const bar = barOf(el);
      return (bar && markedStep(bar)) || { step: +m[1], total: +m[2], label: U.cleanLabel(m[0], 80) };
    }
    return null;
  }

  const STEPS_OF = new RegExp(STEP_OF.source, 'gi');

  /**
   * The progress bar `el` is part of: itself, or the nearest of its parents (below the page's body, whose every word
   * a look would read) with more than one "Step n of m".
   */
  function barOf(el) {
    for (let x = el, up = 0; x && x !== x.ownerDocument.body && up < 4; x = x.parentElement, up++)
      if ((dom().textOf(x).match(STEPS_OF) || []).length > 1) return x;
    return null;
  }

  const STEP_ITEM = 'li, [role="listitem"], [role="tab"], [class*="step" i]';
  // A step marker's own word for the one you're on ("…, current step", iCIMS_Step_Current, "is-active"), and for one
  // behind you ("Step 1 of 4: Login, completed", iCIMS_Step_Complete; never "not completed").
  const CURRENT_MARK = /\b(current|active|selected|in ?progress)\b|_(current|active|selected)\b/i;
  const DONE_MARK = /\b(?<!not )(complete|completed|done|finished|visited)\b|_(complete|completed|done|visited)\b/i;

  /**
   * A progress bar that gives every step's marker its own "Step n of m" (iCIMS's "Step 1 of 4: Login, completed" for
   * screen readers, before step 3's): the step you're on is the marker that says so, by aria-current, then its
   * classes, then its words; else the first one not marked done. Null for a bar with one "Step n of m" or none.
   */
  function markedStep(bar) {
    const total = (dom().textOf(bar).match(STEP_OF) || [])[2];
    if (!total) return null;
    const one = (x) => {
      const all = dom().textOf(x).match(STEPS_OF) || [];
      return all.length === 1 && all[0].match(STEP_OF)[2] === total;
    };
    const found = Array.from(bar.querySelectorAll(STEP_ITEM)).filter(one);
    // A marker's own parts can say "step" too (span.step-label in li.step): the outermost is the marker.
    const items = found.filter((x) => !found.some((y) => y !== x && y.contains(x)));
    if (items.length < 2) return null;
    const parts = (x) => [x, ...x.querySelectorAll('*')];
    const classes = (x) => Array.from(parts(x), (n) => n.getAttribute('class') || '').join(' ');
    const item =
      items.find((x) => parts(x).some((n) => (n.getAttribute('aria-current') || 'false') !== 'false')) ||
      items.find((x) => CURRENT_MARK.test(classes(x))) ||
      items.find((x) => CURRENT_MARK.test(dom().textOf(x))) ||
      items.find((x) => !DONE_MARK.test(`${classes(x)} ${dom().textOf(x)}`));
    const m = item && dom().textOf(item).match(STEP_OF);
    return m ? { step: +m[1], total: +m[2], label: U.cleanLabel(m[0], 80) } : null;
  }

  /** The step's own way on: a "Next" or "Save and Continue" at the foot of its form (a bare "Continue" on a page of steps). */
  function nextControl(fields, steps) {
    const last = fields.length ? fields[fields.length - 1].el : null;
    // Never a button in a dialog the step's fields aren't in: "You're about to submit your application. [Cancel]
    // [Continue]" (or a cookie banner's "Continue") opened over the step is no way on.
    const home = last && closestAcrossShadow(last, DIALOGS);
    const forward = controls(document).filter((c) => {
      const i = A().stepIntent(c.text);
      const box = closestAcrossShadow(c.el, DIALOGS);
      return (
        !isCheckoutSubmit(c.text) &&
        (i === 'next' || (i === 'continue' && steps)) &&
        (!box || !shown(box) || box === home)
      );
    });
    const after = (c) => !!last && isAfter(last, c.el);
    return forward.filter(after).pop() || forward[forward.length - 1] || null;
  }

  /**
   * What stands between an application's step and its next, from a scan: { application, formKind, emptyRequiredCount,
   * fields (how many), progress, next (the words of its "Next"), final (the page offers its submit, or is the last
   * step: the person's), blockers (required fields still empty, the terms, a CAPTCHA), errors, ready, signature }.
   * `opts.applicationHosts`: the hosts whose pages are an application by their address (see byAddress).
   */
  // "* indicates a required field" is a note, not an error.
  const REQUIRED_NOTE = /^\*?\s*(indicates|denotes) a required/i;

  function stepState(scan, opts) {
    const { fields, results } = scan;
    const st = progress(document);
    const formKind = formKindOf(scan, opts);
    const emptyRequiredCount = fields.filter((f) => isRequired(f) && !inCaptcha(f.el) && !JTF.fill.hasValue(f)).length;
    const out = {
      application: formKind !== 'checkout' && analyze(scan, opts).kind === 'application',
      formKind,
      emptyRequiredCount,
      fields: fields.length,
      progress: st,
      next: '',
      final: false,
      blockers: [],
      errors: [],
      ready: false,
      // Dialogs shown over the step that hold none of its fields (a confirmation, a cookie banner), by their words.
      dialogs: [],
      signature: [
        location.href,
        st ? `${st.step}/${st.total} ${st.label || ''}` : '',
        fields.length,
        ...fields.slice(0, 12).map((f) => JTF.matcher.questionText(f.desc).slice(0, 60)),
      ].join('|'),
    };
    // Also on a step without questions, Workday's Review ("Submit"): the background takes it for the last step only on
    // the way through the steps before it.
    out.final =
      controls(document).some((c) => A().submits(c.text) || isCheckoutSubmit(c.text)) ||
      (!!st && st.total > 1 && st.step === st.total);
    if (!out.application || formKind === 'checkout') return out;
    const next = nextControl(fields, !!st);
    out.next = next ? next.text : '';
    const label = (f) => U.cleanLabel(JTF.matcher.questionText(f.desc), 60) || f.kind;
    fields.forEach((f, i) => {
      if (!isRequired(f) || inCaptcha(f.el) || JTF.fill.hasValue(f)) return;
      out.blockers.push({ kind: results[i] && results[i].type === 'consent' ? 'terms' : 'missing', label: label(f) });
    });
    const c = captcha(document);
    if (c && !c.solved) out.blockers.push({ kind: 'captcha', label: c.kind });
    // The words of a dialog the step's own fields are asked in (an application drawn in a modal, or a confirmation
    // with a box to tick), '' when none.
    const asked = fields.map((f) => closestAcrossShadow(f.el, DIALOGS)).find((d) => d && shown(d));
    out.inDialog = asked ? U.cleanLabel(dom().textOf(asked), 120) || 'a dialog' : '';
    out.dialogs = shownDialogs()
      .filter((d) => !fields.some((f) => containsAcrossShadow(d, f.el)))
      .map((d) => U.cleanLabel(dom().textOf(d), 120))
      .filter(Boolean);
    out.errors = messages(document, ERRORS).filter((t) => !REQUIRED_NOTE.test(t));
    // Messages already answered (Workday's "Errors Found" stays until the step is sent again, whatever is typed
    // meanwhile): "Apply for me" may press again once each field they were about is put right.
    const stale = new Set((opts && opts.stale) || []);
    out.ready = !!next && !out.final && !out.blockers.length && !out.errors.some((t) => !stale.has(t));
    return out;
  }

  const THANKS = /\bthank(s| you)\b|\bapplication (has been |was |is )?(received|submitted|sent|complete)\b/i;
  const WENT_WRONG =
    /\b(sorry|went wrong|unknown error|error occurred|unexpected error|try again|unavailable|timed out|expired)\b/i;

  /**
   * What is where a form was filled: { stands } while it is there still, or what comes after one is (another step's
   * boxes, a step bar, a button that goes on or sends, thanks for applying); else `said`, the page's own words when it
   * says what went wrong. Workable drew "Sorry, an unknown error occurred" in place of the form when an upload failed. A
   * chat's box, in a frame of its own beside that, isn't the form.
   */
  function standing(scan) {
    const { fields, results } = scan;
    const own = (f, i) =>
      !/^(page|optIn)$/.test((results[i] && results[i].type) || '') && !closestAcrossShadow(f.el, PAGE_CHROME);
    const goes = (c) => A().submits(c.text) || ['next', 'continue'].includes(A().stepIntent(c.text));
    if (window.top !== window && fields.length && fields.every(writes) && !hasForm(scan))
      return { stands: false, said: '' };
    if (fields.some(own) || progress(document) || controls(document).some(goes)) return { stands: true, said: '' };
    const lines = String((document.body && document.body.innerText) || '').split(/\n+/);
    // (lib/applied.js, which knows a confirmation in six languages, is in the page once an application was logged.)
    const sent = JTF.applied
      ? JTF.applied.statements(document).some((s) => !s.elsewhere)
      : lines.join(' ').length < 4000 && lines.some((l) => THANKS.test(l));
    if (sent) return { stands: true, said: '' };
    return { stands: false, said: U.cleanLabel(lines.find((l) => WENT_WRONG.test(l)) || '', 100) };
  }

  /**
   * Click the step's own "Next" (`label`, as stepState() read it), when the step is still ready: everything on it
   * filled, no error showing, and not the step that submits. { clicked } or { refused }.
   */
  async function advance(scan, label, opts) {
    const st = stepState(scan, opts);
    if (st.formKind === 'checkout') return { refused: 'checkout form', state: st };
    if (!st.application) return { refused: 'not an application', state: st };
    if (!st.ready || st.next !== label) return { refused: 'not ready', state: st };
    const target = nextControl(scan.fields, !!st.progress);
    if (!target || target.text !== label) return { refused: 'no such control', state: st };
    // The last word: the wording must still pass, and never one that sends.
    if (
      A().denied(target.text) ||
      A().submits(target.text) ||
      isCheckoutSubmit(target.text) ||
      !['next', 'continue'].includes(A().stepIntent(target.text))
    )
      return { refused: 'not an allowed control', state: st };
    const res = await pressPast(target.el, sameStepControl);
    return res.ok ? { clicked: target.text, declined: res.declined, state: st } : { refused: res.reason, state: st };
  }

  // The sections that hold your education, your jobs and your languages, one entry after another, by their titles.
  const ENTRY_SECTIONS = {
    edu: /^(?:education|education history|academic history|academic background|education and qualifications|qualifications)$/,
    exp: /^(?:work experience|experience|employment|employment history|work history|professional experience|previous employment|career history)$/,
    lang: /^(?:languages?|language skills?|language proficienc(?:y|ies))$/,
  };
  // What an "Add" says it adds, when it says: Paylocity's "Add Work History" and "Add Education".
  const ADDS = {
    edu: /\b(?:education|school|degree|qualification)\b/,
    exp: /\b(?:experience|work history|employment|job|position|role)\b/,
    lang: /\blanguage\b/,
  };
  const SECTION_HEADING = 'h1, h2, h3, h4, h5, h6, [role="heading"], legend';
  // A section's own title that is no heading: Workable's <p>Education <small>(Optional)</small></p> beside its "+ Add",
  // Paylocity's <div class="section-heading">Work History</div> over its "Add Work History".
  const SECTION_LABEL = 'p, label, span, div';
  // What a box of text alone may hold beside its words: any other child makes it a part of the page.
  const WORDS = 'span, small, em, i, b, strong, sup, abbr';
  const FIELDS =
    'input:not([type="hidden"]), textarea, select, [role="checkbox"], [role="combobox"], [contenteditable="true"]';
  const ENTRY_ITEM = 'li, [role="listitem"]';
  // A plain button sends no form: the only kind of entry save pressed.
  const PLAIN_BUTTON = 'button[type="button"], input[type="button"]';
  const DIALOGS = '[role="dialog"], [role="alertdialog"], dialog[open], [aria-modal="true"]';
  // Only those showing: a page keeps hidden ones ready (a cookie panel, the dialog an "Add" opens).
  const shownDialogs = () => queryAllDeep(document, DIALOGS).filter(shown);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const fieldsIn = (el) => queryAllDeep(el, FIELDS).filter(shown);

  /** `read`, done when it is first asked for and not again. */
  const once =
    (read, was = null) =>
    () =>
      (was = was || read());

  /** A title's words without the form's mark: "Education (Optional)" and "Work Experience *" read "education", … */
  const unmarked = (s) => U.normalize(s).replace(/\s+(?:optional|required)$/, '');

  /** Do these words stand over one box alone, with no "Add" beside it? They are its label, however deep they are. */
  function labelsField(el) {
    let box = parentAcrossShadow(el);
    while (box && box !== document.body && !fieldsIn(box).length) box = parentAcrossShadow(box);
    return !!box && fieldsIn(box).length === 1 && !addsIn(box).length;
  }

  /**
   * The titles in `root` that `re` names: its headings, and the short texts that title a section without being a
   * heading (a <p>, <span> or <div> of words alone, or a <label> of no field), never a field's own label, what a list
   * shows chosen (an Industry of "Education") or a button's words.
   */
  function sectionTitles(root, re) {
    return queryAllDeep(root, `${SECTION_HEADING}, ${SECTION_LABEL}`).filter((el) => {
      const bare = el.localName === 'div' && !el.matches(SECTION_HEADING);
      if (bare && !Array.from(el.children).every((c) => c.matches(WORDS))) return false;
      if (el.textContent.length > 80 || !re.test(unmarked(el.textContent))) return false;
      if (!el.matches(SECTION_HEADING)) {
        // A saved entry's own words (Workable's card: a job whose Industry is "Education") title nothing.
        if (closestAcrossShadow(el, `${ENTRY_ITEM}, dl, dd, dt`)) return false;
        const own = el.localName === 'label' ? !el.control && !el.htmlFor : true;
        if (!own || fieldsIn(el).length) return false;
        const up = parentAcrossShadow(el);
        if (up && closestAcrossShadow(up, `label, ${SECTION_HEADING}, ${CLICKABLE}`)) return false;
        if (bare && (closestAcrossShadow(el, '[role="combobox"], [role="listbox"]') || labelsField(el))) return false;
      }
      return shown(el) && re.test(unmarked(dom().textOf(el)));
    });
  }

  /** The controls in `root` that add an entry, the disabled ones too (Workable's "+ Add" while its editor is open). */
  const addsIn = (root) =>
    queryAllDeep(root, CLICKABLE).filter(
      (el) => shown(el) && !closestAcrossShadow(el, '[data-jtf-ui]') && A().stepIntent(controlText(el)) === 'add',
    );

  /** Is `el` in this section: in its box, and between its title and the next one when that box holds both? */
  const inSection = (section, el) => (section.parts || [section.el]).some((part) => containsAcrossShadow(part, el));
  const controlsOf = (section) => controls(section.el).filter((c) => inSection(section, c.el));

  /**
   * The section titled "Education", "Work Experience" or "Languages" (`kind` edu / exp / lang) that has its own "Add":
   * { el } or null. A title and an "Add" alone in a header (Workable's "Education (Optional)  + Add") head the box
   * around them, whose list holds the entries. Breezy's "Work History" and "Education" share a box, one after the
   * other: what lies between a title and the next is its section ({ el: the box, parts }). A <div> may be anything (the
   * job's own "Experience" over "2 years"), so it comes last, and with boxes that aren't an entry's between it and an "Add",
   * only one that says what it adds is its own: never the "+ Add" of your links. `seen()`: the page as read, by which
   * boxes in no list are an entry's: those whose every known question is of its kind.
   */
  function entrySection(kind, seen = null) {
    const others = new RegExp(
      Object.keys(ENTRY_SECTIONS)
        .filter((k) => k !== kind)
        .map((k) => ENTRY_SECTIONS[k].source)
        .join('|'),
    );
    // Never as far as the page around this section and another.
    const holdsOther = (a) => sectionTitles(a, others).length > 0;
    const plain = (h) => h.localName === 'div' && !h.matches(SECTION_HEADING);
    /** Are these boxes an entry's own, by what is known of them? */
    const ofKind = (boxes) => {
      const types = seen ? boxes.map((f) => typeIn(seen(), f)).filter(Boolean) : [];
      return types.length > 0 && types.every((t) => t.startsWith(kind + '.'));
    };
    const titles = sectionTitles(document, ENTRY_SECTIONS[kind]);
    for (const h of [...titles.filter((t) => !plain(t)), ...titles.filter(plain)]) {
      const theirs = (boxes, adds) =>
        plain(h) &&
        boxes.some((b) => fieldsIn(b).length) &&
        !adds.some((add) => ADDS[kind].test(U.normalize(controlText(add)))) &&
        !ofKind(boxes.flatMap(fieldsIn));
      let head = h;
      for (let a = parentAcrossShadow(h), i = 0; a && a !== document.body && i < 4; a = parentAcrossShadow(a), i++) {
        const next = sectionTitles(a, others);
        if (next.length) {
          const parts = [head];
          for (let n = head.nextElementSibling; n && !n.matches(SECTION_HEADING); n = n.nextElementSibling) {
            if (n.querySelector(SECTION_HEADING) || next.some((t) => containsAcrossShadow(n, t))) break;
            parts.push(n);
          }
          const adds = parts.flatMap(addsIn);
          if (adds.length === 1 && !theirs(parts, adds)) return { el: a, parts };
          break;
        }
        head = a;
        const adds = addsIn(a);
        if (!adds.length) continue;
        if (theirs([a], adds)) break;
        const up = parentAcrossShadow(a);
        const header = !fieldsIn(a).length && !queryAllDeep(a, ENTRY_ITEM).length;
        // Every field of the box around the header in one of its entries: the section, not the form around it.
        const listed = (box) => {
          const loose = fieldsIn(box).filter((f) => !containsAcrossShadow(box, closestAcrossShadow(f, ENTRY_ITEM)));
          return !loose.length || ofKind(loose);
        };
        if (header && up && up !== document.body && !holdsOther(up) && addsIn(up).length === adds.length && listed(up))
          return { el: up };
        return { el: a };
      }
    }
    return null;
  }

  /** What a field was read as in a scan, '' for nothing. */
  const typeIn = (scan, el) => (scan.results[scan.fields.findIndex((f) => f.el === el)] || {}).type || '';

  /** How many entries a section holds: the distinct entries its fields are planned into. */
  function entriesIn(section, kind, scan) {
    const seen = new Set();
    scan.fields.forEach((f, i) => {
      const r = scan.results[i];
      if (inSection(section, f.el) && r && r.type && r.type.startsWith(kind + '.')) seen.add(r.index || 0);
    });
    return seen.size;
  }

  /**
   * How many entries a section keeps as cards, each with its own "Edit": Workable's saved "University of Cambridge"
   * with "Edit University of Cambridge" and "Delete University of Cambridge".
   */
  const savedIn = (section) => controlsOf(section).filter((c) => /^edit\b/.test(U.normalize(c.text))).length;

  // What an entry needs before a section that puts each new one on top is given it: Workable's "School*" and "Title*".
  const KEY_TYPE = { edu: 'edu.school', exp: 'exp.title' };

  /**
   * Does the section put a new entry above those it keeps? Workable's lists do: its editor opens at the top of the
   * list, and the saved card stays there.
   */
  const topsList = (section) => !!section.el.querySelector('[data-ui="add-section"]');

  /**
   * Which of your entries the section's next one is, `saved` already kept: the next in your profile's order, or, in a
   * section that puts each new one on top, the one before the last added (only those with what it needs), so the form
   * ends up in your order (your current job first, as on your CV). Null when none is left to give it.
   */
  function nextEntry(section, kind, profile, saved) {
    if (!topsList(section)) return saved;
    const list =
      kind === 'lang' ? JTF.fields.languageEntries(profile) : kind === 'edu' ? profile.education : profile.experience;
    const key = KEY_TYPE[kind];
    const usable = (list || [])
      .map((_, i) => i)
      .filter((i) => !key || JTF.fields.resolve(key, profile, { index: i, jobContext: true }));
    return saved < usable.length ? usable[usable.length - 1 - saved] : null;
  }

  /** The saves of an entry's editor in `root` ("Update", stepIntent 'save-entry'), plain buttons only. */
  const savesIn = (root) =>
    controls(root).filter((c) => A().stepIntent(c.text) === 'save-entry' && c.el.matches(PLAIN_BUTTON));

  /**
   * The open editor of one entry in a section, kept by its own save: { el (the box of its fields), save, fields } or
   * null. One already open counts only while the section's "Add" can't be used (Workable disables it until
   * "Update"); one an "Add" just opened is the one whose save wasn't there before the click (`before`: the saves there
   * were). Never the section itself: a "Save" under rows of fields is no entry's editor.
   */
  function entryEditor(section, before) {
    if (!before && controlsOf(section).some((c) => A().stepIntent(c.text) === 'add')) return null;
    for (const save of savesIn(section.el)) {
      if ((before && before.has(save.el)) || !inSection(section, save.el)) continue;
      for (let a = parentAcrossShadow(save.el); a && a !== section.el; a = parentAcrossShadow(a)) {
        const fields = fieldsIn(a);
        if (fields.length) return { el: a, save, fields };
      }
    }
    return null;
  }

  /** Has anything been typed or ticked in this editor (by the person, or by a fill whose save was turned down)? */
  const typedIn = (editor) =>
    editor.fields.some((el) => {
      if (el.getAttribute('role') === 'checkbox') return el.getAttribute('aria-checked') === 'true';
      if (el.type === 'checkbox' || el.type === 'radio') return el.checked;
      if (el.localName === 'select') return el.selectedIndex > 0;
      return !!String(el.localName === 'input' || el.localName === 'textarea' ? el.value : el.textContent).trim();
    });

  /**
   * A question outside the section your entries went into, past the last of them, is about the first: Tidal Partners'
   * own "School *", "Graduation Year *" and "Major *", once both of your schools were added under "Education" above, were
   * left empty as a third one's.
   */
  function ownQuestions(scan, profile) {
    for (const [kind, list] of [
      ['edu', profile.education],
      ['exp', profile.experience],
    ]) {
      const past = scan.results.filter(
        (r) => r && (r.type || '').startsWith(kind + '.') && r.index >= (list || []).length,
      );
      const section = past.length && (list || []).length ? entrySection(kind) : null;
      // (Only where the section holds every entry of yours: a third block beside it is a third entry's.)
      if (!section || entriesIn(section, kind, scan) < list.length) continue;
      scan.results.forEach((r, i) => {
        if (past.includes(r) && !inSection(section, scan.fields[i].el)) Object.assign(r, { index: 0, entry: false });
      });
    }
  }

  /**
   * The entry an open editor's fields are for: the next after those its section keeps (Workable's experience editor
   * under one saved job is for your second job), whatever the page's order makes of them. Sets `index` in a scan's
   * results (main.js scan()).
   */
  function entryIndexes(scan, profile) {
    if (profile) ownQuestions(scan, profile);
    // Most pages have no entry editor: looked for only when a plain button says "Update" or "Save".
    const saves = queryAllDeep(document, PLAIN_BUTTON).filter((el) => A().stepIntent(controlText(el)) === 'save-entry');
    if (!saves.some(shown)) return;
    for (const kind of Object.keys(ENTRY_SECTIONS)) {
      const at = scan.fields
        .map((f, i) => i)
        .filter((i) => scan.results[i] && scan.results[i].type && scan.results[i].type.startsWith(kind + '.'));
      if (!at.length) continue;
      const section = entrySection(kind, () => scan);
      const editor = section && entryEditor(section);
      if (!editor) continue;
      const index = profile ? nextEntry(section, kind, profile, savedIn(section)) : savedIn(section);
      if (index == null) continue;
      for (const i of at) if (containsAcrossShadow(editor.el, scan.fields[i].el)) scan.results[i].index = index;
    }
  }

  /**
   * Press the save of the entry editor `editorEl` in the section `kind`, checked once more: the editor still stands
   * in that section, the wording still passes stepIntent() as an entry's save and never as one that sends, it is a
   * plain button inside the editor, and the editor still holds every field the fill just put in (`filled`). Returns
   * { clicked } or { refused }.
   */
  function saveEntry(kind, editorEl, filled, seen) {
    const section = entrySection(kind, seen);
    if (!section || !editorEl.isConnected || !inSection(section, editorEl) || editorEl === section.el)
      return { refused: 'no entry editor open' };
    const saves = savesIn(editorEl);
    if (saves.length !== 1) return { refused: 'no single save' };
    const t = saves[0];
    if (
      A().stepIntent(t.text) !== 'save-entry' ||
      A().denied(t.text) ||
      A().submits(t.text) ||
      isCheckoutSubmit(t.text) ||
      t.el.matches(SUBMIT_TYPE) ||
      !t.el.matches(PLAIN_BUTTON)
    )
      return { refused: 'not an allowed control' };
    if (!filled.length || !filled.every((el) => containsAcrossShadow(editorEl, el)))
      return { refused: 'not the editor that was filled' };
    // Only that button itself: one laid over it that says the same (a sticky "Save" bar that sends the form) is never
    // pressed in its place.
    const res = press(t.el, () => false);
    return res.ok ? { clicked: t.text } : { refused: res.reason };
  }

  /** "first", "second"… for the entries a note names. */
  const ordinal = (n) => ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'][n - 1] || `${n}th`;
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const ENTRY_NOUNS = { edu: 'education', exp: 'job', lang: 'language' };
  /** An entry of a section by its place in it ("second education entry"), for a note. */
  const entryName = (kind, index) => `${ordinal(index + 1)} ${ENTRY_NOUNS[kind]} entry`;
  /** “Job title”, “School”, for a note. */
  const quoted = (labels) => labels.map((l) => `“${l}”`).join(', ');

  /**
   * Make room for each of your education and job entries and each language you list, in a section titled "Education",
   * "Work Experience" or "Languages" that holds fewer entries than your profile has (Workday's My Experience starts
   * with none): its own "Add" ("Add Another") is clicked once per missing entry, while each click adds one. An "Add"
   * that opens an editor of its own (Workable's, kept with "Update") has it filled with your next entry by
   * `fillEntry(editor, kind, index)` (main.js, the rules alone: resolves to { filled, empty, required }, the fields put
   * in, the required ones left empty and what those ask for) and saved, before the next "Add", which waits for an
   * entry with what the last editor required; an editor already open and typed in is left. A button that opens a
   * dialog instead is closed again and left alone. `scanner()` reads the page afresh. Resolves to { added, notes, made
   * (the rows an "Add" drew: { kind, index }), banner (the one of the notes that is over and done with), covered (an
   * "Add" had something else over it), at (the last "Add" it came to) }.
   */
  async function addEntries(profile, scanner, fillEntry) {
    const want = {
      edu: (profile.education || []).filter((e) => e && (e.school || e.degree)).length,
      exp: (profile.experience || []).filter((e) => e && (e.company || e.title)).length,
      lang: JTF.fields.languageEntries(profile).length,
    };
    let added = 0;
    let banner = '';
    const [notes, made] = [[], []];
    let covered = false;
    let at = null; // the last "Add"
    for (const kind of ['edu', 'exp', 'lang']) {
      // One section's "Add" under a cookie banner means every section's is: said once.
      if (covered) break;
      // What this section's editor requires ("exp.title" for Workable's "Title*"), once one has been filled.
      let required = [];
      for (let i = 0; i < 6; i++) {
        let page = once(scanner);
        let section = entrySection(kind, page);
        if (!section) break;
        let editor = entryEditor(section);
        // One typed in already (by you, or by a fill whose save was turned down) is yours to finish.
        if (editor && typedIn(editor)) break;
        const before = savedIn(section) + (editor ? 0 : entriesIn(section, kind, page()));
        if (before >= want[kind]) break;
        const what = `your ${entryName(kind, before)}`;
        const nth = nextEntry(section, kind, profile, before);
        const lacks =
          nth == null
            ? [KEY_TYPE[kind]].filter(Boolean)
            : required.filter((t) => !JTF.fields.resolve(t, profile, { index: nth, jobContext: true }));
        if (nth == null && !lacks.length) break;
        if (lacks.length) {
          notes.push(
            `${cap(what)} wasn’t added: the form needs ${quoted(lacks.map(JTF.fields.labelOf))}, which it hasn’t got.`,
          );
          break;
        }
        if (!editor) {
          const adds = controlsOf(section).filter((c) => A().stepIntent(c.text) === 'add' && !A().denied(c.text));
          const add = adds.filter((c) => ADDS[kind].test(U.normalize(c.text))).pop() || adds.pop();
          const dialogs = new Set(shownDialogs());
          const saves = new Set(savesIn(section.el).map((c) => c.el));
          if (!add) break;
          at = add.el;
          // (Paylocity's "Add Work History" is a button of no type, which in a <form> would send it.)
          const pressed = await pressPast(add.el, sameStepControl, true);
          if (pressed.declined) banner = `The cookie banner over the form was turned down (“${pressed.declined}”).`;
          if (pressed.declined) notes.push(banner);
          if (!pressed.ok) {
            // Workable's cookie banner over the form until it is answered: a click there would land on the banner.
            covered = pressed.reason === 'covered';
            if (covered)
              notes.push(
                `${cap(what)} wasn’t added: something in front of the form (a cookie banner or a dialog) covers its “${add.text}”. Close it, then fill again.`,
              );
            break;
          }
          let grew = false;
          for (let waited = 0; waited < 2500 && !grew && !editor; waited += 250) {
            await sleep(250);
            page = once(scanner);
            section = entrySection(kind, page);
            editor = section && entryEditor(section, saves);
            grew = !editor && !!section && entriesIn(section, kind, page()) > before;
          }
          if (grew) {
            added++;
            made.push({ kind, index: before });
            continue;
          }
          if (!editor) {
            // An "Add" that opened a dialog ("Add a job" in a modal) rather than a row: closed again, the entry yours.
            const opened = shownDialogs().filter((d) => !dialogs.has(d));
            if (opened.length) await JTF.fill.closeDialogs(document, opened);
            break;
          }
        }
        // Your entry `nth` goes in: the next after those the section keeps, in the order the form will show them.
        const put = fillEntry ? await fillEntry(editor.el, kind, nth) : { filled: [], empty: [], required: [] };
        required = put.required;
        if (put.empty.length) {
          notes.push(`${cap(what)} is open but not saved: the form needs ${quoted(put.empty)}, which it hasn’t got.`);
          break;
        }
        const res = saveEntry(kind, editor.el, put.filled, once(scanner));
        if (!res.clicked) {
          notes.push(`${cap(what)} is open but not saved: check it and press its “${editor.save.text}” yourself.`);
          break;
        }
        // Kept once the editor has closed (React may draw the card in the editor's own box) and a card more shows.
        let kept = false;
        for (let waited = 0; waited < 2500 && !kept; waited += 250) {
          await sleep(250);
          const now = entrySection(kind, once(scanner));
          kept = (!editor.el.isConnected || !savesIn(editor.el).length) && !!now && savedIn(now) > before;
        }
        if (!kept) {
          // Turned down ("This is a required field."): the editor stays open with what was put in, for you to finish.
          notes.push(`The form didn’t take ${what}: check its boxes and press “${res.clicked}” yourself.`);
          break;
        }
        added++;
      }
    }
    return { added, notes, made, banner, covered, at };
  }

  /**
   * Wait, `max` at most, for an "Add" to come clear of what a document that has just gone in keeps over it: the dialog
   * that asked for it (Paylocity's "Upload your resume and we'll automatically fill out your application"), or the veil
   * drawn while it is read ("Analyzing work history..."). A cookie banner that `was` there before is not waited for.
   */
  async function clearOf(el, was, max) {
    const asks = () => shownDialogs().some((d) => d.querySelector('input[type="file"]'));
    const over = () => el.isConnected && !!underAt(el).top && (!was || asks());
    for (let waited = 0; waited < max && over(); waited += 250) await sleep(250);
  }

  /* ------------------------------------------------------------- waiting */

  let waiter = null;

  /**
   * Watch the page until what blocked its submit is done (a CAPTCHA solved, the terms accepted), then tell the
   * background (which checks again and clicks). Gives up after `timeout` ms. `opts.password`: waits for the password box
   * instead, which a sign-in that asks for the email first shows on the same page once the person presses its "Next".
   */
  function wait(token, scanner, timeout, opts) {
    stopWait();
    const started = Date.now();
    let timer = null;
    const send = (msg) =>
      JTF.api.runtime.sendMessage(Object.assign({ type: 'jtf:flow-ready', token }, msg)).catch(() => {});
    const check = () => {
      if (!waiter) return;
      const st = analyze(scanner(), opts);
      if (opts && opts.password ? /^(login|signup|verify)$/.test(st.kind) : st.ready) {
        stopWait();
        send({});
      } else if (Date.now() - started > timeout) {
        stopWait();
        send({ timedOut: true });
      }
    };
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(check, 400);
    });
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    // A solved CAPTCHA only changes a hidden field's value, which no observer sees: look every second too.
    const interval = setInterval(check, 1000);
    const onInput = () => setTimeout(check, 200);
    document.addEventListener('change', onInput, true);
    waiter = () => {
      observer.disconnect();
      clearInterval(interval);
      clearTimeout(timer);
      document.removeEventListener('change', onInput, true);
    };
    return true;
  }

  function stopWait() {
    if (waiter) waiter();
    waiter = null;
    return true;
  }

  JTF.flow = {
    analyze,
    questionnaire,
    asksOpenly,
    click,
    stepState,
    advance,
    addEntries,
    clearOf,
    entryName,
    entryIndexes,
    wait,
    stopWait,
    gave,
    typed,
    followSignins,
    // Whether the page is still watching for what blocks its submit (for the background's tests).
    waiting: () => !!waiter,
    captcha,
    inCaptcha,
    formKindOf,
    hasForm,
    contact,
    appliesHere,
    standing,
    queryAllDeep,
    parentAcrossShadow,
    closestAcrossShadow,
    containsAcrossShadow,
    /** The page's own error messages (banners, alerts), as a step's are read. */
    pageErrors: () => messages(document, ERRORS).filter((t) => !REQUIRED_NOTE.test(t)),
    portal: () => A().portal(location.href, hints()),
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
