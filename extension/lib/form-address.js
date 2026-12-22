/*
 * JobToFill — the address of a job's own form, on the job boards that keep it on a page of its own: a role's posting on
 * Lever, Ashby, Workable or Breezy is opened at its form. Any other address is given back as it is.
 *
 * Shared by the background, the surveys of real sites and the tests. No browser or storage access.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  // A posting's own address there, and what its form's adds to it.
  const FORMS = [
    [/^jobs\.(eu\.)?lever\.co$/, /^\/[^/]+\/[^/]+\/?$/, '/apply'],
    [/^jobs\.ashbyhq\.com$/, /^\/[^/]+\/[^/]+\/?$/, '/application'],
    [/^apply\.workable\.com$/, /\/j\/[^/]+\/?$/, '/apply/'],
    // Breezy's posting links to its form with "Apply To Position": …/p/<id>-<slug>/apply.
    [/\.breezy\.hr$/, /^\/p\/[^/]+\/?$/, '/apply'],
  ];

  function of(url) {
    let u;
    try {
      u = new URL(url);
    } catch {
      return url;
    }
    const form = FORMS.find(([host, path]) => host.test(u.hostname) && path.test(u.pathname));
    if (!form) return url;
    u.pathname = u.pathname.replace(/\/$/, '') + form[2];
    return u.href;
  }

  JTF.formAddress = { of };
  if (typeof module === 'object' && module.exports) module.exports = JTF.formAddress;
})(typeof globalThis !== 'undefined' ? globalThis : this);
