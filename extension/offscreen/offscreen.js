/*
 * JobToFill — offscreen document (Chromium only). The background service worker has no DOMParser, which
 * reading a job page's HTML needs, so it asks this page to find the posting behind an application (or more about one).
 * It only reads public job pages: GET requests without cookies, never anything that looks like an action.
 */
(function () {
  'use strict';
  const { jobpage } = globalThis.JTF;
  const runtime = globalThis.chrome.runtime;
  // What it can be asked for: jobpage.find(context, opts) and jobpage.related(context, posting, opts).
  const READERS = ['find', 'related'];

  runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== 'jtf:offscreen-read' || sender.id !== runtime.id || !READERS.includes(msg.method))
      return false;
    jobpage[msg.method](...msg.args, { ...msg.opts, fetch: jobpage.safeFetch, now: Date.now() }).then(
      (found) => sendResponse({ found }),
      (err) => sendResponse({ error: String((err && err.message) || err) }),
    );
    return true;
  });
})();
