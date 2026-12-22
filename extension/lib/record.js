/* JobToFill — a copy of what you sent (built in its own branch). */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  JTF.record = { create: () => ({ left: async () => {}, sent: async () => {}, handlers: {} }) };
  if (typeof module === 'object' && module.exports) module.exports = JTF.record;
})(typeof globalThis !== 'undefined' ? globalThis : this);
