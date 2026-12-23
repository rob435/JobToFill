/*
 * JobToFill — was the application sent? Read off the page after the person presses its last button: the recruiting
 * system's own confirmation address (Greenhouse's …/confirmation, Lever's …/thanks), its own confirmation box
 * (Ashby's), or the words themselves ("Your application has been submitted").
 *
 *   byAddress(url)                 → is this a recruiting system's own confirmation page?
 *   sends(text)                    → does a button with this wording send an application ("Submit", "Bewerbung absenden")?
 *   carriesOn(text)                → does it only move on or save ("Next", "Save and Continue", "Submit and continue")?
 *   sendsElse(text)                → does it send something that is no application (a job alert, a payment)?
 *   statements(doc)                → what the page says about an application having been sent: [{ quote, strong, … }]
 *   confirmation(doc, { url, pressed, before }) → { how: 'address' | 'element' | 'words', quote } | null
 *   errors(doc)                    → what the page shows as wrong with its form, a key each
 *   refused(doc, { before })       → did the page turn the press down (`before`: errors() then), or ask for one more step?
 *   before(doc)                    → { quote, at } | null: the page says this very job was applied for already (Workday's
 *                                    "You've already applied for this job."); `at`: the day it gives (noon, ms) or 0
 *
 * The same words stand in postings ("Once your application has been submitted…"), privacy notices, hiring steps
 * ("1. Application received") and lists of past applications, so words count only after the person's own press, when
 * they weren't on the page before it (`before`), and said as done, about this application, where a page says its news,
 * with nothing beside them that says it isn't finished or couldn't be saved. In doubt it stays "Filled": the person can
 * say it went. before() is as careful the other way: never for a list of past applications, "if you have already
 * applied", a form's own question, or another job.
 * Read-only: nothing here clicks, and nothing leaves the browser. Pure over a document: runs in pages
 * (content/applied.js), the background (addresses, press wording) and the Node unit tests.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const { shown, sentencesWith, daysIn } = JTF.util;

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
    /\b(?:pay|payment|order|purchase|buy|check ?out|donat\w+|code|feedback|message|enquiry|comment|alerts?|jobs|profile|newsletter|subscri\w+|survey|search|filters?|link|(?:my|your|a) review)\b/;
  // The last button in German, French, Spanish, Italian, Dutch and Portuguese (accents gone, as normalize() leaves them).
  const SENDS =
    /^(?:jetzt |ihre |deine |meine )*(?:bewerbung )?(?:absenden|abschicken|senden|einreichen|bewerben)$|^(?:envoyer|soumettre|transmettre)(?: (?:ma|votre|la) candidature)?$|^postuler(?: maintenant)?$|^(?:enviar|presentar)(?: (?:mi |tu |la |a |minha )?(?:solicitud|candidatura|postulacion))?$|^(?:invia|inviare)(?: (?:la )?(?:mia |tua )?candidatura)?$|^candidati(?: ora)?$|^(?:sollicitatie )?(?:verzenden|versturen|verstuur|indienen)$|^solliciteer(?: nu)?$/;
  const CARRIES_ON =
    /^(?:next|continue|proceed|back|previous|save|search|sign ?in|log ?in|sign ?up|register|create|add|update|upload|filter|cancel|close|delete|remove|verify|go)\b/;
  const SENDS_A_STEP = /^(?:submit|finish|complete|send) (?:and )?(?:continue|proceed|next)\b/;

  /** Does a button with this wording send an application: the press that is always the person's? */
  function sends(text) {
    const t = norm(text);
    if (!t || NOT_AN_APPLICATION.test(t) || SENDS_A_STEP.test(t)) return false;
    return JTF.accounts.submits(t) || SENDS.test(t) || /^confirm(?: and (?:submit|send|apply))?$/.test(t);
  }

  const carriesOn = (text) => CARRIES_ON.test(norm(text)) || SENDS_A_STEP.test(norm(text));
  const sendsElse = (text) => NOT_AN_APPLICATION.test(norm(text));

  /* ----------------------------------------------------------------- words */

  const NOUN = /application|bewerbung|candidature|solicitud|candidatura|postulación|sollicitatie/i;
  const WORDS = /appl[iy]|submi|bewerb|beworben|candidat|solicitud|postul|sollicit|response/i;
  // Said as done, about your application.
  const STRONG = [
    /\byour (?:[\p{L}\p{N}’'-]+ ){0,5}?application(?: form)?(?: (?:for|to) [^.!?]{1,140}?)?(?: has| have| was| is|’s|'s)(?: now| successfully| safely)*(?: been)?(?: now| successfully| safely)* (?:submitted|received|sent|lodged)\b/iu,
    /\bwe(?:[’']ve| have)?(?: now| successfully| safely)* received your (?:[\p{L}\p{N}’'-]+ ){0,5}?application\b/iu,
    /\byou(?:[’']ve| have) (?:now )?(?:successfully )?(?:submitted|sent) your (?:[\p{L}\p{N}’'-]+ ){0,5}?application\b/iu,
    /\byou(?:[’']ve| have) (?:now )?(?:successfully applied|applied successfully)\b/i,
    /\bthank(?:s| you)[^.!?]{0,20} for (?:submitting|confirming) your (?:[\p{L}\p{N}’'-]+ ){0,5}?application\b/iu,
    // Oracle, opened from the link in its email.
    /\byou(?:[’']ve| have) confirmed your (?:job )?application\b/i,
    // iCIMS's profile and Taleo's submission are the application, where they are for a job.
    /\byou(?:[’']ve| have) successfully (?:submitted your profile|completed the submission process) for (?:this|the) (?:following )?(?:job|position|role|vacancy)\b/i,
    /\bwe(?:[’']ve| have)? received your submission for (?:this|the) (?:following )?(?:job|position|role|vacancy)\b/i,
    /\b(?:ihre|deine) bewerbung(?: (?:für|als|bei) [^.!?]{1,140}?)? (?:wurde|ist)(?: bei uns)?(?: erfolgreich)? (?:übermittelt|abgeschickt|abgesendet|versendet|versandt|gesendet|eingereicht|eingegangen)\b/i,
    /\b(?:sie haben sich|du hast dich)(?: [^.!?]{1,140}?)? erfolgreich (?:[^.!?]{1,140} )?beworben\b/i,
    /\bwir haben (?:ihre|deine) bewerbung (?:erfolgreich )?erhalten\b/i,
    /\bvotre candidature(?: (?:pour|à|au) [^.!?]{1,140}?)? (?:a|est)(?: bien| été| correctement)+ (?:envoyée|transmise|enregistrée|reçue|soumise|prise en compte)/i,
    /\bnous avons bien reçu votre candidature\b/i,
    /\bvous avez postulé avec succès(?!\p{L})/iu,
    /\b(?:tu|su) (?:solicitud|candidatura|postulación) (?:ha sido|se ha|fue)(?: correctamente)? (?:enviad[oa]|recibid[oa]|registrad[oa])/i,
    /\bhemos recibido (?:tu|su) (?:solicitud|candidatura|postulación)\b/i,
    /\b(?:la )?(?:tua|sua) candidatura è stata (?:correttamente )?(?:inviata|ricevuta|registrata)/i,
    /\b(?:je|uw) sollicitatie is (?:succesvol |goed )?(?:verzonden|verstuurd|ontvangen|ingediend)\b/i,
    /\b(?:we|wij) hebben (?:je|uw) sollicitatie (?:goed |succesvol )?ontvangen\b/i,
    /\b(?:a )?sua candidatura foi (?:enviada|recebida|submetida)/i,
  ];
  // The whole of a heading: "Application submitted!", "Application received", "Application successfully submitted",
  // "Bewerbung erfolgreich abgeschickt", "Candidatura inviata con successo".
  const HEADLINE =
    /^(?:application|bewerbung|candidature|solicitud|candidatura|sollicitatie)(?: form)?(?: has been| was)?(?: successfully| erfolgreich)? (?:submitted|received|sent|abgeschickt|versandt|gesendet|übermittelt|eingereicht|eingegangen|envoyée|enviada|inviata|verzonden)(?: successfully| avec succès| con éxito| correctamente| con successo)?[!. ]*$/i;
  // Thanks alone also opens a form ("Thank you for applying to Acme. Please answer a few questions"): it counts once
  // the form is gone.
  const THANKS = [
    /\bthank(?:s| you)[^.!?]{0,20} for (?:applying|(?:your|completing your) (?:(?!interest)[\p{L}\p{N}’'-]+ ){0,5}?application(?! (?:process|page|portal))|(?:completing )?your submission|taking the time to apply)\b/iu,
    /\byour (?:[\p{L}\p{N}’'-]+ ){0,5}?application is (?:now complete|complete|on its way|in(?=[!. ]*$))(?!\p{L})/iu,
    /\byour (?:[\p{L}\p{N}’'-]+ ){0,5}?application(?: form)? has been completed\b/iu,
    /\bwe(?:[’']ve got| have(?: got)?) your (?:[\p{L}\p{N}’'-]+ ){0,5}?application(?! on file)\b/iu,
    // Of an application only where the page speaks of one (another()): a Google Form's, a survey's too.
    /^submission (?:successful|complete)[!. ]*$|\byour (?:submission|response) (?:was successful|(?:has been|was) (?:successfully )?(?:received|recorded|submitted))\b/i,
    /\byou(?:[’']ve| have) (?:now )?(?:successfully )?completed your (?:[\p{L}\p{N}’'-]+ ){0,5}?application\b/iu,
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

  // What follows the words, right after them, and turns them round: "sent back because…", "submitted only when…",
  // "received as a draft".
  const TURNED =
    /^\s*(?:back\b|(?:only )?(?:once|when|if|after|unless|until)\b|(?:only )?(?:as|in) (?:a )?draft\b|pending\b)/i;
  // …and what a page says beside them when it isn't finished, or went wrong: "It is not finished yet", "Enter the code
  // to send your application", "we could not save it", "this vacancy has closed".
  const UNFINISHED = new RegExp(
    [
      /\bnot (?:yet |been |quite |fully )*(?:finished|completed?|submitted|sent|saved)\b/,
      /\b(?:is|has|was)n[’']t (?:yet |been |quite |fully )*(?:finished|completed?|submitted|sent|saved)\b/,
      /\b(?:could not|couldn[’']t|cannot|can[’']t|unable to|failed to) (?:be )?(?:saved?|submit(?:ted)?|sent|send (?:it|your)|store)\b/,
      /\b(?:could not|couldn[’']t|unable to|failed to) (?:be )?(?:process(?:ed)?|complete[d]?|receive[d]?) (?:it|you|your)\b/,
      /\bwent wrong\b|\ban error (?:has )?occurred\b|\btry again\b/,
      /\bbefore we can (?:receive|accept|submit|send|process)\b/,
      /\b(?:one|a) (?:more|last|final) step\b|\b(?:almost|nearly) (?:done|there|finished)\b/,
      /\bto (?:complete|finish|finali[sz]e|submit|send) (?:it|your (?:[\p{L}\p{N}’'-]+ ){0,3}?application)\b/,
      /\b\d+ (?:minutes|hours|days) to (?:complete|finish|submit)\b/,
      /\b(?:vacancy|role|position|job|posting)\b[^.!?]{0,30}\b(?:has|is|have)(?: now| already)? (?:closed|expired|been filled|no longer)\b/,
      /\bnoch nicht (?:abgeschlossen|vollständig|abgeschickt|gesendet|übermittelt)\b|\bkonnte nicht\b|\berneut versuchen\b/,
      /\bn[’']a pas (?:encore )?(?:été|pu)\b|\bréessayer\b|\bno se ha podido\b|\bint[eé]ntalo de nuevo\b/,
    ]
      .map((re) => re.source)
      .join('|'),
    'iu',
  );
  // What comes after an application that went: "One more step: complete your online assessment within 5 days".
  const A_TEST = /\b(?:assessments?|tests?|(?:video )?interviews?|games?)\b/i;
  // …which is no doubt of it when it may never be ("If something went wrong, email us"), or was before ("Thank you for
  // taking the time to complete your application").
  const NO_DOUBT = /\b(?:if|in case|should|whether|unless|time|effort|trouble|opportunity|wenn|falls|si)\b[^.!?]*$/i;

  /**
   * Does a text say an application isn't finished, or couldn't be saved? Not by the answer to a question ("Didn’t get an
   * email? Try again"); `sent`: nor by the test that comes next, once the page's own headline says it went.
   */
  const unfinished = (text, sent = false) =>
    sentences(text).some((s, i, all) => {
      const m = UNFINISHED.exec(s);
      if (!m || NO_DOUBT.test(s.slice(0, m.index))) return false;
      return !(/^try again\b/i.test(s) && /\?$/.test(all[i - 1] || '')) && !(sent && A_TEST.test(s));
    });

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
        const rest = s.slice(m.index + m[0].length);
        if (/^ to (?:your|the) (?:e-?mail|inbox)/i.test(rest) || TURNED.test(rest) || unfinished(rest)) continue;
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

  /** The text an element shows, a sentence to a line: headings and boxes are told apart, what is hidden is left out. */
  function shownText(top) {
    const out = [];
    let last = null;
    const walker = top.ownerDocument.createTreeWalker(top, 4);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!flat(n.nodeValue) || !el || el.closest('script, style, noscript, template, [data-jtf-ui]') || !shown(el))
        continue;
      const block = el.closest(BLOCK);
      if (block === last) out[out.length - 1] += n.nodeValue;
      else out.push(n.nodeValue);
      last = block;
    }
    return out.map((t) => flat(t).replace(/[^.!?…]$/, '$&.')).join(' ');
  }

  /** What stands beside a statement: the most of the page around it that is still about it, and any alert shown. */
  function beside(doc, at) {
    let box = at;
    let near = '';
    for (let n = at; n; n = n.parentElement) {
      const text = shownText(n);
      if (near && text.length > 1500) break;
      [box, near] = [n, text];
    }
    const alerts = scopes(doc).flatMap((s) => [...s.querySelectorAll('[role="alert"], [role="alertdialog"]')]);
    return [near, ...alerts.filter((a) => !box.contains(a)).map(shownText)].join(' ');
  }

  const BUTTONS =
    'button, input[type="submit"], input[type="button"], input[type="image"], [role="button"], a.button, a.btn';
  /** What a button says. */
  const wording = (el) =>
    flat(
      (el.tagName === 'INPUT' ? el.value : el.textContent) || el.getAttribute('aria-label') || el.getAttribute('title'),
    );

  /**
   * Is a button still there that sends the application: "Submit application", "Verify and send"? Beside thanks alone, a
   * bare "Submit", "Verify", "Next" or "Start" is one too. Never the menu's, nor the next application's.
   */
  function stillToSend(doc, { strong }) {
    return scopes(doc)
      .flatMap((s) => [...s.querySelectorAll(BUTTONS)])
      .some((el) => {
        const text = wording(el);
        const t = norm(text);
        if (!t || /^apply(?: now)?$|\b(?:another|other|similar|new|more)\b/.test(t)) return false;
        const sending = (sends(text) && NOUN.test(text)) || /^(?:verify|confirm) (?:and )?(?:submit|send)\b/.test(t);
        const step = !strong && (sends(text) || /^(?:verify|confirm)\b|^(?:next|continue|start|begin)$/.test(t));
        return (sending || step) && shown(el) && !within(el, 'nav, header, footer, aside, [data-jtf-ui]');
      });
  }

  /** Everything the page says of an application having been sent: [{ quote, strong, bare, prominent, elsewhere, at }]. */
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
          out.push({ ...c, prominent: !!within(parent, PROMINENT), elsewhere: elsewhere(parent), at: parent });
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

  /* ---------------------------------------------------- applied before */

  const JOB =
    '(?:job|position|role|vacancy|opportunity|posting|opening|programme|program|internship|placement|scheme|requisition)';
  // "You've already applied", "You already applied for this job." (Oracle), "You have previously submitted your profile for
  // this job": what it was for comes after (ours()). Not "You already have an application": it may be one left half done.
  const APPLIED = new RegExp(
    [
      String.raw`\byou(?:[’']ve| have)?(?: already| previously| recently) (?:applied|(?:submitted|sent|made|completed) (?:an?|your)(?: [a-z]+)? (?:application|profile))\b`,
      String.raw`\bwe(?:[’']ve| have)? already received your application\b|\b(?:your )?application (?:was |has been )?already (?:been )?(?:received|submitted)\b`,
      String.raw`\balready been used to apply\b`,
    ].join('|'),
    'i',
  );
  // Without "already", only as the whole of what a page says of it: "You applied for this job on December 3, 2026".
  const DATED = String.raw`(?:\d{1,4}(?:st|nd|rd|th)?[ ./-]|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d)`;
  const ON = `(?:on )?${DATED}`;
  const APPLIED_HERE = new RegExp(
    String.raw`^you(?:[’']ve| have)? applied (?:for|to) this ${JOB}(?=[!. ]*$| ${ON}| yesterday\b)`,
    'i',
  );
  const APPLIED_INTL = [
    /\b(?:haben sich|hast dich) (?:bereits|schon) (?:[^.!?]{0,60} )?beworben\b|\bbewerbung ist bereits (?:eingegangen|erfolgt)\b/i,
    /\bavez déjà postulé(?!\p{L})|\bcandidature a déjà été (?:envoyée|soumise|reçue)/iu,
    /\bya (?:te has inscrito|has solicitado|te has postulado)\b|\bti sei già candidat[oa]\b|\bhai già (?:inviato|presentato) (?:la tua|una) candidatura\b/i,
    /\b(?:je hebt|u hebt|u heeft) (?:al|reeds) (?:[^.!?]{0,60} )?gesolliciteerd\b/i,
  ];
  // "Sie haben sich bereits auf eine andere Stelle beworben", "Vous avez déjà postulé à 3 offres".
  const OTHERS_INTL =
    /\b(?:ander\w*|autres?|otr[ao]s?|altr[aeio])\b|\b\d+ (?:stellen|offres|ofertas|offerte|vacatures)\b/i;
  const ALREADY = /appl(?:ied|ication)|submitted|used to apply|bewerbung|beworben|postul|candidat|inscrito|sol+icit/i;
  // …this job, or no job said at all, and never "to 2 jobs", "to Acme this year" or "for another role".
  const THIS_ONE = new RegExp(
    String.raw`^(?:[!., ]*$|,? (?:for|to|on) (?:this|the|that) (?:same |exact )?${JOB}\b|,? ${ON}|,? (?:with|using) this\b|,? before\b)`,
    'i',
  );
  // Before the words: "If you have already applied…", "Tell us whether…", "The site says “You have already applied”".
  const PERHAPS =
    /\b(?:if|when|whenever|whether|unless|once|in case|should|until|after|where|make sure|check|tell us|let us know|indicate|wenn|falls|sobald|ob|lorsque|quand|cuando)\b[^.!?:]*$|\S.*[“"‘]$/i;
  // One never sent, though the page says it was begun: Oracle's "You're almost done… Do you want to confirm your job
  // application?", a draft's "Continue Application".
  const NOT_SENT =
    /\balmost (?:done|there|finished)\b|\bwant to confirm your\b|\b(?:continue|resume|finish) (?:your |my )?application\b|\bapplication (?:is )?(?:in progress|a draft|not (?:yet )?(?:submitted|complete|finished))\b/i;
  // Recruiting systems' own marks: Workday's apply page once you are signed in, and what Oracle's posting has for a button.
  const MARKS = '[data-automation-id="alreadyAppliedPage"], .apply-now-button--already-applied';
  const NOT_THE_PAGES =
    'nav, footer, aside, dl, details, label, legend, option, select, textarea, blockquote, button, a, [role="table"], [role="grid"], [role="navigation"], [role="contentinfo"]';
  const PAST_LIST =
    /^(?:my|your) (?:job |submitted )?(?:applications|submissions|jobs)\b|\bapplication history\b|^candidate home\b/i;

  /** Is a statement one of several things of its kind: an item of a longer list, a row of a table of data? */
  const oneOfMany = (el) => {
    const list = within(el, 'ul, ol, [role="list"]');
    const table = within(el, 'table');
    return (
      (!!list && list.children.length > 1) ||
      (!!table && (!!table.querySelector('th') || table.querySelectorAll('tr').length > 6))
    );
  };
  /** The heading a statement stands under: the nearest box round it that has one. */
  function headOf(el) {
    for (let n = el; n; n = n.parentElement) {
      const h = n.querySelector('h1, h2, h3, h4, [role="heading"]');
      if (h) return JTF.util.normalize(h.textContent);
    }
    return '';
  }

  /** The day a text gives, noon of it, or 0: none, or one that could be two ("12/03/2026"). "20 days ago" is a day. */
  function dayOf(text, { lang, now }) {
    const ago = /\b(\d{1,3}) days? ago\b/i.exec(text) || (/\byesterday\b/i.test(text) && [0, 1]);
    if (ago) return new Date(now - ago[1] * 864e5).setHours(12, 0, 0, 0);
    const days = daysIn(text, { lang, past: true, now });
    return days.length === 1 ? days[0] : 0;
  }
  const GIVEN = new RegExp(String.raw`\b(?:applied|submitted|received|sent)(?: on)?:? (?=${DATED})([^!?]{4,30})`, 'gi');

  /**
   * Does the page say, by itself, that this very job was applied for already: { quote, at } or null? `at`: the day it
   * gives (noon, ms), 0 for none. In doubt null: said wrongly, it would keep someone from applying.
   */
  function before(doc, { now = Date.now() } = {}) {
    const lang = (doc.documentElement && doc.documentElement.getAttribute('lang')) || '';
    const mark = [...doc.querySelectorAll(MARKS)].find(shown);
    const words = (top) => sentencesWith(top, ALREADY).map((s) => ({ ...s, text: s.text.slice(0, 300) }));
    if (mark) {
      const said = words(mark).find((s) => APPLIED.test(s.text));
      return {
        quote: said ? said.text : flat(mark.textContent).slice(0, 200),
        at: dayOf(mark.textContent, { lang, now }),
      };
    }
    const heads = [...doc.querySelectorAll('h1, h2')].filter(shown).slice(0, 12);
    const headings = heads.map((h) => flat(h.textContent)).filter(Boolean);
    const titles = [flat(doc.title), ...headings];
    if (titles.some((t) => PAST_LIST.test(t))) return null;
    // (A page's title names the employer too: "You have previously applied to Northmoor Capital" is no word of the job.)
    const named = headings.length ? headings : titles;
    const ours = (rest) => {
      if (THIS_ONE.test(rest)) return true;
      const [, name] = /^ (?:for|to) (?:the |our )?(.{4,140}?)(?: on \d.*)?[!. ]*$/i.exec(rest) || [];
      const job = name && JTF.util.normalize(name);
      return !!job && job.includes(' ') && named.some((t) => ` ${JTF.util.normalize(t)} `.includes(` ${job} `));
    };
    const says = ({ text }) => {
      if (/\?\W*$/.test(text)) return false;
      const abroad = APPLIED_INTL.map((re) => re.exec(text)).find(Boolean);
      const m = APPLIED.exec(text) || APPLIED_HERE.exec(text) || (OTHERS_INTL.test(text) ? null : abroad);
      if (!m || PERHAPS.test(text.slice(0, m.index))) return false;
      const rest = text.slice(m.index + m[0].length);
      return (
        !/^\W*(?:if|when|once|unless|because|wenn|falls)\b/i.test(rest) && (m[0].match(APPLIED) ? ours(rest) : true)
      );
    };
    const all = scopes(doc)
      .flatMap(words)
      .filter((s) => says(s) && !within(s.el, NOT_THE_PAGES) && !oneOfMany(s.el));
    // The same of each of several jobs is a list of them; twice under one heading is one job's.
    const [hit] = all;
    if (!hit || new Set(all.map((s) => headOf(s.el))).size > 1) return null;
    const near = beside(doc, hit.el);
    if (NOT_SENT.test(near)) return null;
    const given = [...near.matchAll(GIVEN)].map((m) => dayOf(m[1], { lang, now })).find(Boolean);
    return { quote: hit.text.slice(0, 200), at: dayOf(hit.text, { lang, now }) || given || 0 };
  }

  // (The site's day may be the one before yours, or the one after.)
  const today = (t, now) => Math.abs(t - now) < 36 * 36e5;

  /** Does a text give another day than today as the one something was sent: "Submitted on 3 December 2026"? */
  const sentEarlier = (text, { lang, now }) =>
    [...text.matchAll(GIVEN)].some((m) => {
      const days = daysIn(m[1], { lang, past: true, now });
      return days.length > 0 && !days.some((t) => today(t, now));
    });

  /** What a statement is known by, to tell whether it was there before the press. */
  const keyOf = (quote) => JTF.util.normalize(quote).slice(0, 160);

  /**
   * Does the page say this application was sent? A recruiting system's own confirmation address or box says so by
   * itself; words say so only once `pressed` (the person pressed what sends it), when they weren't there before the
   * press (`before`: keyOf each statement then), where a page puts its news or once the form is gone, and when nothing
   * there says it isn't finished. Thanks alone ("Thank you for applying") needs the form gone, and a heading or a page
   * with little else on it.
   */
  function confirmation(doc, { url = '', pressed = false, before: earlier = [], now = Date.now() } = {}) {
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
    const fresh = all.filter((s) => !s.elsewhere && !earlier.includes(keyOf(s.quote)));
    if (!fresh.length) return null;
    // "You have applied for this job", with a "View application": of the one before, whatever was pressed, unless it is
    // dated today.
    const old = before(doc, { now });
    if (old && !today(old.at, now)) return null;
    // The same headline over and over is a list of applications and their states.
    const once = (s) => !s.bare || all.filter((o) => keyOf(o.quote) === keyOf(s.quote)).length < 3;
    const gone = boxes(doc) < 3;
    const page = doc.body || doc.documentElement;
    const short = () => flat(page.innerText || page.textContent).length < 4000;
    // "Thank you for your submission": of an application, not of an address for job alerts.
    const another = (s, near) =>
      !s.strong &&
      /\byour (?:submission|response)\b|^submission\b/i.test(s.quote) &&
      !/\b(?:appl(?:y|ied|ying|ications?|icants?)|candidates?)\b/i.test(near);
    const doubted = (s) => {
      const near = beside(doc, s.at);
      const lang = (doc.documentElement && doc.documentElement.getAttribute('lang')) || '';
      const past = sentEarlier(near, { lang, now });
      return past || unfinished(near, s.strong && s.prominent) || stillToSend(doc, s) || another(s, near);
    };
    const hit = fresh.find(
      (s) => once(s) && (s.strong ? s.prominent || (gone && !s.bare) : gone && (s.prominent || short())) && !doubted(s),
    );
    return hit ? { how: 'words', quote: hit.quote.slice(0, 200) } : null;
  }

  /* --------------------------------------------------------- turned down */

  // Where a form says what is wrong with it: Workday's errorBanner, Ashby's failure container, "invalid-feedback".
  const ALERTS =
    '[role="alert"], [role="alertdialog"], [aria-live="assertive"], [class*="error" i], [class*="invalid" i], [class*="failure" i], [data-automation-id*="error" i]';
  // …and what it says there, never "Sending your application…".
  const WRONG =
    /\b(?:errors?|problems?|required|invalid|incorrect|missing|mandatory|failed|unable|flagged|must (?:be|have|select|enter|choose|provide|agree|accept)|please (?:enter|select|choose|complete|fill|provide|correct|check|review|upload|attach|answer|tick|accept|confirm|verify)|(?:can[’']?t|cannot|can not) be (?:blank|empty)|(?:is|are) not (?:valid|allowed|accepted)|corrections?|pflichtfeld\w*|erforderlich|ung(?:ü|ue)ltig\w*|fehler|obligatoires?|requis|veuillez|incorrecte?|obligatori[oa]s?|obbligatori[oa]|v[aá]lid[oa]|verplicht|ongeldig|vereist)\b/i;
  // A page with nothing left to press that says it didn't go. ("Almost done: click the link in the email" isn't one.)
  const FAILED =
    /\bwent wrong\b|\ban error (?:has )?occurred\b|\b(?:could not|couldn[’']t|unable to|failed to) (?:be )?(?:saved?|submit(?:ted)?|sent|send|process(?:ed)?|store)\b|\bnot (?:yet )?been (?:submitted|sent|saved)\b|\bkonnte nicht\b/i;

  /**
   * What a page shows as wrong with its form, each by a key, to tell what is new since the press: the boxes it marks, its
   * messages, and any sentence that says it isn't finished.
   */
  function errors(doc) {
    const out = new Set();
    const aside = (el) => !shown(el) || within(el, 'nav, header, footer, aside, [data-jtf-ui], [class*="success" i]');
    for (const scope of scopes(doc)) {
      for (const el of scope.querySelectorAll('[aria-invalid="true"]'))
        if (!aside(el)) out.add(`box ${el.id || el.getAttribute('name') || el.getAttribute('aria-label') || ''}`);
      for (const el of scope.querySelectorAll(ALERTS)) {
        const text = flat(el.textContent);
        if (text && text.length < 600 && WRONG.test(text) && !el.querySelector(CONTROLS) && !aside(el))
          out.add(keyOf(text));
      }
    }
    const page = doc.body || doc.documentElement;
    for (const s of sentences(shownText(page).slice(0, 20000))) if (unfinished(s)) out.add(keyOf(s));
    return [...out];
  }

  /**
   * Did the page turn the press down? The form is still there, or a button that sends it, with something wrong that it
   * didn't say `before` (errors() then); it moved to a step that goes on to another; or it says that it failed. In doubt
   * no: that you pressed it stays on the application, to be asked about.
   */
  function refused(doc, { before = [] } = {}) {
    const asks = boxes(doc);
    const fresh = errors(doc).filter((k) => !before.includes(k));
    if (fresh.length && (asks || stillToSend(doc, { strong: false }))) return true;
    if (fresh.some((k) => FAILED.test(k))) return true;
    if (asks < 3) return false;
    const says = scopes(doc)
      .flatMap((s) => [...s.querySelectorAll(BUTTONS)])
      .filter((el) => shown(el) && !within(el, 'nav, header, footer, aside, [data-jtf-ui]'))
      .map(wording);
    return says.some((t) => /^(?:next|continue|save and continue|proceed)$/.test(norm(t))) && !says.some(sends);
  }

  const applied = {
    byAddress,
    sends,
    carriesOn,
    sendsElse,
    claim,
    statements,
    keyOf,
    boxes,
    confirmation,
    errors,
    refused,
    before,
  };
  JTF.applied = applied;
  if (typeof module === 'object' && module.exports) module.exports = applied;
})(typeof globalThis !== 'undefined' ? globalThis : this);
