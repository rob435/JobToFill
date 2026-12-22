/* JobToFill — Tonight’s work, a tab at a time (built in its own branch). */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  JTF.nightRun = { create: () => ({ waiting: () => false, ended: async () => {}, handlers: {} }) };
  if (typeof module === 'object' && module.exports) module.exports = JTF.nightRun;
})(typeof globalThis !== 'undefined' ? globalThis : this);
