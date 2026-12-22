/* JobToFill — the address of a job’s own form (built in its own branch). */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  JTF.formAddress = { of: (url) => url };
  if (typeof module === 'object' && module.exports) module.exports = JTF.formAddress;
})(typeof globalThis !== 'undefined' ? globalThis : this);
