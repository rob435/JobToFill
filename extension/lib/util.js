/*
 * JobToFill — shared helpers.
 * Classic script: loaded by the service worker, extension pages, injected
 * content scripts and Node unit tests. Everything hangs off globalThis.JTF.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  // prettier-ignore
  const MONTHS = [
    'january', 'february', 'march', 'april', 'may', 'june',
    'july', 'august', 'september', 'october', 'november', 'december',
  ];

  // prettier-ignore
  const STOPWORDS = new Set([
    'a', 'an', 'the', 'of', 'and', 'or', 'in', 'on', 'for', 'to', 'with', 'at', 'by',
    'is', 'are', 'am', 'be', 'you', 'your', 'i', 'my', 'me', 'do', 'please', 'select',
  ]);

  /**
   * Canonical form for all text comparisons: camelCase split, lowercase,
   * accents stripped, every run of punctuation collapsed to one space.
   * "LinkedIn URL*" -> "linked in url", "e-mail" -> "e mail".
   * An acronym's plural stays whole: "GCSEs", "CVs".
   */
  function normalize(input) {
    if (input == null) return '';
    return String(input)
      .replace(/([a-z\d])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z](?!s\b)[a-z])/g, '$1 $2')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }

  // An employer's explicit instruction, distinct from “What AI tools do you use?” and hiring disclosures.
  const AI_TOOL = '(?:(?:generative |gen[ -]?)?ai|artificial intelligence|chat\\s?gpt|llms?|large language models?)';
  const NO_AI = new RegExp(
    [
      '(?:^|[,:;.!?…(]|\\b(?:please|and|you|applicants|candidates) )\\s*(?:don[’\\x27]?t|do not|must not|should not|may not|never) (?:use|rely on) (?:any )?' +
        AI_TOOL,
      '\\b(?:you|applicants|candidates) (?:not to|are not (?:allowed|permitted) to) (?:use|rely on) (?:any )?' +
        AI_TOOL,
      '\\b(?:avoid|refrain from) using (?:any )?' + AI_TOOL,
      '\\b(?:answer|respond|write|written|complete|submit|explain|your own words)\\b[^.!?]{0,70}\\bwithout (?:using |(?:the )?(?:use|help|assistance) of |any help from )?(?:any )?' +
        AI_TOOL,
      '\\bno ' +
        AI_TOOL +
        '(?:[ -]generated (?:answers?|responses?|text|content)| (?:assistance|tools?|use|please)(?! (?:is |are )?(?:needed|required))|(?=\\s*[.!?),]|$))',
      '\\b' +
        AI_TOOL +
        '(?:[ -]generated (?:answers?|responses?|text|content)| (?:tools?|use|assistance))? (?:is |are |will be )?(?:strictly )?(?:not (?:allowed|permitted|accepted)|prohibited|forbidden|disqualified|rejected)',
    ]
      .map((s) => s + '\\b')
      .join('|'),
    'i',
  );

  /** Keep this instruction even at the end of a long application question. */
  function noAiInstruction(text) {
    const match = text && String(text).replace(/\s+/g, ' ').match(NO_AI);
    return match ? match[0].trim() : '';
  }

  // A ban on one answer applies only there. Require explicit application-wide scope in the same sentence.
  const APPLICATION_SCOPE =
    /\b(?:(?:during|throughout|in|for|on|with) (?:any (?:part|stage) of )?(?:the |this |your |their |our )?(?:job )?application(?:s| process)?|(?:complete|completing|write|writing|prepare|preparing) (?:the |this |your |their )?application|(?:any|all) (?:application )?(?:questions|answers|responses))\b/i;

  function applicationDisallowsAi(text) {
    return (
      !!text &&
      String(text)
        .split(/[\r\n.!?]+/)
        .some(
          (s) =>
            APPLICATION_SCOPE.test(s) &&
            !/\b(?:this|one|specific) (?:question|answer|response|explanation|essay)\b/i.test(s) &&
            noAiInstruction(s.trim()),
        )
    );
  }

  const NO_AI_REASON = 'The employer asks you to complete this application without AI.';

  // Words a sentence starts with: "…to work in the U.S. Do you…", "…in the U.K. Describe a time…".
  const STARTS =
    'Are|Do|Does|Did|Have|Has|Is|Was|Were|Will|Would|Can|Could|Should|May|Must|What|Which|When|Where|Who|Whose|Why|How|' +
    'If|Please|This|These|That|Those|The|There|An|We|Our|You|Your|He|She|They|Their|It|Its|My|In|On|For|To|As|At|By|With|' +
    'From|All|Any|Both|Each|Some|Other|Only|No|Not|Note|And|But|Or|So|Also|Because|Since|While|Although|However|Once|' +
    'After|Before|Describe|Explain|Tell|Provide|Give|Select|Choose|Indicate|Specify|Enter|List|Share|Confirm|Include|' +
    'Upload|Attach|Answer|Briefly|Kindly|Successful|Applicants|Candidates|I';

  /**
   * After a full stop in a pattern: not one that ends no sentence, as in "(e.g. Masters, PhD)", "(z. B. Python)" or a name's
   * initials ("…require D.A. Davidson Companies to commence…", "Are you a U.S. Citizen?").
   */
  const ENDS_ONE =
    '(?<!\\b(?:[Ee]\\.g|[Ii]\\.e|[Ee]tc|vs|[Ii]ncl|[Aa]pprox|[Cc]f|Mr|Mrs|Ms|Dr|St|[Zz]|[Zz]\\.\\s?B|[Dd]\\.\\s?h|[Uu]\\.\\s?a|bzw|ggf|inkl|evtl|[Pp]\\.\\s?ex|[Pp]ar ex)\\.)' +
    `(?<!\\b[A-Z]\\.[A-Z]\\.(?!\\s+["“'(]?(?:${STARTS})\\b))`;
  const SENTENCES = new RegExp(`(?<=[.!?…])${ENDS_ONE}\\s+(?!(?:Inc|Ltd|LLC|LLP|Corp|Limited)\\b)(?=["“'(]?[A-Z])`);

  /**
   * Human-readable label: collapsed whitespace, no required markers. One longer than `max` is cut short, keeping what
   * it asks when the cut would lose it (its last question, else its last "Please …"): Accenture's "Accenture is
   * committed to not hiring employees who are not of the minimum legal age to work… Are you at least 18 years of age?"
   * still asks your age, and its paragraph on office days still ends "… Please confirm if you understand this
   * requirement."
   */
  function cleanLabel(input, max = 300) {
    if (!input) return '';
    let s = String(input).replace(/\s+/g, ' ').trim();
    s = s
      .replace(/\s*\((required|optional)\)\s*$/i, '')
      // A trailing "*" marks a required field, except in a grade: "A*", "D**".
      .replace(/(^|[\s,(/])([AD]\*{1,2})[\s:]*$|[\s*✱:]+$/, (m, pre, grade) => (grade ? pre + grade : ''))
      .replace(/^\*+\s*/, '');
    if (s.length <= max) return s;
    // (Not with next to nothing before it: Optiver's "By submitting this application, you confirm…" in 80 characters was
    // "By… complete any assessment for Optiver independently and without the use of AI".)
    const instruction = noAiInstruction(s);
    if (instruction && max - instruction.length - 2 > 40 && !noAiInstruction(s.slice(0, max)))
      return s.slice(0, max - instruction.length - 2).trim() + '… ' + instruction;
    // (Nor does "Oppenheimer & Co. Inc. that pertain to your job application?" end one.)
    const sentences = s.split(SENTENCES);
    // "Please note…" asks nothing, nor does "Please select at least 3 up to a maximum of 3" (Oxford Economics); "Please
    // select up to 3 locations you'd like to be considered for" does.
    const count =
      /^please (select|choose|tick|pick) (at least|up to|exactly|a (min|max)imum of) \w+( (options?|choices?|answers?))?( (and |up )?to a maximum of \w+)?\W*$/i;
    const please = (t) => /^please\b(?! (note|be aware|bear in mind|remember)\b)/i.test(t) && !count.test(t);
    // Nor is what you are asked to agree to lost: "…or calling on 0345… I have read and understood". But how to take it
    // back is not what you'd agree to (Da Vinci's "I consent to Da Vinci retaining my personal data… I understand that I
    // can withdraw my consent at any time.").
    const takesBack =
      /^I (also )?(understand|acknowledge|accept|agree|confirm) (that )?I (can|may|could|am able|have the right|am free)\b.{0,40}\b(withdraw|revoke|unsubscribe|opt out)\b/;
    const ack = (t) =>
      /^I (have )?(read|reviewed|understood|understand|confirm|agree|accept|acknowledge)\b/.test(t) &&
      !takesBack.test(t);
    const end = sentences[sentences.length - 1];
    const ask =
      (ack(end) && end) ||
      sentences.filter((t) => /\?$/.test(t)).pop() ||
      sentences.filter(ack).pop() ||
      sentences.filter(please).pop();
    // A long ask is kept too, with less of what leads to it, or none.
    const room = ask ? max - ask.length - 2 : 0;
    if (ask && ask !== sentences[0] && ask.length <= max && s.lastIndexOf(ask) + ask.length > max)
      return room > 40 ? s.slice(0, room).trim() + '… ' + ask : ask;
    return s.slice(0, max).trim() + '…';
  }

  /**
   * A question's short name, as it is said to the person: cleanLabel's, but never one that follows on from what was cut
   * away. D.A. Davidson's "Are you presently licensed in the insurance or securities industry? If so, are the disclosures
   * on your Form U-4 up to date?" goes by what it asks first, as does Octopus Energy's "When would you be available to start
   * in this position? Or what's the length of your notice period?".
   */
  function shortName(input, max) {
    const name = cleanLabel(input, max);
    if (!/^(if (so|yes|no|not)|or|and)\b/i.test(name)) return name;
    const all = cleanLabel(input, 2000);
    const before = all.slice(0, Math.max(0, all.lastIndexOf(name.replace(/…$/, '')))).trim();
    return before ? shortName(before, max - 1).replace(/…$/, '') + '…' : name;
  }

  function tokens(input) {
    return normalize(input)
      .split(' ')
      .filter((t) => t && !STOPWORDS.has(t));
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  /** Parse "YYYY", "YYYY-MM", "YYYY-MM-DD", "MM/YYYY" or "MM/DD/YYYY". */
  function parseDate(value) {
    if (!value) return null;
    const s = String(value).trim();
    let m = s.match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/);
    if (m) return { year: +m[1], month: m[2] ? +m[2] : null, day: m[3] ? +m[3] : null };
    m = s.match(/^(\d{1,2})[/.-](\d{4})$/);
    if (m) return { year: +m[2], month: +m[1], day: null };
    m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (m) return { year: +m[3], month: +m[1], day: +m[2] };
    return null;
  }

  function monthName(month, short) {
    const name = MONTHS[month - 1] || '';
    return short ? name.slice(0, 3) : name;
  }

  /** "3 December", with the year when that is another one. */
  function dayOf(at, now = Date.now()) {
    const year = new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' };
    return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...year });
  }

  /** "today", "yesterday", "on 3 December". */
  function dayWords(at, now = Date.now()) {
    const day = (t) => new Date(t).toDateString();
    if (day(at) === day(now)) return 'today';
    return day(at) === day(now - 24 * 3600e3) ? 'yesterday' : `on ${dayOf(at, now)}`;
  }

  function getPath(obj, path) {
    return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  }

  function setPath(obj, path, value) {
    const keys = path.split('.');
    let o = obj;
    for (let i = 0; i < keys.length - 1; i++) {
      if (o[keys[i]] == null || typeof o[keys[i]] !== 'object') o[keys[i]] = {};
      o = o[keys[i]];
    }
    o[keys[keys.length - 1]] = value;
  }

  function uid() {
    const bytes = new Uint8Array(8);
    root.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function isBlank(v) {
    return v == null || (typeof v === 'string' && v.trim() === '');
  }

  /** Recursively fill missing keys of `target` from `defaults` (arrays are left alone). */
  function mergeDefaults(target, defaults) {
    const out = target && typeof target === 'object' ? target : {};
    for (const [k, v] of Object.entries(defaults)) {
      if (!(k in out)) out[k] = JSON.parse(JSON.stringify(v));
      else if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = mergeDefaults(out[k], v);
    }
    return out;
  }

  /** Registrable-ish host check: "boards.greenhouse.io" matches saved "greenhouse.io". */
  function hostMatches(frameHost, savedHost) {
    if (!frameHost || !savedHost) return false;
    const a = frameHost.toLowerCase().replace(/^www\./, '');
    const b = savedHost
      .toLowerCase()
      .replace(/^\*\./, '')
      .replace(/^www\./, '');
    return a === b || a.endsWith('.' + b);
  }

  /** Is this Firefox? (Only Firefox has runtime.getBrowserInfo.) */
  function isFirefox() {
    const api = root.browser || root.chrome;
    return !!(api && api.runtime && typeof api.runtime.getBrowserInfo === 'function');
  }

  /** Bytes as a data: URL, built in slices (one long String.fromCharCode.apply overflows the stack). */
  function dataUrl(bytes, type) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000)
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return `data:${type};base64,${btoa(bin)}`;
  }

  // The words of a page's own way to its application: "Apply now" (Cripps), "Apply Here" (Leathes Prior), and to one begun
  // before: "Continue Application" (a Workday posting you left half done), "Resume your application".
  const APPLY_WORDS =
    /^\W*(apply( (now|here|online|today|directly))?( (for|to) (this|the|our) .{3,60})?|(start|begin|complete|continue|resume|finish) (your |my |an |the )?(job )?application|(go|continue|proceed) to (the )?application( form)?|application form)\W*$/i;

  /**
   * A page's own ways to its application, by what they say: [{ text, url }], `url` '' where a script opens it. Never one
   * that only goes down the page, to the form at its foot, nor that form's own button.
   */
  function applyWays(doc, url) {
    const seen = (el) => !el.closest('[hidden]') && (!el.getClientRects || el.getClientRects().length > 0);
    const downPage = (hash) => {
      const to = hash.length > 1 && doc.getElementById(decodeURIComponent(hash.slice(1)));
      return !!to && (seen(to) || !to.children.length);
    };
    const ways = [];
    // (Leathes Prior's page has six thousand links and buttons, its "Apply Here"s the last of them.)
    for (const el of Array.from(doc.querySelectorAll('a[href], button, [role="button"]')).slice(0, 20000)) {
      const says = String(el.textContent || el.getAttribute('aria-label') || '')
        .replace(/\s+/g, ' ')
        .trim();
      // (A button inside a link is that link.)
      if (!APPLY_WORDS.test(says) || !seen(el) || (el.closest('a[href]') || el) !== el) continue;
      try {
        const u = new URL(el.getAttribute('href') || url, url);
        if (!/^(https?|javascript):$/.test(u.protocol)) continue;
        // (A single-page site's "#/apply/22" is another page.)
        const here = u.href.replace(/#.*$/, '') === String(url).replace(/#.*$/, '') && !/^#!?\/\w/.test(u.hash);
        const presses = u.protocol === 'javascript:' || here;
        if (presses && (el.closest('form') || downPage(u.hash))) continue;
        ways.push({ text: says.replace(/^\W+|[^\w)!?]+$/g, ''), url: presses ? '' : u.href });
      } catch (err) {
        /* no address */
      }
    }
    return ways;
  }

  /* ------------------------------------------------- what a page shows */

  /** Is an element shown? (A document without layout, in the unit tests, says so by its attributes.) */
  function shown(el) {
    if (typeof el.checkVisibility === 'function') return el.checkVisibility({ visibilityProperty: true });
    for (let n = el; n && n.getAttribute; n = n.parentElement)
      if (n.hasAttribute('hidden') || /display:\s*none|visibility:\s*hidden/i.test(n.getAttribute('style') || ''))
        return false;
    return true;
  }

  const PARTS =
    'h1, h2, h3, h4, h5, h6, p, li, td, th, dd, dt, blockquote, div, section, article, main, ul, ol, dl, table, form';
  const BLOCK = `${PARTS}, label, legend, figcaption, summary, button, a, option, body`;

  /**
   * The sentences a page shows, from the texts in which `words` are found: [{ text, el, block }], `el` what holds the
   * words and `block` the paragraph, heading or box round them. What is out of sight says nothing: Phenom's and UBS's
   * careers sites put a hidden "the job you are trying to apply for has been filled" in the page of every open job.
   */
  function sentencesWith(top, words) {
    const out = [];
    const read = new Set();
    const walker = (top.ownerDocument || top).createTreeWalker(top.body || top, 4);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || !words.test(n.nodeValue || '') || el.closest('script, style, noscript, template, [data-jtf-ui]'))
        continue;
      const block = el.closest(BLOCK) || el;
      // (A box that holds paragraphs of its own is only a wrapper: of it, the words' own element or text is read.)
      const from = !block.querySelector(PARTS) ? block : el !== block ? el : n;
      if (read.has(from) || !shown(el)) continue;
      read.add(from);
      const text = String(from.nodeType === 3 ? from.nodeValue : from.textContent).slice(0, 5000);
      for (const s of text.replace(/\s+/g, ' ').split(/(?<=[.!?…])\s+/))
        if (s.trim()) out.push({ text: s.trim(), el, block });
    }
    return out;
  }

  /**
   * The day a text writes, as the moments it can be (noon where the person is): [] for none, two for "12/03/2026" when
   * nothing settles it (`lang`, the page's: "en-US" and "en-GB" do; nor can a day be both `past` and ahead). A day
   * without its year ("3 December") is the last one gone by, for `past`, else none.
   */
  function daysIn(text, { lang = '', past = false, now = Date.now() } = {}) {
    const month = (s) => MONTHS.findIndex((m) => m.slice(0, 3).toLowerCase() === s.slice(0, 3).toLowerCase());
    const names = MONTHS.map((m) => `${m.slice(0, 3)}(?:${m.slice(3)}|t)?`).join('|');
    const at = (y, m, d) => {
      const day = new Date(y < 100 ? 2000 + +y : +y, m, +d, 12);
      return m >= 0 && m < 12 && day.getDate() === +d ? day.getTime() : 0;
    };
    const here = new Date(now).getFullYear();
    const yearless = (m, d) =>
      past ? [at(here, m, d), at(here - 1, m, d)].filter((t) => t && t < now + 864e5).slice(0, 1) : [];
    const s = String(text || '');
    let m = s.match(/\b(20\d\d)-(\d\d)-(\d\d)(?!\d)/);
    if (m) return [at(m[1], m[2] - 1, m[3])].filter(Boolean);
    m = s.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${names})\\b\\.?,?(?: (20\\d\\d))?`, 'i'));
    const us = m
      ? null
      : s.match(new RegExp(`\\b(${names})\\b\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b(?:,? (20\\d\\d))?`, 'i'));
    if (m || us) {
      const [d, mon, y] = m ? [m[1], month(m[2]), m[3]] : [us[2], month(us[1]), us[3]];
      return y ? [at(y, mon, d)].filter(Boolean) : yearless(mon, d);
    }
    m = s.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-]((?:20)?\d\d)\b/);
    if (!m) return [];
    const [dayFirst, monthFirst] = [at(m[3], m[2] - 1, m[1]), at(m[3], m[1] - 1, m[2])];
    if (/^en-(us|ph)/i.test(lang) && monthFirst) return [monthFirst];
    if (/^(?!en\b)[a-z]{2}|^en-(?!us|ph)/i.test(lang) && dayFirst) return [dayFirst];
    return [...new Set([dayFirst, monthFirst])].filter((t) => t && (!past || t < now + 864e5));
  }

  /** A list as it's said, a long one by its first few: "“A” and “B”", "“A”, “B”, “C” and 2 more". */
  function sayList(items, max = Infinity) {
    const said = items.length > max ? [...items.slice(0, max), `${items.length - max} more`] : items;
    return said.length > 1 ? `${said.slice(0, -1).join(', ')} and ${said[said.length - 1]}` : said[0] || '';
  }

  const util = {
    /** A chat message's text, whether its content is a string or parts ([{ text, cache }]). */
    textOf: (content) =>
      Array.isArray(content)
        ? content.map((p) => (typeof p === 'string' ? p : p.text)).join('')
        : String(content ?? ''),
    MONTHS,
    normalize,
    cleanLabel,
    shortName,
    ENDS_ONE,
    noAiInstruction,
    applicationDisallowsAi,
    NO_AI_REASON,
    tokens,
    pad2,
    parseDate,
    monthName,
    dayOf,
    dayWords,
    getPath,
    setPath,
    uid,
    isBlank,
    mergeDefaults,
    hostMatches,
    isFirefox,
    dataUrl,
    sayList,
    applyWays,
    shown,
    sentencesWith,
    daysIn,
  };
  JTF.util = util;

  // The promise-based extension API: `browser` in Firefox, `chrome` in Chromium browsers.
  Object.defineProperty(JTF, 'api', { configurable: true, get: () => root.browser || root.chrome });
  if (typeof module === 'object' && module.exports) module.exports = util;
})(typeof globalThis !== 'undefined' ? globalThis : this);
