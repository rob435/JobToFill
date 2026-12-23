/*
 * JobToFill — was the application sent? Injected into the frames of a tab whose application is in the log (lib/applied-
 * tabs.js), until the page says it went. It notices the person's own press of the button that sends it (never
 * JobToFill's: those are not trusted events, and none of them sends anything), then waits for the page to say so
 * (lib/applied.js confirmation()). It reads and reports to the background; it never clicks, types or sends anything
 * anywhere else.
 */
(function (root) {
  'use strict';
  if (root.__jtfApplied) return;
  const { applied: A } = root.JTF;
  const { api } = root.JTF;

  const WORDS_FOR = 10 * 60e3; // how long after the press the page's words are read for it
  const POLL_FOR = 3 * 60e3; // …and looked at each second, for pages whose changes no observer sees (shadow DOM)
  const EVERY = 400; // changes to the page are looked at together

  const state = {
    pressedAt: 0,
    before: [],
    told: '',
    asking: false,
    done: false,
    timer: null,
    poll: null,
    observer: null,
  };

  const tell = (message) =>
    Promise.resolve()
      .then(() => api.runtime.sendMessage(message))
      .catch(() => null); // the extension was updated or this page is going away

  const pressed = () => !!state.pressedAt && Date.now() - state.pressedAt < WORDS_FOR;

  function stop() {
    state.done = true;
    clearTimeout(state.timer);
    clearInterval(state.poll);
    if (state.observer) state.observer.disconnect();
  }

  /** Does the page say it went? The background checks it is this tab's application and writes it down. */
  async function look() {
    clearTimeout(state.timer);
    state.timer = null;
    if (state.done || state.asking) return;
    const hit = A.confirmation(document, { url: location.href, pressed: pressed(), before: state.before });
    // Asked once: another job's confirmation, or no application of this tab's, stays turned down.
    const said = hit && `${location.href}|${hit.quote}`;
    if (!hit || said === state.told) return;
    state.asking = true;
    const r = await tell({ type: 'jtf:sent-seen', url: location.href, ...hit });
    state.asking = false;
    if (r && r.ok) stop();
    else if (r && !r.error) state.told = said; // the log couldn't be written: asked again
  }

  function soon() {
    if (!state.done && !state.timer) state.timer = setTimeout(look, EVERY);
  }

  /** The person pressed what sends the application: what the page says now is no news of it. */
  function press(text) {
    Object.assign(state, { pressedAt: Date.now(), told: '' });
    state.before = [...new Set(A.statements(document).map((s) => A.keyOf(s.quote)))].slice(0, 20);
    tell({ type: 'jtf:sent-press', url: location.href, text: text.slice(0, 80), before: state.before });
    clearInterval(state.poll);
    const since = Date.now();
    state.poll = setInterval(() => (Date.now() - since > POLL_FOR ? clearInterval(state.poll) : look()), 1000);
  }

  const wording = (el) =>
    (el &&
      (el.value && /^(submit|button|image)$/i.test(el.type) && el.tagName === 'INPUT' ? el.value : el.textContent)) ||
    (el && el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('title'))) ||
    '';

  // On the window, so before anything else hears the press: reading the form it sends (content/sheet.js) can take a while,
  // and the page may be gone by then.
  window.addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted || state.done) return;
      const path = e.composedPath ? e.composedPath() : [e.target];
      const button = path.find(
        (n) =>
          n.matches &&
          n.matches('button, input[type="submit"], input[type="button"], input[type="image"], a, [role="button"]'),
      );
      if (!button) return;
      const text = String(wording(button)).replace(/\s+/g, ' ').trim();
      if (!A.sends(text)) return;
      // "Apply" on a posting opens the form; under a form, it sends it.
      if (/^apply(?: now)?$/i.test(text) && A.boxes(document) < 3) return;
      press(text);
    },
    true,
  );
  // Sent with the Enter key, or by a last button whose words say little ("Done"): the form's own submit. A step's "Next"
  // or "Save and Continue", which JobToFill may press for you, is a submit in some portals too, and never this.
  window.addEventListener(
    'submit',
    (e) => {
      if (!e.isTrusted || state.done || pressed()) return;
      const form = e.composedPath ? e.composedPath()[0] : e.target;
      const by = e.submitter ? String(wording(e.submitter)).replace(/\s+/g, ' ').trim() : '';
      // A step's, or a job alert's; or the click above has it already.
      if (by && (A.carriesOn(by) || A.sendsElse(by) || A.sends(by))) return;
      if (!form.querySelectorAll || A.boxes(form) < 3) return;
      press(by);
    },
    true,
  );
  // A form in a frame (an embedded Greenhouse board) goes to its confirmation inside the frame: a new page there needs
  // this file again, which only the background can put in.
  document.addEventListener(
    'load',
    (e) => {
      if (!state.done && e.target && e.target.tagName === 'IFRAME') tell({ type: 'jtf:sent-frame' });
    },
    true,
  );

  function watch() {
    state.done = false;
    state.observer = state.observer || new MutationObserver(soon);
    state.observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  }
  watch();

  root.__jtfApplied = {
    /** Look at the page, with what the tab's record says of a press on the page before (its time and words then). */
    start({ pressedAt = 0, before = [] } = {}) {
      // Another application filled in this page after one went.
      if (state.done) {
        Object.assign(state, { pressedAt: 0, before: [] });
        watch();
      }
      if (pressedAt > state.pressedAt) Object.assign(state, { pressedAt, before });
      return look();
    },
    stop,
  };
})(globalThis);
