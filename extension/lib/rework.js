/* JobToFill — one written answer, said differently (built in its own branch). */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  JTF.rework = { create: () => ({ handlers: {} }) };
  if (typeof module === 'object' && module.exports) module.exports = JTF.rework;
})(typeof globalThis !== 'undefined' ? globalThis : this);
