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

  // Never shown, only that they are answered: a glance at your screen shouldn't give them away.
  const PRIVATE =
    /^(eeo\.|pronouns$|name\.prefix$|dob$|age$|job\.adjustments$|compliance\.(?!previously|declarations)|referee$)/;
  // A list without your answer, left on what such lists have for it: no disagreement with your profile.
  const OTHER = /^(other|others|not listed|my (school|university|answer) is not listed|none of (the|these)|n a\b)/;

  /**
   * One frame's reader, over what main.js knows of the page (a stand-in in the unit tests):
   * `run` this copy's mark for its ids; `scan(payload)` { fields, results, context }; `busy()` a fill or an answer is going in;
   * `step(scanned, payload)` JTF.flow.stepState; `place(payload)` the job's place, for `value(field, r, profile,
   * context, payload)`, the profile's value for a field or null; `label(field, r)`; `said(field)` the page's complaint;
   * `mine(field)` 'you' | 'ai' | 'rules' | '' who put in what it holds; `why(field, r, def)` why an empty one was left;
   * `files(field)` the names an upload shows; `secret(field, question)` 'secret' | 'private' | ''; `captcha(el)`;
   * `outcome(el)`; `watcher()` a structural watcher; `write(field, v)` puts an answer in and makes it yours;
   * `yours()` the page is scrolled for the person; `send(message)`.
   */
  function create(page) {
    const ids = new WeakMap(); // element -> its row's id, the same for as long as the page keeps the element
    const rows = new Map(); // id -> { field, r }, of the last read
    let made = 0;
    let reads = 0; // times this frame was scanned for a sheet (a test holds it to what changed)
    let last = null; // { fields, results, context, payload, frame, took }
    let paid = null; // the last fill's payload: what a press before any panel is opened is read with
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
      return { agrees: same || (v.number != null && Number(shown) === v.number), could: '' };
    }

    /** Is what a field holds never given: 'secret' (a password, a card, a code), 'private' (a kind of question), or ''. */
    function hides(field, r, question) {
      const type = (r && r.type) || '';
      const def = type ? JTF.fields.DEFS[type] : null;
      if (field.kind === 'password' || (def && def.secret)) return 'secret';
      return PRIVATE.test(type) ? 'private' : page.secret(field, question);
    }

    /** One field as a row. `light`: at a press, where only what it holds is read. */
    function row(field, r, { context, payload }, light) {
      const { el, kind, desc } = field;
      const s = desc.signals || {};
      const type = (r && r.type) || '';
      const def = type ? JTF.fields.DEFS[type] : null;
      const question = U.cleanLabel(JTF.matcher.questionText(desc), 600);
      const hidden = hides(field, r, question);
      const files = kind === 'file' ? page.files(field) : [];
      const full = kind === 'file' ? files.length > 0 : JTF.fill.hasValue(field);
      const value = full && !hidden && kind !== 'file' ? String(JTF.fill.currentValue(field)).slice(0, VALUE) : '';
      const out = {
        id: idOf(el),
        question: question || page.label(field, r),
        help: U.cleanLabel([s.describedby, s.preamble].filter(Boolean).join(' '), 900),
        placeholder: U.cleanLabel(desc.placeholderRaw || '', 120),
        section: U.cleanLabel([s.section, r && r.language].filter(Boolean).join(': '), 120),
        kind,
        type,
        label: page.label(field, r),
        required: JTF.dom.isRequired(field),
        maxLength: desc.maxLength || 0,
        state: full ? 'filled' : 'empty',
        value,
        hidden,
        by: full ? page.mine(field) || 'page' : '',
        files,
        said: page.said(field) || '',
        why: '',
        outcome: page.outcome(el) || '',
        agrees: null,
        expected: '',
        could: '',
      };
      if (!full) out.why = page.why(field, r, def) || '';
      if (light || hidden || !def || def.file || def.consent || type === 'optIn') return out;
      const v = page.value(field, r, payload.profile, context, payload);
      if (!v || !v.text) return out;
      out.expected = String(v.text).slice(0, 300);
      if (full) Object.assign(out, agreement(field, r, v, value));
      return out;
    }

    const shown = (field) => field.el.isConnected && !page.captcha(field.el);
    /** The rows of the last read's fields, as they are now. */
    const rowsOf = (light) =>
      last.fields.flatMap((f, i) => (shown(f) ? [row(f, last.results[i], last, light)] : [])).slice(0, MAX_ROWS);

    /** Look at the frame again: its fields, and where the application is. */
    function look(payload) {
      reads++;
      const from = performance.now();
      const { fields, results, context } = page.scan(payload);
      context.jobLocation = page.place(payload);
      last = { fields, results, context, payload: payload || {} };
      const st = page.step({ fields, results, context }, payload || {});
      last.frame = {
        application: !!st.application,
        progress: st.progress || null,
        final: !!st.final,
        next: st.next || '',
      };
      rows.clear();
      fields.forEach((field, i) => rows.set(idOf(field.el), { field, r: results[i] }));
      last.took = performance.now() - from;
    }

    const frame = (list) => ({
      url: location.href,
      title: document.title.slice(0, 200),
      ...last.frame,
      // Frames you can see in this one: the background knows how many of them it could read.
      inside: Array.from(document.querySelectorAll('iframe')).filter(
        (f) => f.offsetWidth >= 200 && f.offsetHeight >= 60 && !JTF.accounts.isCaptchaFrame(f.src || ''),
      ).length,
      reads,
      rows: list,
    });

    /**
     * This frame's sheet: { url, title, application, progress, final, next, inside, reads, rows }. Read again only when
     * the page drew something (or `fresh`); a fill at work is never read into: what was last read is given, and `busy`.
     */
    function read(payload = {}) {
      if (page.busy()) return last ? { ...frame(rowsOf(true)), busy: true } : { busy: true, rows: [] };
      const known = last && last.payload.profile && watch && !watch.dirty.isDirty() && !payload.fresh;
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
      if (!page.busy() && (!last || last.took < QUICK)) look(paid || last.payload);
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
      const el = hit && (hit.field.members || [hit.field.el]).find((m) => m.isConnected);
      if (!el) return { ok: false, reason: 'gone' };
      page.yours();
      JTF.fill.scrollAndFlash(el);
      if (focus) el.focus({ preventScroll: true });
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
      if (field.kind === 'file' || hides(field, r, JTF.matcher.questionText(field.desc)))
        return { ok: false, reason: 'refused' };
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

    /** Tell the panel something changed (it asks again), once in TELL at most, and not while a fill is at work. */
    function changed() {
      if (!watch || watch.soon) return;
      watch.soon = setTimeout(() => {
        if (!watch) return;
        watch.soon = 0;
        if (page.busy()) changed();
        else page.send({ type: 'jtf:sheet-changed' });
      }, TELL);
    }

    function focused(e) {
      const el = e.composedPath ? e.composedPath()[0] : e.target;
      for (const [id, { field }] of rows)
        if (field.el === el || (field.members || []).includes(el)) page.send({ type: 'jtf:sheet-focus', id });
    }

    function stop() {
      if (!watch) return;
      for (const t of ['input', 'change']) document.removeEventListener(t, changed, true);
      document.removeEventListener('focusin', focused, true);
      clearInterval(watch.every);
      clearTimeout(watch.soon);
      clearTimeout(watch.end);
      watch.dirty.disconnect();
      watch = null;
    }

    /** Say when something changes, for `ms`: asked again and again while a panel shows this tab, over by itself when not. */
    function follow(ms) {
      if (!watch) {
        watch = { dirty: page.watcher(), soon: 0 };
        for (const t of ['input', 'change']) document.addEventListener(t, changed, true);
        document.addEventListener('focusin', focused, true);
        watch.every = setInterval(() => watch && watch.dirty.isDirty() && changed(), LOOK);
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
    addEventListener('pagehide', () => leaving('page'));

    return {
      read,
      go,
      set,
      follow,
      leaving,
      /** A fill has just been through this frame: from now on leaving it is told. */
      filled: (payload) => (paid = payload),
    };
  }

  JTF.sheet = { create, VALUE, MAX_ROWS };
  if (typeof module === 'object' && module.exports) module.exports = JTF.sheet;
})(typeof globalThis !== 'undefined' ? globalThis : this);
