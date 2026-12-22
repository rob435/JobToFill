/* JobToFill — Tonight’s list (built in its own branch). */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  JTF.night = {};
  if (typeof module === 'object' && module.exports) module.exports = JTF.night;
})(typeof globalThis !== 'undefined' ? globalThis : this);
