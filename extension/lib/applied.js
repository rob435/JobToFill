/*
 * JobToFill — was the application sent? Read off the page after the person presses its last button: the recruiting
 * system's own confirmation address (Greenhouse's …/confirmation, Lever's …/thanks), its own confirmation box
 * (Ashby's), or the words themselves ("Your application has been submitted").
 *
 *   byAddress(url)                 → is this a recruiting system's own confirmation page?
 *   sends(text)                    → does a button with this wording send an application ("Submit", "Bewerbung absenden")?
 *   carriesOn(text)                → does it only move on or save ("Next", "Save and Continue")?
 *   statements(doc)                → what the page says about an application having been sent: [{ quote, strong, … }]
 *   confirmation(doc, { url, pressed, before }) → { how: 'address' | 'element' | 'words', quote } | null
 *
 * The same words stand in postings ("Once your application has been submitted…"), privacy notices, hiring steps
 * ("1. Application received") and lists of past applications, so words count only after the person's own press, when
 * they weren't on the page before it (`before`), and said as done, about this application, where a page says its news.
 * Read-only: nothing here clicks, and nothing leaves the browser. Pure over a document: runs in pages
 * (content/applied.js), the background (addresses, press wording) and the Node unit tests.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  const flat = (s) => (s == null ? '' : String(s)).replace(/\s+/g, ' ').trim();

  /* --------------------------------------------------------------- address */

  // Seen on the live sites: job-boards.greenhouse.io/{board}/jobs/{id}/confirmation (and the embed's
  // /embed/job_app/confirmation?for=…&token=…), jobs.lever.co/{company}/{id}/thanks, and Workday's
  // {site}/jobTasks/completed/application or, applying without signing in, ?Job_Application_ID=….
  const ADDRESSES = [
    [
      /(^|\.)greenhouse\.io$/,
      (u) => /\/(?:jobs\/\d+|job_app|application_form\/[^/]+)\/confirmation\/?$/i.test(u.pathname),
    ],
    [/^jobs\.(eu\.)?lever\.co$/, (u) => /^\/[^/]+\/[0-9a-f-]{36}\/thanks\/?$/i.test(u.pathname)],
    [
      /(^|\.)(myworkdayjobs|myworkdaysite)\.com$/,
      (u) => /\/jobTasks\/completed\/application\b/i.test(u.pathname) || u.searchParams.has('Job_Application_ID'),
    ],
  ];

  function byAddress(url) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return false;
    }
    return ADDRESSES.some(([host, is]) => host.test(u.hostname) && is(u));
  }

  // Boxes that hold nothing but the news that it went: Ashby's, Lever's, Greenhouse's older boards'.
  const BOXES = '.ashby-application-form-success-container, [data-qa="msg-submit-success"], #application_confirmation';

  /* ----------------------------------------------------------------- press */

  const norm = (s) => JTF.util.normalize(s).slice(0, 80);
  const NOT_AN_APPLICATION =
    /\b(?:pay|payment|order|purchase|buy|check ?out|donat\w+|code|feedback|message|enquiry|comment)\b/;
  // The last button in German, French, Spanish, Italian, Dutch and Portuguese (accents gone, as normalize() leaves them).
  const SENDS =
    /^(?:jetzt |ihre |deine |meine )*(?:bewerbung )?(?:absenden|abschicken|senden|einreichen|bewerben)$|^(?:envoyer|soumettre|transmettre)(?: (?:ma|votre|la) candidature)?$|^postuler(?: maintenant)?$|^(?:enviar|presentar)(?: (?:mi |tu |la |a |minha )?(?:solicitud|candidatura|postulacion))?$|^(?:invia|inviare)(?: (?:la )?(?:mia |tua )?candidatura)?$|^candidati(?: ora)?$|^(?:sollicitatie )?(?:verzenden|versturen|verstuur|indienen)$|^solliciteer(?: nu)?$/;
  const CARRIES_ON =
    /^(?:next|continue|proceed|back|previous|save|search|sign ?in|log ?in|sign ?up|register|create|add|update|upload|filter|cancel|close|delete|remove|verify|go)\b/;

  /** Does a button with this wording send an application: the press that is always the person's? */
  function sends(text) {
    const t = norm(text);
    if (!t || NOT_AN_APPLICATION.test(t)) return false;
    return JTF.accounts.submits(t) || SENDS.test(t) || /^confirm(?: and (?:submit|send|apply))?$/.test(t);
  }

  const carriesOn = (text) => CARRIES_ON.test(norm(text));

  /* ----------------------------------------------------------------- words */

  const NOUN = /application|bewerbung|candidature|solicitud|candidatura|postulación|sollicitatie/i;
  const WORDS = /appl[iy]|submi|bewerb|candidat|solicitud|postula|sollicit/i;
  // Said as done, about your application.
  const STRONG = [
    /\byour (?:[\p{L}\p{N}’'-]+ ){0,5}?application(?: form)?(?: (?:for|to) [^.!?]{1,140}?)?(?: has| have| was| is|’s|'s)(?: now| successfully| safely)*(?: been)?(?: now| successfully| safely)* (?:submitted|received|sent|lodged)\b/iu,
    /\bwe(?:[’']ve| have)?(?: now| successfully| safely)* received your (?:[\p{L}\p{N}’'-]+ ){0,5}?application\b/iu,
    /\byou(?:[’']ve| have) (?:now )?(?:successfully )?(?:submitted|sent|completed) your (?:[\p{L}\p{N}’'-]+ ){0,5}?application\b/iu,
    /\byou(?:[’']ve| have) (?:now )?(?:successfully applied|applied successfully)\b/i,
    /\bthank(?:s| you)[^.!?]{0,20} for submitting your (?:[\p{L}\p{N}’'-]+ ){0,5}?application\b/iu,
    /\b(?:ihre|deine) bewerbung(?: (?:für|als|bei) [^.!?]{1,140}?)? (?:wurde|ist)(?: bei uns)?(?: erfolgreich)? (?:übermittelt|abgeschickt|abgesendet|versendet|gesendet|eingereicht|eingegangen)\b/i,
    /\bwir haben (?:ihre|deine) bewerbung (?:erfolgreich )?erhalten\b/i,
    /\bvotre candidature(?: (?:pour|à|au) [^.!?]{1,140}?)? (?:a|est)(?: bien| été| correctement)+ (?:envoyée|transmise|enregistrée|reçue|soumise|prise en compte)/i,
    /\bnous avons bien reçu votre candidature\b/i,
    /\b(?:tu|su) (?:solicitud|candidatura|postulación) (?:ha sido|se ha|fue)(?: correctamente)? (?:enviad[oa]|recibid[oa]|registrad[oa])/i,
    /\bhemos recibido (?:tu|su) (?:solicitud|candidatura|postulación)\b/i,
    /\b(?:la )?(?:tua|sua) candidatura è stata (?:correttamente )?(?:inviata|ricevuta|registrata)/i,
    /\b(?:je|uw) sollicitatie is (?:succesvol |goed )?(?:verzonden|verstuurd|ontvangen|ingediend)\b/i,
    /\b(?:we|wij) hebben (?:je|uw) sollicitatie (?:goed |succesvol )?ontvangen\b/i,
    /\b(?:a )?sua candidatura foi (?:enviada|recebida|submetida)/i,
  ];
  // The whole of a heading: "Application submitted!", "Application received", "Application successfully submitted".
  const HEADLINE =
    /^(?:application|bewerbung|candidature|solicitud|candidatura|sollicitatie)(?: form)?(?: has been| was)?(?: successfully)? (?:submitted|received|sent|abgeschickt|eingegangen|envoyée|enviada|inviata|verzonden)(?: successfully)?[!. ]*$/i;
  // Thanks alone also opens a form ("Thank you for applying to Acme. Please answer a few questions"): it counts once
  // the form is gone.
  const THANKS = [
    /\bthank(?:s| you)[^.!?]{0,20} for (?:applying|(?:your|completing your) (?:(?!interest)[\p{L}\p{N}’'-]+ ){0,5}?application(?! (?:process|page|portal))|your submission)\b/iu,
    /\byour (?:[\p{L}\p{N}’'-]+ ){0,5}?application is (?:now complete|complete|on its way)\b/iu,
    // Workday's "Congratulations! You applied for …", by itself: never "Jobs you applied for" or "You applied to 3 jobs".
    /^(?:congratulations\W+)?you(?:[’']ve| have)?(?: now| successfully)* applied(?: successfully)?(?: (?:for|to) (?!\d)|\W*$)/i,
    /^application completed?[!. ]*$/i,
    /\b(?:vielen )?dank für (?:ihre|deine) bewerbung\b/i,
    /\bmerci (?:pour|de|d[’'])(?: votre candidature|avoir postulé| avoir postulé)/i,
    /\bgracias por (?:tu|su) (?:solicitud|candidatura|postulación|interés y postulación)/i,
    /\bgrazie per la (?:tua|sua) candidatura\b/i,
    /\bbedankt voor (?:je|uw) sollicitatie\b/i,
    /\bobrigad[oa] pela (?:sua|tua) candidatura\b/i,
  ];
  // Said of what will or may happen, not of what has: "Once your application has been submitted, …", "You will receive an
  // email when your application is received", "A copy of your application has been sent to…".
  const NOT_YET =
    /\b(?:once|when|whenever|after|before|until|till|if|unless|whether|should|as soon as|will|won[’']t|may|might|could|cannot|can(?! confirm)|please (?:check|confirm|make|wait|note when)|ensure|sure|how|why|not|never|no longer|unable|failed|error|cop(?:y|ies) of|link to|draft of|version of|sobald|wenn|nachdem|falls|ob|nicht|une fois|lorsque|dès que|quand|après|si|cuando|una vez|después|quando|dopo|se|als|zodra|nadat|wanneer|niet|assim que)\b[^.!?:]*$|[’']ll\b[^.!?:]*$/i;
  // …nor an application of before: "You have already applied", "applied for this job on 3 December".
  const BEFORE =
    /\b(?:already|previously|ago|last (?:week|month|year))\b|\bon (?:\d|mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i;

  /** One sentence's claim that an application was sent: { quote, strong } or null. */
  function claim(sentence) {
    const s = flat(sentence);
    if (!s || s.length > 420 || /\?\s*$/.test(s)) return null;
    if (HEADLINE.test(s)) return { quote: s, strong: true, bare: true };
    for (const [list, strong] of [
      [STRONG, true],
      [THANKS, false],
    ])
      for (const re of list) {
        const m = re.exec(s);
        if (!m || BEFORE.test(s) || /\bnot\b/i.test(m[0])) continue;
        // Up to the word itself: "what we do with your data once your application has been received".
        const upTo = m.index + Math.max(0, m[0].search(NOUN));
        if (NOT_YET.test(s.slice(0, upTo))) continue;
        // "A link to finish your application has been sent to your email address."
        if (/^ to (?:your|the) (?:e-?mail|inbox)/i.test(s.slice(m.index + m[0].length))) continue;
        return { quote: s, strong };
      }
    return null;
  }

  const sentences = (text) => flat(text).split(/(?<=[.!?…])\s+/);

  /* ------------------------------------------------------------------ page */

  const BLOCK =
    'h1, h2, h3, h4, h5, h6, p, li, td, th, dd, dt, label, legend, figcaption, blockquote, summary, button, a, option, div, section, article, main, body';
  // Where a page puts its news…
  const PROMINENT =
    'h1, h2, h3, h4, [role="heading"], [role="alert"], [role="status"], [aria-live="polite"], [aria-live="assertive"], dialog, [role="dialog"], [role="alertdialog"]';
  // …and where the same words are something else: menus and footers, a list of applications or of hiring steps, a button,
  // a question's own text.
  const ELSEWHERE =
    'nav, footer, aside, ul, ol, dl, [role="table"], [role="grid"], [role="list"], [role="row"], [role="listitem"], [role="tablist"], [role="navigation"], [role="contentinfo"], button, a, label, legend, option, select, textarea, blockquote, script, style, noscript, template, [data-jtf-ui]';

  /** Is an element shown? (A document without layout, in the unit tests, says so by its attributes.) */
  function shown(el) {
    if (typeof el.checkVisibility === 'function') return el.checkVisibility({ visibilityProperty: true });
    for (let n = el; n && n.getAttribute; n = n.parentElement)
      if (n.hasAttribute('hidden') || /display:\s*none|visibility:\s*hidden/i.test(n.getAttribute('style') || ''))
        return false;
    return true;
  }

  /** The document and the open shadow roots inside it (SmartRecruiters' and other web-component portals). */
  function scopes(doc) {
    const out = [doc];
    for (let i = 0; i < out.length && out.length < 200; i++)
      for (const el of out[i].querySelectorAll('*'))
        if (el.shadowRoot && !el.hasAttribute('data-jtf-ui')) out.push(el.shadowRoot);
    return out;
  }

  /** closest(), on through the shadow roots around an element. */
  function within(el, selector) {
    for (let n = el; n;) {
      if (n.closest && n.closest(selector)) return n.closest(selector);
      const top = n.getRootNode ? n.getRootNode() : null;
      n = top && top.host ? top.host : null;
    }
    return null;
  }

  /**
   * Is this a place where the words are something else (ELSEWHERE), or a table of data? A table laid out as a page
   * (SuccessFactors', iCIMS's) has no headings of its own and a row or two.
   */
  function elsewhere(el) {
    if (within(el, ELSEWHERE)) return true;
    const table = within(el, 'table');
    return !!table && (!!table.querySelector('th') || table.querySelectorAll('tr').length > 6);
  }

  /** Everything the page says of an application having been sent: [{ quote, strong, bare, prominent, elsewhere }]. */
  function statements(doc) {
    const out = [];
    const read = new Set();
    for (const scope of scopes(doc)) {
      const top = scope.body || scope;
      if (!top.querySelectorAll) continue;
      const walker = (scope.ownerDocument || scope).createTreeWalker(top, 4);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!WORDS.test(n.nodeValue || '')) continue;
        const parent = n.parentElement;
        const block = parent && (parent.closest(BLOCK) || parent);
        if (!block || read.has(block)) continue;
        read.add(block);
        // A block that holds a page's worth of text is a wrapper: only the words' own element is read.
        let text = block.textContent;
        if (text.length > 900) text = parent.textContent.length > 900 ? n.nodeValue : parent.textContent;
        for (const s of sentences(text)) {
          const c = claim(s);
          if (!c || !shown(parent)) continue;
          out.push({ ...c, prominent: !!within(parent, PROMINENT), elsewhere: elsewhere(parent) });
        }
      }
    }
    return out;
  }

  const CONTROLS =
    'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]):not([type="search"]), select, textarea, [contenteditable="true"], [role="combobox"], [role="textbox"], [role="radiogroup"]';

  /** How many boxes of a form the page shows, menus, search and footers aside. */
  function boxes(scope) {
    return scopes(scope).reduce(
      (n, s) =>
        n +
        [...s.querySelectorAll(CONTROLS)].filter(
          (el) => shown(el) && !within(el, 'nav, header, footer, aside, [role="search"], [data-jtf-ui]'),
        ).length,
      0,
    );
  }

  /** What a statement is known by, to tell whether it was there before the press. */
  const keyOf = (quote) => JTF.util.normalize(quote).slice(0, 160);

  /**
   * Does the page say this application was sent? A recruiting system's own confirmation address or box says so by
   * itself; words say so only once `pressed` (the person pressed what sends it), when they weren't there before the
   * press (`before`: keyOf each statement then), where a page puts its news or once the form is gone. Thanks alone
   * ("Thank you for applying") needs the form gone, and a heading or a page with little else on it.
   */
  function confirmation(doc, { url = '', pressed = false, before = [] } = {}) {
    if (byAddress(url)) {
      const said = statements(doc).find((s) => !s.elsewhere);
      const title = doc.querySelector('h1, h2, h3');
      return { how: 'address', quote: (said && said.quote) || flat(title && title.textContent).slice(0, 200) };
    }
    for (const scope of pressed ? scopes(doc) : [doc])
      for (const box of scope.querySelectorAll(BOXES))
        if (shown(box)) return { how: 'element', quote: flat(box.textContent).slice(0, 200) };
    if (!pressed) return null;
    const all = statements(doc);
    const fresh = all.filter((s) => !s.elsewhere && !before.includes(keyOf(s.quote)));
    if (!fresh.length) return null;
    // The same headline over and over is a list of applications and their states.
    const once = (s) => !s.bare || all.filter((o) => keyOf(o.quote) === keyOf(s.quote)).length < 3;
    const gone = boxes(doc) < 3;
    const page = doc.body || doc.documentElement;
    const short = () => flat(page.innerText || page.textContent).length < 4000;
    const hit = fresh.find(
      (s) => once(s) && (s.strong ? s.prominent || (gone && !s.bare) : gone && (s.prominent || short())),
    );
    return hit ? { how: 'words', quote: hit.quote.slice(0, 200) } : null;
  }

  const applied = { byAddress, sends, carriesOn, claim, statements, keyOf, boxes, confirmation };
  JTF.applied = applied;
  if (typeof module === 'object' && module.exports) module.exports = applied;
})(typeof globalThis !== 'undefined' ? globalThis : this);
