/*
 * JobToFill — field rules, documents: which upload takes your CV, cover letter or transcript, and which takes several.
 * One of the parts lib/fields.js puts together (loaded before it, in the order background.js lists them).
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;
  const P = (JTF.fieldParts = JTF.fieldParts || {});
  const { entryLevels, levelsOf, val } = P;

  // The documents an upload names: your CV, a cover letter, a transcript.
  const CV_NAMED = /\b(resumes?|cvs?|curriculum|lebenslauf)\b/;
  // Dayforce's "Click Import Resume to add this information from your resume" reads the CV into the form.
  const AUTOFILL_UPLOAD =
    /\bauto ?fill|automatically fill|apply with (your )?(resume|cv)|\bpre ?fill|\bparse|save time by uploading|\bimport (your |a )?(resume|cv)\b|\bimport (data|details|information) from (my|your|a) (resume|cv)\b|\b(information|details) from your (resume|cv)\b|\b(resume|cv) to (create|build|complete|fill in) your (profile|account|form|application)\b|\bfill (out|in) (your |the |this )?(application|form) (with|from|using) (my|your) (resume|cv)\b/;
  const LETTER_NAMED = /cover ?letter|motivation(al)? letter|letter of motivation|anschreiben|lettre de motivation/;
  const TRANSCRIPT_NAMED =
    /transcript|academic record|grade (report|sheet)|mark ?sheet|record of (marks|grades)|notenspiegel|releve de notes/;

  // The words an upload that says only "Attach", "Upload options" or "Browse or drop a file (PDF, max 10 MB)" is made of.
  const UPLOAD_WORDS = new Set(
    (
      'attach attached attachment attachments upload uploads uploaded uploader uploading add file files document documents ' +
      'doc docs docx pdf rtf txt odt png jpg jpeg mb kb size max maximum limit up type types format formats accepted allowed ' +
      'supported options option choose chosen select selected browse drop drag drags click press enter input button field ' +
      'here below above from device computer my your you a an the to of in or and is are as for this that with it no not only ' +
      'either any all each per total copy please required optional new submit application apply job upto than less more one single untitled where possible'
    ).split(' '),
  );

  /** Does an upload say what it is for, and not name your CV? "Fair Employment Monitoring Form", "Research proposal". */
  function otherUpload(texts) {
    const said = texts.map((t) => U.normalize(t)).filter(Boolean);
    return said.some((t) => t.split(' ').some((w) => !UPLOAD_WORDS.has(w) && !/^\d+\w{0,2}$/.test(w)));
  }

  // Uploads that belong to one level of study: the transcript of your graduate studies is not your undergraduate one.
  const LEVEL_UPLOADS = new Set(['file.transcript']);

  /**
   * Does upload `type` take your file? "If applicable, please provide a recent transcript of your graduate studies."
   * (or "Master's transcript", "High school transcript") only when your education has an entry at that level;
   * "University transcript", "Transcript of your most recent degree" or "Academic transcripts (undergraduate and
   * postgraduate)" when you have any. An entry whose degree says no level ("Computer Science") can't rule one out.
   */
  function uploadApplies(type, profile, question) {
    if (!LEVEL_UPLOADS.has(type)) return true;
    const asked = levelsOf(question);
    if (!asked.length) return true;
    const entries = ((profile && profile.education) || []).filter((e) => !U.isBlank(e.school) || !U.isBlank(e.degree));
    const levels = entries.map(entryLevels);
    if (!levels.length || levels.some((l) => !l.length)) return true;
    return asked.some((level) => levels.some((l) => l.includes(level)));
  }

  /**
   * The other documents your CV's upload takes with it, in this order after the CV, when its box takes several files
   * (`multiple`): your cover letter when the form has no upload of its own for one (`separate`: the upload types the
   * form has), and your transcript when the upload or its heading names transcripts ("Resume/CV/Transcripts") and it
   * applies to your studies (uploadApplies). `text`: the upload's label, question and heading, normalised. A box that
   * takes one file takes just the CV.
   */
  function uploadAlso(text, { multiple, profile, separate }) {
    if (!multiple) return [];
    const out = [];
    if (!(separate && separate.has('file.coverLetter'))) out.push('file.coverLetter');
    if (TRANSCRIPT_NAMED.test(text) && uploadApplies('file.transcript', profile, text)) out.push('file.transcript');
    return out;
  }

  /**
   * Does your CV's upload, which takes one file, ask for the letter in it too? Agentis Capital's "Please attach a copy
   * of your cover letter and resume in a single combined document": the two go in as one PDF (doctext.joinPdfs), or your
   * CV by itself, and you are told what's missing.
   */
  function uploadLacksLetter(text, { multiple, separate }) {
    return (
      !multiple && !(separate && separate.has('file.coverLetter')) && CV_NAMED.test(text) && LETTER_NAMED.test(text)
    );
  }

  /**
   * Your letter within `max` characters: whole, else without its heading (the lines above "Dear …"), else without a
   * paragraph or two from its middle, never cut off in a sentence. '' when nothing that is still a letter fits.
   */
  function letterWithin(text, max) {
    const whole = String(text || '').trim();
    if (!(max > 0) || whole.length <= max) return whole;
    const parts = whole.split(/\n\s*\n/);
    const dear = parts.findIndex((t) => /^\s*dear\b/i.test(t));
    const kept = dear > 0 ? parts.slice(dear) : parts;
    const length = () => kept.join('\n\n').length;
    // The greeting, the first paragraph, the closing one and the sign-off stay.
    while (length() > max && kept.length > 5) kept.splice(-3, 1);
    return length() <= max ? kept.join('\n\n') : '';
  }

  // What each type of field is filled with.
  Object.assign((P.DEFS = P.DEFS || {}), {
    // Roxel's "Message" takes 2,000 characters.
    coverLetter: {
      label: 'Cover letter',
      path: 'coverLetter',
      get(p, ctx) {
        const v = val(letterWithin(p.coverLetter, ctx && ctx.maxLength));
        return v && v.text.length < String(p.coverLetter).trim().length ? Object.assign(v, { shortened: true }) : v;
      },
    },

    'file.resume': { label: 'Resume file', file: 'resume', get: () => null },
    'file.coverLetter': { label: 'Cover letter file', file: 'coverLetter', get: () => null },
    // Only for a level of study you have an entry at (uploadApplies): not "…of your graduate studies" for a BSc.
    'file.transcript': { label: 'Transcript file', file: 'transcript', get: () => null },
  });

  Object.assign(P, {
    AUTOFILL_UPLOAD,
    CV_NAMED,
    LETTER_NAMED,
    TRANSCRIPT_NAMED,
    otherUpload,
    uploadAlso,
    uploadApplies,
    uploadLacksLetter,
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
