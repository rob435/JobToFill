/*
 * JobToFill — the documents an application waits for. When someone asks for a tailored CV (Quick apply, Apply for me, a
 * fill's “Tailor it for this job”), the untailored one never goes in on its own: these rules say, from the application's
 * record (store.getQuickStatus), which uploads a fill leaves alone, what it says about them, and whose turn it is.
 *
 * A record: { id, tabId, url, also (where it carried on), profileId, state, message, at, startedAt, studioTabId,
 *   only ('cv' or 'letter': just that one), finish (the other is there from before: both go in, with the
 *   details), reused (both were), pilot (Apply for me asked for it), letterId, cv and letter (each document's
 *   own outcome: 'ready' | 'failed' | 'none'), reason (why one failed), usual (they chose their usual CV), inPlace (it
 *   was in its box when they asked for the tailored one), first (what the first fill did), boxes (a page of the
 *   application had their uploads), noJob (its description couldn't be found), ownWords (the employer rules AI out),
 *   posting ({ title, company, url, location }) and jobIds, found (where the description came from), note (what the
 *   checks doubt in what was written), letterNote (its line about the letter), owes (that line, till a page takes one) }
 *   state: 'wanted' (Apply for me is on its way to the uploads), 'queued', 'running', 'done' or 'error'.
 *
 * Shared by the background, the popup and the tests. No browser or storage access.
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  // The CV and letter uploads and the pasted letter.
  const LETTER = ['file.coverLetter', 'coverLetter'];
  const DOCS = ['file.resume', ...LETTER];
  const LIMIT = 3; // applications written for side by side: more would only slow each other (and the AI's rate limit)
  const STALE = 15 * 60e3; // no word from the writing tab for this long: it has stopped

  const working = (desk) => !!desk && /^(wanted|queued|running)$/.test(desk.state);

  const UNOPENED = 60e3; // begun, and no writing tab after this long: the browser stopped the worker before it opened one

  /**
   * Has the writing gone quiet for good (its tab hung, or never opened)? A place in the queue can wait as long as it
   * takes.
   */
  const stale = (desk, now = Date.now()) =>
    !!desk && desk.state === 'running' && now - desk.at > (desk.studioTabId === null ? UNOPENED : STALE);

  /**
   * The uploads a fill leaves alone for this application: those being written, and one that couldn't be written until
   * the person says what goes there. `letter`: the one on its way in, whose CV fills the CV's place.
   */
  function holds(desk, letter) {
    if (!desk || desk.usual) return [];
    // Written already, or by hand in the studio since: there is something of this job's to put in.
    const has = (what) => !working(desk) && !!what;
    const waits = (outcome) => outcome === 'failed' || (!outcome && working(desk));
    return [
      ...(desk.only !== 'letter' && waits(desk.cv) && !has(letter && letter.useCv && letter.cv) ? ['file.resume'] : []),
      ...(desk.only !== 'cv' && waits(desk.letter) && !has(letter && letter.text) ? LETTER : []),
    ];
  }

  /**
   * The uploads left alone on a page that may or may not be the application something was written for: `entry`, the record
   * or the letter it was written as, one with no CV tailored to it having no say over the CV's box.
   */
  function doubted(entry) {
    const { only } = entry;
    const cv = only ? only === 'cv' : entry.startedAt ? true : !!(entry.useCv && entry.cv);
    return [...(cv ? ['file.resume'] : []), ...(only === 'cv' ? [] : LETTER)];
  }

  /** The record of a run that stopped: what it hadn't written by then failed. */
  const failed = (desk, reason) => ({
    state: 'error',
    reason,
    message: `Quick apply stopped: ${reason}`,
    ...(desk.only !== 'letter' && !desk.cv ? { cv: 'failed' } : {}),
    ...(desk.only !== 'cv' && !desk.letter ? { letter: 'failed' } : {}),
  });

  /** “Operations Analyst at Acme Capital”, or '' before the job is known. */
  function jobName(desk) {
    const p = (desk && desk.posting) || {};
    return [p.title, p.company].filter(Boolean).join(' at ');
  }

  /** What was asked for, as it's said: "your tailored CV", "your cover letter and tailored CV". */
  const wanted = (desk) =>
    ({ cv: 'your tailored CV', letter: 'your cover letter' })[desk && desk.only] || 'your cover letter and tailored CV';

  /**
   * What a fill says of the uploads it left (`unsure`: it couldn't tell whether this page is still that application), with
   * what to press: { text, actions: ['retry' | 'usual' | 'here' | 'letterHere'] }.
   */
  function heldNote(desk, unsure) {
    if (unsure) {
      const job = jobName(desk);
      const cv = doubted(desk).includes('file.resume');
      return {
        text: `JobToFill ${cv ? 'tailored your CV' : 'wrote a cover letter'} for ${job ? `“${job}”` : 'an application'} in this tab, but this page doesn’t say whether it is still that one. ${cv ? 'The CV box is left for you: choose which goes in.' : 'The cover letter’s box is left for you.'}`,
        actions: cv ? ['here', 'usual'] : ['letterHere'],
      };
    }
    const one = !!desk.only;
    const go = one ? 'it goes in when it’s ready' : 'they go in when they’re ready';
    if (desk.state === 'queued')
      return {
        text: `${capital(wanted(desk))} ${one ? 'is' : 'are'} next in the queue (JobToFill writes for ${LIMIT} applications at a time): ${go}.`,
        actions: [],
      };
    if (working(desk))
      return {
        text: one
          ? `Quick apply is still working on ${wanted(desk)}: ${go}.`
          : 'Quick apply is still writing your cover letter and tailoring your CV: it puts them in when they’re ready.',
        actions: [],
      };
    return failedNote(desk);
  }

  /** Of a letter's entry, the document it has no text or PDF of yet: 'cv', 'letter' or 'both'; '' when it has the two. */
  const missing = (letter) => {
    const [text, cv] = [!!(letter && letter.text), !!(letter && letter.cv)];
    return text && cv ? '' : text ? 'cv' : cv ? 'letter' : 'both';
  };

  /** When something kept was written, as it's said: "from earlier today", "from yesterday", "from 9 December". */
  function since(at, now = Date.now()) {
    const day = (t) => new Date(t).setHours(0, 0, 0, 0);
    const days = Math.round((day(now) - day(at)) / 86400e3);
    if (!at || days < 0) return 'from before';
    if (days < 2) return days ? 'from yesterday' : 'from earlier today';
    return `from ${days < 7 ? new Date(at).toLocaleDateString('en-GB', { weekday: 'long' }) : JTF.util.dayOf(at, now)}`;
  }

  /** What the checks doubted in a letter and CV kept from before (`letter.doubts`), each until it was changed. */
  function doubts(letter) {
    const said = (letter && letter.doubts) || {};
    return {
      letter: (said.text === letter.text && said.letter) || '',
      cv: (letter.cv && said.size === letter.cv.size && said.cv) || '',
    };
  }

  const capital = (s) => String(s).replace(/^./, (c) => c.toUpperCase());

  /** What Quick apply's first fill put in, said before why there is no letter: "Your details are in (12 fields)." */
  const detailsIn = ({ first } = {}) =>
    first && first.filled ? `Your details are in (${first.filled} field${first.filled === 1 ? '' : 's'}).` : '';

  /**
   * Is there nothing to choose, though no document was written? The employer rules AI out, or the job's description
   * couldn't be found and the form asks for neither (a TestGorilla form, Microsoft Forms): your details are what it
   * wanted. A later step that has their uploads says why they are empty then. (Before an account is made, the application
   * is still to come.)
   */
  function quiet(desk) {
    if (!desk || desk.ownWords) return !!desk;
    const form = desk.pilot || (desk.first && desk.first.detected && desk.first.kind !== 'account');
    return !!(desk.noJob && !desk.boxes && form);
  }

  /** Why no letter or CV was written, where there is nothing to choose. */
  function quietNote(desk, attached) {
    if (!desk.ownWords)
      return `No ${desk.only === 'cv' ? 'CV was tailored' : 'cover letter was written'}: this page has no box for ${desk.only ? 'one' : 'one, or for a CV'}, and JobToFill couldn’t find the job’s description.`;
    return `${String(desk.reason).replace(/\.$/, '')}: JobToFill wrote no cover letter${attached ? ', and your usual CV is in' : ''}.`;
  }

  /**
   * What to say when a document couldn't be written: which, why, and that its box is yours until you choose. `boxes`:
   * the page has the uploads (a job's own posting has none, nor a first step).
   */
  function failedNote(desk, boxes = true) {
    const why = String(desk.reason || desk.message || '')
      .replace(/^Quick apply stopped:\s*/, '')
      .replace(/[.\s]+$/, '')
      .replace(/^(There|The|This|It|Add|Your) /, (word) => word.toLowerCase());
    const cv = desk.cv === 'failed';
    const letter = desk.letter === 'failed';
    if (!cv && !letter)
      return { text: `Quick apply stopped: ${why}. What it wrote is ready: press Fill to put it in.`, actions: [] };
    const what =
      cv && letter ? 'write your cover letter or tailor your CV' : cv ? 'tailor your CV' : 'write your cover letter';
    return {
      text: `JobToFill couldn’t ${what}${why ? `: ${why}` : ''}. ${leftText(desk, cv, boxes)}`,
      actions: ['retry', ...(cv && !desk.inPlace ? ['usual'] : [])],
    };
  }

  /**
   * What stands in the box of a document that couldn't be written (`inPlace`: a fill had put your usual CV in it; `inBox`:
   * the file's name, one tailored before included).
   */
  function leftText(desk, cv, boxes) {
    if (!cv) return 'The cover letter’s box is left for you: try again, or write one yourself.';
    if (desk.inPlace) return 'Your usual CV is still in its box.';
    if (desk.inBox)
      return `“${desk.inBox}”, tailored before, is still in its box: try again, attach your usual one, or put one in yourself.`;
    return boxes
      ? 'The CV box is left for you, not filled with your usual CV: try again, attach the usual one, or put one in yourself.'
      : 'Your usual CV won’t go into this application unless you say so.';
  }

  /** The words on the card's buttons. */
  const ACTIONS = {
    retry: 'Try again',
    usual: 'Attach my usual CV',
    here: 'Use the tailored CV here',
    letterHere: 'Use that letter here',
    tailor: 'Tailor it for this job',
    paste: 'Paste the description',
    anew: 'Write new ones',
  };

  /** Whose turn it is: the records to start now, the oldest asked first. */
  function nextUp(all, now = Date.now()) {
    const busy = all.filter((d) => d.state === 'running' && !stale(d, now)).length;
    return all
      .filter((d) => d.state === 'queued')
      .sort((a, b) => a.startedAt - b.startedAt)
      .slice(0, Math.max(0, LIMIT - busy));
  }

  const desk = {
    DOCS,
    LETTER,
    LIMIT,
    STALE,
    ACTIONS,
    detailsIn,
    quiet,
    quietNote,
    working,
    stale,
    holds,
    doubted,
    failed,
    heldNote,
    failedNote,
    missing,
    since,
    doubts,
    jobName,
    wanted,
    nextUp,
  };
  JTF.desk = desk;
  if (typeof module === 'object' && module.exports) module.exports = desk;
})(globalThis);
