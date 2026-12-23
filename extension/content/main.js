/*
 * JobToFill — in-page API, injected on demand into every frame of a tab.
 * The service worker calls globalThis.__jtf.<method>() through
 * scripting.executeScript; nothing runs until you ask for it.
 */
(function (root) {
  'use strict';
  if (root.__jtf) return;
  const JTF = root.JTF;
  const U = JTF.util;
  const nativeHighlight = JTF.fill && JTF.fill.highlight;

  // history: what fills and the AI's answers changed since the last Undo, each field once (see remember);
  // pending: the questions left empty for the AI, by an id never given to another (see pendingQuestions), and
  // `asked` how many ids were handed out; hold: keeps the background awake.
  // aiFilled: field -> the answer the AI put there (remembered with the application, so not "learnt" again);
  // written: text box -> { key, said }, the AI's written answer there by its question's key, and its words as they are
  // remembered (see toldEdit).
  // attached: upload -> the file names a fill put there, by type (a new letter takes the place of the one before).
  // outcomes: field -> what the rules' turn left it as, { state (decide.OUTCOMES), type, label }: every later stage
  // reads this rather than working out again from the page what happened (fillPage's mark, pendingQuestions);
  // looked: list -> the answers looked for in it and not found, so no later round opens it to look for them again;
  // missed: the lists that hadn't got the AI's answer either;
  // ruled: a fill has had its turn here, so fields without an outcome are ones it never saw.
  // options: closed list -> the options it offered when it was last opened (a menu drawn only while open is read
  // once, for the rules' second look and the AI), and readAs how it looked then; several: those that take more than
  // one; peeked: the lists opened just to read them.
  const state = {
    history: [],
    overlay: null,
    ui: null,
    pending: new Map(),
    asked: 0,
    hold: null,
    aiFilled: new WeakMap(),
    written: new WeakMap(),
    attached: new WeakMap(),
    outcomes: new WeakMap(),
    looked: new WeakMap(),
    missed: new WeakSet(),
    ruled: false,
    options: new WeakMap(),
    readAs: new WeakMap(),
    several: new WeakSet(),
    // The lists that held nothing when a fill began (setBeside).
    blank: new WeakSet(),
    peeked: new WeakSet(),
    // Post-fill manual edits tracked in memory only (zero silent writes to storage).
    userEdits: new Map(),
    filledValues: new WeakMap(),
    // Where the job was taken to be when a box was filled, by box (placeMoved).
    placeOf: new WeakMap(),
    filling: false,
    editsStop: null,
    requiredCursor: 0,
    // field -> what a fill of the rules left in it, read once the fill had settled: a field holding anything else
    // since was changed by someone else (the person, with clicks that fire no trusted event on the field itself).
    leftBy: new WeakMap(),
    // field -> what you had put in it from the panel (writeOne): yours, whoever typed it.
    yours: new WeakMap(),
    undoneAt: 0,
    // What a fill said that is as true once the check after it has been: a date a form has no way to take.
    standsStill: new Set(),
    // What the entries a page's sections keep lack, and the address it was at: said by every fill there after, as none of
    // them puts it right.
    lacking: new Map(),
    // The rows a section's "Add" drew for your entries ("edu.1").
    rowsMade: new Set(),
  };

  // A page that asks for a letter, wherever it is to go: Roxel's "Please follow the application process below to send us
  // your CV and motivation letter".
  const ASKS_LETTER =
    /\b(cv|resum[eé]|curriculum vitae)( and| &| with|,)( an?| your)? (cover(ing)?|motivation(al)?) letter\b|\b(send|attach|include|submit|upload|provide|with) (us )?(an?|your) (cover(ing)?|motivation(al)?) letter\b/i;

  // This copy of the script's own mark on the ids it hands out: one injected after the page changed doesn't reuse
  // an earlier copy's.
  const RUN = Math.random().toString(36).slice(2, 8);

  /**
   * Add what a fill or the AI changed to what Undo takes back: everything since the last Undo, each field to what it
   * held before it was first changed. A second fill (Fill pressed again, Quick apply's second fill) adds to the
   * first's instead of taking its place, and a field both changed goes back to what the person had.
   */
  function remember(entries) {
    // Boxes gone from the page (a step of a multi-step application left behind) have nothing to put back.
    state.history = state.history.filter((h) => h.el.isConnected);
    const known = new Map(state.history.map((h) => [h.el, h]));
    for (const h of entries) {
      if (!h.el.isConnected || corrected(h)) continue;
      const first = known.get(h.el) || h;
      // The first snapshot is what Undo restores. Only these entries were written in this pass:
      // a later fill which skips a manual correction must not claim the correction as its own.
      if (!isSensitiveControl(h.el)) first.after = JTF.fill.heldNow(h);
      if (known.has(h.el)) continue;
      known.set(h.el, h);
      state.history.push(h);
    }
  }

  // Fills, the AI's answers, Undo and clicks on the page's own buttons take turns in this frame: Fill pressed again
  // while the first is still typing (or Quick apply's second fill while the AI writes) waits for it rather than
  // filling the same boxes at once. One stuck for two minutes stops holding up the next.
  const TURN_WAIT = 120000;
  let turn = Promise.resolve();

  /** `fn`, run once every earlier call made through serial() has finished (or TURN_WAIT has passed). */
  function serial(fn) {
    return (...args) => {
      const before = turn;
      const run = new Promise((resolve) => {
        const timer = setTimeout(resolve, TURN_WAIT);
        before.then(() => {
          clearTimeout(timer);
          resolve();
        });
      }).then(() => JTF.fill.whileDriving(() => fn(...args)));
      turn = run.catch(() => {});
      return run;
    };
  }

  // Where you had the page before a turn of ours moved it, while that has still to be put back: { top, turns, yours }.
  let place = null;
  // Whether you scrolled, clicked or typed in this frame during its last turn: the page around it asks (background.js).
  let stirred = false;
  const YOURS = ['wheel', 'touchmove', 'keydown', 'pointerdown'];

  /**
   * Hold the page's place for a turn. Returns what lets it go: the page, once it has come to rest, goes back to where
   * you had it, unless you scrolled, clicked or typed meanwhile (`elsewhere`: in a frame of it). A turn that starts
   * before then (the AI's answers after a fill) goes on from the same place.
   */
  function holdPlace() {
    const page = document.scrollingElement || document.documentElement;
    if (!place) stirred = false;
    const held = place || { top: page.scrollTop, turns: 0, yours: false };
    place = held;
    held.turns++;
    const yours = (e) => (stirred = held.yours = held.yours || e.isTrusted);
    for (const t of YOURS) addEventListener(t, yours, { capture: true, passive: true });
    return async (elsewhere) => {
      held.yours = held.yours || !!elsewhere;
      for (let top = held.top, n = 0; n < 12 && page.scrollTop !== top; n++) {
        top = page.scrollTop;
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
      for (const t of YOURS) removeEventListener(t, yours, { capture: true });
      if (--held.turns) return;
      place = null;
      if (!held.yours && page.scrollTop !== held.top) page.scrollTo({ top: held.top, behavior: 'instant' });
    };
  }

  const holds = [];
  /**
   * The frames of this page are being filled (`on`), or are done: a list that opens in one scrolls the page around it
   * as well (iCIMS's form, a Greenhouse board in the firm's own page), so its place is held for as long as they take.
   */
  function stay(on, elsewhere) {
    const last = on ? null : holds.shift();
    if (last) clearTimeout(last.timer);
    if (last) last.letGo(elsewhere);
    if (!on) return !!last;
    const hold = { letGo: holdPlace() };
    hold.timer = setTimeout(() => holds.splice(holds.indexOf(hold), 1)[0].letGo(true), TURN_WAIT);
    holds.push(hold);
    return true;
  }

  /**
   * `fn`, with the page back where you had it afterwards: a dropdown brings itself into view as it opens, and some
   * scroll the page smoothly for it (react-select's menu).
   */
  function inPlace(fn) {
    return async (...args) => {
      const letGo = holdPlace();
      try {
        return await fn(...args);
      } finally {
        letGo();
      }
    };
  }

  function send(message) {
    return JTF.api.runtime.sendMessage(message).catch((err) => ({ error: String((err && err.message) || err) }));
  }

  // Dropdowns whose options may exist only while their menu is open.
  const LIST_KINDS = new Set(['combo', 'combobox']);

  /** How a closed list looks, to tell when the page has changed it: greyed out or not, and what it shows. */
  const looks = (el) => [el.disabled, el.getAttribute('aria-disabled'), el.value, el.textContent].join('|');

  /** Note that a closed list is opened to be read, and how it looks before it is. */
  function peekAt(el) {
    state.peeked.add(el);
    state.readAs.set(el, looks(el));
  }

  /** Keep what a closed list offered when it was opened (texts, and whether it takes several), for every later read. */
  function rememberOptions(el, texts, multi) {
    if (multi) state.several.add(el);
    const list = (texts || []).filter(Boolean);
    if (!state.readAs.has(el)) state.readAs.set(el, looks(el));
    // A long list (countries, universities) is searched by typing the answer, never read through.
    if (!list.length || list.length > 150) return;
    state.options.set(
      el,
      list.map((text) => ({ text, value: text })),
    );
  }

  /**
   * Is this answer known not to be in this list: looked for already ("University of Cambridge." as without its stop), or
   * not among the options the page's own data gives it?
   */
  const lookedFor = (field, v) =>
    LIST_KINDS.has(field.kind) &&
    !!v &&
    ((state.looked.get(field.el) || new Set()).has(U.normalize(v.text)) || lacks(field.desc, v)) &&
    !JTF.fill.hasValue(field);

  /** Does the page's data (dom.takeLists) give a list neither this answer nor what stands in for it: a school's "Other"? */
  function lacks(desc, v) {
    if (!desc.given) return false;
    const other = v.kind === 'school' && { ...v, fallback: ['Other'], genericOther: true };
    return ![v, other].some((x) => x && (JTF.decide.picks(desc, x) || []).length);
  }

  /** Note how a look for an answer in a list went (`res`, fill.apply's). */
  function noteLook(field, v, res) {
    if (res.status !== 'nomatch' || !LIST_KINDS.has(field.kind)) return;
    const seen = state.looked.get(field.el) || new Set();
    state.looked.set(field.el, seen.add(U.normalize(v.text)));
  }

  /** The page has given this list other options: what it hadn't got before, it may have now. */
  function changedList(el) {
    state.looked.delete(el);
    state.missed.delete(el);
  }

  // Defensive fallback for "Same as shipping" toggle when running before W1 rules merge.
  const SAME_AS_SHIPPING_POS =
    /\b(same as (?:my |the )?(?:shipping|delivery)|use (?:my |the )?(?:shipping|delivery) address as billing|billing (?:and shipping|address is the same as (?:shipping|delivery)))\b/i;
  const SAME_AS_SHIPPING_INV = /\b(different billing address|use a different billing|bill to a different)\b/i;

  // Only read explicitly requested N/A rows. A radio imported with the page can appear empty in hasValue().
  // Let a second scan recognise the No it set in an unused slot without exposing the contents of the row.
  function workFieldState(field) {
    const value = JTF.fill.currentValue(field);
    const ownChoice =
      ['radio', 'select'].includes(field.kind) &&
      value === state.filledValues.get(field.el) &&
      /^(no|n a|not applicable)$/.test(U.normalize(value));
    return {
      writable: JTF.dom.isRequired(field) && !field.el.pattern && !(field.el.minLength > 3),
      occupied: state.userEdits.has(field.el) || (!!value && value !== 'N/A' && !ownChoice),
    };
  }

  /** What a field holds, as text: which language a form's language entry is about (matcher's nameLanguages). */
  const heldText = (field) => (JTF.fill.hasValue(field) ? JTF.fill.currentValue(field) : '');

  /** Every field on the page, and what the rules make of each. */
  function scan(profile, rest) {
    const found = planFields(JTF.dom.collect(document, { rest }), profile);
    found.fields.forEach((field, i) => field.kind === 'file' && noteUpload(field, found.results[i]));
    return found;
  }

  /** What the rules make of these fields, with what each list offered when it was opened. */
  function planFields(fields, profile) {
    // A closed list read before is known by its options from now on, as a <select> is.
    for (const f of fields) {
      if (!LIST_KINDS.has(f.kind)) continue;
      // What it really offered counts over what the page's data said it would.
      if ((!f.desc.options || f.desc.given) && state.options.has(f.el)) f.desc.options = state.options.get(f.el);
      if (state.several.has(f.el) || (LIST_KINDS.has(f.kind) && JTF.fill.saysSeveral(f.el))) f.desc.multiple = true;
    }
    const planOpts = {
      host: location.hostname,
      url: location.href,
      title: document.title || '',
      workFieldState: (i) => workFieldState(fields[i]),
      holds: (i) => heldText(fields[i]),
      // (Read only where a "Message" may be the letter's box.)
      get asksLetter() {
        return ASKS_LETTER.test(JTF.dom.textOf(document.body));
      },
    };
    const planned = JTF.matcher.plan(
      fields.map((f) => f.desc),
      profile,
      planOpts,
    );
    // Pre-merge fallback for billing.sameAsShipping toggles (dormant once W1 defines the rule).
    if (!JTF.fields.DEFS['billing.sameAsShipping']) {
      fields.forEach((f, i) => {
        const r = planned.results[i];
        if ((r && r.type) || (f.kind !== 'checkbox' && f.kind !== 'radio')) return;
        const q = JTF.matcher.questionText(f.desc);
        if (SAME_AS_SHIPPING_INV.test(q))
          planned.results[i] = { type: 'billing.sameAsShipping', inverted: true, source: 'rule', score: 1 };
        else if (SAME_AS_SHIPPING_POS.test(q))
          planned.results[i] = { type: 'billing.sameAsShipping', inverted: false, source: 'rule', score: 1 };
      });
    }
    splitBoxes(fields, planned.results);
    // An entry editor's boxes are for the entry after those its section keeps (Workable's second job), not the first.
    if (JTF.flow && JTF.flow.entryIndexes) JTF.flow.entryIndexes({ fields, results: planned.results }, profile);
    // A follow-up box knows the list it follows; a confirm box knows the primary field it mirrors.
    for (let i = 0; i < planned.results.length; i++) {
      const r = planned.results[i];
      if (!r) continue;
      if (r.follows != null) r.followsField = fields[r.follows];
      if (r.mirrorOf != null && fields[r.mirrorOf]) {
        r.mirrorField = fields[r.mirrorOf];
      } else if (r.type === 'account.passwordConfirm') {
        for (let j = i - 1; j >= 0; j--) {
          if (
            planned.results[j] &&
            planned.results[j].type === 'account.password' &&
            fields[j].el.form === fields[i].el.form
          ) {
            r.mirrorOf = j;
            r.mirrorField = fields[j];
            break;
          }
        }
      }
    }
    if (!planned.context.formKind && JTF.flow && JTF.flow.formKindOf)
      planned.context.formKind = JTF.flow.formKindOf({ fields, results: planned.results, context: planned.context });
    return { fields, results: planned.results, context: planned.context };
  }

  // Numbers written over several short boxes, by what the first box asks for.
  const PHONE_PART = /^phone(\.national)?$/;
  const CC_PART = /^cc\.number$/;
  const SPLIT_FAMILIES = [PHONE_PART, CC_PART, /^address\.postalCode$/];
  const SHORT_BOXES = new Set(['text', 'tel', 'number']);

  // A part that is one piece of a date (month, year…); a phone's "whole" or "national" says which number, not a piece.
  const datePart = (r) => !!r.part && r.part !== 'whole' && r.part !== 'national';

  const parentShadow = (n) =>
    n ? n.assignedSlot || n.parentElement || (n.parentNode && n.parentNode.host) || null : null;

  /** Do two boxes sit in the same small row: a common ancestor within three levels of both (crossing shadow roots)? */
  function sameRow(a, b) {
    const contains = (box, el) =>
      JTF.flow && JTF.flow.containsAcrossShadow ? JTF.flow.containsAcrossShadow(box, el) : box.contains(el);
    for (let x = parentShadow(a), i = 0; x && i < 3; x = parentShadow(x), i++) {
      if (!contains(x, b)) continue;
      for (let y = parentShadow(b), j = 0; y && j < 3; y = parentShadow(y), j++) if (y === x) return true;
      return false;
    }
    return false;
  }

  /**
   * A number split over short boxes in one row: "(___) ___-____" for a US phone, a card number in fours (or Amex
   * 4-6-5), a ZIP code and its +4. The first box is recognised, the next are short boxes beside it that ask for
   * nothing else (or for part of the same: "Prefix" in a phone row); each gets `segment`: its place and every box's
   * length.
   */
  function splitBoxes(fields, results) {
    for (let i = 0; i < fields.length; i++) {
      const r = results[i];
      const family = r && r.type && !datePart(r) && SPLIT_FAMILIES.find((re) => re.test(r.type));
      // Amex cards split into 4-6-5 boxes, so card splits allow maxLength up to 6.
      const maxLen = family === CC_PART ? 6 : 5;
      const short = (k) =>
        SHORT_BOXES.has(fields[k].kind) && fields[k].el.maxLength > 0 && fields[k].el.maxLength <= maxLen;
      if (!family || !short(i)) continue;
      // A box beside it with no label of its own is part of the same answer, whatever its screen-reader name makes
      // it look like ("Prefix", the middle three digits of a US number, reads like Mr or Ms).
      const joins = (k) => {
        const other = results[k];
        if (!other || !other.type) return true;
        if (datePart(other)) return false;
        return (
          family.test(other.type) ||
          (family === PHONE_PART && /^phone/.test(other.type)) ||
          !fields[k].desc.signals.label
        );
      };
      const group = [i];
      for (let j = i + 1; j < fields.length && group.length < 8 && short(j); j++) {
        if (!joins(j)) break;
        if (!sameRow(fields[j - 1].el, fields[j].el)) break;
        group.push(j);
      }
      if (group.length < 2) continue;
      const lengths = group.map((k) => fields[k].el.maxLength);
      group.forEach((k, index) => (results[k] = Object.assign({}, r, { segment: { index, lengths } })));
      i = group[group.length - 1];
    }
  }

  /**
   * One box's slice of a number split over several (see splitBoxes): the digits that fill exactly the first boxes
   * (all of them, or the first ones: a ZIP code without its +4), a phone number's taken without its country code
   * or leading 0 when that is what fits. Null when no way of writing it fits the boxes.
   */
  function segmentValue(v, segment) {
    const digits = (t) => String(t || '').replace(/\D/g, '');
    // Letters too, but for a phone number: a Dutch postcode is "1234" and "AB".
    const ways = [v.kind === 'phone' ? digits(v.text) : String(v.text || '').replace(/[^\p{L}\p{N}]/gu, '')];
    if (v.kind === 'phone') {
      const nat = digits(v.national);
      const code = (String(v.international || '').match(/^\+(\d{1,3})/) || [])[1] || '';
      ways.push(nat, nat.replace(/^0/, ''), digits(v.international));
      if (code) ways.push(digits(v.international).slice(code.length));
    }
    const { index, lengths } = segment;
    for (const d of ways) {
      let at = 0;
      let k = 0;
      for (; k < lengths.length && at < d.length; k++) at += lengths[k];
      if (at !== d.length) continue;
      const start = lengths.slice(0, index).reduce((a, b) => a + b, 0);
      const text = d.slice(start, start + lengths[index]);
      return Object.assign({}, v, { text, kind: 'text', candidates: [text], international: null, national: null });
    }
    return null;
  }

  const CONTROLS = 'input, select, textarea, button';

  // Where application pages show the job's location: Greenhouse (new and old boards), Lever, Workday.
  const LOCATION_LINES = [
    '.job__location',
    '#header .location',
    '.posting-categories .location',
    '.posting-header .posting-categories > :first-child',
    '[data-automation-id="locations"] dd',
  ];

  // "This role is based in our Birmingham office.", "The internship will be based in London, UK": the place, in capitals.
  const BASED_IN =
    /\b(?:role|position|job|internship|placement|vacancy|opportunity) (?:is|will be) based (?:in|at|out of|from) (?:our |the )?((?:[A-Z][\w'’-]*,?\s*){1,4})/;

  /** "Location" over or beside its value, outside any form: Beltways' "Location / Hebron, KY". '' without one. */
  function labelledPlace() {
    for (const label of [...document.querySelectorAll('dt, th, [class*="label"]')].slice(0, 200)) {
      if (!/^(job |work |office )?locations?( s)?$/.test(U.normalize(label.textContent.slice(0, 40)))) continue;
      const value = label.nextElementSibling;
      if (label.tagName === 'LABEL' || label.closest('form, fieldset') || !value) continue;
      if (value.matches(CONTROLS) || value.querySelector(CONTROLS)) continue;
      const place = U.cleanLabel(value.textContent, 200);
      if (JTF.geo.countriesIn(place).length) return place;
    }
    return '';
  }

  /**
   * What the rules go by beyond the profile: where the job is, and, as the background worked them out
   * (lib/employer.js), whose job it is, what was sent there before and where it was opened from.
   */
  function aboutJob(payload) {
    const { employer, appliedHere, heardFrom } = payload || {};
    return { jobLocation: jobLocation(payload), employer, appliedHere, heardFrom };
  }

  /**
   * Where the job is, for "Are you authorized to work in the country where this role is based?": what the extension
   * already knew about the job in this tab, else the location line on the application page itself, else its own words.
   */
  function jobLocation(payload) {
    if (payload && payload.jobLocation) return payload.jobLocation;
    try {
      for (const selector of LOCATION_LINES) {
        const el = document.querySelector(selector);
        if (el && el.textContent.trim()) return U.cleanLabel(el.textContent, 200);
      }
      // Ashby: "Location" over it in the side pane.
      for (const h of document.querySelectorAll('.ashby-job-posting-left-pane h2'))
        if (/^location$/i.test(h.textContent.trim()) && h.nextElementSibling)
          return U.cleanLabel(h.nextElementSibling.textContent, 200);
      // A JobPosting's jobLocation in the page's JSON-LD.
      for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
        const block = (s.textContent.match(/"jobLocation"[\s\S]{0,600}/) || [''])[0];
        const part = (key) =>
          (block.match(new RegExp(`"${key}"\\s*:\\s*(?:\\{[^}]*?"name"\\s*:\\s*)?"([^"]+)"`)) || [])[1];
        const where = ['addressLocality', 'addressRegion', 'addressCountry'].map(part).filter(Boolean).join(', ');
        if (where) return where;
      }
      const labelled = labelledPlace();
      if (labelled) return labelled;
      // The posting's own words: "This role is based in our Birmingham office." (Isio, on Teamtailor).
      const said = ((document.body && document.body.textContent) || '').match(BASED_IN);
      const where = said && said[1].replace(/[\s,]+$/, '');
      if (where && JTF.geo.placesIn(where).length) return where;
    } catch (err) {
      /* nothing to go by */
    }
    return '';
  }

  // Sites choose these for you (Workday, Shopify, WooCommerce): one that isn't yours is put right.
  const CORRECTED = new Set(['address.country', 'billing.country', 'billing.sameAsShipping', 'phone.countryCode']);

  // An address some sites work out from where your connection seems to be, before you have touched the form: Workable's
  // "Columbus, United States of America". And what you, or an account of yours, would have put in the form first.
  const GUESSED = /^(location|address\.(line1|full|street|city|state|postalCode))$/;
  const BEGUN = /^(name\.|email$|phone$|links\.)/;
  /**
   * Has nobody begun this form: its name, e-mail and phone boxes empty, or as JobToFill left them? One that asks neither
   * your name nor your e-mail address has them already, and the address with them (a step of an account's form).
   */
  function unbegun({ fields, results }) {
    const typeOf = (i) => (results[i] && results[i].type) || '';
    const own = fields.filter((_, i) => BEGUN.test(typeOf(i)));
    const asksWho = fields.some((_, i) => /^(name\.|email$)/.test(typeOf(i)));
    return asksWho && !own.some((f) => JTF.fill.hasValue(f) && !putInByUs(f));
  }

  /** Is what an address box holds the site's guess at where you are: not your doing, and nothing of your address in it? */
  function guessedPlace(field, r, profile) {
    if (!GUESSED.test(r.type) || !JTF.fill.hasValue(field)) return false;
    if (state.yours.has(field.el) || typedByYou(field.el) || JTF.fill.editedByHand(field.el)) return false;
    const held = ` ${U.normalize(JTF.fill.currentValue(field))} `;
    const { city, postalCode, line1 } = (profile && profile.address) || {};
    return ![city, postalCode, line1].some((part) => part && held.includes(` ${U.normalize(part)} `));
  }

  /**
   * Has the page itself chosen the country of an entry JobToFill is writing: Paylocity's "UNITED STATES" of each school and
   * job, its name the one JobToFill put in? Never of an entry the page read in your CV, or you wrote.
   */
  function presetCountry(field, r, { fields, results }) {
    const named = { 'edu.country': 'edu.school', 'exp.country': 'exp.company' }[r.type];
    if (!named || !JTF.fill.hasValue(field) || state.yours.has(field.el) || typedByYou(field.el)) return false;
    const at = results.findIndex((x) => x && x.type === named && (x.index || 0) === (r.index || 0));
    if (at < 0) return false;
    // (What a fill put in is read back at its end: until then the record says it.)
    return putInByUs(fields[at]) || (state.outcomes.get(fields[at].el) || {}).state === 'filled';
  }

  /**
   * Has the page itself put a year in this date's list, blank when the fill began: Ashby's "Start Date" sets this year
   * beside the month that was just picked ("September 2026", for a degree begun in 2024)?
   */
  function setBeside(field, v) {
    if (!v || !v.date || field.kind !== 'select' || !state.blank.has(field.el)) return false;
    return !putInByUs(field) && !state.yours.has(field.el) && !typedByYou(field.el);
  }

  // Answers worked out from where the job is. Quick apply's first fill can come before that is known.
  const BY_PLACE =
    /^(job\.(authorized|sponsorship|visa|permanentRight|visaDetails|rightType|visitorVisa|clearanceEligible|workIn|onsite|relocate)|location\.commute)$/;

  /** Was this answer ours, worked out before the job's place was known (or for another one), and is it still as we left it? */
  function placeMoved(field, r, place) {
    return (
      BY_PLACE.test(r.type) &&
      !!place &&
      state.placeOf.has(field.el) &&
      state.placeOf.get(field.el) !== place &&
      !state.userEdits.has(field.el) &&
      putInByUs(field)
    );
  }

  function labelFor(field, r) {
    if (r && r.type && r.type !== 'custom') return JTF.fields.labelOf(r.type, r.language);
    // (A list with no words of its own by what it is about: Breezy's "Desired Salary: how often".)
    return U.shortName(JTF.matcher.questionText(field.desc) || field.desc.asks || '', 60) || field.kind;
  }

  /* ------------------------------------------------------------------- UI */

  // Styled through the CSSOM (element.style) rather than <style> tags, so a page's
  // Content-Security-Policy can't strip the toast or the inspect labels.
  const FONT = '13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const STYLES = {
    host: { all: 'initial', position: 'absolute', top: '0', left: '0', width: '0', height: '0', zIndex: '2147483647' },
    toast: {
      position: 'fixed',
      right: '16px',
      bottom: '16px',
      // Never wider or taller than a phone's screen, less its margins.
      maxWidth: 'min(360px, calc(100vw - 32px))',
      maxHeight: 'calc(100vh - 32px)',
      overflowY: 'auto',
      boxSizing: 'border-box',
      display: 'flex',
      flexWrap: 'wrap',
      gap: '10px',
      alignItems: 'flex-start',
      padding: '12px 10px 12px 14px',
      borderRadius: '12px',
      // The light edge keeps it apart from a dark page.
      border: '1px solid rgba(255, 255, 255, 0.16)',
      background: '#17142b',
      color: '#f4f2ff',
      font: FONT,
      textAlign: 'left',
      overflowWrap: 'anywhere',
      boxShadow: '0 10px 30px rgba(0, 0, 0, 0.3)',
      opacity: '0',
      transform: 'translateY(8px)',
      transition: 'opacity 0.18s, transform 0.18s',
    },
    dot: { flex: 'none', width: '10px', height: '10px', marginTop: '4px', borderRadius: '50%', background: '#8b74ff' },
    message: { flex: '1', minWidth: '0' },
    // The lines after the first go under it and its buttons, the toast's whole width: beside them they had two thirds.
    rest: { order: '1', flexBasis: '100%', marginTop: '-3px', padding: '0 4px 0 20px' },
    line: { display: 'block' },
    actions: { order: '1', flexBasis: '100%', display: 'flex', flexWrap: 'wrap', gap: '6px 12px', paddingLeft: '20px' },
    button: {
      all: 'unset',
      flex: 'none',
      cursor: 'pointer',
      color: '#c9bfff',
      fontWeight: '600',
      marginLeft: '4px',
      padding: '0 2px',
      borderRadius: '4px',
      font: FONT,
    },
    close: {
      all: 'unset',
      flex: 'none',
      cursor: 'pointer',
      width: '20px',
      height: '20px',
      marginTop: '-1px',
      borderRadius: '4px',
      color: '#c9c4e0',
      font: '18px/20px system-ui, sans-serif',
      textAlign: 'center',
    },
    tag: {
      position: 'absolute',
      maxWidth: '260px',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      padding: '1px 6px',
      borderRadius: '6px',
      font: '600 11px/16px system-ui, sans-serif',
      color: '#fff',
      whiteSpace: 'nowrap',
      pointerEvents: 'none',
      boxShadow: '0 1px 3px rgba(0, 0, 0, 0.3)',
    },
  };
  const TAG_COLORS = {
    ok: '#16a34a',
    empty: '#d97706',
    nomatch: '#d97706',
    consent: '#6b7280',
    file: '#0891b2',
    secret: '#7c3aed',
    unknown: '#6b7280',
  };

  function make(tag, style, text) {
    const node = document.createElement(tag);
    Object.assign(node.style, style);
    if (text != null) node.textContent = text;
    return node;
  }

  function ui() {
    if (state.ui && state.ui.host.isConnected) return state.ui;
    const host = make('jobtofill-ui', STYLES.host);
    host.setAttribute('data-jtf-ui', '');
    const shadow = host.attachShadow({ mode: 'closed' });
    const layer = make('div', {});
    shadow.append(layer);
    (document.body || document.documentElement).append(host);
    state.ui = { host, shadow, layer, toast: null };
    return state.ui;
  }

  /** A toast button the keyboard can see: the page's CSS can't reach in here, so the ring is drawn by hand. */
  function toastButton(style, text, label, onClick) {
    const button = make('button', style, text);
    button.type = 'button';
    if (label) button.setAttribute('aria-label', label);
    if (label) button.title = label;
    button.addEventListener('click', onClick);
    button.addEventListener('focus', () => Object.assign(button.style, { outline: '2px solid #c9bfff' }));
    button.addEventListener('blur', () => Object.assign(button.style, { outline: 'none' }));
    button.addEventListener('mouseenter', () => Object.assign(button.style, { color: '#ffffff' }));
    button.addEventListener('mouseleave', () => Object.assign(button.style, { color: style.color }));
    return button;
  }

  /** What a toast says, a line for each thing: what was done first, then (under it) what is left to look at. */
  function toastLines(message) {
    const [first, ...more] = String(message).split('\n').filter(Boolean);
    const said = make('span', STYLES.message, first);
    if (!more.length) return [said];
    said.style.fontWeight = '600';
    const rest = make('span', STYLES.rest);
    more.forEach((text, i) => {
      const line = make('span', STYLES.line, text);
      if (i) line.style.marginTop = '7px';
      rest.append('\n', line);
    });
    return [said, rest];
  }

  function toast(message, opts) {
    const view = ui();
    if (view.toast) view.toast.remove();
    const box = make('div', STYLES.toast);
    // A question that holds up what was pressed (lib/before.js) stands out from a report of what was done.
    const asks = !!(opts && opts.asks);
    box.setAttribute('role', asks ? 'alert' : 'status');
    const dot = make('span', STYLES.dot);
    if (asks) dot.style.background = '#f59e0b';
    box.append(dot, ...toastLines(message));
    // Each toast its own timer: one that was replaced only ever removes itself.
    let timer = null;
    const close = () => {
      clearTimeout(timer);
      box.remove();
      document.removeEventListener('visibilitychange', looked);
    };
    if (opts && opts.undo && state.history.length)
      box.append(
        toastButton(STYLES.button, 'Undo', null, () => {
          api.undo();
          close();
        }),
      );
    // It can sit over the page's own buttons (Workday's "Next" bar), or stay up for minutes while the AI works.
    box.append(toastButton(STYLES.close, '×', 'Dismiss', close));
    // What the person can say about it ([{ id, label }]: “Try again”, “Attach my usual CV”): the background does it.
    const actions = (opts && opts.actions) || [];
    if (actions.length) {
      const row = make('div', STYLES.actions);
      for (const { id, label } of actions)
        row.append(
          toastButton(STYLES.button, label, null, () => {
            JTF.api.runtime.sendMessage({ type: 'jtf:card-action', press: id }).catch(() => {});
            // (“See what I sent” answers nothing: the question is still there when you are back from looking.)
            if (!/^before-(?:see|profile)$/.test(id)) close();
          }),
        );
      box.append(row);
    }
    view.shadow.append(box);
    view.toast = box;
    requestAnimationFrame(() => Object.assign(box.style, { opacity: '1', transform: 'none' }));
    // Held while the pointer or focus is on it, so there's time to read it and reach Undo.
    let left = (opts && opts.duration) || 6000;
    let since = 0;
    const arm = () => {
      if (timer || (asks && document.hidden) || box.matches(':hover, :focus-within')) return;
      since = Date.now();
      timer = setTimeout(close, left);
    };
    const hold = () => {
      if (!timer) return;
      clearTimeout(timer);
      timer = null;
      left = Math.max(2500, left - (Date.now() - since));
    };
    // A question's time counts only while its page is on show: Fill pressed, and on to another tab, is no answer to it.
    const looked = () => (document.hidden ? hold() : arm());
    if (asks) document.addEventListener('visibilitychange', looked);
    box.addEventListener('mouseenter', hold);
    box.addEventListener('focusin', hold);
    // After the event, when :hover and :focus-within have caught up.
    box.addEventListener('mouseleave', () => setTimeout(arm));
    box.addEventListener('focusout', () => setTimeout(arm));
    arm();
    return true;
  }

  /* ----------------------------------------------------------------- fill */

  /** The document a type of upload takes, from the background. `joined`: the CV's wants the letter in the same file. */
  async function documentValue(type, payload, cache, joined = false) {
    const which = JTF.fields.DEFS[type].file;
    if (!payload.docs || !payload.docs[which]) return null;
    const key = joined ? 'joined' : which;
    if (!(key in cache)) {
      const res = await send({ type: 'jtf:document', which, joined });
      cache[key] = res && res.dataUrl ? res : null;
    }
    return cache[key] ? { text: cache[key].name, kind: 'file', document: cache[key], candidates: [] } : null;
  }

  // A file the page lists as taken ("Ada_Lovelace_CV.pdf Successfully Uploaded!").
  const FILE_NAME = /[\w)\]-]\.(pdf|docx?|rtf|odt|txt|pages)\b/i;

  /**
   * An upload's container (its drop zone, label and the files it lists): up to where other fields start, or started: with
   * the CV's box gone for its file, the letter's beside it still ends where it did (Pinpoint).
   */
  function uploadBox(el) {
    const { around = [] } = stood.get(el) || {};
    let box = el.parentElement || el;
    for (let a = box, n = 0; a && a !== document.body && n < 6; a = a.parentElement, n++) {
      const others = a.querySelectorAll('input:not([type="hidden"]), select, textarea');
      if (Array.from(others).some((c) => c !== el)) break;
      box = a;
      if (a === around[around.length - 1]) break;
    }
    return box;
  }

  // "Please provide an official transcript saved in the file format (Last name, First name_School Transcript.pdf)."
  // (Solomon Partners) says what to call it, and an address of a notice is no upload.
  const SPEAKS_OF_FILE =
    /https?:|\b(please|must|should|format|example|such as|(first|last|full|your) ?name|(named?|called|titled|labell?ed|saved?) (as|it|in|the|your|like))\b|\be\.g\b/i;
  /** An upload's words around it when they list a file (what the page shows once it has taken one), or ''. */
  function listing(el) {
    const words = [];
    const walker = document.createTreeWalker(uploadBox(el), NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode())
      if (!FILE_NAME.test(n.data) || !SPEAKS_OF_FILE.test(n.data)) words.push(n.data);
    const text = words.join('');
    return FILE_NAME.test(text) ? text : '';
  }

  // The uploads documents went into, and which ({ el, type, name }): some pages clear the box once they have the file.
  const sentInto = [];
  const noteSent = (field, type, v) => sentInto.push({ el: field.el, type, name: v.document ? v.document.name : '' });
  /**
   * Was an upload given its document, though its box is empty again: one that reads your CV and clears itself, or is made
   * anew? By its own file or one of its type, never by any at all: with your CV in, "Please upload your most recent
   * transcript.*" (Five Rings) went unsaid under "Everything the page asks for is in".
   */
  const tookUp = (field, type) =>
    JTF.fill.timesSent(field.el) > 0 || sentInto.some((u) => u.type === type && !u.el.isConnected);

  /** How often an upload was given the document it had last: by its box, or by those a page made anew (Teamtailor's). */
  function timesGiven(field, type) {
    const given = sentInto.filter((u) => u.el === field.el || (u.type === type && !u.el.isConnected));
    const { name } = given[given.length - 1] || {};
    return Math.max(JTF.fill.timesSent(field.el), given.filter((u) => u.name === name).length);
  }

  // “Uploading…”, “Please wait while uploading”, “Wird hochgeladen…”. Not once it has failed (BambooHR's “Please try
  // uploading again”, of All Options; “Something went wrong uploading your file”), nor what a form says of uploads in
  // general (“Uploading your resume here will result in the system parsing this…”).
  const UPLOADING =
    /(?<!\b(?:(?<!\b(?:wait|close|leave|refresh|window|page|tab|browser|here) )while|re ?try|try|before|when|after|by|for|with|of|about|instead|avoid|start|finish|failed|error|errors|wrong|problems?|trouble|difficult(?:y|ies)|issues?) |re-?)uploading\b(?!(?: [^\s.…,!]+){0,4} (?:again|failed|error|unsuccessful|cancell?ed|not|was|has|will|can|helps?|is(?! (?:in progress|under ?way)))\b)|\b(?:wird (?:gerade )?hochgeladen|(?:téléchargement|téléversement|envoi|chargement) en cours|caricamento in corso|wordt geüpload)(?![\p{L}])|\bsubiendo\b/iu;

  /**
   * The document an upload is still taking: Access Capital's lets go of the file (its box is made anew) and says
   * “Uploading…” until its server has it. It isn't empty then, and is not to be given its file again. '' for none. (As
   * shown: Beltways' and Balfour Beatty's uploads keep an “Uploading...” out of sight for when it is.)
   */
  function underWay(field, type) {
    const given = sentInto.filter((u) => u.el === field.el || (u.type === type && !u.el.isConnected)).pop();
    return given && UPLOADING.test(JTF.dom.visibleText(uploadBox(field.el))) ? given.name : '';
  }

  // Every upload a look at the page found, with what it stood in, inside out, and the bars there already, a form's steps
  // say (el -> { field, r, around, bars }): once it has a file, a page can take the box itself away.
  const stood = new Map();
  const barsIn = (el) => Array.from(el.querySelectorAll('[role="progressbar"], progress')).filter(JTF.dom.isVisible);
  function noteUpload(field, r) {
    const around = [];
    const end = uploadBox(field.el).parentElement;
    for (let a = field.el.parentElement; a && a !== end; a = a.parentElement) around.push(a);
    stood.set(field.el, { field, r, around, bars: new Set(around.slice(-1).flatMap(barsIn)) });
    // (A page that draws its boxes anew at every turn: the last few are all that can be about.)
    if (stood.size > 40) stood.delete(stood.keys().next().value);
  }

  /** The files JobToFill or you put in that part of the page names, the longest name first. */
  function knownIn(root) {
    const text = U.normalize(root.textContent || '');
    const { showsFile } = JTF.fill;
    return [...ourFiles, ...yourFiles]
      .filter((n) => showsFile(root, n, true) || (text.includes(U.normalize(n)) && showsFile(root, n)))
      .sort((a, b) => b.length - a.length);
  }

  /**
   * The one of them it lists as taken, by its name without the ending too where it names no file: with the tailored
   * "ada_cv_acme.pdf" there, it isn't the usual "ada_cv.pdf". '' for none.
   */
  function takenIn(root) {
    const bare = () => !JTF.fill.fileTexts(root).some((t) => FILE_NAME.test(t));
    return knownIn(root)[0] || [...ourFiles, ...yourFiles].find((n) => JTF.fill.showsFile(root, n) && bare()) || '';
  }

  /** Is a bar beside a file's name part of the way (a site may leave one there, full or never moved, once it is in)? */
  function partWay(bar) {
    const now = Number(bar.getAttribute('aria-valuenow') || bar.value || 0);
    return now > 0 && now < Number(bar.getAttribute('aria-valuemax') || bar.max || 100);
  }

  /**
   * The upload a field was, on a page that took its box away for the file it was given: Pinpoint leaves a chip
   * (“ada_cv.pdf ×”), Greenhouse the file's name, after a bar with no word beside it while it is sent. { place, name,
   * sending, said }, `place` what it stood in and `said` the page's words for a file that didn't go; null when nothing
   * there says so (a step gone by, a box drawn anew).
   */
  function boxGone(field) {
    const { around, bars } = (!field.el.isConnected && stood.get(field.el)) || { around: [] };
    const place = around.find((a) => a.isConnected);
    // (Its own box still there, or a new one in its place: the page's to say what is in it.)
    if (!place || place.querySelector('input:not([type="hidden"]), select, textarea')) return null;
    const name = takenIn(place);
    const given = sentInto.filter((u) => u.el === field.el).pop();
    if (!given && !name) return null;
    const said = linesOf(place).find((n) => turnsDown(n, true) && JTF.dom.isVisible(n.parentElement));
    if (said) return { place, name, sending: false, said: U.cleanLabel(said.data, 160) };
    const named = name || JTF.fill.fileTexts(place).some((t) => FILE_NAME.test(t));
    const sending =
      !!given &&
      (barsIn(place).some((bar) => !bars.has(bar) && (!named || partWay(bar))) ||
        UPLOADING.test(JTF.dom.visibleText(place)));
    return name || sending ? { place, name: name || given.name, sending, said: '' } : null;
  }

  /** The uploads whose boxes the page took away for their files: [{ field, r, place, name, sending, said }], each once. */
  function boxesGone() {
    const by = new Map();
    for (const { field, r } of stood.values()) {
      const gone = boxGone(field);
      if (gone) by.set(gone.place, { field, r, ...gone });
    }
    return [...by.values()];
  }

  /** Outline the chip (“ada_cv.pdf ×”) a file JobToFill put in is shown as, where the page took its box away. */
  function outlineChips(settings) {
    for (const { place, name, sending, said } of boxesGone()) {
      const [file] = sending || said || !ourFiles.has(name) ? [] : JTF.fill.takenFiles(place, [name]);
      let chip = file && file.button;
      while (chip && chip !== place && !JTF.fill.showsFile(chip, name)) chip = chip.parentElement;
      if (chip && chip !== place) applyHighlights([chip], false, settings);
    }
  }

  /** Is an upload still taking its document, by its box's words or by the bar where its box was? */
  function stillSending(field, type) {
    const gone = boxGone(field);
    if (gone || !field.el.isConnected) return !!gone && gone.sending;
    return !JTF.fill.hasValue(field) && !listing(field.el) && !!underWay(field, type);
  }

  const UPLOADS_FOR = 10e3; // how long the check waits for them
  const waitedFor = new Set();
  /** Wait for the uploads still under way, once for each file. False when there was none to wait for. */
  async function uploadsIn({ fields, results }) {
    const names = () =>
      [
        ...fields.map((f, i) => (f.kind === 'file' && f.el.isConnected ? underWay(f, (results[i] || {}).type) : '')),
        ...boxesGone().map((gone) => gone.sending && gone.name),
      ].filter((name) => name && !waitedFor.has(name));
    const first = names();
    const until = Date.now() + UPLOADS_FOR;
    while (names().length && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 200));
    for (const name of first) waitedFor.add(name);
    return first.length > 0;
  }

  // Names of the files you chose for a page's uploads yourself: never taken out of them. And of those JobToFill put in.
  const yourFiles = new Set();
  const ourFiles = new Set();
  // The CVs put into an upload that asks for the letter in the same file, without it (see alone).
  const cvsAlone = new Set();

  /** Is this document asked for anew, in place of what its box holds (Quick apply's letter and CV, one you attach)? */
  const putAnew = (payload, t) =>
    !!((payload.force && payload.only && payload.only.includes(t)) || (payload.replace && payload.replace.includes(t)));

  /**
   * The names of the documents that make way for this fill's own of type `t`: any JobToFill made or attached when it is
   * asked for anew, else just your usual one, for the one written for this job. `joined`: where your letter and CV go in
   * one file, also either of them alone, but the file that goes in now.
   */
  function stepsAside(payload, t, joined = '') {
    const names = joined || putAnew(payload, t) ? (payload.ours || {})[t] : (payload.usual || {})[t];
    return [].concat(names || []).filter((n) => n !== joined && !yourFiles.has(n));
  }

  /** Does an upload's box list one of these files, beside what its file input holds itself? */
  const lists = (el, names) =>
    names.some((n) => !Array.from(el.files || []).some((f) => f.name === n) && JTF.fill.showsFile(uploadBox(el), n));

  /** Does an upload that asks for your CV and letter in one file hold the CV alone, put there by JobToFill? */
  function alone(field, r, results) {
    if (!cvsAlone.size || !r) return false;
    const types = new Set(results.map((x) => x && x.type).filter(Boolean));
    if (!JTF.decide.lacksLetter(field.desc, r, types)) return false;
    const held = Array.from(field.el.files || [], (f) => f.name);
    return [...cvsAlone].some((name) => held.includes(name) || JTF.fill.showsFile(uploadBox(field.el), name));
  }

  /** Does a file box hold your usual document, put there by a fill before the one for this job was written? */
  const givesWay = (el, t, payload, joined) =>
    !lastEdit.has(el) &&
    stepsAside(payload, t, joined).some((n) => Array.from(el.files || []).some((f) => f.name === n));

  /** What the uploads this fill leaves alone hold already, of the documents JobToFill puts in: { [type]: file name }. */
  function standing(payload) {
    const out = {};
    for (const t of (payload.hold || []).filter((t) => JTF.fields.DEFS[t].file)) {
      const names = (payload.ours || {})[t] || [];
      const held = JTF.dom
        .queryAllDeep(document, 'input[type="file"]')
        .flatMap((el) => Array.from(el.files || [], (f) => f.name));
      const name = names.find((n) => held.includes(n)) || (JTF.fill.takenFiles(document, names)[0] || {}).name;
      if (name) out[t] = name;
    }
    return out;
  }

  /**
   * Take out the document another is about to take the place of (the tailored CV, your usual one's), with its upload's own
   * Remove: a drop zone adds to its list, and Greenhouse's box is gone while it holds a file. Never one you chose, nor
   * before its successor is to hand. The types room was made for.
   */
  async function makeRoom(payload, docCache) {
    const room = new Set();
    for (const t of ['file.resume', 'file.coverLetter']) {
      const names = stepsAside(payload, t);
      if (!names.length || (payload.only && !payload.only.includes(t))) continue;
      if ((payload.hold || []).includes(t) || (payload.attached || []).includes(t)) continue;
      const taken = JTF.fill.takenFiles(document, names);
      if (!taken.length || !(await documentValue(t, payload, docCache))) continue;
      for (let n = 0, [file] = taken; file && n < 4; n++) {
        if (!(await JTF.fill.takeOut(file))) break;
        room.add(t);
        [file] = JTF.fill.takenFiles(document, names);
      }
    }
    return room;
  }

  // Form/control elements and alert containers whose DOM or visibility changes matter to convergence.
  const FORM_MUTATION_SEL =
    'input, select, textarea, option, optgroup, fieldset, form, iframe, [role="combobox"], [role="listbox"], [role="option"], [role="radio"], [role="checkbox"], [role="textbox"], [contenteditable], [role="alert"], [aria-live]';
  const STRUCTURAL_ATTRS = [
    'hidden',
    'disabled',
    'readonly',
    'aria-hidden',
    'aria-expanded',
    'aria-invalid',
    'class',
    'style',
  ];

  function isOwnUiNode(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.localName === 'jobtofill-ui' || node.hasAttribute('data-jtf-ui')) return true;
    return JTF.flow && JTF.flow.closestAcrossShadow
      ? !!JTF.flow.closestAcrossShadow(node, '[data-jtf-ui], jobtofill-ui')
      : !!node.closest('[data-jtf-ui], jobtofill-ui');
  }

  function isFormRelevant(node) {
    if (!node || node.nodeType !== 1 || isOwnUiNode(node)) return false;
    return node.matches(FORM_MUTATION_SEL) || !!node.querySelector(FORM_MUTATION_SEL);
  }

  /**
   * Observe structural DOM and form-control mutations while a fill runs, ignoring JobToFill's own overlays/highlights
   * and unrelated class/style animations outside form subtrees. Provides a 0ms fast path when no structural change
   * occurred.
   */
  function createStructuralWatcher(initialFields) {
    let dirty = false;
    let listeners = [];
    const observed = new Set();
    const recordRelevant = (m) => {
      if (isOwnUiNode(m.target)) return false;
      if (m.type === 'childList') {
        for (const n of m.addedNodes) if (isFormRelevant(n)) return true;
        for (const n of m.removedNodes) if (isFormRelevant(n)) return true;
        // Adding/removing text inside an error/alert/option element also matters.
        if (
          m.target &&
          m.target.nodeType === 1 &&
          m.target.matches('[role="alert"], [aria-live], .error, [class*="error" i], select, option')
        )
          return true;
        return false;
      }
      if (m.type === 'attributes') {
        if (m.attributeName === 'style' && m.target && m.target.hasAttribute && JTF.fill.outlined(m.target))
          return false;
        if (m.attributeName === 'aria-invalid') return true;
        return isFormRelevant(m.target);
      }
      return false;
    };
    const observer = new MutationObserver((records) => {
      if (!records.some(recordRelevant)) return;
      dirty = true;
      const notify = listeners;
      for (const fn of notify) fn();
    });
    const opts = { childList: true, subtree: true, attributes: true, attributeFilter: STRUCTURAL_ATTRS };
    const watchRoot = (r) => {
      if (!r || observed.has(r)) return;
      observed.add(r);
      try {
        observer.observe(r, opts);
      } catch (err) {
        /* detached root */
      }
    };
    watchRoot(document.documentElement);
    for (const f of initialFields || []) {
      const r = f && f.el && f.el.getRootNode && f.el.getRootNode();
      if (r && r !== document) watchRoot(r);
    }
    return {
      watchFields(list) {
        for (const f of list || []) {
          const r = f && f.el && f.el.getRootNode && f.el.getRootNode();
          if (r && r !== document) watchRoot(r);
        }
      },
      isDirty: () => dirty,
      reset() {
        dirty = false;
      },
      /**
       * Wait for structural quiet. Returns immediately (0ms) when !dirty and neither initialWait nor force is set.
       * When waiting on an async cascade (!dirty yet, initialWait > 0), wakes as soon as a structural mutation arrives
       * and settles for `quiet` ms (or exits after `initialWait` ms if nothing changes).
       */
      settle(max = 900, quiet = 80, { initialWait = 0, minWait = 0, force = false } = {}) {
        if (!dirty && !force && !initialWait && !minWait) return Promise.resolve(false);
        return new Promise((resolve) => {
          let saw = dirty;
          let timer = null;
          let cap = null;
          const started = Date.now();
          const finish = () => {
            listeners = listeners.filter((fn) => fn !== onMutation);
            clearTimeout(timer);
            clearTimeout(cap);
            dirty = false;
            resolve(saw);
          };
          const arm = (delay) => {
            clearTimeout(timer);
            const remain = minWait ? Math.max(delay, minWait - (Date.now() - started)) : delay;
            timer = setTimeout(finish, Math.max(0, remain));
          };
          const onMutation = () => {
            saw = true;
            arm(quiet);
          };
          listeners.push(onMutation);
          arm(saw ? quiet : initialWait || minWait || quiet);
          cap = setTimeout(finish, max);
        });
      },
      disconnect() {
        listeners = [];
        observer.disconnect();
      },
    };
  }

  /**
   * Wait till every box and list has shown the same for `quiet` ms, with the page free all the while (one too busy to let
   * this look is at work on them); `max` ms at most.
   */
  async function stillness(quiet, max, busy = () => false) {
    const shown = () => Array.from(document.querySelectorAll('input, select'), (el) => el.value).join('|');
    const started = performance.now();
    let [was, at, since] = [shown(), started, started];
    while (at - since < quiet && at - started < max) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const [is, now] = [shown(), performance.now()];
      if (is !== was || now - at > 400 || busy()) since = now;
      [was, at] = [is, now];
    }
  }

  /** If a calendar popup closed during fill (e.g. jQuery UI datepicker) is mid-fadeout, wait for display:none. */
  async function waitFadingPopups() {
    const sel = '.ui-datepicker, .datepicker, .flatpickr-calendar, .pika-single';
    const fading = () =>
      Array.from(document.querySelectorAll(sel)).filter((el) => {
        const s = getComputedStyle(el);
        return s.display !== 'none' && s.visibility !== 'hidden' && parseFloat(s.opacity) < 1;
      });
    for (let waited = 0; waited < 500 && fading().length; waited += 50)
      await new Promise((resolve) => setTimeout(resolve, 50));
  }

  /** Wait until form-relevant DOM stops changing (used outside an active watcher, e.g. settleFirst / CV parse). */
  function settle(max = 2500, quiet = 500) {
    const w = createStructuralWatcher([]);
    return w.settle(max, quiet, { force: true }).finally(() => w.disconnect());
  }

  /**
   * Watch for this page going away once a fill has put a document in (iCIMS's résumé box sends the whole profile form
   * the moment a file is chosen, to read the CV): the background is told at once, with the documents put in
   * (`attached`, by type), so it fills the page that comes back; `gone()` is what it was told, null till then.
   * Unhooked by fill().
   */
  function leaveWatch(attached) {
    let gone = null;
    const onLeave = () => {
      if (gone || !attached.size) return;
      // This page's own start, so the background tells the one that comes back from it.
      gone = { docs: [...attached], loadedAt: performance.timeOrigin };
      send({ type: 'jtf:reloading', ...gone });
    };
    window.addEventListener('beforeunload', onLeave);
    window.addEventListener('pagehide', onLeave);
    state.leave = () => {
      window.removeEventListener('beforeunload', onLeave);
      window.removeEventListener('pagehide', onLeave);
    };
    return { gone: () => gone };
  }

  /**
   * The form's education, job and language entries past those your profile lists that hold something already (iCIMS's
   * reading of a CV of one degree and a school made three education entries): said, as yours to check or remove.
   */
  function extraEntries(fields, results, profile) {
    const out = [];
    for (const [g, mine, one, many] of [
      ['edu.', (profile.education || []).length, 'Education entry', 'Education entries'],
      ['exp.', (profile.experience || []).length, 'Job entry', 'Job entries'],
      ['lang.', JTF.fields.languageEntries(profile).length, 'Language entry', 'Language entries'],
    ]) {
      const held = new Set();
      results.forEach((r, i) => {
        if (
          r &&
          r.entry &&
          !r.unusedJob &&
          r.type &&
          r.type.startsWith(g) &&
          (r.index || 0) >= mine &&
          JTF.fill.hasValue(fields[i])
        )
          held.add((r.index || 0) + 1);
      });
      if (!mine || !held.size) continue;
      const nums = [...held].sort((a, b) => a - b);
      const last = nums.pop();
      out.push(
        nums.length
          ? `${many} ${nums.join(', ')} and ${last} aren’t in your profile: check what they hold, or remove them.`
          : `${one} ${last} isn’t in your profile: check what it holds, or remove it.`,
      );
    }
    return out;
  }

  /**
   * A link for a box, unless another box on the page holds it already: Revolut's "Links to your Github, portfolio,
   * etc." adds a box each time the last one is filled, each asking again. A box asking for links in general gets your
   * next link not on the page yet; any other, nothing (null).
   */
  function linkOnce(field, v, question) {
    const all =
      JTF.flow && JTF.flow.queryAllDeep
        ? JTF.flow.queryAllDeep(document, 'input:not([type="hidden"]), textarea')
        : Array.from(document.querySelectorAll('input:not([type="hidden"]), textarea'));
    const taken = new Set(
      all.filter((b) => b !== field.el && b.value && JTF.dom.isVisible(b)).map((b) => JTF.fields.linkKey(b.value)),
    );
    return taken.has(JTF.fields.linkKey(v.text)) ? JTF.fields.nextLink(state.profile, taken, question) : v;
  }

  /** Apply highlight outlines in a single batch when W2's highlightBatch is available, tagging [data-jtf-hl]. */
  function applyHighlights(els, how, settings) {
    if ((settings && settings.highlight === false) || !els || !els.length) return;
    const unique = [...new Set(els.filter((el) => el && el.isConnected))];
    if (!unique.length) return;
    if (!how && typeof JTF.fill.highlightBatch === 'function') {
      JTF.fill.highlightBatch(unique, true);
      return;
    }
    for (const el of unique) JTF.fill.highlight(el, how);
  }

  /** What a fill's result (fill.apply) put an answer in: every box it ticked, a radio's choice, else the field itself. */
  const boxesLit = (res, field) => res.targets || [res.target || field.el];

  /**
   * The required fields on the page still to be filled: never inside CAPTCHAs, nor in a form beside the application's
   * (its newsletter's asks for an e-mail address the application goes without).
   */
  const emptyRequired = ({ fields, results }) =>
    fields.filter(
      (f, i) =>
        JTF.dom.isRequired(f) &&
        !(results[i] && results[i].beside) &&
        !JTF.flow.inCaptcha(f.el) &&
        !JTF.fill.hasValue(f),
    );

  /** Is this control a sensitive input that passive edit tracking and Learn must never capture? */
  function isSensitiveControl(el) {
    if (!el || el.nodeType !== 1) return true;
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'password' || type === 'file' || type === 'hidden') return true;
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (/\b(cc-|current-password|new-password|one-time-code)\b/.test(ac)) return true;
    if (isOwnUiNode(el) || JTF.flow.inCaptcha(el)) return true;
    return false;
  }

  /** Lightweight delegating change/blur listeners tracking manual post-fill edits in memory only. */
  function attachEditTracker() {
    if (state.editsStop) return;
    const record = (e) => {
      if (state.filling) return;
      const el = (e.composedPath && e.composedPath()[0]) || e.target;
      if (!el || el.nodeType !== 1 || !/^(input|select|textarea)$/.test(el.localName)) return;
      if (isSensitiveControl(el)) return;
      const val =
        el.localName === 'select'
          ? (el.options[el.selectedIndex] && el.options[el.selectedIndex].text) || el.value || ''
          : el.type === 'checkbox' || el.type === 'radio'
            ? el.checked
              ? el.value || 'on'
              : ''
            : String(el.value || '').trim();
      const prevFilled = state.filledValues.get(el);
      const prevAi = state.aiFilled.get(el);
      if (!val || val === prevFilled || val === prevAi) state.userEdits.delete(el);
      else state.userEdits.set(el, { at: Date.now() });
      if (e.isTrusted) toldEdit(el, val);
    };
    const cleanup = () => {
      document.removeEventListener('change', record, true);
      document.removeEventListener('blur', record, true);
      window.removeEventListener('pagehide', cleanup);
      if (state.editsStop === cleanup) state.editsStop = null;
    };
    document.addEventListener('change', record, true);
    document.addEventListener('blur', record, true);
    window.addEventListener('pagehide', cleanup);
    state.editsStop = cleanup;
  }

  /** Text without its spacing, which a box may tidy by itself. */
  const sameWords = (text) =>
    String(text ?? '')
      .replace(/\s+/g, ' ')
      .trim();

  /** The person changed a written answer of the AI's: it is remembered as they left it, not as the AI wrote it. */
  function toldEdit(el, value) {
    const answer = state.written.get(el);
    // Emptied, or only spaced differently, it says nothing new.
    if (!answer || !value || value.length > 20000 || sameWords(value) === answer.said) return;
    answer.said = sameWords(value);
    send({ type: 'jtf:answer-edited', key: answer.key, value });
  }

  /** Number of live, non-sensitive manual post-fill edits detected on this page (zero storage writes). */
  function countPendingEdits() {
    let n = 0;
    for (const [el] of state.userEdits) {
      if (!el || !el.isConnected || isSensitiveControl(el)) {
        state.userEdits.delete(el);
        continue;
      }
      const val =
        el.localName === 'select'
          ? (el.options[el.selectedIndex] && el.options[el.selectedIndex].text) || el.value || ''
          : el.type === 'checkbox' || el.type === 'radio'
            ? el.checked
              ? el.value || 'on'
              : ''
            : String(el.value || '').trim();
      if (!val || val === state.filledValues.get(el)) {
        state.userEdits.delete(el);
        continue;
      }
      n++;
    }
    return n;
  }

  /** Fill the page; what it changed joins what Undo takes back, even when it stops part-way with an error. */
  async function fill(payload) {
    // A check's, on its way while Undo was pressed: what that put back stays put back.
    if (payload.since && state.undoneAt > payload.since) return { url: location.href, filled: 0, detected: 0 };
    const history = [];
    const did = { uploaded: false };
    state.filling = true;
    try {
      const own = (payload.asks || []).find((a) => a.at === location.href);
      JTF.dom.takeLists(own && own.post);
      return await fillPage(payload, history, did);
    } finally {
      state.filling = false;
      remember(history);
      if (state.leave) state.leave();
      state.leave = null;
      sheet.filled(payload);
      attachEditTracker();
      keeper.watch(did.uploaded);
    }
  }

  // Priority cascade triggers filled in Pass 0 before dependent fields.
  const PASS0_TYPES = new Set(['billing.sameAsShipping', 'address.country', 'billing.country']);
  // Field types whose changes invalidate dependent options/fields and trigger another convergence round.
  const CASCADE_TYPES = new Set([
    'billing.sameAsShipping',
    'address.country',
    'billing.country',
    'address.state',
    'billing.state',
    'edu.country',
    'exp.country',
    'edu.degree',
  ]);
  const MAX_ROUNDS = 4;
  const CONVERGENCE_BUDGET_MS = 4500;
  const MAX_ATTEMPTS = 2;
  const CHROME_SKIP = 'nav, [role="navigation"], [role="search"], [data-automation-id="utilityButtonBar"]';

  const isChromeControl = (el) => {
    if (!el || !JTF.dom.isVisible(el)) return true;
    return JTF.flow && JTF.flow.closestAcrossShadow
      ? !!JTF.flow.closestAcrossShadow(el, CHROME_SKIP)
      : !!el.closest(CHROME_SKIP);
  };

  /**
   * Clear stale cached options, peek marks, oscillation counts and unsettled outcomes on fields that depend on a
   * cascade trigger that just changed (e.g. Country changing US -> UK invalidates State/City/Phone Code comboboxes).
   * What a list no rule knows was read to offer still stands while it looks as it did then ("Which teams interest you?"
   * after the degree above it): opening every one again, for one that may follow the answer, is most of what flickers.
   */
  function invalidateDependents(changedField, changedResult, allFields, allResults, attempts, done) {
    const type = (changedResult && changedResult.type) || null;
    const scope = (changedResult && changedResult.sectionScope) || 'default';
    const form = (changedField && changedField.el && changedField.el.form) || null;
    const invalidated = [];
    const stands = (el) => state.readAs.has(el) && state.readAs.get(el) === looks(el);
    for (let i = 0; i < allFields.length; i++) {
      const f = allFields[i];
      if (!f || f.el === changedField.el) continue;
      if (form && f.el.form && f.el.form !== form) continue;
      const r = allResults[i];
      const dt = (r && r.type) || null;
      const ds = (r && r.sectionScope) || 'default';
      let dep;
      if (type === 'billing.sameAsShipping') {
        dep = ds === 'billing' || (!!dt && dt.startsWith('billing.')) || !JTF.fill.hasValue(f);
      } else if (type === 'address.country') {
        dep =
          (ds === scope || ds === 'default') &&
          (/^(address\.(state|city|postalCode)|phone(\.countryCode)?)$/.test(dt || '') ||
            (!dt && (LIST_KINDS.has(f.kind) || f.kind === 'select')));
      } else if (type === 'billing.country') {
        dep =
          (ds === 'billing' || ds === scope) &&
          (/^((billing|address)\.(state|city|postalCode))$/.test(dt || '') ||
            (!dt && (LIST_KINDS.has(f.kind) || f.kind === 'select')));
      } else if (type === 'address.state' || type === 'billing.state') {
        dep =
          (ds === scope || ds === 'default') &&
          (/^((billing|address)\.(city|postalCode))$/.test(dt || '') ||
            (!dt && (LIST_KINDS.has(f.kind) || f.kind === 'select')));
      } else if (type === 'edu.country') {
        dep =
          /^edu\.(school|location|degree|field)$/.test(dt || '') ||
          (!dt && (LIST_KINDS.has(f.kind) || f.kind === 'select'));
      } else if (type === 'edu.degree') {
        dep = dt === 'edu.field' || (!dt && (LIST_KINDS.has(f.kind) || f.kind === 'select'));
      } else {
        // Non-cascade triggers only invalidate unclassified lists that haven't settled yet — never already-classified
        // or nomatch fields (e.g. custom answers, EEO, compliance) on unrelated questions.
        const existing = state.outcomes.get(f.el);
        dep =
          (ds === scope || ds === 'default') &&
          !dt &&
          (!existing || existing.state !== 'nomatch') &&
          (LIST_KINDS.has(f.kind) || f.kind === 'select') &&
          !JTF.fill.hasValue(f);
      }
      if (!dep || (!dt && stands(f.el))) continue;
      if (f.desc.options && f.desc.options === state.options.get(f.el)) delete f.desc.options;
      state.options.delete(f.el);
      state.readAs.delete(f.el);
      state.peeked.delete(f.el);
      changedList(f.el);
      if (attempts) attempts.delete(f.el);
      const o = state.outcomes.get(f.el);
      if (o && (!/^(filled|kept|consent|left)$/.test(o.state) || !JTF.fill.hasValue(f))) {
        if (!/^(consent|left)$/.test(o.state)) {
          state.outcomes.delete(f.el);
          if (done) done.delete(f.el);
        }
      }
      invalidated.push(f);
    }
    return invalidated;
  }

  /**
   * Set a checkbox to `wantChecked` (including unticking "Same as shipping" when a separate billing address is set).
   * When `!overwrite` and the user already toggled the checkbox away from its default (e.g. manually unticking
   * "Use shipping address as billing address" on Shopify checkout), treat it as kept and leave it alone.
   */
  function setCheckboxState(field, wantChecked, history, overwrite) {
    const el = field.el;
    const nowChecked =
      el.localName === 'input'
        ? !!el.checked
        : el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true';
    if (nowChecked === wantChecked) return { status: 'skipped', reason: 'has value' };
    if (!overwrite && ((el.localName === 'input' && el.checked !== el.defaultChecked) || state.userEdits.has(el))) {
      return { status: 'skipped', reason: 'has value' };
    }
    history.push({ el, kind: 'checkbox', prev: nowChecked });
    JTF.fill.unsent(el, () => el.click());
    const after =
      el.localName === 'input'
        ? !!el.checked
        : el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true';
    if (after !== wantChecked && el.localName === 'input') {
      el.checked = wantChecked;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return { status: 'filled', target: el };
  }

  /** Does this frame have a form for you to fill in (flow.hasForm)? Looked at again once it has gone quiet, before no. */
  async function hasForm(scanned, payload) {
    if (JTF.flow.hasForm(scanned, payload)) return true;
    if (JTF.accounts.isCaptchaFrame(location.href)) return false;
    await settle(1500, 300);
    return JTF.flow.hasForm(scan(payload.profile), payload);
  }

  /** What the entries kept on this page lack (state.lacking), as notes. */
  const lacking = () => [...state.lacking].filter(([, at]) => at === location.href).map(([note]) => note);

  /**
   * Fill the open editor of one education or job entry (Workable's, kept with its "Update") from entry `index` of
   * that list in your profile, by the rules alone, for JTF.flow.addEntries to save. Only the editor's own boxes of
   * that kind are touched; what each became is recorded as any field's is. Resolves to { filled: the boxes put in,
   * empty: the labels of required boxes still empty, required: what the required boxes ask for ("exp.title") };
   * `tally` counts what was found and filled for the report.
   */
  async function fillEntry(scope, kind, index, { profile, settings, history, tally }) {
    const { fields, results, context } = scan(profile);
    const out = { filled: [], empty: [], required: [] };
    const inside = fields.map((f, i) => i).filter((i) => JTF.flow.containsAcrossShadow(scope, fields[i].el));
    for (const i of inside) {
      const field = fields[i];
      const own = results[i] && results[i].type && results[i].type.startsWith(kind + '.');
      const r = own ? Object.assign({}, results[i], { index }) : null;
      const label = labelFor(field, r);
      if (!r) {
        // Workable's "Industry": nothing in a profile says it, and a box the rules took for something else is left.
        const type = (results[i] && results[i].type) || null;
        state.outcomes.set(field.el, { state: type ? 'left' : 'unknown', type, label });
        continue;
      }
      tally.detected++;
      const d = JTF.decide.field(field.desc, r, profile, context, { ctx: { secrets: null, consents: false } });
      let res = null;
      if (d.action === 'fill' && d.value) {
        const started = Date.now();
        res = await JTF.fill.apply(field, d.value, { comboboxes: settings.comboboxes !== false, history });
        traceStep(field, r, d.value, res, started, 'entry');
        if (res.status === 'filled') {
          tally.filled++;
          out.filled.push(field.el);
          if (!isSensitiveControl(field.el))
            state.filledValues.set(field.el, JTF.fill.currentValue(field) || d.value.text);
        }
        // Workable's calendar has no month after this one: a degree still going keeps its start alone.
        const { year, month } = d.value.date || {};
        if (year && !JTF.fill.hasValue(field) && new Date(year, (month || 1) - 1) > new Date())
          state.lacking.set(
            `The form takes no date still to come: “${label}” (${U.monthName(month || 1).replace(/^./, (c) => c.toUpperCase())} ${year}) isn’t in it.`,
            location.href,
          );
      }
      state.outcomes.set(field.el, { state: JTF.decide.outcome(r, d, res), type: r.type, label });
    }
    for (const i of inside) {
      if (!JTF.dom.isRequired(fields[i])) continue;
      if (results[i] && results[i].type) out.required.push(results[i].type);
      if (!JTF.fill.hasValue(fields[i])) out.empty.push(labelFor(fields[i], results[i]));
    }
    return out;
  }

  async function fillPage(payload, history, did) {
    const { profile, settings } = payload;
    Object.assign(state, { profile, settings });
    // A CAPTCHA's own frame (reCAPTCHA's "I'm not a robot" box): nothing in it is ever touched.
    if (JTF.accounts.isCaptchaFrame(location.href))
      return { url: location.href, frame: 'captcha', filled: 0, detected: 0 };
    // A page the account flow landed on after one of its clicks (the application after signing in) is still drawing
    // its form: it is filled once it has gone quiet.
    if (payload.settleFirst) await settle(4000, 800);
    // Each fill is the rules' turn anew (a fill of just your letter leaves the form's other fields as they were).
    // A fill JobToFill makes itself on a page it has been through (Quick apply's second, with the letter and CV; the
    // check's; the one after a sign-in) doesn't search again a list none of whose options was your answer: one you
    // press does. The options a closed list offered are kept whoever fills: its menu need not be opened to be read a
    // second time.
    if (!payload.only) Object.assign(state, { outcomes: new WeakMap(), ruled: true });
    if (!payload.only && !payload.again)
      Object.assign(state, { looked: new WeakMap(), missed: new WeakSet(), standsStill: new Set() });
    let currentScan = await scanWhenDrawn(profile);
    // A list of jobs, or the job's own page: its search, filters and sign-up for alerts aren't yours to answer. The
    // background says what the page is (nowhereIn), and asks again (`anyway`) when it is neither. Not wondered about
    // once the application is under way (a step of nothing but short lists).
    if (!payload.only && !payload.anyway && !(await hasForm(currentScan, payload)))
      return {
        ...{ url: location.href, host: location.hostname, title: document.title, top: isTop(), readyAt: Date.now() },
        ...{ formless: true, formKind: 'general', jobContext: false, filled: 0, detected: 0 },
      };
    const docCache = {};
    const room = await makeRoom(payload, docCache);
    if (room.size) {
      await settle(1500, 300);
      currentScan = scan(profile);
    }
    const readyAt = Date.now();
    // Room for each of your education and job entries first: a section's own "Add" (Workday's My Experience starts
    // with none; Workable's opens an editor, filled and saved here), then the page is read again.
    const entryTally = { detected: 0, filled: 0, notes: [] };
    let entries = null;
    /**
     * Make that room: the notes of the last time go, as it is another try, but for a cookie banner turned down then. True
     * once the page has changed by it.
     */
    const roomForEntries = async () => {
      const was = entries && entries.banner;
      for (const note of entryTally.notes.splice(0)) state.standsStill.delete(note);
      entries = await JTF.flow.addEntries(
        profile,
        () => scan(profile),
        (scope, kind, index) => fillEntry(scope, kind, index, { profile, settings, history, tally: entryTally }),
      );
      entries.banner = entries.banner || was;
      entryTally.notes.push(...new Set([was, ...entries.notes].filter(Boolean)));
      for (const { kind, index } of entries.made) state.rowsMade.add(`${kind}.${index}`);
      for (const note of entryTally.notes) if (note !== entries.banner) state.standsStill.add(note);
      return entries.added > 0 || entries.notes.length > 0 || !!entries.at;
    };
    if (!payload.only && currentScan.context.jobContext && (await roomForEntries())) {
      await settle(1500, 300);
      currentScan = scan(profile);
    }
    const { fields, results, context } = currentScan;
    const untouched = unbegun(currentScan);
    for (const f of fields) if (f.kind === 'select' && !JTF.fill.hasValue(f)) state.blank.add(f.el);
    if (!payload.only) keeper.renew(currentScan);
    Object.assign(context, aboutJob(payload));
    // A form to write to the firm with, on a page about its jobs (Cripps's "Contact us"): an everyday form, filled as one.
    const contact = !payload.only && JTF.flow.contact(currentScan, payload);
    Object.assign(context, { contact }, contact ? { jobContext: false, formKind: 'general' } : null);
    const hosts = { applicationHosts: payload.applicationHosts };
    const page = JTF.flow.analyze({ fields, results, context }, hosts);
    aiScope({ fields, results, context }, page, settings);
    const formKind = context.formKind || page.formKind || (context.jobContext ? 'job' : 'general');
    context.formKind = formKind;
    // On a pure job-portal sign-up page in an account flow, the sign-up form's own terms box is part of creating the account.
    const accountTerms = !!payload.accountFlow && page.kind === 'signup' && page.pure && page.jobPortal;

    // A username box alone needs nothing more; password and card boxes ask the background for theirs.
    const needs = {
      password: results.some((r) => r && r.type && r.type.startsWith('account.pass')),
      card: results.some((r) => r && r.type && r.type.startsWith('cc.')),
    };
    const notes = extraEntries(fields, results, profile);
    for (const note of notes) state.standsStill.add(note);
    notes.push(...entryTally.notes, ...lacking());
    let secrets = null;
    const emailFirst = !!payload.accountFlow && !payload.only && !!page.emailFirst;
    if (needs.password || needs.card || emailFirst) {
      secrets = await send({
        type: 'jtf:secrets',
        password: needs.password ? (context.signup ? 'signup' : 'login') : null,
        email: emailFirst,
        card: needs.card,
        cardId: payload.cardId || null,
        // What the sign-up page says its password must be, so a new one fits it.
        rules: needs.password && context.signup ? passwordRules(fields, results) : null,
        portal: JTF.flow.portal(),
        // What the account flow goes by (lib/signin.js): never what the password box holds, only whose it is.
        page: {
          ...{ kind: page.kind, pure: page.pure, jobPortal: page.jobPortal, exists: page.exists, typed: page.typed },
          emailFirst: page.emailFirst,
          ...{ toSignin: page.toSignin, username: page.kept ? page.username : '' },
          ...{ system: page.system, verifyEmail: page.verifyEmail },
        },
      });
      if (secrets && secrets.credential) JTF.flow.gave(secrets.credential);
      if (secrets && secrets.error) notes.push(secrets.error);
      if (secrets && secrets.notes) notes.push(...secrets.notes);
    }

    const report = {
      url: location.href,
      host: location.hostname,
      title: document.title,
      top: isTop(),
      readyAt,
      jobContext: context.jobContext,
      formKind,
      contact,
      // Open questions on a form that isn't a job's, for the AI with Settings › "Answer open questions on any form".
      anyForm: context.asking === 'any',
      cascadeChanged: false,
      hasIframes: document.querySelectorAll('iframe').length > 0,
      // The boxes of the entry editors filled and saved before the rest (addEntries) count too.
      detected: entryTally.detected,
      filled: entryTally.filled,
      skipped: 0,
      failed: 0,
      missing: [],
      missingTypes: [],
      unmatched: [],
      notes,
      unknown: 0,
      consents: 0,
      ticked: 0,
      held: 0,
      standing: standing(payload),
      docs: {},
      wantsLetter: false,
      passwordSource: (secrets && secrets.credential && secrets.credential.source) || null,
    };
    // A sign-up page where signing in comes first: nothing is typed here, and the background goes to the sign-in.
    if (secrets && secrets.signinFirst) return { ...report, notes: [], account: page };
    const watcher = createStructuralWatcher(fields);
    const hlFilled = [];
    const noteFilledHighlight = (el) => {
      if (!el) return;
      if (settings.highlight !== false && JTF.fill.highlight !== nativeHighlight) {
        if (el.setAttribute) el.setAttribute('data-jtf-hl', '1');
        JTF.fill.highlight(el);
      } else {
        hlFilled.push(el);
      }
    };
    const only = payload.only ? new Set(payload.only) : null;
    const hold = payload.hold ? new Set(payload.hold) : null;
    // A saved login goes in as a pair: an email JobToFill typed before (your profile's) gives way to that login's.
    const signin = (page.kind === 'login' && page.pure) || emailFirst;
    const pair = signin && secrets && secrets.credential && !page.kept ? ['email', 'account.username'] : [];
    const replace = payload.replace || pair.length ? new Set([...(payload.replace || []), ...pair]) : null;
    const askedAnew = (t) => putAnew(payload, t);
    const attachedBefore = new Set(payload.attached || []);
    const attached = new Set();
    const portalAttached = new Set();
    const leave = leaveWatch(attached);
    const extra = { secrets, signin, consents: !!settings.consents || accountTerms };
    const valueFor = async (field, r, def, joined) => {
      if (def && def.file) return documentValue(r.type, payload, docCache, joined);
      return JTF.fields.resolve(r.type, profile, JTF.decide.contextOf(field.desc, r, context, extra));
    };

    // Per-element oscillation cap, placed values for mirrorOf parity, and skipped primary password tracking.
    const attempts = new WeakMap();
    const placedValues = new WeakMap();
    const primarySkipped = new WeakSet();
    const countedConsents = new WeakSet();
    const written = [];
    const waiting = [];
    const unheard = []; // the lists that showed nothing at all: { el, label }
    const enqueueWaiting = (field, r, label, opts = {}) => {
      if (field.kind !== 'select' && !LIST_KINDS.has(field.kind)) return;
      const wasFailed = typeof opts === 'boolean' ? opts : opts.wasFailed !== false;
      const awaitingCascade = typeof opts === 'object' && !!opts.awaitingCascade;
      const optSnapshot = typeof opts === 'object' && opts.options != null ? opts.options : optionsKey(field);
      const existing = waiting.find((w) => w.el === field.el);
      if (existing) {
        if (wasFailed) existing.wasFailed = true;
        if (awaitingCascade) existing.awaitingCascade = true;
        if (r && r.type && (!existing.r || !existing.r.type)) existing.r = r;
        if (label && !existing.label) existing.label = label;
        return;
      }
      waiting.push({
        el: field.el,
        field,
        r,
        label,
        options: optSnapshot,
        probes: 0,
        wasFailed,
        awaitingCascade,
      });
    };

    try {
      const order = fields.map((f, i) => i).sort((a, b) => (fields[b].kind === 'file') - (fields[a].kind === 'file'));
      let uploaded = false;
      let settled = false;
      let anyCascadeChanged = false;
      let rereadTotal = 0;

      // Portal-required upload tiles (Avature's "From Device", SuccessFactors' :_attachIcon) must run BEFORE their
      // hidden native <input type="file"> boxes; all other tiles run AFTER native file inputs so platforms with a
      // native file input (JazzHR, Breezy) never click decoy "Attach Resume" / "Indeed" buttons.
      const isPortalTile = (tile) =>
        !!(
          tile &&
          tile.el &&
          (tile.el.matches('[data-registermethod="file"], .uploadResumeTriggerFile') ||
            /:_attachIcon$/.test(tile.el.id || ''))
        );
      const tiles = JTF.fill.uploadTriggers(document).map((tile) => ({ tile, r: JTF.matcher.classify(tile.desc) }));
      const portalTiles = tiles.filter(({ tile }) => isPortalTile(tile));
      const fallbackTiles = tiles.filter(({ tile }) => !isPortalTile(tile));
      const uploadTypes = new Set(
        [...results, ...tiles.map((t) => t.r)]
          .filter((r) => r && r.type && JTF.fields.DEFS[r.type] && JTF.fields.DEFS[r.type].file)
          .map((r) => r.type),
      );
      const carriedBy = (field, r) =>
        JTF.decide.carriedBy(
          field.desc,
          r,
          profile,
          uploadTypes,
          (t) => !!(payload.docs && payload.docs[JTF.fields.DEFS[t].file]),
        );
      const runUploadTiles = async (list, { portal = false } = {}) => {
        for (const { tile, r } of list) {
          if (leave.gone()) return;
          const def = r && JTF.fields.DEFS[r.type];
          if (!def || !def.file) continue;
          if (r.type === 'file.coverLetter') report.wantsLetter = true;
          if (only && !only.has(r.type)) continue;
          // Skip trigger tiles when a native <input type="file"> already handled this document type.
          if (attached.has(r.type) || report.docs[r.type] === 'filled' || report.docs[r.type] === 'skipped') continue;
          if (hold && hold.has(r.type)) {
            report.held++;
            continue;
          }
          report.detected++;
          if (attachedBefore.has(r.type)) {
            report.skipped++;
            continue;
          }
          const label = JTF.fields.labelOf(r.type);
          const v = await documentValue(r.type, payload, docCache);
          if (!v) {
            report.missing.push(label);
            report.missingTypes.push(r.type);
            continue;
          }
          const started = Date.now();
          beforeUpload();
          const res = await JTF.fill.attachVia(tile, v.document, { history });
          traceStep({ el: tile.el, kind: 'file', desc: tile.desc }, r, v, res, started, 'upload menu');
          report.docs[r.type] = res.status === 'filled' ? 'filled' : report.docs[r.type] || res.status;
          if (res.status === 'filled') {
            report.filled++;
            uploaded = true;
            attached.add(r.type);
            ourFiles.add(v.document.name);
            if (portal) portalAttached.add(r.type);
            noteFilledHighlight(res.target);
            if (!res.confirmed) notes.push(`Check that your ${label.toLowerCase()} finished uploading.`);
          } else {
            report.failed++;
            report.unmatched.push(label);
            notes.push(`Couldn’t put your ${label.toLowerCase()} into its upload box: attach it by hand.`);
          }
        }
      };

      const fillUpload = async (field, types, label) => {
        if (attachedBefore.has('file.resume')) {
          report.skipped++;
          return 'skipped';
        }
        const docs = {};
        for (const t of types) {
          const v = await documentValue(t, payload, docCache);
          if (v) docs[t] = v.document;
        }
        if (!docs['file.resume']) {
          report.missing.push(label);
          report.missingTypes.push('file.resume');
          return null;
        }
        const have = types.filter((t) => docs[t]);
        const renew = have.filter((t) => settings.overwrite || askedAnew(t));
        const el = field.el;
        const kept = (el.files && el.files.length) || 0;
        const text = listing(el);
        let put = have;
        let keep = false;
        if (kept || text) {
          if (kept) {
            put = renew.includes('file.resume') ? have : renew;
            keep = !renew.includes('file.resume');
          } else
            put = renew.filter(
              (t) =>
                askedAnew(t) ||
                !(JTF.fill.showsFile(uploadBox(el), docs[t].name) || underWay(field, t) === docs[t].name),
            );
          if (!put.length) {
            for (const t of have) report.docs[t] = report.docs[t] || 'skipped';
            report.skipped++;
            return 'skipped';
          }
        }
        const before = state.attached.get(el) || {};
        const v = {
          text: put.map((t) => docs[t].name).join(', '),
          kind: 'file',
          documents: put.map((t) => docs[t]),
          keep: keep ? { except: put.map((t) => before[t]).filter(Boolean) } : null,
        };
        const started = Date.now();
        beforeUpload();
        const res = await JTF.fill.apply(field, v, {
          overwrite: true,
          comboboxes: settings.comboboxes !== false,
          history,
        });
        traceStep(field, { type: types.join('+') }, v, res, started, 'fill');
        for (const t of put) report.docs[t] = res.status === 'filled' ? 'filled' : report.docs[t] || res.status;
        if (res.status === 'filled') {
          state.attached.set(el, Object.assign({}, before, ...put.map((t) => ({ [t]: docs[t].name }))));
          put.forEach(
            (t) => attached.add(t) && ourFiles.add(docs[t].name) && sentInto.push({ el, type: t, name: docs[t].name }),
          );
          report.filled++;
          uploaded = true;
          noteFilledHighlight(res.target || el);
        } else {
          report.failed++;
          report.unmatched.push(label);
        }
        return res.status;
      };

      /** Cache options read from a closed list and sync any queued waiting entry so our cache isn't mistaken for DOM change. */
      const noteOptions = (el, texts, multi) => {
        rememberOptions(el, texts, multi);
        const list = (texts || []).filter(Boolean);
        if (list.length) {
          const w = waiting.find((item) => item.el === el);
          if (w) w.options = list.join('|');
        }
      };

      /**
       * Note what the rules' turn left a field as (decide.outcome): every way out of fillOne passes here, so no field
       * is left without one. A list's options read on the way are kept with it.
       */
      // The fields this fill's rules filled, for what each holds once the page has settled (state.leftBy).
      const filledNow = [];
      // What the page drew while it was waited for after an upload, with no scan of it since (a second box for a link):
      // the next round's to look at.
      let unseen = false;
      const pageSettled = async (how) => {
        unseen = (await watcher.settle(2500, 400, how)) || unseen;
      };
      let noted = false;
      /** Before a document goes in: what the boxes hold, your own answers too, is kept from the page's reading of it. */
      const beforeUpload = () => {
        did.uploaded = true;
        if (noted) return;
        noted = true;
        keepHeld(currentScan);
      };
      const mark = (field, r, d, res, label) => {
        const was = JTF.decide.outcome(r, d, res);
        if (was === 'filled') filledNow.push(field);
        const held = was === 'unknown' && JTF.fill.hasValue(field);
        state.outcomes.set(field.el, {
          state: held ? 'kept' : was,
          type: (r && r.type) || null,
          label: label || '',
          ...(d && d.why ? { why: d.why } : {}),
        });
        if (res && res.options) noteOptions(field.el, res.options, res.multi);
      };

      const resolveSameAsShipping = (r) => {
        const b = profile && profile.billing;
        const separate = !!(b && b.sameAsShipping === false && (b.line1 || b.postalCode || b.city));
        const yes = r.inverted ? separate : !separate;
        return JTF.fields.val(yes ? 'Yes' : 'No');
      };

      /** Fill one field from the profile; `count` adds what it asks about to the report's lists. */
      const fillOne = async (field, r, { count = true, retry = false, forceCorrect = false } = {}) => {
        if (leave.gone()) return null;
        if (!r || !r.type) {
          if (count) report.unknown++;
          mark(field, r);
          state.outcomes.get(field.el).counted = count;
          return null;
        }
        if (r.type === 'file.coverLetter' || r.type === 'coverLetter') report.wantsLetter = true;
        const carried = carriedBy(field, r);
        if (only && !carried.some((t) => only.has(t))) return null;
        if (hold && carried.some((t) => hold.has(t))) {
          report.held++;
          mark(field, r, { action: 'leave' });
          return null;
        }
        report.detected++;
        const def = JTF.fields.DEFS[r.type];
        const label = r.type === 'billing.sameAsShipping' && !def ? 'Billing same as shipping' : labelFor(field, r);
        // Quick apply finishes asynchronously. The replacement permission covers the stock document,
        // never a letter the applicant has edited or a file they have selected while it was writing.
        if (
          carried.some((t) => /^(?:file\.(?:resume|coverLetter)|coverLetter)$/.test(t) && askedAnew(t)) &&
          (lastEdit.has(field.el) ||
            state.userEdits.has(field.el) ||
            typedByYou(field.el) ||
            (r.type === 'coverLetter' && JTF.fill.hasValue(field) && !putInByUs(field)))
        ) {
          report.skipped++;
          mark(field, r, null, { status: 'skipped', reason: 'edited since the fill' }, label);
          return 'skipped';
        }
        if (carried.length > 1) {
          const status = await fillUpload(field, carried, label);
          mark(field, r, { action: 'upload' }, status ? { status, reason: 'has value' } : null, label);
          return status;
        }
        if (field.kind === 'file' && attachedBefore.has(r.type)) {
          report.skipped++;
          mark(field, r, null, { status: 'skipped', reason: 'has value' }, label);
          return 'skipped';
        }
        const question = U.normalize(JTF.matcher.questionText(field.desc));
        if (r.type === 'human' && JTF.flow.captcha(document)) {
          mark(field, r, { action: 'leave' }, null, label);
          return null;
        }
        // The page may be reading the CV just put in: the first box to be written after it waits for that.
        if (uploaded && !settled && field.kind !== 'file' && (settings.overwrite || !JTF.fill.hasValue(field))) {
          await pageSettled({ force: true });
          settled = true;
          if (leave.gone()) return null;
        }

        // Cross-field mirrorOf parity (email.confirm, account.passwordConfirm, phone.confirm).
        const primaryField = r.mirrorField || (r.mirrorOf != null ? currentScan.fields[r.mirrorOf] : null);
        if (primaryField && r.type === 'account.passwordConfirm') {
          const primOutcome = state.outcomes.get(primaryField.el);
          if (
            primarySkipped.has(primaryField.el) ||
            ((!primOutcome || !/^(filled|kept)$/.test(primOutcome.state)) && !JTF.fill.hasValue(primaryField))
          ) {
            mark(field, r, { action: 'skip' }, null, label);
            return 'skipped';
          }
        }

        const followed = r.followsField ? JTF.fill.currentValue(r.followsField) : null;
        const d =
          r.type === 'billing.sameAsShipping' && !def
            ? { action: 'fill', value: resolveSameAsShipping(r) }
            : JTF.decide.field(field.desc, r, profile, context, { ctx: extra, followed });
        if (d.action === 'consent') {
          if (!JTF.fill.hasValue(field) && !countedConsents.has(field.el)) {
            countedConsents.add(field.el);
            // (As many boxes as would be ticked: two agreements can be one group, as William Grant's are.)
            const would = JTF.decide.field(field.desc, r, profile, context, { ctx: { ...extra, consents: true } });
            const picks =
              (field.kind === 'checkboxes' && would.value && JTF.decide.picks(field.desc, would.value)) || [];
            report.consents += picks.length || 1;
          }
          mark(field, r, d, null, label);
          return null;
        }
        if (!d.unresolved && (d.action === 'skip' || d.action === 'leave')) {
          if (r.type === 'account.password') primarySkipped.add(field.el);
          mark(field, r, d, null, label);
          return null;
        }
        // Agentis Capital's "…cover letter and resume in a single combined document": the two as one file.
        const joined = !!(def && def.file) && JTF.decide.lacksLetter(field.desc, r, uploadTypes);
        if (joined) report.wantsLetter = true;
        let v = d.action === 'upload' ? await valueFor(field, r, def, joined) : d.value;
        // Mirror the exact value placed in (or already present in) the primary field.
        if (primaryField) {
          const mirrored = placedValues.get(primaryField.el) || JTF.fill.currentValue(primaryField);
          if (!U.isBlank(mirrored)) {
            const sensitive = r.type === 'account.passwordConfirm';
            v = JTF.fields.val(mirrored, sensitive ? { sensitive: true } : {});
          }
        }
        // Card billing postal code inside payment frames/sections overrides shipping postal code when set.
        if (
          secrets &&
          secrets.card &&
          secrets.card.billingPostalCode &&
          (r.type === 'cc.postalCode' || (r.type === 'address.postalCode' && needs.card && !isTop()))
        ) {
          v = JTF.fields.val(secrets.card.billingPostalCode);
        }
        if (v && r.segment) {
          v = segmentValue(v, r.segment);
          if (!v || !v.text) {
            mark(field, r, { action: 'skip' }, null, label);
            return null;
          }
        }
        if (v && /^links\./.test(r.type)) {
          v = linkOnce(field, v, question);
          if (!v) {
            mark(field, r, { action: 'skip' }, null, label);
            return null;
          }
        }
        if (!v) {
          if (r.type === 'account.password') primarySkipped.add(field.el);
          // Jump Trading's "If you said yes above, please tell us about your offers", of a profile that says "No": nothing
          // to add to it.
          if (count && d.action !== 'leave' && !(def && def.path && !U.isBlank(U.getPath(profile, def.path)))) {
            report.missing.push(label);
            report.missingTypes.push(r.type);
          }
          traceStep(field, r, null, { status: 'nothing to put' }, 0, 'fill');
          mark(field, r, d, null, label);
          return null;
        }
        if (
          field.kind === 'file' &&
          v.document &&
          !askedAnew(r.type) &&
          (JTF.fill.showsFile(uploadBox(field.el), v.document.name) || underWay(field, r.type) === v.document.name)
        ) {
          report.docs[r.type] = report.docs[r.type] || 'skipped';
          report.skipped++;
          mark(field, r, d, { status: 'skipped', reason: 'has value' }, label);
          return 'skipped';
        }

        // A box that adds to its list, still listing the document this one takes the place of: a second beside it
        // would send both. It is yours to swap.
        if (field.kind === 'file' && v.document && field.el.multiple && lists(field.el, stepsAside(payload, r.type))) {
          report.docs[r.type] = report.docs[r.type] || 'failed';
          report.failed++;
          report.unmatched.push(label);
          mark(field, r, d, { status: 'nomatch', reason: 'the file before is still there' }, label, v.text);
          return 'nomatch';
        }

        // Per-element oscillation cap (max 2 attempts unless options changed or value text differs).
        const curOptKey = optionsKey(field);
        const prevTry = attempts.get(field.el);
        if (
          prevTry &&
          prevTry.count >= MAX_ATTEMPTS &&
          prevTry.optionsKey === curOptKey &&
          prevTry.triedText === v.text
        ) {
          return 'skipped';
        }
        attempts.set(field.el, {
          count: prevTry && prevTry.optionsKey === curOptKey ? prevTry.count + 1 : 1,
          optionsKey: curOptKey,
          triedText: v.text,
        });

        const started = Date.now();
        const same = lookedFor(field, v);
        const overwrite = !!(
          (settings.overwrite && !state.yours.has(field.el)) ||
          payload.force ||
          (replace && replace.has(r.type)) ||
          (untouched && guessedPlace(field, r, profile)) ||
          setBeside(field, v) ||
          (field.kind === 'file' && givesWay(field.el, r.type, payload, joined && v.text))
        );
        let res;
        if (same) {
          res = { status: 'nomatch', reason: 'as before' };
        } else if (r.type === 'billing.sameAsShipping' && field.kind === 'checkbox') {
          res = setCheckboxState(field, v.canonical === 'yes', history, overwrite);
        } else {
          if (field.kind === 'file') beforeUpload();
          res = await JTF.fill.apply(field, v, {
            overwrite,
            correct:
              forceCorrect ||
              CORRECTED.has(r.type) ||
              placeMoved(field, r, context.jobLocation) ||
              presetCountry(field, r, currentScan),
            comboboxes: settings.comboboxes !== false,
            history,
          });
        }
        traceStep(field, r, v, res, same ? 0 : started, 'fill');
        // A list that showed nothing at all gets a second try before the fill ends (unheard), and only then is it known.
        if (!res.silent || retry) noteLook(field, v, res);
        mark(field, r, d, res, label);
        if ((def && def.file) || r.type === 'coverLetter')
          report.docs[r.type] = res.status === 'filled' ? 'filled' : report.docs[r.type] || res.status;
        if (res.status === 'filled') {
          report.filled++;
          // (William Grant's “I have read and agree to the Terms and Conditions” and “…the Privacy Policy”: one group.)
          if (def && def.consent) report.ticked += boxesLit(res, field).length;
          if (field.kind === 'file') {
            uploaded = true;
            attached.add(r.type);
            noteSent(field, r.type, v);
            if (joined && v.document.joined) report.docs['file.coverLetter'] = 'filled';
            else if (joined) {
              notes.push('An upload here asks for your CV and cover letter in one file: only your CV is in it.');
              cvsAlone.add(v.document.name);
            }
            if (v.document) ourFiles.add(v.document.name);
          } else {
            const placed = JTF.fill.currentValue(field) || v.text;
            placedValues.set(field.el, placed);
            if (!isSensitiveControl(field.el)) state.filledValues.set(field.el, placed);
            state.placeOf.set(field.el, context.jobLocation || '');
            state.userEdits.delete(field.el);
            if (v.shortened) notes.push('Your cover letter was longer than its box takes: a paragraph was left out.');
            keepIn([keepsake(field, v, r)]);
          }
          if (res.check) written.push({ field, v, check: res.check, label, key: keyOf(r, question) });
          boxesLit(res, field).forEach(noteFilledHighlight);
        } else if (res.status === 'skipped') {
          report.skipped++;
          if (field.kind !== 'file' && res.reason === 'has value') {
            const cur = JTF.fill.currentValue(field);
            if (cur) placedValues.set(field.el, cur);
          } else if (r.type === 'account.password') {
            primarySkipped.add(field.el);
          }
        } else {
          if (r.type === 'account.password') primarySkipped.add(field.el);
          report.failed++;
          report.unmatched.push(label);
          if (res.status === 'nomatch' && !retry) {
            const seenOpts = res.options && res.options.length ? res.options.join('|') : optionsKey(field);
            if (res.silent) unheard.push({ el: field.el, label });
            enqueueWaiting(field, r, label, { wasFailed: true, options: seenOpts });
          }
        }
        return res.status;
      };

      const dropFrom = (list, item) => {
        const idx = list.indexOf(item);
        if (idx >= 0) list.splice(idx, 1);
      };

      // A list the rules couldn't settle by its words, and that hasn't had its second look yet.
      const unsettled = (field) => {
        const o = state.outcomes.get(field.el);
        return !!o && !o.again && JTF.decide.OUTCOMES[o.state].reread && !JTF.fill.hasValue(field);
      };
      const isExtraEntry = (r) => {
        if (!r || !r.type) return false;
        const idx = r.index || 0;
        if (!idx) return false;
        if (r.type.startsWith('edu.')) return idx >= (profile.education || []).length;
        if (r.type.startsWith('exp.')) return idx >= (profile.experience || []).length;
        if (r.type.startsWith('lang.')) return idx >= JTF.fields.languageEntries(profile).length;
        return false;
      };
      const dropWaiting = (el) => {
        const wi = waiting.findIndex((w) => w.el === el);
        if (wi >= 0) waiting.splice(wi, 1);
      };
      /**
       * The second look at a closed list the rules left empty, straight after the first: opened once and read, the
       * question is asked again with its options, and answered while it is still open when they settle it. True once
       * that filled it.
       */
      const lookAgain = async (field) => {
        if (only || settings.comboboxes === false || leave.gone() || !LIST_KINDS.has(field.kind)) return false;
        const i = currentScan.fields.indexOf(field);
        // Its options were there to be read already: nothing new to learn from opening it.
        if (i < 0 || field.desc.options || !unsettled(field)) return false;
        if (isExtraEntry(currentScan.results[i]) || isChromeControl(field.el)) return false;
        const was = state.outcomes.get(field.el);
        const plain = field.desc;
        // The first look has read them on the way, when it opened the list for an answer it hasn't got.
        let options = state.options.get(field.el);
        let menu = null;
        try {
          if (!options) {
            if (state.peeked.has(field.el) || rereadTotal >= MAX_REREAD) return false;
            rereadTotal++;
            peekAt(field.el);
            menu = await JTF.fill.openAndRead(field).catch(() => null);
            if (!menu || !menu.open) return false;
            options = menu.options.map((o) => ({
              text: o.text || '',
              value: o.value != null ? o.value : o.text || '',
            }));
            const texts = options.map((o) => o.text);
            noteOptions(field.el, texts, menu.multi);
            if (!options.length) {
              enqueueWaiting(field, null, labelFor(field, null), false);
              return false;
            }
          }
          was.again = true;
          field.desc = Object.assign({}, plain, {
            options,
            multiple: plain.multiple || state.several.has(field.el),
          });
          const planned = planFields(currentScan.fields, profile).results;
          const r = planned[i];
          if (!r || !r.type || (was.state === 'nomatch' && was.type === r.type)) return false;
          currentScan.results[i] = r;
          // The box that hangs on it (FT Partners' "If you answered 'Other' to the previous question…"), known by these.
          planned.forEach((x, j) => x?.follows === i && !currentScan.results[j]?.type && (currentScan.results[j] = x));
          if (was.state === 'unknown' && was.counted) report.unknown = Math.max(0, report.unknown - 1);
          if (isExtraEntry(r)) {
            mark(field, r, { action: 'leave', unresolved: true }, null, labelFor(field, r));
            state.outcomes.get(field.el).again = true;
            return false;
          }
          const before = { detected: report.detected, failed: report.failed, unmatched: report.unmatched.length };
          const status = await fillOne(field, r, { count: false });
          state.outcomes.get(field.el).again = true;
          if (was.state !== 'unknown') report.detected = before.detected;
          if (status !== 'filled') {
            if (was.state === 'nomatch') {
              report.failed = before.failed;
              report.unmatched.length = before.unmatched;
            }
            return false;
          }
          dropWaiting(field.el);
          if (was.state === 'nomatch') {
            report.failed = Math.max(0, before.failed - 1);
            dropFrom(report.unmatched, was.label);
          } else if (was.state === 'missing') {
            dropFrom(report.missing, was.label);
            if (was.type !== r.type) dropFrom(report.missingTypes, was.type);
          }
          return true;
        } finally {
          if (!state.options.has(field.el)) field.desc = plain;
          if (menu) await menu.close().catch(() => {});
        }
      };

      // Snapshot native <select> option lists before Pass 0 so slow XHR cascades (e.g. OpenCart shipping_zone_id
      // replacing UK counties with US states 300-600ms after Country changes) are detected even when the select
      // started with many options or a default value.
      const prePass0Options = new WeakMap();
      for (const f of fields) if (f.kind === 'select') prePass0Options.set(f.el, optionsKey(f));

      // Pass 0 — Priority Cascade Triggers (billing.sameAsShipping, address.country, billing.country).
      let todo = order.map((i) => [fields[i], results[i]]);
      const pass0 = todo.filter(([, r]) => r && PASS0_TYPES.has(r.type));
      const done = new Set(pass0.map(([field]) => field.el));
      const seen = new Set(fields.map((f) => f.el));
      let moved = false;
      // The states of the country the page came with, or the empty list of one that came with none: [list, its options].
      const country = pass0.find(([, r]) => r.type === 'address.country');
      const came = !!country && !!(country[0].el.value || JTF.fill.hasValue(country[0]));
      const oldStates = country
        ? fields
            .filter((f, i) => f.kind === 'select' && results[i]?.type === 'address.state' && f.el.length > 5 === came)
            .map((f) => [f.el, offers(f.el)])
        : [];
      const loaders = shownLoaders().length;
      const pass0Changed = [];
      for (const [field, r] of pass0) {
        if ((await fillOne(field, r)) === 'filled') {
          moved = true;
          anyCascadeChanged = true;
          pass0Changed.push([field, r]);
        }
      }
      if (moved) {
        // Wait for country/billing cascade DOM updates (and XHR option lists).
        await watcher.settle(1200, 120, { initialWait: 500 });
        // Some pages ask for the new country's fields a while later, and lose what went in meanwhile (RBC's Phenom form:
        // its lists then came and went with every box typed in). While the old country's states stand, or a list with none
        // does, they are to come, and while a loader the choice brought up is over the page (Molson Coors'); once they
        // have, the page may ask again and put its own copy back (RBC's does, for two seconds).
        // (By how many: a form's progress bar drawn anew is no loader more.)
        const asking = () => shownLoaders().length > loaders;
        const pause = () => new Promise((resolve) => setTimeout(resolve, 100));
        const mine = U.normalize(profile.address?.state);
        const stands = ([el, was]) => el.isConnected && offers(el) === was;
        const late = oldStates.filter((o) => stands(o) && !(mine && U.normalize(o[1]).includes(mine)));
        for (let waited = 0; late.some(stands) && !asking() && waited < (came ? 4000 : 1500); waited += 100)
          await pause();
        const asked = asking();
        if (asked || (late.length && !late.some(stands))) await stillness(1200, 10000, asking);
        let again = scan(profile);
        // Workday hides the whole form for a moment while it draws the new country's address fields: read once back.
        for (let waited = 0; again.fields.length < fields.length / 2 && waited < 8000; waited += 300) {
          await new Promise((resolve) => setTimeout(resolve, 300));
          again = scan(profile);
        }
        if (again.fields.length < fields.length / 2) await watcher.settle(1500, 300, { force: true });
        for (const [cf, cr] of pass0Changed) {
          const inv = invalidateDependents(cf, cr, again.fields, again.results, attempts, done);
          // Any country-dependent <select> (e.g. OpenCart Region/State) whose option list hasn't updated yet from
          // before Pass 0 may still have an XHR in flight: watch it in `waiting` until its options change.
          if (cr && (cr.type === 'address.country' || cr.type === 'billing.country')) {
            for (const depField of inv) {
              if (depField.kind !== 'select') continue;
              const pre = prePass0Options.get(depField.el);
              const cur = optionsKey(depField);
              if (pre != null && cur === pre) {
                const idx = again.fields.indexOf(depField);
                const depR = idx >= 0 ? again.results[idx] : null;
                enqueueWaiting(depField, depR, labelFor(depField, depR), {
                  wasFailed: false,
                  awaitingCascade: true,
                  options: pre,
                });
              }
            }
          }
        }
        currentScan = again;
        watcher.watchFields(again.fields);
        again.fields.forEach((f) => seen.add(f.el));
        todo = again.fields
          .map((field, i) => [field, again.results[i]])
          .sort(([a], [b]) => (b.kind === 'file') - (a.kind === 'file'));
      }

      // Portal-required upload tiles (Avature, SuccessFactors) run first so their hidden file inputs become active;
      // native <input type="file"> fields run next, and generic fallback tiles run last to skip JazzHR/Breezy decoys.
      await runUploadTiles(portalTiles, { portal: true });
      if (leave.gone()) return Object.assign(report, { reloading: leave.gone(), undoable: false });
      const nativeFiles = todo.filter(([field]) => field.kind === 'file' && !done.has(field.el));
      for (const [field, r] of nativeFiles) {
        done.add(field.el);
        const isPortalFile =
          portalTiles.length > 0 && (field.el.id === 'resumeFile' || /:_file$/.test(field.el.id || ''));
        if ((r && r.type && portalAttached.has(r.type)) || isPortalFile) {
          if (r && r.type && portalAttached.has(r.type))
            mark(field, r, { action: 'upload' }, { status: 'filled' }, labelFor(field, r));
          continue;
        }
        await fillOne(field, r);
      }
      if (leave.gone()) return Object.assign(report, { reloading: leave.gone(), undoable: false });
      await runUploadTiles(fallbackTiles);
      if (leave.gone()) return Object.assign(report, { reloading: leave.gone(), undoable: false });

      // Convergence Round 0 — main fill pass on currentScan.
      let roundTriggers = [];
      let roundChoices = 0;
      /** The rules' turn at one field, second look and all: true once it's filled. What it moved is the next round's. */
      const takeTurn = async (field, r, opts) => {
        const beforeDirty = watcher.isDirty();
        if ((await fillOne(field, r, opts)) !== 'filled') {
          if (!(await lookAgain(field))) return false;
          r = currentScan.results[currentScan.fields.indexOf(field)];
        }
        const isChoice = /^(select|radio|checkbox|combo|combobox)$/.test(field.kind);
        if (isChoice) roundChoices++;
        const isCascade = r && CASCADE_TYPES.has(r.type);
        const causedMutation = !beforeDirty && watcher.isDirty();
        if (isCascade || (causedMutation && isChoice && (!r || !/^(eeo|compliance)\./.test(r.type)))) {
          anyCascadeChanged = true;
          roundTriggers.push([field, r]);
        }
        return true;
      };
      for (const [field, r] of todo) {
        if (done.has(field.el)) {
          // The country's turn came first (Pass 0): a list that hadn't got yours is read in its place.
          if (await lookAgain(field)) roundChoices++;
          continue;
        }
        done.add(field.el);
        await takeTurn(field, (!r?.type && currentScan.results[currentScan.fields.indexOf(field)]) || r);
      }
      if (leave.gone()) return Object.assign(report, { reloading: leave.gone(), undoable: false });

      // A CV parse can empty or draw again boxes that were full, now or in a fill before this one (Quick apply's first):
      // those are put back, and watched for a while after (keeper).
      const add = uploaded && entries && entries.at;
      if (add) await JTF.flow.clearOf(add, entries.covered, UPLOADS_FOR);
      if (uploaded) await pageSettled();
      const restored = await keeper.restore();
      if (restored) {
        report.restored = restored;
        currentScan = scan(profile);
        watcher.watchFields(currentScan.fields);
      }
      // A dialog that asks for your CV before anything else (Paylocity's) stood over the sections' "Add", or the page has
      // put what it read in your CV in place of the rows that were added ("Fill out application with my resume"): your
      // entries get the room they still need, and the rounds below fill them.
      if (add && !leave.gone()) {
        const { detected, filled, notes: said } = { ...entryTally, notes: [...entryTally.notes] };
        const more = await roomForEntries();
        report.detected += entryTally.detected - detected;
        report.filled += entryTally.filled - filled;
        const now = [...entryTally.notes, ...lacking()];
        report.notes = [...report.notes.filter((n) => !said.includes(n) && !now.includes(n)), ...now];
        unseen = unseen || more;
      }

      /** What this fill has read of a list, forgotten: it is to be looked at as if for the first time. */
      const forgetList = (el) => {
        state.options.delete(el);
        state.readAs.delete(el);
        state.peeked.delete(el);
        changedList(el);
        attempts.delete(el);
      };

      // Convergence Rounds 1 .. MAX_ROUNDS - 1 (budget-guarded at 4500ms for follow-up rounds only, 0ms fast exit
      // when clean). Only wait on `waiting` entries that can plausibly change (<select>s awaiting XHR/cascade
      // options, or comboboxes when a cascade trigger fired): never re-open unchanged `nomatch` comboboxes.
      let convergenceStart = Date.now();
      for (let round = 1; round < MAX_ROUNDS && Date.now() - convergenceStart < CONVERGENCE_BUDGET_MS; round++) {
        const waitingSelects = waiting.some((w) => w.field && w.field.kind === 'select');
        const awaitingCascade = waiting.some((w) => w.awaitingCascade);
        const needsWait = unseen || watcher.isDirty() || waitingSelects || roundTriggers.length > 0 || roundChoices > 0;
        if (!needsWait) break;
        const initialWait = awaitingCascade
          ? 600
          : waitingSelects || roundTriggers.length > 0
            ? 450
            : roundChoices > 0
              ? 220
              : 0;
        const minWait = round === 1 && roundChoices > 0 ? 220 : 0;
        const mutated = (await watcher.settle(900, 80, { initialWait, minWait })) || unseen;
        unseen = false;
        roundChoices = 0;
        if (!mutated && !waitingSelects && !roundTriggers.length) break;
        const next = scan(profile);
        watcher.watchFields(next.fields);
        const invalidatedThisRound = new Set();
        for (const [tf, tr] of roundTriggers) {
          for (const dep of invalidateDependents(tf, tr, next.fields, next.results, attempts, done))
            invalidatedThisRound.add(dep.el);
        }
        roundTriggers = [];
        currentScan = next;

        const waitingEls = new Set(waiting.map((w) => w.el));
        const fresh = next.fields
          .map((field, i) => [field, next.results[i]])
          .filter(
            ([field, r]) =>
              !waitingEls.has(field.el) &&
              (!seen.has(field.el) || !done.has(field.el)) &&
              field.kind !== 'file' &&
              (!JTF.fill.hasValue(field) || /^(edu|exp)\.country$/.test((r && r.type) || '')),
          );
        next.fields.forEach((f) => seen.add(f.el));

        let added = 0;
        for (const [field, r] of fresh) {
          if (JTF.fill.hasValue(field) && !presetCountry(field, r, next)) continue;
          done.add(field.el);
          if (await takeTurn(field, r, { count: false })) added++;
        }

        // Retry waiting lists: <select>s whose options changed (or awaiting an XHR cascade), and combo/combobox
        // elements ONLY when a parent cascade trigger invalidated them or their inline options genuinely changed.
        for (const w of waiting.splice(0)) {
          const idx = next.fields.findIndex((f) => f.el === w.el);
          if (idx < 0) continue;
          const field = next.fields[idx];
          const freshR = (next.results[idx] && next.results[idx].type ? next.results[idx] : null) || w.r;
          const curOpts = optionsKey(field);
          if (field.kind === 'select') {
            if (curOpts === w.options) {
              if (JTF.fill.hasValue(field) && !w.awaitingCascade) {
                if (w.wasFailed) {
                  report.failed = Math.max(0, report.failed - 1);
                  dropFrom(report.unmatched, w.label);
                }
                continue;
              }
              if (w.probes < 2 && (w.awaitingCascade || roundTriggers.length || watcher.isDirty())) {
                w.probes++;
                waiting.push(w);
              }
              continue;
            }
            if (JTF.fill.hasValue(field) && !w.awaitingCascade) {
              if (w.wasFailed) {
                report.failed = Math.max(0, report.failed - 1);
                dropFrom(report.unmatched, w.label);
              }
              continue;
            }
            const before = { detected: report.detected, failed: report.failed, unmatched: report.unmatched.length };
            const status = await fillOne(field, freshR, {
              count: false,
              retry: true,
              forceCorrect: w.awaitingCascade,
            });
            Object.assign(report, { detected: before.detected, failed: before.failed });
            report.unmatched.length = before.unmatched;
            if (status === 'filled') {
              if (w.wasFailed) {
                report.failed = Math.max(0, report.failed - 1);
                dropFrom(report.unmatched, w.label);
              }
              added++;
              if (freshR && CASCADE_TYPES.has(freshR.type)) {
                anyCascadeChanged = true;
                roundTriggers.push([field, freshR]);
              }
            }
          } else if (LIST_KINDS.has(field.kind)) {
            if (JTF.fill.hasValue(field)) {
              if (w.wasFailed) {
                report.failed = Math.max(0, report.failed - 1);
                dropFrom(report.unmatched, w.label);
              }
              continue;
            }
            // Gate combobox retries strictly on a parent cascade trigger invalidation OR a genuine live DOM options
            // change (ignoring options attached by scan() from our own state.options cache).
            const liveOpts = field.desc.options === state.options.get(field.el) ? '' : curOpts;
            const optionsChanged = !!liveOpts && liveOpts !== w.options;
            if (!invalidatedThisRound.has(field.el) && !optionsChanged) {
              if (w.probes < 2 && roundTriggers.length) {
                w.probes++;
                waiting.push(w);
              }
              continue;
            }
            if (w.probes >= 2) continue;
            w.probes++;
            w.options = curOpts;
            forgetList(field.el);
            const before = { detected: report.detected, failed: report.failed, unmatched: report.unmatched.length };
            const status = freshR && freshR.type ? await fillOne(field, freshR, { count: false, retry: true }) : null;
            Object.assign(report, { detected: before.detected, failed: before.failed });
            report.unmatched.length = before.unmatched;
            if (status === 'filled') {
              if (w.wasFailed) {
                report.failed = Math.max(0, report.failed - 1);
                dropFrom(report.unmatched, w.label);
              }
              added++;
              if (freshR && CASCADE_TYPES.has(freshR.type)) {
                anyCascadeChanged = true;
                roundTriggers.push([field, freshR]);
              }
            } else if (w.probes < 2 && roundTriggers.length) {
              waiting.push(w);
            }
          }
        }

        // Writing entries that got their room late took its own time: what their answers bring up has the whole wait still
        // (Paylocity draws a job's city box anew for its country).
        if (round === 1 && add) convergenceStart = Date.now();
        report.revealed = (report.revealed || 0) + added;
        if (
          !added &&
          !watcher.isDirty() &&
          !roundTriggers.length &&
          !waiting.some((w) => w.awaitingCascade || (w.field && w.field.kind === 'select'))
        )
          break;
      }

      // A list that showed nothing at all, opened and searched, may only have been slow, or its server down for a moment
      // (Greenhouse's schools and degrees, for Readystate): each is asked once more, now that the rest is in.
      for (const { el, label } of only || leave.gone() ? [] : unheard.splice(0)) {
        const i = currentScan.fields.findIndex((f) => f.el === el);
        const r = currentScan.results[i];
        if (!r || !r.type || JTF.fill.hasValue(currentScan.fields[i]) || state.userEdits.has(el)) continue;
        forgetList(el);
        const before = { detected: report.detected, failed: report.failed };
        const unmatched = report.unmatched.length;
        const status = await fillOne(currentScan.fields[i], r, { count: false, retry: true });
        Object.assign(report, before);
        report.unmatched.length = unmatched;
        if (status !== 'filled') continue;
        report.failed = Math.max(0, report.failed - 1);
        dropFrom(report.unmatched, label);
        dropWaiting(el);
      }

      // Last, once every list has had its turn: the starred boxes about a case that isn't yours.
      for (const [i, field] of only || leave.gone() ? [] : currentScan.fields.entries()) {
        const na = field.el.isConnected && !JTF.fill.hasValue(field) && !state.userEdits.has(field.el);
        const v = na ? spareAt(i, currentScan, profile, context) : null;
        if (!v) continue;
        const r = currentScan.results[i]?.type ? currentScan.results[i] : { type: 'na' };
        const was = state.outcomes.get(field.el);
        const res = await JTF.fill.apply(field, v, { history });
        traceStep(field, r, v, res, 0, 'not yours');
        if (res.status !== 'filled') continue;
        if (was?.counted && was.state === 'unknown') report.unknown = Math.max(0, report.unknown - 1);
        mark(field, r, { action: 'fill', value: v }, res, labelFor(field, r));
        report.filled++;
        keepIn([keepsake(field, v, r)]);
        boxesLit(res, field).forEach(noteFilledHighlight);
      }

      const checked = await recheck(written, { profile, settings, history, watcher });
      // What each field the rules filled holds now, read back once the page has had its say (see putInByUs).
      for (const f of filledNow) if (f.el.isConnected) state.leftBy.set(f.el, JTF.fill.currentValue(f));
      report.check = checked.check;
      for (const { field, label } of checked.unfit) {
        state.outcomes.set(field.el, { ...state.outcomes.get(field.el), state: 'nomatch' });
        for (const map of [state.filledValues, state.leftBy]) map.delete(field.el);
        keeper.drop(field.el);
        report.filled--;
        report.failed++;
        report.unmatched.push(label);
      }
      // Said to be in only if it still is: a box the page emptied again since doesn't count.
      report.filled -= filledNow.filter((f) => keeper.has(f.el) && !JTF.fill.hasValue(f)).length;
      if (checked.repaired) report.repaired = checked.repaired;
      if (checked.restored) report.restored = (report.restored || 0) + checked.restored;
      if (checked.scanned) currentScan = checked.scanned;

      // If a datepicker closed during fill (e.g. jQuery UI .ui-datepicker) is still mid-fadeout, let it finish.
      await waitFadingPopups();

      // Batch all fill highlights in one pass (tagged data-jtf-hl="1" so observers ignore them).
      applyHighlights(
        hlFilled.filter((el) => !checked.red.has(el)),
        false,
        settings,
      );
      outlineChips(settings);

      report.cascadeChanged = anyCascadeChanged;
      report.hasIframes = document.querySelectorAll('iframe').length > 0;
      report.missing = [...new Set(report.missing)];
      report.missingTypes = [...new Set(report.missingTypes)];
      report.unmatched = [...new Set(report.unmatched)];
      remember(history);
      report.undoable = state.history.length > 0;

      // Only scan again if recheck/DOM mutations invalidated currentScan.
      if (watcher.isDirty()) {
        currentScan = scan(profile);
        watcher.reset();
      }
      // AI eligibility: job applications (including follow-up questionnaires via aiScope), opt-in general/questionnaire
      // forms (settings.aiQuestionnaires), or open questions on any form (settings.aiAnyForm -> context.asking === 'any').
      // Never checkout or account pages.
      const aiEligible =
        context.jobContext ||
        formKind === 'job' ||
        ((formKind === 'questionnaire' || formKind === 'general') &&
          (settings.aiQuestionnaires === true || context.asking === 'any'));
      if (!only && aiEligible)
        report.pending = await pendingQuestions(profile, context, { peek: !!payload.ai, settings }, currentScan);
      if (watcher.isDirty()) {
        currentScan = scan(profile);
        watcher.reset();
      }
      report.emptyRequiredCount = emptyRequired(currentScan).length;
      report.pendingEditsCount = countPendingEdits();
      report.account = JTF.flow.analyze(currentScan, { ignore: payload.accountIgnore, ...hosts });
      return report;
    } finally {
      watcher.disconnect();
    }
  }

  /** Note what the fill did with a field, for a bug report's snapshot (content/snapshot.js). Never the value. */
  function traceStep(field, r, v, res, started, step) {
    if (!JTF.snapshot || !JTF.snapshot.note) return;
    JTF.snapshot.note(field, {
      step,
      type: (r && r.type) || null,
      source: (r && r.source) || null,
      valueKind: (v && v.kind) || null,
      status: (res && res.status) || null,
      reason: (res && res.reason) || null,
      ms: started ? Date.now() - started : null,
    });
  }

  /**
   * Is this the tab's top frame? Asked of the page's window: in Firefox a content script's global is a sandbox of
   * its own, never the same object as `top`.
   */
  function isTop() {
    try {
      return window.self === window.top;
    } catch (err) {
      return false;
    }
  }

  /** A field's options, to tell when they change. */
  const optionsKey = (field) => (field.desc.options || []).map((o) => o.text).join('|');
  /** The same for a <select> as it stands now, whatever was read of it before. */
  const offers = (select) => Array.from(select.options, (o) => o.text).join('|');

  /** Does this page only hold another, its form in a frame of its own (an iCIMS portal's outer page)? */
  const holdsAnother = () =>
    Array.from(document.querySelectorAll('iframe')).some(
      (f) => f.offsetHeight > 200 && f.offsetWidth > 300 && JTF.dom.isVisible(f),
    );

  const LOADER =
    '[aria-busy="true"], [role="progressbar"], [class*="spinner" i], [class*="skeleton" i], [class*="loading" i], [class*="loader" i]';
  /** Every loader, spinner or skeleton the page shows now. */
  const shownLoaders = () => Array.from(document.querySelectorAll(LOADER)).filter((n) => JTF.dom.isVisible(n));

  /** Does the page look like it is still drawing itself: loading, a spinner or skeleton showing, next to no text? */
  function stillDrawing() {
    if (document.readyState !== 'complete') return true;
    const busy = document.querySelector(LOADER);
    if (busy && JTF.dom.isVisible(busy)) return true;
    return !document.body || (document.body.innerText.trim().length < 200 && !holdsAnother());
  }

  /**
   * Scan the page, but one still drawing its form (a single-page application fetching its questions when Fill is
   * pressed) first gets a few seconds to show it, and a moment more to finish once fields appear.
   */
  async function scanWhenDrawn(profile) {
    let found = await scanUnveiled(profile);
    if (found.fields.length || !isTop() || !stillDrawing()) return found;
    for (let waited = 0; waited < 4000 && !found.fields.length && stillDrawing(); waited += 200) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      found = scan(profile);
    }
    if (!found.fields.length) return found;
    await settle(1200, 250);
    return scan(profile);
  }

  /** Once a page still drawing itself shows its form (what a fill waits for too), or is through: it says what job it is. */
  async function drawn() {
    const boxes = () => Array.from(document.querySelectorAll('input, select, textarea')).some(JTF.dom.isVisible);
    let waited = 0;
    for (; waited < 4000 && stillDrawing() && !boxes(); waited += 200)
      await new Promise((resolve) => setTimeout(resolve, 200));
    if (waited) await settle(1200, 250);
    return { waited };
  }

  // How long a form that is drawn but still hidden is waited for: a slow answer from the site, not a form never shown.
  const VEIL_WAIT = 10000;

  /**
   * Is most of the form drawn and still kept out of sight (JTF.dom.veiled)? `found`: a scan, `rest`: what it left alone.
   * An upload's own box is hidden more often than not, so it says nothing either way.
   */
  function underVeil(found, rest) {
    const veiled = rest.filter(
      ({ el, kind, why }) => why === 'hidden' && (TEXT_LIKE.has(kind) || kind === 'select') && JTF.dom.veiled(el),
    );
    return veiled.length > Math.max(2, found.fields.filter((f) => f.kind !== 'file').length);
  }

  /**
   * Scan the page, and give a form it keeps out of sight while it loads (Brevan Howard's: the upload to be seen and the
   * twenty boxes under it not) the time to come: VEIL_WAIT in all while it stays hidden, however often it is looked at.
   */
  async function scanUnveiled(profile, rest = []) {
    let found = scan(profile, rest);
    if (!underVeil(found, rest)) return found;
    const until = Date.now() + VEIL_WAIT - (state.veiledFor || 0);
    const from = Date.now();
    const again = () => {
      rest.length = 0;
      found = scan(profile, rest);
      return underVeil(found, rest);
    };
    let veiled = true;
    while (veiled && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      veiled = again();
    }
    state.veiledFor = veiled ? (state.veiledFor || 0) + Date.now() - from : 0;
    if (veiled) return found;
    await settle(1200, 250);
    again();
    return found;
  }

  // One question's identity across re-renders: what it asks for and how it is worded.
  const keyOf = (r, question) =>
    [r.type, r.index || 0, r.part || '', r.segment ? r.segment.index : '', question].join('|');

  /** Does any written field already look disconnected, empty or invalid, or did structural mutations occur? */
  function needsRecheckSettle(written, watcher) {
    if (watcher && watcher.isDirty()) return true;
    for (const w of written) {
      const el = w.field && w.field.el;
      if (!el || !el.isConnected) return true;
      if (el.getAttribute && el.getAttribute('aria-invalid') === 'true') return true;
      if (el.validity && !el.validity.valid) return true;
      if (!JTF.fill.hasValue(w.field)) return true;
    }
    return false;
  }

  /**
   * Read back what a fill wrote (`written`: { field, v, check, label, key }) once the page has settled, and put right
   * what didn't hold: a box a re-render made anew gets its answer again, one emptied or put back gets it typed or
   * pasted, one whose rules or messages turn it down ("Please enter a valid phone number") gets it written another
   * way. What is still wrong is outlined in red and listed (`check`), with what the page says when it says something.
   */
  async function recheck(written, { profile, settings, history, watcher }) {
    const out = { check: [], red: new Set(), failedIds: new Set(), unfit: [], repaired: 0, restored: 0, scanned: null };
    if (!written.length) return out;
    if (needsRecheckSettle(written, watcher)) {
      if (watcher) await watcher.settle(400, 60, { force: true });
      else await settle(400, 60);
    }
    const opts = { comboboxes: settings.comboboxes !== false, history };
    let fresh = null;
    for (const w of written) {
      let field = w.field;
      if (corrected(field)) {
        if (w.id) out.failedIds.add(w.id);
        continue;
      }
      let res = await JTF.fill.repair(field, w.v, w.check, opts).catch(() => ({ ok: false }));
      if (res.gone) {
        // Made anew (a re-render, a CV parse): the same question, found again, gets the answer if it lost it.
        if (w.id) {
          out.failedIds.add(w.id);
          continue;
        }
        fresh = fresh || scan(profile);
        const matching = fresh.fields
          .map((_, i) => i)
          .filter(
            (k) =>
              fresh.results[k]?.type &&
              keyOf(fresh.results[k], U.normalize(JTF.matcher.questionText(fresh.fields[k].desc))) === w.key,
          );
        if (matching.length !== 1) continue;
        const i = matching[0];
        if (JTF.fill.hasValue(fresh.fields[i]) || corrected(fresh.fields[i])) continue;
        // A drop zone draws its box again with the file in its list: it has it, and would add a second.
        if (w.v.document && JTF.fill.fileShowsUploaded(fresh.fields[i].el, [w.v.document.name])) continue;
        field = fresh.fields[i];
        const again = await JTF.fill.apply(field, w.v, Object.assign({ overwrite: false }, opts));
        if (again.status !== 'filled') continue;
        // (Teamtailor makes its box anew when an upload fails: given again here, it has had its two turns.)
        if (field.kind === 'file') noteSent(field, fresh.results[i].type, w.v);
        state.leftBy.set(field.el, JTF.fill.currentValue(field));
        out.restored++;
        applyHighlights(boxesLit(again, field), false, settings);
        if (!again.check) continue;
        await settle(400, 60);
        if (corrected(field)) continue;
        res = await JTF.fill.repair(field, w.v, again.check, opts).catch(() => ({ ok: false }));
      }
      if (res.fixed || !res.ok)
        traceStep(
          field,
          null,
          w.v,
          { status: res.ok ? 'repaired' : 'check', reason: res.refused || (res.lost ? 'not kept' : null) },
          0,
          'read back',
        );
      if (res.ok) {
        if (res.fixed) out.repaired++;
        continue;
      }
      if (w.id) out.failedIds.add(w.id);
      if (res.gone) continue;
      if (res.unfit && !w.id) {
        out.unfit.push({ field, label: w.label });
        out.red.add(field.el);
        continue;
      }
      const said = res.refused && !/^(marked invalid|not accepted)$/.test(res.refused) ? res.refused : '';
      out.check.push(said ? `${w.label} (“${U.cleanLabel(said, 80)}”)` : w.label);
      const red = w.check.targets || [field.el];
      red.forEach((el) => out.red.add(el));
      applyHighlights(red, 'check', settings);
    }
    out.scanned = fresh;
    return out;
  }

  /**
   * What a sign-up page says about passwords: the help text the box points to, the text of its row, any
   * requirements list in its form, and its minlength / maxlength / pattern.
   */
  function passwordRules(fields, results) {
    const i = results.findIndex((r) => r && r.type === 'account.password');
    if (i < 0) return null;
    const el = fields[i].el;
    const parts = [];
    const text = (n) => (n && (n.innerText || n.textContent)) || '';
    const rootNode = el.getRootNode();
    for (const id of (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean))
      parts.push(text((rootNode.getElementById && rootNode.getElementById(id)) || document.getElementById(id)));
    // The box's own row, up to where other kinds of field start.
    let box = el.parentElement;
    for (let a = el.parentElement, n = 0; a && a !== document.body && n < 6; a = a.parentElement, n++) {
      const others = a.querySelectorAll(
        'input:not([type="hidden"]):not([type="button"]):not([type="submit"]), select, textarea',
      );
      if (Array.from(others).some((o) => o.type !== 'password')) break;
      box = a;
    }
    parts.push(text(box));
    // Requirement lists and "Password must…" sentences anywhere in the form.
    const scope = el.form || document;
    const RULE_TEXT =
      /\bpasswords? (must|should|needs?|requirements?|rules?|criteria|policy|has to|have to)\b|\b(must|should) (be|contain|include|have) at least\b|\bat least \d+ characters\b|\bminimum (of )?\d+ characters\b/i;
    const seen = [];
    for (const n of scope.querySelectorAll('p, li, ul, ol, div, span, small, section')) {
      if (n.querySelector('input, select, textarea') || n.querySelectorAll('*').length > 30) continue;
      if (seen.some((s) => s.contains(n))) continue;
      const t = text(n);
      if (t.length < 600 && RULE_TEXT.test(t)) {
        seen.push(n);
        parts.push(t);
      }
    }
    return {
      text: [...new Set(parts.map((t) => t.trim()).filter(Boolean))].join('\n').slice(0, 4000),
      minLength: el.minLength > 0 ? el.minLength : 0,
      maxLength: el.maxLength > 0 ? el.maxLength : 0,
      pattern: el.getAttribute('pattern') || '',
    };
  }

  /* ----------------------------------------------------------- AI answers */

  const MAX_PENDING = 40;
  // Closed lists opened to be read in one fill, for the rules' second look.
  const MAX_REREAD = 25;
  // Questions kept for answers still to come: several reads' worth (Quick apply's second fill, the AI's second
  // round), the oldest let go first.
  const KEPT_PENDING = MAX_PENDING * 8;

  /** What a field asks, as the AI was given it (decide.aiItem), to tell one question from another. */
  const askedOf = (field) => U.normalize(U.cleanLabel(JTF.matcher.questionText(field.desc), 600));
  /** The same, as it is said to the person: a lone "I Understand" by what is agreed to. */
  const askingOf = (field, r) => {
    const asks = field.desc.asks || JTF.matcher.questionText(field.desc);
    // Corient's "First Name" under "References" is a referee's, not yours (each referee's a form of its own there, its id
    // alone telling: "jobPostingApplication_reference_0_firstName").
    const { section, id, name } = field.desc.signals || {};
    const theirs = /\breferee|\breference/.test(U.normalize(`${id} ${name}`)) ? 'Referee' : '';
    const whose = r && r.type === 'referee' && (section || theirs);
    return U.cleanLabel(whose && !U.normalize(asks).includes(U.normalize(whose)) ? `${whose}: ${asks}` : asks, 200);
  };

  /**
   * The same, for what is left in a list of what is: a box of a further entry by the entry ("School (second education
   * entry)"), and an employer's own address, which reads as yours does, by its job (Paylocity's "Address Line 1").
   */
  const askingIn = (field, r) => {
    const asks = askingOf(field, r);
    const kind = r && r.entry && r.index > 0 ? (/^(edu|exp)\./.exec(r.type || '') || [])[1] : '';
    const of = (r && r.of) || (kind ? { kind, index: r.index } : null);
    return of ? `${U.cleanLabel(asks, 160)} (${JTF.flow.entryName(of.kind, of.index)})` : asks;
  };

  // Keep the original instructions, not just a normalised label ("C#" and "C++" would compare equal).
  // Compare like with like: the transient options read by opening a custom menu aren't part of its DOM.
  function answerContext(field) {
    const { question, kind, help, context, section, multiple, maxLength, options, placeholder } = JTF.decide.aiItem(
      field.desc,
      null,
    );
    const group = field.el.closest('fieldset')?.querySelector(':scope > legend')?.textContent;
    return JSON.stringify([
      question,
      kind,
      help,
      context,
      section,
      // MUI only declares multi-select on the open menu. A later scan of the closed button lacks it.
      LIST_KINDS.has(kind) && field.desc.multiple == null ? state.several.has(field.el) : multiple,
      maxLength,
      placeholder,
      LIST_KINDS.has(kind) ? null : options,
      U.cleanLabel(group || '', 300),
    ]);
  }
  function awaitAnswer(id, field, item) {
    state.pending.set(id, {
      field,
      question: item.question,
      context: answerContext(field),
      url: location.href,
      edited: lastEdit.get(field.el),
      guess: item.guess,
    });
  }

  const ONE_QUESTION = 'ul, ol, fieldset, [role="group"], [role="radiogroup"]';

  /**
   * One more tick box of a question that has its answer: Lever's "Custom", in the one list with the pronouns you have
   * ("He/him"), which the page unticks for it. Only in a list of that question's boxes and nothing else.
   */
  function restOfAnswered(field, fields) {
    const list = field.kind === 'checkbox' && field.el.closest(ONE_QUESTION);
    if (!list) return false;
    const inside = fields.filter((f) => f !== field && list.contains(f.el));
    const groups = inside.filter((f) => f.members);
    return (
      groups.length === 1 &&
      JTF.fill.hasValue(groups[0]) &&
      inside.every((f) => f.members || f.kind === 'checkbox' || !JTF.dom.isVisible(f.el))
    );
  }

  /**
   * Is there anything for the AI to say to a question about what your profile names (a school, an employer, a subject, a
   * degree)? Not where the list has neither yours nor an "Other": that one is yours to choose.
   */
  const takesAnswer = (item, tried) =>
    JTF.matcher.canTake(
      item.options && item.options.map((text) => ({ text, value: text })),
      item.guess,
      LIST_KINDS.has(item.kind) && tried === 'nomatch',
    );

  /** Does an AI answer keep to what your profile names there? Checked once more on the page's own list. */
  function keepsTo(field, a, guess) {
    const options = field.desc.options || state.options.get(field.el) || [];
    return [].concat(a.value).every((text) => {
      const i = options.findIndex((o) => U.normalize(o.text) === U.normalize(text));
      return i >= 0
        ? JTF.matcher.keepTo(options, i, guess) === i
        : JTF.matcher.keepTo([{ text: String(text), value: '' }], 0, guess) === 0;
    });
  }

  /**
   * Whose this frame's leftover questions are, for the AI: an application's ('job'), by its fields' types
   * (context.jobContext), its address (`page.byAddress`: iCIMS's "Job Specific Questions") or what the page says it is
   * for (a recruiter's follow-up: "Addepar Internship Questionnaire"); or, with Settings › Cover letters & AI › "Answer
   * open questions on any form", another form's ('any'). Else ''. Sets context.jobContext for an application's, and
   * context.asking. A form for writing to the employer is no application's, though the page is about its jobs: its "How
   * can we help you?" is yours to write.
   */
  function aiScope(scanned, page, settings) {
    const { context } = scanned;
    if (page.byAddress) {
      context.jobContext = true;
      context.formKind = 'job';
    }
    if (context.contact === undefined && !page.byAddress && JTF.flow.contact(scanned))
      Object.assign(context, { contact: true, jobContext: false, formKind: 'general' });
    const asking = context.jobContext
      ? ''
      : JTF.flow.questionnaire(scanned, { anyForm: !!(settings && settings.aiAnyForm), contact: context.contact });
    if (asking === 'job') {
      context.jobContext = true;
      context.formKind = 'job';
    }
    context.asking = asking;
    return context.jobContext ? 'job' : asking;
  }

  /** The question before field `i`, as one for the AI goes with it (decide.questionBefore): what it holds, and whose. */
  function askedBefore({ fields, results }, i, allow) {
    const at = (j) =>
      fields[j]
        ? { desc: fields[j].desc, r: results[j], value: JTF.fill.currentValue(fields[j]), by: putInBy(fields[j]) }
        : null;
    return JTF.decide.questionBefore(at, i, allow);
  }

  /**
   * The questions the fill left empty, for the AI to answer: ones nothing recognised, recognised ones the
   * profile has nothing for, and choices none of whose options matched the profile's answer (`guess`). Each
   * comes with its options (a custom dropdown is opened to read them when `peek`) and the question before it.
   * `settings.aiSensitive` lets the kinds of question the candidate allows through (decide.forAi).
   * Each gets an id of its own that no later read hands out again: the page can grow a question above it (a CV
   * parse, a revealed follow-up) and be read again before the AI's answers come back, and an answer still goes to
   * the question it was written for.
   */
  async function pendingQuestions(profile, context, { peek, settings }, existingScan) {
    const { fields, results } = existingScan || scan(profile);
    const allow = (settings && settings.aiSensitive) || null;
    const items = [];
    // Can one be left out? Only a page that says which it requires tells: SurveyMonkey's form for Crédit Agricole stars
    // nothing, and asks for all of it.
    let starred = null;
    const optional = (field) => {
      if (JTF.dom.isRequired(field)) return false;
      starred = starred ?? fields.some((f) => JTF.dom.isRequired(f));
      return starred;
    };
    const prevOf = (i) => (i > 0 ? { field: fields[i - 1], r: results[i - 1] } : null);
    for (let i = 0; i < fields.length && items.length < MAX_PENDING; i++) {
      const field = fields[i];
      const r = results[i];
      if (JTF.fill.hasValue(field) || restOfAnswered(field, fields)) continue;
      const prev = prevOf(i);
      const prevType = prev && prev.r && prev.r.type;
      const on = JTF.decide.conditionOn(r, i);
      const before = fields[on] ? JTF.decide.beforeOf(fields[on].desc, JTF.fill.currentValue(fields[on])) : null;
      // What the rules' turn left it as, while that still holds: read the same way, and empty as they left it.
      const o = state.outcomes.get(field.el);
      const tried = o && o.type === ((r && r.type) || null) && !/^(kept|filled)$/.test(o.state) ? o.state : null;
      // A list that hadn't got the AI's answer either isn't asked about again: it would say the same.
      const asked =
        !state.missed.has(field.el) &&
        JTF.decide.forAi(field.desc, r, profile, context, prevType, before, allow, tried);
      if (!asked) continue;
      // On a form that isn't a job's, only its open questions when triggered via aiAnyForm (not aiQuestionnaires).
      if (
        context.asking === 'any' &&
        !context.jobContext &&
        !(settings && settings.aiQuestionnaires === true) &&
        !JTF.flow.asksOpenly(field, r && r.type)
      )
        continue;
      const item = JTF.decide.aiItem(field.desc, asked.guess, r && r.language);
      // A closed list not read yet (the fill's second look reads those it leaves) is opened now.
      if (!field.desc.options && peek && LIST_KINDS.has(field.kind) && !state.peeked.has(field.el)) {
        peekAt(field.el);
        const seen = await JTF.fill.peekOptions(field).catch(() => null);
        // A long list (countries, universities) is searched by typing the answer.
        if (seen && seen.options.length && seen.options.length <= 150) item.options = seen.options;
        if (seen && seen.multi) item.multiple = true;
        if (seen) rememberOptions(field.el, seen.options, seen.multi);
      }
      if (!takesAnswer(item, tried)) continue;
      const id = `${RUN}-${++state.asked}`;
      awaitAnswer(id, field, item);
      items.push({
        id,
        ...item,
        type: (!asked.misread && r && r.type) || null,
        required: JTF.dom.isRequired(field),
        optional: optional(field),
        follows: askedBefore({ fields, results }, i, allow),
      });
    }
    for (const id of state.pending.keys()) {
      if (state.pending.size <= KEPT_PENDING) break;
      state.pending.delete(id);
    }
    return items;
  }

  /**
   * The rules' turn for fields no fill has looked at yet (they have no outcome): the questions an AI answer revealed
   * ("Full degree title" once the degree type is chosen, "Please specify" after "Other"), before the AI is asked
   * about them. The profile's answer goes in where it has one; uploads, passwords and cards wait for a fill, which
   * has them. Only on a page a fill has been through: "Answer with AI" on its own fills in nothing from your profile.
   */
  async function rulesFirst(payload) {
    if (!state.ruled) return;
    const { profile } = payload;
    const settings = payload.settings || {};
    const history = [];
    state.filling = true;
    try {
      const { fields, results, context } = scan(profile);
      Object.assign(context, aboutJob(payload));
      const extra = { secrets: null, consents: !!settings.consents };
      for (let i = 0; i < fields.length; i++) {
        const field = fields[i];
        const r = results[i];
        const def = r && r.type ? JTF.fields.DEFS[r.type] : null;
        if (state.outcomes.has(field.el) || field.kind === 'file' || (def && (def.file || def.secret))) continue;
        const note = (d, res) => {
          const was = JTF.fill.hasValue(field) && !res ? 'kept' : JTF.decide.outcome(r, d, res);
          state.outcomes.set(field.el, { state: was, type: (r && r.type) || null, label: labelFor(field, r) });
          if (res && res.options) rememberOptions(field.el, res.options, res.multi);
        };
        if (!r || !r.type || JTF.fill.hasValue(field)) {
          note(null, null);
          continue;
        }
        const followed = r.followsField ? JTF.fill.currentValue(r.followsField) : null;
        const d = JTF.decide.field(field.desc, r, profile, context, { ctx: extra, followed });
        // A part of a number over several boxes, or one link of several, is a fill's to work out.
        if (d.action !== 'fill' || r.segment || /^links\./.test(r.type)) {
          if (d.action !== 'fill') note(d, null);
          continue;
        }
        const started = Date.now();
        const res = await JTF.fill.apply(field, d.value, {
          overwrite: false,
          comboboxes: settings.comboboxes !== false,
          history,
        });
        traceStep(field, r, d.value, res, started, 'fill');
        note(d, res);
        if (res.status === 'filled') {
          const placed = JTF.fill.currentValue(field) || d.value.text;
          state.leftBy.set(field.el, JTF.fill.currentValue(field));
          if (!isSensitiveControl(field.el)) state.filledValues.set(field.el, placed);
          state.userEdits.delete(field.el);
          keepIn([keepsake(field, d.value, r)]);
          applyHighlights(boxesLit(res, field), false, settings);
        }
      }
    } finally {
      state.filling = false;
      remember(history);
    }
  }

  /**
   * The field an AI answer is for: the one its id was given to, while it is on the page and still asks that
   * question; else the field on the page now that asks it (a re-render made it anew).
   */
  function answerField(a, fresh) {
    const id = String(a.id);
    const kept = state.pending.get(id);
    state.pending.delete(id);
    if (
      !kept ||
      kept.question !== a.question ||
      kept.url !== location.href ||
      lastEdit.get(kept.field.el) !== kept.edited
    )
      return null;
    const want = U.normalize(kept.question);
    const valid = (f) => !JTF.decide.humanOnly(f.desc) && answerContext(f) === kept.context;
    const { el, kind, members } = kept.field;
    if (el.isConnected && (!members || members.every((m) => m.isConnected))) {
      const current = { el, kind, members, desc: JTF.dom.describe(el, kind, members) };
      if (askedOf(current) === want) {
        if (!JTF.dom.isUsable(el, kind === 'checkboxes' ? 'checkbox' : kind) || !valid(current)) return null;
        return current;
      }
    }
    // An identical, unique question may move during a redraw. Never fall back to an unrelated document,
    // a control with a different contract, or the first of several indistinguishable questions.
    const same = fresh().filter((f) => askedOf(f) === want);
    return same.length === 1 && valid(same[0]) && !lastEdit.has(same[0].el) ? same[0] : null;
  }

  /** The value object JTF.fill.apply takes for an AI answer. */
  function answerValue(a) {
    const F = JTF.fields;
    if (Array.isArray(a.value))
      return {
        text: a.value.join(', '),
        kind: 'list',
        items: a.value.slice(),
        candidates: a.value.slice(),
        canonical: null,
      };
    if (a.kind === 'date') {
      const date = U.parseDate(a.value);
      if (date) return F.val(a.value, { kind: 'date', date, candidates: [a.value] });
    }
    if (a.kind === 'number') return F.val(a.value, { kind: 'number', number: parseFloat(a.value) });
    // A choice is the option the AI named, and only that one.
    const v = F.val(a.value, { candidates: [a.value], search: String(a.value).slice(0, 60) });
    if (a.kind === 'essay' || a.kind === 'text') v.canonical = null;
    return v;
  }

  /**
   * Put the AI's answers into the fields they're for (found again if the page re-rendered them). Undo takes them
   * back with the fill, even when this stops part-way.
   */
  async function applyAnswers(list, payload) {
    const history = [];
    attachEditTracker();
    state.filling = true;
    try {
      return await putAnswers(list, payload, history);
    } finally {
      state.filling = false;
      remember(history);
      keeper.watch(false);
    }
  }

  async function putAnswers(list, payload, history) {
    const settings = (payload && payload.settings) || {};
    let filled = 0;
    let collected = null;
    const fresh = () => {
      if (!collected || watcher.isDirty()) {
        collected = JTF.dom.collect(document);
        watcher.reset();
      }
      return collected;
    };
    const results = [];
    const written = [];
    const watcher = createStructuralWatcher([]);
    try {
      const prohibited = writingPolicy().humanApplication;
      for (const a of list || []) {
        if (prohibited) {
          state.pending.delete(String(a.id));
          results.push({ id: a.id, status: 'skipped' });
          continue;
        }
        const { guess } = state.pending.get(String(a.id)) || {};
        const field = answerField(a, fresh);
        if (!field) {
          results.push({ id: a.id, status: 'gone' });
          continue;
        }
        // Something typed in the meantime is the person's answer. An answer the page turned down that JobToFill put
        // there is the one a fix takes the place of.
        const again = !!a.overwrite && JTF.fill.hasValue(field) && putInByUs(field);
        if (JTF.fill.hasValue(field) && !again) {
          results.push({ id: a.id, status: 'skipped' });
          continue;
        }
        const v = answerValue(a);
        // A school is only ever that school in a list searched by typing, not the nearest name to it.
        if (guess && guess.type === 'edu.school') v.kind = 'school';
        const started = Date.now();
        // The list was searched for this very answer already (the rules', or the AI's before it): it hasn't got it.
        const res = !keepsTo(field, a, guess)
          ? { status: 'nomatch', reason: 'not what your profile names' }
          : lookedFor(field, v)
            ? { status: 'nomatch', reason: 'as before' }
            : await JTF.fill.apply(field, v, {
                overwrite: again,
                comboboxes: settings.comboboxes !== false,
                history,
              });
        traceStep(field, { type: 'ai' }, v, res, started, 'AI answer');
        noteLook(field, v, res);
        if (res.status === 'nomatch' && LIST_KINDS.has(field.kind)) state.missed.add(field.el);
        if (res.status === 'filled') {
          filled++;
          state.aiFilled.set(field.el, JTF.fill.currentValue(field));
          if (a.kind === 'essay' && a.key) state.written.set(field.el, { key: a.key, said: sameWords(field.el.value) });
          state.userEdits.delete(field.el);
          keepIn([keepsake(field, v, null, { ai: true })]);
          if (a.said != null && (a.pageError || a.overwrite || a.said))
            answered.set(field.el, { message: a.said, value: JTF.fill.currentValue(field) });
          applyHighlights(boxesLit(res, field), true, settings);
          if (res.check)
            written.push({ field, v, check: res.check, id: a.id, label: U.cleanLabel(a.question, 60), key: null });
        }
        results.push({ id: a.id, status: res.status });
      }
      const checked = await recheck(written, { profile: state.profile, settings, history, watcher });
      // As with the rules' (see putInByUs): what each holds once the page has had its say (Phenom's "Source" is blank
      // for a moment after it is chosen).
      for (const { field: f, id } of written)
        if (f.el.isConnected && !checked.failedIds.has(id) && state.aiFilled.has(f.el) && !corrected(f))
          state.aiFilled.set(f.el, JTF.fill.currentValue(f));
      remember(history);
      for (const r of results)
        if (checked.failedIds.has(r.id)) {
          r.status = 'failed';
          filled--;
        }
      return { filled, results, check: checked.check, undoable: state.history.length > 0 };
    } finally {
      watcher.disconnect();
    }
  }

  /**
   * Keep the extension's background awake while the AI writes (an open port does that in every browser):
   * until release() or `ms` pass. Asked again, it lasts until the later of the two.
   */
  function hold(ms) {
    const until = Date.now() + (ms || 180000);
    if (state.hold) {
      state.hold.until = Math.max(state.hold.until, until);
      return true;
    }
    let port;
    try {
      port = JTF.api.runtime.connect({ name: 'jtf-hold' });
    } catch (err) {
      return false;
    }
    const held = { until, stop };
    const ping = setInterval(() => {
      if (Date.now() > held.until) return stop();
      try {
        port.postMessage({ at: Date.now() });
      } catch (err) {
        stop();
      }
    }, 10000);
    function stop() {
      clearInterval(ping);
      if (state.hold === held) state.hold = null;
      try {
        port.disconnect();
      } catch (err) {
        /* already closed */
      }
    }
    port.onDisconnect.addListener(stop);
    state.hold = held;
    return true;
  }

  /* ------------------------------------------------- what went in stays in */

  // What the person did that can leave a box empty, newest last: { at, until, why, takes(entry) }: when, how long after
  // it the page may take to empty what it takes along, whose doing that is ('theirs' or 'swept', see keep.js), and
  // which boxes it takes. And when they last went into each box, the last one they went into, and their last key or press.
  let acts = [];
  const wentIn = new WeakMap();
  let lastIn = null;
  let lastAct = -Infinity;
  const CLEARS = /\b(clear|reset|remove|delete|discard|start (again|over|afresh))\b/i;
  const MOVES_ON =
    /^\W*(submit|send|next|continue|save|apply|finish|complete|review|proceed|confirm|back|previous|sign|log|create|register|join|place|pay)\b/i;
  const TAKES = 1500;
  // A form that is sent, or a step that is saved, is emptied once the site has answered.
  const SENT_TAKES = 15000;
  // How long after a key or a press they are still at it.
  const PAUSE = 2500;
  const ONE_CONTROL =
    'input:not([type="hidden"]), select, textarea, button[aria-haspopup], [role="combobox"], [role="textbox"], [role="radio"], [role="checkbox"], [role="switch"], [contenteditable="true"]';
  const PRESSED =
    'button, [role="button"], input[type="submit"], input[type="button"], input[type="reset"], a, summary';
  const AN_OPTION = '[role="option"], [role^="menuitem"], [role="treeitem"]';
  // The keys that empty the box they are pressed in, or have it take its text as a choice.
  const EMPTIES = /^(Backspace|Delete|Escape|Enter| )$/;

  /** The one control a press landed on: its label, its ×, the face of a dropdown; null for a press on the page at large. */
  function controlPressed(target) {
    const label = target.closest && target.closest('label');
    if (label && label.control) return label.control;
    for (let a = target, n = 0; a && a !== document.body && n < 6; a = a.parentElement, n++) {
      if (a.matches && a.matches(ONE_CONTROL)) return a;
      const inside = a.querySelectorAll ? a.querySelectorAll(ONE_CONTROL) : [];
      if (inside.length) return inside.length === 1 ? inside[0] : null;
    }
    return null;
  }

  const boxesOf = (field) => [field.el, ...(field.members || [])];
  const isOneOf = (el, field) => !!el && boxesOf(field).some((x) => x === el || x.contains(el) || el.contains(x));

  function goIn(el, at) {
    if (el) wentIn.set((lastIn = el), at);
  }

  /**
   * Where a control stands among the boxes looked after: the smallest part of the page around it with another of them
   * (its section, or the form), whether that has them `all`, and the `next` one after it.
   */
  function placeOf(el) {
    const others = keeper.boxes().filter((b) => b !== el && !el.contains(b));
    let a = others.length ? JTF.dom.parentOf(el) : null;
    while (a && !others.some((b) => JTF.dom.containsAcross(a, b))) a = JTF.dom.parentOf(a);
    const has = (b) => !!a && JTF.dom.containsAcross(a, b);
    const after = (b, from = el) => !!(from.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const later = others.filter((b) => after(b));
    return { has, after, all: others.every(has), next: later.find((b) => !later.some((c) => after(b, c))) };
  }

  /** Something done in a box's own widget (its ×, Backspace in a list): it may empty that box, and no other. */
  const didIn = (el, at) => acts.push({ at, until: at + TAKES, why: 'theirs', takes: (e) => isOneOf(el, e.field) });

  const pageText = () => (document.body && document.body.innerText) || '';

  /**
   * A button or link they pressed, in any language: "Add" ("Hinzufügen") moves an entry's boxes to a list, so what is
   * emptied beside it is their doing. One of the whole form takes them all when it clears or sends it, or when what a box
   * held is written on the page since (`before`: its text as they pressed); any other ("Preview") may only have been
   * pressed as the page emptied them by itself: that is said, not passed over.
   */
  function didPress(button, at) {
    const words = (button.value || button.getAttribute('aria-label') || button.textContent || '').slice(0, 60);
    const [clears, moves] = [CLEARS.test(words), MOVES_ON.test(words)];
    const { has, all } = placeOf(button);
    const act = { at, until: at + (moves ? SENT_TAKES : TAKES), takes: (e) => clears || has(e.field.el) };
    acts.push(clears || moves || !all ? { ...act, why: 'theirs' } : { ...act, why: 'swept', before: pageText() });
  }

  /** Did a press put this box's answer on the page, in a list of entries? Then it took the boxes emptied with it too. */
  function listedBy(act, { shows }) {
    if (act.before == null || !shows || act.before.includes(shows) || !pageText().includes(shows)) return;
    act.why = 'theirs';
  }

  /**
   * A choice they made can empty what hangs on it: a list of the same kind (a country's states), what comes after it in
   * its own section, or the very next box. Not the form around it: a site that reads the CV empties that by itself.
   */
  function didChoose(el, at) {
    const { has, after, all, next } = placeOf(el);
    const topic = (type) => (type || '').split('.')[0];
    const own = topic((state.outcomes.get(el) || {}).type);
    const takes = ({ field, type }) =>
      !isOneOf(el, field) &&
      ((!!own && own === topic(type)) || (all ? field.el === next : has(field.el) && after(field.el)));
    acts.push({ at, until: at + TAKES, why: 'swept', takes });
  }

  /** The list an option belongs to: the control that names its menu, else the one they were last in. */
  function listOf(option) {
    const menu = option.closest('[role="listbox"], [role="menu"], [role="tree"]');
    const named = menu && menu.id && document.querySelector(`[aria-controls~="${CSS.escape(menu.id)}"]`);
    return named || lastIn || option;
  }

  /** Follow what the person does, so what they empty is never put back in its box (keeper). */
  function followPerson() {
    const on = (type, fn) =>
      document.addEventListener(
        type,
        (e) => {
          const target = targetOf(e);
          if (e.isTrusted && target && target.nodeType === 1 && !isOwnUiNode(target)) fn(target, e.timeStamp, e);
        },
        true,
      );
    // What they do matters only while boxes are looked after; which boxes they went into, always.
    const did = (fn, ...args) => {
      if (!keeper.watching()) return;
      acts = acts.slice(-30);
      fn(...args);
    };
    on('pointerdown', (target, at) => {
      lastAct = at;
      const control = controlPressed(target);
      goIn(control, at);
      // The × of a dropdown acts as it is pressed. A press on the box itself, or on its label, only goes into it.
      if (control && control !== target && !target.closest('label')) did(didIn, control, at);
    });
    on('keydown', (target, at, { key }) => {
      lastAct = at;
      goIn(target, at);
      const open = target.getAttribute('aria-expanded') === 'true';
      if (open && /^(Enter|Tab)$/.test(key)) did(didChoose, target, at);
      else if (EMPTIES.test(key)) did(didIn, target, at);
      // The box a Tab goes on to.
      if (key === 'Tab') setTimeout(() => goIn(JTF.dom.deepActiveElement(document), at));
    });
    on('click', (target, at) => {
      const button = target.closest(PRESSED);
      const option = target.closest(AN_OPTION);
      if (option) did(didChoose, listOf(option), at);
      else if (button && !button.matches(ONE_CONTROL)) did(didPress, button, at);
    });
    on('change', (target, at) => {
      if (/^(select-one|select-multiple|radio|checkbox)$/.test(target.type)) {
        // JobToFill's own click on a radio button makes a trusted change too: theirs is in the group they went into.
        const inIt = lastIn && (lastIn === target || (!!lastIn.name && lastIn.name === target.name));
        if (!state.filling || inIt) did(didChoose, target, at);
      } else if (target.type === 'file' && keeper.boxes().length) {
        // A document they put in themselves is read like one of ours.
        keepHeld(scan(state.profile));
        keeper.watch(true);
      }
    });
    // The form cleared, or sent, however (a click, Enter, the account flow's own press): what goes with it is no loss.
    for (const type of ['reset', 'submit'])
      document.addEventListener(
        type,
        (e) => {
          const [form, at] = [targetOf(e), e.timeStamp];
          const takes = ({ field }) => JTF.dom.containsAcross(form, field.el);
          acts.push({ at, until: at + (type === 'submit' ? SENT_TAKES : TAKES), why: 'theirs', takes });
        },
        true,
      );
  }

  /** Has the person changed what this entry's box held, since it went in: typed, or picked in the box itself? */
  function changedSince({ field, at, own, held }) {
    const changed = (el) => (own ? touched.get(el) !== held : typedByYou(el));
    return boxesOf(field).some((el) => (touchedAt.get(el) || 0) > at && changed(el));
  }

  /** Whose doing an empty box is: '' the page's, else why it is the person's (see keep.js). */
  function yoursNow(e) {
    // Empty as they left it; else the page has taken out what they put in.
    if (changedSince(e))
      return boxesOf(e.field).some((el) => touched.get(el) === JTF.fill.valueIn(el)) ? 'theirs' : 'swept';
    const did = acts.filter((a) => a.at <= e.gone && a.until > e.seen && a.takes(e));
    for (const a of did) listedBy(a, e);
    if (did.length) return did.some((a) => a.why === 'theirs') ? 'theirs' : 'swept';
    const at = document.hasFocus() ? JTF.dom.deepActiveElement(document) : null;
    return at && at !== document.body && isOneOf(at, e.field) && (wentIn.get(at) || 0) > e.at ? 'in it' : '';
  }

  /** What the person has put in a box since its answer went in, to keep in that answer's place; null when it stands. */
  function typedSince(e) {
    const { field, type, label, is } = e;
    const changed = changedSince(e);
    if (!changed && !boxesOf(field).some((el) => (wentIn.get(el) || 0) > e.at)) return null;
    const holds = JTF.fill.hasValue(field);
    // Typed, and taken out again by the page before this look: their words are still known.
    const text = holds ? JTF.fill.currentValue(field) : (changed && !e.ticked && touched.get(field.el)) || '';
    if (!text.trim() || (holds && text === e.shows)) return null;
    return { ...ownAnswer(field, null, text), type, label, is };
  }

  /** Are they at a box right now: a key or a press moments ago with the focus in one, its list open, or in an editor's own frame? */
  function atIt() {
    const at = document.hasFocus() ? JTF.dom.deepActiveElement(document) : null;
    if (!at || at === document.body) return false;
    if (at.localName === 'iframe') return true;
    return (
      at.matches(ONE_CONTROL) && (performance.now() - lastAct < PAUSE || at.getAttribute('aria-expanded') === 'true')
    );
  }

  const TICKS = new Set(['radio', 'checkbox', 'checkboxes']);
  const membersOf = (field) => (field.members && field.members.length ? field.members : [field.el]);
  /** The words of each choice of a group (or the one box), to tell the ones ticked again in a group drawn anew. */
  const choicesOf = (field) => membersOf(field).map((m, i) => ((field.desc.options || [])[i] || {}).text || String(i));

  /**
   * What the keeper is told of a box holding an answer: `v` its value, `r` what the rules make of it, `ai` for the
   * AI's. `own`: the person's own answer, there before the fill, kept from a CV parse as it stands.
   */
  function keepsake(field, v, r, { ai = false, own = false } = {}) {
    const keyIn = (f, fr) => (fr && fr.type && !ai ? keyOf(fr, U.normalize(JTF.matcher.questionText(f.desc))) : null);
    let key = keyIn(field, r);
    let asks = askedOf(field);
    const ticked = TICKS.has(field.kind) ? choicesOf(field).filter((_, i) => isTicked(membersOf(field)[i])) : null;
    return {
      field,
      v,
      ai,
      own,
      ticked,
      type: (r && r.type) || null,
      held: own ? JTF.fill.valueIn(field.el) : null,
      shows: JTF.fill.currentValue(field),
      label: labelFor(field, r),
      says: askingIn(field, r),
      is(f, fr) {
        if (f.kind !== field.kind) return false;
        // The very same box, asking in the same words, whatever else on the page has the rules read it otherwise now.
        if (askedOf(f) === asks && (!key || f.el === this.field.el)) return true;
        return !!key && keyIn(f, fr) === key;
      },
      /**
       * The same detail of yours asked in other words, this answer in it: Brevan Howard's form is an American one until it
       * has your CV, then a British one, its "First Name" now "Given Name(s)".
       */
      renamed(f, fr) {
        if (!key || f.kind !== field.kind || !(fr && fr.type) || keyOf(fr, '') !== keyOf(r, '')) return false;
        return sameAnswer(JTF.fill.currentValue(f), this.shows);
      },
      reword: (f, fr) => ([asks, key] = [askedOf(f), keyIn(f, fr)]),
    };
  }

  const isTicked = (el) =>
    el.localName === 'input' ? el.checked : JTF.dom.isChosen(el) || el.getAttribute('aria-selected') === 'true';

  /** Tell the keeper what went into these boxes: never a password's, a card's or an upload's. */
  function keepIn(list) {
    keeper.note(
      list.filter(({ field, type, v }) => {
        const def = type ? JTF.fields.DEFS[type] : null;
        const secret = isSensitiveControl(field.el) || (def && (def.secret || def.file)) || (v && v.sensitive);
        return !secret && field.kind !== 'file' && JTF.fill.hasValue(field);
      }),
    );
  }

  /** The person's own answer in a box, as it shows it (`text`), to keep from a page that empties it. */
  const ownAnswer = (field, r, text = JTF.fill.currentValue(field)) =>
    keepsake(field, JTF.fields.val(text, { candidates: [text] }), r, { own: true });

  /** Before a document goes in: what the boxes hold that is not a fill's is kept too, from the page's reading of it. */
  function keepHeld({ fields, results }) {
    const yours = (f) => f.kind !== 'editor' && !keeper.has(f.el) && JTF.fill.hasValue(f);
    keepIn(fields.flatMap((f, i) => (yours(f) ? [ownAnswer(f, results[i])] : [])));
  }

  /** Where the person is on the page: the box with the focus and its caret. Returns a function that gives both back. */
  function holdFocus() {
    const at = document.hasFocus() ? JTF.dom.deepActiveElement(document) : null;
    if (!at || at === document.body || !at.focus) return () => {};
    const chosen = at.isContentEditable && getSelection().rangeCount ? getSelection().getRangeAt(0).cloneRange() : null;
    return (field) => {
      const now = JTF.dom.deepActiveElement(document);
      // Gone from it by our own doing only: a box they went into meanwhile keeps them.
      if (now === at || !at.isConnected || (now && now !== document.body && !isOneOf(now, field))) return;
      at.focus({ preventScroll: true });
      if (!chosen) return; // a text box comes back with its caret where it was
      getSelection().removeAllRanges();
      getSelection().addRange(chosen);
    };
  }

  /**
   * A box the page drew again (Phenom, once it has your CV) with the answer JobToFill had put in it is still JobToFill's:
   * who filled it goes with it, and its outline.
   */
  function drawnAnew(e) {
    const { field } = e;
    const now = JTF.fill.currentValue(field);
    // (A country it showed only once it was drawn again is the fill's too.)
    const list = field.kind === 'select' || LIST_KINDS.has(field.kind);
    const same = sameAnswer(now, e.shows) || (list && JTF.fill.agrees(field, e.v));
    if (e.own || !now || !same) return;
    if (e.ai) state.aiFilled.set(field.el, now);
    else state.leftBy.set(field.el, now);
    const boxes = TICKS.has(field.kind) ? membersOf(field).filter(isTicked) : [field.el];
    applyHighlights(boxes, e.ai ? 'ai' : false, state.settings);
  }

  /** Put an answer the page emptied back into its box (keeper): true once it is in. Undo takes it back with the fill. */
  async function putBack(e) {
    const { field, v } = e;
    const settings = state.settings || {};
    const was = state.filling;
    const history = [];
    const opts = { overwrite: false, comboboxes: settings.comboboxes !== false, history };
    state.filling = true;
    const started = Date.now();
    const giveBack = holdFocus();
    let res = { status: 'failed' };
    try {
      if (e.ticked) {
        const words = choicesOf(field);
        const targets = membersOf(field).filter((_, i) => e.ticked.includes(words[i]));
        history.push(JTF.fill.snapshot(field));
        if (targets.length && (await JTF.fill.repair(field, v, { targets }, opts)).ok)
          res = { status: 'filled', target: targets[0], targets };
      } else {
        res = await JTF.fill.apply(field, v, opts);
        if (field.kind === 'file' && res.status === 'filled') noteSent(field, e.type, v);
        // Read back once: a page that undoes what a script sets gets it typed the next way.
        if (res.status === 'filled' && res.check) {
          await new Promise((resolve) => setTimeout(resolve, 150));
          await JTF.fill.repair(field, v, res.check, opts);
        }
      }
    } catch (err) {
      /* the box went away meanwhile: the next look finds it again */
    } finally {
      giveBack(field);
      state.filling = was;
    }
    const ok = JTF.fill.hasValue(field);
    traceStep(
      field,
      { type: e.type },
      v,
      { status: ok ? 'restored' : res.status, reason: res.reason },
      started,
      'put back',
    );
    if (!ok) return false;
    if (e.own) return true;
    remember(history);
    const holds = JTF.fill.currentValue(field);
    state.filledValues.set(field.el, holds);
    state.userEdits.delete(field.el);
    if (e.ai) state.aiFilled.set(field.el, holds);
    else state.leftBy.set(field.el, holds);
    state.outcomes.set(field.el, { ...state.outcomes.get(field.el), state: 'filled', type: e.type, label: e.label });
    applyHighlights(boxesLit(res, field), e.ai, settings);
    return true;
  }

  /** Boxes left empty by the page: outlined in red, and said, each with why (the background knows whether a run's card is up). */
  function givenUp(list) {
    for (const e of list) state.outcomes.set(e.field.el, { state: 'failed', type: e.type, label: e.label });
    applyHighlights(
      list.map((e) => e.field.el),
      'check',
      state.settings,
    );
    send({ type: 'jtf:emptied', fields: list.map((e) => ({ question: e.says, why: e.given })) });
  }

  /** Can a box be written to? `off`: or could it, were it switched on? */
  const canWrite = ({ el, kind }, off) => JTF.dom.isUsable(el, kind === 'checkboxes' ? 'checkbox' : kind, off);
  // The form's own changes, followed only while its boxes are watched.
  let formWatch = null;
  const keeper = JTF.keep.create({
    scan: () => scan(state.profile),
    holds: (field) => JTF.fill.hasValue(field),
    open: (field) =>
      canWrite(field) &&
      // A list of states has none to choose from until its country is in.
      !(field.kind === 'select' && !JTF.dom.selectOptions(field.el).some((o) => o.value && !o.disabled)),
    shown: (field) => canWrite(field, true),
    yours: yoursNow,
    typed: typedSince,
    typing: atIt,
    place: () => location.pathname,
    now: () => performance.now(),
    busy: () => state.filling,
    turn: (fn) => serial(fn)(),
    quiet: () => settle(2500, 400),
    moved() {
      if (!formWatch) formWatch = createStructuralWatcher([]);
      else if (!formWatch.isDirty()) return false;
      formWatch.reset();
      return true;
    },
    rest() {
      if (formWatch) formWatch.disconnect();
      formWatch = null;
    },
    put: putBack,
    anew: drawnAnew,
    left: givenUp,
  });
  followPerson();
  JTF.flow.followSignins(() => accountScan(), send);

  /* ------------------------------------------------------- check and fix */

  // What the person typed or picked themselves (a trusted input or change event), with what it left there: a fix never
  // writes over it. JobToFill's own typing is trusted too; a box still as JobToFill last left it is its own.
  const touched = new WeakMap();
  const touchedAt = new WeakMap();
  const lastEdit = new WeakMap();
  const targetOf = (e) => (e.composedPath ? e.composedPath()[0] : e.target);
  for (const type of ['input', 'change'])
    document.addEventListener(
      type,
      (e) => {
        const target = targetOf(e);
        if (e.isTrusted && target && target.nodeType === 1) {
          touched.set(target, JTF.fill.valueIn(target));
          touchedAt.set(target, e.timeStamp);
          if (!state.filling) lastEdit.set(target, e.timeStamp);
          if (target.type === 'file') for (const f of target.files || []) yourFiles.add(f.name);
        }
      },
      true,
    );
  document.addEventListener(
    'drop',
    (e) => {
      if (e.isTrusted) for (const f of (e.dataTransfer && e.dataTransfer.files) || []) yourFiles.add(f.name);
    },
    true,
  );
  const typedByYou = (el) => touched.has(el) && !JTF.fill.wroteIt(el, touched.get(el));
  // A trusted edit can land while we are filling a later field. The changed value belongs
  // to the applicant, even if they cleared the box. A site resetting it fires no such edit.
  const corrected = (field) =>
    (field.members || [field.el]).some((el) => typedByYou(el) && touched.get(el) === JTF.fill.valueIn(el));
  // field -> { message, value }: the page's message a fix answered, and what it wrote. A page that says so only when
  // its step is sent (Workday's server) still shows the message until then: that field waits for its verdict.
  let answered = new WeakMap();
  // field -> the ways of writing its value tried against the page's messages, so each round tries the next one.
  const tried = new WeakMap();
  // Lists whose list before them was chosen again so the page would draw their options (see problems).
  const redrawn = new WeakSet();

  /**
   * The same answer, whatever the page made of its spaces and signs ("+44 7700 900123" shown as "+447700900123"), or a
   * number's dial code (TransMarket's "7700 900123", shown as "07700 900123" once its country was in)?
   */
  function sameAnswer(a, b) {
    const bare = (t) => U.normalize(t).replace(/ /g, '');
    const [x, y] = [bare(a), bare(b)];
    const phone = (t) => (/^[\d\s()+.-]+$/.test(t) ? t.replace(/\D/g, '').replace(/^0+/, '') : '');
    const [short, long] = [phone(a || ''), phone(b || '')].sort((m, n) => m.length - n.length);
    return a === b || (!!x && x === y) || (short.length > 7 && long.length - short.length < 5 && long.endsWith(short));
  }

  /** Does the field hold what JobToFill put there (the rules or the AI), not changed since by the person? */
  function putInByUs(field) {
    const els = [field.el, ...(field.members || [])];
    if (els.some(typedByYou)) return false;
    const now = JTF.fill.currentValue(field);
    if (state.aiFilled.has(field.el)) return sameAnswer(state.aiFilled.get(field.el), now);
    if (answered.has(field.el)) return sameAnswer(answered.get(field.el).value, now);
    // Still what the rules left there (a later fill says "kept" for an earlier one's): anything else is someone else's.
    return state.leftBy.has(field.el) && sameAnswer(state.leftBy.get(field.el), now);
  }

  /** What the page says is wrong with a field: its own box's message, or one of its members' (a group). */
  function complaintOf(field) {
    for (const el of [field.el, ...(field.members || [])]) {
      const said = JTF.fill.problemOf(el);
      if (said) return said;
    }
    return '';
  }

  // "Unable to upload resume. Choose another." (Phenom, under its row of tiles), "cv.pdf failed to upload" (Ashby, in a
  // corner of the page), "There was an error uploading your file"; not "Unable to upload your CV? E-mail us" or "If the
  // upload failed, …".
  const NOT_TAKEN =
    /^(?:error |sorry |we (?:are|were) )*(?:unable to upload|failed to upload|upload (?:has )?failed|could(?:n t| not) upload)\b|^(?:oops |sorry )*(?:(?:there was )?an? (?:error|problem) (?:occurred )?|error |something went wrong )(?:while |when |with )?(?:uploading|(?:your|the) (?:file )?upload)\b|\b(?:failed to upload|could(?:n t| not) be uploaded)$/;

  // …and in the upload's own box, in whatever language the form's maker speaks: Tally's "Oups, nous n'avons pas pu
  // joindre le serveur. Veuillez réessayer.", BambooHR's "Please try uploading again" under "No file selected", "Bitte
  // laden Sie die Datei erneut hoch". Never a hint for if it should: "If your upload fails, please try again".
  const TRY_AGAIN = new RegExp(
    `^(?!(?:if|should|in case|when|wenn|falls|sollten?|si|en cas|en caso|se|als|indien)\\b).*(?<!\\p{L})(?:${[
      'try (?:(?:to )?(?:re-?)?(?:upload|attach|add|send|submit)(?:t?ing)? (?:\\S+ ){0,4})?again|re-?try',
      '(?<=^|[.!:–-] )(?:please )?(?:re-?upload|upload) (?:it|(?:the|your) \\S+(?: \\S+)?) again|(?<=^|[.!:–-] )please re-?upload',
      '(?:erneut|noch einmal) versuchen|versuche(?:n sie)?,? (?:\\S+ ){0,3}(?:erneut|noch einmal|nochmals)',
      'laden sie (?:\\S+ ){1,4}(?:erneut|noch einmal|nochmals) hoch|r[ée]essaye[rz]',
      '(?:veuillez|essayez|merci) (?:\\S+ ){1,6}(?:à|de) nouveau|int[ée]nt[ae]lo|vuelv[ae] a intentar(?:lo)?',
      'intent[ae] (?:\\S+ ){1,5}de nuevo|riprova|probeer (?:het )?opnieuw',
    ].join('|')})(?!\\p{L})`,
    'iu',
  );

  // …or in the browser's own: Teamtailor's "TypeError: Failed to fetch" (Nordic Semiconductor, PKF Smith Cooper),
  // "Network Error", "Request failed with status code 500"; or, in German and French, that the upload failed.
  const NOT_SENT = new RegExp(
    `^(?:\\w*error: ?)?(?:${[
      'failed to fetch|load failed|network ?error\\b.*|request failed with status code \\d+',
      '(?:(?:der|das) )?(?:datei-?)?(?:upload|hochladen)\\b.{0,40} fehlgeschlagen|fehler beim (?:hochladen|upload)\\b.*',
      "(?:le )?(?:télé)?(?:chargement|versement)\\b.{0,40} a échoué|échec (?:du|de l[’']) ?(?:(?:télé)?(?:chargement|versement)|envoi)\\b.*",
    ].join('|')})[.!]?$`,
    'i',
  );

  /**
   * Is it in a place the page's own script calls an error's, out of sight until there is one: Teamtailor's
   * data-…-target="errorMsg" (“File is too big (12MB). Max filesize: 10MB.”, “Server responded with 500 code.”)?
   */
  const inErrorSpot = (el) =>
    [el, el.parentElement].some((n) =>
      Array.from((n || {}).attributes || []).some((a) => /^data-.+-target$/.test(a.name) && /^error/i.test(a.value)),
    );

  /**
   * What an upload is told by, where the page keeps its box apart: Jobvite's "Select" opens a popup at the end of the
   * page, and what it says of the file stands under the button (HNI's "Could not upload file.").
   */
  const uploadPlace = (field) => JTF.dom.uploadOpener(field.el) || field.el;

  /** The texts under an element, each with words in it. */
  function linesOf(root) {
    const out = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.data.trim()) out.push(n);
    return out;
  }

  /** Does a text say that a file didn't go? `own`: it stands in an upload's own box, where fewer words will do. */
  function turnsDown(n, own) {
    const text = n.data.trim();
    if (text.length > 160 || text.includes('?')) return false;
    // ("Unable to upload your CV, please email it to us" says what to do if, not that it was.)
    if (/,[^.]*\b(e-?mail|send|contact|call|post)\b/i.test(text)) return false;
    if (own && (TRY_AGAIN.test(text) || NOT_SENT.test(text) || inErrorSpot(n.parentElement))) return true;
    return /upload/i.test(text) && NOT_TAKEN.test(U.normalize(text));
  }

  /** What the page says of files it couldn't take, wherever it says it: upload box -> its words. */
  function refusedFiles(fields) {
    const said = new Map();
    const uploads = fields.filter((f) => f.kind === 'file');
    if (!uploads.length) return said;
    const boxes = uploads.map((f) => uploadBox(f.el));
    // (What stands where an upload's box was is about that one's file: see boxGone.)
    const gone = boxesGone().map(({ place }) => place);
    for (const n of linesOf(document.body)) {
      const text = n.data.trim();
      const own = boxes.some((b) => b && b.contains(n));
      if (!turnsDown(n, own) || gone.some((place) => place.contains(n))) continue;
      if (!JTF.dom.isVisible(n.parentElement)) continue;
      let box = n.parentElement;
      const holds = (f) => box.contains(uploadPlace(f));
      while (box && !box.querySelector('input[type="file"]') && !uploads.some(holds)) box = box.parentElement;
      const named = uploads.filter((f) => shownFiles(f).some((name) => text.includes(name)));
      const near = uploads.filter((f) => box && holds(f));
      const [about, other] = named.length ? named : near;
      if (about && !other) said.set(about.el, U.cleanLabel(text, 160));
    }
    return said;
  }

  let refusals = null;
  /** The same of the uploads last looked at, for the sheet: read once for all the rows it makes in one go. */
  function turnedDown() {
    if (!refusals) {
      refusals = refusedFiles([...stood.values()].flatMap(({ field }) => (field.el.isConnected ? field : [])));
      Promise.resolve().then(() => (refusals = null));
    }
    return refusals;
  }

  // "…and I do not agree to…": the other of two boxes, one of which is to be ticked.
  const plainly = (field) => U.normalize(JTF.matcher.questionText(field.desc)).replace(/\b(?:do not|don t|not) /g, '');

  /**
   * The other box of a pair that says yes and no to one thing (Thales' "Please select one option": "I agree to the
   * recruiter being assisted by an AI-enabled tool" and "I do not agree to…"), each marked required. Null for none.
   */
  function eitherOf(field, fields) {
    if (field.kind !== 'checkbox') return null;
    const said = plainly(field);
    const own = JTF.matcher.questionText(field.desc);
    return (
      fields.find(
        (f) => f !== field && f.kind === 'checkbox' && plainly(f) === said && JTF.matcher.questionText(f.desc) !== own,
      ) || null
    );
  }

  // An upload's own words for what goes in it: "Choose a File" and "2. Profile" (Pinpoint) say nothing of that.
  const NAMES_FILE =
    /\b(resume|cv|curriculum|lebenslauf|lettre|letter|transcripts?|documents?|portfolio|certificates?)\b/;
  // Words of a message that only says a box is required: nothing about what to write in it.
  const ONLY_REQUIRED =
    /^(error:?\s*)?(this field is required|required|the field .{1,80} is required and must have a value|please (fill in|complete) this field|(this field )?can(?:not|’t|'t) be (blank|empty)|marked invalid)\.?$/i;
  // "Please select at least 3 up to a maximum of 3" (Oxford Economics' teams).
  const AT_LEAST =
    /\b(?:select|choose|pick|tick)\b[^.?!]{0,60}?\b(?:at least|(?:a )?minimum(?: of)?|exactly) (\d|two|three|four|five)\b/;
  const COUNTS = { two: 2, three: 3, four: 4, five: 5 };

  /** Does a list or a row of tick boxes hold fewer choices than its question asks for? */
  function wantsMore(field) {
    if (field.kind !== 'checkboxes' && !field.desc.multiple) return false;
    const said = [JTF.matcher.questionText(field.desc), JTF.matcher.helpText(field.desc)].map(U.normalize).join(' ');
    const [, n] = AT_LEAST.exec(said) || [];
    return !!n && JTF.fill.choicesHeld(field) < (COUNTS[n] || +n);
  }

  /**
   * A field outlined as one to check that shows your answer after all (RBC's "Phone Device Type", blank for a moment
   * while Phenom drew it again): outlined as filled, and JobToFill's own.
   */
  function outlineRight(field, boxes, v, settings) {
    if (membersOf(field).some(typedByYou)) return;
    const now = JTF.fill.currentValue(field);
    const bare = (t) => U.normalize(t).replace(/ /g, '');
    const same = !v
      ? false
      : TEXT_LIKE.has(field.kind)
        ? JTF.matcher.textVariants(v, field.desc).some((t) => bare(t) === bare(now))
        : JTF.fill.agrees(field, v);
    if (!same && !putInByUs(field)) return;
    if (!state.aiFilled.has(field.el)) state.leftBy.set(field.el, now);
    applyHighlights(boxes, state.aiFilled.has(field.el) ? 'ai' : false, settings);
  }

  const TEXT_LIKE = new Set(['text', 'textarea', 'email', 'tel', 'url', 'number', 'search', 'date', 'editor']);

  /**
   * What stands between this frame's form and being sent, field by field: required boxes still empty, and boxes the
   * page turned down, with what it says ("Error: Phone Number must contain only numbers."). Each says who can put it
   * right: `fill` (the rules have its answer: a fill puts it in), `rules` (its value written the way the message
   * asks: with `payload.fix` that is done here and now), `ai` (a question the AI may answer, sent with the message and
   * the answer refused), `waiting` (answered since the page said so: its verdict comes when the step is sent) or
   * `yours` (what you typed, a question the AI is kept from, an upload). Plus the page's own error banners. Ids are
   * handed out as pendingQuestions' are, so the AI's answers come back to the same fields.
   */
  async function problems(payload) {
    const { profile, settings } = payload;
    const allow = (settings && settings.aiSensitive) || null;
    // Undo was pressed since the check began: what it put back stays put back.
    if (payload.since && state.undoneAt > payload.since) return { items: [], errors: [], rewrote: 0, undone: true };
    // The step was sent and turned down again: every message the page shows now is its verdict on what is there.
    if (payload.refused) answered = new WeakMap();
    // What the page emptied since goes back in first: what is said below is what the form holds.
    await keeper.restore();
    JTF.fill.clearOff();
    const rest = [];
    let found = await scanUnveiled(profile, rest);
    if (await uploadsIn(found)) found = await scanUnveiled(profile, (rest.splice(0), rest));
    const { fields, results, context } = found;
    Object.assign(context, aboutJob(payload));
    // Only a job application's questions go to the AI (never a checkout's or a sign-up page's), as with a fill's.
    const page = JTF.flow.analyze({ fields, results, context }, { applicationHosts: payload.applicationHosts });
    const forJob = !!aiScope({ fields, results, context }, page, settings);
    const history = [];
    const items = [];
    const refused = refusedFiles(fields);
    let rewrote = 0;
    try {
      for (let i = 0; i < fields.length && items.length < MAX_PENDING; i++) {
        const field = fields[i];
        const r = results[i];
        // A newsletter's or job alerts' own form under the application: sent without it, whatever it requires.
        if ((r && r.beside) || JTF.flow.inCaptcha(field.el)) continue;
        const type = (r && r.type) || null;
        const hidden = !JTF.dom.isVisible(field.el);
        if (hidden && !JTF.fill.onShow(field)) continue;
        const box = field.kind === 'file' ? uploadBox(field.el) : null;
        // An upload the page took and emptied its own box for (it lists the file, or sent it to be read) isn't empty.
        const empty = !JTF.fill.hasValue(field) && !(box && listing(field.el));
        const sending = empty && !!box && !refused.has(field.el) && stillSending(field, type);
        // (A hidden one emptied after its document went in took it, though it may not say so by name: only what the page
        // says of it counts then.)
        // (A star alone on “Address 2”, as Moorepay's form has on every label, asks nothing of an address with one line.)
        const spare = type === 'address.line2' && !field.el.required;
        const required = JTF.dom.isRequired(field) && !spare && !(box && hidden && tookUp(field, type));
        const said = refused.get(field.el) || complaintOf(field);
        // Squarepoint says "Enter a valid phone number" of the dial code and of the number after it: the number's to say.
        if (said && type === 'phone.countryCode' && !empty && fields[i + 1] && complaintOf(fields[i + 1]) === said)
          continue;
        // A box the page emptied and that can't be put back is said (each with why), though the page may not require it.
        const lost = empty && keeper.lost(field.el);
        const apart = field.kind === 'file' && !said && alone(field, r, results);
        const def = type ? JTF.fields.DEFS[type] : null;
        const right = !said && !empty && membersOf(field).filter(JTF.fill.inRed);
        if (right && right.length)
          outlineRight(field, right, fieldValue(field, r, profile, context, payload), settings);
        const short = !said && required && !empty && wantsMore(field);
        // An entry JobToFill made room for, without the school or employer it was made for: a box you never saw empty is
        // yours to finish or remove, required or not (Pinterest's list of schools, none of them your second).
        const half =
          empty &&
          /^(edu\.school|exp\.company)$/.test(type || '') &&
          state.rowsMade.has(`${type.slice(0, 3)}.${r.index || 0}`) &&
          /^(nomatch|failed)$/.test((state.outcomes.get(field.el) || {}).state || '');
        // The CV's box, left for the one written for this job: the page asks for a CV, whether it stars it or not
        // (Crédit Agricole's "Please upload a copy of your resume").
        const held = empty && !said && !sending && field.kind === 'file' && (payload.held || []).includes(type);
        if (!said && !(required && empty) && !lost && !short && !apart && !half && !held && !sending) continue;
        // One of the pair is all it takes, and the pair is said once.
        const pair = empty && eitherOf(field, fields);
        if (pair && (JTF.fill.hasValue(pair) || fields.indexOf(pair) < i)) continue;
        // Never a password's, a card's or a bank detail's: nothing below needs it.
        const value = empty || (def && def.secret) ? '' : U.cleanLabel(JTF.fill.currentValue(field), 300);
        // The AI's own answer, in a box that kept nothing of it: said to the AI with the question, and to you.
        const dropped = empty && state.aiFilled.has(field.el) ? JTF.fill.refusedIn(field.el) : '';
        const message =
          said && said !== 'marked invalid'
            ? said
            : dropped
              ? `The box kept nothing of “${U.cleanLabel(dropped, 60)}”: it may take only a number.`
              : '';
        const label = labelFor(field, r);
        const item = {
          label,
          question: calledIn(field, r, def),
          kind: field.kind,
          type,
          required,
          empty,
          message: message || (lost ? 'emptied' : empty ? 'required' : short ? 'unfinished' : 'turned down'),
          value,
          mine: !empty && putInByUs(field),
          fix: 'yours',
          why: lost || (apart ? 'apart' : short ? 'short' : pair ? 'either' : half && !required ? 'half' : ''),
        };
        if (apart) item.message = 'your CV without your letter';
        // (Nothing for a fill to put in, and nothing the page said.)
        if (held && !required && !item.why) {
          items.push({ ...item, message: 'held', held });
          continue;
        }
        if (item.why) {
          items.push(item);
          continue;
        }
        const done = answered.get(field.el);
        // Written again by a check (each way counted), and the page complains of it still.
        item.rewrites = (done && done.times) || 0;
        // What the rules' turn left it as: a list none of whose options was your answer is the AI's to try, not theirs
        // again ("Source" over Phenom's options, none of them "Trackr").
        const o = state.outcomes.get(field.el);
        const tried = o && o.type === type && !/^(kept|filled)$/.test(o.state) ? o.state : null;
        const before = i > 0 ? fields[i - 1] : null;
        const prevType = i > 0 && results[i - 1] ? results[i - 1].type : null;
        // A list the one before it draws, still without options (Phenom's "Source" under "How Did You Hear About
        // Us?": a change made elsewhere too soon after loses them): that one is chosen again, so the page draws them.
        if (
          payload.fix &&
          empty &&
          field.kind === 'select' &&
          before &&
          before.kind === 'select' &&
          !redrawn.has(field.el) &&
          JTF.fill.hasValue(before) &&
          putInByUs(before) &&
          !(field.desc.options || []).some((o) => !JTF.matcher.isPlaceholder(U.normalize(o.text)))
        ) {
          redrawn.add(field.el);
          before.el.dispatchEvent(new Event('input', { bubbles: true }));
          before.el.dispatchEvent(new Event('change', { bubbles: true }));
          await new Promise((resolve) => setTimeout(resolve, 800));
          rewrote++;
          item.fix = 'waiting';
          items.push(item);
          continue;
        }
        if (done && !empty && done.value === JTF.fill.currentValue(field) && done.message === said) {
          // Answered since the page said so: its verdict comes when the step is sent again.
          item.fix = 'waiting';
        } else if (!empty && message && ONLY_REQUIRED.test(message.trim())) {
          // "This field is required" said of a box that holds something now: about the box as it was, not this value.
          item.fix = 'waiting';
        } else if (!empty && !item.mine) {
          item.why = byHand(field) ? 'typed' : 'there';
        } else if (field.kind === 'file' || (def && def.file)) {
          // "Upload failed. Please try again." (Pinpoint): once more, then it is said.
          // (Crédit Agricole's page marks the box invalid, with no word of why.)
          const unsent = empty && !!said && timesGiven(field, type) >= 2;
          item.fix = empty && def && !unsent && !sending ? 'fill' : 'yours';
          item.why = !empty ? 'upload' : sending ? 'sending' : unsent ? 'unsent' : def ? '' : 'attach';
        } else if (def && def.secret) {
          item.why = 'secret';
        } else {
          // The rules first: the profile's answer, written the way the page asks, or put in where the box is empty.
          const v =
            (type && def ? fieldValue(field, r, profile, context, payload) : null) ||
            (empty ? spareAt(i, { fields, results }, profile, context) : null);
          const text = v && TEXT_LIKE.has(field.kind) ? nextWay(field, v, message, value, !!payload.fix) : '';
          if (!empty && text) {
            item.fix = 'rules';
            if (payload.fix) {
              const res = await JTF.fill.rewrite(field, text, { history });
              traceStep(field, r, v, res, Date.now(), 'fix');
              if (res.status === 'filled') {
                rewrote++;
                item.rewrites++;
                answered.set(field.el, {
                  message: said,
                  value: JTF.fill.currentValue(field),
                  times: item.rewrites,
                });
                state.leftBy.set(field.el, JTF.fill.currentValue(field));
                state.outcomes.set(field.el, { state: 'filled', type, label: item.label });
                keepIn([keepsake(field, JTF.fields.val(text), r)]);
                if (settings && settings.highlight !== false) JTF.fill.highlight(field.el);
                item.fix = 'waiting';
              }
            }
          } else if (empty && v && !(def && (def.consent || def.leave)) && !/^(nomatch|failed)$/.test(tried || ''))
            item.fix = 'fill';
          if (item.fix === 'yours') {
            // The AI is asked about an empty box, or about its own answer the page turned down: never about a value
            // the rules put in from your profile (your legal answers, a contact detail), which stays the rules' own.
            const missed = empty && state.missed.has(field.el);
            const ownAnswer = forJob && state.aiFilled.has(field.el) && item.mine;
            const open =
              forJob &&
              (empty || ownAnswer) &&
              !missed &&
              JTF.decide.forAi(field.desc, r, profile, context, prevType, null, allow, tried);
            const asked = open && takesAnswer(JTF.decide.aiItem(field.desc, open.guess), tried) ? open : null;
            if (asked || ownAnswer) {
              item.fix = 'ai';
              const follows = askedBefore({ fields, results }, i, allow);
              item.ai = aiQuestion(field, r, asked, { said, message, value, follows, required });
            } else if (!empty) item.why = 'rules';
            else if (missed || (open && !asked)) item.why = half ? 'half' : 'nomatch';
            else item.why = whyLeft(field, r, def, profile, context, payload);
          }
        }
        items.push(item);
      }
    } finally {
      remember(history);
    }
    items.push(...foldedSections(rest, fields));
    outlineChips(settings);
    for (const gone of boxesGone()) if (gone.sending || gone.said) items.push(uploadGone(gone));
    const errors = JTF.flow.pageErrors ? JTF.flow.pageErrors() : [];
    const now = JTF.flow.standing({ fields, results, context });
    return {
      ...{ items, errors, rewrote, notes: [...state.standsStill, ...lacking()], ...now },
      ...{ veiled: underVeil(found, rest), undoable: state.history.length > 0 },
    };
  }

  /**
   * What a field is called in the list of what is left. A language entry's "Reading", "Speaking" and "Writing" by their
   * language: “How well you know French”. An upload by what goes in it, not its button's "Choose a File", the file it
   * couldn't take, nor the heading over it (RBC's "Upload options To make applying fast and easy, we don’t require a cover
   * letter…", of a CV); its question may say what to call the file (Solomon Partners' "…_School Transcript.pdf").
   */
  function calledIn(field, r, def) {
    const asking = r && r.language ? labelFor(field, r) : askingIn(field, r);
    const says = NAMES_FILE.test(U.normalize(asking).replace(/^upload options.*/, ''));
    const holds = FILE_NAME.test(asking) && !SPEAKS_OF_FILE.test(asking);
    return def && def.file && (holds || !says) ? def.label : asking;
  }

  /** An upload whose box the page took away and whose file it is still sending, or couldn't, as problems() lists it. */
  function uploadGone({ field, r, said }) {
    const type = (r && r.type) || null;
    const question = calledIn(field, r, type ? JTF.fields.DEFS[type] : null);
    const at = { label: labelFor(field, r), question, kind: 'file', type, required: !!field.desc.required };
    return {
      ...at,
      empty: true,
      value: '',
      message: said || 'required',
      fix: 'yours',
      why: said ? 'unsent' : 'sending',
    };
  }

  const HEADS = ':is(h1, h2, h3, h4, h5, h6, legend, button, [role="button"], [role="heading"])';
  // What opens a part of the form you may do without: "Add a referee", "Or enter it manually", "+ Another job".
  const OPTIONAL =
    /^\W*(add|another|new|create|edit|change|or|enter|type|paste|use|i)\b|^\s*\+|\+\s*$|\bmanual(ly)?\b/i;

  /**
   * Sections of this form that are folded shut with required questions in them, still empty: they aren't filled blind,
   * so they are said, by their headings ("2. Your address"). Not what an answer, a tab or a menu shows, nor a step
   * whose heading can't be pressed yet. `rest`: the page's controls that are no fields (JTF.dom.collect).
   */
  function foldedSections(rest, fields) {
    const forms = new Set(fields.map((f) => JTF.dom.closestAcross(f.el, 'form')));
    const said = new Map();
    for (const { el, kind, box, by } of rest) {
      if (!box || !kind || said.has(box) || (by && by.field)) continue;
      // The page says what opens it, or it is folded to nothing under its heading.
      const before = box.previousElementSibling;
      const folded = !by && box !== el && !JTF.dom.lurks(el) && box === JTF.dom.clippedBy(el);
      const head = by ? by.el : folded && before && (before.matches(HEADS) ? before : before.querySelector(HEADS));
      if (!head || !JTF.dom.inSight(head) || !forms.has(JTF.dom.closestAcross(el, 'form'))) continue;
      if (by && !head.matches('summary, [aria-expanded="false"]')) continue;
      if (head.matches(':disabled, [aria-disabled="true"], [aria-haspopup], [role="tab"]')) continue;
      if (JTF.dom.closestAcross(box, 'dialog, [role="dialog"], [role="alertdialog"], [role="menu"], nav')) continue;
      const name = U.cleanLabel(JTF.dom.visibleText(head) || head.getAttribute('aria-label') || '', 80);
      const members =
        kind === 'radio' ? rest.flatMap((r) => (r.kind === kind && r.el.name === el.name ? r.el : [])) : [el];
      const field = { el, kind, members, desc: JTF.dom.describe(el, kind, members) };
      if (!name || OPTIONAL.test(name) || !JTF.dom.isRequired(field) || JTF.fill.hasValue(field)) continue;
      said.set(box, { label: name, question: name, kind: 'section', type: null, required: true, empty: true });
    }
    return [...said.values()].map((it) => ({ ...it, message: 'folded', value: '', fix: 'yours', why: 'folded' }));
  }

  // The kinds of question JobToFill leaves to you unless you let the AI answer them (Settings › Cover letters & AI).
  const KEPT_TYPES = /^(eeo\.|dob$|age$|compliance\.|health|adjustments)/;
  const GRADES = /^edu\.(gpa|gpaScale|classification|classAtLeast|equivalent)$/;

  /**
   * Why a field the rules and the AI both leave is yours: a code background.js puts into words (LEFT_WHY). "Your profile
   * has nothing for it" only when it hasn't: a postcode is no number (SMBC's "Zip Code"), a start date may be in none of
   * a list's periods (Pinterest's), and a referee's details are nobody's to know.
   */
  function whyLeft(field, r, def, profile, context, payload) {
    // What the rules said of it when they left it (decide.field): "London; New York", and an answer for each.
    const said = (state.outcomes.get(field.el) || {}).why;
    if (said) return said;
    const type = (r && r.type) || null;
    if (JTF.fill.figuresOnly(field.el)) return GRADES.test(type) ? 'grade' : 'digits';
    if (def && def.consent) return 'consent';
    if (type === 'optIn') return 'optin';
    if (type === 'securityCheck' || type === 'human') return 'human';
    if (type === 'referee') return 'referee';
    if (!def) return 'unknown';
    const nomatch = (state.outcomes.get(field.el) || {}).state === 'nomatch';
    // (Your profile does say whether a parent has a degree, and Markel's list wants to know which: no setting's doing.)
    if (KEPT_TYPES.test(type)) return nomatch ? noMatch(type) : 'kept';
    if (GRADES.test(type)) {
      // "What Masters degree qualification were you awarded?" (Marshall Wace), of someone with none.
      const asks = U.normalize(JTF.matcher.questionText(field.desc));
      if (!JTF.fields.uploadApplies('file.transcript', profile, asks))
        return JTF.dom.isRequired(field) ? 'degree' : 'nodegree';
      // A grade is never converted from one system to another (a 2:1 is no GPA).
      if ((profile.education || []).some((e) => !U.isBlank(e.gpa) || !U.isBlank(e.classification))) return 'grade';
    }
    if (nomatch) return noMatch(type);
    // The profile's answer, were this a box that took anything.
    const open = { ...field.desc, kind: 'text', inputType: 'text', options: null, maxLength: 0 };
    if (!fieldValue({ ...field, kind: 'text', desc: open }, r, profile, context, payload)) return 'missing';
    return LIST_KINDS.has(field.kind) || field.desc.options ? 'nomatch' : field.kind === 'number' ? 'digits' : 'fill';
  }

  /**
   * Why a list without your answer is empty: a citizenship or visa isn't one to choose the nearest of (General Matter's "US
   * Citizen, Lawful Permanent Resident, or Qualifying Asylee", for someone British).
   */
  const noMatch = (type) => (type === 'job.statusHeld' ? 'untrue' : 'nomatch');

  /** Did a person put in what this field holds, rather than the page? A list or a dial code alone doesn't tell. */
  function byHand(field) {
    const { el, kind } = field;
    return (
      putInBy(field) === 'you' ||
      membersOf(field).some(JTF.fill.editedByHand) ||
      (TEXT_LIKE.has(kind) && el.value !== el.defaultValue)
    );
  }

  /** Why a field is empty, for the sheet: a code LEFT_WHY words, '' when a fill would put your answer in (`has`). */
  function whyEmpty(field, r, def, has, { context, payload }) {
    const was = (state.outcomes.get(field.el) || {}).state;
    const lost = keeper.lost(field.el);
    if (lost) return lost;
    if (JTF.fill.figuresOnly(field.el)) return GRADES.test((r && r.type) || '') ? 'grade' : 'digits';
    if (field.kind === 'file' && stillSending(field, r && r.type)) return 'sending';
    // Left for the one written for this job: a fill leaves it, whatever your profile has.
    if ((payload.held || []).includes(r && r.type)) return payload.heldWhy;
    if (was === 'failed' || was === 'nomatch')
      return field.kind === 'file' ? 'upload' : was === 'failed' ? 'fill' : noMatch(r && r.type);
    return has ? '' : whyLeft(field, r, def, payload.profile, context, payload);
  }

  /** The profile's value for a field the rules recognised, as a fill works it out (null when there is none). */
  function fieldValue(field, r, profile, context, payload) {
    try {
      const extra = { secrets: null, consents: !!(payload.settings && payload.settings.consents) };
      const followed = r.followsField ? JTF.fill.currentValue(r.followsField) : null;
      const d = JTF.decide.field(field.desc, r, profile, context, { ctx: extra, followed });
      return d.action === 'fill' ? d.value : null;
    } catch (err) {
      return null;
    }
  }

  /** "N/A" for a starred box about a case that isn't yours (decide.spare), by what the list it hangs on holds now. */
  function spareAt(i, { fields, results }, profile, context) {
    const on = JTF.decide.conditionOn(results[i], i);
    const before = fields[on] ? JTF.decide.beforeOf(fields[on].desc, JTF.fill.currentValue(fields[on])) : null;
    return JTF.decide.spare(fields[i].desc, results[i], before, profile, context);
  }

  /** The next way of writing `v` that the page's message asks for and no fix has tried on this field yet. */
  function nextWay(field, v, message, value, commit) {
    const seen = tried.get(field.el) || new Set();
    tried.set(field.el, seen);
    if (commit) seen.add(value);
    const ways = JTF.matcher.messageVariants(v, field.desc, message, value).filter((t) => !seen.has(t) && t !== value);
    // A message that names nothing a way of writing could meet ("marked invalid"): the next way, three at most.
    if (!ways.length || (!message && seen.size > 3)) return '';
    // Only a way that will be written is used up: a look that doesn't fix leaves them all.
    if (commit) seen.add(ways[0]);
    return ways[0];
  }

  /** A field the page turned down, as a question for the AI: what it asks, what the page said, what it refused. */
  function aiQuestion(field, r, asked, { said, message, value, follows, required }) {
    const item = JTF.decide.aiItem(field.desc, asked ? asked.guess : null, r && r.language);
    const id = `${RUN}-${++state.asked}`;
    awaitAnswer(id, field, item);
    for (const key of state.pending.keys()) {
      if (state.pending.size <= KEPT_PENDING) break;
      state.pending.delete(key);
    }
    return {
      id,
      ...item,
      type: (!(asked && asked.misread) && r && r.type) || null,
      required: required || !!message,
      // Only a message that says something about what to write: "is required" is in `required` already.
      pageError: message && !ONLY_REQUIRED.test(message.trim()) ? message : '',
      rejected: value || '',
      overwrite: !!value,
      // What the page said, word for word, so the field waits for its verdict once answered (see `answered`).
      said: said || '',
      follows,
    };
  }

  /**
   * The empty boxes out of sight, where a page draws its next part once they are seen (a question behind a marker, a
   * placeholder, a list that loads more as you go): the outermost of each, with what would bring it into view, itself
   * and any panel around it that scrolls on its own, each by so many pixels up or down.
   */
  function undrawn() {
    const bare = (el) =>
      !el.textContent.trim() &&
      !el.querySelector('input, select, textarea, button, a, img, svg, iframe, video, canvas');
    const out = new Map();
    for (const leaf of document.querySelectorAll('div, section, article, li, ul, ol, p')) {
      if (leaf.childElementCount || !bare(leaf)) continue;
      let el = leaf;
      while (el.parentElement && el.parentElement !== document.body && bare(el.parentElement)) el = el.parentElement;
      // A field's empty error line (role="alert") waits for something to say, not to be seen.
      if (out.has(el) || isFormRelevant(el) || !el.getClientRects().length) continue;
      const moves = [];
      for (let at = el, n = el.parentElement; at; n = n && n.parentElement) {
        const page = !n || n === document.body;
        if (!page && (n.scrollHeight <= n.clientHeight || !/(auto|scroll)/.test(getComputedStyle(n).overflowY)))
          continue;
        const box = at.getBoundingClientRect();
        const { top, bottom } = page ? { top: 0, bottom: innerHeight } : n.getBoundingClientRect();
        if (box.top >= bottom || box.bottom <= top) moves.push([at, (top + bottom - box.top - box.bottom) / 2]);
        at = page ? null : n;
      }
      if (moves.length) out.set(el, moves);
    }
    return out;
  }

  /**
   * Have the page draw what it only draws once it is scrolled to, with nothing to see: each empty box out of sight
   * (undrawn) is moved into view for a moment, itself unseen, and the page left where it is. No such box, no wait; one
   * with a placeholder's height that stays empty is scrolled to, for a page that listens for the scrolling, then all is
   * back where it was. A frame the browser loads only once it is near is loaded now. { grew }: how many more fields
   * there are after it.
   */
  async function sweep() {
    const count = () => JTF.dom.collect(document).length;
    const before = count();
    let drew = false;
    const unread = (f) => f.src && f.contentDocument && f.contentDocument.URL === 'about:blank' && JTF.dom.isVisible(f);
    const later = Array.from(document.querySelectorAll('iframe[loading="lazy"]')).filter(unread);
    const loaded = later.map((f) => new Promise((resolve) => f.addEventListener('load', resolve, { once: true })));
    for (const f of later) f.loading = 'eager';
    const watcher = createStructuralWatcher([]);
    try {
      for (let n = 0; n < 30; n++) {
        const moves = new Map([...undrawn().values()].flat());
        if (!moves.size) break;
        const styles = Array.from(moves, ([el, by]) => {
          const { opacity, transition, translate, pointerEvents } = el.style;
          Object.assign(el.style, { opacity: 0, transition: 'none', translate: `0 ${by}px`, pointerEvents: 'none' });
          return [el, { opacity, transition, translate, pointerEvents }];
        });
        const seen = await watcher.settle(3000, 200, { initialWait: 150 });
        for (const [el, was] of styles) Object.assign(el.style, was);
        if (!seen) break;
        drew = true;
      }
      const waiting = Array.from(undrawn().keys()).filter((el) => el.offsetHeight >= 80 && el.offsetWidth >= 200);
      for (const el of waiting.slice(0, 6)) {
        const at = [];
        for (let n = el.parentElement; n; n = n.parentElement) at.push([n, n.scrollTop]);
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        drew = (await watcher.settle(1500, 150, { initialWait: 150 })) || drew;
        for (const [n, top] of at) if (n.scrollTop !== top) n.scrollTo({ top, behavior: 'instant' });
      }
      if (later.length) await Promise.race([Promise.all(loaded), new Promise((resolve) => setTimeout(resolve, 2000))]);
    } finally {
      watcher.disconnect();
    }
    return { grew: drew ? count() - before : 0 };
  }

  /* ---------------------------------------------------------------- learn */

  // Types and sensitive questions Learn must never capture into profile patches or custom answers.
  // (Having applied or worked here before is true of this employer, and your profile's answer is for every other.)
  const LEARN_EXCLUDED_TYPE =
    /^(account\.|cc\.|file\.|consent\.|optIn|page\.|referee\.|human$|coverLetter$|billing\.sameAsShipping$|compliance\.previously)/;
  const LEARN_SENSITIVE_Q =
    /\b(password|passcode|pin\b|otp|one[- ]time|verification code|2fa|mfa|credit card|debit card|card number|cvv|cvc|csc|security code|expir(?:y|ation)|routing number|iban|swift|sort code|account number|ssn|social security|national insurance|passport number|tax id|tin\b|ein\b|driver'?s? licen[cs]e|secret|token)\b/i;
  const LEARN_SENSITIVE_CUSTOM_Q =
    /\b(gender|race|ethnicity|disability|veteran|sexual orientation|pronouns|criminal|conviction|felony|medical|health condition)\b/i;
  const LEARN_CONSENT_CHECKBOX_Q =
    /\b(agree|accept|consent|terms|privacy|policy|newsletter|marketing|offers|promot|updates|sms|whatsapp|email me|text me|save my info|remember me|keep me signed)\b/i;

  function isHostSpecificOrEssay(question, value, host) {
    if (String(value || '').trim().length > 160) return true;
    if (
      /\b(why do you want|why are you interested|cover letter|tell us about|additional comments|order notes|delivery instructions|special instructions|message to)\b/i.test(
        question,
      )
    )
      return true;
    const brand = String(host || '')
      .replace(/^www\./i, '')
      .split('.')[0];
    if (brand && brand.length >= 4 && !/^(localhost|127|jobs|careers|apply|boards|forms)$/.test(brand)) {
      const re = new RegExp(`\\b${brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (re.test(question) || re.test(String(value || ''))) return true;
    }
    return false;
  }

  /**
   * Suggest profile fills, profile updates and custom answers from what is on this page (zero storage writes).
   * Strictly excludes secrets, credentials, payment fields, consents, opt-ins, uploads, referees and OTP boxes.
   */
  function learn(payload) {
    const { profile } = payload;
    const { fields, results } = scan(profile);
    const host = location.hostname;
    const profileFill = [];
    const profileUpdate = [];
    const customAnswers = [];
    let skippedSensitive = 0;
    const seen = new Set();
    fields.forEach((field, i) => {
      if (field.kind === 'file') return;
      const r = results[i];
      const def = r && r.type ? JTF.fields.DEFS[r.type] : null;
      const value = JTF.fill.currentValue(field);
      if (field.kind === 'password' || isSensitiveControl(field.el)) {
        if (!U.isBlank(value)) skippedSensitive++;
        return;
      }
      if (U.isBlank(value) || value.length > 4000) return;
      if (
        (r && r.type && LEARN_EXCLUDED_TYPE.test(r.type)) ||
        (def && (def.secret || def.file || def.consent)) ||
        (r && r.otherPerson)
      ) {
        if ((r && r.type && /^(account\.|cc\.)/.test(r.type)) || (def && def.secret)) skippedSensitive++;
        return;
      }
      // The AI's answers are kept for this application already, and often name this employer: not custom answers.
      if (state.aiFilled.get(field.el) === value) return;
      const question = JTF.matcher.questionText(field.desc);
      if (LEARN_SENSITIVE_Q.test(question)) {
        skippedSensitive++;
        return;
      }
      const edited = state.userEdits.has(field.el);
      if (r && r.type === 'custom') {
        if (U.normalize(r.answer) !== U.normalize(value)) {
          const hostSpecific = isHostSpecificOrEssay(question, value, host);
          customAnswers.push({
            kind: 'custom',
            question,
            value,
            answer: value,
            replaces: r.answerId,
            suggestedScope: hostSpecific ? 'host' : 'any',
            host,
            checked: !hostSpecific,
            edited,
          });
        }
        return;
      }
      if (def) {
        if (JTF.fields.DATE_TYPES.has(r.type) || r.part) return;
        let path = def.path;
        if (!path && def.list && (profile[def.list] || [])[r.index || 0] && def.key !== 'current' && !def.derived)
          path = `${def.list}.${r.index || 0}.${def.key}`;
        if (!path) return;
        // A grade the profile holds another way is not one to learn: Accenture's "Other" for your GPA, or the 2:1 a
        // fill gave your "68%", never becomes your classification.
        if (JTF.fields.gradeHeld(r.type, profile, { question: U.normalize(question), index: r.index || 0 })) return;
        const existing = U.getPath(profile, path);
        // Where you heard, as a fill put it for a blank ("LinkedIn", "Online job board"), is nothing you chose.
        if (r.type === 'job.referralSource' && U.isBlank(existing) && state.filledValues.get(field.el) === value)
          return;
        if (U.isBlank(existing)) {
          if (seen.has('fill:' + path)) return;
          seen.add('fill:' + path);
          profileFill.push({ kind: 'profile', path, label: def.label, value, question, checked: true, edited });
        } else if (U.normalize(existing) !== U.normalize(value) && state.filledValues.get(field.el) !== value) {
          if (seen.has('upd:' + path)) return;
          seen.add('upd:' + path);
          profileUpdate.push({
            kind: 'profileUpdate',
            path,
            label: def.label,
            value,
            oldValue: String(existing),
            currentValue: String(existing),
            question,
            checked: false,
            edited,
          });
        }
        return;
      }
      if (!question || question.length < 3) return;
      // Private in whatever words, or the detail box of one that is ("NI no.", "Familienstand", "If yes, please explain").
      const follows = askedBefore({ fields, results }, i, null);
      const item = { ...JTF.decide.aiItem(field.desc), follows };
      const { kind, guided } = JTF.sensitive.kindOf(item);
      const agrees = LEARN_CONSENT_CHECKBOX_Q.test(question) || JTF.fields.consentsAbroad(question);
      if (kind === 'optin' || (field.kind === 'checkbox' && agrees)) return;
      // (Whether you hold a clearance or know someone there is asked again and again, and yours to save.)
      const saves = kind === 'legal' && !guided;
      if (LEARN_SENSITIVE_CUSTOM_Q.test(question) || (!saves && JTF.sensitive.isPrivate(item, value))) {
        skippedSensitive++;
        return;
      }
      if (state.filledValues.get(field.el) === value) return;
      const key = U.normalize(question);
      if (seen.has('custom:' + key)) return;
      seen.add('custom:' + key);
      const hostSpecific = isHostSpecificOrEssay(question, value, host);
      customAnswers.push({
        kind: 'custom',
        question,
        value,
        answer: value,
        suggestedScope: hostSpecific ? 'host' : 'any',
        host,
        // A yes or no about you that nothing here knows ("Do you have a police record?") may be private in words no list
        // has: it is offered, and yours to tick.
        checked: !hostSpecific && !JTF.sensitive.asksYesNo(question),
        edited,
      });
    });
    const items = [...profileFill, ...profileUpdate, ...customAnswers];
    return {
      url: location.href,
      host,
      profileFill,
      profileUpdate,
      customAnswers,
      skippedSensitive,
      items,
      suggestions: items,
    };
  }

  /* -------------------------------------------------------------- inspect */

  function inspect(payload) {
    if (state.overlay) {
      state.overlay.forEach((t) => t.remove());
      state.overlay = null;
      JTF.fill.clearHighlights();
      const scanned = payload && payload.profile ? scan(payload.profile) : null;
      return {
        on: false,
        formKind: scanned ? scanned.context.formKind || (scanned.context.jobContext ? 'job' : 'general') : null,
        pendingEditsCount: countPendingEdits(),
        emptyRequiredCount: scanned ? emptyRequired(scanned).length : 0,
      };
    }
    const { profile } = payload;
    const { fields, results, context } = scan(profile);
    Object.assign(context, aboutJob(payload));
    const statusOf = JTF.decide.preview(profile, context, payload);
    const { layer } = ui();
    state.overlay = [];
    let detected = 0;
    // A label by a field at the right edge stays on the page instead of widening it (a sideways scroll on a phone).
    const pageWidth = document.documentElement.scrollWidth;
    fields.forEach((field, i) => {
      const r = results[i];
      const def = r && r.type ? JTF.fields.DEFS[r.type] : null;
      let status = 'unknown';
      let text = '?  ' + (U.cleanLabel(JTF.matcher.questionText(field.desc), 28) || field.kind);
      if (def || r?.type === 'custom') {
        detected++;
        text = labelFor(field, r) + (r.index ? ` #${r.index + 1}` : '') + (r.part ? ` (${r.part})` : '');
        status = statusOf(field.desc, r, i);
      }
      const target = field.kind === 'radio' || field.kind === 'checkboxes' ? field.members[0] : field.el;
      const anchor = JTF.dom.isVisible(target, { ignoreOpacity: true }) ? target : target.parentElement || target;
      const rect = anchor.getBoundingClientRect();
      const tag = make('div', STYLES.tag, text);
      Object.assign(tag.style, {
        background: TAG_COLORS[status],
        left: Math.max(0, rect.left + scrollX) + 'px',
        top: Math.max(0, rect.top + scrollY - 17) + 'px',
      });
      layer.append(tag);
      state.overlay.push(tag);
    });
    // All read, then all moved: one layout, however many fields.
    const widths = state.overlay.map((tag) => tag.offsetWidth);
    state.overlay.forEach((tag, i) => {
      const over = parseFloat(tag.style.left) + widths[i] - pageWidth;
      if (over > 0) tag.style.left = Math.max(0, parseFloat(tag.style.left) - over) + 'px';
    });
    return {
      on: true,
      detected,
      total: fields.length,
      formKind: context.formKind || (context.jobContext ? 'job' : 'general'),
      pendingEditsCount: countPendingEdits(),
      emptyRequiredCount: emptyRequired({ fields, results }).length,
    };
  }

  /** Scroll to and flash the next unfilled visible required field in this frame, cycling through them. */
  function jumpNextRequired(payload) {
    if (place) place.yours = true;
    const scanned = scan((payload && payload.profile) || state.profile || null);
    const missing = emptyRequired(scanned);
    if (!missing.length) {
      state.requiredCursor = 0;
      return { ok: false, remaining: 0, label: '' };
    }
    const idx = state.requiredCursor % missing.length;
    state.requiredCursor = (idx + 1) % missing.length;
    const field = missing[idx];
    const target = field.kind === 'radio' || field.kind === 'checkboxes' ? field.members[0] : field.el;
    if (typeof JTF.fill.scrollAndFlash === 'function') {
      JTF.fill.scrollAndFlash(target);
    } else if (target) {
      try {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch (err) {
        if (target.scrollIntoView) target.scrollIntoView();
      }
      if (target.style) {
        const prev = target.style.outline;
        const prevOffset = target.style.outlineOffset;
        target.setAttribute('data-jtf-hl', '1');
        target.style.outline = '2px solid #7c3aed';
        target.style.outlineOffset = '2px';
        setTimeout(() => {
          target.style.outline = prev;
          target.style.outlineOffset = prevOffset;
        }, 1600);
      }
    }
    if (target) {
      try {
        if (typeof target.focus === 'function') target.focus({ preventScroll: true });
      } catch (err) {
        /* unfocusable */
      }
    }
    const label = U.cleanLabel(JTF.matcher.questionText(field.desc), 60) || field.kind;
    return { ok: true, label, remaining: missing.length };
  }

  /* ------------------------------------------------- single-field inserts */

  function fieldForElement(el) {
    if (!el || el === document.body) return null;
    const kind = JTF.dom.kindOf(el);
    if (!kind) return null;
    return { el, kind, members: [el], desc: JTF.dom.describe(el, kind, [el]) };
  }

  function resolveFallbackInsert(type, profile) {
    if (!profile) return null;
    const p = profile.personal || {};
    const b = profile.billing || {};
    if (type === 'account.username') {
      const u = p.username || (profile.account && profile.account.username) || '';
      return u ? JTF.fields.val(u) : null;
    }
    if (type === 'name.display') {
      const d = p.displayName || p.preferredName || [p.firstName, p.lastName].filter(Boolean).join(' ');
      return d ? JTF.fields.val(d) : null;
    }
    if (type === 'personal.organization') {
      const org = p.organization || p.company || ((profile.experience || [])[0] && profile.experience[0].company) || '';
      return org ? JTF.fields.val(org) : null;
    }
    if (type === 'billing.address') {
      const parts = [b.line1, b.line2, b.city, b.state, b.postalCode, b.country].filter(Boolean);
      return parts.length ? JTF.fields.val(parts.join(', ')) : null;
    }
    return null;
  }

  const FALLBACK_INSERT_LABELS = {
    'account.username': 'Username',
    'name.display': 'Display name',
    'personal.organization': 'Organisation',
    'billing.address': 'Billing address',
  };

  /** Context menu "Insert …": put one profile value into the focused field. */
  async function fillActive(type, payload) {
    const field = fieldForElement(JTF.dom.deepActiveElement(document));
    if (!field) return { ok: false, reason: 'no field' };
    const v =
      (JTF.fields.DEFS[type]
        ? JTF.fields.resolve(type, payload.profile, { index: 0, kind: field.kind, jobContext: true })
        : null) || resolveFallbackInsert(type, payload.profile);
    if (!v) {
      const label = JTF.fields.DEFS[type] ? JTF.fields.labelOf(type) : FALLBACK_INSERT_LABELS[type] || type;
      toast(`Your profile has no ${label} yet.`);
      return { ok: false, reason: 'missing' };
    }
    const history = [];
    state.filling = true;
    try {
      const res = await JTF.fill.apply(field, v, { overwrite: true, comboboxes: true, history });
      if (res.status === 'filled') {
        const placed = JTF.fill.currentValue(field) || v.text;
        if (!isSensitiveControl(field.el)) state.filledValues.set(field.el, placed);
        state.userEdits.delete(field.el);
        applyHighlights([field.el], false, payload.settings);
      }
      return { ok: res.status === 'filled' };
    } finally {
      state.filling = false;
      remember(history);
    }
  }

  /** Context menu "Saved answers": put a chosen saved answer into the focused field. */
  async function fillActiveText(text, payload) {
    const field = fieldForElement(JTF.dom.deepActiveElement(document));
    if (!field) return { ok: false, reason: 'no field' };
    if (U.isBlank(text)) return { ok: false, reason: 'missing' };
    const v = JTF.fields.val(String(text));
    const history = [];
    state.filling = true;
    try {
      const res = await JTF.fill.apply(field, v, { overwrite: true, comboboxes: true, history });
      if (res.status === 'filled') {
        const placed = JTF.fill.currentValue(field) || v.text;
        if (!isSensitiveControl(field.el)) state.filledValues.set(field.el, placed);
        state.userEdits.delete(field.el);
        applyHighlights([field.el], false, (payload && payload.settings) || {});
      }
      return { ok: res.status === 'filled' };
    } finally {
      state.filling = false;
      remember(history);
    }
  }

  /** Context menu "Generate strong password": fill the focused box and empty password boxes next to it. */
  function insertPassword(password) {
    const active = JTF.dom.deepActiveElement(document);
    const scope = (active && active.form) || document;
    const allPw =
      JTF.flow && JTF.flow.queryAllDeep
        ? JTF.flow.queryAllDeep(scope, 'input[type="password"]')
        : Array.from(scope.querySelectorAll('input[type="password"]'));
    const targets = allPw.filter((el) => el === active || (!el.value && JTF.dom.isVisible(el)));
    if (active && active.localName === 'input' && !targets.includes(active)) targets.unshift(active);
    state.filling = true;
    try {
      targets.forEach((el) => {
        JTF.fill.typeValue(el, password);
        applyHighlights([el], false, {});
      });
    } finally {
      state.filling = false;
    }
    return { filled: targets.length };
  }

  /* --------------------------------------------------------- job context */

  // Return only the result. No page text is needed in the background for this check.
  const writingPolicy = () => ({
    humanApplication: U.applicationDisallowsAi(document.body && document.body.innerText),
  });

  /** What this page says about the job being applied for, its form left out (see JTF.jobpage.applicationContext). */
  function jobContext() {
    const out = { url: location.href, top: isTop(), title: document.title, ...writingPolicy() };
    try {
      const fields = JTF.dom.collect(document).flatMap((f) => [f.el, ...(f.members || [])]);
      return Object.assign(out, JTF.jobpage.applicationContext(document, location.href, fields));
    } catch (err) {
      out.error = String((err && err.message) || err);
      return out;
    }
  }

  /* ------------------------------------------------- sign-in and sign-up */

  // The form as it stands (content/sheet.js), for the panel, the last look and the copy of what you sent.

  /** Who put in what a field holds: 'you', 'ai', 'rules', or '' (the site, the browser, or before the first fill). */
  function putInBy(field) {
    if (field.kind === 'file') {
      const names = shownFiles(field);
      return names.some((n) => yourFiles.has(n)) ? 'you' : names.some((n) => ourFiles.has(n)) ? 'rules' : '';
    }
    const now = JTF.fill.currentValue(field);
    if (state.yours.get(field.el) === now) return 'you';
    if (putInByUs(field)) return state.aiFilled.has(field.el) ? 'ai' : 'rules';
    const ours = state.leftBy.has(field.el) || state.aiFilled.has(field.el);
    return ours || membersOf(field).some(typedByYou) ? 'you' : '';
  }

  /** The names of the files an upload shows: its own, else those its box lists once the page has taken them. */
  function shownFiles(field, type) {
    if (!field.el.isConnected) {
      const { name, said } = boxGone(field) || {};
      return name && !said ? [name] : [];
    }
    const own = Array.from(field.el.files || [], (f) => f.name);
    if (own.length) return own;
    const known = knownIn(uploadBox(field.el));
    const listed = listing(field.el).match(/[^\s/\\][^/\\\n]{0,80}?\.(?:pdf|docx?|rtf|odt|txt|pages)\b/i);
    if (known.length) return known;
    return [listed ? listed[0].trim() : underWay(field, type)].filter(Boolean);
  }

  /**
   * Put one answer in its box because you pressed a button for it in the panel (“Use this”, “Change it to University
   * College London”), over what is there, and read back. From then on it is yours: no fill, fix or AI answer writes over
   * it, and Undo still gives back what the box held at first.
   */
  async function writeOne(field, v) {
    const history = [];
    const { el } = field;
    state.filling = true;
    try {
      const res = await JTF.fill.apply(field, v, { overwrite: true, comboboxes: true, history });
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (res.status !== 'filled' || !JTF.fill.hasValue(field)) return false;
      for (const map of [state.aiFilled, state.leftBy, state.filledValues, answered]) map.delete(el);
      state.yours.set(el, JTF.fill.currentValue(field));
      state.outcomes.set(el, { type: null, label: '', ...state.outcomes.get(el), state: 'kept' });
      keepIn([keepsake(field, v, null)]);
      applyHighlights(boxesLit(res, field), false, state.settings || {});
      return true;
    } finally {
      state.filling = false;
      remember(history);
    }
  }

  const sheet = JTF.sheet.create({
    run: RUN,
    scan: (payload) => accountScan(payload),
    busy: () => state.filling,
    step: (scanned, payload) => JTF.flow.stepState(scanned, { applicationHosts: payload.applicationHosts }),
    about: aboutJob,
    value: fieldValue,
    label: labelFor,
    said: (field) =>
      (field.kind === 'file' && (turnedDown().get(field.el) || (boxGone(field) || {}).said)) || complaintOf(field),
    mine: putInBy,
    why: whyEmpty,
    files: shownFiles,
    sending: stillSending,
    // An upload whose box the page took away for its file still has its row, where the box stood.
    gone: boxesGone,
    stand: (field) => (field.el.isConnected ? field.el : (boxGone(field) || {}).place || null),
    took: tookUp,
    secret: (field) => field.kind !== 'file' && isSensitiveControl(field.el),
    captcha: (el) => JTF.flow.inCaptcha(el),
    outcome: (el) => (state.outcomes.has(el) ? state.outcomes.get(el).state : ''),
    watcher: () => createStructuralWatcher([]),
    write: writeOne,
    yours: () => place && (place.yours = true),
    send,
  });

  // The background drives signing in, creating accounts and moving through an application's steps (and checks
  // every step); these read the page and click its own controls. Every click goes through JTF.flow (click() on
  // sign-in and sign-up pages, advance() for a step's "Next", addEntries() for a section's "Add" and the "Update" of
  // the editor it opened), which reads the button's words again and never clicks one that submits.
  const accountScan = (payload) => scan((payload && payload.profile) || state.profile || null);

  // Everything that changes the page (or opens its menus to read them) takes its turn through serial(); reading it
  // (accountState, a bug report's snapshot) and waiting on it (accountWait) don't wait for a fill.
  const api = {
    version: 1,
    get ready() {
      return !!(
        JTF.matcher?.plan &&
        JTF.fields?.DEFS &&
        JTF.decide?.field &&
        JTF.dom?.collect &&
        JTF.fill?.apply &&
        JTF.flow
      );
    },
    stay,
    stirred: () => stirred,
    fill: serial(inPlace(fill)),
    applyAnswers: serial(inPlace(applyAnswers)),
    accountState: (payload) =>
      JTF.flow.analyze(accountScan(payload), {
        ignore: payload && payload.ignore,
        applicationHosts: payload && payload.applicationHosts,
      }),
    accountClick: serial((which, payload) => {
      keeper.rest();
      const res = JTF.flow.click(which, accountScan(payload), {
        ignore: payload && payload.ignore,
        applicationHosts: payload && payload.applicationHosts,
        allowNonJob: payload && payload.allowNonJob,
      });
      return Object.assign({}, res, { state: res.state ? { kind: res.state.kind, ready: res.state.ready } : null });
    }),
    accountTyped: (payload) => JTF.flow.typed(accountScan(payload)),
    accountWait: (token, payload) =>
      JTF.flow.wait(token, () => accountScan(payload), (payload && payload.timeout) || 5 * 60e3, {
        applicationHosts: payload && payload.applicationHosts,
        password: !!(payload && payload.password),
      }),
    /** Stop watching for the CAPTCHA or terms the flow waited on: the flow has ended (background.js endFlow). */
    accountStop: () => JTF.flow.stopWait(),
    // Whether this frame has a form to fill, before anything is written, asked or filled (nowhereIn).
    hasForm: async (payload) => {
      const scanned = await scanWhenDrawn(payload.profile);
      return { form: await hasForm(scanned, payload), contact: JTF.flow.contact(scanned, payload) };
    },
    // A multi-step application's step (Settings › "Move through multi-step applications for me"): what stands
    // between it and its next, and its own "Next" clicked when nothing does.
    stepState: (payload) =>
      Object.assign(
        JTF.flow.stepState(accountScan(payload), {
          applicationHosts: payload && payload.applicationHosts,
          stale: payload && payload.stale,
        }),
        { pendingEditsCount: countPendingEdits() },
      ),
    advance: serial(async (label, payload) => {
      keeper.rest();
      sheet.leaving('next');
      const res = await JTF.flow.advance(accountScan(payload), label, {
        applicationHosts: payload && payload.applicationHosts,
        stale: payload && payload.stale,
      });
      return { clicked: res.clicked || '', refused: res.refused || '' };
    }),
    pending: serial(
      inPlace(async (payload) => {
        // The questions an AI answer revealed are the rules' first (the AI's second round asks with `rules`).
        if (payload.rules) await rulesFirst(payload);
        const scanned = scan(payload.profile);
        const { context } = scanned;
        Object.assign(context, aboutJob(payload));
        // The AI's second round on a form that isn't a job's asks what the fill did: its open questions alone (aiScope).
        if (payload.anyForm) context.asking = 'any';
        const page = JTF.flow.analyze(scanned, { applicationHosts: payload.applicationHosts });
        if (!payload.anyForm) aiScope(scanned, page, payload.settings);
        const formKind = context.formKind || (context.jobContext ? 'job' : 'general');
        return {
          formKind,
          anyForm: context.asking === 'any',
          items: await pendingQuestions(
            payload.profile,
            context,
            { peek: !!payload.ai, settings: payload.settings },
            scanned,
          ),
        };
      }),
    ),
    problems: serial(inPlace(problems)),
    sweep: serial(sweep),
    hold,
    release() {
      if (state.hold) state.hold.stop();
      return true;
    },
    learn: serial(learn),
    jobContext,
    drawn,
    writingPolicy,
    /** Where the job is, as a fill reads it from this page (for the detection benchmark's reading of a saved page). */
    jobLocation: () => ({ jobLocation: jobLocation(null) }),
    inspect,
    // The form as it stands (content/sheet.js): read without waiting for a turn, written in one.
    sheet: sheet.read,
    sheetGo: sheet.go,
    sheetFollow: sheet.follow,
    sheetSet: serial(sheet.set),
    jumpNextRequired: serial(jumpNextRequired),
    toast,
    fillActive: serial(fillActive),
    fillActiveText: serial(fillActiveText),
    insertPassword: serial(insertPassword),
    /**
     * A redacted copy of this frame's form for a bug report, with what the last fills here did (content/snapshot.js).
     * A CAPTCHA's frame is left out.
     */
    snapshot(payload) {
      if (JTF.accounts.isCaptchaFrame(location.href))
        return { url: JTF.snapshot.cleanUrl(location.href), skipped: 'captcha' };
      try {
        return JTF.snapshot.capture(document, payload);
      } catch (err) {
        return { url: JTF.snapshot.cleanUrl(location.href), error: String((err && err.message) || err) };
      }
    },
    /**
     * What the last fill's rules left this field as (decide.OUTCOMES: "nomatch", "missing", "left"…), or null when no
     * fill has looked at it: for a bug report's snapshot.
     */
    outcome: (field) => (state.outcomes.has(field.el) ? state.outcomes.get(field.el).state : null),
    workFieldState,
    /** Does this field still hold the answer the AI put there (for the page map)? */
    aiFilled: (field) => state.aiFilled.has(field.el) && state.aiFilled.get(field.el) === JTF.fill.currentValue(field),
    /** Put back what every fill and AI answer changed since the last Undo, once the one under way has finished. */
    undo: serial(async () => {
      state.filling = true;
      keeper.clear();
      try {
        const n = await JTF.fill.undo(state.history);
        state.pending.clear();
        state.leftBy = new WeakMap();
        state.aiFilled = new WeakMap();
        state.yours = new WeakMap();
        state.written = new WeakMap();
        answered = new WeakMap();
        state.undoneAt = Date.now();
        state.standsStill.clear();
        state.lacking.clear();
        state.userEdits.clear();
        state.filledValues = new WeakMap();
        JTF.fill.clearHighlights();
        // An application only this fill logged is none any more (background.js, lib/applied-tabs.js undone).
        if (n) send({ type: 'jtf:undone' });
        return { undone: n };
      } finally {
        state.filling = false;
      }
    }),
  };
  Object.defineProperty(root, '__jtf', { value: api, configurable: true });
})(typeof globalThis !== 'undefined' ? globalThis : this);
