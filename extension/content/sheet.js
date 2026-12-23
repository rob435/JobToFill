/*
 * JobToFill — the form as it stands: every field of this frame with what it asks, what it holds, who put that there and
 * whether your profile says the same. The panel beside the page, the last look before you send and the copy kept of what
 * you sent all read it from here, so the three never disagree.
 *
 * It reads. The one thing it writes is an answer you pressed a button for (set()), into the box it was read from, and
 * only while that box still holds what you saw. What it never gives, whatever the page: a password, a card or bank
 * detail, a verification code, and what you answered to a diversity, health, legal or ID question (only that you did).
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;

  const VALUE = 8000; // characters of one answer (a 1,000-word essay is about 6,500)
  const MAX_ROWS = 160; // of one frame
  const TELL = 400; // at most one word to the panel in this time
  const LOOK = 1000; // how often a watched page is asked whether it drew anything new
  const QUICK = 60; // ms: a frame read faster than this is read again at a press, so nothing drawn since is missed
  const SHARE = 20; // a page that never stops drawing (a clock, a carousel) is scanned a twentieth of the time at most
  const COMES_AFTER = 4; // Node.DOCUMENT_POSITION_FOLLOWING

  const NAMED = /^(edu\.(school|degree|field)|(address|billing)\.(country|state))$/;
  // The words of one box of a date asked in several ("MM", "Year"): what the date is comes from the rules.
  const PART = /^(mm|dd|yy|yyyy|month|day|year)$/;
  // The star some forms draw at the end of what must be answered (Lever's "Full name ✱").
  const STARRED = /\s*[✱＊⁎]+\s*$/;
  // An upload's own button, read with its question ("Resume Choose file").
  const PICKER = /\s*\b(choose|upload|attach|select|browse)( (a|your) )? ?files?$/i;
  const STEP = /^\s*(current )?(step|page) \d+ (of|\/) \d+\s*[:–-]?\s*/i;

  // A list without your answer, left on what such lists have for it: no disagreement with your profile.
  const OTHER = /^(other|others|not listed|my (school|university|answer) is not listed|none of (the|these)|n a\b)/;

  /**
   * One frame's reader, over what main.js knows of the page (a stand-in in the unit tests):
   * `run` this copy's mark for its ids; `scan(payload)` { fields, results, context }; `busy()` a fill or an answer is going in;
   * `step(scanned, payload)` JTF.flow.stepState; `place(payload)` the job's place, for `value(field, r, profile,
   * context, payload)`, the profile's value for a field or null; `label(field, r)`; `said(field)` the page's complaint;
   * `mine(field)` 'you' | 'ai' | 'rules' | '' who put in what it holds; `why(field, r, def, has, at)` why an empty one
   * was left (`has`: your profile or documents have an answer for it; `at`: { context, payload });
   * `files(field)` the names an upload shows; `sending(field, type)` whether it is still taking its file; `took(field,
   * type)` whether it was given its document, however empty now; `gone()` the uploads whose box the page took away for
   * their file ({ field, r }), and `stand(field)` what stands for a field on the page: its element, or where such a box
   * stood (null: nothing any more);
   * `secret(field)` is its box one never to be read (a password's); `captcha(el)`;
   * `outcome(el)`; `watcher()` a structural watcher; `write(field, v)` puts an answer in and makes it yours;
   * `yours()` the page is scrolled for the person; `send(message)`.
   */
  function create(page) {
    const ids = new WeakMap(); // element -> its row's id, the same for as long as the page keeps the element
    const rows = new Map(); // id -> { field, r, privacy }, of the last read
    let made = 0;
    let reads = 0; // times this frame was scanned for a sheet (a test holds it to what changed)
    let last = null; // { fields, results, privacy, context, payload, frame, took, at }
    let paid = null; // the last fill's payload: what a press before any panel is opened is read with
    let due = false; // a fill has been through since the last read
    let watch = null;
    let told = { as: '', why: '' }; // what the last leaving() said, so one press isn't told twice

    const idOf = (el) => {
      if (!ids.has(el)) ids.set(el, `${page.run}-s${++made}`);
      return ids.get(el);
    };

    /** Does the box say what your profile says? true or false, null where that can't be told; `could`: the option that would. */
    function agreement(field, r, v, shown) {
      const M = JTF.matcher;
      const { kind, desc } = field;
      // Several answers, one of several boxes for one answer, and writing: not one fact to compare.
      if (r.part || r.segment || r.otherPerson || v.kind === 'list' || v.many) return { agrees: null };
      if (/^(textarea|checkbox|checkboxes|file|password)$/.test(kind)) return { agrees: null };
      if (/^(select|radio|combo|combobox)$/.test(kind)) {
        const picks = desc.options && desc.options.length ? JTF.decide.picks(desc, v) || [] : [];
        const texts = picks.map((i) => U.cleanLabel((desc.options[i] || {}).text, 200)).filter(Boolean);
        const same = (t) => U.normalize(t) === U.normalize(shown);
        if (texts.some(same) || M.matchOption([{ text: shown, value: '' }], v) === 0) return { agrees: true };
        if (OTHER.test(U.normalize(shown))) return { agrees: null };
        return { agrees: false, could: texts.length === 1 ? texts[0] : '' };
      }
      const bare = (t) => U.normalize(t).replace(/ /g, '');
      const same = M.textVariants(v, desc).some((t) => bare(t) === bare(shown));
      // A name with more than one form ("UCL", "UCL (University College London)") is matched as a list's option is.
      const named = NAMED.test(r.type) && M.matchOption([{ text: shown, value: '' }], v) === 0;
      return { agrees: same || named || (v.number != null && Number(shown) === v.number), could: '' };
    }

    /**
     * Is what a field holds never given: 'secret' (a password, a card, a code), 'private' (a kind of question: a glance at
     * your screen shouldn't give it away), or ''. `privacy`: what redact.privateFields() made of its question.
     */
    const hides = (field, privacy) => (field.kind === 'password' || page.secret(field) ? 'secret' : privacy);

    /** What a field asks, as a person reads it: without its star or its upload's button, one box of a date by the date. */
    function asked(field, r) {
      let raw = field.desc.asks || JTF.matcher.questionText(field.desc);
      const { label, question } = field.desc.signals || {};
      const starred = field.desc.required || [raw, label, question].some((words) => STARRED.test(words || ''));
      // "Sixth form or college: School" (questionText) stands under its section here.
      const under = `${(field.desc.signals || {}).section}: `;
      if (raw.startsWith(under)) raw = raw.slice(under.length);
      let text = U.cleanLabel(raw.replace(STARRED, ''), 600);
      if (field.kind === 'file') text = text.replace(PICKER, '') || text;
      if (PART.test(U.normalize(text)) && r && r.type) {
        const part = r.part || { m: 'month', d: 'day', y: 'year' }[text[0].toLowerCase()];
        return { starred, question: `${page.label(field, r)}: ${part}` };
      }
      return { starred, question: text };
    }

    /** One field as a row. `light`: at a press, where only what it holds is read. */
    function row(field, i, { results, privacy, context, payload }, light) {
      const r = results[i];
      const { el, kind, desc } = field;
      const s = desc.signals || {};
      const type = (r && r.type) || '';
      const def = type ? JTF.fields.DEFS[type] : null;
      const { question, starred } = asked(field, r);
      const hidden = hides(field, privacy[i]);
      // What the page says about a private answer often says it too: "QQ123456 is not a valid National Insurance number."
      const without = (text, complaint) => (hidden && text ? JTF.snapshot.unsaid(field, text, { complaint }) : text);
      const files = kind === 'file' ? page.files(field, type) : [];
      const full = kind === 'file' ? files.length > 0 && !page.sending(field, type) : JTF.fill.hasValue(field);
      const value = full && !hidden && kind !== 'file' ? String(JTF.fill.currentValue(field)).slice(0, VALUE) : '';
      const out = {
        id: idOf(el),
        question: (hidden ? JTF.snapshot.asked(field, question) : question) || page.label(field, r),
        help: U.cleanLabel(without([s.describedby, s.preamble].filter(Boolean).join(' ')), 900),
        placeholder: U.cleanLabel(without(desc.placeholderRaw || ''), 120),
        section: U.cleanLabel([s.section, r && r.language].filter(Boolean).join(': '), 120),
        kind,
        type,
        label: page.label(field, r),
        // (A newsletter's own form beside the application asks nothing of it.)
        required:
          (starred || JTF.dom.isRequired(field)) &&
          !(r && r.beside) &&
          !(kind === 'file' && !JTF.dom.isVisible(el) && page.took(field, type)),
        maxLength: desc.maxLength || 0,
        state: full ? 'filled' : 'empty',
        value,
        hidden,
        by: full ? page.mine(field) || 'page' : '',
        files,
        said: without(page.said(field) || '', true),
        why: '',
        outcome: page.outcome(el) || '',
        // A few of its choices, for what kind of question it is ("White / Black / Asian" under "Please select"): the
        // background reads them for that and lets them go.
        options: hidden ? [] : (desc.options || []).slice(0, 24).map((o) => U.cleanLabel(o.text, 60)),
        fills: false,
        agrees: null,
        expected: '',
        could: '',
      };
      const secret = hidden === 'secret';
      const known = def ? !def.file && !secret : type === 'custom';
      const v = known && !(light && full) ? page.value(field, r, payload.profile, context, payload) : null;
      if (!full) {
        // Before a fill nothing is "missing" that your profile has: a fill puts it in.
        const has = def && def.file ? !!(payload.docs || {})[def.file] : !!v && !!v.text;
        out.why = page.why(field, r, def, has, { context, payload }) || '';
        out.fills = has && !out.why && !/^(filled|kept|skipped|left)$/.test(out.outcome);
      }
      if (light || hidden || !v || !v.text || (def && def.consent) || type === 'optIn') return out;
      out.expected = String(v.text).slice(0, 300);
      if (full && def) Object.assign(out, agreement(field, r, v, value));
      return out;
    }

    const shown = (field) => !!page.stand(field) && !page.captcha(field.el);
    /** The rows of the last read's fields, as they are now. */
    const rowsOf = (light) =>
      last.fields.flatMap((f, i) => (shown(f) ? [row(f, i, last, light)] : [])).slice(0, MAX_ROWS);

    /**
     * Was the last scan too short a while ago for how long it took? (What the page drew since waits for the next.) Never
     * by the first: it is the slowest by far, and a step's next page would wait for many times that.
     */
    const tooSoon = () => reads > 1 && performance.now() - last.at < last.took * SHARE;

    /** What a scan found, with the uploads whose box the page took away for their file, each where its box stood. */
    function withGone({ fields, results }) {
      const all = fields.map((field, i) => ({ field, r: results[i] }));
      for (const { field, r } of page.gone()) {
        const place = page.stand(field);
        const after = (x) => place.compareDocumentPosition(page.stand(x.field)) & COMES_AFTER;
        const next = all.findIndex(after);
        all.splice(next < 0 ? all.length : next, 0, { field, r });
      }
      return { fields: all.map((x) => x.field), results: all.map((x) => x.r) };
    }

    /** Look at the frame again: its fields, and where the application is. */
    function look(payload) {
      reads++;
      const from = performance.now();
      const scanned = page.scan(payload);
      const { fields, results } = withGone(scanned);
      const { context } = scanned;
      Object.assign(context, page.about(payload));
      const privacy = JTF.redact.privateFields(
        fields.map((f) => f.desc),
        results,
      );
      last = { fields, results, privacy, context, payload: payload || {} };
      const st = page.step(scanned, payload || {});
      const p = st.progress;
      last.frame = {
        application: !!st.application,
        // Workday's "current step 2 of 6 My Experience": its number is in `step`.
        progress: p ? { ...p, label: String(p.label || '').replace(STEP, '') } : null,
        final: !!st.final,
        next: st.next || '',
      };
      rows.clear();
      fields.forEach((field, i) => rows.set(idOf(field.el), { field, r: results[i], privacy: privacy[i] }));
      last.at = performance.now();
      last.took = last.at - from;
      due = false;
    }

    const frame = (list) => ({
      url: location.href,
      title: document.title.slice(0, 200),
      ...last.frame,
      reads,
      more: last.fields.length > MAX_ROWS && last.fields.filter(shown).length > MAX_ROWS,
      rows: list,
    });

    /**
     * This frame's sheet: { url, title, application, progress, final, next, reads, more, rows }. Scanned again only when
     * the page drew something (or `fresh`); a fill at work is never read into: what was last read is given, and `busy`.
     */
    function read(payload = {}) {
      if (watch) watch.told = false;
      if (page.busy()) return last ? { ...frame(rowsOf(false)), busy: true } : { busy: true, rows: [] };
      const known = last && last.payload.profile && watch && !payload.fresh && (!watch.dirty.isDirty() || tooSoon());
      if (known) last.payload = payload;
      else {
        look(payload);
        if (watch) watch.dirty.reset();
      }
      return frame(rowsOf(false));
    }

    /**
     * The person is leaving what is on the page now (a step's Next, the button that sends it, the page itself): the
     * background is told what it holds. A form slow to read is told from the fields already known: a press is never
     * held up. Only on a page a fill has been through or a panel has shown.
     */
    function leaving(why) {
      if (!last && !paid) return;
      // What was last read can be the step before this one, on a page slow to read: its fields are gone, or a fill has
      // been through since.
      const past = !last || due || last.fields.some((f) => !page.stand(f));
      if (!page.busy() && (past || last.took < QUICK)) look(paid || last.payload);
      if (!last || !last.frame.application) return;
      const list = rowsOf(true);
      if (!list.some((x) => x.state === 'filled')) return;
      const as = JSON.stringify([location.href, list.map((x) => [x.question, x.state, x.value])]);
      if (as === told.as && (why !== 'send' || told.why === 'send')) return;
      told = { as, why };
      page.send({ type: 'jtf:sheet-left', why, frame: frame(list) });
    }

    /** Show a row's field: scrolled to the middle, outlined for a moment, the page's focus put in it. */
    function go(id, { focus = true } = {}) {
      const hit = rows.get(String(id));
      const boxes = hit ? (hit.field.members || [hit.field.el]).filter((m) => m.isConnected) : [];
      // (The choice you made, in a group.)
      const el = boxes.find((m) => m.checked) || boxes[0] || (hit && page.stand(hit.field));
      if (!el) return { ok: false, reason: 'gone' };
      page.yours();
      // Focused first: going into a box a fill outlined takes that outline off, and the one that shows it with it.
      if (focus) el.focus({ preventScroll: true });
      JTF.fill.scrollAndFlash(el);
      // A press in the panel leaves the panel with the focus: the page's box is in line for it, and no event says so.
      if (focus) at(String(id));
      return { ok: true };
    }

    /**
     * Put an answer in a row's box: `text`, or with `rules` what your profile says. Only while it still holds `was` (what
     * you saw): { ok, value } or { ok: false, reason: 'gone' | 'changed' | 'busy' | 'refused', value }.
     */
    async function set(id, { text = '', rules = false, was = '' } = {}) {
      const hit = rows.get(String(id));
      if (!hit || !hit.field.el.isConnected) return { ok: false, reason: 'gone' };
      if (page.busy()) return { ok: false, reason: 'busy' };
      const { field, r } = hit;
      if (field.kind === 'file' || hides(field, hit.privacy)) return { ok: false, reason: 'refused' };
      const now = JTF.fill.hasValue(field) ? JTF.fill.currentValue(field) : '';
      if (now.slice(0, VALUE) !== was) return { ok: false, reason: 'changed', value: now };
      const v = rules
        ? page.value(field, r, last.payload.profile, last.context, last.payload)
        : JTF.fields.val(String(text).slice(0, VALUE), { candidates: [text], search: String(text).slice(0, 60) });
      if (!v) return { ok: false, reason: 'refused', value: now };
      // Your words as they are: "No" in a text box is typed, never taken for a yes or a no to put another way.
      if (!rules && /^(text|textarea)$/.test(field.kind)) v.canonical = null;
      const ok = await page.write(field, v);
      return { ok, ...(ok ? {} : { reason: 'refused' }), value: JTF.fill.currentValue(field) };
    }

    /* ------------------------------------------- while the panel is open */

    /**
     * Tell the panel something changed (it asks again): once in TELL at most, not while a fill is at work, and not again
     * until it has asked.
     */
    function changed() {
      if (!watch || watch.soon || watch.told) return;
      watch.soon = setTimeout(() => {
        if (!watch) return;
        watch.soon = 0;
        if (page.busy()) return changed();
        watch.told = true;
        page.send({ type: 'jtf:sheet-changed' });
      }, TELL);
    }

    /** Has a fill begun (told at once: the panel says so, and reads nothing) or ended, or the page drawn something? */
    function glance() {
      if (!watch) return;
      const busy = !!page.busy();
      const turned = busy !== watch.busy;
      watch.busy = busy;
      if (busy) return void (turned && page.send({ type: 'jtf:sheet-changed', busy }));
      if (turned || (last && watch.dirty.isDirty() && !tooSoon())) changed();
    }

    /** Say which row you are in (id '': none of them): your own move from box to box, never a fill's. */
    function at(id) {
      if (!watch || page.busy() || watch.at === id) return;
      watch.at = id;
      page.send({ type: 'jtf:sheet-focus', id });
    }

    function focused(e) {
      const el = e.composedPath ? e.composedPath()[0] : e.target;
      const hit = [...rows].find(([, { field }]) => field.el === el || (field.members || []).includes(el));
      at(hit ? hit[0] : '');
    }

    /** Out of the boxes onto the page itself. Gone to the panel or another window, the page keeps your place. */
    const blurred = (e) => !e.relatedTarget && document.hasFocus() && at('');

    function stop() {
      if (!watch) return;
      for (const t of ['input', 'change']) document.removeEventListener(t, changed, true);
      document.removeEventListener('focusin', focused, true);
      document.removeEventListener('focusout', blurred, true);
      clearInterval(watch.every);
      clearTimeout(watch.soon);
      clearTimeout(watch.end);
      watch.dirty.disconnect();
      watch = null;
    }

    /** Say when something changes, for `ms`: asked again and again while a panel shows this tab, over by itself when not. */
    function follow(ms) {
      if (!watch) {
        watch = { dirty: page.watcher(), soon: 0, told: false, at: null, busy: page.busy() };
        for (const t of ['input', 'change']) document.addEventListener(t, changed, true);
        document.addEventListener('focusin', focused, true);
        document.addEventListener('focusout', blurred, true);
        watch.every = setInterval(glance, LOOK);
      }
      clearTimeout(watch.end);
      watch.end = setTimeout(stop, Math.min(60e3, Number(ms) || 30e3));
      return { ok: true };
    }

    /* ----------------------------------------------------------- leaving */

    const BUTTONS = 'button, input[type="submit"], input[type="button"], a, [role="button"]';
    const words = (b) => String(b.value || b.textContent || b.getAttribute('aria-label') || '').slice(0, 80);
    // Your own press only: JobToFill's of a step's Next is told by main.js (advance()), and it never makes the other.
    document.addEventListener(
      'click',
      (e) => {
        if (!e.isTrusted) return;
        const path = e.composedPath ? e.composedPath() : [e.target];
        const button = path.find((n) => n.matches && n.matches(BUTTONS));
        if (!button) return;
        const said = words(button);
        if (JTF.accounts.submits(said)) leaving('send');
        else if (/^(next|continue)$/.test(JTF.accounts.stepIntent(said) || '')) leaving('next');
      },
      true,
    );
    document.addEventListener('submit', (e) => e.isTrusted && leaving('send'), true);
    // Said as the page starts to go, too: what a page says from pagehide is sometimes dropped with it.
    for (const t of ['beforeunload', 'pagehide']) addEventListener(t, () => leaving('page'));

    return {
      read,
      go,
      set,
      follow,
      leaving,
      /**
       * A fill has just been through this frame: from now on leaving it is told. It is read once the page is at rest, so
       * the press that leaves it isn't held up by the first read, the slowest.
       */
      filled: (payload) => {
        paid = payload;
        due = true;
        if (globalThis.requestIdleCallback)
          requestIdleCallback(() => due && !page.busy() && look(paid), { timeout: 3000 });
      },
    };
  }

  JTF.sheet = { create, VALUE, MAX_ROWS };
  if (typeof module === 'object' && module.exports) module.exports = JTF.sheet;
})(typeof globalThis !== 'undefined' ? globalThis : this);
