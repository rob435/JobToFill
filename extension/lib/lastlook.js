/* JobToFill — the last look before you send (built in its own branch). */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  JTF.lastlook = { create: () => ({ look: async () => null, handlers: {} }) };
  if (typeof module === 'object' && module.exports) module.exports = JTF.lastlook;
})(typeof globalThis !== 'undefined' ? globalThis : this);
