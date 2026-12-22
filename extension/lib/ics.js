/* JobToFill — a date as a calendar file (built in its own branch). */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  JTF.ics = {};
  if (typeof module === 'object' && module.exports) module.exports = JTF.ics;
})(typeof globalThis !== 'undefined' ? globalThis : this);
